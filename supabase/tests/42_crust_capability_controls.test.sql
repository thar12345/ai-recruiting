-- A5-02 synthetic Crust capability sharing and default-deny controls.
-- No provider call, raw profile, credential or production person data.
begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.a5_id(n integer) returns uuid language sql immutable as $fn$
  select ('42000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.a5_id(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a5_id(11),pg_temp.a5_id(1),'a5-capabilities@example.test','Synthetic A5 CPL');
create temporary table a5_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on a5_results to provena_web,provena_worker;
create function pg_temp.a5_now() returns text language sql volatile security definer as $fn$
  select private.enrichment_timestamp(pg_catalog.clock_timestamp());
$fn$;
grant execute on function pg_temp.a5_now() to provena_worker;

create function pg_temp.a5_fields() returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('field',field,'availability','enabled') order by ordinal)
  from (values
    (1,'crustdata_person_id'),(2,'basic_profile.name'),(3,'basic_profile.headline'),
    (4,'basic_profile.current_title'),(5,'basic_profile.location'),
    (6,'professional_network.profile_picture_permalink'),
    (7,'social_handles.professional_network_identifier.profile_url'),
    (8,'experience.employment_details.current'),(9,'experience.employment_details.past'),
    (10,'education.schools'),(11,'experience.employment_details.current.description'),
    (12,'experience.employment_details.past.description'),(13,'basic_profile.first_name'),
    (14,'basic_profile.last_name'),(15,'basic_profile.summary'),(16,'skills'),
    (17,'honors'),(18,'certifications'),(19,'contact.personal_emails.email'),
    (20,'contact.personal_emails.status')) fields(ordinal,field);
$fn$;
create function pg_temp.a5_bundle(p_lease jsonb) returns jsonb language sql immutable as $fn$
  with facts as (select p_lease->'startedAt' as observed,
    pg_catalog.to_jsonb(private.enrichment_timestamp((p_lease->>'startedAt')::timestamptz+interval '15 minutes')) as expires),
  endpoints as (select pg_catalog.jsonb_build_object(
    'search',pg_catalog.jsonb_build_object('capability','search','path','/person/search','access','granted','effectiveRateLimitRpm',30,'fields',pg_temp.a5_fields()),
    'profileEnrich',pg_catalog.jsonb_build_object('capability','profile_enrich','path','/person/enrich','access','granted','effectiveRateLimitRpm',20,'fields',pg_temp.a5_fields()),
    'contactEnrichment',pg_catalog.jsonb_build_object('capability','contact_enrichment','path','/person/contact/enrich','access','granted','effectiveRateLimitRpm',10,'fields',pg_temp.a5_fields())) as value)
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'accountObservation',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',facts.observed,'expiresAt',facts.expires,'globalStatus','connected','globalErrorCode',null,
      'creditsRemaining',100,'tokenLimitRpm',120,'endpoints',endpoints.value,'retryAfterMs',null,'billingEvidence',null),
    'searchAdmissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'mappingContractId','crust-person-search-2025-11-01.strategy-filters-v1','observedAt',facts.observed,
      'expiresAt',facts.expires,'endpointGranted',true,'selectedResponseFields','["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb,
      'creditsRemaining',100,'effectiveRateLimitRpm',30,'tokenLimitRpm',120),
    'profileAdmissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',facts.observed,'expiresAt',facts.expires,'endpointGranted',true,'fields',pg_temp.a5_fields(),
      'creditsRemaining',100,'effectiveRateLimitRpm',20,'tokenLimitRpm',120),
    'contactObservation',pg_catalog.jsonb_build_object('schemaVersion',1,'observedAt',facts.observed,
      'status','connected','errorCode',null,'admissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,
        'observedAt',facts.observed,'expiresAt',facts.expires,'endpointGranted',true,'personalEmailGranted',true,
        'personalEmailStatusGranted',true,'creditsRemaining',100,'effectiveRateLimitRpm',10,'tokenLimitRpm',120),
      'observedAccess',pg_catalog.jsonb_build_object('personalEmailGranted',true,'personalEmailStatusGranted',true,
        'effectiveRateLimitRpm',10,'tokenLimitRpm',120),'creditsRemaining',100,'retryAfterMs',null,'billingEvidence',null))
  from facts,endpoints;
$fn$;

