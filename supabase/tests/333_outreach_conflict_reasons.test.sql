begin;
select no_plan();
grant provena_web,provena_worker,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('33300000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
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
 and stage.role_id=('33300000-0000-4000-8000-'||pg_catalog.lpad(p_role::text,12,'0'))::uuid;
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
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin333@example.test','Delivery CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(21),'Company A','linkedin333-a','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.lid(21),pg_temp.lid(41),'333','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-333/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'3331','Taylor Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11)),(pg_temp.lid(72),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('1',64)),(pg_temp.lid(82),pg_temp.lid(72),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('2',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,1,0,'Hello','<p>Plain email copy</p>','[]'::jsonb from app.campaign_versions version where version.id in (pg_temp.lid(81),pg_temp.lid(82));
update app.campaigns set current_version_id=case id when pg_temp.lid(71) then pg_temp.lid(81) else pg_temp.lid(82) end where id in (pg_temp.lid(71),pg_temp.lid(72));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub333-a',now(),repeat('1',64)),(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub333-b',now(),repeat('2',64));
create temporary table candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on candidates to provena_web,provena_worker,provena_migrator;
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id)
select slot,case when slot<=6 then pg_temp.lid(31) else pg_temp.lid(32) end,case when slot<=6 then pg_temp.lid(71) else pg_temp.lid(72) end,
  case when slot<=6 then pg_temp.lid(81) else pg_temp.lid(82) end,case when slot<=6 then pg_temp.lid(91) else pg_temp.lid(92) end,pg_temp.lid(1000+slot),pg_temp.lid(2000+slot)
from pg_catalog.generate_series(1,12) slot;
insert into app.people(id,full_name) select person_id,'Ada Example'||slot from candidates;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
select person_id,'linkedin_url','https://www.linkedin.com/in/ada-333-'||slot||'/','linkedin.com/in/ada-333-'||slot,true,now(),now() from candidates;
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'delivery333',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
-- Distinct enrichment times make the FIFO order within each Role the slot order.
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now()-interval '1 day'+slot*interval '1 minute',now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach333-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach333-b',pg_temp.lid(902)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy333-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy333-b',pg_temp.lid(902)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32)));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,2,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid);
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,2,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid);
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid,3,'activate333-a',pg_temp.lid(901))->>'outcome','activated','Role A activated');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid,3,'activate333-b',pg_temp.lid(902))->>'outcome','activated','Role B activated');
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
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'333',repeat('a',64),repeat('f',64),
  array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour'],now()+interval '60 days',pg_temp.lid(11),pg_temp.lid(701),pg_temp.lid(901))$op$)->>'outcome','recorded','evidence recorded');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('333',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import','invite_start','message_import','message_start'],'{}'::uuid[],
  now()-interval '1 minute',now()+interval '30 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(710),pg_temp.lid(901))$op$)->>'outcome','authorized','automated delivery granted');
reset role;


