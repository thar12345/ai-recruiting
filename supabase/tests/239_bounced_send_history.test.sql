begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261026070456' and minimum_runtime_revision='20261021042258'),'bounce history repair preserves the existing runtime floor');
select ok(pg_catalog.has_function_privilege('provena_worker','private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)','EXECUTE'),'worker retains the acknowledgement door');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),('provena_web'),('provena_release_operator'),('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,'private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)','EXECUTE')),'other roles cannot acknowledge private send history');
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s26(n integer) returns uuid language sql immutable as $fn$
  select ('66000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s26(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s26(11),pg_temp.s26(1),'snd26-member@example.test','SND26 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s26(21),'SND26 Company','snd26-company','UTC',pg_temp.s26(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s26(31),pg_temp.s26(21),'SND26 Role','active','UTC',pg_temp.s26(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s26(51),'instantly','global','global','Synthetic Instantly','connected',
    '{"preserved":{"owner":"probe"}}','{}',now(),pg_temp.s26(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provider_connection_id,created_by_member_id) values
  (pg_temp.s26(41),pg_temp.s26(21),pg_temp.s26(31),'example.test'::extensions.citext,
    'warming',now()-interval '30 days',pg_temp.s26(51),pg_temp.s26(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at,
    warmup_started_at) values
  (pg_temp.s26(61),pg_temp.s26(41),pg_temp.s26(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s26(51),'2026-08-02T00:00:00Z','2026-08-03T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s26(71),pg_temp.s26(21),pg_temp.s26(31),pg_temp.s26(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
    internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s26(82),pg_temp.s26(51),'campaign','provider_campaign',pg_temp.s26(81),
    pg_temp.s26(91)::text,'{}','2026-08-01T00:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,provider_mapping_id,launch_state,desired_state,
    desired_generation,created_at) values
  (pg_temp.s26(81),pg_temp.s26(71),pg_temp.s26(31),pg_temp.s26(21),pg_temp.s26(61),
    pg_temp.s26(51),pg_temp.s26(82),'created','inactive',1,'2026-08-03T00:00:00Z');

-- One fully scoped provisional send. The immutable serialization carries the
-- exact provider payload; the release member carries the recipient merge value.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s26(101),pg_temp.s26(71),pg_temp.s26(21),1,1,pg_temp.s26(11),
    'cpl_edited',repeat('1',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s26(102),pg_temp.s26(101),1,0,'Hello {first_name}',
    '<p>Hello' || pg_catalog.chr(160) || '{first_name} &amp; team</p>','["{first_name}"]'),
  (pg_temp.s26(103),pg_temp.s26(101),2,3,null,'<p>Following up</p>','[]');
update app.campaigns set current_version_id=pg_temp.s26(101) where id=pg_temp.s26(71);
insert into app.people(id,full_name) values(pg_temp.s26(111),'Ada Synthetic');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.s26(112),pg_temp.s26(111),'personal','ada@example.test',
    'ada@example.test','verified','2026-09-10T10:00:00Z','2026-09-10T09:00:00Z',
    '2026-09-10T10:00:00Z');
select candidacy_id into temporary table s26_candidacy from private.open_candidacy(
  pg_temp.s26(31),pg_temp.s26(111),'system',null,null,null,null,'snd26_fixture',null,
  '2026-09-10T09:00:00Z',null,null);
select outcome into temporary table s26_transition from private.transition_candidate((select candidacy_id from s26_candidacy),
  'cpl_approved','member',pg_temp.s26(11),null,null,null,'review_action',null,null,
  null,'2026-09-10T09:05:00Z',null,null,null);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s26(113),pg_temp.s26(71),pg_temp.s26(101),pg_temp.s26(11),'snd26-attribution',
    '2026-09-10T09:10:00Z',private.campaign_publication_request_hash(
      array[(select candidacy_id from s26_candidacy)]));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s26(114),pg_temp.s26(71),pg_temp.s26(101),pg_temp.s26(113),
    (select candidacy_id from s26_candidacy),pg_temp.s26(31),pg_temp.s26(111),
    'email_eligible','2026-09-10T09:10:00Z',pg_temp.s26(112));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values
  (pg_temp.s26(115),pg_temp.s26(81),pg_temp.s26(71),pg_temp.s26(31),pg_temp.s26(21),
    'launch','serialise','done',1,repeat('2',64),
    jsonb_build_object('campaignVersionId',pg_temp.s26(101)),'2026-09-10T09:20:00Z');
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,
  requested_at,acknowledged_at,prepared_request_hash,pinned_source_json) values
  (pg_temp.s26(116),pg_temp.s26(81),pg_temp.s26(71),pg_temp.s26(115),pg_temp.s26(101),
    repeat('3',64),jsonb_build_array(jsonb_build_object('body','<p>Hello' || pg_catalog.chr(160) || '{{firstName}} &amp; team</p>',
      'position',1,'providerDelay',3,'providerStep','0_0_0','sourceStepId',pg_temp.s26(102),
      'sourcePosition',1,'subject','Hello {{firstName}}'),jsonb_build_object('body','<p>Following up</p>',
      'position',2,'providerDelay',0,'providerStep','0_1_0','sourceStepId',pg_temp.s26(103),
      'sourcePosition',2,'subject','')),1,'2026-09-10T09:15:00Z',
    '2026-09-10T09:20:00Z',repeat('4',64),'{}');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count) values
  (pg_temp.s26(21),pg_temp.s26(61),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0);
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id,settled_at)
select pg_temp.s26(117),pg_temp.s26(21),pg_temp.s26(31),pg_temp.s26(71),pg_temp.s26(101),
  pg_temp.s26(81),pg_temp.s26(61),'2026-09-10',pg_temp.s26(118),'attribution',repeat('5',64),
  pg_temp.s26(116),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.s26(119),'2026-09-10T09:30:00Z'
