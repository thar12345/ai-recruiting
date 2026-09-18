# Understanding brief — Triage (verified against main df7561e1, 2026-09-15)

This is evidence of current behaviour, not intent. `requirements.md` and
Tharsihan's decisions are authority for intent. Every claim below was checked in
code, migrations or pgTAP in this worktree; where something is inferred rather
than read, it is labelled as inference. LIVE means reads or writes PostgreSQL or
reaches a provider today.

## Consolidated picture

- A reply reaches PostgreSQL today. The Instantly webhook route, the five-minute
  reconcile poll, the observation router and reducer, and `private.record_reply`
  are LIVE. Each reply becomes an immutable observation, one `app.messages` row,
  one `app.replies` row, one `app.reply_classification_handoffs` row in
  `pending`, and one `provena/reply.classify.requested.v1` outbox row.
- Nothing consumes that event. It is published by the generic dispatcher and
  lands nowhere; no Inngest function registers a trigger on it.
- Because nothing acknowledges, every handoff walks the recovery ladder to
  `state = 'failed'` after eight dispatch attempts and raises an operator task.
  Backfill is capped at two per message for its lifetime.
- No checked path moves `app.candidacies` to pipeline state `replied`. The only
  writer of `current_pipeline_state` is `private.transition_candidate`, whose two
  production call sites target `published` and `in_sequence`. The only exit
  from `replied` is `submitted`, so the whole downstream pipeline is
  unreachable until something writes `replied`.
- `app.replies` is inserted with a fixed tuple and never updated. Labels,
  `triage_status` beyond `unread`, opened/handled columns, `lock_version`,
  `reply_label_events`, `triage_edge_cases`, `message_drafts` and `submissions`
  have no writer.
- No Member-facing read of a reply body exists. `app.messages.body_text` holds
  the normalised text, but no `private.*` function returns it and no runtime
  role has table access.
- The Instantly adapter is read-only for mail. Nothing in `packages/integrations`
  sends an email or a reply; `POST /api/v2/emails/reply` appears nowhere in the
  source tree.
- `/triage` renders a read-only unavailable boundary. A 1,143-line fixture
  screen exists, is imported by nothing, and is the only thing keeping about 90
  `Product.Triage.*` catalogue keys off the orphan report.
- `app.reply_label` is three values: `interested`, `not_interested`, `other`.
  The fixture screen, its catalogue keys and the wireframes still carry
  `auto_reply` as a fourth tab.
- The Role-scoped unmatched-reply count on the Members card is structurally
  always zero; only the global count in Settings can be non-zero.
- Every platform pattern a Triage slice needs already exists with a worked
  example: fenced AI worker, prompt seeding, grounding validator, outbox
  registry, provider-effect idempotency, Server Action recipe, e2e harness.

## 1. How a reply reaches Triage's boundary today

### 1.1 Webhook intake

Route: `apps/workflows/src/app/api/webhooks/instantly/[connectionPublicId]/route.ts`
(`POST`, Node runtime, `maxDuration = 10`), delegating to
`createInstantlyWebhookHandler()` in the sibling `handler.ts`.

Auth in order (`handler.ts:114-141`): `INSTANTLY_WEBHOOK_SECRET` must be
configured (else `503`); the path segment must be a UUID and the bearer must
match the secret through `bearerTokenMatches`, checked together so the segment
cannot be enumerated (else `401`); then
`private.has_instantly_webhook_connection`
(`supabase/migrations/20260908050000_webhook_intake_and_observations.sql:77`)
must know the public id (else `401`, identical to a wrong bearer).

Body bounds (`handler.ts:70-105`): 65,536 bytes, strict UTF-8, `413` / `400`.
`parseInstantlyWebhookPayload` (`packages/contracts/src/instantly-webhooks.ts:141`)
freezes seven event names at `:11`, including `reply_received`,
`email_bounced`, `lead_not_interested` and
`campaign_completed_for_lead_without_reply`. Unknown names keep only the
bounded discriminator. `reply_received` additionally parses `email`,
`reply_html`, `reply_subject` and `reply_text` (`:93`), bodies capped at
32,768 characters.

`private.accept_webhook_event` (`20260908050000:569`) writes, in one call, the
`app.webhook_inbox` row with the raw payload, an `app.webhook_dedupe_keys` row
expiring after seven days, and an outbox row for
`provena/webhook.process.requested.v1`. The dedupe key is content identity:
`deriveInstantlyDeliveryKey` (`packages/domain/src/sending/webhook-identity.ts:57`)
hashes event type, timestamp, campaign id, lead email, step and email id,
because Instantly signs nothing, supplies no delivery id, and retries carry the
original timestamp (comment at `20260908050000:626`). `redact-webhook-payloads-v1`
later overwrites `payload_json` with `{"redacted":true}` through
`private.redact_expired_webhook_payloads` (`20260908050000:768`).

