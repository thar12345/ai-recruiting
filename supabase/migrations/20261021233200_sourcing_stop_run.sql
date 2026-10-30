begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-454: a Member can stop a sourcing run before it finishes.
--
-- A stopped run is as if it was never started. It becomes terminal
-- `cancelled`, no later step of its scan or its judgement is admitted, and no
-- read treats it as the thread's or the Role's current run, so the previous
-- run stays current, Run again and Find more stay available on it, and no new
-- review candidates appear. Credits the provider already charged stay on the
-- run's row.
--
-- The new web build calls the stop door, so the web runtime's minimum moves
-- here. Nothing a deployed build reads or writes changes shape: the patched
-- reads keep their signatures and rows, and an older build never sees a
-- cancelled run because only this door writes one. The ledger floor stays at
-- the previous head row's.
-- ---------------------------------------------------------------------------

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261021233200', '20261021042258', null);

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.load_sourcing_status(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.release_provider_effect(text,text)') is null
    or pg_catalog.to_regprocedure(
       'private.mark_provider_effect_ambiguous(text,text,text)') is null
    or pg_catalog.to_regclass('app.sourcing_judgement_batches') is null
    or pg_catalog.to_regclass('app.sourcing_run_pages') is null
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: an object the run stop relies on is missing';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 0. The spend of a page that was in flight when its run was stopped. The
--    provider charged for the call all the same, but the worker's claim is
--    gone, so its settlement and its company-facts record are refused. The two
--    worker doors that refuse them hand the figures to this internal helper,
--    which records them on the stopped run's ambiguous page and nowhere else:
--    no status, claim, cursor or result changes, and nothing is admitted.
-- ---------------------------------------------------------------------------

create function private.record_stopped_scan_page_spend(
  p_job_id uuid,
  p_page_id uuid,
  p_people_credits_milli bigint,
  p_company_credits_milli bigint
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
begin
  if p_job_id is null or p_page_id is null
    or coalesce(p_people_credits_milli, 0) < 0
    or coalesce(p_company_credits_milli, 0) < 0
  then
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = p_job_id
    and run_row.status = 'cancelled'::app.run_status
  for update;

  if run_record.id is null then
    return;
  end if;

  -- Only the page the stop left ambiguous for this run: a page of a run that
  -- is still live, one already settled and one the stop failed unissued carry
  -- their own figures.
  select page_row.* into page_record
  from app.sourcing_run_pages as page_row
  where page_row.id = p_page_id
    and page_row.sourcing_run_id = run_record.id
    and page_row.status = 'ambiguous'
    and page_row.failure_code = 'sourcing_search_outcome_unknown'
  for update;

  if page_record.id is null then
    return;
  end if;

  -- A figure is recorded once, so a replayed report changes nothing.
  if p_people_credits_milli is not null
    and page_record.credits_used_milli is null
  then
    update app.sourcing_run_pages as page_row
    set credits_used_milli = p_people_credits_milli
    where page_row.id = page_record.id;

    update app.sourcing_runs as run_row
    set credits_used_milli = (
      select pg_catalog.sum(spent.credits_used_milli)
      from app.sourcing_run_pages as spent
      where spent.sourcing_run_id = run_record.id
        and spent.status in ('persisted', 'ambiguous')
    )
    where run_row.id = run_record.id;
  end if;

  if coalesce(p_company_credits_milli, 0) > 0
    and page_record.company_credits_used_milli = 0
  then
    update app.sourcing_run_pages as page_row
    set company_credits_used_milli = p_company_credits_milli
    where page_row.id = page_record.id;

    update app.sourcing_runs as run_row
    set company_credits_used_milli
      = run_row.company_credits_used_milli + p_company_credits_milli
    where run_row.id = run_record.id;
  end if;
end
$function$;

comment on function private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint) is
  'PRO-454. Internal helper of settle_sourcing_run_page and record_company_credits_used. When the job''s run was stopped and the page is the one the stop left ambiguous, records the credits the provider reported for it, once, on the page and the run. Changes no status, claim, cursor or result and admits nothing. No runtime role can execute it.';

revoke all privileges on function
  private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- 1. Existing reads that must not treat a cancelled run as the current one.
--    Each door is re-created from the definition the database holds, and the
--    patch refuses to run unless every marker occurs exactly as often as
--    expected, so a changed definition fails the migration instead of being
--    half-patched.
-- ---------------------------------------------------------------------------

do $patch_existing_doors$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      -- The thread's newest search, as the Sourcing tab's footer and Find
      -- more read it.
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $marker$where run_row.strategy_id = strategy_record.id$marker$,
        $replacement$where run_row.strategy_id = strategy_record.id
    and run_row.status <> 'cancelled'::app.run_status$replacement$,
        1),
      -- A stopped search is not activity on the chat.
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $marker$where run_row.strategy_id = strategy_row.id$marker$,
        $replacement$where run_row.strategy_id = strategy_row.id
            and run_row.status <> 'cancelled'::app.run_status$replacement$,
        1),
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $marker$where run_row.strategy_id = thread_row.id$marker$,
        $replacement$where run_row.strategy_id = thread_row.id
              and run_row.status <> 'cancelled'::app.run_status$replacement$,
        1),
      -- The footer's figures follow the same run.
      ('private.load_sourcing_status(uuid, uuid, uuid, uuid, uuid)',
        $marker$where run_row.strategy_id = strategy_record.id$marker$,
        $replacement$where run_row.strategy_id = strategy_record.id
      and run_row.status <> 'cancelled'::app.run_status$replacement$,
        1),
      -- Find more continues the newest search that is not stopped, and the
      -- lineage's paged ancestor is likewise never a stopped one.
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid)',
        $marker$where run_row.strategy_id = strategy_record.id$marker$,
        $replacement$where run_row.strategy_id = strategy_record.id
      and run_row.status <> 'cancelled'::app.run_status$replacement$,
        1),
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid)',
        $marker$and run_row.page_size is not null$marker$,
        $replacement$and run_row.page_size is not null
      and run_row.status <> 'cancelled'::app.run_status$replacement$,
        1),
      -- A page's settlement that arrives after its run was stopped is still
      -- answered stale, and its reported credits reach the stopped run.
      ('private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb)',
        $marker$or job_record.claim_token is distinct from p_claim_token
  then
$marker$,
        $replacement$or job_record.claim_token is distinct from p_claim_token
  then
    if p_claim_token is not null and job_record.id is not null then
      perform private.record_stopped_scan_page_spend(
        p_job_id, p_page_id, p_credits_used_milli, null
      );
    end if;
$replacement$,
        1),
      -- The same for a page's company-facts spend.
      ('private.record_company_credits_used(uuid, uuid, uuid, bigint)',
        $marker$if job_record.id is null then
    return false;
$marker$,
        $replacement$if job_record.id is null then
    perform private.record_stopped_scan_page_spend(
      p_job_id, p_page_id, null, p_company_credits_used_milli
    );
    return false;
$replacement$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker.',
        patch.signature, occurrences;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_existing_doors$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid, uuid) is
  'PRO-326. Active-Member read scoped to one thread: its strategy, its twenty newest turns (each with its kind and the number of its base version, and for a succeeded analysis its verdict and suggestions, PRO-467), its newest run (with findMore) and its newest estimate. A null thread reads the Role''s open thread with the most recent activity, else the highest numbered, else none; an id that is not this Role''s is thread_not_found. Also returns threads_json (every open and archived thread: id, number, title, lock version, approved, active-turn flag, last activity) and active_run_json (the Role''s one active search and the thread that owns it), and run_active is Role-wide. PRO-454: a cancelled turn is not part of the transcript, the window or the thread''s last activity, and a cancelled run is never the newest run or a thread''s last activity.';

