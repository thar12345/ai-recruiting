-- A5-12 durable thin-run diagnosis and exact Strategy expansion confirmation.
-- Synthetic aggregates and model output only; no provider or network call.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a512_id(n integer)
returns uuid language sql immutable as $function$
  select ('61000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.a512_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260909150000'
    and minimum_runtime_revision='20260908022000'
),'A5-12 advances both runtime projections and preserves the database floor');

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.request_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.reject_strategy_expansion(uuid,uuid,uuid,uuid,text,text,uuid,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid)',
    'EXECUTE'
  ),'Member request, confirm and reject doors are web-only');

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker',
    'private.dead_letter_strategy_expansion(uuid,uuid,text,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker',
    'private.settle_strategy_expansion(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.dead_letter_strategy_expansion(uuid,uuid,text,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.settle_strategy_expansion(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid)',
    'EXECUTE'
  ),'private claim and settlement are worker-only');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name,'app.strategy_expansion_proposals','SELECT,INSERT,UPDATE,DELETE'
  )
),'runtime and platform roles have no direct proposal-table access');

select ok(
  pg_catalog.has_table_privilege(
    'provena_backup','app.strategy_expansion_proposals','SELECT'
  ) and not pg_catalog.has_table_privilege(
    'provena_backup','app.strategy_expansion_proposals','INSERT,UPDATE,DELETE'
  ),'backup can preserve proposal history but cannot mutate it');

reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a512_id(10),pg_temp.a512_id(1),
  'a512@example.test','A5-12 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a512_id(20),'A5-12 Company','a512-company','UTC',pg_temp.a512_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id,activated_at)
values
  (pg_temp.a512_id(30),pg_temp.a512_id(20),'A5-12 Role','active','UTC',pg_temp.a512_id(10),now()),
  (pg_temp.a512_id(31),pg_temp.a512_id(20),'A5-12 threshold Role','active','UTC',pg_temp.a512_id(10),now());

insert into app.role_brain_versions(
  id,role_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values(
  pg_temp.a512_id(41),pg_temp.a512_id(40),1,'human_edit',1,repeat('b',64),
  '{}'::jsonb,pg_temp.a512_id(10)
);
insert into app.company_brain_versions(
  id,company_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values(
  pg_temp.a512_id(43),pg_temp.a512_id(42),1,'human_edit',2,repeat('c',64),
  '{
    "what_they_do":{"coverage":"supported","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Synthetic product fact."},
    "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."}
  }'::jsonb,pg_temp.a512_id(10)
);
insert into app.role_brain_items(
  id,role_brain_version_id,stable_key,section,display_text,
  structured_value_json,ordinal,origin_kind,created_by_member_id,
  evidence_exemption_reason
) values(
  pg_temp.a512_id(44),pg_temp.a512_id(41),'must_have:platform','must_have',
  'Platform leadership is required.',null,0,'human_authored',
  pg_temp.a512_id(10),'Synthetic expansion grounding fact.'
);
insert into app.company_brain_items(
  id,company_brain_version_id,section,display_text,structured_value_json,
  ordinal,stable_key,origin_kind,created_by_member_id
) values(
  pg_temp.a512_id(45),pg_temp.a512_id(43),'what_they_do',
  'Builds developer infrastructure.',null,0,'what_they_do:developer_infrastructure',
  'human_authored',pg_temp.a512_id(10)
);
insert into app.role_brains(id,role_id,current_version_id,latest_approved_version_id)
values(pg_temp.a512_id(40),pg_temp.a512_id(30),pg_temp.a512_id(41),pg_temp.a512_id(41));
insert into app.company_brains(id,company_id,current_version_id)
values(pg_temp.a512_id(42),pg_temp.a512_id(20),pg_temp.a512_id(43));

insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,
  company_brain_version_id,filters_json,filters_display_text,
  criteria_display_text,change_reason,created_by_member_id,schema_version,
  filters_schema_version,criteria_schema_version,mapping_contract_id,
  role_id,company_id,role_brain_id,company_brain_id,content_checksum,
  grounding_checksum,creation_channel,initiated_by_member_id
) values(
  pg_temp.a512_id(51),pg_temp.a512_id(50),1,'human_edit',
  pg_temp.a512_id(41),pg_temp.a512_id(43),
  '{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"VP Engineering"}]},"hardConstraints":[]}'::jsonb,
  'Headline includes VP Engineering','Platform leadership',
  'A5-12 reviewed base',pg_temp.a512_id(10),2,3,1,
  'crust-person-search-2025-11-01.strategy-filters-v3',
  pg_temp.a512_id(30),pg_temp.a512_id(20),pg_temp.a512_id(40),pg_temp.a512_id(42),
  private.strategy_content_checksum(
    '{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"VP Engineering"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb
  ),repeat('d',64),'direct_edit',pg_temp.a512_id(10)
);
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal,hard_constraint_filter_ids
) values(
  pg_temp.a512_id(52),pg_temp.a512_id(51),'platform','Platform leadership',
  'Has led developer platform work.','positive','high',3,0,array[]::text[]
);
insert into app.strategy_content_sources(
  strategy_version_id,block_kind,item_key,source_ordinal,source_kind,content_checksum
) values
  (pg_temp.a512_id(51),'filter','title',0,'human_reason',repeat('e',64)),
  (pg_temp.a512_id(51),'criterion','platform',0,'human_reason',repeat('f',64));
