-- Retained provider HTML resolves a sequence slot without weakening identity or copy checks.
begin;
select plan(35);
grant usage on schema extensions to provena_release_operator;
grant provena_web, provena_worker, provena_backup, provena_release_operator to postgres with inherit false, set true;

create function pg_temp.s24(n integer) returns uuid language sql immutable as $fn$
  select ('66000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s24(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s24(11),pg_temp.s24(1),'snd24-member@example.test','SND24 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s24(21),'SND24 Company','snd24-company','UTC',pg_temp.s24(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s24(31),pg_temp.s24(21),'SND24 Role','active','UTC',pg_temp.s24(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s24(51),'instantly','global','global','Synthetic Instantly','connected',
    '{"preserved":{"owner":"probe"}}','{}',now(),pg_temp.s24(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provider_connection_id,created_by_member_id) values
  (pg_temp.s24(41),pg_temp.s24(21),pg_temp.s24(31),'example.test'::extensions.citext,
    'warming',now()-interval '30 days',pg_temp.s24(51),pg_temp.s24(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at,
    warmup_started_at) values
  (pg_temp.s24(61),pg_temp.s24(41),pg_temp.s24(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s24(51),'2026-08-02T00:00:00Z','2026-08-03T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s24(71),pg_temp.s24(21),pg_temp.s24(31),pg_temp.s24(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
    internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s24(82),pg_temp.s24(51),'campaign','provider_campaign',pg_temp.s24(81),
    pg_temp.s24(91)::text,'{}','2026-08-01T00:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,provider_mapping_id,launch_state,desired_state,
    desired_generation,created_at) values
  (pg_temp.s24(81),pg_temp.s24(71),pg_temp.s24(31),pg_temp.s24(21),pg_temp.s24(61),
    pg_temp.s24(51),pg_temp.s24(82),'created','inactive',1,'2026-08-03T00:00:00Z');

-- One fully scoped provisional send. The immutable serialization carries the
-- exact provider payload; the release member carries the recipient merge value.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s24(101),pg_temp.s24(71),pg_temp.s24(21),1,1,pg_temp.s24(11),
    'cpl_edited',repeat('1',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s24(102),pg_temp.s24(101),1,0,'Hello {first_name}',
    '<p>Hello {first_name}</p>','["{first_name}"]'),
  (pg_temp.s24(103),pg_temp.s24(101),2,3,null,'<p>Following up</p>','[]');
update app.campaigns set current_version_id=pg_temp.s24(101) where id=pg_temp.s24(71);
insert into app.people(id,full_name) values(pg_temp.s24(111),'Ada Synthetic');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.s24(112),pg_temp.s24(111),'personal','ada@example.test',
    'ada@example.test','verified','2026-09-10T10:00:00Z','2026-09-10T09:00:00Z',
    '2026-09-10T10:00:00Z');
select candidacy_id into temporary table s24_candidacy from private.open_candidacy(
  pg_temp.s24(31),pg_temp.s24(111),'system',null,null,null,null,'snd24_fixture',null,
  '2026-09-10T09:00:00Z',null,null);
select outcome into temporary table s24_transition from private.transition_candidate((select candidacy_id from s24_candidacy),
  'cpl_approved','member',pg_temp.s24(11),null,null,null,'review_action',null,null,
  null,'2026-09-10T09:05:00Z',null,null,null);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s24(113),pg_temp.s24(71),pg_temp.s24(101),pg_temp.s24(11),'snd24-attribution',
    '2026-09-10T09:10:00Z',private.campaign_publication_request_hash(
      array[(select candidacy_id from s24_candidacy)]));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s24(114),pg_temp.s24(71),pg_temp.s24(101),pg_temp.s24(113),
    (select candidacy_id from s24_candidacy),pg_temp.s24(31),pg_temp.s24(111),
    'email_eligible','2026-09-10T09:10:00Z',pg_temp.s24(112));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values
  (pg_temp.s24(115),pg_temp.s24(81),pg_temp.s24(71),pg_temp.s24(31),pg_temp.s24(21),
    'launch','serialise','done',1,repeat('2',64),
    jsonb_build_object('campaignVersionId',pg_temp.s24(101)),'2026-09-10T09:20:00Z');
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,
  requested_at,acknowledged_at,prepared_request_hash,pinned_source_json) values
  (pg_temp.s24(116),pg_temp.s24(81),pg_temp.s24(71),pg_temp.s24(115),pg_temp.s24(101),
    repeat('3',64),jsonb_build_array(jsonb_build_object('body','<p>Hello {{firstName}}</p>',
      'position',1,'providerDelay',3,'providerStep','0_0_0','sourceStepId',pg_temp.s24(102),
      'sourcePosition',1,'subject','Hello {{firstName}}'),jsonb_build_object('body','<p>Following up</p>',
      'position',2,'providerDelay',0,'providerStep','0_1_0','sourceStepId',pg_temp.s24(103),
      'sourcePosition',2,'subject','Hello {{firstName}}')),1,'2026-09-10T09:15:00Z',
    '2026-09-10T09:20:00Z',repeat('4',64),'{}');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count) values
  (pg_temp.s24(21),pg_temp.s24(61),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0);
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id,settled_at)
select pg_temp.s24(117),pg_temp.s24(21),pg_temp.s24(31),pg_temp.s24(71),pg_temp.s24(101),
  pg_temp.s24(81),pg_temp.s24(61),'2026-09-10',pg_temp.s24(118),'attribution',repeat('5',64),
  pg_temp.s24(116),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.s24(119),'2026-09-10T09:30:00Z'
