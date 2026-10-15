begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-431 (P6 of the sourcing performance work): the small read the Sourcing
-- tab polls instead of rendering the whole route every two seconds.
--
-- private.load_sourcing_status returns, in one row, only the facts whose change
-- means the rendered page is out of date: the Role's one active search, whether
-- a chat turn is running in a thread other than the one in view, the viewed
-- thread's running turn with its progress, the viewed thread's current strategy
-- version, the progress figures the footer shows for the viewed thread's newest
-- run (scanned, match and near-miss counts, the pool size, persisted scan
-- pages, rechecked people and pending judgements) and, for the run the results
-- show, its status, completion, latest evaluation job, pending judgement count,
-- persisted rescore batches and, while it is evaluating, the band and scoring
-- counts the results summary shows. The client compares two such rows and
-- refreshes the route only when they differ.
-- sourcing_runs has no updated_at, so the row carries the fields themselves
-- rather than a version stamp.
--
-- The Member and Role scope are those of load_sourcing_workspace: the active
-- (member, auth user) pair, then a Role whose Company is active. A named
-- thread or run must belong to that Role. The row holds identifiers, statuses,
-- counts and the progress label and detail the Member already sees in the chat.
-- Nothing is written and nothing about a person is read.
--
-- Nothing deployed calls it, so the ledger floor stays where it was. A web
-- build that polls it needs it, so only the web runtime's minimum moves.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regclass('app.sourcing_chat_turns') is null
    or pg_catalog.to_regclass('app.sourcing_rescore_batches') is null
    or pg_catalog.to_regclass('app.job_runs') is null
    or pg_catalog.to_regclass('app.sourcing_run_pages') is null
    or pg_catalog.to_regprocedure('private.sourcing_run_evaluation_coverage(uuid)') is null
  then
    raise exception 'PRO-431: an object the sourcing status read relies on is missing';
  end if;
end
$check$;

