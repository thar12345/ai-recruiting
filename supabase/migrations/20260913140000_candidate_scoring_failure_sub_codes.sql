-- PRO-204: a failed Candidate-scoring attempt keeps the closed cause behind its
-- outcome, a definite unbilled provider failure may be retried once inside the
-- same attempt, and two assessment rules that refused valid Stage-2 output are
-- corrected on both sides of the application boundary. The results summary
-- reports enriched profiles and Stage-2 scored results separately. Nothing
-- here calls a provider or activates a row.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260913140000','20260908022000',null);

-- Exact mirror of sourcingScoringFailureSubCodes in packages/domain.
create function private.sourcing_scoring_failure_sub_code_is_valid(p_code text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select p_code in (
    'sourcing_scoring_criterion_mismatch',
    'sourcing_scoring_duplicate_evidence',
    'sourcing_scoring_evidence_claim_invalid',
    'sourcing_scoring_evidence_reference_invalid',
    'sourcing_scoring_fraction_invalid',
    'sourcing_scoring_input_invalid',
    'sourcing_scoring_reason_invalid',
    'sourcing_scoring_rubric_invalid',
    'sourcing_scoring_unresolvable_criterion_resolved',
    'sourcing_scoring_output_not_json',
    'sourcing_scoring_output_schema_invalid',
    'sourcing_scoring_output_shape_invalid',
    'provider_connection_lost',
    'provider_connection_not_established',
    'provider_http_conflict',
    'provider_http_server_error',
    'provider_response_server_error',
    'scorer_threw',
    'database_validation_refused'
  )
$function$;

-- Exact mirror of sourcingScoringRetryableFailureSubCodes in packages/domain.
create function private.sourcing_scoring_retryable_failure_sub_code_is_valid(
  p_code text
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select p_code in (
    'provider_connection_not_established',
    'provider_http_conflict',
    'provider_http_server_error'
  )
$function$;

alter table app.sourcing_evaluation_attempts
  add column failure_sub_code text,
  add column provider_retry_count smallint not null default 0,
  add column retried_failure_sub_code text,
  add constraint sourcing_evaluation_attempts_failure_sub_code_check check(
    (failure_sub_code is null
      or (status='failed'
        and private.sourcing_scoring_failure_sub_code_is_valid(failure_sub_code)))
    and provider_retry_count in (0,1)
    and (provider_retry_count=0 or status in ('succeeded','failed'))
    and ((provider_retry_count=0)=(retried_failure_sub_code is null))
    and (retried_failure_sub_code is null
      or private.sourcing_scoring_retryable_failure_sub_code_is_valid(
        retried_failure_sub_code))
  );

comment on column app.sourcing_evaluation_attempts.failure_sub_code is
  'Closed cause of a failed attempt beside its outcome: the assessment validation refusal, the unreadable-output kind, the provider-unavailable cause or database_validation_refused.';
comment on column app.sourcing_evaluation_attempts.provider_retry_count is
  'One when a definite, unbilled provider failure was retried inside this attempt, its provider effect and its lease.';
comment on column app.sourcing_evaluation_attempts.retried_failure_sub_code is
  'The retryable cause of the provider failure that was retried, present exactly when provider_retry_count is one.';

-- The reviewed settlement body gains the three closed values. The eight-argument
-- signature delegates, so recovery and lifecycle settlement are unchanged.
do $patch$
declare
  definition text;
  marker text;
  replacement text;
  newline constant text:=pg_catalog.chr(10);
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text)'::regprocedure
  );
  for marker,replacement in select patch.marker_text,patch.replacement_text from (values
    ('p_error_code text, p_error_detail text)',
     'p_error_code text, p_error_detail text, p_failure_sub_code text, '||
     'p_provider_retry_count smallint, p_retried_failure_sub_code text)'),
    ('    or (p_error_detail is not null and pg_catalog.length(p_error_detail)>2000)',
     '    or (p_error_detail is not null and pg_catalog.length(p_error_detail)>2000)'||newline||
     '    or (p_failure_sub_code is not null and (p_outcome=''succeeded'''||newline||
     '      or not private.sourcing_scoring_failure_sub_code_is_valid(p_failure_sub_code)))'||newline||
     '    or p_provider_retry_count is null or p_provider_retry_count not in (0,1)'||newline||
     '    or ((p_provider_retry_count=0) is distinct from (p_retried_failure_sub_code is null))'||newline||
     '    or (p_retried_failure_sub_code is not null'||newline||
     '      and not private.sourcing_scoring_retryable_failure_sub_code_is_valid('||newline||
     '        p_retried_failure_sub_code))'),
    ('    error_detail=case when final_outcome=''succeeded'' then null'||newline||
     '      else p_error_detail end,'||newline||
     '    completed_at=pg_catalog.transaction_timestamp()'||newline||
     '  where attempt_row.id=attempt_record.id;',
     '    error_detail=case when final_outcome=''succeeded'' then null'||newline||
     '      else p_error_detail end,'||newline||
     '    completed_at=pg_catalog.transaction_timestamp(),'||newline||
     '    -- Output the application accepted and the database refused keeps its'||newline||
     '    -- own closed cause.'||newline||
     '    failure_sub_code=case when final_outcome=''succeeded'' then null'||newline||
     '      when p_outcome=''succeeded'' then ''database_validation_refused'''||newline||
     '      else p_failure_sub_code end,'||newline||
     '    provider_retry_count=p_provider_retry_count,'||newline||
     '    retried_failure_sub_code=p_retried_failure_sub_code'||newline||
     '  where attempt_row.id=attempt_record.id;')
  ) patch(marker_text,replacement_text) loop
    if (pg_catalog.length(definition)
        -pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'PRO-204 settlement marker mismatch: %',marker;
    end if;
    definition:=pg_catalog.replace(definition,marker,replacement);
  end loop;
  execute definition;
end
$patch$;

create or replace function private.settle_sourcing_candidate_evaluation_a508(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_usage jsonb,
  p_provider_response_id text,
  p_evaluation jsonb,
  p_error_code text,
  p_error_detail text
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $function$
  select private.settle_sourcing_candidate_evaluation_a508(
    p_attempt_id,p_claim_token,p_outcome,p_usage,p_provider_response_id,
    p_evaluation,p_error_code,p_error_detail,null::text,0::smallint,null::text
  )
$function$;

-- The worker entry point with the same lock order as the eight-argument one.
create function private.settle_sourcing_candidate_evaluation(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_usage jsonb,
  p_provider_response_id text,
  p_evaluation jsonb,
  p_error_code text,
  p_error_detail text,
  p_failure_sub_code text,
  p_provider_retry_count smallint,
  p_retried_failure_sub_code text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  work_id_value uuid;
  run_id_value uuid;
  role_id_value uuid;
  company_id_value uuid;
  permit_slot_value smallint;
begin
  select work_row.id,work_row.sourcing_run_id,work_row.role_id,
    work_row.company_id
  into work_id_value,run_id_value,role_id_value,company_id_value
  from app.sourcing_evaluation_attempts attempt_row
  join app.sourcing_evaluation_work_items work_row
    on work_row.id=attempt_row.work_item_id
  where attempt_row.id=p_attempt_id;
  if work_id_value is not null then
    perform 1 from app.companies company_row
    where company_row.id=company_id_value for update;
    perform 1 from app.roles role_row
    where role_row.id=role_id_value for update;
    perform 1 from app.sourcing_runs run_row
    where run_row.id=run_id_value for update;
    perform 1 from app.sourcing_run_jobs detail_row
    where detail_row.sourcing_run_id=run_id_value for update;
    perform 1 from app.sourcing_evaluation_work_items work_row
    where work_row.id=work_id_value for update;
    select attempt_row.permit_slot into permit_slot_value
    from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.id=p_attempt_id;
    if permit_slot_value is not null then
      perform 1 from app.sourcing_evaluation_call_permits permit_row
      where permit_row.slot_number=permit_slot_value for update;
    end if;
    perform 1 from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.id=p_attempt_id for update;
  end if;
  return private.settle_sourcing_candidate_evaluation_a508(
    p_attempt_id,p_claim_token,p_outcome,p_usage,p_provider_response_id,
    p_evaluation,p_error_code,p_error_detail,p_failure_sub_code,
    p_provider_retry_count,p_retried_failure_sub_code
  );
end
$function$;

create or replace function private.settle_sourcing_candidate_evaluation(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_usage jsonb,
  p_provider_response_id text,
  p_evaluation jsonb,
  p_error_code text,
  p_error_detail text
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $function$
  select private.settle_sourcing_candidate_evaluation(
    p_attempt_id,p_claim_token,p_outcome,p_usage,p_provider_response_id,
    p_evaluation,p_error_code,p_error_detail,null::text,0::smallint,null::text
  )
$function$;

-- Unknown contributes nothing, so it may cite any supplied field with a null
-- or exact value, and a sentence terminal may be followed by closing quotes or
-- brackets. Both mirror evaluateSourcingAssessment and the contract schema.
do $patch$
declare
  definition text;
  marker text;
  replacement text;
  newline constant text:=pg_catalog.chr(10);
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.sourcing_candidate_evaluation_v1_validation(uuid,jsonb)'::regprocedure
  );
  for marker,replacement in select patch.marker_text,patch.replacement_text from (values
    ('    or p_output#>>''{reason,text}'' !~ ''[.!?]$'''||newline||
     '    or (select pg_catalog.count(*) from pg_catalog.regexp_matches('||newline||
     '        p_output#>>''{reason,text}'',''[.!?](?=\\s|$)'',''g'''||newline||
     '      ))<>1 then',
     '    or p_output#>>''{reason,text}'' !~ ''[.!?][]"'''')”’]*$'''||newline||
     '    or (select pg_catalog.count(*) from pg_catalog.regexp_matches('||newline||
     '        p_output#>>''{reason,text}'',''[.!?][]"'''')”’]*(?=\\s|$)'',''g'''||newline||
     '      ))<>1 then'),
    ('      or assessment_record.value->>''explanation'' !~ ''[.!?]$'''||newline||
     '      or (select pg_catalog.count(*) from pg_catalog.regexp_matches('||newline||
     '          assessment_record.value->>''explanation'',''[.!?](?=\\s|$)'',''g'''||newline||
     '        ))<>1',
     '      or assessment_record.value->>''explanation'' !~ ''[.!?][]"'''')”’]*$'''||newline||
     '      or (select pg_catalog.count(*) from pg_catalog.regexp_matches('||newline||
     '          assessment_record.value->>''explanation'',''[.!?][]"'''')”’]*(?=\\s|$)'',''g'''||newline||
     '        ))<>1'),
    ('        or (assessment_record.value->>''outcome''=''unknown'' and ('||newline||
     '          evidence_record.value->''valueJson''<>''null''::jsonb'||newline||
     '          or (source_evidence->>''availability''=''present'''||newline||
     '            and not (source_evidence->>''inputTruncated'')::boolean'||newline||
     '            and not (source_evidence->>''sourceTruncated'')::boolean)'||newline||
     '        )) then',
     '        or (assessment_record.value->>''outcome''=''unknown'''||newline||
     '          and evidence_record.value->''valueJson''<>''null''::jsonb'||newline||
     '          and evidence_record.value->''valueJson'''||newline||
     '            is distinct from source_evidence->''valueJson'') then')
  ) patch(marker_text,replacement_text) loop
    if (pg_catalog.length(definition)
        -pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'PRO-204 validation marker mismatch: %',marker;
    end if;
    definition:=pg_catalog.replace(definition,marker,replacement);
  end loop;
  execute definition;
end
$patch$;

-- The results summary names what it counts: loaded Person Enrich profiles, and
-- results whose accepted evaluation is Stage 2. A Stage-2 failure exposes the
-- closed cause of its current attempt.
do $patch$
declare
  definition text;
  marker text;
  replacement text;
  newline constant text:=pg_catalog.chr(10);
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure
  );
  marker:=
    '        ''enrichedCount'',pg_catalog.count(*) filter ('||newline||
    '          where summary_row.evidence_stage=2)::integer,';
  replacement:=
    '        ''stage2ScoredCount'',pg_catalog.count(*) filter ('||newline||
    '          where summary_row.evidence_stage=2)::integer,'||newline||
    '        ''enrichedProfileCount'',(select pg_catalog.count(*)::integer'||newline||
    '          from app.sourcing_enrichment_work_items enriched_row'||newline||
    '          where enriched_row.sourcing_run_id=run_record.id'||newline||
    '            and enriched_row.phase=''profile'''||newline||
    '            and enriched_row.state=''loaded''),';
  if (pg_catalog.length(definition)
      -pg_catalog.length(pg_catalog.replace(definition,marker,'')))
    <>pg_catalog.length(marker) then
    raise exception 'PRO-204 results summary marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);

  definition:=pg_catalog.pg_get_functiondef(
    'private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure
  );
  marker:=
    '    ''stage2Status'',case when stage_two.id is not null then stage_two.status';
  replacement:=
    '    ''stage2FailureSubCode'',case when stage_two.status=''failed'' then ('||newline||
    '      select attempt_row.failure_sub_code'||newline||
    '      from app.sourcing_evaluation_attempts attempt_row'||newline||
    '      where attempt_row.work_item_id=stage_two.id'||newline||
    '        and attempt_row.work_generation=stage_two.work_generation) end,'||newline||
    marker;
  if (pg_catalog.length(definition)
      -pg_catalog.length(pg_catalog.replace(definition,marker,'')))
    <>pg_catalog.length(marker) then
    raise exception 'PRO-204 enrichment row marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;

revoke all on function
  private.sourcing_scoring_failure_sub_code_is_valid(text),
  private.sourcing_scoring_retryable_failure_sub_code_is_valid(text),
  private.settle_sourcing_candidate_evaluation_a508(
    uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text),
  private.settle_sourcing_candidate_evaluation(
    uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.settle_sourcing_candidate_evaluation(
  uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text
) to provena_worker;

comment on function private.sourcing_scoring_failure_sub_code_is_valid(text) is
  'SQL mirror of sourcingScoringFailureSubCodes.';
comment on function private.sourcing_scoring_retryable_failure_sub_code_is_valid(text) is
  'SQL mirror of sourcingScoringRetryableFailureSubCodes: definite, unbilled provider failures retried once inside one attempt.';
comment on function private.settle_sourcing_candidate_evaluation(
  uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text
) is
  'Worker-only: settles one exact Candidate-scoring attempt with its closed failure sub-code and in-attempt provider retry evidence.';

reset search_path;
reset role;
commit;
