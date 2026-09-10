-- A5-10: protected persisted Run history, paged results and read-only review
-- evidence. These reads contact no provider and expose no contact fields.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(
  revision, minimum_runtime_revision, release_sha
) values ('20260909130000', '20260908022000', null);

create function private.sourcing_run_result_evaluation_json(
  p_sourcing_run_result_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  evaluation_record app.candidate_evaluations%rowtype;
  work_record app.sourcing_evaluation_work_items%rowtype;
  criteria_json jsonb;
  reason_evidence_json jsonb;
begin
  select evaluation_row.* into evaluation_record
  from app.candidate_evaluations evaluation_row
  where evaluation_row.sourcing_run_result_id=p_sourcing_run_result_id;
  if evaluation_record.id is null then
    select work_row.* into work_record
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_result_id=p_sourcing_run_result_id;
    if work_record.id is null then
      return pg_catalog.jsonb_build_object('outcome','not_applicable');
    end if;
    return pg_catalog.jsonb_build_object(
      'outcome',case when work_record.status in ('failed','cancelled') then 'failed'
        else 'pending' end,
      'workItemId',work_record.id,
      'workGeneration',work_record.work_generation,
      'workStatus',work_record.status,
      'failureCode',work_record.failure_code
    );
  end if;
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'criterionId',criterion_row.criterion_key,
      'label',criterion_row.label,
      'description',criterion_row.description,
      'effect',projection.effect,
      'magnitude',projection.magnitude,
      'outcome',projection.outcome,
      'fulfillment',projection.fulfillment::text,
      'severity',projection.severity::text,
      'scoreContribution',projection.score_contribution::text,
      'explanation',projection.explanation,
      'evidence',coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'fieldId',evidence.value->>'fieldId',
            'value',case
              when evidence.value->'value' is null
                or pg_catalog.jsonb_typeof(evidence.value->'value')='null'
                then null
              when pg_catalog.jsonb_typeof(evidence.value->'value')='string'
                then evidence.value->>'value'
              else (evidence.value->'value')::text
            end
          ) order by evidence.ordinality
        )
        from pg_catalog.jsonb_array_elements(projection.evidence_json)
          with ordinality evidence(value,ordinality)
      ),'[]'::jsonb)
    ) order by criterion_row.ordinal
  ),'[]'::jsonb) into criteria_json
  from app.criterion_evaluations projection
  join app.strategy_criteria criterion_row
    on criterion_row.id=projection.strategy_criterion_id
    and criterion_row.strategy_version_id=projection.strategy_version_id
  where projection.candidate_evaluation_id=evaluation_record.id;
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'fieldId',evidence.value->>'fieldId',
      'value',case
        when evidence.value->'value' is null
          or pg_catalog.jsonb_typeof(evidence.value->'value')='null' then null
        when pg_catalog.jsonb_typeof(evidence.value->'value')='string'
          then evidence.value->>'value'
        else (evidence.value->'value')::text
      end
    ) order by evidence.ordinality
  ),'[]'::jsonb) into reason_evidence_json
  from pg_catalog.jsonb_array_elements(
    evaluation_record.ranking_reason_evidence_json
  ) with ordinality evidence(value,ordinality);
  return pg_catalog.jsonb_build_object(
    'outcome','available',
    'candidateEvaluationId',evaluation_record.id,
    'score',evaluation_record.score::text,
    'tier',evaluation_record.tier,
    'rankingReason',evaluation_record.ranking_reason,
    'rankingReasonEvidence',reason_evidence_json,
    'scoringPolicyVersion',evaluation_record.scoring_policy_version,
    'thresholdsVersion',evaluation_record.thresholds_version,
    'evidenceCoverage',evaluation_record.evidence_coverage::text,
    'hasLimitedEvidence',evaluation_record.has_limited_evidence,
    'allPositiveEvidenceUnknown',
      evaluation_record.all_positive_evidence_unknown,
    'manualReviewRequired',evaluation_record.manual_review_required,
    'criteria',criteria_json,
    'createdAt',evaluation_record.created_at
  );
end
$function$;

