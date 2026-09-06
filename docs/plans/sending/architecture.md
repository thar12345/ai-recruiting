# Sending — architecture

| Field                    | Value                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Draft — revision 3, for product-owner and engineering review`                                                                                                       |
| Review                   | `docs/plans/outreach/arch-review-sending.md` (17 mismatches, 5 HIGH, MED/LOW) applied; `docs/plans/outreach/arch-alignment.md` binding on order, ownership and seams |
| Owner                    | Tharsihan (Engineer B)                                                                                                                                               |
| Target                   | V1 — PRD §3.4 "Publishing & sending", as rewritten in [`requirements.md`](./requirements.md) (revision 4)                                                            |
| Companion documents      | [`requirements.md`](./requirements.md) (rev 4), [`screens.md`](./screens.md) (final 3.2), `docs/plans/outreach/instantly-spike-findings.md`                          |
| Decisions baked in       | `docs/plans/outreach/decisions.md` D1–D8, P1–P12, E1–E15, S0–S12, M1–M7; `arch-alignment.md` decisions 1–8                                                           |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                                                                                                           |
| Last verified            | `2026-09-06`                                                                                                                                                         |

This document turns the requirements into an architecture: the systems the
slice is made of, what each owns, the exact contract obligations each carries,
and where the seams fall. It is **not** the delivery plan; the phased plan and
tickets are a separate step governed by [`docs/plans/README.md`](../README.md).

Every current-state claim was re-verified against migrations, code or tests at
the base above. Every provider claim is labelled **observed** (the 2026-09-06
spike), **inferred** (a consequence the spike did not directly see) or
**documented** (nobody has seen it). §11 records where this architecture
departs from the requirements and why.

---

## 1. The verified starting position

### 1.1 What already exists and is reused unchanged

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
| `private.apply_company_suppression` (as Publish's migration 1 leaves it: writes `blocked_reason = 'suppressed'`) and its cascade                                                                                                                                                                                                           | `20260831213321_activate_company_suppression.sql:22-300`; `arch-alignment.md` §1 row 1                                                              |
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
   (`arch-alignment.md` decision 7; to be noted in
   `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` as reserved). Sending adds
   `SendingCampaignPort` (§3.4). `ReplySyncPort.fetchPage` is implemented here.
2. **An effect is one effect name and one UUID subject.**
   `deriveProviderEffectIdentity` rejects anything else, and the reconciliation
   tag is derived from that pair — one per effect, never per lead. Every effect
   below therefore names a single durable row as its subject (§3.1 table), the
   version or reason goes into the request fingerprint, and
   `provena_enrollment_id` is a **plain lead custom field**, distinct from the
   tag, used to match leads by listing.
3. **`sequence_step_executions.campaign_version_id` is set at scheduling and
   corrected at send.** The row is mutable (not in the immutability list); the
   send-confirmed writer sets `campaign_version_id` / `campaign_step_id` to the
   provider campaign's serialised version at that moment (V1-OUT-95).
4. **`campaigns.status` gains no values**; launching / partially live / failed
   are derived from the provider-campaign rows. `ready` stays unused (noted in
   `DATABASE_ARCHITECTURE.md`).
5. **The suppression cascade the existing function runs is not Company-scoped
   for enrollments** — `20260831213321:274-283` updates `sequence_enrollments`
   by `person_id` alone. The extraction (§3.7) scopes through
   `campaign_memberships → campaigns.company_id` and carries a two-Company pgTAP
   case. Publish's migration 1 fixes the reason write first; Sending's
   migration 11 extracts the body and keeps that write.
6. **`messages.conversation_id` is `not null` and `conversations_ownership_check`
   requires company/role/candidacy unless `status = 'unmatched'`.** Every
   observation writer finds or creates the enrollment's conversation keyed on
   the provider thread id; the unattributed-reply writer creates an `unmatched`
   one (§3.6).
7. **The webhook payload carries no event id** (**observed**: `event_type`,
   `timestamp`, `campaign_id`, `campaign_name`, `lead_email`, `step`, `email_id`,
   …); the stable `id` exists only on the delivery log. One content-derived
   dedupe identity is therefore used by the route and by the reconcile's
   recovery from the log (§3.5).
8. **Reassign is a new enrollment, not a rewrite.** Requirements B9 rewrites
   `sending_inbox_id`; that would make the stop effect keyed on the enrollment id
   collide on a later stop. A reassign ends the old enrollment
   (`stopped` / `reassigned`) and creates a new one on the target mailbox with
   `reassigned_from_enrollment_id`; `sending_inbox_id` is then genuinely
   immutable and needs no trigger (§11).
9. **Launch does not push leads.** D2 names create → push → activate; with a
   cron that owns release every thirty minutes, an inline first push at launch is
   a second writer of the same ledger row. `launch-campaign-v1` performs
   create → activate; the first release is the next slot's (§11, review HIGH).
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
  (`arch-alignment.md` decision 4).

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
| I3  | `launch_state` moves only along `queued → creating → created → activating → live ↔ pausing/paused → resuming → live`, `→ stopped`; `failed` from any non-terminal; `missing` from `live`/`paused` | worker writers check the from-state and answer `stale` otherwise                                                                                                                                    |
| I4  | Each transition is a row: what was asked, of which provider campaign, by which intent, and where it is                                                                                            | `app.provider_campaign_transitions` (kind, step, state, failure code)                                                                                                                               |
| I5  | The provider campaign records `serialized_version_id` / `serialized_at` on every create/update; its limit fields are always set and never governing                                               | columns + a column comment (no boolean column — always true)                                                                                                                                        |
| I6  | The provider campaign id, once known, never changes; a missing campaign is never recreated                                                                                                        | `provider_mapping_id` set once (`object_type = 'campaign'`); `missing` is terminal for release                                                                                                      |

#### Persistence

**`app.provider_campaigns`:** `id`, `campaign_id`, `role_id`, `company_id`,
`sending_inbox_id`, `provider_connection_id`, `provider_mapping_id` (nullable
until created), `launch_state text` (check), `serialized_version_id uuid`
(FK `(serialized_version_id, campaign_id) → campaign_versions (id, campaign_id)`),
`serialized_at`, `last_reconciled_at`, `retired_at`, `lock_version`,
timestamps; comment: "limit fields are set to the provider's standard ceiling
at every create/update and never govern (S2)".

**`app.provider_campaign_transitions`:** `id`, `provider_campaign_id`,
`outbox_event_id` (the intent), `kind text` (`launch | join | pause | resume |
stop | halt | resume_sends`), `step text` (`create | serialise | activate |
pause`), `state text` (`pending | running | done | failed`), `failure_code`
(closed list §6), timestamps. **This row's id is the single-UUID subject of
every campaign-level effect**, so a second resume is a second row and a second
effect, and "failed at <step> for <mailbox>" is a query.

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

| Event                                           | `recordId`              | Appended by                                                                                     |
| ----------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------- |
| `provena/campaign.launch.requested.v1`          | `campaigns.id`          | `launch_campaign`                                                                               |
| `provena/campaign.pause.requested.v1`           | `campaigns.id`          | `pause_campaign` — every provider campaign of the Role                                          |
| `provena/campaign.resume.requested.v1`          | `campaigns.id`          | `resume_campaign` — every provider campaign of the Role                                         |
| `provena/campaign.stop.requested.v1`            | `campaigns.id`          | the Role archive command (Owner A) in the archive's transaction; the trigger appends nothing    |
| `provena/provider-campaign.join.requested.v1`   | `provider_campaigns.id` | `release-sends-v1` when a mailbox becomes ready after launch (M6)                               |
| `provena/provider-campaign.pause.requested.v1`  | `provider_campaigns.id` | `evaluate_mailbox_health` — a halt pauses **one** mailbox's provider campaign, never the Role's |
| `provena/provider-campaign.resume.requested.v1` | `provider_campaigns.id` | `resume_mailbox_sends`, only while `campaigns.status = launched`                                |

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
private.record_provider_campaign_created(p_transition_id, p_external_id, p_version_id)  -- mapping row; serialized_*; queued|creating → created
private.record_provider_campaign_transition(p_transition_id, p_step, p_state, p_failure_code)  -- and the launch_state it implies
private.list_provider_campaigns_for_reconcile(p_limit)
```

