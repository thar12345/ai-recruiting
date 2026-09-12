-- A5-19 employer facts cache, fenced company calls and attributed company events.
-- Synthetic identifiers only; no provider or network operation is performed.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a519_id(n integer)
returns uuid language sql immutable as $function$
  select ('78000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

create function pg_temp.a519_employment(p_company_id bigint,p_end_date text)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'companyProviderId',pg_catalog.jsonb_build_object('availability','present',
      'sourceFieldId','employment.current.0.company_provider_id','truncation',null,'value',p_company_id),
    'endDate',case when p_end_date is null
      then pg_catalog.jsonb_build_object('availability','absent','sourceFieldId','employment.past.0.end_date','truncation',null,'value',null)
      else pg_catalog.jsonb_build_object('availability','present','sourceFieldId','employment.past.0.end_date','truncation',null,'value',p_end_date) end)
$function$;

create function pg_temp.a519_search_fact(p_company_id bigint,p_acquisition text)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('providerCompanyId',p_company_id,'companyName','Synthetic Employer '||p_company_id,
    'headcountTotal',120,'headcountGrowth1mBp',null,'headcountGrowth3mBp',-250,'headcountGrowth6mBp',-1200,
    'headcountGrowth12mBp',null,'lastFundingRoundType','series_b','lastFundraiseOn','2023-04-01',
    'acquisitionStatus',p_acquisition)
$function$;

create function pg_temp.a519_person_fields() returns jsonb language sql immutable as $function$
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
    (20,'contact.personal_emails.status')) fields(ordinal,field)
$function$;

-- One shared probe settlement for the leased observation, with both company tiers
-- proven exactly as the selected account's inventory granted them on 2026-09-11.
create function pg_temp.a519_probe_bundle(p_lease jsonb) returns jsonb language sql immutable as $function$
  with facts as (select p_lease->'startedAt' as observed,
    pg_catalog.to_jsonb(private.enrichment_timestamp((p_lease->>'startedAt')::timestamptz+interval '15 minutes')) as expires),
  endpoints as (select pg_catalog.jsonb_build_object(
    'search',pg_catalog.jsonb_build_object('capability','search','path','/person/search','access','granted',
      'effectiveRateLimitRpm',30,'fields',pg_temp.a519_person_fields()),
    'profileEnrich',pg_catalog.jsonb_build_object('capability','profile_enrich','path','/person/enrich','access','granted',
      'effectiveRateLimitRpm',20,'fields',pg_temp.a519_person_fields()),
    'contactEnrichment',pg_catalog.jsonb_build_object('capability','contact_enrichment','path','/person/contact/enrich',
      'access','granted','effectiveRateLimitRpm',10,'fields',pg_temp.a519_person_fields())) as value)
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'accountObservation',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',facts.observed,'expiresAt',facts.expires,'globalStatus','connected','globalErrorCode',null,
      'creditsRemaining',100,'tokenLimitRpm',null,'endpoints',endpoints.value,'retryAfterMs',null,'billingEvidence',null),
    'searchAdmissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'mappingContractId','crust-person-search-2025-11-01.strategy-filters-v1','observedAt',facts.observed,
      'expiresAt',facts.expires,'endpointGranted',true,'selectedResponseFields','["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb,
      'creditsRemaining',100,'effectiveRateLimitRpm',30,'tokenLimitRpm',null),
    'profileAdmissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',facts.observed,'expiresAt',facts.expires,'endpointGranted',true,'fields',pg_temp.a519_person_fields(),
      'creditsRemaining',100,'effectiveRateLimitRpm',20,'tokenLimitRpm',null),
    'contactObservation',pg_catalog.jsonb_build_object('schemaVersion',1,'observedAt',facts.observed,
      'status','connected','errorCode',null,'admissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,
        'observedAt',facts.observed,'expiresAt',facts.expires,'endpointGranted',true,'personalEmailGranted',true,
        'personalEmailStatusGranted',true,'creditsRemaining',100,'effectiveRateLimitRpm',10,'tokenLimitRpm',null),
      'observedAccess',pg_catalog.jsonb_build_object('personalEmailGranted',true,'personalEmailStatusGranted',true,
        'effectiveRateLimitRpm',10,'tokenLimitRpm',null),'creditsRemaining',100,'retryAfterMs',null,'billingEvidence',null),
    'employerFactsAdmissionProof',pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',facts.observed,'expiresAt',facts.expires,'creditsRemaining',100,'tokenLimitRpm',null,
      'search',pg_catalog.jsonb_build_object('endpointGranted',true,'effectiveRateLimitRpm',30,'responseFields',
        '["companies.crustdata_company_id","companies.basic_info.name","companies.headcount.total","companies.headcount.growth_percent.1m","companies.headcount.growth_percent.3m","companies.headcount.growth_percent.6m","companies.headcount.growth_percent.12m","companies.funding.last_round_type","companies.funding.last_fundraise_date","companies.revenue.acquisition_status"]'::jsonb),
      'enrich',pg_catalog.jsonb_build_object('endpointGranted',true,'effectiveRateLimitRpm',15,'responseFields',
        '["crustdata_company_id","basic_info.name","headcount.total","headcount.growth_percent","funding.last_round_type","funding.last_fundraise_date","funding.milestones.round_type","funding.milestones.funding_date","funding.milestones.date","funding.milestones.amount_usd","funding.milestones.is_fund","revenue.acquisition_status","hiring.openings_count","hiring.openings_growth_percent","news.article_title","news.article_publish_date"]'::jsonb)))
  from facts,endpoints
