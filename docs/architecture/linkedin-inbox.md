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
the raw provider message ID is scoped in observation storage. Other sender
markers, media, InMail and post-link activity remain protected observations with
holds. Reported message-count gaps remain explicit coverage gaps.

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

| Table                           | Authority                                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `linkedin_inbox_polls`          | Immutable history scope, discovery progress, thread binding, fenced read lease, due time, freshness and independent holds. |
| `linkedin_message_observations` | Stable message identity and payload hash, protected normalized facts, canonical outbound link and retention state.         |
| `linkedin_company_workspaces`   | Bounded charged inbox-read timestamps shared across workspace aliases.                                                     |

Raw observation payloads expire thirty days after first receipt. The worker
redacts expired payloads even when provider polling is disabled. Identity,
fingerprints and retention timestamps survive. Duplicate reads cannot extend
retention or restore content after redaction. Canonical outbound message content
retains the existing message-history contract.

## Known gaps

- The adapter establishes no incoming sender enum. Unknown directions create
  neither canonical inbound replies nor Triage work.
- Polling does not supply an authenticated webhook receiver, acceptance
  observation, automated delivery or manual-reply command.
- Provider message pagination is undocumented. Returned-versus-reported counts
  expose gaps without promising complete historical recovery.
- Polling state supplies no positive sending authority or complete shared
  allowance across provider operations.
