-- A5-15: an otherwise valid Search must not buy profiles for an unusable scorer.
begin;
select no_plan();
set local role provena_migrator;

select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-09-v1',1,1,300,52800
), 'the inactive reviewed scoring prompt cannot authorize paid Search');

update app.ai_prompt_versions set activated_at=pg_catalog.transaction_timestamp()
where id='a5080000-0000-4000-8000-000000000001' and activated_at is null;

select ok(private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-09-v1',1,1,300,52800
), 'the exact current model, schema, template and full batch reservation pass');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-09-v1',1,1,300,42000
), 'the former hand-coded 140-per-candidate estimate is refused before Search');
select ok(not private.sourcing_scoring_policy_is_ready(
  'synthetic-concurrency-scoring-v1',1,1,300,52800
), 'an unregistered cost policy cannot buy profiles');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-09-v1',2,1,300,52800
), 'a stale arithmetic policy version cannot buy profiles');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-09-v1',1,2,300,52800
), 'a stale threshold version cannot buy profiles');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-09-v1',1,1,501,88176
), 'the authoritative preflight retains the 500-row ceiling');
select ok(not private.sourcing_scoring_policy_is_ready(null,null,null,null,null),
  'missing pins fail closed');

update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp()
where id='a5080000-0000-4000-8000-000000000001';
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-09-v1',1,1,300,52800
), 'prompt retirement closes fresh paid admission');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker','provena_backup'
  ]) caller(name)
  where pg_catalog.has_function_privilege(caller.name,
    'private.sourcing_scoring_policy_is_ready(text,integer,integer,integer,bigint)','EXECUTE')
), 'the locking preflight helper grants no direct runtime or backup authority');

-- New purpose intent carries a price/version snapshot before it can claim.
update app.ai_prompt_versions set activated_at=pg_catalog.transaction_timestamp()
where id='a5120000-0000-4000-8000-000000000002' and activated_at is null;
insert into app.ai_runs(id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json)
values('a5150000-0000-4000-8000-000000000001','strategy_expansion',
  'a5120000-0000-4000-8000-000000000002','openai','gpt-5-mini','pending',
  'a5-purpose-accounting-test','{"schemaVersion":1}'::jsonb);
select is((select input_manifest_json->>'a5ReservedCostMilliUsd' from app.ai_runs
  where id='a5150000-0000-4000-8000-000000000001'),'40',
  'the seeded mini prompt reserves its own 128k/4k ceiling, separate from Candidate scoring');
select ok((select cost_minor is null and input_token_count is null and output_token_count is null
  and usage_measurement_status='unknown' from app.ai_runs
  where id='a5150000-0000-4000-8000-000000000001'), 'intent has unknown usage rather than invented zeros');