from app.mailbox_send_ledger as ledger where ledger.sending_inbox_id=pg_temp.s24(61)
  and ledger.policy_day='2026-09-10';
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,release_batch_id,released_at,enrolled_at,idempotency_key) values
  (pg_temp.s24(120),pg_temp.s24(114),pg_temp.s24(101),
    (select candidacy_id from s24_candidacy),pg_temp.s24(111),'email',pg_temp.s24(112),
    'active',pg_temp.s24(51),pg_temp.s24(21),pg_temp.s24(61),pg_temp.s24(117),
    '2026-09-10T09:30:00Z','2026-09-10T09:30:00Z','snd24-enrollment');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,
  sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
  normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at) values
  (pg_temp.s24(117),pg_temp.s24(61),pg_temp.s24(120),pg_temp.s24(114),
    (select candidacy_id from s24_candidacy),pg_temp.s24(111),pg_temp.s24(112),
    'ada@example.test','Ada','accepted','per_item_response','lead-1',
    '2026-09-10T09:30:00Z');
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,
  person_id,provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values
  (pg_temp.s24(61),pg_temp.s24(21),'ada@example.test',pg_temp.s24(111),pg_temp.s24(81),
    pg_temp.s24(120),'lead-1','2026-09-10T09:30:00Z');
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,
  provider_connection_id,status) values
  (pg_temp.s24(121),pg_temp.s24(21),pg_temp.s24(31),(select candidacy_id from s24_candidacy),
    pg_temp.s24(71),'email',pg_temp.s24(51),'open');
insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,
  role_id,candidacy_id,campaign_id) values
  (pg_temp.s24(120),pg_temp.s24(121),pg_temp.s24(21),pg_temp.s24(31),
    (select candidacy_id from s24_candidacy),pg_temp.s24(71));


insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s24(123),pg_temp.s24(120),pg_temp.s24(101),pg_temp.s24(51),'email',
  (select candidacy_id from s24_candidacy),pg_temp.s24(102),'scheduled','2026-09-10T12:00:00Z',1);

insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s24(124),pg_temp.s24(120),pg_temp.s24(101),pg_temp.s24(51),'email',
  (select candidacy_id from s24_candidacy),pg_temp.s24(103),'scheduled','2026-09-13T12:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,company_id,
  sending_inbox_id,ledger_day,planned_send_at)
select id,sequence_enrollment_id,pg_temp.s24(21),pg_temp.s24(61),scheduled_for::date,scheduled_for
from app.sequence_step_executions where sequence_enrollment_id=pg_temp.s24(120);
set constraints all immediate;