### 1.2 Reconcile poll

`apps/workflows/src/lib/sending-history.ts` maps a polled Instantly email onto
the same reducer the webhook uses (`createSendingInboundHistoryReducer`,
`:118`), with `source: "reconcile"`, `deliveryId: null` and the same delivery
key, so a reply seen by both paths collapses to one observation. The poll
supplies `providerLeadId` (`:162`) where the webhook does not. The runtime
(`:184`) is null unless `INSTANTLY_PROVIDER_EXECUTION_ENABLED` and
`INSTANTLY_API_KEY` are both set.

`reconcile-sending-v1` (`apps/workflows/src/inngest/reconcile-sending.ts`,
concurrency 1, cron `*/5 * * * *`) runs five steps: ensure webhook
subscriptions, recover enrollment controls, recover pending reply handoffs
(`:239`, the only caller of `recoverReplyHandoffs`), recover provider campaigns
and leads, then reconcile history through
`private.claim_sending_resource_cursor` (`20260908050000:3735`). The cursor
watermark is explicitly not a filter on which facts may be recorded (`:3776`).

The one mail read is `client.emails.list` in
`packages/integrations/src/outreach/instantly/emails.ts:77-94`, scoped by
campaign, mailbox and time window, carrying full bodies. `createInstantlyReplySync`
(`emails.ts:212`) is labelled "Compatibility only: no production consumer."

### 1.3 Router, reducer, capture

`packages/application/src/sending/observation-router.ts` maps event type to
observation kind (`:28`): `reply_received → reply`, `email_bounced →
hard_bounce`, `lead_not_interested → stop_echo`. It fences on workspace id
(`:180`), then calls `private.find_enrollment_for_webhook`
(`20260908050000:885`), which matches by address ownership scoped to the
provider campaign: zero rows is `unmatched`, more than one is `conflict`, and a
supplied `provena_enrollment_id` that disagrees is `conflict`, never authority.
`unresolved()` at `:105` renames a `reply` to `unattributed_inbound`.

`inbound-observation-reducer.ts` `reduceInboundObservation` (`:118`) is the
transport-neutral entry: route, evaluate attribution, record the observation,
then either `recordUnattributedInbound` or `captureReply`. Result union
(`:72`): `applied | durably_unresolved | incomplete | rejected`.

`packages/domain/src/sending/reply-capture.ts` `evaluateReplyAttribution`
(`:136`) refuses, in order, on `reply_identity_incomplete`,
`reply_channel_mismatch`, `reply_enrollment_id_mismatch`,
`reply_mailbox_mismatch` and `reply_provider_lead_mismatch`. The principle at
`:135`: silence is not disagreement. On attribute,
`addressDiffers = fromAddress !== leadEmail`, and the comment at `:195` says a
differing address is evidence about the person and creates no contact method.

`packages/application/src/sending/reply-capture.ts` `captureReply` (`:254`)
calls `store.recordReply`, reads back `ensureConversation`, and binds the
thread through `bind_sending_conversation_thread`; a thread conflict raises a
`reply_thread_identity_conflict` task but does not withdraw the reply
(`:246-252`). The header comment (`:20-22`) states the boundary: every reply is
stored with a handoff in `pending` and nothing in the module can move it out.

### 1.4 `record_reply` and `record_unattributed_inbound`

`private.record_reply` (`20260908050000:2973-3520`, 17 parameters) writes, in
one transaction after the canonical lock order: the `app.messages` row
(`body_text`, `content_availability`, `subject`, `external_message_id`,
`external_thread_id`), the `app.replies` row (`match_status = 'matched'`,
`triage_status = 'unread'`, `received_at = last_activity_at = p_occurred_at`,
`address_differs`, `sending_observation_id`, `external_thread_id_evidence`),
the `app.reply_classification_handoffs` row in `pending`, the
`app.reply_handoff_dispatches` row for generation 1, and the outbox row
(`:2854`, idempotency key `reply.classify.requested.v1:<messageId>:1`). Replay
key is `app.replies.sending_observation_id` (`:385`): a second delivery returns
`duplicate` with the existing handoff state. It re-validates the association
before and after locking and returns `observation_mismatch` on any disagreement,
including an `external_message_id` already on another message (`:3253-3266`).

It locks and reads `app.candidacies` in that order; it does not update them.

`private.record_unattributed_inbound` (`:3838` for the replies insert, outbox at
`:3325`) writes a `status = 'unmatched'` conversation with Company, Role and
candidacy all null, a message with `role_id = null` (`:3311`), a reply with
`match_status = 'unmatched'`, the handoff, and one `manual_triage` operator
task, atomically.

### 1.5 Stop and hold cascade

