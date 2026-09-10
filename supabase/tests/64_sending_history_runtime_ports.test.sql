-- SND-15/M12.C1: provider-free history discovery and webhook state fencing.
begin;
select plan(62);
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
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,1);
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
insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,
  channel,direction,sender_actor_kind,sender_sending_inbox_id,sender_provider_connection_id,
  subject,body_text,content_availability,external_message_id,provider_connection_id,
  delivery_status,sent_at,occurred_at) values
  (pg_temp.s15(122),pg_temp.s15(121),pg_temp.s15(21),pg_temp.s15(31),
    (select candidacy_id from s15_candidacy),pg_temp.s15(111),'email','outbound','provider',
    pg_temp.s15(61),pg_temp.s15(51),'Hello Ada','<p>Hello Ada</p>','available',
    'message-attributed',pg_temp.s15(51),'sent','2026-09-10T12:00:00Z','2026-09-10T12:00:00Z');
insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,message_id,status,
  scheduled_for,sent_at,attempt_number) values
  (pg_temp.s15(123),pg_temp.s15(120),pg_temp.s15(101),pg_temp.s15(51),'email',
    (select candidacy_id from s15_candidacy),pg_temp.s15(102),pg_temp.s15(122),'sent',
    '2026-09-10T12:00:00Z','2026-09-10T12:00:00Z',1);
insert into app.sending_observations(id,provider_connection_id,provider,kind,source,
  provider_resource_type,provider_resource_id,observed_provider_campaign_external_id,
  observed_mailbox_address,observed_lead_email,occurred_at,resource_created_at,
  evidence_sha256,association_state,sequence_enrollment_id,campaign_version_id,
  sequence_step_execution_id,application_state,applied_at,correlation_id) values
  (pg_temp.s15(124),pg_temp.s15(51),'instantly','send','reconcile','email',
    'message-attributed',pg_temp.s15(91)::text,'sender@example.test','ada@example.test',
    '2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',repeat('6',64),'attributed',
    pg_temp.s15(120),pg_temp.s15(101),pg_temp.s15(123),'applied',
    '2026-09-10T12:01:00Z',pg_temp.s15(119));
insert into app.message_delivery_events(message_id,status,provider_connection_id,
  sending_observation_id,occurred_at) values
  (pg_temp.s15(122),'sent',pg_temp.s15(51),pg_temp.s15(124),'2026-09-10T12:00:00Z');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid='app.sending_outbound_evidence_acknowledgements'::regclass),
  'private outbound evidence has row-level security enabled');
select ok(not pg_catalog.has_table_privilege('provena_worker',
    'app.sending_outbound_evidence_acknowledgements','SELECT,INSERT,UPDATE,DELETE'),
  'the worker has no direct private-evidence table privileges');
select ok(not pg_catalog.has_table_privilege('provena_web',
    'app.sending_outbound_evidence_acknowledgements','SELECT,INSERT,UPDATE,DELETE'),
  'the web runtime has no direct private-evidence table privileges');
select ok(not pg_catalog.has_table_privilege('service_role',
    'app.sending_outbound_evidence_acknowledgements','SELECT,INSERT,UPDATE,DELETE')
  and not pg_catalog.has_table_privilege('authenticated',
    'app.sending_outbound_evidence_acknowledgements','SELECT,INSERT,UPDATE,DELETE')
  and not pg_catalog.has_table_privilege('anon',
    'app.sending_outbound_evidence_acknowledgements','SELECT,INSERT,UPDATE,DELETE'),
  'API runtime roles have no direct private-evidence table privileges');
select ok(pg_catalog.has_table_privilege('provena_backup',
    'app.sending_outbound_evidence_acknowledgements','SELECT')
  and not pg_catalog.has_table_privilege('provena_backup',
    'app.sending_outbound_evidence_acknowledgements','INSERT,UPDATE,DELETE'),
  'backup has direct SELECT and no write privilege on private evidence');
