begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- S5a (PRO-303): a checklist scan can continue from its own stored provider
-- cursor into a child run ("Find N more"), and a tuning edit (an allowance,
-- weight or definition change) can re-check everyone already scanned from
-- their stored profile snapshots and the S3 company-facts cache at zero
-- Crustdata cost ("Re-checked 420 people: 74 still match - 0 credits").
--
-- Owner decisions (docs/plans/smart-sourcing-search.md, 2026-09-28):
--   1. Carry forward. Both kinds of child run copy the parent's result rows
--      (same person, snapshot and candidacy_id, with decisions kept) before
--      adding their own work: a continuation bulk-copies every parent row in
--      this migration's extended request_sourcing_run door; a rescore
--      re-derives each row's band from a fresh profile evaluation through its
--      own worker-only claim/load/persist doors below. The newest run in a
--      lineage therefore always holds the whole lineage, so every per-run
--      reader, review command and the Publish gate
--      (sourcing_approval_origin_complete) stays per-run.
--   2. lineage_kind instead of a new run source. source stays 'crust_search'
--      for every lineage member; parent_run_id/lineage_kind/lineage_root_
--      run_id are additive, so the one-active-run index and every
--      source = 'crust_search' reader apply unchanged.
--   3. Review now, spend later. A rescore pins the new, unapproved version
--      and is reviewable immediately -- approve/reject/skip never gate on
--      strategy approval. Find N more requires the current version to be
--      approved and current, exactly like Run (the existing approved-and-
--      current check in request_sourcing_run_unchecked already enforces
--      this for every branch, continuation included).
--   4. save_sourcing_checklist_tuning refuses run_active before writing
--      anything; no version is saved while a search is in flight.
--
-- Lineage membership: a Candidacy belongs to a lineage when an eligible
-- result with that candidacy_id exists in any run sharing the lineage root
-- (coalesce(lineage_root_run_id, id)). Readers use that same coalesce.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. app.sourcing_runs: lineage columns.
-- ---------------------------------------------------------------------------

alter table app.sourcing_runs
  add column parent_run_id uuid,
  add column lineage_kind text,
  add column lineage_root_run_id uuid,
  add column pool_as_of_date date,
  add column carried_result_count integer,
  add column carried_requirement_pass_counts_json jsonb;

alter table app.sourcing_runs
  add constraint sourcing_runs_parent_run_id_fkey
    foreign key (parent_run_id, role_id)
    references app.sourcing_runs (id, role_id);

alter table app.sourcing_runs
  add constraint sourcing_runs_lineage_root_run_id_fkey
    foreign key (lineage_root_run_id)
    references app.sourcing_runs (id);

alter table app.sourcing_runs
  add constraint sourcing_runs_lineage_kind_check check (
    lineage_kind is null or lineage_kind in ('continuation', 'rescore')
  ),
  add constraint sourcing_runs_lineage_kind_parent_check check (
    (parent_run_id is null) = (lineage_kind is null)
  ),
  add constraint sourcing_runs_lineage_rescore_shape_check check (
    lineage_kind is distinct from 'rescore'
    or (
      page_size is null
      and requested_match_count is null
      and stop_reason is null
    )
  ),
  add constraint sourcing_runs_lineage_continuation_paged_check check (
    lineage_kind is distinct from 'continuation'
    or (page_size is not null and requested_match_count is not null)
  ),
  add constraint sourcing_runs_carried_result_count_check check (
    carried_result_count is null or carried_result_count >= 0
  ),
  add constraint sourcing_runs_carried_pass_counts_check check (
    carried_requirement_pass_counts_json is null
    or (
      pg_catalog.jsonb_typeof(carried_requirement_pass_counts_json) = 'array'
      and pg_catalog.octet_length(carried_requirement_pass_counts_json::text) <= 16384
    )
  );

comment on column app.sourcing_runs.parent_run_id is
  'S5a (PRO-303). The run this one continues (lineage_kind = continuation) or re-checks (lineage_kind = rescore). Null for a lineage root.';
comment on column app.sourcing_runs.lineage_root_run_id is
  'S5a (PRO-303). The lineage''s first run. Null on the root itself; readers use coalesce(lineage_root_run_id, id) to name the lineage.';
comment on column app.sourcing_runs.pool_as_of_date is
  'S5a (PRO-303). The UTC date the pool was compiled for. A continuation inherits its parent''s date rather than today''s, so its cursor keeps describing the same query; claim_sourcing_run_page returns it and the scan worker falls back to today when it is null (every run from before this migration).';
comment on column app.sourcing_runs.carried_result_count is
  'S5a (PRO-303). A continuation''s snapshot of its parent''s own sourcing_run_results row count at request time -- the whole lineage''s cumulative total, since a continuation''s own rows already include everything its parent carried.';
comment on column app.sourcing_runs.carried_requirement_pass_counts_json is
  'S5a (PRO-303). A continuation''s snapshot of the lineage''s per-requirement pass counts at request time (the parent''s own carried total merged with its own persisted pages), so load_sourcing_workspace need not walk the whole lineage on every read.';

-- A failed child can be retried, so only a queued/running/completed child
-- blocks a second one; the lineage stays linear.
create unique index sourcing_runs_one_child_per_parent_idx
  on app.sourcing_runs (parent_run_id)
  where parent_run_id is not null
    and status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'completed'::app.run_status
    );

create index sourcing_runs_lineage_root_idx
  on app.sourcing_runs (lineage_root_run_id)
  where lineage_root_run_id is not null;

-- ---------------------------------------------------------------------------
-- 2. app.sourcing_run_results: carry-forward provenance.
-- ---------------------------------------------------------------------------

alter table app.sourcing_run_results
  add column carried_from_result_id uuid
    references app.sourcing_run_results (id);

alter table app.sourcing_run_results
  add constraint sourcing_run_results_run_carried_key
    unique (sourcing_run_id, carried_from_result_id);

comment on column app.sourcing_run_results.carried_from_result_id is
  'S5a (PRO-303). The parent-run result this row carries forward (a continuation''s bulk copy) or re-checks (a rescore''s own claim/persist doors). Null for a row a run scored itself. Unique per run, so carrying is idempotent.';

-- ---------------------------------------------------------------------------
-- 3. app.sourcing_rescore_batches: worker-only, following the
--    execute-sourcing-scan-v1/company_facts_claim_job job-fenced shape --
--    no per-batch claim token, since the calling rescore-sourcing-run-v1
--    job's own claim_token/lease already fences every door below.
-- ---------------------------------------------------------------------------

create table app.sourcing_rescore_batches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null references app.sourcing_runs (id) on delete restrict,
  batch_index integer not null check (batch_index >= 0),
  status text not null default 'claimed' check (status in ('claimed', 'persisted')),
  row_count integer check (row_count is null or row_count >= 0),
  not_rechecked_count integer check (not_rechecked_count is null or not_rechecked_count >= 0),
  requirement_pass_counts_json jsonb,
  claimed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint sourcing_rescore_batches_pkey primary key (id),
  constraint sourcing_rescore_batches_run_batch_key unique (sourcing_run_id, batch_index),
  constraint sourcing_rescore_batches_settlement_check check (
    (status = 'claimed' and settled_at is null and row_count is null and not_rechecked_count is null)
    or (status = 'persisted' and settled_at is not null and row_count is not null and not_rechecked_count is not null)
  ),
  constraint sourcing_rescore_batches_pass_counts_check check (
    requirement_pass_counts_json is null
    or (
      pg_catalog.jsonb_typeof(requirement_pass_counts_json) = 'array'
      and pg_catalog.octet_length(requirement_pass_counts_json::text) <= 16384
    )
  )
);

comment on table app.sourcing_rescore_batches is
  'S5a (PRO-303). One row per hundred-row batch of a checklist rescore run''s parent rows. Worker-only; fenced by rescore-sourcing-run-v1''s own job claim_token, following company_facts_claim_job''s shape rather than F13''s per-batch token, since rescoring has no AI retry ladder of its own.';

