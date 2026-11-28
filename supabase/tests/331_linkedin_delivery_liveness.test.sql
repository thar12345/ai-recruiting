begin;
select no_plan();
grant provena_web,provena_worker,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('33100000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
-- Operator doors run under provena_release_operator, which has no access to the
-- pgTAP extension schema, so only the door call switches role.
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
create function pg_temp.enrollment(p_slot integer) returns uuid language sql stable as $f$ select (result->>'enrollmentId')::uuid from results where name='admit-'||p_slot; $f$;
create function pg_temp.claim_for(p_name text,p_slot integer) returns jsonb language sql stable as $f$
 select claim from pg_catalog.jsonb_array_elements((select result->'claims' from results where name=p_name)) claim
 where claim->>'operation'='import' and (claim->>'enrollmentId')::uuid=(select (result->>'enrollmentId')::uuid from results where name='admit-'||p_slot);
$f$;
create function pg_temp.start_of(p_name text) returns jsonb language sql stable as $f$
 select claim from pg_catalog.jsonb_array_elements((select result->'claims' from results where name=p_name)) claim where claim->>'operation'='start';
$f$;
create function pg_temp.part(p_slot integer) returns uuid language sql stable as $f$
 select participant.id from app.linkedin_stage_participations participant join app.linkedin_campaign_stages stage on stage.id=participant.stage_id
 where stage.stage='invite' and participant.enrollment_id=(select (result->>'enrollmentId')::uuid from results where name='admit-'||p_slot);
$f$;
create function pg_temp.invite_stage(p_role integer) returns uuid language sql stable as $f$
 select stage.id from app.linkedin_campaign_stages stage where stage.stage='invite'
 and stage.role_id=('33100000-0000-4000-8000-'||pg_catalog.lpad(p_role::text,12,'0'))::uuid;
$f$;
create function pg_temp.admit(p_claim jsonb) returns jsonb language sql as $f$
 select private.admit_linkedin_delivery_effect((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,(p_claim->>'subjectId')::uuid);
$f$;
create function pg_temp.mark(p_claim jsonb,p_credential text default repeat('a',64)) returns jsonb language sql as $f$
 select private.mark_linkedin_delivery_dispatching((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,(p_claim->>'subjectId')::uuid,p_credential);
$f$;
create function pg_temp.record(p_claim jsonb,p_result jsonb) returns jsonb language sql as $f$
 select private.record_linkedin_delivery_result((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,p_result);
$f$;
create function pg_temp.lead(p_campaign_lead_id text) returns jsonb language sql immutable as $f$
 select pg_catalog.jsonb_build_object('kind','membership','lead',pg_catalog.jsonb_build_object('campaignLeadId',p_campaign_lead_id,'memberId','ACoAAA331x'||p_campaign_lead_id,
   'campaignStatus','InSequence','connectionStatus','ConnectionSent','messageStatus','None'));
$f$;
grant execute on function pg_temp.lid(integer),pg_temp.r(text),pg_temp.claims(text),pg_temp.enrollment(integer),pg_temp.claim_for(text,integer),pg_temp.start_of(text),
 pg_temp.part(integer),pg_temp.invite_stage(integer),pg_temp.admit(jsonb),pg_temp.mark(jsonb,text),pg_temp.record(jsonb,jsonb),pg_temp.lead(text)
 to provena_migrator,provena_worker,provena_web,provena_release_operator;

-- Fixture through the real doors: one Company and one hiring manager sender
-- attached to Role A (sixty candidates) and Role B (three candidates).
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin331@example.test','Delivery CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(21),'Company A','linkedin331-a','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.lid(21),pg_temp.lid(41),'331','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-331/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'3311','Taylor Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11)),(pg_temp.lid(72),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('1',64)),(pg_temp.lid(82),pg_temp.lid(72),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('2',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,1,0,'Hello','<p>Plain email copy</p>','[]'::jsonb from app.campaign_versions version where version.id in (pg_temp.lid(81),pg_temp.lid(82));
update app.campaigns set current_version_id=case id when pg_temp.lid(71) then pg_temp.lid(81) else pg_temp.lid(82) end where id in (pg_temp.lid(71),pg_temp.lid(72));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub331-a',now(),repeat('1',64)),(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub331-b',now(),repeat('2',64));
create temporary table candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on candidates to provena_web,provena_worker,provena_migrator;
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id)
select slot,case when slot<=60 then pg_temp.lid(31) else pg_temp.lid(32) end,case when slot<=60 then pg_temp.lid(71) else pg_temp.lid(72) end,
  case when slot<=60 then pg_temp.lid(81) else pg_temp.lid(82) end,case when slot<=60 then pg_temp.lid(91) else pg_temp.lid(92) end,pg_temp.lid(1000+slot),pg_temp.lid(2000+slot)
from pg_catalog.generate_series(1,63) slot;
insert into app.people(id,full_name) select person_id,'Ada Example'||slot from candidates;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
select person_id,'linkedin_url','https://www.linkedin.com/in/ada-331-'||slot||'/','linkedin.com/in/ada-331-'||slot,true,now(),now() from candidates;
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'delivery331',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
-- Distinct enrichment times make the FIFO order within each Role the slot order.
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now()-interval '1 day'+slot*interval '1 minute',now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach331-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach331-b',pg_temp.lid(902)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy331-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy331-b',pg_temp.lid(902)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32)));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,2,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid);
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,2,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid);
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid,3,'activate331-a',pg_temp.lid(901))->>'outcome','activated','Role A activated');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid,3,'activate331-b',pg_temp.lid(902))->>'outcome','activated','Role B activated');
set local role provena_worker;
insert into results select 'admit-'||slot,private.admit_linkedin_candidate(membership_id,pg_temp.lid(901)) from candidates order by slot;
select is((select pg_catalog.count(*)::integer from results where name like 'admit-%' and result->>'outcome'='admitted'),63,'sixty Role A and three Role B candidates admitted');
insert into results values('stage-a',private.request_linkedin_stage_for_enrollment(pg_temp.enrollment(1),'invite',pg_temp.lid(901))),
('stage-b',private.request_linkedin_stage_for_enrollment(pg_temp.enrollment(61),'invite',pg_temp.lid(902)));
set local role provena_migrator;
-- Calendar-verified preparation is out of scope here; the stage is settled prepared by its owner.
update app.linkedin_campaign_stages set provider_list_id=case role_id when pg_temp.lid(31) then '100' else '101' end,provider_campaign_id=case role_id when pg_temp.lid(31) then '200' else '201' end,
  status='prepared',claim_token=null,lease_expires_at=null where company_id=pg_temp.lid(21);
