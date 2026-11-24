# LinkedIn inbox

Managed LinkedIn history comes from scoped HeyReach API reads. PostgreSQL owns
the recruiting-history boundary, immutable thread attribution, read leases and
message identity. Account setup and outreach admission are described in
[linkedin-outreach.md](linkedin-outreach.md).

## Components

| Layer                    | File                                                 |
| ------------------------ | ---------------------------------------------------- |
| Provider read contract   | `packages/application/src/heyreach-inbox-port.ts`    |
| Durable polling contract | `packages/application/src/linkedin-inbox.ts`         |
| Polling use case         | `packages/application/src/poll-linkedin-inbox.ts`    |
| Protected store adapter  | `packages/database/src/linkedin-inbox-repository.ts` |
| Scoped provider adapter  | `packages/integrations/src/heyreach/inbox.ts`        |
| Worker                   | `apps/workflows/src/inngest/poll-linkedin-inbox.ts`  |
| Provider composition     | `apps/workflows/src/lib/heyreach-inbox.ts`           |

## Flow

1. A managed enrollment becomes discoverable only after a confirmed invitation
   or recruiting message has a positive `actual_sent_at`. Queue time, campaign
   membership and provider acknowledgment supply no boundary.
2. The claim pins the first verified action and timestamp, Company, Role,
   candidacy, original account, physical sender, provider connection, workspace
   and recipient profile. A later earlier contact fact produces a boundary
   conflict hold instead of widening captured history.
3. Read authority requires the same active Company and unrevoked connection to
   its ready workspace. Role closure, sequence completion and account
   disconnection do not replace the original identity or end known-thread
   reconciliation. Unusable provider access leaves history stale.
4. The application discards messages before the boundary. Messages at the exact
   boundary contribute an ambiguity count without content. SQL repeats the
   strict timestamp check before storing a message observation.

Protected doors are worker-only. Runtime roles have no direct table access.
The claim and settlement doors recheck scope and fence on the claim token,
generation and unexpired lease. Provider calls run outside transactions.

## Invariants

Discovery uses the original sender and recipient profile, with a frozen upper
bound, page size and opaque scoped cursor. Provider timestamp filtering is
advisory. Each page retains local cursor hashes and distinct thread identities.
A repeated cursor, contradictory scope, multiple threads or incomplete reported
count prevents binding. An empty result never proves absence.

After a complete discovery cycle proves one exact thread, settlement creates or
reuses its canonical conversation and enrollment mapping. Original thread and
conversation references cannot change. Subsequent reads address that known
thread directly, independently of provider campaign status.

Thread settlement validates the whole page before writing content. It commits
new observations, supported canonical outbound messages and polling state
together. Stable connection, original provider-account and provider-message
identity deduplicate observations. Identical text with different message IDs
remains distinct. Changed content or ownership under one identity holds the
poll without overwriting the earlier observation.

The proven `ME` marker means outbound. Only ordinary text with that marker can
create a canonical outbound message. Its observation links the canonical row;
the raw provider message ID is scoped in observation storage. Every other
sender marker, media, InMail and post-link activity remains a protected
observation with a hold until the reducer disposes of it. Reported
message-count gaps remain explicit coverage gaps.

## Reply capture

`private.reduce_linkedin_inbound_observation` gives every persisted observation
exactly one immutable row in `linkedin_inbound_dispositions`. The worker calls
it in bounded steps around each poll, independently of the provider gate. It
uses the `record_reply` lock order: connection, Company, Role, campaign,
Person, candidacies, contact methods, memberships, enrollments, step
executions, LinkedIn actions, poll, per-identity message advisory, observation
and conversation. It never takes the Role advisory fence.

| Disposition            | Evidence                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `outbound_echo`        | The proven `ME` marker.                                                                                                                                                                                      |
| `pre_boundary_history` | At or before the poll boundary. No hold.                                                                                                                                                                     |
| `quarantined`          | Redacted evidence, a conflicting or non-thread poll, a scope mismatch, a thread contested by another managed enrollment, an unproven incoming marker, an incomplete control inventory or a failed reduction. |
| `attributed`           | A marker in `private.linkedin_inbound_marker_is_proven`. The allowlist holds only `CORRESPONDENT`; any other incoming marker is quarantined as `direction_unproven`.                                         |

