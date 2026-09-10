-- A5-05: activate a prepared Role and persist one exact, reviewed Crust
-- sourcing request. This migration records intent only; it never admits or
-- performs a provider call.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260908180000', '20260908022000', null);

-- A5-04 replaced the historical mapping literal after adding its schema
-- dispatch, which also rewrote the V1 CASE discriminator. Repair only that
-- generated fragment so V1 and V2 claimed jobs select their exact validators.
do $repair_strategy_generation_schema_dispatch$
declare
  function_definition text;
  original_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$when private.strategy_prompt_mapping_contract_id(
      detail_record.prompt_version_id
    ) then 1$old$,
    $new$when 'crust-person-search-2025-11-01.strategy-filters-v1' then 1$new$
  );
  if function_definition = original_definition then
    raise exception using errcode='23514',
      message='A5-05 could not repair Strategy generation schema dispatch.';
  end if;
  execute function_definition;
end
$repair_strategy_generation_schema_dispatch$;

alter table app.job_runs
  drop constraint job_runs_trigger_kind_check,
  add constraint job_runs_trigger_kind_check check (
    trigger_kind is null or trigger_kind in (
      'initial', 'manual_initial_retry', 'legacy_start',
      'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch',
      'strategy_initial', 'strategy_regeneration',
      'strategy_manual_retry', 'strategy_agent_message',
      'strategy_agent_manual_retry', 'sourcing_run_initial'
    )
  ),
  add constraint job_runs_sourcing_run_shape_check check (
    job_type <> 'execute-sourcing-run-v1'
    or (
      workload_lane = 'bulk'
      and subject_type = 'sourcing_run'
      and attempt_number = 1
      and execution_attempt_count = 0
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

alter table app.strategy_approvals
  add constraint strategy_approvals_a5_identity_key unique (
    id, strategy_version_id, strategy_id, role_id, company_id,
    strategy_content_checksum
  );

create table app.sourcing_run_jobs (
  job_run_id uuid not null,
  sourcing_run_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  strategy_id uuid not null,
  strategy_version_id uuid not null,
  strategy_approval_id uuid not null,
  strategy_content_checksum text not null,
  strategy_grounding_checksum text not null,
  strategy_root_lock_version bigint not null,
  role_brain_id uuid not null,
  role_brain_version_id uuid not null,
  role_brain_content_checksum text not null,
  role_brain_lock_version bigint not null,
  company_brain_id uuid not null,
  company_brain_version_id uuid not null,
  company_brain_content_checksum text not null,
  company_brain_lock_version bigint not null,
  requester_member_id uuid not null,
  initial_outbox_event_id uuid not null,
  request_schema_version integer not null,
  sourcing_contract_version integer not null,
  run_policy_version integer not null,
  scoring_policy_version integer not null,
  thresholds_version integer not null,
  search_cost_policy_version integer not null,
  as_of_date_utc date not null,
  api_version text not null,
  compiler_id text not null,
  filters_schema_version integer not null,
  criteria_schema_version integer not null,
  mapping_contract_id text not null,
  filter_hash text not null,
  request_hash text not null,
  projection_hash text not null,
  exclusion_hash text not null,
  exclusion_count integer not null,
  provider_exclusion_maximum integer not null,
  serialized_request_bytes integer not null,
  capability_context_schema_version integer not null,
  capability_context_json jsonb not null,
  capability_context_checksum text not null,
  search_admission_proof_json jsonb not null,
  search_admission_proof_checksum text not null,
  indexed_value_checks_json jsonb not null,
  indexed_value_checks_checksum text not null,
  scoring_cost_policy_id text not null,
  scoring_maximum_milli_credits bigint not null,
  initial_search_credit_ceiling_milli bigint not null,
  authorized_search_credit_ceiling_milli bigint not null,
  automatic_replacement_requests integer not null,
  member_replacement_requests_maximum integer not null,
  work_generation bigint not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_jobs_pkey primary key (job_run_id),
  constraint sourcing_run_jobs_run_key unique (sourcing_run_id),
  constraint sourcing_run_jobs_run_scope_key unique (
    sourcing_run_id, role_id, strategy_version_id
  ),
  constraint sourcing_run_jobs_hashes_check check (
    strategy_content_checksum ~ '^[0-9a-f]{64}$'
    and strategy_grounding_checksum ~ '^[0-9a-f]{64}$'
    and role_brain_content_checksum ~ '^[0-9a-f]{64}$'
    and company_brain_content_checksum ~ '^[0-9a-f]{64}$'
    and filter_hash ~ '^[0-9a-f]{64}$'
    and request_hash ~ '^[0-9a-f]{64}$'
    and projection_hash ~ '^[0-9a-f]{64}$'
    and exclusion_hash ~ '^[0-9a-f]{64}$'
    and capability_context_checksum ~ '^[0-9a-f]{64}$'
    and search_admission_proof_checksum ~ '^[0-9a-f]{64}$'
    and indexed_value_checks_checksum ~ '^[0-9a-f]{64}$'
  ),
  constraint sourcing_run_jobs_locks_check check (
    strategy_root_lock_version >= 0
    and role_brain_lock_version >= 0
    and company_brain_lock_version >= 0
  ),
  constraint sourcing_run_jobs_contract_check check (
    request_schema_version = 1
    and sourcing_contract_version = 1
    and run_policy_version = 1
    and scoring_policy_version = 1
    and thresholds_version = 1
    and search_cost_policy_version = 1
    and api_version = '2025-11-01'
    and compiler_id = 'strategy-crustdata-compiler-v2'
    and filters_schema_version = 2
    and criteria_schema_version = 1
    and mapping_contract_id =
      'crust-person-search-2025-11-01.strategy-filters-v2'
  ),
  constraint sourcing_run_jobs_bounds_check check (
    exclusion_count between 0 and 5000
    and provider_exclusion_maximum between exclusion_count and 5000
    and serialized_request_bytes between 1 and 262144
    and initial_search_credit_ceiling_milli > 0
    and authorized_search_credit_ceiling_milli
      = initial_search_credit_ceiling_milli
    and automatic_replacement_requests = 0
    and member_replacement_requests_maximum = 1
    and work_generation = 1
  ),
  constraint sourcing_run_jobs_capability_check check (
    capability_context_schema_version = 1
    and pg_catalog.jsonb_typeof(capability_context_json) = 'object'
    and pg_catalog.jsonb_typeof(search_admission_proof_json) = 'object'
    and pg_catalog.jsonb_typeof(indexed_value_checks_json) = 'array'
    and pg_catalog.btrim(scoring_cost_policy_id) = scoring_cost_policy_id
    and pg_catalog.length(scoring_cost_policy_id) between 1 and 128
    and scoring_cost_policy_id ~ '^[a-z0-9][a-z0-9._:-]{0,127}$'
    and scoring_maximum_milli_credits >= 0
  ),
  constraint sourcing_run_jobs_job_fkey foreign key (job_run_id)
    references app.job_runs(id) on delete restrict,
  constraint sourcing_run_jobs_run_scope_fkey foreign key (
    sourcing_run_id, role_id, strategy_version_id
  ) references app.sourcing_runs(id, role_id, strategy_version_id)
    on delete restrict,
  constraint sourcing_run_jobs_strategy_scope_fkey foreign key (
    strategy_id, role_id, company_id
  ) references app.strategies(id, role_id, company_id) on delete restrict,
  constraint sourcing_run_jobs_strategy_version_fkey foreign key (
    strategy_version_id, strategy_id, role_id, company_id,
    strategy_content_checksum
  ) references app.strategy_versions(
    id, strategy_id, role_id, company_id, content_checksum
  ) on delete restrict,
  constraint sourcing_run_jobs_strategy_approval_fkey foreign key (
    strategy_approval_id, strategy_version_id, strategy_id, role_id,
    company_id, strategy_content_checksum
  ) references app.strategy_approvals(
    id, strategy_version_id, strategy_id, role_id, company_id,
    strategy_content_checksum
  ) on delete restrict,
  constraint sourcing_run_jobs_role_brain_fkey foreign key (
    role_brain_id, role_id
  ) references app.role_brains(id, role_id) on delete restrict,
  constraint sourcing_run_jobs_role_brain_version_fkey foreign key (
    role_brain_version_id, role_brain_id
  ) references app.role_brain_versions(id, role_brain_id) on delete restrict,
  constraint sourcing_run_jobs_company_brain_fkey foreign key (
    company_brain_id, company_id
  ) references app.company_brains(id, company_id) on delete restrict,
  constraint sourcing_run_jobs_company_brain_version_fkey foreign key (
    company_brain_version_id, company_brain_id
  ) references app.company_brain_versions(id, company_brain_id)
    on delete restrict,
  constraint sourcing_run_jobs_requester_fkey foreign key (requester_member_id)
    references app.members(id) on delete restrict,
  constraint sourcing_run_jobs_outbox_fkey foreign key (initial_outbox_event_id)
    references app.outbox_events(id) on delete restrict
);

create index sourcing_run_jobs_role_created_idx
  on app.sourcing_run_jobs(role_id, created_at desc);
create index sourcing_run_jobs_strategy_idx
  on app.sourcing_run_jobs(strategy_id, strategy_version_id);

create function private.sourcing_strategy_snapshot(
  p_role_id uuid,
  p_require_active boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  approval_record app.strategy_approvals%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
begin
  select role_row.* into role_record from app.roles role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id = role_record.company_id;
  if company_record.id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if company_record.status <> 'active' or company_record.archived_at is not null
    or role_record.archived_at is not null
    or role_record.status = 'archived'
    or (p_require_active and role_record.status <> 'active')
    or (not p_require_active and role_record.status not in ('draft','active')) then
    return pg_catalog.jsonb_build_object('outcome','inactive');
  end if;

  select brain_row.* into role_brain_record from app.role_brains brain_row
  where brain_row.role_id = role_record.id;
  select version_row.* into role_version from app.role_brain_versions version_row
  where version_row.id = role_brain_record.current_version_id
    and version_row.role_brain_id = role_brain_record.id;
  if role_brain_record.id is null or role_version.id is null
    or role_brain_record.latest_approved_version_id
      is distinct from role_brain_record.current_version_id
    or role_version.schema_version <> 1
    or role_version.content_checksum !~ '^[0-9a-f]{64}$' then
    return pg_catalog.jsonb_build_object('outcome','role_brain_not_approved');
  end if;

  select brain_row.* into company_brain_record from app.company_brains brain_row
  where brain_row.company_id = company_record.id;
  select version_row.* into company_version
  from app.company_brain_versions version_row
  where version_row.id = company_brain_record.current_version_id
    and version_row.company_brain_id = company_brain_record.id;
  if company_brain_record.id is null or company_version.id is null
    or not private.strategy_company_brain_version_is_ready(company_version.id)
    or company_version.content_checksum !~ '^[0-9a-f]{64}$' then
    return pg_catalog.jsonb_build_object('outcome','company_brain_unavailable');
  end if;

  select strategy_row.* into strategy_record from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id;
  select version_row.* into version_record from app.strategy_versions version_row
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;
  if strategy_record.id is null or version_record.id is null then
    return pg_catalog.jsonb_build_object('outcome','strategy_missing');
  end if;
  if version_record.schema_version <> 2
    or version_record.filters_schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'
    or not private.strategy_v2_snapshot_is_supported(version_record.id) then
    return pg_catalog.jsonb_build_object('outcome','strategy_requires_compatibility_review');
  end if;
  if version_record.role_brain_id is distinct from role_brain_record.id
    or version_record.role_brain_version_id is distinct from role_version.id
    or version_record.company_brain_id is distinct from company_brain_record.id
    or version_record.company_brain_version_id is distinct from company_version.id then
    return pg_catalog.jsonb_build_object('outcome','strategy_upstream_stale');
  end if;
  select approval_row.* into approval_record from app.strategy_approvals approval_row
  where approval_row.strategy_version_id = version_record.id
    and approval_row.strategy_id = strategy_record.id
    and approval_row.role_id = role_record.id
    and approval_row.company_id = company_record.id
    and approval_row.approval_schema_version = 2;
  if strategy_record.latest_approved_version_id is distinct from version_record.id
    or approval_record.id is null
    or approval_record.strategy_content_checksum
      is distinct from version_record.content_checksum then
    return pg_catalog.jsonb_build_object('outcome','strategy_unapproved');
  end if;

  return pg_catalog.jsonb_build_object(
    'outcome','ready',
    'roleId',role_record.id,
    'roleStatus',role_record.status,
    'roleLockVersion',role_record.lock_version,
    'companyId',company_record.id,
    'strategyId',strategy_record.id,
    'strategyVersionId',version_record.id,
    'strategyRootLockVersion',strategy_record.lock_version,
    'strategyContentChecksum',version_record.content_checksum,
    'strategyGroundingChecksum',version_record.grounding_checksum,
    'filtersSchemaVersion',version_record.filters_schema_version,
    'criteriaSchemaVersion',version_record.criteria_schema_version,
    'mappingContractId',version_record.mapping_contract_id,
    'strategyApprovalId',approval_record.id,
    'roleBrainId',role_brain_record.id,
    'roleBrainVersionId',role_version.id,
    'roleBrainContentChecksum',role_version.content_checksum,
    'roleBrainLockVersion',role_brain_record.lock_version,
    'companyBrainId',company_brain_record.id,
    'companyBrainVersionId',company_version.id,
    'companyBrainContentChecksum',company_version.content_checksum,
    'companyBrainLockVersion',company_brain_record.lock_version,
    'content',pg_catalog.jsonb_build_object(
      'filters',version_record.filters_json,
      'criteria',private.strategy_criteria_json_from_rows(version_record.id)
    )
  );
end
$function$;

create function private.sourcing_exclusion_urls(
  p_role_id uuid,
  p_company_id uuid,
  p_checked_at timestamptz
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with excluded_people as (
    select candidacy.person_id
    from app.candidacies candidacy
    where candidacy.role_id = p_role_id
    union
    select message.person_id
    from app.messages message
    where message.company_id = p_company_id
      and message.role_id is distinct from p_role_id
      and message.person_id is not null
      and message.direction = 'outbound'
      and message.channel in ('email','linkedin')
      and message.sent_at > p_checked_at - interval '90 days'
      and message.sent_at <= p_checked_at
  ), normalized_urls as (
    select 'https://www.' || private.normalize_linkedin_url(identifier.raw_value)
      as profile_url
    from excluded_people person
    join app.person_identifiers identifier on identifier.person_id = person.person_id
    where identifier.kind = 'linkedin_url'
      and private.normalize_linkedin_url(identifier.raw_value) is not null
    union
    select 'https://www.' || identifier.normalized_value
    from app.company_suppression_identifiers identifier
    join app.company_suppressions suppression
      on suppression.id = identifier.suppression_id
      and suppression.company_id = identifier.company_id
    where identifier.company_id = p_company_id
      and identifier.kind = 'linkedin_url'
      and suppression.is_active
      and private.normalize_linkedin_url(identifier.normalized_value)
        = identifier.normalized_value
  )
  select coalesce(pg_catalog.jsonb_agg(profile_url order by profile_url), '[]'::jsonb)
  from (
    select distinct profile_url from normalized_urls
    order by profile_url
    limit 5001
  ) bounded
$function$;

create function private.sourcing_request_v1_is_valid(p_request jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.jsonb_typeof(p_request) = 'object'
    and private.strategy_json_has_exact_keys(
      p_request,
      case when p_request ? 'post_processing'
        then array['fields','filters','limit','post_processing','sorts']::text[]
        else array['fields','filters','limit','sorts']::text[] end
    )
    and p_request -> 'fields' = '[
      "crustdata_person_id",
      "basic_profile.name",
      "basic_profile.headline",
      "basic_profile.current_title",
      "basic_profile.location",
      "professional_network.profile_picture_permalink",
      "social_handles.professional_network_identifier.profile_url",
      "experience.employment_details.current",
      "experience.employment_details.past",
      "education.schools"
    ]'::jsonb
    and pg_catalog.jsonb_typeof(p_request -> 'filters') = 'object'
    and pg_catalog.jsonb_typeof(p_request -> 'limit') = 'number'
    and (p_request ->> 'limit') ~ '^[0-9]+$'
    and (p_request ->> 'limit')::integer between 100 and 500
    and p_request -> 'sorts' =
      '[{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    and (
      not (p_request ? 'post_processing')
      or (
        private.strategy_json_has_exact_keys(
          p_request -> 'post_processing', array['exclude_profiles']::text[]
        )
        and pg_catalog.jsonb_typeof(
          p_request #> '{post_processing,exclude_profiles}'
        ) = 'array'
        and pg_catalog.jsonb_array_length(
          p_request #> '{post_processing,exclude_profiles}'
        ) between 1 and 5000
      )
    )
$function$;

create function private.sourcing_indexed_checks_v1_is_valid(p_checks jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.jsonb_typeof(p_checks) = 'array'
    and not exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_checks) check_row(value)
      where pg_catalog.jsonb_typeof(check_row.value) <> 'object'
        or not private.strategy_json_has_exact_keys(
          check_row.value,
          array['field','filterId','requestedValue','status','suggestions']::text[]
        )
        or check_row.value ->> 'status' <> 'exact'
        or coalesce(pg_catalog.btrim(check_row.value ->> 'field'),'') = ''
        or coalesce(pg_catalog.btrim(check_row.value ->> 'filterId'),'') = ''
        or coalesce(pg_catalog.btrim(check_row.value ->> 'requestedValue'),'') = ''
        or check_row.value -> 'suggestions' <> '[]'::jsonb
    )
$function$;

create function private.sourcing_search_admission_proof_v2_is_valid(
  p_proof jsonb,
  p_context jsonb,
  p_checked_at timestamptz
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.jsonb_typeof(p_proof)='object'
    and private.strategy_json_has_exact_keys(
      p_proof,array[
        'schemaVersion','apiVersion','observedAt','expiresAt','endpointGranted',
        'selectedResponseFields','creditsRemaining','effectiveRateLimitRpm',
        'tokenLimitRpm'
      ]::text[]
    )
    and p_proof ->> 'schemaVersion'='2'
    and p_proof ->> 'apiVersion'='2025-11-01'
    and p_proof -> 'endpointGranted'='true'::jsonb
    and p_proof -> 'selectedResponseFields'=p_context #> '{search,selectedResponseFields}'
    and p_proof -> 'observedAt'=p_context #> '{search,observedAt}'
    and p_proof -> 'expiresAt'=p_context #> '{search,expiresAt}'
    and p_proof -> 'creditsRemaining'=p_context #> '{search,creditsRemaining}'
    and p_proof -> 'effectiveRateLimitRpm'
      =p_context #> '{search,effectiveRateLimitRpm}'
    and p_proof -> 'tokenLimitRpm'=p_context #> '{search,tokenLimitRpm}'
    and private.crust_discovery_timestamp(p_proof -> 'expiresAt')>p_checked_at
$function$;

create function private.sourcing_feedback_readiness(
  p_role_id uuid,
  p_strategy_version_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  prior_run app.sourcing_runs%rowtype;
  review_record app.strategy_feedback_reviews%rowtype;
begin
  select run_row.* into prior_run from app.sourcing_runs run_row
  where run_row.role_id=p_role_id and run_row.source='crust_search'
  order by run_row.run_number desc limit 1;
  if prior_run.id is null then
    return pg_catalog.jsonb_build_object('outcome','first_crust_run');
  end if;
  select review_row.* into review_record
  from app.strategy_feedback_reviews review_row
  where review_row.role_id=p_role_id
    and review_row.after_sourcing_run_id=prior_run.id
    and review_row.status='accepted'
  order by review_row.acted_at desc nulls last,review_row.id desc limit 1;
  if prior_run.status <> 'completed' or review_record.id is null then
    return pg_catalog.jsonb_build_object('outcome','required');
  end if;
  if not (
      review_record.outcome='no_change'
      and review_record.base_strategy_version_id=p_strategy_version_id
    ) and not (
      review_record.outcome='strategy_changed'
      and review_record.result_strategy_version_id=p_strategy_version_id
    ) or exists (
      select 1 from app.feedback_events feedback
      where feedback.role_id=p_role_id
        and feedback.occurred_at>review_record.feedback_cutoff_at
        and (
          feedback.kind in ('cpl_rejection','client_pass')
          or (feedback.kind='strategy_edit'
            and feedback.strategy_edit_schema_version=1)
        )
    ) then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  return pg_catalog.jsonb_build_object(
    'outcome','accepted','strategyFeedbackReviewId',review_record.id
  );
end
$function$;

create function private.load_sourcing_run_preparation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  snapshot jsonb;
  capability_context jsonb;
  exclusions jsonb;
  search_proof jsonb;
  checked_at timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (
    select 1 from app.members member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  snapshot := private.sourcing_strategy_snapshot(p_role_id,false);
  if snapshot ->> 'outcome' <> 'ready' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome',snapshot ->> 'outcome'
    );
  end if;
  capability_context := private.current_strategy_capability_context(checked_at);
  exclusions := private.sourcing_exclusion_urls(
    p_role_id,(snapshot ->> 'companyId')::uuid,checked_at
  );
  if pg_catalog.jsonb_array_length(exclusions) > 5000 then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','exclusion_capacity_reached'
    );
  end if;
  search_proof := pg_catalog.jsonb_build_object(
    'schemaVersion',2,'apiVersion','2025-11-01',
    'observedAt',capability_context #> '{search,observedAt}',
    'expiresAt',capability_context #> '{search,expiresAt}',
    'endpointGranted',capability_context #>> '{search,endpointAccess}'='granted',
    'selectedResponseFields',capability_context #> '{search,selectedResponseFields}',
    'creditsRemaining',capability_context #> '{search,creditsRemaining}',
    'effectiveRateLimitRpm',capability_context #> '{search,effectiveRateLimitRpm}',
    'tokenLimitRpm',capability_context #> '{search,tokenLimitRpm}'
  );
  return snapshot || pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'outcome',case when capability_context #>> '{search,status}' = 'available'
      then 'ready' else 'account_unavailable' end,
    'asOfDateUtc',(checked_at at time zone 'UTC')::date,
    'capabilityContext',capability_context,
    'capabilityContextChecksum',private.strategy_sha256(
      private.strategy_canonical_json(capability_context)
    ),
    'searchAdmissionProof',search_proof,
    'indexedValueChecks','[]'::jsonb,
    'maximumExclusions',5000,
    'executionPolicy',pg_catalog.jsonb_build_object('outcome','unavailable'),
    'feedbackReadiness',private.sourcing_feedback_readiness(
      p_role_id,(snapshot ->> 'strategyVersionId')::uuid
    ),
    'excludedLinkedInProfileUrls',exclusions,
    'exclusionHash',private.strategy_sha256(
      private.strategy_canonical_json(pg_catalog.jsonb_build_object(
        'schemaVersion',1,'excludedLinkedInProfileUrls',exclusions
      ))
    )
  );
end
$function$;

create function private.activate_role_for_sourcing(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_role_lock_version bigint,
  p_reviewed_time_zone text,
  p_expected_strategy_id uuid,
  p_expected_strategy_version_id uuid,
  p_expected_strategy_root_lock_version bigint,
  p_expected_strategy_content_checksum text,
  p_expected_strategy_grounding_checksum text,
  p_expected_strategy_approval_id uuid,
  p_expected_role_brain_version_id uuid,
  p_expected_company_id uuid,
  p_expected_company_brain_version_id uuid,
  p_expected_filters_schema_version integer,
  p_expected_criteria_schema_version integer,
  p_expected_mapping_contract_id text,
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
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  snapshot jsonb;
  request_scope text;
  request_hash text;
  claim app.idempotency_records%rowtype;
  response jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_idempotency_key is null
    or p_correlation_id is null or p_reviewed_time_zone is null
    or p_expected_role_lock_version is null
    or p_expected_strategy_id is null or p_expected_strategy_version_id is null
    or p_expected_strategy_root_lock_version is null
    or p_expected_strategy_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_strategy_grounding_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_strategy_approval_id is null
    or p_expected_role_brain_version_id is null
    or p_expected_company_id is null
    or p_expected_company_brain_version_id is null
    or p_expected_filters_schema_version <> 2
    or p_expected_criteria_schema_version <> 1
    or p_expected_mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'
    or not exists (
      select 1 from pg_catalog.pg_timezone_names zone_row
      where zone_row.name=p_reviewed_time_zone
    ) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end if;
  select member_row.* into member_record from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active' for share;
  if member_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id = role_record.company_id for update;
  select role_row.* into role_record from app.roles role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for update;
  if company_record.status <> 'active' or company_record.archived_at is not null
    or role_record.archived_at is not null
    or role_record.status in ('paused','archived') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;

  -- Keep Member commands on the shared aggregate order. The idempotency claim
  -- comes after the exact Brain and Strategy roots so a concurrent Strategy
  -- writer cannot hold the request key while waiting back on this Role.
  perform 1 from app.role_brains brain_row where brain_row.role_id=p_role_id for update;
  perform 1 from app.company_brains brain_row
    where brain_row.company_id=company_record.id for update;
  perform 1 from app.strategies strategy_row
    where strategy_row.role_id=p_role_id
      and strategy_row.company_id=company_record.id for update;

  request_scope := 'role.activate_sourcing:' || p_actor_member_id::text
    || ':' || p_role_id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'roleId',p_role_id,
      'expectedRoleLockVersion',p_expected_role_lock_version,
      'reviewedTimeZone',p_reviewed_time_zone,
      'expectedStrategyId',p_expected_strategy_id,
      'expectedStrategyVersionId',p_expected_strategy_version_id,
      'expectedStrategyRootLockVersion',p_expected_strategy_root_lock_version,
      'expectedStrategyContentChecksum',p_expected_strategy_content_checksum,
      'expectedStrategyGroundingChecksum',p_expected_strategy_grounding_checksum,
      'expectedStrategyApprovalId',p_expected_strategy_approval_id,
      'expectedRoleBrainVersionId',p_expected_role_brain_version_id,
      'expectedCompanyId',p_expected_company_id,
      'expectedCompanyBrainVersionId',p_expected_company_brain_version_id,
      'expectedFiltersSchemaVersion',p_expected_filters_schema_version,
      'expectedCriteriaSchemaVersion',p_expected_criteria_schema_version,
      'expectedMappingContractId',p_expected_mapping_contract_id
    )
  ));
  delete from app.idempotency_records expired where expired.scope = request_scope
    and expired.idempotency_key = p_idempotency_key::text
    and expired.expires_at <= pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records(
    scope,idempotency_key,request_hash,status,started_at,expires_at
  ) values (
    request_scope,p_idempotency_key::text,request_hash,'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp()+interval '24 hours'
  ) on conflict(scope,idempotency_key) do nothing returning * into claim;
  if claim.id is null then
    select record_row.* into claim from app.idempotency_records record_row
    where record_row.scope=request_scope
      and record_row.idempotency_key=p_idempotency_key::text for update;
    if claim.request_hash is distinct from request_hash
      or claim.status <> 'completed' or claim.resource_type <> 'role'
      or claim.resource_id is distinct from p_role_id then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict'
      );
    end if;
    if role_record.status <> 'active' then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
    end if;
    return claim.response_json || pg_catalog.jsonb_build_object(
      'outcome','replayed','replayed',true
    );
  end if;

  if role_record.status <> 'draft' then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_active');
  end if;
  snapshot := private.sourcing_strategy_snapshot(p_role_id,false);
  if snapshot ->> 'outcome' <> 'ready' then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome',snapshot ->> 'outcome'
    );
  end if;
  if role_record.lock_version is distinct from p_expected_role_lock_version
    or snapshot ->> 'strategyId' is distinct from p_expected_strategy_id::text
    or snapshot ->> 'strategyVersionId' is distinct from p_expected_strategy_version_id::text
    or (snapshot ->> 'strategyRootLockVersion')::bigint
      is distinct from p_expected_strategy_root_lock_version
    or snapshot ->> 'strategyContentChecksum'
      is distinct from p_expected_strategy_content_checksum
    or snapshot ->> 'strategyGroundingChecksum'
      is distinct from p_expected_strategy_grounding_checksum
    or snapshot ->> 'strategyApprovalId'
      is distinct from p_expected_strategy_approval_id::text
    or snapshot ->> 'roleBrainVersionId' is distinct from p_expected_role_brain_version_id::text
    or snapshot ->> 'companyId' is distinct from p_expected_company_id::text
    or snapshot ->> 'companyBrainVersionId'
      is distinct from p_expected_company_brain_version_id::text
    or (snapshot ->> 'filtersSchemaVersion')::integer
      is distinct from p_expected_filters_schema_version
    or (snapshot ->> 'criteriaSchemaVersion')::integer
      is distinct from p_expected_criteria_schema_version
    or snapshot ->> 'mappingContractId'
      is distinct from p_expected_mapping_contract_id then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  update app.roles role_row set status='active', time_zone=p_reviewed_time_zone,
    activated_at=pg_catalog.transaction_timestamp(),
    lock_version=role_row.lock_version+1,
    updated_at=pg_catalog.transaction_timestamp()
  where role_row.id=p_role_id;
  snapshot := private.sourcing_strategy_snapshot(p_role_id,true);
  if snapshot ->> 'outcome' <> 'ready' then
    raise exception using errcode='23514',
      message='Role activation did not converge on sourcing readiness.';
  end if;
  response := pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','activated','roleId',p_role_id,
    'roleLockVersion',role_record.lock_version+1,
    'activatedAt',pg_catalog.transaction_timestamp(),
    'reviewedTimeZone',p_reviewed_time_zone,'replayed',false
  );
  update app.idempotency_records record_row set status='completed',
    resource_type='role',resource_id=p_role_id,response_json=response,
    completed_at=pg_catalog.transaction_timestamp()
  where record_row.id=claim.id;
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,request_id,
    correlation_id,before_json,after_json,occurred_at
  ) values (
    'role.activated_for_sourcing','role',p_role_id,'member',member_record.id,
    p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'status','draft','lockVersion',role_record.lock_version,
      'timeZone',role_record.time_zone
    ),
    pg_catalog.jsonb_build_object(
      'status','active','lockVersion',role_record.lock_version+1,
      'timeZone',p_reviewed_time_zone
    ),
    pg_catalog.transaction_timestamp()
  );
  return response;
