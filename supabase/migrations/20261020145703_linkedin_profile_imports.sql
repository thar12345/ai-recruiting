begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-462. Both runtimes call doors that exist only here: the web runtime
-- requests and reads LinkedIn imports, the worker claims, settles and
-- completes their rows. No existing read gains a key, no door is dropped or
-- re-signed and no check an older build writes through is tightened, so the
-- ledger floor stays at the previous head row's. The widened review doors
-- return the shapes an older build decodes; the run's source and requester
-- reach the web through the new load_sourcing_run_sources door instead.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261020145703', '20261019064524', null);

-- ---------------------------------------------------------------------------
-- 1. A finished import run stops for its own reason. The check is widened in
--    place; no row carries the new value until an import completes.
-- ---------------------------------------------------------------------------

alter table app.sourcing_runs
  drop constraint sourcing_runs_stop_reason_check,
  add constraint sourcing_runs_stop_reason_check check (
    stop_reason is null
    or stop_reason in (
      'target_reached', 'pool_exhausted', 'credit_cap', 'page_cap',
      'import_complete', 'failed'
    )
  );

comment on column app.sourcing_runs.stop_reason is
  'S2 (PRO-301): why a scan stopped issuing pages -- target_reached, pool_exhausted, credit_cap, page_cap, or failed (a provider failure or an ambiguous page, named more precisely by failure_code). PRO-462: import_complete for a linkedin_url_import run whose every row settled.';

-- ---------------------------------------------------------------------------
-- 2. Existing doors that need a one-token change. Each is re-created from the
--    definition the database holds, and the patch refuses to run unless the
--    marker occurs exactly as many times as expected, so a changed definition
--    fails the migration instead of being half-patched.
-- ---------------------------------------------------------------------------

