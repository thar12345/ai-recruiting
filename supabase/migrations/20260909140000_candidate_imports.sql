-- A5-11: persist reviewed candidate imports and feed accepted evidence through
-- the existing sourcing safety/scoring surface. Provider admission remains
-- closed until the URL lookup cardinality/cost contract is proven.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('candidate-imports','candidate-imports',false,1048576,array['text/csv']::text[])
on conflict(id) do update set name=excluded.name,public=false,
  file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260909140000','20260908022000',null);

alter table app.job_runs
  drop constraint job_runs_trigger_kind_check,
  add constraint job_runs_trigger_kind_check check(
    trigger_kind is null or trigger_kind in(
      'initial','manual_initial_retry','legacy_start','scheduled_refresh',
      'manual_refresh','manual_legacy_reresearch','strategy_initial',
      'strategy_regeneration','strategy_manual_retry','strategy_agent_message',
      'strategy_agent_manual_retry','sourcing_run_initial','candidate_import_initial'
    )
  ),
  add constraint job_runs_candidate_import_shape_check check(
    job_type<>'execute-candidate-import-v1' or(
      workload_lane='bulk' and subject_type='candidate_import'
      and attempt_number=1 and trigger_kind='candidate_import_initial'
      and input_json=pg_catalog.jsonb_build_object('importId',subject_id)
      and workflow_outbox_event_id is not null
    )
  );

alter table app.imports
  add column sourcing_run_id uuid,
  add column input_checksum text,
  add column selection_checksum text,
  add column idempotency_key uuid,
  add column correlation_id uuid,
  add column url_lookup_release_blocked boolean not null default true,
  add constraint imports_candidate_shape_check check(
    type='do_not_contact_csv' or(
      role_id is not null
      and input_checksum~'^[0-9a-f]{64}$'
      and selection_checksum~'^[0-9a-f]{64}$'
      and idempotency_key is not null and correlation_id is not null
      and row_count between 1 and 50 and url_lookup_release_blocked
    )
  ),
  add constraint imports_sourcing_run_fkey foreign key(sourcing_run_id)
    references app.sourcing_runs(id) on delete restrict deferrable initially deferred;

create unique index imports_role_idempotency_key
  on app.imports(role_id,idempotency_key) where idempotency_key is not null;

