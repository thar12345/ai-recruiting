begin;
select no_plan();
select set_config('TimeZone',case when extract(hour from clock_timestamp() at time zone 'UTC')>=12 then 'Etc/GMT+12' else 'UTC' end,true);
grant provena_release_operator,provena_web,provena_worker to postgres with inherit false,set true;
select has_function('private','amend_current_sending_day_capacity',array['uuid','uuid','uuid','date','bigint','uuid','uuid']);
select ok(pg_catalog.has_function_privilege('provena_release_operator','private.amend_current_sending_day_capacity(uuid,uuid,uuid,date,bigint,uuid,uuid)','EXECUTE'),'operator may amend capacity');
select is((select count(*)::integer from (values('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),('provena_web'),('provena_worker'),('provena_backup'),('provena_migrator')) r(name)
 where pg_catalog.has_function_privilege(r.name,'private.amend_current_sending_day_capacity(uuid,uuid,uuid,date,bigint,uuid,uuid)','EXECUTE')),0,'all other roles are denied');
select ok(exists(select 1 from app.schema_revisions where revision='20261021083725' and minimum_runtime_revision='20261021042258'),'additive door preserves the runtime floor');
create function pg_temp.s7(n integer) returns uuid language sql immutable as $fn$
  select ('23000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s7_sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed,'sha256'),'hex');
$fn$;
create function pg_temp.s7_snapshot() returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'readiness',pg_catalog.jsonb_build_object('minimumWarmupHours',minimum_warmup_hours,
      'minimumHealthScore',minimum_health_score,'inboxDailySendCap',inbox_daily_send_cap),
    'dayPolicy',pg_catalog.jsonb_build_object('timeZone',send_time_zone,
      'weekdays',pg_catalog.to_jsonb(send_weekdays),'windowStartMinute',window_start_minute,
      'windowEndMinute',window_end_minute,'dailyCap',inbox_daily_send_cap,
      'rampStart',ramp_start,'rampIncrement',ramp_increment,
      'rampRestartDays',ramp_restart_days),
    'releaseIntervalMinutes',release_interval_minutes,'bounceRateHalt',bounce_rate_halt,
    'complaintRateHalt',complaint_rate_halt,'rateMinimumSends',rate_minimum_sends)
  from app.sending_policy where id;
$fn$;

insert into auth.users(id) values(pg_temp.s7(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s7(11),pg_temp.s7(1),'capacity@example.test','Capacity Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s7(21),'Capacity Company','capacity-company','UTC',pg_temp.s7(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s7(31),pg_temp.s7(21),'Capacity Role','active','UTC',pg_temp.s7(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s7(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',
    timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-31 00:00:00+00',pg_temp.s7(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s7(51),pg_temp.s7(21),pg_temp.s7(31),'capacity.example'::extensions.citext,
    'warming',timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-02 00:00:00+00',
    pg_temp.s7(41),pg_temp.s7(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s7(61),pg_temp.s7(51),pg_temp.s7(21),'sender',
    'sender@capacity.example'::extensions.citext,'Synthetic','Sender','Recruiter','ready',true,
    timestamptz '2026-08-01 00:00:00+00',99,pg_temp.s7(41),30);
-- Synthetic matching account proof, independent from this lane's day clock.
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.s7(61),'sender@capacity.example');
set local role provena_migrator;
select private.record_sending_mailbox_identity_observation(i.id,i.identity_revision,i.provider_mapping_id,i.email::text,i.first_name,i.last_name,clock_timestamp()) from app.sending_inboxes i where i.id=pg_temp.s7(61);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s7(71),pg_temp.s7(21),pg_temp.s7(31),pg_temp.s7(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s7(72),pg_temp.s7(71),pg_temp.s7(21),1,1,pg_temp.s7(11),'cpl_edited',pg_temp.s7_sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s7(72),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s7(72),2,3,null,'<p>Synthetic follow-up.</p>','[]');
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s7(81),pg_temp.s7(41),'campaign','provider_campaign',pg_temp.s7(91),
    pg_temp.s7(901)::text,'{}',timestamptz '2026-10-01 00:00:00+00',
    timestamptz '2026-10-31 00:00:00+00');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),pg_temp.s7(61),
    pg_temp.s7(41),pg_temp.s7(81),'created','inactive',1);
update app.campaigns set status='launched',current_version_id=pg_temp.s7(72),
  launched_version_id=pg_temp.s7(72),launched_at=now(),
  client_reviewed_version_id=pg_temp.s7(72),client_reviewed_by_member_id=pg_temp.s7(11),
  client_reviewed_at=now() where id=pg_temp.s7(71);

-- Full-day synthetic policy makes this operator test independent of wall time.
update app.sending_policy set send_time_zone=current_setting('TimeZone'),window_start_minute=0,window_end_minute=1439,
 send_weekdays='{1,2,3,4,5,6,7}',inbox_daily_send_cap=30,ramp_start=30 where id;
