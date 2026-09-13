-- SND-20B exact effect admission. Synthetic rows only; no provider calls.
begin;
select plan(21);

grant provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s20b(n integer) returns uuid language sql immutable as $fn$
  select ('98000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s20b_capabilities() returns text[] language sql immutable as $fn$
  select array['all_step_and_carry_over_counting','counter_reset_time_zone',
    'reopen_unfinished_positions','same_day_counter_preservation',
    'seven_zero_day_restart','stale_control_fencing','unattended_window_expiry']::text[];
$fn$;
create function pg_temp.s20b_policy() returns jsonb language sql immutable as $fn$
  select '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb;
$fn$;
create temporary table s20b_results(name text primary key,value jsonb) on commit drop;
grant select,insert on s20b_results to provena_migrator,provena_worker,provena_release_operator;

select ok(exists(select 1 from app.schema_revisions where revision='20260913161000'),
  'SND-20B records its additive schema revision');
select is((select pg_catalog.count(*)::integer from (values
    ('public'),('anon'),('authenticated'),('service_role'),('authenticator'),
    ('supabase_auth_admin'),('provena_web'),
    ('provena_worker'),('provena_release_operator')) caller(name)
  where pg_catalog.has_table_privilege(caller.name,
    'app.sending_release_effect_admissions','SELECT,INSERT,UPDATE,DELETE')),0,
  'the admission ledger is inaccessible to public, API, runtime, and operator roles');
select ok(pg_catalog.has_table_privilege('provena_backup',
    'app.sending_release_effect_admissions','SELECT')
  and not pg_catalog.has_table_privilege('provena_backup',
    'app.sending_release_effect_admissions','INSERT,UPDATE,DELETE'),
  'backup has read-only admission-ledger access');
select ok(pg_catalog.has_function_privilege('provena_worker',
    'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)','EXECUTE')
  and not exists(select 1 from (values ('public'),('anon'),('authenticated'),
      ('service_role'),('authenticator'),('supabase_auth_admin'),('provena_migrator'),
      ('provena_web'),('provena_backup'),('provena_release_operator')) caller(name)
    where pg_catalog.has_function_privilege(caller.name,
      'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)','EXECUTE')),
  'only the worker can execute effect admission');

set local role provena_migrator;
insert into app.members(id,email,display_name) values
  (pg_temp.s20b(1),'snd20b@example.test','SND-20B Operator');
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
  status,config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
values(pg_temp.s20b(2),'instantly','global','global','Synthetic Instantly','connected',
  '{"workspace_id":"workspace-b"}','{}',clock_timestamp(),clock_timestamp(),pg_temp.s20b(1));

set local role provena_release_operator;
insert into s20b_results values('evidence',private.record_sending_release_capability_evidence(
  pg_temp.s20b(2),'workspace-b','sha256:'||repeat('b',64),pg_temp.s20b_capabilities(),
  clock_timestamp(),clock_timestamp()+interval '7 days','sha256:'||repeat('a',64),
  pg_temp.s20b(1),pg_temp.s20b(3)));
insert into s20b_results select 'authorization',private.authorize_sending_release(
  (select (value->>'evidenceId')::uuid from s20b_results where name='evidence'),
  pg_temp.s20b(1),'Synthetic SND-20B authority.',clock_timestamp()-interval '1 minute',
  clock_timestamp()+interval '2 days',pg_temp.s20b(4),pg_temp.s20b(5));
set local role provena_migrator;

-- Foreign keys are irrelevant to this focused command test. The rows below
-- retain every check constraint and exactly model already-claimed runtime work.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,launch_state,desired_state,desired_generation,
  owner_claim_token,owner_claim_generation,owner_lease_expires_at,next_control_ordinal)
values(pg_temp.s20b(10),pg_temp.s20b(11),pg_temp.s20b(12),pg_temp.s20b(13),
  pg_temp.s20b(14),pg_temp.s20b(2),'queued','active',1,pg_temp.s20b(20),1,
  clock_timestamp()+interval '10 minutes',6);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json)
