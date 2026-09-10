-- CE06/M5 synthetic connection/probe contract. No network, provider, or person data.
begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.cr_id(n integer) returns uuid language sql immutable as $fn$
  select ('41000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.cr_id(1)),(pg_temp.cr_id(2));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.cr_id(11),pg_temp.cr_id(1),'crust-settings@example.test','Synthetic Crust CPL'),
  (pg_temp.cr_id(12),pg_temp.cr_id(2),'crust-revoked@example.test','Synthetic revoked CPL');
update app.members set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.cr_id(12);
create temporary table cr_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on cr_results to provena_worker,provena_web;
create function pg_temp.cr_now() returns text language sql volatile security definer as $fn$
  select private.enrichment_timestamp(pg_catalog.clock_timestamp());
$fn$;
grant execute on function pg_temp.cr_now() to provena_worker,provena_web;
create function pg_temp.cr_observation(p_lease jsonb,p_status text default 'connected',p_error text default null,p_credits numeric default null,p_rate numeric default null)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion',1,'observedAt',p_lease->'startedAt','status',p_status,'errorCode',p_error,
    'admissionProof',case when p_status='connected' then pg_catalog.jsonb_build_object('schemaVersion',1,
      'observedAt',p_lease->'startedAt','expiresAt',private.enrichment_timestamp((p_lease->>'startedAt')::timestamptz+interval '15 minutes'),
      'endpointGranted',true,'personalEmailGranted',true,'personalEmailStatusGranted',true,
      'creditsRemaining',p_credits,'effectiveRateLimitRpm',p_rate,'tokenLimitRpm',null) else 'null'::jsonb end,
    'observedAccess',pg_catalog.jsonb_build_object('personalEmailGranted',true,'personalEmailStatusGranted',true,'effectiveRateLimitRpm',p_rate,'tokenLimitRpm',null),
    'creditsRemaining',p_credits,'retryAfterMs',null,'billingEvidence',null);
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision='20260907085155' and minimum_runtime_revision='20260907053807'),'M5 changes only the compatible MAX head');
select ok(exists(select 1 from app.schema_revisions where revision='20260908020500' and minimum_runtime_revision='20260907221500'),'A5-02 preserves the newer M7 runtime floor while sharing the M5 lease');
select ok(pg_catalog.has_function_privilege('provena_worker','private.record_provider_connection_probe(text,text,text)','EXECUTE'),'existing Instantly probe worker grant remains');
select ok(not pg_catalog.has_function_privilege('provena_web','private.record_provider_connection_probe(text,uuid,uuid,uuid,jsonb)','EXECUTE'),'web cannot settle Crust observations');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.load_enrichment_connection_summary(uuid,uuid)','EXECUTE'),'worker cannot use the Member read');
select ok(not exists(select 1 from pg_catalog.unnest(array['private.reserve_enrichment_discovery_probe(uuid,uuid,text)',
 'private.latch_enrichment_discovery_billing(uuid,uuid,text,numeric)','private.record_provider_connection_probe(text,uuid,uuid,uuid,jsonb)',
 'private.crust_discovery_observation_valid(jsonb)','private.crust_discovery_state_valid(jsonb)','private.crust_discovery_timestamp(jsonb)']) as f(signature)
 cross join pg_catalog.unnest(array['anon','authenticated','provena_web','provena_backup']) as r(name)
 where pg_catalog.has_function_privilege(r.name,f.signature,'EXECUTE')),'discovery doors and helpers stay default-deny');
set local role provena_web;
insert into cr_results values('empty',private.load_enrichment_connection_summary(pg_temp.cr_id(11),pg_temp.cr_id(1))),
 ('wrong-pair',private.load_enrichment_connection_summary(pg_temp.cr_id(11),pg_temp.cr_id(2))),
 ('revoked-member',private.load_enrichment_connection_summary(pg_temp.cr_id(12),pg_temp.cr_id(2)));
