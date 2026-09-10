-- A5-06: admit exactly one bounded Crust Search request at a time, retain its
-- normalized receipt, and ingest that receipt without another provider call.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260908230655', '20260908022000', null);

alter table app.sourcing_provider_attempts
  add constraint sourcing_provider_attempts_id_connection_key unique (
    id, provider_connection_id
  );

-- A5-05 could create the initial job but its shape constraint accidentally
-- froze the execution counter at zero. Search admission owns increments up to
-- the already-pinned six-attempt workflow ceiling.
alter table app.job_runs
  drop constraint job_runs_sourcing_run_shape_check,
  add constraint job_runs_sourcing_run_shape_check check (
    job_type <> 'execute-sourcing-run-v1'
    or (
      workload_lane = 'bulk'
      and subject_type = 'sourcing_run'
      and attempt_number = 1
      and trigger_kind = 'sourcing_run_initial'
      and input_json = pg_catalog.jsonb_build_object(
        'companyId', input_json ->> 'companyId',
        'roleId', input_json ->> 'roleId',
        'sourcingRunId', input_json ->> 'sourcingRunId'
      )
      and input_json ->> 'sourcingRunId' = subject_id::text
      and execution_attempt_count between 0 and 6
      and (
        (status = 'processing' and claim_token is not null)
        or (status <> 'processing' and claim_token is null)
      )
      and workflow_outbox_event_id is not null
      and preclaim_recovery_count between 0 and 1
    )
  );

alter table app.sourcing_run_jobs
  drop constraint sourcing_run_jobs_bounds_check,
  add constraint sourcing_run_jobs_bounds_check check (
    exclusion_count between 0 and 5000
    and provider_exclusion_maximum between exclusion_count and 5000
    and serialized_request_bytes between 1 and 262144
    and initial_search_credit_ceiling_milli > 0
    and authorized_search_credit_ceiling_milli in (
      initial_search_credit_ceiling_milli,
      initial_search_credit_ceiling_milli * 2
    )
    and automatic_replacement_requests = 0
    and member_replacement_requests_maximum = 1
    and work_generation = 1
  );

create or replace function private.protect_sourcing_run_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='UPDATE'
    and row(
      new.job_run_id,new.sourcing_run_id,new.role_id,new.company_id,
      new.strategy_id,new.strategy_version_id,new.strategy_approval_id,
      new.strategy_content_checksum,new.strategy_grounding_checksum,
      new.strategy_root_lock_version,new.role_brain_id,
      new.role_brain_version_id,new.role_brain_content_checksum,
      new.role_brain_lock_version,new.company_brain_id,
      new.company_brain_version_id,new.company_brain_content_checksum,
      new.company_brain_lock_version,new.requester_member_id,
      new.initial_outbox_event_id,new.request_schema_version,
      new.sourcing_contract_version,new.run_policy_version,
      new.scoring_policy_version,new.thresholds_version,
      new.search_cost_policy_version,new.as_of_date_utc,new.api_version,
      new.compiler_id,new.filters_schema_version,new.criteria_schema_version,
      new.mapping_contract_id,new.filter_hash,new.request_hash,
      new.projection_hash,new.exclusion_hash,new.exclusion_count,
      new.provider_exclusion_maximum,new.serialized_request_bytes,
      new.capability_context_schema_version,new.capability_context_json,
      new.capability_context_checksum,new.search_admission_proof_json,
      new.search_admission_proof_checksum,new.indexed_value_checks_json,
      new.indexed_value_checks_checksum,new.scoring_cost_policy_id,
      new.scoring_maximum_milli_credits,
      new.initial_search_credit_ceiling_milli,
      new.automatic_replacement_requests,
      new.member_replacement_requests_maximum,new.work_generation,
      new.created_at
    ) is not distinct from row(
      old.job_run_id,old.sourcing_run_id,old.role_id,old.company_id,
      old.strategy_id,old.strategy_version_id,old.strategy_approval_id,
      old.strategy_content_checksum,old.strategy_grounding_checksum,
      old.strategy_root_lock_version,old.role_brain_id,
      old.role_brain_version_id,old.role_brain_content_checksum,
      old.role_brain_lock_version,old.company_brain_id,
      old.company_brain_version_id,old.company_brain_content_checksum,
      old.company_brain_lock_version,old.requester_member_id,
      old.initial_outbox_event_id,old.request_schema_version,
      old.sourcing_contract_version,old.run_policy_version,
      old.scoring_policy_version,old.thresholds_version,
      old.search_cost_policy_version,old.as_of_date_utc,old.api_version,
      old.compiler_id,old.filters_schema_version,old.criteria_schema_version,
      old.mapping_contract_id,old.filter_hash,old.request_hash,
      old.projection_hash,old.exclusion_hash,old.exclusion_count,
      old.provider_exclusion_maximum,old.serialized_request_bytes,
      old.capability_context_schema_version,old.capability_context_json,
      old.capability_context_checksum,old.search_admission_proof_json,
      old.search_admission_proof_checksum,old.indexed_value_checks_json,
      old.indexed_value_checks_checksum,old.scoring_cost_policy_id,
      old.scoring_maximum_milli_credits,
      old.initial_search_credit_ceiling_milli,
      old.automatic_replacement_requests,
      old.member_replacement_requests_maximum,old.work_generation,
      old.created_at
    )
    and old.authorized_search_credit_ceiling_milli
      =old.initial_search_credit_ceiling_milli
    and new.authorized_search_credit_ceiling_milli
      =old.initial_search_credit_ceiling_milli*2
  then return new; end if;
  raise exception using errcode='23514',
    message='Sourcing Run request pins are immutable.';
end
$function$;

create table app.sourcing_search_receipts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  job_run_id uuid not null,
  provider_attempt_id uuid not null,
  provider_connection_id uuid not null,
  generation bigint not null,
  schema_version integer not null,
  api_version text not null,
  request_hash text not null,
  response_checksum text not null,
  response_bytes integer not null,
  returned_count integer not null,
  provider_total_count bigint,
  provider_cursor_json jsonb,
  normalized_response_json jsonb not null,
  selected_for_ingestion boolean not null default true,
  ingestion_state text not null default 'pending',
  next_ordinal integer not null default 0,
  ingested_count integer not null default 0,
  quarantined_count integer not null default 0,
  observed_at timestamptz not null,
  completed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_search_receipts_attempt_key unique (provider_attempt_id),
  constraint sourcing_search_receipts_attempt_connection_key unique (
    provider_attempt_id, provider_connection_id
  ),
  constraint sourcing_search_receipts_scope_key unique (
    id, sourcing_run_id, job_run_id, generation
  ),
  constraint sourcing_search_receipts_run_fkey foreign key (sourcing_run_id)
    references app.sourcing_runs(id) on delete restrict,
  constraint sourcing_search_receipts_job_fkey foreign key (job_run_id)
    references app.job_runs(id) on delete restrict,
  constraint sourcing_search_receipts_attempt_fkey foreign key (
    provider_attempt_id, provider_connection_id
  ) references app.sourcing_provider_attempts(id, provider_connection_id)
    on delete restrict,
  constraint sourcing_search_receipts_generation_check check (
    generation between 1 and 9007199254740991
  ),
  constraint sourcing_search_receipts_contract_check check (
    schema_version = 1
    and api_version = '2025-11-01'
    and request_hash ~ '^[0-9a-f]{64}$'
    and response_checksum ~ '^[0-9a-f]{64}$'
  ),
  constraint sourcing_search_receipts_bounds_check check (
    response_bytes between 1 and 20971520
    and returned_count between 0 and 500
    and (provider_total_count is null or provider_total_count >= returned_count)
    and next_ordinal between 0 and returned_count
    and ingested_count between 0 and returned_count
    and quarantined_count between 0 and returned_count
    and ingested_count + quarantined_count = next_ordinal
  ),
  constraint sourcing_search_receipts_state_check check (
    (
      ingestion_state in ('pending', 'processing')
      and selected_for_ingestion
      and completed_at is null
    )
    or (
      ingestion_state = 'completed'
      and selected_for_ingestion
      and completed_at is not null
      and next_ordinal = returned_count
    )
    or (
      ingestion_state = 'superseded'
      and not selected_for_ingestion
      and completed_at is not null
      and next_ordinal = 0
      and ingested_count = 0
      and quarantined_count = 0
    )
  ),
  constraint sourcing_search_receipts_json_check check (
    pg_catalog.jsonb_typeof(normalized_response_json) = 'object'
    and (
      provider_cursor_json is null
      or pg_catalog.jsonb_typeof(provider_cursor_json) in ('object', 'string')
    )
  )
);

create index sourcing_search_receipts_run_created_idx
  on app.sourcing_search_receipts(sourcing_run_id, created_at desc);
create unique index sourcing_search_receipts_selected_run_generation_key
  on app.sourcing_search_receipts(sourcing_run_id, generation)
  where selected_for_ingestion;
create index sourcing_search_receipts_ingestion_idx
  on app.sourcing_search_receipts(ingestion_state, created_at, id)
  where ingestion_state in ('pending', 'processing');

create table app.sourcing_search_receipt_rows (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  receipt_id uuid not null,
  sourcing_run_id uuid not null,
  job_run_id uuid not null,
  generation bigint not null,
  ordinal integer not null,
  provider_ordinal integer not null,
  profile_json jsonb not null,
  profile_checksum text not null,
  state text not null default 'pending',
  quarantine_reason text,
  shape_evidence_json jsonb,
  provider_person_id text,
  professional_network_url text,
  person_id uuid,
  profile_snapshot_id uuid,
  processed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_search_receipt_rows_ordinal_key unique (
    receipt_id, ordinal
  ),
  constraint sourcing_search_receipt_rows_provider_ordinal_key unique (
    receipt_id, provider_ordinal
  ),
  constraint sourcing_search_receipt_rows_receipt_fkey foreign key (
    receipt_id, sourcing_run_id, job_run_id, generation
  ) references app.sourcing_search_receipts(
    id, sourcing_run_id, job_run_id, generation
  ) on delete restrict,
  constraint sourcing_search_receipt_rows_person_fkey foreign key (person_id)
    references app.people(id) on delete restrict,
  constraint sourcing_search_receipt_rows_snapshot_fkey foreign key (
    profile_snapshot_id, person_id
  ) references app.person_profile_snapshots(id, person_id) on delete restrict,
  constraint sourcing_search_receipt_rows_ordinal_check check (
    ordinal between 0 and 499
    and provider_ordinal between 0 and 499
    and generation between 1 and 9007199254740991
  ),
  constraint sourcing_search_receipt_rows_checksum_check check (
    profile_checksum ~ '^[0-9a-f]{64}$'
    and pg_catalog.jsonb_typeof(profile_json) = 'object'
  ),
  constraint sourcing_search_receipt_rows_identity_check check (
    (provider_person_id is null or pg_catalog.length(provider_person_id) between 1 and 200)
    and (
      professional_network_url is null
      or pg_catalog.length(professional_network_url) between 1 and 2048
    )
  ),
  constraint sourcing_search_receipt_rows_state_check check (
    (
      state = 'pending' and quarantine_reason is null
      and shape_evidence_json is null and person_id is null
      and profile_snapshot_id is null and processed_at is null
    ) or (
      state = 'ingested' and quarantine_reason is null
      and shape_evidence_json is null and person_id is not null
      and profile_snapshot_id is not null and processed_at is not null
    ) or (
      state = 'quarantined' and quarantine_reason in (
        'invalid_profile_shape', 'checksum_mismatch', 'missing_identity',
        'identity_conflict', 'duplicate_provider_person_id',
        'duplicate_profile_url', 'duplicate_person'
      ) and shape_evidence_json is not null and person_id is null
      and profile_snapshot_id is null and processed_at is not null
    )
  ),
  constraint sourcing_search_receipt_rows_shape_evidence_check check (
    shape_evidence_json is null or (
      pg_catalog.jsonb_typeof(shape_evidence_json) = 'object'
      and pg_catalog.octet_length(shape_evidence_json::text) <= 2048
    )
  )
);

