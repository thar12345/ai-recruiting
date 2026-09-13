-- PRO-211: the end-state re-run (Run 9) stalled partially completed after one
-- Stage-1 transport loss, and Stage-2 scoring failed at the 4,000-token cap and
-- the 30-second deadline with no closed cause.
--
-- * A failed attempt names a response cut at the output-token cap and an
--   elapsed request deadline; a connection lost before any response, with no
--   usage and no response id, joins the causes retried once in the attempt.
-- * A cost policy may pin separate, reviewed Stage-2 limits. Cost policy v6
--   keeps the Stage-1 limits of v5 and pins 8,000 output tokens and 90 seconds
--   for Stage 2 (224 milli-USD per attempt). Load, claim, permit, settlement,
--   Stage-2 registration, the enrichment quote and the Run's Stage-2 ceiling
--   read the limits of the attempt's stage; the claim lease holds the deadline
--   twice plus thirty seconds.
-- * Automatic top-K enrichment starts for a partially completed Crust Run over
--   its succeeded Stage-1 results.
--
-- Nothing here calls a provider or activates a row.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260913190000','20260908022000',null);

create function private.pro_211_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text,
  p_occurrences integer default 1
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  occurrences integer;
begin
  definition := pg_catalog.pg_get_functiondef(p_function);
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, p_old, '')))
    / pg_catalog.length(p_old);
  if occurrences is distinct from p_occurrences then
    raise exception 'PRO-211 could not patch %: matched % time(s), expected %',
      p_function, occurrences, p_occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- Exact mirror of sourcingScoringFailureSubCodes in packages/domain.
create or replace function private.sourcing_scoring_failure_sub_code_is_valid(p_code text)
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
    'provider_output_token_limit',
    'provider_deadline_exceeded',
    'scorer_threw',
    'database_validation_refused'
  )
$function$;

