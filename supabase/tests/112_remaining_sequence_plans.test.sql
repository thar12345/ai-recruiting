-- Remaining-plan regression: persisted synthetic release history, no provider.
begin;
select no_plan();

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s112(n integer) returns uuid language sql immutable as $fn$
  select ('11200000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s112(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s112(11),pg_temp.s112(1),'snd15-member@example.test','SND15 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s112(21),'SND15 Company','snd15-company','UTC',pg_temp.s112(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s112(31),pg_temp.s112(21),'SND15 Role','active','UTC',pg_temp.s112(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s112(51),'instantly','global','global','Synthetic Instantly','connected',
    '{"preserved":{"owner":"probe"}}','{}',now(),pg_temp.s112(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provider_connection_id,created_by_member_id) values
  (pg_temp.s112(41),pg_temp.s112(21),pg_temp.s112(31),'example.test'::extensions.citext,
    'warming',now()-interval '30 days',pg_temp.s112(51),pg_temp.s112(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at,
    warmup_started_at) values
  (pg_temp.s112(61),pg_temp.s112(41),pg_temp.s112(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s112(51),'2026-08-02T00:00:00Z','2026-08-03T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s112(71),pg_temp.s112(21),pg_temp.s112(31),pg_temp.s112(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
    internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s112(82),pg_temp.s112(51),'campaign','provider_campaign',pg_temp.s112(81),
    pg_temp.s112(91)::text,'{}','2026-08-01T00:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,provider_mapping_id,launch_state,desired_state,
    desired_generation,created_at) values
  (pg_temp.s112(81),pg_temp.s112(71),pg_temp.s112(31),pg_temp.s112(21),pg_temp.s112(61),
    pg_temp.s112(51),pg_temp.s112(82),'created','inactive',1,'2026-08-03T00:00:00Z');

-- One fully scoped provisional send. The immutable serialization carries the
-- exact provider payload; the release member carries the recipient merge value.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s112(101),pg_temp.s112(71),pg_temp.s112(21),1,1,pg_temp.s112(11),
    'cpl_edited',repeat('1',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s112(102),pg_temp.s112(101),1,0,'Hello {first_name}',
    '<p>Hello {first_name}</p>','["{first_name}"]'),
  (pg_temp.s112(103),pg_temp.s112(101),2,3,null,'<p>Following up</p>','[]');
update app.campaigns set current_version_id=pg_temp.s112(101) where id=pg_temp.s112(71);
insert into app.people(id,full_name) values(pg_temp.s112(111),'Ada Synthetic');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.s112(112),pg_temp.s112(111),'personal','ada@example.test',
    'ada@example.test','verified','2026-09-10T10:00:00Z','2026-09-10T09:00:00Z',
    '2026-09-10T10:00:00Z');
select candidacy_id into temporary table s112_candidacy from private.open_candidacy(
  pg_temp.s112(31),pg_temp.s112(111),'system',null,null,null,null,'snd15_fixture',null,
  '2026-09-10T09:00:00Z',null,null);
select outcome into temporary table s112_transition from private.transition_candidate((select candidacy_id from s112_candidacy),
  'cpl_approved','member',pg_temp.s112(11),null,null,null,'review_action',null,null,
  null,'2026-09-10T09:05:00Z',null,null,null);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s112(113),pg_temp.s112(71),pg_temp.s112(101),pg_temp.s112(11),'snd15-attribution',
    '2026-09-10T09:10:00Z',private.campaign_publication_request_hash(
      array[(select candidacy_id from s112_candidacy)]));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s112(114),pg_temp.s112(71),pg_temp.s112(101),pg_temp.s112(113),
    (select candidacy_id from s112_candidacy),pg_temp.s112(31),pg_temp.s112(111),
    'email_eligible','2026-09-10T09:10:00Z',pg_temp.s112(112));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values
  (pg_temp.s112(115),pg_temp.s112(81),pg_temp.s112(71),pg_temp.s112(31),pg_temp.s112(21),
    'launch','serialise','done',1,repeat('2',64),
    jsonb_build_object('campaignVersionId',pg_temp.s112(101)),'2026-09-10T09:20:00Z');
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,
  requested_at,acknowledged_at,prepared_request_hash,pinned_source_json) values
  (pg_temp.s112(116),pg_temp.s112(81),pg_temp.s112(71),pg_temp.s112(115),pg_temp.s112(101),
    repeat('3',64),jsonb_build_array(jsonb_build_object('body','<p>Hello {{firstName}}</p>','position',1,'providerDelay',3,'providerStep','0_0_0','sourceStepId',pg_temp.s112(102),'sourcePosition',1,'subject','Hello {{firstName}}'),jsonb_build_object('body','<p>Following up</p>','position',2,'providerDelay',0,'providerStep','0_1_0','sourceStepId',pg_temp.s112(103),'sourcePosition',2,'subject','Hello {{firstName}}')),1,'2026-09-10T09:15:00Z',
    '2026-09-10T09:20:00Z',repeat('4',64),'{}');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count) values
  (pg_temp.s112(21),pg_temp.s112(61),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0);
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id,settled_at)
select pg_temp.s112(117),pg_temp.s112(21),pg_temp.s112(31),pg_temp.s112(71),pg_temp.s112(101),
  pg_temp.s112(81),pg_temp.s112(61),'2026-09-10',pg_temp.s112(118),'attribution',repeat('5',64),
  pg_temp.s112(116),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.s112(119),'2026-09-10T09:30:00Z'