create index sourcing_search_receipt_rows_pending_idx
  on app.sourcing_search_receipt_rows(receipt_id, ordinal)
  where state = 'pending';

create table app.sourcing_search_quarantines (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  receipt_id uuid not null,
  sourcing_run_id uuid not null,
  generation bigint not null,
  provider_ordinal integer not null,
  reason text not null,
  shape_evidence_json jsonb not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_search_quarantines_ordinal_key unique (
    receipt_id, provider_ordinal
  ),
  constraint sourcing_search_quarantines_receipt_fkey foreign key (receipt_id)
    references app.sourcing_search_receipts(id) on delete restrict,
  constraint sourcing_search_quarantines_run_fkey foreign key (sourcing_run_id)
    references app.sourcing_runs(id) on delete restrict,
  constraint sourcing_search_quarantines_values_check check (
    generation between 1 and 9007199254740991
    and provider_ordinal between 0 and 499
    and reason in (
      'invalid_row_shape','structural_limit_exceeded','missing_identity',
      'invalid_identity','invalid_professional_profile','identity_conflict',
      'duplicate_identity'
    )
    and pg_catalog.jsonb_typeof(shape_evidence_json) = 'object'
    and pg_catalog.octet_length(shape_evidence_json::text) <= 2048
  )
);

create table app.sourcing_search_profile_references (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  receipt_id uuid not null,
  receipt_row_id uuid not null,
  provider_rank integer not null,
  person_id uuid not null,
  profile_snapshot_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_search_profile_references_row_key unique (receipt_row_id),
  constraint sourcing_search_profile_references_run_person_key unique (
    sourcing_run_id, person_id
  ),
  constraint sourcing_search_profile_references_rank_key unique (
    sourcing_run_id, provider_rank
  ),
  constraint sourcing_search_profile_references_run_fkey
    foreign key (sourcing_run_id) references app.sourcing_runs(id)
    on delete restrict,
  constraint sourcing_search_profile_references_receipt_fkey
    foreign key (receipt_id) references app.sourcing_search_receipts(id)
    on delete restrict,
  constraint sourcing_search_profile_references_row_fkey
    foreign key (receipt_row_id) references app.sourcing_search_receipt_rows(id)
    on delete restrict,
  constraint sourcing_search_profile_references_snapshot_fkey
    foreign key (profile_snapshot_id, person_id)
    references app.person_profile_snapshots(id, person_id) on delete restrict,
  constraint sourcing_search_profile_references_rank_check check (
    provider_rank between 1 and 500
  )
);

create table app.sourcing_search_replacement_authorizations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  generation bigint not null,
  predecessor_attempt_id uuid not null,
  member_id uuid not null,
  normalized_reason text not null,
  maximum_credits_milli bigint not null,
  idempotency_key text not null,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_search_replacement_authorizations_run_key unique (
    sourcing_run_id
  ),
  constraint sourcing_search_replacement_authorizations_attempt_key unique (
    predecessor_attempt_id
  ),
  constraint sourcing_search_replacement_authorizations_idempotency_key unique (
    member_id, idempotency_key
  ),
  constraint sourcing_search_replacement_authorizations_run_fkey
    foreign key (sourcing_run_id) references app.sourcing_runs(id)
    on delete restrict,
  constraint sourcing_search_replacement_authorizations_attempt_fkey
    foreign key (predecessor_attempt_id) references app.sourcing_provider_attempts(id)
    on delete restrict,
  constraint sourcing_search_replacement_authorizations_member_fkey
    foreign key (member_id) references app.members(id) on delete restrict,
  constraint sourcing_search_replacement_authorizations_values_check check (
    generation between 1 and 9007199254740991
    and maximum_credits_milli between 1 and 9007199254740991
    and normalized_reason = pg_catalog.btrim(normalized_reason)
    and pg_catalog.length(normalized_reason) between 1 and 500
    and idempotency_key ~ '^[A-Za-z0-9._:-]{1,200}$'
  )
);

create table app.sourcing_search_settlements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  provider_attempt_id uuid not null,
  endpoint text not null default 'search',
  sourcing_run_id uuid not null,
  generation bigint not null,
  claim_token uuid not null,
  permit_id uuid not null,
  outcome text not null,
  dispatched boolean not null,
  usage_outcome text not null,
  credits_used_milli bigint,
  provider_request_id text,
  retry_after_ms bigint,
  rate_remaining bigint,
  error_code text,
  correlation_id uuid not null,
  settled_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_search_settlements_attempt_key unique (
    provider_attempt_id
  ),
  constraint sourcing_search_settlements_attempt_scope_key unique (
    provider_attempt_id,endpoint,sourcing_run_id,generation,claim_token,permit_id
  ),
  constraint sourcing_search_settlements_attempt_fkey foreign key (
    provider_attempt_id,endpoint,sourcing_run_id,generation,claim_token,permit_id
  ) references app.sourcing_provider_attempts(
    id,endpoint,work_id,generation,claim_token,permit_id
  ) on delete restrict,
  constraint sourcing_search_settlements_run_fkey
    foreign key (sourcing_run_id) references app.sourcing_runs(id)
    on delete restrict,
  constraint sourcing_search_settlements_values_check check (
    generation between 1 and 9007199254740991
    and endpoint='search'
    and outcome in (
      'succeeded','failed_before_dispatch','refused','unknown'
    )
    and usage_outcome in ('not_dispatched','known','unknown')
    and (credits_used_milli is null
      or credits_used_milli between 0 and 9007199254740991)
    and (retry_after_ms is null or retry_after_ms between 0 and 86400250)
    and (rate_remaining is null
      or rate_remaining between 0 and 9007199254740991)
    and (provider_request_id is null
      or provider_request_id ~ '^[A-Za-z0-9._:-]{1,200}$')
    and (error_code is null or error_code in (
      'provider_not_configured','provider_invalid_request',
      'provider_authentication_failed','provider_credits_exhausted',
      'provider_not_entitled','provider_rate_limited','provider_unavailable',
      'provider_timeout','provider_response_malformed',
      'provider_response_oversized','provider_response_over_cardinality'
    ))
    and (
      (outcome='succeeded' and dispatched and error_code is null
        and usage_outcome in ('known','unknown'))
      or (outcome='failed_before_dispatch' and not dispatched
        and error_code is not null and usage_outcome='not_dispatched'
        and credits_used_milli is null)
      or (outcome='refused' and dispatched and error_code is not null
        and usage_outcome in ('known','unknown'))
      or (outcome='unknown' and dispatched and error_code is not null
        and usage_outcome='unknown' and credits_used_milli is null)
    )
  )
);