-- Exact mirror of sourcingScoringRetryableFailureSubCodes in packages/domain.
-- The application retries a lost connection only while the failed outcome
-- carries no usage and no response id.
create or replace function private.sourcing_scoring_retryable_failure_sub_code_is_valid(
  p_code text
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select p_code in (
    'provider_connection_lost',
    'provider_connection_not_established',
    'provider_http_conflict',
    'provider_http_server_error'
  )
$function$;

comment on function private.sourcing_scoring_retryable_failure_sub_code_is_valid(text) is
  'SQL mirror of sourcingScoringRetryableFailureSubCodes: provider failures with no usage and no response id retried once inside one attempt.';

-- Stage-2 limits are all present or all absent. The only reviewed Stage-2 pair
-- mirrors sourcingScoringRequestLimitsStage2 and prices its own reservation.
alter table app.sourcing_scoring_cost_policies
  add column stage_2_maximum_output_tokens integer,
  add column stage_2_request_timeout_milliseconds integer,
  add column stage_2_reserved_cost_micro_usd_per_attempt bigint,
  add column stage_2_reserved_cost_milli_usd_per_attempt bigint,
  add constraint sourcing_scoring_cost_policies_stage_2_limits_check check ((
    (stage_2_maximum_output_tokens is null
      and stage_2_request_timeout_milliseconds is null
      and stage_2_reserved_cost_micro_usd_per_attempt is null
      and stage_2_reserved_cost_milli_usd_per_attempt is null)
    or (stage_2_maximum_output_tokens = 8000
      and stage_2_request_timeout_milliseconds = 90000
      and scoring_policy_version >= 2
      and profile_schema_version >= 2
      and stage_2_reserved_cost_micro_usd_per_attempt =
        maximum_input_tokens::bigint * input_rate_micro_usd_per_token
        + stage_2_maximum_output_tokens::bigint * output_rate_micro_usd_per_token
      and stage_2_reserved_cost_milli_usd_per_attempt =
        (stage_2_reserved_cost_micro_usd_per_attempt + 999) / 1000)
  ) is true);

comment on column app.sourcing_scoring_cost_policies.stage_2_maximum_output_tokens is
  'Output-token cap for Stage-2 (enriched evidence) attempts; null scores both stages under the Stage-1 limits.';
comment on column app.sourcing_scoring_cost_policies.stage_2_request_timeout_milliseconds is
  'Request deadline for Stage-2 attempts; null scores both stages under the Stage-1 limits.';
comment on column app.sourcing_scoring_cost_policies.stage_2_reserved_cost_milli_usd_per_attempt is
  'Stage-2 per-attempt reservation at the Stage-2 output cap; null reserves the Stage-1 amount.';

-- The limits one attempt of a policy and evidence stage runs under. The lease
-- holds the deadline twice (the request and its one retry) plus settlement,
-- mirroring sourcingScoringRequestLimits.
create function private.sourcing_scoring_stage_limits(
  p_policy_id text,
  p_evidence_stage integer
)
returns table(
  maximum_output_tokens integer,
  request_timeout_milliseconds integer,
  claim_lease_seconds integer,
  reserved_cost_micro_usd bigint,
  reserved_cost_milli_usd bigint
)
language sql
stable
set search_path = ''
as $function$
  select limits.maximum_output_tokens,limits.request_timeout_milliseconds,
    (2*limits.request_timeout_milliseconds+30000)/1000,
    limits.reserved_cost_micro_usd,limits.reserved_cost_milli_usd
  from app.sourcing_scoring_cost_policies policy_row
  cross join lateral (
    select
      case when staged.enriched then policy_row.stage_2_maximum_output_tokens
        else policy_row.maximum_output_tokens end maximum_output_tokens,
      case when staged.enriched then policy_row.stage_2_request_timeout_milliseconds
        else policy_row.request_timeout_milliseconds end request_timeout_milliseconds,
      case when staged.enriched then policy_row.stage_2_reserved_cost_micro_usd_per_attempt
        else policy_row.reserved_cost_micro_usd_per_attempt end reserved_cost_micro_usd,
      case when staged.enriched then policy_row.stage_2_reserved_cost_milli_usd_per_attempt
        else policy_row.reserved_cost_milli_usd_per_attempt end reserved_cost_milli_usd
    from (select p_evidence_stage=2
      and policy_row.stage_2_maximum_output_tokens is not null enriched) staged
  ) limits
  where policy_row.id=p_policy_id
$function$;

comment on function private.sourcing_scoring_stage_limits(text,integer) is
  'Internal: the output cap, request deadline, claim lease and reservation one scoring attempt of a cost policy runs under at its evidence stage.';

-- The worker reads the limits of the work item's stage.
select private.pro_211_patch_function(
  'private.load_sourcing_candidate_evaluation_input(uuid,bigint,uuid)',
  $old$      'maximumOutputTokens',policy_record.maximum_output_tokens,
      'requestTimeoutMilliseconds',policy_record.request_timeout_milliseconds,$old$,
  $new$      'maximumOutputTokens',(select limits.maximum_output_tokens
        from private.sourcing_scoring_stage_limits(
          policy_record.id,work_record.evidence_stage) limits),
      'requestTimeoutMilliseconds',(select limits.request_timeout_milliseconds
        from private.sourcing_scoring_stage_limits(
          policy_record.id,work_record.evidence_stage) limits),$new$
);
select private.pro_211_patch_function(
  'private.load_sourcing_candidate_evaluation_input(uuid,bigint,uuid)',
  $old$      'reservedCostMilliUsd',policy_record.reserved_cost_milli_usd_per_attempt$old$,
  $new$      'reservedCostMilliUsd',(select limits.reserved_cost_milli_usd
        from private.sourcing_scoring_stage_limits(
          policy_record.id,work_record.evidence_stage) limits)$new$
);

-- The attempt reserves and reports the limits of its stage.
select private.pro_211_patch_function(
  'private.claim_sourcing_candidate_evaluation(uuid,bigint,uuid,uuid,integer,jsonb,text,integer)',
  $old$    p_estimated_input_tokens,policy_record.reserved_cost_micro_usd_per_attempt,
    policy_record.reserved_cost_milli_usd_per_attempt,p_claim_token,$old$,
  $new$    p_estimated_input_tokens,
    (select limits.reserved_cost_micro_usd
      from private.sourcing_scoring_stage_limits(
        policy_record.id,work_record.evidence_stage) limits),
    (select limits.reserved_cost_milli_usd
      from private.sourcing_scoring_stage_limits(
        policy_record.id,work_record.evidence_stage) limits),p_claim_token,$new$
);
select private.pro_211_patch_function(
  'private.claim_sourcing_candidate_evaluation(uuid,bigint,uuid,uuid,integer,jsonb,text,integer)',
  $old$    'maximumOutputTokens',policy_record.maximum_output_tokens,
    'requestTimeoutMilliseconds',policy_record.request_timeout_milliseconds,$old$,
  $new$    'maximumOutputTokens',(select limits.maximum_output_tokens
      from private.sourcing_scoring_stage_limits(
        policy_record.id,work_record.evidence_stage) limits),
    'requestTimeoutMilliseconds',(select limits.request_timeout_milliseconds
      from private.sourcing_scoring_stage_limits(
        policy_record.id,work_record.evidence_stage) limits),$new$
);

-- The claim lease is the lease of the work item's stage, not ninety seconds.
select private.pro_211_patch_function(
  'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
  $old$    or p_lease_seconds<>90 then$old$,
  $new$    or p_lease_seconds is null then$new$
);
select private.pro_211_patch_function(
  'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
  $old$  if work_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;$old$,
  $new$  if work_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  if p_lease_seconds is distinct from (select limits.claim_lease_seconds
      from private.sourcing_scoring_stage_limits(
        work_record.scoring_cost_policy_id,work_record.evidence_stage) limits) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_input');
  end if;$new$
);
select private.pro_211_patch_function(
  'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
  $old$      claim_expires_at=pg_catalog.clock_timestamp()+interval '90 seconds',$old$,
  $new$      claim_expires_at=pg_catalog.clock_timestamp()
        +pg_catalog.make_interval(secs=>p_lease_seconds),$new$
);
select private.pro_211_patch_function(
  'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
  $old$      'maximumOutputTokens',policy_record.maximum_output_tokens,
      'requestTimeoutMilliseconds',policy_record.request_timeout_milliseconds,$old$,
  $new$      'maximumOutputTokens',(select limits.maximum_output_tokens
        from private.sourcing_scoring_stage_limits(
          policy_record.id,work_record.evidence_stage) limits),
      'requestTimeoutMilliseconds',(select limits.request_timeout_milliseconds
        from private.sourcing_scoring_stage_limits(
          policy_record.id,work_record.evidence_stage) limits),$new$
);
select private.pro_211_patch_function(
  'private.acquire_sourcing_evaluation_permit(uuid,bigint,bigint,uuid,integer)',
  $old$    or p_claim_token is null or p_lease_seconds<>90 then$old$,
  $new$    or p_claim_token is null
    or p_lease_seconds is distinct from (select limits.claim_lease_seconds
      from private.sourcing_scoring_stage_limits(
        work_record.scoring_cost_policy_id,work_record.evidence_stage) limits) then$new$
);

-- Measured usage is bounded by the cap of the attempt's stage.
select private.pro_211_patch_function(
  'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)',
  $old$      or output_tokens>policy_record.maximum_output_tokens$old$,
  $new$      or output_tokens>(select limits.maximum_output_tokens
        from private.sourcing_scoring_stage_limits(
          policy_record.id,work_record.evidence_stage) limits)$new$
);

-- Stage-2 registration reserves, and the enrichment quote prices, the Stage-2
-- reservation of the Run's pinned policy.
select private.pro_211_patch_function(
  'private.register_sourcing_stage_2_evaluation(uuid,uuid,timestamp with time zone)',
  $old$    or reserved+policy_record.reserved_cost_milli_usd_per_attempt>ceiling then$old$,
  $new$    or reserved+coalesce(policy_record.stage_2_reserved_cost_milli_usd_per_attempt,
      policy_record.reserved_cost_milli_usd_per_attempt)>ceiling then$new$
);
select private.pro_211_patch_function(
  'private.register_sourcing_stage_2_evaluation(uuid,uuid,timestamp with time zone)',
  $old$    policy_record.id,policy_record.reserved_cost_milli_usd_per_attempt,$old$,
  $new$    policy_record.id,coalesce(policy_record.stage_2_reserved_cost_milli_usd_per_attempt,
      policy_record.reserved_cost_milli_usd_per_attempt),$new$
);
select private.pro_211_patch_function(
  'private.sourcing_enrichment_request_context(uuid)',
  $old$    'scoringReservationMilliUsd',scoring_record.reserved_cost_milli_usd_per_attempt);$old$,
  $new$    'scoringReservationMilliUsd',coalesce(
      scoring_record.stage_2_reserved_cost_milli_usd_per_attempt,
      scoring_record.reserved_cost_milli_usd_per_attempt));$new$
);

