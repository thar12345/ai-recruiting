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


-- Restore a real historical plan shape after its provider moved on and the
-- enrollment became terminal. Cross-table INSERT order mirrors data-only
-- restore: executions can precede plan headers and their step mappings.
select pg_temp.confirm_copy(300,3,7);
select pg_temp.confirm_copy(400,2,3);
update app.sequence_enrollments set status='stopped',completed_at=now() where id=pg_temp.s112(120);
create temporary table restore_plan(id uuid primary key) on commit drop;
insert into restore_plan values(pg_temp.s112(8000));
select lives_ok($restore$
  insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
    provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
  select pg_temp.s112(8000+step.position),enrollment.id,step.campaign_version_id,
    enrollment.provider_connection_id,enrollment.channel,enrollment.candidacy_id,step.id,
    'cancelled',timestamptz '2026-09-15T09:00:00Z',1
  from app.sequence_enrollments enrollment cross join app.campaign_steps step
  where enrollment.id=pg_temp.s112(120) and step.campaign_version_id=pg_temp.s112(300);
$restore$,'data-only restore may insert cross-version execution before its historical plan');
select lives_ok($restore$
  insert into app.sequence_send_plans(id,sequence_enrollment_id,provider_campaign_id,
    campaign_version_id,serialization_id,control_request_id,policy_snapshot_json,
    anchor_policy_day,created_at,superseded_at)
  select pg_temp.s112(8000),pg_temp.s112(120),pg_temp.s112(81),pg_temp.s112(300),
    pg_temp.s112(306),pg_temp.s112(307),policy_snapshot_json,date '2026-09-10',
    timestamptz '2026-09-14T09:00:00Z',timestamptz '2026-09-15T09:00:00Z'
  from app.send_release_batches where id=pg_temp.s112(117);
$restore$,'terminal enrollment and superseded copy retain restorable immutable plan history');
insert into app.sequence_send_plan_steps(plan_id,provider_position,campaign_step_id,sequence_step_execution_id)
select pg_temp.s112(8000),position,id,pg_temp.s112(8000+position)
from app.campaign_steps where campaign_version_id=pg_temp.s112(300);
select lives_ok('set constraints all immediate',
  'completed restore validates the exact historical execution, version, plan and receipt scope');
select is((select count(*)::integer from app.sequence_send_plan_steps where plan_id=pg_temp.s112(8000)),3,
  'all restored historical positions remain available after validation');

set constraints all deferred;
insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
select pg_temp.s112(9002),id,pg_temp.s112(400),provider_connection_id,channel,candidacy_id,
  pg_temp.s112(402),'cancelled',timestamptz '2026-09-16T09:00:00Z',1
from app.sequence_enrollments where id=pg_temp.s112(120);
insert into app.sequence_send_plans(id,sequence_enrollment_id,provider_campaign_id,
  campaign_version_id,serialization_id,control_request_id,policy_snapshot_json,anchor_policy_day)
select pg_temp.s112(9000),pg_temp.s112(120),pg_temp.s112(81),pg_temp.s112(400),
  pg_temp.s112(406),pg_temp.s112(407),policy_snapshot_json,date '2026-09-10'
from app.send_release_batches where id=pg_temp.s112(117);
select lives_ok($restore$
  insert into app.sequence_send_plan_steps(plan_id,provider_position,campaign_step_id,sequence_step_execution_id)
  values(pg_temp.s112(9000),1,pg_temp.s112(401),null),
    (pg_temp.s112(9000),2,pg_temp.s112(402),pg_temp.s112(9002));
$restore$,'a restored null execution pointer may precede its proven historical slot fact');
insert into app.sending_observations(id,provider_connection_id,provider,kind,source,
  provider_resource_type,provider_resource_id,occurred_at,evidence_sha256,association_state,
  sequence_enrollment_id,application_state,applied_at,correlation_id)
