begin;

select plan(42);

select has_function('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid','text','uuid'],'pass-aware review queue exists');
select has_function('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'unfinished review-run discovery exists');
select has_function('private','skip_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'Skip command exists');
select function_privs_are('private','skip_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'provena_web',array['EXECUTE'],'web can execute Skip');
select function_privs_are('private','skip_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'authenticated',array[]::text[],'browser role cannot execute Skip');

grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000015801');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','skip-review@example.test','Skip Review');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015821','Skip Co','skip-co','UTC','00000000-0000-4000-8000-000000015811');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015831','00000000-0000-4000-8000-000000015821','Skip Role','active','UTC','00000000-0000-4000-8000-000000015811');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000015841','00000000-0000-4000-8000-000000015831');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015851','00000000-0000-4000-8000-000000015841',1,'human_edit',1,'skip-v1','{}','00000000-0000-4000-8000-000000015811');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015851',latest_approved_version_id='00000000-0000-4000-8000-000000015851'
where id='00000000-0000-4000-8000-000000015841';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000015861','00000000-0000-4000-8000-000000015831');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015871','00000000-0000-4000-8000-000000015861',1,'human_edit','00000000-0000-4000-8000-000000015851',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Skip fixture','00000000-0000-4000-8000-000000015811');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000015871',latest_approved_version_id='00000000-0000-4000-8000-000000015871'
where id='00000000-0000-4000-8000-000000015861';
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801',
  '00000000-0000-4000-8000-000000015831','00000000-0000-4000-8000-000000015871',
  null,300,null,'skip-run',pg_catalog.gen_random_uuid()) \gset skip_
select claim_token from private.claim_sourcing_run(:'skip_job_id'::uuid) \gset skip_claim_
select outcome from private.persist_sourcing_run_chunk(:'skip_job_id'::uuid,:'skip_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','skip-person-'||n,'linkedinUrl','https://www.linkedin.com/in/skip-'||n,
    'firstName','Skip','lastName',n::text,'fullName','Skip '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Skip '||n,
      'linkedinUrl','https://www.linkedin.com/in/skip-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5('skip-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,4)n));
select outcome from private.complete_sourcing_run(:'skip_job_id'::uuid,:'skip_claim_claim_token'::uuid,4,4,null);
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'skip_run_id'::uuid)),
  '4:4:0','skip fixtures use fully evaluated completed-run evidence');
select id r1,candidacy_id c1,profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id=:'skip_run_id'::uuid and match_rank=1 \gset
select id r2,candidacy_id c2,profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id=:'skip_run_id'::uuid and match_rank=2 \gset
select id r3,candidacy_id c3,profile_snapshot_id p3,person_id person3 from app.sourcing_run_results where sourcing_run_id=:'skip_run_id'::uuid and match_rank=3 \gset
select id r4,candidacy_id c4,profile_snapshot_id p4 from app.sourcing_run_results where sourcing_run_id=:'skip_run_id'::uuid and match_rank=4 \gset
select count(*) feedback_count from app.feedback_events \gset before_
select count(*) state_count from app.candidate_state_events \gset before_
select count(*) outbox_count from app.outbox_events \gset before_

