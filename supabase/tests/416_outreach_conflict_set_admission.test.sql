-- Sending release admission reads its outreach policy through the set form:
-- one outreach_conflict_reasons call per check instead of one per person.
-- Proves both checks return exactly what the per-person checks returned for
-- every control kind, reason code and scope rule, and bounds the cost of an
-- activation at the size of the Company whose activations outran the worker's
-- statement timeout. Synthetic rows only; the fixture skips the doors that
-- create them, so it writes with triggers off.
begin;
select plan(19);
set local track_functions = 'all';

create function pg_temp.oc(n integer) returns uuid language sql immutable as $fn$
  select ('41200000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.calls(p_signature regprocedure) returns bigint language sql as $fn$
  select coalesce(pg_catalog.sum(usage.calls),0)::bigint
  from pg_catalog.pg_stat_xact_user_functions usage where usage.funcid=p_signature::pg_catalog.oid;
$fn$;
create function pg_temp.occurrences(p_signature regprocedure,p_text text) returns integer language sql stable as $fn$
  select ((pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,p_text,'')))/pg_catalog.length(p_text))::integer
  from (select pg_catalog.pg_get_functiondef(p_signature) as definition) source;
$fn$;

select ok(exists(select 1 from app.schema_revisions revision
    where revision.revision='20261206002915' and revision.minimum_runtime_revision='20261130133859'
      and revision.release_sha is null),
  'the revision keeps the runtime floor: both checks keep their signatures and results');
