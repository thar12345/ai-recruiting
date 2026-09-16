-- SND-15/M12.C1: provider-free history discovery and webhook state fencing.
begin;
select plan(43);
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s15(n integer) returns uuid language sql immutable as $fn$
  select ('64000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s15(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s15(11),pg_temp.s15(1),'snd15-member@example.test','SND15 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s15(21),'SND15 Company','snd15-company','UTC',pg_temp.s15(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s15(31),pg_temp.s15(21),'SND15 Role','active','UTC',pg_temp.s15(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s15(51),'instantly','global','global','Synthetic Instantly','connected',
    '{"preserved":{"owner":"probe"}}','{}',now(),pg_temp.s15(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provider_connection_id,created_by_member_id) values
  (pg_temp.s15(41),pg_temp.s15(21),pg_temp.s15(31),'example.test'::extensions.citext,
    'warming',now()-interval '30 days',pg_temp.s15(51),pg_temp.s15(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at,
    warmup_started_at) values
  (pg_temp.s15(61),pg_temp.s15(41),pg_temp.s15(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s15(51),'2026-08-02T00:00:00Z','2026-08-03T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s15(71),pg_temp.s15(21),pg_temp.s15(31),pg_temp.s15(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
    internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s15(82),pg_temp.s15(51),'campaign','provider_campaign',pg_temp.s15(81),
    pg_temp.s15(91)::text,'{}','2026-08-01T00:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,provider_mapping_id,launch_state,desired_state,
    desired_generation,created_at) values
  (pg_temp.s15(81),pg_temp.s15(71),pg_temp.s15(31),pg_temp.s15(21),pg_temp.s15(61),
    pg_temp.s15(51),pg_temp.s15(82),'created','inactive',1,'2026-08-03T00:00:00Z');

-- One fully scoped provisional send. The immutable serialization carries the
-- exact provider payload; the release member carries the recipient merge value.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s15(101),pg_temp.s15(71),pg_temp.s15(21),1,1,pg_temp.s15(11),
    'cpl_edited',repeat('1',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s15(102),pg_temp.s15(101),1,0,'Hello {first_name}',
    '<p>Hello {first_name}</p>','["{first_name}"]'),
  (pg_temp.s15(103),pg_temp.s15(101),2,3,null,'<p>Following up</p>','[]');
update app.campaigns set current_version_id=pg_temp.s15(101) where id=pg_temp.s15(71);
insert into app.people(id,full_name) values(pg_temp.s15(111),'Ada Synthetic');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.s15(112),pg_temp.s15(111),'personal','ada@example.test',
    'ada@example.test','verified','2026-09-10T10:00:00Z','2026-09-10T09:00:00Z',
    '2026-09-10T10:00:00Z');
select candidacy_id into temporary table s15_candidacy from private.open_candidacy(
  pg_temp.s15(31),pg_temp.s15(111),'system',null,null,null,null,'snd15_fixture',null,
  '2026-09-10T09:00:00Z',null,null);
select outcome into temporary table s15_transition from private.transition_candidate((select candidacy_id from s15_candidacy),
  'cpl_approved','member',pg_temp.s15(11),null,null,null,'review_action',null,null,
  null,'2026-09-10T09:05:00Z',null,null,null);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s15(113),pg_temp.s15(71),pg_temp.s15(101),pg_temp.s15(11),'snd15-attribution',
    '2026-09-10T09:10:00Z',private.campaign_publication_request_hash(
      array[(select candidacy_id from s15_candidacy)]));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s15(114),pg_temp.s15(71),pg_temp.s15(101),pg_temp.s15(113),
    (select candidacy_id from s15_candidacy),pg_temp.s15(31),pg_temp.s15(111),
    'email_eligible','2026-09-10T09:10:00Z',pg_temp.s15(112));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values
  (pg_temp.s15(115),pg_temp.s15(81),pg_temp.s15(71),pg_temp.s15(31),pg_temp.s15(21),
    'launch','serialise','done',1,repeat('2',64),
    jsonb_build_object('campaignVersionId',pg_temp.s15(101)),'2026-09-10T09:20:00Z');
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,
  requested_at,acknowledged_at,prepared_request_hash,pinned_source_json) values
  (pg_temp.s15(116),pg_temp.s15(81),pg_temp.s15(71),pg_temp.s15(115),pg_temp.s15(101),
    repeat('3',64),jsonb_build_array(jsonb_build_object('body','<p>Hello {{firstName}}</p>',
      'position',1,'providerDelay',3,'providerStep','0_0_0','sourceStepId',pg_temp.s15(102),
      'sourcePosition',1,'subject','Hello {{firstName}}'),jsonb_build_object('body','<p>Following up</p>',
      'position',2,'providerDelay',0,'providerStep','0_1_0','sourceStepId',pg_temp.s15(103),
      'sourcePosition',2,'subject','Hello {{firstName}}')),1,'2026-09-10T09:15:00Z',
    '2026-09-10T09:20:00Z',repeat('4',64),'{}');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count) values
  (pg_temp.s15(21),pg_temp.s15(61),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0);
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id,settled_at)
select pg_temp.s15(117),pg_temp.s15(21),pg_temp.s15(31),pg_temp.s15(71),pg_temp.s15(101),
  pg_temp.s15(81),pg_temp.s15(61),'2026-09-10',pg_temp.s15(118),'attribution',repeat('5',64),
  pg_temp.s15(116),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.s15(119),'2026-09-10T09:30:00Z'
