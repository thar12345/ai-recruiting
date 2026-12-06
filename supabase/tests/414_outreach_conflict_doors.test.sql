-- The email release doors read the outreach policy through one set evaluation
-- per check and refuse on it. Proves the release excludes every candidate with
-- exactly the per-person policy's code, in the shipped exclusion order; that
-- the pre-send recheck and both admission doors refuse a contact-policy
-- conflict; and, at the size of the Company whose activations outran the
-- worker's statement timeout, counts the set evaluations and bounds the time of
-- releasing 500 candidates, rechecking a 500-recipient batch, and the worker's
-- admission door admitting and refusing both that batch's leads and the
-- activation of a campaign's 500 live recipients on one mailbox, the incident's
-- path. The scoped admission door is counted and timed only on a one-recipient
-- activation. Synthetic rows only; no provider is contacted.
begin;
select plan(19);
set local track_functions = 'all';
grant provena_worker, provena_release_operator to postgres with inherit false, set true;

create function pg_temp.d(n integer) returns uuid language sql immutable as $fn$
  select ('41400000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.calls(p_signature regprocedure) returns bigint language sql as $fn$
  select coalesce(pg_catalog.sum(usage.calls),0)::bigint
  from pg_catalog.pg_stat_xact_user_functions usage where usage.funcid=p_signature::pg_catalog.oid;
$fn$;
create function pg_temp.snapshot() returns jsonb language sql immutable as $fn$
  select '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},
    "dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5,6,7],
      "windowStartMinute":0,"windowEndMinute":1439},
    "releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb;
$fn$;
-- One door call as the worker makes it: its result, the set and per-person
-- policy evaluations it made, and its wall-clock time.
create temporary table door_calls(label text primary key,sets bigint,singles bigint,result jsonb,elapsed interval);
create function pg_temp.measure(p_label text,p_statement text) returns void language plpgsql as $fn$
declare
  sets_before bigint:=pg_temp.calls('private.outreach_conflict_reasons(uuid,uuid,uuid[])');
  singles_before bigint:=pg_temp.calls('private.outreach_conflict_reason(uuid,uuid,uuid)');
  started timestamptz:=pg_catalog.clock_timestamp();
  result_value jsonb;
begin
  execute p_statement into result_value;
  insert into door_calls values(p_label,
    pg_temp.calls('private.outreach_conflict_reasons(uuid,uuid,uuid[])')-sets_before,
    pg_temp.calls('private.outreach_conflict_reason(uuid,uuid,uuid)')-singles_before,
    result_value,pg_catalog.clock_timestamp()-started);
end
$fn$;
create temporary table candidates(person integer primary key,candidacy_id uuid,policy text);
create temporary table results(name text primary key,value jsonb);
grant select,insert,update on door_calls,candidates,results to provena_migrator,provena_worker,provena_release_operator;
grant execute on function pg_temp.d(integer),pg_temp.calls(regprocedure),pg_temp.snapshot(),pg_temp.measure(text,text)
  to provena_migrator,provena_worker,provena_release_operator;

