# Client approval in Slack

A client approves or passes a submitted candidate in a Slack Connect channel.
Submissions originate in [triage.md](triage.md). The generic webhook inbox and
outbox are in [background-jobs.md](background-jobs.md).

## Topology

- One Slack app is installed in Provena's own workspace. Each client Company gets
  at most one live private Slack Connect channel shared with the client's
  workspace. The unique index `slack_channels_one_live_per_company_key` enforces
  one live channel per Company. A replacement request carries `replaces_channel_id`
  and retires the old channel.
- `app.slack_installations.installation_type` allows `provena_workspace` and
  `client_workspace`.
- The app manifest is `packages/integrations/src/slack/manifest.yaml`. It lists
  bot scopes, bot events and one request URL for both events and interactivity.
  Socket mode and token rotation are off.
- Web API methods used are in
  `packages/integrations/src/slack/execution/client.ts`. The interactive client
  `packages/integrations/src/slack/interactive/index.ts` adds modal open and
  ephemeral replies. The web "Add a Provena teammate" search lists the
  installation workspace's users and filters by their workspace id. The list is
  cached briefly as non-durable provider data in
  `apps/web/src/features/companies/slack-directory.ts`.
- Call telemetry is content-free: method, ok, error, elapsed time.

## Gate and provisioning

`SLACK_CLIENT_APPROVAL_ENABLED=1` (exact) turns the subsystem on in web and
workflows (`packages/config/src/internal/runtime-env.ts`). Off: the events route
answers 503 `gate_closed`, web actions refuse, workflows get `unavailableSlackPort`
(`apps/workflows/src/lib/slack.ts`), and submission delivery is held with
`gate_off`.

1. **Probe.** `check-slack-channels-v1` calls `auth.test` and
   `private.record_slack_connection_probe`, which maintains the global
   `provider_connections` row (provider `slack`) and the single installation row.
   It then observes each channel and records health.
2. **Request.** A Member submits a channel name and the client's invite email in
   `apps/web/src/features/companies/slack-channel-actions.ts`
   (`requestSlackChannelAction`, door `private.request_slack_channel`). The door
   writes `slack_channel_requests` and the outbox event
   `provena/slack-channel.provision.requested.v1`.
3. **Provision.** `provision-slack-channel-v1`
   (`packages/application/src/slack-channel-provisioning.ts`) creates a private
   channel, invites the core Provena users from `SLACK_CORE_MEMBER_USER_IDS`,
   invites the client by email, and settles the request through
   `private.settle_slack_channel_request`, which re-requests held submissions. A
   lost create answer is reconciled by listing. Each call is a durable provider
   effect keyed on the outbox event id.
4. **Client joins.** Slack sends invite and join events to the ingress. The event
   is stored in `webhook_inbox`, `process-slack-inbox-v1` claims it and calls
   `private.record_slack_invite_event`. The channel moves `pending` to `connected`
   and records the client team ids.
5. **Members.** `requestSlackChannelMemberAction` requests Provena teammates by
   Slack id through `provena/slack-channel.invite.requested.v1`. The worker checks
   each user's workspace against the channel's installation and calls
   `conversations.invite` separately for each teammate. An already-present member
   counts as success so partial retries can finish the remaining additions.
   `resendSlackInvitationAction` has a minimum interval and uses Slack Connect's
   email invitation for the client.

## Ingress

`apps/web/src/app/api/slack/events/` holds `route.ts`, `handler.ts` and
`interactions.ts`. The route sets a short `maxDuration` and does post-response work
with `after()`. The handler checks in this order:

1. Config loads, else 503.
2. Gate and signing secret present, else 503 `gate_closed`.
3. `readBoundedBody` limits the body (`maximumSlackRequestBodyBytes` in
   `packages/contracts/src/slack-payloads.ts`), else 413. Invalid UTF-8 is 400.
4. `verifySlackSignature` (`packages/integrations/src/slack/ingress/signature.ts`):
   v0 HMAC-SHA256 over the raw bytes, a timestamp window checked first, constant
   time compare. Failure is 401.
5. `parseSlackRequest` (`packages/integrations/src/slack/ingress/parse-request.ts`)
   parses JSON for url verification and events, or a form payload for button and
   modal submissions. Unknown requests get 200 `ignored`. Zod schemas are in
   `packages/contracts/src/slack-payloads.ts`.

Event callbacks go to `store.acceptSlackEvent`, which calls
`private.accept_slack_event`. It upserts the global connection and calls
`private.accept_webhook_event` with dedupe key `slack:event:<event_id>`. Accepted
and duplicate answer 202. A revoked connection answers 202 and stores nothing, so
Slack does not disable delivery. A message event whose channel is not in
`app.slack_channels` also answers 202 and stores nothing (`not_client_channel`).
Slack sends every message in every channel the bot is in, including the internal
interested-reply alerts (see [triage.md](triage.md)), and only client channels'
messages are captured. A database failure answers 503 so Slack retries.
The route does not schedule an outbox wake for events. Minute crons pick them up.

