-- PRO-510: judgement batches are cut by estimated input length, with a row
-- cap, and keep per-batch claims, retries and idempotency. All data below is
-- synthetic.
begin;

select plan(34);

select ok(exists (select 1 from app.schema_revisions
  where revision='20261104210300'
    and minimum_runtime_revision='20261101021046'
    and release_sha is null),
  'the batch budget revision keeps the previous runtime floor');
select has_function('private','plan_sourcing_judgement_batches',
  array['uuid','text','integer','integer'],'the batch planner exists');
select function_privs_are('private','plan_sourcing_judgement_batches',
  array['uuid','text','integer','integer'],'provena_web',array[]::text[],
  'the web runtime cannot call the batch planner');
select function_privs_are('private','plan_sourcing_judgement_batches',
  array['uuid','text','integer','integer'],'provena_worker',array[]::text[],
  'the worker runtime cannot call the batch planner');
select function_privs_are('private','plan_sourcing_judgement_batches',
  array['uuid','text','integer','integer'],'authenticated',array[]::text[],
  'the browser role cannot call the batch planner');
select function_privs_are('private','plan_sourcing_judgement_batches',
  array['uuid','text','integer','integer'],'anon',array[]::text[],
  'the anonymous role cannot call the batch planner');

insert into auth.users(id) values ('00000000-0000-4000-8000-000000026601');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values ('00000000-0000-4000-8000-000000026611',
  '00000000-0000-4000-8000-000000026601',
  'budget-266@example.test','Budget 266');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values ('00000000-0000-4000-8000-000000026621',
  'Budget 266 Co','budget-266-co','America/Toronto',
  '00000000-0000-4000-8000-000000026611');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values
  ('00000000-0000-4000-8000-000000026631','00000000-0000-4000-8000-000000026621','Crust 266','active','America/Toronto','00000000-0000-4000-8000-000000026611'),
  ('00000000-0000-4000-8000-000000026632','00000000-0000-4000-8000-000000026621','Mixed 266','active','America/Toronto','00000000-0000-4000-8000-000000026611'),
  ('00000000-0000-4000-8000-000000026633','00000000-0000-4000-8000-000000026621','Exa 266','active','America/Toronto','00000000-0000-4000-8000-000000026611');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000026641','00000000-0000-4000-8000-000000026631'),
  ('00000000-0000-4000-8000-000000026642','00000000-0000-4000-8000-000000026632'),
  ('00000000-0000-4000-8000-000000026643','00000000-0000-4000-8000-000000026633');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,
    schema_version,content_checksum,section_coverage_json,created_by_member_id)
values
  ('00000000-0000-4000-8000-000000026651','00000000-0000-4000-8000-000000026641',1,'human_edit',1,'budget-266-1','{}','00000000-0000-4000-8000-000000026611'),
  ('00000000-0000-4000-8000-000000026652','00000000-0000-4000-8000-000000026642',1,'human_edit',1,'budget-266-2','{}','00000000-0000-4000-8000-000000026611'),
  ('00000000-0000-4000-8000-000000026653','00000000-0000-4000-8000-000000026643',1,'human_edit',1,'budget-266-3','{}','00000000-0000-4000-8000-000000026611');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000026651',
  latest_approved_version_id='00000000-0000-4000-8000-000000026651'
where id='00000000-0000-4000-8000-000000026641';
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000026652',
  latest_approved_version_id='00000000-0000-4000-8000-000000026652'
where id='00000000-0000-4000-8000-000000026642';
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000026653',
  latest_approved_version_id='00000000-0000-4000-8000-000000026653'