from app.mailbox_send_ledger as ledger where ledger.sending_inbox_id=pg_temp.s112(61)
  and ledger.policy_day='2026-09-10';
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,release_batch_id,released_at,enrolled_at,idempotency_key) values
  (pg_temp.s112(120),pg_temp.s112(114),pg_temp.s112(101),
    (select candidacy_id from s112_candidacy),pg_temp.s112(111),'email',pg_temp.s112(112),
    'active',pg_temp.s112(51),pg_temp.s112(21),pg_temp.s112(61),pg_temp.s112(117),
    '2026-09-10T09:30:00Z','2026-09-10T09:30:00Z','snd15-enrollment');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,
  sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
  normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at) values
  (pg_temp.s112(117),pg_temp.s112(61),pg_temp.s112(120),pg_temp.s112(114),
    (select candidacy_id from s112_candidacy),pg_temp.s112(111),pg_temp.s112(112),
    'ada@example.test','Ada','accepted','per_item_response','lead-1',
    '2026-09-10T09:30:00Z');
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,
  person_id,provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values
  (pg_temp.s112(61),pg_temp.s112(21),'ada@example.test',pg_temp.s112(111),pg_temp.s112(81),
    pg_temp.s112(120),'lead-1','2026-09-10T09:30:00Z');
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,
  provider_connection_id,status) values
  (pg_temp.s112(121),pg_temp.s112(21),pg_temp.s112(31),(select candidacy_id from s112_candidacy),
    pg_temp.s112(71),'email',pg_temp.s112(51),'open');
insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,
  role_id,candidacy_id,campaign_id) values
  (pg_temp.s112(120),pg_temp.s112(121),pg_temp.s112(21),pg_temp.s112(31),
    (select candidacy_id from s112_candidacy),pg_temp.s112(71));


insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s112(123),pg_temp.s112(120),pg_temp.s112(101),pg_temp.s112(51),'email',
  (select candidacy_id from s112_candidacy),pg_temp.s112(102),'scheduled','2026-09-10T12:00:00Z',1);
insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s112(202),pg_temp.s112(120),pg_temp.s112(101),pg_temp.s112(51),'email',
  (select candidacy_id from s112_candidacy),pg_temp.s112(103),'scheduled','2026-09-14T09:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,
  company_id,sending_inbox_id,ledger_day,planned_send_at)
select id,sequence_enrollment_id,pg_temp.s112(21),pg_temp.s112(61),scheduled_for::date,scheduled_for
from app.sequence_step_executions where sequence_enrollment_id=pg_temp.s112(120);

create function pg_temp.confirm_execution(p_execution uuid,p_key text,p_at timestamptz)
returns uuid language plpgsql as $fn$
declare x app.sequence_step_executions; observation uuid; sent record; source_copy record;
begin
  select * into x from app.sequence_step_executions where id=p_execution;
  select observation_id into observation from private.record_sending_observation(
    pg_temp.s112(51),'send','reconcile',null,'email',p_key,p_at,p_at,
    encode(extensions.digest(p_key,'sha256'),'hex'),pg_temp.s112(120),null,pg_temp.s112(119));
  select * into sent from private.record_send_confirmed(pg_temp.s112(120),observation,
    p_key,null,null,p_at,null,pg_temp.s112(119));
  select * into strict source_copy from private.sending_outbound_execution_candidates(observation)
    where sequence_step_execution_id=x.id limit 1;
  perform * from private.settle_sending_observation_attribution(observation,x.id,x.campaign_version_id,
    sent.message_id,p_key,source_copy.body_text,source_copy.subject,now(),source_copy.provider_step);
  return observation;
end $fn$;

-- Models an exact confirmed current update receipt; the atomic runtime hook is
-- separately asserted below and exercised by the real-worker browser bridge.
-- No provider capability/authorization is written by this fixture.
create function pg_temp.confirm_copy(p_n integer,p_steps integer,p_offset integer)
returns uuid language plpgsql as $fn$
declare version_id uuid:=pg_temp.s112(p_n); transition_id uuid:=pg_temp.s112(p_n+5);
  serialization_id uuid:=pg_temp.s112(p_n+6); request_id uuid:=pg_temp.s112(p_n+7);
