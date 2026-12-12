# Triage

Triage takes an inbound candidate reply to a Member decision, an optional AI
reply, and a submission to the client. Drafting and reply sending are in
[triage-replies.md](triage-replies.md). Sending owns reply capture, see
[sending-authority.md](sending-authority.md). Slack delivery and client decisions
are in [slack-client-approval.md](slack-client-approval.md).

## Flow

1. **Capture.** `process-webhook-inbox-v1` (`reply_received` branch in
   `apps/workflows/src/inngest/process-webhook-inbox.ts`) normalizes the body
   (`packages/integrations/src/outreach/reply-content.ts`) and calls Sending's
   `reduceInboundObservation`. Sending matches the enrollment, runs `record_reply`
   or `record_unattributed_inbound`, binds the conversation thread, and writes
   `app.reply_classification_handoffs` plus the outbox event
   `provena/reply.classify.requested.v1`. The provider history poll is a second
   path into the same reducer. Client mailbox content must first pass Sending's
   historical-recipient privacy admission. Mail from unknown recipients or
   predating outreach does not reach the Triage thread, classifier or draft
   inputs. Other correspondence with a previously contacted person can pass
   this admission because reliable outreach thread evidence may be absent.
2. **Thread opens in SQL.** The trigger `replies_open_triage_thread`
   (`private.open_triage_thread_on_reply`) sets the conversation's
   `triage_state = 'unread'`, bumps `triage_lock_version` and, for a handled
   thread, stamps `reopened_at` and `reopened_from_outcome`.
