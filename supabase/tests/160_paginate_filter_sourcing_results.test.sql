-- PRO-297: one saved run, protected filtered pages, and run-wide evidence.
-- The fixture uses the real request, persist and no-judgement completion doors.
begin;
select plan(54);

select ok(exists(select 1 from app.schema_revisions where revision='20260924050000'
  and minimum_runtime_revision='20260923073824'),
  'filtered read raises the head while preserving the shared runtime floor');
select is(pg_catalog.has_function_privilege('provena_web',
  'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text)',
  'EXECUTE'),true,'web can read one protected results page');
select is(pg_catalog.has_function_privilege('provena_worker',
  'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text)',
  'EXECUTE'),false,'worker cannot read the web page door');
select is(pg_catalog.has_function_privilege('provena_backup',
  'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text)',
  'EXECUTE'),false,'backup cannot read the web page door');
select is(pg_catalog.has_function_privilege('authenticated',
  'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text)',
  'EXECUTE'),false,'client login cannot execute the private reader');

insert into auth.users(id) values ('00000000-0000-4000-8000-000000016001');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values ('00000000-0000-4000-8000-000000016011',
  '00000000-0000-4000-8000-000000016001','page-160@example.com','Page 160');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values ('00000000-0000-4000-8000-000000016021','Page 160 Co','page-160-co',
  'America/Toronto','00000000-0000-4000-8000-000000016011');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values ('00000000-0000-4000-8000-000000016031','00000000-0000-4000-8000-000000016021',
  'Paged Role','active','America/Toronto','00000000-0000-4000-8000-000000016011');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values ('00000000-0000-4000-8000-000000016032','00000000-0000-4000-8000-000000016021',
  'No Run Role','active','America/Toronto','00000000-0000-4000-8000-000000016011');
insert into app.role_brains(id,role_id)
values ('00000000-0000-4000-8000-000000016041','00000000-0000-4000-8000-000000016031');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,
  schema_version,content_checksum,section_coverage_json,created_by_member_id)
values ('00000000-0000-4000-8000-000000016051','00000000-0000-4000-8000-000000016041',
  1,'human_edit',1,'page-160','{}','00000000-0000-4000-8000-000000016011');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000016051',
  latest_approved_version_id='00000000-0000-4000-8000-000000016051'
where id='00000000-0000-4000-8000-000000016041';
insert into app.strategies(id,role_id,current_version_id,latest_approved_version_id)
values ('00000000-0000-4000-8000-000000016061','00000000-0000-4000-8000-000000016031',
  '00000000-0000-4000-8000-000000016071','00000000-0000-4000-8000-000000016071');
-- PRO-326: the second Role has a blank thread and no run yet.
insert into app.strategies(role_id) values ('00000000-0000-4000-8000-000000016032');
insert into app.strategy_versions(id,strategy_id,version_number,source,
  role_brain_version_id,filters_json,filters_display_text,criteria_display_text,
  change_reason,created_by_member_id)
values ('00000000-0000-4000-8000-000000016071','00000000-0000-4000-8000-000000016061',
  1,'human_edit','00000000-0000-4000-8000-000000016051',
  '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
  'Engineer','No ranking criteria','PRO-297 synthetic run',
  '00000000-0000-4000-8000-000000016011');

select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031','00000000-0000-4000-8000-000000016071',
  null,200,null,'page-160-run',pg_catalog.gen_random_uuid()) \gset page_
select claim_token from private.claim_sourcing_run(:'page_job_id'::uuid) \gset claim_

-- Score and company variants are pinned in each exact profile snapshot.
-- 1..100 and 101..124 are persisted separately under the same claim.
select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'page_job_id'::uuid,:'claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','page-160-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Page Person '||n,'headline',null,'currentTitle','Engineer',
    'currentCompanyName',case when n%10=0 then null when n%3=0 then '  Notion  '
      when n%3=1 then 'Ramp' else 'notion' end,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'currentEmployment','[]'::jsonb,
      'currentCompanyName',case when n%10=0 then null when n%3=0 then '  Notion  '
      when n%3=1 then 'Ramp' else 'notion' end),
    'contentChecksum',pg_catalog.lpad(n::text,64,'c'),
    'matchRank',n,'matchScore',case when n=1 then 0 when n=2 then 49.9999
      when n=3 then 50 when n=4 then 79.9999 when n=5 then 80
      when n=6 then 100 when n=7 then null else 60 end,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',0,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,100) n)) \gset first_
