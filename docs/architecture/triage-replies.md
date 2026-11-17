# Triage replies

AI drafting and the outbound reply send. The inbox, thread model and decisions
are in [triage.md](triage.md). The generic provider-effect protocol is in
[background-jobs.md](background-jobs.md).

## Drafting

- One job model, two kinds (`packages/application/src/triage/drafting.ts`):
  `candidate_reply` and `submission_note`. Trigger is `first_draft` or
  `regenerate`. A regenerate carries a complaint
  (`packages/domain/src/triage/draft-complaints.ts`) stored as a
  `draft_regenerate` feedback event.
- Job states `pending`, `processing`, `succeeded`, `failed`, `dead_lettered`,
  `cancelled`. Draft states `suggested`, `edited`, `approved`, `sent`, `discarded`.
  The `message_drafts` row exists only once a job completes.
- Inputs: submission-note v2 uses the complete saved sourcing profile (including
  all retained employment and education), the candidate's messages, and all items
  of the approved Role Brain. Profile and Brain renderings are checksum-pinned;
  a changed or missing source refuses the claim. Queued v1 notes retain their
  original profile projection and input shape. Without an approved Brain, v2
  notes cannot assert specific role requirements. A reply uses both sides of the thread, the approved Role Brain selling points, the
  Company Brain summary and domain, the scheduling URL and the mailbox person.
  Sources are pinned at request time.
- Grounding: `packages/domain/src/triage/note-grounding.ts` requires every note
  sentence to trace to the profile or the candidate's words. Role Brain context
  supports fit reasoning and known terminology, never candidate qualifications.
  A closed set of editorial heading labels is exempt from sentence grounding;
  bullets and all other lines still require source evidence.
  `reply-grounding.ts` restricts links to the Company domain or scheduling URL and
  forbids compensation figures and claims to know the recipient. `reply-body.ts`
  is the single plain-text sanitiser. A refusal is `draft_grounding_refused`.
- Submission-note regeneration treats the authenticated recruiter's complaint
  and `wantedInstead` as editorial direction for length, emphasis, tone and
  organization. Profile, Brain, messages and the previous draft remain quoted
  source material. Feedback cannot establish candidate facts or override
  grounding, privacy or the output schema.
- Worker: `generate-message-draft-v1` serialises per Role. The drafter shares the
  classifier gate and key. With the gate off a job is still written and fails
  closed as `configuration_unavailable`.
  A submission note rejected only for unsupported sentences returns its durable
  job to pending and uses the worker's existing five-retry budget. Each attempt
  reloads the pinned sources and reruns grounding; rejected text never becomes a
  draft. The dialog keeps polling while the job is pending. Links, compensation
  figures, recipient-knowledge claims and reply grounding failures remain
  terminal. Exhausted retries dead-letter the job.

## Reply send

- `app.triage_reply_sends` freezes the Member's body, subject, the external email
  being answered, the sending inbox and an optional draft. Status is `queued`,
  `claimed`, `sent`, `ambiguous`, `refused`, `failed`. The effect key is
  `v1|instantly_email_reply|<id>`. The partial unique index
  `triage_reply_sends_one_live_key` allows one live send per Candidacy.
- `private.request_triage_reply_send` refuses up front: `reply_send_disabled`,
  `mailbox_unusable`, `provider_disconnected`, `person_suppressed`,
  `send_in_flight`, `thread_closed`, `thread_unmatched`, `no_inbound_to_answer`,
  `recipient_unverified`, `intro_not_approved`, `intro_already_sent`.
- `claim_triage_reply_send` rechecks suppression, mailbox, recipient,
  `send_expired` and `thread_closed`. It locks the inbox and reserves one unit
  against shared mailbox/day capacity before dispatch, or refuses with
  `mailbox_daily_limit`. The ceiling is 75 for client-connected inboxes and 150
  for provisioned inboxes, tightened by policy, provider, ledger and scoped
  limits. Sequence reservations, replies and introductions all count across
  Role assignments. `budget_policy_day` and `budget_time_zone` pin the claim.
  Confirmed sends count on their actual sent day. Unresolved claims and
  ambiguous or unknown outcomes retain capacity on possible later days; only
  definite refusal or proven non-delivery releases it.
- `sendTriageReply` in `packages/application/src/triage/reply-send.ts` appends the
  sender closing and calls the provider inside `executeProviderEffect`. It never
  resends. An outcome that may hide a delivered email settles the row `ambiguous`.
  The adapter is `createInstantlySendingReply` in
  `packages/integrations/src/outreach/instantly/index.ts`.
- Reconciliation in `apps/workflows/src/inngest/reconcile-sending.ts`:
  `settle-ambiguous-triage-reply-sends` reads mailbox sent history under a shared
  endpoint budget and records a found email as sent. After two passes with no trace
  it records `provider_lost_no_evidence`. `recover-stuck-triage-reply-sends`
  handles stale claims.
- The steps `sweep-stuck-triage-reply-sends` and
  `sweep-stale-ambiguous-triage-reply-sends` run ungated. They expire queued
  sends nobody can deliver and raise the operator task. Without them a web gate on
  with the worker gate off would block a Candidacy with `send_in_flight`.
- The intro email after client approval reuses this path
  (`supabase/migrations/20261002020000_slack_intro_send.sql`).
- Drill variables `TRIAGE_REPLY_DRILL_SEND_ID` and `TRIAGE_REPLY_DRILL_EXPIRES_AT`
  are parsed in `packages/config/src/internal/triage-reply-drill.ts`. They are
  allowed only in staging or locally with a loopback database. The drill dispatches
  one send id before its expiry and withholds the 2xx response so the adapter times
  out into `ambiguous`, which exercises reconciliation
  (`apps/workflows/src/lib/triage-reply-send.ts`).

## Tables, doors and functions

| Kind        | Names                                                                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables      | `message_draft_jobs`, `message_drafts`, `triage_reply_sends`, `triage_reply_send_history_corrections`                                                                                                                                                                 |
| Draft doors | `request_message_draft`, `claim_message_draft`, `complete_message_draft`, `fail_message_draft`, `dead_letter_message_draft`, `discard_message_draft`, `load_triage_message_draft_state`                                                                               |
| Send doors  | `request_triage_reply_send`, `claim_triage_reply_send`, `record_triage_reply_sent`, `settle_triage_reply_send`, `record_ambiguous_triage_reply_sent`, `sweep_stuck_triage_reply_sends`, `sweep_stale_ambiguous_triage_reply_sends`, `admit_triage_reply_history_read` |
| Functions   | `generate-message-draft-v1` (retries 5, one per Role), `send-triage-reply-v1` (retries 3, one per send), `reconcile-sending-v1`                                                                                                                                       |

`onFailure` of `send-triage-reply-v1` only logs the exhausted retries. The
settlement sweeps decide the final state.
