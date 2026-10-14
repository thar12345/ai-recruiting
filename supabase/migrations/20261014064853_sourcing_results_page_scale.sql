begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-432: the Sourcing results page, the review facets and the approval
-- guard each asked "is this result's evaluation complete?" once per row, and
-- each answer grouped candidate_evaluations, counted criterion rows and
-- searched app.ai_runs for the job with job.id::text = the manifest's jobId,
-- which cannot use the job_runs primary key. A render paid for that about five
-- times per eligible row, and the page also read every row's profile JSON,
-- identifiers and evaluation evidence although it shows at most 100 rows.
--
-- private.sourcing_run_evaluation_completeness answers for a whole run, or one
-- result, in one set-based pass. The run-constant facts (judgement criteria,
-- the needed criterion rows, the lineage root) are read once, the criterion
-- rows are counted by one grouped join, and the manifest's jobId is compared
-- as a uuid after a lowercase canonical-form check, so a malformed or
-- upper-case value is incomplete and never raises. Every condition of the
-- previous per-row function is kept; the answer is false unless every one
-- holds, so an incomplete evaluation can never read complete.
--
-- The two public readers keep their signatures and now delegate to it. The
-- results page, the facets and the approval guard read the helper once per call
-- and derive their run figures, row flags and refusals from that one set. The
-- page opens the company, identifier, evaluation and "also in" detail for the
-- rows it shows only, and caps the company options at 1000. The facets look up
-- a row's terminal decision through two indexed branches instead of an OR.
-- Signatures, return shapes, ordering and grants are unchanged, so only the
-- schema head moves.
-- ---------------------------------------------------------------------------