comment on function private.load_sourcing_status(uuid, uuid, uuid, uuid, uuid) is
  'PRO-431. The Sourcing tab''s poll: one row holding the Role''s active search, whether a chat turn runs in a thread other than the viewed one, the viewed thread''s running turn with its progress and its current strategy version, the progress figures of the viewed thread''s newest run, and the pinned run''s status, completion, latest evaluation job, pending judgement count, persisted rescore batches and, while it is evaluating, its band and scoring counts. Outcomes: loaded, actor_forbidden, role_not_found, thread_not_found, run_not_found. Active-Member-pair and active-Company checked as load_sourcing_workspace is; web only; reads no personal data. PRO-454: a cancelled run is never the viewed thread''s newest run.';

-- ---------------------------------------------------------------------------
-- 2. The stop door.
-- ---------------------------------------------------------------------------

create function private.stop_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  run_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
  stopped_at timestamptz := pg_catalog.transaction_timestamp();
  effect_key text;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid;
    return;
  end if;

  if p_role_id is null or p_run_id is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  -- The Role lock is the one a run request takes before it reads the Role's
  -- active search, so a stop and a request for the next search serialize
  -- here: the request sees either the live run or the stopped one.
  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.id = p_run_id
    and run_row.role_id = role_record.id
    and run_row.source = 'crust_search'::app.run_source;

  if run_record.id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  -- A rescore re-checks people already scanned and spends no provider credit.
  if run_record.lineage_kind is not distinct from 'rescore' then
    return query select 'not_stoppable'::text, run_record.id;
    return;
  end if;

  -- The scan and judgement doors lock a run's job, then the run, then its
  -- pages and judgement batches. Taking them in that order makes a worker step
  -- racing this stop settle on one terminal state: whichever locks the job
  -- first wins, and the other sees its result. Not every door takes that
  -- order (the evaluation finalizer's scan-resume path and the request door
  -- lock the run or the Role in other sequences), so a stop racing one of them
  -- can deadlock; PostgreSQL then aborts one side with 40P01
  -- (deadlock_detected) and the caller reports the retryable unavailable
  -- state.
  perform job_row.id
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
  for update;

  perform job_row.id
  from app.job_runs as job_row
  where job_row.job_type = 'evaluate-sourcing-run-v1'
    and job_row.subject_type = 'sourcing_run'
    and job_row.subject_id = run_record.id
  order by job_row.id
  for update;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.id = run_record.id
  for update;

  if run_record.status = 'cancelled'::app.run_status then
    return query select 'already_stopped'::text, run_record.id;
    return;
  end if;

  if run_record.status in (
    'completed'::app.run_status, 'failed'::app.run_status
  ) then
    return query select 'already_finished'::text, run_record.id;
    return;
  end if;

  -- The single-shot runner a non-checklist search uses has one provider call
  -- and no step to stop at once it has claimed its job.
  if run_record.page_size is null
    and run_record.status <> 'queued'::app.run_status
  then
    return query select 'not_stoppable'::text, run_record.id;
    return;
  end if;

  -- Clearing the claim is what stops a worker mid-step: every worker door
  -- fences on it or on the job's status, so its next page claim, dispatch,
  -- persist, settle, company-facts admission and judgement batch answer stale
  -- or already settled, and no further provider call is made under it.
  update app.job_runs as job_row
  set status = 'cancelled'::app.work_status,
    completed_at = stopped_at,
    heartbeat_at = stopped_at,
    error_code = null,
    claim_token = null,
    lease_expires_at = null
  where (
      job_row.id = run_record.job_run_id
      or (
        job_row.job_type = 'evaluate-sourcing-run-v1'
        and job_row.subject_type = 'sourcing_run'
        and job_row.subject_id = run_record.id
      )
    )
    and job_row.status in (
      'pending'::app.work_status, 'processing'::app.work_status
    );

  -- A page the stop caught before its call is released, so it can be asked
  -- for again. A page whose call may have been made stays ambiguous, exactly
  -- as dead-lettering a scan leaves it, so the same page is never re-issued.
  for page_record in
    select page_row.*
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.status in ('claimed', 'dispatched')
    order by page_row.page_ordinal
    for update
  loop
    effect_key := 'v1|sourcing_scan_page|' || page_record.id::text;
    if page_record.status = 'claimed' then
      perform private.release_provider_effect('provider_effect:crust', effect_key);
      update app.sourcing_run_pages as page_row
      set status = 'failed',
        settled_at = stopped_at,
        failure_code = 'sourcing_run_cancelled'
      where page_row.id = page_record.id;
    else
      perform private.mark_provider_effect_ambiguous(
        'provider_effect:crust', effect_key, 'run_cancelled'
      );
      update app.sourcing_run_pages as page_row
      set status = 'ambiguous',
        settled_at = stopped_at,
        failure_code = 'sourcing_search_outcome_unknown'
      where page_row.id = page_record.id;
    end if;
  end loop;

  -- A judgement batch a worker holds is given back. Its settlement is already
  -- refused because the job and the run are no longer live.
  update app.ai_runs as ai_row
  set status = 'cancelled'::app.work_status,
    completed_at = stopped_at,
    error_code = null,
    error_detail = null
  from app.sourcing_judgement_batches as batch_row
  where batch_row.run_id = run_record.id
    and batch_row.status = 'processing'
    and ai_row.id = batch_row.current_ai_run_id
    and ai_row.status = 'processing'::app.work_status;

  update app.sourcing_judgement_batches as batch_row
  set status = 'pending',
    current_ai_run_id = null,
    claim_token = null,
    lease_expires_at = null,
    updated_at = stopped_at
  where batch_row.run_id = run_record.id
    and batch_row.status = 'processing';

  -- Credits and counts already recorded are kept: they are what the provider
  -- charged and what was scanned.
  update app.sourcing_runs as run_row
  set status = 'cancelled'::app.run_status,
    completed_at = stopped_at,
    failure_code = null
  where run_row.id = run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.run_stopped',
    'sourcing_run',
    run_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    pg_catalog.jsonb_build_object('status', run_record.status::text),
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'strategyId', run_record.strategy_id,
      'jobId', run_record.job_run_id,
      'runNumber', run_record.run_number,
      'creditsUsedMilli', run_record.credits_used_milli
    ),
    stopped_at
  );

  return query select 'stopped'::text, run_record.id;
