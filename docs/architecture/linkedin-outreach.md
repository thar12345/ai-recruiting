# LinkedIn outreach

Role Outreach owns hiring-manager account setup, reviewed LinkedIn copy,
candidate admission and inactive provider preparation. PostgreSQL stores the
operational authority and immutable history. HeyReach supplies account observations
and inactive campaign resources through typed adapters. Scoped managed-thread
capture is described in [linkedin-inbox.md](linkedin-inbox.md). Original stage participation and
restrictive effect history are described in [linkedin-delivery-ledger.md](linkedin-delivery-ledger.md). Local cessation and requested
negative targets are described in [linkedin-controls.md](linkedin-controls.md).
HeyReach Pause and Stop execution and the reviewed Resume are described in
[linkedin-remote-controls.md](linkedin-remote-controls.md). Disconnect incidents,
their owners and reconnect recovery are described in
[linkedin-sender-incidents.md](linkedin-sender-incidents.md).

Publication and enrichment are described in
[outreach-and-sending.md](outreach-and-sending.md). Provider-effect leases and
outbox delivery are described in [background-jobs.md](background-jobs.md).

## Components

| Layer                               | File                                                      |
| ----------------------------------- | --------------------------------------------------------- |
| Copy validation and rendering       | `packages/domain/src/linkedin-sequence.ts`                |
| Members facts and projection        | `packages/domain/src/linkedin-members.ts`                 |
| Members read contract               | `packages/application/src/linkedin-members.ts`            |
| Authoring command                   | `packages/application/src/linkedin-sequence.ts`           |
| Account lifecycle contracts         | `packages/application/src/client-linkedin.ts`             |
| Account health reconciliation       | `packages/application/src/reconcile-linkedin-accounts.ts` |
| Admission contract                  | `packages/application/src/linkedin-admission.ts`          |
| Inactive preparation saga           | `packages/application/src/linkedin-stage-preparation.ts`  |
| Account adapter                     | `packages/integrations/src/heyreach/connection.ts`        |
| Campaign adapter                    | `packages/integrations/src/heyreach/campaigns.ts`         |
| Delivery contract                   | `packages/application/src/heyreach-delivery-port.ts`      |
| Delivery adapter                    | `packages/integrations/src/heyreach/delivery.ts`          |
| Admission and stage-request workers | `apps/workflows/src/inngest/admit-linkedin-candidates.ts` |
| Preparation worker                  | `apps/workflows/src/inngest/prepare-linkedin-stage.ts`    |

## Account connection

1. A Member creates an invitation for one Role and expected normalized manager
   profile. One private connection capability expires after seven days.
   PostgreSQL retains its hash; CPL administration uses authenticated Member
   authorization.
2. The public connection page submits LinkedIn credentials or a verification PIN
   through a synchronous server action. A protected door records a generation and
   leased attempt before provider I/O. Credentials and PINs stay inside the
   request exchange and never enter attempt records or workflow events.
3. The composition module `apps/web/src/server/heyreach-connection.ts` compares
   the configured workspace with the trusted Company workspace from the claim.
   Status reads require the scoped key. Login mutations also require the
   connection gate.
4. Settlement checks the claim, generation, live invitation and Company workspace.
   A connected observation must match the expected profile exactly. Physical
   sender identity survives reconnects and provider account bindings. The CPL
   who created the connection retains account ownership.
5. A verified connection creates the first Role association when none exists.
   A Member can attach an existing same-Company account under the expected
   revision. Sender and title corrections are allowed before LinkedIn enrollment.
   After enrollment, prospective changes require manual LinkedIn pause and
   strict no-remote-liability proof. Existing work retains its original sender.
   Account ownership stays with the originating CPL.
6. An expired mutation lease becomes unknown. A missing provider account identity
   cannot authorize another Connect request. Readback reconciles known accounts.
   Revoked and expired capabilities cannot admit new operations.