select is((select pg_catalog.count(*)::integer
  from (values('private.outreach_release_batch_conflict(uuid)'),('private.outreach_provider_effect_conflict(uuid)')) helper(signature)
  cross join (values('public'),('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),
    ('provena_web'),('provena_worker'),('provena_release_operator'),('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,helper.signature,'EXECUTE')),0,
  'neither check is callable outside the release doors');
select ok(pg_catalog.has_function_privilege('provena_worker','private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)','EXECUTE'),
  'the worker keeps both admission doors');

-- Each admission door runs the effect check twice, before its replay read and
-- after its last lock, and the pre-send recheck runs the batch check once.
-- None of them, and neither check, reads the per-person form.
select is(array[
    pg_temp.occurrences('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)','private.outreach_provider_effect_conflict('),
    pg_temp.occurrences('private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)','private.outreach_provider_effect_conflict('),
    pg_temp.occurrences('private.recheck_release_before_send(uuid)','private.outreach_release_batch_conflict('),
    pg_temp.occurrences('private.outreach_provider_effect_conflict(uuid)','private.outreach_release_batch_conflict('),
    pg_temp.occurrences('private.outreach_provider_effect_conflict(uuid)','private.outreach_conflict_reasons('),
    pg_temp.occurrences('private.outreach_release_batch_conflict(uuid)','private.outreach_conflict_reasons(')],
  array[2,2,1,1,1,1],'the doors reach the policy only through the two checks, each with one set call');
select is((select pg_catalog.count(*)::integer from (values
    ('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)'),
    ('private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)'),
    ('private.recheck_release_before_send(uuid)'),
    ('private.outreach_provider_effect_conflict(uuid)'),
    ('private.outreach_release_batch_conflict(uuid)')) door(signature)
  where pg_temp.occurrences(door.signature::pg_catalog.regprocedure,'outreach_conflict_reason(')>0),0,
  'no release door or check reads the per-person form');

-- The checks as they stood before this revision, calling the per-person form
-- once per batch member or enrollment.
create function pg_temp.legacy_batch_conflict(p_release_batch_id uuid) returns text
language sql stable set search_path = '' as $function$
  select conflict.reason
  from app.send_release_batches batch
  join app.send_release_batch_members member on member.release_batch_id=batch.id
  cross join lateral (select private.outreach_conflict_reason(batch.company_id,member.person_id,batch.role_id) as reason) conflict
  where batch.id=p_release_batch_id and member.outcome='not_observed' and conflict.reason is not null
  order by case conflict.reason when 'prior_role_contact' then 1 when 'concurrent_outreach' then 2 else 3 end,member.id
  limit 1;
$function$;
create function pg_temp.legacy_effect_conflict(p_control_request_id uuid) returns text
language sql stable set search_path = '' as $function$
  with control as (
    select request.*,provider.campaign_id,provider.sending_inbox_id
    from app.provider_campaign_control_requests request
    join app.provider_campaigns provider on provider.id=request.provider_campaign_id
    where request.id=p_control_request_id
  ), conflicts as (
    select pg_temp.legacy_batch_conflict(control.subject_id) as reason
    from control
    join app.send_release_batches batch on batch.id=control.subject_id and batch.provider_campaign_id=control.provider_campaign_id
    where control.operation='leads_add' and control.subject_kind='send_release_batch'
    union all
    select private.outreach_conflict_reason(campaign.company_id,enrollment.person_id,campaign.role_id)
    from control
    join app.campaigns campaign on campaign.id=control.campaign_id
    join app.campaign_memberships membership on membership.campaign_id=campaign.id
    join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id
    where enrollment.channel='email' and enrollment.sending_inbox_id=control.sending_inbox_id
      and (
        (control.operation='activate' and control.subject_kind='provider_campaign_transition'
          and enrollment.status in ('pending','active','paused','stopping')
          and exists(select 1 from app.provider_campaign_transitions transition where transition.id=control.subject_id and transition.provider_campaign_id=control.provider_campaign_id))
        or (control.operation='lead_resume' and control.subject_kind='enrollment_control_transition'
          and exists(select 1 from app.enrollment_control_transitions transition where transition.id=control.subject_id
            and transition.sequence_enrollment_id=enrollment.id and transition.provider_campaign_id=control.provider_campaign_id and transition.kind='resume'))
      )
  )
  select reason from conflicts where reason is not null
  order by case reason when 'prior_role_contact' then 1 when 'concurrent_outreach' then 2 else 3 end
  limit 1;
$function$;

-- Fixture writers. Company 21 has Role 31 (the one sending), and Roles 32 and
-- 33 that may already own a contact; Campaign 61 runs Role 31 from mailbox 51
-- (provider campaign 81) and mailbox 52 (provider campaign 82).
create function pg_temp.person(p_person integer,p_email text,p_profile text) returns void
language sql volatile as $fn$
  insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,first_seen_at,last_seen_at)
  select pg_temp.oc(p_person+500000),pg_temp.oc(p_person),'email','personal',p_email,private.normalize_email(p_email),now(),now()
  where p_email is not null;
  insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
  select pg_temp.oc(p_person),'linkedin_url','https://www.linkedin.com/in/'||p_profile||'/','linkedin.com/in/'||p_profile,true,now(),now()
  where p_profile is not null;
$fn$;
create function pg_temp.address(p_id integer,p_person integer,p_email text) returns void
language sql volatile as $fn$
  insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,first_seen_at,last_seen_at)
  values(pg_temp.oc(p_id),pg_temp.oc(p_person),'email','personal',p_email,private.normalize_email(p_email),now(),now());
$fn$;
create function pg_temp.enroll(p_enrollment integer,p_person integer,p_company integer,p_role integer,p_campaign integer,
  p_inbox integer,p_status text) returns void
language sql volatile as $fn$
  insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at)
  values(pg_temp.oc(p_enrollment+100000),pg_temp.oc(p_campaign),pg_temp.oc(p_campaign+10),pg_temp.oc(p_campaign+20),
    pg_temp.oc(p_enrollment+200000),pg_temp.oc(p_role),pg_temp.oc(p_person),'enrolled',now());
  insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,contact_method_id,
    status,provider_connection_id,idempotency_key,company_id,sending_inbox_id,completed_at,stop_reason)
  values(pg_temp.oc(p_enrollment),pg_temp.oc(p_enrollment+100000),pg_temp.oc(p_campaign+10),pg_temp.oc(p_enrollment+200000),
    pg_temp.oc(p_person),'email',pg_temp.oc(p_person+500000),p_status::app.sequence_status,pg_temp.oc(41),'oc412-'||p_enrollment,
    pg_temp.oc(p_company),pg_temp.oc(p_inbox),case when p_status in ('pending','active','stopping','paused') then null else now() end,
    case when p_status='stopped' then 'manual' end);
