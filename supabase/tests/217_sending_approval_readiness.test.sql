begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;
select has_function('private','load_campaign_sending_state_v2',array['uuid','uuid','uuid'],'approval progress has a versioned protected read');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_campaign_sending_state_v2(uuid,uuid,uuid)','EXECUTE'),'web may read approval presence');
select ok(not pg_catalog.has_function_privilege(r,'private.load_campaign_sending_state_v2(uuid,uuid,uuid)','EXECUTE'),'approval read is unavailable to '||r)
from unnest(array['anon','authenticated','service_role','provena_worker','provena_backup','provena_release_operator']) r;
select ok(exists(select 1 from app.schema_revisions where revision='20261019172537' and minimum_runtime_revision='20261019064524'),'approval read preserves the serving runtime floor');
reset role;
create function pg_temp.approval_id(n integer) returns uuid language sql immutable as $fn$
  select ('21700000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.approval_id(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.approval_id(2),pg_temp.approval_id(1),'approval@example.test','Approval CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.approval_id(3),'Approval Company','approval-company','UTC',pg_temp.approval_id(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.approval_id(4),pg_temp.approval_id(3),'Approval Role','active','UTC',pg_temp.approval_id(2)),
  (pg_temp.approval_id(5),pg_temp.approval_id(3),'No campaign Role','active','UTC',pg_temp.approval_id(2));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
values(pg_temp.approval_id(6),'instantly','global','global','Synthetic Instantly','connected',
  '{}','{}',now(),now(),pg_temp.approval_id(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id)
values(pg_temp.approval_id(7),pg_temp.approval_id(3),pg_temp.approval_id(4),'approval.example'::extensions.citext,
  'ready',now(),now(),pg_temp.approval_id(6),pg_temp.approval_id(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,health_status,provider_connection_id)
values
  (pg_temp.approval_id(8),pg_temp.approval_id(7),pg_temp.approval_id(3),'alpha','alpha@approval.example'::extensions.citext,
   'Alpha','Sender','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.approval_id(6)),
  (pg_temp.approval_id(9),pg_temp.approval_id(7),pg_temp.approval_id(3),'beta','beta@approval.example'::extensions.citext,
   'Beta','Sender','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.approval_id(6));
insert into app.campaigns(id,company_id,role_id,created_by_member_id)
values(pg_temp.approval_id(10),pg_temp.approval_id(3),pg_temp.approval_id(4),pg_temp.approval_id(2));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash)
values(pg_temp.approval_id(11),pg_temp.approval_id(10),pg_temp.approval_id(3),3,1,pg_temp.approval_id(2),
  'cpl_edited',pg_catalog.repeat('a',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.approval_id(12),pg_temp.approval_id(11),1,0,'Hello','<p>Hello.</p>','[]'),
  (pg_temp.approval_id(13),pg_temp.approval_id(11),2,3,null,'<p>Following up.</p>','[]');
update app.campaigns set current_version_id=pg_temp.approval_id(11),
  client_reviewed_version_id=pg_temp.approval_id(11),
  client_reviewed_by_member_id=pg_temp.approval_id(2),client_reviewed_at=now(),
  launched_version_id=pg_temp.approval_id(11),launched_at=now(),status='launched'
where id=pg_temp.approval_id(10);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.approval_id(14),pg_temp.approval_id(6),'campaign','provider_campaign',pg_temp.approval_id(16),
   'secret-provider-id','{}',now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,serialized_version_id,serialized_at,
  desired_generation,desired_state,observed_generation,observed_state,last_reconciled_at)
values
  (pg_temp.approval_id(16),pg_temp.approval_id(10),pg_temp.approval_id(4),pg_temp.approval_id(3),pg_temp.approval_id(8),
   pg_temp.approval_id(6),pg_temp.approval_id(14),'activating',pg_temp.approval_id(11),now(),2,'active',1,'inactive',now()),
  (pg_temp.approval_id(17),pg_temp.approval_id(10),pg_temp.approval_id(4),pg_temp.approval_id(3),pg_temp.approval_id(9),
   pg_temp.approval_id(6),null,'failed',null,null,1,'active',null,null,null);

update app.provider_connections set config_json='{"workspace_id":"approval-workspace"}' where id=pg_temp.approval_id(6);
set local role provena_web;
select is(private.load_campaign_sending_state_v2(null,null,null)->>'outcome','role_not_found','missing actor cannot inspect approval');
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(99),pg_temp.approval_id(4))->>'outcome','role_not_found','mismatched actor cannot inspect approval');
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(99))->>'outcome','role_not_found','unknown role stays absent');
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(5))->>'sendingApprovalRecorded','false','no campaign cannot report approval');
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','false','empty ledgers expose missing approval');
select ok(not(private.load_campaign_sending_state(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4)) ? 'sendingApprovalRecorded'),'existing projection remains unchanged for rolling deployment');
reset role;
create temporary table approval_results(name text primary key,value jsonb);
grant select,insert on approval_results to provena_migrator,provena_release_operator,provena_web;
set local role provena_release_operator;
insert into approval_results values('evidence',private.record_sending_release_capability_evidence(
 pg_temp.approval_id(6),'approval-workspace','sha256:'||repeat('a',64),
 array['all_step_and_carry_over_counting','counter_reset_time_zone','reopen_unfinished_positions','same_day_counter_preservation','seven_zero_day_restart','stale_control_fencing','unattended_window_expiry'],
 clock_timestamp(),clock_timestamp()+interval '2 days','sha256:'||repeat('b',64),pg_temp.approval_id(2),pg_temp.approval_id(101)));
