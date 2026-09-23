begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- PRO-296: one complete, immutable evaluation per eligible run result.
do $preflight$
begin
  if exists (
    select 1 from app.candidate_evaluations ce
    group by ce.sourcing_run_result_id, ce.strategy_version_id
    having pg_catalog.count(*) > 1
  ) then
    raise exception using errcode='23514',
      message='sourcing_evaluation_duplicate_result_preflight';
  end if;
end
$preflight$;

alter table app.candidate_evaluations
  add column evaluation_kind text not null default 'judgement',
  alter column ai_run_id drop not null,
  alter column score drop not null,
  alter column tier drop not null,
  add constraint candidate_evaluations_kind_check check (
    (evaluation_kind='judgement' and ai_run_id is not null
      and score is not null and tier is not null
      and score between 0 and 100 and tier between 1 and 3
      and thresholds_version=1 and pg_catalog.btrim(ranking_reason)<>'')
    or (evaluation_kind='deterministic' and ai_run_id is null
      and score is not null and tier is not null
      and score between 0 and 100 and tier between 1 and 3
      and thresholds_version=1 and ranking_reason='signal_criteria_only')
    or (evaluation_kind='not_ranked' and ai_run_id is null
      and score is null and tier is null and thresholds_version=1
      and ranking_reason='no_scorable_ranking_criteria')
  ),
  add constraint candidate_evaluations_result_strategy_key
    unique (sourcing_run_result_id, strategy_version_id);

-- The existing uniqueness on (result, ai_run) stays as historical provenance.
create table app.sourcing_judgement_batches (
  evaluation_job_id uuid not null references app.job_runs(id) on delete restrict,
  batch_index integer not null check (batch_index >= 0),
  run_id uuid not null references app.sourcing_runs(id) on delete restrict,
  original_result_ids uuid[] not null check (
    pg_catalog.cardinality(original_result_ids) between 1 and 25),
  status text not null default 'pending' check (
    status in ('pending','processing','settled','exhausted')),
  attempt_count smallint not null default 0 check (attempt_count between 0 and 3),
  current_ai_run_id uuid references app.ai_runs(id) on delete restrict,
  claim_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_judgement_batches_pkey primary key (evaluation_job_id,batch_index),
  constraint sourcing_judgement_batches_claim_check check (
    (status='processing' and current_ai_run_id is not null
      and claim_token is not null and lease_expires_at is not null)
    or (status<>'processing' and current_ai_run_id is null
      and claim_token is null and lease_expires_at is null)
  )
);
create index sourcing_judgement_batches_due_idx
  on app.sourcing_judgement_batches(lease_expires_at)
  where status='processing';
create index sourcing_judgement_batches_run_idx
  on app.sourcing_judgement_batches(run_id,evaluation_job_id);
alter table app.sourcing_judgement_batches enable row level security;
revoke all on app.sourcing_judgement_batches from public,anon,authenticated,
  service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,
  provena_release_operator,provena_backup;
grant select on app.sourcing_judgement_batches to provena_backup;
create policy backup_select on app.sourcing_judgement_batches
  for select to provena_backup using (true);

-- A single protected read is reused by finalization, repair and admission.
-- It counts distinct *valid result coverage*, never raw evaluation rows.
create function private.sourcing_run_evaluation_coverage(p_run_id uuid)
returns table(eligible_count integer,scored_count integer,missing_count integer,
  inconsistent_evidence boolean)
language sql stable security definer set search_path=''
as $function$
  with run_scope as (
    select sr.id,sr.strategy_version_id,sv.filters_json,
      (select pg_catalog.count(*)::integer
       from pg_catalog.jsonb_array_elements(
         coalesce(sv.filters_json->'ranking','[]'::jsonb)) rank_criterion(value)
       where rank_criterion.value->>'kind'='judgement') as judgement_count
    from app.sourcing_runs sr
    join app.strategy_versions sv on sv.id=sr.strategy_version_id
    where sr.id=p_run_id
  ), eligible as (
    select rr.id,rr.sourcing_run_id,rr.role_id,rr.person_id,rr.profile_snapshot_id,
      rr.strategy_version_id,rr.match_score,rs.judgement_count
    from run_scope rs
    join app.sourcing_run_results rr on rr.sourcing_run_id=rs.id
      and rr.eligibility='eligible'
  ), checked as (
    select e.id,
      (select pg_catalog.count(*) from app.candidate_evaluations ce
       where ce.sourcing_run_result_id=e.id) as evaluation_count,
      exists (
        select 1 from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=e.id
          and ce.role_id=e.role_id and ce.person_id=e.person_id
          and ce.profile_snapshot_id=e.profile_snapshot_id
          and ce.strategy_version_id=e.strategy_version_id
          and (
            (e.judgement_count=0 and (
              (e.match_score is not null and ce.evaluation_kind='deterministic'
                and ce.score=e.match_score and ce.tier=case
                  when ce.score>=80 then 1 when ce.score>=50 then 2 else 3 end)
              or (e.match_score is null and ce.evaluation_kind='not_ranked'
                and ce.score is null and ce.tier is null)))
            or (e.judgement_count>0 and ce.evaluation_kind='judgement'
              and exists (select 1 from app.ai_runs ai
                join app.job_runs job on job.id::text=ai.input_manifest_json->>'jobId'
                  and job.job_type='evaluate-sourcing-run-v1'
                  and job.subject_type='sourcing_run'
                  and job.subject_id=e.sourcing_run_id
                where ai.id=ce.ai_run_id
                  and ai.capability='sourcing_profile_judgement')
              and exists (select 1 from app.ai_run_sources src
                join app.person_profile_snapshots ps
                  on ps.id=e.profile_snapshot_id and ps.person_id=e.person_id
                where src.ai_run_id=ce.ai_run_id
                  and src.source_type='person_profile_snapshot'
                  and src.source_id=e.profile_snapshot_id
                  and src.source_label=e.id::text
                  and src.content_checksum=ps.content_checksum)
              and (select pg_catalog.count(*) from app.strategy_criteria sc
                where sc.strategy_version_id=e.strategy_version_id
                  and sc.criterion_key like 'judgement|%')=e.judgement_count
              and (select pg_catalog.count(*) from app.criterion_evaluations c
                where c.candidate_evaluation_id=ce.id)=e.judgement_count
              and not exists (
                select 1 from app.strategy_criteria sc
                where sc.strategy_version_id=e.strategy_version_id
                  and sc.criterion_key like 'judgement|%'
                  and not exists (select 1 from app.criterion_evaluations c
                    where c.candidate_evaluation_id=ce.id
                      and c.strategy_criterion_id=sc.id)
              ))
          )
      ) as valid_evaluation
    from eligible e
  )
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter (
      where evaluation_count=1 and valid_evaluation)::integer,
    pg_catalog.count(*) filter (
      where evaluation_count<>1 or not valid_evaluation)::integer,
    coalesce(pg_catalog.bool_or(evaluation_count>1
      or (evaluation_count=1 and not valid_evaluation)),false)
  from checked;
