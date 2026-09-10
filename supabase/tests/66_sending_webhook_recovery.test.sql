-- SND-15: provider-free durable webhook discovery and operator-authorized resume.
begin;
select plan(23);
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s66(n integer) returns uuid language sql immutable as $fn$
  select ('66000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s66(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s66(2),pg_temp.s66(1),'snd15-webhook@example.test','Webhook Operator');
insert into app.provider_connections(
  id,public_id,provider,scope_type,scope_key,display_name,status,config_json,
  capabilities_json,connected_at,created_by_member_id)
values (
  pg_temp.s66(3),pg_temp.s66(4),'instantly','global','global','Synthetic Instantly',
  'connected',
  pg_catalog.jsonb_build_object(
    'probe',pg_catalog.jsonb_build_object('owner','warmup'),
    'webhook',pg_catalog.jsonb_build_object(
      'schemaVersion',1,'id','hook-66',
      'url','https://workflows.example.test/api/webhooks/instantly/' || pg_temp.s66(4)::text,
      'eventType','all_events','lifecycle','disabled','createdAt','2026-09-10T10:00:00Z',
      'health',pg_catalog.jsonb_build_object('lagging',false))),
  '{}'::jsonb,'2026-09-10T09:00:00Z',pg_temp.s66(2));
insert into app.provider_connections(
  id,public_id,provider,scope_type,scope_key,display_name,status,config_json,
  capabilities_json,connected_at,created_by_member_id,created_at)
values
  (pg_temp.s66(7),pg_temp.s66(8),'instantly','workspace','wrong-a',
   'Wrong scoped Instantly A','connected','{}'::jsonb,'{}'::jsonb,
   '2026-09-10T08:00:00Z',pg_temp.s66(2),'2026-09-09T08:00:00Z'),
  (pg_temp.s66(9),pg_temp.s66(10),'instantly','workspace','wrong-b',
   'Wrong scoped Instantly B','connected','{}'::jsonb,'{}'::jsonb,
   '2026-09-10T08:00:00Z',pg_temp.s66(2),'2026-09-09T08:01:00Z');
insert into app.operator_tasks(
  id,type,status,dedupe_key,created_at,completed_at)
values (
  pg_temp.s66(5),'provider_failure','open',
  'sending_webhook:resume_required:' || pg_temp.s66(3)::text,
  '2026-09-10T10:05:00Z',null);
reset role;

select ok(has_function_privilege('provena_worker',
  'private.list_sending_webhook_recovery_candidates(integer)','EXECUTE'),
  'worker can list webhook recovery candidates');
select ok(not has_function_privilege('provena_web',
  'private.list_sending_webhook_recovery_candidates(integer)','EXECUTE'),
  'web cannot list webhook recovery candidates');
select ok(not has_function_privilege('authenticated',
  'private.list_sending_webhook_recovery_candidates(integer)','EXECUTE'),
  'authenticated cannot list webhook recovery candidates');
select ok(has_function_privilege('provena_worker',
  'private.complete_sending_webhook_resume(uuid,uuid,text,text,timestamptz)','EXECUTE'),
  'worker can complete an exact resume transition');
select ok(not has_function_privilege('provena_web',
  'private.complete_sending_webhook_resume(uuid,uuid,text,text,timestamptz)','EXECUTE'),
  'web cannot complete a resume transition');
select ok(has_function_privilege('provena_worker',
  'private.authorize_sending_webhook_resume(uuid,uuid,timestamptz)','EXECUTE'),
  'worker has the narrow operator authorization door');
select ok(not has_function_privilege('provena_web',
  'private.authorize_sending_webhook_resume(uuid,uuid,timestamptz)','EXECUTE'),
  'web cannot authorize a resume transition');

set local role provena_worker;
select is((select outcome from private.authorize_sending_webhook_resume(
  pg_temp.s66(3),pg_temp.s66(6),'2026-09-10T10:06:00Z')),'conflict',
  'authorization is fenced to the exact open task');
select is((select outcome from private.authorize_sending_webhook_resume(
  pg_temp.s66(3),pg_temp.s66(5),'2026-09-10T10:06:00Z')),'completed',
  'operator authorization completes the exact durable transition');
create temporary table s66_candidate as
select * from private.list_sending_webhook_recovery_candidates(1);
select is((select pg_catalog.count(*)::integer from s66_candidate),1,
  'wrong-scope Instantly rows cannot consume the bounded candidate window');
select is((select provider_connection_id from s66_candidate),pg_temp.s66(3),
  'candidate carries internal connection identity');
select is((select public_id from s66_candidate),pg_temp.s66(4),
  'candidate carries the non-secret callback route identity');
select is((select resume_transition_id from s66_candidate),pg_temp.s66(5),
  'completed exact operator task is the resume transition subject');

select is((select outcome from private.complete_sending_webhook_resume(
  pg_temp.s66(3),pg_temp.s66(6),'hook-66',
  'https://workflows.example.test/api/webhooks/instantly/' || pg_temp.s66(4)::text,
  '2026-09-10T10:07:00Z')),'conflict',
  'an unrecognized transition cannot authorize resume');
select is((select outcome from private.complete_sending_webhook_resume(
  pg_temp.s66(3),pg_temp.s66(5),'wrong-hook',
  'https://workflows.example.test/api/webhooks/instantly/' || pg_temp.s66(4)::text,
  '2026-09-10T10:07:00Z')),'conflict',
  'stale webhook identity cannot authorize resume');
select is((select outcome from private.complete_sending_webhook_resume(
  pg_temp.s66(3),pg_temp.s66(5),'hook-66',
  'https://workflows.example.test/api/webhooks/instantly/' || pg_temp.s66(4)::text,
  '2026-09-10T10:07:00Z')),'completed',
  'exact completed operator transition settles active');
reset role;

select is((select config_json #>> '{webhook,lifecycle}'
  from app.provider_connections where id=pg_temp.s66(3)),'active',
  'resume changes only webhook lifecycle');
select is((select config_json #>> '{webhook,lastResumeTaskId}'
  from app.provider_connections where id=pg_temp.s66(3)),pg_temp.s66(5)::text,
  'resume transition is durably consumed');
select is((select config_json #>> '{probe,owner}'
  from app.provider_connections where id=pg_temp.s66(3)),'warmup',
  'resume preserves probe-owned config keys');
select is((select status::text from app.provider_connections
  where id=pg_temp.s66(3)),'connected',
  'resume does not change probe-owned connection status');

set local role provena_worker;
select is((select resume_transition_id::text
  from private.list_sending_webhook_recovery_candidates(100)
  where provider_connection_id=pg_temp.s66(3)),null,
  'consumed transition is not offered again');
select is((select outcome from private.complete_sending_webhook_resume(
  pg_temp.s66(3),pg_temp.s66(5),'hook-66',
  'https://workflows.example.test/api/webhooks/instantly/' || pg_temp.s66(4)::text,
  '2026-09-10T10:08:00Z')),'conflict',
  'resume completion replay cannot consume the transition twice');
reset role;

select is((select action from app.audit_events
  where resource_id=pg_temp.s66(5)),'sending.webhook_resume_authorized',
  'manual authorization leaves a redacted audit record');

select * from finish();
rollback;
