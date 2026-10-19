begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-449: only judge-passed candidates count toward a sourcing run's match
-- target. A scan still pauses once its provisional matches (rows awaiting
-- judgement included) reach the target, because the judge cannot run while the
-- scan does. The pause keeps stop_reason target_reached and status
-- evaluating. Finalize then either confirms it, when judged matches reach the
-- target, or re-opens the same run with a new scan job that continues from the
-- stored cursor. The page cap, credit cap and pool exhaustion bound every
-- resumed pass exactly as they bound the first.
--
-- The three functions below keep their signatures and return shapes, so
-- CREATE OR REPLACE preserves their owner and worker-only execute grants. No
-- table, grant, policy or backup classification changes. The ledger floor
-- rises because a worker that predates this revision would complete a
-- paused run target_reached on provisional matches, and an older database
-- would answer a resumed job with a state that worker cannot claim.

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
  has_awaiting_rows boolean;
  role_company_id uuid;
  evaluation_job_id uuid := pg_catalog.gen_random_uuid();
  evaluation_outbox_id uuid := pg_catalog.gen_random_uuid();
  evaluation_attempt_number integer;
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

  select exists (
    select 1 from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = run_record.id
      and result_row.eligibility = 'awaiting_judgement'
  ) into has_awaiting_rows;

  if has_awaiting_rows then
    select role_row.company_id into role_company_id
    from app.roles as role_row
    where role_row.id = run_record.role_id;

    select coalesce(pg_catalog.max(evaluation_row.attempt_number), 0) + 1
    into evaluation_attempt_number
    from app.job_runs as evaluation_row
    where evaluation_row.job_type = 'evaluate-sourcing-run-v1'
      and evaluation_row.subject_type = 'sourcing_run'
      and evaluation_row.subject_id = run_record.id;

    update app.sourcing_runs as run_row
    set status = 'evaluating'::app.run_status,
      returned_count = coalesce(run_row.scanned_count, 0),
      net_new_count = computed_net_new_count,
      qualified_count = 0,
      stop_reason = p_stop_reason
    where run_row.id = run_record.id;

    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id
    ) values (
      evaluation_job_id, 'evaluate-sourcing-run-v1', 'bulk', 'sourcing_run',
      run_record.id, 'pending'::app.work_status, evaluation_attempt_number,
      run_record.id::text,
      pg_catalog.jsonb_build_object(
        'sourcingRunId', run_record.id, 'roleId', run_record.role_id,
        'companyId', role_company_id
      ),
      run_record.correlation_id
    );

    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      evaluation_outbox_id, 'sourcing_run', run_record.id,
      'provena/sourcing-run.evaluation.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', run_record.correlation_id,
        'causationId', null,
        'outboxEventId', evaluation_outbox_id,
        'companyId', role_company_id,
        'roleId', run_record.role_id,
        'candidacyId', null,
        'recordId', evaluation_job_id
      ),
      1,
      'sourcing-run.evaluation.requested.v1:' || evaluation_job_id::text,
      run_record.correlation_id
    )
    on conflict (idempotency_key) do nothing;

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

    return query select 'evaluating'::text, run_record.id, computed_net_new_count;
    return;
  end if;

  -- Run-wide re-rank over every non-hidden row, in the same order the
  -- results reader shows (match before near-miss, displayed score desc
  -- nulls last, provider_rank asc). Carried rows share this run's
  -- sourcing_run_id, so this covers them too.
  perform private.rank_checklist_run_results(run_record.id);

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

comment on function private.complete_sourcing_run_unchecked(uuid, uuid, integer, integer, bigint, text) is
  'S5a (PRO-303). Worker-only, the paged (checklist scan) completion, refusing while any page is unsettled. S6 (PRO-305): any awaiting_judgement row moves the run to evaluating instead of completing outright, appending the evaluation job/outbox row exactly like the 5-arg door. PRO-449: the appended evaluation job takes the next attempt number for the run, because a scan re-opened after judgement pauses and appends again.';