end
$function$;

create function private.request_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_role_lock_version bigint,
  p_expected_strategy_id uuid,
  p_expected_strategy_version_id uuid,
  p_expected_strategy_root_lock_version bigint,
  p_expected_strategy_content_checksum text,
  p_expected_strategy_grounding_checksum text,
  p_expected_strategy_approval_id uuid,
  p_expected_role_brain_version_id uuid,
  p_expected_company_id uuid,
  p_expected_company_brain_version_id uuid,
  p_expected_filters_schema_version integer,
  p_expected_criteria_schema_version integer,
  p_expected_mapping_contract_id text,
  p_strategy_feedback_review_id uuid,
  p_requested_batch_size integer,
  p_as_of_date_utc date,
  p_request_json jsonb,
  p_request_hash text,
  p_filter_hash text,
  p_projection_hash text,
  p_exclusion_hash text,
  p_provider_exclusion_maximum integer,
  p_serialized_request_bytes integer,
  p_capability_context jsonb,
  p_capability_context_checksum text,
  p_search_admission_proof jsonb,
  p_indexed_value_checks jsonb,
  p_indexed_value_checks_checksum text,
  p_scoring_cost_policy_id text,
  p_scoring_maximum_milli_credits bigint,
  p_reserved_search_milli_credits bigint,
  p_sourcing_contract_version integer,
  p_scoring_policy_version integer,
  p_thresholds_version integer,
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
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  snapshot jsonb;
  prior_run app.sourcing_runs%rowtype;
  review_record app.strategy_feedback_reviews%rowtype;
  claim app.idempotency_records%rowtype;
  request_scope text;
  command_hash text;
  current_context jsonb;
  current_exclusions jsonb;
  request_exclusions jsonb;
  current_request_hash text;
  current_filter_hash text;
  current_projection_hash text;
  current_exclusion_hash text;
  run_number_value integer;
  created_run_id uuid := pg_catalog.gen_random_uuid();
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  response jsonb;
  captured_at timestamptz;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_idempotency_key is null or p_correlation_id is null
    or p_expected_role_lock_version is null
    or p_expected_strategy_id is null or p_expected_strategy_version_id is null
    or p_expected_strategy_root_lock_version is null
    or p_expected_strategy_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_strategy_grounding_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_strategy_approval_id is null
    or p_expected_role_brain_version_id is null
    or p_expected_company_id is null
    or p_expected_company_brain_version_id is null
    or p_expected_filters_schema_version <> 2
    or p_expected_criteria_schema_version <> 1
    or p_expected_mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'
    or p_requested_batch_size not between 100 and 500
    or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_filter_hash !~ '^[0-9a-f]{64}$'
    or p_projection_hash !~ '^[0-9a-f]{64}$'
    or p_exclusion_hash !~ '^[0-9a-f]{64}$'
    or p_capability_context_checksum !~ '^[0-9a-f]{64}$'
    or p_indexed_value_checks_checksum !~ '^[0-9a-f]{64}$'
    or p_provider_exclusion_maximum not between 0 and 5000
    or p_sourcing_contract_version <> 1
    or p_scoring_policy_version <> 1
    or p_thresholds_version <> 1
    or p_reserved_search_milli_credits
      is distinct from p_requested_batch_size::bigint*30
    or p_scoring_maximum_milli_credits is null
    or p_scoring_maximum_milli_credits < 0
    or p_scoring_cost_policy_id is null
    or p_scoring_cost_policy_id !~ '^[a-z0-9][a-z0-9._:-]{0,127}$'
    or p_as_of_date_utc is distinct from
      (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
    or not private.sourcing_request_v1_is_valid(p_request_json)
    or not private.sourcing_indexed_checks_v1_is_valid(p_indexed_value_checks) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end if;
  select member_row.* into member_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active' for share;
  if member_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select role_row.* into role_record from app.roles role_row where role_row.id=p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select company_row.* into company_record from app.companies company_row
    where company_row.id=role_record.company_id for update;
  select role_row.* into role_record from app.roles role_row
    where role_row.id=p_role_id and role_row.company_id=company_record.id for update;
  if company_record.status <> 'active' or company_record.archived_at is not null
    or role_record.status <> 'active' or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;

  -- The Role row is the serialization ancestor for future feedback and Run
  -- writers. Stabilize every existing dependent operand in the same order,
  -- and only then claim the request key. This lets an exact replay return its
  -- already-active Run without weakening the fresh-command gates below.
  perform 1 from app.role_brains brain_row where brain_row.role_id=p_role_id for update;
  perform 1 from app.company_brains brain_row
    where brain_row.company_id=company_record.id for update;
  perform 1 from app.strategies strategy_row
    where strategy_row.role_id=p_role_id
      and strategy_row.company_id=company_record.id for update;
  perform 1 from app.feedback_events feedback_row
    where feedback_row.role_id=p_role_id order by feedback_row.id for update;
  perform 1 from app.strategy_feedback_reviews review_row
    where review_row.role_id=p_role_id order by review_row.id for update;
  perform 1 from app.provider_connections connection_row
    where connection_row.provider='crust'
      and connection_row.scope_type='global'
      and connection_row.scope_key='global'
    for update;
  perform 1 from app.sourcing_runs run_row
    where run_row.role_id=p_role_id order by run_row.id for update;

  request_scope := 'sourcing.run:' || p_actor_member_id::text || ':' || p_role_id::text;
  command_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'roleId',p_role_id,
      'expectedRoleLockVersion',p_expected_role_lock_version,
      'expectedStrategyId',p_expected_strategy_id,
      'expectedStrategyVersionId',p_expected_strategy_version_id,
      'expectedStrategyRootLockVersion',p_expected_strategy_root_lock_version,
      'expectedStrategyContentChecksum',p_expected_strategy_content_checksum,
      'expectedStrategyGroundingChecksum',p_expected_strategy_grounding_checksum,
      'expectedStrategyApprovalId',p_expected_strategy_approval_id,
      'expectedRoleBrainVersionId',p_expected_role_brain_version_id,
      'expectedCompanyId',p_expected_company_id,
      'expectedCompanyBrainVersionId',p_expected_company_brain_version_id,
      'expectedFiltersSchemaVersion',p_expected_filters_schema_version,
      'expectedCriteriaSchemaVersion',p_expected_criteria_schema_version,
      'expectedMappingContractId',p_expected_mapping_contract_id,
      'strategyFeedbackReviewId',p_strategy_feedback_review_id,
      'requestedBatchSize',p_requested_batch_size,
      'asOfDateUtc',p_as_of_date_utc,
      'requestHash',p_request_hash,'filterHash',p_filter_hash,
      'projectionHash',p_projection_hash,'exclusionHash',p_exclusion_hash,
      'providerExclusionMaximum',p_provider_exclusion_maximum,
      'serializedRequestBytes',p_serialized_request_bytes,
      'capabilityContextChecksum',p_capability_context_checksum,
      'searchAdmissionProof',p_search_admission_proof,
      'indexedValueChecksChecksum',p_indexed_value_checks_checksum,
      'scoringCostPolicyId',p_scoring_cost_policy_id,
      'scoringMaximumMilliCredits',p_scoring_maximum_milli_credits,
      'reservedSearchMilliCredits',p_reserved_search_milli_credits,
      'sourcingContractVersion',p_sourcing_contract_version,
      'scoringPolicyVersion',p_scoring_policy_version,
      'thresholdsVersion',p_thresholds_version
    )
  ));
  delete from app.idempotency_records expired where expired.scope=request_scope
    and expired.idempotency_key=p_idempotency_key::text
    and expired.expires_at <= pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records(
    scope,idempotency_key,request_hash,status,started_at,expires_at
  ) values (
    request_scope,p_idempotency_key::text,command_hash,'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp()+interval '24 hours'
  ) on conflict(scope,idempotency_key) do nothing returning * into claim;
  if claim.id is null then
    select record_row.* into claim from app.idempotency_records record_row
    where record_row.scope=request_scope
      and record_row.idempotency_key=p_idempotency_key::text for update;
    if claim.request_hash is distinct from command_hash
      or claim.status <> 'completed' or claim.resource_type <> 'sourcing_run'
      or claim.resource_id is null then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict'
      );
    end if;
    if not exists (
      select 1 from app.sourcing_runs run_row
      where run_row.id=claim.resource_id and run_row.role_id=p_role_id
    ) then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict'
      );
    end if;
    return claim.response_json || pg_catalog.jsonb_build_object(
      'outcome','replayed','replayed',true
    );
  end if;

  snapshot := private.sourcing_strategy_snapshot(p_role_id,true);
  if snapshot ->> 'outcome' <> 'ready' then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome',snapshot ->> 'outcome'
    );
  end if;
  if role_record.lock_version is distinct from p_expected_role_lock_version
    or snapshot ->> 'strategyId' is distinct from p_expected_strategy_id::text
    or snapshot ->> 'strategyVersionId' is distinct from p_expected_strategy_version_id::text
    or (snapshot ->> 'strategyRootLockVersion')::bigint
      is distinct from p_expected_strategy_root_lock_version
    or snapshot ->> 'strategyContentChecksum'
      is distinct from p_expected_strategy_content_checksum
    or snapshot ->> 'strategyGroundingChecksum'
      is distinct from p_expected_strategy_grounding_checksum
    or snapshot ->> 'strategyApprovalId'
      is distinct from p_expected_strategy_approval_id::text
    or snapshot ->> 'roleBrainVersionId' is distinct from p_expected_role_brain_version_id::text
    or snapshot ->> 'companyId' is distinct from p_expected_company_id::text
    or snapshot ->> 'companyBrainVersionId'
      is distinct from p_expected_company_brain_version_id::text
    or (snapshot ->> 'filtersSchemaVersion')::integer
      is distinct from p_expected_filters_schema_version
    or (snapshot ->> 'criteriaSchemaVersion')::integer
      is distinct from p_expected_criteria_schema_version
    or snapshot ->> 'mappingContractId'
      is distinct from p_expected_mapping_contract_id then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;

  begin
    if not private.strategy_capability_context_v1_is_valid(p_capability_context) then
      raise data_exception;
    end if;
    captured_at := (p_capability_context ->> 'capturedAt')::timestamptz;
  exception when others then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_stale');
  end;
  current_context := private.current_strategy_capability_context(captured_at);
  if current_context is distinct from p_capability_context
    or p_capability_context #>> '{search,status}' <> 'available'
    or private.crust_discovery_timestamp(
      p_capability_context #> '{search,expiresAt}'
    ) <= pg_catalog.transaction_timestamp()
    or p_capability_context #>> '{target,apiVersion}' <> '2025-11-01'
    or p_capability_context #>> '{target,compilerContractId}' <>
      'strategy-crustdata-compiler-v2'
    or p_capability_context #>> '{target,filtersSchemaVersion}' <> '2'
    or p_capability_context #>> '{target,mappingContractId}' <>
      'crust-person-search-2025-11-01.strategy-filters-v2'
    or private.strategy_sha256(private.strategy_canonical_json(p_capability_context))
      is distinct from p_capability_context_checksum then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_stale');
  end if;
  if not private.sourcing_search_admission_proof_v2_is_valid(
    p_search_admission_proof,p_capability_context,
    pg_catalog.transaction_timestamp()
  ) then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_stale');
  end if;
  if private.strategy_sha256(private.strategy_canonical_json(p_indexed_value_checks))
      is distinct from p_indexed_value_checks_checksum then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','indexed_values_stale');
  end if;

  current_exclusions := private.sourcing_exclusion_urls(
    p_role_id,company_record.id,pg_catalog.transaction_timestamp()
  );
  if pg_catalog.jsonb_array_length(current_exclusions) > 5000
    or pg_catalog.jsonb_array_length(current_exclusions)
      > p_provider_exclusion_maximum then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','exclusion_capacity_reached'
    );
  end if;
  request_exclusions := coalesce(
    p_request_json #> '{post_processing,exclude_profiles}','[]'::jsonb
  );
  current_request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'apiVersion','2025-11-01',
      'compilerId','strategy-crustdata-compiler-v2',
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v2',
      'request',p_request_json
    )
  ));
  current_filter_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'apiVersion','2025-11-01','asOfDateUtc',p_as_of_date_utc,
      'compilerId','strategy-crustdata-compiler-v2',
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v2',
      'wireFilter',p_request_json -> 'filters'
    )
  ));
  current_projection_hash := private.strategy_sha256(
    private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'apiVersion','2025-11-01','fields',p_request_json -> 'fields'
    ))
  );
  current_exclusion_hash := private.strategy_sha256(
    private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'excludedLinkedInProfileUrls',current_exclusions
    ))
  );
  if p_request_json ->> 'limit' is distinct from p_requested_batch_size::text
    or request_exclusions is distinct from current_exclusions
    or current_request_hash is distinct from p_request_hash
    or current_filter_hash is distinct from p_filter_hash
    or current_projection_hash is distinct from p_projection_hash
    or current_exclusion_hash is distinct from p_exclusion_hash
    or p_serialized_request_bytes is distinct from pg_catalog.octet_length(
      private.strategy_canonical_json(p_request_json)
    ) or p_serialized_request_bytes > 262144 then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale_request');
  end if;

  select run_row.* into prior_run from app.sourcing_runs run_row
  where run_row.role_id=p_role_id and run_row.source='crust_search'
  order by run_row.run_number desc limit 1;
  if prior_run.id is null then
    if p_strategy_feedback_review_id is not null then
      delete from app.idempotency_records where id=claim.id;
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','feedback_review_mismatch'
      );
    end if;
  else
    if prior_run.status <> 'completed' then
      delete from app.idempotency_records where id=claim.id;
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','previous_run_incomplete'
      );
    end if;
    select review_row.* into review_record from app.strategy_feedback_reviews review_row
    where review_row.id=p_strategy_feedback_review_id
      and review_row.role_id=p_role_id
      and review_row.after_sourcing_run_id=prior_run.id
      and review_row.status='accepted';
    if review_record.id is null
      or (
        review_record.outcome='no_change'
        and review_record.base_strategy_version_id
          is distinct from p_expected_strategy_version_id
      ) or (
        review_record.outcome='strategy_changed'
        and review_record.result_strategy_version_id
          is distinct from p_expected_strategy_version_id
      ) or exists (
        select 1 from app.feedback_events feedback
        where feedback.role_id=p_role_id
          and feedback.occurred_at > review_record.feedback_cutoff_at
          and (
            feedback.kind in ('cpl_rejection','client_pass')
            or (feedback.kind='strategy_edit'
              and feedback.strategy_edit_schema_version=1)
          )
      ) then
      delete from app.idempotency_records where id=claim.id;
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','feedback_review_required'
      );
    end if;
  end if;

  if exists (
    select 1 from app.sourcing_runs run_row
    where run_row.role_id=p_role_id and run_row.source='crust_search'
      and run_row.status in ('queued','running','evaluating','partially_completed')
  ) then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_active');
  end if;
  select coalesce(max(run_row.run_number),0)+1 into run_number_value
  from app.sourcing_runs run_row where run_row.role_id=p_role_id;

  insert into app.sourcing_runs(
    id,role_id,run_number,source,source_import_id,strategy_version_id,
    strategy_feedback_review_id,role_brain_version_id,company_brain_version_id,
    requested_batch_size,status,provider_query_json,requested_by_member_id
  ) values (
    created_run_id,p_role_id,run_number_value,'crust_search',null,
    p_expected_strategy_version_id,p_strategy_feedback_review_id,
    p_expected_role_brain_version_id,p_expected_company_brain_version_id,
    p_requested_batch_size,'queued',p_request_json,member_record.id
  );
  insert into app.outbox_events(
    id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,causation_id
  ) values (
    created_outbox_id,'sourcing_run',created_run_id,
    'provena/sourcing-run.execute.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',created_run_id,
      'outboxEventId',created_outbox_id,'companyId',company_record.id,
      'roleId',p_role_id,'candidacyId',null,
      'correlationId',p_correlation_id,'causationId',null
    ),1,'sourcing:run:'||created_run_id::text||':generation:1:initial',
    p_correlation_id,null
  );
  insert into app.job_runs(
    id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
    idempotency_key,input_json,correlation_id,trigger_kind,
    workflow_outbox_event_id,created_at
  ) values (
    created_job_id,'execute-sourcing-run-v1','bulk','sourcing_run',created_run_id,
    'pending',1,'sourcing.run:'||created_run_id::text||':generation:1',
    pg_catalog.jsonb_build_object(
      'companyId',company_record.id,'roleId',p_role_id,
      'sourcingRunId',created_run_id
    ),p_correlation_id,'sourcing_run_initial',created_outbox_id,
    pg_catalog.clock_timestamp()
  );
  insert into app.sourcing_run_jobs(
    job_run_id,sourcing_run_id,role_id,company_id,strategy_id,
    strategy_version_id,strategy_approval_id,strategy_content_checksum,
    strategy_grounding_checksum,strategy_root_lock_version,
    role_brain_id,role_brain_version_id,role_brain_content_checksum,
    role_brain_lock_version,company_brain_id,company_brain_version_id,
    company_brain_content_checksum,company_brain_lock_version,
    requester_member_id,initial_outbox_event_id,request_schema_version,
    sourcing_contract_version,run_policy_version,scoring_policy_version,
    thresholds_version,search_cost_policy_version,as_of_date_utc,api_version,
    compiler_id,filters_schema_version,criteria_schema_version,
    mapping_contract_id,filter_hash,request_hash,projection_hash,
    exclusion_hash,exclusion_count,provider_exclusion_maximum,
    serialized_request_bytes,capability_context_schema_version,
    capability_context_json,capability_context_checksum,
    search_admission_proof_json,search_admission_proof_checksum,
    indexed_value_checks_json,indexed_value_checks_checksum,
    scoring_cost_policy_id,scoring_maximum_milli_credits,
    initial_search_credit_ceiling_milli,
    authorized_search_credit_ceiling_milli,automatic_replacement_requests,
    member_replacement_requests_maximum,work_generation
  ) values (
    created_job_id,created_run_id,p_role_id,company_record.id,
    p_expected_strategy_id,p_expected_strategy_version_id,
    p_expected_strategy_approval_id,p_expected_strategy_content_checksum,
    p_expected_strategy_grounding_checksum,p_expected_strategy_root_lock_version,
    (snapshot ->> 'roleBrainId')::uuid,p_expected_role_brain_version_id,
    snapshot ->> 'roleBrainContentChecksum',
    (snapshot ->> 'roleBrainLockVersion')::bigint,
    (snapshot ->> 'companyBrainId')::uuid,p_expected_company_brain_version_id,
    snapshot ->> 'companyBrainContentChecksum',
    (snapshot ->> 'companyBrainLockVersion')::bigint,
    member_record.id,created_outbox_id,1,1,1,1,1,1,p_as_of_date_utc,
    '2025-11-01','strategy-crustdata-compiler-v2',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',
    p_filter_hash,p_request_hash,p_projection_hash,p_exclusion_hash,
    pg_catalog.jsonb_array_length(current_exclusions),
    p_provider_exclusion_maximum,p_serialized_request_bytes,1,
    p_capability_context,p_capability_context_checksum,
    p_search_admission_proof,private.strategy_sha256(
      private.strategy_canonical_json(p_search_admission_proof)
    ),p_indexed_value_checks,p_indexed_value_checks_checksum,
    p_scoring_cost_policy_id,p_scoring_maximum_milli_credits,
    p_reserved_search_milli_credits,p_reserved_search_milli_credits,0,1,1
  );
  response := pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','created','sourcingRunId',created_run_id,
    'jobRunId',created_job_id,'outboxEventId',created_outbox_id,
    'roleId',p_role_id,'runNumber',run_number_value,'status','queued',
    'requestedBatchSize',p_requested_batch_size,'requestHash',p_request_hash,
    'correlationId',p_correlation_id,'replayed',false
  );
  update app.idempotency_records record_row set status='completed',
    resource_type='sourcing_run',resource_id=created_run_id,
    response_json=response,completed_at=pg_catalog.transaction_timestamp()
  where record_row.id=claim.id;
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,request_id,
    correlation_id,after_json,occurred_at
  ) values (
    'sourcing.run_requested','sourcing_run',created_run_id,'member',member_record.id,
    p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId',p_role_id,'runNumber',run_number_value,
      'strategyVersionId',p_expected_strategy_version_id,
      'roleBrainVersionId',p_expected_role_brain_version_id,
      'companyBrainVersionId',p_expected_company_brain_version_id,
      'requestedBatchSize',p_requested_batch_size,
      'requestHash',p_request_hash,'filterHash',p_filter_hash,
      'projectionHash',p_projection_hash,'exclusionHash',p_exclusion_hash,
      'workGeneration',1
    ),pg_catalog.transaction_timestamp()
  );
  return response;