create function private.load_sourcing_status(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_run_id uuid
)
returns table (
  outcome text,
  active_run_id uuid,
  active_run_status text,
  other_thread_turn_active boolean,
  viewed_turn_id uuid,
  viewed_turn_status text,
  viewed_turn_progress_label text,
  viewed_turn_progress_detail text,
  viewed_turn_updated_at timestamptz,
  viewed_thread_current_version_id uuid,
  run_id uuid,
  run_status text,
  run_completed_at timestamptz,
  run_evaluation_job_id uuid,
  run_pending_judgement_count integer,
  run_persisted_rescore_batches integer,
  thread_run_id uuid,
  thread_run_status text,
  thread_run_scanned_count integer,
  thread_run_match_count integer,
  thread_run_near_miss_count integer,
  thread_run_pool_total_count integer,
  thread_run_persisted_pages integer,
  thread_run_rechecked_count integer,
  thread_run_not_rechecked_count integer,
  thread_run_pending_judgement_count integer,
  run_eligible_count integer,
  run_scored_count integer,
  run_match_count integer,
  run_near_miss_count integer,
  run_hidden_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  strategy_record app.strategies%rowtype;
  run_record app.sourcing_runs%rowtype;
  active_run_record app.sourcing_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  other_turn_active boolean;
  latest_job_id uuid;
  pending_judgement_count integer;
  persisted_batch_count integer;
  thread_run_record app.sourcing_runs%rowtype;
  thread_persisted_pages integer;
  thread_pending_count integer;
  thread_rechecked integer;
  thread_not_rechecked integer;
  coverage_eligible integer;
  coverage_scored integer;
  band_match integer;
  band_near_miss integer;
  band_hidden integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text,
      null::boolean, null::uuid, null::text, null::text, null::text,
      null::timestamptz, null::uuid, null::uuid, null::text, null::timestamptz,
      null::uuid, null::integer, null::integer,
      null::uuid, null::text, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row
      on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::uuid, null::text,
      null::boolean, null::uuid, null::text, null::text, null::text,
      null::timestamptz, null::uuid, null::uuid, null::text, null::timestamptz,
      null::uuid, null::integer, null::integer,
      null::uuid, null::text, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  if p_strategy_id is not null then
    select strategy_row.* into strategy_record
    from app.strategies as strategy_row
    where strategy_row.id = p_strategy_id
      and strategy_row.role_id = p_role_id;

    if strategy_record.id is null then
      return query select 'thread_not_found'::text, null::uuid, null::text,
        null::boolean, null::uuid, null::text, null::text, null::text,
        null::timestamptz, null::uuid, null::uuid, null::text,
        null::timestamptz, null::uuid, null::integer, null::integer,
      null::uuid, null::text, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
      return;
    end if;
  end if;

  if p_run_id is not null then
    select run_row.* into run_record
    from app.sourcing_runs as run_row
    where run_row.id = p_run_id
      and run_row.role_id = p_role_id;

    if run_record.id is null then
      return query select 'run_not_found'::text, null::uuid, null::text,
        null::boolean, null::uuid, null::text, null::text, null::text,
        null::timestamptz, null::uuid, null::uuid, null::text,
        null::timestamptz, null::uuid, null::integer, null::integer,
      null::uuid, null::text, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
      return;
    end if;

    -- The newest evaluation job, as the results page selects it.
    select job_row.id into latest_job_id
    from app.job_runs as job_row
    where job_row.job_type = 'evaluate-sourcing-run-v1'
      and job_row.subject_id = run_record.id
    order by job_row.attempt_number desc, job_row.created_at desc, job_row.id desc
    limit 1;

    select pg_catalog.count(*)::integer into pending_judgement_count
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = run_record.id
      and result_row.eligibility = 'awaiting_judgement';

    select pg_catalog.count(*)::integer into persisted_batch_count
    from app.sourcing_rescore_batches as batch_row
    where batch_row.sourcing_run_id = run_record.id
      and batch_row.status = 'persisted';

    -- The results summary's band and scoring figures move only while the run
    -- is being judged, so they are read only then.
    if run_record.status = 'evaluating'::app.run_status then
      select coverage_row.eligible_count, coverage_row.scored_count
      into coverage_eligible, coverage_scored
      from private.sourcing_run_evaluation_coverage(run_record.id) as coverage_row;

      select
        pg_catalog.count(*) filter (where result_row.band = 'match')::integer,
        pg_catalog.count(*) filter (where result_row.band = 'near_miss')::integer,
        pg_catalog.count(*) filter (where result_row.band = 'hidden')::integer
      into band_match, band_near_miss, band_hidden
      from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_record.id;
    end if;
  end if;

  -- The footer's figures for the viewed thread's newest search.
  if strategy_record.id is not null then
    select run_row.* into thread_run_record
    from app.sourcing_runs as run_row
    where run_row.strategy_id = strategy_record.id
      and run_row.source = 'crust_search'::app.run_source
    order by run_row.run_number desc
    limit 1;

    if thread_run_record.id is not null then
      select pg_catalog.count(*)::integer into thread_persisted_pages
      from app.sourcing_run_pages as page_row
      where page_row.sourcing_run_id = thread_run_record.id
        and page_row.status = 'persisted';

      select pg_catalog.count(*)::integer into thread_pending_count
      from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = thread_run_record.id
        and result_row.eligibility = 'awaiting_judgement';

      if thread_run_record.lineage_kind = 'rescore' then
        select pg_catalog.sum(batch_row.row_count)::integer,
          pg_catalog.sum(batch_row.not_rechecked_count)::integer
        into thread_rechecked, thread_not_rechecked
        from app.sourcing_rescore_batches as batch_row
        where batch_row.sourcing_run_id = thread_run_record.id
          and batch_row.status = 'persisted';
      end if;
    end if;
  end if;

  -- The Role's one active search, wherever it lives.
  select run_row.* into active_run_record
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  order by run_row.run_number desc
  limit 1;

  -- A thread has at most one pending or processing turn (the one-active-turn
  -- key is per thread), so the viewed thread's is a single row.
  if strategy_record.id is not null then
    select turn_row.* into turn_record
    from app.sourcing_chat_turns as turn_row
    where turn_row.strategy_id = strategy_record.id
      and turn_row.status in ('pending', 'processing')
    order by turn_row.created_at desc, turn_row.id desc
    limit 1;
  end if;

  -- The selector looks for itself when a turn runs in an open thread that is
  -- not in view.
  other_turn_active := exists (
    select 1
    from app.sourcing_chat_turns as turn_row
    join app.strategies as thread_row
      on thread_row.id = turn_row.strategy_id
    where thread_row.role_id = p_role_id
      and thread_row.archived_at is null
      and turn_row.status in ('pending', 'processing')
      and turn_row.strategy_id is distinct from p_strategy_id
  );

  return query select 'loaded'::text, active_run_record.id,
    active_run_record.status::text,
    other_turn_active,
    turn_record.id, turn_record.status, turn_record.progress_label,
    turn_record.progress_detail, turn_record.updated_at,
    strategy_record.current_version_id,
    run_record.id, run_record.status::text, run_record.completed_at,
    latest_job_id, pending_judgement_count, persisted_batch_count,
    thread_run_record.id, thread_run_record.status::text,
    thread_run_record.scanned_count, thread_run_record.match_count,
    thread_run_record.near_miss_count, thread_run_record.pool_total_count,
    thread_persisted_pages, thread_rechecked, thread_not_rechecked,
    thread_pending_count, coverage_eligible, coverage_scored, band_match,
    band_near_miss, band_hidden;
end
$function$;

revoke all privileges on function private.load_sourcing_status(uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_status(uuid, uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.load_sourcing_status(uuid, uuid, uuid, uuid, uuid) is
  'PRO-431. The Sourcing tab''s poll: one row holding the Role''s active search, whether a chat turn runs in a thread other than the viewed one, the viewed thread''s running turn with its progress and its current strategy version, the progress figures of the viewed thread''s newest run, and the pinned run''s status, completion, latest evaluation job, pending judgement count, persisted rescore batches and, while it is evaluating, its band and scoring counts. Outcomes: loaded, actor_forbidden, role_not_found, thread_not_found, run_not_found. Active-Member-pair and active-Company checked as load_sourcing_workspace is; web only; reads no personal data.';

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.load_sourcing_status(uuid,uuid,uuid,uuid,uuid)') is null
    or not pg_catalog.has_function_privilege(
      'provena_web', 'private.load_sourcing_status(uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE')
    or pg_catalog.has_function_privilege(
      'provena_worker', 'private.load_sourcing_status(uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE')
  then
    raise exception 'PRO-431: the sourcing status read is not granted as intended';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261015035609', '20261014222656', null);

reset search_path;
reset role;

commit;