reset role;
select is((select value->>'outcome' from approval_results where name='evidence'),'recorded','synthetic evidence is recorded through the operator');
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','false','evidence alone never grants sending approval');
set local role provena_release_operator;
insert into approval_results values('authorization',private.authorize_sending_release(
 (select (value->>'evidenceId')::uuid from approval_results where name='evidence'),
 pg_temp.approval_id(2),'Synthetic approval read test',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 day',pg_temp.approval_id(102),pg_temp.approval_id(103)));
reset role;
select is((select value->>'outcome' from approval_results where name='authorization'),'authorized','synthetic authorization is recorded through the operator');
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','true','current general approval is visible');
select ok(not(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))::text like '%approval-workspace%'),'projection exposes no workspace or proof material');
set local role provena_migrator;
update app.provider_connections set last_health_check_at=now()-interval '1 hour' where id=pg_temp.approval_id(6);
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','false','stale connection health fails closed');
set local role provena_migrator;
update app.provider_connections set last_health_check_at=now(),config_json='{"workspace_id":"different-workspace"}' where id=pg_temp.approval_id(6);
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','false','approval for a different workspace is not current');
set local role provena_migrator;
update app.provider_connections set config_json='{"workspace_id":"approval-workspace"}' where id=pg_temp.approval_id(6);
set local role provena_release_operator;
insert into approval_results values('revoke',private.revoke_sending_release_authorization(
 (select (value->>'authorizationId')::uuid from approval_results where name='authorization'),
 pg_temp.approval_id(2),'Synthetic stop',pg_temp.approval_id(104),pg_temp.approval_id(105)));
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','false','revoked approval is immediately unavailable');
set local role provena_migrator;
-- Seed historical immutable facts directly; no sleep or clock mutation is needed.
insert into app.sending_release_authorizations(id,provider_connection_id,provider_workspace_key,capability_evidence_id,authorized_by_member_id,generation,normalized_reason,idempotency_key,correlation_id,valid_from,valid_until,authorized_at)
select pg_temp.approval_id(106),pg_temp.approval_id(6),'approval-workspace',(value->>'evidenceId')::uuid,pg_temp.approval_id(2),2,'Synthetic expired approval',pg_temp.approval_id(107),pg_temp.approval_id(108),now()-interval '2 days',now()-interval '1 day',now()-interval '2 days' from approval_results where name='evidence';
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','false','expired latest authorization does not restore an older generation');
set local role provena_migrator;
insert into app.scoped_sending_grants(id,campaign_id,sending_inbox_id,provider_campaign_id,provider_connection_id,source_version_id,source_generation,provider_workspace_key,provider_credential_sha256,payload_sha256,policy_snapshot,member_count,lifetime_liability_limit,valid_from,valid_until,approved_by_member_id,idempotency_key,request_sha256,correlation_id)
values(pg_temp.approval_id(110),pg_temp.approval_id(10),pg_temp.approval_id(8),pg_temp.approval_id(16),pg_temp.approval_id(6),pg_temp.approval_id(11),2,'approval-workspace','sha256:'||repeat('a',64),repeat('b',64),'{}',1,3,now()-interval '1 minute',now()+interval '1 day',pg_temp.approval_id(2),pg_temp.approval_id(111),repeat('c',64),pg_temp.approval_id(112));
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','true','scoped approval remains distinct and visible without general evidence');
set local role provena_migrator;
insert into app.scoped_sending_grant_revocations(grant_id,revoked_by_member_id,reason,idempotency_key,correlation_id)
values(pg_temp.approval_id(110),pg_temp.approval_id(2),'Synthetic scoped stop',pg_temp.approval_id(113),pg_temp.approval_id(114));
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.approval_id(2),pg_temp.approval_id(1),pg_temp.approval_id(4))->>'sendingApprovalRecorded','false','scoped revocation is immediately visible');
reset role;
select * from finish();
rollback;
