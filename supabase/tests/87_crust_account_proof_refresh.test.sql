-- PRO-180: a continuously healthy Crust account keeps a current admission
-- proof, real failures still clear it, and a Sourcing Run's pinned capability
-- survives a scheduled refresh. Synthetic data only; no provider call.
begin;
select no_plan();
grant provena_worker to postgres with inherit false,set true;
create function pg_temp.p180_id(n integer) returns uuid language sql immutable as $fn$
  select ('18000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
set local role provena_migrator;
create temporary table p180_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on p180_results to provena_worker;
create function pg_temp.p180_now() returns text language sql volatile security definer as $fn$
  select private.enrichment_timestamp(pg_catalog.clock_timestamp());
$fn$;
grant execute on function pg_temp.p180_now() to provena_worker;

create function pg_temp.p180_fields() returns jsonb language sql immutable as $fn$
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

-- One healthy settlement whose every proof lives the new forty-five minutes.
create function pg_temp.p180_bundle(p_lease jsonb,p_credits integer) returns jsonb language sql immutable as $fn$
  with facts as (select p_lease->'startedAt' as observed,
    pg_catalog.to_jsonb(private.enrichment_timestamp((p_lease->>'startedAt')::timestamptz+interval '45 minutes')) as expires,
    pg_catalog.to_jsonb(p_credits) as credits),
  endpoints as (select pg_catalog.jsonb_build_object(
    'search',pg_catalog.jsonb_build_object('capability','search','path','/person/search','access','granted','effectiveRateLimitRpm',30,'fields',pg_temp.p180_fields()),
    'profileEnrich',pg_catalog.jsonb_build_object('capability','profile_enrich','path','/person/enrich','access','granted','effectiveRateLimitRpm',20,'fields',pg_temp.p180_fields()),
    'contactEnrichment',pg_catalog.jsonb_build_object('capability','contact_enrichment','path','/person/contact/enrich','access','granted','effectiveRateLimitRpm',10,'fields',pg_temp.p180_fields())) as value)
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'accountObservation',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',facts.observed,'expiresAt',facts.expires,'globalStatus','connected','globalErrorCode',null,
      'creditsRemaining',facts.credits,'tokenLimitRpm',120,'endpoints',endpoints.value,'retryAfterMs',null,'billingEvidence',null),
    'searchAdmissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'mappingContractId','crust-person-search-2025-11-01.strategy-filters-v1','observedAt',facts.observed,
      'expiresAt',facts.expires,'endpointGranted',true,'selectedResponseFields','["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb,
      'creditsRemaining',facts.credits,'effectiveRateLimitRpm',30,'tokenLimitRpm',120),
    'profileAdmissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',facts.observed,'expiresAt',facts.expires,'endpointGranted',true,'fields',pg_temp.p180_fields(),
      'creditsRemaining',facts.credits,'effectiveRateLimitRpm',20,'tokenLimitRpm',120),
    'contactObservation',pg_catalog.jsonb_build_object('schemaVersion',1,'observedAt',facts.observed,
      'status','connected','errorCode',null,'admissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,
        'observedAt',facts.observed,'expiresAt',facts.expires,'endpointGranted',true,'personalEmailGranted',true,
        'personalEmailStatusGranted',true,'creditsRemaining',facts.credits,'effectiveRateLimitRpm',10,'tokenLimitRpm',120),
      'observedAccess',pg_catalog.jsonb_build_object('personalEmailGranted',true,'personalEmailStatusGranted',true,
        'effectiveRateLimitRpm',10,'tokenLimitRpm',120),'creditsRemaining',facts.credits,'retryAfterMs',null,'billingEvidence',null))
  from facts,endpoints;
$fn$;

-- The same discovery, but the provider could not be reached: no proof.
create function pg_temp.p180_unreachable(p_bundle jsonb) returns jsonb language plpgsql immutable as $fn$
declare result jsonb:=p_bundle;
begin
  result:=pg_catalog.jsonb_set(result,'{accountObservation,globalStatus}','"degraded"');
  result:=pg_catalog.jsonb_set(result,'{accountObservation,globalErrorCode}','"provider_unavailable"');
  result:=pg_catalog.jsonb_set(result,'{searchAdmissionProof}','null');
  result:=pg_catalog.jsonb_set(result,'{profileAdmissionProof}','null');
  result:=pg_catalog.jsonb_set(result,'{contactObservation,status}','"degraded"');
  result:=pg_catalog.jsonb_set(result,'{contactObservation,errorCode}','"provider_unavailable"');
  result:=pg_catalog.jsonb_set(result,'{contactObservation,admissionProof}','null');
  return result;
