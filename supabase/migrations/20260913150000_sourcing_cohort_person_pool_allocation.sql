-- PRO-203: a company cohort route can resolve companies and still match no
-- person, because its person Search ANDs the route template, the exclusions
-- and the cohort's company identities, and nothing measured that narrowed
-- request. Each resolved cohort's narrowed person request is now counted with
-- one fenced `limit: 1` Search before any person Search, and one immutable,
-- deterministic allocation per Run generation moves the share of a cohort that
-- matched no company, or too few people, to the other routes within the batch
-- and the pinned reservation. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260913150000', '20260908022000', null);

-- Reviewed function bodies are patched in place so every untouched line keeps
-- its reviewed bytes. A patch that does not match its exact expected
-- occurrence count aborts the migration.
create function private.pro_203_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text,
  p_occurrences integer default 1
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  occurrences integer;
begin
  definition := pg_catalog.pg_get_functiondef(p_function);
  occurrences := (
    pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, p_old, ''))
  ) / pg_catalog.length(p_old);
  if occurrences is distinct from p_occurrences then
    raise exception 'PRO-203 could not patch %: matched % time(s), expected %',
      p_function, occurrences, p_occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- One `limit: 1` count per company cohort route, pinned per Run beside the
-- Company Search ceiling: at most four routes at 30 milli-credits.
alter table app.sourcing_run_jobs
  add column company_cohort_probe_maximum_milli_credits bigint not null default 0,
  add constraint sourcing_run_jobs_company_cohort_probe_ceiling_check
    check (company_cohort_probe_maximum_milli_credits between 0 and 120);

select private.pro_203_patch_function(
  'private.protect_sourcing_run_job()',
  'new.enrichment_maximum_milli_credits,',
  'new.enrichment_maximum_milli_credits,new.company_cohort_probe_maximum_milli_credits,'
);
select private.pro_203_patch_function(
  'private.protect_sourcing_run_job()',
  'old.enrichment_maximum_milli_credits,',
  'old.enrichment_maximum_milli_credits,old.company_cohort_probe_maximum_milli_credits,'
);

select private.pro_203_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$    member_replacement_requests_maximum,work_generation,
    company_cohort_maximum_milli_credits
  ) values ($old$,
  $new$    member_replacement_requests_maximum,work_generation,
    company_cohort_maximum_milli_credits,company_cohort_probe_maximum_milli_credits
  ) values ($new$
);
select private.pro_203_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$      from pg_catalog.jsonb_array_elements(routes_value) route_item
      where route_item->>'kind'='company_cohort')
  );$old$,
  $new$      from pg_catalog.jsonb_array_elements(routes_value) route_item
      where route_item->>'kind'='company_cohort'),
    (select pg_catalog.count(*)*30
      from pg_catalog.jsonb_array_elements(routes_value) route_item
      where route_item->>'kind'='company_cohort')
  );$new$
);

-- A cohort route's person-pool count is a pool probe whose subject is the
-- exact Run generation and route. It reuses the probe row, the `strategy_probe`
-- attempt ledger, the Search permit, the token gate and probe settlement.
alter table app.strategy_pool_probes
  add column sourcing_run_id uuid
    references app.sourcing_runs(id) on delete restrict,
  add column sourcing_run_generation bigint,
  add column sourcing_route_ordinal smallint,
  drop constraint strategy_pool_probes_subject_check,
  add constraint strategy_pool_probes_subject_check check ((
    pg_catalog.num_nonnulls(
      strategy_version_id, strategy_generation_candidate_id, sourcing_run_id
    ) = 1
    and (sourcing_run_id is null) = (sourcing_run_generation is null)
    and (sourcing_run_id is null) = (sourcing_route_ordinal is null)
    and (sourcing_run_generation is null
      or sourcing_run_generation between 1 and 9007199254740991)
    and (sourcing_route_ordinal is null or sourcing_route_ordinal between 0 and 3)
  ) is true);
create unique index strategy_pool_probes_sourcing_route_key
  on app.strategy_pool_probes(
    sourcing_run_id, sourcing_run_generation, sourcing_route_ordinal
  )
  where sourcing_run_id is not null;