Quarantine holds waiting and ready LinkedIn work and appends remote Stop
intents (cause `reply`, source `quarantine:<observation>`) for every candidate
enrollment. The candidates (the safety set) are the poll's own enrollment plus
every managed enrollment, across all connections, Companies and Roles, with the
same sender provider account and canonical profile whose contact evidence (an
attempted or sent action, or a possibly dispatched delivery subject) is at or
before the message. Any such other enrollment makes the message contested.
Only safety-set enrollments on the observation's own connection are offered as
link choices. Inbox polls are created lazily, so neither set depends on them. Nothing enters Triage. An
incomplete control inventory rolls the capture back, records
`control_inventory_incomplete`, holds the Person's unsent LinkedIn work at each
candidate Company and opens a `manual_triage` task. Any other failure is
recorded per observation as `reduction_failed` with the same hold and task, so
one bad row never blocks later reductions.

Any active Member reviews quarantines from the Triage Unmatched tab. Only
`load_linkedin_reply_quarantine_detail` returns the retained body, with the
reason, original placement and offered choices. A link to an offered enrollment
runs the same capture as attribution. That capture writes an inbound Person
message (ordinary text, otherwise content-unavailable), a matched reply with
thread evidence, the Triage handoff and its outbox event, and the shared reply
stop cascade. Dismissal resumes nothing. Resolutions are append-only,
idempotent and version-checked. While any non-`ME` observation whose candidate
set includes an enrollment is undisposed or a pending quarantine,
`linkedin_positive_effect_is_current` is false and delivery-subject
registration is `not_ready` for that recipient.

## Triage replies

A Member replies to a LinkedIn Triage thread as the original hiring manager.
The send always uses the verified physical sender, HeyReach account and
existing provider conversation of the one thread-bound poll, read from retained
evidence. The browser identity and the Role's current sender play no part, and
an unavailable original account never falls back to another one.

`private.request_linkedin_triage_reply` persists one
`linkedin_triage_replies` row and its ID-only
`provena/linkedin-reply.send.requested.v1` outbox event. It also writes the
audit row and idempotency receipt, and moves the Triage lock version, in the
same transaction. The text is normalized to NFC with LF line ends, trimmed,
and must be 1 to 4,000 characters with no other control characters. A stale
lock version or latest message is refused. A conversation holds at most one
live send (queued, claimed, dispatching or unknown).

`private.linkedin_triage_reply_refusal` admits a reply at request time and
again under the dispatch fence. It returns one closed code:

| Code                          | Meaning                                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `thread_binding_unproven`     | No unique thread poll matches the conversation, or another enrollment maps to it.                                                                         |
| `history_unavailable`         | The poll carries a terminal thread, message or boundary conflict.                                                                                         |
| `original_sender_unavailable` | Read scope is unusable, or the original account is not connected, healthy within 30 minutes and unchanged.                                                |
| `sender_incident_open`        | The original account has an unresolved incident.                                                                                                          |
| `person_suppressed`           | A Company suppression covers the Person or the exact LinkedIn URL.                                                                                        |
| `inbound_unreviewed`          | A non-`ME` observation on this sender and profile is undisposed or quarantined without a resolution.                                                      |
| `thread_contested`            | Another managed enrollment contacted the same profile from the same account.                                                                              |
| `authority_unavailable`       | No current `manual_reply` grant names the Member, or the key digest does not match. See [linkedin-delivery-authority.md](linkedin-delivery-authority.md). |

Admission ignores D14 outreach conflicts, calendars, acceptance delay,
campaign state and email. A closed Role can reply while its Triage thread is
open.

Worker doors move a send forward only:

1. The claim leases a queued send. A day-old queued send is refused as
   `send_expired`.
2. The dispatch mark reruns admission under shared locks on the candidacy,
   enrollment, poll, Triage thread, send and sender account. A refusal is
   terminal and provably unsent. Otherwise `possible_dispatch_at` commits before
   any HTTP request.