values(pg_temp.s20b(30),pg_temp.s20b(10),pg_temp.s20b(11),pg_temp.s20b(12),
  pg_temp.s20b(13),'launch','activate','running',1,repeat('1',64),'{}');
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id)
values(pg_temp.s20b(31),pg_temp.s20b(13),pg_temp.s20b(12),pg_temp.s20b(11),
  pg_temp.s20b(15),pg_temp.s20b(10),pg_temp.s20b(14),current_date,pg_temp.s20b(16),
  'snd20b',repeat('2',64),pg_temp.s20b(17),1,'{}',pg_temp.s20b_policy(),1,
  '{"schemaVersion":1,"excluded":[]}','prepared',pg_temp.s20b(18));
insert into app.enrollment_control_transitions(id,sequence_enrollment_id,
  provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,person_id,
  contact_method_id,kind,cause,control_generation,desired_target,request_hash,state,
  claimed_by,claim_token,lease_expires_at,actor_kind,owner_claim_generation,
  effect_claim_token,effect_claim_generation,claim_mode)
values(pg_temp.s20b(32),pg_temp.s20b(40),pg_temp.s20b(10),pg_temp.s20b(11),
  pg_temp.s20b(12),pg_temp.s20b(13),pg_temp.s20b(41),pg_temp.s20b(42),pg_temp.s20b(43),
  'resume','mailbox_unusable',1,'active',repeat('3',64),'running','worker',
  pg_temp.s20b(22),clock_timestamp()+interval '10 minutes','system',3,
  pg_temp.s20b(23),1,'perform');
insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,
  subject_kind,subject_id,operation,request_hash,desired_generation,claim_token,
  claim_generation,lease_expires_at,state)
values
  (pg_temp.s20b(50),pg_temp.s20b(10),1,'provider_campaign_transition',pg_temp.s20b(30),
    'activate',repeat('4',64),1,pg_temp.s20b(20),1,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(51),pg_temp.s20b(10),2,'send_release_batch',pg_temp.s20b(31),
    'leads_add',repeat('5',64),1,pg_temp.s20b(21),2,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(52),pg_temp.s20b(10),3,'enrollment_control_transition',pg_temp.s20b(32),
    'lead_resume',repeat('6',64),1,pg_temp.s20b(22),3,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(53),pg_temp.s20b(10),4,'provider_campaign_transition',pg_temp.s20b(30),
    'pause',repeat('7',64),1,pg_temp.s20b(24),4,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(54),pg_temp.s20b(10),5,'provider_campaign_transition',pg_temp.s20b(30),
    'activate',repeat('8',64),1,pg_temp.s20b(25),5,clock_timestamp()-interval '1 minute','claimed');
insert into app.idempotency_records(scope,idempotency_key,request_hash,status,
  started_at,expires_at,claim_token,claim_generation) values
  ('provider_effect:instantly','v1|instantly_campaign_activate|'||pg_temp.s20b(30),
    'v1|instantly_campaign_activate|'||pg_temp.s20b(30),'processing',clock_timestamp(),
    clock_timestamp()+interval '30 days',pg_temp.s20b(80),1),
  ('provider_effect:instantly','v1|instantly_leads_add|'||pg_temp.s20b(31),
    'v1|instantly_leads_add|'||pg_temp.s20b(31),'processing',clock_timestamp(),
    clock_timestamp()+interval '30 days',pg_temp.s20b(81),1),
  ('provider_effect:instantly','v1|instantly_lead_resume|'||pg_temp.s20b(32),
    'v1|instantly_lead_resume|'||pg_temp.s20b(32),'processing',clock_timestamp(),
    clock_timestamp()+interval '30 days',pg_temp.s20b(82),1);
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

