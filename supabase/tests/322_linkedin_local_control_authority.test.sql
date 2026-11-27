begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261126221000'),'local LinkedIn control revision recorded');
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32200000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin322@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin322-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin322-b','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),
(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11)),
(pg_temp.lid(33),pg_temp.lid(22),'Other company','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status)
values(pg_temp.lid(21),pg_temp.lid(41),'123','ready'),(pg_temp.lid(22),pg_temp.lid(41),'124','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url)
values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-a/'),(pg_temp.lid(52),'https://www.linkedin.com/in/manager-b/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'501','Taylor Example',pg_temp.lid(11),now()),
(pg_temp.lid(62),pg_temp.lid(22),pg_temp.lid(41),pg_temp.lid(52),'502','Robin Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11)),
(pg_temp.lid(72),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(11)),
(pg_temp.lid(73),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('1',64)),
(pg_temp.lid(82),pg_temp.lid(72),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('2',64)),
(pg_temp.lid(83),pg_temp.lid(73),pg_temp.lid(22),1,1,pg_temp.lid(11),'cpl_edited',repeat('3',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,step.position,step.day_offset,step.subject,'<p>Plain email copy</p>','[]'::jsonb
from app.campaign_versions version cross join (values(1,0,'Hello'),(2,3,null)) step(position,day_offset,subject)
where version.id in (pg_temp.lid(81),pg_temp.lid(82),pg_temp.lid(83));
update app.campaigns set current_version_id=case id when pg_temp.lid(71) then pg_temp.lid(81) when pg_temp.lid(72) then pg_temp.lid(82) else pg_temp.lid(83) end
where id in (pg_temp.lid(71),pg_temp.lid(72),pg_temp.lid(73));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub322-a',now(),repeat('1',64)),
(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub322-b',now(),repeat('2',64)),
(pg_temp.lid(93),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(11),'pub322-c',now(),repeat('3',64));
insert into app.people(id,full_name) values(pg_temp.lid(101),'Ada Example'),(pg_temp.lid(102),'...');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.lid(101),'linkedin_url','https://www.linkedin.com/in/ada-example/','linkedin.com/in/ada-example',true,now(),now()),
(pg_temp.lid(102),'linkedin_url','https://www.linkedin.com/in/no-name/','linkedin.com/in/no-name',true,now(),now());
create temporary table candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on candidates to provena_web,provena_worker;
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id) values
(1,pg_temp.lid(31),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(91),pg_temp.lid(101),pg_temp.lid(111)),
(2,pg_temp.lid(32),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(92),pg_temp.lid(101),pg_temp.lid(112)),
(3,pg_temp.lid(33),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(93),pg_temp.lid(101),pg_temp.lid(113)),
(4,pg_temp.lid(32),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(92),pg_temp.lid(102),pg_temp.lid(114));
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission322',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
create temporary table results(name text primary key,result jsonb);
grant select,insert on results to provena_migrator,provena_worker;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach322-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach322-b',pg_temp.lid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach322-c',pg_temp.lid(903)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy322-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy322-b',pg_temp.lid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),1,null,'Hello {first_name}','About the role',null,'copy322-c',pg_temp.lid(903)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33)));
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'forbidden322',pg_temp.lid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'unreviewed322',pg_temp.lid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'));
insert into results values
('activate-a',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate322-a',pg_temp.lid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'),3,'activate322-b',pg_temp.lid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'),3,'activate322-c',pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate322-a',pg_temp.lid(901))->>'outcome','replayed','activation replay keeps original durable authority');
set local role provena_worker;
insert into results values('admit-a',private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='admit-a'),'admitted','published no-email candidate admitted atomically');
select is(private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901))->>'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'duplicate admission returns same enrollment');
select is(private.admit_linkedin_candidate(pg_temp.lid(112),pg_temp.lid(902))->>'reason','concurrent_outreach','another role cannot concurrently own outreach');
insert into results values('admit-c',private.admit_linkedin_candidate(pg_temp.lid(113),pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='admit-c'),'admitted','another company remains independent');
select is(private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902))->>'outcome','admitted','unused candidate name and sender title are not prerequisites');
reset role;
set local role provena_web;