set local role provena_web;
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015899','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015890',pg_catalog.gen_random_uuid())),'actor_forbidden','Skip binds the Member to the authenticated user');
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r3'::uuid,:'c4'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015891',pg_catalog.gen_random_uuid())),'evidence_conflict','Skip refuses a result and candidacy evidence mismatch');
set local role provena_migrator;
update app.roles set status='archived',archived_at=now() where id='00000000-0000-4000-8000-000000015831';
set local role provena_web;
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015892',pg_catalog.gen_random_uuid())),'role_inactive','Skip refuses an inactive Role');
set local role provena_migrator;
update app.roles set status='active',archived_at=null where id='00000000-0000-4000-8000-000000015831';
update app.role_brains set latest_approved_version_id=null where id='00000000-0000-4000-8000-000000015841';
set local role provena_web;
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015893',pg_catalog.gen_random_uuid())),'role_brain_not_approved','Skip refuses an unapproved current Role Brain');
set local role provena_migrator;
update app.role_brains set latest_approved_version_id='00000000-0000-4000-8000-000000015851' where id='00000000-0000-4000-8000-000000015841';
insert into app.company_suppressions(id,company_id,person_id,display_name,reason,source_type,created_by_actor_kind)
values('00000000-0000-4000-8000-000000015894','00000000-0000-4000-8000-000000015821',:'person3'::uuid,'Skip 3','manual','test','system');
set local role provena_web;
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015895',pg_catalog.gen_random_uuid())),'suppressed','Skip refuses a Company-suppressed Person');
set local role provena_migrator;
delete from app.company_suppressions where id='00000000-0000-4000-8000-000000015894';
set local role provena_web;
select outcome,receipt_json from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015881',pg_catalog.gen_random_uuid()) \gset first_
select is(:'first_outcome'::text,'skipped','Skip records a durable deferral');
select is((:'first_receipt_json'::jsonb->>'resultingLockVersion')||':'||(:'first_receipt_json'::jsonb ? 'stateEventId')::text||':'||(:'first_receipt_json'::jsonb ? 'feedbackEventId')::text,'0:false:false','Skip receipt preserves the lock and invents no terminal effects');
set local role provena_migrator;
select is((select current_pipeline_state::text||':'||lock_version||':'||(select review_disposition from app.sourcing_run_results where id=:'r1'::uuid) from app.candidacies where id=:'c1'::uuid),'surfaced:0:skipped','Skip leaves the candidacy surfaced and unlocked');
select is(((select count(*) from app.feedback_events)-:'before_feedback_count'::bigint)::text||':'||((select count(*) from app.candidate_state_events)-:'before_state_count'::bigint)::text||':'||((select count(*) from app.outbox_events)-:'before_outbox_count'::bigint)::text,'0:0:0','Skip creates no feedback, pipeline event or worker intent');

set local role provena_web;
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015881',pg_catalog.gen_random_uuid())),'replayed','an exact Skip retry returns its receipt');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015881',pg_catalog.gen_random_uuid())),'idempotency_conflict','Approve cannot reuse a Skip request key');
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015896',pg_catalog.gen_random_uuid())),'state_conflict','Skip fences a stale submitted disposition');
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',0,'skipped','00000000-0000-4000-8000-000000015882',pg_catalog.gen_random_uuid())),'skipped','a new request may intentionally re-Skip a deferred result');
set local role provena_migrator;
select is((select count(*)::integer from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action='skip'),2,'repeated Skip appends per-action attribution without inflating rows');

set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',0,'skipped','00000000-0000-4000-8000-000000015883',pg_catalog.gen_random_uuid())),'approved','Approve accepts the exact skipped disposition');
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015881',pg_catalog.gen_random_uuid())),'replayed','old Skip replay survives a later terminal decision');
set local role provena_migrator;
select is((select review_disposition||':'||(select count(*) from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action='skip')::text from app.sourcing_run_results where id=:'r1'::uuid),'approved:2','old Skip replay never reapplies a disposition or action');
set local role provena_web;
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015871',1,'skipped','00000000-0000-4000-8000-000000015884',pg_catalog.gen_random_uuid())),'state_conflict','a new Skip cannot restore a terminal candidate');

