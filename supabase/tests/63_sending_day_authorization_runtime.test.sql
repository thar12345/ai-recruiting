-- SND-07 worker-only runtime doors. Provider calls are not part of this test.
begin;
select plan(32);
grant provena_worker to postgres with inherit false, set true;

select is(
  (select revision from app.schema_revisions order by revision desc limit 1),
  '20260908062000',
  'the SND-07 runtime revision is current'
);

select is(
  (select pg_catalog.count(*)::integer from (values
    ('private.ensure_mailbox_send_ledger(uuid,timestamp with time zone)'),
    ('private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamp with time zone)'),
    ('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)'),
    ('private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint)'),
    ('private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'),
    ('private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint)'),
    ('private.read_completed_sending_day_control(uuid)'),
    ('private.load_sending_day_command(uuid,uuid,uuid)'),
    ('private.list_sending_day_renewals(integer)'),
    ('private.fail_sending_day_command(uuid,text)')
  ) door(signature)
  where pg_catalog.has_function_privilege('provena_worker',door.signature,'EXECUTE')),
  10,
  'the worker can execute every SND-07 protected door'
);

select is(
  (select pg_catalog.count(*)::integer from (values
    ('private.ensure_mailbox_send_ledger(uuid,timestamp with time zone)'),
    ('private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamp with time zone)'),
    ('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)'),
    ('private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint)'),
    ('private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'),
    ('private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint)'),
    ('private.read_completed_sending_day_control(uuid)'),
    ('private.load_sending_day_command(uuid,uuid,uuid)'),
    ('private.list_sending_day_renewals(integer)'),
    ('private.fail_sending_day_command(uuid,text)')
  ) door(signature), (values('provena_web'),('authenticated'),('anon'),('service_role')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,door.signature,'EXECUTE')),
  0,
  'web and generic API roles cannot execute SND-07 worker doors'
);

set local role provena_worker;

select throws_ok(
  $$select private.list_sending_day_renewals(201)$$,
  '22023','Sending day renewal limit is invalid.',
  'renewal discovery is bounded'
);

select is(
  private.load_sending_day_control_candidate(
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002','launch',
    '00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000004'
  )->>'outcome',
  'unavailable',
  'the worker loader fails closed when its immutable transition is absent'
);

select is(
  private.recheck_sending_day_control(
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',1,
    '00000000-0000-4000-8000-000000000006',1
  )->>'reason',
  'missing',
  'the pre-HTTP recheck refuses a missing durable control'
);

select is(
  private.settle_sending_day_control(
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',1,
    '00000000-0000-4000-8000-000000000006',1,
    'confirmed','readback','00000000-0000-4000-8000-000000000007',null
  )->>'outcome',
  'stale',
  'atomic settlement changes nothing without the exact durable owner and effect fences'
);

reset role;

create function pg_temp.s7(n integer) returns uuid language sql immutable as $fn$
  select ('63000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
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
  (pg_temp.s7(11),pg_temp.s7(1),'snd07@example.test','SND07 Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s7(21),'SND07 Company','snd07-company','UTC',pg_temp.s7(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s7(31),pg_temp.s7(21),'SND07 Role','active','UTC',pg_temp.s7(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s7(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',
    timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-31 00:00:00+00',pg_temp.s7(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s7(51),pg_temp.s7(21),pg_temp.s7(31),'snd07.example'::extensions.citext,
    'warming',timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-02 00:00:00+00',
    pg_temp.s7(41),pg_temp.s7(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s7(61),pg_temp.s7(51),pg_temp.s7(21),'sender',
    'sender@snd07.example'::extensions.citext,'Synthetic','Sender','Recruiter','ready',true,
    timestamptz '2026-09-01 00:00:00+00',99,pg_temp.s7(41),30);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s7(71),pg_temp.s7(21),pg_temp.s7(31),pg_temp.s7(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s7(81),pg_temp.s7(41),'campaign','provider_campaign',pg_temp.s7(91),
    pg_temp.s7(901)::text,'{}',timestamptz '2026-10-01 00:00:00+00',
    timestamptz '2026-10-31 00:00:00+00');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),pg_temp.s7(61),
    pg_temp.s7(41),pg_temp.s7(81),'created','inactive',1);
update app.sending_policy set send_time_zone='America/New_York',
  send_weekdays='{1,2,3,4,5,6,7}'::smallint[],window_start_minute=480,
  window_end_minute=960,inbox_daily_send_cap=30,ramp_start=10,ramp_increment=4,
  ramp_restart_days=7 where id;