set local role provena_worker;
insert into s20b_results values('activate',private.admit_sending_release_effect(
  pg_temp.s20b(50),pg_temp.s20b(20),1,pg_temp.s20b(80),1,
  'sha256:'||repeat('b',64),pg_temp.s20b(60)));
select is((select value->>'outcome' from s20b_results where name='activate'),'admitted',
  'campaign activation is admitted from its exact claimed control');
select is(private.admit_sending_release_effect(pg_temp.s20b(50),pg_temp.s20b(20),1,
    pg_temp.s20b(80),1,'sha256:'||repeat('b',64),pg_temp.s20b(63))->>'outcome','replayed',
  'an exact claimed effect replays its one admission');
select is(private.admit_sending_release_effect(pg_temp.s20b(50),pg_temp.s20b(20),1,
    pg_temp.s20b(80),1,'sha256:'||repeat('c',64),pg_temp.s20b(64))->>'outcome','conflict',
  'an admitted control cannot be rebound to another credential');
select is(private.admit_sending_release_effect(pg_temp.s20b(50),pg_temp.s20b(20),1,
    pg_temp.s20b(99),1,'sha256:'||repeat('b',64),pg_temp.s20b(64))->>'outcome',
  'stale_control','a mismatched provider-effect claim cannot cross the boundary');
set local role provena_migrator;
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.provider_campaign_control_requests set claim_token=pg_temp.s20b(27),
  claim_generation=7 where id=pg_temp.s20b(50);
update app.provider_campaigns set owner_claim_token=pg_temp.s20b(27),
  owner_claim_generation=7 where id=pg_temp.s20b(10);
update app.idempotency_records set claim_token=pg_temp.s20b(84),claim_generation=2
where scope='provider_effect:instantly'
  and idempotency_key='v1|instantly_campaign_activate|'||pg_temp.s20b(30);
reset role;
set local session_replication_role = origin;
set local role provena_worker;
select is(private.admit_sending_release_effect(pg_temp.s20b(50),pg_temp.s20b(27),7,
    pg_temp.s20b(84),2,'sha256:'||repeat('b',64),pg_temp.s20b(64))->>'outcome',
  'replayed','a definite retry replays prior admission under exact current claim fences');
set local role provena_migrator;
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.provider_campaigns set owner_claim_token=pg_temp.s20b(21),
  owner_claim_generation=2,owner_lease_expires_at=clock_timestamp()+interval '10 minutes'
where id=pg_temp.s20b(10);
reset role;
set local session_replication_role = origin;
set local role provena_worker;
insert into s20b_results values('leads',private.admit_sending_release_effect(
  pg_temp.s20b(51),pg_temp.s20b(21),2,pg_temp.s20b(81),1,
  'sha256:'||repeat('b',64),pg_temp.s20b(61)));
select is((select value->>'outcome' from s20b_results where name='leads'),'admitted',
  'batch lead enrollment is admitted from its exact claimed control');
set local role provena_migrator;
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.provider_campaigns set owner_claim_token=pg_temp.s20b(22),
  owner_claim_generation=3,owner_lease_expires_at=clock_timestamp()+interval '10 minutes'
where id=pg_temp.s20b(10);
reset role;
set local session_replication_role = origin;
set local role provena_worker;
insert into s20b_results values('resume',private.admit_sending_release_effect(
  pg_temp.s20b(52),pg_temp.s20b(22),3,pg_temp.s20b(82),1,
  'sha256:'||repeat('b',64),pg_temp.s20b(62)));
select is((select value->>'outcome' from s20b_results where name='resume'),'admitted',
  'individual lead resume is admitted from its exact claimed control');
select is(private.admit_sending_release_effect(pg_temp.s20b(53),pg_temp.s20b(24),4,
    pg_temp.s20b(84),1,'sha256:'||repeat('b',64),pg_temp.s20b(65))->>'outcome','operation_not_admitted',
  'campaign pause remains available without creating release admission');
