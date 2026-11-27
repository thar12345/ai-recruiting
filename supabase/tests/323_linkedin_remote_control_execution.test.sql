begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32300000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin323@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin323-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin323-b','UTC',pg_temp.lid(11));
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
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub323-a',now(),repeat('1',64)),
(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub323-b',now(),repeat('2',64)),
(pg_temp.lid(93),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(11),'pub323-c',now(),repeat('3',64));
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
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission323',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
create temporary table results(name text primary key,result jsonb);
grant select,insert on results to provena_migrator,provena_worker;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach323-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach323-b',pg_temp.lid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach323-c',pg_temp.lid(903)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy323-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy323-b',pg_temp.lid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),1,null,'Hello {first_name}','About the role',null,'copy323-c',pg_temp.lid(903)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33)));
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'forbidden323',pg_temp.lid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'unreviewed323',pg_temp.lid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'));
insert into results values
('activate-a',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate323-a',pg_temp.lid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'),3,'activate323-b',pg_temp.lid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'),3,'activate323-c',pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate323-a',pg_temp.lid(901))->>'outcome','replayed','activation replay keeps original durable authority');
set local role provena_worker;
insert into results values('admit-a',private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='admit-a'),'admitted','published no-email candidate admitted atomically');
select is(private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901))->>'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'duplicate admission returns same enrollment');
select is(private.admit_linkedin_candidate(pg_temp.lid(112),pg_temp.lid(902))->>'reason','concurrent_outreach','another role cannot concurrently own outreach');
insert into results values('admit-c',private.admit_linkedin_candidate(pg_temp.lid(113),pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='admit-c'),'admitted','another company remains independent');
select is(private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902))->>'outcome','admitted','unused candidate name and sender title are not prerequisites');
grant update on results to provena_worker,provena_migrator;
set local role provena_migrator;
insert into app.people(id,full_name) values(pg_temp.lid(103),'Bea Example');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.lid(103),'linkedin_url','https://www.linkedin.com/in/bea-example/','linkedin.com/in/bea-example',true,now(),now());
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id)
values(5,pg_temp.lid(31),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(91),pg_temp.lid(103),pg_temp.lid(115));
update candidates set candidacy_id=opened.candidacy_id from private.open_candidacy(pg_temp.lid(31),pg_temp.lid(103),'system',null,null,null,null,'ledger323',null,now(),null,null) opened where slot=5;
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
select is((select count(*)::integer from app.linkedin_stage_participations where company_id in (pg_temp.lid(21),pg_temp.lid(22))),2,'one stage has two immutable original associations');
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
-- Fixture helpers. Every global count below is scoped to the fixture companies.
-- Helpers are created by the session owner, like pg_temp.lid, so every
-- fixture role may execute them; they run with the caller's privileges.
reset role;
create function pg_temp.result_uuid(p_name text,p_path text[]) returns uuid language sql stable as $function$
select (result#>>p_path)::uuid from results where name=p_name;
$function$;
create function pg_temp.exec_for(p_operation text,p_stage uuid,p_participation uuid) returns app.linkedin_control_executions language sql stable as $function$
select * from app.linkedin_control_executions where operation=p_operation and (p_stage is null or stage_id=p_stage) and (p_participation is null or participation_id=p_participation)
  and company_id in (pg_temp.lid(21),pg_temp.lid(22)) order by created_at,id limit 1;
$function$;
create function pg_temp.fixture_executions() returns setof app.linkedin_control_executions language sql stable as $function$
select * from app.linkedin_control_executions where company_id in (pg_temp.lid(21),pg_temp.lid(22));
$function$;
-- Claims are global. Assertions read only fixture claims, in claim order.
create function pg_temp.fixture_claim(p_name text,p_index integer) returns jsonb language sql stable as $function$
select item from results cross join lateral pg_catalog.jsonb_array_elements(result->'claims') with ordinality as claimed(item,position)
where name=p_name and item->>'companyId' in (pg_temp.lid(21)::text,pg_temp.lid(22)::text) order by position offset p_index limit 1;
$function$;
create function pg_temp.fixture_claim_count(p_claims jsonb) returns integer language sql immutable as $function$
select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(p_claims->'claims') item
where item->>'companyId' in (pg_temp.lid(21)::text,pg_temp.lid(22)::text);
$function$;
set local role provena_migrator;
-- Park any other due control work so fixture claims are never crowded out.
-- Transaction time is frozen, so parked leases and delays hold until rollback.
do $isolate$
begin
  for attempt in 1..50 loop
    exit when not exists(select 1 from app.linkedin_control_intents intent where intent.kind in ('pause','stop')
      and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id));
    perform private.claim_linkedin_control_executions(10,pg_catalog.gen_random_uuid(),900);
  end loop;
  update app.linkedin_control_executions set next_attempt_at=pg_catalog.transaction_timestamp()+interval '1 day',revision=revision+1
  where company_id not in (pg_temp.lid(21),pg_temp.lid(22)) and closed_by_resume_id is null;
end
$isolate$;

