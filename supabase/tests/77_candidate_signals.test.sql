-- A5-18 receptivity signal policy, immutable signal evaluations, the worker
-- input read and settlement, and the sorted results page with its summary.
-- Synthetic identifiers only; no provider or network operation is performed.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a518_id(n integer)
returns uuid language sql immutable as $function$
  select ('77180000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

create function pg_temp.a518_present(p_field text,p_value jsonb)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('availability','present',
    'sourceFieldId',p_field,'truncation',null,'value',p_value)
$function$;

set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions
  where revision='20260911172000' and minimum_runtime_revision='20260908022000'),
  'A5-18 signals preserve the additive runtime floor');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app' and relation_row.relkind='r' and relation_row.relrowsecurity
    and relation_row.relname in('candidate_signal_policies','candidate_signal_evaluations')),
  2,'both signal tables exist with row level security');
select ok(not exists(select 1
  from pg_catalog.unnest(array['candidate_signal_policies','candidate_signal_evaluations']) table_name
  cross join pg_catalog.unnest(array['public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker']) caller(role_name)
  where pg_catalog.has_table_privilege(caller.role_name,'app.'||table_name,'SELECT,INSERT,UPDATE,DELETE')),
  'no runtime role reads or writes signal tables directly');
select ok(pg_catalog.has_table_privilege('provena_backup','app.candidate_signal_policies','SELECT')
  and pg_catalog.has_table_privilege('provena_backup','app.candidate_signal_evaluations','SELECT'),
  'backup exports both signal tables');

select ok(pg_catalog.has_function_privilege('provena_worker',
    'private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.settle_candidate_signal_evaluations(jsonb)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.settle_candidate_signal_evaluations(jsonb)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)','EXECUTE'),
  'the signal fence is worker-only and the sorted page is web-only');
select ok(pg_catalog.to_regprocedure(
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer)') is null,
  'the unsorted page signature is replaced rather than left as a second door');
select ok(not exists(select 1
  from pg_catalog.unnest(array['public','anon','authenticated','provena_web','provena_worker']) caller(role_name)
  where pg_catalog.has_function_privilege(caller.role_name,'private.candidate_signal_profile(jsonb)','EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,
      'private.candidate_signal_receptivity_score(jsonb,jsonb)','EXECUTE')),
  'the projection and arithmetic helpers remain internal');

-- The seeded policy equals the domain constant candidateSignalPolicyV1; PRO-185
-- retired it when v2 was activated.
select ok((select activated_at is not null and retired_at is not null and version_number=1
    and policy_checksum='1d4ead807284324b2383855d8f97b0934cdfd0535e9c69c9dd5f0461d2b4025b'
    and private.strategy_sha256(private.strategy_canonical_json(policy_json))=policy_checksum
    and policy_json#>>'{weights,between_jobs}'='35'
    and policy_json#>>'{weights,recently_started}'='-25'
    and policy_json->>'baselineScore'='25'
  from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1'),
  'the retired seed policy keeps the reviewed weights and the shared checksum');
select throws_ok($sql$update app.candidate_signal_policies set policy_checksum=repeat('0',64)
  where id='candidate-signals-2026-09-11-v1'$sql$,
  '55000',null,'policy content is immutable');
select throws_ok($sql$delete from app.candidate_signal_policies
  where id='candidate-signals-2026-09-11-v1'$sql$,
  '55000',null,'policies cannot be deleted');
select throws_ok($sql$insert into app.candidate_signal_policies(id,version_number,schema_version,
    policy_json,policy_checksum,activated_at)
  select 'candidate-signals-duplicate-active',9,1,policy_json,policy_checksum,now()
  from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1'$sql$,
  '23505',null,'only one policy can be active');
select throws_ok($sql$insert into app.candidate_signal_policies(id,version_number,schema_version,
    policy_json,policy_checksum)
  select 'candidate-signals-wrong-checksum',3,1,policy_json,repeat('0',64)
  from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1'$sql$,
  '23514',null,'a stored checksum must match its content');

create function pg_temp.a518_signals(p_met text[],p_unknown text[])
returns jsonb language sql stable as $function$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'flags',(select pg_catalog.jsonb_object_agg(flag_key,case
        when flag_key=any(p_met) then 'met'
        when flag_key=any(p_unknown) then 'unknown'
        else 'not_met' end)
      from pg_catalog.unnest(private.candidate_signal_flag_keys()) flag_key),
    'measures',pg_catalog.jsonb_build_object('company_tenure_months',null,
      'current_role_tenure_months',pg_catalog.jsonb_build_object('minimumMonths',12,'maximumMonths',13)))