#### Background work — `launch-campaign-v1`

| Property    | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Triggers    | the five events above                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Concurrency | `[{ limit: 4 }, { key: "event.data.roleId", limit: 1 }]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Retries     | 8; retryable → `RetryAfterError("60s")`; `not_found` / `stale` → `NonRetriableError`; `record-exhausted` writes `failed` / `provider_unavailable`                                                                                                                                                                                                                                                                                                                                                                           |
| Steps       | `load-intent` → per transition row, `step.run("<transitionId>-create")` → `"-serialise"` (S3, no provider call) → `"-activate"`; or `"-pause"`; resume = `"-update"` (sequence + switches) → `"-activate"`. **On retry a step re-runs its effect**: the claim answers `completed` with the stored `externalId` and the step records; "skipped" applies only to a transition already `done`.                                                                                                                                 |
| Effects     | subject = **the transition row id**: `instantly_campaign_create`, `instantly_campaign_update`, `instantly_campaign_activate`, `instantly_campaign_pause`; the version id and target state go into the request fingerprint. Reconcile for create: by the stored provider id first; by name `provena:<campaignId>:<inboxId>` only when exactly one campaign carries it; more than one → `ambiguous`, operator settles (**observed:** same name twice creates two). Activate/pause reconcile by reading the campaign's status. |
| Order       | **create → activate.** No lead is pushed here (§1.3.9). The first release happens at the next slot of `release-sends-v1`; the Launch card reads "first batch at {time}" (screens SS3/SS5).                                                                                                                                                                                                                                                                                                                                  |

Stop (archive): pause each provider campaign, then the enrollment writer moves
every non-terminal enrollment to `stopped` / `role_archived` and cancels
executions. Join: create → activate for one provider campaign.

#### Transport and UI

`launchCampaignAction`, `pauseCampaignAction`, `resumeCampaignAction` keep their
shapes; Pause and Resume become buttons on the Launch card (M1).
`private.load_campaign_sending_state(actor, auth, p_role_id)` returns one row
per provider campaign (state, latest transition step/state/code, mailbox
address, serialised version number) merged into `OutreachSendingView`.

#### Testing

pgTAP (`44_provider_campaigns`): the state machine, `stale`, the partial
unique, both FKs, the trigger, intents and transitions per command, replay,
`raise_operator_task` widening. vitest (`apps/workflows`): every step against
the in-memory effect store and a fake port; failure at each step and retry
re-running the effect; takeover with two same-name campaigns → `ambiguous`.

---

### 3.2 — S2 · Release

**Responsibility.** The only writer of releases. Every slot, per releasable
mailbox: settle anything left pending, compute the remaining allowance under
the ledger lock, run the send-time check, create enrollments, push one bulk
add, settle by listing.

#### Domain model and invariants (pure, `packages/domain/src/sending/release.ts`)

```ts
allowance      = min(cap, rampStart + (sendingDayIndex − 1) × rampIncrement, providerReportedCap ?? ∞)
projected      = scheduled executions on the mailbox whose window-adjusted day = today
remaining      = max(0, allowance − projected − releasedToday)
batch          = min(remaining, queued.length, 30)
```

`sendingDayIndex` restarts after ≥ `ramp_restart_days` zero-send days;
`windowAdjustedDay` / `nextWindowOpening` are table-tested over `SendingPolicy`.
`chooseReleaseMailbox`: most remaining, then fewest non-terminal enrollments,
then least recently assigned.

| Id  | Invariant                                                                                              | Where enforced                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I7  | An enrollment names its mailbox and the column never changes                                           | `sending_inbox_id not null`; no update path exists (Reassign creates a new row, §1.3.8); pgTAP asserts a direct update is refused by an immutability-style trigger on that column |
| I8  | One non-terminal enrollment per member and channel                                                     | existing `sequence_enrollments_one_active_idx`                                                                                                                                    |
| I9  | Confirmed sends above the allowance are an overage only net of carry-over                              | ledger `carried_over_count`; `over_allowance` iff `sent_count − carried_over_count > allowance`                                                                                   |
| I10 | A member is released only with an `allowed` `contact_safety_checks (send)` row in the same transaction | `release_members` inserts both                                                                                                                                                    |
| I11 | An address is never a lead in two provider campaigns on one mailbox                                    | partial unique `(sending_inbox_id, contact_method_id) where status in (pending, active, stopping, paused)`                                                                        |
| I12 | `remaining` is computed once per slot, under the ledger row lock, by the database                      | `release_members` recomputes it `select … for update` on the ledger row and takes at most that many of the passed candidates                                                      |
| I13 | A `pending` enrollment is settled by the next release run or the next reconcile, never left            | `settle_pending_enrollments` (§ below) runs first in both                                                                                                                         |

#### Persistence

**`app.sending_policy` — add** (migration 8): `ramp_start` 10, `ramp_increment`
4, `ramp_restart_days` 7, `send_window_start` 08:00, `send_window_end` 16:00,
`send_time_zone` `America/Chicago`, `send_weekdays` `{1,2,3,4,5}`,
`release_interval_minutes` 30, `bounce_rate_halt` 0.0200, `complaint_rate_halt`
0.0010, `rate_minimum_sends` 50; **`inbox_daily_send_cap` set to 30** (D5).
The same migration's comment on `sending_inboxes.daily_cap` states it is the
provider's reported figure, display-only, and that release reads
`sending_policy` alone; `AGENTS.md` / `README.md` "fifteen" become "thirty" in
the same PR.

**`app.mailbox_send_ledger`:** `(sending_inbox_id, ledger_day date)` unique,
`company_id`, `allowance`, `sending_day_index`, `projected_follow_ups`,
`released_count`, `sent_count`, `carried_over_count`, `bounced_count`,
`complained_count`, `over_allowance`, `last_release_at`, `last_run_at`.

**`app.send_release_batches`:** `id`, `sending_inbox_id`, `provider_campaign_id`,
`ledger_day`, `run_id`, `member_count`, `state` (`pending | pushed | settled |
failed`), timestamps. **This row's id is the single-UUID subject of
`instantly_leads_add`.**

**`app.sequence_enrollments` — add** (migration 10): `company_id uuid not null`
(the table is empty), FK `(sending_inbox_id, company_id) →
sending_inboxes_id_company_key`, `sending_inbox_id uuid not null`,
`release_batch_id` (FK), `paused_reason text` (check `mailbox_unusable |
mailbox_health | replied_on_other_role`; non-null iff `paused`), `released_at`,
`provider_lead_external_id text` (the lead id — kept here, not in
`provider_object_mappings`, which is for one-per-object resources),
`reassigned_from_enrollment_id` (FK), `last_reconciled_at`; `stop_reason` check
(`manual | role_archived | suppressed | reassigned`). `idempotency_key` =
`release:<membership_id>:<batch_id>`.

**`app.contact_safety_checks`:** `checked_identifier_hashes_json =
[{kind, sha256}]` computed in SQL with `extensions.digest(normalised,
'sha256')`, unkeyed — Publish's convention (its migration 2), no TS helper;
pgTAP 45 pins the same fixture vectors as 37 and 39.

#### Worker functions

```
private.settle_pending_enrollments(p_sending_inbox_id, p_leads jsonb)  -- jsonb [{enrollment_id, external_id, accepted bool, code}] from a listing
  → per enrollment: accepted | rejected | already_settled | not_found
