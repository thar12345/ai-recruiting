begin;
select plan(54);
grant provena_worker to postgres with inherit false, set true;
create function pg_temp.s109(n integer) returns uuid language sql immutable as $fn$
  select ('10900000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s109_sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed,'sha256'),'hex');
$fn$;
create function pg_temp.s109_snapshot() returns jsonb language sql stable as $fn$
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

insert into auth.users(id) values(pg_temp.s109(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s109(11),pg_temp.s109(1),'day-recovery@example.test','Day Recovery Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s109(21),'Day Recovery Company','day-recovery-company','UTC',pg_temp.s109(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s109(31),pg_temp.s109(21),'Day Recovery Role','active','UTC',pg_temp.s109(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s109(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',
    timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-31 00:00:00+00',pg_temp.s109(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s109(51),pg_temp.s109(21),pg_temp.s109(31),'day-recovery.example'::extensions.citext,
    'warming',timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-02 00:00:00+00',
    pg_temp.s109(41),pg_temp.s109(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s109(61),pg_temp.s109(51),pg_temp.s109(21),'sender',
    'sender@day-recovery.example'::extensions.citext,'Synthetic','Sender','Recruiter','ready',true,
    timestamptz '2026-08-01 00:00:00+00',99,pg_temp.s109(41),30);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s109(71),pg_temp.s109(21),pg_temp.s109(31),pg_temp.s109(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s109(72),pg_temp.s109(71),pg_temp.s109(21),2,1,pg_temp.s109(11),'cpl_edited',pg_temp.s109_sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s109(72),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s109(72),2,3,null,'<p>Synthetic follow-up.</p>','[]');
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s109(81),pg_temp.s109(41),'campaign','provider_campaign',pg_temp.s109(91),
    pg_temp.s109(901)::text,'{}',timestamptz '2026-10-01 00:00:00+00',
    timestamptz '2026-10-31 00:00:00+00');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(31),pg_temp.s109(21),pg_temp.s109(61),
    pg_temp.s109(41),pg_temp.s109(81),'created','inactive',1);
update app.campaigns set status='launched',current_version_id=pg_temp.s109(72),
  launched_version_id=pg_temp.s109(72),launched_at=now(),
  client_reviewed_version_id=pg_temp.s109(72),client_reviewed_by_member_id=pg_temp.s109(11),
  client_reviewed_at=now() where id=pg_temp.s109(71);
update app.sending_policy set send_time_zone='America/New_York',
  send_weekdays='{1,2,3,4,5,6,7}'::smallint[],window_start_minute=480,
  window_end_minute=960,inbox_daily_send_cap=30,ramp_start=10,ramp_increment=4,
  ramp_restart_days=7 where id;

-- Explicitly synthetic active provider and newer edited, reviewed Resume.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s109(73),pg_temp.s109(71),pg_temp.s109(21),1,1,pg_temp.s109(11),'cpl_edited',pg_temp.s109_sha('prior-copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.s109(73),1,0,'Prior synthetic subject','<p>Prior copy.</p>','[]'),
  (pg_temp.s109(73),2,3,null,'<p>Prior follow-up.</p>','[]');

insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
 kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s109(101),pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(31),pg_temp.s109(21),
 'pause','pause','pending',1,pg_temp.s109_sha('pause'),'{}',pg_temp.s109(11));
create temporary table recovery_results(name text primary key,value jsonb);
grant all on recovery_results to provena_worker,provena_migrator;
create function pg_temp.recovery_settle(p_name text,p_resolution text default 'confirmed') returns jsonb
language sql volatile as $fn$
 select private.settle_sending_day_control((value->>'request_id')::uuid,
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
 (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 p_resolution,case when p_resolution='confirmed' then 'readback' when p_resolution='not_dispatched' then 'not_dispatched' else 'readback_unknown' end,
 case when p_resolution='not_dispatched' then null else pg_temp.s109(901)::text end,null) from recovery_results where name=p_name
$fn$;
grant execute on function pg_temp.recovery_settle(text,text) to provena_worker;
savepoint initial_recovery;
set local role provena_worker;
select is(private.enqueue_sending_day_control_candidate(pg_temp.s109(201),pg_temp.s109(91),
 pg_temp.s109(101),'pause',pg_temp.s109_sha('pause-input'),1,1,null,null,
 jsonb_build_object('externalId',pg_temp.s109(901)::text,'mailboxEmail','sender@day-recovery.example'),null)->>'outcome',
 'enqueued','Pause durably pins original mailbox and provider identity');
insert into recovery_results select 'first',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201)) from private.claim_provider_campaign_control(
 pg_temp.s109(201),pg_temp.s109(401),pg_temp.s109(501),120) c;