select private.ensure_mailbox_send_ledger(pg_temp.s7(91),clock_timestamp());
select private.request_provider_campaign_day_authorization(pg_temp.s7(91),current_date,1);
update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp()
 where provider_campaign_id=pg_temp.s7(91);
update app.provider_campaigns p set desired_state='active',observed_state='active',observed_generation=1,
 authorization_state='confirmed',authorized_ledger_day=current_date,
 authorized_transition_id=(select id from app.provider_campaign_transitions where provider_campaign_id=p.id and kind='authorize_day'),
 confirmed_daily_limit=30,confirmed_window_start_at=l.window_start_at,confirmed_window_end_at=l.window_end_at,
 authorization_confirmed_at=clock_timestamp()
 from app.mailbox_send_ledger l where p.id=pg_temp.s7(91) and l.sending_inbox_id=p.sending_inbox_id;
update app.mailbox_send_ledger set sent_count=13,released_count=16,projected_followup_count=13,
 carried_over_count=2 where sending_inbox_id=pg_temp.s7(61);
update app.sending_policy set inbox_daily_send_cap=150,ramp_start=150 where id;
update app.sending_inboxes set provider_reported_daily_cap=150,slow_ramp_enabled=false where id=pg_temp.s7(61);
select private.ensure_mailbox_send_ledger(pg_temp.s7(91),clock_timestamp());
select is((select total_allowance::integer from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)),30,
 'reproduces existing-day budget remaining at 30 after policy and provider increase');
reset role;
create function pg_temp.amend(version bigint default 1,key uuid default pg_temp.s7(700),day date default current_date,actor_auth uuid default pg_temp.s7(1))
 returns jsonb language sql volatile security definer set search_path='' as $$
 select private.amend_current_sending_day_capacity(pg_temp.s7(11),actor_auth,pg_temp.s7(71),day,version,key,pg_temp.s7(701));
$$;
alter function pg_temp.amend(bigint,uuid,date,uuid) owner to provena_release_operator;
reset role;
select is(pg_temp.amend(0,pg_temp.s7(700),current_date,pg_temp.s7(2))->>'outcome','actor_forbidden','actor pair is checked');
select is(pg_temp.amend(null)->>'outcome','invalid_request','missing CAS is rejected');
select is(pg_temp.amend(0)->>'outcome','campaign_not_paused','active campaign cannot change capacity');
set local role provena_web;
select is((select outcome from private.pause_campaign(pg_temp.s7(11),pg_temp.s7(1),pg_temp.s7(71),0,pg_temp.s7(702))),'paused','normal pause advances generation');
reset role;
select is(pg_temp.amend()->>'outcome','provider_not_quiescent','wait for provider pause to settle');
set local role provena_migrator;
update app.provider_campaigns set launch_state='paused',observed_state='paused',observed_generation=desired_generation where id=pg_temp.s7(91);
update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp()
 where provider_campaign_id=pg_temp.s7(91) and kind='pause';
reset role;
select is(pg_temp.amend(0)->>'outcome','version_conflict','stale campaign version cannot change budget');
select is(pg_temp.amend(1,pg_temp.s7(700),current_date-1)->>'outcome','policy_unavailable','historical day is immutable');
savepoint cap;
set local role provena_migrator;
update app.sending_inboxes set provider_reported_daily_cap=30 where id=pg_temp.s7(61);
reset role;
select is(pg_temp.amend()->>'outcome','inbox_unavailable','provider capacity must already be observed');
rollback to cap;
savepoint counter;
set local role provena_migrator;
update app.mailbox_send_ledger set sent_count=null where sending_inbox_id=pg_temp.s7(61);
reset role;
select is(pg_temp.amend()->>'outcome','ledger_unavailable','incomplete evidence is not reset');
rollback to counter;
savepoint control;
set local role provena_migrator;
insert into app.provider_campaign_control_requests(provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,desired_generation)
 select p.id,1,'provider_campaign_transition',t.id,'pause',t.request_hash,p.desired_generation
 from app.provider_campaigns p join app.provider_campaign_transitions t on t.provider_campaign_id=p.id and t.kind='pause' where p.id=pg_temp.s7(91);
reset role;
select is(pg_temp.amend()->>'outcome','provider_not_quiescent','queued provider work blocks the amendment');
rollback to control;
savepoint scoped;
set local role provena_migrator;
insert into app.scoped_sending_grants(campaign_id,sending_inbox_id,provider_campaign_id,provider_connection_id,source_version_id,
 source_generation,provider_workspace_key,provider_credential_sha256,payload_sha256,policy_snapshot,member_count,lifetime_liability_limit,
 valid_from,valid_until,approved_by_member_id,idempotency_key,request_sha256,correlation_id)
 values(pg_temp.s7(71),pg_temp.s7(61),pg_temp.s7(91),pg_temp.s7(41),pg_temp.s7(72),2,'synthetic-workspace',
 'sha256:'||repeat('a',64),repeat('b',64),'{}',1,3,now()-interval '1 hour',now()+interval '1 day',pg_temp.s7(11),pg_temp.s7(710),repeat('c',64),pg_temp.s7(711));