grant update on results to provena_worker,provena_migrator;
set local role provena_migrator;
insert into app.people(id,full_name) values(pg_temp.lid(103),'Bea Example');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.lid(103),'linkedin_url','https://www.linkedin.com/in/bea-example/','linkedin.com/in/bea-example',true,now(),now());
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id)
values(5,pg_temp.lid(31),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(91),pg_temp.lid(103),pg_temp.lid(115));
update candidates set candidacy_id=opened.candidacy_id from private.open_candidacy(pg_temp.lid(31),pg_temp.lid(103),'system',null,null,null,null,'ledger322',null,now(),null,null) opened where slot=5;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result where fixture.slot=5;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates where slot=5;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result where fixture.slot=5;
set local role provena_worker;
insert into results values('admit-bea',private.admit_linkedin_candidate(pg_temp.lid(115),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='admit-bea'),'admitted','second recipient admitted through canonical policy');
insert into results values('stage-a',private.request_linkedin_stage_for_enrollment((select(result->>'enrollmentId')::uuid from results where name='admit-a'),'invite',pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='stage-a'),'accepted','stage request retains original strict wire response');
insert into results values('part-a',private.ensure_linkedin_stage_participation((select(result->>'enrollmentId')::uuid from results where name='admit-a'),(select(result->>'stageId')::uuid from results where name='stage-a'),pg_temp.lid(901))),
('part-bea',private.ensure_linkedin_stage_participation((select(result->>'enrollmentId')::uuid from results where name='admit-bea'),(select(result->>'stageId')::uuid from results where name='stage-a'),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='part-a'),'replayed','participation was already bound atomically by stage request');
select is((select result->>'outcome' from results where name='part-bea'),'replayed','same exact stage request binds complete frozen cohort');
select is(private.ensure_linkedin_stage_participation((select(result->>'enrollmentId')::uuid from results where name='admit-c'),(select(result->>'stageId')::uuid from results where name='stage-a'),pg_temp.lid(901))->>'outcome','conflict','cross-company original enrollment cannot attach to a stage');
select is(private.ensure_linkedin_delivery_effect_subject('import',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-a')],pg_temp.lid(901))->>'outcome','not_ready','unknown provider resources cannot become an effect subject');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_stage_participations),2,'one stage has two immutable original associations');
select is((select count(*)::integer from app.outreach_contact_history where company_id in (pg_temp.lid(21),pg_temp.lid(22))),0,'association alone never creates actual contact');
update app.linkedin_campaign_stages set provider_list_id='100',provider_campaign_id='200' where id=(select(result->>'stageId')::uuid from results where name='stage-a');
set local role provena_worker;
insert into results values('import-a',private.ensure_linkedin_delivery_effect_subject('import',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-a')],pg_temp.lid(901))),
('import-bea',private.ensure_linkedin_delivery_effect_subject('import',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-bea')],pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='import-a'),'created','one immutable import subject is registered without HTTP authority');
select is(private.ensure_linkedin_delivery_effect_subject('import',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-a')],pg_temp.lid(901))->>'outcome','replayed','registration replay retains the same subject identity');
select is(private.ensure_linkedin_delivery_effect_subject('start',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-a')],pg_temp.lid(901))->>'outcome','not_ready','an import that never reached its mark is not in the provider campaign, so it is not Start scope');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-a'),0,pg_catalog.jsonb_build_object('kind','acknowledgment','observedAt',now(),'providerCampaignId','200'))->>'outcome','recorded','acknowledgment is recorded separately from actual membership/contact');
select is(private.ensure_linkedin_delivery_effect_subject('start',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-bea')],pg_temp.lid(901))->>'outcome','conflict','Start cannot omit a possibly imported recipient');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-bea'),0,pg_catalog.jsonb_build_object('kind','unknown','observedAt',now(),'reasonCode','mutation_unresolved'))->>'outcome','recorded','lost import response remains explicit uncertainty');
set local role provena_migrator;
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.lid(34),pg_temp.lid(21),'Not activated','active','UTC',pg_temp.lid(11));
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(74),pg_temp.lid(21),pg_temp.lid(34),pg_temp.lid(11));
set local role provena_web;
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(34),'expectedGeneration',1,'idempotencyKey',pg_temp.lid(953),'correlationId',pg_temp.lid(901)))->>'outcome','not_activated','pause before activation does not fabricate activation or a Resume path');
set local role provena_web;
select is(private.load_linkedin_control_state(pg_temp.lid(999),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31))->>'outcome','actor_forbidden','inactive Member cannot load control authority');
select is(private.load_linkedin_control_state(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(31))->>'outcome','not_found','control read enforces exact Company/Role scope');
insert into results values('control-state',private.load_linkedin_control_state(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31)));
select is((select result->>'generation' from results where name='control-state'),'1','control read returns canonical activation generation for pause CAS');
insert into results values('stop-c-command',pg_catalog.jsonb_build_object('companyId',pg_temp.lid(22),'roleId',pg_temp.lid(33),'enrollmentId',(select result->>'enrollmentId' from results where name='admit-c'),'expectedStatus','pending','idempotencyKey',pg_temp.lid(941),'correlationId',pg_temp.lid(901)));
insert into results values('stop-c',private.stop_linkedin_enrollment(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='stop-c-command')));
select is((select result->>'outcome' from results where name='stop-c'),'stopped','truly never-attempted work finishes locally without false remote debt');
select is(private.stop_linkedin_enrollment(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='stop-c-command')),(select result from results where name='stop-c'),'manual Stop receipt replay preserves exact response');
select is(private.stop_linkedin_enrollment(pg_temp.lid(11),pg_temp.lid(1),(select result||pg_catalog.jsonb_build_object('expectedStatus','active') from results where name='stop-c-command'))->>'outcome','conflict','same Stop key with changed payload is refused');
set local role provena_migrator;
select ok((select pg_catalog.bool_and(released_at is not null) from app.outreach_person_reservations where enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-c')),'local no-dispatch Stop uses existing proven ownership release');
select is((select count(*)::integer from app.linkedin_control_intents where role_id=pg_temp.lid(33) and kind='stop'),0,'pure local Stop invents no remote cancellation obligation');
select is((select count(*)::integer from app.linkedin_control_intents where role_id=pg_temp.lid(33) and kind='local_stop'),1,'terminal local stop policy remains durable');

set local role provena_worker;
insert into results values('admit-d',private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902)));
insert into results values('stage-d',private.request_linkedin_stage_for_enrollment((select(result->>'enrollmentId')::uuid from results where name='admit-d'),'invite',pg_temp.lid(902)));
insert into results values('part-d',private.ensure_linkedin_stage_participation((select(result->>'enrollmentId')::uuid from results where name='admit-d'),(select(result->>'stageId')::uuid from results where name='stage-d'),pg_temp.lid(902)));
set local role provena_migrator;
update app.linkedin_campaign_stages set provider_list_id='310',provider_campaign_id='410' where id=(select(result->>'stageId')::uuid from results where name='stage-d');
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where id=(select(result->>'enrollmentId')::uuid from results where name='admit-d');
select private.append_linkedin_enrollment_control((select(result->>'enrollmentId')::uuid from results where name='admit-d'),'manual_stop','terminal-control322',pg_temp.lid(902));
select ok((select pg_catalog.bool_and(released_at is null) from app.outreach_person_reservations where enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-d')),'descendant-only local Stop need not acquire ancestor locks to release ownership');
set local role provena_worker;
select is(private.ensure_linkedin_delivery_effect_subject('import',(select(result->>'stageId')::uuid from results where name='stage-d'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-d')],pg_temp.lid(902))->>'outcome','not_ready','terminal local Stop wins against a later NEW subject even before reservation release');
set local role provena_migrator;
savepoint email_sender_guard;
update app.campaigns set status='paused',launched_version_id=pg_temp.lid(82),launched_at=now(),client_reviewed_version_id=pg_temp.lid(82),client_reviewed_by_member_id=pg_temp.lid(11),client_reviewed_at=now() where id=pg_temp.lid(72);
set local role provena_web;
select is(private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'Director',0,pg_temp.lid(950)::text,pg_temp.lid(902))->>'outcome','state_conflict','Email pause alone cannot authorize a LinkedIn sender/title replacement');
rollback to email_sender_guard;
set local role provena_web;
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(32),'expectedGeneration',1,'idempotencyKey',pg_temp.lid(951),'correlationId',pg_temp.lid(902)))->>'outcome','paused','never-contacted original cohort can obtain canonical LinkedIn pause');
select is(private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'Director',0,pg_temp.lid(952)::text,pg_temp.lid(902))->>'outcome','accepted','strictly quiescent LinkedIn pause permits prospective metadata correction');
set local role provena_migrator;
select is((select linkedin_sender_context_id from app.sequence_enrollments where id=(select(result->>'enrollmentId')::uuid from results where name='admit-d')),(select(result#>>'{participation,senderContextId}')::uuid from results where name='part-d'),'prospective correction never retargets original enrollment/context');

savepoint email_pause;
update app.campaigns set status='paused',launched_version_id=pg_temp.lid(81),launched_at=now(),client_reviewed_version_id=pg_temp.lid(81),client_reviewed_by_member_id=pg_temp.lid(11),client_reviewed_at=now() where id=pg_temp.lid(71);
set local role provena_web;
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)])#>>'{members,0,campaignPaused}','false','Email pause does not fabricate LinkedIn pause in the canonical Members DTO');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'email-pause322',pg_temp.lid(901))->>'outcome','activated','LinkedIn activation is independent of synthetic Email pause facts');
set local role provena_worker;
select is(private.request_linkedin_stage_for_enrollment((select(result->>'enrollmentId')::uuid from results where name='admit-a'),'message',pg_temp.lid(901))->>'outcome','accepted','inactive LinkedIn preparation is independent of Email pause');
rollback to email_pause;