3. **Outreach stops at capture.** The stop cascade belongs to `record_reply`, so a
   hand-linked reply stops the same work. Managed LinkedIn original targets receive
   separate negative intents in that same transaction. Incomplete scope aborts
   capture or linkage. See [linkedin-controls.md](linkedin-controls.md).
   LinkedIn replies arrive through the inbox reducer or a Member link of a
   quarantined observation. See [linkedin-inbox.md](linkedin-inbox.md). Inbox
   rows and threads carry `channel`. A LinkedIn thread has no Email addresses,
   subject, Email reply composer or unmatched linking, and the Email reply send
   refuses it as `channel_unsupported`. It has its own LinkedIn composer
   instead; see [triage-replies.md](triage-replies.md#linkedin-reply). Submit
   works as for Email: the thread carries `submissionInFlight`, and the client
   card names outbound LinkedIn messages after the conversation's LinkedIn
   sender, as the thread does. After the client approves, the introduction is
   a LinkedIn reply from the thread, since a LinkedIn-only candidate has no
   email for the intro.
   Counts and the badge add `linkedinReviewCount` for pending LinkedIn
   quarantines, which the Unmatched tab lists.
4. **Accept.** `accept-reply-v1` (`apps/workflows/src/inngest/accept-reply.ts`)
   runs `private.accept_reply_handoff` in one step. It marks the reply accepted,
   transitions a matched Candidacy to `replied`, requests classification,
   acknowledges the dispatch generation and writes an audit row. With the
   classifier unavailable the reply is still accepted with
   `classification_state = 'not_enabled'`.
5. **Classify.** The request writes `reply_classification_jobs` and
   `provena/triage-classification.run.requested.v1`. `classify-reply-v1` claims,
   calls the model and completes in one step, then sets the label. A Member's
   label is never overwritten. The first applied `interested` label on a
   conversation also requests an internal Slack alert (see below).
6. **Member works the inbox** at `/triage`. A Member opens, relabels, tags or
   classifies again, then decides: Decline, Not interested or Submit. An unmatched
   thread can be linked or dismissed.
7. **Optional draft.** A reply draft or submission note writes
   `message_draft_jobs` and `provena/message-draft.generate.requested.v1`.
   `generate-message-draft-v1` writes `message_drafts` after grounding checks.
8. **Reply send.** The send freezes the text into `triage_reply_sends` and emits
   `provena/triage-reply.send.requested.v1`. `send-triage-reply-v1` claims the row,
   rechecks suppression and the mailbox, and calls the provider's reply endpoint
   once as a claimed provider effect.
9. **Submit.** `private.submit_from_triage` closes the thread `submitted`, inserts
   `app.submissions` in `awaiting_delivery` and freezes transcript rows. It
   requests delivery, which `post-submission-card-v1` performs. Before submitting,
   the dialog reads `private.load_triage_submission_card_preview` and draws the
   Slack card with `composeSubmissionCard` and its thread replies with
   `composeSubmissionTranscript`, the composers delivery uses. The preview reads
   the visuals, transcript lines and formatter version the snapshot would freeze
   and calls no Slack method. The server action asks each card image's host for
   its status, type and, for a generic or missing type, bounded file signature
   through `@provena/integrations/slack/image-check`, over the pinned public-address
   transport of `jd-extraction`. A refused image previews the card without the photo
   and the logo, as delivery's `invalid_blocks` retry posts it. The Member may
   remove the employer logo; the choice is stored in
   `submissions.employer_logo_removed`, belongs to the command hash only when
   chosen, and leaves `app.company_facts` unchanged. The shared card composer
   converts Markdown headings and double-asterisk bold into Slack mrkdwn.
   The headline uses the newest profile headline, then the saved Person headline,
   then the profile's current title and employer. A redacted newest profile has
   no headline. Employer logos join the scoped profile's company id to the same
   provider in `app.company_facts`, including Exa ids.
10. **Late reply.** A later reply reopens a handled thread as unread and keeps the
    earlier outcome. After a confirmed intro, a reopened thread cannot submit again
    (`supabase/migrations/20261002040000_block_resubmission_after_intro.sql`).

## Thread model

- The thread is `app.conversations`. Triage columns: `triage_state`
  (`unread`, `open`, `handled`, null for a non-Triage thread),
  `triage_lock_version`, `triage_last_actor_member_id`, `close_outcome`
  (`submitted`, `declined`, `not_interested`, `dismissed`), `reopened_at`,
  `reopened_from_outcome`, `last_inbound_at` and `current_label`.
- The reply is `app.replies`, keyed by `message_id`. Triage columns:
  acceptance and acknowledgement facts, `classification_state`
  (`not_requested`, `requested`, `labelled`, `failed`, `not_enabled`,
  `awaiting_content`), a bounded `classification_rationale` and
  `current_label_source` (`ai`, `member`).
- The domain mirror is `packages/domain/src/triage/thread.ts`: states, tabs
  (`interested`, `not_interested`, `other`, `unmatched`), edge tags in
  `triage_edge_cases`, and row badges in priority order.
- `private.fold_triage_thread_on_message_move` merges Triage facts when Sending
  repoints messages. A reviewed ownerless message carries its own received time,
  not another source message's handled or closing facts, into the target thread.
- Acceptance and acknowledgement are separate facts. A redelivered older
  generation is `already_accepted` or `stale_generation`
  (`packages/application/src/triage/intake.ts`).
- Missed handoffs are swept by the `accept-due-triage-reply-handoffs` step of
  `reconcile-sending-v1`, one transaction per row to avoid Candidacy deadlocks.
- A body-less reply waits as `awaiting_content`. When the poll attaches the body
  the step `request-triage-classification-for-arrived-content` requests
  classification (`packages/application/src/triage/content-arrived.ts`).
- Unmatched replies carry no label and cannot be classified. A Member can link one
  (`private.link_unmatched_reply`, which moves it into the enrollment's
  conversation then runs the stop cascade, pipeline transition and classification
  request) or dismiss it (`private.dismiss_unmatched_reply`). Application code:
  `packages/application/src/triage/unmatched.ts`.
- `private.load_historical_reply_reviews` includes pending ownerless replies,
  even terminal-only history or older messages in handled threads.
- Choices use immutable mailbox/address ownership on the same connection and
  Company. Claims must predate observation and message; current assignment and
  later claims cannot determine the owner. Archived owners cannot be selected.
- `private.review_historical_reply` takes an exact message and enrollment or
  dismissal, expected thread version and idempotency key. It rechecks scope under
  locks, refuses a concurrently moved conversation mapping before effects, and
  writes a per-message receipt and identifier-only audit. Legacy linking refuses
  pending review and dismissed replies rather than guessing the newest enrollment.
- Linking moves only the selected reply and applies candidate, classification
  and stop rules. A terminal source keeps its enrollment and membership states;
  live work for the same Person at the Company receives Stop intent. Dismissal
  resolves only that reply. Latest-message dismissal closes the thread even with
  older pending reviews; older decisions preserve the latest closing facts.
  Neither decision resumes sending. See [hold behavior](sending-authority.md#observation-history-and-reply-handoff).
  The doors are in `supabase/migrations/20261117024949_add_historical_reply_review.sql`.

## Classification

- Labels: `interested`, `not_interested`, `other`
  (`packages/domain/src/triage/labels.ts`). Trigger kinds: `intake`,
  `content_arrived`, `retry`.
- Input: thread messages (direction, sender kind, body), the Role title and the
  Company name. No profile, Brain, addresses or headers.
- Output: `{label, rationale}` strict
  (`packages/contracts/src/triage-classification.ts`). An over-length rationale is
  invalid output and is never truncated.
- Adapter: `packages/integrations/src/triage/openai-reply-classifier.ts`. See
  [ai-platform.md](ai-platform.md).
- Worker: `classify-reply-v1` serialises per Company. A retryable failure throws,
  a busy claim throws `RetryAfterError`, a terminal failure returns. Application:
  `runReplyClassification` in `packages/application/src/triage/classification.ts`.
  The index `reply_classification_jobs_one_active_key` allows one live job per
  reply.
- Dead letter: `settleReplyClassificationFailure` waits out a live lease and calls
  `private.dead_letter_reply_classification`. The reply ends `failed` with
  `workflow_retries_exhausted` and shows as needing a label.
- Completion (`private.complete_reply_classification`) writes `predicted_label`,
  appends `reply_label_events` with source `ai`, and sets `current_label` only if
  the source is not `member`.
- Classify again: `classifyAgainAction` in
  `apps/web/src/features/triage/triage-actions.ts` calls
  `private.request_reply_classification` with kind `retry`. Refusals include a live
  job, a Member label, unavailable content, unmatched, unavailable prompt and
  `retry_limit_reached`, because each request is a paid call.

## Interested reply alert

- Trigger: `private.complete_reply_classification` calls
  `private.request_interested_reply_notification` when the classifier's label is
  applied and sets the conversation's `current_label` to `interested`. A Member
  relabel, a preserved Member label, a closed thread and an unlabelled reply
  never alert. With `TRIAGE_CLASSIFIER_ENABLED` off there is no label and no alert.
- Intent: one `app.interested_reply_notifications` row per conversation (unique
  `conversation_id`) and the outbox event
  `provena/interested-reply.notify.requested.v1`, in the label's transaction. A
  later interested reply, a replay or a retry finds the row and adds nothing.
- Worker: `notify-interested-reply-v1`
  (`apps/workflows/src/inngest/notify-interested-reply.ts`) runs
  `postInterestedReplyAlert` in
  `packages/application/src/triage/interested-reply-alert.ts`. The claim reads the
  candidate's name, LinkedIn, Company, Role, the attributed step and the reply
  body. The step is the sequence step on the reply's Sending observation, or none.
- Channel: only `SLACK_INTERESTED_REPLY_CHANNEL_ID`. Unset, the claim settles the
  alert `skipped`. A channel id found in `app.slack_channels` settles it `refused`.
  The bot token comes from `SLACK_BOT_TOKEN` through `createInternalSlack`, without
  `SLACK_CLIENT_APPROVAL_ENABLED`.
- Message: `composeInterestedReplyAlert` in
  `packages/integrations/src/slack/compose/interested-reply.ts`. Values are
  escaped, the reply is literal rich text with the Triage quote rule applied and
  is shortened past 2,400 characters. It links to `/triage?thread=`.
- Failure: a Slack error releases the row for retry, one minute after the first
  attempt and doubling after each one. After five event retries, about half an hour,
  the row is `dead_lettered` and the failed run is reported to Sentry. A five-minute cron resumes pending rows whose event was
  lost, and the claim dead-letters after ten attempts. A lost Slack answer is
  retried, so the alert can repeat; it is never silently dropped.

## Decisions and concurrency

Every Member command takes `expectedLockVersion` and `idempotencyKey`. A stale
write returns `triage_conflict` and names the Member who acted first
(`packages/application/src/triage/decisions.ts`, `thread-commands.ts`).

| Command                   | Door (`private.*`)                                | Effect                                                                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open                      | `open_triage_thread`                              | `unread` to `open`. No lock version.                                                                                                                                                                                                                                 |
| Relabel                   | `relabel_triage_thread`                           | Member label, final. Writes `reply_label_events`. Notes via `annotate_reply_label_event`.                                                                                                                                                                            |
| Tag                       | `tag_triage_thread`                               | Writes `triage_edge_cases`.                                                                                                                                                                                                                                          |
| Decline                   | `decline_triage_thread`                           | Closes `declined`. Writes a `triage_decline` feedback event. Suppresses nobody.                                                                                                                                                                                      |
| Not interested            | `close_triage_thread_not_interested`              | Calls `apply_company_suppression` first, in the same transaction, then closes `not_interested`. Shows `stopping_at_provider` until Sending confirms the stop.                                                                                                        |
| Submit preview            | `load_triage_submission_card_preview`             | Reads the card facts, visuals and transcript lines Submit would freeze. Applies Submit's actor, thread and owner checks without its lock. Writes nothing.                                                                                                            |
| Submit                    | `submit_from_triage`                              | Closes `submitted`, inserts the submission with the logo choice, freezes the transcript, pins the approved Role Brain version. Refusals include `submission_in_flight`, `client_passed_for_role`, `intro_already_sent`, `role_brain_unapproved`, `draft_not_usable`. |
| Link or dismiss unmatched | `link_unmatched_reply`, `dismiss_unmatched_reply` | See thread model.                                                                                                                                                                                                                                                    |

- Thread closes go through `private.close_triage_thread_internal`, which sets
  `handled`, the outcome and reason and bumps the lock version.
- Triage commands that call Sending cascades take Sending's lock order (Company and
  Person before Candidacy). Two Submits on sibling threads of one Candidacy
  serialise. `submissions_one_open_post_idx` allows one open submission per
  Candidacy. The proofs are `scripts/local/verify-triage-decision-concurrency.ts`
  and the verifiers chained in `pnpm test:enrollment-control-concurrency`.
- `private.reopen_dismissed_unmatched_reply` exists for operators. No Member path
  calls it.
- A thread whose Role is archived or whose Company is not active
  (`private.triage_thread_owner_is_live`) stays in the inbox. Open, a
  hand-written Reply, Decline and Not interested accept it, so a late matched
  reply can be answered and closed. Relabel, tag, classify, reply and
  Submit-note drafts, Submit and its preview, the intro, and linking or
  dismissing an unmatched reply refuse it as `not_found`: the reply prompt does
  not know the Role is closed, so a drafted reply would keep recruiting for it.
  Both thread reads report the owner's state as `ownerActive`, and the screen
  opens Reply as a hand-written reply and turns Submit off there. An unmatched
  reply that reaches an archived Role's mailbox can be opened but not closed.

## Submission to the client

The submission starts `awaiting_delivery` and moves through the status set in
`app.submission_status` (`draft`, `posting`, `pending`, `approved`, `passed`,
`bypassed`, `post_failed`, `awaiting_delivery`, `withdrawn`).
`request_submission_delivery_internal` emits
`provena/submission.delivery.requested.v1`, or holds the submission when no
channel exists, the channel is unhealthy or the gate is off. Withdraw and retry are
`withdrawSubmissionAction` and `retrySubmissionDeliveryAction` in
`apps/web/src/features/triage/submission-delivery-actions.ts`. Cards, decisions
and corrections are in [slack-client-approval.md](slack-client-approval.md).

## Gates and phases

| Gate (exact `1`)                | Read by           | When off                                                                                                                                                 |
| ------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRIAGE_INBOX_ENABLED`          | web only          | `/triage` renders the unavailable screen and reads nothing. Every action returns `not_enabled`. Intake still runs in workflows.                          |
| `TRIAGE_CLASSIFIER_ENABLED`     | web and workflows | Workflows accept every reply as `not_enabled` and request no job. Adapters fail closed. Web refuses Classify again.                                      |
| `TRIAGE_REPLY_SEND_ENABLED`     | web and workflows | Web disables Reply and the reply-draft actions. Workflows need the gate, the provider execution gate and key, otherwise deliveries finish `not_enabled`. |
| `HEYREACH_MANUAL_REPLY_ENABLED` | web and workflows | Web turns Reply off on LinkedIn threads with "not available yet" and refuses the LinkedIn reply action before the database. Email Reply is unaffected.   |

The thread read returns an `availability` object (`closingDetails`, `submission`,
`unmatchedLinking`, `replySend`) that says which groups the database revision
fills (`packages/application/src/triage/inbox.ts`). The web renders absent groups
as not available (`apps/web/src/features/triage/view-model.ts`).
Acceptance stories are `apps/workflows/testkit/verify-triage-phase1-acceptance.ts`
and `verify-triage-phase2-acceptance.ts`, run by `pnpm test:triage-acceptance`.

## Tables, doors and functions

- Tables: `conversations`, `messages`, `replies`, `reply_classification_handoffs`,
  `reply_classification_jobs`, `reply_label_events`, `reply_label_event_notes`,
  `triage_edge_cases`, `interested_reply_notifications`, `submissions`,
  `submission_transcript_messages`. Draft and
  send tables are in [triage-replies.md](triage-replies.md).
- Doors: `accept_reply_handoff`, the `request_`, `claim_`, `complete_`, `fail_`
  and `dead_letter_reply_classification` family, the `claim_`, `settle_` and
  `dead_letter_interested_reply_notification` doors and
  `list_interested_reply_notifications_to_resume`, `load_triage_inbox`,
  `load_triage_counts`, `load_triage_badge`, `load_triage_thread` and the
  thread commands in the table above.
- Functions: `accept-reply-v1`, `classify-reply-v1`, `notify-interested-reply-v1`
  and the Triage steps of
  `reconcile-sending-v1`. See [background-functions.md](background-functions.md).

## Web surface

- Route `apps/web/src/app/(workspace)/triage/page.tsx` calls `requireMember`,
  applies the gate and loads regions in parallel. Search parameters are parsed in
  `triage-search-params.ts`.
- Loaders in `apps/web/src/features/triage/` end in `-data.ts`. `triage-read.ts`
  never throws and turns a failure into `unavailable` with a correlation id.
- Every active Member reads every thread. Scope is a projection, not an
  authorization (`packages/application/src/triage/inbox.ts`).
- Actions are `"use server"` modules gated on the inbox: `triage-actions.ts`,
  `triage-decision-actions.ts`, `triage-submit-actions.ts`,
  `triage-reply-actions.ts`, `triage-linkedin-reply-actions.ts`,
  `triage-unmatched-actions.ts`,
  `submission-delivery-actions.ts`, `submission-correction-actions.ts`.
- `apps/web/src/features/triage/components/historical-reply-review.tsx` attaches
  review controls to each pending message, with Role and enrollment choices.
  An unavailable review read keeps the thread visible and blocks legacy linking.
- Pending review keeps handled threads in the default inbox, tab counts and
  navigation badge within existing scope. `pendingHistoricalReplyReview` marks
  these rows without changing handled or closing facts.
- `triage-command-runner.server.ts` is the shared command path.
  `triage-runtime-availability.server.ts` fails closed on unreadable config.

## Personal data

- Bodies live in `app.messages.body_text` and `body_html`,
  `app.triage_reply_sends.body_text`, `app.message_drafts`, `app.submissions`
  note text and `app.submission_slack_transcript_chunks`. Provider HTML is
  converted to inert text before storage. `app.ai_runs.output_json` holds label and
  rationale.
- Events carry identifiers only. `recordId` is a job, send, submission or
  interested-reply notification id.
- The interested-reply alert sends to the internal channel the candidate's full
  name, LinkedIn URL, Company name, Role title, sequence step and reply text. The
  notification row holds identifiers and codes only.
- Each AI or send attempt is one step that returns outcomes and codes only.
- The web logs operation, correlation id and outcome only.

## Known gaps

- Triage adds no redaction for `app.messages` bodies. Raw webhook payloads are
  redacted by `redact-webhook-payloads-v1`.
