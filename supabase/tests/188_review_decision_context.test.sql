-- PRO-344: approving or rejecting a candidate stores the presentation context
-- the Member decided from (band, filters, view, page, page size, place on the
-- page and a bounded dwell) beside the review action. The approval and the
-- 19-argument rejection take it as a trailing p_context; the 18-argument reject
-- wrapper remains for rolling compatibility and stores none, and the 12- and
-- 13-argument approve wrappers are gone since 20261013071000 (PRO-355). The
-- context joins the idempotency request hash except dwellMs.
-- The fixture uses the real request, claim, persist and completion doors.
begin;

select plan(96);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150100'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the decision context revision keeps the runtime floor of its predecessor');
select has_column('app','review_actions','decision_context_json','review actions have a decision context column');
select col_type_is('app','review_actions','decision_context_json','jsonb','the decision context is jsonb');
select col_is_null('app','review_actions','decision_context_json','the decision context is optional');
select ok(exists (select 1 from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.review_actions'::pg_catalog.regclass
    and c.conname = 'review_actions_decision_context_check'
    and c.contype = 'c'),
  'a check constraint validates a stored decision context');
select has_function('private','review_decision_context_v1_valid',array['jsonb'],'review_decision_context_v1_valid exists');
select has_function('private','review_decision_context_valid',array['jsonb'],'review_decision_context_valid exists');
select has_function('private','review_decision_context_request_part',array['jsonb'],'review_decision_context_request_part exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('review_decision_context_v1_valid','review_decision_context_valid','review_decision_context_request_part')
    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) as a where a.grantee = 0))),
  0,'no context helper is executable by PUBLIC');
select is((select pg_catalog.count(*)::integer
  from (values ('private.review_decision_context_v1_valid(jsonb)'),('private.review_decision_context_valid(jsonb)'),
    ('private.review_decision_context_request_part(jsonb)')) as f(signature),
    (values ('provena_web'),('provena_worker'),('provena_backup'),('authenticated'),('anon'),('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')),
  0,'no application role can call a context helper');
select hasnt_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb'],'the 13-argument Approve wrapper is gone');
select has_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'17-argument Approve exists');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_web',array['EXECUTE'],'the web runtime can execute the 17-argument Approve');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_worker',array[]::text[],'the worker cannot execute the 17-argument Approve');
select has_function('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb'],'19-argument Reject exists');
select function_privs_are('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb'],'provena_web',array['EXECUTE'],'the web runtime can execute the 19-argument Reject');
select function_privs_are('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb'],'provena_worker',array[]::text[],'the worker cannot execute the 19-argument Reject');
select hasnt_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'the 12-argument Approve wrapper is gone');
select has_function('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],'18-argument Reject wrapper exists');
select function_privs_are('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],'provena_web',array['EXECUTE'],'the web runtime can execute the 18-argument Reject wrapper');
select function_privs_are('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],'provena_worker',array[]::text[],'the worker cannot execute the 18-argument Reject wrapper');
select hasnt_function('private','approve_reviewed_candidate_unchecked',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'the 12-argument unchecked approval is gone');
select hasnt_function('private','approve_reviewed_candidate_unchecked',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb'],'the 13-argument unchecked approval is gone (PRO-346 widens it)');
select has_function('private','approve_reviewed_candidate_unchecked',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'the 17-argument unchecked approval exists (PRO-355 removes p_reason_optional)');
select function_privs_are('private','approve_reviewed_candidate_unchecked',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_web',array[]::text[],'the web runtime cannot call the unchecked approval');
grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000018801');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','ctx-skip@example.test','Ctx Skip');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018821','Ctx Co','ctx-co','UTC','00000000-0000-4000-8000-000000018811');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018831','00000000-0000-4000-8000-000000018821','Ctx Role','active','UTC','00000000-0000-4000-8000-000000018811');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000018841','00000000-0000-4000-8000-000000018831');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018851','00000000-0000-4000-8000-000000018841',1,'human_edit',1,'ctx-v1','{}','00000000-0000-4000-8000-000000018811');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000018851',latest_approved_version_id='00000000-0000-4000-8000-000000018851'
where id='00000000-0000-4000-8000-000000018841';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000018861','00000000-0000-4000-8000-000000018831');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018871','00000000-0000-4000-8000-000000018861',1,'human_edit','00000000-0000-4000-8000-000000018851',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Ctx fixture','00000000-0000-4000-8000-000000018811');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000018871',latest_approved_version_id='00000000-0000-4000-8000-000000018871'
where id='00000000-0000-4000-8000-000000018861';
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801',
  '00000000-0000-4000-8000-000000018831','00000000-0000-4000-8000-000000018871',
  null,300,null,'ctx-run',pg_catalog.gen_random_uuid()) \gset ctx_
select claim_token from private.claim_sourcing_run(:'ctx_job_id'::uuid) \gset ctx_claim_
select outcome from private.persist_sourcing_run_chunk(:'ctx_job_id'::uuid,:'ctx_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','ctx-person-'||n,'linkedinUrl','https://www.linkedin.com/in/ctx-'||n,
    'firstName','Ctx','lastName',n::text,'fullName','Ctx '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Ctx '||n,
      'linkedinUrl','https://www.linkedin.com/in/ctx-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5('ctx-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,4)n));