`process-slack-inbox-v1` (`apps/workflows/src/inngest/process-slack-inbox.ts`)
claims through the provider-filtered `private.claim_webhook_deliveries`. Routing
is in `packages/application/src/slack-inbox.ts`:

- Invite, join, leave, unshare, archive and unarchive events go to
  `private.record_slack_invite_event`.
- Message events go to thread capture
  (`packages/application/src/slack-thread-capture.ts`) and
  `private.record_slack_thread_message`, or `record_slack_message_revision` for
  edits and deletes.
- Everything else finalizes as `informational`. Invalid ids dead-letter without
  retry.

Decisions do not use the inbox. They commit synchronously in the web interaction
request.

## Decision path and fail-closed authorization

Button press, in `apps/web/src/app/api/slack/events/interactions.ts`:

1. Verify the action reference. The button value is a base64url string of
   submission id, nonce, expiry and an HMAC-SHA256 keyed by `SLACK_SIGNING_SECRET`
   (`packages/application/src/slack-action-reference.ts`). The nonce is
   `app.submissions.action_reference_nonce`.
2. Call `private.authorize_slack_action` through the `slack-interaction` database
   profile, a one-connection profile with a server-enforced transaction timeout.
3. Open the modal within Slack's response deadline. A refusal is an ephemeral
   reply after the response.

Modal submission calls `private.record_submission_decision`, which commits before
the acknowledgment. In one transaction it writes the decision, a feedback event
for a pass, an optional Company suppression, the Candidacy transition, operator
tasks, an audit row and the outbox event `provena/submission.card.update.requested.v1`.
The web then schedules an outbox wake.

`private.slack_action_check` refuses unless every check holds:

- The nonce matches the submission.
- The channel is the submission's original `delivery_channel_id` for the same
  Company, never a replacement.
- The clicker's team is in `remote_team_ids_json`. A click from Provena's own team
  returns `provena_member`, so Provena staff cannot decide for the client.
- The status is `pending`, otherwise `withdrawn` or `not_pending`.

Refusals write nothing. `record_submission_decision`:

- Takes an advisory lock per trigger id, then `lock_slack_submission_scope`, which
  follows the canonical suppression lock order. Reverse identity matching uses
  indexes on the canonical raw LinkedIn and email values, including legacy rows
  whose stored normalized columns use an older form. It still matches all people
  sharing an identity; it does not scan and normalize the entire people pool for
  each decision or withdrawal.
- Rechecks access under the lock.
- Uses `submission_decisions.slack_interaction_id` plus `request_hash` for
  idempotency: an identical replay is `replayed`, a different payload is
  `idempotency_conflict`.
- Allows one client decision per submission (`already_decided`).
- Returns `invalid_reason` for an approve with reasons and `empty_pass` for a pass
  with neither reasons nor a note.

The race proof is `scripts/local/slack-decision-concurrency.ts`
(`pnpm test:slack-decision-concurrency`).

## Outbound cards and threads

| Function                    | Behavior                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `post-submission-card-v1`   | Claims a lease with `private.claim_submission_delivery`, signs an action reference, posts the card, settles to `pending`, stores the permalink and posts the transcript in chunks into the card thread. Logic: `packages/application/src/slack-submission-delivery.ts`. A recovery cron resumes deliveries. After repeated definite refusals the database raises a `submission_delivery_failed` task. |
| `update-submission-card-v1` | Replaces the buttons with an outcome line, posts a thread notice and marks the update. Logic: `packages/application/src/slack-decision-card.ts`. Original decision facts stay immutable after a correction.                                                                                                                                                                                           |
| `sync-slack-threads-v1`     | Catches up thread replies with `conversations.replies`.                                                                                                                                                                                                                                                                                                                                               |

- The card is composed in `packages/integrations/src/slack/compose/card.ts` with
  three states sharing one fact body: pending with buttons, decided, withdrawn.
  The body renders note headings and bullets, an optional candidate photo, and
  an optional employer logo beside the employer name. When Slack refuses a card
  post, the withdrawn rewrite or the decided update with `invalid_blocks`, which
  it answers for the whole message when an image URL does not load, the worker
  sends the same card once more without the photo and the logo, keeping the
  employer name text, under the same provider effect. A definite refusal created
  or changed no message, so the second call is safe. An ambiguous outcome, any
  other refusal, and an `invalid_blocks` for a card with no image behave as
  before. The retry is `postCardCall` in
  `packages/application/src/slack-submission-delivery.ts`, which the decided
  update shares.
  Message metadata carries only the nonce. Thread lines come from
  `compose/thread-lines.ts` and modals from `compose/windows.ts`.
