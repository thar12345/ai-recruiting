# Provena OS Database Architecture

**Status:** Accepted V1 logical/physical contract. The default-deny baseline and checked feature-owned slices now include A2 Role Brain generation/review/diffs, A3 Company Brain generation/read/recovery/edit/refresh, A4 Strategy generation/review/agent work, and A5 Run request/Search/surfacing, batch scoring/recovery, results, Candidate imports, and human-confirmed Strategy expansion. Five mutually exclusive dispatchers partition generic, A2, singleton A3, A4 Strategy, and A5 sourcing events; production Crust and A5 OpenAI capabilities remain inactive behind their release gates.<br>
**Last updated:** September 9, 2026<br>
**Source of truth:** [MVP PRD](./PRD.md), then [Technology Stack](./TECH_STACK.md) and [Infrastructure Architecture](./INFRASTRUCTURE_ARCHITECTURE.md)

This document defines the canonical Supabase/PostgreSQL model for Provena OS. It covers the full V1 product even when an individual feature is temporarily descoped, so a shortcut in the first pilot does not force a destructive remodel later.

The full table and enum catalog is materialized in checked SQL and Prisma as an
empty, default-deny baseline. Auth and Member administration add the admission
hook, normalized Member-email invariant, protected lookup and binding, owner
bootstrap, guarded browser sessions, bound-Member recovery, active-Member
listing, audited add/reactivation, and serialized final-Member-safe revocation.
A2 owns immutable transcripts and Role Brain versions, grounded drafts, human
edit lineage/exemptions, exact-version approvals, prompt/AI provenance, and
human-reviewed weekly diffs. A3 owns the Company-only generation lane, immutable
five-section versions and web citations, active-Member read/recovery/edit/refresh
commands, fenced worker completion, and the bounded monthly enqueue function.
A4 owns one Company-scoped Strategy root per Role, strict schema-v2 generated and
human-reviewed content with Brain-item, edit-reason, or exact Member-message
provenance; durable generation and agent intent; replay-safe Member commands;
stable workspace/conversation/readiness reads; and fenced worker registration,
claim, completion, failure, dead-letter, and recovery. Private conversation,
message, turn, source, and full-after-state proposal records are retained with
the Role, including while archived. The internal readiness lock is consumed only
inside protected A5 transactions and has no direct runtime grant. A4 stores fixed
reviewed production prompt provenance but activates no prompt or provider.
A5-02 owns a neutral, leased Crust account observation; independent Search,
Profile and legacy Contact proof projections; A-only attempt/endpoint permit
ledgers; and one aggregate token-rate row shared with B's existing Contact
permit. Later A5 migrations bind those controls to exact Run/import owners,
budgets, generations, receipts and durable completion state; production
provider selection remains separately gated. A5-12 adds exact-completion
Strategy expansion proposals and an independently gated OpenAI worker, while
keeping the prompt inactive and all Strategy changes behind Member confirmation.
These checked contracts do not prove hosted Auth or provider activation; other
slices continue to make forward-only schema changes when implementation reveals
a correction.

## Decisions at a glance

- Supabase PostgreSQL is canonical. Slack, Crust Data, Instantly, HeyReach, Clay, and AI providers are execution or presentation systems.
- The application starts as one database and one TypeScript modular monolith. Tables are grouped by domain, not split into services or databases.
- A `Person` is a stable human identity. A `Candidacy` is that person in one role and is what the product UI calls a Candidate.
- The PRD's Candidate pipeline is one exact state machine. Review disposition, enrichment, email eligibility, sequence execution, bounce, suppression, triage, and job state are orthogonal.
- Brains, Strategies, prompts, profile inputs, and campaign copy are immutable versions. Approval is a separate record, so approving content never rewrites its provenance.
- Business events are append-only. Mutable rows such as `candidacies` and `submissions` are current-state projections updated in the same transaction as their events.
- Every external side effect starts from a committed outbox event. External calls run only after the database transaction closes, and a lost outbox-to-Inngest handoff remains recoverable from PostgreSQL. Every external callback first enters a deduplicating inbox.
- Ordered SQL under `supabase/migrations/` is the sole DDL history under [ADR 0001](./adr/0001-supabase-sql-migrations.md). Prisma is query-only; never run competing migration authorities.
- The complete V1 relational table/enum skeleton is precreated as an empty, default-deny baseline under [ADR 0006](./adr/0006-precreated-v1-schema-baseline.md). Auth and Member administration own the first protected commands, narrow web grants, and repositories; every remaining capability still owns its protected surface, provider/workflow behavior, and later schema evolution.
- The internal app uses server-side Prisma access. The business schema is not exposed to the browser through the Supabase Data API.

## Schema and naming conventions

### PostgreSQL schemas

| Schema       | Owner                                 | Exposure                                                                                                      |
| ------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `auth`       | Supabase                              | Supabase-managed. Provena references only `auth.users.id`; Prisma must not manage this schema.                |
| `storage`    | Supabase                              | Supabase-managed. Provena does not migrate its internal tables.                                               |
| `app`        | Provena migrations                    | All business, event, integration, and reliability tables. Keep out of the Data API's exposed schema list.     |
| `private`    | Provena migrations                    | Protected command and Auth-hook functions only. Never expose through the Data API.                            |
| `api`        | Provena migrations, only if needed    | Optional future security-invoker views/RPCs. Empty in V1 unless a browser Data API use is deliberately added. |
| `public`     | Supabase/extensions only where needed | No Provena business tables. Revoke unnecessary `anon` and `authenticated` grants.                             |
| `extensions` | Supabase                              | Install supported extensions here rather than polluting `public`.                                             |

The Data API may remain enabled only for a deliberate REST/GraphQL use, but `app` must not be exposed. If Provena never uses database REST or GraphQL, disable the Data API entirely. Authentication and Storage are separate Supabase products and do not depend on browser access to business tables.

### Common conventions

- Primary keys are `uuid` with `gen_random_uuid()` defaults. External provider IDs remain `text`; never coerce them to integers.
- Timestamps are `timestamptz` in UTC. `occurred_at` means when the business/provider event happened; `recorded_at` means when Provena accepted it.
- Mutable projections have `created_at`, `updated_at`, and, where applicable, `archived_at`. Event and version rows have no `updated_at`.
- Mutable aggregate projections have `lock_version bigint NOT NULL DEFAULT 0`. Protected commands compare the caller's expected version/state/pointer and increment it atomically; provider handlers use idempotency keys in addition to optimistic concurrency.
- Human-entered emails and domains use `citext`; also store provider-safe normalized identifiers where exact matching matters.
- Money is integer minor units plus ISO currency, never floating point. Flexible AI artifacts use validated `jsonb`, while identities, relationships, states, and metric fields stay relational.
- Every JSON document has a `schema_version`; application Zod schemas validate it before write. Add a GIN index only after a demonstrated query needs it.
- User-facing records are archived or revoked rather than hard-deleted. `ON DELETE RESTRICT` is the default. Cascades are reserved for technical children of an aggregate that normal application code cannot delete.
- All timestamps that define metrics are stored, not reconstructed from `updated_at`.
- IANA time-zone names are stored on Companies and snapshotted on Roles. The database never stores ambiguous local timestamps.

The only initial application extension is `citext` for normalized case-insensitive identifiers. Modern Supabase PostgreSQL provides `gen_random_uuid()` without an application `pgcrypto` dependency; enable `pgcrypto` later only if an implemented database-side digest/HMAC feature actually needs it. Do not add `vector`, `pg_cron`, or search extensions until a real feature needs them.

## Aggregate map

```mermaid
flowchart TD
    MEMBER[Member / Auth] --> ROLE[Role]
    COMPANY[Company] --> ROLE
    COMPANY --> CB[Versioned Company Brain]
    ROLE --> RB[Versioned Role Brain]
    ROLE --> STRATEGY[Versioned Strategy]
    STRATEGY --> RUN[Sourcing Run]
    RUN --> RESULT[Run Result + Evaluation]
    PERSON[Person] --> CANDIDACY[Role-specific Candidacy]
    ROLE --> CANDIDACY
    RESULT --> CANDIDACY
    CANDIDACY --> STATE[Candidate State Events]
    CANDIDACY --> FEEDBACK[Feedback Events]
    CANDIDACY --> MEMBERSHIP[Campaign Membership]
    CAMPAIGN[Campaign] --> MEMBERSHIP
    MEMBERSHIP --> ENRICH[Enrichment + Contact Method]
    MEMBERSHIP --> MESSAGE[Conversations + Messages + Replies]
    MESSAGE --> SUBMISSION[Slack Submission + Decision]
    COMPANY --> SUPPRESSION[Company Suppression]
    PROVIDERS[Provider Connections] --> MAPS[Provider Mappings]
    OUTBOX[Outbox / Jobs] --> PROVIDERS
    PROVIDERS --> INBOX[Webhook Inbox / Sync Cursors]
```

## Controlled values

Use PostgreSQL enums, represented as Prisma enums, for stable domain state. Use checked `text` or lookup data for provider-specific values that will evolve independently.

| Controlled value           | Values                                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `member_status`            | `active`, `revoked`                                                                                                                                                                                         |
| `company_status`           | `active`, `archived`                                                                                                                                                                                        |
| `role_status`              | `draft`, `active`, `paused`, `archived`                                                                                                                                                                     |
| `candidate_pipeline_state` | `surfaced`, `cpl_approved`, `cpl_rejected`, `published`, `in_sequence`, `replied`, `submitted`, `client_approved`, `client_passed`, `introduced`, `scheduled`, `interviewing`, `offer`                      |
| `review_action`            | `approve`, `reject`, `skip`                                                                                                                                                                                 |
| `candidate_tier`           | Prefer `smallint` with `CHECK (tier BETWEEN 1 AND 3)` rather than an enum.                                                                                                                                  |
| `feedback_kind`            | `cpl_rejection`, `client_pass`, `strategy_edit`, `reply_label_correction`, `manual_note`, `triage_decline`, `candidate_not_interested`                                                                      |
| `brain_version_source`     | `ai`, `human_edit`, `import`                                                                                                                                                                                |
| `strategy_version_source`  | `brain_generated`, `prompt_generated`, `feedback_adjusted`, `human_edit`, `expansion`                                                                                                                       |
| `run_source`               | `crust_search`, `candidate_csv`, `linkedin_url_import`                                                                                                                                                      |
| `run_status`               | `queued`, `running`, `evaluating`, `partially_completed`, `completed`, `failed`, `cancelled`                                                                                                                |
| `reply_label`              | `interested`, `not_interested`, `other`                                                                                                                                                                     |
| `message_channel`          | `email`, `linkedin`, `slack`                                                                                                                                                                                |
| `message_direction`        | `inbound`, `outbound`, `internal`                                                                                                                                                                           |
| `submission_status`        | `draft`, `posting`, `pending`, `approved`, `passed`, `bypassed`, `post_failed`                                                                                                                              |
| `domain_status`            | `requested`, `provisioning`, `warming`, `ready`, `failed`, `retired`                                                                                                                                        |
| `inbox_warmup_status`      | `not_started`, `warming`, `ready`, `paused`, `failed`, `retired`                                                                                                                                            |
| `campaign_status`          | `draft`, `ready`, `launched`, `paused`, `archived`                                                                                                                                                          |
| `campaign_member_status`   | `pending_enrichment`, `email_eligible`, `linkedin_only`, `blocked`, `enrolled`, `completed`                                                                                                                 |
| `sequence_status`          | `pending`, `active`, `stopping`, `paused`, `completed_no_response`, `replied`, `bounced`, `suppressed`, `stopped`, `failed`                                                                                 |
| `contact_verification`     | `unverified`, `verified`, `invalid`, `risky`                                                                                                                                                                |
| `provider_key`             | Checked `text`, validated against the adapter registry. Initial values: `slack`, `crust`, `instantly`, `heyreach`, `clay`, `openai`, `granola`; do not use a PostgreSQL enum because providers will expand. |
| `connection_status`        | `pending`, `connected`, `degraded`, `disconnected`, `revoked`                                                                                                                                               |
| `work_status`              | `pending`, `processing`, `succeeded`, `failed`, `dead_lettered`, `cancelled`                                                                                                                                |
| `workload_lane`            | Checked `text`: `interactive`, `bulk`, `integration`, `recovery`. Inngest configuration owns concurrency; this value supports Provena-side observability.                                                   |
| `actor_kind`               | `member`, `person`, `external_user`, `system`, `provider`                                                                                                                                                   |

Do not use the Candidate pipeline enum for `skipped`, `ready`, `linkedin_only`, `bounced`, `suppressed`, `sequence_completed`, or `declined_in_triage`. Those are dispositions or operational conditions, not PRD funnel stages.

## Table catalog

All tables below live in `app` unless explicitly marked otherwise. `PK` means primary key, `FK` foreign key, and `UQ` unique constraint. Indexes listed are in addition to primary-key and unique indexes.

The catalog is intentionally normalized and represents the full PRD-capable V1. ADR 0006 precreates its dormant relational skeleton in one reviewed baseline migration so feature developers share the same table and enum vocabulary. Owning features activate behavior through protected commands, narrow grants, repositories, provider/workflow adapters, and focused forward migrations while preserving these boundaries. The inventory is:

| Domain                         | Tables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Access and operations          | `members`, `external_actors`, `audit_events`, `operator_activity_intervals`, `operator_tasks`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Companies and intake           | `role_requests`, `companies`, `company_profile_facts`, `roles`, `role_target_events`, `job_description_versions`, `intake_transcripts`, `transcript_lines`, `file_artifacts`, `imports`, `import_rows`, `exports`, `export_rows`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Brains and AI                  | `company_brains`, `company_brain_versions`, `company_brain_items`, `company_brain_sources`, `role_brains`, `role_brain_versions`, `role_brain_items`, `role_brain_item_evidence`, `role_brain_approvals`, `ai_prompt_versions`, `ai_runs`, `ai_run_sources`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Sourcing and review            | `strategies`, `strategy_versions`, `strategy_criteria`, `strategy_content_sources`, `strategy_approvals`, `strategy_ai_submission_policies`, `strategy_ai_submission_buckets`, `strategy_generation_jobs`, `strategy_expansion_proposals`, `strategy_feedback_reviews`, `strategy_feedback_review_inputs`, `sourcing_runs`, `sourcing_run_jobs`, `sourcing_run_continuations`, `sourcing_run_completion_revisions`, `sourcing_run_retry_authorizations`, `sourcing_run_retry_items`, `sourcing_run_terminal_actions`, `sourcing_batch_runtime_policy`, `people`, `person_identifiers`, `person_profile_snapshots`, `person_highlights`, `candidacies`, `sourcing_run_results`, `sourcing_evaluation_work_items`, `sourcing_scoring_cost_policies`, `sourcing_evaluation_attempts`, `sourcing_evaluation_call_permits`, `sourcing_evaluation_replacement_authorizations`, `candidate_evaluations`, `criterion_evaluations`, `review_actions`, `review_bulk_operations`, `candidate_state_events`, `feedback_events` |
| Contact safety                 | `contact_methods`, `enrichment_attempts`, `company_suppressions`, `company_suppression_identifiers`, `suppression_events`, `contact_safety_subjects`, `contact_safety_checks`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Outreach                       | `sending_policy`, `sending_domains`, `sending_inboxes`, `campaigns`, `campaign_versions`, `campaign_steps`, `campaign_copy_drafts`, `campaign_publication_batches`, `campaign_batch_dismissals`, `campaign_memberships`, `sequence_enrollments`, `sequence_step_executions`, `sending_outbound_evidence_acknowledgements`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Messaging and client decisions | `conversations`, `messages`, `message_participants`, `message_delivery_events`, `replies`, `reply_label_events`, `triage_edge_cases`, `message_drafts`, `message_draft_sources`, `submissions`, `submission_decisions`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Integrations                   | `provider_connections`, `slack_installations`, `slack_channels`, `provider_object_mappings`, `integration_sync_cursors`, `oauth_states`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Reliability                    | `webhook_dedupe_keys`, `webhook_inbox`, `outbox_events`, `idempotency_records`, `job_runs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### 1. Identity, access, activity, and audit

#### `members`

The editable Google-email allowlist and durable CPL identity.

| Column                     | Type            | Rules                                                                                      |
| -------------------------- | --------------- | ------------------------------------------------------------------------------------------ |
| `id`                       | `uuid`          | PK                                                                                         |
| `auth_user_id`             | `uuid?`         | UQ; raw-SQL FK to `auth.users(id)` using only the managed table's PK; `ON DELETE SET NULL` |
| `email`                    | `citext`        | UQ, required; a database check enforces the canonical lowercase visible-ASCII form         |
| `display_name`             | `text?`         | Google profile snapshot                                                                    |
| `avatar_url`               | `text?`         | Google profile snapshot                                                                    |
| `status`                   | `member_status` | Default `active`                                                                           |
| `added_by_member_id`       | `uuid?`         | Self FK                                                                                    |
| `revoked_by_member_id`     | `uuid?`         | Self FK                                                                                    |
| `added_at`, `revoked_at`   | `timestamptz?`  | A revoked member must have `revoked_at`; an active one must not                            |
| `last_authenticated_at`    | `timestamptz?`  | Operational visibility                                                                     |
| `lock_version`             | `bigint`        | Optimistic concurrency projection                                                          |
| `created_at`, `updated_at` | `timestamptz`   | Required                                                                                   |

Indexes: `(status, email)`. Never delete a Member referenced by historical work. Re-adding an email reactivates the same row. An OAuth user is allowed only when the verified Google email matches an active Member; bind `auth_user_id` atomically on first authorized login.

#### `external_actors`

Client-side people observed through Slack or another provider, without creating client logins.

Critical columns: `id`, `provider_connection_id`, `provider`, `external_workspace_id`, `external_user_id`, `display_name`, `email`, `first_seen_at`, `last_seen_at`, `metadata_json`. UQ `(provider_connection_id, external_workspace_id, external_user_id)`. A Slack decision or thread comment references this row so historical authorship survives profile changes.

#### `audit_events`

Append-only security and administrative audit: allowlist changes, settings changes, manual overrides, merges, suppression changes, and privileged reads/exports.

Critical columns: `id`, `action`, `resource_type`, `resource_id`, `actor_kind`, nullable `member_id`, nullable `actor_person_id`, nullable `external_actor_id`, nullable `actor_provider_connection_id`, `request_id`, `correlation_id`, redacted `before_json`, redacted `after_json`, `ip_hash`, `user_agent`, `occurred_at`, `recorded_at`. Check actor columns agree with `actor_kind`. Index `(resource_type, resource_id, occurred_at DESC)`, `(member_id, occurred_at DESC)`, and `(request_id)`.

#### `operator_activity_intervals`

Finalized, append-only active-work intervals used for CPL minutes per approved candidate.

Critical columns: `id`, `member_id`, nullable `role_id`, nullable `candidacy_id`, `surface` (`review`, `triage`, `sourcing`, `outreach`, `other`), `started_at`, `ended_at`, `active_seconds`, `session_key`, `recorded_at`. UQ `(member_id, session_key, started_at)`; checks require positive duration and `active_seconds <= ended_at - started_at`. Record active intervals, not page-open wall time; do not retain high-frequency heartbeat rows after compaction.

### 2. Companies, Roles, intake, and files

#### `role_requests`

Optional audit for Slack-originated new-role requests and the keyword-alert “Should.” Columns: `id`, `company_id`, `slack_channel_id`, `external_message_id`, nullable `requested_by_external_actor_id`, `message_text`, `detected_keywords_json`, `status` (`noticed`, `converted`, `dismissed`), nullable `converted_role_id`, nullable `assigned_member_id`, `occurred_at`, `recorded_at`. UQ `(slack_channel_id, external_message_id)`; index `(status, occurred_at DESC)`. V1 can leave this table empty when the CPL notices and creates a Role manually; implementing keyword alerts should normalize the Slack message here and create one deduplicated operator Task.

#### `companies`

One client account.

| Column                     | Type             | Rules                                                |
| -------------------------- | ---------------- | ---------------------------------------------------- |
| `id`                       | `uuid`           | PK                                                   |
| `name`                     | `text`           | Required                                             |
| `slug`                     | `citext`         | UQ; internal stable URL key                          |
| `primary_domain`           | `citext?`        | Normalize to a hostname, not a URL                   |
| `status`                   | `company_status` | Default `active`                                     |
| `time_zone`                | `text?`          | Valid IANA name; nullable only during setup          |
| `business_calendar_code`   | `text`           | Default policy such as `US_WEEKDAYS`; definition TBD |
| `created_by_member_id`     | `uuid`           | FK `members`                                         |
| `lock_version`             | `bigint`         | Optimistic concurrency projection                    |
| `created_at`, `updated_at` | `timestamptz`    | Required                                             |
| `archived_at`              | `timestamptz?`   | Required when status is `archived`                   |

Indexes: `(status, name)`. Inline creation can create a Company with only its name, so its time zone may be null during setup. A Role cannot activate until an explicit Company/Role IANA time zone is present. Do not persist rollup counters here; derive them from Roles, state events, messages, and decisions.

#### `roles`

The current projection for one job being filled.

| Column                                     | Type           | Rules                                                                |
| ------------------------------------------ | -------------- | -------------------------------------------------------------------- |
| `id`                                       | `uuid`         | PK                                                                   |
| `company_id`                               | `uuid`         | FK `companies`, required                                             |
| `title`                                    | `text`         | Required; Company + title is the minimum create payload              |
| `status`                                   | `role_status`  | Default `draft`                                                      |
| `hiring_manager_name`                      | `text?`        | Editable                                                             |
| `hiring_manager_email`                     | `citext?`      | Valid email when present                                             |
| `scheduling_url`                           | `text?`        | Allowlisted `https` URL                                              |
| `slack_channel_id`                         | `uuid?`        | FK `slack_channels`; channel must belong to the same Company         |
| `assigned_member_id`                       | `uuid?`        | FK active `members`; nullable while draft                            |
| `current_job_description_id`               | `uuid?`        | FK `job_description_versions`; ownership checked with a composite FK |
| `weekly_approval_target`                   | `smallint`     | Default `3`; check `1..50`; current projection                       |
| `client_review_enabled`                    | `boolean`      | Default `true`                                                       |
| `time_zone`                                | `text?`        | Snapshot from Company; nullable only while Draft                     |
| `intake_occurred_at`                       | `timestamptz?` | Explicit metric start; not inferred from upload time                 |
| `created_by_member_id`                     | `uuid`         | FK `members`                                                         |
| `lock_version`                             | `bigint`       | Optimistic concurrency projection                                    |
| `created_at`, `updated_at`                 | `timestamptz`  | Required                                                             |
| `activated_at`, `paused_at`, `archived_at` | `timestamptz?` | Lifecycle timestamps                                                 |

Indexes: `(status, updated_at DESC)`, `(company_id, status)`, `(assigned_member_id, status)`. A check/transition function keeps lifecycle timestamps consistent and blocks activation without a time zone. The dashboard maps `paused` Roles into the Active tab and renders their Paused status explicitly, so an operational Role never disappears from all three V1 views.

The publish-gate query is computed, not stored: current JD has usable text, Role has a healthy Slack channel, and at least one of the Role's mailboxes can send. Publishing must re-check these conditions transactionally rather than trust a UI checklist.

#### `role_target_events`

Append-only weekly-SLA history. Columns: `id`, `role_id`, `sequence_number`, `old_target`, `new_target`, `effective_at`, `actor_member_id`, `reason`, `recorded_at`. Check targets `1..50`; UQ `(role_id, sequence_number)` and `(role_id, effective_at)` so two target values cannot become effective simultaneously. Index `(role_id, effective_at DESC)`. Role creation writes sequence 1 in the same transaction as the Role.

#### `job_description_versions`

Immutable JD input and extraction history.

Critical columns: `id`, `role_id`, `version_number`, `source_kind` (`url`, `pasted_text`, `uploaded_file`), `source_url`, `pasted_text`, `extracted_text`, `effective_text`, `fetch_status`, `fetch_error_code`, `fetched_at`, nullable `file_artifact_id`, `content_checksum`, `created_by_member_id`, `created_at`. UQ `(role_id, version_number)` and `(id, role_id)` for safe current-pointer FKs. Require the appropriate source field for `source_kind`, and require nonblank `effective_text` before it satisfies the gate. Source identity and authorship fields never change and deletion is rejected; fetch/extraction fields may advance until `fetch_status = succeeded`, after which the complete row is immutable. Store sanitized text; a raw fetched artifact may live in private Storage under short retention.

#### `intake_transcripts`

Immutable Granola paste/upload records. Columns: `id`, `role_id`, `version_number`, `source_kind` (`granola_paste`, `granola_upload`), `raw_text`, nullable `file_artifact_id`, `call_occurred_at`, `captured_at`, `content_checksum`, `created_by_member_id`, `created_at`. UQ `(role_id, version_number)`. `call_occurred_at` can initialize `roles.intake_occurred_at` only after a CPL confirms it.

#### `transcript_lines`

Stable source anchors for Brain evidence. Columns: `id`, `transcript_id`, `line_number`, optional `speaker_label`, `text`, optional `started_offset_ms`, `content_checksum`. UQ `(transcript_id, line_number)`. Lines are immutable; replacing a transcript creates another transcript version.

#### `file_artifacts`

Application metadata for objects whose bytes live in Supabase Storage. This deliberately uses a different name from Supabase's managed `storage.objects` table and has no database FK into that schema.

Critical columns: `id`, `bucket`, `object_path`, `purpose`, nullable `company_id`, nullable `role_id`, `original_filename`, `media_type`, `size_bytes`, `sha256`, `retention_class`, `uploaded_by_member_id`, `created_at`, `expires_at`, `deleted_at`, `scan_status`. UQ `(bucket, object_path)`; index `(purpose, expires_at)` for lifecycle jobs. Object paths use opaque IDs and never PII-bearing filenames.

#### `imports` and `import_rows`

Durable audit for candidate CSVs, pasted LinkedIn URL batches, and optional DNC CSVs.

- `imports`: `id`, `type` (`candidate_csv`, `linkedin_urls`, `do_not_contact_csv`), `company_id`, nullable `role_id`, nullable `file_artifact_id`, `status`, `row_count`, `succeeded_row_count`, `failed_row_count`, `created_by_member_id`, `created_at`, `completed_at`, `error_summary`; counts are nonnegative and succeeded plus failed cannot exceed total rows. Composite artifact FKs retain the Import's Company and, when present, exact Role provenance.
- `import_rows`: `id`, `import_id`, `row_number`, short-retention `raw_json`, `normalized_json`, `status`, `error_code`, nullable `person_id`, nullable `candidacy_id`, nullable `suppression_id`, `processed_at`. UQ `(import_id, row_number)`.

Indexes: `imports(company_id, created_at DESC)`, `import_rows(import_id, status)`. DNC CSV support and manual suppression share the same suppression write path; retaining this structure costs little even if DNC CSV is descoped from the first pilot.

#### `exports` and `export_rows`

Audit one-click HeyReach exports without making the CSV canonical.

- `exports`: `id`, `type` (`heyreach_candidates`), `company_id`, `role_id`, `campaign_id`, `file_artifact_id`, `format_version`, `created_by_member_id`, `created_at`, `idempotency_key` (UUID), `request_hash` (canonical format/Role/scope SHA-256); UQ `(campaign_id, idempotency_key)`.
- `export_rows`: `id`, `export_id`, copied `campaign_id`, `row_number`, `candidacy_id`, `campaign_membership_id`, `linkedin_url_snapshot`, `created_at`; UQ `(export_id, row_number)` and `(export_id, candidacy_id)`. Composite FKs require the row's Export and Campaign Membership to agree on Campaign and Candidacy.

M6 (`20260907103253_heyreach_export`) makes exports and their row snapshots
immutable. The CSV is an original-byte artifact in the private `heyreach-exports`
bucket (`retention_class = engagement`); no expiry, deletion or orphan sweeper
is implemented. A future retention change needs its own reviewed recovery and
unknown-commit contract. Membership and message records remain operational
truth; downloading an export never regenerates it from those current rows.

### Bounce applications

Record what one persisted hard bounce did, once, per named membership.

- `contact_bounce_applications`: `id`, `delivery_event_id`, `campaign_membership_id`, `publication_batch_id`, `contact_method_id`, `person_id`, `outcome` (`invalidated` | `already_terminal` | `selection_mismatch` | `status_conflict`), `observed_at`, `invalidated_at`, `applied_at`, `blocked_other_eligible_count`, `untouched_enrolled_count`, `correlation_id`; UQ `(delivery_event_id, campaign_membership_id, contact_method_id)`. A trigger refuses every update and delete.

M7 (`20260907221500_contact_invalidation`) adds the worker-only
`private.invalidate_contact_method_for_bounce`. It proves the delivery event is a
persisted `bounced`/`hard_bounce` whose message, enrollment, contact and
membership agree before it takes Person, contact and sorted membership locks. The
contact is invalidated once and keeps its first invalidation time; the named
membership is applied independently; other still-selectable eligible memberships
of the same address are blocked across Companies; other enrolled memberships are
counted and left for their own observation. Exact replay repeats the original
outcome and counts without a second audit. Nothing here creates a suppression,
selects another address, writes an attempt or calls a provider.

M7 also drops the baseline `sequence_enrollments_membership_contact_fkey`. That
key pinned an enrolled member's selection to its enrollment address, which cannot
hold once M1 requires a bounced membership to clear its selection. The enrollment
keeps its address-to-Person key and its membership key, and still records the
address it used.

### Webhook intake and observations

Land an authenticated provider delivery durably, then separate the facts it
carries from the state transitions they justify.

- `provider_connections.public_id`: a non-secret routing segment for the inbound
  path, unique and generated. It authenticates nothing; the bearer is the whole
  authentication, and an unknown segment must be answered exactly as a wrong
  bearer is so the segment cannot be enumerated by anyone without the bearer.
- `webhook_inbox.outcome_code`: `applied` | `informational` | `unknown_event` |
  `unmatched`, and only on a `succeeded` row. `last_error_code` cannot carry a
  successful outcome without lying about it, and an invalid known payload, an
  unmatched identity and a retryable failure must stay distinct.
- `sending_observations`: one immutable provider fact — kind, connection,
  provider resource identity, occurrence, resource-creation and receipt times
  kept apart, content `evidence_sha256`, protected `webhook_inbox_id` evidence,
  an `unresolved` | `attributed` | `conflict` association and a `pending` |
  `applied` | `not_applicable` application marker; UQ
  `(provider_connection_id, evidence_sha256)`. A trigger refuses every delete
  and every change to a fact column, permitting only the two markers to move,
  and refuses returning an applied fact to the queue.
- `sending_outbound_evidence_acknowledgements`: one exact outbound provider
  resource consumed by history reconciliation, including private mailbox and
  recipient addresses and private subject/body evidence. The external resource
  key is unique per connection and a canonical SHA-256 makes replay exact even
  after redaction. All runtime roles are default-denied direct table access;
  worker security-definer functions return only closed outcomes, while the
  backup role is the sole direct reader. Private address/content columns expire
  ninety days after acknowledgement and the bounded worker cleanup redacts them.
  Before that transition `body_text` is never SQL NULL: provider-omitted content
  is represented by an empty body plus `body_unavailable = true`, so NULL content
  is possible only alongside `content_redacted_at`. Cleanup retains only
  non-content identity, disposition, references, availability marker, and digest.
- `enrollment_conversations`: one enrollment to one provisional conversation,
  unique on the enrollment and keyed to the conversation's own owner scope. It
  exists because a null provider thread is never its own dedupe key.
- `reply_classification_handoffs`: one durable reply identity with
  `pending` | `accepted` | `failed`, dispatch attempt and generation,
  `next_retry_at` and Triage's acknowledgement, which is scoped to the exact
  generation it answered.
- `operator_tasks.webhook_inbox_id`: the delivery a task could not place.

M12 (`20260908050000_webhook_intake_and_observations`) adds the worker-only
`private.accept_webhook_event`, which writes the dedupe identity, the inbox row
and the processing wake in one command or none of them. Dedupe is content
identity rather than transport metadata: the provider signs nothing, supplies no
delivery identifier and retries carry their original timestamps, so the only
defence against a replay is that the same content lands once. Payload retention
is thirty days and the dedupe identity expires after seven, above the provider's
three-day retention, so disposable transport identity expires before the payload
it guarded. `claim_webhook_deliveries` is scan-shaped so the one-minute recovery
cron can re-drive a crashed claim on any connection; `finalize_webhook_delivery`
and `record_webhook_failure` are fenced on the exact claim token.
`find_enrollment_for_webhook` requires the declared connection, the provider
campaign and the historical address ownership to agree, and treats a supplied
enrollment identifier that disagrees as contradictory evidence rather than
authority; two owners of one address in one provider campaign is a conflict, not
a chosen winner.

M12 reduces no fact into domain state. A known fact is recorded and left
`pending` for the consumer that owns its reduction, because this slice cannot
finalize a known fact merely because its consumer has not landed. A bounce
belongs to M7's contact invalidation above and writes no suppression row; a
complaint reaches suppression only through the shared Company cascade, never
through a second writer here; V1 has no unsubscribe. `record_reply` is the one
place a fact and a transition commit together, writing the inbound message, the
reply and its pending handoff with an identifiers-only event: a reply without a
handoff is a reply nobody will triage, and publisher acceptance of that event is
not Triage's acknowledgement. The workflows route and processor use these
commands through the worker role, but create no webhook subscription, make no
provider call and send no email.

The five protected export functions validate the active Member pair and exact
Role. Same-key replay precedes current eligibility; commit serializes on the
campaign, locks Person/descendant rows in the shared order and compares the
complete ordered membership/normalized-URL snapshot. Automatic campaign/batch
scope excludes prior exported members; explicit one-member scope can re-export
LinkedIn-only or bounced members. Missing URLs are named skips. No suppression,
publication or email state is changed and no outbox or provider call is made.

The upgrade refuses any unexpected pre-existing `exports` row before adding
required identity columns; no original scope or request identity is fabricated.
See the [M6 preflight and recovery rule](./OPERATIONS_RUNBOOKS.md#heyreach-export-m6-preflight-and-recovery)
and [exact SQL/Storage catalogue](./SUPABASE_IMPLEMENTATION.md#storage-implementation).

### 3. Versioned Brains and AI provenance

#### `company_brains`, `company_brain_versions`, and `company_brain_items`

`company_brains` is the stable aggregate root: `id`, UQ `company_id`, nullable `current_version_id`, `lock_version`, `created_at`, `updated_at`. The current pointer must target a version in the same Brain.

`company_brain_versions` is immutable: `id`, `company_brain_id`, `version_number`, nullable `parent_version_id`, `source`, `schema_version`, `content_checksum`, `section_coverage_json`, nullable `ai_run_id`, nullable `created_by_member_id`, `created_at`. UQ `(company_brain_id, version_number)` and `(id, company_brain_id)`, with one schema-v2 Company version per non-null AI run. The v2 coverage manifest contains every fixed PRD section and records supported/unknown coverage plus `ai_researched`, `cpl_edited`, `mixed`, or carried-forward `legacy_unverified` provenance. Insert and pointer guards validate source/author/run lineage, exact coverage, item cardinality, and evidence before a v2 version becomes current.

`company_brain_items` stores the fixed sections in a form that remains editable and sourceable: `id`, `company_brain_version_id`, `section` (`what_they_do`, `stage_and_funding`, `competitor`, `talent_source`, `selling_point`), `display_text`, nullable `structured_value_json`, `ordinal`, nullable-compatible `stable_key`, `origin_kind`, `parent_item_id`, and `created_by_member_id`. Schema-v2 rows require the lineage and origin fields; schema-v1 rows remain readable without rewriting immutable history. UQ `(company_brain_version_id, section, ordinal)` and partial UQ `(company_brain_version_id, stable_key)`. The current-pointer guard requires every researched item to have a same-version citation and forbids machine evidence on human or legacy items; uncovered facts remain empty rather than guessed.

#### `company_brain_sources`

Web provenance for research output. Columns: `id`, `company_brain_version_id`, nullable `company_brain_item_id`, `url`, `title`, optional short `supporting_excerpt`, `publisher`, `published_at`, `retrieved_at`, `content_checksum`. UQ `(company_brain_version_id, url, company_brain_item_id)`. Store citations, not copied webpages.

#### `role_brains`, `role_brain_versions`, and `role_brain_items`

`role_brains`: `id`, UQ `role_id`, `current_version_id`, `latest_approved_version_id`, `lock_version`, `created_at`, `updated_at`. Both pointers use ownership-safe composite FKs.

`role_brain_versions`: `id`, `role_brain_id`, `version_number`, nullable `parent_version_id`, `source`, `schema_version`, `content_checksum`, `section_coverage_json`, nullable `transcript_id`, nullable `ai_run_id`, nullable `created_by_member_id`, `created_at`. UQ `(role_brain_id, version_number)`. `section_coverage_json` must contain every fixed PRD section with `covered` or `not_covered`, so an absent item is visibly intentional rather than indistinguishable from an extraction failure. Creating an edit copies unchanged items into a new version; no version row is updated in place.

`role_brain_items`: `id`, `role_brain_version_id`, `stable_key`, `section` (`must_have`, `nice_to_have`, `anti_pattern`, `target_company`, `target_background`, `salary_band`, `location_rule`, `seniority`, `selling_point`), `display_text`, nullable `structured_value_json`, `ordinal`, `origin_kind` (`ai_extracted`, `human_authored`), nullable `parent_item_id`, `created_by_member_id`, and nullable `evidence_exemption_reason`. `created_by_member_id` is required only for human-authored items. UQ `(role_brain_version_id, section, ordinal)` and `(role_brain_version_id, stable_key)`. A field marked `not_covered` has no invented item; the UI renders the fixed section as visibly empty from the coverage manifest. Copied/edited items retain lineage through `parent_item_id`; AI-origin lineage remains evidence-required unless a human explicitly authors a replacement item.

#### `role_brain_item_evidence`

Many-to-many grounding from a Role Brain item to exact transcript lines. Columns: `role_brain_item_id`, `transcript_line_id`, optional `supporting_excerpt`, `created_at`; composite PK `(role_brain_item_id, transcript_line_id)`. A deferred constraint trigger or protected domain write checks the transcript belongs to the same Role. Every nonblank AI-origin item requires at least one evidence row before its version can become current/approved; a human-authored item may be source-free only with an explicit exemption reason and Member author.

#### `role_brain_approvals`

Append-only human gate: `id`, UQ `role_brain_version_id`, `approved_by_member_id`, `approved_at`. Approval updates `role_brains.latest_approved_version_id` in the same transaction. If the current version is edited after approval, the new version is unapproved and new sourcing runs are blocked until it is approved.

#### `role_brain_change_sets`, `role_brain_change_proposals`, and proposal evidence

`role_brain_change_sets` stores one durable weekly comparison attempt for an
exact `role_brain_id`, `transcript_id`, and `base_version_id` tuple, plus its AI
Run, bounded attempt number, optional one-to-one predecessor, status, optimistic
`lock_version`, creator/correlation IDs, completion/error state, and optional
applied version. Attempt lineage is immutable, advances by exactly one from a
failed or dead-lettered predecessor, and permits only one pending or processing
attempt for the tuple. Generation can make the set reviewable or terminal but
never changes either Brain version pointer. A base that is no longer current
marks the set stale rather than rebasing it. A worker claim carries a stored
120-second UUID fence and at most six executions. Redelivery keeps a live lease
retryable and terminalizes an expired claim; a newer transcript terminalizes
the pinned comparison as stale, and completion or failure with an old token
changes no row. The Role, Brain,
change set, job, and AI rows use the same lock order as transcript intake so a
concurrent upload has one deterministic winner. The protected Member command
creates at most one successor from an exact failed or dead-lettered attempt,
rechecks the active Role/Company, current Brain/lock, latest transcript and
active prompt under that lock order, and emits an IDs-only event caused by the
predecessor event. The recovery read distinguishes fresh, obsolete-base, exact
retry, exhausted, and no-action states.

Ordered `role_brain_change_proposals` rows contain a fixed Brain section, an
`add`, `change`, or `remove` operation, the existing stable key/checksum where
applicable, the proposed text where applicable, and an append-only human decision
with its author and timestamp. `role_brain_change_proposal_evidence` links every
proposal to an exact line in the selected same-Role weekly transcript. Protected
decision commands use the change-set lock and make identical retries idempotent;
a final decision cannot be reversed.

Applying a fully decided, exact-base set copies the immutable base once. Accepted
changes preserve stable keys and parent lineage, accepted additions receive
deterministic stable keys, and accepted add/change items cite weekly evidence;
accepted removals are omitted. All-rejected application creates no version.
Application never updates `latest_approved_version_id`, so a created current
version is unapproved and the A2 readiness gate relocks until explicit approval.

#### `ai_prompt_versions`

Immutable code-and-schema provenance. Columns: `id`, `capability`, `version_number`, `provider`, `model_default`, `prompt_template`, `output_schema_json`, `schema_hash`, `created_at`, `activated_at`, `retired_at`. UQ `(capability, version_number)`; a partial UQ on `capability WHERE activated_at IS NOT NULL AND retired_at IS NULL` permits at most one active version per capability. Prompt/model/schema content and creation identity never change and deletion is rejected. Lifecycle timestamps move only forward: activation cannot predate creation, retirement requires a prior activation, and neither nonnull timestamp can later change.

Prompt versions are release-shipped by migrations and are therefore
`migration-recreated`, not exported, in the production backup classification.
Recovery replays their defining migration and must not restore the same immutable
row a second time.

#### `ai_runs`

One durable model invocation. Columns: `id`, `capability`, `prompt_version_id`, `provider`, `model`, `status`, `idempotency_key`, `input_manifest_json`, `output_json`, `output_schema_version`, `error_code`, redacted `error_detail`, `input_token_count`, `output_token_count`, `total_token_count`, `cost_minor`, `currency`, nullable `job_run_id`, `execution_attempt_number`, and `provider_response_id`, `tool_call_count`, `usage_measurement_status`, `cost_calculation_status`, `started_at`, `completed_at`, `created_at`. A3 attaches one immutable run to each fenced provider execution and records explicit reported/unknown usage and calculated/unknown cost semantics. The additive columns remain nullable for older A2 rows, so zero does not retroactively claim measured usage or cost. UQ `(capability, idempotency_key)` and partial UQ `(job_run_id, execution_attempt_number)`. Index `(capability, created_at DESC)` and `(status, created_at)`. Raw chain-of-thought is never requested or stored.

#### `ai_run_sources`

Grounding manifest for an AI run: `ai_run_id`, `ordinal`, `source_type`, `source_id`, `content_checksum`, `source_label`; composite PK `(ai_run_id, ordinal)`. `source_type/source_id` is a typed application reference because one FK cannot target every versioned source. Domain services validate each reference and the checksum makes later drift visible.

### 4. Strategies, sourcing, evaluation, and review

#### `strategies` and `strategy_versions`

`strategies` is one stable Strategy aggregate per Role: `id`, UQ `role_id`,
copied `company_id`, nullable `current_version_id`, nullable
`latest_approved_version_id`, `lock_version`, `created_at`, and `updated_at`.
Composite keys keep the root, Role, Company, and versions in one scope. The A4
migration backfills every existing Role and a deferred compatibility trigger
creates the root for both legacy Role-create commands before commit.

`strategy_versions` is immutable and keeps Filters distinct from Criteria:

| Column                                                        | Type               | Rules                                                                                                               |
| ------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `id`                                                          | `uuid`             | PK                                                                                                                  |
| `strategy_id`, `role_id`, `company_id`                        | `uuid`             | Exact copied aggregate scope                                                                                        |
| `version_number`                                              | `integer`          | UQ with `strategy_id`; parent must be the immediately preceding version                                             |
| `parent_version_id`                                           | `uuid?`            | FK prior version in the same Strategy                                                                               |
| `schema_version`                                              | `integer`          | Existing rows are `1`; all new A4 writers explicitly write strict schema `2`                                        |
| `source`, `creation_channel`                                  | enum / `text`      | Schema-v2 generation is `brain_generated` / `brain_generation`; direct review is `human_edit` / `direct_edit`       |
| `role_brain_id`, `role_brain_version_id`                      | `uuid`             | Exact approved Role Brain root/version input                                                                        |
| `company_brain_id`, `company_brain_version_id`                | `uuid`             | Exact supported, non-legacy Company Brain root/version input                                                        |
| `filters_schema_version`, `criteria_schema_version`           | `integer?`         | Both exactly `1` for schema 2                                                                                       |
| `mapping_contract_id`                                         | `text?`            | Exact supported Crust mapping contract for schema 2                                                                 |
| `filters_json`                                                | `jsonb`            | Strict provider-neutral typed filter AST, never raw Crust parameters                                                |
| `content_checksum`, `grounding_checksum`                      | `text?`            | Lowercase SHA-256 over database-built canonical content and ordered provenance manifests                            |
| `filters_display_text`, `criteria_display_text`               | `text`             | Deterministically rendered from canonical blocks                                                                    |
| `generation_prompt`                                           | `text?`            | Legacy-only prompt text; schema 2 keeps prompt content in immutable prompt provenance                               |
| `change_reason`, `readable_diff_json`                         | `text?` / `jsonb?` | Direct edits require the normalized reason and schema-1 changed-block manifest; both are absent from generated rows |
| `ai_run_id`, `initiated_by_member_id`, `created_by_member_id` | `uuid?`            | Exact machine run/requester or direct human-author attribution according to channel                                 |
| `created_at`                                                  | `timestamptz`      | Required                                                                                                            |

The filter AST translates inside the Crust adapter. Do not store Crust's request shape as the canonical Strategy. A separate provider query snapshot belongs to the Sourcing Run.

#### `strategy_criteria`

Immutable criteria within a version. Columns: `id`, `strategy_version_id`,
`criterion_key`, `label`, `description`, `effect` (`positive`, `penalty`,
`hard_exclude`), nullable `weight_label`, nullable numeric `weight`, ordered
`hard_constraint_filter_ids`, `ordinal`, and grandfathered optional
`source_role_brain_item_key`. Schema 2 permits magnitudes `1..3`, derives the
effect-sensitive label, and requires every logical hard Filter exactly once in
readable hard-exclude Criteria. Generated content also cites every pinned Role
Brain anti-pattern from a penalty or hard-exclude Criterion. Scores and tier
thresholds remain code-owned; Criteria do not embed executable code.

#### `strategy_content_sources`

Immutable, complete provenance for every schema-v2 Filter leaf and Criterion.
The PK-level identity is `(strategy_version_id, block_kind, item_key,
source_ordinal)`. A strict XOR points to an item in the exact pinned Role or
Company Brain version, a normalized direct-edit reason, or the exact originating
Strategy-agent Member message; it stores the content checksum and keeps source
ordinals contiguous. Generated coordinate centers are accepted only when the
same leaf cites a Brain item carrying the exact range-checked, six-decimal
coordinate pair. Deferred aggregate validation rebuilds canonical content and
grounding, checks both hashes, rejects missing/extra/unsorted grounding, and
closes the version/job/AI-run/proposal provenance graph before commit.

Direct edits copy exact provenance for byte-stable items. Each new or changed
item instead receives one `human_reason` source whose checksum covers the
normalized edit reason; the public grounding manifest represents it with the
fixed `strategy_direct_edit_reason` alias rather than exposing a Member or
Feedback identifier. A confirmed agent proposal instead attributes each changed
item to the immutable originating message through the fixed
`strategy_agent_member_message` alias. The confirming Member is recorded
separately on the proposal resolution and Feedback Event.

#### `strategy_approvals`

Append-only gate: `id`, UQ `strategy_version_id`, explicit
`approval_schema_version`, copied `strategy_id`, `role_id`, `company_id`,
`strategy_content_checksum`, `approved_by_member_id`, and `approved_at`.
Migration-backfilled schema-1 approvals keep the copied fields null and remain
loadable by a triggers-enabled data-only restore. Schema-2 approvals require all
copied fields and exact version scope/checksum. The discriminator is non-null
and has no runtime default: `private.approve_strategy` explicitly writes version
2, while only trusted migration/restore paths can reproduce a version-1 row. The
same transaction advances the latest-approved pointer and root lock; an exact
repeat replays the existing approval rather than appending another. Only an
approved Strategy whose exact Brain inputs and supported schema/mapping remain
current can become ready for the protected Sourcing Run command.

`private.edit_strategy` requires the active Member/Auth pair and exact current
version, checksum, and root lock. An ordinary command replaces either Filters or
Criteria. The sole two-block `hard_exclusion_bundle` may change the hard Filter
set and matching `hard_exclude` Criteria, plus only the bounded root movement
needed for one correlated same-employment group; every non-hard Criterion,
including its relative order and semantic fields, remains exact. Its stored
ordinal may only compress around an added or removed hard Criterion. A material edit atomically
appends one immutable version and one Feedback Event; replay and canonical no-op
append neither. The prior approval remains historical, so the new current
version is not ready until separately approved.

`private.load_approved_strategy_for_sourcing` is worker-only. It returns content
only for `ready`; every failure is content-free and uses exactly one of
`role_or_company_inactive`, `role_brain_not_approved`,
`role_brain_schema_unsupported`, `company_brain_missing`,
`company_brain_schema_unsupported`, `company_brain_legacy_unverified`,
`strategy_missing`, `strategy_schema_unsupported`, `strategy_unapproved`, or
`strategy_upstream_stale`. The internal, ungranted
`private.lock_current_approved_strategy_for_sourcing` takes the Role and exact
Strategy ID/version/lock/checksum/mapping/schema expectations, repeats the same
readiness check under aggregate locks, and returns
`expected_snapshot_mismatch` when those caller expectations no longer match.

#### `strategy_ai_submission_policies`, `strategy_ai_submission_buckets`, and `strategy_generation_jobs`

The release-recreated Strategy policy has fixed reviewed UUID
`a4000000-0000-4000-8000-000000000001`, definition hash
`f9bcf68aad03bcbd45f6d6c1b0f2f12130b6616929e344808b773a89ebfa4402`,
and a limit of five generation submissions per active Member, Role, and UTC
day. A bucket pins the policy active when that day was first used, so a same-day
policy rotation cannot reinterpret an existing counter. Policies are immutable
and migration-recreated; buckets are exported durable state.

`strategy_generation_jobs` is the immutable one-to-one detail for a
`generate-strategy-v1` `job_runs` row. It pins exact Strategy base
version/snapshot checksum/root lock; Role and Company Brain
root/version/checksum/lock; requester; prompt ID/schema hash; bucket policy;
initial outbox ID; coverage/input-manifest hashes; optional terminal predecessor;
and one nullable result version. An explicit Member retry copies the complete
input tuple, permits at most three business attempts, and may use a newly active
reviewed prompt. Only the guarded result pointer can move null to one version.
The reviewed production Strategy prompt rows remain inactive.

Migration `20260904080001` reserves inactive OpenAI prompt version 1 for both
A4 capabilities. Strategy generation uses fixed ID
`a4000000-0000-4000-8000-000000000003`, prompt SHA-256
`8cd309bbb43ecf09a1bb88ab29e88c5f5e3a4caac4448de0a355ab67fbbdfa51`,
and PostgreSQL-canonical schema SHA-256
`a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf`.
The agent uses fixed ID `a4000000-0000-4000-8000-000000000004`, prompt
SHA-256 `981da1523bd6b18826f322ece04d7397e2226125e2ec06b01fb699413c7f9d4f`,
and PostgreSQL-canonical schema SHA-256
`a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395`.
Both rows pin the reviewed `gpt-5.6-terra` model alias and leave
`activated_at` and `retired_at` null. Alias drift, account entitlement, and
quality evaluation remain explicit blockers before a later migration may
activate either row.

#### `strategy_conversations`, `strategy_messages`, `strategy_agent_turns`, and proposals

Each Strategy has at most one private conversation. Its immutable messages use a
strict per-conversation sequence and distinguish Member text from one of four
assistant outcomes: grounded explanation, pushback warning, controlled refusal,
or proposed change. `strategy_message_sources` stores ordered claim-to-source
grounding against the exact captured Role Brain, Company Brain, Strategy, or
Member-message content. A Role archive retains this history; P4 adds no delete,
purge, or ad-hoc redaction command.

`strategy_agent_turns` is the immutable one-to-one detail for a
`respond-to-strategy-message-v1` job. It pins its requester, originating Member
message, exact prompt/policy, Role and Company Brain versions, current Strategy
version/checksums/lock, and the complete message/Strategy-history cutoff and
checksum. The canonical private business-data envelope is rejected before any
message, job, or outbox write if it exceeds 900,000 UTF-8 bytes, 250,000 Unicode
code points, 1,000 messages including the new message, or 1,000 Strategy
versions; history is never silently truncated or summarized.

`strategy_change_proposals` stores the exact base and complete post-change
Filters/Criteria state, readable diff/checksums, warning requirement, and
resolution. Reject is terminal and creates no Strategy version. Confirm locks
and compares the current Strategy/base, requires explicit warning
acknowledgement when applicable, and atomically creates at most one immutable
`agent_confirmed` version plus one schema-tagged Feedback Event. Replays return
the same result; stale, rejected, and canonical no-op paths create neither.
Migration `20260904090000` makes the confirmation checksum planner match those
durable rows: unchanged items retain their exact inherited sources, including a
prior direct-edit reason, while only new or value-changed items receive the
originating Member-message source. Provenance is classified by item identity
and value, never by coincidentally equal content hashes.

The release-recreated agent policy has fixed reviewed UUID
`a4000000-0000-4000-8000-000000000002`, definition hash
`43c2bea7a63fe7ca1c5b9aba34bc0d94936b0117cb9f7f680b3328e640c6018a`, and a
limit of 25 Member submissions or explicit retries per active Member, Role, and
UTC day. Automatic execution retries do not consume this bucket. One partial
uniqueness rule permits at most one active generation-or-agent job per Strategy.

#### `strategy_expansion_proposals`

The explicit A5-12 “Expand?” workflow. It retains the Role, triggering Crust Run,
exact completion revision and count checksum, base Strategy version and root
lock, Role/Company Brain versions, prompt/policy, aggregate qualified/evidence
figures, AI run, claim fence, proposal/checksum/warnings, requester/action
idempotency and Member decision. One partial UQ binds a Run/completion/base;
separate requester and actor keys make request and decision replay exact. Index
`(role_id, status, created_at DESC)` serves the bounded history read.

Status distinguishes `generating`, actionable `pending`, `confirmed`, Member-
`edited`, `rejected`, `stale`, `no_change`, `failed`, and evidence-limited
history. Outcome independently records pending generation, sparse evidence,
proposed change, no change, or generation failure. Completion-derived policy is
closed: only a completed Crust Run with settled scoring and fewer than twenty
historically qualified Tier 1/2 results can qualify. No eligible result, null
coverage, or median positive-criterion coverage below `0.5` is evidence-limited
and must not spend an AI call; imports and unsuccessful Runs are ineligible.

The request locks and verifies the latest completion, exact current approved
schema-v2 Strategy and Role Brain, and the Strategy's supported current Company
Brain pin. An eligible request writes the AI run,
ordered source manifest, proposal, and one IDs-only outbox row atomically; an
evidence-limited request writes only its diagnostic proposal. Claim rechecks the
complete basis before loading the private Strategy and Brain content. An active
claim cannot be replaced, an expired processing claim fails closed as
`provider_call_ambiguous`, and the exact run-fenced dead-letter command records
`workflow_retries_exhausted`. Settlement
accepts only a complete supported after-state whose named changed blocks match
the actual Filters/Criteria diff, with 1–20 unique references to exact base
Strategy items, pinned Brain stable keys, or supplied aggregate names and at most
ten warnings. A firm hard-constraint change requires a visible
acknowledgement warning.

Confirmation rechecks the completion, proposal checksum, Strategy pointer/lock,
Brain lineage and warning acknowledgement. A material confirmation appends one
immutable, unapproved schema-v2 Strategy with source `expansion`, creation
channel `expansion_confirmed`, exact proposal/AI provenance, preserved sources
for byte-stable items, human-reason sources for changed items, and one
`strategy_expansion_confirmation` Feedback Event. Member-edited after-state is
distinguished from exact confirmation. Reject, replay, stale and no-change paths
append no Strategy version or Feedback Event, and no action starts a Run.

#### `strategy_feedback_reviews` and `strategy_feedback_review_inputs`

The mandatory pre-run learning check from V1-SRC-11/12. `strategy_feedback_reviews` columns: `id`, `role_id`, `after_sourcing_run_id`, `base_strategy_version_id`, `feedback_cutoff_at`, `feedback_limit` (fixed maximum `50` in V1), `input_count`, `ai_run_id`, `outcome` (`no_change`, `strategy_changed`), `readable_diff_json`, nullable `result_strategy_version_id`, `status` (`pending`, `accepted`, `rejected`), nullable `acted_by_member_id`, `created_at`, `acted_at`. An accepted `strategy_changed` result must point to a newly approved Strategy version; an accepted no-op explicitly proves the feedback was reviewed without silently changing the rubric.

`strategy_feedback_review_inputs` columns: `strategy_feedback_review_id`, `ordinal`, `feedback_event_id`; composite PK `(strategy_feedback_review_id, feedback_event_id)` and UQ `(strategy_feedback_review_id, ordinal)`. Inputs are the most recent eligible Feedback Events at or before the stored cutoff, in deterministic order. A partial UQ on `(role_id, after_sourcing_run_id, base_strategy_version_id) WHERE status = 'accepted'` permits only one accepted review for those inputs.

#### `sourcing_runs`

One immutable-input batch, including manual imports.

| Column                                               | Type           | Rules                                                    |
| ---------------------------------------------------- | -------------- | -------------------------------------------------------- |
| `id`                                                 | `uuid`         | PK                                                       |
| `role_id`                                            | `uuid`         | FK                                                       |
| `run_number`                                         | `integer`      | UQ with `role_id`                                        |
| `source`                                             | `run_source`   | Crust or import                                          |
| `source_import_id`                                   | `uuid?`        | Required for import sources                              |
| `strategy_version_id`                                | `uuid`         | Exact approved version                                   |
| `strategy_feedback_review_id`                        | `uuid?`        | Accepted feedback check required after a prior Crust run |
| `role_brain_version_id`                              | `uuid`         | Exact approved version                                   |
| `company_brain_version_id`                           | `uuid?`        | Exact research context                                   |
| `requested_batch_size`                               | `smallint`     | Default `300`; check `100..500` for Crust                |
| `status`                                             | `run_status`   | Current job projection                                   |
| `provider_query_json`                                | `jsonb?`       | Immutable translated Crust request snapshot              |
| `provider_cursor_json`                               | `jsonb?`       | Resume/reconciliation information                        |
| `returned_count`, `net_new_count`, `qualified_count` | `integer`      | Audited outcome counters, recomputable from result rows  |
| `requested_by_member_id`                             | `uuid`         | FK                                                       |
| `started_at`, `completed_at`                         | `timestamptz?` | Job timestamps                                           |
| `created_at`                                         | `timestamptz`  | Required                                                 |
| `failure_code`, `failure_detail`                     | `text?`        | Redacted                                                 |

Indexes: `(role_id, run_number DESC)`, `(status, created_at)`. A partial UQ on `role_id WHERE source = 'crust_search' AND status IN ('queued', 'running', 'evaluating', 'partially_completed')` prevents more than one active Crust run per Role. A protected start command requires an accepted feedback review after the preceding Crust run, including an explicit no-op; verifies no newer eligible Feedback Event exists beyond its cutoff; and verifies that the Run uses its approved result/base Strategy. Counts are reconciliation aids, not analytics sources. A `partially_completed` run preserves every successful result/evaluation, records failed work, and retries only missing items; a retry never deletes or silently rescales completed results.

A5 contract version 1 freezes one indexed Crust Search response per ordinary Run, with `limit = requested_batch_size`, no automatic cursor request and no refill after local exclusions. The Run stores separate canonical Filter and complete request hashes, one UTC as-of date, the exact projection/sort/exclusion snapshot, API/mapping/compiler/capability versions and scoring/cost-policy pins. Historical identity exclusions are bounded by the lower of fresh provider evidence and 5,000 entries, with a 256 KiB serialized-request ceiling; overflow refuses as `exclusion_capacity_reached` rather than truncating. Search is priced in integer milli-credits: 30 per requested result reserved before the call and actual/unknown usage retained afterward. An ordinary Run has no automatic replacement; a Member may authorize at most one separately priced replacement without releasing an earlier unknown reservation. `qualified_count` always means distinct eligible net-new Tier 1/2 evaluations; only a fully successful Crust completion may use `<20` to trigger expansion.

Revision `20260908235500_activate_sourcing_safe_surface` adds durable absent-
identity lock subjects, exact surface proofs, one evaluation work intent per
eligible result, and immutable completed-Run continuation evidence. Search and
future import writers lock canonical LinkedIn and connection-scoped provider
subjects in sorted order before lookup, so names never become merge keys.
Surface composition locks Company, Role, Run, sorted People and their
Company-scoped contact-safety subjects; same-Role Candidacies remain duplicate
history, and otherwise suppression and successful other-Role outbound
email/LinkedIn contact in `(checked_at - 90 days, checked_at]` decide whether
`private.open_candidacy` may run. Candidacy, initial state event, result, proof
and evaluation intent commit together. Exclusions keep exact provenance but no
Candidacy and are not reviewable. Identity conflicts that cannot safely select
a Person remain immutable receipt/quarantine evidence and are projected by the
protected snapshot as non-reviewable exclusions instead of fabricating an
identity. A recent-contact override is bound to the
exact result/proof/message/state token, rechecks current safety, and can reopen
only the latest completed Run under its unspent pinned scoring allowance while
retaining the prior completion counters and invalidating pending expansion or
feedback decisions. The worker admission read rechecks suppression.

Revision `20260909010000_activate_candidate_scoring` implements the single-item
A5-08 scoring boundary. `sourcing_scoring_cost_policies` pins prompt/schema
hashes, model, request settings, dated rate-card evidence and the exact
176-milli-USD maximum reservation; the selected policy is immutable while its
prompt remains inactive. `sourcing_evaluation_attempts` gives each work
generation one immutable provider-effect identity and retains claim, possible
dispatch, measured-or-unknown usage and micro-/milli-USD cost evidence.
`sourcing_evaluation_replacement_authorizations` permits at most one
active-Member-authorized, server-priced second attempt while retaining the
first attempt and reservation.

Worker-only load, claim, calling, settle and exact-attempt-read functions fence
one OpenAI request. Claim rechecks lifecycle and suppression, verifies the
canonical professional-only manifest against the pinned snapshot and Criteria,
and reserves the complete prompt envelope before dispatch. Settlement validates
criterion coverage and evidence references again, computes score/tier and
evidence coverage independently of model arithmetic, and atomically writes the
evaluation, criterion rows, AI/effect usage, work completion and a
newest-Run-only Candidate projection. Unknown token usage remains null rather
than zero. The protected Member read returns immutable rubric outcomes and
source-field references while refusing a newly suppressed result.

Revision `20260909120000_finish_sourcing_batches` completes the A5-09 database
boundary. Evaluation delivery is paged at exactly fifty IDs-only targets and is
fenced by immutable Run completion revision, work generation, delivery ordinal
and correlation. Reservations, acknowledgements and bounded recovery mutate
only delivery state; recovery cannot invent business intent. Four durable
evaluator slots enforce a global limit of four and a per-Role limit of two,
while the aggregate Run scoring ceiling prevents individually valid claims from
overspending the pinned batch allowance. A possibly dispatched call remains
unknown evidence and is never silently reclaimed.

Reconciliation records append-only completion snapshots. Their historical
counts and checksums do not change when later suppression changes the protected
current-reviewable count. Search remains integer milli-credits and scoring
remains integer milli-USD throughout progress and server-priced retry quotes.
One aggregate Retry-missing command selects the exact failed work under locks
and retains every prior attempt; Close-with-failures and Cancel append immutable
idempotency evidence. Terminal Runs accept late attempt settlement as historical
usage/evaluation evidence but a trigger prevents that result from reopening the
current Candidacy projection. At this revision expansion was recorded as
`unavailable/worker_not_implemented`; A5-09 registered no expansion event and
made no provider call. A5-12 replaces that completion projection prospectively
and backfills the immutable historical rows from their stored aggregates.

Revision `20260909130000_show_sourcing_run_results` adds the A5-10 read boundary:
active-Member-scoped, fifty-Run history and exact fifty-row result pages with
stored evaluation evidence. Each read independently verifies the Role, Company
and selected Run. The server repository parses the strict normalized snapshot
and projects only browser-safe professional facts; provider identities, contact
data and external URLs never enter the DTO. Durable completion, tier, exclusion,
current-reviewability and cost totals remain supplied by the exact protected
Run-progress read, so unavailable aggregates are never presented as zero. These
reads are provider-free and grant no worker or external effect capability.

Revision `20260909140000_candidate_imports` adds the A5-11 import boundary.
`candidate_import_row_revisions`, `candidate_import_lookup_receipts`,
`candidate_import_profile_references`, and `candidate_import_jobs` retain the
selected normalized rows, every resolution attempt, the exact accepted
snapshot, and Run/job/outbox lineage. These tables force RLS, expose no direct
runtime access, and are backup-readable through explicit read-only policies.
The existing `imports`, `import_rows`, `file_artifacts`, `sourcing_runs`,
`people`, and `person_profile_snapshots` remain the canonical roots.

`private.commit_candidate_import` authorizes the active Member and Role,
rechecks exact approved Strategy/Brain pins, and atomically writes immutable
rows, one import-sourced Run, the worker job, and an identifiers-only A5 outbox
event. CSV objects live in the private `candidate-imports` bucket at an exact
Company/Role/artifact path; both product validation and bucket metadata cap
them at 1 MiB, while an import is capped at fifty explicitly selected rows.
Uncommitted objects are not made public and remain eligible for the reviewed
orphan cleanup policy.

Name-and-Company resolution is shaped as exact Search with `limit: 2` and a
60-milli-credit ceiling. Only `total_count = 1`, provider exhaustion, and exact
identity agreement can auto-select. Its snapshot stays `evidence_scope =
'search'`. A substantive not-found fallback stays visibly sparse with
`evidence_scope = 'import'`; a URL alone becomes `needs_information`.
`/person/enrich` has no proven total-cardinality/cost ceiling, so URL lookup is
an explicit zero-dispatch receipt with `maximum_credits_milli = 0` until A5-15
can produce reviewed evidence. Provider failure, ambiguity, redaction, identity
conflict, and not-found remain distinct durable outcomes.

Accepted references enter `private.surface_candidate_import_results`, which
uses the same ordered Person/suppression/recent-contact locks, Candidacy command,
contact-safety proof, result table, scoring allowance, and evaluation work as a
Search Run. A successful row is immutable; one Member-authorized repair can
append a successor revision for an eligible failure without replacing a
snapshot already surfaced or evaluated. Rolling application code back stops
new commit/lookup admission but preserves successful Candidates and private
recovery evidence.

Revision `20260909150000_strategy_expansion` adds the A5-12 boundary. A before-
insert trigger classifies each immutable completion revision without rereading
People: `<20` historically qualified Tier 1/2 results is thin only for a
successful, fully scored Crust Run, while no/low evidence records a manual-review
reason and import Runs never qualify. `private.request_strategy_expansion`
requires the latest exact completion and current approved schema-v2 Strategy;
it creates at most one exact proposal and, only when evidence is sufficient and
the seeded prompt is active, one AI run and IDs-only A5 event.

Worker-only claim/settle/dead-letter functions enforce a 30–300-second database
lease, recheck the exact basis, load private Strategy/Brain inputs inside the
claim, and persist strict output or a controlled failure. A live claim is not
re-entered; an expired processing claim fails closed as
`provider_call_ambiguous`, and the exact run-fenced dead-letter command records
`workflow_retries_exhausted`. The web-only workspace read returns the latest
completion and at most twenty historical proposals.
`private.confirm_strategy_expansion` and `private.reject_strategy_expansion`
are active-Member-pair checked, exact-payload/idempotency fenced and preserve all
history. A later completion, Strategy/Brain change, or root-lock movement makes
the old proposal stale. The migration seeds prompt
`a5120000-0000-4000-8000-000000000001` version 1 for capability
`strategy_expansion`, provider `openai`, model `gpt-5-mini`, but leaves it
inactive. Applying the migration makes no provider request.

Revision `20260909160000_strategy_feedback_review` activates the precreated
review/input ledger for A5-13. `private.request_strategy_feedback_review` locks
the latest completed Crust Run, exact immutable completion revision/checksum,
current approved schema-v2 Strategy/lock and pinned Brain versions. It persists
one cutoff and the latest at most fifty eligible Feedback Event IDs ordered by
`(recorded_at desc, id desc)`. Unsupported feedback categories never enter the
input table. Zero inputs become a pending no-change review without AI work;
nonempty input creates one dedicated prompt/job/AI/outbox lineage. At most two
review attempts are allowed for the same preceding Run.

Worker-only claim/settle/dead-letter functions reload private feedback text and
the exact Strategy inside one leased operation. Settlement requires a complete
supported after-state, exact persisted source IDs, exact changed blocks and an
acknowledgement warning for any firm-constraint change. Web-only acceptance is
exact-checksum/idempotency fenced. A changed acceptance appends one immutable
unapproved `feedback_confirmed` Strategy and one schema-v2 Strategy Feedback
Event; the review records both IDs before the event insert, so the freshness
trigger exempts only that causal event. Newer eligible feedback or completion
revision marks the review stale. The repeat-Run insert trigger rechecks the
accepted review, preceding Crust Run/completion and exact result/base Strategy;
imports return before this gate and cannot satisfy it. Direct table access stays
default-deny, and the seeded prompt remains inactive.

Revision `20260908020500_share_crust_capability_controls` materializes only the
shared capability/control foundation. `sourcing_provider_attempts` is immutable,
owner- and generation-fenced evidence for future Search/Profile calls;
`sourcing_endpoint_call_gates` holds independent `search` and `profile`
physical permits; and singleton `crust_token_rate_gate` applies a reported
account token cap across those A endpoints, free discovery and B Contact calls.
An observed null cap still takes the row lock but adds no aggregate spacing.
The paid lock order is business ancestors, endpoint-specific permit, aggregate
token row, canonical Crust connection, then attempt/effect. A release requires
the exact endpoint, attempt, owner, generation, claim and permit identities.
These internal A helpers have no runtime grant in A5-02, so no Search/Profile
provider call is reachable yet.

Draft-to-Active activation for sourcing is an explicit protected Member command. It checks the exact approved current Role Brain, supported Company Brain and reviewed Strategy in the transition transaction, changes only the Role lifecycle state, and appends an audit. It does not require Slack or sending readiness, start a campaign, request copy, or call a provider. Ordinary edits after a Run starts do not reinterpret that Run's immutable inputs; later starts must use the new exact approvals. A first Crust Run needs no feedback review. Every later Crust Run requires an accepted review of the preceding Crust completion, including an explicitly accepted no-change result; imports neither satisfy nor consume that prerequisite.

#### `people`

Global person identity, independent of a Role.

Critical columns: `id`, `first_name`, `last_name`, `full_name`, `current_headline`, `current_company_name`, `current_title`, `country_code`, nullable `current_profile_snapshot_id`, nullable `merged_into_person_id`, `created_at`, `updated_at`. A merged Person cannot receive new Candidacies. Index normalized name only for operator search; names are never dedupe keys.

#### `person_identifiers`

Canonical identity keys. Columns: `id`, `person_id`, `kind` (`linkedin_url`, `provider_person_id`), optional `provider_connection_id`, `raw_value`, `normalized_value`, `is_primary`, `first_seen_at`, `last_seen_at`. A partial UQ on `(kind, provider_connection_id, normalized_value) WHERE provider_connection_id IS NOT NULL` handles provider-scoped identifiers, while a second partial UQ on `(kind, normalized_value) WHERE provider_connection_id IS NULL` handles global identifiers. LinkedIn URLs are canonicalized before matching. Person merges move identifiers in a serializable transaction and write an Audit Event.

#### `person_profile_snapshots`

Immutable professional-profile evidence. Columns: `id`, `person_id`, `provider_connection_id`, `external_profile_id`, `profile_schema_version`, normalized `first_name`, `last_name`, `full_name`, `current_headline`, `current_company_name`, `current_title`, and `country_code`, nullable `photo_url`, `evidence_scope` (`search`, `profile_enrich`, `import`), `profile_json`, `content_checksum`, `observed_at`, `created_at`, nullable `source_import_row_id`. UQ `(provider_connection_id, external_profile_id, content_checksum)`. Index `(person_id, observed_at DESC)`. A Sourcing Run always references the snapshot it scored; refreshing the Person never rewrites old evaluation evidence. `evidence_scope` records which Crustdata call produced the snapshot, because V1 makes two paid per-person calls at different moments and only one of them is expected to carry honors or summary text: profile enrichment runs at review on Tier 1 only (V1-REV-13), and contact enrichment runs at publish (V1-OUT-17). A search-scoped snapshot missing those fields is complete, not defective.

Profile schema version 1 stores provider/API and evidence scope; nullable provider ID, canonical LinkedIn URL, full and component names, headline, photo and location; ordered current/past employment with actual company/title/description/date/primary-role fields; partial education; and per-field availability (`present`, `absent`, `not_entitled`, `not_requested`, `unsupported`) plus scalar and collection truncation metadata. Dates retain day/month/year precision rather than inventing a day. Full display names are not split heuristically. Stable snapshot field IDs are the only evidence references accepted from scoring. `content_checksum` is lowercase SHA-256 over the canonical normalized snapshot alone: trim-stable NFC strings, object keys in UTF-8 byte order and schema-defined array order; observation/record metadata is outside the hash. Search normalization strips contact addresses, phones and unrelated payload data even if the provider sends them, and a conflicting canonical identifier becomes `identity_conflict` rather than a name-based merge. Successful normalized snapshots are standard operational history; bounded raw provider receipts are restricted payloads retained for 30 days after successful processing and up to 90 days while an unresolved failure or ambiguous charge remains, then removed by controlled cleanup rather than cascade.

#### `person_highlights`

The standout signals the review card leads with (V1-REV-13). Columns: `id`, `person_id`, `person_profile_snapshot_id`, nullable `ai_run_id`, `label`, `source_field`, `display_order`, `created_at`. UQ `(person_profile_snapshot_id, display_order)`. Index `(person_id)`.

`source_field` is `NOT NULL` deliberately: the AI selects facts already present in the profile rather than authoring prose, so a highlight that cannot name the profile field it came from cannot be stored. That makes "selection, not authorship" a schema guarantee instead of a prompt instruction — which matters because a fabricated highlight is the one thing on the review card a CPL is most likely to repeat to a client.

#### `company_profile_facts`

Locally persisted company firmographics (V1-INT-26/27), so the review queue renders logos without a per-card provider call. Columns: `id`, `company_id`, `source` (`company_fact_source`), nullable `external_company_id`, `logo_url`, `primary_industry`, `headcount`, `founded_on`, `funding_stage`, `last_funding_amount_cents`, `last_funding_currency`, `last_funding_on`, `investor_names`, `facts_json`, `retrieved_at`, `refreshed_at`, `refreshed_by_member_id`, `created_at`, `updated_at`. UQ `(company_id, source)`. Index `(source)`.

Keying by source rather than flattening onto `companies` serves three separate obligations that all point the same way. The monthly refresh must update machine-sourced fields without touching a CPL edit, so member edits live in their own row and win at read time. The Company Brain's fixed shape (V1-INT-24) must not change with its provenance. And Crunchbase's Data Access Terms require every copy to be destroyed within ten days of termination — a single `DELETE ... WHERE source = 'crunchbase'` satisfies that without destroying the operator's own work. A provider row must carry `retrieved_at`; a member row must carry `refreshed_by_member_id` and may claim neither `retrieved_at` nor `external_company_id`.

#### `candidacies`

One Person in one Role—the product's Candidate.

| Column                        | Type                       | Rules                                                   |
| ----------------------------- | -------------------------- | ------------------------------------------------------- |
| `id`                          | `uuid`                     | PK                                                      |
| `role_id`                     | `uuid`                     | FK                                                      |
| `person_id`                   | `uuid`                     | FK; UQ with `role_id`                                   |
| `current_pipeline_state`      | `candidate_pipeline_state` | Current projection; changed only by transition function |
| `current_state_event_id`      | `uuid`                     | Exact latest ledger event; ownership-safe FK            |
| `current_tier`                | `smallint?`                | Check `1..3`; latest accepted evaluation projection     |
| `current_score`               | `numeric?`                 | Bounded according to scoring contract                   |
| `current_ranking_reason`      | `text?`                    | Latest one-sentence reason                              |
| `current_profile_snapshot_id` | `uuid?`                    | Exact drawer/list profile                               |
| `latest_evaluation_id`        | `uuid?`                    | Ownership-safe FK                                       |
| `surfaced_at`                 | `timestamptz`              | First surface time; immutable metric anchor             |
| `lock_version`                | `bigint`                   | Optimistic concurrency projection                       |
| `created_at`, `updated_at`    | `timestamptz`              | Required                                                |

Indexes: `(role_id, current_pipeline_state, updated_at DESC)`, `(person_id, updated_at DESC)`, `(role_id, current_tier)`. `Ready` is the query `current_pipeline_state = cpl_approved`; it is not a state or table.

#### `sourcing_run_results`

The returned/imported Person before and after eligibility gates. Columns: `id`, `sourcing_run_id`, copied `role_id` and `strategy_version_id`, `person_id`, nullable `candidacy_id`, `profile_snapshot_id`, `provider_rank`, `is_net_new`, `eligibility` (`eligible`, `suppressed`, `recent_contact`, `duplicate`, `error`), nullable `exclusion_reason`, `review_disposition` (`pending`, `approved`, `rejected`, `skipped`, `not_reviewable`), nullable `contact_safety_check_id`, `created_at`, `reviewed_at`. UQ `(sourcing_run_id, person_id)`. Composite FKs bind the result to its Run's exact Role/Strategy, its Profile Snapshot's Person, any Candidacy's Role/Person, and any safety check's Role/Person. Index `(sourcing_run_id, eligibility, review_disposition, provider_rank)`.

An eligible result creates or attaches a Candidacy and receives the initial `surfaced` event. Suppressed, recently contacted, duplicate, or failed results retain the Person/profile provenance but have no Candidacy and never enter the review queue. The exact excluded-result retention depends on Crust payload cost and privacy.

#### `candidate_evaluations`

One AI evaluation of a Run result. Columns: `id`, `sourcing_run_result_id`, copied `role_id` and `person_id`, nullable `candidacy_id`, `strategy_version_id`, `profile_snapshot_id`, `ai_run_id`, `score`, `tier`, `ranking_reason`, `scoring_policy_version`, `thresholds_version`, `evidence_coverage`, `has_limited_evidence`, `created_at`. UQ `(sourcing_run_result_id, ai_run_id)`. One composite FK requires the result, Role, Person, Profile Snapshot, and Strategy provenance to match; a second preserves the result's nullable Candidacy identity when present. Checks constrain score and tier. The agent returns one grounded outcome and bounded fulfillment/severity for every exact Criterion; it cannot set score or tier. Policy version 1 uses all positive magnitude weights in one fixed denominator, maximum penalty deductions 10/25/50, one four-decimal rounding after clamping to `0..100`, and code-owned thresholds Tier 1 `>=80`, Tier 2 `>=50` and `<80`, Tier 3 `<50`. Unknown positives earn no evidence point without shrinking the denominator; unknown penalties deduct zero. Evidence coverage is stored separately, and any all-unknown evaluation is exposed for manual review rather than treated as a confident Tier 3 rejection. Policy version 2 (revision `20260911151000`) adds nullable `needs_enriched_evidence` and `unresolvable_weight` and a versioned check: a positive criterion that its Run's pinned evidence profile marks unresolvable on the snapshot scope must be unknown and leaves the score denominator, coverage divides known positive weight by all positive weight, Tier 1 requires coverage of at least 0.5 and Tier 2 at least 0.35, and `needs_enriched_evidence` records a coverage-capped or all-unresolvable result. `criterion_evaluations.resolvable_on_scope` records each criterion's scope; policy-1 rows keep the new columns null.

#### `strategy_criterion_evidence_profiles`

Immutable per-Run classification of each scoreable Strategy criterion. Columns: `id`, `sourcing_run_id`, `strategy_version_id`, `strategy_criterion_id`, `criterion_key`, `classifier_version`, sorted `evidence_kinds`, `resolvable_on_search`, `created_at`. UQ `(sourcing_run_id, strategy_criterion_id)` and `(sourcing_run_id, criterion_key)`. An after-insert trigger on `sourcing_runs` writes the rows in the Run-creating transaction through the SQL mirror of the domain classifier. RLS is enabled with backup-only direct reads.

#### `criterion_evaluations`

Matched/missed explanation per criterion. Columns: `id`, `candidate_evaluation_id`, `strategy_criterion_id`, copied `strategy_version_id`, `outcome` (`matched`, `missed`, `unknown`, `not_applicable`), `score_contribution`, `explanation`, `evidence_json`, `created_at`. UQ `(candidate_evaluation_id, strategy_criterion_id)`. Composite FKs require both the Candidate Evaluation and Strategy Criterion to belong to that same Strategy version. These rows power the Review Queue without parsing prose.

#### `review_actions`

Append-only CPL actions. Columns: `id`, `sourcing_run_result_id`, `candidacy_id`, `action`, `actor_member_id`, nullable `feedback_event_id`, nullable `bulk_operation_id`, `occurred_at`, `recorded_at`. A Reject requires a Feedback Event; Approve and Reject atomically transition the Candidacy. Skip changes only `review_disposition` and does not enter the pipeline enum. A partial UQ on `sourcing_run_result_id WHERE action IN ('approve', 'reject')` prevents multiple terminal actions unless a future explicit reopen workflow is added.

#### `review_bulk_operations`

The confirmable parent for table-view bulk review. Columns: `id`, `sourcing_run_id`, `action`, `selection_rule_json`, `selected_count`, `confirmed_count`, `status`, `initiated_by_member_id`, `confirmed_at`, `completed_at`, `idempotency_key`, `created_at`. UQ `idempotency_key`. Every affected Candidate still receives its own Review Action, Feedback Event where required, and state transition; this row proves which confirmed selection produced them.

#### `candidate_state_events`

The immutable commercial funnel ledger.

| Column                           | Type                        | Rules                                                            |
| -------------------------------- | --------------------------- | ---------------------------------------------------------------- |
| `id`                             | `uuid`                      | PK                                                               |
| `candidacy_id`                   | `uuid`                      | FK                                                               |
| `sequence_number`                | `bigint`                    | Canonical per-Candidacy ledger order                             |
| `role_id`, `company_id`          | `uuid`                      | Denormalized, ownership-checked metric dimensions                |
| `from_state`                     | `candidate_pipeline_state?` | Null only for initial `surfaced`                                 |
| `to_state`                       | `candidate_pipeline_state`  | Must be an allowed transition                                    |
| `actor_kind`                     | `actor_kind`                | Member, Person, client, system, or provider                      |
| `actor_member_id`                | `uuid?`                     | Actor check                                                      |
| `actor_person_id`                | `uuid?`                     | Candidate actor for Reply-driven transitions                     |
| `external_actor_id`              | `uuid?`                     | Actor check                                                      |
| `actor_provider_connection_id`   | `uuid?`                     | Provider actor check                                             |
| `source_type`, `source_id`       | `text`, `uuid?`             | Review, reply, submission, manual stage move, or provider source |
| `reason`                         | `text?`                     | Required by rejection/pass command paths                         |
| `correlation_id`, `causation_id` | `uuid?`                     | Trace workflow chains                                            |
| `occurred_at`, `recorded_at`     | `timestamptz`               | Both retained                                                    |
| `metadata_json`                  | `jsonb?`                    | Versioned, noncanonical context                                  |

UQ `(candidacy_id, sequence_number)` plus an idempotency UQ on `(source_type, source_id, to_state)` where a durable internal source exists. Index `(candidacy_id, sequence_number)`, `(candidacy_id, occurred_at, id)`, `(role_id, to_state, occurred_at)`, and `(company_id, to_state, occurred_at)`.

All transitions go through `private.transition_candidacy(...)`, which locks the Candidacy, verifies the expected current state/version, assigns the next sequence number, inserts this event, and atomically updates `current_pipeline_state`, `current_state_event_id`, and `lock_version`. Initial creation preallocates both IDs and uses a deferred ownership-safe FK so the Candidacy and sequence-1 event are complete by commit. Direct updates to these projection columns are denied. The sequence number—not provider `occurred_at` or UUID order—defines ledger order when late events arrive. The allowed transition graph is seeded as migration-owned data or encoded in the function and tested against §3.0 of the PRD.

#### `feedback_events`

The append-only learning corpus. Columns: `id`, `company_id`, `role_id`, nullable `candidacy_id`, nullable `submission_id`, nullable `strategy_version_id`, `kind`, `reason_code`, `reason_text`, `structured_feedback_json`, `actor_kind`, nullable actor FKs, `occurred_at`, `recorded_at`, `source_type`, `source_id`, and nullable `strategy_edit_schema_version`. Composite FKs bind Candidacy feedback to the copied Role and Submission feedback to the copied Company/Role; actor-kind checks bind the sole actor reference. At least one of reason code or trimmed reason text is required for `cpl_rejection`, `client_pass`, and `strategy_edit`. New direct Strategy edits require discriminator `1`, a Member actor, `strategy_direct_edit` source, the exact created Strategy version as both source and subject, and the strict schema-1 change manifest. Older feedback remains nullable-compatible. Index `(role_id, occurred_at DESC)` supports the most recent ~50 events, with a partial Strategy-edit index for future learning reads. Slack thread comments are Messages, never Feedback Events in V1.

### 5. Contact data, enrichment, dedupe, and suppression

#### `contact_methods`

Person contact points discovered after publication. LinkedIn identity stays in `person_identifiers`; this table primarily holds email addresses.

Critical columns: `id`, `person_id`, `kind` (`email`), `classification` (`personal`, `work`, `unknown`), `value`, `normalized_value`, `verification_status`, `verified_at`, `verification_provider_connection_id`, `source_provider_connection_id`, `first_seen_at`, `last_seen_at`, `invalidated_at`, `invalid_reason`, `created_at`. The V1 baseline uses UQ `(person_id, normalized_value)` plus a nonunique index on `normalized_value`; global normalized-email uniqueness remains deferred until the duplicate-Person policy is explicit. Only `classification = personal` and `verification_status = verified` may be selected for cold email.

Email changes do not overwrite old rows. “Use my other email” adds or selects another Contact Method, and the prior address remains in message history.

#### `enrichment_attempts`

One provider attempt for a published Candidate. Columns: `id`, `campaign_membership_id`, `candidacy_id`, `person_id`, `provider_connection_id`, `provider`, `attempt_number`, `status`, `outcome` (`verified_personal`, `work_only`, `unverified`, `not_found`, `invalid`, `error`), nullable `contact_method_id`, `requested_at`, `completed_at`, `provider_cost_minor`, `currency`, `raw_payload_ref`, `error_code`, `idempotency_key`. Composite FKs bind Membership/Candidacy/Person, Provider Connection/provider, and any Contact Method/Person; UQs are `(campaign_membership_id, provider, attempt_number)` and `(provider_connection_id, idempotency_key)`.

Revision `20260907053807_contact_enrichment_ledger` extends admitted Crust
attempts with work/generation, claim and call-permit identity, dispatch evidence,
provider request/status/identity-match evidence and separate numeric credits.
A generated active-Person key prevents overlapping pending/processing attempts
across Companies. Admitted identity and terminal evidence are immutable; raw
provider bodies are not stored. A successful settlement updates the attempt,
provider effect, contact selection, Membership, work item and permit in one
transaction. Suppression or a later hold cannot be undone by a late success.
Unknown monetary cost remains null; credits are not money without an explicitly
configured price and currency.

`enrichment_work_items` retains generation-scoped state, current attempt/claim,
wait reason and due time, exact transport ordinals/acknowledgements, and bounded
recovery evidence. Initial work comes only from the canonical publication
outbox intent. An active-Member Retry creates at most one eligible successor
under its exact generation and key; it cannot reset admitted-call budgets.
Protected worker functions take Company/Role/Campaign/batch locks, then sorted
Person/contact/Membership/work locks before the global gate, attempts and provider effects. Recovery can
rediscover an unclaimed parent, lost child or abandoned attempt without treating
an uncertain paid dispatch as permission to send again.

`enrichment_policy` is migration-recreated configuration: ninety-day verified
personal-contact reuse, five admitted calls per Membership in a rolling twenty-four-hour window,
sixty-second Person spacing and at least six-second global spacing are the
stored defaults. `enrichment_call_gate` is exported durable state, including its
single permit and cooldown; lazy initialization never replaces a restored row.
Admission acquires the global call gate, then locks the canonical Crust
connection and checks fresh grant proof again after waiting and all preflight
reads. A present billing latch dominates contradictory healthy proof. M5 owns
the proof writer described under [`provider_connections`](#provider_connections);
it never acquires the gate after the connection. The
[operations runbook](./OPERATIONS_RUNBOOKS.md#contact-enrichment-ledger-recovery-and-release)
owns restore and release precautions; the
[integration contract](./INNGEST_AND_INTEGRATION_CONTRACTS.md#adapter-ownership)
owns registered parent, child and recovery behavior.

Provider errors are not counted as misses. Outcome cohorts retain verified
personal results separately from failed or unknown evidence; an alternate
provider is outside the accepted Outreach implementation.

#### `company_suppressions`

The current, Company-wide suppression subject. Columns: `id`, `company_id`, nullable `person_id`, `display_name`, `reason` (`client_dnc`, `manual`, `unsubscribe`, `not_interested`, `bounce`, `other`), `source_type`, `source_id`, `is_active`, `created_by_actor_kind`, nullable actor FKs, `created_at`, `revoked_at`, `revoked_by_member_id`. A partial UQ on `(company_id, person_id) WHERE person_id IS NOT NULL` permits at most one durable suppression aggregate where the Person is known. Revocation reuses the same aggregate and writes an event; records are not deleted.

#### `company_suppression_identifiers`

Exact-match keys for suppression before a Person is known. Columns: `id`, `suppression_id`, duplicated ownership-checked `company_id`, `kind` (`email`, `linkedin_url`), `raw_value`, `normalized_value`, optional `value_hmac`, `created_at`. UQ `(company_id, kind, normalized_value)`. Composite FK `(suppression_id, company_id)` prevents cross-Company attachment. A write function requires a suppression to have a Person or at least one identifier before commit.

#### `suppression_events`

Append-only changes: `id`, `suppression_id`, `action` (`added`, `identifier_added`, `revoked`, `reactivated`), `reason`, actor fields, `occurred_at`, `recorded_at`, `correlation_id`. Index `(suppression_id, occurred_at)`. Provider-native unsubscribe and CPL-confirmed Not Interested use the same protected function as a manual DNC action.

#### `contact_safety_subjects`

Durable lock rows that serialize suppression and send authorization. Columns: `id`, `company_id`, `subject_kind` (`person`, `email`, `linkedin_url`), `subject_key` (Person UUID or deterministic keyed hash of a normalized identifier), `created_at`, `last_checked_at`; UQ `(company_id, subject_kind, subject_key)`. Protected suppression and send commands upsert all relevant subjects, lock them with `SELECT ... FOR UPDATE` in deterministic order, then check/modify suppression and queue provider work in the same transaction. This closes the race where a DNC is added after a send check but before its outbox row commits.

#### `contact_safety_checks`

Proof that suppression and the 90-day contact rule were evaluated at each required gate. Columns: `id`, `company_id`, `role_id`, `person_id`, nullable `candidacy_id`, `phase` (`surface`, `publish`, `send`), nullable `matched_suppression_id`, nullable `recent_contact_message_id`, `contact_window_days` (default `90`), `outcome` (`allowed`, `blocked`, `overridden`), `checked_identifier_hashes_json` containing only redacted identifier hashes, nullable `override_by_member_id`, nullable `override_reason`, `checked_at`, `correlation_id`. Composite FKs bind Role to Company, any Candidacy to Role/Person, any suppression to Company, and any recent Message to Company/Person; a send-phase check requires a Candidacy. An override is valid only for the recent-contact rule; active suppression cannot be bypassed by this record. Index `(company_id, person_id, checked_at DESC)` and `(candidacy_id, phase, checked_at DESC)`. Send-time checks occur inside the transaction that queues the send; a stale earlier check is never reused.

#### Ninety-day cross-role dedupe

Do not model the 90-day rule as suppression. It is a reversible contact-window rule evaluated from provider-confirmed successful outbound email or LinkedIn Messages for the same Company and Person on another Role, using `company_id`, `person_id`, `role_id`, channel, direction and `sent_at`. The interval is `(checked_at - interval '90 days', checked_at]`: a send exactly 90 days old does not block. Published, enrolled, attempted, failed, inbound and Slack activity are not contact for this rule. Index `messages(company_id, person_id, sent_at DESC)` supports the lookup. A permitted override is bound to the exact Run/result/Person/recent-message evidence and active Member reason on `contact_safety_checks` and an Audit Event; it can never override suppression.

An AI `not_interested` label routes the Reply but does not suppress on its own because the CPL may correct it. V1 activates suppression only from a provider-native unsubscribe, the CPL's explicit Not Interested action, or another deterministic confirmed command. Re-labeling a Reply never silently revokes a suppression; reversal requires the explicit audited suppression-revocation command.

### 6. Sending infrastructure and campaigns

#### `sending_domains`

One Role-owned lookalike domain. Columns: `id`, `company_id`, `role_id`, `domain_name` (`citext`), `status`, `ordered_at`, `provisioning_started_at`, `safe_to_send_at`, `failure_code`, `retired_at`, `provider_connection_id`, `provider_mapping_id`, `created_by_member_id`, `created_at`, `updated_at`. UQ `domain_name`; partial UQ index `sending_domains_one_live_per_role_idx` on `role_id` `WHERE retired_at IS NULL`; index `(company_id, status)`. Domain naming policy is validated by application code, not inferred from Company name.

`role_id` is `NOT NULL` and unique among the Role's domains that have not been retired (V1-OUT-1, settled 2026-09-01; narrowed to live rows 2026-09-04), so a domain belongs to exactly one Role and a Role holds at most one _live_ domain. The filter is what lets a refused order be retired and replaced: `private.retire_role_sending` sets `status = 'retired'` and `retired_at`, `private.setup_role_sending` then writes the replacement, and the retired row stays so the refused name is still claimed by UQ `domain_name`. Company-shared domains are gone. The domain is also the only link between a Role and its mailboxes: a mailbox's Role is read through `sending_domain_id`, which is why no assignment column exists to contradict it. Trigger `sending_domains_role_company_check` (`private.assert_domain_role_company`) refuses a domain whose Role belongs to a different Company than the copied `company_id`, because every data-access scope is drawn on Company ownership and the two must not drift.

The FK to `roles` is `ON DELETE RESTRICT`. Archiving a Role changes its status and touches neither the domain nor its mailboxes: they are dormant by association, so nothing is set on archive and nothing has to be unset later. That is what makes un-archiving a Role months later actually restore its warmed infrastructure rather than merely intend to.

Ordering a domain is recorded through five worker-only security definers, none of which takes a Member actor and none of which calls a provider. `provision-role-sending-v1` calls them: it loads the intent, places the order at Instantly outside the transaction, and records the outcome through the recorders below. `private.load_role_sending_intent(domain)` returns the domain's identity, name, status and `failure_code` on one row per live mailbox with that mailbox's local part, address, first and last name and warm-up status; the title is not among them, because an order names the person and nothing about a title is ever sent to the provider; retired mailboxes are omitted, a domain with no live mailbox is one row with the mailbox columns null, and the domain is returned in every status so the caller decides on the stated one. `private.load_role_sending_mailbox_intent(inbox)` returns the same shape for one mailbox, retired or not. `private.record_sending_domain_ordered(domain, external_id)` accepts a domain in `requested`, or in `provisioning` with no mapping yet (the warm-up sync can observe the first account before the order is recorded); it refuses (`22023`) an identifier other than the domain's own name, refuses (`55000`) an unprobed connection, any other status, or a domain already mapped under another identifier, upserts the `dfy_domain` mapping keyed by the domain name as stored, and sets `provisioning`, `provisioning_started_at` (kept when the sync set it first), `provider_connection_id` and `provider_mapping_id` on the domain and `provider_connection_id` on its live mailboxes; recording the same identifier again returns the same mapping. `private.record_sending_domain_failed(domain, code)` accepts `requested` or `provisioning`, sets `failed` and `failure_code` from the closed list `domain_unavailable`, `domain_restricted`, `domain_invalid`, `mailbox_invalid`, `payment_failed`, `provider_not_configured`, `provider_unavailable` (`22023` otherwise), leaves the mailboxes `not_started`, and refuses (`55000`) any other status or a different reason on an already-failed domain. `private.record_sending_inbox_order_failed(inbox, code)` does the same for one `not_started` mailbox, storing the code as its `health_status`; the domain and the other mailboxes are untouched, and the launch gate already treats a `failed` mailbox as not sendable.

#### `sending_policy`

Provena's own sending numbers, as one row. Columns: boolean `id` (PK, CHECK `id` so exactly one row can exist), `minimum_warmup_hours`, `minimum_health_score`, `inbox_daily_send_cap`, nullable `updated_by_member_id`, `updated_at`. Renamed from `sending_warmup_policy` on 2026-09-01 when it took the daily cap; the table stopped being only about warm-up.

V1-OUT-27 requires the warm-up values to be changeable as a settings change; a hosted environment variable would have needed a redeploy, so they are rows read at gate time. The shipped floor is 96 hours, the bottom of the PRD's four-to-five day range. The health threshold ships at 70. It is deliberately not the 90 Instantly's guidance names, because that figure arrives together with the two-to-three week warm-up V1-OUT-27 already rejects; keeping both would leave health binding at roughly two weeks and make the four-to-five day policy decorative. The time floor is therefore the gate and health is the circuit breaker for a domain warming badly. 70 is a placeholder chosen for coherence rather than derived from evidence — nothing writes a health score until provider synchronisation lands — and provider spike P3 is expected to move it onto the first observed series.

`inbox_daily_send_cap` ships at 15 and is **Provena's number, not the provider's** (V1-OUT-5, settled 2026-09-01). Instantly permits more; we hold lower because complaint rate is what deliverability turns on and another mailbox is cheaper than a burnt domain. It lives here for the same reason the warm-up values do. A Role's capacity is this number times the mailboxes that can send, so 45 with three warm. **Nothing enforces it, because nothing sends yet** — the dispatcher that eventually pushes sends to a provider is the component that must read it and stay under it, and a screen displaying the number is not evidence that anything is being held back.

`private.current_sending_policy()` returns the three values as one row; it replaced `private.current_sending_warmup_policy()` with the rename. It is the only reader, so the gate and the capacity calculation cannot disagree about which policy they used.

These three tables are classified `migration-recreated` rather than `exported` in `infrastructure/backups/production-classification.json`, alongside `schema_revisions` and for the same reason: their rows are written by the migration that creates them. Recovery replays migrations and then restores data, so a table populated on both passes collides — the recovery drill catches this as a duplicate-key failure on restore. The consequence to know is that an operator's `UPDATE` to `sending_policy` is release-shipped state for backup purposes and does not survive a restore; when the policy gains a settings screen, that slice must either carry the value forward in its migration or move the table to `exported` and stop seeding it.

#### `sending_inboxes`

One mailbox, which is one person. Columns: `id`, `sending_domain_id`, denormalized `company_id`, `local_part`, `email` (`citext`), `first_name`, `last_name`, `title`, `warmup_status`, `warmup_enabled`, `slow_ramp_enabled`, `warmup_started_at`, `warmup_health_score`, nullable `warmup_sent_count` and `warmup_inbox_count`, `safe_to_send_at`, nullable `provider_reported_daily_cap`, `health_status`, `last_health_sync_at`, `provider_connection_id`, `provider_mapping_id`, `created_at`, `updated_at`, `retired_at`. UQ `email`; index `(sending_domain_id, warmup_status)`. Composite ownership constraints ensure Domain and Company match. `local_part` carries a shape CHECK only (V1-OUT-2): letters and digits joined by single dots, hyphens or underscores. `+` is excluded because company-suppression matching strips a plus-tag when deciding whether two addresses are one mailbox, so a mailbox containing one would be collapsed onto a different mailbox.

`first_name`, `last_name` and `title` are `NOT NULL` with nonblank CHECKs, at 60 characters each. The identity moved here from `campaign_versions` on 2026-09-01 (V1-OUT-3), and the single `sender_display_name` was split into the two names on 2026-09-03 because the sending provider requires both per mailbox, refuses an order whose last name is blank, and composes the From name from the pair. `signature_text` was replaced by `title` on 2026-09-04: in practice the signature held a pleasantry, and the campaign copy already closed on the sender's name, so the provider's appended signature repeated the body. Provena composes the closing itself instead — the name, then the title and the Company as `Head of Talent @ Warp` — and sends nothing to the provider as an account signature. The title is required for the same reason both names are: an optional one would leave the closing looking different from one mailbox to the next. A Role sends across several mailboxes belonging to several people, so one name per campaign would sign mail leaving mike@ as Sarah. Address, name and title are facts about one human; storing them on one row makes the wrong combination unrepresentable rather than merely discouraged. `sending_inboxes_freeze_sent_identity` refuses a change to any of the three on a mailbox that has sent. `private.update_sending_inbox_identity` also takes the exact three identity values the CPL opened and compares them after locking the row. A mismatch returns `identity_conflict`, so two open dialogs cannot silently overwrite one another. The comparison deliberately excludes `updated_at`, because provider health reconciliation updates the same row and is not an identity edit.

A Role's mailbox count is capped at three by constraint trigger `sending_inboxes_domain_limit_check` (`private.assert_domain_inbox_limit`), expressed per domain because a Role owns exactly one. It is `DEFERRABLE INITIALLY DEFERRED`, and its check counts every live mailbox per domain rather than inspecting the row that fired it, so setup inserting three mailboxes is judged once the whole insert is in place rather than partway through it. Retired mailboxes are excluded from the count, so replacing a departed person's mailbox does not require dropping to two first.

There is no assignment column. `assigned_role_id` and `assigned_at` were removed with the spare pool on 2026-09-01: the domain already says which Role a mailbox belongs to, and a second record saying the same thing is a second record that can disagree. Nothing releases, claims, or reassigns a mailbox, so `private.assign_sending_inbox` and `private.release_sending_inbox` are gone rather than unused.

`warmup_started_at` and `warmup_health_score` are the readiness gate's two operands (V1-OUT-27); `safe_to_send_at` is that gate's **output**, projected from the clock and the policy floor, and is never read back as an input. A CHECK enforces that ordering: the projection may exist only once the clock does. An inbox that has not started warming carries no clock, and only `not_started`, `failed` and `retired` are allowed to lack one.

`provider_reported_daily_cap` is nullable and holds what the provider says about the mailbox, for display and reconciliation. It is not the sending limit: that is `sending_policy.inbox_daily_send_cap`, which is Provena's and lower. It is not a launch precondition, and no operator command writes it. `daily_cap` was dropped on 2026-09-03 (decided 2026-09-02): nothing wrote it and a second provider figure was a second figure to disagree. `warmup_sent_count` and `warmup_inbox_count` are the sample the provider's `warmup_health_score` was measured over, kept beside the score so the seventy-point floor can be reviewed against real counts; they are never gate operands.

The warm-up sync writes these columns through four worker-only security definers, none of which takes a Member actor and none of which calls a provider. `private.list_sending_inboxes_for_provider_sync(limit)` returns up to one hundred live mailboxes on live domains between `requested` and `ready`, never-synced first, with each mailbox's person, whether `app.messages` references it, and its provider mapping. `private.record_sending_inbox_observation(...)` stores one observation: it refuses (`22023`) a status the inbox enum lacks or `retired`, a health label outside `^[a-z][a-z0-9_]{0,63}$`, a score outside 0..100, a negative count, a non-positive cap, a missing observation time, or a `warming`/`ready`/`paused` status without a start time; refuses (`55000`) a retired mailbox or one on a `failed` or `retired` domain; applies Provena's gate through `private.inbox_warmup_is_ready` so a `warming` observation over both floors is stored `ready` and a `ready` one under either floor is stored `warming`; re-projects `safe_to_send_at`; and moves the domain forward only — `requested → provisioning` on any observation, `→ warming` with the first warming or ready mailbox, `→ ready` with the first ready one, held at `provisioning` while the provider reports the account's setup as pending. `private.record_sending_inbox_provisioned(inbox, address)` upserts the `email_account` mapping under the global Instantly connection (`55000` before the first probe has created it), keyed by the mailbox's own address (any other address is `22023`), and sets both provider ids on the mailbox idempotently. `private.record_provider_connection_probe(provider, status, error_code)` and `private.load_provider_connection_status(provider)` are described under `provider_connections`. `reconcile-provider-v1` calls all four every fifteen minutes.

#### `campaigns`

Stable Role outreach aggregate. Columns: `id`, copied `company_id`, `role_id`, `status`, nullable `current_version_id`, nullable `launched_version_id`, `lock_version`, `created_by_member_id`, `created_at`, `updated_at`, `launched_at`, `archived_at`. The composite Role FK enforces Company ownership, and both version pointers must reference this Campaign and Company. V1 UQ `role_id` enforces exactly one Campaign per Role. Put this UQ in a named migration so V2 can deliberately replace it with an active-campaign constraint.

The client-review gate (V1-OUT-28) adds nullable `client_reviewed_version_id`, `client_reviewed_by_member_id`, and `client_reviewed_at`, constrained all-null or all-set. A CHECK requires a `launched` or `paused` Campaign to have `client_reviewed_version_id = launched_version_id`, which is what makes “editing a step clears the review” a property of the data rather than a trigger someone can forget: a new version carries a new id, so it no longer matches and launch is refused. No email leaves a Campaign until a named Member has reviewed the exact version being sent.

#### `campaign_versions`

Immutable sequence header, and nothing about who is sending. Columns: `id`, `campaign_id`, copied `company_id`, `version_number`, nullable `parent_version_id`, `schema_version`, nullable `ai_run_id`, `created_by_member_id`, `created_at`, and since `20260904100000` `origin`, nullable `restored_from_version_id`, `content_hash`, and the three nullable provenance pointers `role_brain_version_id`, `company_brain_version_id` and `job_description_version_id`. UQ `(campaign_id, version_number)` and `(id, campaign_id)`. Composite FKs require the Campaign to belong to the copied Company; parent versions and the restored-from version stay in the same Campaign.

`origin` is one of `agent_drafted`, `cpl_edited` or `restored`, and `restored_from_version_id` is set exactly when the origin is `restored`: restoring appends a version rather than rewinding to one, so the lineage stays readable and the client-review pointer clears like any other change. `content_hash` is the sha256 of the normalised content — the ordered day offset, subject and sanitised body, and nothing else — which is what lets a save that changed nothing write nothing and leave the review tick intact. The provenance pointers sit on the version rather than being derived from `ai_run_sources`, because a CPL-edited version has no AI run but still descends from a draft, and "this copy was written against Role Brain v2" must stay answerable for a version a human last touched.

A version with no steps is legal and means "no sequence written yet": `setup_role_sending` created one until `20260904080000`, and this table is immutable, so those rows cannot be removed.

`sending_inbox_id`, `sender_display_name` and `signature_text` were dropped on 2026-09-01. Identity moved to the mailbox (see `sending_inboxes`), and the inbox pointer went with it: a Role sends across all its mailboxes for volume, so there is no single inbox a campaign version could name without the stored answer being a stale subset of the real one.

#### `campaign_steps`

Immutable steps belonging to a Campaign version. Columns: `id`, `campaign_version_id`, `position`, `day_offset`, nullable `subject_template`, `body_template`, `template_variables_json`, nullable `ai_run_id`, `created_at`. UQ `(campaign_version_id, position)` and `(campaign_version_id, day_offset)`. `is_breakup` was dropped on `20260904100000`: a V1 sequence is 2–3 steps and the breakup is derived from being the last one, so a stored flag was a second answer that could contradict the first.

Row checks require a nonnegative offset, a nonblank body of at most 10,000 characters, and markup that opens no tag outside `p`, `br`, `a`, `ul` and `li`. That last one is a coarse backstop against a bypassed sanitiser, not a replacement for it: PostgreSQL has no HTML parser, so the database is the authority on sequence shape and `packages/domain/src/campaign-copy` is the authority on attributes, schemes, nesting and entities. `campaign_steps_subject_check` requires a nonblank subject of at most 200 characters on `position = 1` and none at all on a follow-up, because steps two and three reply on the first email's thread (V1-OUT-32).

The invariants about a version's whole step set — two or three steps, the first on day 0, offsets strictly increasing to at most day 14, and `position` equal to the rank by day offset — cannot be row checks, so they are the deferrable initially deferred constraint trigger `campaign_steps_sequence_shape_check`, which judges the finished set at commit. `launch_campaign`'s `sequence_version` gate still reads the copy independently through `private.campaign_sequence_is_sendable`: neither check alone is trusted with a launch.

#### `campaign_copy_drafts`

One request for drafted copy, and what became of it. Columns: `id`,
`campaign_id`, copied `role_id` and `company_id`, `scope`, nullable
`base_version_id` and `base_step_position`, `requested_step_count`,
`requested_day_offsets`, `job_run_id`, `ai_run_id`, nullable
`feedback_event_id`, `role_brain_version_id`, `company_brain_version_id`,
nullable `job_description_version_id`, `status`, nullable `error_code`, nullable
`produced_version_id`, `unverified_spans_json`, `trigger_kind`, `lock_version`,
`correlation_id`, `created_by_member_id`, `created_at`, `updated_at` and
nullable `completed_at`. `job_run_id` and `ai_run_id` are each unique: a draft
is one job and one AI run, never a second attempt hidden inside the same row.
Composite FKs require the base and produced versions to belong to the same
Campaign, so a draft can never point at another Role's copy.

`scope` is `sequence` or `step`, and `base_step_position` is set only for a
step-scoped redraft against a stored version. `trigger_kind` distinguishes a
draft a CPL asked for from the `auto` one an approved Role Brain asks for
(V1-OUT-9). `status` runs `pending` → `processing` → `succeeded`, `failed` or
`dead_lettered`, and `error_code` is one of twelve the allow-list admits. The
card names six of them — configuration missing, out of credit, refusal, timeout,
invalid output and retries exhausted — and reads the other six as one "could not
finish", because a CPL can act on those six and cannot act on the difference
between a rate limit and a permission denial. A code cannot be edited into a
shipped function, so adding one needs a migration that replaces the allow-list.

**One draft per campaign may be in flight**, carried by a unique index over
`active_campaign_id` — a stored generated column holding the campaign only while
the status is `pending` or `processing`. The guarantee is the one a partial
unique index on `campaign_id` would give, because a finished draft holds null and
nulls never collide, but the index is total and so projects. Prisma has no
concept of "only some rows": it reads a partial unique index as a total one and
then infers that every composite foreign key containing that column is
one-to-one, which is false and leaves the projection unbuildable. Nothing reads
the column (PRO-92).

`unverified_spans_json` is the grounding validator's reviewable half. Four
prohibitions fail the draft outright — an invented link, a compensation figure,
a named anti-pattern, and any claim to know the recipient — and persist no
version at all; proper nouns the sources do not contain are recorded here
instead, because a name absent from a Brain is as often a true detail phrased
differently as it is an invention, and refusing on it would refuse good copy.

#### `campaign_publication_batches`

One explicit CPL confirmation. Columns: `id`, `campaign_id`, `campaign_version_id`, `published_by_member_id`, `idempotency_key`, `confirmed_at`, `created_at`. UQ `(campaign_id, idempotency_key)`. This row proves publication was human-initiated rather than a side effect of approval.

Revision `20260907023923_publish_campaign_members` adds a required canonical
`request_hash` and immutable schema-versioned `excluded_json`. The protected
command derives the UUID-sorted selection hash itself and replays only the same
selection under the same key. It locks current approval and contact safety,
then commits the batch, Memberships, Membership-sourced pipeline events and one
IDs-only enrichment intent together. The web Publish action remains unmounted;
the registered enrichment parent consumes this canonical intent through M4/M5.
Existing synthetic batch hashes are backfilled
without inventing new operational intent.

M4 adds operational enrichment generation, canonical request, registration,
dispatch and halt fields. The original publication identity, selection hash and
exclusions stay immutable; the guard permits only those operational fields to
change through protected commands. Registration and actual parent claim have
distinct timestamps, including when Retry precreates work.

`campaign_batch_dismissals` records one acknowledgement per `(batch_id, member_id)`
with `dismissed_at`, preserving the immutable batch. It is default-deny, read
through scoped protected functions, and included in the backup projection.
Ready/Members/batch reads use one repeatable-read, read-only adapter connection;
whole-campaign summary operands are independent of page rows, and each optional
read has a savepoint so its failure does not abort the base result.

#### `campaign_memberships`

One published Candidacy in a Campaign.

| Column                       | Type                     | Rules                                                   |
| ---------------------------- | ------------------------ | ------------------------------------------------------- |
| `id`                         | `uuid`                   | PK                                                      |
| `campaign_id`                | `uuid`                   | FK                                                      |
| `campaign_version_id`        | `uuid`                   | Exact copy/sender version                               |
| `publication_batch_id`       | `uuid`                   | Explicit human gate                                     |
| `candidacy_id`               | `uuid`                   | UQ with `campaign_id` in V1                             |
| `role_id`, `person_id`       | `uuid`                   | Copied ownership/provenance scope                       |
| `status`                     | `campaign_member_status` | Operational projection                                  |
| `selected_contact_method_id` | `uuid?`                  | Must be verified personal email before email enrollment |
| `published_at`               | `timestamptz`            | Required                                                |
| `enrichment_completed_at`    | `timestamptz?`           | Operational                                             |
| `linkedin_only_at`           | `timestamptz?`           | Operational                                             |
| `blocked_reason`             | `text?`                  | Suppression, gate, or provider failure                  |

The unused `personalized_hook` and `personalization_ai_run_id` columns were removed by `20260907020840_member_blocked_reason`. One sequence is drafted per Role; a Membership carries no copy of its own. The closed blocked reasons are `suppressed`, `send_check_blocked`, `send_check_unavailable`, `lead_rejected` and `email_bounced`. A blocked Membership requires a reason, and `email_bounced` requires its selected Contact Method to be cleared. Other blocked reasons preserve the selection without asserting that the address is safe to send. Company suppression now writes `suppressed` with the blocked status. These constraints create no publication command or enrichment/send path.

Composite FKs bind Campaign to Role, Candidacy to Role/Person, and the selected Contact Method to Person; the publication batch and version must belong to the same Campaign. Indexes: `(campaign_id, status)`, `(candidacy_id)`. Creating a Membership and transitioning the Candidacy to `published` are one transaction. The transition command requires its exact Membership source, preventing direct publication without membership. The resulting outbox intent is consumed by the registered enrichment parent; protected M4 admission and M5 discovery still govern every contact request.

#### `sequence_enrollments`

Each attempt to place a Campaign Member into an email or LinkedIn sequence. Columns: `id`, `campaign_membership_id`, copied `campaign_version_id`, `candidacy_id`, and `person_id`, `channel`, `contact_method_id`, `status`, `provider_connection_id`, `provider_mapping_id`, `enrolled_at`, `paused_at`, `resumed_at`, `completed_at`, `stop_reason`, `idempotency_key`, `created_at`, `updated_at`. One composite FK freezes the Membership/Candidacy/Person scope; a guard keeps the original release version immutable and in the same Campaign; email Contact Methods must belong to that Person and equal the Membership's selected contact. UQ `(provider_connection_id, idempotency_key)` and a partial UQ on `(campaign_membership_id, channel) WHERE status IN ('pending', 'active', 'stopping', 'paused')` permits one active enrollment per Membership/channel.

An email enrollment requires a warmed mailbox belonging to the Role's domain, a verified personal email, and a fresh send-time suppression check. Which of the Role's mailboxes a send leaves through is a dispatcher decision made against `sending_policy.inbox_daily_send_cap`, not a property of the Campaign version. “In-Sequence” is written only after provider acceptance, not when the job is queued.

#### `sequence_step_executions`

Provider execution per Campaign step. Columns: `id`, `sequence_enrollment_id`, copied `campaign_version_id`, `provider_connection_id`, `channel`, and `candidacy_id`, `campaign_step_id`, nullable `message_id`, `status` (`scheduled`, `sent`, `delivered`, `bounced`, `cancelled`, `failed`), `scheduled_for`, `provider_accepted_at`, `sent_at`, `delivered_at`, `failed_at`, `provider_mapping_id`, `attempt_number`, `error_code`, `created_at`. Composite FKs require provider/channel/Candidacy scope to match the Enrollment, the step to match its Campaign version, and any Message to match provider/channel/Candidacy. UQ `(sequence_enrollment_id, campaign_step_id, attempt_number)`. Index `(status, scheduled_for)` and `(sequence_enrollment_id, position-equivalent lookup)`.

Rendered subject/body live on the linked Message, ensuring later template edits cannot alter what was actually sent.

The current Sending remaining-plan migration relaxes only the copied-version
equality in enrollment/execution composite foreign keys. Membership,
Candidacy, Person, provider and channel scope remain protected; insert-time
guards require the enrollment version to belong to its campaign and a newer
execution version to have exact confirmed plan lineage. The initial enrollment
version is immutable, including when a queued older publication first releases
against newer reviewed copy.

#### `sequence_send_plans`, `sequence_send_plan_steps`, `sequence_slot_fulfillments`

These checked Sending tables distinguish expected remaining work from actual
sent-copy history. A plan pins one enrollment, provider campaign, version,
immutable serialization, confirmed current update control, policy snapshot and
initial anchor policy day. A partial unique index permits one unsuperseded plan
per enrollment; older plans remain history. Entries map provider positions to
versioned steps and nullable future executions. Scope and deferred shape guards
prevent borrowing another campaign's source or omitting an expected position.

A fulfillment is an append-only observation-to-enrollment/position fact with
bounded candidate execution IDs and the actual occurrence time. It proves a
physical slot, not necessarily a unique copy version. Equal historical payloads
may fulfill one slot while exact version attribution stays unresolved. Current
completion and Member progress use the current plan and proven slots rather than
counting old/new execution rows. Calendar offsets use the first proven send's
policy day when known, plus stored weekday/window adjustment; an initial
release-day estimate is refined when that first-send fact arrives.

All three tables use RLS/default-deny runtime access with explicit backup
SELECT policies. No application runtime may directly insert plan or fulfillment
proof. Migrations add no operator-data backfill or provider authorization.

### 7. Unified messages, Triage, submissions, and operator work

#### `conversations`

One provider thread for a Candidacy and channel. Columns: `id`, nullable `company_id`, nullable `role_id`, nullable `candidacy_id`, nullable `campaign_id`, nullable `submission_id`, `channel`, `provider_connection_id`, `external_thread_id`, `subject_snapshot`, `status` (`open`, `closed`, `unmatched`), `last_message_at`, `created_at`, `updated_at`. A partial UQ on `(provider_connection_id, channel, external_thread_id) WHERE external_thread_id IS NOT NULL` deduplicates provider threads. Index `(candidacy_id, channel, last_message_at DESC)`.

An unmatched HeyReach reply may begin with no Candidacy in a quarantine record; once linked, the full ownership columns are filled atomically and an Audit Event is written. Do not expose unmatched content outside allowlisted operators.

#### `messages`

The canonical transcript across email, LinkedIn, and Slack.

| Column                             | Type                | Rules                                              |
| ---------------------------------- | ------------------- | -------------------------------------------------- |
| `id`                               | `uuid`              | PK                                                 |
| `conversation_id`                  | `uuid`              | FK                                                 |
| `company_id`, `role_id`            | `uuid?`             | Nullable only while an inbound thread is unmatched |
| `candidacy_id`, `person_id`        | `uuid?`             | Required after matching                            |
| `channel`                          | `message_channel`   | Must equal Conversation channel                    |
| `direction`                        | `message_direction` | Inbound, outbound, or internal                     |
| `sender_actor_kind`                | `actor_kind`        | Selects the valid sender reference                 |
| `sender_member_id`                 | `uuid?`             | Internal Member sender                             |
| `sender_external_actor_id`         | `uuid?`             | External human/client sender                       |
| `sender_person_id`                 | `uuid?`             | Candidate/Person sender                            |
| `sender_contact_method_id`         | `uuid?`             | Exact email identity where known                   |
| `sender_sending_inbox_id`          | `uuid?`             | Exact outbound inbox where known                   |
| `sender_provider_connection_id`    | `uuid?`             | Exact Provider actor connection                    |
| `subject`                          | `text?`             | Rendered value                                     |
| `body_text`                        | `text`              | Sanitized rendered content                         |
| `body_html`                        | `text?`             | Sanitized and tightly rendered                     |
| `external_message_id`              | `text?`             | Provider identity                                  |
| `external_parent_message_id`       | `text?`             | Reply/thread relationship                          |
| `provider_connection_id`           | `uuid`              | FK                                                 |
| `provider_mapping_id`              | `uuid?`             | FK                                                 |
| `webhook_inbox_id`                 | `uuid?`             | Raw callback provenance                            |
| `delivery_status`                  | `text`              | Evolving provider-normalized status                |
| `accepted_at`, `sent_at`           | `timestamptz?`      | Authoritative outbound provider milestones         |
| `delivered_at`, `failed_at`        | `timestamptz?`      | Current delivery projection                        |
| `occurred_at`, `recorded_at`       | `timestamptz`       | Provider time and Provena acceptance time          |
| `raw_payload_retention_expires_at` | `timestamptz?`      | Raw payload lifecycle                              |

A partial UQ on `(provider_connection_id, channel, external_message_id) WHERE external_message_id IS NOT NULL` deduplicates provider messages. Sender checks require the reference appropriate to `sender_actor_kind` and reject contradictory references. Index `(conversation_id, occurred_at, id)`, `(company_id, role_id, occurred_at DESC)`, `(company_id, person_id, sent_at DESC)` for 90-day contact checks, and `(candidacy_id, occurred_at DESC)`. `sent_at` is set only from provider-confirmed successful send evidence and is the authoritative initial “contacted” fact unless product policy chooses otherwise.

#### `message_participants`

The exact sender and recipients as observed or sent. Columns: `id`, `message_id`, `ordinal`, `role` (`from`, `to`, `cc`, `bcc`, `author`, `channel`), `actor_kind`, nullable `member_id`, `person_id`, `external_actor_id`, `contact_method_id`, and `sending_inbox_id`, plus `address_snapshot` and `display_name_snapshot`. UQ `(message_id, role, ordinal)`. Actor checks allow only the identifier type appropriate to the participant. A candidate uses `actor_kind = person` with the exact Contact Method where known. Snapshots preserve the actual address/name used even if a Contact Method or Slack profile later changes; BCC data is restricted from ordinary transcript responses.

#### `message_delivery_events`

Append-only provider delivery history. Columns: `id`, `message_id`, `status` (`queued`, `accepted`, `sent`, `delivered`, `bounced`, `failed`, `cancelled`, `unsubscribed`), `provider_connection_id`, nullable `external_event_id`, `webhook_inbox_id`, `failure_code`, `occurred_at`, `recorded_at`. A partial UQ on `(provider_connection_id, external_event_id) WHERE external_event_id IS NOT NULL` deduplicates provider events; index `(message_id, occurred_at, id)` and `(status, occurred_at)`. The latest valid event updates `messages.delivery_status`; bounce and unsubscribe commands also perform the required contact invalidation/suppression atomically.

#### `replies`

One-to-one inbound-message Triage projection. Columns: `message_id` (PK/FK), nullable `campaign_id`, `match_status` (`matched`, `unmatched`, `manually_matched`), `predicted_label`, `current_label`, `triage_status` (`unread`, `open`, `handled`, `manual`), `classifier_ai_run_id`, `lock_version`, `received_at`, `first_opened_at`, `handled_at`, `handled_by_member_id`, `last_activity_at`. Index `(current_label, triage_status, last_activity_at DESC)`, `(match_status, received_at DESC)`, and `(campaign_id, received_at DESC)`.

An unmatched HeyReach reply has no Campaign/Candidacy yet and cannot move the funnel. Matching it atomically fills the ownership fields and records the Audit Event. Every matched inbound candidate reply transitions an eligible Candidacy to `replied` exactly once. Additional replies add Messages but not duplicate funnel events.

#### `reply_label_events`

Append-only predicted and corrected labels. Columns: `id`, `reply_message_id`, `from_label`, `to_label`, `source` (`ai`, `member`), nullable `ai_run_id`, nullable `member_id`, `reason`, `occurred_at`. The first row records the prediction. A member correction updates `replies.current_label` and writes a `feedback_events.reply_label_correction` in one transaction.

#### `triage_edge_cases`

Structured log that decides future automation. Columns: `id`, `reply_message_id`, nullable `candidacy_id`, `type` (`out_of_office`, `alternate_email`, `unmatched_linkedin`, `restart_sequence`, `other`), `status` (`open`, `resolved`, `dismissed`), `details_json`, `resolution_json`, `assigned_member_id`, `created_at`, `resolved_at`. An unmatched LinkedIn case requires no Candidacy until the CPL links it. Index `(status, type, created_at)`. An OOO requeue creates a new scheduled enrollment action; an alternate address references the new Contact Method.

#### `message_drafts`

Editable AI/human drafts for candidate replies, Slack submission notes, intro emails, and client chase messages. Columns: `id`, `kind` (`candidate_reply`, `submission_note`, `intro_email`, `client_chase`), `company_id`, `role_id`, `candidacy_id`, nullable `conversation_id`, nullable `submission_id`, `channel`, `subject`, `body_text`, `status` (`suggested`, `edited`, `approved`, `sent`, `discarded`), nullable `ai_run_id`, `created_by_actor_kind`, nullable `created_by_member_id`, nullable `edited_by_member_id`, `created_at`, `edited_at`, `sent_message_id`. Composite FKs keep Conversation, Submission, and sent Message provenance inside the draft's Company/Role/Candidacy/channel scope. Actor checks require a Member for a human-created draft and an AI Run for an AI-created draft. A lifecycle trigger rejects both update and delete after the draft reaches `sent`; further edits create a new draft.

#### `message_draft_sources`

Grounding displayed as “grounded in: profile, reply.” Columns: `message_draft_id`, `ordinal`, `source_type` (`profile_snapshot`, `message`, `role_brain_version`, `company_brain_version`), `source_id`, `content_checksum`, `display_label`; composite PK `(message_draft_id, ordinal)`. Submission-note domain validation requires at least one Profile source and the actual Reply source.

#### `submissions`

Candidate cards sent to the client's Slack channel.

| Column                      | Type                | Rules                                                            |
| --------------------------- | ------------------- | ---------------------------------------------------------------- |
| `id`                        | `uuid`              | PK                                                               |
| `candidacy_id`              | `uuid`              | FK                                                               |
| `attempt_number`            | `smallint`          | UQ with Candidacy                                                |
| `role_id`, `company_id`     | `uuid`              | Ownership-checked                                                |
| `review_mode`               | `text`              | `required` or `bypassed`, snapshotted from Role                  |
| `role_brain_version_id`     | `uuid`              | Exact approved Brain that supplied Pass reasons                  |
| `status`                    | `submission_status` | Current projection                                               |
| `note_text`                 | `text`              | Final CPL-edited note                                            |
| `source_draft_id`           | `uuid?`             | Grounded draft provenance                                        |
| `slack_channel_id`          | `uuid?`             | Required for posted client review                                |
| `slack_conversation_id`     | `uuid?`             | Candidate-card thread                                            |
| `slack_message_external_id` | `text?`             | Message timestamp/reference                                      |
| `submitted_by_member_id`    | `uuid`              | FK                                                               |
| `post_requested_at`         | `timestamptz`       | CPL Submit command commit time                                   |
| `posted_at`                 | `timestamptz?`      | Successful appearance in Slack; time-to-first-submitted endpoint |
| `decided_at`                | `timestamptz?`      | Projection from decision                                         |
| `lock_version`              | `bigint`            | Optimistic concurrency projection                                |
| `created_at`, `updated_at`  | `timestamptz`       | Required                                                         |

UQ `(candidacy_id, attempt_number)` and a partial UQ on `candidacy_id WHERE status IN ('posting', 'pending')` permits one in-flight client-review attempt. Use `(role_id, post_requested_at)` for operational posting retries, plus a partial index `(role_id, posted_at) WHERE status = 'pending'` for decision aging/chase jobs.

The Submit click creates the Submission in `posting` status and an outbox event in one transaction; it does **not** move the Candidate yet. Only after the Slack API succeeds, and the external message reference plus `posted_at` are durably stored, does one transaction set the Submission to `pending` and transition `replied -> submitted`. A failed call sets `post_failed` and retries with the same idempotency key, so a Slack outage cannot appear as funnel delivery or time-to-first-submitted success.

#### `submission_decisions`

Immutable single effective decision. Columns: `id`, UQ `submission_id`, `decision` (`approve`, `pass`, `bypass`), `decision_source` (`client`, `member_override`, `system_bypass`), optional `note_text`, nullable `feedback_event_id`, actor fields, `occurred_at`, `recorded_at`, `slack_interaction_id`. A client Pass requires a Feedback Event; Approve note is optional. UQ `slack_interaction_id` prevents double clicks. The transaction updates Submission and Candidacy projections before emitting follow-up work.

#### `operator_tasks`

Actionable CPL work and in-app notifications. Columns: `id`, `type` (`role_request_alert`, `post_approval_intro`, `pending_client_chase`, `manual_triage`, `provider_failure`), nullable `assigned_member_id`, `company_id`, `role_request_id`, `role_id`, `candidacy_id`, `submission_id`, and `message_draft_id`, `status` (`open`, `completed`, `dismissed`), `due_at`, `created_at`, `completed_at`, `dedupe_key`. The subject IDs are nullable individually and type-specific checks require the relevant one. A partial UQ on `dedupe_key WHERE status = 'open'` prevents duplicate active tasks; index `(assigned_member_id, status, due_at)`. For example, a role-request alert uses `role_request_id` and can exist before a Role does. The >3-business-day chase job creates one deduplicated Task and suggested draft, not repeated Slack noise.

### 8. Provider connections and Slack topology

#### `provider_connections`

Logical account/credential boundary. Columns: `id`, `provider`, `scope_type` (`global`, `company`, `workspace`), nonsecret `scope_key`, nullable `company_id`, `display_name`, `status`, nullable `credential_secret_ref`, nonsecret `config_json`, `capabilities_json`, `connected_at`, `last_health_check_at`, `last_error_code`, `created_by_member_id`, `created_at`, `updated_at`, `revoked_at`. UQ `(provider, scope_type, scope_key)` gives every logical connection a stable, nonsecret identity. Checks require a nonblank `scope_key`; global scope requires `scope_key = 'global'` and no Company, Company scope requires `company_id` and its UUID text as `scope_key`, and workspace scope uses its stable workspace identifier. `created_by_member_id` is required except on a global row, because the worker's probe creates the global Instantly row without a Member. No access token, refresh token, API key, or signing secret appears in this table or application logs.

The table is classified `exported`, so no migration seeds a row into it. The single global Instantly row (`instantly`/`global`/`global`, `display_name` `Instantly`, empty config and capabilities, no secret reference, no creator) is created by the first probe and updated by every later one. Two worker-only security definers own it: `private.record_provider_connection_probe(provider, status, error_code)` accepts only `instantly` and one of `pending`, `connected`, `degraded`, `disconnected` (a probe observes and never revokes) with an error code shaped like a label, inserts or updates the row on `(provider, scope_type, scope_key)`, sets `last_health_check_at`, keeps the first `connected_at`, and raises `55000` on a revoked row; `private.load_provider_connection_status(provider)` reads the status, check time and error code back and returns no row until the first probe, which callers read as `pending`. The web-only `private.load_sending_connection_summary(actor, provider)` reads that row for the Settings card: it answers only `instantly`, returns no row for any other provider or an inactive Member, reports the absent row as `pending`, and carries counts of every non-retired mailbox grouped by `warmup_status` across all Roles. A `revoked` row is passed through and projected to `disconnected` by the adapter, so no reader can mistake it for a live connection.

Revision `20260907085155_provider_connection_probe_crust` adds the canonical
`crust`/`global`/`global` row lazily through worker reservation. Four owned config
keys retain the latest discovery lease/watermark/cooldown, safe observation,
explicit admission proof and positive-billing stop; unrelated keys are preserved.
`private.reserve_enrichment_discovery_probe(uuid,uuid,text)`, the scoped
`private.record_provider_connection_probe(text,uuid,uuid,uuid,jsonb)` overload
and `private.latch_enrichment_discovery_billing(uuid,uuid,text,numeric)` are
worker-only. They lock only this connection and never a call gate or batch
ancestor. A revoked row is never changed; late positive billing appends only
redacted audit evidence for environment-owned reactivation review. Ordinary
probe replay neither renews proof nor clears a billing stop.
`private.load_enrichment_connection_summary(uuid,uuid)` is an active-pair web
read of health and known/unknown credits, with cohort figures unavailable until
their own projection lands. No new table, Prisma model or backup classification
is introduced; the connection and its bounded state remain exported.

Revision `20260908020500_share_crust_capability_controls` keeps that same lease,
cadence, billing latch, credential and connection row while replacing the live
probe with one bounded account endpoint inventory plus credits read. Owned keys
`crustAccountObservationV1`, `sourcingSearchAdmissionV1` and
`sourcingProfileAdmissionV1` sit beside the unchanged
`contactEnrichmentObservationV1` and `contactEnrichmentAdmissionV1` wire.
Global authentication, balance, billing and revocation evidence clears every
usable proof; an endpoint or required-field denial clears only that endpoint's
proof. The protected capability summary reports Search, Profile and Contact
independently from current usable proof and returns no credential, raw provider
payload or claim identity. Legacy Contact admission and Settings health derive
from the nested Contact observation, while the connection's status/error
columns remain account-global. Shared settlement can tighten a newly observed
aggregate token boundary only by taking the token row before the connection;
reservation stages an exact expiring discovery permit on that row so every
other credentialed A/B admission waits across both account reads. The transport
paces its second read from the first dispatch using the stricter durable or
newly observed cap. Normal settlement clears the permit and advances the
boundary from settlement; missing or terminal settlement lets the permit
expire. A successful Retry-After also extends the shared A/B cooldown. The
legacy Contact-only compatibility settlement takes the same token-before-
connection prefix, finalizes only its exact staged permit and clears rather than
manufactures A proof keys; both discovery transports honor a successful first
read's Retry-After before their second dispatch. A billing latch keeps a disconnected configuration
disconnected while still exposing `provider_discovery_billed` as its reason.

Dynamic provider credentials use protected Supabase Vault access under [ADR 0003](./adr/0003-provider-credential-storage.md); `credential_secret_ref` is opaque `text` at this table boundary. The current Vault adapter may store a UUID-form reference, but consumers must not assume that format because AWS Secrets Manager remains the port-compatible contingency. The Vault Public Alpha restore/root-key gate must pass before live tokens. Static boot secrets remain in platform environment stores.

#### `slack_installations`

Retains installation-aware history while V1 uses the single `provena_workspace` installation selected by [ADR 0004](./adr/0004-slack-connect-topology.md). Columns: `id`, `provider_connection_id`, copied `provider` (fixed to `slack`), `installation_type` (`provena_workspace`, `client_workspace`), `app_id`, `enterprise_id`, `team_id`, `team_name`, `bot_user_id`, `installer_external_user_id`, `granted_scopes_json`, `status`, `installed_at`, `last_verified_at`, `revoked_at`. The composite Provider Connection/provider FK prevents attachment to a non-Slack connection. UQ `(app_id, enterprise_id, team_id)` is null-safe. Tokens stay behind the Provider Connection's secret reference; `client_workspace` is unused unless a superseding ADR activates the fallback.

#### `slack_channels`

Company routing independent of installation topology. Columns: `id`, `company_id`, `slack_installation_id`, `channel_id`, `channel_name`, `is_slack_connect`, `remote_team_ids_json`, `status`, `bot_membership_verified_at`, `last_event_at`, `created_at`, `updated_at`. UQ `(slack_installation_id, channel_id)` permits one Company mapping for that installation/channel identity. Index `(company_id, status)`. Roles reference this internal ID, never a pasted channel string after validation.

#### `provider_object_mappings`

Normalized provider identities for domains, inboxes, campaigns, leads, enrollments, messages, and future ATS/calendar objects. Columns: `id`, `provider_connection_id`, `object_type`, `internal_type`, `internal_id`, `external_id`, optional `external_parent_id`, `metadata_json`, `first_seen_at`, `last_synced_at`, `deleted_at`. UQ `(provider_connection_id, object_type, external_id)` and `(provider_connection_id, internal_type, internal_id, object_type)`. Because `internal_type/internal_id` is polymorphic, domain services validate ownership and reconciliation reports orphaned mappings.

#### `integration_sync_cursors`

Polling checkpoint per resource. Columns: `id`, `provider_connection_id`, `resource_type`, `cursor_json`, `watermark_at`, `last_started_at`, `last_succeeded_at`, `last_error_code`, `lease_owner`, `lease_expires_at`, `updated_at`. UQ `(provider_connection_id, resource_type)`. HeyReach reply polling advances the cursor only after all normalized writes commit.

Sending revision `20260916140000` also reserves the separate
`sending_email_endpoint_budget_v1` resource on the global Instantly connection.
Its bounded timestamp array records twenty shared read admissions per rolling
minute across inbound, outbound and attribution, including subsequent runs.
Only `private.admit_sending_history_email_read` writes that state: it locks the
shared row, validates the exact live page claim and connection, and refuses
budget exhaustion or a pending connection-wide cooldown before provider work.
Admission never advances a page or watermark, and its reserved resource is not
a mailbox discovery candidate. The runtime compatibility floor advances with
the worker requirement to prevent older workers bypassing admission; deployment
therefore requires a coordinated upgrade. No direct table grant or new table is
introduced.

#### `oauth_states`

Short-lived OAuth replay protection. Columns: `id`, `provider`, `state_hash`, optional `pkce_verifier_ciphertext_or_secret_ref`, `initiated_by_member_id`, `return_path`, `created_at`, `expires_at`, `consumed_at`. UQ `state_hash`; index `expires_at`. Store a hash of the state value, validate a strict internal return path, consume once, and purge expired rows.

### 9. Reliable callbacks, commands, and background work

#### `webhook_dedupe_keys`

Expiring fallback replay protection for providers that supply no stable event ID. Columns: `id`, `provider_connection_id`, `event_type`, `payload_sha256`, `dedupe_key`, `expires_at`, nullable `latest_webhook_inbox_id`, `created_at`, `updated_at`; UQ `(provider_connection_id, dedupe_key)`, index `expires_at`. The acceptance function atomically inserts the key or replaces it only when the prior row is expired. This implements a real replay window without a time-dependent unique index and does not deduplicate an identical payload forever. Prefer provider event IDs whenever available.

#### `webhook_inbox`

The first durable write for Slack and Instantly callbacks and any provider webhook added later.

Critical columns: `id`, `provider_connection_id`, `provider`, nullable `external_event_id`, nullable `webhook_dedupe_key_id`, `event_type`, `payload_json`, `payload_sha256`, `signature_verified_at`, `received_at`, `status`, `attempt_count`, `next_attempt_at`, `last_attempt_at`, `claimed_by`, `claim_token`, `lease_expires_at`, `processed_at`, `last_error_code`, `retention_expires_at`, `payload_redacted_at`, `correlation_id`. A partial UQ on `(provider_connection_id, external_event_id) WHERE external_event_id IS NOT NULL` handles provider identifiers; otherwise the accepted fallback key is required. Index `(status, next_attempt_at)`, `(lease_expires_at)`, `(provider, received_at DESC)`.

The workflows ingress compares the configured static Instantly bearer before acceptance; Instantly supplies no HMAC or usable replay timestamp, so stable content identity is the replay defense. It uses `provena_worker` only through protected `private` functions: `accept_webhook_event` atomically deduplicates, latches the first authenticated non-secret workspace identity and inserts the inbox plus IDs-only wake; claim returns the complete restricted processing projection without direct table grants. The same role later claims and processes the event asynchronously using `FOR UPDATE SKIP LOCKED`, commits a lease before work leaves the transaction, and permits reclaim after expiry. `redact_expired_webhook_payloads` replaces raw payload content in bounded batches after thirty days while retaining hashes, outcomes and observation references; `redact-webhook-payloads-v1` runs it hourly.

#### `outbox_events`

Transactional intent for every provider side effect. Columns: `id`, `aggregate_type`, `aggregate_id`, `event_type`, `payload_json`, `payload_schema_version`, `idempotency_key`, `correlation_id`, `causation_id`, `status`, `first_eligible_at`, `available_at`, `published_at`, `attempt_count`, `last_attempt_at`, `claimed_by`, `claim_token`, `lease_expires_at`, `last_error_code`, `created_at`. UQ `idempotency_key`; indexes `(status, available_at, created_at)`, `(status, first_eligible_at)`, and `(lease_expires_at)`. The durable intent fields—including `first_eligible_at`—are immutable after insert, while retry scheduling may move `available_at`; `first_eligible_at <= available_at` and the fixed timestamp is the age anchor for ADR 0005's 24-hour dead-letter boundary. Insert in the same transaction as the business state. Payloads contain durable record IDs and routing/schema metadata, not copied profiles, transcripts, messages, contact details, or other PII-heavy mutable objects.

`private.claim_outbox_events(batch_size, lease_seconds, worker_id, claim_token, dispatchable_event_types)` uses `FOR UPDATE SKIP LOCKED`, writes a recoverable lease, and commits before the dispatcher publishes the durable ID to Inngest. The caller passes the event registry it validates against; the database accepts any non-empty list of distinct `provena/<name>.vN` names and claims only rows whose `event_type` is on it, so a name the caller does not know stays pending rather than being guessed at. The same call dead-letters rows older than the 24-hour eligibility window and opens a `provider_failure` operator task for each. A crash before publication leaves an expired lease to reclaim; a crash after Inngest accepts the event but before `published_at` may republish it. `private.mark_outbox_published(id, claim_token, external_event_id, now)` and `private.fail_outbox_event(id, claim_token, error_code, now, attempt_count, decision, available_at, reason)` therefore require the matching claim token, a `processing` row, and a live lease, and accept any event the worker holds; the external event ID must equal the outbox ID, and the failure plan (next attempt count, retry time inside the window, dead-letter reason) is computed by the domain and enforced here. Expired leases are reclaimable and consumers remain idempotent. `private.raise_operator_task(type, dedupe_key, subject_type, subject_id, reason_code) returns uuid` is the worker's general alert: it opens one `operator_tasks` row per dedupe key and returns the existing open task's id on a repeat. All four are worker-only security definers; the web role holds no route to the outbox. A scheduled dispatcher/reconciler scans eligible and stale rows so delivery never depends on an in-memory post-commit callback. Provider calls happen later inside idempotent workflow handlers.

A3 additionally owns `private.claim_company_brain_outbox_events`, `private.mark_company_brain_outbox_published`, and `private.fail_company_brain_outbox_event`. That port accepts no event list and hard-pins `provena/company-brain.generate.requested.v1`, so it cannot claim the two A2 Role Brain events or any Engineer B event. The A3 dispatcher and generator are registered separately in the production Inngest route; deterministic tests exercise the same factories through an injected fake research port.

A4 uses the same durable handoff boundary for the registered Strategy generation
and Strategy-agent response events. Its dedicated dispatcher excludes both
events from the generic/A2/A3 claim sets. Each event carries only the standard
envelope and Company, Role, Strategy-job, and outbox identifiers; conversation
and message text never enter the event. Each job detail's initial outbox ID never
changes, while `job_runs.workflow_outbox_event_id` advances to a one-shot
preclaim or per-execution lease-recovery delivery. Exact idempotency replay
therefore returns the original event while worker fencing accepts only the
latest event, workflow run, correlation ID, and claim token.

The worker-only `private.enqueue_due_company_brain_refreshes` function appends
at most 25 database-UTC monthly refresh job/outbox pairs per sweep. It selects
only active Brains with an `ai_researched` section, no active generation job,
and no intent in the current UTC month. `private.request_company_brain_refresh`
is the active-Member counterpart for due work, exact terminal successors, and
explicit legacy re-research. Refresh claim and completion preserve the captured
base pointer/lock: CPL/mixed sections are copied with their item/source lineage,
unknown output cannot erase a supported machine section, and stale, all-human,
or canonical no-change results do not append a version.

#### `idempotency_records`

Application command dedupe for human submits, bulk review, Slack actions, and provider calls. Columns: `id`, `scope`, `idempotency_key`, `request_hash`, `status` (`processing`, `completed`, `failed`), nullable `resource_type`, `resource_id`, replay-safe `response_json`, `started_at`, `completed_at`, `expires_at`. UQ `(scope, idempotency_key)`. A reused key with a different request hash is rejected.

Provider effects live in the same table under scope `provider_effect:<provider>` and key `v1|<effect>|<uuid>`, with `request_hash` holding that same canonical fingerprint, `started_at` as the lease anchor, and `expires_at` as a thirty-day retention window; `resource_type` and `resource_id` stay null because provider identifiers are not UUIDs. `response_json` carries the state the executor reads back: `{state: "completed", externalId, resourceType}`, `{state: "failed", errorCode}`, or `{state: "ambiguous", reasonCode, observedAt}` while a claim is still held for reconciliation, so a stuck effect is found by `response_json->>'state' = 'ambiguous'` rather than inferred from an old lease. Five worker-only security definers own the rows: `private.claim_provider_effect(scope, idempotency_key, request_fingerprint, lease_seconds)` inserts `processing` with `on conflict do nothing` as the lock and returns `claimed`, or on an existing row `fingerprint_conflict`, `completed` with the stored external id, `failed_permanently` with the stored error code, `in_flight` while `started_at + lease_seconds` is in the future, or `expired_claim` after taking the lease over (anchor moved to now, retention renewed, ambiguous marker cleared) so the caller reconciles before it performs anything; `private.complete_provider_effect(scope, key, external_id, resource_type)`, `private.fail_provider_effect(scope, key, error_code)`, and `private.mark_provider_effect_ambiguous(scope, key, reason_code)` accept only a `processing` row and raise `55000` otherwise; `private.release_provider_effect(scope, key)` deletes a `processing` row and returns whether it did, and never removes a completed or failed record. Inputs outside the scope, key, code, and lease shapes raise `22023`. No database adapter binds these to `ProviderIdempotencyPort` yet.

#### `job_runs`

Provena-side workflow observability independent of Inngest retention. Columns:
`id`, `job_type`, `workload_lane`, `subject_type`, `subject_id`,
`inngest_run_id`, `status`, `attempt_number`, `idempotency_key`, `input_json`,
redacted `output_summary_json`, `started_at`, `completed_at`, `heartbeat_at`,
`error_code`, `correlation_id`, and `created_at`. A3 adds nullable-compatible
fencing and refresh metadata: `claim_token`, `lease_expires_at`,
`execution_attempt_count`, `trigger_kind`, `base_company_brain_version_id`,
`base_company_brain_lock_version`, `refresh_bucket`,
`workflow_outbox_event_id`, and `preclaim_recovery_count`. Exact Company jobs
have at most one pending/processing row per Brain, six provider executions, a
two-minute fenced claim, and one ten-minute preclaim recovery before visible
dead-letter. Existing A2 jobs keep null legacy metadata.

A4 applies the same six-execution, two-minute-lease, one-preclaim recovery model
to one active generation-or-agent job per Strategy. Registration proves the
outbox publication, exact workflow run, and correlation envelope. Claim locks
Member, Company, Role, prompt, Brain roots, and Strategy in canonical order,
cancels stale or inactive work before provider reach, and creates one AI run.
Generation records two ordered Brain inputs; agent work additionally records the
exact conversation-history input. Sensitive input is loaded only with the live
claim token; it emits per-request opaque source aliases rather than database
identifiers. Completion rechecks every pin and checksum before its version or
conversation result CAS. Retryable failure returns the same job to pending;
recovery emits at most one replacement event per expired execution and
dead-letters after the sixth.
Publication exhaustion fails without republishing and opens one deduplicated
operator task.

UQ `(job_type, idempotency_key, attempt_number)`; indexes `(status,
heartbeat_at)`, `(workload_lane, status, created_at)`, `(subject_type,
subject_id, created_at DESC)`, plus capability-specific lease indexes.
`input_json` contains durable IDs and schema/routing metadata rather than copied
PII. Job types map in code to `interactive`, `bulk`, `integration`, or
`recovery`; Inngest owns their separate concurrency limits. Do not reproduce
every Inngest step log in PostgreSQL; retain the business-relevant outcome.

## Database-enforced invariants

Application validation improves errors; PostgreSQL constraints protect truth. The migration set must implement and test these invariants:

1. A Role belongs to one Company, and all referenced Slack channels, Campaigns, inboxes, Candidacies, Submissions, and Messages resolve to that same Company.
2. Creating a Company—including inline creation—also creates its Company Brain root and the deduplicated research outbox event in the same transaction.
3. A Person has at most one Candidacy per Role.
4. Every Candidate begins with exactly one sequence-1 `surfaced` state event, and event sequence, current-event pointer, and current-state projection stay contiguous.
5. `cpl_rejected` requires a CPL-rejection Feedback Event. `client_passed` requires a client-pass Feedback Event.
6. A Brain or Strategy version is immutable. Approval targets the content hash/version that was reviewed.
   Company Brain edits require the exact current pointer and lock, retain
   machine citations only for byte-stable facts, and store changed prose as
   source-free CPL-authored content with a bounded private section reason.
   Company Brain refreshes replace only machine-owned sections against their
   captured pointer/lock, preserve CPL/mixed section content and citation
   mappings, and append no version for stale, all-human, or no-change outcomes.
   Every generated or directly edited Strategy schema 2 requires canonical
   Filters/Criteria, complete exact-version grounding, anti-pattern closure,
   matching content and grounding hashes, and a single guarded current-pointer
   compare-and-swap. Generated versions additionally require exact two-source AI
   provenance. Direct edits preserve exact unchanged-item lineage, ground each
   changed item in the normalized human reason, and create exactly one
   schema-tagged Feedback Event. New approvals cannot target schema 1.
7. A Sourcing Run references an approved Role Brain and Strategy, stores immutable input versions, and—after a preceding Crust run—references an accepted latest-Feedback review, even when its result is no change.
8. Manual Strategy edits require nonblank reasons and create Feedback Events in the same transaction.
9. Publishing is an explicit Member command, creates Campaign Membership, passes current gates, checks suppression, and transitions `cpl_approved -> published` atomically.
10. Email enrollment requires a verified personal Contact Method, a warmed mailbox on the Role's own domain, and a new send-time contact-safety check. Send authorization and suppression changes acquire the same Company/subject row locks.
11. Instantly or HeyReach acceptance—not merely job creation—causes `published -> in_sequence`.
12. The first matched inbound candidate Reply atomically causes `in_sequence -> replied`, marks each active enrollment `stopping`, cancels Provena-controlled pending step work, and emits deduplicated provider-stop/reconciliation outbox work. Later messages do not repeat the transition.
13. `replied -> submitted` occurs only after the Slack card is successfully posted and its external reference is stored; queuing or retrying a post does not move the funnel.
14. A client Pass cannot be submitted without a structured reason or free text. Slack duplicate actions cannot replace a prior decision.
15. Post-approval stages are manual transitions in V1. No calendar or Slack scraping mutates them.
16. Provider-native unsubscribe, CPL-confirmed Not Interested, and manual DNC commands activate Company suppression under the contact-safety locks. The same transaction blocks pending Membership/step work, marks active enrollments `stopping`, and emits deduplicated provider-stop outbox work.
17. Event, Feedback, fully immutable content-version, decision, review-action, and finalized activity rows reject `UPDATE` and `DELETE` through append-only triggers and revoked privileges.
18. JD source identity and prompt content never change; JD fetch fields may advance only until success, prompt activation/retirement timestamps move one way, and neither row can be deleted. Outbox delivery state may advance, but intent fields—including `first_eligible_at`—never change.
19. A sending domain belongs to exactly one Role, a Role holds at most one domain, and that Role's Company matches the domain's copied `company_id`.
20. A domain holds at most three live mailboxes, counted after the whole statement so a multi-mailbox setup is judged as one act.
21. Every mailbox carries a nonblank first name, last name and title. There is no representation of a mailbox whose sender identity is unknown, and none of a campaign version that names a sender.
22. Archiving a Role stops its Campaign in the same transaction and leaves the domain and mailboxes attached, so un-archiving restores sending without an operator step. Pausing a Role changes nothing about sending.
23. A Campaign launches only if at least one of its Role's mailboxes can send. Capacity is `sending_policy.inbox_daily_send_cap` times that count; a refusal reports the mailbox closest to ready rather than a bare no.

Cross-table conditions that cannot be expressed by a normal `CHECK` belong in narrow, tested transaction functions—not arbitrary triggers scattered through the schema. Four invariants are the deliberate exception, each for a stated reason: `sending_domains_role_company_check`, `sending_inboxes_domain_limit_check` and `campaign_steps_sequence_shape_check` guard shapes that no single command owns, and `roles_archive_stops_campaign` enforces a consequence of an archive command that belongs to a different slice and does not exist yet. A rule that holds only when a caller remembers to invoke it is not a rule; each of the four is narrow, named, and tested in pgTAP.

As owning features activate behavior, the protected function surface in `private` should include:

- `set_member_status`
- `create_company`
- `setup_role_sending`
- `launch_campaign`
- `save_campaign_sequence`
- `request_campaign_copy_draft`
- `set_campaign_client_review`
- `pause_campaign`
- `resume_campaign`
- `set_role_approval_target`
- `transition_candidacy`
- `approve_role_brain`
- `approve_strategy`
- `start_sourcing_run`
- `publish_campaign_members`
- `record_review_action`
- `apply_company_suppression`
- `authorize_contact_send`
- `record_matched_reply`
- `record_submission_posted`
- `record_submission_decision`
- `accept_webhook_event`
- `claim_webhook_batch`
- `private.claim_outbox_events`
- `private.mark_outbox_published`
- `private.fail_outbox_event`
- `private.raise_operator_task`
- `private.claim_provider_effect`
- `private.complete_provider_effect`
- `private.fail_provider_effect`
- `private.mark_provider_effect_ambiguous`
- `private.release_provider_effect`
- `private.request_strategy_generation`
- `private.retry_strategy_generation`
- `private.load_role_strategy_workspace`
- `private.edit_strategy`
- `private.approve_strategy`
- `private.load_approved_strategy_for_sourcing`
- `private.lock_current_approved_strategy_for_sourcing`
- `private.register_strategy_workflow_run`
- `private.claim_strategy_generation`
- `private.load_strategy_generation_input`
- `private.heartbeat_strategy_generation`
- `private.complete_strategy_generation`
- `private.fail_strategy_generation`
- `private.dead_letter_strategy_generation`
- `private.recover_strategy_work`

These functions accept expected versions/states for optimistic concurrency and write Audit or state events. `set_member_status` also prevents removal of the final active Member. The web role receives only the Strategy edit and approval commands; the worker role receives only the readiness read. The lock helper has no runtime grant and is reserved for invocation inside the future protected A5 start command.

`save_campaign_sequence(actor_member_id, actor_auth_user_id, role_id, expected_lock_version, expected_current_version_id, steps jsonb, origin, restored_from_version_id, provenance jsonb, idempotency_key, correlation_id)` appends one immutable version and repoints the Campaign at it. `steps` is an array of two or three `{dayOffset, subject, body, variables}` entries whose bodies arrive already sanitised; the command re-checks everything the database can and writes `position` as the rank by day offset rather than as the caller gave it. Outcomes are `saved`, `unchanged`, `replayed`, `conflict`, `campaign_locked`, `invalid_request`, `role_brain_not_approved`, `role_not_found` and `actor_forbidden`. `unchanged` is the `content_hash` comparison: a save that changed nothing appends nothing and leaves the client-review pointer where it was. `campaign_locked` refuses a `launched` Campaign, whose copy is settled until it is paused (V1-OUT-12). The approved Role Brain is re-checked here rather than left to the Outreach tab's lock, because a lock is a screen and this is the door. It opens the Role a draft Campaign if none exists, contacts no provider and appends no outbox row: writing copy is not an order.

`load_campaign_sequence(actor_member_id, actor_auth_user_id, role_id)` reads the Campaign, its current version and that version's steps as one jsonb document, separately from `load_role_outreach_summary` so the two halves of the Outreach tab fail independently. Since `20260904110000` it also carries the version the client last reviewed, as the same document, whenever that pointer names something other than the current version — the re-tick dialog diffs against it, and a version nobody has to be told about is not sent twice. Since `20260904160000` it also carries the two addresses the editor's toolbar inserts (`screens.md` SC9): `job_description_url`, which is the Role's current job description `source_url` and is null unless that job description arrived as a URL and the address is `https://`, and `company_domain`, which is `app.companies.primary_domain` bare. The scheme is deliberately not added here — what a body may link to is the copy policy's question, and `campaignLinkHrefForDomain` in `@provena/domain` answers it for the editor, the sanitiser and the save command alike. Both are read here rather than beside `load_role_outreach_summary` because the toolbar is inside the sequence half, and the two halves must keep failing independently.