insert into app.strategies(
  id,role_id,current_version_id,latest_approved_version_id,lock_version,company_id
) values(
  pg_temp.a512_id(50),pg_temp.a512_id(30),pg_temp.a512_id(51),
  pg_temp.a512_id(51),0,pg_temp.a512_id(20)
);

insert into app.strategies(id,role_id,company_id)
values(pg_temp.a512_id(53),pg_temp.a512_id(31),pg_temp.a512_id(20));
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,
  filters_json,filters_display_text,criteria_display_text,
  generation_prompt,schema_version
) values(
  pg_temp.a512_id(54),pg_temp.a512_id(53),1,'prompt_generated',
  pg_temp.a512_id(41),'{}'::jsonb,'Legacy filters','Legacy criteria',
  'Legacy A5-12 validation fixture',1
);
select lives_ok(
  pg_catalog.format(
    'select private.validate_strategy_v2_version(%L::uuid)',
    pg_temp.a512_id(54)::text
  ),
  'the expansion validator preserves schema-v1 Strategy validation'
);

insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,qualified_count,requested_by_member_id,started_at,completed_at,
  completion_revision
) values
  (pg_temp.a512_id(60),pg_temp.a512_id(30),1,'crust_search',pg_temp.a512_id(51),
    pg_temp.a512_id(41),pg_temp.a512_id(43),100,'completed',30,19,19,
    pg_temp.a512_id(10),now()-interval '2 minutes',now()-interval '1 minute',1),
  (pg_temp.a512_id(61),pg_temp.a512_id(31),1,'crust_search',pg_temp.a512_id(51),
    pg_temp.a512_id(41),pg_temp.a512_id(43),100,'completed',30,20,20,
    pg_temp.a512_id(10),now()-interval '2 minutes',now()-interval '1 minute',1);

reset role;
reset session_replication_role;

set local role provena_migrator;
update app.ai_prompt_versions set activated_at=now()
where id='a5120000-0000-4000-8000-000000000003';

insert into app.sourcing_run_completion_revisions(
  id,sourcing_run_id,role_id,completion_revision,run_generation,terminal_status,
  returned_count,result_count,quarantined_count,net_new_count,eligible_count,
  newly_surfaced_count,excluded_duplicate_count,excluded_identity_conflict_count,
  excluded_recent_contact_count,excluded_suppressed_count,
  historically_qualified_count,scoring_pending_count,scoring_processing_count,
  scoring_succeeded_count,scoring_failed_count,scoring_dead_lettered_count,
  scoring_cancelled_count,tier_1_count,tier_2_count,tier_3_count,
  limited_evidence_count,manual_review_count,median_evidence_coverage,
  counts_checksum,expansion_trigger_status,expansion_unavailable_reason,completed_at
) values
  (pg_temp.a512_id(70),pg_temp.a512_id(60),pg_temp.a512_id(30),1,1,'completed',
    30,19,0,19,19,19,2,1,3,5,19,0,0,19,0,0,0,9,10,0,0,0,0.49,
    repeat('1',64),'unavailable','worker_not_implemented',now()-interval '30 seconds'),
  (pg_temp.a512_id(71),pg_temp.a512_id(61),pg_temp.a512_id(31),1,1,'completed',
    30,20,0,20,20,20,2,1,3,4,20,0,0,20,0,0,0,10,10,0,0,0,0.80,
    repeat('2',64),'unavailable','worker_not_implemented',now()-interval '20 seconds');

-- A5-15 exact vocabulary checks use current Member/Strategy/account fences.
savepoint a515_indexed_preflight;
select is((select pg_catalog.count(*) from private.strategy_indexed_literals(pg_temp.a512_id(51))),0::bigint,
 'free-text phrase matching does not require whole indexed-value suggestions');
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.strategy_versions set filters_json='{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"type","kind":"set","field":"current_company_type","polarity":"include","values":["public"]}]},"hardConstraints":[]}'
 where id=pg_temp.a512_id(51);
reset role;
reset session_replication_role;
set local role provena_migrator;
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,capabilities_json,config_json)
values(pg_temp.a512_id(211),'crust','global','global','Synthetic indexed proof','connected',pg_catalog.transaction_timestamp(),'{}',
 pg_catalog.jsonb_build_object('sourcingSearchAdmissionV1',pg_catalog.jsonb_build_object(
 'schemaVersion',1,'apiVersion','2025-11-01','mappingContractId','crust-person-search-2025-11-01.strategy-filters-v1',
 'observedAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()-interval '1 second'),'expiresAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()+interval '10 minutes'),
 'endpointGranted',true,'creditsRemaining',100,'effectiveRateLimitRpm',30,'tokenLimitRpm',null,
 'selectedResponseFields','["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb)));
select ok(not private.strategy_indexed_checks_are_exact(pg_temp.a512_id(51)), 'an approved categorical literal cannot bypass exact observation');
select ok(not exists(select 1 from pg_catalog.unnest(array['public','anon','authenticated','service_role','provena_web','provena_worker']) caller(name)
 where pg_catalog.has_table_privilege(caller.name,'app.strategy_indexed_value_checks','SELECT,INSERT,UPDATE,DELETE')
 or pg_catalog.has_table_privilege(caller.name,'app.strategy_indexed_value_attempts','SELECT,INSERT,UPDATE,DELETE')),
 'both private vocabulary cache and durable attempts deny direct runtime access');
select ok(pg_catalog.has_function_privilege('provena_worker','private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)','EXECUTE')
 and not pg_catalog.has_function_privilege('provena_web','private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)','EXECUTE'), 'only the authenticated internal worker route can enter the protected preflight command');
select is(private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(999),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(212),pg_temp.a512_id(213))->>'outcome',
 'forbidden','a forged Member pair obtains no provider permission');
select private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(212),pg_temp.a512_id(213)) as a515_indexed_call \gset
select is(:'a515_indexed_call'::jsonb->>'outcome','admitted','the exact approved literal receives one durable free-call claim');
select is(:'a515_indexed_call'::jsonb->>'requestedValue','public','the literal is reloaded from the immutable Strategy');
select is((:'a515_indexed_call'::jsonb->>'remainingCount')::integer,1,'an admission counts the values still without a fresh check, itself included');
select is(private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(214),pg_temp.a512_id(213))->>'outcome',
 'waiting','a live identical cache claim cannot be concurrently dispatched twice');
