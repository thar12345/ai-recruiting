-- A5-21: evidence stages for immutable Candidate evaluations. Stage 1 scores a
-- surfaced result on its Search or import snapshot; stage 2 rescores the same
-- result on an enriched profile snapshot. Both evaluations are retained, and
-- the result points at the one that is accepted. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260912130000','20260908022000',null);

-- The snapshot a stage-2 evaluation reads is not the result's Search snapshot,
-- so the composite keys that pinned the result snapshot are split: result
-- provenance stays exact and the snapshot keeps its own Person-scoped key.
alter table app.sourcing_run_results
  add constraint sourcing_run_results_id_role_person_strategy_key
    unique(id,role_id,person_id,strategy_version_id);

alter table app.sourcing_evaluation_work_items
  add column evidence_stage smallint not null default 1,
  add constraint sourcing_evaluation_work_items_evidence_stage_check
    check(evidence_stage in (1,2)),
  drop constraint sourcing_evaluation_work_items_result_key,
  add constraint sourcing_evaluation_work_items_result_stage_key
    unique(sourcing_run_result_id,evidence_stage),
  drop constraint sourcing_evaluation_work_items_result_fkey,
  add constraint sourcing_evaluation_work_items_result_fkey foreign key(
    sourcing_run_result_id,role_id,person_id,strategy_version_id
  ) references app.sourcing_run_results(id,role_id,person_id,strategy_version_id)
    on delete restrict;

alter table app.candidate_evaluations
  add column evidence_stage smallint not null default 1,
  add constraint candidate_evaluations_evidence_stage_check
    check(evidence_stage in (1,2)),
  drop constraint candidate_evaluations_run_result_id_fkey,
  add constraint candidate_evaluations_run_result_id_fkey foreign key(
    sourcing_run_result_id,role_id,person_id,strategy_version_id
  ) references app.sourcing_run_results(id,role_id,person_id,strategy_version_id)
    on delete restrict;
drop index app.candidate_evaluations_result_key;
create unique index candidate_evaluations_result_stage_key
  on app.candidate_evaluations(sourcing_run_result_id,evidence_stage);

-- Counts, ranking and the Candidacy projection read the accepted evaluation:
-- the stage-2 evaluation once it exists, otherwise the stage-1 evaluation.
alter table app.sourcing_run_results
  add column accepted_evaluation_id uuid,
  -- Trivially unique because id is the key; it lets the Prisma projection read
  -- the accepted pointer as the one-to-one relation it is.
  add constraint sourcing_run_results_accepted_evaluation_key
    unique(accepted_evaluation_id,id),
  add constraint sourcing_run_results_accepted_evaluation_fkey foreign key(
    accepted_evaluation_id,id
  ) references app.candidate_evaluations(id,sourcing_run_result_id)
    on delete restrict;
update app.sourcing_run_results result_row
set accepted_evaluation_id=evaluation_row.id
from app.candidate_evaluations evaluation_row
where evaluation_row.sourcing_run_result_id=result_row.id;

-- Stage 1 reads exactly the result's own non-enriched snapshot. Stage 2 reads a
-- profile-enrich snapshot of the same Person and exists only after stage 1
-- was accepted, so every enriched result also has one stage-1 success.
create function private.guard_sourcing_evaluation_stage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  result_record app.sourcing_run_results%rowtype;
  scope_value text;
begin
  if tg_op='UPDATE' then
    if new.evidence_stage is distinct from old.evidence_stage then
      raise exception using errcode='55000',
        message='Candidate-scoring evidence stage is immutable.';
    end if;
    return new;
  end if;
  select result_row.* into result_record
  from app.sourcing_run_results result_row
  where result_row.id=new.sourcing_run_result_id;
  select snapshot_row.evidence_scope::text into scope_value
  from app.person_profile_snapshots snapshot_row
  where snapshot_row.id=new.profile_snapshot_id
    and snapshot_row.person_id=new.person_id;
  if result_record.id is null or scope_value is null
    or (new.evidence_stage=1 and (
      new.profile_snapshot_id<>result_record.profile_snapshot_id
      or scope_value='profile_enrich'))
    or (new.evidence_stage=2 and (
      scope_value<>'profile_enrich'
      or not exists(
        select 1 from app.sourcing_evaluation_work_items stage_one
        where stage_one.sourcing_run_result_id=new.sourcing_run_result_id
          and stage_one.evidence_stage=1 and stage_one.status='succeeded'
      ))) then
    raise exception using errcode='23514',
      message='Candidate-scoring evidence stage provenance is invalid.';
  end if;
  return new;