`set_campaign_client_review(actor_member_id, actor_auth_user_id, role_id, expected_lock_version, expected_version_id, reviewed, correlation_id)` records or withdraws the attestation of PRD V1-OUT-28 against an exact version. `campaigns_client_review_completeness_check` is why all three columns move together; the pointer design is why nothing clears them. A save appends a version, the reviewed pointer stops equalling the current one, and the launch gate shuts by arithmetic. Outcomes are `reviewed`, `withdrawn`, `conflict`, `campaign_live`, `campaign_archived`, `sequence_not_sendable`, `campaign_not_found`, `role_not_found`, `invalid_request` and `actor_forbidden`. `campaign_live` is not a policy the command chose: on a `launched` or `paused` Campaign, `campaigns_launch_requires_client_review_check` would reject the write, so the command names it instead of letting a constraint violation reach the caller. Any active Member may attest; V1 has no reviewer tier.

`pause_campaign(actor_member_id, actor_auth_user_id, campaign_id, expected_lock_version, correlation_id)` stops a `launched` Campaign so its copy can be edited (V1-OUT-12). It moves the status alone: `launched_version_id` and the three review columns stay where they are, which is what keeps the launch check satisfied across the write. Outcomes are `paused`, `not_launched`, `conflict`, `campaign_not_found`, `invalid_request` and `actor_forbidden`. Nothing stores a reason — a paused Campaign whose current version is ahead of its launched one is one being edited, so the state is already in the data.