from app.mailbox_send_ledger as ledger where ledger.sending_inbox_id=pg_temp.s15(61)
  and ledger.policy_day='2026-09-10';
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,release_batch_id,released_at,enrolled_at,idempotency_key) values
  (pg_temp.s15(120),pg_temp.s15(114),pg_temp.s15(101),
    (select candidacy_id from s15_candidacy),pg_temp.s15(111),'email',pg_temp.s15(112),
    'active',pg_temp.s15(51),pg_temp.s15(21),pg_temp.s15(61),pg_temp.s15(117),
    '2026-09-10T09:30:00Z','2026-09-10T09:30:00Z','snd15-enrollment');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,
  sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
  normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at) values
  (pg_temp.s15(117),pg_temp.s15(61),pg_temp.s15(120),pg_temp.s15(114),
    (select candidacy_id from s15_candidacy),pg_temp.s15(111),pg_temp.s15(112),
    'ada@example.test','Ada','accepted','per_item_response','lead-1',
    '2026-09-10T09:30:00Z');
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,
  person_id,provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values
  (pg_temp.s15(61),pg_temp.s15(21),'ada@example.test',pg_temp.s15(111),pg_temp.s15(81),
    pg_temp.s15(120),'lead-1','2026-09-10T09:30:00Z');
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,
  provider_connection_id,status) values
  (pg_temp.s15(121),pg_temp.s15(21),pg_temp.s15(31),(select candidacy_id from s15_candidacy),
    pg_temp.s15(71),'email',pg_temp.s15(51),'open');
insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,
  role_id,candidacy_id,campaign_id) values
  (pg_temp.s15(120),pg_temp.s15(121),pg_temp.s15(21),pg_temp.s15(31),
    (select candidacy_id from s15_candidacy),pg_temp.s15(71));


insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s15(123),pg_temp.s15(120),pg_temp.s15(101),pg_temp.s15(51),'email',
  (select candidacy_id from s15_candidacy),pg_temp.s15(102),'scheduled','2026-09-10T12:00:00Z',1);

insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s15(124),pg_temp.s15(120),pg_temp.s15(101),pg_temp.s15(51),'email',
  (select candidacy_id from s15_candidacy),pg_temp.s15(103),'scheduled','2026-09-13T12:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,company_id,
  sending_inbox_id,ledger_day,planned_send_at)
select id,sequence_enrollment_id,pg_temp.s15(21),pg_temp.s15(61),scheduled_for::date,scheduled_for
from app.sequence_step_executions where sequence_enrollment_id=pg_temp.s15(120);
set constraints all immediate;