update app.ai_runs set status='processing' where id='a5150000-0000-4000-8000-000000000001';
select ok(not private.reserve_sourcing_strategy_ai_call('a5150000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_object('oversized',pg_catalog.repeat('x',128000))),
  'oversized complete input refuses paid invocation without consuming the reservation');
select ok(private.reserve_sourcing_strategy_ai_call('a5150000-0000-4000-8000-000000000001','{}'),
  'the exact active prompt and bounded complete envelope obtain one invocation');
select ok(not private.reserve_sourcing_strategy_ai_call('a5150000-0000-4000-8000-000000000001','{}'),
  'transport replay cannot obtain a second invocation on the same AI run');
select throws_ok($$update app.ai_runs set input_manifest_json=input_manifest_json||
  '{"a5ReservedCostMilliUsd":0}' where id='a5150000-0000-4000-8000-000000000001'$$,
  '55000','Sourcing AI cost pins are immutable.','the reserved purpose liability cannot be erased');
update app.ai_runs set status='failed',error_code='invalid_output',completed_at=pg_catalog.transaction_timestamp(),
  input_token_count=4000,output_token_count=1000,total_token_count=5000,
  usage_measurement_status='reported',cost_minor=999
where id='a5150000-0000-4000-8000-000000000001';
select is((select cost_minor from app.ai_runs where id='a5150000-0000-4000-8000-000000000001'),1::bigint,
  'reported tokens determine rounded USD cents even for failed output; caller cost is not authority');
select is((select input_manifest_json->>'a5ActualCostMilliUsd' from app.ai_runs
  where id='a5150000-0000-4000-8000-000000000001'),'3',
  'the protected purpose evidence retains actual milli-USD without conflating cents');
select is((select input_manifest_json->>'a5ReservedCostMilliUsd' from app.ai_runs
  where id='a5150000-0000-4000-8000-000000000001'),'40',
  'settlement preserves the original purpose reservation');


-- The following synthetic upstream rows isolate real paid-admission commands.
-- No provider is contacted. Runtime writes run with constraints/triggers enabled.
reset role;
create function pg_temp.a515_id(n integer) returns uuid language sql immutable as $f$
  select ('a5150000-0000-4000-9000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$f$;
insert into auth.users(id) values(pg_temp.a515_id(1)),(pg_temp.a515_id(72));
set local session_replication_role=replica;
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a515_id(2),pg_temp.a515_id(1),'a515@example.test','Synthetic A15 Member'),
 (pg_temp.a515_id(73),pg_temp.a515_id(72),'a515-repair@example.test','Synthetic Repair Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a515_id(3),'Synthetic A15 Company','synthetic-a515','UTC',pg_temp.a515_id(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.a515_id(4),pg_temp.a515_id(3),'Synthetic A15 Role','active','UTC',pg_temp.a515_id(2));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.a515_id(8),pg_temp.a515_id(70),1,'human_edit',1,repeat('c',64),'{}',pg_temp.a515_id(2));
insert into app.role_brains(id,role_id,current_version_id,latest_approved_version_id)
values(pg_temp.a515_id(70),pg_temp.a515_id(4),pg_temp.a515_id(8),pg_temp.a515_id(8));
insert into app.strategies(id,role_id,company_id)
values(pg_temp.a515_id(71),pg_temp.a515_id(4),pg_temp.a515_id(3));
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,
 filters_json,filters_display_text,criteria_display_text,generation_prompt,schema_version)
values(pg_temp.a515_id(7),pg_temp.a515_id(71),1,'prompt_generated',pg_temp.a515_id(8),'{}',
 'Synthetic legacy filters','Synthetic criteria','Synthetic admission fixture',1);
insert into app.sourcing_runs(id,role_id,run_number,source,source_import_id,strategy_version_id,
 role_brain_version_id,requested_batch_size,status,requested_by_member_id)
values(pg_temp.a515_id(5),pg_temp.a515_id(4),1,'linkedin_url_import',pg_temp.a515_id(6),
 pg_temp.a515_id(7),pg_temp.a515_id(8),3,'running',pg_temp.a515_id(2));
insert into app.imports(id,type,company_id,role_id,sourcing_run_id,status,row_count,created_by_member_id,
 input_checksum,selection_checksum,idempotency_key,correlation_id)
values(pg_temp.a515_id(6),'linkedin_urls',pg_temp.a515_id(3),pg_temp.a515_id(4),pg_temp.a515_id(5),
 'processing',3,pg_temp.a515_id(2),repeat('a',64),repeat('b',64),pg_temp.a515_id(9),pg_temp.a515_id(10));
insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id,status)
values(pg_temp.a515_id(12),'candidate_import',pg_temp.a515_id(6),'provena/candidate-import.execute.requested.v1',
 pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',pg_temp.a515_id(12),'recordId',pg_temp.a515_id(6),
 'companyId',pg_temp.a515_id(3),'roleId',pg_temp.a515_id(4),'candidacyId',null,'correlationId',pg_temp.a515_id(10),'causationId',null),
 1,'a515-original-import',pg_temp.a515_id(10),'pending');
insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
 idempotency_key,input_json,correlation_id,trigger_kind,workflow_outbox_event_id)
values(pg_temp.a515_id(11),'execute-candidate-import-v1','bulk','candidate_import',pg_temp.a515_id(6),
 'processing',1,'a515-import-fence',pg_catalog.jsonb_build_object('importId',pg_temp.a515_id(6)),
 pg_temp.a515_id(10),'candidate_import_initial',pg_temp.a515_id(12));
insert into app.candidate_import_jobs(job_run_id,import_id,sourcing_run_id,role_id,company_id,
 initial_outbox_event_id,registered_at)