from app.mailbox_send_ledger as ledger where ledger.sending_inbox_id=pg_temp.s26(61)
  and ledger.policy_day='2026-09-10';
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,release_batch_id,released_at,enrolled_at,idempotency_key) values
  (pg_temp.s26(120),pg_temp.s26(114),pg_temp.s26(101),
    (select candidacy_id from s26_candidacy),pg_temp.s26(111),'email',pg_temp.s26(112),
    'active',pg_temp.s26(51),pg_temp.s26(21),pg_temp.s26(61),pg_temp.s26(117),
    '2026-09-10T09:30:00Z','2026-09-10T09:30:00Z','snd26-enrollment');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,
  sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
  normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at) values
  (pg_temp.s26(117),pg_temp.s26(61),pg_temp.s26(120),pg_temp.s26(114),
    (select candidacy_id from s26_candidacy),pg_temp.s26(111),pg_temp.s26(112),
    'ada@example.test','Ada','accepted','per_item_response','lead-1',
    '2026-09-10T09:30:00Z');
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,
  person_id,provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values
  (pg_temp.s26(61),pg_temp.s26(21),'ada@example.test',pg_temp.s26(111),pg_temp.s26(81),
    pg_temp.s26(120),'lead-1','2026-09-10T09:30:00Z');
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,
  provider_connection_id,status) values
  (pg_temp.s26(121),pg_temp.s26(21),pg_temp.s26(31),(select candidacy_id from s26_candidacy),
    pg_temp.s26(71),'email',pg_temp.s26(51),'open');
insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,
  role_id,candidacy_id,campaign_id) values
  (pg_temp.s26(120),pg_temp.s26(121),pg_temp.s26(21),pg_temp.s26(31),
    (select candidacy_id from s26_candidacy),pg_temp.s26(71));


insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s26(123),pg_temp.s26(120),pg_temp.s26(101),pg_temp.s26(51),'email',
  (select candidacy_id from s26_candidacy),pg_temp.s26(102),'scheduled','2026-09-10T12:00:00Z',1);

insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s26(124),pg_temp.s26(120),pg_temp.s26(101),pg_temp.s26(51),'email',
  (select candidacy_id from s26_candidacy),pg_temp.s26(103),'scheduled','2026-09-13T12:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,company_id,
  sending_inbox_id,ledger_day,planned_send_at)
select id,sequence_enrollment_id,pg_temp.s26(21),pg_temp.s26(61),scheduled_for::date,scheduled_for
from app.sequence_step_executions where sequence_enrollment_id=pg_temp.s26(120);
set constraints all immediate;

create function pg_temp.webhook(resource text, occurred timestamptz, digest text, mailbox text default 'sender@example.test', recipient text default 'ada@example.test')
returns uuid language plpgsql as $fn$
declare inbox_id uuid:=pg_catalog.gen_random_uuid(); result_id uuid; dedupe_id uuid;
begin
  insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
  values(pg_temp.s26(51),'email_sent',digest,digest,pg_catalog.now()+interval '7 days') returning id into dedupe_id;
  insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
    payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
  values(inbox_id,pg_temp.s26(51),'instantly',dedupe_id,'email_sent','{}',digest,
    occurred,occurred,occurred,occurred+interval '30 days',pg_temp.s26(119));
  select observation_id into result_id from private.record_sending_observation(
    pg_temp.s26(51),'send','webhook',inbox_id,case when resource is null then null else 'email' end,resource,occurred,occurred,digest,
    pg_temp.s26(120),null,pg_temp.s26(119),null,pg_temp.s26(91)::text,
    mailbox,recipient,null);
  return result_id;
end
$fn$;
create function pg_temp.confirm(observation uuid)
returns text language sql as $fn$
  select outcome from private.record_send_confirmed(pg_temp.s26(120),observation,
    null,null,null,(select occurred_at from app.sending_observations where id=observation),
    (select occurred_at from app.sending_observations where id=observation),pg_temp.s26(119));
$fn$;



select pg_temp.webhook('bounced-send','2026-09-10T12:00:00Z',repeat('a',64)) id into temporary table sent_report;
select is(pg_temp.confirm((select id from sent_report)),'recorded','send callback creates a provisional message before copy attribution');
select message_id into temporary table sent_message from app.message_delivery_events where sending_observation_id=(select id from sent_report);

-- A bounce can bind the execution while the send still awaits exact copy.
insert into app.webhook_dedupe_keys(id,provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
values(pg_temp.s26(200),pg_temp.s26(51),'email_bounced',repeat('b',64),'bounce',now()+interval '7 days');
insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
  payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
values(pg_temp.s26(201),pg_temp.s26(51),'instantly',pg_temp.s26(200),'email_bounced','{}',repeat('b',64),
  '2026-09-10T12:00:10Z','2026-09-10T12:00:10Z','2026-09-10T12:00:10Z','2026-10-10T12:00:10Z',pg_temp.s26(119));
select observation_id id into temporary table bounce_report from private.record_sending_observation(
  pg_temp.s26(51),'hard_bounce','webhook',pg_temp.s26(201),null,null,
  '2026-09-10T12:00:10Z','2026-09-10T12:00:10Z',repeat('b',64),pg_temp.s26(120),
  null,pg_temp.s26(119),1,pg_temp.s26(91)::text,'sender@example.test','ada@example.test',null);
grant select on sent_report,sent_message,bounce_report to provena_worker;
set local role provena_worker;
select is((select outcome from private.record_hard_bounce((select id from bounce_report),pg_temp.s26(119))),
  'recorded','bounce is reduced before the send copy arrives');
select outcome from private.mark_sending_observation_applied((select id from bounce_report),'2026-09-10T12:01:00Z');
set local role provena_migrator;
select message_id into temporary table bounce_message from app.message_delivery_events where sending_observation_id=(select id from bounce_report);
select isnt((select message_id from bounce_message),(select message_id from sent_message),'bounce and provisional send have separate message records');
select is((select message_id from app.sequence_step_executions where id=pg_temp.s26(123)),(select message_id from bounce_message),'execution preserves the bounce message link');
create temporary table history_before as select
  (select count(*) from app.messages) message_count,
  (select sum(sent_count) from app.mailbox_send_ledger) sent_count,
  (select count(*) from app.outbox_events) outbox_count;
set local role provena_worker;
select is((select outcome from private.settle_sending_observation_attribution(
  (select id from sent_report),pg_temp.s26(123),pg_temp.s26(101),(select message_id from sent_message),
  'bounced-rfc','<p>Hello Ada & team</p>','Hello Ada','2026-09-10T12:05:00Z','0_0_0')),
  'settled','exact provider copy settles the send without repointing the bounce');
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s26(51),
  'bounced-send','bounced-rfc',pg_temp.s26(91)::text,'sender@example.test','ada@example.test',
  '0_0_0','Hello Ada','<p>Changed copy</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array[(select id from sent_report)],null,'2026-09-10T12:05:00Z')),
  'failed','bounce linkage cannot authorize different sent copy');
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s26(51),
  'bounced-send','bounced-rfc',pg_temp.s26(91)::text,'sender@example.test','other@example.test',
  '0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array[(select id from sent_report)],null,'2026-09-10T12:05:00Z')),
  'failed','bounce linkage cannot authorize another recipient');