$function$;

select is(private.candidate_signal_receptivity_score(
    pg_temp.a518_signals(array['between_jobs','recently_left'],array[]::text[]),
    (select policy_json from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1')),
  65,'the score is the baseline plus met weights');
select is(private.candidate_signal_receptivity_score(
    pg_temp.a518_signals(private.candidate_signal_flag_keys(),array[]::text[]),
    (select policy_json from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1')),
  100,'the score clamps at the policy maximum');
select is(private.candidate_signal_receptivity_score(
    pg_temp.a518_signals(array['recently_started','pre_cliff','management_drift'],array[]::text[]),
    (select policy_json from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1')),
  0,'the score clamps at the policy minimum');
select is(private.candidate_signal_coverage_bp(
    pg_temp.a518_signals(array[]::text[],private.candidate_signal_flag_keys())),0,
  'coverage is zero when every flag is unknown');
select is(private.candidate_signal_coverage_bp(
    pg_temp.a518_signals(array[]::text[],array['open_to_work_retrieved'])),9444,
  'coverage rounds seventeen of eighteen known flags exactly like the domain');
select ok(not private.candidate_signals_json_is_valid(
    pg_temp.a518_signals(array[]::text[],array[]::text[])#-'{flags,between_jobs}'),
  'a signal document missing a flag is invalid');

reset role;
insert into auth.users(id) values(pg_temp.a518_id(1));
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a518_id(10),pg_temp.a518_id(1),'a518@example.test','A5-18 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a518_id(20),'A5-18 Company','a518-company','UTC',pg_temp.a518_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.a518_id(30),pg_temp.a518_id(20),'Senior Software Engineer','active','UTC',pg_temp.a518_id(10));
insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id,started_at)
values(pg_temp.a518_id(40),pg_temp.a518_id(30),1,'crust_search',pg_temp.a518_id(41),pg_temp.a518_id(42),
  pg_temp.a518_id(43),100,'evaluating',pg_temp.a518_id(10),now());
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
  pg_temp.a518_id(44),pg_temp.a518_id(40),pg_temp.a518_id(30),pg_temp.a518_id(20),pg_temp.a518_id(45),
  pg_temp.a518_id(41),pg_temp.a518_id(46),repeat('a',64),repeat('b',64),0,
  pg_temp.a518_id(47),pg_temp.a518_id(42),repeat('c',64),0,
  pg_temp.a518_id(48),pg_temp.a518_id(43),repeat('d',64),0,
  pg_temp.a518_id(10),pg_catalog.gen_random_uuid(),1,1,1,1,1,1,date '2026-09-11',
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-09-v1',17600,3000,3000,0,1,1,17600,17600
);

-- Person 1 left Acme (company 101) in August; Person 2 joined Layoff Co
-- (company 102) a year ago; result 3 is excluded; Person 4 is suppressed now.
insert into app.people(id,full_name)
select pg_temp.a518_id(1000+n),'A5-18 Synthetic Person '||n from pg_catalog.generate_series(1,4) series(n);
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope)
select pg_temp.a518_id(1100+n),pg_temp.a518_id(1000+n),2,'A5-18 Synthetic Person '||n,
  pg_catalog.jsonb_build_object(
    'schemaVersion',2,
    'fullName',pg_temp.a518_present('basic_profile.full_name',pg_catalog.to_jsonb('A5-18 Synthetic Person '||n)),
    'providerPersonId',pg_temp.a518_present('basic_profile.provider_person_id',pg_catalog.to_jsonb(5000+n)),
    'profileUpdatedAt',pg_temp.a518_present('basic_profile.profile_updated_at','{"precision":"day","value":"2026-09-01"}'),
    'collectionEvidence','{"currentEmployment":{"originalCount":null,"retainedCount":0,"truncated":false},"pastEmployment":{"originalCount":null,"retainedCount":0,"truncated":false},"education":{"originalCount":0,"retainedCount":0,"truncated":false}}'::jsonb,
    'currentEmployment',case when n=1 then '[]'::jsonb else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'ordinal',0,'scope','current',
      'companyName',pg_temp.a518_present('employment.current.0.company_name','"Layoff  Co"'),
      'companyProviderId',pg_temp.a518_present('employment.current.0.company_provider_id','102'),
      'companyStatus',pg_temp.a518_present('employment.current.0.company_status','"active"'),
      'companyHeadcount',pg_temp.a518_present('employment.current.0.company_headcount','400'),
      'title',pg_temp.a518_present('employment.current.0.title','"Software Engineer"'),
      'startDate',pg_temp.a518_present('employment.current.0.start_date','{"precision":"day","value":"2025-09-11"}'),
      'endDate',pg_temp.a518_present('employment.current.0.end_date','null'))) end,
    'pastEmployment',case when n<>1 then '[]'::jsonb else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'ordinal',0,'scope','past',
      'companyName',pg_temp.a518_present('employment.past.0.company_name','"Acme"'),
      'companyProviderId',pg_temp.a518_present('employment.past.0.company_provider_id','101'),
      'companyStatus',pg_temp.a518_present('employment.past.0.company_status','"active"'),
      'companyHeadcount',pg_temp.a518_present('employment.past.0.company_headcount','120'),
      'title',pg_temp.a518_present('employment.past.0.title','"Software Engineer"'),
      'startDate',pg_temp.a518_present('employment.past.0.start_date','{"precision":"year","value":"2020"}'),
      'endDate',pg_temp.a518_present('employment.past.0.end_date','{"precision":"day","value":"2026-08-01"}'))) end),
  pg_catalog.lpad(n::text,64,'7'),now(),'search'