select ok(pg_catalog.has_function_privilege('provena_worker','private.release_members(uuid,uuid,uuid[],uuid,text,uuid)','EXECUTE')
  and not exists(select 1 from (values('public'),('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),
      ('provena_web'),('provena_worker'),('provena_release_operator'),('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name,'private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)','EXECUTE'))
  and (select procedure.proowner='provena_migrator'::regrole and procedure.prosecdef and procedure.proconfig=array['search_path=""']
    from pg_catalog.pg_proc procedure where procedure.oid='private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure),
  'the patched release keeps its owner, definer rights, empty path and grants: the worker reaches it only through its scoped wrapper');
-- The one set call sits inside the fail-closed block, after the safety-subject
-- locks and before the candidate loop, so a failed check still refuses the
-- whole request as send_check_unavailable.
select ok((select pg_catalog.strpos(definition,'for subject in')<pg_catalog.strpos(definition,'private.outreach_conflict_reasons(')
    and pg_catalog.strpos(definition,'private.outreach_conflict_reasons(')<pg_catalog.strpos(definition,'for candidate in')
    and pg_catalog.strpos(definition,'for candidate in')<pg_catalog.strpos(definition,'when others then')
    and pg_catalog.strpos(definition,'outreach_conflict_reason(')=0
    and (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,'outreach_conflict_reasons(','')))
      =pg_catalog.length('outreach_conflict_reasons(')
  from (select pg_catalog.pg_get_functiondef('private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure) as definition) source),
  'the release reads its candidates'' policy in one set call inside its fail-closed block, before the candidate loop, and never per person');

-- One Company. Role 31 sends from mailbox 51 through provider campaign 91 on an
-- authorized, measured day; Roles 32 and 33 may already own a contact, and
-- Role 33 sends from mailbox 53 under a scoped grant.
insert into auth.users(id) values(pg_temp.d(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.d(11),pg_temp.d(1),'doors414@example.test','Synthetic door operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.d(21),'Door Company','doors-414','UTC',pg_temp.d(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.d(31),pg_temp.d(21),'Sending Role','active','UTC',pg_temp.d(11)),
  (pg_temp.d(32),pg_temp.d(21),'Earlier Role','active','UTC',pg_temp.d(11)),
  (pg_temp.d(33),pg_temp.d(21),'Scoped Role','active','UTC',pg_temp.d(11));
insert into app.role_brains(id,role_id) values(pg_temp.d(34),pg_temp.d(31));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.d(35),pg_temp.d(34),1,'human_edit',1,'doors-414-brain','{}',pg_temp.d(11));
update app.role_brains set current_version_id=pg_temp.d(35),latest_approved_version_id=pg_temp.d(35) where id=pg_temp.d(34);
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,
  connected_at,last_health_check_at,created_by_member_id)
values(pg_temp.d(41),'instantly','global','global','Synthetic Instantly','connected','{"workspace_id":"workspace-414"}','{}',
  clock_timestamp(),clock_timestamp(),pg_temp.d(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.d(42),pg_temp.d(21),pg_temp.d(31),'doors-414-a.example','warming',now()-interval '30 days',now()-interval '29 days',pg_temp.d(41),pg_temp.d(11)),
  (pg_temp.d(43),pg_temp.d(21),pg_temp.d(33),'doors-414-c.example','warming',now()-interval '30 days',now()-interval '29 days',pg_temp.d(41),pg_temp.d(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,warmup_status,warmup_enabled,
  warmup_started_at,warmup_health_score,provider_connection_id) values
  (pg_temp.d(51),pg_temp.d(42),pg_temp.d(21),'sender','sender@doors-414-a.example','Synthetic','Sender','Recruiter','ready',true,
    now()-interval '28 days',99,pg_temp.d(41)),
  (pg_temp.d(52),pg_temp.d(42),pg_temp.d(21),'second','second@doors-414-a.example','Synthetic','Second','Recruiter','ready',true,
    now()-interval '28 days',99,pg_temp.d(41)),
  (pg_temp.d(53),pg_temp.d(43),pg_temp.d(21),'scoped','scoped@doors-414-c.example','Synthetic','Scoped','Recruiter','ready',true,
    now()-interval '28 days',99,pg_temp.d(41));
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.d(61),pg_temp.d(21),pg_temp.d(31),pg_temp.d(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
values(pg_temp.d(71),pg_temp.d(61),pg_temp.d(21),1,1,pg_temp.d(11),'cpl_edited',pg_catalog.repeat('a',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values
  (pg_temp.d(71),1,0,'Synthetic subject','<p>Synthetic copy.</p>','[]'),(pg_temp.d(71),2,4,null,'<p>Synthetic follow-up.</p>','[]');
update app.campaigns set current_version_id=pg_temp.d(71),client_reviewed_version_id=pg_temp.d(71),client_reviewed_by_member_id=pg_temp.d(11),
  client_reviewed_at=now(),status='launched',launched_at=now(),launched_version_id=pg_temp.d(71)
where id=pg_temp.d(61);
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,send_time_zone,window_start_at,window_end_at,
  total_allowance,ramp_day,sent_count)
values(pg_temp.d(21),pg_temp.d(51),current_date,pg_temp.snapshot(),'UTC',now()-interval '1 hour',now()+interval '4 hours',10,1,0);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
values(pg_temp.d(81),pg_temp.d(41),'campaign','provider_campaign',pg_temp.d(91),'ext-campaign-414','{}',now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id,provider_mapping_id,launch_state,
  serialized_version_id,serialized_at,desired_generation,desired_state,observed_generation,observed_state)
values(pg_temp.d(91),pg_temp.d(61),pg_temp.d(31),pg_temp.d(21),pg_temp.d(51),pg_temp.d(41),pg_temp.d(81),'live',pg_temp.d(71),now(),1,'active',1,'active');
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,
  request_hash,inputs_json,ledger_day,settled_at)
values(pg_temp.d(92),pg_temp.d(91),pg_temp.d(61),pg_temp.d(31),pg_temp.d(21),'authorize_day','verify_day','done',1,pg_catalog.repeat('c',64),
  '{"schemaVersion":1}',current_date,now());
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,
  request_hash,inputs_json,settled_at)
values(pg_temp.d(93),pg_temp.d(91),pg_temp.d(61),pg_temp.d(31),pg_temp.d(21),'resume','serialise','done',1,pg_catalog.repeat('e',64),
  '{"schemaVersion":1}',now());
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,transition_id,source_version_id,payload_hash,
  step_mapping_json,desired_generation,requested_at,acknowledged_at)
values(pg_temp.d(94),pg_temp.d(91),pg_temp.d(61),pg_temp.d(93),pg_temp.d(71),pg_catalog.repeat('1',64),'[]',1,now(),now());
update app.provider_campaigns set authorization_state='confirmed',authorized_ledger_day=current_date,authorized_transition_id=pg_temp.d(92),
  confirmed_daily_limit=10,authorization_confirmed_at=now(),
  confirmed_window_start_at=(select window_start_at from app.mailbox_send_ledger where sending_inbox_id=pg_temp.d(51) and policy_day=current_date),
  confirmed_window_end_at=(select window_end_at from app.mailbox_send_ledger where sending_inbox_id=pg_temp.d(51) and policy_day=current_date)
where id=pg_temp.d(91);

set local role provena_release_operator;
insert into results values('evidence',private.record_sending_release_capability_evidence(pg_temp.d(41),'workspace-414','sha256:'||pg_catalog.repeat('b',64),
  array['all_step_and_carry_over_counting','counter_reset_time_zone','reopen_unfinished_positions','same_day_counter_preservation',
    'seven_zero_day_restart','stale_control_fencing','unattended_window_expiry'],
  clock_timestamp(),clock_timestamp()+interval '7 days','sha256:'||pg_catalog.repeat('a',64),pg_temp.d(11),pg_temp.d(12)));
insert into results select 'authorization',private.authorize_sending_release((value->>'evidenceId')::uuid,pg_temp.d(11),
  'Synthetic door authority.',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '2 days',pg_temp.d(13),pg_temp.d(14))
from results where name='evidence';
set local role provena_migrator;

-- Role 31's candidates, each with a verified personal address and a usable
-- first name except 1008 and 1009:
--   1001 conflicts with nobody;
--   1002 shares an address, written in another form, with 1102, whom Role 32
--        contacted;
--   1003 is in Role 32's live email sequence;
--   1004 is in Role 33's sequence, stopped without proof it never sent;
--   1005's profile URL, in another form, is the one Role 32's live LinkedIn
--        enrollment of 1105 targets;
--   1006 is suppressed and was contacted by Role 32;
--   1007 is not queued and is in Role 32's live email sequence;
--   1008 was contacted by Role 32 and has an unusable first name;
--   1009 has an unusable first name only.
insert into candidates(person) select person from pg_catalog.generate_series(1001,1009) person;
insert into app.people(id,first_name,last_name,full_name)
select pg_temp.d(person),case when person in (1008,1009) then 'A' else 'Synthetic' end,'Person '||person,'Synthetic Person '||person
from pg_catalog.generate_series(1001,1009) person
union all values(pg_temp.d(1102),'Synthetic','Contacted','Synthetic Contacted'),(pg_temp.d(1105),'Synthetic','Profile','Synthetic Profile');
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
select pg_temp.d(2000+person),pg_temp.d(person),'email','personal',('candidate'||person||'@example.test')::extensions.citext,
  ('candidate'||person||'@example.test')::extensions.citext,'verified',now(),now(),now()
from pg_catalog.generate_series(1001,1009) person;
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,first_seen_at,last_seen_at)
values(pg_temp.d(2102),pg_temp.d(1102),'email','personal','Candidate1002+old@Example.test',private.normalize_email('Candidate1002+old@Example.test'),now(),now());
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.d(1005),'linkedin_url','http://LinkedIn.com/in/Doors-414-Profile?trk=public_profile','linkedin.com/in/doors-414-profile',true,now(),now());
update candidates fixture set candidacy_id=opened.candidacy_id from(
  select fixture.person,result.candidacy_id from candidates fixture
  cross join lateral private.open_candidacy(pg_temp.d(31),pg_temp.d(fixture.person),'system',null,null,null,null,'doors414',null,now(),null,null) result
) opened where fixture.person=opened.person;
select transitioned.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',
  pg_temp.d(11),null,null,null,'review_action',null,null,null,now(),null,null,null) transitioned;
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash,excluded_json)
values(pg_temp.d(95),pg_temp.d(61),pg_temp.d(71),pg_temp.d(11),'doors414-publish',now(),pg_catalog.repeat('e',64),'{"schemaVersion":1,"excluded":[]}');
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,
  selected_contact_method_id,published_at)
select pg_temp.d(3000+person),pg_temp.d(61),pg_temp.d(71),pg_temp.d(95),candidacy_id,pg_temp.d(31),pg_temp.d(person),
  case when person=1007 then 'pending_enrichment' else 'email_eligible' end::app.campaign_member_status,pg_temp.d(2000+person),
  now()-interval '1 hour'+person*interval '1 second'
from candidates;
select transitioned.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',
  pg_temp.d(11),null,null,null,'campaign_membership',pg_temp.d(3000+fixture.person),null,null,now(),null,null,null) transitioned;
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id)
values(pg_temp.d(96),pg_temp.d(21),pg_temp.d(1006),'client_dnc','cpl_manual',true,'member',pg_temp.d(11));