-- A new Run pins its Stage-2 ceiling from its policy: the reviewed top K of
-- sixty enriched results at the Stage-2 reservation. Earlier policies keep
-- 10,560 milli-USD, the former column default. The column and value follow the
-- route policy that revision 20260913180000 pins on the same insert.
select private.pro_211_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$    company_cohort_maximum_milli_credits,company_cohort_probe_maximum_milli_credits,
    sourcing_run_route_policy_id
  ) values ($old$,
  $new$    company_cohort_maximum_milli_credits,company_cohort_probe_maximum_milli_credits,
    sourcing_run_route_policy_id,stage_2_scoring_maximum_milli_usd
  ) values ($new$
);
select private.pro_211_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$    (select pg_catalog.count(*)*route_policy.cohort_probe_milli_credits_per_route
      from pg_catalog.jsonb_array_elements(routes_value) route_item
      where route_item->>'kind'='company_cohort'),
    route_policy.id
  );$old$,
  $new$    (select pg_catalog.count(*)*route_policy.cohort_probe_milli_credits_per_route
      from pg_catalog.jsonb_array_elements(routes_value) route_item
      where route_item->>'kind'='company_cohort'),
    route_policy.id,
    (select 60*coalesce(policy_row.stage_2_reserved_cost_milli_usd_per_attempt,
        policy_row.reserved_cost_milli_usd_per_attempt)
      from app.sourcing_scoring_cost_policies policy_row
      where policy_row.id=p_scoring_cost_policy_id)
  );$new$
);

