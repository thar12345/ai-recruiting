begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261127081600' and minimum_runtime_revision='20261127081500' and release_sha is null),
  'LinkedIn delivery dispatch revision keeps the authority floor');
grant provena_web,provena_worker,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32900000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
-- Operator doors run under provena_release_operator, which has no access to the
-- pgTAP extension schema, so only the door call switches role; every
-- assertion runs as the session owner.
create function pg_temp.as_operator(p_statement text) returns jsonb language plpgsql as $f$
declare result_value jsonb;
begin
  execute 'set local role provena_release_operator';
  execute p_statement into result_value;
  execute 'reset role';
  return result_value;
end
$f$;
create temporary table results(name text primary key,result jsonb);
grant select,insert,update on results to provena_migrator,provena_worker,provena_web,provena_release_operator;
create function pg_temp.r(p_name text) returns jsonb language sql stable as $f$ select result from results where name=p_name; $f$;
create function pg_temp.claims(p_name text) returns jsonb language sql stable as $f$ select result->'claims' from results where name=p_name; $f$;
create function pg_temp.claim_of(p_name text,p_index integer) returns jsonb language sql stable as $f$ select result->'claims'->p_index from results where name=p_name; $f$;
create function pg_temp.admit(p_claim jsonb) returns jsonb language sql as $f$
 select private.admit_linkedin_delivery_effect((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,(p_claim->>'subjectId')::uuid);
$f$;
create function pg_temp.mark(p_claim jsonb,p_credential text default repeat('a',64)) returns jsonb language sql as $f$
 select private.mark_linkedin_delivery_dispatching((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,(p_claim->>'subjectId')::uuid,p_credential);
$f$;
create function pg_temp.record(p_claim jsonb,p_result jsonb) returns jsonb language sql as $f$
 select private.record_linkedin_delivery_result((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,p_result);
$f$;
grant execute on function pg_temp.lid(integer),pg_temp.r(text),pg_temp.claims(text),pg_temp.claim_of(text,integer),pg_temp.admit(jsonb),pg_temp.mark(jsonb,text),pg_temp.record(jsonb,jsonb)
 to provena_migrator,provena_worker,provena_web,provena_release_operator;

-- Fixture through the real doors: one Company, one hiring manager sender
-- attached to Role A (four candidates) and Role B (two candidates).
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin329@example.test','Delivery CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(21),'Company A','linkedin329-a','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.lid(21),pg_temp.lid(41),'329','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-329/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'3291','Taylor Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11)),(pg_temp.lid(72),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('1',64)),(pg_temp.lid(82),pg_temp.lid(72),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('2',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,1,0,'Hello','<p>Plain email copy</p>','[]'::jsonb from app.campaign_versions version where version.id in (pg_temp.lid(81),pg_temp.lid(82));
update app.campaigns set current_version_id=case id when pg_temp.lid(71) then pg_temp.lid(81) else pg_temp.lid(82) end where id in (pg_temp.lid(71),pg_temp.lid(72));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub329-a',now(),repeat('1',64)),(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub329-b',now(),repeat('2',64));
create temporary table candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on candidates to provena_web,provena_worker,provena_migrator;
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id)
select slot,case when slot<=4 then pg_temp.lid(31) else pg_temp.lid(32) end,case when slot<=4 then pg_temp.lid(71) else pg_temp.lid(72) end,
  case when slot<=4 then pg_temp.lid(81) else pg_temp.lid(82) end,case when slot<=4 then pg_temp.lid(91) else pg_temp.lid(92) end,pg_temp.lid(100+slot),pg_temp.lid(110+slot)
from pg_catalog.generate_series(1,6) slot;
insert into app.people(id,full_name) select person_id,'Ada Example'||slot from candidates;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
select person_id,'linkedin_url','https://www.linkedin.com/in/ada-329-'||slot||'/','linkedin.com/in/ada-329-'||slot,true,now(),now() from candidates;
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'delivery329',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
-- Distinct enrichment times make the FIFO order within each Role explicit.
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now()-interval '1 hour'+slot*interval '1 minute',now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach329-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach329-b',pg_temp.lid(902)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy329-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy329-b',pg_temp.lid(902)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32)));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,2,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid);
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,2,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid);
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid,3,'activate329-a',pg_temp.lid(901))->>'outcome','activated','Role A activated');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid,3,'activate329-b',pg_temp.lid(902))->>'outcome','activated','Role B activated');
set local role provena_worker;
insert into results select 'admit-'||slot,private.admit_linkedin_candidate(membership_id,pg_temp.lid(901)) from candidates order by slot;
select is((select pg_catalog.count(*)::integer from results where name like 'admit-%' and result->>'outcome'='admitted'),6,'six candidates admitted');
insert into results values('stage-a',private.request_linkedin_stage_for_enrollment((pg_temp.r('admit-1')->>'enrollmentId')::uuid,'invite',pg_temp.lid(901))),
('stage-b',private.request_linkedin_stage_for_enrollment((pg_temp.r('admit-5')->>'enrollmentId')::uuid,'invite',pg_temp.lid(902)));
set local role provena_migrator;
-- Calendar-verified preparation is out of scope here; the stage is settled prepared by its owner.
update app.linkedin_campaign_stages set provider_list_id=case role_id when pg_temp.lid(31) then '100' else '101' end,provider_campaign_id=case role_id when pg_temp.lid(31) then '200' else '201' end,
  status='prepared',claim_token=null,lease_expires_at=null where company_id=pg_temp.lid(21);