-- Other Roles' work as their owners left it. The doors that create it are not
-- under test, so it is written with triggers off.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.d(62),pg_temp.d(21),pg_temp.d(32),pg_temp.d(11)),(pg_temp.d(63),pg_temp.d(21),pg_temp.d(33),pg_temp.d(11));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at)
select pg_temp.d(4000+person),pg_temp.d(campaign),pg_temp.d(campaign+10),pg_temp.d(99),pg_temp.d(4500+person),pg_temp.d(campaign-30),pg_temp.d(person),
  'enrolled',now()
from (values(1003,62),(1004,63),(1007,62),(1105,62)) people(person,campaign);
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,
  provider_connection_id,idempotency_key,company_id,sending_inbox_id,completed_at,stop_reason)
select pg_temp.d(5000+person),pg_temp.d(4000+person),pg_temp.d(campaign+10),pg_temp.d(4500+person),pg_temp.d(person),'email',pg_temp.d(2000+person),
  status::app.sequence_status,pg_temp.d(41),'doors414-'||person,pg_temp.d(21),pg_temp.d(campaign-10),
  case when status='stopped' then now() end,case when status='stopped' then 'manual' end
from (values(1003,62,'active'),(1004,63,'stopped'),(1007,62,'active')) people(person,campaign,status);
insert into app.sequence_enrollments(id,campaign_membership_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,
  linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,
  linkedin_first_eligible_at,linkedin_queue_entered_at)
values(pg_temp.d(6105),pg_temp.d(5105),pg_temp.d(5605),pg_temp.d(1105),'linkedin','active',pg_temp.d(41),'doors414-1105',pg_temp.d(21),
  pg_temp.d(7105),pg_temp.d(7205),pg_temp.d(7305),pg_temp.d(7405),'{}','https://www.linkedin.com/in/doors-414-profile/',now(),now());
