# Outreach and sending

Outreach carries an approved candidate from the Ready pool to a delivered
provider sequence. The authority layers, provider execution, webhooks and
observation are in [sending-authority.md](sending-authority.md). Reply handling
after capture is in [triage.md](triage.md). LinkedIn account setup, copy,
admission and inactive provider preparation are in
[linkedin-outreach.md](linkedin-outreach.md).

## Flow

1. **Ready pool.** Candidacies with `current_pipeline_state = 'cpl_approved'`
   form a Role's Ready pool. The index `candidacies_ready_pool_idx` supports it.
   A candidacy of either `origin` is in it: an autonomous approval opens the
   candidacy and approves it in one step (see
   [autonomous-sourcing-review.md](autonomous-sourcing-review.md)), and the
   publish gate `private.sourcing_approval_origin_complete` accepts an approval
   whose source is not a `review_action`.
   A Member can switch an approved candidate to rejected while it is in the
   pool, which removes it; once it is published the switch is refused
   (`candidate_published`). Switching a rejected candidate to approved adds it.
   The web loads it with `loadReadyPoolAction` in
   `apps/web/src/features/outreach/publish-selection-actions.ts`, through
   `private.load_ready_pool_v2`. Each row carries the candidacy's stored `origin`,
   and the Publish dialog tags a candidacy of the `autonomous_sourcing` origin with
   the text "Autonomously sourced"; the default origin has no tag.
2. **Publish.** `publishCampaignMembersAction` in
   `apps/web/src/features/outreach/members-actions.ts` calls
   `packages/application/src/campaign-publication.ts`. It writes an immutable
   `campaign_publication_batches` row and `campaign_memberships` in status
   `pending_enrichment`. Exclusions are `suppressed`, `already_published` and
   `not_in_ready_pool`. It appends `provena/publication.enrich.requested.v1`.
3. **Contact enrichment.** `enrich-publication-v1` fans out `enrichment_work_items`.
   `enrich-campaign-member-v1` calls Crust contact enrich by LinkedIn URL through
   `packages/integrations/src/outreach/crust/index.ts`. A verified personal email
   becomes a `contact_methods` row and the member becomes `email_eligible`,
   `linkedin_only` or `blocked`. Recent contacts are reused before paying.
4. **Sending setup.** `setupRoleSendingAction` in
   `apps/web/src/features/outreach/sending-actions.ts` records a lookalike domain
   with a forwarding destination and mailboxes, plus
   `provena/role-sending.setup.requested.v1`. The forwarding input defaults to
   `companies.primary_domain` and can target another domain or a full HTTP(S)
   URL. Normalization preserves the URL's scheme, page path, query, fragment and
   non-default port; a domain with a path gains HTTPS. Missing or invalid targets
   and targets on the purchased hostname are refused. The worker loads the
   captured destination through `private.load_role_sending_intent_with_forwarding`.
   `provision-role-sending-v1` includes it in simulation and the paid done-for-you order.
   `addRoleSendingMailboxAction` queues `role-sending.mailbox.requested.v1`. Domain
   availability checks go from web to the workflows internal sending-orders route.
   `reuseCompanySendingDomainAction` in
   `apps/web/src/features/outreach/company-sending-actions.ts` selects a mapped
   domain from the Role's Company. It creates a separate Role setup and queues
   only mailbox orders, which provisioning sends as `extra_accounts` without
   changing forwarding.
   A Company can also connect an existing Google mailbox while provisioning
   continues. Connection and assignment are independent of purchased domains
   and do not launch a campaign.
5. **Warm-up and identity.** `reconcile-provider-v1` syncs provider accounts and
   warm-up analytics for provisioned accounts into `sending_inboxes`. Provisioned
   launch requires the warm-up floor and health threshold from
   `app.sending_warmup_policy`, plus a verified sender identity: the provider first and last name must equal the mailbox's.
6. **Sequence copy.** A Member edits a short sequence with bounded day offsets
   (`packages/domain/src/campaign-copy/sequence.ts`) through
   `saveCampaignSequenceAction`. An AI draft comes from
   `requestCampaignCopyDraftAction` and `draft-campaign-copy-v1`. Versions are
   immutable `campaign_versions` with history and restore.