select is((select pg_catalog.count(*)::integer from app.linkedin_stage_participations where company_id=pg_temp.lid(21)),6,'every admitted enrollment is bound to its Role stage');
-- Widen the window so the suite does not depend on the hour it runs.
update app.linkedin_delivery_policy set window_start_minute=0,window_end_minute=1440;

set local role provena_worker;
select is(private.claim_linkedin_delivery_slots(5,pg_temp.lid(801),120,repeat('a',64)),'{"outcome":"claimed","claims":[]}'::jsonb,'without authority nothing is claimed');
reset role;
reset role;
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'329',repeat('a',64),repeat('f',64),
  array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour'],now()+interval '60 days',pg_temp.lid(11),pg_temp.lid(701),pg_temp.lid(901))$op$)->>'outcome','recorded','evidence recorded');
insert into results values('grant',pg_temp.as_operator($op$select private.authorize_linkedin_delivery('329',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import','invite_start','message_import','message_start'],'{}'::uuid[],
  now()-interval '1 minute',now()+interval '30 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(710),pg_temp.lid(901))$op$));
select is(pg_temp.r('grant')->>'outcome','authorized','automated delivery granted');
reset role;

-- Fairness: equal turns per Role, strict FIFO within a Role.
set local role provena_worker;
insert into results values('claim-1',private.claim_linkedin_delivery_slots(5,pg_temp.lid(801),120,repeat('a',64)));
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-1')),5,'five slots claimed');
select is((select pg_catalog.array_agg(claim.value->>'enrollmentId' order by claim.ordinality) from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-1')) with ordinality as claim(value,ordinality)),
  array[pg_temp.r('admit-1')->>'enrollmentId',pg_temp.r('admit-5')->>'enrollmentId',pg_temp.r('admit-2')->>'enrollmentId',pg_temp.r('admit-6')->>'enrollmentId',pg_temp.r('admit-3')->>'enrollmentId'],
  'Roles alternate and each Role serves its oldest eligible candidate first');
select ok((select bool_and(claim->>'operation'='import' and claim->>'stage'='invite' and claim->>'firstName' is not null and claim->>'profileUrl' is not null)
  from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-1')) claim),'import claims carry the frozen profile and first name');
reset role;
set local role provena_migrator;
select is((select consumed from app.linkedin_sender_action_budgets where physical_sender_id=pg_temp.lid(51) and action_kind='invite'),5,'each import claim spent one invite before any HTTP');
select ok((select bool_and(claim->>'lastName'=person.last_name) from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-1')) claim
  join app.sequence_enrollments enrollment on enrollment.id=(claim->>'enrollmentId')::uuid join app.people person on person.id=enrollment.person_id),
  'import claims carry the person''s last name, which HeyReach requires');
reset role;

-- Happy path through acknowledgement, membership and acceptance.
set local role provena_worker;
select is(pg_temp.mark(pg_temp.claim_of('claim-1',0))->>'outcome','invalid_request','the mark requires this generation''s admission');
select is(pg_temp.admit(pg_temp.claim_of('claim-1',0))->>'outcome','admitted','admission recorded');
select is(pg_temp.mark(pg_temp.claim_of('claim-1',0),repeat('b',64)),'{"outcome":"refused","code":"credential_mismatch"}'::jsonb,'a rotated HeyReach key refuses the mark');
select is(pg_temp.admit(pg_temp.claim_of('claim-1',1))->>'outcome','admitted','second admission recorded');
select is(pg_temp.mark(pg_temp.claim_of('claim-1',1)),'{"outcome":"dispatching"}'::jsonb,'a fully fenced import is marked possibly dispatched');
select is(pg_temp.mark(pg_temp.claim_of('claim-1',1))->>'outcome','stale','a marked claim cannot be marked again');
select is(pg_temp.record(pg_temp.claim_of('claim-1',1),'{"kind":"acknowledged","importCounts":{"added":1,"updated":0,"failed":0}}'),'{"outcome":"recorded","state":"acknowledged"}'::jsonb,'acknowledgement recorded');
select is(pg_temp.record(pg_temp.claim_of('claim-1',1),'{"kind":"membership","lead":{"campaignLeadId":"501","memberId":"ACoAAA329","campaignStatus":"InSequence","connectionStatus":"ConnectionSent","messageStatus":"None"}}'),
  '{"outcome":"recorded","state":"observed"}'::jsonb,'membership readback observed');
reset role;
set local role provena_migrator;
select ok((select subject.possible_dispatch_at is not null and subject.acknowledged_at is not null from app.linkedin_delivery_effect_subjects subject
  where subject.id=(pg_temp.claim_of('claim-1',1)->>'subjectId')::uuid),'the ledger subject carries sticky possible dispatch and acknowledgement');
select ok((select action.sent_observed_at is not null and action.actual_sent_at is null and action.provider_attempted_at is not null from app.linkedin_enrollment_actions action
  where action.sequence_enrollment_id=(pg_temp.r('admit-5')->>'enrollmentId')::uuid and action.kind='request'),'the invitation is sent-observed, never given a sent timestamp');
select is((select pg_catalog.count(*)::integer from app.outreach_contact_history where company_id=pg_temp.lid(21)),1,'sent-observed invitation records contact');
update app.linkedin_delivery_observations set next_observe_at=clock_timestamp()-interval '1 second';
reset role;
set local role provena_worker;
insert into results values('observe-1',private.claim_linkedin_delivery_observations(5,pg_temp.lid(802),120));
select is(pg_catalog.jsonb_array_length(pg_temp.r('observe-1')->'claims'),1,'one acknowledged import is due for readback');
select is(private.settle_linkedin_delivery_observation((pg_temp.r('observe-1')#>>'{claims,0,observationId}')::uuid,pg_temp.lid(802),1,
  '{"kind":"observed","lead":{"campaignLeadId":"501","memberId":"ACoAAA329","campaignStatus":"InSequence","connectionStatus":"ConnectionAccepted","messageStatus":"None"}}')->>'outcome','settled','acceptance settled');
reset role;
set local role provena_migrator;
select ok((select acceptance.observed_at is not null and message.state='ready' and message.eligible_at=private.linkedin_next_window_slot(acceptance.observed_at+interval '24 hours')
  from app.linkedin_enrollment_actions acceptance join app.linkedin_enrollment_actions message on message.sequence_enrollment_id=acceptance.sequence_enrollment_id and message.kind='message'
  where acceptance.sequence_enrollment_id=(pg_temp.r('admit-5')->>'enrollmentId')::uuid and acceptance.kind='acceptance'),
  'first observed acceptance schedules the message 24 hours later in the window');
select ok(exists(select 1 from app.linkedin_campaign_stages where role_id=pg_temp.lid(32) and stage='message'),'acceptance requests the message stage');
select ok((select completed_at is not null and completion_reason='accepted' from app.linkedin_delivery_observations where dispatch_id=(pg_temp.claim_of('claim-1',1)->>'dispatchId')::uuid),'observation completes at acceptance');
reset role;

-- Ambiguity is never retried; a lapsed mark is unknown and never re-marked.
set local role provena_worker;
select is(pg_temp.admit(pg_temp.claim_of('claim-1',2))->>'outcome','admitted','third admission');
select is(pg_temp.mark(pg_temp.claim_of('claim-1',2))->>'outcome','dispatching','third import marked');
select is(pg_temp.record(pg_temp.claim_of('claim-1',2),'{"kind":"unknown","reason":"mutation_unresolved"}'),'{"outcome":"recorded","state":"unknown"}'::jsonb,'ambiguous result recorded unknown');
select is(pg_temp.mark(pg_temp.claim_of('claim-1',2))->>'outcome','stale','an unknown dispatch is never marked again');
select is(pg_temp.admit(pg_temp.claim_of('claim-1',3))->>'outcome','admitted','fourth admission');
select is(pg_temp.mark(pg_temp.claim_of('claim-1',3))->>'outcome','dispatching','fourth import marked');
reset role;
set local role provena_migrator;
update app.linkedin_delivery_dispatches set lease_expires_at=clock_timestamp()-interval '1 second' where id=(pg_temp.claim_of('claim-1',3)->>'dispatchId')::uuid;
reset role;

-- A definite 429 requeues; only then may the same dispatch be marked again.
set local role provena_worker;
select is(pg_temp.admit(pg_temp.claim_of('claim-1',4))->>'outcome','admitted','fifth admission');
select is(pg_temp.mark(pg_temp.claim_of('claim-1',4))->>'outcome','dispatching','fifth import marked');
select is(pg_temp.record(pg_temp.claim_of('claim-1',4),'{"kind":"rate_limited"}'),'{"outcome":"recorded","state":"queued"}'::jsonb,'a 429 returns the dispatch to the queue');
reset role;
set local role provena_migrator;
select ok((select cooldown_until>clock_timestamp() from app.linkedin_provider_gates where provider_workspace_id='329'),'a 429 cools the workspace gate');
select is((select pg_catalog.jsonb_build_object('consumed',consumed,'refunded',refunded) from app.linkedin_sender_action_budgets where physical_sender_id=pg_temp.lid(51) and action_kind='invite'),
  '{"consumed":5,"refunded":2}'::jsonb,'the 429 and the refusal before the mark are refunded; unknown and lapsed dispatches keep their invites');
select ok(exists(select 1 from app.linkedin_action_refunds refund join app.linkedin_action_admissions admission on admission.id=refund.admission_id
  where admission.dispatch_id=(pg_temp.claim_of('claim-1',0)->>'dispatchId')::uuid and refund.reason='refused'),'a refusal before the mark refunds its reservation');
select ok(exists(select 1 from app.linkedin_action_refunds refund join app.linkedin_action_admissions admission on admission.id=refund.admission_id
  where admission.dispatch_id=(pg_temp.claim_of('claim-1',4)->>'dispatchId')::uuid and refund.reason='rate_limited'),'the refund names the 429');
select ok((select possible_dispatch_at is not null and last_result='rate_limited' and definite_rejections=1 from app.linkedin_delivery_dispatches where id=(pg_temp.claim_of('claim-1',4)->>'dispatchId')::uuid),
  'possible dispatch stays as evidence on the requeued dispatch');
update app.linkedin_provider_gates set cooldown_until=null where provider_workspace_id='329';
update app.linkedin_delivery_dispatches set next_attempt_at=clock_timestamp()-interval '1 second' where id=(pg_temp.claim_of('claim-1',4)->>'dispatchId')::uuid;
reset role;
set local role provena_worker;
insert into results values('claim-2',private.claim_linkedin_delivery_slots(5,pg_temp.lid(803),120,repeat('a',64)));
reset role;
set local role provena_migrator;
select is((select state||':'||unknown_reason from app.linkedin_delivery_dispatches where id=(pg_temp.claim_of('claim-1',3)->>'dispatchId')::uuid),'unknown:lease_lapsed',
  'a mark whose lease lapsed becomes unknown and is never released for another call');
select ok((select unknown_at is not null from app.linkedin_delivery_effect_subjects where id=(pg_temp.claim_of('claim-1',3)->>'subjectId')::uuid),'its ledger subject records sticky uncertainty');
select ok(not exists(select 1 from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-2')) claim where claim->>'dispatchId' in
  (pg_temp.claim_of('claim-1',2)->>'dispatchId',pg_temp.claim_of('claim-1',3)->>'dispatchId')),'unknown dispatches are never claimed again');
reset role;
select is((select claim->>'dispatchId' from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-2')) claim where claim->>'dispatchId'=pg_temp.claim_of('claim-1',4)->>'dispatchId'),
  pg_temp.claim_of('claim-1',4)->>'dispatchId','the rate-limited dispatch is reclaimed with its queue position');
set local role provena_worker;
select is((select pg_temp.admit(claim)->>'outcome' from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-2')) claim where claim->>'dispatchId'=pg_temp.claim_of('claim-1',4)->>'dispatchId'),
  'admitted','the requeued dispatch is admitted under its new generation');
select is((select pg_temp.mark(claim)->>'outcome' from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-2')) claim where claim->>'dispatchId'=pg_temp.claim_of('claim-1',4)->>'dispatchId'),
  'dispatching','a definitely rejected dispatch may be marked again');
savepoint definite_refusal;
select is((select pg_temp.record(claim,'{"kind":"operator_required","reason":"provider_rejected"}') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-2')) claim
  where claim->>'dispatchId'=pg_temp.claim_of('claim-1',4)->>'dispatchId'),'{"outcome":"recorded","state":"operator_required"}'::jsonb,'a definite refusal after the mark goes to review');
reset role;
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('consumed',consumed,'refunded',refunded) from app.linkedin_sender_action_budgets where physical_sender_id=pg_temp.lid(51) and action_kind='invite'),
  '{"consumed":8,"refunded":3}'::jsonb,'a definite refusal after the mark returns its invite');
select ok(exists(select 1 from app.linkedin_action_refunds refund join app.linkedin_action_admissions admission on admission.id=refund.admission_id
  where admission.dispatch_id=(pg_temp.claim_of('claim-1',4)->>'dispatchId')::uuid and refund.reason='operator_required'),'the refund names the review');
rollback to definite_refusal;
select is((select pg_temp.record(claim,'{"kind":"acknowledged","importCounts":null}') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-2')) claim
  where claim->>'dispatchId'=pg_temp.claim_of('claim-1',4)->>'dispatchId'),'{"outcome":"recorded","state":"acknowledged"}'::jsonb,'the re-marked dispatch is acknowledged');
reset role;
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('consumed',consumed,'refunded',refunded) from app.linkedin_sender_action_budgets where physical_sender_id=pg_temp.lid(51) and action_kind='invite'),
  '{"consumed":8,"refunded":2}'::jsonb,'the reclaimed dispatch and the two new invitations each spent one invite again');
select is((select pg_catalog.count(*)::integer from app.linkedin_action_admissions where dispatch_id=(pg_temp.claim_of('claim-1',4)->>'dispatchId')::uuid),2,
  'the reclaimed dispatch holds a second reservation');
select ok(exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.participation_id=(select participation_id from app.linkedin_delivery_dispatches
  where id=(pg_temp.claim_of('claim-1',0)->>'dispatchId')::uuid) and dispatch.state='claimed'),'a participation whose only dispatch was refused before the mark is offered again');
reset role;
set local role provena_worker;
reset role;

-- Races decided at the mark: revocation and Role pause refuse an admitted claim.
set local role provena_worker;
insert into results values('claim-3',(select pg_catalog.jsonb_build_object('claims',pg_catalog.jsonb_agg(claim)) from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-2')) claim
  where claim->>'dispatchId'<>pg_temp.claim_of('claim-1',4)->>'dispatchId'));
select ok(pg_catalog.jsonb_array_length(pg_temp.claims('claim-3'))>=1,'the stage Start and the next invitations were claimed in the same run');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-3')) claim where claim->>'operation'='start' and claim->>'stage'='invite'
  and pg_catalog.jsonb_array_length(claim->'participationIds')=2),'a stage with an acknowledged, observed import is started once over every possibly imported recipient');
select is(pg_temp.admit(pg_temp.claim_of('claim-3',0))->>'outcome','admitted','admitted before revocation');
reset role;
reset role;
select is(pg_temp.as_operator($op$select private.revoke_linkedin_delivery_authorization((pg_temp.r('grant')->>'authorizationId')::uuid,'consent_withdrawn',pg_temp.lid(11),pg_temp.lid(730),pg_temp.lid(901))$op$)->>'outcome','revoked','grant revoked');
reset role;
set local role provena_worker;
select is(pg_temp.mark(pg_temp.claim_of('claim-3',0)),'{"outcome":"refused","code":"authority_revoked"}'::jsonb,'revocation between admission and mark refuses, provably unsent');
select is(private.claim_linkedin_delivery_slots(5,pg_temp.lid(804),120,repeat('a',64)),'{"outcome":"claimed","claims":[]}'::jsonb,'nothing is claimed after revocation');
reset role;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where company_id=pg_temp.lid(21) and possible_dispatch_at is not null),4,
  'only the four marked dispatches carry possible dispatch; refused dispatches never do');
select throws_ok($q$update app.linkedin_delivery_dispatches set possible_dispatch_at=null where company_id='32900000-0000-4000-8000-000000000021'::uuid and possible_dispatch_at is not null$q$,'55000',null,'possible dispatch is sticky');
select throws_ok($q$delete from app.linkedin_action_admissions$q$,'55000',null,'budget reservations are never refunded');
reset role;

-- Grants.
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker',signature,'EXECUTE') and not pg_catalog.has_function_privilege('provena_web',signature,'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_release_operator',signature,'EXECUTE'))
  from pg_catalog.unnest(array['private.claim_linkedin_delivery_slots(integer,uuid,integer,text)','private.admit_linkedin_delivery_effect(uuid,uuid,bigint,uuid)',
    'private.mark_linkedin_delivery_dispatching(uuid,uuid,bigint,uuid,text)','private.record_linkedin_delivery_result(uuid,uuid,bigint,jsonb)',
    'private.claim_linkedin_delivery_observations(integer,uuid,integer)','private.settle_linkedin_delivery_observation(uuid,uuid,bigint,jsonb)',
    'private.record_linkedin_control_draft_inactive(uuid,uuid,bigint)']) signature),
  'dispatch doors are worker-only');
