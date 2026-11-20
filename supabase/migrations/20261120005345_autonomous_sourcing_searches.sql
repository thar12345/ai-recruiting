begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-634. After the persona stage, a cycle runs one capped Exa people search
-- for each company that has a persona. Each search is saved as planned before
-- any spend and marked dispatched before the one paid call; a crash in between
-- leaves it uncertain, charged and never sent again. The people a search returns
-- are checked against the persona in code, then one door drops anyone the
-- client's do-not-contact list covers (a count only), anyone already in the
-- Role's pipeline and anyone an earlier autonomous search found, stores the rest
-- on the shared person and profile records, and settles the search in the same
-- transaction. The redaction job no longer redacts a profile an autonomous
-- result still references.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_results') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycle_personas') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.company_suppressions') is null
    or pg_catalog.to_regclass('app.company_suppression_identifiers') is null
    or pg_catalog.to_regclass('app.candidacies') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_month_spend_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure('private.interrupt_autonomous_sourcing_lookups(uuid)') is null
    or pg_catalog.to_regprocedure('private.interrupt_autonomous_sourcing_personas(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_personas_settled(uuid)') is null
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regprocedure('private.release_autonomous_sourcing_cycle(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.fail_autonomous_sourcing_cycle(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.dead_letter_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regprocedure('private.exa_variant_price_micro_usd(jsonb)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.normalize_linkedin_url(text)') is null
    or pg_catalog.to_regprocedure('private.normalize_email(text)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.resolve_candidate_names(text,text,text)') is null
    or pg_catalog.to_regprocedure(
      'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and constraint_row.conname = 'autonomous_sourcing_cycles_stop_reason_check')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_searches'::pg_catalog.regclass
        and constraint_row.conname = 'autonomous_sourcing_searches_status_check') then
    raise exception 'An object the autonomous sourcing searches rely on is missing.';
  end if;
  -- The new checks describe every search row, and no door before this
  -- migration writes a search or a result.
  if exists (select 1 from app.autonomous_sourcing_searches)
    or exists (select 1 from app.autonomous_sourcing_results) then
    raise exception 'Autonomous sourcing searches or results already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helper over a counts object, granted to no runtime
-- ---------------------------------------------------------------------------

-- A counts object has exactly the given keys and each value is a whole number
-- from zero up. Used by the search table's own check and by the persist door's
-- input, so a bug or a hand edit cannot store counts the Role page would refuse
-- to read.
create function private.autonomous_sourcing_counts_are_valid(
  p_counts jsonb,
  p_keys text[]
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if p_counts is null or p_keys is null
    or pg_catalog.jsonb_typeof(p_counts) <> 'object' then
    return false;
  end if;
  return coalesce((
      select pg_catalog.array_agg(entry.key order by entry.key collate pg_catalog."C")
      from pg_catalog.jsonb_each(p_counts) as entry
    ), array[]::text[]) = (
      select pg_catalog.array_agg(expected.key order by expected.key collate pg_catalog."C")
      from pg_catalog.unnest(p_keys) as expected(key)
    )
    and not exists (
      select 1 from pg_catalog.jsonb_each(p_counts) as entry
      where pg_catalog.jsonb_typeof(entry.value) <> 'number'
        or (entry.value #>> '{}') !~ '^[0-9]{1,9}$'
    );
end
$function$;

-- ---------------------------------------------------------------------------
-- 2. Searches: the query, the count asked for and what came of the call
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_searches
  add column query_text text,
  add column num_results smallint,
  add column cost_reported boolean,
  add column returned_count integer,
  add column drop_counts_json jsonb,
  drop constraint autonomous_sourcing_searches_status_check,
  add constraint autonomous_sourcing_searches_status_check check (
    status in ('planned', 'dispatched', 'persisted', 'failed', 'ambiguous', 'not_sent')),
  add constraint autonomous_sourcing_searches_query_check check (
    query_text is null or (pg_catalog.char_length(query_text) between 1 and 500
      and query_text !~ '[\r\n]')),
  add constraint autonomous_sourcing_searches_num_results_check check (
    num_results is null or num_results between 1 and 100),
  add constraint autonomous_sourcing_searches_returned_check check (
    returned_count is null or returned_count >= 0),
  add constraint autonomous_sourcing_searches_drop_counts_check check (
    drop_counts_json is null or private.autonomous_sourcing_counts_are_valid(
      drop_counts_json, array[
        'quarantined', 'employer', 'title', 'location', 'experience', 'tenure',
        'suppressed', 'pipeline', 'duplicate', 'identityConflict', 'redactedProfile'])),
  add constraint autonomous_sourcing_searches_failure_reason_check check (
    failure_reason is null or failure_reason in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'search_interrupted', 'search_outcome_unknown', 'results_not_stored',
      'query_refused', 'cycle_cap_reached', 'monthly_cap_reached', 'not_enabled',
      'role_inactive', 'not_reached', 'configuration_unavailable')),
  add constraint autonomous_sourcing_searches_reason_status_check check (
    (failure_reason is null) = (status in ('planned', 'dispatched', 'persisted'))),
  add constraint autonomous_sourcing_searches_dispatched_check check (
    status <> 'dispatched' or (
      dispatched_at is not null and query_text is not null and num_results is not null
      and settled_at is null)),
  add constraint autonomous_sourcing_searches_settled_check check (
    (status in ('persisted', 'failed', 'ambiguous', 'not_sent')) = (settled_at is not null)),
  add constraint autonomous_sourcing_searches_sent_check check (
    status not in ('persisted', 'failed', 'ambiguous') or (
      query_text is not null and dispatched_at is not null)),
  add constraint autonomous_sourcing_searches_persisted_check check (
    status <> 'persisted' or (returned_count is not null and drop_counts_json is not null)),
  add constraint autonomous_sourcing_searches_cost_reported_check check (
    (status in ('persisted', 'failed', 'ambiguous')) = (cost_reported is not null)),
  add constraint autonomous_sourcing_searches_not_sent_cost_check check (
    status <> 'not_sent' or cost_micro_usd = 0);

comment on column app.autonomous_sourcing_searches.status is
  'PRO-631, PRO-634. planned (saved before any spend), dispatched (marked just before the one paid call), persisted (the call answered and its people are stored), failed (a request was made and it failed), ambiguous (the call may have charged and its answer is unknown, or a crash left it dispatched; charged the reserve) or not_sent (refused before a request was made: a cap, the switch, an inactive Role, a refused query, or the cycle ended first).';
comment on column app.autonomous_sourcing_searches.failure_reason is
  'PRO-634. A closed reason code: the provider error that failed or refused the search, search_interrupted or search_outcome_unknown for an ambiguous one, results_not_stored or configuration_unavailable for a failed one, query_refused, cycle_cap_reached, monthly_cap_reached, not_enabled or role_inactive for one refused before any call, and not_reached for one the cycle ended before. Null for planned, dispatched and persisted searches.';
comment on column app.autonomous_sourcing_searches.provider_cursor is
  'PRO-631. The provider''s opaque cursor for the next page of the same search. Exa has no next page, so searches leave it null.';
comment on column app.autonomous_sourcing_searches.query_text is
  'PRO-634. The text sent to Exa, at most 500 characters on one line: titles, the company, its domain and places. Persona criteria only, never a name, an age or a gender. Null until the search is marked dispatched.';
comment on column app.autonomous_sourcing_searches.num_results is
  'PRO-634. How many results the call asked for: the policy''s profiles per company, at most 100 because Exa returns at most 100 a call. Null until the search is marked dispatched.';
comment on column app.autonomous_sourcing_searches.cost_reported is
  'PRO-634. True when the provider reported the cost, false when cost_micro_usd is the reserve or zero. Null until the search is settled after a call was made.';
comment on column app.autonomous_sourcing_searches.returned_count is
  'PRO-634. How many results Exa returned, before any check. Null until persisted.';
comment on column app.autonomous_sourcing_searches.drop_counts_json is
  'PRO-634. Counts only, never an identity: how many returned results were dropped and why (quarantined, employer, title, location, experience, tenure, suppressed, pipeline, duplicate, identityConflict, redactedProfile). A person on the do-not-contact list is a number here and nothing else. Null until persisted.';

create index autonomous_sourcing_searches_cycle_status_idx
  on app.autonomous_sourcing_searches (cycle_id, status);

-- ---------------------------------------------------------------------------
-- 3. Cycles: when searches were planned, and two new stop reasons
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_cycles
  add column searches_planned_at timestamptz,
  drop constraint autonomous_sourcing_cycles_stop_reason_check,
  add constraint autonomous_sourcing_cycles_stop_reason_check check (
    stop_reason is null or stop_reason in (
      'not_enabled', 'role_inactive', 'cycle_cap_reached', 'monthly_cap_reached',
      'provider_rate_limited', 'provider_unavailable', 'lookup_budget_exhausted',
      'persona_prompt_unavailable', 'persona_agent_unavailable',
      'persona_budget_exhausted', 'sourcing_search_active', 'search_budget_exhausted')),
  add constraint autonomous_sourcing_cycles_searches_planned_check check (
    searches_planned_at is null
    or (status <> 'queued' and personas_planned_at is not null));

comment on column app.autonomous_sourcing_cycles.searches_planned_at is
  'PRO-634. When the cycle planned one search for each company with a ready persona. Null until the search stage first claims the cycle; the plan is made once, so a retried step never plans a different set.';
comment on column app.autonomous_sourcing_cycles.stop_reason is
  'PRO-632, PRO-633, PRO-634. Why a completed cycle ended before it did all its work, without failing: the switch was turned off, the Role stopped being active, a cap was reached, the provider refused or was not configured, the lookup, persona or search rounds ran out, the persona prompt was not switched on, the persona agent was not configured or refused, or a normal sourcing search on the Role stayed active too long. Null for a cycle that did everything or has not ended. Set only on a completed cycle.';
comment on column app.autonomous_sourcing_cycles.searches_count is
  'PRO-631, PRO-634. How many searches of the cycle reached the provider: persisted, failed or ambiguous. A search refused before any call is not counted.';
comment on column app.autonomous_sourcing_cycles.profiles_found is
  'PRO-631, PRO-634. How many people the cycle''s searches stored as results, after every drop.';

-- ---------------------------------------------------------------------------
-- 4. Results: the redaction job looks a profile up by its snapshot
-- ---------------------------------------------------------------------------

create index autonomous_sourcing_results_snapshot_idx
  on app.autonomous_sourcing_results (profile_snapshot_id)
  where profile_snapshot_id is not null;

-- ---------------------------------------------------------------------------
-- 5. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- What one search holds against the caps before its cost is known: the price
-- of a search for that many results, charged whenever a cost is unreported,
-- unknown or lost to a crash.
create function private.autonomous_sourcing_search_reserve_micro_usd(p_num_results integer)
returns bigint
language sql
immutable
set search_path = ''
as $function$
  select private.exa_variant_price_micro_usd(
    pg_catalog.jsonb_build_object('numResults', p_num_results));
$function$;

-- Why a search may not be sent right now, or null. The first that applies is
-- returned. A normal sourcing search active on the Role is not a refusal: the
-- engine waits (waiting) and tries again later. Every dispatched search of the
-- Role holds its reserve against both caps, because it is paid for before its
-- cost is recorded.
create function private.autonomous_sourcing_search_blocker(
  p_cycle_id uuid,
  p_reserve bigint
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  cycle_reserved bigint;
  role_reserved bigint;
  effective_cap bigint;
begin
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  if cycle_record.id is null or p_reserve is null or p_reserve < 0 then
    return 'role_inactive';
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = cycle_record.role_id;
  if settings_record.role_id is null
    or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return 'not_enabled';
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = cycle_record.role_id;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  if role_record.id is null
    or role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return 'role_inactive';
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  select coalesce(pg_catalog.sum(
      private.autonomous_sourcing_search_reserve_micro_usd(
        search_row.num_results::integer)), 0)::bigint
  into cycle_reserved
  from app.autonomous_sourcing_searches as search_row
  where search_row.cycle_id = cycle_record.id and search_row.status = 'dispatched';
  select coalesce(pg_catalog.sum(
      private.autonomous_sourcing_search_reserve_micro_usd(
        search_row.num_results::integer)), 0)::bigint
  into role_reserved
  from app.autonomous_sourcing_searches as search_row
  where search_row.role_id = cycle_record.role_id and search_row.status = 'dispatched';

  if cycle_record.cost_micro_usd + cycle_reserved + p_reserve
    > policy_record.cycle_cap_micro_usd then
    return 'cycle_cap_reached';
  end if;

  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(cycle_record.role_id)
    + role_reserved + p_reserve > effective_cap then
    return 'monthly_cap_reached';
  end if;

  if exists (
    select 1 from app.sourcing_runs as run_row
    where run_row.role_id = cycle_record.role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status)
  ) then
    return 'waiting';
  end if;
  return null;
end
$function$;

-- A search refused before any call is on record with its reason and costs
-- nothing, so a later cycle plans that company again.
create function private.not_send_autonomous_sourcing_search(
  p_search_id uuid,
  p_reason text
)
returns void
language sql
volatile
security definer
set search_path = ''
as $function$
  update app.autonomous_sourcing_searches as search_row set
    status = 'not_sent',
    failure_reason = p_reason,
    cost_micro_usd = 0,
    settled_at = pg_catalog.transaction_timestamp(),
    lock_version = search_row.lock_version + 1
  where search_row.id = p_search_id and search_row.status = 'planned';
$function$;

-- A search a crash left dispatched may or may not have reached the provider, so
-- it is charged the reserve for its result count and is never sent again.
create function private.interrupt_autonomous_sourcing_searches(p_cycle_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  dispatched record;
  interrupted_count integer := 0;
  interrupted_cost bigint := 0;
  charged bigint;
begin
  for dispatched in
    select search_row.id, search_row.num_results
    from app.autonomous_sourcing_searches as search_row
    where search_row.cycle_id = p_cycle_id and search_row.status = 'dispatched'
    order by search_row.id
    for update
  loop
    charged := private.autonomous_sourcing_search_reserve_micro_usd(
      dispatched.num_results::integer);
    update app.autonomous_sourcing_searches as search_row set
      status = 'ambiguous',
      failure_reason = 'search_interrupted',
      cost_micro_usd = charged,
      cost_reported = false,
      settled_at = pg_catalog.transaction_timestamp(),
      lock_version = search_row.lock_version + 1
    where search_row.id = dispatched.id;
    interrupted_count := interrupted_count + 1;
    interrupted_cost := interrupted_cost + charged;
  end loop;

  if interrupted_count > 0 then
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + interrupted_cost,
      searches_count = cycle_row.searches_count + interrupted_count,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = p_cycle_id;
  end if;
  return interrupted_count;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Worker doors. Lock order: cycle, job run, Company and Role (mark only),
-- search, then the people rows a persist writes.
-- ---------------------------------------------------------------------------

-- Stage claim: take the lease for the search stage, settle whatever a lapsed
-- lease left in flight, and on the first claim plan one search for each company
-- with a ready persona.
create function private.claim_autonomous_sourcing_search_stage(p_cycle_id uuid)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  pending_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  planned_time timestamptz := pg_catalog.transaction_timestamp();
  pending_searches jsonb;
begin
  if p_cycle_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-cycle-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_cycle'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  if cycle_record.status not in ('planning', 'searching')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at,
      null::jsonb;
    return;
  end if;

  -- Searches are planned from personas, so the persona stage must have planned.
  if cycle_record.personas_planned_at is null then
    return query select 'invalid_state'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is settled
  -- and never sent again, and a persona the persona stage never reached cannot
  -- hold the searches back.
  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_personas(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_searches(cycle_record.id);
  update app.autonomous_sourcing_cycle_personas as persona_row set
    status = 'not_reached',
    settled_at = planned_time,
    updated_at = planned_time
  where persona_row.cycle_id = cycle_record.id and persona_row.status = 'pending';

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  if cycle_record.searches_planned_at is null then
    insert into app.autonomous_sourcing_searches (
      role_id, cycle_id, target_company_id, persona_version_id
    )
    select cycle_record.role_id, cycle_record.id, persona_row.target_company_id,
      persona_row.persona_version_id
    from app.autonomous_sourcing_cycle_personas as persona_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = persona_row.target_company_id
      and target_row.role_id = persona_row.role_id
    where persona_row.cycle_id = cycle_record.id
      and persona_row.status = 'ready'
      and target_row.status = 'queued'
      and not target_row.excluded
    order by persona_row.rank, persona_row.id
    limit policy_record.companies_per_cycle
    on conflict (cycle_id, target_company_id) do nothing;

    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'searching',
      searches_planned_at = planned_time,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = cycle_record.id;
  end if;

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'searchId', search_row.id,
      'targetCompanyId', target_row.id,
      'providerCompanyId', target_row.provider_company_id,
      'companyName', target_row.name,
      'companyDomain', target_row.domain,
      'personaVersionId', version_row.id,
      'persona', version_row.persona_json,
      'numResults', least(policy_record.profiles_per_company, 100))
    order by persona_row.rank, search_row.id), '[]'::jsonb)
  into pending_searches
  from app.autonomous_sourcing_searches as search_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = search_row.target_company_id
    and target_row.role_id = search_row.role_id
  join app.autonomous_sourcing_persona_versions as version_row
    on version_row.id = search_row.persona_version_id
  join app.autonomous_sourcing_cycle_personas as persona_row
    on persona_row.cycle_id = search_row.cycle_id
    and persona_row.target_company_id = search_row.target_company_id
  where search_row.cycle_id = cycle_record.id and search_row.status = 'planned';

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    pending_searches;
end
$function$;

-- Claim: the cheap check before a gate slot is spent. It writes only a refusal
-- that is final for this cycle; a normal search in the way writes nothing, so
-- the engine waits and asks again.
create function private.claim_autonomous_sourcing_search(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_search_id uuid,
  p_skip_reason text
)
returns table (outcome text, num_results integer, reserve_micro_usd bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  search_record app.autonomous_sourcing_searches%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  asked_results integer;
  asked_reserve bigint;
  blocker text;
begin
  if p_cycle_id is null or p_claim_token is null or p_search_id is null
    or (p_skip_reason is not null and p_skip_reason <> 'query_refused') then
    return query select 'invalid_request'::text, null::integer, null::bigint;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::integer, null::bigint;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if cycle_record.status <> 'searching'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::integer, null::bigint;
    return;
  end if;

  select search_row.* into search_record
  from app.autonomous_sourcing_searches as search_row
  where search_row.id = p_search_id and search_row.cycle_id = cycle_record.id
  for update;
  if search_record.id is null then
    return query select 'not_found'::text, null::integer, null::bigint;
    return;
  end if;
  if search_record.status <> 'planned' then
    return query select 'already_settled'::text, null::integer, null::bigint;
    return;
  end if;

  -- A refused query is never sent, so it costs nothing and needs no cap check.
  if p_skip_reason = 'query_refused' then
    perform private.not_send_autonomous_sourcing_search(search_record.id, 'query_refused');
    return query select 'skipped'::text, null::integer, null::bigint;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  asked_results := least(policy_record.profiles_per_company, 100);
  asked_reserve := private.autonomous_sourcing_search_reserve_micro_usd(asked_results);

  blocker := private.autonomous_sourcing_search_blocker(cycle_record.id, asked_reserve);
  if blocker = 'waiting' then
    return query select 'waiting'::text, null::integer, null::bigint;
    return;
  end if;
  if blocker is not null then
    perform private.not_send_autonomous_sourcing_search(search_record.id, blocker);
    return query select blocker, null::integer, null::bigint;
    return;
  end if;

  return query select 'claimed'::text, asked_results, asked_reserve;
end
$function$;

-- Mark dispatched: the one door between the query and the provider. It takes the
-- Role's lock, the one the normal search request takes before it reads the
-- active run, so a normal search and this dispatch serialize: whichever commits
-- second sees the other. The caps and the wait are checked again under it.
create function private.mark_autonomous_sourcing_search_dispatched(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_search_id uuid,
  p_query_text text,
  p_num_results integer
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  search_record app.autonomous_sourcing_searches%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  blocker text;
  dispatched_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null or p_claim_token is null or p_search_id is null
    or p_query_text is null
    or pg_catalog.char_length(p_query_text) not between 1 and 500
    or p_query_text ~ '[\r\n]'
    or p_num_results is null or p_num_results not between 1 and 100 then
    return query select 'invalid_request'::text;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if cycle_record.status <> 'searching'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = (
    select role_row.company_id from app.roles as role_row
    where role_row.id = cycle_record.role_id)
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_record.role_id
  for no key update;

  select search_row.* into search_record
  from app.autonomous_sourcing_searches as search_row
  where search_row.id = p_search_id and search_row.cycle_id = cycle_record.id
  for update;
  if search_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if search_record.status <> 'planned' then
    return query select 'already_settled'::text;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  if p_num_results <> least(policy_record.profiles_per_company, 100) then
    return query select 'invalid_request'::text;
    return;
  end if;

  blocker := private.autonomous_sourcing_search_blocker(
    cycle_record.id,
    private.autonomous_sourcing_search_reserve_micro_usd(p_num_results));
  if blocker = 'waiting' then
    return query select 'waiting'::text;
    return;
  end if;
  if blocker is not null then
    perform private.not_send_autonomous_sourcing_search(search_record.id, blocker);
    return query select blocker;
    return;
  end if;

  update app.autonomous_sourcing_searches as search_row set
    status = 'dispatched',
    query_text = p_query_text,
    num_results = p_num_results,
    dispatched_at = dispatched_time,
    lock_version = search_row.lock_version + 1
  where search_row.id = search_record.id;

  -- The call may take up to its deadline, so the lease is renewed to a full one.
  update app.job_runs as job_run_row set
    heartbeat_at = dispatched_time,
    lease_expires_at = dispatched_time + interval '660 seconds'
  where job_run_row.id = job_run_record.id;

  return query select 'dispatched'::text;
end
$function$;

-- Persist: store the people one search returned and settle the search in the
-- same transaction, so there is no moment between the two for a crash to leave
-- people stored and the search still dispatched. The per-row checks are the Exa
-- branch of private.persist_sourcing_run_chunk_bound: suppression fails closed
-- before anything is written for a row, and a row the Company suppressed leaves
-- only a count.
create function private.persist_autonomous_sourcing_results(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_search_id uuid,
  p_provider_connection_id uuid,
  p_rows jsonb,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_returned_count integer,
  p_filter_counts jsonb
)
returns table (
  outcome text,
  persisted_count integer,
  suppressed_count integer,
  pipeline_count integer,
  duplicate_count integer,
  identity_conflict_count integer,
  redacted_profile_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submitted_rows integer := case
    when p_rows is not null and pg_catalog.jsonb_typeof(p_rows) = 'array'
      then pg_catalog.jsonb_array_length(p_rows) end;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  search_record app.autonomous_sourcing_searches%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  connection_record app.provider_connections%rowtype;
  company_id_value uuid;
  row_value jsonb;
  row_ordinal integer;
  provider_rank_value integer;
  provider_person_id_value text;
  linkedin_normalized_value text;
  canonical_url_value text;
  first_name_value text;
  last_name_value text;
  full_name_value text;
  headline_value text;
  title_value text;
  company_name_value text;
  photo_url_value text;
  profile_json_value jsonb;
  checksum_value text;
  external_profile_id_value text;
  provider_identifier app.person_identifiers%rowtype;
  network_identifier app.person_identifiers%rowtype;
  person_id_value uuid;
  snapshot_id_value uuid;
  snapshot_redacted_at timestamptz;
  observed_at_value timestamptz := pg_catalog.transaction_timestamp();
  inserted_results integer;
  chunk_canonical_urls text[];
  chunk_url_suppressed boolean[];
  chunk_suppressed_person_ids uuid[] := array[]::uuid[];
  chunk_evaluated_person_ids uuid[] := array[]::uuid[];
  loop_created_person_ids uuid[] := array[]::uuid[];
  person_suppressed boolean;
  persisted_delta integer := 0;
  suppressed_delta integer := 0;
  pipeline_delta integer := 0;
  duplicate_delta integer := 0;
  identity_conflict_delta integer := 0;
  redacted_delta integer := 0;
  charged bigint;
  charged_reported boolean;
begin
  if p_cycle_id is null or p_claim_token is null or p_search_id is null
    or p_provider_connection_id is null
    or submitted_rows is null
    or p_cost_reported is null
    or (p_cost_micro_usd is not null
      and p_cost_micro_usd not between 0 and 1000000000)
    or (p_cost_micro_usd is null and p_cost_reported)
    or p_returned_count is null or p_returned_count not between 0 and 1000
    or p_returned_count < submitted_rows
    or not private.autonomous_sourcing_counts_are_valid(p_filter_counts, array[
      'quarantined', 'employer', 'title', 'location', 'experience', 'tenure'])
  then
    return query select 'invalid_request'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  select search_row.* into search_record
  from app.autonomous_sourcing_searches as search_row
  where search_row.id = p_search_id and search_row.cycle_id = cycle_record.id
  for update;
  if search_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  -- A search already persisted answers with what it stored and writes nothing.
  if search_record.status = 'persisted' then
    return query select 'replayed'::text, search_record.profiles_found,
      (search_record.drop_counts_json ->> 'suppressed')::integer,
      (search_record.drop_counts_json ->> 'pipeline')::integer,
      (search_record.drop_counts_json ->> 'duplicate')::integer,
      (search_record.drop_counts_json ->> 'identityConflict')::integer,
      (search_record.drop_counts_json ->> 'redactedProfile')::integer;
    return;
  end if;

  if cycle_record.status <> 'searching'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  if job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  if search_record.status <> 'dispatched'
    or submitted_rows > least(policy_record.profiles_per_company, 100)
  then
    return query select 'invalid_request'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select connection_row.* into connection_record
  from app.provider_connections as connection_row
  where connection_row.id = p_provider_connection_id
    and connection_row.scope_type = 'global'
    and connection_row.status <> 'revoked'::app.connection_status
    and connection_row.provider = 'exa';
  if connection_record.id is null then
    return query select 'connection_unavailable'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select role_row.company_id into company_id_value
  from app.roles as role_row
  where role_row.id = cycle_record.role_id;

  update app.job_runs as job_run_row set
    heartbeat_at = observed_at_value,
    lease_expires_at = observed_at_value + interval '660 seconds'
  where job_run_row.id = job_run_record.id;

  -- The chunk resolves its suppression once, before any row is stored, so the
  -- loop below only reads the answers: every distinct URL spelling is
  -- normalised once, and the people the chunk already knows (by stored URL or
  -- by the provider's id) are checked against the Company's active
  -- suppressions in one pass. A person this loop creates cannot be suppressed:
  -- its only identifier is a URL that the row's own check just cleared. Any
  -- other person a row resolves to (an identifier another transaction
  -- committed after this pass) was never evaluated, so it is asked of
  -- find_person_suppression inline: not evaluated never means not suppressed.
  if submitted_rows > 0 then
    with chunk_row as (
      select item.ordinality::integer as ordinal,
        item.value ->> 'linkedinUrl' as raw_url,
        item.value ->> 'providerPersonId' as provider_person_id
      from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
    ), spelling as (
      select distinct_url.raw_url,
        private.normalize_linkedin_url(distinct_url.raw_url) as canonical_url
      from (
        select distinct chunk_row.raw_url from chunk_row where chunk_row.raw_url is not null
      ) as distinct_url
    ), chunk_url as materialized (
      select chunk_row.ordinal, chunk_row.provider_person_id, spelling.canonical_url,
        'https://www.' || spelling.canonical_url as stored_url
      from chunk_row
      left join spelling on spelling.raw_url = chunk_row.raw_url
    ), active_suppression as (
      select suppression_row.id, suppression_row.person_id
      from app.company_suppressions as suppression_row
      where suppression_row.company_id = company_id_value and suppression_row.is_active
    ), url_person as (
      select identifier_row.normalized_value as stored_url, identifier_row.person_id
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
        and identifier_row.normalized_value in (
          select chunk_url.stored_url from chunk_url where chunk_url.stored_url is not null)
    ), known_person as (
      select url_person.person_id from url_person
      union
      select identifier_row.person_id
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'provider_person_id'
        and identifier_row.provider_connection_id = connection_record.id
        and identifier_row.normalized_value in (
          select chunk_url.provider_person_id from chunk_url
          where chunk_url.provider_person_id is not null)
    ), suppressed_person as materialized (
      select known_person.person_id
      from known_person
      where exists (select 1 from active_suppression)
        and (
          exists (
            select 1 from active_suppression
            where active_suppression.person_id = known_person.person_id
          )
          or exists (
            select 1
            from app.person_identifiers as identifier_row
            join app.company_suppression_identifiers as suppressed_identifier
              on suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'linkedin_url'
              and suppressed_identifier.normalized_value
                = private.normalize_linkedin_url(identifier_row.raw_value)
            where identifier_row.person_id = known_person.person_id
              and identifier_row.kind = 'linkedin_url'
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
          or exists (
            select 1
            from app.contact_methods as contact_row
            join app.company_suppression_identifiers as suppressed_identifier
              on suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'email'
              and suppressed_identifier.normalized_value
                = private.normalize_email(contact_row.value::pg_catalog.text)
            where contact_row.person_id = known_person.person_id
              and contact_row.kind = 'email'
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
        )
    )
    select
      pg_catalog.array_agg(resolved.canonical_url order by resolved.ordinal),
      pg_catalog.array_agg(resolved.url_suppressed order by resolved.ordinal),
      (
        select coalesce(pg_catalog.array_agg(suppressed_person.person_id), array[]::uuid[])
        from suppressed_person
      ),
      (
        select coalesce(pg_catalog.array_agg(known_person.person_id), array[]::uuid[])
        from known_person
      )
    into chunk_canonical_urls, chunk_url_suppressed, chunk_suppressed_person_ids,
      chunk_evaluated_person_ids
    from (
      select chunk_url.ordinal, chunk_url.canonical_url,
        case
          -- A URL that already belongs to a person is answered through that
          -- person only, never through the Company's URL identifiers, as the
          -- LinkedIn import answers it.
          when url_person.person_id is not null
            then url_person.person_id in (
              select suppressed_person.person_id from suppressed_person)
          else exists (
            select 1
            from app.company_suppression_identifiers as suppressed_identifier
            where suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'linkedin_url'
              and suppressed_identifier.normalized_value = chunk_url.canonical_url
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
        end as url_suppressed
      from chunk_url
      left join url_person on url_person.stored_url = chunk_url.stored_url
    ) as resolved;
  end if;

  for row_value, row_ordinal in
    select item.value, item.ordinality::integer
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
  loop
    provider_rank_value := (row_value ->> 'providerRank')::integer;
    provider_person_id_value := row_value ->> 'providerPersonId';
    first_name_value := row_value ->> 'firstName';
    last_name_value := row_value ->> 'lastName';
    full_name_value := row_value ->> 'fullName';
    headline_value := row_value ->> 'headline';
    title_value := row_value ->> 'currentTitle';
    company_name_value := row_value ->> 'currentCompanyName';
    photo_url_value := row_value ->> 'photoUrl';
    profile_json_value := row_value -> 'profileJson';
    checksum_value := row_value ->> 'contentChecksum';

    if provider_rank_value is null or provider_rank_value <= 0
      or provider_person_id_value is null
      or full_name_value is null or pg_catalog.btrim(full_name_value) = ''
      or profile_json_value is null
      or pg_catalog.jsonb_typeof(profile_json_value) <> 'object'
      or (profile_json_value ->> 'schemaVersion') is distinct from '5'
      or checksum_value is null
    then
      raise exception using errcode = '22023',
        message = 'Autonomous sourcing result row is missing a required field.';
    end if;

    -- A suppressed profile is identified by its LinkedIn URL before anything is
    -- stored, so a row is admitted only with a URL the shared normaliser can
    -- read, and that URL is used in its canonical https://www.linkedin.com/in/
    -- form for the suppression lookup, the known-person lookup and storage. An
    -- unreadable one (a /pub/ path, a foreign host) is refused rather than
    -- stored unchecked.
    canonical_url_value := chunk_canonical_urls[row_ordinal];
    if canonical_url_value is null then
      raise exception using errcode = '22023',
        message = 'Autonomous sourcing result row requires a readable LinkedIn URL.';
    end if;
    linkedin_normalized_value := 'https://www.' || canonical_url_value;

    -- Fails closed on suppression: a suppressed profile never becomes a person,
    -- a snapshot or a result row, so there is nothing to purge later.
    if chunk_url_suppressed[row_ordinal] is distinct from false then
      suppressed_delta := suppressed_delta + 1;
      continue;
    end if;

    select identifier_row.* into provider_identifier
    from app.person_identifiers as identifier_row
    where identifier_row.kind = 'provider_person_id'
      and identifier_row.provider_connection_id = connection_record.id
      and identifier_row.normalized_value = provider_person_id_value
    for update;

    select identifier_row.* into network_identifier
    from app.person_identifiers as identifier_row
    where identifier_row.kind = 'linkedin_url'
      and identifier_row.provider_connection_id is null
      and identifier_row.normalized_value = linkedin_normalized_value
    for update;

    if provider_identifier.id is not null and network_identifier.id is not null
      and provider_identifier.person_id <> network_identifier.person_id
    then
      identity_conflict_delta := identity_conflict_delta + 1;
      continue;
    end if;

    person_id_value := coalesce(provider_identifier.person_id, network_identifier.person_id);

    -- A person already stored under the other spelling of the URL, or matched
    -- only by the provider's id, is not found by the URL lookup above when the
    -- Company suppressed them by person, so the suppression is asked of the
    -- person before anything is written for the new spelling.
    if person_id_value is not null then
      person_suppressed := person_id_value = any (chunk_suppressed_person_ids);
      if not person_suppressed
        and person_id_value <> all (chunk_evaluated_person_ids)
        and person_id_value <> all (loop_created_person_ids)
      then
        person_suppressed := private.find_person_suppression(
          company_id_value, person_id_value) is not null;
      end if;
      if person_suppressed then
        suppressed_delta := suppressed_delta + 1;
        continue;
      end if;

      -- Somebody the Role already has, in any pipeline state, or an earlier
      -- search found, is not stored again: nothing is written for the row.
      if exists (
        select 1 from app.candidacies as candidacy_row
        where candidacy_row.role_id = cycle_record.role_id
          and candidacy_row.person_id = person_id_value
      ) then
        pipeline_delta := pipeline_delta + 1;
        continue;
      end if;
      if exists (
        select 1 from app.autonomous_sourcing_results as result_row
        where result_row.role_id = cycle_record.role_id
          and result_row.person_id = person_id_value
      ) then
        duplicate_delta := duplicate_delta + 1;
        continue;
      end if;
    end if;

    if person_id_value is null then
      person_id_value := pg_catalog.gen_random_uuid();
      loop_created_person_ids := loop_created_person_ids || person_id_value;
      insert into app.people (
        id, first_name, last_name, full_name, current_headline,
        current_company_name, current_title, photo_url
      ) values (
        person_id_value, first_name_value, last_name_value, full_name_value,
        headline_value, company_name_value, title_value, photo_url_value
      );
    else
      perform 1 from app.people where id = person_id_value for update;
    end if;

    -- person_identifiers_one_primary_idx allows one primary identifier of a
    -- kind per person whatever its provider, so an identifier a known person
    -- gains from another provider, or a changed spelling of their URL, is
    -- stored beside the existing primary instead of replacing it.
    if provider_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'provider_person_id', connection_record.id,
        provider_person_id_value, provider_person_id_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'provider_person_id' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;

    if network_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'linkedin_url', null, linkedin_normalized_value,
        linkedin_normalized_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'linkedin_url' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;

    external_profile_id_value := provider_person_id_value;

    insert into app.person_profile_snapshots (
      person_id, provider_connection_id, external_profile_id,
      profile_schema_version, first_name, last_name, full_name,
      current_headline, current_company_name, current_title, country_code,
      photo_url, evidence_scope, profile_json, content_checksum, observed_at,
      provider
    ) values (
      person_id_value, connection_record.id, external_profile_id_value,
      5,
      first_name_value, last_name_value, full_name_value, headline_value,
      company_name_value, title_value, null, photo_url_value, 'exa_search',
      profile_json_value, checksum_value, observed_at_value,
      'exa'
    )
    on conflict (provider_connection_id, external_profile_id, content_checksum)
    do nothing;

    -- The redaction job blanks a profile only while no autonomous result
    -- references it. Reading the profile's state under a share lock makes the
    -- two meet: a redaction that already committed is seen here, and one that
    -- has not yet claimed the profile skips it while this transaction runs.
    select snapshot_row.id, snapshot_row.profile_redacted_at
    into snapshot_id_value, snapshot_redacted_at
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.provider_connection_id = connection_record.id
      and snapshot_row.external_profile_id = external_profile_id_value
      and snapshot_row.content_checksum = checksum_value
    for share;

    -- A result never points at a blanked profile.
    if snapshot_redacted_at is not null then
      redacted_delta := redacted_delta + 1;
      continue;
    end if;

    update app.people as person_row
    set (first_name,last_name) = (
      select names.first_name,names.last_name from private.resolve_candidate_names(
        full_name_value,person_row.first_name,person_row.last_name) names),
      full_name = full_name_value,
      current_headline = coalesce(headline_value, person_row.current_headline),
      current_company_name = coalesce(company_name_value, person_row.current_company_name),
      current_title = coalesce(title_value, person_row.current_title),
      photo_url = coalesce(photo_url_value, person_row.photo_url),
      current_profile_snapshot_id = snapshot_id_value,
      updated_at = observed_at_value
    where person_row.id = person_id_value
      and (
        person_row.current_profile_snapshot_id is null
        or exists (
          select 1 from app.person_profile_snapshots as current_snapshot
          where current_snapshot.id = person_row.current_profile_snapshot_id
            and current_snapshot.observed_at <= observed_at_value
        )
      );

    insert into app.autonomous_sourcing_results (
      role_id, person_id, profile_snapshot_id, first_cycle_id, search_id,
      target_company_id, status
    ) values (
      cycle_record.role_id, person_id_value, snapshot_id_value, cycle_record.id,
      search_record.id, search_record.target_company_id, 'awaiting_judgement'
    )
    on conflict (role_id, person_id) do nothing;
    get diagnostics inserted_results = row_count;
    if inserted_results = 0 then
      duplicate_delta := duplicate_delta + 1;
    else
      persisted_delta := persisted_delta + 1;
    end if;
  end loop;

  -- A cost the provider did not report is charged the reserve for the result
  -- count that was asked for.
  charged := coalesce(p_cost_micro_usd,
    private.autonomous_sourcing_search_reserve_micro_usd(search_record.num_results::integer));
  charged_reported := p_cost_micro_usd is not null and p_cost_reported;

  update app.autonomous_sourcing_searches as search_row set
    status = 'persisted',
    cost_micro_usd = charged,
    cost_reported = charged_reported,
    returned_count = p_returned_count,
    drop_counts_json = pg_catalog.jsonb_build_object(
      'quarantined', (p_filter_counts ->> 'quarantined')::integer,
      'employer', (p_filter_counts ->> 'employer')::integer,
      'title', (p_filter_counts ->> 'title')::integer,
      'location', (p_filter_counts ->> 'location')::integer,
      'experience', (p_filter_counts ->> 'experience')::integer,
      'tenure', (p_filter_counts ->> 'tenure')::integer,
      'suppressed', suppressed_delta,
      'pipeline', pipeline_delta,
      'duplicate', duplicate_delta,
      'identityConflict', identity_conflict_delta,
      'redactedProfile', redacted_delta),
    profiles_found = persisted_delta,
    settled_at = observed_at_value,
    lock_version = search_row.lock_version + 1
  where search_row.id = search_record.id;

  update app.autonomous_sourcing_cycles as cycle_row set
    cost_micro_usd = cycle_row.cost_micro_usd + charged,
    searches_count = cycle_row.searches_count + 1,
    profiles_found = cycle_row.profiles_found + persisted_delta,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;

  return query select 'persisted'::text, persisted_delta, suppressed_delta,
    pipeline_delta, duplicate_delta, identity_conflict_delta, redacted_delta;
end
$function$;

-- Settle: record how a dispatched search ended when its people were not stored.
-- The provider was paid whatever the answer was, so no claim is checked and a
-- stopped or taken-over attempt keeps its result.
create function private.settle_autonomous_sourcing_search(
  p_search_id uuid,
  p_outcome text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_failure_reason text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  search_cycle_id uuid;
  search_record app.autonomous_sourcing_searches%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  reserve bigint;
  charged bigint;
begin
  if p_search_id is null
    or p_outcome is null or p_outcome not in ('failed', 'ambiguous', 'not_sent')
    or p_cost_reported is null
    or (p_cost_micro_usd is not null and p_cost_micro_usd not between 0 and 1000000000)
    or (p_cost_micro_usd is null and p_cost_reported)
    or (p_outcome = 'not_sent' and p_cost_micro_usd is not null and p_cost_micro_usd <> 0)
    or p_failure_reason is null
    or (p_outcome = 'failed' and p_failure_reason not in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'results_not_stored', 'configuration_unavailable'))
    or (p_outcome = 'ambiguous' and p_failure_reason <> 'search_outcome_unknown')
    or (p_outcome = 'not_sent' and p_failure_reason not in (
      'provider_not_configured', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_not_entitled',
      'provider_rate_limited', 'configuration_unavailable'))
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select search_row.cycle_id into search_cycle_id
  from app.autonomous_sourcing_searches as search_row
  where search_row.id = p_search_id;
  if search_cycle_id is null then
    return query select 'not_found'::text;
    return;
  end if;

  perform 1 from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = search_cycle_id
  for update;
  select search_row.* into search_record
  from app.autonomous_sourcing_searches as search_row
  where search_row.id = p_search_id
  for update;

  if search_record.status = 'ambiguous'
    and search_record.failure_reason = 'search_interrupted' then
    -- The crash was charged the reserve. A cost the provider did report
    -- replaces it; the search stays uncertain and is never sent again.
    if not p_cost_reported or p_cost_micro_usd = search_record.cost_micro_usd then
      return query select 'unchanged'::text;
      return;
    end if;
    update app.autonomous_sourcing_searches as search_row set
      cost_micro_usd = p_cost_micro_usd,
      cost_reported = true,
      lock_version = search_row.lock_version + 1
    where search_row.id = search_record.id;
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + p_cost_micro_usd
        - search_record.cost_micro_usd,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = search_record.cycle_id;
    return query select 'late_cost_recorded'::text;
    return;
  end if;
  if search_record.status <> 'dispatched' then
    return query select 'unchanged'::text;
    return;
  end if;

  reserve := private.autonomous_sourcing_search_reserve_micro_usd(
    search_record.num_results::integer);
  charged := case p_outcome
    when 'not_sent' then 0
    when 'ambiguous' then coalesce(p_cost_micro_usd, reserve)
    else coalesce(p_cost_micro_usd, 0) end;

  update app.autonomous_sourcing_searches as search_row set
    status = p_outcome,
    failure_reason = p_failure_reason,
    cost_micro_usd = charged,
    cost_reported = case when p_outcome = 'not_sent' then null
      else p_cost_micro_usd is not null and p_cost_reported end,
    settled_at = settled_time,
    lock_version = search_row.lock_version + 1
  where search_row.id = search_record.id;

  if p_outcome <> 'not_sent' then
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + charged,
      searches_count = cycle_row.searches_count + 1,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = search_record.cycle_id;
  end if;

  return query select 'settled'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Cycle doors replaced with their signatures and result shapes unchanged
-- ---------------------------------------------------------------------------

-- The claim also takes a cycle in searching and settles searches a lapsed lease
-- left dispatched. Everything else in its body is the earlier definition, so it
-- is changed in place with each anchor checked once.
do $patch$
declare
  definition text;
  markers text[][] := array[
    array[
      $old$  if cycle_record.status not in ('queued', 'planning')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')$old$,
      $new$  if cycle_record.status not in ('queued', 'planning', 'searching')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')$new$
    ],
    array[
      $old$  perform private.interrupt_autonomous_sourcing_personas(cycle_record.id);

  if cycle_record.status = 'queued' then$old$,
      $new$  perform private.interrupt_autonomous_sourcing_personas(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_searches(cycle_record.id);

  if cycle_record.status = 'queued' then$new$
    ]
  ];
  marker_index integer;
  marker text;
  replacement text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.claim_autonomous_sourcing_cycle(uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  for marker_index in 1 .. pg_catalog.array_length(markers, 1) loop
    marker := markers[marker_index][1];
    replacement := markers[marker_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected claim_autonomous_sourcing_cycle definition at marker %', marker_index;
    end if;
    definition := pg_catalog.replace(definition, marker, replacement);
  end loop;
  execute definition;
end
$patch$;

-- Release also takes a cycle in searching, and refuses while a search is dispatched.
create or replace function private.release_autonomous_sourcing_cycle(
  p_cycle_id uuid,
  p_claim_token uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_cycle_id is null or p_claim_token is null then
    return query select 'stale'::text;
    return;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'stale'::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if cycle_record.status not in ('planning', 'searching')
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  -- An unsettled lookup or search means the claimant has not finished with the
  -- provider.
  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists (
    select 1 from app.autonomous_sourcing_searches as search_row
    where search_row.cycle_id = cycle_record.id and search_row.status = 'dispatched'
  ) then
    return query select 'invalid_state'::text;
    return;
  end if;

  update app.job_runs as job_run_row set
    status = 'pending'::app.work_status,
    claim_token = null,
    lease_expires_at = null,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;
  return query select 'released'::text;
end
$function$;

create or replace function private.finalize_autonomous_sourcing_cycle(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_stop_reason text
)
returns table (
  outcome text,
  targets_count integer,
  resolved_count integer,
  unresolved_count integer,
  pending_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  counted_targets integer;
  counted_resolved integer;
  counted_unresolved integer;
  counted_pending integer;
  counted_ready integer;
  counted_reused integer;
  counted_skipped integer;
  counted_not_reached integer;
  counted_persisted integer;
  counted_failed integer;
  counted_ambiguous integer;
  counted_not_sent integer;
  counted_profiles integer;
  counted_suppressed integer;
  finished_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null or p_claim_token is null
    or (p_stop_reason is not null and p_stop_reason not in (
      'not_enabled', 'role_inactive', 'cycle_cap_reached', 'monthly_cap_reached',
      'provider_rate_limited', 'provider_unavailable', 'lookup_budget_exhausted',
      'persona_prompt_unavailable', 'persona_agent_unavailable',
      'persona_budget_exhausted', 'sourcing_search_active', 'search_budget_exhausted'))
  then
    return query select 'invalid_request'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  select
    pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (
      where target_row.status in ('queued', 'searching', 'exhausted')))::integer,
    (pg_catalog.count(*) filter (
      where target_row.status in ('not_found', 'dropped')))::integer,
    (pg_catalog.count(*) filter (where target_row.status = 'pending_lookup'))::integer
  into counted_targets, counted_resolved, counted_unresolved, counted_pending
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = cycle_record.role_id
    and target_row.source_group = 'mentioned'
    and target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id;

  if cycle_record.status = 'completed' then
    return query select 'replayed'::text, counted_targets, counted_resolved,
      counted_unresolved, counted_pending;
    return;
  end if;

  if cycle_record.status not in ('planning', 'searching')
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists (
    select 1 from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.cycle_id = cycle_record.id and persona_row.status = 'drafting'
  ) or exists (
    select 1 from app.autonomous_sourcing_searches as search_row
    where search_row.cycle_id = cycle_record.id and search_row.status = 'dispatched'
  ) then
    return query select 'invalid_state'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  -- A company the cycle never got to is on record as not reached.
  update app.autonomous_sourcing_cycle_personas as persona_row set
    status = 'not_reached',
    settled_at = finished_time,
    updated_at = finished_time
  where persona_row.cycle_id = cycle_record.id and persona_row.status = 'pending';
  update app.autonomous_sourcing_searches as search_row set
    status = 'not_sent',
    failure_reason = 'not_reached',
    cost_micro_usd = 0,
    settled_at = finished_time,
    lock_version = search_row.lock_version + 1
  where search_row.cycle_id = cycle_record.id and search_row.status = 'planned';

  select
    (pg_catalog.count(*) filter (where persona_row.status = 'ready'))::integer,
    (pg_catalog.count(*) filter (
      where persona_row.status = 'ready' and persona_row.persona_reused))::integer,
    (pg_catalog.count(*) filter (where persona_row.status = 'skipped'))::integer,
    (pg_catalog.count(*) filter (where persona_row.status = 'not_reached'))::integer
  into counted_ready, counted_reused, counted_skipped, counted_not_reached
  from app.autonomous_sourcing_cycle_personas as persona_row
  where persona_row.cycle_id = cycle_record.id;

  select
    (pg_catalog.count(*) filter (where search_row.status = 'persisted'))::integer,
    (pg_catalog.count(*) filter (where search_row.status = 'failed'))::integer,
    (pg_catalog.count(*) filter (where search_row.status = 'ambiguous'))::integer,
    (pg_catalog.count(*) filter (where search_row.status = 'not_sent'))::integer,
    coalesce(pg_catalog.sum(search_row.profiles_found)
      filter (where search_row.status = 'persisted'), 0)::integer,
    coalesce(pg_catalog.sum((search_row.drop_counts_json ->> 'suppressed')::integer)
      filter (where search_row.status = 'persisted'), 0)::integer
  into counted_persisted, counted_failed, counted_ambiguous, counted_not_sent,
    counted_profiles, counted_suppressed
  from app.autonomous_sourcing_searches as search_row
  where search_row.cycle_id = cycle_record.id;

  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'completed',
    stop_reason = p_stop_reason,
    companies_planned = counted_ready,
    completed_at = finished_time,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;

  update app.job_runs as job_run_row set
    status = 'succeeded'::app.work_status,
    output_summary_json = pg_catalog.jsonb_build_object(
      'targetsCount', counted_targets,
      'resolvedCount', counted_resolved,
      'unresolvedCount', counted_unresolved,
      'pendingCount', counted_pending,
      'personasReady', counted_ready,
      'personasReused', counted_reused,
      'personasSkipped', counted_skipped,
      'personasNotReached', counted_not_reached,
      'searchesPersisted', counted_persisted,
      'searchesFailed', counted_failed,
      'searchesAmbiguous', counted_ambiguous,
      'searchesNotSent', counted_not_sent,
      'profilesStored', counted_profiles,
      'suppressedCount', counted_suppressed,
      'stopReason', p_stop_reason),
    completed_at = finished_time,
    heartbeat_at = finished_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_completed', 'autonomous_sourcing_cycle',
    cycle_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number,
      'targetsCount', counted_targets,
      'resolvedCount', counted_resolved,
      'unresolvedCount', counted_unresolved,
      'pendingCount', counted_pending,
      'personasReady', counted_ready,
      'personasReused', counted_reused,
      'personasSkipped', counted_skipped,
      'personasNotReached', counted_not_reached,
      'searchesPersisted', counted_persisted,
      'searchesFailed', counted_failed,
      'searchesAmbiguous', counted_ambiguous,
      'searchesNotSent', counted_not_sent,
      'profilesStored', counted_profiles,
      'suppressedCount', counted_suppressed,
      'costMicroUsd', cycle_record.cost_micro_usd,
      'stopReason', p_stop_reason),
    finished_time
  );

  return query select 'completed'::text, counted_targets, counted_resolved,
    counted_unresolved, counted_pending;
end
$function$;

create or replace function private.dead_letter_autonomous_sourcing_cycle(p_cycle_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  dead_lettered_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_run_record.lease_expires_at;
    return;
  end if;

  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_personas(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_searches(cycle_record.id);

  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'failed',
    failure_reason = 'workflow_retries_exhausted',
    completed_at = dead_lettered_time,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;
  update app.job_runs as job_run_row set
    status = 'dead_lettered'::app.work_status,
    error_code = 'workflow_retries_exhausted',
    completed_at = dead_lettered_time,
    heartbeat_at = dead_lettered_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_dead_lettered', 'autonomous_sourcing_cycle',
    cycle_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number),
    dead_lettered_time
  );
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Redaction leaves a profile an autonomous result still references
-- ---------------------------------------------------------------------------

-- The live body is the one 20261116100300 patched. The new clause sits beside
-- the calibration-sample hold, and the anchor is checked once.
do $patch$
declare
  definition text;
  marker constant text := $old$      and not exists (
        select 1 from app.sourcing_label_samples as sample
        where sample.profile_snapshot_id = snapshot.id
          and sample.retain_until > p_now
      )$old$;
  replacement constant text := $new$      and not exists (
        select 1 from app.sourcing_label_samples as sample
        where sample.profile_snapshot_id = snapshot.id
          and sample.retain_until > p_now
      )
      and not exists (
        select 1 from app.autonomous_sourcing_results as autonomous_result
        where autonomous_result.profile_snapshot_id = snapshot.id
      )$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected redact_expired_filtered_profile_snapshots calibration hold';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

comment on function private.redact_expired_filtered_profile_snapshots(integer, timestamptz) is
  'S1 (PRO-300, PRO-350, PRO-634): redacts a filtered-only person profile snapshot 30 days after the newest filtered sourcing_run_results row that referenced it -- never one an eligible result, a candidate evaluation, a candidacy, a person highlight or an autonomous sourcing result still references, and never one a calibration sample still retains (app.sourcing_label_samples.retain_until after p_now). Bounded batch, for update skip locked.';

-- ---------------------------------------------------------------------------
-- 9. Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_counts_are_valid(jsonb, text[]) is
  'PRO-634. True when a counts object has exactly the given keys and every value is a whole number from zero up to nine digits. Used by the searches table check and the persist door. Granted to no role.';
comment on function private.autonomous_sourcing_search_reserve_micro_usd(integer) is
  'PRO-634. What one search for that many results holds against the caps before its cost is known, and is charged when its cost is unreported or lost to a crash: the Exa price for the result count. Granted to no role.';
comment on function private.autonomous_sourcing_search_blocker(uuid, bigint) is
  'PRO-634. Why a cycle''s next search may not be sent now, or null: not_enabled (no settings row, the switch off or paused), role_inactive, cycle_cap_reached or monthly_cap_reached (spend so far plus the reserve of every dispatched search plus the new reserve would pass the cap), or waiting (a normal sourcing search is active on the Role). The first that applies is returned. Granted to no role.';
comment on function private.not_send_autonomous_sourcing_search(uuid, text) is
  'PRO-634. Marks a planned search not_sent with a closed reason and no cost, so a later cycle plans the company again. Granted to no role.';
comment on function private.interrupt_autonomous_sourcing_searches(uuid) is
  'PRO-634. Settles every search of a cycle a lapsed lease left dispatched as ambiguous with search_interrupted, charges each the reserve for its result count and adds the charge to the cycle, so the search is never sent again. Returns how many were settled. Granted to no role.';
comment on function private.claim_autonomous_sourcing_search_stage(uuid) is
  'PRO-634. Worker claim of one cycle''s job run for the search stage, with a 660 second lease. A live lease returns busy with its expiry; a finished cycle or job returns stale; a cycle whose personas were never planned returns invalid_state. A lapsed lease first settles the previous claimant''s dispatching lookups, drafting personas and dispatched searches, and pending personas become not_reached. The first claim plans one planned search for each ready persona whose company is still queued and not excluded, in persona order up to the policy''s companies per cycle, and moves the cycle to searching. Returns the planned searches with their company and persona. Outcomes: claimed, busy, stale, invalid_state, not_found. Worker only.';
comment on function private.claim_autonomous_sourcing_search(uuid, uuid, uuid, text) is
  'PRO-634. Worker pre-check of one planned search before a gate slot is spent, fenced by the claim token and lease. query_refused marks the search not_sent without a check. Otherwise the blocker runs: a normal search in the way returns waiting and writes nothing; the switch, the Role and both caps mark the search not_sent with that reason. Returns the result count and reserve on claimed. Outcomes: claimed, skipped, waiting, not_enabled, role_inactive, cycle_cap_reached, monthly_cap_reached, already_settled, stale, not_found, invalid_request. Worker only.';
comment on function private.mark_autonomous_sourcing_search_dispatched(uuid, uuid, uuid, text, integer) is
  'PRO-634. Worker door between the query and the provider. Under the Role''s no-key-update lock, which the normal search request also takes, it checks the caps and the wait again, then marks the planned search dispatched with its query and result count and renews the lease. A refusal for a cap, the switch or an inactive Role marks the search not_sent; a normal search in the way returns waiting and writes nothing. Outcomes: dispatched, waiting, not_enabled, role_inactive, cycle_cap_reached, monthly_cap_reached, already_settled, stale, not_found, invalid_request. Worker only.';
comment on function private.persist_autonomous_sourcing_results(uuid, uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb) is
  'PRO-634. Worker door that stores the people of one dispatched search and settles it in the same transaction. Per row it follows the Exa branch of persist_sourcing_run_chunk_bound: a person the Company suppressed leaves only a count, an unreadable URL raises 22023 and stores nothing, a person with a candidacy on the Role or an earlier autonomous result is counted and not stored again, and a result never points at a redacted profile. Stores the person, identifiers and profile snapshot, one awaiting_judgement result, then settles the search persisted with its counts and cost and adds them to the cycle. A search already persisted returns replayed. Outcomes: persisted, replayed, stale, lease_expired, connection_unavailable, invalid_request, not_found. Worker only.';
comment on function private.settle_autonomous_sourcing_search(uuid, text, bigint, boolean, text) is
  'PRO-634. Worker record of how a dispatched search ended without storing people: failed, ambiguous (charged the reserve when no cost was reported) or not_sent (cost zero). Not fenced by the claim, because a paid call must be recorded. A cost the provider reports for a search a crash left ambiguous replaces the reserve. Outcomes: settled, late_cost_recorded, unchanged, invalid_request, not_found. Worker only.';
comment on function private.claim_autonomous_sourcing_cycle(uuid) is
  'PRO-632, PRO-633, PRO-634. Worker claim of one cycle''s job run with a 660 second lease. A live lease returns busy with its expiry; a finished cycle or job returns stale. A lapsed lease first settles the previous claimant''s dispatching lookups, drafting persona attempts and dispatched searches as interrupted. The first claim moves the cycle from queued to planning and turns the pinned Role Brain version''s target_company items (at most 50, non-blank, one per normalized text) into mentioned targets, reusing a company the Role already has. Returns the targets that still need a lookup. Outcomes: claimed, busy, stale, not_found. Worker only.';
comment on function private.release_autonomous_sourcing_cycle(uuid, uuid) is
  'PRO-632, PRO-634. Worker end of one step''s claim between steps, so the next step claims cleanly. Refused while a lookup or a search is in flight. Outcomes: released, stale, invalid_state. Worker only.';
comment on function private.finalize_autonomous_sourcing_cycle(uuid, uuid, text) is
  'PRO-632, PRO-633, PRO-634. Worker end of a cycle: the cycle is completed with an optional stop reason and the number of companies with a ready persona, pending personas become not_reached, planned searches become not_sent with not_reached, the job run succeeds with the target, persona and search counts, and one autonomous_sourcing.cycle_completed audit row is written. Refused while a lookup, a persona attempt or a search is in flight. Outcomes: completed, replayed, stale, invalid_state, invalid_request. Worker only.';
comment on function private.dead_letter_autonomous_sourcing_cycle(uuid) is
  'PRO-632, PRO-633, PRO-634. Worker dead-lettering of a cycle whose workflow ran out of retries: dispatching lookups, drafting persona attempts and dispatched searches are interrupted, the cycle fails and the job run is dead-lettered with workflow_retries_exhausted. A live lease returns busy with its expiry. Outcomes: dead_lettered, replayed, busy, not_found. Worker only.';

revoke all privileges on function
  private.autonomous_sourcing_counts_are_valid(jsonb, text[]),
  private.autonomous_sourcing_search_reserve_micro_usd(integer),
  private.autonomous_sourcing_search_blocker(uuid, bigint),
  private.not_send_autonomous_sourcing_search(uuid, text),
  private.interrupt_autonomous_sourcing_searches(uuid),
  private.claim_autonomous_sourcing_search_stage(uuid),
  private.claim_autonomous_sourcing_search(uuid, uuid, uuid, text),
  private.mark_autonomous_sourcing_search_dispatched(uuid, uuid, uuid, text, integer),
  private.persist_autonomous_sourcing_results(uuid, uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb),
  private.settle_autonomous_sourcing_search(uuid, text, bigint, boolean, text),
  private.claim_autonomous_sourcing_cycle(uuid),
  private.release_autonomous_sourcing_cycle(uuid, uuid),
  private.finalize_autonomous_sourcing_cycle(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_cycle(uuid),
  private.redact_expired_filtered_profile_snapshots(integer, timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.claim_autonomous_sourcing_search_stage(uuid),
  private.claim_autonomous_sourcing_search(uuid, uuid, uuid, text),
  private.mark_autonomous_sourcing_search_dispatched(uuid, uuid, uuid, text, integer),
  private.persist_autonomous_sourcing_results(uuid, uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb),
  private.settle_autonomous_sourcing_search(uuid, text, bigint, boolean, text),
  private.claim_autonomous_sourcing_cycle(uuid),
  private.release_autonomous_sourcing_cycle(uuid, uuid),
  private.finalize_autonomous_sourcing_cycle(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_cycle(uuid),
  private.redact_expired_filtered_profile_snapshots(integer, timestamptz)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.autonomous_sourcing_counts_are_valid(jsonb,text[])') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_search_reserve_micro_usd(integer)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_search_blocker(uuid,bigint)') is null
    or pg_catalog.to_regprocedure('private.not_send_autonomous_sourcing_search(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.interrupt_autonomous_sourcing_searches(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.claim_autonomous_sourcing_search_stage(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.claim_autonomous_sourcing_search(uuid,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.mark_autonomous_sourcing_search_dispatched(uuid,uuid,uuid,text,integer)') is null
    or pg_catalog.to_regprocedure(
      'private.persist_autonomous_sourcing_results(uuid,uuid,uuid,uuid,jsonb,bigint,boolean,integer,jsonb)') is null
    or pg_catalog.to_regprocedure(
      'private.settle_autonomous_sourcing_search(uuid,text,bigint,boolean,text)') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_results_snapshot_idx') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches_cycle_status_idx') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_searches'::pg_catalog.regclass
        and attribute_row.attname in (
          'query_text', 'num_results', 'cost_reported', 'returned_count', 'drop_counts_json')
        and not attribute_row.attisdropped
      having pg_catalog.count(*) = 5)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname = 'searches_planned_at'
        and not attribute_row.attisdropped)
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)'))
      not like '%app.autonomous_sourcing_results%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.claim_autonomous_sourcing_cycle(uuid)'))
      not like '%interrupt_autonomous_sourcing_searches%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)'))
      not like '%not_reached%' then
    raise exception 'The autonomous sourcing search objects are incomplete.';
  end if;

  -- No runtime role may call a helper.
  if exists (
    select 1
    from (values
      ('private.autonomous_sourcing_counts_are_valid(jsonb,text[])'),
      ('private.autonomous_sourcing_search_reserve_micro_usd(integer)'),
      ('private.autonomous_sourcing_search_blocker(uuid,bigint)'),
      ('private.not_send_autonomous_sourcing_search(uuid,text)'),
      ('private.interrupt_autonomous_sourcing_searches(uuid)')
    ) as helper(signature)
    cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')
  ) then
    raise exception 'A search helper is callable by a runtime role.';
  end if;
end
$check$;

-- Purely additive: five nullable columns and new checks over an empty searches
-- table, one nullable cycle column and a wider stop-reason check, an index, new
-- doors no older build calls, and replaced doors that keep their signatures and
-- result shapes. Both runtimes call the new doors and read the new vocabulary,
-- so the head and both runtime minimums move to this revision; an older build
-- never calls them, so the ledger floor stays put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261120005345', '20261117030958', null);

reset search_path;
reset role;

commit;