$function$;
revoke all on function private.sourcing_run_evaluation_coverage(uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
    provena_web,provena_worker,provena_backup;

-- Backfill honest local evidence for completed strategies with no judgement.
insert into app.candidate_evaluations(
  sourcing_run_result_id,role_id,person_id,candidacy_id,strategy_version_id,
  profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,
  evaluation_kind)
select rr.id,rr.role_id,rr.person_id,rr.candidacy_id,rr.strategy_version_id,
  rr.profile_snapshot_id,null,rr.match_score,
  case when rr.match_score>=80 then 1 when rr.match_score>=50 then 2
    when rr.match_score is not null then 3 else null end,
  case when rr.match_score is null then 'no_scorable_ranking_criteria'
    else 'signal_criteria_only' end,1,
  case when rr.match_score is null then 'not_ranked' else 'deterministic' end
from app.sourcing_run_results rr
join app.sourcing_runs sr on sr.id=rr.sourcing_run_id
join app.strategy_versions sv on sv.id=rr.strategy_version_id
where sr.status='completed'::app.run_status and rr.eligibility='eligible'
  and not exists (select 1 from app.candidate_evaluations ce
    where ce.sourcing_run_result_id=rr.id)
  and not exists (
    select 1 from pg_catalog.jsonb_array_elements(
      coalesce(sv.filters_json->'ranking','[]'::jsonb)) criterion(value)
    where criterion.value->>'kind'='judgement');

alter table app.sourcing_runs drop constraint sourcing_runs_failure_code_check;
alter table app.sourcing_runs add constraint sourcing_runs_failure_code_check check (
  failure_code is null or failure_code in (
    'configuration_unavailable','provider_authentication_failed','provider_credits_exhausted',
    'provider_not_entitled','provider_rate_limited','provider_invalid_request',
    'provider_unavailable','provider_timeout','provider_response_invalid',
    'sourcing_search_outcome_unknown','sourcing_run_spec_invalid',
    'workflow_retries_exhausted','role_inactive','sourcing_scoring_incomplete'));
update app.sourcing_runs sr
set status='failed'::app.run_status,failure_code='sourcing_scoring_incomplete'
where sr.status='completed'::app.run_status
  and exists (select 1 from private.sourcing_run_evaluation_coverage(sr.id) c
    where c.missing_count>0 or c.inconsistent_evidence);

-- Pin one prompt and immutable 25-result cohorts on the first begin. The
-- PRO-295 checked wrapper retains the Company -> Role -> job/run lock order.
create or replace function private.begin_sourcing_run_evaluation_unchecked(p_job_id uuid)
returns table(outcome text,run_id uuid,batch_count integer)
language plpgsql volatile security definer set search_path=''
as $function$
declare job_record app.job_runs%rowtype; run_record app.sourcing_runs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype; cohort_count integer;
begin
  select j.* into job_record from app.job_runs j
    where j.id=p_job_id and j.job_type='evaluate-sourcing-run-v1'
      and j.subject_type='sourcing_run' for update;
  if job_record.id is null then
    return query select 'not_found'::text,null::uuid,null::integer; return;
  end if;
  if job_record.status in ('succeeded'::app.work_status,'failed'::app.work_status,
    'dead_lettered'::app.work_status,'cancelled'::app.work_status) then
    return query select 'already_settled'::text,job_record.subject_id,null::integer;
    return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if run_record.id is null or run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=job_record.subject_id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'stale'::text,job_record.subject_id,null::integer; return;
  end if;
  -- The original F13 worker materializes the strategy criteria; keep its
  -- exact definition, but do not call its old claim/settlement paths.
  insert into app.strategy_criteria(strategy_version_id,criterion_key,label,
    description,effect,weight_label,weight,ordinal)
  select run_record.strategy_version_id,'judgement|'||(criterion.value->>'text'),
    criterion.value->>'text',criterion.value->>'text','positive',
    criterion.value->>'weight',case criterion.value->>'weight'
      when 'high' then 3 when 'medium' then 2 else 1 end,
    (criterion.ordinality-1)::integer
  from app.strategy_versions sv,
    pg_catalog.jsonb_array_elements(coalesce(sv.filters_json->'ranking','[]'::jsonb))
      with ordinality criterion(value,ordinality)
  where sv.id=run_record.strategy_version_id
    and criterion.value->>'kind'='judgement'
  on conflict (strategy_version_id,criterion_key) do nothing;

  if job_record.input_json->>'promptVersionId' is null then
    select p.* into prompt_record from app.ai_prompt_versions p
      where p.capability='sourcing_profile_judgement'
        and p.activated_at is not null and p.retired_at is null
      order by p.version_number desc limit 1;
    if prompt_record.id is not null then
      update app.job_runs j set input_json=j.input_json||
        pg_catalog.jsonb_build_object('promptVersionId',prompt_record.id,
          'model',prompt_record.model_default)
      where j.id=p_job_id;
    end if;
  end if;

  insert into app.sourcing_judgement_batches(evaluation_job_id,batch_index,
    run_id,original_result_ids)
  select p_job_id,cohort.batch_index,run_record.id,
    pg_catalog.array_agg(cohort.id order by cohort.provider_rank,cohort.id)
  from (
    select rr.id,rr.provider_rank,
      ((pg_catalog.row_number() over(order by rr.provider_rank,rr.id)-1)/25)::integer
        as batch_index
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=run_record.id and rr.eligibility='eligible'
  ) cohort
  group by cohort.batch_index
  on conflict (evaluation_job_id,batch_index) do nothing;
  select pg_catalog.count(*)::integer into cohort_count
    from app.sourcing_judgement_batches b where b.evaluation_job_id=p_job_id;
  update app.job_runs j set status='processing'::app.work_status,
    started_at=coalesce(j.started_at,pg_catalog.transaction_timestamp()),
    heartbeat_at=pg_catalog.transaction_timestamp(),
    execution_attempt_count=j.execution_attempt_count+1
  where j.id=p_job_id;
  return query select 'claimed'::text,run_record.id,cohort_count;
end
$function$;

-- Replace both old begin signatures: a claim must carry a durable token and
-- attempt. The old unchecked helper may no longer mint AI runs.
drop function private.begin_sourcing_judgement_batch(uuid,integer);
drop function private.begin_sourcing_judgement_batch_unchecked(uuid,integer);
create function private.begin_sourcing_judgement_batch(p_job_id uuid,p_batch_index integer)
returns table(outcome text,ai_run_id uuid,claim_token uuid,attempt_number integer,
  prompt_template text,output_schema_json jsonb,model text,criteria_json jsonb,
  rows_json jsonb)
language plpgsql volatile security definer set search_path=''
as $function$
declare job_record app.job_runs%rowtype; run_record app.sourcing_runs%rowtype;
  company_record app.companies%rowtype; role_record app.roles%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  batch_record app.sourcing_judgement_batches%rowtype;
  rows_agg jsonb; criteria_agg jsonb; new_ai_run_id uuid;
  new_token uuid; now_value timestamptz; original_count integer;
  missing_count integer;
begin
  if p_batch_index is null or p_batch_index<0 then
    raise exception using errcode='22023',message='invalid_sourcing_batch_index';
  end if;
  select sr.* into run_record from app.job_runs j join app.sourcing_runs sr
    on sr.id=j.subject_id where j.id=p_job_id
      and j.job_type='evaluate-sourcing-run-v1';
  if run_record.id is null then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  select c.* into company_record from app.companies c join app.roles r
    on r.company_id=c.id where r.id=run_record.role_id for share of c;
  select r.* into role_record from app.roles r where r.id=run_record.role_id
    and r.company_id=company_record.id for share;
  select j.* into job_record from app.job_runs j where j.id=p_job_id for update;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if company_record.status is distinct from 'active'::app.company_status
    or role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_inactive'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  if job_record.status<>'processing'::app.work_status
    or run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=run_record.id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  select b.* into batch_record from app.sourcing_judgement_batches b
    where b.evaluation_job_id=p_job_id and b.batch_index=p_batch_index for update;
  if batch_record.evaluation_job_id is null then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  now_value:=pg_catalog.clock_timestamp();
  select pg_catalog.cardinality(batch_record.original_result_ids) into original_count;
  select pg_catalog.count(*)::integer into missing_count
  from pg_catalog.unnest(batch_record.original_result_ids) original(id)
  where not exists (select 1 from app.candidate_evaluations ce
    where ce.sourcing_run_result_id=original.id
      and ce.strategy_version_id=run_record.strategy_version_id);
  if missing_count=0 then
    if batch_record.status='processing' then
      update app.ai_runs ai set status='failed'::app.work_status,
        error_code='sourcing_profile_judgement_output_invalid',
        output_json=pg_catalog.jsonb_build_object('reason','attempt_expired'),
        output_schema_version=1,completed_at=now_value
      where ai.id=batch_record.current_ai_run_id
        and ai.status='processing'::app.work_status;
    end if;
    update app.sourcing_judgement_batches b set status='settled',
      current_ai_run_id=null,claim_token=null,lease_expires_at=null,
      updated_at=now_value where b.evaluation_job_id=p_job_id
        and b.batch_index=p_batch_index;
    return query select 'already_scored'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  if batch_record.status='processing'
    and batch_record.lease_expires_at>now_value then
    return query select 'busy'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  if batch_record.status='processing' then
    update app.ai_runs ai set status='failed'::app.work_status,
      error_code='sourcing_profile_judgement_output_invalid',
      output_json=pg_catalog.jsonb_build_object('reason','attempt_expired',
        'attemptNumber',batch_record.attempt_count,'expectedCount',missing_count),
      output_schema_version=1,completed_at=now_value
    where ai.id=batch_record.current_ai_run_id
      and ai.status='processing'::app.work_status;
    update app.sourcing_judgement_batches b set status='pending',
      current_ai_run_id=null,claim_token=null,lease_expires_at=null,
      updated_at=now_value where b.evaluation_job_id=p_job_id
        and b.batch_index=p_batch_index;
  end if;
  if batch_record.status='exhausted' or batch_record.attempt_count>=3 then
    update app.sourcing_judgement_batches b set status='exhausted',
      updated_at=now_value where b.evaluation_job_id=p_job_id
        and b.batch_index=p_batch_index;
    return query select 'retry_exhausted'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  select p.* into prompt_record from app.ai_prompt_versions p
    where p.id=(job_record.input_json->>'promptVersionId')::uuid
      and p.capability='sourcing_profile_judgement';
  if prompt_record.id is null or prompt_record.model_default
      is distinct from job_record.input_json->>'model' then
    return query select 'prompt_unavailable'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'strategyCriterionId',sc.id,'text',sc.description,
      'weight',sc.weight_label) order by sc.ordinal),'[]'::jsonb)
    into criteria_agg
  from app.strategy_criteria sc where sc.strategy_version_id=run_record.strategy_version_id
    and sc.criterion_key like 'judgement|%';
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'resultId',rr.id,'profileSnapshotId',rr.profile_snapshot_id,
      'contentChecksum',ps.content_checksum,'profileJson',ps.profile_json,
      'signalScoresJson',rr.signal_scores_json)
      order by original.ordinality),'[]'::jsonb) into rows_agg
  from pg_catalog.unnest(batch_record.original_result_ids)
    with ordinality original(id,ordinality)
  join app.sourcing_run_results rr on rr.id=original.id
    and rr.sourcing_run_id=run_record.id and rr.eligibility='eligible'
    and rr.strategy_version_id=run_record.strategy_version_id
  join app.person_profile_snapshots ps on ps.id=rr.profile_snapshot_id
    and ps.person_id=rr.person_id
  where not exists (select 1 from app.candidate_evaluations ce
    where ce.sourcing_run_result_id=rr.id);
  if pg_catalog.jsonb_array_length(rows_agg)<>missing_count then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::jsonb,null::jsonb; return;
  end if;
  new_ai_run_id:=pg_catalog.gen_random_uuid();
  new_token:=pg_catalog.gen_random_uuid();
  insert into app.ai_runs(id,capability,prompt_version_id,provider,model,status,
    idempotency_key,input_manifest_json,started_at)
  values(new_ai_run_id,'sourcing_profile_judgement',prompt_record.id,
    prompt_record.provider,prompt_record.model_default,'processing'::app.work_status,
    p_job_id::text||':'||p_batch_index::text||':'||(batch_record.attempt_count+1)::text,
    pg_catalog.jsonb_build_object('jobId',p_job_id,'batchIndex',p_batch_index,
      'attemptNumber',batch_record.attempt_count+1,
      'resultIds',(select pg_catalog.jsonb_agg(value->'resultId')
        from pg_catalog.jsonb_array_elements(rows_agg))),now_value);
  insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,
    content_checksum,source_label)
  select new_ai_run_id,(entry.ordinality-1)::integer,'person_profile_snapshot',
    (entry.value->>'profileSnapshotId')::uuid,entry.value->>'contentChecksum',
    entry.value->>'resultId'
  from pg_catalog.jsonb_array_elements(rows_agg)
    with ordinality entry(value,ordinality);
  update app.sourcing_judgement_batches b set status='processing',
    attempt_count=b.attempt_count+1,current_ai_run_id=new_ai_run_id,
    claim_token=new_token,lease_expires_at=now_value+interval '120 seconds',
    updated_at=now_value where b.evaluation_job_id=p_job_id
      and b.batch_index=p_batch_index;
  update app.job_runs j set heartbeat_at=now_value where j.id=p_job_id;
  return query select 'claimed'::text,new_ai_run_id,new_token,
    (batch_record.attempt_count+1)::integer,prompt_record.prompt_template,
    prompt_record.output_schema_json,prompt_record.model_default,
    criteria_agg,rows_agg;
end
$function$;

-- One atomic settlement retains independently valid profiles and accounts for
-- a paid invalid attempt. Old complete/fail doors are removed below.
create function private.settle_sourcing_judgement_batch(
  p_job_id uuid,p_batch_index integer,p_ai_run_id uuid,p_claim_token uuid,
  p_rows jsonb,p_diagnostics jsonb,p_error_code text,p_retryable boolean,
  p_input_token_count integer,p_output_token_count integer,p_cost_minor bigint)
returns table(outcome text,scored_count integer)
language plpgsql volatile security definer set search_path=''
as $function$
declare run_record app.sourcing_runs%rowtype; role_record app.roles%rowtype;
  company_record app.companies%rowtype; job_record app.job_runs%rowtype;
  batch_record app.sourcing_judgement_batches%rowtype;
  ai_record app.ai_runs%rowtype; result_record app.sourcing_run_results%rowtype;
  row_value jsonb; assessment_value jsonb; new_evaluation_id uuid;
  criteria_total integer; expected_count integer; scored_delta integer:=0;
  missing_after integer; reason_key text; reason_value jsonb;
  source_record app.ai_run_sources%rowtype; now_value timestamptz;
  settlement_hash text;