select is((select pg_catalog.count(*)::integer from app.linkedin_stage_participations where company_id=pg_temp.lid(21)),63,'every admitted enrollment is bound to its Role invite stage');
update app.linkedin_delivery_policy set invite_daily_cap=100,invite_weekly_cap=500;
-- Widen the window so the suite does not depend on the hour it runs.
update app.linkedin_delivery_policy set window_start_minute=0,window_end_minute=1440;
reset role;
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'331',repeat('a',64),repeat('f',64),
  array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour'],now()+interval '60 days',pg_temp.lid(11),pg_temp.lid(701),pg_temp.lid(901))$op$)->>'outcome','recorded','evidence recorded');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('331',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import','invite_start','message_import','message_start'],'{}'::uuid[],
  now()-interval '1 minute',now()+interval '30 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(710),pg_temp.lid(901))$op$)->>'outcome','authorized','automated delivery granted');
reset role;

-- The claim checks the worker's HeyReach key against the grant's binding
-- before it writes anything.
set local role provena_worker;
select is(private.claim_linkedin_delivery_slots(5,pg_temp.lid(801),120,repeat('b',64)),'{"outcome":"claimed","claims":[]}'::jsonb,
  'a worker key that does not match the grant''s credential binding claims nothing');
select is(private.claim_linkedin_delivery_slots(5,pg_temp.lid(801),120,'not-a-hash'),'{"outcome":"invalid_request"}'::jsonb,'the claim requires a key hash');
reset role;
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where company_id=pg_temp.lid(21)),0,'a credential mismatch writes no dispatch');
select is((select pg_catalog.count(*)::integer from app.linkedin_sender_action_budgets where physical_sender_id=pg_temp.lid(51)),0,'a credential mismatch reserves no budget');