begin
  insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
    created_by_member_id,origin,content_hash)
  values(version_id,pg_temp.s112(71),pg_temp.s112(21),p_n,1,pg_temp.s112(11),'cpl_edited',repeat('9',64));
  insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
  select pg_temp.s112(p_n+position),version_id,position,
    case position when 1 then 0 when 2 then p_offset else 14 end,
    case when position=1 then 'Hello {first_name}' end,
    case when position=1 then '<p>Hello {first_name}</p>' else '<p>Edited follow-up</p>' end,
    case when position=1 then '["{first_name}"]'::jsonb else '[]'::jsonb end
  from generate_series(1,p_steps) position;
  update app.campaigns set current_version_id=version_id where id=pg_temp.s112(71);
  insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
    kind,step,state,desired_generation,request_hash,inputs_json)
  values(transition_id,pg_temp.s112(81),pg_temp.s112(71),pg_temp.s112(31),pg_temp.s112(21),
    'resume','update','running',p_n,repeat('8',64),'{}');
  insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,transition_id,
    source_version_id,payload_hash,step_mapping_json,desired_generation,requested_at,acknowledged_at,
    prepared_request_hash,pinned_source_json)
  select serialization_id,pg_temp.s112(81),pg_temp.s112(71),transition_id,version_id,repeat('7',64),
    jsonb_agg(jsonb_build_object('body',step.body_template,'position',step.position,'providerDelay',0,
      'providerStep','0_'||(step.position-1)||'_0','sourceStepId',step.id,
      'sourcePosition',step.position,'subject','Hello {{firstName}}') order by step.position),
    p_n,now(),now(),repeat('6',64),'{}'
  from app.campaign_steps step where campaign_version_id=version_id;
  update app.provider_campaigns set desired_generation=p_n,serialized_version_id=version_id,
    serialized_at=now() where id=pg_temp.s112(81);
  insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,
    subject_id,operation,request_hash,desired_generation,state,resolution,projection,external_id,reason,settled_at)
  values(request_id,pg_temp.s112(81),p_n,'provider_campaign_transition',transition_id,'update',
    repeat('5',64),p_n,'settled','confirmed','current',pg_temp.s112(91)::text,'readback',now());
  return request_id;
end $fn$;

create function pg_temp.s112_member_facet() returns jsonb language sql as $fn$
  select private.load_member_sending_facets(pg_temp.s112(11),pg_temp.s112(1),
    pg_temp.s112(71),array[pg_temp.s112(114)]);
$fn$;
grant execute on function pg_temp.s112_member_facet() to provena_web;

select is((select count(*)::integer from private.sequence_current_plan_steps(pg_temp.s112(120))),2,
  'legacy enrollment reads original plan without a migration backfill');
savepoint before_first_send;
select is(private.refine_sequence_plan_horizon(pg_temp.s112(120)),0,
  'an initial plan without first-send evidence keeps its release estimate');
select pg_temp.confirm_execution(pg_temp.s112(123),'initial-delayed-first-send',now()-interval '1 day');
select private.record_sequence_slot_fulfillment(
  (select id from app.sending_observations where provider_resource_id='initial-delayed-first-send'),1,array[pg_temp.s112(123)]);
select is((select r.ledger_day from app.send_execution_reservations r
  where r.sequence_step_execution_id=pg_temp.s112(202)
    and r.superseded_at is null and r.consumed_at is null and r.released_at is null),
  (select ledger_day from private.plan_remaining_sequence_execution(
    (select policy_snapshot_json from app.send_release_batches where id=pg_temp.s112(117)),
    (now()-interval '1 day')::date,3,now())),
  'initial release follow-up re-anchors to the actual first send without an explicit plan');
select is((select count(*)::integer from app.sequence_send_plans where sequence_enrollment_id=pg_temp.s112(120)),0,
  'first-send refinement preserves the initial plan source and version lineage');
select is((select count(*)::integer from app.send_execution_reservations
  where sequence_step_execution_id=pg_temp.s112(202) and superseded_at is not null),1,
  'initial stale estimate is superseded rather than deleted');
select is((select ledger_day from app.send_release_batches where id=pg_temp.s112(117)),date '2026-09-10',
  'initial refinement never rewrites the original release day');
select is(private.refine_sequence_plan_horizon(pg_temp.s112(120)),0,
  'repeated first-send refinement does not add another future reservation');
savepoint after_initial_refinement;
update app.sequence_enrollments set status='stopped',completed_at=now() where id=pg_temp.s112(120);
select is(private.refine_sequence_plan_horizon(pg_temp.s112(120)),0,
  'a terminal enrollment cannot gain new reservations');
rollback to after_initial_refinement;
update app.send_execution_reservations set released_at=now()
where sequence_step_execution_id=pg_temp.s112(202) and superseded_at is null;
select is(private.refine_sequence_plan_horizon(pg_temp.s112(120)),0,
  'a released obligation is never resurrected by initial refinement');
rollback to before_first_send;
select pg_temp.confirm_execution(pg_temp.s112(123),'before-resume','2026-09-10T12:00:00Z');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s112(120)),'active',
  'one old-version send leaves the enrollment active');
set local role provena_web;
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepPosition}','1',
  'protected Member progress shows the proven first slot, not the next unsent step');
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepCount}','2',
  'before editing the protected Member total matches the original plan');
reset role; set local role provena_migrator;
savepoint before_edit;