begin
  if p_batch_index is null or p_batch_index<0 or p_ai_run_id is null
    or p_claim_token is null or p_rows is null
    or pg_catalog.jsonb_typeof(p_rows)<>'array'
    or pg_catalog.jsonb_array_length(p_rows)>25
    or p_diagnostics is null or pg_catalog.jsonb_typeof(p_diagnostics)<>'object'
    or p_retryable is null
    or p_input_token_count is null or p_input_token_count<0
    or p_output_token_count is null or p_output_token_count<0
    or p_cost_minor is null or p_cost_minor<0
    or (p_error_code is not null and p_error_code not in (
      'configuration_unavailable','provider_authentication_failed',
      'provider_credits_exhausted','provider_permission_denied',
      'provider_rate_limited','provider_refused','provider_timeout',
      'provider_unavailable','provider_unknown_failure',
      'sourcing_profile_judgement_output_invalid')) then
    raise exception using errcode='22023',message='invalid_sourcing_batch_settlement';
  end if;
  select sr.* into run_record from app.job_runs j join app.sourcing_runs sr
    on sr.id=j.subject_id where j.id=p_job_id
      and j.job_type='evaluate-sourcing-run-v1';
  if run_record.id is null then
    return query select 'stale'::text,null::integer; return;
  end if;
  select c.* into company_record from app.companies c join app.roles r
    on r.company_id=c.id where r.id=run_record.role_id for share of c;
  select r.* into role_record from app.roles r where r.id=run_record.role_id
    and r.company_id=company_record.id for share;
  select j.* into job_record from app.job_runs j where j.id=p_job_id for update;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if company_record.status is distinct from 'active'::app.company_status
    or role_record.status is distinct from 'active'::app.role_status
    or job_record.status<>'processing'::app.work_status
    or run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=run_record.id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'stale'::text,null::integer; return;
  end if;
  select b.* into batch_record from app.sourcing_judgement_batches b
    where b.evaluation_job_id=p_job_id and b.batch_index=p_batch_index for update;
  now_value:=pg_catalog.clock_timestamp();
  select ai.* into ai_record from app.ai_runs ai where ai.id=p_ai_run_id for update;
  settlement_hash:=pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('jobId',p_job_id,'batchIndex',p_batch_index,
      'aiRunId',p_ai_run_id,'claimToken',p_claim_token,'rows',p_rows,
      'diagnostics',p_diagnostics,'errorCode',p_error_code,
      'retryable',p_retryable,'inputTokens',p_input_token_count,
      'outputTokens',p_output_token_count,'costMinor',p_cost_minor)::text,
    'UTF8'),'sha256'),'hex');
  if ai_record.id is not null
    and ai_record.status in ('succeeded'::app.work_status,
      'failed'::app.work_status)
    and ai_record.input_manifest_json->>'jobId'=p_job_id::text
    and (ai_record.input_manifest_json->>'batchIndex')::integer=p_batch_index
    and ai_record.output_json->>'settlementHash'=settlement_hash then
    return query select 'replayed'::text,
      (ai_record.output_json->>'scoredCount')::integer;
    return;
  end if;
  if batch_record.evaluation_job_id is null
    or batch_record.status is distinct from 'processing'
    or batch_record.claim_token is distinct from p_claim_token
    or batch_record.current_ai_run_id is distinct from p_ai_run_id
    or batch_record.lease_expires_at is null
    or batch_record.lease_expires_at<=now_value then
    return query select 'stale'::text,null::integer; return;
  end if;
  if ai_record.id is null
    or ai_record.status is distinct from 'processing'::app.work_status
    or ai_record.capability<>'sourcing_profile_judgement'
    or ai_record.prompt_version_id is distinct from
      (job_record.input_json->>'promptVersionId')::uuid
    or ai_record.model is distinct from job_record.input_json->>'model'
    or ai_record.input_manifest_json->>'jobId' is distinct from p_job_id::text
    or (ai_record.input_manifest_json->>'batchIndex')::integer
      is distinct from p_batch_index
    or (ai_record.input_manifest_json->>'attemptNumber')::integer
      is distinct from batch_record.attempt_count then
    return query select 'stale'::text,null::integer; return;
  end if;
  expected_count:=pg_catalog.jsonb_array_length(
    ai_record.input_manifest_json->'resultIds');
  if expected_count<1 or expected_count>25
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_diagnostics))<>5
    or exists (select 1 from pg_catalog.jsonb_object_keys(p_diagnostics) keys(key)
      where keys.key not in ('expectedCount','validCount','missingCount',
        'invalidCount','reasons'))
    or pg_catalog.jsonb_typeof(p_diagnostics->'expectedCount')<>'number'
    or pg_catalog.jsonb_typeof(p_diagnostics->'validCount')<>'number'
    or pg_catalog.jsonb_typeof(p_diagnostics->'missingCount')<>'number'
    or pg_catalog.jsonb_typeof(p_diagnostics->'invalidCount')<>'number'
    or pg_catalog.jsonb_array_length(p_rows)>expected_count
    or p_diagnostics->>'expectedCount' is distinct from expected_count::text
    or p_diagnostics->>'validCount' is distinct from
      pg_catalog.jsonb_array_length(p_rows)::text
    or p_diagnostics->>'missingCount' is distinct from
      (expected_count-pg_catalog.jsonb_array_length(p_rows))::text
    or (p_diagnostics->>'invalidCount')::integer not between 0 and
      expected_count-pg_catalog.jsonb_array_length(p_rows)
    or pg_catalog.jsonb_typeof(p_diagnostics->'reasons')<>'object'
    or (p_error_code is null and pg_catalog.jsonb_array_length(p_rows)<>expected_count)
  then
    raise exception using errcode='22023',message='invalid_sourcing_batch_diagnostics';
  end if;
  for reason_key,reason_value in
    select key,value from pg_catalog.jsonb_each(p_diagnostics->'reasons')
  loop
    if reason_key not in ('malformed_json','invalid_envelope',
      'invalid_profile_shape','missing_profile_refs','duplicate_profile_refs',
      'unexpected_profile_refs','missing_criteria','duplicate_criteria',
      'unexpected_criteria','invalid_verdict','response_incomplete',
      'attempt_expired')
      or pg_catalog.jsonb_typeof(reason_value)<>'number'
      or (reason_value::text)::numeric<>pg_catalog.floor((reason_value::text)::numeric)
      or (reason_value::text)::integer not between 1 and 25 then
      raise exception using errcode='22023',message='invalid_sourcing_batch_diagnostics';
    end if;
  end loop;
  select pg_catalog.count(*)::integer into criteria_total
  from app.strategy_criteria sc where sc.strategy_version_id=run_record.strategy_version_id
    and sc.criterion_key like 'judgement|%';
  if criteria_total<1 then
    raise exception using errcode='23514',message='sourcing_criteria_unavailable';
  end if;
  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows)
  loop
    if pg_catalog.jsonb_typeof(row_value)<>'object' or
      row_value->>'resultId' is null then
      raise exception using errcode='22023',message='invalid_sourcing_batch_candidate';
    end if;
    select rr.* into result_record from app.sourcing_run_results rr
      where rr.id=(row_value->>'resultId')::uuid
        and rr.sourcing_run_id=run_record.id and rr.eligibility='eligible'
        and rr.strategy_version_id=run_record.strategy_version_id
        and rr.id=any(batch_record.original_result_ids) for update;
    if result_record.id is null
      or not (ai_record.input_manifest_json->'resultIds')
        @> pg_catalog.jsonb_build_array(result_record.id)
      or exists (select 1 from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=result_record.id)
      or exists (select 1 from pg_catalog.jsonb_array_elements(p_rows) duplicate(value)
        where duplicate.value->>'resultId'=result_record.id::text
        group by duplicate.value->>'resultId' having pg_catalog.count(*)>1)
    then
      raise exception using errcode='23514',message='sourcing_batch_source_mismatch';
    end if;
    select src.* into source_record from app.ai_run_sources src
      where src.ai_run_id=p_ai_run_id
        and src.source_type='person_profile_snapshot'
        and src.source_id=result_record.profile_snapshot_id
        and src.source_label=result_record.id::text;
    if source_record.ai_run_id is null or not exists (
      select 1 from app.person_profile_snapshots ps
      where ps.id=result_record.profile_snapshot_id
        and ps.person_id=result_record.person_id
        and ps.content_checksum=source_record.content_checksum) then
      raise exception using errcode='23514',message='sourcing_batch_source_mismatch';
    end if;
    if row_value->>'score' is null
      or row_value->>'tier' is null
      or row_value->>'rankingReason' is null
      or row_value->>'thresholdsVersion' is null
      or (row_value->>'score')::numeric not between 0 and 100
      or (row_value->>'tier')::integer not in (1,2,3)
      or pg_catalog.btrim(row_value->>'rankingReason')=''
      or pg_catalog.length(row_value->>'rankingReason')>400
      or (row_value->>'thresholdsVersion')::integer<>1
      or pg_catalog.jsonb_typeof(row_value->'assessments')<>'array'
      or pg_catalog.jsonb_array_length(row_value->'assessments')<>criteria_total then
      raise exception using errcode='22023',message='invalid_sourcing_batch_candidate';
    end if;
    new_evaluation_id:=pg_catalog.gen_random_uuid();
    insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,
      person_id,candidacy_id,strategy_version_id,profile_snapshot_id,
      ai_run_id,score,tier,ranking_reason,thresholds_version,evaluation_kind)
    values(new_evaluation_id,result_record.id,result_record.role_id,
      result_record.person_id,result_record.candidacy_id,
      run_record.strategy_version_id,result_record.profile_snapshot_id,
      p_ai_run_id,(row_value->>'score')::numeric,
      (row_value->>'tier')::smallint,row_value->>'rankingReason',1,'judgement');
    for assessment_value in select value from
      pg_catalog.jsonb_array_elements(row_value->'assessments')
    loop
      if assessment_value->>'outcome' is null
        or assessment_value->>'strategyCriterionId' is null
        or assessment_value->>'explanation' is null
        or assessment_value->>'scoreContribution' is null
        or (assessment_value->>'outcome') not in
        ('matched','partial','missed','unknown')
        or not exists (select 1 from app.strategy_criteria sc
          where sc.id=(assessment_value->>'strategyCriterionId')::uuid
            and sc.strategy_version_id=run_record.strategy_version_id
            and sc.criterion_key like 'judgement|%')
        or pg_catalog.btrim(assessment_value->>'explanation')=''
        or pg_catalog.length(assessment_value->>'explanation')>300
        or (assessment_value->>'scoreContribution')::numeric not between -100 and 100
      then
        raise exception using errcode='22023',message='invalid_sourcing_batch_assessment';
      end if;
      insert into app.criterion_evaluations(candidate_evaluation_id,
        strategy_criterion_id,strategy_version_id,outcome,score_contribution,
        explanation,evidence_json)
      values(new_evaluation_id,(assessment_value->>'strategyCriterionId')::uuid,
        run_record.strategy_version_id,assessment_value->>'outcome',
        (assessment_value->>'scoreContribution')::numeric,
        assessment_value->>'explanation',
        pg_catalog.jsonb_build_object('schemaVersion',1));
    end loop;
    -- Only current, unreviewed sourcing evidence may update the shared
    -- Candidacy projection. A repair of an older run stays run-pinned.
    update app.candidacies cand set current_tier=(row_value->>'tier')::smallint,
      current_score=(row_value->>'score')::numeric,
      current_ranking_reason=row_value->>'rankingReason',
      latest_evaluation_id=new_evaluation_id,
      lock_version=cand.lock_version+1,updated_at=now_value
    where cand.id=result_record.candidacy_id
      and cand.current_pipeline_state='surfaced'::app.candidate_pipeline_state
      and result_record.review_disposition='pending'
      and (cand.current_profile_snapshot_id is null
        or cand.current_profile_snapshot_id=result_record.profile_snapshot_id)
      and not exists (
        select 1 from app.candidate_evaluations prior
        join app.sourcing_run_results prior_result
          on prior_result.id=prior.sourcing_run_result_id
        join app.sourcing_runs prior_run on prior_run.id=prior_result.sourcing_run_id
        where prior.id=cand.latest_evaluation_id
          and prior_run.run_number>run_record.run_number);
    scored_delta:=scored_delta+1;
  end loop;
  select pg_catalog.count(*)::integer into missing_after
  from pg_catalog.unnest(batch_record.original_result_ids) original(id)
  where not exists (select 1 from app.candidate_evaluations ce
    where ce.sourcing_run_result_id=original.id
      and ce.strategy_version_id=run_record.strategy_version_id);
  update app.ai_runs ai set status=case when p_error_code is null
      then 'succeeded'::app.work_status else 'failed'::app.work_status end,
    error_code=p_error_code,
    output_json=pg_catalog.jsonb_build_object(
      'attemptNumber',batch_record.attempt_count,
      'diagnostics',p_diagnostics,'scoredCount',scored_delta,
      'settlementHash',settlement_hash),
    output_schema_version=1,input_token_count=p_input_token_count,
    output_token_count=p_output_token_count,
    total_token_count=p_input_token_count+p_output_token_count,
    cost_minor=p_cost_minor,completed_at=now_value
  where ai.id=p_ai_run_id;
  update app.sourcing_judgement_batches b set
    status=case when missing_after=0 then 'settled'
      when not p_retryable or b.attempt_count>=3 then 'exhausted'
      else 'pending' end,
    current_ai_run_id=null,claim_token=null,lease_expires_at=null,
    updated_at=now_value where b.evaluation_job_id=p_job_id
      and b.batch_index=p_batch_index;
  update app.job_runs j set heartbeat_at=now_value where j.id=p_job_id;
  return query select 'settled'::text,scored_delta;
end
$function$;

drop function private.complete_sourcing_judgement_batch(uuid,uuid,jsonb,integer,integer,bigint);
drop function private.fail_sourcing_judgement_batch(uuid,uuid,text);