do $precondition$
begin
  if pg_catalog.to_regprocedure(
       'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)') is null
    or pg_catalog.to_regprocedure(
       'private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)') is null
    or pg_catalog.to_regprocedure(
       'private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.sourcing_run_result_evaluation_complete(uuid)') is null
    or pg_catalog.to_regprocedure('private.sourcing_run_evaluation_coverage(uuid)') is null
    or pg_catalog.to_regprocedure('private.sourcing_version_judgement_criteria(uuid)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
  then
    raise exception 'PRO-432: a function the Sourcing results readers rely on is missing';
  end if;
  if pg_catalog.to_regclass('app.person_identifiers_person_kind_idx') is null
    or pg_catalog.to_regclass('app.review_actions_candidacy_idx') is null
  then
    raise exception 'PRO-432: an index the Sourcing results readers rely on is missing';
  end if;
end
$precondition$;

create function private.sourcing_run_evaluation_completeness(p_run_id uuid, p_result_id uuid)
returns table (result_id uuid, eligibility text, complete boolean, evaluation_count integer)
language sql
stable
security definer
set search_path = ''
as $function$
  with result_rows as (
    select rr.id, rr.eligibility, rr.role_id, rr.person_id, rr.sourcing_run_id,
      rr.profile_snapshot_id, rr.strategy_version_id, rr.match_score, rr.band
    from app.sourcing_run_results rr
    where rr.sourcing_run_id = p_run_id
      and rr.eligibility in ('eligible', 'awaiting_judgement')
      and (p_result_id is null or rr.id = p_result_id)
  ), run_lineage as (
    select coalesce(sr.lineage_root_run_id, sr.id) root_run_id
    from app.sourcing_runs sr
    where sr.id = p_run_id
  ), version_ids as (
    select distinct r.strategy_version_id version_id
    from result_rows r
  ), needed_criteria as (
    select distinct sc.strategy_version_id version_id, sc.id criterion_id
    from version_ids v
    cross join lateral private.sourcing_version_judgement_criteria(v.version_id) needed
    join app.strategy_criteria sc on sc.strategy_version_id = v.version_id
      and sc.criterion_key = needed.criterion_key
  ), judgement_key_criteria as (
    select sc.strategy_version_id version_id, sc.id criterion_id
    from version_ids v
    join app.strategy_criteria sc on sc.strategy_version_id = v.version_id
      and sc.criterion_key like 'judgement|%'
  ), versions as (
    select sv.id version_id,
      (select pg_catalog.count(*)
        from pg_catalog.jsonb_array_elements(
          coalesce(sv.filters_json -> 'ranking', '[]'::pg_catalog.jsonb)) ranking(value)
        where ranking.value ->> 'kind' = 'judgement') judgement_count,
      (select pg_catalog.count(*)
        from private.sourcing_version_judgement_criteria(sv.id)) helper_count,
      (select pg_catalog.count(*)
        from needed_criteria n where n.version_id = sv.id) needed_count,
      (select pg_catalog.count(*)
        from judgement_key_criteria k where k.version_id = sv.id) judgement_key_count
    from app.strategy_versions sv
    join version_ids v on v.version_id = sv.id
  ), joined as (
    select rr.id result_id, rr.eligibility, rr.role_id, rr.person_id, rr.sourcing_run_id,
      rr.profile_snapshot_id, rr.strategy_version_id, rr.match_score, rr.band,
      ce.id evaluation_id, ce.role_id evaluation_role_id,
      ce.person_id evaluation_person_id,
      ce.profile_snapshot_id evaluation_snapshot_id,
      ce.strategy_version_id evaluation_version_id,
      ce.evaluation_kind, ce.score, ce.tier, ce.ai_run_id, ce.checklist_evidence_json,
      pg_catalog.count(ce.id) over (partition by rr.id) evaluation_total,
      pg_catalog.row_number() over (partition by rr.id order by ce.id) ordinal
    from result_rows rr
    left join app.candidate_evaluations ce on ce.sourcing_run_result_id = rr.id
  ), criterion_counts as (
    select j.evaluation_id,
      pg_catalog.count(*) total_count,
      pg_catalog.count(*) filter (where nc.criterion_id is not null) needed_matched_count,
      pg_catalog.count(*) filter (where jk.criterion_id is not null) judgement_matched_count
    from joined j
    join app.criterion_evaluations criterion
      on criterion.candidate_evaluation_id = j.evaluation_id
    left join needed_criteria nc on nc.version_id = j.strategy_version_id
      and nc.criterion_id = criterion.strategy_criterion_id
    left join judgement_key_criteria jk on jk.version_id = j.strategy_version_id
      and jk.criterion_id = criterion.strategy_criterion_id
    where j.evaluation_total = 1
    group by j.evaluation_id
  )
  select j.result_id, j.eligibility,
    coalesce(
      j.eligibility = 'eligible'
      and j.evaluation_total = 1
      and j.evaluation_role_id = j.role_id
      and j.evaluation_person_id = j.person_id
      and j.evaluation_snapshot_id = j.profile_snapshot_id
      and j.evaluation_version_id = j.strategy_version_id
      and (
        (v.judgement_count = 0 and j.band is null and (
          (j.match_score is not null and j.evaluation_kind = 'deterministic'
            and j.score = j.match_score and j.tier = case
              when j.score >= 80 then 1 when j.score >= 50 then 2 else 3 end)
          or (j.match_score is null and j.evaluation_kind = 'not_ranked'
            and j.score is null and j.tier is null)))
        or (j.band in ('match', 'near_miss') and j.evaluation_kind = 'checklist'
          and j.score is not distinct from j.match_score
          and j.tier = case j.band when 'match' then 1 else 2 end
          and (v.helper_count = 0
            or (j.ai_run_id is null
              and j.checklist_evidence_json ->> 'schemaVersion' in ('3','4','5','6')
              and j.checklist_evidence_json -> 'judgement' ->> 'state' = 'unavailable')
            or (j.ai_run_id is not null
              and exists (select 1 from app.ai_runs ai
                join app.job_runs job
                  on job.id = case when ai.input_manifest_json ->> 'jobId'
                    ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    then (ai.input_manifest_json ->> 'jobId')::pg_catalog.uuid end
                  and job.job_type = 'evaluate-sourcing-run-v1'
                  and job.subject_type = 'sourcing_run'
                join app.sourcing_runs job_run on job_run.id = job.subject_id
                where ai.id = j.ai_run_id and ai.capability = 'sourcing_profile_judgement'
                  and coalesce(job_run.lineage_root_run_id, job_run.id) = lineage.root_run_id)
              and coalesce(cc.total_count, 0) = v.helper_count
              and coalesce(cc.needed_matched_count, 0) = v.needed_count)))
        or (v.judgement_count > 0 and j.evaluation_kind = 'judgement'
          and exists (select 1 from app.ai_runs ai
            join app.job_runs job
              on job.id = case when ai.input_manifest_json ->> 'jobId'
                ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then (ai.input_manifest_json ->> 'jobId')::pg_catalog.uuid end
              and job.job_type = 'evaluate-sourcing-run-v1'
              and job.subject_type = 'sourcing_run'
              and job.subject_id = j.sourcing_run_id
            where ai.id = j.ai_run_id and ai.capability = 'sourcing_profile_judgement')
          and exists (select 1 from app.ai_run_sources src
            join app.person_profile_snapshots ps
              on ps.id = j.profile_snapshot_id and ps.person_id = j.person_id
            where src.ai_run_id = j.ai_run_id
              and src.source_type = 'person_profile_snapshot'
              and src.source_id = j.profile_snapshot_id
              and src.source_label = j.result_id::text
              and src.content_checksum = ps.content_checksum)
          and v.judgement_key_count = v.judgement_count
          and coalesce(cc.total_count, 0) = v.judgement_count
          and coalesce(cc.judgement_matched_count, 0) = v.judgement_key_count)),
      false) complete,
    j.evaluation_total::integer evaluation_count
  from joined j
  left join versions v on v.version_id = j.strategy_version_id
  left join criterion_counts cc on cc.evaluation_id = j.evaluation_id
  left join run_lineage lineage on true
  where j.ordinal = 1;
$function$;

revoke all privileges on function private.sourcing_run_evaluation_completeness(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

comment on function private.sourcing_run_evaluation_completeness(uuid, uuid) is
  'PRO-432. Whether each eligible or awaiting_judgement result of one run (or the one named result) carries exactly its complete, run-pinned evaluation, in one set-based pass: result_id, eligibility, complete and the number of evaluations the result has. Complete is false unless every condition holds (one evaluation pinned to the result''s role, person, snapshot and version; a deterministic or not_ranked legacy match, a checklist evaluation judged in the same lineage or in the not-fully-scored form, or a judged evaluation with a criterion row per judgement criterion), so an incomplete row never reads complete; awaiting_judgement rows read false. A manifest jobId that is not a lowercase canonical uuid makes the row incomplete. Internal: no runtime role executes it.';

create or replace function private.sourcing_run_result_evaluation_complete(p_result_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select completeness.complete
    from app.sourcing_run_results rr
    cross join lateral private.sourcing_run_evaluation_completeness(
      rr.sourcing_run_id, rr.id) completeness
    where rr.id = p_result_id
  ), false);
$function$;

comment on function private.sourcing_run_result_evaluation_complete(uuid) is
  'F7/F13/S1 (PRO-257/263/300), PRO-432. Whether an eligible result carries exactly its complete, run-pinned evaluation: false for every other result. Delegates to private.sourcing_run_evaluation_completeness, which holds the conditions.';

create or replace function private.sourcing_run_evaluation_coverage(p_run_id uuid)
returns table (eligible_count integer, scored_count integer, missing_count integer, inconsistent_evidence boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter (where completeness.complete)::integer,
    pg_catalog.count(*) filter (where not completeness.complete)::integer,
    coalesce(pg_catalog.bool_or(completeness.evaluation_count > 1
      or (completeness.evaluation_count = 1 and not completeness.complete)), false)
  from private.sourcing_run_evaluation_completeness(p_run_id, null) completeness;
$function$;

comment on function private.sourcing_run_evaluation_coverage(uuid) is
  'F13 (PRO-263), PRO-432. Run-wide evaluation coverage from private.sourcing_run_evaluation_completeness: an awaiting_judgement row counts as eligible and missing, so a checklist run stuck in evaluating is visible to the repair door, and a result with two evaluations, or one that is not complete, marks the evidence inconsistent.';


create or replace function private.load_sourcing_run_results_filtered_page(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_page integer, p_page_size integer, p_company text, p_tier text, p_score text, p_band text, p_strategy_id uuid, p_review text)
 returns table(outcome text, run_json jsonb, rows_json jsonb, pagination_json jsonb, company_options_json jsonb)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  coverage_eligible_count integer;
  coverage_scored_count integer;
  coverage_missing_count integer;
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

  -- Completeness is read once for the run. The run-wide figures and every
  -- row's fully-scored flag come from that one set; the company, identifier,
  -- evaluation and "also in" detail is opened for the rows shown only.
  with completeness as materialized (
    select c.result_id, c.complete
    from private.sourcing_run_evaluation_completeness(run_record.id, null) c
  ), coverage as (
    select pg_catalog.count(*)::integer eligible_total,
      pg_catalog.count(*) filter (where complete)::integer scored_total,
      pg_catalog.count(*) filter (where not complete)::integer missing_total
    from completeness
  ), base as materialized (
    select rr.id result_id, rr.match_rank, rr.eligibility, rr.band,
      rr.review_disposition, company.name company_name,
      case when company.name is null then 'unknown'
        else 'name:' || pg_catalog.lower(company.name) end company_token,
      coalesce(rr.eligibility='eligible' and completeness.complete,false) fully_scored,
      evaluation.score evaluated_score, evaluation.tier evaluated_tier
    from app.sourcing_run_results rr
    join app.person_profile_snapshots snapshot
      on snapshot.id=rr.profile_snapshot_id and snapshot.person_id=rr.person_id
    -- The snapshot column holds the same provider field as the profile JSON;
    -- the JSON is read only for a snapshot that has no column value.
    cross join lateral (
      select nullif(pg_catalog.btrim(coalesce(snapshot.current_company_name,
        snapshot.profile_json->>'currentCompanyName')),'') name
    ) company
    left join completeness on completeness.result_id=rr.id
    left join lateral (
      select ce.score,ce.tier from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=rr.id
        and ce.strategy_version_id=rr.strategy_version_id
        and (p_tier in ('1','2','3') or p_score<>'all')
        and rr.eligibility='eligible' and completeness.complete
      order by ce.id limit 1
    ) evaluation on true
    where rr.sourcing_run_id=run_record.id
      and rr.eligibility<>'filtered'
  ), company_groups as (
    select company_token value,
      case when company_token='unknown' then 'Company not recorded'
        else pg_catalog.min(company_name collate "C") end label
    from base group by company_token
    order by company_token='unknown' desc, company_token limit 1000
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
  ), page_rows as (
    select rr.id result_id, rr.match_rank, rr.provider_rank, rr.eligibility,
      rr.candidacy_id, rr.match_score, rr.signal_scores_json, rr.band,
      rr.role_id, rr.person_id, rr.exclusion_reason,
      person.full_name, person.current_title, person.current_headline,
      identifier.normalized_value linkedin_url, s.company_name,
      s.fully_scored,
      evaluation.evaluation_kind, evaluation.score evaluated_score,
      evaluation.tier evaluated_tier, evaluation.ranking_reason,
      evaluation.checklist_evidence_json,
      case when rr.eligibility='awaiting_judgement' then 'pending' else null end scoring_state,
      coalesce(s.fully_scored
        and evaluation.checklist_evidence_json -> 'judgement' ->> 'state' = 'unavailable',
        false) not_fully_scored
    from selected s
    join app.sourcing_run_results rr on rr.id=s.result_id
    join app.people person on person.id=rr.person_id
    left join lateral (
      select pi.normalized_value from app.person_identifiers pi
      where pi.person_id=rr.person_id and pi.kind='linkedin_url'
        and pi.provider_connection_id is null
      order by pi.id limit 1
    ) identifier on true
    left join lateral (
      select ce.evaluation_kind,ce.score,ce.tier,ce.ranking_reason,ce.checklist_evidence_json
      from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=rr.id
        and ce.strategy_version_id=rr.strategy_version_id
        and s.fully_scored
      order by ce.id limit 1
    ) evaluation on true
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
      order by s.match_rank,s.result_id),'[]'::jsonb) value from page_rows s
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
    options.value,coverage.eligible_total,coverage.scored_total,coverage.missing_total
  into selected_rows,selected_pagination,selected_options,
    coverage_eligible_count,coverage_scored_count,coverage_missing_count
  from row_payload cross join page_meta m cross join options cross join coverage;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object('id',run_record.id,'runNumber',run_record.run_number,
      'status',run_record.status,'batchSize',run_record.requested_batch_size,
      'returnedCount',run_record.returned_count,'netNewCount',run_record.net_new_count,
      'failureCode',run_record.failure_code,'createdAt',run_record.created_at,
      'completedAt',run_record.completed_at,'eligibleCount',coverage_eligible_count,
      'scoredCount',coverage_scored_count,'missingCount',coverage_missing_count,
      'evaluationJobId',latest_job_id,'judgementCriteriaCount',judgement_count,
      'pendingJudgementCount',pending_judgement_count,
      'kind',case when band_record.is_checklist then 'checklist' else 'legacy' end,
      'matchCount',band_record.match_count,'nearMissCount',band_record.near_miss_count,
      'hiddenCount',band_record.hidden_count),
    selected_rows,selected_pagination,selected_options;
end
$function$;

create or replace function private.load_sourcing_run_review_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[],
  p_include_profiles boolean,
  p_include_criteria boolean
)
returns table (outcome text, run_json jsonb, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  coverage_missing_count integer;
  coverage_inconsistent boolean;
  complete_result_ids uuid[];
  count_record record;
  superseded boolean;
  run_finished boolean;
  role_active boolean;
  brain_approved boolean;
  reasons_json jsonb;
begin
  if p_result_ids is null or p_include_profiles is null or p_include_criteria is null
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
  -- One completeness pass answers the run figure and every row's flag below.
  select pg_catalog.count(*) filter (where not completeness.complete),
    coalesce(pg_catalog.bool_or(completeness.evaluation_count > 1
      or (completeness.evaluation_count = 1 and not completeness.complete)), false),
    coalesce(pg_catalog.array_agg(completeness.result_id)
      filter (where completeness.complete), '{}'::pg_catalog.uuid[])
  into coverage_missing_count, coverage_inconsistent, complete_result_ids
  from private.sourcing_run_evaluation_completeness(run_record.id, null) completeness;
  run_finished := run_record.status = 'completed'::app.run_status
    and coverage_missing_count = 0
    and not coverage_inconsistent;
  role_active := role_record.status = 'active'::app.role_status;
  brain_approved := brain_record.id is not null
    and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;

  -- "Actionable" is the queue read's own definition, so the counts agree with
  -- the figures Members saw on the review route.
  with classified as (
    select rr.id, rr.candidacy_id, rr.review_disposition,
      case when rr.eligibility = 'eligible'
          and rr.review_disposition in ('pending', 'skipped')
          and ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
        then private.find_person_suppression(role_record.company_id, rr.person_id) is null
        else false end as actionable,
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
    || case when p_include_criteria then pg_catalog.jsonb_build_object('criteria', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'criterionEvaluationId', cr.id,
            'strategyCriterionId', sc.id,
            'requirementId', jc.requirement_id,
            'role', jc.role,
            'judgeOutcome', cr.outcome,
            'correction', case when corr.id is null then null
              else pg_catalog.jsonb_build_object(
                'humanVerdict', corr.human_verdict,
                'note', corr.note,
                'actorMemberId', corr.actor_member_id,
                'occurredAt', corr.occurred_at) end)
          order by sc.ordinal, sc.id)
        from app.candidate_evaluations ce
        join app.criterion_evaluations cr on cr.candidate_evaluation_id = ce.id
        join app.strategy_criteria sc on sc.id = cr.strategy_criterion_id
          and sc.strategy_version_id = cr.strategy_version_id
        join private.sourcing_version_judgement_criteria(rr.strategy_version_id) jc
          on jc.criterion_key = sc.criterion_key
        left join app.criterion_verdict_corrections corr
          on corr.review_action_id = terminal.id and corr.strategy_criterion_id = sc.id
        where ce.sourcing_run_result_id = rr.id
          and ce.strategy_version_id = rr.strategy_version_id), '[]'::pg_catalog.jsonb))
      else '{}'::pg_catalog.jsonb end
  from app.sourcing_run_results rr
  join app.person_profile_snapshots ps
    on ps.id = rr.profile_snapshot_id and ps.person_id = rr.person_id
  left join app.candidacies ca on ca.id = rr.candidacy_id
    and ca.role_id = rr.role_id and ca.person_id = rr.person_id
  -- A decision lives on the result it was made on. A row a continuation or a
  -- rescore carried forward is a different result of the same Candidacy, so it
  -- reads the Candidacy's decision once its own disposition says one was made.
  left join lateral (
    select decided.* from (
      (select ra.* from app.review_actions ra
        where ra.sourcing_run_result_id = rr.id
          and ra.action in ('approve', 'reject')
        order by ra.occurred_at desc, ra.id
        limit 1)
      union all
      (select ra.* from app.review_actions ra
        where rr.candidacy_id is not null
          and ra.candidacy_id = rr.candidacy_id
          and rr.review_disposition in ('approved', 'rejected')
          and ra.action in ('approve', 'reject')
        order by ra.occurred_at desc, ra.id
        limit 1)
    ) decided
    order by (decided.sourcing_run_result_id = rr.id) desc,
      decided.occurred_at desc, decided.id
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
        and not (rr.id = any (complete_result_ids))) then 'candidate_changed'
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