create function private.sourcing_search_contains_contact_data(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  entry record;
begin
  if p_value is null then return false; end if;
  if pg_catalog.jsonb_typeof(p_value) = 'object' then
    for entry in select key, value from pg_catalog.jsonb_each(p_value) loop
      if pg_catalog.lower(entry.key) ~ '(email|phone|telephone|contact)' then
        return true;
      end if;
      if private.sourcing_search_contains_contact_data(entry.value) then
        return true;
      end if;
    end loop;
  elsif pg_catalog.jsonb_typeof(p_value) = 'array' then
    for entry in select null::text as key, value
      from pg_catalog.jsonb_array_elements(p_value)
    loop
      if private.sourcing_search_contains_contact_data(entry.value) then
        return true;
      end if;
    end loop;
  end if;
  return false;
exception when data_exception then return true;
end
$function$;

create function private.sourcing_search_profile_record_valid(p_record jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  snapshot jsonb;
begin
  if not private.strategy_json_has_exact_keys(
      p_record,array['contentChecksum','observedAt','snapshot']::text[]
    )
    or p_record ->> 'contentChecksum' !~ '^[0-9a-f]{64}$'
    or private.crust_discovery_timestamp(p_record -> 'observedAt') is null
    or pg_catalog.jsonb_typeof(p_record -> 'snapshot') <> 'object'
    or private.sourcing_search_contains_contact_data(p_record)
  then return false; end if;
  snapshot := p_record -> 'snapshot';
  if not private.strategy_json_has_exact_keys(
      snapshot,array[
        'schemaVersion','apiVersion','evidenceScope','providerPersonId',
        'professionalNetworkProfileUrl','fullName','firstName','lastName',
        'headline','profileSummary','photoUrl','location','currentEmployment',
        'pastEmployment','education','collectionEvidence','skills','honors',
        'certifications'
      ]::text[]
    )
    or snapshot -> 'schemaVersion' <> '1'::jsonb
    or snapshot ->> 'apiVersion' <> '2025-11-01'
    or pg_catalog.jsonb_typeof(snapshot -> 'currentEmployment') <> 'array'
    or pg_catalog.jsonb_array_length(snapshot -> 'currentEmployment') > 50
    or pg_catalog.jsonb_typeof(snapshot -> 'pastEmployment') <> 'array'
    or pg_catalog.jsonb_array_length(snapshot -> 'pastEmployment') > 100
    or pg_catalog.jsonb_typeof(snapshot -> 'education') <> 'array'
    or pg_catalog.jsonb_array_length(snapshot -> 'education') > 50
    or private.strategy_sha256(private.strategy_canonical_json(snapshot))
      <> p_record ->> 'contentChecksum'
  then return false; end if;
  return true;
exception when data_exception then return false;
end
$function$;

alter table app.sourcing_search_quarantines
  add constraint sourcing_search_quarantines_no_contact_check check (
    not private.sourcing_search_contains_contact_data(shape_evidence_json)
  );

create function private.sourcing_search_failure_code_valid(p_code text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select p_code in (
    'provider_not_configured','provider_invalid_request',
    'provider_authentication_failed','provider_credits_exhausted',
    'provider_not_entitled','provider_rate_limited','provider_unavailable',
    'provider_timeout','provider_response_malformed',
    'provider_response_oversized','provider_response_over_cardinality'
  )
$function$;

create function private.protect_sourcing_search_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode='23514',
      message='Sourcing Search history is retained.';
  end if;
  if tg_table_name in (
      'sourcing_search_profile_references',
      'sourcing_search_quarantines',
      'sourcing_search_settlements',
      'sourcing_search_replacement_authorizations'
    ) then
    raise exception using errcode='23514',
      message='Sourcing Search evidence is immutable.';
  end if;
  return new;
end
$function$;

create trigger sourcing_search_profile_references_immutable
before update or delete on app.sourcing_search_profile_references
for each row execute function private.protect_sourcing_search_history();

create trigger sourcing_search_quarantines_immutable
before update or delete on app.sourcing_search_quarantines
for each row execute function private.protect_sourcing_search_history();

create trigger sourcing_search_settlements_immutable
before update or delete on app.sourcing_search_settlements
for each row execute function private.protect_sourcing_search_history();

create trigger sourcing_search_replacement_authorizations_immutable
before update or delete on app.sourcing_search_replacement_authorizations
for each row execute function private.protect_sourcing_search_history();

create function private.register_sourcing_run_workflow(
  p_sourcing_run_id uuid,
  p_expected_company_id uuid,
  p_expected_role_id uuid,
  p_outbox_event_id uuid,
  p_workflow_run_id text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  job_record app.job_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  event_record app.outbox_events%rowtype;
begin
  if p_sourcing_run_id is null or p_expected_company_id is null
    or p_expected_role_id is null or p_outbox_event_id is null
    or p_correlation_id is null or p_workflow_run_id is null
    or p_workflow_run_id <> pg_catalog.btrim(p_workflow_run_id)
    or pg_catalog.length(p_workflow_run_id) not between 1 and 255
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.source='crust_search'
  for update;
  if run_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=run_record.id;
  if detail_record.job_run_id is null or detail_record.company_id<>p_expected_company_id
    or detail_record.role_id<>p_expected_role_id
    or detail_record.work_generation<>1
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select job_row.* into job_record from app.job_runs job_row
  where job_row.id=detail_record.job_run_id for update;
  if job_record.status in ('succeeded','failed','dead_lettered','cancelled') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_terminal'
    );
  end if;
  select event_row.* into event_record from app.outbox_events event_row
  where event_row.id=p_outbox_event_id
    and event_row.id=detail_record.initial_outbox_event_id
    and event_row.id=job_record.workflow_outbox_event_id
    and event_row.aggregate_type='sourcing_run'
    and event_row.aggregate_id=run_record.id
    and event_row.event_type='provena/sourcing-run.execute.requested.v1'
    and event_row.payload_schema_version=1
    and event_row.correlation_id=p_correlation_id
    and job_record.correlation_id=p_correlation_id
    and event_row.payload_json=pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',run_record.id,
      'outboxEventId',event_row.id,'companyId',detail_record.company_id,
      'roleId',detail_record.role_id,'candidacyId',null,
      'correlationId',p_correlation_id,'causationId',event_row.causation_id
    )
    and event_row.status in ('processing','succeeded')
  for share;
  if event_record.id is null
    or (job_record.inngest_run_id is not null
      and job_record.inngest_run_id<>p_workflow_run_id)
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  update app.job_runs job_row set inngest_run_id=p_workflow_run_id
  where job_row.id=job_record.id and job_row.inngest_run_id is null;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'outcome',case when job_record.inngest_run_id is null
      then 'registered' else 'replayed' end,
    'generation',detail_record.work_generation
  );
end
$function$;

create function private.reserve_sourcing_search_attempt(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  run_record app.sourcing_runs%rowtype;
  job_record app.job_runs%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  requester_member app.members%rowtype;
  connection_record app.provider_connections%rowtype;
  gate_record app.sourcing_endpoint_call_gates%rowtype;
  prior_attempt app.sourcing_provider_attempts%rowtype;
  replacement_record app.sourcing_search_replacement_authorizations%rowtype;
  effect record;
  token_result jsonb;
  current_context jsonb;
  current_proof jsonb;
  captured_at timestamptz;
  now_value timestamptz;
  attempt_id_value uuid := pg_catalog.gen_random_uuid();
  claim_token_value uuid := pg_catalog.gen_random_uuid();
  permit_id_value uuid := pg_catalog.gen_random_uuid();
  attempt_number_value integer;
  exclusion_count_value integer;
  rate_limit numeric;
  token_limit numeric;
  endpoint_spacing_ms bigint;
  retained_credits_milli bigint;
  idempotency_value text;
begin
  if p_sourcing_run_id is null or p_correlation_id is null
    or p_expected_generation is null
    or p_expected_generation not between 1 and 9007199254740991
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;

  -- Discover only immutable identities before taking locks. The write lock
  -- order begins with the Company and Role, then their review operands.
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id;
  if detail_record.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=detail_record.company_id for update;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=detail_record.role_id
    and role_row.company_id=company_record.id for update;
  select member_row.* into requester_member from app.members member_row
  where member_row.id=detail_record.requester_member_id for update;
  perform 1 from app.company_brains brain_row
  where brain_row.id=detail_record.company_brain_id
    and brain_row.company_id=company_record.id for update;
  perform 1 from app.role_brains brain_row
  where brain_row.id=detail_record.role_brain_id
    and brain_row.role_id=role_record.id for update;
  perform 1 from app.strategies strategy_row
  where strategy_row.id=detail_record.strategy_id
    and strategy_row.role_id=role_record.id for update;
  perform 1 from app.feedback_events feedback_row
  where feedback_row.role_id=role_record.id order by feedback_row.id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.source='crust_search'
  for update;
  select job_row.* into job_record from app.job_runs job_row
  where job_row.id=detail_record.job_run_id for update;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.job_run_id=job_record.id for update;

  if run_record.id is null or job_record.id is null
    or run_record.role_id<>detail_record.role_id
    or job_record.subject_id<>run_record.id
    or job_record.job_type<>'execute-sourcing-run-v1'
    or job_record.correlation_id<>p_correlation_id
    or job_record.inngest_run_id is null
    or detail_record.work_generation<>p_expected_generation
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if job_record.status in ('succeeded','failed','dead_lettered','cancelled')
    or run_record.status in ('completed','failed','cancelled')
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','cancelled');
  end if;
  if company_record.status<>'active' or company_record.archived_at is not null
    or role_record.status<>'active' or role_record.archived_at is not null
    or requester_member.id is null or requester_member.status<>'active'
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  if detail_record.request_hash<>private.strategy_sha256(
      private.strategy_canonical_json(pg_catalog.jsonb_build_object(
        'apiVersion',detail_record.api_version,
        'compilerId',detail_record.compiler_id,
        'mappingContractId',detail_record.mapping_contract_id,
        'request',run_record.provider_query_json
      ))
    )
    or detail_record.serialized_request_bytes<>
      pg_catalog.octet_length(
        private.strategy_canonical_json(run_record.provider_query_json)
      )
    or not private.sourcing_request_v1_is_valid(run_record.provider_query_json)
    or (run_record.provider_query_json ->> 'limit')::integer
      <>run_record.requested_batch_size
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select pg_catalog.count(*)::integer into exclusion_count_value
  from (
    select 1
    from pg_catalog.jsonb_array_elements_text(
      coalesce(
        run_record.provider_query_json #> '{post_processing,exclude_profiles}',
        '[]'::jsonb
      )
    )
    limit detail_record.provider_exclusion_maximum + 1
  ) bounded_exclusions;
  if exclusion_count_value<>detail_record.exclusion_count
    or exclusion_count_value>detail_record.provider_exclusion_maximum
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;

  -- Paid-call order: business operands above, then endpoint permit, shared
  -- token row, canonical connection, attempt and provider-effect evidence.
  gate_record:=private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(),'search',null,false
  );
  select connection_row.* into connection_record
  from app.provider_connections connection_row
  where connection_row.provider='crust'
    and connection_row.scope_type='global'
    and connection_row.scope_key='global'
  for update;
  now_value:=pg_catalog.clock_timestamp();
  if connection_record.id is null or connection_record.status='revoked'
    or connection_record.config_json ? 'contactEnrichmentBillingV1'
    or connection_record.config_json ? 'sourcingSearchBillingV1'
    or connection_record.last_error_code='provider_discovery_billed'
  then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome',case
        when connection_record.config_json ? 'contactEnrichmentBillingV1'
          or connection_record.config_json ? 'sourcingSearchBillingV1'
          or connection_record.last_error_code='provider_discovery_billed'
        then 'billing_stopped' else 'capability_unavailable' end
    );
  end if;
  captured_at:=private.crust_discovery_timestamp(
    detail_record.capability_context_json->'capturedAt'
  );
  current_context:=private.current_strategy_capability_context(captured_at);
  current_proof:=connection_record.config_json->'sourcingSearchAdmissionV1';
  if detail_record.capability_context_checksum<>private.strategy_sha256(
      private.strategy_canonical_json(detail_record.capability_context_json)
    )
    or detail_record.search_admission_proof_checksum<>private.strategy_sha256(
      private.strategy_canonical_json(detail_record.search_admission_proof_json)
    )
    or current_context is distinct from detail_record.capability_context_json
    or not private.sourcing_search_admission_proof_v2_is_valid(
      detail_record.search_admission_proof_json,
      detail_record.capability_context_json,
      now_value
    )
    or private.sourcing_search_admission_proof(current_proof,now_value) is null
  then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','capability_unavailable'
    );
  end if;
  if current_proof->'creditsRemaining'<>'null'::jsonb
    and (current_proof->>'creditsRemaining')::numeric
      < detail_record.initial_search_credit_ceiling_milli::numeric/1000
  then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','insufficient_credit'
    );
  end if;
  if exists (
    select 1 from app.sourcing_search_receipts receipt_row
    where receipt_row.sourcing_run_id=run_record.id
      and receipt_row.generation=p_expected_generation
      and receipt_row.selected_for_ingestion
  ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_reserved'
    );
  end if;

  select attempt_row.* into prior_attempt
  from app.sourcing_provider_attempts attempt_row
  where attempt_row.work_kind='sourcing_run'
    and attempt_row.work_id=run_record.id
    and attempt_row.generation=p_expected_generation
    and attempt_row.endpoint='search'
  order by attempt_row.attempt_number desc limit 1 for update;
  if prior_attempt.id is not null and prior_attempt.state='reserved'
    and prior_attempt.lease_expires_at<=now_value
  then
    update app.sourcing_provider_attempts attempt_row
    set state='failed_before_dispatch',completed_at=now_value,
      usage_outcome='not_dispatched',error_code='lease_expired',
      updated_at=now_value
    where attempt_row.id=prior_attempt.id;
    perform private.fail_provider_effect(
      'provider_effect:crust','v1|search|'||prior_attempt.id::text,
      'lease_expired'
    );
    prior_attempt.state:='failed_before_dispatch';
  elsif prior_attempt.id is not null and prior_attempt.state='calling'
    and prior_attempt.lease_expires_at<=now_value
  then
    update app.sourcing_provider_attempts attempt_row
    set state='unknown',completed_at=now_value,usage_outcome='unknown',
      error_code='lease_expired_after_dispatch',updated_at=now_value
    where attempt_row.id=prior_attempt.id;
    perform private.mark_provider_effect_ambiguous(
      'provider_effect:crust','v1|search|'||prior_attempt.id::text,
      'lease_expired_after_dispatch'
    );
    prior_attempt.state:='unknown';
  end if;
  if prior_attempt.id is not null and prior_attempt.state in ('reserved','calling') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_reserved'
    );
  end if;
  if prior_attempt.id is not null and prior_attempt.state='succeeded' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_reserved'
    );
  end if;
  attempt_number_value:=coalesce(prior_attempt.attempt_number,0)+1;
  if attempt_number_value>2 then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','attempt_limit'
    );
  end if;
  if prior_attempt.id is not null
    and prior_attempt.state in ('refused','unknown')
  then
    select authorization_row.* into replacement_record
    from app.sourcing_search_replacement_authorizations authorization_row
    where authorization_row.sourcing_run_id=run_record.id for update;
    if replacement_record.id is null
      or replacement_record.predecessor_attempt_id<>prior_attempt.id
      or replacement_record.generation<>p_expected_generation
      or replacement_record.maximum_credits_milli
        <>detail_record.initial_search_credit_ceiling_milli
    then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','replacement_authorization_required'
      );
    end if;
  end if;
  if gate_record.permit_id is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','endpoint_busy'
    );
  end if;
  if greatest(gate_record.next_allowed_at,gate_record.cooldown_until)>now_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','rate_wait');
  end if;
  select coalesce(pg_catalog.sum(
    case when attempt_row.state='failed_before_dispatch'
      then 0 else attempt_row.max_credits_milli end
  ),0)::bigint into retained_credits_milli
  from app.sourcing_provider_attempts attempt_row
  where attempt_row.work_kind='sourcing_run'
    and attempt_row.work_id=run_record.id
    and attempt_row.generation=p_expected_generation
    and attempt_row.endpoint='search';
  if retained_credits_milli+detail_record.initial_search_credit_ceiling_milli
    >detail_record.authorized_search_credit_ceiling_milli
  then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','attempt_limit'
    );
  end if;
  rate_limit:=(current_proof->>'effectiveRateLimitRpm')::numeric;
  token_limit:=case when current_proof->'tokenLimitRpm'<>'null'::jsonb
    then (current_proof->>'tokenLimitRpm')::numeric end;
  token_result:=private.admit_crust_token_rate(
    attempt_id_value,'search',token_limit,true
  );
  if token_result->>'outcome'='waiting' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','rate_wait');
  elsif token_result->>'outcome'<>'admitted' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  endpoint_spacing_ms:=pg_catalog.ceil(60000/rate_limit)::bigint;
  idempotency_value:='search:'||run_record.id::text||':'
    ||p_expected_generation::text||':'||attempt_number_value::text;
  insert into app.sourcing_provider_attempts(
    id,provider_connection_id,provider,endpoint,work_kind,work_id,
    sourcing_run_id,generation,attempt_number,idempotency_key,request_hash,
    request_cardinality,max_credits_milli,state,claim_token,permit_id,
    lease_expires_at
  ) values (
    attempt_id_value,connection_record.id,'crust','search','sourcing_run',
    run_record.id,run_record.id,p_expected_generation,attempt_number_value,
    idempotency_value,detail_record.request_hash,
    run_record.requested_batch_size,
    detail_record.initial_search_credit_ceiling_milli,'reserved',
    claim_token_value,permit_id_value,now_value+interval '2 minutes'
  );
  select * into effect from private.claim_provider_effect(
    'provider_effect:crust','v1|search|'||attempt_id_value::text,
    'v1|search|'||attempt_id_value::text,120
  );
  if effect.outcome<>'claimed' then
    raise exception using errcode='55000',
      message='Sourcing Search effect admission unavailable.';
  end if;
  update app.sourcing_endpoint_call_gates
  set permit_id=permit_id_value,attempt_id=attempt_id_value,work_id=run_record.id,
    generation=p_expected_generation,claim_token=claim_token_value,
    acquired_at=now_value,expires_at=now_value+interval '60 seconds',
    next_allowed_at=now_value
      + endpoint_spacing_ms*interval '1 millisecond'
  where endpoint='search';
  update app.job_runs job_row
  set status='processing',claim_token=claim_token_value,
    lease_expires_at=now_value+interval '2 minutes',
    execution_attempt_count=job_row.execution_attempt_count+1,
    started_at=coalesce(job_row.started_at,now_value),heartbeat_at=now_value,
    error_code=null
  where job_row.id=job_record.id;
  update app.sourcing_runs run_row
  set status='running',started_at=coalesce(run_row.started_at,now_value),
    failure_code=null
  where run_row.id=run_record.id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','reserved',
    'attemptNumber',attempt_number_value,
    'fence',pg_catalog.jsonb_build_object(
      'attemptId',attempt_id_value,'claimToken',claim_token_value,
      'expectedGeneration',p_expected_generation,
      'jobRunId',job_record.id,'permitId',permit_id_value,
      'runId',run_record.id
    ),
    'leaseExpiresAt',private.enrichment_timestamp(
      now_value+interval '2 minutes'
    ),
    'maxCreditsMilli',detail_record.initial_search_credit_ceiling_milli,
    'request',run_record.provider_query_json,
    'requestHash',detail_record.request_hash
  );