The account reconciliation step revisits due accounts after fifteen minutes.
It uses a fenced generation and pins the workspace for each read. Observations
older than thirty minutes block attachment and context synchronization. Workspace
changes invalidate earlier leased readback. Private profile data stays inside
`observe-linkedin-accounts` and its result contains counts.

## Copy and review

A CPL writes a connection note and one recruiting message as plain text.
The editor supports the shared email variable registry. Referenced values and
expanded lengths are validated without truncation or invented replacements.
A sample candidate preview is labeled. A verified sender supplies sender values.

`private.save_linkedin_sequence` serializes writes under the Role campaign lock,
compares the expected version and revision, and records actor-scoped idempotency
receipts. Restore reads its immutable source from the same campaign and appends a
new version. History retains author, creation time and restore lineage.

`private.review_linkedin_sequence` attests the exact saved version and trusted
sender context. Editing retains the earlier review for comparison and makes the
new copy require review. A changed sender context also requires review. The
internal `private.sync_verified_linkedin_sequence_context` derives immutable
contexts from verified Role associations. Connection and review alone grant no
candidate delivery authority.

## Admission and contact ownership

1. A CPL activates LinkedIn for a Role under its reviewed version, sender context
   and expected revision. Activation writes durable admission intent.
2. Completed no-email enrichment requests membership admission through the same
   outbox path. The admission command rechecks an active Role and Company,
   current review, verified original sender, suppression, reply state and contact
   ownership. A verified usable personal email excludes LinkedIn admission.
3. One transaction pins the original version, review, sender account, physical
   sender, normalized recipient profile and rendered copy. Managed enrollments
   carry channel-specific references. Existing email and unmanaged LinkedIn
   references retain their supported shape.
4. The transaction creates distinct request, acceptance and message action rows,
   records queue age and emits an admitted-enrollment event containing identifiers.
   Existing connections and CSV artifacts create no contact fact.
5. The stage-request worker creates durable inactive invitation-stage intent.
   Its recovery cron revisits committed enrollments missing that intent, including
   those whose original event could not complete the database operation.

The original completed-enrichment timestamp and first admission time remain
frozen for queue ordering. Admission sweeps process at most one hundred
memberships within a bounded run. Least-recently observed candidates allow
previously held work to be reconsidered without starving unexamined candidates.

Actual-contact history is separate from current reservations. The email and
LinkedIn admission doors consult the shared Company contact policy. Confirmed
outreach for another Role at that Company excludes fresh contact after the first
Role closes. Sent invitation evidence counts when the note is absent too.
Historical ambiguous enrollments remain held. Exact normalized email and
LinkedIn identifiers also compare provider-scoped aliases of a Person. Confirmed
contact retains immutable identity keys, including the original admitted profile,
so later profile remapping cannot clear earlier contact. The comparison performs
no entity merge or name matching.

Fresh automated email dispatch and effect-credential admission recheck that same
contact policy against the exact canonical recipient scope. General and scoped
replay admissions repeat the check. A contradiction blocks further automated
contact while preserving uncertain ownership. Controls and conversation replies
retain their existing authority.

Reservations are keyed by Company and canonical person, email or LinkedIn
subject. Company-person and canonical identifier locks protect admission. A physical
sender and normalized recipient profile reservation also protects duplicate
recipient records independently of provider account bindings. Pre-contact
reservation release requires terminal managed work, no attempted or sent action,
no unknown action and no retained contact fact. Canonical email non-dispatch
settlement is distinct proof. Empty provider readback supplies no release proof.

## Inactive preparation

A stage belongs to an immutable Company, Role, reviewed version, sender context,
original account and stage kind. Its frozen sender, Role and Company inputs have
a fingerprint. Different literal-rendering cohorts cannot share a provider
campaign. Candidate first name remains the supported provider placeholder.

The preparation saga creates an empty list and a fixed-sender draft, then verifies
sequence, exclusion settings and calendar configuration. The invitation graph
has a native relationship check and finite provider acceptance branches.
The message stage has one recruiting message. Both blacklist protections are
included explicitly. The calendar requests 09:00–20:00 America/Toronto every day.

