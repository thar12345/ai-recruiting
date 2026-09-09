# Understanding brief: Role sending infrastructure and the Instantly integration

Updated for SND-06 on 2026-09-08. Every claim below was
checked in code, migrations or pgTAP; docs are cited only for status lines and
decisions. LIVE means reads/writes PostgreSQL or reaches a provider today.
Campaign sequence persistence/drafting is covered by the sibling brief
`campaigns-and-sequences.md` and only referenced here where the launch gate or
extension points depend on it.

## 0. One-paragraph state

Setting up a Role's sending is LIVE end to end: `private.setup_role_sending` writes
a `requested` domain, 1–3 mailboxes and one outbox row; `dispatch-outbox-v1` publishes
it; `provision-role-sending-v1` places a real, paid Google done-for-you order at
Instantly inside a durable provider effect (`instantly_dfy_order`), and
`reconcile-provider-v1` polls Instantly every 15 minutes to write warm-up state,
configure each new mailbox once, and carry identity edits. The launch gate
creates durable preparation intent. `launch-campaign-v1` pins copy, sender and
mailbox inputs, creates or reconciles one inactive Instantly campaign per ready
mailbox, and the join sweep admits a later-ready mailbox without relaunch. It
receives no lead-add or activation capability, so **nothing sends**. Final
activation remains SND-07-owned.

## 1. Data model

### Tables (baseline `20260830020852_create_v1_product_schema_baseline.sql`, evolved by the migrations in §1.4)

**`app.sending_domains`** — `id`, `company_id`, `role_id` (NOT NULL, added `20260902004107`),
`domain_name citext` (globally UNIQUE, `sending_domains_domain_name_key` — a retired
name stays claimed), `status app.domain_status`, `ordered_at`,
`provisioning_started_at`, `safe_to_send_at`, `failure_code`, `retired_at`,
`provider_connection_id`, `provider_mapping_id`, `created_by_member_id`.
Constraints: `sending_domains_retired_check` (retired ⇒ `retired_at`),
`sending_domains_mapping_connection_check`. Partial unique index
`sending_domains_one_live_per_role_idx (role_id) where retired_at is null`
(`20260904050000`, replaced `sending_domains_one_per_role_key`). Trigger
`sending_domains_role_company_check` → `private.assert_domain_role_company()`
(domain's Company must equal Role's Company).

**`app.sending_inboxes`** — `id`, `sending_domain_id`, `company_id`, `local_part`
(free text since `20260901213257`; the function-name FK from `20260831071531` was
dropped), `email citext` UNIQUE, `first_name`, `last_name` (`20260903031043`; replaced
`sender_display_name`), `title` (`20260904070000`, required — `sending_inboxes_title_check`;
`signature_text` dropped), `warmup_status app.inbox_warmup_status`, `warmup_enabled`,
`warmup_started_at`, `warmup_health_score` (0–100), `warmup_sent_count`,
`warmup_inbox_count` (sample counts, `20260903045345`), `slow_ramp_enabled` (default true,
written true explicitly by setup), `safe_to_send_at` (projection, never read by a gate),
`daily_cap` (nullable, **provider-reported, display-only** since `20260901205459`),
`provider_reported_daily_cap`, `health_status text` (label, default `'unknown'`),
`last_health_sync_at`, `provider_connection_id`, `provider_mapping_id`, `retired_at`.
Checks: `sending_inboxes_warmup_clock_check` (`warmup_started_at` required unless
`not_started|failed|retired`), `sending_inboxes_safe_to_send_derivation_check`,
`sending_inboxes_health_score_check`, `sending_inboxes_daily_cap_check (daily_cap > 0)`.
Triggers: `sending_inboxes_domain_limit_check` (deferrable constraint trigger →
`private.assert_domain_inbox_limit()`, ≤3 non-retired per domain);
`sending_inboxes_freeze_sent_identity` (`before update of first_name,last_name,title` →
`private.freeze_sent_sender_identity()`, refuses once any `app.messages.sender_sending_inbox_id`
points at the mailbox). Index `sending_inboxes_domain_warmup_idx`.

**`app.sending_policy`** — singleton (`id boolean = true`), renamed from
`sending_warmup_policy` in `20260902004107`. Columns `minimum_warmup_hours` (seeded **96**),
`minimum_health_score` (seeded **70**), `inbox_daily_send_cap` (seeded **15**, check 1–1000,
comment: "nothing enforces it yet because nothing sends yet"), `updated_by_member_id`,
`updated_at`. Read via `private.current_sending_policy()` → `(minimum_warmup_hours,
minimum_health_score, inbox_daily_send_cap)`. No UI or command edits it; a change is a
migration.

**Global connection row** — `app.provider_connections` with
`provider='instantly', scope_type='global', scope_key='global'`, `status app.connection_status`
(`pending|connected|degraded|disconnected|revoked`), `last_health_check_at`,
`last_error_code`, `credential_secret_ref` (unused — key lives in env), `config_json`,
`capabilities_json`. **Not seeded**: created by the first
`private.record_provider_connection_probe` (the seed was removed because the backup drill
duplicated it). `private.record_sending_domain_ordered` raises `55000 "The global Instantly
connection has not been probed yet."` if it is absent — so the reconciler must have run
once before an order can be recorded.

**`app.provider_object_mappings`** — `(provider_connection_id, object_type, external_id)`
unique; `(provider_connection_id, internal_type, internal_id, object_type)` unique.
Sending uses `object_type='dfy_domain'/internal_type='sending_domain'` (external id = the
domain name) and `object_type='email_account'/internal_type='sending_inbox'` (external id
= the address). No campaign/lead mapping rows exist yet.

**`app.idempotency_records`** — `(scope, idempotency_key)` unique, `request_hash`,
`status processing|completed|failed`, `response_json`, `started_at`, `expires_at`. This is
the provider-effect store (§4.4); scope `provider_effect:instantly`.

