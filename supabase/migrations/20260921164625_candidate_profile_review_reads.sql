begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set local check_function_bodies = on;
set local search_path = '';
set role provena_migrator;

-- PRO-265: protected, read-only candidate review projections.

create function private.load_candidate_review_queue(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_id uuid default null
)
returns table (outcome text, queue_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  selected_record app.sourcing_run_results%rowtype;
  queue_value jsonb;
begin
  if not exists (
    select 1 from app.members m where m.id = p_actor_member_id
      and m.auth_user_id = p_actor_auth_user_id
      and m.status = 'active'::app.member_status
  ) then return query select 'actor_forbidden', null::jsonb; return; end if;

  if not exists (
    select 1 from app.roles r join app.companies c on c.id = r.company_id
    where r.id = p_role_id and c.status = 'active'::app.company_status
  ) then return query select 'role_not_found', null::jsonb; return; end if;

  select sr.* into run_record from app.sourcing_runs sr
  where sr.id = p_run_id and sr.role_id = p_role_id
    and sr.source = 'crust_search'::app.run_source;
  if run_record.id is null then
    return query select 'run_not_found', null::jsonb; return;
  end if;
  if run_record.status <> 'completed'::app.run_status then
    return query select 'run_not_finished', pg_catalog.jsonb_build_object(
      'runId', run_record.id, 'runNumber', run_record.run_number,
      'runStatus', run_record.status, 'strategyVersionId', run_record.strategy_version_id,
      'storedCount', 0, 'pendingCount', 0, 'approvedCount', 0,
      'rejectedCount', 0, 'skippedCount', 0, 'unavailableCount', 0,
      'selectedResultId', null, 'selectedReviewable', false,
      'selectedPosition', null, 'previousResultId', null, 'nextResultId', null
    ); return;
  end if;

  if p_result_id is not null then
    select rr.* into selected_record from app.sourcing_run_results rr
    where rr.id = p_result_id and rr.sourcing_run_id = run_record.id
      and rr.role_id = p_role_id;
    if selected_record.id is null then
      return query select 'result_not_found', null::jsonb; return;
    end if;
  end if;

  with classified as (
    select rr.*,
      coalesce((rr.eligibility = 'eligible'
       and rr.review_disposition = 'pending'
       and ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
       and private.find_person_suppression(r.company_id, rr.person_id) is null), false) as reviewable
    from app.sourcing_run_results rr
    join app.roles r on r.id = rr.role_id
    left join app.candidacies ca on ca.id = rr.candidacy_id
      and ca.role_id = rr.role_id and ca.person_id = rr.person_id
    where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
  ), targets as (
    select id, match_rank from classified where reviewable
  ), selected as (
    select coalesce(p_result_id, (select id from targets order by match_rank, id limit 1)) id
  ), anchor as (
    select rr.id, rr.match_rank from classified rr join selected s on s.id = rr.id
  )
  select pg_catalog.jsonb_build_object(
    'runId', run_record.id, 'runNumber', run_record.run_number,
    'runStatus', run_record.status, 'strategyVersionId', run_record.strategy_version_id,
    'storedCount', (select count(*) from classified),
    'pendingCount', (select count(*) from classified where reviewable),
    'approvedCount', (select count(*) from classified where review_disposition = 'approved'),
    'rejectedCount', (select count(*) from classified where review_disposition = 'rejected'),
    'skippedCount', (select count(*) from classified where review_disposition = 'skipped'),
    'unavailableCount', (select count(*) from classified
      where not reviewable and review_disposition in ('pending', 'not_reviewable')),
    'selectedResultId', (select id from selected),
    'selectedReviewable', exists(select 1 from targets t join selected s on s.id=t.id),
    'selectedPosition', case
      when exists(select 1 from targets t join selected s on s.id = t.id)
      then (select count(*) from targets t cross join anchor a where (t.match_rank, t.id) <= (a.match_rank, a.id))
      else null
    end,
    'previousResultId', (select t.id from targets t, anchor a where (t.match_rank, t.id) < (a.match_rank, a.id) order by t.match_rank desc, t.id desc limit 1),
    'nextResultId', case
      when exists(select 1 from targets t join selected s on s.id=t.id)
      then (select t.id from targets t, anchor a where (t.match_rank, t.id) > (a.match_rank, a.id) order by t.match_rank, t.id limit 1)
      else coalesce(
        (select t.id from targets t, anchor a where (t.match_rank, t.id) > (a.match_rank, a.id) order by t.match_rank, t.id limit 1),
        (select t.id from targets t order by t.match_rank, t.id limit 1)
      )
    end
  ) into queue_value;

  if (queue_value ->> 'storedCount')::integer = 0 then
    return query select 'empty_run', queue_value; return;
  end if;
  if (queue_value ->> 'pendingCount')::integer = 0 then
    if (queue_value ->> 'approvedCount')::integer = 0
      and (queue_value ->> 'rejectedCount')::integer = 0
      and (queue_value ->> 'skippedCount')::integer = 0
    then
      return query select 'no_reviewable_candidates', queue_value; return;
    end if;
    return query select 'no_pending_candidates', queue_value; return;
  end if;
  if p_result_id is not null and not (queue_value ->> 'selectedReviewable')::boolean then
    return query select 'selected_not_reviewable', queue_value; return;
  end if;
  return query select 'loaded', queue_value;
end
$function$;

create function private.load_candidate_review_detail(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_id uuid
)
returns table (outcome text, detail_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare detail_value jsonb; evaluation_count integer;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden', null::jsonb; return; end if;

  if not exists (select 1 from app.roles r join app.companies c on c.id=r.company_id
    where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found', null::jsonb; return; end if;

  select count(*) into evaluation_count
  from app.candidate_evaluations ce
  join app.sourcing_run_results rr on rr.id=ce.sourcing_run_result_id
  where rr.id=p_result_id and rr.sourcing_run_id=p_run_id and rr.role_id=p_role_id
    and ce.strategy_version_id=rr.strategy_version_id
    and ce.profile_snapshot_id=rr.profile_snapshot_id and ce.person_id=rr.person_id;
  if evaluation_count > 1 then
    return query select 'inconsistent_evidence', null::jsonb; return;
  end if;

  select pg_catalog.jsonb_build_object(
    'resultId', rr.id, 'runId', sr.id, 'runNumber', sr.run_number,
    'strategyVersionId', rr.strategy_version_id, 'strategyVersionNumber', sv.version_number,
    'profileSnapshotId', rr.profile_snapshot_id,
    'profileSchemaVersion', ps.profile_schema_version, 'profile', ps.profile_json,
    'observedAt', ps.observed_at, 'matchScore', rr.match_score,
    'signalScores', rr.signal_scores_json,
    'evaluation', case when ce.id is null then null else pg_catalog.jsonb_build_object(
      'id', ce.id, 'score', ce.score, 'tier', ce.tier,
      'rankingReason', ce.ranking_reason,
      'criteria', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'criterionId', sc.id, 'label', sc.label, 'outcome', cr.outcome,
        'scoreContribution', cr.score_contribution, 'explanation', cr.explanation,
        'evidence', cr.evidence_json) order by sc.ordinal)
        from app.criterion_evaluations cr join app.strategy_criteria sc
          on sc.id=cr.strategy_criterion_id and sc.strategy_version_id=cr.strategy_version_id
        where cr.candidate_evaluation_id=ce.id), '[]'::jsonb)
    ) end
  ) into detail_value
  from app.sourcing_run_results rr
  join app.sourcing_runs sr on sr.id=rr.sourcing_run_id and sr.role_id=rr.role_id
  join app.strategy_versions sv on sv.id=rr.strategy_version_id
  join app.strategies strategy_row on strategy_row.id=sv.strategy_id
    and strategy_row.role_id=rr.role_id
  join app.person_profile_snapshots ps on ps.id=rr.profile_snapshot_id and ps.person_id=rr.person_id
  left join app.candidate_evaluations ce on ce.sourcing_run_result_id=rr.id
    and ce.strategy_version_id=rr.strategy_version_id
    and ce.profile_snapshot_id=rr.profile_snapshot_id and ce.person_id=rr.person_id
  where rr.id=p_result_id and rr.sourcing_run_id=p_run_id and rr.role_id=p_role_id
    and sr.status='completed'::app.run_status;
  if detail_value is null then return query select 'not_found', null::jsonb; return; end if;
  return query select 'loaded', detail_value;
