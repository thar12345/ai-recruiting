# Sending — architecture

| Field                    | Value                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Accepted baseline — revision 4.1; owner approved 2026-09-06; provider proof required`                                                                               |
| Review                   | `docs/plans/outreach/arch-review-sending.md` (17 mismatches, 5 HIGH, MED/LOW) applied; `docs/plans/outreach/arch-alignment.md` binding on order, ownership and seams |
| Owner                    | Tharsihan (Engineer B)                                                                                                                                               |
| Target                   | V1 — PRD §3.4 "Publishing & sending", as rewritten in [`requirements.md`](./requirements.md) (revision 4)                                                            |
| Companion documents      | [`requirements.md`](./requirements.md) (rev 4), [`screens.md`](./screens.md) (final 3.2), `docs/plans/outreach/instantly-spike-findings.md`                          |
| Decisions baked in       | `docs/plans/outreach/decisions.md` D1–D8, P1–P12, E1–E15, S0–S12, M1–M7; `arch-alignment.md` ownership, shared-contract and build-order sections                     |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                                                                                                           |
| Last verified            | `2026-09-06`                                                                                                                                                         |

**Delivery-planning update — 2026-09-06.** The owner approved the reviewed architecture baseline and requested implementation plans and Linear tickets. Planning now uses merged HEAD `917a6a458f573ace43e35ff43d5eb74c598b0e62` (main `9bd06cefa8b7f7d51907e24c0560e63782d31cc5`). The historical evidence base above is retained; current-code deltas and checks are recorded in [the delivery plan](./plan.md). Alignment revision 3.2 preserves all thirteen logical migrations and moves the planned suites to 37–50 because main now owns suite 36. Provider proof, hosted activation and first-send authority remain separate gates.

This document turns the requirements into an architecture: the systems the
slice is made of, what each owns, the exact contract obligations each carries,
and where the seams fall. It is **not** the delivery plan; the phased plan and
tickets are a separate step governed by [`docs/plans/README.md`](../README.md).

Every current-state claim was re-verified against migrations, code or tests at
the base above. Every provider claim is labelled **observed** (the 2026-09-06
spike), **inferred** (a consequence the spike did not directly see) or
**documented** (nobody has seen it). §11 records engineering corrections and the policy-versus-proof boundary.

**Revision 4.1 disposition (2026-09-06).** The product owner explicitly approved
S2's amendment: Provena chooses each mailbox/day allowance from its cap/ramp
policy; the one-mailbox Instantly campaign's **Daily Limit** enforces total first
emails plus follow-ups. The mailbox/account `daily_limit` remains untouched.
[The decision register](../outreach/decisions.md) owns that policy. Approval selects
the mechanism direction; subsequent owner acceptance establishes the planning
baseline recorded above. No product code or hosted state changed. Pilot and
real-send authorization remain separate.
The concrete day-control protocol (§3.2) still needs provider proof; until its
required capabilities/readbacks are established, remain inactive/paused and deny
release. Complaint, exact-history and Triage gates in §9 remain unchanged.

---

## 1. The verified starting position

### 1.1 Existing foundations and planned extensions

| Asset                                                                                                                                                                                                                                                                                                                                      | Evidence                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.sequence_enrollments`, `sequence_step_executions`, `conversations`, `messages`, `message_delivery_events`, `replies`                                                                                                                                                                                                                  | baseline `20260830020852:2032`, `:2075`, `:2130`, `:2162`, `:2288`, `:2313` — default-deny, no function writes them                                 |
| `app.webhook_inbox`, `webhook_dedupe_keys`, `contact_safety_checks`, `provider_object_mappings`, `integration_sync_cursors`                                                                                                                                                                                                                | baseline `:2821`, `:2790`, `:1788`, `:2706`, `:2738`                                                                                                |
| `campaigns_id_role_key`, `campaigns_id_company_key`, `campaigns_id_role_company_key`; `sending_inboxes_id_company_key`                                                                                                                                                                                                                     | baseline `:3062-3066`, `:1884` — the composite keys the new FKs reference                                                                           |
| `app.sending_policy` (96 h, 70, cap **15**) and `private.current_sending_policy()`                                                                                                                                                                                                                                                         | `20260902004107_role_owned_sending.sql:62-84`, `:252`                                                                                               |
| The provider-effect store: `claim_provider_effect` → `claimed\|in_flight\|expired_claim\|completed\|failed_permanently\|fingerprint_conflict`, `complete_`, `fail_`, `mark_…_ambiguous`, `release_`; `deriveProviderEffectIdentity` (one effect name + **one UUID subject**)                                                               | `20260903022653_provider_effect_store.sql:28-260`; `packages/domain/src/provider-effect.ts:310-335`; `packages/application/src/provider-effects.ts` |
| `private.launch_campaign` (as Publish's migration 3 leaves it), `pause_campaign`, `resume_campaign`, `set_campaign_client_review`                                                                                                                                                                                                          | `20260904100000_campaign_sequence_persistence.sql:331`, `20260904120000_campaign_client_review.sql`; `arch-alignment.md` §1 row 3                   |
| `private.raise_operator_task(p_type, p_dedupe_key, p_subject_type, p_subject_id, p_reason_code)` with its closed subject-type and type lists                                                                                                                                                                                               | `20260903000639_generalize_outbox_dispatch.sql:227-262`                                                                                             |
| The generic outbox lane and the registry with `provena/webhook.process.requested.v1` registered, unconsumed                                                                                                                                                                                                                                | `packages/contracts/src/outbox-events.ts:171-290`; `apps/workflows/src/inngest/outbox-dispatcher.ts`                                                |
| The Instantly adapter (SDK client, `withProviderCall`, `parseResponse`, telemetry allow-list, `UnknownEnumTally`)                                                                                                                                                                                                                          | `packages/integrations/src/outreach/instantly/{client,schemas,mapping,telemetry}.ts`                                                                |
| `provision-role-sending-v1` (consumer template; effect subject = **the outbox event id**) and `reconcile-provider-v1` (`*/15`, the only writer of the Instantly row's `status`)                                                                                                                                                            | `apps/workflows/src/inngest/provision-role-sending.ts`, `reconcile-provider.ts`                                                                     |
| The internal route template (raw body once, bounded, constant-time bearer, `no-store`, 503 → 401 → 413 → 400)                                                                                                                                                                                                                              | `apps/workflows/src/app/api/internal/sending-orders/route.ts`, `lib/bearer-token.ts`                                                                |
| `acceptWebhookDelivery` / `processWebhookDelivery`, `WebhookInboxPort` (scan-shaped `claim(batchSize, leaseSeconds)`), `WebhookEventRouterPort`, `decideWebhookProcessing`, `planWebhookFailure` (8 attempts)                                                                                                                              | `packages/application/src/webhook-inbox.ts`, `packages/domain/src/webhook-inbox.ts`                                                                 |
| `private.apply_company_suppression` (as Publish's migrations 1 then 2 leave it: suppressed reason plus normalized all-Person resolution) and its cascade                                                                                                                                                                                   | `20260831213321_activate_company_suppression.sql:22-300`; `arch-alignment.md` §1 row 1                                                              |
| Publish's SQL normal form `private.normalize_linkedin_url` / `private.normalize_email`, `private.find_person_suppression`, the `extensions.digest` sha256 hash convention for `checked_identifier_hashes_json`, and the `blocked_reason` parsers; Enrichment's `invalidateContactMethodForBounce` use case over `ContactInvalidationStore` | `arch-alignment.md` §2 (owned there; consumed here)                                                                                                 |
| The document model, sanitiser (`link_contains_variable` refuses a variable inside `href` at save), `composeSenderClosing`                                                                                                                                                                                                                  | `packages/domain/src/campaign-copy/*`, `packages/integrations/src/campaign-copy/ingress.ts`, `packages/domain/src/sender-closing.ts`                |
| The Launch card, Sending setup card, loaders, view models and Server Actions                                                                                                                                                                                                                                                               | `apps/web/src/features/outreach/`                                                                                                                   |
| Config: `packages/config/src/internal/runtime-env.ts` (zod schema), `packages/config/src/workflows.ts` (`INSTANTLY_API_KEY`, `WORKER_DATABASE_URL`), `.env.example:35`                                                                                                                                                                     | the only key readers                                                                                                                                |

### 1.2 What is genuinely absent

- No function writes `sequence_enrollments`, `sequence_step_executions`,
  `conversations`, `messages` (outbound), `message_delivery_events`, `replies`
  or `webhook_inbox`. Only the Playwright fixture inserts `conversations` /
  `messages` rows.
- No campaign, lead, send, stop, webhook or email call exists in the adapter.
- No inbound HTTP route in either app accepts a provider callback; no
  `INSTANTLY_WEBHOOK_SECRET`.
- `launch_campaign`, `pause_campaign`, `resume_campaign` write no outbox row.
- No send ledger, ramp, window, threshold or release worker;
  `inbox_daily_send_cap` is read only by the launch card's `effective_daily_cap`.
  **Two cap-shaped columns exist** — `sending_policy.inbox_daily_send_cap` (15)
  and `sending_inboxes.daily_cap` (provider-reported, display-only) — and
  nothing states which one a sender reads.
- `OutreachSendPort` and `ReplySyncPort` have no adapter; `sequence_enrollments`
  has no `sending_inbox_id` and no `company_id`.

### 1.3 Corrections and refinements to the requirements' current-state claims

1. **`OutreachSendPort.send` is not what Sending implements.** It delivers one
   message to one person; Instantly's model is a campaign that sends its leads'
   steps itself. The port stays declared, unimplemented, for Triage
   (`arch-alignment.md` port ownership; to be noted in
   `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` as reserved). Sending adds
   `SendingCampaignPort` (§3.4). `ReplySyncPort.fetchPage` is implemented here.
2. **An effect is one effect name and one UUID subject.** The checked identity
   helper derives `v1|effectName|subjectId`; it does not hash copy, version or
   reason, and checked effect finalization has no lease token. Migration 9
   extends claim/settlement fencing and pins immutable subject inputs (§3.1).
   `provena_enrollment_id` remains a plain lead custom field, distinct from the
   per-effect reconciliation tag.
3. **Scheduled copy is a plan; sent copy is evidence.** Delayed observations
   cannot copy the provider campaign's current version. Immutable serialization
   epochs and actual outbound evidence identify sent version/step where proven;
   unresolved attribution is stored explicitly (§3.6). Sent history is immutable.

4. **`campaigns.status` gains no values**; launching / partially live / failed
   are derived from the provider-campaign rows. `ready` stays unused (noted in
   `DATABASE_ARCHITECTURE.md`).
5. **The suppression cascade the existing function runs is not Company-scoped
   for enrollments** — `20260831213321:274-283` updates `sequence_enrollments`
   by `person_id` alone. The extraction (§3.7) scopes through
   `campaign_memberships → campaigns.company_id` and carries a two-Company pgTAP
   case. Publish's migration 1 fixes the reason write, migration 2 adds normalized
   all-Person resolution, and Sending's migration 11 preserves both while
   extracting the Company-scoped body: replacement chain **1 → 2 → 11**.
6. **`messages.conversation_id` is `not null` and `conversations_ownership_check`
   requires company/role/candidacy unless `status = 'unmatched'`.** Every
   observation writer finds a stable provisional conversation per enrollment
   when the thread id is absent; a later binding preserves ownership. The
   unattributed-reply writer creates an `unmatched` one (§3.6).
7. **The webhook payload carries no event id** (**observed**: `event_type`,
   `timestamp`, `campaign_id`, `campaign_name`, `lead_email`, `step`, `email_id`,
   …); the stable `id` exists only on the delivery log. One content-derived
   dedupe identity is therefore used by the route and by the reconcile's
   recovery from the log (§3.5).
8. **Reassign is a new enrollment, not a rewrite.** Requirements B9 rewrites
   `sending_inbox_id`; that would make the stop effect keyed on the enrollment id
   collide on a later stop. A reassign ends the old enrollment
   (`stopped` / `reassigned`) and creates a new one on the target mailbox with
   `reassigned_from_enrollment_id`; the column stays immutable, enforced by
   migration 10's trigger. Repeated same-enrollment stops need separate
   transition identities too (§3.7).
9. **Launch does not push leads.** D2 names create → push → activate; with a
   cron that owns release every thirty minutes, an inline first push at launch is
   a second writer of the same ledger row. `launch-campaign-v1` performs
   create inactive → configure/verify day authorization → in-window activate;
   the first release is the next eligible slot's (§11, review HIGH).
10. **Blank follow-up subjects are inferred, not observed.** The spike saw
    `In-Reply-To` / `References` and `Re:` threading; it did not record that
    step 2 was sent with an empty subject. `campaign_sequence_is_sendable`
    requires every stored subject non-empty only for position 1, so the stored
    model already has null follow-up subjects; the serialiser sends `""` and the
    pilot confirms.

### 1.4 The enforced repository rules that shape this design most

- Provider calls never run inside a database transaction; every provider
  mutation runs inside `executeProviderEffect` with a listing-based reconcile.
- Events carry ids only; workers reload names, addresses and copy inside their
  one sensitive `step.run`.
- `packages/domain` has no dependencies: release math, ramp, window, the facet
  map and the dedupe-key derivation are pure there; HTML serialisation lives in
  `packages/application` over the sanitiser port.
- `apps/workflows` holds only `WORKER_DATABASE_URL`, so a route there runs as
  `provena_worker`. **Decision (review P1-6):** the webhook route lives in
  `apps/workflows` under the worker URL and `accept_webhook_event` is granted to
  `provena_worker`; `docs/DATABASE_ARCHITECTURE.md:1026,1330` and
  `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` §Webhook inbox are amended in the
  same PR.
- The Instantly connection row's `status` is written by `reconcile-provider-v1`'s
  probe **only**; Sending's webhook state lives in `config_json`
  (`arch-alignment.md` connection ownership).

### 1.5 Shared transaction and provider ordering

Every new or replaced Outreach command follows the binding alignment's lock
contract. Acquire only needed ranks, strongest needed mode first, UUID order
within each table: active Member `SHARE`; Company `SHARE` (suppression takes
`NO KEY UPDATE` immediately); Role → Role Brain → campaign → provider campaign/
control request → publication batch; global Person
`NO KEY UPDATE`; safety subjects → sending domains → sending inboxes → mailbox
ledger → candidacies → contact methods → memberships → enrichment work items →
enrichment call gate → enrichment attempts →
provider-effect rows → enrollments → executions → conversations → messages →
replies → delivery rows; append-only audit/outbox last. Safety subjects sort by
Company/kind/key; ledgers by mailbox/day. Pre-reads discover IDs only; predicates
are re-read after acquiring the complete set. Never upgrade or acquire an
earlier rank later. New holds/control-transition/observation/mapping/handoff rows
are descendants of their referenced enrollment/conversation/reply; reserve and
lock their immutable parent IDs before them. A descendant-only cross-Role pass
may append control intent but cannot acquire the earlier campaign-control queue. The existing Company row is the safety guard, not a new
mutex subsystem.

Cross-Company contact invalidation takes Person → contact → affected memberships
and never later acquires Company, Role, Brain, campaign or mailbox. Every
contact selection/upsert/invalidation writer participates in that Person guard.
Observations prelock ancestors, mailbox/ledger/candidacy/membership before their
enrollment, including rows touched by message identity-freeze triggers. A reply
that affects other Roles either locks all required campaign parents before the
Person or writes descendant control intents and lets their separate worker
lock campaign parents; it never acquires another campaign while holding Person.
Existing Brain-before-campaign and Role-archive-before-campaign paths are
compatible; Owner A's lifecycle commands must adopt Company-before-Role. Full
descendant/trigger tracing and two-session races are implementation acceptance
work, not a claim that every checked writer already obeys this order.

Transactions deny new releases immediately when safety/lifecycle intent changes.
A network request already in flight remains a durable liability until reconciled
or compensated. No database lock or local fencing token promises zero-latency
physical cessation at an asynchronously acting provider.

---

## 2. System inventory

| #   | System                            | Single responsibility                                                                                                                          | Boundary                                                                                                                          |
| --- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| S1  | **Provider campaigns and launch** | Own one Instantly campaign per mailbox and its transitions; turn Launch / Pause / Resume / archive into durable intents and confirmed effects. | New `app.provider_campaigns` + `app.provider_campaign_transitions`; intents in `outbox_events`; effects in `idempotency_records`. |
| S2  | **Release**                       | Every slot, per releasable mailbox: allowance under cap, ramp and window; send-time check; enrollments; the bulk add; settle by listing.       | The **only** writer of releases; `sequence_enrollments`, `sequence_step_executions`, `send_release_batches`, the ledger.          |
| S3  | **Copy serialisation**            | The per-mailbox payload the provider accepts, equal to the preview.                                                                            | Pure over the document model; no I/O.                                                                                             |
| S4  | **Provider adapter extension**    | The Instantly calls Sending needs, each a claimed effect with a listing-based reconcile.                                                       | `packages/integrations/src/outreach/instantly/{campaigns,leads,webhooks,emails}.ts`; `SendingCampaignPort`.                       |
| S5  | **Webhook intake**                | Accept, authenticate, deduplicate by content identity, store, and enqueue every callback before anything reads it.                             | One route in `apps/workflows`; `webhook_inbox`; `webhook_dedupe_keys`; `process-webhook-inbox-v1` + recovery scan.                |
| S6  | **Observations**                  | Apply sent / bounced / replied / completed / complaint once, in any order, under a row lock.                                                   | Worker-only writers; conversations; the reply hand-off; Enrichment's invalidation **use case** called.                            |
| S7  | **Suppression cascade**           | Company-scoped: stop every enrollment of a suppressed person at the provider, from any entry point, confirmed by read-back.                    | The shared cascade body; the worker-callable command; stop intents and effects.                                                   |
| S8  | **Health and Member controls**    | Rates, thresholds, halts; Stop / Resume / Reassign / Resume sends.                                                                             | Member commands over enrollments and mailboxes; audited.                                                                          |
| S9  | **Reconcile**                     | Read the provider back every five minutes; settle pending enrollments; recover missed deliveries; confirm stops; verify the subscription.      | `ReplySyncPort` + lead/campaign/delivery-log reads; bounded per run; cursor-carried.                                              |

---

## 3. The systems

Protected functions follow the house idiom (`security definer set search_path =
''`, `outcome text` first, active-Member `for share` check for Member commands;
worker-only functions take no actor and are granted to `provena_worker`).
**Every worker writer writes an `app.audit_events` row with `actor_kind =
'provider'` (webhook/reconcile-sourced) or `'system'` (release/launch), redacted
to ids, states and counts.**

### 3.1 — S1 · Provider campaigns and the launch state machine

#### Domain model and invariants

| Id  | Invariant                                                                                                                                                                                         | Where enforced                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | At most one non-retired provider campaign per (campaign, mailbox)                                                                                                                                 | partial unique `(campaign_id, sending_inbox_id) where retired_at is null`                                                                                                                           |
| I2  | A provider campaign's mailbox belongs to the campaign's Role and Company                                                                                                                          | FK `(campaign_id, role_id, company_id) → campaigns_id_role_company_key`; FK `(sending_inbox_id, company_id) → sending_inboxes_id_company_key`; trigger joins `sending_domains.role_id` for the Role |
| I3  | `launch_state` moves only along `queued → creating → created → activating → live ↔ pausing/paused → resuming → live`, `→ stopped`; `failed` from any non-terminal; `missing` from `live`/`paused` | worker writers check from-state plus exact day authorization; outside-window remains created/paused with derived Scheduled state; stale claims cannot project live                                  |
| I4  | Each control request has immutable inputs, a content hash, generation and claim token                                                                                                             | Transition rows; fenced effect finalization and ordered owner below                                                                                                                                 |
| I5  | Immutable serialization history; campaign all-email Daily Limit equals Provena’s total authorized day allowance                                                                                   | Fenced day-control transitions, exact window/limit readback, §3.2 proof gate; mailbox daily_limit untouched                                                                                         |
| I6  | The provider campaign id, once known, never changes; a missing campaign is never recreated                                                                                                        | `provider_mapping_id` set once (`object_type = 'campaign'`); `missing` is terminal for release                                                                                                      |

#### Persistence

**`app.provider_campaigns`:** `id`, `campaign_id`, `role_id`, `company_id`,
`sending_inbox_id`, `provider_connection_id`, `provider_mapping_id` (nullable
until created), `launch_state text` (check), `serialized_version_id uuid`
(FK `(serialized_version_id, campaign_id) → campaign_versions (id, campaign_id)`),
`serialized_at`, `desired_generation`, `desired_state`, `observed_generation`,
`observed_state`, `last_reconciled_at`, `retired_at`, `lock_version`,
timestamps; `authorized_ledger_day`, `authorized_transition_id`,
`authorization_state` (`unverified | waiting_window | configuring | confirmed |
expired | blocked`), `confirmed_daily_limit`, `confirmed_window_start_at`,
`confirmed_window_end_at`, `authorization_confirmed_at`. This is a projection of
fenced immutable day-control evidence, not independent policy. Comment:
"campaign Daily Limit enforces Provena's total mailbox/day allowance; no mailbox
limit is written; activation requires verified bounded authorization (S2)".
`confirmed` requires all authorization fields non-null, a matching mailbox/day
ledger key and a transition belonging to this provider campaign; expired or stale
generations cannot satisfy activation/release even if an older observed state is
active. Schema checks/composite FKs and fenced finalizers enforce these pairings.

**`app.provider_campaign_transitions`:** `id`, `provider_campaign_id`,
`outbox_event_id` (the intent), `kind text` (`launch | join | pause | resume |
stop | halt | resume_sends | authorize_day`), `step text`
(`create | serialise | configure_day | verify_day | activate | pause | update`), `state text` (`pending | running | ambiguous | done | failed | superseded`), `failure_code` (closed list §6), timestamps. **This row's id is the single-UUID subject of
every campaign-level effect**, so a second resume is a second row and a second
effect, and "failed at <step> for <mailbox>" is a query. The immutable input
snapshot pins sequence version/steps, sender identity/closing inputs, mailbox
address, schedule, switches and target state; day authorization additionally
pins ledger day, policy snapshot, canonical total allowance, window start/end
instants/timezone and desired generation. Same-day retries preserve the total
allowance and existing spent counter; they never turn headroom into a new limit;`request_hash` is a canonical
content digest validated whenever this UUID is reused. Copy and addresses stay
in protected rows and reload inside sensitive steps, never event payloads.

**Migration 9 also owns** `provider_campaign_serializations`: immutable payload
hash, source version, provider step→source-step mapping, requested/acknowledged
at times and transition generation. Provider acceptance time is not proof of
when old queued copy stopped being used. `serialized_version_id` is a convenient
current projection, never the source for delayed send attribution.

**Effect fencing:** extend the shared provider-effect store and executor in 9
with claim token plus monotonically increasing claim generation, compared by
complete/fail/mark-ambiguous/release and every Sending finalizer. No stale lease
holder may finalize or delete a successor's claim. Preserve existing consumers'
contracts through a compatible adapter and test Enrichment's completion-delegating
executor against the extension. Content identity may use immutable subjects plus
validated hash; it need not redesign the generic identity helper.

**One ordered resource owner:** all campaign and lead mutations from launch,
release, stop and reconcile enter the same per-provider-campaign control queue.
Migration 9 owns `app.provider_campaign_control_requests`: UUID, provider
campaign, allocated `control_ordinal`, immutable subject kind/UUID and payload
hash, desired generation, claim token/generation, state/outcome; unique provider
campaign/ordinal. The owner lease is on `provider_campaigns`. Campaign transitions,
release batches and enrollment-control transitions enqueue immutable requests.
Cross-Role descendant-only propagation writes its transition/outbox, then a
separate worker enqueues after acquiring fresh parent locks.
Its durable claim/generation serializes mutations across Inngest functions;
function-local concurrency alone does not. Before HTTP, reload desired generation,
state, version, ledger day, verified total limit/window and safety eligibility.
Outside the authorized interval, with an expired/blocked generation, or under an
applicable campaign/mailbox hold, campaign activation and release are refused.
Per-enrollment holds additionally deny that lead’s add/resume, not unrelated
mailbox traffic. A superseded activation is refused. If an
older accepted call is ambiguous, do not start a conflicting activation; keep
its liability and reconcile/compensate toward the latest pause/stop intent.
Record late completion as evidence without projecting `live`. A lease takeover
must resolve an outstanding older call before issuing a conflicting mutation.

**`app.campaigns`:** unchanged. `launch_campaign` is re-created **on Publish's
migration-3 text** (`email_eligible` count) adding: one `provider_campaigns`
row in `queued` per ready mailbox, one transition per row, one launch intent.
`pause_campaign` / `resume_campaign` replaced (same signatures) to append their
intent and one transition per live provider campaign.

**`raise_operator_task`** is widened in migration 9: `p_subject_type` gains
`provider_campaign`, `sequence_enrollment`, `webhook_inbox`,
`mailbox_send_ledger`, `provider_connection`; `p_type` gains
`sending_attention` — **and the table's `operator_tasks_type_check`
(baseline `:2566`) is widened in the same migration**, or the insert fails.

**Outbox events** (lane `integration`, generic dispatcher, ids only):

| Event                                           | `recordId`              | Appended by                                                                                                                                                                          |
| ----------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `provena/campaign.launch.requested.v1`          | `campaigns.id`          | `launch_campaign`                                                                                                                                                                    |
| `provena/campaign.pause.requested.v1`           | `campaigns.id`          | `pause_campaign` — every provider campaign of the Role                                                                                                                               |
| `provena/campaign.resume.requested.v1`          | `campaigns.id`          | `resume_campaign` — every provider campaign of the Role                                                                                                                              |
| `provena/campaign.stop.requested.v1`            | `campaigns.id`          | the Role archive command (Owner A) in the archive's transaction; the trigger appends nothing                                                                                         |
| `provena/provider-campaign.join.requested.v1`   | `provider_campaigns.id` | `release-sends-v1` when a mailbox becomes ready after launch (M6)                                                                                                                    |
| `provena/provider-campaign.pause.requested.v1`  | `provider_campaigns.id` | `evaluate_mailbox_health` — a halt pauses **one** mailbox's provider campaign, never the Role's                                                                                      |
| `provena/provider-campaign.resume.requested.v1` | `provider_campaigns.id` | `resume_mailbox_sends` or worker `request_provider_campaign_day_authorization`; transition kind distinguishes Member resume and daily opening; campaign must remain locally launched |

Idempotency keys: campaign-level events `<event>:<campaignId>:<campaign
lock_version>`; provider-campaign-level events `<event>:<transitionId>` — the
transition row is created in the same transaction, so a halt and a CPL Pause
on the same campaign lock version never collide.

#### Application commands

```
private.launch_campaign(actor, auth, p_campaign_id, p_expected_lock_version, p_correlation_id)
  returns table (… as Publish's migration 3 …, provider_campaign_count integer)
private.pause_campaign(actor, auth, p_campaign_id, p_expected_lock_version, p_correlation_id)
private.resume_campaign(actor, auth, p_campaign_id, p_expected_lock_version, p_expected_version_id, p_review jsonb, p_correlation_id)
```

Outcomes unchanged. Release reads `campaigns.status`, so it stops when `paused`
commits.

**Worker writers** (`provena_worker`, each `recorded | stale | not_found`):

```
private.load_campaign_transition_intent(p_outbox_event_id)   -- transition rows + mailbox addresses + version id; no copy
private.record_provider_campaign_created(p_transition_id, p_claim_token, p_generation, p_external_id, p_version_id)  -- mapping row; serialized_*; queued|creating → created
private.record_provider_campaign_transition(p_transition_id, p_claim_token, p_generation, p_step, p_state, p_failure_code)  -- and the launch_state it implies
private.list_provider_campaigns_for_reconcile(p_limit)
```

#### Background work — `launch-campaign-v1`

| Property    | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Triggers    | all campaign and provider-campaign events above                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Concurrency | `[{ limit: 4 }, { key: "event.data.roleId", limit: 1 }]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Retries     | 8; retryable → `RetryAfterError("60s")`; `not_found` / `stale` → `NonRetriableError`; `record-exhausted` writes `failed` / `provider_unavailable`                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Steps       | `load-intent` → `serialise` (no provider call) → `create` inactive, or `update` after confirmed pause → `configure_day` → `verify_day` → in-window `activate` → active readback. Launch, join, daily opening, Resume and Resume sends all call the same §3.2 authorization use case. Outside the window, stop at waiting-window/inactive and do not activate. Pause uses its ordered pause effect. A retry replays completed effect evidence and verifies current day/generation before advancing; old authorization never grants a new day.                       |
| Effects     | subject = **the transition row id**: `instantly_campaign_create`, `instantly_campaign_update`, `instantly_campaign_activate`, `instantly_campaign_pause`; the immutable subject inputs and canonical content hash are validated; every finalizer is claim-fenced. Reconcile for create: by the stored provider id first; by name `provena:<campaignId>:<inboxId>` only when exactly one campaign carries it; more than one → `ambiguous`, operator settles (**observed:** same name twice creates two). Activate/pause reconcile by reading the campaign's status. |
| Order       | Prepare/create inactive → configure current total day allowance and bounded window → verify → activate only inside the window with current claim/generation and applicable holds clear. No leads pushed here; first release is the next eligible S2 slot after authorization, not a second launch writer.                                                                                                                                                                                                                                                          |

Stop (archive): pause each provider campaign, then the enrollment writer moves
every non-terminal enrollment to `stopped` / `role_archived` and cancels
executions. Join: create while inactive → authorize the current day → activate only inside
the verified window. Outside it, remain created/paused with waiting-window state.

#### Transport and UI

`launchCampaignAction`, `pauseCampaignAction`, `resumeCampaignAction` keep their
shapes; Pause and Resume become buttons on the Launch card (M1).
`private.load_campaign_sending_state(actor, auth, p_role_id)` returns one row
per provider campaign (state, latest transition step/state/code, mailbox
address, serialised version number) merged into `OutreachSendingView`.

#### Testing

pgTAP (`45_provider_campaigns`): the state machine, `stale`, the partial
unique, both FKs, the trigger, intents and transitions per command, replay,
`raise_operator_task` widening. vitest (`apps/workflows`): every step against
the in-memory effect store and a fake port; failure at each step and retry
re-running the effect; takeover with two same-name campaigns → `ambiguous`.

---

### 3.2 — S2 · Release

**Responsibility.** The only release-intent writer; one immutable batch per
mailbox/run slot, all-step accounting, locked send-time checks, provider add
through the shared ordered owner and factual settlement. **Selected enforcement:**
Provena's canonical mailbox/day allowance is installed as that mailbox's sole
provider campaign **all-email Daily Limit**. This is the owner-approved S2
amendment (2026-09-06); mailbox `daily_limit` remains untouched. Provider proof is
still required. Without a verified day/window/limit authorization, the provider
campaign remains inactive/paused and release is blocked.

#### Policy and the failed inference

`allowance = min(policy cap, rampStart + (sendingDayIndex−1)×rampIncrement,
providerReportedCap if lower)`. Ramp starts at 10, grows by 4 to 30 and restarts
after at least seven calendar days with zero confirmed sends; use the stored
window/timezone/weekdays. Cap/ramp/window values are unchanged; S2 now delegates
physical enforcement of their computed total allowance to the campaign Daily Limit.

Revision 3's `remaining = allowance − currentlyScheduledFollowups − releasedToday`
is withdrawn as an enforcement proof. These are **synthetic inference
counterexamples**, not observed provider sends (an account's own limit could clip
some; a fixed 30 still does not enforce a restarted 10):

| Trigger                                                                 | Consequence under the old calculation                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 50 members, one Monday-start mailbox, offsets 0/3/7; release 10/14/18/8 | Second Monday has 18 + 8 deferred follow-ups + 10 breakups = **36 against 30** |
| 10 due follow-ups, release 20; follow-ups become sent before next slot  | Their scheduled debit disappears; 10 more fit: **40 against 30**               |
| 20 delayed sends from yesterday plus today's 30                         | **50 physically today**; subtracting carry-over falsely reports 30             |
| 30 outstanding steps after seven zero-send days                         | Autonomous work can exceed the restarted **10** before a new release           |
| Paused edits move/add steps so 40 become due together                   | Already-admitted work exceeds **30** without any new release                   |

These historical counterexamples disprove the former release-only calculation;
they do not measure the newly selected campaign-limit mechanism.
Nine-minute pacing and future reservations alone provide no physical permit
against provider delay, weekend convergence or resumed copy/timing changes.

#### Accounting retained alongside campaign enforcement

- Maintain one immutable obligation per execution/day. A scheduled→sent change
  consumes that obligation; it never frees a second new-lead slot. Step-1 release
  and its later send share one debit, not two. Unresolved adds retain liabilities.
- Count every physical send on its actual policy-timezone day. Carry-over is an
  explanatory subset based on that execution's planned day, not enrollment
  release day. `over_allowance = sent_count > allowance`; carry-over consumes
  today's room and is never subtracted from an overage.
- Reserve/recompute the remaining sequence horizon with window adjustment before
  admission and paused edits/resume. Preserve actual facts, update only future
  estimates and detect overbooked days. Demand above the allowance must defer
  under the verified campaign ceiling; if that behavior is not proven, refuse
  activation. Reservations are necessary accounting,
  not proof that the provider obeys estimated dates.
- Remaining capacity is the allowance minus the union of actual sends and
  outstanding distinct obligations for that day, clamped at zero, with unresolved
  liabilities carried forward conservatively. This headroom controls admission;
  it is **never** the value written as the provider's total Daily Limit. The
  ordered day-authorization protocol below governs activation. Drain is an estimate only
  from a feasible horizon; zero capacity/incomplete evidence means unavailable,
  never division by zero or a promised completion date.

#### Approved S2 direction: campaign Daily Limit with bounded day authorization

**Policy approved 2026-09-06; protocol/provider proof still required.** Exactly
one sending account belongs to each provider campaign. Provena chooses the total
mailbox/day allowance; set that campaign's `daily_limit` to this **total** amount
for first emails and all follow-ups combined. `daily_max_leads` is a separate
new-lead limit, set explicitly to a non-binding standard ceiling; it is not the
all-email safety control. Mailbox/account `daily_limit` is never written.

For example, allowance 30 with 12 already sent leaves18 admission headroom, but the
campaign Daily Limit remains **30**, never 18 and never a fresh 30-send budget.
Every same-day pause/update/resume preserves the provider's already-spent count;
there is no reset-counter operation. A policy/control change may reduce a total
ceiling through a new fenced generation, never silently grant another daily budget.

**One upfront, fail-closed protocol through S1's ordered owner:**
`ensureProviderCampaignDayAuthorization` is the application use case shared by
Launch, join, daily opening, Resume and Resume sends; no activation adapter may
be called around it. Lead resumes additionally enforce their own hold predicates.

1. In a protected transaction, pin mailbox, policy day/timezone/window, canonical
   total allowance and desired control generation. Discover all prior effects,
   confirmed sends and unresolved liabilities. Require complete prior-day evidence
   to choose the correct ramp index, including seven zero-send days→10. Missing
   configuration, provider capability proof, outcomes or count/reset evidence
   leaves authorization blocked; never interpret unknown days as zero.
2. Confirm the provider campaign inactive/paused (or verified previous day expiry).
   No day update races an active conflicting mutation. New campaigns are created
   inactive with explicit safe configuration. Launch/join/resume cannot activate
   outside the stored policy window; record waiting-window and keep closed.
3. Install only the current policy day's date-bounded schedule and the total
   allowance, plus ordinary sequence/safety switches, through an immutable
   `authorize_day` transition. A late run uses only the remaining time in that
   same window. No prior-day retry may extend/reopen a later day or reset a
   counter. Re-read provider limit, schedule/date bounds/timezone and inactive
   state; validate identity and exact desired generation.
4. Persist readback evidence and authorization only with the current claim token/
   generation, then recheck current time, day, policy, review, Company/Role state
   and applicable Company/Role/campaign/mailbox holds before activation. Per-enrollment
   reply/suppression/other holds independently block that lead’s add/resume; they
   do not halt unrelated leads on the mailbox. Activate only within that verified interval;
   read back the active state under the same authorization. An ambiguous older
   control remains a liability; reconcile/compensate it before another activation.
5. Release checks the exact mailbox/day authorization, current generation and
   active-window proof in its admission transaction and again before HTTP. The
   campaign ceiling governs all already-admitted follow-ups as well as new leads;
   carry-over consumes today's allowance. At window expiry authorization expires.
   Unattended provider expiry must independently stop later sends: worker polling
   alone is insufficient. The next day begins closed until a fresh authorization
   is fully configured/read back. A missing worker therefore grants no next-day
   window; it does not cancel already-authorized same-day work by magic.

Missing/failed readback, unproven expiry/reset/reopening semantics, inconsistent
counts, unmanaged campaigns on the mailbox or unresolved controls mean inactive/
paused and release blocked. Lower provider-reported mailbox limits are honored
in Provena's total allowance, without writing that mailbox configuration. Role/campaign pauses and mailbox-health/unusable holds block campaign activation.
Person suppression and per-enrollment reply/other holds block their affected leads
without turning one person’s reply into a whole-mailbox halt.

[Campaign Options](https://help.instantly.ai/en/articles/6222396-campaign-options)
and the [Campaign schema](https://developer.instantly.ai/api-reference/schemas/campaign)
document all-email limits and date bounds; they do not prove the entire protocol.
[Start/end-date help](https://help.instantly.ai/en/articles/6756707-campaign-start-end-date)
says expiry can mark a campaign Completed with unfinished leads. Before this
mechanism can activate, prove unattended expiry **and reopening with unfinished
lead positions intact**, all-step/carry-over counting, total-counter preservation
through updates/pauses/resumes, reset timezone, inclusive date bounds, DST/weekends,
lower limits, stale delayed controls and installing 10 before the first send after
seven zero-send days. Campaign Completed never means a member finished the
sequence. Proof failure keeps the campaign closed; this policy approval itself
is neither the proof nor authorization to run its pilot.

**Unselected historical investigation:** a conservative bound on every possible
remaining send was considered while S2 was undecided. It was not selected or
proven and is not an active alternative requirement. The approved direction is
campaign enforcement of Provena's chosen total allowance.

#### Invariants and persistence

| Id  | Invariant                                                                            | Enforcement                                                                                                         |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| I7  | Enrollment mailbox is immutable                                                      | Migration 10 trigger; Reassign creates a successor                                                                  |
| I8  | One non-terminal enrollment per member/channel                                       | Existing active-enrollment unique                                                                                   |
| I9  | Every actual-day send counts; above allowance is over                                | Immutable send facts and actual-day ledger, no carry-over subtraction                                               |
| I10 | Release requires allowed send check and eligible selected address in its transaction | Shared lock order §1.5; same Person, personal, verified, noninvalid contact; lifecycle/approval/suppression recheck |
| I11 | One normalized mailbox/address owner across provider history                         | Durable address ownership and provider-lead mappings, not contact UUID uniqueness                                   |
| I12 | A request replay returns its original frozen batch/debit                             | Unique mailbox/run/slot; ledger and obligations locked after parents/Person                                         |
| I13 | Every unfinished batch remains discoverable                                          | Prepared/running/ambiguous/partly settled all scanned, including never-pushed                                       |

**Migration 8:** extend `sending_policy` with `ramp_start` 10,
`ramp_increment` 4, `ramp_restart_days` 7, window 08:00–16:00,
`America/Chicago`, weekdays `{1,2,3,4,5}`, release interval 30 minutes,
`bounce_rate_halt` .0200, `complaint_rate_halt` .0010,
`rate_minimum_sends` 50; set `inbox_daily_send_cap` to 30. The checked policy
is currently 15; update AGENTS/README only when this migration lands. The
provider-reported `sending_inboxes.daily_cap` is never written as account
configuration; a lower figure is a safety operand, otherwise display-only.

`app.mailbox_send_ledger`: unique mailbox/day, Company, allowance, ramp index,
projected follow-ups, released/sent/carried-over/bounced/complained counts,
over-allowance, release/run timestamps. Migration 8 also pins the policy-day
inputs: `policy_snapshot_json`, `send_time_zone`, `window_start_at`,
`window_end_at`. Day allowance/window are canonical Provena inputs; immutable
transition snapshots in 9 preserve each authorized generation and its readback.
`provider_campaigns.authorized_ledger_day` references this existing mailbox/day
ledger key in migration 9. No new table/migration is needed. Migration 10 adds
`app.send_execution_reservations` keyed by immutable execution obligation and
day, with revisioned planned dates and consumed/released state. Counts are
projections of distinct facts/obligations, never authoritative mutable counters
that replay can increment twice.

**Migration 10:** `app.send_release_batches` has immutable UUID, mailbox,
provider campaign, ledger day, run/slot, canonical request hash, pinned sequence
serialization/sender inputs, frozen member count; unique `(sending_inbox_id,
run_id, slot_key)`. `send_release_batch_members` pins enrollment UUID, selected
contact UUID and normalized address, Person/name inputs and individual outcome.
States distinguish `prepared | running | ambiguous | partially_settled | settled |
failed`; per-item outcomes `not_observed | accepted | definitely_refused` are
not an accepted boolean. Batch UUID is the `instantly_leads_add` subject.

Enrollment additions: `company_id`, immutable `sending_inbox_id`, composite
mailbox/Company FK, `release_batch_id`, `released_at`, provider lead id,
`reassigned_from_enrollment_id`, reconcile time and stop reason
`manual | role_archived | suppressed | reassigned`. `paused_reason` is a display
projection of §3.7's orthogonal holds, never the complete source of truth.
`app.sending_address_ownership` uniquely owns normalized email per mailbox
across terminal history, with Company/Person/provider-campaign/enrollment mapping.
Preserve every historical provider lead association; a target that already owns
an address requires identity resolution even when the Person is unchanged;
exact release-request replay may return the original enrollment, but a different
enrollment or provider campaign never adopts it. Never overwrite a custom ID or
assume a terminal local row deleted the provider lead. An identity conflict holds
release visibly for an operator; it invents no membership blocked reason.

#### Commands, effects and settlement

`private.release_members(inbox, provider_campaign, candidate_member_ids, run_id,
slot_key, correlation_id)` acquires §1.5 locks, rechecks authoritative gates and
selected contact and exact current-day/window authorization, computes conservative
capacity, and persists checks, batch,
frozen members, pending enrollments and debits atomically. Same-key replay
returns the same batch/members/outcomes even though they are no longer queued;
a mismatched request hash conflicts. No replay spends new capacity.

Use Publish's `normalize_email`, `normalize_linkedin_url`,
`find_person_suppression` and SQL `extensions.digest` identifier hashes, never
re-port them. A missing required safety subject or lock/check failure refuses
release as `send_check_unavailable`; Company guard also serializes newly inserted
suppression keys. §1.5 Person guards serialize selection and invalidation.

The ordered provider owner performs a fresh pre-call safety/generation check,
then bulk add using frozen inputs. Suppression/pause committed before HTTP denies
it. If suppression arrives during HTTP, mark cancel requested and retain the
add liability: a stop cannot finish merely because the lead is not visible yet.
On eventual acceptance, stop and read back; on proven never-performed/definitely
refused add, settle cancellation without inventing a provider stop.

`settle_pending_enrollments` takes per-item evidence kind, provider identity,
request outcome and complete-pagination evidence. It returns accepted,
definitely-refused, pending-evidence, already-settled or not-found. Missing from
a bounded/eventually consistent listing is `not_observed`, never refusal.
Terminal failed batches return already-settled and cannot accept or refuse an
item, activate an enrollment, create reservations or transition a candidacy.
Accepted identity must agree on connection/campaign/mailbox/normalized address
and Provena enrollment ID. Any existing owner outside exact request replay is an
operator conflict.
Aggregate bulk counts cannot identify a rejected member. Parse documented
per-item response evidence if supplied, while retaining the listing fallback:
the dated spike returned counts only. Definite refusal writes `failed` and
Publish's `lead_rejected`; ambiguity preserves liability and visible Starting.
Accepted writes provider mapping, planned executions and `published → in_sequence`
through `transition_candidate`; cancel-requested acceptance proceeds to stop.

#### Background work and tests

`release-sends-v1`: stored-window check plus
`cron("TZ=America/Chicago */30 8-15 * * 1-5")`, concurrency 1, retries 3.
Per mailbox: recover every unfinished batch before considering fresh demand;
transactional release intent; queue immutable add to the shared control owner;
settle factual outcomes. Each sensitive step returns IDs/counts only. A ready
mailbox without a provider campaign requests join. At each opening, this worker
or reconcile requests the replay-safe `authorize_day` transition (unique provider
campaign/day/desired-generation) through migration 9's
`private.request_provider_campaign_day_authorization`; the existing
`provena/provider-campaign.resume.requested.v1` envelope wakes the ordered owner.
Its transition kind distinguishes daily authorization from Member resume.
Day renewal is considered before queued-count/capacity short circuits for every
existing campaign with outstanding follow-ups, even when no new member is
email_eligible. It never reruns the first-Launch eligible-member gate; existing
lifecycle/review/campaign/mailbox controls and provider proof still apply. Release
waits for confirmed current-day/window authorization, eligible live state and all
rollout gates. No new Inngest function/event name or migration number is required.

pgTAP 46 and synthetic application/workflow tests cover every crash boundary
(including committed-before-HTTP), lost responses, delayed lead visibility,
truncated pages, replay/hash conflict, concurrent ledger and Person locks,
invalidation/suppression during release and cancellation after late acceptance.
Pure tests retain all five counterexamples as rejected old-proof cases, plus
monotonic debit, carry-over actual-day accounting, horizon/weekend/edit/ramp
cases. A passing accounting test does not satisfy the physical-provider gate.

---

### 3.3 — S3 · Copy serialisation

`serializeProviderCampaign` in `packages/application/src/sending/serialize-campaign.ts`
(needs the sanitiser port; cannot live in domain):

- Resolves `{sender_first_name}`, `{sender_title}`, `{role_title}`,
  `{company_name}` in text runs. **Variables inside `href` cannot exist**: the
  save-time sanitiser refuses them as `link_contains_variable`, so text-run
  resolution is complete by construction; a shared fixture asserts
  `serialize(version) == preview(version)` in web and application tests. The
  preview's `resolveCampaignBodyModel` moves into `application` so both use one
  implementation.
- Rewrites `{first_name}` to `{{firstName}}` (**observed**; renders empty for a
  lead without one, which Provena never sends).
- Appends `composeSenderClosing` as one `<p>name<br />title @ company</p>`.
- Serialises to canonical HTML with every text node inside `<p>` or `<li>`
  (**observed**: bare text is stripped); refuses a top-level text node.
- Day offsets → gap delays, `delay_unit = "days"` (**observed** unit set).
- Follow-up subjects serialise as `""` (**inferred**, §1.3.10) — the stored
  model has no follow-up subject; the preview shows `Re:` for display only.

Bulk-add request per lead: `email`, `first_name`, `last_name` if known,
`custom_variables: { provena_enrollment_id }` — a plain custom field, distinct
from the effect tag. The returned Lead exposes those custom variables under
read-only `payload`; validate `payload.provena_enrollment_id` on readback.
This wire-name clarification is **documented**, checked 2026-09-06 against the
[bulk-add request](https://developer.instantly.ai/api-reference/lead/add-leads-in-bulk-to-a-campaign-or-list),
[Lead response](https://developer.instantly.ai/api-reference/lead/get-lead) and
installed SDK `1.0.0-beta.1`. It does not prove round-trip preservation or grant
ownership: absent or mismatched metadata remains unattributable until reconciled.

---

### 3.4 — S4 · Provider adapter extension

`SendingCampaignPort` (`packages/application/src/sending-campaign-port.ts`),
composed beside `SendingInfrastructurePort` in
`apps/workflows/src/lib/sending-infrastructure.ts`, `null` without a key.
SDK names as shipped in `@instantlyai/sdk@1.0.0-beta.1`:

| Method                                                                               | SDK                                                                                         | Notes                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createCampaign`                                                                     | `campaigns.create`                                                                          | Create inactive; one mailbox account; copy from S3; stop-on-reply on, tracking/unsubscribe-header off; explicit total campaign daily_limit and date-bounded policy window via §3.2; daily_max_leads explicit non-binding ceiling. No activation until verified authorization. |
| `updateCampaignSequence` / `configureCampaignDay`                                    | `campaigns.update`                                                                          | Only after confirmed inactive state; sequence/switches plus authorized total daily_limit/window read back before activation; preserve same-day spent count. Mailbox daily_limit never written.                                                                                |
| `activateCampaign` / `pauseCampaign`                                                 | `campaigns.activate` / `campaigns.pause`                                                    | status read back for reconcile (**observed** 1/2/3)                                                                                                                                                                                                                           |
| `readCampaign` / `listCampaigns`                                                     | `campaigns.get` / `campaigns.listCampaign`                                                  | reconcile by id, then by name                                                                                                                                                                                                                                                 |
| `addLeads`                                                                           | `leads.bulkAdd`                                                                             | counts only (**observed**)                                                                                                                                                                                                                                                    |
| `listLeads`                                                                          | `leads.list` (campaign + contacts filter)                                                   | `status`, `status_summary.lastStep`, `email_reply_count`, `lt_interest_status`, `payload` (**observed**)                                                                                                                                                                      |
| `stopLead` / `resumeLead`                                                            | `leads.updateInterestStatus` (−1 / null)                                                    | Always campaign-scoped; stop 202 **observed**; reset to Lead (`null`) **documented**, resume readback/continuation pilot-gated; DELETE not wrapped (observed 400)                                                                                                             |
| `createWebhook` / `listWebhooks` / `readWebhook` / `updateWebhook` / `resumeWebhook` | `webhooks.create` / `list` / `get` / `update` / `resume`                                    | `all_events`, our `Authorization`; `list` is the create reconcile (by URL); `update` is the secret-rotation path. Owned by the `ensure-webhook` step (§3.9.0)                                                                                                                 |
| `listWebhookDeliveries`                                                              | `webhookEvents.listWebhookEvent`                                                            | stable `id`, `status_code`, `success`, `retry_count`, `will_retry`, `retry_group_id`, `timestamp_next_retry` (**observed**); **no payload was observed** (`payload_keys: []`) — a lag detector, not a replay source                                                           |
| `fetchInboundPage` / `fetchOutboundPage` (`ReplySyncPort.fetchPage` for inbound)     | `emails.listEmail` (received/sent, account/campaign, creation-time cursor, full pagination) | inbound capture plus all-outbound history recovery; nullable provider links validated; shared 20/min endpoint budget                                                                                                                                                          |

Every mutating method runs inside `executeProviderEffect`. 429 → `rate_limited`
→ `RetryAfterError("60s")`. Fixtures from the redacted spike evidence, synthetic
names only, under the existing fixture test.

---

### 3.5 — S5 · Webhook intake

**Route:** `apps/workflows/src/app/api/webhooks/instantly/[connectionPublicId]/route.ts`,
`runtime nodejs`, `maxDuration 10`, body ≤ 64 KiB read once, `no-store`.
`provider_connections.public_id uuid not null unique default gen_random_uuid()`
is added in migration 12 (a non-secret routing segment; the INNGEST doc names
it). Order: 503 (config) → 401 (unknown public id **or** bearer mismatch — one
answer, no body, so the segment is not enumerable before authentication;
`INSTANTLY_WEBHOOK_SECRET`, required iff `INSTANTLY_API_KEY`, in
`runtime-env.ts` / `workflows.ts` / `.env.example` / `config/test.ts`) → 413 →
400 (unparseable JSON) → 2xx.

**Authentication and replay, stated plainly.** The provider signs nothing
(**observed**); the static bearer Provena generated is the whole
authentication, rotated through `updateWebhook`. There is no timestamp window —
retried deliveries carry their original timestamps (**observed** one-hour
retry) — so the replay defence is **content identity**: a delivery is stored
once and applied once whatever path it arrives by.

**One dedupe identity.** `deriveInstantlyDeliveryKey(payload)` in
`packages/domain/src/sending/webhook-identity.ts` =
`sha256(canonicalEncode("instantly-delivery-v1", event_type, timestamp,
campaign_id, normalized_lead_email, step, email_id))` with explicit field names,
types and nulls, bounded optional values and unambiguous canonical encoding,
over the stable payload fields (**observed** set; retries carry the original
timestamp, so the key does not move). The route is the **only** intake of
content: the delivery log exposed ids, status and retry fields but no payload
(**observed** `payload_keys: []`), so nothing is recovered from it and
`externalEventId` is never set. Missed content is recovered from the provider
resources themselves (§3.9.3–4). `webhook_dedupe_keys.expires_at` = received +
7 days (≥ the provider's three-day retention). Whether the log ever carries a
payload is on the verify list; if it does, the same key applies to it.

`acceptWebhookDelivery` (existing) → `private.accept_webhook_event(...)`
(`provena_worker`): `webhook_dedupe_keys` on conflict → `duplicate`;
`webhook_inbox` (`pending`, `retention_expires_at = now + 30 d`); the
`provena/webhook.process.requested.v1` outbox row; one command. 2xx on
accepted and duplicate. **The event's envelope is its own schema**,
`webhookProcessRequestedEnvelopeSchema`, extending the strict base
(`outbox-events.ts:26-38`) with `providerConnectionId: z.uuid()` on the
role-sending envelopes' precedent; `accept_webhook_event` writes it into
`payload_json` with `recordId` = the inbox row id and `roleId` / `companyId` /
`candidacyId` null (no enrollment is matched at accept).

The first authenticated callback carrying `workspace` latches that non-secret
identity in the existing connection's `config_json.workspace_id`; later payloads
must agree in the processor. `redact-webhook-payloads-v1` runs hourly with
concurrency one and calls the bounded worker-only
`private.redact_expired_webhook_payloads`. After thirty days it replaces raw
content with a redaction marker while preserving hashes, routing, outcome and
observation evidence; unfinished deliveries are dead-lettered before redaction.

**`process-webhook-inbox-v1`** (the INNGEST doc's id): triggers
`provena/webhook.process.requested.v1` **and** `cron("*/1 * * * *")` recovery
scan so crashed claims are re-driven. The scan-shaped
`claim(batchSize, leaseSeconds)` can claim any connection; therefore use a
truthful global concurrency bound of 4 for this processor, not an event-keyed
limit that a cron scan bypasses. Connection IDs in envelopes still route and
validate scope. Claim/finalization are token-fenced; retries 8 on
`planWebhookFailure`. One sensitive `step.run`:
claim → parse against `instantlyWebhookPayloadSchema`
(`packages/contracts/src/instantly-webhooks.ts`; names **observed**:
`email_sent`, `email_bounced`, `reply_received`,
`campaign_completed_for_lead_without_reply`, `campaign_completed`,
`lead_not_interested`, `test_event`; else `unknown_event`) → route. **Three
routes:** `campaign_completed` and `test_event` are `informational` — inbox
`succeeded`, tallied, no match attempted, no task; `unknown_event` — stored,
tallied, no match, no task; everything else → `find_enrollment_for_webhook(
campaign_id, lead_email, provena_enrollment_id)` → S6 writer → finalise; no
match → `unmatched` + operator task (`webhook_inbox` subject). Body workspace/
connection/campaign identity must agree with the authenticated route. Unknown
and informational outcomes finalize successfully without the generic processor's
unknown-type task; invalid known payloads, retryable failures and unmatched facts
have distinct bounded outcomes. No last-observation watermark may discard an
older distinct fact. Payloads, names, addresses and bodies never enter event/step
names, results or logs. Every claimed delivery emits the shared
`webhookDeliveryTelemetry` projection once with internal IDs, event type,
attempt, outcome and safe reason only.

---

### 3.6 — S6 · Observations

**Separate facts from state transitions.** Migration 12 owns
`app.sending_observations`: immutable kind, connection, provider resource/fallback
identity, occurred time, resource-created time, received time, source, evidence
hash and protected evidence references; association state
`unresolved | attributed | conflict`, nullable enrollment/version/step links and
replay-safe application markers. A duplicate fact never increments delivery or
ledger counts twice. Each writer follows §1.5 locks, not enrollment-first.
Return `recorded | duplicate | attribution_pending | conflict | not_found`;
terminal state is not a reason to discard a send, reply or bounce fact.

**Send identity and version.** A webhook send may lack message/thread IDs. Stage
its content identity provisionally; later outbound evidence binds the external
message ID using campaign/mailbox/address, occurrence and provider step evidence.
Do not collapse two distinct facts solely by `(enrollment, current position)`.
Preserve uncertain duplicate associations until resolved rather than counting
both confidently. `record_send_confirmed` records actual-day send, contacted and
mailbox identity freeze once an attributed outbound fact establishes them; these
do not require guessing the copy version. A provisional outbound message uses required `body_text = ''` only while its
linked observation explicitly marks content unavailable; readers show unavailable
copy, never claim an empty body was sent. Later actual evidence binds content. Execution version/step remains planned
until immutable serialization history **and actual outbound evidence** support
unambiguous sent attribution. Store sent body/evidence where needed, compare
against historical payloads and never copy the current serialization pointer.
Unresolved version/step goes in observation staging rather than violating required
execution FKs or inventing IDs. Sent execution history, once attributed, is
immutable; exact-version analytics expose incomplete coverage and exclude unknowns.

Poll **all outbound messages**, not just missing IDs on known rows. A lead's
`lastStep` detects a gap; it cannot reconstruct several missed timestamps,
messages or versions. Provider copy reevaluation lag means serialization epochs
alone are not sufficient evidence of the actual words sent. Full-history and
exact-version recovery remain required capability gates (§9), not a reduced
product promise. [List email](https://developer.instantly.ai/api-reference/email/list-email)
uses resource creation-time bounds; the [Email schema](https://developer.instantly.ai/api-reference/schemas/email)
permits null lead/campaign/step/thread links. Preserve creation, occurrence and
processing times separately and preserve the provider email resource ID apart
from its message ID. Count actual-day delivery by occurrence and page by creation
chronology. Cursor advancement is per provider resource: a settled or unresolved
row needs an exact durable resource acknowledgement, and bounded candidate
overflow or ambiguity is retained for later repair rather than stranding the page.

The acknowledgement copy is private personal content. Runtime roles receive no
direct table access and worker security-definer commands return only closed
outcomes; backup is the sole direct reader. Its mailbox address, recipient
address, subject, and body redact after ninety days through bounded SND-15
cleanup, while external-resource identity, disposition, observation references,
and a canonical digest remain to preserve idempotency without projecting content.

**Conversation identity.** Migration 12 owns `app.enrollment_conversations`, an enrollment→provisional conversation
mapping with a unique enrollment key. `ensure_enrollment_conversation` creates
one with Company/Role/candidacy/campaign ownership even without a provider thread.
`bind_sending_conversation_thread` later binds/merges only identity-consistent
same-owner conversations, preserving unique messages/replies and history. A null
thread is never its own dedupe key. Unattributed inbound has a stable provider
message identity, an `unmatched` conversation with no invented candidacy ownership,
and a mailbox/Role routing reference for authorized unmatched reads. Ambiguous
thread or address ownership is retained as conflict, never a cross-Company merge.
The normalized address registry prevents duplicate ownership but cannot prove
a human's intended identity; contradictory available thread evidence must not
authorize an otherwise address-matched mutation.

**Identity before mutation.** `find_enrollment_for_webhook` validates declared
connection/workspace, provider campaign, mailbox, historical lead/address mapping
and `provena_enrollment_id` together; a custom ID alone is not authority. Missing
or conflicting identity becomes unattributed/operator evidence. Reply `step`
is the provider's current lead step, not necessarily the answered message.
A different sender address is stored and flagged only if provider association
plus all other mapping evidence remains consistent; Sending creates no contact.

| Fact                | Current state                                   | Durable effect and state reduction                                                                                                                                                                                                                                                                                                             |
| ------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Send                | Any, including stopping/replied/stopped/bounced | Record evidence, delivery, actual-day ledger, first-send freeze/contacted once. Never reopen a terminal enrollment. Last-step completion requires supported final-step evidence and an active non-replied enrollment.                                                                                                                          |
| Hard bounce         | Active/pending or historical source             | Record bounce (and send evidence when established), cancel applicable future executions; apply bounced disposition to an eligible current same-address enrollment. Call Enrichment's invalidation use case even if the global contact was already invalidated; address invalidation and named-member projection are independently replay-safe. |
| Hard bounce         | Replied/completed or old reassigned lead        | Preserve terminal history. Invalidate the old address; change a current successor only if it still selects/sends to that same address. A new selected address is untouched.                                                                                                                                                                    |
| Reply               | Active/pending                                  | Persist inbound message/reply; complete this membership, candidacy published/in_sequence→replied; cancel future executions and confirm native/provider stop. Other non-terminal memberships of this Person at this Company gain a reply hold and durable stop transitions.                                                                     |
| Reply               | Completed/stopped/reassigned historical source  | Persist and hand off the reply; preserve historical disposition, move candidacy to replied where permitted. Find and stop/complete an eligible current successor for the **same membership**; only different memberships at this Company receive replied-on-other-Role holds.                                                                  |
| Per-lead completion | Supported final-step evidence, active/no reply  | Complete-no-response once. Lead status Completed and campaign Completed alone prove neither final-step delivery nor no reply.                                                                                                                                                                                                                  |
| Complaint           | Vendor-supported attributable fact              | Record complaint once; Company-scoped triggered suppression and health evaluation. Until the source contract is proven, the capability is unavailable (§9).                                                                                                                                                                                    |
| Own stop echo       | Matching current control transition/generation  | Confirm only with current scoped readback; stale echo is history. An unrelated interest-status event is operator evidence, not a new suppression.                                                                                                                                                                                              |

`record_hard_bounce` persists delivery fact and returns contact/membership/source
IDs; the worker calls `invalidateContactMethodForBounce` through Enrichment's
use case in the same sensitive step. Replaying the pair must apply a previously
unfinished membership projection even when the address's first invalidation was
already recorded, including two Companies and observation reordering.

**Engineering clarification, 2026-09-07.** M12 persists the closed
`message_delivery_events` marker `status = 'bounced'` and
`failure_code = 'hard_bounce'`, exact occurrence time and attributable outbound
email/recipient scope before calling Enrichment. The
[Enrichment §3.6 evidence contract](../contact-enrichment/architecture.md#36-s6--bounce-invalidation-migration-7)
is authoritative for the existing-row association and replay checks. Soft,
unknown or contradictory evidence cannot invoke invalidation. Tests cover these
refusals and historical/completed/new-selection replay; unresolved execution,
step or version alone does not prevent a proven historical contact fact.
`record_unattributed_inbound`, `record_reply`, `record_sequence_completed`,
`record_spam_complaint` and `record_stop_echo` all use this fact/reducer protocol.

**Recoverable Triage handoff (migration 12).** `app.reply_classification_handoffs`
contains one durable reply identity, pending/accepted/failed state, dispatch
attempt/generation, next_retry_at and Triage acknowledgement. Reconcile scans
pending/failed-due handoffs with bounded fair backoff; missing consumer readiness
keeps them pending without pretending publication is delivery. Triage's
idempotent acknowledgement is scoped to reply identity and dispatch generation. `record_reply` atomically writes
reply plus pending handoff and IDs-only `provena/reply.classify.requested.v1`
(`recordId = replies.message_id`). Publisher acceptance never marks the handoff
accepted. Triage owns classifier/acknowledgement, recovery/backfill and persisted
matched/Unmatched surfaces; Sending retains and exposes pending work until those
contracts exist. The checked route is fixture-backed and no classifier is
registered. Candidate rollout requires this dependency; before it, show "Reply
recorded; Triage unavailable" and no fixture link. This adds no Triage UI or
classifier to Sending. Explicit bounded operator pilot capture is a separate
release activity, never a claim that end-to-end Triage works.

Migration 8 adds delivery status `complained`, membership `first_sent_at` and
reply `address_differs`; migration 12 adds the observation/provisional/handoff
objects above. Migration 13 owns B-A1-READ `load_role_contact_counts`, based on
first confirmed send and non-terminal enrollments.

---

### 3.7 — S7 · Suppression cascade and lead controls

Migration 8 rewrites suppression reason to
`client_dnc | manual | complaint | not_interested | other`, after asserting no
existing `unsubscribe`/`bounce` row. It leaves
`private.apply_company_suppression` validating the retired vocabulary, so
migration 11 corrects that list in the same replacement described below:
`complaint` was refused as `invalid_request` although the column accepts it, and
`unsubscribe` passed the function only to raise on the column's check, which a
`private.*` function contracting to return a named outcome must not do.
Migration 11 extracts
`private.cascade_company_suppression(company, persons, suppression, correlation,
actor)` returning `blocked_member_count, stopping_enrollment_count,
queued_provider_stop_count`. It takes **every** normalized matching Person
rather than one, because an identifier can match several and the preserved
replacement resolves that set already; the actor parameters carry the Member or
provider connection through to the redacted audit row.
It preserves **Publish replacement 1 → 2 → Sending 11**: the suppressed reason,
normalized matching of every Person, Company guard and same-Company cascade.
Memberships selected through campaigns of that Company become blocked/suppressed;
non-terminal and unresolved-add enrollments acquire permanent suppression intent.
Company scope is read through the membership's campaign, never through
`sequence_enrollments.company_id`, which is null for a LinkedIn enrollment by
migration 10's channel check and is a denormalization for key integrity rather
than a scoping authority. Only an email enrollment has a provider campaign to
scope a stop to: a LinkedIn enrollment moves to `stopping` and takes the terminal
suppression hold but produces no transition and is not counted as queued, because
no HeyReach stop path is wired and a count that inflates would report a cessation
nobody performed. Where the pair resolves to no provider campaign at all, the
cascade raises a `sending_attention` operator task rather than skipping silently;
a retired provider campaign still scopes the stop, since the transition's
composite key targets `provider_campaigns`' unique constraint and not its partial
live index.
Never mutate the other Company's memberships/enrollments. Retain Publish's
pgTAP 37/38 assertions in 47 plus two-Company and normalization-race cases.

`apply_triggered_company_suppression` is worker-only; validates provider
connection/Company/Person/contact/source ownership, reason `complaint` only,
provider actor, replay by source observation. It uses the same cascade; Triage's
Member Not Interested and manual adds use the Member command. No workspace
provider blocklist is written.

**Migration 11 owns `app.enrollment_control_transitions` and
`app.enrollment_holds`.** Each hold/resume/stop request has its own immutable
transition UUID, enrollment, provider campaign/address snapshot, reason,
monotonic generation, desired target, payload hash, claim token and result.
Unique active hold causes represent mailbox-unusable, mailbox-health and
replied-on-other-Role separately; Role pause is read from the campaign and
suppression/manual/archive are terminal intents. Display `paused_reason` is a
projection with deterministic priority; no cause overwrites another. Clearing
mailbox health never clears a Person reply hold or Role pause.

`provena/enrollment.stop.requested.v1` and
`provena/enrollment.resume.requested.v1` use the **transition UUID** as record ID
and effect subject, plus enrollment/Role/Company IDs. `stop-enrollment-v1` keeps
its name and consumes both events for ordered lead-control transitions; it uses the same provider-campaign owner as S1/S2.
`instantly_lead_stop` calls interest −1; `instantly_lead_resume` calls interest
`null` (reset to Lead), always with **explicit provider campaign scope**. The
[interest-status API](https://developer.instantly.ai/api-reference/lead/update-the-interest-status-of-a-lead)
documents that reset; continuation behavior is a pilot gate, never an invented
write to provider execution status. Same enrollment stop→resume→stop is three
subjects, so the final stop cannot replay the first completed effect.

The transition, not the provider control request migration 9's lane derives from
it, is the durable safety intent. That lane abandons a request whose campaign
generation a later Pause superseded, so a stop that pinned one would be discarded
rather than retried, leaving the person live at the provider while Provena's rows
read suppressed. The transition therefore carries a per-enrollment
`control_generation` only, stays unsettled when its request is abandoned, and is
offered again by `private.list_enrollment_control_recovery` once no live request
carries it. Recovery retains that transition and replaces only its settled or
abandoned control request. The provider effect key is derived from the
transition subject and operation, never from the request, so the replacement
reaches the same effect: an unperformed effect may be performed, while a
completed effect is reclaimed in reconcile mode and only read back. That the
abandonment loses nothing is a property of holding the intent in this table; it
is not a guarantee the control lane provides. A genuinely new Stop or Resume
intent still appends a new transition.

`record_enrollment_stopped(transition, claim_token, generation, scoped_readback)`
projects suppressed/stopped/paused only from the current transition and proven
provider identity/state. Stop reads `lt_interest_status = -1` or a corroborated
current stopped/completed state; a stale status 3 from an earlier hold or generic
campaign Completed does not confirm the new control. Absence of sends never
confirms. Two unsuccessful reconciles raise `stop_unconfirmed`; keep reading
and retain liability. A pending/ambiguous add must be proven never-performed/
definitely refused, or accepted then stopped, before cancellation finishes.
Resume rechecks all eligibility and hold causes, waits for confirmed provider
continuation and never resumes automatically on health recovery. Public provider
acceptance and local commit are distinct visible states.

---

### 3.8 — S8 · Health and Member controls

**Schema (migration 8):** `sending_inboxes.release_halted_at`,
`release_halt_reason` (`bounce_rate | complaint_rate`), `release_halted_rate`,
`release_resumed_by_member_id`.

**Worker:** `private.evaluate_mailbox_health(p_sending_inbox_id, p_now)` over
the trailing seven **calendar days** of ledger facts (fill known zero days;
missing/incomplete evidence stays unknown, never selects seven arbitrary nonzero
rows; `sent ≥ rate_minimum_sends`): halt → columns
set, one transition row (`kind = halt`) and one
`provena/provider-campaign.pause.requested.v1` intent for **that mailbox's
provider campaign only** (never the campaign-level pause, which would stop
every mailbox of the Role); add mailbox-health holds without replacing other
holds, project paused state, operator task (`sending_inbox`). Effect subject = the
transition id, as for every campaign-level effect.

**Member commands** (migration 13, `provena_web`):

```
private.stop_enrollment(actor, auth, p_role_id, p_enrollment_id, p_correlation_id)     → stop_requested | not_stoppable | not_found   -- current transition must be read back before stopped
private.resume_enrollment(actor, auth, p_role_id, p_enrollment_id, p_correlation_id)   → resume_requested | mailbox_not_releasable | held | not_paused | not_found
private.reassign_enrollment(actor, auth, p_enrollment_id, p_target_inbox_id, p_acknowledged, p_correlation_id)
  → reassign_requested | acknowledgement_required | mailbox_not_releasable | not_paused_unusable | not_found
  -- old enrollment gets stop intent; confirmed stop permits immutable successor at target mailbox, next-slot release through S2; no live overlap;
  -- lands in 13; the dialog ships disabled until the step-N observation (arch-alignment Reassign capability gate)
private.resume_mailbox_sends(actor, auth, p_sending_inbox_id, p_correlation_id)  → resume_requested | not_halted | not_found
  -- clears only mailbox-health holds; eligible enrollments await confirmed resume, others stay held; one transition (kind = resume_sends) and one
  --   provena/provider-campaign.resume.requested.v1 intent for this mailbox's provider campaign **only while campaigns.status = launched**,
  --   otherwise leaves the provider campaign paused with the campaign; every provider activation still rechecks all current desired-state causes
```

**Readers:** `load_campaign_sending_state` (§3.1),
`private.load_mailbox_sending_block` (ledger today incl. carried-over, ramp
index, halt, rates), `private.load_member_sending_facets(actor, auth,
p_campaign_id, p_page_membership_ids)` (one row per requested member plus **one
whole-Role summary carrying the unmatched-reply count and the closed
`provider_disconnected | all_mailboxes_halted | null` Not sending reason**, M4)
implementing Publish's
`CampaignMemberSendingFacetPort` — **one row per member, projected from the
member's active enrollment**: the non-terminal one if any, else the most
recently created terminal one by `(created_at, id)` descending; a superseded row (`stopped` /
`reassigned`) is history and never projects while its successor exists, so a
reassigned member reads "Starting · adding to mike@…" then "In sequence · from
mike@", never the old mailbox — `private.load_role_contact_counts`, and
`load_sending_connection_summary` widened by **two** fields only: the webhook
state from `config_json` and the global unmatched count.

The facet additionally carries pending reply-handoff/attribution/identity-conflict
availability, with truthful operator detail, not new membership enum values.
Publish's coordinator reads members, Enrichment facets and Sending facets on
**one database handle in one read-only repeatable-read transaction**; unavailable
capabilities return explicit unavailable unions. No separately pooled reads or
partial-success table may combine incompatible snapshots. Before migration 13,
the Sending facet is unavailable; migration 10 owns no second/light reader.
Complaint rates are nullable/unavailable until a supported observation source is
proven; zero is a measured count, not a substitute for absent capability.

**Transport:** `sending-actions.ts` gains the four actions; `reassign-dialog.tsx`
and `resume-sends-dialog.tsx`; the sending block in `sending-setup-card.tsx`.

---

### 3.9 — S9 · Reconcile

`reconcile-sending-v1`: every five minutes plus
`provena/sending.reconcile.requested.v1`, concurrency 1, retries 3, one sensitive
step with a 200-second budget. Migration 12 owns durable resource cursors and
fair next-resource positions in `integration_sync_cursors`: each provider
campaign, lead listing, mailbox inbound/outbound and delivery-log resource keeps
its page token, fixed scan upper bound, committed creation-time watermark and
oldest incomplete work. Bounds (50 campaigns, 200 leads, 100 messages per
inbound/outbound slice, 200 log deliveries) limit each slice, not permission to
skip unfinished pages. Rotate oldest-unreconciled resources; resume backlog before
advancing high watermarks. Fifteen-minute overlap supplements full recovery; it
cannot replace a cursor after a long outage.

All users of `emails.listEmail` share its documented 20/minute budget, including
inbound, outbound and attribution recovery. Persist scheduling progress and honor
retry/rate responses; endpoint limits are not multiplied per worker. Counts and
last-checked UI distinguish incomplete/stale subsets. Every recovered fact passes
S6 dedupe and reduction, using occurrence time for actual-day accounting and
creation time for page traversal. Request full thread history, never latest only.

0. **Subscription.** With webhook secret configured, create once using the
   provider connection UUID as immutable create subject; reconcile by exact URL
   `<WORKFLOWS_ORIGIN>/api/webhooks/instantly/<public_id>`. Worker config owns
   `WORKFLOWS_ORIGIN` when secret configured. One matching subscription adopts;
   several are ambiguous. Store schema/id/url/created-at in
   `config_json.webhook`. Secret rotation is a separately identified immutable
   update. A deleted subscription raises missing/operator, never auto-recreates;
   disabled resumes through an operator-task/transition subject.
1. **Lag.** Delivery log is observed metadata only, not content replay. Continuous
   failed/retrying deliveries beyond 60 minutes mark webhook lagging. Update
   health keys by JSON path merge, preserving subscription identity and schema.
   The probe alone writes connection-row `status`. Successful delivery metadata
   is not proof that every domain fact was captured.
2. **Outstanding work.** Recover **every** prepared/running/ambiguous/partially
   settled batch, never only pushed ones. Resolve older control liabilities
   before contradictory mutations. Retry pending Triage dispatch recoverably;
   only Triage durable acknowledgement completes its handoff.
3. **Provider campaigns/leads.** Before empty-queue/capacity short circuits,
   request missing current-day authorization for existing campaigns with remaining
   follow-ups via the same day-control owner; no fresh published member is required.
   Expired authorization never renews itself. Compare provider limit/window with
   the confirmed authorization; drift blocks release and queues ordered pause/
   reconciliation, never silently raises the total ceiling. Read missing campaigns
   as missing, add unusable
   hold and operator task; never recreate automatically. Page lead identity and
   state. `lastStep` and reply counts flag recovery gaps, never manufacture old
   sends. Current scoped readbacks settle lead-control transitions. Suppressed
   active leads receive fresh stop transitions, including late accepted adds.
4. **Full mail belts.** Page every mailbox's outbound and inbound resources.
   Outbound creates missing sent facts and resolves provisional IDs/version/step
   associations when evidence supports them. Inbound creates matched reply or
   stable unmatched capture. Preserve unknown links and actual bodies privately;
   nullable provider fields never authorize guessed ownership. Complete every
   page below a fixed bound before advancing that resource's watermark.
5. **Health.** Evaluate touched complete ledger windows. Complaint health remains
   unavailable until its observation-source gate is met. Unresolved actual-send
   counts block confident allowance authorization and exact rate claims.

---

## 4. How it all connects

| #   | What happens                                                                                                                                                                                                                                                 | System   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1   | Launch: gates, `launched`, one provider campaign + transition per ready mailbox, one intent. No provider call.                                                                                                                                               | S1       |
| 2   | `launch-campaign-v1`: serialise → create inactive → configure/verify current total-limit/window authorization → in-window activate. SS3 becomes Scheduled outside the window or SS5 after confirmation; the first batch uses the next eligible release slot. | S1 S3 S4 |
| 3   | Next slot, `release-sends-v1`: settle, `release_members` under the shared parent/Person/ledger order, one bulk add per mailbox (effect on the batch id), settle by listing. Candidacies → `in_sequence`.                                                     | S2       |
| 4   | Instantly sends; `email_sent` → route → inbox (content key) → `process-webhook-inbox-v1` → `record_send_confirmed` (conversation, message, immutable fact plus evidenced or unresolved version attribution, ledger, contacted).                              | S5 S6    |
| 5   | Reply → `record_reply`; the reconcile confirms the provider stopped the lead by read-back. Other Roles' enrollments at this Company paused.                                                                                                                  | S6 S9    |
| 6   | Hard bounce → `record_hard_bounce` + Enrichment's use case. Complaint → `record_spam_complaint` → `apply_triggered_company_suppression` → Company-scoped cascade → `stop-enrollment-v1`.                                                                     | S6 S7    |
| 7   | Last step sent, no reply → `completed_no_response`; runway falls; late publishes queue and release under the same cap.                                                                                                                                       | S6 S2    |
| 8   | Pause → intent → paused; edit; Save, mark reviewed & resume (with the diff, after the campaign-sequences PR) → resume intent → update + verify day authorization + in-window activate; in-flight leads receive the new copy (**observed**).                  | S1 S3    |
| 9   | A later mailbox reaches `ready` → join intent from the release run → create inactive → configure/verify day authorization → in-window activate → rotation.                                                                                                   | S2 S1    |
| 10  | Rates cross a limit → halt → pause intent → members `paused/mailbox_health`; a Member presses Resume sends.                                                                                                                                                  | S8 S1    |

**Seams** (`arch-alignment.md` §2–3): Publish owns `blocked_reason`, the
Members table and `CampaignMemberSendingFacetPort` (Sending's repository
implements it); Enrichment owns the invalidation use case (Sending calls it,
never the SQL); Triage must acknowledge recoverable `reply.classify` handoffs and own truthful
persisted matched/Unmatched reads before candidate rollout; the
campaign-sequences PR (`feat(outreach): show the re-tick diff before
resuming`, strings, V1-OUT-34 exception) merges before migration 9 is
demonstrated; Owner A's archive intent before 13.

---

## 5. Migrations, in order

These are the unchanged rows 8–13 of [binding alignment](../outreach/arch-alignment.md).
Mint timestamps in merge order; O1–O19, RLS/grants, Prisma projection, backup
classification and compatibility duties apply to every row. `MAX_SCHEMA_REVISION`
bumps each time; `WORKER_MIN` at 12; `WEB_MIN` at 13; catalogue literals at 8/9/10.

| #   | Migration                                       | Owned contents including revision-4 additions                                                                                                                                                                                                                                                                                                                                                         | Depends | pgTAP |
| --- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----- |
| 8   | `sending_policy_and_ledger`                     | Policy/ramp/window/thresholds, cap30, widened reader; mailbox ledger/halts plus canonical policy-day/window snapshots; first_sent_at, address_differs; delivery/suppression checks                                                                                                                                                                                                                    | 1       | 44    |
| 9   | `provider_campaigns_and_launch_intents`         | Provider campaigns/transitions, immutable inputs/hash/control generations; serialization history; shared effect claim-token/generation fencing and compatible executor extension; `provider_campaign_control_requests` ordered owner plus authorize_day transitions/current verified day-limit-window projection; launch replacement on3, pause/resume, transition writers/read, operator-task checks | 3,8     | 45    |
| 10  | `sequence_release`                              | Enrollment Company/mailbox/batch/reassign fields and immutable mailbox trigger; frozen replayable batches/items; execution reservations; durable normalized mailbox-address/provider-lead ownership; release with exact-day authorization check and factual settlement functions                                                                                                                      | 9       | 46    |
| 11  | `suppression_cascade_and_triggered_suppression` | Company-scoped cascade preserving replacements1→2→11; triggered command; enrollment control transitions/orthogonal holds; fenced stop/resume readback writers                                                                                                                                                                                                                                         | 1,2,10  | 47    |
| 12  | `webhook_intake_and_observations`               | Connection public_id; fenced accept/claim/finalize, identity matcher; immutable observation/attribution staging; `enrollment_conversations` provisional mapping/binding; fact reducers; durable reply-classification handoff; fair resource cursor semantics                                                                                                                                          | 7,10,11 | 48,49 |
| 13  | `sending_member_controls_and_reads`             | Four Member commands; health evaluation; mailbox/role reads; sole full Sending facet incl pending/unavailable and Role unmatched summary; Settings webhook/global-unmatched extension                                                                                                                                                                                                                 | 12      | 50    |

No `webhook_inbox.provider_delivery_id` is added: delivery-log metadata is not
content identity. No light facet reader is owned by 10. Shared effect-store
changes land before the first Sending consumer and explicitly preserve/test
Enrichment's earlier completion-delegating path. Control/hold writers are in 11
before observation callers in 12 and Member controls in 13. Future lifecycle
writers adopt §1.5; no new migration or pgTAP number is introduced.

---

## 6. Failure and degraded behaviour

| Failure                                          | Persisted state                                                                           | Worker                                                                            | UI                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------- |
| No `INSTANTLY_API_KEY`                           | transition `failed` / `create` / `provider_not_configured`                                | `NonRetriableError`                                                               | SS4; Settings Not configured      |
| 401/403                                          | connection `disconnected` (probe's write); release halts                                  | run stops; operator task                                                          | SS6/SS13; Settings                |
| 429                                              | effect transient                                                                          | `RetryAfterError("60s")`                                                          | "slowed down"                     |
| 5xx / timeout                                    | transient → after 8: `failed` / `provider_unavailable`                                    | `record-exhausted`                                                                | SS4 Retry                         |
| Response lost after a mutation                   | effect `ambiguous`                                                                        | reconcile by id/listing; operator settles                                         | "waiting on Provena"              |
| Two same-name campaigns on takeover              | effect `ambiguous`                                                                        | operator settles                                                                  | as above                          |
| Serialisation refused                            | transition `failed` / `serialise` / `serialisation_refused`                               | `NonRetriableError`                                                               | SS4 "preparing copy"              |
| Campaign missing                                 | provider campaign `missing`; enrollments `paused` / `mailbox_unusable`                    | never recreated; task                                                             | SS6, SS20, SS33                   |
| Crash before/after bulk add                      | batch prepared/running/ambiguous; pending enrollments retain liability                    | settled first thing next run / reconcile by listing                               | SS30 briefly                      |
| Proven individual invalid/duplicate              | enrollment `failed`; member `blocked` / `lead_rejected`                                   | by listing, not counts                                                            | SS40                              |
| Ledger row contended                             | `allowance_exhausted` for the loser                                                       | next slot                                                                         | —                                 |
| Carry-over from a late slot                      | counted in today’s physical sends and allowance; over if total exceeds allowance          | —                                                                                 | SS23 released / sent / carried    |
| Physical sends above allowance                   | `over_allowance`; task (`mailbox_send_ledger`)                                            | —                                                                                 | "over"                            |
| Receiver down < 1 h / ≥ 1 h                      | retry pending / `config_json.webhook.status = lagging`; recovery completeness tracked     | provider retry / content recovered from lead, email and campaign reads (§3.9.3–4) | — / Settings "lagging"            |
| Subscription never created / deleted at provider | `config_json.webhook.id` null / `status = missing`                                        | `ensure-webhook` creates once; a deletion raises a task, never auto-recreates     | Settings                          |
| Subscription disabled                            | `config_json.webhook.status = disabled`                                                   | resume effect; task                                                               | Settings                          |
| Unknown event / no enrollment match              | inbox `succeeded` + `unknown_event` / `unmatched`; task                                   | nothing mutates                                                                   | —                                 |
| Bounce before sent                               | immutable bounce/send evidence; unresolved time/version retained, no invented history     | —                                                                                 | Publish's bounce copy             |
| Stop not read back after two reconciles          | `stopping` + `stop_unconfirmed`; task                                                     | keeps reading; never confirms by absence                                          | SS36                              |
| Invalidation mismatch (not `already_terminal`)   | `bounced`; task                                                                           | address invalidated regardless                                                    | Publish copy / Status unavailable |
| Resume sends while campaign paused               | halt cleared; provider campaign stays paused                                              | no intent                                                                         | SS8                               |
| Role archived                                    | `archived`; enrollments `stopped` / `role_archived` once the command's intent is consumed | pause effects                                                                     | SS15                              |

---

## 7. How each layer is tested

| Layer               | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| pgTAP `44`–`50`     | Every outcome, replay and `stale`; the state machine; both new FKs; the immutable-column trigger; `release_members` under two sessions; settle after a crash; the send-time check blocking and failing closed; ordering (`sent` after `replied`, bounce before sent, bounce after reply); the Company-scoped cascade with two Companies; `apply_triggered_company_suppression` replay; conversation creation incl. `unmatched`; halt/resume incl. resume-while-paused; privilege matrix; each suite creates its own rows |
| vitest domain       | Rejected old-proof counterexamples and corrected monotonic all-step accounting; horizon/window/ramp/restart/edit tables; mailbox choice; facet map; delay conversion; `deriveInstantlyDeliveryKey` stability across route and log payload shapes; `decideWebhookProcessing` per observed name                                                                                                                                                                                                                            |
| vitest application  | `serializeProviderCampaign` fixed points, refusals and the `== preview` fixture; release, settle, webhook router, reconcile use cases over fakes; the bounce pair replay                                                                                                                                                                                                                                                                                                                                                 |
| vitest integrations | Each adapter method against spike fixtures through the injected `fetchApi` with the real SDK names; error classification                                                                                                                                                                                                                                                                                                                                                                                                 |
| vitest workflows    | Each function step-by-step; retry re-running an effect after `completed`; the route order 503→401→413→400→2xx with duplicate 2xx; the recovery scan                                                                                                                                                                                                                                                                                                                                                                      |
| Playwright          | SS1–SS16, the sending block, facets in Publish's table, both dialogs, keyboard/axe, narrow viewport                                                                                                                                                                                                                                                                                                                                                                                                                      |

No test calls Instantly.

---

## 8. How this decomposes

The binding four waves and migration order stand. Wave 0 can build ports,
serialization, identity/facet models and synthetic tests. Rows 8/9 establish
policy and fenced control foundations; 10 adds recoverable release accounting;
11 adds suppression/control convergence; 12 adds fact capture/recovery; 13 adds
Member controls and the sole complete read facets. Before 13, Sending facets
are explicitly unavailable. Schema/domain work can proceed independently of
hosted proof, but no intermediate wave authorizes candidate sending or claims
that the selected cap mechanism is implemented or its provider proof is complete.

## 9. Rollout, rollback, risks

**Required design/readiness gates, not satisfied by this document:**

1. Prove the selected S2 campaign enforcement protocol in §3.2: total all-email
   ceiling, bounded window, carry-over, seven-zero-day restart, paused edits and
   same-day counter preservation, plus expiry/reset/reopening. Policy direction
   is approved; architecture and provider behavior are not. Until proven/configured/
   read back for the exact day, remain inactive/paused and release blocked.
2. Demonstrate complete outbound recovery and exact sent-version/step association
   through delayed copy reevaluation and multi-send callback outages. Unknown
   attribution remains visible, never fabricated. The full-history obligation
   stands; a reduced promise requires explicit owner acceptance.
3. Establish a vendor-supported complaint event/resource with schema and retained
   sanitized evidence. The [public webhook inventory](https://developer.instantly.ai/guides/webhook-events)
   lists no complaint event and the spike observed none. This is an unproven
   source, not proof the vendor can never expose one. Until then measurement is
   unavailable, not 0%, and complaint auto-halt is not claimed operational.
   S11 remains required; any reduced protection requires owner acceptance.
4. Triage registers classifier/recovery acknowledgement and truthful persisted
   matched/Unmatched reads; pending handoffs can be backfilled. A publication
   receipt alone cannot establish this gate. No candidate rollout with a reduced
   reply-handling promise without explicit owner acceptance.
5. Confirm scoped lead resume continuation and current-transition stop readback;
   Reassign remains disabled until next-unsent-step capability is proven. Any
   restart-at-step1 fallback needs the owner's explicit decision, never assumed.
6. Complete synthetic stale-lease, delayed-effect, multi-cause hold, release/add/
   suppression/invalidation, two-Company late-fact and pagination/outage tests,
   plus descendant/trigger lock tracing. Add all activation-path authorization tests,
   zero-new-lead follow-up renewal, outside-window creation without activation,
   6-of-10 preserving total 10, failed-readback/expiry/reopen, stale-day controls and
   per-lead holds not halting unrelated mailbox traffic. Preserve shared tests.

**Hosted sequence:** R1 operator-owned pilot domain order and ready mailbox;
webhook secret/test capture in staging; explicit bounded capture/reconciliation
procedure for pilot replies; closed-window zero-release proof; the separate
provider capability tests above; an explicit go before the first operator-owned
send and a separate recorded approval before any real candidate. Pilot work may
answer a gate without claiming full rollout readiness. No hosted order, gate,
secret, callback, classifier or send was activated by this planning revision.

**Rollback:** pause through durable campaign intents; emergency runbook may
pause workspace campaigns at the provider first. Preserve ledger, observations,
addresses and enrollments as history. Check rewrites revert only when their new
values are absent. Stale/ambiguous controls remain visible until compensated;
never infer physical safety from local rollback alone.

Risks are explicit: provider delay and rate limits, unproven campaign enforcement,
exact-history attribution, complaint evidence and Triage readiness. Date-bound
campaign Completed is not sequence completion. No estimates or absent observations
may be presented as measured zero, exact sent copy or an enforced limit.

---

## 10. Open questions

1. **Reconcile cadence.** Five minutes with a 60-minute lag judgement
   (review agrees); fall back to fifteen if rate limits bite.
2. **Bulk-add size.** One call per mailbox per slot, ≤ 30 leads.
3. **First release.** ~~Inline at launch~~ — **reversed**: the cron owns it
   (§1.3.9); D2's "push leads" step is the next slot.
4. **Reassign at step N.** Unobserved. `reassign_enrollment` lands in 13; the
   dialog stays disabled until the pilot observation; any "restart at step 1, acknowledged" fallback requires an explicit product-owner
   decision; it is not currently authorized.
5. **`campaigns.status = 'ready'`.** Unused; noted in
   `DATABASE_ARCHITECTURE.md`.
6. **Provider campaign name.** `provena:<campaignId>:<inboxId>`; reconcile by
   id first, by name only when unique.
7. **Inbox payload retention.** 30 days; dedupe keys 7 days.
8. **`OutreachSendPort.send`.** Declared, unimplemented, reserved for Triage.
9. **Stop confirmation.** ~~By absence of send~~ — **reversed**: read-back
   only (`lt_interest_status = -1` or `status = 3`); absence escalates.
10. **Complaint source capability.** No supported observation source is proven;
    §9 gate applies before claiming measurement/protection. Unknown names do not mutate.
11. **Delivery-log payload.** ~~`provider_delivery_id` column~~ — **dropped**:
    the log carried no payload on the spike, so the column would record
    nothing useful. "Does `GET /webhook-events` ever expose a payload?" joins
    the verify list; if it does, the content key applies to it and the log
    becomes a second intake, not a different identity.

---

## 11. Revision-4.1 correction and decision register

Requirements/screens retain their signed product policy. Their dated engineering
corrections fold settled first-release cron ownership, immutable Reassign history,
readback-only stops and payload-derived webhook identity into the active prose.
Revision 4 additionally repairs immutable effect inputs/claim fencing, ordered
controls, replayable batches, address ownership, historical facts, orthogonal
holds, provisional conversations and recoverable Triage handoff. Migration and
shared lock ownership remain in binding alignment.

The old net-of-carry-over interpretation is withdrawn: all physical sends count
on their actual day. The old worked example is a counterexample, not a schedule
promise. On2026-09-06 the owner approved amended S2: the campaign Daily Limit
enforces Provena's total mailbox/day allowance; mailbox daily_limit stays untouched.
The staged day-control protocol is selected but still requires provider proof. Exact history, complaint protection and
end-to-end Triage are unmet gates where evidence/capability is absent, not silently
weakened requirements. Revision 4.1 is the accepted planning baseline;
provider, pilot and real-send authority remain separate from that acceptance.

## Members ordering implementation clarification — 2026-09-07

[The shared ordering contract](../outreach/member-ordering.md) assigns the
existing protected base-reader extensions to PUB-07/M6 and CE-07/M7; SND-16/M13
preserves the composed result. Each database owner sorts before pagination and
retains M2 authorization/snapshot/summary regressions. PUB-09/PUB-11 consume that
order without client re-sorting or unbounded all-Member hydration. This preserves
signed D16 and the thirteen-migration merge order.