create or replace function private.approve_reviewed_candidate_guarded(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb, p_reason_codes text[], p_reason_catalog_version integer,
  p_reason_text text,
  p_criterion_corrections jsonb)
returns table (outcome text, receipt_json jsonb)
language plpgsql
security definer
set search_path = ''
as $function$
declare company_record app.companies%rowtype; role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype; idem app.idempotency_records%rowtype;
  hash_value text; coverage_missing_count bigint;
  coverage_inconsistent boolean; result_complete boolean;
begin
  if p_idempotency_key is null or p_correlation_id is null
    or p_expected_lock_version is null or p_expected_lock_version<0
    or p_expected_review_disposition is null
    or p_expected_review_disposition not in ('pending','skipped')
    or (p_context is not null and not private.review_decision_context_valid(p_context))
    or (p_criterion_corrections is not null and not private.criterion_corrections_v1_valid(p_criterion_corrections)) then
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
    hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
      'roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,
      'candidacyId',p_candidacy_id,'profileSnapshotId',p_profile_snapshot_id,
      'strategyVersionId',p_strategy_version_id,
      'expectedLockVersion',p_expected_lock_version::text,
      'expectedReviewDisposition',p_expected_review_disposition)
      || private.review_decision_context_request_part(p_context)
      || private.review_approval_reason_request_part(p_reason_codes,p_reason_catalog_version,p_reason_text)
      || private.review_criterion_corrections_request_part(p_criterion_corrections))::text,'sha256'),'hex');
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
  if exists (
    select 1 from app.sourcing_runs as child_run
    where child_run.parent_run_id=p_run_id and child_run.status='completed'::app.run_status
  ) then
    return query select 'run_superseded'::text,null::jsonb; return;
  end if;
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
    select pg_catalog.count(*) filter (where not completeness.complete),
      coalesce(pg_catalog.bool_or(completeness.evaluation_count>1
        or (completeness.evaluation_count=1 and not completeness.complete)),false),
      pg_catalog.bool_or(completeness.result_id=p_result_id and completeness.complete)
    into coverage_missing_count,coverage_inconsistent,result_complete
    from private.sourcing_run_evaluation_completeness(p_run_id,null) completeness;
    if coverage_missing_count>0 or coverage_inconsistent
      or not coalesce(result_complete,false) then
      return query select 'run_not_finished'::text,null::jsonb; return;
    end if;
  end if;
  return query select * from private.approve_reviewed_candidate_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_run_id,p_result_id,
    p_candidacy_id,p_profile_snapshot_id,p_strategy_version_id,
    p_expected_lock_version,p_expected_review_disposition,
    p_idempotency_key,p_correlation_id,p_context,
    p_reason_codes,p_reason_catalog_version,p_reason_text,
    p_criterion_corrections);