7. **Client review.** `setCampaignClientReviewAction` in
   `apps/web/src/features/outreach/campaign-review-actions.ts` records a review of
   an exact version. Launch and Resume require it.
8. **Launch.** `launchCampaignAction` refuses unless `SENDING_RELEASE_ENABLED` is
   on for web (`campaign-runtime-availability.server.ts`). It also requires
   recorded sending approval from the active-Member-scoped
   `private.load_campaign_sending_state_v3` projection before persisting intent.
   The projection reports current, unrevoked general or scoped approval for a
   healthy connection. It does not replace credential-bound worker admission.
   Missing or unreadable approval disables Launch and direct submission fails
   closed. Sending progress distinguishes a launch request from provider facts.
   It checks the launch
   gates in `CampaignLaunchGate` (`packages/domain/src/outreach-setup.ts`) and
   refuses if any `email_eligible` member lacks a usable first name. The web
   shows the blocker count, and `private.launch_campaign` rechecks it before
   persisting `provena/provider-campaign.launch.requested.v1`.
9. **Inactive campaigns.** `launch-campaign-v1` serializes the pinned version
   (`packages/application/src/sending/serialize-campaign.ts`) and creates one
   inactive provider campaign per mailbox in `provider_campaigns`, with an
   all-events webhook that carries the bearer secret.
   `join-ready-sending-mailboxes-v1` joins mailboxes that become ready later.
10. **Day authorization.** Campaign-level commands (`create`, `update`,
    `configure_day`, `activate`, `pause`) are ordered rows in
    `provider_campaign_control_requests`, executed by `execute-provider-command-v1`.
    `renew-sending-days-v1` configures each mailbox's day using
    `mailbox_send_ledger`. Configuration can finish before the policy window.
    Outside the window, the candidate reader returns `waiting_window` before
    allocating a new activation control. Renewal revisits this normal waiting
    state without spending retries. Existing controls still pass through fenced
    reconciliation and settlement.
11. **Release.** `release-sends-v1` recovers unfinished batches, then calls
    `private.release_members`. One transaction freezes an immutable
    `send_release_batches` row and members, creates `pending` enrollments, debits
    the day ledger, records address ownership and writes `contact_safety_checks`.
    It reads every candidate's outreach policy in one
    `private.outreach_conflict_reasons` call before deciding each candidate.
    Only then does `packages/application/src/sending/ordered-leads-add.ts` call
    the provider `leads.bulkAdd`, once, under fences. Each lead carries the custom
    variable `provena_enrollment_id`.
12. **Observation.** Webhooks and polling converge on `sending_observations`. See
    [sending-authority.md](sending-authority.md).
13. **Reply handoff.** A matched reply stops the person's work at that Company and
    writes a `reply_classification_handoffs` row, which `accept-reply-v1` accepts
    into Triage. The cascade helper is in
    `supabase/migrations/20260917000000_extract_reply_stop_cascade.sql`. Managed
    LinkedIn local cessation and atomic negative intents are described in
    [linkedin-controls.md](linkedin-controls.md).
14. **Stop or withdraw.** A Member can stop or resume a member
    (`member-sending-control-actions.ts`), pause or resume the campaign
    (`campaign-review-actions.ts`), resume halted mailbox sends
    (`resume-mailbox-sends-actions.ts`), or add a Company suppression
    (`apps/web/src/features/companies/suppression-actions.ts`). Each writes durable
    intent. `stop-enrollment-v1` and `execute-provider-command-v1` perform the
    provider stop or pause. A lead stop sets interest status to a negative value
    and resume clears it (`packages/integrations/src/outreach/instantly/leads.ts`).

## Tables