select is((select value->>'mode' from recovery_results where name='first'),'perform','original current claim can perform once');
set local role provena_migrator;
select throws_ok($$update app.provider_campaign_control_requests set pinned_source_json='{}' where id=pg_temp.s109(201)$$,
 '23514','Control recovery source is immutable after enqueue.','claimed original input cannot be rewritten');
update app.provider_campaigns set desired_generation=2,desired_state='active' where id=pg_temp.s109(91);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
 kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s109(102),pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(31),pg_temp.s109(21),
 'resume','pause','pending',2,pg_temp.s109_sha('resume'),'{}',pg_temp.s109(11));
set local role provena_worker;
select is((select count(*)::integer from private.list_sending_day_control_recovery(null,5)),0,'an unexpired old claim is not stolen');
select is(pg_temp.recovery_settle('first','ambiguous')->>'projection','evidence_only','uncertain old transport remains historical liability');
insert into recovery_results select 'successor',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(202),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(102),
 'pause',pg_temp.s109_sha('resume-pause'),2) e;
select is((select outcome from private.claim_provider_campaign_control(pg_temp.s109(202),pg_temp.s109(402),pg_temp.s109(502),120)),
 'predecessor_unresolved','successor cannot overtake possibly transported stale work');
select is((select request_id from private.list_sending_day_control_recovery(pg_temp.s109(91),1)),pg_temp.s109(201),'bounded discovery exposes original head');
select is(private.load_sending_day_control_recovery(pg_temp.s109(201))->>'outcome','ready','stale ambiguous Pause is reachable for read-only recovery');
select is(private.load_sending_day_control_recovery(pg_temp.s109(201))->'source'->>'mailboxEmail','sender@day-recovery.example','recovery returns original immutable mailbox');
set local role provena_migrator;
update app.idempotency_records set started_at=clock_timestamp()-interval '10 minutes'
 where scope='provider_effect:instantly' and idempotency_key=private.sending_control_effect_key('pause',pg_temp.s109(101));
set local role provena_worker;
insert into recovery_results select 'recovery',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201)) from private.claim_provider_campaign_control(
 pg_temp.s109(201),pg_temp.s109(403),pg_temp.s109(503),120) c;
select is((select value->>'mode' from recovery_results where name='recovery'),'reconcile','reclaimed stale generation is reconcile only');
select is(pg_temp.recovery_settle('first')->>'outcome','stale','previous effect and owner fences cannot settle successor recovery');
select is(pg_temp.recovery_settle('recovery')->>'projection','evidence_only','matched stale readback resolves only historical evidence');
set local role provena_migrator;
select ok((select desired_generation=2 and observed_generation is null and authorization_state='unverified'
 from app.provider_campaigns where id=pg_temp.s109(91)),'historical resolution grants no current authorization or observation');
select is((select state from app.provider_campaign_transitions where id=pg_temp.s109(102)),'pending','historical resolution cannot complete successor Resume');
select is((select count(*)::integer from app.provider_campaign_control_settlement_receipts where request_id=pg_temp.s109(201)),2,
 'ambiguous and recovered exact fences both remain immutable receipts');