end
$function$;


revoke all privileges on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)
to provena_web;

comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text) is
  'PRO-326. Reads one thread''s run: its newest completed, evaluating or scoring-incomplete run by default, or the named run when it belongs to the thread (run_not_found otherwise). A null thread is thread_required; an id that is not this Role''s is thread_not_found. PRO-327: each duplicate row (existing_candidacy) carries alsoIn, the thread and run that opened the Role''s Candidacy for that person and its shared decision, read for the selected page only. PRO-329: p_review narrows by review disposition before pagination; undecided is pending or skipped (D4). PRO-432: completeness is read once per call from private.sourcing_run_evaluation_completeness, which feeds both the run coverage figures and every row''s fullyScored; the company token comes from the snapshot column (the profile JSON only when the column is null), the evaluation is joined run-wide only when a tier or score filter needs it, and the person, identifier, evidence and also-in detail is read for the page rows only. company_options_json lists at most 1000 companies, ordered by value.';

revoke all privileges on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)
to provena_web;

comment on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean) is
  'PRO-347. private.load_sourcing_run_review_facets plus, when p_include_criteria is true, one criteria key per row: the judged criteria of the row''s stored evaluation in strategy order, each with the Member''s correction stored with the row''s decision, if any. Active-Member-pair checked; web only; reads nothing a Member cannot already open on the review route. PRO-432: the run''s completeness is read once from private.sourcing_run_evaluation_completeness and feeds the finished flag and every row''s candidate_changed test; the suppression lookup runs only for an eligible, pending or skipped, surfaced row; a row''s terminal decision is found through its own result id and, for a carried row that is decided, through its Candidacy.';