insert into app.outreach_contact_history(id,company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
select pg_temp.d(8000+person),pg_temp.d(21),pg_temp.d(person),pg_temp.d(32),'email','message',pg_temp.d(8500+person),now()-interval '1 day'
from (values(1102),(1006),(1008)) people(person);
insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
select history.id,identifier.kind,identifier.normalized_value from app.outreach_contact_history history
cross join lateral private.person_contact_identifiers(history.person_id) identifier where history.company_id=pg_temp.d(21);
reset role;
set local session_replication_role = origin;

-- The release through its real door, with the per-person policy read first.
set local role provena_migrator;
update candidates set policy=private.outreach_conflict_reason(pg_temp.d(21),pg_temp.d(person),pg_temp.d(31));
set local role provena_worker;
select pg_temp.measure('release',$sql$
  select pg_catalog.jsonb_build_object('outcome',released.outcome,'batchId',released.batch_id,'count',released.released_count,
    'excluded',released.excluded_json->'excluded')
  from private.release_members('41400000-0000-4000-8000-000000000051','41400000-0000-4000-8000-000000000091',
    array(select pg_temp.d(3000+person) from candidates order by person),'41400000-0000-4000-8000-000000000901','doors414-slot',
    '41400000-0000-4000-8000-000000000902') released
$sql$);
reset role;

select is((select pg_catalog.jsonb_build_object('outcome',result->>'outcome','count',(result->>'count')::integer) from door_calls where label='release'),
  '{"outcome":"released","count":1}'::jsonb,'the release admits the one candidate nobody else owns');
select is((select pg_catalog.jsonb_object_agg(fixture.person::text,coalesce(excluded.value->>'reason','released'))
  from candidates fixture
  left join pg_catalog.jsonb_array_elements((select result->'excluded' from door_calls where label='release')) excluded
    on (excluded.value->>'membershipId')::uuid=pg_temp.d(3000+fixture.person)),
  '{"1001":"released","1002":"prior_role_contact","1003":"concurrent_outreach","1004":"outcome_uncertain","1005":"concurrent_outreach",
    "1006":"suppressed","1007":"not_queued","1008":"prior_role_contact","1009":"first_name_unusable"}'::jsonb,
  'each candidate is excluded in the shipped order: suppression, queue state, outreach policy, then first name');
select is((select pg_catalog.count(*)::integer from candidates fixture
  left join pg_catalog.jsonb_array_elements((select result->'excluded' from door_calls where label='release')) excluded
    on (excluded.value->>'membershipId')::uuid=pg_temp.d(3000+fixture.person)
  where fixture.person not in (1006,1007) and case when fixture.policy is null
    then excluded.value->>'reason' in ('prior_role_contact','concurrent_outreach','outcome_uncertain')
    else excluded.value->>'reason' is distinct from fixture.policy end),0,
  'where the outreach policy decides, every candidate gets exactly the per-person form''s answer for that candidate');
select is((select pg_catalog.array_agg(distinct coalesce(policy,'none') order by coalesce(policy,'none')) from candidates),
  array['concurrent_outreach','none','outcome_uncertain','prior_role_contact'],'the candidates cover every policy code and no conflict');
select is((select array[sets,singles] from door_calls where label='release'),array[1,0]::bigint[],
  'the release makes one set evaluation for all nine candidates and none per person');

-- A policy that cannot be read refuses the request closed and releases
-- nothing, as when it was read per candidate. Only this rolled-back test swaps
-- the shipped set form, and puts it back from its own definition.
set local role provena_migrator;
create temporary table shipped_policy as
select pg_catalog.pg_get_functiondef('private.outreach_conflict_reasons(uuid,uuid,uuid[])'::regprocedure) as definition;
create or replace function private.outreach_conflict_reasons(p_company_id uuid,p_role_id uuid,p_person_ids uuid[])
returns table(person_id uuid,reason text) language plpgsql stable security definer set search_path = '' as $fn$
begin
  raise exception 'Synthetic outreach policy failure';
end
$fn$;
set local role provena_worker;
insert into results select 'unreadable policy',pg_catalog.jsonb_build_object('outcome',released.outcome,'batchId',released.batch_id)
from private.release_members(pg_temp.d(51),pg_temp.d(91),array[pg_temp.d(4009)],pg_temp.d(905),'doors414-unreadable',pg_temp.d(906)) released;
set local role provena_migrator;
do $restore$ begin execute (select definition from shipped_policy); end $restore$;
reset role;
select is((select value||pg_catalog.jsonb_build_object('membership',membership.status,'blockedReason',membership.blocked_reason)
    from results cross join app.campaign_memberships membership where results.name='unreadable policy' and membership.id=pg_temp.d(4009)),
  '{"outcome":"send_check_unavailable","batchId":null,"membership":"blocked","blockedReason":"send_check_unavailable"}'::jsonb,
  'a failed policy read blocks the request as send_check_unavailable and writes no batch');

-- The same Company at the size whose activations outran the worker's statement
-- timeout, in the shape production writes it: 524 enrollments, 500 of them
-- live; 3,556 contact-history rows for Roles 32 and 33 over 1,778 people, each
-- with the identity keys record_outreach_contact freezes; and 1,668 sent
-- messages. 500 more Role 31 candidates wait for release, as many as the
-- worker passes in one call; 11001 shares an address with 20001, whom another
-- Role contacted. The live enrollments are on mailbox 52, so their scheduled
-- steps leave mailbox 51 room to release into.
set local role provena_migrator;
insert into app.people(id,first_name,last_name,full_name)
select pg_temp.d(person),'Synthetic','String '||person,'Synthetic String '||person
from (select pg_catalog.generate_series(10001,10500) union all select pg_catalog.generate_series(11001,11500)
  union all select pg_catalog.generate_series(20001,21778)) people(person);
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
select pg_temp.d(person+500000),pg_temp.d(person),'email','personal',('string'||person||'@example.test')::extensions.citext,
  ('string'||person||'@example.test')::extensions.citext,'verified',now(),now(),now()