create or replace function private.guard_strategy_pool_probe()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' or old.status <> 'calling' or
    (new.id, new.role_id, new.strategy_version_id,
     new.strategy_generation_candidate_id, new.route_id, new.compiler_id,
     new.mapping_contract_id, new.as_of_date, new.filter_hash, new.request_hash,
     new.provider_connection_id, new.requested_by_member_id, new.claim_expires_at,
     new.correlation_id, new.created_at, new.sourcing_run_id,
     new.sourcing_run_generation, new.sourcing_route_ordinal)
    is distinct from
    (old.id, old.role_id, old.strategy_version_id,
     old.strategy_generation_candidate_id, old.route_id, old.compiler_id,
     old.mapping_contract_id, old.as_of_date, old.filter_hash, old.request_hash,
     old.provider_connection_id, old.requested_by_member_id, old.claim_expires_at,
     old.correlation_id, old.created_at, old.sourcing_run_id,
     old.sourcing_run_generation, old.sourcing_route_ordinal)
  then
    raise exception using errcode = '55000',
      message = 'Strategy pool probe history is immutable.';
  end if;
  return new;
end
$function$;

-- One frozen row per route of one Run generation: the planned share, the limit
-- the route dispatches and why they differ.
create table app.sourcing_run_route_allocations (
  sourcing_run_id uuid not null,
  generation bigint not null,
  route_ordinal smallint not null,
  planned_limit integer not null,
  effective_limit integer not null,
  reason text not null,
  person_pool_total bigint,
  strategy_pool_probe_id uuid
    references app.strategy_pool_probes(id) on delete restrict,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_route_allocations_pkey
    primary key (sourcing_run_id, generation, route_ordinal),
  constraint sourcing_run_route_allocations_route_fkey
    foreign key (sourcing_run_id, route_ordinal)
    references app.sourcing_run_routes(sourcing_run_id, route_ordinal)
    on delete restrict,
  constraint sourcing_run_route_allocations_values_check check ((
    generation between 1 and 9007199254740991
    and route_ordinal between 0 and 3
    and planned_limit between 25 and 500
    and (effective_limit = 0 or effective_limit between 25 and 500)
    and (person_pool_total is null
      or person_pool_total between 0 and 9007199254740991)
    and (strategy_pool_probe_id is null) = (person_pool_total is null)
    and (
      (reason = 'unchanged' and effective_limit = planned_limit)
      or (reason = 'received_share' and effective_limit > planned_limit)
      or (reason = 'released_empty_cohort' and effective_limit = 0
        and person_pool_total is null)
      or (reason = 'released_empty_pool' and effective_limit = 0
        and person_pool_total < 25)
      or (reason = 'trimmed_to_pool' and effective_limit = person_pool_total
        and effective_limit < planned_limit)
    )
  ) is true)
);
create index sourcing_run_route_allocations_probe_idx
  on app.sourcing_run_route_allocations(strategy_pool_probe_id)
  where strategy_pool_probe_id is not null;

comment on table app.sourcing_run_route_allocations is
  'Immutable per-generation route limits of one Sourcing Run: each route''s planned share, the limit it dispatches and why, frozen once every company cohort route was resolved and its narrowed person pool counted. No Person data.';

create function private.protect_sourcing_run_route_allocations()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception using errcode = '55000',
    message = 'Sourcing Run route allocations are immutable.';
end
$function$;

create trigger sourcing_run_route_allocations_immutable
before update or delete on app.sourcing_run_route_allocations
for each row execute function private.protect_sourcing_run_route_allocations();

alter table app.sourcing_run_route_allocations enable row level security;
revoke all privileges on table app.sourcing_run_route_allocations
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant select on table app.sourcing_run_route_allocations to provena_backup;
create policy sourcing_run_route_allocations_backup_select
  on app.sourcing_run_route_allocations for select to provena_backup using (true);

