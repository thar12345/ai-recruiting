-- Real protected loader + authority commands. All evidence below is synthetic.
begin;
select plan(15);
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
create function pg_temp.s110(n integer) returns uuid language sql immutable as $fn$
  select ('11000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s110_caps() returns text[] language sql immutable as $fn$
  select array['all_step_and_carry_over_counting','counter_reset_time_zone',
    'reopen_unfinished_positions','same_day_counter_preservation',
    'seven_zero_day_restart','stale_control_fencing','unattended_window_expiry']::text[];
$fn$;
create temporary table authority_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on authority_results to provena_worker,provena_migrator,provena_release_operator;

select ok(pg_catalog.has_function_privilege('provena_worker',
  'private.load_authorized_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,text,timestamptz)','EXECUTE'),
  'worker can load account-bound day controls');
select is((select count(*)::integer from (values('anon'),('authenticated'),
  ('service_role'),('provena_web'),('provena_backup'),('provena_release_operator')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,
    'private.load_authorized_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,text,timestamptz)','EXECUTE')),
  0,'UI, API, backup and authority operator cannot load day-control private source');
select ok(not exists(select 1 from pg_catalog.pg_proc procedure
  cross join lateral pg_catalog.aclexplode(coalesce(procedure.proacl,
    pg_catalog.acldefault('f',procedure.proowner))) permission
  where procedure.oid='private.load_authorized_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,text,timestamptz)'::regprocedure
    and permission.grantee=0 and permission.privilege_type='EXECUTE'),
  'PUBLIC has no execution grant on account-bound day control loading');
select ok((select not prosecdef and proowner='provena_migrator'::regrole
    and proconfig @> array['search_path=""']
  from pg_catalog.pg_proc where oid=
    'private.load_authorized_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,text,timestamptz)'::regprocedure),
  'the empty-path composition wrapper retains worker authority without elevating to migrator');

insert into auth.users(id) values(pg_temp.s110(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s110(11),pg_temp.s110(1),'day-authority@example.test','Day Authority Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s110(21),'Day Authority','day-authority','UTC',pg_temp.s110(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s110(31),pg_temp.s110(21),'Day Authority Role','active','UTC',pg_temp.s110(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s110(41),'instantly','global','global','Synthetic Instantly','connected',
    '{"workspace_id":"synthetic-day-workspace"}','{}',now()-interval '1 day',now(),pg_temp.s110(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s110(51),pg_temp.s110(21),pg_temp.s110(31),'day-authority.example',
    'warming',now()-interval '30 days',now()-interval '29 days',pg_temp.s110(41),pg_temp.s110(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s110(61),pg_temp.s110(51),pg_temp.s110(21),'sender','sender@day-authority.example',
    'Synthetic','Sender','Recruiter','ready',true,now()-interval '28 days',99,pg_temp.s110(41),30);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s110(71),pg_temp.s110(21),pg_temp.s110(31),pg_temp.s110(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s110(72),pg_temp.s110(71),pg_temp.s110(21),1,1,pg_temp.s110(11),'cpl_edited',repeat('a',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s110(72),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s110(72),2,3,null,'<p>Synthetic follow-up.</p>','[]');
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s110(81),pg_temp.s110(41),'campaign','provider_campaign',pg_temp.s110(91),
    pg_temp.s110(901)::text,'{}',now(),now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation,observed_state) values
  (pg_temp.s110(91),pg_temp.s110(71),pg_temp.s110(31),pg_temp.s110(21),pg_temp.s110(61),
    pg_temp.s110(41),pg_temp.s110(81),'created','inactive',1,'inactive');
update app.campaigns set status='launched',current_version_id=pg_temp.s110(72),
  launched_version_id=pg_temp.s110(72),launched_at=now(),
  client_reviewed_version_id=pg_temp.s110(72),client_reviewed_by_member_id=pg_temp.s110(11),
  client_reviewed_at=now() where id=pg_temp.s110(71);
update app.sending_policy set send_time_zone='UTC',send_weekdays='{1,2,3,4,5,6,7}'::smallint[],
  window_start_minute=0,window_end_minute=1439 where id;
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id) values
  (pg_temp.s110(102),pg_temp.s110(91),pg_temp.s110(71),pg_temp.s110(31),pg_temp.s110(21),
    'launch','create','pending',1,repeat('b',64),'{}',pg_temp.s110(11));
update app.provider_campaign_transitions set state='done',settled_at=now()
where id=pg_temp.s110(102);
update app.provider_campaigns set desired_state='active',observed_generation=1
where id=pg_temp.s110(91);
select private.enqueue_sending_day_command_event(pg_temp.s110(102),null);
select private.ensure_mailbox_send_ledger(pg_temp.s110(91),clock_timestamp());
select private.request_provider_campaign_day_authorization(pg_temp.s110(91),
  (clock_timestamp() at time zone 'UTC')::date,1);
create temporary table authority_command as select event.id,event.correlation_id
  from app.outbox_events event where aggregate_id=pg_temp.s110(102)
    and event_type='provena/provider-command.execute.requested.v1';
grant select on authority_command to provena_worker;
create function pg_temp.load_authorized(digest text) returns jsonb language sql as $fn$
  select private.load_authorized_sending_day_control_candidate(pg_temp.s110(91),id,
    'launch',correlation_id,pg_temp.s110(200),digest) from authority_command;
$fn$;
grant execute on function pg_temp.load_authorized(text) to provena_worker;
set local role provena_worker;
select is(pg_temp.load_authorized('sha256:'||repeat('b',64))#>'{safety,verifiedCapabilities}',
  '[]'::jsonb,'a configured account without evidence still has no capabilities');

set local role provena_release_operator;
insert into authority_results values('evidence',private.record_sending_release_capability_evidence(
  pg_temp.s110(41),'synthetic-day-workspace','sha256:'||repeat('b',64),pg_temp.s110_caps(),
  clock_timestamp(),clock_timestamp()+interval '1 day','sha256:'||repeat('a',64),
  pg_temp.s110(11),pg_temp.s110(301)));
insert into authority_results values('authorization',private.authorize_sending_release(
  (select (value->>'evidenceId')::uuid from authority_results where name='evidence'),
  pg_temp.s110(11),'Synthetic test only',clock_timestamp()-interval '1 minute',
  clock_timestamp()+interval '1 hour',pg_temp.s110(302),pg_temp.s110(303)));
set local role provena_worker;
insert into authority_results values('scoped',pg_temp.load_authorized('sha256:'||repeat('b',64)));
select is((select value#>'{safety,verifiedCapabilities}' from authority_results where name='scoped'),
  to_jsonb(pg_temp.s110_caps()),'current exact account and credential project all reviewed capabilities');
select is((select value->>'operation' from authority_results where name='scoped'),
  'configure_day','the real protected loader chooses the first day configuration');
select is((select private.load_sending_day_control_candidate(pg_temp.s110(91),id,
  'launch',correlation_id,pg_temp.s110(200))#>'{safety,verifiedCapabilities}' from authority_command),
  '[]'::jsonb,'legacy unbound callers remain denied even while authority exists');
select is(pg_temp.load_authorized('sha256:'||repeat('c',64))#>'{safety,verifiedCapabilities}',
  '[]'::jsonb,'a rotated or unrelated credential cannot borrow account evidence');
select is(pg_temp.load_authorized('malformed')#>'{safety,verifiedCapabilities}',
  '[]'::jsonb,'a malformed credential binding fails closed');
select ok((select value::text not like '%sha256:%' and not value ? 'authorizationId'
  from authority_results where name='scoped'),'private credential binding does not escape into day-control inputs');

set local role provena_migrator;
update app.provider_connections set config_json='{"workspace_id":"wrong-workspace"}' where id=pg_temp.s110(41);
set local role provena_worker;
select is(pg_temp.load_authorized('sha256:'||repeat('b',64))#>'{safety,verifiedCapabilities}',
  '[]'::jsonb,'workspace drift invalidates the next candidate load');
set local role provena_migrator;
update app.provider_connections set config_json='{"workspace_id":"synthetic-day-workspace"}',
  last_health_check_at=clock_timestamp()-interval '31 minutes' where id=pg_temp.s110(41);
set local role provena_worker;
select is(pg_temp.load_authorized('sha256:'||repeat('b',64))#>'{safety,verifiedCapabilities}',
  '[]'::jsonb,'stale provider health invalidates the next candidate load');
set local role provena_migrator;
update app.provider_connections set last_health_check_at=clock_timestamp() where id=pg_temp.s110(41);
set local role provena_release_operator;
select private.revoke_sending_release_authorization(
  (select (value->>'authorizationId')::uuid from authority_results where name='authorization'),
  pg_temp.s110(11),'Synthetic revocation',pg_temp.s110(304),pg_temp.s110(305));
set local role provena_worker;
select is(pg_temp.load_authorized('sha256:'||repeat('b',64))#>'{safety,verifiedCapabilities}',
  '[]'::jsonb,'revocation invalidates the next candidate without restarting the worker');
set local role provena_migrator;
select is((select count(*)::integer from app.provider_campaign_control_requests
  where provider_campaign_id=pg_temp.s110(91)),0,'authority projection never allocates or performs an effect');
set constraints all immediate;
reset role;
select * from finish();
rollback;
