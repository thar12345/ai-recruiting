# Understanding brief: candidates, suppression, enrichment surface

Verified against `main` at `5f00f87` on 2026-09-05 by reading migrations, pgTAP,
packages, web routes and docs. Every claim below is labelled:

- **LIVE** — a runtime path an active Member or worker can reach today.
- **DB-ACTIVE, NO CALLER** — a granted protected function exists but no web
  action, worker or route invokes it.
- **PRECREATED** — table/column/enum exists from the V1 baseline, default-deny,
  written only by the seed or e2e fixtures as `postgres`.
- **FIXTURE** — hard-coded React data, no persistence.
- **ABSENT** — nothing in the repo.

## 1. Candidate data model (V1 baseline)

Source of truth: `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`
(ADR 0006, `docs/plans/v1-product-schema-baseline.md`, status `Done`). The
baseline revokes all privileges on every `app.*` table from every runtime role
(DO block at line ~4741), so tables are reachable only through `private.*`
security-definer functions. Prisma projection in
`packages/database/prisma/schema.prisma` mirrors all of it (read-only projection).

### Enums (baseline lines 12–160, one later rewrite)

| Enum                           | Values                                                                                                                                                         | Notes                                                                                                                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.candidate_pipeline_state` | `surfaced, cpl_approved, cpl_rejected, published, in_sequence, replied, submitted, client_approved, client_passed, introduced, scheduled, interviewing, offer` | Exactly PRD §3.0. No `paused`, no `linkedin_only` state.                                                                                               |
| `app.campaign_member_status`   | `pending_enrichment, email_eligible, linkedin_only, blocked, enrolled, completed`                                                                              | LinkedIn-only is a **membership** status, not a pipeline state.                                                                                        |
| `app.contact_verification`     | `unverified, verified, invalid, risky`                                                                                                                         | On `contact_methods.verification_status`.                                                                                                              |
| `app.run_source`               | `crust_search, candidate_csv, linkedin_url_import`                                                                                                             | For `sourcing_runs.source`.                                                                                                                            |
| `app.run_status`               | `queued, running, evaluating, partially_completed, completed, failed, cancelled`                                                                               |                                                                                                                                                        |
| `app.review_action`            | `approve, reject, skip`                                                                                                                                        |                                                                                                                                                        |
| `app.sequence_status`          | `pending, active, stopping, paused, completed_no_response, replied, bounced, suppressed, stopped, failed`                                                      |                                                                                                                                                        |
| `app.reply_label`              | `interested, not_interested, other`                                                                                                                            | `auto_reply` removed by `20260830224500_add_review_evidence_and_company_facts.sql` (PRD V1-TRI-2). The Triage fixture still shows an "Auto-reply" tab. |
| `app.feedback_kind`            | `cpl_rejection, client_pass, strategy_edit, reply_label_correction, manual_note, triage_decline, candidate_not_interested`                                     | rebuilt in `20260830224500`.                                                                                                                           |
| `app.actor_kind`               | `member, person, external_user, system, provider`                                                                                                              | Actor columns on every event table.                                                                                                                    |

### Person and candidacy tables — all PRECREATED

| Table                                                     | PK / keys                                                                                                                                                                 | Columns that matter for Publish/Enrichment                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.people`                                              | `id`; `merged_into_person_id` (merge policy unresolved)                                                                                                                   | `first_name, last_name, full_name (not null), current_headline, current_company_name, current_title, country_code, current_profile_snapshot_id, photo_url` (added `20260830224500`). No email or LinkedIn column here.                                                                                                                                                                                   |
| `app.person_identifiers`                                  | `id`; UQ `(kind, normalized_value) where provider_connection_id is null`; UQ `(kind, provider_connection_id, normalized_value)`; one `is_primary` per `(person_id, kind)` | `kind in ('linkedin_url','provider_person_id')`, `raw_value`, `normalized_value`, `provider_connection_id`, `first_seen_at`, `last_seen_at`. **This is where the LinkedIn URL lives.** No normalizer is defined for it yet (see §6 gap).                                                                                                                                                                 |
| `app.person_profile_snapshots`                            | `id`; UQ `(id, person_id)`; UQ `(provider_connection_id, external_profile_id, content_checksum)`                                                                          | `profile_json jsonb`, `profile_schema_version`, `content_checksum`, `observed_at`, `evidence_scope in ('search','profile_enrich','import')` (added `20260830224500`), `photo_url`, `source_import_row_id`. Immutable review evidence captured at surface time.                                                                                                                                           |
| `app.candidacies`                                         | `id`; UQ `(role_id, person_id)`; UQ `(id, role_id)`; UQ `(id, role_id, person_id)` (used by membership FK)                                                                | `current_pipeline_state` (default `surfaced`), `current_state_event_id not null`, `current_tier 1..3`, `current_score 0..100`, `current_ranking_reason`, `current_profile_snapshot_id`, `latest_evaluation_id`, `surfaced_at`, `lock_version`. **Partial index `candidacies_ready_pool_idx on (role_id, updated_at) where current_pipeline_state = 'cpl_approved'` — the Ready pool is defined in DDL.** |
| `app.candidate_state_events`                              | `id`; UQ `(candidacy_id, sequence_number)`; partial UQ `(source_type, source_id, to_state) where source_id is not null`                                                   | `role_id, company_id, from_state, to_state, actor_kind + 4 actor FKs, source_type, source_id, reason, correlation_id, causation_id, occurred_at, recorded_at, metadata_json`. Check: seq 1 is `null -> surfaced`; `cpl_rejected`/`client_passed` require a reason.                                                                                                                                       |
| `app.sourcing_runs`                                       | `id`; UQ `(role_id, run_number)`; partial UQ one active `crust_search` run per role                                                                                       | `source`, `source_import_id`, `strategy_version_id`, `role_brain_version_id`, `company_brain_version_id`, `requested_batch_size 100..500` (default 300), `provider_query_json`, `provider_cursor_json`, `returned_count/net_new_count/qualified_count`, `failure_code`.                                                                                                                                  |
| `app.sourcing_run_results`                                | `id`; UQ `(sourcing_run_id, person_id)`                                                                                                                                   | `eligibility in ('eligible','suppressed','recent_contact','duplicate','error')`, `exclusion_reason`, `review_disposition in ('pending','approved','rejected','skipped','not_reviewable')`, `contact_safety_check_id` (**the surface-time check slot**), `candidacy_id` (required iff eligible).                                                                                                          |
| `app.candidate_evaluations` / `app.criterion_evaluations` | UQ `(sourcing_run_result_id, ai_run_id)`                                                                                                                                  | score/tier/reason per `ai_run_id`; per-criterion `matched/missed/unknown/not_applicable`.                                                                                                                                                                                                                                                                                                                |
| `app.review_actions` / `app.review_bulk_operations`       | one terminal approve/reject per result                                                                                                                                    | `feedback_event_id` required on reject.                                                                                                                                                                                                                                                                                                                                                                  |
| `app.feedback_events`                                     | `id`                                                                                                                                                                      | `kind`, `reason_code/reason_text`, actor; `candidate_not_interested` must be `actor_kind='person'`.                                                                                                                                                                                                                                                                                                      |
| `app.person_highlights`                                   | added `20260830224500`                                                                                                                                                    | AI-selected standout chips, `source_field not null`.                                                                                                                                                                                                                                                                                                                                                     |