where id='00000000-0000-4000-8000-000000026643';
insert into app.strategies(id,role_id,current_version_id,latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000026661','00000000-0000-4000-8000-000000026631','00000000-0000-4000-8000-000000026671','00000000-0000-4000-8000-000000026671'),
  ('00000000-0000-4000-8000-000000026662','00000000-0000-4000-8000-000000026632','00000000-0000-4000-8000-000000026672','00000000-0000-4000-8000-000000026672'),
  ('00000000-0000-4000-8000-000000026663','00000000-0000-4000-8000-000000026633','00000000-0000-4000-8000-000000026673','00000000-0000-4000-8000-000000026673');
insert into app.strategy_versions(id,strategy_id,version_number,source,
    role_brain_version_id,filters_json,filters_display_text,
    criteria_display_text,change_reason,created_by_member_id)
values
  ('00000000-0000-4000-8000-000000026671','00000000-0000-4000-8000-000000026661',1,'human_edit','00000000-0000-4000-8000-000000026651',
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Built payments systems","values":null,"companyIds":null,"min":null,"max":null,"weight":"high"}],"sort":"stable"}',
    'Engineer','Built payments systems','PRO-510 synthetic judgement','00000000-0000-4000-8000-000000026611'),
  ('00000000-0000-4000-8000-000000026672','00000000-0000-4000-8000-000000026662',1,'human_edit','00000000-0000-4000-8000-000000026652',
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Built payments systems","values":null,"companyIds":null,"min":null,"max":null,"weight":"high"}],"sort":"stable"}',
    'Engineer','Built payments systems','PRO-510 synthetic judgement','00000000-0000-4000-8000-000000026611'),
  ('00000000-0000-4000-8000-000000026673','00000000-0000-4000-8000-000000026663',1,'human_edit','00000000-0000-4000-8000-000000026653',
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Built payments systems","values":null,"companyIds":null,"min":null,"max":null,"weight":"high"}],"sort":"stable"}',
    'Engineer','Built payments systems','PRO-510 synthetic judgement','00000000-0000-4000-8000-000000026611');

-- Crust run: 26 profiles without profileText stay a 25+1 cut.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000026611','00000000-0000-4000-8000-000000026601',
  '00000000-0000-4000-8000-000000026631','00000000-0000-4000-8000-000000026671',
  null,300,null,'budget-266-crust',pg_catalog.gen_random_uuid()) \gset crust_
select claim_token from private.claim_sourcing_run(:'crust_job_id'::uuid) \gset crust_claim_
select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'crust_job_id'::uuid,:'crust_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','budget-266-crust-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Crust Person '||n,'headline',null,'currentTitle',null,
    'currentCompanyName',null,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'currentEmployment','[]'::jsonb),
    'contentChecksum',pg_catalog.lpad(n::text,64,'a'),
    'matchRank',n,'matchScore',null,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',1,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,26) n)) \gset crust_persist_
select outcome from private.complete_sourcing_run(
  :'crust_job_id'::uuid,:'crust_claim_claim_token'::uuid,26,0,null) \gset crust_done_
select id as job_id from app.job_runs where job_type='evaluate-sourcing-run-v1'
  and subject_id=:'crust_run_id'::uuid \gset crust_eval_
select outcome,batch_count from private.begin_sourcing_run_evaluation(
  :'crust_eval_job_id'::uuid) \gset crust_begin_
select is(:'crust_begin_outcome'::text||':'||:'crust_begin_batch_count'::text,
  'claimed:2','26 Crust profiles still become two durable batches');
select is((select pg_catalog.array_to_string(pg_catalog.array_agg(
  pg_catalog.cardinality(original_result_ids) order by batch_index),':')
  from app.sourcing_judgement_batches
  where evaluation_job_id=:'crust_eval_job_id'::uuid),
  '25:1','Crust batches keep the 25-row cut');

-- Mixed run: ranks 1, 2 and 6 are Crust rows (estimate 600). Ranks 3-5 are Exa
-- rows with 4,000 characters of text (5,600), rank 7 an Exa row with no text
-- (1,600, the employer-description allowance only) and rank 8 an Exa row with
-- 2,000 characters (3,600).
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000026611','00000000-0000-4000-8000-000000026601',
  '00000000-0000-4000-8000-000000026632','00000000-0000-4000-8000-000000026672',
  null,300,null,'budget-266-mixed',pg_catalog.gen_random_uuid()) \gset mixed_