from pg_catalog.generate_series(1,4) series(n);
insert into app.sourcing_run_results(id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,exclusion_reason,review_disposition)
select pg_temp.a518_id(1200+n),pg_temp.a518_id(40),pg_temp.a518_id(30),pg_temp.a518_id(41),
  pg_temp.a518_id(1000+n),case when n<>3 then pg_temp.a518_id(1300+n) end,pg_temp.a518_id(1100+n),n,true,
  case when n<>3 then 'eligible' else 'suppressed' end,
  case when n<>3 then null else 'company_suppressed' end,
  case when n<>3 then 'pending' else 'not_reviewable' end
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidate_evaluations(
  id,sourcing_run_result_id,role_id,person_id,candidacy_id,
  strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,
  ranking_reason,thresholds_version,scoring_policy_version,
  evaluation_schema_version,evidence_coverage,has_limited_evidence,
  all_positive_evidence_unknown,manual_review_required,
  ranking_reason_criterion_ids,ranking_reason_evidence_json,needs_enriched_evidence
) values
  (pg_temp.a518_id(1401),pg_temp.a518_id(1201),pg_temp.a518_id(30),pg_temp.a518_id(1001),
    pg_temp.a518_id(1301),pg_temp.a518_id(41),pg_temp.a518_id(1101),pg_catalog.gen_random_uuid(),
    85,1,'Synthetic strong fit.',1,1,1,0.6000,false,false,false,array['fit'],'[]',false),
  (pg_temp.a518_id(1402),pg_temp.a518_id(1202),pg_temp.a518_id(30),pg_temp.a518_id(1002),
    pg_temp.a518_id(1302),pg_temp.a518_id(41),pg_temp.a518_id(1102),pg_catalog.gen_random_uuid(),
    30,3,'Synthetic limited fit.',1,1,1,0.3000,false,false,false,array['fit'],'[]',true);
update app.sourcing_run_results set accepted_evaluation_id=case id
    when pg_temp.a518_id(1201) then pg_temp.a518_id(1401)
    when pg_temp.a518_id(1202) then pg_temp.a518_id(1402) end
  where id in(pg_temp.a518_id(1201),pg_temp.a518_id(1202));
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,created_by_actor_kind,
  created_by_member_id)
values(pg_temp.a518_id(1504),pg_temp.a518_id(20),pg_temp.a518_id(1004),'manual','a518_fixture','member',
  pg_temp.a518_id(10));

insert into app.employer_facts(provider_company_id,company_name,headcount_total,headcount_growth_6m_bp,
  acquisition_status,last_fundraise_on,search_observed_at,search_response_checksum,last_attempt_id)
values(101,'Acme',120,-1200,'acquired',date '2024-01-01',now(),repeat('9',64),pg_temp.a518_id(60));
insert into app.company_events(kind,source,company_name,normalized_company_name,event_date,attribution,
  source_record_hash,imported_by_member_id,import_correlation_id)