-- Every conflict branch of outreach_conflict_reason, built on admitted
-- enrollments of Roles A and B, for a third Role C and for A and B.
set local role provena_migrator;
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.lid(33),pg_temp.lid(21),'Role C','active','UTC',pg_temp.lid(11));
-- Slot 2: stopped after an attempt, reservation kept (reservation, not live).
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where id in (pg_temp.enrollment(2),pg_temp.enrollment(4),pg_temp.enrollment(5));
update app.linkedin_enrollment_actions set provider_attempted_at=now() where kind='request' and sequence_enrollment_id in (pg_temp.enrollment(2),pg_temp.enrollment(4));
update app.linkedin_enrollment_actions set state='stopped' where sequence_enrollment_id=pg_temp.enrollment(5);
-- Slots 3, 4 and 5: reservation released, so the enrollment branches decide.
update app.outreach_person_reservations set released_at=now(),release_proof='proven_no_dispatch' where enrollment_id in (pg_temp.enrollment(3),pg_temp.enrollment(4),pg_temp.enrollment(5));
-- People 13 to 16 are never enrolled: prior contact by the same person, by a
-- shared identifier, by a frozen identity key, and none.
insert into app.people(id,full_name) select pg_temp.lid(1000+n),'Extra Example'||n from pg_catalog.generate_series(13,17) n;
-- A shared identifier recorded through another provider connection is
-- still the same canonical identifier.
insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values
(pg_temp.lid(1013),'linkedin_url',null,'https://www.linkedin.com/in/extra-333-13/','linkedin.com/in/extra-333-13',true,now(),now()),
(pg_temp.lid(1014),'linkedin_url',pg_temp.lid(41),'https://www.linkedin.com/in/extra-333-13/','linkedin.com/in/extra-333-13',true,now(),now()),
(pg_temp.lid(1015),'linkedin_url',null,'https://www.linkedin.com/in/extra-333-15/','linkedin.com/in/extra-333-15',true,now(),now()),
(pg_temp.lid(1016),'linkedin_url',null,'https://www.linkedin.com/in/extra-333-16/','linkedin.com/in/extra-333-16',true,now(),now()),
(pg_temp.lid(1017),'linkedin_url',pg_temp.lid(41),'https://www.linkedin.com/in/ada-333-3/','linkedin.com/in/ada-333-3',true,now(),now());
-- People 18 to 20 match only through reservations held by other people:
-- 20 through an email alias on a kept reservation, 18 through that alias and
-- through a second alias on a live one. Their emails come from
-- contact_methods through normalize_email.
insert into app.people(id,full_name) values(pg_temp.lid(1018),'Alias Example 18'),(pg_temp.lid(1020),'Alias Example 20');
insert into app.contact_methods(person_id,kind,classification,value,normalized_value,first_seen_at,last_seen_at) values
(pg_temp.lid(1018),'email','personal','Alias.A@Example.test','alias.a@example.test',now(),now()),
(pg_temp.lid(1018),'email','personal','Alias.B@Example.test','alias.b@example.test',now(),now()),
(pg_temp.lid(1020),'email','personal','ALIAS.A@example.TEST','alias.a@example.test',now(),now());
insert into app.contact_safety_subjects(company_id,subject_kind,subject_key) values
(pg_temp.lid(21),'email',private.normalize_email('Alias.A@Example.test')),(pg_temp.lid(21),'email',private.normalize_email('Alias.B@Example.test'));
insert into app.outreach_person_reservations(company_id,person_id,subject_kind,subject_key,role_id,enrollment_id) values
(pg_temp.lid(21),pg_temp.lid(1002),'email',private.normalize_email('Alias.A@Example.test'),pg_temp.lid(31),pg_temp.enrollment(2)),
(pg_temp.lid(21),pg_temp.lid(1007),'email',private.normalize_email('Alias.B@Example.test'),pg_temp.lid(32),pg_temp.enrollment(7));
-- Person 19 matches only an enrollment's own profile URL: person 6 keeps the
-- enrollment but no longer carries that identifier, and its reservations are
-- released.
delete from app.person_identifiers where person_id=pg_temp.lid(1006);
update app.outreach_person_reservations set released_at=now(),release_proof='proven_no_dispatch' where enrollment_id=pg_temp.enrollment(6);
insert into app.people(id,full_name) values(pg_temp.lid(1019),'Profile Example');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.lid(1019),'linkedin_url','https://www.linkedin.com/in/ada-333-6/','linkedin.com/in/ada-333-6',true,now(),now());
insert into app.outreach_contact_history(id,company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
values(pg_temp.lid(3001),pg_temp.lid(21),pg_temp.lid(1013),pg_temp.lid(31),'linkedin','message',pg_temp.lid(3101),now()-interval '1 day');
insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value) values(pg_temp.lid(3001),'linkedin_url',private.normalize_linkedin_url('https://www.linkedin.com/in/extra-333-15/'));
reset role;

-- The per-person body before it delegated to the set form, kept here so the
-- set form is still compared with an independent implementation.
create function pg_temp.legacy_conflict_reason(p_company_id uuid,p_person_id uuid,p_role_id uuid)
returns text language plpgsql stable set search_path = '' as $function$
declare reservation_status app.sequence_status;
begin
  if exists(select 1 from app.outreach_contact_history history where history.company_id=p_company_id and history.role_id<>p_role_id
    and (private.outreach_people_share_identity(history.person_id,p_person_id) or exists(
      select 1 from app.outreach_contact_identity_keys frozen join private.person_contact_identifiers(p_person_id) requested
        on requested.kind=frozen.kind and requested.normalized_value=frozen.normalized_value
      where frozen.contact_history_id=history.id))) then
    return 'prior_role_contact';
  end if;
  select enrollment.status into reservation_status
  from app.outreach_person_reservations reservation join app.sequence_enrollments enrollment on enrollment.id=reservation.enrollment_id
  where reservation.company_id=p_company_id and reservation.role_id<>p_role_id
    and (private.outreach_people_share_identity(reservation.person_id,p_person_id) or exists(
      select 1 from private.person_contact_identifiers(p_person_id) requested where requested.kind=reservation.subject_kind and requested.normalized_value=reservation.subject_key))
    and reservation.released_at is null and not private.enrollment_has_no_dispatch_proof(enrollment.id)
  order by (enrollment.status in ('pending','active','stopping','paused')) desc,reservation.reserved_at,reservation.enrollment_id limit 1;
  if found then
    return case when reservation_status in ('pending','active','stopping','paused') then 'concurrent_outreach' else 'outcome_uncertain' end;
  end if;
  if exists(select 1 from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.campaigns campaign on campaign.id=membership.campaign_id
    where campaign.company_id=p_company_id and (private.outreach_people_share_identity(enrollment.person_id,p_person_id)
      or exists(select 1 from private.person_contact_identifiers(p_person_id) requested where requested.kind='linkedin_url' and requested.normalized_value=private.normalize_linkedin_url(enrollment.linkedin_profile_url))) and campaign.role_id<>p_role_id
      and enrollment.status in ('pending','active','stopping','paused')) then
    return 'concurrent_outreach';
  end if;
  if exists(select 1 from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.campaigns campaign on campaign.id=membership.campaign_id
    where campaign.company_id=p_company_id and (private.outreach_people_share_identity(enrollment.person_id,p_person_id)
      or exists(select 1 from private.person_contact_identifiers(p_person_id) requested where requested.kind='linkedin_url' and requested.normalized_value=private.normalize_linkedin_url(enrollment.linkedin_profile_url))) and campaign.role_id<>p_role_id
      and not private.enrollment_has_no_dispatch_proof(enrollment.id)) then
    return 'outcome_uncertain';
  end if;
  if exists(select 1 from app.messages where company_id=p_company_id and private.outreach_people_share_identity(person_id,p_person_id) and role_id is null
    and direction='outbound' and channel in ('email','linkedin') and sent_at is not null) then return 'outcome_uncertain'; end if;
  return null;