end
$function$;

create function private.load_sourcing_run_summary(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
begin
  if not exists (
    select 1 from app.members member_row
    where member_row.id=p_actor_member_id
      and member_row.auth_user_id=p_actor_auth_user_id
      and member_row.status='active'
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select role_row.* into role_record from app.roles role_row where role_row.id=p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.role_id=p_role_id and run_row.source='crust_search'
  order by run_row.run_number desc limit 1;
  if run_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','ready','roleId',p_role_id,
      'roleStatus',role_record.status,'latestRun',null
    );
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=run_record.id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','roleId',p_role_id,
    'roleStatus',role_record.status,
    'latestRun',pg_catalog.jsonb_build_object(
      'id',run_record.id,'runNumber',run_record.run_number,
      'status',run_record.status,'requestedBatchSize',run_record.requested_batch_size,
      'returnedCount',run_record.returned_count,'netNewCount',run_record.net_new_count,
      'qualifiedCount',run_record.qualified_count,
      'strategyVersionId',run_record.strategy_version_id,
      'strategyFeedbackReviewId',run_record.strategy_feedback_review_id,
      'roleBrainVersionId',run_record.role_brain_version_id,
      'companyBrainVersionId',run_record.company_brain_version_id,
      'requestHash',detail_record.request_hash,
      'asOfDateUtc',detail_record.as_of_date_utc,
      'createdAt',run_record.created_at,'startedAt',run_record.started_at,
      'completedAt',run_record.completed_at,'failureCode',run_record.failure_code
    )
  );
