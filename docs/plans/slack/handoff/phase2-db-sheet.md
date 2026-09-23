# SLK-09 database wire contract

Status: implementation contract, frozen with the ports and test lanes before SQL.
Base: reviewed phase-1 acceptance plus main `11226e62`; forward migration
`20260923140000_slack_decisions_and_threads.sql`. The previous maximum revision
is `20260923120000`; the retained database runtime floor is `20260923041845`
from main’s Sourcing activation. Both runtime minimums and the new maximum are
`20260923140000`. Checked SQL and adapter tests supply implementation evidence.

All functions below live in `private`, are security definers with an empty search
path, and return one JSON document unless explicitly stated otherwise. JSON is
camelCase, includes `schemaVersion: 1`, and has exact keys for its outcome.
UUIDs and timestamps cross as strings; integers are nonnegative safe integers.
Malformed inputs raise `22023`. Failure outcomes carry only schemaVersion/outcome
unless additional fields are explicitly specified. Actor/auth parameters mean an
active Member pair. No body, note, actor name or attachment enters an outbox event.

## Shared documents

`Decision = {id, decision: approve|pass, externalActorId, actorName: string|null,
workspaceId, occurredAt, note: string|null, reasonCodes: string[],
reasonLabels: string[], roleBrainVersionId}`.

`Correction = {id, decision: approve|pass, memberId, memberName: string|null,
note, occurredAt}`. Original Decision and latest Correction always remain distinct.

`Attachment = {name: string, mediaType: string|null, url: string}`; at most 20,
name 1..255, mediaType null or 1..100, HTTPS URL at most 2048. No download.

`ThreadMessage = {id, externalMessageId, actorName: string|null,
workspaceId: string|null, isBot: boolean, bodyText, attachments: Attachment[],
occurredAt, editedAt: string|null, deletedAt: string|null}`. Deleted text is retained.

`ClientState = {submissionId, candidacyId, conversationId: string|null,
roleId, companyId, companyName, candidateName, roleTitle, status, lockVersion,
postedAt: string|null, decidedAt: string|null, cardUrl: string|null,
roleBrainVersionId, decision: Decision|null, correction: Correction|null,
messages: ThreadMessage[], messagesTruncated: boolean}`. At most 200 latest messages,
returned oldest first. No nonce, claim token or frozen email transcript.

## Web ingress functions

```sql
authorize_slack_action(
  p_submission_id uuid, p_action_nonce uuid, p_channel_id text,
  p_team_id text, p_user_id text)
record_submission_decision(
  p_submission_id uuid, p_action_nonce uuid, p_channel_id text,
  p_trigger_id text, p_team_id text, p_user_id text, p_display_name text,
  p_decision text, p_reason_codes text[], p_note_text text,
  p_correlation_id uuid)
```

Authorize: `ok` adds `{submissionId, candidateName, roleTitle, cplFirstName,
roleBrainVersionId, antiPatterns: [{itemId,label}], externalActorId}`;
`not_pending` adds `{candidateName, decision: Decision|null}`; `withdrawn` adds
`{candidateName}`; `provena_member` adds `{companyName}`. These trusted identities
follow exact nonce/original-channel validation. `channel_mismatch | stale_reference`
remain content-free.
The original pinned channel is authoritative, including a retired/replaced channel.
The signed reference is verified in application before this call; SQL rechecks
nonce, exact original channel and external team. Installation-team users are refused.
Successful authorization may upsert the external actor; refused actions write nothing.

Record outcomes: `recorded | replayed | already_decided` add
`{decision: Decision, feedbackEventId: string|null, suppressionId: string|null,
outboxEventId: string|null}`. Other outcomes:
`not_pending | withdrawn | provena_member | channel_mismatch | stale_reference |
empty_pass | invalid_reason | idempotency_conflict`.
Same trigger and canonical request hash replays the original decision; mismatched
reuse is refused. Another trigger on a decided Submission returns already_decided.
Codes are the five domain fixed codes, `already_known`, or `brain:<itemId>` from
this Submission's immutable Brain version. Reason labels are frozen with the Pass.
Pass note max 4000 characters; approve note max 4000. Reject duplicate/unknown codes.
Approve accepts no reason codes. Pass requires a code or non-whitespace note.
Persist actor_kind `external_user`, not the nonexistent enum label external_actor.

## Member commands

```sql
record_submission_decision_correction(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_submission_id uuid,
  p_decision text, p_note_text text, p_expected_lock_version bigint,
  p_idempotency_key uuid, p_correlation_id uuid)
dismiss_operator_task(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_task_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid)
restore_operator_task(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_task_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid)
```