select ok((select bool_and(not pg_catalog.has_function_privilege('provena_worker',signature,'EXECUTE'))
  from pg_catalog.unnest(array['private.create_linkedin_import_dispatch(uuid,uuid,text,uuid,integer,uuid)','private.apply_linkedin_lead_readback(uuid,jsonb,uuid)',
    'private.release_lapsed_linkedin_delivery_dispatches(uuid[])','private.linkedin_delivery_dispatch_refusal(app.linkedin_delivery_dispatches)']) signature),
  'dispatch helpers have no runtime grant');
select ok((select bool_and(class.relrowsecurity) from pg_catalog.pg_class class where class.oid in ('app.linkedin_delivery_dispatches'::regclass,'app.linkedin_delivery_observations'::regclass)),
  'dispatch tables have row-level security');
select ok(pg_catalog.has_function_privilege('provena_release_operator','private.load_linkedin_delivery_status(uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.load_linkedin_delivery_status(uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.load_linkedin_delivery_status(uuid,uuid)','EXECUTE'),'the delivery status read belongs to the release operator only');
insert into results values('status',pg_temp.as_operator($op$select private.load_linkedin_delivery_status(pg_temp.lid(21),pg_temp.lid(51))$op$));
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.r('status')) key),array['budgetDay','budgets','dispatches','outcome','stages'],'the status read has its frozen keys');
select ok(pg_catalog.jsonb_array_length(pg_temp.r('status')->'stages')>0 and pg_catalog.jsonb_array_length(pg_temp.r('status')->'dispatches')>0,'the status read lists the fixture stages and dispatch counts');
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.r('status')->'stages'->0) key),array['reasonCode','roleId','stage','stageId','startBlockedReason','status'],'a stage row carries codes and identifiers only');
select is(pg_temp.as_operator($op$select private.load_linkedin_delivery_status(null,pg_temp.lid(51))$op$)->>'outcome','invalid_input','the status read requires a Company and sender');

select * from finish();
rollback;
