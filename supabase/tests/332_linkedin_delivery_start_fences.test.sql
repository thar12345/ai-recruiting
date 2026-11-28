begin;
select no_plan();
grant provena_web,provena_worker,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('33200000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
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
 and stage.role_id=('33200000-0000-4000-8000-'||pg_catalog.lpad(p_role::text,12,'0'))::uuid;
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
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin332@example.test','Delivery CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(21),'Company A','linkedin332-a','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.lid(21),pg_temp.lid(41),'332','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-332/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'3321','Taylor Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11)),(pg_temp.lid(72),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('1',64)),(pg_temp.lid(82),pg_temp.lid(72),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('2',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,1,0,'Hello','<p>Plain email copy</p>','[]'::jsonb from app.campaign_versions version where version.id in (pg_temp.lid(81),pg_temp.lid(82));
update app.campaigns set current_version_id=case id when pg_temp.lid(71) then pg_temp.lid(81) else pg_temp.lid(82) end where id in (pg_temp.lid(71),pg_temp.lid(72));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub332-a',now(),repeat('1',64)),(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub332-b',now(),repeat('2',64));
create temporary table candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on candidates to provena_web,provena_worker,provena_migrator;
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id)
select slot,case when slot<=6 then pg_temp.lid(31) else pg_temp.lid(32) end,case when slot<=6 then pg_temp.lid(71) else pg_temp.lid(72) end,
  case when slot<=6 then pg_temp.lid(81) else pg_temp.lid(82) end,case when slot<=6 then pg_temp.lid(91) else pg_temp.lid(92) end,pg_temp.lid(1000+slot),pg_temp.lid(2000+slot)
from pg_catalog.generate_series(1,12) slot;
insert into app.people(id,full_name) select person_id,'Ada Example'||slot from candidates;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
select person_id,'linkedin_url','https://www.linkedin.com/in/ada-332-'||slot||'/','linkedin.com/in/ada-332-'||slot,true,now(),now() from candidates;
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'delivery332',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
-- Distinct enrichment times make the FIFO order within each Role the slot order.
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now()-interval '1 day'+slot*interval '1 minute',now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach332-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach332-b',pg_temp.lid(902)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy332-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy332-b',pg_temp.lid(902)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32)));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,2,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid);
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,2,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid);
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid,3,'activate332-a',pg_temp.lid(901))->>'outcome','activated','Role A activated');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid,3,'activate332-b',pg_temp.lid(902))->>'outcome','activated','Role B activated');
set local role provena_worker;
insert into results select 'admit-'||slot,private.admit_linkedin_candidate(membership_id,pg_temp.lid(901)) from candidates order by slot;
select is((select pg_catalog.count(*)::integer from results where name like 'admit-%' and result->>'outcome'='admitted'),12,'six candidates per Role admitted');
insert into results values('stage-a',private.request_linkedin_stage_for_enrollment(pg_temp.enrollment(1),'invite',pg_temp.lid(901))),
('stage-b',private.request_linkedin_stage_for_enrollment(pg_temp.enrollment(7),'invite',pg_temp.lid(902)));
set local role provena_migrator;
-- Calendar-verified preparation is out of scope here; the stage is settled prepared by its owner.
update app.linkedin_campaign_stages set provider_list_id=case role_id when pg_temp.lid(31) then '100' else '101' end,provider_campaign_id=case role_id when pg_temp.lid(31) then '200' else '201' end,
  status='prepared',claim_token=null,lease_expires_at=null where company_id=pg_temp.lid(21);
select is((select pg_catalog.count(*)::integer from app.linkedin_stage_participations where company_id=pg_temp.lid(21)),12,'every admitted enrollment is bound to its Role invite stage');
update app.linkedin_delivery_policy set invite_daily_cap=100,invite_weekly_cap=500;
-- Widen the window so the suite does not depend on the hour it runs.
update app.linkedin_delivery_policy set window_start_minute=0,window_end_minute=1440;
reset role;
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'332',repeat('a',64),repeat('f',64),
  array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour'],now()+interval '60 days',pg_temp.lid(11),pg_temp.lid(701),pg_temp.lid(901))$op$)->>'outcome','recorded','evidence recorded');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('332',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import','invite_start','message_import','message_start'],'{}'::uuid[],
  now()-interval '1 minute',now()+interval '30 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(710),pg_temp.lid(901))$op$)->>'outcome','authorized','automated delivery granted');
reset role;


create function pg_temp.import_subject(p_slot integer) returns uuid language sql stable as $f$
 select member.subject_id from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id
 where subject.operation='import' and member.participation_id=(select participant.id from app.linkedin_stage_participations participant
   join app.linkedin_campaign_stages stage on stage.id=participant.stage_id where stage.stage='invite'
   and participant.enrollment_id=(select (result->>'enrollmentId')::uuid from results where name='admit-'||p_slot));
$f$;
create function pg_temp.note(p_name text,p_value uuid) returns void language sql as $f$
 insert into results values(p_name,pg_catalog.to_jsonb(p_value)) on conflict(name) do update set result=excluded.result;