create or replace function private.finalize_sourcing_run_evaluation_unchecked(p_job_id uuid)
returns table(outcome text,run_id uuid,scored_count integer,eligible_count integer)
language plpgsql volatile security definer set search_path=''
as $function$
declare job_record app.job_runs%rowtype; run_record app.sourcing_runs%rowtype;
  coverage_record record; now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  select j.* into job_record from app.job_runs j
    where j.id=p_job_id and j.job_type='evaluate-sourcing-run-v1'
      and j.subject_type='sourcing_run' for update;
  if job_record.id is null then
    return query select 'not_found'::text,null::uuid,null::integer,null::integer;
    return;
  end if;
  if job_record.status='succeeded'::app.work_status then
    return query select 'replayed'::text,job_record.subject_id,null::integer,null::integer;
    return;
  end if;
  if job_record.status in ('failed'::app.work_status,
    'dead_lettered'::app.work_status,'cancelled'::app.work_status) then
    return query select 'already_settled'::text,job_record.subject_id,
      null::integer,null::integer; return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if run_record.id is null then
    return query select 'not_found'::text,null::uuid,null::integer,null::integer;
    return;
  end if;
  if run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=run_record.id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'replayed'::text,run_record.id,null::integer,null::integer;
    return;
  end if;
  if exists (select 1 from app.sourcing_judgement_batches b
    where b.evaluation_job_id=p_job_id and b.status='processing'
      and b.lease_expires_at>now_value) then
    return query select 'busy'::text,run_record.id,null::integer,null::integer;
    return;
  end if;
  -- A claim that outlived the 120-second deadline cannot write after this
  -- point. Keep its evidence and paid-attempt count, then fail incomplete.
  update app.ai_runs ai set status='failed'::app.work_status,
    error_code='sourcing_profile_judgement_output_invalid',
    output_json=pg_catalog.jsonb_build_object('reason','attempt_expired'),
    output_schema_version=1,completed_at=now_value
  from app.sourcing_judgement_batches b
  where b.evaluation_job_id=p_job_id and b.status='processing'
    and b.lease_expires_at<=now_value and ai.id=b.current_ai_run_id
    and ai.status='processing'::app.work_status;
  update app.sourcing_judgement_batches b set status='exhausted',
    current_ai_run_id=null,claim_token=null,lease_expires_at=null,
    updated_at=now_value
  where b.evaluation_job_id=p_job_id and b.status='processing'
    and b.lease_expires_at<=now_value;
  select * into coverage_record
  from private.sourcing_run_evaluation_coverage(run_record.id);
  if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence then
    update app.sourcing_runs sr set status='failed'::app.run_status,
      failure_code='sourcing_scoring_incomplete',completed_at=now_value
    where sr.id=run_record.id;
    update app.job_runs j set status='failed'::app.work_status,
      error_code='sourcing_scoring_incomplete',completed_at=now_value,
      heartbeat_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'eligibleCount',coverage_record.eligible_count,
        'scoredCount',coverage_record.scored_count,
        'missingCount',coverage_record.missing_count)
    where j.id=p_job_id;
    return query select 'failed'::text,run_record.id,
      coverage_record.scored_count,coverage_record.eligible_count;
    return;
  end if;
  update app.sourcing_run_results rr set match_score=ce.score
  from app.candidate_evaluations ce
  where rr.sourcing_run_id=run_record.id and rr.eligibility='eligible'
    and ce.sourcing_run_result_id=rr.id
    and ce.strategy_version_id=run_record.strategy_version_id;
  with ranked as (
    select rr.id,pg_catalog.row_number() over (
      order by rr.match_score desc nulls last,rr.provider_rank asc,rr.id asc)
      as new_rank
    from app.sourcing_run_results rr where rr.sourcing_run_id=run_record.id
  )
  update app.sourcing_run_results rr set match_rank=ranked.new_rank+1000000
  from ranked where ranked.id=rr.id;
  update app.sourcing_run_results rr set match_rank=rr.match_rank-1000000
    where rr.sourcing_run_id=run_record.id;
  update app.sourcing_runs sr set status='completed'::app.run_status,
    failure_code=null,completed_at=now_value where sr.id=run_record.id;
  update app.job_runs j set status='succeeded'::app.work_status,
    error_code=null,completed_at=now_value,heartbeat_at=now_value,
    output_summary_json=pg_catalog.jsonb_build_object(
      'eligibleCount',coverage_record.eligible_count,
      'scoredCount',coverage_record.scored_count,
      'missingCount',0)
    where j.id=p_job_id;
  return query select 'completed'::text,run_record.id,
    coverage_record.scored_count,coverage_record.eligible_count;
end
$function$;

-- Replaces only the PRO-295 unchecked implementation; its Active Role
-- wrapper remains the runtime door.
create or replace function private.complete_sourcing_run_unchecked(
  p_job_id uuid,
  p_claim_token uuid,
  p_returned_count integer,
  p_quarantined_count integer,
  p_credits_used_milli bigint
)
returns table (
  outcome text,
  run_id uuid,
  net_new_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  computed_net_new_count integer;
  judgement_criteria_count integer;
  eligible_count integer;
  role_company_id uuid;
  evaluation_job_id uuid := pg_catalog.gen_random_uuid();
  evaluation_outbox_id uuid := pg_catalog.gen_random_uuid();
  coverage_record record;
begin
  if p_returned_count is null or p_returned_count < 0
    or p_quarantined_count is null or p_quarantined_count < 0
    or (p_credits_used_milli is not null and p_credits_used_milli < 0)
  then
    raise exception using errcode = '22023',
      message = 'Sourcing run completion input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    select run_row.id, run_row.net_new_count into run_record.id, computed_net_new_count
    from app.sourcing_runs as run_row
    where run_row.job_run_id = job_record.id;
    return query select 'replayed'::text, run_record.id, computed_net_new_count;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::uuid, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status
    or job_record.status <> 'processing'::app.work_status
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  select pg_catalog.count(*)::integer into computed_net_new_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id
    and result_row.is_net_new;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  select pg_catalog.count(*) into judgement_criteria_count
  from pg_catalog.jsonb_array_elements(
    coalesce(version_record.filters_json -> 'ranking', '[]'::jsonb)
  ) as element(value)
  where value ->> 'kind' = 'judgement';

  select pg_catalog.count(*) into eligible_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id
    and result_row.eligibility = 'eligible';

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = null,
    lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'returnedCount', p_returned_count,
      'quarantinedCount', p_quarantined_count,
      'netNewCount', computed_net_new_count
    )
  where job_row.id = job_record.id;

  if judgement_criteria_count > 0 and eligible_count > 0 then
    select role_row.company_id into role_company_id
    from app.roles as role_row
    where role_row.id = run_record.role_id;

    update app.sourcing_runs as run_row
    set status = 'evaluating'::app.run_status,
      returned_count = p_returned_count,
      net_new_count = computed_net_new_count,
      qualified_count = 0,
      credits_used_milli = p_credits_used_milli
    where run_row.id = run_record.id;

    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id
    ) values (
      evaluation_job_id, 'evaluate-sourcing-run-v1', 'bulk', 'sourcing_run',
      run_record.id, 'pending'::app.work_status, 1, run_record.id::text,
      pg_catalog.jsonb_build_object(
        'sourcingRunId', run_record.id, 'roleId', run_record.role_id,
        'companyId', role_company_id
      ),
      run_record.correlation_id
    )
    on conflict (job_type, idempotency_key, attempt_number) do nothing;

    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      evaluation_outbox_id, 'sourcing_run', run_record.id,
      'provena/sourcing-run.evaluation.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', run_record.correlation_id,
        'causationId', null,
        'outboxEventId', evaluation_outbox_id,
        'companyId', role_company_id,
        'roleId', run_record.role_id,
        'candidacyId', null,
        'recordId', evaluation_job_id
      ),
      1,
      'sourcing-run.evaluation.requested.v1:' || evaluation_job_id::text,
      run_record.correlation_id
    )
    on conflict (idempotency_key) do nothing;

    return query select 'evaluating'::text, run_record.id, computed_net_new_count;
    return;
  end if;

  -- A no-judgement result has local, run-pinned completion evidence. A null
  -- signal score stays honestly unranked, without AI lineage or invented 0.
  insert into app.candidate_evaluations(
    sourcing_run_result_id,role_id,person_id,candidacy_id,strategy_version_id,
    profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,
    evaluation_kind)
  select rr.id,rr.role_id,rr.person_id,rr.candidacy_id,rr.strategy_version_id,
    rr.profile_snapshot_id,null,rr.match_score,
    case when rr.match_score>=80 then 1 when rr.match_score>=50 then 2
      when rr.match_score is not null then 3 else null end,
    case when rr.match_score is null then 'no_scorable_ranking_criteria'
      else 'signal_criteria_only' end,1,
    case when rr.match_score is null then 'not_ranked' else 'deterministic' end
  from app.sourcing_run_results rr
  where rr.sourcing_run_id=run_record.id and rr.eligibility='eligible'
    and not exists (select 1 from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=rr.id);
  select * into coverage_record
    from private.sourcing_run_evaluation_coverage(run_record.id);
  if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence then
    raise exception using errcode='23514',
      message='sourcing_no_judgement_evaluation_incomplete';
  end if;

  update app.sourcing_runs as run_row
  set status = 'completed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    returned_count = p_returned_count,
    net_new_count = computed_net_new_count,
    qualified_count = 0,
    credits_used_milli = p_credits_used_milli
  where run_row.id = run_record.id;

  return query select 'completed'::text, run_record.id, computed_net_new_count;
end
$function$;