select is(
  private.ensure_mailbox_send_ledger(pg_temp.s7(91),timestamptz '2026-11-01 03:59:00+00')->>'policyDay',
  '2026-10-31','the injected instant opens the first ledger on its exact local policy day');
select ok((select ramp_day=1 and total_allowance=10 and sent_count=0 and released_count=0
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61) and policy_day=date '2026-10-31'),
  'the first day starts at ramp one with complete zero-valued evidence counters');
select ok(
  (private.ensure_mailbox_send_ledger(pg_temp.s7(91),timestamptz '2026-11-01 03:59:30+00')->>'created')::boolean is false
  and (select pg_catalog.count(*)=1 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)),
  'replay within the same policy day returns the one existing ledger');

update app.sending_policy set window_start_minute=90,window_end_minute=180 where id;
select throws_ok(
  $$select private.ensure_mailbox_send_ledger('63000000-0000-4000-8000-000000000091',
    timestamptz '2026-11-01 04:00:00+00')$$,
  '22007',null,'a repeated DST wall time is refused instead of guessed');
update app.sending_policy set window_start_minute=480,window_end_minute=960 where id;
update app.mailbox_send_ledger set released_count=5 where sending_inbox_id=pg_temp.s7(61)
  and policy_day=date '2026-10-31';
select is(
  private.ensure_mailbox_send_ledger(pg_temp.s7(91),timestamptz '2026-11-01 04:00:00+00')->>'policyDay',
  '2026-11-01','the same authoritative instant crosses local midnight exactly once');
select ok((select ramp_day=1 and total_allowance=10
    and window_start_at=timestamptz '2026-11-01 13:00:00+00'
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61) and policy_day=date '2026-11-01'),
  'released but zero-sent history does not mature the ramp and the post-DST window is exact');

insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,
  projected_followup_count,released_count,sent_count,carried_over_count,bounced_count,complained_count)
select pg_temp.s7(21),pg_temp.s7(61),day_value,pg_temp.s7_snapshot(),'America/New_York',
  day_window.window_start_at,day_window.window_end_at,30,day_value-date '2026-11-01',0,5,0,0,0,0
from pg_catalog.generate_series(date '2026-11-03',date '2026-11-09',interval '1 day') series(value)
cross join lateral (select series.value::date as day_value) day
cross join lateral private.sending_day_window(day_value,'America/New_York',480,960,
  '{1,2,3,4,5,6,7}'::smallint[]) day_window;
select ok((select opened->>'restarted'='true' and opened->>'rampDay'='1'
  from (select private.ensure_mailbox_send_ledger(pg_temp.s7(91),
    timestamptz '2026-11-10 17:00:00+00') opened) result),
  'seven complete calendar days with zero confirmed sends restart the ramp at one');
delete from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)
  and policy_day=date '2026-11-08';
select is(private.ensure_mailbox_send_ledger(pg_temp.s7(91),
  timestamptz '2026-11-11 17:00:00+00')->>'reason','history_incomplete',
  'a gap inside the bounded restart horizon fails closed');

insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s7(101),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
  'pause','pause','pending',1,pg_catalog.repeat('a',64),'{}',pg_temp.s7(11));
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(
    event_type='provena/provider-command.execute.requested.v1'
    and aggregate_type='provider_campaign_transition'
    and payload_json->>'recordId'=pg_temp.s7(101)::text)
  from app.outbox_events where aggregate_id=pg_temp.s7(101)),
  'an authorized pause transition emits one IDs-only provider-command event');
select private.enqueue_sending_day_command_event(pg_temp.s7(101),null);
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(101)),1,
  'replaying event production cannot duplicate the provider command');

insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values
  (pg_temp.s7(102),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'launch','create','pending',1,pg_catalog.repeat('b',64),'{}',pg_temp.s7(11)),
  (pg_temp.s7(103),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'join','create','pending',1,pg_catalog.repeat('c',64),'{}',pg_temp.s7(11));
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),0,
  'Launch emits no provider command before inactive creation is done');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(103)
      and event_type='provena/provider-command.execute.requested.v1'),0,
  'Join emits no provider command before inactive creation is done');
update app.provider_campaign_transitions set state='done',settled_at=now()
  where id in (pg_temp.s7(102),pg_temp.s7(103));
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id in (pg_temp.s7(102),pg_temp.s7(103))
      and event_type='provena/provider-command.execute.requested.v1'),0,
  'a done Launch or Join still emits nothing until inactive creation is durably armed');
update app.provider_campaigns set desired_state='active' where id=pg_temp.s7(91);
select private.enqueue_sending_day_command_event(pg_temp.s7(102),
  (select outbox_event_id from app.provider_campaign_transitions where id=pg_temp.s7(102)));
