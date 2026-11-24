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

Raw observation payloads expire thirty days after first receipt. The worker
redacts expired payloads even when provider polling is disabled. Identity,
fingerprints and retention timestamps survive. Duplicate reads cannot extend
retention or restore content after redaction. Canonical outbound message content
retains the existing message-history contract.

## Known gaps

- `CORRESPONDENT` rests on one managed thread read on November 23, 2026 (three
  messages each way, matching the dashboard's sender enum). Group chats are
  never read; other markers still quarantine for Member review.
- Replying to LinkedIn from Triage is refused as `channel_unsupported`.
- Polling does not supply an authenticated webhook receiver, acceptance
  observation or automated delivery.
- Provider message pagination is undocumented. Returned-versus-reported counts
  expose gaps without promising complete historical recovery.
- Polling state supplies no positive sending authority or complete shared
  allowance across provider operations.