set local role provena_worker;
select is((select count(*)::integer from private.list_sending_day_control_recovery(null,5)),0,'resolved old controls are not reprocessed');
select is((select outcome from private.claim_provider_campaign_control(pg_temp.s109(202),pg_temp.s109(402),pg_temp.s109(502),120)),
 'claimed','successor can claim only after historical liability resolves');
-- An upgrade may contain a real claimed Pause with no immutable source. It must
-- become an explicit operator task, not be reconstructed from a mutable mailbox.
select is(pg_temp.recovery_settle('recovery')->>'outcome','stale','recovery replay cannot settle another owner');
set local role provena_migrator;
update app.provider_campaign_control_requests set lease_expires_at=clock_timestamp()-interval '1 second' where id=pg_temp.s109(202);
update app.provider_campaigns set owner_lease_expires_at=clock_timestamp()-interval '1 second',desired_generation=3 where id=pg_temp.s109(91);
update app.idempotency_records set started_at=clock_timestamp()-interval '10 minutes'
 where scope='provider_effect:instantly' and idempotency_key=private.sending_control_effect_key('pause',pg_temp.s109(102));
update app.provider_campaign_control_requests set updated_at=timestamptz '2000-01-01 00:00:00+00'
 where id=pg_temp.s109(202);
set local role provena_worker;
select is(private.load_sending_day_control_recovery(pg_temp.s109(202))->>'outcome','operator_required','legacy Pause missing immutable source requires operator intervention');
set local role provena_migrator;
select ok((select updated_at>timestamptz '2000-01-01 00:00:00+00'
 from app.provider_campaign_control_requests where id=pg_temp.s109(202)),
 'operator-required discovery advances the fair global cursor without hiding its unresolved head');
select throws_ok($$update app.provider_campaign_control_requests set pinned_source_json='{}' where id=pg_temp.s109(202)$$,
 '23514','Control recovery source is immutable after enqueue.','a historical null source cannot be initialized after claiming');
select is((select state from app.provider_campaign_control_requests where id=pg_temp.s109(202)),'claimed','missing historical input never abandons possible transport');
select is((select count(*)::integer from app.operator_tasks where dedupe_key='sending_day_recovery:'||pg_temp.s109(202)::text),1,'unrecoverable legacy source is visible as one operator task');
reset role;
select ok(has_function_privilege('provena_worker','private.list_sending_day_control_recovery(uuid,integer)','EXECUTE')
 and has_function_privilege('provena_worker','private.load_sending_day_control_recovery(uuid)','EXECUTE'),'only reviewed worker has recovery doors');
select ok(not has_function_privilege('provena_web','private.load_sending_day_control_recovery(uuid)','EXECUTE')
 and not has_function_privilege('authenticated','private.list_sending_day_control_recovery(uuid,integer)','EXECUTE'),'web and API callers cannot load private recovery payloads');
set local role provena_worker;
select throws_ok($$select private.list_sending_day_control_recovery(null,101)$$,'22023','Day control recovery limit is invalid.','SQL bounds independent of caller');
rollback to initial_recovery;
set local role provena_worker;
insert into recovery_results select 'untouched',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(201),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(101),'pause',pg_temp.s109_sha('untouched'),1) e;
set local role provena_migrator;
update app.provider_campaigns set desired_generation=2 where id=pg_temp.s109(91);
set local role provena_worker;
select is(private.load_sending_day_control_recovery(pg_temp.s109(201))->>'outcome','retired','definitely untouched stale work retires without provider I/O');
set local role provena_migrator;
select ok((select state='abandoned' from app.provider_campaign_control_requests where id=pg_temp.s109(201))
 and not exists(select 1 from app.idempotency_records where scope='provider_effect:instantly'
 and idempotency_key=private.sending_control_effect_key('pause',pg_temp.s109(101))),
 'retirement neither transports nor fabricates a provider effect');
