begin;
select plan(39);
grant provena_worker, provena_release_operator to postgres with inherit false, set true;
grant usage on schema extensions to provena_release_operator;
create function pg_temp.lr(n integer) returns uuid language sql immutable as $fn$
  select ('26100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.lr_sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed, 'sha256'), 'hex');
$fn$;
create function pg_temp.retry_launch(generation bigint default 1) returns jsonb language sql as $fn$
  select private.retry_unattempted_sending_launch(pg_temp.lr(11),pg_temp.lr(1),
    pg_temp.lr(101),generation,pg_temp.lr(300));
$fn$;
select ok(exists(select 1 from app.schema_revisions where revision='20261104015809'
  and minimum_runtime_revision='20261101021046'), 'additive recovery retains the runtime floor');
select has_function('private','retry_unattempted_sending_launch',
  array['uuid','uuid','uuid','bigint','uuid'],'the recovery command exists');
select ok(has_function_privilege('provena_release_operator',
  'private.retry_unattempted_sending_launch(uuid,uuid,uuid,bigint,uuid)','execute'),
  'only the release operator has the recovery grant');
select is((select count(*)::integer from (values ('anon'),('authenticated'),('service_role'),
  ('authenticator'),('supabase_auth_admin'),('provena_web'),('provena_worker'),('provena_backup')) r(name)
  where has_function_privilege(name,
    'private.retry_unattempted_sending_launch(uuid,uuid,uuid,bigint,uuid)','execute')),0,
  'API, worker and backup roles cannot request recovery');
insert into auth.users(id) values (pg_temp.lr(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.lr(11),pg_temp.lr(1),'launch-retry-member@example.test','Launch retry Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.lr(21),'Launch retry Company','launch-retry-company','UTC',pg_temp.lr(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.lr(31),pg_temp.lr(21),'Launch retry Role','active','UTC',pg_temp.lr(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.lr(51),'instantly','global','global','Synthetic Instantly','connected','{}','{}',now(),now(),pg_temp.lr(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.lr(41),pg_temp.lr(21),pg_temp.lr(31),'launch-retry.example.test'::extensions.citext,
    'warming',now()-interval '30 days',now()-interval '29 days',pg_temp.lr(51),pg_temp.lr(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
    provider_connection_id) values
  (pg_temp.lr(61),pg_temp.lr(41),pg_temp.lr(21),'one','one@launch-retry.example.test'::extensions.citext,
    'Original','Sender','Recruiter','ready',true,now()-interval '500 hours',99,pg_temp.lr(51)),
  (pg_temp.lr(62),pg_temp.lr(41),pg_temp.lr(21),'two','two@launch-retry.example.test'::extensions.citext,
    'Second','Sender','Recruiter','ready',true,now()-interval '500 hours',99,pg_temp.lr(51)),
  (pg_temp.lr(63),pg_temp.lr(41),pg_temp.lr(21),'three','three@launch-retry.example.test'::extensions.citext,
    'Third','Sender','Recruiter','ready',true,now()-interval '500 hours',99,pg_temp.lr(51));
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.lr(71),pg_temp.lr(21),pg_temp.lr(31),pg_temp.lr(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
    created_by_member_id,origin,content_hash) values
  (pg_temp.lr(81),pg_temp.lr(71),pg_temp.lr(21),1,1,pg_temp.lr(11),'cpl_edited',pg_temp.lr_sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
    body_template,template_variables_json) values
  (pg_temp.lr(81),1,0,'','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.lr(81),2,3,null,'<p>Synthetic follow-up.</p>','[]');
update app.campaigns set status='launched',current_version_id=pg_temp.lr(81),
  launched_version_id=pg_temp.lr(81),launched_at=now(),
  client_reviewed_version_id=pg_temp.lr(81),client_reviewed_by_member_id=pg_temp.lr(11),
  client_reviewed_at=now() where id=pg_temp.lr(71);

insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,launch_state,desired_state,desired_generation) values
  (pg_temp.lr(91),pg_temp.lr(71),pg_temp.lr(31),pg_temp.lr(21),pg_temp.lr(61),
    pg_temp.lr(51),'queued','inactive',1);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
    company_id,kind,step,state,desired_generation,request_hash,inputs_json,
    created_by_member_id) values
  (pg_temp.lr(101),pg_temp.lr(91),pg_temp.lr(71),pg_temp.lr(31),pg_temp.lr(21),
    'launch','create','pending',1,pg_temp.lr_sha('launch'),pg_catalog.jsonb_build_object(
      'schemaVersion',1,'targetState','active','campaignVersionId',pg_temp.lr(81),
      'sendingInboxId',pg_temp.lr(61),'mailboxAddress','one@launch-retry.example.test',
      'desiredGeneration',1),pg_temp.lr(11));

create temporary table lr_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on lr_results to provena_worker,provena_release_operator;
insert into lr_results select 'event',jsonb_build_object('requestId',t.outbox_event_id,
  'correlationId',o.correlation_id) from app.provider_campaign_transitions t
  join app.outbox_events o on o.id=t.outbox_event_id where t.id=pg_temp.lr(101);
set local role provena_worker;
insert into lr_results select 'loaded',private.load_sending_launch_event(pg_temp.lr(101),
  (value->>'correlationId')::uuid) from lr_results where name='event';
select is((select value->>'outcome' from lr_results where name='loaded'),'loaded',
  'the production loader queues an untouched create control');
select is(private.fail_sending_launch(pg_temp.lr(101),'retries_exhausted')->>'outcome','failed',
  'exhausted preparation records a terminal launch failure');
set local role provena_release_operator;
select is(private.retry_unattempted_sending_launch(pg_temp.lr(11),pg_temp.lr(999),
  pg_temp.lr(101),1,pg_temp.lr(300))->>'outcome','actor_forbidden','actor identity is required');
select is(pg_temp.retry_launch(null)->>'outcome','invalid_request','null generation is refused');
select is(private.retry_unattempted_sending_launch(pg_temp.lr(11),pg_temp.lr(1),
  pg_temp.lr(999),1,pg_temp.lr(300))->>'outcome','not_found','missing intent is refused');
select is(pg_temp.retry_launch(2)->>'outcome','generation_conflict','stale generation is refused');
set local role provena_migrator;
update app.campaigns set status='paused' where id=pg_temp.lr(71);
set local role provena_release_operator;
select is(pg_temp.retry_launch()->>'outcome','lifecycle_unavailable','paused campaigns cannot recover');
set local role provena_migrator;
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
    created_by_member_id,origin,content_hash) values
  (pg_temp.lr(82),pg_temp.lr(71),pg_temp.lr(21),2,1,pg_temp.lr(11),'cpl_edited',pg_temp.lr_sha('edited-copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
    body_template,template_variables_json) values
  (pg_temp.lr(82),1,0,'Edited subject','<p>Edited copy.</p>','[]'),
  (pg_temp.lr(82),2,3,null,'<p>Edited follow-up.</p>','[]');
update app.campaigns set status='launched',current_version_id=pg_temp.lr(82)
  where id=pg_temp.lr(71);
set local role provena_release_operator;
select is(pg_temp.retry_launch()->>'outcome','lifecycle_unavailable',
  'an edited current version cannot reuse the prior version approval');
set local role provena_migrator;
update app.campaigns set current_version_id=pg_temp.lr(81) where id=pg_temp.lr(71);
update app.sending_inboxes set retired_at=now() where id=pg_temp.lr(61);
set local role provena_release_operator;
select is(pg_temp.retry_launch()->>'outcome','lifecycle_unavailable','retired mailboxes cannot recover');
set local role provena_migrator;
update app.sending_inboxes set retired_at=null where id=pg_temp.lr(61);
update app.provider_campaign_control_requests set dispatch_started_at=now()
  where subject_id=pg_temp.lr(101);
set local role provena_release_operator;
select is(pg_temp.retry_launch()->>'outcome','provider_evidence_present','dispatch evidence closes recovery');
set local role provena_migrator;
update app.provider_campaign_control_requests set dispatch_started_at=null
  where subject_id=pg_temp.lr(101);
insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,
  completed_at,expires_at) values('provider_effect:instantly',
  'v1|instantly_campaign_create|'||pg_temp.lr(101)::text,pg_temp.lr_sha('attempt'),
  'failed',now(),now(),now()+interval '1 day');
set local role provena_release_operator;
select is(pg_temp.retry_launch()->>'outcome','provider_evidence_present',
  'even a failed provider effect forbids an unattempted retry');
set local role provena_migrator;
delete from app.idempotency_records where scope='provider_effect:instantly'
  and idempotency_key='v1|instantly_campaign_create|'||pg_temp.lr(101)::text;
savepoint cold_provisioned_retry;
update app.sending_inboxes set warmup_status='not_started',warmup_enabled=false,
  warmup_started_at=null,warmup_health_score=null,identity_observation_status='pending',
  identity_verified_revision=null where id=pg_temp.lr(61);
set local role provena_release_operator;
insert into lr_results values('cold-retry',pg_temp.retry_launch());
select is((select value->>'outcome' from lr_results where name='cold-retry'),'queued',
  'untouched provisioned recovery queues intent while warmup and identity are pending');
set local role provena_migrator;
insert into lr_results select 'cold-successor-event',jsonb_build_object('transitionId',t.id,
  'correlationId',o.correlation_id) from app.provider_campaign_transitions t
  join app.outbox_events o on o.id=t.outbox_event_id
  where t.id=(select (value->>'transitionId')::uuid from lr_results where name='cold-retry');
set local role provena_worker;
select is(private.load_sending_launch_event(
  (select (value->>'transitionId')::uuid from lr_results where name='cold-successor-event'),
  (select (value->>'correlationId')::uuid from lr_results where name='cold-successor-event'))->>'outcome',
  'blocked','queued recovery still cannot dispatch without current provisioned readiness');
rollback to cold_provisioned_retry;
savepoint unverified_client_retry;
insert into app.sending_inboxes(id,company_id,local_part,email,first_name,last_name,title,
  provider_connection_id,origin,client_connection_status,warmup_enabled,warmup_status,
  health_status,last_health_sync_at,slow_ramp_enabled,provider_reported_daily_cap)
  values(pg_temp.lr(64),pg_temp.lr(21),'client','client@launch-retry.example.test',
    'Synthetic','Client','Recruiter',pg_temp.lr(51),'client_connected','connected',false,
    'ready','healthy',now(),false,75);
insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
  values(pg_temp.lr(64),pg_temp.lr(21),pg_temp.lr(31),pg_temp.lr(11));
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,launch_state,desired_state,desired_generation)
  values(pg_temp.lr(94),pg_temp.lr(71),pg_temp.lr(31),pg_temp.lr(21),pg_temp.lr(64),
    pg_temp.lr(51),'failed','inactive',1);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,failure_code,settled_at,desired_generation,request_hash,
  inputs_json,created_by_member_id)
  select pg_temp.lr(104),pg_temp.lr(94),campaign_id,role_id,company_id,kind,step,state,
    failure_code,settled_at,desired_generation,request_hash,inputs_json||jsonb_build_object(
      'sendingInboxId',pg_temp.lr(64),'mailboxAddress','client@launch-retry.example.test'),
    created_by_member_id from app.provider_campaign_transitions where id=pg_temp.lr(101);