revoke all privileges on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

comment on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb) is
  'PRO-355. Replay, supersession and evidence guard in front of private.approve_reviewed_candidate_unchecked. Reached only through the 17-argument door and, through it, the 16-argument wrapper. PRO-432: the run_not_finished test reads private.sourcing_run_evaluation_completeness once for the run and refuses when any row is missing, the evidence is inconsistent or the approved result itself is not complete.';

do $check$
declare
  results_page constant text := 'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)';
  facets constant text := 'private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)';
  guard constant text := 'private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)';
  helper constant text := 'private.sourcing_run_evaluation_completeness(uuid,uuid)';
  per_row_call constant text := '%private.sourcing_run_result_evaluation_complete(rr.id)%';
begin
  if pg_catalog.to_regprocedure(helper) is null
    or pg_catalog.to_regprocedure(results_page) is null
    or pg_catalog.to_regprocedure(facets) is null
    or pg_catalog.to_regprocedure(guard) is null
    or pg_catalog.to_regprocedure('private.sourcing_run_result_evaluation_complete(uuid)') is null
    or pg_catalog.to_regprocedure('private.sourcing_run_evaluation_coverage(uuid)') is null
  then
    raise exception 'PRO-432: a function this migration defines is missing';
  end if;
  if pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(results_page)) like per_row_call
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(results_page))
      like '%btrim(snapshot.profile_json%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(results_page))
      not like '%sourcing_run_evaluation_completeness%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(facets)) like per_row_call
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(facets))
      not like '%sourcing_run_evaluation_completeness%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(guard))
      not like '%sourcing_run_evaluation_completeness%'
  then
    raise exception 'PRO-432: a Sourcing results reader still evaluates completeness per row';
  end if;
  if pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(helper)) like '%job.id::text%'
    or pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure('private.sourcing_run_evaluation_coverage(uuid)'))
      not like '%sourcing_run_evaluation_completeness%'
  then
    raise exception 'PRO-432: the completeness helper or the coverage reader has the wrong shape';
  end if;
  if not pg_catalog.has_function_privilege('provena_web', results_page, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', results_page, 'execute')
    or not pg_catalog.has_function_privilege('provena_web', facets, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', facets, 'execute')
  then
    raise exception 'PRO-432: the results page and facets must execute for web only';
  end if;
  if pg_catalog.has_function_privilege('provena_web', helper, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', helper, 'execute')
    or pg_catalog.has_function_privilege('provena_backup', helper, 'execute')
    or pg_catalog.has_function_privilege('provena_web', guard, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', guard, 'execute')
  then
    raise exception 'PRO-432: the completeness helper and the approval guard must not be runtime-callable';
  end if;
end
$check$;

-- Same signatures and shapes for every reader, so no runtime build changes
-- behaviour and the floor stays where the previous head row put it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261014064853', '20261013221715', null);

reset search_path;
reset role;

commit;
