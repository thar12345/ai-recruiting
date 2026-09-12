-- A5-18 open-to-work and recently-changed-jobs retrieval probes.
-- Synthetic identifiers only; no provider or network operation is performed.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a518p_id(n integer)
returns uuid language sql immutable as $function$
  select ('77100000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions
  where revision='20260911171000' and minimum_runtime_revision='20260908022000'),
  'A5-18 signal probe revision preserves the runtime floor');

select ok((select relation_row.relrowsecurity from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app' and relation_row.relname='sourcing_signal_probes'),
  'the probe table has row level security');
select ok(not exists(select 1
  from pg_catalog.unnest(array['public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker']) caller(role_name)
  where pg_catalog.has_table_privilege(caller.role_name,'app.sourcing_signal_probes','SELECT,INSERT,UPDATE,DELETE')),
  'no runtime role reads or writes probe rows directly');
select ok(pg_catalog.has_table_privilege('provena_backup','app.sourcing_signal_probes','SELECT'),
  'backup can export probe rows');
select ok(pg_catalog.has_function_privilege('provena_worker','private.register_sourcing_signal_probes(uuid,bigint,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.admit_sourcing_signal_probe_call(uuid,bigint,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.settle_sourcing_signal_probe_call(uuid,uuid,jsonb)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.admit_sourcing_signal_probe_call(uuid,bigint,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.register_sourcing_signal_probes(uuid,bigint,uuid)','EXECUTE'),
  'only the worker enters the paid probe fence');
select ok(not exists(select 1
  from pg_catalog.unnest(array['public','anon','authenticated','provena_web','provena_worker']) caller(role_name)
  where pg_catalog.has_function_privilege(caller.role_name,'private.sourcing_signal_probe_counts(uuid,bigint)','EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,'private.sourcing_signal_probe_person_id(jsonb)','EXECUTE')),
  'probe helpers remain internal');

select ok(private.sourcing_signal_probe_ids_valid(array[1,5,9]::bigint[],1,100),
  'an ascending unique identity list validates');
select ok(not private.sourcing_signal_probe_ids_valid(array[5,1]::bigint[],1,100)
  and not private.sourcing_signal_probe_ids_valid(array[1,1]::bigint[],1,100)
  and not private.sourcing_signal_probe_ids_valid(array[]::bigint[],1,100)
  and not private.sourcing_signal_probe_ids_valid(array[0]::bigint[],1,100)
  and not private.sourcing_signal_probe_ids_valid(null,0,100),
  'unordered, repeated, empty, non-positive and null identity lists are refused');
select ok(private.sourcing_signal_probe_ids_valid(array[]::bigint[],0,100),
  'an empty matched list is valid where the minimum allows it');

reset role;
insert into auth.users(id) values(pg_temp.a518p_id(1));
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a518p_id(10),pg_temp.a518p_id(1),'a518p@example.test','A5-18 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a518p_id(20),'A5-18 Probe Company','a518p-company','UTC',pg_temp.a518p_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.a518p_id(30),pg_temp.a518p_id(20),'A5-18 Probe Role','active','UTC',pg_temp.a518p_id(10));
insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id,started_at)
values(pg_temp.a518p_id(40),pg_temp.a518p_id(30),1,'crust_search',pg_temp.a518p_id(41),pg_temp.a518p_id(42),
  pg_temp.a518p_id(43),100,'running',pg_temp.a518p_id(10),now());
insert into app.sourcing_run_jobs(
  job_run_id,sourcing_run_id,role_id,company_id,strategy_id,
  strategy_version_id,strategy_approval_id,strategy_content_checksum,
  strategy_grounding_checksum,strategy_root_lock_version,role_brain_id,
  role_brain_version_id,role_brain_content_checksum,role_brain_lock_version,
  company_brain_id,company_brain_version_id,company_brain_content_checksum,
  company_brain_lock_version,requester_member_id,initial_outbox_event_id,
  request_schema_version,sourcing_contract_version,run_policy_version,
  scoring_policy_version,thresholds_version,search_cost_policy_version,
  as_of_date_utc,api_version,compiler_id,filters_schema_version,
  criteria_schema_version,mapping_contract_id,filter_hash,request_hash,
  projection_hash,exclusion_hash,exclusion_count,
  provider_exclusion_maximum,serialized_request_bytes,
  capability_context_schema_version,capability_context_json,
  capability_context_checksum,search_admission_proof_json,
  search_admission_proof_checksum,indexed_value_checks_json,
  indexed_value_checks_checksum,scoring_cost_policy_id,
  scoring_maximum_milli_credits,initial_search_credit_ceiling_milli,
  authorized_search_credit_ceiling_milli,automatic_replacement_requests,
  member_replacement_requests_maximum,work_generation,
  authorized_scoring_ceiling_milli_usd,reserved_scoring_ceiling_milli_usd
) values (
  pg_temp.a518p_id(44),pg_temp.a518p_id(40),pg_temp.a518p_id(30),pg_temp.a518p_id(20),pg_temp.a518p_id(45),
  pg_temp.a518p_id(41),pg_temp.a518p_id(46),repeat('a',64),repeat('b',64),0,
  pg_temp.a518p_id(47),pg_temp.a518p_id(42),repeat('c',64),0,
  pg_temp.a518p_id(48),pg_temp.a518p_id(43),repeat('d',64),0,
  pg_temp.a518p_id(10),pg_catalog.gen_random_uuid(),1,1,1,1,1,1,current_date,
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-09-v1',17600,3000,3000,0,1,1,17600,17600
);

-- Persons 1..105 are eligible with provider identities 9000+n in reverse
-- insertion order; 106 is eligible but suppressed now; 107 is an excluded
-- result; 108 has no present provider identity.
insert into app.people(id,full_name)
select pg_temp.a518p_id(1000+n),'A5-18 Probe Person '||n from pg_catalog.generate_series(1,108) series(n);
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope)
select pg_temp.a518p_id(2000+n),pg_temp.a518p_id(1000+n),1,'A5-18 Probe Person '||n,
  case when n=108 then pg_catalog.jsonb_build_object('providerPersonId',pg_catalog.jsonb_build_object(
      'availability','absent','sourceFieldId','basic_profile.provider_person_id','truncation',null,'value',null))
    else pg_catalog.jsonb_build_object('providerPersonId',pg_catalog.jsonb_build_object(
      'availability','present','sourceFieldId','basic_profile.provider_person_id','truncation',null,
      'value',9200-n)) end,
  pg_catalog.lpad(n::text,64,'0'),now(),'search'
from pg_catalog.generate_series(1,108) series(n);
insert into app.sourcing_run_results(id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,exclusion_reason,review_disposition)
select pg_temp.a518p_id(3000+n),pg_temp.a518p_id(40),pg_temp.a518p_id(30),pg_temp.a518p_id(41),
  pg_temp.a518p_id(1000+n),case when n<>107 then pg_temp.a518p_id(4000+n) end,pg_temp.a518p_id(2000+n),n,true,
  case when n<>107 then 'eligible' else 'suppressed' end,
  case when n<>107 then null else 'company_suppressed' end,
  case when n<>107 then 'pending' else 'not_reviewable' end
from pg_catalog.generate_series(1,108) series(n);
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,
  created_by_actor_kind,created_by_member_id)