create table app.candidate_import_row_revisions(
  id uuid primary key default pg_catalog.gen_random_uuid(),
  import_row_id uuid not null references app.import_rows(id) on delete restrict,
  revision integer not null,
  normalized_json jsonb not null,
  resolution text not null,
  error_code text,
  selected_provider_person_id text,
  created_by_member_id uuid references app.members(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidate_import_row_revisions_row_revision_key
    unique(import_row_id,revision),
  constraint candidate_import_row_revisions_id_row_key unique(id,import_row_id),
  constraint candidate_import_row_revisions_revision_check check(revision>0),
  constraint candidate_import_row_revisions_resolution_check check(
    resolution in('pending','matched','ambiguous','not_found','redacted',
      'needs_information','provider_unavailable','identity_conflict','completed')
  ),
  constraint candidate_import_row_revisions_error_check check(
    (error_code is null or error_code~'^[a-z][a-z0-9_]{0,79}$')
    and((resolution in('pending','matched','not_found','completed') and error_code is null)
      or resolution not in('pending','matched','not_found','completed'))
  ),
  constraint candidate_import_row_revisions_provider_id_check check(
    selected_provider_person_id is null
    or selected_provider_person_id~'^[A-Za-z0-9._:-]{1,200}$'
  )
);
create index candidate_import_row_revisions_row_created_idx
  on app.candidate_import_row_revisions(import_row_id,revision desc);

create table app.candidate_import_lookup_receipts(
  id uuid primary key default pg_catalog.gen_random_uuid(),
  import_row_id uuid not null references app.import_rows(id) on delete restrict,
  row_revision_id uuid not null,
  attempt_number integer not null,
  endpoint text not null,
  outcome text not null,
  request_hash text not null,
  request_cardinality integer not null,
  maximum_credits_milli bigint not null,
  provider_dispatched boolean not null,
  total_count integer,
  cursor_state text,
  evidence_json jsonb,
  evidence_checksum text,
  provider_request_id text,
  credits_used_milli bigint,
  usage_outcome text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidate_import_lookup_receipts_revision_fkey
    foreign key(row_revision_id,import_row_id)
    references app.candidate_import_row_revisions(id,import_row_id) on delete restrict,
  constraint candidate_import_lookup_receipts_attempt_key
    unique(import_row_id,attempt_number),
  constraint candidate_import_lookup_receipts_attempt_check check(attempt_number between 1 and 2),
  constraint candidate_import_lookup_receipts_endpoint_check check(endpoint in('search','profile')),
  constraint candidate_import_lookup_receipts_outcome_check check(outcome in(
    'matched','ambiguous','not_found','redacted','provider_unavailable',
    'provider_timeout','provider_refused','identity_conflict','needs_information')),
  constraint candidate_import_lookup_receipts_hash_check check(request_hash~'^[0-9a-f]{64}$'),
  constraint candidate_import_lookup_receipts_cardinality_check check(request_cardinality between 1 and 2),
  constraint candidate_import_lookup_receipts_request_shape_check check(
    (endpoint='search' and request_cardinality=2 and maximum_credits_milli=60)
    or(endpoint='profile' and request_cardinality=1 and maximum_credits_milli=0
      and not provider_dispatched)
  ),
  constraint candidate_import_lookup_receipts_credit_check check(
    maximum_credits_milli between 0 and 9007199254740991
    and(credits_used_milli is null or credits_used_milli between 0 and 9007199254740991)),
  constraint candidate_import_lookup_receipts_usage_check check(
    (not provider_dispatched and usage_outcome='not_dispatched' and credits_used_milli is null)
    or(provider_dispatched and usage_outcome in('known','unknown'))),
  constraint candidate_import_lookup_receipts_evidence_check check(
    (evidence_json is null and evidence_checksum is null)
    or(evidence_json is not null and evidence_checksum~'^[0-9a-f]{64}$')),
  constraint candidate_import_lookup_receipts_total_check check(total_count is null or total_count>=0),
  constraint candidate_import_lookup_receipts_cursor_check check(
    cursor_state is null or cursor_state in('more_available','provider_exhausted','unreported'))
);

create table app.candidate_import_profile_references(
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null references app.sourcing_runs(id) on delete restrict,
  import_row_id uuid not null references app.import_rows(id) on delete restrict,
  row_revision_id uuid not null,
  provider_rank integer not null,
  person_id uuid not null references app.people(id) on delete restrict,
  profile_snapshot_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidate_import_profile_references_revision_fkey
    foreign key(row_revision_id,import_row_id)
    references app.candidate_import_row_revisions(id,import_row_id) on delete restrict,
  constraint candidate_import_profile_references_snapshot_fkey
    foreign key(profile_snapshot_id,person_id)
    references app.person_profile_snapshots(id,person_id) on delete restrict,
  constraint candidate_import_profile_references_row_key unique(import_row_id),
  constraint candidate_import_profile_references_run_person_key unique(sourcing_run_id,person_id),
  constraint candidate_import_profile_references_rank_key unique(sourcing_run_id,provider_rank),
  constraint candidate_import_profile_references_rank_check check(provider_rank between 1 and 51)
);

create table app.candidate_import_jobs(
  job_run_id uuid primary key references app.job_runs(id) on delete restrict,
  import_id uuid not null unique references app.imports(id) on delete restrict,
  sourcing_run_id uuid not null unique references app.sourcing_runs(id) on delete restrict,
  role_id uuid not null references app.roles(id) on delete restrict,
  company_id uuid not null references app.companies(id) on delete restrict,
  initial_outbox_event_id uuid not null unique references app.outbox_events(id) on delete restrict,
  work_generation bigint not null default 1,
  registered_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidate_import_jobs_generation_check check(work_generation between 1 and 9007199254740991)
);

create function private.guard_candidate_import_history()
returns trigger language plpgsql set search_path='' as $function$
begin
  raise exception using errcode='55000',message='Candidate import evidence is immutable.';
end
$function$;

create function private.repair_candidate_import_row(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_import_id uuid,p_import_row_id uuid,p_expected_revision integer,
  p_normalized jsonb,p_reason text,p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype;
  import_record app.imports%rowtype; row_record app.import_rows%rowtype;
  revision_record app.candidate_import_row_revisions%rowtype;
  detail app.candidate_import_jobs%rowtype; job app.job_runs%rowtype;
  claim app.idempotency_records%rowtype; request_hash_value text;
  outbox_id_value uuid:=pg_catalog.gen_random_uuid(); next_generation bigint;
  response jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_import_id is null or p_import_row_id is null
    or p_expected_revision is null or p_expected_revision<1
    or not private.candidate_import_normalized_row_valid(p_normalized)
    or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 1000
    or p_idempotency_key is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end if;
  select * into member_record from app.members where id=p_actor_member_id
    and auth_user_id=p_actor_auth_user_id and status='active' for share;
  if member_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select * into role_record from app.roles where id=p_role_id for update;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into import_record from app.imports where id=p_import_id
    and role_id=p_role_id and type in('candidate_csv','linkedin_urls') for update;
  select * into row_record from app.import_rows where id=p_import_row_id
    and import_id=p_import_id for update;
  select candidate.* into revision_record from app.candidate_import_row_revisions candidate
    where candidate.import_row_id=p_import_row_id order by candidate.revision desc limit 1;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id for update;
  select * into job from app.job_runs where id=detail.job_run_id for update;
  if import_record.id is null or row_record.id is null or revision_record.id is null
    or detail.import_id is null or job.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  request_hash_value:=private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object('schemaVersion',1,'roleId',p_role_id,'importId',p_import_id,
      'importRowId',p_import_row_id,'expectedRevision',p_expected_revision,
      'normalized',p_normalized,'reason',pg_catalog.btrim(p_reason))
  ));
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
  values('candidate.import.repair:'||p_actor_member_id::text||':'||p_import_row_id::text,
    p_idempotency_key::text,request_hash_value,'processing',pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp()+interval '7 days') on conflict(scope,idempotency_key) do nothing;
  select * into claim from app.idempotency_records
    where scope='candidate.import.repair:'||p_actor_member_id::text||':'||p_import_row_id::text
      and idempotency_key=p_idempotency_key::text for update;
  if claim.request_hash<>request_hash_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','idempotency_conflict');
  end if;
  if claim.status='completed' then return claim.response_json; end if;
  if revision_record.revision<>p_expected_revision or row_record.status<>'failed'
    or revision_record.resolution not in('ambiguous','needs_information','provider_unavailable','identity_conflict')
    or exists(select 1 from app.candidate_import_profile_references reference_row
      where reference_row.import_row_id=p_import_row_id)
    or exists(select 1 from app.sourcing_run_results result_row
      where result_row.sourcing_run_id=detail.sourcing_run_id and result_row.person_id=row_record.person_id)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  if role_record.status<>'active' or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  next_generation:=detail.work_generation+1;
  if next_generation>2 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','retry_exhausted');
  end if;
  insert into app.candidate_import_row_revisions(import_row_id,revision,normalized_json,
    resolution,created_by_member_id)
  values(p_import_row_id,revision_record.revision+1,p_normalized,'pending',p_actor_member_id);
  update app.import_rows set normalized_json=p_normalized,status='pending',error_code=null,
    processed_at=null where id=p_import_row_id;
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,causation_id,status)
  values(outbox_id_value,'candidate_import',p_import_id,
    'provena/candidate-import.execute.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',outbox_id_value,
      'recordId',p_import_id,'companyId',detail.company_id,'roleId',p_role_id,
      'candidacyId',null,'correlationId',p_correlation_id,
      'causationId',detail.initial_outbox_event_id),1,
    'candidate-import:'||p_import_id::text||':generation:'||next_generation::text,
    p_correlation_id,detail.initial_outbox_event_id,'pending');
  update app.candidate_import_jobs set work_generation=next_generation,
    registered_at=null where import_id=p_import_id;
  update app.job_runs set status='pending',inngest_run_id=null,started_at=null,
    heartbeat_at=null,completed_at=null,error_code=null,error_detail=null,
    output_summary_json=null,workflow_outbox_event_id=outbox_id_value,
    correlation_id=p_correlation_id where id=detail.job_run_id;
  update app.imports set status='pending',completed_at=null,error_summary=null,
    succeeded_row_count=(select pg_catalog.count(*) from app.import_rows candidate
      where candidate.import_id=p_import_id and candidate.status='succeeded'),
    failed_row_count=(select pg_catalog.count(*) from app.import_rows candidate
      where candidate.import_id=p_import_id and candidate.status='failed')
    where id=p_import_id;
  update app.sourcing_runs set status='queued',completed_at=null,failure_code=null,
    failure_detail=null where id=detail.sourcing_run_id;
  response:=pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','queued',
    'importId',p_import_id,'importRowId',p_import_row_id,
    'revision',revision_record.revision+1,'generation',next_generation);
  update app.idempotency_records set status='completed',resource_type='candidate_import_row',
    resource_id=p_import_row_id,response_json=response,completed_at=pg_catalog.transaction_timestamp()
    where id=claim.id;
  return response;