select private.enqueue_provider_campaign_control(t.outbox_event_id,t.provider_campaign_id,
  'provider_campaign_transition',t.id,'create',t.request_hash,t.desired_generation)
  from app.provider_campaign_transitions t where t.id=pg_temp.lr(104);
set local role provena_release_operator;
select is(private.retry_unattempted_sending_launch(pg_temp.lr(11),pg_temp.lr(1),
  pg_temp.lr(104),1,pg_temp.lr(300))->>'outcome','lifecycle_unavailable',
  'client-connected recovery retains strict current identity readiness');
rollback to unverified_client_retry;
set local role provena_release_operator;
insert into lr_results values('retry',pg_temp.retry_launch());
select is((select value->>'outcome' from lr_results where name='retry'),'queued',
  'an unattempted exhausted launch queues a successor');
select is(pg_temp.retry_launch()->>'outcome','replayed','the original request replays once');
select is(pg_temp.retry_launch(2)->>'outcome','generation_conflict','replay checks the expected generation');
set local role provena_migrator;
select is((select state from app.provider_campaign_transitions where id=pg_temp.lr(101)),
  'failed','the original failure is preserved');
select is((select failure_code from app.provider_campaign_transitions where id=pg_temp.lr(101)),
  'retries_exhausted','the original failure reason is preserved');
