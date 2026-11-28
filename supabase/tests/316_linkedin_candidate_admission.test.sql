begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('31600000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin316@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin316-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin316-b','UTC',pg_temp.lid(11));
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
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub316-a',now(),repeat('1',64)),
(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub316-b',now(),repeat('2',64)),
(pg_temp.lid(93),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(11),'pub316-c',now(),repeat('3',64));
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
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission316',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
create temporary table results(name text primary key,result jsonb);
grant select,insert on results to provena_migrator,provena_worker;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach316-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach316-b',pg_temp.lid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach316-c',pg_temp.lid(903)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy316-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy316-b',pg_temp.lid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),1,null,'Hello {first_name}','About the role',null,'copy316-c',pg_temp.lid(903)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33)));
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'forbidden316',pg_temp.lid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'unreviewed316',pg_temp.lid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'));
insert into results values
('activate-a',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate316-a',pg_temp.lid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'),3,'activate316-b',pg_temp.lid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'),3,'activate316-c',pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate316-a',pg_temp.lid(901))->>'outcome','replayed','activation replay keeps original durable authority');
set local role provena_worker;
insert into results values('admit-a',private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='admit-a'),'admitted','published no-email candidate admitted atomically');
select is(private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901))->>'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'duplicate admission returns same enrollment');
select is(private.admit_linkedin_candidate(pg_temp.lid(112),pg_temp.lid(902))->>'reason','concurrent_outreach','another role cannot concurrently own outreach');
select is(private.admit_linkedin_candidate(pg_temp.lid(113),pg_temp.lid(903))->>'outcome','admitted','another company remains independent');
select is(private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902))->>'outcome','admitted','unused candidate name and sender title are not prerequisites');
reset role;
set local role provena_migrator;
select is((select count(*)::integer from app.sequence_enrollments where campaign_membership_id=pg_temp.lid(111) and channel='linkedin'),1,'one managed enrollment after duplicate events');
select ok((select campaign_version_id is null and sending_inbox_id is null and linkedin_version_id is not null and linkedin_review_id is not null from app.sequence_enrollments where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),'managed LinkedIn pins no fake email references');
select is((select linkedin_rendering_json->>'connectionNote' from app.sequence_enrollments where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),'Hello Ada','candidate copy fully expanded and frozen');
select is((select count(*)::integer from app.linkedin_enrollment_actions where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),3,'distinct request acceptance and message records');
select is((select count(*)::integer from app.outreach_contact_history where company_id in (pg_temp.lid(21),pg_temp.lid(22))),0,'drafts and queued intents are not contact evidence');
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=now(),actual_sent_at=now()
where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='request';
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual'
where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a');
set local role provena_worker;
select is(private.admit_linkedin_candidate(pg_temp.lid(112),pg_temp.lid(902))->>'reason','prior_role_contact','confirmed invitation permanently excludes another role after stop');
select is(private.release_linkedin_pre_contact_reservation((select(result->>'enrollmentId')::uuid from results where name='admit-a'))->>'outcome','held','sent invitation cannot release prior contact ownership');
set local role provena_web;
select is(private.load_linkedin_admission_status(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(112)])#>>'{observations,0,reason}','prior_role_contact','Members can read scoped exclusion without fake queued state');
select is(private.load_linkedin_admission_status(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(111)])->>'outcome','not_found','cross-role candidate selection rejected whole');
reset role;
set local role provena_migrator;
select throws_ok($query$update app.sequence_enrollments set campaign_version_id=pg_temp.lid(81) where campaign_membership_id=pg_temp.lid(111) and linkedin_version_id is not null$query$,'23514',null,'managed LinkedIn cannot acquire a fake email version');
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key)
select pg_temp.lid(701),membership_id,version_id,candidacy_id,person_id,'linkedin','active',pg_temp.lid(41),'legacy316' from candidates where slot=2;
update app.sequence_enrollments set status='paused',paused_at=now() where id=pg_temp.lid(701);
select ok((select campaign_version_id=pg_temp.lid(82) and linkedin_version_id is null and status='paused' from app.sequence_enrollments where id=pg_temp.lid(701)),'existing unmanaged LinkedIn shape retains generic hold updates');
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where campaign_membership_id=pg_temp.lid(113) and linkedin_version_id is not null;
set local role provena_worker;
select is(private.release_linkedin_pre_contact_reservation(pg_temp.lid(999))->>'outcome','not_found','missing enrollment cannot release another reservation');
reset role;
set local role provena_migrator;
insert into results values('pre-contact-id',pg_catalog.jsonb_build_object('enrollmentId',(select id from app.sequence_enrollments where campaign_membership_id=pg_temp.lid(113) and linkedin_version_id is not null)));
set local role provena_worker;
select is(private.release_linkedin_pre_contact_reservation((select(result->>'enrollmentId')::uuid from results where name='pre-contact-id'))->>'outcome','released','terminal never-attempted work has canonical absence proof');
reset role;
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='unknown',provider_attempted_at=now() where kind='request' and sequence_enrollment_id in(select id from app.sequence_enrollments where campaign_membership_id=pg_temp.lid(114));
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where campaign_membership_id=pg_temp.lid(114) and linkedin_version_id is not null;
insert into results values('unknown-id',pg_catalog.jsonb_build_object('enrollmentId',(select id from app.sequence_enrollments where campaign_membership_id=pg_temp.lid(114) and linkedin_version_id is not null)));
set local role provena_worker;
select is(private.release_linkedin_pre_contact_reservation((select(result->>'enrollmentId')::uuid from results where name='unknown-id'))->>'outcome','held','unknown attempted effect never becomes proof of absence');
reset role;
set local role provena_migrator;
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('provena_web'),('provena_backup')) caller(name) where pg_catalog.has_function_privilege(caller.name,'private.admit_linkedin_candidate(uuid,uuid)','EXECUTE')),'only worker runtime may admit candidates');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('provena_worker'),('provena_web'),('provena_backup')) caller(name) where pg_catalog.has_function_privilege(caller.name,'private.reserve_outreach_person(uuid,uuid,uuid,uuid)','EXECUTE')),'reservation helper cannot bypass either protected admission door');
reset role;
set local role provena_migrator;
insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(42),'crust','company',pg_temp.lid(21)::text,pg_temp.lid(21),'Synthetic identity source','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.lid(34),pg_temp.lid(21),'Alias role with another manager','active','UTC',pg_temp.lid(11));
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(53),'https://www.linkedin.com/in/manager-c/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(63),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(53),'503','Morgan Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(74),pg_temp.lid(21),pg_temp.lid(34),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
values(pg_temp.lid(84),pg_temp.lid(74),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('4',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.lid(84),1,0,'Hello','<p>Hello</p>','[]'),(pg_temp.lid(84),2,3,null,'<p>Follow up</p>','[]');
update app.campaigns set current_version_id=pg_temp.lid(84) where id=pg_temp.lid(74);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(94),pg_temp.lid(74),pg_temp.lid(84),pg_temp.lid(11),'pub316-d',now(),repeat('4',64));
insert into app.people(id,full_name) values(pg_temp.lid(201),'Provider Alias A'),(pg_temp.lid(202),'Provider Alias B'),(pg_temp.lid(203),'Casey PreviousEmail');
insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.lid(201),'linkedin_url',pg_temp.lid(41),'https://www.linkedin.com/in/ada-example/','linkedin.com/in/ada-example',true,now(),now()),
(pg_temp.lid(202),'linkedin_url',pg_temp.lid(42),'https://www.linkedin.com/in/ada-example/','linkedin.com/in/ada-example',true,now(),now()),
(pg_temp.lid(203),'linkedin_url',null,'https://www.linkedin.com/in/previous-email/','linkedin.com/in/previous-email',true,now(),now());
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id) values
(5,pg_temp.lid(34),pg_temp.lid(74),pg_temp.lid(84),pg_temp.lid(94),pg_temp.lid(201),pg_temp.lid(115)),
(6,pg_temp.lid(33),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(93),pg_temp.lid(202),pg_temp.lid(116)),
(7,pg_temp.lid(34),pg_temp.lid(74),pg_temp.lid(84),pg_temp.lid(94),pg_temp.lid(203),pg_temp.lid(117)),
(8,pg_temp.lid(31),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(91),pg_temp.lid(203),pg_temp.lid(118));
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission316-alias',null,now(),null,null) result where fixture.slot>=5
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result where fixture.slot>=5;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates where slot>=5;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result where fixture.slot>=5;
set local role provena_web;
select is(private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(34),pg_temp.lid(63),'',0,'attach316-alias',pg_temp.lid(904))->>'outcome','accepted','alias role uses a different physical hiring manager');
insert into results values('copy-d',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34),1,null,'Hello','About the role',null,'copy316-d',pg_temp.lid(904)));
insert into results values('state-d',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34)));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34),(select(result->>'versionId')::uuid from results where name='copy-d'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-d'));
select private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34),(select(result->>'versionId')::uuid from results where name='copy-d'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-d'),3,'activate316-d',pg_temp.lid(904));
set local role provena_worker;
select is(private.admit_linkedin_candidate(pg_temp.lid(115),pg_temp.lid(904))->>'reason','prior_role_contact','canonical LinkedIn alias cannot bypass another role using a different hiring manager');
reset role;
set local role provena_migrator;
update app.person_identifiers set raw_value='https://www.linkedin.com/in/renamed-source/',normalized_value='linkedin.com/in/renamed-source'
where person_id=pg_temp.lid(101) and kind='linkedin_url';
set local role provena_worker;
select is(private.admit_linkedin_candidate(pg_temp.lid(115),pg_temp.lid(904))->>'reason','prior_role_contact','frozen contact identity survives later source identifier remapping');
select is(private.admit_linkedin_candidate(pg_temp.lid(116),pg_temp.lid(903))->>'outcome','admitted','canonical identifier remains independently eligible at another company');
reset role;
set local role provena_migrator;
update app.campaign_memberships set first_sent_at=now() where id=pg_temp.lid(117);
set local role provena_worker;
select is(private.admit_linkedin_candidate(pg_temp.lid(117),pg_temp.lid(904))->>'reason','email_outreach_exists','actual prior email contact cannot become an automatic LinkedIn fallback after no-email enrichment');
select is(private.admit_linkedin_candidate(pg_temp.lid(118),pg_temp.lid(901))->>'reason','prior_role_contact','confirmed email contact blocks another role LinkedIn admission');
reset role;
select ok(not exists(
  select 1 from (values('public'),('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),('provena_web'),('provena_worker'),('provena_release_operator'),('provena_backup')) caller(name)
  cross join (values('private.outreach_release_batch_conflict(uuid)'),('private.outreach_provider_effect_conflict(uuid)')) helper(signature)
  where pg_catalog.has_function_privilege(caller.name,helper.signature,'EXECUTE')
),'fresh contact-policy resolvers are internal helpers, never new runtime mutation doors');
set local role provena_migrator;
select is(private.outreach_release_batch_conflict(pg_temp.lid(999)),null::text,'a missing batch provides no invented contact-policy evidence');
select is(private.outreach_provider_effect_conflict(pg_temp.lid(999)),null::text,'missing control identity remains the existing effect admission scope refusal');
reset role;
select * from finish();
rollback;