-- Operator review recorded before the mark returns the reservation.
savepoint operator_refund;
set local role provena_worker;
insert into results values('claim-refund',private.claim_linkedin_delivery_slots(1,pg_temp.lid(802),120,repeat('a',64)));
select is(pg_temp.record(pg_temp.claim_for('claim-refund',1),'{"kind":"operator_required","reason":"spec_unbuildable"}'),'{"outcome":"recorded","state":"operator_required"}'::jsonb,
  'an unbuildable specification is ruled out before the mark');
reset role;
select is((select pg_catalog.jsonb_build_object('consumed',consumed,'refunded',refunded) from app.linkedin_sender_action_budgets where physical_sender_id=pg_temp.lid(51) and action_kind='invite'),
  '{"consumed":1,"refunded":1}'::jsonb,'nothing reached the provider, so the invite is refunded');
select is((select refund.reason from app.linkedin_action_refunds refund join app.linkedin_action_admissions admission on admission.id=refund.admission_id
  where admission.dispatch_id=(pg_temp.claim_for('claim-refund',1)->>'dispatchId')::uuid),'operator_required','the refund names operator review');
rollback to operator_refund;

-- A policy change mid-day never makes the claim disagree with the open day's
-- stored cap, which the reservation itself uses.
savepoint policy_change;
set local role provena_migrator;
update app.linkedin_delivery_policy set invite_daily_cap=1;
reset role;
set local role provena_worker;
insert into results values('claim-cap-1',private.claim_linkedin_delivery_slots(1,pg_temp.lid(814),120,repeat('a',64)));
reset role;
set local role provena_migrator;
update app.linkedin_delivery_policy set invite_daily_cap=100;
reset role;
set local role provena_worker;
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-cap-1')),1,'the day opens with a cap of one and spends it');
select is(private.claim_linkedin_delivery_slots(1,pg_temp.lid(815),120,repeat('a',64)),'{"outcome":"claimed","claims":[]}'::jsonb,
  'a cap raised in policy after the day opened claims nothing instead of failing the reservation');
reset role;
rollback to policy_change;

-- More than twenty-five refused heads at the front of a Role never exhaust
-- its FIFO scan window or cost another Role its turn.
savepoint invite_window;
set local role provena_migrator;
insert into app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,participation_id,kind,cause,source_key,target_key,target_json,correlation_id)
select participant.company_id,participant.role_id,participant.enrollment_id,participant.id,'stop','manual_stop','stop331:'||participant.id::text,participant.id::text,
  '{"type":"participation"}'::jsonb,pg_temp.lid(990)
from pg_catalog.generate_series(1,30) slot join app.linkedin_stage_participations participant on participant.enrollment_id=pg_temp.enrollment(slot);
reset role;
set local role provena_worker;
insert into results values('claim-invite',private.claim_linkedin_delivery_slots(2,pg_temp.lid(803),120,repeat('a',64)));
reset role;
select is((select pg_catalog.array_agg((claim.value->>'enrollmentId')::uuid order by claim.ordinality) from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-invite')) with ordinality as claim(value,ordinality)),
  array[pg_temp.enrollment(31),pg_temp.enrollment(61)],'thirty stopped heads are skipped in the scan: Role A serves its first eligible head and Role B keeps its turn');
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches dispatch join app.linkedin_control_intents intent on intent.participation_id=dispatch.participation_id
  where dispatch.company_id=pg_temp.lid(21)),0,
  'stopped heads get no dispatch');
rollback to invite_window;