do $patch_existing_doors$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      -- Completion accepts the import stop reason.
      ('private.complete_sourcing_run_unchecked(uuid, uuid, integer, integer, bigint, text)',
        $marker$'target_reached', 'pool_exhausted', 'credit_cap', 'page_cap')$marker$,
        $replacement$'target_reached', 'pool_exhausted', 'credit_cap', 'page_cap', 'import_complete')$replacement$,
        1),
      -- Company-facts reservations fence on the claim of any job that calls
      -- them; an import row's evaluation reads the same employer cache.
      ('private.company_facts_claim_job(uuid, uuid)',
        $marker$'execute-sourcing-scan-v1', 'respond-sourcing-chat-v1')$marker$,
        $replacement$'execute-sourcing-scan-v1', 'respond-sourcing-chat-v1', 'import-linkedin-profiles-v1')$replacement$,
        1),
      -- The judge worker learns a run is an import so it never resolves an
      -- imported person to Hidden.
      ('private.begin_sourcing_judgement_batch(uuid, integer)',
        $marker$run_kind_value := case when is_checklist then 'checklist' else 'legacy' end;$marker$,
        $replacement$run_kind_value := case
    when is_checklist and run_record.source = 'linkedin_url_import'::app.run_source
      then 'checklist_import'
    when is_checklist then 'checklist'
    else 'legacy' end;$replacement$,
        1),
      -- The review, decision and repair doors read an import run like a search
      -- run. Every other crust_search predicate (one active search per Role,
      -- the thread's newest search, the workspace's latest run) stays.
      ('private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)',
        $marker$run_record.source<>'crust_search'::app.run_source$marker$,
        $replacement$run_record.source not in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$replacement$,
        1),
      ('private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)',
        $marker$run_record.source<>'crust_search'::app.run_source$marker$,
        $replacement$run_record.source not in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$replacement$,
        1),
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $marker$and sr.source='crust_search'::app.run_source$marker$,
        $replacement$and sr.source in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$replacement$,
        2),
      ('private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)',
        $marker$and sr.source = 'crust_search'::app.run_source$marker$,
        $replacement$and sr.source in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$replacement$,
        1),
      ('private.load_unfinished_candidate_review_runs(uuid, uuid, uuid, bigint, integer)',
        $marker$sr.source='crust_search'::app.run_source$marker$,
        $replacement$sr.source in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$replacement$,
        1),
      ('private.request_sourcing_run_rescore(uuid, uuid, uuid, uuid, uuid, uuid, uuid)',
        $marker$and sr.source='crust_search';$marker$,
        $replacement$and sr.source in ('crust_search', 'linkedin_url_import');$replacement$,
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

-- ---------------------------------------------------------------------------
-- 3. Internal helpers. None is granted to a runtime; every door below calls
--    them from inside its own transaction.
-- ---------------------------------------------------------------------------

-- The closed set of codes an import row may carry. One list, so a settlement
-- and the row writer can never disagree about what a row may say.
create function private.linkedin_import_error_code_is_known(p_code text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_code in (
    'suppressed', 'profile_not_found', 'profile_redacted',
    'profile_identity_ambiguous', 'profile_invalid', 'profile_mismatch',
    'profile_identity_conflict', 'profile_not_reviewable',
    'configuration_unavailable', 'provider_authentication_failed',
    'provider_credits_exhausted', 'provider_not_entitled',
    'provider_rate_limited', 'provider_invalid_request',
    'provider_unavailable', 'provider_timeout', 'provider_response_invalid',
    'sourcing_search_outcome_unknown', 'sourcing_run_spec_invalid',
    'workflow_retries_exhausted', 'role_inactive'
  );
$function$;

-- Settles the provider-effect fence of one import row. The fence functions
-- raise when the effect is not processing, so this checks first and does
-- nothing for a row that was settled without a dispatch (a duplicate, a
-- suppressed row, a row failed before it was claimed).
create function private.settle_linkedin_import_effect(
  p_import_row_id uuid,
  p_mode text,
  p_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  effect_key text := 'v1|linkedin_import_row|' || p_import_row_id::text;
begin
  if p_mode not in ('completed', 'failed', 'ambiguous') then
    raise exception using errcode = '22023',
      message = 'LinkedIn import effect mode is invalid.';
  end if;
  if not exists (
    select 1 from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:crust'
      and effect_row.idempotency_key = effect_key
      and effect_row.status = 'processing'
      and effect_row.claim_generation is null
  ) then
    return;
  end if;
  if p_mode = 'completed' then
    perform private.complete_provider_effect(
      'provider_effect:crust', effect_key, p_import_row_id::text, 'import_row'
    );
  elsif p_mode = 'failed' then
    perform private.fail_provider_effect('provider_effect:crust', effect_key, p_code);
  else
    perform private.mark_provider_effect_ambiguous(
      'provider_effect:crust', effect_key, p_code
    );
  end if;
end
$function$;

-- Writes one row's final state and re-derives the import and run figures from
-- the rows and results themselves, so a replayed call cannot double count.
-- p_outcome is the product-level result: imported and already_in_role settle a
-- row succeeded, suppressed settles it cancelled, failed settles it failed.
create function private.record_linkedin_import_row(
  p_run_id uuid,
  p_import_row_id uuid,
  p_outcome text,
  p_error_code text,
  p_person_id uuid,
  p_candidacy_id uuid,
  p_suppression_id uuid,
  p_credits_used_milli bigint,
  p_company_credits_used_milli bigint
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  row_record app.import_rows%rowtype;
  new_status app.work_status;
begin
  if p_outcome not in ('imported', 'already_in_role', 'suppressed', 'failed')
    or (p_outcome = 'failed') <> (p_error_code is not null and p_outcome = 'failed')
    or (p_outcome = 'suppressed' and p_error_code is distinct from 'suppressed')
    or (p_outcome in ('imported', 'already_in_role') and p_error_code is not null)
    or (p_error_code is not null
      and not private.linkedin_import_error_code_is_known(p_error_code))
    or (p_credits_used_milli is not null and p_credits_used_milli < 0)
    or (p_company_credits_used_milli is not null and p_company_credits_used_milli < 0)
  then
    raise exception using errcode = '22023',
      message = 'LinkedIn import row outcome is invalid.';
  end if;

  new_status := case p_outcome
    when 'failed' then 'failed'::app.work_status
    when 'suppressed' then 'cancelled'::app.work_status
    else 'succeeded'::app.work_status end;

  update app.import_rows as row_row
  set status = new_status,
    error_code = p_error_code,
    person_id = p_person_id,
    candidacy_id = p_candidacy_id,
    suppression_id = p_suppression_id,
    processed_at = pg_catalog.transaction_timestamp(),
    normalized_json = coalesce(row_row.normalized_json, '{}'::jsonb)
      || pg_catalog.jsonb_build_object('outcome', p_outcome)
  where row_row.id = p_import_row_id
  returning row_row.* into row_record;

  update app.imports as import_row
  set status = 'processing'::app.work_status,
    succeeded_row_count = (
      select pg_catalog.count(*)::integer from app.import_rows as counted
      where counted.import_id = import_row.id
        and counted.status = 'succeeded'::app.work_status),
    failed_row_count = (
      select pg_catalog.count(*)::integer from app.import_rows as counted
      where counted.import_id = import_row.id
        and counted.status in ('failed'::app.work_status, 'dead_lettered'::app.work_status))
  where import_row.id = row_record.import_id
    and import_row.status in ('pending'::app.work_status, 'processing'::app.work_status);

  update app.sourcing_runs as run_row
  set scanned_count = totals.scanned,
    match_count = totals.matches,
    near_miss_count = totals.near_misses,
    hidden_count = totals.hidden,
    credits_used_milli = case
      when p_credits_used_milli is null then run_row.credits_used_milli
      else coalesce(run_row.credits_used_milli, 0) + p_credits_used_milli end,
    company_credits_used_milli = run_row.company_credits_used_milli
      + coalesce(p_company_credits_used_milli, 0)
  from (
    select
      pg_catalog.count(*)::integer as scanned,
      pg_catalog.count(*) filter (where result_row.band = 'match')::integer as matches,
      pg_catalog.count(*) filter (where result_row.band = 'near_miss')::integer as near_misses,
      pg_catalog.count(*) filter (where result_row.band = 'hidden')::integer as hidden
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = p_run_id
  ) as totals
  where run_row.id = p_run_id;
end
$function$;

-- Derives the outcome of a fetched and persisted row from the result the
-- persist door wrote for its provider_rank, then records it. A person who
-- already holds a Candidacy on the Role, or who is suppressed, is reported as
-- such and never reopened. A result that cannot be reviewed fails the row so
-- the Member is never told a profile was imported when no reviewer can see it.
create function private.record_linkedin_import_result(
  p_run_id uuid,
  p_import_row_id uuid,
  p_credits_used_milli bigint,
  p_company_credits_used_milli bigint
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  row_record app.import_rows%rowtype;
  result_record app.sourcing_run_results%rowtype;
  company_id_value uuid;
  person_id_value uuid;
  candidacy_id_value uuid;
  suppression_id_value uuid;
begin
  select run_row.* into strict run_record
  from app.sourcing_runs as run_row where run_row.id = p_run_id;
  select row_row.* into strict row_record
  from app.import_rows as row_row where row_row.id = p_import_row_id;
  select role_row.company_id into strict company_id_value
  from app.roles as role_row where role_row.id = run_record.role_id;

  select result_row.* into result_record
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id
    and result_row.provider_rank = row_record.row_number;

  if result_record.id is null then
    -- Persistence skipped the row: the same person was already on this run
    -- (two URLs, one human) or an identifier pointed at two people.
    select identifier_row.person_id into person_id_value
    from app.person_identifiers as identifier_row
    where identifier_row.kind = 'linkedin_url'
      and identifier_row.provider_connection_id is null
      and identifier_row.normalized_value = row_record.normalized_json ->> 'linkedinUrl';
    if person_id_value is not null then
      select candidacy_row.id into candidacy_id_value
      from app.candidacies as candidacy_row
      where candidacy_row.role_id = run_record.role_id
        and candidacy_row.person_id = person_id_value;
      if candidacy_id_value is not null
        or exists (
          select 1 from app.sourcing_run_results as same_run
          where same_run.sourcing_run_id = run_record.id
            and same_run.person_id = person_id_value)
      then
        perform private.record_linkedin_import_row(
          run_record.id, row_record.id, 'already_in_role', null,
          person_id_value, candidacy_id_value, null,
          p_credits_used_milli, p_company_credits_used_milli);
        perform private.settle_linkedin_import_effect(row_record.id, 'completed', null);
        return 'already_in_role';
      end if;
    end if;
    perform private.record_linkedin_import_row(
      run_record.id, row_record.id, 'failed', 'profile_identity_conflict',
      null, null, null, p_credits_used_milli, p_company_credits_used_milli);
    perform private.settle_linkedin_import_effect(
      row_record.id, 'completed', null);
    return 'failed';
  end if;

  person_id_value := result_record.person_id;

  if result_record.eligibility = 'duplicate' then
    select candidacy_row.id into candidacy_id_value
    from app.candidacies as candidacy_row
    where candidacy_row.role_id = run_record.role_id
      and candidacy_row.person_id = person_id_value;
    perform private.record_linkedin_import_row(
      run_record.id, row_record.id, 'already_in_role', null,
      person_id_value, candidacy_id_value, null,
      p_credits_used_milli, p_company_credits_used_milli);
    perform private.settle_linkedin_import_effect(row_record.id, 'completed', null);
    return 'already_in_role';
  end if;

  if result_record.eligibility = 'suppressed' then
    suppression_id_value := private.find_person_suppression(company_id_value, person_id_value);
    perform private.record_linkedin_import_row(
      run_record.id, row_record.id, 'suppressed', 'suppressed',
      person_id_value, null, suppression_id_value,
      p_credits_used_milli, p_company_credits_used_milli);
    perform private.settle_linkedin_import_effect(row_record.id, 'completed', null);
    return 'suppressed';
  end if;

  if result_record.eligibility not in ('eligible', 'awaiting_judgement') then
    perform private.record_linkedin_import_row(
      run_record.id, row_record.id, 'failed', 'profile_not_reviewable',
      person_id_value, null, null,
      p_credits_used_milli, p_company_credits_used_milli);
    perform private.settle_linkedin_import_effect(row_record.id, 'completed', null);
    return 'failed';
  end if;

  perform private.record_linkedin_import_row(
    run_record.id, row_record.id, 'imported', null,
    person_id_value, result_record.candidacy_id, null,
    p_credits_used_milli, p_company_credits_used_milli);
  perform private.settle_linkedin_import_effect(row_record.id, 'completed', null);
  return 'imported';
end
$function$;

-- Ends an import that cannot continue (the Role went inactive, the worker's
-- retries ran out, a request found the previous one abandoned). Rows that
-- settled stay settled. A row that was dispatched but never settled is an
-- outcome nobody saw, so it fails as unknown rather than being retried
-- silently; a row never dispatched fails under the given code. When the run
-- is mid-flight and the Role is still active, the run is completed rather than
-- failed so the profiles already persisted stay reviewable and only the
-- failed URLs wait for a Member's retry.
create function private.terminalize_linkedin_import(
  p_job_id uuid,
  p_failure_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  import_record app.imports%rowtype;
  row_record app.import_rows%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  salvage_token uuid := pg_catalog.gen_random_uuid();
  salvage_outcome text;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'import-linkedin-profiles-v1'
  for update;
  if job_record.id is null then
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;
  if run_record.id is null or run_record.source_import_id is null then
    return;
  end if;

  select import_row.* into import_record
  from app.imports as import_row
  where import_row.id = run_record.source_import_id
  for update;

  for row_record in
    select row_row.* from app.import_rows as row_row
    where row_row.import_id = import_record.id
      and row_row.status in ('pending'::app.work_status, 'processing'::app.work_status)
    order by row_row.row_number
    for update
  loop
    if row_record.status = 'processing'::app.work_status then
      if exists (
        select 1 from app.sourcing_run_results as result_row
        where result_row.sourcing_run_id = run_record.id
          and result_row.provider_rank = row_record.row_number)
      then
        perform private.record_linkedin_import_result(
          run_record.id, row_record.id, null, null);
      else
        perform private.record_linkedin_import_row(
          run_record.id, row_record.id, 'failed',
          'sourcing_search_outcome_unknown', null, null, null, null, null);
        perform private.settle_linkedin_import_effect(
          row_record.id, 'ambiguous', 'worker_lost');
      end if;
    else
      perform private.record_linkedin_import_row(
        run_record.id, row_record.id, 'failed', p_failure_code,
        null, null, null, null, null);
    end if;
  end loop;

  select role_row.* into role_record
  from app.roles as role_row where role_row.id = run_record.role_id;
  select company_row.* into company_record
  from app.companies as company_row where company_row.id = role_record.company_id;

  if p_failure_code <> 'role_inactive'
    and run_record.status = 'running'::app.run_status
    and job_record.status = 'processing'::app.work_status
    and role_record.status = 'active'::app.role_status
    and company_record.status = 'active'::app.company_status
  then
    update app.job_runs as job_row
    set claim_token = salvage_token,
      lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds',
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_row.id = job_record.id;
    select finished.outcome into salvage_outcome
    from private.finish_linkedin_import(job_record.id, salvage_token) as finished;
    if salvage_outcome in ('completed', 'evaluating') then
      update app.job_runs as job_row
      set status = 'dead_lettered'::app.work_status,
        error_code = p_failure_code
      where job_row.id = job_record.id;
      return;
    end if;
    raise exception using errcode = '55000',
      message = 'LinkedIn import could not be completed after its worker was lost.';
  end if;

  update app.job_runs as job_row
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_failure_code,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_record.id
    and job_row.status in ('pending'::app.work_status, 'processing'::app.work_status);

  update app.sourcing_runs as run_row
  set status = 'failed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    failure_code = p_failure_code,
    stop_reason = 'failed'
  where run_row.id = run_record.id
    and run_row.status in ('queued'::app.run_status, 'running'::app.run_status);

  update app.imports as import_row
  set status = 'failed'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    error_summary = p_failure_code
  where import_row.id = import_record.id
    and import_row.status in ('pending'::app.work_status, 'processing'::app.work_status);
end
$function$;

-- Completes an import whose rows have all settled: records the import's final
-- counts and status, then hands the run to the shared completion, which ranks
-- it or queues the judge when a row still awaits judgement.
create function private.finish_linkedin_import(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (outcome text, run_id uuid, net_new_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  import_record app.imports%rowtype;
  completed_outcome text;
  completed_run_id uuid;
  completed_net_new integer;
  succeeded_value integer;
  failed_value integer;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'import-linkedin-profiles-v1'
  for update;

  if job_record.id is null or p_claim_token is null
    or job_record.claim_token is distinct from p_claim_token
  then
    if job_record.status = 'succeeded'::app.work_status then
      return query select 'replayed'::text, sourcing_run.id, sourcing_run.net_new_count
        from app.sourcing_runs as sourcing_run
        where sourcing_run.job_run_id = job_record.id;
      return;
    end if;
    return query select 'stale'::text, null::uuid, null::integer;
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
  if run_record.id is null or run_record.source_import_id is null
    or run_record.status <> 'running'::app.run_status
    or job_record.status <> 'processing'::app.work_status
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  select import_row.* into import_record
  from app.imports as import_row
  where import_row.id = run_record.source_import_id
  for update;

  if exists (
    select 1 from app.import_rows as row_row
    where row_row.import_id = import_record.id
      and row_row.status in ('pending'::app.work_status, 'processing'::app.work_status)
  ) then
    return query select 'rows_unsettled'::text, run_record.id, null::integer;
    return;
  end if;

  select completed.outcome, completed.run_id, completed.net_new_count
  into completed_outcome, completed_run_id, completed_net_new
  from private.complete_sourcing_run_unchecked(
    job_record.id, p_claim_token, coalesce(run_record.scanned_count, 0), 0,
    run_record.credits_used_milli, 'import_complete'
  ) as completed;

  if completed_outcome in ('completed', 'evaluating') then
    select
      pg_catalog.count(*) filter (where row_row.status = 'succeeded'::app.work_status)::integer,
      pg_catalog.count(*) filter (
        where row_row.status in ('failed'::app.work_status, 'dead_lettered'::app.work_status))::integer
    into succeeded_value, failed_value
    from app.import_rows as row_row
    where row_row.import_id = import_record.id;

    update app.imports as import_row
    set status = case
        when failed_value = import_row.row_count then 'failed'::app.work_status
        else 'succeeded'::app.work_status end,
      succeeded_row_count = succeeded_value,
      failed_row_count = failed_value,
      completed_at = pg_catalog.transaction_timestamp()
    where import_row.id = import_record.id;
  end if;

  return query select completed_outcome, completed_run_id, completed_net_new;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. request_linkedin_import: the Member door.
-- ---------------------------------------------------------------------------

create function private.request_linkedin_import(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_urls text[],
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  import_id uuid,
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
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  role_brain_version_id_value uuid;
  company_brain_version_id_value uuid;
  canonical_urls text[];
  url_value text;
  normalized_value text;
  request_hash_value text;
  active_run_id uuid;
  active_run_status app.run_status;
  active_job_id uuid;
  active_job_type text;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  evaluation_job_id uuid;
  evaluation_job_status app.work_status;
  evaluation_job_last_seen_at timestamptz;
  next_run_number integer;
  new_import_id uuid := pg_catalog.gen_random_uuid();
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if p_role_id is null or p_strategy_id is null or p_version_id is null
    or p_lock_version is null or p_lock_version < 0
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or p_urls is null
    or coalesce(pg_catalog.cardinality(p_urls), 0) not between 1 and 50
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  -- Only the canonical form the application produces is accepted, so the
  -- database and the normalizer can never disagree about whose profile a URL
  -- names. Repeats collapse to their first occurrence.
  foreach url_value in array p_urls loop
    normalized_value := case when url_value is null then null
      else private.normalize_linkedin_url(url_value) end;
    if normalized_value is null
      or url_value is distinct from 'https://www.' || normalized_value
    then
      return query select 'invalid_request'::text, null::uuid, null::uuid,
        null::uuid, null::integer, null::uuid, null::uuid, false, null::uuid;
      return;
    end if;
  end loop;

  select pg_catalog.array_agg(deduped.url order by deduped.first_position)
  into canonical_urls
  from (
    select entry.url, pg_catalog.min(entry.ord) as first_position
    from pg_catalog.unnest(p_urls) with ordinality as entry(url, ord)
    group by entry.url
  ) as deduped;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  -- Every path that starts a sourcing run takes this lock first, so an import
  -- and a search for one Role serialize here instead of racing each other.
  for no key update of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, role_record.company_id,
      false, null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  if role_record.status <> 'active'::app.role_status then
    return query select 'role_inactive'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  select brain_row.current_version_id into role_brain_version_id_value
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id_value is null then
    return query select 'role_brain_not_approved'::text, null::uuid,
      null::uuid, null::uuid, null::integer, role_record.id, company_record.id,
      false, null::uuid;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version_id_value
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  request_hash_value := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'strategyId', strategy_record.id,
          'versionId', p_version_id,
          'urls', pg_catalog.to_jsonb(canonical_urls)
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
    'linkedin_import:' || role_record.id::text,
    p_idempotency_key,
    request_hash_value,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'linkedin_import:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash_value then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'importId')::uuid,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'runNumber')::integer,
      role_record.id, company_record.id, true, null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
  for update;

  -- Repeated under the lock: an archive that committed while this request
  -- waited has to win.
  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  if strategy_record.latest_approved_version_id is null
    or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'not_approved'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  if strategy_record.current_version_id is distinct from p_version_id
    or strategy_record.lock_version <> p_lock_version
  then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = strategy_record.current_version_id;

  -- An import evaluates profiles against approved requirements, which only a
  -- checklist version has.
  if version_record.filters_json ->> 'kind' is distinct from 'checklist' then
    return query select 'checklist_required'::text, null::uuid, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  -- One import in flight per Role. A queued or running import whose worker
  -- stopped heartbeating, or an evaluating one whose judge stopped, is
  -- settled here the way a stale search is, so one abandoned import never
  -- blocks the Role.
  select run_row.id, run_row.status, run_row.job_run_id, job_row.job_type,
    job_row.status, job_row.lease_expires_at,
    coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_run_id, active_run_status, active_job_id, active_job_type,
    active_job_status, active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = role_record.id
    and run_row.source = 'linkedin_url_import'::app.run_source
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
    order by job_row.attempt_number desc, job_row.created_at desc, job_row.id desc
    limit 1 for update;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
      and evaluation_job_last_seen_at
        > pg_catalog.transaction_timestamp() - interval '180 seconds'
    then
      return query select 'import_active'::text, null::uuid, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid;
      return;
    end if;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
    then
      perform private.finalize_sourcing_run_evaluation(evaluation_job_id);
    end if;
    if exists (
      select 1 from app.sourcing_runs as live_run
      where live_run.id = active_run_id
        and live_run.status = 'evaluating'::app.run_status
    ) then
      return query select 'import_active'::text, null::uuid, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid;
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
      return query select 'import_active'::text, null::uuid, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid;
      return;
    end if;
    perform private.terminalize_linkedin_import(
      active_job_id, 'workflow_retries_exhausted');
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = role_record.id;

  insert into app.imports (
    id, type, company_id, role_id, status, row_count, created_by_member_id
  ) values (
    new_import_id, 'linkedin_urls', company_record.id, role_record.id,
    'pending'::app.work_status, pg_catalog.cardinality(canonical_urls),
    p_actor_member_id
  );

  insert into app.import_rows (
    import_id, row_number, raw_json, normalized_json, status
  )
  select new_import_id, entry.ord::integer,
    pg_catalog.jsonb_build_object('url', entry.url),
    pg_catalog.jsonb_build_object('linkedinUrl', entry.url),
    'pending'::app.work_status
  from pg_catalog.unnest(canonical_urls) with ordinality as entry(url, ord);

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, 'import-linkedin-profiles-v1', 'bulk', 'sourcing_run',
    new_run_id, 'pending'::app.work_status, 1, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', role_record.id,
      'companyId', company_record.id, 'importId', new_import_id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, strategy_id, run_number, source, source_import_id,
    strategy_version_id, role_brain_version_id, company_brain_version_id,
    requested_batch_size, status, requested_by_member_id, job_run_id,
    correlation_id, requested_match_count, page_size, credit_cap_milli,
    pool_as_of_date
  ) values (
    new_run_id, role_record.id, strategy_record.id, next_run_number,
    'linkedin_url_import'::app.run_source, new_import_id,
    p_version_id, role_brain_version_id_value, company_brain_version_id_value,
    100, 'queued'::app.run_status, p_actor_member_id, new_job_id,
    p_correlation_id, 25, 100, 250000, current_date
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    'provena/linkedin-import.requested.v1',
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
    'linkedin-import.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.linkedin_import_requested', 'import', new_import_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id, 'strategyId', strategy_record.id,
      'importId', new_import_id, 'runId', new_run_id, 'jobId', new_job_id,
      'runNumber', next_run_number,
      'urlCount', pg_catalog.cardinality(canonical_urls)
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'sourcing_run',
    resource_id = new_run_id,
    response_json = pg_catalog.jsonb_build_object(
      'importId', new_import_id, 'jobId', new_job_id,
      'runNumber', next_run_number
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_import_id, new_run_id, new_job_id,
    next_run_number, role_record.id, company_record.id, false, new_outbox_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Worker doors.
-- ---------------------------------------------------------------------------

create function private.claim_linkedin_import_row(
  p_job_id uuid,
  p_row_ordinal integer
)
returns table (
  outcome text,
  job_id uuid,
  run_id uuid,
  role_id uuid,
  company_id uuid,
  import_row_id uuid,
  row_ordinal integer,
  linkedin_url text,
  spec_json jsonb,
  claim_token uuid,
  lease_expires_at timestamptz,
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
  import_record app.imports%rowtype;
  row_record app.import_rows%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  version_record app.strategy_versions%rowtype;
  known_person_id uuid;
  known_candidacy_id uuid;
  suppression_id_value uuid;
  admission jsonb;
  gate_next_eligible_at timestamptz;
  new_claim_token uuid;
  new_lease_expires_at timestamptz;
  effect_key text;
  effect_result record;
  recovered_outcome text;
begin
  if p_job_id is null or p_row_ordinal is null or p_row_ordinal <= 0 then
    outcome := 'not_found';
    return next;
    return;
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'import-linkedin-profiles-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    outcome := 'not_found';
    job_id := p_job_id;
    return next;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    outcome := 'already_settled';
    job_id := job_record.id;
    return next;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null
    or run_record.source <> 'linkedin_url_import'::app.run_source
    or run_record.source_import_id is null
    or run_record.status not in ('queued'::app.run_status, 'running'::app.run_status)
  then
    outcome := 'already_settled';
    job_id := job_record.id;
    run_id := run_record.id;
    return next;
    return;
  end if;

  select import_row.* into import_record
  from app.imports as import_row
  where import_row.id = run_record.source_import_id
  for update;

  select company_row.* into company_record
  from app.companies as company_row
  join app.roles as role_row on role_row.company_id = company_row.id
  where role_row.id = run_record.role_id
  for share of company_row;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = run_record.role_id
    and role_row.company_id = company_record.id
  for share;

  if role_record.status is distinct from 'active'::app.role_status
    or company_record.status is distinct from 'active'::app.company_status
  then
    perform private.terminalize_linkedin_import(job_record.id, 'role_inactive');
    outcome := 'role_inactive';
    job_id := job_record.id;
    run_id := run_record.id;
    return next;
    return;
  end if;

  if run_record.status = 'queued'::app.run_status then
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

    update app.imports as import_row
    set status = 'processing'::app.work_status
    where import_row.id = import_record.id
      and import_row.status = 'pending'::app.work_status;

    job_record.status := 'processing'::app.work_status;
    run_record.status := 'running'::app.run_status;
  end if;

  select row_row.* into row_record
  from app.import_rows as row_row
  where row_row.import_id = import_record.id
    and row_row.row_number = p_row_ordinal
  for update;

  if row_record.id is null then
    if p_row_ordinal <> import_record.row_count + 1 then
      outcome := 'not_found';
      job_id := job_record.id;
      run_id := run_record.id;
      return next;
      return;
    end if;
    new_claim_token := pg_catalog.gen_random_uuid();
    new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
    update app.job_runs as job_row
    set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_row.id = job_record.id;
    outcome := 'stop';
    job_id := job_record.id;
    run_id := run_record.id;
    claim_token := new_claim_token;
    lease_expires_at := new_lease_expires_at;
    return next;
    return;
  end if;

  if row_record.status not in ('pending'::app.work_status, 'processing'::app.work_status)
  then
    outcome := 'row_settled';
    job_id := job_record.id;
    run_id := run_record.id;
    import_row_id := row_record.id;
    row_ordinal := p_row_ordinal;
    return next;
    return;
  end if;

  effect_key := 'v1|linkedin_import_row|' || row_record.id::text;

  if row_record.status = 'processing'::app.work_status then
    -- A worker claimed this row and never settled it. If its profile reached
    -- the database, the row settles from that result; otherwise whether the
    -- provider was paid is unknown, and the row says so instead of fetching
    -- (and paying) a second time.
    if exists (
      select 1 from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_record.id
        and result_row.provider_rank = row_record.row_number
    ) then
      recovered_outcome := private.record_linkedin_import_result(
        run_record.id, row_record.id, null, null);
      outcome := 'row_settled';
    else
      perform private.record_linkedin_import_row(
        run_record.id, row_record.id, 'failed',
        'sourcing_search_outcome_unknown', null, null, null, null, null);
      perform private.settle_linkedin_import_effect(
        row_record.id, 'ambiguous', 'worker_lost');
      outcome := 'ambiguous';
    end if;
    job_id := job_record.id;
    run_id := run_record.id;
    import_row_id := row_record.id;
    row_ordinal := p_row_ordinal;
    return next;
    return;
  end if;

  -- Neither a person already on this Role nor a suppressed one reaches the
  -- provider. Suppression is answered first so a suppressed person who also
  -- holds a Candidacy is still reported suppressed.
  select identifier_row.person_id into known_person_id
  from app.person_identifiers as identifier_row
  where identifier_row.kind = 'linkedin_url'
    and identifier_row.provider_connection_id is null
    and identifier_row.normalized_value = row_record.normalized_json ->> 'linkedinUrl';

  if known_person_id is not null then
    suppression_id_value := private.find_person_suppression(
      company_record.id, known_person_id);
  else
    select suppression_row.id into suppression_id_value
    from app.company_suppression_identifiers as identifier_row
    join app.company_suppressions as suppression_row
      on suppression_row.id = identifier_row.suppression_id
      and suppression_row.company_id = identifier_row.company_id
    where identifier_row.company_id = company_record.id
      and identifier_row.kind = 'linkedin_url'
      and identifier_row.normalized_value
        = private.normalize_linkedin_url(row_record.normalized_json ->> 'linkedinUrl')
      and suppression_row.is_active
    order by suppression_row.created_at, suppression_row.id
    limit 1;
  end if;

  if suppression_id_value is not null then
    perform private.record_linkedin_import_row(
      run_record.id, row_record.id, 'suppressed', 'suppressed',
      known_person_id, null, suppression_id_value, null, null);
    outcome := 'suppressed';
    job_id := job_record.id;
    run_id := run_record.id;
    import_row_id := row_record.id;
    row_ordinal := p_row_ordinal;
    return next;
    return;
  end if;

  if known_person_id is not null then
    select candidacy_row.id into known_candidacy_id
    from app.candidacies as candidacy_row
    where candidacy_row.role_id = run_record.role_id
      and candidacy_row.person_id = known_person_id;
    if known_candidacy_id is not null then
      perform private.record_linkedin_import_row(
        run_record.id, row_record.id, 'already_in_role', null,
        known_person_id, known_candidacy_id, null, null, null);
      outcome := 'duplicate';
      job_id := job_record.id;
      run_id := run_record.id;
      import_row_id := row_record.id;
      row_ordinal := p_row_ordinal;
      return next;
      return;
    end if;
  end if;

  admission := private.admit_crust_token_rate(row_record.id, 'profile', 15, true);
  if admission ->> 'outcome' <> 'admitted' then
    gate_next_eligible_at := private.crust_discovery_timestamp(
      admission -> 'nextEligibleAt'
    );
    if gate_next_eligible_at is null then
      gate_next_eligible_at := pg_catalog.transaction_timestamp() + interval '2 minutes';
    end if;
    outcome := 'waiting';
    job_id := job_record.id;
    run_id := run_record.id;
    next_eligible_at := gate_next_eligible_at;
    return next;
    return;
  end if;

  update app.import_rows as row_row
  set status = 'processing'::app.work_status
  where row_row.id = row_record.id;

  select * into effect_result
  from private.claim_provider_effect(
    'provider_effect:crust', effect_key, effect_key, 180
  );
  if effect_result.outcome <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'LinkedIn import row effect admission unavailable.';
  end if;

  new_claim_token := pg_catalog.gen_random_uuid();
  new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
  update app.job_runs as job_row
  set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_row.id = job_record.id;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  outcome := 'row';
  job_id := job_record.id;
  run_id := run_record.id;
  role_id := run_record.role_id;
  company_id := company_record.id;
  import_row_id := row_record.id;
  row_ordinal := p_row_ordinal;
  linkedin_url := row_record.normalized_json ->> 'linkedinUrl';
  spec_json := version_record.filters_json;
  claim_token := new_claim_token;
  lease_expires_at := new_lease_expires_at;
  pool_as_of_date := run_record.pool_as_of_date;
  remaining_credit_milli := greatest(0, least(2147483647,
    coalesce(run_record.credit_cap_milli, 0)
      - coalesce(run_record.credits_used_milli, 0)
      - run_record.company_credits_used_milli))::integer;
  return next;
end
$function$;

create function private.settle_linkedin_import_row(
  p_job_id uuid,
  p_claim_token uuid,
  p_import_row_id uuid,
  p_outcome text,
  p_error_code text,
  p_credits_used_milli bigint,
  p_company_credits_used_milli bigint
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  row_record app.import_rows%rowtype;
  recorded_outcome text;
begin
  if p_outcome not in ('imported', 'failed', 'ambiguous')
    or (p_outcome = 'imported') <> (p_error_code is null)
    or (p_error_code is not null
      and (p_error_code = 'suppressed'
        or not private.linkedin_import_error_code_is_known(p_error_code)))
    or (p_outcome = 'ambiguous' and p_error_code is distinct from 'sourcing_search_outcome_unknown')
    or (p_credits_used_milli is not null and p_credits_used_milli < 0)
    or (p_company_credits_used_milli is not null and p_company_credits_used_milli < 0)
  then
    raise exception using errcode = '22023',
      message = 'LinkedIn import row settlement input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'import-linkedin-profiles-v1'
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  select row_row.* into row_record
  from app.import_rows as row_row
  where row_row.id = p_import_row_id
    and row_row.import_id = run_record.source_import_id
  for update;

  if run_record.id is null or row_record.id is null
    or run_record.status <> 'running'::app.run_status
  then
    return query select 'stale'::text;
    return;
  end if;

  if row_record.status not in ('pending'::app.work_status, 'processing'::app.work_status)
  then
    return query select 'replayed'::text;
    return;
  end if;

  if row_record.status <> 'processing'::app.work_status then
    return query select 'stale'::text;
    return;
  end if;

  if p_outcome = 'imported' then
    recorded_outcome := private.record_linkedin_import_result(
      run_record.id, row_record.id, p_credits_used_milli,
      p_company_credits_used_milli);
  else
    perform private.record_linkedin_import_row(
      run_record.id, row_record.id, 'failed', p_error_code,
      null, null, null, p_credits_used_milli, p_company_credits_used_milli);
    perform private.settle_linkedin_import_effect(
      row_record.id,
      case when p_outcome = 'ambiguous' then 'ambiguous'
        when p_error_code like 'profile\_%' then 'completed'
        else 'failed' end,
      case when p_outcome = 'ambiguous' then 'provider_outcome_unknown'
        else p_error_code end);
  end if;

  update app.job_runs as job_row
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
  where job_row.id = job_record.id;

  return query select 'settled'::text;
end
$function$;

create function private.complete_linkedin_import(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (outcome text, run_id uuid, net_new_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  job_record app.job_runs%rowtype;
begin
  select run_row.* into run_record
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where job_row.id = p_job_id
    and job_row.job_type = 'import-linkedin-profiles-v1';

  if run_record.id is not null then
    select company_row.* into company_record
    from app.companies as company_row
    join app.roles as role_row on role_row.company_id = company_row.id
    where role_row.id = run_record.role_id
    for share of company_row;
    select role_row.* into role_record
    from app.roles as role_row
    where role_row.id = run_record.role_id
      and role_row.company_id = company_record.id
    for share;
    if role_record.status is distinct from 'active'::app.role_status
      or company_record.status is distinct from 'active'::app.company_status
    then
      -- A Role that is no longer active ends the import whichever claim
      -- found out, so a superseded claim cannot leave the run in flight.
      select job_row.* into job_record
      from app.job_runs as job_row where job_row.id = p_job_id for update;
      if job_record.status in (
        'pending'::app.work_status, 'processing'::app.work_status
      ) then
        perform private.terminalize_linkedin_import(p_job_id, 'role_inactive');
      end if;
      return query select 'role_inactive'::text, run_record.id, null::integer;
      return;
    end if;
  end if;

  return query select * from private.finish_linkedin_import(p_job_id, p_claim_token);
end
$function$;

create function private.dead_letter_linkedin_import(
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
begin
  if p_failure_code is null or p_failure_code not in (
    'configuration_unavailable','provider_authentication_failed','provider_credits_exhausted',
    'provider_not_entitled','provider_rate_limited','provider_invalid_request',
    'provider_unavailable','provider_timeout','provider_response_invalid',
    'sourcing_search_outcome_unknown','sourcing_run_spec_invalid',
    'workflow_retries_exhausted','role_inactive'
  ) then
    raise exception using errcode = '22023',
      message = 'LinkedIn import dead-letter failure code is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'import-linkedin-profiles-v1'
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

  perform private.terminalize_linkedin_import(job_record.id, p_failure_code);
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Web reads.
-- ---------------------------------------------------------------------------

create function private.load_linkedin_imports(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, imports_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  imports_value jsonb;
begin
  if not exists (
    select 1 from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if p_role_id is null or not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(newest.import_json order by newest.created_at desc),
    '[]'::jsonb)
  into imports_value
  from (
    select import_row.created_at,
      pg_catalog.jsonb_build_object(
        'importId', import_row.id,
        'status', import_row.status,
        'rowCount', import_row.row_count,
        'succeededRowCount', import_row.succeeded_row_count,
        'failedRowCount', import_row.failed_row_count,
        'createdAt', import_row.created_at,
        'completedAt', import_row.completed_at,
        'importedByName', nullif(pg_catalog.btrim(requester.display_name), ''),
        'runId', run_row.id,
        'runNumber', run_row.run_number,
        'runStatus', run_row.status,
        'strategyId', run_row.strategy_id,
        'rows', (
          select coalesce(pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'rowNumber', line.row_number,
              'linkedinUrl', line.normalized_json ->> 'linkedinUrl',
              'status', line.status,
              'outcome', case
                when line.status = 'pending'::app.work_status then 'pending'
                when line.status = 'processing'::app.work_status then 'processing'
                else coalesce(line.normalized_json ->> 'outcome', 'failed') end,
              'errorCode', line.error_code,
              'fullName', person.full_name,
              'headline', person.current_headline,
              'resultId', result_row.id,
              'eligibility', result_row.eligibility,
              'exclusionReason', result_row.exclusion_reason,
              'band', result_row.band,
              'reviewDisposition', result_row.review_disposition,
              'candidacyId', coalesce(line.candidacy_id, result_row.candidacy_id),
              'candidacyState', candidacy.current_pipeline_state
            ) order by line.row_number), '[]'::jsonb)
          from app.import_rows as line
          left join app.people as person on person.id = line.person_id
          left join app.sourcing_run_results as result_row
            on result_row.sourcing_run_id = run_row.id
            and result_row.provider_rank = line.row_number
          left join app.candidacies as candidacy
            on candidacy.id = coalesce(line.candidacy_id, result_row.candidacy_id)
          where line.import_id = import_row.id
        )
      ) as import_json
    from app.imports as import_row
    join app.sourcing_runs as run_row on run_row.source_import_id = import_row.id
    join app.members as requester on requester.id = import_row.created_by_member_id
    where import_row.role_id = p_role_id
      and import_row.type = 'linkedin_urls'
    order by import_row.created_at desc, import_row.id desc
    limit 10
  ) as newest;

  return query select 'loaded'::text, imports_value;
end
$function$;

create function private.linkedin_import_run_is_live(p_run_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  -- Mirrors the test `request_linkedin_import` applies before it settles a
  -- stale import, so the status read never reports as in flight an import the
  -- next request would recover. A queued or running import is live while its
  -- job holds a lease (or, still pending, was seen in the last 180 seconds).
  -- An evaluating one is live unless its judge job has stopped heartbeating.
  select case
    when run_row.status = 'evaluating'::app.run_status then not exists (
      select 1
      from (
        select judge_row.status,
          coalesce(judge_row.heartbeat_at, judge_row.created_at) as last_seen_at
        from app.job_runs as judge_row
        where judge_row.job_type = 'evaluate-sourcing-run-v1'
          and judge_row.subject_id = run_row.id
        order by judge_row.attempt_number desc, judge_row.created_at desc,
          judge_row.id desc
        limit 1
      ) as latest_judge
      where latest_judge.status in (
          'pending'::app.work_status, 'processing'::app.work_status)
        and latest_judge.last_seen_at
          <= pg_catalog.transaction_timestamp() - interval '180 seconds'
    )
    else coalesce(
      (job_row.status = 'processing'::app.work_status
        and job_row.lease_expires_at is not null
        and job_row.lease_expires_at > pg_catalog.transaction_timestamp())
      or (job_row.status = 'pending'::app.work_status
        and coalesce(job_row.heartbeat_at, job_row.created_at)
          > pg_catalog.transaction_timestamp() - interval '180 seconds'),
      false)
  end
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.id = p_run_id;
$function$;

-- Names the source and the requester of runs of one Role. The review reads
-- (run picker, results summary) cannot carry these on their own answers
-- without changing a shape an older web build decodes, so they come from here.
create function private.load_sourcing_run_sources(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_ids uuid[]
)
returns table (outcome text, sources_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  sources_value jsonb;
begin
  if not exists (
    select 1 from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if p_role_id is null
    or p_run_ids is null
    or coalesce(pg_catalog.cardinality(p_run_ids), 0) not between 1 and 50
    or pg_catalog.array_position(p_run_ids, null) is not null
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  -- Runs that are not this Role's, or are not a search or an import, are
  -- left out rather than refused, so a stale id never fails the whole read.
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'runId', run_row.id,
      'source', run_row.source::text,
      'requestedByName', nullif(pg_catalog.btrim(requester.display_name), '')
    ) order by run_row.run_number), '[]'::jsonb)
  into sources_value
  from app.sourcing_runs as run_row
  left join app.members as requester on requester.id = run_row.requested_by_member_id
  where run_row.role_id = p_role_id
    and run_row.id = any (p_run_ids)
    and run_row.source in (
      'crust_search'::app.run_source, 'linkedin_url_import'::app.run_source);

  return query select 'loaded'::text, sources_value;
end
$function$;

create function private.load_linkedin_import_status(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  import_id uuid,
  run_id uuid,
  run_status text,
  row_count integer,
  settled_row_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::text, null::integer, null::integer;
    return;
  end if;

  if p_role_id is null or not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::text, null::integer, null::integer;
    return;
  end if;

  return query
  select 'loaded'::text, import_row.id, run_row.id, run_row.status::text,
    import_row.row_count,
    (
      select pg_catalog.count(*)::integer from app.import_rows as line
      where line.import_id = import_row.id
        and line.status not in ('pending'::app.work_status, 'processing'::app.work_status)
    )
  from app.sourcing_runs as run_row
  join app.imports as import_row on import_row.id = run_row.source_import_id
  where run_row.role_id = p_role_id
    and run_row.source = 'linkedin_url_import'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
    and private.linkedin_import_run_is_live(run_row.id)
  order by run_row.run_number desc
  limit 1;

  if not found then
    return query select 'loaded'::text, null::uuid, null::uuid, null::text,
      null::integer, null::integer;
  end if;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments and grants. Every helper is revoked from every role; each door
--    is granted to exactly the runtime that calls it.
-- ---------------------------------------------------------------------------

comment on function private.linkedin_import_error_code_is_known(text) is
  'PRO-462. Internal. The closed set of codes an import row may carry. No runtime grant.';
comment on function private.linkedin_import_run_is_live(uuid) is
  'PRO-462. Internal. Whether an in-flight import still has a live worker or judge, by the same test request_linkedin_import applies before it settles a stale import. No runtime grant.';
comment on function private.settle_linkedin_import_effect(uuid, text, text) is
  'PRO-462. Internal. Completes, fails or marks ambiguous the provider-effect fence of one LinkedIn import row, and does nothing when the row never dispatched. No runtime grant.';
comment on function private.record_linkedin_import_row(uuid, uuid, text, text, uuid, uuid, uuid, bigint, bigint) is
  'PRO-462. Internal. Writes one import row''s final state (imported and already_in_role settle it succeeded, suppressed cancelled, failed failed) and re-derives the import and run figures from the rows and results, so a replay cannot double count. No runtime grant.';
comment on function private.record_linkedin_import_result(uuid, uuid, bigint, bigint) is
  'PRO-462. Internal. Derives a fetched row''s outcome from the result persist_sourcing_run_chunk wrote for its provider_rank: an existing Candidacy reports already_in_role, a suppressed person suppressed, a result no reviewer could open fails the row, anything else is imported. No runtime grant.';
comment on function private.terminalize_linkedin_import(uuid, text) is
  'PRO-462. Internal. Ends an import that cannot continue: unsettled rows fail (a dispatched one as unknown), and a mid-flight run on an active Role is completed so persisted profiles stay reviewable; otherwise the job dead-letters and the run and import fail under the code. No runtime grant.';
comment on function private.finish_linkedin_import(uuid, uuid) is
  'PRO-462. Internal. Requires every row settled, completes the run with stop reason import_complete through complete_sourcing_run_unchecked, and records the import''s final counts and status. No runtime grant.';

comment on function private.request_linkedin_import(uuid, uuid, uuid, uuid, uuid, bigint, text[], text, uuid) is
  'PRO-462. Web only. Active-Member-pair checked. Writes one import, its rows, a linkedin_url_import sourcing run pinned to the thread''s approved checklist version, the import-linkedin-profiles-v1 job, one identifier-only outbox event and an audit row, in one transaction. Closed outcomes: created, replayed, actor_forbidden, invalid_request, role_not_found, role_locked, role_inactive, thread_not_found, thread_archived, role_brain_not_approved, not_approved, conflict, checklist_required, import_active, idempotency_conflict.';
comment on function private.claim_linkedin_import_row(uuid, integer) is
  'PRO-462. Worker only. Claims one import row (or the stop past the last row). A person already on the Role or suppressed settles without a provider call; a row left processing settles from its persisted result or as unknown; otherwise the Crust token gate admits it, the provider-effect fence is claimed and the row''s operands return with a fresh claim and lease.';
comment on function private.settle_linkedin_import_row(uuid, uuid, uuid, text, text, bigint, bigint) is
  'PRO-462. Worker only, fenced by the job claim and lease. Settles a claimed row imported (deriving person, Candidacy and outcome from the persisted result), failed or ambiguous, and renews the lease. A settled row replays without writing.';
comment on function private.complete_linkedin_import(uuid, uuid) is
  'PRO-462. Worker only, fenced by the job claim. Completes an import whose every row settled with stop reason import_complete, or ends it role_inactive, under any claim, when the Role or Company is no longer active.';
comment on function private.dead_letter_linkedin_import(uuid, text) is
  'PRO-462. Worker only. onFailure''s token-less terminal door: busy while the lease is live, otherwise terminalizes the import under the closed failure code.';
comment on function private.load_linkedin_imports(uuid, uuid, uuid) is
  'PRO-462. Web only. The Role''s ten newest LinkedIn imports with, per URL, its outcome, closed error code and what the review surface needs to link to the candidate.';
comment on function private.load_sourcing_run_sources(uuid, uuid, uuid, uuid[]) is
  'PRO-462. Web only. Active-Member-pair checked. For up to fifty run ids of one Role, each search or import run''s source and its requester''s display name (null when the Member has none). Runs of another Role are left out. Closed outcomes: loaded, actor_forbidden, invalid_request, role_not_found.';
comment on function private.load_linkedin_import_status(uuid, uuid, uuid) is
  'PRO-462. Web only. The Role''s one in-flight import with its settled row count, or an all-null loaded row when none is in flight. An import whose worker or judge stopped is not in flight: the next request settles it.';

revoke all privileges on function
  private.linkedin_import_error_code_is_known(text),
  private.linkedin_import_run_is_live(uuid),
  private.settle_linkedin_import_effect(uuid, text, text),
  private.record_linkedin_import_row(uuid, uuid, text, text, uuid, uuid, uuid, bigint, bigint),
  private.record_linkedin_import_result(uuid, uuid, bigint, bigint),
  private.terminalize_linkedin_import(uuid, text),
  private.finish_linkedin_import(uuid, uuid),
  private.request_linkedin_import(uuid, uuid, uuid, uuid, uuid, bigint, text[], text, uuid),
  private.claim_linkedin_import_row(uuid, integer),
  private.settle_linkedin_import_row(uuid, uuid, uuid, text, text, bigint, bigint),
  private.complete_linkedin_import(uuid, uuid),
  private.dead_letter_linkedin_import(uuid, text),
  private.load_linkedin_imports(uuid, uuid, uuid),
  private.load_sourcing_run_sources(uuid, uuid, uuid, uuid[]),
  private.load_linkedin_import_status(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.request_linkedin_import(uuid, uuid, uuid, uuid, uuid, bigint, text[], text, uuid),
  private.load_linkedin_imports(uuid, uuid, uuid),
  private.load_sourcing_run_sources(uuid, uuid, uuid, uuid[]),
  private.load_linkedin_import_status(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.claim_linkedin_import_row(uuid, integer),
  private.settle_linkedin_import_row(uuid, uuid, uuid, text, text, bigint, bigint),
  private.complete_linkedin_import(uuid, uuid),
  private.dead_letter_linkedin_import(uuid, text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 8. Self-check: the doors this migration relies on or widened exist in the
--    shape the patches and the new doors assume.
-- ---------------------------------------------------------------------------

do $check$
declare
  patched_definition text;
begin
  if (
    select pg_catalog.count(*) from pg_catalog.pg_proc as function_row
    join pg_catalog.pg_namespace as schema_row on schema_row.oid = function_row.pronamespace
    where schema_row.nspname = 'private'
      and function_row.proname in (
        'request_linkedin_import', 'claim_linkedin_import_row',
        'settle_linkedin_import_row', 'complete_linkedin_import',
        'dead_letter_linkedin_import', 'load_linkedin_imports',
        'load_linkedin_import_status', 'load_sourcing_run_sources',
        'finish_linkedin_import',
        'terminalize_linkedin_import', 'record_linkedin_import_row',
        'record_linkedin_import_result', 'settle_linkedin_import_effect',
        'linkedin_import_error_code_is_known', 'linkedin_import_run_is_live')
  ) <> 15 then
    raise exception 'A LinkedIn import door is missing.';
  end if;

  select pg_catalog.pg_get_functiondef(
    'private.complete_sourcing_run_unchecked(uuid, uuid, integer, integer, bigint, text)'::pg_catalog.regprocedure
  ) into strict patched_definition;
  if patched_definition not like '%''import_complete''%' then
    raise exception 'complete_sourcing_run_unchecked does not accept import_complete.';
  end if;

  select pg_catalog.pg_get_functiondef(
    'private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)'::pg_catalog.regprocedure
  ) into strict patched_definition;
  if patched_definition not like '%linkedin_url_import%' then
    raise exception 'approve_reviewed_candidate_unchecked does not accept an import run.';
  end if;

  select pg_catalog.pg_get_functiondef(
    'private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)'::pg_catalog.regprocedure
  ) into strict patched_definition;
  if patched_definition not like '%linkedin_url_import%' then
    raise exception 'reject_reviewed_candidate does not accept an import run.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_runs'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_runs_stop_reason_check'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%import_complete%'
  ) then
    raise exception 'sourcing_runs does not accept the import_complete stop reason.';
  end if;
end
$check$;

reset search_path;
reset role;

commit;
