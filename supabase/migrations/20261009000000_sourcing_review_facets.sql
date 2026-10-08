begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-329 (P1 of the candidate review revamp): review decisions move onto the
-- Sourcing results table.
--
-- 1. private.load_sourcing_run_review_facets reads, for one run and one page of
--    result ids (at most 100), everything the table needs to offer Approve and
--    Reject on a row: the run-level counts, Role and Role Brain flags and the
--    rejection reasons once, then per row the fence operands the commands
--    check, whether the row is reviewable and why not, the stored decision with
--    the deciding Member's name, and, only when asked, the raw saved profile.
--    It writes nothing and reads nothing a Member cannot already open on the
--    review route.
-- 2. load_sourcing_run_results_filtered_page gains a 12-argument overload whose
--    p_review narrows by review disposition before pagination; the 11-argument
--    signature stays as a wrapper pinned to 'all'. Row keys do not change.
--
-- The web adapter calls the 12-argument overload, so a build from before this
-- revision cannot overlap it: the head and every runtime floor move here.
-- ---------------------------------------------------------------------------

create function private.load_sourcing_run_review_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[],
  p_include_profiles boolean
)
returns table (outcome text, run_json jsonb, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  coverage_record record;
  count_record record;
  superseded boolean;
  run_finished boolean;
  role_active boolean;
  brain_approved boolean;
  reasons_json jsonb;
begin
  if p_result_ids is null or p_include_profiles is null
    or pg_catalog.cardinality(p_result_ids) > 100
  then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.members m where m.id = p_actor_member_id
      and m.auth_user_id = p_actor_auth_user_id
      and m.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.roles r join app.companies c on c.id = r.company_id
    where r.id = p_role_id and c.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select sr.* into run_record from app.sourcing_runs sr
  where sr.id = p_run_id and sr.role_id = p_role_id
    and sr.source = 'crust_search'::app.run_source;
  if run_record.id is null then
    return query select 'run_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select r.* into role_record from app.roles r where r.id = p_role_id;
  select rb.* into brain_record from app.role_brains rb where rb.role_id = p_role_id;

  superseded := exists (
    select 1 from app.sourcing_runs child
    where child.parent_run_id = run_record.id
      and child.status = 'completed'::app.run_status
  );
  select * into coverage_record
  from private.sourcing_run_evaluation_coverage(run_record.id);
  run_finished := run_record.status = 'completed'::app.run_status
    and coverage_record.missing_count = 0
    and not coverage_record.inconsistent_evidence;
  role_active := role_record.status = 'active'::app.role_status;
  brain_approved := brain_record.id is not null
    and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;

  -- "Actionable" is the queue read's own definition, so the counts agree with
  -- the figures Members saw on the review route.
  with classified as (
    select rr.id, rr.candidacy_id, rr.review_disposition,
      coalesce(rr.eligibility = 'eligible'
        and rr.review_disposition in ('pending', 'skipped')
        and ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
        and private.find_person_suppression(role_record.company_id, rr.person_id) is null,
        false) as actionable,
      ca.current_pipeline_state as pipeline_state
    from app.sourcing_run_results rr
    left join app.candidacies ca on ca.id = rr.candidacy_id
      and ca.role_id = rr.role_id and ca.person_id = rr.person_id
    where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
  )
  select
    pg_catalog.count(*) filter (where actionable)::integer as undecided_count,
    pg_catalog.count(*) filter (where review_disposition = 'approved')::integer as approved_count,
    pg_catalog.count(*) filter (where review_disposition = 'rejected')::integer as rejected_count,
    pg_catalog.count(*) filter (where review_disposition not in ('approved', 'rejected')
      and not actionable)::integer as unavailable_count,
    pg_catalog.count(distinct candidacy_id) filter (where candidacy_id is not null
      and pipeline_state = 'cpl_approved'::app.candidate_pipeline_state)::integer as ready_count
  into count_record
  from classified;

  reasons_json := pg_catalog.jsonb_build_object(
    'standardCatalogVersion', 1,
    'standards', pg_catalog.jsonb_build_array('too_senior', 'too_junior',
      'wrong_industry', 'tenure_too_long', 'already_done_exact_role'),
    'brainVersionId', case when brain_approved then brain_record.current_version_id else null end,
    'brain', case when brain_approved then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'itemId', bi.id, 'stableKey', bi.stable_key, 'text', bi.display_text)
        order by bi.ordinal, bi.id)
      from app.role_brain_items bi
      where bi.role_brain_version_id = brain_record.current_version_id
        and bi.section = 'anti_pattern'), '[]'::jsonb) else '[]'::jsonb end);

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'runId', run_record.id,
      'runSuperseded', superseded,
      'roleActive', role_active,
      'roleBrainApproved', brain_approved,
      'undecidedCount', count_record.undecided_count,
      'approvedCount', count_record.approved_count,
      'rejectedCount', count_record.rejected_count,
      'unavailableCount', count_record.unavailable_count,
      'readyCount', count_record.ready_count,
      'rejectionReasons', reasons_json),
    null::jsonb;

  return query
  select 'loaded'::text, null::jsonb,
    pg_catalog.jsonb_build_object(
      'resultId', rr.id,
      'candidacyId', rr.candidacy_id,
      'profileSnapshotId', rr.profile_snapshot_id,
      'strategyVersionId', rr.strategy_version_id,
      'candidacyLockVersion', ca.lock_version::text,
      'reviewDisposition', rr.review_disposition,
      'reviewable', reason.value is null,
      'unavailableReason', reason.value,
      'decision', case when terminal.id is null then null
        else pg_catalog.jsonb_build_object(
          'action', terminal.action,
          'actorMemberId', terminal.actor_member_id,
          'actorDisplayName', actor.display_name,
          'occurredAt', terminal.occurred_at,
          'feedback', case when fe.id is null then null
            else pg_catalog.jsonb_build_object(
              'sourceKind', fe.structured_feedback_json->>'sourceKind',
              'sourceText', fe.structured_feedback_json->>'sourceText',
              'note', fe.structured_feedback_json->>'note') end) end)
    || case when p_include_profiles then pg_catalog.jsonb_build_object(
        'profileSchemaVersion', ps.profile_schema_version,
        'profile', ps.profile_json) else '{}'::jsonb end
  from app.sourcing_run_results rr
  join app.person_profile_snapshots ps
    on ps.id = rr.profile_snapshot_id and ps.person_id = rr.person_id
  left join app.candidacies ca on ca.id = rr.candidacy_id
    and ca.role_id = rr.role_id and ca.person_id = rr.person_id
  -- A decision lives on the result it was made on. A row a continuation or a
  -- rescore carried forward is a different result of the same Candidacy, so it
  -- reads the Candidacy's decision once its own disposition says one was made.
  left join lateral (
    select ra.* from app.review_actions ra
    where ra.action in ('approve', 'reject')
      and (ra.sourcing_run_result_id = rr.id
        or (rr.candidacy_id is not null
          and ra.candidacy_id = rr.candidacy_id
          and rr.review_disposition in ('approved', 'rejected')))
    order by (ra.sourcing_run_result_id = rr.id) desc, ra.occurred_at desc, ra.id
    limit 1) terminal on true
  left join app.members actor on actor.id = terminal.actor_member_id
  left join app.feedback_events fe on fe.id = terminal.feedback_event_id
    and fe.candidacy_id = terminal.candidacy_id
  cross join lateral (select case
    when terminal.id is not null
      or rr.review_disposition in ('approved', 'rejected') then 'already_decided'
    when superseded then 'run_superseded'
    when not role_active then 'role_inactive'
    when not brain_approved then 'role_brain_not_approved'
    when not run_finished
      or (rr.eligibility = 'eligible'
        and not private.sourcing_run_result_evaluation_complete(rr.id)) then 'candidate_changed'
    when rr.eligibility <> 'eligible' then 'ineligible'
    when ca.id is null
      or ca.current_pipeline_state is distinct from 'surfaced'::app.candidate_pipeline_state
      then 'candidate_changed'
    when private.find_person_suppression(role_record.company_id, rr.person_id) is not null
      then 'suppressed'
    else null end as value) reason
  where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
    and rr.id = any (p_result_ids)
  order by rr.match_rank, rr.id;