-- A released route gives its whole share away and never searches people.
create function private.sourcing_run_route_is_released(
  p_sourcing_run_id uuid,
  p_generation bigint,
  p_route_ordinal integer
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (
    select 1 from app.sourcing_run_route_allocations allocation_row
    where allocation_row.sourcing_run_id = p_sourcing_run_id
      and allocation_row.generation = p_generation
      and allocation_row.route_ordinal = p_route_ordinal
      and allocation_row.effective_limit = 0
  )
$function$;

create function private.sourcing_run_released_route_count(
  p_sourcing_run_id uuid,
  p_generation bigint
)
returns integer
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.count(*)::integer
  from app.sourcing_run_route_allocations allocation_row
  where allocation_row.sourcing_run_id = p_sourcing_run_id
    and allocation_row.generation = p_generation
    and allocation_row.effective_limit = 0
$function$;

create function private.sourcing_run_route_allocation_json(
  p_sourcing_run_id uuid,
  p_generation bigint,
  p_route_ordinal integer
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'routeOrdinal', allocation_row.route_ordinal,
    'plannedLimit', allocation_row.planned_limit,
    'effectiveLimit', allocation_row.effective_limit,
    'reason', allocation_row.reason,
    'personPoolTotal', allocation_row.person_pool_total
  )
  from app.sourcing_run_route_allocations allocation_row
  where allocation_row.sourcing_run_id = p_sourcing_run_id
    and allocation_row.generation = p_generation
    and allocation_row.route_ordinal = p_route_ordinal
$function$;

-- Released rows go one at a time to the route with the highest share per row
-- already received (share / (received + 1), ties to the earlier route), while
-- that route has capacity left. Returns the rows each route receives; rows no
-- route can take stay unabsorbed.
create function private.distribute_released_route_rows(
  p_released integer,
  p_shares integer[],
  p_capacities integer[]
)
returns integer[]
language plpgsql
immutable
set search_path = ''
as $function$
declare
  route_count integer := coalesce(pg_catalog.array_length(p_shares, 1), 0);
  received integer[];
  remaining integer := greatest(coalesce(p_released, 0), 0);
  chosen integer;
  route_index integer;
begin
  if route_count = 0
    or coalesce(pg_catalog.array_length(p_capacities, 1), 0) <> route_count
  then
    return null;
  end if;
  received := pg_catalog.array_fill(0, array[route_count]);
  while remaining > 0 loop
    chosen := null;
    for route_index in 1 .. route_count loop
      if coalesce(p_shares[route_index], 0) > 0
        and received[route_index] < coalesce(p_capacities[route_index], 0)
        and (chosen is null
          or p_shares[route_index]::bigint * (received[chosen] + 1)
            > p_shares[chosen]::bigint * (received[route_index] + 1))
      then
        chosen := route_index;
      end if;
    end loop;
    exit when chosen is null;
    received[chosen] := received[chosen] + 1;
    remaining := remaining - 1;
  end loop;
  return received;
end
$function$;

-- Worker admission of one resolved cohort route's person-pool count: the same
-- lock order, account proof, billing stops, endpoint spacing and token gate as
-- every other Search admission, and a 30 milli-credit calling fence committed
-- before HTTP within the Run's pinned probe ceiling. A settled count answers
-- again without a call; an ambiguous count stays unmeasured and is never
-- re-sent.
create function private.admit_company_cohort_person_probe(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_route_ordinal integer,
  p_claim_token uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_row app.roles%rowtype;
  company_row app.companies%rowtype;
  route_record app.sourcing_run_routes%rowtype;
  cohort_record app.sourcing_run_route_cohorts%rowtype;
  probe_record app.strategy_pool_probes%rowtype;
  probe_attempt app.sourcing_provider_attempts%rowtype;
  connection app.provider_connections%rowtype;
  gate app.sourcing_endpoint_call_gates%rowtype;
  effect record;
  proof jsonb;
  token_result jsonb;
  probe_request jsonb;
  probe_hash text;
  now_value timestamptz;
  wait_until timestamptz;
  rate_limit numeric;
  token_limit numeric;
  probe_id_value uuid := pg_catalog.gen_random_uuid();
  attempt_id_value uuid := pg_catalog.gen_random_uuid();
  permit_id_value uuid := pg_catalog.gen_random_uuid();
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_route_ordinal is null or p_route_ordinal not between 0 and 3
    or p_claim_token is null or p_correlation_id is null
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id = p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into company_row from app.companies where id = job.company_id for share;
  select * into role_row from app.roles where id = job.role_id for share;
  select * into run_record from app.sourcing_runs
  where id = p_sourcing_run_id and source = 'crust_search' for update;
  select * into job_record from app.job_runs where id = job.job_run_id;
  if run_record.id is null or job.work_generation <> p_expected_generation
    or job_record.correlation_id <> p_correlation_id
    or run_record.status in ('completed', 'failed', 'cancelled')
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if company_row.status <> 'active' or company_row.archived_at is not null
    or role_row.status <> 'active' or role_row.archived_at is not null
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  select * into route_record from app.sourcing_run_routes
  where sourcing_run_id = run_record.id and route_ordinal = p_route_ordinal;
  if route_record.sourcing_run_id is null
    or route_record.kind <> 'company_cohort'
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_company_cohort');
  end if;
  select * into cohort_record from app.sourcing_run_route_cohorts
  where sourcing_run_id = run_record.id and generation = p_expected_generation
    and route_ordinal = p_route_ordinal;
  if cohort_record.outcome is distinct from 'resolved' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_resolved');
  end if;

  -- Same lock order as Search, import and every pool probe admission:
  -- endpoint permit, token gate, then the global connection.
  gate := private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(attempt_id_value, 'search', null, false);
  select * into connection from app.provider_connections
  where provider = 'crust' and scope_type = 'global' and scope_key = 'global'
  for update;
  now_value := pg_catalog.clock_timestamp();

  select * into probe_record from app.strategy_pool_probes
  where sourcing_run_id = run_record.id
    and sourcing_run_generation = p_expected_generation
    and sourcing_route_ordinal = p_route_ordinal
  for update;
  if probe_record.id is not null and probe_record.status = 'calling' then
    select * into probe_attempt from app.sourcing_provider_attempts
    where work_kind = 'strategy_probe' and strategy_pool_probe_id = probe_record.id
    for update;
    if probe_attempt.id is not null and probe_attempt.state = 'calling'
      and probe_attempt.lease_expires_at <= now_value
    then
      update app.strategy_pool_probes
      set status = 'unknown', error_code = 'provider_call_ambiguous',
        observed_at = now_value, updated_at = now_value
      where id = probe_record.id and status = 'calling'
      returning * into probe_record;
      update app.sourcing_provider_attempts
      set state = 'unknown', completed_at = now_value, updated_at = now_value,
        usage_outcome = 'unknown', error_code = 'provider_call_ambiguous'
      where id = probe_attempt.id and state = 'calling';
      perform private.mark_provider_effect_ambiguous('provider_effect:crust',
        'v1|strategy_pool_probe|' || probe_attempt.id::text,
        'provider_call_ambiguous');
      update app.sourcing_endpoint_call_gates
      set permit_id = null, attempt_id = null, work_id = null, generation = null,
        claim_token = null, acquired_at = null, expires_at = null,
        last_released_at = now_value
      where endpoint = 'search' and attempt_id = probe_attempt.id
        and permit_id = probe_attempt.permit_id;
    end if;
  end if;
  if probe_record.id is not null then
    return case probe_record.status
      when 'succeeded' then pg_catalog.jsonb_build_object('schemaVersion',1,
        'outcome','measured','totalCount',probe_record.total_count)
      when 'calling' then pg_catalog.jsonb_build_object('schemaVersion',1,
        'outcome','wait','retryAfterMs',least(125000, greatest(1000,
          pg_catalog.ceil(extract(epoch from
            coalesce(probe_attempt.lease_expires_at, probe_record.claim_expires_at)
            - now_value) * 1000)::bigint + 1000)))
      else pg_catalog.jsonb_build_object('schemaVersion',1,
        'outcome','unmeasured','reasonCode',probe_record.error_code) end;
  end if;

  -- Runs requested before PRO-203 pinned no probe ceiling: they keep their
  -- planned limits.
  if (
    select pg_catalog.count(*) + 1
    from app.strategy_pool_probes spent
    where spent.sourcing_run_id = run_record.id
      and spent.sourcing_run_generation = p_expected_generation
  ) * 30 > job.company_cohort_probe_maximum_milli_credits then
    return pg_catalog.jsonb_build_object('schemaVersion',1,
      'outcome','unmeasured','reasonCode','company_cohort_probe_budget_unavailable');
  end if;

  proof := private.sourcing_search_admission_proof(
    connection.config_json -> 'sourcingSearchAdmissionV1', now_value);
  if connection.id is null or connection.status = 'revoked' or proof is null
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.config_json ? 'sourcingSearchBillingV1'
    or connection.last_error_code = 'provider_discovery_billed'
    or (proof -> 'creditsRemaining' <> 'null'::jsonb
      and (proof ->> 'creditsRemaining')::numeric < 0.03)
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,
      'outcome','unmeasured','reasonCode','capability_unavailable');
  end if;
  wait_until := greatest(gate.next_allowed_at, gate.cooldown_until,
    case when gate.permit_id is not null then gate.expires_at end);
  if gate.permit_id is not null or wait_until > now_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait',
      'retryAfterMs', least(125000, greatest(1000,
        pg_catalog.ceil(extract(epoch from wait_until - now_value) * 1000)::bigint)));
  end if;
  rate_limit := (proof ->> 'rateLimitRpm')::numeric;
  token_limit := case when proof -> 'tokenLimitRpm' <> 'null'::jsonb
    then (proof ->> 'tokenLimitRpm')::numeric end;
  token_result := private.admit_crust_token_rate(attempt_id_value, 'search', token_limit, true);
  if token_result ->> 'outcome' <> 'admitted' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000);
  end if;

  -- Exactly the closed pool-probe request over the frozen person request's
  -- filters, identified like every other pool probe.
  probe_request := pg_catalog.jsonb_build_object(
    'fields', pg_catalog.jsonb_build_array('crustdata_person_id'),
    'filters', cohort_record.person_request_json -> 'filters',
    'limit', 1,
    'sorts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'crustdata_person_id', 'order', 'asc'))
  );
  probe_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'apiVersion', job.api_version,
      'compilerId', job.compiler_id,
      'mappingContractId', job.mapping_contract_id,
      'purpose', 'strategy_pool_probe',
      'request', probe_request,
      'schemaVersion', 1
    )
  ));
  insert into app.strategy_pool_probes (
    id, role_id, strategy_version_id, strategy_generation_candidate_id, route_id,
    compiler_id, mapping_contract_id, as_of_date, filter_hash, request_hash,
    provider_connection_id, requested_by_member_id, status, claim_expires_at,
    correlation_id, sourcing_run_id, sourcing_run_generation,
    sourcing_route_ordinal
  ) values (
    probe_id_value, job.role_id, null, null, route_record.child_id,
    job.compiler_id, job.mapping_contract_id, job.as_of_date_utc,
    private.strategy_sha256(private.strategy_canonical_json(probe_request -> 'filters')),
    probe_hash, connection.id, job.requester_member_id, 'calling',
    now_value + interval '2 minutes', p_correlation_id, run_record.id,
    p_expected_generation, p_route_ordinal
  );
  insert into app.sourcing_provider_attempts (
    id, provider_connection_id, provider, endpoint, work_kind, work_id,
    strategy_pool_probe_id, generation, attempt_number, idempotency_key,
    request_hash, request_cardinality, max_credits_milli, state, claim_token,
    permit_id, lease_expires_at
  ) values (
    attempt_id_value, connection.id, 'crust', 'search', 'strategy_probe',
    probe_id_value, probe_id_value, 0, 1,
    'strategy-pool-probe:' || probe_id_value::text, probe_hash, 1, 30,
    'reserved', p_claim_token, permit_id_value, now_value + interval '2 minutes'
  );
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|strategy_pool_probe|' || attempt_id_value::text,
    'v1|strategy_pool_probe|' || attempt_id_value::text, 120);
  if effect.outcome <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'Company cohort person probe effect unavailable.';
  end if;
  update app.sourcing_endpoint_call_gates
  set permit_id = permit_id_value, attempt_id = attempt_id_value,
    work_id = probe_id_value, generation = 0, claim_token = p_claim_token,
    acquired_at = now_value, expires_at = now_value + interval '60 seconds',
    next_allowed_at = now_value + pg_catalog.ceil(60000 / rate_limit) * interval '1 millisecond'
  where endpoint = 'search';
  update app.sourcing_provider_attempts
  set state = 'calling', possible_dispatch_at = now_value, updated_at = now_value
  where id = attempt_id_value;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','admitted',
    'probeId',probe_id_value,'attemptId',attempt_id_value,
    'claimToken',p_claim_token,'routeOrdinal',p_route_ordinal,
    'compilerId',job.compiler_id,'mappingContractId',job.mapping_contract_id,
    'request',probe_request,'requestHash',probe_hash);