select ok((select waiting->>'remainingCount'='1' and (waiting->>'retryAfterMs')::bigint between 1 and 15000
 and waiting-'outcome'-'remainingCount'-'retryAfterMs'='{}'::jsonb
 from (select private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(217),pg_temp.a512_id(213)) waiting) admission),
 'a waiting admission names the remaining values and when the live claim frees');
select is((select last_endpoint from app.crust_token_rate_gate where singleton),'autocomplete','free autocomplete shares the global token gate');
select is(private.settle_strategy_indexed_preflight((:'a515_indexed_call'::jsonb->>'checkId')::uuid,pg_temp.a512_id(999),
 '{"outcome":"answered","suggestions":["public"],"creditsUsedMilli":null,"retryAfterMs":null}'), 'stale','an unrelated claim cannot manufacture exact evidence');
select is(private.settle_strategy_indexed_preflight((:'a515_indexed_call'::jsonb->>'checkId')::uuid,pg_temp.a512_id(212),
 '{"outcome":"answered","suggestions":["Public Company"],"creditsUsedMilli":null,"retryAfterMs":null}'), 'recorded','different provider labels remain reviewable suggestions');
select is(private.load_strategy_indexed_checks(pg_temp.a512_id(51))#>>'{0,status}','mismatch','a non-identical label never rewrites or attests the saved literal');
select ok(not private.strategy_indexed_checks_are_exact(pg_temp.a512_id(51)), 'a suggestion is not exact readiness');
-- Expire only synthetic cache observations and test pacing without wall-clock waits.
update app.strategy_indexed_value_checks set observed_at=pg_catalog.clock_timestamp()-interval '2 days',expires_at=pg_catalog.clock_timestamp()-interval '1 day';
update app.sourcing_endpoint_call_gates set cooldown_until=pg_catalog.clock_timestamp()+interval '60 seconds' where endpoint='autocomplete';
select ok((select waiting->>'outcome'='waiting' and waiting->>'remainingCount'='1'
 and (waiting->>'retryAfterMs')::bigint between 50000 and 60000
 from (select private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(218),pg_temp.a512_id(213)) waiting) admission),
 'a provider cooldown reports how long the autocomplete permit stays held');
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=pg_catalog.transaction_timestamp() where endpoint='autocomplete';
select private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(215),pg_temp.a512_id(213)) as a515_indexed_empty \gset
select is(:'a515_indexed_empty'::jsonb->>'outcome','admitted','an expired observation can be refreshed');
select is(private.settle_strategy_indexed_preflight((:'a515_indexed_empty'::jsonb->>'checkId')::uuid,pg_temp.a512_id(215),
 '{"outcome":"answered","suggestions":[],"creditsUsedMilli":null,"retryAfterMs":null}'), 'recorded','empty autocomplete is a bounded observation, not proof that no value exists');
select is(private.load_strategy_indexed_checks(pg_temp.a512_id(51))#>>'{0,status}','unverified','an empty response does not invent exactness or a denied vocabulary');
update app.strategy_indexed_value_checks set observed_at=pg_catalog.clock_timestamp()-interval '2 days',expires_at=pg_catalog.clock_timestamp()-interval '1 day';
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='autocomplete';
select private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(216),pg_temp.a512_id(213)) as a515_indexed_exact \gset
select is(private.settle_strategy_indexed_preflight((:'a515_indexed_exact'::jsonb->>'checkId')::uuid,pg_temp.a512_id(216),
 '{"outcome":"answered","suggestions":["public"],"creditsUsedMilli":null,"retryAfterMs":null}'), 'recorded','the exact case-sensitive label is recorded');
select ok(private.strategy_indexed_checks_are_exact(pg_temp.a512_id(51)), 'the complete exact literal set opens indexed readiness');
select ok((select credits_used_milli is null and expires_at-observed_at=interval '24 hours' from app.strategy_indexed_value_checks where strategy_version_id=pg_temp.a512_id(51)),
 'unknown usage remains null and a supported large Strategy has a sufficient vocabulary cache window');
update app.provider_connections set config_json=pg_catalog.jsonb_set(config_json,'{sourcingSearchAdmissionV1,observedAt}',pg_catalog.to_jsonb(private.enrichment_timestamp(pg_catalog.transaction_timestamp()-interval '500 milliseconds')))
 where id=pg_temp.a512_id(211);
