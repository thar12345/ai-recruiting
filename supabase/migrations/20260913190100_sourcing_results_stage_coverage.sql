-- PRO-211: the results summary reported one median evidence coverage over
-- Stage-1 and Stage-2 accepted evaluations together, and a released route had
-- no count, so the aggregate pool was withheld. The summary now reports the
-- median coverage of each evidence stage, and a released route carries its
-- release cause, the narrowed person pool when one was counted, a zero count,
-- and the cohort-only count and closed zero-count cause that revision
-- 20260913180000 records on the allocation.
-- Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260913190100','20260908022000',null);

-- Every evaluation of the stage whose result has an accepted evaluation: all
-- scored results for Stage 1, rescored results for Stage 2.
create function private.sourcing_run_stage_median_evidence_coverage(
  p_sourcing_run_id uuid,
  p_evidence_stage integer
)
returns text
language sql
stable
set search_path = ''
as $function$
  select (pg_catalog.percentile_disc(0.5) within group (
      order by evaluation_row.evidence_coverage))::text
  from app.sourcing_run_results result_row
  join app.candidate_evaluations evaluation_row
    on evaluation_row.sourcing_run_result_id=result_row.id
    and evaluation_row.evidence_stage=p_evidence_stage
  where result_row.sourcing_run_id=p_sourcing_run_id
    and result_row.accepted_evaluation_id is not null
$function$;

revoke all on function private.sourcing_run_stage_median_evidence_coverage(uuid,integer)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

comment on function private.sourcing_run_stage_median_evidence_coverage(uuid,integer) is
  'Internal: median evidence coverage of one evidence stage over a Run''s scored results.';

do $patch$
declare
  definition text;
  marker text;
  replacement text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure
  );
  for marker,replacement in select patch.marker_text,patch.replacement_text from (values
    ($old$        'medianEvidenceCoverage',(pg_catalog.percentile_disc(0.5) within group (
          order by summary_row.evidence_coverage))::text,$old$,
     $new$        'stage1MedianEvidenceCoverage',
          private.sourcing_run_stage_median_evidence_coverage(run_record.id,1),
        'stage2MedianEvidenceCoverage',
          private.sourcing_run_stage_median_evidence_coverage(run_record.id,2),$new$),
    ($old$        'totalCount',route_receipt.provider_total_count,
        'estimatedTotalCount',route_row.probe_total_count
      ) order by route_row.ordinal),'[]'::jsonb)$old$,
     $new$        'totalCount',case when route_allocation.effective_limit=0
          then coalesce(route_allocation.person_pool_total,0)
          else route_receipt.provider_total_count end,
        'estimatedTotalCount',route_row.probe_total_count,
        'release',case when route_allocation.effective_limit=0
          then pg_catalog.jsonb_build_object(
            'reason',route_allocation.reason,
            'personPoolTotal',route_allocation.person_pool_total,
            'cohortPoolTotal',route_allocation.cohort_pool_total,
            'zeroCountCause',route_allocation.empty_pool_cause) end
      ) order by route_row.ordinal),'[]'::jsonb)$new$),
    ($old$    ) route_receipt on true;$old$,
     $new$    ) route_receipt on true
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
    ) route_allocation on true;$new$)
  ) patch(marker_text,replacement_text) loop
    if (pg_catalog.length(definition)
        -pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'PRO-211 results summary marker mismatch: %',marker;
    end if;
    definition:=pg_catalog.replace(definition,marker,replacement);
  end loop;
  execute definition;
end
$patch$;

reset search_path;
reset role;
commit;