3. The result settles the send. Acceptance creates the Member-authored message
   as sent. A definite rejection fails the send. Ambiguity leaves it `unknown`.

A lapsed claim with a possible-dispatch mark becomes `unknown` (`lease_lapsed`)
and is never handed out again. Inbox settlement reconciles each `ME` echo
before it writes a provider message. A match needs the same poll, account and
conversation, equal normalized text, and an echo time within five minutes
before to seven days after possible dispatch. The oldest possible dispatch
wins. The echo reuses the accepted message, or creates the Member message,
links the observation and confirms the send. Unmatched `ME` text stays a
provider message.

The provider-free sweep requeues lapsed claims that never dispatched and settles
lapsed dispatches as `unknown`. It moves `unknown` sends older than a day to
`unresolved` with a `manual_triage` task. It also raises a task for an accepted
send with no echo 30 minutes after a later successful read.

## Gates and authority

`private.claim_linkedin_inbox_poll` charges one read before HTTP. A workspace
advisory lock and ordered mapping-row locks enforce an internal rolling allowance
of twenty inbox reads per sixty seconds across Company aliases of that workspace.
Lost responses and process crashes receive no refund. Selection prefers the
least recently read sender before polling age.

This allowance limits inbox work. It does not declare a provider allowance or
coordinate every provider operation. Preparation and account-health readers keep
their own bounded policies.

`HEYREACH_INBOX_ENABLED` must equal `1`, with the server-only key and matching
configured workspace, before the composition selects the read adapter.
Provider-free environments blank the gate and credentials.

## Background functions

| Function                 | Trigger     | Purpose                                                             |
| ------------------------ | ----------- | ------------------------------------------------------------------- |
| `poll-linkedin-inbox-v1` | Minute cron | Capture scoped managed history and redact expired raw observations. |

`poll-linkedin-inbox-v1` runs on a minute cron with zero automatic retries,
global concurrency one and a throttle of five runs per minute. One private step
admits at most ten reads within a shared 180-second budget. Each HTTP deadline
is at most twenty seconds and cannot outlive its lease. Step results contain
aggregate counts. Exceptions expose an opaque failure code.

## Data

| Table                                   | Authority                                                                                                                  |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `linkedin_inbox_polls`                  | Immutable history scope, discovery progress, thread binding, fenced read lease, due time, freshness and independent holds. |
| `linkedin_message_observations`         | Stable message identity and payload hash, protected normalized facts, canonical outbound link and retention state.         |
| `linkedin_company_workspaces`           | Bounded charged inbox-read timestamps shared across workspace aliases.                                                     |
| `linkedin_inbound_dispositions`         | One immutable reducer decision and original attribution snapshot per observation; pending review version.                  |
| `linkedin_reply_quarantine_resolutions` | Append-only Member link or dismiss receipt per quarantined observation.                                                    |
| `linkedin_triage_replies`               | Frozen Member reply intent, original sender and conversation, forward-only send state and possible-dispatch evidence.      |

Raw observation payloads expire thirty days after first receipt. The worker
redacts expired payloads even when provider polling is disabled. Identity,
fingerprints and retention timestamps survive. Duplicate reads cannot extend
retention or restore content after redaction. Canonical outbound message content
retains the existing message-history contract.

## Known gaps

- `CORRESPONDENT` rests on one managed thread read on November 23, 2026 (three
  messages each way, matching the dashboard's sender enum). Group chats are
  never read; other markers still quarantine for Member review.
- The Email reply door still refuses LinkedIn threads as `channel_unsupported`.
  LinkedIn replies use their own doors. They cannot dispatch without an
  operator-recorded `manual_reply` grant (see
  [linkedin-delivery-authority.md](linkedin-delivery-authority.md)).
- Polling does not supply an authenticated webhook receiver, acceptance
  observation or automated delivery.
- Provider message pagination is undocumented. Returned-versus-reported counts
  expose gaps without promising complete historical recovery.
- Polling state supplies no positive sending authority or complete shared
  allowance across provider operations.