| Area                  | Tables                                                                                                                                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mailboxes and domains | `company_sending_domains`, `sending_domains`, `sending_inboxes`, `client_mailbox_assignments`, `client_mailbox_invitations`, `client_mailbox_oauth_sessions`, `sending_warmup_policy`, `sending_policy`                                      |
| Campaign and copy     | `campaigns`, `campaign_versions`, `campaign_steps`, `campaign_copy_drafts`, `campaign_publication_batches`, `campaign_memberships`, `campaign_batch_dismissals`, `campaign_bounce_acknowledgements`                                          |
| LinkedIn connection   | `linkedin_company_workspaces`, `linkedin_physical_senders`, `linkedin_sender_accounts`, `linkedin_role_senders`, `client_linkedin_invitations`, `client_linkedin_attempts`                                                                   |
| LinkedIn copy         | `linkedin_sequence_versions`, `linkedin_sequence_states`, `linkedin_sequence_sender_contexts`, `linkedin_sequence_reviews`                                                                                                                   |
| Contacts              | `contact_methods`, `contact_bounce_applications`, `contact_safety_subjects`, `contact_safety_checks`                                                                                                                                         |
| Enrichment            | `enrichment_policy`, `enrichment_work_items`, `enrichment_attempts`, `enrichment_call_gate`                                                                                                                                                  |
| Provider campaigns    | `provider_campaigns`, `provider_campaign_transitions`, `provider_campaign_serializations`, `provider_campaign_control_requests`, `provider_campaign_control_settlement_receipts`                                                             |
| Release               | `mailbox_send_ledger`, `send_release_batches`, `send_release_batch_members`, `send_execution_reservations`, `sending_address_ownership`, `sending_address_current_owners`, `send_release_not_dispatched_settlements`                         |
| Enrollments           | `sequence_enrollments`, `sequence_send_plans`, `sequence_step_executions`, `enrollment_control_transitions`, `enrollment_holds`, `reply_ownership_hold_obligations`                                                                          |
| Suppression           | `company_suppressions`, `company_suppression_identifiers`, `suppression_events`, `triggered_suppression_applications`                                                                                                                        |
| Observation           | `webhook_inbox`, `webhook_dedupe_keys`, `sending_observations`, `enrollment_conversations`, `reply_classification_handoffs`, `reply_handoff_dispatches`, `sending_outbound_evidence_acknowledgements`, `messages`, `message_delivery_events` |
| History correction    | `sending_history_corrections`, immutable operator receipts for duplicate observations and their ledger debits                                                                                                                                |
| Provider effects      | `idempotency_records`, `provider_object_mappings`, `provider_connections`                                                                                                                                                                    |
| Release authority     | `sending_release_capability_evidence`, `sending_release_authorizations`, `sending_release_authorization_revocations`, `sending_release_effect_admissions`                                                                                    |
| Scoped acceptance     | `scoped_sending_*` tables, `sending_mailbox_identity_alignments`                                                                                                                                                                             |
| Local acceptance      | `local_outreach_acceptance_*`, operator-only and local                                                                                                                                                                                       |

## Client mailbox connection

1. An active Member creates an invitation for one Company and expected email
   through `private.command_client_mailbox`. A destination Role is optional.
   It expires after seven days.
   Independent connect and admin capabilities use random 256-bit tokens; only
   their SHA-256 hashes are stored. The admin capability exposes setup help,
   never a Google authorization URL or permission to connect.
2. The public connect action admits durable work before any provider call.
   `connect-client-mailboxes-v1` claims, calls and settles private OAuth state.
   Only an exact email match imports a Company-owned mailbox. A Role invitation
   also creates its assignment; a Company invitation leaves the inbox unassigned.
   Revocation, expiry and active Company and Role scope are checked at settlement.
3. The worker observes newly imported accounts before they become usable.
   Ordinary client review, Launch, sending approval and suppression still apply.
4. A Member attaches an available inbox to a Role through the `attach` command.
   Under the mailbox lock, it requires a connected, unassigned inbox and the
   expected revision. A competing assignment returns `mailbox_in_use` or
   `state_conflict`. Attachment creates no new OAuth session and does not launch.
   Reassignment within the Company uses a separate `assign` command without
   another OAuth flow. It requires an explicit `finish` or `stop` choice for old
   follow-ups. Finish preserves them; stop records enrollment Stop intent. The
   current assignment permits new outreach only for the new Role. Existing
   enrollments, provider campaigns and historical reply ownership stay intact.