values(pg_temp.a515_id(11),pg_temp.a515_id(6),pg_temp.a515_id(5),pg_temp.a515_id(4),pg_temp.a515_id(3),
 pg_temp.a515_id(12),pg_catalog.transaction_timestamp());
insert into app.import_rows(id,import_id,row_number,raw_json,normalized_json,status)
select pg_temp.a515_id(20+n),pg_temp.a515_id(6),n,'{}',
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'pending' from pg_catalog.generate_series(1,3)n;
insert into app.candidate_import_row_revisions(id,import_row_id,revision,normalized_json,resolution,created_by_member_id)
select pg_temp.a515_id(30+n),pg_temp.a515_id(20+n),1,
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'pending',pg_temp.a515_id(2) from pg_catalog.generate_series(1,3)n;
reset role;
reset session_replication_role;
set local role provena_migrator;
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,capabilities_json,config_json)
values(pg_temp.a515_id(40),'crust','global','global','Synthetic A15 proof','connected',pg_catalog.transaction_timestamp(),'{}',
 pg_catalog.jsonb_build_object('sourcingSearchAdmissionV1',pg_catalog.jsonb_build_object(
 'schemaVersion',1,'apiVersion','2025-11-01','mappingContractId','crust-person-search-2025-11-01.strategy-filters-v1',
 'observedAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()),'expiresAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()+interval '10 minutes'),
 'endpointGranted',true,'creditsRemaining',100,'effectiveRateLimitRpm',30,'tokenLimitRpm',null,
 'selectedResponseFields','["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb)));
select private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(21),pg_temp.a515_id(31),1,pg_temp.a515_id(10)) as a515_call \gset
select is(:'a515_call'::jsonb->>'outcome','calling','fresh explicit Search proof admits one bounded name lookup');
select ok((select state='calling' and possible_dispatch_at is not null and request_cardinality=2
 and max_credits_milli=60 from app.sourcing_provider_attempts where id=(:'a515_call'::jsonb->>'attemptId')::uuid),
 'the durable calling fence and two-profile ceiling precede any HTTP operation');
select ok((select next_allowed_at>pg_catalog.transaction_timestamp() from app.sourcing_endpoint_call_gates where endpoint='search'),
 'the normalized proof rate applies non-null endpoint spacing');
select is(private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(21),pg_temp.a515_id(31),1,pg_temp.a515_id(10))->>'outcome',
 'wait','a replay cannot receive calling permission while its original attempt is live');
select is(private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(22),pg_temp.a515_id(32),1,pg_temp.a515_id(10))->>'outcome',
 'wait','another row shares the occupied physical Search permit');
select private.settle_candidate_import_row(pg_temp.a515_id(6),pg_temp.a515_id(21),pg_temp.a515_id(31),1,
 'provider_unavailable','provider_rate_limited',null,null,(:'a515_call'::jsonb-'outcome'-'schemaVersion')||
 '{"endpoint":"search","maximumCreditsMilli":60,"requestCardinality":2,"providerDispatched":true,"creditsUsedMilli":75,"usageOutcome":"known","providerOutcome":"failed","providerErrorCode":"provider_rate_limited","retryAfterMs":30000,"rateRemaining":0,"totalCount":null,"cursorState":null,"evidence":null,"evidenceChecksum":null,"providerRequestId":null}',
 pg_temp.a515_id(10)) as a515_settled \gset
select is(:'a515_settled'::jsonb->>'outcome','settled','exact committed fence settles a billed provider refusal');
select ok((select cooldown_until>pg_catalog.clock_timestamp()+interval '25 seconds' and permit_id is null
 from app.sourcing_endpoint_call_gates where endpoint='search'), 'settlement releases only its permit and retains provider endpoint cooldown');
select ok((select cooldown_until>pg_catalog.clock_timestamp()+interval '25 seconds' from app.crust_token_rate_gate where singleton),
 'the same provider cooldown constrains the shared token gate');
select ok((select config_json ? 'sourcingSearchBillingV1' from app.provider_connections where id=pg_temp.a515_id(40)),
 'an import billed above its 60-milli ceiling stops later Search and import admission');
select is(private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(22),pg_temp.a515_id(32),1,pg_temp.a515_id(10))->>'outcome',
 'capability_unavailable','billing stop is authoritative before another row can dispatch');