create function pg_temp.a5_denied_bundle(p_bundle jsonb) returns jsonb language plpgsql immutable as $fn$
declare result jsonb:=p_bundle;
begin
  -- Explicit leaf denial removes the matching proof. Profile has no required
  -- leaf subset yet, so its explicit endpoint denial is the inverse operand.
  result:=pg_catalog.jsonb_set(result,'{accountObservation,endpoints,search,fields,0,availability}','"disabled"');
  result:=pg_catalog.jsonb_set(result,'{searchAdmissionProof}','null');
  result:=pg_catalog.jsonb_set(result,'{accountObservation,endpoints,profileEnrich,access}','"denied"');
  result:=pg_catalog.jsonb_set(result,'{profileAdmissionProof}','null');
  result:=pg_catalog.jsonb_set(result,'{accountObservation,endpoints,contactEnrichment,fields,18,availability}','"disabled"');
  result:=pg_catalog.jsonb_set(result,'{contactObservation,status}','"degraded"');
  result:=pg_catalog.jsonb_set(result,'{contactObservation,errorCode}','"provider_not_entitled"');
  result:=pg_catalog.jsonb_set(result,'{contactObservation,admissionProof}','null');
  result:=pg_catalog.jsonb_set(result,'{contactObservation,observedAccess}','null');
  return result;
end
$fn$;

create function pg_temp.a5_tighter_bundle(p_bundle jsonb,p_limit integer) returns jsonb language plpgsql immutable as $fn$
declare result jsonb:=p_bundle; limit_value jsonb:=pg_catalog.to_jsonb(p_limit);
begin
  result:=pg_catalog.jsonb_set(result,'{accountObservation,tokenLimitRpm}',limit_value);
  result:=pg_catalog.jsonb_set(result,'{searchAdmissionProof,tokenLimitRpm}',limit_value);
  result:=pg_catalog.jsonb_set(result,'{profileAdmissionProof,tokenLimitRpm}',limit_value);
  result:=pg_catalog.jsonb_set(result,'{contactObservation,observedAccess,tokenLimitRpm}',limit_value);
  result:=pg_catalog.jsonb_set(result,'{contactObservation,admissionProof,tokenLimitRpm}',limit_value);
  return result;
end
$fn$;

create function pg_temp.a5_tighter_bundle(p_bundle jsonb,p_limit numeric) returns jsonb language plpgsql immutable as $fn$
declare result jsonb:=p_bundle; value jsonb:=pg_catalog.to_jsonb(p_limit);
begin
  result:=pg_catalog.jsonb_set(result,'{accountObservation,tokenLimitRpm}',value);
  result:=pg_catalog.jsonb_set(result,'{searchAdmissionProof,tokenLimitRpm}',value);
  result:=pg_catalog.jsonb_set(result,'{profileAdmissionProof,tokenLimitRpm}',value);
  result:=pg_catalog.jsonb_set(result,'{contactObservation,observedAccess,tokenLimitRpm}',value);
  result:=pg_catalog.jsonb_set(result,'{contactObservation,admissionProof,tokenLimitRpm}',value);
  return result;
end
$fn$;
create function pg_temp.a5_retry_bundle(p_bundle jsonb,p_retry_ms integer) returns jsonb language plpgsql immutable as $fn$
declare result jsonb:=p_bundle; value jsonb:=pg_catalog.to_jsonb(p_retry_ms);
begin
  result:=pg_catalog.jsonb_set(result,'{accountObservation,retryAfterMs}',value);
  result:=pg_catalog.jsonb_set(result,'{contactObservation,retryAfterMs}',value);
  return result;
end
$fn$;
grant execute on function pg_temp.a5_denied_bundle(jsonb),pg_temp.a5_tighter_bundle(jsonb,integer) to provena_worker;

select ok(exists(select 1 from app.schema_revisions where revision='20260908020500'
  and minimum_runtime_revision='20260907221500'),'A5-02 is additive over the current M7 runtime floor');
select is((select count(*)::integer from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='app' and c.relname in ('sourcing_provider_attempts','sourcing_endpoint_call_gates','crust_token_rate_gate')
    and c.relrowsecurity),3,'all three A5-02 ledgers are RLS protected');