select is((select activation_generation from app.linkedin_delivery_effect_subjects where id=pg_temp.result_uuid('import-a',array['subject','subjectId'])),1::bigint,'subject registration stamps the current activation generation');
-- Positive delivery authority and calendar-verified preparation are proven in
-- pgTAP 327 and 329; here they are stubbed so only the control generation decides.
savepoint current_subject_a;
create or replace function private.linkedin_delivery_authority_is_current(p_physical_sender_id uuid,p_company_id uuid,p_role_id uuid,p_kind text) returns boolean
language sql stable security definer set search_path='' as $stub$ select true; $stub$;
update app.linkedin_campaign_stages set status='prepared',claim_token=null,lease_expires_at=null where id=pg_temp.result_uuid('stage-a',array['stageId']);
select ok(private.linkedin_positive_effect_is_current(pg_temp.result_uuid('import-a',array['subject','subjectId'])),'an enabled current-generation subject with no controls is current');
rollback to current_subject_a;

-- Second stage on Role 31, claimed for preparation and never resourced.
set local role provena_worker;
insert into results values('stage-message',private.request_linkedin_stage_for_enrollment(pg_temp.result_uuid('admit-a',array['enrollmentId']),'message',pg_temp.lid(901)));
insert into results values('message-claim',private.claim_linkedin_stage_preparation(pg_temp.result_uuid('stage-message',array['stageId'])));
select is((select result->>'outcome' from results where name='message-claim'),'claimed','fixture: the message stage was claimed before any campaign identity');
-- Role 32 stage never claimed for preparation.
insert into results values('admit-d',private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902)));
insert into results values('stage-d',private.request_linkedin_stage_for_enrollment(pg_temp.result_uuid('admit-d',array['enrollmentId']),'invite',pg_temp.lid(902)));
insert into results values('part-d',private.ensure_linkedin_stage_participation(pg_temp.result_uuid('admit-d',array['enrollmentId']),pg_temp.result_uuid('stage-d',array['stageId']),pg_temp.lid(902)));

-- Local controls produce intents.
set local role provena_web;
insert into results values('pause-31',private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'expectedGeneration',1,'idempotencyKey',pg_temp.lid(961),'correlationId',pg_temp.lid(901))));
insert into results values('pause-32',private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(32),'expectedGeneration',1,'idempotencyKey',pg_temp.lid(962),'correlationId',pg_temp.lid(902))));
insert into results values('stop-a',private.stop_linkedin_enrollment(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'enrollmentId',pg_temp.result_uuid('admit-a',array['enrollmentId']),'expectedStatus','pending','idempotencyKey',pg_temp.lid(963),'correlationId',pg_temp.lid(901))));
select is((select result->>'outcome' from results where name='pause-31'),'paused','fixture: Role 31 paused at generation 2');
select is((select result->>'outcome' from results where name='stop-a'),'stopping','fixture: possibly imported recipient is stopping');
set local role provena_migrator;
select ok(not private.linkedin_positive_effect_is_current(pg_temp.result_uuid('import-a',array['subject','subjectId'])),'a paused generation makes every earlier positive subject stale');
select is((select pg_catalog.count(*)::integer from pg_temp.fixture_executions()),0,'intents alone create no remote execution before the processor or Resume materializes them');

set local role provena_web;
insert into results values('view-pending',private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31)));
select is((select (result->>'pendingPauseIntentCount')::integer from results where name='view-pending'),2,'read model counts pause intents not yet materialized');
select is((select pg_catalog.jsonb_array_length(result->'executions') from results where name='view-pending'),0,'unmaterialized intents are counted, not listed');

-- Claim materializes and leases stops first.
set local role provena_worker;
select is(private.claim_linkedin_control_executions(0,pg_temp.lid(970),300)->>'outcome','invalid_request','claim limit must be bounded');
select is(private.claim_linkedin_control_executions(1,pg_temp.lid(970),10)->>'outcome','invalid_request','claim lease must be bounded');
select is(private.claim_linkedin_control_executions(1,null,300)->>'outcome','invalid_request','claim requires a token');
insert into results values('claim-1',private.claim_linkedin_control_executions(10,pg_temp.lid(971),300));
select is((select result->>'outcome' from results where name='claim-1'),'claimed','worker claims negative controls while activation is disabled');
select is((select pg_temp.fixture_claim_count(result) from results where name='claim-1'),2,'only resourced fixture executions are claimable');
select is(pg_temp.fixture_claim('claim-1',0)->>'operation','stop_lead','stops are claimed before pauses');
select is(pg_temp.fixture_claim('claim-1',1)->>'operation','pause_campaign','the resourced stage pause is claimed');
select is(pg_temp.fixture_claim('claim-1',0)->>'profileUrl','https://www.linkedin.com/in/ada-example/','stop claim carries the original participation profile');
select is(pg_temp.fixture_claim('claim-1',0)->>'providerMemberId',null,'an unobserved member identity stays null, never assumed');
select is(pg_temp.fixture_claim('claim-1',1)->>'profileUrl',null,'pause claim carries no profile');
select is(pg_temp.fixture_claim('claim-1',1)->>'providerCampaignId','200','pause claim carries the frozen campaign identity');
select is(pg_temp.fixture_claim('claim-1',1)->>'workspaceId','123','claim carries the original stage workspace');
select is(pg_temp.fixture_claim('claim-1',1)->>'providerAccountId','501','claim carries the original sender account');
select is(pg_temp.fixture_claim('claim-1',1)->>'roleId',pg_temp.lid(31)::text,'claim carries the Role scope');
set local role provena_migrator;
insert into results select 'stop-s',pg_temp.fixture_claim('claim-1',0);
insert into results select 'pause-p',pg_temp.fixture_claim('claim-1',1);
select is((pg_temp.exec_for('pause_campaign',pg_temp.result_uuid('stage-message',array['stageId']),null)).state,'operator_required','a stage claimed without a campaign identity is operator-reviewable');
select is((pg_temp.exec_for('pause_campaign',pg_temp.result_uuid('stage-message',array['stageId']),null)).operator_reason,'stage_resource_unknown','unknown stage resources are never treated as absent');
select is((pg_temp.exec_for('pause_campaign',pg_temp.result_uuid('stage-d',array['stageId']),null)).state,'no_remote_resource','a never-claimed stage proves no provider campaign exists');
select is((pg_temp.exec_for('stop_lead',pg_temp.result_uuid('stage-message',array['stageId']),null)).operator_reason,'stage_resource_unknown','an unresourced stop target is reviewable, not absent');
select is((select pg_catalog.count(*)::integer from app.linkedin_control_execution_intents link join pg_temp.fixture_executions() e on e.id=link.execution_id),5,'every pause and stop intent is linked exactly once');
select is((select pg_catalog.count(*)::integer from app.linkedin_control_intents intent where intent.company_id in (pg_temp.lid(21),pg_temp.lid(22)) and intent.kind in ('pause','stop')
  and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id)),0,'no pause or stop intent is left unmaterialized');