select ok((select retry_after_ms=30000 and rate_remaining=0 and provider_outcome='failed'
 and credits_used_milli=75 from app.candidate_import_lookup_receipts where import_row_id=pg_temp.a515_id(21)),
 'private immutable receipt retains measured billing and cooldown evidence');
select is((select pg_catalog.count(*) from app.sourcing_provider_attempts where work_kind='import_row'),1::bigint,
 'replay, occupied gate and billing stop create no replacement attempts');


-- Resume a separate synthetic row after the operator has reconciled this test's
-- known overcharge. This is fixture setup, never an automatic production clear.
update app.provider_connections set config_json=config_json-'sourcingSearchBillingV1' where id=pg_temp.a515_id(40);
update app.sourcing_endpoint_call_gates set cooldown_until=pg_catalog.transaction_timestamp(),next_allowed_at=pg_catalog.transaction_timestamp()
 where endpoint='search';
update app.crust_token_rate_gate set cooldown_until=pg_catalog.transaction_timestamp(),next_allowed_at=pg_catalog.transaction_timestamp() where singleton;
select private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(22),pg_temp.a515_id(32),1,pg_temp.a515_id(10)) as a515_second_call \gset
select is(:'a515_second_call'::jsonb->>'outcome','calling','another row obtains its own first paid permission after the reconciled gate opens');
select pg_catalog.jsonb_build_object('profiles',pg_catalog.jsonb_build_array('{"schemaVersion":1,"apiVersion":"2025-11-01","evidenceScope":"search","providerPersonId":{"availability":"present","sourceFieldId":"basic_profile.provider_person_id","truncation":null,"value":42},"professionalNetworkProfileUrl":{"availability":"absent","sourceFieldId":"social_handles.professional_network_profile_url","truncation":null,"value":null},"fullName":{"availability":"present","sourceFieldId":"basic_profile.full_name","truncation":null,"value":"Synthetic Person"},"firstName":{"availability":"not_requested","sourceFieldId":"basic_profile.first_name","truncation":null,"value":null},"lastName":{"availability":"not_requested","sourceFieldId":"basic_profile.last_name","truncation":null,"value":null},"headline":{"availability":"present","sourceFieldId":"basic_profile.headline","truncation":null,"value":"Engineer"},"profileSummary":{"availability":"present","sourceFieldId":"basic_profile.profile_summary","truncation":null,"value":"Synthetic professional evidence."},"photoUrl":{"availability":"not_requested","sourceFieldId":"professional_network.photo_url","truncation":null,"value":null},"location":{"raw":{"availability":"absent","sourceFieldId":"basic_profile.location_raw","truncation":null,"value":null},"city":{"availability":"not_requested","sourceFieldId":"basic_profile.location_city","truncation":null,"value":null},"region":{"availability":"not_requested","sourceFieldId":"basic_profile.location_region","truncation":null,"value":null},"country":{"availability":"not_requested","sourceFieldId":"basic_profile.location_country","truncation":null,"value":null}},"currentEmployment":[{"ordinal":0,"scope":"current","positionId":{"availability":"not_requested","sourceFieldId":"employment.current.0.position_id","truncation":null,"value":null},"companyProviderId":{"availability":"not_requested","sourceFieldId":"employment.current.0.company_provider_id","truncation":null,"value":null},"companyName":{"availability":"present","sourceFieldId":"employment.current.0.company_name","truncation":null,"value":"Synthetic Engines"},"companyProfessionalNetworkId":{"availability":"not_requested","sourceFieldId":"employment.current.0.company_professional_network_id","truncation":null,"value":null},"companyWebsite":{"availability":"not_requested","sourceFieldId":"employment.current.0.company_website","truncation":null,"value":null},"companyLogoUrl":{"availability":"not_requested","sourceFieldId":"employment.current.0.company_logo_url","truncation":null,"value":null},"title":{"availability":"present","sourceFieldId":"employment.current.0.title","truncation":null,"value":"Engineer"},"description":{"availability":"not_requested","sourceFieldId":"employment.current.0.description","truncation":null,"value":null},"startDate":{"availability":"not_requested","sourceFieldId":"employment.current.0.start_date","truncation":null,"value":null},"endDate":{"availability":"not_requested","sourceFieldId":"employment.current.0.end_date","truncation":null,"value":null},"isPrimary":{"availability":"present","sourceFieldId":"employment.current.0.is_primary","truncation":null,"value":true},"industries":{"availability":"not_requested","sourceFieldId":"employment.current.0.industries","truncation":null,"value":null},"companyType":{"availability":"not_requested","sourceFieldId":"employment.current.0.company_type","truncation":null,"value":null},"companyHeadcount":{"availability":"not_requested","sourceFieldId":"employment.current.0.company_headcount","truncation":null,"value":null}}],"pastEmployment":[],"education":[],"collectionEvidence":{"currentEmployment":{"originalCount":1,"retainedCount":1,"truncated":false},"pastEmployment":{"originalCount":0,"retainedCount":0,"truncated":false},"education":{"originalCount":0,"retainedCount":0,"truncated":false}},"skills":{"availability":"not_requested","sourceFieldId":"basic_profile.skills","truncation":null,"value":null},"honors":{"availability":"not_requested","sourceFieldId":"basic_profile.honors","truncation":null,"value":null},"certifications":{"availability":"not_requested","sourceFieldId":"basic_profile.certifications","truncation":null,"value":null}}'::jsonb),
 'cursorState','more_available','totalCount',2) as a515_ambiguous_evidence \gset