`resume_campaign(actor_member_id, actor_auth_user_id, campaign_id, expected_lock_version, expected_version_id, review jsonb, correlation_id)` sends again from the version now current. It is the only command that may move the review pointer on a Campaign that is not a draft, and it moves `status`, `launched_version_id` and the three review columns in one `update` — the only ordering `campaigns_launch_requires_client_review_check` permits. `review` is null when the CPL is resuming exactly what was already live and `{"clientReviewed": true}` when they are attesting copy they changed; resuming onto a version nobody attested is refused as `client_review_required`. Outcomes are `resumed`, `client_review_required`, `not_paused`, `sequence_not_sendable`, `conflict`, `campaign_not_found`, `invalid_request` and `actor_forbidden`. Saving while paused needs no combined command: an ordinary `save_campaign_sequence` moves `current_version_id` alone, which the launch check says nothing about, so the screen's one button is the save followed by the resume.

`load_campaign_sequence_versions(actor_member_id, actor_auth_user_id, role_id, limit)` reads every version the Campaign has had, newest first, each as the same jsonb document `load_campaign_sequence` builds for the current one, with the Campaign's current, launched and client-reviewed pointers beside them. It is bounded — the caller asks for one more than it will show and reports the overflow — because `app.campaign_versions` is immutable and a Role edited for months would otherwise return every body it has ever stored. The steps travel with each version so one read serves both reading a version and restoring it, which is what lets the restore path take a version identifier from the browser and nothing else. There is no restore command: restoring is `save_campaign_sequence` with `origin = 'restored'` and `restored_from_version_id` set, so it appends and clears the client-review pointer like any other save rather than rewinding.

