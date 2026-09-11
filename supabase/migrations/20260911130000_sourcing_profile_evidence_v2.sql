-- A5-17: Search projection V2 and professional snapshot schema v2.
-- A Run requests the V2 projection only when its pinned scoring policy reads
-- snapshot v2. Historical V1 requests, receipts and snapshots stay valid and
-- re-ingest unchanged. Nothing here contacts a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260911130000','20260908022000',null);

-- V2 appends three response fields to the exact V1 projection. Every other
-- request rule, including the permitted sorts, stays owned by the V1 validator.
create function private.sourcing_request_v2_is_valid(p_request jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.jsonb_typeof(p_request) = 'object'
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
      "education.schools",
      "metadata.updated_at",
      "profile_ranking",
      "basic_profile.normalized_title"
    ]'::jsonb
    and private.sourcing_request_v1_is_valid(
      p_request || pg_catalog.jsonb_build_object('fields','[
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
      ]'::jsonb)
    )
$function$;

-- The snapshot schema a valid request produces, or null for any other request.
create function private.sourcing_request_profile_schema_version(
  p_request jsonb
)
returns integer
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select case
    when coalesce(private.sourcing_request_v1_is_valid(p_request),false) then 1
    when coalesce(private.sourcing_request_v2_is_valid(p_request),false) then 2
  end
$function$;