5. Disconnect refuses pending, active, paused or stopping enrollments and
   unresolved reply sends. It ends the current assignment and sets
   `disconnecting` before durable provider deletion. Reconnect is blocked until
   deletion settles. Retryable deletion uncertainty keeps the fence and retries
   the same account; a definitive failure raises an operator task.
6. Interrupted or ambiguous OAuth consumption is not replayed. Wrong-address,
   revoked, expired or ownership-conflicting success retains scoped remediation
   evidence and raises an operator task. A Member records whether the provider
   account was removed or was preexisting and retained before retrying consent.
   The attempt must be terminal and any issued Google URL must have expired
   before that receipt is accepted, preventing late consent after cleanup.
   This receipt makes no provider call; the system never blindly deletes a
   possibly preexisting account in the shared workspace.

The application contract is `packages/application/src/client-mailbox.ts`.
The lifecycle doors are in
`supabase/migrations/20261117030944_add_client_mailbox_connection_lifecycle.sql`.

## Sending policy

`app.sending_policy` is a singleton row. Mailbox origin adds a separate ceiling
for client-connected accounts. Migration
`supabase/migrations/20260908010000_sending_policy_and_ledger.sql` creates it and
`supabase/migrations/20260923200000_extend_sending_window.sql` changes the window.

| Field               | Meaning                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------- |
| Time zone, weekdays | America/Chicago every day; 08:00–19:00 is 09:00–20:00 Toronto.                           |
| Window              | Start and end minutes of the sending day.                                                |
| Inbox daily cap     | 150 per provisioned mailbox; client-connected mailboxes have a 75 ceiling.               |
| Ramp                | Starts at the full provider capacity, including after confirmed inactivity.              |
| Release interval    | Minimum minutes between releases.                                                        |
| Halt thresholds     | Bounce and complaint rates that halt a mailbox.                                          |
| Mailboxes per Role  | `maximumRoleInboxes` in `packages/application/src/outreach-sending.ts`, enforced in SQL. |

The CPL controls outreach volume through candidate publication and campaign
launch. Provena has no separate 30-email business limit. Its ledger still reserves
capacity for initial emails and follow-ups in one mailbox/day ledger, across
campaigns and Role assignments. Reply and introduction claims reserve against
that same capacity before provider dispatch. Uncertain reply outcomes retain
capacity on every possible later day until delivery or non-delivery is resolved.
Confirmed replies count on their sent day in the pinned policy time zone. The
client-connected ceiling is 75, and the provisioned ceiling is 150. A lower policy or observed provider cap tightens it;
unknown provider capacity gives a connected mailbox zero allowance. Connected
ledger constraints reject an allowance or policy snapshot above 75, including
capacity amendments. Smaller explicit test grants retain their own budgets.
Existing authorized days retain their original allowance; newly planned days use
the current policy. Campaign new-lead ceilings grow with the authorized daily
allowance. Smaller days retain their previous wire ceiling so stored request
identities remain stable; the total daily limit still bounds all sends.

A release operator can amend a paused campaign's current 30-email day to the
150-email policy through `private.amend_current_sending_day_capacity`. It requires
an active Member, a matching campaign version, confirmed provider pauses, observed
mailbox capacity and no unresolved provider work. It preserves counters,
reservations and prior authorization evidence, and records an idempotent audit
receipt. Normal Resume creates a new generation whose provider limit must be
confirmed before release. Scoped test grants and client-connected inboxes cannot
use this amendment.

Mailbox synchronization uses persisted origin to configure 75 daily emails for
client-connected accounts and 150 for provisioned accounts. It disables the
extra provider ramp through durable effect claims. Client sync neither enables
warm-up nor changes names or signatures, and skips warm-up analytics. A missing
client account becomes unavailable instead of retaining its last ready state.
A lower observed provider limit constrains allowance until readback observes the
change. Client observations require explicit `slowRampEnabled = false`; an
unknown value blocks readiness and requests correction even when the cap is 75.
Observe-only sync never configures accounts.