exception when numeric_value_out_of_range or data_exception then
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
end
$function$;

create function private.mark_sourcing_search_attempt_calling(
  p_attempt_id uuid,
  p_job_run_id uuid,
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_claim_token uuid,
  p_permit_id uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  requester_member app.members%rowtype;
  gate_record app.sourcing_endpoint_call_gates%rowtype;
  connection_record app.provider_connections%rowtype;
  attempt_record app.sourcing_provider_attempts%rowtype;
  current_context jsonb;
  current_proof jsonb;
  captured_at timestamptz;
  now_value timestamptz;
begin
  if p_attempt_id is null or p_job_run_id is null
    or p_sourcing_run_id is null or p_expected_generation is null
    or p_claim_token is null or p_permit_id is null
    or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.job_run_id=p_job_run_id
    and detail_row.sourcing_run_id=p_sourcing_run_id;
  if detail_record.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=detail_record.company_id for update;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=detail_record.role_id
    and role_row.company_id=company_record.id for update;
  select member_row.* into requester_member from app.members member_row
  where member_row.id=detail_record.requester_member_id for update;
  perform 1 from app.company_brains where id=detail_record.company_brain_id for update;
  perform 1 from app.role_brains where id=detail_record.role_brain_id for update;
  perform 1 from app.strategies where id=detail_record.strategy_id for update;
  perform 1 from app.feedback_events
    where role_id=detail_record.role_id order by id for update;
  select * into run_record from app.sourcing_runs
  where id=p_sourcing_run_id for update;
  select * into job_record from app.job_runs where id=p_job_run_id for update;
  select * into gate_record from app.sourcing_endpoint_call_gates
  where endpoint='search' for update;
  perform private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(),'search',null,false
  );
  select connection_row.* into connection_record
  from app.provider_connections connection_row
  where connection_row.provider='crust'
    and connection_row.scope_type='global'
    and connection_row.scope_key='global'
  for update;
  select * into attempt_record from app.sourcing_provider_attempts
  where id=p_attempt_id for update;
  if attempt_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  if attempt_record.state='calling'
    and attempt_record.work_id=p_sourcing_run_id
    and attempt_record.generation=p_expected_generation
    and attempt_record.claim_token=p_claim_token
    and attempt_record.permit_id=p_permit_id
  then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_calling'
    );
  end if;
  if attempt_record.state<>'reserved'
    or attempt_record.work_id<>p_sourcing_run_id
    or attempt_record.generation<>p_expected_generation
    or attempt_record.claim_token<>p_claim_token
    or attempt_record.permit_id<>p_permit_id
    or detail_record.work_generation<>p_expected_generation
    or job_record.correlation_id<>p_correlation_id
    or job_record.status<>'processing'
    or job_record.claim_token<>p_claim_token
    or run_record.status<>'running'
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  now_value:=pg_catalog.clock_timestamp();
  captured_at:=private.crust_discovery_timestamp(
    detail_record.capability_context_json->'capturedAt'
  );
  current_context:=private.current_strategy_capability_context(captured_at);
  current_proof:=connection_record.config_json->'sourcingSearchAdmissionV1';
  if company_record.id is null or company_record.status<>'active'
    or company_record.archived_at is not null
    or role_record.id is null or role_record.status<>'active'
    or role_record.archived_at is not null
    or requester_member.id is null or requester_member.status<>'active'
    or connection_record.id is null or connection_record.status='revoked'
    or connection_record.config_json ? 'contactEnrichmentBillingV1'
    or connection_record.config_json ? 'sourcingSearchBillingV1'
    or connection_record.last_error_code='provider_discovery_billed'
    or current_context is distinct from detail_record.capability_context_json
    or not private.sourcing_search_admission_proof_v2_is_valid(
      detail_record.search_admission_proof_json,
      detail_record.capability_context_json,
      now_value
    )
    or private.sourcing_search_admission_proof(current_proof,now_value) is null
    or attempt_record.lease_expires_at<=now_value
    or job_record.lease_expires_at<=now_value
    or gate_record.permit_id is distinct from p_permit_id
    or gate_record.attempt_id is distinct from p_attempt_id
    or gate_record.work_id is distinct from p_sourcing_run_id
    or gate_record.generation is distinct from p_expected_generation
    or gate_record.claim_token is distinct from p_claim_token
    or gate_record.expires_at<=now_value
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claim_lost');
  end if;
  update app.sourcing_provider_attempts attempt_row
  set state='calling',possible_dispatch_at=now_value,updated_at=now_value
  where attempt_row.id=p_attempt_id;
  update app.job_runs job_row set heartbeat_at=now_value
  where job_row.id=p_job_run_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','calling');
end
$function$;

