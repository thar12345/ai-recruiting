-- SND-20B exact effect admission. Synthetic rows only; no provider calls.
begin;
select plan(26);

-- The real day-control loader reads the wall clock. Keep this positive fixture
-- at least six hours from midnight; UTC 23:59 is outside a 0..1439 window.
select pg_catalog.set_config('TimeZone',case
  when extract(hour from clock_timestamp() at time zone 'UTC') < 6 then 'Etc/GMT-12'
  when extract(hour from clock_timestamp() at time zone 'UTC') >= 18 then 'Etc/GMT+12'
  else 'UTC' end,true);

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

-- Activation must cross the real day recheck and configured-day proof, not a
-- synthetic transition.step='activate' with missing campaign parents.
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.s20b(13),'Admission Company','admission-company',current_setting('TimeZone'),pg_temp.s20b(1));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.s20b(12),pg_temp.s20b(13),'Admission Role','active',current_setting('TimeZone'),pg_temp.s20b(1));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id)
values(pg_temp.s20b(90),pg_temp.s20b(13),pg_temp.s20b(12),'admission.example','warming',
  now()-interval '30 days',now()-interval '29 days',pg_temp.s20b(2),pg_temp.s20b(1));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,provider_connection_id,provider_reported_daily_cap)
values(pg_temp.s20b(14),pg_temp.s20b(90),pg_temp.s20b(13),'sender',
  'sender@admission.example','Synthetic','Sender','Recruiter','ready',true,
  now()-interval '28 days',99,pg_temp.s20b(2),30);
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id,company_id,role_id,created_by_member_id)
values(pg_temp.s20b(11),pg_temp.s20b(13),pg_temp.s20b(12),pg_temp.s20b(1));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash)
values(pg_temp.s20b(15),pg_temp.s20b(11),pg_temp.s20b(13),1,1,pg_temp.s20b(1),
  'cpl_edited',repeat('1',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s20b(15),1,0,'Synthetic subject','<p>Synthetic copy.</p>','[]'),
  (pg_temp.s20b(15),2,3,null,'<p>Synthetic follow-up.</p>','[]');
update app.campaigns set status='launched',current_version_id=pg_temp.s20b(15),
  launched_version_id=pg_temp.s20b(15),launched_at=now(),
  client_reviewed_version_id=pg_temp.s20b(15),client_reviewed_by_member_id=pg_temp.s20b(1),
  client_reviewed_at=now() where id=pg_temp.s20b(11);
update app.sending_policy set send_time_zone=current_setting('TimeZone'),send_weekdays='{1,2,3,4,5,6,7}',
  window_start_minute=0,window_end_minute=1439 where id;
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at,last_synced_at)
values(pg_temp.s20b(91),pg_temp.s20b(2),'campaign','provider_campaign',pg_temp.s20b(10),
  pg_temp.s20b(92)::text,'{}',now(),now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation,
  serialized_version_id,serialized_at)
values(pg_temp.s20b(10),pg_temp.s20b(11),pg_temp.s20b(12),pg_temp.s20b(13),
  pg_temp.s20b(14),pg_temp.s20b(2),pg_temp.s20b(91),'created','active',1,
  pg_temp.s20b(15),now());
select private.ensure_mailbox_send_ledger(pg_temp.s20b(10),clock_timestamp());
insert into s20b_results select 'day-subject',to_jsonb(requested)
from private.request_provider_campaign_day_authorization(pg_temp.s20b(10),current_date,1) requested;
insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,prepared_request_hash,pinned_source_json,
  step_mapping_json,desired_generation)
select pg_temp.s20b(10),pg_temp.s20b(11),(value->>'transition_id')::uuid,
  pg_temp.s20b(15),repeat('b',64),repeat('c',64),'{}','[]',1
from s20b_results where name='day-subject';
insert into s20b_results select 'day-readback',jsonb_build_object(
  'externalId',pg_temp.s20b(92)::text,'sourceVersionId',pg_temp.s20b(15),
  'payloadSha256',repeat('b',64),'authorization',jsonb_build_object(
    'providerCampaignId',pg_temp.s20b(10),'generation',1,'totalAllowance',total_allowance,
    'window',jsonb_build_object('policyDay',policy_day,
      'opensAt',floor(extract(epoch from window_start_at)*1000)::bigint,
      'closesAt',floor(extract(epoch from window_end_at)*1000)::bigint)))
from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s20b(14);
set local role provena_worker;
select private.enqueue_provider_campaign_control(pg_temp.s20b(56),pg_temp.s20b(10),
  'provider_campaign_transition',(value->>'transition_id')::uuid,'configure_day',repeat('c',64),1)
