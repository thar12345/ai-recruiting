-- PRO-205: employer facts no longer strand requests, and receptivity signals no
-- longer read facts that are still on their way. The Run workflow now bounds
-- consecutive admission waits rather than all waits. This revision adds the
-- worker-only recovery scan that hands back what a deferred resolution left
-- pending and closes requests stalled for thirty minutes, and makes the signal
-- input read refuse while any requested employer fact is pending or calling.
-- Signals therefore compute once, after the facts settle: no evaluation is
-- written from partial facts, and none is ever rewritten.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260913120000','20260908022000',null);

do $patch$
declare definition text;
  marker constant text:='  facts_state:=case';
  guard constant text:=
'  if p_include_employer_facts and exists(select 1 from app.employer_fact_requests request_row
      where request_row.sourcing_run_id=p_sourcing_run_id
        and request_row.generation=p_expected_generation
        and request_row.state in(''pending'',''calling'')) then
    return pg_catalog.jsonb_build_object(''schemaVersion'',1,''outcome'',''employer_facts_pending'');
  end if;
';
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid)'::regprocedure);
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
    <>pg_catalog.length(marker) then
    raise exception 'PRO-205 signal input marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,guard||marker);
end
$patch$;

-- Worker-only bounded recovery of employer facts a Run left unsettled. It takes
-- the admission lock order, turns an expired possible dispatch into terminal
-- unknown, closes pending requests that made no progress for thirty minutes and
-- returns each locked Run. The worker re-enters ordinary admission for pending
-- requests, which keeps every call fenced and inside the Run's pinned ceiling,
-- then computes signals. This function never admits, reserves or dispatches.
create function private.recover_sourcing_employer_facts(p_maximum_runs integer,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare candidate record; run_record app.sourcing_runs%rowtype;
  stale_attempt app.sourcing_provider_attempts%rowtype;
  now_value timestamptz:=pg_catalog.clock_timestamp(); last_progress timestamptz;
  expired_count integer:=0; stalled_count integer:=0; closed_count integer; pending_value integer;
  correlation_value uuid; runs_json jsonb:='[]'::jsonb;
begin
  if p_maximum_runs is null or p_maximum_runs not between 1 and 3 or p_correlation_id is null then
    raise exception using errcode='22023',message='Employer facts recovery requires a bounded batch.';
  end if;
  -- A Run another worker is still driving is left alone: an attempt created in
  -- the last five minutes, a live calling lease or a request updated in the
  -- last two minutes all mean it is making progress.
  for candidate in
    select request_row.sourcing_run_id,request_row.generation,job.role_id,job.company_id
    from app.employer_fact_requests request_row
    join app.sourcing_run_jobs job on job.sourcing_run_id=request_row.sourcing_run_id
      and job.work_generation=request_row.generation
    join app.sourcing_runs run_row on run_row.id=request_row.sourcing_run_id
    join app.roles role_row on role_row.id=job.role_id
    join app.companies company_row on company_row.id=job.company_id
    where request_row.state in('pending','calling')
      and run_row.source='crust_search' and run_row.status<>'cancelled'
      and role_row.status='active' and role_row.archived_at is null
      and company_row.status='active' and company_row.archived_at is null
      and not exists(select 1 from app.sourcing_provider_attempts recent_attempt
        where recent_attempt.work_kind='employer_facts'
          and recent_attempt.work_id=request_row.sourcing_run_id
          and (recent_attempt.created_at>now_value-interval '5 minutes'
            or (recent_attempt.state='calling' and recent_attempt.lease_expires_at>now_value)))
      and not exists(select 1 from app.employer_fact_requests recent_request
        where recent_request.sourcing_run_id=request_row.sourcing_run_id
          and recent_request.generation=request_row.generation
          and recent_request.updated_at>now_value-interval '2 minutes')
    group by request_row.sourcing_run_id,request_row.generation,job.role_id,job.company_id
    order by pg_catalog.min(request_row.updated_at),request_row.sourcing_run_id
    limit p_maximum_runs
  loop
    perform 1 from app.companies where id=candidate.company_id for share;
    perform 1 from app.roles where id=candidate.role_id for share;
    select * into run_record from app.sourcing_runs where id=candidate.sourcing_run_id for update skip locked;
    continue when run_record.id is null or run_record.status='cancelled';
    perform private.lock_sourcing_endpoint_permit('company');
    perform private.admit_crust_token_rate(pg_catalog.gen_random_uuid(),'company',null,false);
    perform 1 from app.provider_connections
      where provider='crust' and scope_type='global' and scope_key='global' for update;

    -- Progress is a request settling or a new attempt; expiring a lease is not.
    select pg_catalog.max(progress.observed_at) into last_progress from (
      select request_row.updated_at as observed_at from app.employer_fact_requests request_row
        where request_row.sourcing_run_id=run_record.id and request_row.generation=candidate.generation
      union all
      select attempt_row.created_at from app.sourcing_provider_attempts attempt_row
        where attempt_row.work_kind='employer_facts' and attempt_row.work_id=run_record.id
    ) progress;

    for stale_attempt in select * from app.sourcing_provider_attempts
      where work_kind='employer_facts' and work_id=run_record.id and state='calling'
        and lease_expires_at<=now_value
      order by attempt_number for update
    loop
      perform private.release_employer_fact_calling_attempt(stale_attempt,now_value);
      expired_count:=expired_count+1;
    end loop;

    if last_progress<=now_value-interval '30 minutes' then
      update app.employer_fact_requests set state='failed',error_code='employer_facts_stalled',
        completed_at=now_value,updated_at=now_value
      where sourcing_run_id=run_record.id and generation=candidate.generation and state='pending';
      get diagnostics closed_count = row_count;
      stalled_count:=stalled_count+closed_count;
    end if;

    select pg_catalog.count(*)::integer into pending_value from app.employer_fact_requests
      where sourcing_run_id=run_record.id and generation=candidate.generation and state='pending';
    select correlation_id into correlation_value from app.employer_fact_requests
      where sourcing_run_id=run_record.id and generation=candidate.generation
      order by created_at,id limit 1;
    runs_json:=runs_json||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'sourcingRunId',run_record.id,'generation',candidate.generation,'roleId',candidate.role_id,
      'companyId',candidate.company_id,'correlationId',correlation_value,'pendingCount',pending_value));
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','recovered',
    'expiredCallingCount',expired_count,'stalledCount',stalled_count,'runs',runs_json);
end
$function$;

comment on function private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid) is
  'Worker-only bounded signal input read. Refuses as employer_facts_pending while a requested employer fact of the Run generation is pending or calling, so signals compute once after the facts settle.';
comment on function private.recover_sourcing_employer_facts(integer,uuid) is
  'Worker-only bounded recovery: expired employer-facts calls become unknown, requests stalled for thirty minutes fail as employer_facts_stalled, and idle Runs are returned so the worker re-enters admission and computes signals. Never dispatches.';

revoke all on function private.recover_sourcing_employer_facts(integer,uuid)
  from public,anon,authenticated,provena_web,provena_worker;
grant execute on function private.recover_sourcing_employer_facts(integer,uuid) to provena_worker;

reset search_path;
reset role;
commit;