create or replace function private.claim_sourcing_run_page(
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
  pool_as_of_date date,
  remaining_credit_milli integer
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
  headroom_value bigint;
  known_sum bigint;
  total_credits bigint;
  effect_key text;
  effect_result record;
begin
  if p_job_id is null or p_page_ordinal is null or p_page_ordinal <= 0 then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz,
      null::date, null::integer;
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
      null::date, null::integer;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'already_settled'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer;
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
      null::text, null::timestamptz, null::date, null::integer;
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
      null::timestamptz, null::date, null::integer;
    return;
  end if;

  -- A pending job is activated by its first claim. A first scan job finds
  -- its run queued; a scan job re-opened after judgement (PRO-449) finds its
  -- run already running and walks the pages the earlier job persisted.
  if job_record.status = 'pending'::app.work_status then
    if run_record.status = 'queued'::app.run_status and p_page_ordinal <> 1 then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date, null::integer;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'processing'::app.work_status,
      started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null,
      execution_attempt_count = job_row.execution_attempt_count + 1
    where job_row.id = job_record.id;

    if run_record.status = 'queued'::app.run_status then
      update app.sourcing_runs as run_row
      set status = 'running'::app.run_status,
        started_at = coalesce(run_row.started_at, pg_catalog.transaction_timestamp())
      where run_row.id = run_record.id;

      run_record.status := 'running'::app.run_status;
    end if;

    job_record.status := 'processing'::app.work_status;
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
        null::timestamptz, null::date, null::integer;
      return;
    end if;

    if page_record.status = 'persisted' then
      return query select 'already_persisted'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date, null::integer;
      return;
    end if;

    if page_record.status in ('failed', 'ambiguous') then
      return query select 'already_settled'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date, null::integer;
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
        null::timestamptz, null::date, null::integer;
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
      null::text, null::timestamptz, run_record.pool_as_of_date,
      private.sourcing_scan_remaining_credit_milli(run_record.id);
    return;
  end if;

  if p_page_ordinal <> max_ordinal_value + 1 then
    return query select 'not_found'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer;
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

  -- The page cap: forty pages of one hundred profiles each is 4,000
  -- profiles, about 120 of the 250-credit default cap at the observed
  -- 0.03 credits/result rate (PRO-320; twenty pages before). The backstop
  -- when x-credits-used is missing.
  if computed_stop_reason is null and p_page_ordinal > 40 then
    computed_stop_reason := 'page_cap';
  end if;

  select projection.price_milli, projection.headroom_milli
  into price_value, headroom_value
  from private.sourcing_scan_credit_projection(run_record.id) as projection;

  if computed_stop_reason is null and headroom_value - price_value < 0 then
    computed_stop_reason := 'credit_cap';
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
      computed_stop_reason, null::timestamptz, null::date, null::integer;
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
      gate_next_eligible_at, null::date, null::integer;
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
    run_record.pool_as_of_date,
    private.sourcing_scan_remaining_credit_milli(run_record.id);
end
$function$;

comment on function private.claim_sourcing_run_page(uuid, integer) is
  'Worker-only. Claims, resumes or stops a checklist scan''s next page. Resume matrix: a claimed page is re-fenced and returned again; a dispatched page is settled ambiguous and the run failed; a persisted page reads already_persisted. A fresh page checks the stop decisions (target reached, pool exhausted, page cap, credit cap) before the token-rate gate, which may return waiting rather than failing the run. S5a (PRO-303): returns pool_as_of_date on a page claim so a continuation compiles at its inherited date rather than today. S7 (PRO-306): both page outcomes also return remaining_credit_milli, the cap headroom before this page''s people search, which the worker subtracts this page''s own search cost from to budget company-facts spend; every other outcome returns null for both. PRO-320 (M5): the page cap is forty pages, so ordinal 41 stops on page_cap (twenty from PRO-315, ten before). PRO-449: the first claim of a pending job activates it, whether its run is still queued or already running. A scan job re-opened after judgement finds its run running and walks the pages the earlier job persisted as already_persisted before claiming the next fresh page.';

create or replace function private.finalize_sourcing_run_evaluation_unchecked(p_job_id uuid)
returns table (outcome text, run_id uuid, scored_count integer, eligible_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare job_record app.job_runs%rowtype; run_record app.sourcing_runs%rowtype;
  coverage_record record; now_value timestamptz:=pg_catalog.clock_timestamp();
  version_record app.strategy_versions%rowtype; is_checklist boolean;
  scan_job_record app.job_runs%rowtype; role_company_id uuid;
  judged_match_count integer; judged_near_miss_count integer;
  judged_hidden_count integer;
  next_scan_job_id uuid:=pg_catalog.gen_random_uuid();
  next_scan_outbox_id uuid:=pg_catalog.gen_random_uuid();
begin
  select j.* into job_record from app.job_runs j
    where j.id=p_job_id and j.job_type='evaluate-sourcing-run-v1'
      and j.subject_type='sourcing_run' for update;
  if job_record.id is null then
    return query select 'not_found'::text,null::uuid,null::integer,null::integer;
    return;
  end if;
  if job_record.status='succeeded'::app.work_status then
    return query select 'replayed'::text,job_record.subject_id,null::integer,null::integer;
    return;
  end if;
  if job_record.status in ('failed'::app.work_status,
    'dead_lettered'::app.work_status,'cancelled'::app.work_status) then
    return query select 'already_settled'::text,job_record.subject_id,
      null::integer,null::integer; return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if run_record.id is null then
    return query select 'not_found'::text,null::uuid,null::integer,null::integer;
    return;
  end if;
  if run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=run_record.id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'replayed'::text,run_record.id,null::integer,null::integer;
    return;
  end if;
  if exists (select 1 from app.sourcing_judgement_batches b
    where b.evaluation_job_id=p_job_id and b.status='processing'
      and b.lease_expires_at>now_value) then
    return query select 'busy'::text,run_record.id,null::integer,null::integer;
    return;
  end if;
  -- A claim that outlived its lease cannot write after this point. Keep its
  -- evidence and paid-attempt count, then judge coverage.
  update app.ai_runs ai set status='failed'::app.work_status,
    error_code='sourcing_profile_judgement_output_invalid',
    output_json=pg_catalog.jsonb_build_object('reason','attempt_expired'),
    output_schema_version=1,completed_at=now_value
  from app.sourcing_judgement_batches b
  where b.evaluation_job_id=p_job_id and b.status='processing'
    and b.lease_expires_at<=now_value and ai.id=b.current_ai_run_id
    and ai.status='processing'::app.work_status;
  update app.sourcing_judgement_batches b set status='exhausted',
    current_ai_run_id=null,claim_token=null,lease_expires_at=null,
    updated_at=now_value
  where b.evaluation_job_id=p_job_id and b.status='processing'
    and b.lease_expires_at<=now_value;
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  is_checklist := coalesce(version_record.filters_json ->> 'kind' = 'checklist', false);
  select * into coverage_record
  from private.sourcing_run_evaluation_coverage(run_record.id);
  if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence then
    update app.sourcing_runs sr set status='failed'::app.run_status,
      failure_code='sourcing_scoring_incomplete',completed_at=now_value
    where sr.id=run_record.id;
    update app.job_runs j set status='failed'::app.work_status,
      error_code='sourcing_scoring_incomplete',completed_at=now_value,
      heartbeat_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'eligibleCount',coverage_record.eligible_count,
        'scoredCount',coverage_record.scored_count,
        'missingCount',coverage_record.missing_count)
    where j.id=p_job_id;
    return query select 'failed'::text,run_record.id,
      coverage_record.scored_count,coverage_record.eligible_count;
    return;
  end if;
  if is_checklist then
    select pg_catalog.count(*) filter (where rr.band='match')::integer,
      pg_catalog.count(*) filter (where rr.band='near_miss')::integer,
      pg_catalog.count(*) filter (where rr.band='hidden')::integer
    into judged_match_count,judged_near_miss_count,judged_hidden_count
    from app.sourcing_run_results rr where rr.sourcing_run_id=run_record.id;
    -- A scan that paused on provisional matches stopped as target_reached
    -- while the judge was still deciding them. When the judged matches fall
    -- short of the target, the same run goes back to scanning from its stored
    -- cursor under a new scan job instead of completing short.
    if run_record.page_size is not null
      and run_record.requested_match_count is not null
      and run_record.stop_reason='target_reached'
      and judged_match_count<run_record.requested_match_count then
      select j.* into scan_job_record from app.job_runs j
        where j.id=run_record.job_run_id and j.job_type='execute-sourcing-scan-v1'
          and j.subject_type='sourcing_run' for update;
      if scan_job_record.id is not null then
        select r.company_id into role_company_id from app.roles r
          where r.id=run_record.role_id;
        insert into app.job_runs (
          id,job_type,workload_lane,subject_type,subject_id,status,
          attempt_number,idempotency_key,input_json,correlation_id
        ) select next_scan_job_id,'execute-sourcing-scan-v1',
          scan_job_record.workload_lane,'sourcing_run',run_record.id,
          'pending'::app.work_status,
          pg_catalog.max(sj.attempt_number)+1,scan_job_record.idempotency_key,
          scan_job_record.input_json,run_record.correlation_id
        from app.job_runs sj
        where sj.job_type='execute-sourcing-scan-v1'
          and sj.subject_type='sourcing_run' and sj.subject_id=run_record.id;
        insert into app.outbox_events (
          id,aggregate_type,aggregate_id,event_type,payload_json,
          payload_schema_version,idempotency_key,correlation_id
        ) values (
          next_scan_outbox_id,'sourcing_run',run_record.id,
          'provena/sourcing-scan.requested.v1',
          pg_catalog.jsonb_build_object(
            'schemaVersion',1,'correlationId',run_record.correlation_id,
            'causationId',null,'outboxEventId',next_scan_outbox_id,
            'companyId',role_company_id,'roleId',run_record.role_id,
            'candidacyId',null,'recordId',next_scan_job_id
          ),
          1,'sourcing-scan.requested.v1:'||next_scan_job_id::text,
          run_record.correlation_id
        );
        update app.sourcing_runs sr set status='running'::app.run_status,
          stop_reason=null,failure_code=null,job_run_id=next_scan_job_id,
          match_count=judged_match_count,near_miss_count=judged_near_miss_count,
          hidden_count=judged_hidden_count
        where sr.id=run_record.id;
        update app.job_runs j set status='succeeded'::app.work_status,
          error_code=null,completed_at=now_value,heartbeat_at=now_value,
          output_summary_json=pg_catalog.jsonb_build_object(
            'eligibleCount',coverage_record.eligible_count,
            'scoredCount',coverage_record.scored_count,'missingCount',0,
            'scanResumed',true,'nextScanJobId',next_scan_job_id)
          where j.id=p_job_id;
        return query select 'scan_resumed'::text,run_record.id,
          coverage_record.scored_count,coverage_record.eligible_count;
        return;
      end if;
    end if;
    perform private.rank_checklist_run_results(run_record.id);
    update app.sourcing_runs sr set status='completed'::app.run_status,
      failure_code=null,completed_at=now_value,
      match_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='match'),
      near_miss_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='near_miss'),
      hidden_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='hidden')
    where sr.id=run_record.id;
    update app.job_runs j set status='succeeded'::app.work_status,
      error_code=null,completed_at=now_value,heartbeat_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'eligibleCount',coverage_record.eligible_count,
        'scoredCount',coverage_record.scored_count,'missingCount',0)
      where j.id=p_job_id;
    return query select 'completed'::text,run_record.id,
      coverage_record.scored_count,coverage_record.eligible_count;
    return;
  end if;
  update app.sourcing_run_results rr set match_score=ce.score
  from app.candidate_evaluations ce
  where rr.sourcing_run_id=run_record.id and rr.eligibility='eligible'
    and ce.sourcing_run_result_id=rr.id
    and ce.strategy_version_id=run_record.strategy_version_id;
  with ranked as (
    select rr.id,pg_catalog.row_number() over (
      order by rr.match_score desc nulls last,rr.provider_rank asc,rr.id asc)
      as new_rank
    from app.sourcing_run_results rr where rr.sourcing_run_id=run_record.id
      and rr.eligibility<>'filtered'
  )
  update app.sourcing_run_results rr set match_rank=ranked.new_rank+1000000
  from ranked where ranked.id=rr.id;
  update app.sourcing_run_results rr set match_rank=rr.match_rank-1000000
    where rr.sourcing_run_id=run_record.id and rr.eligibility<>'filtered';
  update app.sourcing_runs sr set status='completed'::app.run_status,
    failure_code=null,completed_at=now_value where sr.id=run_record.id;
  update app.job_runs j set status='succeeded'::app.work_status,
    error_code=null,completed_at=now_value,heartbeat_at=now_value,
    output_summary_json=pg_catalog.jsonb_build_object(
      'eligibleCount',coverage_record.eligible_count,
      'scoredCount',coverage_record.scored_count,
      'missingCount',0)
    where j.id=p_job_id;
  return query select 'completed'::text,run_record.id,
    coverage_record.scored_count,coverage_record.eligible_count;
