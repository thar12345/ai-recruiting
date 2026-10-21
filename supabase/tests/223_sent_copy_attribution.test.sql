-- Retained provider HTML resolves a sequence slot without weakening identity or copy checks.
begin;
select plan(29);
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s23(n integer) returns uuid language sql immutable as $fn$
  select ('65000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s23(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s23(11),pg_temp.s23(1),'snd23-member@example.test','SND23 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s23(21),'SND23 Company','snd23-company','UTC',pg_temp.s23(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s23(31),pg_temp.s23(21),'SND23 Role','active','UTC',pg_temp.s23(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s23(51),'instantly','global','global','Synthetic Instantly','connected',
    '{"preserved":{"owner":"probe"}}','{}',now(),pg_temp.s23(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provider_connection_id,created_by_member_id) values
  (pg_temp.s23(41),pg_temp.s23(21),pg_temp.s23(31),'example.test'::extensions.citext,
    'warming',now()-interval '30 days',pg_temp.s23(51),pg_temp.s23(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at,
    warmup_started_at) values
  (pg_temp.s23(61),pg_temp.s23(41),pg_temp.s23(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s23(51),'2026-08-02T00:00:00Z','2026-08-03T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s23(71),pg_temp.s23(21),pg_temp.s23(31),pg_temp.s23(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
    internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s23(82),pg_temp.s23(51),'campaign','provider_campaign',pg_temp.s23(81),
    pg_temp.s23(91)::text,'{}','2026-08-01T00:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,provider_mapping_id,launch_state,desired_state,
    desired_generation,created_at) values
  (pg_temp.s23(81),pg_temp.s23(71),pg_temp.s23(31),pg_temp.s23(21),pg_temp.s23(61),
    pg_temp.s23(51),pg_temp.s23(82),'created','inactive',1,'2026-08-03T00:00:00Z');

-- One fully scoped provisional send. The immutable serialization carries the
-- exact provider payload; the release member carries the recipient merge value.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s23(101),pg_temp.s23(71),pg_temp.s23(21),1,1,pg_temp.s23(11),
    'cpl_edited',repeat('1',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s23(102),pg_temp.s23(101),1,0,'Hello {first_name}',
    '<p>Hello' || pg_catalog.chr(160) || '{first_name}</p>','["{first_name}"]'),
  (pg_temp.s23(103),pg_temp.s23(101),2,3,null,'<p>Following up</p>','[]');
update app.campaigns set current_version_id=pg_temp.s23(101) where id=pg_temp.s23(71);
insert into app.people(id,full_name) values(pg_temp.s23(111),'Ada Synthetic');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.s23(112),pg_temp.s23(111),'personal','ada@example.test',
    'ada@example.test','verified','2026-09-10T10:00:00Z','2026-09-10T09:00:00Z',
    '2026-09-10T10:00:00Z');
select candidacy_id into temporary table s23_candidacy from private.open_candidacy(
  pg_temp.s23(31),pg_temp.s23(111),'system',null,null,null,null,'snd23_fixture',null,
  '2026-09-10T09:00:00Z',null,null);
select outcome into temporary table s23_transition from private.transition_candidate((select candidacy_id from s23_candidacy),
  'cpl_approved','member',pg_temp.s23(11),null,null,null,'review_action',null,null,
  null,'2026-09-10T09:05:00Z',null,null,null);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s23(113),pg_temp.s23(71),pg_temp.s23(101),pg_temp.s23(11),'snd23-attribution',
    '2026-09-10T09:10:00Z',private.campaign_publication_request_hash(
      array[(select candidacy_id from s23_candidacy)]));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s23(114),pg_temp.s23(71),pg_temp.s23(101),pg_temp.s23(113),
    (select candidacy_id from s23_candidacy),pg_temp.s23(31),pg_temp.s23(111),
    'email_eligible','2026-09-10T09:10:00Z',pg_temp.s23(112));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values
  (pg_temp.s23(115),pg_temp.s23(81),pg_temp.s23(71),pg_temp.s23(31),pg_temp.s23(21),
    'launch','serialise','done',1,repeat('2',64),
    jsonb_build_object('campaignVersionId',pg_temp.s23(101)),'2026-09-10T09:20:00Z');
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,
  requested_at,acknowledged_at,prepared_request_hash,pinned_source_json) values
  (pg_temp.s23(116),pg_temp.s23(81),pg_temp.s23(71),pg_temp.s23(115),pg_temp.s23(101),
    repeat('3',64),jsonb_build_array(jsonb_build_object('body','<p>Hello' || pg_catalog.chr(160) || '{{firstName}}</p>',
      'position',1,'providerDelay',3,'providerStep','0_0_0','sourceStepId',pg_temp.s23(102),
      'sourcePosition',1,'subject','Hello {{firstName}}'),jsonb_build_object('body','<p>Following up</p>',
      'position',2,'providerDelay',0,'providerStep','0_1_0','sourceStepId',pg_temp.s23(103),
      'sourcePosition',2,'subject','Hello {{firstName}}')),1,'2026-09-10T09:15:00Z',
    '2026-09-10T09:20:00Z',repeat('4',64),'{}');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count) values
  (pg_temp.s23(21),pg_temp.s23(61),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0);
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id,settled_at)
select pg_temp.s23(117),pg_temp.s23(21),pg_temp.s23(31),pg_temp.s23(71),pg_temp.s23(101),
  pg_temp.s23(81),pg_temp.s23(61),'2026-09-10',pg_temp.s23(118),'attribution',repeat('5',64),
  pg_temp.s23(116),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.s23(119),'2026-09-10T09:30:00Z'