$fn$;
create function pg_temp.history(p_history integer,p_company integer,p_person integer,p_role integer) returns void
language sql volatile as $fn$
  insert into app.outreach_contact_history(id,company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
  values(pg_temp.oc(p_history),pg_temp.oc(p_company),pg_temp.oc(p_person),pg_temp.oc(p_role),'email','message',pg_temp.oc(p_history+300000),now()-interval '1 day');
$fn$;
create function pg_temp.control(p_control integer,p_provider integer,p_ordinal integer,p_kind text,p_subject integer,p_operation text) returns void
language sql volatile as $fn$
  insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,desired_generation,state)
  values(pg_temp.oc(p_control),pg_temp.oc(p_provider),p_ordinal,p_kind,pg_temp.oc(p_subject),p_operation,pg_catalog.repeat('4',64),1,'queued');
$fn$;
create function pg_temp.resume(p_transition integer,p_enrollment integer,p_person integer,p_provider integer,p_kind text) returns void
language sql volatile as $fn$
  insert into app.enrollment_control_transitions(id,sequence_enrollment_id,provider_campaign_id,campaign_id,role_id,company_id,
    campaign_membership_id,person_id,contact_method_id,kind,cause,control_generation,desired_target,request_hash,state,actor_kind,settled_at)
  values(pg_temp.oc(p_transition),pg_temp.oc(p_enrollment),pg_temp.oc(p_provider),pg_temp.oc(61),pg_temp.oc(31),pg_temp.oc(21),
    pg_temp.oc(p_enrollment+100000),pg_temp.oc(p_person),pg_temp.oc(p_person+500000),p_kind,'mailbox_unusable',
    case p_kind when 'resume' then 1 else 2 end,
    case p_kind when 'resume' then 'active' else 'stopped' end,pg_catalog.repeat('3',64),
    case p_kind when 'resume' then 'pending' else 'superseded' end,'system',case when p_kind<>'resume' then now() end);
$fn$;
create function pg_temp.batch(p_batch integer,p_company integer,p_role integer,p_campaign integer,p_provider integer,p_inbox integer) returns void
language sql volatile as $fn$
  insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,provider_campaign_id,sending_inbox_id,
    ledger_day,run_id,slot_key,request_hash,serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
    frozen_member_count,excluded_json,state,correlation_id)
  values(pg_temp.oc(p_batch),pg_temp.oc(p_company),pg_temp.oc(p_role),pg_temp.oc(p_campaign),pg_temp.oc(p_campaign+10),
    pg_temp.oc(p_provider),pg_temp.oc(p_inbox),current_date,pg_temp.oc(p_batch+1),'oc412-'||p_batch,pg_catalog.repeat('2',64),
    pg_temp.oc(p_batch+2),1,'{}','{}',1,'{"schemaVersion":1,"excluded":[]}','prepared',pg_temp.oc(p_batch+3));
$fn$;
create function pg_temp.member(p_batch integer,p_enrollment integer,p_person integer,p_inbox integer,p_outcome text) returns void
language sql volatile as $fn$
  insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,sequence_enrollment_id,campaign_membership_id,candidacy_id,
    person_id,contact_method_id,normalized_email,outcome,evidence_kind,settled_at)
  values(pg_temp.oc(p_batch),pg_temp.oc(p_inbox),pg_temp.oc(p_enrollment),pg_temp.oc(p_enrollment+100000),pg_temp.oc(p_enrollment+200000),
    pg_temp.oc(p_person),pg_temp.oc(p_person+500000),'member'||p_person||'@example.test',p_outcome,
    case when p_outcome='not_dispatched' then 'provider_not_dispatched' end,case when p_outcome='not_dispatched' then now() end);
$fn$;

create temporary table controls(label text primary key,id uuid not null);
create temporary table batches(label text primary key,id uuid not null);
create temporary table compared(state integer,label text,legacy text,current_form text);
grant select,insert on controls,batches,compared to provena_migrator;
grant execute on function pg_temp.oc(integer),pg_temp.calls(regprocedure),pg_temp.legacy_batch_conflict(uuid),
  pg_temp.legacy_effect_conflict(uuid),pg_temp.person(integer,text,text),pg_temp.address(integer,integer,text),
  pg_temp.enroll(integer,integer,integer,integer,integer,integer,text),pg_temp.history(integer,integer,integer,integer),
  pg_temp.control(integer,integer,integer,text,integer,text),pg_temp.resume(integer,integer,integer,integer,text),
  pg_temp.batch(integer,integer,integer,integer,integer,integer),pg_temp.member(integer,integer,integer,integer,text)
  to provena_migrator;