select is(:'first_outcome'::text||':'||:'first_persisted_count'::text,'persisted:100',
  'first bounded persistence chunk contains 100 profiles');
select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'page_job_id'::uuid,:'claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','page-160-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Page Person '||n,'headline',null,'currentTitle','Engineer',
    'currentCompanyName',case when n%10=0 then null when n%3=0 then '  Notion  '
      when n%3=1 then 'Ramp' else 'notion' end,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'currentEmployment','[]'::jsonb,
      'currentCompanyName',case when n%10=0 then null when n%3=0 then '  Notion  '
      when n%3=1 then 'Ramp' else 'notion' end),
    'contentChecksum',pg_catalog.lpad(n::text,64,'c'),
    'matchRank',n,'matchScore',60,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',0,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(101,124) n)) \gset last_
select is(:'last_outcome'::text||':'||:'last_persisted_count'::text,'persisted:24',
  'last persistence chunk contains 24 profiles');
select is((select outcome from private.complete_sourcing_run(
  :'page_job_id'::uuid,:'claim_claim_token'::uuid,124,0,null)),
  'completed','real no-judgement completion writes every evaluation');
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'page_run_id'::uuid)),
  '124:124:0','full-run scoring coverage is durable');

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;
-- Every following page is read through the exact web-granted protected door.
select is((select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',null,1,25,null,'all','all')),
  'loaded','newest completed run is visible without a pin');
select pagination_json as page_json,run_json as run_json,rows_json as rows_json,
  company_options_json as options_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'all','all') \gset default_
select is(:'default_page_json'::jsonb->>'totalCount','124','default count covers the full run');
select is(:'default_page_json'::jsonb->>'totalPages','5','25 rows give five pages');
select is(:'default_page_json'::jsonb->>'rangeStart','1','first range begins at one');
select is(:'default_page_json'::jsonb->>'rangeEnd','25','first range ends at 25');
select is(pg_catalog.jsonb_array_length(:'default_rows_json'::jsonb),25,'default page has 25');
select is(:'default_run_json'::jsonb->>'scoredCount','124','page summary stays whole-run');
select is(pg_catalog.jsonb_array_length(:'default_options_json'::jsonb),3,
  'company options are all-run Ramp, Notion and unknown');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
  :'default_options_json'::jsonb) option_row(value)
  where option_row.value->>'value'='name:notion'),1,
  'case and whitespace variants collapse to one stable company option');
select is(:'default_rows_json'::jsonb->0->>'evaluatedScore','0.0000',
  'zero is a complete numeric evaluation rather than not-ranked');
select is(:'default_rows_json'::jsonb->1->>'evaluatedScore','49.9999',
  'threshold neighbor keeps all four saved decimals');
select is(:'default_rows_json'::jsonb->3->>'tier','2',
  '79.9999 remains Tier 2');
select is(:'default_rows_json'::jsonb->6->>'evaluationKind','not_ranked',
  'complete unranked result retains its distinct kind');

select pagination_json as page_json, rows_json as rows_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,5,25,null,'all','all') \gset final_
select is(:'final_page_json'::jsonb->>'rangeStart','101','final range begins at 101');
select is(:'final_page_json'::jsonb->>'rangeEnd','124','final range ends at 124');
select is(pg_catalog.jsonb_array_length(:'final_rows_json'::jsonb),24,'final page is partial');
select is((select pagination_json->>'page' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,2147483647,25,null,'all','all')),
  '5','huge direct page clamps to the last page');
select is((select pagination_json->>'totalPages' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,50,null,'all','all')),
  '3','50 rows give three pages');
select is((select pagination_json->>'totalPages' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,100,null,'all','all')),
  '2','100 rows give two pages');