Correction `recorded | replayed` adds `{correction: Correction, lockVersion}`;
`conflict` adds `{lockVersion}`. Others: `actor_forbidden | not_found | not_decided |
note_required | idempotency_conflict | correction_not_supported`.
A corrected Approve records a new row, moves client_passed to client_approved,
reopens the email thread and raises the intro task; original decision/feedback stay.
**Pending owner decision:** corrected Pass after Approve is not implemented yet.
It returns correction_not_supported with no writes. Recommendation awaiting the
owner: move client_approved to client_passed and close an unsent intro task, refuse
after Introduced. Never infer or implement this while approval is pending.

Task `dismissed | restored | replayed` adds `{taskId}`. Other outcomes:
`actor_forbidden | not_found | not_open | not_dismissed | restore_expired |
work_completed | dedupe_conflict | idempotency_conflict`.
A Member must be allowed to see the task to mutate it. Restore is available for
strictly less than seven elapsed days and never restores already-completed work.

## Worker commands and reads

```sql
record_slack_thread_message(
  p_provider_connection_id uuid, p_channel_id text, p_thread_ts text,
  p_message_ts text, p_event_id text, p_actor_team_id text, p_actor_user_id text,
  p_display_name text, p_is_bot boolean, p_body_text text,
  p_attachments jsonb, p_occurred_at timestamptz, p_correlation_id uuid)
record_slack_message_revision(
  p_provider_connection_id uuid, p_channel_id text, p_message_ts text,
  p_event_id text, p_revision_kind text, p_body_text text,
  p_attachments jsonb, p_occurred_at timestamptz, p_correlation_id uuid)
mark_submission_decision_card_updated(
  p_submission_id uuid, p_decision_id uuid, p_card_message_ts text,
  p_notice_ts text, p_notice_text text, p_now timestamptz)
list_slack_submission_threads(p_limit integer, p_now timestamptz)
raise_pending_client_chase_tasks(p_now timestamptz, p_limit integer)
```

Message/revision `recorded | replayed | stale` adds `{messageId}`;
others `unmatched | conflict`. Revision kind is edited/deleted. Match connection,
channel and thread/card ownership; original message supplies the edit/delete author.
Event IDs dedupe per connection; exact message identity dedupes catch-up. Older
revision evidence cannot overwrite newer content or resurrect a deleted message.
Existing bot transcript receipts are reused, not stored twice.

Decision card marker outcomes: `recorded | replayed | stale | conflict | not_found`.
It verifies original root and immutable decision, persists the exact composer-produced
notice text (1..4000 characters) and its
receipt. The SLK07 four-argument withdrawal marker remains unchanged.

Thread list returns `{schemaVersion:1, rows:[{submissionId, connectionId,
channelId, threadTs, status, decision: Decision|null, cardUpdatedAt:string|null}]}`.
Bound 1..100; pending cards, activity/decision in the preceding seven days, or
approved/passed cards still missing their decision-card update receipt. Missing
receipts remain eligible regardless of age; reply capture stays bounded to the
preceding seven days. Never listed first, then oldest last-handed-out time for
fairness. Sensitive content is reloaded inside worker steps.
Chase returns `{schemaVersion:1, raisedCount}`; bound 1..100.

Internal (no runtime execute grant):
`complete_operator_task_for(p_subject_type text,p_subject_id uuid,p_type text,
p_resolution_code text,p_correlation_id uuid) returns integer`.
Closed subject/type pairs only; completion closes open or dismissed tasks when the
underlying work is done. Existing complete_slack_operator_task remains compatible.

## Member reads and additive compatibility

```sql
load_submission_client_state(actor uuid, auth uuid, submission uuid)
load_operator_tasks(actor uuid, auth uuid, p_limit integer)
count_open_operator_tasks(actor uuid, auth uuid)
load_role_submissions(actor uuid, auth uuid, role uuid, p_limit integer)
load_triage_thread_with_client_state(actor uuid, auth uuid, conversation uuid)
load_member_sending_facets_with_client_decisions(
  actor uuid, auth uuid, campaign uuid, membership_ids uuid[])
```

Client state outcomes `loaded` adds `{state:ClientState}`, otherwise
`actor_forbidden | not_found`. Task list `loaded` adds `{generatedAt, rows:Task[],
truncated:boolean}`; count `loaded` adds `{count}`; otherwise actor_forbidden.

`Task = {id, type, status:open|dismissed, companyId, companyName,
companySlug, roleId:string|null, roleTitle:string|null, hiringManagerName:string|null,
candidacyId:string|null,
submissionId:string|null, candidateName:string|null, conversationId:string|null,
cardUrl:string|null, createdAt, dismissedAt:string|null, reason:string|null,
postedAt:string|null, businessDays:integer|null}`.
Only the five Slack task types are exposed. Newest first by created_at,id.
Role tasks follow the Role's CURRENT assigned Member; unassigned Role tasks are
visible to every active Member. Company-only channel tasks are visible to every
active Member. Reads, count and commands use the identical predicate.

