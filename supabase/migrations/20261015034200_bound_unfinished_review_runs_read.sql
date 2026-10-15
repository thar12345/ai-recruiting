begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-434: private.load_unfinished_candidate_review_runs ran on every Sourcing
-- render and poll tick and joined every completed run of the Role to every
-- result and candidacy, called private.find_person_suppression for each row,
-- grouped the whole set and only then applied limit p_limit + 1, so its cost
-- grew with the Role's history.
--
-- The rewrite walks the Role's runs newest first in a loop and stops once
-- p_limit + 1 runs are listed. A run enters the loop only when it has at least
-- one eligible result still pending or skipped, a necessary condition answered
-- from sourcing_run_results_review_queue_idx without reading the rows, and its
-- results are counted only then. Suppression is evaluated only for a row that
-- already passed every cheaper test, and a null candidacy or a suppression
-- match still makes the row unavailable. Signature, return shape, row_json
-- keys and grants are unchanged, so only the schema head moves.
-- ---------------------------------------------------------------------------

create or replace function private.load_unfinished_candidate_review_runs(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_before_run_number bigint default null, p_limit integer default 10
)
returns table (outcome text, row_json jsonb, has_more boolean)
language plpgsql stable security definer set search_path = ''
as $function$
declare rows_json jsonb[]; fetched integer := 0; company_value uuid; run_cursor refcursor; run_row record; thread_row record; counts record;
begin
  if p_limit is null or p_limit not between 1 and 25 or p_before_run_number is not null and p_before_run_number < 1
  then return query select 'invalid_request',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
    where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found',null::jsonb,null::boolean; return; end if;

  select r.company_id into company_value from app.roles r where r.id=p_role_id;

  -- An explicit cursor is planned for its first rows, so the scan follows the
  -- run_number index and each fetch costs one run. The per-run count below
  -- runs only until p_limit + 1 runs are listed, so an unfinished page costs
  -- the same however many runs follow it.
  open run_cursor for
    select sr.id run_id,sr.run_number,sr.completed_at,sr.strategy_id
    from app.sourcing_runs sr
    where sr.role_id=p_role_id and sr.source='crust_search'::app.run_source
      and sr.status='completed'::app.run_status
      and (p_before_run_number is null or sr.run_number < p_before_run_number)
      -- S5a (PRO-303): a lineage tip only -- a run with a completed
      -- continuation or rescore child is superseded and never listed.
      and not exists (
        select 1 from app.sourcing_runs child
        where child.parent_run_id=sr.id and child.status='completed'::app.run_status
      )
      -- Necessary for pending_count or skipped_count to be positive; a fully
      -- decided run is dropped by an index probe without reading its results.
      and (select exists (
        select 1 from app.sourcing_run_results gate
        where gate.sourcing_run_id=sr.id and gate.eligibility='eligible'
          and gate.review_disposition in ('pending','skipped')
      ))
    order by sr.run_number desc;
  loop
    fetch run_cursor into run_row;
    exit when not found;
    select st.title,st.thread_number into thread_row
    from app.strategies st where st.id=run_row.strategy_id and st.role_id=p_role_id;
    if not found then continue; end if;
    select count(*) stored_count,
      count(*) filter(where classified.actionable and classified.review_disposition='pending') pending_count,
      count(*) filter(where classified.actionable and classified.review_disposition='skipped') skipped_count,
      count(*) filter(where classified.review_disposition='approved') approved_count,
      count(*) filter(where classified.review_disposition='rejected') rejected_count,
      count(*) filter(where classified.review_disposition not in ('approved','rejected')
        and not classified.actionable) unavailable_count,
      (pg_catalog.array_agg(classified.result_id order by classified.match_rank,classified.result_id)
        filter(where classified.actionable and classified.review_disposition='pending'))[1] entry_pending,
      (pg_catalog.array_agg(classified.result_id order by classified.match_rank,classified.result_id)
        filter(where classified.actionable and classified.review_disposition='skipped'))[1] entry_skipped
    into counts
    from (
      select rr.id result_id,rr.match_rank,rr.review_disposition,
        -- The CASE fixes the order of evaluation: the suppression lookup runs
        -- only for a row that is eligible, undecided and surfaced. Any other
        -- row, including one whose candidacy is missing, is not actionable.
        case when rr.eligibility='eligible' and rr.review_disposition in ('pending','skipped')
          and ca.current_pipeline_state='surfaced'::app.candidate_pipeline_state
          then private.find_person_suppression(company_value,rr.person_id) is null
          else false end actionable
      from app.sourcing_run_results rr
      left join app.candidacies ca on ca.id=rr.candidacy_id and ca.role_id=rr.role_id and ca.person_id=rr.person_id
      where rr.sourcing_run_id=run_row.run_id and rr.role_id=p_role_id
    ) classified;
    if counts.pending_count>0 or counts.skipped_count>0 then
      rows_json:=pg_catalog.array_append(rows_json,pg_catalog.jsonb_build_object(
        'runId',run_row.run_id,'runNumber',run_row.run_number,'completedAt',run_row.completed_at,
        'strategyId',run_row.strategy_id,'threadTitle',thread_row.title,'threadNumber',thread_row.thread_number,
        'storedCount',counts.stored_count,'pendingCount',counts.pending_count,'skippedCount',counts.skipped_count,
        'approvedCount',counts.approved_count,'rejectedCount',counts.rejected_count,'unavailableCount',counts.unavailable_count,
        'entryPass',case when counts.pending_count>0 then 'pending' else 'skipped' end,
        'entryResultId',case when counts.pending_count>0 then counts.entry_pending else counts.entry_skipped end));
      fetched:=fetched+1;
      exit when fetched>p_limit;
    end if;
  end loop;
  close run_cursor;
  if rows_json is null then return query select 'loaded',null::jsonb,false; return; end if;
  return query select 'loaded',v,fetched>p_limit from pg_catalog.unnest(rows_json[1:p_limit]) v;
end
$function$;

revoke all privileges on function private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer) to provena_web;

comment on function private.load_unfinished_candidate_review_runs(uuid, uuid, uuid, bigint, integer) is
  'Role-wide list of unfinished completed lineage tips, newest first, each row carrying the owning thread''s strategyId, threadTitle and threadNumber. Walks the Role''s runs newest first and stops once the page and one more run are listed; a run''s results are counted only after the review queue index shows an eligible pending or skipped row, so a fully decided run is skipped without reading its results. Suppression is read live and only for a row that is otherwise actionable; it fails closed.';

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
  then
    raise exception 'PRO-434: a function the unfinished review runs read relies on is missing';
  end if;
  if pg_catalog.to_regclass('app.sourcing_run_results_review_queue_idx') is null
    or pg_catalog.to_regclass('app.sourcing_runs_role_run_number_idx') is null
    or pg_catalog.to_regclass('app.sourcing_runs_one_child_per_parent_idx') is null
    or pg_catalog.to_regclass('app.person_identifiers_person_kind_idx') is null
  then
    raise exception 'PRO-434: an index the unfinished review runs read relies on is missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261015034200', '20261014222656', null);

reset search_path;
reset role;

commit;