rollback to initial_recovery;
-- A previous day's non-Pause serialization is original evidence, not today's
-- authorization. Recovery can close it after both copy and generation change.
insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,transition_id,
 source_version_id,payload_hash,prepared_request_hash,pinned_source_json,step_mapping_json,desired_generation)
values(pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(101),pg_temp.s109(72),pg_temp.s109_sha('payload'),
 pg_temp.s109_sha('configure'),jsonb_build_object('externalId',pg_temp.s109(901)::text,
 'mailboxEmail','sender@day-recovery.example','policyDay','2026-09-14',
 'copy',jsonb_build_object('versionId',pg_temp.s109(72))),'[]',1);
set local role provena_worker;
insert into recovery_results select 'configuration',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(201),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(101),'configure_day',pg_temp.s109_sha('configure'),1) e;
insert into recovery_results select 'config-first',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201))
 from private.claim_provider_campaign_control(pg_temp.s109(201),pg_temp.s109(401),pg_temp.s109(501),120) c;
select is(pg_temp.recovery_settle('config-first','ambiguous')->>'projection','evidence_only','ambiguous day configuration is retained');
set local role provena_migrator;
update app.provider_campaigns set desired_generation=2 where id=pg_temp.s109(91);
update app.idempotency_records set started_at=clock_timestamp()-interval '10 minutes' where scope='provider_effect:instantly'
 and idempotency_key=private.sending_control_effect_key('configure_day',pg_temp.s109(101));
set local role provena_worker;
select is(private.load_sending_day_control_recovery(pg_temp.s109(201))->'source'->>'policyDay','2026-09-14','recovery loads original policy day without rewriting today');
select is(private.load_sending_day_control_recovery(pg_temp.s109(201))->>'payloadSha256',pg_temp.s109_sha('payload'),'recovery carries exact original serialized payload hash');
insert into recovery_results select 'config-recovery',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201))
 from private.claim_provider_campaign_control(pg_temp.s109(201),pg_temp.s109(403),pg_temp.s109(503),120) c;
select is((select value->>'mode' from recovery_results where name='config-recovery'),'reconcile','old configuration never reconfigures the provider');
select is(pg_temp.recovery_settle('config-recovery')->>'projection','evidence_only','old configuration readback settles without a current-day permit');
set local role provena_migrator;
select ok((select authorization_state='unverified' and authorization_confirmed_at is null
 from app.provider_campaigns where id=pg_temp.s109(91)),'historical configuration cannot authorize today');

rollback to initial_recovery;
-- Synthetic historical snapshot: claim was made before yesterday's persisted
-- window elapsed. Restoring the old ledger below avoids changing any real clock.
insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,transition_id,
 source_version_id,payload_hash,prepared_request_hash,pinned_source_json,step_mapping_json,desired_generation)
values(pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(101),pg_temp.s109(72),pg_temp.s109_sha('payload'),
 pg_temp.s109_sha('configure_day'),jsonb_build_object('externalId',pg_temp.s109(901)::text,
 'mailboxEmail','sender@day-recovery.example','policyDay',(current_date-1)::text,
 'copy',jsonb_build_object('versionId',pg_temp.s109(72))),'[]',1);
set local role provena_worker;
insert into recovery_results select 'expired-enqueue',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(201),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(101),'configure_day',pg_temp.s109_sha('configure_day'),1) e;
insert into recovery_results select 'expired-first',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201))
 from private.claim_provider_campaign_control(pg_temp.s109(201),pg_temp.s109(401),pg_temp.s109(501),120) c;
select is(pg_temp.recovery_settle('expired-first','ambiguous')->>'projection','evidence_only','configure_day: transport uncertainty remains durable before next-day recovery');
set local role provena_migrator;
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,
 send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,
 projected_followup_count,released_count,sent_count,carried_over_count,bounced_count,complained_count)