select ok((select pg_catalog.bool_and(quiescence='unproven') from pg_temp.fixture_executions()),'every execution has unproven quiescence');

-- Independent causes converge onto the same executions.
select * from private.cascade_company_suppression(pg_temp.lid(21),array[pg_temp.lid(101)],pg_temp.lid(964),pg_temp.lid(901),'system',null,null,now());
set local role provena_worker;
insert into results values('claim-2',private.claim_linkedin_control_executions(10,pg_temp.lid(972),300));
select is((select pg_temp.fixture_claim_count(result) from results where name='claim-2'),0,'live leases are not re-claimed');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from pg_temp.fixture_executions() where operation='stop_lead'),2,'suppression converges onto the existing stop executions');
select is((select pg_catalog.count(*)::integer from app.linkedin_control_execution_intents where execution_id=pg_temp.result_uuid('stop-s',array['executionId'])),2,'the stop execution retains both independent causes');

-- Resume refuses while a pause is in flight.
set local role provena_web;
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'expectedGeneration',2,
  'reviewFingerprint',private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31))->>'reviewFingerprint','idempotencyKey',pg_temp.lid(965),'correlationId',pg_temp.lid(901)))->>'outcome',
  'controls_in_flight','Resume refuses while a pause execution is claimed');

-- Fencing.
set local role provena_worker;
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(999),1)->>'outcome','stale','a wrong claim token is stale');
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),2)->>'outcome','stale','a wrong claim generation is stale');
select is(private.mark_linkedin_control_dispatching(pg_temp.lid(998),pg_temp.lid(971),1)->>'outcome','not_found','an unknown execution is not found');
select is(private.mark_linkedin_control_dispatching(null,pg_temp.lid(971),1)->>'outcome','invalid_request','a null execution is invalid');
select is(private.load_linkedin_control_specification(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(999),1)->>'outcome','stale','specification requires the live claim');

-- The specification is the original pinned copy after a newer version exists.
set local role provena_migrator;
insert into results select 'sequence-state',pg_catalog.jsonb_build_object('lock',lock_version,'current',current_version_id) from app.linkedin_sequence_states where campaign_id=pg_temp.lid(71);
set local role provena_web;
insert into results values('copy-a2',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),
  (select (result->>'lock')::bigint from results where name='sequence-state'),pg_temp.result_uuid('sequence-state',array['current']),
  'Changed {first_name}','Changed role',null,'copy323-a2',pg_temp.lid(901)));