end
$function$;

create function private.protect_sourcing_run_inputs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='23514',message='Sourcing Runs are retained history.';
  end if;
  if row(
    new.role_id,new.run_number,new.source,new.source_import_id,
    new.strategy_version_id,new.strategy_feedback_review_id,
    new.role_brain_version_id,new.company_brain_version_id,
    new.requested_batch_size,new.provider_query_json,
    new.requested_by_member_id,new.created_at
  ) is distinct from row(
    old.role_id,old.run_number,old.source,old.source_import_id,
    old.strategy_version_id,old.strategy_feedback_review_id,
    old.role_brain_version_id,old.company_brain_version_id,
    old.requested_batch_size,old.provider_query_json,
    old.requested_by_member_id,old.created_at
  ) then
    raise exception using errcode='23514',
      message='Sourcing Run inputs are immutable.';
  end if;
  return new;
end
$function$;

create trigger sourcing_runs_protect_inputs
before update or delete on app.sourcing_runs
for each row execute function private.protect_sourcing_run_inputs();

create function private.protect_sourcing_run_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  raise exception using errcode='23514',
    message='Sourcing Run request pins are immutable.';
end
$function$;

create trigger sourcing_run_jobs_immutable
before update or delete on app.sourcing_run_jobs
for each row execute function private.protect_sourcing_run_job();