set local role provena_migrator;
select is((select value->'health'->>'status' from cr_results where name='empty'),'pending','no row is Not configured');
select is((select value->'credits'->>'outcome' from cr_results where name='empty'),'unavailable','no row does not invent a zero balance');
select ok((select value is null from cr_results where name='wrong-pair') and (select value is null from cr_results where name='revoked-member'),'wrong and revoked actor pairs read no facts');
set local role provena_worker;
select throws_ok($$select private.record_provider_connection_probe('crust','connected',null)$$,'22023',null,'old three-text door cannot manufacture Crust health or proof');
insert into cr_results values('invalid',private.reserve_enrichment_discovery_probe(null,pg_temp.cr_id(20),pg_temp.cr_now()));
insert into cr_results values('first',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(21),pg_temp.cr_id(20),pg_temp.cr_now()));
set local role provena_migrator;
select is((select value->>'outcome' from cr_results where name='invalid'),'unavailable','null probe identity refuses');
select is((select value->>'outcome' from cr_results where name='first'),'admitted','first valid request owns one lease');
select is((select last_endpoint from app.crust_token_rate_gate where singleton),'discovery','legacy reserve enters the shared aggregate token gate');
set local role provena_migrator;
insert into cr_results select 'connection',pg_catalog.to_jsonb(c) from app.provider_connections c where provider='crust';
insert into cr_results select 'observation',pg_temp.cr_observation(value->'lease') from cr_results where name='first';
update app.provider_connections set config_json=config_json||'{"webhookSubscriptions":{"keep":"synthetic"},"futureSibling":{"keep":true},"crustAccountObservationV1":{"synthetic":true},"sourcingSearchAdmissionV1":{"synthetic":true},"sourcingProfileAdmissionV1":{"synthetic":true}}',
  capabilities_json='{"keep":"capability"}' where provider='crust';
set local role provena_worker;
insert into cr_results values('duplicate',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(21),pg_temp.cr_id(20),pg_temp.cr_now()));
insert into cr_results select 'equal-time',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(22),pg_temp.cr_id(20),value->'config_json'->'contactEnrichmentDiscoveryV1'->>'requestedAt') from cr_results where name='connection';
insert into cr_results select 'settled',private.record_provider_connection_probe('crust',(select (value->>'id')::uuid from cr_results where name='connection'),pg_temp.cr_id(21),pg_temp.cr_id(20),value) from cr_results where name='observation';
insert into cr_results select 'replayed-settle',private.record_provider_connection_probe('crust',(select (value->>'id')::uuid from cr_results where name='connection'),pg_temp.cr_id(21),pg_temp.cr_id(20),value) from cr_results where name='observation';
set local role provena_migrator;
select is((select value->>'outcome' from cr_results where name='duplicate'),'stale','same accepted token never admits again');
select is((select value->>'outcome' from cr_results where name='equal-time'),'stale','a second token at an equal watermark cannot admit');
select is((select value->>'outcome' from cr_results where name='settled'),'recorded','full unknown-credit success writes health and proof');
select is((select value->>'outcome' from cr_results where name='replayed-settle'),'recorded','lost settlement response replays the original observation');
select is((select count(*)::integer from app.audit_events where action='enrichment.discovery_observed' and resource_id=(select (value->>'id')::uuid from cr_results where name='connection')),1,'settlement replay appends no second audit');
select is((select config_json->'webhookSubscriptions' from app.provider_connections where provider='crust'),'{"keep":"synthetic"}'::jsonb,'unowned webhook keys survive');
select is((select capabilities_json from app.provider_connections where provider='crust'),'{"keep":"capability"}'::jsonb,'capabilities are untouched');
select ok((select not config_json ?| array['crustAccountObservationV1','sourcingSearchAdmissionV1','sourcingProfileAdmissionV1']
  from app.provider_connections where provider='crust'),'legacy Contact settlement clears A account/proof keys instead of retaining contradictory capability evidence');
select ok((select discovery_probe_token is null and discovery_permit_expires_at is null
    and discovery_token_limit_rpm is null from app.crust_token_rate_gate where singleton),
  'legacy Contact settlement finalizes its exact shared discovery permit');