`request_campaign_copy_draft(actor_member_id, actor_auth_user_id, role_id, scope, base_version_id, base_step_position, requested_day_offsets jsonb, trigger_kind, complaints jsonb, note, wanted, role_brain_version_id, correlation_id)` writes the
draft row, its AI run, its job run and one `provena/campaign-copy.draft.requested.v1`
outbox row in a single transaction, and contacts no provider. A redraft is
refused without a reason: the complaint is a closed set of chips, free text, or
both, stored as a `copy_redraft` row on `app.feedback_events` against the exact
version — and, for a step-scoped redraft, the exact step — it is about. What the
CPL wants instead is stored beside it and is deliberately not a reason on its
own. `company_brain_pending` refuses a Company whose Brain is still being
researched, which is PRD E5's wait rather than a thin draft. None of the
complaint travels in the event, which carries identifiers only, because Inngest
persists step inputs and a complaint about copy quotes copy.

`request_campaign_copy_draft_for_role(actor_member_id, actor_auth_user_id, role_id, correlation_id)`
is the same request with the decisions an unattended caller cannot be asked for
already made: the sequence scope, the default three steps at day 0, 3 and 7, and
an idempotency key that is the approved Brain version itself, so a repeated
approval replays rather than asking twice. It returns `sequence_exists` for a
Role whose campaign already carries steps — copy that exists is rewritten
through the redraft path, which states a reason first. It is reachable only from
inside `approve_role_brain`, which runs as this function's own owner; no runtime
role receives it.