$f$;
create function pg_temp.risk(p_name text) returns jsonb language sql as $f$
 select private.record_linkedin_delivery_effect_evidence((select (result#>>'{}')::uuid from results where name=p_name),0,
   pg_catalog.jsonb_build_object('kind','dispatch_risk','observedAt',now()));
$f$;
create function pg_temp.full_import(p_claim jsonb,p_lead text) returns text language sql as $f$
 select pg_temp.admit(p_claim)->>'outcome'||':'||(pg_temp.mark(p_claim)->>'outcome')||':'
   ||(pg_temp.record(p_claim,'{"kind":"acknowledged","importCounts":null}')->>'state')||':'||(pg_temp.record(p_claim,pg_temp.lead(p_lead))->>'state');
$f$;
-- HeyReach enrolls list leads only at Start, so a list readback is all an
-- import can show before it.
create function pg_temp.list_import(p_claim jsonb) returns text language sql as $f$
 select pg_temp.admit(p_claim)->>'outcome'||':'||(pg_temp.mark(p_claim)->>'outcome')||':'
   ||(pg_temp.record(p_claim,'{"kind":"acknowledged","importCounts":null}')->>'state')||':'||(pg_temp.record(p_claim,'{"kind":"list_membership"}')->>'state');
$f$;
create function pg_temp.started(p_claim jsonb) returns text language sql as $f$
 select pg_temp.admit(p_claim)->>'outcome'||':'||(pg_temp.mark(p_claim)->>'outcome')||':'
   ||(pg_temp.record(p_claim,'{"kind":"acknowledged","importCounts":null}')->>'state')||':'||(pg_temp.record(p_claim,'{"kind":"campaign_readback","status":"IN_PROGRESS"}')->>'state');
$f$;
create function pg_temp.start_for(p_name text,p_role integer) returns jsonb language sql stable as $f$
 select claim from pg_catalog.jsonb_array_elements((select result->'claims' from results where name=p_name)) claim
 where claim->>'operation'='start' and claim->>'roleId'=('33200000-0000-4000-8000-'||pg_catalog.lpad(p_role::text,12,'0'));
$f$;
create function pg_temp.suppress_url(p_slot integer,p_id integer) returns void language sql as $f$
 insert into app.company_suppressions(id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id)
 values(pg_temp.lid(p_id),pg_temp.lid(21),null,'client_dnc','cpl_manual',true,'member',pg_temp.lid(11));
 insert into app.company_suppression_identifiers(suppression_id,company_id,kind,raw_value,normalized_value)
 select pg_temp.lid(p_id),pg_temp.lid(21),'linkedin_url',participant.profile_url,private.normalize_linkedin_url(participant.profile_url)
 from app.linkedin_stage_participations participant where participant.id=pg_temp.part(p_slot);
$f$;
create function pg_temp.reply(p_slot integer) returns void language sql as $f$
 update app.candidacies set current_pipeline_state='replied',lock_version=lock_version+1
 where id=(select enrollment.candidacy_id from app.sequence_enrollments enrollment where enrollment.id=pg_temp.enrollment(p_slot));
$f$;
grant execute on function pg_temp.risk(text),pg_temp.full_import(jsonb,text),pg_temp.list_import(jsonb),pg_temp.started(jsonb),pg_temp.start_for(text,integer) to provena_worker;
grant execute on function pg_temp.suppress_url(integer,integer),pg_temp.reply(integer),pg_temp.import_subject(integer),pg_temp.note(text,uuid) to provena_migrator;

-- Base: A1 and A2 are imported and observed in the campaign; B7 and B8 are
-- imported and seen only on the stage's list; A3 and B9 stay claimed.
set local role provena_worker;
insert into results values('claim-base',private.claim_linkedin_delivery_slots(5,pg_temp.lid(801),120,repeat('a',64))),
('claim-base-2',private.claim_linkedin_delivery_slots(1,pg_temp.lid(802),120,repeat('a',64)));
select is((select pg_catalog.array_agg(full_import order by slot) from (select slot,pg_temp.full_import(pg_temp.claim_for('claim-base',slot),'7'||slot) as full_import
  from pg_catalog.unnest(array[1,2]) slot) imported),array['admitted:dispatching:acknowledged:observed','admitted:dispatching:acknowledged:observed'],
  'two Role A imports are in their provider campaign');
select is((select pg_catalog.array_agg(list_import order by slot) from (select slot,pg_temp.list_import(pg_temp.claim_for('claim-base',slot)) as list_import
  from pg_catalog.unnest(array[7,8]) slot) imported),array['admitted:dispatching:acknowledged:acknowledged','admitted:dispatching:acknowledged:acknowledged'],
  'two Role B imports are seen on the list and stay acknowledged');
select is(pg_temp.record(pg_temp.claim_for('claim-base',7),'{"kind":"list_membership"}')->>'outcome','stale','a list readback releases the claim, so it is recorded once');
reset role;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id
  where subject.operation='import' and subject.stage_id=pg_temp.invite_stage(32) and member.list_observed_at is not null and member.membership_observed_at is null),2,
  'Role B imports carry list evidence and no campaign membership');
select throws_ok($t$update app.linkedin_delivery_effect_members set list_observed_at=list_observed_at+interval '1 second' where list_observed_at is not null$t$,
  '55000','LinkedIn effect membership is immutable','list evidence is set once');