### Contact and enrichment tables — PRECREATED, no writer except the seed

| Table                      | Keys                                                                                                                                                                                                                                                                                                                                                                        | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.contact_methods`      | `id`; UQ `(person_id, normalized_value)`; UQ `(id, person_id)`; nonunique idx on `normalized_value`; FKs `person_id -> people`, `verification_provider_connection_id -> provider_connections`, `source_provider_connection_id -> provider_connections`                                                                                                                      | `kind = 'email'` only; `classification in ('personal','work','unknown')`; `value citext`, `normalized_value citext`; `verification_status app.contact_verification`; `verified_at`; `first_seen_at`, `last_seen_at`; `invalidated_at`, `invalid_reason`. Check: `verified` requires `verified_at` and no `invalidated_at`; `invalid` requires `invalidated_at`; `unverified/risky` require null `verified_at`. **This is where a verified personal email goes.** No cost, no provider status string, no verifier identity column — those belong on `enrichment_attempts`. |
| `app.enrichment_attempts`  | `id`; UQ `(campaign_membership_id, provider, attempt_number)`; UQ `(provider_connection_id, idempotency_key)`; FKs `(campaign_membership_id, candidacy_id, person_id) -> campaign_memberships(id, candidacy_id, person_id)`, `(provider_connection_id, provider) -> provider_connections(id, provider)`, `(contact_method_id, person_id) -> contact_methods(id, person_id)` | `provider text`, `attempt_number > 0`, `status app.work_status`, `outcome in ('verified_personal','work_only','unverified','not_found','invalid','error')`, `contact_method_id`, `requested_at`, `completed_at`, `provider_cost_minor bigint + currency ^[A-Z]{3}$` (paired), `raw_payload_ref text`, `error_code`, `idempotency_key`. **This is the per-person paid-call ledger for contact enrichment.** It is keyed to a campaign membership, so it cannot exist before Publish.                                                                                       |
| `app.provider_connections` | UQ `(provider, scope_type, scope_key)`; UQ `(id, provider)`                                                                                                                                                                                                                                                                                                                 | `provider in ('slack','crust','instantly','heyreach','clay','openai','granola')`; `scope_type in ('global','company','workspace')`; `credential_secret_ref`, `status app.connection_status`. Only the Instantly global row is written today (by `reconcile-provider-v1`). A Crust/Clay row must exist before `enrichment_attempts` or `contact_methods.*_provider_connection_id` can point anywhere.                                                                                                                                                                      |

### Campaign membership tables — PRECREATED (read by launch gate, written by fixtures only)

| Table                              | Keys                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Columns                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.campaign_publication_batches` | UQ `(campaign_id, idempotency_key)`; UQ `(id, campaign_id, campaign_version_id)`                                                                                                                                                                                                                                                                                                                                                                                 | `published_by_member_id`, `confirmed_at not null`. The "explicit human gate" row a Publish click creates.                                                                                                                                                                                                                                 |
| `app.campaign_memberships`         | `id`; UQ `(campaign_id, candidacy_id)`; UQ `(id, candidacy_id)`; UQ `(id, candidacy_id, person_id)`; FKs `(campaign_id, role_id) -> campaigns`, `(campaign_version_id, campaign_id) -> campaign_versions`, `(publication_batch_id, campaign_id, campaign_version_id) -> campaign_publication_batches`, `(candidacy_id, role_id, person_id) -> candidacies`, `(selected_contact_method_id, person_id) -> contact_methods`, `personalization_ai_run_id -> ai_runs` | `status` default `pending_enrichment`; `selected_contact_method_id` required iff `email_eligible`; `linkedin_only_at` required iff `linkedin_only`; `blocked_reason` required iff `blocked`; `published_at not null`; `enrichment_completed_at`; `personalized_hook`/`personalization_ai_run_id` (dead — personalization cut 2026-09-05). |
| `app.sequence_enrollments`         | UQ `(provider_connection_id, idempotency_key)`; one active per `(campaign_membership_id, channel)`                                                                                                                                                                                                                                                                                                                                                               | `channel in ('email','linkedin')`; email requires `contact_method_id`.                                                                                                                                                                                                                                                                    |
| `app.sequence_step_executions`     | UQ `(sequence_enrollment_id, campaign_step_id, attempt_number)`                                                                                                                                                                                                                                                                                                                                                                                                  | provider send ledger, `message_id`.                                                                                                                                                                                                                                                                                                       |