exception when unique_violation or check_violation or invalid_text_representation then
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
end
$function$;

create function private.surface_candidate_import_results(
  p_import_id uuid,p_expected_generation bigint,p_maximum_rows integer,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  detail app.candidate_import_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype; company_record app.companies%rowtype;
  reference_record app.candidate_import_profile_references%rowtype;
  existing_candidacy app.candidacies%rowtype; opened record; safety_subject record;
  selected_people uuid[]; result_id_value uuid; check_id_value uuid;
  work_id_value uuid; suppression_id_value uuid; recent_message_id_value uuid;
  eligibility_value text; exclusion_reason_value text; candidacy_id_value uuid;
  state_event_id_value uuid; advanced_count_value integer:=0;
  remaining_count_value integer; eligible_count_value integer; excluded_count_value integer;
  evaluation_work_count_value integer; now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_import_id is null or p_expected_generation is null or p_expected_generation<1
    or p_maximum_rows not between 1 and 50 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id;
  if detail.import_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into company_record from app.companies where id=detail.company_id for update;
  select * into role_record from app.roles where id=detail.role_id
    and company_id=detail.company_id for update;
  select * into run_record from app.sourcing_runs where id=detail.sourcing_run_id
    and role_id=detail.role_id for update;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id for update;
  if company_record.status<>'active' or role_record.status<>'active'
    or role_record.archived_at is not null or run_record.status<>'evaluating' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  if detail.work_generation<>p_expected_generation or not exists(
    select 1 from app.job_runs where id=detail.job_run_id and correlation_id=p_correlation_id
  ) then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select pg_catalog.array_agg(candidate.person_id order by candidate.person_id) into selected_people
  from(select distinct reference_row.person_id
    from app.candidate_import_profile_references reference_row
    where reference_row.sourcing_run_id=run_record.id and not exists(
      select 1 from app.sourcing_run_results result_row
      where result_row.sourcing_run_id=run_record.id and result_row.person_id=reference_row.person_id)
    order by reference_row.person_id limit p_maximum_rows) candidate;
  if pg_catalog.cardinality(selected_people)>0 then
    perform 1 from app.people where id=any(selected_people) order by id for no key update;
    for safety_subject in
      select 'person'::text kind,person_id::text key from pg_catalog.unnest(selected_people) people(person_id)
      union select actual.kind,actual.normalized_value from pg_catalog.unnest(selected_people) people(person_id)
        cross join lateral private.person_contact_identifiers(person_id) actual order by kind,key
    loop
      insert into app.contact_safety_subjects(company_id,subject_kind,subject_key)
      values(company_record.id,safety_subject.kind,safety_subject.key)
      on conflict(company_id,subject_kind,subject_key) do nothing;
      perform 1 from app.contact_safety_subjects where company_id=company_record.id
        and subject_kind=safety_subject.kind and subject_key=safety_subject.key for update;
    end loop;
    perform 1 from app.candidacies where role_id=role_record.id and person_id=any(selected_people)
      order by id for update;
  end if;
  for reference_record in select reference_row.*
    from app.candidate_import_profile_references reference_row
    where reference_row.sourcing_run_id=run_record.id
      and reference_row.person_id=any(coalesce(selected_people,array[]::uuid[]))
      and not exists(select 1 from app.sourcing_run_results result_row
        where result_row.sourcing_run_id=run_record.id and result_row.person_id=reference_row.person_id)
    order by reference_row.provider_rank,reference_row.id for update
  loop
    advanced_count_value:=advanced_count_value+1; result_id_value:=pg_catalog.gen_random_uuid();
    check_id_value:=pg_catalog.gen_random_uuid(); candidacy_id_value:=null; state_event_id_value:=null;
    select * into existing_candidacy from app.candidacies
      where role_id=role_record.id and person_id=reference_record.person_id for update;
    suppression_id_value:=private.find_person_suppression(company_record.id,reference_record.person_id);
    recent_message_id_value:=private.find_recent_sourcing_contact(
      company_record.id,reference_record.person_id,role_record.id,now_value);
    if existing_candidacy.id is not null then
      eligibility_value:='duplicate'; exclusion_reason_value:='existing_candidacy';
    elsif suppression_id_value is not null then
      eligibility_value:='suppressed'; exclusion_reason_value:='company_suppressed';
    elsif recent_message_id_value is not null then
      eligibility_value:='recent_contact'; exclusion_reason_value:='recent_contact_other_role';
    else
      select * into opened from private.open_candidacy(role_record.id,reference_record.person_id,
        'system',null,null,null,null,'sourcing_run_result',result_id_value,now_value,p_correlation_id,
        pg_catalog.jsonb_build_object('schemaVersion',1,'sourcingRunId',run_record.id,
          'sourcingRunResultId',result_id_value));
      if opened.outcome='opened' then
        eligibility_value:='eligible'; exclusion_reason_value:=null;
        candidacy_id_value:=opened.candidacy_id; state_event_id_value:=opened.state_event_id;
      elsif opened.outcome='already_open' then
        eligibility_value:='duplicate'; exclusion_reason_value:='existing_candidacy';
      else raise exception using errcode='23514',message='Imported result could not open its Candidacy.';
      end if;
    end if;
    insert into app.sourcing_run_results(id,sourcing_run_id,role_id,strategy_version_id,
      person_id,candidacy_id,profile_snapshot_id,provider_rank,is_net_new,eligibility,
      exclusion_reason,review_disposition,created_at)
    values(result_id_value,run_record.id,role_record.id,run_record.strategy_version_id,
      reference_record.person_id,candidacy_id_value,reference_record.profile_snapshot_id,
      reference_record.provider_rank,eligibility_value='eligible',eligibility_value,
      exclusion_reason_value,case when eligibility_value='eligible' then'pending' else'not_reviewable' end,
      now_value) on conflict(sourcing_run_id,person_id) do nothing;
    if not found then continue; end if;
    insert into app.contact_safety_checks(id,company_id,person_id,candidacy_id,role_id,phase,
      matched_suppression_id,recent_contact_message_id,contact_window_days,outcome,
      checked_identifier_hashes_json,checked_at,correlation_id,sourcing_run_result_id)
    values(check_id_value,company_record.id,reference_record.person_id,candidacy_id_value,
      role_record.id,'surface',suppression_id_value,recent_message_id_value,90,
      case when suppression_id_value is null and recent_message_id_value is null then'allowed' else'blocked' end,
      private.sourcing_surface_identifier_hashes(reference_record.person_id),now_value,
      p_correlation_id,result_id_value);
    update app.sourcing_run_results set contact_safety_check_id=check_id_value where id=result_id_value;
    update app.import_rows set candidacy_id=candidacy_id_value,suppression_id=suppression_id_value
      where id=reference_record.import_row_id;
    if eligibility_value='eligible' then
      work_id_value:=private.register_sourcing_evaluation_work(result_id_value,check_id_value,p_correlation_id);
      if work_id_value is null or state_event_id_value is null then
        raise exception using errcode='23514',message='Imported result is missing atomic work or event.';
      end if;
    end if;
  end loop;
  select pg_catalog.count(*)::integer into remaining_count_value
  from app.candidate_import_profile_references reference_row
  where reference_row.sourcing_run_id=run_record.id and not exists(
    select 1 from app.sourcing_run_results result_row
    where result_row.sourcing_run_id=run_record.id and result_row.person_id=reference_row.person_id);
  select pg_catalog.count(*) filter(where eligibility='eligible')::integer,
    pg_catalog.count(*) filter(where eligibility<>'eligible')::integer
  into eligible_count_value,excluded_count_value from app.sourcing_run_results
  where sourcing_run_id=run_record.id;
  select pg_catalog.count(*)::integer into evaluation_work_count_value
  from app.sourcing_evaluation_work_items where sourcing_run_id=run_record.id;
  update app.sourcing_runs set net_new_count=eligible_count_value where id=run_record.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,
    'outcome',case when remaining_count_value=0 then'completed' else'advanced' end,
    'sourcingRunId',run_record.id,'advancedCount',advanced_count_value,
    'remainingCount',remaining_count_value,'eligibleCount',eligible_count_value,
    'excludedCount',excluded_count_value,'evaluationWorkCount',evaluation_work_count_value,
    'completionRevision',run_record.completion_revision);