$function$;

set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions
  where revision='20260911140000' and minimum_runtime_revision='20260908022000'),
  'A5-19 preserves the additive runtime floor');
select ok(exists(select 1 from app.schema_revisions
  where revision='20260911161000' and minimum_runtime_revision='20260908022000'),
  'the A5-19 live-shape revision keeps the same runtime floor');
select ok(not exists(select 1 from pg_catalog.unnest(array[
    'private.employer_facts_admission_proof(jsonb,text,timestamp with time zone)',
    'private.employer_facts_admission_proof_is_valid(jsonb)']) f(signature)
  cross join pg_catalog.unnest(array['anon','authenticated','provena_web','provena_worker','provena_backup']) r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,f.signature,'EXECUTE')),
  'the company proof readers remain internal helpers');
select ok(exists(select 1 from pg_catalog.pg_attribute
    where attrelid='app.employer_facts'::regclass and attname='job_openings_growth_12m_bp' and not attisdropped)
  and not exists(select 1 from pg_catalog.pg_attribute
    where attrelid='app.employer_facts'::regclass and attname='job_openings_growth_6m_bp' and not attisdropped),
  'openings growth is stored for the quarter and year windows the provider reports');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app' and relation_row.relkind='r' and relation_row.relrowsecurity
    and relation_row.relname in('employer_facts','employer_fact_requests','company_events')),
  3,'all A5-19 tables exist with row level security');

select ok(not exists(select 1
  from pg_catalog.unnest(array['employer_facts','employer_fact_requests','company_events']) table_name
  cross join pg_catalog.unnest(array['public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker']) caller(role_name)
  where pg_catalog.has_table_privilege(caller.role_name,'app.'||table_name,'SELECT,INSERT,UPDATE,DELETE')),
  'no runtime role reads or writes the employer facts or company events tables directly');
select ok(pg_catalog.has_table_privilege('provena_backup','app.employer_facts','SELECT')
  and pg_catalog.has_table_privilege('provena_backup','app.employer_fact_requests','SELECT')
  and pg_catalog.has_table_privilege('provena_backup','app.company_events','SELECT'),
  'backup can export all three tables');

select ok(pg_catalog.has_function_privilege('provena_worker','private.admit_employer_fact_call(uuid,bigint,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.settle_employer_fact_call(uuid,uuid,jsonb)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.register_employer_fact_requests(uuid,bigint,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.ingest_company_events(text,jsonb,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.admit_employer_fact_call(uuid,bigint,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.ingest_company_events(text,jsonb,uuid)','EXECUTE'),
  'only the worker enters the paid employer-facts fence and the unattended feed');
select ok(pg_catalog.has_function_privilege('provena_web','private.import_company_events(uuid,uuid,text,jsonb,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.load_company_events(uuid,uuid,integer)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.load_sourcing_run_employer_facts_summary(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.import_company_events(uuid,uuid,text,jsonb,uuid)','EXECUTE'),
  'the Member import and reads are web-only');
