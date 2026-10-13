-- PRO-355: every approval states why. The 13- and 12-argument approve wrappers
-- that approved without a reason are gone, p_reason_optional is gone from the
-- approval body and its guard, and a call with null reason arguments is refused
-- with reason_required. Every new approve row links its cpl_approval feedback
-- event. The fixture uses the real request, claim, persist and completion doors.
begin;

select plan(38);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261013071000'
    and revision.minimum_runtime_revision = '20261012204221'
    and revision.release_sha is null),
  'the reasonless approve wrapper retirement revision keeps the previous runtime floor');

select hasnt_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'the 12-argument approve wrapper is gone');
select hasnt_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb'],'the 13-argument approve wrapper is gone');
select hasnt_function('private','approve_reviewed_candidate_guarded',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','boolean','jsonb'],'the approval guard with p_reason_optional is gone');
select hasnt_function('private','approve_reviewed_candidate_unchecked',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','boolean','jsonb'],'the approval body with p_reason_optional is gone');
select has_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'the 17-argument approve door exists');
select has_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'],'the 16-argument approve wrapper exists');
select has_function('private','approve_reviewed_candidate_guarded',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'the 17-argument approval guard exists');
select has_function('private','approve_reviewed_candidate_unchecked',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'the 17-argument approval body exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname = 'approve_reviewed_candidate'),
  2, 'exactly two approve signatures remain');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname in ('approve_reviewed_candidate_guarded','approve_reviewed_candidate_unchecked')),
  2, 'exactly one guard and one body remain');

select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_web',array['EXECUTE'],'the web runtime can execute the 17-argument door');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_worker',array[]::text[],'the worker cannot execute the 17-argument door');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'authenticated',array[]::text[],'the browser role cannot execute the 17-argument door');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'],'provena_web',array['EXECUTE'],'the web runtime can execute the 16-argument wrapper');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'],'provena_worker',array[]::text[],'the worker cannot execute the 16-argument wrapper');
select is((select pg_catalog.count(*)::integer
  from (values ('private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)'),
    ('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)')) as f(signature),
    (values ('provena_web'),('provena_worker'),('provena_backup'),('authenticated'),('anon'),('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')),
  0, 'no application role can call the guard or the body');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('approve_reviewed_candidate_guarded','approve_reviewed_candidate_unchecked')
    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) as a where a.grantee = 0))),
  0, 'neither the guard nor the body is executable by PUBLIC');

grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000020301');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','reasonless-approve@example.test','Reasonless Approve');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000020321','Reason Co','reason-co','UTC','00000000-0000-4000-8000-000000020311');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000020331','00000000-0000-4000-8000-000000020321','Reason Role','active','UTC','00000000-0000-4000-8000-000000020311');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000020341','00000000-0000-4000-8000-000000020331');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000020351','00000000-0000-4000-8000-000000020341',1,'human_edit',1,'reason-v1','{}','00000000-0000-4000-8000-000000020311');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000020351',latest_approved_version_id='00000000-0000-4000-8000-000000020351'
where id='00000000-0000-4000-8000-000000020341';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000020361','00000000-0000-4000-8000-000000020331');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000020371','00000000-0000-4000-8000-000000020361',1,'human_edit','00000000-0000-4000-8000-000000020351',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Reason fixture','00000000-0000-4000-8000-000000020311');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000020371',latest_approved_version_id='00000000-0000-4000-8000-000000020371'
where id='00000000-0000-4000-8000-000000020361';
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301',
  '00000000-0000-4000-8000-000000020331','00000000-0000-4000-8000-000000020371',
  null,300,null,'reason-run',pg_catalog.gen_random_uuid()) \gset rsn_
select claim_token from private.claim_sourcing_run(:'rsn_job_id'::uuid) \gset rsn_claim_
select outcome from private.persist_sourcing_run_chunk(:'rsn_job_id'::uuid,:'rsn_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','reason-person-'||n,'linkedinUrl','https://www.linkedin.com/in/reason-'||n,
    'firstName','Reason','lastName',n::text,'fullName','Reason '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Reason '||n,
      'linkedinUrl','https://www.linkedin.com/in/reason-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5('reason-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,2)n));