end
$fn$;

-- Move the recorded discovery lease, the account observation and every stored
-- proof back in time together, as if that probe had happened earlier.
create function pg_temp.p180_age_discovery(p_by interval) returns void language plpgsql volatile as $fn$
declare config jsonb; path text[];
begin
  select config_json into config from app.provider_connections where provider='crust';
  foreach path slice 1 in array array[
    ['contactEnrichmentDiscoveryV1','requestedAt'],['contactEnrichmentDiscoveryV1','startedAt'],
    ['contactEnrichmentDiscoveryV1','expiresAt'],['contactEnrichmentDiscoveryV1','nextEligibleAt'],
    ['crustAccountObservationV1','observedAt'],['crustAccountObservationV1','expiresAt'],
    ['contactEnrichmentObservationV1','observedAt'],
    ['contactEnrichmentObservationV1','admissionProof','observedAt'],
    ['contactEnrichmentObservationV1','admissionProof','expiresAt'],
    ['contactEnrichmentAdmissionV1','observedAt'],['contactEnrichmentAdmissionV1','expiresAt'],
    ['sourcingSearchAdmissionV1','observedAt'],['sourcingSearchAdmissionV1','expiresAt'],
    ['sourcingProfileAdmissionV1','observedAt'],['sourcingProfileAdmissionV1','expiresAt']] loop
    if pg_catalog.jsonb_typeof(config#>path)='string' then
      config:=pg_catalog.jsonb_set(config,path,pg_catalog.to_jsonb(
        private.enrichment_timestamp((config#>>path)::timestamptz-p_by)));
    end if;
  end loop;
  update app.provider_connections set config_json=config where provider='crust';
  -- A staged discovery permit must expire after its admission, so both move.
  update app.crust_token_rate_gate set next_allowed_at='-infinity',
    last_admitted_at=case when discovery_probe_token is null then last_admitted_at
      else last_admitted_at-p_by end,
    discovery_permit_expires_at=case when discovery_permit_expires_at is null then null
      else discovery_permit_expires_at-p_by end
  where singleton;
end
$fn$;

-- The Search proof a Run request pins beside its capability context.
create function pg_temp.p180_pinned_proof(p_context jsonb) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion',2,'apiVersion','2025-11-01',
    'observedAt',p_context#>'{search,observedAt}','expiresAt',p_context#>'{search,expiresAt}',
    'endpointGranted',p_context#>>'{search,endpointAccess}'='granted',
    'selectedResponseFields',p_context#>'{search,selectedResponseFields}',
    'creditsRemaining',p_context#>'{search,creditsRemaining}',
    'effectiveRateLimitRpm',p_context#>'{search,effectiveRateLimitRpm}',
    'tokenLimitRpm',p_context#>'{search,tokenLimitRpm}');
$fn$;

create function pg_temp.p180_proofs_present() returns boolean language sql stable as $fn$
  select coalesce((select private.sourcing_search_admission_proof(config_json->'sourcingSearchAdmissionV1',pg_catalog.clock_timestamp()) is not null
      and private.sourcing_profile_admission_proof(config_json->'sourcingProfileAdmissionV1',pg_catalog.clock_timestamp()) is not null
      and private.enrichment_admission_proof(config_json->'contactEnrichmentAdmissionV1',pg_catalog.clock_timestamp()) is not null
    from app.provider_connections where provider='crust'),false);
$fn$;

create function pg_temp.p180_proofs_absent() returns boolean language sql stable as $fn$
  select coalesce((select not config_json ?| array['contactEnrichmentAdmissionV1','sourcingSearchAdmissionV1',
      'sourcingProfileAdmissionV1','employerFactsAdmissionV1']
    from app.provider_connections where provider='crust'),false);
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision='20260912122000'
  and minimum_runtime_revision='20260908022000'),'PRO-180 preserves the runtime compatibility floor');
select ok(not exists(select 1 from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row on namespace_row.oid=procedure_row.pronamespace
    where namespace_row.nspname='private' and procedure_row.proname='pro_180_patch_function')
  and not exists(select 1 from pg_catalog.unnest(array['anon','authenticated','provena_web','provena_worker']) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name,
      'private.sourcing_run_capability_is_current(jsonb,jsonb,timestamp with time zone)','EXECUTE')),
  'the patch helper is gone and the Run capability check is no caller door');
select ok((select pg_catalog.bool_and(
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(signature.value::pg_catalog.regprocedure),
        'private.sourcing_run_capability_is_current(')>0
      and pg_catalog.strpos(pg_catalog.pg_get_functiondef(signature.value::pg_catalog.regprocedure),'current_context')=0
      and pg_catalog.strpos(pg_catalog.pg_get_functiondef(signature.value::pg_catalog.regprocedure),'captured_at')=0)
    from pg_catalog.unnest(array[
      'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)',
      'private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid)'
    ]) signature(value)),
  'Search reservation and its calling transition both read the Run capability check');

update app.provider_connections set config_json='{}',status='pending',last_error_code=null,revoked_at=null where provider='crust';
update app.crust_token_rate_gate set next_allowed_at='-infinity',cooldown_until=null,
  discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton;

set local role provena_worker;
insert into p180_results values('first',private.reserve_crust_capability_probe(pg_temp.p180_id(1),pg_temp.p180_id(2),pg_temp.p180_now()));
set local role provena_migrator;
insert into p180_results select 'first-bundle',pg_temp.p180_bundle(value->'lease',100) from p180_results where name='first';
set local role provena_worker;
insert into p180_results select 'first-settled',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from p180_results where name='first'),pg_temp.p180_id(1),pg_temp.p180_id(2),value)
  from p180_results where name='first-bundle';