### Run-ledger tables that exist

- `app.ai_runs` (`capability`, `prompt_version_id`, `provider`, `model`, `status app.work_status`, UQ `(capability, idempotency_key)`, `input_manifest_json`, `output_json`, token counts, `cost_minor + currency`) + `app.ai_run_sources`. Used LIVE by A2/A3/A4 workers and the campaign-copy drafter.
- `app.job_runs` (`job_type`, `workload_lane in ('interactive','bulk','integration','recovery')`, `subject_type/subject_id`, `inngest_run_id`, `attempt_number`, UQ `(job_type, idempotency_key, attempt_number)`, `heartbeat_at`, `correlation_id`). Used LIVE by A2/A3/A4 fenced workers.
- `app.provider_effects` (`20260903022653_provider_effect_store.sql`) — B's keyed provider side-effect store used by `provision-role-sending-v1`. The natural home for "did we already call Crust for this membership".
- `app.strategy_generation_jobs` — A4's per-job lease/heartbeat pattern (`claim_*`, `heartbeat_*`, `complete_*`, `fail_*`, `dead_letter_*`, `recover_*_work`).

### State-transition functions — DB-ACTIVE, NO CALLER

`supabase/migrations/20260830215826_activate_candidate_pipeline_transitions.sql`,
pgTAP `supabase/tests/06_candidate_pipeline_transitions.test.sql`:

- `private.candidate_transition_is_legal(from, to)` — 14 edges, mirrors
  `legalTransitions` in `packages/domain/src/candidate-pipeline.ts`. Includes
  `published -> replied` (LinkedIn-only) and `submitted -> introduced` (client
  review off).
- `private.open_candidacy(p_role_id, p_person_id, actor..., p_source_type, p_source_id, p_occurred_at, p_correlation_id, p_metadata_json)` —
  writes `candidacies` + seq-1 `surfaced` event; idempotent on
  `(role_id, person_id)` → `already_open`. **Granted to nobody** — pgTAP asserts
  "opening a candidacy stays ungranted until the sourcing slice activates it".
  Only the seed (connecting as `postgres`) calls it.
- `private.transition_candidate(p_candidacy_id, p_to_state, actor..., p_source_type, p_source_id, p_reason, p_expected_lock_version, p_occurred_at, p_correlation_id, p_causation_id, p_metadata_json)` —
  granted to `provena_web, provena_worker`. Outcomes: `transitioned,
already_applied, conflict, illegal_transition, not_found, reason_required,
source_conflict, source_required`. Replay-safe on `(source_type, source_id,
to_state)`. Null `p_expected_lock_version` skips the optimistic check
  (provider ingestion). **No web action or worker calls it.**
- TypeScript: `packages/domain/src/candidate-pipeline.ts`
  (`evaluateCandidateTransition`, `replayCandidateHistory`),
  `packages/application/src/candidate-pipeline.ts` (`transitionCandidate`,
  `CandidatePipelinePort`), `packages/database/src/candidate-pipeline-repository.ts`
  (`createCandidatePipelineRepository`). Exported from `@provena/application`
  but no importer in `apps/`.

Read-side use of candidate tables that IS live: `private.load_role_dashboard`
(`20260901090000_activate_role_dashboard_reads.sql`) counts
`candidate_state_events` for `client_approved`/`submitted`; the launch gate
(`private.launch_campaign`, `20260904080000`) and `load_role_sending_setup`
count `campaign_memberships` per campaign (`published_members` gate,
`publishedMemberCount` in `apps/web/src/features/outreach/sending-view-model.ts`).

### Who writes candidate rows today

- `scripts/seed/seed.ts` (`pnpm db:seed`, connects as local `postgres`):
  `seedPerson` inserts `people`, `person_identifiers` (kind `linkedin_url`,
  `raw_value = normalized_value = https://www.linkedin.com/in/<slug>-fixture`),
  `person_profile_snapshots`, `contact_methods` (`classification='personal'`,
  verified or `invalid`/`mailbox_not_found`); `openCandidacy` calls
  `private.open_candidacy`; `walkPipeline` calls `private.transition_candidate`
  along `pathTo(finalState)` from `scripts/seed/fixture.ts`. Fixture: 31
  `cpl_approved` (Ready pool), 5 `cpl_rejected`, 14 advanced. `jordan-reyes`
  has an invalid email = the LinkedIn-only example.
- `apps/web/e2e/outreach-fixture.ts` inserts `people`, `candidacies`,
  `candidate_state_events` (3-step path), `campaign_publication_batches`,
  `campaign_memberships` (`pending_enrichment`) directly to exercise the
  `published`/`live` Outreach states.
- pgTAP tests 06, 09, 11, 12, 26, 28, 29 insert directly.

## 2. Sourcing, A4 Strategy, and provider adapters

### A4 Strategy (LIVE, Engineer A) — `docs/plans/a4-strategy.md` status `Ready for review`