The client readiness projection in `packages/domain/src/outreach-setup.ts`
bypasses the warm-up clock and score only. It still requires healthy account
observation, confirmed disabled slow ramp, a valid provider cap, verified
identity, a connected lifecycle state and no halt or retirement. Health evidence
must be at most 30 minutes old and no more than one minute in the future.
Launch, late mailbox joining, release and positive controls enforce these
checks through `private.sending_inbox_is_usable`; current assignment is required
for new outreach. Readiness does not grant campaign activation authority.

Day allowance logic is `deriveSendingDayAllowance` and `deriveSendingRampCeiling`
in `packages/domain/src/sending/day-policy.ts`, with `calendar.ts`. Provider
evidence can only tighten limits. A missing historical day fails closed and is
never treated as a measured zero.

Mailbox setup disables Instantly's slow ramp; Provena owns the ramp above.
`packages/application/src/sync-sending-infrastructure.ts` also aligns configured
mailboxes whose provider observation reports slow ramp enabled, through the
durable `instantly_mailbox_disable_slow_ramp` effect keyed by inbox.
The effect patches only that setting. An ambiguous outcome is confirmed only
by readback showing `false`. Stored observations come from provider reads,
not the patch response. Observe-only sync performs no configuration.

## Runtime gates

Enablement switches accept the exact string `1`. Readiness routes report the
sending execution gates they enforce.