reset role;
select is(pg_temp.amend()->>'outcome','provider_not_quiescent','scoped permission cannot be expanded by this operator door');
rollback to scoped;
set local role provena_migrator;
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,
 warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,provider_connection_id,provider_reported_daily_cap,slow_ramp_enabled)
 values(pg_temp.s7(62),pg_temp.s7(51),pg_temp.s7(21),'second','second@capacity.example','Second','Sender','Recruiter',
 'ready',true,now()-interval '30 days',99,pg_temp.s7(41),30,false);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
 values(pg_temp.s7(82),pg_temp.s7(41),'campaign','provider_campaign',pg_temp.s7(92),pg_temp.s7(902)::text,'{}',now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id,provider_mapping_id,
 launch_state,desired_state,desired_generation,observed_state,observed_generation)
 values(pg_temp.s7(92),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),pg_temp.s7(62),pg_temp.s7(41),pg_temp.s7(82),
 'paused','paused',2,'paused',2);
select private.ensure_mailbox_send_ledger(pg_temp.s7(92),clock_timestamp());
select private.request_provider_campaign_day_authorization(pg_temp.s7(92),current_date,2);
update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp() where provider_campaign_id=pg_temp.s7(92);
update app.provider_campaigns p set authorization_state='confirmed',authorized_ledger_day=current_date,
 authorized_transition_id=(select id from app.provider_campaign_transitions where provider_campaign_id=p.id and kind='authorize_day'),
 confirmed_daily_limit=30,confirmed_window_start_at=l.window_start_at,confirmed_window_end_at=l.window_end_at,
 authorization_confirmed_at=clock_timestamp() from app.mailbox_send_ledger l
 where p.id=pg_temp.s7(92) and l.sending_inbox_id=p.sending_inbox_id;
reset role;
select is(pg_temp.amend()->>'outcome','inbox_unavailable','second inbox refusal is atomic');
reset role;
select is((select total_allowance::integer from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)),30,'first inbox stays unchanged when second refuses');
set local role provena_migrator;
update app.sending_inboxes set provider_reported_daily_cap=150 where id=pg_temp.s7(62);
reset role;
select is(pg_temp.amend()->>'outcome','amended','paused confirmed day is amended');
select is(pg_temp.amend()->>'outcome','replayed','exact retry replays without another write');
select is((pg_temp.amend()->>'ledgerCount')::integer,2,'both campaign inboxes are amended together');
select is(pg_temp.amend(2)->>'outcome','idempotency_conflict','same key cannot bind different inputs');
reset role;
select is((select total_allowance::integer from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)),150,'capacity is 150');
select ok((select sent_count=13 and released_count=16 and projected_followup_count=13 and carried_over_count=2
 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)),'all accounting remains intact');
select ok((select policy_snapshot_json #>> '{dayPolicy,dailyCap}'='150'
 and policy_snapshot_json #>> '{readiness,inboxDailySendCap}'='150'
 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)),'policy snapshot matches authorized capacity');
select is((select confirmed_daily_limit from app.provider_campaigns where id=pg_temp.s7(91)),30,'confirmed provider evidence is not fabricated');
select is((select (inputs_json->>'totalAllowance')::integer from app.provider_campaign_transitions where provider_campaign_id=pg_temp.s7(91) and kind='authorize_day'),30,'old immutable day authorization remains 30');
select is((select count(*)::integer from app.audit_events where action='sending.current_day_capacity_amended' and resource_id=pg_temp.s7(71)),1,'one amendment audit receipt');
set local role provena_web;
select is((select outcome from private.resume_campaign(pg_temp.s7(11),pg_temp.s7(1),pg_temp.s7(71),2,pg_temp.s7(72),null,pg_temp.s7(703))),'resumed','normal resume accepts the amended campaign CAS');
set local role provena_worker;
select private.request_provider_campaign_day_authorization(pg_temp.s7(91),current_date,3);
reset role;
select is((select (inputs_json->>'totalAllowance')::integer from app.provider_campaign_transitions where provider_campaign_id=pg_temp.s7(91) and kind='authorize_day' and desired_generation=3),150,'fresh generation pins the increased allowance');
select is((select count(*)::integer from app.provider_campaign_transitions where provider_campaign_id=pg_temp.s7(91) and kind='authorize_day'),2,'old and new authorizations both remain auditable');
select * from finish();
rollback;