Each operation has a durable effect subject. A five-minute stage lease and the
generic provider-effect claim fence mutations. The worker rechecks authority
before each effect, performs provider calls outside the transaction and records
positive resource evidence. Retry uses the same immutable operation identity.
A lost empty-list response remains unknown because positive list identity
reconciliation is unavailable. It never authorizes blind creation of another list.

One private worker step contains copy, credentials and provider responses.
The run has a shared 180-second budget and per-call deadlines of twenty seconds.
A cron recovers at most two stage preparations. The function has zero automatic
retries, global concurrency one and a throttle of five runs per minute. Busy and
unknown outcomes remain durable recovery work.

A stage becomes prepared only after exact draft identity, empty membership,
fixed sender, graph and settings readback match. HeyReach's campaign read omits
the schedule, so an acknowledged Toronto schedule write stands in for readback
(`configuration_verified_schedule_unread`) by owner decision. A schedule that
is read back must match exactly. The adapter exposes inactive
configuration operations. Preparation creates no recipient enrollment or provider
activation. Saved stage state distinguishes unknown, blocked and failed work
from verified preparation.

## Members read model

The shared Members snapshot reads LinkedIn facts on its existing repeatable-read,
read-only handle. A savepoint isolates an unavailable LinkedIn read from
publication, enrichment and Email state. The protected reader takes the Member
identity, Role and exact bounded page identifiers. Page details and full-role
aggregates share one canonical projection.

`private.load_campaign_members_with_linkedin` adds a required managed-channel
flag to the base rows while the original reader keeps its wire contract.
The flag comes from canonical managed enrollments across all statuses. It
survives optional-facet failure, so completed or blocked LinkedIn work cannot
fall back to Email actions. Historical admission observations cannot assign a
current channel. Ordinary Email rows retain their existing surface.

`projectLinkedInMemberFacts` separates confirmed progress from independent holds.
A sent invitation or recruiting message requires its positive sent timestamp.
Acceptance requires an observed timestamp; queued follow-up also needs eligibility.
Original version and sender context remain visible after sender replacement.
Pending stop is distinct from confirmed stop. Reply detection alone proves no
channel or managed conversation, so the reader supplies no fabricated thread link.
`conversationId` and `repliedAt` come only from the earliest captured LinkedIn
reply on the enrollment, whether attributed or Member-linked. `replyActivity`
holds the latest reply time and count, and is null when there is no reply.
Missing action facts and contradictory terminal facts remain unavailable.

The existing Members refresh owner uses canonical full-role `pendingCount`.
An active Role can still observe acceptance while sending is paused. Inactive
Roles, permanent exclusions and final reply or stop holds do not keep a timer
alive. No per-candidate request or second refresh timer is introduced.

## Data

| Tables                                                                                                                         | Authority                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `linkedin_company_workspaces`                                                                                                  | Trusted Company-to-provider workspace binding.                                       |
| `linkedin_physical_senders`, `linkedin_sender_accounts`, `linkedin_role_senders`                                               | Stable physical identity, provider binding, health and prospective Role association. |
| `client_linkedin_invitations`, `client_linkedin_attempts`                                                                      | Hashed capabilities and fenced synchronous connection attempts.                      |
| `linkedin_sequence_versions`, `linkedin_sequence_states`                                                                       | Immutable copy and current revision pointers.                                        |
| `linkedin_sequence_sender_contexts`, `linkedin_sequence_reviews`                                                               | Immutable rendering identities and exact-version attestation.                        |
| `linkedin_role_activations`, `linkedin_admission_observations`                                                                 | Role admission authority and current per-membership result.                          |
| `sequence_enrollments`, `linkedin_enrollment_actions`                                                                          | Pinned recipient work, separate action facts and queue age.                          |
| `outreach_contact_history`, `outreach_contact_identity_keys`, `outreach_person_reservations`, `linkedin_sender_profile_owners` | Actual-contact evidence and current contact reservations.                            |
| `linkedin_campaign_stages`, `linkedin_campaign_stage_effects`                                                                  | Immutable provider cohorts and their bounded preparation operations.                 |

