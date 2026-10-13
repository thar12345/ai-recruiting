begin;

select plan(47);

select has_function('private','reject_reviewed_candidate',array[
  'uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid',
  'text','text','integer','uuid','uuid','text'
],'candidate rejection function exists');
select function_privs_are('private','reject_reviewed_candidate',array[
  'uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid',
  'text','text','integer','uuid','uuid','text'
],'provena_web',array['EXECUTE'],'web can execute candidate rejection');
select function_privs_are('private','reject_reviewed_candidate',array[
  'uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid',
  'text','text','integer','uuid','uuid','text'
],'authenticated',array[]::text[],'browser role cannot execute candidate rejection');

grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000015701');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','reject-review@example.test','Reject Review');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015721','Reject Co','reject-co','UTC','00000000-0000-4000-8000-000000015711');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015731','00000000-0000-4000-8000-000000015721','Reject Role','active','UTC','00000000-0000-4000-8000-000000015711');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000015741','00000000-0000-4000-8000-000000015731');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015751','00000000-0000-4000-8000-000000015741',1,'human_edit',1,'reject-v1','{}','00000000-0000-4000-8000-000000015711');
insert into app.role_brain_items(id,role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015752','00000000-0000-4000-8000-000000015751','moves_too_often','anti_pattern','Moves too often for this team',0,'human_authored','00000000-0000-4000-8000-000000015711');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015751',latest_approved_version_id='00000000-0000-4000-8000-000000015751'
where id='00000000-0000-4000-8000-000000015741';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000015761','00000000-0000-4000-8000-000000015731');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015771','00000000-0000-4000-8000-000000015761',1,'human_edit','00000000-0000-4000-8000-000000015751',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Reject fixture','00000000-0000-4000-8000-000000015711');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000015771',latest_approved_version_id='00000000-0000-4000-8000-000000015771'
where id='00000000-0000-4000-8000-000000015761';
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701',
  '00000000-0000-4000-8000-000000015731','00000000-0000-4000-8000-000000015771',
  null,300,null,'reject-run',pg_catalog.gen_random_uuid()) \gset reject_
select claim_token from private.claim_sourcing_run(:'reject_job_id'::uuid) \gset reject_claim_
select outcome from private.persist_sourcing_run_chunk(:'reject_job_id'::uuid,:'reject_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','reject-person-'||n,'linkedinUrl','https://www.linkedin.com/in/reject-'||n,
    'firstName','Reject','lastName',n::text,'fullName','Reject '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Reject '||n,
      'linkedinUrl','https://www.linkedin.com/in/reject-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5('reject-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,5)n));
select outcome from private.complete_sourcing_run(:'reject_job_id'::uuid,:'reject_claim_claim_token'::uuid,5,5,null);
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'reject_run_id'::uuid)),
  '5:5:0','rejection fixtures use fully evaluated completed-run evidence');
select id r1,candidacy_id c1,profile_snapshot_id p1,person_id person1 from app.sourcing_run_results where sourcing_run_id=:'reject_run_id'::uuid and match_rank=1 \gset
select id r2,candidacy_id c2,profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id=:'reject_run_id'::uuid and match_rank=2 \gset
select id r3,candidacy_id c3,profile_snapshot_id p3 from app.sourcing_run_results where sourcing_run_id=:'reject_run_id'::uuid and match_rank=3 \gset
select id r4,candidacy_id c4,profile_snapshot_id p4 from app.sourcing_run_results where sourcing_run_id=:'reject_run_id'::uuid and match_rank=4 \gset
select id r5,candidacy_id c5,profile_snapshot_id p5 from app.sourcing_run_results where sourcing_run_id=:'reject_run_id'::uuid and match_rank=5 \gset
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015732','00000000-0000-4000-8000-000000015721','Other Role','active','UTC','00000000-0000-4000-8000-000000015711');
select candidacy_id from private.open_candidacy(
  '00000000-0000-4000-8000-000000015732',:'person1'::uuid,'system',null,null,null,null,
  'candidate_rejection_role_isolation',null,now(),null,null) \gset other_
