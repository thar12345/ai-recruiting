-- SND-15/M12.C1: provider-free history discovery and webhook state fencing.
begin;
select plan(51);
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
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at) values
  (pg_temp.s15(61),pg_temp.s15(41),pg_temp.s15(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s15(51),'2026-08-02T00:00:00Z');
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
grant select,insert,update on s15_results to provena_worker,provena_web;
insert into s15_results select 'resources',pg_catalog.jsonb_agg(pg_catalog.to_jsonb(resource))
from private.list_sending_history_resources(
  array['outbound','inbound','attribution'],10,'2026-09-10T12:00:00Z') as resource;
insert into s15_results values ('adopt',pg_catalog.to_jsonb((select adopted from
  private.adopt_sending_webhook_subscription(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','2026-09-10T12:00:00Z') as adopted)));
insert into s15_results values ('load',private.load_sending_webhook_subscription(pg_temp.s15(51)));
insert into s15_results values ('adopt-replay',pg_catalog.to_jsonb((select adopted from
  private.adopt_sending_webhook_subscription(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled','2026-09-10T12:01:00Z') as adopted)));
insert into s15_results values ('adopt-conflict',pg_catalog.to_jsonb((select adopted from
  private.adopt_sending_webhook_subscription(pg_temp.s15(51),'webhook-2',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','2026-09-10T12:01:00Z') as adopted)));
insert into s15_results values ('refresh',pg_catalog.to_jsonb((select refreshed from
  private.refresh_sending_webhook_lifecycle(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','disabled','2026-09-10T12:02:00Z') as refreshed)));
insert into s15_results values ('stale-refresh',pg_catalog.to_jsonb((select refreshed from
  private.refresh_sending_webhook_lifecycle(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active','unknown','2026-09-10T12:03:00Z') as refreshed)));
insert into s15_results values ('lag',pg_catalog.to_jsonb((select merged from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled',true,3,'2026-09-10T10:00:00Z','2026-09-10T12:04:00Z') as merged)));
insert into s15_results values ('stale-lag',pg_catalog.to_jsonb((select merged from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'active',false,0,null,'2026-09-10T12:05:00Z') as merged)));
insert into s15_results values ('healthy-lag',pg_catalog.to_jsonb((select merged from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled',false,0,null,'2026-09-10T12:06:00Z') as merged)));
set local role provena_migrator;
update app.provider_connections set updated_at='2026-09-10T13:00:00Z'
where id=pg_temp.s15(51);
set local role provena_worker;
insert into s15_results values ('delayed-lag',pg_catalog.to_jsonb((select merged from
  private.merge_sending_webhook_delivery_lag(pg_temp.s15(51),'webhook-1',
    'https://workflows.example.test/api/webhooks/instantly/64000000-0000-4000-8000-000000000051',
    'disabled',false,4,null,'2026-09-10T12:03:00Z') as merged)));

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

insert into s15_results values ('evidence',pg_catalog.to_jsonb((select outcome from
  private.acknowledge_sending_outbound_evidence(
    pg_temp.s15(51),'email-resource-1','message-1',pg_temp.s15(91)::text,
    'SENDER@example.test','LEAD@example.test','1','Private subject','Private body',
    '2026-09-10T11:59:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
    'send_callback_unobserved','2026-09-10T12:05:00Z') as outcome)));
insert into s15_results values ('evidence-replay',pg_catalog.to_jsonb((select outcome from
  private.acknowledge_sending_outbound_evidence(
    pg_temp.s15(51),'email-resource-1','message-1',pg_temp.s15(91)::text,
    'sender@example.test','lead@example.test','1','Private subject','Private body',
    '2026-09-10T11:59:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
    'send_callback_unobserved','2026-09-10T12:06:00Z') as outcome)));
insert into s15_results values ('evidence-conflict',pg_catalog.to_jsonb((select outcome from
  private.acknowledge_sending_outbound_evidence(
    pg_temp.s15(51),'email-resource-1','message-1',pg_temp.s15(91)::text,
    'sender@example.test','lead@example.test','1','Changed private subject','Private body',
    '2026-09-10T11:59:00Z','2026-09-10T12:00:00Z','unresolved','{}'::uuid[],
    'send_callback_unobserved','2026-09-10T12:06:00Z') as outcome)));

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
  'send_callback_unobserved','2026-09-10T12:05:00Z')),'acknowledged',
  'provider-omitted body content is durably acknowledged without storing SQL NULL');
select ok((select body_text = '' and body_unavailable and content_redacted_at is null
  from app.sending_outbound_evidence_acknowledgements
  where provider_resource_id='email-resource-without-body'),
  'the explicit unavailable marker distinguishes omitted content before redaction');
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

set local role provena_backup;
select is((select pg_catalog.count(*)::integer
  from app.sending_outbound_evidence_acknowledgements),1,
  'backup is the sole direct reader and exports the private evidence ledger');

set local role provena_worker;
select throws_ok($$select * from private.list_sending_history_resources(
  array['latest_only'],1,'2026-09-10T12:00:00Z')$$,'22023',
  'Sending history resource input is invalid.','unsupported resource kinds fail closed');

set local role provena_migrator;
select is((select minimum_runtime_revision from private.schema_revisions
  where revision='20260908063000'),'20260908022000',
  'the additive correction preserves the database runtime compatibility floor');

select * from finish();
rollback;