## Gates and authority

| Gate or rule                                | Scope                                                                                   |
| ------------------------------------------- | --------------------------------------------------------------------------------------- |
| `HEYREACH_API_KEY`, `HEYREACH_WORKSPACE_ID` | Server-only credential and trusted matching workspace.                                  |
| `HEYREACH_CONNECTION_ENABLED`               | Exact-`1` permission for login, PIN and reconnect mutations.                            |
| `HEYREACH_PREPARATION_ENABLED`              | Separate workflows-only exact-`1` permission for inactive resource preparation.         |
| `HEYREACH_CONTROLS_ENABLED`                 | Separate workflows-only exact-`1` permission for remote Pause, Stop and their readback. |
| `HEYREACH_MANUAL_REPLY_ENABLED`             | Web and workflows exact-`1` permission for manual LinkedIn replies from Triage.         |
| `HEYREACH_DELIVERY_ENABLED`                 | Separate workflows-only exact-`1` permission for positive import, Start and readback.   |
| Member identity and Role scope              | Required for authoring, review, invitation management and activation.                   |
| SQL admission and effect fences             | Rechecked after every asynchronous boundary.                                            |

Provider-free environments blank credentials, workspace and gates. Disabling
login mutations still permits scoped health readback. Disabling preparation
leaves durable stage work queued. Disabling controls leaves retained pause and
Stop intents unexecuted. The configured key is resolved only for its
trusted workspace and never follows a browser-supplied workspace selection.

## Web surface

Role Outreach composes private account setup, version history, review and
admission state in its LinkedIn tab. Per-membership admission observations retain
an exclusion reason or managed enrollment identity independently of enrichment.
The public route under `apps/web/src/app/connect/linkedin/` requires its token
capability and applies no-store, no-referrer and noindex protections. GET loads
status. Server actions admit each synchronous provider operation.

## Manual replies from Triage

A CPL's LinkedIn reply is persisted in `app.linkedin_triage_replies` before any
provider call and is sent by `send-linkedin-reply-v1` through
`createHeyReachReplySender` (`packages/integrations/src/heyreach/inbox.ts`), the
only HeyReach mutation the reply worker can reach. It posts
`inbox/SendMessage` into the existing provider conversation from the original
sender account frozen on the reply, never a replacement account. The worker
claims the reply, reruns admission while durably marking possible dispatch,
calls HeyReach once as the `heyreach_linkedin_reply` provider effect, then
records the outcome and makes the inbox poll due. An empty 2xx is only
`accepted`; the inbox echo confirms it. A definite 4xx settles `failed`, and a
5xx, 408, 425, timeout, network failure or malformed 2xx settles `unknown`. No
outcome is retried as a second send: a lapsed claim after the mark settles
`unknown`. `sweep-linkedin-replies-v1` runs the provider-free settlement every
five minutes and redelivers due queued replies only while the gate is on. The
dispatch mark requires a current `manual_reply` grant naming the Member, the
key's credential binding and spare message budget; a spent budget defers the
reply to the next budget day. See
[linkedin-delivery-authority.md](linkedin-delivery-authority.md).

## Positive delivery

Operator authority, per-sender capacity, fair scheduling and the import and
Start workers are described in
[linkedin-delivery-authority.md](linkedin-delivery-authority.md) and
[linkedin-delivery.md](linkedin-delivery.md).

## Background functions

The functions and event triggers are listed in
[background-functions.md](background-functions.md). Event contracts live in
`packages/contracts/src/outbox-events.ts`. Payloads carry identifiers and version
numbers. Workers reload copy, recipient and provider state within their private
steps. Polling and recovery preserve unknown outcomes until verified evidence
can settle them.