select ok(not exists(select 1
  from pg_catalog.unnest(array['public','anon','authenticated','provena_web','provena_worker']) caller(role_name)
  where pg_catalog.has_function_privilege(caller.role_name,'private.list_sourcing_run_employers(uuid)','EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,'private.insert_company_events(text,jsonb,uuid,uuid)','EXECUTE')),
  'the employer list and shared event insert remain internal helpers');

select ok(private.employer_fact_observation_is_valid('search',pg_temp.a519_search_fact(1,null)),
  'a closed search-tier observation validates');
select ok(not private.employer_fact_observation_is_valid('search',
    pg_temp.a519_search_fact(1,null)||'{"employeeReviews":[]}'::jsonb),
  'employee reviews are not part of the observation contract');
select ok(not private.employer_fact_observation_is_valid('enrich',pg_temp.a519_search_fact(1,null)||
    '{"fundingRounds":[{"roundType":"seed","announcedOn":"2021-02-30","amountUsd":1}],"jobOpeningsCount":null,"jobOpeningsGrowth3mBp":null,"jobOpeningsGrowth12mBp":null,"newsTitles":null}'::jsonb),
  'an impossible funding date is refused');
select ok(not private.employer_fact_observation_is_valid('enrich',pg_temp.a519_search_fact(1,null)||
    pg_catalog.jsonb_build_object('fundingRounds',null,'jobOpeningsCount',null,'jobOpeningsGrowth3mBp',null,
      'jobOpeningsGrowth12mBp',null,
      'newsTitles',(select pg_catalog.jsonb_agg('Headline '||n) from pg_catalog.generate_series(1,11) series(n)))),
  'news is bounded to ten headlines');
select ok(private.employer_fact_observation_is_valid('enrich',pg_temp.a519_search_fact(1,'acquired')||
    '{"fundingRounds":[{"roundType":"non_equity_assistance","announcedOn":"2016-06-01","amountUsd":null}],"jobOpeningsCount":11,"jobOpeningsGrowth3mBp":-4500,"jobOpeningsGrowth12mBp":0,"newsTitles":["Synthetic headline"]}'::jsonb),
  'an enrich observation carries the quarter and year openings windows the provider reports');
select ok(not private.employer_fact_observation_is_valid('enrich',pg_temp.a519_search_fact(1,null)||
    '{"fundingRounds":null,"jobOpeningsCount":11,"jobOpeningsGrowth6mBp":-4500,"newsTitles":null}'::jsonb),
  'a six-month openings window the provider never reports is refused');

reset role;
insert into auth.users(id) values(pg_temp.a519_id(1));
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a519_id(10),pg_temp.a519_id(1),'a519@example.test','A5-19 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a519_id(20),'A5-19 Company','a519-company','UTC',pg_temp.a519_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.a519_id(30),pg_temp.a519_id(20),'A5-19 Role','active','UTC',pg_temp.a519_id(10));
insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id,started_at)
values(pg_temp.a519_id(40),pg_temp.a519_id(30),1,'crust_search',pg_temp.a519_id(41),pg_temp.a519_id(42),
  pg_temp.a519_id(43),100,'running',pg_temp.a519_id(10),now());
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
  pg_temp.a519_id(44),pg_temp.a519_id(40),pg_temp.a519_id(30),pg_temp.a519_id(20),pg_temp.a519_id(45),
  pg_temp.a519_id(41),pg_temp.a519_id(46),repeat('a',64),repeat('b',64),0,
  pg_temp.a519_id(47),pg_temp.a519_id(42),repeat('c',64),0,
  pg_temp.a519_id(48),pg_temp.a519_id(43),repeat('d',64),0,
  pg_temp.a519_id(10),pg_catalog.gen_random_uuid(),1,1,1,1,1,1,current_date,
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-09-v1',17600,3000,3000,0,1,1,17600,17600
);

-- Companies 101..117 employ one eligible Person each; 101 employs three; 200 is a
-- past employer for a Person between jobs; 300 belongs only to an excluded result.
insert into app.people(id,full_name)
select pg_temp.a519_id(1000+n),'A5-19 Synthetic Person '||n from pg_catalog.generate_series(1,21) series(n);
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope)
select pg_temp.a519_id(1100+n),pg_temp.a519_id(1000+n),1,'A5-19 Synthetic Person '||n,
  case
    when n<=17 then pg_catalog.jsonb_build_object('currentEmployment',
      pg_catalog.jsonb_build_array(pg_temp.a519_employment(100+n,null)),'pastEmployment','[]'::jsonb)
    when n in(18,19) then pg_catalog.jsonb_build_object('currentEmployment',
      pg_catalog.jsonb_build_array(pg_temp.a519_employment(101,null)),'pastEmployment','[]'::jsonb)
    when n=20 then pg_catalog.jsonb_build_object('currentEmployment','[]'::jsonb,'pastEmployment',
      pg_catalog.jsonb_build_array(pg_temp.a519_employment(250,'2019-01'),pg_temp.a519_employment(200,'2026-07')))
    else pg_catalog.jsonb_build_object('currentEmployment',
      pg_catalog.jsonb_build_array(pg_temp.a519_employment(300,null)),'pastEmployment','[]'::jsonb)
  end,pg_catalog.lpad(n::text,64,'0'),now(),'search'
from pg_catalog.generate_series(1,21) series(n);
insert into app.sourcing_run_results(id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,exclusion_reason,review_disposition)
select pg_temp.a519_id(1200+n),pg_temp.a519_id(40),pg_temp.a519_id(30),pg_temp.a519_id(41),
  pg_temp.a519_id(1000+n),case when n<=20 then pg_temp.a519_id(1300+n) end,pg_temp.a519_id(1100+n),n,true,
  case when n<=20 then 'eligible' else 'suppressed' end,
  case when n<=20 then null else 'company_suppressed' end,
  case when n<=20 then 'pending' else 'not_reviewable' end
from pg_catalog.generate_series(1,21) series(n);

-- A fresh cached fact for company 102 makes its lookup free for thirty days.
insert into app.employer_facts(provider_company_id,company_name,acquisition_status,last_funding_round_type,
  search_observed_at,search_response_checksum,last_attempt_id)
values(102,'Cached Employer','not_acquired','seed',now()-interval '2 days',repeat('9',64),pg_temp.a519_id(49));

reset role;
reset session_replication_role;
set local role provena_migrator;