select outcome from private.complete_sourcing_run(:'rsn_job_id'::uuid,:'rsn_claim_claim_token'::uuid,2,2,null);
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'rsn_run_id'::uuid)),
  '2:2:0','the fixture is a fully evaluated completed run');
select id r1,candidacy_id c1,profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id=:'rsn_run_id'::uuid and match_rank=1 \gset
select id r2,candidacy_id c2,profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id=:'rsn_run_id'::uuid and match_rank=2 \gset

set local role provena_web;
select throws_ok(
  $$select * from private.approve_reviewed_candidate(pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),0::bigint,'pending'::text,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())$$,
  '42883',null,'the web runtime has no 12-argument approve to call');
select throws_ok(
  $$select * from private.approve_reviewed_candidate(pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),0::bigint,'pending'::text,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),null::jsonb)$$,
  '42883',null,'the web runtime has no 13-argument approve to call');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,null::text[],null::integer,null::text,null::jsonb)),
  'reason_required','the 17-argument door refuses null reason arguments');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,null::text[],null::integer,null::text)),
  'reason_required','the 16-argument wrapper refuses null reason arguments');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,array[]::text[],2,null,null::jsonb)),
  'reason_required','an empty tag list is refused');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,array['other'],2,null,null::jsonb)),
  'reason_required','the other tag without a note is refused');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,array['invented'],2,null,null::jsonb)),
  'reason_invalid','a tag outside the catalogue is refused');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,array['strong_trajectory'],1,null,null::jsonb)),
  'reason_invalid','a catalogue version other than 2 is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'r1'::uuid)
    + (select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000020311'
        and idempotency_key = '00000000-0000-4000-8000-000000020381')
    + (select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'c1'::uuid),
  0, 'the refused approvals left no review action, idempotency record or feedback event');

set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,array['strong_trajectory'],2,null,null::jsonb) \gset ap_
select is(:'ap_outcome'::text,'approved','the same key approves once it states a reason');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020381',pg_catalog.gen_random_uuid(),
  null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),
  'replayed','and replays its own receipt');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020311','00000000-0000-4000-8000-000000020301','00000000-0000-4000-8000-000000020331',:'rsn_run_id'::uuid,
  :'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000020371',0,'pending','00000000-0000-4000-8000-000000020382',pg_catalog.gen_random_uuid(),
  null::jsonb,array['exact_skill_match','target_company_match'],2,null,null::jsonb)),
  'approved','the 17-argument door approves a second candidate with two tags');

set local role provena_migrator;
select ok((:'ap_receipt_json'::jsonb ->> 'feedbackEventId') is not null, 'the receipt names the feedback event');
select is((select review.feedback_event_id::text from app.review_actions as review
    where review.sourcing_run_result_id = :'r1'::uuid and review.action = 'approve'),
  :'ap_receipt_json'::jsonb ->> 'feedbackEventId', 'the approve row links the feedback event the receipt names');
select is((select feedback.kind::text||':'||feedback.reason_code||':'||(feedback.structured_feedback_json ->> 'sourceKind')
    from app.feedback_events as feedback where feedback.id = (:'ap_receipt_json'::jsonb ->> 'feedbackEventId')::uuid),
  'cpl_approval:strong_trajectory:approval', 'the linked event is the approval reason');
select is((select pg_catalog.count(*)::integer from app.review_actions as review
    where review.sourcing_run_result_id in (:'r1'::uuid, :'r2'::uuid) and review.action = 'approve' and review.feedback_event_id is null),
  0, 'no approve row in the run lacks a feedback event');
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id in (:'c1'::uuid, :'c2'::uuid) and kind = 'cpl_approval'),
  2, 'each approval wrote exactly one feedback event');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'candidate_review.approved'
    and resource_id in (:'r1'::uuid, :'r2'::uuid) and after_json ? 'feedbackEventId'),
  2, 'each audit event names its feedback event');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id in (:'r1'::uuid, :'r2'::uuid)),
  2, 'only the two successful approvals stored a review action');

select * from finish();
rollback;