end
$function$;

-- Worker door that freezes one Run generation's route limits. A cohort that
-- matched no company, or whose counted person pool is below the 25-row route
-- minimum, releases its whole share; one whose pool is below its limit keeps
-- only its pool. Released rows go, one at a time by highest share-per-row
-- quotient (ties to the earlier route), to routes that can take them: a
-- filtered route up to 500 and its pinned pool estimate, a ranked route up to
-- the 100-row relevance window, and a counted cohort up to its pool. The batch
-- total never grows, so the pinned Search reservation holds. Refused, unknown
-- and uncounted cohorts keep their planned limits.
create function private.allocate_sourcing_run_routes(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  route_row record;
  route_count integer;
  planned integer[] := array[]::integer[];
  effective integer[] := array[]::integer[];
  capacity integer[] := array[]::integer[];
  shares integer[] := array[]::integer[];
  received integer[] := array[]::integer[];
  reasons text[] := array[]::text[];
  pool_totals bigint[] := array[]::bigint[];
  probe_ids uuid[] := array[]::uuid[];
  cohort_outcome text;
  counted app.strategy_pool_probes%rowtype;
  cap integer;
  freed integer := 0;
  route_index integer;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_correlation_id is null
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id = p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into run_record from app.sourcing_runs
  where id = p_sourcing_run_id and source = 'crust_search' for update;
  select * into job_record from app.job_runs where id = job.job_run_id;
  if run_record.id is null or job.work_generation <> p_expected_generation
    or job_record.correlation_id <> p_correlation_id
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;

  if not exists (
    select 1 from app.sourcing_run_route_allocations allocation_row
    where allocation_row.sourcing_run_id = run_record.id
      and allocation_row.generation = p_expected_generation
  ) then
    if run_record.status in ('completed', 'failed', 'cancelled') then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    if exists (
      select 1 from app.sourcing_run_routes cohort_route
      where cohort_route.sourcing_run_id = run_record.id
        and cohort_route.kind = 'company_cohort'
        and not exists (
          select 1 from app.sourcing_run_route_cohorts cohort_row
          where cohort_row.sourcing_run_id = run_record.id
            and cohort_row.generation = p_expected_generation
            and cohort_row.route_ordinal = cohort_route.route_ordinal
        )
    ) then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','incomplete');
    end if;
    if exists (
      select 1 from app.strategy_pool_probes live_probe
      where live_probe.sourcing_run_id = run_record.id
        and live_probe.sourcing_run_generation = p_expected_generation
        and live_probe.status = 'calling'
        and live_probe.claim_expires_at > now_value
    ) then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait',
        'retryAfterMs',least(125000, greatest(1000, (
          select pg_catalog.ceil(extract(epoch from
            pg_catalog.max(live_probe.claim_expires_at) - now_value) * 1000)::bigint + 1000
          from app.strategy_pool_probes live_probe
          where live_probe.sourcing_run_id = run_record.id
            and live_probe.sourcing_run_generation = p_expected_generation
            and live_probe.status = 'calling'
        ))));
    end if;

    select pg_catalog.count(*)::integer into route_count
    from app.sourcing_run_routes where sourcing_run_id = run_record.id;
    if route_count = 0 then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
    for route_row in
      select * from app.sourcing_run_routes
      where sourcing_run_id = run_record.id
      order by route_ordinal
    loop
      cap := case route_row.kind when 'ranked' then 100 else 500 end;
      planned := planned || route_row.requested_limit;
      effective := effective || route_row.requested_limit;
      shares := shares || route_row.share_percent;
      received := received || 0;
      reasons := reasons || 'unchanged'::text;
      pool_totals := pool_totals || null::bigint;
      probe_ids := probe_ids || null::uuid;
      route_index := route_row.route_ordinal + 1;
      if route_row.kind <> 'company_cohort' then
        capacity := capacity || greatest(0, least(cap::bigint,
          coalesce(route_row.probe_total_count, cap))::integer
          - route_row.requested_limit);
        continue;
      end if;
      select cohort_row.outcome into cohort_outcome
      from app.sourcing_run_route_cohorts cohort_row
      where cohort_row.sourcing_run_id = run_record.id
        and cohort_row.generation = p_expected_generation
        and cohort_row.route_ordinal = route_row.route_ordinal;
      capacity := capacity || 0;
      if cohort_outcome = 'empty' then
        effective[route_index] := 0;
        reasons[route_index] := 'released_empty_cohort';
      elsif cohort_outcome = 'resolved' then
        counted := null;
        select * into counted from app.strategy_pool_probes
        where sourcing_run_id = run_record.id
          and sourcing_run_generation = p_expected_generation
          and sourcing_route_ordinal = route_row.route_ordinal
          and status = 'succeeded';
        if counted.id is not null then
          pool_totals[route_index] := counted.total_count;
          probe_ids[route_index] := counted.id;
          if counted.total_count < 25 then
            effective[route_index] := 0;
            reasons[route_index] := 'released_empty_pool';
          elsif counted.total_count < route_row.requested_limit then
            effective[route_index] := counted.total_count::integer;
            reasons[route_index] := 'trimmed_to_pool';
          else
            capacity[route_index] := greatest(0,
              least(cap::bigint, counted.total_count)::integer
              - route_row.requested_limit);
          end if;
        end if;
      end if;
    end loop;

    for route_index in 1 .. route_count loop
      freed := freed + planned[route_index] - effective[route_index];
      if reasons[route_index] <> 'unchanged' then
        capacity[route_index] := 0;
      end if;
    end loop;
    received := private.distribute_released_route_rows(freed, shares, capacity);

    for route_index in 1 .. route_count loop
      if received[route_index] > 0 then
        effective[route_index] := planned[route_index] + received[route_index];
        reasons[route_index] := 'received_share';
      end if;
      insert into app.sourcing_run_route_allocations (
        sourcing_run_id, generation, route_ordinal, planned_limit,
        effective_limit, reason, person_pool_total, strategy_pool_probe_id,
        correlation_id
      ) values (
        run_record.id, p_expected_generation, route_index - 1,
        planned[route_index], effective[route_index], reasons[route_index],
        pool_totals[route_index], probe_ids[route_index], p_correlation_id
      );
    end loop;
  end if;

  return (
    select pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'outcome', 'allocated',
      'unabsorbedCount', pg_catalog.sum(allocation_row.planned_limit)
        - pg_catalog.sum(allocation_row.effective_limit),
      'routes', pg_catalog.jsonb_agg(
        private.sourcing_run_route_allocation_json(
          allocation_row.sourcing_run_id, allocation_row.generation,
          allocation_row.route_ordinal
        ) order by allocation_row.route_ordinal
      )
    )
    from app.sourcing_run_route_allocations allocation_row
    where allocation_row.sourcing_run_id = run_record.id
      and allocation_row.generation = p_expected_generation
  );