-- Keep PRO-295 checked request wrapper; replace only its original body so
-- stale evaluation discovery selects the newest generation deterministically.
create or replace function private.request_sourcing_run_unchecked(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_version_id uuid;
  company_brain_version_id uuid;
  strategy_record app.strategies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  active_run_id uuid;
  active_run_status app.run_status;
  active_run_job_id uuid;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  evaluation_job_id uuid;
  evaluation_job_status app.work_status;
  evaluation_job_last_seen_at timestamptz;
  request_hash text;
  next_run_number integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if p_role_id is null
    or p_version_id is null
    or p_batch_size is null
    or p_batch_size not in (100, 200, 300, 400, 500)
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query) <> 'object')
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, role_record.id, role_record.company_id, false,
      null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  select brain_row.current_version_id into role_brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version_id
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'versionId', p_version_id,
          'batchSize', p_batch_size,
          'providerQuery', p_provider_query
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_run:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_run:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'runNumber')::integer,
      role_record.id,
      company_record.id,
      true,
      -- A replay's outbox row, if it still exists, was already dispatched
      -- or is already due its own periodic sweep; there is no new event to
      -- wake for.
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
  for update;

  if strategy_record.id is null
    or strategy_record.latest_approved_version_id is null
    or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'not_approved'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if strategy_record.current_version_id is distinct from p_version_id
    or (p_lock_version is not null
      and strategy_record.lock_version <> p_lock_version)
  then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  -- One active crust_search run per Role. A stale one -- a job that never
  -- got claimed, or a claimed one whose lease has silently expired -- is
  -- recovered here rather than left to block every future request; a
  -- genuinely live one is reported as run_active. An evaluating run's own
  -- job_run_id already succeeded (the search finished); its live work is a
  -- separate evaluate-sourcing-run-v1 job, keyed by the run's own id and
  -- checked by heartbeat rather than a lease -- see the F13 branch below.
  select run_row.id, run_row.status, run_row.job_run_id, job_row.status,
    job_row.lease_expires_at, coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_run_id, active_run_status, active_run_job_id, active_job_status,
    active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = role_record.id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  for update of run_row, job_row;

  if active_run_id is not null and active_run_status = 'evaluating'::app.run_status
  then
    select job_row.id, job_row.status,
      coalesce(job_row.heartbeat_at, job_row.created_at)
    into evaluation_job_id, evaluation_job_status, evaluation_job_last_seen_at
    from app.job_runs as job_row
    where job_row.job_type = 'evaluate-sourcing-run-v1'
      and job_row.subject_id = active_run_id
    order by job_row.attempt_number desc,job_row.created_at desc,job_row.id desc
    limit 1 for update;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
      and evaluation_job_last_seen_at
        > pg_catalog.transaction_timestamp() - interval '180 seconds'
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid;
      return;
    end if;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
    then
      perform private.finalize_sourcing_run_evaluation(evaluation_job_id);
    end if;
    -- A live successor or pending lease still owns this Role; never clear it
    -- to admit a new search.
    if exists (select 1 from app.sourcing_runs live_run where live_run.id=active_run_id
      and live_run.status='evaluating'::app.run_status) then
      return query select 'run_active'::text,null::uuid,null::uuid,
        null::integer,role_record.id,company_record.id,false,null::uuid;
      return;
    end if;
  elsif active_run_id is not null then
    if (active_job_status = 'processing'::app.work_status
        and active_job_lease_expires_at is not null
        and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
      or (active_job_status = 'pending'::app.work_status
        and active_job_last_seen_at
          > pg_catalog.transaction_timestamp() - interval '180 seconds')
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'workflow_retries_exhausted',
      claim_token = null,
      lease_expires_at = null
    where job_row.id = active_run_job_id;

    update app.sourcing_runs as run_row
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = 'workflow_retries_exhausted'
    where run_row.id = active_run_id;
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = role_record.id;

  -- job_runs first: sourcing_runs.job_run_id references it.
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, 'execute-sourcing-run-v1', 'bulk', 'sourcing_run', new_run_id,
    'pending'::app.work_status, 1, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, requested_by_member_id, job_run_id,
    correlation_id
  ) values (
    new_run_id, role_record.id, next_run_number, 'crust_search'::app.run_source,
    p_version_id, role_brain_version_id, company_brain_version_id,
    p_batch_size, 'queued'::app.run_status, p_provider_query,
    p_actor_member_id, new_job_id, p_correlation_id
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    'provena/sourcing-run.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    'sourcing-run.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  -- The compiled filters are client-confidential; the audit records that a
  -- run was requested and never what it searches for.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.run_requested', 'sourcing_run', new_run_id, 'member'::app.actor_kind,
    p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id, 'jobId', new_job_id,
      'batchSize', p_batch_size, 'runNumber', next_run_number
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'sourcing_run',
    resource_id = new_run_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id, 'runNumber', next_run_number
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_run_id, new_job_id, next_run_number,
    role_record.id, company_record.id, false, new_outbox_id;
end
$function$;


create function private.request_sourcing_run_rescore(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_run_id uuid,
  p_expected_evaluation_job_id uuid,p_idempotency_key uuid,p_correlation_id uuid)
returns table(outcome text,run_id uuid,job_id uuid,was_replayed boolean,
  outbox_event_id uuid)
language plpgsql volatile security definer set search_path=''
as $function$
declare role_record app.roles%rowtype; company_record app.companies%rowtype;
  run_record app.sourcing_runs%rowtype; search_job app.job_runs%rowtype;
  latest_job app.job_runs%rowtype; existing_claim app.idempotency_records%rowtype;
  coverage_record record; version_record app.strategy_versions%rowtype;
  new_job_id uuid:=pg_catalog.gen_random_uuid();
  new_outbox_id uuid:=pg_catalog.gen_random_uuid();
  claim_scope text; request_hash text; judgement_count integer;
  next_attempt integer; now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id
    and m.status='active'::app.member_status for share) then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if p_role_id is null or p_run_id is null or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select c.* into company_record from app.companies c
    where c.id=role_record.company_id for update;
  select r.* into role_record from app.roles r where r.id=p_role_id
    and r.company_id=company_record.id for update;
  if company_record.status is distinct from 'active'::app.company_status
    or role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_inactive'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=p_run_id and sr.role_id=p_role_id and sr.source='crust_search';
  if run_record.id is null then
    return query select 'run_not_found'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  claim_scope:='sourcing.rescore:'||p_actor_member_id::text||':'||p_run_id::text;
  request_hash:=pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,
      'expectedJobId',p_expected_evaluation_job_id)::text,'UTF8'),'sha256'),'hex');
  select i.* into existing_claim from app.idempotency_records i
    where i.scope=claim_scope and i.idempotency_key=p_idempotency_key::text
    for update;
  if existing_claim.id is not null then
    if existing_claim.request_hash is distinct from request_hash
      or existing_claim.status<>'completed' then
      return query select 'conflict'::text,null::uuid,null::uuid,false,null::uuid;
      return;
    end if;
    return query select case when existing_claim.response_json->>'jobId' is null
        then 'completed' else 'replayed' end,p_run_id,
      (existing_claim.response_json->>'jobId')::uuid,true,
      (existing_claim.response_json->>'outboxEventId')::uuid;
    return;
  end if;
  select j.* into latest_job from app.job_runs j
    where j.job_type='evaluate-sourcing-run-v1'
      and j.subject_type='sourcing_run' and j.subject_id=p_run_id
    order by j.attempt_number desc,j.created_at desc,j.id desc
    limit 1 for update;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=p_run_id and sr.role_id=p_role_id for update;
  if latest_job.id is distinct from p_expected_evaluation_job_id then
    return query select 'conflict'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if exists (select 1 from app.sourcing_runs other
    where other.role_id=p_role_id and other.id<>p_run_id
      and other.source='crust_search'::app.run_source
      and other.status in ('queued'::app.run_status,'running'::app.run_status,
        'evaluating'::app.run_status,'partially_completed'::app.run_status)) then
    return query select 'run_active'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if exists (select 1 from app.sourcing_judgement_batches b
    where b.run_id=p_run_id and b.status='processing'
      and b.lease_expires_at>now_value) then
    return query select 'run_active'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if run_record.status='evaluating'::app.run_status and latest_job.id is not null
    and latest_job.status in ('pending'::app.work_status,
      'processing'::app.work_status)
    and coalesce(latest_job.heartbeat_at,latest_job.created_at)
      >now_value-interval '180 seconds' then
    return query select 'run_active'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select j.* into search_job from app.job_runs j where j.id=run_record.job_run_id;
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  if search_job.status is distinct from 'succeeded'::app.work_status
    or run_record.returned_count is null
    or version_record.id is null
    or exists (select 1 from app.sourcing_run_results rr
      left join app.person_profile_snapshots ps
        on ps.id=rr.profile_snapshot_id and ps.person_id=rr.person_id
      where rr.sourcing_run_id=p_run_id and rr.eligibility='eligible'
        and (ps.id is null or rr.signal_scores_json is null)) then
    return query select 'source_unavailable'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
  if coverage_record.missing_count=0 and not coverage_record.inconsistent_evidence then
    return query select 'already_complete'::text,p_run_id,null::uuid,false,null::uuid;
    return;
  end if;
  if run_record.status not in ('failed'::app.run_status,
    'completed'::app.run_status,'evaluating'::app.run_status)
    or (run_record.status='failed'::app.run_status
      and run_record.failure_code<>'sourcing_scoring_incomplete') then
    return query select 'not_repairable'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if coverage_record.inconsistent_evidence then
    return query select 'source_unavailable'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  insert into app.idempotency_records(scope,idempotency_key,request_hash,
    status,started_at,expires_at)
  values(claim_scope,p_idempotency_key::text,request_hash,'processing',now_value,
    now_value+interval '30 days') returning * into existing_claim;
  select pg_catalog.count(*)::integer into judgement_count
  from pg_catalog.jsonb_array_elements(
    coalesce(version_record.filters_json->'ranking','[]'::jsonb)) criterion(value)
  where criterion.value->>'kind'='judgement';
  if judgement_count=0 then
    insert into app.candidate_evaluations(
      sourcing_run_result_id,role_id,person_id,candidacy_id,strategy_version_id,
      profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,
      evaluation_kind)
    select rr.id,rr.role_id,rr.person_id,rr.candidacy_id,rr.strategy_version_id,
      rr.profile_snapshot_id,null,rr.match_score,
      case when rr.match_score>=80 then 1 when rr.match_score>=50 then 2
        when rr.match_score is not null then 3 else null end,
      case when rr.match_score is null then 'no_scorable_ranking_criteria'
        else 'signal_criteria_only' end,1,
      case when rr.match_score is null then 'not_ranked' else 'deterministic' end
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=p_run_id and rr.eligibility='eligible'
      and not exists(select 1 from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=rr.id);
    select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
    if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence then
      raise exception using errcode='23514', message='sourcing scoring repair incomplete';
    end if;
    update app.sourcing_runs sr set status='completed'::app.run_status,
      failure_code=null,completed_at=now_value where sr.id=p_run_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,
      member_id,correlation_id,before_json,after_json,occurred_at)
    values('sourcing.rescore_completed','sourcing_run',p_run_id,
      'member'::app.actor_kind,p_actor_member_id,p_correlation_id,null,
      pg_catalog.jsonb_build_object('jobId',null,'missingCount',0),now_value);
    update app.idempotency_records i set status='completed',resource_type='sourcing_run',
      resource_id=p_run_id,response_json=pg_catalog.jsonb_build_object(
        'jobId',null,'outboxEventId',null),completed_at=now_value
      where i.id=existing_claim.id;
    return query select 'completed'::text,p_run_id,null::uuid,false,null::uuid;
    return;
  end if;
  if latest_job.id is not null and latest_job.status in
    ('pending'::app.work_status,'processing'::app.work_status) then
    update app.ai_runs ai set status='failed'::app.work_status,
      error_code='sourcing_profile_judgement_output_invalid',
      output_json=pg_catalog.jsonb_build_object('reason','attempt_expired'),
      output_schema_version=1,completed_at=now_value
    from app.sourcing_judgement_batches b
    where b.evaluation_job_id=latest_job.id and b.status='processing'
      and b.lease_expires_at<=now_value and ai.id=b.current_ai_run_id
      and ai.status='processing'::app.work_status;
    update app.sourcing_judgement_batches b set status='exhausted',
      current_ai_run_id=null,claim_token=null,lease_expires_at=null,
      updated_at=now_value where b.evaluation_job_id=latest_job.id
        and b.status='processing' and b.lease_expires_at<=now_value;
    update app.job_runs j set status='failed'::app.work_status,
      error_code='sourcing_scoring_incomplete',completed_at=now_value,
      heartbeat_at=now_value where j.id=latest_job.id;
  end if;
  next_attempt:=coalesce(latest_job.attempt_number,0)+1;
  update app.sourcing_runs sr set status='evaluating'::app.run_status,
    failure_code=null,completed_at=null where sr.id=p_run_id;
  insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,
    status,attempt_number,idempotency_key,input_json,correlation_id)
  values(new_job_id,'evaluate-sourcing-run-v1','bulk','sourcing_run',p_run_id,
    'pending'::app.work_status,next_attempt,p_run_id::text,
    pg_catalog.jsonb_build_object('sourcingRunId',p_run_id,'roleId',p_role_id,
      'companyId',company_record.id),p_correlation_id);
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,
    payload_json,payload_schema_version,idempotency_key,correlation_id)
  values(new_outbox_id,'sourcing_run',p_run_id,
    'provena/sourcing-run.evaluation.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',p_correlation_id,
      'causationId',null,'outboxEventId',new_outbox_id,
      'companyId',company_record.id,'roleId',p_role_id,
      'candidacyId',null,'recordId',new_job_id),1,
    'sourcing-run.evaluation.requested.v1:'||new_job_id::text,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,
    member_id,correlation_id,before_json,after_json,occurred_at)
  values('sourcing.rescore_requested','sourcing_run',p_run_id,
    'member'::app.actor_kind,p_actor_member_id,p_correlation_id,null,
    pg_catalog.jsonb_build_object('jobId',new_job_id,
      'missingCount',coverage_record.missing_count,'attemptNumber',next_attempt),
    now_value);
  update app.idempotency_records i set status='completed',resource_type='sourcing_run',
    resource_id=p_run_id,response_json=pg_catalog.jsonb_build_object(
      'jobId',new_job_id,'outboxEventId',new_outbox_id),completed_at=now_value
    where i.id=existing_claim.id;
  return query select 'created'::text,p_run_id,new_job_id,false,new_outbox_id;
end
$function$;

