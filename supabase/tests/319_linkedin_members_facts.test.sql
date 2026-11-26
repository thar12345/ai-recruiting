begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261126060700'),'LinkedIn Members read revision recorded');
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

set local role provena_web;
select is(private.load_linkedin_member_facts(pg_temp.lid(999),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)])->>'outcome','actor_forbidden','inactive actor cannot read LinkedIn facts');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),array[pg_temp.lid(111)])->>'outcome','actor_forbidden','Member identity pair checked before scope');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(112)])->>'outcome','not_found','cross-role page rejected whole');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(113)])->>'outcome','not_found','cross-company page rejected whole');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111),pg_temp.lid(111)])->>'outcome','invalid_request','duplicate page rejected');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[null::uuid])->>'outcome','invalid_request','null page element rejected');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),pg_catalog.array_fill(pg_temp.lid(111),array[101]))->>'outcome','invalid_request','oversized page rejected');
insert into results values('facts-initial',private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)]));
select is((select result#>>'{summary,stageCounts,queued}' from results where name='facts-initial'),'1','admitted work is queued before contact');
select is((select result#>>'{members,0,baseStatus}' from results where name='facts-initial'),'linkedin_only','read preserves enrichment membership semantics');
select is((select result#>>'{members,0,enrollment,versionNumber}' from results where name='facts-initial'),'1','read exposes original copy version');
select is((select result#>'{members,0,enrollment,conversationId}' from results where name='facts-initial'),'null'::jsonb,'no invented managed LinkedIn thread');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[]::uuid[])#>>'{summary,totalMembers}','1','empty later page retains full-role aggregates');
select is(pg_catalog.jsonb_array_length(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[]::uuid[])->'members'),0,'empty page returns no personal details');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(112)])#>>'{summary,totalMembers}','2','aggregates include off-page LinkedIn enrollment');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(112)])#>>'{summary,stageCounts,excluded}','1','individual exclusion stays distinct from managed queue');
reset role;
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.transaction_timestamp(),actual_sent_at=pg_catalog.transaction_timestamp() where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='request';
update app.sequence_enrollments set status='paused',paused_at=pg_catalog.transaction_timestamp() where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a');
set local role provena_web;
insert into results values('facts-waiting',private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)]));
select is((select result#>>'{summary,stageCounts,waiting_acceptance}' from results where name='facts-waiting'),'1','confirmed invite waits for acceptance without an expiry');
select is((select result#>>'{summary,holdCounts,paused}' from results where name='facts-waiting'),'1','pause is separate from confirmed stage');
reset role;
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='confirmed',observed_at=pg_catalog.transaction_timestamp() where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='acceptance';
update app.linkedin_enrollment_actions set state='ready',eligible_at=pg_catalog.transaction_timestamp() where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='message';
set local role provena_web;
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)])#>>'{summary,stageCounts,followup_queued}','1','observed acceptance and eligibility prove queued follow-up only');
reset role;
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.transaction_timestamp(),actual_sent_at=pg_catalog.transaction_timestamp() where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='message';
update app.linkedin_sender_accounts set full_name='Replacement display metadata',health_checked_at=pg_catalog.transaction_timestamp()-interval '1 hour' where id=pg_temp.lid(61);
set local role provena_web;
insert into results values('facts-sent',private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)]));
select is((select result#>>'{summary,stageCounts,message_sent}' from results where name='facts-sent'),'1','actual recruiting timestamp proves sent');
select is((select result#>>'{summary,holdCounts,sender_unavailable}' from results where name='facts-sent'),'1','stale health does not erase confirmed contact');
select is((select result#>>'{members,0,enrollment,senderContext,firstName}' from results where name='facts-sent'),'Taylor','historical sender context does not follow current account metadata');
reset role;
select ok(pg_catalog.has_function_privilege('provena_web','private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])','EXECUTE'),'web can read scoped facts');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])','EXECUTE'),'worker cannot use Member facts reader');
select ok(not pg_catalog.has_function_privilege('authenticated','private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])','EXECUTE'),'end user cannot read without Member door');
select ok(not pg_catalog.has_function_privilege('provena_web','private.linkedin_members_projection(jsonb)','EXECUTE'),'projection helper is internal');
set local role provena_web;
select is((select row_json->>'managedLinkedIn' from private.load_campaign_members_with_linkedin(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),0,100) where row_json is not null),'true','new base reader proves managed identity independently of optional facts');
select ok((select not(row_json?'managedLinkedIn') from private.load_campaign_members(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),0,100) where row_json is not null),'legacy base reader wire remains unchanged');
select is((select outcome from private.load_campaign_members_with_linkedin(pg_temp.lid(999),pg_temp.lid(1),pg_temp.lid(31),0,100)),'actor_forbidden','new base wrapper preserves Member authority');
reset role;
select ok(not pg_catalog.has_function_privilege('authenticated','private.load_campaign_members_with_linkedin(uuid,uuid,uuid,integer,integer)','EXECUTE'),'end user has no base identity reader grant');
set local role provena_migrator;
select is(private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-initial')||pg_catalog.jsonb_build_object('enrollment',null,'roleActivated',false,'admission',pg_catalog.jsonb_build_object('reason','not_activated','observedAt',pg_catalog.transaction_timestamp())))->>'stage','not_enrolled','prerequisite refusal is not a candidate exclusion');
select is(private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-initial')||pg_catalog.jsonb_build_object('enrollment',null,'roleActivated',false,'admission',pg_catalog.jsonb_build_object('reason','not_activated','observedAt',pg_catalog.transaction_timestamp())))->>'pending','false','not activated alone cannot keep polling alive');
select is(private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-waiting'))->>'pending','true','paused active-role acceptance remains observable');
select is(private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-waiting')||'{"roleActive":false}'::jsonb)->>'pending','false','closed role does not poll indefinitely for historical invitation');
select is(private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-initial')||'{"replyDetected":true}'::jsonb)->>'pending','false','unclassified reply terminal hold does not keep refresh alive');
select is((select result#>>'{summary,pendingCount}' from results where name='facts-waiting'),'1','whole-role pending count uses per-row stage and hold intersection');
reset role;
set local role provena_migrator;
select ok((private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-initial')||pg_catalog.jsonb_build_object('enrollment',(select result#>'{members,0,enrollment}' from results where name='facts-initial')||'{"status":"stopping"}'::jsonb))->'holds')?'stopping','normal pending stop has a distinct neutral hold');
select ok(not((private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-initial')||pg_catalog.jsonb_build_object('enrollment',(select result#>'{members,0,enrollment}' from results where name='facts-initial')||'{"status":"stopping"}'::jsonb))->'holds')?'attention'),'normal pending stop is not an operator failure');
select ok((private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-initial')||pg_catalog.jsonb_build_object('suppressed',false,'enrollment',(select result#>'{members,0,enrollment}' from results where name='facts-initial')||'{"status":"suppressed"}'::jsonb))->'holds')?'suppressed','enrollment suppression survives removal of current DNC');
select is(private.linkedin_members_projection((select result#>'{members,0}' from results where name='facts-initial')||pg_catalog.jsonb_build_object('enrollment',(select result#>'{members,0,enrollment}' from results where name='facts-initial')||'{"status":"completed_no_response"}'::jsonb))->>'stage','unavailable','terminal completion without positive message proof is contradictory');
reset role;
set local role provena_migrator;
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
values(pg_temp.lid(888),pg_temp.lid(101),'email','personal','synthetic-members@example.test','synthetic-members@example.test','verified',pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp());
update app.campaign_memberships set status='email_eligible',selected_contact_method_id=pg_temp.lid(888) where id=pg_temp.lid(112);
set local role provena_web;
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(112)])#>>'{members,0,admission,reason}','concurrent_outreach','historical observation remains readable after eligibility changes');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(112)])#>>'{summary,totalMembers}','1','stale exclusion cannot assign LinkedIn channel to Email eligible row');
reset role;
set local role provena_migrator;
update app.campaign_memberships set status='enrolled' where id=pg_temp.lid(112);
update app.linkedin_admission_observations set reason='profile_unavailable' where campaign_membership_id=pg_temp.lid(112);
set local role provena_web;
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(112)])#>>'{members,0,baseStatus}','enrolled','current Email status remains authoritative');
select is(private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),array[pg_temp.lid(112)])#>>'{summary,totalMembers}','1','stale profile exclusion does not replace enrolled Email progress');
reset role;
select * from finish();
rollback;