select ok(pg_catalog.jsonb_typeof(pg_temp.claim_for('claim-base',3))='object' and pg_catalog.jsonb_typeof(pg_temp.claim_for('claim-base-2',9))='object','A3 and B9 are claimed');
reset role;
select pg_temp.note('subject-a3',pg_temp.import_subject(3));
insert into results values('a3',pg_temp.claim_for('claim-base',3)),('b9',pg_temp.claim_for('claim-base-2',9));

-- Every Start-scope lead passes the full per-recipient fence, at the mark and
-- at the claim: a suppression on the LinkedIn URL alone holds the Start.
savepoint url_suppression;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts',private.claim_linkedin_delivery_slots(5,pg_temp.lid(803),120,repeat('a',64)));
reset role;
select ok(pg_temp.start_for('claim-starts',31) is not null and pg_temp.start_for('claim-starts',32) is not null,'both stages are started');
set local role provena_migrator;
select pg_temp.suppress_url(2,701);
reset role;
set local role provena_worker;
select is(pg_temp.admit(pg_temp.start_for('claim-starts',31))->>'outcome','admitted','Role A Start admitted');
select is(pg_temp.mark(pg_temp.start_for('claim-starts',31)),'{"outcome":"refused","code":"recipient_held"}'::jsonb,'a lead suppressed by LinkedIn URL only holds the Start at its mark');
insert into results values('claim-after-url',private.claim_linkedin_delivery_slots(5,pg_temp.lid(804),120,repeat('a',64)));
reset role;
select ok((select possible_dispatch_at is null from app.linkedin_delivery_effect_subjects where id=(pg_temp.start_for('claim-starts',31)->>'subjectId')::uuid),'nothing is possibly dispatched');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-after-url')) claim where claim->>'roleId'=pg_temp.lid(31)::text),0,
  'the claim holds the Start and imports nothing for the stage');
select is((select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'recipient_held','the stage shows the held reason');
rollback to url_suppression;

-- A candidacy that became replied without the reply cascade holds the Start.
savepoint replied;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-2',private.claim_linkedin_delivery_slots(5,pg_temp.lid(805),120,repeat('a',64)));
reset role;
set local role provena_migrator;
select pg_temp.reply(8);
reset role;
set local role provena_worker;
select is(pg_temp.admit(pg_temp.start_for('claim-starts-2',32))->>'outcome','admitted','Role B Start admitted');
select is(pg_temp.mark(pg_temp.start_for('claim-starts-2',32)),'{"outcome":"refused","code":"recipient_held"}'::jsonb,'a replied lead holds the Start at its mark');
reset role;
select ok((select possible_dispatch_at is null from app.linkedin_delivery_effect_subjects where id=(pg_temp.start_for('claim-starts-2',32)->>'subjectId')::uuid),'nothing is possibly dispatched');
rollback to replied;

-- A contact-policy conflict that arose after the import holds the Start.
savepoint contact_policy;
set local role provena_migrator;
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.lid(33),pg_temp.lid(21),'Role C','active','UTC',pg_temp.lid(11));
reset role;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-3',private.claim_linkedin_delivery_slots(5,pg_temp.lid(806),120,repeat('a',64)));
reset role;
set local role provena_migrator;
select private.record_outreach_contact(pg_temp.lid(21),pg_temp.lid(1002),pg_temp.lid(33),'linkedin','message',pg_temp.lid(995),now()-interval '1 day');
reset role;
set local role provena_worker;
select is(pg_temp.admit(pg_temp.start_for('claim-starts-3',31))->>'outcome','admitted','Role A Start admitted');
select is(pg_temp.mark(pg_temp.start_for('claim-starts-3',31)),'{"outcome":"refused","code":"recipient_held"}'::jsonb,'a lead contacted for another Role holds the Start at its mark');
reset role;
rollback to contact_policy;

-- Once the Start is acknowledged, each new import is fenced at its own mark.
savepoint running;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-4',private.claim_linkedin_delivery_slots(5,pg_temp.lid(807),120,repeat('a',64)));
select is(pg_temp.started(pg_temp.start_for('claim-starts-4',31)),'admitted:dispatching:acknowledged:observed','Role A is started');
select is(pg_temp.started(pg_temp.start_for('claim-starts-4',32)),'admitted:dispatching:acknowledged:observed','Role B is started');
insert into results values('claim-running',private.claim_linkedin_delivery_slots(5,pg_temp.lid(808),120,repeat('a',64)));
reset role;
select ok(pg_temp.claim_for('claim-running',4) is not null and pg_temp.claim_for('claim-running',10) is not null and pg_temp.claim_for('claim-running',5) is not null,
  'started stages take imports again');
set local role provena_migrator;
insert into app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,participation_id,kind,cause,source_key,target_key,target_json,correlation_id)
values(pg_temp.lid(21),pg_temp.lid(31),pg_temp.enrollment(4),pg_temp.part(4),'stop','manual_stop','stop332:a4',pg_temp.part(4)::text,'{"type":"participation"}'::jsonb,pg_temp.lid(991));
select pg_temp.suppress_url(10,702);
select pg_temp.reply(5);
reset role;
set local role provena_worker;
select is((select pg_catalog.array_agg(pg_temp.admit(pg_temp.claim_for('claim-running',slot))->>'outcome' order by slot) from pg_catalog.unnest(array[4,5,10]) slot),
  array['admitted','admitted','admitted'],'imports admitted');