end
$function$;

revoke all privileges on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean)
to provena_web;
comment on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean) is
  'PRO-329. One run''s review facets for a page of result ids (at most 100): run-level counts, Role/Brain/supersession flags and rejection reasons once, then per row the fence operands, reviewability with its closed reason, the stored decision with actor name and feedback, and, only when asked, the raw saved profile. Active-Member-pair checked; web only; reads nothing a Member cannot already open on the review route.';

CREATE FUNCTION private.load_sourcing_run_results_filtered_page(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_page integer, p_page_size integer, p_company text, p_tier text, p_score text, p_band text, p_strategy_id uuid, p_review text)
 RETURNS TABLE(outcome text, run_json jsonb, rows_json jsonb, pagination_json jsonb, company_options_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  coverage_record record;
  band_record record;
  latest_job_id uuid;
  judgement_count integer;
  pending_judgement_count integer;
  selected_rows jsonb;
  selected_pagination jsonb;
  selected_options jsonb;
begin
  if p_page is null or p_page < 1 or p_page_size not in (25,50,100)
    or p_page_size is null or p_tier is null
    or p_tier not in ('all','1','2','3','not_fully_scored')
    or p_score is null or p_score not in ('all','80_plus','50_to_80','below_50')
    or p_band is null or p_band not in ('all','match','near_miss')
    or p_review is null or p_review not in ('all','undecided','approved','rejected')
    or (p_band<>'all' and p_tier<>'all')
    or (p_company is not null and p_company <> 'unknown' and (
      pg_catalog.left(p_company,5) <> 'name:'
      or pg_catalog.length(p_company) not between 6 and 305
      or pg_catalog.btrim(pg_catalog.substr(p_company,6)) = ''
      or pg_catalog.btrim(pg_catalog.substr(p_company,6)) <> pg_catalog.substr(p_company,6)
      or p_company ~ '[[:cntrl:]]'))
  then raise exception using errcode='22023', message='Invalid sourcing results request.'; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
      and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
      where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;

  -- PRO-326: results belong to one thread. A caller that cannot name exactly
  -- one (the rolling-compatibility wrapper on a Role with none or several
  -- open threads) is refused rather than guessed for.
  if p_strategy_id is null
  then return query select 'thread_required'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;
  if not exists(select 1 from app.strategies st
      where st.id=p_strategy_id and st.role_id=p_role_id)
  then return query select 'thread_not_found'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;

  if p_run_id is null then
    select sr.* into run_record from app.sourcing_runs sr
      where sr.role_id=p_role_id and sr.strategy_id=p_strategy_id
        and sr.source='crust_search'::app.run_source
        and (sr.status in ('completed'::app.run_status,'evaluating'::app.run_status)
          or (sr.status='failed'::app.run_status
            and sr.failure_code='sourcing_scoring_incomplete'))
      order by sr.run_number desc limit 1;
  else
    select sr.* into run_record from app.sourcing_runs sr
      where sr.id=p_run_id and sr.role_id=p_role_id
        and sr.strategy_id=p_strategy_id
        and sr.source='crust_search'::app.run_source
        and (sr.status in ('completed'::app.run_status,'evaluating'::app.run_status)
          or (sr.status='failed'::app.run_status
            and sr.failure_code='sourcing_scoring_incomplete'));
  end if;
  if run_record.id is null then
    return query select case when p_run_id is null then 'no_completed_run' else 'run_not_found' end::text,
      null::jsonb,null::jsonb,null::jsonb,null::jsonb;
    return;
  end if;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  select pg_catalog.count(*) into judgement_count
    from private.sourcing_version_judgement_criteria(version_record.id);
  select * into coverage_record from private.sourcing_run_evaluation_coverage(run_record.id);
  select j.id into latest_job_id from app.job_runs j
    where j.job_type='evaluate-sourcing-run-v1' and j.subject_id=run_record.id
    order by j.attempt_number desc,j.created_at desc,j.id desc limit 1;
  select pg_catalog.count(*)::integer into pending_judgement_count
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=run_record.id and rr.eligibility='awaiting_judgement';

  select
    pg_catalog.count(*) filter (where rr.band='match')::integer as match_count,
    pg_catalog.count(*) filter (where rr.band='near_miss')::integer as near_miss_count,
    pg_catalog.count(*) filter (where rr.band='hidden')::integer as hidden_count,
    coalesce(pg_catalog.bool_or(rr.band is not null),false) as is_checklist
  into band_record
  from app.sourcing_run_results rr
  where rr.sourcing_run_id=run_record.id;

  with base as materialized (
    select rr.id result_id, rr.match_rank, rr.provider_rank, rr.eligibility,
      rr.candidacy_id, rr.match_score, rr.signal_scores_json, rr.band,
      rr.role_id, rr.person_id, rr.exclusion_reason, rr.review_disposition,
      person.full_name, person.current_title, person.current_headline,
      identifier.normalized_value linkedin_url,
      nullif(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName'),'') company_name,
      case when nullif(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName'),'') is null
        then 'unknown'
        else 'name:' || pg_catalog.lower(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName')) end company_token,
      completeness.complete fully_scored,
      case when completeness.complete then evaluation.evaluation_kind else null end evaluation_kind,
      case when completeness.complete then evaluation.score else null end evaluated_score,
      case when completeness.complete then evaluation.tier else null end evaluated_tier,
      case when completeness.complete then evaluation.ranking_reason else null end ranking_reason,
      case when completeness.complete then evaluation.checklist_evidence_json else null end checklist_evidence_json,
      case when rr.eligibility='awaiting_judgement' then 'pending' else null end scoring_state,
      coalesce(completeness.complete
        and evaluation.checklist_evidence_json -> 'judgement' ->> 'state' = 'unavailable',
        false) not_fully_scored
    from app.sourcing_run_results rr
    join app.people person on person.id=rr.person_id
    join app.person_profile_snapshots snapshot
      on snapshot.id=rr.profile_snapshot_id and snapshot.person_id=rr.person_id
    left join lateral (
      select pi.normalized_value from app.person_identifiers pi
      where pi.person_id=rr.person_id and pi.kind='linkedin_url'
        and pi.provider_connection_id is null
      order by pi.id limit 1
    ) identifier on true
    cross join lateral (
      select case when rr.eligibility='eligible'
        then private.sourcing_run_result_evaluation_complete(rr.id)
        else false end complete
    ) completeness
    left join lateral (
      select ce.evaluation_kind,ce.score,ce.tier,ce.ranking_reason,ce.checklist_evidence_json
      from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=rr.id
        and ce.strategy_version_id=rr.strategy_version_id
      order by ce.id limit 1
    ) evaluation on completeness.complete
    where rr.sourcing_run_id=run_record.id
      and rr.eligibility<>'filtered'
  ), company_groups as (
    select company_token value,
      case when company_token='unknown' then 'Company not recorded'
        else pg_catalog.min(company_name collate "C") end label
    from base group by company_token
  ), options as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'value',value,'label',label) order by value),'[]'::jsonb) value
    from company_groups
  ), filtered as materialized (
    select * from base b
    where (p_company is null or b.company_token=p_company)
      and (p_tier='all'
        or (p_tier='not_fully_scored' and b.eligibility='eligible' and not b.fully_scored)
        or (p_tier in ('1','2','3') and b.eligibility='eligible'
          and b.fully_scored and b.evaluated_score is not null
          and b.evaluated_tier=case when p_tier in ('1','2','3') then p_tier::integer end))
      and (p_score='all' or (b.eligibility='eligible' and b.fully_scored
        and b.evaluated_score is not null and (
          (p_score='80_plus' and b.evaluated_score>=80)
          or (p_score='50_to_80' and b.evaluated_score>=50 and b.evaluated_score<80)
          or (p_score='below_50' and b.evaluated_score<50))))
      and (p_band='all' or b.band=p_band)
      and (p_review='all'
        or (p_review='undecided' and b.review_disposition in ('pending','skipped'))
        or (p_review='approved' and b.review_disposition='approved')
        or (p_review='rejected' and b.review_disposition='rejected'))
  ), counts as (
    select pg_catalog.count(*)::integer total_count from filtered
  ), page_meta as (
    select total_count,
      ((total_count+p_page_size-1)/p_page_size)::integer total_pages,
      least(p_page,greatest(1,
        (total_count+p_page_size-1)/p_page_size))::integer page_number
    from counts
  ), numbered as (
    select f.*,row_number() over(order by f.match_rank asc,f.result_id asc) ordinal
    from filtered f
  ), selected as (
    select n.* from numbered n cross join page_meta m
    where n.ordinal > ((m.page_number-1)::bigint*p_page_size)
      and n.ordinal <= (m.page_number::bigint*p_page_size)
  ), row_payload as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'resultId',s.result_id,'fullName',s.full_name,
      'currentTitle',s.current_title,'currentCompanyName',s.company_name,
      'headline',s.current_headline,'linkedinUrl',s.linkedin_url,
      'eligibility',s.eligibility,'candidacyId',s.candidacy_id,
      'providerRank',s.provider_rank,'matchRank',s.match_rank,
      'matchScore',s.match_score,'signalScores',s.signal_scores_json,
      'fullyScored',s.fully_scored,'evaluationKind',s.evaluation_kind,
      'evaluatedScore',s.evaluated_score,'tier',s.evaluated_tier,
      'rankingReason',s.ranking_reason,'band',s.band,
      'checklistEvidence',s.checklist_evidence_json,
      'scoringState',s.scoring_state,'notFullyScored',s.not_fully_scored,
      'alsoIn',also_in.also_in_json,
      'displayedScore',case
        when s.band='near_miss' and s.checklist_evidence_json is not null
          then pg_catalog.round(
            (s.match_score * coalesce(
              (s.checklist_evidence_json->>'closeness')::numeric,1))::numeric,4)
        else s.match_score end)
      order by s.match_rank,s.result_id),'[]'::jsonb) value from selected s
    left join lateral (
      -- PRO-327 (D9): a person this run found who already has a Candidacy on
      -- the Role. The facet names the run that opened that Candidacy (the
      -- lowest-numbered run holding one of its eligible rows) and its thread,
      -- and the Candidacy's shared decision. It is read for the selected page
      -- only, and it carries no row of its own: the decision stays the
      -- Candidacy's.
      select pg_catalog.jsonb_build_object(
        'strategyId',origin.strategy_id,'threadTitle',origin.thread_title,
        'threadNumber',origin.thread_number,'runId',origin.run_id,
        'runNumber',origin.run_number,
        'decision',case
          when origin.run_id is null then null
          when candidacy.current_pipeline_state
            = 'cpl_rejected'::app.candidate_pipeline_state then 'rejected'
          when candidacy.current_pipeline_state
            = 'surfaced'::app.candidate_pipeline_state
            then case when origin.skipped then 'skipped' else 'pending' end
          else 'approved' end) also_in_json
      from app.candidacies candidacy
      left join lateral (
        select origin_run.id run_id,origin_run.run_number,origin_run.strategy_id,
          thread.title thread_title,thread.thread_number,
          exists(select 1 from app.sourcing_run_results skipped_row
            where skipped_row.candidacy_id=candidacy.id
              and skipped_row.eligibility='eligible'
              and skipped_row.review_disposition='skipped') skipped
        from app.sourcing_run_results origin_row
        join app.sourcing_runs origin_run on origin_run.id=origin_row.sourcing_run_id
        join app.strategies thread on thread.id=origin_run.strategy_id
        where origin_row.candidacy_id=candidacy.id
          and origin_row.eligibility='eligible'
        order by origin_run.run_number asc,origin_row.id asc limit 1
      ) origin on true
      where candidacy.role_id=s.role_id and candidacy.person_id=s.person_id
    ) also_in on s.eligibility='duplicate'
      and s.exclusion_reason='existing_candidacy'
  )
  select row_payload.value,
    pg_catalog.jsonb_build_object('page',m.page_number,'pageSize',p_page_size,
      'totalCount',m.total_count,'totalPages',m.total_pages,
      'rangeStart',case when m.total_count=0 then 0 else (m.page_number-1)*p_page_size+1 end,
      'rangeEnd',least(m.page_number*p_page_size,m.total_count),
      'hasPrevious',m.page_number>1,'hasNext',m.page_number<m.total_pages),
    options.value into selected_rows,selected_pagination,selected_options
  from row_payload cross join page_meta m cross join options;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object('id',run_record.id,'runNumber',run_record.run_number,
      'status',run_record.status,'batchSize',run_record.requested_batch_size,
      'returnedCount',run_record.returned_count,'netNewCount',run_record.net_new_count,
      'failureCode',run_record.failure_code,'createdAt',run_record.created_at,
      'completedAt',run_record.completed_at,'eligibleCount',coverage_record.eligible_count,
      'scoredCount',coverage_record.scored_count,'missingCount',coverage_record.missing_count,
      'evaluationJobId',latest_job_id,'judgementCriteriaCount',judgement_count,
      'pendingJudgementCount',pending_judgement_count,
      'kind',case when band_record.is_checklist then 'checklist' else 'legacy' end,
      'matchCount',band_record.match_count,'nearMissCount',band_record.near_miss_count,
      'hiddenCount',band_record.hidden_count),
    selected_rows,selected_pagination,selected_options;