-- Logical slot completion must never collapse independently reserved physical
-- retries. Their liability survives a copy replacement and another attempt's send.
savepoint physical_retry;
select is(private.record_sequence_slot_fulfillment((select id from app.sending_observations
  where provider_resource_id='before-resume'),1,array[pg_temp.s112(123)]),'recorded',
  'first-slot physical proof consumes its own current estimate before retry accounting');
insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
select pg_temp.s112(9500),id,campaign_version_id,provider_connection_id,channel,candidacy_id,
  pg_temp.s112(103),'scheduled',timestamptz '2026-12-01T09:00:00Z',2
from app.sequence_enrollments where id=pg_temp.s112(120);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,
  company_id,sending_inbox_id,ledger_day,planned_send_at)
values(pg_temp.s112(9500),pg_temp.s112(120),pg_temp.s112(21),pg_temp.s112(61),
  date '2026-12-01',timestamptz '2026-12-01T09:00:00Z');
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s112(61))),2,
  'two physical attempts at one follow-up retain two reservation identities');
select is(private.replan_provider_campaign_remaining_steps(pg_temp.confirm_copy(9600,3,7)),1,
  'reviewed copy can replan around an independently reserved physical retry');
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s112(61))),3,
  'two new future slots plus the independent historical retry remain liabilities');
select private.record_sequence_slot_fulfillment(pg_temp.confirm_execution((select sequence_step_execution_id
  from private.sequence_current_plan_steps(pg_temp.s112(120)) where provider_position=2),
  'physical-retry-other-send','2026-12-01T10:00:00Z'),2,array[(select sequence_step_execution_id
    from private.sequence_current_plan_steps(pg_temp.s112(120)) where provider_position=2)]);
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s112(61))),2,
  'a proven current-slot send consumes its estimate without consuming another physical retry');
select ok(exists(select 1 from app.send_execution_reservations
  where sequence_step_execution_id=pg_temp.s112(9500) and consumed_at is null
    and superseded_at is null and released_at is null),
  'independent physical retry requires its own send or confirmed cancellation evidence');
rollback to physical_retry;

select is(private.replan_provider_campaign_remaining_steps(pg_temp.confirm_copy(300,3,7)),1,
  'confirmed 2-to-3 update appends a remaining plan');
select is((select campaign_version_id from app.sequence_enrollments where id=pg_temp.s112(120)),pg_temp.s112(101),
  'original enrollment version stays immutable');
select is((select campaign_version_id from app.campaign_memberships where id=pg_temp.s112(114)),pg_temp.s112(101),
  'publication version stays immutable');
select is((select count(*)::integer from private.sequence_current_plan_steps(pg_temp.s112(120))),3,
  'current plan contains the added final position');
set local role provena_web;
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepPosition}','1',
  'adding a follow-up does not advance a Member whose only actual send was step one');
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepCount}','3',
  'protected Member total follows the confirmed three-step plan');
reset role; set local role provena_migrator;
select is((select count(*)::integer from private.sequence_current_plan_steps(pg_temp.s112(120))
  where sequence_step_execution_id is not null),2,'only unsent positions gain new transport candidates');
select is((select status from app.sequence_step_executions where id=pg_temp.s112(202)),'scheduled',
  'old unsent execution remains available to prove delayed old copy');
select is((select scheduled_for from app.sequence_step_executions where id=pg_temp.s112(202)),
  timestamptz '2026-09-14T09:00:00Z','old scheduled history is never rewritten');
select is((select count(*)::integer from app.send_execution_reservations
  where sequence_enrollment_id=pg_temp.s112(120) and superseded_at is null
    and consumed_at is null and released_at is null),2,'exactly two remaining slot reservations exist');
select is(private.replan_provider_campaign_remaining_steps(pg_temp.s112(307)),0,
  'replayed confirmed update creates no second plan or reservation');
select ok(exists(select 1 from private.sequence_execution_plan_source(pg_temp.s112(202))
  where serialization_id=pg_temp.s112(116) and provider_position=2),'old copy retains its original serialization source');

create temporary table remaining_observation(id uuid);
insert into remaining_observation values(pg_temp.confirm_execution(pg_temp.s112(202),'delayed-old-followup','2026-09-15T12:00:00Z'));
select is(private.record_sequence_slot_fulfillment((select id from remaining_observation),2,array[pg_temp.s112(202)]),
  'recorded','proved old copy fulfills its stable new-plan position');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s112(120)),'active',
  'two sends cannot prematurely complete a new three-position plan');
set local role provena_web;
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepPosition}','2',
  'a delayed historical copy advances exactly one logical Member slot');
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepCount}','3',
  'historical copy attribution does not revert the current Member total');
reset role; set local role provena_migrator;
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s112(61))),1,
  'old-version fulfillment consumes the new-version position reservation once');
select is(private.record_sequence_slot_fulfillment((select id from remaining_observation),2,array[pg_temp.s112(202)]),
  'replayed','duplicate fulfillment leaves immutable slot evidence alone');
set local role provena_web;
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepPosition}','2',
  'replayed slot evidence cannot double-count protected Member progress');