select is(pg_temp.mark(pg_temp.claim_for('claim-running',4))->>'code','enrollment_stopped','a stopped lead''s import into a running campaign is refused at its mark');
select is(pg_temp.mark(pg_temp.claim_for('claim-running',10))->>'code','person_suppressed','a URL-suppressed lead''s import is refused at its mark');
select is(pg_temp.mark(pg_temp.claim_for('claim-running',5))->>'code','inbound_received','a replied lead''s import is refused at its mark');
reset role;
rollback to running;

-- A queued import never enters a stage whose Start is in flight, and a lapsed
-- one returns its reservation while it waits.
savepoint in_flight;
set local role provena_worker;
select is(pg_temp.admit(pg_temp.r('b9'))->>'outcome','admitted','B9 admitted');
select is(pg_temp.mark(pg_temp.r('b9'))->>'outcome','dispatching','B9 marked');
select is(pg_temp.record(pg_temp.r('b9'),'{"kind":"rate_limited"}')->>'state','queued','a 429 requeues B9, possibly in the campaign');
reset role;
set local role provena_migrator;
update app.linkedin_provider_gates set cooldown_until=null where provider_workspace_id='332';
update app.linkedin_delivery_dispatches set lease_expires_at=clock_timestamp()-interval '1 second',next_attempt_at=clock_timestamp()+interval '1 hour' where id=(pg_temp.r('a3')->>'dispatchId')::uuid;
reset role;
set local role provena_worker;
insert into results values('claim-in-flight',private.claim_linkedin_delivery_slots(5,pg_temp.lid(809),120,repeat('a',64)));
reset role;
select is((select pg_catalog.array_agg(claim->>'operation' order by claim->>'roleId') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-in-flight')) claim),array['start','start'],
  'both Starts are written and nothing is imported');
select is((select pg_catalog.jsonb_array_length(claim->'participationIds') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-in-flight')) claim where claim->>'roleId'=pg_temp.lid(32)::text),3,
  'the rate-limited B9 is Start scope');
set local role provena_migrator;
update app.linkedin_delivery_dispatches set next_attempt_at=clock_timestamp()-interval '1 second' where id in ((pg_temp.r('b9')->>'dispatchId')::uuid,(pg_temp.r('a3')->>'dispatchId')::uuid);
reset role;
set local role provena_worker;
insert into results values('claim-in-flight-2',private.claim_linkedin_delivery_slots(5,pg_temp.lid(810),120,repeat('a',64)));
reset role;
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-in-flight-2')),0,'due requeued imports are not reclaimed while their stage''s Start is in flight');
select is((select pg_catalog.array_agg(state order by id) from app.linkedin_delivery_dispatches where id in ((pg_temp.r('b9')->>'dispatchId')::uuid,(pg_temp.r('a3')->>'dispatchId')::uuid)),
  array['queued','queued'],'they stay queued');
set local role provena_migrator;
select is(private.linkedin_delivery_dispatch_refusal(dispatch),'subject_unresolved','the fence refuses an import into a stage whose Start is in flight')
from app.linkedin_delivery_dispatches dispatch where dispatch.id=(pg_temp.r('b9')->>'dispatchId')::uuid;
reset role;
select is((select refund.reason from app.linkedin_action_refunds refund join app.linkedin_action_admissions admission on admission.id=refund.admission_id
  where admission.dispatch_id=(pg_temp.r('a3')->>'dispatchId')::uuid),'deferred','the lapsed import held back by the Start returns its invite');
rollback to in_flight;

-- A Start settled operator_required before its mark sent nothing: it is not
-- in flight, its stage records why, the same scope is not offered again and a
-- changed scope is.
savepoint operator_before_mark;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-5',private.claim_linkedin_delivery_slots(5,pg_temp.lid(811),120,repeat('a',64)));
select is(pg_temp.record(pg_temp.start_for('claim-starts-5',31),'{"kind":"operator_required","reason":"campaign_not_draft"}')->>'state','operator_required','the campaign is not DRAFT before the mark');
insert into results values('claim-op-1',private.claim_linkedin_delivery_slots(5,pg_temp.lid(812),120,repeat('a',64)));
reset role;
select is((select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'start_operator_required','the stage records the operator reason');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.delivery_start_blocked' and resource_id=pg_temp.invite_stage(31) and after_json->>'reasonCode'='start_operator_required'),1,
  'one audit event for the reason');
select ok((select active_subject_id is null from app.linkedin_delivery_dispatches where id=(pg_temp.start_for('claim-starts-5',31)->>'dispatchId')::uuid)
  and not exists(select 1 from app.linkedin_delivery_dispatches where stage_id=pg_temp.invite_stage(31) and operation='start' and state<>'refused'
    and not (state='operator_required' and possible_dispatch_at is null)),'the Start is settled and not in flight');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-op-1')) claim where claim->>'roleId'=pg_temp.lid(31)::text),0,
  'the same scope is not offered again');
set local role provena_worker;
select is(pg_temp.risk('subject-a3')->>'outcome','recorded','A3 may now be in the campaign');
insert into results values('claim-op-2',private.claim_linkedin_delivery_slots(5,pg_temp.lid(813),120,repeat('a',64)));
reset role;
select is((select pg_catalog.jsonb_array_length(claim->'participationIds') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-op-2')) claim where claim->>'roleId'=pg_temp.lid(31)::text and claim->>'operation'='start'),3,
  'a changed scope supersedes the settled Start');
rollback to operator_before_mark;

-- A Start that may have been sent and is then unknown stays frozen, with a
-- recorded reason; so does one whose lease lapsed after its mark.
savepoint unknown_start;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-6',private.claim_linkedin_delivery_slots(5,pg_temp.lid(814),120,repeat('a',64)));
select is(pg_temp.admit(pg_temp.start_for('claim-starts-6',31))->>'outcome'||':'||(pg_temp.mark(pg_temp.start_for('claim-starts-6',31))->>'outcome'),'admitted:dispatching','Role A Start marked');
select is(pg_temp.record(pg_temp.start_for('claim-starts-6',31),'{"kind":"unknown","reason":"mutation_unresolved"}')->>'state','unknown','its result is unknown');
select is(pg_temp.admit(pg_temp.start_for('claim-starts-6',32))->>'outcome'||':'||(pg_temp.mark(pg_temp.start_for('claim-starts-6',32))->>'outcome'),'admitted:dispatching','Role B Start marked');
reset role;
set local role provena_migrator;
update app.linkedin_delivery_dispatches set lease_expires_at=clock_timestamp()-interval '1 second' where id=(pg_temp.start_for('claim-starts-6',32)->>'dispatchId')::uuid;
reset role;
set local role provena_worker;
insert into results values('claim-unknown',private.claim_linkedin_delivery_slots(5,pg_temp.lid(815),120,repeat('a',64)));
reset role;
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-unknown')),0,'unknown Starts freeze their stages: no Start and no import');
select is((select pg_catalog.array_agg(delivery_start_blocked_reason order by role_id) from app.linkedin_campaign_stages where id in (pg_temp.invite_stage(31),pg_temp.invite_stage(32))),
  array['start_unknown','start_unknown'],'an unknown result and a lapsed mark both record start_unknown');
select is((select state from app.linkedin_delivery_dispatches where id=(pg_temp.start_for('claim-starts-6',32)->>'dispatchId')::uuid),'unknown','the lapsed Start is unknown');
rollback to unknown_start;

-- A 429 and then a transient sender incident hold a Start queued, never
-- refused; once the incident clears the Start proceeds exactly once.
savepoint transient;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-7',private.claim_linkedin_delivery_slots(5,pg_temp.lid(816),120,repeat('a',64)));
select is(pg_temp.admit(pg_temp.start_for('claim-starts-7',31))->>'outcome'||':'||(pg_temp.mark(pg_temp.start_for('claim-starts-7',31))->>'outcome'),'admitted:dispatching','Role A Start marked');
select is(pg_temp.record(pg_temp.start_for('claim-starts-7',31),'{"kind":"rate_limited"}')->>'state','queued','a 429 requeues the Start');
reset role;
set local role provena_migrator;
insert into app.linkedin_sender_incidents(id,company_id,sender_account_id,episode,opened_by,owner_member_id) values(pg_temp.lid(960),pg_temp.lid(21),pg_temp.lid(61),99,'health',pg_temp.lid(11));
update app.linkedin_provider_gates set cooldown_until=null where provider_workspace_id='332';
update app.linkedin_delivery_dispatches set next_attempt_at=clock_timestamp()-interval '1 second' where id=(pg_temp.start_for('claim-starts-7',31)->>'dispatchId')::uuid;
reset role;
set local role provena_worker;
insert into results values('claim-incident',private.claim_linkedin_delivery_slots(5,pg_temp.lid(817),120,repeat('a',64)));
reset role;
select is((select state||':'||(next_attempt_at>clock_timestamp())::text from app.linkedin_delivery_dispatches where id=(pg_temp.start_for('claim-starts-7',31)->>'dispatchId')::uuid),'queued:true',
  'the open incident holds the Start queued instead of refusing it');
select is((select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'sender_incident_open','the stage records the incident');
set local role provena_migrator;
update app.linkedin_sender_incidents set resolved_at=clock_timestamp(),resolution_code='verified_reconnected' where id=pg_temp.lid(960);
update app.linkedin_sender_accounts set health_checked_at=clock_timestamp() where id=pg_temp.lid(61);
update app.linkedin_delivery_dispatches set next_attempt_at=clock_timestamp()-interval '1 second' where id=(pg_temp.start_for('claim-starts-7',31)->>'dispatchId')::uuid;
reset role;
set local role provena_worker;
insert into results values('claim-cleared',private.claim_linkedin_delivery_slots(5,pg_temp.lid(818),120,repeat('a',64)));
reset role;
select ok((select delivery_start_blocked_reason is null from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'reclaiming the held Start clears the stage reason');
set local role provena_worker;
select is((select pg_temp.admit(claim)->>'outcome'||':'||(pg_temp.mark(claim)->>'outcome') from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-cleared')) claim
  where claim->>'dispatchId'=pg_temp.start_for('claim-starts-7',31)->>'dispatchId'),'admitted:dispatching','the cleared Start is reclaimed and marked again');
reset role;
select is((select pg_catalog.count(*)::integer||':'||pg_catalog.max(attempts) from app.linkedin_delivery_dispatches where stage_id=pg_temp.invite_stage(31) and operation='start'),'1:2',
  'one Start dispatch, attempted twice after a definite non-application');

-- Once a Start may have been sent, a draft read is not trusted: the worker pauses at HeyReach.
savepoint draft_pause_started;
set local role provena_migrator;
insert into app.linkedin_control_executions(id,operation,company_id,role_id,stage_id,provider_campaign_id,state,claim_token,claim_generation,lease_expires_at)
select pg_temp.lid(970),'pause_campaign',stage.company_id,stage.role_id,stage.id,stage.provider_campaign_id,'claimed',pg_temp.lid(971),1,clock_timestamp()+interval '5 minutes'
from app.linkedin_campaign_stages stage where stage.id=pg_temp.invite_stage(31);
set local role provena_worker;
select is(private.record_linkedin_control_draft_inactive(pg_temp.lid(970),pg_temp.lid(971),1),'{"outcome":"start_possible"}'::jsonb,
  'a pause after a possibly sent Start is not recorded inactive from a draft read');
set local role provena_migrator;
select ok((select state='claimed' and claim_token=pg_temp.lid(971) from app.linkedin_control_executions where id=pg_temp.lid(970)),'the claim stays held for the Pause request');
rollback to draft_pause_started;
rollback to transient;

create function pg_temp.fake_imports(p_role integer,p_count integer) returns void language sql as $f$
 insert into app.linkedin_delivery_effect_subjects(stage_id,operation,scope_fingerprint,request_fingerprint,provider_list_id,provider_campaign_id,possible_dispatch_at,activation_generation)
 select stage.id,'import',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('fake-scope-'||n,'UTF8')),'hex'),pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('fake-request-'||n,'UTF8')),'hex'),
   stage.provider_list_id,stage.provider_campaign_id,now(),1
 from app.linkedin_campaign_stages stage cross join pg_catalog.generate_series(1,p_count) n
 where stage.stage='invite' and stage.role_id=('33200000-0000-4000-8000-'||pg_catalog.lpad(p_role::text,12,'0'))::uuid;