select count(*) suppression_count from app.company_suppressions \gset before_
select count(*) outbox_count from app.outbox_events \gset before_

set local role provena_web;
select is((select (run_json #>> '{rejectionReasons,standardCatalogVersion}')||':'||
  (run_json #>> '{rejectionReasons,brain,0,text}') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,array[]::uuid[],false) where run_json is not null),
  '1:Moves too often for this team','the facets read returns the versioned standard catalog and exact current Brain reason');

select outcome,receipt_json from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending',
  '00000000-0000-4000-8000-000000015781','00000000-0000-4000-8000-000000015782','standard','too_senior',1,null,null,'Leadership scope mismatch') \gset standard_
select is(:'standard_outcome'::text,'rejected','a standard quick pick rejects the candidate');
reset role;
select is((select action::text||':'||(feedback_event_id is not null)::text from app.review_actions where id=(:'standard_receipt_json'::jsonb->>'reviewActionId')::uuid),'reject:true','the rejection action links its feedback');
select is((select current_pipeline_state::text||':'||lock_version from app.candidacies where id=:'c1'::uuid),'cpl_rejected:1','the candidate transitions to cpl_rejected once');
select is((select review_disposition||':'||(reviewed_at is not null)::text from app.sourcing_run_results where id=:'r1'::uuid),'rejected:true','the exact run result is marked rejected');
select is((select (structured_feedback_json->>'sourceCatalogVersion')||':'||(structured_feedback_json->>'sourceText')||':'||(structured_feedback_json->>'note') from app.feedback_events where id=(:'standard_receipt_json'::jsonb->>'feedbackEventId')::uuid),'1:Too senior:Leadership scope mismatch','feedback snapshots the exact catalog version, text and note');
select is((select reason from app.candidate_state_events where id=(:'standard_receipt_json'::jsonb->>'stateEventId')::uuid),E'Too senior\n\nLeadership scope mismatch','the state event carries the validated human-readable reason');
select is((select after_json->>'feedbackEventId' from app.audit_events where id=(:'standard_receipt_json'::jsonb->>'auditEventId')::uuid),:'standard_receipt_json'::jsonb->>'feedbackEventId','audit evidence links the exact feedback id without its body');
select is((select response_json from app.idempotency_records where scope='candidate-review-approve:00000000-0000-4000-8000-000000015711' and idempotency_key='00000000-0000-4000-8000-000000015781'),:'standard_receipt_json'::jsonb,'the durable receipt stores the exact response');
set local role provena_web;
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015781',pg_catalog.gen_random_uuid(),
  'standard','too_senior',1,null,null,'Leadership scope mismatch')),'replayed','an exact rejection retry returns its receipt');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015781',pg_catalog.gen_random_uuid(),
  'standard','too_junior',1,null,null,'Leadership scope mismatch')),'idempotency_conflict','the same key cannot change rejection reason');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015781',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'idempotency_conflict','an old approval caller cannot reuse a rejection key');