- Client and bot replies in the card thread become `app.messages` in a
  `channel = 'slack'` conversation linked through `submissions.slack_conversation_id`.
  `slack_thread_events` receipts dedupe by event id. Edits and deletes land in
  `message_revisions`.
- Presentation is frozen with the delivery snapshot by
  `private.slack_submission_presentation`. It reads the Candidacy's saved profile,
  falling back to the Person's saved profile only when the Candidacy has no
  snapshot. Redacted snapshots omit visuals without falling back. Employer logos
  come from `app.company_facts` by the current job's exact provider company id,
  or from Google's favicon service for the matching job's validated employer
  domain, with the URL shape `apps/web/src/lib/company-logo-url.ts` builds
  (`https://www.google.com/s2/favicons?domain=<domain>&sz=64`). The service
  answers 404 for a domain it has no icon for, which the fail-safe above
  absorbs. `private.is_employer_identity_domain` mirrors `isEmployerIdentityDomain`,
  so a link shortener, a subdomain of one, or `careers.linkedin.com` has no
  logo. `scripts/database/employer-identity-domain-drift.test.ts` fails when the
  SQL and TypeScript host lists differ. Presentations frozen before this
  predicate keep the logo URL they stored, so an earlier card or retry can still
  carry a `/favicon.ico` URL. Names alone
  cannot select another company's stored logo. New snapshots emit
  `presentation.version = 3` since
  `20261104205550_activate_readable_slack_transcripts.sql`; snapshots frozen
  earlier keep version 2. The worker reader and composer support versions 2,
  3 and 4; no snapshot emits version 4 yet. The frozen presentation selects the transcript formatter, so retries
  preserve the formatter, receipt text and chunk boundaries. Snapshots without
  presentation retain the legacy plain-text formatter.
- Transcript composition in `packages/integrations/src/slack/compose/transcript.ts`
  separates exchanges with dividers and bold author and date labels. Version 2
  renders email bodies in Slack `plain_text` sections. The version 3
  formatter uses literal text elements in Slack `rich_text` blocks to preserve
  line and paragraph spacing without interpreting candidate content as markup.
  It converts HTML to paragraphs and inert `text (url)` links, omits appended
  quoted history using the Triage quote policy, and explains missing content.
  Version 4 uses the same blocks but lays HTML out as a mail client draws it:
  `div` and `tr` break a single line, paragraphs, lists, headings and quotes
  leave one blank line, and whitespace-only lines collapse. A formatter never
  changes once a snapshot can select it, because a delivery resumed by another
  build must reproduce its stored chunk text. Stored message and attribution
  evidence remain unchanged.
- `private.slack_submission_presentation` composes the frozen presentation from
  `private.slack_card_visuals` and the version `private.slack_transcript_formatter_version`
  returns, and omits the employer logo when `submissions.employer_logo_removed`
  is set. Activating a formatter version replaces only that one-literal function.
  The snapshot freezes each transcript line through `private.slack_transcript_line`
  over the messages `private.triage_submission_transcript` selects. Submit's
  preview reads the same three functions, and `composeSubmissionTranscript`
  picks the formatter for both delivery and the preview.
- Personal data sent to Slack: candidate full name, headline, optional profile
  photo URL and employer name, the Member's note,
  LinkedIn URL snapshot, role title, the Member's first name, and the full email
  transcript (author names, timestamps, bodies). The internal interested-reply
  alert, which is not client approval, sends name, LinkedIn URL, Company, Role,
  step and reply text to one Provena channel; see [triage.md](triage.md). The content is frozen at claim time in
  `delivery_snapshot_json` by `private.submission_delivery_snapshot`. Outbox
  payloads carry ids only, and sensitive content is read or written only inside
  worker steps.

## Decision model and follow-ups

- Client decisions are `approve` and `pass` (`slackDecisionKinds` in
  `packages/domain/src/slack/decision.ts`). Pass reasons are `brain:<itemId>` for
  Role Brain anti-patterns, a fixed set of reasons, and `already_known`.
- Side effects: the Candidacy moves to `client_approved` or `client_passed`. A pass
  writes a `client_pass` feedback event. `already_known` writes a Company
  suppression through `apply_company_suppression` with reason `client_dnc`, which
  stops outreach for that person at the Company. An open chase task completes.
  Approve reopens the originating Triage thread for the intro email.
- Withdrawal: a Member withdraws from Triage, and archiving a Role withdraws its
  pending cards through `roles_archive_withdraws_slack_submissions`.