create index sourcing_rescore_batches_run_idx
  on app.sourcing_rescore_batches (sourcing_run_id, batch_index);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['sourcing_rescore_batches'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 4. request_sourcing_run: a new 13-argument overload carrying
--    p_parent_run_id/p_pool_as_of_date. The 11-argument signature becomes a
--    thin wrapper (null parent, today's pool date). Continuation validates
--    the parent, seeds the cursor and carries every parent row forward in
--    bulk before the job/outbox/audit writes, which are unchanged.
-- ---------------------------------------------------------------------------

create function private.request_sourcing_run_unchecked(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint,
  p_parent_run_id uuid,
  p_pool_as_of_date date
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_version_id uuid;
  company_brain_version_id uuid;
  idempotency_record app.idempotency_records%rowtype;
  strategy_record app.strategies%rowtype;
  active_run_id uuid;
  active_run_status app.run_status;
  active_run_job_id uuid;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  evaluation_job_id uuid;
  evaluation_job_status app.work_status;
  evaluation_job_last_seen_at timestamptz;
  request_hash text;
  next_run_number integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  current_version_id_for_kind uuid;
  spec_kind text;
  is_checklist boolean;
  job_type_value text;
  event_type_value text;
  event_key_prefix text;
  newest_crust_run app.sourcing_runs%rowtype;
  paged_ancestor app.sourcing_runs%rowtype;
  stored_pool_as_of_date date;
  stored_lineage_root uuid;
  carried_cursor_json jsonb;
  carried_count_value integer;
  carried_pass_counts_value jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if p_role_id is null
    or p_version_id is null
    or p_batch_size is null
    or p_batch_size not in (100, 200, 300, 400, 500)
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query) <> 'object')
    or (p_requested_match_count is not null
      and p_requested_match_count not in (25, 50, 100, 200))
    or (p_credit_cap_milli is not null
      and p_credit_cap_milli not between 1000 and 1000000)
    or p_pool_as_of_date is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  -- The freshness window only means anything for a fresh pool: a
  -- continuation always inherits its parent's own pinned date below,
  -- however old that date has become.
  if p_parent_run_id is null
    and p_pool_as_of_date not between (current_date - 1) and (current_date + 1)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, role_record.id, role_record.company_id, false,
      null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  select brain_row.current_version_id into role_brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version_id
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  select strategy_row.current_version_id into current_version_id_for_kind
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id;

  if current_version_id_for_kind is not null then
    select version_row.filters_json ->> 'kind' into spec_kind
    from app.strategy_versions as version_row
    where version_row.id = current_version_id_for_kind;
  end if;

  is_checklist := spec_kind = 'checklist';

  if p_parent_run_id is not null and not is_checklist then
    return query select 'continuation_unavailable'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  if is_checklist
    and (p_requested_match_count is null or p_credit_cap_milli is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if not is_checklist
    and (p_requested_match_count is not null or p_credit_cap_milli is not null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'versionId', p_version_id,
          'batchSize', p_batch_size,
          'providerQuery', p_provider_query,
          'requestedMatchCount', p_requested_match_count,
          'creditCapMilli', p_credit_cap_milli,
          'parentRunId', p_parent_run_id,
          'poolAsOfDate', p_pool_as_of_date
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_run:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_run:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'runNumber')::integer,
      role_record.id,
      company_record.id,
      true,
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
  for update;

  if strategy_record.id is null
    or strategy_record.latest_approved_version_id is null
    or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'not_approved'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if strategy_record.current_version_id is distinct from p_version_id
    or (p_lock_version is not null
      and strategy_record.lock_version <> p_lock_version)
  then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if p_parent_run_id is not null then
    select run_row.* into newest_crust_run
    from app.sourcing_runs as run_row
    where run_row.role_id = role_record.id
      and run_row.source = 'crust_search'::app.run_source
    order by run_row.run_number desc
    limit 1
    for update;

    if newest_crust_run.id is distinct from p_parent_run_id
      or newest_crust_run.status is distinct from 'completed'::app.run_status
      or newest_crust_run.strategy_version_id is distinct from p_version_id
    then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid;
      return;
    end if;

    select run_row.* into paged_ancestor
    from app.sourcing_runs as run_row
    where coalesce(run_row.lineage_root_run_id, run_row.id)
        = coalesce(newest_crust_run.lineage_root_run_id, newest_crust_run.id)
      and run_row.page_size is not null
    order by run_row.run_number desc
    limit 1;

    if paged_ancestor.id is null
      or paged_ancestor.stop_reason not in ('target_reached', 'credit_cap', 'page_cap')
      or newest_crust_run.provider_cursor_json ->> 'cursor' is null
      or newest_crust_run.provider_cursor_json ->> 'state'
        is distinct from 'more_available'
    then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid;
      return;
    end if;

    if p_provider_query is distinct from paged_ancestor.provider_query_json then
      return query select 'pool_changed'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid;
      return;
    end if;

    stored_pool_as_of_date := coalesce(
      newest_crust_run.pool_as_of_date, p_pool_as_of_date
    );
    stored_lineage_root := coalesce(
      newest_crust_run.lineage_root_run_id, newest_crust_run.id
    );
    carried_cursor_json := newest_crust_run.provider_cursor_json;

    select pg_catalog.count(*)::integer into carried_count_value
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = newest_crust_run.id;

    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', merged.requirement_id, 'passedCount', merged.total
        )
      ),
      '[]'::jsonb
    ) into carried_pass_counts_value
    from (
      select combined.element ->> 'id' as requirement_id,
        pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
      from (
        select pg_catalog.jsonb_array_elements(
          coalesce(
            newest_crust_run.carried_requirement_pass_counts_json, '[]'::jsonb
          )
        ) as element
        union all
        select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
        from app.sourcing_run_pages as page_row
        where page_row.sourcing_run_id = newest_crust_run.id
          and page_row.status = 'persisted'
      ) as combined
      group by combined.element ->> 'id'
    ) as merged;
  else
    stored_pool_as_of_date := p_pool_as_of_date;
    stored_lineage_root := null;
    carried_cursor_json := null;
    carried_count_value := null;
    carried_pass_counts_value := null;
  end if;

  select run_row.id, run_row.status, run_row.job_run_id, job_row.status,
    job_row.lease_expires_at, coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_run_id, active_run_status, active_run_job_id, active_job_status,
    active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = role_record.id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  for update of run_row, job_row;

  if active_run_id is not null and active_run_status = 'evaluating'::app.run_status
  then
    select job_row.id, job_row.status,
      coalesce(job_row.heartbeat_at, job_row.created_at)
    into evaluation_job_id, evaluation_job_status, evaluation_job_last_seen_at
    from app.job_runs as job_row
    where job_row.job_type = 'evaluate-sourcing-run-v1'
      and job_row.subject_id = active_run_id
    order by job_row.attempt_number desc,job_row.created_at desc,job_row.id desc
    limit 1 for update;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
      and evaluation_job_last_seen_at
        > pg_catalog.transaction_timestamp() - interval '180 seconds'
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid;
      return;
    end if;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
    then
      perform private.finalize_sourcing_run_evaluation(evaluation_job_id);
    end if;
    if exists (select 1 from app.sourcing_runs live_run where live_run.id=active_run_id
      and live_run.status='evaluating'::app.run_status) then
      return query select 'run_active'::text,null::uuid,null::uuid,
        null::integer,role_record.id,company_record.id,false,null::uuid;
      return;
    end if;
  elsif active_run_id is not null then
    if (active_job_status = 'processing'::app.work_status
        and active_job_lease_expires_at is not null
        and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
      or (active_job_status = 'pending'::app.work_status
        and active_job_last_seen_at
          > pg_catalog.transaction_timestamp() - interval '180 seconds')
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'workflow_retries_exhausted',
      claim_token = null,
      lease_expires_at = null
    where job_row.id = active_run_job_id;

    update app.sourcing_runs as run_row
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = 'workflow_retries_exhausted'
    where run_row.id = active_run_id;
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = role_record.id;

  if is_checklist then
    job_type_value := 'execute-sourcing-scan-v1';
    event_type_value := 'provena/sourcing-scan.requested.v1';
    event_key_prefix := 'sourcing-scan.requested.v1:';
  else
    job_type_value := 'execute-sourcing-run-v1';
    event_type_value := 'provena/sourcing-run.requested.v1';
    event_key_prefix := 'sourcing-run.requested.v1:';
  end if;

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, job_type_value, 'bulk', 'sourcing_run', new_run_id,
    'pending'::app.work_status, 1, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, provider_cursor_json, requested_by_member_id,
    job_run_id, correlation_id, requested_match_count, page_size,
    credit_cap_milli, parent_run_id, lineage_kind, lineage_root_run_id,
    pool_as_of_date, carried_result_count, carried_requirement_pass_counts_json
  ) values (
    new_run_id, role_record.id, next_run_number, 'crust_search'::app.run_source,
    p_version_id, role_brain_version_id, company_brain_version_id,
    case when is_checklist then 100 else p_batch_size end,
    'queued'::app.run_status, p_provider_query, carried_cursor_json,
    p_actor_member_id, new_job_id, p_correlation_id,
    p_requested_match_count,
    case when is_checklist then 100 else null end,
    p_credit_cap_milli, p_parent_run_id,
    case when p_parent_run_id is not null then 'continuation' else null end,
    stored_lineage_root, stored_pool_as_of_date, carried_count_value,
    carried_pass_counts_value
  );

  if p_parent_run_id is not null then
    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, is_net_new,
      eligibility, exclusion_reason, review_disposition,
      contact_safety_check_id, created_at, match_score,
      match_rank, signal_scores_json, band, carried_from_result_id
    )
    select
      pg_catalog.gen_random_uuid(), new_run_id, parent_row.role_id,
      parent_row.strategy_version_id, parent_row.person_id,
      parent_row.candidacy_id, parent_row.profile_snapshot_id,
      -- Offset out of the child's own page range: persist_sourcing_run_chunk
      -- skips any (sourcing_run_id, provider_rank) that already exists, and a
      -- scan page never ranks past 10 x 100, so an unshifted carried rank
      -- would silently drop the child's first freshly scanned people.
      case when parent_row.provider_rank is null then null
        else parent_row.provider_rank + 1000000 end,
      false, parent_row.eligibility,
      parent_row.exclusion_reason, parent_row.review_disposition,
      parent_row.contact_safety_check_id, pg_catalog.transaction_timestamp(),
      parent_row.match_score,
      case when parent_row.match_rank is null then null
        else parent_row.match_rank + 2000000 end,
      parent_row.signal_scores_json, parent_row.band, parent_row.id
    from app.sourcing_run_results as parent_row
    where parent_row.sourcing_run_id = p_parent_run_id;

    insert into app.candidate_evaluations (
      id, sourcing_run_result_id, role_id, person_id, candidacy_id,
      strategy_version_id, profile_snapshot_id, ai_run_id, score, tier,
      ranking_reason, thresholds_version, evaluation_kind,
      checklist_evidence_json
    )
    select
      pg_catalog.gen_random_uuid(), carried_result.id, carried_result.role_id,
      carried_result.person_id, carried_result.candidacy_id,
      carried_result.strategy_version_id, carried_result.profile_snapshot_id,
      null, parent_evaluation.score, parent_evaluation.tier,
      parent_evaluation.ranking_reason, parent_evaluation.thresholds_version,
      parent_evaluation.evaluation_kind, parent_evaluation.checklist_evidence_json
    from app.sourcing_run_results as carried_result
    join app.candidate_evaluations as parent_evaluation
      on parent_evaluation.sourcing_run_result_id = carried_result.carried_from_result_id
    where carried_result.sourcing_run_id = new_run_id
      and parent_evaluation.evaluation_kind = 'checklist';
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    event_type_value,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    event_key_prefix || new_job_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.run_requested', 'sourcing_run', new_run_id, 'member'::app.actor_kind,
    p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id, 'jobId', new_job_id,
      'batchSize', p_batch_size, 'runNumber', next_run_number,
      'requestedMatchCount', p_requested_match_count,
      'creditCapMilli', p_credit_cap_milli,
      'parentRunId', p_parent_run_id, 'poolAsOfDate', stored_pool_as_of_date
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'sourcing_run',
    resource_id = new_run_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id, 'runNumber', next_run_number
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_run_id, new_job_id, next_run_number,
    role_record.id, company_record.id, false, new_outbox_id;
end
$function$;

comment on function private.request_sourcing_run_unchecked(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint,
  uuid, date
) is
  'S5a (PRO-303): the 13-arg checklist- and lineage-aware request door. p_parent_run_id/p_pool_as_of_date null means a fresh root run. A continuation (p_parent_run_id set) validates the parent is the Role''s newest completed crust_search run with a more_available cursor whose lineage''s newest paged ancestor stopped target_reached/credit_cap/page_cap, refuses pool_changed on a byte-different provider query, inherits the parent''s pool_as_of_date and cursor, and bulk-carries every parent result row and checklist evaluation forward before the job/outbox/audit writes below, which are unchanged from the 11-arg door.';

-- Rolling-compatibility 11-arg signature: a fresh root run, today's pool date.
create or replace function private.request_sourcing_run_unchecked(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.request_sourcing_run_unchecked(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, p_requested_match_count, p_credit_cap_milli,
    null::uuid, current_date
  );
$function$;

comment on function private.request_sourcing_run_unchecked(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint
) is
  'Rolling-compatibility 11-arg signature: thin wrapper over the 13-arg door with a null parent and today''s pool date.';

revoke all privileges on function
  private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date),
  private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- The checked 13-arg door: same Role/Company admission the 11-arg checked
-- door already performs, then delegates to the 13-arg unchecked door.
create function private.request_sourcing_run(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_version_id uuid, p_lock_version bigint, p_batch_size integer,
  p_provider_query jsonb, p_idempotency_key text, p_correlation_id uuid,
  p_requested_match_count integer, p_credit_cap_milli bigint,
  p_parent_run_id uuid, p_pool_as_of_date date
)
returns table(outcome text,run_id uuid,job_id uuid,run_number integer,
  role_id uuid,company_id uuid,was_replayed boolean,outbox_event_id uuid)