select ok(private.strategy_indexed_checks_are_exact(pg_temp.a512_id(51)), 'routine fresh account discovery does not restart the same vocabulary checks');
-- A delayed free call can report billing after a successor cache claim exists.
update app.strategy_indexed_value_checks set observed_at=pg_catalog.clock_timestamp()-interval '2 days',expires_at=pg_catalog.clock_timestamp()-interval '1 day';
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='autocomplete';
select private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(217),pg_temp.a512_id(213)) as a515_indexed_late \gset
update app.strategy_indexed_value_checks set claim_expires_at=pg_catalog.clock_timestamp()-interval '1 second';
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='autocomplete';
select private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(218),pg_temp.a512_id(213)) as a515_indexed_successor \gset
select is(:'a515_indexed_successor'::jsonb->>'outcome','admitted','expired cache permission can recover without deleting the old request evidence');
select is(private.settle_strategy_indexed_preflight((:'a515_indexed_late'::jsonb->>'checkId')::uuid,pg_temp.a512_id(217),
 '{"outcome":"answered","suggestions":["public"],"creditsUsedMilli":1,"retryAfterMs":10000}'), 'stale','late billing cannot supply exact values for the newer claim');
select ok((select config_json?'sourcingSearchBillingV1' and last_error_code='provider_discovery_billed' from app.provider_connections where id=pg_temp.a512_id(211)),
 'late billing still latches the shared paid-admission stop');
select ok((select cooldown_until>pg_catalog.clock_timestamp() from app.crust_token_rate_gate where singleton), 'late free-endpoint cooldown stops all Crust admission');
select ok((select observation_json->>'creditsUsedMilli'='1' and settled_at is not null from app.strategy_indexed_value_attempts where id=pg_temp.a512_id(217)),
 'the old request retains its bounded billed receipt');
select is(private.load_strategy_indexed_checks(pg_temp.a512_id(51)),'[]'::jsonb,'a shared billing stop withdraws every exact indexed proof');
select is(private.admit_strategy_indexed_preflight(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(51),pg_temp.a512_id(219),pg_temp.a512_id(213))->>'outcome',
 'unavailable','no later free or paid work bypasses the billing stop');
rollback to savepoint a515_indexed_preflight;

select is((select expansion_trigger_status from app.sourcing_run_completion_revisions
  where id=pg_temp.a512_id(70)),'evidence_limited',
  'nineteen qualified with sparse evidence persists an evidence-limited trigger');
select is((select expansion_unavailable_reason from app.sourcing_run_completion_revisions
  where id=pg_temp.a512_id(70)),'coverage_below_minimum',
  'the trigger names sparse evidence rather than inventing a filter relaxation');
select is((select expansion_trigger_status from app.sourcing_run_completion_revisions
  where id=pg_temp.a512_id(71)),'not_eligible',
  'exactly twenty qualified candidates does not trigger expansion');
reset role;

set local role provena_web;
select private.request_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
  pg_temp.a512_id(60),pg_temp.a512_id(70),repeat('1',64),
  pg_temp.a512_id(51),0,pg_temp.a512_id(80),pg_temp.a512_id(81)
) as evidence_result \gset
select is((:'evidence_result'::jsonb)->>'outcome','evidence_limited',
  'sparse evidence records manual review without generating a proposal');
select private.request_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(31),
  pg_temp.a512_id(61),pg_temp.a512_id(71),repeat('2',64),
  pg_temp.a512_id(51),0,pg_temp.a512_id(82),pg_temp.a512_id(83)
) as threshold_result \gset
select is((:'threshold_result'::jsonb)->>'outcome','not_eligible',
  'the protected request also refuses the exact twenty-candidate boundary');
reset role;

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.ai_runs
  where capability='strategy_expansion'),0,
  'evidence-limited and threshold outcomes spend no AI call');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type='provena/strategy-expansion.generate.requested.v1'),0,
  'evidence-limited and threshold outcomes dispatch no worker event');

-- A newer, well-evidenced immutable completion permits exactly one proposal.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_runs set completion_revision=2 where id=pg_temp.a512_id(60);
reset role;
reset session_replication_role;
set local role provena_migrator;
insert into app.sourcing_run_completion_revisions(
  id,sourcing_run_id,role_id,completion_revision,run_generation,terminal_status,
  returned_count,result_count,quarantined_count,net_new_count,eligible_count,
  newly_surfaced_count,excluded_duplicate_count,excluded_identity_conflict_count,
  excluded_recent_contact_count,excluded_suppressed_count,
  historically_qualified_count,scoring_pending_count,scoring_processing_count,
  scoring_succeeded_count,scoring_failed_count,scoring_dead_lettered_count,
  scoring_cancelled_count,tier_1_count,tier_2_count,tier_3_count,
  limited_evidence_count,manual_review_count,median_evidence_coverage,
  counts_checksum,expansion_trigger_status,expansion_unavailable_reason,completed_at
) values(
  pg_temp.a512_id(72),pg_temp.a512_id(60),pg_temp.a512_id(30),2,1,'completed',
  30,19,0,19,19,19,2,1,3,5,19,0,0,19,0,0,0,9,10,0,0,0,0.80,
  repeat('3',64),'unavailable','worker_not_implemented',now()-interval '10 seconds'
);
select is((select expansion_trigger_status from app.sourcing_run_completion_revisions
  where id=pg_temp.a512_id(72)),'eligible',
  'nineteen qualified with sufficient evidence persists the Expand trigger');
reset role;

set local role provena_web;
select is(((private.load_strategy_expansion_workspace(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30)
)->'workspace'->>'eligible')::boolean),true,
  'the workspace offers expansion only while the exact Strategy and Brain basis is current');
reset role;