set local role provena_worker;
insert into results values('stage-message',private.request_linkedin_stage_for_enrollment((select(result->>'enrollmentId')::uuid from results where name='admit-a'),'message',pg_temp.lid(901)));
insert into results values('pre-pause-claim',private.claim_linkedin_stage_preparation((select(result->>'stageId')::uuid from results where name='stage-message')));
select is((select result->>'outcome' from results where name='pre-pause-claim'),'claimed','inactive preparation may claim before local pause');
set local role provena_web;
insert into results values('pause-command',pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'expectedGeneration',1,'idempotencyKey',pg_temp.lid(942),'correlationId',pg_temp.lid(901)));
select is(private.pause_linkedin_role(pg_temp.lid(999),pg_temp.lid(1),(select result from results where name='pause-command'))->>'outcome','actor_forbidden','pause requires active exact Member identity');
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||pg_catalog.jsonb_build_object('companyId',pg_temp.lid(22)) from results where name='pause-command'))->>'outcome','not_found','pause refuses another Company scope');
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||'{"expectedGeneration":2}'::jsonb from results where name='pause-command'))->>'outcome','conflict','stale optimistic generation cannot pause a different authority state');
insert into results values('paused',private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='pause-command')));
select is((select result->>'outcome' from results where name='paused'),'paused','manual LinkedIn pause is a local authority change');
select is((select result->>'generation' from results where name='paused'),'2','pause advances the same activation generation');
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='pause-command')),(select result from results where name='paused'),'pause receipt replay cannot advance authority or duplicate requests');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)])#>>'{members,0,campaignPaused}','true','LinkedIn pause is canonical even when Email remains active/draft');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate322-a',pg_temp.lid(901))->>'outcome','role_unavailable','Activate cannot silently Resume, including replay of old activation intent');
set local role provena_worker;
select is(private.authorize_linkedin_stage_effect((select(result->>'stageId')::uuid from results where name='pre-pause-claim'),(select(result->>'claimToken')::uuid from results where name='pre-pause-claim'),1,'list_create')->>'outcome','held','a pre-pause preparation claim cannot admit a later provider mutation');
select is(private.record_linkedin_stage_effect((select(result->>'stageId')::uuid from results where name='pre-pause-claim'),(select(result->>'claimToken')::uuid from results where name='pre-pause-claim'),1,'list_create','110')->>'outcome','recorded','late inactive resource evidence remains recordable after local pause');
select is(private.request_linkedin_stage_for_enrollment((select(result->>'enrollmentId')::uuid from results where name='admit-a'),'message',pg_temp.lid(901))->>'outcome','not_ready','disabled activation refuses new preparation requests but permits association recovery');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_control_intents where role_id=pg_temp.lid(31) and kind='pause'),2,'pause covers both original stages without duplicating per-recipient campaigns');
select ok((select pg_catalog.bool_and(target_json->'providerListId'='null'::jsonb) from app.linkedin_control_intents where kind='pause' and target_json->>'stageId'=(select result->>'stageId' from results where name='stage-message')),'late resource evidence never retargets an immutable earlier unknown control snapshot');
select is((select status::text from app.campaigns where id=pg_temp.lid(71)),'draft','LinkedIn pause does not mutate Email lifecycle authority');
select ok(not private.linkedin_role_is_quiescent_for_sender_change(pg_temp.lid(31)),'unresolved original import liabilities cannot be hidden by a local pause');

