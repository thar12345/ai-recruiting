begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- This baseline is deliberately dormant: it fixes the shared physical contract
-- while leaving every web/worker table privilege and feature command ungranted.

create type app.member_status as enum ('active', 'revoked');
create type app.company_status as enum ('active', 'archived');
create type app.role_status as enum ('draft', 'active', 'paused', 'archived');
create type app.candidate_pipeline_state as enum (
  'surfaced',
  'cpl_approved',
  'cpl_rejected',
  'published',
  'in_sequence',
  'replied',
  'submitted',
  'client_approved',
  'client_passed',
  'introduced',
  'scheduled',
  'interviewing',
  'offer'
);
create type app.review_action as enum ('approve', 'reject', 'skip');
create type app.feedback_kind as enum (
  'cpl_rejection',
  'client_pass',
  'strategy_edit',
  'reply_label_correction',
  'manual_note'
);
create type app.brain_version_source as enum ('ai', 'human_edit', 'import');
create type app.strategy_version_source as enum (
  'brain_generated',
  'prompt_generated',
  'feedback_adjusted',
  'human_edit',
  'expansion'
);
create type app.run_source as enum (
  'crust_search',
  'candidate_csv',
  'linkedin_url_import'
);
create type app.run_status as enum (
  'queued',
  'running',
  'evaluating',
  'partially_completed',
  'completed',
  'failed',
  'cancelled'
);
create type app.reply_label as enum (
  'interested',
  'not_interested',
  'auto_reply',
  'other'
);
create type app.message_channel as enum ('email', 'linkedin', 'slack');
create type app.message_direction as enum ('inbound', 'outbound', 'internal');
create type app.submission_status as enum (
  'draft',
  'posting',
  'pending',
  'approved',
  'passed',
  'bypassed',
  'post_failed'
);
create type app.domain_status as enum (
  'requested',
  'provisioning',
  'warming',
  'ready',
  'failed',
  'retired'
);
create type app.inbox_warmup_status as enum (
  'not_started',
  'warming',
  'ready',
  'paused',
  'failed',
  'retired'
);
create type app.campaign_status as enum (
  'draft',
  'ready',
  'launched',
  'paused',
  'archived'
);
create type app.campaign_member_status as enum (
  'pending_enrichment',
  'email_eligible',
  'linkedin_only',
  'blocked',
  'enrolled',
  'completed'
);
create type app.sequence_status as enum (
  'pending',
  'active',
  'stopping',
  'paused',
  'completed_no_response',
  'replied',
  'bounced',
  'suppressed',
  'stopped',
  'failed'
);
create type app.contact_verification as enum (
  'unverified',
  'verified',
  'invalid',
  'risky'
);
create type app.connection_status as enum (
  'pending',
  'connected',
  'degraded',
  'disconnected',
  'revoked'
);
create type app.work_status as enum (
  'pending',
  'processing',
  'succeeded',
  'failed',
  'dead_lettered',
  'cancelled'
);
create type app.actor_kind as enum (
  'member',
  'person',
  'external_user',
  'system',
  'provider'
);

revoke all privileges on type
  app.member_status,
  app.company_status,
  app.role_status,
  app.candidate_pipeline_state,
  app.review_action,
  app.feedback_kind,
  app.brain_version_source,
  app.strategy_version_source,
  app.run_source,
  app.run_status,
  app.reply_label,
  app.message_channel,
  app.message_direction,
  app.submission_status,
  app.domain_status,
  app.inbox_warmup_status,
  app.campaign_status,
  app.campaign_member_status,
  app.sequence_status,
  app.contact_verification,
  app.connection_status,
  app.work_status,
  app.actor_kind
from public, anon, authenticated, service_role, authenticator;

grant usage on type
  app.member_status,
  app.company_status,
  app.role_status,
  app.candidate_pipeline_state,
  app.review_action,
  app.feedback_kind,
  app.brain_version_source,
  app.strategy_version_source,
  app.run_source,
  app.run_status,
  app.reply_label,
  app.message_channel,
  app.message_direction,
  app.submission_status,
  app.domain_status,
  app.inbox_warmup_status,
  app.campaign_status,
  app.campaign_member_status,
  app.sequence_status,
  app.contact_verification,
  app.connection_status,
  app.work_status,
  app.actor_kind
to provena_web, provena_worker, provena_backup;

grant usage, create on schema app to postgres;
grant usage on type app.member_status to postgres;
reset role;

create table app.members (
  id uuid not null default pg_catalog.gen_random_uuid(),
  auth_user_id uuid,
  email extensions.citext not null,
  display_name text,
  avatar_url text,
  status app.member_status not null default 'active',
  added_by_member_id uuid,
  revoked_by_member_id uuid,
  added_at timestamptz not null default pg_catalog.transaction_timestamp(),
  revoked_at timestamptz,
  last_authenticated_at timestamptz,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint members_pkey primary key (id),
  constraint members_auth_user_id_key unique (auth_user_id),
  constraint members_email_key unique (email),
  constraint members_auth_user_id_fkey
    foreign key (auth_user_id) references auth.users (id) on delete set null,
  constraint members_email_check check (pg_catalog.btrim(email::text) <> ''),
  constraint members_lock_version_check check (lock_version >= 0),
  constraint members_status_timestamps_check check (
    (status = 'active' and revoked_at is null)
    or (status = 'revoked' and revoked_at is not null)
  )
);

alter table app.members owner to provena_migrator;
set role provena_migrator;
revoke usage on type app.member_status from postgres;
revoke usage, create on schema app from postgres;

create index members_status_email_idx on app.members (status, email);

create table app.external_actors (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider text not null,
  external_workspace_id text not null,
  external_user_id text not null,
  display_name text,
  email extensions.citext,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  metadata_json jsonb not null,
  constraint external_actors_pkey primary key (id),
  constraint external_actors_provider_identity_key unique (
    provider_connection_id,
    external_workspace_id,
    external_user_id
  ),
  constraint external_actors_seen_order_check check (last_seen_at >= first_seen_at),
  constraint external_actors_provider_check check (pg_catalog.btrim(provider) <> ''),
  constraint external_actors_identity_check check (
    pg_catalog.btrim(external_workspace_id) <> ''
    and pg_catalog.btrim(external_user_id) <> ''
  )
);

create table app.audit_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  action text not null,
  resource_type text not null,
  resource_id uuid,
  actor_kind app.actor_kind not null,
  member_id uuid,
  actor_person_id uuid,
  external_actor_id uuid,
  actor_provider_connection_id uuid,
  request_id uuid,
  correlation_id uuid,
  before_json jsonb,
  after_json jsonb,
  ip_hash text,
  user_agent text,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint audit_events_pkey primary key (id),
  constraint audit_events_actor_check check (
    (actor_kind = 'member' and member_id is not null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'person' and actor_person_id is not null
      and member_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'external_user' and external_actor_id is not null
      and member_id is null and actor_person_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'provider' and actor_provider_connection_id is not null
      and member_id is null and actor_person_id is null
      and external_actor_id is null)
    or (actor_kind = 'system' and member_id is null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
  ),
  constraint audit_events_action_resource_check check (
    pg_catalog.btrim(action) <> '' and pg_catalog.btrim(resource_type) <> ''
  )
);

create index audit_events_resource_occurred_idx
  on app.audit_events (resource_type, resource_id, occurred_at desc);
create index audit_events_member_occurred_idx
  on app.audit_events (member_id, occurred_at desc);
create index audit_events_request_id_idx on app.audit_events (request_id);

create table app.operator_activity_intervals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  member_id uuid not null,
  role_id uuid,
  candidacy_id uuid,
  surface text not null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  active_seconds integer not null,
  session_key text not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint operator_activity_intervals_pkey primary key (id),
  constraint operator_activity_intervals_session_key unique (
    member_id,
    session_key,
    started_at
  ),
  constraint operator_activity_intervals_surface_check check (
    surface in ('review', 'triage', 'sourcing', 'outreach', 'other')
  ),
  constraint operator_activity_intervals_duration_check check (
    ended_at > started_at
    and active_seconds > 0
    and active_seconds * interval '1 second' <= ended_at - started_at
  ),
  constraint operator_activity_intervals_session_key_check check (
    pg_catalog.btrim(session_key) <> ''
  )
);

create table app.role_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  slack_channel_id uuid not null,
  external_message_id text not null,
  requested_by_external_actor_id uuid,
  message_text text not null,
  detected_keywords_json jsonb not null,
  status text not null default 'noticed',
  converted_role_id uuid,
  assigned_member_id uuid,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_requests_pkey primary key (id),
  constraint role_requests_message_key unique (slack_channel_id, external_message_id),
  constraint role_requests_status_check check (
    status in ('noticed', 'converted', 'dismissed')
  ),
  constraint role_requests_conversion_check check (
    (status = 'converted' and converted_role_id is not null)
    or (status <> 'converted' and converted_role_id is null)
  ),
  constraint role_requests_external_message_id_check check (
    pg_catalog.btrim(external_message_id) <> ''
  )
);

create index role_requests_status_occurred_idx
  on app.role_requests (status, occurred_at desc);

create table app.companies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  name text not null,
  slug extensions.citext not null,
  primary_domain extensions.citext,
  status app.company_status not null default 'active',
  time_zone text,
  business_calendar_code text not null default 'US_WEEKDAYS',
  created_by_member_id uuid not null,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  archived_at timestamptz,
  constraint companies_pkey primary key (id),
  constraint companies_slug_key unique (slug),
  constraint companies_lock_version_check check (lock_version >= 0),
  constraint companies_archive_check check (
    (status = 'archived' and archived_at is not null)
    or (status = 'active' and archived_at is null)
  ),
  constraint companies_name_check check (
    pg_catalog.btrim(name) <> '' and pg_catalog.btrim(slug::text) <> ''
  ),
  constraint companies_calendar_check check (business_calendar_code <> '')
);

create index companies_status_name_idx on app.companies (status, name);

create table app.roles (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  title text not null,
  status app.role_status not null default 'draft',
  hiring_manager_name text,
  hiring_manager_email extensions.citext,
  scheduling_url text,
  slack_channel_id uuid,
  assigned_member_id uuid,
  current_job_description_id uuid,
  weekly_approval_target smallint not null default 3,
  client_review_enabled boolean not null default true,
  time_zone text,
  intake_occurred_at timestamptz,
  created_by_member_id uuid not null,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  activated_at timestamptz,
  paused_at timestamptz,
  archived_at timestamptz,
  constraint roles_pkey primary key (id),
  constraint roles_company_id_id_key unique (company_id, id),
  constraint roles_weekly_target_check check (weekly_approval_target between 1 and 50),
  constraint roles_lock_version_check check (lock_version >= 0),
  constraint roles_title_check check (pg_catalog.btrim(title) <> ''),
  constraint roles_scheduling_url_check check (
    scheduling_url is null or scheduling_url ~ '^https://'
  ),
  constraint roles_activation_timezone_check check (
    status = 'draft' or time_zone is not null
  ),
  constraint roles_archive_check check (
    (status = 'archived' and archived_at is not null)
    or (status <> 'archived' and archived_at is null)
  )
);

create index roles_status_updated_idx on app.roles (status, updated_at desc);
create index roles_company_status_idx on app.roles (company_id, status);
create index roles_assignee_status_idx on app.roles (assigned_member_id, status);

create table app.role_target_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  sequence_number bigint not null,
  old_target smallint,
  new_target smallint not null,
  effective_at timestamptz not null,
  actor_member_id uuid not null,
  reason text,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_target_events_pkey primary key (id),
  constraint role_target_events_role_sequence_key unique (role_id, sequence_number),
  constraint role_target_events_role_effective_key unique (role_id, effective_at),
  constraint role_target_events_sequence_check check (sequence_number > 0),
  constraint role_target_events_targets_check check (
    new_target between 1 and 50
    and (old_target is null or old_target between 1 and 50)
    and (
      (sequence_number = 1 and old_target is null)
      or (sequence_number > 1 and old_target is not null)
    )
  )
);

create index role_target_events_role_effective_idx
  on app.role_target_events (role_id, effective_at desc);

create table app.job_description_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  version_number integer not null,
  source_kind text not null,
  source_url text,
  pasted_text text,
  extracted_text text,
  effective_text text,
  fetch_status app.work_status not null default 'pending',
  fetch_error_code text,
  fetched_at timestamptz,
  file_artifact_id uuid,
  content_checksum text,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint job_description_versions_pkey primary key (id),
  constraint job_description_versions_role_version_key unique (role_id, version_number),
  constraint job_description_versions_id_role_key unique (id, role_id),
  constraint job_description_versions_version_check check (version_number > 0),
  constraint job_description_versions_source_kind_check check (
    source_kind in ('url', 'pasted_text', 'uploaded_file')
  ),
  constraint job_description_versions_source_check check (
    (source_kind = 'url' and source_url is not null)
    or (source_kind = 'pasted_text' and pasted_text is not null)
    or (source_kind = 'uploaded_file' and file_artifact_id is not null)
  ),
  constraint job_description_versions_fetch_result_check check (
    fetch_status <> 'succeeded'
    or (
      effective_text is not null
      and pg_catalog.btrim(effective_text) <> ''
      and content_checksum is not null
      and pg_catalog.btrim(content_checksum) <> ''
      and fetched_at is not null
      and fetch_error_code is null
    )
  ),
  constraint job_description_versions_fetch_error_check check (
    fetch_status not in ('failed', 'dead_lettered')
    or (
      fetch_error_code is not null
      and pg_catalog.btrim(fetch_error_code) <> ''
    )
  )
);

create table app.intake_transcripts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  version_number integer not null,
  source_kind text not null,
  raw_text text,
  file_artifact_id uuid,
  call_occurred_at timestamptz,
  captured_at timestamptz not null,
  content_checksum text not null,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint intake_transcripts_pkey primary key (id),
  constraint intake_transcripts_role_version_key unique (role_id, version_number),
  constraint intake_transcripts_version_check check (version_number > 0),
  constraint intake_transcripts_source_kind_check check (
    source_kind in ('granola_paste', 'granola_upload')
  ),
  constraint intake_transcripts_source_check check (
    (source_kind = 'granola_paste' and raw_text is not null)
    or (source_kind = 'granola_upload' and file_artifact_id is not null)
  )
);

create table app.transcript_lines (
  id uuid not null default pg_catalog.gen_random_uuid(),
  transcript_id uuid not null,
  line_number integer not null,
  speaker_label text,
  text text not null,
  started_offset_ms integer,
  content_checksum text not null,
  constraint transcript_lines_pkey primary key (id),
  constraint transcript_lines_transcript_line_key unique (transcript_id, line_number),
  constraint transcript_lines_line_number_check check (line_number > 0),
  constraint transcript_lines_offset_check check (
    started_offset_ms is null or started_offset_ms >= 0
  )
);

create table app.file_artifacts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  bucket text not null,
  object_path text not null,
  purpose text not null,
  company_id uuid,
  role_id uuid,
  original_filename text not null,
  media_type text not null,
  size_bytes bigint not null,
  sha256 text not null,
  retention_class text not null,
  uploaded_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz,
  deleted_at timestamptz,
  scan_status app.work_status not null default 'pending',
  constraint file_artifacts_pkey primary key (id),
  constraint file_artifacts_bucket_path_key unique (bucket, object_path),
  constraint file_artifacts_size_check check (size_bytes >= 0),
  constraint file_artifacts_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint file_artifacts_path_check check (bucket <> '' and object_path <> ''),
  constraint file_artifacts_role_company_check check (
    role_id is null or company_id is not null
  )
);

create index file_artifacts_purpose_expires_idx
  on app.file_artifacts (purpose, expires_at);

create table app.imports (
  id uuid not null default pg_catalog.gen_random_uuid(),
  type text not null,
  company_id uuid not null,
  role_id uuid,
  file_artifact_id uuid,
  status app.work_status not null default 'pending',
  row_count integer not null default 0,
  succeeded_row_count integer not null default 0,
  failed_row_count integer not null default 0,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  error_summary text,
  constraint imports_pkey primary key (id),
  constraint imports_type_check check (
    type in ('candidate_csv', 'linkedin_urls', 'do_not_contact_csv')
  ),
  constraint imports_counts_check check (
    row_count >= 0
    and succeeded_row_count >= 0
    and failed_row_count >= 0
    and succeeded_row_count + failed_row_count <= row_count
  ),
  constraint imports_completion_check check (
    (status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') and completed_at is not null)
    or (status in ('pending', 'processing') and completed_at is null)
  )
);

create index imports_company_created_idx on app.imports (company_id, created_at desc);

create table app.import_rows (
  id uuid not null default pg_catalog.gen_random_uuid(),
  import_id uuid not null,
  row_number integer not null,
  raw_json jsonb,
  normalized_json jsonb,
  status app.work_status not null default 'pending',
  error_code text,
  person_id uuid,
  candidacy_id uuid,
  suppression_id uuid,
  processed_at timestamptz,
  constraint import_rows_pkey primary key (id),
  constraint import_rows_import_row_key unique (import_id, row_number),
  constraint import_rows_row_number_check check (row_number > 0),
  constraint import_rows_result_check check (
    pg_catalog.num_nonnulls(person_id, candidacy_id, suppression_id) <= 2
  )
);

create index import_rows_import_status_idx on app.import_rows (import_id, status);

create table app.exports (
  id uuid not null default pg_catalog.gen_random_uuid(),
  type text not null,
  company_id uuid not null,
  role_id uuid not null,
  campaign_id uuid not null,
  file_artifact_id uuid not null,
  format_version integer not null,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint exports_pkey primary key (id),
  constraint exports_type_check check (type = 'heyreach_candidates'),
  constraint exports_format_version_check check (format_version > 0)
);

create table app.export_rows (
  id uuid not null default pg_catalog.gen_random_uuid(),
  export_id uuid not null,
  campaign_id uuid not null,
  row_number integer not null,
  candidacy_id uuid not null,
  campaign_membership_id uuid not null,
  linkedin_url_snapshot text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint export_rows_pkey primary key (id),
  constraint export_rows_export_row_key unique (export_id, row_number),
  constraint export_rows_export_candidacy_key unique (export_id, candidacy_id),
  constraint export_rows_row_number_check check (row_number > 0)
);

create table app.company_brains (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  current_version_id uuid,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_brains_pkey primary key (id),
  constraint company_brains_company_id_key unique (company_id),
  constraint company_brains_id_key unique (id),
  constraint company_brains_lock_version_check check (lock_version >= 0)
);

create table app.company_brain_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_brain_id uuid not null,
  version_number integer not null,
  parent_version_id uuid,
  source app.brain_version_source not null,
  schema_version integer not null,
  content_checksum text not null,
  section_coverage_json jsonb not null,
  ai_run_id uuid,
  created_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_brain_versions_pkey primary key (id),
  constraint company_brain_versions_brain_version_key unique (
    company_brain_id,
    version_number
  ),
  constraint company_brain_versions_id_brain_key unique (id, company_brain_id),
  constraint company_brain_versions_version_check check (version_number > 0),
  constraint company_brain_versions_schema_check check (schema_version > 0),
  constraint company_brain_versions_creator_check check (
    source <> 'human_edit' or created_by_member_id is not null
  )
);