-- Replacing the body in place keeps every caller and the function identity.
-- Version 1 keeps its original rules; version 2 adds the three profile facts
-- and requires every employment row to carry the eight additive facts.
create or replace function private.sourcing_search_profile_record_valid(
  p_record jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  snapshot jsonb;
  employment_row jsonb;
  snapshot_keys constant text[] := array[
    'schemaVersion','apiVersion','evidenceScope','providerPersonId',
    'professionalNetworkProfileUrl','fullName','firstName','lastName',
    'headline','profileSummary','photoUrl','location','currentEmployment',
    'pastEmployment','education','collectionEvidence','skills','honors',
    'certifications'
  ]::text[];
  employment_keys_v2 constant text[] := array[
    'ordinal','scope','positionId','companyProviderId','companyName',
    'companyProfessionalNetworkId','companyWebsite','companyLogoUrl','title',
    'description','startDate','endDate','isPrimary','industries',
    'companyType','companyHeadcount','seniorityLevel','functionCategory',
    'yearsAtCompanyRaw','companyStatus','companyHeadcountRange',
    'employmentType','isDefault','location'
  ]::text[];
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
  if snapshot -> 'schemaVersion' = '1'::jsonb then
    if not private.strategy_json_has_exact_keys(snapshot,snapshot_keys) then
      return false;
    end if;
  elsif snapshot -> 'schemaVersion' = '2'::jsonb then
    if not private.strategy_json_has_exact_keys(
      snapshot,
      snapshot_keys||array['profileUpdatedAt','profileRanking','normalizedTitle']
    ) or pg_catalog.jsonb_typeof(snapshot -> 'currentEmployment') <> 'array'
      or pg_catalog.jsonb_typeof(snapshot -> 'pastEmployment') <> 'array' then
      return false;
    end if;
    for employment_row in
      select entry.value
      from pg_catalog.jsonb_array_elements(snapshot -> 'currentEmployment') entry
      union all
      select entry.value
      from pg_catalog.jsonb_array_elements(snapshot -> 'pastEmployment') entry
    loop
      if not private.strategy_json_has_exact_keys(
        employment_row,employment_keys_v2
      ) then return false; end if;
    end loop;
  else
    return false;
  end if;
  if snapshot ->> 'apiVersion' <> '2025-11-01'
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

-- A policy-v2 Run may carry scoring policy version 2. Thresholds, compiler and
-- mapping pins are unchanged.
alter table app.sourcing_run_jobs
  drop constraint sourcing_run_jobs_contract_check,
  add constraint sourcing_run_jobs_contract_check check (
    request_schema_version = 1
    and sourcing_contract_version = 1
    and run_policy_version = 1
    and scoring_policy_version in (1, 2)
    and thresholds_version = 1
    and search_cost_policy_version = 1
    and api_version = '2025-11-01'
    and compiler_id = 'strategy-crustdata-compiler-v2'
    and filters_schema_version = 2
    and criteria_schema_version = 1
    and mapping_contract_id =
      'crust-person-search-2025-11-01.strategy-filters-v2'
  );

-- Patch the current definitions, preserving every later change. Each marker
-- must occur exactly once or the migration aborts.
do $patch$
declare
  definition text;
  markers text[];
  replacements text[];
  marker_index integer;
begin
  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='request_sourcing_run';
  markers := array[
    '    or p_scoring_policy_version <> 1',
    '    or not private.sourcing_request_v1_is_valid(p_request_json)',
    'member_record.id,created_outbox_id,1,1,1,1,1,1,p_as_of_date_utc,',
    E'  snapshot := private.sourcing_strategy_snapshot(p_role_id,true);'
  ];
  replacements := array[
    '    or p_scoring_policy_version not in (1,2)',
    '    or private.sourcing_request_profile_schema_version(p_request_json) is null',
    'member_record.id,created_outbox_id,1,1,1,p_scoring_policy_version,1,1,p_as_of_date_utc,',
    $body$  -- The pinned scoring policy must read the snapshot schema this exact
  -- request produces, and a version-1 scoring policy reads only version 1.
  if not exists (
    select 1 from app.sourcing_scoring_cost_policies policy_row
    where policy_row.id=p_scoring_cost_policy_id
      and policy_row.scoring_policy_version=p_scoring_policy_version
      and policy_row.profile_schema_version>=
        private.sourcing_request_profile_schema_version(p_request_json)
      and (policy_row.scoring_policy_version=2
        or policy_row.profile_schema_version=1)
  ) then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale_request'
    );
  end if;

  snapshot := private.sourcing_strategy_snapshot(p_role_id,true);$body$
  ];
  for marker_index in 1..pg_catalog.cardinality(markers) loop
    if (pg_catalog.length(definition)-pg_catalog.length(
        pg_catalog.replace(definition,markers[marker_index],'')))
      <>pg_catalog.length(markers[marker_index]) then
      raise exception 'A5-17 Run request marker % mismatch',marker_index;
    end if;
    definition := pg_catalog.replace(
      definition,markers[marker_index],replacements[marker_index]
    );
  end loop;
  execute definition;

  definition := pg_catalog.pg_get_functiondef(
    'private.reserve_sourcing_search_attempt(uuid,bigint,uuid)'::regprocedure
  );
  markers := array[
    'not private.sourcing_request_v1_is_valid(run_record.provider_query_json)'
  ];
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,markers[1],'')))
    <>pg_catalog.length(markers[1]) then
    raise exception 'A5-17 Search reservation marker mismatch';
  end if;
  execute pg_catalog.replace(
    definition,markers[1],
    'private.sourcing_request_profile_schema_version(run_record.provider_query_json) is null'
  );

  definition := pg_catalog.pg_get_functiondef(
    'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,uuid)'::regprocedure
  );
  markers := array[
    'person_id_value,connection_record.id,external_profile_id_value,1,'
  ];
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,markers[1],'')))
    <>pg_catalog.length(markers[1]) then
    raise exception 'A5-17 snapshot ingestion marker mismatch';
  end if;
  execute pg_catalog.replace(
    definition,markers[1],
    'person_id_value,connection_record.id,external_profile_id_value,(snapshot_json->>''schemaVersion'')::integer,'
  );

  definition := pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_preparation(uuid,uuid,uuid)'::regprocedure
  );
  markers := array[$marker$'scoringReservationMilliUsdPerCandidate',
          policy_row.reserved_cost_milli_usd_per_attempt$marker$];
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,markers[1],'')))
    <>pg_catalog.length(markers[1]) then
    raise exception 'A5-17 Run preparation marker mismatch';
  end if;
  execute pg_catalog.replace(definition,markers[1],$replacement$'scoringReservationMilliUsdPerCandidate',
          policy_row.reserved_cost_milli_usd_per_attempt,
        'scoringPolicyVersion',policy_row.scoring_policy_version,
        'profileSchemaVersion',policy_row.profile_schema_version$replacement$);
end
$patch$;

revoke all on function
  private.sourcing_request_v2_is_valid(jsonb),
  private.sourcing_request_profile_schema_version(jsonb)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

comment on function private.sourcing_request_v2_is_valid(jsonb) is
  'Exact A5 Search request with the V2 professional projection; all other request rules delegate to the V1 validator.';
comment on function private.sourcing_request_profile_schema_version(jsonb) is
  'Snapshot schema version produced by an exactly valid Search request, or null.';

reset search_path;
reset role;
commit;