select private.settle_candidate_import_row(pg_temp.a515_id(6),pg_temp.a515_id(22),pg_temp.a515_id(32),1,
 'ambiguous','ambiguous',null,null,(:'a515_second_call'::jsonb-'outcome'-'schemaVersion')||
 '{"endpoint":"search","maximumCreditsMilli":60,"requestCardinality":2,"providerDispatched":true,"creditsUsedMilli":30,"usageOutcome":"known","providerOutcome":"accepted","providerErrorCode":null,"retryAfterMs":null,"rateRemaining":10,"totalCount":2,"cursorState":"more_available","providerRequestId":null}'::jsonb||
 pg_catalog.jsonb_build_object('evidence',:'a515_ambiguous_evidence'::jsonb,
 'evidenceChecksum',private.strategy_sha256(private.strategy_canonical_json(:'a515_ambiguous_evidence'::jsonb))),pg_temp.a515_id(10)) as a515_ambiguous_settlement \gset
select is(:'a515_ambiguous_settlement'::jsonb->>'outcome','settled','a short response with a larger total remains stored ambiguity');
select id as a515_source_receipt from app.candidate_import_lookup_receipts where import_row_id=pg_temp.a515_id(22) \gset
select is(private.repair_candidate_import_row_v2(pg_temp.a515_id(2),pg_temp.a515_id(1),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(22),2,
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'Select the intended stored match',pg_temp.a515_id(60),pg_temp.a515_id(61),
 pg_catalog.jsonb_build_object('receiptId',:'a515_source_receipt','providerPersonId','42'))->>'outcome',
 'conflict','selection cannot supersede another pending row or its potentially dispatched call');
select private.settle_candidate_import_row(pg_temp.a515_id(6),pg_temp.a515_id(23),pg_temp.a515_id(33),1,
 'provider_unavailable','configuration_unavailable',null,null,
 '{"requestHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","endpoint":"search","maximumCreditsMilli":60,"requestCardinality":2,"providerDispatched":false,"creditsUsedMilli":null,"usageOutcome":"not_dispatched","totalCount":null,"cursorState":null,"evidence":null,"evidenceChecksum":null,"providerRequestId":null}',pg_temp.a515_id(10)) as a515_third_settlement \gset
select is(:'a515_third_settlement'::jsonb->>'outcome','settled','remaining non-dispatched row can settle independently');
select is(private.repair_candidate_import_row_v2(pg_temp.a515_id(2),pg_temp.a515_id(1),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(22),2,
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'Reject an invented selection',pg_temp.a515_id(62),pg_temp.a515_id(63),
 pg_catalog.jsonb_build_object('receiptId',:'a515_source_receipt','providerPersonId','invented-person'))->>'outcome',
 'conflict','a provider identity absent from the exact stored receipt is refused');