reset role; set local role provena_migrator;
select pg_temp.confirm_execution((select sequence_step_execution_id from private.sequence_current_plan_steps(pg_temp.s112(120))
  where provider_position=3),'new-third-step','2026-09-16T12:00:00Z');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s112(120)),'completed_no_response',
  'new final actual send completes across mixed historical versions');
set local role provena_web;
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepPosition}','3',
  'completed mixed-copy history displays the final proven position');
reset role; set local role provena_migrator;
select is(private.replan_provider_campaign_remaining_steps(pg_temp.confirm_copy(400,3,10)),0,
  'a later copy update never adds work to a terminal enrollment');

rollback to before_edit;
-- Model an original three-step sequence to prove removal does not wait for its
-- old unsent final step. These are fixture inputs, not production copy edits.
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.s112(104),pg_temp.s112(101),3,7,null,'<p>Original third</p>','[]');
insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,provider_connection_id,
  channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s112(203),pg_temp.s112(120),pg_temp.s112(101),pg_temp.s112(51),'email',
  (select candidacy_id from s112_candidacy),pg_temp.s112(104),'scheduled','2026-09-17T09:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,
  company_id,sending_inbox_id,ledger_day,planned_send_at)
values(pg_temp.s112(203),pg_temp.s112(120),pg_temp.s112(21),pg_temp.s112(61),'2026-09-17','2026-09-17T09:00:00Z');
select is(private.replan_provider_campaign_remaining_steps(pg_temp.confirm_copy(500,2,1)),1,
  'confirmed 3-to-2 edit appends its smaller plan');
select is((select count(*)::integer from private.sequence_current_plan_steps(pg_temp.s112(120))),2,
  'removed unsent final position is absent only from current planning');
set local role provena_web;
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepPosition}','1',
  'removing a future step cannot fabricate Member progress');
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepCount}','2',
  'protected Member total excludes a removed unsent final step');
reset role; set local role provena_migrator;
select is((select status from app.sequence_step_executions where id=pg_temp.s112(203)),'scheduled',
  'removed old candidate remains historical evidence, not fabricated cancellation');
select ok((select min(planned_send_at)>=now() from app.send_execution_reservations
  where sequence_enrollment_id=pg_temp.s112(120) and superseded_at is null
    and consumed_at is null and released_at is null),'past edited offset moves to a current or future open window');
select pg_temp.confirm_execution((select sequence_step_execution_id from private.sequence_current_plan_steps(pg_temp.s112(120))
  where provider_position=2),'new-last-step',now());
select is((select status::text from app.sequence_enrollments where id=pg_temp.s112(120)),'completed_no_response',
  'removed step cannot strand two-position completion');
set local role provena_web;
select is(pg_temp.s112_member_facet()#>>'{members,0,enrollment,stepPosition}','2',
  'the reduced sequence completes at two of two despite retained older executions');
reset role; set local role provena_migrator;

-- A newly released enrollment may use the reviewed current version even when
-- its publication membership predates that copy. This inserts a new historical
-- enrollment identity; it never changes the old enrollment or publication.
select lives_ok($q$insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,company_id,sending_inbox_id,idempotency_key)
select pg_temp.s112(800),campaign_membership_id,pg_temp.s112(500),candidacy_id,person_id,channel,
  contact_method_id,'pending',provider_connection_id,company_id,sending_inbox_id,'new-reviewed-release'
from app.sequence_enrollments where id=pg_temp.s112(120)$q$,
  'a later enrollment can freeze current release copy against an older publication');
select is((select campaign_version_id from app.campaign_memberships where id=pg_temp.s112(114)),pg_temp.s112(101),
  'new current-version enrollment leaves the earlier publication untouched');

insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.s112(901),pg_temp.s112(21),'Other scope','active','UTC',pg_temp.s112(11));
insert into app.campaigns(id,company_id,role_id,created_by_member_id)
values(pg_temp.s112(902),pg_temp.s112(21),pg_temp.s112(901),pg_temp.s112(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
values(pg_temp.s112(903),pg_temp.s112(902),pg_temp.s112(21),1,1,pg_temp.s112(11),'cpl_edited',repeat('b',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.s112(904),pg_temp.s112(903),1,0,'Other subject','<p>Other body</p>','[]'),
  (pg_temp.s112(905),pg_temp.s112(903),2,1,null,'<p>Other followup</p>','[]');
-- Cross-row lineage is checked at transaction completion for data-only restore.
-- Force those same named constraints here to assert precise adverse outcomes.
set constraints app.sequence_send_plans_scope,app.sequence_send_plan_steps_scope,
  app.sequence_slot_fulfillments_scope,app.sequence_step_executions_plan_insert_scope immediate;
select throws_ok($q$insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,company_id,sending_inbox_id,idempotency_key)
select pg_temp.s112(801),campaign_membership_id,pg_temp.s112(903),candidacy_id,person_id,channel,
  contact_method_id,'pending',provider_connection_id,company_id,sending_inbox_id,'wrong-campaign-release'
from app.sequence_enrollments where id=pg_temp.s112(120)$q$,
  '23514','Enrollment version must belong to its membership campaign.','a foreign campaign version cannot enter initial enrollment');
select throws_ok($q$insert into app.sequence_step_executions(sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
select id,pg_temp.s112(903),provider_connection_id,channel,candidacy_id,pg_temp.s112(904),'scheduled',now(),1
from app.sequence_enrollments where id=pg_temp.s112(120)$q$,
  '23514','Sequence execution has no authorized plan source.','cross-campaign execution without exact plan lineage is refused');
select throws_ok($q$insert into app.sequence_send_plans(sequence_enrollment_id,provider_campaign_id,
  campaign_version_id,serialization_id,control_request_id,policy_snapshot_json,anchor_policy_day)
select pg_temp.s112(800),provider_campaign_id,campaign_version_id,serialization_id,control_request_id,policy_snapshot_json,anchor_policy_day
from app.sequence_send_plans limit 1$q$,'23514','Sequence plan source scope is invalid.',
  'an unreleased other enrollment cannot borrow a confirmed plan source');
select throws_ok($q$insert into app.sequence_send_plan_steps(plan_id,provider_position,campaign_step_id,sequence_step_execution_id)
select id,3,pg_temp.s112(904),pg_temp.s112(123) from app.sequence_send_plans where superseded_at is null$q$,
  '23514','Sequence plan step scope is invalid.','a foreign-version step cannot borrow plan or execution identity');

select is(private.record_sequence_slot_fulfillment(
  (select id from app.sending_observations where provider_resource_id='new-last-step'),1,array[pg_temp.s112(202)]),
  'refused','an execution at a different ordinal cannot certify fulfillment');
select throws_ok($q$insert into app.sequence_slot_fulfillments(observation_id,sequence_enrollment_id,
  provider_position,candidate_execution_ids,occurred_at)
select id,sequence_enrollment_id,2,array[pg_temp.s112(202)],occurred_at+interval '1 minute'
from app.sending_observations where provider_resource_id='new-last-step'$q$,
  '23514','Sequence slot fulfillment scope is invalid.','fulfillment cannot change an observed occurrence time');
select ok(not exists(select 1 from private.sequence_current_plan_steps(pg_temp.s112(800)) where campaign_version_id<>pg_temp.s112(500)),
  'newly released current-version enrollment uses its own initial plan fallback');

select throws_ok($q$update app.sequence_enrollments set campaign_version_id=pg_temp.s112(500)
  where id=pg_temp.s112(120)$q$,'23514','The original enrollment version is immutable.',
  'historical enrollment version cannot be rewritten');
select pg_temp.confirm_copy(700,2,3);
select throws_ok($q$insert into app.sequence_send_plans(sequence_enrollment_id,provider_campaign_id,
  campaign_version_id,serialization_id,control_request_id,policy_snapshot_json,anchor_policy_day,superseded_at)
  select sequence_enrollment_id,provider_campaign_id,pg_temp.s112(101),pg_temp.s112(706),pg_temp.s112(707),
    policy_snapshot_json,anchor_policy_day,now()
  from app.sequence_send_plans limit 1$q$,'23514','Sequence plan source scope is invalid.',
  'a plan cannot claim a different version than its confirmed source');
select throws_ok($q$insert into app.sequence_send_plan_steps(plan_id,provider_position,campaign_step_id,sequence_step_execution_id)
  select id,3,pg_temp.s112(501),null from app.sequence_send_plans where superseded_at is null$q$,
  '23514','Sequence plan step scope is invalid.','wrong position and step source are refused');
select throws_ok($q$update app.sequence_send_plan_steps set provider_position=3$q$,
  '23514','Sequence plan history is immutable.','plan entries cannot rewrite historical identity');
select ok(not has_function_privilege('provena_worker','private.record_sequence_slot_fulfillment(uuid,integer,uuid[])','EXECUTE'),
  'worker cannot fabricate slot proof through a direct helper call');
select ok(not has_table_privilege('provena_worker','app.sequence_send_plans','INSERT'),
  'runtime cannot insert plan lineage directly');
select ok(pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure)
  like '%perform private.replan_provider_campaign_remaining_steps(q.id);%',
  'confirmed current copy settlement invokes replan inside its transaction');
set constraints all immediate;

rollback to before_first_send;
select is(private.replan_provider_campaign_remaining_steps(pg_temp.confirm_copy(600,2,7)),1,
  'an eligible enrollment with no first-send fact receives an original-day fallback plan');
select is((select anchor_policy_day from app.sequence_send_plans where sequence_enrollment_id=pg_temp.s112(120)),
  date '2026-09-10','pre-send plan records its honest original release-day estimate');
select pg_temp.confirm_execution(pg_temp.s112(123),'delayed-first-send',now()-interval '1 day');
-- Exact attribution alone is not the physical-candidate proof API. The real
-- history reducer supplies this same scoped assertion once copy is matched.
select private.record_sequence_slot_fulfillment(
  (select id from app.sending_observations where provider_resource_id='delayed-first-send'),1,array[pg_temp.s112(123)]);
select is((select r.ledger_day from app.send_execution_reservations r
  join private.sequence_current_plan_steps(pg_temp.s112(120)) ps on ps.sequence_step_execution_id=r.sequence_step_execution_id
  where ps.provider_position=2 and r.superseded_at is null and r.consumed_at is null and r.released_at is null),
  (select ledger_day from private.plan_remaining_sequence_execution(
    (select policy_snapshot_json from app.sequence_send_plans where sequence_enrollment_id=pg_temp.s112(120)),
    (now()-interval '1 day')::date,7,now())),
  'first proved send refines only the remaining horizon onto its actual calendar day');
select is((select ledger_day from app.send_release_batches where id=pg_temp.s112(117)),date '2026-09-10',
  'delayed first-send refinement never rewrites the original release day');
select is((select ledger_day from private.plan_remaining_sequence_execution(
  (select policy_snapshot_json from app.send_release_batches where id=pg_temp.s112(117)),
  date '2026-09-11',1,timestamptz '2026-09-11T12:00:00Z')),date '2026-09-14',
  'a Friday sequence start plus one calendar day projects to the Monday window');
set constraints all immediate;

-- Accounting: accepting local intent is not confirmation that provider work
-- ceased. Drain only after the actual claim/dispatch/scoped readback contract.
create temporary table future_stop as select private.stop_enrollment(pg_temp.s112(11),pg_temp.s112(1),
  pg_temp.s112(31),pg_temp.s112(120),pg_temp.s112(119)) result;
select is((select result->>'outcome' from future_stop),'stop_requested','manual Stop records intent before reservation release');
select is(private.release_sequence_future_obligations(pg_temp.s112(120),
  (select (result->>'transitionId')::uuid from future_stop),null),0,
  'unconfirmed local Stop cannot release future liability');
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s112(61))),1,
  'pending Stop keeps its unsent follow-up reserved');