end
$function$;

-- A route dispatches its allocated limit; a released route is never reserved.
select private.pro_203_patch_function(
  'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)',
  E'  cohort_record app.sourcing_run_route_cohorts%rowtype;\nbegin',
  E'  cohort_record app.sourcing_run_route_cohorts%rowtype;\n  allocation_record app.sourcing_run_route_allocations%rowtype;\nbegin'
);
select private.pro_203_patch_function(
  'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)',
  $old$    route_limit:=route_record.requested_limit;
    route_ceiling_milli:=route_record.max_credits_milli;
    if route_request_hash<>private.strategy_sha256($old$,
  $new$    route_limit:=route_record.requested_limit;
    route_ceiling_milli:=route_record.max_credits_milli;
    select allocation_row.* into allocation_record
    from app.sourcing_run_route_allocations allocation_row
    where allocation_row.sourcing_run_id=run_record.id
      and allocation_row.generation=p_expected_generation
      and allocation_row.route_ordinal=p_route_ordinal;
    if allocation_record.sourcing_run_id is not null
      and allocation_record.effective_limit<>route_limit
    then
      if allocation_record.effective_limit=0 then
        return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
      end if;
      route_limit:=allocation_record.effective_limit;
      route_ceiling_milli:=route_limit::bigint*30;
      route_request:=pg_catalog.jsonb_set(
        route_request,'{limit}',pg_catalog.to_jsonb(route_limit)
      );
      route_request_hash:=private.strategy_sha256(
        private.strategy_canonical_json(pg_catalog.jsonb_build_object(
          'apiVersion',detail_record.api_version,
          'compilerId',detail_record.compiler_id,
          'mappingContractId',detail_record.mapping_contract_id,
          'request',route_request
        ))
      );
    end if;
    if route_request_hash<>private.strategy_sha256($new$
);

-- Released routes are neither completed nor failed routes.
select private.pro_203_patch_function(
  'private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid)',
  $old$    if exists (
      select 1 from app.sourcing_run_route_cohorts cohort_row$old$,
  $new$    if private.sourcing_run_route_is_released(
      p_sourcing_run_id, p_expected_generation, route_index
    ) then
      continue;
    end if;
    if exists (
      select 1 from app.sourcing_run_route_cohorts cohort_row$new$
);
select private.pro_203_patch_function(
  'private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid)',
  $old$'failedRouteCount',route_count - completed_count$old$,
  $new$'failedRouteCount',route_count - completed_count
        - private.sourcing_run_released_route_count(
          p_sourcing_run_id, p_expected_generation
        )$new$,
  2
);
select private.pro_203_patch_function(
  'private.settle_sourcing_run_route_retrieval(uuid,uuid,bigint,timestamp with time zone)',
  $old$  from app.sourcing_run_routes route_row
  where route_row.sourcing_run_id = p_sourcing_run_id;$old$,
  $new$  from app.sourcing_run_routes route_row
  where route_row.sourcing_run_id = p_sourcing_run_id
    and not private.sourcing_run_route_is_released(
      p_sourcing_run_id, p_generation, route_row.route_ordinal
    );$new$
);
select private.pro_203_patch_function(
  'private.reconcile_sourcing_run(uuid,uuid)',
  $old$      and cohort_row.outcome<>'resolved'
  ) then
    search_failure_count:=1;$old$,
  $new$      and cohort_row.outcome<>'resolved'
      and not private.sourcing_run_route_is_released(
        p_sourcing_run_id,detail_record.work_generation,cohort_row.route_ordinal
      )
  ) then
    search_failure_count:=1;$new$
);
select private.pro_203_patch_function(
  'private.reconcile_sourcing_run(uuid,uuid)',
  $old$          and failed_cohort.outcome<>'resolved'
      )
  );$old$,
  $new$          and failed_cohort.outcome<>'resolved'
      )
      and not private.sourcing_run_route_is_released(
        p_sourcing_run_id,detail_record.work_generation,route_row.route_ordinal
      )
  );$new$
);