-- A stored provider match cannot attach another person's URL to an existing identity.
savepoint different_linkedin_identity;
insert into app.people(id,full_name) values(pg_temp.a515_id(74),'Synthetic Person A'),(pg_temp.a515_id(75),'Synthetic Person B');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at)
select pg_temp.a515_id(n),'linkedin_url',url,url,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()
from (values(74,'https://www.linkedin.com/in/a515-person-a'),(75,'https://www.linkedin.com/in/a515-person-b')) fixture(n,url);
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.candidate_import_row_revisions set normalized_json=pg_catalog.jsonb_set(normalized_json,'{linkedInUrl}','"https://www.linkedin.com/in/a515-person-a"')
where import_row_id=pg_temp.a515_id(22);
update app.candidate_import_lookup_receipts set evidence_json=pg_catalog.jsonb_set(evidence_json,'{profiles,0,professionalNetworkProfileUrl}',
 '{"availability":"present","sourceFieldId":"social_handles.professional_network_profile_url","truncation":null,"value":"https://www.linkedin.com/in/a515-person-b"}')
where id=:'a515_source_receipt';
update app.candidate_import_lookup_receipts set evidence_checksum=private.strategy_sha256(private.strategy_canonical_json(evidence_json)) where id=:'a515_source_receipt';
reset role;
reset session_replication_role;
set local role provena_migrator;
select is(private.repair_candidate_import_row_v2(pg_temp.a515_id(2),pg_temp.a515_id(1),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(22),2,
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'Do not combine separate identities',pg_temp.a515_id(76),pg_temp.a515_id(77),
 pg_catalog.jsonb_build_object('receiptId',:'a515_source_receipt','providerPersonId','42'))->>'outcome',
 'conflict','selection refuses mismatched original and provider LinkedIn identities even if posted facts omit the URL');
select is((select pg_catalog.count(*) from app.person_identifiers where person_id in(pg_temp.a515_id(74),pg_temp.a515_id(75))),2::bigint,
 'a refused selection preserves both existing identity sets');
rollback to savepoint different_linkedin_identity;

update app.members set status='revoked',revoked_at=pg_catalog.transaction_timestamp(),revoked_by_member_id=pg_temp.a515_id(73)
 where id=pg_temp.a515_id(2);
select private.repair_candidate_import_row_v2(pg_temp.a515_id(73),pg_temp.a515_id(72),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(22),2,
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'Select the intended stored match',pg_temp.a515_id(60),pg_temp.a515_id(61),
 pg_catalog.jsonb_build_object('receiptId',:'a515_source_receipt','providerPersonId','42')) as a515_selected \gset
select is(:'a515_selected'::jsonb->>'outcome','queued','Member selection appends a pinned revision and durable worker intent');
select is((select selected_lookup_receipt_id::text from app.candidate_import_row_revisions
 where import_row_id=pg_temp.a515_id(22) order by revision desc limit 1),:'a515_source_receipt','selection pins the immutable receipt identity');
select is(private.repair_candidate_import_row_v2(pg_temp.a515_id(73),pg_temp.a515_id(72),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(22),2,
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'Select the intended stored match',pg_temp.a515_id(60),pg_temp.a515_id(61),
 pg_catalog.jsonb_build_object('receiptId',:'a515_source_receipt','providerPersonId','42'))->>'outcome',
 'queued','the exact selection command returns its original committed result');
select private.register_candidate_import_workflow(pg_temp.a515_id(6),pg_temp.a515_id(3),pg_temp.a515_id(4),
 (select workflow_outbox_event_id from app.job_runs where id=pg_temp.a515_id(11)),'synthetic-a515-selected',pg_temp.a515_id(61)) as a515_registered_selection \gset
select is(:'a515_registered_selection'::jsonb->>'outcome','registered','the selected generation registers using its own persisted event');
select id as a515_selected_revision from app.candidate_import_row_revisions
 where import_row_id=pg_temp.a515_id(22) order by revision desc limit 1 \gset
select private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(22),:'a515_selected_revision',2,pg_temp.a515_id(61)) as a515_selected_admission \gset
select is(:'a515_selected_admission'::jsonb->>'outcome','selected','the active repair author can select stored evidence after the original importer is revoked, without paid permission');
select is((select pg_catalog.count(*) from app.sourcing_provider_attempts where work_id=pg_temp.a515_id(22)),1::bigint,
 'selection creates no additional provider attempt');