- Correction: a Member overrides a decision with a required note through
  `private.record_submission_decision_correction`, with an optimistic lock and an
  idempotency key. It writes immutable `submission_decision_corrections` and
  transitions the Candidacy. The Slack card keeps the original decision.
- Operator task kinds are in `packages/domain/src/slack/tasks.ts`.
  `raise-pending-client-chases-v1` raises `pending_client_chase` after the
  business-day threshold in `app.slack_client_policy`.

## Tables, doors, functions and events

| Kind                     | Names                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables                   | `slack_installations`, `slack_channels`, `slack_channel_requests`, `submissions` and its Slack columns, `submission_slack_transcript_chunks`, `submission_decisions`, `submission_decision_corrections`, `slack_thread_events`, `message_revisions`, `slack_client_policy`, `triage_reply_sends` (intro columns)                                                                                                                        |
| Web doors                | `request_slack_channel`, `resend_slack_invitation`, `request_slack_channel_member`, `request_slack_channel_check`, `load_company_slack_channel`, `load_slack_connection_summary`, `withdraw_submission`, `retry_submission_delivery`, `record_submission_decision_correction`, `load_submission_client_state`, `load_operator_tasks`, `change_slack_operator_task`                                                                      |
| Ingress doors (web role) | `accept_slack_event`, `authorize_slack_action`, `record_submission_decision`                                                                                                                                                                                                                                                                                                                                                            |
| Worker doors             | `claim_webhook_deliveries`, `finalize_webhook_delivery`, `record_slack_invite_event`, `settle_slack_channel_request`, `record_slack_connection_probe`, `record_slack_channel_observation`, `claim_submission_delivery`, `settle_submission_delivery`, `record_submission_transcript_chunk`, `mark_submission_decision_card_updated`, `record_slack_thread_message`, `record_slack_message_revision`, `raise_pending_client_chase_tasks` |
| Functions                | `provision-slack-channel-v1`, `invite-slack-channel-member-v1`, `check-slack-channels-v1`, `process-slack-inbox-v1`, `post-submission-card-v1`, `update-submission-card-v1`, `sync-slack-threads-v1`, `raise-pending-client-chases-v1`. See [background-functions.md](background-functions.md).                                                                                                                                         |
| Events                   | `provena/slack-channel.provision.requested.v1`, `slack-channel.invite.requested.v1`, `slack-channel.check.requested.v1`, `submission.delivery.requested.v1`, `submission.card.update.requested.v1`. Envelopes are in `packages/contracts/src/outbox-events.ts`.                                                                                                                                                                         |

## Web surface

- Company page: `apps/web/src/features/companies/components/company-slack-channel-card.tsx`
  with request, add-person and refresh components.
- Settings: `apps/web/src/features/settings/settings-slack-data.ts` shows the
  connection and channel pills.
- Triage: `submission-delivery-banner.tsx`, `submission-delivery-actions.ts` and
  `client-decision-panel.tsx` handle withdraw, retry and corrections. They need the
  Triage inbox gate and the Slack gate.
- Tasks: `apps/web/src/features/tasks/`. The Slack source opens with the Slack
  gate. LinkedIn sender tasks are a separate source with their own gate and
  doors, described in [linkedin-sender-incidents.md](linkedin-sender-incidents.md).
- Browser suite: `apps/web/playwright.slack.config.ts` with both gates on and fake
  secrets. Worker factories run with injected provider fakes.

## Configuration names

| Name                                | Used by           | Notes                                                                                                                                                            |
| ----------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SLACK_CLIENT_APPROVAL_ENABLED`     | web and workflows | Exact `1` turns the subsystem on.                                                                                                                                |
| `SLACK_SIGNING_SECRET`              | web and workflows | Web verifies signatures and action references. Workflows signs action references. Empty means the card poster treats the gate as off.                            |
| `SLACK_BOT_TOKEN`                   | web and workflows | Web uses it for modals and ephemeral replies. Workflows uses it for everything else.                                                                             |
| `SLACK_CORE_MEMBER_USER_IDS`        | workflows only    | Exactly three distinct ids. Workflows config refuses to start when the gate is on and they are invalid. Provisioning refuses with `core_members_not_configured`. |
| `SLACK_INTERESTED_REPLY_CHANNEL_ID` | workflows only    | The internal interested-reply channel. Independent of the gate; with it set, deploys forward `SLACK_BOT_TOKEN` to workflows. Never a client channel.             |

Web config does not refuse missing secrets. The route answers 503 instead.

## Known gaps

- `packages/integrations/src/slack/manifest.yaml` cites "ADR 0004". No ADR file
  exists in the repository.
- The installation type `client_workspace` is allowed by the schema and no code writes it.