select claim_token from private.claim_sourcing_run(:'mixed_job_id'::uuid) \gset mixed_claim_
select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'mixed_job_id'::uuid,:'mixed_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','budget-266-mixed-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Mixed Person '||n,'headline',null,'currentTitle',null,
    'currentCompanyName',null,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object(
      'schemaVersion',case when n in (3,4,5,7,8) then 5 else 2 end,
      'currentEmployment','[]'::jsonb)
      || case when n between 3 and 5
          then pg_catalog.jsonb_build_object('profileText',pg_catalog.repeat('x',4000))
        when n=8 then pg_catalog.jsonb_build_object('profileText',pg_catalog.repeat('x',2000))
        else '{}'::jsonb end,
    'contentChecksum',pg_catalog.lpad(n::text,64,'b'),
    'matchRank',n,'matchScore',null,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',1,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,8) n)) \gset mixed_persist_
select is(:'mixed_persist_outcome'::text||':'||:'mixed_persist_persisted_count'::text,
  'persisted:8','the mixed Crust and Exa run persists eight profiles');

create temp table plan_ranks on commit drop as
select 'budget'::text as scenario, plan.batch_index, rr.provider_rank, plan.result_id
from private.plan_sourcing_judgement_batches(:'mixed_run_id'::uuid,'eligible',12000,25) plan
join app.sourcing_run_results rr on rr.id=plan.result_id
union all
select 'cap', plan.batch_index, rr.provider_rank, plan.result_id
from private.plan_sourcing_judgement_batches(:'mixed_run_id'::uuid,'eligible',1000000,3) plan
join app.sourcing_run_results rr on rr.id=plan.result_id
union all
select 'over', plan.batch_index, rr.provider_rank, plan.result_id
from private.plan_sourcing_judgement_batches(:'mixed_run_id'::uuid,'eligible',5000,25) plan
join app.sourcing_run_results rr on rr.id=plan.result_id;

select is((select pg_catalog.string_agg(ranks,'|' order by batch_index) from (
    select batch_index,pg_catalog.string_agg(provider_rank::text,',' order by provider_rank) as ranks
    from plan_ranks where scenario='budget' group by batch_index) cut),
  '1,2,3|4,5,6|7,8',
  'a 12,000-character budget closes each batch before the row that would exceed it');
select is((select pg_catalog.count(*)::integer||':'||pg_catalog.count(distinct result_id)::integer
    from plan_ranks where scenario='budget')||':'||
  (select pg_catalog.count(*)::integer from (
    select id from app.sourcing_run_results where sourcing_run_id=:'mixed_run_id'::uuid
      and eligibility='eligible'
    except select result_id from plan_ranks where scenario='budget') missing),
  '8:8:0','every eligible row is planned exactly once and none is dropped');
select is((select pg_catalog.string_agg(cardinality::text,':' order by batch_index) from (
    select batch_index,pg_catalog.count(*) as cardinality
    from plan_ranks where scenario='cap' group by batch_index) cut),
  '3:3:2','the row cap closes a batch even when the budget has room');
select is((select pg_catalog.string_agg(ranks,'|' order by batch_index) from (
    select batch_index,pg_catalog.string_agg(provider_rank::text,',' order by provider_rank) as ranks
    from plan_ranks where scenario='over' group by batch_index) cut),
  '1,2|3|4|5|6,7|8',
  'a row over the budget by itself becomes its own batch, and a text-less Exa row still carries the employer-description allowance');
select ok((select pg_catalog.bool_and(span.last_rank-span.first_rank+1=span.row_count)
  from (select scenario,batch_index,pg_catalog.min(provider_rank) as first_rank,
      pg_catalog.max(provider_rank) as last_rank,pg_catalog.count(*) as row_count
    from plan_ranks group by scenario,batch_index) span),
  'every batch is a contiguous slice of provider rank');
select throws_ok(
  format($$select * from private.plan_sourcing_judgement_batches(%L::uuid,'eligible',0,25)$$,:'mixed_run_id'),
  '22023','invalid_sourcing_batch_budget','a zero character budget is refused');
select throws_ok(
  format($$select * from private.plan_sourcing_judgement_batches(%L::uuid,'eligible',32000,26)$$,:'mixed_run_id'),
  '22023','invalid_sourcing_batch_budget','a row cap above the table bound is refused');

-- A checklist cohort is its awaiting_judgement rows, never the eligible ones.
update app.sourcing_run_results set eligibility='awaiting_judgement',candidacy_id=null,
  band='match',review_disposition='not_reviewable',
  code_checklist_evidence_json='{}'::jsonb