from (select pg_catalog.generate_series(10001,10500) union all select pg_catalog.generate_series(11001,11500)
  union all select pg_catalog.generate_series(20001,21778)) people(person);
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,first_seen_at,last_seen_at)
values(pg_temp.d(620001),pg_temp.d(20001),'email','personal','String11001@Example.test',private.normalize_email('String11001@Example.test'),now(),now());
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
select pg_temp.d(person),'linkedin_url','https://www.linkedin.com/in/doors-414-string-'||person||'/','linkedin.com/in/doors-414-string-'||person,true,now(),now()
from (select pg_catalog.generate_series(10001,10500) union all select pg_catalog.generate_series(11001,11500)
  union all select pg_catalog.generate_series(20001,21778)) people(person);
create temporary table string_candidates(person integer primary key,candidacy_id uuid);
grant select,insert,update on string_candidates to provena_migrator,provena_worker;
insert into string_candidates(person) select pg_catalog.generate_series(11001,11500);
update string_candidates fixture set candidacy_id=opened.candidacy_id from(
  select fixture.person,result.candidacy_id from string_candidates fixture
  cross join lateral private.open_candidacy(pg_temp.d(31),pg_temp.d(fixture.person),'system',null,null,null,null,'doors414',null,now(),null,null) result
) opened where fixture.person=opened.person;
select pg_catalog.count(transitioned.outcome) from string_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,
  'cpl_approved','member',pg_temp.d(11),null,null,null,'review_action',null,null,null,now(),null,null,null) transitioned;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,
  selected_contact_method_id,published_at)
select pg_temp.d(person+200000),pg_temp.d(61),pg_temp.d(71),pg_temp.d(95),candidacy_id,pg_temp.d(31),pg_temp.d(person),'email_eligible',
  pg_temp.d(person+500000),now()-interval '30 minutes'+(person-11000)*interval '1 second'
from string_candidates;
select pg_catalog.count(transitioned.outcome) from string_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,
  'published','member',pg_temp.d(11),null,null,null,'campaign_membership',pg_temp.d(fixture.person+200000),null,null,now(),null,null,null) transitioned;
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at)
select pg_temp.d(person+200000),pg_temp.d(campaign),pg_temp.d(campaign+10),pg_temp.d(99),pg_temp.d(person+300000),pg_temp.d(campaign-30),pg_temp.d(person),
  'enrolled',now()
from (select person,61 from pg_catalog.generate_series(10001,10500) person
  union all select person,62 from pg_catalog.generate_series(20001,20019) person) people(person,campaign);
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,
  provider_connection_id,idempotency_key,company_id,sending_inbox_id,completed_at)
select pg_temp.d(person+100000),pg_temp.d(person+200000),pg_temp.d(campaign+10),pg_temp.d(person+300000),pg_temp.d(person),'email',pg_temp.d(person+500000),
  status::app.sequence_status,pg_temp.d(41),'doors414-'||person,pg_temp.d(21),pg_temp.d(case campaign when 61 then 52 else 53 end),
  case when status='completed_no_response' then now() end
from (select person,61,'active' from pg_catalog.generate_series(10001,10500) person
  union all select person,62,'completed_no_response' from pg_catalog.generate_series(20001,20019) person) people(person,campaign,status);
insert into app.outreach_contact_history(id,company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
select pg_temp.d(person+offset_value),pg_temp.d(21),pg_temp.d(person),pg_temp.d(role),'email','message',pg_temp.d(person+offset_value+100000),
  now()-interval '3 days'
from pg_catalog.generate_series(20001,21778) person cross join (values(30000,32),(60000,33)) roles(offset_value,role);
insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
select history.id,identifier.kind,identifier.normalized_value from app.outreach_contact_history history
cross join lateral private.person_contact_identifiers(history.person_id) identifier
where history.company_id=pg_temp.d(21) and history.person_id in (select pg_temp.d(person) from pg_catalog.generate_series(20001,21778) person);
insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,body_text,
  provider_connection_id,delivery_status,occurred_at,sent_at)
select pg_temp.d(400000+n),pg_temp.d(21),pg_temp.d(32),pg_temp.d(410000+n),pg_temp.d(20000+n),'email','outbound','system','Synthetic',
  pg_temp.d(41),'sent',now()-interval '2 days',now()-interval '2 days'
from pg_catalog.generate_series(1,1668) n;
analyze app.people,app.sequence_enrollments,app.campaign_memberships,app.outreach_contact_history,app.outreach_contact_identity_keys,
  app.person_identifiers,app.contact_methods,app.messages;
reset role;
set local session_replication_role = origin;

select is(pg_catalog.jsonb_build_object(
    'enrollments',(select pg_catalog.count(*) from app.sequence_enrollments where company_id=pg_temp.d(21)),
    'live',(select pg_catalog.count(*) from app.sequence_enrollments where company_id=pg_temp.d(21) and status in ('pending','active','paused','stopping')),
    'history',(select pg_catalog.count(*) from app.outreach_contact_history where company_id=pg_temp.d(21)),
    'unkeyedHistory',(select pg_catalog.count(*) from app.outreach_contact_history history where history.company_id=pg_temp.d(21)
      and not exists(select 1 from app.outreach_contact_identity_keys frozen where frozen.contact_history_id=history.id)),
    'messages',(select pg_catalog.count(*) from app.messages where company_id=pg_temp.d(21)),
    'candidates',(select pg_catalog.count(*) from app.campaign_memberships where campaign_id=pg_temp.d(61) and status='email_eligible')),
  '{"enrollments":524,"live":504,"history":3559,"unkeyedHistory":0,"messages":1668,"candidates":505}'::jsonb,
  'the Company has the production volumes, and every contact-history row carries its frozen identity keys');