language plpgsql volatile security definer set search_path = ''
as $function$
declare role_record app.roles%rowtype; company_record app.companies%rowtype;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,null::integer,
      null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if p_role_id is null or p_version_id is null or p_batch_size is null
    or p_batch_size not in (100,200,300,400,500) or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key)='' or pg_catalog.length(p_idempotency_key)>200
    or p_correlation_id is null or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query)<>'object')
    or (p_requested_match_count is not null and p_requested_match_count not in (25,50,100,200))
    or (p_credit_cap_milli is not null and p_credit_cap_milli not between 1000 and 1000000)
    or p_pool_as_of_date is null
  then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date);
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is not null then
    select c.* into company_record from app.companies c
      where c.id=role_record.company_id for share;
    select r.* into role_record from app.roles r
      where r.id=p_role_id and r.company_id=company_record.id for share;
  end if;
  if company_record.status is distinct from 'active'::app.company_status then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date);
    return;
  end if;
  if role_record.id is not null and role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_locked'::text,null::uuid,null::uuid,null::integer,
      role_record.id,role_record.company_id,false,null::uuid;
    return;
  end if;
  return query select * from private.request_sourcing_run_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
    p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
    p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date);
end
$function$;

comment on function private.request_sourcing_run(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint,
  uuid, date
) is
  'S5a (PRO-303): the checked 13-arg request door for a checklist scan, continuation or legacy run.';

-- Rolling-compatibility 11-arg signature: a fresh root run, today's pool date.
create or replace function private.request_sourcing_run(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_version_id uuid, p_lock_version bigint, p_batch_size integer,
  p_provider_query jsonb, p_idempotency_key text, p_correlation_id uuid,
  p_requested_match_count integer, p_credit_cap_milli bigint
)
returns table(outcome text,run_id uuid,job_id uuid,run_number integer,
  role_id uuid,company_id uuid,was_replayed boolean,outbox_event_id uuid)
language sql volatile security definer set search_path = ''
as $function$
  select * from private.request_sourcing_run(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, p_requested_match_count, p_credit_cap_milli,
    null::uuid, current_date
  );
$function$;

comment on function private.request_sourcing_run(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint
) is
  'Rolling-compatibility 11-arg signature: thin wrapper over the 13-arg door with a null parent and today''s pool date.';

revoke all privileges on function
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date),
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date),
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint)
to provena_web;

-- ---------------------------------------------------------------------------
-- 5. claim_sourcing_run_page: unchanged signature, widened to return
--    pool_as_of_date so the scan worker compiles a continuation's pages at
--    the pinned date rather than today. Only the two 'page' outcomes carry a
--    real value; every other outcome returns null (the worker never
--    compiles anything on those paths).
-- ---------------------------------------------------------------------------

-- A CREATE OR REPLACE cannot widen a RETURNS TABLE shape; drop first,
-- matching load_sourcing_run_results_page's own precedent.
drop function private.claim_sourcing_run_page(uuid, integer);

