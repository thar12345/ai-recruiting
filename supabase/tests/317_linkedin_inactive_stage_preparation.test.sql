begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261122165807'),'inactive preparation schema revision');
grant provena_web,provena_worker to postgres with inherit false, set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $f$ select ('00000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid $f$;
insert into auth.users(id) values(pg_temp.lid(31701));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(31711),pg_temp.lid(31701),'linkedin317@example.test','LinkedIn CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(31721),'LinkedIn stage','linkedin317','UTC',pg_temp.lid(31711));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.lid(31731),pg_temp.lid(31721),'Engineer','active','UTC',pg_temp.lid(31711));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(31741),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',pg_catalog.transaction_timestamp(),pg_temp.lid(31711));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.lid(31721),pg_temp.lid(31741),'123','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(31751),'https://www.linkedin.com/in/bridge/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,status,verified_at)
values(pg_temp.lid(31761),pg_temp.lid(31721),pg_temp.lid(31741),pg_temp.lid(31751),'601','Taylor Example',pg_temp.lid(31711),'connected',pg_catalog.transaction_timestamp());
set local role provena_web;
select is(private.attach_client_linkedin_sender(pg_temp.lid(31711),pg_temp.lid(31701),pg_temp.lid(31721),pg_temp.lid(31731),pg_temp.lid(31761),'Hiring manager',0,'attach317',pg_temp.lid(31790))->>'outcome','accepted','verified binding installed');
create temporary table results(name text primary key,result jsonb);
grant select,insert,update on results to provena_migrator,provena_worker,provena_web;
insert into results values('before',private.load_linkedin_sequence(pg_temp.lid(31711),pg_temp.lid(31701),pg_temp.lid(31731)));
insert into results values('save',private.save_linkedin_sequence(pg_temp.lid(31711),pg_temp.lid(31701),pg_temp.lid(31731),1,null,'Hi {first_name} from {company_name}','I am {sender_first_name}, {sender_title}',null,'save317',pg_temp.lid(31790)));
select is(private.review_linkedin_sequence(pg_temp.lid(31711),pg_temp.lid(31701),pg_temp.lid(31731),(select (result->>'versionId')::uuid from results where name='save'),2,(select (result#>>'{snapshot,sender,id}')::uuid from results where name='before'))->>'outcome','reviewed','exact immutable copy reviewed');
insert into results values('request',pg_catalog.jsonb_build_object('companyId',pg_temp.lid(31721),'roleId',pg_temp.lid(31731),'versionId',(select result->>'versionId' from results where name='save'),'senderContextId',(select result#>>'{snapshot,sender,id}' from results where name='before'),'enrollmentId',null,'stage','invite','expectedLockVersion','3','idempotencyKey',pg_temp.lid(31791),'correlationId',pg_temp.lid(31790)));
select is(private.request_linkedin_stage_preparation(pg_temp.lid(31711),pg_temp.lid(31701),'{}')->>'outcome','invalid_request','malformed request refused');
select is(private.request_linkedin_stage_preparation(pg_temp.lid(31712),pg_temp.lid(31701),(select result from results where name='request'))->>'outcome','actor_forbidden','wrong Member refused');
select is(private.request_linkedin_stage_preparation(pg_temp.lid(31711),pg_temp.lid(31701),(select result||'{"expectedLockVersion":"2"}'::jsonb from results where name='request'))->>'outcome','conflict','stale exact review revision refused');
insert into results values('created',private.request_linkedin_stage_preparation(pg_temp.lid(31711),pg_temp.lid(31701),(select result from results where name='request')));
select is((select result->>'outcome' from results where name='created'),'accepted','durable inactive stage requested');
select is(private.request_linkedin_stage_preparation(pg_temp.lid(31711),pg_temp.lid(31701),(select result from results where name='request')),(select result from results where name='created'),'same key exact replay returns original stage and outbox');
select is(private.request_linkedin_stage_preparation(pg_temp.lid(31711),pg_temp.lid(31701),(select result||'{"stage":"message"}'::jsonb from results where name='request'))->>'outcome','conflict','same key different stage refused');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_campaign_stages where role_id=pg_temp.lid(31731)),1,'one immutable cohort mapping');
select is((select count(*)::integer from app.linkedin_campaign_stage_effects where stage_id=(select (result->>'stageId')::uuid from results where name='created')),5,'all five effect intents persisted before any provider call');
select ok((select fixed_inputs_json ?& array['{sender_first_name}','{sender_title}','{role_title}','{company_name}'] and not(fixed_inputs_json?'{first_name}') from app.linkedin_campaign_stages where id=(select (result->>'stageId')::uuid from results where name='created')),'fixed cohort excludes per-candidate personal name');
select is((select payload_json->>'stageId' from app.outbox_events where id=(select (result->>'outboxEventId')::uuid from results where name='created')),(select result->>'stageId' from results where name='created'),'identifier-only canonical outbox points to stage');
select ok(not exists(select 1 from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where membership.role_id=pg_temp.lid(31731) and enrollment.channel='linkedin'),'request does not enroll any candidate');
set local role provena_worker;
insert into results values('claim',private.claim_linkedin_stage_preparation((select (result->>'stageId')::uuid from results where name='created')));
select is((select result->>'outcome' from results where name='claim'),'claimed','worker leases exact immutable original context');
select is(private.claim_linkedin_stage_preparation((select (result->>'stageId')::uuid from results where name='created'))->>'outcome','busy','second live lease cannot perform mutation');
select is(private.authorize_linkedin_stage_effect((select (result->>'stageId')::uuid from results where name='claim'),pg_temp.lid(31799),1,'list_create')->>'outcome','stale','foreign claim cannot authorize provider side effect');
select is(private.authorize_linkedin_stage_effect((select (result->>'stageId')::uuid from results where name='claim'),(select (result->>'claimToken')::uuid from results where name='claim'),1,'campaign_create')->>'outcome','held','campaign create requires write-once list first');
select is(private.record_linkedin_stage_effect((select (result->>'stageId')::uuid from results where name='claim'),(select (result->>'claimToken')::uuid from results where name='claim'),1,'list_create','100')->>'outcome','recorded','first completed list adopted');
select is(private.record_linkedin_stage_effect((select (result->>'stageId')::uuid from results where name='claim'),(select (result->>'claimToken')::uuid from results where name='claim'),1,'list_create','101')->>'outcome','conflict','write-once list cannot be silently replaced');
select is(private.record_linkedin_stage_effect((select (result->>'stageId')::uuid from results where name='claim'),(select (result->>'claimToken')::uuid from results where name='claim'),1,'campaign_create','200')->>'outcome','recorded','original fixed-sender draft adopted');
select is(private.settle_linkedin_stage_preparation((select (result->>'stageId')::uuid from results where name='claim'),(select (result->>'claimToken')::uuid from results where name='claim'),1,'blocked_schedule_verification','provider_schedule_unobservable')->>'outcome','settled','unobservable provider calendar remains explicit blocked gate');
select is(private.claim_linkedin_stage_preparation((select (result->>'stageId')::uuid from results where name='created'))->>'outcome','terminal','blocked calendar cannot silently become executable');
reset role;
select ok(not pg_catalog.has_function_privilege('provena_web','private.claim_linkedin_stage_preparation(uuid)','EXECUTE'),'web cannot claim private provider work');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.request_linkedin_stage_preparation(uuid,uuid,jsonb)','EXECUTE'),'worker cannot impersonate Member request');
select ok(not pg_catalog.has_table_privilege('provena_web','app.linkedin_campaign_stages','SELECT'),'web has no raw private stage table access');
select ok(not pg_catalog.has_table_privilege('provena_worker','app.linkedin_campaign_stage_effects','UPDATE'),'worker writes only through fenced doors');
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.aid(n integer) returns uuid language sql immutable as $function$
select ('31600000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
insert into auth.users(id) values(pg_temp.aid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.aid(11),pg_temp.aid(1),'linkedin316@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.aid(21),'Company A','linkedin316-a','UTC',pg_temp.aid(11)),(pg_temp.aid(22),'Company B','linkedin316-b','UTC',pg_temp.aid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.aid(31),pg_temp.aid(21),'Role A','active','UTC',pg_temp.aid(11)),
(pg_temp.aid(32),pg_temp.aid(21),'Role B','active','UTC',pg_temp.aid(11)),
(pg_temp.aid(33),pg_temp.aid(22),'Other company','active','UTC',pg_temp.aid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.aid(41),'heyreach','workspace','stage317-admission','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.aid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status)
values(pg_temp.aid(21),pg_temp.aid(41),'123','ready'),(pg_temp.aid(22),pg_temp.aid(41),'124','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url)
values(pg_temp.aid(51),'https://www.linkedin.com/in/manager-a/'),(pg_temp.aid(52),'https://www.linkedin.com/in/manager-b/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.aid(61),pg_temp.aid(21),pg_temp.aid(41),pg_temp.aid(51),'501','Taylor Example',pg_temp.aid(11),now()),
(pg_temp.aid(62),pg_temp.aid(22),pg_temp.aid(41),pg_temp.aid(52),'502','Robin Example',pg_temp.aid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
(pg_temp.aid(71),pg_temp.aid(21),pg_temp.aid(31),pg_temp.aid(11)),
(pg_temp.aid(72),pg_temp.aid(21),pg_temp.aid(32),pg_temp.aid(11)),
(pg_temp.aid(73),pg_temp.aid(22),pg_temp.aid(33),pg_temp.aid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.aid(81),pg_temp.aid(71),pg_temp.aid(21),1,1,pg_temp.aid(11),'cpl_edited',repeat('1',64)),
(pg_temp.aid(82),pg_temp.aid(72),pg_temp.aid(21),1,1,pg_temp.aid(11),'cpl_edited',repeat('2',64)),
(pg_temp.aid(83),pg_temp.aid(73),pg_temp.aid(22),1,1,pg_temp.aid(11),'cpl_edited',repeat('3',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,step.position,step.day_offset,step.subject,'<p>Plain email copy</p>','[]'::jsonb
from app.campaign_versions version cross join (values(1,0,'Hello'),(2,3,null)) step(position,day_offset,subject)
where version.id in (pg_temp.aid(81),pg_temp.aid(82),pg_temp.aid(83));
update app.campaigns set current_version_id=case id when pg_temp.aid(71) then pg_temp.aid(81) when pg_temp.aid(72) then pg_temp.aid(82) else pg_temp.aid(83) end
where id in (pg_temp.aid(71),pg_temp.aid(72),pg_temp.aid(73));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.aid(91),pg_temp.aid(71),pg_temp.aid(81),pg_temp.aid(11),'pub316-a',now(),repeat('1',64)),
(pg_temp.aid(92),pg_temp.aid(72),pg_temp.aid(82),pg_temp.aid(11),'pub316-b',now(),repeat('2',64)),
(pg_temp.aid(93),pg_temp.aid(73),pg_temp.aid(83),pg_temp.aid(11),'pub316-c',now(),repeat('3',64));
insert into app.people(id,full_name) values(pg_temp.aid(101),'Ada Example'),(pg_temp.aid(102),'...');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.aid(101),'linkedin_url','https://www.linkedin.com/in/ada-example/','linkedin.com/in/ada-example',true,now(),now()),
(pg_temp.aid(102),'linkedin_url','https://www.linkedin.com/in/no-name/','linkedin.com/in/no-name',true,now(),now());
create temporary table admission_candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on admission_candidates to provena_web,provena_worker;
insert into admission_candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id) values
(1,pg_temp.aid(31),pg_temp.aid(71),pg_temp.aid(81),pg_temp.aid(91),pg_temp.aid(101),pg_temp.aid(111)),
(2,pg_temp.aid(32),pg_temp.aid(72),pg_temp.aid(82),pg_temp.aid(92),pg_temp.aid(101),pg_temp.aid(112)),
(3,pg_temp.aid(33),pg_temp.aid(73),pg_temp.aid(83),pg_temp.aid(93),pg_temp.aid(101),pg_temp.aid(113)),
(4,pg_temp.aid(32),pg_temp.aid(72),pg_temp.aid(82),pg_temp.aid(92),pg_temp.aid(102),pg_temp.aid(114));
update admission_candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from admission_candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission316',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from admission_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.aid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from admission_candidates;
select result.outcome from admission_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.aid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
create temporary table admission_results(name text primary key,result jsonb);
grant select,insert on admission_results to provena_migrator,provena_worker;
insert into admission_results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(21),pg_temp.aid(31),pg_temp.aid(61),'',0,'attach316-a',pg_temp.aid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(21),pg_temp.aid(32),pg_temp.aid(61),'',0,'attach316-b',pg_temp.aid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(22),pg_temp.aid(33),pg_temp.aid(62),'',0,'attach316-c',pg_temp.aid(903)));
insert into admission_results values
('copy-a',private.save_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy316-a',pg_temp.aid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(32),1,null,'Hello','About the role',null,'copy316-b',pg_temp.aid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(33),1,null,'Hello {first_name}','About the role',null,'copy316-c',pg_temp.aid(903)));
insert into admission_results values('state-a',private.load_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(33)));
select is(private.activate_linkedin_role(pg_temp.aid(11),pg_temp.aid(999),pg_temp.aid(31),(select(result->>'versionId')::uuid from admission_results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-a'),2,'forbidden316',pg_temp.aid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(31),(select(result->>'versionId')::uuid from admission_results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-a'),2,'unreviewed316',pg_temp.aid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(31),(select(result->>'versionId')::uuid from admission_results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(32),(select(result->>'versionId')::uuid from admission_results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(33),(select(result->>'versionId')::uuid from admission_results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-c'));
insert into admission_results values
('activate-a',private.activate_linkedin_role(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(31),(select(result->>'versionId')::uuid from admission_results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-a'),3,'activate316-a',pg_temp.aid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(32),(select(result->>'versionId')::uuid from admission_results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-b'),3,'activate316-b',pg_temp.aid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(33),(select(result->>'versionId')::uuid from admission_results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-c'),3,'activate316-c',pg_temp.aid(903)));
select is((select result->>'outcome' from admission_results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.aid(11),pg_temp.aid(1),pg_temp.aid(31),(select(result->>'versionId')::uuid from admission_results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from admission_results where name='state-a'),3,'activate316-a',pg_temp.aid(901))->>'outcome','replayed','activation replay keeps original durable authority');
set local role provena_worker;
insert into admission_results values('admit-a',private.admit_linkedin_candidate(pg_temp.aid(111),pg_temp.aid(901)));
select is((select result->>'outcome' from admission_results where name='admit-a'),'admitted','published no-email candidate admitted atomically');
select is(private.admit_linkedin_candidate(pg_temp.aid(111),pg_temp.aid(901))->>'enrollmentId',(select result->>'enrollmentId' from admission_results where name='admit-a'),'duplicate admission returns same enrollment');
select is(private.admit_linkedin_candidate(pg_temp.aid(112),pg_temp.aid(902))->>'reason','concurrent_outreach','another role cannot concurrently own outreach');
select is(private.admit_linkedin_candidate(pg_temp.aid(113),pg_temp.aid(903))->>'outcome','admitted','another company remains independent');
select is(private.admit_linkedin_candidate(pg_temp.aid(114),pg_temp.aid(902))->>'outcome','admitted','unused candidate name and sender title are not prerequisites');

reset role;
set local role provena_migrator;
update app.sequence_enrollments enrollment set created_at=pg_catalog.transaction_timestamp()-case membership.role_id when pg_temp.aid(31) then interval '3 days' when pg_temp.aid(32) then interval '2 days' else interval '1 day' end
from app.campaign_memberships membership where membership.id=enrollment.campaign_membership_id and membership.role_id in (pg_temp.aid(31),pg_temp.aid(32),pg_temp.aid(33));
update app.linkedin_sender_accounts set status='disconnected' where id=pg_temp.aid(61);
set local role provena_worker;
insert into admission_results values('pending-stages',private.list_pending_linkedin_stage_requests(2));
select is((select pg_catalog.jsonb_array_length(result) from admission_results where name='pending-stages'),2,'bounded recovery includes transiently unhealthy cohorts');
select is(private.request_linkedin_stage_for_enrollment((select (result->>0)::uuid from admission_results where name='pending-stages'),'invite',pg_temp.aid(950))->>'outcome','accepted','unhealthy original sender still receives durable inactive intent');
select is(private.request_linkedin_stage_for_enrollment((select (result->>1)::uuid from admission_results where name='pending-stages'),'invite',pg_temp.aid(951))->>'outcome','accepted','second held cohort does not remain an orphan');
insert into admission_results values('pending-after-held',private.list_pending_linkedin_stage_requests(2));
select is((select pg_catalog.jsonb_array_length(result) from admission_results where name='pending-after-held'),1,'next sweep advances beyond an entire held batch');
select is((select result->>0 from admission_results where name='pending-after-held'),private.admit_linkedin_candidate(pg_temp.aid(113),pg_temp.aid(953))->>'enrollmentId','healthy later cohort remains discoverable');
insert into admission_results values('healthy-stage',private.request_linkedin_stage_for_enrollment((select (result->>0)::uuid from admission_results where name='pending-after-held'),'invite',pg_temp.aid(952)));
select is((select result->>'outcome' from admission_results where name='healthy-stage'),'accepted','healthy later cohort persists');
select is(private.recover_linkedin_stage_preparations(2)->0->>'stageId',(select result->>'stageId' from admission_results where name='healthy-stage'),'unhealthy oldest stages do not starve healthy recovery');
select is(private.list_pending_linkedin_stage_requests(2),'[]'::jsonb,'all exact cohorts now have durable recovery state');
reset role;
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_campaign_stages'::regclass),'stage mappings have RLS');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_campaign_stage_effects'::regclass),'stage effect intents have RLS');
select ok(pg_catalog.has_table_privilege('provena_backup','app.linkedin_campaign_stages','SELECT'),'canonical mappings included in backup boundary');
select ok(pg_catalog.has_function_privilege('provena_worker','private.list_pending_linkedin_stage_requests(integer)','EXECUTE'),'worker can recover missed enrollment events');
select ok(not pg_catalog.has_function_privilege('provena_web','private.list_pending_linkedin_stage_requests(integer)','EXECUTE'),'web cannot sweep unscoped enrollment IDs');
select * from finish();
rollback;