create function pg_temp.actual_send(resource text,p_position integer,body text,coordinate text,
  stage_unobserved boolean default false,actual_subject text default 'Hello Ada',
  stage_unmatched boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare o uuid; sent record; count_value integer; candidate record; settled text;
  acknowledged text; occurred timestamptz:=clock_timestamp(); exact_version uuid;
begin
  if stage_unobserved then
    perform * from private.acknowledge_sending_outbound_evidence(pg_temp.s15(51),
      resource,resource||'-rfc',pg_temp.s15(91)::text,'sender@example.test','ada@example.test',
      coordinate,actual_subject,body,occurred,occurred,'unresolved',array[]::uuid[],
      'send_callback_unobserved',clock_timestamp());
  end if;
  select observation_id into o from private.record_sending_observation(
    pg_temp.s15(51),'send','reconcile',null,'email',resource,occurred,occurred,
    encode(extensions.digest(resource,'sha256'),'hex'),pg_temp.s15(120),null,pg_temp.s15(119),
    p_position,pg_temp.s15(91)::text,'sender@example.test','ada@example.test',pg_temp.s15(120));
  select campaign_version_id into exact_version from app.sending_observations where id=o;
  select * into sent from private.record_send_confirmed(pg_temp.s15(120),o,null,null,null,occurred,null,pg_temp.s15(119));
  if stage_unmatched then
    -- A prior candidate snapshot lacked the first-send proof; its retained raw
    -- evidence is unchanged when a later local pass can identify the slot.
    perform * from private.acknowledge_sending_outbound_evidence(pg_temp.s15(51),
      resource,resource||'-rfc',pg_temp.s15(91)::text,'sender@example.test','ada@example.test',
      coordinate,actual_subject,body,occurred,occurred,'unresolved',array[o],
      'execution_evidence_not_found',clock_timestamp());
  end if;
  select count(*) into count_value from private.sending_outbound_execution_candidates(o)
  where provider_step=coordinate and body_text=body and subject=actual_subject;
  if count_value=1 then
    select * into candidate from private.sending_outbound_execution_candidates(o)
    where provider_step=coordinate and body_text=body and subject=actual_subject;
    select outcome into settled from private.settle_sending_observation_attribution(o,
      candidate.sequence_step_execution_id,candidate.campaign_version_id,sent.message_id,
      resource||'-rfc',body,actual_subject,clock_timestamp(),coordinate);
  end if;
  select outcome into acknowledged from private.acknowledge_sending_outbound_evidence(pg_temp.s15(51),
    resource,resource||'-rfc',pg_temp.s15(91)::text,'sender@example.test','ada@example.test',
    coordinate,actual_subject,body,occurred,occurred,
    case when settled in ('settled','already_settled') then 'attributed' else 'unresolved' end,
    array[o],case when settled in ('settled','already_settled') then null
      when count_value>1 then 'execution_evidence_ambiguous' else 'execution_evidence_not_found' end,
    clock_timestamp());
  return jsonb_build_object('observationId',o,'candidateCount',count_value,'settlement',settled,
    'acknowledgement',acknowledged,'callbackVersion',exact_version);
end $fn$;

create function pg_temp.resume_fixture(step_count integer,step2_body text,step2_offset integer default 3,
  blank_followup_subject boolean default false)
returns text language plpgsql security definer set search_path='' as $fn$
declare claimed record; result jsonb;
begin
  set constraints all deferred;
  insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
    created_by_member_id,origin,content_hash) values(pg_temp.s15(301),pg_temp.s15(71),pg_temp.s15(21),
    2,1,pg_temp.s15(11),'cpl_edited',repeat('9',64));
  insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
  values(pg_temp.s15(302),pg_temp.s15(301),1,0,
    case when blank_followup_subject then 'Edited first subject' else 'Hello {first_name}' end,
    '<p>Hello {first_name}</p>','["{first_name}"]'),
    (pg_temp.s15(303),pg_temp.s15(301),2,step2_offset,null,step2_body,'[]');
  if step_count=3 then
    insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
    values(pg_temp.s15(304),pg_temp.s15(301),3,10,null,'<p>Added last</p>','[]');
  end if;
  update app.campaigns set status='launched',current_version_id=pg_temp.s15(301),
    launched_version_id=pg_temp.s15(301),launched_at=now(),client_reviewed_version_id=pg_temp.s15(301),
    client_reviewed_by_member_id=pg_temp.s15(11),client_reviewed_at=now() where id=pg_temp.s15(71);
  update app.provider_campaigns set desired_state='active',desired_generation=2,
    serialized_version_id=pg_temp.s15(101),serialized_at=now() where id=pg_temp.s15(81);
  update app.sending_inboxes set warmup_health_score=99,warmup_enabled=true where id=pg_temp.s15(61);
  update app.provider_connections set last_health_check_at=now() where id=pg_temp.s15(51);
  insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
    kind,step,state,desired_generation,request_hash,inputs_json)
  values(pg_temp.s15(305),pg_temp.s15(81),pg_temp.s15(71),pg_temp.s15(31),pg_temp.s15(21),
    'resume','update','pending',2,repeat('8',64),'{}');
  insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,transition_id,
    source_version_id,payload_hash,step_mapping_json,desired_generation,prepared_request_hash,pinned_source_json)
  select pg_temp.s15(306),pg_temp.s15(81),pg_temp.s15(71),pg_temp.s15(305),pg_temp.s15(301),
    repeat('7',64),jsonb_agg(jsonb_build_object('body',
      case when position=1 then '<p>Hello {{firstName}}</p>' else body_template end,
      'position',position,'providerDelay',0,'providerStep','0_'||(position-1)||'_0',
      'sourceStepId',id,'sourcePosition',position,'subject',case when blank_followup_subject then
        case when position=1 then 'Edited first subject' else '' end else 'Hello {{firstName}}' end) order by position),
    2,repeat('6',64),'{}' from app.campaign_steps where campaign_version_id=pg_temp.s15(301);
  perform private.enqueue_provider_campaign_control(pg_temp.s15(310),pg_temp.s15(81),
    'provider_campaign_transition',pg_temp.s15(305),'update',repeat('5',64),2);
  select * into claimed from private.claim_provider_campaign_control(pg_temp.s15(310),pg_temp.s15(311),pg_temp.s15(312),120);
  result:=private.settle_sending_day_control(pg_temp.s15(310),claimed.owner_token,claimed.owner_generation,
    claimed.effect_token,claimed.effect_generation,'confirmed','readback',pg_temp.s15(91)::text,
    jsonb_build_object('externalId',pg_temp.s15(91)::text,'sourceVersionId',pg_temp.s15(301),'payloadSha256',repeat('7',64)));
  set constraints all immediate;
  return result->>'projection';