values('layoff','member_csv','Layoff  Co','layoff co',date '2026-08-01','Member CSV import',repeat('a',64),
  pg_temp.a518_id(10),pg_temp.a518_id(61));
insert into app.sourcing_signal_probes(sourcing_run_id,generation,flag,chunk_ordinal,provider_person_ids,
  state,matched_provider_person_ids,attempt_id,correlation_id,completed_at)
values
  (pg_temp.a518_id(40),1,'open_to_work',0,array[5001,5002,5004]::bigint[],'loaded',array[5001]::bigint[],
    pg_temp.a518_id(62),pg_temp.a518_id(50),now()),
  (pg_temp.a518_id(40),1,'recently_changed_jobs',0,array[5001,5002,5004]::bigint[],'pending',null,null,
    pg_temp.a518_id(50),null);

reset role;
reset session_replication_role;

set local role provena_worker;
select private.load_candidate_signal_inputs(pg_temp.a518_id(40),2,null,50,true,pg_temp.a518_id(50)) as a518_stale \gset
select private.load_candidate_signal_inputs(pg_temp.a518_id(40),1,null,50,true,pg_temp.a518_id(50)) as a518_loaded \gset
select private.load_candidate_signal_inputs(pg_temp.a518_id(40),1,null,1,true,pg_temp.a518_id(50)) as a518_first_chunk \gset
select private.load_candidate_signal_inputs(pg_temp.a518_id(40),1,null,50,false,pg_temp.a518_id(50)) as a518_without_facts \gset
reset role;

select is(:'a518_stale'::jsonb->>'outcome','stale','a different Run generation reads nothing');
select is(:'a518_loaded'::jsonb->>'outcome','ready','the exact Run generation reads its inputs');
select is((select pg_catalog.array_agg(item->>'resultId' order by item->>'resultId')
    from pg_catalog.jsonb_array_elements(:'a518_loaded'::jsonb->'items') item),
  array[pg_temp.a518_id(1201)::text,pg_temp.a518_id(1202)::text],
  'only eligible, currently unsuppressed results are read');
select is(:'a518_loaded'::jsonb->>'asOfDateUtc','2026-09-11','the Run as-of date is frozen');
select is(:'a518_loaded'::jsonb->>'roleTitle','Senior Software Engineer','the Role title is supplied');
select is(:'a518_loaded'::jsonb#>>'{policy,checksum}',
  '72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502','the active policy is pinned');
select ok(:'a518_loaded'::jsonb->>'employerFacts'='incomplete'
    and :'a518_loaded'::jsonb->>'companyEvents'='loaded'
    and :'a518_loaded'::jsonb->>'retrievalFlags'='incomplete',
  'input provenance reports unregistered facts, loaded events and an unsettled probe');
select ok((select item#>'{retrievalFlags,openToWork}'='true'::jsonb
      and item#>'{retrievalFlags,recentlyChangedJobs}'='null'::jsonb
      and item#>>'{employerFacts,0,providerCompanyId}'='101'
      and item#>>'{employerFacts,0,acquisitionStatus}'='acquired'
      and item#>>'{employerFacts,0,lastFundraiseOn}'='2024-01-01'
      and item#>'{companyEvents}'='[]'::jsonb
    from pg_catalog.jsonb_array_elements(:'a518_loaded'::jsonb->'items') item
    where item->>'resultId'=pg_temp.a518_id(1201)::text),
  'the between-jobs Person reads the settled probe flag and its last employer facts');
select ok((select item#>'{retrievalFlags,openToWork}'='false'::jsonb
      and pg_catalog.jsonb_array_length(item->'companyEvents')=1
      and item#>>'{companyEvents,0,normalizedCompanyName}'='layoff co'
      and item#>'{employerFacts}'='[]'::jsonb
    from pg_catalog.jsonb_array_elements(:'a518_loaded'::jsonb->'items') item
    where item->>'resultId'=pg_temp.a518_id(1202)::text),
  'a layoff at the current employer is matched by normalized name');
select ok(not exists(select 1 from pg_catalog.jsonb_array_elements(:'a518_loaded'::jsonb->'items') item
    where item->'profile' ?| array['fullName','providerPersonId','professionalNetworkProfileUrl','photoUrl','headline']
      or item->'profile'->'currentEmployment' @? '$[*].description'),
  'the profile projection carries no names, identifiers, photos, URLs or prose');