create function pg_temp.compare(p_state integer) returns void language sql volatile as $fn$
  insert into compared
  select p_state,control.label,pg_temp.legacy_effect_conflict(control.id),private.outreach_provider_effect_conflict(control.id) from controls control
  union all
  select p_state,batch.label,pg_temp.legacy_batch_conflict(batch.id),private.outreach_release_batch_conflict(batch.id) from batches batch;
$fn$;
grant execute on function pg_temp.compare(integer) to provena_migrator;

set local session_replication_role = replica;
set local role provena_migrator;
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.oc(61),pg_temp.oc(21),pg_temp.oc(31),pg_temp.oc(11)),
  (pg_temp.oc(62),pg_temp.oc(21),pg_temp.oc(32),pg_temp.oc(11)),
  (pg_temp.oc(63),pg_temp.oc(21),pg_temp.oc(33),pg_temp.oc(11));
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id) values
  (pg_temp.oc(81),pg_temp.oc(61),pg_temp.oc(31),pg_temp.oc(21),pg_temp.oc(51),pg_temp.oc(41)),
  (pg_temp.oc(82),pg_temp.oc(61),pg_temp.oc(31),pg_temp.oc(21),pg_temp.oc(52),pg_temp.oc(41));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,ledger_day) values
  (pg_temp.oc(91),pg_temp.oc(81),pg_temp.oc(61),pg_temp.oc(31),pg_temp.oc(21),'authorize_day','activate','running',1,pg_catalog.repeat('1',64),'{}',current_date),
  (pg_temp.oc(92),pg_temp.oc(82),pg_temp.oc(61),pg_temp.oc(31),pg_temp.oc(21),'authorize_day','activate','running',1,pg_catalog.repeat('1',64),'{}',current_date);

-- People 1001 to 1012 are Role 31's recipients; 1009, 1010 and 1013 only
-- carry contact for other Roles.
select pg_temp.person(person,'person'||person||'@example.test','oc412-'||person) from pg_catalog.generate_series(1001,1013) person;
-- 1005 shares an address with 1009; 1008 owns the address 1010 reserved.
select pg_temp.address(601005,1005,'Shared.Nine@Example.test'),pg_temp.address(601009,1009,'shared.nine@example.test'),
  pg_temp.address(601008,1008,'reserved.alias@example.test');
-- Role 31 enrollments: live on mailbox 51, except 1006 (mailbox 52) and 1007 (stopped).
select pg_temp.enroll(2000+person,person,21,31,61,case person when 1006 then 52 else 51 end,
  case person when 1003 then 'pending' when 1004 then 'paused' when 1005 then 'stopping' when 1007 then 'stopped' else 'active' end)
from pg_catalog.generate_series(1001,1012) person where person not in (1009,1010);
-- Role 32 enrollments: 1003 and 1010 live, 1004 and 1011 stopped without proof of non-dispatch.
select pg_temp.enroll(3000+person,person,21,32,62,53,case when person in (1003,1010) then 'active' else 'stopped' end)
from (values(1003),(1004),(1010),(1011)) people(person);
insert into app.outreach_person_reservations(company_id,person_id,subject_kind,subject_key,role_id,enrollment_id) values
  (pg_temp.oc(21),pg_temp.oc(1010),'email',private.normalize_email('reserved.alias@example.test'),pg_temp.oc(32),pg_temp.oc(4010)),
  (pg_temp.oc(21),pg_temp.oc(1011),'person',pg_temp.oc(1011)::text,pg_temp.oc(32),pg_temp.oc(4011));