create table app.company_brain_items (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_brain_version_id uuid not null,
  section text not null,
  display_text text not null,
  structured_value_json jsonb,
  ordinal integer not null,
  constraint company_brain_items_pkey primary key (id),
  constraint company_brain_items_version_section_ordinal_key unique (
    company_brain_version_id,
    section,
    ordinal
  ),
  constraint company_brain_items_section_check check (
    section in (
      'what_they_do',
      'stage_and_funding',
      'competitor',
      'talent_source',
      'selling_point'
    )
  ),
  constraint company_brain_items_ordinal_check check (ordinal >= 0)
);

create table app.company_brain_sources (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_brain_version_id uuid not null,
  company_brain_item_id uuid,
  url text not null,
  title text not null,
  supporting_excerpt text,
  publisher text,
  published_at timestamptz,
  retrieved_at timestamptz not null,
  content_checksum text not null,
  constraint company_brain_sources_pkey primary key (id),
  constraint company_brain_sources_version_url_item_key unique nulls not distinct (
    company_brain_version_id,
    url,
    company_brain_item_id
  )
);

create table app.role_brains (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  current_version_id uuid,
  latest_approved_version_id uuid,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_brains_pkey primary key (id),
  constraint role_brains_role_id_key unique (role_id),
  constraint role_brains_id_key unique (id),
  constraint role_brains_lock_version_check check (lock_version >= 0)
);

create table app.role_brain_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_brain_id uuid not null,
  version_number integer not null,
  parent_version_id uuid,
  source app.brain_version_source not null,
  schema_version integer not null,
  content_checksum text not null,
  section_coverage_json jsonb not null,
  transcript_id uuid,
  ai_run_id uuid,
  created_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_brain_versions_pkey primary key (id),
  constraint role_brain_versions_brain_version_key unique (
    role_brain_id,
    version_number
  ),
  constraint role_brain_versions_id_brain_key unique (id, role_brain_id),
  constraint role_brain_versions_version_check check (version_number > 0),
  constraint role_brain_versions_schema_check check (schema_version > 0),
  constraint role_brain_versions_creator_check check (
    source <> 'human_edit' or created_by_member_id is not null
  )
);

create table app.role_brain_items (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_brain_version_id uuid not null,
  stable_key text not null,
  section text not null,
  display_text text not null,
  structured_value_json jsonb,
  ordinal integer not null,
  origin_kind text not null,
  parent_item_id uuid,
  created_by_member_id uuid,
  evidence_exemption_reason text,
  constraint role_brain_items_pkey primary key (id),
  constraint role_brain_items_version_section_ordinal_key unique (
    role_brain_version_id,
    section,
    ordinal
  ),
  constraint role_brain_items_version_stable_key unique (
    role_brain_version_id,
    stable_key
  ),
  constraint role_brain_items_section_check check (
    section in (
      'must_have',
      'nice_to_have',
      'anti_pattern',
      'target_company',
      'target_background',
      'salary_band',
      'location_rule',
      'seniority',
      'selling_point'
    )
  ),
  constraint role_brain_items_origin_check check (
    origin_kind in ('ai_extracted', 'human_authored')
  ),
  constraint role_brain_items_author_check check (
    (origin_kind = 'ai_extracted' and created_by_member_id is null)
    or (origin_kind = 'human_authored' and created_by_member_id is not null)
  ),
  constraint role_brain_items_exemption_check check (
    evidence_exemption_reason is null or origin_kind = 'human_authored'
  ),
  constraint role_brain_items_ordinal_check check (ordinal >= 0)
);

create table app.role_brain_item_evidence (
  role_brain_item_id uuid not null,
  transcript_line_id uuid not null,
  supporting_excerpt text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_brain_item_evidence_pkey primary key (
    role_brain_item_id,
    transcript_line_id
  )
);

create table app.role_brain_approvals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_brain_version_id uuid not null,
  approved_by_member_id uuid not null,
  approved_at timestamptz not null,
  constraint role_brain_approvals_pkey primary key (id),
  constraint role_brain_approvals_version_key unique (role_brain_version_id)
);

create table app.ai_prompt_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  capability text not null,
  version_number integer not null,
  provider text not null,
  model_default text not null,
  prompt_template text not null,
  output_schema_json jsonb not null,
  schema_hash text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  activated_at timestamptz,
  retired_at timestamptz,
  constraint ai_prompt_versions_pkey primary key (id),
  constraint ai_prompt_versions_capability_version_key unique (
    capability,
    version_number
  ),
  constraint ai_prompt_versions_version_check check (version_number > 0),
  constraint ai_prompt_versions_lifecycle_check check (
    (activated_at is null or activated_at >= created_at)
    and (retired_at is null or (activated_at is not null and retired_at >= activated_at))
  )
);

create unique index ai_prompt_versions_one_active_idx
  on app.ai_prompt_versions (capability)
  where activated_at is not null and retired_at is null;

create table app.ai_runs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  capability text not null,
  prompt_version_id uuid not null,
  provider text not null,
  model text not null,
  status app.work_status not null default 'pending',
  idempotency_key text not null,
  input_manifest_json jsonb not null,
  output_json jsonb,
  output_schema_version integer,
  error_code text,
  error_detail text,
  input_token_count integer not null default 0,
  output_token_count integer not null default 0,
  total_token_count integer not null default 0,
  cost_minor bigint not null default 0,
  currency text not null default 'USD',
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint ai_runs_pkey primary key (id),
  constraint ai_runs_capability_idempotency_key unique (capability, idempotency_key),
  constraint ai_runs_tokens_check check (
    input_token_count >= 0
    and output_token_count >= 0
    and total_token_count = input_token_count + output_token_count
  ),
  constraint ai_runs_cost_check check (cost_minor >= 0 and currency ~ '^[A-Z]{3}$'),
  constraint ai_runs_output_schema_check check (
    output_schema_version is null or output_schema_version > 0
  ),
  constraint ai_runs_completion_check check (
    (status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') and completed_at is not null)
    or (status in ('pending', 'processing') and completed_at is null)
  ),
  constraint ai_runs_idempotency_key_check check (
    pg_catalog.btrim(idempotency_key) <> ''
  )
);

create index ai_runs_capability_created_idx
  on app.ai_runs (capability, created_at desc);
create index ai_runs_status_created_idx on app.ai_runs (status, created_at);

create table app.ai_run_sources (
  ai_run_id uuid not null,
  ordinal integer not null,
  source_type text not null,
  source_id uuid not null,
  content_checksum text not null,
  source_label text not null,
  constraint ai_run_sources_pkey primary key (ai_run_id, ordinal),
  constraint ai_run_sources_ordinal_check check (ordinal >= 0)
);

create table app.strategies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  current_version_id uuid,
  latest_approved_version_id uuid,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategies_pkey primary key (id),
  constraint strategies_role_id_key unique (role_id),
  constraint strategies_id_key unique (id),
  constraint strategies_lock_version_check check (lock_version >= 0)
);

create table app.strategy_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_id uuid not null,
  version_number integer not null,
  parent_version_id uuid,
  source app.strategy_version_source not null,
  role_brain_version_id uuid not null,
  company_brain_version_id uuid,
  filters_json jsonb not null,
  filters_display_text text not null,
  criteria_display_text text not null,
  generation_prompt text,
  change_reason text,
  readable_diff_json jsonb,
  ai_run_id uuid,
  created_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_versions_pkey primary key (id),
  constraint strategy_versions_strategy_version_key unique (strategy_id, version_number),
  constraint strategy_versions_id_strategy_key unique (id, strategy_id),
  constraint strategy_versions_version_check check (version_number > 0),
  constraint strategy_versions_human_edit_check check (
    source <> 'human_edit'
    or (
      created_by_member_id is not null
      and change_reason is not null
      and pg_catalog.btrim(change_reason) <> ''
    )
  ),
  constraint strategy_versions_prompt_check check (
    source <> 'prompt_generated' or generation_prompt is not null
  )
);

create table app.strategy_criteria (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_version_id uuid not null,
  criterion_key text not null,
  label text not null,
  description text not null,
  effect text not null,
  weight_label text not null,
  weight numeric(8, 4) not null,
  ordinal integer not null,
  source_role_brain_item_key text,
  constraint strategy_criteria_pkey primary key (id),
  constraint strategy_criteria_version_criterion_key unique (
    strategy_version_id,
    criterion_key
  ),
  constraint strategy_criteria_version_ordinal_key unique (
    strategy_version_id,
    ordinal
  ),
  constraint strategy_criteria_effect_check check (
    effect in ('positive', 'penalty', 'hard_exclude')
  ),
  constraint strategy_criteria_weight_label_check check (
    weight_label in ('low', 'medium', 'high')
  ),
  constraint strategy_criteria_weight_check check (weight >= 0),
  constraint strategy_criteria_ordinal_check check (ordinal >= 0)
);

create table app.strategy_approvals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_version_id uuid not null,
  approved_by_member_id uuid not null,
  approved_at timestamptz not null,
  constraint strategy_approvals_pkey primary key (id),
  constraint strategy_approvals_version_key unique (strategy_version_id)
);

create table app.strategy_expansion_proposals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  triggering_run_id uuid not null,
  base_strategy_version_id uuid not null,
  ai_run_id uuid not null,
  proposed_diff_json jsonb not null,
  explanation text not null,
  status text not null default 'pending',
  result_strategy_version_id uuid,
  acted_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  acted_at timestamptz,
  constraint strategy_expansion_proposals_pkey primary key (id),
  constraint strategy_expansion_proposals_status_check check (
    status in ('pending', 'approved', 'edited', 'rejected')
  ),
  constraint strategy_expansion_proposals_action_check check (
    (status = 'pending' and acted_by_member_id is null and acted_at is null)
    or (status <> 'pending' and acted_by_member_id is not null and acted_at is not null)
  ),
  constraint strategy_expansion_proposals_result_check check (
    (status in ('approved', 'edited') and result_strategy_version_id is not null)
    or (status in ('pending', 'rejected') and result_strategy_version_id is null)
  )
);

create index strategy_expansion_role_status_created_idx
  on app.strategy_expansion_proposals (role_id, status, created_at desc);

create table app.strategy_feedback_reviews (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  after_sourcing_run_id uuid not null,
  base_strategy_version_id uuid not null,
  feedback_cutoff_at timestamptz not null,
  feedback_limit smallint not null default 50,
  input_count smallint not null default 0,
  ai_run_id uuid,
  outcome text,
  readable_diff_json jsonb,
  result_strategy_version_id uuid,
  status text not null default 'pending',
  acted_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  acted_at timestamptz,
  constraint strategy_feedback_reviews_pkey primary key (id),
  constraint strategy_feedback_reviews_limit_check check (feedback_limit between 1 and 50),
  constraint strategy_feedback_reviews_input_count_check check (
    input_count between 0 and feedback_limit
  ),
  constraint strategy_feedback_reviews_outcome_check check (
    outcome is null or outcome in ('no_change', 'strategy_changed')
  ),
  constraint strategy_feedback_reviews_status_check check (
    status in ('pending', 'accepted', 'rejected')
  ),
  constraint strategy_feedback_reviews_accepted_outcome_check check (
    status <> 'accepted' or outcome is not null
  ),
  constraint strategy_feedback_reviews_action_check check (
    (status = 'pending' and acted_by_member_id is null and acted_at is null)
    or (status <> 'pending' and acted_by_member_id is not null and acted_at is not null)
  ),
  constraint strategy_feedback_reviews_result_check check (
    (outcome = 'strategy_changed' and result_strategy_version_id is not null)
    or (outcome is distinct from 'strategy_changed' and result_strategy_version_id is null)
  )
);

create unique index strategy_feedback_reviews_one_accepted_idx
  on app.strategy_feedback_reviews (
    role_id,
    after_sourcing_run_id,
    base_strategy_version_id
  )
  where status = 'accepted';

create table app.strategy_feedback_review_inputs (
  strategy_feedback_review_id uuid not null,
  ordinal integer not null,
  feedback_event_id uuid not null,
  constraint strategy_feedback_review_inputs_pkey primary key (
    strategy_feedback_review_id,
    feedback_event_id
  ),
  constraint strategy_feedback_review_inputs_review_ordinal_key unique (
    strategy_feedback_review_id,
    ordinal
  ),
  constraint strategy_feedback_review_inputs_ordinal_check check (ordinal >= 0)
);

create table app.sourcing_runs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  run_number integer not null,
  source app.run_source not null,
  source_import_id uuid,
  strategy_version_id uuid not null,
  strategy_feedback_review_id uuid,
  role_brain_version_id uuid not null,
  company_brain_version_id uuid,
  requested_batch_size smallint not null default 300,
  status app.run_status not null default 'queued',
  provider_query_json jsonb,
  provider_cursor_json jsonb,
  returned_count integer not null default 0,
  net_new_count integer not null default 0,
  qualified_count integer not null default 0,
  requested_by_member_id uuid not null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  failure_code text,
  failure_detail text,
  constraint sourcing_runs_pkey primary key (id),
  constraint sourcing_runs_role_run_number_key unique (role_id, run_number),
  constraint sourcing_runs_run_number_check check (run_number > 0),
  constraint sourcing_runs_source_import_check check (
    (source = 'crust_search' and source_import_id is null)
    or (source in ('candidate_csv', 'linkedin_url_import') and source_import_id is not null)
  ),
  constraint sourcing_runs_batch_size_check check (
    source <> 'crust_search' or requested_batch_size between 100 and 500
  ),
  constraint sourcing_runs_counts_check check (
    returned_count >= 0
    and net_new_count >= 0
    and qualified_count >= 0
    and net_new_count <= returned_count
    and qualified_count <= returned_count
  ),
  constraint sourcing_runs_completion_check check (
    (status in ('completed', 'failed', 'cancelled') and completed_at is not null)
    or (status in ('queued', 'running', 'evaluating', 'partially_completed') and completed_at is null)
  )
);

create index sourcing_runs_role_run_number_idx
  on app.sourcing_runs (role_id, run_number desc);
create index sourcing_runs_status_created_idx on app.sourcing_runs (status, created_at);
create unique index sourcing_runs_one_active_crust_idx
  on app.sourcing_runs (role_id)
  where source = 'crust_search'
    and status in ('queued', 'running', 'evaluating', 'partially_completed');

create table app.people (
  id uuid not null default pg_catalog.gen_random_uuid(),
  first_name text,
  last_name text,
  full_name text not null,
  current_headline text,
  current_company_name text,
  current_title text,
  country_code text,
  current_profile_snapshot_id uuid,
  merged_into_person_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint people_pkey primary key (id),
  constraint people_merge_check check (merged_into_person_id is null or merged_into_person_id <> id),
  constraint people_country_code_check check (
    country_code is null or country_code ~ '^[A-Z]{2}$'
  ),
  constraint people_full_name_check check (pg_catalog.btrim(full_name) <> '')
);

create index people_normalized_name_idx
  on app.people (pg_catalog.lower(full_name) text_pattern_ops);

create table app.person_identifiers (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  kind text not null,
  provider_connection_id uuid,
  raw_value text not null,
  normalized_value text not null,
  is_primary boolean not null default false,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  constraint person_identifiers_pkey primary key (id),
  constraint person_identifiers_kind_check check (
    kind in ('linkedin_url', 'provider_person_id')
  ),
  constraint person_identifiers_provider_check check (
    kind <> 'provider_person_id' or provider_connection_id is not null
  ),
  constraint person_identifiers_seen_order_check check (last_seen_at >= first_seen_at),
  constraint person_identifiers_normalized_check check (normalized_value <> '')
);

create unique index person_identifiers_null_provider_key
  on app.person_identifiers (kind, normalized_value)
  where provider_connection_id is null;
create unique index person_identifiers_provider_value_key
  on app.person_identifiers (kind, provider_connection_id, normalized_value)
  where provider_connection_id is not null;
create unique index person_identifiers_one_primary_idx
  on app.person_identifiers (person_id, kind)
  where is_primary;

create table app.person_profile_snapshots (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  provider_connection_id uuid,
  external_profile_id text,
  profile_schema_version integer not null,
  first_name text,
  last_name text,
  full_name text not null,
  current_headline text,
  current_company_name text,
  current_title text,
  country_code text,
  profile_json jsonb not null,
  content_checksum text not null,
  observed_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  source_import_row_id uuid,
  constraint person_profile_snapshots_pkey primary key (id),
  constraint person_profile_snapshots_provider_profile_checksum_key unique (
    provider_connection_id,
    external_profile_id,
    content_checksum
  ),
  constraint person_profile_snapshots_schema_check check (profile_schema_version > 0),
  constraint person_profile_snapshots_provider_identity_check check (
    (provider_connection_id is null and external_profile_id is null)
    or (provider_connection_id is not null and external_profile_id is not null)
  ),
  constraint person_profile_snapshots_country_code_check check (
    country_code is null or country_code ~ '^[A-Z]{2}$'
  ),
  constraint person_profile_snapshots_full_name_check check (
    pg_catalog.btrim(full_name) <> ''
  )
);

create index person_profile_snapshots_person_observed_idx
  on app.person_profile_snapshots (person_id, observed_at desc);