create function private.sourcing_run_result_evaluation_complete(p_result_id uuid)
returns boolean language sql stable security definer set search_path=''
as $function$
  select coalesce((
    select rr.eligibility='eligible' and pg_catalog.count(ce.id)=1
      and pg_catalog.bool_and(
        ce.role_id=rr.role_id and ce.person_id=rr.person_id
        and ce.profile_snapshot_id=rr.profile_snapshot_id
        and ce.strategy_version_id=rr.strategy_version_id
        and ((judgement.judgement_count=0 and (
          (rr.match_score is not null and ce.evaluation_kind='deterministic'
            and ce.score=rr.match_score and ce.tier=case
              when ce.score>=80 then 1 when ce.score>=50 then 2 else 3 end)
          or (rr.match_score is null and ce.evaluation_kind='not_ranked'
            and ce.score is null and ce.tier is null)))
        or (judgement.judgement_count>0 and ce.evaluation_kind='judgement'
          and exists(select 1 from app.ai_runs ai
            join app.job_runs job on job.id::text=ai.input_manifest_json->>'jobId'
              and job.job_type='evaluate-sourcing-run-v1'
              and job.subject_type='sourcing_run'
              and job.subject_id=rr.sourcing_run_id
            where ai.id=ce.ai_run_id and ai.capability='sourcing_profile_judgement')
          and exists(select 1 from app.ai_run_sources src
            join app.person_profile_snapshots ps
              on ps.id=rr.profile_snapshot_id and ps.person_id=rr.person_id
            where src.ai_run_id=ce.ai_run_id
              and src.source_type='person_profile_snapshot'
              and src.source_id=rr.profile_snapshot_id
              and src.source_label=rr.id::text
              and src.content_checksum=ps.content_checksum)
          and (select pg_catalog.count(*) from app.strategy_criteria sc
            where sc.strategy_version_id=rr.strategy_version_id
              and sc.criterion_key like 'judgement|%')=judgement.judgement_count
          and (select pg_catalog.count(*) from app.criterion_evaluations criterion
            where criterion.candidate_evaluation_id=ce.id)=judgement.judgement_count
          and not exists(select 1 from app.strategy_criteria sc
            where sc.strategy_version_id=rr.strategy_version_id
              and sc.criterion_key like 'judgement|%'
              and not exists(select 1 from app.criterion_evaluations criterion
                where criterion.candidate_evaluation_id=ce.id
                  and criterion.strategy_criterion_id=sc.id)))))
    from app.sourcing_run_results rr
    join app.strategy_versions sv on sv.id=rr.strategy_version_id
    cross join lateral (select pg_catalog.count(*) judgement_count
      from pg_catalog.jsonb_array_elements(
        coalesce(sv.filters_json->'ranking','[]'::jsonb)) ranking(value)
      where ranking.value->>'kind'='judgement') judgement
    left join app.candidate_evaluations ce on ce.sourcing_run_result_id=rr.id
    where rr.id=p_result_id
    group by rr.id,rr.eligibility,rr.role_id,rr.person_id,
      rr.profile_snapshot_id,rr.strategy_version_id,rr.match_score,
      judgement.judgement_count
  ),false);
$function$;
revoke all on function private.sourcing_run_result_evaluation_complete(uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
    provena_web,provena_worker,provena_backup;

create or replace function private.sourcing_run_evaluation_coverage(p_run_id uuid)
returns table(eligible_count integer,scored_count integer,missing_count integer,
  inconsistent_evidence boolean)
language sql stable security definer set search_path=''
as $function$
  with checked as (
    select rr.id,
      private.sourcing_run_result_evaluation_complete(rr.id) complete,
      (select pg_catalog.count(*) from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=rr.id) evaluation_count
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=p_run_id and rr.eligibility='eligible'
  )
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter(where complete)::integer,
    pg_catalog.count(*) filter(where not complete)::integer,
    coalesce(pg_catalog.bool_or(evaluation_count>1
      or (evaluation_count=1 and not complete)),false)
  from checked;
$function$;

-- Review reads and approval fail closed even if a legacy row still says
-- completed. Existing terminal decisions and idempotent receipts remain.
alter function private.load_candidate_review_queue(
  uuid,uuid,uuid,uuid,uuid,text,uuid) rename to load_candidate_review_queue_unchecked;
create function private.load_candidate_review_queue(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_run_id uuid,
  p_result_id uuid,p_pass text,p_after_result_id uuid)
returns table(outcome text,queue_json jsonb)
language plpgsql stable security definer set search_path=''
as $function$
declare original record; coverage_record record;
begin
  select * into original from private.load_candidate_review_queue_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_run_id,p_result_id,
    p_pass,p_after_result_id);
  if original.outcome in ('loaded','empty_run','no_reviewable_candidates',
    'no_pending_candidates','selected_not_reviewable','pass_exhausted') then
    select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
    if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence then
      return query select 'run_not_finished'::text,
        original.queue_json||pg_catalog.jsonb_build_object(
          'pendingCount',0,'skippedCount',0,'selectedReviewable',false,
          'selectedResultId',null,'previousResultId',null,'nextResultId',null);
      return;
    end if;
  end if;
  return query select original.outcome,original.queue_json;
end
$function$;

alter function private.load_candidate_review_detail(uuid,uuid,uuid,uuid,uuid)
  rename to load_candidate_review_detail_unchecked;
create function private.load_candidate_review_detail(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_run_id uuid,
  p_result_id uuid)
returns table(outcome text,detail_json jsonb)
language plpgsql stable security definer set search_path=''
as $function$
declare original record; coverage_record record; evaluation_kind_value text;
begin
  select * into original from private.load_candidate_review_detail_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_run_id,p_result_id);
  if original.outcome='loaded' then
    select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
    if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence
      or not private.sourcing_run_result_evaluation_complete(p_result_id) then
      return query select 'inconsistent_evidence'::text,null::jsonb; return;
    end if;
    select ce.evaluation_kind into evaluation_kind_value
      from app.candidate_evaluations ce
      where ce.id=(original.detail_json->'evaluation'->>'id')::uuid;
    if evaluation_kind_value is not null then
      original.detail_json:=pg_catalog.jsonb_set(original.detail_json,
        '{evaluation,evaluationKind}',pg_catalog.to_jsonb(evaluation_kind_value),true);
    end if;
  end if;
  return query select original.outcome,original.detail_json;
end
$function$;

alter function private.approve_reviewed_candidate(
  uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)
  rename to approve_reviewed_candidate_unchecked;
create function private.approve_reviewed_candidate(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_run_id uuid,p_result_id uuid,p_candidacy_id uuid,
  p_profile_snapshot_id uuid,p_strategy_version_id uuid,
  p_expected_lock_version bigint,p_expected_review_disposition text,
  p_idempotency_key uuid,p_correlation_id uuid)
returns table(outcome text,receipt_json jsonb)
language plpgsql volatile security definer set search_path=''
as $function$
declare company_record app.companies%rowtype; role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype; idem app.idempotency_records%rowtype;
  hash_value text; coverage_record record;
begin
  if p_idempotency_key is null or p_correlation_id is null
    or p_expected_lock_version is null or p_expected_lock_version<0
    or p_expected_review_disposition is null
    or p_expected_review_disposition not in ('pending','skipped') then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  if not exists (select 1 from app.members m
    where m.id=p_actor_member_id and m.auth_user_id=p_actor_auth_user_id
      and m.status='active'::app.member_status for share) then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is not null then
    select c.* into company_record from app.companies c
      where c.id=role_record.company_id for share;
    select r.* into role_record from app.roles r where r.id=p_role_id for share;
  end if;
  if role_record.id is null or company_record.id is null
    or role_record.company_id is distinct from company_record.id
    or company_record.status is distinct from 'active'::app.company_status then
    return query select 'not_found'::text,null::jsonb; return;
  end if;
  -- Preserve completed receipt replay even after a later unrelated run fails.
  if p_idempotency_key is not null then
    hash_value:=pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
      'roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,
      'candidacyId',p_candidacy_id,'profileSnapshotId',p_profile_snapshot_id,
      'strategyVersionId',p_strategy_version_id,
      'expectedLockVersion',p_expected_lock_version::text,
      'expectedReviewDisposition',p_expected_review_disposition)::text,'sha256'),'hex');
    select i.* into idem from app.idempotency_records i
      where i.scope='candidate-review-approve:'||p_actor_member_id::text
        and i.idempotency_key=p_idempotency_key::text for update;
    if idem.id is not null and idem.status='completed' then
      if idem.request_hash is distinct from hash_value then
        return query select 'idempotency_conflict'::text,null::jsonb;
      else
        return query select 'replayed'::text,idem.response_json;
      end if;
      return;
    end if;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=p_run_id and sr.role_id=p_role_id for share;
  if run_record.id is not null and run_record.status='completed'::app.run_status then
    -- Preserve the established typed evidence refusal for a result that does
    -- not belong to this exact run. Coverage is meaningful only after that
    -- identity has been established.
    if not exists (select 1 from app.sourcing_run_results rr
      where rr.id=p_result_id and rr.sourcing_run_id=p_run_id
        and rr.role_id=p_role_id and rr.candidacy_id=p_candidacy_id
        and rr.profile_snapshot_id=p_profile_snapshot_id
        and rr.strategy_version_id=p_strategy_version_id) then
      return query select 'evidence_conflict'::text,null::jsonb; return;
    end if;
    select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
    if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence
      or not private.sourcing_run_result_evaluation_complete(p_result_id) then
      return query select 'run_not_finished'::text,null::jsonb; return;
    end if;
  end if;
  return query select * from private.approve_reviewed_candidate_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_run_id,p_result_id,
    p_candidacy_id,p_profile_snapshot_id,p_strategy_version_id,
    p_expected_lock_version,p_expected_review_disposition,
    p_idempotency_key,p_correlation_id);
end
$function$;