-- Prior contact for other Roles: by the same person (1002, 1006, 1007), by a
-- shared address (1009 for 1005) and by a frozen identity key (1013 for 1012).
-- Contact in the sending Role itself (1001) and in another Company never counts.
select pg_temp.history(6000+person,21,person,case when person in (1009,1013) then 33 else 32 end)
from (values(1002),(1006),(1007),(1009),(1013)) people(person);
select pg_temp.history(6001,21,1001,31),pg_temp.history(6099,99,1001,32);
insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
values(pg_temp.oc(7013),'linkedin_url',private.normalize_linkedin_url('https://www.linkedin.com/in/oc412-1012/'));
-- 1014 and 1016 are live Role 31 recipients matched only through a LinkedIn
-- URL written in another form: 1014's profile is the one Role 32's live
-- LinkedIn enrollment of 1015 targets, and 1015 carries no identifier of its
-- own; 1016 shares a profile identifier, recorded through another connection,
-- with 1017, whom Role 33 contacted.
select pg_temp.person(person,'person'||person||'@example.test',null) from pg_catalog.generate_series(1014,1017) person;
insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values
  (pg_temp.oc(1014),'linkedin_url',null,'http://LinkedIn.com/in/OC412-Profile-14?trk=public_profile','linkedin.com/in/oc412-profile-14',true,now(),now()),
  (pg_temp.oc(1016),'linkedin_url',pg_temp.oc(41),'https://www.linkedin.com/m/in/OC412-Shared-16/','linkedin.com/in/oc412-shared-16',true,now(),now()),
  (pg_temp.oc(1017),'linkedin_url',null,'linkedin.com/in/oc412-shared-16#experience','linkedin.com/in/oc412-shared-16',true,now(),now());
select pg_temp.enroll(2000+person,person,21,31,61,51,'active') from (values(1014),(1016)) people(person);
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at)
values(pg_temp.oc(104015),pg_temp.oc(62),pg_temp.oc(72),pg_temp.oc(82),pg_temp.oc(204015),pg_temp.oc(32),pg_temp.oc(1015),'enrolled',now());
insert into app.sequence_enrollments(id,campaign_membership_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,
  linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,
  linkedin_first_eligible_at,linkedin_queue_entered_at)
values(pg_temp.oc(4015),pg_temp.oc(104015),pg_temp.oc(204015),pg_temp.oc(1015),'linkedin','active',pg_temp.oc(41),'oc412-4015',pg_temp.oc(21),
  pg_temp.oc(4115),pg_temp.oc(4215),pg_temp.oc(4315),pg_temp.oc(4415),'{}','https://www.linkedin.com/in/oc412-profile-14/',now(),now());
select pg_temp.history(7017,21,1017,33);

-- Controls: activation of each provider campaign, an activation whose subject
-- belongs to the other provider campaign, a resume for every enrollment, a
-- resume control naming a stop, leads for each batch, a pause and a missing id.
select pg_temp.control(8001,81,1,'provider_campaign_transition',91,'activate'),
  pg_temp.control(8002,82,1,'provider_campaign_transition',92,'activate'),
  pg_temp.control(8003,81,2,'provider_campaign_transition',92,'activate'),
  pg_temp.control(8004,81,3,'provider_campaign_transition',91,'pause'),
  pg_temp.control(8005,81,4,'send_release_batch',9001,'leads_add'),
  pg_temp.control(8006,81,5,'send_release_batch',9002,'leads_add'),
  pg_temp.control(8007,82,2,'send_release_batch',9002,'leads_add');
select pg_temp.resume(8500+person,2000+person,person,case person when 1006 then 82 else 81 end,'resume'),
  pg_temp.control(8100+person,case person when 1006 then 82 else 81 end,10+person-1000,'enrollment_control_transition',8500+person,'lead_resume')
from pg_catalog.generate_series(1001,1016) person where person not in (1009,1010,1013,1015);
select pg_temp.resume(8599,3001,1001,81,'stop'),pg_temp.control(8199,81,99,'enrollment_control_transition',8599,'lead_resume');
-- Batch 9001 on mailbox 51 holds 1001, 1003 and 1004 unsettled and 1002
-- settled as not dispatched; batch 9002 on mailbox 52 holds 1006.
select pg_temp.batch(9001,21,31,61,81,51),pg_temp.batch(9002,21,31,61,82,52);
select pg_temp.member(9001,3001,1001,51,'not_observed'),pg_temp.member(9001,3003,1003,51,'not_observed'),
  pg_temp.member(9001,3004,1004,51,'not_observed'),pg_temp.member(9001,3002,1002,51,'not_dispatched'),
  pg_temp.member(9002,3006,1006,52,'not_observed');