end
$function$;

create function private.load_candidate_import_workspace(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid
)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare role_record app.roles%rowtype; imports_json jsonb;
begin
  perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id
    and status='active';
  if not found then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_record from app.roles where id=p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',selected.id,'source',selected.type,'runId',selected.sourcing_run_id,
    'status',selected.status,'rowCount',selected.row_count,
    'succeededRowCount',selected.succeeded_row_count,'failedRowCount',selected.failed_row_count,
    'createdAt',selected.created_at,'completedAt',selected.completed_at,
    'rows',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',row_row.id,'rowNumber',row_row.row_number,'revision',revision_row.revision,
      'normalized',revision_row.normalized_json,'resolution',revision_row.resolution,
      'errorCode',revision_row.error_code,'personId',row_row.person_id,
      'candidacyId',row_row.candidacy_id) order by row_row.row_number)
      from app.import_rows row_row join lateral(
        select candidate.* from app.candidate_import_row_revisions candidate
        where candidate.import_row_id=row_row.id order by candidate.revision desc limit 1
      ) revision_row on true where row_row.import_id=selected.id),'[]'::jsonb)
  ) order by selected.created_at desc,selected.id),'[]'::jsonb) into imports_json
  from(select import_row.* from app.imports import_row where import_row.role_id=p_role_id
    and import_row.type in('candidate_csv','linkedin_urls')
    order by import_row.created_at desc,import_row.id limit 20) selected;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','workspace',
    pg_catalog.jsonb_build_object('schemaVersion',1,'companyId',role_record.company_id,
      'roleId',p_role_id,'urlLookupReleaseBlocked',true,'imports',imports_json));
end
$function$;

alter table app.candidate_import_row_revisions enable row level security;
alter table app.candidate_import_row_revisions force row level security;
alter table app.candidate_import_lookup_receipts enable row level security;
alter table app.candidate_import_lookup_receipts force row level security;
alter table app.candidate_import_profile_references enable row level security;
alter table app.candidate_import_profile_references force row level security;
alter table app.candidate_import_jobs enable row level security;
alter table app.candidate_import_jobs force row level security;

revoke all privileges on table app.candidate_import_row_revisions,
  app.candidate_import_lookup_receipts,app.candidate_import_profile_references,
  app.candidate_import_jobs
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant select on table app.candidate_import_row_revisions,
  app.candidate_import_lookup_receipts,app.candidate_import_profile_references,
  app.candidate_import_jobs to provena_backup;
create policy candidate_import_row_revisions_backup_select on app.candidate_import_row_revisions
  for select to provena_backup using(true);
create policy candidate_import_lookup_receipts_backup_select on app.candidate_import_lookup_receipts
  for select to provena_backup using(true);
create policy candidate_import_profile_references_backup_select on app.candidate_import_profile_references
  for select to provena_backup using(true);
create policy candidate_import_jobs_backup_select on app.candidate_import_jobs
  for select to provena_backup using(true);

