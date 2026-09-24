# Triage — architecture

| Field                    | Value                                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Status                   | `Draft — revision 7, 2026-09-18; accepted by the owner as the delivery-planning baseline (revision 2); reconciled with migrations 1–3, the shipped slices and the reply spike` |
| Owner                    | Tharsihan                                                                                                                                                                      |
| Inputs                   | [`requirements.md`](./requirements.md) (Draft, T1–T35), [`screens.md`](./screens.md) (TS1–TS59, seven flows), [`mockup-audit.md`](./mockup-audit.md)                           |
| Evidence                 | [`understanding.md`](./understanding.md), [`outreach-handoff.md`](./outreach-handoff.md)                                                                                       |
| Verified repository base | `02383c49` (`origin/main`, 2026-09-16, schema head `20260916140000`) — Triage-relevant objects unchanged since `df7561e1`                                                      |
| Sending QA               | PRs #473, #477 and #480 merged 2026-09-16. Their migrations touch Sending's reply/completion reducers, not the objects designed here                                           |
| Scope                    | Email only. Three phases (T7). No HeyReach, no Slack, no intro email                                                                                                           |

**Revision 3 (2026-09-17): reconciled with migration 1 implementation.**
Designing TRI-02 against the schema found sentences here that the code could
not honour. The changes, each in place below:

- `annotate_reply_label_event` appends to a new immutable
  `reply_label_event_notes` table; `reply_label_events` and `feedback_events`
  are immutable and are never updated (§3.4).
- Sending's thread binding can delete a conversation after a reply landed on
  it, so tags no longer point at a conversation (`edge_case_id` and
  `triage_edge_cases.conversation_id` are dropped) and a Triage-owned fold
  trigger on `messages` merges thread state; the dependency is new request X7
  (§3.3, §4).
- `triage_state` is nullable (null = not a Triage thread) because a
  conversation exists before any reply (§3.3).
- Intake records the acknowledgement outcome on the reply; the backfill lists
  the due handoffs with their highest _published_ generation and accepts each
  in its own transaction, so no transaction locks two candidacies (§3.1,
  §3.10).
- Gate on with no active prompt is `not_enabled`/`prompt_unavailable`; the
  classification request is split into an internal body, a web wrapper and a
  worker wrapper (§3.1, §3.2).
- Migration 1 ships four reads, not six; `close_reason_summary`,
  `triage_accepted_by_member_id` and the two linking/delivery reads move to
  migration 2 (§3.3, §5).
- `complete_operator_task` is worker-only with allow-listed keys (§3.8, §10).
- X4 is recorded as false today (§4).

**Revision 4 (2026-09-17): reconciled with migration 2 implementation.**
Building TRI-08 found that conversations are too short-lived to anchor
anything durable, and that two commands would invert Sending's lock order. The
changes, each in place below:

- A Submission anchors on `submitted_from_reply_message_id`, a foreign key to
  `replies`; there is no `triage_conversation_id`, because a merge or a link
  deletes conversations and messages survive both (§3.6).
- Drafting splits in two: `app.message_draft_jobs` holds the request, attempt,
  fenced claim and failure, and the `message_drafts` row is written only when a
  job completes, because a draft cannot exist without its text. The
  `provena/message-draft.generate.requested.v1` `recordId` is the job id
  (§3.5).
- A dismissal records a new edge-case type, `not_a_candidate`. It is a system
  type beside the five Member-writable tags, never one of them, so the reads
  never show a dismissed thread as Tagged and its row carries the closed pill
  (§3.3, §3.8).
- Not interested and link take Sending's canonical ancestors before any Triage
  row, through `lock_triage_suppression_scope` and `lock_triage_link_scope`,
  and a concurrency verifier races each against the Sending writer (§1.5).
- Link is addressed by `replyMessageId`, moves the reply into the enrollment's
  conversation, deletes the source conversation when it is left empty, and
  returns the surviving conversation id for the web to follow (§3.8).
- Migration 2 keeps the stored runtime floor (`20260917042941`) and the worker
  minimum (`20260917044000`) and raises only `WEB_MIN_SCHEMA_REVISION` (and
  `MAX`) to its own revision: the thread read fills groups an earlier exact
  reader rejects, and only the web reads that document (§5). This supersedes
  the earlier decision to raise the floor itself.
- Review fixes (2026-09-17), each in place below:
  - `lock_triage_link_scope` repeats its membership, enrollment and target
    conversation discovery under the locks and raises `40001` when any of them
    changed, so a release that enrolls the candidate while the link waits is
    never linked past; the repository answers that as a retry-safe
    `triage_conflict` (§1.5, §3.8).
  - `request_message_draft` locks the candidacy for update, so two requests on
    sibling threads of one candidacy serialise and the second is refused as
    `draft_in_progress` (§3.5).
  - A link with no enrollment converts the unmatched conversation in place
    only when every other reply in it came from the linked reply's address;
    otherwise the linked reply alone moves into a new conversation on the
    candidacy (§3.8).
  - A provider-connection mismatch on link is the named refusal
    `provider_connection_mismatch`, decided before anything is written, not
    SQLSTATE `55000` (§3.8).
  - Submit stores a LinkedIn snapshot only when the identifier normalises
    through `private.normalize_linkedin_url`, as `https://` plus that normal
    form, and a check enforces the form (§3.6).
  - Not interested also suppresses the thread's `replies.linked_from_address`
    values as email identifiers (§3.4).
  - `reopen_dismissed_unmatched_reply` is granted to no runtime; the operator
    runbook runs it as an administrator (§3.8).
  - Submit refuses a source draft an earlier submission already used as
    `draft_already_submitted` (§3.6).
  - A draft claim whose thread's owner is no longer live, or whose thread was
    closed, cancels the job, its run and its AI run and answers `stale`
    without a provider call (§3.5).
  - Constraints added to populated tables (`job_runs`, `conversations`,
    `replies`) are added `not valid` and validated as a separate statement.
- Implementation details the contracts now name: the shared reason validator
  `triage_decision_reason` takes the text length limit as a fourth argument;
  and the pending provider stop after Not interested is found through the
  suppression hold that names the stop, not by the stop's cause (§3.4, §3.8).

**Revision 5 (2026-09-17): reconciled with migration 3 implementation.**
Building TRI-14 applied revision 4's lesson to the send and found the gaps a
double send would slip through. The changes, each in place in §3.7:

- `triage_reply_sends` anchors on `reply_to_message_id` (a foreign key to
  `replies`) and has no conversation column; the thread is that message's
  current conversation. The one-live-send key is a generated
  `active_candidacy_id`, live until `completed_at`, so an `ambiguous` send
  keeps Reply off and a merge cannot fold two live sends into one thread.
- The send row carries `provider_effect_key`
  (`v1|instantly_email_reply|<send id>`, scope `provider_effect:instantly`),
  which is the effect name's registration. A claim whose lease lapsed is taken
  over only when no effect row exists; any effect row makes the send
  `ambiguous` instead, because the executor claims the effect before it calls.
- A lifecycle trigger freezes the intent, keeps settled rows immutable and
  allows only forward moves, so `ambiguous` can never return to `claimed`.
- `request_triage_reply_send` moves the thread lock version, so a decision or a
  second reply composed before the send conflicts. It also refuses
  `thread_unmatched`, and `invalid_body` through the SQL backstop.
- Settling `ambiguous` raises the operator task
  `triage_reply_send_ambiguous:<sendId>` in the same transaction;
  `record_ambiguous_triage_reply_sent` completes it and the held effect row.
- Reconciliation is three worker functions: the due list
  (`list_ambiguous_triage_reply_sends_due`, at most 50, five minutes after the
  ambiguity), the status-fenced record, and
  `settle_unmatched_ambiguous_triage_reply_send`, which counts at most one pass
  per reconcile run and none before the five minutes, and fails the send on the
  second counted pass.
- Mailbox usability enumerates the usable side: not retired, warm-up
  `not_started | warming | ready | paused`, no halt other than a bounce or
  complaint rate, the thread's own connection, a domain that is `provisioning |
warming | ready`, and an Instantly connection that is `connected | degraded`.
- Review fixes (2026-09-17): a reply whose sender address differs from the
  Person's and was never stored (a matched reply with `address_differs` and no
  `linked_from_address`) is refused `recipient_unverified` at request and claim,
  and a linked reply is suppression-checked and answered at its own address;
  counted reconciliation passes are at least fifteen minutes apart
  (`last_reconcile_pass_at`); a late acceptance on a send a takeover made
  ambiguous is recorded sent, and a takeover over an already completed effect
  records the send sent; `list_triage_reply_sends_due` (worker, at most 100)
  lists every unsettled send reconciliation does not own -- named as excluding
  `ambiguous`, so a status added later is recovered rather than silently
  unlisted -- once it is queued five minutes or claimed with a lapsed lease;
  the age maintenance it applies to each is
  `private.maintain_stuck_triage_reply_send`, which expires a send unsettled
  for a day whose provider effect row is absent and raises
  `triage_reply_send_stuck:<sendId>` after an hour, completed when the send
  settles. `private.sweep_stuck_triage_reply_sends` (worker, at most 100) runs
  that same maintenance over every due send and is the path the worker takes
  whatever its reply-send gates say, because neither expiry nor the task
  contacts a provider: without it a send queued while only the web's gate is on
  never reaches a terminal state and its candidacy's live key refuses every
  later reply for good; the claim returns the Company name for the closing. One live
  send per candidacy means a second thread of the same candidacy waits until the
  first send settles.
- The thread read (patched in place) makes reply sending available and fills
  `actionRow` with `latestReplySend` (`sendId`, `status`, `errorCode`, `live`,
  `ambiguous`, `onThisThread`, `createdAt`, `sentAt`,
  `sentByMemberDisplayName`, and `bodyText` only for a refused or failed send),
  `mailboxUsable`, `providerConnected`, `recipientUnverified`, `replyComposer`
  (`sender` and `subject`) and `replySendBlockedBySiblingThread`; the
  migration-1 placeholders `latestReplySendState`, `latestReplySendRefusalCode`
  and `replySendEnabled` are gone, because the gate is runtime configuration.
  `recipientSuppressed` is the claim's own suppression predicate, so Reply is
  off wherever the send would be refused `person_suppressed` -- including an
  address-only suppression the Person does not carry.
  `WEB_MIN_SCHEMA_REVISION` moves to migration 3 with the thread read, and
  `WORKER_MIN_SCHEMA_REVISION` moves there with the reply-send worker; the
  stored floor stays. A send the database itself records sent (a takeover over a
  completed effect) stores the delivered text with the composed closing; a late
  acceptance under the effect key is recorded even while a takeover holds a
  newer claim; a send unsettled for a day with no provider effect row of its own
  is refused `send_expired` at claim and by recovery, whether it is queued or
  claimed, and a send whose thread a Member closed while it waited is refused
  `thread_closed` at claim.
- For the composer: `replyComposer.answerableReplyMessageId` names the reply a
  send would answer, `load_triage_message_draft_state` gives `job` and `draft`
  a `sourceReplyMessageId`, and the web-granted `discard_message_draft`
  discards a suggested, edited or approved draft (`discarded |