insert into controls values
  ('activate mailbox 51',pg_temp.oc(8001)),('activate mailbox 52',pg_temp.oc(8002)),
  ('activate with another campaign''s transition',pg_temp.oc(8003)),('pause',pg_temp.oc(8004)),
  ('leads batch 9001',pg_temp.oc(8005)),('leads with another campaign''s batch',pg_temp.oc(8006)),
  ('leads batch 9002',pg_temp.oc(8007)),('resume naming a stop',pg_temp.oc(8199)),('missing',pg_temp.oc(8999));
insert into controls select 'resume '||person,pg_temp.oc(8100+person)
from pg_catalog.generate_series(1001,1016) person where person not in (1009,1010,1013,1015);
insert into batches values('batch 9001',pg_temp.oc(9001)),('batch 9002',pg_temp.oc(9002)),('missing batch',pg_temp.oc(9999));

-- State 1: every conflict present.
select pg_temp.compare(1);
-- State 2: no prior contact for another Role remains.
delete from app.outreach_contact_identity_keys where contact_history_id in (select id from app.outreach_contact_history where company_id=pg_temp.oc(21));
delete from app.outreach_contact_history where company_id=pg_temp.oc(21) and role_id<>pg_temp.oc(31);
select pg_temp.compare(2);
-- State 3: Role 32's live work stopped without proof, so it is only uncertain.
update app.sequence_enrollments set status='stopped',completed_at=now(),stop_reason='manual' where id in (pg_temp.oc(4003),pg_temp.oc(4010),pg_temp.oc(4015));
select pg_temp.compare(3);
-- State 4: Role 32's work and reservations are gone.
delete from app.outreach_person_reservations where company_id=pg_temp.oc(21);
delete from app.sequence_enrollments where id in (select pg_temp.oc(3000+person) from (values(1003),(1004),(1010),(1011),(1015)) people(person));
select pg_temp.compare(4);
reset role;

select is((select pg_catalog.count(*)::integer from compared),4*((select pg_catalog.count(*)::integer from controls)+(select pg_catalog.count(*)::integer from batches)),
  'every control and batch is compared in each of the four states');
select is((select pg_catalog.count(*)::integer from compared where legacy is distinct from current_form),0,
  'both checks return exactly what the per-person checks returned, for every control, batch and state');
select is((select pg_catalog.array_agg(coalesce(current_form,'none') order by state) from compared where label='activate mailbox 51'),
  array['prior_role_contact','concurrent_outreach','outcome_uncertain','none'],
  'an activation answers with the highest-priority code among its recipients, then none');
select is((select pg_catalog.array_agg(distinct coalesce(legacy,'none') order by coalesce(legacy,'none')) from compared),
  array['concurrent_outreach','none','outcome_uncertain','prior_role_contact'],'the fixture exercises every code and no conflict');
select is((select pg_catalog.jsonb_object_agg(label,coalesce(current_form,'none')) from compared where state=1 and label like 'resume %'),
  '{"resume 1001":"none","resume 1002":"prior_role_contact","resume 1003":"concurrent_outreach","resume 1004":"outcome_uncertain",
    "resume 1005":"prior_role_contact","resume 1006":"prior_role_contact","resume 1007":"prior_role_contact","resume 1008":"concurrent_outreach",
    "resume 1011":"outcome_uncertain","resume 1012":"prior_role_contact","resume 1014":"concurrent_outreach","resume 1016":"prior_role_contact",
    "resume naming a stop":"none"}'::jsonb,
  'a resume reads only its own recipient, whatever its status: same person, shared address, frozen key, live and kept reservations, '
    ||'and a LinkedIn URL in another form shared with an identifier or another Role''s enrollment');
select is((select pg_catalog.jsonb_object_agg(label,coalesce(current_form,'none')) from compared where state=2 and label in
    ('activate mailbox 52','activate with another campaign''s transition','pause','missing','leads with another campaign''s batch','resume 1007')),
  '{"activate mailbox 52":"none","activate with another campaign''s transition":"none","pause":"none","missing":"none",
    "leads with another campaign''s batch":"none","resume 1007":"none"}'::jsonb,
  'controls outside the positive email effects, or whose subject belongs elsewhere, raise no conflict');
select is((select pg_catalog.jsonb_object_agg(label,coalesce(current_form,'none')) from compared where state=1 and label in
    ('activate mailbox 52','leads batch 9001','batch 9001','leads batch 9002','missing batch')),
  '{"activate mailbox 52":"prior_role_contact","leads batch 9001":"concurrent_outreach","batch 9001":"concurrent_outreach",
    "leads batch 9002":"prior_role_contact","missing batch":"none"}'::jsonb,
  'an activation reads only its own mailbox and a batch only its unsettled members');