savepoint role_brain_stale;
set local role provena_migrator;
update app.role_brains set current_version_id=null where id=pg_temp.a512_id(40);
reset role;
set local role provena_web;
select is((private.request_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
  pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),
  pg_temp.a512_id(51),0,pg_temp.a512_id(180),pg_temp.a512_id(181)
))->>'outcome','stale',
  'a Role Brain pointer change refuses expansion before creating intent');
select is(((private.load_strategy_expansion_workspace(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30)
)->'workspace'->>'eligible')::boolean),false,
  'a Role Brain pointer change also removes the workspace action');
reset role;
rollback to savepoint role_brain_stale;

savepoint company_brain_stale;
set local role provena_migrator;
update app.company_brains set current_version_id=null where id=pg_temp.a512_id(42);
reset role;
set local role provena_web;
select is((private.request_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
  pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),
  pg_temp.a512_id(51),0,pg_temp.a512_id(182),pg_temp.a512_id(183)
))->>'outcome','stale',
  'a Company Brain pointer change refuses expansion before creating intent');
select is(((private.load_strategy_expansion_workspace(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30)
)->'workspace'->>'eligible')::boolean),false,
  'a Company Brain pointer change also removes the workspace action');
reset role;
rollback to savepoint company_brain_stale;

-- A later imported completion is independent of the Crust expansion basis.
-- Focused fixture history only; all protected operations below run normally.
savepoint later_import_completion;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_runs set source='candidate_csv',source_import_id=pg_temp.a512_id(199),
  role_id=pg_temp.a512_id(30),run_number=2
  where id=pg_temp.a512_id(61);
update app.sourcing_run_completion_revisions
  set role_id=pg_temp.a512_id(30),completed_at=now()
  where sourcing_run_id=pg_temp.a512_id(61);
reset role;
reset session_replication_role;
set local role provena_web;
select is(private.load_strategy_expansion_workspace(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30)
)#>>'{workspace,latestCompletion,sourcingRunId}',pg_temp.a512_id(60)::text,
  'a later import cannot hide the latest Crust expansion completion');
select private.request_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
  pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),
  pg_temp.a512_id(51),0,pg_temp.a512_id(184),pg_temp.a512_id(185)
) as after_import_request \gset
select is((:'after_import_request'::jsonb)->>'outcome','queued',
  'a later import cannot refuse a request on the exact Crust completion');
reset role;
set local role provena_migrator;
select ok(private.strategy_expansion_basis_is_current(
  ((:'after_import_request'::jsonb)->>'proposalId')::uuid),
  'a later import cannot invalidate the exact Crust claim or confirmation basis');
reset role;
rollback to savepoint later_import_completion;

set local role provena_web;
select private.request_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
  pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),
  pg_temp.a512_id(51),0,pg_temp.a512_id(84),pg_temp.a512_id(85)
) as queued_result \gset
select is((:'queued_result'::jsonb)->>'outcome','queued',
  'the exact well-evidenced completion queues one bounded proposal');
select private.request_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
  pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),
  pg_temp.a512_id(51),0,pg_temp.a512_id(84),pg_temp.a512_id(85)
) as replay_result \gset
select is((:'replay_result'::jsonb)->>'outcome','replayed',
  'the exact request idempotency key replays without another proposal');
reset role;

select (:'queued_result'::jsonb)->>'proposalId' as proposal_id,
  (:'queued_result'::jsonb)->>'outboxEventId' as outbox_id \gset

set local role provena_migrator;
select is((select content_checksum from app.ai_run_sources
  where ai_run_id=(select ai_run_id from app.strategy_expansion_proposals
    where id=:'proposal_id'::uuid) and source_label='role_brain'),repeat('b',64),
  'the AI source ledger pins the Role Brain content checksum rather than its identifier');
select is((select content_checksum from app.ai_run_sources
  where ai_run_id=(select ai_run_id from app.strategy_expansion_proposals
    where id=:'proposal_id'::uuid) and source_label='company_brain'),repeat('c',64),
  'the AI source ledger pins the Company Brain content checksum rather than its identifier');
reset role;

set local role provena_worker;
savepoint pro_195_short_lease;
select is(private.claim_strategy_expansion(
  :'proposal_id'::uuid,:'outbox_id'::uuid,'a5-12-synthetic-workflow',
  pg_temp.a512_id(86),89,pg_temp.a512_id(85)
)->>'outcome','already_terminal',
  'a lease that cannot outlive the pinned 30-second deadline plus a minute fails closed');
reset role;
set local role provena_migrator;
select ok((select proposal.status='failed'
    and run_row.error_code='configuration_unavailable'
    and not run_row.input_manifest_json ? 'a5Invocation'
  from app.strategy_expansion_proposals proposal
  join app.ai_runs run_row on run_row.id=proposal.ai_run_id
  where proposal.id=:'proposal_id'::uuid),
  'the short-lease refusal settles before the paid-call reservation records a dispatch');
rollback to savepoint pro_195_short_lease;
select private.claim_strategy_expansion(
  :'proposal_id'::uuid,:'outbox_id'::uuid,'a5-12-synthetic-workflow',
  pg_temp.a512_id(86),120,pg_temp.a512_id(85)
) as claim_result \gset
select is((:'claim_result'::jsonb)->>'outcome','claimed',
  'the worker claims the exact IDs-only event and reloads private inputs');
select is((:'claim_result'::jsonb)#>>'{metadata,maximumOutputTokens}','4000',
  'a claim under the v1 purpose policy carries its pinned output cap');