set local role provena_migrator;
select ok(exists(select 1 from app.linkedin_sequence_versions where campaign_id=pg_temp.lid(71) and connection_note='Changed {first_name}'),'fixture: a newer Role copy version exists');
set local role provena_worker;
insert into results values('spec-s',private.load_linkedin_control_specification(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1));
select is((select result->>'outcome' from results where name='spec-s'),'loaded','the live claim loads its specification');
select is((select result#>>'{inputs,connectionNote}' from results where name='spec-s'),'Hello {first_name}','specification keeps the original stage version, not the current pointer');
select is((select result#>>'{inputs,campaignName}' from results where name='spec-s'),'pv-li-invite-'||(select result->>'stageId' from results where name='stage-a'),'specification campaign name matches preparation');
select is((select result#>>'{inputs,externalReference}' from results where name='spec-s'),(select result->>'stageId' from results where name='stage-a'),'specification reference is the original stage');
select is((select result#>>'{inputs,providerListId}' from results where name='spec-s'),'100','specification carries the original list');

-- Illegal transitions from claimed.
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"acknowledged"}')->>'outcome','invalid_request','acknowledgement requires possible dispatch');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"unknown","reason":"mutation_unresolved"}')->>'outcome','invalid_request','unresolved mutation requires possible dispatch');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":"Paused","providerMemberId":null}')->>'outcome','invalid_request','readback is accepted only after this claim mutation result');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"operator_required","reason":"participation_unresolved"}')->>'outcome','invalid_request','materialization reasons cannot be reported by the worker');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"retryable","errorCode":"Provider 500 body"}')->>'outcome','invalid_request','retryable codes are closed snake_case codes');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"acknowledged","cancelled":true}')->>'outcome','invalid_request','extra result fields are refused');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"unknown","reason":"member_unresolved"}')->>'outcome','invalid_request','member resolution applies only to an unresolved stop');

-- Legal pre-dispatch outcomes never stamp possible dispatch.
savepoint pre_dispatch;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"unknown","reason":"member_unresolved"}')->>'state','unknown','bounded scan miss is unknown member, never absent');
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1)->>'outcome','stale','an end-of-cycle outcome releases the claim');
set local role provena_migrator;
select ok((pg_temp.exec_for('stop_lead',null,pg_temp.result_uuid('stop-s',array['participationId']))).possible_dispatch_at is null,'pre-dispatch unknown does not stamp possible dispatch');
rollback to pre_dispatch;
savepoint pre_dispatch;
set local role provena_worker;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"retryable","errorCode":"workspace_unavailable"}')->>'state','requested','a pre-dispatch retryable returns the work to requested');
set local role provena_migrator;
select ok((pg_temp.exec_for('stop_lead',null,pg_temp.result_uuid('stop-s',array['participationId']))).possible_dispatch_at is null,'pre-dispatch retry does not stamp possible dispatch');
select ok((pg_temp.exec_for('stop_lead',null,pg_temp.result_uuid('stop-s',array['participationId']))).next_attempt_at>pg_catalog.transaction_timestamp(),'retry backs off');
rollback to pre_dispatch;
savepoint pre_dispatch;
set local role provena_worker;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"operator_required","reason":"spec_unbuildable"}')->>'state','operator_required','an unbuildable specification needs review');
rollback to pre_dispatch;

-- Stop cycle: dispatch, acknowledgement, contradictory readback.
set local role provena_worker;
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1)->>'state','dispatching','possible dispatch is recorded before HTTP');
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1)->>'outcome','invalid_request','possible dispatch is marked once per claim');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"acknowledged"}')->>'state','acknowledged','a 2xx is only an acknowledgement');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":null,"providerMemberId":null}')->>'outcome','invalid_request','a stop readback requires lead status');
savepoint lead_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":"Paused","providerMemberId":"member-ada"}')->>'state','observed_paused','a paused lead is observed paused');
rollback to lead_status;
savepoint lead_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":"Finished","providerMemberId":"member-ada"}')->>'state','observed_inactive','a finished lead is observed inactive, not a contradiction');
rollback to lead_status;
savepoint lead_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":"Failed","providerMemberId":"member-ada"}')->>'state','observed_inactive','a failed lead is observed inactive, not a contradiction');
rollback to lead_status;
savepoint lead_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":"Pending","providerMemberId":"member-ada"}')->>'state','observed_contradiction','a pending lead after acknowledgement is a contradiction');
rollback to lead_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":"InSequence","providerMemberId":"member-ada"}')->>'state','observed_contradiction','a lead still in sequence after acknowledgement is a contradiction');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(971),1,'{"kind":"acknowledged"}')->>'outcome','stale','a finished cycle cannot be written again');
set local role provena_migrator;
create temporary table stop_snapshot on commit drop as select * from pg_temp.exec_for('stop_lead',null,pg_temp.result_uuid('stop-s',array['participationId']));
select ok((select possible_dispatch_at is not null and acknowledged_at is not null and provider_member_id='member-ada' and failure_count=1 and claim_token is null from stop_snapshot),'contradiction keeps sticky evidence, adopts the member identity and releases the claim');

-- Pause cycle: unresolved mutation then paused readback.
set local role provena_worker;
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1)->>'state','dispatching','pause marks possible dispatch');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"unknown","reason":"mutation_unresolved"}')->>'state','unknown','a lost pause response is unresolved, keeping the claim for readback');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":null,"leadStatus":"Paused","providerMemberId":null}')->>'outcome','invalid_request','a pause readback requires campaign status');
savepoint campaign_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":"PAUSED","leadStatus":null,"providerMemberId":null}')->>'state','observed_paused','a paused campaign is observed paused');
rollback to campaign_status;
savepoint campaign_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":"DRAFT","leadStatus":null,"providerMemberId":null}')->>'state','observed_inactive','a never-started campaign is observed inactive');
rollback to campaign_status;
savepoint campaign_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":"IN_PROGRESS","leadStatus":null,"providerMemberId":null}')->>'state','observed_contradiction','a running campaign after the request is a contradiction');
rollback to campaign_status;
savepoint campaign_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":"SCHEDULED","leadStatus":null,"providerMemberId":null}')->>'state','observed_contradiction','a scheduled campaign after the request is a contradiction');
rollback to campaign_status;
savepoint campaign_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":"FINISHED","leadStatus":null,"providerMemberId":null}')->>'state','observed_inactive','a finished campaign is observed inactive');
select is(pg_temp.fixture_claim_count(private.claim_linkedin_control_executions(10,pg_temp.lid(982),300)),0,'an observed inactive pause is a reviewable endpoint, never claimed');
set local role provena_web;
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'expectedGeneration',2,
  'reviewFingerprint',private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31))->>'reviewFingerprint','idempotencyKey',pg_temp.lid(983),'correlationId',pg_temp.lid(901)))->>'outcome',
  'resumed','an observed inactive pause is not in flight for Resume');