savepoint scope_overflow;
set local role provena_migrator;
set constraints all deferred;
insert into app.people(id,first_name,last_name,full_name)
select pg_temp.lid(10000+n),'Overflow',n::text,'Overflow '||n from generate_series(1,1001) n;
insert into app.candidacies(id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at)
select pg_temp.lid(20000+n),pg_temp.lid(31),pg_temp.lid(10000+n),'published',pg_temp.lid(30000+n*3+3),now() from generate_series(1,1001) n;
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,from_state,to_state,actor_kind,source_type,source_id,occurred_at)
select pg_temp.lid(30000+n*3+step),pg_temp.lid(20000+n),step,pg_temp.lid(31),pg_temp.lid(21),
 case step when 1 then null when 2 then 'surfaced'::app.candidate_pipeline_state else 'cpl_approved'::app.candidate_pipeline_state end,
 case step when 1 then 'surfaced'::app.candidate_pipeline_state when 2 then 'cpl_approved'::app.candidate_pipeline_state else 'published'::app.candidate_pipeline_state end,
 'system','control_scope_fixture',pg_temp.lid(20000+n),now()-interval '3 seconds'+pg_catalog.make_interval(secs=>step)
from generate_series(1,1001) n cross join generate_series(1,3) step order by n,step;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select pg_temp.lid(40000+n),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(91),pg_temp.lid(20000+n),pg_temp.lid(31),pg_temp.lid(10000+n),'linkedin_only',now(),now(),now() from generate_series(1,1001) n;
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,linkedin_first_eligible_at,linkedin_queue_entered_at)
select pg_temp.lid(50000+n),pg_temp.lid(40000+n),null,pg_temp.lid(20000+n),pg_temp.lid(10000+n),'linkedin','pending',source.provider_connection_id,'controls322-scope:'||n,source.company_id,source.linkedin_version_id,source.linkedin_sender_context_id,source.linkedin_sender_account_id,source.linkedin_review_id,
 private.render_linkedin_admission_copy('Hello {first_name}','About {role_title}',(source.linkedin_rendering_json->'inputs')||pg_catalog.jsonb_build_object('{first_name}','Overflow')),
 'https://www.linkedin.com/in/overflow-'||n,now(),now()