already_discarded | not_found | actor_forbidden | triage_conflict`; a sent,
  submitted or live-send draft conflicts).
- A reply draft's sources are both sides of the thread (label `thread`), the
  approved Role Brain version, the current Company Brain version and the
  mailbox (`sending_inbox`, kept on the AI run only). The Company Brain summary
  is its `what_they_do` items. A thread no mailbox carried is refused
  `not_found`.

**Revision 6 (2026-09-18): the pending provider stop is narrower than the
screens promised, and the close-out follow-ups are recorded.** Owner-approved
after TRI-01…TRI-16 merged.

- The pending-stop states after Not interested (screens TS27, TS28 and the row
  pill) are reachable only while the Person still has live work at this
  Company. `private.load_triage_thread` derives `providerStopPending` from a
  `suppression` hold on an unsettled stop transition, and
  `private.cascade_company_suppression` writes that hold only for enrollments
  in `pending | active | stopping | paused`. The thread's own enrollment is
  already `replied` by the time a Member can close the thread —
  `private.apply_reply_stop_cascade` set it there when the reply landed — so it
  takes no hold and queues no stop. A Not interested on a Person with no other
  live enrollment at the Company therefore closes straight to the Not
  interested pill, with no banner. Screens §H, §B badge 7 and §E TS27/TS28 are
  narrowed to say so; no command, read or copy changes (§3.4, §3.8).
- Follow-ups that outlived the tickets and are now carried as open items in
  [`plan.md`](./plan.md): `app.person_profile_snapshots` has had no writer since
  PR #497 removed Sourcing's, so `request_message_draft` for a Submit note
  always refuses `no_profile_snapshot` outside seeded tests (§3.5, §3.6);
  `private.link_unmatched_reply` does not return the outbox row it appends, so
  classification after a link waits for the generic dispatcher's next minute
  rather than a post-commit wake (§3.8); and a Submission transcript is only
  header-redacted in the preview, so a shared redaction helper is needed before
  a transcript reaches a client through the Slack slice (§3.6).

**Revision 7 (2026-09-18): reconciled with the reply spike's step 5.** TRI-13's
third run attempted the cross-mailbox reply §9 assumed the provider would
refuse, and the provider accepted it. Instantly enforces no mailbox ownership on
`POST /emails/reply`: any `eaccount` connected to the workspace may reply onto
any thread in it. Nothing in the design changes, because the design never
delegated the choice of mailbox to the provider — but I13 loses the safety net
it was quietly assumed to have, and is now the only thing standing between a
defect and a reply arriving from a mailbox the candidate has never heard from.
Recorded in §3.7 against I13 and in §9's risks; evidence in
[`reply-spike-evidence.md`](./reply-spike-evidence.md).

This document turns the requirements into systems, persistence, commands,
background work, transport and tests, in the same shape as
[Sending's architecture](../sending/architecture.md). It prescribes contracts,
not code. Where it names a table, function or event it is either evidenced in
`understanding.md` or introduced here under §5.

**Two rules run through every system.** Sending's reply command, identity
matching, holds, suppression cascade and Members projection are not edited by
Triage; where Triage needs a change in them it is a named cross-lane request
(§4). And no Triage write ever contacts a provider inside a transaction: the
one provider write, the reply send, is a claimed effect executed by a worker
after the intent is committed.

---

## 1. The verified starting position

### 1.1 Existing foundations Triage builds on

| Asset                                                                                                                                                                                                                                                                                                               | Evidence                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.conversations` (`status open\|closed\|unmatched`, ownership check that permits null Company/Role/candidacy only when unmatched), `app.messages` (`content_availability`), `app.message_participants`, `app.replies`, `app.enrollment_conversations`                                                            | baseline `20260830020852:2123`, `:2162`, `:2247`, `:2313`; `20260908050000:400`, `:504`                                                                |
| `app.reply_classification_handoffs`, `app.reply_handoff_dispatches`; `private.record_reply`, `record_unattributed_inbound`, `acknowledge_reply_handoff`, `recover_reply_classification_handoffs`, `backfill_reply_classification_handoff`                                                                           | `20260908050000:431`, `:468`, `:2973`, `:2702`, `:3678`, `:3526`, `:3612`                                                                              |
| `provena/reply.classify.requested.v1` registered with lane `interactive` and published by the generic dispatcher, envelope with `dispatchGeneration`, unconsumed                                                                                                                                                    | `packages/contracts/src/outbox-events.ts:327`, `:467`                                                                                                  |
| `app.reply_label` = `interested \| not_interested \| other`; `app.reply_label_events` (`source ai\|member`, actor check); `app.triage_edge_cases` (five legacy types); `app.message_drafts` + `message_draft_sources`; `app.submissions` + `submission_status`                                                      | baseline `:60` (rebuilt `20260830224500:38-57`), `:2349`, `:2367`, `:2395`, `:2448`; `submissions_one_open_post_idx` on `posting\|pending`             |
| `app.feedback_events` kinds `reply_label_correction`, `triage_decline`, `candidate_not_interested`, `copy_redraft`; `candidate_not_interested` requires `actor_kind = 'person'`                                                                                                                                     | `20260830224500:73-83`; `20260904140000_campaign_redraft_feedback.sql`                                                                                 |
| `private.transition_candidate(...)` (single writer of `candidacies.current_pipeline_state`; legal `published\|in_sequence → replied`, `replied → submitted`); `transitionCandidate` use case                                                                                                                        | `20260907023923:557`; `20260830215826:12-48`; `packages/application/src/candidate-pipeline.ts`                                                         |
| `private.apply_company_suppression(actor, auth, company, display_name, reason, source_type, identifiers, occurred_at, correlation)` with the shared cascade; `private.find_person_suppression(company, person)`                                                                                                     | `20260908030000:355`; Sending §3.7                                                                                                                     |
| `private.raise_operator_task(type, dedupe_key, subject_type, subject_id, reason_code)` — raise only, no completion function                                                                                                                                                                                         | `20260903000639:227-262`; `20260908050000:3823-3871`                                                                                                   |
| AI job pattern: `app.ai_prompt_versions`, `ai_runs`, `ai_run_sources`, `job_runs` (claim token, lease, execution attempts); fenced `claim_/complete_/fail_/dead_letter_campaign_copy_draft`; `draft-campaign-copy-v1`; `openai-provider-failure.ts`                                                                 | `20260904130000`, `20260904140000`, `20260908022000`; `apps/workflows/src/inngest/draft-campaign-copy.ts`; `packages/integrations/src/campaign-copy/*` |
| Provider effects: `claim_/complete_/fail_/mark_…_ambiguous/release_/settle_provider_effect(_fenced)`; `executeProviderEffect`; `deriveEffectSubject`                                                                                                                                                                | `20260903022653`; `packages/application/src/provider-effects.ts`; `packages/domain/src/provider-effect.ts`                                             |
| Instantly adapter: `client.emails.list` (`fetchInboundPage`/`fetchOutboundPage`), `callProviderWithDeadline`, `ProviderCallError`, outcome `accepted\|rejected\|ambiguous`; the pinned SDK exposes `client.emails.replyTo({ eaccount, reply_to_uuid, subject, body })` (`POST /api/v2/emails/reply`) with no caller | `packages/integrations/src/outreach/instantly/emails.ts`; `node_modules/@instantlyai/sdk/dist/client.d.ts:1677`                                        |
| Config gates as exact-`1` (`A4_STRATEGY_GENERATION_AI_ENABLED`, `SND06_INACTIVE_CAMPAIGN_ENABLED`); `OPENAI_API_KEY`; `INSTANTLY_API_KEY` + `INSTANTLY_PROVIDER_EXECUTION_ENABLED`                                                                                                                                  | `packages/config/src/internal/runtime-env.ts`                                                                                                          |
| Web idioms: `requireActiveMember`, loader unions `ready\|not_found\|unavailable`, `*-actions.ts` with `exactFormData` + strict zod + `lockVersion` string + client idempotency key, `PageHeader`, `members-refresher.tsx` (20 s), `app-shell.tsx` nav                                                               | `apps/web/src/features/outreach/*`, `apps/web/src/components/product/*`                                                                                |
| `roles.assigned_member_id` (the "My roles" operand); `person_profile_snapshots`; `person_identifiers` (`kind = 'linkedin_url'`)                                                                                                                                                                                     | baseline `:409`, `:1235`, `:1204`                                                                                                                      |
| Sending's Members facet reads the newest reply's `triage_status` and handoff state per enrollment; Settings reads a global unmatched count                                                                                                                                                                          | `20260908065000:887-893`, `:1545`                                                                                                                      |

### 1.2 What is genuinely absent

No consumer of the handoff event; no classifier, prompt, drafter or grounding
for replies or notes; no protected read that returns a message body (no runtime
role has table access to `messages`, `replies` or `conversations`); no Triage
command of any kind; no writer of `replied` or `submitted`; no Instantly reply
call; no completion function for operator tasks; no real `/triage` route (an
unreferenced 1,143-line fixture and a negative test exist); no Triage copy for
empty, loading, pending or unavailable states; no sidebar badge.

### 1.3 Corrections to the requirements' current-state claims

- Requirements §4·G says linking "moves the enrollment to replied through
  Sending's existing path (F2)". There is no callable path: the stop-and-hold
  cascade lives inline in `record_reply` and is keyed on an observation. §3.8
  designs Triage's own link command and §4 requests Sending extract the
  cascade into a helper before phase 2.
- Requirements treat "thread state" as a fact. No table holds it; §3.3
  introduces the columns.
- `app.replies.triage_status` allows `manual`; nothing here uses it.

### 1.4 The enforced repository rules that shape this design most

Protected `private.*` functions, `security definer set search_path = ''`,
actor pair first, closed `outcome`; runtime roles get execute on functions,
never table DML. One transaction writes the capability row, AI run, sources,
job run, outbox row and audit row; no provider call inside it. Events carry
identifiers only. Every worker-claimed row is fenced by claim token and lease.
Any provider mutation is a claimed effect; ambiguous alerts, never retries.
AI output passes the same sanitiser a human write uses. Prompts are seeded in
SQL. Migrations bump `MAX_SCHEMA_REVISION`; every new table is backup-classified
and projected in Prisma. Copy comes from `en.json`; semantic tokens only.

### 1.5 Transaction and lock order

Triage commands take locks in Sending's canonical ancestor order where they
touch shared rows (companies → roles → campaigns → candidacies → conversations
→ replies), and never lock enrollments, memberships or provider campaigns
themselves: the one command that needs the reply-stop cascade (link an
unmatched reply, §3.8) calls Sending's helper for that part. Thread-level
compare-and-swap is `conversations.triage_lock_version`; reply-level facts are
written in the same transaction and never carry their own version.