-- Cost policy v6: v5's prompt, schema, rates and Stage-1 limits, with the
-- reviewed Stage-2 limits. Seeded inactive.
do $candidate_scoring_policy_v6$
declare
  inserted_count integer;
begin
  insert into app.sourcing_scoring_cost_policies(
    id,version_number,prompt_version_id,prompt_schema_hash,
    prompt_template_checksum,provider,model,scoring_policy_version,
    thresholds_version,profile_schema_version,input_schema_version,
    output_schema_version,maximum_criteria,maximum_input_utf8_bytes,
    maximum_input_tokens,maximum_output_tokens,request_timeout_milliseconds,
    store_responses,tools_enabled,sdk_max_retries,request_settings_json,
    request_settings_checksum,currency,rate_unit,
    input_rate_micro_usd_per_token,output_rate_micro_usd_per_token,
    rate_card_effective_on,rate_card_checked_on,rate_card_source_uri,
    rate_card_source_checksum,reserved_cost_micro_usd_per_attempt,
    reserved_cost_milli_usd_per_attempt,stage_2_maximum_output_tokens,
    stage_2_request_timeout_milliseconds,
    stage_2_reserved_cost_micro_usd_per_attempt,
    stage_2_reserved_cost_milli_usd_per_attempt
  )
  select 'openai-gpt-5.6-terra-2026-09-13-v6',6,policy.prompt_version_id,
    policy.prompt_schema_hash,policy.prompt_template_checksum,
    policy.provider,policy.model,policy.scoring_policy_version,
    policy.thresholds_version,policy.profile_schema_version,
    policy.input_schema_version,policy.output_schema_version,
    policy.maximum_criteria,policy.maximum_input_utf8_bytes,
    policy.maximum_input_tokens,policy.maximum_output_tokens,
    policy.request_timeout_milliseconds,policy.store_responses,
    policy.tools_enabled,policy.sdk_max_retries,settings.value,
    private.strategy_sha256(private.strategy_canonical_json(settings.value)),
    policy.currency,policy.rate_unit,policy.input_rate_micro_usd_per_token,
    policy.output_rate_micro_usd_per_token,policy.rate_card_effective_on,
    policy.rate_card_checked_on,policy.rate_card_source_uri,
    policy.rate_card_source_checksum,
    policy.reserved_cost_micro_usd_per_attempt,
    policy.reserved_cost_milli_usd_per_attempt,8000,90000,
    policy.maximum_input_tokens::bigint*policy.input_rate_micro_usd_per_token
      +8000::bigint*policy.output_rate_micro_usd_per_token,
    (policy.maximum_input_tokens::bigint*policy.input_rate_micro_usd_per_token
      +8000::bigint*policy.output_rate_micro_usd_per_token+999)/1000
  from app.sourcing_scoring_cost_policies policy
  cross join lateral (
    select policy.request_settings_json||pg_catalog.jsonb_build_object(
      'stage2MaximumOutputTokens',8000,
      'stage2TimeoutMilliseconds',90000
    ) value
  ) settings
  where policy.id='openai-gpt-5.6-terra-2026-09-12-v5'
    and policy.version_number=5
    and policy.prompt_version_id='a5080000-0000-4000-8000-000000000005'
    and policy.scoring_policy_version=2
    and policy.profile_schema_version=2
    and policy.input_schema_version=2
    and policy.maximum_output_tokens=4000
    and policy.request_timeout_milliseconds=30000
    and policy.reserved_cost_milli_usd_per_attempt=176;
  get diagnostics inserted_count = row_count;
  if inserted_count<>1 then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring cost policy V5 is unavailable.';
  end if;