create function private.protect_sourcing_run_job_run()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.job_type <> 'execute-sourcing-run-v1' then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='DELETE' then
    raise exception using errcode='23514',
      message='Sourcing Run jobs are retained history.';
  end if;
  if row(
    new.id,new.job_type,new.workload_lane,new.subject_type,new.subject_id,
    new.attempt_number,new.idempotency_key,new.input_json,new.correlation_id,
    new.created_at,new.trigger_kind,new.workflow_outbox_event_id
  ) is distinct from row(
    old.id,old.job_type,old.workload_lane,old.subject_type,old.subject_id,
    old.attempt_number,old.idempotency_key,old.input_json,old.correlation_id,
    old.created_at,old.trigger_kind,old.workflow_outbox_event_id
  ) then
    raise exception using errcode='23514',
      message='Sourcing Run job identity is immutable.';
  end if;
  return new;
end
$function$;

create trigger job_runs_protect_sourcing_identity
before update or delete on app.job_runs
for each row execute function private.protect_sourcing_run_job_run();

create function private.protect_sourcing_run_outbox()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.event_type <> 'provena/sourcing-run.execute.requested.v1' then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='DELETE' then
    raise exception using errcode='23514',
      message='Sourcing Run outbox intent is retained history.';
  end if;
  if row(
    new.id,new.aggregate_type,new.aggregate_id,new.event_type,new.payload_json,
    new.payload_schema_version,new.idempotency_key,new.correlation_id,
    new.causation_id,new.created_at
  ) is distinct from row(
    old.id,old.aggregate_type,old.aggregate_id,old.event_type,old.payload_json,
    old.payload_schema_version,old.idempotency_key,old.correlation_id,
    old.causation_id,old.created_at
  ) then
    raise exception using errcode='23514',
      message='Sourcing Run outbox identity is immutable.';
  end if;
  return new;