-- Cost at the size of the Company whose activations timed out, in the shape
-- production writes it: 524 enrollments, 500 of them live recipients on one
-- mailbox; 3,556 contact-history rows for two other Roles over 1,778 people,
-- each with the identity keys record_outreach_contact freezes for it; and 1,668
-- sent messages. A Company message always carries its Role
-- (messages_matching_check), so none can reach the Role-less message branch.
-- Recipient 10001 shares an address with 20001, whom another Role contacted.
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.oc(161),pg_temp.oc(121),pg_temp.oc(131),pg_temp.oc(11)),(pg_temp.oc(162),pg_temp.oc(121),pg_temp.oc(132),pg_temp.oc(11));
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id)
values(pg_temp.oc(181),pg_temp.oc(161),pg_temp.oc(131),pg_temp.oc(121),pg_temp.oc(151),pg_temp.oc(41));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,ledger_day)
values(pg_temp.oc(191),pg_temp.oc(181),pg_temp.oc(161),pg_temp.oc(131),pg_temp.oc(121),'authorize_day','activate','running',1,pg_catalog.repeat('1',64),'{}',current_date);
select pg_temp.person(person,'string'||person||'@example.test','oc412-string-'||person) from pg_catalog.generate_series(10001,10500) person;
select pg_temp.person(person,'string'||person||'@example.test','oc412-string-'||person) from pg_catalog.generate_series(20001,21778) person;
select pg_temp.address(610001,10001,'shared.string@example.test'),pg_temp.address(620001,20001,'shared.string@example.test');
select pg_temp.enroll(person+100000,person,121,131,161,151,'active') from pg_catalog.generate_series(10001,10500) person;
select pg_temp.enroll(person+100000,person,121,132,162,152,'completed_no_response') from pg_catalog.generate_series(20001,20024) person;
select pg_temp.history(person+30000,121,person,132),pg_temp.history(person+60000,121,person,133) from pg_catalog.generate_series(20001,21778) person;
insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
select history.id,identifier.kind,identifier.normalized_value
from app.outreach_contact_history history cross join lateral private.person_contact_identifiers(history.person_id) identifier
where history.company_id=pg_temp.oc(121);
insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,body_text,
  provider_connection_id,delivery_status,occurred_at,sent_at)
select pg_temp.oc(400000+n),pg_temp.oc(121),pg_temp.oc(132),pg_temp.oc(410000+n),pg_temp.oc(20000+n),'email','outbound','system','Synthetic',
  pg_temp.oc(41),'sent',now()-interval '2 days',now()-interval '2 days'
from pg_catalog.generate_series(1,1668) n;
select pg_temp.control(8401,181,1,'provider_campaign_transition',191,'activate'),pg_temp.control(8402,181,2,'send_release_batch',9401,'leads_add');
select pg_temp.batch(9401,121,131,161,181,151);
select pg_temp.member(9401,person+100000,person,151,'not_observed') from pg_catalog.generate_series(10001,10500) person;
analyze app.sequence_enrollments,app.campaign_memberships,app.outreach_contact_history,app.outreach_contact_identity_keys,
  app.person_identifiers,app.contact_methods,app.messages,app.send_release_batch_members;
reset role;
set local session_replication_role = origin;

create temporary table cost(check_name text primary key,sets bigint,singles bigint,normalized bigint,started_at timestamptz,result text,elapsed interval);
grant select,insert,update on cost to provena_migrator;
set local role provena_migrator;
insert into cost select 'activate',pg_temp.calls('private.outreach_conflict_reasons(uuid,uuid,uuid[])'),pg_temp.calls('private.outreach_conflict_reason(uuid,uuid,uuid)'),
  pg_temp.calls('private.normalize_linkedin_url(text)'),pg_catalog.clock_timestamp(),null,null;
update cost set result=private.outreach_provider_effect_conflict(pg_temp.oc(8401)) where check_name='activate';
update cost set sets=pg_temp.calls('private.outreach_conflict_reasons(uuid,uuid,uuid[])')-sets,
  singles=pg_temp.calls('private.outreach_conflict_reason(uuid,uuid,uuid)')-singles,
  normalized=pg_temp.calls('private.normalize_linkedin_url(text)')-normalized,elapsed=pg_catalog.clock_timestamp()-started_at where check_name='activate';