-- Run-wide score coverage travels with either keyset page. Failed scoring
-- runs remain inspectable, including the exact ?run= selection below.
drop function private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer);
create function private.load_sourcing_run_results_page(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_after_rank integer,
  p_before_rank integer,
  p_limit integer
)
returns table (
  outcome text,
  run_id uuid,
  run_number integer,
  run_status app.run_status,
  requested_batch_size smallint,
  returned_count integer,
  net_new_count integer,
  failure_code text,
  run_created_at timestamptz,
  run_completed_at timestamptz,
  judgement_criteria_count integer,
  row_json jsonb,
  has_previous boolean,
  has_next boolean,
  eligible_count integer,
  scored_count integer,
  missing_count integer,
  latest_evaluation_job_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  judgement_criteria_count_value integer;
  page_rows jsonb[];
  fetched_count integer;
  has_previous_value boolean;
  has_next_value boolean;
  coverage_record record;
  latest_job_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      null::app.run_status, null::smallint, null::integer, null::integer,
      null::text, null::timestamptz, null::timestamptz, null::integer,
      null::jsonb, null::boolean, null::boolean,
      null::integer,null::integer,null::integer,null::uuid;
    return;
  end if;

  if p_limit is null or p_limit not between 1 and 50
    or (p_after_rank is not null and p_before_rank is not null)
  then
    raise exception using errcode = '22023',
      message = 'Invalid sourcing run results page request.';
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer,
      null::app.run_status, null::smallint, null::integer, null::integer,
      null::text, null::timestamptz, null::timestamptz, null::integer,
      null::jsonb, null::boolean, null::boolean,
      null::integer,null::integer,null::integer,null::uuid;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and (run_row.status<>'failed'::app.run_status
      or run_row.failure_code='sourcing_scoring_incomplete')
    and run_row.status in (
      'completed'::app.run_status, 'evaluating'::app.run_status,
      'failed'::app.run_status
    )
  order by run_row.run_number desc
  limit 1;

  if run_record.id is null then
    return query select 'no_completed_run'::text, null::uuid, null::integer,
      null::app.run_status, null::smallint, null::integer, null::integer,
      null::text, null::timestamptz, null::timestamptz, null::integer,
      null::jsonb, null::boolean, null::boolean,
      null::integer,null::integer,null::integer,null::uuid;
    return;
  end if;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  select pg_catalog.count(*) into judgement_criteria_count_value
  from pg_catalog.jsonb_array_elements(
    coalesce(version_record.filters_json -> 'ranking', '[]'::jsonb)
  ) as element(value)
  where value ->> 'kind' = 'judgement';

  select * into coverage_record
    from private.sourcing_run_evaluation_coverage(run_record.id);
  select j.id into latest_job_id from app.job_runs j
    where j.job_type='evaluate-sourcing-run-v1' and j.subject_id=run_record.id
    order by j.attempt_number desc,j.created_at desc,j.id desc limit 1;

  -- Fetch limit-plus-one rows deep in the scan direction the cursor implies,
  -- aggregated ascending on match_rank. The probe row beyond the page, when
  -- present, is what proves a further page exists in that direction.
  if p_before_rank is not null then
    select pg_catalog.array_agg(probe.row_json order by probe.match_rank asc),
      pg_catalog.count(*)
    into page_rows, fetched_count
    from (
      select
        pg_catalog.jsonb_build_object(
          'fullName', person_row.full_name,
          'currentTitle', person_row.current_title,
          'currentCompanyName', person_row.current_company_name,
          'headline', person_row.current_headline,
          'linkedinUrl', identifier_row.normalized_value,
          'eligibility', result_row.eligibility,
          'candidacyId', result_row.candidacy_id,
          'providerRank', result_row.provider_rank,
          'matchRank', result_row.match_rank,
          'matchScore', result_row.match_score,
          'signalScores', result_row.signal_scores_json,
          'tier', evaluation_row.tier,
          'rankingReason', evaluation_row.ranking_reason,
          'fullyScored', case when result_row.eligibility='eligible'
            then private.sourcing_run_result_evaluation_complete(result_row.id)
            else false end
        ) as row_json,
        result_row.match_rank
      from app.sourcing_run_results as result_row
      join app.people as person_row on person_row.id = result_row.person_id
      left join app.person_identifiers as identifier_row
        on identifier_row.person_id = result_row.person_id
        and identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
      left join app.candidate_evaluations as evaluation_row
        on evaluation_row.sourcing_run_result_id = result_row.id
        and evaluation_row.strategy_version_id = run_record.strategy_version_id
      where result_row.sourcing_run_id = run_record.id
        and result_row.match_rank < p_before_rank
      order by result_row.match_rank desc
      limit p_limit + 1
    ) as probe;

    fetched_count := coalesce(fetched_count, 0);
    has_previous_value := fetched_count > p_limit;
    has_next_value := true;
    if has_previous_value then
      page_rows := page_rows[2:fetched_count];
    end if;
  else
    select pg_catalog.array_agg(probe.row_json order by probe.match_rank asc),
      pg_catalog.count(*)
    into page_rows, fetched_count
    from (
      select
        pg_catalog.jsonb_build_object(
          'fullName', person_row.full_name,
          'currentTitle', person_row.current_title,
          'currentCompanyName', person_row.current_company_name,
          'headline', person_row.current_headline,
          'linkedinUrl', identifier_row.normalized_value,
          'eligibility', result_row.eligibility,
          'candidacyId', result_row.candidacy_id,
          'providerRank', result_row.provider_rank,
          'matchRank', result_row.match_rank,
          'matchScore', result_row.match_score,
          'signalScores', result_row.signal_scores_json,
          'tier', evaluation_row.tier,
          'rankingReason', evaluation_row.ranking_reason,
          'fullyScored', case when result_row.eligibility='eligible'
            then private.sourcing_run_result_evaluation_complete(result_row.id)
            else false end
        ) as row_json,
        result_row.match_rank
      from app.sourcing_run_results as result_row
      join app.people as person_row on person_row.id = result_row.person_id
      left join app.person_identifiers as identifier_row
        on identifier_row.person_id = result_row.person_id
        and identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
      left join app.candidate_evaluations as evaluation_row
        on evaluation_row.sourcing_run_result_id = result_row.id
        and evaluation_row.strategy_version_id = run_record.strategy_version_id
      where result_row.sourcing_run_id = run_record.id
        and (p_after_rank is null or result_row.match_rank > p_after_rank)
      order by result_row.match_rank asc
      limit p_limit + 1
    ) as probe;

    fetched_count := coalesce(fetched_count, 0);
    has_previous_value := p_after_rank is not null;
    has_next_value := fetched_count > p_limit;
    if has_next_value then
      page_rows := page_rows[1:p_limit];
    end if;
  end if;

  if page_rows is null or pg_catalog.array_length(page_rows, 1) is null then
    return query select 'loaded'::text, run_record.id, run_record.run_number,
      run_record.status, run_record.requested_batch_size,
      run_record.returned_count, run_record.net_new_count,
      run_record.failure_code, run_record.created_at, run_record.completed_at,
      judgement_criteria_count_value, null::jsonb, has_previous_value,
      has_next_value,coverage_record.eligible_count,
      coverage_record.scored_count,coverage_record.missing_count,latest_job_id;
    return;
  end if;

  return query
  select 'loaded'::text, run_record.id, run_record.run_number,
    run_record.status, run_record.requested_batch_size,
    run_record.returned_count, run_record.net_new_count,
    run_record.failure_code, run_record.created_at, run_record.completed_at,
    judgement_criteria_count_value, row_value, has_previous_value,
    has_next_value,coverage_record.eligible_count,
    coverage_record.scored_count,coverage_record.missing_count,latest_job_id
  from pg_catalog.unnest(page_rows) as row_value;
end
$function$;


create or replace function private.load_sourcing_run_results_for_run_page(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_after_rank integer, p_before_rank integer, p_limit integer
)
returns table (outcome text, run_json jsonb, row_json jsonb, has_previous boolean, has_next boolean)
language plpgsql stable security definer set search_path=''
as $function$
declare run_value jsonb; page_rows jsonb[]; fetched integer; previous_value boolean; next_value boolean;
begin
  if not exists(select 1 from app.members m where m.id=p_actor_member_id and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden',null::jsonb,null::jsonb,null::boolean,null::boolean; return; end if;
  if p_limit is null or p_limit not between 1 and 50 or (p_after_rank is not null and p_before_rank is not null)
  then raise exception using errcode='22023', message='Invalid sourcing results request.'; end if;
  select pg_catalog.jsonb_build_object('id',sr.id,'runNumber',sr.run_number,'status',sr.status,
    'batchSize',sr.requested_batch_size,'returnedCount',sr.returned_count,'netNewCount',sr.net_new_count,
    'failureCode',sr.failure_code,'createdAt',sr.created_at,'completedAt',sr.completed_at,
    'eligibleCount',coverage.eligible_count,'scoredCount',coverage.scored_count,
    'missingCount',coverage.missing_count,
    'evaluationJobId',(select j.id from app.job_runs j
      where j.job_type='evaluate-sourcing-run-v1' and j.subject_id=sr.id
      order by j.attempt_number desc,j.created_at desc,j.id desc limit 1),
    'judgementCriteriaCount',(select count(*) from pg_catalog.jsonb_array_elements(coalesce(sv.filters_json->'ranking','[]'::jsonb)) e(value) where e.value->>'kind'='judgement'))
    into run_value from app.sourcing_runs sr join app.strategy_versions sv on sv.id=sr.strategy_version_id
    join app.roles r on r.id=sr.role_id join app.companies c on c.id=r.company_id
    cross join lateral private.sourcing_run_evaluation_coverage(sr.id) coverage
    where sr.id=p_run_id and sr.role_id=p_role_id and sr.source='crust_search'::app.run_source
      and (sr.status in ('completed'::app.run_status,'evaluating'::app.run_status)
        or (sr.status='failed'::app.run_status
          and sr.failure_code='sourcing_scoring_incomplete')) and c.status='active'::app.company_status;
  if run_value is null then return query select 'run_not_found',null::jsonb,null::jsonb,null::boolean,null::boolean; return; end if;
  with rows as (select rr.match_rank, pg_catalog.jsonb_build_object('resultId',rr.id,'fullName',p.full_name,
    'currentTitle',p.current_title,'currentCompanyName',p.current_company_name,'headline',p.current_headline,
    'linkedinUrl',pi.normalized_value,'eligibility',rr.eligibility,'reviewDisposition',rr.review_disposition,
    'candidacyId',rr.candidacy_id,'providerRank',rr.provider_rank,'matchRank',rr.match_rank,'matchScore',rr.match_score,
    'signalScores',rr.signal_scores_json,'tier',ce.tier,'rankingReason',ce.ranking_reason,'fullyScored',case when rr.eligibility='eligible'
      then private.sourcing_run_result_evaluation_complete(rr.id) else false end) value
    from app.sourcing_run_results rr join app.people p on p.id=rr.person_id
    left join app.person_identifiers pi on pi.person_id=rr.person_id and pi.kind='linkedin_url' and pi.provider_connection_id is null
    left join app.candidate_evaluations ce on ce.sourcing_run_result_id=rr.id and ce.strategy_version_id=rr.strategy_version_id
    where rr.sourcing_run_id=p_run_id), probe as (select * from rows where
      (p_before_rank is null and (p_after_rank is null or match_rank>p_after_rank)) or
      (p_before_rank is not null and match_rank<p_before_rank)
      order by case when p_before_rank is null then match_rank end asc, case when p_before_rank is not null then match_rank end desc limit p_limit+1)
  select array_agg(value order by match_rank),count(*) into page_rows,fetched from probe;
  fetched:=coalesce(fetched,0); previous_value:=case when p_before_rank is null then p_after_rank is not null else fetched>p_limit end;
  next_value:=case when p_before_rank is null then fetched>p_limit else true end;
  if p_before_rank is not null and fetched>p_limit then page_rows:=page_rows[2:fetched]; elsif p_before_rank is null and fetched>p_limit then page_rows:=page_rows[1:p_limit]; end if;
  if page_rows is null then return query select 'loaded',run_value,null::jsonb,previous_value,next_value; return; end if;
  return query select 'loaded',run_value,v,previous_value,next_value from pg_catalog.unnest(page_rows) v;
end
$function$;


-- The current Ready state event is the approval origin. An unrelated newer
-- sourcing result for the same Person cannot change this decision.
create function private.sourcing_approval_origin_complete(p_candidacy_id uuid)
returns boolean language plpgsql stable security definer set search_path=''
as $function$
declare source_record app.candidate_state_events%rowtype;
  approval_record app.review_actions%rowtype;
  result_record app.sourcing_run_results%rowtype;
  run_record app.sourcing_runs%rowtype; coverage_record record;
begin
  select event.* into source_record from app.candidacies cand
    join app.candidate_state_events event
      on event.id=cand.current_state_event_id
    where cand.id=p_candidacy_id;
  if source_record.id is null then return false; end if;
  if source_record.source_type<>'review_action' then return true; end if;
  -- Legacy/generic Ready transitions do not identify a Sourcing approval.
  -- An identified but missing or mismatched action still fails closed.
  if source_record.source_id is null then return true; end if;
  select action.* into approval_record from app.review_actions action
    where action.id=source_record.source_id and action.candidacy_id=p_candidacy_id;
  if approval_record.id is null or approval_record.action<>'approve' then
    return false;
  end if;
  select rr.* into result_record from app.sourcing_run_results rr
    where rr.id=approval_record.sourcing_run_result_id
      and rr.candidacy_id=p_candidacy_id;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=result_record.sourcing_run_id;
  if run_record.id is null or run_record.status<>'completed'::app.run_status
    or not private.sourcing_run_result_evaluation_complete(result_record.id)
  then return false; end if;
  select * into coverage_record from private.sourcing_run_evaluation_coverage(run_record.id);
  return coverage_record.missing_count=0 and not coverage_record.inconsistent_evidence;
end
$function$;
revoke all on function private.sourcing_approval_origin_complete(uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
    provena_web,provena_worker,provena_backup;

-- Preserve publication locking, replay and suppression behavior; add the
-- exact approval-origin operand inside the existing locked candidate loop.
create or replace function private.publish_campaign_members(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_candidacy_ids uuid[], p_idempotency_key text, p_correlation_id uuid
)
returns table(outcome text, batch_id uuid, published_count integer,
  excluded_json jsonb, campaign_version_id uuid)
language plpgsql security definer set search_path = ''
as $function$
declare
  company_id_value uuid;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  campaign_record app.campaigns%rowtype;
  replay app.campaign_publication_batches%rowtype;
  requested_ids uuid[];
  people_ids uuid[];
  locked_people_ids uuid[];
  request_hash_value text;
  exclusions jsonb := '[]'::jsonb;
  decisions jsonb := '[]'::jsonb;
  eligible_ids uuid[] := array[]::uuid[];
  candidate record;
  subject record;
  decision jsonb;
  suppression_id_value uuid;
  reason_value text;
  batch_id_value uuid;
  membership_id_value uuid;
  event_id_value uuid;
  transition_outcome text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  perform 1 from app.members as actor
  where actor.id = p_actor_member_id and actor.auth_user_id = p_actor_auth_user_id
    and actor.status = 'active'::app.member_status for share;
  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, null::jsonb, null::uuid;
    return;
  end if;
  if p_candidacy_ids is null or pg_catalog.cardinality(p_candidacy_ids) not between 1 and 500
    or pg_catalog.array_ndims(p_candidacy_ids) <> 1
    or pg_catalog.array_position(p_candidacy_ids, null) is not null
    or (select pg_catalog.count(distinct id) from pg_catalog.unnest(p_candidacy_ids) as ids(id))
      <> pg_catalog.cardinality(p_candidacy_ids)
    or nullif(pg_catalog.btrim(p_idempotency_key), '') is null
    or pg_catalog.length(p_idempotency_key) > 200 or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::jsonb, null::uuid;
    return;
  end if;
  requested_ids := array(select id from pg_catalog.unnest(p_candidacy_ids) as ids(id) order by id);
  request_hash_value := private.campaign_publication_request_hash(requested_ids);

  -- Discovery is identity-only. All eligibility and replay reads follow locks.
  select role.company_id into company_id_value from app.roles as role where role.id = p_role_id;
  select company.* into company_record from app.companies as company
    where company.id = company_id_value for share;
  select role.* into role_record from app.roles as role where role.id = p_role_id for share;
  if role_record.company_id is distinct from company_id_value then
    raise exception using errcode = '40001', message = 'publication root identity changed';
  end if;
  select brain.* into brain_record from app.role_brains as brain where brain.role_id = p_role_id for share;
  select campaign.* into campaign_record from app.campaigns as campaign
    where campaign.role_id = p_role_id for no key update;
  select batch.* into replay from app.campaign_publication_batches as batch
    where batch.campaign_id = campaign_record.id and batch.idempotency_key = p_idempotency_key;
  if replay.id is not null then
    if replay.request_hash is distinct from request_hash_value then
      return query select 'idempotency_conflict'::text, null::uuid, null::integer, null::jsonb, null::uuid;
    else
      return query select 'replayed'::text, replay.id,
        (select pg_catalog.count(*)::integer from app.campaign_memberships as membership
          where membership.publication_batch_id = replay.id), replay.excluded_json, replay.campaign_version_id;
    end if;
    return;
  end if;
  if role_record.id is null or role_record.status = 'archived'::app.role_status
    or company_record.status is distinct from 'active'::app.company_status then
    return query select 'role_not_found'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if campaign_record.status = 'archived'::app.campaign_status then
    return query select 'campaign_archived'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if brain_record.current_version_id is null or brain_record.latest_approved_version_id is null
    or brain_record.latest_approved_version_id <> brain_record.current_version_id then
    return query select 'role_brain_not_approved'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if campaign_record.current_version_id is null or campaign_record.client_reviewed_version_id is null
    or campaign_record.client_reviewed_version_id <> campaign_record.current_version_id then
    return query select 'client_review_required'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if (select pg_catalog.count(*) from app.candidacies as candidacy
      where candidacy.id = any(requested_ids) and candidacy.role_id = p_role_id) <> pg_catalog.cardinality(requested_ids) then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  people_ids := array(select distinct candidacy.person_id from app.candidacies as candidacy
    where candidacy.id = any(requested_ids) order by candidacy.person_id);
  perform 1 from app.people as person where person.id = any(people_ids) order by person.id for no key update;

  -- A failed helper rolls back even safety-subject insertion before returning a
  -- controlled failure. Required transition or durable-write failures below are
  -- intentionally outside this savepoint and abort the entire transaction.
  begin
    for subject in
      select 'person'::text as kind, person_id::text as key from pg_catalog.unnest(people_ids) as people(person_id)
      union
      select identifier.kind, identifier.normalized_value from pg_catalog.unnest(people_ids) as people(person_id)
        cross join lateral private.person_contact_identifiers(person_id) as identifier
      order by kind, key
    loop
      insert into app.contact_safety_subjects(company_id, subject_kind, subject_key)
      values(company_id_value, subject.kind, subject.key)
      on conflict(company_id, subject_kind, subject_key) do nothing;
      perform 1 from app.contact_safety_subjects as safety
      where safety.company_id = company_id_value and safety.subject_kind = subject.kind and safety.subject_key = subject.key
      for update;
    end loop;
    perform 1 from app.candidacies as candidacy where candidacy.id = any(requested_ids)
      order by candidacy.id for update;
    locked_people_ids := array(select distinct candidacy.person_id from app.candidacies as candidacy
      where candidacy.id = any(requested_ids) and candidacy.role_id = p_role_id order by candidacy.person_id);
    if people_ids is distinct from locked_people_ids or
      (select pg_catalog.count(*) from app.candidacies as candidacy where candidacy.id = any(requested_ids)
        and candidacy.role_id = p_role_id) <> pg_catalog.cardinality(requested_ids) then
      raise exception using errcode = '40001', message = 'publication person identity changed';
    end if;
    for candidate in select candidacy.* from app.candidacies as candidacy
      where candidacy.id = any(requested_ids) order by candidacy.id
    loop
      suppression_id_value := private.find_person_suppression(company_id_value, candidate.person_id);
      reason_value := case
        when suppression_id_value is not null then 'suppressed'
        when exists(select 1 from app.campaign_memberships as membership
          where membership.campaign_id = campaign_record.id and membership.candidacy_id = candidate.id) then 'already_published'
        when candidate.current_pipeline_state <> 'cpl_approved'::app.candidate_pipeline_state then 'not_in_ready_pool'
        when not private.sourcing_approval_origin_complete(candidate.id) then 'scoring_incomplete'
        else null end;
      if reason_value is null then eligible_ids := pg_catalog.array_append(eligible_ids, candidate.id);
      else exclusions := exclusions || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'candidacyId', candidate.id, 'reason', reason_value)); end if;
      decisions := decisions || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'candidacyId', candidate.id, 'personId', candidate.person_id, 'suppressionId', suppression_id_value,
        'hashes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', identifier.kind, 'sha256', pg_catalog.encode(extensions.digest(identifier.normalized_value, 'sha256'), 'hex'))
          order by identifier.kind, identifier.normalized_value)
          from private.person_contact_identifiers(candidate.person_id) as identifier), '[]'::jsonb)));
    end loop;
  exception
    when serialization_failure or deadlock_detected then raise;
    when others then
      return query select 'check_unavailable'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end;

  exclusions := pg_catalog.jsonb_build_object('schemaVersion', 1, 'excluded', exclusions);
  if pg_catalog.cardinality(eligible_ids) > 0 then
    batch_id_value := pg_catalog.gen_random_uuid();
    insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
      published_by_member_id, idempotency_key, confirmed_at, request_hash, excluded_json)
    values(batch_id_value, campaign_record.id, campaign_record.current_version_id,
      p_actor_member_id, p_idempotency_key, now_value, request_hash_value, exclusions);
    for candidate in select candidacy.* from app.candidacies as candidacy
      where candidacy.id = any(eligible_ids) order by candidacy.id
    loop
      membership_id_value := pg_catalog.gen_random_uuid();
      insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
        candidacy_id, role_id, person_id, status, published_at)
      values(membership_id_value, campaign_record.id, campaign_record.current_version_id, batch_id_value,
        candidate.id, p_role_id, candidate.person_id, 'pending_enrichment'::app.campaign_member_status, now_value);
      select transitioned.outcome into transition_outcome from private.transition_candidate(
        candidate.id, 'published'::app.candidate_pipeline_state, 'member'::app.actor_kind,
        p_actor_member_id, null, null, null, 'campaign_membership', membership_id_value, null,
        null, now_value, p_correlation_id, null, '{}'::jsonb) as transitioned;
      if transition_outcome is distinct from 'transitioned' then
        raise exception using errcode = '23514', message = 'publication transition refused';
      end if;
    end loop;
  end if;
  for decision in select value from pg_catalog.jsonb_array_elements(decisions) loop
    insert into app.contact_safety_checks(company_id, person_id, candidacy_id, role_id,
      phase, matched_suppression_id, outcome, checked_identifier_hashes_json, checked_at, correlation_id)
    values(company_id_value, (decision ->> 'personId')::uuid, (decision ->> 'candidacyId')::uuid, p_role_id,
      'publish', (decision ->> 'suppressionId')::uuid,
      case when decision ->> 'suppressionId' is null then 'allowed' else 'blocked' end,
      decision -> 'hashes', now_value, p_correlation_id);
  end loop;
  if batch_id_value is not null then
    event_id_value := pg_catalog.gen_random_uuid();
    insert into app.outbox_events(id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values(event_id_value, 'campaign_publication_batch', batch_id_value, 'provena/publication.enrich.requested.v1',
      pg_catalog.jsonb_build_object('schemaVersion', 1, 'outboxEventId', event_id_value,
        'companyId', company_id_value, 'roleId', p_role_id, 'candidacyId', null,
        'correlationId', p_correlation_id, 'causationId', null, 'recordId', batch_id_value),
      1, 'publication.enrich.requested.v1:' || batch_id_value::text, p_correlation_id);
  end if;
  insert into app.audit_events(action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, after_json, occurred_at)
  values(case when batch_id_value is null then 'campaign.publish_refused' else 'campaign.members_published' end,
    'campaign', campaign_record.id, 'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('batchId', batch_id_value, 'publishedCount', pg_catalog.cardinality(eligible_ids),
      'excluded', exclusions), now_value);
  return query select case when batch_id_value is null then 'nothing_published' else 'published' end,
    batch_id_value, pg_catalog.cardinality(eligible_ids), exclusions,
    case when batch_id_value is null then null::uuid else campaign_record.current_version_id end;