where sourcing_run_id=:'mixed_run_id'::uuid and provider_rank in (3,4);
select is((select pg_catalog.string_agg(rr.provider_rank::text,',' order by rr.provider_rank)
  from private.plan_sourcing_judgement_batches(:'mixed_run_id'::uuid,'awaiting_judgement',32000,25) plan
  join app.sourcing_run_results rr on rr.id=plan.result_id),
  '3,4','the awaiting_judgement cohort holds only the awaiting rows');
select is((select pg_catalog.string_agg(rr.provider_rank::text,',' order by rr.provider_rank)
  from private.plan_sourcing_judgement_batches(:'mixed_run_id'::uuid,'eligible',32000,25) plan
  join app.sourcing_run_results rr on rr.id=plan.result_id),
  '1,2,5,6,7,8','the eligible cohort leaves the awaiting rows out');

-- Door-cut Exa run: seven 4,000-character profiles estimate 5,600 each, so the
-- 32,000-character budget closes the first batch at five rows.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000026611','00000000-0000-4000-8000-000000026601',
  '00000000-0000-4000-8000-000000026633','00000000-0000-4000-8000-000000026673',
  null,300,null,'budget-266-exa',pg_catalog.gen_random_uuid()) \gset exa_
select claim_token from private.claim_sourcing_run(:'exa_job_id'::uuid) \gset exa_claim_
select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid,:'exa_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','budget-266-exa-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Exa Person '||n,'headline',null,'currentTitle',null,
    'currentCompanyName',null,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',5,'currentEmployment','[]'::jsonb,
      'profileText',pg_catalog.repeat('x',4000)),
    'contentChecksum',pg_catalog.lpad(n::text,64,'c'),
    'matchRank',n,'matchScore',null,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',1,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,7) n)) \gset exa_persist_
select is(:'exa_persist_outcome'::text||':'||:'exa_persist_persisted_count'::text,
  'persisted:7','the Exa run persists seven profiles with text');
select is((select outcome from private.complete_sourcing_run(
  :'exa_job_id'::uuid,:'exa_claim_claim_token'::uuid,7,0,null)),
  'evaluating','the Exa run requires judgement');
select id as job_id from app.job_runs where job_type='evaluate-sourcing-run-v1'
  and subject_id=:'exa_run_id'::uuid \gset exa_eval_
select outcome,batch_count from private.begin_sourcing_run_evaluation(
  :'exa_eval_job_id'::uuid) \gset exa_begin_
select is(:'exa_begin_outcome'::text||':'||:'exa_begin_batch_count'::text,
  'claimed:2','the door cuts the Exa run by input length');
select is((select pg_catalog.array_to_string(pg_catalog.array_agg(
  pg_catalog.cardinality(original_result_ids) order by batch_index),':')
  from app.sourcing_judgement_batches
  where evaluation_job_id=:'exa_eval_job_id'::uuid),
  '5:2','the Exa batches hold five and two profiles');

-- A begin that runs again for the same job keeps its batches.
select outcome,batch_count from private.begin_sourcing_run_evaluation(
  :'exa_eval_job_id'::uuid) \gset exa_again_
select is(:'exa_again_outcome'::text||':'||:'exa_again_batch_count'::text,
  'claimed:2','a repeated begin reports the batches it already has');
select is((select pg_catalog.array_to_string(pg_catalog.array_agg(
  pg_catalog.cardinality(original_result_ids) order by batch_index),':')
  from app.sourcing_judgement_batches
  where evaluation_job_id=:'exa_eval_job_id'::uuid),
  '5:2','a repeated begin cuts no further batches');