create temporary table future_stop_claim as select * from private.claim_enrollment_control_request(
  (select (result->>'transitionId')::uuid from future_stop),'remaining-plan-stop',pg_temp.s112(950),pg_temp.s112(951),120);
select is((select outcome from future_stop_claim),'claimed','terminal Stop uses the real protected queue claim');
select is(private.mark_enrollment_control_request_dispatched(
  (select (result->>'transitionId')::uuid from future_stop),pg_temp.s112(950)),'dispatched',
  'terminal Stop crosses its exact dispatch fence');
create temporary table before_stop_sent as select sum(sent_count)::integer count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s112(61);
select is((select outcome from private.record_enrollment_stopped(
  (select (result->>'transitionId')::uuid from future_stop),pg_temp.s112(950),
  (select control_generation from future_stop_claim),jsonb_build_object('providerCampaignId',pg_temp.s112(81),
    'scope','lead','observedAt',clock_timestamp(),'leadInterestStatus',-1))),
  'stopped','scoped provider confirmation settles terminal Stop');
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s112(61))),0,
  'confirmed terminal Stop releases only the still-unsent future obligation');
select is((select sum(sent_count)::integer from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s112(61)),
  (select count from before_stop_sent),'confirmed Stop never refunds observed physical send count');
select is(private.release_sequence_future_obligations(pg_temp.s112(120),
  (select (result->>'transitionId')::uuid from future_stop),null),0,'confirmed Stop replay cannot release twice');
-- Model a retained pre-upgrade estimate beside already confirmed Stop evidence.
-- Replaying that exact receipt repairs accounting without another provider call.
-- The estimate sits on a day after every reservation the step already holds:
-- the plan is built from the clock, so a fixed date eventually collides with
-- the step's released reservation for that day.
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,
  company_id,sending_inbox_id,ledger_day,planned_send_at)
select ps.sequence_step_execution_id,pg_temp.s112(120),pg_temp.s112(21),pg_temp.s112(61),
  estimate.ledger_day,(estimate.ledger_day+time '09:00') at time zone 'UTC'
from private.sequence_current_plan_steps(pg_temp.s112(120)) ps
cross join lateral (select max(reservation.ledger_day)+30 as ledger_day from app.send_execution_reservations reservation
  where reservation.sequence_step_execution_id=ps.sequence_step_execution_id) estimate
where ps.provider_position=2;
select is((select outcome from private.record_enrollment_stopped(
  (select (result->>'transitionId')::uuid from future_stop),pg_temp.s112(950),
  (select control_generation from future_stop_claim),jsonb_build_object('providerCampaignId',pg_temp.s112(81),
    'scope','lead','observedAt',clock_timestamp(),'leadInterestStatus',-1))),
  'already_settled','a confirmed Stop retains its replay contract');
select is((select count(*)::integer from private.sending_outstanding_obligations(pg_temp.s112(61))),0,
  'replayed confirmed evidence also repairs a retained older future estimate');
select ok(pg_get_functiondef('private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)'::regprocedure)
  like '%order by connection.id for key share;%','reply identity read does not deadlock day health fencing');
select ok(pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure)
  like '%from app.provider_connections where id=p.provider_connection_id for no key update;%'
  and pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure)
  like '%from app.provider_campaigns where id=q.provider_campaign_id for no key update;%',
  'confirmed-update locks still exclude health and desired-state mutations while allowing identity FKs');