$f$;
grant execute on function pg_temp.fake_imports(integer,integer) to provena_migrator;
create function pg_temp.requeued_start(p_name text,p_role integer) returns text language sql as $f$
 select pg_temp.admit(pg_temp.start_for(p_name,p_role))->>'outcome'||':'||(pg_temp.mark(pg_temp.start_for(p_name,p_role))->>'outcome')||':'
   ||(pg_temp.record(pg_temp.start_for(p_name,p_role),'{"kind":"rate_limited"}')->>'state');
$f$;
grant execute on function pg_temp.requeued_start(text,integer) to provena_worker;
create function pg_temp.make_due(p_dispatch uuid) returns void language sql as $f$
 update app.linkedin_provider_gates set cooldown_until=null where provider_workspace_id='332';
 update app.linkedin_delivery_dispatches set next_attempt_at=clock_timestamp()-interval '1 second' where id=p_dispatch;
$f$;
grant execute on function pg_temp.make_due(uuid) to provena_migrator;

-- The per-import cap applies only before the Start is acknowledged.
savepoint import_cap;
set local role provena_migrator;
select pg_temp.fake_imports(31,1000);
select is(private.linkedin_stage_takes_imports(pg_temp.invite_stage(31)),false,'before its Start, a stage at the 1,000-import cap takes no import');
reset role;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-8',private.claim_linkedin_delivery_slots(5,pg_temp.lid(819),120,repeat('a',64)));
select is(pg_temp.started(pg_temp.start_for('claim-starts-8',31)),'admitted:dispatching:acknowledged:observed','Role A is started');
insert into results values('claim-after-cap',private.claim_linkedin_delivery_slots(5,pg_temp.lid(820),120,repeat('a',64)));
reset role;
select ok(pg_temp.claim_for('claim-after-cap',4) is not null,'once its Start is acknowledged the stage imports past the cap');
rollback to import_cap;