select ok((select private.enrichment_admission_proof(config_json->'contactEnrichmentAdmissionV1',clock_timestamp()) is not null from app.provider_connections where provider='crust'),'M4 can consume the exact persisted proof');
set local role provena_web;
insert into cr_results values('healthy',private.load_enrichment_connection_summary(pg_temp.cr_id(11),pg_temp.cr_id(1)));
set local role provena_migrator;
select is((select value->'credits' from cr_results where name='healthy'),'{"outcome":"available","remaining":null}'::jsonb,'unknown credits are explicitly not reported, not zero');
-- M7 supplied the reader this assertion was holding open for. An empty ledger is
-- reported as complete zeroes rather than unavailable: nothing is unknown here.
select is((select value#>>'{figures,outcome}' from cr_results where name='healthy'),'available','CE07 figures are read once M7 supplies them');
select is((select (value#>>'{figures,operands,counts,attemptCount}')::integer from cr_results where name='healthy'),0,'an empty ledger reports no attempts rather than an absent figure');
select is((select value#>>'{figures,operands,first100,lockedAt}' from cr_results where name='healthy'),null,'an empty ledger locks no cohort');

-- Total, closed observation validation: nullable evidence is allowed only where defined.
select ok(not private.crust_discovery_observation_valid(value||pg_catalog.jsonb_build_object(key,null)),'JSON null refuses required observation key '||key)
 from cr_results cross join pg_catalog.unnest(array['schemaVersion','observedAt','status','admissionProof','observedAccess']) as k(key) where name='observation';
select ok(not private.crust_discovery_observation_valid(value||'{"privateBody":"synthetic"}'),'unknown/private observation keys are rejected') from cr_results where name='observation';
select ok(not private.crust_discovery_observation_valid(value||'{"creditsRemaining":-1}'),'negative credits are rejected') from cr_results where name='observation';
select ok(not private.crust_discovery_observation_valid(value||'{"creditsRemaining":0}'),'zero credits cannot retain connected proof') from cr_results where name='observation';
select ok(private.crust_discovery_observation_valid(pg_temp.cr_observation(value->'lease','connected',null,null,0)),'zero declared RPM is valid evidence for M4 waiting, not a fabricated grant') from cr_results where name='first';

-- Positive billing is independent of an expired lease, exact to this connection,
-- and monotonic under a subsequent healthy response.
set local role provena_worker;
insert into cr_results select 'wrong-billing',private.latch_enrichment_discovery_billing(pg_temp.cr_id(99),pg_temp.cr_id(20),'credits',1.25);
insert into cr_results select 'zero-billing',private.latch_enrichment_discovery_billing((value->>'id')::uuid,pg_temp.cr_id(20),'credits',0) from cr_results where name='connection';
insert into cr_results select 'billed',private.latch_enrichment_discovery_billing((value->>'id')::uuid,pg_temp.cr_id(20),'credits',1.25) from cr_results where name='connection';
insert into cr_results select 'billed-again',private.latch_enrichment_discovery_billing((value->>'id')::uuid,pg_temp.cr_id(20),'permissions',2) from cr_results where name='connection';
insert into cr_results values('after-billing',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(23),pg_temp.cr_id(20),pg_temp.cr_now()));
insert into cr_results select 'late-health',private.record_provider_connection_probe('crust',(select (value->>'id')::uuid from cr_results where name='connection'),pg_temp.cr_id(21),pg_temp.cr_id(20),value) from cr_results where name='observation';
set local role provena_migrator;
select is((select value->>'outcome' from cr_results where name='wrong-billing'),'unavailable','billing cannot target an unrelated connection');
select is((select value->>'outcome' from cr_results where name='zero-billing'),'unavailable','zero usage cannot create a billing stop');
select is((select value->>'outcome' from cr_results where name='billed'),'latched','first validated positive usage stops discovery');
select is((select value->>'outcome' from cr_results where name='billed-again'),'already_latched','later receipt preserves the first billing evidence');
select is((select config_json->'contactEnrichmentBillingV1'->>'creditsUsed' from app.provider_connections where provider='crust'),'1.25','fractional first usage remains exact');
select is((select value->>'errorCode' from cr_results where name='after-billing'),'provider_discovery_billed','both new cron/parent tokens are refused after known billing');
select is((select value->>'outcome' from cr_results where name='late-health'),'billing_stopped','late healthy settlement cannot undo billing');
select ok((select not(config_json ? 'contactEnrichmentAdmissionV1') from app.provider_connections where provider='crust'),'billing clears admission proof');

set local role provena_migrator;
update app.provider_connections set status='revoked',revoked_at=clock_timestamp() where provider='crust';
insert into cr_results select 'revoked-before',to_jsonb(c) from app.provider_connections c where provider='crust';
set local role provena_worker;
insert into cr_results select 'revoked-billing',private.latch_enrichment_discovery_billing((value->>'id')::uuid,pg_temp.cr_id(24),'permissions',1) from cr_results where name='connection';
insert into cr_results values('revoked-probe',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(25),pg_temp.cr_id(24),pg_temp.cr_now()));
insert into cr_results select 'revoked-health',private.record_provider_connection_probe('crust',(select (value->>'id')::uuid from cr_results where name='connection'),pg_temp.cr_id(21),pg_temp.cr_id(24),value) from cr_results where name='observation';
set local role provena_migrator;
select is((select to_jsonb(c) from app.provider_connections c where provider='crust'),(select value from cr_results where name='revoked-before'),'revoked entire row, including config and timestamps, is byte-for-byte unchanged');
select is((select value->>'outcome' from cr_results where name='revoked-billing'),'revoked','late billing reports revoked without a row mutation');
select is((select value->>'outcome' from cr_results where name='revoked-probe'),'revoked','revoked connection cannot reserve');
select is((select value->>'outcome' from cr_results where name='revoked-health'),'revoked','revoked connection cannot settle health');
select is((select count(*)::integer from app.audit_events where action='enrichment.discovery_billed_after_revocation' and correlation_id=pg_temp.cr_id(24)),1,'late positive usage leaves redacted audit evidence only');

-- Synthetic time movement, with all actual command validation still active.
set local role provena_migrator;
update app.provider_connections set status='pending',revoked_at=null,last_error_code=null,config_json='{"webhookSubscriptions":{"keep":"synthetic"}}' where provider='crust';
set local role provena_worker;
insert into cr_results values('timing-first',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(31),pg_temp.cr_id(30),pg_temp.cr_now()));
set local role provena_migrator;
set local role provena_migrator;
with instant as materialized (select date_trunc('milliseconds',clock_timestamp()) as at)
 update app.provider_connections set config_json=config_json || jsonb_build_object('contactEnrichmentDiscoveryV1',
 jsonb_build_object('schemaVersion',1,'probeToken',pg_temp.cr_id(31),'requestedAt',private.enrichment_timestamp(instant.at-interval '1 minute'),
 'startedAt',private.enrichment_timestamp(instant.at-interval '1 minute'),'expiresAt',private.enrichment_timestamp(instant.at-interval '30 seconds'),
 'nextEligibleAt',private.enrichment_timestamp(instant.at+interval '14 minutes'),'phase','leased')) from instant where provider='crust';
update app.crust_token_rate_gate set discovery_probe_token=null,discovery_permit_expires_at=null,
  discovery_token_limit_rpm=null where singleton;
set local role provena_worker;
insert into cr_results values('expired',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(32),pg_temp.cr_id(30),pg_temp.cr_now()));
set local role provena_migrator;
select is((select value->>'outcome' from cr_results where name='expired'),'waiting','expired lost observation retains the global cooldown');
select is((select config_json->'contactEnrichmentDiscoveryV1'->>'phase' from app.provider_connections where provider='crust'),'expired','lost lease becomes explicitly expired');
select is((select last_error_code from app.provider_connections where provider='crust'),'provider_unavailable','unknown health is factual after an expired unobserved lease');
select ok((select not(config_json ? 'contactEnrichmentAdmissionV1') from app.provider_connections where provider='crust'),'expired lease provides no admission proof');

-- SQL/TypeScript request-time boundaries use the same accepted inclusive edges.
select is(private.crust_discovery_request_timing(pg_temp.cr_id(50), requested,null,null,'2026-09-07T12:00:00.000Z'),expected,label)
from (values
 ('2026-09-07T11:59:30.000Z','fresh','exact 30-second request age is accepted'),
 ('2026-09-07T11:59:29.999Z','stale','one millisecond too old refuses'),
 ('2026-09-07T12:00:05.000Z','fresh','exact five-second positive skew is accepted'),
 ('2026-09-07T12:00:05.001Z','stale','one millisecond beyond skew refuses'),
 ('2026-09-07T12:00:00Z','unavailable','noncanonical request time refuses')) as cases(requested,expected,label);
select is(private.crust_discovery_request_timing(pg_temp.cr_id(51),'2026-09-07T12:00:00.000Z',pg_temp.cr_id(50),'2026-09-07T12:00:00.000Z','2026-09-07T12:00:00.000Z'),'stale','equal timestamp cannot replace a watermark');
select is(private.crust_discovery_request_timing(pg_temp.cr_id(51),'2026-09-07T11:59:59.999Z',pg_temp.cr_id(50),'2026-09-07T12:00:00.000Z','2026-09-07T12:00:00.000Z'),'stale','an old callback behind a newer request never admits');
select is(private.crust_discovery_request_timing(pg_temp.cr_id(50),'2026-09-07T12:00:00.000Z',pg_temp.cr_id(50),'2026-09-07T12:00:00.000Z','2026-09-07T13:00:00.000Z'),'replayed','same token stays non-admitting after cooldown and lease expiry');

-- A lost probe eventually permits a new request; the old token remains stale.
set local role provena_migrator;
with instant as materialized(select date_trunc('milliseconds',clock_timestamp()) as at)
update app.provider_connections set config_json=config_json||jsonb_build_object('contactEnrichmentDiscoveryV1',jsonb_build_object(
 'schemaVersion',1,'probeToken',pg_temp.cr_id(31),'requestedAt',private.enrichment_timestamp(instant.at-interval '16 minutes'),
 'startedAt',private.enrichment_timestamp(instant.at-interval '16 minutes'),'expiresAt',private.enrichment_timestamp(instant.at-interval '15 minutes 30 seconds'),
 'nextEligibleAt',private.enrichment_timestamp(instant.at-interval '1 minute'),'phase','expired')) from instant where provider='crust';
set local role provena_worker;
insert into cr_results values('lost-old',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(31),pg_temp.cr_id(30),pg_temp.cr_now()));
insert into cr_results values('recovered-probe',private.reserve_enrichment_discovery_probe(pg_temp.cr_id(33),pg_temp.cr_id(30),pg_temp.cr_now()));
set local role provena_migrator;
select is((select value->>'outcome' from cr_results where name='lost-old'),'stale','lost old token cannot dispatch after cooldown');
select is((select value->>'outcome' from cr_results where name='recovered-probe'),'admitted','new current request recovers an expired probe after cadence');

-- Retry-After is response-relative: use fresh settlement time, not lease start.
set local role provena_migrator;
with instant as materialized(select date_trunc('milliseconds',clock_timestamp()) as at)
update app.provider_connections set config_json=config_json||jsonb_build_object('contactEnrichmentDiscoveryV1',jsonb_build_object(
 'schemaVersion',1,'probeToken',pg_temp.cr_id(33),'requestedAt',private.enrichment_timestamp(instant.at-interval '10 seconds'),
 'startedAt',private.enrichment_timestamp(instant.at-interval '10 seconds'),'expiresAt',private.enrichment_timestamp(instant.at+interval '20 seconds'),
 'nextEligibleAt',private.enrichment_timestamp(instant.at+interval '14 minutes 50 seconds'),'phase','leased')) from instant where provider='crust';
insert into cr_results select 'rate-observation',pg_catalog.jsonb_set(
  pg_temp.cr_observation(config_json->'contactEnrichmentDiscoveryV1','degraded','provider_rate_limited',null),
  '{observedAccess,tokenLimitRpm}','120')||'{"retryAfterMs":1200000}'
  from app.provider_connections where provider='crust';
insert into cr_results values('before-rate',to_jsonb(pg_temp.cr_now()));
set local role provena_worker;
insert into cr_results select 'rate-settlement',private.record_provider_connection_probe('crust',(select (value->>'id')::uuid from cr_results where name='connection'),pg_temp.cr_id(33),pg_temp.cr_id(30),value) from cr_results where name='rate-observation';
set local role provena_migrator;
select is((select value->>'outcome' from cr_results where name='rate-settlement'),'recorded','rate-limit evidence settles under its exact lease');
select ok((select (config_json#>>'{contactEnrichmentDiscoveryV1,nextEligibleAt}')::timestamptz from app.provider_connections where provider='crust') >= (select (value#>>'{}')::timestamptz+interval '20 minutes' from cr_results where name='before-rate'),'response-relative reset cannot reopen ten seconds early');
select ok((select next_allowed_at>=(select (value#>>'{}')::timestamptz+interval '500 milliseconds'
    from cr_results where name='before-rate') and cooldown_until>=(select (value#>>'{}')::timestamptz+interval '20 minutes'
    from cr_results where name='before-rate') from app.crust_token_rate_gate where singleton),
  'legacy settlement propagates its observed cap and Retry-After to the shared token gate');
select ok(private.admit_crust_token_rate(pg_temp.cr_id(34),'search',120,true)->>'outcome'='waiting'
    and private.admit_crust_token_rate(pg_temp.cr_id(35),'profile',120,true)->>'outcome'='waiting'
    and private.admit_crust_token_rate(pg_temp.cr_id(36),'contact',120,true)->>'outcome'='waiting',
  'legacy Retry-After holds Search, Profile and Contact at the shared gate');
select ok((select not(config_json ? 'contactEnrichmentAdmissionV1') from app.provider_connections where provider='crust'),'rate-limited discovery clears previous proof');

select * from finish();
rollback;