Migrations `20260904040001_activate_strategy_generation.sql`,
`20260904050001_fix_strategy_workspace_prerequisites.sql`,
`20260904060001_activate_strategy_review.sql`,
`20260904070001_activate_strategy_agent.sql`,
`20260904080001_seed_strategy_openai_prompts.sql`,
`20260904090000_fix_strategy_agent_grounding.sql`; pgTAP 25–29.

Produces immutable `app.strategy_versions` with provider-neutral
`StrategyFiltersV1`/`StrategyCriteriaV1` JSON, `app.strategy_approvals`,
conversations/proposals. **Writes no `sourcing_runs`, `people`, `candidacies`
or snapshot rows.** The A5 seam is worker-only:
`private.load_approved_strategy_for_sourcing(p_role_id)` → `ready` or one of
`role_or_company_inactive | role_brain_not_approved | ... | strategy_upstream_stale`,
and the no-grant helper `private.lock_current_approved_strategy_for_sourcing(...)`
that a future start-run command must call inside its own transaction.

### Crust Data in the repo

- `packages/contracts/src/strategy-crustdata.ts` — **data-only mapping
  manifest** (`strategyCrustdataMappingManifest`, `apiVersion "2025-11-01"`,
  endpoint `POST /person/search`, header `x-api-version`, field paths,
  operators). Explicitly "no compiler, client, endpoint entitlement, request
  defaults, or fallback semantics". Test `packages/contracts/test/strategy-crustdata.test.ts`.
- `packages/application/src/outreach-ports.ts`:
  `EnrichmentProvider = "clay" | "crust"`, `ContactEnrichmentRequest
{canonicalProfileUrl, personId, providerPersonId}`, `ContactEvidence
{addressType, emailAddress, observedAt, providerStatus, verification}`,
  `ContactEnrichmentOutcome = enriched | no_contact_found | not_entitled`,
  `interface ContactEnrichmentPort { provider; enrich(request, context) }`
  (single-person by design; batch deliberately absent). Also `ReplySyncPort`
  (`fetchPage` with cursor/overlap window) and `OutreachSendPort`. **Ports
  only; no implementation.**
- `packages/integrations/src/outreach/` contains `execution.ts` (timeout/error
  classification scaffolding) and `instantly/` only. **No Crust, Clay or
  HeyReach adapter, client, schema or fake anywhere in `packages/`, `apps/`,
  `supabase/`, `scripts/`.** `packages/testkit/src/provider-fakes.ts` fakes
  the Instantly/outreach ports only.
- `sourcing-screen.tsx` A5 region is labelled sample, every control
  `disabled`; import card copy `Product.Role.sourcing.import.linkedinHelp`
  says "A future import would check every profile against company suppression."

### `docs/INTEGRATION_API_READINESS.md` (F5 dossier) on enrichment vendors

Crustdata (§"Crustdata", lines 289–842; decision **conditional go**):

- Base `https://api.crustdata.com`, Bearer token, required header
  `x-api-version: 2025-11-01`. Discovery `GET /account/endpoints`,
  `GET /account/credits` first.
- Two paid per-person calls, named apart on purpose: **Profile Enrich**
  `POST /person/enrich` (≤25 URLs, evidence: summary/honors/certs; Tier 1
  only, review-time, Owner A) and **Contact Enrich**
  `POST /person/contact/enrich` (≤25 profile URLs _or_ business emails, exactly
  one identifier family; request only `contact.personal_emails`; publish-time,
  Owner B per BUILD_PLAN). Contact Enrich is documented **Enterprise-or-higher;
  self-serve keys get 403**.
- Batch: `POST /batch/person/contact/enrich` (≤300 URLs, async, poll
  `GET /batch/{batch_id}`, gzipped JSONL via presigned URLs expiring 5 days,
  field names differ: `personal_contact_info.personal_emails`). Batch
  `webhook_url` has no documented auth/retry contract — poll.
- Email status → Provena mapping: `deliverable → personal/verified/eligible`;
  `catch_all → risky`; `unknown → unverified`; `invalid → invalid`; any
  business email → not eligible.
- Rate limits (req/min): search 30, `/person/enrich` 15,
  `/person/contact/enrich` 15, batch 5, account 300. Headers
  `x-ratelimit-limit/remaining/reset`. List price: search 0.03 credit/result
  (300 = 9); contact enrich 1 credit business, **2 credits personal**, 2 phone,
  per matched person per requested type; capture `X-Credits-Used`. **No
  idempotency key documented** — persist intent + request fingerprint first,
  reconcile before resubmitting a billed batch. Error table: 400/401/402/403
  terminal, 404 ambiguous with empty-200, 429 retry after reset, 5xx bounded
  backoff.
- Open questions requiring written vendor answers: entitlement, verifier
  method/TTL, personal-vs-business classification, data rights/DPA/opt-out
  propagation.

Clay (§"Clay: fallback contact enrichment", lines 1778–1816): base
`https://api.clay.com/public/v0`, header `clay-api-key`, async
`POST /routines/{routine_id}/run` (1–100 items), provider-defined payload,
signed webhooks `X-Clay-Signature` HMAC-SHA256 plus required polling, 429 with
`Retry-After`, verifier states `valid/invalid/catch-all/unknown/role-based`.
"A fallback behind the same normalized enrichment port, not an automatic
70%-threshold switch yet." Plan/API entitlement unconfirmed.