select is((:'claim_result'::jsonb)#>>'{metadata,timeoutMilliseconds}','30000',
  'a claim under the v1 purpose policy carries its reviewed 30-second deadline');
select ok(not (:'claim_result'::jsonb)::text~
  '(email|phone|linkedin|person|transcript)',
  'the worker input contains aggregate and Strategy/Brain facts but no person/contact data');
select is((:'claim_result'::jsonb)#>>'{input,companyBrain,0,key}',
  'what_they_do:developer_infrastructure',
  'the private worker input exposes the stable Company Brain key used for grounding');

savepoint exhausted_expansion_retry;
select is(private.dead_letter_strategy_expansion(:'proposal_id'::uuid,:'outbox_id'::uuid,'a5-12-synthetic-workflow',
 pg_temp.a512_id(85))->>'outcome','finalized','exhausted delivery durably finalizes its original generation');
reset role;
set local role provena_web;
select value->'retry' as exhausted_retry from pg_catalog.jsonb_array_elements(
 private.load_strategy_expansion_workspace(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30))#>'{workspace,proposals}')
 where value->>'proposalId'=:'proposal_id' \gset
select is(private.request_strategy_expansion_v2(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
 pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
 pg_temp.a512_id(196),pg_temp.a512_id(197),:'exhausted_retry'::jsonb)->>'outcome','queued',
 'a cancelled AI run from exhausted transport is eligible for its one explicitly priced replacement');
reset role;
rollback to savepoint exhausted_expansion_retry;
set local role provena_worker;

savepoint unknown_expansion_usage;
select private.settle_strategy_expansion(
  :'proposal_id'::uuid,1,pg_temp.a512_id(86),null,
  'provider_timeout',null,null,null,pg_temp.a512_id(85)
) as unknown_usage_result \gset
select is((:'unknown_usage_result'::jsonb)->>'outcome','failed',
  'an unmeasured provider failure settles without inventing token counts');
reset role;
set local role provena_migrator;
select ok((select usage_measurement_status='unknown'
    and input_token_count is null and output_token_count is null
    and cost_minor is null
  from app.ai_runs where id=(select ai_run_id
    from app.strategy_expansion_proposals where id=:'proposal_id'::uuid)),
  'missing expansion usage remains unknown and unpriced');
-- The replacement uses its own priced authorization, never a transport retry.
select ai_run_id::text as first_ai_id from app.strategy_expansion_proposals where id=:'proposal_id'::uuid \gset
reset role;
set local role provena_web;
select value->'retry' as expansion_retry from pg_catalog.jsonb_array_elements(
 private.load_strategy_expansion_workspace(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30))#>'{workspace,proposals}')
 where value->>'proposalId'=:'proposal_id' \gset
select ok(:'expansion_retry'::jsonb is not null and :'expansion_retry'::jsonb<>'null'::jsonb,
 'an exact failed proposal exposes a server-priced replacement');
select is((:'expansion_retry'::jsonb)->>'reservationMilliUsd','40','replacement displays the pinned mini-model 40-milli reservation');
select private.request_strategy_expansion_v2(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
 pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
 pg_temp.a512_id(190),pg_temp.a512_id(85),:'expansion_retry'::jsonb) as expansion_replacement \gset
select is(:'expansion_replacement'::jsonb->>'outcome','queued','explicit replacement commits one new AI reservation and one new event');
select is(private.request_strategy_expansion_v2(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
 pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
 pg_temp.a512_id(190),pg_temp.a512_id(85),:'expansion_retry'::jsonb),:'expansion_replacement'::jsonb,
 'exact replacement replay returns the original event and adds no allowance');
reset role;
set local role provena_migrator;
select ok((select status='failed' and usage_measurement_status='unknown'
 and input_manifest_json->>'a5ReservedCostMilliUsd'='40' from app.ai_runs where id=:'first_ai_id'::uuid),
 'replacement preserves the original failed attempt and unknown spend reservation');
select is((select pg_catalog.sum((input_manifest_json->>'a5ReservedCostMilliUsd')::bigint) from app.ai_runs
 where input_manifest_json->>'proposalId'=:'proposal_id'),80::numeric,
 'the two reservations remain separately attributable and total 80 milli-USD');
select ok((select input_manifest_json#>>'{replacementAuthorization,priorAiRunId}'=:'first_ai_id'
 and not(input_manifest_json?'a5Invocation') and not(input_manifest_json?'a5ActualCostMicroUsd')
 from app.ai_runs where id=(select ai_run_id from app.strategy_expansion_proposals where id=:'proposal_id'::uuid)),
 'replacement pins the author and prior attempt without copying its invocation or actual cost');
reset role;
set local role provena_worker;
select is(private.claim_strategy_expansion(:'proposal_id'::uuid,:'outbox_id'::uuid,'old-delivery',
 pg_temp.a512_id(192),120,pg_temp.a512_id(85))->>'outcome','stale','an old event cannot claim the new generation');
select is(private.dead_letter_strategy_expansion(:'proposal_id'::uuid,:'outbox_id'::uuid,'old-delivery',pg_temp.a512_id(85))->>'outcome',
 'not_eligible','an old failure event cannot cancel a replacement even under reused correlation');
select private.claim_strategy_expansion(:'proposal_id'::uuid,(:'expansion_replacement'::jsonb->>'outboxEventId')::uuid,
 'replacement-delivery',pg_temp.a512_id(193),120,pg_temp.a512_id(85)) as replacement_claim \gset