select outcome from private.complete_sourcing_run(:'ctx_job_id'::uuid,:'ctx_claim_claim_token'::uuid,4,4,null);
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'ctx_run_id'::uuid)),
  '4:4:0','the fixture is a fully evaluated completed run');
select id r1,candidacy_id c1,profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id=:'ctx_run_id'::uuid and match_rank=1 \gset
select id r2,candidacy_id c2,profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id=:'ctx_run_id'::uuid and match_rank=2 \gset
select id r3,candidacy_id c3,profile_snapshot_id p3 from app.sourcing_run_results where sourcing_run_id=:'ctx_run_id'::uuid and match_rank=3 \gset
select id r4,candidacy_id c4,profile_snapshot_id p4 from app.sourcing_run_results where sourcing_run_id=:'ctx_run_id'::uuid and match_rank=4 \gset


-- The validator, as the owner. K is a valid version 1 context.
\set k '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'
select is(private.review_decision_context_valid(:'k'::jsonb), true, 'a full version 1 context is valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"dwellMs":null}'::jsonb)), true, 'a context with no dwell is valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"band":"near_miss","view":"cards","company":"unknown"}'::jsonb)), true, 'the cards view of a near-miss band with an unknown company is valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"company":"name:Acme Robotics"}'::jsonb)), true, 'a company by name is valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"band":"all","tier":"not_fully_scored","score":"below_50"}'::jsonb)), true, 'a legacy run with a tier filter is valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"pageSize":100,"ordinalOnPage":100,"review":"undecided"}'::jsonb)), true, 'the last row of a 100-row page is valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"dwellMs":86400000,"page":100000}'::jsonb)), true, 'the longest dwell and the last page is valid');
select is(private.review_decision_context_valid('{}'::jsonb), false, 'an empty object is refused');
select is(private.review_decision_context_valid('{"schemaVersion":1}'::jsonb), false, 'only a schema version is refused');
select is(private.review_decision_context_valid('null'::jsonb), false, 'a JSON null is refused');
select is(private.review_decision_context_valid('[]'::jsonb), false, 'an array is refused');
select is(private.review_decision_context_valid('5'::jsonb), false, 'a number is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"sort":"match_rank"}'::jsonb)), false, 'an extra key is refused');
select is(private.review_decision_context_valid((:'k'::jsonb - 'dwellMs')), false, 'a missing dwell is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"schemaVersion":3}'::jsonb)), false, 'a later schema version is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"schemaVersion":1.0}'::jsonb)), false, 'a fractional schema version is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"schemaVersion":"1"}'::jsonb)), false, 'a string schema version is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"band":"hidden"}'::jsonb)), false, 'a band outside the vocabulary is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"review":"skipped"}'::jsonb)), false, 'a review filter outside the vocabulary is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"tier":"4"}'::jsonb)), false, 'a tier outside the vocabulary is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"score":"90_plus"}'::jsonb)), false, 'a score outside the vocabulary is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"view":"list"}'::jsonb)), false, 'a view outside the vocabulary is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"company":"Acme"}'::jsonb)), false, 'a company without the name prefix is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"company":"name: Acme"}'::jsonb)), false, 'a company name with edge spaces is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"company":"name:"}'::jsonb)), false, 'an empty company name is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"company":5}'::jsonb)), false, 'a company that is not text is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"page":0}'::jsonb)), false, 'page zero is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"page":100001}'::jsonb)), false, 'a page beyond the cap is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"page":1.5}'::jsonb)), false, 'a fractional page is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"pageSize":30}'::jsonb)), false, 'a page size outside the vocabulary is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"ordinalOnPage":0}'::jsonb)), false, 'an ordinal of zero is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"pageSize":25,"ordinalOnPage":26}'::jsonb)), false, 'an ordinal beyond the page size is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"dwellMs":-1}'::jsonb)), false, 'a negative dwell is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"dwellMs":86400001}'::jsonb)), false, 'a dwell beyond one day is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"dwellMs":1.5}'::jsonb)), false, 'a fractional dwell is refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"dwellMs":"5"}'::jsonb)), false, 'a dwell that is not a number is refused');
select is(private.review_decision_context_valid(null), false, 'a SQL null is not a valid context');
select is(private.review_decision_context_request_part(:'k'::jsonb) = private.review_decision_context_request_part((:'k'::jsonb || '{"dwellMs":1}'::jsonb)), true, 'the request part ignores the dwell');
select is(private.review_decision_context_request_part(:'k'::jsonb) = private.review_decision_context_request_part((:'k'::jsonb || '{"ordinalOnPage":2}'::jsonb)), false, 'the request part binds the place on the page');
select is(private.review_decision_context_request_part(null), '{}'::jsonb, 'a null context adds nothing to the request hash');