Role submissions `loaded` adds `{generatedAt, rows:ClientState[], truncated,
pendingCount, oldestPendingBusinessDays:integer|null}`; other outcomes
actor_forbidden/not_found. Bound 1..100. Existing awaiting-only read remains intact.

X3 wrapper success is `{schemaVersion:2,outcome:loaded,triage:<unchanged full v1
document>,clientState:ClientState|null}`; original schemaVersion1 function and
parser remain compatible. Wrapper refusal is `{schemaVersion:2,outcome:<old
outcome>}` with no triage/clientState. The old nested thread is never widened. X6 wrapper returns old facet v2 with schemaVersion3;
each nonnull clientDelivery adds `{decision:Decision|null,correction:Correction|null}`.
V1 and v2 readers remain unchanged. X7 is the new all-status Role read; Shivam must
be told before integration. X5 adds passed→approved to SQL and domain graphs only.
X1 adds named client_passed_for_role refusal to Submit, preserving its signature.

## Persistence and policy

Append-only corrections and message_revisions tables, scoped foreign keys, RLS
(default deny, backup SELECT), Prisma projection and exported backup classification.
Decision rows gain immutable request_hash, reason-label and actor identity snapshots.
Feedback gains pinned role_brain_version_id and permits validated code-only client
Pass; unrelated feedback reason rules stay unchanged. Messages gain Slack-only
attachment/edit/deletion/last-event projections. Tasks gain dismissed_at/by; the
existing completed_at-on-dismissed invariant is retained. Only client_passed is a
new task type: both Slack failure types already exist. Submissions gain separate
decision card-update/notice receipts, never reuse the withdrawal receipt.

A stored singleton Slack chase policy defaults to three business days in
America/New_York; a positive local_delay_seconds override is for disposable gate
rigs only. Business-day count excludes the posting local date and includes each
subsequent Mon–Fri date through now. Friday→Monday1, Tuesday2, Wednesday3; no
holidays. This matches existing dashboard date-boundary arithmetic but always
uses Eastern, regardless of Company timezone. Sweep dedupes across all historical
tasks, including dismissed/completed, so a Submission gets one chase ever.

Pass tasks never self-close. Intro closes only after confirmed intro send (phase3).
Chase closes on decision or withdrawal. Delivery failure closes only on confirmed
card delivery. Channel failure closes only on healthy observation.

Already-known suppression is externally attributed on the Company suppression,
suppression event and feedback/decision. Preserve the existing nine-argument
Member command. An internal external-decision overload derives person/identifiers
from the immutable Submission and invokes the canonical cascade as a system
consequence; never impersonate a Member or claim an Instantly complaint. Canonical
Company→provider campaigns→Person/safety→sorted descendants lock order precedes
Submission mutation; recheck identity/pending under locks. Concurrency coverage
must include simultaneous decisions, withdrawal, and suppression descendants.

The thread sweep is an atomic fair hand-out: `slack_thread_last_listed_at` records
when a batch is returned, not provider success. Untouched then oldest handed-out
rows come first, with locked rows skipped, so repeated bounded calls cover all
eligible threads. A failed provider poll remains eligible on its next rotation.

## Exact worker decision-card read

`load_submission_decision_card(p_submission_id uuid)` is worker-only and returns
`loaded` with `{submissionId, decision: Decision, deciderUserId: string, cardUpdatedAt: string|null,
noticeTs: string|null}`. `not_found` has no additional fields and includes a
Submission without an immutable client decision. Receipt fields are paired.
The existing delivery reader continues to supply pinned channel, card timestamp
and content; this read introduces no Member impersonation or polling-list lookup.

Task `hiringManagerName` is nullable persisted Role intake identity, with blank
names normalized to null. It supplies the chase greeting without a separate read.

`load_slack_thread_context(provider_connection_id uuid, channel_id text,
thread_ts text, actor_user_id text)` is worker-only. It matches the exact original
connection, channel and root, including retired cards, before returning `matched`
with `{submissionId, installationTeamId, botUserId, actor:null|{teamId,displayName}}`.
Actor lookup is scoped to connection and user; more than one workspace match is
unknown (`actor:null`). `unmatched` contains no identities. Unknown authors may
then be resolved through a recorded users.info effect; edits/deletes use the
stored author and require no user lookup. `deciderUserId` is the original external
actor's Slack user ID for the decided-card mention, not a change to Decision.