end
$function$;

create trigger sourcing_evaluation_work_stage_guard
before insert or update on app.sourcing_evaluation_work_items
for each row execute function private.guard_sourcing_evaluation_stage();

-- Stage-2 scoring has its own pinned ceiling and reserved counter. Runs that
-- predate enrichment keep a zero ceiling; new Runs receive the reviewed bound
-- of sixty results at the 176 milli-USD per-attempt reservation.
alter table app.sourcing_run_jobs
  add column stage_2_scoring_maximum_milli_usd bigint not null default 0,
  add column stage_2_reserved_scoring_milli_usd bigint not null default 0,
  add constraint sourcing_run_jobs_stage_2_scoring_check check(
    stage_2_scoring_maximum_milli_usd between 0 and 1000000
    and stage_2_reserved_scoring_milli_usd>=0
  );
alter table app.sourcing_run_jobs
  alter column stage_2_scoring_maximum_milli_usd set default 10560;

alter table app.sourcing_run_completion_revisions
  add column enriched_count integer not null default 0,
  add constraint sourcing_run_completion_revisions_enriched_check check(
    enriched_count between 0 and scoring_succeeded_count
  );

create or replace function private.sourcing_run_counts_snapshot(p_sourcing_run_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  distinct_results integer:=0;
  eligible integer:=0;
  newly_surfaced integer:=0;
  excluded_duplicate integer:=0;
  excluded_recent integer:=0;
  excluded_suppressed integer:=0;
  quarantined integer:=0;
  identity_conflict integer:=0;
  pending_count integer:=0;
  processing_count integer:=0;
  succeeded_count integer:=0;
  failed_count integer:=0;
  dead_lettered_count integer:=0;
  cancelled_count integer:=0;
  tier_1 integer:=0;
  tier_2 integer:=0;
  tier_3 integer:=0;
  qualified_count integer:=0;
  limited_count integer:=0;
  manual_count integer:=0;
  coverage numeric(8,4);
begin
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id;
  if run_record.id is null then return null; end if;
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='eligible')::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='eligible'
      and result_row.is_net_new)::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='duplicate')::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='recent_contact')::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='suppressed')::integer
  into distinct_results,eligible,newly_surfaced,excluded_duplicate,
    excluded_recent,excluded_suppressed
  from app.sourcing_run_results result_row
  where result_row.sourcing_run_id=p_sourcing_run_id;
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter(where quarantine_row.reason='identity_conflict')::integer
  into quarantined,identity_conflict
  from app.sourcing_search_quarantines quarantine_row
  where quarantine_row.sourcing_run_id=p_sourcing_run_id;
  -- Active work of either stage keeps the Run open. Terminal scoring counts
  -- remain per result: a stage-2 failure leaves the accepted stage-1 result.
  select
    pg_catalog.count(*) filter(where work_row.status in (
      'awaiting_prompt','pending'
    ))::integer,
    pg_catalog.count(*) filter(where work_row.status='processing')::integer,
    pg_catalog.count(*) filter(where work_row.evidence_stage=1
      and work_row.status='succeeded')::integer,
    pg_catalog.count(*) filter(where work_row.evidence_stage=1
      and work_row.status='failed'
      and work_row.failure_code<>'dispatch_failed')::integer,
    pg_catalog.count(*) filter(where work_row.evidence_stage=1
      and work_row.status='failed'
      and work_row.failure_code='dispatch_failed')::integer,
    pg_catalog.count(*) filter(where work_row.evidence_stage=1
      and work_row.status='cancelled')::integer
  into pending_count,processing_count,succeeded_count,failed_count,
    dead_lettered_count,cancelled_count
  from app.sourcing_evaluation_work_items work_row
  where work_row.sourcing_run_id=p_sourcing_run_id;
  select
    pg_catalog.count(*) filter(where evaluation_row.tier=1)::integer,
    pg_catalog.count(*) filter(where evaluation_row.tier=2)::integer,
    pg_catalog.count(*) filter(where evaluation_row.tier=3)::integer,
    pg_catalog.count(*) filter(where evaluation_row.tier in (1,2))::integer,
    pg_catalog.count(*) filter(where evaluation_row.has_limited_evidence)::integer,
    pg_catalog.count(*) filter(where evaluation_row.manual_review_required)::integer,
    pg_catalog.round(pg_catalog.percentile_cont(0.5) within group(
      order by evaluation_row.evidence_coverage
    )::numeric,4)
  into tier_1,tier_2,tier_3,qualified_count,limited_count,manual_count,
    coverage
  from app.sourcing_run_results result_row
  join app.candidate_evaluations evaluation_row
    on evaluation_row.id=result_row.accepted_evaluation_id
  where result_row.sourcing_run_id=p_sourcing_run_id;
  return pg_catalog.jsonb_build_object(
    'returned',run_record.returned_count,
    'distinctResults',distinct_results,
    'quarantined',quarantined,
    'eligible',eligible,
    'newlySurfaced',newly_surfaced,
    'exclusions',pg_catalog.jsonb_build_object(
      'duplicate',excluded_duplicate,'identityConflict',identity_conflict,
      'recentContact',excluded_recent,'suppressed',excluded_suppressed,
      'total',excluded_duplicate+identity_conflict+excluded_recent
        +excluded_suppressed
    ),
    'scoring',pg_catalog.jsonb_build_object(
      'pending',pending_count,'processing',processing_count,
      'succeeded',succeeded_count,'failed',failed_count,
      'deadLettered',dead_lettered_count,'cancelled',cancelled_count
    ),
    'tier1',tier_1,'tier2',tier_2,'tier3',tier_3,
    'qualified',qualified_count,'limitedEvidence',limited_count,
    'manualReview',manual_count,
    'medianEvidenceCoverage',coverage
  );