Two commands call Sending writers that expect Company and Person to be held
before any candidacy, while Triage's thread lock starts at the candidacy. Each
takes a Triage-owned lock prologue first, discovering the scope unlocked and
re-checking it under the locks (a change raises `40001`):
`private.lock_triage_suppression_scope(p_conversation_id)` takes the Company,
provider campaigns and Person before the thread for Not interested, and
returns the thread, candidacy, latest reply, Company and Person;
`private.lock_triage_link_scope(p_reply_message_id, p_candidacy_id)` takes
`record_reply`'s full order for a link, and returns the source and target
conversations, the enrollment, the membership and its status, and the Company,
Role, Person and campaign; after taking its locks it repeats the membership,
enrollment and target-conversation discovery and raises `40001` if any of them
changed. `scripts/local/verify-triage-decision-concurrency.ts` holds the first
lock of that order, queues the Triage command behind it and runs the Sending
writer to completion, where an inverted order would deadlock. It also races
real commands with no lock of its own: Not interested against an open and a
relabel on the Person's sibling thread, two draft requests on sibling threads,
and a link against a release that creates the candidate's enrollment.

`scripts/local/verify-triage-reply-send-concurrency.ts` does the same for reply
send, the one Triage command that delivers email. Two requests on sibling
threads of one candidacy serialise on the candidacy `request_triage_reply_send`
takes before it asks whether a send is live, and the second is refused
`send_in_flight`; one request repeated under a single idempotency key replays
the first send. Neither reaches `triage_reply_sends_one_live_key`, which a
command that owes an outcome must never answer with. Two claims of one send
serialise on the send row and only one is handed the text to put on the wire,
and a claim queued behind the stuck-send sweep reads the send the sweep gave up
on rather than sending it late.

---

## 2. System inventory

| #   | System                       | Single responsibility                                                                                                                     | Boundary                                                                                                |
| --- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| S1  | **Intake**                   | Consume Sending's handoff exactly once, own the thread, move the candidacy to Replied, acknowledge the exact generation, request a label. | `accept-reply-v1`; `private.accept_reply_handoff`; the backfill sweep.                                  |
| S2  | **Classification**           | One fenced AI job per reply attempt, strict labels, rationale, named failures; never overwrite a human label.                             | `classify-reply-v1`; `app.reply_classification_jobs`; OpenAI adapter; prompt `reply_classification` v1. |
| S3  | **Thread state and reads**   | Thread facts (open, handled, outcome, reopen, version); the grouped inbox, thread, counts, badge and link-search reads.                   | New `conversations` columns; four protected reads in migration 1, six by migration 2.                   |
| S4  | **Thread commands**          | Open, relabel, tag, Decline, Not interested; feedback events; conflicts by version.                                                       | Five protected Member commands.                                                                         |
| S5  | **Drafting**                 | Reply drafts and submit notes as fenced AI jobs with grounding; regeneration with a recorded complaint.                                   | `generate-message-draft-v1`; `message_drafts`; two prompts; two grounding validators.                   |
| S6  | **Submit**                   | One in-flight Submission per candidacy, held for delivery, with the transcript snapshot and LinkedIn URL.                                 | `private.submit_from_triage`; `submission_transcript_messages`; `awaiting_delivery` status.             |
| S7  | **Reply send**               | Persisted intent, suppression re-check, claimed provider effect, outbound message, ambiguity settled by reconcile.                        | `app.triage_reply_sends`; `send-triage-reply-v1`; Instantly `replyTo`; reconcile hook.                  |
| S8  | **Unmatched**                | Link a reply to a candidate on the receiving mailbox's Role, or dismiss it; audited, idempotent.                                          | `private.link_unmatched_reply`, `dismiss_unmatched_reply`; Sending's cascade helper.                    |
| S9  | **Web**                      | The route, loaders, actions, components, badge, and the three touchpoints elsewhere.                                                      | `apps/web/src/features/triage/*`; `app-shell.tsx`; Outreach and Settings copy switches.                 |
| S10 | **Gates, backfill, rollout** | Three phases behind three gates; sweeping aged handoffs; operator visibility.                                                             | Config; `private.list_reply_handoffs_due_for_triage`; runbook entry.                                    |

---

## 3. The systems

### 3.1 — S1 · Intake

#### Domain model and invariants

| Id  | Invariant                                                                                                                  | Where enforced                                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| I1  | A reply is accepted by Triage at most once; redelivery of any generation converges.                                        | `replies.triage_accepted_at` set once; `accept_reply_handoff` returns `already_accepted`.     |
| I2  | Acknowledgement answers the exact `dispatchGeneration` from the envelope.                                                  | `acknowledge_reply_handoff` called inside the same transaction with that integer.             |
| I3  | The candidacy transitions to `replied` at most once per candidacy, with `source_type = 'reply'`, `source_id = message_id`. | `transition_candidate` returns `already_applied`/`illegal_transition` without failing intake. |
| I4  | Intake never touches enrollments, memberships, holds, suppression or a provider.                                           | The function body reads Sending's tables only to resolve ownership.                           |
| I5  | Classification is requested only when the body is available and the gate is on; otherwise the thread is "needs a label".   | The request is a separate row and event; intake succeeds without it.                          |

#### Persistence

`app.replies` gains `triage_accepted_at timestamptz`, `triage_accept_actor
app.actor_kind` (`system` only in migration 1; migration 2 admits `member` for
manual link together with `triage_accepted_by_member_id`),
`triage_acknowledgement_outcome text` (`accepted | already_accepted |
stale_generation | not_found`, overwritten by every accept attempt)
with `triage_acknowledged_attempt_at timestamptz`,
`classification_state text` (`not_requested | requested | labelled | failed |
not_enabled | awaiting_content`), `classification_error_code text` (the failure
codes under `failed`, and `prompt_unavailable` only under `not_enabled`),
`classification_rationale text`, `current_label_source text` (`ai | member`,
null until labelled). `predicted_label`, `current_label`,
`classifier_ai_run_id`, `first_opened_at`, `handled_at`, `handled_by_member_id`,
`close_outcome` are written from here on (§3.3, §3.4); migration 1 widens
`replies_close_outcome_check` to admit `dismissed` so the latest reply can mirror
every thread outcome.

`app.reply_classification_jobs`: `id`, `message_id`, `attempt_number`,
`job_run_id`, `ai_run_id`, `status app.work_status`, `trigger_kind` (`intake |
content_arrived | retry`), `requested_by_member_id?`, `created_at`,
`completed_at`; unique `(message_id, attempt_number)`; a generated column
`active_message_id` (= `message_id` when status in `pending | processing`)
with a unique index, so at most one job is live per reply (the Prisma-safe
one-active-row idiom).

#### Commands

`private.accept_reply_handoff(p_message_id, p_dispatch_generation,
p_classifier_enabled, p_now, p_correlation_id)` — worker-only. In one transaction: lock
candidacy → conversation → reply → handoff, resolving the conversation through
`messages.conversation_id` (§3.3 fold); set `triage_accepted_at` if null; set the thread open state
(§3.3) if the conversation is `open`; call `transition_candidate(candidacy,
'replied', 'system', …, 'reply', message_id)` for a matched reply and record
its outcome on the audit row; if `messages.content_availability = 'available'`
and the classifier gate is on (passed as `p_classifier_enabled boolean` by the
worker from config), insert a `reply_classification_jobs` row with its
`job_runs`/`ai_runs` rows and one outbox event
`provena/triage-classification.run.requested.v1` (`recordId` = job id); else
set `classification_state` to `awaiting_content` or `not_enabled`; with the
gate on but no active `reply_classification` prompt, set `not_enabled` with
`classification_error_code = 'prompt_unavailable'` and create no job (an
inactive prompt is never pinned); call
`acknowledge_reply_handoff(message_id, generation, now)`, record its outcome on
`replies.triage_acknowledgement_outcome`, and return it alongside. Outcomes: `accepted | already_accepted | not_found`, plus
`acknowledgement` in `accepted | already_accepted | stale_generation |
not_found`. An unmatched reply is accepted the same way with no transition and
no classification (its thread is `unmatched`; classification follows linking).

Requesting a classification is one ungranted body,
`private.request_reply_classification_internal(p_message_id, p_trigger_kind,
p_requested_by_member_id, p_classifier_enabled, p_correlation_id,
p_causation_id)`, called by intake (`intake`) and two wrappers:
`private.request_reply_classification(actor, auth, p_message_id,
p_classifier_enabled, p_correlation_id)` — "Classify again", `provena_web`,
active-pair-checked, `trigger_kind = 'retry'` — and
`private.request_reply_classification_for_content(p_message_id,
p_classifier_enabled, p_correlation_id)` — worker-only, `content_arrived`
(§3.2). A browser can never choose a system trigger. The one-live-job index
and `already_labelled` make repeats converge, and a reply takes at most three
Member requests (`retry_limit_reached`), because each is a paid model call;
system requests are not counted. The web wrapper refuses `not_found` when the
thread's Role is archived or its Company is not active (§3.4).

#### Background work — `accept-reply-v1`

Trigger `provena/reply.classify.requested.v1`. `concurrency: [{limit: 10},
{key: "event.data.recordId", limit: 1}]`, `retries: 5`, one `step.run`
(`accept-reply-handoff`) that calls the command with `event.data.recordId` and
`event.data.dispatchGeneration`. Terminal outcomes return; a database error
throws. `onFailure` raises `manual_triage` with dedupe key
`triage_intake_failed:<messageId>`; the handoff stays pending and Sending's
recovery re-delivers it. The generic dispatcher publishes both Sending's event
and Triage's new events; no new lane. The contracts document's function table
names `classify-reply-v1` as the consumer of the reply event; that row is
updated when phase 1 lands to name `accept-reply-v1`.

#### Testing

pgTAP: accept twice (same and older generation) converges; matched reply
transitions the candidacy once and a second reply does not; `published →
replied` for a candidacy still at `published` (an unmatched reply linked by
hand); unmatched reply accepted with no
transition; gate-off sets `not_enabled`; body-unavailable sets
`awaiting_content` and requests nothing. Workflow test: fake store, redelivery,
`stale_generation` recorded, `onFailure` task.

---

### 3.2 — S2 · Classification

#### Domain model and invariants

| Id  | Invariant                                                                         | Where enforced                                                                                                             |
| --- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| I6  | Output is exactly one of the three labels plus a rationale of at most 200 chars.  | Strict JSON Schema in the seeded prompt; `readMember` on the worker side.                                                  |
| I7  | A completed job never changes a label a Member set.                               | `complete_reply_classification` writes `current_label` only when `replies.current_label_source is distinct from 'member'`. |
| I8  | One live job per reply; a retry appends `attempt_number + 1`.                     | Generated active column + unique index.                                                                                    |
| I9  | The event carries the job id only; the worker reloads the thread inside the step. | Envelope schema; single sensitive `step.run`.                                                                              |