values(pg_temp.s109(21),pg_temp.s109(61),current_date-1,pg_temp.s109_snapshot(),'America/New_York',
 current_date-interval '1 day',current_date-interval '1 hour',10,1,0,0,0,0,0,0);
update app.idempotency_records set started_at=clock_timestamp()-interval '10 minutes'
 where scope='provider_effect:instantly' and idempotency_key=private.sending_control_effect_key('configure_day',pg_temp.s109(101));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
 kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s109(102),pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(31),pg_temp.s109(21),
 'resume','pause','pending',1,pg_temp.s109_sha('samegen-next'),'{}',pg_temp.s109(11));
set local role provena_worker;
insert into recovery_results select 'next-day-enqueue',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(202),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(102),'pause',pg_temp.s109_sha('next-day'),1) e;
select is((select outcome from private.claim_provider_campaign_control(pg_temp.s109(202),pg_temp.s109(402),pg_temp.s109(502),120)),
 'predecessor_unresolved','configure_day: next-day successor cannot overtake old same-generation liability');
select is((select request_id from private.list_sending_day_control_recovery(pg_temp.s109(91),1)),pg_temp.s109(201),
 'configure_day: same-generation expired-day liability is discoverable');
select is(private.load_sending_day_control_recovery(pg_temp.s109(201))->>'outcome','ready',
 'configure_day: original expired-day input is loadable without today authority');
insert into recovery_results select 'expired-recovery',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201))
 from private.claim_provider_campaign_control(pg_temp.s109(201),pg_temp.s109(403),pg_temp.s109(503),120) c;
select is((select value->>'mode' from recovery_results where name='expired-recovery'),'reconcile',
 'configure_day: identical desired generation cannot grant new HTTP permission after expiry');
select is(pg_temp.recovery_settle('expired-recovery')->>'projection','evidence_only',
 'configure_day: expired day settles historically despite identical generation');
set local role provena_migrator;
select ok((select desired_generation=1 and observed_generation is null and authorization_state='unverified'
 from app.provider_campaigns where id=pg_temp.s109(91)),
 'configure_day: expired confirmed readback installs no current observation or day authorization');
set local role provena_worker;
select is((select outcome from private.claim_provider_campaign_control(pg_temp.s109(202),pg_temp.s109(402),pg_temp.s109(502),120)),
 'claimed','configure_day: next-day successor can progress after bounded read-only recovery');


rollback to initial_recovery;
-- Synthetic historical snapshot: claim was made before yesterday's persisted
-- window elapsed. Restoring the old ledger below avoids changing any real clock.
insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,transition_id,
 source_version_id,payload_hash,prepared_request_hash,pinned_source_json,step_mapping_json,desired_generation)
values(pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(101),pg_temp.s109(72),pg_temp.s109_sha('payload'),
 pg_temp.s109_sha('activate'),jsonb_build_object('externalId',pg_temp.s109(901)::text,
 'mailboxEmail','sender@day-recovery.example','policyDay',(current_date-1)::text,
 'copy',jsonb_build_object('versionId',pg_temp.s109(72))),'[]',1);
set local role provena_worker;
insert into recovery_results select 'expired-enqueue',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(201),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(101),'activate',pg_temp.s109_sha('activate'),1) e;
insert into recovery_results select 'expired-first',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201))
 from private.claim_provider_campaign_control(pg_temp.s109(201),pg_temp.s109(401),pg_temp.s109(501),120) c;
select is(pg_temp.recovery_settle('expired-first','ambiguous')->>'projection','evidence_only','activate: transport uncertainty remains durable before next-day recovery');
set local role provena_migrator;
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,
 send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,
 projected_followup_count,released_count,sent_count,carried_over_count,bounced_count,complained_count)
values(pg_temp.s109(21),pg_temp.s109(61),current_date-1,pg_temp.s109_snapshot(),'America/New_York',
 current_date-interval '1 day',current_date-interval '1 hour',10,1,0,0,0,0,0,0);