from app.mailbox_send_ledger as ledger where ledger.sending_inbox_id=pg_temp.s23(61)
  and ledger.policy_day='2026-09-10';
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,release_batch_id,released_at,enrolled_at,idempotency_key) values
  (pg_temp.s23(120),pg_temp.s23(114),pg_temp.s23(101),
    (select candidacy_id from s23_candidacy),pg_temp.s23(111),'email',pg_temp.s23(112),
    'active',pg_temp.s23(51),pg_temp.s23(21),pg_temp.s23(61),pg_temp.s23(117),
    '2026-09-10T09:30:00Z','2026-09-10T09:30:00Z','snd23-enrollment');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,
  sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
  normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at) values
  (pg_temp.s23(117),pg_temp.s23(61),pg_temp.s23(120),pg_temp.s23(114),
    (select candidacy_id from s23_candidacy),pg_temp.s23(111),pg_temp.s23(112),
    'ada@example.test','Ada','accepted','per_item_response','lead-1',
    '2026-09-10T09:30:00Z');
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,
  person_id,provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values
  (pg_temp.s23(61),pg_temp.s23(21),'ada@example.test',pg_temp.s23(111),pg_temp.s23(81),
    pg_temp.s23(120),'lead-1','2026-09-10T09:30:00Z');
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,
  provider_connection_id,status) values
  (pg_temp.s23(121),pg_temp.s23(21),pg_temp.s23(31),(select candidacy_id from s23_candidacy),
    pg_temp.s23(71),'email',pg_temp.s23(51),'open');
insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,
  role_id,candidacy_id,campaign_id) values
  (pg_temp.s23(120),pg_temp.s23(121),pg_temp.s23(21),pg_temp.s23(31),
    (select candidacy_id from s23_candidacy),pg_temp.s23(71));


insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s23(123),pg_temp.s23(120),pg_temp.s23(101),pg_temp.s23(51),'email',
  (select candidacy_id from s23_candidacy),pg_temp.s23(102),'scheduled','2026-09-10T12:00:00Z',1);

insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s23(124),pg_temp.s23(120),pg_temp.s23(101),pg_temp.s23(51),'email',
  (select candidacy_id from s23_candidacy),pg_temp.s23(103),'scheduled','2026-09-13T12:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,company_id,
  sending_inbox_id,ledger_day,planned_send_at)