end
$function$;

create trigger outbox_events_protect_sourcing_identity
before update or delete on app.outbox_events
for each row execute function private.protect_sourcing_run_outbox();

create function private.validate_sourcing_run_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_run_id uuid;
begin
  -- TG records are table-shaped. Branch before dereferencing fields that only
  -- exist on one of the two trigger targets.
  if tg_table_name='sourcing_run_jobs' then
    target_run_id := new.sourcing_run_id;
  else
    target_run_id := new.id;
  end if;
  -- Historical Crust Runs predate A5's detail row. Validate the aggregate only
  -- once this migration's protected start path has attached that detail.
  if exists (
    select 1 from app.sourcing_run_jobs detail
    where detail.sourcing_run_id=target_run_id
  ) and not exists (
    select 1
    from app.sourcing_runs run_row
    join app.sourcing_run_jobs detail on detail.sourcing_run_id=run_row.id
    join app.job_runs job_row on job_row.id=detail.job_run_id
    join app.outbox_events event_row on event_row.id=detail.initial_outbox_event_id
    join app.strategy_approvals approval_row
      on approval_row.id=detail.strategy_approval_id
    where run_row.id=target_run_id
      and job_row.subject_id=run_row.id
      and job_row.workflow_outbox_event_id=event_row.id
      and event_row.aggregate_type='sourcing_run'
      and event_row.aggregate_id=run_row.id
      and event_row.event_type='provena/sourcing-run.execute.requested.v1'
      and event_row.payload_json ->> 'recordId'=run_row.id::text
      and event_row.payload_json ->> 'outboxEventId'=event_row.id::text
      and event_row.payload_json ->> 'roleId'=run_row.role_id::text
      and event_row.payload_json ->> 'companyId'=detail.company_id::text
      and approval_row.strategy_version_id=detail.strategy_version_id
      and approval_row.strategy_id=detail.strategy_id
      and approval_row.role_id=detail.role_id
      and approval_row.company_id=detail.company_id
      and approval_row.strategy_content_checksum=detail.strategy_content_checksum
  ) then
    raise exception using errcode='23514',
      message='Sourcing Run, job and outbox lineage must stay exact.';
  end if;
  return null;