select throws_ok($$insert into app.sending_outbound_evidence_acknowledgements(
  provider_connection_id,provider_resource_id,external_message_id,
  provider_campaign_external_id,mailbox_address,recipient_address,provider_step,
  subject,body_text,body_unavailable,occurred_at,resource_created_at,disposition,observation_ids,
  reason_code,evidence_sha256,acknowledged_at,retention_expires_at)
values('64000000-0000-4000-8000-000000000051','invalid-null-content','message',null,
  'sender@example.test','lead@example.test',null,'Subject',null,true,
  '2026-09-10T12:00:00Z','2026-09-10T12:00:00Z',
  'unresolved','[]','send_callback_unobserved',repeat('a',64),
  '2026-09-10T12:05:00Z','2026-12-09T12:05:00Z')$$,'23514',null,
  'private body content cannot be SQL NULL before content redaction');

select is(private.sending_history_resource_key(pg_temp.s15(51),'outbound',
  pg_temp.s15(91)::text,'SENDER@example.test'),
  'sending_history_v1:outbound:17e1b5f8035d414092b0df062d64e98c480bf261c10a79a71f54279a308d9c0d',
  'SQL resource identity exactly matches the TypeScript NUL-delimited digest');

set local role provena_worker;
create temporary table s15_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on s15_results to provena_worker,provena_web,provena_migrator;
insert into s15_results select 'resources',pg_catalog.jsonb_agg(pg_catalog.to_jsonb(resource))
from private.list_sending_history_resources(
  array['outbound','inbound','attribution'],10,'2026-09-10T12:00:00Z') as resource;