set local role provena_migrator;
select is((select value->>'outcome' from p180_results where name='first-settled'),'recorded',
  'a healthy discovery records forty-five-minute proofs');

select ok((select private.sourcing_search_admission_proof(config_json->'sourcingSearchAdmissionV1',pg_catalog.clock_timestamp()+interval '44 minutes') is not null
    and private.sourcing_profile_admission_proof(config_json->'sourcingProfileAdmissionV1',pg_catalog.clock_timestamp()+interval '44 minutes') is not null
    and private.enrichment_admission_proof(config_json->'contactEnrichmentAdmissionV1',pg_catalog.clock_timestamp()+interval '44 minutes') is not null
    and private.sourcing_search_admission_proof(config_json->'sourcingSearchAdmissionV1',pg_catalog.clock_timestamp()+interval '45 minutes') is null
    and private.enrichment_admission_proof(config_json->'contactEnrichmentAdmissionV1',pg_catalog.clock_timestamp()+interval '45 minutes') is null
  from app.provider_connections where provider='crust'),
  'a recorded proof stays current past one late scheduled refresh and still expires');
select ok((select private.crust_account_observation_valid(value->'accountObservation')
    and not private.crust_account_observation_valid(pg_catalog.jsonb_set(value->'accountObservation','{expiresAt}',
      pg_catalog.to_jsonb(private.enrichment_timestamp(
        (value#>>'{accountObservation,observedAt}')::timestamptz+interval '45 minutes 1 millisecond'))))
    and not private.crust_capability_discovery_observation_valid(pg_catalog.jsonb_set(value,'{accountObservation,expiresAt}',
      pg_catalog.to_jsonb(private.enrichment_timestamp(
        (value#>>'{accountObservation,observedAt}')::timestamptz+interval '46 minutes'))))
  from p180_results where name='first-bundle'),
  'account observations accept the forty-five-minute lifetime and nothing longer');
select ok((with proof as (select pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',value#>'{accountObservation,observedAt}','creditsRemaining',100,'tokenLimitRpm',120,'enrich',null,
      'search',pg_catalog.jsonb_build_object('endpointGranted',true,'effectiveRateLimitRpm',30,'responseFields',
        '["companies.crustdata_company_id","companies.basic_info.name","companies.headcount.total","companies.headcount.growth_percent.1m","companies.headcount.growth_percent.3m","companies.headcount.growth_percent.6m","companies.headcount.growth_percent.12m","companies.funding.last_round_type","companies.funding.last_fundraise_date","companies.revenue.acquisition_status"]'::jsonb)) as value,
      (value#>>'{accountObservation,observedAt}')::timestamptz as observed
    from p180_results where name='first-bundle')
  select private.employer_facts_admission_proof_is_valid(proof.value||pg_catalog.jsonb_build_object('expiresAt',
      private.enrichment_timestamp(proof.observed+interval '45 minutes')))
    and not private.employer_facts_admission_proof_is_valid(proof.value||pg_catalog.jsonb_build_object('expiresAt',
      private.enrichment_timestamp(proof.observed+interval '46 minutes')))
  from proof),'the company endpoint proof shares the same lifetime bound');

insert into p180_results values('pinned-context',private.current_strategy_capability_context(pg_catalog.clock_timestamp()));
insert into p180_results select 'pinned-proof',pg_temp.p180_pinned_proof(value) from p180_results where name='pinned-context';
select ok((select context.value#>>'{search,status}'='available'
    and private.sourcing_run_capability_is_current(context.value,proof.value,pg_catalog.clock_timestamp())
  from p180_results context,p180_results proof where context.name='pinned-context' and proof.name='pinned-proof'),
  'a Run pinned to the current account observation is executable');

-- A connection seeded with a just-observed proof and no discovery lease, as the
-- Publish acceptance fixture does, stays current without another discovery.
insert into p180_results select 'saved-discovery-state',config_json->'contactEnrichmentDiscoveryV1'
  from app.provider_connections where provider='crust';
update app.provider_connections set config_json=config_json-'contactEnrichmentDiscoveryV1' where provider='crust';
set local role provena_worker;
insert into p180_results values('fresh-without-lease',private.reserve_crust_capability_probe(pg_temp.p180_id(21),pg_temp.p180_id(22),pg_temp.p180_now()));
set local role provena_migrator;
select ok((select value->>'outcome'='current' from p180_results where name='fresh-without-lease')
    and (select discovery_probe_token is null from app.crust_token_rate_gate where singleton),
  'a just-observed proof without a discovery lease is current and starts no discovery');
update app.provider_connections set config_json=pg_catalog.jsonb_set(config_json,'{contactEnrichmentDiscoveryV1}',
  (select value from p180_results where name='saved-discovery-state')) where provider='crust';

-- Request times are strictly increasing millisecond watermarks.
select pg_catalog.pg_sleep(0.005);
set local role provena_worker;
insert into p180_results values('within-spacing',private.reserve_crust_capability_probe(pg_temp.p180_id(3),pg_temp.p180_id(4),pg_temp.p180_now()));
set local role provena_migrator;
select ok((select value->>'outcome'='current' from p180_results where name='within-spacing'),
  'a current proof answers while discovery spacing has not elapsed');

select pg_temp.p180_age_discovery(interval '16 minutes');
update app.crust_token_rate_gate set cooldown_until=pg_catalog.clock_timestamp()+interval '1 minute' where singleton;
set local role provena_worker;
insert into p180_results values('cooldown',private.reserve_crust_capability_probe(pg_temp.p180_id(5),pg_temp.p180_id(6),pg_temp.p180_now()));
set local role provena_migrator;
select ok((select value->>'outcome'='current' from p180_results where name='cooldown'),
  'a current proof answers while the shared token gate cools down');

update app.crust_token_rate_gate set cooldown_until=null,next_allowed_at='-infinity' where singleton;
set local role provena_worker;
insert into p180_results values('refresh',private.reserve_crust_capability_probe(pg_temp.p180_id(7),pg_temp.p180_id(8),pg_temp.p180_now()));
set local role provena_migrator;
select is((select value->>'outcome' from p180_results where name='refresh'),'admitted',
  'a current proof older than discovery spacing is refreshed as soon as spacing allows');
select ok(pg_temp.p180_proofs_present(),'the previous proof stays consumable while its refresh is leased');
select pg_catalog.pg_sleep(0.005);
set local role provena_worker;
insert into p180_results values('during-refresh',private.reserve_crust_capability_probe(pg_temp.p180_id(9),pg_temp.p180_id(10),pg_temp.p180_now()));
set local role provena_migrator;
select ok((select value->>'outcome'='current' from p180_results where name='during-refresh'),
  'another probe during the leased refresh reads the retained proof as current');

insert into p180_results select 'refresh-bundle',pg_temp.p180_bundle(value->'lease',90) from p180_results where name='refresh';
set local role provena_worker;
insert into p180_results select 'refresh-settled',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from p180_results where name='refresh'),pg_temp.p180_id(7),pg_temp.p180_id(8),value)
  from p180_results where name='refresh-bundle';
set local role provena_migrator;
select is((select value->>'outcome' from p180_results where name='refresh-settled'),'recorded',
  'the refresh settles a newer observation with fewer remaining credits');
select ok((select private.current_strategy_capability_context(pg_catalog.clock_timestamp()) is distinct from context.value
    and private.sourcing_run_capability_is_current(context.value,proof.value,pg_catalog.clock_timestamp())
  from p180_results context,p180_results proof where context.name='pinned-context' and proof.name='pinned-proof'),
  'a scheduled refresh keeps a pinned Run executable under the newer observation');
select ok((select not private.sourcing_run_capability_is_current(context.value,
      pg_catalog.jsonb_set(proof.value,'{creditsRemaining}','1'),pg_catalog.clock_timestamp())
    and not private.sourcing_run_capability_is_current(context.value,proof.value,
      pg_catalog.clock_timestamp()+interval '46 minutes')
    and not private.sourcing_run_capability_is_current(context.value,proof.value,null)
    and not private.sourcing_run_capability_is_current(
      pg_catalog.jsonb_set(context.value,'{target,filtersSchemaVersion}','2'),proof.value,pg_catalog.clock_timestamp())
  from p180_results context,p180_results proof where context.name='pinned-context' and proof.name='pinned-proof'),
  'a tampered pinned proof, an expired observation and another execution target all fail closed');
update app.provider_connections set config_json=pg_catalog.jsonb_set(config_json,
  '{crustAccountObservationV1,endpoints,search,access}','"denied"') where provider='crust';
select ok((select not private.sourcing_run_capability_is_current(context.value,proof.value,pg_catalog.clock_timestamp())
  from p180_results context,p180_results proof where context.name='pinned-context' and proof.name='pinned-proof'),
  'a refreshed observation that denies Search stops the pinned Run');
update app.provider_connections set config_json=pg_catalog.jsonb_set(config_json,
  '{crustAccountObservationV1,endpoints,search,access}','"granted"') where provider='crust';

select pg_temp.p180_age_discovery(interval '16 minutes');
set local role provena_worker;
insert into p180_results values('unreachable',private.reserve_crust_capability_probe(pg_temp.p180_id(11),pg_temp.p180_id(12),pg_temp.p180_now()));
set local role provena_migrator;
insert into p180_results select 'unreachable-bundle',pg_temp.p180_unreachable(pg_temp.p180_bundle(value->'lease',90))
  from p180_results where name='unreachable';
set local role provena_worker;
insert into p180_results select 'unreachable-settled',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from p180_results where name='unreachable'),pg_temp.p180_id(11),pg_temp.p180_id(12),value)
  from p180_results where name='unreachable-bundle';
set local role provena_migrator;
select ok((select value->>'outcome'='admitted' from p180_results where name='unreachable')
    and (select value->>'outcome'='recorded' from p180_results where name='unreachable-settled')
    and pg_temp.p180_proofs_absent()
    and (select status='degraded' from app.provider_connections where provider='crust'),
  'an unreachable refresh still clears every proof');
select ok((select not private.sourcing_run_capability_is_current(context.value,proof.value,pg_catalog.clock_timestamp())
  from p180_results context,p180_results proof where context.name='pinned-context' and proof.name='pinned-proof'),
  'a pinned Run cannot execute once the account is unreachable');
select pg_catalog.pg_sleep(0.005);
set local role provena_worker;
insert into p180_results values('after-unreachable',private.reserve_crust_capability_probe(pg_temp.p180_id(13),pg_temp.p180_id(14),pg_temp.p180_now()));
set local role provena_migrator;
select ok((select value->>'outcome'='waiting' from p180_results where name='after-unreachable'),
  'without a proof, discovery spacing makes the next probe wait');

-- Restore a healthy proof, lease a refresh, and let that lease expire unsettled.
select pg_temp.p180_age_discovery(interval '16 minutes');
set local role provena_worker;
insert into p180_results values('recover',private.reserve_crust_capability_probe(pg_temp.p180_id(15),pg_temp.p180_id(16),pg_temp.p180_now()));
set local role provena_migrator;
insert into p180_results select 'recover-bundle',pg_temp.p180_bundle(value->'lease',80) from p180_results where name='recover';
set local role provena_worker;
insert into p180_results select 'recover-settled',private.record_crust_capability_probe(
  (select (value#>>'{lease,connectionId}')::uuid from p180_results where name='recover'),pg_temp.p180_id(15),pg_temp.p180_id(16),value)
  from p180_results where name='recover-bundle';
set local role provena_migrator;
select pg_temp.p180_age_discovery(interval '16 minutes');
set local role provena_worker;
insert into p180_results values('lost-refresh',private.reserve_crust_capability_probe(pg_temp.p180_id(17),pg_temp.p180_id(18),pg_temp.p180_now()));
set local role provena_migrator;
select ok((select value->>'outcome'='recorded' from p180_results where name='recover-settled')
    and (select value->>'outcome'='admitted' from p180_results where name='lost-refresh')
    and pg_temp.p180_proofs_present(),
  'a recovered account leases another refresh while its proof stays consumable');
select pg_temp.p180_age_discovery(interval '31 seconds');
set local role provena_worker;
insert into p180_results values('after-lost-refresh',private.reserve_crust_capability_probe(pg_temp.p180_id(19),pg_temp.p180_id(20),pg_temp.p180_now()));
set local role provena_migrator;
select ok((select value->>'outcome'='waiting' from p180_results where name='after-lost-refresh')
    and pg_temp.p180_proofs_absent(),
  'an expired unsettled refresh lease still clears the retained proof');

select * from finish();
rollback;