end $fn$;

create temporary table s113_results(name text primary key,result jsonb);
insert into s113_results values('first',pg_temp.actual_send('before-edit',1,'<p>Hello Ada</p>','0_0_0'));
select is((select result->>'settlement' from s113_results where name='first'),'settled',
  'original physical send binds through exact outbound copy');
select is((select result->>'callbackVersion' from s113_results where name='first'),null::text,
  'callback ordinal never claims exact sent copy');

savepoint added;
select is(pg_temp.resume_fixture(3,'<p>Edited follow-up</p>'),'current',
  'actual confirmed update installs a three-position remaining plan');
insert into s113_results values('second',pg_temp.actual_send('after-edit',2,'<p>Edited follow-up</p>','0_1_0'));
select is((select campaign_version_id from app.sending_observations
  where id=(select (result->>'observationId')::uuid from s113_results where name='second')),pg_temp.s15(301),
  'edited remaining send binds the new version rather than publication version');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'active',
  'added third position prevents premature completion after the second send');
insert into s113_results values('third',pg_temp.actual_send('added-last',3,'<p>Added last</p>','0_2_0'));
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'completed_no_response',
  'all three actual positions complete the revised plan');
select is((select campaign_version_id from app.sending_observations
  where id=(select (result->>'observationId')::uuid from s113_results where name='first')),pg_temp.s15(101),
  'already sent first-step history remains on its original version');
select is((select count(*)::integer from app.sequence_slot_fulfillments where sequence_enrollment_id=pg_temp.s15(120)),3,
  'one durable physical fulfillment is recorded per actual send');
rollback to added;