select ok(pg_catalog.jsonb_array_length(:'a518_first_chunk'::jsonb->'items')=1
    and :'a518_first_chunk'::jsonb->>'nextAfterResultId'=pg_temp.a518_id(1201)::text,
  'a bounded chunk returns its last result as the cursor');
select ok(:'a518_without_facts'::jsonb->>'employerFacts'='not_requested'
    and not exists(select 1 from pg_catalog.jsonb_array_elements(:'a518_without_facts'::jsonb->'items') item
      where item->'employerFacts'<>'null'::jsonb),
  'facts are not read when the Run did not request them');

set local role provena_migrator;
create function pg_temp.a518_item(p_result integer,p_snapshot integer,p_signals jsonb,p_score integer,p_coverage integer)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('resultId',pg_temp.a518_id(p_result),
    'profileSnapshotId',pg_temp.a518_id(p_snapshot),'signals',p_signals,
    'receptivityScore',p_score,'signalCoverageBp',p_coverage,
    'inputs','{"schemaVersion":1,"employerFacts":"incomplete","companyEvents":"loaded","retrievalFlags":"incomplete"}'::jsonb)
$function$;
create function pg_temp.a518_payload(p_generation integer,p_checksum text,p_items jsonb)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('schemaVersion',1,'sourcingRunId',pg_temp.a518_id(40),
    'expectedGeneration',p_generation,'correlationId',pg_temp.a518_id(50),
    'policyId','candidate-signals-2026-09-12-v2','policyChecksum',p_checksum,'evaluations',p_items)
$function$;
select pg_temp.a518_item(1201,1101,pg_temp.a518_signals(array['between_jobs','recently_left'],array[]::text[]),65,10000)
  as a518_item_one \gset
select pg_temp.a518_item(1202,1102,pg_temp.a518_signals(
    array['between_jobs','employer_layoff_event','post_cliff_window'],array['open_to_work_retrieved']),90,9444)
  as a518_item_two \gset
select pg_temp.a518_item(1204,1104,pg_temp.a518_signals(array[]::text[],array[]::text[]),25,10000)
  as a518_item_suppressed \gset
select pg_temp.a518_item(1203,1103,pg_temp.a518_signals(array[]::text[],array[]::text[]),25,10000)
  as a518_item_excluded \gset