-- A head refused by a recipient fence that only the full check can see is
-- passed over for a while instead of being re-evaluated every run, and the
-- fences are evaluated lazily, in FIFO order, never for every queued head.
savepoint lazy_fence;
set local role provena_migrator;
select private.record_outreach_contact(pg_temp.lid(21),pg_temp.lid(1001),pg_temp.lid(32),'linkedin','message',pg_temp.lid(995),now()-interval '1 day');
reset role;
set local role provena_worker;
insert into results values('claim-lazy',private.claim_linkedin_delivery_slots(1,pg_temp.lid(811),120,repeat('a',64)));
reset role;
select is((select (claim->>'enrollmentId')::uuid from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-lazy')) claim),pg_temp.enrollment(2),
  'a head contacted by another Role is refused and the next Role A head is served');
select ok((select delivery_skip_code='contact_policy' and delivery_skipped_until>clock_timestamp() from app.linkedin_enrollment_actions
  where sequence_enrollment_id=pg_temp.enrollment(1) and kind='request'),'the refused head is passed over with its content-free reason');
select is((select pg_catalog.count(*)::integer from app.linkedin_enrollment_actions action join app.sequence_enrollments enrollment on enrollment.id=action.sequence_enrollment_id
  where enrollment.company_id=pg_temp.lid(21) and action.delivery_skipped_until is not null),1,'heads behind the served one are never evaluated, so none is passed over');
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where enrollment_id=pg_temp.enrollment(1)),0,'the refused head gets no dispatch');
rollback to lazy_fence;

-- More than fifty continuations held by a provider campaign left paused by
-- Resume never starve another Role's continuation on the same sender.
savepoint message_window;
set local role provena_worker;
select private.request_linkedin_stage_for_enrollment(pg_temp.enrollment(slot),'message',pg_temp.lid(901)) from pg_catalog.generate_series(1,55) slot;
select private.request_linkedin_stage_for_enrollment(pg_temp.enrollment(61),'message',pg_temp.lid(902));
reset role;
set local role provena_migrator;
update app.linkedin_campaign_stages set provider_list_id=case role_id when pg_temp.lid(31) then '102' else '103' end,provider_campaign_id=case role_id when pg_temp.lid(31) then '202' else '203' end,
  status='prepared',claim_token=null,lease_expires_at=null where company_id=pg_temp.lid(21) and stage='message';
select is((select pg_catalog.count(*)::integer from app.linkedin_stage_participations participant join app.linkedin_campaign_stages stage on stage.id=participant.stage_id
  where stage.stage='message' and participant.enrollment_id in (select pg_temp.enrollment(slot) from pg_catalog.generate_series(1,55) slot union all select pg_temp.enrollment(61))),56,
  'fifty-five Role A and one Role B enrollment are bound to their message stages');
update app.linkedin_enrollment_actions action set state='ready',eligible_at=pg_catalog.clock_timestamp()-interval '2 hours'+slot*interval '1 second'
from pg_catalog.generate_series(1,55) slot where action.sequence_enrollment_id=pg_temp.enrollment(slot) and action.kind='message';
update app.linkedin_enrollment_actions set state='ready',eligible_at=pg_catalog.clock_timestamp()-interval '1 minute' where sequence_enrollment_id=pg_temp.enrollment(61) and kind='message';
insert into app.linkedin_role_resumes(id,company_id,role_id,from_generation,to_generation,actor_member_id,idempotency_key,review_fingerprint,correlation_id)
values(pg_temp.lid(950),pg_temp.lid(21),pg_temp.lid(31),1,2,pg_temp.lid(11),'resume331',repeat('a',64),pg_temp.lid(951));
insert into app.linkedin_control_executions(operation,company_id,role_id,stage_id,provider_campaign_id,state,possible_dispatch_at,observed_at,observed_campaign_status,closed_by_resume_id)
select 'pause_campaign',stage.company_id,stage.role_id,stage.id,stage.provider_campaign_id,'observed_paused',pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp(),'PAUSED',pg_temp.lid(950)
from app.linkedin_campaign_stages stage where stage.role_id=pg_temp.lid(31) and stage.stage='message';
reset role;
set local role provena_worker;
insert into results values('claim-message',private.claim_linkedin_delivery_slots(1,pg_temp.lid(804),120,repeat('a',64)));
reset role;
select is((select pg_catalog.jsonb_build_object('enrollmentId',claim->>'enrollmentId','stage',claim->>'stage') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-message')) claim),
  pg_catalog.jsonb_build_object('enrollmentId',pg_temp.enrollment(61),'stage','message'),
  'fifty-five older Role A continuations refused as provider_campaign_paused never fill the window: Role B''s continuation is served first');
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where role_id=pg_temp.lid(31) and effect_kind='message_import'),0,'held continuations get no dispatch');
select is((select pg_catalog.sum(consumed)::integer from app.linkedin_sender_action_budgets where physical_sender_id=pg_temp.lid(51) and action_kind='message'),1,
  'only the served continuation spent a message');