set local role provena_worker;
select pg_temp.measure('release 500',$sql$
  select pg_catalog.jsonb_build_object('outcome',released.outcome,'count',released.released_count,
    'conflicts',(select pg_catalog.jsonb_object_agg(excluded.value->>'membershipId',excluded.value->>'reason')
      from pg_catalog.jsonb_array_elements(released.excluded_json->'excluded') excluded
      where excluded.value->>'reason'<>'deferred_no_capacity'))
  from private.release_members('41400000-0000-4000-8000-000000000051','41400000-0000-4000-8000-000000000091',
    array(select pg_temp.d(person+200000) from string_candidates order by person),'41400000-0000-4000-8000-000000000903','doors414-string',
    '41400000-0000-4000-8000-000000000904') released
$sql$);
reset role;

-- A prepared batch of the 500 live recipients on mailbox 51 and the leads
-- control the worker has claimed for it; and a scoped grant whose activation
-- would reach 1102, whom Role 32 contacted, through Role 33's live sequence.
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,provider_campaign_id,sending_inbox_id,ledger_day,
  run_id,slot_key,request_hash,serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,frozen_member_count,excluded_json,
  state,correlation_id)
select pg_temp.d(9001),company_id,role_id,campaign_id,campaign_version_id,provider_campaign_id,sending_inbox_id,ledger_day,
  pg_temp.d(9002),'doors414-batch',request_hash,serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,500,
  '{"schemaVersion":1,"excluded":[]}','prepared',pg_temp.d(9003)
from app.send_release_batches where id=(select (result->>'batchId')::uuid from door_calls where label='release');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,sequence_enrollment_id,campaign_membership_id,candidacy_id,
  person_id,contact_method_id,normalized_email,outcome)
select pg_temp.d(9001),pg_temp.d(51),pg_temp.d(person+100000),pg_temp.d(person+200000),pg_temp.d(person+300000),pg_temp.d(person),
  pg_temp.d(person+500000),'string'||person||'@example.test','not_observed'
from pg_catalog.generate_series(10001,10500) person;
update app.provider_campaigns set owner_claim_token=pg_temp.d(9101),owner_claim_generation=1,owner_lease_expires_at=clock_timestamp()+interval '10 minutes',
  next_control_ordinal=2
where id=pg_temp.d(91);
insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,
  desired_generation,claim_token,claim_generation,lease_expires_at,state)
values(pg_temp.d(9100),pg_temp.d(91),1,'send_release_batch',pg_temp.d(9001),'leads_add',pg_catalog.repeat('5',64),1,pg_temp.d(9101),1,
  clock_timestamp()+interval '10 minutes','claimed');
insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at,claim_token,claim_generation)
values('provider_effect:instantly','v1|instantly_leads_add|'||pg_temp.d(9001),'v1|instantly_leads_add|'||pg_temp.d(9001),'processing',
  clock_timestamp(),clock_timestamp()+interval '30 days',pg_temp.d(9102),1);
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
values(pg_temp.d(73),pg_temp.d(63),pg_temp.d(21),1,1,pg_temp.d(11),'cpl_edited',pg_catalog.repeat('3',64));
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id)
values(pg_temp.d(97),pg_temp.d(63),pg_temp.d(33),pg_temp.d(21),pg_temp.d(53),pg_temp.d(41));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,
  request_hash,inputs_json,ledger_day)
values(pg_temp.d(98),pg_temp.d(97),pg_temp.d(63),pg_temp.d(33),pg_temp.d(21),'authorize_day','activate','running',1,pg_catalog.repeat('6',64),
  '{}',current_date);
insert into app.scoped_sending_grants(id,campaign_id,sending_inbox_id,provider_campaign_id,provider_connection_id,source_version_id,
  source_generation,provider_workspace_key,provider_credential_sha256,payload_sha256,policy_snapshot,member_count,lifetime_liability_limit,
  valid_from,valid_until,approved_by_member_id,idempotency_key,request_sha256,correlation_id)
values(pg_temp.d(9200),pg_temp.d(63),pg_temp.d(53),pg_temp.d(97),pg_temp.d(41),pg_temp.d(73),1,'workspace-414','sha256:'||pg_catalog.repeat('b',64),
  pg_catalog.repeat('7',64),'{}',1,3,now()-interval '1 hour',now()+interval '1 day',pg_temp.d(11),pg_temp.d(9201),pg_catalog.repeat('8',64),pg_temp.d(9202));
insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,
  desired_generation,claim_token,claim_generation,lease_expires_at,state)
values(pg_temp.d(9210),pg_temp.d(97),1,'provider_campaign_transition',pg_temp.d(98),'activate',pg_catalog.repeat('9',64),1,pg_temp.d(9211),1,
  clock_timestamp()+interval '10 minutes','claimed');
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at)
values(pg_temp.d(9220),pg_temp.d(63),pg_temp.d(73),pg_temp.d(99),pg_temp.d(9221),pg_temp.d(33),pg_temp.d(1102),'enrolled',now());
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,
  provider_connection_id,idempotency_key,company_id,sending_inbox_id)