create table app.candidacies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  person_id uuid not null,
  current_pipeline_state app.candidate_pipeline_state not null default 'surfaced',
  current_state_event_id uuid not null,
  current_tier smallint,
  current_score numeric(8, 4),
  current_ranking_reason text,
  current_profile_snapshot_id uuid,
  latest_evaluation_id uuid,
  surfaced_at timestamptz not null,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidacies_pkey primary key (id),
  constraint candidacies_role_person_key unique (role_id, person_id),
  constraint candidacies_id_role_key unique (id, role_id),
  constraint candidacies_tier_check check (current_tier is null or current_tier between 1 and 3),
  constraint candidacies_score_check check (
    current_score is null or current_score between 0 and 100
  ),
  constraint candidacies_lock_version_check check (lock_version >= 0)
);

create index candidacies_role_state_updated_idx
  on app.candidacies (role_id, current_pipeline_state, updated_at desc);
create index candidacies_person_updated_idx
  on app.candidacies (person_id, updated_at desc);
create index candidacies_role_tier_idx on app.candidacies (role_id, current_tier);
create index candidacies_ready_pool_idx
  on app.candidacies (role_id, updated_at)
  where current_pipeline_state = 'cpl_approved';

create table app.sourcing_run_results (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  role_id uuid not null,
  strategy_version_id uuid not null,
  person_id uuid not null,
  candidacy_id uuid,
  profile_snapshot_id uuid not null,
  provider_rank integer,
  is_net_new boolean not null,
  eligibility text not null,
  exclusion_reason text,
  review_disposition text not null default 'pending',
  contact_safety_check_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  reviewed_at timestamptz,
  constraint sourcing_run_results_pkey primary key (id),
  constraint sourcing_run_results_run_person_key unique (sourcing_run_id, person_id),
  constraint sourcing_run_results_eligibility_check check (
    eligibility in ('eligible', 'suppressed', 'recent_contact', 'duplicate', 'error')
  ),
  constraint sourcing_run_results_disposition_check check (
    review_disposition in ('pending', 'approved', 'rejected', 'skipped', 'not_reviewable')
  ),
  constraint sourcing_run_results_candidacy_check check (
    (eligibility = 'eligible' and candidacy_id is not null)
    or (eligibility <> 'eligible' and candidacy_id is null)
  ),
  constraint sourcing_run_results_provider_rank_check check (
    provider_rank is null or provider_rank > 0
  )
);

create index sourcing_run_results_review_queue_idx
  on app.sourcing_run_results (
    sourcing_run_id,
    eligibility,
    review_disposition,
    provider_rank
  );

create table app.candidate_evaluations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_result_id uuid not null,
  role_id uuid not null,
  person_id uuid not null,
  candidacy_id uuid,
  strategy_version_id uuid not null,
  profile_snapshot_id uuid not null,
  ai_run_id uuid not null,
  score numeric(8, 4) not null,
  tier smallint not null,
  ranking_reason text not null,
  thresholds_version integer not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidate_evaluations_pkey primary key (id),
  constraint candidate_evaluations_result_ai_run_key unique (
    sourcing_run_result_id,
    ai_run_id
  ),
  constraint candidate_evaluations_score_check check (score between 0 and 100),
  constraint candidate_evaluations_tier_check check (tier between 1 and 3),
  constraint candidate_evaluations_thresholds_check check (thresholds_version > 0)
);

create table app.criterion_evaluations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  candidate_evaluation_id uuid not null,
  strategy_criterion_id uuid not null,
  strategy_version_id uuid not null,
  outcome text not null,
  score_contribution numeric(8, 4) not null,
  explanation text not null,
  evidence_json jsonb not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint criterion_evaluations_pkey primary key (id),
  constraint criterion_evaluations_candidate_criterion_key unique (
    candidate_evaluation_id,
    strategy_criterion_id
  ),
  constraint criterion_evaluations_outcome_check check (
    outcome in ('matched', 'missed', 'unknown', 'not_applicable')
  ),
  constraint criterion_evaluations_score_check check (
    score_contribution between -100 and 100
  )
);

create table app.review_actions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_result_id uuid not null,
  candidacy_id uuid not null,
  action app.review_action not null,
  actor_member_id uuid not null,
  feedback_event_id uuid,
  bulk_operation_id uuid,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint review_actions_pkey primary key (id),
  constraint review_actions_reject_feedback_check check (
    action <> 'reject' or feedback_event_id is not null
  )
);

create unique index review_actions_one_terminal_idx
  on app.review_actions (sourcing_run_result_id)
  where action in ('approve', 'reject');

create table app.review_bulk_operations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  action app.review_action not null,
  selection_rule_json jsonb not null,
  selected_count integer not null,
  confirmed_count integer not null default 0,
  status app.work_status not null default 'pending',
  initiated_by_member_id uuid not null,
  confirmed_at timestamptz,
  completed_at timestamptz,
  idempotency_key text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint review_bulk_operations_pkey primary key (id),
  constraint review_bulk_operations_idempotency_key unique (idempotency_key),
  constraint review_bulk_operations_counts_check check (
    selected_count >= 0
    and confirmed_count >= 0
    and confirmed_count <= selected_count
  ),
  constraint review_bulk_operations_completion_check check (
    (status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') and completed_at is not null)
    or (status in ('pending', 'processing') and completed_at is null)
  ),
  constraint review_bulk_operations_idempotency_key_check check (
    pg_catalog.btrim(idempotency_key) <> ''
  )
);

create table app.candidate_state_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  candidacy_id uuid not null,
  sequence_number bigint not null,
  role_id uuid not null,
  company_id uuid not null,
  from_state app.candidate_pipeline_state,
  to_state app.candidate_pipeline_state not null,
  actor_kind app.actor_kind not null,
  actor_member_id uuid,
  actor_person_id uuid,
  external_actor_id uuid,
  actor_provider_connection_id uuid,
  source_type text not null,
  source_id uuid,
  reason text,
  correlation_id uuid,
  causation_id uuid,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  metadata_json jsonb,
  constraint candidate_state_events_pkey primary key (id),
  constraint candidate_state_events_candidacy_sequence_key unique (
    candidacy_id,
    sequence_number
  ),
  constraint candidate_state_events_id_candidacy_key unique (id, candidacy_id),
  constraint candidate_state_events_sequence_check check (sequence_number > 0),
  constraint candidate_state_events_initial_check check (
    (sequence_number = 1 and from_state is null and to_state = 'surfaced')
    or (sequence_number > 1 and from_state is not null)
  ),
  constraint candidate_state_events_actor_check check (
    (actor_kind = 'member' and actor_member_id is not null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'person' and actor_person_id is not null
      and actor_member_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'external_user' and external_actor_id is not null
      and actor_member_id is null and actor_person_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'provider' and actor_provider_connection_id is not null
      and actor_member_id is null and actor_person_id is null
      and external_actor_id is null)
    or (actor_kind = 'system' and actor_member_id is null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
  ),
  constraint candidate_state_events_reason_check check (
    to_state not in ('cpl_rejected', 'client_passed')
    or (reason is not null and pg_catalog.btrim(reason) <> '')
  ),
  constraint candidate_state_events_source_type_check check (
    pg_catalog.btrim(source_type) <> ''
  )
);

create unique index candidate_state_events_source_transition_key
  on app.candidate_state_events (source_type, source_id, to_state)
  where source_id is not null;
create index candidate_state_events_candidacy_sequence_idx
  on app.candidate_state_events (candidacy_id, sequence_number);
create index candidate_state_events_candidacy_occurred_idx
  on app.candidate_state_events (candidacy_id, occurred_at, id);
create index candidate_state_events_role_state_occurred_idx
  on app.candidate_state_events (role_id, to_state, occurred_at);
create index candidate_state_events_company_state_occurred_idx
  on app.candidate_state_events (company_id, to_state, occurred_at);

create table app.feedback_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid not null,
  candidacy_id uuid,
  submission_id uuid,
  strategy_version_id uuid,
  kind app.feedback_kind not null,
  reason_code text,
  reason_text text,
  structured_feedback_json jsonb,
  actor_kind app.actor_kind not null,
  actor_member_id uuid,
  actor_person_id uuid,
  external_actor_id uuid,
  actor_provider_connection_id uuid,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  source_type text not null,
  source_id uuid not null,
  constraint feedback_events_pkey primary key (id),
  constraint feedback_events_actor_check check (
    (actor_kind = 'member' and actor_member_id is not null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'person' and actor_person_id is not null
      and actor_member_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'external_user' and external_actor_id is not null
      and actor_member_id is null and actor_person_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'provider' and actor_provider_connection_id is not null
      and actor_member_id is null and actor_person_id is null
      and external_actor_id is null)
    or (actor_kind = 'system' and actor_member_id is null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
  ),
  constraint feedback_events_reason_check check (
    kind not in ('cpl_rejection', 'client_pass', 'strategy_edit')
    or coalesce(pg_catalog.btrim(reason_code), '') <> ''
    or coalesce(pg_catalog.btrim(reason_text), '') <> ''
  ),
  constraint feedback_events_source_type_check check (
    pg_catalog.btrim(source_type) <> ''
  )
);

create index feedback_events_role_occurred_idx
  on app.feedback_events (role_id, occurred_at desc);

create table app.contact_methods (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  kind text not null default 'email',
  classification text not null,
  value extensions.citext not null,
  normalized_value extensions.citext not null,
  verification_status app.contact_verification not null default 'unverified',
  verified_at timestamptz,
  verification_provider_connection_id uuid,
  source_provider_connection_id uuid,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  invalidated_at timestamptz,
  invalid_reason text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint contact_methods_pkey primary key (id),
  constraint contact_methods_person_normalized_key unique (person_id, normalized_value),
  constraint contact_methods_kind_check check (kind = 'email'),
  constraint contact_methods_classification_check check (
    classification in ('personal', 'work', 'unknown')
  ),
  constraint contact_methods_seen_order_check check (last_seen_at >= first_seen_at),
  constraint contact_methods_verification_check check (
    (verification_status = 'verified' and verified_at is not null and invalidated_at is null)
    or (verification_status = 'invalid' and invalidated_at is not null)
    or (verification_status in ('unverified', 'risky') and verified_at is null)
  )
);

-- Email uniqueness is intentionally per Person until the accepted Person-merge
-- policy decides whether one address may safely identify only one global Person.

create index contact_methods_normalized_value_idx
  on app.contact_methods (normalized_value);

create table app.enrichment_attempts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_membership_id uuid not null,
  candidacy_id uuid not null,
  person_id uuid not null,
  provider_connection_id uuid not null,
  provider text not null,
  attempt_number integer not null,
  status app.work_status not null default 'pending',
  outcome text,
  contact_method_id uuid,
  requested_at timestamptz not null,
  completed_at timestamptz,
  provider_cost_minor bigint,
  currency text,
  raw_payload_ref text,
  error_code text,
  idempotency_key text not null,
  constraint enrichment_attempts_pkey primary key (id),
  constraint enrichment_attempts_membership_provider_attempt_key unique (
    campaign_membership_id,
    provider,
    attempt_number
  ),
  constraint enrichment_attempts_connection_idempotency_key unique (
    provider_connection_id,
    idempotency_key
  ),
  constraint enrichment_attempts_attempt_check check (attempt_number > 0),
  constraint enrichment_attempts_outcome_check check (
    outcome is null
    or outcome in (
      'verified_personal',
      'work_only',
      'unverified',
      'not_found',
      'invalid',
      'error'
    )
  ),
  constraint enrichment_attempts_cost_check check (
    (provider_cost_minor is null and currency is null)
    or (provider_cost_minor is not null and provider_cost_minor >= 0
      and currency is not null and currency ~ '^[A-Z]{3}$')
  ),
  constraint enrichment_attempts_completion_check check (
    (status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') and completed_at is not null)
    or (status in ('pending', 'processing') and completed_at is null)
  ),
  constraint enrichment_attempts_idempotency_key_check check (
    pg_catalog.btrim(idempotency_key) <> ''
  )
);

create table app.company_suppressions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  person_id uuid,
  display_name text,
  reason text not null,
  source_type text not null,
  source_id uuid,
  is_active boolean not null default true,
  created_by_actor_kind app.actor_kind not null,
  created_by_member_id uuid,
  created_by_person_id uuid,
  created_by_external_actor_id uuid,
  created_by_provider_connection_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  revoked_at timestamptz,
  revoked_by_member_id uuid,
  constraint company_suppressions_pkey primary key (id),
  constraint company_suppressions_id_company_key unique (id, company_id),
  constraint company_suppressions_reason_check check (
    reason in ('client_dnc', 'manual', 'unsubscribe', 'not_interested', 'bounce', 'other')
  ),
  constraint company_suppressions_actor_check check (
    (created_by_actor_kind = 'member' and created_by_member_id is not null
      and created_by_person_id is null and created_by_external_actor_id is null
      and created_by_provider_connection_id is null)
    or (created_by_actor_kind = 'person' and created_by_person_id is not null
      and created_by_member_id is null and created_by_external_actor_id is null
      and created_by_provider_connection_id is null)
    or (created_by_actor_kind = 'external_user'
      and created_by_external_actor_id is not null
      and created_by_member_id is null and created_by_person_id is null
      and created_by_provider_connection_id is null)
    or (created_by_actor_kind = 'provider'
      and created_by_provider_connection_id is not null
      and created_by_member_id is null and created_by_person_id is null
      and created_by_external_actor_id is null)
    or (created_by_actor_kind = 'system'
      and created_by_member_id is null and created_by_person_id is null
      and created_by_external_actor_id is null
      and created_by_provider_connection_id is null)
  ),
  constraint company_suppressions_active_check check (
    (is_active and revoked_at is null and revoked_by_member_id is null)
    or (not is_active and revoked_at is not null and revoked_by_member_id is not null)
  )
);

create unique index company_suppressions_company_person_key
  on app.company_suppressions (company_id, person_id)
  where person_id is not null;

create table app.company_suppression_identifiers (
  id uuid not null default pg_catalog.gen_random_uuid(),
  suppression_id uuid not null,
  company_id uuid not null,
  kind text not null,
  raw_value text not null,
  normalized_value text not null,
  value_hmac text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_suppression_identifiers_pkey primary key (id),
  constraint company_suppression_identifiers_company_kind_value_key unique (
    company_id,
    kind,
    normalized_value
  ),
  constraint company_suppression_identifiers_kind_check check (
    kind in ('email', 'linkedin_url')
  ),
  constraint company_suppression_identifiers_value_check check (normalized_value <> '')
);

create table app.suppression_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  suppression_id uuid not null,
  action text not null,
  reason text not null,
  actor_kind app.actor_kind not null,
  actor_member_id uuid,
  actor_person_id uuid,
  external_actor_id uuid,
  actor_provider_connection_id uuid,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid,
  constraint suppression_events_pkey primary key (id),
  constraint suppression_events_action_check check (
    action in ('added', 'identifier_added', 'revoked', 'reactivated')
  ),
  constraint suppression_events_actor_check check (
    (actor_kind = 'member' and actor_member_id is not null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'person' and actor_person_id is not null
      and actor_member_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'external_user' and external_actor_id is not null
      and actor_member_id is null and actor_person_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'provider' and actor_provider_connection_id is not null
      and actor_member_id is null and actor_person_id is null
      and external_actor_id is null)
    or (actor_kind = 'system' and actor_member_id is null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
  )
);

create index suppression_events_suppression_occurred_idx
  on app.suppression_events (suppression_id, occurred_at);

create table app.contact_safety_subjects (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  subject_kind text not null,
  subject_key text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  last_checked_at timestamptz,
  constraint contact_safety_subjects_pkey primary key (id),
  constraint contact_safety_subjects_company_kind_key unique (
    company_id,
    subject_kind,
    subject_key
  ),
  constraint contact_safety_subjects_kind_check check (
    subject_kind in ('person', 'email', 'linkedin_url')
  ),
  constraint contact_safety_subjects_key_check check (subject_key <> '')
);

create table app.contact_safety_checks (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  person_id uuid not null,
  candidacy_id uuid,
  role_id uuid not null,
  phase text not null,
  matched_suppression_id uuid,
  recent_contact_message_id uuid,
  contact_window_days smallint not null default 90,
  outcome text not null,
  checked_identifier_hashes_json jsonb not null,
  override_by_member_id uuid,
  override_reason text,
  checked_at timestamptz not null,
  correlation_id uuid not null,
  constraint contact_safety_checks_pkey primary key (id),
  constraint contact_safety_checks_send_candidacy_check check (
    phase <> 'send' or candidacy_id is not null
  ),
  constraint contact_safety_checks_phase_check check (phase in ('surface', 'send')),
  constraint contact_safety_checks_window_check check (contact_window_days > 0),
  constraint contact_safety_checks_outcome_check check (
    outcome in ('allowed', 'blocked', 'overridden')
  ),
  constraint contact_safety_checks_override_check check (
    (outcome = 'overridden' and override_by_member_id is not null
      and override_reason is not null and recent_contact_message_id is not null
      and matched_suppression_id is null)
    or (outcome <> 'overridden' and override_by_member_id is null
      and override_reason is null)
  ),
  constraint contact_safety_checks_suppression_check check (
    matched_suppression_id is null or outcome = 'blocked'
  ),
  constraint contact_safety_checks_recent_contact_outcome_check check (
    recent_contact_message_id is null or outcome in ('blocked', 'overridden')
  )
);

create index contact_safety_checks_company_person_checked_idx
  on app.contact_safety_checks (company_id, person_id, checked_at desc);
create index contact_safety_checks_candidacy_phase_checked_idx
  on app.contact_safety_checks (candidacy_id, phase, checked_at desc);

create table app.sending_domains (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  domain_name extensions.citext not null,
  status app.domain_status not null default 'requested',
  ordered_at timestamptz,
  provisioning_started_at timestamptz,
  safe_to_send_at timestamptz,
  failure_code text,
  retired_at timestamptz,
  provider_connection_id uuid,
  provider_mapping_id uuid,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_domains_pkey primary key (id),
  constraint sending_domains_domain_name_key unique (domain_name),
  constraint sending_domains_domain_name_check check (
    domain_name <> '' and domain_name !~ '://'
  ),
  constraint sending_domains_retired_check check (
    status <> 'retired' or retired_at is not null
  ),
  constraint sending_domains_mapping_connection_check check (
    provider_mapping_id is null or provider_connection_id is not null
  )
);

