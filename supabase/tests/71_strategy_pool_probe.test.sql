-- A5-16: the pool-size probe shares the fenced Search ledger and permit, keeps
-- only a count, and the recency sort is a closed request shape. No provider call.
begin;

select no_plan();

grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.a516_id(n integer)
returns uuid language sql immutable as $function$
  select ('a5160000-0000-4000-9000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid
$function$;

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260911120100'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the probe and sort revision preserves the runtime compatibility floor'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.load_strategy_pool_probe_basis(uuid,uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.admit_strategy_pool_probe(uuid,uuid,uuid,uuid,text,text,text,text,text,text,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.settle_strategy_pool_probe(uuid,uuid,uuid,jsonb)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.admit_strategy_pool_probe(uuid,uuid,uuid,uuid,text,text,text,text,text,text,uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.settle_strategy_pool_probe(uuid,uuid,uuid,jsonb)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.load_strategy_location_rule_coverage(uuid,uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.load_strategy_location_rule_coverage(uuid,uuid,uuid)', 'EXECUTE'),
  'probe doors are worker-only and the coverage read is web-only'
);

select ok(not exists (
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker','provena_backup'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(caller.role_name,
    'private.guard_strategy_pool_probe()', 'EXECUTE')
    or (caller.role_name <> 'provena_worker' and pg_catalog.has_function_privilege(
      caller.role_name, 'private.load_strategy_pool_probe_basis(uuid,uuid,uuid,uuid)', 'EXECUTE'))
), 'no other caller receives probe authority');

select ok(not exists (
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name, 'app.strategy_pool_probes', 'SELECT,INSERT,UPDATE,DELETE')
), 'runtime and platform roles have no direct probe-table access');

select ok(
  pg_catalog.has_table_privilege('provena_backup', 'app.strategy_pool_probes', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.strategy_pool_probes',
    'INSERT,UPDATE,DELETE')
  and (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.strategy_pool_probes'::regclass),
  'backup preserves probe history under row-level security without mutation'
);

-- The recency order is a closed alternative; historical requests stay valid.
select ok(
  private.sourcing_request_v1_is_valid(pg_catalog.jsonb_build_object(
    'fields', '["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb,
    'filters', '{"op":"and","conditions":[]}'::jsonb, 'limit', 300,
    'sorts', '[{"field":"crustdata_person_id","order":"asc"}]'::jsonb))
  and private.sourcing_request_v1_is_valid(pg_catalog.jsonb_build_object(
    'fields', '["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb,
    'filters', '{"op":"and","conditions":[]}'::jsonb, 'limit', 300,
    'sorts', '[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb)),
  'the validator accepts the frozen identity order and the recency-first order'
);

select ok(
  not private.sourcing_request_v1_is_valid(pg_catalog.jsonb_build_object(
    'fields', '["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb,
    'filters', '{"op":"and","conditions":[]}'::jsonb, 'limit', 300,
    'sorts', '[{"field":"metadata.updated_at","order":"desc"}]'::jsonb))
  and not private.sourcing_request_v1_is_valid(pg_catalog.jsonb_build_object(
    'fields', '["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb,
    'filters', '{"op":"and","conditions":[]}'::jsonb, 'limit', 300,
    'sorts', '[{"field":"professional_network.followers","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb)),
  'any other order remains refused'
);

reset role;
insert into auth.users(id) values (pg_temp.a516_id(1));
set local session_replication_role = replica;
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name)
values (pg_temp.a516_id(10), pg_temp.a516_id(1), 'a516@example.test', 'A5-16 synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.a516_id(20), 'A5-16 Company', 'a516-company', 'UTC', pg_temp.a516_id(10));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
values
  (pg_temp.a516_id(30), pg_temp.a516_id(20), 'A5-16 Role', 'draft', 'UTC', pg_temp.a516_id(10)),
  (pg_temp.a516_id(31), pg_temp.a516_id(20), 'A5-16 rootless Role', 'draft', 'UTC', pg_temp.a516_id(10));
insert into app.role_brain_versions(
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (
  pg_temp.a516_id(41), pg_temp.a516_id(40), 1, 'human_edit', 1, repeat('b', 64),
  '{"location_rule":"covered","must_have":"covered"}'::jsonb, pg_temp.a516_id(10)
);
insert into app.role_brain_items(
  id, role_brain_version_id, stable_key, section, display_text,
  structured_value_json, ordinal, origin_kind, created_by_member_id,
  evidence_exemption_reason
) values (
  pg_temp.a516_id(44), pg_temp.a516_id(41), 'location_rule:nyc', 'location_rule',
  'New York City area.', null, 0, 'human_authored', pg_temp.a516_id(10),
  'Synthetic location fact.'
);
insert into app.role_brains(id, role_id, current_version_id, latest_approved_version_id)
values (pg_temp.a516_id(40), pg_temp.a516_id(30), pg_temp.a516_id(41), pg_temp.a516_id(41));
insert into app.strategy_versions(
  id, strategy_id, version_number, source, role_brain_version_id,
  company_brain_version_id, filters_json, filters_display_text,
  criteria_display_text, change_reason, created_by_member_id, schema_version,
  filters_schema_version, criteria_schema_version, mapping_contract_id,
  role_id, company_id, role_brain_id, company_brain_id, content_checksum,
  grounding_checksum, creation_channel, initiated_by_member_id
)
select id, pg_temp.a516_id(50), version_number, 'human_edit', pg_temp.a516_id(41),
  pg_temp.a516_id(43), filters, 'Current title includes software engineer', 'Delivery',
  'A5-16 fixture', pg_temp.a516_id(10), 2, 3, 1,
  'crust-person-search-2025-11-01.strategy-filters-v3',
  pg_temp.a516_id(30), pg_temp.a516_id(20), pg_temp.a516_id(40), pg_temp.a516_id(42),
  private.strategy_content_checksum(filters,
    '{"schemaVersion":1,"items":[{"id":"delivery","label":"Delivery","description":"Owns delivery.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb),
  repeat('d', 64), 'direct_edit', pg_temp.a516_id(10)
from (values
  (pg_temp.a516_id(51), 1,
    '{"schemaVersion":3,"root":{"id":"root","kind":"any","children":[{"id":"swe","kind":"text","field":"current_title","match":"all_words","polarity":"include","value":"software engineer"}]},"hardConstraints":[]}'::jsonb),
  (pg_temp.a516_id(52), 2,
    '{"schemaVersion":3,"root":{"id":"root","kind":"any","children":[{"id":"swe","kind":"text","field":"current_title","match":"all_words","polarity":"include","value":"software engineer"}]},"hardConstraints":[{"id":"nyc","kind":"set","field":"person_region","polarity":"include","values":["New York"]}]}'::jsonb)
) as fixture(id, version_number, filters);
insert into app.strategies(id, role_id, current_version_id, latest_approved_version_id, lock_version, company_id)
values (pg_temp.a516_id(50), pg_temp.a516_id(30), pg_temp.a516_id(52), null, 1, pg_temp.a516_id(20));
insert into app.strategies(id, role_id, company_id)
values (pg_temp.a516_id(53), pg_temp.a516_id(31), pg_temp.a516_id(20));

reset role;
reset session_replication_role;
set local role provena_migrator;

insert into app.provider_connections(id, provider, scope_type, scope_key, display_name, status,
  connected_at, capabilities_json, config_json)
values (pg_temp.a516_id(60), 'crust', 'global', 'global', 'Synthetic A5-16 proof', 'connected',
  pg_catalog.transaction_timestamp(), '{}',
  pg_catalog.jsonb_build_object('sourcingSearchAdmissionV1', pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'apiVersion', '2025-11-01',
    'mappingContractId', 'crust-person-search-2025-11-01.strategy-filters-v1',
    'observedAt', private.enrichment_timestamp(pg_catalog.clock_timestamp()),
    'expiresAt', private.enrichment_timestamp(pg_catalog.clock_timestamp() + interval '10 minutes'),
    'endpointGranted', true, 'creditsRemaining', 100, 'effectiveRateLimitRpm', 30,
    'tokenLimitRpm', null,
    'selectedResponseFields', '["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb)))
on conflict (provider, scope_type, scope_key) do update
  set status = excluded.status, config_json = excluded.config_json, last_error_code = null;
select id as a516_connection from app.provider_connections
where provider = 'crust' and scope_type = 'global' and scope_key = 'global' \gset

create function pg_temp.a516_today() returns text language sql stable as $function$
  select pg_catalog.to_char((pg_catalog.clock_timestamp() at time zone 'UTC')::date, 'YYYY-MM-DD')
$function$;
create function pg_temp.a516_admit(p_request_hash text, p_claim integer)
returns jsonb language sql volatile as $function$
  select private.admit_strategy_pool_probe(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(30), pg_temp.a516_id(52), null, pg_temp.a516_today(),
    'strategy-crustdata-compiler-v3', 'crust-person-search-2025-11-01.strategy-filters-v3',
    repeat('f', 64), p_request_hash, pg_temp.a516_id(p_claim), pg_temp.a516_id(99))
$function$;
create function pg_temp.a516_open_gates() returns void language sql volatile as $function$
  update app.sourcing_endpoint_call_gates
  set next_allowed_at = pg_catalog.transaction_timestamp(),
    cooldown_until = pg_catalog.transaction_timestamp()
  where endpoint = 'search';
  update app.crust_token_rate_gate
  set next_allowed_at = pg_catalog.transaction_timestamp(),
    cooldown_until = pg_catalog.transaction_timestamp()
  where singleton;
$function$;
select pg_temp.a516_open_gates();

-- Basis: exact current Filters V2 version, identifiers only.
select is(
  private.load_strategy_pool_probe_basis(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(30), pg_temp.a516_id(52)) - 'filters' - 'asOfDateUtc',
  '{"outcome":"ready","filtersSchemaVersion":3,"mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v3"}'::jsonb,
  'the worker basis returns the exact current Filters V3 version before any approval'
);
select is(
  private.load_strategy_pool_probe_basis(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(30), pg_temp.a516_id(52)) ->> 'asOfDateUtc',
  pg_temp.a516_today(),
  'the basis pins the current UTC date for compilation'
);
select is(
  private.load_strategy_pool_probe_basis(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(30), pg_temp.a516_id(51)) ->> 'outcome',
  'stale', 'a superseded version cannot be probed'
);
select is(
  private.load_strategy_pool_probe_basis(pg_temp.a516_id(11), pg_temp.a516_id(1),
    pg_temp.a516_id(30), pg_temp.a516_id(52)) ->> 'outcome',
  'forbidden', 'an unknown Member pair is refused'
);

-- Admission refuses widened or stale identities before touching the permit.
select is(
  private.admit_strategy_pool_probe(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(30), pg_temp.a516_id(52), 'route_one', pg_temp.a516_today(),
    'strategy-crustdata-compiler-v3', 'crust-person-search-2025-11-01.strategy-filters-v3',
    repeat('f', 64), repeat('a', 64), pg_temp.a516_id(70), pg_temp.a516_id(99)) ->> 'outcome',
  'unavailable', 'a per-route probe is not admitted before routes exist'
);
select is(
  private.admit_strategy_pool_probe(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(30), pg_temp.a516_id(52), null, '2000-01-01',
    'strategy-crustdata-compiler-v3', 'crust-person-search-2025-11-01.strategy-filters-v3',
    repeat('f', 64), repeat('a', 64), pg_temp.a516_id(70), pg_temp.a516_id(99)) ->> 'outcome',
  'stale', 'a compilation date other than today is stale'
);

select pg_temp.a516_admit(repeat('a', 64), 71) as a516_first \gset
select is(:'a516_first'::jsonb ->> 'outcome', 'admitted',
  'fresh account proof admits one explicit pool probe');
select ok((
  select attempt.state = 'calling' and attempt.work_kind = 'strategy_probe'
    and attempt.endpoint = 'search' and attempt.request_cardinality = 1
    and attempt.max_credits_milli = 30 and attempt.possible_dispatch_at is not null
    and attempt.strategy_pool_probe_id = probe.id and attempt.sourcing_run_id is null
    and attempt.import_row_id is null and probe.status = 'calling'
    and probe.requested_by_member_id = pg_temp.a516_id(10)
  from app.sourcing_provider_attempts attempt
  join app.strategy_pool_probes probe on probe.id = attempt.work_id
  where attempt.id = (:'a516_first'::jsonb ->> 'attemptId')::uuid),
  'the durable one-row, 30 milli-credit calling fence precedes any HTTP operation');
select ok((
  select permit_id is not null and attempt_id = (:'a516_first'::jsonb ->> 'attemptId')::uuid
  from app.sourcing_endpoint_call_gates where endpoint = 'search'),
  'the probe holds the shared physical Search permit');
select is(pg_temp.a516_admit(repeat('a', 64), 72) ->> 'outcome', 'waiting',
  'a replay cannot dispatch while the exact probe is calling');

select is(
  private.settle_strategy_pool_probe((:'a516_first'::jsonb ->> 'probeId')::uuid,
    (:'a516_first'::jsonb ->> 'attemptId')::uuid, pg_temp.a516_id(72),
    '{"providerDispatched":true,"providerOutcome":"accepted","totalCount":4210,"creditsUsedMilli":30,"usageOutcome":"known","providerRequestId":null,"providerErrorCode":null,"retryAfterMs":null}'::jsonb) ->> 'outcome',
  'stale', 'another claim token cannot settle the fence'
);
select is(
  private.settle_strategy_pool_probe((:'a516_first'::jsonb ->> 'probeId')::uuid,
    (:'a516_first'::jsonb ->> 'attemptId')::uuid, pg_temp.a516_id(71),
    '{"providerDispatched":true,"providerOutcome":"accepted","totalCount":null,"creditsUsedMilli":30,"usageOutcome":"known","providerRequestId":null,"providerErrorCode":null,"retryAfterMs":null}'::jsonb) ->> 'outcome',
  'stale', 'an accepted observation without a total is refused as evidence'
);
select private.settle_strategy_pool_probe((:'a516_first'::jsonb ->> 'probeId')::uuid,
  (:'a516_first'::jsonb ->> 'attemptId')::uuid, pg_temp.a516_id(71),
  '{"providerDispatched":true,"providerOutcome":"accepted","totalCount":4210,"creditsUsedMilli":30,"usageOutcome":"known","providerRequestId":"synthetic-request","providerErrorCode":null,"retryAfterMs":null}'::jsonb)
  as a516_settled \gset
select is(:'a516_settled'::jsonb - 'observedAt',
  '{"outcome":"recorded","status":"succeeded","totalCount":4210}'::jsonb,
  'the exact fence records only the provider total');
select ok((
  select probe.total_count = 4210 and probe.credits_used_milli = 30
    and probe.expires_at = probe.observed_at + interval '24 hours'
    and attempt.state = 'succeeded' and attempt.usage_outcome = 'known'
    and attempt.provider_request_id = 'synthetic-request'
  from app.strategy_pool_probes probe
  join app.sourcing_provider_attempts attempt on attempt.strategy_pool_probe_id = probe.id
  where probe.id = (:'a516_first'::jsonb ->> 'probeId')::uuid),
  'settlement retains usage, provider evidence and a 24-hour cache window');
select ok((select permit_id is null from app.sourcing_endpoint_call_gates where endpoint = 'search'),
  'settlement releases only its own Search permit');
select is(
  private.settle_strategy_pool_probe((:'a516_first'::jsonb ->> 'probeId')::uuid,
    (:'a516_first'::jsonb ->> 'attemptId')::uuid, pg_temp.a516_id(71),
    '{"providerDispatched":true,"providerOutcome":"accepted","totalCount":4210,"creditsUsedMilli":30,"usageOutcome":"known","providerRequestId":"synthetic-request","providerErrorCode":null,"retryAfterMs":null}'::jsonb) - 'observedAt',
  '{"outcome":"recorded","status":"succeeded","totalCount":4210}'::jsonb,
  'a lost acknowledgement replays the recorded total'
);

select pg_temp.a516_open_gates();
select is(pg_temp.a516_admit(repeat('a', 64), 73) - 'observedAt',
  pg_catalog.jsonb_build_object('outcome', 'cached',
    'probeId', (:'a516_first'::jsonb ->> 'probeId')::uuid, 'totalCount', 4210),
  'the same exact request reuses the fresh count');
select is((select pg_catalog.count(*) from app.sourcing_provider_attempts
  where work_kind = 'strategy_probe'), 1::bigint,
  'a cached estimate creates no provider attempt');
select throws_ok(
  pg_catalog.format($$update app.strategy_pool_probes set total_count = 1 where id = %L::uuid$$,
    :'a516_first'::jsonb ->> 'probeId'),
  '55000', 'Strategy pool probe history is immutable.',
  'a settled probe cannot be rewritten'
);

-- A billed overrun is retained and stops later Search admission.
select pg_temp.a516_admit(repeat('b', 64), 74) as a516_billed \gset
select is(:'a516_billed'::jsonb ->> 'outcome', 'admitted',
  'a changed request hash obtains its own fence after the gate opens');
select is(
  private.settle_strategy_pool_probe((:'a516_billed'::jsonb ->> 'probeId')::uuid,
    (:'a516_billed'::jsonb ->> 'attemptId')::uuid, pg_temp.a516_id(74),
    '{"providerDispatched":true,"providerOutcome":"failed","totalCount":null,"creditsUsedMilli":75,"usageOutcome":"known","providerRequestId":null,"providerErrorCode":"provider_rate_limited","retryAfterMs":30000}'::jsonb) - 'observedAt',
  '{"outcome":"recorded","status":"failed","totalCount":null}'::jsonb,
  'a billed provider refusal settles as a failed probe'
);
select ok((
  select attempt.state = 'refused' and attempt.credits_used_milli = 75
    and connection.config_json ? 'sourcingSearchBillingV1'
    and gate.cooldown_until > pg_catalog.clock_timestamp() + interval '25 seconds'
  from app.sourcing_provider_attempts attempt
  cross join app.provider_connections connection
  cross join app.sourcing_endpoint_call_gates gate
  where attempt.id = (:'a516_billed'::jsonb ->> 'attemptId')::uuid
    and connection.id = :'a516_connection'::uuid and gate.endpoint = 'search'),
  'overrun billing latches the shared stop and provider cooldown');
select pg_temp.a516_open_gates();
select is(pg_temp.a516_admit(repeat('c', 64), 75) ->> 'outcome', 'unavailable',
  'the billing stop is authoritative before another probe can dispatch');

-- Operator-reconciled fixture: clear the synthetic stop, then prove an expired
-- calling fence becomes unknown liability rather than a silent retry.
update app.provider_connections set config_json = config_json - 'sourcingSearchBillingV1',
  last_error_code = null where id = :'a516_connection'::uuid;
select pg_temp.a516_admit(repeat('c', 64), 76) as a516_lost \gset
select is(:'a516_lost'::jsonb ->> 'outcome', 'admitted', 'a reconciled account admits a probe');
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.sourcing_provider_attempts set lease_expires_at = created_at + interval '1 millisecond'
where id = (:'a516_lost'::jsonb ->> 'attemptId')::uuid;
reset role;
reset session_replication_role;
set local role provena_migrator;
select pg_temp.a516_open_gates();
update app.sourcing_endpoint_call_gates set permit_id = null, attempt_id = null, work_id = null,
  generation = null, claim_token = null, acquired_at = null, expires_at = null
where endpoint = 'search';
select is(pg_temp.a516_admit(repeat('e', 64), 77) ->> 'outcome', 'admitted',
  'a later probe is admitted after the expired fence is retained');
select ok((
  select attempt.state = 'unknown' and attempt.usage_outcome = 'unknown'
    and attempt.error_code = 'provider_call_ambiguous'
    and probe.status = 'unknown' and probe.error_code = 'provider_call_ambiguous'
  from app.sourcing_provider_attempts attempt
  join app.strategy_pool_probes probe on probe.id = attempt.strategy_pool_probe_id
  where attempt.id = (:'a516_lost'::jsonb ->> 'attemptId')::uuid),
  'the expired calling fence becomes unknown liability');
select is(
  private.settle_strategy_pool_probe((:'a516_lost'::jsonb ->> 'probeId')::uuid,
    (:'a516_lost'::jsonb ->> 'attemptId')::uuid, pg_temp.a516_id(76),
    '{"providerDispatched":true,"providerOutcome":"accepted","totalCount":10,"creditsUsedMilli":30,"usageOutcome":"known","providerRequestId":null,"providerErrorCode":null,"retryAfterMs":null}'::jsonb) ->> 'outcome',
  'stale', 'a late settlement cannot overwrite retained unknown liability'
);

select throws_ok(
  pg_catalog.format($$insert into app.sourcing_provider_attempts(
      provider_connection_id, provider, endpoint, work_kind, work_id, strategy_pool_probe_id,
      generation, attempt_number, idempotency_key, request_hash, request_cardinality,
      max_credits_milli, claim_token, permit_id, lease_expires_at)
    values(%L::uuid, 'crust', 'search', 'strategy_probe', %L::uuid, %L::uuid, 0, 2,
      'strategy-pool-probe-widened', repeat('9', 64), 2, 60,
      gen_random_uuid(), gen_random_uuid(), clock_timestamp() + interval '1 minute')$$,
    :'a516_connection', :'a516_lost'::jsonb ->> 'probeId', :'a516_lost'::jsonb ->> 'probeId'),
  '23514', null,
  'a probe attempt cannot widen its one-row, 30 milli-credit ceiling'
);

-- The workspace coverage read exposes only the boolean for the current version.
select is(
  private.load_strategy_location_rule_coverage(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(30)),
  pg_catalog.jsonb_build_object('outcome', 'loaded',
    'strategyVersionId', pg_temp.a516_id(52), 'locationRuleCovered', true),
  'coverage names the current version whose pinned Role Brain covers a location rule'
);
select is(
  private.load_strategy_location_rule_coverage(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(31)),
  '{"outcome":"loaded","strategyVersionId":null,"locationRuleCovered":false}'::jsonb,
  'a Strategy root without a version has nothing to warn about'
);
select is(
  private.load_strategy_location_rule_coverage(pg_temp.a516_id(11), pg_temp.a516_id(1),
    pg_temp.a516_id(30)) ->> 'outcome',
  'forbidden', 'an unknown Member pair is refused'
);
select is(
  private.load_strategy_location_rule_coverage(pg_temp.a516_id(10), pg_temp.a516_id(1),
    pg_temp.a516_id(32)) ->> 'outcome',
  'not_found', 'a Role without a Strategy root is not found'
);

select * from finish();
rollback;