-- An enrollment keeps its release version after reviewed campaign copy changes.
-- Recoverable Member Resume must use its confirmed current plan, not rewrite
-- that history or bypass the existing health, hold and dispatch fences.
rollback to before_first_send;
select is(private.replan_provider_campaign_remaining_steps(pg_temp.confirm_copy(9800,3,7)),1,
  'Member Resume fixture has a confirmed edited remaining plan');
update app.campaigns set status='launched',launched_version_id=pg_temp.s112(9800),
  launched_at=now(),client_reviewed_version_id=pg_temp.s112(9800),
  client_reviewed_by_member_id=pg_temp.s112(11),client_reviewed_at=now()
where id=pg_temp.s112(71);
update app.provider_campaigns set launch_state='live',desired_state='active',observed_state='active',
  observed_generation=desired_generation where id=pg_temp.s112(81);
update app.provider_connections set last_health_check_at=now() where id=pg_temp.s112(51);
update app.sending_inboxes set warmup_health_score=99,health_status='healthy' where id=pg_temp.s112(61);
update app.campaign_memberships set status='enrolled' where id=pg_temp.s112(114);
update app.sequence_enrollments set status='paused',paused_at=now() where id=pg_temp.s112(120);
select private.apply_enrollment_hold(pg_temp.s112(120),'mailbox_unusable',null,'system',null,null);
set local role provena_web;
create temporary table replanned_member_resume as select private.resume_enrollment(
  pg_temp.s112(11),pg_temp.s112(1),pg_temp.s112(31),pg_temp.s112(120),pg_temp.s112(9890)) result;
grant select on replanned_member_resume to provena_migrator,provena_worker;
select is((select result->>'outcome' from replanned_member_resume),'resume_requested',
  'protected Member command records Resume after a recovered mailbox and edited campaign');
reset role; set local role provena_migrator;
select ok(private.enrollment_resume_is_eligible(
  (select (result->>'transitionId')::uuid from replanned_member_resume)),
  'current confirmed remaining plan makes the original-version enrollment eligible');
savepoint resume_health_guard;
update app.sending_inboxes set health_status='halted' where id=pg_temp.s112(61);
select ok(not private.enrollment_resume_is_eligible(
  (select (result->>'transitionId')::uuid from replanned_member_resume)),
  'a confirmed plan cannot bypass current mailbox health');
rollback to resume_health_guard;
savepoint resume_serialization_guard;
update app.provider_campaigns set serialized_version_id=pg_temp.s112(101) where id=pg_temp.s112(81);
select ok(not private.enrollment_resume_is_eligible(
  (select (result->>'transitionId')::uuid from replanned_member_resume)),
  'a current plan cannot resume against a different provider serialization');
rollback to resume_serialization_guard;
savepoint resume_original_version_guard;
update app.campaigns set current_version_id=pg_temp.s112(101),launched_version_id=pg_temp.s112(101),
  client_reviewed_version_id=pg_temp.s112(101) where id=pg_temp.s112(71);
select ok(not private.enrollment_resume_is_eligible(
  (select (result->>'transitionId')::uuid from replanned_member_resume)),
  'matching original enrollment copy cannot bypass an incompatible current plan');
rollback to resume_original_version_guard;
set local role provena_worker;
create temporary table replanned_resume_claim as select * from private.claim_enrollment_control_request(
  (select (result->>'transitionId')::uuid from replanned_member_resume),
  'replanned-member-resume',pg_temp.s112(9891),pg_temp.s112(9892),120);
grant select on replanned_resume_claim to provena_migrator;
select is((select outcome from replanned_resume_claim),'claimed',
  'worker claims Member Resume with immutable original and confirmed current plan versions');
select is(private.mark_enrollment_control_request_dispatched(
  (select (result->>'transitionId')::uuid from replanned_member_resume),pg_temp.s112(9891)),
  'dispatched','replanned Member Resume passes the exact worker dispatch fence');
select is((select outcome from private.record_enrollment_resumed(
  (select (result->>'transitionId')::uuid from replanned_member_resume),pg_temp.s112(9891),
  (select control_generation from replanned_resume_claim),jsonb_build_object(
    'providerCampaignId',pg_temp.s112(81),'scope','lead','observedAt',clock_timestamp(),
    'leadState','active','leadInterestStatus',null))),
  'resumed','actual scoped readback confirms the replanned Member Resume');
reset role; set local role provena_migrator;
select is((select status::text from app.sequence_enrollments where id=pg_temp.s112(120)),
  'active','confirmed Member Resume returns the same enrollment to active');
select is((select campaign_version_id from app.sequence_enrollments where id=pg_temp.s112(120)),
  pg_temp.s112(101),'Member Resume never rewrites the original enrollment version');
select ok(exists(select 1 from app.schema_revisions where revision='20261028000029' and minimum_runtime_revision='20261021042258'),
  'initial reservation refinement preserves the runtime floor');
select ok(not has_function_privilege('provena_worker','private.refine_sequence_plan_horizon(uuid)','EXECUTE'),
  'runtime cannot fabricate reservation refinements directly');
select * from finish();
rollback;