create index sending_domains_company_status_idx
  on app.sending_domains (company_id, status);

create table app.sending_inboxes (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sending_domain_id uuid not null,
  company_id uuid not null,
  local_part text not null,
  email extensions.citext not null,
  warmup_status app.inbox_warmup_status not null default 'not_started',
  warmup_enabled boolean not null default true,
  safe_to_send_at timestamptz,
  daily_cap smallint not null default 30,
  provider_reported_daily_cap smallint,
  health_status text not null default 'unknown',
  last_health_sync_at timestamptz,
  provider_connection_id uuid,
  provider_mapping_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  retired_at timestamptz,
  constraint sending_inboxes_pkey primary key (id),
  constraint sending_inboxes_email_key unique (email),
  constraint sending_inboxes_id_company_key unique (id, company_id),
  constraint sending_inboxes_daily_cap_check check (daily_cap between 1 and 30),
  constraint sending_inboxes_provider_cap_check check (
    provider_reported_daily_cap is null or provider_reported_daily_cap > 0
  ),
  constraint sending_inboxes_local_part_check check (
    pg_catalog.btrim(local_part) <> '' and local_part !~ '@'
  ),
  constraint sending_inboxes_health_status_check check (
    pg_catalog.btrim(health_status) <> ''
  ),
  constraint sending_inboxes_retired_check check (
    warmup_status <> 'retired' or retired_at is not null
  ),
  constraint sending_inboxes_mapping_connection_check check (
    provider_mapping_id is null or provider_connection_id is not null
  )
);

create table app.campaigns (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid not null,
  status app.campaign_status not null default 'draft',
  current_version_id uuid,
  launched_version_id uuid,
  lock_version bigint not null default 0,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  launched_at timestamptz,
  archived_at timestamptz,
  constraint campaigns_pkey primary key (id),
  constraint campaigns_role_id_key unique (role_id),
  constraint campaigns_id_key unique (id),
  constraint campaigns_lock_version_check check (lock_version >= 0),
  constraint campaigns_launch_check check (
    (status in ('launched', 'paused')
      and launched_version_id is not null and launched_at is not null)
    or (status in ('draft', 'ready') and launched_version_id is null
      and launched_at is null)
    or (status = 'archived'
      and ((launched_version_id is null and launched_at is null)
        or (launched_version_id is not null and launched_at is not null)))
  ),
  constraint campaigns_archive_check check (
    (status = 'archived' and archived_at is not null)
    or (status <> 'archived' and archived_at is null)
  )
);

create table app.campaign_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null,
  company_id uuid not null,
  version_number integer not null,
  parent_version_id uuid,
  sending_inbox_id uuid not null,
  sender_display_name text not null,
  signature_text text not null,
  daily_cap_override smallint,
  schema_version integer not null,
  ai_run_id uuid,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint campaign_versions_pkey primary key (id),
  constraint campaign_versions_campaign_version_key unique (campaign_id, version_number),
  constraint campaign_versions_id_campaign_key unique (id, campaign_id),
  constraint campaign_versions_version_check check (version_number > 0),
  constraint campaign_versions_cap_check check (
    daily_cap_override is null or daily_cap_override between 1 and 30
  ),
  constraint campaign_versions_schema_check check (schema_version > 0),
  constraint campaign_versions_sender_check check (
    pg_catalog.btrim(sender_display_name) <> ''
  )
);

create table app.campaign_steps (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_version_id uuid not null,
  position smallint not null,
  day_offset smallint not null,
  subject_template text not null,
  body_template text not null,
  template_variables_json jsonb not null,
  is_breakup boolean not null default false,
  ai_run_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint campaign_steps_pkey primary key (id),
  constraint campaign_steps_version_position_key unique (campaign_version_id, position),
  constraint campaign_steps_version_day_offset_key unique (campaign_version_id, day_offset),
  constraint campaign_steps_position_check check (position > 0),
  constraint campaign_steps_day_offset_check check (day_offset >= 0),
  constraint campaign_steps_body_check check (pg_catalog.btrim(body_template) <> '')
);

create table app.campaign_publication_batches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null,
  campaign_version_id uuid not null,
  published_by_member_id uuid not null,
  idempotency_key text not null,
  confirmed_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint campaign_publication_batches_pkey primary key (id),
  constraint campaign_publication_batches_campaign_idempotency_key unique (
    campaign_id,
    idempotency_key
  ),
  constraint campaign_publication_batches_idempotency_check check (
    pg_catalog.btrim(idempotency_key) <> ''
  )
);

create table app.campaign_memberships (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null,
  campaign_version_id uuid not null,
  publication_batch_id uuid not null,
  candidacy_id uuid not null,
  role_id uuid not null,
  person_id uuid not null,
  status app.campaign_member_status not null default 'pending_enrichment',
  selected_contact_method_id uuid,
  personalized_hook text,
  personalization_ai_run_id uuid,
  published_at timestamptz not null,
  enrichment_completed_at timestamptz,
  linkedin_only_at timestamptz,
  blocked_reason text,
  constraint campaign_memberships_pkey primary key (id),
  constraint campaign_memberships_campaign_candidacy_key unique (campaign_id, candidacy_id),
  constraint campaign_memberships_id_candidacy_key unique (id, candidacy_id),
  constraint campaign_memberships_status_fields_check check (
    (status = 'email_eligible' and selected_contact_method_id is not null)
    or (status = 'linkedin_only' and linkedin_only_at is not null
      and selected_contact_method_id is null)
    or (status = 'blocked' and blocked_reason is not null)
    or status in ('pending_enrichment', 'enrolled', 'completed')
  )
);

create index campaign_memberships_campaign_status_idx
  on app.campaign_memberships (campaign_id, status);
create index campaign_memberships_candidacy_idx
  on app.campaign_memberships (candidacy_id);

create table app.sequence_enrollments (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_membership_id uuid not null,
  campaign_version_id uuid not null,
  candidacy_id uuid not null,
  person_id uuid not null,
  channel app.message_channel not null,
  contact_method_id uuid,
  status app.sequence_status not null default 'pending',
  provider_connection_id uuid not null,
  provider_mapping_id uuid,
  enrolled_at timestamptz,
  paused_at timestamptz,
  resumed_at timestamptz,
  completed_at timestamptz,
  stop_reason text,
  idempotency_key text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sequence_enrollments_pkey primary key (id),
  constraint sequence_enrollments_connection_idempotency_key unique (
    provider_connection_id,
    idempotency_key
  ),
  constraint sequence_enrollments_channel_check check (channel in ('email', 'linkedin')),
  constraint sequence_enrollments_contact_method_check check (
    (channel = 'email' and contact_method_id is not null)
    or (channel = 'linkedin' and contact_method_id is null)
  ),
  constraint sequence_enrollments_idempotency_check check (
    pg_catalog.btrim(idempotency_key) <> ''
  ),
  constraint sequence_enrollments_completion_check check (
    (status in ('completed_no_response', 'replied', 'bounced', 'suppressed', 'stopped', 'failed')
      and completed_at is not null)
    or (status in ('pending', 'active', 'stopping', 'paused') and completed_at is null)
  )
);

create unique index sequence_enrollments_one_active_idx
  on app.sequence_enrollments (campaign_membership_id, channel)
  where status in ('pending', 'active', 'stopping', 'paused');

create table app.sequence_step_executions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sequence_enrollment_id uuid not null,
  campaign_version_id uuid not null,
  provider_connection_id uuid not null,
  channel app.message_channel not null,
  candidacy_id uuid not null,
  campaign_step_id uuid not null,
  message_id uuid,
  status text not null default 'scheduled',
  scheduled_for timestamptz not null,
  provider_accepted_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  provider_mapping_id uuid,
  attempt_number integer not null,
  error_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sequence_step_executions_pkey primary key (id),
  constraint sequence_step_executions_enrollment_step_attempt_key unique (
    sequence_enrollment_id,
    campaign_step_id,
    attempt_number
  ),
  constraint sequence_step_executions_status_check check (
    status in ('scheduled', 'sent', 'delivered', 'bounced', 'cancelled', 'failed')
  ),
  constraint sequence_step_executions_attempt_check check (attempt_number > 0),
  constraint sequence_step_executions_message_required_check check (
    message_id is not null
    or (provider_accepted_at is null and status not in ('sent', 'delivered', 'bounced'))
  ),
  constraint sequence_step_executions_status_timestamps_check check (
    (status = 'scheduled' and sent_at is null and delivered_at is null and failed_at is null)
    or (status = 'sent' and sent_at is not null and delivered_at is null and failed_at is null)
    or (status = 'delivered' and sent_at is not null and delivered_at is not null
      and failed_at is null)
    or (status in ('bounced', 'failed') and failed_at is not null)
    or status = 'cancelled'
  )
);

create index sequence_step_executions_status_scheduled_idx
  on app.sequence_step_executions (status, scheduled_for);
create index sequence_step_executions_enrollment_step_idx
  on app.sequence_step_executions (sequence_enrollment_id, campaign_step_id);

create table app.conversations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid,
  role_id uuid,
  candidacy_id uuid,
  campaign_id uuid,
  submission_id uuid,
  channel app.message_channel not null,
  provider_connection_id uuid not null,
  external_thread_id text,
  subject_snapshot text,
  status text not null default 'open',
  last_message_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint conversations_pkey primary key (id),
  constraint conversations_status_check check (status in ('open', 'closed', 'unmatched')),
  constraint conversations_ownership_check check (
    status = 'unmatched'
    or (company_id is not null and role_id is not null and candidacy_id is not null)
  ),
  constraint conversations_candidacy_scope_check check (
    candidacy_id is null or (company_id is not null and role_id is not null)
  ),
  constraint conversations_campaign_scope_check check (
    campaign_id is null or (company_id is not null and role_id is not null)
  ),
  constraint conversations_submission_scope_check check (
    submission_id is null
    or (company_id is not null and role_id is not null and candidacy_id is not null)
  )
);

create unique index conversations_external_thread_key
  on app.conversations (provider_connection_id, channel, external_thread_id)
  where external_thread_id is not null;
create index conversations_candidacy_channel_last_message_idx
  on app.conversations (candidacy_id, channel, last_message_at desc);

create table app.messages (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  company_id uuid,
  role_id uuid,
  candidacy_id uuid,
  person_id uuid,
  channel app.message_channel not null,
  direction app.message_direction not null,
  sender_actor_kind app.actor_kind not null,
  sender_member_id uuid,
  sender_person_id uuid,
  sender_external_actor_id uuid,
  sender_contact_method_id uuid,
  sender_sending_inbox_id uuid,
  sender_provider_connection_id uuid,
  subject text,
  body_text text not null,
  body_html text,
  external_message_id text,
  external_parent_message_id text,
  provider_connection_id uuid not null,
  provider_mapping_id uuid,
  webhook_inbox_id uuid,
  delivery_status text not null,
  accepted_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  raw_payload_retention_expires_at timestamptz,
  constraint messages_pkey primary key (id),
  constraint messages_sender_actor_check check (
    (sender_actor_kind = 'member' and sender_member_id is not null
      and sender_person_id is null and sender_external_actor_id is null
      and sender_contact_method_id is null and sender_sending_inbox_id is null
      and sender_provider_connection_id is null)
    or (sender_actor_kind = 'person' and sender_person_id is not null
      and sender_member_id is null and sender_external_actor_id is null
      and sender_sending_inbox_id is null and sender_provider_connection_id is null)
    or (sender_actor_kind = 'external_user' and sender_external_actor_id is not null
      and sender_member_id is null and sender_person_id is null
      and sender_contact_method_id is null and sender_sending_inbox_id is null
      and sender_provider_connection_id is null)
    or (sender_actor_kind = 'provider' and sender_provider_connection_id is not null
      and sender_member_id is null and sender_person_id is null
      and sender_external_actor_id is null and sender_contact_method_id is null)
    or (sender_actor_kind = 'system' and sender_member_id is null
      and sender_person_id is null and sender_external_actor_id is null
      and sender_contact_method_id is null and sender_sending_inbox_id is null
      and sender_provider_connection_id is null)
  ),
  constraint messages_sender_provider_scope_check check (
    sender_provider_connection_id is null
    or sender_provider_connection_id = provider_connection_id
  ),
  constraint messages_sender_inbox_scope_check check (
    sender_sending_inbox_id is null or company_id is not null
  ),
  constraint messages_matching_check check (
    (company_id is null and role_id is null and candidacy_id is null and person_id is null)
    or (company_id is not null and role_id is not null
      and candidacy_id is not null and person_id is not null)
  ),
  constraint messages_delivery_status_check check (
    pg_catalog.btrim(delivery_status) <> ''
  )
);

create unique index messages_external_message_key
  on app.messages (provider_connection_id, channel, external_message_id)
  where external_message_id is not null;
create index messages_conversation_occurred_idx
  on app.messages (conversation_id, occurred_at, id);
create index messages_company_role_occurred_idx
  on app.messages (company_id, role_id, occurred_at desc);
create index messages_company_person_sent_idx
  on app.messages (company_id, person_id, sent_at desc)
  where direction = 'outbound'
    and channel in ('email', 'linkedin')
    and sent_at is not null;
create index messages_candidacy_occurred_idx
  on app.messages (candidacy_id, occurred_at desc);

create table app.message_participants (
  id uuid not null default pg_catalog.gen_random_uuid(),
  message_id uuid not null,
  ordinal integer not null,
  role text not null,
  actor_kind app.actor_kind not null,
  member_id uuid,
  person_id uuid,
  external_actor_id uuid,
  contact_method_id uuid,
  sending_inbox_id uuid,
  address_snapshot text,
  display_name_snapshot text,
  constraint message_participants_pkey primary key (id),
  constraint message_participants_message_role_ordinal_key unique (
    message_id,
    role,
    ordinal
  ),
  constraint message_participants_role_check check (
    role in ('from', 'to', 'cc', 'bcc', 'author', 'channel')
  ),
  constraint message_participants_ordinal_check check (ordinal >= 0),
  constraint message_participants_actor_check check (
    (actor_kind = 'member' and member_id is not null and person_id is null
      and external_actor_id is null and contact_method_id is null
      and sending_inbox_id is null)
    or (actor_kind = 'person' and person_id is not null and member_id is null
      and external_actor_id is null and sending_inbox_id is null)
    or (actor_kind = 'external_user' and external_actor_id is not null
      and member_id is null and person_id is null and contact_method_id is null
      and sending_inbox_id is null)
    or (actor_kind = 'provider' and sending_inbox_id is not null
      and member_id is null and person_id is null and external_actor_id is null
      and contact_method_id is null)
    or (actor_kind = 'system' and member_id is null and person_id is null
      and external_actor_id is null and contact_method_id is null
      and sending_inbox_id is null)
  )
);

create table app.message_delivery_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  message_id uuid not null,
  status text not null,
  provider_connection_id uuid not null,
  external_event_id text,
  webhook_inbox_id uuid,
  failure_code text,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint message_delivery_events_pkey primary key (id),
  constraint message_delivery_events_status_check check (
    status in ('queued', 'accepted', 'sent', 'delivered', 'bounced', 'failed',
      'cancelled', 'unsubscribed')
  )
);

create unique index message_delivery_events_external_event_key
  on app.message_delivery_events (provider_connection_id, external_event_id)
  where external_event_id is not null;
create index message_delivery_events_message_occurred_idx
  on app.message_delivery_events (message_id, occurred_at, id);
create index message_delivery_events_status_occurred_idx
  on app.message_delivery_events (status, occurred_at);

create table app.replies (
  message_id uuid not null,
  campaign_id uuid,
  match_status text not null default 'unmatched',
  predicted_label app.reply_label,
  current_label app.reply_label,
  triage_status text not null default 'unread',
  classifier_ai_run_id uuid,
  lock_version bigint not null default 0,
  received_at timestamptz not null,
  first_opened_at timestamptz,
  handled_at timestamptz,
  handled_by_member_id uuid,
  last_activity_at timestamptz not null,
  constraint replies_pkey primary key (message_id),
  constraint replies_match_status_check check (
    match_status in ('matched', 'unmatched', 'manually_matched')
  ),
  constraint replies_triage_status_check check (
    triage_status in ('unread', 'open', 'handled', 'manual')
  ),
  constraint replies_lock_version_check check (lock_version >= 0),
  constraint replies_handled_check check (
    (triage_status = 'handled' and handled_at is not null and handled_by_member_id is not null)
    or triage_status <> 'handled'
  ),
  constraint replies_activity_check check (last_activity_at >= received_at)
);

create index replies_label_status_activity_idx
  on app.replies (current_label, triage_status, last_activity_at desc);
create index replies_match_received_idx
  on app.replies (match_status, received_at desc);
create index replies_campaign_received_idx
  on app.replies (campaign_id, received_at desc);

create table app.reply_label_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  reply_message_id uuid not null,
  from_label app.reply_label,
  to_label app.reply_label not null,
  source text not null,
  ai_run_id uuid,
  member_id uuid,
  reason text,
  occurred_at timestamptz not null,
  constraint reply_label_events_pkey primary key (id),
  constraint reply_label_events_source_check check (source in ('ai', 'member')),
  constraint reply_label_events_actor_check check (
    (source = 'ai' and ai_run_id is not null and member_id is null)
    or (source = 'member' and member_id is not null and ai_run_id is null)
  )
);

create table app.triage_edge_cases (
  id uuid not null default pg_catalog.gen_random_uuid(),
  reply_message_id uuid not null,
  candidacy_id uuid,
  type text not null,
  status text not null default 'open',
  details_json jsonb not null,
  resolution_json jsonb,
  assigned_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  resolved_at timestamptz,
  constraint triage_edge_cases_pkey primary key (id),
  constraint triage_edge_cases_type_check check (
    type in ('out_of_office', 'alternate_email', 'unmatched_linkedin',
      'restart_sequence', 'other')
  ),
  constraint triage_edge_cases_status_check check (
    status in ('open', 'resolved', 'dismissed')
  ),
  constraint triage_edge_cases_resolution_check check (
    (status = 'open' and resolved_at is null)
    or (status in ('resolved', 'dismissed') and resolved_at is not null)
  )
);

create index triage_edge_cases_status_type_created_idx
  on app.triage_edge_cases (status, type, created_at);