rollback to message_window;

-- Start liveness. Imports: A1, B61, A2, B62 and A3 in turn, then B63.
create function pg_temp.import_subject(p_slot integer) returns uuid language sql stable as $f$
 select member.subject_id from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id
 where subject.operation='import' and member.participation_id=(select participant.id from app.linkedin_stage_participations participant
   join app.linkedin_campaign_stages stage on stage.id=participant.stage_id where stage.stage='invite'
   and participant.enrollment_id=(select (result->>'enrollmentId')::uuid from results where name='admit-'||p_slot));
$f$;
-- The worker cannot read the ledger, so ids it needs are resolved first.
create function pg_temp.note(p_name text,p_value uuid) returns void language sql as $f$
 insert into results values(p_name,pg_catalog.to_jsonb(p_value)) on conflict(name) do update set result=excluded.result;
$f$;
create function pg_temp.risk(p_name text) returns jsonb language sql as $f$
 select private.record_linkedin_delivery_effect_evidence((select (result#>>'{}')::uuid from results where name=p_name),0,
   pg_catalog.jsonb_build_object('kind','dispatch_risk','observedAt',now()));
$f$;
grant execute on function pg_temp.risk(text) to provena_worker;
create function pg_temp.invites_spent() returns integer language sql stable as $f$
 select coalesce(pg_catalog.sum(consumed-refunded),0)::integer from app.linkedin_sender_action_budgets where physical_sender_id='33100000-0000-4000-8000-000000000051'::uuid and action_kind='invite';
$f$;
set local role provena_worker;
insert into results values('claim-s0',private.claim_linkedin_delivery_slots(5,pg_temp.lid(805),120,repeat('a',64))),
('claim-s0b',private.claim_linkedin_delivery_slots(1,pg_temp.lid(812),120,repeat('a',64)));
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-s0'))+pg_catalog.jsonb_array_length(pg_temp.claims('claim-s0b')),6,'six imports claimed');
select is(pg_temp.admit(pg_temp.claim_for('claim-s0',61))->>'outcome','admitted','B61 admitted');
select is(pg_temp.mark(pg_temp.claim_for('claim-s0',61))->>'outcome','dispatching','B61 marked');
select is(pg_temp.record(pg_temp.claim_for('claim-s0',61),'{"kind":"acknowledged","importCounts":null}')->>'state','acknowledged','B61 acknowledged');
select is(pg_temp.record(pg_temp.claim_for('claim-s0',61),pg_temp.lead('611'))->>'state','observed','B61 membership observed');
select is(pg_temp.admit(pg_temp.claim_for('claim-s0',1))->>'outcome','admitted','A1 admitted');
select is(pg_temp.mark(pg_temp.claim_for('claim-s0',1))->>'outcome','dispatching','A1 marked');
select is(pg_temp.record(pg_temp.claim_for('claim-s0',1),'{"kind":"acknowledged","importCounts":null}')->>'state','acknowledged','A1 acknowledged');
select is(pg_temp.record(pg_temp.claim_for('claim-s0',1),pg_temp.lead('11'))->>'state','observed','A1 membership observed');
select is((select pg_catalog.count(*)::integer from (select pg_temp.record(pending.claim,'{"kind":"not_dispatched","errorCode":"synthetic_hold"}') as outcome
  from (select claim from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-s0')||pg_temp.claims('claim-s0b')) claim
    where (claim->>'enrollmentId')::uuid not in (pg_temp.enrollment(1),pg_temp.enrollment(61)) offset 0) pending) settled
  where settled.outcome->>'state' is distinct from 'queued'),0,'A2, A3, B62 and B63 are returned unsent and wait');
reset role;
select pg_temp.note('subject-a2',pg_temp.import_subject(2)),pg_temp.note('subject-b62',pg_temp.import_subject(62)),pg_temp.note('subject-b63',pg_temp.import_subject(63)),
  pg_temp.note('stage-31',pg_temp.invite_stage(31)),pg_temp.note('stage-32',pg_temp.invite_stage(32)),pg_temp.note('part-61',pg_temp.part(61)),pg_temp.note('part-62',pg_temp.part(62)),pg_temp.note('part-63',pg_temp.part(63));

set local role provena_worker;
insert into results values('claim-s1',private.claim_linkedin_delivery_slots(5,pg_temp.lid(806),120,repeat('a',64)));
reset role;
select is((select pg_catalog.array_agg(claim->>'operation' order by claim->>'stageId') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-s1')) claim),array['start','start'],
  'both stages are started and no import joins a stage in the run that writes its Start');
select is((select claim->'participationIds' from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-s1')) claim where claim->>'stageId'=pg_temp.invite_stage(32)::text),
  pg_catalog.jsonb_build_array(pg_temp.part(61)),'an import returned unsent before its mark is not Start scope');
insert into results select 'start-a',claim from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-s1')) claim where claim->>'stageId'=pg_temp.invite_stage(31)::text;
insert into results select 'start-b',claim from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-s1')) claim where claim->>'stageId'=pg_temp.invite_stage(32)::text;

-- A same-stage import reaches HeyReach after the Start was written and its
-- lead is then stopped: the Start no longer covers every lead in the
-- campaign, so its mark refuses and nothing is possibly dispatched.
set local role provena_worker;
select is(pg_temp.risk('subject-a2')->>'outcome','recorded','A2''s import may now be in the provider campaign');
reset role;
set local role provena_migrator;
insert into app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,participation_id,kind,cause,source_key,target_key,target_json,correlation_id)
values(pg_temp.lid(21),pg_temp.lid(31),pg_temp.enrollment(2),pg_temp.part(2),'stop','manual_stop','stop331:a2',pg_temp.part(2)::text,'{"type":"participation"}'::jsonb,pg_temp.lid(991));
reset role;
set local role provena_worker;
select is(pg_temp.admit(pg_temp.r('start-a'))->>'outcome','admitted','Role A Start admitted');
select is(pg_temp.mark(pg_temp.r('start-a')),'{"outcome":"refused","code":"subject_unresolved"}'::jsonb,
  'a Start whose scope misses a lead now possibly in the campaign is refused at the mark');
reset role;
select ok((select possible_dispatch_at is null from app.linkedin_delivery_effect_subjects where id=(pg_temp.r('start-a')->>'subjectId')::uuid),'the refused Start carries no possible dispatch');

-- Role B: B62's import reaches HeyReach after the Start and B62 is held, so
-- the Start is refused; it is re-scoped and started once B62 clears.
set local role provena_worker;
select is(pg_temp.risk('subject-b62')->>'outcome','recorded','B62''s import may now be in the provider campaign');
reset role;
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='held' where sequence_enrollment_id=pg_temp.enrollment(62) and kind='request';
reset role;
set local role provena_worker;
select is(pg_temp.admit(pg_temp.r('start-b'))->>'outcome','admitted','Role B Start admitted');
select is(pg_temp.mark(pg_temp.r('start-b'))->>'code','subject_unresolved','Role B''s Start is refused for its stale scope');
reset role;
insert into results values('spent-before-held',pg_catalog.to_jsonb(pg_temp.invites_spent()));
set local role provena_worker;
insert into results values('claim-s2',private.claim_linkedin_delivery_slots(5,pg_temp.lid(807),120,repeat('a',64))),
('claim-s3',private.claim_linkedin_delivery_slots(5,pg_temp.lid(808),120,repeat('a',64))),
('claim-s4',private.claim_linkedin_delivery_slots(5,pg_temp.lid(809),120,repeat('a',64)));
reset role;
select is((select pg_catalog.array_agg(pg_catalog.jsonb_array_length(result->'claims') order by name) from results where name in ('claim-s2','claim-s3','claim-s4')),array[0,0,0],
  'held Starts claim nothing across repeated runs');
select is(pg_temp.invites_spent(),(pg_temp.r('spent-before-held')#>>'{}')::integer,'a stage whose Start is held takes no further imports, so no invite is spent');
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where stage_id=pg_temp.invite_stage(31) and enrollment_id in (pg_temp.enrollment(4),pg_temp.enrollment(5))),0,
  'eligible heads of a held stage are not imported');
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where stage_id in (pg_temp.invite_stage(31),pg_temp.invite_stage(32)) and operation='start'),2,
  'repeated runs write no Start beyond the two refused ones');
select is((select pg_catalog.jsonb_build_object('a',(select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),
  'b',(select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(32)))),'{"a":"recipient_held","b":"recipient_held"}'::jsonb,
  'both stages show the content-free held reason');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.delivery_start_blocked' and resource_id=pg_temp.invite_stage(31) and after_json->>'reasonCode'='recipient_held'),1,
  'Role A''s held Start is audited once, not once per run');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.delivery_start_blocked' and resource_id=pg_temp.invite_stage(32) and after_json->>'reasonCode'='recipient_held'),1,
  'Role B''s held Start is audited once');