create function pg_temp.webhook(resource text, occurred timestamptz, digest text, mailbox text default 'sender@example.test', recipient text default 'ada@example.test')
returns uuid language plpgsql as $fn$
declare inbox_id uuid:=pg_catalog.gen_random_uuid(); result_id uuid; dedupe_id uuid;
begin
  insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
  values(pg_temp.s24(51),'email_sent',digest,digest,pg_catalog.now()+interval '7 days') returning id into dedupe_id;
  insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
    payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
  values(inbox_id,pg_temp.s24(51),'instantly',dedupe_id,'email_sent','{}',digest,
    occurred,occurred,occurred,occurred+interval '30 days',pg_temp.s24(119));
  select observation_id into result_id from private.record_sending_observation(
    pg_temp.s24(51),'send','webhook',inbox_id,case when resource is null then null else 'email' end,resource,occurred,occurred,digest,
    pg_temp.s24(120),null,pg_temp.s24(119),null,pg_temp.s24(91)::text,
    mailbox,recipient,null);
  return result_id;
end
$fn$;
create function pg_temp.confirm(observation uuid)
returns text language sql as $fn$
  select outcome from private.record_send_confirmed(pg_temp.s24(120),observation,
    null,null,null,(select occurred_at from app.sending_observations where id=observation),
    (select occurred_at from app.sending_observations where id=observation),pg_temp.s24(119));
$fn$;



-- Reconstruct the old persisted shape explicitly. The current reducer cannot
-- create this pair anymore; none of its guards are disabled for the fixture.
select is((select outcome from private.recover_outbound_history_send(pg_temp.s24(51),
  'legacy-resource','legacy-rfc',pg_temp.s24(91)::text,'sender@example.test','ada@example.test',
  '2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',repeat('b',64),pg_temp.s24(119))),
  'recorded','fixture records the canonical history send through the worker door');
select id into temporary table canonical_observation from app.sending_observations where provider_resource_id='legacy-resource';
select pg_temp.webhook('legacy-resource','2026-09-10T12:00:00.482Z',repeat('a',64)) id into temporary table duplicate_observation;
insert into app.messages select (jsonb_populate_record(null::app.messages,to_jsonb(message)||jsonb_build_object(
  'id',pg_temp.s24(201),'external_message_id','legacy-resource',
  'occurred_at','2026-09-10T12:00:00.482Z','sent_at','2026-09-10T12:00:00.482Z'))).*
from app.messages message where sender_sending_inbox_id=pg_temp.s24(61);
insert into app.message_delivery_events(message_id,status,provider_connection_id,occurred_at,sending_observation_id)
values(pg_temp.s24(201),'sent',pg_temp.s24(51),'2026-09-10T12:00:00.482Z',(select id from duplicate_observation));
select private.mark_sending_observation_applied((select id from duplicate_observation),clock_timestamp());
update app.mailbox_send_ledger set sent_count=sent_count+1,
  send_time_zone=(select send_time_zone from private.current_sending_policy()),
  policy_snapshot_json=jsonb_set(policy_snapshot_json,'{dayPolicy,timeZone}',
    to_jsonb((select send_time_zone from private.current_sending_policy()))) where sending_inbox_id=pg_temp.s24(61);
