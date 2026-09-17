-- SND-15/M12.C1: provider-free history discovery and webhook state fencing.
begin;
select plan(29);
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
      'sourcePosition',1,'subject','Hello {{firstName}}')),1,'2026-09-10T09:15:00Z',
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
set constraints all immediate;

create function pg_temp.history(resource text, occurred timestamptz, digest text)
returns text language sql as $fn$
  select outcome from private.recover_outbound_history_send(
    pg_temp.s15(51),resource,resource||'-message-id',pg_temp.s15(91)::text,
    'sender@example.test','ada@example.test',occurred,occurred+interval '5 seconds',
    digest,pg_temp.s15(119));
$fn$;
create function pg_temp.webhook(occurred timestamptz, digest text)
returns uuid language plpgsql as $fn$
declare inbox_id uuid:=pg_catalog.gen_random_uuid(); result_id uuid; dedupe_id uuid;
begin
  insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
  values(pg_temp.s15(51),'email_sent',digest,digest,pg_catalog.now()+interval '7 days') returning id into dedupe_id;
  insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
    payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
  values(inbox_id,pg_temp.s15(51),'instantly',dedupe_id,'email_sent','{}',digest,
    occurred,occurred,occurred,occurred+interval '30 days',pg_temp.s15(119));
  select observation_id into result_id from private.record_sending_observation(
    pg_temp.s15(51),'send','webhook',inbox_id,null,null,occurred,occurred,digest,
    pg_temp.s15(120),null,pg_temp.s15(119),null,pg_temp.s15(91)::text,
    'sender@example.test','ada@example.test',null);
  return result_id;
end
$fn$;
create function pg_temp.confirm(observation uuid)
returns text language sql as $fn$
  select outcome from private.record_send_confirmed(pg_temp.s15(120),observation,
    null,null,null,(select occurred_at from app.sending_observations where id=observation),
    (select occurred_at from app.sending_observations where id=observation),pg_temp.s15(119));
$fn$;
select is(pg_temp.history('missed-1','2026-09-10T12:00:00Z',repeat('a',64)),'recorded',
  'history alone records the entirely missed physical send');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s15(61)),1,
  'missed send counts its actual sending day');
select is((select first_sent_at from app.campaign_memberships where id=pg_temp.s15(114)),
  '2026-09-10T12:00:00Z'::timestamptz,'missed send freezes first contact');
select is((select count(*) from app.messages where sender_sending_inbox_id=pg_temp.s15(61)),1::bigint,
  'missed send creates an outbound message and freezes mailbox identity');
select is(pg_temp.history('missed-1','2026-09-10T12:00:00Z',repeat('a',64)),'duplicate',
  'exact poll replay is idempotent');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s15(61)),1,
  'replay never recounts');
select pg_temp.webhook('2026-09-10T12:00:20Z',repeat('b',64)) as id into temporary table late_callback;
select is(pg_temp.confirm((select id from late_callback)),'attribution_conflict',
  'late ID-less webhook is uncertain, never declared duplicate from proximity');
select is((select application_state from app.sending_observations where id=(select id from late_callback)),
  'pending','uncertain callback remains recoverable');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s15(61)),1,
  'late callback never double counts a stable-ID send');
select is(pg_temp.history('missed-2','2026-09-10T12:00:10Z',repeat('c',64)),'recorded',
  'a distinct stable provider resource counts even ten seconds apart');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s15(61)),2,
  'two distinct stable resource IDs remain two sends');
select is((select value->>'state' from private.list_relevant_provisional_sends(
  pg_temp.s15(51),jsonb_build_array(jsonb_build_object(
    'providerResourceId','missed-1','externalMessageId','missed-1-message-id',
    'providerCampaignId',pg_temp.s15(91)::text,'mailboxAddress','sender@example.test',
    'recipientAddress','ada@example.test','providerStep','0_0_0','subject','Hello Ada',
    'bodyText','<p>Hello Ada</p>','occurredAt','2026-09-10T12:00:00Z',
    'createdAt','2026-09-10T12:00:05Z')),8,50,60000)),'candidate',
  'stable resource identity selects one send despite another send ten seconds away');