end
$function$;

create constraint trigger sourcing_runs_require_job
after insert or update on app.sourcing_runs
deferrable initially deferred
for each row execute function private.validate_sourcing_run_job();
create constraint trigger sourcing_run_jobs_validate
after insert or update on app.sourcing_run_jobs
deferrable initially deferred
for each row execute function private.validate_sourcing_run_job();

create function private.validate_sourcing_idempotency_terminal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Deferred insert events retain their original NEW image. Re-read the row
  -- at constraint-check time so a claim completed later in the transaction is
  -- accepted while a genuinely processing terminal state is still refused.
  if new.scope ~ '^(role\.activate_sourcing|sourcing\.run):'
    and exists (
      select 1 from app.idempotency_records current_record
      where current_record.id=new.id and current_record.status='processing'
    ) then
    raise exception using errcode='23514',
      message='A5 sourcing idempotency claims cannot commit while processing.';
  end if;
  return null;
end
$function$;

create constraint trigger idempotency_records_sourcing_terminal
after insert or update on app.idempotency_records
deferrable initially deferred
for each row execute function private.validate_sourcing_idempotency_terminal();

alter table app.sourcing_run_jobs enable row level security;
revoke all privileges on table app.sourcing_run_jobs
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant select on table app.sourcing_run_jobs to provena_backup;
create policy sourcing_run_jobs_backup_select on app.sourcing_run_jobs
  as permissive for select to provena_backup using(true);