select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(provider_company_id,result_count,employer_rank,search_cached)
    order by employer_rank) from private.list_sourcing_run_employers(pg_temp.a519_id(40)))->0,
  '[101,3,1,false]'::jsonb,'the employer shared by the most eligible results ranks first');
select ok((select search_cached from private.list_sourcing_run_employers(pg_temp.a519_id(40)) where provider_company_id=102),
  'a fact observed within thirty days is cached');
select ok(exists(select 1 from private.list_sourcing_run_employers(pg_temp.a519_id(40)) where provider_company_id=200)
  and not exists(select 1 from private.list_sourcing_run_employers(pg_temp.a519_id(40)) where provider_company_id in(250,300)),
  'a Person between jobs contributes the most recently ended employer and excluded results contribute nothing');
select is((select pg_catalog.count(*)::integer from private.list_sourcing_run_employers(pg_temp.a519_id(40))),18,
  'eighteen distinct eligible employers are listed');

reset role;
set local role provena_worker;
select private.register_employer_fact_requests(pg_temp.a519_id(40),2,pg_temp.a519_id(50)) as a519_stale \gset
select private.register_employer_fact_requests(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_registered \gset
select private.register_employer_fact_requests(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_replayed \gset
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_no_connection \gset
reset role;

select is(:'a519_stale'::jsonb->>'outcome','stale','a different Run generation registers nothing');
select is(:'a519_registered'::jsonb->>'outcome','registered','the exact Run generation registers its employers');
select is(:'a519_registered'::jsonb->'counts',
  '{"employerCount":18,"factsLoadedCount":1,"cachedCount":1,"pendingCount":17,"notFoundCount":0,"failedCount":0,"skippedBudgetCount":0,"enrichRequestedCount":0,"enrichLoadedCount":0}'::jsonb,
  'registration records cached and pending employers');
select is(:'a519_replayed'::jsonb->>'outcome','replayed','registration replays without duplicating requests');
select is(:'a519_no_connection'::jsonb->>'outcome','capability_unavailable',
  'no account proof means no paid company call is admitted');
select ok(not exists(select 1 from app.sourcing_provider_attempts where work_kind='employer_facts'),
  'a refused admission writes no attempt');

set local role provena_migrator;
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,capabilities_json,config_json)
values(pg_temp.a519_id(60),'crust','global','global','Synthetic employer facts proof','connected',pg_catalog.transaction_timestamp(),'{}',
 pg_catalog.jsonb_build_object('sourcingSearchAdmissionV1',pg_catalog.jsonb_build_object(
 'schemaVersion',1,'apiVersion','2025-11-01','mappingContractId','crust-person-search-2025-11-01.strategy-filters-v1',
 'observedAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()-interval '1 second'),
 'expiresAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()+interval '10 minutes'),
 'endpointGranted',true,'creditsRemaining',100,'effectiveRateLimitRpm',30,'tokenLimitRpm',null,
 'selectedResponseFields','["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb)));
reset role;

-- A fresh person Search proof alone never admits a company call.
set local role provena_worker;
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_person_proof_only \gset
reset role;
select is(:'a519_person_proof_only'::jsonb->>'outcome','capability_unavailable',
  'a person Search admission proof cannot admit a company call');
select ok(not exists(select 1 from app.sourcing_provider_attempts where work_kind='employer_facts'),
  'the refused company admission writes no attempt');

-- The shared capability probe records the company proof beside the person proofs.
set local role provena_migrator;
select private.enrichment_timestamp(pg_catalog.clock_timestamp()) as a519_requested_at \gset
reset role;
set local role provena_worker;
select private.reserve_crust_capability_probe(pg_temp.a519_id(80),pg_temp.a519_id(81),:'a519_requested_at') as a519_reserved \gset
reset role;
select is(:'a519_reserved'::jsonb->>'outcome','admitted','the shared capability probe leases the existing connection');

set local role provena_migrator;
select pg_temp.a519_probe_bundle(:'a519_reserved'::jsonb->'lease') as a519_bundle \gset
select ok(private.crust_capability_discovery_observation_valid(:'a519_bundle'::jsonb),
  'a probe settlement carrying the company proof validates');
select ok(private.crust_capability_discovery_observation_valid(:'a519_bundle'::jsonb-'employerFactsAdmissionProof'),
  'a probe settlement without a company proof still validates');
select ok(not private.crust_capability_discovery_observation_valid(pg_catalog.jsonb_set(:'a519_bundle'::jsonb,
    '{employerFactsAdmissionProof,creditsRemaining}','99')),
  'a company proof that disagrees with its account observation fails closed');
select ok(not private.crust_capability_discovery_observation_valid(pg_catalog.jsonb_set(pg_catalog.jsonb_set(
    :'a519_bundle'::jsonb,'{employerFactsAdmissionProof,search}','null'),'{employerFactsAdmissionProof,enrich}','null')),
  'a company proof with no proven tier fails closed');
select ok(not private.employer_facts_admission_proof_is_valid(pg_catalog.jsonb_set(
    :'a519_bundle'::jsonb->'employerFactsAdmissionProof','{enrich,effectiveRateLimitRpm}','10')),
  'an Enrich rate below the fixed call spacing is not a grant');
select ok(not private.employer_facts_admission_proof_is_valid(pg_catalog.jsonb_set(
    :'a519_bundle'::jsonb->'employerFactsAdmissionProof','{search,responseFields}','["companies.crustdata_company_id"]')),
  'a Search grant missing a field the adapter reads is not a grant');
select ok(private.employer_facts_admission_proof(pg_catalog.jsonb_set(
      :'a519_bundle'::jsonb->'employerFactsAdmissionProof','{enrich}','null'),'enrich',pg_catalog.clock_timestamp()) is null
  and private.employer_facts_admission_proof(pg_catalog.jsonb_set(
      :'a519_bundle'::jsonb->'employerFactsAdmissionProof','{enrich}','null'),'search',pg_catalog.clock_timestamp()) is not null,
  'an ungranted Enrich tier refuses Enrich without refusing Search');
select ok(private.employer_facts_admission_proof(:'a519_bundle'::jsonb->'employerFactsAdmissionProof','search',
    pg_catalog.clock_timestamp()+interval '16 minutes') is null,
  'an expired company proof admits nothing');
reset role;

set local role provena_worker;
select private.record_crust_capability_probe((:'a519_reserved'::jsonb#>>'{lease,connectionId}')::uuid,
  pg_temp.a519_id(80),pg_temp.a519_id(81),:'a519_bundle'::jsonb) as a519_recorded \gset
select private.record_crust_capability_probe((:'a519_reserved'::jsonb#>>'{lease,connectionId}')::uuid,
  pg_temp.a519_id(80),pg_temp.a519_id(81),:'a519_bundle'::jsonb) as a519_recorded_replay \gset
select private.record_crust_capability_probe((:'a519_reserved'::jsonb#>>'{lease,connectionId}')::uuid,
  pg_temp.a519_id(80),pg_temp.a519_id(81),:'a519_bundle'::jsonb-'employerFactsAdmissionProof') as a519_recorded_without \gset
reset role;
select is(:'a519_recorded'::jsonb->>'outcome','recorded','the shared probe records the company proof');
select is(:'a519_recorded_replay'::jsonb->>'outcome','recorded','an exact replay including the company proof is idempotent');
select is(:'a519_recorded_without'::jsonb->>'outcome','stale',
  'the settled lease refuses the same evidence once its company proof is removed');
-- The proof readers are internal helpers, so only the migration owner calls them here.
set local role provena_migrator;
select ok((select config_json->'employerFactsAdmissionV1'=(:'a519_bundle'::jsonb->'employerFactsAdmissionProof')
    and private.employer_facts_admission_proof(config_json->'employerFactsAdmissionV1','search',pg_catalog.clock_timestamp()) is not null
    and private.employer_facts_admission_proof(config_json->'employerFactsAdmissionV1','enrich',pg_catalog.clock_timestamp()) is not null
    from app.provider_connections where id=pg_temp.a519_id(60)),
  'both company tiers are stored on the same connection and consumable while fresh');
reset role;

set local role provena_worker;
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_first_call \gset
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_while_calling \gset
reset role;

select is(:'a519_first_call'::jsonb->>'outcome','calling','a fresh proof admits one company call');
select is(:'a519_first_call'::jsonb->>'tier','search','Company Search runs before Enrich');
select is(:'a519_first_call'::jsonb->'providerCompanyIds',
  '[101,103,104,105,106,107,108,109,110,111,112,113,114,115,116]'::jsonb,
  'the first search chunk is the fifteen highest-ranked uncached employers');
select is((:'a519_first_call'::jsonb->>'maxCreditsMilli')::integer,450,'the chunk reserves 30 milli-credits per company');
select ok((select state='calling' and endpoint='company' and work_kind='employer_facts' and request_cardinality=15
    and possible_dispatch_at is not null from app.sourcing_provider_attempts
  where id=(:'a519_first_call'::jsonb->>'attemptId')::uuid),
  'the calling transition is committed before any HTTP request');
select ok((select permit_id is not null from app.sourcing_endpoint_call_gates where endpoint='company'),
  'the company endpoint permit is held for the call');
select is(:'a519_while_calling'::jsonb->>'outcome','wait','a second admission waits instead of dispatching again');

set local role provena_worker;
select private.settle_employer_fact_call((:'a519_first_call'::jsonb->>'attemptId')::uuid,pg_temp.a519_id(999),
  '{"outcome":"accepted","dispatched":true,"errorCode":null,"creditsUsedMilli":30,"providerRequestId":null,"retryAfterMs":null,"responseChecksum":"6666666666666666666666666666666666666666666666666666666666666666","observations":[]}'::jsonb)
  as a519_wrong_claim \gset
select private.settle_employer_fact_call((:'a519_first_call'::jsonb->>'attemptId')::uuid,
  (:'a519_first_call'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode',null,'creditsUsedMilli',60,
    'providerRequestId','synthetic-request-1','retryAfterMs',null,'responseChecksum',repeat('7',64),
    'observations',pg_catalog.jsonb_build_array(pg_temp.a519_search_fact(101,null),pg_temp.a519_search_fact(103,'acquired'))))
  as a519_settled \gset
select private.settle_employer_fact_call((:'a519_first_call'::jsonb->>'attemptId')::uuid,
  (:'a519_first_call'::jsonb->>'claimToken')::uuid,
  '{"outcome":"accepted","dispatched":true,"errorCode":null,"creditsUsedMilli":60,"providerRequestId":null,"retryAfterMs":null,"responseChecksum":"7777777777777777777777777777777777777777777777777777777777777777","observations":[]}'::jsonb)
  as a519_settle_replay \gset
reset role;

select is(:'a519_wrong_claim'::jsonb->>'outcome','stale','a wrong claim token cannot settle the call');
select is(:'a519_settled'::jsonb->>'attemptState','succeeded','an accepted response settles the attempt');
select is(:'a519_settle_replay'::jsonb->>'outcome','already_settled','settlement is not applied twice');
select is((select pg_catalog.jsonb_object_agg(state,total) from (select state,pg_catalog.count(*) as total
    from app.employer_fact_requests where attempt_id=(:'a519_first_call'::jsonb->>'attemptId')::uuid group by state) grouped),
  '{"loaded":2,"not_found":13}'::jsonb,'returned companies load and requested but absent companies are not found');
select ok((select headcount_growth_6m_bp=-1200 and acquisition_status is null and search_observed_at is not null
    and enrich_observed_at is null and funding_rounds_json is null from app.employer_facts where provider_company_id=101),
  'search-tier facts persist with unobserved values left null');
select ok((select usage_outcome='known' and credits_used_milli=60 and provider_request_id='synthetic-request-1'
    from app.sourcing_provider_attempts where id=(:'a519_first_call'::jsonb->>'attemptId')::uuid),
  'measured usage and private request identity are retained');
select ok((select permit_id is null from app.sourcing_endpoint_call_gates where endpoint='company')
    and (select status='completed' from app.idempotency_records where scope='provider_effect:crust'
      and idempotency_key='v1|employer_facts|'||(:'a519_first_call'::jsonb->>'attemptId')),
  'settlement releases the permit and completes the provider effect');

-- The next chunk is dispatched, then its lease expires without settlement.
set local role provena_migrator;
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='company';
reset role;
set local role provena_worker;
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_second_call \gset
reset role;
select is(:'a519_second_call'::jsonb->'providerCompanyIds','[117,200]'::jsonb,'the remaining uncached employers form the second chunk');

set local session_replication_role=replica;
set local role provena_migrator;
-- One clock reading keeps possible_dispatch_at >= created_at; separate
-- clock_timestamp() calls are evaluated in column order and can invert.
update app.sourcing_provider_attempts
  set (created_at,possible_dispatch_at,lease_expires_at)=(
    select instant.value-interval '3 minutes',instant.value-interval '3 minutes',
      instant.value-interval '1 second'
    from (select pg_catalog.clock_timestamp() as value) instant)
  where id=(:'a519_second_call'::jsonb->>'attemptId')::uuid;
reset role;
reset session_replication_role;
set local role provena_migrator;
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='company';
reset role;

set local role provena_worker;
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_enrich_call \gset
select private.settle_employer_fact_call((:'a519_second_call'::jsonb->>'attemptId')::uuid,
  (:'a519_second_call'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode',null,'creditsUsedMilli',30,
    'providerRequestId',null,'retryAfterMs',null,'responseChecksum',repeat('8',64),
    'observations',pg_catalog.jsonb_build_array(pg_temp.a519_search_fact(117,null)))) as a519_late \gset
reset role;

select ok((select state='unknown' and error_code='provider_call_ambiguous' and usage_outcome='unknown'
    from app.sourcing_provider_attempts where id=(:'a519_second_call'::jsonb->>'attemptId')::uuid),
  'an expired possible dispatch becomes terminal unknown');
select is((select pg_catalog.array_agg(state order by provider_company_id) from app.employer_fact_requests
    where attempt_id=(:'a519_second_call'::jsonb->>'attemptId')::uuid),array['unknown','unknown'],
  'its employers are never offered for another dispatch');
select is(:'a519_late'::jsonb->>'outcome','already_settled','a late response cannot rewrite the unknown attempt');
select is(:'a519_enrich_call'::jsonb->>'tier','enrich','employers missing acquisition or funding facts move to Enrich');
select is(:'a519_enrich_call'::jsonb->'providerCompanyIds','[101]'::jsonb,
  'Enrich takes one call per employer in rank order');
select is((:'a519_enrich_call'::jsonb->>'maxCreditsMilli')::integer,2000,'an Enrich call reserves two credits');
select ok(not exists(select 1 from app.employer_fact_requests where sourcing_run_id=pg_temp.a519_id(40)
    and tier='enrich' and provider_company_id in(102,103)),
  'employers whose acquisition and funding facts are already known are not enriched');

set local role provena_worker;
select private.settle_employer_fact_call((:'a519_enrich_call'::jsonb->>'attemptId')::uuid,
  (:'a519_enrich_call'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode',null,'creditsUsedMilli',2000,
    'providerRequestId',null,'retryAfterMs',1500,'responseChecksum',repeat('a',64),
    'observations',pg_catalog.jsonb_build_array(pg_temp.a519_search_fact(999,'acquired')||
      '{"fundingRounds":[],"jobOpeningsCount":4,"jobOpeningsGrowth3mBp":-5000,"jobOpeningsGrowth12mBp":null,"newsTitles":["Synthetic headline"]}'::jsonb)))
  as a519_unrequested \gset
reset role;
select is(:'a519_unrequested'::jsonb->>'attemptState','refused',
  'an observation for a company that was not requested is refused as malformed');
select ok((select state='failed' and error_code='provider_response_malformed' from app.employer_fact_requests
    where attempt_id=(:'a519_enrich_call'::jsonb->>'attemptId')::uuid)
  and not exists(select 1 from app.employer_facts where provider_company_id=999),
  'no unrequested company fact is persisted');
select ok((select cooldown_until>pg_catalog.transaction_timestamp() from app.sourcing_endpoint_call_gates where endpoint='company'),
  'provider pacing evidence cools the company permit');

set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_run_jobs set employer_facts_maximum_milli_credits=2500 where sourcing_run_id=pg_temp.a519_id(40);
reset role;
reset session_replication_role;
set local role provena_migrator;
insert into app.employer_fact_requests(sourcing_run_id,generation,tier,provider_company_id,employer_rank,
  result_count,state,correlation_id)
values(pg_temp.a519_id(40),1,'enrich',117,17,1,'pending',pg_temp.a519_id(50));
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=null
  where endpoint='company';
update app.crust_token_rate_gate set cooldown_until=null where singleton;
reset role;
set local role provena_worker;
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_budget \gset
select private.admit_employer_fact_call(pg_temp.a519_id(40),1,pg_temp.a519_id(50)) as a519_complete \gset
reset role;
select is(:'a519_budget'::jsonb->>'outcome','budget_exhausted','the pinned Run ceiling stops further paid calls');
select ok(not exists(select 1 from app.employer_fact_requests where sourcing_run_id=pg_temp.a519_id(40) and state='pending')
  and exists(select 1 from app.employer_fact_requests where sourcing_run_id=pg_temp.a519_id(40) and state='skipped_budget'),
  'remaining pending employers are recorded as skipped by budget');
select is(:'a519_complete'::jsonb->>'outcome','complete','nothing remains to admit');

set local role provena_web;
select private.load_sourcing_run_employer_facts_summary(pg_temp.a519_id(10),pg_temp.a519_id(999),pg_temp.a519_id(30)) as a519_forged \gset
select private.load_sourcing_run_employer_facts_summary(pg_temp.a519_id(10),pg_temp.a519_id(1),pg_temp.a519_id(30)) as a519_summary \gset
reset role;
select is(:'a519_forged'::jsonb->>'outcome','forbidden','a forged Member pair reads nothing');
select is(:'a519_summary'::jsonb#>'{latestRun,counts,employerCount}','18'::jsonb,'the summary reads every registered employer');
select is(:'a519_summary'::jsonb#>'{latestRun,counts,factsLoadedCount}','3'::jsonb,
  'loaded and cached employers both count as facts loaded');

set local role provena_migrator;
select throws_ok($sql$insert into app.employer_facts(provider_company_id,funding_rounds_json,search_observed_at,
    search_response_checksum,last_attempt_id)
  values(4242,'[{"roundType":"seed","announcedOn":null,"amountUsd":null,"reviews":["x"]}]',now(),repeat('1',64),
    (select id from app.sourcing_provider_attempts where work_kind='employer_facts' limit 1))$sql$,
  '23514',null,'the facts table refuses list items outside the closed funding round shape');
select throws_ok($sql$insert into app.sourcing_provider_attempts(provider_connection_id,endpoint,work_kind,work_id,
    sourcing_run_id,generation,attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    claim_token,permit_id,lease_expires_at)
  values('78000000-0000-4000-8000-000000000060','company','sourcing_run','78000000-0000-4000-8000-000000000040',
    '78000000-0000-4000-8000-000000000040',1,1,'employer-facts-wrong-kind',repeat('0',64),1,30,
    gen_random_uuid(),gen_random_uuid(),now()+interval '1 minute')$sql$,
  '23514',null,'a person Search work kind cannot use the company endpoint');
reset role;

-- Company events: attributed, validated, idempotent and audited.
set local role provena_web;
select private.import_company_events(pg_temp.a519_id(10),pg_temp.a519_id(999),'layoffs_fyi',
  '[{"kind":"layoff","companyName":"Synthetic Layoff Co","companyDomain":null,"providerCompanyId":null,"eventDate":"2026-08-01","affectedCount":40,"affectedPercentBp":1000,"location":"New York City","sourceUrl":"https://example.test/news"}]',
  pg_temp.a519_id(70)) as a519_events_forged \gset
select private.import_company_events(pg_temp.a519_id(10),pg_temp.a519_id(1),'layoffs_fyi',
  '[{"kind":"layoff","companyName":"Synthetic Layoff Co","companyDomain":null,"providerCompanyId":null,"eventDate":"2026-08-01","affectedCount":40,"affectedPercentBp":1000,"location":"New York City","sourceUrl":"https://example.test/news"},
    {"kind":"layoff","companyName":"Bad Date Co","companyDomain":null,"providerCompanyId":null,"eventDate":"2026-13-01","affectedCount":null,"affectedPercentBp":null,"location":null,"sourceUrl":null},
    {"kind":"strike","companyName":"Bad Kind Co","companyDomain":null,"providerCompanyId":null,"eventDate":"2026-08-01","affectedCount":null,"affectedPercentBp":null,"location":null,"sourceUrl":"http://example.test"}]',
  pg_temp.a519_id(70)) as a519_events_invalid \gset
select private.import_company_events(pg_temp.a519_id(10),pg_temp.a519_id(1),'layoffs_fyi',
  '[{"kind":"layoff","companyName":"Synthetic  Layoff Co","companyDomain":"layoff.example","providerCompanyId":101,"eventDate":"2026-08-01","affectedCount":40,"affectedPercentBp":1000,"location":"New York City","sourceUrl":"https://example.test/news"},
    {"kind":"shutdown","companyName":"Synthetic Shutdown Co","companyDomain":null,"providerCompanyId":null,"eventDate":"2026-07-15","affectedCount":null,"affectedPercentBp":null,"location":null,"sourceUrl":null}]',
  pg_temp.a519_id(70)) as a519_events_imported \gset
select private.import_company_events(pg_temp.a519_id(10),pg_temp.a519_id(1),'layoffs_fyi',
  '[{"kind":"layoff","companyName":"Synthetic  Layoff Co","companyDomain":"layoff.example","providerCompanyId":101,"eventDate":"2026-08-01","affectedCount":40,"affectedPercentBp":1000,"location":"New York City","sourceUrl":"https://example.test/news"}]',
  pg_temp.a519_id(71)) as a519_events_duplicate \gset
select private.load_company_events(pg_temp.a519_id(10),pg_temp.a519_id(1),10) as a519_events_read \gset
reset role;

select is(:'a519_events_forged'::jsonb->>'outcome','forbidden','a forged Member pair cannot import events');
select is(:'a519_events_invalid'::jsonb,'{"schemaVersion":1,"outcome":"invalid_rows","invalidRows":[2,3]}'::jsonb,
  'invalid rows are named and the whole file is refused');
select is((select pg_catalog.count(*)::integer from app.company_events where company_name='Synthetic Layoff Co'),0,
  'a refused file writes nothing');
select is(:'a519_events_imported'::jsonb->>'insertedCount','2','valid rows are imported');
select is(:'a519_events_duplicate'::jsonb->>'duplicateCount','1','re-importing the same record inserts nothing');
select ok((select normalized_company_name='synthetic layoff co' and attribution='Layoffs.fyi'
    and attribution_url='https://layoffs.fyi/' and imported_by_member_id=pg_temp.a519_id(10)
    from app.company_events where provider_company_id=101),
  'the layoffs.fyi attribution and normalized company identity are stored');
select is(pg_catalog.jsonb_array_length(:'a519_events_read'::jsonb->'events'),2,'the protected read lists recent events');
select is(:'a519_events_read'::jsonb#>>'{events,0,attributionUrl}','https://layoffs.fyi/','the read carries attribution');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='company_events.imported'
    and member_id=pg_temp.a519_id(10)),2,'each accepted import is audited');

set local role provena_worker;
select private.ingest_company_events('member_csv',
  '[{"kind":"rto","companyName":"Synthetic RTO Co","companyDomain":null,"providerCompanyId":null,"eventDate":"2026-06-01","affectedCount":null,"affectedPercentBp":null,"location":null,"sourceUrl":null}]',
  pg_temp.a519_id(72)) as a519_ingest_wrong_source \gset
select private.ingest_company_events('layoffs_fyi',
  '[{"kind":"hiring_freeze","companyName":"Synthetic Freeze Co","companyDomain":null,"providerCompanyId":null,"eventDate":"2026-06-01","affectedCount":null,"affectedPercentBp":null,"location":null,"sourceUrl":null}]',
  pg_temp.a519_id(72)) as a519_ingest \gset
reset role;
select is(:'a519_ingest_wrong_source'::jsonb->>'outcome','invalid_input','the unattended feed may only write its own source');
select ok(:'a519_ingest'::jsonb->>'insertedCount'='1' and exists(select 1 from app.audit_events
    where action='company_events.ingested' and actor_kind='system' and correlation_id=pg_temp.a519_id(72)),
  'the feed inserts and audits as the system');

select * from finish();
rollback;