create function private.load_sourcing_run_history(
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
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  run_count integer:=0;
  runs_json jsonb;
  latest_run_id uuid;
begin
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
  select pg_catalog.count(*)::integer into run_count
  from app.sourcing_runs run_row where run_row.role_id=role_record.id;
  select run_row.id into latest_run_id
  from app.sourcing_runs run_row where run_row.role_id=role_record.id
  order by run_row.run_number desc limit 1;
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id',history.id,
      'runNumber',history.run_number,
      'source',history.source,
      'requestedBatchSize',history.requested_batch_size,
      'status',history.status,
      'returnedCount',history.returned_count,
      'qualifiedCount',history.qualified_count,
      'completionRevision',history.completion_revision,
      'createdAt',history.created_at,
      'completedAt',history.completed_at,
      'tierCounts',pg_catalog.jsonb_build_object(
        'tier1',history.tier_1_count,
        'tier2',history.tier_2_count,
        'tier3',history.tier_3_count
      )
    ) order by history.run_number desc
  ),'[]'::jsonb) into runs_json
  from (
    select run_row.*,
      pg_catalog.count(evaluation_row.id) filter(
        where evaluation_row.tier=1
      )::integer tier_1_count,
      pg_catalog.count(evaluation_row.id) filter(
        where evaluation_row.tier=2
      )::integer tier_2_count,
      pg_catalog.count(evaluation_row.id) filter(
        where evaluation_row.tier=3
      )::integer tier_3_count
    from (
      select bounded.* from app.sourcing_runs bounded
      where bounded.role_id=role_record.id
      order by bounded.run_number desc limit 50
    ) run_row
    left join app.sourcing_run_results result_row
      on result_row.sourcing_run_id=run_row.id
    left join app.candidate_evaluations evaluation_row
      on evaluation_row.sourcing_run_result_id=result_row.id
    group by run_row.id,run_row.role_id,run_row.run_number,run_row.source,
      run_row.source_import_id,run_row.strategy_version_id,
      run_row.strategy_feedback_review_id,run_row.role_brain_version_id,
      run_row.company_brain_version_id,run_row.requested_batch_size,
      run_row.status,run_row.provider_query_json,run_row.provider_cursor_json,
      run_row.returned_count,run_row.net_new_count,run_row.qualified_count,
      run_row.requested_by_member_id,run_row.started_at,run_row.completed_at,
      run_row.created_at,run_row.failure_code,run_row.failure_detail,
      run_row.completion_revision
  ) history;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','history',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'roleId',role_record.id,
      'companyId',company_record.id,
      'latestRunId',latest_run_id,
      'runs',runs_json,
      'truncated',run_count>50
    )
  );
end
$function$;

create function private.load_sourcing_run_results_page(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid,
  p_page integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  run_record app.sourcing_runs%rowtype;
  rows_json jsonb;
  total_rows integer:=0;
begin
  if p_page is null or p_page<1 or p_page>1000000 then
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
  with candidate_rows as (
    select result_row.id,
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
      pg_catalog.jsonb_build_object(
        'kind','candidate',
        'id',result_row.id,
        'personId',result_row.person_id,
        'profileSnapshotId',result_row.profile_snapshot_id,
        'candidacyId',result_row.candidacy_id,
        'providerRank',result_row.provider_rank,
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
        'evaluation',private.sourcing_run_result_evaluation_json(result_row.id)
      ) row_json
    from app.sourcing_run_results result_row
    join app.person_profile_snapshots snapshot
      on snapshot.id=result_row.profile_snapshot_id
      and snapshot.person_id=result_row.person_id
    left join app.candidate_evaluations evaluation_row
      on evaluation_row.sourcing_run_result_id=result_row.id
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
    where result_row.sourcing_run_id=run_record.id
  ), identity_conflicts as (
    select conflict.id,6 sort_group,null::numeric sort_score,
      conflict.provider_ordinal+1 sort_rank,
      pg_catalog.jsonb_build_object(
        'kind','identity_conflict',
        'id',conflict.id,
        'providerOrdinal',conflict.provider_ordinal,
        'displayName',conflict.display_name
      ) row_json
    from (
      select receipt_row.id,receipt_row.provider_ordinal,
        case
          when private.sourcing_search_profile_record_valid(
              receipt_row.profile_json
            )
            and pg_catalog.jsonb_typeof(
              receipt_row.profile_json#>'{snapshot,fullName,value}'
            )='string'
          then receipt_row.profile_json#>>'{snapshot,fullName,value}'
          else null
        end display_name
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
      select quarantine_row.id,quarantine_row.provider_ordinal,null::text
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
  ), all_rows as (
    select * from candidate_rows
    union all
    select * from identity_conflicts
  )
  select
    (select pg_catalog.count(*)::integer from all_rows),
    coalesce((
      select pg_catalog.jsonb_agg(page_rows.row_json
        order by page_rows.sort_group,page_rows.sort_score desc nulls last,
          page_rows.sort_rank nulls last,page_rows.id)
      from (
        select ordered.* from all_rows ordered
        order by ordered.sort_group,ordered.sort_score desc nulls last,
          ordered.sort_rank nulls last,ordered.id
        offset (p_page-1)*50 limit 50
      ) page_rows
    ),'[]'::jsonb)
  into total_rows,rows_json;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','page',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,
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

comment on function private.load_sourcing_run_history(uuid,uuid,uuid) is
  'A5-10 active-Member protected, bounded Run history with durable tier counts.';
comment on function private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer) is
  'A5-10 active-Member protected 50-row result/evaluation page; null Run means latest.';

revoke all privileges on function
  private.sourcing_run_result_evaluation_json(uuid),
  private.load_sourcing_run_history(uuid,uuid,uuid),
  private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

grant execute on function
  private.load_sourcing_run_history(uuid,uuid,uuid),
  private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer)
to provena_web;

reset search_path;
reset role;
commit;