select ok(not exists(select 1 from pg_catalog.unnest(array[
  'private.lock_sourcing_endpoint_permit(text)','private.release_sourcing_endpoint_permit(text,uuid,uuid,bigint,uuid,uuid,bigint)',
  'private.admit_crust_token_rate(uuid,text,numeric,boolean)','private.sourcing_search_admission_proof(jsonb,timestamp with time zone)',
  'private.sourcing_profile_admission_proof(jsonb,timestamp with time zone)']) f(signature)
  cross join pg_catalog.unnest(array['anon','authenticated','provena_web','provena_worker','provena_backup']) r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,f.signature,'EXECUTE')),'A permit/proof helpers remain ungranted');
select ok(pg_catalog.has_function_privilege('provena_worker','private.reserve_crust_capability_probe(uuid,uuid,text)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.record_crust_capability_probe(uuid,uuid,uuid,jsonb)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.record_crust_capability_probe(uuid,uuid,uuid,jsonb)','EXECUTE'),
  'only the worker can reserve and settle shared capability probes');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_crust_capability_summary(uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.load_crust_capability_summary(uuid,uuid)','EXECUTE'),
  'only the web runtime receives the active-Member summary door');

set local role provena_worker;
insert into a5_results values('reserved',private.reserve_crust_capability_probe(pg_temp.a5_id(21),pg_temp.a5_id(22),pg_temp.a5_now()));
set local role provena_migrator;
insert into a5_results select 'bundle',pg_temp.a5_bundle(value->'lease') from a5_results where name='reserved';
select is((select value->>'outcome' from a5_results where name='reserved'),'admitted','shared reserve owns the existing discovery lease');
select ok((select private.admit_crust_token_rate(pg_temp.a5_id(20),'contact',120,true)->>'outcome'='waiting'
    and last_admission_id=(select (value#>>'{lease,probeToken}')::uuid from a5_results where name='reserved')
    and last_endpoint='discovery'
  from app.crust_token_rate_gate where singleton),
  'the exact discovery permit blocks B Contact without replacing the admitted probe');
select ok(private.crust_capability_discovery_observation_valid((select value from a5_results where name='bundle')),
  'the exact nested account/A-proof/legacy-Contact settlement bundle validates');
select ok(not private.crust_capability_discovery_observation_valid((select value||'{"extra":true}'::jsonb from a5_results where name='bundle')),
  'an unknown settlement key fails closed');
select ok(private.crust_capability_discovery_observation_valid(
  (select pg_temp.a5_denied_bundle(value) from a5_results where name='bundle')),
  'coherent endpoint and required-leaf denials remove their proofs and remain recordable');
select ok(not private.crust_capability_discovery_observation_valid(
  (select pg_catalog.jsonb_set(value,'{accountObservation,endpoints,search,access}','"denied"')
    from a5_results where name='bundle')),
  'an endpoint denial with a positive search proof fails closed');
select ok(not private.crust_capability_discovery_observation_valid(
  (select pg_catalog.jsonb_set(value,'{accountObservation,endpoints,contactEnrichment,fields,18,availability}','"disabled"')
    from a5_results where name='bundle')),
  'a Contact leaf denial cannot retain a connected legacy observation');
set local role provena_worker;
insert into a5_results select 'settled',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved'),pg_temp.a5_id(21),pg_temp.a5_id(22),value)
  from a5_results where name='bundle';
insert into a5_results select 'duplicate',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved'),pg_temp.a5_id(21),pg_temp.a5_id(22),value)
  from a5_results where name='bundle';
insert into a5_results select 'stale-settlement',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved'),pg_temp.a5_id(21),pg_temp.a5_id(22),
  pg_temp.a5_denied_bundle(value)) from a5_results where name='bundle';
set local role provena_migrator;
select is((select value->>'outcome' from a5_results where name='settled'),'recorded','one shared settlement records all capability evidence');
select is((select value->>'outcome' from a5_results where name='duplicate'),'recorded','an exact shared settlement replay is idempotent');
select is((select value->>'outcome' from a5_results where name='stale-settlement'),'stale','the settled lease refuses different valid evidence');
select ok((select config_json ?& array['contactEnrichmentDiscoveryV1','contactEnrichmentObservationV1',
  'contactEnrichmentAdmissionV1','crustAccountObservationV1','sourcingSearchAdmissionV1','sourcingProfileAdmissionV1']
  from app.provider_connections where provider='crust'),'A proofs and exact legacy Contact proof share one canonical connection row');
select ok((select private.enrichment_admission_proof(config_json->'contactEnrichmentAdmissionV1',clock_timestamp()) is not null
  from app.provider_connections where provider='crust'),'legacy Contact proof remains consumable without a wire change');
select ok((select private.sourcing_search_admission_proof(config_json->'sourcingSearchAdmissionV1',clock_timestamp()) is not null
  and private.sourcing_profile_admission_proof(config_json->'sourcingProfileAdmissionV1',clock_timestamp()) is not null
  from app.provider_connections where provider='crust'),'both A admission proofs are independently consumable');
select ok((select next_allowed_at>=last_admitted_at+interval '500 milliseconds' from app.crust_token_rate_gate where singleton),
  'settlement tightens an initially unknown token cap before another endpoint can pass');
select ok((select discovery_probe_token is null and discovery_permit_expires_at is null
    and discovery_token_limit_rpm is null from app.crust_token_rate_gate where singleton),
  'exact normal settlement clears the staged discovery permit');

set local role provena_web;
insert into a5_results values('summary',private.load_crust_capability_summary(pg_temp.a5_id(11),pg_temp.a5_id(1))),
  ('legacy-summary',private.load_enrichment_connection_summary(pg_temp.a5_id(11),pg_temp.a5_id(1))),
  ('wrong-actor',private.load_crust_capability_summary(pg_temp.a5_id(11),pg_temp.a5_id(2)));
set local role provena_migrator;
select is((select value#>>'{global,status}' from a5_results where name='summary'),'available','fresh global evidence projects as available');
select is((select value#>>'{capabilities,search,status}' from a5_results where name='summary'),'available','search grant projects independently');
select is((select value#>>'{capabilities,profileEnrich,effectiveRateLimitRpm}' from a5_results where name='summary'),'20','profile rate projects without provider-private data');
select is((select value#>>'{health,status}' from a5_results where name='legacy-summary'),'connected','legacy Contact health comes from its exact observation');
select ok((select value is null from a5_results where name='wrong-actor'),'the summary requires the exact active Member/auth pair');

-- A contradictory legacy row is unreadable to the typed application parser;
-- its older Contact observation must not mask unknown current health evidence.
update app.provider_connections set status='degraded',last_error_code='synthetic_unknown_code' where provider='crust';
set local role provena_web;
insert into a5_results values('mismatched-legacy-summary',private.load_enrichment_connection_summary(pg_temp.a5_id(11),pg_temp.a5_id(1)));
set local role provena_migrator;
select ok((select value#>>'{health,status}'='degraded'
    and value#>>'{health,lastErrorCode}'='synthetic_unknown_code'
  from a5_results where name='mismatched-legacy-summary'),'a stale Contact observation cannot hide contradictory current health evidence');
update app.provider_connections set status='connected',last_error_code=null where provider='crust';

-- Endpoint access alone is not a read grant: remove every named proof while
-- leaving the fresh account observation intact.
update app.provider_connections set config_json=config_json-'sourcingSearchAdmissionV1'
  -'sourcingProfileAdmissionV1'-'contactEnrichmentAdmissionV1' where provider='crust';
set local role provena_web;
insert into a5_results values('proofless-summary',private.load_crust_capability_summary(pg_temp.a5_id(11),pg_temp.a5_id(1)));
set local role provena_migrator;
select ok((select value#>>'{capabilities,search,status}'='unavailable'
    and value#>>'{capabilities,profileEnrich,status}'='unavailable'
    and value#>>'{capabilities,contactEnrichment,status}'='unavailable'
  from a5_results where name='proofless-summary'),'fresh endpoint access without current named proofs is unavailable');

-- A new lease clears every capability proof before a discovery call. Billing
-- then latches once and cannot be undone by settlement retry.
update app.provider_connections set config_json=config_json-'contactEnrichmentDiscoveryV1',
  status='degraded',last_error_code='provider_unavailable' where provider='crust';
update app.crust_token_rate_gate set next_allowed_at='-infinity',cooldown_until=null,
  discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton;
set local role provena_worker;
insert into a5_results values('reserved-clear',private.reserve_crust_capability_probe(pg_temp.a5_id(23),pg_temp.a5_id(24),pg_temp.a5_now()));
set local role provena_migrator;
select is((select value->>'outcome' from a5_results where name='reserved-clear'),'admitted','a non-current account reserves a fresh shared probe');
select ok((select reserved.value#>>'{lease,tokenLimitRpm}'='120'
    and gate.discovery_probe_token=(reserved.value#>>'{lease,probeToken}')::uuid
    and gate.discovery_permit_expires_at=(reserved.value#>>'{lease,expiresAt}')::timestamptz
    and gate.discovery_token_limit_rpm=120
  from a5_results reserved cross join app.crust_token_rate_gate gate
  where reserved.name='reserved-clear' and gate.singleton),
  'a known cap stages one exact expiring permit across both account reads');
select ok((select not config_json ?| array['contactEnrichmentAdmissionV1','sourcingSearchAdmissionV1','sourcingProfileAdmissionV1']
  from app.provider_connections where provider='crust'),'reservation atomically clears all old admission proofs');
insert into a5_results select 'bundle-clear',pg_temp.a5_bundle(value->'lease') from a5_results where name='reserved-clear';
set local role provena_worker;
insert into a5_results select 'billing',private.latch_enrichment_discovery_billing(
  (value#>>'{lease,connectionId}')::uuid,pg_temp.a5_id(24),'permissions',1) from a5_results where name='reserved-clear';
insert into a5_results select 'billing-repeat',private.latch_enrichment_discovery_billing(
  (value#>>'{lease,connectionId}')::uuid,pg_temp.a5_id(24),'permissions',1) from a5_results where name='reserved-clear';
insert into a5_results select 'billing-settlement',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved-clear'),
  pg_temp.a5_id(23),pg_temp.a5_id(24),value) from a5_results where name='bundle-clear';
set local role provena_migrator;
select is((select value->>'outcome' from a5_results where name='billing'),'latched','positive discovery billing latches once');
select is((select value->>'outcome' from a5_results where name='billing-repeat'),'already_latched','duplicate billing preserves the first latch');
select is((select value->>'outcome' from a5_results where name='billing-settlement'),'billing_stopped','settlement cannot recover a billing-stopped connection');
select ok((select config_json ? 'contactEnrichmentBillingV1' and
  not config_json ?| array['contactEnrichmentAdmissionV1','sourcingSearchAdmissionV1','sourcingProfileAdmissionV1']
  from app.provider_connections where provider='crust'),'the billing stop clears and keeps every capability proof absent');
set local role provena_web;
insert into a5_results values('billing-legacy-summary',private.load_enrichment_connection_summary(pg_temp.a5_id(11),pg_temp.a5_id(1)));
set local role provena_migrator;
select ok((select value#>>'{health,status}'='degraded'
    and value#>>'{health,lastErrorCode}'='provider_discovery_billed'
  from a5_results where name='billing-legacy-summary'),'billing stop dominates an older valid Contact observation in the legacy summary');
update app.provider_connections set status='disconnected' where provider='crust';
set local role provena_web;
insert into a5_results values('billing-disconnected-summary',private.load_enrichment_connection_summary(pg_temp.a5_id(11),pg_temp.a5_id(1)));
set local role provena_migrator;
select ok((select value#>>'{health,status}'='disconnected'
    and value#>>'{health,lastErrorCode}'='provider_discovery_billed'
  from a5_results where name='billing-disconnected-summary'),
  'billing evidence remains visible without inventing connectivity for a disconnected configuration');

-- Revocation wins even for an otherwise exact leased settlement.
update app.provider_connections set config_json='{}',status='pending',last_error_code=null where provider='crust';
update app.crust_token_rate_gate set next_allowed_at='-infinity',cooldown_until=null,
  discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton;
set local role provena_worker;
insert into a5_results values('reserved-revoked',private.reserve_crust_capability_probe(pg_temp.a5_id(25),pg_temp.a5_id(26),pg_temp.a5_now()));
set local role provena_migrator;
insert into a5_results select 'bundle-revoked',pg_temp.a5_bundle(value->'lease') from a5_results where name='reserved-revoked';
update app.provider_connections set status='revoked',revoked_at=pg_catalog.clock_timestamp() where provider='crust';
set local role provena_worker;
insert into a5_results select 'revoked-settlement',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved-revoked'),
  pg_temp.a5_id(25),pg_temp.a5_id(26),value) from a5_results where name='bundle-revoked';
set local role provena_migrator;
select is((select value->>'outcome' from a5_results where name='revoked-settlement'),'revoked','revocation fences shared settlement');

-- Record a globally healthy account whose three endpoints are explicitly
-- denied by endpoint/leaf evidence. The row stays globally connected while
-- both summaries project their own capability-specific truth.
update app.provider_connections set config_json='{}',status='pending',last_error_code=null,revoked_at=null where provider='crust';
update app.crust_token_rate_gate set next_allowed_at='-infinity',cooldown_until=null,
  discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton;
set local role provena_worker;
insert into a5_results values('reserved-denied',private.reserve_crust_capability_probe(pg_temp.a5_id(27),pg_temp.a5_id(28),pg_temp.a5_now()));
set local role provena_migrator;
insert into a5_results select 'bundle-denied',pg_temp.a5_denied_bundle(pg_temp.a5_bundle(value->'lease'))
  from a5_results where name='reserved-denied';
set local role provena_worker;
insert into a5_results select 'settled-denied',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved-denied'),
  pg_temp.a5_id(27),pg_temp.a5_id(28),value) from a5_results where name='bundle-denied';
set local role provena_web;
insert into a5_results values('denied-summary',private.load_crust_capability_summary(pg_temp.a5_id(11),pg_temp.a5_id(1))),
  ('denied-legacy-summary',private.load_enrichment_connection_summary(pg_temp.a5_id(11),pg_temp.a5_id(1)));
set local role provena_migrator;
select is((select value->>'outcome' from a5_results where name='settled-denied'),'recorded','coherent capability denials settle without manufacturing proof');
select ok((select status='connected' and last_error_code is null from app.provider_connections where provider='crust'),
  'canonical provider connection columns retain global account health');
select ok((select value#>>'{global,status}'='available'
    and value#>>'{capabilities,search,status}'='denied'
    and value#>>'{capabilities,profileEnrich,status}'='denied'
    and value#>>'{capabilities,contactEnrichment,status}'='denied'
  from a5_results where name='denied-summary'),'capability summary derives explicit endpoint and required-leaf denials');
select ok((select value#>>'{health,status}'='degraded'
    and value#>>'{health,lastErrorCode}'='provider_not_entitled'
  from a5_results where name='denied-legacy-summary'),'legacy summary derives Contact denial instead of global connected/null');

-- Reserve under the prior 120 RPM account cap, then discover a tighter 30
-- RPM cap. Settlement must extend the already-held aggregate boundary.
update app.provider_connections set config_json=config_json-'contactEnrichmentDiscoveryV1'
  -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1',
  status='degraded',last_error_code='provider_unavailable' where provider='crust';
update app.crust_token_rate_gate set next_allowed_at='-infinity',cooldown_until=null,
  discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton;
set local role provena_worker;
insert into a5_results values('reserved-tight',private.reserve_crust_capability_probe(pg_temp.a5_id(29),pg_temp.a5_id(30),pg_temp.a5_now()));
set local role provena_migrator;
insert into a5_results select 'bundle-tight',pg_temp.a5_tighter_bundle(pg_temp.a5_bundle(value->'lease'),30)
  from a5_results where name='reserved-tight';
set local role provena_worker;
insert into a5_results select 'settled-tight',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved-tight'),
  pg_temp.a5_id(29),pg_temp.a5_id(30),value) from a5_results where name='bundle-tight';
set local role provena_migrator;
select is((select value->>'outcome' from a5_results where name='settled-tight'),'recorded','a tighter aggregate cap settles');
select ok((select next_allowed_at>=last_admitted_at+interval '2 seconds' from app.crust_token_rate_gate where singleton),
  'the tighter discovered cap extends aggregate pacing under the token lock');

-- A successful response can still carry Retry-After. It must hold every paid
-- endpoint at the aggregate gate even though fresh proofs were recorded.
update app.provider_connections set config_json=config_json-'contactEnrichmentDiscoveryV1'
  -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1',
  status='degraded',last_error_code='provider_unavailable' where provider='crust';
update app.crust_token_rate_gate set next_allowed_at='-infinity',cooldown_until=null,
  discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton;
set local role provena_worker;
insert into a5_results values('reserved-retry',private.reserve_crust_capability_probe(pg_temp.a5_id(33),pg_temp.a5_id(34),pg_temp.a5_now()));
set local role provena_migrator;
insert into a5_results select 'bundle-retry',pg_temp.a5_retry_bundle(
  pg_temp.a5_tighter_bundle(pg_temp.a5_bundle(value->'lease'),30),600000)
  from a5_results where name='reserved-retry';
set local role provena_worker;
insert into a5_results select 'settled-retry',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from a5_results where name='reserved-retry'),
  pg_temp.a5_id(33),pg_temp.a5_id(34),value) from a5_results where name='bundle-retry';
set local role provena_migrator;
select is((select value->>'outcome' from a5_results where name='settled-retry'),'recorded',
  'successful discovery with Retry-After records its fresh capability evidence');
select ok((select cooldown_until>next_allowed_at+interval '9 minutes 55 seconds'
  from app.crust_token_rate_gate where singleton),'successful Retry-After extends the aggregate A/B cooldown');
select ok(private.admit_crust_token_rate(pg_temp.a5_id(35),'search',30,true)->>'outcome'='waiting'
    and private.admit_crust_token_rate(pg_temp.a5_id(36),'profile',30,true)->>'outcome'='waiting'
    and private.admit_crust_token_rate(pg_temp.a5_id(37),'contact',30,true)->>'outcome'='waiting',
  'successful Retry-After holds Search, Profile and B Contact at the shared gate');

update app.crust_token_rate_gate set next_allowed_at='-infinity',cooldown_until=null,
  discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton;
select is((private.admit_crust_token_rate(pg_temp.a5_id(31),'contact',60,true)->>'outcome'),'admitted','B Contact consumes the aggregate token gate');
select is((private.admit_crust_token_rate(pg_temp.a5_id(32),'search',60,true)->>'outcome'),'waiting','A search cannot overtake B Contact pacing');
select is((select count(*)::integer from app.crust_token_rate_gate),1,'token pacing is one exported singleton');
select is((select count(*)::integer from app.sourcing_provider_attempts),0,'A5-02 creates no business attempt without a future A5-06 wrapper');
select is((select count(*)::integer from app.sourcing_endpoint_call_gates),0,'A5-02 creates no endpoint permit without a future A5-06 wrapper');

-- Future A5 wrappers will create these rows transactionally. A synthetic row
-- here proves release requires every endpoint/attempt/work/generation/claim/
-- permit fence and cannot clear a neighbor with one mismatched value.
insert into app.companies(id,name,slug,created_by_member_id)
values(pg_temp.a5_id(40),'Synthetic Fence Company','synthetic-fence-company',pg_temp.a5_id(11));
insert into app.imports(id,type,company_id,status,row_count,created_by_member_id)
values(pg_temp.a5_id(41),'do_not_contact_csv',pg_temp.a5_id(40),'pending',1,pg_temp.a5_id(11));
insert into app.import_rows(id,import_id,row_number,status)
values(pg_temp.a5_id(42),pg_temp.a5_id(41),1,'pending');
insert into app.sourcing_provider_attempts(id,provider_connection_id,endpoint,work_kind,work_id,import_row_id,
  generation,attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,claim_token,permit_id,lease_expires_at)
select pg_temp.a5_id(43),id,'search','import_row',pg_temp.a5_id(42),pg_temp.a5_id(42),3,1,
  'a5-fence-attempt',pg_catalog.repeat('a',64),1,1000,pg_temp.a5_id(44),pg_temp.a5_id(45),
  pg_catalog.clock_timestamp()+interval '5 minutes' from app.provider_connections where provider='crust';
insert into app.sourcing_endpoint_call_gates(endpoint,permit_id,attempt_id,work_id,generation,claim_token,acquired_at,expires_at)
values('search',pg_temp.a5_id(45),pg_temp.a5_id(43),pg_temp.a5_id(42),3,pg_temp.a5_id(44),
  pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp()+interval '1 minute');
select ok(not private.release_sourcing_endpoint_permit('search',pg_temp.a5_id(43),pg_temp.a5_id(42),3,
  pg_temp.a5_id(44),pg_temp.a5_id(46),null),'a mismatched exact permit fence releases nothing');
select ok((select permit_id=pg_temp.a5_id(45) from app.sourcing_endpoint_call_gates where endpoint='search'),
  'the mismatched release preserves the physical permit');
select ok(private.release_sourcing_endpoint_permit('search',pg_temp.a5_id(43),pg_temp.a5_id(42),3,
  pg_temp.a5_id(44),pg_temp.a5_id(45),250),'the complete exact fence releases its own permit');
select ok((select permit_id is null and cooldown_until>pg_catalog.clock_timestamp()
  from app.sourcing_endpoint_call_gates where endpoint='search'),'exact release clears the permit and propagates endpoint cooldown');

select * from finish();
rollback;