select is(pg_temp.confirm((select id from late_callback)),'attribution_conflict',
  'multiple nearby stable sends never turn an ID-less callback into guessed identity');
select throws_ok($sql$select pg_temp.history('missed-1','2026-09-10T12:00:30Z',repeat('d',64))$sql$,
  '22023','Outbound history resource evidence conflicts.','changed evidence cannot recount an existing resource');
select pg_temp.webhook('2026-09-10T14:00:00Z',repeat('e',64)) as id into temporary table first_callback;
select is(pg_temp.confirm((select id from first_callback)),'recorded','webhook-first reduction still works');
select is(pg_temp.history('callback-first','2026-09-10T14:00:20Z',repeat('f',64)),'recorded',
  'webhook-first poll evidence persists for whole-page attribution');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s15(61)),3,
  'uncertain poll/webhook association is not confidently counted twice');
select is((select application_state from app.sending_observations where provider_resource_id='callback-first'),
  'pending','webhook-first poll waits for existing full-copy attribution');
select is((select outcome from private.settle_sending_observation_attribution(
  (select id from first_callback),pg_temp.s15(123),pg_temp.s15(101),
  (select message_id from app.message_delivery_events where sending_observation_id=(select id from first_callback)),
  'callback-first-message-id','<p>Hello Ada</p>','Hello Ada','2026-09-10T15:00:00Z')),
  'settled','existing full-copy attribution binds the actual Message-ID, not the resource ID');
select is(pg_temp.history('callback-first','2026-09-10T14:00:20Z',repeat('f',64)),'duplicate',
  'poll after full attribution replays the already staged resource');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s15(61)),3,
  'different RFC Message-ID and resource ID cannot double count webhook-first delivery');
select is((select outcome from private.recover_outbound_history_send(
  pg_temp.s15(51),'wrong-mailbox','wrong-message',pg_temp.s15(91)::text,
  'different@example.test','ada@example.test','2026-09-10T15:00:00Z','2026-09-10T15:00:05Z',
  repeat('1',64),pg_temp.s15(119))),'conflict','wrong mailbox never adopts a known recipient');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s15(61)),3,
  'identity conflict changes no physical-send counters');
select observation_id into temporary table staged_before_fix from private.record_sending_observation(
  pg_temp.s15(51),'send','reconcile',null,'email','previously-staged',
  '2026-09-10T16:00:00Z','2026-09-10T16:00:05Z',repeat('2',64),null,null,
  pg_temp.s15(119),null,pg_temp.s15(91)::text,'sender@example.test','ada@example.test',null);
select is(pg_temp.history('previously-staged','2026-09-10T16:00:00Z',repeat('2',64)),'duplicate',
  'old unresolved staging is replayed rather than duplicated');
select is((select application_state from app.sending_observations where id=(select observation_id from staged_before_fix)),
  'applied','old persistence-only staging now reduces and becomes attributable');
select observation_id into temporary table stable_callback from private.record_sending_observation(
  pg_temp.s15(51),'send','webhook',
  (select webhook_inbox_id from app.sending_observations where id=(select id from first_callback)),
  'email','stable-webhook-resource','2026-09-10T16:30:00Z','2026-09-10T16:30:05Z',repeat('3',64),
  pg_temp.s15(120),null,pg_temp.s15(119),null,pg_temp.s15(91)::text,
  'sender@example.test','ada@example.test',null);
select is(pg_temp.history('stable-webhook-resource','2026-09-10T16:30:00Z',repeat('3',64)),
  'duplicate','stable email ID shared by webhook and poll replays the canonical source');
select is((select application_state from app.sending_observations where id=(select observation_id from stable_callback)),
  'applied','shared stable evidence is reduced despite webhook provenance');
select ok(pg_catalog.has_function_privilege('provena_worker',
 'private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)','EXECUTE'),
 'worker can call the protected reducer');
select ok(not pg_catalog.has_function_privilege('provena_web',
 'private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)','EXECUTE'),
 'web cannot call the worker reducer');
select * from finish();
rollback;