create table app.message_drafts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  kind text not null,
  company_id uuid not null,
  role_id uuid not null,
  candidacy_id uuid not null,
  conversation_id uuid,
  submission_id uuid,
  channel app.message_channel not null,
  subject text,
  body_text text not null,
  status text not null default 'suggested',
  ai_run_id uuid,
  created_by_actor_kind app.actor_kind not null,
  created_by_member_id uuid,
  edited_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  edited_at timestamptz,
  sent_message_id uuid,
  constraint message_drafts_pkey primary key (id),
  constraint message_drafts_kind_check check (
    kind in ('candidate_reply', 'submission_note', 'intro_email', 'client_chase')
  ),
  constraint message_drafts_status_check check (
    status in ('suggested', 'edited', 'approved', 'sent', 'discarded')
  ),
  constraint message_drafts_creator_check check (
    (created_by_actor_kind = 'member' and created_by_member_id is not null)
    or (created_by_actor_kind = 'system' and ai_run_id is not null
      and created_by_member_id is null)
  ),
  constraint message_drafts_sent_check check (
    (status = 'sent' and sent_message_id is not null)
    or (status <> 'sent' and sent_message_id is null)
  ),
  constraint message_drafts_body_check check (pg_catalog.btrim(body_text) <> '')
);

create table app.message_draft_sources (
  message_draft_id uuid not null,
  ordinal integer not null,
  source_type text not null,
  source_id uuid not null,
  content_checksum text not null,
  display_label text not null,
  constraint message_draft_sources_pkey primary key (message_draft_id, ordinal),
  constraint message_draft_sources_type_check check (
    source_type in ('profile_snapshot', 'message', 'role_brain_version',
      'company_brain_version')
  ),
  constraint message_draft_sources_ordinal_check check (ordinal >= 0)
);

create table app.submissions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  candidacy_id uuid not null,
  attempt_number smallint not null,
  role_id uuid not null,
  company_id uuid not null,
  review_mode text not null,
  role_brain_version_id uuid not null,
  status app.submission_status not null default 'draft',
  note_text text not null,
  source_draft_id uuid,
  slack_channel_id uuid,
  slack_conversation_id uuid,
  slack_message_external_id text,
  submitted_by_member_id uuid not null,
  post_requested_at timestamptz not null,
  posted_at timestamptz,
  decided_at timestamptz,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint submissions_pkey primary key (id),
  constraint submissions_candidacy_attempt_key unique (candidacy_id, attempt_number),
  constraint submissions_id_role_company_key unique (id, role_id, company_id),
  constraint submissions_attempt_check check (attempt_number > 0),
  constraint submissions_review_mode_check check (review_mode in ('required', 'bypassed')),
  constraint submissions_note_check check (pg_catalog.btrim(note_text) <> ''),
  constraint submissions_lock_version_check check (lock_version >= 0),
  constraint submissions_posted_check check (
    status not in ('pending', 'approved', 'passed')
    or (posted_at is not null and slack_channel_id is not null
      and slack_conversation_id is not null and slack_message_external_id is not null)
  ),
  constraint submissions_decided_check check (
    (status in ('approved', 'passed', 'bypassed') and decided_at is not null)
    or status in ('draft', 'posting', 'pending', 'post_failed')
  )
);

create unique index submissions_one_open_post_idx
  on app.submissions (candidacy_id)
  where status in ('posting', 'pending');
create index submissions_role_post_requested_idx
  on app.submissions (role_id, post_requested_at);
create index submissions_pending_posted_idx
  on app.submissions (role_id, posted_at)
  where status = 'pending';

create table app.submission_decisions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  submission_id uuid not null,
  decision text not null,
  decision_source text not null,
  note_text text,
  feedback_event_id uuid,
  actor_kind app.actor_kind not null,
  actor_member_id uuid,
  actor_person_id uuid,
  external_actor_id uuid,
  actor_provider_connection_id uuid,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  slack_interaction_id text,
  constraint submission_decisions_pkey primary key (id),
  constraint submission_decisions_submission_id_key unique (submission_id),
  constraint submission_decisions_slack_interaction_key unique (slack_interaction_id),
  constraint submission_decisions_decision_check check (
    decision in ('approve', 'pass', 'bypass')
  ),
  constraint submission_decisions_source_check check (
    decision_source in ('client', 'member_override', 'system_bypass')
  ),
  constraint submission_decisions_source_actor_decision_check check (
    (decision_source = 'client' and actor_kind = 'external_user'
      and decision in ('approve', 'pass'))
    or (decision_source = 'member_override' and actor_kind = 'member'
      and decision in ('approve', 'pass'))
    or (decision_source = 'system_bypass' and actor_kind = 'system'
      and decision = 'bypass')
  ),
  constraint submission_decisions_pass_feedback_check check (
    decision <> 'pass' or feedback_event_id is not null
  ),
  constraint submission_decisions_actor_check check (
    (actor_kind = 'member' and actor_member_id is not null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'person' and actor_person_id is not null
      and actor_member_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'external_user' and external_actor_id is not null
      and actor_member_id is null and actor_person_id is null
      and actor_provider_connection_id is null)
    or (actor_kind = 'provider' and actor_provider_connection_id is not null
      and actor_member_id is null and actor_person_id is null
      and external_actor_id is null)
    or (actor_kind = 'system' and actor_member_id is null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null)
  )
);

create table app.operator_tasks (
  id uuid not null default pg_catalog.gen_random_uuid(),
  type text not null,
  assigned_member_id uuid,
  company_id uuid,
  role_id uuid,
  role_request_id uuid,
  candidacy_id uuid,
  submission_id uuid,
  message_draft_id uuid,
  status text not null default 'open',
  due_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  dedupe_key text not null,
  constraint operator_tasks_pkey primary key (id),
  constraint operator_tasks_type_check check (
    type in ('role_request_alert', 'post_approval_intro', 'pending_client_chase',
      'manual_triage', 'provider_failure')
  ),
  constraint operator_tasks_status_check check (
    status in ('open', 'completed', 'dismissed')
  ),
  constraint operator_tasks_completion_check check (
    (status = 'open' and completed_at is null)
    or (status in ('completed', 'dismissed') and completed_at is not null)
  ),
  constraint operator_tasks_role_request_check check (
    type <> 'role_request_alert' or role_request_id is not null
  ),
  constraint operator_tasks_dedupe_key_check check (
    pg_catalog.btrim(dedupe_key) <> ''
  )
);

create unique index operator_tasks_active_dedupe_key
  on app.operator_tasks (dedupe_key)
  where status = 'open';
create index operator_tasks_assignee_status_due_idx
  on app.operator_tasks (assigned_member_id, status, due_at);

create table app.provider_connections (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider text not null,
  scope_type text not null,
  scope_key text not null,
  company_id uuid,
  display_name text not null,
  status app.connection_status not null default 'pending',
  credential_secret_ref text,
  config_json jsonb not null,
  capabilities_json jsonb not null,
  connected_at timestamptz,
  last_health_check_at timestamptz,
  last_error_code text,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  revoked_at timestamptz,
  constraint provider_connections_pkey primary key (id),
  constraint provider_connections_provider_scope_key unique (
    provider,
    scope_type,
    scope_key
  ),
  constraint provider_connections_provider_check check (
    provider in ('slack', 'crust', 'instantly', 'heyreach', 'clay', 'openai', 'granola')
  ),
  constraint provider_connections_scope_type_check check (
    scope_type in ('global', 'company', 'workspace')
  ),
  constraint provider_connections_scope_key_check check (
    pg_catalog.btrim(scope_key) <> ''
  ),
  constraint provider_connections_scope_ownership_check check (
    (scope_type = 'global' and company_id is null and scope_key = 'global')
    or (scope_type = 'company' and company_id is not null
      and scope_key = company_id::text)
    or scope_type = 'workspace'
  ),
  constraint provider_connections_status_timestamps_check check (
    (status = 'connected' and connected_at is not null and revoked_at is null)
    or (status = 'revoked' and revoked_at is not null)
    or status in ('pending', 'degraded', 'disconnected')
  ),
  constraint provider_connections_display_name_check check (
    pg_catalog.btrim(display_name) <> ''
  )
);

-- scope_key is nonsecret and makes global, Company, and provider-workspace
-- connection uniqueness enforceable without parsing provider configuration JSON.

create table app.slack_installations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider text not null default 'slack',
  installation_type text not null,
  app_id text not null,
  enterprise_id text,
  team_id text,
  team_name text,
  bot_user_id text not null,
  installer_external_user_id text,
  granted_scopes_json jsonb not null,
  status app.connection_status not null default 'pending',
  installed_at timestamptz,
  last_verified_at timestamptz,
  revoked_at timestamptz,
  constraint slack_installations_pkey primary key (id),
  constraint slack_installations_app_enterprise_team_key unique nulls not distinct (
    app_id,
    enterprise_id,
    team_id
  ),
  constraint slack_installations_type_check check (
    installation_type in ('provena_workspace', 'client_workspace')
  ),
  constraint slack_installations_provider_check check (provider = 'slack'),
  constraint slack_installations_workspace_check check (
    pg_catalog.num_nonnulls(enterprise_id, team_id) >= 1
  ),
  constraint slack_installations_status_check check (
    (status = 'connected' and installed_at is not null and revoked_at is null)
    or (status = 'revoked' and revoked_at is not null)
    or status in ('pending', 'degraded', 'disconnected')
  )
);

create table app.slack_channels (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  slack_installation_id uuid not null,
  channel_id text not null,
  channel_name text,
  is_slack_connect boolean not null default false,
  remote_team_ids_json jsonb not null,
  status app.connection_status not null default 'pending',
  bot_membership_verified_at timestamptz,
  last_event_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint slack_channels_pkey primary key (id),
  constraint slack_channels_installation_channel_key unique (
    slack_installation_id,
    channel_id
  ),
  constraint slack_channels_id_company_key unique (id, company_id),
  constraint slack_channels_channel_id_check check (
    pg_catalog.btrim(channel_id) <> ''
  )
);

create index slack_channels_company_status_idx
  on app.slack_channels (company_id, status);

create table app.provider_object_mappings (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  object_type text not null,
  internal_type text not null,
  internal_id uuid not null,
  external_id text not null,
  external_parent_id text,
  metadata_json jsonb not null,
  first_seen_at timestamptz not null,
  last_synced_at timestamptz,
  deleted_at timestamptz,
  constraint provider_object_mappings_pkey primary key (id),
  constraint provider_object_mappings_external_key unique (
    provider_connection_id,
    object_type,
    external_id
  ),
  constraint provider_object_mappings_internal_key unique (
    provider_connection_id,
    internal_type,
    internal_id,
    object_type
  ),
  constraint provider_object_mappings_types_check check (
    pg_catalog.btrim(object_type) <> '' and pg_catalog.btrim(internal_type) <> ''
  ),
  constraint provider_object_mappings_external_id_check check (
    pg_catalog.btrim(external_id) <> ''
  )
);

create table app.integration_sync_cursors (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  resource_type text not null,
  cursor_json jsonb,
  watermark_at timestamptz,
  last_started_at timestamptz,
  last_succeeded_at timestamptz,
  last_error_code text,
  lease_owner text,
  lease_expires_at timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint integration_sync_cursors_pkey primary key (id),
  constraint integration_sync_cursors_connection_resource_key unique (
    provider_connection_id,
    resource_type
  ),
  constraint integration_sync_cursors_resource_type_check check (
    pg_catalog.btrim(resource_type) <> ''
  ),
  constraint integration_sync_cursors_lease_check check (
    (lease_owner is null and lease_expires_at is null)
    or (lease_owner is not null and lease_expires_at is not null)
  )
);

create table app.oauth_states (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider text not null,
  state_hash text not null,
  pkce_verifier_ciphertext_or_secret_ref text,
  initiated_by_member_id uuid not null,
  return_path text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  constraint oauth_states_pkey primary key (id),
  constraint oauth_states_state_hash_key unique (state_hash),
  constraint oauth_states_provider_check check (
    provider in ('slack', 'crust', 'instantly', 'heyreach', 'clay', 'openai', 'granola')
  ),
  constraint oauth_states_expiry_check check (expires_at > created_at),
  constraint oauth_states_return_path_check check (
    return_path ~ '^/' and return_path !~ '^//'
  ),
  constraint oauth_states_state_hash_check check (
    pg_catalog.btrim(state_hash) <> ''
  )
);

create index oauth_states_expires_at_idx on app.oauth_states (expires_at);

create table app.webhook_dedupe_keys (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  event_type text not null,
  payload_sha256 text not null,
  dedupe_key text not null,
  expires_at timestamptz not null,
  latest_webhook_inbox_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint webhook_dedupe_keys_pkey primary key (id),
  constraint webhook_dedupe_keys_connection_key unique (
    provider_connection_id,
    dedupe_key
  ),
  constraint webhook_dedupe_keys_id_connection_key unique (
    id,
    provider_connection_id
  ),
  constraint webhook_dedupe_keys_sha256_check check (
    payload_sha256 ~ '^[0-9a-f]{64}$'
  ),
  constraint webhook_dedupe_keys_dedupe_key_check check (
    pg_catalog.btrim(dedupe_key) <> ''
  ),
  constraint webhook_dedupe_keys_expiry_check check (expires_at > created_at)
);

create index webhook_dedupe_keys_expires_at_idx
  on app.webhook_dedupe_keys (expires_at);

create table app.webhook_inbox (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider text not null,
  external_event_id text,
  webhook_dedupe_key_id uuid,
  event_type text not null,
  payload_json jsonb not null,
  payload_sha256 text not null,
  signature_verified_at timestamptz not null,
  received_at timestamptz not null,
  status app.work_status not null default 'pending',
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null,
  last_attempt_at timestamptz,
  claimed_by text,
  claim_token uuid,
  lease_expires_at timestamptz,
  processed_at timestamptz,
  last_error_code text,
  retention_expires_at timestamptz not null,
  correlation_id uuid not null,
  constraint webhook_inbox_pkey primary key (id),
  constraint webhook_inbox_id_connection_key unique (id, provider_connection_id),
  constraint webhook_inbox_sha256_check check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  constraint webhook_inbox_identity_check check (
    pg_catalog.num_nonnulls(external_event_id, webhook_dedupe_key_id) = 1
  ),
  constraint webhook_inbox_attempt_count_check check (attempt_count >= 0),
  constraint webhook_inbox_claim_check check (
    (claimed_by is null and claim_token is null and lease_expires_at is null)
    or (claimed_by is not null and claim_token is not null and lease_expires_at is not null)
  ),
  constraint webhook_inbox_retention_check check (retention_expires_at > received_at),
  constraint webhook_inbox_processed_check check (
    (status = 'succeeded' and processed_at is not null)
    or status <> 'succeeded'
  )
);

create unique index webhook_inbox_external_event_key
  on app.webhook_inbox (provider_connection_id, external_event_id)
  where external_event_id is not null;
create index webhook_inbox_status_next_attempt_idx
  on app.webhook_inbox (status, next_attempt_at);
create index webhook_inbox_lease_expires_idx
  on app.webhook_inbox (lease_expires_at);
create index webhook_inbox_provider_received_idx
  on app.webhook_inbox (provider, received_at desc);

create table app.outbox_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  aggregate_type text not null,
  aggregate_id uuid not null,
  event_type text not null,
  payload_json jsonb not null,
  payload_schema_version integer not null,
  idempotency_key text not null,
  correlation_id uuid not null,
  causation_id uuid,
  status app.work_status not null default 'pending',
  first_eligible_at timestamptz not null default pg_catalog.transaction_timestamp(),
  available_at timestamptz not null default pg_catalog.transaction_timestamp(),
  published_at timestamptz,
  attempt_count integer not null default 0,
  last_attempt_at timestamptz,
  claimed_by text,
  claim_token uuid,
  lease_expires_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint outbox_events_pkey primary key (id),
  constraint outbox_events_idempotency_key unique (idempotency_key),
  constraint outbox_events_payload_schema_check check (payload_schema_version > 0),
  constraint outbox_events_attempt_count_check check (attempt_count >= 0),
  constraint outbox_events_eligibility_check check (
    first_eligible_at <= available_at
  ),
  constraint outbox_events_claim_check check (
    (claimed_by is null and claim_token is null and lease_expires_at is null)
    or (claimed_by is not null and claim_token is not null and lease_expires_at is not null)
  ),
  constraint outbox_events_published_check check (
    (status = 'succeeded') = (published_at is not null)
  ),
  constraint outbox_events_terminal_claim_check check (
    status not in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
    or (claimed_by is null and claim_token is null and lease_expires_at is null)
  ),
  constraint outbox_events_idempotency_check check (
    pg_catalog.btrim(idempotency_key) <> ''
  )
);

create index outbox_events_dispatch_idx
  on app.outbox_events (status, available_at, created_at);
create index outbox_events_status_first_eligible_idx
  on app.outbox_events (status, first_eligible_at);
create index outbox_events_lease_expires_idx
  on app.outbox_events (lease_expires_at);

create table app.idempotency_records (
  id uuid not null default pg_catalog.gen_random_uuid(),
  scope text not null,
  idempotency_key text not null,
  request_hash text not null,
  status text not null default 'processing',
  resource_type text,
  resource_id uuid,
  response_json jsonb,
  started_at timestamptz not null,
  completed_at timestamptz,
  expires_at timestamptz not null,
  constraint idempotency_records_pkey primary key (id),
  constraint idempotency_records_scope_key unique (scope, idempotency_key),
  constraint idempotency_records_status_check check (
    status in ('processing', 'completed', 'failed')
  ),
  constraint idempotency_records_completion_check check (
    (status = 'processing' and completed_at is null)
    or (status in ('completed', 'failed') and completed_at is not null)
  ),
  constraint idempotency_records_resource_check check (
    (resource_type is null and resource_id is null)
    or (resource_type is not null and resource_id is not null)
  ),
  constraint idempotency_records_expiry_check check (expires_at > started_at),
  constraint idempotency_records_key_check check (
    pg_catalog.btrim(scope) <> '' and pg_catalog.btrim(idempotency_key) <> ''
  )
);

