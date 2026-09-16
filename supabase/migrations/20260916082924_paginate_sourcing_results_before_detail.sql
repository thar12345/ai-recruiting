-- The unchanged full reader chooses its fifty identities before composing
-- profile, evaluation and enrichment JSON. Whole-Run summaries remain scalar.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260916082924','20260908022000',null);

CREATE OR REPLACE FUNCTION private.load_sourcing_run_results_page(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_sourcing_run_id uuid, p_page integer, p_sort text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  run_record app.sourcing_runs%rowtype;
  rows_json jsonb;
  summary_json jsonb;
  total_rows integer:=0;
  pool_size bigint;
  route_pools jsonb:='[]'::jsonb;
  enrichment_context jsonb;
begin
  if p_page is null or p_page<1 or p_page>1000000
    or p_sort is null or p_sort not in ('fit','receptivity','quadrant') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found');
  end if;
  if not exists(
    select 1 from app.members member_row
    where member_row.id=p_actor_member_id
      and member_row.auth_user_id=p_actor_auth_user_id
      and member_row.status='active'
  ) then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','forbidden'); end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  if role_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=role_record.company_id;
  if company_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  if p_sourcing_run_id is null then
    select run_row.* into run_record from app.sourcing_runs run_row
    where run_row.role_id=role_record.id
    order by run_row.run_number desc limit 1;
    if run_record.id is null then return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','no_runs'); end if;
  else
    select run_row.* into run_record from app.sourcing_runs run_row
    where run_row.id=p_sourcing_run_id and run_row.role_id=role_record.id;
    if run_record.id is null then return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'); end if;
  end if;
  -- One pool per route from that route's selected receipt in the current
  -- generation; a Run that predates routes is its single route 0.
  if run_record.source='crust_search' then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'ordinal',route_row.ordinal,'kind',route_row.kind,
        'intent',route_row.intent,
        'totalCount',case when route_allocation.effective_limit=0
          then coalesce(route_allocation.person_pool_total,0)
          else route_receipt.provider_total_count end,
        'estimatedTotalCount',route_row.probe_total_count,
        'release',case when route_allocation.effective_limit=0
          then pg_catalog.jsonb_build_object(
            'reason',route_allocation.reason,
            'personPoolTotal',route_allocation.person_pool_total,
            'cohortPoolTotal',route_allocation.cohort_pool_total,
            'zeroCountCause',route_allocation.empty_pool_cause) end
      ) order by route_row.ordinal),'[]'::jsonb)
    into route_pools
    from (
      select plan_row.route_ordinal::integer ordinal,plan_row.kind,
        plan_row.intent,plan_row.probe_total_count
      from app.sourcing_run_routes plan_row
      where plan_row.sourcing_run_id=run_record.id
      union all
      select 0,'filtered',null::text,null::bigint
      where not exists(select 1 from app.sourcing_run_routes plan_row
        where plan_row.sourcing_run_id=run_record.id)
    ) route_row
    left join lateral (
      select receipt.provider_total_count
      from app.sourcing_run_jobs detail_row
      join app.sourcing_search_receipts receipt
        on receipt.sourcing_run_id=detail_row.sourcing_run_id
        and receipt.generation=detail_row.work_generation
        and receipt.selected_for_ingestion
        and receipt.route_ordinal=route_row.ordinal
      where detail_row.sourcing_run_id=run_record.id
      order by receipt.observed_at desc,receipt.id
      limit 1
    ) route_receipt on true
    left join lateral (
      select allocation_row.effective_limit,allocation_row.reason,
        allocation_row.person_pool_total,allocation_row.cohort_pool_total,
        allocation_row.empty_pool_cause
      from app.sourcing_run_jobs detail_row
      join app.sourcing_run_route_allocations allocation_row
        on allocation_row.sourcing_run_id=detail_row.sourcing_run_id
        and allocation_row.generation=detail_row.work_generation
        and allocation_row.route_ordinal=route_row.ordinal
      where detail_row.sourcing_run_id=run_record.id
    ) route_allocation on true;
    -- A plain sum, only when every route reported its total: a profile can
    -- match more than one route, so it is never a distinct-profile count.
    if pg_catalog.jsonb_array_length(route_pools)>0 and not exists(
        select 1 from pg_catalog.jsonb_array_elements(route_pools) pool(value)
        where pool.value->'totalCount'='null'::jsonb) then
      select pg_catalog.sum((pool.value->>'totalCount')::bigint)::bigint
      into pool_size
      from pg_catalog.jsonb_array_elements(route_pools) pool(value);
    end if;
  end if;
  enrichment_context:=private.sourcing_enrichment_request_context(run_record.id);
  -- Only scalar ordering and summary operands cross the pagination boundary.
  with candidate_rows as materialized (
    select result_row.id,0 is_conflict,
      case
        when evaluation_row.tier=1 then 0
        when evaluation_row.tier=2 then 1
        when evaluation_row.manual_review_required
          or evaluation_row.has_limited_evidence then 2
        when evaluation_row.tier=3 then 3
        when result_row.eligibility='eligible' then 4
        else 5
      end sort_group,
      evaluation_row.score sort_score,result_row.provider_rank sort_rank,
      signal.receptivity_score::integer receptivity,
      quadrant.value quadrant,
      case quadrant.value
        when 'strong_fit_likely_to_move' then 0
        when 'strong_fit_less_likely' then 1
        when 'weaker_fit_likely_to_move' then 2
        when 'weaker_fit_less_likely' then 3
        else 4
      end quadrant_rank,
      evaluation_row.id evaluation_id,
      evaluation_row.evidence_coverage,
      coalesce(evaluation_row.needs_enriched_evidence,false) needs_enriched,
      evaluation_row.evidence_stage evidence_stage,
      signal.id signal_id,
      signal.signal_coverage_bp,
      0 source_kind
    from app.sourcing_run_results result_row
    join app.person_profile_snapshots snapshot
      on snapshot.id=result_row.profile_snapshot_id
      and snapshot.person_id=result_row.person_id
    left join app.candidate_evaluations evaluation_row
      on evaluation_row.id=result_row.accepted_evaluation_id
    left join lateral (
      select signal_row.id,signal_row.receptivity_score,
        signal_row.signal_coverage_bp,policy_row.policy_json
      from app.candidate_signal_evaluations signal_row
      join app.candidate_signal_policies policy_row
        on policy_row.id=signal_row.signal_policy_id
      where signal_row.sourcing_run_result_id=result_row.id
        and result_row.eligibility='eligible'
      order by policy_row.version_number desc
      limit 1
    ) signal on true
    cross join lateral (
      select case
        when evaluation_row.id is null or signal.id is null then 'unscored'
        when exists(
          select 1 from pg_catalog.jsonb_array_elements_text(
            signal.policy_json#>'{quadrant,strongFitTiers}'
          ) tier(value)
          where tier.value::integer=evaluation_row.tier
        ) then case
          when signal.receptivity_score>=(
            signal.policy_json#>>'{quadrant,likelyToMoveMinimumScore}')::integer
          then 'strong_fit_likely_to_move' else 'strong_fit_less_likely' end
        when signal.receptivity_score>=(
          signal.policy_json#>>'{quadrant,likelyToMoveMinimumScore}')::integer
        then 'weaker_fit_likely_to_move'
        else 'weaker_fit_less_likely'
      end value
    ) quadrant
    where result_row.sourcing_run_id=run_record.id
  ), identity_conflicts as (
    select conflict.id,1 is_conflict,6 sort_group,null::numeric sort_score,
      conflict.provider_ordinal+1 sort_rank,null::integer receptivity,
      'unscored'::text quadrant,5 quadrant_rank,null::uuid evaluation_id,
      null::numeric evidence_coverage,false needs_enriched,null::smallint evidence_stage,null::uuid signal_id,
      null::integer signal_coverage_bp,
      conflict.source_kind
    from (
      select receipt_row.id,receipt_row.provider_ordinal,1 source_kind
      from app.sourcing_run_jobs detail_row
      join app.sourcing_search_receipts receipt
        on receipt.sourcing_run_id=detail_row.sourcing_run_id
        and receipt.generation=detail_row.work_generation
        and receipt.selected_for_ingestion
      join app.sourcing_search_receipt_rows receipt_row
        on receipt_row.receipt_id=receipt.id
      where detail_row.sourcing_run_id=run_record.id
        and receipt_row.state='quarantined'
        and receipt_row.quarantine_reason='identity_conflict'
      union all
      select quarantine_row.id,quarantine_row.provider_ordinal,2 source_kind
      from app.sourcing_run_jobs detail_row
      join app.sourcing_search_receipts receipt
        on receipt.sourcing_run_id=detail_row.sourcing_run_id
        and receipt.generation=detail_row.work_generation
        and receipt.selected_for_ingestion
      join app.sourcing_search_quarantines quarantine_row
        on quarantine_row.receipt_id=receipt.id
      where detail_row.sourcing_run_id=run_record.id
        and quarantine_row.reason='identity_conflict'
    ) conflict
  ), all_rows as materialized (
    select * from candidate_rows
    union all
    select * from identity_conflicts
  ), ordered_rows as (
    select all_rows.*,pg_catalog.row_number() over(order by
      all_rows.is_conflict,
      case when p_sort='quadrant' then all_rows.quadrant_rank else 0 end,
      case when p_sort='receptivity'
        then (all_rows.receptivity is null)::integer else 0 end,
      case when p_sort='receptivity' then all_rows.receptivity end
        desc nulls last,
      case when p_sort='quadrant' then all_rows.sort_score end
        desc nulls last,
      case when p_sort='quadrant' then all_rows.receptivity end
        desc nulls last,
      all_rows.sort_group,all_rows.sort_score desc nulls last,
      all_rows.sort_rank nulls last,all_rows.id
    ) position
    from all_rows
  ), selected_page as materialized (
    select id,source_kind,sort_rank,quadrant,signal_id,position
    from ordered_rows
    where position>(p_page-1)*50 and position<=p_page*50
  ), page_details as (
    select page_identity.position,
      pg_catalog.jsonb_build_object(
        'kind','candidate',
        'id',result_row.id,
        'personId',result_row.person_id,
        'profileSnapshotId',result_row.profile_snapshot_id,
        'candidacyId',result_row.candidacy_id,
        'providerRank',result_row.provider_rank,
        'retrievalFit',(
          select reference_row.retrieval_fit
          from app.sourcing_search_profile_references reference_row
          where reference_row.sourcing_run_id=result_row.sourcing_run_id
            and reference_row.person_id=result_row.person_id
        ),
        'display',pg_catalog.jsonb_build_object(
          'fullName',snapshot.full_name,
          'headline',snapshot.current_headline,
          'currentCompanyName',snapshot.current_company_name,
          'currentTitle',snapshot.current_title,
          'location',coalesce(
            snapshot.profile_json#>>'{location,raw,value}',
            snapshot.country_code
          )
        ),
        'profileSnapshot',snapshot.profile_json,
        'eligibility',result_row.eligibility,
        'exclusionReason',result_row.exclusion_reason,
        'reviewDisposition',result_row.review_disposition,
        'currentReviewability',case
          when suppression.id is not null then 'suppressed'
          when result_row.eligibility='eligible' then 'reviewable'
          else 'not_reviewable' end,
        'currentSuppression',case when suppression.id is null then null
          else pg_catalog.jsonb_build_object('suppressionId',suppression.id) end,
        'recentContact',case when safety.recent_contact_message_id is null
          then null else pg_catalog.jsonb_build_object(
            'contactSafetyCheckId',safety.id,
            'messageId',message_row.id,
            'otherRoleId',message_row.role_id,
            'channel',message_row.channel,
            'sentAt',message_row.sent_at,
            'checkedAt',safety.checked_at,
            'windowDays',safety.contact_window_days,
            'expectedStateToken',private.sourcing_surface_state_token(
              result_row.id,safety.id
            )
          ) end,
        'evaluation',private.sourcing_run_result_evaluation_json(result_row.id),
        'quadrant',page_identity.quadrant,
        'enrichment',private.sourcing_run_result_enrichment_json(
          enrichment_context,result_row.id),
        'signals',case when signal.id is null then null
          else pg_catalog.jsonb_build_object(
            'policyId',signal.signal_policy_id,
            'receptivityScore',signal.receptivity_score,
            'signalCoverageBp',signal.signal_coverage_bp,
            'flags',signal.signals_json->'flags',
            'measures',signal.signals_json->'measures',
            'inputs',signal.inputs_json
          ) end
      ) row_json
    from selected_page page_identity
    join app.sourcing_run_results result_row
      on page_identity.source_kind=0 and result_row.id=page_identity.id
    join app.person_profile_snapshots snapshot
      on snapshot.id=result_row.profile_snapshot_id
      and snapshot.person_id=result_row.person_id
    left join app.contact_safety_checks safety
      on safety.id=result_row.contact_safety_check_id
      and safety.sourcing_run_result_id=result_row.id
    left join app.messages message_row
      on message_row.id=safety.recent_contact_message_id
    left join lateral (
      select suppression_row.id
      from app.company_suppressions suppression_row
      where suppression_row.id=private.find_person_suppression(
        company_record.id,result_row.person_id
      )
    ) suppression on true
    left join app.candidate_signal_evaluations signal
      on signal.id=page_identity.signal_id
    union all
    select page_identity.position,pg_catalog.jsonb_build_object(
      'kind','identity_conflict',
      'id',page_identity.id,
      'providerOrdinal',page_identity.sort_rank-1,
      'displayName',case
        when private.sourcing_search_profile_record_valid(receipt_row.profile_json)
          and pg_catalog.jsonb_typeof(
            receipt_row.profile_json#>'{snapshot,fullName,value}')='string'
        then receipt_row.profile_json#>>'{snapshot,fullName,value}'
        else null end
    ) row_json
    from selected_page page_identity
    left join app.sourcing_search_receipt_rows receipt_row
      on page_identity.source_kind=1 and receipt_row.id=page_identity.id
    where page_identity.source_kind<>0
  )
  select
    (select pg_catalog.count(*)::integer from all_rows),
    coalesce((
      select pg_catalog.jsonb_agg(page_rows.row_json order by page_rows.position)
      from page_details page_rows
    ),'[]'::jsonb),
    (
      select pg_catalog.jsonb_build_object(
        'aggregatePoolSize',pool_size,'routePools',route_pools,
        'candidateCount',pg_catalog.count(*)::integer,
        'evaluatedCount',pg_catalog.count(summary_row.evaluation_id)::integer,
        'stage1MedianEvidenceCoverage',
          private.sourcing_run_stage_median_evidence_coverage(run_record.id,1),
        'stage2MedianEvidenceCoverage',
          private.sourcing_run_stage_median_evidence_coverage(run_record.id,2),
        'needsEnrichedEvidenceCount',pg_catalog.count(*) filter (
          where summary_row.needs_enriched)::integer,
        'stage2ScoredCount',pg_catalog.count(*) filter (
          where summary_row.evidence_stage=2)::integer,
        'enrichedProfileCount',(select pg_catalog.count(*)::integer
          from app.sourcing_enrichment_work_items enriched_row
          where enriched_row.sourcing_run_id=run_record.id
            and enriched_row.phase='profile'
            and enriched_row.state='loaded'),
        'signalsComputedCount',pg_catalog.count(summary_row.signal_id)::integer,
        'medianSignalCoverageBp',pg_catalog.percentile_disc(0.5) within group (
          order by summary_row.signal_coverage_bp),
        'quadrantCounts',pg_catalog.jsonb_build_object(
          'strong_fit_likely_to_move',pg_catalog.count(*) filter (
            where summary_row.quadrant='strong_fit_likely_to_move')::integer,
          'strong_fit_less_likely',pg_catalog.count(*) filter (
            where summary_row.quadrant='strong_fit_less_likely')::integer,
          'weaker_fit_likely_to_move',pg_catalog.count(*) filter (
            where summary_row.quadrant='weaker_fit_likely_to_move')::integer,
          'weaker_fit_less_likely',pg_catalog.count(*) filter (
            where summary_row.quadrant='weaker_fit_less_likely')::integer,
          'unscored',pg_catalog.count(*) filter (
            where summary_row.quadrant='unscored')::integer
        )
      )
      from candidate_rows summary_row
    )
  into total_rows,rows_json,summary_json;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','page',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'sort',p_sort,
      'summary',summary_json,
      'company',pg_catalog.jsonb_build_object(
        'id',company_record.id,'name',company_record.name
      ),
      'role',pg_catalog.jsonb_build_object(
        'id',role_record.id,'title',role_record.title
      ),
      'run',pg_catalog.jsonb_build_object(
        'id',run_record.id,
        'runNumber',run_record.run_number,
        'source',run_record.source,
        'status',run_record.status,
        'requestedBatchSize',run_record.requested_batch_size,
        'strategyVersionId',run_record.strategy_version_id,
        'roleBrainVersionId',run_record.role_brain_version_id,
        'companyBrainVersionId',run_record.company_brain_version_id,
        'completionRevision',run_record.completion_revision,
        'failureCode',run_record.failure_code,
        'createdAt',run_record.created_at,
        'startedAt',run_record.started_at,
        'completedAt',run_record.completed_at,
        'isLatest',not exists(
          select 1 from app.sourcing_runs newer
          where newer.role_id=run_record.role_id
            and newer.run_number>run_record.run_number
        ),
        'provenance',pg_catalog.jsonb_build_object(
          'strategyCurrent',exists(
            select 1 from app.strategy_versions version_row
            join app.strategies strategy_row
              on strategy_row.id=version_row.strategy_id
            where version_row.id=run_record.strategy_version_id
              and strategy_row.current_version_id=version_row.id
          ),
          'roleBrainCurrent',exists(
            select 1 from app.role_brain_versions version_row
            join app.role_brains brain_row
              on brain_row.id=version_row.role_brain_id
            where version_row.id=run_record.role_brain_version_id
              and brain_row.current_version_id=version_row.id
          ),
          'companyBrainCurrent',case
            when run_record.company_brain_version_id is null then false
            else exists(
              select 1 from app.company_brain_versions version_row
              join app.company_brains brain_row
                on brain_row.id=version_row.company_brain_id
              where version_row.id=run_record.company_brain_version_id
                and brain_row.current_version_id=version_row.id
            ) end
        )
      ),
      'page',pg_catalog.jsonb_build_object(
        'number',p_page,'size',50,'totalRows',total_rows,
        'totalPages',case when total_rows=0 then 0
          else (total_rows+49)/50 end
      ),
      'rows',rows_json
    )
  );
end
$function$;

comment on function private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text) is
  'Active-Member protected full 50-row results page; scalar whole-Run ordering and summaries precede selected-identity detail composition. Null Run means latest.';

revoke all privileges on function private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_worker,provena_backup;
grant execute on function private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)
to provena_web;

reset search_path;
reset role;
commit;