`approve_role_brain` gained one `perform` of that function after its audit, and
nothing else — the body is otherwise byte-for-byte A2's. The two commit together
or neither does, so there is no window in which a Role has an approved Brain and
nothing to say a draft was asked for. The outcome is deliberately discarded at
the seam, because approval reports whether the Brain was approved and nothing
else: a Company still being researched must not turn an approval into a refusal.
Nothing is caught, so a genuine failure inside the request propagates and rolls
the approval back rather than half-committing.

`claim_campaign_copy_draft`, `complete_campaign_copy_draft`,
`fail_campaign_copy_draft` and `dead_letter_campaign_copy_draft` are the
worker's half, fenced on the claim token and the lock version exactly as the
Role Brain lane's are. The claim reloads the complaint and every source rather
than trusting the event. Completion puts the drafted copy through
`save_campaign_sequence`, so there is one definition of legal copy and the agent
is not a privileged writer; output the schema rejects or the grounding validator
refuses persists no version.

`load_campaign_copy_draft_state(actor_member_id, actor_auth_user_id, role_id)`
is what the Sequence card reads, separately from `load_campaign_sequence` so the
stored copy and the drafting state fail independently. It and
`request_campaign_copy_draft` are the only two of the seven the web role may
execute; the four worker functions and the for-Role request are its own owner's.