**`app.outbox_events`** — `event_type`, `payload_json` (immutable via trigger
`outbox_events_intent_immutable`), `idempotency_key` UNIQUE (the intent's identity),
`status app.work_status`, claim/lease columns. Sending appends two event types (§2).

**Campaign tables that already anticipate sending** — `app.campaigns` (`status
app.campaign_status = draft|ready|launched|paused|archived`, `current_version_id`,
`launched_version_id`, `client_reviewed_version_id/_by_member_id/_at`, `lock_version`,
`launched_at`; checks `campaigns_launch_check`, `campaigns_launch_requires_client_review_check`
(launched/paused ⇒ `client_reviewed_version_id = launched_version_id`),
`campaigns_role_id_key` one per Role); `app.campaign_versions`; `app.campaign_steps`;
**`app.campaign_publication_batches`**, **`app.campaign_memberships`**
(`status app.campaign_member_status = pending_enrichment|email_eligible|linkedin_only|blocked|enrolled|completed`,
`selected_contact_method_id`, `personalized_hook`), **`app.sequence_enrollments`**
(`status app.sequence_status = pending|active|stopping|paused|completed_no_response|replied|bounced|suppressed|stopped|failed`,
`provider_connection_id`, `provider_mapping_id`, `idempotency_key` unique per connection,
one active per membership+channel), **`app.sequence_step_executions`** (`status
scheduled|sent|delivered|bounced|cancelled|failed`, `provider_accepted_at`, `message_id`,
`attempt_number`), **`app.messages`** (`sender_sending_inbox_id`, `external_message_id`
unique per connection+channel, `direction`, `channel`), **`app.message_delivery_events`**
(`status queued|accepted|sent|delivered|bounced|failed|cancelled|unsubscribed`,
`external_event_id` unique per connection, `webhook_inbox_id`), **`app.replies`**,
**`app.webhook_inbox`** / **`app.webhook_dedupe_keys`** (claim/lease, `payload_sha256`,
`signature_verified_at`, `external_event_id` or `dedupe_key` exactly one). All of these
exist as default-deny tables with **no protected function writing them** — no
`private.*webhook*`, enrollment, publication or delivery function exists in any migration.

### 1.2 Enums and allowed transitions

`app.domain_status`: `requested → provisioning → warming → ready`, plus `failed`, `retired`.
Written by: setup (`requested`), `record_sending_domain_ordered` (`requested→provisioning`,
only from `requested`), `record_sending_inbox_observation` (monotonic forward only —
compares enum ordinal, `provisioning|warming|ready`, sets `provisioning_started_at` once),
`record_sending_domain_failed` (`→failed` with `failure_code`), `retire_role_sending`
(`→retired`). Domain enum order is lifecycle order and the observation writer relies on it.

`app.inbox_warmup_status`: `not_started|warming|ready|paused|failed|retired`. Written by:
setup/add (`not_started`), `record_sending_inbox_observation` (provider status mapped by
`projectInboxObservation`, then **`ready` is decided by Provena**: `warming` becomes
`ready` iff `private.inbox_warmup_is_ready(...)`; a provider `ready`-looking state with the
gate shut is stored as `warming`; a retired row is never touched),
`record_sending_inbox_order_failed` (`→failed`, `health_status = failure_code`),
`retire_role_sending` (`→retired`).

`app.campaign_status`: `draft → launched ↔ paused`, `→ archived` (trigger).
`launch_campaign` moves `draft|ready → launched`; `pause_campaign` `launched → paused`;
`resume_campaign` `paused → launched` (updates `launched_version_id` and the three review
columns in one statement); `roles_archive_stops_campaign` (`after update of status on
app.roles`, `20260902004107`) → `private.stop_campaign_on_role_archive()` sets `archived`
and leaves domain/mailboxes attached. No command archives a Role yet.

### 1.3 RLS / grants pattern

Every product table is RLS-on, default-deny, backup-role-read-only. All access is through
`security definer` functions in `private` with `set search_path = ''`; each migration
`revoke all ... from public, anon, authenticated, service_role, authenticator,
supabase_auth_admin, provena_web, provena_worker, provena_backup` then grants execute to
exactly one runtime role: **`provena_web`** for Member-facing commands/readers (every
one takes `p_actor_member_id, p_actor_auth_user_id` and checks an active Member pair, returning
zero rows / `actor_forbidden` otherwise), **`provena_worker`** for the sync/provisioning
functions (no actor args). Each migration appends `app.schema_revisions`.

### 1.4 Migration spine (sending only, in order)

`20260831071531_activate_sending_infrastructure_readiness` (policy row, readiness fns,
`launch_campaign` v1, function-name FK) → `20260901010242/011636` (inbox↔Role assignment,
later removed) → `20260901205459_provider_reported_daily_cap` (cap becomes provider-owned;
`sending_account_types` dropped) → `20260901213257_free_inbox_local_parts` →
`20260902004107_role_owned_sending` (Role owns domain; ≤3 mailboxes; `sending_policy` +
`inbox_daily_send_cap`; archive trigger; `setup_role_sending`) →
`20260902043251_freeze_sent_sender_identity` → `20260903000639_generalize_outbox_dispatch`
(`claim_outbox_events` takes an event-type list; `raise_operator_task`) →
`20260903022653_provider_effect_store` → `20260903031043_mailbox_person_name` →
`20260903045345_instantly_warmup_sync` → `20260903064156_instantly_provisioning` →
`20260904040000_add_role_sending_mailbox` → `20260904050000_sending_card_commands` →
`20260904060000_sending_connection_summary` → `20260904070000_mailbox_title` →
`20260904080000_launch_gate_requires_sequence` → (campaign slice `20260904100000`–`150000`
redefines `launch_campaign` and `load_role_outreach_summary`).

pgTAP: `08_sending_infrastructure_readiness` (41), `11_sending_inbox_assignment` (covers
`roles_archive_stops_campaign`), `22_instantly_warmup_sync` (63), `23_instantly_provisioning`
(51), `25_add_role_sending_mailbox` (38), `26_sending_card_commands` (44),
`27_sending_connection_summary` (14), `28_mailbox_title` (29), `29_launch_gate_requires_sequence`
(30). Hosted deploys run pgTAP against the live staging DB, so suites must establish
their own preconditions (bit the team once: `reconcile-provider-v1` had created the
connection row).

## 2. Protected functions

All Member-facing commands: `actor_forbidden` if the pair is not an active Member;
`invalid_request` on null/blank inputs; audit row in `app.audit_events`; no provider call.

| Function (current definition)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Inputs                                                                          | Writes                                                                                                                                                                                                                     | Outcomes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Idempotency / outbox                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.setup_role_sending(actor, auth, p_role_id, p_domain_name citext, p_inboxes jsonb, p_idempotency_key, p_correlation_id)` (`20260904080000`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `p_inboxes` = 1–3 of `{localPart, firstName, lastName, title}` (each ≤60 chars) | domain `requested` + `ordered_at`; mailboxes `not_started`, `warmup_enabled=true`, `slow_ramp_enabled=true`; `app.campaigns` row `draft` **only if none exists, with no version**; outbox row; audit `role_sending.set_up` | `set_up`, `already_set_up`, `role_not_found`, `role_already_set_up`, `inbox_required`, `too_many_inboxes`, `domain_already_ordered`, `invalid_request`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Replay keyed on `outbox_events.idempotency_key`; appends `provena/role-sending.setup.requested.v1` (`aggregate_type='sending_domain'`, `recordId`=domain id)                                                                                                                                                                                                                                                                                                                                                                                              |
| `private.add_role_sending_mailbox(actor, auth, p_role_id, p_local_part citext, first, last, title, p_idempotency_key, p_correlation_id)` (`20260904070000`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | one person                                                                      | mailbox `not_started`; outbox row; audit                                                                                                                                                                                   | `added`, `domain_not_ready` (domain must be `provisioning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | warming                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ready`, live), `too_many_inboxes`(≥3 live),`local_part_taken`, `role_not_found`, `invalid_request` | Replay on outbox key; appends `provena/role-sending.mailbox.requested.v1` (`recordId`=inbox id). Locks the domain row `for update`. |
| `private.update_sending_inbox_identity(actor, auth, p_sending_inbox_id, first, last, title, p_correlation_id)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | —                                                                               | first/last/title; audit                                                                                                                                                                                                    | `updated` (also when unchanged), `inbox_not_found`, `already_sent` (checked before the trigger would raise)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | No outbox row: the reconciler carries the edit to the provider (`instantly_mailbox_identity` effect)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `private.retire_role_sending(actor, auth, p_role_id, p_correlation_id)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | —                                                                               | all live mailboxes `retired`/`retired_at`, domain `retired`; audit; returns retired mailbox people as jsonb so the dialog can prefill                                                                                      | `retired`, `nothing_to_retire`, `has_sent` (any `app.messages` from the domain), `campaign_live` (campaign `launched                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | paused`), `role_not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | No outbox row; nothing at the provider is cancelled (a refused order has nothing to cancel)        |
| `private.launch_campaign(actor, auth, p_campaign_id, p_expected_lock_version, p_correlation_id)` (`20260904100000`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | —                                                                               | `campaigns.status='launched'`, `launched_version_id=current_version_id`, `launched_at`, `lock_version+1`; audit `campaign.launched`                                                                                        | `launched`, `blocked` + `unmet_gates text[]`, `conflict`, `already_launched`, `campaign_archived`, `campaign_not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | **Appends no outbox row and reaches no provider.** Gates (in `packages/domain` `campaignLaunchGates` order): `sequence_version` (`private.campaign_sequence_is_sendable`), `sending_inbox`, `warmup_not_started`, `warmup_time_floor`, `warmup_health_unknown`, `warmup_health`, `inbox_unusable`, `client_review`, `published_members` (count of `app.campaign_memberships` — currently always 0 because nothing publishes, so **launch is unreachable in the product today**). Returns `effective_daily_cap = inbox_daily_send_cap × sendable inboxes`. |
| `private.pause_campaign` / `private.resume_campaign` / `private.set_campaign_client_review` (`20260904120000`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | lock version, expected version id                                               | status/review pointers                                                                                                                                                                                                     | `paused`/`not_launched`; `resumed`/`not_paused`/`sequence_not_sendable`/`client_review_required`; `campaign_live`, `sequence_not_sendable`, `conflict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | No outbox rows. Pausing "stops nothing that was running".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `private.check_sending_domain_availability(...)` (`20260831071531`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | domain name                                                                     | reads own rows                                                                                                                                                                                                             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | **Exists, adapted, no caller.** The dialog asks Instantly instead. Open finding: wire or remove.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Readers (`provena_web`): `private.load_role_outreach_summary(actor, auth, p_role_id)` (Role/Company identity, live domain, campaign pointers incl. `client_reviewed_version_id`, `campaign_sequence_sendable`, `published_member_count`, the three policy values); `private.load_sending_inboxes(actor, auth, p_sending_domain_id)` (per mailbox: names, title, warm-up operands, sample counts, `safe_to_send_at`, `health_status`, `last_health_sync_at`, `provider_reported_daily_cap`); `private.load_company_sending_infrastructure(actor, auth, p_company_id)` (Company register, `holding_role_id/title`); `private.load_sending_connection_summary(actor, auth, p_provider)` (global row status/time/error + mailbox counts by warm-up state across all Roles, `retired_at is null`; returns `pending` when no row; only `'instantly'` answers). |
| Worker-only (`provena_worker`): `private.list_sending_inboxes_for_provider_sync(p_limit 1–100)` (live mailboxes on live domains in `requested                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | provisioning                                                                    | warming                                                                                                                                                                                                                    | ready`, oldest sync first, with `has_sent`, `provider_mapping_id`, first/last/title); `private.load_provider_connection_status(p_provider)`; `private.record_provider_connection_probe(p_provider, p_status, p_error_code)`(upserts the global row; never overwrites`revoked`); `private.record_sending_inbox_observation(inbox_id, warmup_status, health_status, warmup_started_at, health_score, sent_count, inbox_count, provider_reported_daily_cap, slow_ramp_enabled, setup_pending, observed_at)`→`(inbox_status, domain_status)`; `private.record_sending_inbox_provisioned(inbox_id, p_external_id)`(mapping keyed by the mailbox's own address; idempotent);`private.load_role_sending_intent(p_sending_domain_id)`/`private.load_role_sending_mailbox_intent(p_sending_inbox_id)`(order contents; domain returned in every status);`private.sending_order_failure_code_is_known`; `private.record_sending_domain_ordered(domain_id, p_external_id)` (→`provisioning`, mapping `dfy_domain`; requires probed global connection; refuses a different external id or a domain not `requested`); `private.record_sending_domain_failed(domain_id, code)`; `private.record_sending_inbox_order_failed(inbox_id, code)`. Plus the generic `private.claim_outbox_events(batch_size, lease_seconds=300, worker_id, claim_token, dispatchable_event_types text[])`, `mark_outbox_published`, `fail_outbox_event`, `raise_operator_task`, and the effect store `private.claim_provider_effect(scope, key, fingerprint, lease_seconds)`→`claimed | in_flight                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | expired_claim                                                                                      | completed                                                                                                                           | failed_permanently | fingerprint_conflict`, `complete_provider_effect`, `fail_provider_effect`, `mark_provider_effect_ambiguous`, `release_provider_effect`. |

Failure codes (closed list, `private.sending_order_failure_code_is_known` and
`packages/domain/src/outreach-setup.ts` `sendingFailureCodes`): `domain_unavailable`,
`domain_restricted`, `domain_invalid`, `mailbox_invalid` (CPL-fixable → card offers
"retire and replace"), `payment_failed`, `provider_not_configured`, `provider_unavailable`
(Provena-ops → no action). `classifySendingFailure` maps unknown/null to `provena_ops`.

## 3. Instantly adapter — `packages/integrations/src/outreach/instantly/`

Built on the official `@instantlyai/sdk@1.0.0-beta.1` (V2 API, bearer key). Composition
root `createInstantlySendingInfrastructure({apiKey, fetchApi, telemetry, now?})` in
`index.ts` (`server-only`) implements **`SendingInfrastructurePort`**
(`packages/application/src/sending-infrastructure-port.ts`). Key is injected; the package
never reads config. `apps/workflows/src/lib/sending-infrastructure.ts` is the only reader
of `config.instantlyApiKey` (`INSTANTLY_API_KEY`, optional in
`packages/config/src/internal/runtime-env.ts`). The SND-06 campaign port is
`null` unless that key exists and the independent, nonsecret
`SND06_INACTIVE_CAMPAIGN_ENABLED` value is exactly `1`; absent, blank, `0`, or
unparseable values stay off. A disabled consumer leaves launch intent pending
for explicit replay after enablement rather than terminally failing it.
Provisioning and warm-up ports remain key-only.

### 3.1 The nine SDK calls (twelve port methods)

| Port method               | SDK call / endpoint                                                                               | File          | Notes                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `probe`                   | `workspaceBilling.getWorkspacePlanDetails` (`GET /workspace-billing/plan-details`)                | `billing.ts`  | side-effect-free; `capabilities = ["read_mailboxes","warmup"]` (+`"order"` when `subscriptions.outreach.product_id` non-null); price not read                                          |
| `checkDomainAvailability` | `dfyEmailAccountOrders.checkDomainsAvailability` (`POST /dfy-email-account-orders/domains/check`) | `orders.ts`   | → `{available}` or `{available:false, reason:"taken"                                                                                                                                   | "restricted"}`                                                                             |
| `suggestSimilarDomains`   | `dfyEmailAccountOrders.generateSimilarDomains`                                                    | `orders.ts`   | used only when taken                                                                                                                                                                   |
| `simulateDomainOrder`     | `dfyEmailAccountOrders.create` with `simulation:true`                                             | `orders.ts`   | body `{items:[{domain, email_provider: 1 (google)                                                                                                                                      | 2 (airmail), accounts:[{email_address_prefix, first_name, last_name}]}], order_type: "dfy" | "extra_accounts", simulation}`; **no price crosses the port** |
| `placeDomainOrder`        | same, `simulation:false`                                                                          | `orders.ts`   | **paid, irreversible**; provider returns no order id — confirmation is by listing                                                                                                      |
| `listOrderedDomains`      | `dfyEmailAccountOrders.list` (paged 100, ≤20 pages else `provider_list_exceeded_page_limit`)      | `orders.ts`   | reconciliation for domain order                                                                                                                                                        |
| `listOrderedAccounts`     | `dfyEmailAccountOrders.listAccounts(with_passwords:false)`                                        | `orders.ts`   | reconciliation for extra-accounts order                                                                                                                                                |
| `readMailboxes`           | `accounts.get(email)` **one call per address**                                                    | `accounts.ts` | maps `status`, `warmup_status` ints, `stat_warmup_score`, `timestamp_warmup_start`, `setup_pending`, `enable_slow_ramp`, `daily_limit` (display only)                                  |
| `readWarmupAnalytics`     | `accounts.getWarmupAnalytics({emails})`                                                           | `accounts.ts` | `aggregate_data[email].{health_score, sent, received, landed_inbox, landed_spam}`; **the gate's health operand is this `health_score`** (decision 2026-09-02), not `stat_warmup_score` |
| `configureMailbox`        | `accounts.update(email, patch)`                                                                   | `accounts.ts` | PATCH carries only `first_name`, `last_name`, `enable_slow_ramp`. **Deliberately no path for `daily_limit` or `signature`.**                                                           |
| `enableWarmup`            | `accounts.enableWarmupFor({emails})` → background job id                                          | `accounts.ts` | polled, not fire-and-forget                                                                                                                                                            |
| `readBackgroundJob`       | `backgroundJobs.get(id)`                                                                          | `jobs.ts`     | `pending                                                                                                                                                                               | in_progress                                                                                | succeeded                                                     | failed | draining | paused | cancelled` |

**Not wrapped (verified by grep):** campaigns (create/update/activate/pause), leads
(bulk add, interest status, PATCH), emails/reply, webhooks (create/list/event-types),
unibox, blocklists, account delete/pause. `daily_limit` is read-only by design.

### 3.2 Schemas, error mapping, retry

- `schemas.ts`: Zod `looseObject`s for every response read (`planDetailsSchema`,
  `domainCheckSchema`, `similarDomainsSchema`, `dfyOrderResponseSchema`
  (`order_placed`, `order_is_valid`, `order_error`, `invalid_accounts[].{email,reason}`,
  `checkout_required`, counts), `orderedDomainsPageSchema`, `orderedAccountsPageSchema`,
  `accountSchema`, `warmupAnalyticsSchema`, `backgroundJobSchema`). Prices/cards/passwords
  never named, so dropped. `parseResponse` failure → `ProviderCallError("provider_response_malformed", invalid_request)`.
- `mapping.ts`: `mapOrderError` (`unavailable_domains→domain_unavailable`,
  `blacklist_domains→domain_restricted`, `invalid_domains|invalid_forwarding_domains→domain_invalid`,
  `invalid_accounts→mailbox_invalid`, `payment_failed`, `provider_unavailable`, others →
  `unsupported`), `mapMailboxRejectionReason` ("last name is required" → `last_name_required`
  …), `mapAccountStatus`, `mapWarmupStatus` (ints → `active|banned|paused|spam_folder_unknown|suspended`),
  `mapBackgroundJobStatus`. Unknown enum values are tallied (`UnknownEnumTally`) and
  surfaced in telemetry, never thrown.
- `client.ts` `withProviderCall`: SDK `ResponseError` → `ProviderCallError("provider_http_<status>")`
  classified by `classifyProviderHttpStatus` in `../execution.ts` (`408/425/5xx→transient
retryable`, `429→rate_limited retryable` with `Retry-After`, `401/403→unauthorized`,
  `409→conflict`, other 4xx→`invalid_request`). `RequiredError` → `provider_request_invalid`.
  `FetchError`/abort/socket → rethrown → **`ambiguous`** (`provider_call_deadline_exceeded`
  or `provider_call_failed_unclassified`).
- `callProviderWithDeadline` enforces `context.deadline` with an `AbortSignal`
  (10 s interactive route, 30 s worker calls). **No adapter-level retry, no rate limiter,
  no backoff**: retries are Inngest's (`RetryAfterError` 60 s in the provisioner) and
  the sync simply moves on. The only rate-limit accommodation is behavioural: the domain
  check fires on blur, never per keystroke ("thirty domain checks a minute").
- `telemetry.ts`: one event per call — method token, outcome, code, HTTP bucket,
  duration bucket, unknown-enum count, correlation id. Never a name, address, domain or
  body. Every call outcome is `SendingInfrastructureCallOutcome<T> = {accepted, value} |
{rejected, errorCode, kind, retryable} | {ambiguous, reasonCode}`.
- Fixtures: `packages/integrations/test/fixtures/instantly/*.json` (14; `*-documented.json`
  are hand-written from OpenAPI and must not be cited as observed).
  `instantly-fixtures.test.ts` enforces synthetic names / `example.invalid` / no card digits.

## 4. Workers — `apps/workflows`

Registered in `apps/workflows/src/app/api/inngest/route.ts` (client id `provena-workflows`,
`maxDuration 300`). Inngest `4.18.1`. Database handle created per request with
`runtime: "worker"`.

### 4.1 `dispatch-outbox-v1` (`inngest/outbox-dispatcher.ts`)

Triggers: `provena/outbox.scan.requested.v1` + cron `*/1 * * * *`; `concurrency: 1`,
`retries: 8`. One `step.run("dispatch-outbox-batch")` loops `claim_outbox_events(batch 50,
lease 300, eventTypes: genericOutboxEventNames)` until empty or 200 s. `genericOutboxEventNames`
(`packages/contracts/src/outbox-events.ts`) = every registered name minus the A2/A3/A4 sets,
so it owns `provena/role-sending.setup.requested.v1`, `provena/role-sending.mailbox.requested.v1`,
`provena/campaign-copy.draft.requested.v1`, `provena/provider-command.execute.requested.v1`,
`provena/provider.reconcile.requested.v1`, `provena/webhook.process.requested.v1`,
`provena/outbox.scan.requested.v1`. Inngest event id = outbox UUID. **No web-side `after()`
wake** (`apps/web` has no Inngest dependency; decided 2026-09-02) — one-minute latency.

### 4.2 `provision-role-sending-v1` (`inngest/provision-role-sending.ts`)

Triggers: both role-sending events; `retries: 8`; `concurrency: [{limit:4},{key:"event.data.roleId", limit:1}]`.
Validates `event.data` against `roleSendingSetupRequestedEnvelopeSchema` /
`roleSendingMailboxRequestedEnvelopeSchema` (`@provena/contracts`), `NonRetriableError`
on failure. Steps: `load-intent` (worker-only intent loaders; persists only statuses/counts),
`order` (runs `provisionRoleSending` / `provisionRoleSendingMailbox` from
`packages/application/src/provision-role-sending.ts`; a `retry` outcome throws
`RetryAfterError(..., "60s")` while `attempt < 8`), `record-retries-exhausted` (writes
`provider_unavailable` as the stored failure). `blocked` → `NonRetriableError` after an
operator task. Without a key: `provider_not_configured` failure written to the row.

Inside the effect (application layer): effect name `instantly_dfy_order` or
`instantly_extra_accounts_order`, subject = the **outbox event id**, identity
`v1|<effect>|<outboxEventId>` (`deriveProviderEffectIdentity`, `packages/domain/src/provider-effect.ts`),
scope `provider_effect:instantly`, lease 300 s, deadline 30 s per call. Perform =
`checkDomainAvailability` → `simulateDomainOrder` → `placeDomainOrder` (availability and
simulation deliberately run _inside_ the claim). Reconcile (after `expired_claim`/ambiguous)
= `listOrderedDomains` / `listOrderedAccounts` and look for the domain/address with
`cancelledAt === null`. Domain success → `record_sending_domain_ordered(domain, domainName)`
(status `provisioning`, mapping `dfy_domain`). **Extra-accounts success records nothing**
(`recordOrdered: async () => null`): the new mailbox stays `not_started` with no mapping
until `reconcile-provider-v1` observes it by address and `configureOnce` writes
`record_sending_inbox_provisioned`. Refuses before any call: mailbox count outside 1–3 (`invariant_violation`),
blank names, domain not orderable. Every result is a `ProvisionRoleSendingResult`
(`ordered|already_handled|failed|retry|ambiguous|blocked|not_found`).

### 4.3 `reconcile-provider-v1` (`inngest/reconcile-provider.ts`)

Triggers: `provena/provider.reconcile.requested.v1` + cron `*/15 * * * *`; `concurrency: 1`,
`retries: 8`; one `step.run("sync-sending-infrastructure")`, 200 s budget, batch 100.
`syncSendingInfrastructure` (`packages/application/src/sync-sending-infrastructure.ts`):

1. No port → `record_provider_connection_probe('instantly','disconnected','provider_not_configured')`, stop.
2. `probe` → `connected` / `degraded` (retryable rejection) / `disconnected` (definite); written to the global row.
3. `list_sending_inboxes_for_provider_sync(100)`; per chunk `readMailboxes` + `readWarmupAnalytics`
   (a 401 stops the run).
4. Per mailbox `projectInboxObservation` (`packages/domain/src/warmup-observation.ts`) →
   `record_sending_inbox_observation`. `setup_pending` holds the domain at `provisioning`;
   `banned|suspended → failed`; account error → `paused` with health label; `ready` is never
   produced by the projection — the store decides it from the policy.
5. If `provider_mapping_id is null && !setupPending` → effect `instantly_mailbox_configure`
   (`configureMailbox{first,last,slowRamp:true}` → `enableWarmup` → poll `readBackgroundJob`
   up to ~10 s) → `record_sending_inbox_provisioned`. Runs **once** per mailbox (effect store).
6. Else if `!hasSent && identityDiffers(stored, observed)` → effect `instantly_mailbox_identity`
   keyed on `identityHash` (subject derived from `mailbox-identity`) → `configureMailbox{first,last}`.
   Title is never sent (Instantly has no field for it; the closing is composed in the body).
   Counts returned: `probed, listed, observed, configured, identityPatched, skipped, failed, ambiguous`.

Ports: **`SendingSyncStore`** (`packages/application/src/sending-sync-store.ts`:
`listMailboxesForSync`, `loadConnectionStatus`, `recordConnectionProbe`,
`recordObservation`, `recordProvisioned`) implemented by
`packages/database/src/sending-sync-repository.ts` (`sendingSyncStoreFor(database)`);
`ProvisioningDatabaseStore` by `provisioning-repository.ts`; `ProviderIdempotencyPort`
by `provider-effect-repository.ts` (`providerIdempotencyFor`); `OperatorAlertPort`
(`app.operator_tasks`).

### 4.4 Durable provider effects (`packages/application/src/provider-effects.ts`)

`executeProviderEffect({idempotency}, {fingerprint, perform, reconcile, resourceType}, {leaseSeconds, now})`
→ `accepted|confirmed|in_flight|reconciled_absent|ambiguous|failed|blocked`. Claim outcomes
map 1:1 onto `private.claim_provider_effect`. `expired_claim` is a takeover that reconciles
before performing; `ambiguous` is marked and **never released** (an operator settles it).
This is the only duplicate-order protection because Instantly documents no idempotency key.
Testkit has an in-memory `ProviderIdempotencyPort` fake sharing a conformance suite.

### 4.5 `POST /api/internal/sending-orders` (`app/api/internal/sending-orders/route.ts`)

`runtime nodejs`, `maxDuration 15`, body ≤8 KiB, `Cache-Control: no-store`. Auth:
`bearerTokenMatches(authorization, config.internalServiceToken)` — SHA-256 both sides then
`timingSafeEqual` (`lib/bearer-token.ts`); 401 on mismatch, 503 if config fails to load.
Request `sendingOrderRequestSchema` (`packages/contracts/src/sending-orders.ts`):
`{mode:"domain", domainName}` or `{mode:"simulate", domainName, product, mailboxes[]}`.
Responses: `available | restricted | taken{suggestions} | valid | invalid{reason, mailboxReasons} |
unverified{reason: not_configured|provider_unavailable|rate_limited}`. 10 s provider
deadline. **Never places an order, never returns a price** (strict response schema refuses
one). Web client `apps/web/src/lib/workflows/sending-orders-client.ts`
(`requestSendingOrderCheck`, 4 s timeout, `WORKFLOWS_INTERNAL_BASE_URL` +
`INTERNAL_SERVICE_TOKEN` from `@provena/config/web-server`) never throws — any failure is
`unverified/provider_unavailable`, and the Server Action lets the order through with a note.

## 5. Web UI — `apps/web`

Route `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/outreach/page.tsx` loads
`loadOutreachSendingData` (`features/outreach/sending-setup-data.ts` →
`loadRoleOutreachSetup` in `packages/database/src/outreach-sending-repository.ts` →
`load_role_outreach_summary` + `load_sending_inboxes`) and `loadCampaignSequenceData`
in parallel; each is a union `ready|not_found|unavailable` so the two halves fail independently.
`features/roles/components/outreach-screen.tsx` composes the cards.

| Surface                                                                                                                                                                                        | Component                                                                                                                                                          | Live?                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Sending setup card (domain line, ordering/provisioning/warming/ready/needsAttention summary, per-mailbox cards with warm-up progress, health, `safe to send from`, provider cap, last checked) | `components/sending-setup-card.tsx`, view model `sending-view-model.ts` (uses `evaluateInboxWarmupGate`, `warmupTimeProgress`, `deriveSendingDomainState`)         | LIVE                                                                                                       |
| Setup Sending dialog (domain field with on-blur `checkSendingDomainAction`; 1–3 `mailbox-fields.tsx` rows; submit → simulate → `setup_role_sending`)                                           | `components/setup-sending-dialog.tsx`                                                                                                                              | LIVE (provider check only when key configured)                                                             |
| Add mailbox / Edit mailbox / Retire                                                                                                                                                            | `add-mailbox-dialog.tsx`, `edit-mailbox-dialog.tsx`, retire button in setup card                                                                                   | LIVE                                                                                                       |
| Launch card (preparation gates, Launch button, live/paused state, `effective_daily_cap`)                                                                                                       | `components/launch-card.tsx`, `launch-unavailable-card.tsx`                                                                                                        | LIVE read; public Launch/Pause/Resume fail closed until the release runtime and recovery path are deployed |
| Sequence card / preview / history / client review / pause                                                                                                                                      | `sequence-*.tsx`, `client-review-section.tsx`, `pause-campaign-form.tsx`                                                                                           | LIVE (see sibling brief)                                                                                   |
| Members card, Publish dialog, suppression dialog on the tab                                                                                                                                    | inline in `outreach-screen.tsx`                                                                                                                                    | **fixture-backed placeholders** (`placeholderStateFor`)                                                    |
| Company page sending register                                                                                                                                                                  | `features/companies/components/company-sending-register.tsx` via `company-page-data.ts` → `company-overview-repository.ts` → `load_company_sending_infrastructure` | LIVE, read-only                                                                                            |
| Settings Instantly card                                                                                                                                                                        | `features/settings/settings-connection-data.ts` → `sending-connection-repository.ts` → `load_sending_connection_summary('instantly')`                              | LIVE ("Not configured" when no row); HeyReach/Slack cards are constants                                    |

Server Actions (`features/outreach/sending-actions.ts`, `"use server"`): `checkSendingDomainAction`,
`setupRoleSendingAction` (simulate first, then write; `revalidatePath('/roles/{id}/outreach')`),
`addRoleSendingMailboxAction`, `updateSendingInboxIdentityAction`, `retireRoleSendingAction`,
`launchCampaignAction`. All call `requireActiveMember()` and Zod-parse input; outcomes map to
message keys in `apps/web/messages/en.json` under `Product.Outreach.sending.*` (207 keys:
`domain.states/failures`, `summary.*`, `inbox.*`, `order.*`, `addMailbox.*`, `launch.*`
incl. `gatesLegend`, `editMailbox.*` incl. `frozenExplanation`, `retire.*`),
`Product.Company.infrastructure.*` (11), `Product.Settings.connections.*` (statuses,
reasons, `mailboxes.*`, `instantly`). E2E: `apps/web/e2e/outreach-sending.spec.ts`
(fresh → order → warming → warmed → published → live states, provisioning/failure states,
add/edit/retire) seeds rows directly as `provena_migrator` via `outreach-fixture.ts` — so the
"published"/"live" states it renders are seeded, not reachable through the product.

## 6. Warm-up readiness, cap, and what is NOT enforced

- **Gate** = `private.inbox_warmup_is_ready(warmup_started_at, warmup_health_score,
minimum_warmup_hours, minimum_health_score, now)`: started AND score known AND
  `now ≥ started + 96h` AND `score ≥ 70`. Mirrored by `evaluateInboxWarmupGate` in
  `packages/domain/src/inbox-warmup.ts` (adds failure codes `inbox_warmup_not_started`,
  `inbox_warmup_time_floor_unmet`, `inbox_warmup_health_unknown`,
  `inbox_warmup_health_below_threshold`). Unknown score ≠ passing.
- **"Safe to send from"** = `private.inbox_safe_to_send_at(warmup_started_at, minimum_warmup_hours)`
  = `warmup_started_at + 96h`; stored on `sending_inboxes.safe_to_send_at` by the observation
  writer and never read back by any gate. `warmup_started_at` comes from Instantly's
  `timestamp_warmup_start`; the score from analytics `health_score`.
- **70 is a placeholder** chosen for coherence (comment in `20260831071531`); the plan
  expects it to move onto the first real series (R1). Instantly's own guidance is 2–3
  weeks and health > 90; PRD V1-OUT-27 deliberately rejects the timing half.
- **15/day** lives in `sending_policy.inbox_daily_send_cap`; surfaced as
  `effective_daily_cap` on the launch card and `policy_inbox_daily_send_cap` in readers.
  **Nothing enforces it** (nothing sends), and it is **never written to Instantly** — the
  provider's `daily_limit` is read into `provider_reported_daily_cap`/`daily_cap` for display.
  Slow ramp is requested (`enable_slow_ramp: true` in `configureMailbox`).
- **Not built / not enforced (verified):** no send; no lead push; no Instantly campaign
  creation/activation; no webhook route, secret (`INSTANTLY_WEBHOOK_SECRET` appears nowhere
  in config) or `private.accept_webhook_event`; no reply/bounce/unsubscribe ingestion; no
  stop-on-reply; no `campaign_memberships`/`sequence_enrollments`/`sequence_step_executions`
  writer; no publication; no contact enrichment; no per-send `check_contact_safety`; no
  daily-cap accounting; no Role archive command; no cancellation of a placed Instantly
  order; `launch_campaign` changes status only. `OutreachSendPort` / `ReplySyncPort`
  (`packages/application/src/outreach-ports.ts`) are declared with **no adapter**.
  `packages/application/src/webhook-inbox.ts` (`acceptWebhookDelivery`, claim/process
  plan) and `packages/domain/src/webhook-inbox.ts` exist as pure application/domain code
  with **no database port implementation and no route**.

## 7. Documents: status lines, decisions, open questions

- `docs/plans/sending-infrastructure-completion.md` — `Active`, owner Tharsihan,
  verified base `eae383e` 2026-09-03, "32 tickets in six milestones". Progress log ends at
  `9242917` (B3 closed: staging deploy green, 13 Inngest functions, real probe `probed:1`).
  Decided 2026-09-02: dialog-time availability via internal route; explicit ambiguous
  effect state; first/last name per mailbox with free local part; drop Provena's `daily_cap`
  (later re-added as policy); gate on analytics `health_score`; Google DFY for the pilot;
  keep 70 and review after R1; allow submit when unverified; web `after()` wake deferred.
  Non-goals: sending any email, publication, enrichment, member gate, reply webhooks,
  webhook inbox, `INSTANTLY_WEBHOOK_SECRET`, Triage ingress. Remaining gates (per
  `~/code/provena/notes/2026-09-02-sending-infrastructure/wave0-status.md`): PRO-33 B4
  simulated ordering, PRO-32 R1 first real paid order, PRO-35 B5 CPL journey, PRO-36 F1
  archive — all need Tharsihan. Staging has an `all:all` key that should be replaced by a
  scoped one.
- `docs/plans/engineer-b-provider-spike-decisions.md` — `Draft`, verified `c1ca6be`
  2026-09-02. P3 superseded by the completion plan. **P4 (campaign draft, webhook ingress,
  existing-thread reply) never ran.** Open decisions relevant to sending: webhooks entitled
  on Hyper Growth? (event-types endpoint answers 200; no subscription/delivery observed);
  V1-TRI-13 alternate-address resume (`PATCH /leads/{id}` cannot change email — manual
  fallback or paused campaign, never a local "resumed"); health threshold value.
- `docs/INTEGRATION_API_READINESS.md` — mixed dossier, Instantly section verified
  2026-09-02. Observed: plan Hyper Growth `pid_hg_v1`, DFY entitled with default payment
  method, quote $15/domain/yr + $5/mailbox/mo for Google, blank `last_name` rejects the
  whole order, no rate-limit headers on 200s, no idempotency key on any relevant endpoint,
  webhook event-types returns 18 types. Documented-only (never observed): account fields,
  warm-up analytics per email, background job, extra_accounts order, campaign schema, bulk
  lead add (≤1,000, needs exactly one campaign/list target, email required), interest-status
  202, `POST /emails/reply`, webhook body (`timestamp, event_type, workspace, campaign,
lead?, email?, step?, variant?`), **no HMAC / signed delivery id / universal delivery id
  documented**, webhook auto-disables after repeated failures, 3-day activity retention,
  guide vs OpenAPI drift on event names. Friday acceptance for Instantly is unmet on every
  campaign/webhook/reply row.
- `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` — status line names `provision-role-sending-v1`
  and `reconcile-provider-v1` as implemented; "Webhook inbox, Slack, outreach sends … are
  still targets" (updated 2026-09-05). Target registry rows not yet built:
  `provena/publication.enrich.requested.v1` (Campaign Publication Batch),
  `provena/provider-command.execute.requested.v1` (registered in contracts but no consumer),
  `provena/reply.classify.requested.v1`, `provena/webhook.process.requested.v1` (registered,
  no consumer), `provena/recovery.scan.requested.v1`. Target functions:
  `process-webhook-inbox-v1` (8 retries, 4/connection, 20 total), `enrich-publication-v1`,
  `execute-provider-command-v1` (8 retries, 20 total, 1 per Candidacy, 2 per connection),
  `classify-reply-v1`. Rules: fresh `check_contact_safety` immediately before every outbound
  provider command; suppression before stop command; reconciliation of Instantly
  replies/bounces/send status every 5 minutes with 15-minute overlap; callbacks never trusted
  as complete; webhook route = raw bytes once, constant-time auth, derive delivery id or HMAC
  digest, `private.accept_webhook_event` (does not exist yet), `after()` wake.
- ADRs: `0003-provider-credential-storage`, `0005-transactional-outbox-dispatch` govern.
- Contradictions found: (a) the AGENTS.md copy shown to this session predates `main` —
  at HEAD AGENTS.md/README already describe the campaign slice, so read them from disk;
  (b) `docs/plans/sending-infrastructure-completion.md` "Current evidence" table still says
  setup creates a "first version" — since `20260904080000` setup opens **no** version
  (`current_version_id` stays null); (c) memory note `sending-model-final-decisions` records
  two reversals (Role holds up to three mailboxes; Provena's 15/day cap is stored again) —
  code agrees with the reversal, not the original 2026-09-01 line; (d) the first sending
  migration (`20260831071531`) and its comments still describe function-named mailboxes and
  a `sending_account_types` ceiling — both were reversed within days (`20260901213257`,
  `20260901205459`), so read the latest definition of any object, not its first; (e) the
  Inngest doc's
  `ProviderCallContext` sample has `signal`; the real type
  (`packages/application/src/outreach-ports.ts`) has `reconciliationTag` and no `signal`.

## 8. Extension points for a Sending project (push campaign + leads, receive replies/bounces)

**What already fits and should be reused**

- **Outbox → Inngest → effect pattern.** Add event names to `OutboxEventName` and
  `outboxEventRegistry` in `packages/contracts/src/outbox-events.ts` (envelope is IDs only:
  `recordId` = the publication batch / enrollment / provider-command row). The generic lane
  claims them automatically. Consumer template: `provision-role-sending.ts` (parse envelope,
  `load-intent` step, `order` step with `RetryAfterError`, exhausted step). The plan's
  intended names are `provena/publication.enrich.requested.v1` and
  `provena/provider-command.execute.requested.v1` (already registered, unconsumed).
- **Durable provider effects** (`executeProviderEffect`, `private.claim_provider_effect`):
  every campaign create, lead push, stop, and reply send must run inside one, keyed on the
  durable row (`v1|instantly_campaign_create|<campaignId>`, `v1|instantly_leads_add|<batchId>`…),
  with a `reconcile` that lists the provider resource — the same shape as
  `reconcileDomainOrder`. Add resource types beside `dfy_domain`/`email_account`.
- **Adapter shape.** Extend `SendingInfrastructurePort` or (cleaner) implement the declared
  **`OutreachSendPort`** (`send`, `stop`, `reconcile`, `probe`) and **`ReplySyncPort`**
  (`fetchPage` with cursor/overlap) in `packages/application/src/outreach-ports.ts`, with
  `OutreachProvider = "instantly"` already in `packages/domain/src/provider-effect.ts`.
  New files under `packages/integrations/src/outreach/instantly/` (`campaigns.ts`, `leads.ts`,
  `webhooks.ts`, `emails.ts`) reuse `createInstantlyCallRunner`, `parseResponse`,
  `withProviderCall`, telemetry and the `UnknownEnumTally`; add call names to
  `sendingInfrastructureCallNames` (or a sibling map) because telemetry allowlists them.
  `OutreachSendRequest` carries the body — it must stay off events/logs exactly as
  `DomainOrderRequest` does (`describeOutreachSendRequest` already exists).
- **Tables that anticipate it** (all empty, all default-deny, no functions):
  `campaign_publication_batches` (idempotency per campaign), `campaign_memberships`
  (member status incl. `email_eligible|linkedin_only|blocked`), `sequence_enrollments`
  (per-connection idempotency key, `provider_mapping_id` for the Instantly lead id,
  `stop_reason`), `sequence_step_executions`, `messages` (`sender_sending_inbox_id` is what
  the identity-freeze trigger and `has_sent` checks read — **writing outbound messages here
  is what turns on "mailbox has sent" everywhere**), `message_delivery_events`
  (`external_event_id` unique per connection), `replies`, `webhook_inbox`,
  `webhook_dedupe_keys`, `provider_object_mappings` (campaign/lead ids), `contact_methods`,
  `contact_safety_checks`. `campaigns.launched_version_id` pins the copy to push;
  `launched|paused` is already what `retire_role_sending` and `set_campaign_client_review`
  refuse on.
- **Application/domain code already written for webhooks with no adapter:**
  `packages/application/src/webhook-inbox.ts` (`acceptWebhookDelivery` with
  `dedupeKey`/`externalEventId`/`signatureVerifiedAt`, claim/process/failure plan) and
  `packages/domain/src/webhook-inbox.ts`. A route in `apps/workflows` (like
  `sending-orders/route.ts`: bounded body, constant-time bearer compare) plus
  `private.accept_webhook_event` and `process-webhook-inbox-v1` complete it. Instantly gives
  no HMAC — auth is a caller-chosen header value; dedupe must be a content fingerprint.
- **Config:** add optional `INSTANTLY_WEBHOOK_SECRET`-style names in
  `packages/config/src/internal/runtime-env.ts` (pattern: `INSTANTLY_API_KEY` optional,
  `INTERNAL_SERVICE_TOKEN` required, `packages/config/src/test.ts` fakes).

**Concrete gaps a Sending slice must close**

1. `launch_campaign` writes no intent. It needs to append an outbox row (or a provider-command
   row) in the same transaction so the campaign push is durable, and probably move
   `draft→ready` only after the provider campaign exists; today `ready` is never used.
2. `published_members` gate can never pass: publication (Ready pool → `campaign_memberships`
   - `campaign_publication_batches`) and contact enrichment are unbuilt and owned by another
     brief (`candidates-suppression-enrichment.md`). Sending depends on it.
3. Instantly campaign creation must set `stop_on_reply`, daily limits (Provena's 15/day ×
   mailboxes, from `sending_policy`), schedule/timezone, sender-account membership (the
   Role's `ready` mailboxes by address), risk/bounce controls explicitly — none observed yet.
   Steps 2–3 as replies on step 1's thread (`Re:` display-only today) must be verified against
   the campaign schema (variants/threading) before design.
4. Per-send safety: `check_contact_safety` exists as a target in the Inngest doc but
   `app.contact_safety_checks` has no function; suppression (`private.find_active_company_suppressions`)
   is live and must be consulted before each lead push and on every reply/unsubscribe.
5. The 15/day cap has no accounting table or enforcement point; the doc says "the dispatcher
   that does [send] must not exceed it" — if Instantly's campaign `daily_limit` is used to
   enforce it, that is the first write of a cap to the provider and reverses a deliberate
   decision; record it explicitly.
6. `sequence_enrollments.provider_connection_id` is NOT NULL → the global connection row
   must exist (already required by ordering; same `55000` failure mode).
7. Webhook plan entitlement, event-name drift, retry timing, and disablement detection are
   unobserved (P4 never ran); a 5-minute reply/bounce poll via `ReplySyncPort` is the
   documented fallback and the doc requires reconciliation regardless of webhooks.
8. Pause/resume today move status only; a real pause must call Instantly (`campaigns.pause`)
   inside an effect and reconcile, and `retire_role_sending`'s `campaign_live` refusal
   becomes load-bearing.
9. Bounce handling (V1-OUT-23: mark email invalid, pause candidate) needs `contact_methods`
   verification writes and `candidate_state_events` transitions — the guarded transition
   function exists for candidacies; the contact-method writer does not.
10. Operator-ambiguous effects (`mark_provider_effect_ambiguous`) have no UI; a sending
    volume of effects will need one or a runbook entry.