set local role provena_migrator;
select ok((pg_temp.exec_for('pause_campaign',pg_temp.result_uuid('stage-a',array['stageId']),null)).closed_by_resume_id is not null,'Resume closes an observed inactive pause');
rollback to campaign_status;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1,'{"kind":"readback","campaignStatus":"PAUSED","leadStatus":null,"providerMemberId":"x"}')->>'state','unknown','a member identity on a campaign readback is a scope mismatch');
set local role provena_migrator;
update app.linkedin_control_executions set next_attempt_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where id=pg_temp.result_uuid('pause-p',array['executionId']);
set local role provena_worker;
insert into results values('claim-3',private.claim_linkedin_control_executions(10,pg_temp.lid(973),300));
select is(pg_temp.fixture_claim('claim-3',0)->>'executionId',(select result->>'executionId' from results where name='pause-p'),'an unknown readback is re-claimed after backoff');
select is((pg_temp.fixture_claim('claim-3',0)->>'claimGeneration')::integer,2,'re-claim advances the generation');
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(971),1)->>'outcome','stale','the earlier holder is stale after re-claim');
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(973),2)->>'state','dispatching','the new holder re-issues the pause');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(973),2,'{"kind":"acknowledged"}')->>'state','acknowledged','pause acknowledged');
select is(private.record_linkedin_control_result(pg_temp.result_uuid('pause-p',array['executionId']),pg_temp.lid(973),2,'{"kind":"readback","campaignStatus":"PAUSED","leadStatus":null,"providerMemberId":null}')->>'state','observed_paused','a paused campaign readback is an observed fact');
set local role provena_migrator;
select is((select pg_catalog.array_agg(kind order by kind) from app.linkedin_control_observations where execution_id=pg_temp.result_uuid('pause-p',array['executionId'])),
  array['acknowledged','readback','unknown','unknown'],'every provider outcome is retained as evidence');
select is((select pg_catalog.count(*)::integer from app.linkedin_control_observations where execution_id=pg_temp.result_uuid('pause-p',array['executionId'])
  and kind='unknown' and reason_code='scope_mismatch' and campaign_status is null and lead_status is null),1,'a readback naming another member is kept as scope-mismatch evidence, never as a status');
select ok((select quiescence='unproven' and claim_token is null from app.linkedin_control_executions where id=pg_temp.result_uuid('pause-p',array['executionId'])),'observed pause still certifies no quiescence');

-- Expired leases: (a) generation advances, (b) evidence is sticky, (c) a dispatched cycle is possibly sent.
update app.linkedin_control_executions set next_attempt_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where id=pg_temp.result_uuid('stop-s',array['executionId']);
set local role provena_worker;
insert into results values('claim-4',private.claim_linkedin_control_executions(1,pg_temp.lid(974),300));
select is(pg_temp.fixture_claim('claim-4',0)->>'providerMemberId','member-ada','a contradiction is re-claimed with the adopted member identity');
select is(private.mark_linkedin_control_dispatching(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(974),2)->>'state','dispatching','the contradiction re-issues the stop');
set local role provena_migrator;
update app.linkedin_control_executions set lease_expires_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where id=pg_temp.result_uuid('stop-s',array['executionId']);
set local role provena_worker;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(974),2,'{"kind":"acknowledged"}')->>'outcome','stale','an expired lease cannot record');
insert into results values('claim-5',private.claim_linkedin_control_executions(1,pg_temp.lid(975),300));
select is((pg_temp.fixture_claim('claim-5',0)->>'claimGeneration')::integer,3,'an expired dispatching claim is re-claimed at a new generation');
select is(private.load_linkedin_control_specification(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(974),2)->>'outcome','stale','the expired holder cannot read the specification');
set local role provena_migrator;
select ok((select e.possible_dispatch_at=s.possible_dispatch_at and e.acknowledged_at=s.acknowledged_at and e.failure_count=2 and e.state='claimed'
  from app.linkedin_control_executions e cross join stop_snapshot s where e.id=s.id),'re-claim keeps possible dispatch and acknowledgement sticky and counts the abandoned dispatch');
select ok(exists(select 1 from app.linkedin_control_observations where execution_id=pg_temp.result_uuid('stop-s',array['executionId']) and claim_generation=2 and kind='unknown' and reason_code='mutation_unresolved'),
  'an abandoned dispatched cycle is recorded as possibly sent');