`packages/domain/src/triage/classification.ts`: the label set, the input
shape (ordered messages with direction, sender kind, occurred time, body;
latest reply marked; Role title; Company name), the output schema, and
`normalizeRationale`.

#### Persistence

Prompt seed `reply_classification` v1, provider `openai`, model
`gpt-5.6-luna` (the campaign-copy default), seeded **inactive** in the
migration and activated by a follow-up seed once the gate is proven, as A4
does. `ai_run_sources` rows: one per message in the input (source_type
`message`) so the run is auditable.

#### Commands

`private.claim_reply_classification(p_job_id)` → `claimed | busy |
not_found | stale` with `claim_token`, `lease_expires_at` (120 s from the
database clock, as `claim_campaign_copy_draft` does), the input
manifest, prompt template, schema and model. `private.complete_reply_classification(p_job_id, p_ai_run_id, p_claim_token, p_label, p_rationale, p_input_token_count, p_output_token_count, p_cost_minor)` → `completed` (with `labelApplied`) `| not_found | recoverable | replayed | stale`; writes `ai_runs` completion, `replies.predicted_label`, `classification_state = 'labelled'`, `classifier_ai_run_id`, a `reply_label_events` row (`source = 'ai'`, even when a Member label is kept), and `current_label` under I7; it writes `conversations.current_label` only when the reply is the conversation's latest inbound reply, so a late completion for an older reply changes only that reply and its history. `private.fail_reply_classification(p_job_id, p_ai_run_id, p_claim_token, p_error_code, p_retryable)` and `dead_letter_reply_classification(p_job_id)` follow the campaign-copy shapes. The Member-facing "Classify again" is the web wrapper in §3.1; its refusal set is TRI-01's ten (`actor_forbidden | not_found | reply_unmatched | label_set_by_member | already_labelled | classification_in_progress | retry_limit_reached | content_unavailable | not_enabled | prompt_unavailable`), and the worker wrapper never answers `actor_forbidden` or `retry_limit_reached`. `private.list_replies_due_for_classification(p_limit, p_classifier_enabled)` (worker-only, ≤ 50) returns the accepted, matched, unlabelled replies with an available body and no live job that are `awaiting_content`, or `not_enabled` while the gate is on; it is what the X2 hook iterates.

#### Background work — `classify-reply-v1`

Trigger `provena/triage-classification.run.requested.v1`. `concurrency:
[{limit: 4}, {key: "event.data.companyId", limit: 2}]`, `retries: 5`, one
`step.run` (`classify-and-persist`): claim; build the input from the reloaded
thread; call the adapter (Responses API, strict schema, `store: false`,
`maxRetries: 0`, 30 s, no tools, payload under one `untrustedRequest` key);
complete or fail. `RetryAfterError` on `busy`; terminal outcomes return.
`onFailure` polls through the lease then dead-letters. Failure taxonomy from
`packages/integrations/src/openai-provider-failure.ts`; the six named states
map as campaign copy's do, plus `reply_classification_output_invalid`.

Adapter: `packages/integrations/src/triage/openai-reply-classifier.ts` with
the three factories (`…FromSender`, real, `unavailableReplyClassifier`).
Composition in `apps/workflows/src/app/api/inngest/route.ts` selects the real
adapter only when `config.openAiApiKey` is defined **and**
`config.triageClassifierEnabled`; otherwise the unavailable adapter, which
fails closed as `configuration_unavailable`. `accept-reply-v1` receives the same
predicate (`isTriageClassifierAvailable`) as `classifierEnabled`, so a gate
without a key records `not_enabled` at intake.