set local role provena_migrator;
update app.messages set external_message_id='different-bounce-rfc' where id=(select message_id from bounce_message);
set local role provena_worker;
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s26(51),
  'bounced-send','bounced-rfc',pg_temp.s26(91)::text,'sender@example.test','ada@example.test',
  '0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array[(select id from sent_report)],null,'2026-09-10T12:05:00Z')),
  'failed','a contradictory bounce identity cannot prove the send');
set local role provena_migrator;
update app.messages set external_message_id=null where id=(select message_id from bounce_message);
set local role provena_worker;
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s26(51),
  'bounced-send','bounced-rfc',pg_temp.s26(91)::text,'sender@example.test','ada@example.test',
  '0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array[(select id from sent_report)],null,'2026-09-10T12:05:00Z')),
  'acknowledged','a proven send remains acknowledgeable when its execution preserves bounce evidence');
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s26(51),
  'bounced-send','bounced-rfc',pg_temp.s26(91)::text,'sender@example.test','ada@example.test',
  '0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array[(select id from sent_report)],null,'2026-09-10T12:06:00Z')),
  'already_acknowledged','history acknowledgement replays idempotently');
select is((select value->>'state' from private.list_relevant_provisional_sends(pg_temp.s26(51),
  jsonb_build_array(jsonb_build_object('providerResourceId','bounced-send','externalMessageId','bounced-rfc',
    'providerCampaignId',pg_temp.s26(91)::text,'mailboxAddress','sender@example.test','recipientAddress','ada@example.test',
    'providerStep','0_0_0','subject','Hello Ada','bodyText','<p>Hello Ada & team</p>',
    'occurredAt','2026-09-10T12:00:00Z','createdAt','2026-09-10T12:00:05Z')),8,50,60000)),
  'already_consumed','the next history page replay can advance beyond the old send');
select is((select outcome from private.record_hard_bounce((select id from bounce_report),pg_temp.s26(119))),
  'duplicate','acknowledgement does not break bounce replay');
set local role provena_migrator;
select is((select status from app.sequence_enrollments where id=pg_temp.s26(120)),'bounced','recipient remains blocked by the bounce');
select is((select message_id from app.sequence_step_executions where id=pg_temp.s26(123)),(select message_id from bounce_message),'bounce evidence remains linked after acknowledgement');
select is((select count(*) from app.messages),(select message_count from history_before),'history recovery creates no extra message');
select is((select sum(sent_count) from app.mailbox_send_ledger),(select sent_count from history_before),'history recovery does not increment send counts');
select is((select count(*) from app.outbox_events),(select outbox_count from history_before),'history recovery creates no send intent');
select * from finish();
rollback;