comment on table app.candidate_import_lookup_receipts is
  'Immutable, bounded lookup evidence. Provider failure and cardinality are retained distinctly from not-found.';
comment on column app.imports.url_lookup_release_blocked is
  'True until the real /person/enrich total-match and cost bound is proven; this release does not dispatch URL lookup.';

create function private.enforce_candidate_import_run_link()
returns trigger language plpgsql set search_path='' as $function$
begin
  if new.type in('candidate_csv','linkedin_urls') and(
    new.sourcing_run_id is null or not exists(
      select 1 from app.sourcing_runs run_row where run_row.id=new.sourcing_run_id
        and run_row.source_import_id=new.id and run_row.role_id=new.role_id
    )
  ) then raise exception using errcode='23514',message='Candidate import Run link is required.';
  end if;
  return null;
end
$function$;
create constraint trigger imports_candidate_run_link_check after insert or update
  on app.imports deferrable initially deferred for each row
  execute function private.enforce_candidate_import_run_link();

create function private.register_candidate_import_workflow(
  p_import_id uuid,p_expected_company_id uuid,p_expected_role_id uuid,
  p_outbox_event_id uuid,p_workflow_run_id text,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare detail app.candidate_import_jobs%rowtype; job app.job_runs%rowtype;
  import_record app.imports%rowtype;
begin
  if p_import_id is null or p_expected_company_id is null or p_expected_role_id is null
    or p_outbox_event_id is null or p_workflow_run_id is null
    or p_workflow_run_id!~'^[A-Za-z0-9._:-]{1,200}$' or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id for update;
  if detail.import_id is null then
    if exists(select 1 from app.imports where id=p_import_id) then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into import_record from app.imports where id=p_import_id for update;
  select * into job from app.job_runs where id=detail.job_run_id for update;
  if detail.company_id<>p_expected_company_id or detail.role_id<>p_expected_role_id
    or job.workflow_outbox_event_id<>p_outbox_event_id
    or job.correlation_id<>p_correlation_id then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if import_record.status in('succeeded','failed','dead_lettered','cancelled') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
  if detail.registered_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'generation',detail.work_generation,'sourcingRunId',detail.sourcing_run_id);
  end if;
  update app.candidate_import_jobs set registered_at=pg_catalog.transaction_timestamp()
    where import_id=p_import_id;
  update app.job_runs set status='processing',inngest_run_id=p_workflow_run_id,
    started_at=coalesce(started_at,pg_catalog.transaction_timestamp()),
    heartbeat_at=pg_catalog.transaction_timestamp(),execution_attempt_count=execution_attempt_count+1
    where id=detail.job_run_id;
  update app.imports set status='processing' where id=p_import_id;
  update app.sourcing_runs set status='running',started_at=coalesce(started_at,pg_catalog.transaction_timestamp())
    where id=detail.sourcing_run_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','registered',
    'generation',detail.work_generation,'sourcingRunId',detail.sourcing_run_id);
end
$function$;

create function private.load_candidate_import_work_page(
  p_import_id uuid,p_expected_generation bigint,p_maximum_rows integer,p_correlation_id uuid
)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare detail app.candidate_import_jobs%rowtype;
begin
  if p_import_id is null or p_expected_generation is null or p_maximum_rows not between 1 and 50
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id;
  if detail.import_id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if detail.work_generation<>p_expected_generation or not exists(
    select 1 from app.job_runs where id=detail.job_run_id and correlation_id=p_correlation_id
  ) then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready',
    'sourcingRunId',detail.sourcing_run_id,'roleId',detail.role_id,
    'rows',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'importRowId',selected.import_row_id,'rowRevisionId',selected.revision_id,
      'revision',selected.revision,'normalized',selected.normalized_json
    ) order by selected.row_number) from(
      select row_row.id import_row_id,row_row.row_number,revision_row.id revision_id,
        revision_row.revision,revision_row.normalized_json
      from app.import_rows row_row
      join lateral(select candidate.* from app.candidate_import_row_revisions candidate
        where candidate.import_row_id=row_row.id order by candidate.revision desc limit 1) revision_row on true
      where row_row.import_id=p_import_id and row_row.status='pending'
        and revision_row.resolution='pending'
      order by row_row.row_number limit p_maximum_rows
    ) selected),'[]'::jsonb));
end
$function$;