create function private.claim_sourcing_run_page(
  p_job_id uuid,
  p_page_ordinal integer
)
returns table (
  outcome text,
  job_id uuid,
  run_id uuid,
  role_id uuid,
  company_id uuid,
  page_id uuid,
  page_ordinal integer,
  page_size smallint,
  cursor_in text,
  spec_json jsonb,
  claim_token uuid,
  lease_expires_at timestamptz,
  stop_reason text,
  next_eligible_at timestamptz,
  pool_as_of_date date
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  page_record app.sourcing_run_pages%rowtype;
  previous_page app.sourcing_run_pages%rowtype;
  version_record app.strategy_versions%rowtype;
  max_ordinal_value integer;
  new_claim_token uuid;
  new_lease_expires_at timestamptz;
  new_page_id uuid;
  admission jsonb;
  gate_next_eligible_at timestamptz;
  computed_stop_reason text;
  price_value bigint;
  unknown_pages integer;
  known_sum bigint;
  total_credits bigint;
  effect_key text;
  effect_result record;
begin
  if p_job_id is null or p_page_ordinal is null or p_page_ordinal <= 0 then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz,
      null::date;
    return;
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'execute-sourcing-scan-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, p_job_id, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz,
      null::date;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'already_settled'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null
    or run_record.status not in ('queued'::app.run_status, 'running'::app.run_status)
  then
    return query select 'already_settled'::text, job_record.id,
      run_record.id, null::uuid, null::uuid, null::uuid, null::integer,
      null::smallint, null::text, null::jsonb, null::uuid, null::timestamptz,
      null::text, null::timestamptz, null::date;
    return;
  end if;

  select c.* into company_record from app.companies c
    join app.roles r on r.company_id = c.id where r.id = run_record.role_id
    for share of c;
  select r.* into role_record from app.roles r
    where r.id = run_record.role_id and r.company_id = company_record.id
    for share;

  if role_record.status is distinct from 'active'::app.role_status
    or company_record.status is distinct from 'active'::app.company_status
  then
    if job_record.status in ('pending'::app.work_status, 'processing'::app.work_status)
      and run_record.status in ('queued'::app.run_status, 'running'::app.run_status)
    then
      perform private.settle_sourcing_run_failed(
        job_record.id, run_record.id, 'role_inactive', run_record.credits_used_milli
      );
    end if;
    return query select 'role_inactive'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date;
    return;
  end if;

  if run_record.status = 'queued'::app.run_status then
    if p_page_ordinal <> 1 then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'processing'::app.work_status,
      started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null,
      execution_attempt_count = job_row.execution_attempt_count + 1
    where job_row.id = job_record.id;

    update app.sourcing_runs as run_row
    set status = 'running'::app.run_status,
      started_at = coalesce(run_row.started_at, pg_catalog.transaction_timestamp())
    where run_row.id = run_record.id;

    job_record.status := 'processing'::app.work_status;
    run_record.status := 'running'::app.run_status;
  end if;

  select coalesce(pg_catalog.max(page_row.page_ordinal), 0)
  into max_ordinal_value
  from app.sourcing_run_pages as page_row
  where page_row.sourcing_run_id = run_record.id;

  if p_page_ordinal <= max_ordinal_value then
    select page_row.* into page_record
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.page_ordinal = p_page_ordinal
    for update;

    if page_record.id is null then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date;
      return;
    end if;

    if page_record.status = 'persisted' then
      return query select 'already_persisted'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date;
      return;
    end if;

    if page_record.status in ('failed', 'ambiguous') then
      return query select 'already_settled'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date;
      return;
    end if;

    effect_key := 'v1|sourcing_scan_page|' || page_record.id::text;

    if page_record.status = 'dispatched' then
      perform private.mark_provider_effect_ambiguous(
        'provider_effect:crust', effect_key, 'worker_lost'
      );
      select sum(known.credits_used_milli) into known_sum
      from app.sourcing_run_pages as known
      where known.sourcing_run_id = run_record.id and known.status = 'persisted';
      total_credits := case
        when known_sum is null and run_record.credits_used_milli is null then null
        else coalesce(known_sum, run_record.credits_used_milli, 0)
      end;
      update app.sourcing_run_pages
      set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
        failure_code = 'sourcing_search_outcome_unknown'
      where id = page_record.id;
      perform private.settle_sourcing_run_failed(
        job_record.id, run_record.id, 'sourcing_search_outcome_unknown', total_credits
      );
      update app.sourcing_runs set stop_reason = 'failed' where id = run_record.id;
      return query select 'ambiguous'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, page_record.id, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date;
      return;
    end if;

    -- page_record.status = 'claimed': a crash between claim and dispatch.
    -- The page row is the authority, not the provider effect's own lease --
    -- claim_provider_effect is never called again.
    new_claim_token := pg_catalog.gen_random_uuid();
    new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
    update app.job_runs
    set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where id = job_record.id;

    select version_row.* into version_record
    from app.strategy_versions as version_row
    where version_row.id = run_record.strategy_version_id;

    return query select 'page'::text, job_record.id, run_record.id,
      run_record.role_id, role_record.company_id, page_record.id,
      page_record.page_ordinal, run_record.page_size, page_record.cursor_in,
      version_record.filters_json, new_claim_token, new_lease_expires_at,
      null::text, null::timestamptz, run_record.pool_as_of_date;
    return;
  end if;

  if p_page_ordinal <> max_ordinal_value + 1 then
    return query select 'not_found'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date;
    return;
  end if;

  -- A fresh next page. Stop decisions in order: target reached, pool
  -- exhausted, page cap, credit cap.
  computed_stop_reason := null;

  if run_record.match_count is not null
    and run_record.requested_match_count is not null
    and run_record.match_count >= run_record.requested_match_count
  then
    computed_stop_reason := 'target_reached';
  end if;

  if computed_stop_reason is null and max_ordinal_value > 0 then
    select page_row.* into previous_page
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.page_ordinal = max_ordinal_value;
    if previous_page.cursor_state in ('provider_exhausted', 'unreported')
      or coalesce(previous_page.returned_count, 0) < run_record.page_size
    then
      computed_stop_reason := 'pool_exhausted';
    end if;
  end if;

  -- The page cap: ten pages of one hundred profiles each is ~1,000
  -- profiles, approximately the 30-credit default cap at the observed
  -- 0.03 credits/result rate (plan §12). The backstop when x-credits-used
  -- is missing.
  if computed_stop_reason is null and p_page_ordinal > 10 then
    computed_stop_reason := 'page_cap';
  end if;

  if computed_stop_reason is null then
    select
      greatest(
        coalesce(pg_catalog.max(page_row.credits_used_milli), 0),
        run_record.page_size::bigint * 30
      ),
      pg_catalog.count(*) filter (where page_row.credits_used_milli is null)
    into price_value, unknown_pages
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.status = 'persisted';

    if price_value is null or price_value = 0 then
      price_value := run_record.page_size::bigint * 30;
    end if;
    unknown_pages := coalesce(unknown_pages, 0);

    if coalesce(run_record.credits_used_milli, 0)
      + coalesce(run_record.company_credits_used_milli, 0)
      + unknown_pages::bigint * price_value + price_value
      > run_record.credit_cap_milli
    then
      computed_stop_reason := 'credit_cap';
    end if;
  end if;

  if computed_stop_reason is not null then
    new_claim_token := pg_catalog.gen_random_uuid();
    new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
    update app.job_runs
    set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where id = job_record.id;
    return query select 'stop'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, new_claim_token, new_lease_expires_at,
      computed_stop_reason, null::timestamptz, null::date;
    return;
  end if;

  new_page_id := pg_catalog.gen_random_uuid();

  admission := private.admit_crust_token_rate(new_page_id, 'search', 30, true);
  if admission ->> 'outcome' <> 'admitted' then
    gate_next_eligible_at := private.crust_discovery_timestamp(
      admission -> 'nextEligibleAt'
    );
    if gate_next_eligible_at is null then
      gate_next_eligible_at := pg_catalog.transaction_timestamp() + interval '2 minutes';
    end if;
    return query select 'waiting'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      gate_next_eligible_at, null::date;
    return;
  end if;

  insert into app.sourcing_run_pages (
    id, sourcing_run_id, page_ordinal, cursor_in, status
  ) values (
    new_page_id, run_record.id, p_page_ordinal,
    run_record.provider_cursor_json ->> 'cursor', 'claimed'
  );

  effect_key := 'v1|sourcing_scan_page|' || new_page_id::text;
  select * into effect_result
  from private.claim_provider_effect(
    'provider_effect:crust', effect_key, effect_key, 180
  );
  if effect_result.outcome <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'Sourcing scan page effect admission unavailable.';
  end if;

  new_claim_token := pg_catalog.gen_random_uuid();
  new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
  update app.job_runs
  set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where id = job_record.id;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  return query select 'page'::text, job_record.id, run_record.id,
    run_record.role_id, role_record.company_id, new_page_id, p_page_ordinal,
    run_record.page_size,
    run_record.provider_cursor_json ->> 'cursor', version_record.filters_json,
    new_claim_token, new_lease_expires_at, null::text, null::timestamptz,
    run_record.pool_as_of_date;
end
$function$;

comment on function private.claim_sourcing_run_page(uuid, integer) is
  'Worker-only. Claims, resumes or stops a checklist scan''s next page. Resume matrix: a claimed page is re-fenced and returned again; a dispatched page is settled ambiguous and the run failed; a persisted page reads already_persisted. A fresh page checks the stop decisions (target reached, pool exhausted, page cap, credit cap) before the token-rate gate, which may return waiting rather than failing the run. S5a (PRO-303): returns pool_as_of_date on a page claim so a continuation compiles at its inherited date rather than today; every other outcome returns null.';

grant execute on function
  private.claim_sourcing_run_page(uuid, integer)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 6. complete_sourcing_run_unchecked (6-arg, paged completion): syncs a
--    carried row's review_disposition from its still-live parent row and
--    advances candidacies.latest_evaluation_id for a carried checklist
--    evaluation under the existing newer-run_number rule, before the
--    existing whole-run re-rank (which already covers carried rows, since
--    they share this run's sourcing_run_id).
-- ---------------------------------------------------------------------------

create or replace function private.complete_sourcing_run_unchecked(
  p_job_id uuid,
  p_claim_token uuid,
  p_returned_count integer,
  p_quarantined_count integer,
  p_credits_used_milli bigint,
  p_stop_reason text
)
returns table (
  outcome text,
  run_id uuid,
  net_new_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  computed_net_new_count integer;
begin
  if p_stop_reason is null
    or p_stop_reason not in ('target_reached', 'pool_exhausted', 'credit_cap', 'page_cap')
  then
    raise exception using errcode = '22023',
      message = 'Sourcing scan completion requires a valid stop reason.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    select run_row.id, run_row.net_new_count into run_record.id, computed_net_new_count
    from app.sourcing_runs as run_row
    where run_row.job_run_id = job_record.id;
    return query select 'replayed'::text, run_record.id, computed_net_new_count;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::uuid, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status
    or job_record.status <> 'processing'::app.work_status
    or run_record.page_size is null
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  if exists (
    select 1 from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.status in ('claimed', 'dispatched')
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing scan has an unsettled page.';
  end if;

  -- S5a (PRO-303): a carried row's disposition follows its parent's current
  -- one, so a decision made on the parent while this child scanned is kept.
  if run_record.parent_run_id is not null then
    update app.sourcing_run_results as child_row
    set review_disposition = parent_row.review_disposition
    from app.sourcing_run_results as parent_row
    where child_row.sourcing_run_id = run_record.id
      and child_row.carried_from_result_id = parent_row.id
      and child_row.review_disposition is distinct from parent_row.review_disposition;

    -- Advance the Candidacy projection for a carried checklist evaluation,
    -- the same newer-run_number-wins rule persist_sourcing_run_chunk uses
    -- for a freshly opened one, moved here because carrying happens at
    -- request time, before this run has a run_number relationship worth
    -- comparing against.
    update app.candidacies as cand
    set current_tier = evaluation_row.tier,
      current_score = evaluation_row.score,
      current_ranking_reason = evaluation_row.ranking_reason,
      latest_evaluation_id = evaluation_row.id,
      lock_version = cand.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    from app.sourcing_run_results as child_row
    join app.candidate_evaluations as evaluation_row
      on evaluation_row.sourcing_run_result_id = child_row.id
      and evaluation_row.evaluation_kind = 'checklist'
    where child_row.sourcing_run_id = run_record.id
      and child_row.carried_from_result_id is not null
      and child_row.candidacy_id = cand.id
      and cand.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
      and (
        cand.current_profile_snapshot_id is null
        or cand.current_profile_snapshot_id = child_row.profile_snapshot_id
      )
      and not exists (
        select 1 from app.candidate_evaluations prior
        join app.sourcing_run_results prior_result
          on prior_result.id = prior.sourcing_run_result_id
        join app.sourcing_runs prior_run on prior_run.id = prior_result.sourcing_run_id
        where prior.id = cand.latest_evaluation_id
          and prior_run.run_number > run_record.run_number
      );
  end if;

  select pg_catalog.count(*)::integer into computed_net_new_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id
    and result_row.is_net_new;

  -- Run-wide re-rank over every non-hidden row, in the same order the
  -- results reader shows (match before near-miss, displayed score desc
  -- nulls last, provider_rank asc). A two-phase offset avoids colliding
  -- with sourcing_run_results_run_match_rank_key mid-update. Carried rows
  -- share this run's sourcing_run_id, so this covers them too.
  update app.sourcing_run_results as result_row
  set match_rank = match_rank + 1000000
  where result_row.sourcing_run_id = run_record.id
    and result_row.match_rank is not null;

  with ordered as (
    select result_row.id,
      pg_catalog.row_number() over (
        order by
          case result_row.band when 'match' then 1 when 'near_miss' then 2 else 3 end,
          case
            when result_row.band = 'near_miss'
              and evaluation_row.checklist_evidence_json is not null
            then pg_catalog.round(
              (result_row.match_score * coalesce(
                (evaluation_row.checklist_evidence_json ->> 'closeness')::numeric, 1
              ))::numeric, 4
            )
            else result_row.match_score
          end desc nulls last,
          result_row.provider_rank asc
      ) as new_rank
    from app.sourcing_run_results as result_row
    left join app.candidate_evaluations as evaluation_row
      on evaluation_row.sourcing_run_result_id = result_row.id
    where result_row.sourcing_run_id = run_record.id
      and result_row.eligibility <> 'filtered'
  )
  update app.sourcing_run_results as result_row
  set match_rank = ordered.new_rank
  from ordered
  where ordered.id = result_row.id;

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = null,
    lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'returnedCount', coalesce(run_record.scanned_count, 0),
      'quarantinedCount', p_quarantined_count,
      'netNewCount', computed_net_new_count,
      'stopReason', p_stop_reason
    )
  where job_row.id = job_record.id;

  update app.sourcing_runs as run_row
  set status = 'completed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    returned_count = coalesce(run_row.scanned_count, 0),
    net_new_count = computed_net_new_count,
    qualified_count = 0,
    stop_reason = p_stop_reason
  where run_row.id = run_record.id;

  return query select 'completed'::text, run_record.id, computed_net_new_count;
end
$function$;

comment on function private.complete_sourcing_run_unchecked(
  uuid, uuid, integer, integer, bigint, text
) is
  'S2 (PRO-301): completes a paged run under an exact stop reason, refusing while any page is claimed/dispatched, deriving returned_count from scanned_count and re-ranking the whole run over eligibility <> filtered. S5a (PRO-303): for a continuation, first syncs each carried row''s review_disposition from its still-live parent row and advances a carried checklist evaluation onto its Candidacy under the existing newer-run_number rule.';

-- ---------------------------------------------------------------------------
-- 7. load_unfinished_candidate_review_runs: lists only lineage tips (a
--    completed run with no completed child), so a lineage appears once per
--    Role even after a continuation or rescore supersedes it.
-- ---------------------------------------------------------------------------

create or replace function private.load_unfinished_candidate_review_runs(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_before_run_number bigint default null, p_limit integer default 10
)
returns table (outcome text, row_json jsonb, has_more boolean)
language plpgsql stable security definer set search_path=''
as $function$
declare rows_json jsonb[]; fetched integer;
begin
  if p_limit is null or p_limit not between 1 and 25 or p_before_run_number is not null and p_before_run_number < 1
  then return query select 'invalid_request',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
    where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found',null::jsonb,null::boolean; return; end if;

  with classified as (
    select sr.id run_id,sr.run_number,sr.completed_at,rr.id result_id,rr.match_rank,
      rr.review_disposition,
      coalesce(rr.eligibility='eligible' and rr.review_disposition in ('pending','skipped')
        and ca.current_pipeline_state='surfaced'::app.candidate_pipeline_state
        and private.find_person_suppression(r.company_id,rr.person_id) is null,false) actionable
    from app.sourcing_runs sr
    join app.roles r on r.id=sr.role_id
    join app.sourcing_run_results rr on rr.sourcing_run_id=sr.id and rr.role_id=sr.role_id
    left join app.candidacies ca on ca.id=rr.candidacy_id and ca.role_id=rr.role_id and ca.person_id=rr.person_id
    where sr.role_id=p_role_id and sr.source='crust_search'::app.run_source
      and sr.status='completed'::app.run_status
      and (p_before_run_number is null or sr.run_number < p_before_run_number)
      -- S5a (PRO-303): a lineage tip only -- a run with a completed
      -- continuation or rescore child is superseded and never listed.
      and not exists (
        select 1 from app.sourcing_runs child
        where child.parent_run_id=sr.id and child.status='completed'::app.run_status
      )
  ), grouped as (
    select run_id,run_number,completed_at,count(*) stored_count,
      count(*) filter(where actionable and review_disposition='pending') pending_count,
      count(*) filter(where actionable and review_disposition='skipped') skipped_count,
      count(*) filter(where review_disposition='approved') approved_count,
      count(*) filter(where review_disposition='rejected') rejected_count,
      count(*) filter(where review_disposition not in ('approved','rejected') and not actionable) unavailable_count,
      (pg_catalog.array_agg(result_id order by match_rank,result_id)
        filter(where actionable and review_disposition='pending'))[1] entry_pending,
      (pg_catalog.array_agg(result_id order by match_rank,result_id)
        filter(where actionable and review_disposition='skipped'))[1] entry_skipped
    from classified group by run_id,run_number,completed_at
  ), page as (
    select pg_catalog.jsonb_build_object(
      'runId',run_id,'runNumber',run_number,'completedAt',completed_at,
      'storedCount',stored_count,'pendingCount',pending_count,'skippedCount',skipped_count,
      'approvedCount',approved_count,'rejectedCount',rejected_count,'unavailableCount',unavailable_count,
      'entryPass',case when pending_count>0 then 'pending' else 'skipped' end,
      'entryResultId',case when pending_count>0 then entry_pending else entry_skipped end
    ) value,run_number from grouped where pending_count>0 or skipped_count>0
    order by run_number desc limit p_limit+1
  ) select pg_catalog.array_agg(value order by run_number desc),count(*) into rows_json,fetched from page;
  fetched:=coalesce(fetched,0);
  if rows_json is null then return query select 'loaded',null::jsonb,false; return; end if;
  return query select 'loaded',v,fetched>p_limit from pg_catalog.unnest(rows_json[1:p_limit]) v;
end
$function$;

comment on function private.load_unfinished_candidate_review_runs(
  uuid, uuid, uuid, bigint, integer
) is
  'S5a (PRO-303): lists only lineage tips -- a completed run with a completed continuation or rescore child is excluded, so a lineage appears once per Role.';

-- ---------------------------------------------------------------------------
-- 8. approve/reject/skip_reviewed_candidate: refuse run_superseded when the
--    named run has a completed child, so a stale tab cannot decide on a row
--    a continuation or rescore has already carried forward or re-evaluated.
--    Patched with pg_get_functiondef + replace to preserve every other byte
--    of each function, following 20260922004517's own admission-widening
--    precedent.
-- ---------------------------------------------------------------------------

do $patch_approve$
declare definition text; patched text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'::regprocedure
  ) into definition;
  patched := pg_catalog.replace(
    definition,
    E'  select sr.* into run_record from app.sourcing_runs sr\n    where sr.id=p_run_id and sr.role_id=p_role_id for share;\n  if run_record.id is not null and run_record.status=''completed''::app.run_status then',
    E'  select sr.* into run_record from app.sourcing_runs sr\n    where sr.id=p_run_id and sr.role_id=p_role_id for share;\n  if exists (\n    select 1 from app.sourcing_runs as child_run\n    where child_run.parent_run_id=p_run_id and child_run.status=''completed''::app.run_status\n  ) then\n    return query select ''run_superseded''::text,null::jsonb; return;\n  end if;\n  if run_record.id is not null and run_record.status=''completed''::app.run_status then'
  );
  if patched = definition then
    raise exception 'approve_reviewed_candidate run_record anchor drifted; update the S5a patch';
  end if;
  execute patched;
end
$patch_approve$;

do $patch_reject_skip$
declare signature regprocedure; definition text; patched text;
begin
  foreach signature in array array[
    'private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)'::regprocedure,
    'private.skip_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'::regprocedure
  ] loop
    select pg_catalog.pg_get_functiondef(signature) into definition;
    patched := pg_catalog.replace(
      definition,
      E'if run_record.source<>''crust_search''::app.run_source or run_record.status<>''completed''::app.run_status then',
      E'if exists (\n    select 1 from app.sourcing_runs as child_run\n    where child_run.parent_run_id=p_run_id and child_run.status=''completed''::app.run_status\n  ) then\n    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;\n    return query select ''run_superseded'',null::jsonb; return;\n  end if;\n  if run_record.source<>''crust_search''::app.run_source or run_record.status<>''completed''::app.run_status then'
    );
    if patched = definition then
      raise exception 'reject/skip_reviewed_candidate run_record anchor drifted for %; update the S5a patch', signature;
    end if;
    execute patched;
  end loop;
end
$patch_reject_skip$;

-- ---------------------------------------------------------------------------
-- 9. load_sourcing_workspace: latest_run_json gains lineage fields.
--    Unchanged outer signature from S4a's own drop-and-recreate
--    (20260928000000, which added the 12th latest_estimate_json column);
--    only the S5a-owned inner keys of latest_run_json are new.
-- ---------------------------------------------------------------------------

create or replace function private.load_sourcing_workspace(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
 RETURNS TABLE(outcome text, role_brain_approved boolean, strategy_id uuid, lock_version bigint, current_version_id uuid, latest_approved_version_id uuid, current_version_json jsonb, turns_json jsonb, latest_run_json jsonb, approval_json jsonb, run_active boolean, latest_estimate_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
  approval jsonb;
  active_run boolean;
  latest_run jsonb;
  latest_estimate jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', turn_row.id,
        'status', turn_row.status,
        'progressLabel', turn_row.progress_label,
        'progressDetail', turn_row.progress_detail,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'assumptions', turn_row.assumptions_json,
        'preview', turn_row.preview_json,
        'webSources', turn_row.web_sources_json,
        'questions', turn_row.questions_json,
        'answers', turn_row.answers_json,
        'estimate', turn_row.estimate_json,
        'errorCode', turn_row.error_code,
        'baseVersionId', turn_row.base_version_id,
        'resultVersionId', turn_row.result_version_id,
        'createdAt', turn_row.created_at,
        'completedAt', turn_row.completed_at
      )
      order by turn_row.created_at, turn_row.id
    ),
    '[]'::jsonb
  ) into turns
  from (
    select newest_turn.*
    from app.sourcing_chat_turns as newest_turn
    where newest_turn.role_id = p_role_id
    order by newest_turn.created_at desc, newest_turn.id desc
    limit 20
  ) as turn_row;

  active_run := exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  );

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  select pg_catalog.jsonb_build_object(
    'id', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'batchSize', run_row.requested_batch_size,
    'returnedCount', run_row.returned_count,
    'netNewCount', run_row.net_new_count,
    'failureCode', run_row.failure_code,
    'createdAt', run_row.created_at,
    'completedAt', run_row.completed_at,
    'requestedMatchCount', run_row.requested_match_count,
    'scannedCount', run_row.scanned_count,
    'matchCount', run_row.match_count,
    'nearMissCount', run_row.near_miss_count,
    'hiddenCount', run_row.hidden_count,
    'poolTotalCount', run_row.pool_total_count,
    'creditsUsedMilli', run_row.credits_used_milli,
    'companyCreditsUsedMilli', run_row.company_credits_used_milli,
    'creditCapMilli', run_row.credit_cap_milli,
    'creditsKnown', run_row.credits_used_milli is not null,
    'stopReason', run_row.stop_reason,
    'pageCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_pages as page_row
      where page_row.sourcing_run_id = run_row.id
    ),
    'strategyVersionId', run_row.strategy_version_id,
    -- S5a (PRO-303): lineage identity and progress.
    'lineageKind', run_row.lineage_kind,
    'parentRunId', run_row.parent_run_id,
    'lineageScanPoolAsOfDate', run_row.pool_as_of_date,
    'lineageScanVersionId', run_row.strategy_version_id,
    'resultMatchCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'match'
    ),
    'resultNearMissCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'near_miss'
    ),
    'recheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.row_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'notRecheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.not_rechecked_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'requirementPassCounts', case
      when run_row.lineage_kind = 'rescore' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_rescore_batches as batch_row,
            pg_catalog.jsonb_array_elements(batch_row.requirement_pass_counts_json) as element
          where batch_row.sourcing_run_id = run_row.id
            and batch_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      when run_row.lineage_kind = 'continuation' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select combined.element ->> 'id' as requirement_id,
            pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
          from (
            select pg_catalog.jsonb_array_elements(
              coalesce(run_row.carried_requirement_pass_counts_json, '[]'::jsonb)
            ) as element
            union all
            select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
            from app.sourcing_run_pages as page_row
            where page_row.sourcing_run_id = run_row.id
              and page_row.status = 'persisted'
          ) as combined
          group by combined.element ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      else coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_run_pages as page_row,
            pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
          where page_row.sourcing_run_id = run_row.id
            and page_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
    end,
    'findMore', pg_catalog.jsonb_build_object(
      'available', (
        run_row.status = 'completed'::app.run_status
        and run_row.source = 'crust_search'::app.run_source
        and run_row.provider_cursor_json ->> 'cursor' is not null
        and run_row.provider_cursor_json ->> 'state' = 'more_available'
        and strategy_record.latest_approved_version_id is not null
        and strategy_record.latest_approved_version_id = strategy_record.current_version_id
        and run_row.strategy_version_id = strategy_record.current_version_id
      ),
      'reason', case
        when run_row.status is distinct from 'completed'::app.run_status then 'not_completed'
        when run_row.source is distinct from 'crust_search'::app.run_source then 'no_cursor'
        when run_row.provider_cursor_json ->> 'cursor' is null then 'no_cursor'
        when run_row.provider_cursor_json ->> 'state' is distinct from 'more_available' then 'pool_exhausted'
        when strategy_record.latest_approved_version_id is null
          or strategy_record.latest_approved_version_id is distinct from strategy_record.current_version_id
          then 'not_approved'
        when run_row.strategy_version_id is distinct from strategy_record.current_version_id
          then 'pool_changed_possible'
        else 'none'
      end
    )
  ) into latest_run
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc
  limit 1;

  -- S4 (PRO-304): the newest estimate whose turn produced the current
  -- version, or whose unchanged turn was based on it.
  if strategy_record.current_version_id is not null then
    select estimate_row.estimate_json into latest_estimate
    from app.sourcing_chat_turns as estimate_row
    where estimate_row.role_id = p_role_id
      and estimate_row.estimate_json is not null
      and (
        estimate_row.result_version_id = strategy_record.current_version_id
        or (
          estimate_row.result_version_id is null
          and estimate_row.base_version_id = strategy_record.current_version_id
        )
      )
    order by estimate_row.created_at desc, estimate_row.id desc
    limit 1;
  end if;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, latest_run,
      null::jsonb, active_run, latest_estimate;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source::text,
    'spec', version_row.filters_json,
    'filtersDisplayText', version_row.filters_display_text,
    'criteriaDisplayText', version_row.criteria_display_text,
    'changeReason', version_row.change_reason,
    'createdAt', version_row.created_at,
    'createdByName', author_row.display_name
  ) into current_version
  from app.strategy_versions as version_row
  left join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;

  if strategy_record.latest_approved_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', approved_version_row.id,
      'versionNumber', approved_version_row.version_number,
      'approvedAt', approval_row.approved_at,
      'approvedByName', approver_row.display_name
    ) into approval
    from app.strategy_versions as approved_version_row
    join app.strategy_approvals as approval_row
      on approval_row.strategy_version_id = approved_version_row.id
    left join app.members as approver_row
      on approver_row.id = approval_row.approved_by_member_id
    where approved_version_row.id = strategy_record.latest_approved_version_id
      and approved_version_row.strategy_id = strategy_record.id;
  end if;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    latest_run, approval, active_run, latest_estimate;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'The Sourcing tab''s read. S2 widens latest_run_json with scan progress and per-requirement pass counts. S3 follow-up adds companyCreditsUsedMilli. S4 widens each turn with questions/answers/estimate and adds latest_estimate_json. S5a (PRO-303) adds lineageKind/parentRunId/lineageScanPoolAsOfDate/lineageScanVersionId, lineage-wide resultMatchCount/resultNearMissCount, rescore-only recheckedCount/notRecheckedCount, a lineage-aware requirementPassCounts (carried snapshot plus own pages for a continuation, own batches for a rescore) and findMore{available,reason} -- a best-effort hint; the request door''s own checks are authoritative, in particular for pool_changed.';