select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015885',pg_catalog.gen_random_uuid())),'skipped','a second candidate can be deferred');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000015871',0,'skipped','00000000-0000-4000-8000-000000015886',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,'Not the right problem space')),'rejected','Reject accepts the exact skipped disposition');
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015887',pg_catalog.gen_random_uuid())),'skipped','a third candidate remains deferred');
select is((select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000015871',0,'pending','00000000-0000-4000-8000-000000015888',pg_catalog.gen_random_uuid())),'skipped','a fourth candidate remains deferred');

select is((select outcome||':'||(queue_json->>'selectedResultId')||':'||(queue_json->>'recoveryAfterResultId') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,:'r2'::uuid,'skipped',:'r1'::uuid)),
  'selected_not_reviewable:'||:'r2'::text||':'||:'r2'::text,'stale skipped selection advances the recovery bound without wrapping');
select is((select outcome||':'||(queue_json->>'recoveryAfterResultId') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,:'r2'::uuid,'skipped',:'r3'::uuid)),
  'selected_not_reviewable:'||:'r3'::text,'a Back-selected candidate cannot lower the existing skipped bound');
select is((select outcome||':'||(queue_json->>'selectedResultId') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,null,'skipped',:'r3'::uuid)),
  'loaded:'||:'r4'::text,'the skipped pass advances strictly after its cursor');
select is((select outcome||':'||coalesce(queue_json->>'selectedResultId','null') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,null,'skipped',:'r4'::uuid)),
  'pass_exhausted:null','the skipped pass ends after its last row without wrapping');
select is((select (queue_json->>'storedCount')||':'||(queue_json->>'pendingCount')||':'||(queue_json->>'skippedCount')||':'||(queue_json->>'approvedCount')||':'||(queue_json->>'rejectedCount')||':'||(queue_json->>'readyCount') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,null,'pending',null)),
  '4:0:2:1:1:1','whole-run buckets and current Ready count partition the run');
select is((select outcome||':'||(row_json->>'entryPass')||':'||(row_json->>'entryResultId')||':'||(row_json->>'pendingCount')||':'||(row_json->>'skippedCount') from private.load_unfinished_candidate_review_runs(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',null,10)),
  'loaded:skipped:'||:'r3'::text||':0:2','unfinished-run discovery resumes the oldest-ranked skipped target');
select is((select has_more::text from private.load_unfinished_candidate_review_runs(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',null,10) limit 1),'false','unfinished-run discovery reports an exhausted page');
select is((select (detail_json->'latestSkip'->>'actorMemberId')||':'||(detail_json->>'reviewDisposition') from private.load_candidate_review_detail(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,:'r3'::uuid)),
  '00000000-0000-4000-8000-000000015811:skipped','detail keeps latest Skip attribution separate from a terminal decision');
select is((select (detail_json->'decision'->>'action')||':'||(detail_json->'latestSkip'->>'actorMemberId') from private.load_candidate_review_detail(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,:'r1'::uuid)),
  'approve:00000000-0000-4000-8000-000000015811','terminal detail retains earlier Skip attribution');
select is((select outcome from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,null)),
  'no_pending_candidates','the legacy queue signature remains a pending-pass wrapper');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,
  :'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000015871',0,'skipped','00000000-0000-4000-8000-000000015897',pg_catalog.gen_random_uuid())),'approved','the last skipped row can be decided by another reviewer');
select is((select outcome||':'||coalesce(queue_json->>'nextResultId','null')||':'||(queue_json->>'recoveryAfterResultId') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015811','00000000-0000-4000-8000-000000015801','00000000-0000-4000-8000-000000015831',:'skip_run_id'::uuid,:'r4'::uuid,'skipped',:'r1'::uuid)),
  'selected_not_reviewable:null:'||:'r4'::text,'a stale last selection finishes instead of wrapping to an earlier skipped row');
set local role provena_migrator;
select is((select count(*)::integer from app.review_actions where action='skip' and feedback_event_id is not null),0,'Skip actions never link rejection feedback');
select is((select count(*)::integer from app.audit_events where action='candidate_review.skipped' and resource_id in (:'r1'::uuid,:'r2'::uuid,:'r3'::uuid,:'r4'::uuid)),5,'each intentional Skip appends one IDs-only audit event');

select * from finish();
rollback;
