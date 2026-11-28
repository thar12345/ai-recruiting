begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261127080900'),'delivery participation ledger revision recorded');
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32100000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin321@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin321-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin321-b','UTC',pg_temp.lid(11));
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
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub321-a',now(),repeat('1',64)),
(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub321-b',now(),repeat('2',64)),
(pg_temp.lid(93),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(11),'pub321-c',now(),repeat('3',64));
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
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission321',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
create temporary table results(name text primary key,result jsonb);
grant select,insert on results to provena_migrator,provena_worker;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach321-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach321-b',pg_temp.lid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach321-c',pg_temp.lid(903)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy321-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy321-b',pg_temp.lid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),1,null,'Hello {first_name}','About the role',null,'copy321-c',pg_temp.lid(903)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33)));
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'forbidden321',pg_temp.lid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'unreviewed321',pg_temp.lid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'));
insert into results values
('activate-a',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate321-a',pg_temp.lid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'),3,'activate321-b',pg_temp.lid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'),3,'activate321-c',pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate321-a',pg_temp.lid(901))->>'outcome','replayed','activation replay keeps original durable authority');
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
update candidates set candidacy_id=opened.candidacy_id from private.open_candidacy(pg_temp.lid(31),pg_temp.lid(103),'system',null,null,null,null,'ledger321',null,now(),null,null) opened where slot=5;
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
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where id=(select(result->>'enrollmentId')::uuid from results where name='admit-bea');
update app.linkedin_enrollment_actions set state='stopped' where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-bea');
select ok(not private.enrollment_has_no_dispatch_proof((select(result->>'enrollmentId')::uuid from results where name='admit-bea')),'terminal never-attempted actions do not clear unresolved subject risk');
select is((select count(*)::integer from app.linkedin_enrollment_actions where actual_sent_at is not null),0,'acks and unknown imports do not fabricate sent clocks');
select is((select count(*)::integer from app.outreach_contact_history where company_id in (pg_temp.lid(21),pg_temp.lid(22))),0,'provider receipts cannot create contact history');
set local role provena_worker;
select is(private.release_linkedin_pre_contact_reservation((select(result->>'enrollmentId')::uuid from results where name='admit-bea'))->>'outcome','held','unresolved remote import retains original outreach ownership after stop');
insert into results values('start-a',private.ensure_linkedin_delivery_effect_subject('start',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-a'),(select(result#>>'{participation,participationId}')::uuid from results where name='part-bea')],pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='start-a'),'created','complete Start includes stopped/unknown recipients without granting dispatch');
select is(private.ensure_linkedin_delivery_effect_subject('start',(select(result->>'stageId')::uuid from results where name='stage-a'),array[(select(result#>>'{participation,participationId}')::uuid from results where name='part-a')],pg_temp.lid(901))->>'outcome','conflict','an old Start scope cannot shrink after uncertainty');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-a'),0,pg_catalog.jsonb_build_object('kind','membership','observedAt',now(),'participationId',(select result#>>'{participation,participationId}' from results where name='part-a'),'providerCampaignId','200','providerAccountId','501','profileUrl','https://www.linkedin.com/in/ada-example/','campaignLeadId','300','memberId','ACoSyntheticA'))->>'outcome','stale','fresh evidence uses subject revision CAS');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-a'),1,pg_catalog.jsonb_build_object('kind','membership','observedAt',now(),'participationId',(select result#>>'{participation,participationId}' from results where name='part-a'),'providerCampaignId','200','providerAccountId','999','profileUrl','https://www.linkedin.com/in/ada-example/','campaignLeadId','300','memberId','ACoSyntheticA'))->>'outcome','conflict','wrong physical provider account cannot attest membership');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-a'),1,pg_catalog.jsonb_build_object('kind','membership','observedAt',now(),'participationId',(select result#>>'{participation,participationId}' from results where name='part-a'),'providerCampaignId','200','providerAccountId','501','profileUrl','https://www.linkedin.com/in/ada-example/','campaignLeadId','300','memberId',' ACoPadded '))->>'outcome','invalid_request','padded opaque member identity cannot poison immutable Stop target');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-a'),1,pg_catalog.jsonb_build_object('kind','membership','observedAt',now(),'participationId',(select result#>>'{participation,participationId}' from results where name='part-a'),'providerCampaignId','200','providerAccountId','501','profileUrl','https://www.linkedin.com/in/ada-example/','campaignLeadId','300','memberId',pg_catalog.chr(8195)))->>'outcome','invalid_request','Unicode whitespace-only member identity is refused rather than normalized');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-a'),1,pg_catalog.jsonb_build_object('kind','membership','observedAt',now(),'participationId',(select result#>>'{participation,participationId}' from results where name='part-a'),'providerCampaignId','200','providerAccountId','501','profileUrl','https://www.linkedin.com/in/ada-example/','campaignLeadId','300','memberId','ACoSyntheticA'))->>'outcome','recorded','exact positive membership retains separate campaign-lead and LinkedIn member IDs');
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='import-a'),2,pg_catalog.jsonb_build_object('kind','membership','observedAt',now(),'participationId',(select result#>>'{participation,participationId}' from results where name='part-a'),'providerCampaignId','200','providerAccountId','501','profileUrl','https://www.linkedin.com/in/ada-example/','campaignLeadId','301','memberId','ACoConflict'))->>'outcome','conflict','contradictory membership IDs preserve original positive identity and hold');
insert into results values('targets',private.load_linkedin_delivery_control_targets(pg_temp.lid(31),null));
select is((select result->>'outcome' from results where name='targets'),'loaded','control targets remain available for every retained enrollment');
select is((select pg_catalog.jsonb_array_length(result->'targets') from results where name='targets'),2,'terminal/unknown targets are never silently dropped');
select is((select value->>'memberId' from results cross join lateral pg_catalog.jsonb_array_elements(result->'targets') value where name='targets' and value->>'enrollmentId'=(select result->>'enrollmentId' from results where name='admit-a')),'ACoSyntheticA','Stop identity is LinkedIn member ID, not campaign-lead ID');
select is((select value->>'state' from results cross join lateral pg_catalog.jsonb_array_elements(result->'targets') value where name='targets' and value->>'enrollmentId'=(select result->>'enrollmentId' from results where name='admit-bea')),'possible_import','unresolved import with no member ID stays a control target');
select is(private.load_linkedin_delivery_control_targets(pg_temp.lid(31),(select(result->>'enrollmentId')::uuid from results where name='admit-c'))->>'outcome','not_found','target reads fail closed for wrong role');
set local role provena_migrator;
insert into results values('legacy-message',private.install_linkedin_campaign_stage_without_participations(pg_temp.lid(31),
 (select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),
 (select reviewed_id from app.linkedin_sequence_states where campaign_id=pg_temp.lid(71)),pg_temp.lid(61),
 (select(linkedin_rendering_json->'inputs')-'{first_name}' from app.sequence_enrollments where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),'message',pg_temp.lid(901)));
select is((select count(*)::integer from app.linkedin_stage_participations where stage_id=(select(result->>'stageId')::uuid from results where name='legacy-message')),0,'legacy retained stage fixture starts without association');
savepoint terminal_repair;
update app.roles set status='archived',archived_at=now() where id=pg_temp.lid(31);
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a');
set local role provena_worker;
select is(private.request_linkedin_stage_for_enrollment((select(result->>'enrollmentId')::uuid from results where name='admit-a'),'message',pg_temp.lid(901))->>'outcome','not_ready','closed/terminal recovery never invents preparation acceptance or resume');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_stage_participations where stage_id=(select(result->>'stageId')::uuid from results where name='legacy-message')),2,'historical worker recovery repairs missing associations despite closure');
rollback to terminal_repair;
insert into results values('legacy-request',pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),
 'versionId',(select result->>'versionId' from results where name='copy-a'),'senderContextId',(select result#>>'{snapshot,sender,id}' from results where name='state-a'),
 'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'stage','message','expectedLockVersion','3','idempotencyKey',pg_temp.lid(921),'correlationId',pg_temp.lid(901)));
insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at)
select 'linkedin-stage-request:'||pg_temp.lid(11)::text||':'||pg_temp.lid(31)::text,pg_temp.lid(921)::text,
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((result-'correlationId')::text,'UTF8')),'hex'),'completed',
 (select result from results where name='legacy-message'),now(),now(),now()+interval '30 days' from results where name='legacy-request';
set local role provena_web;
select is(private.request_linkedin_stage_preparation(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='legacy-request')),
 (select result from results where name='legacy-message'),'Member receipt replay preserves exact strict response while repairing missing binding');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_stage_participations where stage_id=(select(result->>'stageId')::uuid from results where name='legacy-message')),2,'accepted replay repairs both exact original cohort bindings atomically');
select ok((select not private.enrollment_has_no_dispatch_proof(enrollment_id) from app.linkedin_stage_participations where id=(select(result#>>'{participation,participationId}')::uuid from results where name='part-bea')),'additional pure stage association cannot erase earlier unresolved import risk');
savepoint registration_only;
set local role provena_worker;
insert into results values('pure-stage-c',private.request_linkedin_stage_for_enrollment((select(result->>'enrollmentId')::uuid from results where name='admit-c'),'invite',pg_temp.lid(903)));
select is(private.load_linkedin_delivery_control_targets(pg_temp.lid(33),(select(result->>'enrollmentId')::uuid from results where name='admit-c'))#>>'{targets,0,state}','not_attempted','pure stage association is distinct from an unresolved delivery subject');
set local role provena_migrator;
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where id=(select(result->>'enrollmentId')::uuid from results where name='admit-c');
update app.linkedin_enrollment_actions set state='stopped' where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-c');
set local role provena_worker;
select is(private.release_linkedin_pre_contact_reservation((select(result->>'enrollmentId')::uuid from results where name='admit-c'))->>'outcome','released','unrelated terminal never-attempted work keeps existing non-dispatch proof');
rollback to registration_only;
set local role provena_web;
select is(private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),3,(select(result->>'versionId')::uuid from results where name='copy-a'),'New note','New message',null,'new-copy321',pg_temp.lid(901))->>'outcome','saved','new authoring copy can supersede current role copy');
set local role provena_worker;
select is(private.ensure_linkedin_stage_participation((select(result->>'enrollmentId')::uuid from results where name='admit-a'),(select(result->>'stageId')::uuid from results where name='stage-a'),pg_temp.lid(901))#>>'{participation,versionId}',(select result->>'versionId' from results where name='copy-a'),'existing association stays on original approved copy after role edits');
set local role provena_migrator;
update app.roles set status='archived',archived_at=now() where id=pg_temp.lid(31);
update app.linkedin_sender_accounts set status='disconnected' where id=pg_temp.lid(61);
update app.linkedin_company_workspaces set status='disabled' where company_id=pg_temp.lid(21);
set local role provena_worker;
select is(private.record_linkedin_delivery_effect_evidence((select(result#>>'{subject,subjectId}')::uuid from results where name='start-a'),0,pg_catalog.jsonb_build_object('kind','unknown','observedAt',now(),'reasonCode','mutation_unresolved'))->>'outcome','recorded','late evidence remains recordable after role closure/account/workspace unavailability');
select is(private.load_linkedin_delivery_control_targets(pg_temp.lid(31),(select(result->>'enrollmentId')::uuid from results where name='admit-a'))->>'outcome','loaded','control inventory preserves old unavailable original account rather than dropping target');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_enrollment_actions where actual_sent_at is not null or observed_at is not null),0,'ledger metadata never establishes actual request/acceptance/message clocks');
select is((select count(*)::integer from app.outreach_contact_history where company_id in (pg_temp.lid(21),pg_temp.lid(22))),0,'no ledger path fabricates positive contact');
select throws_ok($q$update app.linkedin_delivery_effect_subjects set possible_dispatch_at=null where id=(select(result#>>'{subject,subjectId}')::uuid from results where name='import-a')$q$,'55000','LinkedIn effect scope and uncertainty are immutable','risk survives arbitrary generic provider claim retention');
select throws_ok($q$update app.linkedin_stage_participations set member_id='changed' where id=(select(result#>>'{participation,participationId}')::uuid from results where name='part-a')$q$,'55000','LinkedIn participation identity is immutable','known LinkedIn member identity cannot be replaced');
reset role;
select ok(not pg_catalog.has_function_privilege('provena_worker','private.request_linkedin_stage_for_enrollment_without_participations(uuid,text,uuid)','EXECUTE'),'renamed worker helper has no runtime bypass grant');
select ok(not pg_catalog.has_function_privilege('provena_web','private.request_linkedin_stage_preparation_without_participations(uuid,uuid,jsonb)','EXECUTE'),'renamed Member helper has no bypass grant');
select ok(not pg_catalog.has_function_privilege('authenticated','private.record_linkedin_delivery_effect_evidence(uuid,bigint,jsonb)','EXECUTE'),'public callers cannot inject restrictive provider evidence');
select ok(not pg_catalog.has_table_privilege('provena_worker','app.linkedin_delivery_effect_subjects','SELECT'),'worker cannot bypass protected scoped readers');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_stage_participations'::regclass),'participations have RLS');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_delivery_effect_subjects'::regclass),'subjects have RLS');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_delivery_effect_members'::regclass),'frozen effect members have RLS');
select * from finish();
rollback;