values(pg_temp.d(9222),pg_temp.d(9220),pg_temp.d(73),pg_temp.d(9221),pg_temp.d(1102),'email',pg_temp.d(2102),'active',pg_temp.d(41),
  'doors414-scoped',pg_temp.d(21),pg_temp.d(53));
reset role;
set local session_replication_role = origin;

-- The incident's shape: the campaign's provider campaign on mailbox 52, where
-- its live email enrollments are the 500 from 10001, on a confirmed day not yet
-- activated, and the activation the worker has claimed for it. As the day lane
-- leaves it, the day's pending authorize_day transition is both the confirmed
-- authority and the activation's subject; the door's own day recheck moves it
-- to running. The ledger day is today in the shipped sending policy's time
-- zone, which that recheck reads.
set local role provena_migrator;
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
values(pg_temp.d(9401),pg_temp.d(41),'campaign','provider_campaign',pg_temp.d(9400),'ext-campaign-414-activation','{}',now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id,provider_mapping_id,launch_state,
  serialized_version_id,serialized_at,desired_generation,desired_state,observed_generation,observed_state)
values(pg_temp.d(9400),pg_temp.d(61),pg_temp.d(31),pg_temp.d(21),pg_temp.d(52),pg_temp.d(41),pg_temp.d(9401),'live',pg_temp.d(71),now(),1,'active',
  1,'inactive');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,send_time_zone,window_start_at,window_end_at,
  total_allowance,ramp_day,projected_followup_count,released_count,sent_count,carried_over_count,bounced_count,complained_count)
select pg_temp.d(21),pg_temp.d(52),(pg_catalog.clock_timestamp() at time zone policy.send_time_zone)::date,
  pg_catalog.jsonb_set(pg_temp.snapshot(),'{dayPolicy,timeZone}',pg_catalog.to_jsonb(policy.send_time_zone)),policy.send_time_zone,
  now()-interval '1 hour',now()+interval '4 hours',10,1,0,0,0,0,0,0
from app.sending_policy policy where policy.id;
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,
  request_hash,inputs_json,ledger_day)
select pg_temp.d(9402),pg_temp.d(9400),pg_temp.d(61),pg_temp.d(31),pg_temp.d(21),'authorize_day','configure_day','pending',1,
  pg_catalog.repeat('d',64),'{"schemaVersion":1}',ledger.policy_day
from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=pg_temp.d(52);
update app.provider_campaigns provider set authorization_state='confirmed',authorized_ledger_day=ledger.policy_day,
  authorized_transition_id=pg_temp.d(9402),confirmed_daily_limit=ledger.total_allowance,authorization_confirmed_at=now(),
  confirmed_window_start_at=ledger.window_start_at,confirmed_window_end_at=ledger.window_end_at
from app.mailbox_send_ledger ledger where provider.id=pg_temp.d(9400) and ledger.sending_inbox_id=pg_temp.d(52);
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.provider_campaigns set owner_claim_token=pg_temp.d(9411),owner_claim_generation=1,
  owner_lease_expires_at=clock_timestamp()+interval '10 minutes',next_control_ordinal=2
where id=pg_temp.d(9400);
insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,
  desired_generation,claim_token,claim_generation,lease_expires_at,state)
values(pg_temp.d(9410),pg_temp.d(9400),1,'provider_campaign_transition',pg_temp.d(9402),'activate',pg_catalog.repeat('4',64),1,pg_temp.d(9411),1,
  clock_timestamp()+interval '10 minutes','claimed');
insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at,claim_token,claim_generation)
values('provider_effect:instantly','v1|instantly_campaign_activate|'||pg_temp.d(9402),'v1|instantly_campaign_activate|'||pg_temp.d(9402),
  'processing',clock_timestamp(),clock_timestamp()+interval '30 days',pg_temp.d(9412),1);
reset role;
set local session_replication_role = origin;

-- No recipient conflicts: the recheck clears the batch, and the admission door
-- crosses both of its checks to admit the leads and the activation.
set local role provena_worker;
select pg_temp.measure('recheck clear',$sql$
  select pg_catalog.to_jsonb(private.recheck_release_before_send('41400000-0000-4000-8000-000000009001'))
$sql$);
select pg_temp.measure('admit leads',$sql$
  select private.admit_sending_release_effect('41400000-0000-4000-8000-000000009100','41400000-0000-4000-8000-000000009101',1,
    '41400000-0000-4000-8000-000000009102',1,'sha256:'||pg_catalog.repeat('b',64),'41400000-0000-4000-8000-000000009103')
$sql$);
select pg_temp.measure('activate clear',$sql$
  select private.admit_sending_release_effect('41400000-0000-4000-8000-000000009410','41400000-0000-4000-8000-000000009411',1,
    '41400000-0000-4000-8000-000000009412',1,'sha256:'||pg_catalog.repeat('b',64),'41400000-0000-4000-8000-000000009413')
$sql$);
reset role;