-- Payloads are composed before switching role: the worker may execute only
-- the protected settlement function.
select pg_temp.a518_payload(1,'72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  pg_catalog.jsonb_build_array(:'a518_item_one'::jsonb||'{"receptivityScore":70}')) as a518_payload_bad_score \gset
select pg_temp.a518_payload(1,'72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  pg_catalog.jsonb_build_array(:'a518_item_one'::jsonb||'{"signalCoverageBp":9000}')) as a518_payload_bad_coverage \gset
select pg_temp.a518_payload(1,repeat('0',64),
  pg_catalog.jsonb_build_array(:'a518_item_one'::jsonb)) as a518_payload_bad_policy \gset
select pg_temp.a518_payload(2,'72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  pg_catalog.jsonb_build_array(:'a518_item_one'::jsonb)) as a518_payload_bad_generation \gset
select pg_temp.a518_payload(1,'72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  pg_catalog.jsonb_build_array(:'a518_item_excluded'::jsonb)) as a518_payload_excluded \gset
select pg_temp.a518_payload(1,'72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  pg_catalog.jsonb_build_array(:'a518_item_one'::jsonb,:'a518_item_one'::jsonb)) as a518_payload_duplicate \gset
select pg_temp.a518_payload(1,'72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  pg_catalog.jsonb_build_array(:'a518_item_one'::jsonb,:'a518_item_two'::jsonb)) as a518_payload_valid \gset
select pg_temp.a518_payload(1,'72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  pg_catalog.jsonb_build_array(:'a518_item_suppressed'::jsonb)) as a518_payload_suppressed \gset
reset role;

set local role provena_worker;
select private.settle_candidate_signal_evaluations(:'a518_payload_bad_score'::jsonb) as a518_bad_score \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_bad_coverage'::jsonb) as a518_bad_coverage \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_bad_policy'::jsonb) as a518_bad_policy \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_bad_generation'::jsonb) as a518_bad_generation \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_excluded'::jsonb) as a518_excluded \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_duplicate'::jsonb) as a518_duplicate \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_valid'::jsonb) as a518_settled \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_valid'::jsonb) as a518_replayed \gset
select private.settle_candidate_signal_evaluations(:'a518_payload_suppressed'::jsonb) as a518_suppressed \gset
select private.load_candidate_signal_inputs(pg_temp.a518_id(40),1,null,50,true,pg_temp.a518_id(50)) as a518_after \gset
reset role;

select is(:'a518_bad_score'::jsonb->>'outcome','invalid_input','a score that disagrees with the policy is refused');
select is(:'a518_bad_coverage'::jsonb->>'outcome','invalid_input','coverage that disagrees with the flags is refused');
select is(:'a518_bad_policy'::jsonb->>'outcome','policy_unavailable','a stale policy checksum is refused');
select is(:'a518_bad_generation'::jsonb->>'outcome','stale','a different Run generation settles nothing');
select is(:'a518_excluded'::jsonb->>'outcome','invalid_input','an excluded result cannot carry signals');
select is(:'a518_duplicate'::jsonb->>'outcome','invalid_input','a result appears at most once in a chunk');
select is(:'a518_settled'::jsonb,
  '{"schemaVersion":1,"outcome":"settled","insertedCount":2,"replayedCount":0,"skippedCount":0}'::jsonb,
  'a valid chunk inserts one evaluation per result');
select is(:'a518_replayed'::jsonb->>'replayedCount','2','a replay writes nothing');
select is(:'a518_suppressed'::jsonb->>'skippedCount','1','a currently suppressed Person is skipped at settlement');
select ok((select receptivity_score=90 and signal_coverage_bp=9444 and as_of_date_utc=date '2026-09-11'
    and signal_policy_id='candidate-signals-2026-09-12-v2'
    and signals_json#>>'{flags,employer_layoff_event}'='met'
    and person_id=pg_temp.a518_id(1002) and profile_snapshot_id=pg_temp.a518_id(1102)
  from app.candidate_signal_evaluations where sourcing_run_result_id=pg_temp.a518_id(1202)),
  'the stored evaluation pins its policy, as-of date, Person and snapshot');
select is((select pg_catalog.count(*)::integer from app.candidate_signal_evaluations
  where sourcing_run_id=pg_temp.a518_id(40)),2,'no evaluation exists for the suppressed Person');
select ok(pg_catalog.jsonb_array_length(:'a518_after'::jsonb->'items')=0
    and :'a518_after'::jsonb->'nextAfterResultId'='null'::jsonb,
  'evaluated results are not read again under the same policy');

set local role provena_migrator;
select throws_ok($sql$update app.candidate_signal_evaluations set receptivity_score=1
  where sourcing_run_id='77180000-0000-4000-8000-000000000040'$sql$,
  '55000',null,'signal evaluations are immutable');
select throws_ok(format($sql$insert into app.candidate_signal_evaluations(sourcing_run_result_id,
    sourcing_run_id,person_id,profile_snapshot_id,signal_policy_id,policy_checksum,signals_schema_version,
    as_of_date_utc,signals_json,receptivity_score,signal_coverage_bp,inputs_json,correlation_id)
  values('77180000-0000-4000-8000-000000001204','77180000-0000-4000-8000-000000000040',
    '77180000-0000-4000-8000-000000001004','77180000-0000-4000-8000-000000001104',
    'candidate-signals-2026-09-11-v1',repeat('1',64),1,date '2026-09-11',%L::jsonb,25,1,
    '{"schemaVersion":1,"employerFacts":"loaded","companyEvents":"loaded","retrievalFlags":"loaded"}',
    '77180000-0000-4000-8000-000000000050')$sql$,
    pg_temp.a518_signals(array[]::text[],array[]::text[])),
  '23514',null,'the table refuses coverage that disagrees with the stored flags');
reset role;

set local role provena_web;
select private.load_sourcing_run_results_page(pg_temp.a518_id(10),pg_temp.a518_id(1),pg_temp.a518_id(30),
  pg_temp.a518_id(40),1,'fit') as a518_fit \gset
select private.load_sourcing_run_results_page(pg_temp.a518_id(10),pg_temp.a518_id(1),pg_temp.a518_id(30),
  pg_temp.a518_id(40),1,'receptivity') as a518_receptivity \gset
select private.load_sourcing_run_results_page(pg_temp.a518_id(10),pg_temp.a518_id(1),pg_temp.a518_id(30),
  pg_temp.a518_id(40),1,'quadrant') as a518_quadrant \gset
select private.load_sourcing_run_results_page(pg_temp.a518_id(10),pg_temp.a518_id(1),pg_temp.a518_id(30),
  pg_temp.a518_id(40),1,'random') as a518_bad_sort \gset
select private.load_sourcing_run_results_page(pg_temp.a518_id(10),pg_temp.a518_id(999),pg_temp.a518_id(30),
  pg_temp.a518_id(40),1,'fit') as a518_forged \gset
reset role;

create function pg_temp.a518_order(p_page jsonb)
returns text[] language sql immutable as $function$
  select pg_catalog.array_agg(pg_catalog.right(row_value->>'id',4) order by ordinality)
  from pg_catalog.jsonb_array_elements(p_page#>'{page,rows}') with ordinality entry(row_value,ordinality)
$function$;

select is(pg_temp.a518_order(:'a518_fit'::jsonb),array['1201','1202','1204','1203'],
  'fit order keeps the existing tier grouping');
select is(pg_temp.a518_order(:'a518_receptivity'::jsonb),array['1202','1201','1204','1203'],
  'receptivity order ranks computed signals first by score');
select is(pg_temp.a518_order(:'a518_quadrant'::jsonb),array['1201','1202','1204','1203'],
  'quadrant order places strong fit likely to move first');
select is(:'a518_quadrant'::jsonb#>>'{page,sort}','quadrant','the page names its sort');
select is(:'a518_bad_sort'::jsonb->>'outcome','not_found','an unknown sort reads nothing');
select is(:'a518_forged'::jsonb->>'outcome','forbidden','a forged Member pair reads nothing');
select ok((select row_value->>'quadrant'='strong_fit_likely_to_move'
      and row_value#>>'{signals,receptivityScore}'='65'
      and row_value#>>'{signals,signalCoverageBp}'='10000'
      and row_value#>>'{signals,policyId}'='candidate-signals-2026-09-12-v2'
      and row_value#>>'{signals,flags,between_jobs}'='met'
      and row_value#>>'{signals,inputs,employerFacts}'='incomplete'
      and row_value#>'{evaluation,needsEnrichedEvidence}'='false'::jsonb
    from pg_catalog.jsonb_array_elements(:'a518_fit'::jsonb#>'{page,rows}') row_value
    where row_value->>'id'=pg_temp.a518_id(1201)::text),
  'a tier-one row carries its signals and quadrant');
select ok((select row_value->>'quadrant'='weaker_fit_likely_to_move'
      and row_value#>'{evaluation,needsEnrichedEvidence}'='true'::jsonb
    from pg_catalog.jsonb_array_elements(:'a518_fit'::jsonb#>'{page,rows}') row_value
    where row_value->>'id'=pg_temp.a518_id(1202)::text),
  'a weaker fit likely to move shows its enriched-evidence need');
select ok((select pg_catalog.bool_and(row_value->'signals'='null'::jsonb and row_value->>'quadrant'='unscored')
    from pg_catalog.jsonb_array_elements(:'a518_fit'::jsonb#>'{page,rows}') row_value
    where row_value->>'id' in(pg_temp.a518_id(1203)::text,pg_temp.a518_id(1204)::text)),
  'excluded and not-yet-computed rows stay unscored without signals');
select is(:'a518_fit'::jsonb#>'{page,summary}',
  '{"aggregatePoolSize":null,"routePools":[{"ordinal":0,"kind":"filtered","intent":null,"totalCount":null,"estimatedTotalCount":null,"release":null}],"candidateCount":4,"enrichedProfileCount":0,"evaluatedCount":2,"stage2ScoredCount":0,"stage1MedianEvidenceCoverage":"0.3000","stage2MedianEvidenceCoverage":null,"needsEnrichedEvidenceCount":1,"signalsComputedCount":2,"medianSignalCoverageBp":9444,"quadrantCounts":{"strong_fit_likely_to_move":1,"strong_fit_less_likely":0,"weaker_fit_likely_to_move":1,"weaker_fit_less_likely":0,"unscored":2}}'::jsonb,
  'the summary counts the whole Run independently of the page');

select * from finish();
rollback;
