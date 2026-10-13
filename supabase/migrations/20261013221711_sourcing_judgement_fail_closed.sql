begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- A judgement batch that exhausts its attempts leaves its rows awaiting
-- judgement. The checklist branch of finalize used to admit those rows on
-- their provisional band, so a requirement the judge never checked read as
-- passed and the people stood in review as matches. A checklist run now ends
-- the way a legacy run always has: completed only with exact evaluation
-- coverage, otherwise failed with sourcing_scoring_incomplete, every judged
-- row kept, and the unjudged rows left awaiting judgement for the repair door
-- (request_sourcing_run_rescore) to re-enqueue.
create or replace function private.finalize_sourcing_run_evaluation_unchecked(p_job_id uuid)
returns table (outcome text, run_id uuid, scored_count integer, eligible_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare job_record app.job_runs%rowtype; run_record app.sourcing_runs%rowtype;
  coverage_record record; now_value timestamptz:=pg_catalog.clock_timestamp();
  version_record app.strategy_versions%rowtype; is_checklist boolean;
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
  -- A claim that outlived its lease cannot write after this point. Keep its
  -- evidence and paid-attempt count, then judge coverage.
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
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  is_checklist := coalesce(version_record.filters_json ->> 'kind' = 'checklist', false);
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
  if is_checklist then
    perform private.rank_checklist_run_results(run_record.id);
    update app.sourcing_runs sr set status='completed'::app.run_status,
      failure_code=null,completed_at=now_value,
      match_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='match'),
      near_miss_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='near_miss'),
      hidden_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='hidden')
    where sr.id=run_record.id;
    update app.job_runs j set status='succeeded'::app.work_status,
      error_code=null,completed_at=now_value,heartbeat_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'eligibleCount',coverage_record.eligible_count,
        'scoredCount',coverage_record.scored_count,'missingCount',0)
      where j.id=p_job_id;
    return query select 'completed'::text,run_record.id,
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
      and rr.eligibility<>'filtered'
  )
  update app.sourcing_run_results rr set match_rank=ranked.new_rank+1000000
  from ranked where ranked.id=rr.id;
  update app.sourcing_run_results rr set match_rank=rr.match_rank-1000000
    where rr.sourcing_run_id=run_record.id and rr.eligibility<>'filtered';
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

comment on function private.finalize_sourcing_run_evaluation_unchecked(uuid) is
  'F13 (PRO-263). Worker-only, finishes an evaluation job once every batch has settled or exhausted. Completes only with exact evaluation coverage for both run kinds; otherwise the run fails with sourcing_scoring_incomplete, judged rows keep their evidence and unjudged rows stay awaiting_judgement for request_sourcing_run_rescore. A checklist run re-ranks on completion.';

-- The judge now gets one provider attempt per worker step with a longer
-- provider timeout, so a batch claim must outlive that attempt plus its settle.
do $patch$
declare
  definition text;
  marker text := $old$lease_expires_at=now_value+interval '120 seconds'$old$;
  replacement text := $new$lease_expires_at=now_value+interval '200 seconds'$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.begin_sourcing_judgement_batch(uuid, integer)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected begin_sourcing_judgement_batch lease';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

do $check$
declare
  finalize_definition text;
  begin_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.finalize_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure
  ) into strict finalize_definition;
  if finalize_definition like '%admit_checklist_survivor%'
    or finalize_definition not like '%sourcing_run_evaluation_coverage%' then
    raise exception 'finalize_sourcing_run_evaluation_unchecked still admits unjudged rows';
  end if;
  select pg_catalog.pg_get_functiondef(
    'private.begin_sourcing_judgement_batch(uuid, integer)'::pg_catalog.regprocedure
  ) into strict begin_definition;
  if begin_definition not like $lease$%interval '200 seconds'%$lease$ then
    raise exception 'begin_sourcing_judgement_batch does not carry the 200 second lease';
  end if;
end
$check$;

-- Worker-only doors keep their signatures and return shapes, so the ledger
-- floor stays where the previous head row put it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261013221711', '20261013194934', null);

reset search_path;
reset role;

commit;