select private.enqueue_sending_day_command_event(pg_temp.s7(103),
  (select outbox_event_id from app.provider_campaign_transitions where id=pg_temp.s7(103)));
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(
    command.causation_id=transition.outbox_event_id
    and command.payload_json->>'causationId'=transition.outbox_event_id::text)
  from app.provider_campaign_transitions transition
  join app.outbox_events command on command.aggregate_id=transition.id
    and command.event_type='provena/provider-command.execute.requested.v1'
  where transition.id=pg_temp.s7(102)),
  'Launch confirmation emits one command caused by its exact create event');
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(
    command.causation_id=transition.outbox_event_id
    and command.payload_json->>'causationId'=transition.outbox_event_id::text)
  from app.provider_campaign_transitions transition
  join app.outbox_events command on command.aggregate_id=transition.id
    and command.event_type='provena/provider-command.execute.requested.v1'
  where transition.id=pg_temp.s7(103)),
  'Join confirmation emits one command caused by its exact create event');

insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values
  (pg_temp.s7(104),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'resume','update','pending',1,pg_catalog.repeat('d',64),'{}',pg_temp.s7(11)),
  (pg_temp.s7(105),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'resume_sends','activate','pending',1,pg_catalog.repeat('e',64),'{}',pg_temp.s7(11));
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(causation_id is null)
  from app.outbox_events where aggregate_id=pg_temp.s7(104)
    and event_type='provena/provider-command.execute.requested.v1'),
  'Resume insertion emits one command without invented causation');
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(causation_id is null)
  from app.outbox_events where aggregate_id=pg_temp.s7(105)
    and event_type='provena/provider-command.execute.requested.v1'),
  'Resume-sends insertion emits one command without invented causation');

select private.enqueue_sending_day_command_event(pg_temp.s7(102),null);
select private.enqueue_sending_day_command_event(pg_temp.s7(103),null);
select private.enqueue_sending_day_command_event(pg_temp.s7(104),null);
select private.enqueue_sending_day_command_event(pg_temp.s7(105),null);
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Launch command replay remains exactly once');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(103)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Join command replay remains exactly once');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(104)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Resume command replay remains exactly once');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(105)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Resume-sends command replay remains exactly once');

update app.provider_campaigns set observed_state='active' where id=pg_temp.s7(91);
select is(private.load_sending_day_control_candidate(
    pg_temp.s7(91),(select id from app.outbox_events where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),
    'launch',(select correlation_id from app.outbox_events where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),
    pg_temp.s7(190),timestamptz '2026-11-10 17:00:00+00')->>'reason',
  'provider_expiry_reopen_proof_required',
  'a prior-day active readback stays explicitly gated without SND-20 expiry and reopening proof');
select is((select pg_catalog.count(*)::integer from app.provider_campaign_control_requests
    where provider_campaign_id=pg_temp.s7(91) and operation='configure_day'),0,
  'the unproved next-day reopening gate allocates no provider effect');
update app.provider_campaigns set observed_state='inactive' where id=pg_temp.s7(91);

create temporary table s7_results(name text primary key,value jsonb) on commit drop;
grant select,insert on s7_results to provena_worker;
set local role provena_worker;
insert into s7_results select 'enqueued',pg_catalog.to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s7(201),pg_temp.s7(91),
  'provider_campaign_transition',pg_temp.s7(101),'pause',pg_catalog.repeat('f',64),1) enqueued;
insert into s7_results select 'claimed',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s7(201),pg_temp.s7(202),pg_temp.s7(203),120) claimed;
set local role provena_migrator;
update app.provider_campaigns set desired_generation=2,desired_state='paused'
  where id=pg_temp.s7(91);
set local role provena_worker;
insert into s7_results select 'settled',private.settle_sending_day_control(
  pg_temp.s7(201),pg_temp.s7(202),1,pg_temp.s7(203),1,
  'confirmed','readback',pg_temp.s7(901)::text,null);
set local role provena_migrator;
select is((select value->>'projection' from s7_results where name='settled'),
  'evidence_only','a pause/generation race cannot project confirmed provider evidence as current');
select ok((select request.state='settled' and request.resolution='confirmed'
    and request.projection='evidence_only' and provider.launch_state<>'live'
  from app.provider_campaign_control_requests request
  join app.provider_campaigns provider on provider.id=request.provider_campaign_id
  where request.id=pg_temp.s7(201)),
  'the stale settlement is retained for recovery without making the campaign live');

select * from finish();
rollback;