HeyReach (§"HeyReach", lines 1510–1690; decision **read-sync first, Copy reply
unless send proves reconcilable**): auth `X-API-KEY`; 300 req/min shared;
`POST /api/public/inbox/GetConversationsV3` (cursor, limit 1–100, `from/to`
on `lastMessageAt`, `leadLinkedInId` xor `leadProfileUrl`), `GetChatroom` for
full thread, `POST /api/public/inbox/SendMessage` (200 empty body, no
idempotency, no message id), `StopLeadInCampaign`, `AddLeadsToCampaignV2`
(≤100, counts only), webhooks without universal signature. **No CSV export
format is documented in the repo** — the "HeyReach-formatted CSV" of V1-OUT-19
has no spec anywhere.

Lock register rows: "Crustdata personal email" owner A; "Clay fallback" owner
A; HeyReach rows owner B. `docs/plans/engineer-b-provider-spike-decisions.md`
records the contact-enrichment ownership conflict as unresolved (dossier says
A, `docs/BUILD_PLAN.md` §B3 says B owns publish-time contact enrich and the
Crust client is one shared module with three parts: search (A), profile-enrich
(A), contact-enrich (B)). Fallback if not entitled: "Publish still records
intent; the LinkedIn-only path carries the pilot".

## 3. Suppression

### Persistence — LIVE (add + read), DB-ACTIVE NO CALLER (revoke)

`supabase/migrations/20260831213321_activate_company_suppression.sql`, pgTAP
`supabase/tests/09_company_suppression_persistence.test.sql` (25 assertions).
Grants: all three functions to `provena_web` only; worker deliberately
ungranted "until the webhook and triage paths that fire V1-OUT-22 exist".

- `private.apply_company_suppression(p_actor_member_id, p_actor_auth_user_id, p_company_id, p_display_name, p_reason, p_source_type, p_identifiers jsonb, p_occurred_at, p_correlation_id)`
  → `(outcome, suppression_id, stopped_sequence_member_count, queued_provider_stop_count)`.
  Outcomes `created | already_suppressed | identifiers_added | reactivated |
actor_forbidden | company_not_found | invalid_request`. Reconciles on
  `(company_id, kind, normalized_value)`; locks `contact_safety_subjects` for
  the Company in id order; inserts `company_suppression_identifiers` and
  `contact_safety_subjects`; appends `suppression_events` (`added |
identifier_added | reactivated`); resolves `person_id` by **exact** join of
  identifier `normalized_value` to `contact_methods.normalized_value` (email)
  or `person_identifiers.normalized_value` where `kind='linkedin_url'`; if a
  Person resolves, sets `campaign_memberships.status='blocked'` for that
  person's memberships in this Company and `sequence_enrollments.status='stopping'`.
  `queued_provider_stop_count` is always 0 — **no outbox row is appended**; the
  header comment promising provider-stop intents is not implemented.
- `private.revoke_company_suppression(actor pair, p_company_id, p_suppression_id, p_reason_note, p_occurred_at, p_correlation_id)` → `revoked | already_revoked | not_found | actor_forbidden`. Does not unblock anything.
- `private.find_active_company_suppressions(actor pair, p_company_id)` → one row per identifier of every active suppression (`suppression_id, company_id, person_id, display_name, reason, created_at, identifier_kind, identifier_normalized_value`).

Tables: `app.company_suppressions` (`reason in ('client_dnc','manual','unsubscribe','not_interested','bounce','other')`, `source_type`, `is_active`, paired `revoked_at/revoked_by_member_id`, partial UQ `(company_id, person_id)`), `app.company_suppression_identifiers` (`kind in ('email','linkedin_url')`, UQ `(company_id, kind, normalized_value)`, unused `value_hmac`), `app.suppression_events`, `app.contact_safety_subjects` (`subject_kind in ('person','email','linkedin_url')`), `app.contact_safety_checks` (`phase in ('surface','send')`, `outcome in ('allowed','blocked','overridden')`, `checked_identifier_hashes_json`, override only for the 90-day rule). **Nothing writes `contact_safety_checks`.**

### Matching rules — `packages/domain/src/company-suppression.ts`

- `normalizeSuppressionEmail`: NFKC, trim, lowercase whole address, strip
  `+subaddress`, no Gmail dot-folding, ≤320 chars, single `@`, domain label
  regex. Output `mailbox@domain`.
- `normalizeSuppressionLinkedInUrl`: accepts any `*.linkedin.com` host,
  `http(s)://` or bare host, strips `m/`/`mwlite/` prefixes, query, fragment,
  trailing segments; percent-decodes slug; refuses bare slugs. Output
  **`linkedin.com/in/<slug>`** (no scheme, no `www`).
- `evaluateSuppressionMatch(subject, records)`: company-scoped; person match
  first, then identifier match; returns `matchedIdentifierKind` never the value.
- `evaluateManualSuppressionIntent`: name required, email and/or LinkedIn URL.
- `reconcileSuppressionAdd`, `evaluateSuppressionRevocation`.

### Application — `packages/application/src/company-suppression.ts`

- `addManualCompanySuppression(port, context, intent)` — reason `manual`; **only
  caller of any suppression write**: `apps/web/src/features/companies/suppression-actions.ts`
  (`addCompanySuppressionAction`, server action, `revalidatePath(/companies/{slug})`).
- `applyTriggeredCompanySuppression` — reasons `not_interested` (actor person)
  and `unsubscribe` (actor provider). Exported, **no caller**.
- `checkCompanySuppressionAtSurface(port, {sourcingRunId, subject})` and
  `checkCompanySuppressionAtSend(port, {candidacyId, subject})` — both funnel
  through `checkCompanySuppression`; fail closed (`check_unavailable`,
  `identifier_unreadable`, `subject_unresolved` all → `blocked`). Exported,
  **no caller**. They return a decision only; nothing persists a
  `contact_safety_checks` row.