select is(:'replacement_claim'::jsonb->>'outcome','claimed','the exact replacement event can claim once');
select is(private.settle_strategy_expansion(:'proposal_id'::uuid,1,pg_temp.a512_id(86),null,
 'provider_timeout',null,null,null,pg_temp.a512_id(85))->>'outcome','stale','late original settlement cannot replace the successor');
select private.settle_strategy_expansion(:'proposal_id'::uuid,2,pg_temp.a512_id(193),null,
 'provider_timeout',null,null,null,pg_temp.a512_id(85)) as replacement_failure \gset
select is(:'replacement_failure'::jsonb->>'outcome','failed','replacement failure remains visible terminal history');
reset role;
set local role provena_web;
select is(private.request_strategy_expansion_v2(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
 pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
 pg_temp.a512_id(194),pg_temp.a512_id(195),:'expansion_retry'::jsonb)->>'outcome','stale',
 'a fresh key cannot authorize a third attempt on the same proposal');

reset role;
rollback to savepoint exhausted_expansion_retry;
select is(private.dead_letter_strategy_expansion(:'proposal_id'::uuid,:'outbox_id'::uuid,'a5-12-synthetic-workflow',
 pg_temp.a512_id(85))->>'outcome','finalized','exhausted delivery durably finalizes its original generation');
reset role;
set local role provena_web;
select value->'retry' as exhausted_retry from pg_catalog.jsonb_array_elements(
 private.load_strategy_expansion_workspace(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30))#>'{workspace,proposals}')
 where value->>'proposalId'=:'proposal_id' \gset
select is(private.request_strategy_expansion_v2(pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),
 pg_temp.a512_id(60),pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
 pg_temp.a512_id(196),pg_temp.a512_id(197),:'exhausted_retry'::jsonb)->>'outcome','queued',
 'a cancelled AI run from exhausted transport is eligible for its one explicitly priced replacement');
reset role;
rollback to savepoint exhausted_expansion_retry;
set local role provena_worker;

savepoint unknown_expansion_usage;
set local role provena_worker;

savepoint invalid_source;
select private.settle_strategy_expansion(
  :'proposal_id'::uuid,1,pg_temp.a512_id(86),
  '{"schemaVersion":1,"afterState":{"filters":{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Engineering leader"}]},"hardConstraints":[]},"criteria":{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}] }},"changedBlocks":["filters"],"reason":"Broaden the reviewed equivalent title route.","sourceReferences":[{"sourceKind":"role_brain","sourceKey":"invented_fact"}],"warnings":[]}'::jsonb,
  null,100,50,7,pg_temp.a512_id(85)
) as invalid_source_result \gset
select is((:'invalid_source_result'::jsonb)->>'outcome','failed',
  'settlement refuses a source key absent from the exact pinned input');
rollback to savepoint invalid_source;

select private.settle_strategy_expansion(
  :'proposal_id'::uuid,1,pg_temp.a512_id(86),
  '{"schemaVersion":1,"afterState":{"filters":{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Engineering leader"}]},"hardConstraints":[]},"criteria":{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}},"changedBlocks":["filters"],"reason":"Broaden the reviewed equivalent title route.","sourceReferences":[{"sourceKind":"strategy","sourceKey":"title"}],"warnings":[]}'::jsonb,
  null,100,50,7,pg_temp.a512_id(85)
) as settle_result \gset
select is((:'settle_result'::jsonb)->>'outcome','proposed',
  'valid complete after-state and usage settle as one pending proposal');
reset role;

-- A provider-produced no-op is terminal without pretending a Member acted.
set local session_replication_role=replica;
set local role provena_migrator;
insert into app.strategy_expansion_proposals(
  id,role_id,triggering_run_id,base_strategy_version_id,ai_run_id,
  proposed_diff_json,explanation,status,completion_revision_id,completion_revision,
  counts_checksum,base_strategy_lock_version,role_brain_version_id,
  company_brain_version_id,prompt_version_id,qualified_count,
  median_evidence_coverage,outcome,proposal_checksum,warnings_json,
  requested_by_member_id,request_idempotency_key,correlation_id
) values(
  pg_temp.a512_id(95),pg_temp.a512_id(30),pg_temp.a512_id(61),pg_temp.a512_id(51),null,
  '{"schemaVersion":1,"afterState":{"filters":{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"VP Engineering"}]},"hardConstraints":[]},"criteria":{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}] }},"changedBlocks":[],"reason":"The reviewed Strategy is already the safest complete after-state.","sourceReferences":[{"sourceKind":"strategy","sourceKey":"title"}],"warnings":[]}'::jsonb,
  'The reviewed Strategy is already the safest complete after-state.','no_change',
  pg_temp.a512_id(70),1,repeat('1',64),0,pg_temp.a512_id(41),pg_temp.a512_id(43),
  null,19,0.8,'no_change',repeat('8',64),'[]'::jsonb,
  pg_temp.a512_id(10),pg_temp.a512_id(96),pg_temp.a512_id(97)
);
reset role;
reset session_replication_role;
set local role provena_migrator;
select ok((select acted_by_member_id is null and acted_at is null
  from app.strategy_expansion_proposals where id=pg_temp.a512_id(95)),
  'automatic no-change persists without fabricating a Member action');
reset role;

set local role provena_migrator;
select proposal_checksum as proposal_checksum from app.strategy_expansion_proposals
where id=:'proposal_id'::uuid \gset
reset role;