-- Traversal uses stable rank + result id and cannot duplicate or skip rows.
select is((select pg_catalog.count(distinct row_value.value->>'resultId')::integer
  from pg_catalog.generate_series(1,5) page_number
  cross join lateral private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
    '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,
    page_number,25,null,'all','all') envelope
  cross join lateral pg_catalog.jsonb_array_elements(envelope.rows_json) row_value(value)),
  124,'five direct pages traverse every saved result exactly once');
select is((select rows_json from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'all','all')),
  :'default_rows_json'::jsonb,'unchanged run returns the same stable first page');

select pagination_json as page_json, rows_json as rows_json,
  company_options_json as options_json,run_json as run_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,
  'name:notion','2','50_to_80') \gset intersection_
select ok((:'intersection_page_json'::jsonb->>'totalCount')::integer > 0,
  'Company, Tier and score intersection includes saved evidence');
select ok((select pg_catalog.bool_and(value->>'currentCompanyName' in ('Notion','notion')
  and (value->>'tier')::integer=2
  and (value->>'evaluatedScore')::numeric>=50
  and (value->>'evaluatedScore')::numeric<80)
  from pg_catalog.jsonb_array_elements(:'intersection_rows_json'::jsonb) element(value)),
  'intersected rows satisfy all three saved filters');
select is(:'intersection_run_json'::jsonb->>'scoredCount','124',
  'filtered rows do not shrink run-wide scoring count');
select is(:'intersection_options_json'::jsonb,:'default_options_json'::jsonb,
  'company options do not shrink with filters');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'not_fully_scored','all')),
  '0','complete not-ranked evidence is not a missing-scoring result');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,
  'name:absent','all','all')),
  '0','valid absent company remains a zero-match filter');
select is((select pagination_json->>'rangeStart' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,99,25,
  'name:absent','all','all')),
  '0','empty filtered range is zero-based only in its sentinel');
select is((select pagination_json->>'page' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,99,25,
  'name:absent','all','all')),
  '1','empty filter clamps to page one');
select is((select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',pg_catalog.gen_random_uuid(),1,25,null,'all','all')),
  'run_not_found','foreign exact run never falls back to latest');
select is((select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  pg_catalog.gen_random_uuid(),null,1,25,null,'all','all')),
  'role_not_found','foreign role is distinct from no run');
select is((select outcome from private.load_sourcing_run_results_filtered_page(
  pg_catalog.gen_random_uuid(),'00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',null,1,25,null,'all','all')),
  'actor_forbidden','unowned actor cannot see the run');
select is((select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016032',null,1,25,null,'all','all')),
  'no_completed_run','a real Role with a thread and no run gets a distinct no-run outcome');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'1','all')),
  '2','Tier 1 uses exact saved evaluation tier');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'3','all')),
  '2','Tier 3 includes both sub-50 boundaries');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'all','80_plus')),
  '2','80 and 100 are in the high score band');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'all','50_to_80')),
  '119','50 and 79.9999 remain in the middle band');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'all','below_50')),
  '2','zero and 49.9999 are in the low band');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,'unknown','all','all')),
  '12','unknown company groups only the twelve saved null companies');
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'1','below_50')),
  '0','contradictory tier and score filters honestly return empty');
select throws_ok($$select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',null,0,25,null,'all','all')$$,
  '22023',null,'direct SQL rejects non-positive page');
select throws_ok($$select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',null,1,75,null,'all','all')$$,
  '22023',null,'direct SQL rejects unsupported page size');
select throws_ok($$select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',null,1,25,'name: bad ','all','all')$$,
  '22023',null,'direct SQL rejects malformed company token');
select throws_ok($$select outcome from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',null,1,25,null,'4','all')$$,
  '22023',null,'direct SQL rejects unsupported tier');
reset role;
set local role provena_migrator;
update app.people set current_company_name='Mutable Employer'
where id=(select person_id from app.sourcing_run_results
  where sourcing_run_id=:'page_run_id'::uuid and provider_rank=3);
reset role;
set local role provena_web;
select is((select rows_json->2->>'currentCompanyName'
  from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016011','00000000-0000-4000-8000-000000016001',
  '00000000-0000-4000-8000-000000016031',:'page_run_id'::uuid,1,25,null,'all','all')),
  'Notion','saved profile company wins over a later mutable person update');
reset role;
select * from finish();
rollback;