| Gate                                                                              | Where             | Effect when blank                                                                                                                                                                           |
| --------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HEYREACH_CONNECTION_ENABLED` with `HEYREACH_API_KEY` and `HEYREACH_WORKSPACE_ID` | web and workflows | Account login mutations are unavailable. Scoped status readback can continue with the key and matching workspace.                                                                           |
| `INSTANTLY_PROVIDER_EXECUTION_ENABLED` with `INSTANTLY_API_KEY`                   | workflows         | No provider adapter is composed in `apps/workflows/src/lib/sending-infrastructure.ts`. Every outbound provider path is closed.                                                              |
| `SENDING_RELEASE_ENABLED`                                                         | web and workflows | Web refuses Launch, Resume and mailbox resume. Pause stays available. Workflows compose no release campaign and no effect admission.                                                        |
| `SND06_INACTIVE_CAMPAIGN_ENABLED`                                                 | workflows         | `createSendingCampaign` returns null, so no inactive campaign is created.                                                                                                                   |
| `SENDING_AUTHORITY_POLICY`, `SENDING_SCOPED_GRANT_ID`                             | workflows         | Blank or `general_v1` with no grant selects the general policy. `scoped_acceptance_v1` needs one UUID. Other mixes throw at config load (`packages/config/src/internal/scoped-sending.ts`). |
| `CONTACT_ENRICHMENT_ENABLED` with `CRUSTDATA_API_KEY`                             | workflows         | The key alone permits account discovery only.                                                                                                                                               |
| `INSTANTLY_WEBHOOK_SECRET`                                                        | workflows         | The webhook route returns 503.                                                                                                                                                              |
| `TRIAGE_REPLY_SEND_ENABLED`                                                       | web and workflows | Triage reply send also needs the provider gate.                                                                                                                                             |

Browser suites blank every provider credential and gate
(`apps/web/playwright.shared.ts`). Only `apps/web/playwright.sending-release.config.ts`
reopens `SENDING_RELEASE_ENABLED`.

## Suppression

- Pure matching rules are in `packages/domain/src/company-suppression.ts`. Emails
  match case-insensitively with the plus tag stripped and no dot folding. LinkedIn
  URLs are normalized.
- Member path: `private.apply_company_suppression`. Worker path:
  `private.apply_triggered_company_suppression`, which accepts reason `complaint`
  only. A bounce invalidates the contact and does not suppress. There is no
  unsubscribe signal.
- Role intake accepts an optional UTF-8 CSV with `name,email,linkedin` headers.
  `Name,Email Address,LinkedIn URL` headers are also accepted, in any order.
  Every row needs a name and an email or LinkedIn profile URL.
  `packages/application/src/role-intake-suppression.ts` parses quoted fields and
  bounds imports to 1,000 people and 500,000 bytes. Invalid files fail before any
  Role or suppression write.
- `private.create_role_draft_with_company_and_suppressions` creates the Draft
  through the Company policy door and applies each entry through
  `private.apply_company_suppression` with reason `client_dnc`. The Company opt-in,
  Role and all entries commit together; a refused entry rolls them back.
  Imported entries use the existing duplicate, normalization and cascade rules
  across every Role belonging to the Company.
- The Role creation receipt binds a hash of the normalized import. Preflight
  checks that hash and the initial Company opt-in before resolving a job
  description URL. A changed retry returns `idempotency_conflict`; an unchanged
  retry returns the existing Role without repeating suppression effects.
- Cascade: `private.cascade_company_suppression` runs at Company scope. It writes
  immutable `enrollment_control_transitions` that survive a campaign pause or
  generation bump, writes `enrollment_holds` and queues provider lead stops.
  Managed LinkedIn targets append separate original control intents atomically;
  incomplete scope aborts the parent suppression. See
  [linkedin-controls.md](linkedin-controls.md).
- Checks run at surface time (publish excludes `suppressed`) and at send time.
  `release_members` calls `find_person_suppression` per member and records a
  `contact_safety_checks` row. A suppression that overtakes an in-flight batch is
  retained as a lead stop.
- A `lead_not_interested` webhook is treated as the echo of Provena's own stop
  (`stop_echo` in the observation router).

## Enrichment ledger

- `app.enrichment_policy` holds reuse freshness, attempt budget and lease, global
  and per-person call spacing, and the recovery limit.
- `enrichment_attempts.provider_credits_used` records credits. Account credits and
  rate limits are probed by `crust/account.ts`. Batch halt codes include
  `provider_credits_exhausted`, `provider_not_entitled`,
  `provider_discovery_billed` and `provider_authentication_failed`.
- Recovery: `reconcile-provider-v1` runs `recoverEnrichmentDeliveries` and
  `probeEnrichmentConnection`. The UI retry is `retryEnrichmentBatchAction`.
- Only personal emails that pass suppression normalization are kept
  (`packages/integrations/src/outreach/crust/response.ts`). Business emails are
  counted and discarded. Control transitions reference contacts by id.

## Functions

The functions of this subsystem are in the sending section of the inventory in
[background-functions.md](background-functions.md). Concurrency keys: Role for provisioning,
drafting and provider commands, record for launch and stop, work item for
enrichment. Release, renewal, reconciliation and redaction run with
environment-wide concurrency 1. `connect-client-mailboxes-v1` also runs with
concurrency 1 and no Inngest retries. Its minute cron advances at most ten durable
attempts per invocation, then observes unobserved client connections in a
separate step.
OAuth URLs, session secrets and addresses remain inside the steps; results are
counts and identifiers. Provider execution requires the Instantly key and gate
and is unavailable under scoped acceptance configuration.

## Web surface

- The page `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/outreach/page.tsx`
  loads sending, sequence, campaign state, mailbox health and members data and
  renders `apps/web/src/features/roles/components/outreach-screen.tsx`.
- LinkedIn Outreach has its own account, authoring and admission read models.
  See [linkedin-outreach.md](linkedin-outreach.md).
- Role Outreach uses one Add mailbox dialog for a new Google connection, an
  already connected unassigned Company inbox, or an additional provisioned inbox.
  The available picker excludes inboxes with an active Role assignment; SQL
  rechecks eligibility during attachment. The dialog is in
  `apps/web/src/features/outreach/components/client-mailbox-dialogs.tsx`.
- The Company Sending infrastructure panel has Connect email and a compact
  Company mailbox inventory. Company invitations have no destination Role.
  Explicit transfer chooses a Role and finish-or-stop policy; invitation
  revocation, remediation and disconnect share the inventory.
  `apps/web/src/features/companies/components/company-operations-panel.tsx`
  composes it with the domain register.
- Public routes under
  `apps/web/src/app/connect/email/` require their respective token capabilities,
  not a Provena login. GET is read-only; the connect POST writes durable intent.
  They use no-store, no-referrer and noindex protections.
- HeyReach CSV creation, regeneration and download entrypoints are removed.
  Protected export functions have no runtime grants, and the export Storage
  policies are removed. Historical export rows, file artifacts and the private
  bucket remain retained.
- `private.load_campaign_members` retains its publication and enrichment wire
  contract without consulting export artifacts. Its legacy export fields remain
  empty. The current base reader adds canonical managed LinkedIn identity through
  `private.load_campaign_members_with_linkedin`.
- LinkedIn facts join the same repeatable-read Members snapshot through an
  isolated optional read. Page details, independent holds and full-role refresh
  counts are described in [linkedin-outreach.md](linkedin-outreach.md).
- Components are in `apps/web/src/features/outreach/components/`. Settings sending
  health and enrichment are in `apps/web/src/features/settings/`.
- `private.load_member_sending_facets_with_summary` returns campaign-wide
  membership identifiers and sending status refinements separately from the
  page's personal details. The repository computes bucket totals in the same
  repeatable-read snapshot, so changing pages does not change sending totals.
- Sending member facets expose whether an ambiguity hold still has unresolved
  replies. The web distinguishes pending ownership review from reviewed work
  awaiting Resume. Missing review state is treated as pending. It offers Resume
  for a sole reviewed ownership hold or its exact pair with a reply-on-other-Role
  hold. Other holds and ordinary control gates still block Resume.
  The projection is `apps/web/src/features/outreach/sending-member-view.ts`.
- The Members card shows Attention while any member is failed, blocked or
  bounced. `projectCampaignMembersAttention` in
  `packages/domain/src/campaign-bounce-attention.ts` decides the tag and its
  acknowledgement control. Bounces are the only reason a Member can acknowledge.
- A trigger advances `campaign_memberships.bounce_generation` each time a
  membership enters the `email_bounced` blocked state. A bounce is one
  membership and generation, so a member who bounces again is a new bounce.
- `private.load_campaign_bounce_acknowledgements` reads the bounces in the same
  snapshot and returns a token naming the unacknowledged ones.
  `private.acknowledge_campaign_bounces` writes `campaign_bounce_acknowledgements`
  for the whole Role only when the token still names exactly the current
  unacknowledged set, and audits the write. It never changes a membership.

## Invariants

- Durable intent precedes every provider call. Provider calls never run inside a
  transaction. Events carry ids only.
- One immutable batch per mailbox, run and slot. A replay returns the same batch.
  The day debit commits with the batch. Recovery runs before new admission.
- One normalized address per mailbox and enrollment identity. In-request
  duplicates become `address_conflict`.
- Send-time eligibility requires: not suppressed, `email_eligible`, a usable first
  name, and a personal, verified, non-invalidated contact.
- `private.populate_person_name_parts` fills missing `people` name parts on name
  writes. Existing parts are preserved and must agree with a full name before its
  missing part is filled. Full-only names use the first word and remainder;
  mononyms have no surname. `packages/domain/src/candidate-names.ts` mirrors the rule for sourcing.
- A Company domain can serve multiple Roles. Each provisioned inbox belongs to
  exactly one Role setup, and its address stays claimed after retirement. A company-domain
  lock serializes address claims. Reuse checks Company scope and the Role revision.
- `company_sending_domains.forwarding_domain` freezes the ordered destination
  across Role reuse, retries and company website edits. Legacy null values do
  not initiate a new domain purchase. Reconciliation confirms an ambiguous order
  only when the normalized destinations match. For comparison, a bare hostname
  equals its HTTPS homepage; the saved and transmitted values stay unchanged.
  Explicit scheme, path (including case), query, fragment and non-default port differences
  remain mismatches. A mismatch remains unresolved and raises an operator task
  without buying again.
  This check is in `packages/application/src/provision-role-sending.ts`.
- For provisioned inboxes, warm-up, readiness, capacity and retirement belong to
  each Role's own inboxes.
  Retiring one setup leaves the company domain and other Role setups intact.
- Archiving a Role releases its mailboxes. `private.archive_role` sets
  `sending_inboxes.released_at` on every live mailbox of the Role's live setup in
  the transaction that archives the Role, and leaves retired mailboxes alone.
  `private.add_role_sending_mailbox` share-locks the Role, so an add and an
  archive of one Role run one after the other and no live mailbox is left
  unreleased on an archived Role. The archive makes no provider call. The worker loaders
  `private.load_role_sending_intent_with_forwarding` and `private.load_role_sending_mailbox_intent`
  report whether the Role is archived and whether each mailbox is released, and
  `provisionRoleSending` and `provisionRoleSendingMailbox` in
  `packages/application/src/provision-role-sending.ts` return `blocked` with
  `role_archived` before any provider call, so an order queued before the
  archive is not bought afterwards.
- An archived Role's stop is confirmed only by Instantly readback.
  `private.record_provider_campaign_recovery` stores the desired generation in
  force in `provider_campaigns.last_status_read_generation` when it records a
  mapped campaign status. It sets `provider_campaigns.status_readback_generation`
  to that generation only when the previous mapped read was already recorded at
  it. Recovery runs one pass at a time, so that read was fetched after the
  generation existed. An unknown status clears both. Failed and missing reads
  leave them unchanged. `provider_campaigns.last_status_read_at` is when the
  newest mapped read happened: the worker's time, capped at the database clock
  so a worker clock running ahead cannot stretch how long the read counts.
  Unknown, failed and missing reads never move it, although failed reads do
  move `last_reconciled_at`.
  `private.load_campaign_sending_state_v3` reads those columns before its
  projection. It reports `lastStatusReadAt`, and reports `statusReadback` when
  the readback generation equals the desired generation and the newest mapped
  read is at most an hour old at the read's `observedAt`, its transaction
  timestamp. A confirmed stop lapses back to waiting once
  Instantly goes unread for an hour, and the next mapped read restores it.
  Recovery reads at most 50 campaigns, oldest attempt first, every 5 minutes,
  so at most 600 an hour. A pass reads fewer when slow Instantly reads or the
  deadline it shares with the run's earlier control steps cut it short. It
  never retires a campaign from that scan, archived ones included. Once a
  re-read takes longer than an hour, an archived Role's confirmed stop
  alternates with waiting.
  `observedProviderCampaignStop` in
  `apps/web/src/features/outreach/campaign-sending-state-view-model.ts` confirms a
  mailbox only when Instantly reads it Paused or Completed and `statusReadback`
  is true. The provider must also have confirmed the desired generation, or the
  newest intent must be an unconfirmed pause, stop or halt. A provider campaign
  that is Active, draft, missing, unknown or ambiguous keeps the archived Role
  waiting for confirmation. An archived Role's mailbox list shows
  `lastStatusReadAt` rather than `lastReconciledAt`. Its Outreach page refreshes
  every 20 seconds while it waits. Once the stop is confirmed, it re-checks
  just after the oldest readback turns an hour old, timed from `observedAt` so
  the browser's clock plays no part, and also every 5 minutes and whenever the
  tab becomes visible. A lapse re-check that an open dialog or unsaved change
  blocks retries every 20 seconds, and one the read reports as already due
  waits that long. Only a refresh the Member asks for announces itself.
- A released mailbox stays on the Company sending register, because its row
  survives the archive. It exists with the provider, and costs money there,
  only if its order was placed before the archive.
  `private.load_company_sending_infrastructure`
  returns each live mailbox's `inbox_released_at` as its last column.
  `apps/web/src/features/companies/components/company-sending-register.tsx`
  shows a released mailbox as Released from its Role instead of by warm-up
  status. A domain whose mailboxes are all released reads as Released, and any
  other domain takes its state from the mailboxes its Role still holds.
- Sender identity is frozen once a mailbox has sent.
- A reply or stop survives a later Resume. A Resume after a safety pause owns its
  own pause effect.

## Known gaps

- Managed LinkedIn provider work ends at inactive preparation. See
  [linkedin-outreach.md](linkedin-outreach.md).
- Provider campaign recovery reads at most 600 campaigns an hour and keeps
  every archived campaign in its scan, so the age of each Instantly read grows
  with history.
  Nothing alerts when it passes the hour that archived stop confirmation
  allows.