select id,sequence_enrollment_id,pg_temp.s23(21),pg_temp.s23(61),scheduled_for::date,scheduled_for
from app.sequence_step_executions where sequence_enrollment_id=pg_temp.s23(120);
set constraints all immediate;

create function pg_temp.webhook(resource text, occurred timestamptz, digest text, mailbox text default 'sender@example.test', recipient text default 'ada@example.test')
returns uuid language plpgsql as $fn$
declare inbox_id uuid:=pg_catalog.gen_random_uuid(); result_id uuid; dedupe_id uuid;
begin
  insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
  values(pg_temp.s23(51),'email_sent',digest,digest,pg_catalog.now()+interval '7 days') returning id into dedupe_id;
  insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
    payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
  values(inbox_id,pg_temp.s23(51),'instantly',dedupe_id,'email_sent','{}',digest,
    occurred,occurred,occurred,occurred+interval '30 days',pg_temp.s23(119));
  select observation_id into result_id from private.record_sending_observation(
    pg_temp.s23(51),'send','webhook',inbox_id,case when resource is null then null else 'email' end,resource,occurred,occurred,digest,
    pg_temp.s23(120),null,pg_temp.s23(119),null,pg_temp.s23(91)::text,
    mailbox,recipient,null);
  return result_id;
end
$fn$;
create function pg_temp.confirm(observation uuid)
returns text language sql as $fn$
  select outcome from private.record_send_confirmed(pg_temp.s23(120),observation,
    null,null,null,(select occurred_at from app.sending_observations where id=observation),
    (select occurred_at from app.sending_observations where id=observation),pg_temp.s23(119));
$fn$;


select pg_temp.webhook('whitespace-resource','2026-09-10T12:00:00.482Z',repeat('a',64)) id into temporary table first_report;
select is(pg_temp.confirm((select id from first_report)),'recorded','callback records the physical send');
select is((select outcome from private.recover_outbound_history_send(
  pg_temp.s23(51),'whitespace-resource','whitespace-rfc',pg_temp.s23(91)::text,
  'sender@example.test','ada@example.test','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  repeat('b',64),pg_temp.s23(119))),'recorded','history is retained without a second send');

select is((select count(*) from app.messages where sender_sending_inbox_id=pg_temp.s23(61)),1::bigint,
  'two source reports leave exactly one provisional message');
select is((select outcome from private.settle_sending_observation_attribution(
  (select id from first_report),pg_temp.s23(123),pg_temp.s23(101),
  (select message_id from app.message_delivery_events where sending_observation_id=(select id from first_report)),
  'whitespace-rfc','<p>Different words</p>','Hello Ada','2026-09-10T12:01:00Z','0_0_0')),
  'conflict','changed words cannot settle a sequence step');
select is((select outcome from private.settle_sending_observation_attribution(
  (select id from first_report),pg_temp.s23(123),pg_temp.s23(101),
  (select message_id from app.message_delivery_events where sending_observation_id=(select id from first_report)),
  'whitespace-rfc',E'<p>Hello\r\n  Ada</p>','Hello Ada','2026-09-10T12:01:00Z','0_0_0')),
  'settled','provider conversion of literal nonbreaking space and HTML wrapping resolves the exact sent execution');
select is((select status from app.sequence_step_executions where id=pg_temp.s23(123)),'sent',
  'first sequence step is sent');
select is((select body_text from app.messages where sender_sending_inbox_id=pg_temp.s23(61)),
  E'<p>Hello\r\n  Ada</p>','retains the actual provider body without rewriting it');
select is((select external_message_id from app.messages where sender_sending_inbox_id=pg_temp.s23(61)),
  'whitespace-rfc','retains the email Message-ID rather than the provider resource ID');
select is((select outcome from private.settle_sending_observation_attribution(
  (select id from first_report),pg_temp.s23(123),pg_temp.s23(101),
  (select message_id from app.message_delivery_events where sending_observation_id=(select id from first_report)),
  'whitespace-rfc',E'<p>Hello\r\n  Ada</p>','Hello Ada','2026-09-10T12:02:00Z','0_0_0')),
  'already_settled','a crash before acknowledgement can replay the exact binding');
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s23(51),
  'whitespace-resource','whitespace-rfc',pg_temp.s23(91)::text,'sender@example.test','ada@example.test',
  '0_0_0','Hello Ada',E'<p>Hello\r\n  Ada</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array[(select id from first_report)],null,'2026-09-10T12:02:00Z')),
  'acknowledged','acknowledgement accepts the same resource with subsecond timestamp disagreement');
select is((select disposition from app.sending_outbound_evidence_acknowledgements
  where provider_resource_id='whitespace-resource'),'attributed','retained evidence is fully attributed');
select ok((select consumed_at is not null from app.send_execution_reservations where sequence_step_execution_id=pg_temp.s23(123)),'the sent step no longer occupies an outstanding reservation');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s23(61)),1,
  'settlement and acknowledgement do not count the send again');