- `revokeCompanySuppression` — exported, wired into the database client
  (`packages/database/src/client.ts:761`), **no web action, no button**.
  AGENTS.md's "adding and revoking a person writes through…" overstates the
  revoke half: the DB and port exist, the UI does not.
- Repository: `packages/database/src/company-suppression-repository.ts`
  (`createCompanySuppressionRepository`), constructed with
  `suppressionActor: {authUserId, memberId}` in `createDatabase`.

### Web UI

- Company page (`/companies/[companyId]`, LIVE): `company-suppression-card.tsx`
  (list, search via `searchSuppressionEntries` in `suppression-entries.ts`,
  count), `add-suppression-dialog.tsx` (name, email, LinkedIn URL, optional
  reason note). Data via `loadCompanyPage` →
  `packages/database/src/company-overview-repository.ts:250`
  `private.find_active_company_suppressions`. Keys
  `Product.Company.suppression.*` (`reasons.{bounce,client_dnc,manual,not_interested,other,unsubscribe}`,
  `feedback.{added,alreadySuppressed,identifiersAdded,reactivated}`,
  `errors.{name,email,linkedInUrl,identifierRequired,reason}`).
- Outreach tab suppression dialog (`outreach-screen.tsx` `SuppressionDialog`,
  keys `Product.Outreach.dialogs.suppression.*`, `Product.Outreach.cards.suppression.*`) — **FIXTURE**, default value "Chris Delgado", no action.
- Candidates drawer "Suppress candidate" (`Product.Role.candidates.suppression.*`) — **FIXTURE**.
- Create Role CSV (`Product.Roles.create.suppressionCsv.*`) — disabled,
  fail-closed via `packages/application/src/role-intake-suppression.ts`
  (`assessRoleIntakeSuppressionReadiness` refuses any upload).

### Not done

CSV import (V1-INT-15); surface-time check (V1-SRC-19) — no caller, no
sourcing run; send-time check (V1-SRC-20) — no caller, nothing sends;
`contact_safety_checks` writes; provider-stop outbox on suppression;
triggered suppression from Triage/webhooks (V1-OUT-22); bounce → invalid
(V1-OUT-23); revoke UI; `value_hmac`. Cross-Company: lists are strictly
per-Company by design (PRD V1-SRC-19); no global list exists.

## 4. Web UI status by surface

| Surface                | Path                                                                                                                                           | Status                                                           | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Candidates tab         | `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/candidates/page.tsx` → `apps/web/src/features/roles/components/candidates-screen.tsx` | **FIXTURE**                                                      | `CANDIDATES` array in the component, 213 fake total, state filter chips, drawer with "Change candidate state" `Select`, "Suppress candidate" dialog, "Export to HeyReach" button — none call anything. Keys `Product.Role.candidates.*` (`states.*`, `filters.*`, `table.*`, `drawer.*`, `contact.{verified,pending,notEnriched,enrichedAtPublish}`, `delivery.linkedinOnly`, `actions.{changeStateLabel,exportHeyReach,suppress}`, `replyLabels.autoReply` still present).                                                          |
| Outreach tab           | `.../outreach/page.tsx` → `apps/web/src/features/roles/components/outreach-screen.tsx`                                                         | **MIXED**                                                        | Sending setup, Sequence, Launch cards are LIVE (`loadOutreachSendingData`, `loadCampaignSequenceData`). `PublishDialog` (`readyCount = live ? 9 : 31`, `Product.Outreach.dialogs.publish.*`, `actions.{publishCandidates,publishMore}`), Members card (`Product.Outreach.cards.members.*`, `LiveMembersTable`, hit-rate 79/83%) and suppression dialog are **FIXTURE**, coarse state derived by `placeholderStateFor(sending)`. Launch card's `publishedMembers` gate row IS live (`view.launchGates`, `view.publishedMemberCount`). |
| Review queue           | `.../review` → `review-screen.tsx`                                                                                                             | FIXTURE                                                          | `REVIEW_CANDIDATES`; approve/reject/skip do nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Sourcing tab           | `.../sourcing` → `sourcing-screen.tsx`                                                                                                         | MIXED                                                            | Strategy panel LIVE; runs/import region disabled sample.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Company page           | `/companies/[companyId]`                                                                                                                       | LIVE                                                             | Suppression card/dialog live (add only); sending register read-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Companies home         | `/companies`                                                                                                                                   | FIXTURE                                                          | Warp/Nimbus rows non-navigable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Triage                 | `apps/web/src/app/(workspace)/triage/page.tsx` → `apps/web/src/features/triage/components/triage-screen.tsx`                                   | **FIXTURE**                                                      | `InboxFixture` objects; tabs Interested/Not interested/Auto-reply/Other/Unmatched (`Product.Triage.tabs.*`); "via HeyReach sync" meta strings; Copy reply, Link, Update email all inert.                                                                                                                                                                                                                                                                                                                                             |
| Settings HeyReach card | `/settings`                                                                                                                                    | placeholder constant (`Product.Settings.connections.heyReach.*`) |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## 5. Triage / replies — confirm nothing is built

- Tables PRECREATED only: `app.conversations`, `app.messages`,
  `app.message_participants`, `app.message_delivery_events`, `app.replies`
  (`match_status in ('matched','unmatched','manually_matched')`, `predicted_label`,
  `current_label`, `triage_status in ('unread','open','handled','manual')`,
  `close_outcome in ('submitted','declined','not_interested')` added
  `20260830224500`), `app.reply_label_events`, `app.triage_edge_cases`
  (`out_of_office, alternate_email, unmatched_linkedin, restart_sequence, other`),
  `app.message_drafts`, `app.webhook_inbox`, `app.webhook_dedupe_keys`,
  `app.integration_sync_cursors`.