from s20b_results where name='day-subject';
insert into s20b_results select 'day-claim',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s20b(56),pg_temp.s20b(93),pg_temp.s20b(94),120) claimed;
insert into s20b_results select 'day-settled',private.settle_sending_day_control(pg_temp.s20b(56),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'confirmed','readback',pg_temp.s20b(92)::text,
  (select value from s20b_results where name='day-readback'))
from s20b_results where name='day-claim';
select is((select value->>'projection' from s20b_results where name='day-settled'),
  'current','activation fixture obtains configured-day proof through actual claimed settlement');
insert into s20b_results select 'day-candidate',private.load_sending_day_control_candidate(
  pg_temp.s20b(10),(value->>'transition_id')::uuid,'daily_opening',pg_temp.s20b(95),pg_temp.s20b(96))
from s20b_results where name='day-subject';
select is((select value->>'operation' from s20b_results where name='day-candidate'),
  'activate','the production day loader selects activation only after confirmed configuration');
set local role provena_migrator;

-- Other admission lanes retain their focused synthetic already-claimed work;
-- no missing foreign-key parent is used by the activation recheck.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.provider_campaigns set owner_claim_token=pg_temp.s20b(20),owner_claim_generation=1,
  owner_lease_expires_at=clock_timestamp()+interval '10 minutes',next_control_ordinal=7
where id=pg_temp.s20b(10);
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
  (pg_temp.s20b(50),pg_temp.s20b(10),2,'provider_campaign_transition',pg_temp.s20b(30),
    'activate',repeat('4',64),1,pg_temp.s20b(20),1,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(51),pg_temp.s20b(10),3,'send_release_batch',pg_temp.s20b(31),
    'leads_add',repeat('5',64),1,pg_temp.s20b(21),2,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(52),pg_temp.s20b(10),4,'enrollment_control_transition',pg_temp.s20b(32),
    'lead_resume',repeat('6',64),1,pg_temp.s20b(22),3,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(53),pg_temp.s20b(10),5,'provider_campaign_transition',pg_temp.s20b(30),
    'pause',repeat('7',64),1,pg_temp.s20b(24),4,clock_timestamp()+interval '10 minutes','claimed'),
  (pg_temp.s20b(54),pg_temp.s20b(10),6,'provider_campaign_transition',pg_temp.s20b(30),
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
select is(private.recheck_sending_day_control(pg_temp.s20b(50),pg_temp.s20b(20),1,
    pg_temp.s20b(80),1)#>>'{dayControl,status}','eligible',
  'the exact activation claim crosses the real protected current-day recheck');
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
set local role provena_release_operator;
insert into s20b_results values('permanent-evidence',private.record_sending_release_capability_evidence(
  pg_temp.s20b(2),'workspace-b','sha256:'||repeat('b',64),pg_temp.s20b_capabilities(),
  clock_timestamp(),null,'sha256:'||repeat('d',64),pg_temp.s20b(1),pg_temp.s20b(201)));
reset role;
select is((select value->>'outcome' from s20b_results where name='permanent-evidence'),'recorded',
  'non-expiring evidence is recorded through the protected operator');
set local role provena_release_operator;
insert into s20b_results values('permanent-authorization',private.authorize_sending_release(
  (select (value->>'evidenceId')::uuid from s20b_results where name='permanent-evidence'),
  pg_temp.s20b(1),'Synthetic non-expiring authority.',clock_timestamp()-interval '1 minute',
  null,pg_temp.s20b(202),pg_temp.s20b(203)));
reset role;
select is((select value->>'outcome' from s20b_results where name='permanent-authorization'),'authorized',
  'non-expiring approval supersedes the bounded approval');
set local role provena_worker;
insert into s20b_results values('resume',private.admit_sending_release_effect(
  pg_temp.s20b(52),pg_temp.s20b(22),3,pg_temp.s20b(82),1,
  'sha256:'||repeat('b',64),pg_temp.s20b(62)));
select is((select value->>'outcome' from s20b_results where name='resume'),'admitted',
  'individual lead resume is admitted with non-expiring authority and its exact claimed control');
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
    and a.authorization_generation=case when a.effect_kind='lead_resume' then 2 else 1 end
    and a.capability_evidence_id is not null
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
  (select (value->>'authorizationId')::uuid from s20b_results where name='permanent-authorization'),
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
values(pg_temp.s20b(55),pg_temp.s20b(10),7,'provider_campaign_transition',pg_temp.s20b(33),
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
  'revoking non-expiring approval closes the effect boundary without restoring bounded authority');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.sending_release_effect_admissions),3,
  'failed and unauthorized attempts append no admission evidence');

select * from finish();
rollback;