insert into cost select 'leads',pg_temp.calls('private.outreach_conflict_reasons(uuid,uuid,uuid[])'),pg_temp.calls('private.outreach_conflict_reason(uuid,uuid,uuid)'),
  pg_temp.calls('private.normalize_linkedin_url(text)'),pg_catalog.clock_timestamp(),null,null;
update cost set result=private.outreach_provider_effect_conflict(pg_temp.oc(8402)) where check_name='leads';
update cost set sets=pg_temp.calls('private.outreach_conflict_reasons(uuid,uuid,uuid[])')-sets,
  singles=pg_temp.calls('private.outreach_conflict_reason(uuid,uuid,uuid)')-singles,
  normalized=pg_temp.calls('private.normalize_linkedin_url(text)')-normalized,elapsed=pg_catalog.clock_timestamp()-started_at where check_name='leads';
reset role;

select is(pg_catalog.jsonb_build_object(
    'enrollments',(select pg_catalog.count(*) from app.sequence_enrollments where company_id=pg_temp.oc(121)),
    'history',(select pg_catalog.count(*) from app.outreach_contact_history where company_id=pg_temp.oc(121)),
    'unkeyedHistory',(select pg_catalog.count(*) from app.outreach_contact_history history where history.company_id=pg_temp.oc(121)
      and not exists(select 1 from app.outreach_contact_identity_keys frozen where frozen.contact_history_id=history.id)),
    'messages',(select pg_catalog.count(*) from app.messages where company_id=pg_temp.oc(121))),
  '{"enrollments":524,"history":3556,"unkeyedHistory":0,"messages":1668}'::jsonb,
  'the Company has the production volumes, and every contact-history row carries its frozen identity keys');
select is((select pg_catalog.jsonb_object_agg(check_name,result) from cost),'{"activate":"prior_role_contact","leads":"prior_role_contact"}'::jsonb,
  'at that size both checks still find the one recipient another Role contacted');
select is((select pg_catalog.jsonb_object_agg(check_name,sets) from cost),'{"activate":1,"leads":1}'::jsonb,
  'an activation of 500 recipients and a batch of 500 members each make one set evaluation');
select is((select pg_catalog.jsonb_object_agg(check_name,singles) from cost),'{"activate":0,"leads":0}'::jsonb,
  'neither check evaluates any recipient on its own');
-- Normalization is linear in the rows read, not once per recipient for each of
-- them. The planner pushes ident's outer not-null filter into each union
-- branch, so a profile identifier row is normalized at most twice: once by that
-- filter, unless the expression index person_identifiers_suppression_linkedin_idx
-- answers it, and once for the value ident keeps. Each other-Role enrollment is
-- normalized once, and the bound counts all of the Company's. Statistics decide
-- whether the planner scans that index, looks up each person in scope or reads
-- the whole table, and only the index plan normalizes each identifier once, so
-- the bound counts every LinkedIn identifier row twice. Holding every plan to
-- one call per row would mean fencing that pushdown in outreach_conflict_reasons,
-- a change to the release doors' SQL rather than to this guard. Evaluating
-- recipients one at a time would cost more than a hundred times this bound.
select cmp_ok((select pg_catalog.max(normalized) from cost),'<=',
  2*(select pg_catalog.count(*) from app.person_identifiers identifier where identifier.kind='linkedin_url')
  +(select pg_catalog.count(*) from app.sequence_enrollments where company_id=pg_temp.oc(121)),
  'profile URLs are normalized a bounded number of times, not once per recipient per row');
select cmp_ok((select pg_catalog.max(normalized) from cost),'>',0::bigint,'the workload does normalize profile URLs');
-- Backstop only; the structural assertions above are the guard. A door runs
-- this check at most twice inside the worker's 60-second statement timeout, so
-- one check gets a quarter of it. The first check after the bulk load is the
-- slower one, at about 4 seconds locally.
select cmp_ok((select pg_catalog.max(elapsed) from cost),'<',interval '15 seconds',
  'each check finishes far inside the worker''s 60-second statement timeout');

select * from finish();
rollback;