from generate_series(1,1001) n cross join app.sequence_enrollments source where source.id=(select(result->>'enrollmentId')::uuid from results where name='admit-a');
set constraints all immediate;
set local role provena_web;
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||pg_catalog.jsonb_build_object('expectedGeneration',2,'idempotencyKey',pg_temp.lid(960)) from results where name='pause-command'))->>'outcome','incomplete','more than 1000 managed enrollments cannot produce a partial pause success');
select is(private.load_linkedin_control_state(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31))->>'outcome','incomplete','Member authority snapshot never silently truncates scope');
select throws_ok($q$select * from private.archive_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),pg_temp.lid(901))$q$,'P0617','LinkedIn control inventory incomplete','oversized archive aborts all parent lifecycle mutation');
set local role provena_migrator;
select is((select generation from app.linkedin_role_activations where role_id=pg_temp.lid(31)),2::bigint,'oversized pause leaves prior authority generation unchanged');
select is((select status::text from app.roles where id=pg_temp.lid(31)),'active','oversized archive cannot leave a partially closed Role');
select is((select count(*)::integer from app.idempotency_records where idempotency_key=pg_temp.lid(960)::text),0,'oversized pause commits no success receipt');
rollback to scope_overflow;

savepoint intent_failure;
create function pg_temp.reject_control_intent() returns trigger language plpgsql as $f$
begin raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end $f$;
create trigger synthetic_intent_failure before insert on app.linkedin_control_intents for each row execute function pg_temp.reject_control_intent();
set local role provena_web;
select is(private.stop_linkedin_enrollment(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'expectedStatus','pending','idempotencyKey',pg_temp.lid(943),'correlationId',pg_temp.lid(901)))->>'outcome','incomplete','intent storage failure returns closed Stop refusal');
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||pg_catalog.jsonb_build_object('expectedGeneration',2,'idempotencyKey',pg_temp.lid(944)) from results where name='pause-command'))->>'outcome','incomplete','intent storage failure rolls pause generation back');
select throws_ok($q$select * from private.archive_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),pg_temp.lid(901))$q$,'P0617','LinkedIn control inventory incomplete','archive never reports success before every negative obligation persists');
set local role provena_migrator;
select is((select status::text from app.sequence_enrollments where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),'pending','failed Stop preserves previous local enrollment state');
select is((select generation from app.linkedin_role_activations where role_id=pg_temp.lid(31)),2::bigint,'failed pause preserves original authority epoch');
select is((select status::text from app.roles where id=pg_temp.lid(31)),'active','failed archive preserves Role authority');
select is((select status::text from app.campaigns where id=pg_temp.lid(71)),'draft','failed archive preserves Email lifecycle');
select throws_ok($q$select * from private.cascade_company_suppression(pg_temp.lid(21),array[pg_temp.lid(101)],pg_temp.lid(945),pg_temp.lid(901),'system',null,null,now())$q$,'P0617','LinkedIn control inventory incomplete','suppression and negative intent failure roll back together');
select is((select status::text from app.campaign_memberships where id=pg_temp.lid(111)),'linkedin_only','failed suppression does not partially block membership');
select throws_ok($q$select * from private.apply_reply_stop_cascade((select(result->>'enrollmentId')::uuid from results where name='admit-a'),now(),pg_temp.lid(901))$q$,'P0617','LinkedIn control inventory incomplete','already-attributed reply safety hook rolls back if negative intent cannot persist');
select is((select status::text from app.sequence_enrollments where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),'pending','failed reply safety hook preserves original enrollment state');
select is((select count(*)::integer from app.idempotency_records where idempotency_key in(pg_temp.lid(943)::text,pg_temp.lid(944)::text)),0,'incomplete commands commit no success receipt');
rollback to intent_failure;