-- Members see each route's allocation and a released route's state.
select private.pro_203_patch_function(
  'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)',
  $old$        'searchState', coalesce(latest_attempt.state, ($old$,
  $new$        'searchState', coalesce(latest_attempt.state,
          case when private.sourcing_run_route_is_released(
            run_record.id, detail_record.work_generation, route_ordinal_value
          ) then 'released' end, ($new$
);
select private.pro_203_patch_function(
  'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)',
  $old$        'retrievalFitCounts', fit_counts,
        'cohort', ($old$,
  $new$        'retrievalFitCounts', fit_counts,
        'allocation', private.sourcing_run_route_allocation_json(
          run_record.id, detail_record.work_generation, route_ordinal_value
        ),
        'cohort', ($new$
);

drop function private.pro_203_patch_function(pg_catalog.regprocedure, text, text, integer);

revoke all privileges on function
  private.protect_sourcing_run_route_allocations(),
  private.sourcing_run_route_is_released(uuid,bigint,integer),
  private.sourcing_run_released_route_count(uuid,bigint),
  private.sourcing_run_route_allocation_json(uuid,bigint,integer),
  private.distribute_released_route_rows(integer,integer[],integer[]),
  private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid),
  private.allocate_sourcing_run_routes(uuid,bigint,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid),
  private.allocate_sourcing_run_routes(uuid,bigint,uuid)
to provena_worker;

reset search_path;
reset role;
commit;