Inside `record_reply` (`20260908050000:3345-3515`): non-terminal
`sequence_step_executions` of the replying enrollment are cancelled; the
`campaign_memberships` row becomes `completed`; every non-terminal enrollment of
the same Person at the same Company gets an `app.enrollment_control_transitions`
row (`kind = 'stop'`, cause `reply` or `replied_on_other_role`) plus an
`app.enrollment_holds` row and status `stopping`. A LinkedIn enrollment gets the
hold and no transition. Only after the loop (`:3500`) does the replying
enrollment move to `status = 'replied'`; `stop_reason` stays null deliberately.
`ReplyStopCounts` (`reply-capture.ts:90`) documents that `queuedControlCount`
and `heldWithoutControlCount` must never be summed.

### 1.6 Content normalisation

`packages/integrations/src/outreach/reply-content.ts` exports
`normalizeReplyContent(replyText, replyHtml)` returning
`{ bodyText, contentUnavailable }`. Plain text wins; otherwise HTML is parsed
with `parse5`, `head`/`script`/`style`/`template`/`title` dropped, block tags
become newlines, and text nodes are collected. If nothing remains the result is
`{ bodyText: "", contentUnavailable: true }`. No markup reaches storage
(`:71`). `canonicalText` (`:56`) normalises line endings, collapses whitespace
and truncates at 32,768. `messages_content_availability_check`
(`20260908050000:504`) requires `'unavailable'` to imply `body_text = ''`.

The observed `reply_received` webhook payload carries no body
(`packages/application/src/sending/reply-capture.ts:44-46`); full bodies arrive
through the poll. `app.messages.body_html` is never written on the inbound path.

#### X4: how a late body lands (SND-T4, `20260917044000`)

The webhook keys an observation on its `timestamp` and lead step; the poll keys
the same email on `timestamp_email` and the email's own step. So the poll's
observation is new and pending, and `record_reply` (or
`record_unattributed_inbound`) reaches its external-message fence with a message
already stored for that email id. The fence now asks
`private.reply_observation_owns_message` whether the observation that wrote
that message has the same owner: the same enrollment, or for an ownerless
reply no enrollment, the same mailbox and the same sender. If so, and the poll
carried a body, `private.record_reply_content` writes `body_text` and
`content_availability = 'available'` onto the existing message under the same
advisory key; the observation is applied and the writer returns `duplicate`.
One message, reply, handoff and classification event remain. A stored body is
never overwritten: a different one is `content_conflict`, keeps the first body
and writes a body-free audit row. A different owner is `owner_conflict`; on the
poll path the reducer raises a `manual_triage` task against the connection and
settles the item as `durably_unresolved`, so the page commits and the cursor
advances. Every other `observation_mismatch` stays incomplete and retries. A
pending body-less observation redelivered with its body under the same key is
recorded and then gains the body. A same-key redelivery that is already applied
is attached by the reducer before its early return. Nothing re-fetches a body from Instantly, so a body that never appears
in the poll's overlap window never lands. Triage's due list already selects an
`awaiting_content` reply once its message is `available`; no Triage change is
needed.

### 1.7 Handoff, event, acknowledgement

`provena/reply.classify.requested.v1` is declared at
`packages/contracts/src/outbox-events.ts:388` and registered at `:467` with
`lane: "interactive"`. Its envelope (`:327`) is a strict extension of the base
envelope: `candidacyId`, `causationId`, `companyId`, `roleId` all nullable,
`dispatchGeneration` a positive integer, `recordId` the message id. IDs only.

Publisher: the generic `dispatch-outbox-v1`
(`apps/workflows/src/inngest/outbox-dispatcher.ts:101`), by subtraction from the
capability lanes (`outbox-events.ts:568`). Consumer: none. A repo-wide grep for
`reply.classify` outside contracts, migrations and tests hits only
`outbox-dispatcher.test.ts`.

`private.acknowledge_reply_handoff(p_message_id, p_dispatch_generation, p_now)`
(`20260908050000:3678`) returns `accepted | already_accepted | not_found |
stale_generation`. A prior generation is accepted only if that exact
generation's dispatch row joins an outbox row with `status = 'succeeded'` and a
non-null `published_at`. `packages/application/src/sending/reply-handoff.ts:31`
wraps it; its first line reads "Triage is the only capability allowed to accept
a reply handoff." Exposed on the worker handle
(`packages/database/src/client.ts:1964`), called by no production code.

### 1.8 Recovery and backfill

`private.recover_reply_classification_handoffs` (`20260908050000:3526`): a
handoff is due when `state = 'pending'` and its current outbox event succeeded
more than five minutes ago or is `failed | dead_lettered | cancelled`. It
appends generation N+1 with `causationId` set to the previous event (`:3584`).
At `dispatch_attempt >= 8` it flips to `state = 'failed'` with
`reply_handoff_attempt_budget_exhausted` and raises a `provider_failure`
operator task. `private.backfill_reply_classification_handoff` (`:3612`,
outbox at `:3650`) is the explicit operator replay; `backfill_count between 0
and 2` is a check constraint. `packages/database/src/sending-reply-repository.ts`
(`createSendingReplyRepository`, `:81`) exposes `recoverDue` and `backfill`;
`backfill` has no production caller (`client.ts:1980`).