create function private.authorize_sourcing_search_replacement(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_predecessor_attempt_id uuid,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  run_record app.sourcing_runs%rowtype;
  prior_attempt app.sourcing_provider_attempts%rowtype;
  existing_record app.sourcing_search_replacement_authorizations%rowtype;
  actor_member app.members%rowtype;
  connection_record app.provider_connections%rowtype;
  current_proof jsonb;
  normalized_reason text;
  created_id uuid := pg_catalog.gen_random_uuid();
begin
  normalized_reason:=private.normalize_strategy_reason(p_reason);
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_sourcing_run_id is null or p_expected_generation is null
    or p_predecessor_attempt_id is null or p_idempotency_key is null
    or p_correlation_id is null or normalized_reason is null
    or normalized_reason is distinct from p_reason
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id;
  if detail_record.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  perform 1 from app.companies where id=detail_record.company_id for update;
  perform 1 from app.roles where id=detail_record.role_id for update;
  select member_row.* into actor_member from app.members member_row
  where member_row.id=p_actor_member_id for update;
  perform 1 from app.company_brains where id=detail_record.company_brain_id for update;
  perform 1 from app.role_brains where id=detail_record.role_brain_id for update;
  perform 1 from app.strategies where id=detail_record.strategy_id for update;
  perform 1 from app.feedback_events
    where role_id=detail_record.role_id order by id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id for update;
  select connection_row.* into connection_record
  from app.provider_connections connection_row
  where connection_row.provider='crust'
    and connection_row.scope_type='global'
    and connection_row.scope_key='global'
  for update;
  select authorization_row.* into existing_record
  from app.sourcing_search_replacement_authorizations authorization_row
  where authorization_row.member_id=p_actor_member_id
    and authorization_row.idempotency_key=p_idempotency_key::text
  for update;
  if actor_member.id is null
    or actor_member.auth_user_id<>p_actor_auth_user_id
    or actor_member.status<>'active'
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  if existing_record.id is not null then
    if existing_record.sourcing_run_id=p_sourcing_run_id
      and existing_record.generation=p_expected_generation
      and existing_record.predecessor_attempt_id=p_predecessor_attempt_id
      and existing_record.normalized_reason=normalized_reason
    then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','replayed',
        'sourcingRunId',p_sourcing_run_id,
        'authorizationId',existing_record.id,
        'maximumCreditsMilli',existing_record.maximum_credits_milli
      );
    end if;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','idempotency_conflict'
    );
  end if;
  if not exists (
      select 1 from app.roles role_row
      join app.companies company_row on company_row.id=role_row.company_id
      where role_row.id=detail_record.role_id
        and role_row.status='active' and role_row.archived_at is null
        and company_row.status='active' and company_row.archived_at is null
    )
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  if connection_record.id is null or connection_record.status='revoked' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  if connection_record.config_json ? 'contactEnrichmentBillingV1'
    or connection_record.config_json ? 'sourcingSearchBillingV1'
    or connection_record.last_error_code='provider_discovery_billed'
  then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','billing_stopped'
  ); end if;
  current_proof:=connection_record.config_json->'sourcingSearchAdmissionV1';
  if private.sourcing_search_admission_proof(
      current_proof,pg_catalog.clock_timestamp()
    ) is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  if current_proof->'creditsRemaining'<>'null'::jsonb
    and (current_proof->>'creditsRemaining')::numeric
      <detail_record.initial_search_credit_ceiling_milli::numeric/1000
  then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','insufficient_credit'
  ); end if;
  select attempt_row.* into prior_attempt
  from app.sourcing_provider_attempts attempt_row
  where attempt_row.id=p_predecessor_attempt_id for update;
  if detail_record.work_generation<>p_expected_generation
    or prior_attempt.id is null
    or prior_attempt.sourcing_run_id<>p_sourcing_run_id
    or prior_attempt.generation<>p_expected_generation
    or prior_attempt.attempt_number<>1
    or prior_attempt.state not in ('refused','unknown')
    or prior_attempt.possible_dispatch_at is null
    or exists (
      select 1 from app.sourcing_search_replacement_authorizations
      where sourcing_run_id=p_sourcing_run_id
    )
  then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'outcome',case
        when prior_attempt.id is null
          or prior_attempt.sourcing_run_id<>p_sourcing_run_id
          or prior_attempt.generation<>p_expected_generation then 'stale'
        when prior_attempt.state not in ('refused','unknown')
          or prior_attempt.possible_dispatch_at is null then 'not_ambiguous'
        else 'replacement_limit' end
    );
  end if;
  update app.sourcing_run_jobs detail_row
  set authorized_search_credit_ceiling_milli=
    detail_row.initial_search_credit_ceiling_milli*2
  where detail_row.job_run_id=detail_record.job_run_id
    and detail_row.authorized_search_credit_ceiling_milli
      =detail_row.initial_search_credit_ceiling_milli;
  if not found then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','replacement_limit'
    );
  end if;
  insert into app.sourcing_search_replacement_authorizations(
    id,sourcing_run_id,generation,predecessor_attempt_id,member_id,
    normalized_reason,maximum_credits_milli,idempotency_key,correlation_id
  ) values (
    created_id,p_sourcing_run_id,p_expected_generation,
    p_predecessor_attempt_id,p_actor_member_id,normalized_reason,
    detail_record.initial_search_credit_ceiling_milli,
    p_idempotency_key::text,p_correlation_id
  );
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,request_id,
    correlation_id,after_json,occurred_at
  ) values (
    'sourcing.search_replacement_authorized','sourcing_run',
    p_sourcing_run_id,'member',p_actor_member_id,p_idempotency_key,
    p_correlation_id,pg_catalog.jsonb_build_object(
      'generation',p_expected_generation,
      'predecessorAttemptId',p_predecessor_attempt_id,
      'maximumCreditsMilli',detail_record.initial_search_credit_ceiling_milli,
      'reasonChecksum',private.strategy_sha256(normalized_reason)
    ),pg_catalog.transaction_timestamp()
  );
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','authorized',
    'sourcingRunId',p_sourcing_run_id,'authorizationId',created_id,
    'maximumCreditsMilli',detail_record.initial_search_credit_ceiling_milli
  );
exception when unique_violation then
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','replacement_limit'
  );
end
$function$;