-- Another Role contacts recipient 10001, as record_outreach_contact writes it.
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.outreach_contact_history(id,company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
values(pg_temp.d(9300),pg_temp.d(21),pg_temp.d(10001),pg_temp.d(32),'email','message',pg_temp.d(9301),now());
insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
select pg_temp.d(9300),identifier.kind,identifier.normalized_value from private.person_contact_identifiers(pg_temp.d(10001)) identifier;
reset role;
set local session_replication_role = origin;

set local role provena_worker;
select pg_temp.measure('recheck denied',$sql$
  select pg_catalog.to_jsonb(private.recheck_release_before_send('41400000-0000-4000-8000-000000009001'))
$sql$);
select pg_temp.measure('admit denied',$sql$
  select private.admit_sending_release_effect('41400000-0000-4000-8000-000000009100','41400000-0000-4000-8000-000000009101',1,
    '41400000-0000-4000-8000-000000009102',1,'sha256:'||pg_catalog.repeat('b',64),'41400000-0000-4000-8000-000000009104')
$sql$);
select pg_temp.measure('activate denied',$sql$
  select private.admit_sending_release_effect('41400000-0000-4000-8000-000000009410','41400000-0000-4000-8000-000000009411',1,
    '41400000-0000-4000-8000-000000009412',1,'sha256:'||pg_catalog.repeat('b',64),'41400000-0000-4000-8000-000000009414')
$sql$);
select pg_temp.measure('scoped denied',$sql$
  select private.admit_scoped_sending_control('41400000-0000-4000-8000-000000009200','41400000-0000-4000-8000-000000009210',
    '41400000-0000-4000-8000-000000009211',1,'41400000-0000-4000-8000-000000009212',1,'sha256:'||pg_catalog.repeat('b',64),
    '41400000-0000-4000-8000-000000009213')
$sql$);
reset role;

select is((select pg_catalog.jsonb_build_object('outcome',result->>'outcome','conflicts',result->'conflicts')
    from door_calls where label='release 500'),
  pg_catalog.jsonb_build_object('outcome','released','conflicts',pg_catalog.jsonb_build_object(pg_temp.d(211001)::text,'prior_role_contact')),
  'at that size the release still excludes the one candidate another Role contacted, and only that one');
select ok((select (result->>'count')::integer between 1 and 9 from door_calls where label='release 500'),
  'and releases the oldest of the rest into the day''s remaining room');
select is((select pg_catalog.jsonb_object_agg(label,pg_catalog.jsonb_build_object('outcome',coalesce(result->>'outcome',result#>>'{}'),
    'reason',result->>'reason')) from door_calls where label in ('recheck clear','admit leads','recheck denied','admit denied','scoped denied')),
  '{"recheck clear":{"outcome":"clear","reason":null},"admit leads":{"outcome":"admitted","reason":null},
    "recheck denied":{"outcome":"prior_role_contact","reason":null},"admit denied":{"outcome":"denied","reason":"prior_role_contact"},
    "scoped denied":{"outcome":"denied","reason":"prior_role_contact"}}'::jsonb,
  'the recheck and both admission doors pass a clear batch and refuse a recipient another Role contacted, naming the code');
select is((select pg_catalog.count(*)::integer from app.sending_release_effect_admissions where control_request_id=pg_temp.d(9100))
    +(select pg_catalog.count(*)::integer from app.scoped_sending_effect_admissions where control_request_id=pg_temp.d(9210)),1,
  'a refused admission records nothing: only the clear call admitted its leads');
select is((select pg_catalog.count(*)::integer from app.provider_campaign_control_requests control
    join app.provider_campaigns provider on provider.id=control.provider_campaign_id
    join app.campaign_memberships membership on membership.campaign_id=provider.campaign_id
    join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id
      and enrollment.channel='email' and enrollment.sending_inbox_id=provider.sending_inbox_id
      and enrollment.status in ('pending','active','paused','stopping')
    where control.id=pg_temp.d(9410)),500,
  'the claimed activation''s scope is the 500 live email enrollments of its campaign on its mailbox');
select is((select pg_catalog.jsonb_object_agg(label,pg_catalog.jsonb_build_object('outcome',result->>'outcome','reason',result->>'reason'))
    from door_calls where label in ('activate clear','activate denied')),
  '{"activate clear":{"outcome":"admitted","reason":null},"activate denied":{"outcome":"denied","reason":"prior_role_contact"}}'::jsonb,
  'the worker''s admission door admits that activation while no recipient conflicts and refuses it, naming the code, once another Role contacts one');
select is((select pg_catalog.array_agg(admission.effect_kind) from app.sending_release_effect_admissions admission
    where admission.control_request_id=pg_temp.d(9410)),array['campaign_activate'],
  'the activation records its one admission from the clear call and nothing from the refused one');
select is((select pg_catalog.jsonb_object_agg(label,array[sets,singles]) from door_calls where label<>'release'),
  '{"release 500":[1,0],"recheck clear":[1,0],"admit leads":[2,0],"activate clear":[2,0],"recheck denied":[1,0],"admit denied":[1,0],
    "activate denied":[1,0],"scoped denied":[1,0]}'::jsonb,
  'each door makes one set evaluation per check it reaches, two for an admission that crosses both, and none per person');
-- Backstops against the worker's 60-second statement timeout. The structural
-- counts above are the guard; these bound a regression the counts miss, with
-- room for a slower runner: a quarter of the timeout per check, half for an
-- admission that crosses both. The release, the first check after the bulk
-- load, is the slowest, at about 3.5 seconds locally; an admission that crosses
-- both checks, the leads' or the activation's, takes about 3, and the refused
-- activation about 2.
select cmp_ok((select pg_catalog.max(elapsed) from door_calls where sets=1),'<',interval '15 seconds',
  'each door call that reaches one check, the refused 500-recipient activation among them, finishes well inside the worker''s statement timeout');
select cmp_ok((select pg_catalog.max(elapsed) from door_calls where sets=2),'<',interval '30 seconds',
  'each admission that crosses both checks, of the 500-recipient leads or activation, finishes well inside the worker''s statement timeout');

select * from finish();
rollback;