end
$function$;

comment on function private.finalize_sourcing_run_evaluation_unchecked(uuid) is
  'F13 (PRO-263). Worker-only, finishes an evaluation job once every batch has settled or exhausted. Completes only with exact evaluation coverage for both run kinds; otherwise the run fails with sourcing_scoring_incomplete, judged rows keep their evidence and unjudged rows stay awaiting_judgement for request_sourcing_run_rescore. A checklist run re-ranks on completion. PRO-449: a checklist scan that paused as target_reached on provisional matches completes target_reached only when judged matches reach the requested count; otherwise it answers scan_resumed, returning the same run to running with a new execute-sourcing-scan-v1 job and outbox row that continue from the stored cursor, and counts recomputed from judged bands.';

do $check$
declare
  claim_definition text;
  complete_definition text;
  finalize_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.claim_sourcing_run_page(uuid, integer)'::pg_catalog.regprocedure
  ) into strict claim_definition;
  if claim_definition not like '%if job_record.status = ''pending''::app.work_status then%' then
    raise exception 'claim_sourcing_run_page does not activate on a pending job';
  end if;
  select pg_catalog.pg_get_functiondef(
    'private.complete_sourcing_run_unchecked(uuid, uuid, integer, integer, bigint, text)'::pg_catalog.regprocedure
  ) into strict complete_definition;
  if complete_definition not like '%evaluation_attempt_number%' then
    raise exception 'complete_sourcing_run_unchecked does not number evaluation attempts';
  end if;
  select pg_catalog.pg_get_functiondef(
    'private.finalize_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure
  ) into strict finalize_definition;
  if finalize_definition not like '%scan_resumed%'
    or finalize_definition not like '%provena/sourcing-scan.requested.v1%'
    or finalize_definition not like '%sourcing_run_evaluation_coverage%' then
    raise exception 'finalize_sourcing_run_evaluation_unchecked does not resume the scan';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261019064524', '20261019064524', null);

reset search_path;
reset role;

commit;