select outcome,ai_run_id,claim_token,attempt_number,rows_json
from private.begin_sourcing_judgement_batch(:'exa_eval_job_id'::uuid,1) \gset exa1_
select is(:'exa1_outcome'::text||':'||:'exa1_attempt_number'::text||':'||
  (select pg_catalog.string_agg(entry.value->>'resultId',',' order by entry.ordinality)
    from pg_catalog.jsonb_array_elements(:'exa1_rows_json'::jsonb)
      with ordinality entry(value,ordinality)),
  'claimed:1:'||(select pg_catalog.array_to_string(original_result_ids,',')
    from app.sourcing_judgement_batches
    where evaluation_job_id=:'exa_eval_job_id'::uuid and batch_index=1),
  'a claim carries exactly its own batch rows');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'exa_eval_job_id'::uuid,1,:'exa1_ai_run_id'::uuid,
  :'exa1_claim_token'::uuid,'[]',
  '{"expectedCount":2,"validCount":0,"missingCount":2,"invalidCount":0,"reasons":{}}',
  'sourcing_profile_judgement_output_invalid',true,0,0,0)),
  'settled','a retryable failure settles only that batch');
select outcome,ai_run_id,claim_token,attempt_number,rows_json
from private.begin_sourcing_judgement_batch(:'exa_eval_job_id'::uuid,1) \gset exa2_
select is(:'exa2_outcome'::text||':'||:'exa2_attempt_number'::text||':'||
  pg_catalog.jsonb_array_length(:'exa2_rows_json'::jsonb)::text,
  'claimed:2:2','the batch retries on its own second attempt with the same rows');
select is((select pg_catalog.array_to_string(pg_catalog.array_agg(ai.idempotency_key
    order by ai.idempotency_key),',') from app.ai_runs ai
  where ai.id in (:'exa1_ai_run_id'::uuid,:'exa2_ai_run_id'::uuid)),
  :'exa_eval_job_id'||':1:1,'||:'exa_eval_job_id'||':1:2',
  'each attempt keeps its job:batch:attempt idempotency key');

-- Batches of one evaluation run in parallel. Batch 1 is claimed (attempt 2);
-- batch 0 claims beside it, a second claim of batch 0 is refused as busy, and
-- each settles on its own token in either order.
select outcome,ai_run_id,claim_token,attempt_number
from private.begin_sourcing_judgement_batch(:'exa_eval_job_id'::uuid,0) \gset exa0_
select is(:'exa0_outcome'::text||':'||:'exa0_attempt_number'::text,
  'claimed:1','a second batch claims while another batch of the run is in flight');
select is((select outcome from private.begin_sourcing_judgement_batch(
  :'exa_eval_job_id'::uuid,0)),'busy','a batch in flight cannot be claimed twice');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'exa_eval_job_id'::uuid,1,:'exa2_ai_run_id'::uuid,:'exa2_claim_token'::uuid,'[]',
  '{"expectedCount":2,"validCount":0,"missingCount":2,"invalidCount":0,"reasons":{}}',
  'sourcing_profile_judgement_output_invalid',true,0,0,0)),
  'settled','the later claim settles first without the other batch');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'exa_eval_job_id'::uuid,0,:'exa0_ai_run_id'::uuid,:'exa0_claim_token'::uuid,'[]',
  '{"expectedCount":5,"validCount":0,"missingCount":5,"invalidCount":0,"reasons":{}}',
  'sourcing_profile_judgement_output_invalid',true,0,0,0)),
  'settled','the earlier claim then settles on its own token');

-- Settles of one Role run in turn: each takes a transaction advisory lock keyed
-- on the Role before it admits anyone, so two evaluations of one Role cannot
-- race to open a Candidacy for the same person. The settles above ran in this
-- transaction, so their lock is still held; another Role's key is not.
select ok(exists (select 1 from pg_catalog.pg_locks as held
  where held.locktype='advisory' and held.objsubid=1
    and held.pid=pg_catalog.pg_backend_pid()
    and ((held.classid::pg_catalog.int8 << 32) | held.objid::pg_catalog.int8)
      =pg_catalog.hashtextextended(
        'sourcing_judgement_settle:00000000-0000-4000-8000-000000026633',0)),
  'a settle takes the advisory lock of its Role');
select ok(not exists (select 1 from pg_catalog.pg_locks as held
  where held.locktype='advisory' and held.objsubid=1
    and held.pid=pg_catalog.pg_backend_pid()
    and ((held.classid::pg_catalog.int8 << 32) | held.objid::pg_catalog.int8)
      =pg_catalog.hashtextextended(
        'sourcing_judgement_settle:00000000-0000-4000-8000-000000026632',0)),
  'the lock is per Role: a Role with no settle holds none');

select * from finish();
rollback;