### 1.9 Member-facing projections

`private.load_member_sending_facets`
(`supabase/migrations/20260908065000_member_sending_facets.sql`) projects per
enrollment one `reply` object of five scalars: `messageId`, `matchStatus`,
`triageStatus`, `receivedAt`, `handoffState` (`:887-893`). No text. Summary
counts (`:956-979`): `unmatchedReplyCount`, `pendingAttributionCount`,
`identityConflictCount`, `pendingHandoffCount`.
`private.load_sending_connection_summary` (`20260908065000:1545`) adds
`global_unmatched_reply_count` with no Role join.
`apps/web/src/features/outreach/sending-member-view.ts:198-207` maps
`handoffState === "pending"` to `triage: "pending"` and everything else to
`triage: "unavailable"`, rendered by `components/members-status.tsx:237-259`.

## 2. What is precreated and unwritten

All of these exist as default-deny tables or values with no protected function
writing them. Verified by grep: there is no `update app.replies` statement
anywhere in `supabase/migrations`.

| Object                                                                                             | Where                                                            | State today                                                                                                                                        |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.replies.predicted_label`, `current_label`, `classifier_ai_run_id`                             | baseline `:2313`                                                 | never written                                                                                                                                      |
| `app.replies.triage_status`                                                                        | baseline `:2313`                                                 | only `'unread'`; `'open'`, `'handled'`, `'manual'` unreachable                                                                                     |
| `app.replies.close_outcome`                                                                        | baseline                                                         | `submitted \| declined \| not_interested`, gated to `handled`; never written                                                                       |
| `app.replies.first_opened_at`, `handled_at`, `handled_by_member_id`, `lock_version`                | baseline                                                         | never written; `lock_version` never incremented                                                                                                    |
| `app.replies.match_status = 'manually_matched'`                                                    | baseline                                                         | unreachable                                                                                                                                        |
| `app.reply_label_events`                                                                           | baseline `:2349`                                                 | no insert anywhere in migrations or pgTAP; `source in ('ai','member')`                                                                             |
| `app.triage_edge_cases`                                                                            | baseline `:2367`                                                 | no insert; `type in (out_of_office, alternate_email, unmatched_linkedin, restart_sequence, other)`, `status in (open, resolved, dismissed)`        |
| `app.message_drafts`, `app.message_draft_sources`                                                  | baseline                                                         | no writer; `kind in (candidate_reply, submission_note, intro_email, client_chase)`                                                                 |
| `app.submissions`                                                                                  | baseline `:2448`                                                 | no writer; `bind_sending_conversation_thread` only re-points `slack_conversation_id` on a merge (`20260908050000:1604-1611`)                       |
| `app.candidacies` states `replied`, `submitted`                                                    | `20260830215826:32-34`                                           | legal; zero writers                                                                                                                                |
| `app.feedback_events` kinds `reply_label_correction`, `triage_decline`, `candidate_not_interested` | baseline `:1516`                                                 | valid; `candidate_not_interested` requires `actor_kind = 'person'`; no writer                                                                      |
| `app.reply_label` enum                                                                             | `20260830224500_add_review_evidence_and_company_facts.sql:38-57` | `interested`, `not_interested`, `other`; rebuilt once already                                                                                      |
| `app.operator_tasks` type `manual_triage`                                                          | `20260903000639_generalize_outbox_dispatch.sql`                  | accepted by `private.raise_operator_task`; raised by the reducer, thread binding and attribution refusals; no Member-facing read                   |
| `app.conversations.status = 'unmatched'`                                                           | baseline `:2123`                                                 | `conversations_ownership_check` permits null Company/Role/candidacy only in this status; written by `record_unattributed_inbound`, never moved out |
| `app.messages.body_html`                                                                           | baseline `:2162`                                                 | never populated inbound                                                                                                                            |
| `private.record_stop_echo`                                                                         | `20260908050000:2898`                                            | defined, pgTAP-tested, no TypeScript caller; `lead_not_interested` stalls as `sending_fact_consumer_unavailable`                                   |
| `private.acknowledge_reply_handoff`, `private.backfill_reply_classification_handoff`               | `20260908050000:3678`, `:3612`                                   | on the worker handle, never called                                                                                                                 |

Grants: no migration grants table-level access on `app.messages`, `app.replies`
or `app.conversations` to `provena_web` or `provena_worker`. Every read must be a
new `security definer` `private.*` function.

## 3. What is absent

- **Consumer.** No Inngest function triggers on
  `provena/reply.classify.requested.v1`. Nothing acknowledges a handoff.
- **Classifier.** No `classify-reply-v1`, no prompt row for a triage
  capability, no AI adapter, no grounding rules for a label.
- **Reads.** No `private.load_triage_*` function. No read returns
  `app.messages.body_text`, a thread, per-tab counts or an unread count.
- **Commands.** No relabel, open, decline, submit, reply, link-unmatched or
  restart command. No writer for `reply_label_events`, `triage_edge_cases`,
  `message_drafts`, `submissions`, or the three Triage feedback kinds.
- **`replied` transition.** The only writer of `current_pipeline_state` is
  `private.transition_candidate`
  (`supabase/migrations/20260830215826_activate_candidate_pipeline_transitions.sql:440`,
  replaced at
  `supabase/migrations/20260907023923_publish_campaign_members.sql:791`). Its
  two production call sites target `'published'`
  (`20260907023923_publish_campaign_members.sql:984`) and `'in_sequence'`
  (`supabase/migrations/20260908030000_sequence_release.sql:2171`).
  `private.record_reply` only locks and reads candidacies. `replied →