-- A direct write cannot store a malformed context either.

select throws_ok(format($sql$insert into app.review_actions(sourcing_run_result_id,candidacy_id,action,actor_member_id,occurred_at,decision_context_json)
  values (%L,%L,'approve','00000000-0000-4000-8000-000000018811',pg_catalog.now(),'{"schemaVersion":1}')$sql$, :'r4', :'c4'),
  '23514',null,'the table refuses a malformed decision context');
select throws_ok(format($sql$insert into app.review_actions(sourcing_run_result_id,candidacy_id,action,actor_member_id,occurred_at,decision_context_json)
  values (%L,%L,'approve','00000000-0000-4000-8000-000000018811',pg_catalog.now(),'null'::jsonb)$sql$, :'r4', :'c4'),
  '23514',null,'the table refuses a JSON null decision context');

set local role provena_web;
-- Approve with a context, then replay it.
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018881',pg_catalog.gen_random_uuid(),:'k'::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'approved', 'Approve stores a decision with its context');
set local role provena_migrator;
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'r1'::uuid), :'k'::jsonb, 'the review action carries the context exactly as sent');
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018881',pg_catalog.gen_random_uuid(),:'k'::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'replayed', 'the same key and context replay');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018881',pg_catalog.gen_random_uuid(),(:'k'::jsonb || '{"dwellMs":9000}'::jsonb),array['strong_trajectory'],2,null,null::jsonb)), 'replayed', 'an uncertain retry that measured a different dwell still replays');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018881',pg_catalog.gen_random_uuid(),(:'k'::jsonb || '{"dwellMs":null}'::jsonb),array['strong_trajectory'],2,null,null::jsonb)), 'replayed', 'a retry whose dwell is now unknown still replays');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018881',pg_catalog.gen_random_uuid(),(:'k'::jsonb || '{"ordinalOnPage":2}'::jsonb),array['strong_trajectory'],2,null,null::jsonb)), 'idempotency_conflict', 'the same key with another place on the page conflicts');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018881',pg_catalog.gen_random_uuid(),(:'k'::jsonb || '{"view":"cards"}'::jsonb),array['strong_trajectory'],2,null,null::jsonb)), 'idempotency_conflict', 'the same key with another view conflicts');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018881',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'idempotency_conflict', 'the same key with a null context conflicts with a stored context');