end
$function$;

revoke all privileges on function
  private.stop_sourcing_run(uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.stop_sourcing_run(uuid, uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.stop_sourcing_run(uuid, uuid, uuid, uuid, uuid) is
  'PRO-454. Active-Member door. Stops a queued, running or evaluating search of this Role: the run becomes cancelled, its scan job and any evaluation job are cancelled with their claims cleared, a page that was claimed is released and failed, a page that was dispatched is left ambiguous and a judgement batch a worker holds is given back. Every worker door then answers stale or already settled, so no further provider or model call is admitted after the step in flight. Recorded credits and counts are kept, and the credits a page that was in flight reports afterwards are added to the run by settle_sourcing_run_page and record_company_credits_used. No read treats the run as the thread''s or the Role''s newest run. Outcomes: stopped, already_stopped (idempotent), already_finished (it completed or failed first), not_stoppable (a rescore, or a single-shot run that has begun), not_found (another Role''s run or a source that is not a search), actor_forbidden, invalid_request, role_not_found, role_locked. Locks the Role, the jobs and the run in the order the scan and judgement doors use; a stop racing a door that locks them in another order can deadlock, and PostgreSQL aborts one side with 40P01. Audited with identifiers and the credit figure. Web only.';

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.stop_sourcing_run(uuid,uuid,uuid,uuid,uuid)') is null
    or not pg_catalog.has_function_privilege(
      'provena_web',
      'private.stop_sourcing_run(uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE')
    or pg_catalog.has_function_privilege(
      'provena_worker',
      'private.stop_sourcing_run(uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE')
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: the run stop door is not granted as intended';
  end if;

  if pg_catalog.pg_get_functiondef(
       'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure
     ) not like '%run_row.status <> ''cancelled''::app.run_status%'
    or pg_catalog.pg_get_functiondef(
       'private.load_sourcing_status(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure
     ) not like '%run_row.status <> ''cancelled''::app.run_status%'
    or pg_catalog.pg_get_functiondef(
       'private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid)'::pg_catalog.regprocedure
     ) not like '%run_row.status <> ''cancelled''::app.run_status%'
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: the run reads still count a cancelled run';
  end if;

  if pg_catalog.pg_get_functiondef(
       'private.settle_sourcing_run_page(uuid,uuid,uuid,text,integer,bigint,text,text,integer,text,jsonb)'::pg_catalog.regprocedure
     ) not like '%record_stopped_scan_page_spend%'
    or pg_catalog.pg_get_functiondef(
       'private.record_company_credits_used(uuid,uuid,uuid,bigint)'::pg_catalog.regprocedure
     ) not like '%record_stopped_scan_page_spend%'
    or pg_catalog.has_function_privilege(
      'provena_worker',
      'private.record_stopped_scan_page_spend(uuid,uuid,bigint,bigint)',
      'EXECUTE')
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: a stopped run''s page spend is not recorded';
  end if;
end
$check$;

reset search_path;
reset role;

commit;