insert into s15_results select 'adopt',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.adopt_sending_webhook_subscription(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','2026-09-10T12:00:00Z');
insert into s15_results values ('load',private.load_sending_webhook_subscription(pg_temp.s15(51)));
insert into s15_results select 'adopt-replay',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.adopt_sending_webhook_subscription(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled','2026-09-10T12:01:00Z');
insert into s15_results select 'adopt-conflict',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.adopt_sending_webhook_subscription(pg_temp.s15(51),'webhook-2',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','2026-09-10T12:01:00Z');
insert into s15_results select 'refresh',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.refresh_sending_webhook_lifecycle(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','disabled','2026-09-10T12:02:00Z');
insert into s15_results select 'stale-refresh',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.refresh_sending_webhook_lifecycle(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','unknown','2026-09-10T12:03:00Z');
insert into s15_results select 'lag',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled',true,3,'2026-09-10T10:00:00Z','2026-09-10T12:04:00Z');
insert into s15_results select 'stale-lag',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active',false,0,null,'2026-09-10T12:05:00Z');
insert into s15_results select 'healthy-lag',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled',false,0,null,'2026-09-10T12:06:00Z');
set local role provena_migrator;
update app.provider_connections set updated_at='2026-09-10T13:00:00Z'
where id=pg_temp.s15(51);
set local role provena_worker;
insert into s15_results select 'delayed-lag',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled',false,4,null,'2026-09-10T12:03:00Z');

select is(pg_catalog.jsonb_array_length((select value from s15_results where name='resources')),3,
  'all three shared-budget history resource kinds are discovered');
select is((select value->0->>'resource_inception_at' from s15_results where name='resources'),
  '2026-08-01T00:00:00+00:00','resource inception is the earliest stable owned timestamp');
select is((select value->>'outcome' from s15_results where name='adopt'),'adopted',
  'one exact subscription is adopted');
select is((select value->>'outcome' from s15_results where name='adopt-replay'),'adopted',
  'identity replay does not replace stored lifecycle');
select is((select value->>'outcome' from s15_results where name='adopt-conflict'),'conflict',
  'a second provider subscription cannot replace the adopted identity');
select is((select value->>'outcome' from s15_results where name='refresh'),'refreshed',
  'fresh provider lifecycle is compare-and-merged');
select is((select value->>'outcome' from s15_results where name='stale-refresh'),'conflict',
  'a stale lifecycle refresh loses its compare-and-swap');
select is((select value->>'outcome' from s15_results where name='lag'),'merged',
  'delivery lag merges against the exact current subscription');
select is((select value->>'outcome' from s15_results where name='stale-lag'),'conflict',
  'delivery lag cannot overwrite a changed lifecycle');
select is((select value->>'outcome' from s15_results where name='healthy-lag'),'merged',
  'a current healthy inspection with no failure timestamp merges successfully');
select is((select value->>'outcome' from s15_results where name='delayed-lag'),'conflict',
  'a delayed lag inspection cannot overwrite newer health evidence');

set local role provena_migrator;
select is((select config_json #>> '{preserved,owner}' from app.provider_connections
  where id=pg_temp.s15(51)),'probe','subscription writes preserve sibling probe configuration');
select is((select config_json #>> '{webhook,lifecycle}' from app.provider_connections
  where id=pg_temp.s15(51)),'disabled','fresh lifecycle is durable');
select is((select config_json #>> '{webhook,health,lagging}' from app.provider_connections
  where id=pg_temp.s15(51)),'false','healthy lag state is path-merged below subscription identity');
select is((select config_json #>> '{webhook,health,checkedAt}' from app.provider_connections
  where id=pg_temp.s15(51)),'2026-09-10T12:06:00+00:00',
  'a delayed replay preserves the newest lag inspection timestamp');
select is((select config_json #>> '{webhook,health,deliveryCount}' from app.provider_connections
  where id=pg_temp.s15(51)),'0','healthy lag state retains the complete inspected delivery count');
select is((select config_json #> '{webhook,health,oldestUnresolvedFailureAt}'
  from app.provider_connections where id=pg_temp.s15(51)),'null'::jsonb,
  'healthy lag state stores an intentional JSON null failure timestamp');
select is((select updated_at from app.provider_connections where id=pg_temp.s15(51)),
  '2026-09-10T13:00:00Z'::timestamptz,'a delayed replay cannot regress row updated_at');
select is((select status::text from app.provider_connections where id=pg_temp.s15(51)),
  'connected','webhook state never writes probe-owned connection status');
select is((select value #>> '{subscription,providerWebhookId}' from s15_results where name='load'),
  'webhook-1','the worker read projects the durable provider subscription identity');
select is((select value #>> '{subscription,lifecycle}' from s15_results where name='load'),
  'active','the earlier load is a stable value and later writes do not rewrite test evidence');

insert into app.integration_sync_cursors(
  provider_connection_id,resource_type,cursor_json,last_started_at)
values
  (pg_temp.s15(51),private.sending_history_resource_key(pg_temp.s15(51),'outbound',
    pg_temp.s15(91)::text,'sender@example.test'),null,'2026-09-10T11:00:00Z'),
  (pg_temp.s15(51),private.sending_history_resource_key(pg_temp.s15(51),'attribution',
    pg_temp.s15(91)::text,'sender@example.test'),
    '{"schemaVersion":2,"kind":"attribution","retryAt":"2026-09-10T12:10:00Z"}',
    '2026-09-10T11:01:00Z');
set local role provena_worker;
select is((select pg_catalog.count(*)::integer from private.list_sending_history_resources(
  array['outbound','inbound'],10,'2026-09-10T12:00:00Z')),0,
  'one attribution 429 cooldown suppresses every email caller on the connection next run');
set local role provena_migrator;
update app.integration_sync_cursors
set cursor_json='{"schemaVersion":2,"kind":"attribution","retryAt":"2026-09-10T11:59:59Z"}'
where resource_type like 'sending_history_v1:attribution:%';
set local role provena_worker;
select is((select pg_catalog.count(*)::integer from private.list_sending_history_resources(
  array['outbound','inbound'],10,'2026-09-10T12:00:00Z')),2,
  'all connection resources become eligible after the shared cooldown expires');
select is((select kind from private.list_sending_history_resources(
  array['outbound','inbound'],1,'2026-09-10T12:00:00Z')),'inbound',
  'an unstarted resource sorts before a previously started busy resource');

set local role provena_migrator;
update app.integration_sync_cursors
set cursor_json='{"schemaVersion":2,"kind":"attribution","retryAt":"not-a-timestamp"}'
where resource_type like 'sending_history_v1:attribution:%';
set local role provena_worker;
select lives_ok($$select * from private.list_sending_history_resources(
  array['outbound','inbound'],10,'2026-09-10T12:00:00Z')$$,
  'malformed durable retry state cannot crash candidate discovery');
select is((select pg_catalog.count(*)::integer from private.list_sending_history_resources(
  array['outbound','inbound'],10,'2026-09-10T12:00:00Z')),0,
  'malformed durable retry state fails closed without granting a provider call');

insert into s15_results select 'evidence',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.acknowledge_sending_outbound_evidence(
    pg_temp.s15(51),'email-resource-1','message-1',pg_temp.s15(91)::text,
    'SENDER@example.test','LEAD@example.test','1','Private subject','Private body',
    '2026-09-10T11:59:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
    'send_callback_unobserved','2026-09-10T12:05:00Z');
insert into s15_results select 'evidence-replay',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.acknowledge_sending_outbound_evidence(
    pg_temp.s15(51),'email-resource-1','message-1',pg_temp.s15(91)::text,
    'sender@example.test','lead@example.test','1','Private subject','Private body',
    '2026-09-10T11:59:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
    'send_callback_unobserved','2026-09-10T12:06:00Z');
insert into s15_results select 'evidence-conflict',pg_catalog.jsonb_build_object('outcome',outcome) from
  private.acknowledge_sending_outbound_evidence(
    pg_temp.s15(51),'email-resource-1','message-1',pg_temp.s15(91)::text,
    'sender@example.test','lead@example.test','1','Changed private subject','Private body',
    '2026-09-10T11:59:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
    'send_callback_unobserved','2026-09-10T12:06:00Z');

select is((select value->>'outcome' from s15_results where name='evidence'),'acknowledged',
  'the security-definer write durably acknowledges one exact unresolved provider resource');
select is((select value->>'outcome' from s15_results where name='evidence-replay'),
  'already_acknowledged','an exact external-resource replay is idempotent across acknowledgement times');
select is((select value->>'outcome' from s15_results where name='evidence-conflict'),'conflict',
  'the same external resource cannot be rebound to different private evidence');
select is((select outcome from private.acknowledge_sending_outbound_evidence(
  pg_temp.s15(51),'email-resource-without-body','message-without-body',null,
  'sender@example.test','lead@example.test',null,'Subject',null,
  '2026-09-10T12:00:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
  'send_callback_unobserved','2026-09-10T12:06:00Z')),'acknowledged',
  'provider-omitted body content is durably acknowledged without storing SQL NULL');
set local role provena_migrator;
select ok((select body_text = '' and body_unavailable and content_redacted_at is null
  from app.sending_outbound_evidence_acknowledgements
  where provider_resource_id='email-resource-without-body'),
  'the explicit unavailable marker distinguishes omitted content before redaction');
set local role provena_worker;
insert into s15_results select 'provisional-unresolved',pg_catalog.jsonb_build_object('outcome',outcome)
from private.acknowledge_sending_outbound_evidence(
  pg_temp.s15(51),'provider-row-attributed','message-attributed',pg_temp.s15(91)::text,
  'sender@example.test','ada@example.test','0_0_0','Hello Ada','<p>Hello Ada</p>',
  '2026-09-10T12:00:00Z','2026-09-10T12:00:05Z','unresolved','{}'::uuid[],
  'send_callback_unobserved','2026-09-11T12:01:00Z');
select is((select value->>'outcome' from s15_results where name='provisional-unresolved'),
  'acknowledged','poll-first evidence is durable before its callback can be attributed');

insert into s15_results
select 'provisional',value from private.list_relevant_provisional_sends(
  pg_temp.s15(51),jsonb_build_array(jsonb_build_object(
    'providerResourceId','provider-row-attributed',
    'externalMessageId','message-attributed',
    'providerCampaignId',pg_temp.s15(91)::text,
    'mailboxAddress','SENDER@example.test',
    'recipientAddress','ADA@example.test',
    'providerStep','0_0_0','subject','Hello Ada','bodyText','<p>Hello Ada</p>',
    'occurredAt','2026-09-10T12:00:00Z','createdAt','2026-09-10T12:00:05Z')),
  8,50,60000);
select is((select value #>> '{observation,attributionCandidates,0,bodyText}'
  from s15_results where name='provisional'),'<p>Hello Ada</p>',
  'provisional lookup returns exact frozen-recipient copy from immutable serialization history');
select is((select outcome from private.acknowledge_sending_outbound_evidence(
  pg_temp.s15(51),'provider-row-attributed','message-attributed',pg_temp.s15(91)::text,
  'sender@example.test','ada@example.test','0_0_0','Hello Ada','<p>Hello Ada</p>',
  '2026-09-10T12:00:00Z','2026-09-10T12:00:05Z','attributed',
  array[pg_temp.s15(124)],null,'2026-09-11T12:02:00Z')),'acknowledged',
  'exact settled evidence promotes an unresolved acknowledgement to attributed');
set local role provena_migrator;
select is((select disposition from app.sending_outbound_evidence_acknowledgements
  where provider_resource_id='provider-row-attributed'),'attributed',
  'unresolved-to-attributed promotion persists one-way disposition state');
set local role provena_worker;
select is((select value->>'state' from private.list_relevant_provisional_sends(
  pg_temp.s15(51),jsonb_build_array(jsonb_build_object(
    'providerResourceId','provider-row-attributed','externalMessageId','message-attributed',
    'providerCampaignId',pg_temp.s15(91)::text,'mailboxAddress','sender@example.test',
    'recipientAddress','ada@example.test','providerStep','0_0_0','subject','Hello Ada',
    'bodyText','<p>Hello Ada</p>','occurredAt','2026-09-10T12:00:00Z',
    'createdAt','2026-09-10T12:00:05Z')),8,50,60000)),'already_consumed',
  'an exact attributed provider row is consumed without repeating settlement');
select is((select value->>'state' from private.list_relevant_provisional_sends(
  pg_temp.s15(51),jsonb_build_array(jsonb_build_object(
    'providerResourceId','provider-row-attributed','externalMessageId','message-attributed',
    'providerCampaignId',pg_temp.s15(91)::text,'mailboxAddress','sender@example.test',
    'recipientAddress','ada@example.test','providerStep','0_0_0','subject','Hello Ada',
    'bodyText','changed body','occurredAt','2026-09-10T12:00:00Z',
    'createdAt','2026-09-10T12:00:05Z')),8,50,60000)),'evidence_conflict',
  'same provider ids with changed immutable content fail closed on consumed replay');
select is((select outcome from private.acknowledge_sending_outbound_evidence(
  pg_temp.s15(51),'provider-row-attributed','message-attributed',pg_temp.s15(91)::text,
  'sender@example.test','ada@example.test','0_0_0','Hello Ada','<p>Hello Ada</p>',
  '2026-09-10T12:00:00Z','2026-09-10T12:00:05Z','unresolved','{}'::uuid[],
  'send_callback_unobserved','2026-09-11T12:03:00Z')),'conflict',
  'an attributed acknowledgement cannot regress to unresolved');
select is((select outcome from private.acknowledge_sending_outbound_evidence(
  pg_temp.s15(51),'provider-row-wrong-body','message-attributed',pg_temp.s15(91)::text,
  'sender@example.test','ada@example.test','0_0_0','Hello Ada','changed body',
  '2026-09-10T12:00:00Z','2026-09-10T12:00:05Z','attributed',
  array[pg_temp.s15(124)],null,'2026-09-11T12:02:00Z')),'failed',
  'attributed acknowledgement fails closed when provider evidence differs from canonical message content');
select throws_ok($$select * from private.acknowledge_sending_outbound_evidence(
  '64000000-0000-4000-8000-000000000051','provider-row-no-body','message-attributed',
  '64000000-0000-4000-8000-000000000091','sender@example.test','ada@example.test',
  '0_0_0','Hello Ada',null,'2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'attributed',array['64000000-0000-4000-8000-000000000124'::uuid],null,
  '2026-09-10T12:02:00Z')$$,'22023',
  'Sending outbound evidence acknowledgement input is invalid.',
  'attributed evidence cannot claim unavailable body content');
select throws_ok($$select * from private.acknowledge_sending_outbound_evidence(
  '64000000-0000-4000-8000-000000000051','email-resource-2','message-2',null,
  'sender@example.test','lead@example.test',null,'Subject',null,
  '2026-09-10T12:00:00Z','2026-09-10T12:10:00Z','unresolved','{}'::uuid[],
  'send_callback_unobserved','2026-09-10T12:05:00Z')$$,'22023',
  'Sending outbound evidence acknowledgement input is invalid.',
  'resource creation after acknowledgement is rejected');
select throws_ok($$select * from app.sending_outbound_evidence_acknowledgements$$,
  '42501',null,'the worker has no direct read path to private outbound content');
select is(private.redact_sending_outbound_evidence(10,'2026-12-09T12:04:59Z'),0,
  'bounded cleanup cannot redact content before its exact retention boundary');
select is(private.redact_sending_outbound_evidence(10,'2026-12-09T12:05:00Z'),1,
  'bounded worker cleanup owns redaction at the ninety-day boundary');

set local role provena_migrator;
select ok((select mailbox_address is null and recipient_address is null
    and subject is null and body_text is null and content_redacted_at is not null
    and evidence_sha256 ~ '^[a-f0-9]{64}$'
  from app.sending_outbound_evidence_acknowledgements
  where provider_resource_id='email-resource-1'),
  'cleanup removes every private address/content projection while retaining replay identity');
set local role provena_worker;
select is((select outcome from private.acknowledge_sending_outbound_evidence(
    pg_temp.s15(51),'email-resource-1','message-1',pg_temp.s15(91)::text,
    'sender@example.test','lead@example.test','1','Private subject','Private body',
    '2026-09-10T11:59:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
    'send_callback_unobserved','2026-12-10T00:00:00Z')),'already_acknowledged',
  'digest-backed replay remains exact after private content redaction');

set local role provena_web;
select throws_ok($$select * from private.list_sending_history_resources(
  array['outbound'],1,'2026-09-10T12:00:00Z')$$,'42501',null,
  'the web runtime cannot enumerate provider history resources');
select throws_ok($$select private.load_sending_webhook_subscription(
  '64000000-0000-4000-8000-000000000051')$$,'42501',null,
  'the web runtime cannot read provider subscription state');
select throws_ok($$select private.parse_sending_history_retry_at(
  '2026-09-10T12:00:00Z')$$,'42501',null,
  'the worker runtime cannot call the internal retry parser directly');
select throws_ok($$select * from private.acknowledge_sending_outbound_evidence(
  '64000000-0000-4000-8000-000000000051','resource','message',null,
  'sender@example.test','lead@example.test',null,'Subject',null,now(),now(),
  'unresolved','{}'::uuid[],'send_callback_unobserved',now())$$,'42501',null,
  'the web runtime cannot invoke the private evidence writer');
select throws_ok($$select * from private.list_relevant_provisional_sends(
  '64000000-0000-4000-8000-000000000051','[]',8,50,60000)$$,'42501',null,
  'the web runtime cannot inspect private provisional send content');

set local role provena_backup;
select is((select pg_catalog.count(*)::integer
  from app.sending_outbound_evidence_acknowledgements),3,
  'backup is the sole direct reader and exports all isolated private evidence rows');

set local role provena_worker;
select throws_ok($$select * from private.list_sending_history_resources(
  array['latest_only'],1,'2026-09-10T12:00:00Z')$$,'22023',
  'Sending history resource input is invalid.','unsupported resource kinds fail closed');

set local role provena_migrator;
select is((select function_row.provolatile::text
  from pg_catalog.pg_proc as function_row
  inner join pg_catalog.pg_namespace as namespace_row
    on namespace_row.oid = function_row.pronamespace
  where namespace_row.nspname = 'private'
    and function_row.proname = 'load_sending_observation_route'
    and pg_catalog.pg_get_function_identity_arguments(function_row.oid) = 'p_observation_id uuid'),
  'v','the route reload observes a fact written by record_sending_observation in the same command');
select is((select minimum_runtime_revision from app.schema_revisions
  where revision='20260908063000'),'20260908022000',
  'the additive correction preserves the database runtime compatibility floor');

select * from finish();
rollback;