-- Unauthorized exhaustion; other retryables only back off.
set local role provena_worker;
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(975),3,'{"kind":"retryable","errorCode":"unauthorized"}')->>'state','requested','first unauthorized backs off');
set local role provena_migrator;
update app.linkedin_control_executions set next_attempt_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where id=pg_temp.result_uuid('stop-s',array['executionId']);
set local role provena_worker;
select private.claim_linkedin_control_executions(1,pg_temp.lid(976),300);
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(976),4,'{"kind":"retryable","errorCode":"provider_rate_limited"}')->>'state','requested','a rate limit backs off without exhausting');
set local role provena_migrator;
select is((select failure_count from app.linkedin_control_executions where id=pg_temp.result_uuid('stop-s',array['executionId'])),3,'non-authorization retryables do not count toward exhaustion');
update app.linkedin_control_executions set next_attempt_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where id=pg_temp.result_uuid('stop-s',array['executionId']);
set local role provena_worker;
select private.claim_linkedin_control_executions(1,pg_temp.lid(977),300);
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(977),5,'{"kind":"retryable","errorCode":"unauthorized"}')->>'state','requested','fourth failure still backs off');
set local role provena_migrator;
update app.linkedin_control_executions set next_attempt_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where id=pg_temp.result_uuid('stop-s',array['executionId']);
set local role provena_worker;
select private.claim_linkedin_control_executions(1,pg_temp.lid(978),300);
select is(private.record_linkedin_control_result(pg_temp.result_uuid('stop-s',array['executionId']),pg_temp.lid(978),6,'{"kind":"retryable","errorCode":"unauthorized"}')->>'state','operator_required','repeated unauthorized escalates to operator review');
set local role provena_migrator;
select is((select operator_reason from app.linkedin_control_executions where id=pg_temp.result_uuid('stop-s',array['executionId'])),'unauthorized_exhausted','exhaustion reason is explicit');
select ok((select possible_dispatch_at is not null from app.linkedin_control_executions where id=pg_temp.result_uuid('stop-s',array['executionId'])),'operator review never erases possible dispatch');
update app.linkedin_control_executions set next_attempt_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where company_id in (pg_temp.lid(21),pg_temp.lid(22));
set local role provena_worker;
select is(pg_temp.fixture_claim_count(private.claim_linkedin_control_executions(10,pg_temp.lid(979),300)),0,'reviewable endpoints are never claimed');

-- Read model and Resume.
set local role provena_web;
select is(private.load_linkedin_control_executions(pg_temp.lid(999),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31))->>'outcome','actor_forbidden','read requires the active Member pair');
select is(private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(31))->>'outcome','not_found','read enforces exact Company/Role scope');
insert into results values('view-31',private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31)));
select is((select pg_catalog.jsonb_array_length(result->'executions') from results where name='view-31'),4,'read model lists every open Role execution');
select ok((select pg_catalog.bool_and(item->>'quiescence'='unproven') from results,pg_catalog.jsonb_array_elements(result->'executions') item where name='view-31'),'read model never reports proven quiescence');
select is((select (result->>'pendingPauseIntentCount')::integer from results where name='view-31'),0,'no pause intent remains unmaterialized');
select is((select result->'summarizedStops' from results where name='view-31'),'{"observedPaused":0,"observedInactive":0,"noRemoteResource":0}'::jsonb,'stops needing review stay listed');
savepoint summarized;
set local role provena_migrator;
update app.linkedin_control_executions set state='no_remote_resource',operator_reason=null,revision=revision+1
where id=(pg_temp.exec_for('stop_lead',pg_temp.result_uuid('stage-message',array['stageId']),null)).id;
set local role provena_web;
insert into results values('view-summarized',private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31)));
select is((select pg_catalog.jsonb_array_length(result->'executions') from results where name='view-summarized'),3,'a stop endpoint needing no per-row review is not listed');
select is((select (result#>>'{summarizedStops,noRemoteResource}')::integer from results where name='view-summarized'),1,'a summarized stop endpoint is counted');
select isnt((select result->>'reviewFingerprint' from results where name='view-summarized'),(select result->>'reviewFingerprint' from results where name='view-31'),'summary counts are part of the review fingerprint');
rollback to summarized;
insert into results values('resume-command',pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),'expectedGeneration',2,
  'reviewFingerprint',(select result->>'reviewFingerprint' from results where name='view-31'),'idempotencyKey',pg_temp.lid(966),'correlationId',pg_temp.lid(901)));
select is(private.resume_linkedin_role(pg_temp.lid(999),pg_temp.lid(1),(select result from results where name='resume-command'))->>'outcome','actor_forbidden','Resume requires the active Member pair');
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||'{"companyId":"32300000-0000-4000-8000-000000000022"}'::jsonb from results where name='resume-command'))->>'outcome','not_found','Resume refuses another Company scope');
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||'{"extra":1}'::jsonb from results where name='resume-command'))->>'outcome','invalid_request','Resume accepts only the closed command');
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||'{"expectedGeneration":1,"idempotencyKey":"32300000-0000-4000-8000-000000000967"}'::jsonb from results where name='resume-command'))->>'outcome','conflict','Resume is generation fenced');
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||pg_catalog.jsonb_build_object('reviewFingerprint',pg_catalog.repeat('0',64),'idempotencyKey',pg_temp.lid(968)) from results where name='resume-command'))->>'outcome','review_stale','Resume requires the reviewed fingerprint');
insert into results values('resumed',private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='resume-command')));
select is((select result from results where name='resumed'),'{"outcome":"resumed","generation":3}'::jsonb,'reviewed Resume advances the generation once');
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result from results where name='resume-command')),(select result from results where name='resumed'),'Resume replay returns the same receipt');
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||'{"expectedGeneration":3}'::jsonb from results where name='resume-command'))->>'outcome','conflict','a changed command under the same key conflicts');
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),(select result||pg_catalog.jsonb_build_object('expectedGeneration',3,'idempotencyKey',pg_temp.lid(969)) from results where name='resume-command'))->>'outcome','not_resumable','an enabled Role is not resumable');
set local role provena_migrator;
select ok((select enabled and pause_kind is null and paused_at is null and generation=3 from app.linkedin_role_activations where role_id=pg_temp.lid(31)),'Resume re-enables the manual pause authority');
select is((select pg_catalog.count(*)::integer from pg_temp.fixture_executions() where role_id=pg_temp.lid(31) and operation='pause_campaign' and closed_by_resume_id is not null),2,'Resume closes every reviewed pause endpoint');
select is((select pg_catalog.count(*)::integer from pg_temp.fixture_executions() where role_id=pg_temp.lid(31) and operation='stop_lead' and closed_by_resume_id is null),2,'Resume never closes stop work');
select is((select status::text from app.sequence_enrollments where id=pg_temp.result_uuid('admit-a',array['enrollmentId'])),'stopping','Resume creates no work for a stopping enrollment');
select is((select status::text from app.campaigns where id=pg_temp.lid(71)),'draft','Resume makes no Email lifecycle change');
select is((select pg_catalog.count(*)::integer from app.linkedin_role_resumes where role_id=pg_temp.lid(31)),1,'one Resume receipt is retained');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.role_resumed' and resource_id=pg_temp.lid(31)),1,'Resume is audited once');
select ok(not private.linkedin_positive_effect_is_current(pg_temp.result_uuid('import-a',array['subject','subjectId'])),'Resume never revives a positive subject from an earlier generation');
select is((pg_temp.exec_for('pause_campaign',pg_temp.result_uuid('stage-a',array['stageId']),null)).state,'observed_paused','Resume leaves the remote campaign paused');