create function private.sourcing_search_settlement_valid(p_result jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  metadata jsonb;
  value_record jsonb;
  profile_record jsonb;
  quarantine_record jsonb;
  identity_record jsonb;
  returned_count_value integer;
  covered_count integer;
  minimum_ordinal integer;
  maximum_ordinal integer;
begin
  if pg_catalog.jsonb_typeof(p_result)<>'object'
    or p_result->>'outcome' not in ('accepted','failed','ambiguous')
    or pg_catalog.jsonb_typeof(p_result->'dispatched')<>'boolean'
    or pg_catalog.jsonb_typeof(p_result->'metadata')<>'object'
  then return false; end if;
  metadata:=p_result->'metadata';
  if not private.strategy_json_has_exact_keys(
      metadata,array[
        'creditsUsedMilli','privateRequestId','rateRemaining','retryAfterMs'
      ]::text[]
    )
    or (
      metadata->'creditsUsedMilli'<>'null'::jsonb and (
        pg_catalog.jsonb_typeof(metadata->'creditsUsedMilli')<>'number'
        or metadata->>'creditsUsedMilli' !~ '^[0-9]+$'
        or (metadata->>'creditsUsedMilli')::numeric>9007199254740991
      )
    )
    or (
      metadata->'rateRemaining'<>'null'::jsonb and (
        pg_catalog.jsonb_typeof(metadata->'rateRemaining')<>'number'
        or metadata->>'rateRemaining' !~ '^[0-9]+$'
        or (metadata->>'rateRemaining')::numeric>9007199254740991
      )
    )
    or (
      metadata->'retryAfterMs'<>'null'::jsonb and (
        pg_catalog.jsonb_typeof(metadata->'retryAfterMs')<>'number'
        or metadata->>'retryAfterMs' !~ '^[0-9]+$'
        or (metadata->>'retryAfterMs')::numeric>86400250
      )
    )
    or (
      metadata->'privateRequestId'<>'null'::jsonb and (
        pg_catalog.jsonb_typeof(metadata->'privateRequestId')<>'string'
        or metadata->>'privateRequestId' !~ '^[A-Za-z0-9._:-]{1,200}$'
      )
    )
  then return false; end if;
  if p_result->>'outcome'<>'accepted' then
    return private.strategy_json_has_exact_keys(
        p_result,array['dispatched','errorCode','metadata','outcome']::text[]
      )
      and private.sourcing_search_failure_code_valid(p_result->>'errorCode')
      and (
        (p_result->>'outcome'='failed')
        or (
          p_result->>'outcome'='ambiguous'
          and p_result->'dispatched'='true'::jsonb
          and p_result->>'errorCode' in (
            'provider_timeout','provider_unavailable'
          )
        )
      )
      and (
        p_result->'dispatched'='true'::jsonb
        or (
          metadata->'creditsUsedMilli'='null'::jsonb
          and metadata->'privateRequestId'='null'::jsonb
        )
      );
  end if;
  if not private.strategy_json_has_exact_keys(
      p_result,array['dispatched','metadata','outcome','value']::text[]
    ) or p_result->'dispatched'<>'true'::jsonb
    or pg_catalog.jsonb_typeof(p_result->'value')<>'object'
  then return false; end if;
  value_record:=p_result->'value';
  if not private.strategy_json_has_exact_keys(
      value_record,array[
        'apiVersion','cursorState','nextCursor','observedAt','profiles','quarantines',
        'responseBytes','responseChecksum','returnedCount','schemaVersion',
        'totalCount'
      ]::text[]
    )
    or value_record->'schemaVersion'<>'1'::jsonb
    or value_record->>'apiVersion'<>'2025-11-01'
    or value_record->>'cursorState' not in (
      'more_available','provider_exhausted','unreported'
    )
    or private.crust_discovery_timestamp(value_record->'observedAt') is null
    or value_record->>'responseChecksum' !~ '^[0-9a-f]{64}$'
    or value_record->>'responseBytes' !~ '^[0-9]+$'
    or (value_record->>'responseBytes')::numeric not between 1 and 20971520
    or value_record->>'returnedCount' !~ '^[0-9]+$'
    or (value_record->>'returnedCount')::numeric not between 0 and 500
    or pg_catalog.jsonb_typeof(value_record->'profiles')<>'array'
    or pg_catalog.jsonb_typeof(value_record->'quarantines')<>'array'
    or (value_record->'totalCount'<>'null'::jsonb and (
      value_record->>'totalCount' !~ '^[0-9]+$'
      or (value_record->>'totalCount')::numeric>9007199254740991
    ))
    or (value_record->'nextCursor'<>'null'::jsonb and (
      pg_catalog.jsonb_typeof(value_record->'nextCursor')<>'string'
      or pg_catalog.length(value_record->>'nextCursor') not between 1 and 16384
    ))
    or (value_record->>'cursorState'='more_available') is distinct from
      (value_record->'nextCursor'<>'null'::jsonb)
    or private.sourcing_search_contains_contact_data(value_record)
  then return false; end if;
  returned_count_value:=(value_record->>'returnedCount')::integer;
  if pg_catalog.jsonb_array_length(value_record->'profiles')
      +pg_catalog.jsonb_array_length(value_record->'quarantines')
      <>returned_count_value
    or (value_record->'totalCount'<>'null'::jsonb
      and (value_record->>'totalCount')::bigint<returned_count_value)
  then return false; end if;
  for profile_record in
    select value from pg_catalog.jsonb_array_elements(value_record->'profiles')
  loop
    if not private.strategy_json_has_exact_keys(
        profile_record,array['identity','inputOrdinal','record']::text[]
      )
      or profile_record->>'inputOrdinal' !~ '^[0-9]+$'
      or (profile_record->>'inputOrdinal')::integer>=returned_count_value
      or pg_catalog.jsonb_typeof(profile_record->'identity')<>'object'
      or not private.sourcing_search_profile_record_valid(profile_record->'record')
      or profile_record#>>'{record,observedAt}'<>value_record->>'observedAt'
    then return false; end if;
    identity_record:=profile_record->'identity';
    if not private.strategy_json_has_exact_keys(
        identity_record,array[
          'canonicalKey','identityChecksum','professionalNetworkProfileUrl',
          'providerPersonId'
        ]::text[]
      )
      or pg_catalog.length(identity_record->>'canonicalKey') not between 1 and 2200
      or identity_record->>'identityChecksum' !~ '^[0-9a-f]{64}$'
      or identity_record->>'identityChecksum'<>private.strategy_sha256(
        private.strategy_canonical_json(
          identity_record-'identityChecksum'
        )
      )
      or (identity_record->'providerPersonId'<>'null'::jsonb and (
        identity_record->>'providerPersonId' !~ '^[1-9][0-9]*$'
        or (identity_record->>'providerPersonId')::numeric>9007199254740991
      ))
      or (identity_record->'professionalNetworkProfileUrl'<>'null'::jsonb and (
        pg_catalog.jsonb_typeof(
          identity_record->'professionalNetworkProfileUrl'
        )<>'string'
        or pg_catalog.length(
          identity_record->>'professionalNetworkProfileUrl'
        ) not between 1 and 2048
      ))
      or (identity_record->'providerPersonId'='null'::jsonb
        and identity_record->'professionalNetworkProfileUrl'='null'::jsonb)
    then return false; end if;
  end loop;
  for quarantine_record in
    select value
    from pg_catalog.jsonb_array_elements(value_record->'quarantines')
  loop
    if not private.strategy_json_has_exact_keys(
        quarantine_record,array['evidence','inputOrdinal','reason']::text[]
      )
      or quarantine_record->>'inputOrdinal' !~ '^[0-9]+$'
      or (quarantine_record->>'inputOrdinal')::integer>=returned_count_value
      or quarantine_record->>'reason' not in (
        'invalid_row_shape','structural_limit_exceeded','missing_identity',
        'invalid_identity','invalid_professional_profile','identity_conflict',
        'duplicate_identity'
      )
      or not private.strategy_json_has_exact_keys(
        quarantine_record->'evidence',array[
          'maximumDepthCapped','nodeCountCapped','topLevelArrayLength',
          'topLevelKeyCount','valueKind'
        ]::text[]
      )
      or pg_catalog.octet_length((quarantine_record->'evidence')::text)>2048
      or private.sourcing_search_contains_contact_data(
        quarantine_record->'evidence'
      )
    then return false; end if;
  end loop;
  select pg_catalog.count(distinct ordinal_value)::integer,
    pg_catalog.min(ordinal_value)::integer,
    pg_catalog.max(ordinal_value)::integer
  into covered_count,minimum_ordinal,maximum_ordinal
  from (
    select (value->>'inputOrdinal')::integer ordinal_value
    from pg_catalog.jsonb_array_elements(value_record->'profiles')
    union all
    select (value->>'inputOrdinal')::integer ordinal_value
    from pg_catalog.jsonb_array_elements(value_record->'quarantines')
  ) ordinals;
  return covered_count=returned_count_value and (
    returned_count_value=0 or (
      minimum_ordinal=0 and maximum_ordinal=returned_count_value-1
    )
  );
exception when data_exception or numeric_value_out_of_range then return false;
end
$function$;

create function private.settle_sourcing_search_attempt(
  p_attempt_id uuid,
  p_job_run_id uuid,
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_claim_token uuid,
  p_permit_id uuid,
  p_correlation_id uuid,
  p_result jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  requester_member app.members%rowtype;
  attempt_record app.sourcing_provider_attempts%rowtype;
  settlement_record app.sourcing_search_settlements%rowtype;
  connection_record app.provider_connections%rowtype;
  metadata jsonb;
  value_record jsonb;
  profile_record jsonb;
  quarantine_record jsonb;
  now_value timestamptz:=pg_catalog.clock_timestamp();
  receipt_id_value uuid:=pg_catalog.gen_random_uuid();
  terminal_state text;
  usage_state text;
  error_value text;
  accepted_count integer:=0;
  quarantine_count integer:=0;
  retry_ms bigint;
  credits_value bigint;
  provider_request_value text;
  rate_remaining_value bigint;
  work_is_current boolean:=false;
  business_is_active boolean:=false;
  receipt_is_selected boolean:=false;
  recovered_without_settlement boolean:=false;
begin
  if p_attempt_id is null or p_job_run_id is null
    or p_sourcing_run_id is null or p_expected_generation is null
    or p_claim_token is null or p_permit_id is null
    or p_correlation_id is null
    or not private.sourcing_search_settlement_valid(p_result)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.job_run_id=p_job_run_id
    and detail_row.sourcing_run_id=p_sourcing_run_id;
  if detail_record.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=detail_record.company_id for update;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=detail_record.role_id
    and role_row.company_id=company_record.id for update;
  select member_row.* into requester_member from app.members member_row
  where member_row.id=detail_record.requester_member_id for update;
  perform 1 from app.company_brains where id=detail_record.company_brain_id for update;
  perform 1 from app.role_brains where id=detail_record.role_brain_id for update;
  perform 1 from app.strategies where id=detail_record.strategy_id for update;
  perform 1 from app.feedback_events
    where role_id=detail_record.role_id order by id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id for update;
  select * into job_record from app.job_runs where id=p_job_run_id for update;
  perform 1 from app.sourcing_endpoint_call_gates
  where endpoint='search' for update;
  perform private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(),'search',null,false
  );
  select * into connection_record from app.provider_connections
  where provider='crust' and scope_type='global' and scope_key='global'
  for update;
  select * into attempt_record from app.sourcing_provider_attempts
  where id=p_attempt_id for update;
  select * into settlement_record from app.sourcing_search_settlements
  where provider_attempt_id=p_attempt_id;
  if settlement_record.id is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_settled'
    );
  end if;
  if attempt_record.id is null or connection_record.id is null
    or attempt_record.work_id<>p_sourcing_run_id
    or attempt_record.generation<>p_expected_generation
    or attempt_record.claim_token<>p_claim_token
    or attempt_record.permit_id<>p_permit_id
    or attempt_record.provider_connection_id<>connection_record.id
    or detail_record.work_generation<>p_expected_generation
    or job_record.id is null or job_record.correlation_id<>p_correlation_id
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  recovered_without_settlement:=attempt_record.state in (
    'unknown','failed_before_dispatch'
  );
  if attempt_record.state not in (
      'reserved','calling','unknown','failed_before_dispatch'
    )
    or (
      attempt_record.state='failed_before_dispatch'
      and p_result->'dispatched'<>'false'::jsonb
    )
  then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_settled'
    );
  end if;
  if p_result->>'outcome'='accepted' then
    if attempt_record.state not in ('calling','unknown') then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    terminal_state:='succeeded';
  elsif p_result->'dispatched'='false'::jsonb then
    -- The committed calling fence precedes adapter invocation. A trusted
    -- adapter can still prove that validation/deadline/configuration stopped
    -- before fetch; only a missing settlement after calling is ambiguous.
    terminal_state:='failed_before_dispatch';
  elsif p_result->>'outcome'='ambiguous' then
    if attempt_record.state not in ('calling','unknown') then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    terminal_state:='unknown';
  else
    if attempt_record.state not in ('calling','unknown') then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    terminal_state:='refused';
  end if;
  metadata:=p_result->'metadata';
  credits_value:=case when metadata->'creditsUsedMilli'<>'null'::jsonb
    then (metadata->>'creditsUsedMilli')::bigint end;
  provider_request_value:=case when metadata->'privateRequestId'<>'null'::jsonb
    then metadata->>'privateRequestId' end;
  retry_ms:=case when metadata->'retryAfterMs'<>'null'::jsonb
    then (metadata->>'retryAfterMs')::bigint end;
  rate_remaining_value:=case when metadata->'rateRemaining'<>'null'::jsonb
    then (metadata->>'rateRemaining')::bigint end;
  error_value:=case when p_result ? 'errorCode'
    then p_result->>'errorCode' end;
  usage_state:=case when terminal_state='failed_before_dispatch'
      then 'not_dispatched'
    when terminal_state='unknown' or credits_value is null then 'unknown'
    else 'known' end;
  work_is_current:=run_record.status='running'
    and job_record.claim_token=p_claim_token
    and not exists (
      select 1 from app.sourcing_provider_attempts newer_attempt
      where newer_attempt.work_kind='sourcing_run'
        and newer_attempt.work_id=p_sourcing_run_id
        and newer_attempt.generation=p_expected_generation
        and newer_attempt.endpoint='search'
        and newer_attempt.attempt_number>attempt_record.attempt_number
    );
  business_is_active:=company_record.status='active'
    and company_record.archived_at is null
    and role_record.status='active' and role_record.archived_at is null
    and requester_member.status='active'
    and connection_record.status<>'revoked'
    and not (connection_record.config_json ? 'contactEnrichmentBillingV1')
    and not (connection_record.config_json ? 'sourcingSearchBillingV1')
    and connection_record.last_error_code is distinct from 'provider_discovery_billed';
  receipt_is_selected:=work_is_current and business_is_active
    and not exists (
      select 1 from app.sourcing_search_receipts existing_receipt
      where existing_receipt.sourcing_run_id=p_sourcing_run_id
        and existing_receipt.generation=p_expected_generation
        and existing_receipt.selected_for_ingestion
    );

  if terminal_state='succeeded' then
    value_record:=p_result->'value';
    accepted_count:=pg_catalog.jsonb_array_length(value_record->'profiles');
    quarantine_count:=pg_catalog.jsonb_array_length(value_record->'quarantines');
    if (value_record->>'returnedCount')::integer
      >attempt_record.request_cardinality
    then return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    ); end if;
    insert into app.sourcing_search_receipts(
      id,sourcing_run_id,job_run_id,provider_attempt_id,
      provider_connection_id,generation,schema_version,api_version,
      request_hash,response_checksum,response_bytes,returned_count,
      provider_total_count,provider_cursor_json,normalized_response_json,
      selected_for_ingestion,ingestion_state,next_ordinal,ingested_count,
      quarantined_count,observed_at,completed_at
    ) values (
      receipt_id_value,p_sourcing_run_id,p_job_run_id,p_attempt_id,
      connection_record.id,p_expected_generation,1,'2025-11-01',
      attempt_record.request_hash,value_record->>'responseChecksum',
      (value_record->>'responseBytes')::integer,
      (value_record->>'returnedCount')::integer,
      case when value_record->'totalCount'<>'null'::jsonb
        then (value_record->>'totalCount')::bigint end,
      case when value_record->'nextCursor'<>'null'::jsonb
        then value_record->'nextCursor' end,
      value_record,receipt_is_selected,
      case when not receipt_is_selected then 'superseded'
        when accepted_count=0 then 'completed' else 'pending' end,
      case when receipt_is_selected then quarantine_count else 0 end,
      0,case when receipt_is_selected then quarantine_count else 0 end,
      private.crust_discovery_timestamp(value_record->'observedAt'),
      case when not receipt_is_selected or accepted_count=0
        then now_value end
    );
    if receipt_is_selected then
    for profile_record in
      select value from pg_catalog.jsonb_array_elements(value_record->'profiles')
      order by (value->>'inputOrdinal')::integer
    loop
      insert into app.sourcing_search_receipt_rows(
        receipt_id,sourcing_run_id,job_run_id,generation,ordinal,
        provider_ordinal,profile_json,profile_checksum,provider_person_id,
        professional_network_url
      ) values (
        receipt_id_value,p_sourcing_run_id,p_job_run_id,p_expected_generation,
        (
          select pg_catalog.count(*)::integer
          from app.sourcing_search_receipt_rows row_record
          where row_record.receipt_id=receipt_id_value
        ),
        (profile_record->>'inputOrdinal')::integer,
        profile_record->'record',profile_record#>>'{record,contentChecksum}',
        case when profile_record#>'{identity,providerPersonId}'<>'null'::jsonb
          then profile_record#>>'{identity,providerPersonId}' end,
        case when profile_record#>'{identity,professionalNetworkProfileUrl}'
          <>'null'::jsonb
          then profile_record#>>'{identity,professionalNetworkProfileUrl}' end
      );
    end loop;
    for quarantine_record in
      select value from pg_catalog.jsonb_array_elements(
        value_record->'quarantines'
      )
    loop
      insert into app.sourcing_search_quarantines(
        receipt_id,sourcing_run_id,generation,provider_ordinal,reason,
        shape_evidence_json
      ) values (
        receipt_id_value,p_sourcing_run_id,p_expected_generation,
        (quarantine_record->>'inputOrdinal')::integer,
        quarantine_record->>'reason',quarantine_record->'evidence'
      );
    end loop;
    end if;
  end if;

  insert into app.sourcing_search_settlements(
    provider_attempt_id,endpoint,sourcing_run_id,generation,claim_token,
    permit_id,outcome,dispatched,usage_outcome,credits_used_milli,
    provider_request_id,retry_after_ms,rate_remaining,error_code,correlation_id
  ) values (
    p_attempt_id,'search',p_sourcing_run_id,p_expected_generation,
    p_claim_token,p_permit_id,terminal_state,
    p_result->'dispatched'='true'::jsonb,usage_state,credits_value,
    provider_request_value,retry_ms,rate_remaining_value,error_value,
    p_correlation_id
  );
  if not recovered_without_settlement then
    update app.sourcing_provider_attempts attempt_row
    set state=terminal_state,completed_at=now_value,
      possible_dispatch_at=case when terminal_state='failed_before_dispatch'
        then null else attempt_row.possible_dispatch_at end,
      provider_request_id=provider_request_value,
      credits_used_milli=credits_value,usage_outcome=usage_state,
      error_code=error_value,updated_at=now_value
    where attempt_row.id=p_attempt_id;
  end if;
  if recovered_without_settlement
    and attempt_record.state='failed_before_dispatch'
  then
    null;
  elsif terminal_state='succeeded' then
    perform private.complete_provider_effect(
      'provider_effect:crust','v1|search|'||p_attempt_id::text,
      provider_request_value,'sourcing_search_receipt'
    );
  elsif terminal_state='unknown' then
    perform private.mark_provider_effect_ambiguous(
      'provider_effect:crust','v1|search|'||p_attempt_id::text,error_value
    );
  else
    perform private.fail_provider_effect(
      'provider_effect:crust','v1|search|'||p_attempt_id::text,error_value
    );
  end if;
  update app.sourcing_endpoint_call_gates
  set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=now_value,
    cooldown_until=case when retry_ms is null then cooldown_until
      else greatest(cooldown_until,
        now_value+retry_ms*interval '1 millisecond') end
  where endpoint='search' and permit_id=p_permit_id
    and attempt_id=p_attempt_id and work_id=p_sourcing_run_id
    and generation=p_expected_generation and claim_token=p_claim_token;
  if retry_ms is not null then
    update app.crust_token_rate_gate
    set cooldown_until=greatest(
      cooldown_until,now_value+retry_ms*interval '1 millisecond'
    ) where singleton;
  end if;
  if credits_value>attempt_record.max_credits_milli then
    update app.provider_connections connection_row
    set config_json=(connection_row.config_json-'sourcingSearchBillingV1')
      ||pg_catalog.jsonb_build_object(
        'sourcingSearchBillingV1',pg_catalog.jsonb_build_object(
          'schemaVersion',1,'attemptId',p_attempt_id,
          'maximumCreditsMilli',attempt_record.max_credits_milli,
          'creditsUsedMilli',credits_value,'observedAt',now_value
        )
      ),updated_at=now_value
    where connection_row.id=connection_record.id;
  end if;
  if work_is_current and terminal_state='succeeded'
    and receipt_is_selected and accepted_count=0
  then
    update app.job_runs job_row set status='succeeded',claim_token=null,
      lease_expires_at=null,heartbeat_at=now_value,completed_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'schemaVersion',1,'returnedCount',quarantine_count,
        'ingestedCount',0,'quarantinedCount',quarantine_count
      ),error_code=null
    where job_row.id=p_job_run_id;
    update app.sourcing_runs run_row set status='evaluating',
      returned_count=quarantine_count where run_row.id=p_sourcing_run_id;
  elsif work_is_current and terminal_state='succeeded'
    and receipt_is_selected
  then
    update app.job_runs job_row set heartbeat_at=now_value
    where job_row.id=p_job_run_id;
    update app.sourcing_runs run_row
    set returned_count=accepted_count+quarantine_count
    where run_row.id=p_sourcing_run_id;
  elsif work_is_current and terminal_state<>'succeeded' then
    update app.job_runs job_row set status='pending',claim_token=null,
      lease_expires_at=null,heartbeat_at=now_value,error_code=error_value
    where job_row.id=p_job_run_id;
    update app.sourcing_runs run_row set failure_code=error_value
    where run_row.id=p_sourcing_run_id;
  elsif work_is_current and terminal_state='succeeded'
    and not business_is_active
  then
    update app.job_runs job_row set status='failed',claim_token=null,
      lease_expires_at=null,heartbeat_at=now_value,completed_at=now_value,
      error_code='lifecycle_stopped'
    where job_row.id=p_job_run_id;
    update app.sourcing_runs run_row set status='failed',
      completed_at=now_value,failure_code='lifecycle_stopped'
    where run_row.id=p_sourcing_run_id;
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'outcome',case terminal_state
      when 'succeeded' then 'receipt_stored'
      when 'failed_before_dispatch' then 'failed_before_dispatch'
      when 'refused' then 'refused' else 'unknown' end,
    'acceptedCount',accepted_count,'quarantinedCount',quarantine_count
  );