-- A requeued Start held for a condition that can clear defers at admission
-- and at the mark, never refused.
savepoint fence_held_doors;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-9',private.claim_linkedin_delivery_slots(5,pg_temp.lid(821),120,repeat('a',64)));
select is(pg_temp.requeued_start('claim-starts-9',31),'admitted:dispatching:queued','Role A Start marked, then a 429 requeues it');
reset role;
set local role provena_migrator;
select pg_temp.make_due((pg_temp.start_for('claim-starts-9',31)->>'dispatchId')::uuid);
reset role;
set local role provena_worker;
insert into results values('claim-reclaim-9',private.claim_linkedin_delivery_slots(5,pg_temp.lid(822),120,repeat('a',64)));
insert into results select 'start-a-9',claim from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-reclaim-9')) claim
 where claim->>'dispatchId'=pg_temp.start_for('claim-starts-9',31)->>'dispatchId';
select is(pg_temp.mark(pg_temp.r('start-a-9'),repeat('b',64))->>'outcome','invalid_request','the reclaimed Start still needs this generation''s admission');
select is(pg_temp.admit(pg_temp.r('start-a-9'))->>'outcome','admitted','the reclaimed Start is admitted');
select is(pg_temp.mark(pg_temp.r('start-a-9'),repeat('b',64))->>'code','fence_held','a key mismatch after the claim holds the Start at the mark instead of refusing it');
reset role;
select is((select state||':'||(next_attempt_at>clock_timestamp())::text from app.linkedin_delivery_dispatches where id=(pg_temp.r('start-a-9')->>'dispatchId')::uuid),'queued:true',
  'the Start waits queued');