create function private.settle_candidate_import_row(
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
    linked_in_value:=coalesce(revision_record.normalized_json->>'linkedInUrl',
      pg_catalog.regexp_replace(p_profile_json#>>'{professionalNetworkProfileUrl,value}',
        '^https://(www[.])?','','i'));
    provider_person_id_value:=p_profile_json#>>'{providerPersonId,value}';
    if p_resolution not in('matched','not_found') or evidence_scope_value not in('search','profile_enrich','import')
      or full_name_value is null or p_profile_checksum!~'^[0-9a-f]{64}$' then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    if linked_in_value is not null then
      select * into network_identifier from app.person_identifiers where kind='linkedin_url'
        and provider_connection_id is null and normalized_value=linked_in_value for update;
    end if;
    if provider_person_id_value is not null then
      select * into connection_record from app.provider_connections where provider='crust'
        and scope_type='global' and scope_key='global' for update;
      if connection_record.id is null then
        return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
      end if;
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
create trigger candidate_import_row_revisions_immutable before update or delete
  on app.candidate_import_row_revisions for each row execute function private.guard_candidate_import_history();
create trigger candidate_import_lookup_receipts_immutable before update or delete
  on app.candidate_import_lookup_receipts for each row execute function private.guard_candidate_import_history();
create trigger candidate_import_profile_references_immutable before update or delete
  on app.candidate_import_profile_references for each row execute function private.guard_candidate_import_history();

create function private.authorize_candidate_import_object(p_auth_user_id uuid,p_object_path text)
returns boolean language sql stable security definer set search_path='' as $function$
  select case when p_auth_user_id is null or p_object_path!~
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/candidates[.]csv$'
    then false else exists(
      select 1 from app.members member_row
      join app.roles role_row on role_row.id=pg_catalog.split_part(p_object_path,'/',2)::uuid
      join app.companies company_row on company_row.id=role_row.company_id
        and company_row.id=pg_catalog.split_part(p_object_path,'/',1)::uuid
      where member_row.auth_user_id=p_auth_user_id and member_row.status='active'
        and role_row.status='active' and role_row.archived_at is null
        and company_row.status='active' and company_row.archived_at is null
    ) end
$function$;

create function private.candidate_import_normalized_row_valid(p_row jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select p_row is not null and pg_catalog.jsonb_typeof(p_row)='object'
    and(select pg_catalog.count(*)=6 from pg_catalog.jsonb_object_keys(p_row))
    and p_row?'company' and p_row?'fullName' and p_row?'linkedInUrl'
    and p_row?'location' and p_row?'profileText' and p_row?'title'
    and(p_row->>'linkedInUrl' is null or p_row->>'linkedInUrl'~'^linkedin[.]com/in/[a-z0-9][a-z0-9._-]{0,199}$')
    and(p_row->>'fullName' is not null and p_row->>'company' is not null
      or p_row->>'linkedInUrl' is not null)
    and pg_catalog.length(coalesce(p_row->>'fullName',''))<=500
    and pg_catalog.length(coalesce(p_row->>'company',''))<=500
    and pg_catalog.length(coalesce(p_row->>'title',''))<=500
    and pg_catalog.length(coalesce(p_row->>'location',''))<=500
    and pg_catalog.length(coalesce(p_row->>'profileText',''))<=20000
$function$;

create function private.commit_candidate_import(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_source text,
  p_input_checksum text,p_selection_checksum text,p_rows jsonb,p_artifact jsonb,
  p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype;
  company_record app.companies%rowtype; strategy_record app.strategies%rowtype;
  strategy_version_record app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype; company_brain_record app.company_brains%rowtype;
  strategy_approval_record app.strategy_approvals%rowtype;
  role_brain_version_record app.role_brain_versions%rowtype;
  company_brain_version_record app.company_brain_versions%rowtype;
  scoring_policy_record app.sourcing_scoring_cost_policies%rowtype;
  claim app.idempotency_records%rowtype; prior app.imports%rowtype;
  row_value jsonb; row_count_value integer; run_number_value integer;
  import_id_value uuid:=pg_catalog.gen_random_uuid(); run_id_value uuid:=pg_catalog.gen_random_uuid();
  job_id_value uuid:=pg_catalog.gen_random_uuid(); outbox_id_value uuid:=pg_catalog.gen_random_uuid();
  import_row_id_value uuid; response jsonb; request_hash_value text; expected_path text;

begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_source not in('candidate_csv','linkedin_urls')
    or p_input_checksum!~'^[0-9a-f]{64}$' or p_selection_checksum!~'^[0-9a-f]{64}$'
    or p_idempotency_key is null or p_correlation_id is null
    or pg_catalog.jsonb_typeof(p_rows)<>'array'
    or pg_catalog.jsonb_array_length(p_rows) not between 1 and 50 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end if;
  row_count_value:=pg_catalog.jsonb_array_length(p_rows);
  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows)
  loop
    if pg_catalog.jsonb_typeof(row_value)<>'object'
      or not row_value?'rowNumber' or not row_value?'raw' or not row_value?'normalized'
      or(select pg_catalog.count(*)<>3 from pg_catalog.jsonb_object_keys(row_value))
      or(row_value->>'rowNumber')::integer not between 1 and 51
      or not private.candidate_import_normalized_row_valid(row_value->'normalized') then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
    end if;
  end loop;
  if(select pg_catalog.count(distinct(value->>'rowNumber'))<>row_count_value
    from pg_catalog.jsonb_array_elements(p_rows)) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end if;
  select * into member_record from app.members where id=p_actor_member_id
    and auth_user_id=p_actor_auth_user_id and status='active' for share;
  if member_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select * into role_record from app.roles where id=p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into company_record from app.companies where id=role_record.company_id for update;
  select * into role_record from app.roles where id=p_role_id for update;
  if company_record.status<>'active' or company_record.archived_at is not null
    or role_record.status<>'active' or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  select * into strategy_record from app.strategies where role_id=p_role_id for update;
  select * into strategy_version_record from app.strategy_versions
    where id=strategy_record.current_version_id and strategy_id=strategy_record.id;
  select * into role_brain_record from app.role_brains where role_id=p_role_id for update;
  select * into company_brain_record from app.company_brains
    where company_id=company_record.id for update;
  if strategy_record.id is null or strategy_record.current_version_id is distinct from strategy_record.latest_approved_version_id
    or strategy_version_record.filters_schema_version<>2 or strategy_version_record.criteria_schema_version<>1
    or strategy_version_record.role_brain_version_id is distinct from role_brain_record.current_version_id
    or role_brain_record.current_version_id is distinct from role_brain_record.latest_approved_version_id
    or strategy_version_record.company_brain_version_id is distinct from company_brain_record.current_version_id
    or not exists(select 1 from app.strategy_approvals where strategy_version_id=strategy_version_record.id)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','strategy_not_ready'); end if;
  select * into strategy_approval_record from app.strategy_approvals
    where strategy_version_id=strategy_version_record.id;
  select * into role_brain_version_record from app.role_brain_versions
    where id=role_brain_record.current_version_id and role_brain_id=role_brain_record.id;
  select * into company_brain_version_record from app.company_brain_versions
    where id=company_brain_record.current_version_id and company_brain_id=company_brain_record.id;
  select * into scoring_policy_record from app.sourcing_scoring_cost_policies
    where activated_at is not null and retired_at is null;
  if strategy_approval_record.id is null or role_brain_version_record.id is null
    or company_brain_version_record.id is null or scoring_policy_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','strategy_not_ready');
  end if;
  if p_source='candidate_csv' then
    if p_artifact is null or p_artifact->>'bucket'<>'candidate-imports'
      or p_artifact->>'mediaType'<>'text/csv'
      or(p_artifact->>'artifactId')::uuid is null
      or(p_artifact->>'sizeBytes')::bigint not between 1 and 1048576
      or p_artifact->>'sha256'<>p_input_checksum then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
    end if;
    expected_path:=company_record.id::text||'/'||p_role_id::text||'/'||
      (p_artifact->>'artifactId')||'/candidates.csv';
    if p_artifact->>'objectPath'<>expected_path then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
    end if;
  elsif p_artifact is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end if;
  request_hash_value:=private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object('schemaVersion',1,'roleId',p_role_id,'source',p_source,
      'inputChecksum',p_input_checksum,'selectionChecksum',p_selection_checksum,'rows',p_rows)
  ));
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
  values('candidate.import:'||p_actor_member_id::text||':'||p_role_id::text,
    p_idempotency_key::text,request_hash_value,'processing',
    pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '7 days')
  on conflict(scope,idempotency_key) do nothing;
  select * into claim from app.idempotency_records where scope='candidate.import:'||p_actor_member_id::text||':'||p_role_id::text
    and idempotency_key=p_idempotency_key::text for update;
  if claim.request_hash<>request_hash_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','idempotency_conflict');
  end if;
  if claim.status='completed' then return claim.response_json; end if;
  if p_source='candidate_csv' then
    insert into app.file_artifacts(id,bucket,object_path,purpose,company_id,role_id,
      original_filename,media_type,size_bytes,sha256,retention_class,uploaded_by_member_id,scan_status)
    values((p_artifact->>'artifactId')::uuid,'candidate-imports',expected_path,'candidate_import',
      company_record.id,p_role_id,p_artifact->>'originalFilename','text/csv',
      (p_artifact->>'sizeBytes')::bigint,p_input_checksum,'candidate_import_recovery',
      p_actor_member_id,'succeeded');
  end if;
  insert into app.imports(id,type,company_id,role_id,file_artifact_id,status,row_count,
    created_by_member_id,input_checksum,selection_checksum,idempotency_key,correlation_id)
  values(import_id_value,p_source,company_record.id,p_role_id,
    case when p_source='candidate_csv' then(p_artifact->>'artifactId')::uuid end,
    'pending',row_count_value,p_actor_member_id,p_input_checksum,p_selection_checksum,
    p_idempotency_key,p_correlation_id);
  select coalesce(pg_catalog.max(run_number),0)+1 into run_number_value
    from app.sourcing_runs where role_id=p_role_id;
  insert into app.sourcing_runs(id,role_id,run_number,source,source_import_id,strategy_version_id,
    role_brain_version_id,company_brain_version_id,requested_batch_size,status,requested_by_member_id)
  values(run_id_value,p_role_id,run_number_value,
    case when p_source='candidate_csv' then'candidate_csv'::app.run_source else'linkedin_url_import'::app.run_source end,
    import_id_value,strategy_version_record.id,role_brain_record.current_version_id,
    company_brain_record.current_version_id,row_count_value,'queued',p_actor_member_id);
  update app.imports set sourcing_run_id=run_id_value where id=import_id_value;
  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows) order by(value->>'rowNumber')::integer
  loop
    import_row_id_value:=pg_catalog.gen_random_uuid();
    insert into app.import_rows(id,import_id,row_number,raw_json,normalized_json,status)
    values(import_row_id_value,import_id_value,(row_value->>'rowNumber')::integer,
      row_value->'raw',row_value->'normalized','pending');
    insert into app.candidate_import_row_revisions(import_row_id,revision,normalized_json,
      resolution,created_by_member_id)
    values(import_row_id_value,1,row_value->'normalized','pending',p_actor_member_id);
  end loop;
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,status)
  values(outbox_id_value,'candidate_import',import_id_value,
    'provena/candidate-import.execute.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',outbox_id_value,
      'recordId',import_id_value,'companyId',company_record.id,'roleId',p_role_id,
      'candidacyId',null,'correlationId',p_correlation_id,'causationId',null),
    1,'candidate-import:'||import_id_value::text,p_correlation_id,'pending');
  insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,
    attempt_number,idempotency_key,input_json,correlation_id,trigger_kind,workflow_outbox_event_id)
  values(job_id_value,'execute-candidate-import-v1','bulk','candidate_import',import_id_value,
    'pending',1,'candidate-import:'||import_id_value::text,
    pg_catalog.jsonb_build_object('importId',import_id_value),p_correlation_id,
    'candidate_import_initial',outbox_id_value);
  insert into app.candidate_import_jobs(job_run_id,import_id,sourcing_run_id,role_id,
    company_id,initial_outbox_event_id)
  values(job_id_value,import_id_value,run_id_value,p_role_id,company_record.id,outbox_id_value);
  insert into app.sourcing_run_jobs(
    job_run_id,sourcing_run_id,role_id,company_id,strategy_id,strategy_version_id,
    strategy_approval_id,strategy_content_checksum,strategy_grounding_checksum,
    strategy_root_lock_version,role_brain_id,role_brain_version_id,
    role_brain_content_checksum,role_brain_lock_version,company_brain_id,
    company_brain_version_id,company_brain_content_checksum,company_brain_lock_version,
    requester_member_id,initial_outbox_event_id,request_schema_version,
    sourcing_contract_version,run_policy_version,scoring_policy_version,
    thresholds_version,search_cost_policy_version,as_of_date_utc,api_version,
    compiler_id,filters_schema_version,criteria_schema_version,mapping_contract_id,
    filter_hash,request_hash,projection_hash,exclusion_hash,exclusion_count,
    provider_exclusion_maximum,serialized_request_bytes,capability_context_schema_version,
    capability_context_json,capability_context_checksum,search_admission_proof_json,
    search_admission_proof_checksum,indexed_value_checks_json,indexed_value_checks_checksum,
    scoring_cost_policy_id,scoring_maximum_milli_credits,
    initial_search_credit_ceiling_milli,authorized_search_credit_ceiling_milli,
    automatic_replacement_requests,member_replacement_requests_maximum,work_generation
  ) values(
    job_id_value,run_id_value,p_role_id,company_record.id,strategy_record.id,
    strategy_version_record.id,strategy_approval_record.id,
    strategy_version_record.content_checksum,strategy_version_record.grounding_checksum,
    strategy_record.lock_version,role_brain_record.id,role_brain_version_record.id,
    role_brain_version_record.content_checksum,role_brain_record.lock_version,
    company_brain_record.id,company_brain_version_record.id,
    company_brain_version_record.content_checksum,company_brain_record.lock_version,
    p_actor_member_id,outbox_id_value,1,1,1,scoring_policy_record.scoring_policy_version,
    scoring_policy_record.thresholds_version,1,current_date,'2025-11-01',
    'strategy-crustdata-compiler-v2',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',p_selection_checksum,
    request_hash_value,private.strategy_sha256('candidate-import-professional-projection-v1'),
    private.strategy_sha256('[]'),0,0,1,1,
    pg_catalog.jsonb_build_object('schemaVersion',1,'candidateImport',true,
      'urlLookupReleaseBlocked',true),
    private.strategy_sha256(private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'schemaVersion',1,'candidateImport',true,'urlLookupReleaseBlocked',true))),
    pg_catalog.jsonb_build_object('schemaVersion',1,'providerDispatch',false),
    private.strategy_sha256(private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'schemaVersion',1,'providerDispatch',false))),
    '[]'::jsonb,private.strategy_sha256('[]'),scoring_policy_record.id,
    scoring_policy_record.reserved_cost_milli_usd_per_attempt*row_count_value,
    1,1,0,1,1
  );
  response:=pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','created',
    'artifactId',case when p_source='candidate_csv' then(p_artifact->>'artifactId')::uuid end,
    'importId',import_id_value,'runId',run_id_value,'outboxEventId',outbox_id_value);
  update app.idempotency_records set status='completed',resource_type='candidate_import',
    resource_id=import_id_value,response_json=response,completed_at=pg_catalog.transaction_timestamp()
  where id=claim.id;
  return response;