update app.idempotency_records set started_at=clock_timestamp()-interval '10 minutes'
 where scope='provider_effect:instantly' and idempotency_key=private.sending_control_effect_key('activate',pg_temp.s109(101));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
 kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s109(102),pg_temp.s109(91),pg_temp.s109(71),pg_temp.s109(31),pg_temp.s109(21),
 'resume','pause','pending',1,pg_temp.s109_sha('samegen-next'),'{}',pg_temp.s109(11));
set local role provena_worker;
insert into recovery_results select 'next-day-enqueue',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(202),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(102),'pause',pg_temp.s109_sha('next-day'),1) e;
select is((select outcome from private.claim_provider_campaign_control(pg_temp.s109(202),pg_temp.s109(402),pg_temp.s109(502),120)),
 'predecessor_unresolved','activate: next-day successor cannot overtake old same-generation liability');
select is((select request_id from private.list_sending_day_control_recovery(pg_temp.s109(91),1)),pg_temp.s109(201),
 'activate: same-generation expired-day liability is discoverable');
select is(private.load_sending_day_control_recovery(pg_temp.s109(201))->>'outcome','ready',
 'activate: original expired-day input is loadable without today authority');
insert into recovery_results select 'expired-recovery',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201))
 from private.claim_provider_campaign_control(pg_temp.s109(201),pg_temp.s109(403),pg_temp.s109(503),120) c;
select is((select value->>'mode' from recovery_results where name='expired-recovery'),'reconcile',
 'activate: identical desired generation cannot grant new HTTP permission after expiry');
select is(pg_temp.recovery_settle('expired-recovery')->>'projection','evidence_only',
 'activate: expired day settles historically despite identical generation');
set local role provena_migrator;
select ok((select desired_generation=1 and observed_generation is null and authorization_state='unverified'
 from app.provider_campaigns where id=pg_temp.s109(91)),
 'activate: expired confirmed readback installs no current observation or day authorization');
set local role provena_worker;
select is((select outcome from private.claim_provider_campaign_control(pg_temp.s109(202),pg_temp.s109(402),pg_temp.s109(502),120)),
 'claimed','activate: next-day successor can progress after bounded read-only recovery');

rollback to initial_recovery;
set local role provena_worker;
insert into recovery_results select 'legacy-enqueue',to_jsonb(e) from private.enqueue_provider_campaign_control(
 pg_temp.s109(201),pg_temp.s109(91),'provider_campaign_transition',pg_temp.s109(101),'pause',pg_temp.s109_sha('legacy-released'),1) e;
insert into recovery_results select 'legacy-claim',to_jsonb(c)||jsonb_build_object('request_id',pg_temp.s109(201))
 from private.claim_provider_campaign_control(pg_temp.s109(201),pg_temp.s109(401),pg_temp.s109(501),120) c;
select is(pg_temp.recovery_settle('legacy-claim','not_dispatched')->>'projection','evidence_only','definite legacy non-dispatch releases its effect without inventing original input');
set local role provena_migrator;
select throws_ok($$update app.provider_campaign_control_requests set pinned_source_json='{}' where id=pg_temp.s109(201)$$,
 '23514','Control recovery source is immutable after enqueue.','a prior receipt prevents initializing a legacy source after its claim was released');
set local role provena_worker;
select is(private.enqueue_sending_day_control_candidate(pg_temp.s109(201),pg_temp.s109(91),pg_temp.s109(101),'pause',
 pg_temp.s109_sha('legacy-released'),1,2,null,null,jsonb_build_object('externalId',pg_temp.s109(901)::text,'mailboxEmail','edited@example.test'),null)->>'outcome',
 'replayed','legacy enqueue replay preserves its durable history');
set local role provena_migrator;
select ok((select pinned_source_json is null from app.provider_campaign_control_requests where id=pg_temp.s109(201)),
 'enqueue replay cannot invent a source after a prior settlement receipt');
select * from finish();
rollback;