grant execute on function
  private.load_sourcing_workspace(uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 10. save_sourcing_checklist_tuning: the CPL-facing tuning save. Reuses
--     save_sourcing_strategy_edit's own compare-and-swap and version-append
--     logic by calling it, then requests a rescore in the same transaction
--     when the Role's newest completed run is a checklist lineage.
--     request_sourcing_checklist_rescore is its internal helper, granted to
--     no runtime role, following request_campaign_copy_draft_for_role's
--     shape: one door decides, everything it needs lives in the function it
--     calls.
-- ---------------------------------------------------------------------------

create function private.request_sourcing_checklist_rescore(
  p_actor_member_id uuid,
  p_role_id uuid,
  p_company_id uuid,
  p_parent_run_id uuid,
  p_version_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, run_id uuid, job_id uuid, run_number integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  parent_record app.sourcing_runs%rowtype;
  next_run_number integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  select run_row.* into parent_record
  from app.sourcing_runs as run_row
  where run_row.id = p_parent_run_id and run_row.role_id = p_role_id
  for share;

  if parent_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::integer;
    return;
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id;

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, 'rescore-sourcing-run-v1', 'bulk', 'sourcing_run', new_run_id,
    'pending'::app.work_status, 1,
    'sourcing.checklist_tuning:' || new_run_id::text,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', p_role_id,
      'companyId', p_company_id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, provider_cursor_json, requested_by_member_id,
    job_run_id, correlation_id, parent_run_id, lineage_kind,
    lineage_root_run_id, pool_as_of_date
  ) values (
    new_run_id, p_role_id, next_run_number, 'crust_search'::app.run_source,
    p_version_id, parent_record.role_brain_version_id,
    parent_record.company_brain_version_id, 100, 'queued'::app.run_status,
    parent_record.provider_query_json, parent_record.provider_cursor_json,
    p_actor_member_id, new_job_id, p_correlation_id, p_parent_run_id,
    'rescore', coalesce(parent_record.lineage_root_run_id, parent_record.id),
    parent_record.pool_as_of_date
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    'provena/sourcing-run.rescore.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', p_company_id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    'sourcing-run.rescore.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.checklist_rescore_requested', 'sourcing_run', new_run_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id, 'jobId', new_job_id, 'runNumber', next_run_number,
      'parentRunId', p_parent_run_id, 'versionId', p_version_id
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'created'::text, new_run_id, new_job_id, next_run_number;
end
$function$;

comment on function private.request_sourcing_checklist_rescore(
  uuid, uuid, uuid, uuid, uuid, uuid
) is
  'S5a (PRO-303). Internal only, no runtime grant -- called exclusively from save_sourcing_checklist_tuning''s own transaction. Writes the rescore child run (a copy of the parent''s cursor and pool_as_of_date, requested_batch_size 100, no page_size/requested_match_count/stop_reason), its rescore-sourcing-run-v1 job and one IDs-only provena/sourcing-run.rescore.requested.v1 outbox row. Never checks strategy approval: a rescore pins the new, unapproved version and is reviewable immediately (owner decision 3).';

revoke all privileges on function
  private.request_sourcing_checklist_rescore(uuid, uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

create function private.save_sourcing_checklist_tuning(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_spec jsonb,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_change_reason text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  version_id uuid,
  version_number integer,
  lock_version bigint,
  rescore_run_id uuid,
  rescore_job_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_hash text;
  active_run_id uuid;
  active_run_status app.run_status;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  edit_outcome text;
  edit_strategy_id uuid;
  edit_version_id uuid;
  edit_version_number integer;
  edit_lock_version bigint;
  newest_completed_run app.sourcing_runs%rowtype;
  newest_run_spec_kind text;
  rescore_result record;
  computed_rescore_run_id uuid;
  computed_rescore_job_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', p_role_id,
          'expectedLockVersion', p_expected_lock_version::text,
          'expectedCurrentVersionId', p_expected_current_version_id,
          'spec', p_spec,
          'changeReason', p_change_reason
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing.checklist_tuning:' || p_role_id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::integer, null::bigint, null::uuid, null::uuid;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select 'replayed'::text, role_record.id,
        (idempotency_record.response_json ->> 'versionId')::uuid,
        null::integer, null::bigint,
        (idempotency_record.response_json ->> 'rescoreRunId')::uuid,
        (idempotency_record.response_json ->> 'rescoreJobId')::uuid;
      return;
    end if;
  end if;

  -- S5a (PRO-303) owner decision 4: refuse run_active before writing
  -- anything -- no version is saved while a search is in flight.
  select run_row.id, run_row.status, job_row.status, job_row.lease_expires_at,
    coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_run_id, active_run_status, active_job_status,
    active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  for share of run_row;

  if active_run_id is not null
    and (
      (active_job_status = 'processing'::app.work_status
        and active_job_lease_expires_at is not null
        and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
      or (active_job_status = 'pending'::app.work_status
        and active_job_last_seen_at
          > pg_catalog.transaction_timestamp() - interval '180 seconds')
      or active_run_status = 'evaluating'::app.run_status
    )
  then
    return query select 'run_active'::text, role_record.id, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing.checklist_tuning:' || p_role_id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select * into edit_outcome, edit_strategy_id, edit_version_id,
    edit_version_number, edit_lock_version
  from private.save_sourcing_strategy_edit(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_spec,
    p_filters_display_text, p_criteria_display_text, p_change_reason,
    'sourcing.checklist_tuning:' || p_idempotency_key, p_correlation_id
  );

  if edit_outcome <> 'saved' then
    delete from app.idempotency_records
    where scope = 'sourcing.checklist_tuning:' || p_role_id::text
      and idempotency_key = p_idempotency_key;
    return query select edit_outcome, edit_strategy_id, edit_version_id,
      edit_version_number, edit_lock_version, null::uuid, null::uuid;
    return;
  end if;

  select run_row.* into newest_completed_run
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status = 'completed'::app.run_status
  order by run_row.run_number desc
  limit 1;

  if newest_completed_run.id is not null then
    select version_row.filters_json ->> 'kind' into newest_run_spec_kind
    from app.strategy_versions as version_row
    where version_row.id = newest_completed_run.strategy_version_id;
  end if;

  if newest_completed_run.id is not null and newest_run_spec_kind = 'checklist' then
    select * into rescore_result
    from private.request_sourcing_checklist_rescore(
      p_actor_member_id, p_role_id, role_record.company_id,
      newest_completed_run.id, edit_version_id, p_correlation_id
    );
    computed_rescore_run_id := rescore_result.run_id;
    computed_rescore_job_id := rescore_result.job_id;
  end if;

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'strategy_version',
    resource_id = edit_version_id,
    response_json = pg_catalog.jsonb_build_object(
      'versionId', edit_version_id,
      'rescoreRunId', computed_rescore_run_id,
      'rescoreJobId', computed_rescore_job_id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.scope = 'sourcing.checklist_tuning:' || p_role_id::text
    and record_row.idempotency_key = p_idempotency_key;

  return query select 'saved'::text, edit_strategy_id, edit_version_id,
    edit_version_number, edit_lock_version, computed_rescore_run_id,
    computed_rescore_job_id;
end
$function$;

comment on function private.save_sourcing_checklist_tuning(
  uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid
) is
  'S5a (PRO-303). The CPL-facing tuning save (an allowance, weight or definition change): refuses run_active before writing anything, reuses save_sourcing_strategy_edit''s own compare-and-swap and version-append for the new immutable version, and, when the Role''s newest completed run belongs to a checklist lineage, requests a rescore in the same transaction through request_sourcing_checklist_rescore. Idempotency scope sourcing.checklist_tuning, replaying {versionId, rescoreRunId, rescoreJobId}.';

revoke all privileges on function
  private.save_sourcing_checklist_tuning(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.save_sourcing_checklist_tuning(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 11. Worker-only rescore doors, following company_facts_claim_job's shape:
--     the calling rescore-sourcing-run-v1 job's own claim_token/lease fences
--     every door, with no per-batch token of its own (rescoring has no AI
--     retry ladder, unlike F13's judgement batches).
-- ---------------------------------------------------------------------------

create function private.rescore_claim_job(
  p_job_id uuid,
  p_claim_token uuid
)
returns app.job_runs
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare job_record app.job_runs%rowtype;
begin
  if p_job_id is null or p_claim_token is null then
    return null;
  end if;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'rescore-sourcing-run-v1'
  for share;
  if job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
    or job_record.status <> 'processing'::app.work_status
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return null;
  end if;
  return job_record;
end
$function$;

comment on function private.rescore_claim_job(uuid, uuid) is
  'S5a (PRO-303). Worker-only, internal fence every rescore door below opens with, mirroring company_facts_claim_job -- the calling job''s own claim_token and live lease, not a per-batch token.';

revoke all privileges on function private.rescore_claim_job(uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

create function private.claim_sourcing_rescore(p_job_id uuid)
returns table (
  outcome text,
  claim_token uuid,
  run_id uuid,
  parent_run_id uuid,
  role_id uuid,
  company_id uuid,
  spec_json jsonb,
  batch_count integer,
  pool_as_of_date date
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  version_record app.strategy_versions%rowtype;
  parent_row_count integer;
  computed_batch_count integer;
  new_claim_token uuid;
  new_lease_expires_at timestamptz;
  batch_ordinal integer;
begin
  if p_job_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::jsonb, null::integer, null::date;
    return;
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'rescore-sourcing-run-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::jsonb, null::integer, null::date;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'already_settled'::text, null::uuid,
      job_record.subject_id, null::uuid, null::uuid, null::uuid, null::jsonb,
      null::integer, null::date;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null
    or run_record.lineage_kind is distinct from 'rescore'
    or run_record.parent_run_id is null
    or run_record.status not in ('queued'::app.run_status, 'running'::app.run_status)
  then
    return query select 'already_settled'::text, null::uuid, run_record.id,
      run_record.parent_run_id, run_record.role_id, null::uuid, null::jsonb,
      null::integer, run_record.pool_as_of_date;
    return;
  end if;

  select company_row.* into company_record from app.companies as company_row
    join app.roles as role_row on role_row.company_id = company_row.id
    where role_row.id = run_record.role_id for share of company_row;
  select role_row.* into role_record from app.roles as role_row
    where role_row.id = run_record.role_id
      and role_row.company_id = company_record.id for share;

  if role_record.status is distinct from 'active'::app.role_status
    or company_record.status is distinct from 'active'::app.company_status
  then
    if job_record.status in ('pending'::app.work_status, 'processing'::app.work_status) then
      update app.job_runs as job_row
      set status = 'failed'::app.work_status,
        completed_at = pg_catalog.transaction_timestamp(),
        heartbeat_at = pg_catalog.transaction_timestamp(),
        error_code = 'role_inactive', claim_token = null, lease_expires_at = null
      where job_row.id = job_record.id;
      update app.sourcing_runs as run_row
      set status = 'failed'::app.run_status,
        completed_at = pg_catalog.transaction_timestamp(),
        failure_code = 'role_inactive'
      where run_row.id = run_record.id;
    end if;
    return query select 'role_inactive'::text, null::uuid, run_record.id,
      run_record.parent_run_id, run_record.role_id, company_record.id,
      null::jsonb, null::integer, run_record.pool_as_of_date;
    return;
  end if;

  select pg_catalog.count(*)::integer into parent_row_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.parent_run_id;

  computed_batch_count := case when parent_row_count = 0 then 0
    else pg_catalog.ceil(parent_row_count::numeric / 100)::integer end;

  if run_record.status = 'queued'::app.run_status then
    update app.sourcing_runs as run_row
    set status = 'running'::app.run_status,
      started_at = coalesce(run_row.started_at, pg_catalog.transaction_timestamp())
    where run_row.id = run_record.id;
    run_record.status := 'running'::app.run_status;
  end if;

  new_claim_token := pg_catalog.gen_random_uuid();
  new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
  update app.job_runs as job_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    execution_attempt_count = job_row.execution_attempt_count + 1,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at
  where job_row.id = job_record.id;

  for batch_ordinal in 0 .. (computed_batch_count - 1) loop
    insert into app.sourcing_rescore_batches (id, sourcing_run_id, batch_index, status)
    values (pg_catalog.gen_random_uuid(), run_record.id, batch_ordinal, 'claimed')
    on conflict (sourcing_run_id, batch_index) do nothing;
  end loop;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  return query select 'claimed'::text, new_claim_token, run_record.id,
    run_record.parent_run_id, run_record.role_id, company_record.id,
    version_record.filters_json, computed_batch_count,
    run_record.pool_as_of_date;
end
$function$;

comment on function private.claim_sourcing_rescore(uuid) is
  'S5a (PRO-303). Worker-only. Moves a rescore run queued -> running, mints a fresh job claim_token/180s lease and idempotently seeds one sourcing_rescore_batches row per hundred parent rows (ordered by id), returning the pinned spec to evaluate against, the batch count to iterate and the inherited pool_as_of_date to compile at.';

revoke all privileges on function private.claim_sourcing_rescore(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;
grant execute on function private.claim_sourcing_rescore(uuid) to provena_worker;

create function private.load_sourcing_rescore_batch(
  p_job_id uuid,
  p_claim_token uuid,
  p_batch_index integer
)
returns table (
  sourcing_run_result_id uuid,
  person_id uuid,
  profile_snapshot_id uuid,
  provider_rank integer,
  profile_json jsonb,
  redacted boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  batch_record app.sourcing_rescore_batches%rowtype;
begin
  job_record := private.rescore_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    raise exception using errcode = '55000',
      message = 'Sourcing rescore claim is not live.';
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id;

  select batch_row.* into batch_record
  from app.sourcing_rescore_batches as batch_row
  where batch_row.sourcing_run_id = run_record.id
    and batch_row.batch_index = p_batch_index;

  if batch_record.id is null then
    return;
  end if;

  return query
  select parent_row.id, parent_row.person_id, parent_row.profile_snapshot_id,
    parent_row.provider_rank, snapshot_row.profile_json,
    snapshot_row.profile_redacted_at is not null
  from app.sourcing_run_results as parent_row
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = parent_row.profile_snapshot_id
    and snapshot_row.person_id = parent_row.person_id
  where parent_row.sourcing_run_id = run_record.parent_run_id
  order by parent_row.id
  offset p_batch_index * 100
  limit 100;
end
$function$;

comment on function private.load_sourcing_rescore_batch(uuid, uuid, integer) is
  'S5a (PRO-303). Worker-only, called only inside a step -- the profile content it returns never crosses a step result. One hundred parent rows per batch, ordered by id; redacted names a snapshot S1''s redaction worker has already scrubbed to {"redacted":true}, which persist_sourcing_rescore_chunk independently re-derives rather than trusting.';

revoke all privileges on function private.load_sourcing_rescore_batch(uuid, uuid, integer)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;
grant execute on function private.load_sourcing_rescore_batch(uuid, uuid, integer) to provena_worker;

create function private.persist_sourcing_rescore_chunk(
  p_job_id uuid,
  p_claim_token uuid,
  p_batch_index integer,
  p_rows jsonb,
  p_requirement_pass_counts jsonb
)
returns table (outcome text, persisted_count integer, not_rechecked_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  batch_record app.sourcing_rescore_batches%rowtype;
  row_value jsonb;
  parent_result_id_value uuid;
  parent_row app.sourcing_run_results%rowtype;
  redacted_value boolean;
  band_value text;
  match_score_value numeric(8, 4);
  signal_scores_value jsonb;
  checklist_evidence_value jsonb;
  new_result_id uuid;
  running_match_rank integer;
  lineage_root_value uuid;
  existing_candidacy_id uuid;
  is_lineage_candidacy boolean;
  candidacy_record app.candidacies%rowtype;
  suppression_id_value uuid;
  opened_outcome text;
  opened_candidacy_id uuid;
  candidacy_id_value uuid;
  eligibility_value text;
  exclusion_reason_value text;
  disposition_value text;
  new_checklist_evaluation_id uuid;
  persisted_delta integer := 0;
  not_rechecked_delta integer := 0;
begin
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array'
    or pg_catalog.jsonb_array_length(p_rows) = 0
    or pg_catalog.jsonb_array_length(p_rows) > 100
    or p_requirement_pass_counts is null
    or pg_catalog.jsonb_typeof(p_requirement_pass_counts) <> 'array'
  then
    raise exception using errcode = '22023',
      message = 'Sourcing rescore chunk must carry between one and one hundred rows and its own requirement pass counts.';
  end if;

  job_record := private.rescore_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  select batch_row.* into batch_record
  from app.sourcing_rescore_batches as batch_row
  where batch_row.sourcing_run_id = run_record.id
    and batch_row.batch_index = p_batch_index
  for update;

  if batch_record.id is null then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  if batch_record.status = 'persisted' then
    return query select 'replayed'::text, batch_record.row_count,
      batch_record.not_rechecked_count;
    return;
  end if;

  update app.job_runs as job_row
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
  where job_row.id = job_record.id;

  lineage_root_value := coalesce(run_record.lineage_root_run_id, run_record.id);

  select coalesce(pg_catalog.max(result_row.match_rank), 2000000)
  into running_match_rank
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id;

  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows)
  loop
    parent_result_id_value := (row_value ->> 'sourcingRunResultId')::uuid;

    if exists (
      select 1 from app.sourcing_run_results as existing
      where existing.sourcing_run_id = run_record.id
        and existing.carried_from_result_id = parent_result_id_value
    ) then
      continue;
    end if;

    select parent.* into parent_row
    from app.sourcing_run_results as parent
    where parent.id = parent_result_id_value
      and parent.sourcing_run_id = run_record.parent_run_id;

    if parent_row.id is null then
      raise exception using errcode = '22023',
        message = 'Sourcing rescore chunk row does not belong to this run''s parent.';
    end if;

    -- The door re-derives redaction from the snapshot itself rather than
    -- trusting the worker's claim.
    select snapshot_row.profile_redacted_at is not null into redacted_value
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.id = parent_row.profile_snapshot_id
      and snapshot_row.person_id = parent_row.person_id;

    if redacted_value then
      -- Snapshot redacted: carry as filtered, not re-checked. Only a Hidden
      -- row can have a redacted snapshot.
      new_result_id := pg_catalog.gen_random_uuid();
      insert into app.sourcing_run_results (
        id, sourcing_run_id, role_id, strategy_version_id, person_id,
        candidacy_id, profile_snapshot_id, provider_rank, match_rank,
        match_score, signal_scores_json, band, is_net_new,
        eligibility, exclusion_reason, review_disposition, created_at,
        carried_from_result_id
      ) values (
        new_result_id, run_record.id, run_record.role_id,
        run_record.strategy_version_id, parent_row.person_id,
        null, parent_row.profile_snapshot_id, parent_row.provider_rank,
        null, null, parent_row.signal_scores_json, 'hidden', false,
        'filtered', 'checklist_hidden', 'not_reviewable',
        pg_catalog.transaction_timestamp(), parent_result_id_value
      );
      persisted_delta := persisted_delta + 1;
      not_rechecked_delta := not_rechecked_delta + 1;
      continue;
    end if;

    band_value := row_value ->> 'band';
    match_score_value := (row_value ->> 'matchScore')::numeric(8, 4);
    signal_scores_value := row_value -> 'signalScores';
    checklist_evidence_value := case
      when (row_value -> 'checklistEvidence') = 'null'::jsonb then null
      else row_value -> 'checklistEvidence'
    end;

    if band_value is null or band_value not in ('match', 'near_miss', 'hidden')
      or signal_scores_value is null
      or checklist_evidence_value is null
      or pg_catalog.jsonb_typeof(checklist_evidence_value) <> 'object'
    then
      -- A null matchScore is legitimate: a checklist version with
      -- requirements but no ranking criteria bands rows without a score, and
      -- candidate_evaluations_kind_check allows a null checklist score.
      raise exception using errcode = '22023',
        message = 'Sourcing rescore chunk row is missing a required field.';
    end if;

    if band_value = 'hidden' then
      -- New band Hidden. The Candidacy and its decision stay exactly as
      -- they are; only this run's own row is written.
      new_result_id := pg_catalog.gen_random_uuid();
      insert into app.sourcing_run_results (
        id, sourcing_run_id, role_id, strategy_version_id, person_id,
        candidacy_id, profile_snapshot_id, provider_rank, match_rank,
        match_score, signal_scores_json, band, is_net_new,
        eligibility, exclusion_reason, review_disposition, created_at,
        carried_from_result_id
      ) values (
        new_result_id, run_record.id, run_record.role_id,
        run_record.strategy_version_id, parent_row.person_id,
        null, parent_row.profile_snapshot_id, parent_row.provider_rank,
        null, match_score_value, signal_scores_value, 'hidden', false,
        'filtered', 'checklist_hidden', 'not_reviewable',
        pg_catalog.transaction_timestamp(), parent_result_id_value
      );
      persisted_delta := persisted_delta + 1;
      continue;
    end if;

    running_match_rank := running_match_rank + 1;
    new_result_id := pg_catalog.gen_random_uuid();
    candidacy_id_value := null;

    select existing.id into existing_candidacy_id
    from app.candidacies as existing
    where existing.role_id = run_record.role_id
      and existing.person_id = parent_row.person_id
    for update;

    -- S5a (PRO-303) lineage membership: an eligible result with this
    -- candidacy_id exists somewhere in the same lineage root.
    is_lineage_candidacy := existing_candidacy_id is not null and exists (
      select 1
      from app.sourcing_run_results as lineage_result
      join app.sourcing_runs as lineage_run
        on lineage_run.id = lineage_result.sourcing_run_id
      where lineage_result.candidacy_id = existing_candidacy_id
        and lineage_result.eligibility = 'eligible'
        and coalesce(lineage_run.lineage_root_run_id, lineage_run.id)
          = lineage_root_value
    );

    if is_lineage_candidacy then
      select cand.* into candidacy_record
      from app.candidacies as cand
      where cand.id = existing_candidacy_id;

      disposition_value := case
        when parent_row.candidacy_id = existing_candidacy_id
          then parent_row.review_disposition
        when candidacy_record.current_pipeline_state
          = 'surfaced'::app.candidate_pipeline_state then 'pending'
        when candidacy_record.current_pipeline_state
          = 'cpl_rejected'::app.candidate_pipeline_state then 'rejected'
        else 'approved'
      end;

      eligibility_value := 'eligible';
      exclusion_reason_value := null;
      candidacy_id_value := existing_candidacy_id;
    elsif existing_candidacy_id is not null then
      eligibility_value := 'duplicate';
      exclusion_reason_value := 'existing_candidacy';
      disposition_value := 'not_reviewable';
    else
      suppression_id_value := private.find_person_suppression(
        (select role_row.company_id from app.roles as role_row
          where role_row.id = run_record.role_id),
        parent_row.person_id
      );
      if suppression_id_value is not null then
        eligibility_value := 'suppressed';
        exclusion_reason_value := 'company_suppressed';
        disposition_value := 'not_reviewable';
      else
        select opened.outcome, opened.candidacy_id
        into opened_outcome, opened_candidacy_id
        from private.open_candidacy(
          run_record.role_id, parent_row.person_id, 'system'::app.actor_kind,
          null, null, null, null, 'sourcing_run_result', new_result_id,
          pg_catalog.transaction_timestamp(), run_record.correlation_id,
          pg_catalog.jsonb_build_object(
            'schemaVersion', 1, 'sourcingRunId', run_record.id
          )
        ) as opened;

        if opened_outcome = 'opened' then
          eligibility_value := 'eligible';
          exclusion_reason_value := null;
          candidacy_id_value := opened_candidacy_id;
          disposition_value := 'pending';
        elsif opened_outcome = 'already_open' then
          eligibility_value := 'duplicate';
          exclusion_reason_value := 'existing_candidacy';
          disposition_value := 'not_reviewable';
        else
          raise exception using errcode = '23514',
            message = 'Sourcing rescore result could not open its Candidacy.';
        end if;
      end if;
    end if;

    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, match_rank,
      match_score, signal_scores_json, band, is_net_new, eligibility,
      exclusion_reason, review_disposition, created_at, carried_from_result_id
    ) values (
      new_result_id, run_record.id, run_record.role_id,
      run_record.strategy_version_id, parent_row.person_id,
      candidacy_id_value, parent_row.profile_snapshot_id,
      parent_row.provider_rank, running_match_rank, match_score_value,
      signal_scores_value, band_value, false, eligibility_value,
      exclusion_reason_value, disposition_value,
      pg_catalog.transaction_timestamp(), parent_result_id_value
    );

    new_checklist_evaluation_id := pg_catalog.gen_random_uuid();
    insert into app.candidate_evaluations (
      id, sourcing_run_result_id, role_id, person_id, candidacy_id,
      strategy_version_id, profile_snapshot_id, ai_run_id, score, tier,
      ranking_reason, thresholds_version, evaluation_kind,
      checklist_evidence_json
    ) values (
      new_checklist_evaluation_id, new_result_id, run_record.role_id,
      parent_row.person_id, candidacy_id_value, run_record.strategy_version_id,
      parent_row.profile_snapshot_id, null, match_score_value,
      case band_value when 'match' then 1 else 2 end,
      case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
      1, 'checklist', checklist_evidence_value
    );

    if candidacy_id_value is not null then
      update app.candidacies as cand
      set current_tier = case band_value when 'match' then 1 else 2 end,
        current_score = match_score_value,
        current_ranking_reason =
          case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
        latest_evaluation_id = new_checklist_evaluation_id,
        lock_version = cand.lock_version + 1,
        updated_at = pg_catalog.transaction_timestamp()
      where cand.id = candidacy_id_value
        and cand.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
        and (
          cand.current_profile_snapshot_id is null
          or cand.current_profile_snapshot_id = parent_row.profile_snapshot_id
        )
        and not exists (
          select 1 from app.candidate_evaluations prior
          join app.sourcing_run_results prior_result
            on prior_result.id = prior.sourcing_run_result_id
          join app.sourcing_runs prior_run on prior_run.id = prior_result.sourcing_run_id
          where prior.id = cand.latest_evaluation_id
            and prior_run.run_number > run_record.run_number
        );
    end if;

    persisted_delta := persisted_delta + 1;
  end loop;

  update app.sourcing_rescore_batches
  set status = 'persisted',
    row_count = persisted_delta,
    not_rechecked_count = not_rechecked_delta,
    requirement_pass_counts_json = p_requirement_pass_counts,
    settled_at = pg_catalog.transaction_timestamp()
  where id = batch_record.id;

  return query select 'persisted'::text, persisted_delta, not_rechecked_delta;
end
$function$;

comment on function private.persist_sourcing_rescore_chunk(uuid, uuid, integer, jsonb, jsonb) is
  'S5a (PRO-303). Worker-only, idempotent per (sourcing_run_id, carried_from_result_id) and on the batch row. A redacted snapshot (re-derived here, not trusted) carries as filtered/not-rechecked; a new Hidden band writes filtered leaving the Candidacy untouched; a person whose Candidacy already belongs to this lineage gets a fresh eligible row on the same candidacy_id with its disposition drawn from the parent row when linked, else from the Candidacy''s own pipeline state; otherwise the ordinary precedence applies (a non-lineage Candidacy is duplicate, then suppression, then open_candidacy), which lets a formerly Hidden person open theirs.';

revoke all privileges on function
  private.persist_sourcing_rescore_chunk(uuid, uuid, integer, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;
grant execute on function
  private.persist_sourcing_rescore_chunk(uuid, uuid, integer, jsonb, jsonb)
to provena_worker;

create function private.complete_sourcing_rescore(p_job_id uuid, p_claim_token uuid)
returns table (
  outcome text,
  run_id uuid,
  match_count integer,
  near_miss_count integer,
  hidden_count integer,
  not_rechecked_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  computed_match_count integer;
  computed_near_miss_count integer;
  computed_hidden_count integer;
  computed_scanned_count integer;
  computed_not_rechecked integer;
begin
  job_record := private.rescore_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    select job_row.* into job_record from app.job_runs as job_row where job_row.id = p_job_id;
    if job_record.status = 'succeeded'::app.work_status then
      select run_row.id, run_row.match_count, run_row.near_miss_count,
        run_row.hidden_count
      into run_record.id, computed_match_count, computed_near_miss_count,
        computed_hidden_count
      from app.sourcing_runs as run_row
      where run_row.job_run_id = job_record.id;
      select coalesce(pg_catalog.sum(batch_row.not_rechecked_count), 0)::integer
      into computed_not_rechecked
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_record.id and batch_row.status = 'persisted';
      return query select 'replayed'::text, run_record.id, computed_match_count,
        computed_near_miss_count, computed_hidden_count, computed_not_rechecked;
      return;
    end if;
    return query select 'stale'::text, null::uuid, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status then
    return query select 'stale'::text, null::uuid, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  if exists (
    select 1 from app.sourcing_rescore_batches as batch_row
    where batch_row.sourcing_run_id = run_record.id and batch_row.status = 'claimed'
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing rescore has an unsettled batch.';
  end if;

  select
    pg_catalog.count(*) filter (where result_row.band = 'match')::integer,
    pg_catalog.count(*) filter (where result_row.band = 'near_miss')::integer,
    pg_catalog.count(*) filter (where result_row.band = 'hidden')::integer,
    pg_catalog.count(*)::integer
  into computed_match_count, computed_near_miss_count, computed_hidden_count,
    computed_scanned_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id;

  select coalesce(pg_catalog.sum(batch_row.not_rechecked_count), 0)::integer
  into computed_not_rechecked
  from app.sourcing_rescore_batches as batch_row
  where batch_row.sourcing_run_id = run_record.id and batch_row.status = 'persisted';

  -- The same run-wide re-rank complete_sourcing_run_unchecked uses, over
  -- every non-hidden row (every row this run wrote is its own).
  update app.sourcing_run_results as result_row
  set match_rank = match_rank + 3000000
  where result_row.sourcing_run_id = run_record.id
    and result_row.match_rank is not null;

  with ordered as (
    select result_row.id,
      pg_catalog.row_number() over (
        order by
          case result_row.band when 'match' then 1 when 'near_miss' then 2 else 3 end,
          case
            when result_row.band = 'near_miss'
              and evaluation_row.checklist_evidence_json is not null
            then pg_catalog.round(
              (result_row.match_score * coalesce(
                (evaluation_row.checklist_evidence_json ->> 'closeness')::numeric, 1
              ))::numeric, 4
            )
            else result_row.match_score
          end desc nulls last,
          result_row.provider_rank asc
      ) as new_rank
    from app.sourcing_run_results as result_row
    left join app.candidate_evaluations as evaluation_row
      on evaluation_row.sourcing_run_result_id = result_row.id
    where result_row.sourcing_run_id = run_record.id
      and result_row.eligibility <> 'filtered'
  )
  update app.sourcing_run_results as result_row
  set match_rank = ordered.new_rank
  from ordered
  where ordered.id = result_row.id;

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null, claim_token = null, lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'matchCount', computed_match_count, 'nearMissCount', computed_near_miss_count,
      'hiddenCount', computed_hidden_count, 'notRecheckedCount', computed_not_rechecked
    )
  where job_row.id = job_record.id;

  update app.sourcing_runs as run_row
  set status = 'completed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    scanned_count = computed_scanned_count,
    match_count = computed_match_count,
    near_miss_count = computed_near_miss_count,
    hidden_count = computed_hidden_count,
    returned_count = computed_scanned_count,
    net_new_count = 0,
    qualified_count = 0,
    credits_used_milli = 0
  where run_row.id = run_record.id;

  return query select 'completed'::text, run_record.id, computed_match_count,
    computed_near_miss_count, computed_hidden_count, computed_not_rechecked;
end
$function$;

comment on function private.complete_sourcing_rescore(uuid, uuid) is
  'S5a (PRO-303). Worker-only. Refuses while any batch is claimed, derives scanned/match/near-miss/hidden and not-rechecked counts from this run''s own rows, re-ranks it exactly as complete_sourcing_run_unchecked does, sets credits_used_milli to zero and marks the run completed -- reviewable immediately even though its pinned version is unapproved (owner decision 3).';

revoke all privileges on function private.complete_sourcing_rescore(uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;
grant execute on function private.complete_sourcing_rescore(uuid, uuid) to provena_worker;

create function private.dead_letter_sourcing_rescore(
  p_job_id uuid,
  p_failure_code text default 'workflow_retries_exhausted'
)
returns table (outcome text, lease_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
begin
  if p_failure_code is null or p_failure_code not in (
    'configuration_unavailable', 'provider_authentication_failed',
    'provider_credits_exhausted', 'provider_not_entitled', 'provider_rate_limited',
    'provider_invalid_request', 'provider_unavailable', 'provider_timeout',
    'provider_response_invalid', 'sourcing_search_outcome_unknown',
    'sourcing_run_spec_invalid', 'workflow_retries_exhausted', 'role_inactive',
    'sourcing_scoring_incomplete'
  ) then
    raise exception using errcode = '22023',
      message = 'Sourcing rescore dead-letter failure code is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'rescore-sourcing-run-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.lease_expires_at;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  update app.job_runs
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_failure_code, claim_token = null, lease_expires_at = null
  where id = p_job_id;

  if run_record.id is not null
    and run_record.status in ('queued'::app.run_status, 'running'::app.run_status)
  then
    update app.sourcing_runs
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = p_failure_code
    where id = run_record.id;
  end if;

  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

comment on function private.dead_letter_sourcing_rescore(uuid, text) is
  'S5a (PRO-303). Worker-only terminal door an exhausted Inngest retry reaches through onFailure, mirroring dead_letter_sourcing_scan.';

revoke all privileges on function private.dead_letter_sourcing_rescore(uuid, text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;
grant execute on function private.dead_letter_sourcing_rescore(uuid, text) to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260929000000', '20260929000000', null);

reset search_path;
reset role;

commit;