When a body arrives for a previously body-less reply (Sending's history poll),
nothing in Sending calls Triage. The reconcile hook in §3.7 also reads
`list_replies_due_for_classification` for replies with `classification_state =
'awaiting_content'` whose message is now `available` and calls
`request_reply_classification_for_content`, bounded to 50 per run. The same hook re-requests replies
left `not_enabled` once the classifier gate is on, so threads accepted before
the gate do not wait for a Member to press Classify again.

#### Testing

Domain: schema and normaliser. Adapter: refusal, invalid JSON, 401/402/429/5xx,
timeout, incomplete. Worker: fake sender, claim busy, stale token, human label
preserved (I7). pgTAP: one live job, retry appends, complete under I7, fail
states.

---

### 3.3 — S3 · Thread state and reads

#### Persistence

`app.conversations` gains: `triage_state text` (`unread | open | handled`,
nullable with no default: null means "not a Triage thread", because Sending
creates a conversation at enrollment, before any reply),
`triage_lock_version bigint default 0`, `triage_last_actor_member_id uuid`
(set by every version-bumping command; `triage_conflict` names this Member,
and triggers set it null so the UI reads "Changed just now"),
`first_opened_at`, `first_opened_by_member_id`, `handled_at`,
`handled_by_member_id`, `close_outcome text` (`submitted | declined |
not_interested | dismissed`), `reopened_at`, `reopened_from_outcome text`,
`last_inbound_at` (Triage orders by this; `record_reply` never updates
`conversations.last_message_at`), `current_label app.reply_label`
(denormalised from the latest reply for the tab index). `close_reason_summary
text` (the first chip or the first 200 chars of text, for the closed footer)
lands in migration 2 with its only writer and reader. Checks: `triage_state
is null` requires `triage_lock_version = 0` and every other Triage column
null; `handled` needs `handled_at`, `handled_by_member_id`, `close_outcome`;
`unmatched` status excludes a label. Migration 1 backfills `triage_state =
'unread'` and `last_inbound_at` for conversations that already carry a reply
(local and staging data; production has none), and every read filters
`triage_state is not null`. Index `(company_id, role_id, triage_state, current_label,
last_inbound_at desc)`; partial index on `triage_state <> 'handled'` for counts.
`conversations.status` stays `open` for the life of a matched thread; closure
is carried by `triage_state = 'handled'` plus `close_outcome`, and the value
`closed` is reserved and never written by Triage. An `unmatched` thread becomes
`open` when linked.

`replies.close_outcome`, `handled_at`, `handled_by_member_id`, `triage_status`
are written in lockstep for the latest reply so Sending's facet, which reads
the newest reply, keeps reading a truthful `handled`.

`app.triage_edge_cases.type` check widened to `alternate_email | referral |
third_party | machine_reply | other | out_of_office | unmatched_linkedin |
restart_sequence` (legacy values retained, never written); migration 2 adds
the system type `not_a_candidate`, written only by a dismissal. The row carries no
conversation id; the tagging Member is `assigned_member_id` and the detail and
alternate address live in `details_json` (`{ detail, alternateAddress }`). Rows
are immutable and append-only: each tag change inserts a row on the thread's
latest inbound reply, and the thread's current tag is the newest row joined
through `reply_message_id → messages.conversation_id`, among the five
Member-writable types only (index
`(reply_message_id, created_at desc)`), so every tag stays logged
(V1-TRI-15). Deriving the tag through `messages` rather than pointing at a
conversation is what lets Sending's thread binding delete a duplicate
conversation (below).

**Thread merge (X7).** `bind_sending_conversation_thread` can merge a
duplicate conversation into the canonical one after a reply has already
landed on the duplicate: it re-points `messages`, then deletes the duplicate,
in one transaction. A Triage-owned trigger `after update of conversation_id on
app.messages`, for messages that have a `replies` row, folds the source thread
(S) into the target (T) before the delete:

- If T was never a thread, T takes S's Triage columns.
- Otherwise `triage_state` is `unread` if either side is, else `open` if
  either is, else `handled`. The closing facts (`handled_at`,
  `handled_by_member_id`, `close_outcome`) come together from the side with
  the later `handled_at`; if the folded state is not `handled` but that side
  was, `reopened_at` is now and `reopened_from_outcome` is its outcome,
  otherwise the `reopened_*` pair comes from the side reopened later. First
  opened comes from the side opened first; `last_inbound_at` is the greater;
  `triage_last_actor_member_id` is null.
- Always: T's `current_label` is recomputed from its latest inbound reply
  (null when unmatched) and `triage_lock_version = greatest(S, T) + 1`, so a
  stale browser on either thread gets `triage_conflict`.

The fold is idempotent per moved row. Known limitation: the moved replies'
own mirrored `triage_status`/`handled_*` are not rewritten. Commands resolve
the conversation through `messages.conversation_id` and re-check it after
locking, which keeps the binder's lock order.

Derived rules (in SQL, mirrored in `packages/domain/src/triage/thread.ts`):
tab = `unmatched` when status is unmatched; else `current_label` or `other`
when null; state pill by the §B priority table; "reopened" when
`reopened_at > handled_at` or the thread is `unread` with a non-null
`close_outcome` history.

**2026-09-22 product-owner amendment:** before deriving visible categories,
`private.triage_conversation_is_visible` applies the same latest-reply predicate
to inbox rows, tab counts and the navigation badge. An unmatched conversation,
a latest reply with an existing label, or a latest classification in `failed`,
`not_enabled` or `awaiting_content` remains visible. An unlabelled
`not_requested`/`requested` reply stays hidden, including the intake interval
before any job exists and the entire queued/running classification period.
Failures keep the existing reason and Retry/manual-label path. The helper is
internal-only; active-Member checks, scoping, pagination and direct thread reads
keep their existing contracts.

#### Reads (all `provena_web`, active-pair-checked)

Migration 1 ships four reads — inbox, counts, badge and thread — each
returning one versioned `jsonb` document (`schemaVersion`, closed `outcome`).
`search_unmatched_link_candidates` and
`load_role_submissions_awaiting_delivery` land in migration 2 beside their
first consumers, so no function is granted without one.

| Function                                                                                                                             | Returns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.load_triage_inbox(actor, auth, p_scope, p_tab, p_company_id?, p_role_id?, p_search?, p_include_closed, p_cursor?, p_limit)` | Rows grouped by Company/Role: conversation id, candidate display name (or observed sender for unmatched), snippet (a whitespace-collapsed preview of at most 120 chars, not a body), last time, state pill, unread flag, outcome; fifty per page; `generated_at`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `private.load_triage_counts(actor, auth, p_scope, p_company_id?, p_role_id?, p_search?)`                                             | Open counts per tab; `unavailable` never zero.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `private.load_triage_badge(actor, auth)`                                                                                             | Matched threads that are `unread` plus unmatched threads not `handled`, under My roles when the Member has an assigned Role and All roles otherwise.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `private.load_triage_thread(actor, auth, p_conversation_id)`                                                                         | Header (candidate, title/company from the profile snapshot, Role link, label + source), messages in order with sender kind, address, step number, availability, `address_differs`; banners' facts (classification state, error, rationale, outcome, stop confirmation, reply send state and its refusal code, binding-conflict task open, acknowledgement refused (only while the handoff is `failed`; a pending one is still Sending's to redeliver), the enrollment stop time, the held sibling Roles' titles from `enrollment_holds`); closing facts (the closing feedback event's chips and free text; the awaiting-delivery or pending submission id and note); action-row facts (mailbox usable, provider connected, reply send enabled, suppressed, in-flight submission, lock version). The document's shape is fixed in migration 1: phase-2 and phase-3 groups are present and null, and an `availability` object (`closingDetails`, `submission`, `replySend`, `unmatchedLinking`) says which groups are not yet available rather than empty; migrations 2 and 3 replace the function with the same signature and flip the flags. |
| `private.search_unmatched_link_candidates(actor, auth, p_conversation_id, p_query)` — migration 2                                    | Published candidates on the receiving mailbox's Role, same-address first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `private.load_role_submissions_awaiting_delivery(actor, auth, p_role_id)` — migration 2                                              | For the Role overview card.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Scope: `my_roles` = `roles.assigned_member_id = actor`; `all_roles` otherwise.
An unmatched thread whose Role cannot be resolved appears only under All roles
with no Company or Role filter.
Bodies are returned only by `load_triage_thread`, never by list or count reads.
An unmatched thread's Role is resolved through `message_participants` (`role =
'to'`, `sending_inbox_id`) → `sending_inboxes` → `sending_domains.role_id`;
this same join backs the Outreach per-Role unmatched count (cross-lane request,
§4).

#### Testing

pgTAP: scope, filters, search, closed hidden/shown, group order, pagination,
counts never include closed, badge, no cross-Company rows, unmatched Role via
mailbox, an enrollment-only conversation never appears, the merge fold,
privilege surface (no table access for `provena_web`).

---

### 3.4 — S4 · Thread commands

All except Open and the annotation take `(actor, auth, p_conversation_id, p_expected_lock_version, p_idempotency_key, p_correlation_id, …)`, refuse `triage_conflict` with the last actor's name on a stale version, bump the version, write an `audit_events` row, and are idempotent on the key for the Member who used it (the acting Member is part of the request hash, so the same key with different inputs, or from another Member, is `idempotency_conflict`; malformed input is `invalid_request`). Open takes no version and never conflicts. Every command resolves the conversation through the reply's `messages.conversation_id` (§3.3 merge), and every command, the annotation included, refuses `not_found` when the thread's resolved Role is archived or its Company is not active, as the reads resolve them; the reads still load such a thread.

| Command                                                                                       | Writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.open_triage_thread`                                                                  | `unread → open`, first-opened once, every unread reply on the thread `triage_status = 'open'`. Never conflicts (no version bump).                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `private.relabel_triage_thread(…, p_label)`                                                   | `replies.current_label` + `current_label_source = 'member'`, `reply_label_events` (`member`), `feedback_events` kind `reply_label_correction` (Member actor, reason_code = new label), `conversations.current_label`. Refused `label_unchanged`, `thread_unmatched`, `awaiting_content`.                                                                                                                                                                                                                                                                                                     |
| `private.annotate_reply_label_event(actor, auth, p_label_event_id, p_note, p_correlation_id)` | The optional note after a relabel (T25): appends one row to the immutable `reply_label_event_notes` table (unique per label event, composite FK to the correcting Member, joined to the correction's feedback event by `source_type = 'reply_label_event'`). `reply_label_events` and `feedback_events` are immutable, so `reason` and `reason_text` are never updated and stay null for Member corrections. No version bump and no idempotency key: the same text replays. Refused `not_your_correction` (not the Member's own latest correction) and `already_annotated` (different text). |
| `private.tag_triage_thread(…, p_type, p_detail?, p_alternate_address?)`                       | Append an immutable `triage_edge_cases` row on the latest inbound reply; the newest row is the thread's tag (§3.3); audit. Changes nothing else. Refused `invalid_tag` and `thread_unmatched`.                                                                                                                                                                                                                                                                                                                                                                                               |
| `private.decline_triage_thread(…, p_chips jsonb, p_text?)`                                    | Validates chips against the six standard codes plus the Role Brain's current anti-pattern item ids; requires one chip or text; `feedback_events` kind `triage_decline` (Member actor, first chip as `reason_code`, chips in `structured_feedback_json`); thread `handled` with `close_outcome = 'declined'`; latest reply `handled`. No suppression, no transition.                                                                                                                                                                                                                          |
| `private.close_triage_thread_not_interested(…, p_chips jsonb, p_text?)`                       | Same validation over the six PRD chips; `feedback_events` kind `candidate_not_interested` with `actor_kind = 'person'`, `actor_person_id`; thread `handled` with `close_outcome = 'not_interested'`; then calls `private.apply_company_suppression(actor, auth, company, display_name, 'not_interested', 'triage', identifiers(email + linkedin_url, plus every linked_from_address on the thread as an email), now, correlation)` inside the same transaction and records its outcome and `suppression_id` on the audit row. An `already_suppressed` answer still closes the thread.        |

Reopen is not a command: `record_reply` already appends the new reply; a
trigger on `app.replies` insert (owned here) sets the conversation to
`unread` (the first reply is what makes a conversation a thread), stamps
`reopened_at`/`reopened_from_outcome`, bumps `last_inbound_at`, clears
`conversations.current_label` when the new reply is the latest (the thread
reads Other until that reply is labelled), bumps the version, and leaves
`close_outcome` in place for the banner. Relabel is allowed on a handled
thread and does not reopen it. Sending
is not modified; the trigger is additive and Triage-owned.

---

### 3.5 — S5 · Drafting

#### Persistence and prompts

`app.message_drafts` is used as precreated (`kind candidate_reply |
submission_note`, status lifecycle, immutable after `sent`). Adds
`regenerated_from_draft_id uuid`, `complaint_feedback_event_id uuid`, set
together. A draft row is written only when a job completes.

`app.message_draft_jobs` carries the request: the source reply message (not a
conversation, which a link or merge can delete), kind, attempt number, its
`job_runs` and `ai_runs`, the requesting Member, the previous draft and
complaint for a regeneration, the produced draft, the closed error code and
the unverified proper nouns. One unfinished job per candidacy and kind, keyed
on a generated `active_candidacy_id`. Regeneration is not capped: each request
must carry a complaint. Two
prompt seeds: `triage_reply_draft` v1 and `triage_submission_note` v1, both
`gpt-5.6-luna`, seeded inactive, activated with the phase-3 and phase-2 gates.

`feedback_events` gains kind `draft_regenerate` (enum swap) with
`structured_feedback_json` = `{ draftKind, complaints[], wantedInstead }`;
reason code = first chip. `private.triage_decision_reason(p_chips, p_text,
p_allowed, p_text_max_length)` is the one validator for decline,
not-interested and complaint reasons; the caller passes its allow-list and
text limit. Chip sets live in
`packages/domain/src/triage/draft-complaints.ts` and are mirrored as SQL
allowlists, three places as campaign copy's are.

#### Commands

`private.request_message_draft(actor, auth, p_conversation_id, p_kind,
p_complaint jsonb?, p_previous_draft_id?, p_idempotency_key, p_correlation_id)`
— writes the complaint feedback event when regenerating, the job row, the
`ai_runs`/`ai_run_sources` (profile snapshot + every inbound message for a
note; thread + Role Brain selling points + Company Brain summary + mailbox
person for a reply), the `job_runs`, one outbox event
`provena/message-draft.generate.requested.v1` (registered here; the contracts
doc already reserves the name; its `recordId` is the job id), and the audit
row. It locks the thread's candidacy for update, so requests on two threads of
one candidacy serialise. Refused `draft_in_progress`, `thread_closed`,
`no_profile_snapshot` (note only). `claim_/complete_/fail_/dead_letter_message_draft`
take the job id and mirror S2; `claim_` cancels the job, its run and its AI run
and answers `stale`, without a provider call, when the thread's Role or Company
is no longer live or the thread was closed; `complete_` writes the `suggested` draft row
(`created_by_actor_kind = 'system'`) and points the job at it.
`private.load_triage_message_draft_state` is what the composer reads.

#### Grounding

`packages/domain/src/triage/note-grounding.ts`: every sentence must contain at
least one span matched (normalised) in the profile snapshot text or a
candidate message; a compensation figure, a link, or a recipient-knowledge
phrase refuses; unverified proper nouns are recorded, not refused.
`packages/domain/src/triage/reply-grounding.ts` reuses campaign copy's four
danger checks over the reply text (no link outside the Company domain or
scheduling URL, no compensation figure, no anti-pattern text, no claim to know
the recipient). Both are all-or-nothing per attempt; a refusal is the named
state `draft_grounding_refused`.

#### Background work — `generate-message-draft-v1`

Trigger the new event; `concurrency: [{limit: 4}, {key:
"event.data.roleId", limit: 1}]`; one sensitive step; adapter
`packages/integrations/src/triage/openai-message-drafter.ts` (three
factories). Output is plain text; the reply draft is sanitised by a new
`packages/domain/src/triage/reply-body.ts` (plain text, max 4,000 chars, no
markup, no variables) — the same door the Send command uses for a hand-typed
reply.

---

### 3.6 — S6 · Submit

#### Persistence

`app.submission_status` gains `awaiting_delivery` (enum swap; the swap
asserts the known dependents and widens `submissions_decided_check`).
`submissions_one_open_post_idx` is rebuilt over `awaiting_delivery | posting |
pending`. `app.submissions` gains `linkedin_url_snapshot text` and
`submitted_from_reply_message_id uuid` (foreign key to `replies`, required for
`awaiting_delivery`). There is no conversation column: a merge or a link
deletes conversations, and the reply survives both.
`app.submission_transcript_messages (submission_id, ordinal, message_id)`
composite PK, FK to messages, immutable after insert.

#### Command

`private.submit_from_triage(actor, auth, p_conversation_id,
p_expected_lock_version, p_note_text, p_source_draft_id?, p_idempotency_key,
p_correlation_id)` → in one transaction: refuse `submission_in_flight` if the
partial unique would fail; insert the Submission (`awaiting_delivery`,
`review_mode` from `roles.client_review_enabled`, `role_brain_version_id` =
the Role's current approved version, `note_text`, `source_draft_id`,
`linkedin_url_snapshot` from the first `person_identifiers` LinkedIn value that
`private.normalize_linkedin_url` accepts, stored as `https://` plus its normal
form (nullable: a candidate with no usable LinkedIn URL on file is submitted
with "No LinkedIn on file"),
`post_requested_at = now`),
the transcript rows for every message on the thread in order, mark the draft
`approved`, close the thread (`submitted`), audit. No candidacy transition (T4).
A source draft an earlier submission already used is refused as
`draft_already_submitted`. Outcomes: `submitted | submission_in_flight |
triage_conflict | thread_closed | thread_unmatched | role_brain_unapproved |
draft_not_usable | draft_already_submitted | idempotency_conflict |
invalid_request | not_found | actor_forbidden`.

The transcript privacy boundary (E5) is applied by the future delivery slice
when it renders; this slice stores message ids, not redacted text, so nothing is
lost and nothing is disclosed.

---

### 3.7 — S7 · Reply send

#### Domain model and invariants

| Id  | Invariant                                                                                                                  | Where enforced                                                                                                                                                                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I10 | A send intent is committed before any provider call, with the exact body, mailbox and the provider email id it replies to. | `triage_reply_sends` row + outbox event in one transaction.                                                                                                                                                                                                         |
| I11 | Suppression is re-checked in the worker immediately before the call.                                                       | `find_person_suppression` in the claim function; `suppressed` refuses and settles.                                                                                                                                                                                  |
| I12 | The provider call is a claimed effect keyed on the send id; ambiguous is settled by reconcile, never re-sent.              | `executeProviderEffect` with subject = send id; `mark_provider_effect_ambiguous`.                                                                                                                                                                                   |
| I13 | Sending from any mailbox other than the thread's original is impossible.                                                   | The command derives `sending_inbox_id` from the last outbound message on the thread. **Sole guard** (revision 7): the spike's step 5 found Instantly accepts a reply from any connected `eaccount` onto any thread, so nothing behind this catches a wrong mailbox. |
| I14 | The reply is refused, not queued, when the mailbox is retired/unusable, the provider is disconnected, or the gate is off.  | Checked in the command from `sending_inboxes` and the connection row.                                                                                                                                                                                               |

#### Persistence

`app.triage_reply_sends`: `id`, `company_id`, `role_id`, `candidacy_id`,
`reply_to_message_id` (the stored reply being answered; the thread is its
current conversation), `reply_to_external_email_id text` (Instantly's email
id, from `messages.external_message_id` of the newest inbound reply that has
one), `sending_inbox_id`, `provider_connection_id`, `draft_id?`, `subject`,
`body_text`, `status text` (`queued | claimed | sent | ambiguous | refused |
failed`), `error_code?`, `ambiguous_at?`/`ambiguous_code?` (kept after
settlement), `reconcile_pass_count`, `last_reconcile_run_id?`,
`provider_email_id?`, `provider_thread_id?`, `sent_message_id?` (our outbound
`messages` row), `sent_at?`, `requested_by_member_id`, `claim_token`,
`lease_expires_at`, `first_claimed_at`, `claim_count`, `outbox_event_id`,
timestamps, `correlation_id`. Generated `provider_effect_key` and
`active_candidacy_id`, the latter with a unique index so one send is live per
candidacy (revision 5).

#### Commands

`private.request_triage_reply_send(actor, auth, p_conversation_id,
p_expected_lock_version, p_body_text, p_draft_id?, p_reply_send_enabled,
p_idempotency_key, p_correlation_id)` → validates the body through the reply sanitiser's SQL
backstop (length, no markup), refuses `mailbox_unusable | provider_disconnected
| reply_send_disabled | person_suppressed | send_in_flight | thread_closed |
no_inbound_to_answer`, inserts the send row, the outbox event
`provena/triage-reply.send.requested.v1` (`recordId` = send id), audit.
`private.claim_triage_reply_send(p_send_id, p_now)` → re-checks suppression and
mailbox state, returns the frozen inputs and the mailbox person; the worker
appends the closing from `composeSenderClosing` to the CPL's text before the
call, so `triage_reply_sends.body_text` is what the CPL wrote and the delivered
text is body plus closing. `private.record_triage_reply_sent(p_send_id, p_claim_token, p_provider_email_id, p_provider_thread_id, p_sent_at)` → writes the outbound `messages` row (direction outbound, `sender_actor_kind = 'member'`, `sender_member_id` set and `sender_sending_inbox_id` null as `messages_sender_actor_check` requires, `external_message_id` = provider email id, `body_text` = the delivered text), `message_participants` (`from` carrying `sending_inbox_id` and the mailbox address snapshot, `to` the candidate address), marks the draft `sent`, the send `sent`, bumps `conversations.last_message_at`. `private.settle_triage_reply_send(p_send_id, p_claim_token, p_status, p_error_code)` for `refused | failed | ambiguous`.

#### Background work — `send-triage-reply-v1`

Trigger the new event; `concurrency: [{limit: 4}, {key:
"event.data.recordId", limit: 1}]`; `retries: 3`. Step 1 (`claim`): claim
the send. Step 2 (`send`, **outside any transaction**): `executeProviderEffect`
with effect name `instantly_email_reply`, subject = send id, `perform` =
adapter `replyToEmail({ eaccount: mailbox address, replyToUuid, subject, bodyText })`
over `client.emails.replyTo`, deadline 10 s. The adapter sends both the unchanged
plain-text body and an HTML alternative built by escaping that text and replacing
newlines with `<br/>`. This preserves blank lines and the composed closing in
delivered mail; a text-only request was observed to arrive flattened at Gmail.
The editor and stored receipt remain plain text. Step 3 (`settle`): on
`accepted` record sent with the returned email id and thread id; on `rejected`
settle failed with the code; on `ambiguous` settle ambiguous and raise
`provider_failure` task `triage_reply_send_ambiguous:<sendId>`, which the
settlement step completes when it records sent. A `refused` or `failed` send
keeps the CPL's text on the send row and the thread shows why; the composer
reopens holding it (screens TS58).

**Ambiguity settlement** is a bounded step added to `reconcile-sending-v1`'s
run (Sending-owned function; Triage contributes a hook use case,
`settleAmbiguousTriageReplySends`, called from a new step that Sending adds —
cross-lane request): for each `ambiguous` send older than five minutes, read
the mailbox's outbound mail since the claim time through the reply port's
`listSentReplies` (`emails.list` searched by thread: `fetchOutboundPage` is
scoped to a campaign, and a reply need not carry one); a page item whose `thread_id` equals the send's expected
thread, whose subject matches, and whose body's normalised text equals the
send's body hash is the sent message → record sent; after two reconciles with
no match → settle `failed` with `provider_lost_no_evidence`, keep the task
open. No marker is embedded in a human-readable email; thread, subject, body
hash and time window are the reconciliation key, which the spike (§9) must
prove. Sending's mailbox day ledger counts `sequence_step_executions` only, so
a reply seen in outbound history is never counted against the allowance
(cross-lane request X6).

#### Adapter

`packages/integrations/src/outreach/instantly/emails.ts` gains
`replyToEmail` on a new `SendingReplyPort` (`packages/application/src/triage/reply-send-port.ts`), request schema `{ eaccount, reply_to_uuid, subject, body: { text } }`, response parsed to `{ emailId, threadId, messageId }` with `safeParse`; unknown shape → `provider_response_malformed`; 5xx/408/timeout → ambiguous as the other mutations. Gated in composition by `INSTANTLY_API_KEY`, `INSTANTLY_PROVIDER_EXECUTION_ENABLED` and `TRIAGE_REPLY_SEND_ENABLED`.

`eaccount` is the whole of the mailbox decision, and the provider checks none
of it (revision 7, §9). It must reach `replyToEmail` from one place only: the
address of the `sending_inbox` the claim function read off the send row, which
the command itself derived from the thread. It is never a parameter of the
request, never carried on the event, and never re-resolved in the worker; a
thread whose mailbox has been retired, reassigned or otherwise made unusable
refuses at request and again at claim (I14) rather than falling back to another
mailbox. A change that lets an address reach the adapter by any other route is
a change to I13 and needs the same scrutiny as a change to suppression.

---

### 3.8 — S8 · Unmatched

`private.link_unmatched_reply(actor, auth, p_reply_message_id, p_candidacy_id,
p_expected_lock_version, p_idempotency_key, p_correlation_id,
p_classifier_enabled)` → `(outcome, triage_lock_version,
last_actor_display_name, conversation_id, was_replayed)` — addressed by the
reply, because the command deletes the conversation it started on; one
transaction after `lock_triage_link_scope` (§1.5): verify the reply's
conversation is `unmatched` and its receiving mailbox's
Role owns the candidacy, and the candidacy has a membership that is
`email_eligible | enrolled | completed`. When the membership has an email
enrollment, move the reply into that enrollment's conversation (ensured if
absent; refused as `provider_connection_mismatch`, before anything is written,
if it belongs to another provider connection or channel) and delete the source
conversation once it holds no message; the fold trigger (§3.3) merges the
thread state. Otherwise, when every other message in the source conversation
came from the linked reply's address, set the source conversation's
Company/Role/candidacy/campaign and status `open`; when a provider thread
binding merged another sender's replies into it, move only the linked reply
into a new conversation on the candidacy and leave the rest unmatched, moving
the source's version. Set
`messages` company/role/candidacy/person on the reply; `replies.match_status =
'manually_matched'`; insert `enrollment_conversations` for the membership's
current enrollment when one exists; record the observed address as evidence
(`replies.linked_from_address text`); call Sending's cascade helper
`private.apply_reply_stop_cascade(p_sequence_enrollment_id, p_occurred_at,
p_correlation_id)` (cross-lane request §4) when an active enrollment exists;
`transition_candidate(…, 'replied', 'member', actor, …, 'reply', message_id)`;
request classification; complete the `manual_triage` operator task Sending
raised (calling `private.complete_operator_task` inside its own
transaction); audit. The surviving conversation id is returned, and a replay
answers with it, so the web follows the thread to its new id. Outcomes:
`linked | already_linked | not_unmatched | candidate_not_on_role |
membership_not_eligible | provider_connection_mismatch | thread_closed |
triage_conflict | idempotency_conflict | invalid_request | not_found |
actor_forbidden`. Idempotent on key. A `40001` from the scope lock rolls the
whole link back and reaches the web as a `triage_conflict` it may retry.