select ok(not exists(select 1 from app.audit_events where action='linkedin.delivery_start_blocked' and resource_id in (pg_temp.invite_stage(31),pg_temp.invite_stage(32))
  and (after_json-'companyId'-'reasonCode')<>'{}'::jsonb),'the Start-blocked audit carries only the Company and a reason code');
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='ready' where sequence_enrollment_id=pg_temp.enrollment(62) and kind='request';
reset role;
set local role provena_worker;
insert into results values('claim-s5',private.claim_linkedin_delivery_slots(5,pg_temp.lid(810),120,repeat('a',64)));
reset role;
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-s5')),1,'once B62 clears, Role B''s Start is the only claim; the stopped lead keeps Role A held');
select is((select pg_catalog.array_agg(value::uuid order by value::uuid) from pg_catalog.jsonb_array_elements_text(pg_temp.start_of('claim-s5')->'participationIds') value),
  (select pg_catalog.array_agg(id order by id) from pg_catalog.unnest(array[pg_temp.part(61),pg_temp.part(62)]) id),
  'the refused Start is re-scoped over every lead now possibly in the campaign');
select isnt(pg_temp.start_of('claim-s5')->>'subjectId',pg_temp.r('start-b')->>'subjectId','the superseded Start subject is retained and a new one carries the current scope');
select ok((select delivery_start_blocked_reason is null and delivery_start_blocked_at is null from app.linkedin_campaign_stages where id=pg_temp.invite_stage(32)),'writing the Start clears the held reason');
set local role provena_worker;
select is(pg_temp.admit(pg_temp.start_of('claim-s5'))->>'outcome','admitted','re-scoped Start admitted');
select is(pg_temp.mark(pg_temp.start_of('claim-s5'))->>'outcome','dispatching','the re-scoped Start is marked');
select is(pg_temp.record(pg_temp.start_of('claim-s5'),'{"kind":"rate_limited"}')->>'state','queued','a 429 requeues the Start');
select is(pg_temp.risk('subject-b63')->>'outcome','recorded','B63''s import may now be in the provider campaign');
reset role;
set local role provena_migrator;
update app.linkedin_provider_gates set cooldown_until=null where provider_workspace_id='331';
update app.linkedin_delivery_dispatches set next_attempt_at=clock_timestamp()-interval '1 second' where id=(pg_temp.start_of('claim-s5')->>'dispatchId')::uuid;
reset role;
set local role provena_worker;
insert into results values('claim-s6',private.claim_linkedin_delivery_slots(5,pg_temp.lid(813),120,repeat('a',64)));
reset role;
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-s6')),0,'the requeued Start is not reclaimed once its scope is stale');
select is((select state||':'||refusal_code||':'||attempts from app.linkedin_delivery_dispatches where id=(pg_temp.start_of('claim-s5')->>'dispatchId')::uuid),'refused:subject_unresolved:1',
  'a frozen scope that no longer covers every possibly imported lead can never match again, so the requeued Start ends before a second attempt');