savepoint lagged;
select is(pg_temp.resume_fixture(2,'<p>Edited follow-up</p>'),'current','copy-only Resume installs its plan');
insert into s113_results values('lagged',pg_temp.actual_send('old-copy-lag',2,'<p>Following up</p>','0_1_0'));
select is((select campaign_version_id from app.sending_observations
  where id=(select (result->>'observationId')::uuid from s113_results where name='lagged')),pg_temp.s15(101),
  'actual old-copy lag still binds the historical authorized execution');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'completed_no_response',
  'a proved old-copy send fulfills its same logical position without duplicating work');
rollback to lagged;

savepoint identical;
select is(pg_temp.resume_fixture(2,'<p>Following up</p>'),'current','equal-body Resume preserves both historical candidates');
insert into s113_results values('identical',pg_temp.actual_send('equal-copy',2,'<p>Following up</p>','0_1_0'));
select is((select result->>'candidateCount' from s113_results where name='identical'),'2',
  'same payload across two actual versions stays exactly version-ambiguous');
select is((select campaign_version_id from app.sending_observations
  where id=(select (result->>'observationId')::uuid from s113_results where name='identical')),null::uuid,
  'logical fulfillment invents no exact campaign version');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'completed_no_response',
  'actual unambiguous logical position completes despite ambiguous exact version');
rollback to identical;

savepoint promoted;
select is(pg_temp.resume_fixture(2,'<p>Following up</p>'),'current','discovery promotion retains equal historical bodies');
insert into s113_results values('promoted',pg_temp.actual_send('staged-copy',2,'<p>Following up</p>','0_1_0',true));
select is((select result->>'acknowledgement' from s113_results where name='promoted'),'already_acknowledged',
  'identical staged outbound evidence is promoted after its actual send becomes discoverable');
select is((select observation_ids from app.sending_outbound_evidence_acknowledgements
  where provider_resource_id='staged-copy'),jsonb_build_array(
    (select result->>'observationId' from s113_results where name='promoted')),
  'promotion attaches only the newly proved observation without changing raw evidence');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'completed_no_response',
  'previously unobserved evidence can fulfill an ambiguous-copy but exact logical position');
rollback to promoted;

savepoint refined;
select is(pg_temp.resume_fixture(2,'<p>Following up</p>'),'current','same-observation refinement retains historical copy ambiguity');
insert into s113_results values('refined',pg_temp.actual_send('refined-copy',2,'<p>Following up</p>',
  '0_1_0',false,'Hello Ada',true));
select is((select result->>'acknowledgement' from s113_results where name='refined'),'already_acknowledged',
  'evidence-identical same-observation unknown becomes truthfully version-ambiguous');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'completed_no_response',
  'newly available exact slot proof resolves the old unknown without inventing a version');
rollback to refined;

savepoint inherited_subject;
select is(pg_temp.resume_fixture(2,'<p>Edited follow-up</p>',3,true),'current',
  'real blank-subject Resume can edit the first subject for future enrollments');
select is((select step_mapping_json->1->>'subject' from app.provider_campaign_serializations
  where id=pg_temp.s15(306)),'','immutable follow-up wire subject remains blank');
insert into s113_results values('threaded',pg_temp.actual_send('threaded',2,'<p>Edited follow-up</p>',
  '0_1_0',false,'Re: Hello Ada'));
select is((select result->>'settlement' from s113_results where name='threaded'),'settled',
  'actual Re subject inherits the previously proven first send rather than edited first copy');
select is((select subject from app.messages message join app.message_delivery_events delivery on delivery.message_id=message.id
  where delivery.sending_observation_id=(select (result->>'observationId')::uuid from s113_results where name='threaded')),
  'Re: Hello Ada','stored sent subject remains the actual observed subject');
rollback to inherited_subject;

savepoint wrong_subject;
select is(pg_temp.resume_fixture(2,'<p>Edited follow-up</p>',3,true),'current','subject mismatch fixture installs real blank wire shape');
insert into s113_results values('wrong_subject',pg_temp.actual_send('wrong-subject',2,'<p>Edited follow-up</p>',
  '0_1_0',false,'Re: Edited first subject'));
select is((select result->>'candidateCount' from s113_results where name='wrong_subject'),'0',
  'mutable new-version first subject cannot replace the actual original thread subject');