create table app.job_runs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  job_type text not null,
  workload_lane text not null,
  subject_type text not null,
  subject_id uuid not null,
  inngest_run_id text,
  status app.work_status not null default 'pending',
  attempt_number integer not null,
  idempotency_key text not null,
  input_json jsonb not null,
  output_summary_json jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  heartbeat_at timestamptz,
  error_code text,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint job_runs_pkey primary key (id),
  constraint job_runs_job_idempotency_attempt_key unique (
    job_type,
    idempotency_key,
    attempt_number
  ),
  constraint job_runs_workload_lane_check check (
    workload_lane in ('interactive', 'bulk', 'integration', 'recovery')
  ),
  constraint job_runs_attempt_check check (attempt_number > 0),
  constraint job_runs_completion_check check (
    (status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') and completed_at is not null)
    or (status in ('pending', 'processing') and completed_at is null)
  ),
  constraint job_runs_keys_check check (
    pg_catalog.btrim(job_type) <> ''
    and pg_catalog.btrim(subject_type) <> ''
    and pg_catalog.btrim(idempotency_key) <> ''
  )
);

create index job_runs_status_heartbeat_idx on app.job_runs (status, heartbeat_at);
create index job_runs_lane_status_created_idx
  on app.job_runs (workload_lane, status, created_at);
create index job_runs_subject_created_idx
  on app.job_runs (subject_type, subject_id, created_at desc);

alter table app.ai_prompt_versions
  add constraint ai_prompt_versions_id_provider_key unique (id, provider);
alter table app.company_brain_items
  add constraint company_brain_items_id_version_key unique (
    id,
    company_brain_version_id
  );
alter table app.person_profile_snapshots
  add constraint person_profile_snapshots_id_person_key unique (id, person_id);
alter table app.sourcing_runs
  add constraint sourcing_runs_id_role_key unique (id, role_id);
alter table app.sourcing_runs
  add constraint sourcing_runs_id_role_strategy_key unique (
    id,
    role_id,
    strategy_version_id
  );
alter table app.strategy_criteria
  add constraint strategy_criteria_id_strategy_key unique (id, strategy_version_id);
alter table app.contact_methods
  add constraint contact_methods_id_person_key unique (id, person_id);
alter table app.feedback_events
  add constraint feedback_events_id_submission_key unique (id, submission_id);
alter table app.feedback_events
  add constraint feedback_events_id_candidacy_key unique (id, candidacy_id);
alter table app.candidacies
  add constraint candidacies_id_person_key unique (id, person_id);
alter table app.candidacies
  add constraint candidacies_id_role_person_key unique (id, role_id, person_id);
alter table app.sourcing_run_results
  add constraint sourcing_run_results_id_role_person_key unique (id, role_id, person_id);
alter table app.sourcing_run_results
  add constraint sourcing_run_results_id_candidacy_key unique (id, candidacy_id);
alter table app.sourcing_run_results
  add constraint sourcing_run_results_id_provenance_key unique (
    id,
    role_id,
    person_id,
    profile_snapshot_id,
    strategy_version_id
  );
alter table app.candidate_evaluations
  add constraint candidate_evaluations_id_role_person_key unique (id, role_id, person_id);
alter table app.candidate_evaluations
  add constraint candidate_evaluations_id_candidacy_key unique (id, candidacy_id);
alter table app.candidate_evaluations
  add constraint candidate_evaluations_id_strategy_key unique (id, strategy_version_id);
alter table app.contact_safety_checks
  add constraint contact_safety_checks_id_role_person_key unique (id, role_id, person_id);
alter table app.file_artifacts
  add constraint file_artifacts_id_company_key unique (id, company_id);
alter table app.file_artifacts
  add constraint file_artifacts_id_company_role_key unique (id, company_id, role_id);
alter table app.exports
  add constraint exports_id_campaign_key unique (id, campaign_id);
alter table app.sending_domains
  add constraint sending_domains_id_company_key unique (id, company_id);
alter table app.sending_inboxes
  add constraint sending_inboxes_id_company_connection_key unique (
    id,
    company_id,
    provider_connection_id
  );
alter table app.campaigns
  add constraint campaigns_id_role_key unique (id, role_id);
alter table app.campaigns
  add constraint campaigns_id_company_key unique (id, company_id);
alter table app.campaigns
  add constraint campaigns_id_role_company_key unique (id, role_id, company_id);
alter table app.campaign_versions
  add constraint campaign_versions_id_campaign_company_key unique (
    id,
    campaign_id,
    company_id
  );
alter table app.campaign_steps
  add constraint campaign_steps_id_version_key unique (id, campaign_version_id);
alter table app.campaign_publication_batches
  add constraint campaign_publication_batches_id_campaign_key unique (id, campaign_id);
alter table app.campaign_publication_batches
  add constraint campaign_publication_batches_id_campaign_version_key unique (
    id,
    campaign_id,
    campaign_version_id
  );
alter table app.campaign_memberships
  add constraint campaign_memberships_id_enrollment_scope_key unique (
    id,
    campaign_version_id,
    candidacy_id,
    person_id
  );
alter table app.campaign_memberships
  add constraint campaign_memberships_id_selected_contact_key unique (
    id,
    selected_contact_method_id
  );
alter table app.campaign_memberships
  add constraint campaign_memberships_id_campaign_candidacy_key unique (
    id,
    campaign_id,
    candidacy_id
  );
alter table app.campaign_memberships
  add constraint campaign_memberships_id_candidacy_person_key unique (
    id,
    candidacy_id,
    person_id
  );
alter table app.sequence_enrollments
  add constraint sequence_enrollments_id_execution_scope_key unique (
    id,
    campaign_version_id,
    provider_connection_id,
    channel,
    candidacy_id
  );
alter table app.conversations
  add constraint conversations_id_channel_key unique (
    id,
    channel,
    provider_connection_id
  );
alter table app.conversations
  add constraint conversations_id_scope_key unique (
    id,
    company_id,
    role_id,
    candidacy_id
  );
alter table app.conversations
  add constraint conversations_id_draft_scope_key unique (
    id,
    company_id,
    role_id,
    candidacy_id,
    channel
  );
alter table app.messages
  add constraint messages_id_company_person_key unique (id, company_id, person_id);
alter table app.messages
  add constraint messages_id_connection_key unique (id, provider_connection_id);
alter table app.messages
  add constraint messages_id_execution_scope_key unique (
    id,
    provider_connection_id,
    channel,
    candidacy_id
  );
alter table app.messages
  add constraint messages_id_draft_scope_key unique (
    id,
    company_id,
    role_id,
    candidacy_id,
    channel
  );
alter table app.message_drafts
  add constraint message_drafts_id_scope_key unique (
    id,
    company_id,
    role_id,
    candidacy_id
  );
alter table app.submissions
  add constraint submissions_id_scope_key unique (
    id,
    company_id,
    role_id,
    candidacy_id
  );
alter table app.provider_object_mappings
  add constraint provider_object_mappings_id_connection_key unique (
    id,
    provider_connection_id
  );
alter table app.provider_connections
  add constraint provider_connections_id_provider_key unique (id, provider);

alter table app.members
  add constraint members_added_by_member_id_fkey
  foreign key (added_by_member_id) references app.members (id) on delete restrict;
alter table app.members
  add constraint members_revoked_by_member_id_fkey
  foreign key (revoked_by_member_id) references app.members (id) on delete restrict;

alter table app.external_actors
  add constraint external_actors_provider_connection_fkey
  foreign key (provider_connection_id, provider)
  references app.provider_connections (id, provider) on delete restrict;

alter table app.audit_events
  add constraint audit_events_member_id_fkey
  foreign key (member_id) references app.members (id) on delete restrict;
alter table app.audit_events
  add constraint audit_events_actor_person_id_fkey
  foreign key (actor_person_id) references app.people (id) on delete restrict;
alter table app.audit_events
  add constraint audit_events_external_actor_id_fkey
  foreign key (external_actor_id) references app.external_actors (id) on delete restrict;