-- A no-remote-resource pause can resume, and a later subject carries the new generation.
set local role provena_web;
insert into results values('view-32',private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32)));
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(32),'expectedGeneration',2,
  'reviewFingerprint',(select result->>'reviewFingerprint' from results where name='view-32'),'idempotencyKey',pg_temp.lid(980),'correlationId',pg_temp.lid(902)))->>'outcome','resumed','a never-created campaign needs no remote confirmation');
set local role provena_migrator;
update app.linkedin_campaign_stages set provider_list_id='310',provider_campaign_id='410' where id=pg_temp.result_uuid('stage-d',array['stageId']);
set local role provena_worker;
insert into results values('import-d',private.ensure_linkedin_delivery_effect_subject('import',pg_temp.result_uuid('stage-d',array['stageId']),array[pg_temp.result_uuid('part-d',array['participation','participationId'])],pg_temp.lid(902)));
set local role provena_migrator;
select is((select activation_generation from app.linkedin_delivery_effect_subjects where id=pg_temp.result_uuid('import-d',array['subject','subjectId'])),3::bigint,'a subject registered after Resume carries the new generation');
-- Positive delivery authority and calendar-verified preparation are proven in
-- pgTAP 327 and 329; here they are stubbed so only the control generation decides.
savepoint current_subject_d;
create or replace function private.linkedin_delivery_authority_is_current(p_physical_sender_id uuid,p_company_id uuid,p_role_id uuid,p_kind text) returns boolean
language sql stable security definer set search_path='' as $stub$ select true; $stub$;
update app.linkedin_campaign_stages set status='prepared',claim_token=null,lease_expires_at=null where id=pg_temp.result_uuid('stage-d',array['stageId']);
select ok(private.linkedin_positive_effect_is_current(pg_temp.result_uuid('import-d',array['subject','subjectId'])),'a current subject after Resume is current');
rollback to current_subject_d;

-- Terminal closure is never resumable.
savepoint archived_kind;
update app.linkedin_role_activations set enabled=false,generation=generation+1,pause_kind='role_archived',paused_at=now() where role_id=pg_temp.lid(33);
set local role provena_web;
select is(private.resume_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(22),'roleId',pg_temp.lid(33),'expectedGeneration',2,
  'reviewFingerprint',private.load_linkedin_control_executions(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33))->>'reviewFingerprint','idempotencyKey',pg_temp.lid(981),'correlationId',pg_temp.lid(903)))->>'outcome','not_resumable','Role closure is never resumable');
rollback to archived_kind;