insert into s113_results values('wrong_prefix',pg_temp.actual_send('wrong-prefix',2,'<p>Edited follow-up</p>',
  '0_1_0',false,'RE: Hello Ada'));
select is((select result->>'candidateCount' from s113_results where name='wrong_prefix'),'0',
  'unsupported prefix variants are not case-folded or stripped into proof');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'active',
  'unproved subject lineage cannot complete the current plan');
rollback to wrong_subject;

savepoint wrong_position;
select is(pg_temp.resume_fixture(2,'<p>Edited follow-up</p>'),'current','mismatch fixture installs actual reviewed copy');
insert into s113_results values('wrong',pg_temp.actual_send('wrong-position',2,'<p>Edited follow-up</p>','0_2_0'));
select is((select count(*)::integer from app.sequence_slot_fulfillments where sequence_enrollment_id=pg_temp.s15(120)),1,
  'wrong actual provider position cannot fulfill a planned position');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'active',
  'missing supported final-position evidence remains active');
rollback to wrong_position;

savepoint bounced;
select is(pg_temp.resume_fixture(3,'<p>Edited follow-up</p>'),'current','bounce fixture installs edited copy');
create temporary table s113_bounce_observation as
select observation_id from private.record_sending_observation(
  pg_temp.s15(51),'hard_bounce','reconcile',null,'email','bounce-after-edit',now(),now(),
  encode(extensions.digest('bounce-after-edit','sha256'),'hex'),pg_temp.s15(120),null,pg_temp.s15(119),
  2,pg_temp.s15(91)::text,'sender@example.test','ada@example.test',pg_temp.s15(120));
create temporary table s113_bounce as select bounced.* from s113_bounce_observation observation
cross join lateral private.record_hard_bounce(observation.observation_id,pg_temp.s15(119)) bounced;
select is((select outcome from s113_bounce),'recorded','post-Resume bounce records without inventing an execution');
select is((select campaign_version_id from app.sending_observations
  where id=(select observation_id from s113_bounce_observation)),null::uuid,
  'bounce ordinal cannot falsely bind a historical copy version');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s15(120)),'bounced',
  'independently associated bounce immediately halts the enrollment');
select private.invalidate_contact_method_for_bounce(contact_method_id,campaign_membership_id,
  observed_at,delivery_event_id,pg_temp.s15(119)) from s113_bounce;
select is((select verification_status::text from app.contact_methods where id=pg_temp.s15(112)),'invalid',
  'independent observed recipient and mailbox safely invalidate the bounced contact');
select is((select count(*)::integer from app.sequence_step_executions execution
  join app.message_delivery_events delivery on delivery.message_id=execution.message_id
  where delivery.sending_observation_id=(select observation_id from s113_bounce_observation)),0,
  'bounce contact safety does not fabricate an exact execution association');
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s15(61)) obligation
  join app.sequence_step_executions execution on obligation.obligation_key='reservation:'||execution.id::text
  where execution.sequence_enrollment_id=pg_temp.s15(120)),1,
  'bounce releases future positions but retains the attempted position pending its actual send fact');
select is((select count(*)::integer from private.sequence_current_plan_steps(pg_temp.s15(120)) step
  join app.send_execution_reservations reservation on reservation.sequence_step_execution_id=step.sequence_step_execution_id
  where step.provider_position=2 and reservation.consumed_at is null
    and reservation.superseded_at is null and reservation.released_at is null),1,
  'the specific attempted second-position physical reservation remains unresolved');
select is((select count(*)::integer from private.sequence_current_plan_steps(pg_temp.s15(120)) step
  join app.send_execution_reservations reservation on reservation.sequence_step_execution_id=step.sequence_step_execution_id
  where step.provider_position=3 and reservation.released_at is not null),1,
  'the future third-position reservation is explicitly released rather than hidden from accounting');
rollback to bounced;

reset role;
select is((select count(*)::integer from (values('public'),('provena_web'),('provena_worker'),
  ('provena_backup'),('provena_release_operator')) caller(name)
  where has_function_privilege(caller.name,
    'private.fulfill_sequence_slot_from_outbound_evidence(uuid,text,uuid)','EXECUTE')),0,
  'untrusted callers cannot bypass exact outbound evidence validation');
select * from finish();
rollback;