select is((select count(*)::text from private.load_ready_pool('00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731') where row_json->>'candidacyId'=:'c1'::text),'0','a rejected candidacy is absent from Ready');
set local role provena_migrator;
select is((select current_pipeline_state::text||':'||lock_version from app.candidacies where id=:'other_candidacy_id'::uuid),'surfaced:0','rejecting one Role leaves the same Person candidacy on another Role unchanged');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015790','00000000-0000-4000-8000-000000015721','00000000-0000-4000-8000-000000015731','00000000-0000-4000-8000-000000015711');
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
  ('00000000-0000-4000-8000-000000015791','00000000-0000-4000-8000-000000015790','00000000-0000-4000-8000-000000015721',1,1,'00000000-0000-4000-8000-000000015711','cpl_edited',pg_catalog.repeat('a',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values
  ('00000000-0000-4000-8000-000000015791',1,0,'Hello','<p>Hello.</p>','[]'),
  ('00000000-0000-4000-8000-000000015791',2,3,null,'<p>Following up.</p>','[]');
update app.campaigns set current_version_id='00000000-0000-4000-8000-000000015791',
  client_reviewed_version_id='00000000-0000-4000-8000-000000015791',client_reviewed_by_member_id='00000000-0000-4000-8000-000000015711',client_reviewed_at=now()
where id='00000000-0000-4000-8000-000000015790';
set local role provena_web;
select is((select outcome||':'||(excluded_json->'excluded'->0->>'reason') from private.publish_campaign_members(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',
  array[:'c1'::uuid],'reject-direct-publish','00000000-0000-4000-8000-000000015792')),
  'nothing_published:not_in_ready_pool','direct Publish refuses a rejected candidacy as outside Ready');

select outcome,receipt_json from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015783',pg_catalog.gen_random_uuid(),
  'brain',null,null,'00000000-0000-4000-8000-000000015752','00000000-0000-4000-8000-000000015751','Observed repeated short stays') \gset brain_
select is(:'brain_outcome'::text,'rejected','a current approved Brain reason rejects the candidate');
reset role;
select is((select (structured_feedback_json->>'sourceStableKey')||':'||(structured_feedback_json->>'sourceText') from app.feedback_events where id=(:'brain_receipt_json'::jsonb->>'feedbackEventId')::uuid),'moves_too_often:Moves too often for this team','Brain feedback snapshots stable identity and exact text');

set local role provena_web;
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015784',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,U&'\FEFF')),'reason_required','SQL refuses a BOM-only custom reason');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015785',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,U&'\0085')),'reason_required','SQL refuses a NEL-only custom reason');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015789',pg_catalog.gen_random_uuid(),
  'standard',null,1,null,null,null)),'reason_invalid','SQL refuses a standard reason with no code');
set local role provena_migrator;
select is((select count(*)::integer from app.idempotency_records where idempotency_key in ('00000000-0000-4000-8000-000000015784','00000000-0000-4000-8000-000000015785','00000000-0000-4000-8000-000000015789')),0,'invalid reasons leave no receipt residue');

insert into app.role_brain_versions(id,role_brain_id,version_number,parent_version_id,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015753','00000000-0000-4000-8000-000000015741',2,'00000000-0000-4000-8000-000000015751','human_edit',1,'reject-v2','{}','00000000-0000-4000-8000-000000015711');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015753',latest_approved_version_id='00000000-0000-4000-8000-000000015753' where id='00000000-0000-4000-8000-000000015741';
set local role provena_web;
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015786',pg_catalog.gen_random_uuid(),
  'brain',null,null,'00000000-0000-4000-8000-000000015752','00000000-0000-4000-8000-000000015751',null)),'reason_stale','a superseded Brain option is refused for a new write');
select outcome,receipt_json from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015787',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,'Not enough hands-on ownership') \gset custom_
select is(:'custom_outcome'::text,'rejected','a custom reason rejects after a stale quick pick is refused');
reset role;
select is((select reason_text from app.feedback_events where id=(:'custom_receipt_json'::jsonb->>'feedbackEventId')::uuid),'Not enough hands-on ownership','custom feedback preserves exact validated text');

set local role provena_web;
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015788',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb) \gset approved_
select is(:'approved_outcome'::text,'approved','approval with a reason remains operational');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015788',pg_catalog.gen_random_uuid(),
  'standard','wrong_industry',1,null,null,null)),'idempotency_conflict','rejection cannot reuse a legacy approval key');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015787',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,'Not enough hands-on ownership')),'replayed','an exact committed custom replay survives later state and Brain changes');