values(pg_temp.a518p_id(50),pg_temp.a518p_id(20),pg_temp.a518p_id(1106),'manual','a518p_fixture',
  'member',pg_temp.a518p_id(10));

reset role;
reset session_replication_role;
set local role provena_migrator;

select throws_ok($sql$insert into app.sourcing_provider_attempts(provider_connection_id,endpoint,work_kind,work_id,
    sourcing_run_id,generation,attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    claim_token,permit_id,lease_expires_at)
  values(gen_random_uuid(),'search','signal_probe','77100000-0000-4000-8000-000000000040',
    '77100000-0000-4000-8000-000000000040',1,1,'signal-probe-run-scoped',repeat('0',64),2,60,
    gen_random_uuid(),gen_random_uuid(),now()+interval '1 minute')$sql$,
  '23514',null,'a probe attempt can never populate the Run Search column');
select throws_ok($sql$insert into app.sourcing_provider_attempts(provider_connection_id,endpoint,work_kind,work_id,
    generation,attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    claim_token,permit_id,lease_expires_at)
  values(gen_random_uuid(),'search','signal_probe','77100000-0000-4000-8000-000000000040',
    1,1,'signal-probe-overpriced',repeat('0',64),2,90,
    gen_random_uuid(),gen_random_uuid(),now()+interval '1 minute')$sql$,
  '23514',null,'a probe attempt reserves exactly thirty milli-credits per identity');