submitted` is the only exit (`20260830215826:34`), so Submitted,
  Client-Approved and everything after are unreachable until something writes
  `replied`.
- **Instantly reply endpoint.** `SendingCampaignPort`
  (`packages/application/src/sending-campaign-port.ts:142-237`) has 18 methods
  and none sends. A repo-wide grep for `sendReply|sendEmail|emails/reply` hits
  one line, the fixture label at `triage-screen.tsx:765`. `POST
/api/v2/emails/reply` is documented only
  (`docs/INTEGRATION_API_READINESS.md:1594`).
- **HeyReach.** No adapter, no API client, no poll, no webhook. `ReplySyncPort`
  (`packages/application/src/outreach-ports.ts`) is declared with no
  implementation; its comment says payload shapes are unobserved. `heyreach`
  is already a legal `provider_connections.provider` value.
- **Real route.** `apps/web/src/app/(workspace)/triage/page.tsx` renders
  `TriageUnavailableScreen`
  (`apps/web/src/features/triage/components/triage-unavailable-screen.tsx`, 42
  lines: an `h1` and one warning `Alert`). Its test
  `triage-unavailable-screen.test.tsx` asserts no button, tab, textbox or
  combobox exists inside `[data-slot="triage-unavailable"]`.
- **Fixture.** `apps/web/src/features/triage/components/triage-screen.tsx`
  (1,143 lines, `TriageScreen` at `:1083`) is imported by nothing. It holds
  module-level literal states, canned drafts and hardcoded tab counts 6/4/2/3/1,
  with no `onClick`, no server action and no data hook. It survives lint
  because `apps/web/src/i18n/catalog-usage.test.ts` resolves keys from each
  file's `useTranslations` scope, not the import graph.
- **Copy states.** `Product.Triage.*` (`apps/web/messages/en.json:4389-4511`)
  has no unread-badge key, no per-tab empty state, no loading or
  unavailable-per-card copy, and no outcome copy for Decline or Submit beyond
  the dialog.
- **Badge.** `apps/web/src/components/product/app-shell.tsx` has no badge or
  count; the shell layout passes a three-field `AppShellMember` only.
- **Slack.** No Submission card post, no `POST /api/slack/events` route.

## 4. Platform patterns a Triage slice copies

Condensed to the essentials; each line names the file to open.

- **`private.*` wrapper.** `security definer set search_path = ''`, first
  parameters `p_actor_member_id, p_actor_auth_user_id`, an `outcome`
  discriminator, revoke from every role, grant execute to exactly `provena_web`
  or `provena_worker`. Repository habits in
  `packages/database/src/campaign-sequence-repository.ts`: normalise UUIDs
  first, `pg_catalog.`-qualified casts, `hasExactKeys` plus `readMember` on
  every row, `catch { throw createError(); }`, `Object.freeze` on every return.
  One wiring line each in `packages/database/src/client.ts`.
- **Server Action recipe.** `apps/web/src/features/outreach/sequence-actions.ts`:
  `"use server"` then `import "server-only"`; `requireActiveMember()` before
  parsing; `exactFormData` then a `.strict()` Zod schema; client-minted
  `idempotencyKey`, server-minted `correlationId`, `lockVersion` as a decimal
  string; database opened and closed per operation; `*_forbidden` redirects to
  `/not-authorized`; `revalidatePath` on success. State union in a sibling
  `-action-state.ts`. Loaders in `*-data.ts` return a frozen
  `ready | not_found | unavailable` union and never throw.
- **AI worker.** `apps/workflows/src/inngest/draft-campaign-copy.ts`: one
  `step.run` for claim, provider call, sanitise, ground and persist, because
  Inngest persists step inputs and outputs; the event carries only `recordId`;
  `RetryAfterError` on a live lease, terminal outcomes returned not thrown;
  `onFailure` polls past the lease. Adapter
  `packages/integrations/src/campaign-copy/openai-campaign-copy.ts`: Responses
  API, `store: false`, `stream: false`, no tools, `maxRetries: 0`, thirty-second
  timeout, strict `json_schema`, model id from the pinned prompt row, payload
  under one `untrustedRequest` key, three factories including a fail-closed
  `unavailable*` constant.
- **Failure taxonomy.** `packages/integrations/src/openai-provider-failure.ts`
  maps HTTP status to seven `provider_*` codes. The six card states are
  `configuration_unavailable`, `provider_credits_exhausted`,
  `provider_refused`, `provider_timeout`, `<capability>_output_invalid` and
  `workflow_retries_exhausted`; everything else is "could not finish".
- **Grounding.** `packages/domain/src/campaign-copy/grounding.ts`, pure,
  all-or-nothing per attempt, unverified spans recorded not refused. AI output
  passes the same sanitiser a human write uses; the agent is not a privileged
  writer.
- **Prompt seeding and one-transaction request.** Prompt text and JSON Schema
  live only in hash-guarded, idempotent SQL seed blocks; the version is pinned
  onto `ai_runs.prompt_version_id` at request time.
  `private.request_campaign_copy_draft` writes the capability row, `ai_runs`,
  `ai_run_sources`, `job_runs`, `outbox_events` and `audit_events` together.
  Claim fencing per `supabase/migrations/20260908022000_campaign_sequence_audit_fixes.sql`:
  fresh `claim_token`, 120-second lease, `busy`, `stale`, `recoverable`.
- **Config gating.** `packages/config/src/internal/runtime-env.ts`: exact-`"1"`
  flags; `OPENAI_API_KEY` is `string | undefined`. Campaign copy is key-only;
  A4 and A5 need a flag plus the key. `pnpm lint:environment` enforces the
  allowlist.
- **Outbox registry.** `packages/contracts/src/outbox-events.ts`: strict
  IDs-only envelope; a new event is a schema, a name literal, a frozen registry
  entry with a lane, and the partition test at
  `packages/contracts/test/outbox-events.test.ts:432`.
  `scripts/database/verify-outbox-event-producers.ts` checks every SQL producer
  against the registry. Five one-minute dispatchers, batch 50, exclusivity by
  subtraction. Retry ladder in `packages/domain/src/outbox-dispatch.ts`.
- **Provider effects.** `packages/application/src/provider-effects.ts`: every
  provider mutation runs inside `executeProviderEffect` keyed
  `v1|<effect>|<subjectId>`, never inside a transaction; `ambiguous` alerts an
  operator and never retries. Instantly has no idempotency key, so this is the
  only duplicate protection. Adapter conventions in
  `packages/integrations/src/outreach/instantly/`: injected `fetchApi`,
  deadline-bound calls, no adapter retry, Zod `safeParse` on every response,
  errors carry a code and never a body.
- **Migrations.** `pnpm db:migration:new -- <snake_case>`; prose header; RLS
  on, revoke all, `provena_backup` select plus policy; `schema_revisions`
  insert; bump `MAX_SCHEMA_REVISION` and the runtime floor in
  `packages/database/src/schema-compatibility.ts`; classify every new table in
  `infrastructure/backups/production-classification.json`; update
  `packages/database/prisma/schema.prisma`; pgTAP asserting the privilege
  surface. Enum widening uses the swap-type pattern `app.reply_label` already
  went through.
- **Reason chips.** `packages/domain/src/campaign-copy/redraft.ts:18-25`: a
  closed set mirrored as a SQL allowlist and `en.json` keys; a chip or a note is
  required; the first chip also lands in `reason_code`. Dialog at
  `apps/web/src/features/outreach/components/sequence-draft-controls.tsx`.
- **e2e harness.** `apps/web/e2e/authenticated-test.ts` (synthetic identity),
  `apps/web/e2e/outreach-fixture.ts` (direct SQL, no teardown, fresh entities),
  `apps/web/e2e/strategy-harness.ts` (testkit fakes injected from an e2e-side
  process, never into the web app), `apps/web/e2e/accessibility.ts`. Component
  tests use `apps/web/src/test/render-with-intl.tsx` with the real catalogue.

## 5. Risks the design must answer

1. **Pending handoffs are aging into `failed` now.** With no consumer, every
   reply reaches `dispatch_attempt >= 8`, flips to `failed`, and raises a
   `provider_failure` task. Backfill is capped at two per message for life
   (`reply_classification_handoffs_attempt_check`). A reply that has burned
   both is permanently unreachable through the handoff. The live count must be
   checked before designing around the queue.
2. **No path writes `replied` to a candidacy.** The enrollment moves to
   `replied` but the candidacy does not, so the Members card and the Roles home
   can disagree with the pipeline, and Submit has no legal source state. The
   call to `transition_candidate` needs an owner, a `p_expected_lock_version`
   and a source, and a decision on whether Sending's capture or Triage's
   consumer makes it.
3. **Per-Role `unmatchedReplyCount` is structurally always zero.**
   `20260908065000:956` filters `messages.role_id = <role>` and
   `match_status = 'unmatched'`, but unmatched messages have `role_id = null`
   (`:3311`) and matched replies are always `'matched'`. The banner at
   `members-card.tsx:151` can never fire. A surface with no producer.
4. **Acknowledgement is generation-scoped and unforgiving.** The consumer must
   answer with the envelope's `dispatchGeneration`, not a value read from the
   database, and before the five-minute recovery window advances the pointer;
   any other guess is `stale_generation`.
5. **The label enum is narrower than the fixture.** `app.reply_label` is three
   values; the fixture, catalogue and wireframes show an Auto-reply tab.
   `triage_edge_cases.type` carries `out_of_office` separately. Widening is a
   migration against a type already rebuilt once.
6. **Replying to a candidate is a new provider capability.** No port method
   sends. `POST /api/v2/emails/reply` has no precedent in the source tree, and
   the SDK is pinned. The scheduling intro email shares the same gap.
7. **Reply bodies are stored but unreachable.** `app.messages.body_text` needs a
   new active-pair-checked reader. `messages.raw_payload_retention_expires_at`
   exists with no sweeper while the webhook payload is redacted, so the message
   row becomes the only surviving copy. Labelled as inference: a reader must
   scope by Company and Role, and an unmatched reply has neither.
8. **Unmatched replies have no Company, Role or candidacy.** Linking one means
   moving a conversation from `unmatched` to owned in one transaction that
   satisfies `conversations_ownership_check`, the `enrollment_conversations`
   composite FK, and `messages_matching_check` (all four owner columns null or
   all four set). No command does this.
9. **Thread-binding conflicts are silent to the Member.** A `conflict` raises
   a `manual_triage` task and keeps the reply, but nothing in the facets
   projection surfaces it. Triage inherits conversations that may be split
   across rows the provider treats as one thread.
10. **The webhook carries no body; the poll fills it later.** The first
    observation may be `contentUnavailable`, and the later body arrives as a
    different content hash. Until `20260917044000` (SND-T4, X4) `record_reply`
    refused it as `observation_mismatch` because the external message id
    already existed (`20260908050000:3253-3266`), so the body never landed and
    the poll's inbound cursor stalled. See X4 below for the path now.
11. **Reply capture already mutates enrollment state.** By the time Triage
    sees a reply, the enrollment is `replied`, the membership `completed`,
    executions cancelled, and sibling enrollments held and stopping. A
    "restart sequence" edge case has to undo or work around all of that, and
    `enrollment_control_transitions_open_key` is unique across open states.
12. **Not Interested is not instantaneous.** `private.apply_company_suppression`
    moves enrollments to `stopping` and the worker confirms by provider
    read-back only. The screen needs a pending state and must not show a
    local "suppressed" before the readback.

## 6. Reuse versus build

### Reuse as-is

| Thing                                                                     | Path                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Route shell, sidebar entry, active-state logic                            | `apps/web/src/components/product/app-shell.tsx`                                      |
| Route group layout, auth guard, workspace loading skeleton                | `apps/web/src/app/(workspace)/{layout,loading}.tsx`                                  |
| `requireMember` and `requireActiveMember`                                 | `apps/web/src/lib/auth/require-member.ts`                                            |
| Every shadcn primitive the fixture needs (31 files; no toast, resizable)  | `apps/web/src/components/ui/`                                                        |
| Two-pane grid, grouped list, thread card, action footer markup            | `apps/web/src/features/triage/components/triage-screen.tsx`                          |
| About 90 catalogue keys                                                   | `apps/web/messages/en.json:4389-4511`                                                |
| Drawer with scroll region and sticky footer                               | `apps/web/src/features/roles/components/candidates-screen.tsx:709-1002`              |
| Reason dialog: closed domain set plus free text                           | `apps/web/src/features/outreach/components/sequence-draft-controls.tsx`              |
| Accessible diff rendering (word plus glyph plus weight)                   | `apps/web/src/features/outreach/components/retick-review-dialog.tsx`                 |
| Loader union `ready \| not_found \| unavailable`, independent per card    | `apps/web/src/features/outreach/*-data.ts`                                           |
| Server Action shape, `useActionState`, strict Zod, key rotation, conflict | `apps/web/src/features/outreach/sequence-actions.ts`                                 |
| Internal service-token client that never throws                           | `apps/web/src/lib/workflows/sending-orders-client.ts`                                |
| `renderWithIntl` and catalogue-asserting component tests                  | `apps/web/src/test/render-with-intl.tsx`                                             |
| Synthetic Member browser fixture                                          | `apps/web/e2e/authenticated-test.ts`                                                 |
| Direct-SQL, no-teardown, fresh-entity e2e fixture                         | `apps/web/e2e/outreach-fixture.ts`                                                   |
| Testkit-fake harness process for AI work                                  | `apps/web/e2e/strategy-harness.ts`                                                   |
| Axe and landmark assertions                                               | `apps/web/e2e/accessibility.ts`, `apps/web/e2e/landmarks.ts`                         |
| Dormant reply, label-event, edge-case, draft and handoff tables           | §2                                                                                   |
| Suppression command Not Interested calls                                  | `private.apply_company_suppression`                                                  |
| Handoff acknowledgement and backfill functions                            | `private.acknowledge_reply_handoff`, `private.backfill_reply_classification_handoff` |
| Registered event and generic-lane publication                             | `provena/reply.classify.requested.v1`                                                |
| Reply text normaliser                                                     | `packages/integrations/src/outreach/reply-content.ts`                                |
| Candidate transition door                                                 | `private.transition_candidate`, `packages/application/src/candidate-pipeline.ts`     |

### Must build

**Data and workers**

- A registered Inngest consumer for `provena/reply.classify.requested.v1` that
  acknowledges from the envelope's `dispatchGeneration`.
- The classification worker: fenced claim, OpenAI adapter, seeded prompt row,
  grounding rules, named failure union, `ai_runs` and `ai_run_sources` writes.
- Protected `private.load_triage_*` reads: grouped inbox by tab, a thread with
  bodies, per-tab counts, an unread count for the badge.
- Protected commands: relabel (writing `reply_label_events` and
  `reply_label_correction`), open, Decline (`triage_decline`), Submit
  (`submissions`), Reply (draft plus outbox intent), Not Interested (existing
  suppression command plus close), link an unmatched reply (conversation
  ownership move), and whatever writes `replied`. The `replied → submitted`
  transition is outside the Triage project (T4); it is listed here as a gap in
  the platform, not Triage work.
- Migrations with pgTAP, grants, RLS, backup classification, Prisma projection,
  and a `MAX_SCHEMA_REVISION` bump.

**Providers**

- The Instantly reply send (`POST /emails/reply`) as a new port method and
  adapter file inside a provider effect.
- The HeyReach read-only LinkedIn reply poll behind `ReplySyncPort`; the
  Settings summary function's hardcoded `tracked('instantly')` and the probe
  writer's `'instantly'` guard are the two blockers. Outside the Triage
  project (T5); listed here as a gap in the platform, not Triage work.
- The Slack Submission card post through the outbox. Outside the Triage
  project (T4/T5); listed here as a gap in the platform, not Triage work.

**UI**

- A real `/triage` page reading loaders instead of module constants, one
  route rendering every state, with independent per-card unions.
- Empty states per tab, loading skeletons, an unavailable state per read, and
  unknown-state fallback copy. The fixture has none.
- Pending states for Not Interested and Submit, both asynchronous.
- The sidebar unread badge, which needs a count reaching a client component in
  the shell layout.
- A decision on the Auto-reply tab (catalogue and fixture carry it; the enum
  does not; outreach Q24 lists it as a cut).
- Roughly a dozen new catalogue keys.

**Cleanup**

- Delete or rewrite `triage-unavailable-screen.test.tsx`, which asserts no
  interactive control exists.
- Decide the fate of the unreferenced `triage-screen.tsx`; it is the only
  thing keeping its catalogue keys off the orphan report.
- Fix the `/triage` row in the README route table.
- Change `Product.Outreach.members.unmatchedReplies` and turn the count into a
  link once the Unmatched tab is live; fix the Role-scoped count so it can be
  non-zero.
- Wire or remove `private.record_stop_echo`, which stalls
  `lead_not_interested` today.

## Known doc drift

- `README.md:1305` route table still says `/triage` is a "grouped reply list
  and thread workspace"; `README.md:983-985` and the shipped
  `triage-unavailable-screen.tsx` say otherwise.
- `AGENTS.md` is stale on scope: it omits sourcing runs, candidate import,
  contact enrichment, publication, sending release, the webhook inbox and reply
  capture, and the HeyReach export. Treat it as authoritative on rules only.
- `apps/web/messages/en.json` (`Product.Triage.labels.autoReply`,
  `tabs.autoReply`, `notices.autoReply.*`) and `triage-screen.tsx` carry
  `autoReply` states that `app.reply_label` no longer has.
- `Product.Outreach.members.unmatchedReplies` (`en.json:3407`) ends "Reply
  matching is not available here yet." and renders as text, never a link
  (`members-card.tsx:151`).
- `Product.Settings.connections.instantly.health.unmatched` (`en.json:3123`)
  says "Reply matching in Triage is not available yet."
- The design handoff artboard `3f` claims "email never lands here"; Sending's
  V1-OUT-96 amends V1-TRI-24 so email replies do land in Unmatched.
- `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` lists `classify-reply-v1` as a
  target function; nothing by that id exists.