exception when unique_violation or check_violation or invalid_text_representation then
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
end
$function$;

create or replace function private.validate_sourcing_run_job()
returns trigger language plpgsql security definer set search_path='' as $function$
declare target_run_id uuid;
begin
  if tg_table_name='sourcing_run_jobs' then target_run_id:=new.sourcing_run_id;
  else target_run_id:=new.id; end if;
  if exists(select 1 from app.sourcing_run_jobs where sourcing_run_id=target_run_id)
    and not exists(
      select 1 from app.sourcing_runs run_row
      join app.sourcing_run_jobs detail on detail.sourcing_run_id=run_row.id
      join app.job_runs job_row on job_row.id=detail.job_run_id
      join app.outbox_events event_row on event_row.id=job_row.workflow_outbox_event_id
      join app.strategy_approvals approval_row on approval_row.id=detail.strategy_approval_id
      left join app.imports import_row on import_row.id=run_row.source_import_id
      left join app.candidate_import_jobs import_job
        on import_job.import_id=import_row.id and import_job.sourcing_run_id=run_row.id
      where run_row.id=target_run_id
        and event_row.payload_json->>'roleId'=run_row.role_id::text
        and event_row.payload_json->>'companyId'=detail.company_id::text
        and approval_row.strategy_version_id=detail.strategy_version_id
        and approval_row.strategy_id=detail.strategy_id
        and approval_row.role_id=detail.role_id
        and approval_row.company_id=detail.company_id
        and approval_row.strategy_content_checksum=detail.strategy_content_checksum
        and(
          (run_row.source='crust_search' and job_row.subject_id=run_row.id
            and detail.initial_outbox_event_id=event_row.id
            and event_row.aggregate_type='sourcing_run' and event_row.aggregate_id=run_row.id
            and event_row.event_type='provena/sourcing-run.execute.requested.v1'
            and event_row.payload_json->>'recordId'=run_row.id::text
            and event_row.payload_json->>'outboxEventId'=event_row.id::text)
          or
          (run_row.source in('candidate_csv','linkedin_url_import')
            and import_job.job_run_id=job_row.id and job_row.subject_id=import_row.id
            and job_row.workflow_outbox_event_id=event_row.id
            and event_row.aggregate_type='candidate_import'
            and event_row.aggregate_id=import_row.id
            and event_row.event_type='provena/candidate-import.execute.requested.v1'
            and event_row.payload_json->>'recordId'=import_row.id::text
            and event_row.payload_json->>'outboxEventId'=event_row.id::text)
        )
    ) then raise exception using errcode='23514',
      message='Sourcing Run, job and outbox lineage must stay exact.';
  end if;
  return null;