exception when data_exception or numeric_value_out_of_range then
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
end
$function$;

create function private.load_sourcing_search_receipt(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  receipt_record app.sourcing_search_receipts%rowtype;
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id;
  if detail_record.job_run_id is null then
    if exists(select 1 from app.sourcing_runs where id=p_sourcing_run_id) then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select job_row.* into job_record from app.job_runs job_row
  where job_row.id=detail_record.job_run_id;
  if detail_record.work_generation<>p_expected_generation
    or job_record.correlation_id<>p_correlation_id
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select receipt_row.* into receipt_record
  from app.sourcing_search_receipts receipt_row
  where receipt_row.sourcing_run_id=p_sourcing_run_id
    and receipt_row.generation=p_expected_generation
    and receipt_row.selected_for_ingestion;
  if receipt_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','pending');
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'outcome',case when receipt_record.ingestion_state='completed'
      then 'completed' else 'ready' end,
    'nextOrdinal',receipt_record.next_ordinal,
    'returnedCount',receipt_record.returned_count,
    'ingestedCount',receipt_record.ingested_count,
    'quarantinedCount',receipt_record.quarantined_count
  );
end
$function$;

create function private.ingest_sourcing_search_receipt_chunk(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_maximum_rows integer,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  receipt_record app.sourcing_search_receipts%rowtype;
  row_record app.sourcing_search_receipt_rows%rowtype;
  job_record app.job_runs%rowtype;
  connection_record app.provider_connections%rowtype;
  provider_identifier app.person_identifiers%rowtype;
  network_identifier app.person_identifiers%rowtype;
  person_record app.people%rowtype;
  snapshot_record app.person_profile_snapshots%rowtype;
  snapshot_json jsonb;
  person_id_value uuid;
  snapshot_id_value uuid;
  external_profile_id_value text;
  full_name_value text;
  first_name_value text;
  last_name_value text;
  headline_value text;
  photo_url_value text;
  current_company_value text;
  current_title_value text;
  now_value timestamptz:=pg_catalog.clock_timestamp();
  advanced integer:=0;
  ingested_delta integer:=0;
  quarantined_delta integer:=0;
  finished boolean;
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_correlation_id is null or p_maximum_rows not between 1 and 50
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id;
  if detail_record.job_run_id is null then
    if exists(select 1 from app.sourcing_runs where id=p_sourcing_run_id) then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  perform 1 from app.companies where id=detail_record.company_id for update;
  perform 1 from app.roles where id=detail_record.role_id for update;
  perform 1 from app.company_brains where id=detail_record.company_brain_id for update;
  perform 1 from app.role_brains where id=detail_record.role_brain_id for update;
  perform 1 from app.strategies where id=detail_record.strategy_id for update;
  perform 1 from app.feedback_events
    where role_id=detail_record.role_id order by id for update;
  perform 1 from app.sourcing_runs where id=p_sourcing_run_id for update;
  select * into job_record from app.job_runs
  where id=detail_record.job_run_id for update;
  select * into connection_record from app.provider_connections
  where provider='crust' and scope_type='global' and scope_key='global'
  for update;
  select receipt_row.* into receipt_record
  from app.sourcing_search_receipts receipt_row
  where receipt_row.sourcing_run_id=p_sourcing_run_id
    and receipt_row.generation=p_expected_generation
    and receipt_row.selected_for_ingestion for update;
  if receipt_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  if detail_record.work_generation<>p_expected_generation
    or job_record.correlation_id<>p_correlation_id
    or receipt_record.job_run_id<>job_record.id
    or receipt_record.provider_connection_id<>connection_record.id
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if receipt_record.ingestion_state='completed' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','completed',
      'nextOrdinal',receipt_record.next_ordinal,
      'returnedCount',receipt_record.returned_count,
      'ingestedCount',receipt_record.ingested_count,
      'quarantinedCount',receipt_record.quarantined_count
    );
  end if;
  update app.sourcing_search_receipts receipt_row set ingestion_state='processing'
  where receipt_row.id=receipt_record.id and receipt_row.ingestion_state='pending';

  for row_record in
    select candidate.* from app.sourcing_search_receipt_rows candidate
    where candidate.receipt_id=receipt_record.id and candidate.state='pending'
    order by candidate.ordinal limit p_maximum_rows for update
  loop
    advanced:=advanced+1;
    snapshot_json:=row_record.profile_json->'snapshot';
    full_name_value:=row_record.profile_json#>>'{snapshot,fullName,value}';
    first_name_value:=row_record.profile_json#>>'{snapshot,firstName,value}';
    last_name_value:=row_record.profile_json#>>'{snapshot,lastName,value}';
    headline_value:=row_record.profile_json#>>'{snapshot,headline,value}';
    photo_url_value:=row_record.profile_json#>>'{snapshot,photoUrl,value}';
    current_company_value:=row_record.profile_json
      #>>'{snapshot,currentEmployment,0,companyName,value}';
    current_title_value:=row_record.profile_json
      #>>'{snapshot,currentEmployment,0,title,value}';
    if not private.sourcing_search_profile_record_valid(row_record.profile_json)
      or row_record.profile_checksum<>row_record.profile_json->>'contentChecksum'
      or full_name_value is null or pg_catalog.btrim(full_name_value)=''
    then
      update app.sourcing_search_receipt_rows candidate
      set state='quarantined',quarantine_reason='invalid_profile_shape',
        shape_evidence_json=pg_catalog.jsonb_build_object(
          'schemaVersion',1,'reason','invalid_profile_shape'
        ),processed_at=now_value
      where candidate.id=row_record.id;
      quarantined_delta:=quarantined_delta+1;
      continue;
    end if;
    select identifier.* into provider_identifier
    from app.person_identifiers identifier
    where identifier.kind='provider_person_id'
      and identifier.provider_connection_id=connection_record.id
      and identifier.normalized_value=row_record.provider_person_id
    for update;
    select identifier.* into network_identifier
    from app.person_identifiers identifier
    where identifier.kind='linkedin_url'
      and identifier.provider_connection_id is null
      and identifier.normalized_value=row_record.professional_network_url
    for update;
    if provider_identifier.id is not null and network_identifier.id is not null
      and provider_identifier.person_id<>network_identifier.person_id
    then
      update app.sourcing_search_receipt_rows candidate
      set state='quarantined',quarantine_reason='identity_conflict',
        shape_evidence_json=pg_catalog.jsonb_build_object(
          'schemaVersion',1,'reason','identity_conflict'
        ),processed_at=now_value
      where candidate.id=row_record.id;
      quarantined_delta:=quarantined_delta+1;
      continue;
    end if;
    person_id_value:=coalesce(
      provider_identifier.person_id,network_identifier.person_id
    );
    if person_id_value is not null and exists (
      select 1 from app.sourcing_search_profile_references reference_row
      where reference_row.sourcing_run_id=p_sourcing_run_id
        and reference_row.person_id=person_id_value
    ) then
      update app.sourcing_search_receipt_rows candidate
      set state='quarantined',quarantine_reason='duplicate_person',
        shape_evidence_json=pg_catalog.jsonb_build_object(
          'schemaVersion',1,'reason','duplicate_person'
        ),processed_at=now_value
      where candidate.id=row_record.id;
      quarantined_delta:=quarantined_delta+1;
      continue;
    end if;
    if person_id_value is null then
      person_id_value:=pg_catalog.gen_random_uuid();
      insert into app.people(
        id,first_name,last_name,full_name,current_headline,
        current_company_name,current_title,photo_url
      ) values (
        person_id_value,first_name_value,last_name_value,full_name_value,
        headline_value,current_company_value,current_title_value,photo_url_value
      );
    else
      select * into person_record from app.people
      where id=person_id_value for update;
    end if;
    if row_record.provider_person_id is not null
      and provider_identifier.id is null
    then
      insert into app.person_identifiers(
        person_id,kind,provider_connection_id,raw_value,normalized_value,
        is_primary,first_seen_at,last_seen_at
      ) values (
        person_id_value,'provider_person_id',connection_record.id,
        row_record.provider_person_id,row_record.provider_person_id,true,
        receipt_record.observed_at,receipt_record.observed_at
      );
    end if;
    if row_record.professional_network_url is not null
      and network_identifier.id is null
    then
      insert into app.person_identifiers(
        person_id,kind,provider_connection_id,raw_value,normalized_value,
        is_primary,first_seen_at,last_seen_at
      ) values (
        person_id_value,'linkedin_url',null,
        row_record.professional_network_url,
        row_record.professional_network_url,true,
        receipt_record.observed_at,receipt_record.observed_at
      );
    end if;
    external_profile_id_value:=coalesce(
      row_record.provider_person_id,
      'linkedin:'||private.strategy_sha256(
        coalesce(row_record.professional_network_url,'')
      )
    );
    insert into app.person_profile_snapshots(
      person_id,provider_connection_id,external_profile_id,
      profile_schema_version,first_name,last_name,full_name,
      current_headline,current_company_name,current_title,country_code,
      photo_url,evidence_scope,profile_json,content_checksum,observed_at
    ) values (
      person_id_value,connection_record.id,external_profile_id_value,1,
      first_name_value,last_name_value,full_name_value,headline_value,
      current_company_value,current_title_value,null,photo_url_value,'search',snapshot_json,
      row_record.profile_checksum,receipt_record.observed_at
    ) on conflict(
      provider_connection_id,external_profile_id,content_checksum
    ) do nothing;
    select snapshot.* into snapshot_record
    from app.person_profile_snapshots snapshot
    where snapshot.provider_connection_id=connection_record.id
      and snapshot.external_profile_id=external_profile_id_value
      and snapshot.content_checksum=row_record.profile_checksum;
    if snapshot_record.person_id<>person_id_value then
      raise exception using errcode='23514',
        message='Sourcing Search snapshot identity conflict.';
    end if;
    snapshot_id_value:=snapshot_record.id;
    update app.people person_row
    set first_name=coalesce(first_name_value,person_row.first_name),
      last_name=coalesce(last_name_value,person_row.last_name),
      full_name=full_name_value,
      current_headline=coalesce(headline_value,person_row.current_headline),
      current_company_name=coalesce(
        current_company_value,person_row.current_company_name
      ),
      current_title=coalesce(current_title_value,person_row.current_title),
      photo_url=coalesce(photo_url_value,person_row.photo_url),
      current_profile_snapshot_id=snapshot_id_value,updated_at=now_value
    where person_row.id=person_id_value
      and (
        person_row.current_profile_snapshot_id is null
        or exists (
          select 1 from app.person_profile_snapshots current_snapshot
          where current_snapshot.id=person_row.current_profile_snapshot_id
            and current_snapshot.observed_at<receipt_record.observed_at
        )
      );
    insert into app.sourcing_search_profile_references(
      sourcing_run_id,receipt_id,receipt_row_id,provider_rank,
      person_id,profile_snapshot_id
    ) values (
      p_sourcing_run_id,receipt_record.id,row_record.id,
      row_record.provider_ordinal+1,person_id_value,snapshot_id_value
    );
    update app.sourcing_search_receipt_rows candidate
    set state='ingested',person_id=person_id_value,
      profile_snapshot_id=snapshot_id_value,processed_at=now_value
    where candidate.id=row_record.id;
    ingested_delta:=ingested_delta+1;
  end loop;

  finished:=not exists (
    select 1 from app.sourcing_search_receipt_rows candidate
    where candidate.receipt_id=receipt_record.id and candidate.state='pending'
  );
  update app.sourcing_search_receipts receipt_row
  set ingestion_state=case when finished then 'completed' else 'processing' end,
    ingested_count=receipt_row.ingested_count+ingested_delta,
    quarantined_count=receipt_row.quarantined_count+quarantined_delta,
    next_ordinal=receipt_row.next_ordinal+advanced,
    completed_at=case when finished then now_value end
  where receipt_row.id=receipt_record.id returning * into receipt_record;
  if finished then
    update app.job_runs job_row set status='succeeded',claim_token=null,
      lease_expires_at=null,heartbeat_at=now_value,completed_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'schemaVersion',1,'returnedCount',receipt_record.returned_count,
        'ingestedCount',receipt_record.ingested_count,
        'quarantinedCount',receipt_record.quarantined_count
      ),error_code=null
    where job_row.id=job_record.id;
    update app.sourcing_runs run_row set status='evaluating',
      returned_count=receipt_record.returned_count
    where run_row.id=p_sourcing_run_id;
  else
    update app.job_runs job_row set heartbeat_at=now_value
    where job_row.id=job_record.id;
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome',case when finished then 'completed'
      else 'advanced' end,
    'nextOrdinal',receipt_record.next_ordinal,
    'returnedCount',receipt_record.returned_count,
    'ingestedCount',receipt_record.ingested_count,
    'quarantinedCount',receipt_record.quarantined_count
  );