set local role provena_web;
insert into results values('stop-a-command',pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'expectedStatus','pending','idempotencyKey',pg_temp.lid(946),'correlationId',pg_temp.lid(901)));
select is(private.stop_linkedin_enrollment(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='stop-a-command'))->>'outcome','stopping','unknown imports remain requested/stopping, never falsely stopped');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_control_intents where cause='manual_stop' and role_id=pg_temp.lid(31) and kind='stop'),2,'candidate Stop retains every original stage participation');
select ok((select pg_catalog.bool_and(released_at is null) from app.outreach_person_reservations where enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),'unresolved Stop preserves outreach ownership');
select * from private.cascade_company_suppression(pg_temp.lid(21),array[pg_temp.lid(101)],pg_temp.lid(947),pg_temp.lid(901),'system',null,null,now());
select is((select count(*)::integer from app.linkedin_control_intents where cause='suppression' and role_id=pg_temp.lid(31)),2,'suppression appends its independent original-target cause');
select * from private.cascade_company_suppression(pg_temp.lid(21),array[pg_temp.lid(101)],pg_temp.lid(947),pg_temp.lid(901),'system',null,null,now());
select is((select count(*)::integer from app.linkedin_control_intents where cause='suppression' and role_id=pg_temp.lid(31)),2,'same suppression causation replay deduplicates exactly');
select * from private.apply_reply_stop_cascade((select(result->>'enrollmentId')::uuid from results where name='admit-a'),now(),pg_temp.lid(901));
select is((select count(*)::integer from app.linkedin_control_intents where cause='reply' and role_id=pg_temp.lid(31)),2,'an already-attributed reply reaches original targets without inferring a sender enum');
select is((select count(*)::integer from app.linkedin_control_intents where cause in('reply','suppression') and company_id=pg_temp.lid(22)),0,'reply/suppression intent stays within the original Company');
select is((select count(*)::integer from app.outreach_contact_history where company_id in (pg_temp.lid(21),pg_temp.lid(22))),0,'controls and reply safety helper never fabricate actual sent/contact evidence');
set local role provena_worker;
select is(private.load_linkedin_control_intents(pg_temp.lid(21),pg_temp.lid(31),(select(result->>'enrollmentId')::uuid from results where name='admit-a'))->>'outcome','loaded','scoped worker inventory includes per-enrollment causes and its shared stage pauses');
select is(private.load_linkedin_control_intents(pg_temp.lid(22),pg_temp.lid(31),null)->>'outcome','not_found','worker control inventory refuses Company/Role mismatch');
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=now(),actual_sent_at=now()
where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-bea') and kind='request';
set local role provena_web;
select is((select outcome from private.archive_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),pg_temp.lid(901))),'archived','archive accepts only after local cessation and durable controls');
select is((select outcome from private.archive_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),pg_temp.lid(901))),'already_archived','archive replay preserves existing strict wire behavior');
set local role provena_migrator;
select is((select pause_kind from app.linkedin_role_activations where role_id=pg_temp.lid(31)),'role_archived','closure is terminal metadata on the same activation authority');
select is((select count(*)::integer from app.linkedin_control_intents where cause='role_archived' and kind='pause'),2,'archive retains all original stage pause targets once');
select is((select count(*)::integer from app.linkedin_control_intents where cause='role_archived' and kind='stop'),4,'archive retains terminal and unknown recipients across both stages');
select is((select count(*)::integer from app.linkedin_enrollment_actions where actual_sent_at is not null or (kind='acceptance' and observed_at is not null)),1,'archive preserves the one known sent invitation without inventing acceptance');
select ok((select state='confirmed' and actual_sent_at=now() from app.linkedin_enrollment_actions where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-bea') and kind='request'),'already-sent invitation proof is retained rather than withdrawn');
select is((select count(*)::integer from app.outreach_contact_history where company_id in (pg_temp.lid(21),pg_temp.lid(22))),1,'archive retains positive contact history without clearing ownership');
select throws_ok($q$update app.linkedin_control_intents set target_json='{}' where role_id=pg_temp.lid(31)$q$,'55000','LinkedIn negative-control intent is append-only','control snapshots cannot be retargeted after sender/resource changes');
reset role;
select ok(not pg_catalog.has_table_privilege('provena_worker','app.linkedin_control_intents','SELECT'),'runtime cannot bypass protected intent scope');
select ok(not pg_catalog.has_function_privilege('provena_web','private.archive_role_without_linkedin_controls(uuid,uuid,uuid,uuid)','EXECUTE'),'old archive helper has no runtime bypass');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.append_linkedin_enrollment_control(uuid,text,text,uuid)','EXECUTE'),'descendant producer is private, not a worker bypass');
select ok(not pg_catalog.has_function_privilege('authenticated','private.stop_linkedin_enrollment(uuid,uuid,jsonb)','EXECUTE'),'public callers cannot issue candidate controls');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_control_intents'::regclass),'negative intent history has RLS');
select * from finish();
rollback;