end
$function$;

-- The counts object and its checksum keep their reviewed shape; the enriched
-- count is recorded beside them from the accepted evaluations.
create or replace function private.insert_sourcing_run_completion_revision(
  p_sourcing_run_id uuid,
  p_terminal_status app.run_status,
  p_failure_code text,
  p_expansion_unavailable_reason text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  counts jsonb;
  checksum_value text;
  enriched_value integer;
begin
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id for update;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id for update;
  counts:=private.sourcing_run_counts_snapshot(p_sourcing_run_id);
  checksum_value:=private.strategy_sha256(
    private.strategy_canonical_json(counts)
  );
  select pg_catalog.count(*)::integer into enriched_value
  from app.sourcing_run_results result_row
  join app.candidate_evaluations evaluation_row
    on evaluation_row.id=result_row.accepted_evaluation_id
  where result_row.sourcing_run_id=p_sourcing_run_id
    and evaluation_row.evidence_stage=2;
  insert into app.sourcing_run_completion_revisions(
    sourcing_run_id,role_id,completion_revision,run_generation,
    terminal_status,failure_code,returned_count,result_count,
    quarantined_count,net_new_count,eligible_count,newly_surfaced_count,
    excluded_duplicate_count,excluded_identity_conflict_count,
    excluded_recent_contact_count,excluded_suppressed_count,
    historically_qualified_count,scoring_pending_count,
    scoring_processing_count,
    scoring_succeeded_count,scoring_failed_count,
    scoring_dead_lettered_count,scoring_cancelled_count,
    tier_1_count,tier_2_count,tier_3_count,limited_evidence_count,
    manual_review_count,median_evidence_coverage,counts_checksum,
    expansion_unavailable_reason,completed_at,enriched_count
  ) values (
    run_record.id,run_record.role_id,run_record.completion_revision,
    detail_record.work_generation,p_terminal_status,p_failure_code,
    (counts->>'returned')::integer,(counts->>'distinctResults')::integer,
    (counts->>'quarantined')::integer,run_record.net_new_count,
    (counts->>'eligible')::integer,(counts->>'newlySurfaced')::integer,
    (counts#>>'{exclusions,duplicate}')::integer,
    (counts#>>'{exclusions,identityConflict}')::integer,
    (counts#>>'{exclusions,recentContact}')::integer,
    (counts#>>'{exclusions,suppressed}')::integer,
    (counts->>'qualified')::integer,
    (counts#>>'{scoring,pending}')::integer,
    (counts#>>'{scoring,processing}')::integer,
    (counts#>>'{scoring,succeeded}')::integer,
    (counts#>>'{scoring,failed}')::integer,
    (counts#>>'{scoring,deadLettered}')::integer,
    (counts#>>'{scoring,cancelled}')::integer,
    (counts->>'tier1')::integer,(counts->>'tier2')::integer,
    (counts->>'tier3')::integer,(counts->>'limitedEvidence')::integer,
    (counts->>'manualReview')::integer,
    (counts->>'medianEvidenceCoverage')::numeric,checksum_value,
    p_expansion_unavailable_reason,run_record.completed_at,enriched_value
  ) on conflict(sourcing_run_id,completion_revision) do nothing;
  return checksum_value;
end
$function$;

-- The results-page evaluation projection reads the accepted evaluation and
-- names its evidence stage; without one it reports the stage-1 work state.
create or replace function private.sourcing_run_result_evaluation_json(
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
  from app.sourcing_run_results result_row
  join app.candidate_evaluations evaluation_row
    on evaluation_row.id=result_row.accepted_evaluation_id
  where result_row.id=p_sourcing_run_result_id;
  if evaluation_record.id is null then
    select work_row.* into work_record
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_result_id=p_sourcing_run_result_id
      and work_row.evidence_stage=1;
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
    'evidenceStage',evaluation_record.evidence_stage,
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
    'needsEnrichedEvidence',evaluation_record.needs_enriched_evidence,
    'criteria',criteria_json,
    'createdAt',evaluation_record.created_at
  );
end
$function$;

-- Member-authorized stage-2 scoring replacements raise only the stage-2
-- ceiling, never the stage-1 allowance.
create function private.sourcing_stage_2_replacement_increment_milli_usd(
  p_sourcing_run_id uuid
)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.sum(auth_row.budget_increment_milli_usd),0)::bigint
  from app.sourcing_evaluation_replacement_authorizations auth_row
  join app.sourcing_evaluation_work_items work_row
    on work_row.id=auth_row.work_item_id
  where work_row.sourcing_run_id=p_sourcing_run_id
    and work_row.evidence_stage=2
$function$;

-- Exact-marker patches keep every earlier replacement of these shared bodies.
-- Each marker must occur exactly once in its function or the migration aborts.
do $patch$
declare
  target text;
  definition text;
  marker text;
  replacement text;
  newline constant text:=pg_catalog.chr(10);
begin
  foreach target in array array[
    'private.register_sourcing_evaluation_work(uuid,uuid,uuid)',
    'private.confirm_recent_contact_override(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid)',
    'private.load_sourcing_surface_snapshot(uuid,uuid,uuid,uuid)',
    'private.load_sourcing_run_progress(uuid,uuid,uuid,uuid)',
    'private.load_sourcing_run_history(uuid,uuid,uuid)',
    'private.load_sourcing_run_retry_quote(uuid,uuid,uuid,uuid,bigint,bigint,text)',
    'private.retry_sourcing_run_missing(uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid)',
    'private.load_sourcing_candidate_evaluation(uuid,uuid,uuid,uuid)',
    'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
    'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text)',
    'private.protect_sourcing_run_job()'
  ] loop
    definition:=pg_catalog.pg_get_functiondef(target::regprocedure);
    for marker,replacement in select patch.patch_marker,patch.patch_replacement from (values
      ('private.register_sourcing_evaluation_work(uuid,uuid,uuid)',
        '      where work_row.sourcing_run_id=result_record.sourcing_run_id),0)',
        '      where work_row.sourcing_run_id=result_record.sourcing_run_id'||newline||
        '        and work_row.evidence_stage=1),0)'),
      ('private.register_sourcing_evaluation_work(uuid,uuid,uuid)',
        ') on conflict(sourcing_run_result_id) do nothing',
        ') on conflict(sourcing_run_result_id,evidence_stage) do nothing'),
      ('private.register_sourcing_evaluation_work(uuid,uuid,uuid)',
        '    where work_row.sourcing_run_result_id=p_sourcing_run_result_id'||newline||'    for update;',
        '    where work_row.sourcing_run_result_id=p_sourcing_run_result_id'||newline||
        '      and work_row.evidence_stage=1'||newline||'    for update;'),
      ('private.confirm_recent_contact_override(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid)',
        '      where work_row.sourcing_run_id=p_sourcing_run_id),0)+reserve_value',
        '      where work_row.sourcing_run_id=p_sourcing_run_id'||newline||
        '        and work_row.evidence_stage=1),0)+reserve_value'),
      ('private.load_sourcing_surface_snapshot(uuid,uuid,uuid,uuid)',
        '      on work_row.sourcing_run_result_id=result_row.id',
        '      on work_row.sourcing_run_result_id=result_row.id'||newline||
        '      and work_row.evidence_stage=1'),
      ('private.load_sourcing_run_progress(uuid,uuid,uuid,uuid)',
        '    on evaluation_row.sourcing_run_result_id=result_row.id',
        '    on evaluation_row.id=result_row.accepted_evaluation_id'),
      ('private.load_sourcing_run_history(uuid,uuid,uuid)',
        '      on evaluation_row.sourcing_run_result_id=result_row.id',
        '      on evaluation_row.id=result_row.accepted_evaluation_id'),
      ('private.load_sourcing_run_retry_quote(uuid,uuid,uuid,uuid,bigint,bigint,text)',
        'work_row.status=''failed'' and work_row.work_generation=1',
        'work_row.status=''failed'' and work_row.work_generation=1'||newline||
        '    and work_row.evidence_stage=1'),
      ('private.retry_sourcing_run_missing(uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid)',
        'work_row.status=''failed'' and work_row.work_generation=1',
        'work_row.status=''failed'' and work_row.work_generation=1'||newline||
        '      and work_row.evidence_stage=1'),
      ('private.load_sourcing_candidate_evaluation(uuid,uuid,uuid,uuid)',
        '  where work_row.sourcing_run_result_id=result_record.id;',
        '  where work_row.sourcing_run_result_id=result_record.id'||newline||
        '    and work_row.evidence_stage=1;'),
      ('private.load_sourcing_candidate_evaluation(uuid,uuid,uuid,uuid)',
        '  where evaluation_row.sourcing_run_result_id=result_record.id;',
        '  where evaluation_row.id=result_record.accepted_evaluation_id;'),
      ('private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
        '      or detail_record.reserved_scoring_ceiling_milli_usd'||newline||
        '        +work_record.reserved_scoring_milli_credits'||newline||
        '        >detail_record.authorized_scoring_ceiling_milli_usd',
        '      or (work_record.evidence_stage=1'||newline||
        '        and detail_record.reserved_scoring_ceiling_milli_usd'||newline||
        '          +work_record.reserved_scoring_milli_credits'||newline||
        '          >detail_record.authorized_scoring_ceiling_milli_usd)'||newline||
        '      or (work_record.evidence_stage=2'||newline||
        '        and detail_record.stage_2_reserved_scoring_milli_usd'||newline||
        '          +work_record.reserved_scoring_milli_credits'||newline||
        '          >detail_record.stage_2_scoring_maximum_milli_usd'||newline||
        '            +private.sourcing_stage_2_replacement_increment_milli_usd('||newline||
        '              work_record.sourcing_run_id))'),
      ('private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
        '      reserved_scoring_ceiling_milli_usd='||newline||
        '        detail_row.reserved_scoring_ceiling_milli_usd'||newline||
        '          +work_record.reserved_scoring_milli_credits',
        '      reserved_scoring_ceiling_milli_usd='||newline||
        '        detail_row.reserved_scoring_ceiling_milli_usd'||newline||
        '          +case when work_record.evidence_stage=1'||newline||
        '            then work_record.reserved_scoring_milli_credits else 0 end,'||newline||
        '      stage_2_reserved_scoring_milli_usd='||newline||
        '        detail_row.stage_2_reserved_scoring_milli_usd'||newline||
        '          +case when work_record.evidence_stage=2'||newline||
        '            then work_record.reserved_scoring_milli_credits else 0 end'),
      ('private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text)',
        '      needs_enriched_evidence,unresolvable_weight'||newline||'    ) values (',
        '      needs_enriched_evidence,unresolvable_weight,evidence_stage'||newline||'    ) values ('),
      ('private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text)',
        '      needs_enriched,unresolvable_weight_value::smallint'||newline||'    );',
        '      needs_enriched,unresolvable_weight_value::smallint,'||newline||
        '      work_record.evidence_stage'||newline||'    );'||newline||
        '    -- A stage-2 evaluation always becomes accepted; a stage-1 evaluation'||newline||
        '    -- only when the result has none.'||newline||
        '    update app.sourcing_run_results result_row'||newline||
        '    set accepted_evaluation_id=evaluation_id_value'||newline||
        '    where result_row.id=work_record.sourcing_run_result_id'||newline||
        '      and (work_record.evidence_stage=2'||newline||
        '        or result_row.accepted_evaluation_id is null);'),
      ('private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text)',
        '        or prior_projection_run_number<=this_run_number);',
        '        or prior_projection_run_number<=this_run_number)'||newline||
        '      and exists(select 1 from app.sourcing_run_results accepted_row'||newline||
        '        where accepted_row.id=work_record.sourcing_run_result_id'||newline||
        '          and accepted_row.accepted_evaluation_id=evaluation_id_value);'),
      ('private.protect_sourcing_run_job()',
        'new.signal_probe_maximum_milli_credits,',
        'new.signal_probe_maximum_milli_credits,new.stage_2_scoring_maximum_milli_usd,'),
      ('private.protect_sourcing_run_job()',
        'old.signal_probe_maximum_milli_credits,',
        'old.signal_probe_maximum_milli_credits,old.stage_2_scoring_maximum_milli_usd,'),
      ('private.protect_sourcing_run_job()',
        '    or new.reserved_scoring_ceiling_milli_usd'||newline||
        '      <old.reserved_scoring_ceiling_milli_usd',
        '    or new.reserved_scoring_ceiling_milli_usd'||newline||
        '      <old.reserved_scoring_ceiling_milli_usd'||newline||
        '    or new.stage_2_reserved_scoring_milli_usd'||newline||
        '      <old.stage_2_reserved_scoring_milli_usd')
    ) patch(patch_target,patch_marker,patch_replacement) where patch.patch_target=target loop
      if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
        <>pg_catalog.length(marker) then
        raise exception 'A5-21 evaluation stage marker mismatch in %: %',target,marker;
      end if;
      definition:=pg_catalog.replace(definition,marker,replacement);
    end loop;
    execute definition;
  end loop;
end
$patch$;

comment on column app.sourcing_evaluation_work_items.evidence_stage is
  'Evidence stage of this immutable scoring intent: 1 reads the result snapshot, 2 reads a profile-enrich snapshot of the same Person.';
comment on column app.candidate_evaluations.evidence_stage is
  'Evidence stage the immutable evaluation scored: 1 Search or import scope, 2 profile-enrich scope.';
comment on column app.sourcing_run_results.accepted_evaluation_id is
  'The accepted evaluation: the stage-2 evaluation once one exists, otherwise the stage-1 evaluation.';
comment on column app.sourcing_run_jobs.stage_2_scoring_maximum_milli_usd is
  'Pinned stage-2 scoring reservation ceiling in integer milli-USD; zero for Runs that predate enrichment.';
comment on column app.sourcing_run_jobs.stage_2_reserved_scoring_milli_usd is
  'Monotonic stage-2 scoring reservation consumed by admitted attempts.';
comment on column app.sourcing_run_completion_revisions.enriched_count is
  'Results whose accepted evaluation at completion was scored on enriched evidence.';

revoke all on function private.guard_sourcing_evaluation_stage()
  from public,anon,authenticated,provena_web,provena_worker;

reset search_path;
reset role;
commit;