end
$function$;
grant execute on function pg_temp.legacy_conflict_reason(uuid,uuid,uuid) to provena_migrator;
create temporary table conflict_people(person_id uuid primary key);
insert into conflict_people select pg_temp.lid(1000+slot) from pg_catalog.generate_series(1,20) slot;
grant select on conflict_people to provena_migrator;
set local role provena_migrator;
create temporary table conflict_compare as
select role.id as role_id,people.person_id,private.outreach_conflict_reason(pg_temp.lid(21),people.person_id,role.id) as single,
  pg_temp.legacy_conflict_reason(pg_temp.lid(21),people.person_id,role.id) as legacy,
  (select set_form.reason from private.outreach_conflict_reasons(pg_temp.lid(21),role.id,(select pg_catalog.array_agg(person_id) from conflict_people)) set_form
    where set_form.person_id=people.person_id) as set_form
from (values(pg_temp.lid(31)),(pg_temp.lid(32)),(pg_temp.lid(33))) role(id) cross join conflict_people people;
reset role;
select is((select pg_catalog.count(*)::integer from conflict_compare),60,'every person is compared for three Roles');
select is((select pg_catalog.count(*)::integer from conflict_compare where single is distinct from set_form),0,
  'the set form returns exactly what outreach_conflict_reason returns, person by person');
select is((select pg_catalog.count(*)::integer from conflict_compare where legacy is distinct from set_form),0,
  'the set form returns exactly what the original per-person body returned, person by person');
select is((select pg_catalog.array_agg(distinct coalesce(single,'none') order by coalesce(single,'none')) from conflict_compare where role_id=pg_temp.lid(33)),
  array['concurrent_outreach','none','outcome_uncertain','prior_role_contact'],'the fixture covers every code and no conflict');
select is((select pg_catalog.jsonb_object_agg(pg_catalog.right(person_id::text,4),coalesce(single,'none')) from conflict_compare
  where role_id=pg_temp.lid(33) and person_id in (pg_temp.lid(1001),pg_temp.lid(1002),pg_temp.lid(1003),pg_temp.lid(1004),pg_temp.lid(1005),
    pg_temp.lid(1013),pg_temp.lid(1014),pg_temp.lid(1015),pg_temp.lid(1016),pg_temp.lid(1017),pg_temp.lid(1018),pg_temp.lid(1019),pg_temp.lid(1020))),
  '{"1001":"concurrent_outreach","1002":"outcome_uncertain","1003":"concurrent_outreach","1004":"outcome_uncertain","1005":"none","1013":"prior_role_contact","1014":"prior_role_contact","1015":"prior_role_contact","1016":"none","1017":"concurrent_outreach","1018":"concurrent_outreach","1019":"concurrent_outreach","1020":"outcome_uncertain"}'::jsonb,
  'each branch is exercised: live and kept reservations, live and unproven enrollments, proven no-dispatch, prior contact by person, shared identifier and frozen key, and a shared profile URL');
-- The Role-less outbound message branch matches no row that can exist: a
-- message with a Company must carry its Role (messages_matching_check), in
-- both forms alike.
set local role provena_migrator;
select throws_ok($q$insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,body_text,provider_connection_id,delivery_status,occurred_at,sent_at)
  values('33300000-0000-4000-8000-000000009999','33300000-0000-4000-8000-000000000021',null,null,'33300000-0000-4000-8000-000000001016','email','outbound','system','Synthetic','33300000-0000-4000-8000-000000000041','sent',now(),now())$q$,
  '23514',null,'a Company message without a Role is rejected, so the Role-less branch has no row to match');
select is((select pg_catalog.count(*)::integer from private.outreach_conflict_reasons(pg_temp.lid(21),pg_temp.lid(33),array[null,pg_temp.lid(1001),pg_temp.lid(1001)]::uuid[])),1,
  'nulls and duplicates collapse to one row per person');
reset role;
select ok(not pg_catalog.has_function_privilege('provena_worker','private.outreach_conflict_reasons(uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.outreach_conflict_reasons(uuid,uuid,uuid[])','EXECUTE'),'the set form has no runtime grant');

select * from finish();
rollback;