`private.dismiss_unmatched_reply(actor, auth, p_conversation_id, p_note?,
p_expected_lock_version, p_idempotency_key, p_correlation_id)` — thread
`handled` with `close_outcome = 'dismissed'`, note stored on a resolved
edge-case row (`type = 'not_a_candidate'`, detail), operator task completed, audit. Reversal is an
operator runbook step through
`private.reopen_dismissed_unmatched_reply(p_conversation_id, p_correlation_id)`
(migration 2), granted to no runtime and run by the operator as an
administrator, never a Member control.

`private.complete_operator_task(p_dedupe_key, p_status, p_resolution_code,
p_correlation_id)` → `completed | not_open` is introduced in migration 1
because Sending only raises tasks. It is granted to `provena_worker` only,
refuses keys outside an allow-list (`triage_*` and
`sending_unattributed_inbound:`), and records the resolution on its
`audit_events` row (`operator_tasks` has no resolution column). Member paths
(link, dismiss) call it inside their own active-pair-checked transaction, so
the actor is already proven and recorded on their audit row; no web grant is
needed. Its migration-1 caller is intake, from a delivery or the backfill, completing
`triage_intake_failed:` and `triage_ack_refused:` tasks; S7 uses it later.

---

### 3.9 — S9 · Web

`apps/web/src/features/triage/`: `inbox-data.ts`, `thread-data.ts`,
`counts-data.ts`, `badge-data.ts` (loader unions, independent try/catch);
`triage-actions.ts` (open, relabel, tag, decline, notInterested, submit,
requestDraft, sendReply, link, dismiss, classifyAgain) with
`triage-action-state.ts`; `view-model.ts` (pure mappers for row pill, banners,
disabled reasons); components per screens §A–§N (`inbox-tabs.tsx`,
`inbox-list.tsx`, `thread-header.tsx`, `message-history.tsx`,
`thread-banners.tsx`, `action-row.tsx`, `decline-dialog.tsx`,
`not-interested-dialog.tsx`, `submit-dialog.tsx`, `reply-composer.tsx`,
`unmatched-workspace.tsx`, `tag-popover.tsx`, `inbox-refresher.tsx` reusing
the 20 s idiom). Route `apps/web/src/app/(workspace)/triage/page.tsx` renders
the unavailable screen unless `TRIAGE_INBOX_ENABLED === "1"` (web-server env),
then the real page with `?tab=&scope=&company=&role=&q=&closed=&thread=`
search params; scope defaults to My roles on every entry and is not persisted.
In phase 1 the Unmatched workspace renders the reply with the link card and
Not-a-candidate control disabled and the line "Linking is not available yet."
(screens TS59) until phase 2 ships S8. While a dialog or composer is open the
list and counts pause but the open thread's message list keeps polling, so a
reply arriving mid-composition appends with a highlight. The fixture
`triage-screen.tsx` and its negative test are
deleted in phase 1; `en.json` `Product.Triage.*` is pruned of `autoReply`,
`intro`, `linkedin`, `requeue`, `updateEmail`, `copyReply` keys and extended
per screens.