reset role;
select is((select count(*)::integer from app.review_actions where sourcing_run_result_id in (:'r1'::uuid,:'r2'::uuid,:'r3'::uuid,:'r4'::uuid)),4,'exactly one terminal action exists per result');
select is((select count(*)::integer from app.feedback_events where kind='cpl_rejection' and role_id='00000000-0000-4000-8000-000000015731'),3,'exactly one rejection feedback exists per rejected result');
select is((select count(*)::integer from app.candidate_state_events where candidacy_id in (:'c1'::uuid,:'c2'::uuid,:'c3'::uuid) and to_state='cpl_rejected'),3,'each rejection has exactly one state event');
set local role provena_web;
select is((select (run_json->>'approvedCount')||':'||(run_json->>'rejectedCount') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,array[]::uuid[],false) where run_json is not null),
  '1:3','facet counts agree with terminal dispositions');
select is((select row_json->'decision'->'feedback'->>'sourceText' from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',:'reject_run_id'::uuid,array[:'r1'::uuid],false) where row_json is not null),
  'Too senior','the facets read the historical snapshot rather than translating the code');
reset role;
select is((select count(*) from app.company_suppressions),:'before_suppression_count'::bigint,'rejection does not change Company suppression');
select is((select count(*) from app.outbox_events),:'before_outbox_count'::bigint,'rejection creates no provider or worker intent');
select is((select count(*)::integer from app.campaign_memberships where candidacy_id in (:'c1'::uuid,:'c2'::uuid,:'c3'::uuid)),0,'rejection creates no campaign membership');

set local role provena_migrator;
create function pg_temp.fail_late_rejection_audit() returns trigger language plpgsql as $function$
begin
  if new.action='candidate_review.rejected' then
    raise exception 'synthetic late rejection failure';
  end if;
  return new;
end
$function$;
create trigger fail_late_rejection_audit before insert on app.audit_events
for each row execute function pg_temp.fail_late_rejection_audit();
create temporary table rejected_failure(message text) on commit drop;
create temporary table rejection_failure_fixture on commit drop as
select :'reject_run_id'::uuid run_id, :'r5'::uuid result_id, :'c5'::uuid candidacy_id, :'p5'::uuid profile_snapshot_id;
do $block$
declare
  fixture record;
begin
  select * into fixture from pg_temp.rejection_failure_fixture;
  perform * from private.reject_reviewed_candidate(
    '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015731',fixture.run_id,
    fixture.result_id,fixture.candidacy_id,fixture.profile_snapshot_id,'00000000-0000-4000-8000-000000015771',0,'pending','00000000-0000-4000-8000-000000015793',pg_catalog.gen_random_uuid(),
    'standard','too_junior',1,null,null,null);
exception when others then
  insert into pg_temp.rejected_failure values (sqlerrm);
end
$block$;
drop trigger fail_late_rejection_audit on app.audit_events;
select is((select message from rejected_failure),'synthetic late rejection failure','a late protected-command failure reaches the caller');
select is((select count(*)::integer from app.feedback_events where candidacy_id=:'c5'::uuid),0,'late failure rolls back rejection feedback');
select is((select count(*)::integer from app.review_actions where candidacy_id=:'c5'::uuid),0,'late failure rolls back the linked review action');
select is((select count(*)::integer from app.candidate_state_events where candidacy_id=:'c5'::uuid and to_state='cpl_rejected'),0,'late failure rolls back the rejection state event');
select is((select current_pipeline_state::text||':'||lock_version from app.candidacies where id=:'c5'::uuid),'surfaced:0','late failure rolls back candidacy state and lock');
select is((select review_disposition from app.sourcing_run_results where id=:'r5'::uuid),'pending','late failure rolls back result disposition');
select is((select count(*)::integer from app.audit_events where resource_id=:'r5'::uuid and action='candidate_review.rejected'),0,'late failure rolls back audit evidence');
select is((select count(*)::integer from app.idempotency_records where scope='candidate-review-approve:00000000-0000-4000-8000-000000015711' and idempotency_key='00000000-0000-4000-8000-000000015793'),0,'late failure rolls back the durable receipt');

select * from finish();
rollback;