-- Append-only and immutable history.
set local role provena_migrator;
select throws_ok($q$update app.linkedin_control_observations set reason_code='x' where execution_id in (select id from pg_temp.fixture_executions())$q$,'55000',null,'evidence is append-only');
select throws_ok($q$delete from app.linkedin_control_execution_intents where execution_id in (select id from pg_temp.fixture_executions())$q$,'55000',null,'convergence links are append-only');
select throws_ok($q$update app.linkedin_role_resumes set review_fingerprint=pg_catalog.repeat('1',64) where role_id=pg_temp.lid(31)$q$,'55000',null,'Resume receipts are append-only');
select throws_ok($q$update app.linkedin_control_executions set provider_campaign_id='999',revision=revision+1 where role_id=pg_temp.lid(31)$q$,'55000',null,'execution resources cannot be retargeted');
select throws_ok($q$update app.linkedin_control_executions set possible_dispatch_at=null,revision=revision+1 where possible_dispatch_at is not null and role_id=pg_temp.lid(31)$q$,'55000',null,'possible dispatch is sticky');
select throws_ok($q$update app.linkedin_control_executions set state='requested',revision=revision+1 where closed_by_resume_id is not null and role_id=pg_temp.lid(31)$q$,'55000',null,'a closed execution cannot reopen');
select throws_ok($q$delete from app.linkedin_control_executions where role_id=pg_temp.lid(31)$q$,'55000',null,'executions are retained');
select throws_ok($q$insert into app.linkedin_control_executions(operation,company_id,role_id,stage_id,provider_campaign_id,state,quiescence) values('pause_campaign',pg_temp.lid(21),pg_temp.lid(34),(select stage_id from pg_temp.fixture_executions() limit 1),'1','requested','proven')$q$,'23514',null,'quiescence is fixed unproven');

-- Grants, RLS and the Resume boundary.
reset role;
select function_privs_are('private','claim_linkedin_control_executions',array['integer','uuid','integer'],'provena_worker',array['EXECUTE'],'worker claims');
select function_privs_are('private','claim_linkedin_control_executions',array['integer','uuid','integer'],'provena_web',array[]::text[],'web cannot claim');
select function_privs_are('private','mark_linkedin_control_dispatching',array['uuid','uuid','bigint'],'provena_worker',array['EXECUTE'],'worker marks dispatch');
select function_privs_are('private','mark_linkedin_control_dispatching',array['uuid','uuid','bigint'],'provena_web',array[]::text[],'web cannot mark dispatch');
select function_privs_are('private','record_linkedin_control_result',array['uuid','uuid','bigint','jsonb'],'provena_worker',array['EXECUTE'],'worker records results');
select function_privs_are('private','record_linkedin_control_result',array['uuid','uuid','bigint','jsonb'],'provena_web',array[]::text[],'web cannot record results');
select function_privs_are('private','load_linkedin_control_specification',array['uuid','uuid','bigint'],'provena_worker',array['EXECUTE'],'worker loads the fenced specification');
select function_privs_are('private','load_linkedin_control_specification',array['uuid','uuid','bigint'],'provena_web',array[]::text[],'web cannot read reviewed copy through the control door');
select function_privs_are('private','load_linkedin_control_executions',array['uuid','uuid','uuid','uuid'],'provena_web',array['EXECUTE'],'web reads executions');
select function_privs_are('private','load_linkedin_control_executions',array['uuid','uuid','uuid','uuid'],'provena_worker',array[]::text[],'worker has no Member read');
select function_privs_are('private','resume_linkedin_role',array['uuid','uuid','jsonb'],'provena_web',array['EXECUTE'],'web resumes');
select function_privs_are('private','resume_linkedin_role',array['uuid','uuid','jsonb'],'provena_worker',array[]::text[],'no worker or account-recovery path can Resume');
select ok(not pg_catalog.has_function_privilege('authenticated','private.resume_linkedin_role(uuid,uuid,jsonb)','EXECUTE') and not pg_catalog.has_function_privilege('anon','private.resume_linkedin_role(uuid,uuid,jsonb)','EXECUTE'),'browser roles cannot Resume');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.materialize_linkedin_control_executions(uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.linkedin_positive_effect_is_current(uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.linkedin_positive_effect_is_current(uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.linkedin_control_fence_outcome(app.linkedin_control_executions,uuid,bigint)','EXECUTE'),'helpers have no runtime grant');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values('app.linkedin_control_executions'),('app.linkedin_control_execution_intents'),('app.linkedin_control_observations'),('app.linkedin_role_resumes')) t(name)
  where relation.oid=t.name::pg_catalog.regclass and relation.relrowsecurity),4,'RLS is enabled on every new table');
select is((select pg_catalog.count(*)::integer from (values('app.linkedin_control_executions'),('app.linkedin_control_execution_intents'),('app.linkedin_control_observations'),('app.linkedin_role_resumes')) t(name)
  cross join (values('provena_web'),('provena_worker')) r(role_name) cross join (values('select'),('insert'),('update'),('delete')) p(privilege_name)
  where pg_catalog.has_table_privilege(r.role_name,t.name,p.privilege_name)),0,'runtime roles hold no table privilege');
select is((select pg_catalog.array_agg(distinct policy.polname::text) from pg_catalog.pg_policy policy
  where policy.polrelid in ('app.linkedin_control_executions'::pg_catalog.regclass,'app.linkedin_control_execution_intents'::pg_catalog.regclass,'app.linkedin_control_observations'::pg_catalog.regclass,'app.linkedin_role_resumes'::pg_catalog.regclass)),
  array['backup_select'],'only the backup read policy exists');
select ok(exists(select 1 from app.schema_revisions where revision='20261127021100' and minimum_runtime_revision='20261117030958' and release_sha is null),'the remote control revision keeps the ledger floor');
select * from finish();
rollback;