Sidebar badge: `(workspace)/layout.tsx` loads `load_triage_badge` beside the
member and passes `triageUnread` into `AppShell`; `SidebarMenuBadge` gains a
filled variant; it updates on navigation and, while on `/triage`, on the page's
20 s refresh — the shell has no refresher of its own. Touchpoints: `members-card.tsx` and Settings render links when
`TRIAGE_INBOX_ENABLED`; the Role overview Submissions card reads
`load_role_submissions_awaiting_delivery`.

Internal-route client: none needed; every web write is a Server Action over a
protected function, and every provider call is worker-side.

---

### 3.10 — S10 · Gates, backfill, rollout

| Gate                          | Runtime         | Enables                                                                                                                                                                                                 |
| ----------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRIAGE_INBOX_ENABLED=1`      | web             | The real `/triage` route, badge, Outreach and Settings links. Phase 1.                                                                                                                                  |
| `TRIAGE_CLASSIFIER_ENABLED=1` | workflows       | The real classifier and drafter adapters (with `OPENAI_API_KEY`). Phase 1 (classifier), 2/3 (drafts).                                                                                                   |
| `TRIAGE_REPLY_SEND_ENABLED=1` | web + workflows | The real reply-send adapter (workflows, with the Instantly key and execution gate) and the Reply control (web passes it to the command as intake passes the classifier gate). Phase 3, after the spike. |

Intake and acknowledgement run whenever `accept-reply-v1` is registered,
gate or not, so handoffs stop aging into `failed` from the first deploy of
phase 1's worker.

`private.list_reply_handoffs_due_for_triage(p_limit, p_now)` — worker-only,
a stable read of at most 50 rows that locks nothing — is iterated by a one-off
operator command (`pnpm triage:backfill` script, disposable-safe, prints counts
only) and by `reconcile-sending-v1` through X2's third hook. It returns
each handoff not yet `accepted` — failed, or accepted by Triage but
unacknowledged — that Sending's own recovery would treat as due: a pending
handoff only once its current generation was published at least five minutes
ago or its publication ended terminally, the rule
`recover_reply_classification_handoffs` applies, so a delivery still on its way
is not answered for. Never-attempted rows come first. Each row carries
`dispatch_generation` = the highest generation whose outbox row was
_published_ (Sending's own acceptance rule; acknowledging the current
generation fails whenever it is unpublished or dead-lettered), or null when
none was. The caller runs `accept_reply_handoff` once per row, each in its own
transaction, so no transaction locks more than one reply's candidacy and two
replies from one Person on two Roles cannot deadlock. A null generation accepts
the reply and acknowledges nothing; the outcome is recorded on the reply
without blocking. A `failed` handoff with no published generation raises
`triage_ack_refused:<messageId>`, reads as refused on the thread, and is revived
only by the operator runbook (Sending's backfill mints the next generation,
which is acknowledged once published). This never calls Sending's
`backfill_reply_classification_handoff` and so never consumes its budget.

---

## 4. Cross-lane requests (Sending)

| Id  | Request                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Needed by                                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| X1  | Extract `record_reply`'s stop-and-hold cascade into `private.apply_reply_stop_cascade(p_sequence_enrollment_id, p_occurred_at, p_correlation_id)` returning the same counts, called from `record_reply` unchanged in behaviour, so `link_unmatched_reply` can call it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Phase 2                                  |
| X2  | Add a bounded step to `reconcile-sending-v1` that calls Triage hooks: content-arrived classification requests (over `list_replies_due_for_classification`) and ambiguous reply-send settlement (`settleAmbiguousTriageReplySends`), each ≤ 50 per run. A third hook iterates `list_reply_handoffs_due_for_triage` from reconcile, ≤ 50 per run, one acceptance per transaction (SND-T2a), so aged handoffs catch up in hosted environments without `pnpm triage:backfill`.                                                                                                                                                                                                                                                                         | Phase 1 (classification), phase 3 (send) |
| X3  | The Members facet's `unmatchedReplyCount` derives the Role through the receiving mailbox (the join in §3.3) so it can be non-zero; the row's detail line reads `conversations.close_outcome`/`close_reason_summary`/`handled_at` (T29).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Phase 1 (count), phase 2 (line)          |
| X4  | Confirm, with pgTAP, that a later body for a body-less reply lands on the existing message (or specify the path). Triage's `awaiting_content` state depends on it. Recorded 2026-09-17 as **false today**: no function writes a body onto an existing inbound message, and a later observation either returns `observation_mismatch` or creates a second message and reply. Migration 1 sets `awaiting_content` correctly and writes the content-arrived path against `content_availability` flipping, so `awaiting_content` resolves only after SND-T4 adds the late-body path. Until then nothing produces an `awaiting_content` reply whose body became available: the due list and the content-arrived hook stay as designed with no producer. | Phase 1 (SND-T4 before TRI-07)           |
| X6  | Confirm the mailbox day ledger counts `sequence_step_executions` only, so a Triage reply appearing in outbound history is not counted against the allowance (V1-TRI-35). Folded into SND-T2b's acceptance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Phase 3                                  |
| X5  | `record_reply` keeps its insert into `app.replies` unchanged; Triage's reopen trigger fires on that insert.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Phase 1                                  |
| X7  | `bind_sending_conversation_thread` keeps re-pointing `messages` before it deletes the duplicate conversation, in one transaction. Triage's fold trigger on `messages` (§3.3) depends on that order; pgTAP in Triage's suite `135`. The owner and Sending confirm the fold rule.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Phase 1                                  |

None of these change Sending's contracts as its requirements state them.

---

## 5. Migrations, in order

Timestamps are minted at implementation (`pnpm db:migration:new`), in merge
order, each bumping `MAX_SCHEMA_REVISION`; `WEB_MIN` moves at 1, 2 and 3,
`WORKER_MIN` at 1 and 3. Migration 2's thread read fills closing details,
submission state and keys an earlier web runtime's exact reader rejects, and
only the web reads it, so `WEB_MIN` moves to `20260917050000` while the stored
`minimum_runtime_revision` stays `20260917042941` and `WORKER_MIN` stays
`20260917044000`. Migration 3 moves both deployable minimums to
`20260917070000`, the web for the thread's reply-send facts and the worker for
the claim, record, settle and due-list commands, so its rollout applies the
migration, deploys the worker, then deploys the web. pgTAP suite numbers are
allocated at implementation
(the suite namespace is no longer unique); names are `NN_triage_<slug>`.

| #   | Migration                         | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Depends       | Phase     |
| --- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------- |
| 1   | `triage_intake_and_inbox`         | `conversations` thread columns (nullable `triage_state`, `triage_last_actor_member_id`; no `edge_case_id`, no `close_reason_summary`) + indexes + backfill; `replies` intake/classification/acknowledgement columns incl. `current_label_source` and the widened `close_outcome` check; `reply_classification_jobs`; `reply_label_event_notes`; reopen trigger on `replies` and fold trigger on `messages` (X7); `accept_reply_handoff`, `request_reply_classification` (internal body, web and worker wrappers), `claim_/complete_/fail_/dead_letter_reply_classification`, `list_replies_due_for_classification`; four reads (inbox, counts, badge, thread with a fixed shape); `open_`, `relabel_`, `annotate_reply_label_event`, `tag_triage_thread`; edge-case type widening with append-only rows; `complete_operator_task` (worker-only); `list_reply_handoffs_due_for_triage`; prompt seed `reply_classification` v1 (inactive); grants, RLS, backup classification, Prisma                                               | Sending 12/13 | 1         |
| 2   | `triage_decisions_and_submission` | `decline_triage_thread`, `close_triage_thread_not_interested`; `conversations.close_reason_summary`; `submission_status` swap adding `awaiting_delivery`, rebuilt one-open index, `submissions` columns, `submission_transcript_messages`; `submit_from_triage` (anchored on the reply message); `load_role_submissions_awaiting_delivery`; `search_unmatched_link_candidates`; `link_unmatched_reply` (calls X1), `dismiss_unmatched_reply`, `reopen_dismissed_unmatched_reply`; `replies.triage_accepted_by_member_id` with `triage_accept_actor` widened to `member`; `load_triage_thread` replaced with the same signature; `feedback_kind` swap adding `draft_regenerate`; `message_drafts` columns; `message_draft_jobs`; `request_/claim_/complete_/fail_/dead_letter_message_draft`, `load_triage_message_draft_state`; edge-case type `not_a_candidate`; `lock_triage_suppression_scope`, `lock_triage_link_scope`; runtime floor kept, web minimum raised to itself; prompt seed `triage_submission_note` v1 (inactive) | 1, X1         | 2         |
| 3   | `triage_reply_send`               | `triage_reply_sends`; `request_/claim_/record_…_sent/settle_triage_reply_send`; prompt seed `triage_reply_draft` v1 (inactive); provider effect name `instantly_email_reply` registered                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 2             | 3         |
| 4+  | `activate_triage_prompts_*`       | Idempotent activation seeds per prompt once each gate is proven                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 1–3           | per phase |

Enum swaps (`submission_status`, `feedback_kind`) use the create-new/alter/drop/rename pattern and assert no unexpected value first.

---

## 6. Failure and degraded behaviour

| Condition                                         | Behaviour                                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Worker not deployed or `accept-reply-v1` failing  | Handoffs stay pending; Sending's recovery re-delivers; the sweep catches up. Outreach keeps "Waiting for Triage".               |
| `OPENAI_API_KEY` missing or classifier gate off   | Intake completes; threads read "Classification is not enabled"; Members label by hand.                                          |
| Model refusal / invalid / timeout / credits       | Named state on the thread with Retry; nothing hidden; job dead-letters after the budget with an audit row.                      |
| Body never arrives                                | Thread stays "awaiting content", action row usable; X4 decides whether that can persist.                                        |
| Concurrent Members                                | `triage_conflict` names the last actor; dialogs keep text.                                                                      |
| Suppression command refuses inside Not interested | The whole transaction rolls back except `already_suppressed`, which still closes the thread; the reason surfaces in the dialog. |
| Provider stop unconfirmed                         | Sending's `sending_attention` task with reason `stop_unconfirmed`; thread banner TS28 from the read.                            |
| Reply send ambiguous                              | Send row `ambiguous`, Reply disabled on the thread, reconcile settles within two runs or fails with a task; never resent.       |
| Instantly disconnected / mailbox retired          | Reply refused by name before any row is written.                                                                                |
| Read failure                                      | List, counts, badge and thread degrade independently (TS52–TS55); unavailable is never zero.                                    |

---

## 7. How each layer is tested

- **Domain**: label/schema normalisers, thread state derivation, chip
  validation, both grounding validators, reply-body sanitiser. Pure vitest.
- **Database (pgTAP)**: privilege surface (no table access for runtime roles;
  execute only on the listed functions); intake idempotency and generation
  rules; candidacy transition once; one live job/send per subject; every
  command's outcome set including conflicts; reopen trigger; reads' scope and
  Company isolation; enum swaps; backup classification.
- **Application/workflows**: each Inngest function with fakes (claim busy,
  stale token, `onFailure` lease polling, gate-off adapters); event registry
  partition test updated for three new events; provider-effect executor with
  an ambiguous reply outcome; reconcile hooks bounded.
- **Integrations**: adapter conformance for `replyToEmail` (accepted /
  rejected / malformed / timeout → ambiguous) and both OpenAI adapters.
- **Web**: component tests against the catalogue for every TS state; action
  tests for every refusal code; Playwright: synthetic Member, direct-SQL
  fixture of a matched reply, an unmatched reply and a closed thread, real
  protected commands through the page, refresh-while-open, reload, axe and
  landmarks at 1440/768/390 and 200 %.
- **Cross-project acceptance** (from the handoff §9): duplicate webhook +
  poll yields one thread and one classification; a relabel beats a late
  classification; late reply after completion reopens correctly; Decline does
  not suppress and Not interested does; ambiguous send is not duplicated;
  linking is scoped and audited.

---

## 8. How this decomposes

| Phase | Ships                                                                                                                                                                                                                       | Gate                                                | Exit                                                                                                     |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1     | Migration 1; `accept-reply-v1`, `classify-reply-v1`; reads; open/relabel/tag; the inbox route (Unmatched visible, linking not yet available), badge, touchpoint links; sweep; X2 classification hook; X3 count; X4 verified | `TRIAGE_INBOX_ENABLED`, `TRIAGE_CLASSIFIER_ENABLED` | Handoffs acknowledged in staging; synthetic replies labelled; relabel survives a late classification     |
| 2     | Migration 2; Decline, Not interested, Submit, drafting worker for notes, Unmatched link/dismiss; X1; X3 line; Role overview card                                                                                            | prompt activation `triage_submission_note`          | Decline/NI/Submit/link acceptance stories green; suppression cascade observed through Sending's readback |
| 3     | Migration 3; reply drafting prompt; `send-triage-reply-v1`; adapter; X2 settlement hook; spike passed                                                                                                                       | `TRIAGE_REPLY_SEND_ENABLED` + spike evidence        | One synthetic reply sent once through a lost-response drill; ambiguity settled by reconcile              |

Each phase is independently green and reviewable; a phase's migration is
additive and forward-only.

---

## 9. Rollout, rollback, risks

**Rollout.** Deploy phase 1's worker before its web gate so the sweep has
caught up; enable `TRIAGE_INBOX_ENABLED` in staging with synthetic replies;
activate the classifier prompt and gate; observe one week of labels and
corrections before phase 2. Phase 3 only after the spike below.

**Rollback.** Gates off return the unavailable screen and the "not enabled"
classification state; intake keeps accepting so nothing is lost. Migrations
are forward-only; a bad phase is disabled, not reverted.

**The Instantly reply spike (owner-run, before phase 3).** A script under
`scripts/local/instantly-reply-spike.ts` (key from env, never printed;
operator-controlled recipient; explicit `--go`): (1) list a known inbound email
id on the test mailbox; (2) call `emails.replyTo` once and record the returned
`id`, `thread_id`, `message_id`; (3) confirm through `emails.list`
(`email_type = sent`) that exactly one message appears with that thread id
and a body whose normalised hash matches; (4) repeat (2) with the client's
timeout set below the provider's latency to force a lost response, then run
(3) again and confirm the message can be found by thread + hash + window
without resending; (5) attempt a reply as a different `eaccount` than the
thread's and record what the provider does; (6) attempt a reply to a suppressed
synthetic address and confirm Provena's own check refuses before the call. Pass
criteria are the phase-3 exit above. If (4) cannot be reconciled, in-OS reply
sending stays off and the composer becomes copy-to-clipboard for this V1.

**Run, 2026-09-18 — passed, with one finding.** Three runs; the first exposed a
real body-normalisation defect fixed in PR #504, the third closed every step.
Step (5) did not produce the refusal it was written to record: the provider
**accepted** a reply sent as a second connected mailbox onto the first
mailbox's thread. Ids and outcomes in
[`reply-spike-evidence.md`](./reply-spike-evidence.md).

**Risks.** X1 is the one change inside Sending's reply command; if it slips,
phase 2 ships without Unmatched linking. X4 may reveal that late bodies never
land, which turns "awaiting content" into an operator path. Prompt quality
for three-way classification on short replies is unmeasured; the label
history is the measurement. Enum swaps on `submission_status` and
`feedback_kind` touch tables other slices read; both are additive values. And,
from the spike above, the provider refuses no cross-mailbox reply, so I13 is the
only thing that keeps a reply leaving from the mailbox the candidate knows: a
defect in the derivation, or any route that lets an `eaccount` reach the adapter
from elsewhere, is not caught downstream.

---

## 10. Open questions — settled 2026-09-16 with the owner

1. **Late body (X4).** Remains a Sending verification before phase 1; the
   architecture assumes a late body lands on the existing message and keeps
   "awaiting content" as a self-resolving state until X4 says otherwise.
   Revision 3: the code shows X4 is false today (§4), so `awaiting_content`
   resolves only after SND-T4.
2. **Reconcile hooks.** Settled: the two Triage hooks run inside
   `reconcile-sending-v1` (X2), not a sibling cron, so one owner reads each
   mailbox cursor.
3. **Classification model.** Settled: `gpt-5.6-luna` at launch, measured
   through the label history; any downshift is a prompt-row change.
4. **Operator-task completion.** Settled: `private.complete_operator_task`
   lands in Triage migration 1. Revision 3 narrows the grant to
   `provena_worker` with allow-listed keys; Member paths call it inside their
   own transaction (§3.8). Awaiting the owner's confirmation of the narrowing.
5. **X1 timing.** Settled: PR #473 is merged, so X1 can land any time before phase 2, as its
   own small Sending PR with pgTAP proving `record_reply` is unchanged.
6. **AD1–AD8** accepted by the owner as written.

## 11. Decision register

| Id  | Decision                                                                                                                                                                                                                                                                                                                                         | Rationale                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| AD1 | Two workers, two Triage-owned events, on the generic lane; acknowledgement at intake.                                                                                                                                                                                                                                                            | Loses no reply when the model is down; keeps dispatch ownership unchanged.                 |
| AD2 | Thread state on `conversations`, mirrored to the latest reply.                                                                                                                                                                                                                                                                                   | T1 makes the thread the unit; Sending's facet keeps reading a truthful reply status.       |
| AD3 | Classification jobs in their own table over `job_runs`/`ai_runs`.                                                                                                                                                                                                                                                                                | One live job per reply and retry lineage need a subject row; mirrors campaign copy drafts. |
| AD4 | Suppression through `apply_company_suppression` in the same transaction as the close.                                                                                                                                                                                                                                                            | One cascade body (Sending V1-OUT-82); no second suppression path.                          |
| AD5 | `awaiting_delivery` added to `submission_status` rather than reusing `draft`.                                                                                                                                                                                                                                                                    | "Draft" would misread on the Role overview; the future Slack slice moves it to `posting`.  |
| AD6 | Reply send reconciled by thread + body hash + window, no embedded tag.                                                                                                                                                                                                                                                                           | A visible tag in a human email is unacceptable; the spike proves the key.                  |
| AD7 | Reopen by trigger on reply insert, not by a Sending change.                                                                                                                                                                                                                                                                                      | Additive, Triage-owned, and `record_reply` stays untouched during its QA.                  |
| AD9 | Audit reconciliation 2026-09-16: a human label is final (no re-query); the open thread keeps polling while a composer is open; scope is not persisted; phase 1 shows Unmatched with linking disabled; Submit proceeds without a LinkedIn URL; the reply-send gate is read by both runtimes; outbound Triage replies carry the mailbox on `from`. | Owner decisions on audit items 4, 10, 15, 29, 34; schema facts on 1, 2, 3, 16.             |
| AD8 | Web gate separate from worker gates.                                                                                                                                                                                                                                                                                                             | Intake must run before the inbox is shown so the sweep is done by the time a CPL looks.    |

### Sending QA: shared history admission (2026-09-18)

The ambiguous-send hook shares Sending's durable twenty-per-sixty-second
email-history budget, from a slice the reconcile worker holds back so Sending's
three resources — which run first in the same run — cannot spend the whole
window and defer every ambiguous send. Before every physical page it calls
`private.admit_triage_reply_history_read` with the exact send, mailbox, thread
and the run budget still left, which the database turns into a deadline against
its own clock. A connection-scoped denial or a 429 ends the pass without
counting absent evidence, and the pass reports which of the two it was; a
send-scoped refusal skips that send alone.
`private.record_triage_reply_history_cooldown` preserves provider retry guidance
for both lanes, including a response arriving after the send settles, bounded at
a one-hour horizon so one refusal cannot stall either lane indefinitely. The
reply POST, provider-effect identity, no-resend rule and default-off gate are
unchanged. Revisions `20260918160000` and `20260918180000` raise the worker
minimum and runtime compatibility floor, making old builds fail readiness and ordinary release compatibility
checks. This is not an execution fence: readiness does not stop old Inngest
handlers or already-running work. An enabled environment requires a reviewed
maintenance cutover that disables replies, excludes old invocation endpoints
and drains or stops their runs before migration. Keep the gate off until both
compatible deployables and canonical Inngest routing are verified. No automatic
draining or live activation is implemented by this change.