values(pg_temp.s112(9009),pg_temp.s112(51),'instantly','send','reconcile','email',
  'restored-slot-proof','2026-09-14T10:00:00Z',repeat('c',64),'attributed',
  pg_temp.s112(120),'applied','2026-09-14T10:00:00Z',pg_temp.s112(119));
insert into app.sequence_slot_fulfillments(observation_id,sequence_enrollment_id,
  provider_position,candidate_execution_ids,occurred_at)
values(pg_temp.s112(9009),pg_temp.s112(120),1,array[pg_temp.s112(8001)],'2026-09-14T10:00:00Z');
select lives_ok('set constraints all immediate',
  'the restored plan-step and slot-proof dependency cycle validates with every trigger enabled');
select is((select sequence_step_execution_id from app.sequence_send_plan_steps
  where plan_id=pg_temp.s112(9000) and provider_position=1),null::uuid,
  'restore preserves the absence of an invented new-version execution for a fulfilled position');
select is((select candidate_execution_ids from app.sequence_slot_fulfillments
  where observation_id=pg_temp.s112(9009)),array[pg_temp.s112(8001)],
  'restored slot proof retains the exact historical execution candidate');
select throws_ok($bad$update app.sequence_step_executions set campaign_step_id=pg_temp.s112(802)
  where id=pg_temp.s112(9002)$bad$,'23514','Sequence execution source is immutable.',
  'historical source edits are still refused immediately');

set constraints all deferred;
set constraints app.sequence_send_plans_scope,app.sequence_send_plan_steps_scope,
  app.sequence_slot_fulfillments_scope,app.sequence_step_executions_plan_insert_scope immediate;
select pg_temp.confirm_copy(500,2,3);
select throws_ok($bad$
  insert into app.sequence_step_executions(sequence_enrollment_id,campaign_version_id,
    provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
  select id,pg_temp.s112(500),provider_connection_id,channel,candidacy_id,
    pg_temp.s112(501),'scheduled',now(),1 from app.sequence_enrollments where id=pg_temp.s112(120);
$bad$,'23514','Sequence execution has no authorized plan source.',
  'deferral never permits an execution without a same-scope confirmed plan');
select throws_ok($bad$
  insert into app.sequence_send_plans(sequence_enrollment_id,provider_campaign_id,campaign_version_id,
    serialization_id,control_request_id,policy_snapshot_json,anchor_policy_day,superseded_at)
  select pg_temp.s112(120),pg_temp.s112(81),pg_temp.s112(300),pg_temp.s112(506),pg_temp.s112(507),
    policy_snapshot_json,date '2026-09-10',now() from app.send_release_batches where id=pg_temp.s112(117);
$bad$,'23514','Sequence plan source scope is invalid.',
  'a restored plan cannot claim a version absent from its exact confirmed serialization');
select is(private.replan_provider_campaign_remaining_steps(pg_temp.s112(507)),0,
  'the live replan command still refuses to append work to a terminal enrollment');
select throws_ok($bad$select private.replan_provider_campaign_remaining_steps(pg_temp.s112(307))$bad$,
  '23514','Remaining sequence replan requires a confirmed current copy update.',
  'the live command cannot reuse historical receipts as current provider authority');
select ok(not has_table_privilege('provena_worker','app.sequence_send_plans','INSERT')
  and not has_table_privilege('provena_web','app.sequence_send_plan_steps','INSERT'),
  'restore-safe constraints grant no runtime table write capability');
select is((select count(*)::integer from pg_trigger trigger_row
  where trigger_row.tgname in ('sequence_send_plans_scope','sequence_send_plan_steps_scope',
    'sequence_slot_fulfillments_scope','sequence_step_executions_plan_insert_scope')
    and trigger_row.tgdeferrable and trigger_row.tginitdeferred and trigger_row.tgenabled='O'),4,
  'all four cross-table scope constraints validate ordinary data-only restore at commit');
select * from finish();
rollback;