private.list_releasable_mailboxes(p_now)  -- releasable per V1-OUT-90; ledger inputs; queued/non-terminal counts; pending batches
private.release_members(p_sending_inbox_id, p_provider_campaign_id, p_candidate_member_ids uuid[], p_run_id, p_correlation_id)
  → (batch_id, member_id, outcome)  -- released | blocked_send_check | blocked_check_unavailable | no_first_name | not_queued | allowance_exhausted
  -- locks the ledger row for update, recomputes remaining, takes ≤ remaining candidates; inserts checks (send), enrollments (pending), the batch row;
  --   membership → enrolled; ledger released_count
private.record_lead_accepted(p_enrollment_id, p_external_id, p_step_dates timestamptz[])   -- pending → active; executions scheduled; transition_candidate published → in_sequence
private.record_lead_rejected(p_enrollment_id, p_code)   -- failed / lead_rejected | lead_duplicate; membership blocked / lead_rejected
```

The send-time check **calls Publish's SQL helpers, never re-ports them**:
`private.normalize_email` / `private.normalize_linkedin_url` on the member's
identifiers and `private.find_person_suppression(company_id, person_id,
normalised identifiers)` over `company_suppression_identifiers` +
`contact_safety_subjects` (locked `for update`), so there is one normal form in
SQL; a lock timeout or a missing subject row is `blocked` /
`send_check_unavailable`, fail closed.

#### Background work — `release-sends-v1`

| Property    | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Triggers    | `cron("TZ=America/Chicago */30 8-15 * * 1-5")`; exits at once if the stored window says closed                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Concurrency | `{ limit: 1 }` — the one release owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Retries     | 3; every step is idempotent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Steps       | `list-mailboxes` → per mailbox `step.run("settle-<inboxId>")` (list the campaign's leads, match `provena_enrollment_id`, `settle_pending_enrollments`) → `step.run("release-<inboxId>")`: `release_members` (transaction) → effect `instantly_leads_add` (subject = batch id; fingerprint = sorted enrollment ids; reconcile = list leads by campaign filtered to the batch's addresses) → list leads → `record_lead_accepted` / `record_lead_rejected` per member; `duplicated_leads > 0` is resolved by the listing, never by the count |
| Join        | a ready mailbox with no provider campaign → append `provider-campaign.join.requested.v1`; it enters rotation once `live`                                                                                                                                                                                                                                                                                                                                                                                                                  |

#### Testing

vitest (domain): the requirements' worked example verbatim; ramp restart; the
weekend; the 30 cap; mailbox ties. pgTAP (`45_sequence_release`):
`release_members` under a concurrent ledger lock (two sessions; the second gets
`allowance_exhausted`), every outcome, replay, `settle_pending_enrollments`
after a simulated crash, the immutable-column trigger, both partial uniques.
vitest (workflows): a run with a crash between add and settle, resumed by the
next run; a partial rejection; the closed window.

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

Bulk-add payload per lead: `email`, `first_name`, `last_name` if known,
`payload: { provena_enrollment_id }` — a plain custom field, not the effect tag.

---

### 3.4 — S4 · Provider adapter extension

`SendingCampaignPort` (`packages/application/src/sending-campaign-port.ts`),
composed beside `SendingInfrastructurePort` in
`apps/workflows/src/lib/sending-infrastructure.ts`, `null` without a key.
SDK names as shipped in `@instantlyai/sdk@1.0.0-beta.1`:

| Method                                                                               | SDK                                                      | Notes                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createCampaign`                                                                     | `campaigns.create`                                       | name `provena:<campaignId>:<inboxId>`; `email_list: [address]`; `sequences[0].steps` from S3; `stop_on_reply: true`; `link_tracking: false`; `open_tracking: false`; `insert_unsubscribe_header: false`; schedule from policy; `daily_limit` / `daily_max_leads` at the standard ceiling (**observed** unreadable when unset) |
| `updateCampaignSequence`                                                             | `campaigns.update`                                       | sequence + switches re-asserted; called only on paused campaigns                                                                                                                                                                                                                                                              |
| `activateCampaign` / `pauseCampaign`                                                 | `campaigns.activate` / `campaigns.pause`                 | status read back for reconcile (**observed** 1/2/3)                                                                                                                                                                                                                                                                           |
| `readCampaign` / `listCampaigns`                                                     | `campaigns.get` / `campaigns.listCampaign`               | reconcile by id, then by name                                                                                                                                                                                                                                                                                                 |
| `addLeads`                                                                           | `leads.bulkAdd`                                          | counts only (**observed**)                                                                                                                                                                                                                                                                                                    |
| `listLeads`                                                                          | `leads.list` (campaign + contacts filter)                | `status`, `status_summary.lastStep`, `email_reply_count`, `lt_interest_status`, `payload` (**observed**)                                                                                                                                                                                                                      |
| `stopLead`                                                                           | `leads.updateInterestStatus` (−1)                        | 202 (**observed**); `DELETE` is not wrapped (**observed** 400)                                                                                                                                                                                                                                                                |
| `createWebhook` / `listWebhooks` / `readWebhook` / `updateWebhook` / `resumeWebhook` | `webhooks.create` / `list` / `get` / `update` / `resume` | `all_events`, our `Authorization`; `list` is the create reconcile (by URL); `update` is the secret-rotation path. Owned by the `ensure-webhook` step (§3.9.0)                                                                                                                                                                 |
| `listWebhookDeliveries`                                                              | `webhookEvents.listWebhookEvent`                         | stable `id`, `status_code`, `success`, `retry_count`, `will_retry`, `retry_group_id`, `timestamp_next_retry` (**observed**); **no payload was observed** (`payload_keys: []`) — a lag detector, not a replay source                                                                                                           |
| `fetchInboundPage` (`ReplySyncPort.fetchPage`)                                       | `emails.listEmail` (inbound, by account, since cursor)   | the unattributed-reply poll and the reply belt                                                                                                                                                                                                                                                                                |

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
`sha256(event_type ‖ timestamp ‖ campaign_id ‖ lead_email ‖ step ‖ email_id)`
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