select private.settle_candidate_import_row(pg_temp.a515_id(6),pg_temp.a515_id(22),:'a515_selected_revision',2,
 'matched',null,:'a515_selected_admission'::jsonb->'profile',:'a515_selected_admission'::jsonb->>'profileChecksum',
 pg_catalog.jsonb_build_object('sourceReceiptId',:'a515_source_receipt','requestHash',:'a515_selected_admission'::jsonb->>'requestHash',
 'endpoint','search','maximumCreditsMilli',60,'requestCardinality',2,'providerDispatched',false,'creditsUsedMilli',null,
 'usageOutcome','not_dispatched','totalCount',null,'cursorState',null,'evidence',null,'evidenceChecksum',null,'providerRequestId',null),
 pg_temp.a515_id(61)) as a515_selected_settlement \gset
select is(:'a515_selected_settlement'::jsonb->>'outcome','settled','only the exact stored selected profile can become durable Person evidence');
select is((select pg_catalog.count(*) from app.candidate_import_lookup_receipts where import_row_id=pg_temp.a515_id(22)),1::bigint,
 'selection retains the original lookup receipt instead of inventing another billed or unbilled lookup');
select is(private.load_candidate_import_work_page(pg_temp.a515_id(6),2,50,pg_temp.a515_id(61))->>'succeededCount','1',
 'a lost lookup-step acknowledgement reloads durable accepted totals even when the pending page is empty');


-- A non-dispatched receipt is durable history, never spent paid permission.
select is((select pg_catalog.count(*) from app.candidate_import_lookup_receipts where import_row_id=pg_temp.a515_id(23)),1::bigint,
 'the repair fixture already has one non-dispatched observation');

select private.repair_candidate_import_row_v2(pg_temp.a515_id(73),pg_temp.a515_id(72),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(23),
 (select pg_catalog.max(revision) from app.candidate_import_row_revisions where import_row_id=pg_temp.a515_id(23)),
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'Authorize bounded lookup after repair',pg_temp.a515_id(91),pg_temp.a515_id(81),null) as a515_budget_repair_1 \gset
select is(:'a515_budget_repair_1'::jsonb->>'outcome','queued','repair authorizes paid lookup 1 after retaining earlier observation history');
select private.register_candidate_import_workflow(pg_temp.a515_id(6),pg_temp.a515_id(3),pg_temp.a515_id(4),
 (select workflow_outbox_event_id from app.job_runs where id=pg_temp.a515_id(11)),
 'synthetic-a515-budget-1',pg_temp.a515_id(81)) as a515_budget_register_1 \gset
select is(:'a515_budget_register_1'::jsonb->>'outcome','registered','the repaired paid generation registers its exact delivery');
select id as a515_budget_revision_1 from app.candidate_import_row_revisions
 where import_row_id=pg_temp.a515_id(23) order by revision desc limit 1 \gset
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=pg_catalog.transaction_timestamp() where endpoint='search';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=pg_catalog.transaction_timestamp() where singleton;
select private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(23),:'a515_budget_revision_1',3,pg_temp.a515_id(81)) as a515_budget_call_1 \gset
select is(:'a515_budget_call_1'::jsonb->>'outcome','calling','non-dispatched history does not consume paid permission 1');
select is((select attempt_number from app.sourcing_provider_attempts where id=(:'a515_budget_call_1'::jsonb->>'attemptId')::uuid),1,'paid attempt numbering counts paid permission, not receipt ordinals');
select private.settle_candidate_import_row(pg_temp.a515_id(6),pg_temp.a515_id(23),:'a515_budget_revision_1',3,
 'provider_unavailable','provider_rate_limited',null,null,(:'a515_budget_call_1'::jsonb-'outcome'-'schemaVersion')||
 '{"endpoint":"search","maximumCreditsMilli":60,"requestCardinality":2,"providerDispatched":true,"creditsUsedMilli":0,"usageOutcome":"known","providerOutcome":"failed","providerErrorCode":"provider_rate_limited","retryAfterMs":null,"rateRemaining":10,"totalCount":null,"cursorState":null,"evidence":null,"evidenceChecksum":null,"providerRequestId":null}',
 pg_temp.a515_id(81)) as a515_budget_settle_1 \gset