end
$function$;

create function private.load_sourcing_run_results_for_run_page(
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
    'judgementCriteriaCount',(select count(*) from pg_catalog.jsonb_array_elements(coalesce(sv.filters_json->'ranking','[]'::jsonb)) e(value) where e.value->>'kind'='judgement'))
    into run_value from app.sourcing_runs sr join app.strategy_versions sv on sv.id=sr.strategy_version_id
    join app.roles r on r.id=sr.role_id join app.companies c on c.id=r.company_id
    where sr.id=p_run_id and sr.role_id=p_role_id and sr.source='crust_search'::app.run_source
      and sr.status in ('completed'::app.run_status,'evaluating'::app.run_status) and c.status='active'::app.company_status;
  if run_value is null then return query select 'run_not_found',null::jsonb,null::jsonb,null::boolean,null::boolean; return; end if;
  with rows as (select rr.match_rank, pg_catalog.jsonb_build_object('resultId',rr.id,'fullName',p.full_name,
    'currentTitle',p.current_title,'currentCompanyName',p.current_company_name,'headline',p.current_headline,
    'linkedinUrl',pi.normalized_value,'eligibility',rr.eligibility,'reviewDisposition',rr.review_disposition,
    'candidacyId',rr.candidacy_id,'providerRank',rr.provider_rank,'matchRank',rr.match_rank,'matchScore',rr.match_score,
    'signalScores',rr.signal_scores_json,'tier',ce.tier,'rankingReason',ce.ranking_reason,'fullyScored',ce.id is not null) value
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

revoke all on function private.load_candidate_review_queue(uuid,uuid,uuid,uuid,uuid),
  private.load_candidate_review_detail(uuid,uuid,uuid,uuid,uuid),
  private.load_sourcing_run_results_for_run_page(uuid,uuid,uuid,uuid,integer,integer,integer)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_candidate_review_queue(uuid,uuid,uuid,uuid,uuid),
  private.load_candidate_review_detail(uuid,uuid,uuid,uuid,uuid),
  private.load_sourcing_run_results_for_run_page(uuid,uuid,uuid,uuid,integer,integer,integer) to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20260921164625','20260920150000',null);

reset search_path;
reset role;
commit;