set local role provena_web;
savepoint confirm_no_change;
select private.confirm_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),:'proposal_id'::uuid,
  pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
  :'proposal_checksum',
  '{"filters":{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"VP Engineering"}]},"hardConstraints":[]},"criteria":{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}}'::jsonb,
  'The reviewed base remains the right Strategy.',false,pg_temp.a512_id(187),pg_temp.a512_id(188)
) as confirm_no_change_result \gset
select is((:'confirm_no_change_result'::jsonb)->>'outcome','no_change',
  'a Member can review the proposal and keep the exact complete base');
reset role;
set local role provena_migrator;
set constraints all immediate;
select is((select pg_catalog.count(*)::integer from app.strategy_versions
  where strategy_id=pg_temp.a512_id(50)),1,
  'a Member-confirmed no-op appends no Strategy version');
select is((select pg_catalog.count(*)::integer from app.feedback_events
  where source_id=:'proposal_id'::uuid),0,
  'a Member-confirmed no-op appends no Feedback Event');
reset role;
rollback to savepoint confirm_no_change;
set constraints all deferred;
set local role provena_web;
select private.confirm_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),:'proposal_id'::uuid,
  pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
  :'proposal_checksum',
  '{"filters":{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Engineering leader"}]},"hardConstraints":[]},"criteria":{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}}'::jsonb,
  'I reviewed this complete expansion.',false,pg_temp.a512_id(87),pg_temp.a512_id(88)
) as confirm_result \gset
select is((:'confirm_result'::jsonb)->>'outcome','confirmed',
  'confirmation appends the reviewed complete change');
select private.confirm_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),:'proposal_id'::uuid,
  pg_temp.a512_id(72),repeat('3',64),pg_temp.a512_id(51),0,
  :'proposal_checksum',
  '{"filters":{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Engineering leader"}]},"hardConstraints":[]},"criteria":{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}}'::jsonb,
  'I reviewed this complete expansion.',false,pg_temp.a512_id(87),pg_temp.a512_id(88)
) as confirm_replay \gset
select is((:'confirm_replay'::jsonb)->>'outcome','replayed',
  'repeat confirmation cannot append a second version');
reset role;

set constraints all immediate;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.strategy_versions
  where strategy_id=pg_temp.a512_id(50)),2,
  'confirmation appends exactly one immutable Strategy version');
select ok((select current_version_id<>latest_approved_version_id and lock_version=1
  from app.strategies where id=pg_temp.a512_id(50)),
  'the expanded Strategy becomes current but remains unapproved');
select ok((select source='expansion'::app.strategy_version_source
    and creation_channel='expansion_confirmed'
  from app.strategy_versions
  where id=((:'confirm_result'::jsonb)->>'strategyVersionId')::uuid),
  'the new version carries the dedicated expansion origin');
select is((select pg_catalog.count(*)::integer from app.feedback_events
  where source_type='strategy_expansion_confirmation'
    and source_id=:'proposal_id'::uuid),1,
  'confirmation appends exactly one causally linked Feedback Event');

select is((select usage_measurement_status from app.ai_runs
  where id=(select ai_run_id from app.strategy_expansion_proposals
    where id=:'proposal_id'::uuid)),'reported',
  'settled expansion token counts retain the Strategy reader usage contract');
select is((select workspace_json#>>'{currentVersion,aiRun,usageMeasurementStatus}'
  from private.load_role_strategy_workspace(
    pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30)
  )),'reported','confirmed expansion remains readable through the protected Strategy workspace');

-- A separate pending proposal proves decline mutates neither Strategy nor Run.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
insert into app.strategy_expansion_proposals(
  id,role_id,triggering_run_id,base_strategy_version_id,ai_run_id,
  proposed_diff_json,explanation,status,completion_revision_id,completion_revision,
  counts_checksum,base_strategy_lock_version,role_brain_version_id,
  company_brain_version_id,prompt_version_id,qualified_count,
  median_evidence_coverage,outcome,proposal_checksum,warnings_json,
  requested_by_member_id,request_idempotency_key,correlation_id
) values(
  pg_temp.a512_id(90),pg_temp.a512_id(30),pg_temp.a512_id(61),pg_temp.a512_id(51),null,
  '{"afterState":{},"changedBlocks":["filters"]}'::jsonb,'Synthetic decline','pending',
  pg_temp.a512_id(72),2,repeat('3',64),0,pg_temp.a512_id(41),pg_temp.a512_id(43),
  null,19,0.8,'proposed_change',repeat('9',64),'[]'::jsonb,
  pg_temp.a512_id(10),pg_temp.a512_id(91),pg_temp.a512_id(92)
);
reset role;
reset session_replication_role;
set local role provena_web;
select private.reject_strategy_expansion(
  pg_temp.a512_id(10),pg_temp.a512_id(1),pg_temp.a512_id(30),pg_temp.a512_id(90),
  repeat('9',64),'Keep the reviewed Strategy.',pg_temp.a512_id(93),pg_temp.a512_id(94)
) as reject_result \gset
select is((:'reject_result'::jsonb)->>'outcome','rejected',
  'decline records the decision without starting work');
reset role;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.strategy_versions
  where strategy_id=pg_temp.a512_id(50)),2,
  'decline creates no Strategy version');
select is((select pg_catalog.count(*)::integer from app.feedback_events
  where source_id=pg_temp.a512_id(90)),0,
  'decline creates no Feedback Event');
select is((select pg_catalog.count(*)::integer from app.sourcing_runs
  where role_id=pg_temp.a512_id(30)),1,
  'decline creates no sourcing Run and makes no provider call');
reset role;

select * from finish();
rollback;