alter table app.audit_events
  add constraint audit_events_actor_provider_connection_id_fkey
  foreign key (actor_provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.operator_activity_intervals
  add constraint operator_activity_intervals_member_id_fkey
  foreign key (member_id) references app.members (id) on delete restrict;
alter table app.operator_activity_intervals
  add constraint operator_activity_intervals_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.operator_activity_intervals
  add constraint operator_activity_intervals_candidacy_id_fkey
  foreign key (candidacy_id) references app.candidacies (id) on delete restrict;

alter table app.role_requests
  add constraint role_requests_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.role_requests
  add constraint role_requests_slack_channel_id_fkey
  foreign key (slack_channel_id, company_id)
  references app.slack_channels (id, company_id) on delete restrict;
alter table app.role_requests
  add constraint role_requests_requested_by_external_actor_id_fkey
  foreign key (requested_by_external_actor_id)
  references app.external_actors (id) on delete restrict;
alter table app.role_requests
  add constraint role_requests_converted_role_id_fkey
  foreign key (company_id, converted_role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.role_requests
  add constraint role_requests_assigned_member_id_fkey
  foreign key (assigned_member_id) references app.members (id) on delete restrict;

alter table app.companies
  add constraint companies_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.roles
  add constraint roles_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.roles
  add constraint roles_slack_channel_company_fkey
  foreign key (slack_channel_id, company_id)
  references app.slack_channels (id, company_id) on delete restrict;
alter table app.roles
  add constraint roles_assigned_member_id_fkey
  foreign key (assigned_member_id) references app.members (id) on delete restrict;
alter table app.roles
  add constraint roles_current_job_description_fkey
  foreign key (current_job_description_id, id)
  references app.job_description_versions (id, role_id)
  on delete restrict deferrable initially deferred;
alter table app.roles
  add constraint roles_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.role_target_events
  add constraint role_target_events_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.role_target_events
  add constraint role_target_events_actor_member_id_fkey
  foreign key (actor_member_id) references app.members (id) on delete restrict;

alter table app.job_description_versions
  add constraint job_description_versions_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.job_description_versions
  add constraint job_description_versions_file_artifact_id_fkey
  foreign key (file_artifact_id) references app.file_artifacts (id) on delete restrict;
alter table app.job_description_versions
  add constraint job_description_versions_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.intake_transcripts
  add constraint intake_transcripts_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.intake_transcripts
  add constraint intake_transcripts_file_artifact_id_fkey
  foreign key (file_artifact_id) references app.file_artifacts (id) on delete restrict;
alter table app.intake_transcripts
  add constraint intake_transcripts_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.transcript_lines
  add constraint transcript_lines_transcript_id_fkey
  foreign key (transcript_id) references app.intake_transcripts (id) on delete restrict;

alter table app.file_artifacts
  add constraint file_artifacts_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.file_artifacts
  add constraint file_artifacts_role_id_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.file_artifacts
  add constraint file_artifacts_uploaded_by_member_id_fkey
  foreign key (uploaded_by_member_id) references app.members (id) on delete restrict;

alter table app.imports
  add constraint imports_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.imports
  add constraint imports_role_id_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.imports
  add constraint imports_file_artifact_id_fkey
  foreign key (file_artifact_id, company_id)
  references app.file_artifacts (id, company_id) on delete restrict;
alter table app.imports
  add constraint imports_file_artifact_role_fkey
  foreign key (file_artifact_id, company_id, role_id)
  references app.file_artifacts (id, company_id, role_id) on delete restrict;
alter table app.imports
  add constraint imports_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.import_rows
  add constraint import_rows_import_id_fkey
  foreign key (import_id) references app.imports (id) on delete restrict;
alter table app.import_rows
  add constraint import_rows_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.import_rows
  add constraint import_rows_candidacy_id_fkey
  foreign key (candidacy_id) references app.candidacies (id) on delete restrict;
alter table app.import_rows
  add constraint import_rows_suppression_id_fkey
  foreign key (suppression_id) references app.company_suppressions (id) on delete restrict;

alter table app.exports
  add constraint exports_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.exports
  add constraint exports_role_id_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.exports
  add constraint exports_campaign_id_fkey
  foreign key (campaign_id, role_id, company_id)
  references app.campaigns (id, role_id, company_id) on delete restrict;
alter table app.exports
  add constraint exports_file_artifact_id_fkey
  foreign key (file_artifact_id, company_id, role_id)
  references app.file_artifacts (id, company_id, role_id) on delete restrict;
alter table app.exports
  add constraint exports_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.export_rows
  add constraint export_rows_export_id_fkey
  foreign key (export_id, campaign_id)
  references app.exports (id, campaign_id) on delete restrict;
alter table app.export_rows
  add constraint export_rows_candidacy_id_fkey
  foreign key (candidacy_id) references app.candidacies (id) on delete restrict;
alter table app.export_rows
  add constraint export_rows_campaign_membership_id_fkey
  foreign key (campaign_membership_id, campaign_id, candidacy_id)
  references app.campaign_memberships (id, campaign_id, candidacy_id)
  on delete restrict;

alter table app.company_brains
  add constraint company_brains_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.company_brains
  add constraint company_brains_current_version_fkey
  foreign key (current_version_id, id)
  references app.company_brain_versions (id, company_brain_id)
  on delete restrict deferrable initially deferred;

alter table app.company_brain_versions
  add constraint company_brain_versions_company_brain_id_fkey
  foreign key (company_brain_id) references app.company_brains (id) on delete restrict;
alter table app.company_brain_versions
  add constraint company_brain_versions_parent_version_fkey
  foreign key (parent_version_id, company_brain_id)
  references app.company_brain_versions (id, company_brain_id) on delete restrict;
alter table app.company_brain_versions
  add constraint company_brain_versions_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.company_brain_versions
  add constraint company_brain_versions_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.company_brain_items
  add constraint company_brain_items_version_id_fkey
  foreign key (company_brain_version_id)
  references app.company_brain_versions (id) on delete restrict;

alter table app.company_brain_sources
  add constraint company_brain_sources_version_id_fkey
  foreign key (company_brain_version_id)
  references app.company_brain_versions (id) on delete restrict;
alter table app.company_brain_sources
  add constraint company_brain_sources_item_version_fkey
  foreign key (company_brain_item_id, company_brain_version_id)
  references app.company_brain_items (id, company_brain_version_id) on delete restrict;

alter table app.role_brains
  add constraint role_brains_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.role_brains
  add constraint role_brains_current_version_fkey
  foreign key (current_version_id, id)
  references app.role_brain_versions (id, role_brain_id)
  on delete restrict deferrable initially deferred;
alter table app.role_brains
  add constraint role_brains_latest_approved_version_fkey
  foreign key (latest_approved_version_id, id)
  references app.role_brain_versions (id, role_brain_id)
  on delete restrict deferrable initially deferred;

alter table app.role_brain_versions
  add constraint role_brain_versions_role_brain_id_fkey
  foreign key (role_brain_id) references app.role_brains (id) on delete restrict;
alter table app.role_brain_versions
  add constraint role_brain_versions_parent_version_fkey
  foreign key (parent_version_id, role_brain_id)
  references app.role_brain_versions (id, role_brain_id) on delete restrict;
alter table app.role_brain_versions
  add constraint role_brain_versions_transcript_id_fkey
  foreign key (transcript_id) references app.intake_transcripts (id) on delete restrict;
alter table app.role_brain_versions
  add constraint role_brain_versions_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.role_brain_versions
  add constraint role_brain_versions_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.role_brain_items
  add constraint role_brain_items_version_id_fkey
  foreign key (role_brain_version_id)
  references app.role_brain_versions (id) on delete restrict;
alter table app.role_brain_items
  add constraint role_brain_items_parent_item_id_fkey
  foreign key (parent_item_id) references app.role_brain_items (id) on delete restrict;
alter table app.role_brain_items
  add constraint role_brain_items_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.role_brain_item_evidence
  add constraint role_brain_item_evidence_item_id_fkey
  foreign key (role_brain_item_id) references app.role_brain_items (id) on delete restrict;
alter table app.role_brain_item_evidence
  add constraint role_brain_item_evidence_transcript_line_id_fkey
  foreign key (transcript_line_id) references app.transcript_lines (id) on delete restrict;

alter table app.role_brain_approvals
  add constraint role_brain_approvals_version_id_fkey
  foreign key (role_brain_version_id)
  references app.role_brain_versions (id) on delete restrict;
alter table app.role_brain_approvals
  add constraint role_brain_approvals_approved_by_member_id_fkey
  foreign key (approved_by_member_id) references app.members (id) on delete restrict;

alter table app.ai_runs
  add constraint ai_runs_prompt_version_provider_fkey
  foreign key (prompt_version_id, provider)
  references app.ai_prompt_versions (id, provider) on delete restrict;

alter table app.ai_run_sources
  add constraint ai_run_sources_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;

alter table app.strategies
  add constraint strategies_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.strategies
  add constraint strategies_current_version_fkey
  foreign key (current_version_id, id)
  references app.strategy_versions (id, strategy_id)
  on delete restrict deferrable initially deferred;
alter table app.strategies
  add constraint strategies_latest_approved_version_fkey
  foreign key (latest_approved_version_id, id)
  references app.strategy_versions (id, strategy_id)
  on delete restrict deferrable initially deferred;

alter table app.strategy_versions
  add constraint strategy_versions_strategy_id_fkey
  foreign key (strategy_id) references app.strategies (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_parent_version_fkey
  foreign key (parent_version_id, strategy_id)
  references app.strategy_versions (id, strategy_id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_role_brain_version_id_fkey
  foreign key (role_brain_version_id)
  references app.role_brain_versions (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_company_brain_version_id_fkey
  foreign key (company_brain_version_id)
  references app.company_brain_versions (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_criteria
  add constraint strategy_criteria_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;

alter table app.strategy_approvals
  add constraint strategy_approvals_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;
alter table app.strategy_approvals
  add constraint strategy_approvals_approved_by_member_id_fkey
  foreign key (approved_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_triggering_run_id_fkey
  foreign key (triggering_run_id) references app.sourcing_runs (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_base_version_id_fkey
  foreign key (base_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_result_version_id_fkey
  foreign key (result_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_acted_by_member_id_fkey
  foreign key (acted_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_after_run_id_fkey
  foreign key (after_sourcing_run_id) references app.sourcing_runs (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_base_version_id_fkey
  foreign key (base_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_result_version_id_fkey
  foreign key (result_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_acted_by_member_id_fkey
  foreign key (acted_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_feedback_review_inputs
  add constraint strategy_feedback_review_inputs_review_id_fkey
  foreign key (strategy_feedback_review_id)
  references app.strategy_feedback_reviews (id) on delete restrict;
alter table app.strategy_feedback_review_inputs
  add constraint strategy_feedback_review_inputs_feedback_event_id_fkey
  foreign key (feedback_event_id) references app.feedback_events (id) on delete restrict;

alter table app.sourcing_runs
  add constraint sourcing_runs_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_source_import_id_fkey
  foreign key (source_import_id) references app.imports (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_strategy_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_feedback_review_id_fkey
  foreign key (strategy_feedback_review_id)
  references app.strategy_feedback_reviews (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_role_brain_version_id_fkey
  foreign key (role_brain_version_id)
  references app.role_brain_versions (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_company_brain_version_id_fkey
  foreign key (company_brain_version_id)
  references app.company_brain_versions (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_requested_by_member_id_fkey
  foreign key (requested_by_member_id) references app.members (id) on delete restrict;

alter table app.people
  add constraint people_current_profile_snapshot_fkey
  foreign key (current_profile_snapshot_id, id)
  references app.person_profile_snapshots (id, person_id)
  on delete restrict deferrable initially deferred;
alter table app.people
  add constraint people_merged_into_person_id_fkey
  foreign key (merged_into_person_id) references app.people (id) on delete restrict;

alter table app.person_identifiers
  add constraint person_identifiers_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.person_identifiers
  add constraint person_identifiers_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.person_profile_snapshots
  add constraint person_profile_snapshots_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.person_profile_snapshots
  add constraint person_profile_snapshots_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.person_profile_snapshots
  add constraint person_profile_snapshots_source_import_row_id_fkey
  foreign key (source_import_row_id) references app.import_rows (id) on delete restrict;

alter table app.candidacies
  add constraint candidacies_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.candidacies
  add constraint candidacies_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.candidacies
  add constraint candidacies_current_state_event_fkey
  foreign key (current_state_event_id, id)
  references app.candidate_state_events (id, candidacy_id)
  on delete restrict deferrable initially deferred;
alter table app.candidacies
  add constraint candidacies_current_profile_snapshot_fkey
  foreign key (current_profile_snapshot_id, person_id)
  references app.person_profile_snapshots (id, person_id) on delete restrict;
alter table app.candidacies
  add constraint candidacies_latest_evaluation_id_fkey
  foreign key (latest_evaluation_id, id)
  references app.candidate_evaluations (id, candidacy_id) on delete restrict;

alter table app.sourcing_run_results
  add constraint sourcing_run_results_sourcing_run_id_fkey
  foreign key (sourcing_run_id, role_id, strategy_version_id)
  references app.sourcing_runs (id, role_id, strategy_version_id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_candidacy_id_fkey
  foreign key (candidacy_id, role_id, person_id)
  references app.candidacies (id, role_id, person_id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_profile_snapshot_id_fkey
  foreign key (profile_snapshot_id, person_id)
  references app.person_profile_snapshots (id, person_id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_contact_safety_check_id_fkey
  foreign key (contact_safety_check_id, role_id, person_id)
  references app.contact_safety_checks (id, role_id, person_id) on delete restrict;

alter table app.candidate_evaluations
  add constraint candidate_evaluations_run_result_id_fkey
  foreign key (
    sourcing_run_result_id,
    role_id,
    person_id,
    profile_snapshot_id,
    strategy_version_id
  )
  references app.sourcing_run_results (
    id,
    role_id,
    person_id,
    profile_snapshot_id,
    strategy_version_id
  ) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_result_candidacy_fkey
  foreign key (sourcing_run_result_id, candidacy_id)
  references app.sourcing_run_results (id, candidacy_id) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_strategy_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_profile_snapshot_id_fkey
  foreign key (profile_snapshot_id, person_id)
  references app.person_profile_snapshots (id, person_id) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;

alter table app.criterion_evaluations
  add constraint criterion_evaluations_candidate_evaluation_id_fkey
  foreign key (candidate_evaluation_id, strategy_version_id)
  references app.candidate_evaluations (id, strategy_version_id) on delete restrict;
alter table app.criterion_evaluations
  add constraint criterion_evaluations_strategy_criterion_id_fkey
  foreign key (strategy_criterion_id, strategy_version_id)
  references app.strategy_criteria (id, strategy_version_id) on delete restrict;

alter table app.review_actions
  add constraint review_actions_sourcing_run_result_id_fkey
  foreign key (sourcing_run_result_id, candidacy_id)
  references app.sourcing_run_results (id, candidacy_id) on delete restrict;
alter table app.review_actions
  add constraint review_actions_candidacy_id_fkey
  foreign key (candidacy_id) references app.candidacies (id) on delete restrict;
alter table app.review_actions
  add constraint review_actions_actor_member_id_fkey
  foreign key (actor_member_id) references app.members (id) on delete restrict;
alter table app.review_actions
  add constraint review_actions_feedback_event_id_fkey
  foreign key (feedback_event_id, candidacy_id)
  references app.feedback_events (id, candidacy_id) on delete restrict;
alter table app.review_actions
  add constraint review_actions_bulk_operation_id_fkey
  foreign key (bulk_operation_id)
  references app.review_bulk_operations (id) on delete restrict;

alter table app.review_bulk_operations
  add constraint review_bulk_operations_sourcing_run_id_fkey
  foreign key (sourcing_run_id) references app.sourcing_runs (id) on delete restrict;
alter table app.review_bulk_operations
  add constraint review_bulk_operations_initiated_by_member_id_fkey
  foreign key (initiated_by_member_id) references app.members (id) on delete restrict;

alter table app.candidate_state_events
  add constraint candidate_state_events_candidacy_role_fkey
  foreign key (candidacy_id, role_id)
  references app.candidacies (id, role_id) on delete restrict;
alter table app.candidate_state_events
  add constraint candidate_state_events_company_role_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.candidate_state_events
  add constraint candidate_state_events_actor_member_id_fkey
  foreign key (actor_member_id) references app.members (id) on delete restrict;
alter table app.candidate_state_events
  add constraint candidate_state_events_actor_person_id_fkey
  foreign key (actor_person_id) references app.people (id) on delete restrict;
alter table app.candidate_state_events
  add constraint candidate_state_events_external_actor_id_fkey
  foreign key (external_actor_id) references app.external_actors (id) on delete restrict;
alter table app.candidate_state_events
  add constraint candidate_state_events_actor_provider_connection_id_fkey
  foreign key (actor_provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.feedback_events
  add constraint feedback_events_company_role_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_candidacy_id_fkey
  foreign key (candidacy_id, role_id)
  references app.candidacies (id, role_id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_submission_id_fkey
  foreign key (submission_id, role_id, company_id)
  references app.submissions (id, role_id, company_id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_strategy_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_actor_member_id_fkey
  foreign key (actor_member_id) references app.members (id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_actor_person_id_fkey
  foreign key (actor_person_id) references app.people (id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_external_actor_id_fkey
  foreign key (external_actor_id) references app.external_actors (id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_actor_provider_connection_id_fkey
  foreign key (actor_provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.contact_methods
  add constraint contact_methods_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.contact_methods
  add constraint contact_methods_verification_provider_connection_id_fkey
  foreign key (verification_provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.contact_methods
  add constraint contact_methods_source_provider_connection_id_fkey
  foreign key (source_provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.enrichment_attempts
  add constraint enrichment_attempts_campaign_membership_id_fkey
  foreign key (campaign_membership_id, candidacy_id, person_id)
  references app.campaign_memberships (id, candidacy_id, person_id) on delete restrict;
alter table app.enrichment_attempts
  add constraint enrichment_attempts_candidacy_id_fkey
  foreign key (candidacy_id) references app.candidacies (id) on delete restrict;
alter table app.enrichment_attempts
  add constraint enrichment_attempts_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.enrichment_attempts
  add constraint enrichment_attempts_provider_connection_fkey
  foreign key (provider_connection_id, provider)
  references app.provider_connections (id, provider) on delete restrict;
alter table app.enrichment_attempts
  add constraint enrichment_attempts_contact_method_id_fkey
  foreign key (contact_method_id, person_id)
  references app.contact_methods (id, person_id) on delete restrict;

alter table app.company_suppressions
  add constraint company_suppressions_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.company_suppressions
  add constraint company_suppressions_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.company_suppressions
  add constraint company_suppressions_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;
alter table app.company_suppressions
  add constraint company_suppressions_created_by_person_id_fkey
  foreign key (created_by_person_id) references app.people (id) on delete restrict;
alter table app.company_suppressions
  add constraint company_suppressions_created_by_external_actor_id_fkey
  foreign key (created_by_external_actor_id)
  references app.external_actors (id) on delete restrict;
alter table app.company_suppressions
  add constraint company_suppressions_created_by_provider_connection_id_fkey
  foreign key (created_by_provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.company_suppressions
  add constraint company_suppressions_revoked_by_member_id_fkey
  foreign key (revoked_by_member_id) references app.members (id) on delete restrict;

alter table app.company_suppression_identifiers
  add constraint company_suppression_identifiers_suppression_company_fkey
  foreign key (suppression_id, company_id)
  references app.company_suppressions (id, company_id) on delete restrict;

alter table app.suppression_events
  add constraint suppression_events_suppression_id_fkey
  foreign key (suppression_id) references app.company_suppressions (id) on delete restrict;
alter table app.suppression_events
  add constraint suppression_events_actor_member_id_fkey
  foreign key (actor_member_id) references app.members (id) on delete restrict;
alter table app.suppression_events
  add constraint suppression_events_actor_person_id_fkey
  foreign key (actor_person_id) references app.people (id) on delete restrict;
alter table app.suppression_events
  add constraint suppression_events_external_actor_id_fkey
  foreign key (external_actor_id) references app.external_actors (id) on delete restrict;
alter table app.suppression_events
  add constraint suppression_events_actor_provider_connection_id_fkey
  foreign key (actor_provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.contact_safety_subjects
  add constraint contact_safety_subjects_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;

alter table app.contact_safety_checks
  add constraint contact_safety_checks_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.contact_safety_checks
  add constraint contact_safety_checks_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.contact_safety_checks
  add constraint contact_safety_checks_candidacy_id_fkey
  foreign key (candidacy_id, role_id, person_id)
  references app.candidacies (id, role_id, person_id) on delete restrict;
alter table app.contact_safety_checks
  add constraint contact_safety_checks_company_role_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.contact_safety_checks
  add constraint contact_safety_checks_matched_suppression_id_fkey
  foreign key (matched_suppression_id, company_id)
  references app.company_suppressions (id, company_id) on delete restrict;
alter table app.contact_safety_checks
  add constraint contact_safety_checks_recent_contact_message_id_fkey
  foreign key (recent_contact_message_id, company_id, person_id)
  references app.messages (id, company_id, person_id) on delete restrict;
alter table app.contact_safety_checks
  add constraint contact_safety_checks_override_by_member_id_fkey
  foreign key (override_by_member_id) references app.members (id) on delete restrict;

alter table app.sending_domains
  add constraint sending_domains_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.sending_domains
  add constraint sending_domains_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.sending_domains
  add constraint sending_domains_provider_mapping_id_fkey
  foreign key (provider_mapping_id, provider_connection_id)
  references app.provider_object_mappings (id, provider_connection_id) on delete restrict;
alter table app.sending_domains
  add constraint sending_domains_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.sending_inboxes
  add constraint sending_inboxes_domain_company_fkey
  foreign key (sending_domain_id, company_id)
  references app.sending_domains (id, company_id) on delete restrict;
alter table app.sending_inboxes
  add constraint sending_inboxes_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.sending_inboxes
  add constraint sending_inboxes_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.sending_inboxes
  add constraint sending_inboxes_provider_mapping_id_fkey
  foreign key (provider_mapping_id, provider_connection_id)
  references app.provider_object_mappings (id, provider_connection_id) on delete restrict;

alter table app.campaigns
  add constraint campaigns_role_id_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.campaigns
  add constraint campaigns_current_version_fkey
  foreign key (current_version_id, id, company_id)
  references app.campaign_versions (id, campaign_id, company_id)
  on delete restrict deferrable initially deferred;
alter table app.campaigns
  add constraint campaigns_launched_version_fkey
  foreign key (launched_version_id, id, company_id)
  references app.campaign_versions (id, campaign_id, company_id)
  on delete restrict deferrable initially deferred;
alter table app.campaigns
  add constraint campaigns_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.campaign_versions
  add constraint campaign_versions_campaign_id_fkey
  foreign key (campaign_id, company_id)
  references app.campaigns (id, company_id) on delete restrict;
alter table app.campaign_versions
  add constraint campaign_versions_parent_version_fkey
  foreign key (parent_version_id, campaign_id)
  references app.campaign_versions (id, campaign_id) on delete restrict;
alter table app.campaign_versions
  add constraint campaign_versions_sending_inbox_id_fkey
  foreign key (sending_inbox_id, company_id)
  references app.sending_inboxes (id, company_id) on delete restrict;
alter table app.campaign_versions
  add constraint campaign_versions_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.campaign_versions
  add constraint campaign_versions_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.campaign_steps
  add constraint campaign_steps_campaign_version_id_fkey
  foreign key (campaign_version_id) references app.campaign_versions (id) on delete restrict;
alter table app.campaign_steps
  add constraint campaign_steps_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;

alter table app.campaign_publication_batches
  add constraint campaign_publication_batches_campaign_id_fkey
  foreign key (campaign_id) references app.campaigns (id) on delete restrict;
alter table app.campaign_publication_batches
  add constraint campaign_publication_batches_campaign_version_fkey
  foreign key (campaign_version_id, campaign_id)
  references app.campaign_versions (id, campaign_id) on delete restrict;
alter table app.campaign_publication_batches
  add constraint campaign_publication_batches_published_by_member_id_fkey
  foreign key (published_by_member_id) references app.members (id) on delete restrict;

alter table app.campaign_memberships
  add constraint campaign_memberships_campaign_id_fkey
  foreign key (campaign_id, role_id)
  references app.campaigns (id, role_id) on delete restrict;
alter table app.campaign_memberships
  add constraint campaign_memberships_campaign_version_fkey
  foreign key (campaign_version_id, campaign_id)
  references app.campaign_versions (id, campaign_id) on delete restrict;
alter table app.campaign_memberships
  add constraint campaign_memberships_publication_batch_fkey
  foreign key (publication_batch_id, campaign_id, campaign_version_id)
  references app.campaign_publication_batches (id, campaign_id, campaign_version_id)
  on delete restrict;
alter table app.campaign_memberships
  add constraint campaign_memberships_candidacy_id_fkey
  foreign key (candidacy_id, role_id, person_id)
  references app.candidacies (id, role_id, person_id) on delete restrict;
alter table app.campaign_memberships
  add constraint campaign_memberships_selected_contact_method_id_fkey
  foreign key (selected_contact_method_id, person_id)
  references app.contact_methods (id, person_id) on delete restrict;
alter table app.campaign_memberships
  add constraint campaign_memberships_personalization_ai_run_id_fkey
  foreign key (personalization_ai_run_id) references app.ai_runs (id) on delete restrict;

alter table app.sequence_enrollments
  add constraint sequence_enrollments_campaign_membership_id_fkey
  foreign key (
    campaign_membership_id,
    campaign_version_id,
    candidacy_id,
    person_id
  )
  references app.campaign_memberships (
    id,
    campaign_version_id,
    candidacy_id,
    person_id
  ) on delete restrict;
alter table app.sequence_enrollments
  add constraint sequence_enrollments_membership_contact_fkey
  foreign key (campaign_membership_id, contact_method_id)
  references app.campaign_memberships (id, selected_contact_method_id) on delete restrict;
alter table app.sequence_enrollments
  add constraint sequence_enrollments_contact_method_id_fkey
  foreign key (contact_method_id, person_id)
  references app.contact_methods (id, person_id) on delete restrict;
alter table app.sequence_enrollments
  add constraint sequence_enrollments_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.sequence_enrollments
  add constraint sequence_enrollments_provider_mapping_id_fkey
  foreign key (provider_mapping_id, provider_connection_id)
  references app.provider_object_mappings (id, provider_connection_id) on delete restrict;

alter table app.sequence_step_executions
  add constraint sequence_step_executions_enrollment_id_fkey
  foreign key (
    sequence_enrollment_id,
    campaign_version_id,
    provider_connection_id,
    channel,
    candidacy_id
  )
  references app.sequence_enrollments (
    id,
    campaign_version_id,
    provider_connection_id,
    channel,
    candidacy_id
  ) on delete restrict;
alter table app.sequence_step_executions
  add constraint sequence_step_executions_campaign_step_id_fkey
  foreign key (campaign_step_id, campaign_version_id)
  references app.campaign_steps (id, campaign_version_id) on delete restrict;
alter table app.sequence_step_executions
  add constraint sequence_step_executions_message_id_fkey
  foreign key (message_id, provider_connection_id, channel, candidacy_id)
  references app.messages (id, provider_connection_id, channel, candidacy_id)
  on delete restrict;
alter table app.sequence_step_executions
  add constraint sequence_step_executions_provider_mapping_id_fkey
  foreign key (provider_mapping_id, provider_connection_id)
  references app.provider_object_mappings (id, provider_connection_id) on delete restrict;

alter table app.conversations
  add constraint conversations_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.conversations
  add constraint conversations_company_role_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.conversations
  add constraint conversations_candidacy_id_fkey
  foreign key (candidacy_id, role_id)
  references app.candidacies (id, role_id) on delete restrict;
alter table app.conversations
  add constraint conversations_campaign_id_fkey
  foreign key (campaign_id, role_id)
  references app.campaigns (id, role_id) on delete restrict;
alter table app.conversations
  add constraint conversations_submission_id_fkey
  foreign key (submission_id, company_id, role_id, candidacy_id)
  references app.submissions (id, company_id, role_id, candidacy_id)
  on delete restrict deferrable initially deferred;
alter table app.conversations
  add constraint conversations_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.messages
  add constraint messages_conversation_id_fkey
  foreign key (conversation_id, channel, provider_connection_id)
  references app.conversations (id, channel, provider_connection_id) on delete restrict;
alter table app.messages
  add constraint messages_conversation_scope_fkey
  foreign key (conversation_id, company_id, role_id, candidacy_id)
  references app.conversations (id, company_id, role_id, candidacy_id)
  on delete restrict;
alter table app.messages
  add constraint messages_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.messages
  add constraint messages_company_role_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.messages
  add constraint messages_candidacy_role_fkey
  foreign key (candidacy_id, role_id)
  references app.candidacies (id, role_id) on delete restrict;
alter table app.messages
  add constraint messages_candidacy_person_fkey
  foreign key (candidacy_id, person_id)
  references app.candidacies (id, person_id) on delete restrict;
alter table app.messages
  add constraint messages_sender_member_id_fkey
  foreign key (sender_member_id) references app.members (id) on delete restrict;
alter table app.messages
  add constraint messages_sender_person_id_fkey
  foreign key (sender_person_id) references app.people (id) on delete restrict;
alter table app.messages
  add constraint messages_sender_external_actor_id_fkey
  foreign key (sender_external_actor_id)
  references app.external_actors (id) on delete restrict;
alter table app.messages
  add constraint messages_sender_contact_method_id_fkey
  foreign key (sender_contact_method_id, sender_person_id)
  references app.contact_methods (id, person_id) on delete restrict;
alter table app.messages
  add constraint messages_sender_sending_inbox_id_fkey
  foreign key (sender_sending_inbox_id, company_id, provider_connection_id)
  references app.sending_inboxes (id, company_id, provider_connection_id)
  on delete restrict;
alter table app.messages
  add constraint messages_sender_provider_connection_id_fkey
  foreign key (sender_provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.messages
  add constraint messages_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.messages
  add constraint messages_provider_mapping_id_fkey
  foreign key (provider_mapping_id, provider_connection_id)
  references app.provider_object_mappings (id, provider_connection_id) on delete restrict;
alter table app.messages
  add constraint messages_webhook_inbox_id_fkey
  foreign key (webhook_inbox_id, provider_connection_id)
  references app.webhook_inbox (id, provider_connection_id) on delete restrict;

alter table app.message_participants
  add constraint message_participants_message_id_fkey
  foreign key (message_id) references app.messages (id) on delete restrict;
alter table app.message_participants
  add constraint message_participants_member_id_fkey
  foreign key (member_id) references app.members (id) on delete restrict;
alter table app.message_participants
  add constraint message_participants_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.message_participants
  add constraint message_participants_external_actor_id_fkey
  foreign key (external_actor_id) references app.external_actors (id) on delete restrict;
alter table app.message_participants
  add constraint message_participants_contact_method_id_fkey
  foreign key (contact_method_id, person_id)
  references app.contact_methods (id, person_id) on delete restrict;
alter table app.message_participants
  add constraint message_participants_sending_inbox_id_fkey
  foreign key (sending_inbox_id) references app.sending_inboxes (id) on delete restrict;

alter table app.message_delivery_events
  add constraint message_delivery_events_message_id_fkey
  foreign key (message_id, provider_connection_id)
  references app.messages (id, provider_connection_id) on delete restrict;
alter table app.message_delivery_events
  add constraint message_delivery_events_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.message_delivery_events
  add constraint message_delivery_events_webhook_inbox_id_fkey
  foreign key (webhook_inbox_id, provider_connection_id)
  references app.webhook_inbox (id, provider_connection_id) on delete restrict;

alter table app.replies
  add constraint replies_message_id_fkey
  foreign key (message_id) references app.messages (id) on delete restrict;
alter table app.replies
  add constraint replies_campaign_id_fkey
  foreign key (campaign_id) references app.campaigns (id) on delete restrict;
alter table app.replies
  add constraint replies_classifier_ai_run_id_fkey
  foreign key (classifier_ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.replies
  add constraint replies_handled_by_member_id_fkey
  foreign key (handled_by_member_id) references app.members (id) on delete restrict;

alter table app.reply_label_events
  add constraint reply_label_events_reply_message_id_fkey
  foreign key (reply_message_id) references app.replies (message_id) on delete restrict;
alter table app.reply_label_events
  add constraint reply_label_events_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.reply_label_events
  add constraint reply_label_events_member_id_fkey
  foreign key (member_id) references app.members (id) on delete restrict;

alter table app.triage_edge_cases
  add constraint triage_edge_cases_reply_message_id_fkey
  foreign key (reply_message_id) references app.replies (message_id) on delete restrict;
alter table app.triage_edge_cases
  add constraint triage_edge_cases_candidacy_id_fkey
  foreign key (candidacy_id) references app.candidacies (id) on delete restrict;
alter table app.triage_edge_cases
  add constraint triage_edge_cases_assigned_member_id_fkey
  foreign key (assigned_member_id) references app.members (id) on delete restrict;

alter table app.message_drafts
  add constraint message_drafts_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_company_role_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_candidacy_role_fkey
  foreign key (candidacy_id, role_id)
  references app.candidacies (id, role_id) on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_conversation_id_fkey
  foreign key (conversation_id, company_id, role_id, candidacy_id, channel)
  references app.conversations (id, company_id, role_id, candidacy_id, channel)
  on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_submission_id_fkey
  foreign key (submission_id, company_id, role_id, candidacy_id)
  references app.submissions (id, company_id, role_id, candidacy_id) on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_edited_by_member_id_fkey
  foreign key (edited_by_member_id) references app.members (id) on delete restrict;
alter table app.message_drafts
  add constraint message_drafts_sent_message_id_fkey
  foreign key (sent_message_id, company_id, role_id, candidacy_id, channel)
  references app.messages (id, company_id, role_id, candidacy_id, channel)
  on delete restrict;

alter table app.message_draft_sources
  add constraint message_draft_sources_message_draft_id_fkey
  foreign key (message_draft_id) references app.message_drafts (id) on delete restrict;

alter table app.submissions
  add constraint submissions_candidacy_role_fkey
  foreign key (candidacy_id, role_id)
  references app.candidacies (id, role_id) on delete restrict;
alter table app.submissions
  add constraint submissions_company_role_fkey
  foreign key (company_id, role_id)
  references app.roles (company_id, id) on delete restrict;
alter table app.submissions
  add constraint submissions_role_brain_version_id_fkey
  foreign key (role_brain_version_id)
  references app.role_brain_versions (id) on delete restrict;
alter table app.submissions
  add constraint submissions_source_draft_id_fkey
  foreign key (source_draft_id, company_id, role_id, candidacy_id)
  references app.message_drafts (id, company_id, role_id, candidacy_id)
  on delete restrict;
alter table app.submissions
  add constraint submissions_slack_channel_company_fkey
  foreign key (slack_channel_id, company_id)
  references app.slack_channels (id, company_id) on delete restrict;
alter table app.submissions
  add constraint submissions_slack_conversation_id_fkey
  foreign key (slack_conversation_id, company_id, role_id, candidacy_id)
  references app.conversations (id, company_id, role_id, candidacy_id)
  on delete restrict deferrable initially deferred;
alter table app.submissions
  add constraint submissions_submitted_by_member_id_fkey
  foreign key (submitted_by_member_id) references app.members (id) on delete restrict;

alter table app.submission_decisions
  add constraint submission_decisions_submission_id_fkey
  foreign key (submission_id) references app.submissions (id) on delete restrict;
alter table app.submission_decisions
  add constraint submission_decisions_feedback_event_id_fkey
  foreign key (feedback_event_id, submission_id)
  references app.feedback_events (id, submission_id) on delete restrict;
alter table app.submission_decisions
  add constraint submission_decisions_actor_member_id_fkey
  foreign key (actor_member_id) references app.members (id) on delete restrict;
alter table app.submission_decisions
  add constraint submission_decisions_actor_person_id_fkey
  foreign key (actor_person_id) references app.people (id) on delete restrict;
alter table app.submission_decisions
  add constraint submission_decisions_external_actor_id_fkey
  foreign key (external_actor_id) references app.external_actors (id) on delete restrict;
alter table app.submission_decisions
  add constraint submission_decisions_actor_provider_connection_id_fkey
  foreign key (actor_provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.operator_tasks
  add constraint operator_tasks_assigned_member_id_fkey
  foreign key (assigned_member_id) references app.members (id) on delete restrict;
alter table app.operator_tasks
  add constraint operator_tasks_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.operator_tasks
  add constraint operator_tasks_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.operator_tasks
  add constraint operator_tasks_role_request_id_fkey
  foreign key (role_request_id) references app.role_requests (id) on delete restrict;
alter table app.operator_tasks
  add constraint operator_tasks_candidacy_id_fkey
  foreign key (candidacy_id) references app.candidacies (id) on delete restrict;
alter table app.operator_tasks
  add constraint operator_tasks_submission_id_fkey
  foreign key (submission_id) references app.submissions (id) on delete restrict;
alter table app.operator_tasks
  add constraint operator_tasks_message_draft_id_fkey
  foreign key (message_draft_id) references app.message_drafts (id) on delete restrict;

alter table app.provider_connections
  add constraint provider_connections_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.provider_connections
  add constraint provider_connections_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.slack_installations
  add constraint slack_installations_provider_connection_id_fkey
  foreign key (provider_connection_id, provider)
  references app.provider_connections (id, provider) on delete restrict;

alter table app.slack_channels
  add constraint slack_channels_company_id_fkey
  foreign key (company_id) references app.companies (id) on delete restrict;
alter table app.slack_channels
  add constraint slack_channels_installation_id_fkey
  foreign key (slack_installation_id)
  references app.slack_installations (id) on delete restrict;

alter table app.provider_object_mappings
  add constraint provider_object_mappings_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.integration_sync_cursors
  add constraint integration_sync_cursors_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;

alter table app.oauth_states
  add constraint oauth_states_initiated_by_member_id_fkey
  foreign key (initiated_by_member_id) references app.members (id) on delete restrict;

alter table app.webhook_dedupe_keys
  add constraint webhook_dedupe_keys_provider_connection_id_fkey
  foreign key (provider_connection_id)
  references app.provider_connections (id) on delete restrict;
alter table app.webhook_dedupe_keys
  add constraint webhook_dedupe_keys_latest_webhook_inbox_id_fkey
  foreign key (latest_webhook_inbox_id, provider_connection_id)
  references app.webhook_inbox (id, provider_connection_id)
  on delete restrict deferrable initially deferred;

alter table app.webhook_inbox
  add constraint webhook_inbox_provider_connection_fkey
  foreign key (provider_connection_id, provider)
  references app.provider_connections (id, provider) on delete restrict;
alter table app.webhook_inbox
  add constraint webhook_inbox_dedupe_key_id_fkey
  foreign key (webhook_dedupe_key_id, provider_connection_id)
  references app.webhook_dedupe_keys (id, provider_connection_id)
  on delete restrict deferrable initially deferred;

create function private.enforce_message_draft_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.status = 'sent' then
    raise exception using
      errcode = '55000',
      message = 'sent message drafts cannot be updated or deleted';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end
$function$;

revoke all privileges on function private.enforce_message_draft_lifecycle()
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_web,
  provena_worker,
  provena_backup;

create trigger message_drafts_sent_lifecycle_guard
before update or delete on app.message_drafts
for each row execute function private.enforce_message_draft_lifecycle();

create function private.reject_immutable_product_row()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception using
    errcode = '55000',
    message = 'immutable product history rows cannot be updated or deleted';
end
$function$;

revoke all privileges on function private.reject_immutable_product_row()
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_web,
  provena_worker,
  provena_backup;

create function private.protect_job_description_version()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using
      errcode = '55000',
      message = 'job description versions cannot be deleted';
  end if;

  if row(
    new.id,
    new.role_id,
    new.version_number,
    new.source_kind,
    new.source_url,
    new.pasted_text,
    new.file_artifact_id,
    new.created_by_member_id,
    new.created_at
  ) is distinct from row(
    old.id,
    old.role_id,
    old.version_number,
    old.source_kind,
    old.source_url,
    old.pasted_text,
    old.file_artifact_id,
    old.created_by_member_id,
    old.created_at
  ) then
    raise exception using
      errcode = '55000',
      message = 'job description version source fields are immutable';
  end if;

  if old.fetch_status = 'succeeded' and new is distinct from old then
    raise exception using
      errcode = '55000',
      message = 'finalized job description versions are immutable';
  end if;

  return new;
end
$function$;

create function private.protect_ai_prompt_version()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using
      errcode = '55000',
      message = 'AI prompt versions cannot be deleted';
  end if;

  if row(
    new.id,
    new.capability,
    new.version_number,
    new.provider,
    new.model_default,
    new.prompt_template,
    new.output_schema_json,
    new.schema_hash,
    new.created_at
  ) is distinct from row(
    old.id,
    old.capability,
    old.version_number,
    old.provider,
    old.model_default,
    old.prompt_template,
    old.output_schema_json,
    old.schema_hash,
    old.created_at
  ) then
    raise exception using
      errcode = '55000',
      message = 'AI prompt version content is immutable';
  end if;

  if (
    old.activated_at is not null
    and new.activated_at is distinct from old.activated_at
  ) or (
    old.retired_at is not null
    and new.retired_at is distinct from old.retired_at
  ) or (
    old.activated_at is null
    and new.retired_at is not null
  ) then
    raise exception using
      errcode = '55000',
      message = 'AI prompt lifecycle timestamps are one-way';
  end if;

  return new;
end
$function$;

create function private.protect_outbox_event_intent()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if row(
    new.id,
    new.aggregate_type,
    new.aggregate_id,
    new.event_type,
    new.payload_json,
    new.payload_schema_version,
    new.idempotency_key,
    new.correlation_id,
    new.causation_id,
    new.first_eligible_at,
    new.created_at
  ) is distinct from row(
    old.id,
    old.aggregate_type,
    old.aggregate_id,
    old.event_type,
    old.payload_json,
    old.payload_schema_version,
    old.idempotency_key,
    old.correlation_id,
    old.causation_id,
    old.first_eligible_at,
    old.created_at
  ) then
    raise exception using
      errcode = '55000',
      message = 'outbox intent and first eligibility are immutable';
  end if;

  return new;
end
$function$;

revoke all privileges on function
  private.protect_job_description_version(),
  private.protect_ai_prompt_version(),
  private.protect_outbox_event_intent()
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_web,
  provena_worker,
  provena_backup;

do $immutable_triggers$
declare
  table_name text;
begin
  foreach table_name in array array[
    'audit_events',
    'operator_activity_intervals',
    'role_target_events',
    'intake_transcripts',
    'transcript_lines',
    'company_brain_versions',
    'company_brain_items',
    'company_brain_sources',
    'role_brain_versions',
    'role_brain_items',
    'role_brain_item_evidence',
    'role_brain_approvals',
    'ai_run_sources',
    'strategy_versions',
    'strategy_criteria',
    'strategy_approvals',
    'strategy_feedback_review_inputs',
    'person_profile_snapshots',
    'candidate_evaluations',
    'criterion_evaluations',
    'review_actions',
    'candidate_state_events',
    'feedback_events',
    'suppression_events',
    'campaign_versions',
    'campaign_steps',
    'campaign_publication_batches',
    'message_delivery_events',
    'reply_label_events',
    'message_draft_sources',
    'submission_decisions'
  ]
  loop
    execute pg_catalog.format(
      'create trigger %I before update or delete on app.%I for each row execute function private.reject_immutable_product_row()',
      table_name || '_immutable',
      table_name
    );
  end loop;
end
$immutable_triggers$;

create trigger job_description_versions_immutable
before update or delete on app.job_description_versions
for each row execute function private.protect_job_description_version();

create trigger ai_prompt_versions_immutable
before update or delete on app.ai_prompt_versions
for each row execute function private.protect_ai_prompt_version();

create trigger outbox_events_intent_immutable
before update on app.outbox_events
for each row execute function private.protect_outbox_event_intent();

do $product_table_security$
declare
  table_name text;
begin
  foreach table_name in array array[
    'members',
    'external_actors',
    'audit_events',
    'operator_activity_intervals',
    'operator_tasks',
    'role_requests',
    'companies',
    'roles',
    'role_target_events',
    'job_description_versions',
    'intake_transcripts',
    'transcript_lines',
    'file_artifacts',
    'imports',
    'import_rows',
    'exports',
    'export_rows',
    'company_brains',
    'company_brain_versions',
    'company_brain_items',
    'company_brain_sources',
    'role_brains',
    'role_brain_versions',
    'role_brain_items',
    'role_brain_item_evidence',
    'role_brain_approvals',
    'ai_prompt_versions',
    'ai_runs',
    'ai_run_sources',
    'strategies',
    'strategy_versions',
    'strategy_criteria',
    'strategy_approvals',
    'strategy_expansion_proposals',
    'strategy_feedback_reviews',
    'strategy_feedback_review_inputs',
    'sourcing_runs',
    'people',
    'person_identifiers',
    'person_profile_snapshots',
    'candidacies',
    'sourcing_run_results',
    'candidate_evaluations',
    'criterion_evaluations',
    'review_actions',
    'review_bulk_operations',
    'candidate_state_events',
    'feedback_events',
    'contact_methods',
    'enrichment_attempts',
    'company_suppressions',
    'company_suppression_identifiers',
    'suppression_events',
    'contact_safety_subjects',
    'contact_safety_checks',
    'sending_domains',
    'sending_inboxes',
    'campaigns',
    'campaign_versions',
    'campaign_steps',
    'campaign_publication_batches',
    'campaign_memberships',
    'sequence_enrollments',
    'sequence_step_executions',
    'conversations',
    'messages',
    'message_participants',
    'message_delivery_events',
    'replies',
    'reply_label_events',
    'triage_edge_cases',
    'message_drafts',
    'message_draft_sources',
    'submissions',
    'submission_decisions',
    'provider_connections',
    'slack_installations',
    'slack_channels',
    'provider_object_mappings',
    'integration_sync_cursors',
    'oauth_states',
    'webhook_dedupe_keys',
    'webhook_inbox',
    'outbox_events',
    'idempotency_records',
    'job_runs'
  ]
  loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security',
      table_name
    );
    execute pg_catalog.format(
      'revoke all privileges on table app.%I from public, anon, authenticated, service_role, authenticator, provena_web, provena_worker, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on table app.%I to provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'create policy %I on app.%I as permissive for select to provena_backup using (true)',
      table_name || '_backup_select',
      table_name
    );
  end loop;
end
$product_table_security$;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260830020852',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
