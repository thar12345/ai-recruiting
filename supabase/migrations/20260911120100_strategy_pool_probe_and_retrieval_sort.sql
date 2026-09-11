-- A5-16: bounded retrieval order, an explicit fenced pool-size probe, and the
-- read that lets the Strategy workspace surface an unbounded location rule.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260911120100', '20260908022000', null);

-- Historical frozen requests keep the identity-only order; new requests read
-- recently updated profiles first with the same identity tiebreak.
create or replace function private.sourcing_request_v1_is_valid(p_request jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.jsonb_typeof(p_request) = 'object'
    and private.strategy_json_has_exact_keys(
      p_request,
      case when p_request ? 'post_processing'
        then array['fields','filters','limit','post_processing','sorts']::text[]
        else array['fields','filters','limit','sorts']::text[] end
    )
    and p_request -> 'fields' = '[
      "crustdata_person_id",
      "basic_profile.name",
      "basic_profile.headline",
      "basic_profile.current_title",
      "basic_profile.location",
      "professional_network.profile_picture_permalink",
      "social_handles.professional_network_identifier.profile_url",
      "experience.employment_details.current",
      "experience.employment_details.past",
      "education.schools"
    ]'::jsonb
    and pg_catalog.jsonb_typeof(p_request -> 'filters') = 'object'
    and pg_catalog.jsonb_typeof(p_request -> 'limit') = 'number'
    and (p_request ->> 'limit') ~ '^[0-9]+$'
    and (p_request ->> 'limit')::integer between 100 and 500
    and p_request -> 'sorts' in (
      '[{"field":"crustdata_person_id","order":"asc"}]'::jsonb,
      '[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    )
    and (
      not (p_request ? 'post_processing')
      or (
        private.strategy_json_has_exact_keys(
          p_request -> 'post_processing', array['exclude_profiles']::text[]
        )
        and pg_catalog.jsonb_typeof(
          p_request #> '{post_processing,exclude_profiles}'
        ) = 'array'
        and pg_catalog.jsonb_array_length(
          p_request #> '{post_processing,exclude_profiles}'
        ) between 1 and 5000
      )
    )
$function$;

-- One row per explicit Member estimate. Only the provider total survives; no
-- profile, literal or provider request ID is stored here.
create table app.strategy_pool_probes (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  role_id uuid not null references app.roles(id) on delete restrict,
  strategy_version_id uuid not null references app.strategy_versions(id) on delete restrict,
  route_id text,
  compiler_id text not null,
  mapping_contract_id text not null,
  as_of_date date not null,
  filter_hash text not null,
  request_hash text not null,
  provider_connection_id uuid not null references app.provider_connections(id) on delete restrict,
  requested_by_member_id uuid not null references app.members(id) on delete restrict,
  status text not null,
  total_count bigint,
  credits_used_milli bigint,
  error_code text,
  claim_expires_at timestamptz not null,
  observed_at timestamptz,
  expires_at timestamptz,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_pool_probes_route_check check((
    route_id is null or route_id ~ '^[a-z][a-z0-9_]{0,63}$') is true),
  constraint strategy_pool_probes_contract_check check((
    compiler_id = 'strategy-crustdata-compiler-v2'
    and mapping_contract_id = 'crust-person-search-2025-11-01.strategy-filters-v2') is true),
  constraint strategy_pool_probes_hash_check check((
    filter_hash ~ '^[0-9a-f]{64}$' and request_hash ~ '^[0-9a-f]{64}$') is true),
  constraint strategy_pool_probes_count_check check((
    (total_count is null or total_count between 0 and 9007199254740991)
    and (credits_used_milli is null or credits_used_milli between 0 and 9007199254740991)) is true),
  constraint strategy_pool_probes_error_check check((
    error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,79}$') is true),
  constraint strategy_pool_probes_state_check check((
    (status = 'calling' and total_count is null and credits_used_milli is null
      and error_code is null and observed_at is null and expires_at is null)
    or (status = 'succeeded' and total_count is not null and error_code is null
      and observed_at is not null and expires_at = observed_at + interval '24 hours')
    or (status in ('failed', 'unknown') and total_count is null and error_code is not null
      and observed_at is not null and expires_at is null)) is true),
  constraint strategy_pool_probes_time_check check((
    claim_expires_at > created_at
    and (observed_at is null or observed_at >= created_at)) is true)
);
create index strategy_pool_probes_cache_idx
  on app.strategy_pool_probes(strategy_version_id, request_hash, status, observed_at desc);
create index strategy_pool_probes_role_idx on app.strategy_pool_probes(role_id);
create index strategy_pool_probes_connection_idx on app.strategy_pool_probes(provider_connection_id);
create index strategy_pool_probes_member_idx on app.strategy_pool_probes(requested_by_member_id);
alter table app.strategy_pool_probes enable row level security;
revoke all on app.strategy_pool_probes from public, anon, authenticated, service_role,
  authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant select on app.strategy_pool_probes to provena_backup;
create policy strategy_pool_probes_backup_select on app.strategy_pool_probes
  as permissive for select to provena_backup using (true);
comment on table app.strategy_pool_probes is
  'Private Member-authorized pool-size estimates for an exact Strategy version. Retains only the provider total and usage; 24-hour cache per exact request hash. No Person data.';

create function private.guard_strategy_pool_probe()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' or old.status <> 'calling' or
    (new.id, new.role_id, new.strategy_version_id, new.route_id, new.compiler_id,
     new.mapping_contract_id, new.as_of_date, new.filter_hash, new.request_hash,
     new.provider_connection_id, new.requested_by_member_id, new.claim_expires_at,
     new.correlation_id, new.created_at)
    is distinct from
    (old.id, old.role_id, old.strategy_version_id, old.route_id, old.compiler_id,
     old.mapping_contract_id, old.as_of_date, old.filter_hash, old.request_hash,
     old.provider_connection_id, old.requested_by_member_id, old.claim_expires_at,
     old.correlation_id, old.created_at)
  then
    raise exception using errcode = '55000',
      message = 'Strategy pool probe history is immutable.';
  end if;
  return new;
end
$function$;
create trigger strategy_pool_probes_immutable
before update or delete on app.strategy_pool_probes
for each row execute function private.guard_strategy_pool_probe();

-- The probe shares the durable Search attempt ledger, its physical endpoint
-- permit and the aggregate token gate with Runs and imports.
alter table app.sourcing_provider_attempts
  add column strategy_pool_probe_id uuid
    references app.strategy_pool_probes(id) on delete restrict;
alter table app.sourcing_provider_attempts
  drop constraint sourcing_provider_attempts_owner_check,
  add constraint sourcing_provider_attempts_owner_check check((
    (work_kind = 'sourcing_run' and sourcing_run_id = work_id
      and import_row_id is null and strategy_pool_probe_id is null) or
    (work_kind = 'import_row' and import_row_id = work_id
      and sourcing_run_id is null and strategy_pool_probe_id is null) or
    (work_kind = 'strategy_probe' and strategy_pool_probe_id = work_id
      and sourcing_run_id is null and import_row_id is null
      and request_cardinality = 1 and max_credits_milli = 30)) is true);
create index sourcing_provider_attempts_strategy_probe_idx
  on app.sourcing_provider_attempts(strategy_pool_probe_id)
  where strategy_pool_probe_id is not null;

create or replace function private.guard_sourcing_provider_attempt()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op='DELETE' or old.state in ('succeeded','failed_before_dispatch','refused','unknown') or
    (new.id,new.provider_connection_id,new.provider,new.endpoint,new.work_kind,new.work_id,
     new.sourcing_run_id,new.import_row_id,new.strategy_pool_probe_id,new.generation,new.attempt_number,
     new.idempotency_key,new.request_hash,new.request_cardinality,new.max_credits_milli,new.claim_token,
     new.permit_id,new.lease_expires_at,new.created_at)
    is distinct from
    (old.id,old.provider_connection_id,old.provider,old.endpoint,old.work_kind,old.work_id,
     old.sourcing_run_id,old.import_row_id,old.strategy_pool_probe_id,old.generation,old.attempt_number,
     old.idempotency_key,old.request_hash,old.request_cardinality,old.max_credits_milli,old.claim_token,
     old.permit_id,old.lease_expires_at,old.created_at)
  then
    raise exception using errcode='55000',message='Sourcing provider attempt history is immutable.';
  end if;
  return new;
end
$function$;

-- Worker read of the exact current Filters V2 version. Approval is not
-- required: an estimate informs the review, and no Run or Strategy changes.
create function private.load_strategy_pool_probe_basis(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_strategy_version_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_strategy_version_id is null then
    return '{"outcome":"unavailable"}'::jsonb;
  end if;
  if not exists (
    select 1 from app.members
    where id = p_actor_member_id and auth_user_id = p_actor_auth_user_id
      and status = 'active'
  ) then
    return '{"outcome":"forbidden"}'::jsonb;
  end if;
  select * into role_record from app.roles where id = p_role_id;
  select * into company_record from app.companies where id = role_record.company_id;
  select * into strategy_record from app.strategies where role_id = p_role_id;
  select * into version_record from app.strategy_versions
  where id = p_strategy_version_id and strategy_id = strategy_record.id;
  if role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null
    or company_record.status <> 'active' or company_record.archived_at is not null
    or strategy_record.current_version_id is distinct from p_strategy_version_id
    or version_record.id is null or version_record.schema_version <> 2
    or version_record.filters_schema_version is distinct from 2
    or version_record.mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v2'
  then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object(
    'outcome', 'ready',
    'asOfDateUtc', pg_catalog.to_char(
      (pg_catalog.clock_timestamp() at time zone 'UTC')::date, 'YYYY-MM-DD'),
    'filtersSchemaVersion', 2,
    'mappingContractId', version_record.mapping_contract_id,
    'filters', version_record.filters_json
  );
end
$function$;

-- One Member action obtains at most one calling fence. A fresh settled count
-- for the exact request is reused; expired calling fences become unknown
-- liability before another probe may dispatch.
create function private.admit_strategy_pool_probe(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_strategy_version_id uuid, p_route_id text, p_as_of_date text,
  p_compiler_id text, p_mapping_contract_id text, p_filter_hash text,
  p_request_hash text, p_claim_token uuid, p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  company_id_value uuid;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  connection app.provider_connections%rowtype;
  gate app.sourcing_endpoint_call_gates%rowtype;
  cached app.strategy_pool_probes%rowtype;
  expired record;
  effect record;
  proof jsonb;
  token_result jsonb;
  now_value timestamptz;
  rate_limit numeric;
  token_limit numeric;
  probe_id_value uuid := pg_catalog.gen_random_uuid();
  attempt_id_value uuid := pg_catalog.gen_random_uuid();
  permit_id_value uuid := pg_catalog.gen_random_uuid();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_strategy_version_id is null or p_claim_token is null or p_correlation_id is null
    or p_route_id is not null
    or p_compiler_id is distinct from 'strategy-crustdata-compiler-v2'
    or p_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v2'
    or p_filter_hash is null or p_filter_hash !~ '^[0-9a-f]{64}$'
    or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_as_of_date is null or p_as_of_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then
    return '{"outcome":"unavailable"}'::jsonb;
  end if;
  perform 1 from app.members
  where id = p_actor_member_id and auth_user_id = p_actor_auth_user_id
    and status = 'active'
  for share;
  if not found then
    return '{"outcome":"forbidden"}'::jsonb;
  end if;
  select company_id into company_id_value from app.roles where id = p_role_id;
  select * into company_record from app.companies where id = company_id_value for share;
  select * into role_record from app.roles where id = p_role_id for share;
  select * into strategy_record from app.strategies where role_id = p_role_id for share;
  select * into version_record from app.strategy_versions
  where id = p_strategy_version_id and strategy_id = strategy_record.id;
  if role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null
    or company_record.status <> 'active' or company_record.archived_at is not null
    or strategy_record.current_version_id is distinct from p_strategy_version_id
    or version_record.id is null or version_record.schema_version <> 2
    or version_record.filters_schema_version is distinct from 2
    or version_record.mapping_contract_id is distinct from p_mapping_contract_id
    or p_as_of_date <> pg_catalog.to_char(
      (pg_catalog.clock_timestamp() at time zone 'UTC')::date, 'YYYY-MM-DD')
  then
    return '{"outcome":"stale"}'::jsonb;
  end if;

  -- Same lock order as Search and import admission: endpoint permit, token
  -- gate, then the global connection.
  gate := private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(attempt_id_value, 'search', null, false);
  select * into connection from app.provider_connections
  where provider = 'crust' and scope_type = 'global' and scope_key = 'global'
  for update;
  now_value := pg_catalog.clock_timestamp();

  for expired in
    select attempt_row.id as attempt_id, attempt_row.strategy_pool_probe_id as probe_id
    from app.sourcing_provider_attempts as attempt_row
    where attempt_row.work_kind = 'strategy_probe' and attempt_row.state = 'calling'
      and attempt_row.lease_expires_at <= now_value
    order by attempt_row.lease_expires_at, attempt_row.id
    limit 20
  loop
    update app.strategy_pool_probes
    set status = 'unknown', error_code = 'provider_call_ambiguous',
      observed_at = now_value, updated_at = now_value
    where id = expired.probe_id and status = 'calling';
    update app.sourcing_provider_attempts
    set state = 'unknown', completed_at = now_value, updated_at = now_value,
      usage_outcome = 'unknown', error_code = 'provider_call_ambiguous'
    where id = expired.attempt_id and state = 'calling';
    perform private.mark_provider_effect_ambiguous('provider_effect:crust',
      'v1|strategy_pool_probe|' || expired.attempt_id::text, 'provider_call_ambiguous');
  end loop;

  select * into cached from app.strategy_pool_probes
  where strategy_version_id = p_strategy_version_id and route_id is null
    and request_hash = p_request_hash and provider_connection_id = connection.id
    and status = 'succeeded' and expires_at > now_value
  order by observed_at desc, id desc
  limit 1;
  if cached.id is not null then
    return pg_catalog.jsonb_build_object(
      'outcome', 'cached', 'probeId', cached.id, 'totalCount', cached.total_count,
      'observedAt', private.enrichment_timestamp(cached.observed_at));
  end if;
  if exists (
    select 1 from app.strategy_pool_probes
    where strategy_version_id = p_strategy_version_id
      and request_hash = p_request_hash and status = 'calling'
  ) then
    return '{"outcome":"waiting"}'::jsonb;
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
    return '{"outcome":"unavailable"}'::jsonb;
  end if;
  if gate.permit_id is not null
    or greatest(gate.next_allowed_at, gate.cooldown_until) > now_value then
    return '{"outcome":"waiting"}'::jsonb;
  end if;
  rate_limit := (proof ->> 'rateLimitRpm')::numeric;
  token_limit := case when proof -> 'tokenLimitRpm' <> 'null'::jsonb
    then (proof ->> 'tokenLimitRpm')::numeric end;
  token_result := private.admit_crust_token_rate(attempt_id_value, 'search', token_limit, true);
  if token_result ->> 'outcome' <> 'admitted' then
    return '{"outcome":"waiting"}'::jsonb;
  end if;

  insert into app.strategy_pool_probes (
    id, role_id, strategy_version_id, route_id, compiler_id, mapping_contract_id,
    as_of_date, filter_hash, request_hash, provider_connection_id,
    requested_by_member_id, status, claim_expires_at, correlation_id
  ) values (
    probe_id_value, p_role_id, p_strategy_version_id, null, p_compiler_id,
    p_mapping_contract_id, p_as_of_date::date, p_filter_hash, p_request_hash,
    connection.id, p_actor_member_id, 'calling', now_value + interval '2 minutes',
    p_correlation_id
  );
  insert into app.sourcing_provider_attempts (
    id, provider_connection_id, provider, endpoint, work_kind, work_id,
    strategy_pool_probe_id, generation, attempt_number, idempotency_key,
    request_hash, request_cardinality, max_credits_milli, state, claim_token,
    permit_id, lease_expires_at
  ) values (
    attempt_id_value, connection.id, 'crust', 'search', 'strategy_probe',
    probe_id_value, probe_id_value, 0, 1,
    'strategy-pool-probe:' || probe_id_value::text, p_request_hash, 1, 30,
    'reserved', p_claim_token, permit_id_value, now_value + interval '2 minutes'
  );
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|strategy_pool_probe|' || attempt_id_value::text,
    'v1|strategy_pool_probe|' || attempt_id_value::text, 120);
  if effect.outcome <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'Strategy pool probe effect unavailable.';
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
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, after_json, occurred_at
  ) values (
    'strategy.pool_probe_admitted', 'strategy_pool_probe', probe_id_value, 'member',
    p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('strategyVersionId', p_strategy_version_id,
      'requestHash', p_request_hash, 'maximumCreditsMilli', 30),
    now_value
  );
  return pg_catalog.jsonb_build_object(
    'outcome', 'admitted', 'probeId', probe_id_value, 'attemptId', attempt_id_value,
    'claimToken', p_claim_token, 'requestHash', p_request_hash);
end
$function$;

-- Settlement accepts evidence only for the exact committed calling fence and
-- releases only that permit. Billing above the ceiling stops later Search.
create function private.settle_strategy_pool_probe(
  p_probe_id uuid, p_attempt_id uuid, p_claim_token uuid, p_observation jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  probe app.strategy_pool_probes%rowtype;
  attempt app.sourcing_provider_attempts%rowtype;
  dispatched boolean;
  outcome_value text;
  usage_value text;
  credits bigint;
  total bigint;
  retry_ms bigint;
  error_value text;
  request_id text;
  attempt_state text;
  probe_status text;
  now_value timestamptz;
begin
  if p_probe_id is null or p_attempt_id is null or p_claim_token is null
    or not private.strategy_json_has_exact_keys(p_observation, array[
      'providerDispatched', 'providerOutcome', 'totalCount', 'creditsUsedMilli',
      'usageOutcome', 'providerRequestId', 'providerErrorCode', 'retryAfterMs'
    ]::text[])
    or pg_catalog.jsonb_typeof(p_observation -> 'providerDispatched') <> 'boolean'
    or p_observation ->> 'providerOutcome' not in ('accepted', 'failed', 'ambiguous')
    or p_observation ->> 'usageOutcome' not in ('known', 'unknown', 'not_dispatched')
    or pg_catalog.jsonb_typeof(p_observation -> 'totalCount') not in ('number', 'null')
    or pg_catalog.jsonb_typeof(p_observation -> 'creditsUsedMilli') not in ('number', 'null')
    or pg_catalog.jsonb_typeof(p_observation -> 'retryAfterMs') not in ('number', 'null')
    or pg_catalog.jsonb_typeof(p_observation -> 'providerRequestId') not in ('string', 'null')
    or pg_catalog.jsonb_typeof(p_observation -> 'providerErrorCode') not in ('string', 'null')
  then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  dispatched := (p_observation ->> 'providerDispatched')::boolean;
  outcome_value := p_observation ->> 'providerOutcome';
  usage_value := p_observation ->> 'usageOutcome';
  if coalesce(p_observation ->> 'totalCount', '0') !~ '^[0-9]{1,16}$'
    or coalesce(p_observation ->> 'creditsUsedMilli', '0') !~ '^[0-9]{1,16}$'
    or coalesce(p_observation ->> 'retryAfterMs', '0') !~ '^[0-9]{1,9}$'
  then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  total := (p_observation ->> 'totalCount')::bigint;
  credits := (p_observation ->> 'creditsUsedMilli')::bigint;
  retry_ms := (p_observation ->> 'retryAfterMs')::bigint;
  request_id := p_observation ->> 'providerRequestId';
  error_value := p_observation ->> 'providerErrorCode';
  if total > 9007199254740991 or credits > 9007199254740991 or retry_ms > 86400250
    or (request_id is not null and request_id !~ '^[A-Za-z0-9._:-]{1,200}$')
    or (error_value is not null and error_value !~ '^[a-z][a-z0-9_]{0,79}$')
    or (not dispatched and (outcome_value <> 'failed' or usage_value <> 'not_dispatched'
      or credits is not null or total is not null or request_id is not null
      or error_value is null))
    or (dispatched and (usage_value = 'not_dispatched'
      or (usage_value = 'known') is distinct from (credits is not null)))
    or (outcome_value = 'accepted' and (total is null or error_value is not null))
    or (outcome_value <> 'accepted' and (total is not null or error_value is null))
  then
    return '{"outcome":"stale"}'::jsonb;
  end if;

  perform private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(p_attempt_id, 'search', null, false);
  perform 1 from app.provider_connections
  where provider = 'crust' and scope_type = 'global' and scope_key = 'global'
  for update;
  select * into probe from app.strategy_pool_probes where id = p_probe_id for update;
  select * into attempt from app.sourcing_provider_attempts
  where id = p_attempt_id and work_kind = 'strategy_probe' and work_id = p_probe_id
    and strategy_pool_probe_id = p_probe_id and endpoint = 'search'
    and claim_token = p_claim_token
  for update;
  if probe.id is null or attempt.id is null then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  if attempt.state <> 'calling' or probe.status <> 'calling' then
    return case when probe.status <> 'calling'
        and probe.total_count is not distinct from total
        and probe.credits_used_milli is not distinct from credits
        and attempt.state <> 'calling'
        and not (probe.status = 'unknown' and attempt.error_code = 'provider_call_ambiguous'
          and outcome_value <> 'ambiguous')
      then pg_catalog.jsonb_build_object('outcome', 'recorded', 'status', probe.status,
        'totalCount', probe.total_count,
        'observedAt', private.enrichment_timestamp(probe.observed_at))
      else '{"outcome":"stale"}'::jsonb end;
  end if;

  now_value := pg_catalog.clock_timestamp();
  attempt_state := case
    when not dispatched then 'failed_before_dispatch'
    when outcome_value = 'accepted' then 'succeeded'
    when outcome_value = 'ambiguous' and usage_value = 'unknown' then 'unknown'
    else 'refused' end;
  probe_status := case attempt_state
    when 'succeeded' then 'succeeded'
    when 'unknown' then 'unknown'
    else 'failed' end;

  update app.sourcing_provider_attempts
  set state = attempt_state,
    possible_dispatch_at = case when dispatched then possible_dispatch_at else null end,
    completed_at = now_value, updated_at = now_value,
    usage_outcome = usage_value, credits_used_milli = credits,
    provider_request_id = request_id,
    error_code = case when attempt_state = 'succeeded' then null else error_value end
  where id = attempt.id
  returning * into attempt;
  if attempt.state = 'succeeded' then
    perform private.complete_provider_effect('provider_effect:crust',
      'v1|strategy_pool_probe|' || attempt.id::text, request_id, 'strategy_pool_probe');
  elsif attempt.state = 'unknown' then
    perform private.mark_provider_effect_ambiguous('provider_effect:crust',
      'v1|strategy_pool_probe|' || attempt.id::text, 'provider_call_ambiguous');
  else
    perform private.fail_provider_effect('provider_effect:crust',
      'v1|strategy_pool_probe|' || attempt.id::text, attempt.error_code);
  end if;

  update app.sourcing_endpoint_call_gates
  set permit_id = null, attempt_id = null, work_id = null, generation = null,
    claim_token = null, acquired_at = null, expires_at = null,
    last_released_at = now_value,
    cooldown_until = case when retry_ms is null then cooldown_until
      else greatest(cooldown_until, now_value + retry_ms * interval '1 millisecond') end
  where endpoint = 'search' and attempt_id = attempt.id and permit_id = attempt.permit_id;
  if retry_ms is not null then
    update app.crust_token_rate_gate
    set cooldown_until = greatest(cooldown_until,
      now_value + retry_ms * interval '1 millisecond')
    where singleton;
  end if;
  if attempt.credits_used_milli > attempt.max_credits_milli then
    update app.provider_connections
    set config_json = (config_json - 'sourcingSearchBillingV1')
      || pg_catalog.jsonb_build_object('sourcingSearchBillingV1', pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'attemptId', attempt.id,
        'maximumCreditsMilli', attempt.max_credits_milli,
        'creditsUsedMilli', attempt.credits_used_milli,
        'observedAt', private.enrichment_timestamp(now_value))),
      updated_at = now_value
    where id = attempt.provider_connection_id;
  end if;

  update app.strategy_pool_probes
  set status = probe_status,
    total_count = case when probe_status = 'succeeded' then total else null end,
    credits_used_milli = credits,
    error_code = case when probe_status = 'succeeded' then null else error_value end,
    observed_at = now_value,
    expires_at = case when probe_status = 'succeeded'
      then now_value + interval '24 hours' else null end,
    updated_at = now_value
  where id = probe.id
  returning * into probe;
  return pg_catalog.jsonb_build_object('outcome', 'recorded', 'status', probe.status,
    'totalCount', probe.total_count,
    'observedAt', private.enrichment_timestamp(probe.observed_at));
end
$function$;

-- Active-Member read for the workspace warning: whether the Role Brain pinned
-- by the current Strategy version covers a location rule. No Brain text crosses.
create function private.load_strategy_location_rule_coverage(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  brain_version app.role_brain_versions%rowtype;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or not exists (
      select 1 from app.members
      where id = p_actor_member_id and auth_user_id = p_actor_auth_user_id
        and status = 'active'
    ) then
    return '{"outcome":"forbidden"}'::jsonb;
  end if;
  select * into strategy_record from app.strategies where role_id = p_role_id;
  if strategy_record.id is null then
    return '{"outcome":"not_found"}'::jsonb;
  end if;
  select * into version_record from app.strategy_versions
  where id = strategy_record.current_version_id;
  if version_record.id is null then
    return '{"outcome":"loaded","strategyVersionId":null,"locationRuleCovered":false}'::jsonb;
  end if;
  select * into brain_version from app.role_brain_versions
  where id = version_record.role_brain_version_id;
  return pg_catalog.jsonb_build_object(
    'outcome', 'loaded',
    'strategyVersionId', version_record.id,
    'locationRuleCovered',
      coalesce(brain_version.section_coverage_json ->> 'location_rule' = 'covered', false)
      and exists (
        select 1 from app.role_brain_items
        where role_brain_version_id = brain_version.id and section = 'location_rule'
      )
  );
end
$function$;

revoke all on function private.guard_strategy_pool_probe() from public, anon, authenticated,
  provena_web, provena_worker;
revoke all on function
  private.load_strategy_pool_probe_basis(uuid, uuid, uuid, uuid),
  private.admit_strategy_pool_probe(uuid, uuid, uuid, uuid, text, text, text, text, text, text, uuid, uuid),
  private.settle_strategy_pool_probe(uuid, uuid, uuid, jsonb),
  private.load_strategy_location_rule_coverage(uuid, uuid, uuid)
from public, anon, authenticated, provena_web, provena_worker;
grant execute on function
  private.load_strategy_pool_probe_basis(uuid, uuid, uuid, uuid),
  private.admit_strategy_pool_probe(uuid, uuid, uuid, uuid, text, text, text, text, text, text, uuid, uuid),
  private.settle_strategy_pool_probe(uuid, uuid, uuid, jsonb)
to provena_worker;
grant execute on function private.load_strategy_location_rule_coverage(uuid, uuid, uuid)
to provena_web;

reset search_path;
reset role;
commit;
