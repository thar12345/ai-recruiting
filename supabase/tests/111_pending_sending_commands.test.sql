begin;
select plan(38);
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
select ok((select proowner='provena_migrator'::regrole
    and pg_catalog.has_function_privilege('provena_worker',oid,'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_migrator',oid,'EXECUTE')
    and not exists(select 1 from pg_catalog.aclexplode(proacl) acl
      where acl.grantee<>'provena_worker'::regrole and acl.privilege_type='EXECUTE')
  from pg_catalog.pg_proc where oid=
    'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)'::regprocedure),
  'activation composition preserves the exact worker-only admission ACL and owner');

create function pg_temp.s111(n integer) returns uuid language sql immutable as $fn$
  select ('11100000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s111_sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed,'sha256'),'hex');
$fn$;
create function pg_temp.s111_snapshot() returns jsonb language sql stable as $fn$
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

insert into auth.users(id) values(pg_temp.s111(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s111(11),pg_temp.s111(1),'pending-command@example.test','Resume Pause Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s111(21),'Resume Pause Company','pending-command-company','UTC',pg_temp.s111(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s111(31),pg_temp.s111(21),'Resume Pause Role','active','UTC',pg_temp.s111(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s111(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',
    timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-31 00:00:00+00',pg_temp.s111(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s111(51),pg_temp.s111(21),pg_temp.s111(31),'pending-command.example'::extensions.citext,
    'warming',timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-02 00:00:00+00',
    pg_temp.s111(41),pg_temp.s111(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s111(61),pg_temp.s111(51),pg_temp.s111(21),'sender',
    'sender@pending-command.example'::extensions.citext,'Synthetic','Sender','Recruiter','ready',true,
    timestamptz '2026-08-01 00:00:00+00',99,pg_temp.s111(41),30);
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s111(71),pg_temp.s111(21),pg_temp.s111(31),pg_temp.s111(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s111(72),pg_temp.s111(71),pg_temp.s111(21),2,1,pg_temp.s111(11),'cpl_edited',pg_temp.s111_sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s111(72),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s111(72),2,3,null,'<p>Synthetic follow-up.</p>','[]');
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s111(81),pg_temp.s111(41),'campaign','provider_campaign',pg_temp.s111(91),
    pg_temp.s111(901)::text,'{}',timestamptz '2026-10-01 00:00:00+00',
    timestamptz '2026-10-31 00:00:00+00');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(31),pg_temp.s111(21),pg_temp.s111(61),
    pg_temp.s111(41),pg_temp.s111(81),'created','inactive',1);
update app.campaigns set status='launched',current_version_id=pg_temp.s111(72),
  launched_version_id=pg_temp.s111(72),launched_at=now(),
  client_reviewed_version_id=pg_temp.s111(72),client_reviewed_by_member_id=pg_temp.s111(11),
  client_reviewed_at=now() where id=pg_temp.s111(71);
update app.sending_policy set send_time_zone='America/New_York',
  send_weekdays='{1,2,3,4,5,6,7}'::smallint[],window_start_minute=480,
  window_end_minute=960,inbox_daily_send_cap=30,ramp_start=10,ramp_increment=4,
  ramp_restart_days=7 where id;

-- Explicitly synthetic active provider and newer edited, reviewed Resume.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s111(73),pg_temp.s111(71),pg_temp.s111(21),1,1,pg_temp.s111(11),'cpl_edited',pg_temp.s111_sha('prior-copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.s111(73),1,0,'Prior synthetic subject','<p>Prior copy.</p>','[]'),
  (pg_temp.s111(73),2,3,null,'<p>Prior follow-up.</p>','[]');
update app.provider_campaigns set desired_state='active',desired_generation=3,
  observed_state='active',observed_generation=1,launch_state='live',serialized_version_id=pg_temp.s111(73),serialized_at=now()
where id=pg_temp.s111(91);
update app.provider_connections set connected_at=now()-interval '1 day',
  last_health_check_at=now() where id=pg_temp.s111(41);
update app.sending_policy set send_time_zone='UTC',window_start_minute=0,
  window_end_minute=1439 where id;
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
  role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
  created_by_member_id) values
  (pg_temp.s111(102),pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(31),pg_temp.s111(21),
    'pause','pause','pending',2,pg_temp.s111_sha('old-pause'),'{}',pg_temp.s111(11)),
  (pg_temp.s111(103),pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(31),pg_temp.s111(21),
    'resume','update','pending',3,pg_temp.s111_sha('resume'),'{}',pg_temp.s111(11));
create temporary table pending_results(name text primary key,value jsonb) on commit drop;
grant select,insert on pending_results to provena_worker,provena_release_operator;
set local role provena_worker;
select throws_ok($$select private.list_pending_sending_day_commands(101)$$,'22023',
  'Pending day command limit is invalid.','recovery discovery is bounded');
insert into pending_results select 'first',to_jsonb(row_value)
from private.list_pending_sending_day_commands(1) row_value;
select is((select value->>'transition_kind' from pending_results where name='first'),'resume',
  'recovery discovers the current pending Resume, not its superseded Pause');
set local role provena_migrator;
select is((select value->'envelope' from pending_results where name='first'),
  (select payload_json from app.outbox_events where aggregate_id=pg_temp.s111(103)
    and event_type='provena/provider-command.execute.requested.v1'),
  'recovery returns the exact persisted envelope without inventing a new event');
select is((select state from app.provider_campaign_transitions where id=pg_temp.s111(103)),
  'pending','discovery does not mutate the pending command');
set local role provena_worker;
select is((select count(*)::integer from private.list_sending_day_renewals(100)),0,
  'ordinary day renewal cannot overtake the edited Resume update');
-- New authorization rows must be visible on the first invocation, not merely
-- after replay. No authorization/ledger is precreated for this fixture.
savepoint first_resume;
set local role provena_migrator;
update app.provider_campaigns set observed_state='paused' where id=pg_temp.s111(91);
set local role provena_worker;
insert into pending_results select 'first-candidate',private.load_sending_day_control_candidate(
  pg_temp.s111(91),(value#>>'{envelope,outboxEventId}')::uuid,'resume',
  (value#>>'{envelope,correlationId}')::uuid,pg_temp.s111(201))
from pending_results where name='first';
select is((select value->>'outcome' from pending_results where name='first-candidate'),
  'candidate','first Resume invocation sees its newly created day authorization');
select is((select value->>'operation' from pending_results where name='first-candidate'),
  'update','first Resume invocation updates the edited copy without an artificial replay');
rollback to first_resume;

savepoint discovered_resume;
set local role provena_migrator;
update app.provider_campaigns set observed_state='paused' where id=pg_temp.s111(91);
select private.ensure_mailbox_send_ledger(pg_temp.s111(91),clock_timestamp());
select * from private.request_provider_campaign_day_authorization(pg_temp.s111(91),current_date,3);
set local role provena_worker;
-- A real exhaustion between discovery and loading changes only the transition,
-- not the campaign's desired state or generation.
select is(private.fail_sending_day_command(pg_temp.s111(103),'provider_unavailable'),
  'failed','the original worker can exhaust the discovered pending command');
select is((select private.load_sending_day_control_candidate(pg_temp.s111(91),
  (value#>>'{envelope,outboxEventId}')::uuid,'resume',
  (value#>>'{envelope,correlationId}')::uuid,pg_temp.s111(202))->>'outcome'
  from pending_results where name='first'),'blocked',
  'a failed-after-discovery Resume is blocked by the locked loader');
rollback to discovered_resume;

savepoint claimed_resume;
select * from private.enqueue_provider_campaign_control(pg_temp.s111(203),pg_temp.s111(91),
  'provider_campaign_transition',pg_temp.s111(103),'update',pg_temp.s111_sha('update'),3);
insert into pending_results select 'claimed',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s111(203),pg_temp.s111(403),pg_temp.s111(503),120) claimed;
select is((select private.recheck_sending_day_control(pg_temp.s111(203),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint)->>'outcome'
  from pending_results where name='claimed'),'ready','fixture has a valid pre-HTTP update fence');
set local role provena_migrator;
update app.provider_campaign_transitions set state='failed',failure_code='provider_unavailable',settled_at=now()
where id=pg_temp.s111(103);
set local role provena_worker;
select is((select private.recheck_sending_day_control(pg_temp.s111(203),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint)->>'reason'
  from pending_results where name='claimed'),'stale','final recheck refuses a failed transition despite valid claim fences');
rollback to claimed_resume;

savepoint failed_parent;
set local role provena_migrator;
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,ledger_day)
values(pg_temp.s111(108),pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(31),pg_temp.s111(21),
  'authorize_day','configure_day','pending',3,pg_temp.s111_sha('day'),'{}',current_date);
select private.ensure_mailbox_send_ledger(pg_temp.s111(91),clock_timestamp());
update app.mailbox_send_ledger set window_start_at=date_trunc('milliseconds',clock_timestamp()-interval '1 hour'),
  window_end_at=date_trunc('milliseconds',clock_timestamp()+interval '1 hour')
where sending_inbox_id=pg_temp.s111(61);
insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,transition_id,
  source_version_id,payload_hash,prepared_request_hash,pinned_source_json,step_mapping_json,desired_generation)
values(pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(108),pg_temp.s111(72),
  pg_temp.s111_sha('payload'),pg_temp.s111_sha('day-request'),'{}','[]',3);
insert into pending_results select 'readback',jsonb_build_object(
  'externalId',pg_temp.s111(901)::text,'sourceVersionId',pg_temp.s111(72),
  'payloadSha256',pg_temp.s111_sha('payload'),'authorization',jsonb_build_object(
    'providerCampaignId',pg_temp.s111(91),'generation',3,'totalAllowance',total_allowance,
    'window',jsonb_build_object('policyDay',policy_day,
      'opensAt',floor(extract(epoch from window_start_at)*1000)::bigint,
      'closesAt',floor(extract(epoch from window_end_at)*1000)::bigint)))
from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s111(61);
set local role provena_worker;
select * from private.enqueue_provider_campaign_control(pg_temp.s111(204),pg_temp.s111(91),
  'provider_campaign_transition',pg_temp.s111(108),'configure_day',pg_temp.s111_sha('day-configure'),3);
insert into pending_results select 'day-claimed',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s111(204),pg_temp.s111(404),pg_temp.s111(504),120) claimed;
savepoint legacy_child;
select private.settle_provider_campaign_control(pg_temp.s111(204),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'ambiguous','readback',pg_temp.s111(901)::text)
from pending_results where name='day-claimed';
select is(private.fail_sending_day_command(pg_temp.s111(103),'provider_unavailable'),
  'replayed','legacy settled-ambiguous child remains an unresolved liability');
rollback to legacy_child;
savepoint child_history;
select private.settle_sending_day_control(pg_temp.s111(204),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'ambiguous','readback_unknown',pg_temp.s111(901)::text,null)
from pending_results where name='day-claimed';
set local role provena_migrator;
update app.idempotency_records set started_at=clock_timestamp()-interval '3 minutes'
where scope='provider_effect:instantly'
  and idempotency_key=private.sending_control_effect_key('configure_day',pg_temp.s111(108));
set local role provena_worker;
insert into pending_results select 'day-reclaimed',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s111(204),pg_temp.s111(405),pg_temp.s111(505),120) claimed;
select is((select value->>'mode' from pending_results where name='day-reclaimed'),
  'reconcile','ambiguous child recovery retains read-only effect semantics');
select is((select private.settle_sending_day_control(pg_temp.s111(204),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'confirmed','readback',pg_temp.s111(901)::text,
  (select value from pending_results where name='readback'))->>'projection'
  from pending_results where name='day-reclaimed'),'current',
  'exact child readback resolves the earlier ambiguous effect');
savepoint activation_phase;
set local role provena_migrator;
-- This isolated admission fixture pins the copy whose synthetic configuration
-- was confirmed above. The production bridge separately executes the real update.
update app.provider_campaigns set serialized_version_id=pg_temp.s111(72)
where id=pg_temp.s111(91);
update app.provider_connections set config_json='{"workspace_id":"s111-workspace"}'
where id=pg_temp.s111(41);
set local role provena_worker;
select * from private.enqueue_provider_campaign_control(pg_temp.s111(205),pg_temp.s111(91),
  'provider_campaign_transition',pg_temp.s111(103),'activate',pg_temp.s111_sha('activate'),3);
select is(private.admit_sending_release_effect(pg_temp.s111(205),pg_temp.s111(406),1,
  pg_temp.s111(506),1,'sha256:'||repeat('b',64),pg_temp.s111(606))->>'outcome','stale_control',
  'an unclaimed activate intent cannot cross admission');
insert into pending_results select 'activate-claimed',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s111(205),pg_temp.s111(406),pg_temp.s111(506),120) claimed;
insert into pending_results select 'activation-no-proof',private.admit_sending_release_effect(
  pg_temp.s111(205),(value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'sha256:'||repeat('b',64),pg_temp.s111(606))
from pending_results where name='activate-claimed';
select is((select value->>'outcome' from pending_results where name='activation-no-proof'),
  'authorization_missing','a real claimed activation phase still requires independent release authority');
set local role provena_migrator;
select is((select state||':'||step from app.provider_campaign_transitions where id=pg_temp.s111(103)),
  'running:update','protected activation preparation advances execution state without rewriting immutable intent');
set local role provena_release_operator;
insert into pending_results values('evidence',private.record_sending_release_capability_evidence(
  pg_temp.s111(41),'s111-workspace','sha256:'||repeat('b',64),array[
    'all_step_and_carry_over_counting','counter_reset_time_zone','reopen_unfinished_positions',
    'same_day_counter_preservation','seven_zero_day_restart','stale_control_fencing','unattended_window_expiry'],
  clock_timestamp(),clock_timestamp()+interval '7 days','sha256:'||repeat('a',64),
  pg_temp.s111(11),pg_temp.s111(607)));
insert into pending_results select 'authority',private.authorize_sending_release(
  (value->>'evidenceId')::uuid,pg_temp.s111(11),'Synthetic SQL111 authority only.',
  clock_timestamp()-interval '1 minute',clock_timestamp()+interval '2 days',pg_temp.s111(608),pg_temp.s111(609))
from pending_results where name='evidence';
set local role provena_worker;
savepoint stale_activation_day;
set local role provena_migrator;
update app.mailbox_send_ledger set window_end_at=clock_timestamp()-interval '1 second'
where sending_inbox_id=pg_temp.s111(61);
set local role provena_worker;
select isnt((select private.admit_sending_release_effect(pg_temp.s111(205),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'sha256:'||repeat('b',64),pg_temp.s111(610))->>'outcome'
  from pending_results where name='activate-claimed'),'admitted','expired day evidence cannot admit activation');
rollback to stale_activation_day;
savepoint failed_activation;
set local role provena_migrator;
update app.provider_campaign_transitions set state='failed',failure_code='provider_unavailable',settled_at=now()
where id=pg_temp.s111(103);
set local role provena_worker;
select is((select private.admit_sending_release_effect(pg_temp.s111(205),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'sha256:'||repeat('b',64),pg_temp.s111(610))->>'outcome'
  from pending_results where name='activate-claimed'),'stale_control','a failed original command cannot use the prepared activation phase');
rollback to failed_activation;
select is((select private.admit_sending_release_effect(pg_temp.s111(205),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'sha256:'||repeat('b',64),pg_temp.s111(610))->>'outcome'
  from pending_results where name='activate-claimed'),'admitted','exact claimed activation with current day and independent authority is admitted');
select is((select private.admit_sending_release_effect(pg_temp.s111(205),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'sha256:'||repeat('b',64),pg_temp.s111(610))->>'outcome'
  from pending_results where name='activate-claimed'),'replayed','activation replay reuses the same admitted effect');
select is(private.admit_sending_release_effect(pg_temp.s111(204),pg_temp.s111(405),1,
  pg_temp.s111(505),1,'sha256:'||repeat('b',64),pg_temp.s111(610))->>'outcome',
  'stale_control','a settled configure control cannot impersonate claimed activation');
rollback to activation_phase;
select is(private.fail_sending_day_command(pg_temp.s111(103),'provider_unavailable'),
  'failed','a settled child historical ambiguous receipt does not prevent definite exhaustion');
rollback to child_history;
select is(private.fail_sending_day_command(pg_temp.s111(103),'provider_unavailable'),
  'replayed','exhaustion cannot abandon a Resume with a claimed day-control liability');
set local role provena_migrator;
select is((select state from app.provider_campaign_transitions where id=pg_temp.s111(103)),
  'pending','the original interactive command remains available for fenced recovery');
-- Defense in depth for an already-terminal legacy/concurrent state: settlement
-- must not install authority even if such a terminal state is already present.
update app.provider_campaign_transitions set state='failed',failure_code='provider_unavailable',settled_at=now()
where id=pg_temp.s111(103);
set local role provena_worker;
select is((select private.recheck_sending_day_control(pg_temp.s111(204),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint)->>'reason'
  from pending_results where name='day-claimed'),'stale','a separately claimed day subject cannot bypass its failed Resume');
select is(private.load_sending_day_control_candidate(pg_temp.s111(91),pg_temp.s111(108),
  'daily_opening',pg_temp.s111(508),pg_temp.s111(208))->>'outcome','blocked',
  'daily opening cannot replace a failed current-generation interactive command');
select is((select private.settle_sending_day_control(pg_temp.s111(204),
  (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
  'confirmed','readback',pg_temp.s111(901)::text,
  (select value from pending_results where name='readback'))->>'projection'
  from pending_results where name='day-claimed'),'evidence_only',
  'a confirmed in-flight configuration after ancestor failure settles as evidence only');
set local role provena_migrator;
select is((select authorization_state from app.provider_campaigns where id=pg_temp.s111(91)),
  'unverified','late configuration cannot install current day authority');
select is((select state from app.provider_campaign_transitions where id=pg_temp.s111(103)),
  'failed','late configuration preserves the failed Resume for the operator');
rollback to failed_parent;
set local role provena_migrator;
-- A second current interactive intent proves rotation even when the first is
-- blocked by provider proof and remains pending across ticks.
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s111(104),pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(31),pg_temp.s111(21),
  'resume_sends','activate','pending',3,pg_temp.s111_sha('resume-sends'),'{}',pg_temp.s111(11));
set local role provena_worker;
insert into pending_results select 'second',to_jsonb(row_value) from private.list_pending_sending_day_commands(1) row_value;
select is((select value#>>'{envelope,recordId}' from pending_results where name='second'),pg_temp.s111(104)::text,
  'the persisted cursor advances past an unchanged blocked command');
insert into pending_results select 'third',to_jsonb(row_value) from private.list_pending_sending_day_commands(1) row_value;
select is((select value#>>'{envelope,recordId}' from pending_results where name='third'),pg_temp.s111(103)::text,
  'the next discovery wraps fairly rather than forgetting old pending work');
set local role provena_migrator;
update app.provider_campaign_transitions set state='failed',failure_code='provider_unavailable',settled_at=now()
where id=pg_temp.s111(103);
update app.provider_campaign_transitions set state='ambiguous' where id=pg_temp.s111(104);
set local role provena_worker;
select is((select count(*)::integer from private.list_pending_sending_day_commands(5)),0,
  'failed and ambiguous intents are not silently reopened by command discovery');
set local role provena_migrator;
update app.provider_campaigns set launch_state='created',observed_state='inactive',observed_generation=3
where id=pg_temp.s111(91);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s111(105),pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(31),pg_temp.s111(21),
  'launch','create','pending',3,pg_temp.s111_sha('launch'),'{}',pg_temp.s111(11));
update app.provider_campaign_transitions set state='done',settled_at=now() where id=pg_temp.s111(105);
set local role provena_worker;
select is((select transition_kind from private.list_pending_sending_day_commands(1)),'launch',
  'a completed inactive-create transition remains discoverable until its day handoff completes');
set local role provena_migrator;
update app.provider_campaigns set launch_state='live' where id=pg_temp.s111(91);
set local role provena_worker;
select is((select count(*)::integer from private.list_pending_sending_day_commands(5)),0,
  'a live Launch is not replayed as unfinished interactive work');
set local role provena_migrator;
update app.campaigns set status='paused' where id=pg_temp.s111(71);
update app.provider_campaigns set desired_state='paused',desired_generation=4 where id=pg_temp.s111(91);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s111(106),pg_temp.s111(91),pg_temp.s111(71),pg_temp.s111(31),pg_temp.s111(21),
  'pause','pause','pending',4,pg_temp.s111_sha('current-pause'),'{}',pg_temp.s111(11));
set local role provena_worker;
select is((select transition_kind from private.list_pending_sending_day_commands(1)),'pause',
  'a paused Role remains recoverable independently of active-day renewal');
reset role;
select is((select count(*)::integer from (values('anon'),('authenticated'),('service_role'),
  ('provena_web'),('provena_backup'),('provena_release_operator')) caller(name)
  where has_function_privilege(caller.name,'private.list_pending_sending_day_commands(integer)','EXECUTE')),
  0,'only the worker can discover private interactive command envelopes');
set constraints all immediate;
select * from finish();
rollback;