end
$function$;

-- Ready rows expose why an approved sourcing candidate cannot be selected.
create or replace function private.load_ready_pool(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table(outcome text, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare company_id_value uuid;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb; return;
  end if;
  select role.company_id into company_id_value from app.roles as role
    join app.companies as company on company.id = role.company_id where role.id = p_role_id;
  if not found then return query select 'role_not_found'::text, null::jsonb; return; end if;
  -- A sentinel distinguishes an empty authorized pool from a missing Role.
  return query select 'loaded'::text, null::jsonb;
  return query
    select 'loaded'::text, pg_catalog.jsonb_build_object(
      'candidacyId', candidacy.id, 'personId', person.id, 'fullName', person.full_name,
      'currentTitle', person.current_title, 'currentCompanyName', person.current_company_name,
      'currentTier', candidacy.current_tier, 'currentRankingReason', candidacy.current_ranking_reason,
      'updatedAt', candidacy.updated_at, 'otherRoleTitle', other_role.title,
      'scoringComplete',private.sourcing_approval_origin_complete(candidacy.id),
      'suppression', case when suppression.id is null then null else pg_catalog.jsonb_build_object(
        'id', suppression.id, 'reason', suppression.reason, 'addedByName', suppressor.display_name,
        'addedAt', suppression.created_at) end)
    from app.candidacies as candidacy join app.people as person on person.id = candidacy.person_id
    left join app.company_suppressions as suppression
      on suppression.id = private.find_person_suppression(company_id_value, person.id)
    left join app.members as suppressor on suppressor.id = suppression.created_by_member_id
    left join lateral (
      select role.title from app.campaign_memberships as membership
      join app.roles as role on role.id = membership.role_id
      where membership.person_id = person.id and role.company_id = company_id_value and role.id <> p_role_id
      order by membership.published_at desc, membership.id desc limit 1
    ) as other_role on true
    where candidacy.role_id = p_role_id
      and candidacy.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
    order by candidacy.updated_at desc, candidacy.id;
end
$function$;


revoke all on function
  private.begin_sourcing_judgement_batch(uuid,integer),
  private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint),
  private.request_sourcing_run_rescore(uuid,uuid,uuid,uuid,uuid,uuid,uuid),
  private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer),
  private.load_candidate_review_queue(uuid,uuid,uuid,uuid,uuid,text,uuid),
  private.load_candidate_review_queue_unchecked(uuid,uuid,uuid,uuid,uuid,text,uuid),
  private.load_candidate_review_detail(uuid,uuid,uuid,uuid,uuid),
  private.load_candidate_review_detail_unchecked(uuid,uuid,uuid,uuid,uuid),
  private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid),
  private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function
  private.begin_sourcing_judgement_batch(uuid,integer),
  private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)
to provena_worker;
grant execute on function
  private.request_sourcing_run_rescore(uuid,uuid,uuid,uuid,uuid,uuid,uuid),
  private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer),
  private.load_candidate_review_queue(uuid,uuid,uuid,uuid,uuid,text,uuid),
  private.load_candidate_review_detail(uuid,uuid,uuid,uuid,uuid),
  private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)
to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923073824','20260923073824',null);
reset search_path;
reset role;
commit;