select is((select outcome from private.settle_sending_observation_attribution(
  (select id from first_report),pg_temp.s23(124),pg_temp.s23(101),
  (select message_id from app.message_delivery_events where sending_observation_id=(select id from first_report)),
  'whitespace-rfc',E'<p>Hello\r\n  Ada</p>','Hello Ada','2026-09-10T12:02:00Z','0_0_0')),
  'conflict','first send cannot claim the next sequence step');
select ok(exists(select 1 from private.sending_outbound_effective_subjects(pg_temp.s23(120),
  '2026-09-13T12:00:00Z',2,'','Ada') where subject='Hello Ada'),
  'a later follow-up can inherit the verified first-send subject');
select is((select status from app.sequence_step_executions where id=pg_temp.s23(124)),'scheduled',
  'the follow-up remains scheduled');

select ok(private.sending_bodies_match('<p>Hello Ada</p>',E' \r\n<p>Hello\tAda</p>\n'),
  'only HTML whitespace differences normalize');
select ok(private.sending_bodies_match('<ul><li>A B</li></ul><p>Closing words</p>',
  E'<ul><li>A\r\n B</li></ul><p>Closing\twords</p>'),'serializer list bodies normalize text whitespace');
select ok(not private.sending_bodies_match('<ul><li>A B</li></ul>',
  '<ul><li>A</li><li>B</li></ul>'),'list boundaries remain significant');
select ok(not private.sending_bodies_match('<p>Hello Ada</p>','<p>HelloAda</p>'),
  'normalization does not join words');
select ok(not private.sending_bodies_match('<p>Hello Ada</p>','<p>Hello<br />Ada</p>'),
  'explicit breaks are significant');
select ok(not private.sending_bodies_match('<p><a href="https://example.test/a">A B</a></p>',
  '<p><a href="https://example.test/b">A B</a></p>'),'URLs are significant');
select ok(not private.sending_bodies_match('<p>Hello Ada</p>','<p>Hello&nbsp;Ada</p>'),
  'HTML entity spelling remains significant');
select ok(not private.sending_bodies_match(E'Hello\nAda','Hello Ada'),
  'plain text line breaks are significant');
select ok(not private.sending_bodies_match('<p style="white-space:pre">A B</p>',
  '<p style="white-space:pre">A  B</p>'),'unsupported markup requires exact equality');
select ok(not private.sending_bodies_match('<p>Hello Ada</p>','<p>Hello'||pg_catalog.chr(11)||'Ada</p>'),
  'non-HTML whitespace is not normalized');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.sending_bodies_match(text,text)','EXECUTE'),
  'normalization stays behind protected worker doors');
select ok(not pg_catalog.has_function_privilege('provena_web','private.normalized_sending_html(text)','EXECUTE'),
  'web cannot call the private helper');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261020164441'),
  '20261019064524','existing runtimes remain compatible');
select * from finish();
rollback;