end
$candidate_scoring_policy_v6$;

-- Automatic enrichment starts for a partially completed Crust Run too: the
-- selection ranks accepted Stage-1 evaluations only, so a result whose Stage-1
-- attempt failed is never enriched, and suppression, K and the budget are
-- unchanged.
create or replace function private.request_automatic_sourcing_enrichment(
  p_sourcing_run_id uuid,p_correlation_id uuid
)
returns void language plpgsql volatile security definer set search_path='' as $function$
declare run_record app.sourcing_runs%rowtype; job app.sourcing_run_jobs%rowtype;
  company_id_value uuid; event_id uuid:=pg_catalog.gen_random_uuid();
begin
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  select company_id into company_id_value from app.roles where id=run_record.role_id;
  if run_record.id is null or job.job_run_id is null or run_record.source<>'crust_search'
    or run_record.status not in ('completed','partially_completed')
    or job.enrichment_maximum_milli_credits=0
    or not private.sourcing_run_reads_enriched_evidence(p_sourcing_run_id)
    or not private.sourcing_run_candidate_signals_settled(p_sourcing_run_id)
    or not exists(select 1 from app.sourcing_enrichment_policies
      where activated_at is not null and retired_at is null)
    or exists(select 1 from app.sourcing_enrichment_work_items
      where sourcing_run_id=p_sourcing_run_id and source='automatic')
    or not exists(select 1 from private.select_sourcing_enrichment_candidates(p_sourcing_run_id,1))
  then return; end if;
  insert into app.outbox_events(
    id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,causation_id
  ) values (
    event_id,'sourcing_run',p_sourcing_run_id,
    'provena/sourcing-run.enrich.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',p_sourcing_run_id,'outboxEventId',event_id,
      'companyId',company_id_value,'roleId',run_record.role_id,'candidacyId',null,
      'correlationId',p_correlation_id,'causationId',null),
    1,'sourcing:run:'||p_sourcing_run_id::text||':enrichment:automatic',
    p_correlation_id,null
  ) on conflict(idempotency_key) do nothing;
end
$function$;

create or replace function private.reopen_sourcing_run_for_enrichment(p_sourcing_run_id uuid,p_now timestamptz)
returns bigint language plpgsql volatile security definer set search_path='' as $function$
declare revision_value bigint;
begin
  update app.sourcing_runs run_row
  set status='evaluating',completed_at=null,failure_code=null,failure_detail=null,
    completion_revision=run_row.completion_revision+1
  where run_row.id=p_sourcing_run_id
    and run_row.status in ('completed','partially_completed')
  returning run_row.completion_revision into revision_value;
  if revision_value is null then
    raise exception using errcode='40001',message='Sourcing Run is no longer completed.';
  end if;
  update app.strategy_expansion_proposals proposal
  set basis_invalidated_at=p_now,basis_invalidation_reason='sourcing_run_continued'
  where proposal.triggering_run_id=p_sourcing_run_id
    and proposal.status='pending' and proposal.basis_invalidated_at is null;
  update app.strategy_feedback_reviews review_row
  set basis_invalidated_at=p_now,basis_invalidation_reason='sourcing_run_continued'
  where review_row.after_sourcing_run_id=p_sourcing_run_id
    and review_row.status='pending' and review_row.basis_invalidated_at is null;
  return revision_value;
end
$function$;

select private.pro_211_patch_function(
  'private.register_sourcing_enrichment_work(uuid,uuid,uuid)',
  $old$    or run_record.status<>'completed'$old$,
  $new$    or run_record.status not in ('completed','partially_completed')$new$
);

-- Reconciliation offers the automatic request when a Run first becomes
-- partially completed, as it does when a Run completes.
select private.pro_211_patch_function(
  'private.reconcile_sourcing_run(uuid,uuid)',
  $old$        failure_detail='Accepted results retained; missing work may be retried or closed.'
      where run_row.id=p_sourcing_run_id returning * into run_record;$old$,
  $new$        failure_detail='Accepted results retained; missing work may be retried or closed.'
      where run_row.id=p_sourcing_run_id returning * into run_record;
      perform private.request_automatic_sourcing_enrichment(run_record.id,p_correlation_id);$new$
);

drop function private.pro_211_patch_function(pg_catalog.regprocedure, text, text, integer);

revoke all on function private.sourcing_scoring_stage_limits(text,integer)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

reset search_path;
reset role;
commit;