**`process-webhook-inbox-v1`** (the INNGEST doc's id): triggers
`provena/webhook.process.requested.v1` **and** `cron("*/1 * * * *")` recovery
scan over the existing scan-shaped `claim(batchSize, leaseSeconds)` so a
crashed claim is re-driven; `concurrency: [{ limit: 20 }, { key:
"event.data.providerConnectionId", limit: 4 }]` — the key exists because the
envelope above carries it; retries 8 on `planWebhookFailure`. One `step.run`:
claim → parse against `instantlyWebhookPayloadSchema`
(`packages/contracts/src/instantly-webhooks.ts`; names **observed**:
`email_sent`, `email_bounced`, `reply_received`,
`campaign_completed_for_lead_without_reply`, `campaign_completed`,
`lead_not_interested`, `test_event`; else `unknown_event`) → route. **Three
routes:** `campaign_completed` and `test_event` are `informational` — inbox
`succeeded`, tallied, no match attempted, no task; `unknown_event` — stored,
tallied, no match, no task; everything else → `find_enrollment_for_webhook(
campaign_id, lead_email, provena_enrollment_id)` → S6 writer → finalise; no
match → `unmatched` + operator task (`webhook_inbox` subject).

---

### 3.6 — S6 · Observations

Worker-only; **each locks the enrollment row `for update` first** and applies
only what the current state admits; `applied | duplicate | ignored_terminal |
not_found`. **Idempotency identity differs by fact:** a send is
`(enrollment_id, step_position)` — the **observed** `email_sent` payload
carries no message id (`event_type, timestamp, campaign_id, campaign_name,
lead_email, step`), only `reply_received` carries `email_id` — so
`record_send_confirmed` takes a nullable `p_external_message_id`, the outbound
`messages.external_message_id` and `message_delivery_events.external_event_id`
stay null from the webhook path, and the reconcile fills both from
`emails.listEmail` when it recovers the id; a reply and a bounce are keyed on
the message id they do carry, else on `(enrollment_id, step_position, kind)`.

**Conversations.** `private.ensure_enrollment_conversation(p_enrollment_id,
p_external_thread_id)` finds by `(provider_connection_id, external_thread_id)`
or creates one with company/role/candidacy/campaign from the enrollment,
`channel = email`, `status = open`. `record_unattributed_inbound` creates a
conversation with `status = 'unmatched'`, `provider_connection_id`, the thread
id and no ownership — the only shape the check admits.

```
private.record_send_confirmed(p_enrollment_id, p_step_position, p_external_message_id /* nullable */, p_external_thread_id /* nullable */, p_occurred_at, p_source, p_correlation_id)
  -- conversation; outbound messages row (sender_sending_inbox_id → has_sent, identity freeze); execution → sent with the provider campaign's
  --   serialized version/step; delivery event sent; ledger sent_count (+ carried_over_count when the release day ≠ ledger_day; over_allowance net);
  --   membership.first_sent_at once (S12 "contacted"); last step → completed_no_response, membership completed
private.record_hard_bounce(p_enrollment_id, p_external_message_id, p_occurred_at, p_source, p_correlation_id)
  -- bounce-before-sent (observed 6 s apart, may reorder): creates the outbound message/execution as sent first, then bounced;
  -- delivery event bounced; enrollment bounced; executions cancelled; ledger bounced_count; returns contact_method_id + membership_id
  -- the worker then calls Enrichment's invalidateContactMethodForBounce use case in the same step; both replay (duplicate / already_terminal) — tested as a pair
  -- after a Reassign the OLD lead can still bounce: the writer resolves the enrollment by provena_enrollment_id (the old row, terminal stopped/reassigned);
  --   it records the delivery event on that row and (a) if the bounced address is still the membership's selected_contact_method and the live enrollment
  --   uses the same address → applies the bounce to the live enrollment too and calls the invalidation use case; (b) if the membership has since selected
  --   another address → invalidates only the bounced contact_methods row through the use case (which answers selection_mismatch and leaves the member),
  --   logs, and does not touch membership status; a live enrollment is never blocked by a bounce on an address it is not sending to
private.record_reply(p_enrollment_id, p_external_message_id, p_external_thread_id, p_sender_address, p_subject, p_body_text, p_body_html, p_occurred_at, p_source, p_correlation_id)
  -- conversation; inbound message (address_differs when ≠ enrollment address); replies (unread, matched); enrollment replied; executions cancelled;
  --   membership completed; candidacy in_sequence|published → replied; other non-terminal enrollments of the person **at this Company**
  --   (memberships → campaigns.company_id) → paused / replied_on_other_role + one enrollment.stop intent each (pause the lead);
  --   one provena/reply.classify.requested.v1 row (envelope: standard ids + recordId = replies.message_id)
private.record_unattributed_inbound(p_sending_inbox_id, p_external_message_id, p_external_thread_id, p_sender_address, p_subject, p_body_text, p_body_html, p_occurred_at, p_correlation_id)
private.record_sequence_completed(p_enrollment_id, p_occurred_at, p_source)
private.record_spam_complaint(p_enrollment_id, p_external_message_id, p_occurred_at, p_source, p_correlation_id)   -- delivery event complained; ledger; then S7's command
private.record_stop_echo(p_enrollment_id, p_occurred_at)   -- lead_not_interested matching an in-flight stop → confirmation; else operator task
```

**Schema (migration 8):** `message_delivery_events_status_check` → `queued,
accepted, sent, delivered, bounced, failed, cancelled, complained`;
`campaign_memberships.first_sent_at`; `replies.address_differs`. The Roles
home "Contacted" read (B-A1-READ) is `private.load_role_contact_counts(actor,
auth, p_role_id)` over `first_sent_at` and non-terminal enrollments, migration 13.

---

### 3.7 — S7 · Suppression cascade

**Schema (migration 8):** `company_suppressions.reason` → `client_dnc, manual,
complaint, not_interested, other` (assert no row carries `unsubscribe` /
`bounce`).

**Shared body (migration 11):** `private.cascade_company_suppression(
p_company_id, p_person_id, p_suppression_id, p_correlation_id) →
(stopped_sequence_member_count, queued_provider_stop_count)` — the existing
column names. **Company-scoped:** memberships of the person on campaigns
whose `company_id = p_company_id` → `blocked` / `suppressed`; enrollments
joined through those memberships → `stopping` / `suppressed`; one
`provena/enrollment.stop.requested.v1` row per enrollment (`recordId` =
enrollment id). The Member-actor function is rewritten to call it, keeping
migration 1's reason write; pgTAP 46 keeps migration 36's assertions and adds
the two-Company case.

**Worker-callable command:** `private.apply_triggered_company_suppression(
p_provider_connection_id, p_company_id, p_person_id, p_contact_method_id,
p_reason, p_source_type, p_source_id, p_occurred_at, p_correlation_id)` →
`created | already_suppressed | identifiers_added | reactivated |
company_not_found | person_not_found | invalid_request` with the two counts;
`p_reason = complaint` only; replay on `p_source_id`; `actor_kind = 'provider'`;
`provena_worker` only.

**`stop-enrollment-v1`:** trigger `provena/enrollment.stop.requested.v1`;
`concurrency: key event.data.roleId, limit 2`; retries 8. Effect
`instantly_lead_stop`, **subject = the enrollment id** (one stop per enrollment
lifetime; a reassigned member's new enrollment has its own id); reconcile =
`listLeads` → `lt_interest_status`. Then `private.record_enrollment_stopped(
p_enrollment_id, p_to_status)` → `suppressed | stopped | paused` **only when
the lead reads `lt_interest_status = -1` or `status = 3`** (both **observed**
durable). Absence of a send never confirms; two reconciles without a read-back
→ `stop_unconfirmed` + operator task (`sequence_enrollment` subject).

---

### 3.8 — S8 · Health and Member controls

**Schema (migration 8):** `sending_inboxes.release_halted_at`,
`release_halt_reason` (`bounce_rate | complaint_rate`), `release_halted_rate`,
`release_resumed_by_member_id`.

**Worker:** `private.evaluate_mailbox_health(p_sending_inbox_id, p_now)` over
the trailing seven ledger rows (`sent ≥ rate_minimum_sends`): halt → columns
set, one transition row (`kind = halt`) and one
`provena/provider-campaign.pause.requested.v1` intent for **that mailbox's
provider campaign only** (never the campaign-level pause, which would stop
every mailbox of the Role), enrollments on the mailbox → `paused` /
`mailbox_health`, operator task (`sending_inbox`). Effect subject = the
transition id, as for every campaign-level effect.

**Member commands** (migration 13, `provena_web`):

```
private.stop_enrollment(actor, auth, p_enrollment_id, p_correlation_id)     → stopped | not_stoppable | not_found   -- stop intent
private.resume_enrollment(actor, auth, p_enrollment_id, p_correlation_id)   → resumed | mailbox_not_releasable | not_paused | not_found
private.reassign_enrollment(actor, auth, p_enrollment_id, p_target_inbox_id, p_acknowledged, p_correlation_id)
  → reassigned | acknowledgement_required | mailbox_not_releasable | not_paused_unusable | not_found
  -- old enrollment → stopped / reassigned (+ stop intent); new enrollment (pending, target mailbox, reassigned_from, released at the next slot by S2);
  -- lands in 13; the dialog ships disabled until the step-N observation (arch-alignment decision 8)
private.resume_mailbox_sends(actor, auth, p_sending_inbox_id, p_correlation_id)  → resumed | not_halted | not_found
  -- clears the halt; enrollments paused/mailbox_health → active; one transition (kind = resume_sends) and one
  --   provena/provider-campaign.resume.requested.v1 intent for this mailbox's provider campaign **only while campaigns.status = launched**,
  --   otherwise leaves the provider campaign paused with the campaign
```

**Readers:** `load_campaign_sending_state` (§3.1),
`private.load_mailbox_sending_block` (ledger today incl. carried-over, ramp
index, halt, rates), `private.load_member_sending_facets(actor, auth,
p_campaign_id)` (one row per member plus **one summary row carrying the
Role-scoped unmatched-reply count**, M4) implementing Publish's
`CampaignMemberSendingFacetPort` — **one row per member, projected from the
member's active enrollment**: the non-terminal one if any, else the most
recently terminal one by `completed_at`; a superseded row (`stopped` /
`reassigned`) is history and never projects while its successor exists, so a
reassigned member reads "Starting · adding to mike@…" then "In sequence · from
mike@", never the old mailbox — `private.load_role_contact_counts`, and
`load_sending_connection_summary` widened by **two** fields only: the webhook
state from `config_json` and the global unmatched count.

**Transport:** `sending-actions.ts` gains the four actions; `reassign-dialog.tsx`
and `resume-sends-dialog.tsx`; the sending block in `sending-setup-card.tsx`.

---

### 3.9 — S9 · Reconcile

**`reconcile-sending-v1`:** `cron("*/5 * * * *")` +
`provena/sending.reconcile.requested.v1`; `concurrency: 1`; retries 3; one
`step.run` with a 200 s budget, **per-step count caps** (50 provider campaigns,
200 leads, 100 inbound messages, 200 log deliveries) and cursors carried in
`integration_sync_cursors` so a long run resumes rather than restarts:

0. **Ensure the subscription** (runs only when `INSTANTLY_WEBHOOK_SECRET` is
   set). If `config_json.webhook.id` is null: effect `instantly_webhook_create`,
   **subject = the provider connection id** (one subscription per workspace,
   ever; a rotated secret is an `updateWebhook`, not a new create), reconcile =
   `listWebhooks` filtered to our URL
   `<WORKFLOWS_ORIGIN>/api/webhooks/instantly/<public_id>` — `WORKFLOWS_ORIGIN`
   is today read only by `packages/config/src/web-server.ts`; migration 12's
   env duty adds it to the worker schema in `workflows.ts` (required iff
   `INSTANTLY_WEBHOOK_SECRET`), with a note in `.env.example` — exactly
   one match adopts its id, more than one → `ambiguous`. On success
   `config_json.webhook = { schema_version: 1, id, url, status: "connected",
created_at }`. If the id is set: `readWebhook`; missing → the create path
   again is **not** taken automatically (a deleted subscription is an operator
   event) — `status: "missing"` + operator task; disabled → `resumeWebhook`
   (subject = the operator task id raised for this disablement) and
   `status: "disabled"`. This is the one-time setup: no script, no manual
   step in the dashboard; the first reconcile after the secret is configured
   creates it.
1. **Lag.** `listWebhookDeliveries` since the cursor
   (`resource_type = 'webhook_deliveries'`): deliveries with `success = false`
   whose `retry_group_id` is still retrying, or any delivery whose derived key
   is absent from `webhook_dedupe_keys` **if the log ever carries a payload**
   (unobserved, verify list) — found continuously for > 60 min →
   `config_json.webhook = { status: "lagging", lagging_since }`; none →
   `connected`, `last_event_at` = the newest successful delivery's timestamp.
   The log is a **detector only**; content is recovered in 3 and 4.
   **`status` on the row is never written here.**
2. **Settle.** `settle_pending_enrollments` for every batch in `pushed` (I13).
3. **Per provider campaign** (`readCampaign`; missing → `missing`, enrollments
   paused / `mailbox_unusable`, operator task): `listLeads` → recover sends
   (`lastStep` beyond Provena's), replies (`email_reply_count > 0` with none
   recorded → `fetchInboundPage` for that address → `record_reply`), stop
   confirmations (`lt_interest_status = -1` / `status = 3`), message ids for
   sends recorded without one (`emails.listEmail` by account and address fills
   `external_message_id` / `external_event_id`), and the belt: an active lead
   whose person is suppressed at this Company → stop intent + operator task.
4. **Inbound belt.** `fetchInboundPage` per mailbox
   (`resource_type = 'sending_inbox_inbound:<inbox id>'`, 15-minute overlap);
   attributed but missing → `record_reply`; unattributed →
   `record_unattributed_inbound`.
5. **Health.** `evaluate_mailbox_health` per touched mailbox.

---

## 4. How it all connects

| #   | What happens                                                                                                                                                                                           | System   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1   | Launch: gates, `launched`, one provider campaign + transition per ready mailbox, one intent. No provider call.                                                                                         | S1       |
| 2   | `launch-campaign-v1`: create (effect on the transition id) → serialise → activate. Card SS3 → SS5 "first batch at 14:30".                                                                              | S1 S3 S4 |
| 3   | Next slot, `release-sends-v1`: settle, `release_members` under the ledger lock, one bulk add per mailbox (effect on the batch id), settle by listing. Candidacies → `in_sequence`.                     | S2       |
| 4   | Instantly sends; `email_sent` → route → inbox (content key) → `process-webhook-inbox-v1` → `record_send_confirmed` (conversation, message, execution with the version in force, ledger, contacted).    | S5 S6    |
| 5   | Reply → `record_reply`; the reconcile confirms the provider stopped the lead by read-back. Other Roles' enrollments at this Company paused.                                                            | S6 S9    |
| 6   | Hard bounce → `record_hard_bounce` + Enrichment's use case. Complaint → `record_spam_complaint` → `apply_triggered_company_suppression` → Company-scoped cascade → `stop-enrollment-v1`.               | S6 S7    |
| 7   | Last step sent, no reply → `completed_no_response`; runway falls; late publishes queue and release under the same cap.                                                                                 | S6 S2    |
| 8   | Pause → intent → paused; edit; Save, mark reviewed & resume (with the diff, after the campaign-sequences PR) → resume intent → update + activate; in-flight leads receive the new copy (**observed**). | S1 S3    |
| 9   | A later mailbox reaches `ready` → join intent from the release run → create + activate → rotation.                                                                                                     | S2 S1    |
| 10  | Rates cross a limit → halt → pause intent → members `paused/mailbox_health`; a Member presses Resume sends.                                                                                            | S8 S1    |

**Seams** (`arch-alignment.md` §2–3): Publish owns `blocked_reason`, the
Members table and `CampaignMemberSendingFacetPort` (Sending's repository
implements it); Enrichment owns the invalidation use case (Sending calls it,
never the SQL); Triage consumes `replies` and `reply.classify`; the
campaign-sequences PR (`feat(outreach): show the re-tick diff before
resuming`, strings, V1-OUT-34 exception) merges before migration 9 is
demonstrated; Owner A's archive intent before 13.

---

## 5. Migrations, in order

Timestamps are minted by `db:migration:new` in merge order; these are rows
8–13 of `arch-alignment.md` §1. Obligations O1–O19 (campaign-sequences
architecture §3.1) apply to each. `MAX_SCHEMA_REVISION` bumps every time;
`WORKER_MIN` at 12; `WEB_MIN` at 13; `01/02/03` catalogue literals at 8, 9, 10.
pgTAP numbers are unique across the three projects.

| #   | Migration                                       | Contents                                                                                                                                                                                                                                                                     | Depends   | pgTAP  |
| --- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------ |
| 8   | `sending_policy_and_ledger`                     | `sending_policy` +11 columns, cap → 30, `current_sending_policy()` widened; `mailbox_send_ledger`; `sending_inboxes.release_halt*`; `campaign_memberships.first_sent_at`; `replies.address_differs`; delivery-status and suppression-reason check rewrites                   | 1         | 43     |
| 9   | `provider_campaigns_and_launch_intents`         | `provider_campaigns`, `provider_campaign_transitions` + trigger; `launch_campaign` re-created on 3's text; `pause_/resume_campaign` replaced; transition writers; `load_campaign_sending_state`; `raise_operator_task` widened                                               | 3, 8      | 44     |
| 10  | `sequence_release`                              | `sequence_enrollments` + `company_id`, `sending_inbox_id`, `paused_reason`, `released_at`, `provider_lead_external_id`, `reassigned_from_enrollment_id`, `release_batch_id`, checks, partial uniques, column-immutability trigger; `send_release_batches`; release functions | 9         | 45     |
| 11  | `suppression_cascade_and_triggered_suppression` | `cascade_company_suppression` (Company-scoped); Member-actor function rewritten to call it; `apply_triggered_company_suppression`; `record_enrollment_stopped`                                                                                                               | 1, 10     | 46     |
| 12  | `webhook_intake_and_observations`               | `provider_connections.public_id`; accept/claim/complete/fail; `find_enrollment_for_webhook`; `ensure_enrollment_conversation`; the S6 writers                                                                                                                                | 7, 10, 11 | 47, 48 |
| 13  | `sending_member_controls_and_reads`             | the four Member commands; `evaluate_mailbox_health`; `load_mailbox_sending_block`; `load_member_sending_facets` (+ Role-scoped unmatched count); `load_role_contact_counts`; `load_sending_connection_summary` widened (two fields)                                          | 12        | 49     |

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
| Crash between bulk add and settle                | batch `pushed`; enrollments `pending`                                                     | settled first thing next run / reconcile by listing                               | SS30 briefly                      |
| Lead invalid / duplicate                         | enrollment `failed`; member `blocked` / `lead_rejected`                                   | by listing, not counts                                                            | SS40                              |
| Ledger row contended                             | `allowance_exhausted` for the loser                                                       | next slot                                                                         | —                                 |
| Carry-over from a late slot                      | ledger `carried_over_count`; **no** overage                                               | —                                                                                 | SS23 released / sent / carried    |
| Sends net of carry-over above allowance          | `over_allowance`; task (`mailbox_send_ledger`)                                            | —                                                                                 | "over"                            |
| Receiver down < 1 h / ≥ 1 h                      | nothing lost / `config_json.webhook.status = lagging`                                     | provider retry / content recovered from lead, email and campaign reads (§3.9.3–4) | — / Settings "lagging"            |
| Subscription never created / deleted at provider | `config_json.webhook.id` null / `status = missing`                                        | `ensure-webhook` creates once; a deletion raises a task, never auto-recreates     | Settings                          |
| Subscription disabled                            | `config_json.webhook.status = disabled`                                                   | resume effect; task                                                               | Settings                          |
| Unknown event / no enrollment match              | inbox `succeeded` + `unknown_event` / `unmatched`; task                                   | nothing mutates                                                                   | —                                 |
| Bounce before sent                               | message + execution created `sent` then `bounced`                                         | —                                                                                 | Publish's bounce copy             |
| Stop not read back after two reconciles          | `stopping` + `stop_unconfirmed`; task                                                     | keeps reading; never confirms by absence                                          | SS36                              |
| Invalidation mismatch (not `already_terminal`)   | `bounced`; task                                                                           | address invalidated regardless                                                    | Publish copy / Status unavailable |
| Resume sends while campaign paused               | halt cleared; provider campaign stays paused                                              | no intent                                                                         | SS8                               |
| Role archived                                    | `archived`; enrollments `stopped` / `role_archived` once the command's intent is consumed | pause effects                                                                     | SS15                              |

---

## 7. How each layer is tested

| Layer               | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| pgTAP `43`–`49`     | Every outcome, replay and `stale`; the state machine; both new FKs; the immutable-column trigger; `release_members` under two sessions; settle after a crash; the send-time check blocking and failing closed; ordering (`sent` after `replied`, bounce before sent, bounce after reply); the Company-scoped cascade with two Companies; `apply_triggered_company_suppression` replay; conversation creation incl. `unmatched`; halt/resume incl. resume-while-paused; privilege matrix; each suite creates its own rows |
| vitest domain       | Allowance/ramp/window tables (the worked example); carry-over arithmetic; mailbox choice; facet map; delay conversion; `deriveInstantlyDeliveryKey` stability across route and log payload shapes; `decideWebhookProcessing` per observed name                                                                                                                                                                                                                                                                           |
| vitest application  | `serializeProviderCampaign` fixed points, refusals and the `== preview` fixture; release, settle, webhook router, reconcile use cases over fakes; the bounce pair replay                                                                                                                                                                                                                                                                                                                                                 |
| vitest integrations | Each adapter method against spike fixtures through the injected `fetchApi` with the real SDK names; error classification                                                                                                                                                                                                                                                                                                                                                                                                 |
| vitest workflows    | Each function step-by-step; retry re-running an effect after `completed`; the route order 503→404→401→413→400→2xx with duplicate 2xx; the recovery scan                                                                                                                                                                                                                                                                                                                                                                  |
| Playwright          | SS1–SS16, the sending block, facets in Publish's table, both dialogs, keyboard/axe, narrow viewport                                                                                                                                                                                                                                                                                                                                                                                                                      |

No test calls Instantly.

---

## 8. How this decomposes

| Order | Coherent outcome                                                                             | Stand-alone because                                         |
| ----- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1     | Wave 0: `SendingCampaignPort` + adapter over fixtures; release math; facet map; delivery key | pure                                                        |
| 2     | Migration 8: policy, ledger, checks                                                          | schema + pgTAP; nothing sends                               |
| 3     | Migration 9 + `launch-campaign-v1` + Launch card states                                      | a Role launches to an empty provider campaign; pause/resume |
| 4     | Migration 10 + `release-sends-v1` + facet read (light)                                       | members go out under the cap; first real send gated         |
| 5     | Migration 11 + `stop-enrollment-v1`                                                          | after Publish's 1 and 10                                    |
| 6     | Migration 12 + route + `process-webhook-inbox-v1` + observations                             | after Enrichment's 7 and 11                                 |
| 7     | `reconcile-sending-v1`                                                                       | over 4–6                                                    |
| 8     | Migration 13 + controls, dialogs, reads, Settings additions                                  | read-mostly                                                 |

---

## 9. Rollout, rollback, risks

**Rollout gates** (plan-level): R1 pilot domain ordered and one mailbox
`ready`; `INSTANTLY_WEBHOOK_SECRET` set and a `test_event` captured through
the route in staging; a closed-window zero-release run observed; an explicit
"go" for the first launch on a Role whose members are operator-owned
addresses; a separate recorded approval before any real candidate.

**Rollback.** Pause every Role's campaign through `pause_campaign` (or a
runbook-approved hosted command that appends the same intent) — never a data
change by migration; in an emergency pause the workspace campaigns from
Instantly's dashboard first. Ledger and enrollments are history. Migrations
are additive; the two check rewrites revert only while no `complained` /
`complaint` row exists.

**Risks.** Provider pacing (4.5–7 h for 30) against the eight-hour window —
carry-over is visible, not an overage. Reassign's provider behaviour is
unobserved — the dialog ships disabled. The complaint event's name and shape
are unobserved — unknown events never mutate. Two slices touch the cascade —
migrations 1 and 11 are ordered, one final body. Hosted pgTAP runs against
live staging — every suite creates its own rows. Reconcile budget at scale —
caps and carried cursors.

---

## 10. Open questions

1. **Reconcile cadence.** Five minutes with a 60-minute lag judgement
   (review agrees); fall back to fifteen if rate limits bite.
2. **Bulk-add size.** One call per mailbox per slot, ≤ 30 leads.
3. **First release.** ~~Inline at launch~~ — **reversed**: the cron owns it
   (§1.3.9); D2's "push leads" step is the next slot.
4. **Reassign at step N.** Unobserved. `reassign_enrollment` lands in 13; the
   dialog stays disabled until the pilot observation; the product owner
   confirms "restart at step 1, acknowledged" as the fallback.
5. **`campaigns.status = 'ready'`.** Unused; noted in
   `DATABASE_ARCHITECTURE.md`.
6. **Provider campaign name.** `provena:<campaignId>:<inboxId>`; reconcile by
   id first, by name only when unique.
7. **Inbox payload retention.** 30 days; dedupe keys 7 days.
8. **`OutreachSendPort.send`.** Declared, unimplemented, reserved for Triage.
9. **Stop confirmation.** ~~By absence of send~~ — **reversed**: read-back
   only (`lt_interest_status = -1` or `status = 3`); absence escalates.
10. **Complaint event name.** `all_events` subscription; routed once observed;
    a registry test proves an unknown name never mutates.
11. **Delivery-log payload.** ~~`provider_delivery_id` column~~ — **dropped**:
    the log carried no payload on the spike, so the column would record
    nothing useful. "Does `GET /webhook-events` ever expose a payload?" joins
    the verify list; if it does, the content key applies to it and the log
    becomes a second intake, not a different identity.

---

## 11. Divergence register

Where this architecture departs from the requirements or a decision, and why.

| #   | Source                                                                       | Architecture                                                                               | Kind                                                                                      |
| --- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| 1   | D2 / requirements V1-OUT-70, A2: launch = create → push → activate           | create → activate; the cron owns every push (one writer of the ledger; settle path exists) | **Amendment** — review HIGH; owner to confirm                                             |
| 2   | Requirements B9: Reassign rewrites `sending_inbox_id`                        | Reassign ends the enrollment and creates a new one; the column is immutable                | **Amendment** — effect identity (one UUID)                                                |
| 3   | Requirements V1-OUT-82, §4·F3, Q9 draft: stop confirmed by absence           | read-back only                                                                             | **Amendment** — review; observed status lag                                               |
| 4   | Requirements C8/I9: any sends above allowance is an overage                  | overage net of `carried_over_count`                                                        | **Refinement** — requirements C10 already says carry-over is not a second day's allowance |
| 5   | Requirements V1-OUT-79/G2: dedupe by Instantly's event id when carried       | content-derived key always; the log id recorded, never an identity                         | **Correction** — the payload carries no id                                                |
| 6   | Requirements §1.3.6 (draft 1): `reconciliationTag` carries the enrollment id | tag is per effect; `provena_enrollment_id` is a plain lead field                           | **Correction** — `provider-effect.ts`                                                     |
| 7   | Requirements V1-OUT-80: connection row reads `degraded` for webhooks         | webhook state in `config_json`; `status` is the probe's                                    | **Alignment** decision 4                                                                  |
| 8   | Requirements V1-OUT-93 "observed" blank-subject threading                    | **inferred**; confirmed on the pilot                                                       | **Relabel**                                                                               |
| 9   | Requirements §4·B facet row "Fix name"                                       | no action (already an erratum in screens)                                                  | —                                                                                         |
| 10  | INNGEST doc: `accept_webhook_event` on `provena_web`                         | worker role, route in `apps/workflows`; both docs amended                                  | **Decision** P1-6                                                                         |