comment on table app.sourcing_run_jobs is
  'Immutable server-prepared request, approval, capability, policy and job pins for one Crust sourcing Run.';
comment on function private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid) is
  'Explicit replay-safe Draft-to-Active transition after exact reviewed sourcing input validation.';
comment on function private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid) is
  'Atomically records one exact reviewed Crust Run, job, IDs-only outbox intent, idempotency result and audit without provider admission.';

revoke all privileges on function
  private.sourcing_strategy_snapshot(uuid,boolean),
  private.sourcing_exclusion_urls(uuid,uuid,timestamptz),
  private.sourcing_request_v1_is_valid(jsonb),
  private.sourcing_indexed_checks_v1_is_valid(jsonb),
  private.sourcing_search_admission_proof_v2_is_valid(jsonb,jsonb,timestamptz),
  private.sourcing_feedback_readiness(uuid,uuid),
  private.protect_sourcing_run_inputs(),
  private.protect_sourcing_run_job(),
  private.protect_sourcing_run_job_run(),
  private.protect_sourcing_run_outbox(),
  private.validate_sourcing_run_job(),
  private.validate_sourcing_idempotency_terminal()
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

revoke all privileges on function
  private.load_sourcing_run_preparation(uuid,uuid,uuid),
  private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid),
  private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid),
  private.load_sourcing_run_summary(uuid,uuid,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

grant execute on function
  private.load_sourcing_run_preparation(uuid,uuid,uuid),
  private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid),
  private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid),
  private.load_sourcing_run_summary(uuid,uuid,uuid)
to provena_web;

reset search_path;
reset role;
commit;