select is((select state from app.provider_campaign_control_requests where subject_id=pg_temp.lr(101)),
  'abandoned','only the untouched control is abandoned');
select is((select desired_generation from app.provider_campaigns where id=pg_temp.lr(91)),
  2::bigint,'the provider campaign advances exactly one generation');
select is((select count(*)::integer from app.provider_campaign_transitions where provider_campaign_id=pg_temp.lr(91)),
  2,'replay creates no additional transition');
select is((select t.inputs_json-'desiredGeneration' from app.provider_campaign_transitions t
  where t.id=(select (value->>'transitionId')::uuid from lr_results where name='retry')),
  (select inputs_json-'desiredGeneration' from app.provider_campaign_transitions where id=pg_temp.lr(101)),
  'the approved copy version and mailbox identity are preserved');
select is((select count(*)::integer from app.outbox_events where aggregate_id=
  (select (value->>'transitionId')::uuid from lr_results where name='retry')),1,'one durable outbox intent is created');
select is((select count(*)::integer from app.audit_events where action='sending.unattempted_launch_retried'
  and after_json->>'failedTransitionId'=pg_temp.lr(101)::text),1,'one audit receipt links both intents');
select is((select count(*)::integer from app.provider_campaign_serializations where provider_campaign_id=pg_temp.lr(91)),
  0,'recovery does not invent provider serialization');