`setup_role_sending(actor_member_id, actor_auth_user_id, role_id, domain_name, inboxes jsonb, idempotency_key, correlation_id)` performs the whole of a Role's sending setup in one transaction and replaced `private.order_sending_domain` on 2026-09-01. A domain with no mailbox cannot send and a mailbox needs a domain to exist on, so the two are ordered together rather than in two commands with a broken state between them. `inboxes` is an array of one to three `{localPart, firstName, lastName, title}` entries; every field must be nonblank and each name and the title at most 60 characters, because a mailbox with no person is exactly the state the model exists to prevent. Outcomes are `set_up`, `already_set_up`, `role_already_set_up`, `role_not_found`, `domain_already_ordered`, `inbox_required`, `too_many_inboxes`, `invalid_request`, and `actor_forbidden` — named rather than raised, so a caller can distinguish “this Role is already done” from “this domain is someone else’s” without decoding a constraint violation. It also attaches the Role to the Campaign that exists, or opens a draft one with a null `current_version_id` if none does (V1-OUT-7); since `20260904080000` it writes no `campaign_versions` row, because ordering a domain is not writing copy and the empty version 1 it used to create satisfied the `sequence_version` launch gate on every Role. It writes durable intent, one `provena/role-sending.setup.requested.v1` outbox row carrying the registry envelope (`schemaVersion`, `correlationId`, `causationId`, `outboxEventId` equal to the row's own id, `companyId`, `roleId`, `candidacyId`, and `recordId` naming the sending domain; the mailbox ids are loaded by domain, not carried), and one Audit row, and contacts no provider; re-running the same idempotency key returns the first result rather than ordering a second domain.

`check_sending_domain_availability(actor_member_id, actor_auth_user_id, domain_name)` answers whether Provena has already ordered a name, from Provena's own rows only. **Nothing calls it.** The Setup Sending dialog's availability check goes to the provider through the workflows app's internal route instead, because a name free in our records can still be registered to someone else. The function and its adapter are kept rather than deleted while whether to wire it is decided; it is not evidence that a Provena-side check runs.

`launch_campaign(...)` reads the Role's mailboxes through its domain and asks whether **any** of them can send, not whether one named mailbox can (V1-OUT-4, unchanged as a hard block; the operands and thresholds of V1-OUT-27 are unchanged too). A Role with one warm mailbox launches at one mailbox's worth of capacity rather than waiting for the other two, and a mailbox added later warms without blocking a running campaign. When nothing is sendable the refusal is computed against the mailbox closest to ready, so the CPL is told the operand they are actually waiting on. `effective_daily_cap` returned by the function is `sending_policy.inbox_daily_send_cap` times the sendable count. Its `sequence_version` gate reads `app.campaign_steps` rather than the `current_version_id` pointer: the current version must carry at least two steps, a nonblank body on each, and a nonblank subject on the first, so a version with no copy in it is refused (A5, `20260904080000`).

Revision `20260907051537_launch_requires_verified_email` restricts the
`published_members` launch operand to memberships in `email_eligible` status.
Its existing audit field `publishedMembers` records that eligible count. The
protected sending summary replaces the former scalar count with
`member_counts_json`, containing exactly `pending`, `eligible`, `linkedinOnly`,
`blocked`, `enrolled` and `completed`; the application validates
all six counts before deriving a total. The command retains its other gates,
authorization, lock/version handling and local write effects. No provider
request or new outbox intent is added.

Define privileged functions with an empty `search_path`, fully qualify every referenced object, revoke `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`, and grant it only to the runtime role that needs the command. Do not give application code permission to bypass them for protected columns.

## Candidate state machine

The base allowed transitions are deliberately narrow:

```text
∅ -> surfaced
surfaced -> cpl_approved | cpl_rejected
cpl_approved -> published
published -> in_sequence
in_sequence -> replied
replied -> submitted
submitted -> client_approved | client_passed
client_approved -> introduced
introduced -> scheduled
scheduled -> interviewing
interviewing -> offer
```

Operational facts do not add transitions:

- Skip leaves the Candidacy `surfaced` and records a Review Action.
- A bounce pauses/stops the Sequence Enrollment, invalidates the email, and may create an operator task; it does not create a `paused` Candidate state.
- Sequence completion without response leaves the Candidacy `in_sequence` and marks the Enrollment `completed_no_response`.
- Triage Decline/Not Interested leaves the Candidacy `replied`, resolves Triage, and may activate suppression. Both require a reason (V1-TRI-22/23) and record it as a Feedback Event, but as different kinds with different actors: `triage_decline` is the operator's judgment (`actor_kind = 'member'`), while `candidate_not_interested` is the candidate's own stated reason and is constrained to `actor_kind = 'person'`. Only Not Interested suppresses. Keeping the two apart is what stops V2's learning loop from averaging "too senior for this role" — a targeting error worth correcting — with "the comp is below my band", which is the market talking. `replies.close_outcome` records which of `submitted`, `declined`, or `not_interested` closed the thread, so the outcome is explicit rather than inferred later from whether a suppression row happens to exist.
- LinkedIn-only is Campaign Membership eligibility, not a Candidate state.
- Role `paused` and Candidate operational pause are unrelated.

Reopening a rejected/passed Candidate, resubmitting, or moving a stage backward is not in the PRD. Do not add generic reverse transitions “for flexibility.” Add a named override command, reason, and audit only if the product explicitly requires it.

Two PRD flows need decisions before the transition function is finalized:

- With client review disabled, decide whether the system writes a synthetic `client_approved` event with `decision_source = system_bypass` before `introduced`, or whether the PRD state machine gains an explicit bypass transition. Synthetic approvals must be excluded from client approval rate.
- For LinkedIn-only Candidates, confirm which HeyReach signal or CPL action proves `in_sequence` before a Reply can arrive. If only the Reply is observable, the ingestion transaction may need to record a causally prior inferred `in_sequence` event with explicit source metadata.

## Supabase Auth and authorization

### Authentication flow

The checked Auth and Member-administration slices implement the database hook,
canonical Member email rule, protected lookup and atomic binding, owner
bootstrap, active-Member listing, audited add/reactivation, serialized
final-Member-safe revocation, the PKCE callback, continuing web guards, and local
synthetic tests. Google-provider configuration and every hosted activation step
remain target behavior. The complete flow is:

1. Enable Google OAuth only. Disable password, magic-link, phone, anonymous, and self-serve email sign-up paths.
2. Configure a Supabase **Before User Created** hook in `private`. It accepts only the Google provider and a normalized, verified email already present as an active `app.members` row. The hook rejects any other attempted user creation before an `auth.users` row is made.
3. Make the hook `SECURITY DEFINER` with `SET search_path = ''` and a non-login owner. Grant `USAGE ON SCHEMA private` plus hook `EXECUTE` only to `supabase_auth_admin`, and revoke both from `PUBLIC`, `anon`, and `authenticated`. Because the definer function performs the qualified allowlist query, do not grant `supabase_auth_admin` direct `SELECT` on `app.members`.
4. The OAuth callback cryptographically validates the Supabase session with the server SDK's verified claims/user method (not an unverified cookie-derived session), confirms provider and Google-verified email, then loads `members` again. The hook is an admission filter, not the request authorization layer.
5. On first allowed login, atomically bind `members.auth_user_id` after confirming it is unused and the authenticated email still matches.
6. Every page, Server Action, Route Handler, and job-triggering human command calls the same server-side `requireMember()` guard. It checks both `auth_user_id` and current `status = active`; never trust avatar/profile metadata for authorization.
7. Removing a Member immediately changes `status` to revoked, invalidates application access on the next guarded request, and records an Audit Event. The checked web runtime has no Auth Admin credential and does not globally delete Supabase sessions; that would require a separately reviewed credential boundary.

Bootstrap the first Member through a one-time, audited deployment script rather than a public sign-up path. Settings must reject removal of the final active Member so the organization cannot lock itself out. Do not let an Auth trigger create or activate a Member automatically.

### RLS and grants

The recommended V1 boundary is server-only Prisma access:

- Keep `app` out of the exposed schema list.
- Revoke `USAGE` on `app` and `private`, and all table/function privileges there, from `PUBLIC`, `anon`, `authenticated`, and the Supabase `service_role` database role. Then grant runtime roles `USAGE` on `app` and only the narrow `private` function access they require; no runtime role receives broad `private` table access.
- Enable RLS explicitly in migrations on every business table even though no browser policies exist; this prevents accidental exposure from becoming public access.
- Create separate non-owner privilege-group roles: `provena_web` for authenticated operator commands and reads, and `provena_worker` for the narrowly authenticated Instantly ingress, asynchronous callback normalization and background work. Grant only required table operations and protected-function execution; neither role receives the other's broader capabilities.
- Create `provena_backup` as a `NOLOGIN`, read-only group with explicit `SELECT` and read-all RLS policies only for the `app` data included in independent logical backups. It receives no `private` or Vault access and is assumed only by the protected backup login.
- Keep an owner/migration credential (`provena_migrator` or the reviewed project-owner connection) in CI/release secrets only. Runtime roles get no DDL, role management, RLS bypass, or direct credential-secret access. Neither runtime role owns application tables.
- Set owner-specific default privileges so future tables/functions do not silently regain `PUBLIC`, `anon`, `authenticated`, or `service_role` access; each migration still grants its intended runtime surface explicitly.
- Add explicit RLS policies for `provena_web` and `provena_worker`; for this internal single-tenant V1 they may authorize all rows available to each role while protected writes remain function-only. RLS still supplies default-deny and privilege boundaries.
- Prisma connects as a database role and does **not** inherit the end user's Supabase JWT or `auth.uid()`. Therefore user-JWT RLS cannot authorize pooled Prisma queries: `requireMember()` and domain ownership checks are the primary human authorization layer, with grants/RLS as defense in depth.
- A Supabase browser publishable key and server secret key are API credentials, not Prisma database passwords. Never place a server secret key, runtime database credential, migration password, or provider secret in the browser.
- Machine routes authenticate with signatures or scoped secrets and call explicit domain commands; they are not anonymous exceptions to application authorization. Slack ingress remains in `apps/web`; Instantly ingress and its `accept_webhook_event` command use `provena_worker`, which also owns subsequent normalization and provider side effects. OAuth callbacks and Inngest jobs receive only the role and commands required for their boundary.

Migrations create `provena_web` and `provena_worker` as `NOLOGIN` roles and define their grants; no password appears in Git. Local setup creates one login per group. Hosted environments use blue/green login slots per group so release tooling can provision the inactive slot, deploy and verify its pooled URL, preserve the prior slot for rollback, then terminate and disable the prior slot without downtime. Restore runbooks must reprovision custom-role passwords before traffic resumes because a database backup is not the credential recovery mechanism.

If Provena later needs browser Data API reads, expose a deliberately narrow `api` schema or security-invoker views/RPCs and add membership-based RLS. Never expose `app` wholesale.

## Supabase Storage

Use private buckets with bucket-level MIME/size limits and RLS on `storage.objects`:

| Bucket                  | Contents                                                         | Suggested initial limit/retention                                        |
| ----------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `intake-transcripts`    | Granola transcript uploads                                       | Private `.txt`, `.md`, or `.vtt`; 900,000 bytes; engagement retention    |
| `imports`               | Candidate and optional DNC CSVs                                  | CSV/plain text; delete raw object after normalized rows and audit window |
| `integration-artifacts` | HeyReach exports, raw JD fetches, exceptional provider artifacts | Short retention; generated exports are reproducible                      |

- Upload through the authenticated server or a short-lived, path-constrained signed upload URL.
- Download with short-lived signed URLs only after `requireMember()` and resource ownership checks.
- Sanitize filenames, verify detected content type, cap decompressed size, reject active content, and scan uploads before parsing where supported.
- Store checksums and lifecycle metadata in `file_artifacts`; never place file bytes or large base64 payloads in PostgreSQL.
- Supabase database backups do not include Storage objects. Define a separate Storage recovery/export policy before live client data.
- A database transaction cannot atomically commit Storage bytes. The live transcript intake validates bytes before upload, writes an opaque object path, commits `file_artifacts` and transcript metadata atomically, and immediately attempts object cleanup when that commit fails. Later lifecycle work must still reconcile orphaned objects after interrupted cleanup.

## Realtime and cache freshness

V1 does not subscribe the browser directly to PostgreSQL changes on canonical `app` tables. Server Actions and Route Handlers return the committed result and trigger Next.js revalidation; views that must reflect provider work use bounded short polling while a job is active. This is sufficient for one CPL and avoids creating a second browser authorization path.

If live cross-session updates later become necessary, prefer private Supabase Realtime Broadcast channels. Broadcast only an entity type, opaque ID, and version/change token; the browser then refetches through an allowlisted server route. Keep public channels disabled. Do not adopt Postgres Changes for high-volume state/event/message tables without load and authorization testing.

## Prisma, connections, and migrations

### Migration authority

[ADR 0001](./adr/0001-supabase-sql-migrations.md) resolves the former migration-authority gate: ordered Supabase SQL migrations exclusively own DDL. Prisma remains the typed server query client, and a normalized temporary introspection diff verifies its checked-in `app` projection. Prisma migration and `db push` commands are forbidden. [Supabase Implementation](./SUPABASE_IMPLEMENTATION.md) defines the exact layout, commands, roles, schema revision, tests, and release contract.

### Repository boundary

The checked-in database foundation uses this boundary:

```text
packages/database/
├── package.json
├── prisma.config.ts
├── prisma/
│   └── schema.prisma
└── src/
    ├── client.ts
    ├── generated/
    ├── index.ts
    ├── schema-compatibility.ts
    └── transport-security.ts

supabase/
├── config.toml
├── migrations/
├── seeds/
└── tests/
```

`@provena/database` has a server-only public entry point and exposes an opaque
database lifecycle/compatibility API rather than the generated Prisma client or
browser data-access helpers. Its checked `app` projection mirrors every
queryable table and enum in the dormant V1 baseline; only the migration-owned
`app.schema_revisions` ledger is deliberately excluded. Projection does not
export repositories or authorize reads and writes. Feature repositories and
domain commands belong behind application ports rather than in Prisma model
extensions that provider handlers can bypass.

Configure Prisma's datasource/multi-schema support for `app`; represent `auth_user_id` as a scalar in Prisma and add its FK to `auth.users(id)` with reviewed migration SQL rather than asking Prisma to manage Supabase's `auth` schema. Generated Prisma client output is not committed.

### Connections

Use separate database users and secrets for runtime and schema administration:

| Consumer                         | Connection                                                                                                        | Boundary                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Vercel web                       | `DATABASE_URL` as the active blue/green web login (member of `provena_web`) through Supavisor transaction mode    | Authenticated human reads/commands and signed ingress only; deliberately small Prisma driver-adapter pool               |
| Vercel workflows                 | `WORKER_DATABASE_URL` as the active blue/green worker login (member of `provena_worker`) through transaction mode | Inngest handlers plus narrowly authenticated Instantly ingress; deployed separately from the operator application       |
| Optional persistent connector    | Scoped worker/connector role through a bounded direct or session-mode pool                                        | Only if a Railway process is required; give it only the tables/functions and provider connection it operates            |
| GitHub Actions migration release | `DIRECT_URL` as owner/migrator                                                                                    | Selected migration command, introspection, controlled `pg_dump`, and role provisioning; never available to app runtimes |
| GitHub Actions backup            | `BACKUP_DATABASE_URL` as `provena_backup_login` through a read-only direct/session route                          | Scheduled `app` data export only; no DDL, writes, Auth administration, or Vault access                                  |

If CI cannot reach Supabase's IPv6 direct endpoint, use a documented session-mode/CI network alternative rather than the transaction pool for migrations. A long-lived connector uses a bounded direct connection where IPv6 works, otherwise Supavisor session mode. It never receives `DIRECT_URL`.

The checked Prisma configuration is credential-free and contains only the schema
path; release scripts own `DIRECT_URL`. Runtime clients use the pinned Prisma 7,
`@prisma/adapter-pg`, and `pg` toolchain with deliberately small pools and
timeouts in driver options. Hosted provisioning verifies project-qualified
Supavisor transaction URLs and TLS; the URL contract accepts `sslmode` and, when
needed, one `pgbouncer=true` compatibility parameter. Never expose any database
URL to client-side Next.js code.

Transaction pooling does not support assumptions about session state, temporary tables across transactions, `LISTEN/NOTIFY`, or session advisory locks. The architecture therefore uses row locks, durable tables, Inngest, and outbox polling rather than session-affine behavior. Redis and ARQ are not part of V1; add another coordination layer only after a measured requirement cannot be met by these primitives.

### Migration rules

1. Every ordered Supabase SQL migration is committed and reviewed.
2. All DDL belongs in that SQL history; Prisma schema changes mirror queryable `app` relations only.
3. Never use any Prisma migrate or `db push` command. Production runs `supabase db push` exactly once from an environment-protected, concurrency-locked GitHub Actions release job using `DIRECT_URL`. Application build and startup commands never run migrations.
4. Do not use the Supabase Table Editor or SQL Editor for unrecorded schema changes. Emergency SQL must be captured immediately as a migration and reconciled for drift.
5. Run development migrations against local Supabase/Postgres with a disposable shadow/test database where the selected tool needs one, not the hosted production project.
6. CI starts the complete local Supabase stack, applies every migration, and runs the generic plus Auth hook, grant, binding, Member-administration, final-Member concurrency, and migration tests. As future features add reference data, Storage policies, and other narrowly authorized RLS policies, their owning tests join the same managed-stack lane; a plain PostgreSQL container is insufficient for that contract. CI also migrates a snapshot of the previous release once a released schema exists to snapshot.
7. Destructive changes use expand/backfill/contract releases. Add nullable columns or new tables first, backfill in resumable jobs, switch reads/writes, then remove only after verification.
8. Back up and rehearse restoration before the first production migration that stores real candidate PII.

ADR 0006 places the product table/enum skeleton after the generic schemas, roles, compatibility, and backup foundation. The Auth admission migration is the first feature-owned addition of protected functions and narrow grants; the Member-administration migration adds active listing and audited add/reactivate/revoke commands. Later feature migrations add their own protected functions, policies, reference data, and forward-only shape corrections in dependency-safe order.

Release order is database first, then compatible application compute: CI proves clean replay and, once a released schema fixture exists, previous-version upgrade; the migration job acquires the release lock, applies and verifies the expected revision; compatible Vercel deployments and any optional connector then receive traffic. Each runtime declares the schema range it supports. Readiness fails and background claims pause outside that range, but no runtime attempts to repair the schema itself. Feature-owned synthetic command and callback/outbox smoke tests join the release only after those paths exist.

Use expand/backfill/contract so the prior application can run during rollout. Application rollback leaves the compatible expanded schema in place; database repair uses a reviewed forward migration rather than editing or reversing production history.

### Environments and seed data

- Local, staging, and production use separate Supabase databases/projects and separate OAuth/provider credentials. V1 has no hosted pull-request database.
- Local development uses the complete Supabase CLI stack with checked-in configuration and replays the sole Supabase SQL migration history. Current tests exercise the generic foundation, the dormant product catalog's exact relations/enums, ownership, RLS, backup access and default-deny grants, plus the Auth hook, protected Member access/administration functions, narrow grants, bind races, revocation, and concurrent final-Member protection. Future features add their behavioral, RLS, and Storage-policy tests to the same managed stack when they activate those behaviors; they do not replace Supabase with plain PostgreSQL.
- Never copy production candidate PII into local or staging. Use deterministic synthetic Companies, Roles, People, messages, and provider fixtures.
- Seed only migration-owned reference data such as transition definitions and reason-code defaults. Product/client data is not seed data.
- Keep region alignment: the production database, Vercel compute that executes Inngest handlers, and any optional persistent connector should be as close as practical to the selected East US Supabase region. Inngest Cloud is the orchestration control plane, not the application compute location.

## Index and query plan

The dormant baseline creates the planned indexes listed above. Each owning feature must validate its end-to-end access paths with realistic synthetic volume before that query becomes live:

| Product query                | Primary access path                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Roles dashboard tabs         | `roles(status, updated_at)` plus grouped state/decision/message views                                                |
| Role Health                  | `candidate_state_events(role_id, to_state, occurred_at)`, `submissions(role_id, status, posted_at)`, target history  |
| Review Queue                 | `sourcing_run_results(sourcing_run_id, eligibility, review_disposition, provider_rank)` → latest evaluation          |
| Candidates by state          | `candidacies(role_id, current_pipeline_state, updated_at)`                                                           |
| Recent learning context      | `feedback_events(role_id, occurred_at DESC)`                                                                         |
| Ready pool                   | partial index on `candidacies(role_id, updated_at)` where state is `cpl_approved`                                    |
| Triage tabs                  | `replies(current_label, triage_status, last_activity_at DESC)`                                                       |
| Candidate history drawer     | `messages(candidacy_id, occurred_at DESC)` and `candidate_state_events(candidacy_id, occurred_at)`                   |
| Pending client decisions     | partial index `submissions(role_id, posted_at)` where status is `pending`                                            |
| 90-day Company contact check | partial index `messages(company_id, person_id, sent_at DESC)` for successfully sent outbound email/LinkedIn messages |
| Suppression exact match      | UQ/index `company_suppression_identifiers(company_id, kind, normalized_value)`                                       |
| Job dispatch                 | `outbox_events(status, available_at, created_at)` and `webhook_inbox(status, next_attempt_at)`                       |
| Provider reconciliation      | `provider_object_mappings(provider_connection_id, object_type, external_id)` and sync cursor UQ                      |

Start without precomputed dashboard counters. At pilot scale, indexed views/queries are simpler and correct. If profiling later requires projections, create refreshable `role_health_daily` or materialized views from immutable events; never make counters the only historical record.

Use `EXPLAIN (ANALYZE, BUFFERS)` against synthetic 100k+ Candidate/event/message datasets before finalizing dashboard queries. Enable and review `pg_stat_statements` in staging/production. Partitioning is unnecessary in V1; revisit event/message tables only after measured size and maintenance pressure justify it.

## Metrics derivation

No V1 analytics tables are needed, but day-one facts must support stable definitions.

| Metric                             | Authoritative facts                                                                           | Recommended initial derivation                                                                                                                                                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Client approval rate               | successfully posted `submissions`, client `submission_decisions`                              | PRD north star: client Approves / all successfully posted required-review Submissions in the defined cohort. Pending cards remain in the denominator; exclude post failures and bypasses. Also report Approves / decided as “client decision quality.” |
| CPL approval rate                  | `review_actions`, `candidacies`, `sourcing_run_results`                                       | PRD north star: first CPL Approves / all eligible surfaced Candidacies in the defined cohort. Also report Approves / (Approves + Rejects) as “reviewed quality” so pending/Skip backlog is visible rather than silently removed.                       |
| Weekly approvals vs target         | client `submission_decisions`, `candidate_state_events`, `role_target_events`, Role time zone | Count client Approves in the defined local week and join the target effective at that decision time.                                                                                                                                                   |
| Reply rate                         | outbound `messages.sent_at`, first matched inbound `replies`, channel                         | Retain both unique-Candidate reply rate and replies per sent/delivered message; choose the contractual channel and denominator before launch.                                                                                                          |
| Time to first submitted candidate  | `roles.intake_occurred_at`, first `submissions.posted_at`                                     | Business duration from confirmed intake-call time to first successful Slack card post.                                                                                                                                                                 |
| CPL minutes per approved candidate | `operator_activity_intervals`, client approval decisions                                      | Sum attributed active seconds / client-approved Candidacies in the same cohort. Define attribution and idle threshold first.                                                                                                                           |
| Crust verified-personal hit rate   | publication membership, `enrichment_attempts`                                                 | Crust `verified_personal` outcomes / eligible published Candidates in the locked first-~100 cohort; report errors separately.                                                                                                                          |
| Contacted / in-sequence dashboard  | outbound `messages.sent_at`; active Sequence Enrollments                                      | Distinct Candidacies with a successful first contact; distinct active enrollments.                                                                                                                                                                     |
| Pending decision age               | `submissions.status`, `posted_at`, Role business calendar                                     | Business days since successful card post for pending required-review submissions.                                                                                                                                                                      |