select is(:'a515_budget_settle_1'::jsonb->>'outcome','settled','paid receipt 1 is retained after the initial non-dispatched receipt');

select private.repair_candidate_import_row_v2(pg_temp.a515_id(73),pg_temp.a515_id(72),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(23),
 (select pg_catalog.max(revision) from app.candidate_import_row_revisions where import_row_id=pg_temp.a515_id(23)),
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'Authorize bounded lookup after repair',pg_temp.a515_id(92),pg_temp.a515_id(82),null) as a515_budget_repair_2 \gset
select is(:'a515_budget_repair_2'::jsonb->>'outcome','queued','repair authorizes paid lookup 2 after retaining earlier observation history');
select private.register_candidate_import_workflow(pg_temp.a515_id(6),pg_temp.a515_id(3),pg_temp.a515_id(4),
 (select workflow_outbox_event_id from app.job_runs where id=pg_temp.a515_id(11)),
 'synthetic-a515-budget-2',pg_temp.a515_id(82)) as a515_budget_register_2 \gset
select is(:'a515_budget_register_2'::jsonb->>'outcome','registered','the repaired paid generation registers its exact delivery');
select id as a515_budget_revision_2 from app.candidate_import_row_revisions
 where import_row_id=pg_temp.a515_id(23) order by revision desc limit 1 \gset
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=pg_catalog.transaction_timestamp() where endpoint='search';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=pg_catalog.transaction_timestamp() where singleton;
select private.admit_candidate_import_lookup(pg_temp.a515_id(6),pg_temp.a515_id(23),:'a515_budget_revision_2',4,pg_temp.a515_id(82)) as a515_budget_call_2 \gset
select is(:'a515_budget_call_2'::jsonb->>'outcome','calling','non-dispatched history does not consume paid permission 2');
select is((select attempt_number from app.sourcing_provider_attempts where id=(:'a515_budget_call_2'::jsonb->>'attemptId')::uuid),2,'paid attempt numbering counts paid permission, not receipt ordinals');
select private.settle_candidate_import_row(pg_temp.a515_id(6),pg_temp.a515_id(23),:'a515_budget_revision_2',4,
 'provider_unavailable','provider_rate_limited',null,null,(:'a515_budget_call_2'::jsonb-'outcome'-'schemaVersion')||
 '{"endpoint":"search","maximumCreditsMilli":60,"requestCardinality":2,"providerDispatched":true,"creditsUsedMilli":0,"usageOutcome":"known","providerOutcome":"failed","providerErrorCode":"provider_rate_limited","retryAfterMs":null,"rateRemaining":10,"totalCount":null,"cursorState":null,"evidence":null,"evidenceChecksum":null,"providerRequestId":null}',
 pg_temp.a515_id(82)) as a515_budget_settle_2 \gset
select is(:'a515_budget_settle_2'::jsonb->>'outcome','settled','paid receipt 2 is retained after the initial non-dispatched receipt');

select is((select pg_catalog.count(*) from app.candidate_import_lookup_receipts where import_row_id=pg_temp.a515_id(23)),3::bigint,
 'all three observations survive while only two paid attempts exist');
select is((select pg_catalog.count(*) from app.sourcing_provider_attempts where work_id=pg_temp.a515_id(23)),2::bigint,
 'receipt history cannot grant a third paid attempt');
select is(private.repair_candidate_import_row_v2(pg_temp.a515_id(73),pg_temp.a515_id(72),pg_temp.a515_id(4),
 pg_temp.a515_id(6),pg_temp.a515_id(23),
 (select pg_catalog.max(revision) from app.candidate_import_row_revisions where import_row_id=pg_temp.a515_id(23)),
 '{"company":"Synthetic Engines","fullName":"Synthetic Person","linkedInUrl":null,"location":null,"profileText":null,"title":null}',
 'No third paid lookup',pg_temp.a515_id(93),pg_temp.a515_id(83),null)->>'outcome',
 'retry_exhausted','a third paid lookup is refused despite arbitrary receipt count');

select * from finish();
rollback;