insert into lr_results select 'successor-event',jsonb_build_object('transitionId',t.id,
  'correlationId',o.correlation_id) from app.provider_campaign_transitions t
  join app.outbox_events o on o.id=t.outbox_event_id
  where t.id=(select (value->>'transitionId')::uuid from lr_results where name='retry');
set local role provena_worker;
select is(private.fail_sending_launch(pg_temp.lr(101),'retries_exhausted')->>'outcome','replayed',
  'a late failure callback cannot fail the successor');
select is(private.record_sending_launch_serialization(pg_temp.lr(101),pg_temp.lr_sha('payload'),
  pg_temp.lr_sha('prepared'),(select value->'source' from lr_results where name='loaded'),
  '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":3}]')->>'reason','stale',
  'cached old source cannot serialize after recovery');
select is((select outcome from private.claim_provider_campaign_control(
  (select (value->>'requestId')::uuid from lr_results where name='event'),
  pg_temp.lr(311),pg_temp.lr(312),120)),'stale','the abandoned request cannot acquire a provider effect');
insert into lr_results select 'successor',private.load_sending_launch_event(
  (value->>'transitionId')::uuid,(value->>'correlationId')::uuid)
  from lr_results where name='successor-event';
select is((select value->>'outcome' from lr_results where name='successor'),'loaded',
  'the successor passes the ordinary launch loader');
select is((select value->'source'->'copy'->'steps'->0->>'subject' from lr_results where name='successor'),
  '','blank approved subject survives recovery');
set local role provena_migrator;
select is((select launch_state from app.provider_campaigns where id=pg_temp.lr(91)),
  'queued','late old callbacks leave the successor queued');
select is((select count(*)::integer from app.provider_campaign_serializations where provider_campaign_id=pg_temp.lr(91)),
  0,'a stale serialization callback writes nothing');
update app.sending_inboxes set warmup_health_score=0 where id=pg_temp.lr(61);
set local role provena_worker;
select is(private.load_sending_launch_event(
  (select (value->>'transitionId')::uuid from lr_results where name='successor-event'),
  (select (value->>'correlationId')::uuid from lr_results where name='successor-event'))->>'outcome',
  'blocked','recovery does not bypass current warm-up readiness');
set local role provena_migrator;
select is((select count(*)::integer from app.idempotency_records where scope='provider_effect:instantly'
  and idempotency_key='v1|instantly_campaign_create|'||pg_temp.lr(101)::text),0,
  'all recovery and stale callbacks leave provider effects untouched');
select * from finish();
rollback;