Metric queries use business `occurred_at`/explicit milestone timestamps, while ingestion-latency and audit queries use `recorded_at`; ledger order uses Candidate event sequence. Late provider events are allowed to restate a historical metric but cannot erase their late-arrival audit trail.

Before the pilot, record metric definitions and a version identifier in code or a small `metric_policy_versions` table if definitions are expected to change during the experiment. Never silently change a denominator after publishing a benchmark.

## Retention, privacy, and recovery

Provena stores candidate PII, client feedback, private intake material, and outreach content. US-only V1 scope does not remove the need for a written data-retention and deletion policy.

### Proposed retention classes pending legal approval

| Data                                               | Initial proposal                                                                                                        |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Canonical Person/Candidacy and normalized messages | Active engagement plus a defined post-engagement period; then erase/anonymize unless a documented business need remains |
| Candidate state/decision/feedback events           | Retain for business metrics, but anonymize Person linkage when a lawful deletion applies                                |
| Company suppression identifiers                    | Retain while necessary to honor opt-out/DNC; restrict access and consider HMAC matching plus encrypted display values   |
| Raw webhooks and provider payloads                 | 30 days on success, up to 90 days for unresolved failures; normalized records live longer                               |
| Outbound reconciliation evidence copy              | Private address/subject/body columns redact after 90 days; exact identity, disposition, references, and digest remain   |
| Raw JD fetch artifacts and generated exports       | Days, not indefinite; reproducible from normalized data                                                                 |
| Intake transcripts and Brain evidence              | Engagement duration plus an agreed review window                                                                        |
| AI input/output payloads                           | Same or shorter than their source records; never rely on provider retention as the only copy                            |
| Audit/security events                              | At least one year initially, subject to security/legal policy                                                           |
| Idempotency/OAuth state                            | Hours or days according to replay window; purge expired rows                                                            |

Deletion is a controlled workflow, not cascading SQL from the UI. It must identify provider copies, Storage objects, messages, profile snapshots, AI payloads, and backups; preserve required suppression safely; and write a non-PII erasure Audit Event. Exact legal bases and retention periods require counsel before production outreach.

### Backups and disaster recovery

- Move production off the free tier before storing live operational data if daily backup guarantees and recovery support are required.
- Enable a Supabase plan/backups appropriate to the accepted RPO/RTO; evaluate PITR before the system becomes client-critical.
- Take periodic logical exports for portability and encrypt them outside the primary project.
- Rehearse restore into a separate project. Auth configuration, API keys, Edge Functions, and Storage objects may require separate restoration even when the database is restored.
- Reprovision and rotate custom runtime-role passwords after a restore before application traffic resumes.
- Document the Vault/root-key procedure if Supabase Vault stores provider credentials.
- Define an independent backup/export path for Supabase Storage because database backups do not contain object bytes.

## Security and operational controls

- Use the dedicated `provena_web` and `provena_worker` runtime roles with least privilege; keep migration credentials only in CI/release secrets.
- Rotate the database password shown during project creation after accidental exposure and store all connection strings in managed secrets, never `.env` files committed to Git.
- Store dynamic provider tokens encrypted behind `credential_secret_ref`; redact Authorization headers, cookies, personal emails, message bodies, transcripts, and raw payloads from logs/traces.
- Use Supabase's platform encryption at rest plus least privilege for candidate contacts and messages. If the approved threat model requires application-level field encryption, implement ciphertext plus blind-HMAC matching consistently across contact and suppression identifiers; partial encryption would create false protection. Dynamic OAuth/API credentials are encrypted regardless.
- Enforce SSL for database connections and TLS for providers; enable Supabase SSL enforcement in production, verify certificates and hostnames, and verify provider signatures before writing trusted business events. Never disable certificate verification to make an environment connect.
- Apply Supabase network restrictions once stable CI and runtime egress paths are known; do not accidentally block migrations, recovery access, or background workers.
- Apply statement timeouts, bounded Prisma pools, query timeouts, provider rate limits, and separate interactive, bulk, integration, and recovery concurrency lanes keyed by Role, Company, or provider as appropriate.
- Sanitize JD HTML, email HTML, Slack text, and uploaded filenames. Harden JD fetches against SSRF, redirects, private networks, oversized responses, and unsupported MIME types.
- Rate-limit login callbacks, OAuth starts, CSV imports, bulk actions, and provider callbacks independently.
- Alert on dead-letter or aging outbox/inbox rows, stale `job_runs` heartbeats and sync cursors, webhook signature failures, state-projection drift, pending Slack posts, warmup regressions, bounce spikes, and contact-safety-check failures.
- Run scheduled reconciliation for Instantly messages/replies/bounces, HeyReach replies, Slack card/thread state, provider mappings, and Storage orphan objects.
- Add consistency queries that compare `candidacies.current_pipeline_state` with the latest state event, Submission status with its decision, campaign membership with state, and suppression projection with its latest event.
- Review Supabase Security Advisor and Performance Advisor after every schema release, and monitor `pg_stat_statements` for slow or unexpectedly broad queries.
- Treat database dashboards and direct SQL access as privileged production access and audit exports containing PII.

## Supabase project checklist

Before the first hosted product-schema release and before live PII:

- Production organization/project ownership is company-controlled, with MFA and at least two recovery-capable owners.
- Region is East US/North Virginia as selected, and the Vercel web/job compute plus any optional persistent connector are region-aligned.
- “Automatically expose new tables” is disabled.
- Automatic RLS may remain enabled, but every migration still contains explicit RLS/grant SQL and tests it.
- `app` is not in exposed Data API schemas; decide whether to disable the Data API globally after confirming no database REST/GraphQL use.
- Google is the only enabled Auth provider; redirect URLs are exact for local, staging, and production environments; the Before User Created allowlist hook is deployed and tested.
- Storage buckets are private and have explicit MIME/size policies before uploads are accepted.
- `DATABASE_URL`, `WORKER_DATABASE_URL`, `DIRECT_URL`, the Supabase project URL, browser publishable key, and provider secrets are kept in managed per-environment secrets according to the service matrix above. V1 does not require a Supabase server/service key in either application. The migration password exists only in controlled developer/CI environments, never in Vercel browser or application variables.
- Network compatibility for the direct IPv6 migration endpoint is tested from CI; do not discover this during the first production deploy.
- Backup/PITR tier, retention, RPO/RTO, and restore ownership are decided before live PII.
- Database, Auth, Storage, and provider spend/usage alerts are configured.
- SSL enforcement, Security Advisor, Performance Advisor, and feasible network restrictions are reviewed before launch.

After every migration:

- Apply from zero in CI and, once a released schema snapshot exists, to that previous-version fixture.
- Run the generic migration and grant contracts plus the constraint, RLS, state-transition, suppression, idempotency, and metric fixtures owned by objects the migration changes.
- Verify Prisma generated types and migration drift.
- Run representative query plans when the owning feature defines them.
- Smoke-test the expected schema revision; the feature owning callback, inbox/outbox, and Inngest handling adds that end-to-end path when it exists.
- Confirm rollback means a forward corrective migration or application rollback—not editing production history.

## Deliberately deferred extension boundaries

The V1 schema already provides stable attachment points without creating speculative V2 tables:

- **ATS integrations:** Provider Connections/Mappings attach external candidate and stage IDs; ATS exclusion imports feed Company suppression. Add dedicated sync configuration only when Lever/Ashby scope is known.
- **Calendar detection:** Provider Connections/Mappings and Candidate state commands can accept booking evidence. Add calendar accounts/events when Nylas or direct provider behavior is selected.
- **Automated scheduling:** Role scheduling URL and post-approval Tasks/Drafts already exist; automation later emits the same Messages and state events.
- **Native email infrastructure:** Sending Domain/Inbox and Campaign records are provider-neutral; replace Instantly adapter/mappings without moving canonical campaign data.
- **LinkedIn campaign creation:** Campaign Membership, Sequence Enrollment, Messages, and provider mappings already support a writable HeyReach adapter.
- **Analytics:** Immutable state, review, decision, message, target, enrichment, feedback, and activity facts support views/materializations without changing transactional tables.
- **Multi-CPL:** Roles and Tasks already reference Members. A richer permission model can add teams/assignments without changing authorship history.
- **Client logins:** Not modeled. If introduced, create a separate client identity/Company-membership authorization boundary rather than converting `external_actors` into authenticated Members.

## Product/provider decisions before the affected feature launches

The database can retain the facts for each option, but these semantics cannot be delegated to Prisma or a provider:

1. **Slack compatibility gate:** [ADR 0004](./adr/0004-slack-connect-topology.md) selects one Provena-workspace app in Slack Connect over HTTPS. Validate external-user buttons, modals, thread events, token behavior, and onboarding before pilot launch; retain the topology-aware schema and stop launch if the gate fails.
2. **Client-review bypass:** Define the exact Candidate transition and whether a bypass creates a Submission/card. Never count a synthetic/bypassed approval in client approval rate.
3. **LinkedIn `in_sequence`:** Identify the HeyReach signal or manual action that proves enrollment before an inbound Reply; define how unmatched or first-observed replies backfill causality.
4. **HeyReach suppression:** Confirm a reliable stop/remove endpoint. Read-only polling cannot enforce immediate provider-side suppression, so document a manual emergency stop if the endpoint is unavailable.
5. **DNC scope conflict:** V1-INT-15 requires optional DNC CSV, while V1-OUT-25 says no CSV machinery is needed. The schema supports both; product scope must choose which UI ships.
6. **Ninety-day “contacted” definition:** Successful first send is recommended; decide whether publishing, provider enrollment, failed attempts, or LinkedIn export count.
7. **Person dedupe/merge:** Set normalization and confidence rules for LinkedIn URLs, provider IDs, and duplicate emails. Automatic fuzzy name/company merges are unsafe.
8. **Crust enrichment cohort:** Lock eligibility, error treatment, personal-vs-work classification, verifier, and exact first-~100 cohort before evaluating the 70% Clay threshold.
9. **Instantly contract:** Confirm DFY domain ordering, inbox/warmup state, daily cap behavior, stop-on-reply, event IDs, bounce/unsubscribe events, and thread-send support on the selected plan. **Per-lead personalized copy is no longer among the requirements** — one body per step serves every member (V1-OUT-29), so what has to be confirmed is that a campaign can carry fixed step copy with `{first_name}` merged per lead, not that per-lead bodies can be pushed.
10. **Reply rate:** Choose unique Candidates replying versus replies/messages, whether LinkedIn and email combine, and whether OOO/auto-replies count.
11. **Approval-rate cohorts:** The PRD's literal north stars use all submitted/surfaced records, while the Jooba-style provisional bars may reflect decided/reviewed-only quality. Lock cohort maturity, observation time, first-decision rules, resurfaced/Skip treatment, and which diagnostic is compared with each bar before publishing a benchmark.
12. **Business time:** Confirm local week start, Role/Company time zone ownership, holiday calendar, and whether the <5-business-day target pauses for missing client inputs.
13. **CPL minutes:** Define idle cutoff, cross-tab/session attribution, work shared across Candidates, privacy expectations, and denominator (CPL-approved or client-approved; the PRD wording implies client-approved but should be explicit).
14. **Bounce semantics:** “Pauses the candidate” must mean a Sequence Enrollment operational pause because the exact Candidate enum has no pause state. Confirm retry/new-email behavior.
15. **Rejection/pass reopening:** Confirm whether a Candidate can ever re-enter after CPL rejection or client pass. V1 should remain terminal unless an audited override is required.
16. **Campaign launch semantics:** The PRD describes both explicit publication and a Launch button. Define whether Campaign launch is a one-time campaign status, a batch action, or simply provider activation.
17. **Company Brain research provider:** Select the bounded web-research provider, evidence format, raw-source retention, and timeout/error behavior.
18. **Credential-store production gate:** [ADR 0003](./adr/0003-provider-credential-storage.md) selects Supabase Vault for dynamic credentials. Because Vault is Public Alpha, prove root-key/restore behavior in staging; if it fails, supersede the ADR and use AWS Secrets Manager behind the same opaque reference.
19. **Retention/legal policy:** Approve exact PII, message, transcript, suppression, AI, audit, and backup retention before real outreach.
20. **Supabase plan gate:** Production must leave Free and enable backup/PITR meeting the 15-minute database RPO and four-hour RTO before live PII; assign named restore owners and record drills.
21. **Migration authority (resolved):** [ADR 0001](./adr/0001-supabase-sql-migrations.md) selects Supabase SQL exclusively. Clean replay and drift checks remain mandatory verification, not an open choice.
22. **Field-encryption boundary:** Approve whether contact/message content needs application-level encryption beyond platform encryption at rest. If yes, define KMS ownership, rotation, blind-HMAC matching, search limitations, and deletion behavior before those columns hold live PII.
23. **Paused Roles (resolved for V1):** The Active dashboard tab includes both `active` and `paused` Roles. Paused rows retain a visible Paused status; Draft and Archived continue to map to their exact lifecycle values.

### Disposable local Outreach acceptance ledger

Revision `20260909190000` adds an exported, operator-only ledger for a future
three-subject live-local Publish → Contact Enrichment → Sending acceptance. It
binds a SHA-256 local database identity, actor, Company, Role, Campaign, exactly
three candidacy/person/keyed recipient-digest tuples, a short-lived phase and the
permit vocabulary and absolute ceilings. `sending_setup` is exactly one
Instantly order and a private-plan digest, whether its exact subjects remain in
Ready Pool or have already been Published. `contact_enrichment` is a separate
inbox-independent phase for the exact three Published, pending-enrichment
members: it carries only one to three CE calls and at most two whole credits per
subject. `outreach_execution` excludes order and enrichment authority and
additionally snapshots, under one Campaign row lock, the exact current
client-reviewed, sendable Campaign version and a healthy, warmed,
provider-mapped Role inbox. The caller supplies that signed version and it must
equal the locked current/client-reviewed/(when live) launched version. Any
campaign-mutation capability also carries an exact closed JSON object for
`create`, `update`, `configureDay`, `activate`, and `pause`; each operation is
bounded to zero or one and the aggregate mutation ceiling equals their sum, so
repeating any provider-control operation requires a fresh permit. Draft, ready,
launched, and paused Campaigns are
accepted only under their proper current/reviewed/launched version invariants,
and both the global Instantly connection health check and selected inbox health
sync must be no more than thirty minutes old (or one minute in the future to
tolerate clock skew). This is snapshot admission only: the later provider-effect
boundary must still recheck health immediately before an effect. Every subject
must have an email-capable membership rather than a LinkedIn-only outcome, so a
paused Campaign may receive a fresh resume permit. Provisioning,
enrichment, and execution therefore require separately issued permits rather
than one authority surviving warm-up. Reissue always means a fresh run ID,
timestamps, signature, and counters; it never extends a prior run. A pause must
block new reservations while permitting only settlement or reconciliation of
already-reserved effects when the execution door is implemented.

Revision `20260910120000` activates the ledger for operator-driven local
acceptance without granting any product or runtime identity access. Its
reserve-before-effect, claim-token, exact replay/conflict, settlement,
monotonic halt and append-only reconciliation transitions are live database
operations only; they contain no provider adapter. Reservations enforce the
permit's lifetime counters, per-operation Campaign ceilings, distinct-recipient
ceiling, one CE and one release per subject, and one release-linked send
liability of at most three messages per subject. The call edge remains closed
for every operation because the permit does not pin each capability's canonical
feature-owned work item, generation, attempt, provider-effect fence, and shared
call gate. Domain order cannot distinguish first dispatch from an uncertain
order; Campaign mutation lacks the ordered provider-control fence; leads-add can
trigger sends while release reserves no physical-send capacity; and a local CE
call could race the canonical enrichment worker. Physical-send liability is a
budget for later asynchronous admission rather than an immediate provider
effect. A later schema/application slice must add exact feature-owned binding
and post-lock production rechecks before selectively opening any operation.
Non-CE settlements must report exact zero credits. Reserved CE liability stays
a conservative whole-credit ceiling, while exact actual provider credit is a
bounded decimal or explicit unknown. Dispatched failed and ambiguous effects
retain nonzero or unknown credit evidence; unknown has its own dispute class,
and unknown or actual overage atomically halts the run. Terminal replay compares
the exact decimal/null evidence. Operator halt is monotonic, and reconciliation
records observations without reopening a halted run. A future CE call-edge
binding must find exactly one matching acceptance run, never choose an arbitrary
row with `LIMIT 1`, or introduce a unique binding relation.
Recipient email is never stored, only a keyed `hmac-sha256:` digest. All five
tables are exported so operator-created authority and liability evidence survive
restore; normal hosted databases contain no row unless an operator explicitly
configures this provider-inert boundary.

## Official implementation references

- [Supabase: Connect to PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Supabase: Connection management](https://supabase.com/docs/guides/database/connection-management)
- [Supabase: Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase: Securing the Data API](https://supabase.com/docs/guides/api/securing-your-api)
- [Supabase: User data and `auth.users` references](https://supabase.com/docs/guides/auth/managing-user-data)
- [Supabase: Before User Created Auth hook](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook)
- [Supabase: Private Storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Supabase: Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- [Supabase: Realtime database changes](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes)
- [Supabase: Database backups and PITR](https://supabase.com/docs/guides/platform/backups)
- [Supabase: Managing environments](https://supabase.com/docs/guides/deployment/managing-environments)
- [Supabase: Production checklist](https://supabase.com/docs/guides/deployment/going-into-prod)
- [Supabase: Vault](https://supabase.com/docs/guides/database/vault)
- [Supabase: Prisma integration](https://supabase.com/docs/guides/database/prisma)
- [Prisma: Database connections](https://docs.prisma.io/docs/orm/prisma-client/setup-and-configuration/databases-connections)
- [Prisma: Multi-schema databases](https://docs.prisma.io/docs/orm/prisma-schema/data-model/multi-schema)
- [Prisma: Unsupported database features and custom migrations](https://docs.prisma.io/docs/orm/prisma-migrate/workflows/unsupported-database-features)

### Employer facts and company events (A5-19)

Revision `20260911140000` adds three default-deny, backup-exported tables.
`app.employer_facts` holds the latest company-level Crust facts, one row per
`(provider, provider_company_id)`: name, total headcount, 1/3/6/12-month
headcount growth in basis points, last funding round type and date,
acquisition status, and from Company Enrich at most twenty funding rounds, job
openings with quarter and year openings growth, and at most ten news headlines.
A null column is unobserved, never a zero; a later non-null observation
replaces and a null preserves. Revision `20260911161000` replaced the
six-month openings column, which the provider never reports, with
`job_openings_growth_3m_bp` and `job_openings_growth_12m_bp`, after a live
canary verified the Company Enrich shape.
`search_observed_at` and `enrich_observed_at` drive the 30-day cache. Employee
reviews, news bodies and people are not representable. The table is not
`app.company_profile_facts`, which is keyed to client Companies.

`app.employer_fact_requests` records, per Run generation and tier (`search` or
`enrich`), each ranked employer's state: `pending`, `skipped_cached`,
`calling`, `loaded`, `not_found`, `failed`, `unknown` or `skipped_budget`.
Paid calls reuse `app.sourcing_provider_attempts` with endpoint `company` and
work kind `employer_facts` (attempt numbers 1–64 per Run generation), the
`company` row of `app.sourcing_endpoint_call_gates` and `app.crust_token_rate_gate`.
`app.sourcing_run_jobs.employer_facts_maximum_milli_credits` pins the Run
ceiling (36,000). Worker-only `private.register_employer_fact_requests`,
`private.admit_employer_fact_call` and `private.settle_employer_fact_call`
own the lifecycle. Admission reads `config_json.employerFactsAdmissionV1` on
the global Crust connection through `private.employer_facts_admission_proof`,
per tier: the shared `private.record_crust_capability_probe` settlement may
carry an optional `employerFactsAdmissionProof`, validated against its account
observation, and every writer that clears the other admission proofs clears it
too. The person Search proof never admits a company call.
`private.list_sourcing_run_employers` derives ranked
employers from eligible results (current employers, or the most recently ended
past employer for a Person between jobs). The web-only
`private.load_sourcing_run_employer_facts_summary` reads the latest Crust
Run's counts. Revision `20260913120000` (PRO-205) adds worker-only
`private.recover_sourcing_employer_facts(maximum_runs 1–3, correlation)`: for
idle Runs with pending or calling requests of their current generation it takes
the admission lock order, turns expired `calling` attempts into terminal
`unknown`, fails pending requests with no progress for thirty minutes as
`failed`/`employer_facts_stalled` and returns each Run's pending count. It never
reserves or dispatches. The same revision makes
`private.load_candidate_signal_inputs` refuse as `employer_facts_pending` while
a requested employer fact of that Run generation is pending or calling, so a
signal evaluation is written once, after the facts settle.

`app.company_events` stores attributed, company-level events (`layoff`,
`shutdown`, `acquisition`, `hiring_freeze`, `rto`) from `layoffs_fyi`, `warn` or
`member_csv`, with a normalized company name, optional domain and provider
company ID, event date, affected count or basis points, location, HTTPS source
link and stored attribution (`Layoffs.fyi`, `https://layoffs.fyi/`). The
unique `source_record_hash` is the replay identity of the normalized record.
`private.import_company_events` (active Member, audited) and worker-only
`private.ingest_company_events` (layoffs.fyi only, system audit) share one
validated insert; `private.load_company_events` reads the latest fifty or
fewer. Receptivity signals (A5-18) read these tables; this revision computes no
signal.

### Receptivity signals (A5-18)

Revision `20260911172000` adds two default-deny tables.
`app.candidate_signal_policies` is migration-recreated for backup, like the
other seeded policy tables, and holds immutable, checksummed signal policies:
the content (`baselineScore`, `scoreMinimum`/`scoreMaximum`, eighteen integer
`weights`, integer `thresholds` and the `quadrant` floor) is validated by a
closed check, `policy_checksum` must equal the SHA-256 of its canonical JSON
(the same value as `candidateSignalPolicyV1.checksum` in `packages/domain`), a
partial unique index admits one active row, and a trigger allows only one-way
activation and retirement. `candidate-signals-2026-09-11-v1` was seeded active;
revision `20260912173200` retires it and activates
`candidate-signals-2026-09-12-v2` (checksum
`candidateSignalPolicyV2.checksum`), which sets the
`profile_updated_within_30d` weight to 0 because Search `metadata.updated_at`
is the provider's refresh time rather than the person's activity. Stored
evaluations keep the policy they pinned.

`app.candidate_signal_evaluations` stores one immutable evaluation per
`(sourcing_run_result_id, signal_policy_id)`: the Run, Person and snapshot it
describes, the policy checksum, the Run's as-of date, `signals_json`
(`schemaVersion`, eighteen closed `met`/`not_met`/`unknown` flags and two
tenure month spans), `receptivity_score` (0–100), `signal_coverage_bp` (checked
against the flags) and `inputs_json` (whether employer facts, company events
and retrieval flags were loaded, incomplete, unavailable or not requested). It
holds no person data. Worker-only `private.load_candidate_signal_inputs(run,
generation, after_result, maximum_rows ≤ 50, include_employer_facts,
correlation)` returns eligible, currently unsuppressed results without an
evaluation under the active policy, each with a professional employment
projection (no names, identifiers, photos, URLs, descriptions or education), the
persisted employer facts for its provider companies, attributed layoff events
matched by provider company or normalized name within 400 days, and the settled
`app.sourcing_signal_probes` flags. Worker-only
`private.settle_candidate_signal_evaluations(jsonb)` refuses a chunk whose shape,
coverage, score (recomputed from the exact active policy) or result ownership
disagrees, skips a Person suppressed since the read, and inserts idempotently.

`private.load_sourcing_run_results_page(member, auth_user, role, run, page,
sort)` replaces the five-argument read. `sort` is `fit` (the A5-10 order),
`receptivity` or `quadrant`; each candidate row adds `signals` (the latest
policy's evaluation or null) and `quadrant`, evaluations add
`needsEnrichedEvidence`, and the page adds a whole-Run `summary` (selected
receipt `provider_total_count`, candidate/evaluated/signal counts, lower-median
evidence and signal coverage, needs-enriched count and quadrant counts).

### A5-18 signal probe

Revision `20260911171000` adds `app.sourcing_signal_probes`, one row per Crust
Run generation, flag (`open_to_work` or `recently_changed_jobs`) and chunk
ordinal (0–4). Each row freezes an ascending, unique list of 1–100 provider
person identities and records `pending`, `calling`, `loaded`, `failed`,
`unknown` or `skipped_budget`; a `loaded` row keeps the ascending subset of
identities the flag matched, and no other state keeps one. A consumer reads a
result's flag as unknown unless a `loaded` row of the Run's current generation
contains its identity. The table is default-deny and backup-exported.

Paid probes reuse `app.sourcing_provider_attempts` with work kind
`signal_probe`, the `search` endpoint, attempt numbers 1–64 and `work_id` set to
the Run; `sourcing_run_id` stays null so Run Search accounting, replacement and
reconciliation never see a probe. The owner check pins cardinality 1–100 and 30
milli-credits per identity. `app.sourcing_run_jobs.signal_probe_maximum_milli_credits`
pins the Run ceiling (30,000). Worker-only
`private.register_sourcing_signal_probes`,
`private.admit_sourcing_signal_probe_call` and
`private.settle_sourcing_signal_probe_call` own the lifecycle: registration is
replay-safe and reads eligible, currently unsuppressed results; admission
shares the `search` permit, token gate, account proof and billing stops with
Search; settlement validates the closed result, keeps only requested identities
and releases the permit.

### Sourcing preparation cost policy (A5-14)

Revision `20260909170000` preserves the runtime floor `20260907221500` and the
existing protected preparation signature. It projects a per-candidate scoring
reservation only when the stored cost policy and its exact schema/provider/model
prompt are both active. The application multiplies it by the requested batch
size using safe integer arithmetic; the dialog displays the same USD reservation.
Missing/retired prompts remain unavailable. No prompt or provider is activated by
this migration. The worker still rechecks the pinned policy before admission.

The revision also corrects `private.sourcing_snapshot_field_rows`: a JSON `null`
truncation marker becomes SQL NULL, while an actual truncation object is retained.
This keeps the database scoring-manifest backstop consistent with the typed
snapshot and domain input builder; no provenance check is relaxed.

The A5-14 deferred import link check reads the final stored import and reciprocal
Run under a security-definer function. This permits the protected command's
atomic insert-then-link sequence while continuing to refuse a missing or wrong
link at commit. It does not trust the insert trigger's earlier `NEW` snapshot.
The scoring manifest accepts long text only as the exact first 2,000 Unicode
code points produced by the domain; no arbitrary truncated prefix is accepted.