end
$function$;

revoke all privileges on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)
to provena_web;

comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text) is
  'PRO-326. Reads one thread''s run: its newest completed, evaluating or scoring-incomplete run by default, or the named run when it belongs to the thread (run_not_found otherwise). A null thread is thread_required; an id that is not this Role''s is thread_not_found. PRO-327: each duplicate row (existing_candidacy) carries alsoIn, the thread and run that opened the Role''s Candidacy for that person and its shared decision, read for the selected page only. PRO-329: p_review narrows by review disposition before pagination; undecided is pending or skipped (D4).';

create or replace function private.load_sourcing_run_results_filtered_page(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid,
  p_page integer, p_page_size integer, p_company text, p_tier text, p_score text,
  p_band text, p_strategy_id uuid)
returns table(outcome text, run_json jsonb, rows_json jsonb, pagination_json jsonb, company_options_json jsonb)
language sql stable security definer set search_path = ''
as $function$
  select * from private.load_sourcing_run_results_filtered_page(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_page, p_page_size,
    p_company, p_tier, p_score, p_band, p_strategy_id, 'all');
$function$;

comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid) is
  'PRO-329. The 11-argument signature, kept for rolling compatibility: it pins p_review to all and otherwise behaves as the 12-argument overload.';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261009000000', '20261009000000', null);

reset search_path;
reset role;

commit;