select is((select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'credential_mismatch','the stage records the mismatch');
set local role provena_migrator;
select pg_temp.make_due((pg_temp.start_for('claim-starts-9',31)->>'dispatchId')::uuid);
reset role;
set local role provena_worker;
insert into results values('claim-reclaim-9b',private.claim_linkedin_delivery_slots(5,pg_temp.lid(823),120,repeat('a',64)));
insert into results select 'start-a-9b',claim from pg_catalog.jsonb_array_elements(pg_temp.claims('claim-reclaim-9b')) claim
 where claim->>'dispatchId'=pg_temp.start_for('claim-starts-9',31)->>'dispatchId';
reset role;
insert into results select 'grant-9',pg_catalog.to_jsonb(admission.authorization_id) from app.linkedin_delivery_effect_admissions admission
 where admission.dispatch_id=(pg_temp.r('start-a-9b')->>'dispatchId')::uuid limit 1;
select is(pg_temp.as_operator($op$select private.revoke_linkedin_delivery_authorization((pg_temp.r('grant-9')#>>'{}')::uuid,'consent_withdrawn',pg_temp.lid(11),pg_temp.lid(731),pg_temp.lid(901))$op$)->>'outcome','revoked',
  'the grant is revoked after the reclaim');
set local role provena_worker;
select is(pg_temp.admit(pg_temp.r('start-a-9b'))->>'code','fence_held','a revocation after the reclaim holds the Start at admission instead of refusing it');
reset role;
select is((select state||':'||(refusal_code is null)::text from app.linkedin_delivery_dispatches where id=(pg_temp.r('start-a-9b')->>'dispatchId')::uuid),'queued:true',
  'the Start waits queued, unrefused');
select is((select delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'authority_revoked','the stage records the revocation');
rollback to fence_held_doors;

-- A condition that cannot clear ends a requeued Start, with its precise reason.
savepoint permanent_hold;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
insert into results values('claim-starts-10',private.claim_linkedin_delivery_slots(5,pg_temp.lid(824),120,repeat('a',64)));
select is(pg_temp.requeued_start('claim-starts-10',31),'admitted:dispatching:queued','Role A Start marked, then a 429 requeues it');
reset role;
set local role provena_migrator;
update app.linkedin_provider_gates set cooldown_until=null where provider_workspace_id='332';
reset role;
set local role provena_worker;
select is(pg_temp.requeued_start('claim-starts-10',32),'admitted:dispatching:queued','Role B Start marked, then a 429 requeues it');
reset role;
set local role provena_migrator;
-- Role A is paused and resumed: Resume restarts nothing at HeyReach.
insert into app.linkedin_role_resumes(id,company_id,role_id,from_generation,to_generation,actor_member_id,idempotency_key,review_fingerprint,correlation_id)
values(pg_temp.lid(950),pg_temp.lid(21),pg_temp.lid(31),1,2,pg_temp.lid(11),'resume332',repeat('a',64),pg_temp.lid(951));
insert into app.linkedin_control_executions(operation,company_id,role_id,stage_id,provider_campaign_id,state,possible_dispatch_at,observed_at,observed_campaign_status,closed_by_resume_id)
select 'pause_campaign',stage.company_id,stage.role_id,stage.id,stage.provider_campaign_id,'observed_paused',clock_timestamp(),clock_timestamp(),'PAUSED',pg_temp.lid(950)
from app.linkedin_campaign_stages stage where stage.id=pg_temp.invite_stage(31);
-- A lead in Role B's frozen scope is stopped.
insert into app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,participation_id,kind,cause,source_key,target_key,target_json,correlation_id)
values(pg_temp.lid(21),pg_temp.lid(32),pg_temp.enrollment(8),pg_temp.part(8),'stop','manual_stop','stop332:b8',pg_temp.part(8)::text,'{"type":"participation"}'::jsonb,pg_temp.lid(992));
select pg_temp.make_due((pg_temp.start_for('claim-starts-10',31)->>'dispatchId')::uuid),pg_temp.make_due((pg_temp.start_for('claim-starts-10',32)->>'dispatchId')::uuid);
reset role;
set local role provena_worker;
insert into results values('claim-permanent',private.claim_linkedin_delivery_slots(5,pg_temp.lid(825),120,repeat('a',64))),
('claim-permanent-2',private.claim_linkedin_delivery_slots(5,pg_temp.lid(826),120,repeat('a',64)));
reset role;
select is((select pg_catalog.array_agg(state||':'||refusal_code||':'||(possible_dispatch_at is not null)::text order by role_id) from app.linkedin_delivery_dispatches
  where id in ((pg_temp.start_for('claim-starts-10',31)->>'dispatchId')::uuid,(pg_temp.start_for('claim-starts-10',32)->>'dispatchId')::uuid)),
  array['refused:provider_campaign_paused:true','refused:recipient_held:true'],'a campaign left paused by Resume and a stopped frozen-scope lead end the requeued, possibly dispatched Starts');
select is((select pg_catalog.array_agg(delivery_start_blocked_reason order by role_id) from app.linkedin_campaign_stages where id in (pg_temp.invite_stage(31),pg_temp.invite_stage(32))),
  array['provider_campaign_paused','recipient_held'],'each stage records what happened');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.delivery_start_blocked' and resource_id=pg_temp.invite_stage(31) and after_json->>'reasonCode'='provider_campaign_paused'),1,
  'one audit event for the paused campaign');
select is(pg_catalog.jsonb_array_length(pg_temp.claims('claim-permanent'))+pg_catalog.jsonb_array_length(pg_temp.claims('claim-permanent-2')),0,'nothing is reclaimed');
rollback to permanent_hold;

-- The costlier recipient check that held a Start is trusted for fifteen
-- minutes, re-run after that, and always run in full at the mark.
savepoint held_cache;
set local role provena_worker;
select pg_temp.record(pg_temp.r('a3'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}'),pg_temp.record(pg_temp.r('b9'),'{"kind":"not_dispatched","errorCode":"synthetic_hold"}');
reset role;
set local role provena_migrator;
select pg_temp.suppress_url(2,703);
reset role;
set local role provena_worker;
insert into results values('claim-cache-1',private.claim_linkedin_delivery_slots(5,pg_temp.lid(827),120,repeat('a',64)));
reset role;
select is((select delivery_start_held_code||':'||delivery_start_blocked_reason from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'person_suppressed:recipient_held',
  'a URL suppression holds Role A''s Start and the costlier check is recorded');
insert into results select 'checked-1',pg_catalog.to_jsonb(delivery_start_checked_at) from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31);
set local role provena_migrator;
update app.company_suppressions set is_active=false,revoked_at=clock_timestamp(),revoked_by_member_id=pg_temp.lid(11) where id=pg_temp.lid(703);
reset role;
set local role provena_worker;
insert into results values('claim-cache-2',private.claim_linkedin_delivery_slots(5,pg_temp.lid(828),120,repeat('a',64)));
reset role;
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where stage_id=pg_temp.invite_stage(31) and operation='start'),0,
  'within fifteen minutes the cached hold stands even though the suppression ended');
select is((select pg_catalog.to_jsonb(delivery_start_checked_at) from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),pg_temp.r('checked-1'),
  'the costlier check was not re-run');
set local role provena_migrator;
update app.linkedin_campaign_stages set delivery_start_checked_at=clock_timestamp()-interval '16 minutes' where id=pg_temp.invite_stage(31);
reset role;
set local role provena_worker;
insert into results values('claim-cache-3',private.claim_linkedin_delivery_slots(5,pg_temp.lid(829),120,repeat('a',64)));
reset role;
select ok(pg_temp.start_for('claim-cache-3',31) is not null,'after fifteen minutes the full fence runs again and the Start is written');
select ok((select delivery_start_held_code is null and delivery_start_checked_at is null and delivery_start_blocked_reason is null
  from app.linkedin_campaign_stages where id=pg_temp.invite_stage(31)),'the cached code and the reason clear when the full fence passes');
set local role provena_migrator;
update app.company_suppressions set is_active=true,revoked_at=null,revoked_by_member_id=null where id=pg_temp.lid(703);
reset role;
set local role provena_worker;
select is(pg_temp.admit(pg_temp.start_for('claim-cache-3',31))->>'outcome','admitted','Role A Start admitted');
select is(pg_temp.mark(pg_temp.start_for('claim-cache-3',31)),'{"outcome":"refused","code":"recipient_held"}'::jsonb,
  'the mark runs the full fence and refuses the Start although no hold is cached');
reset role;
rollback to held_cache;

-- Possible dispatch for the same profile on another Role is matched on the
-- normalized LinkedIn URL, so a case-differing URL still holds.
savepoint elsewhere_case;
set local role provena_migrator;
insert into app.linkedin_campaign_stages select (pg_catalog.jsonb_populate_record(null::app.linkedin_campaign_stages,
  pg_catalog.to_jsonb(source)||pg_catalog.jsonb_build_object('id',pg_temp.lid(970),'stage','message'))).* from app.linkedin_campaign_stages source where source.id=pg_temp.invite_stage(32);
insert into app.linkedin_stage_participations select (pg_catalog.jsonb_populate_record(null::app.linkedin_stage_participations,
  pg_catalog.to_jsonb(participant)||pg_catalog.jsonb_build_object('id',pg_temp.lid(971),'stage_id',pg_temp.lid(970),'profile_url','https://www.linkedin.com/in/ADA-332-2/'))).*
from app.linkedin_stage_participations participant where participant.id=pg_temp.part(10);
select is(private.linkedin_delivery_scope_holds(array[pg_temp.lid(971)],false),'possible_dispatch_elsewhere',
  'a lead whose profile differs only in case from a possibly dispatched lead on another Role is held');
reset role;
rollback to elsewhere_case;

-- pgTAP keeps its count in a table that each rollback above restores, so the
-- suite ends with an assertion outside every scenario.
select is((select pg_catalog.count(*)::integer from app.linkedin_delivery_dispatches where company_id=pg_temp.lid(21) and operation='start'),0,
  'every scenario ran from the same base and left no Start behind');

select * from finish();
rollback;