exception when data_exception or numeric_value_out_of_range then
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
end
$function$;

alter table app.sourcing_search_receipts enable row level security;
alter table app.sourcing_search_receipt_rows enable row level security;
alter table app.sourcing_search_quarantines enable row level security;
alter table app.sourcing_search_profile_references enable row level security;
alter table app.sourcing_search_replacement_authorizations enable row level security;
alter table app.sourcing_search_settlements enable row level security;

revoke all privileges on table
  app.sourcing_search_receipts,
  app.sourcing_search_receipt_rows,
  app.sourcing_search_quarantines,
  app.sourcing_search_profile_references,
  app.sourcing_search_replacement_authorizations,
  app.sourcing_search_settlements
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant select on table
  app.sourcing_search_receipts,
  app.sourcing_search_receipt_rows,
  app.sourcing_search_quarantines,
  app.sourcing_search_profile_references,
  app.sourcing_search_replacement_authorizations,
  app.sourcing_search_settlements
to provena_backup;

create policy sourcing_search_receipts_backup_select
  on app.sourcing_search_receipts for select to provena_backup using(true);
create policy sourcing_search_receipt_rows_backup_select
  on app.sourcing_search_receipt_rows for select to provena_backup using(true);
create policy sourcing_search_quarantines_backup_select
  on app.sourcing_search_quarantines for select to provena_backup using(true);
create policy sourcing_search_profile_references_backup_select
  on app.sourcing_search_profile_references for select to provena_backup using(true);
create policy sourcing_search_replacement_authorizations_backup_select
  on app.sourcing_search_replacement_authorizations
  for select to provena_backup using(true);
create policy sourcing_search_settlements_backup_select
  on app.sourcing_search_settlements for select to provena_backup using(true);

comment on table app.sourcing_search_receipts is
  'Restricted normalized Crust Search receipt and bounded ingestion progress. Provider cursors are retained privately and never followed automatically.';
comment on table app.sourcing_search_receipt_rows is
  'Restricted normalized profile rows awaiting deterministic chunks of at most fifty.';
comment on table app.sourcing_search_quarantines is
  'Closed reason and bounded shape evidence for provider rows rejected before persistence; raw rejected rows are never stored.';
comment on table app.sourcing_search_profile_references is
  'Immutable Run-to-normalized-snapshot evidence. A5-07 owns safety and candidate eligibility decisions.';
comment on table app.sourcing_search_replacement_authorizations is
  'One explicit active-Member authorization for one ambiguous or consumed Search replacement.';
comment on table app.sourcing_search_settlements is
  'Immutable exact fence, dispatch, usage, rate and billing settlement evidence for one Search attempt.';

revoke all privileges on function
  private.sourcing_search_contains_contact_data(jsonb),
  private.sourcing_search_profile_record_valid(jsonb),
  private.sourcing_search_failure_code_valid(text),
  private.sourcing_search_settlement_valid(jsonb),
  private.protect_sourcing_search_history()
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
revoke all privileges on function
  private.register_sourcing_run_workflow(uuid,uuid,uuid,uuid,text,uuid),
  private.reserve_sourcing_search_attempt(uuid,bigint,uuid),
  private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,uuid,uuid,uuid),
  private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb),
  private.load_sourcing_search_receipt(uuid,bigint,uuid),
  private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,uuid),
  private.authorize_sourcing_search_replacement(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

grant execute on function
  private.register_sourcing_run_workflow(uuid,uuid,uuid,uuid,text,uuid),
  private.reserve_sourcing_search_attempt(uuid,bigint,uuid),
  private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,uuid,uuid,uuid),
  private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb),
  private.load_sourcing_search_receipt(uuid,bigint,uuid),
  private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,uuid)
to provena_worker;
grant execute on function
  private.authorize_sourcing_search_replacement(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid)
to provena_web;

reset search_path;
reset role;
commit;