select is(private.admit_sending_release_effect(pg_temp.s20b(54),pg_temp.s20b(25),5,
    pg_temp.s20b(85),1,'sha256:'||repeat('b',64),pg_temp.s20b(66))->>'outcome','stale_control',
  'an expired claim cannot cross the release boundary');
select is(private.admit_sending_release_effect(pg_temp.s20b(52),pg_temp.s20b(99),3,
    pg_temp.s20b(82),1,'sha256:'||repeat('b',64),pg_temp.s20b(67))->>'outcome','stale_control',
  'a mismatched claim token cannot cross the release boundary');
set local role provena_migrator;

select is((select pg_catalog.count(*)::integer from app.sending_release_effect_admissions),3,
  'the ledger contains one row for each admitted spend-increasing effect');
select ok((select bool_and(a.provider_connection_id=pg_temp.s20b(2)
    and a.provider_workspace_key='workspace-b'
    and a.authorization_generation=1 and a.capability_evidence_id is not null
    and a.effect_scope='provider_effect:instantly'
    and a.effect_claim_token is not null and a.effect_claim_generation=1)
  from app.sending_release_effect_admissions a),
  'admissions pin authority, evidence, account, workspace, and generation');
select throws_ok($$update app.sending_release_effect_admissions set effect_kind='lead_resume'$$,
  '23514','Sending release effect admissions are append-only.',
  'admission evidence cannot be updated');
select throws_ok($$delete from app.sending_release_effect_admissions$$,
  '23514','Sending release effect admissions are append-only.',
  'admission evidence cannot be deleted');

set local role provena_release_operator;
insert into s20b_results values('revoked',private.revoke_sending_release_authorization(
  (select (value->>'authorizationId')::uuid from s20b_results where name='authorization'),
  pg_temp.s20b(1),'Synthetic revocation.',pg_temp.s20b(70),pg_temp.s20b(71)));
set local role provena_migrator;
select is((select value->>'outcome' from s20b_results where name='revoked'),'revoked',
  'revocation succeeds through the replacement row-locking command');

-- A fresh control under the same now-revoked authorization must fail closed.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json)
values(pg_temp.s20b(33),pg_temp.s20b(10),pg_temp.s20b(11),pg_temp.s20b(12),
  pg_temp.s20b(13),'resume','activate','running',1,repeat('9',64),'{}');
insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,
  subject_kind,subject_id,operation,request_hash,desired_generation,claim_token,
  claim_generation,lease_expires_at,state)
values(pg_temp.s20b(55),pg_temp.s20b(10),6,'provider_campaign_transition',pg_temp.s20b(33),
  'activate',repeat('a',64),1,pg_temp.s20b(26),6,clock_timestamp()+interval '10 minutes','claimed');
insert into app.idempotency_records(scope,idempotency_key,request_hash,status,
  started_at,expires_at,claim_token,claim_generation)
values('provider_effect:instantly','v1|instantly_campaign_activate|'||pg_temp.s20b(33),
  'v1|instantly_campaign_activate|'||pg_temp.s20b(33),'processing',clock_timestamp(),
  clock_timestamp()+interval '30 days',pg_temp.s20b(83),1);
update app.provider_campaigns set owner_claim_token=pg_temp.s20b(26),
  owner_claim_generation=6,owner_lease_expires_at=clock_timestamp()+interval '10 minutes'
where id=pg_temp.s20b(10);
reset role;
set local session_replication_role = origin;
set local role provena_worker;
select is(private.admit_sending_release_effect(pg_temp.s20b(55),pg_temp.s20b(26),6,
    pg_temp.s20b(83),1,'sha256:'||repeat('b',64),pg_temp.s20b(72))->>'outcome','authorization_revoked',
  'a revocation committed before admission closes the effect boundary');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.sending_release_effect_admissions),3,
  'failed and unauthorized attempts append no admission evidence');

select * from finish();
rollback;