select outcome into temporary table staged_evidence from private.acknowledge_sending_outbound_evidence(pg_temp.s24(51),
  'legacy-resource','legacy-rfc',pg_temp.s24(91)::text,'sender@example.test','ada@example.test','0_0_0',
  'Hello Ada',E'<p>Hello\r\n  Ada</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'unresolved',array[(select id from canonical_observation)],'execution_evidence_not_found',clock_timestamp());
create temporary table repair_args as select
  (select id from duplicate_observation) duplicate_observation_id,
  (select id from canonical_observation) canonical_observation_id,
  pg_temp.s24(201) duplicate_message_id,
  (select message_id from app.message_delivery_events where sending_observation_id=(select id from canonical_observation)) canonical_message_id,
  (select id from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s24(61)) ledger_id;
create temporary table originals as select
  (select jsonb_agg(to_jsonb(o) order by o.id) from app.sending_observations o where o.provider_resource_id='legacy-resource') observations,
  (select jsonb_agg(to_jsonb(m) order by m.id) from app.messages m where m.sender_sending_inbox_id=pg_temp.s24(61)) messages,
  (select jsonb_agg(to_jsonb(d) order by d.id) from app.message_delivery_events d where d.provider_connection_id=pg_temp.s24(51)) deliveries,
  (select count(*) from app.outbox_events) outbox_count;
grant select on repair_args to provena_release_operator;
create temporary table repair_results(label text,result jsonb);
grant select,insert on repair_results to provena_release_operator;

select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.sending_history_corrections'::regclass),'correction receipts have RLS');
select ok(not has_table_privilege('provena_worker','app.sending_history_corrections','SELECT,INSERT,UPDATE,DELETE'),'workers cannot access the repair table directly');
select ok(not has_table_privilege('provena_web','app.sending_history_corrections','SELECT,INSERT,UPDATE,DELETE'),'web cannot access the repair table directly');
select ok(has_table_privilege('provena_backup','app.sending_history_corrections','SELECT'),'backup retains correction receipts');
select ok(not has_function_privilege('provena_worker','private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE'),'worker cannot correct history');
select ok(not has_function_privilege('provena_web','private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE'),'web cannot correct history');
select ok(has_function_privilege('provena_release_operator','private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE'),'operator has the protected repair door');
create function pg_temp.repair_unproven_count() returns text language plpgsql as $function$
declare result text; args repair_args;
begin
  select * into args from repair_args;
  begin
    update app.mailbox_send_ledger set sent_count=3 where id=args.ledger_id;
    select private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
      args.duplicate_observation_id,args.canonical_observation_id,args.duplicate_message_id,
      args.canonical_message_id,args.ledger_id,3,pg_temp.s24(119))->>'outcome' into result;
    raise exception using errcode='P0001',message='rollback synthetic accounting change';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'rollback synthetic accounting change' then raise; end if;
  end;
  return result;
end $function$;
select is(pg_temp.repair_unproven_count(),'refused','matching CAS is insufficient without a ledger proof');
create function pg_temp.repair_after_attribution() returns text language plpgsql as $function$
declare result text; args repair_args; settled text; acknowledged text;
begin
  select * into args from repair_args;
  begin
    select outcome into settled from private.settle_sending_observation_attribution(args.canonical_observation_id,
      pg_temp.s24(123),pg_temp.s24(101),args.canonical_message_id,'legacy-rfc',E'<p>Hello\r\n  Ada</p>',
      'Hello Ada',clock_timestamp(),'0_0_0');
    select outcome into acknowledged from private.acknowledge_sending_outbound_evidence(pg_temp.s24(51),
      'legacy-resource','legacy-rfc',pg_temp.s24(91)::text,'sender@example.test','ada@example.test','0_0_0',
      'Hello Ada',E'<p>Hello\r\n  Ada</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
      'attributed',array[args.canonical_observation_id],null,clock_timestamp());
    if settled <> 'settled' or acknowledged <> 'acknowledged' then
      raise exception 'canonical attribution fixture failed';
    end if;
    select private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
      args.duplicate_observation_id,args.canonical_observation_id,args.duplicate_message_id,
      args.canonical_message_id,args.ledger_id,2,pg_temp.s24(119))->>'outcome' into result;
    raise exception using errcode='P0001',message='rollback synthetic attribution';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'rollback synthetic attribution' then raise; end if;
  end;
  return result;
end $function$;
select is(pg_temp.repair_after_attribution(),'corrected','repair also works after ordinary reconciliation has attributed the canonical send');
set local role provena_release_operator;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,pg_temp.s24(999),duplicate_message_id,canonical_message_id,ledger_id,2,pg_temp.s24(119)))->>'outcome',
  'refused','missing canonical evidence refuses') from repair_args;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,canonical_observation_id,duplicate_message_id,canonical_message_id,pg_temp.s24(999),2,pg_temp.s24(119)))->>'outcome',
  'refused','a different ledger cannot be decremented') from repair_args;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,canonical_observation_id,duplicate_message_id,canonical_message_id,ledger_id,2,null))->>'outcome',
  'refused','an unauditable request refuses') from repair_args;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(2),
  duplicate_observation_id,canonical_observation_id,duplicate_message_id,canonical_message_id,ledger_id,2,pg_temp.s24(119)))->>'outcome',
  'refused','mismatched Member identity refuses') from repair_args;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,canonical_observation_id,duplicate_message_id,canonical_message_id,ledger_id,3,pg_temp.s24(119)))->>'outcome',
  'refused','stale ledger count refuses') from repair_args;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  canonical_observation_id,duplicate_observation_id,canonical_message_id,duplicate_message_id,ledger_id,2,pg_temp.s24(119)))->>'outcome',
  'refused','reversed sources refuse') from repair_args;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,canonical_observation_id,canonical_message_id,duplicate_message_id,ledger_id,2,pg_temp.s24(119)))->>'outcome',
  'refused','message identities cannot be swapped') from repair_args;