select is((select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(32)),'subject_unresolved','the stage records why the Start is held');
select is((select pg_catalog.jsonb_build_object('subjects',pg_catalog.count(*),'dispatched',pg_catalog.count(*) filter (where possible_dispatch_at is not null))
  from app.linkedin_delivery_effect_subjects where stage_id=pg_temp.invite_stage(32) and operation='start'),'{"subjects":2,"dispatched":1}'::jsonb,
  'one Start subject per stage carries possible dispatch');
set local role provena_worker;
select is(private.ensure_linkedin_delivery_effect_subject('start',(pg_temp.r('stage-32')#>>'{}')::uuid,
  (select pg_catalog.array_agg(id order by id) from pg_catalog.unnest(array[(pg_temp.r('part-61')#>>'{}')::uuid,(pg_temp.r('part-62')#>>'{}')::uuid,(pg_temp.r('part-63')#>>'{}')::uuid]) id),
  pg_temp.lid(901))->>'outcome','conflict',
  'a possibly dispatched Start scope is frozen even when the current scope grows');
reset role;
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where stage_id=pg_temp.invite_stage(31) and possible_dispatch_at is not null and operation='start'),0,
  'Role A never started while its stopped lead may be in the provider campaign');

select ok((select bool_and(not pg_catalog.has_function_privilege(role_name,signature,'EXECUTE'))
  from pg_catalog.unnest(array['private.linkedin_start_scope(uuid)','private.linkedin_delivery_recipients_held(uuid[])','private.linkedin_import_is_reofferable(uuid)',
    'private.note_linkedin_start_blocked(uuid,text)','private.release_lapsed_linkedin_delivery_dispatches(uuid[])','private.skip_linkedin_delivery_head(uuid,text)',
    'private.linkedin_delivery_head_stopped(uuid,uuid)','private.create_linkedin_import_dispatch(uuid,uuid,text,uuid,integer,uuid)',
    'private.linkedin_delivery_dispatch_refusal(app.linkedin_delivery_dispatches)','private.linkedin_delivery_scope_refusal(uuid,uuid,text)',
    'private.linkedin_stage_start_in_flight(uuid)','private.linkedin_stage_takes_imports(uuid)','private.linkedin_action_budget_available(uuid,text)',
    'private.ensure_linkedin_dispatch_reservation(app.linkedin_delivery_dispatches)','private.refuse_linkedin_delivery_dispatch(uuid,text)',
    'private.defer_linkedin_delivery_dispatch(uuid,text,timestamptz)','private.linkedin_delivery_claim_json(uuid)']) signature
  cross join pg_catalog.unnest(array['provena_worker','provena_web','provena_release_operator']) role_name),'delivery helpers have no runtime grant');
select ok(pg_catalog.to_regprocedure('private.claim_linkedin_delivery_slots(integer,uuid,integer)') is null,'only the credential-bound claim exists');

select * from finish();
rollback;