end
$function$;

revoke all privileges on function
  private.guard_candidate_import_history(),private.enforce_candidate_import_run_link(),
  private.authorize_candidate_import_object(uuid,text),private.candidate_import_normalized_row_valid(jsonb),
  private.commit_candidate_import(uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid,uuid),
  private.repair_candidate_import_row(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid),
  private.register_candidate_import_workflow(uuid,uuid,uuid,uuid,text,uuid),
  private.load_candidate_import_work_page(uuid,bigint,integer,uuid),
  private.settle_candidate_import_row(uuid,uuid,uuid,bigint,text,text,jsonb,text,jsonb,uuid),
  private.surface_candidate_import_results(uuid,bigint,integer,uuid),
  private.load_candidate_import_workspace(uuid,uuid,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function private.authorize_candidate_import_object(uuid,text) to authenticated;
grant execute on function
  private.commit_candidate_import(uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid,uuid),
  private.repair_candidate_import_row(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid),
  private.load_candidate_import_workspace(uuid,uuid,uuid) to provena_web;
grant execute on function
  private.register_candidate_import_workflow(uuid,uuid,uuid,uuid,text,uuid),
  private.load_candidate_import_work_page(uuid,bigint,integer,uuid),
  private.settle_candidate_import_row(uuid,uuid,uuid,bigint,text,text,jsonb,text,jsonb,uuid),
  private.surface_candidate_import_results(uuid,bigint,integer,uuid) to provena_worker;

reset search_path;
reset role;

create policy candidate_imports_member_insert on storage.objects for insert to authenticated
with check(bucket_id='candidate-imports' and private.authorize_candidate_import_object(auth.uid(),name));
create policy candidate_imports_member_select on storage.objects for select to authenticated
using(bucket_id='candidate-imports' and private.authorize_candidate_import_object(auth.uid(),name));
create policy candidate_imports_member_delete on storage.objects for delete to authenticated
using(bucket_id='candidate-imports' and private.authorize_candidate_import_object(auth.uid(),name));

commit;