insert into repair_results select 'correct',private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,canonical_observation_id,duplicate_message_id,canonical_message_id,ledger_id,2,pg_temp.s24(119)) from repair_args;
select is((select result->>'outcome' from repair_results where label='correct'),'corrected','proven physical duplicate reverses exactly one debit');
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,canonical_observation_id,duplicate_message_id,canonical_message_id,ledger_id,2,pg_temp.s24(119)))->>'outcome',
  'replayed','exact repair replay never decrements twice') from repair_args;
select is((private.correct_duplicate_physical_send_history(pg_temp.s24(11),pg_temp.s24(1),
  duplicate_observation_id,canonical_observation_id,duplicate_message_id,canonical_message_id,ledger_id,2,pg_temp.s24(999)))->>'outcome',
  'refused','changed repair identity refuses') from repair_args;
set local role provena_migrator;
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s24(61)),1,'ledger is one physical send');
select is((select count(*) from app.sending_history_corrections where observation_id=(select id from duplicate_observation)),1::bigint,'one immutable correction receipt');
select ok((select observations from originals)=(select jsonb_agg(to_jsonb(o) order by o.id) from app.sending_observations o where o.provider_resource_id='legacy-resource')
  and (select messages from originals)=(select jsonb_agg(to_jsonb(m) order by m.id) from app.messages m where m.sender_sending_inbox_id=pg_temp.s24(61))
  and (select deliveries from originals)=(select jsonb_agg(to_jsonb(d) order by d.id) from app.message_delivery_events d where d.provider_connection_id=pg_temp.s24(51)),
  'all original observations, messages and delivery evidence remain byte-for-byte unchanged');
select is((select count(*) from app.outbox_events),(select outbox_count from originals),'repair does not enqueue any outreach');
select is((select count(*) from app.audit_events where action='sending.duplicate_history_corrected'),1::bigint,'one content-free audit event records the correction');
select throws_ok($$update app.sending_history_corrections set sent_count_before=9$$,'55000',null,'correction receipts are immutable');
select is((select count(*) from private.sending_outbound_execution_candidates((select id from duplicate_observation))),0::bigint,'corrected duplicate is excluded from attribution discovery');
select is((select outcome from private.settle_sending_observation_attribution((select id from duplicate_observation),
  pg_temp.s24(123),pg_temp.s24(101),pg_temp.s24(201),'legacy-rfc',E'<p>Hello\r\n  Ada</p>',
  'Hello Ada',clock_timestamp(),'0_0_0')),'conflict','stale candidate cannot attribute corrected duplicate');
select is(pg_temp.confirm(pg_temp.webhook('legacy-resource','2026-09-10T12:00:01Z',repeat('c',64))),
  'duplicate','later callback still deduplicates against the canonical send');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s24(61)),1,'callback replay cannot restore the erroneous debit');
select is((select outcome from private.settle_sending_observation_attribution(canonical_observation_id,
  pg_temp.s24(123),pg_temp.s24(101),canonical_message_id,'legacy-rfc',E'<p>Hello\r\n  Ada</p>',
  'Hello Ada',clock_timestamp(),'0_0_0')),'settled','ordinary attribution can resolve the retained canonical history') from repair_args;
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s24(51),
  'legacy-resource','legacy-rfc',pg_temp.s24(91)::text,'sender@example.test','ada@example.test','0_0_0',
  'Hello Ada',E'<p>Hello\r\n  Ada</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array[(select id from canonical_observation)],null,clock_timestamp())),
  'acknowledged','retained evidence becomes fully attributed');
select ok((select consumed_at is not null from app.send_execution_reservations where sequence_step_execution_id=pg_temp.s24(123)),
  'normal reconciliation consumes the actual sent slot');
select is((select status from app.sequence_step_executions where id=pg_temp.s24(124)),'scheduled','follow-up remains scheduled');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261020151736'),
  '20261019064524','operator repair leaves existing runtime compatibility intact');
select * from finish();
rollback;
