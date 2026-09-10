-- A5-14: expose the reviewed scoring reservation only with its active prompt.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260909170000','20260908022000',null);

create or replace function private.load_sourcing_run_preparation(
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
    'executionPolicy',coalesce((
      select pg_catalog.jsonb_build_object(
        'outcome','available','scoringCostPolicyId',policy_row.id,
        'scoringReservationMilliUsdPerCandidate',
          policy_row.reserved_cost_milli_usd_per_attempt
      )
      from app.sourcing_scoring_cost_policies policy_row
      join app.ai_prompt_versions prompt_row
        on prompt_row.id=policy_row.prompt_version_id
        and prompt_row.schema_hash=policy_row.prompt_schema_hash
      where policy_row.activated_at is not null and policy_row.retired_at is null
        and prompt_row.activated_at is not null and prompt_row.retired_at is null
        and prompt_row.capability='candidate_scoring'
        and prompt_row.provider=policy_row.provider
        and prompt_row.model_default=policy_row.model
    ),pg_catalog.jsonb_build_object('outcome','unavailable')),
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

-- The snapshot model represents an untruncated field as JSON null. Convert
-- that marker to SQL NULL before the manifest backstop compares provenance.
create or replace function private.sourcing_snapshot_field_rows(p_profile jsonb)
returns table(field_id text,availability text,field_value jsonb,truncation jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive nodes(value) as (
    select p_profile
    union all
    select child.value
    from nodes parent
    cross join lateral (
      select member.value
      from pg_catalog.jsonb_each(
        case when pg_catalog.jsonb_typeof(parent.value)='object'
          then parent.value else '{}'::jsonb end
      ) member
      union all
      select element.value
      from pg_catalog.jsonb_array_elements(
        case when pg_catalog.jsonb_typeof(parent.value)='array'
          then parent.value else '[]'::jsonb end
      ) element
    ) child
  )
  select node.value->>'sourceFieldId',node.value->>'availability',
    node.value->'value',nullif(node.value->'truncation','null'::jsonb)
  from nodes node
  where pg_catalog.jsonb_typeof(node.value)='object'
    and node.value?'sourceFieldId'
$function$;


-- The domain builder retains exactly 2,000 Unicode code points of a long
-- string. A truncated non-string is omitted; it cannot invent a shorter value.
create function private.sourcing_scoring_truncated_value_matches(
  p_source jsonb,p_value_json text
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.jsonb_typeof(p_source)='string'
    and pg_catalog.length(p_source#>>'{}')>2000
    and p_value_json=private.strategy_canonical_json(
      pg_catalog.to_jsonb(pg_catalog.left(p_source#>>'{}',2000))
    ),false
  )
$function$;
revoke all on function private.sourcing_scoring_truncated_value_matches(jsonb,text)
from public,anon,authenticated,service_role,provena_web,provena_worker;

create or replace function private.sourcing_scoring_manifest_v1_is_valid(
  p_manifest jsonb,
  p_work_item_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  snapshot_record app.person_profile_snapshots%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  evidence_record record;
  source_record record;
  evaluation_input jsonb;
  prompt_bytes integer;
  manifest_bytes integer;
  evaluation_input_bytes integer;
begin
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  select snapshot_row.* into snapshot_record
  from app.person_profile_snapshots snapshot_row
  where snapshot_row.id=work_record.profile_snapshot_id
    and snapshot_row.person_id=work_record.person_id;
  select prompt_row.* into prompt_record from app.ai_prompt_versions prompt_row
  where prompt_row.id=work_record.scoring_prompt_version_id;
  evaluation_input:=p_manifest->'evaluationInput';
  prompt_bytes:=pg_catalog.octet_length(pg_catalog.convert_to(
    prompt_record.prompt_template,'UTF8'
  ));
  manifest_bytes:=pg_catalog.octet_length(pg_catalog.convert_to(
    private.strategy_canonical_json(p_manifest),'UTF8'
  ))-pg_catalog.octet_length(pg_catalog.convert_to(
    private.strategy_canonical_json(evaluation_input),'UTF8'
  ));
  evaluation_input_bytes:=pg_catalog.octet_length(pg_catalog.convert_to(
    private.strategy_canonical_json(evaluation_input),'UTF8'
  ));
  if work_record.id is null or snapshot_record.id is null
    or prompt_record.id is null
    or pg_catalog.jsonb_typeof(p_manifest)<>'object'
    or (select pg_catalog.array_agg(key order by key)
        from pg_catalog.jsonb_object_keys(p_manifest) key)
      is distinct from array[
        'criteriaSchemaVersion','evaluationInput','profileContentChecksum',
        'profileSnapshotId','schemaVersion','strategyVersionId'
      ]::text[]
    or p_manifest->>'schemaVersion'<>'1'
    or p_manifest->>'criteriaSchemaVersion'<>'1'
    or p_manifest->>'profileSnapshotId'<>work_record.profile_snapshot_id::text
    or p_manifest->>'profileContentChecksum'<>snapshot_record.content_checksum
    or p_manifest->>'strategyVersionId'<>work_record.strategy_version_id::text
    or pg_catalog.jsonb_typeof(p_manifest->'evaluationInput')<>'object'
    or (select pg_catalog.array_agg(key order by key)
        from pg_catalog.jsonb_object_keys(p_manifest->'evaluationInput') key)
      is distinct from array[
        'criteria','professionalEvidence','schemaVersion','truncation'
      ]::text[]
    or p_manifest#>>'{evaluationInput,schemaVersion}'<>'1'
    or p_manifest#>'{evaluationInput,criteria}' is distinct from
      private.sourcing_scoring_criteria_json(work_record.strategy_version_id)
    or pg_catalog.jsonb_typeof(
      p_manifest#>'{evaluationInput,professionalEvidence}'
    )<>'array'
    or p_manifest#>>'{evaluationInput,truncation,completeEnvelopeMaximumUtf8Bytes}'
      <>'64000'
    or (p_manifest#>>'{evaluationInput,truncation,reservedPromptUtf8Bytes}')::integer
      <>prompt_bytes
    or (p_manifest#>>'{evaluationInput,truncation,reservedManifestUtf8Bytes}')::integer
      <>manifest_bytes
    or (p_manifest#>>'{evaluationInput,truncation,inputUtf8ByteMaximum}')::integer
      <>64000-prompt_bytes-manifest_bytes
    or evaluation_input_bytes>
      (p_manifest#>>'{evaluationInput,truncation,inputUtf8ByteMaximum}')::integer
    or prompt_bytes+pg_catalog.octet_length(pg_catalog.convert_to(
      private.strategy_canonical_json(p_manifest),'UTF8'
    ))>64000 then
    return false;
  end if;

  if (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(
      evaluation_input->'professionalEvidence'
    ))<>(select pg_catalog.count(distinct evidence.value->>'fieldId')
    from pg_catalog.jsonb_array_elements(
      evaluation_input->'professionalEvidence'
    ) evidence(value)
    ) then return false; end if;

  for evidence_record in
    select evidence.value
    from pg_catalog.jsonb_array_elements(
      evaluation_input->'professionalEvidence'
    ) evidence(value)
  loop
    if pg_catalog.jsonb_typeof(evidence_record.value)<>'object'
      or (select pg_catalog.array_agg(key order by key)
          from pg_catalog.jsonb_object_keys(evidence_record.value) key)
        is distinct from array[
          'availability','fieldId','inputTruncated','sourceTruncated','valueJson'
        ]::text[] then return false; end if;
    select source.* into source_record
    from private.sourcing_snapshot_field_rows(snapshot_record.profile_json) source
    where source.field_id=evidence_record.value->>'fieldId';
    if source_record.field_id is null
      or evidence_record.value->>'availability'<>source_record.availability
      or (evidence_record.value->>'sourceTruncated')::boolean
        is distinct from (source_record.truncation is not null)
      or (
        source_record.availability<>'present' and (
          evidence_record.value->'valueJson'<>'null'::jsonb
          or (evidence_record.value->>'inputTruncated')::boolean
          or (evidence_record.value->>'sourceTruncated')::boolean
        )
      ) or (
        source_record.availability='present'
        and not (evidence_record.value->>'inputTruncated')::boolean
        and evidence_record.value->>'valueJson'<>
          private.strategy_canonical_json(source_record.field_value)
      ) or (
        source_record.availability='present'
        and (evidence_record.value->>'inputTruncated')::boolean
        and evidence_record.value->'valueJson'<>'null'::jsonb
        and not private.sourcing_scoring_truncated_value_matches(
          source_record.field_value,evidence_record.value->>'valueJson'
        )
      ) then return false; end if;
  end loop;
  return true;
exception when others then
  return false;
end
$function$;


-- A deferred constraint must read the final row. NEW from the insert still has
-- a null Run pointer even after the command linked both records atomically.
create or replace function private.enforce_candidate_import_run_link()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
declare current_import app.imports%rowtype;
begin
  select * into current_import from app.imports where id=new.id;
  if current_import.id is not null
    and current_import.type in('candidate_csv','linkedin_urls') and (
      current_import.sourcing_run_id is null or not exists(
        select 1 from app.sourcing_runs run_row
        where run_row.id=current_import.sourcing_run_id
          and run_row.source_import_id=current_import.id
          and run_row.role_id=current_import.role_id
      )
    ) then
    raise exception using errcode='23514',message='Candidate import Run link is required.';
  end if;
  return null;
end
$function$;

-- Search and imports share the established suppression identity normal form.
-- Refuse ambiguous legacy identities rather than silently merging People.
lock table app.person_identifiers in share row exclusive mode;
do $preflight$
begin
  if exists (
    select private.normalize_linkedin_url(normalized_value)
    from app.person_identifiers
    where kind='linkedin_url' and provider_connection_id is null
      and private.normalize_linkedin_url(normalized_value) is not null
    group by private.normalize_linkedin_url(normalized_value) having count(*)>1
  ) then
    raise exception using errcode='55000',
      message='A5 canonical LinkedIn identity collision requires operator reconciliation.';
  end if;
end
$preflight$;
update app.person_identifiers
set normalized_value=private.normalize_linkedin_url(normalized_value)
where kind='linkedin_url' and provider_connection_id is null
  and private.normalize_linkedin_url(normalized_value) is not null
  and normalized_value<>private.normalize_linkedin_url(normalized_value);

-- Keep immutable receipt/source URLs intact; normalize only the local identity
-- used for the shared lock, Person lookup and identifier insertion.
do $patch$
declare definition text;
  marker text := '    perform private.lock_person_identity_subjects(';
begin
  select pg_catalog.pg_get_functiondef(
    'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,uuid)'::regprocedure
  ) into definition;
  if pg_catalog.strpos(definition,marker)=0 then
    raise exception using errcode='55000',message='Search identity lock seam drifted.';
  end if;
  execute pg_catalog.replace(definition,marker,
    '    row_record.professional_network_url:=private.normalize_linkedin_url(' ||
    'row_record.professional_network_url);' || chr(10) || marker);
end
$patch$;

create or replace function private.settle_candidate_import_row(
  p_import_id uuid,p_import_row_id uuid,p_row_revision_id uuid,p_expected_generation bigint,
  p_resolution text,p_error_code text,p_profile_json jsonb,p_profile_checksum text,
  p_receipt jsonb,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare detail app.candidate_import_jobs%rowtype; row_record app.import_rows%rowtype;
  revision_record app.candidate_import_row_revisions%rowtype;
  import_record app.imports%rowtype; connection_record app.provider_connections%rowtype;
  network_identifier app.person_identifiers%rowtype; provider_identifier app.person_identifiers%rowtype;
  person_record app.people%rowtype; snapshot_record app.person_profile_snapshots%rowtype;
  person_id_value uuid; snapshot_id_value uuid; provider_person_id_value text;
  linked_in_value text; full_name_value text; company_value text; title_value text;
  headline_value text; evidence_scope_value text; next_revision integer;
  success_count integer; failed_count integer; pending_count integer; run_status text;
begin
  if p_import_id is null or p_import_row_id is null or p_row_revision_id is null
    or p_expected_generation is null or p_correlation_id is null
    or p_resolution not in('matched','ambiguous','not_found','redacted','needs_information',
      'provider_unavailable','identity_conflict')
    or pg_catalog.jsonb_typeof(p_receipt)<>'object'
    or p_receipt->>'requestHash'!~'^[0-9a-f]{64}$'
    or(p_receipt->>'requestCardinality')::integer not between 1 and 2
    or(p_receipt->>'maximumCreditsMilli')::bigint not between 0 and 9007199254740991
    or not(
      (p_receipt->>'endpoint'='search'
        and(p_receipt->>'requestCardinality')::integer=2
        and(p_receipt->>'maximumCreditsMilli')::bigint=60)
      or(p_receipt->>'endpoint'='profile'
        and(p_receipt->>'requestCardinality')::integer=1
        and(p_receipt->>'maximumCreditsMilli')::bigint=0
        and not coalesce((p_receipt->>'providerDispatched')::boolean,false))
    )
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id for update;
  select * into import_record from app.imports where id=p_import_id for update;
  select * into row_record from app.import_rows where id=p_import_row_id and import_id=p_import_id for update;
  select * into revision_record from app.candidate_import_row_revisions
    where id=p_row_revision_id and import_row_id=p_import_row_id;
  if detail.import_id is null or row_record.id is null or revision_record.id is null
    or detail.work_generation<>p_expected_generation
    or not exists(select 1 from app.job_runs where id=detail.job_run_id and correlation_id=p_correlation_id)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if row_record.status<>'pending' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_settled');
  end if;
  if exists(select 1 from app.candidate_import_row_revisions newer
    where newer.import_row_id=p_import_row_id and newer.revision>revision_record.revision) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  insert into app.candidate_import_lookup_receipts(import_row_id,row_revision_id,
    attempt_number,endpoint,outcome,request_hash,request_cardinality,maximum_credits_milli,
    provider_dispatched,total_count,cursor_state,evidence_json,evidence_checksum,
    provider_request_id,credits_used_milli,usage_outcome)
  values(p_import_row_id,p_row_revision_id,
    coalesce((select pg_catalog.max(attempt_number)+1 from app.candidate_import_lookup_receipts
      where import_row_id=p_import_row_id),1),
    p_receipt->>'endpoint',p_resolution,p_receipt->>'requestHash',
    (p_receipt->>'requestCardinality')::integer,(p_receipt->>'maximumCreditsMilli')::bigint,
    coalesce((p_receipt->>'providerDispatched')::boolean,false),
    (p_receipt->>'totalCount')::integer,p_receipt->>'cursorState',
    nullif(p_receipt->'evidence','null'::jsonb),
    p_receipt->>'evidenceChecksum',p_receipt->>'providerRequestId',
    (p_receipt->>'creditsUsedMilli')::bigint,p_receipt->>'usageOutcome');
  next_revision:=revision_record.revision+1;
  if p_profile_json is not null then
    evidence_scope_value:=p_profile_json->>'evidenceScope';
    full_name_value:=p_profile_json#>>'{fullName,value}';
    company_value:=p_profile_json#>>'{currentEmployment,0,companyName,value}';
    title_value:=p_profile_json#>>'{currentEmployment,0,title,value}';
    headline_value:=p_profile_json#>>'{headline,value}';
    linked_in_value:=private.normalize_linkedin_url(coalesce(
      revision_record.normalized_json->>'linkedInUrl',
      p_profile_json#>>'{professionalNetworkProfileUrl,value}'));
    provider_person_id_value:=p_profile_json#>>'{providerPersonId,value}';
    if p_resolution not in('matched','not_found') or evidence_scope_value not in('search','profile_enrich','import')
      or full_name_value is null or p_profile_checksum!~'^[0-9a-f]{64}$' then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    -- Resolve the connection before the common sorted absent-identity locks.
    if provider_person_id_value is not null then
      select * into connection_record from app.provider_connections where provider='crust'
        and scope_type='global' and scope_key='global' for update;
      if connection_record.id is null then
        return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
      end if;
    end if;
    if linked_in_value is not null or provider_person_id_value is not null then
      perform private.lock_person_identity_subjects(
        connection_record.id,provider_person_id_value,linked_in_value);
    end if;
    if linked_in_value is not null then
      select * into network_identifier from app.person_identifiers where kind='linkedin_url'
        and provider_connection_id is null and normalized_value=linked_in_value for update;
    end if;
    if provider_person_id_value is not null then
      select * into provider_identifier from app.person_identifiers where kind='provider_person_id'
        and provider_connection_id=connection_record.id
        and normalized_value=provider_person_id_value for update;
    end if;
    if network_identifier.id is not null and provider_identifier.id is not null
      and network_identifier.person_id<>provider_identifier.person_id then
      p_resolution:='identity_conflict'; p_error_code:='identity_conflict'; p_profile_json:=null;
    else
      person_id_value:=coalesce(network_identifier.person_id,provider_identifier.person_id);
    end if;
  end if;
  if p_profile_json is not null then
    if person_id_value is null then
      person_id_value:=pg_catalog.gen_random_uuid();
      insert into app.people(id,full_name,current_headline,current_company_name,current_title)
      values(person_id_value,full_name_value,headline_value,company_value,title_value);
    else select * into person_record from app.people where id=person_id_value for update; end if;
    if linked_in_value is not null and network_identifier.id is null then
      insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,
        normalized_value,is_primary,first_seen_at,last_seen_at)
      values(person_id_value,'linkedin_url',null,linked_in_value,linked_in_value,true,
        pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp());
    end if;
    if provider_person_id_value is not null and provider_identifier.id is null then
      insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,
        normalized_value,is_primary,first_seen_at,last_seen_at)
      values(person_id_value,'provider_person_id',connection_record.id,provider_person_id_value,
        provider_person_id_value,true,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp());
    end if;
    insert into app.person_profile_snapshots(person_id,provider_connection_id,external_profile_id,
      profile_schema_version,full_name,current_headline,current_company_name,current_title,
      evidence_scope,profile_json,content_checksum,observed_at,source_import_row_id)
    values(person_id_value,case when evidence_scope_value='import' then null else connection_record.id end,
      case when evidence_scope_value='import' then null else provider_person_id_value end,
      1,full_name_value,headline_value,company_value,title_value,evidence_scope_value,
      p_profile_json,p_profile_checksum,pg_catalog.transaction_timestamp(),p_import_row_id)
    returning * into snapshot_record;
    snapshot_id_value:=snapshot_record.id;
    update app.people set current_profile_snapshot_id=snapshot_id_value,
      full_name=full_name_value,current_headline=coalesce(headline_value,current_headline),
      current_company_name=coalesce(company_value,current_company_name),
      current_title=coalesce(title_value,current_title),updated_at=pg_catalog.transaction_timestamp()
    where id=person_id_value;
    insert into app.candidate_import_profile_references(sourcing_run_id,import_row_id,
      row_revision_id,provider_rank,person_id,profile_snapshot_id)
    values(detail.sourcing_run_id,p_import_row_id,p_row_revision_id,row_record.row_number,
      person_id_value,snapshot_id_value);
    update app.import_rows set status='succeeded',person_id=person_id_value,
      processed_at=pg_catalog.transaction_timestamp() where id=p_import_row_id;
  else
    update app.import_rows set status='failed',error_code=coalesce(p_error_code,p_resolution),
      processed_at=pg_catalog.transaction_timestamp() where id=p_import_row_id;
  end if;
  insert into app.candidate_import_row_revisions(import_row_id,revision,normalized_json,
    resolution,error_code,selected_provider_person_id)
  values(p_import_row_id,next_revision,revision_record.normalized_json,p_resolution,
    case when p_resolution in('matched','not_found') then null else coalesce(p_error_code,p_resolution) end,
    provider_person_id_value);
  select pg_catalog.count(*) filter(where status='succeeded'),
    pg_catalog.count(*) filter(where status='failed'),
    pg_catalog.count(*) filter(where status='pending')
  into success_count,failed_count,pending_count from app.import_rows where import_id=p_import_id;
  update app.imports set succeeded_row_count=success_count,failed_row_count=failed_count
    where id=p_import_id;
  if pending_count=0 then
    update app.imports set status=case when success_count>0 then'succeeded'::app.work_status else'failed'::app.work_status end,
      completed_at=pg_catalog.transaction_timestamp(),
      error_summary=case when failed_count>0 then failed_count::text||' row(s) require repair' end
    where id=p_import_id;
    update app.job_runs set status='succeeded',claim_token=null,lease_expires_at=null,
      heartbeat_at=pg_catalog.transaction_timestamp(),completed_at=pg_catalog.transaction_timestamp(),
      output_summary_json=pg_catalog.jsonb_build_object('schemaVersion',1,
        'succeededRowCount',success_count,'failedRowCount',failed_count)
    where id=detail.job_run_id;
    run_status:=case when success_count>0 then'evaluating' else'failed' end;
    update app.sourcing_runs set status=run_status::app.run_status,
      returned_count=success_count,
      completed_at=case when success_count=0 then pg_catalog.transaction_timestamp() end,
      failure_code=case when success_count=0 then'import_requires_repair' end
    where id=detail.sourcing_run_id;
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled',
    'pendingCount',pending_count,'succeededCount',success_count,'failedCount',failed_count,
    'sourcingRunId',detail.sourcing_run_id);
exception when unique_violation or check_violation or invalid_text_representation then
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
end
$function$;

create or replace function private.load_sourcing_evaluation_delivery_page(
  p_sourcing_run_id uuid,
  p_expected_completion_revision bigint,
  p_after_work_item_id uuid,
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
  run_record app.sourcing_runs%rowtype;
  page_json jsonb;
  page_count integer;
  last_id uuid;
  has_more boolean;
begin
  if p_sourcing_run_id is null or p_expected_completion_revision is null
    or p_expected_completion_revision<1 or p_maximum_rows<>50
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id;
  if run_record.id is null or not (
    run_record.source='crust_search' or (
      run_record.source in ('candidate_csv','linkedin_url_import') and exists (
        select 1 from app.candidate_import_jobs import_job
        join app.imports import_row on import_row.id=import_job.import_id
          and import_row.sourcing_run_id=run_record.id
          and import_row.id=run_record.source_import_id
        join app.sourcing_run_jobs run_job on run_job.job_run_id=import_job.job_run_id
          and run_job.sourcing_run_id=run_record.id
        join app.job_runs job_row on job_row.id=import_job.job_run_id
          and job_row.correlation_id=p_correlation_id
        where import_job.sourcing_run_id=run_record.id
          and import_job.role_id=run_record.role_id
          and import_job.registered_at is not null
      )
    )
  ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','unavailable'
    );
  end if;
  if run_record.completion_revision<>p_expected_completion_revision then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if run_record.status in ('completed','failed','cancelled') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','terminal');
  end if;
  if run_record.status not in ('evaluating','partially_completed') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','unavailable'
    );
  end if;
  with page as (
    select work_row.id,work_row.role_id,work_row.work_generation,
      work_row.delivery_ordinal
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_id=p_sourcing_run_id
      and work_row.registered_completion_revision=run_record.completion_revision
      and work_row.status in ('awaiting_prompt','pending')
      and (p_after_work_item_id is null or work_row.id>p_after_work_item_id)
    order by work_row.id limit p_maximum_rows
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sourcingRunId',p_sourcing_run_id,'workItemId',page.id,
      'roleId',page.role_id,'generation',page.work_generation,
      'deliveryOrdinal',page.delivery_ordinal,
      'correlationId',p_correlation_id
    ) order by page.id),'[]'::jsonb),pg_catalog.count(*)::integer,
    (pg_catalog.array_agg(page.id order by page.id desc))[1]
  into page_json,page_count,last_id from page;
  has_more:=page_count=p_maximum_rows and exists(
    select 1 from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_id=p_sourcing_run_id
      and work_row.registered_completion_revision=run_record.completion_revision
      and work_row.status in ('awaiting_prompt','pending')
      and work_row.id>last_id
  );
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready',
    'completionRevision',run_record.completion_revision,
    'deliveries',page_json,
    'nextWorkItemId',case when has_more then last_id else null end
  );
end
$function$;

create or replace function private.reconcile_sourcing_run(
  p_sourcing_run_id uuid,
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
  detail_record app.sourcing_run_jobs%rowtype;
  counts jsonb;
  active_count integer;
  failure_count integer;
  search_failure_count integer:=0;
  unsurfaced_count integer;
  receipt_incomplete boolean;
  checksum_value text;
  now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_sourcing_run_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id;
  if run_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  perform 1 from app.companies company_row
  where company_row.id=(select role_row.company_id from app.roles role_row
    where role_row.id=run_record.role_id) for update;
  perform 1 from app.roles role_row where role_row.id=run_record.role_id
  for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id for update;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id for update;
  if detail_record.job_run_id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','unavailable'); end if;
  if run_record.source in ('candidate_csv','linkedin_url_import')
    and run_record.status in ('queued','running') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  perform 1 from app.sourcing_evaluation_work_items work_row
  where work_row.sourcing_run_id=p_sourcing_run_id order by work_row.id
  for update;
  counts:=private.sourcing_run_counts_snapshot(p_sourcing_run_id);
  active_count:=(counts#>>'{scoring,pending}')::integer
    +(counts#>>'{scoring,processing}')::integer;
  failure_count:=(counts#>>'{scoring,failed}')::integer
    +(counts#>>'{scoring,deadLettered}')::integer
    +(counts#>>'{scoring,cancelled}')::integer;
  select exists(
    select 1 from app.sourcing_search_receipts receipt_row
    where receipt_row.sourcing_run_id=p_sourcing_run_id
      and receipt_row.selected_for_ingestion
      and receipt_row.ingestion_state<>'completed'
  ) into receipt_incomplete;
  select case when exists(
    select 1
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=p_sourcing_run_id
      and attempt_row.endpoint='search'
      and attempt_row.generation=detail_record.work_generation
      and attempt_row.state in ('refused','unknown')
      and attempt_row.possible_dispatch_at is not null
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
      and not exists(
        select 1 from app.sourcing_search_replacement_authorizations auth_row
        where auth_row.sourcing_run_id=p_sourcing_run_id
      )
  ) then 1 else 0 end into search_failure_count;
  receipt_incomplete:=receipt_incomplete or exists(
    select 1
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=p_sourcing_run_id
      and attempt_row.endpoint='search'
      and attempt_row.generation=detail_record.work_generation
      and (
        attempt_row.state in ('reserved','calling')
        or (
          attempt_row.state in ('refused','unknown')
          and exists(
            select 1
            from app.sourcing_search_replacement_authorizations auth_row
            where auth_row.sourcing_run_id=p_sourcing_run_id
          )
        )
      )
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
  );
  -- Import work can be queued or between row settlement and surfacing when
  -- the shared cron reconciles it. Absence of a Search receipt is not proof
  -- that an import is finished.
  if run_record.source in ('candidate_csv','linkedin_url_import') then
    receipt_incomplete:=receipt_incomplete or not exists (
      select 1 from app.imports import_row
      join app.candidate_import_jobs import_job on import_job.import_id=import_row.id
        and import_job.sourcing_run_id=run_record.id
        and import_job.job_run_id=detail_record.job_run_id
      where import_row.id=run_record.source_import_id
        and import_row.sourcing_run_id=run_record.id
        and import_row.status in ('succeeded','failed','dead_lettered','cancelled')
    );
  end if;
  failure_count:=failure_count+search_failure_count;
  select pg_catalog.count(*)::integer into unsurfaced_count
  from app.sourcing_search_profile_references reference_row
  where reference_row.sourcing_run_id=p_sourcing_run_id
    and not exists(
      select 1 from app.sourcing_run_results result_row
      where result_row.sourcing_run_id=p_sourcing_run_id
        and result_row.person_id=reference_row.person_id
    );
  if run_record.source in ('candidate_csv','linkedin_url_import') then
    select unsurfaced_count+pg_catalog.count(*)::integer into unsurfaced_count
    from app.candidate_import_profile_references reference_row
    where reference_row.sourcing_run_id=p_sourcing_run_id
      and not exists (
        select 1 from app.sourcing_run_results result_row
        where result_row.sourcing_run_id=p_sourcing_run_id
          and result_row.person_id=reference_row.person_id
      );
  end if;
  update app.sourcing_runs run_row set
    returned_count=(counts->>'returned')::integer,
    net_new_count=(counts->>'eligible')::integer,
    qualified_count=(counts->>'qualified')::integer
  where run_row.id=p_sourcing_run_id;
  if run_record.status not in ('completed','failed','cancelled') then
    if not receipt_incomplete and unsurfaced_count=0 and active_count=0
      and failure_count=0 then
      update app.sourcing_runs run_row set status='completed',
        completed_at=now_value,failure_code=null,failure_detail=null
      where run_row.id=p_sourcing_run_id returning * into run_record;
      checksum_value:=private.insert_sourcing_run_completion_revision(
        run_record.id,'completed',null,
        case when (counts->>'qualified')::integer>0
          then 'worker_not_implemented' else 'no_eligible_signal' end
      );
    elsif not receipt_incomplete and unsurfaced_count=0 and active_count=0
      and failure_count>0 then
      update app.sourcing_runs run_row set status='partially_completed',
        completed_at=null,failure_code=case when search_failure_count>0
          then 'provider_timeout' else 'scoring_incomplete' end,
        failure_detail='Accepted results retained; missing work may be retried or closed.'
      where run_row.id=p_sourcing_run_id returning * into run_record;
    end if;
  else
    select completion_row.counts_checksum into checksum_value
    from app.sourcing_run_completion_revisions completion_row
    where completion_row.sourcing_run_id=p_sourcing_run_id
      and completion_row.completion_revision=run_record.completion_revision;
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','reconciled','sourcingRunId',run_record.id,
    'status',run_record.status,
    'completionRevision',run_record.completion_revision,
    'countsChecksum',checksum_value
  );
end
$function$;

reset search_path;


-- Imported completions cannot displace the latest Crust expansion basis.
-- Keep request, claim/confirmation and the Member workspace on the same source.
create or replace function private.strategy_expansion_basis_is_current(p_proposal_id uuid)
returns boolean
language sql
stable
set search_path=''
as $function$
  select exists (
    select 1
    from app.strategy_expansion_proposals proposal
    join app.sourcing_run_completion_revisions completion
      on completion.id=proposal.completion_revision_id
    join app.sourcing_runs run_row on run_row.id=proposal.triggering_run_id
    join app.strategies strategy_row on strategy_row.role_id=proposal.role_id
    join app.strategy_versions version_row on version_row.id=proposal.base_strategy_version_id
    join app.roles role_row on role_row.id=proposal.role_id
    join app.role_brains role_brain on role_brain.role_id=proposal.role_id
    join app.company_brains company_brain on company_brain.company_id=role_row.company_id
    where proposal.id=p_proposal_id and proposal.basis_invalidated_at is null
      and run_row.source='crust_search'::app.run_source
      and completion.sourcing_run_id=run_row.id
      and completion.terminal_status='completed'::app.run_status
      and completion.counts_checksum=proposal.counts_checksum
      and completion.completion_revision=proposal.completion_revision
      and run_row.strategy_version_id=proposal.base_strategy_version_id
      and run_row.role_brain_version_id=proposal.role_brain_version_id
      and run_row.company_brain_version_id=proposal.company_brain_version_id
      and not exists (
        select 1 from app.sourcing_run_completion_revisions newer
        join app.sourcing_runs newer_run on newer_run.id=newer.sourcing_run_id
        where newer.role_id=proposal.role_id
          and newer_run.source='crust_search'::app.run_source
          and row(newer.completed_at,newer.created_at,newer.id)>
            row(completion.completed_at,completion.created_at,completion.id)
      )
      and strategy_row.current_version_id=proposal.base_strategy_version_id
      and strategy_row.lock_version=proposal.base_strategy_lock_version
      and strategy_row.latest_approved_version_id=proposal.base_strategy_version_id
      and version_row.role_brain_version_id=proposal.role_brain_version_id
      and version_row.company_brain_version_id=proposal.company_brain_version_id
      and role_brain.current_version_id=proposal.role_brain_version_id
      and role_brain.latest_approved_version_id=proposal.role_brain_version_id
      and company_brain.current_version_id=proposal.company_brain_version_id
      and private.strategy_company_brain_version_is_ready(proposal.company_brain_version_id)
  )
$function$;

create or replace function private.request_strategy_expansion(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_sourcing_run_id uuid,p_completion_revision_id uuid,p_counts_checksum text,
  p_base_strategy_version_id uuid,p_strategy_root_lock_version bigint,
  p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_brain_version_record app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_brain_version_record app.company_brain_versions%rowtype;
  completion_record app.sourcing_run_completion_revisions%rowtype;
  run_record app.sourcing_runs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  existing app.strategy_expansion_proposals%rowtype;
  created_id uuid:=pg_catalog.gen_random_uuid();
  ai_id uuid:=pg_catalog.gen_random_uuid();
  outbox_id uuid:=pg_catalog.gen_random_uuid();
  coverage_limited boolean;
  explanation_value text;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_sourcing_run_id is null or p_completion_revision_id is null
    or p_counts_checksum!~'^[0-9a-f]{64}$' or p_base_strategy_version_id is null
    or p_strategy_root_lock_version is null or p_strategy_root_lock_version<0
    or p_idempotency_key is null or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into member_record from app.members member_row
    where member_row.id=p_actor_member_id and member_row.auth_user_id=p_actor_auth_user_id
      and member_row.status='active' for share;
  if member_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select * into role_record from app.roles role_row where role_row.id=p_role_id for update;
  if role_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_record from app.companies company_row where company_row.id=role_record.company_id for update;
  if role_record.status<>'active' or role_record.archived_at is not null
    or company_record.status<>'active' or company_record.archived_at is not null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  select * into strategy_record from app.strategies strategy_row
    where strategy_row.role_id=p_role_id and strategy_row.company_id=company_record.id for update;
  select * into version_record from app.strategy_versions version_row where version_row.id=p_base_strategy_version_id;
  select * into role_brain_record from app.role_brains brain_row
    where brain_row.role_id=p_role_id for share;
  select * into role_brain_version_record from app.role_brain_versions version_row
    where version_row.id=version_record.role_brain_version_id;
  select * into company_brain_record from app.company_brains brain_row
    where brain_row.company_id=company_record.id for share;
  select * into company_brain_version_record from app.company_brain_versions version_row
    where version_row.id=version_record.company_brain_version_id;
  select * into completion_record from app.sourcing_run_completion_revisions completion
    where completion.id=p_completion_revision_id and completion.sourcing_run_id=p_sourcing_run_id
      and completion.role_id=p_role_id for share;
  select * into run_record from app.sourcing_runs run_row
    where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id for share;
  if completion_record.id is null or run_record.id is null
    or run_record.source<>'crust_search'::app.run_source
    or completion_record.terminal_status<>'completed'::app.run_status
    or completion_record.counts_checksum<>p_counts_checksum
    or completion_record.scoring_pending_count<>0
    or completion_record.scoring_processing_count<>0
    or completion_record.expansion_trigger_status not in(
      'eligible','evidence_limited'
    )
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  if exists (
    select 1 from app.sourcing_run_completion_revisions newer
    join app.sourcing_runs newer_run on newer_run.id=newer.sourcing_run_id
    where newer.role_id=p_role_id
      and newer_run.source='crust_search'::app.run_source
      and row(newer.completed_at,newer.created_at,newer.id)>
        row(completion_record.completed_at,completion_record.created_at,completion_record.id)
  ) or strategy_record.current_version_id<>p_base_strategy_version_id
    or strategy_record.latest_approved_version_id<>p_base_strategy_version_id
    or strategy_record.lock_version<>p_strategy_root_lock_version
    or version_record.strategy_id is distinct from strategy_record.id
    or version_record.schema_version<>2 or version_record.filters_schema_version<>2
    or version_record.criteria_schema_version<>1
    or run_record.strategy_version_id is distinct from version_record.id
    or run_record.role_brain_version_id is distinct from version_record.role_brain_version_id
    or run_record.company_brain_version_id is distinct from version_record.company_brain_version_id
    or role_brain_record.current_version_id is distinct from version_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id is distinct from version_record.role_brain_version_id
    or role_brain_version_record.schema_version is distinct from 1
    or company_brain_record.current_version_id is distinct from version_record.company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(company_brain_version_record.id)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into existing from app.strategy_expansion_proposals proposal
    where proposal.requested_by_member_id=p_actor_member_id and proposal.role_id=p_role_id
      and proposal.request_idempotency_key=p_idempotency_key;
  if existing.id is not null then
    if existing.triggering_run_id<>p_sourcing_run_id
      or existing.completion_revision_id<>p_completion_revision_id
      or existing.counts_checksum<>p_counts_checksum
      or existing.base_strategy_version_id<>p_base_strategy_version_id
    then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'proposalId',existing.id,'outboxEventId',(
        select event_row.id from app.outbox_events event_row
        where event_row.aggregate_type='strategy_expansion'
          and event_row.aggregate_id=existing.id order by event_row.created_at limit 1
      ));
  end if;
  select * into existing from app.strategy_expansion_proposals proposal
    where proposal.triggering_run_id=p_sourcing_run_id
      and proposal.completion_revision_id=p_completion_revision_id
      and proposal.base_strategy_version_id=p_base_strategy_version_id;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'proposalId',existing.id,'outboxEventId',null);
  end if;
  coverage_limited:=completion_record.expansion_trigger_status='evidence_limited';
  if coverage_limited then
    explanation_value:=case when completion_record.eligible_count=0
      then 'No eligible evidence supports an automatic relaxation. Review safety and identity exclusions manually.'
      else 'Median positive-criterion evidence coverage is below 50%. Review limited evidence manually before changing Strategy.' end;
    insert into app.strategy_expansion_proposals(
      id,role_id,triggering_run_id,base_strategy_version_id,ai_run_id,
      proposed_diff_json,explanation,status,completion_revision_id,completion_revision,
      counts_checksum,base_strategy_lock_version,role_brain_version_id,
      company_brain_version_id,prompt_version_id,qualified_count,
      median_evidence_coverage,outcome,requested_by_member_id,
      request_idempotency_key,correlation_id
    ) values (
      created_id,p_role_id,p_sourcing_run_id,p_base_strategy_version_id,null,
      '{}'::jsonb,explanation_value,'evidence_limited',completion_record.id,
      completion_record.completion_revision,p_counts_checksum,strategy_record.lock_version,
      version_record.role_brain_version_id,version_record.company_brain_version_id,null,
      completion_record.historically_qualified_count,
      completion_record.median_evidence_coverage,'evidence_limited',member_record.id,
      p_idempotency_key,p_correlation_id
    );
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','evidence_limited','proposalId',created_id);
  end if;
  select * into prompt_record from app.ai_prompt_versions prompt
    where prompt.capability='strategy_expansion' and prompt.activated_at is not null
      and prompt.retired_at is null order by prompt.version_number desc limit 1;
  if prompt_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  insert into app.ai_runs(
    id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json
  ) values (
    ai_id,'strategy_expansion',prompt_record.id,prompt_record.provider,prompt_record.model_default,
    'pending','strategy-expansion:'||created_id::text||':generation:1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'proposalId',created_id,'roleId',p_role_id,
      'sourcingRunId',p_sourcing_run_id,'completionRevisionId',completion_record.id,
      'countsChecksum',p_counts_checksum,'strategyVersionId',version_record.id,
      'roleBrainVersionId',version_record.role_brain_version_id,
      'companyBrainVersionId',version_record.company_brain_version_id,
      'aggregates',pg_catalog.jsonb_build_object(
        'returnedCount',completion_record.returned_count,
        'eligibleCount',completion_record.eligible_count,
        'qualifiedCount',completion_record.historically_qualified_count,
        'tier1Count',completion_record.tier_1_count,'tier2Count',completion_record.tier_2_count,
        'tier3Count',completion_record.tier_3_count,
        'excludedDuplicateCount',completion_record.excluded_duplicate_count,
        'excludedIdentityConflictCount',completion_record.excluded_identity_conflict_count,
        'excludedRecentContactCount',completion_record.excluded_recent_contact_count,
        'excludedSuppressedCount',completion_record.excluded_suppressed_count,
        'medianEvidenceCoverage',completion_record.median_evidence_coverage
      )
    )
  );
  insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,content_checksum,source_label)
  values
    (ai_id,0,'sourcing_completion',completion_record.id,completion_record.counts_checksum,'completion_counts'),
    (ai_id,1,'strategy_version',version_record.id,version_record.content_checksum,'strategy'),
    (ai_id,2,'role_brain_version',version_record.role_brain_version_id,
      role_brain_version_record.content_checksum,'role_brain'),
    (ai_id,3,'company_brain_version',version_record.company_brain_version_id,
      company_brain_version_record.content_checksum,'company_brain');
  insert into app.strategy_expansion_proposals(
    id,role_id,triggering_run_id,base_strategy_version_id,ai_run_id,
    proposed_diff_json,explanation,status,completion_revision_id,completion_revision,
    counts_checksum,base_strategy_lock_version,role_brain_version_id,
    company_brain_version_id,prompt_version_id,qualified_count,
    median_evidence_coverage,outcome,requested_by_member_id,
    request_idempotency_key,correlation_id
  ) values (
    created_id,p_role_id,p_sourcing_run_id,p_base_strategy_version_id,ai_id,
    '{}'::jsonb,'Generating a bounded expansion proposal.','generating',
    completion_record.id,completion_record.completion_revision,p_counts_checksum,
    strategy_record.lock_version,version_record.role_brain_version_id,
    version_record.company_brain_version_id,prompt_record.id,
    completion_record.historically_qualified_count,
    completion_record.median_evidence_coverage,'pending_generation',member_record.id,
    p_idempotency_key,p_correlation_id
  );
  insert into app.outbox_events(
    id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,
    idempotency_key,correlation_id,causation_id
  ) values (
    outbox_id,'strategy_expansion',created_id,
    'provena/strategy-expansion.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',created_id,'outboxEventId',outbox_id,
      'companyId',company_record.id,'roleId',p_role_id,'candidacyId',null,
      'correlationId',p_correlation_id,'causationId',null
    ),1,'strategy-expansion:'||created_id::text||':generation:1',p_correlation_id,null
  );
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','queued',
    'proposalId',created_id,'outboxEventId',outbox_id);
end
$function$;

create or replace function private.load_strategy_expansion_workspace(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype; completion app.sourcing_run_completion_revisions%rowtype;
  version_record app.strategy_versions%rowtype; role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  run_record app.sourcing_runs%rowtype; reason_value text:='no_completed_run'; eligible_value boolean:=false;
  proposal_values jsonb;
begin
  select * into member_record from app.members row_value where row_value.id=p_actor_member_id
    and row_value.auth_user_id=p_actor_auth_user_id and row_value.status='active';
  if member_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_record from app.roles row_value where row_value.id=p_role_id;
  if role_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_record from app.companies row_value where row_value.id=role_record.company_id;
  select * into strategy_record from app.strategies row_value where row_value.role_id=p_role_id;
  select * into version_record from app.strategy_versions row_value
    where row_value.id=strategy_record.current_version_id and row_value.strategy_id=strategy_record.id;
  select * into role_brain_record from app.role_brains row_value where row_value.role_id=p_role_id;
  select * into company_brain_record from app.company_brains row_value
    where row_value.company_id=role_record.company_id;
  select completion_row.* into completion from app.sourcing_run_completion_revisions completion_row
    join app.sourcing_runs completion_run on completion_run.id=completion_row.sourcing_run_id
    where completion_row.role_id=p_role_id
      and completion_run.source='crust_search'::app.run_source
    order by completion_row.completed_at desc,completion_row.created_at desc,completion_row.id desc limit 1;
  if completion.id is not null then select * into run_record from app.sourcing_runs where id=completion.sourcing_run_id; end if;
  if completion.id is not null then
    reason_value:=case
      when completion.expansion_trigger_status='eligible'
        and (role_record.status<>'active' or role_record.archived_at is not null
          or company_record.status<>'active' or company_record.archived_at is not null
          or strategy_record.current_version_id is null
          or strategy_record.latest_approved_version_id<>strategy_record.current_version_id
          or run_record.strategy_version_id is distinct from strategy_record.current_version_id
          or run_record.role_brain_version_id is distinct from version_record.role_brain_version_id
          or run_record.company_brain_version_id is distinct from version_record.company_brain_version_id
          or role_brain_record.current_version_id is distinct from version_record.role_brain_version_id
          or role_brain_record.latest_approved_version_id is distinct from version_record.role_brain_version_id
          or company_brain_record.current_version_id is distinct from version_record.company_brain_version_id
          or not private.strategy_company_brain_version_is_ready(company_brain_record.current_version_id))
        then 'strategy_not_ready'
      else completion.expansion_unavailable_reason end;
    eligible_value:=reason_value='ready';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'proposalId',proposal.id,'completionRevisionId',proposal.completion_revision_id,
      'countsChecksum',proposal.counts_checksum,'baseStrategyVersionId',proposal.base_strategy_version_id,
      'baseState',case when base_version.filters_schema_version=2 then pg_catalog.jsonb_build_object(
        'filters',base_version.filters_json,
        'criteria',private.strategy_criteria_json_from_rows(base_version.id)) else null end,
      'changedBlocks',coalesce(proposal.proposed_diff_json->'changedBlocks','[]'::jsonb),
      'qualifiedCount',proposal.qualified_count,'outcome',proposal.outcome,
      'status',case proposal.status when 'generating' then 'generating' when 'confirmed' then 'confirmed'
        when 'edited' then 'edited' when 'rejected' then 'rejected' when 'stale' then 'stale'
        when 'no_change' then 'no_change' when 'failed' then 'failed'
        when 'evidence_limited' then 'evidence_limited' else 'pending' end,
      'proposalChecksum',proposal.proposal_checksum,
      'afterState',case when proposal.outcome in ('proposed_change','no_change')
        then proposal.proposed_diff_json->'afterState' else null end,
      'explanation',proposal.explanation,'warnings',proposal.warnings_json,
      'firmConstraintWarning',exists(select 1 from pg_catalog.jsonb_array_elements(proposal.warnings_json) warning(value)
        where warning.value->>'code'='firm_constraint_changed'),
      'resultStrategyVersionId',proposal.result_strategy_version_id,
      'createdAt',pg_catalog.to_char(proposal.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) order by proposal.created_at desc,proposal.id desc),'[]'::jsonb) into proposal_values
    from (select * from app.strategy_expansion_proposals row_value where row_value.role_id=p_role_id
      order by row_value.created_at desc,row_value.id desc limit 20) proposal
    left join app.strategy_versions base_version on base_version.id=proposal.base_strategy_version_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','workspace',
    pg_catalog.jsonb_build_object('schemaVersion',1,'eligible',eligible_value,'reason',reason_value,
      'currentStrategyVersionId',strategy_record.current_version_id,
      'strategyRootLockVersion',strategy_record.lock_version,
      'latestCompletion',case when completion.id is null then null else pg_catalog.jsonb_build_object(
        'completionRevisionId',completion.id,'sourcingRunId',completion.sourcing_run_id,
        'countsChecksum',completion.counts_checksum,
        'qualifiedCount',completion.historically_qualified_count,
        'medianEvidenceCoverage',completion.median_evidence_coverage) end,
      'proposals',proposal_values));
end
$function$;

-- Expansion versions share the Strategy reader's explicit usage contract.
-- Counts supplied by a settled result are reported; an absent pair is unknown.
do $expansion_usage$
declare
  definition text;
  marker text := 'total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,';
  replacement text := 'total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,
      usage_measurement_status=case when p_input_tokens is null or p_output_tokens is null then ''unknown'' else ''reported'' end,';
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.settle_strategy_expansion(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid)'::regprocedure
  );
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,marker,'')))<>3*pg_catalog.length(marker) then
    raise exception 'A5 expansion usage settlement marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);
end
$expansion_usage$;

reset role;
commit;