-- A malformed context is refused before anything is written.
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018882',pg_catalog.gen_random_uuid(),'{"schemaVersion":1}'::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'invalid_request', 'Approve refuses a context with only a schema version');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018882',pg_catalog.gen_random_uuid(),(:'k'::jsonb || '{"band":"hidden"}'::jsonb),array['strong_trajectory'],2,null,null::jsonb)), 'invalid_request', 'Approve refuses a band outside the vocabulary');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018882',pg_catalog.gen_random_uuid(),'null'::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'invalid_request', 'Approve refuses a JSON null context');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018884',pg_catalog.gen_random_uuid(),'custom',null,null,null,null,'Not the right problem space',(:'k'::jsonb || '{"schemaVersion":2}'::jsonb))), 'invalid_request', 'Reject refuses a later schema version');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018884',pg_catalog.gen_random_uuid(),'custom',null,null,null,null,'Not the right problem space',(:'k'::jsonb || '{"dwellMs":86400001}'::jsonb))), 'invalid_request', 'Reject refuses a dwell beyond one day');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id in (:'r2'::uuid, :'r4'::uuid))
  + (select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000018811'
      and idempotency_key in ('00000000-0000-4000-8000-000000018882','00000000-0000-4000-8000-000000018884')),
  0, 'a refused context leaves no review action and no idempotency record');
select is((select review_disposition from app.sourcing_run_results where id = :'r2'::uuid), 'pending', 'a refused context leaves the row pending');

-- A null context approves and stores no context.
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018882',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'approved', 'a null context approves');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018882',pg_catalog.gen_random_uuid(),null,array['strong_trajectory'],2,null,null::jsonb)), 'replayed', 'a repeated null context hashes like the first call, so its key replays');
set local role provena_migrator;
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'r2'::uuid), null::jsonb, 'a decision with a null context stores no context');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'r2'::uuid and action = 'approve'), 1, 'a null context wrote its one approval');

-- Reject, with the same guarantees.
set local role provena_web;
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018883',pg_catalog.gen_random_uuid(),'custom',null,null,null,null,'Not the right problem space',:'k'::jsonb)), 'rejected', 'Reject stores a decision with its context');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018883',pg_catalog.gen_random_uuid(),'custom',null,null,null,null,'Not the right problem space',:'k'::jsonb)), 'replayed', 'the same rejection replays');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018883',pg_catalog.gen_random_uuid(),'custom',null,null,null,null,'Not the right problem space',(:'k'::jsonb || '{"dwellMs":12}'::jsonb))), 'replayed', 'a rejection retried with another dwell replays');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018883',pg_catalog.gen_random_uuid(),'custom',null,null,null,null,'Not the right problem space',(:'k'::jsonb || '{"page":3}'::jsonb))), 'idempotency_conflict', 'the same rejection key with another page conflicts');
set local role provena_migrator;
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'r3'::uuid), :'k'::jsonb, 'the rejection carries the context exactly as sent');
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'c3'::uuid and kind = 'cpl_rejection'), 1, 'the rejection still saves its one reason');
set local role provena_web;
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','00000000-0000-4000-8000-000000018831',:'ctx_run_id'::uuid,:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000018871',0,'pending','00000000-0000-4000-8000-000000018884',pg_catalog.gen_random_uuid(),'custom',null,null,null,null,'Not the right problem space')), 'rejected', 'the 18-argument Reject still rejects');
set local role provena_migrator;
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'r4'::uuid), null::jsonb, 'a rejection through the old signature stores no context');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id in (:'r1'::uuid, :'r2'::uuid, :'r3'::uuid, :'r4'::uuid) and decision_context_json is not null), 2, 'only the two decisions made with a context carry one');

select * from finish();
rollback;