- No migration after the baseline touches `webhook_inbox`, `replies`,
  `messages` (e2e fixture inserts `conversations`/`messages` only to mark a
  mailbox as having sent).
- Code: `packages/domain/src/webhook-inbox.ts` (`decideWebhookProcessing`:
  unknown event → accept without state change; watermark ordering) and
  `packages/application/src/webhook-inbox.ts` (`acceptWebhookDelivery`,
  `processWebhookDelivery`, `WebhookInboxPort`, `WebhookEventRouterPort`) exist
  as pure use cases; **no database repository, no HTTP route** (web routes:
  `api/health`, `api/ready`, `auth/callback`; workflows routes: `api/health`,
  `api/inngest`, `api/internal/sending-orders`, `api/ready`).
  `provena/webhook.process.requested.v1` is registered in
  `packages/contracts/src/outbox-events.ts` but nothing publishes or consumes it.
- No `in_sequence` or `replied` transition is written by any code path.
  `role-dashboard.ts` treats `contactedCount` as an optional B-owned read with a
  first-class `unavailable` state.

## 6. What a Publish and a Contact Enrichment project would need

### Identity a Publish selects

- **Row: `app.candidacies.id`** (with `role_id`, `person_id` — the membership FK
  is the triple `(candidacy_id, role_id, person_id)`), filtered
  `current_pipeline_state = 'cpl_approved'` for the Role. The Ready pool query
  the DDL already indexes:
  `select ... from app.candidacies where role_id = $1 and current_pipeline_state = 'cpl_approved' order by updated_at` (`candidacies_ready_pool_idx`).
  Excluding already-published rows is implicit (publish moves state to
  `published`), and `campaign_memberships_campaign_candidacy_key` refuses a
  duplicate.
- Display needs `people.full_name/current_title/current_company_name`,
  `candidacies.current_tier/current_score/current_ranking_reason`, and the
  `person_identifiers` `linkedin_url` row for the HeyReach export and the
  Crust request's `canonicalProfileUrl`.
- The publish transaction (per `docs/DATABASE_ARCHITECTURE.md` §6): insert
  `campaign_publication_batches` (idempotency key), insert
  `campaign_memberships` (`pending_enrichment`, `campaign_version_id` =
  `campaigns.current_version_id`), call `private.transition_candidate(...,
'published', actor member, source_type 'campaign_publication_batch',
source_id = batch id, expected lock version)` per candidacy, append one
  IDs-only `app.outbox_events` row per membership (or per batch) for
  enrichment. No provider call inside. `transition_candidate` is already
  granted to `provena_web`; the batch/membership inserts need a new
  `private.publish_campaign_members(...)` security-definer function since the
  tables are default-deny. Launch gate `published_members` then turns green
  automatically (`load_role_sending_setup` counts memberships) — note it counts
  **any** membership, including `blocked`/`linkedin_only`, so launch with zero
  email-eligible members is currently possible by that gate.
- Publishing does not require client review (`docs/plans/campaign-sequences/requirements.md` D5).

### Where a verified personal email and its provenance go

- Address: `app.contact_methods` (`person_id`, `kind='email'`,
  `classification='personal'`, `value`/`normalized_value` citext,
  `verification_status='verified'`, `verified_at`,
  `verification_provider_connection_id`, `source_provider_connection_id`,
  `first_seen_at/last_seen_at`; `invalidated_at/invalid_reason` for
  `invalid`). Then `campaign_memberships.selected_contact_method_id` +
  `status='email_eligible'` + `enrichment_completed_at`; or
  `status='linkedin_only'` + `linkedin_only_at`; or `status='blocked'` +
  `blocked_reason`.
- Provenance/cost: `app.enrichment_attempts` (`campaign_membership_id,
candidacy_id, person_id, provider_connection_id, provider, attempt_number,
status, outcome, contact_method_id, requested_at, completed_at,
provider_cost_minor, currency, raw_payload_ref, error_code,
idempotency_key`). The raw provider status string (`deliverable` etc.) has
  no column — `raw_payload_ref` (a Storage/object reference, not inline JSON)
  is the only slot; add `provider_status text` if it must be queryable. The
  hit-rate metric is defined in `docs/DATABASE_ARCHITECTURE.md` "Metrics
  derivation": Crust `verified_personal` outcomes / eligible published.
- Prerequisite row: an `app.provider_connections` row with `provider='crust'`
  (or `'clay'`), `scope_type='global'`, `scope_key='global'`,
  `credential_secret_ref` — none exists; the Instantly slice creates its row on
  first probe via `reconcile-provider-v1`, a pattern to copy.

### Reusable paid-call / run patterns

- `app.enrichment_attempts` is already the ledger (UQ on
  `(provider_connection_id, idempotency_key)` and
  `(campaign_membership_id, provider, attempt_number)`), so **no new `ai_runs`
  usage is needed** — enrichment is not an AI capability.
- Worker shape to copy: `provision-role-sending-v1` +
  `packages/application/src/provision-role-sending.ts` +
  `app.provider_effects` (keyed on the outbox event, fails closed as
  `provider_not_configured` without a key) for "one paid, irreversible call per
  event"; A4's `claim_/heartbeat_/complete_/fail_/dead_letter_/recover_*` job
  lease pattern if a long batch poll is chosen; generic `dispatch-outbox-v1`
  publishes any newly registered event automatically (the A2/A3/A4 lanes claim
  only their own names).
- Event registry: add `provena/campaign-member.enrich.requested.v1` (IDs only:
  membership id, candidacy id, person id, correlation) to
  `packages/contracts/src/outbox-events.ts`; the generic lane will carry it.