select throws_ok($sql$insert into app.sourcing_signal_probes(sourcing_run_id,generation,flag,chunk_ordinal,
    provider_person_ids,state,correlation_id)
  values('77100000-0000-4000-8000-000000000040',1,'open_to_work',0,array[3,2]::bigint[],'pending',gen_random_uuid())$sql$,
  '23514',null,'probe identities must be ascending');
select throws_ok($sql$insert into app.sourcing_signal_probes(sourcing_run_id,generation,flag,chunk_ordinal,
    provider_person_ids,state,matched_provider_person_ids,correlation_id)
  values('77100000-0000-4000-8000-000000000040',1,'open_to_work',0,array[2,3]::bigint[],'pending',
    array[2]::bigint[],gen_random_uuid())$sql$,
  '23514',null,'only a loaded probe keeps matched identities');
reset role;

set local role provena_worker;
select private.register_sourcing_signal_probes(pg_temp.a518p_id(40),2,pg_temp.a518p_id(60)) as a518p_stale \gset
select private.register_sourcing_signal_probes(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_registered \gset
select private.register_sourcing_signal_probes(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_replayed \gset
select private.admit_sourcing_signal_probe_call(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_no_connection \gset
reset role;

select is(:'a518p_stale'::jsonb->>'outcome','stale','a different Run generation registers nothing');
select is(:'a518p_registered'::jsonb->>'outcome','registered','the exact Run generation registers its probes');
select is(:'a518p_registered'::jsonb->'counts',
  '{"probeCount":4,"pendingCount":4,"loadedCount":0,"failedCount":0,"skippedBudgetCount":0,"requestedIdCount":210,"matchedIdCount":0}'::jsonb,
  'two flags each receive two chunks of the 105 eligible, unsuppressed identities');
select is(:'a518p_replayed'::jsonb->>'outcome','replayed','registration replays without duplicating probes');
select is((select provider_person_ids[1:3] from app.sourcing_signal_probes
    where sourcing_run_id=pg_temp.a518p_id(40) and flag='open_to_work' and chunk_ordinal=0),
  array[9095,9096,9097]::bigint[],'chunks hold ascending provider identities');
select is((select pg_catalog.array_agg(pg_catalog.cardinality(provider_person_ids) order by chunk_ordinal)
    from app.sourcing_signal_probes where sourcing_run_id=pg_temp.a518p_id(40) and flag='recently_changed_jobs'),
  array[100,5],'a chunk holds at most one hundred identities');
select ok(not exists(select 1 from app.sourcing_signal_probes
    where sourcing_run_id=pg_temp.a518p_id(40) and (9094::bigint=any(provider_person_ids)
      or 9093::bigint=any(provider_person_ids))),
  'suppressed-now and excluded results are never probed');
select is(:'a518p_no_connection'::jsonb->>'outcome','capability_unavailable',
  'no account proof means no paid probe is admitted');
select ok(not exists(select 1 from app.sourcing_provider_attempts where work_kind='signal_probe'),
  'a refused admission writes no attempt');

set local role provena_migrator;
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,capabilities_json,config_json)
values(pg_temp.a518p_id(70),'crust','global','global','Synthetic signal probe proof','connected',pg_catalog.transaction_timestamp(),'{}',
 pg_catalog.jsonb_build_object('sourcingSearchAdmissionV1',pg_catalog.jsonb_build_object(
 'schemaVersion',1,'apiVersion','2025-11-01','mappingContractId','crust-person-search-2025-11-01.strategy-filters-v1',
 'observedAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()-interval '1 second'),
 'expiresAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()+interval '10 minutes'),
 'endpointGranted',true,'creditsRemaining',100,'effectiveRateLimitRpm',30,'tokenLimitRpm',null,
 'selectedResponseFields','["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb)));
reset role;

set local role provena_worker;
select private.admit_sourcing_signal_probe_call(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_first \gset
select private.admit_sourcing_signal_probe_call(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_while_calling \gset
reset role;

select is(:'a518p_first'::jsonb->>'outcome','calling','a fresh proof admits one probe');
select is(:'a518p_first'::jsonb->>'flag','open_to_work','probes run in flag and chunk order');
select is(pg_catalog.jsonb_array_length(:'a518p_first'::jsonb->'providerPersonIds'),100,
  'the first probe carries the first chunk');
select is((:'a518p_first'::jsonb->>'maxCreditsMilli')::integer,3000,'the probe reserves 30 milli-credits per identity');
select ok((select state='calling' and endpoint='search' and work_kind='signal_probe' and sourcing_run_id is null
    and work_id=pg_temp.a518p_id(40) and request_cardinality=100 and possible_dispatch_at is not null
    from app.sourcing_provider_attempts where id=(:'a518p_first'::jsonb->>'attemptId')::uuid),
  'the calling transition is committed before HTTP without naming the Run Search column');
select ok((select permit_id is not null from app.sourcing_endpoint_call_gates where endpoint='search'),
  'the shared search permit is held for the probe');
select is(:'a518p_while_calling'::jsonb->>'outcome','wait','a second admission waits instead of dispatching again');

set local role provena_worker;
select private.settle_sourcing_signal_probe_call((:'a518p_first'::jsonb->>'attemptId')::uuid,pg_temp.a518p_id(999),
  '{"outcome":"accepted","dispatched":true,"errorCode":null,"creditsUsedMilli":60,"providerRequestId":null,"retryAfterMs":null,"responseChecksum":"6666666666666666666666666666666666666666666666666666666666666666","matchedProviderPersonIds":[]}'::jsonb)
  as a518p_wrong_claim \gset
select private.settle_sourcing_signal_probe_call((:'a518p_first'::jsonb->>'attemptId')::uuid,
  (:'a518p_first'::jsonb->>'claimToken')::uuid,
  '{"outcome":"accepted","dispatched":true,"errorCode":"provider_timeout","creditsUsedMilli":60,"providerRequestId":null,"retryAfterMs":null,"responseChecksum":null,"matchedProviderPersonIds":[]}'::jsonb)
  as a518p_invalid \gset
select private.settle_sourcing_signal_probe_call((:'a518p_first'::jsonb->>'attemptId')::uuid,
  (:'a518p_first'::jsonb->>'claimToken')::uuid,
  '{"outcome":"accepted","dispatched":true,"errorCode":null,"creditsUsedMilli":60,"providerRequestId":"synthetic-request-1","retryAfterMs":null,"responseChecksum":"7777777777777777777777777777777777777777777777777777777777777777","matchedProviderPersonIds":[9120,9101]}'::jsonb)
  as a518p_settled \gset
select private.settle_sourcing_signal_probe_call((:'a518p_first'::jsonb->>'attemptId')::uuid,
  (:'a518p_first'::jsonb->>'claimToken')::uuid,
  '{"outcome":"accepted","dispatched":true,"errorCode":null,"creditsUsedMilli":60,"providerRequestId":null,"retryAfterMs":null,"responseChecksum":"7777777777777777777777777777777777777777777777777777777777777777","matchedProviderPersonIds":[]}'::jsonb)
  as a518p_replay \gset
reset role;

select is(:'a518p_wrong_claim'::jsonb->>'outcome','stale','a wrong claim token cannot settle the probe');
select is(:'a518p_invalid'::jsonb->>'outcome','invalid_result','an inconsistent result shape is refused');
select is(:'a518p_settled'::jsonb->>'attemptState','succeeded','an accepted probe settles the attempt');
select is((:'a518p_settled'::jsonb->>'matchedCount')::integer,2,'two requested identities matched');
select is(:'a518p_replay'::jsonb->>'outcome','already_settled','settlement is not applied twice');
select ok((select state='loaded' and matched_provider_person_ids=array[9101,9120]::bigint[]
    from app.sourcing_signal_probes where attempt_id=(:'a518p_first'::jsonb->>'attemptId')::uuid),
  'matched identities are stored ascending on the loaded probe');
select ok((select usage_outcome='known' and credits_used_milli=60 and provider_request_id='synthetic-request-1'
    from app.sourcing_provider_attempts where id=(:'a518p_first'::jsonb->>'attemptId')::uuid)
  and (select permit_id is null from app.sourcing_endpoint_call_gates where endpoint='search')
  and (select status='completed' from app.idempotency_records where scope='provider_effect:crust'
    and idempotency_key='v1|signal_probe|'||(:'a518p_first'::jsonb->>'attemptId')),
  'usage is retained, the permit released and the provider effect completed');

-- The second probe names an identity it did not request.
set local role provena_migrator;
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='search';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=null where singleton;
reset role;
set local role provena_worker;
select private.admit_sourcing_signal_probe_call(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_second \gset
select private.settle_sourcing_signal_probe_call((:'a518p_second'::jsonb->>'attemptId')::uuid,
  (:'a518p_second'::jsonb->>'claimToken')::uuid,
  '{"outcome":"accepted","dispatched":true,"errorCode":null,"creditsUsedMilli":30,"providerRequestId":null,"retryAfterMs":null,"responseChecksum":"8888888888888888888888888888888888888888888888888888888888888888","matchedProviderPersonIds":[9001]}'::jsonb)
  as a518p_unrequested \gset
reset role;
select is(pg_catalog.jsonb_array_length(:'a518p_second'::jsonb->'providerPersonIds'),5,
  'the second probe carries the remaining open-to-work chunk');
select is(:'a518p_unrequested'::jsonb->>'attemptState','refused',
  'an identity that was not requested fails the response closed');
select ok((select state='failed' and error_code='provider_response_malformed' and matched_provider_person_ids is null
    from app.sourcing_signal_probes where attempt_id=(:'a518p_second'::jsonb->>'attemptId')::uuid),
  'no unrequested identity is stored');

-- The third probe is dispatched, then its lease expires without settlement.
set local role provena_migrator;
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='search';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=null where singleton;
reset role;
set local role provena_worker;
select private.admit_sourcing_signal_probe_call(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_third \gset
reset role;
select is(:'a518p_third'::jsonb->>'flag','recently_changed_jobs','the next flag follows once open-to-work is settled');

set local session_replication_role=replica;
set local role provena_migrator;
-- One captured clock value keeps possible_dispatch_at>=created_at regardless
-- of the order in which the SET expressions are evaluated.
update app.sourcing_provider_attempts set created_at=captured.at-interval '3 minutes',
  possible_dispatch_at=captured.at-interval '3 minutes',
  lease_expires_at=captured.at-interval '1 second'
  from (select pg_catalog.clock_timestamp() as at) captured
  where id=(:'a518p_third'::jsonb->>'attemptId')::uuid;
-- Leave room for less than the last five-identity chunk.
update app.sourcing_run_jobs set signal_probe_maximum_milli_credits=6200 where sourcing_run_id=pg_temp.a518p_id(40);
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp(),
  permit_id=null,attempt_id=null,work_id=null,generation=null,claim_token=null,acquired_at=null,expires_at=null
  where endpoint='search';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=null where singleton;
reset role;
reset session_replication_role;

set local role provena_worker;
select private.admit_sourcing_signal_probe_call(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_budget \gset
select private.settle_sourcing_signal_probe_call((:'a518p_third'::jsonb->>'attemptId')::uuid,
  (:'a518p_third'::jsonb->>'claimToken')::uuid,
  '{"outcome":"accepted","dispatched":true,"errorCode":null,"creditsUsedMilli":0,"providerRequestId":null,"retryAfterMs":null,"responseChecksum":"9999999999999999999999999999999999999999999999999999999999999999","matchedProviderPersonIds":[]}'::jsonb)
  as a518p_late \gset
select private.admit_sourcing_signal_probe_call(pg_temp.a518p_id(40),1,pg_temp.a518p_id(60)) as a518p_complete \gset
reset role;

select ok((select state='unknown' and error_code='provider_call_ambiguous' and usage_outcome='unknown'
    from app.sourcing_provider_attempts where id=(:'a518p_third'::jsonb->>'attemptId')::uuid)
  and (select state='unknown' from app.sourcing_signal_probes
    where attempt_id=(:'a518p_third'::jsonb->>'attemptId')::uuid),
  'an expired possible dispatch becomes terminal unknown and is never offered again');
select is(:'a518p_late'::jsonb->>'outcome','already_settled','a late response cannot rewrite the unknown probe');
select is(:'a518p_budget'::jsonb->>'outcome','budget_exhausted','the pinned Run ceiling stops further probes');
select is(:'a518p_budget'::jsonb->'counts',
  '{"probeCount":4,"pendingCount":0,"loadedCount":1,"failedCount":2,"skippedBudgetCount":1,"requestedIdCount":210,"matchedIdCount":2}'::jsonb,
  'counts reconcile loaded, failed, unknown and budget-skipped probes');
select is(:'a518p_complete'::jsonb->>'outcome','complete','nothing remains to admit');

select * from finish();
rollback;