- Port already declared: `ContactEnrichmentPort.enrich` (single person); an
  adapter belongs in `packages/integrations/src/outreach/crust/` alongside
  `execution.ts` (`searchProviderTimeoutMs = 30_000`, error classification).

### The two suppression checkpoints (PRD V1-SRC-19 / V1-SRC-20)

- Surface-time (`phase='surface'`): `checkCompanySuppressionAtSurface` exists
  in application code, `sourcing_run_results.eligibility='suppressed'` and
  `contact_safety_check_id` exist in DDL. **Not wired — there is no sourcing
  run.** Belongs to A5.
- Send-time (`phase='send'`): `checkCompanySuppressionAtSend` exists; the
  `contact_safety_subjects` lock rows are written by `apply_company_suppression`
  so a send command can `select ... for update` them. **Not wired — nothing
  sends.** A Publish slice should add a **third, publish-time** check (the PRD
  only names two, but `apply_company_suppression` already blocks memberships,
  and publishing a suppressed Ready-pool candidate would otherwise spend
  enrichment credits on someone the client barred). `find_active_company_suppressions`
  is `provena_web`-only; the enrichment worker would need a `provena_worker`
  grant or its own read.

### Concrete gaps

1. **LinkedIn URL normalization mismatch.** `apply_company_suppression` joins
   `person_identifiers.normalized_value` to the suppression normal form
   `linkedin.com/in/<slug>`, but nothing defines the normal form for
   `person_identifiers`; the seed stores the full `https://www.linkedin.com/in/...`
   URL, so a seeded person will never be resolved by a LinkedIn suppression.
   Publish/enrichment must write `person_identifiers.normalized_value` with
   `normalizeSuppressionLinkedInUrl` (or a shared domain normalizer) or the
   send-time match silently misses.
2. **Email normalization mismatch.** `contact_methods.normalized_value` is
   citext with no defined normalization; suppression strips `+tags`. A stored
   `a+x@y` will not match a suppressed `a@y`. Decide one email normalizer in
   `packages/domain` and use it for both.
3. `open_candidacy` is ungranted and `transition_candidate` has no caller —
   Publish will be the first product path to write a pipeline transition, so
   expect first-use bugs in `createCandidatePipelineRepository` (only unit
   tests exercise it).
4. `campaign_memberships`/`campaign_publication_batches` are default-deny: a
   new `private.publish_*` function, grants, pgTAP, Prisma projection,
   revision row and backup classification are all required.
5. No Crust/Clay `provider_connections` row, no credential env var
   (`.env.example` has `INSTANTLY_API_KEY`, `OPENAI_API_KEY` only), no adapter,
   no zod schemas for `/person/contact/enrich`, no fakes in `packages/testkit`.
6. Contact Enrich entitlement is unconfirmed (documented Enterprise-only);
   fail closed as `not_entitled` → membership `linkedin_only` per
   `engineer-b-provider-spike-decisions.md`.
7. `apply_company_suppression` returns `queued_provider_stop_count = 0` and
   appends no outbox row; the stop-at-provider cascade is unimplemented, so an
   `enrolled` member blocked after launch would still be sent by Instantly.
8. HeyReach CSV export format is unspecified anywhere; `linkedin_only`
   members have no export code path.
9. The launch gate `published_members` counts all memberships regardless of
   status; with enrichment it should count `email_eligible` (or the launch
   command should refuse when zero are eligible).
10. `campaign_memberships.campaign_version_id` is required, so a Role must have
    a campaign version before publish; `setup_role_sending` creates version 1,
    so a Role without sending set up cannot publish — matches the fixture
    `placeholderStateFor` logic but must be an explicit refusal.
11. Fixture surfaces to retire when live: `PublishDialog`, `LiveMembersTable`,
    `SuppressionDialog` in `outreach-screen.tsx`; `CANDIDATES` in
    `candidates-screen.tsx`; the `autoReply` keys in `Product.Role.candidates.replyLabels`
    and `Product.Triage.*` (enum value no longer exists).
12. Prisma has all models but the repo rule is SQL functions, not Prisma
    writes; do not reach for `prisma.campaign_memberships.create`.

### Doc contradictions found

- AGENTS.md: "adding and revoking a person writes through
  `private.apply_company_suppression` and `private.revoke_company_suppression`"
  — revoke has no UI or server action; only add is reachable.
- AGENTS.md / README describe the outbox row promise in the suppression
  migration header ("queue the provider-stop intents together") — not
  implemented (`queued_stops` never incremented).
- PRD V1-TRI-2 removed Auto-reply; `app.reply_label` no longer has it; the
  Candidates drawer and Triage fixture still render it.
- PRD V1-OUT-25 says "no CSV machinery needed"; V1-INT-15 requires CSV;
  `INTEGRATION_API_READINESS.md` resolves it as "build both"; code fails the
  CSV closed. `DATABASE_ARCHITECTURE.md` decision 5 still lists it as open.
- `docs/DATABASE_ARCHITECTURE.md` state machine text omits the
  `published -> replied` and `submitted -> introduced` edges that both
  `candidate-pipeline.ts` and `candidate_transition_is_legal` implement.
- BUILD_PLAN says the seed should have "~30 Ready-pool candidates"; the seed
  has 31 `cpl_approved` plus 14 advanced — consistent. BUILD_PLAN §B3 assigns
  publish-time contact enrichment to B; the dossier lock register assigns the
  Crustdata personal-email lock to A; recorded as an open conflict in
  `engineer-b-provider-spike-decisions.md`.
