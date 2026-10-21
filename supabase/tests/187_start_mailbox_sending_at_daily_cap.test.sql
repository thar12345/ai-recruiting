begin;
select plan(18);
grant provena_worker to postgres with inherit false, set true;

set local role provena_migrator;

select ok(exists (
  select 1 from app.schema_revisions
  where revision = '20261012063651' and minimum_runtime_revision = '20261010000000'
), 'the starting allowance revision preserves the existing runtime floor');

select is((select ramp_start::integer from private.current_sending_policy()),
  150, 'the policy reader starts newly planned mailbox days at 150');

select is((select inbox_daily_send_cap::integer from private.current_sending_policy()),
  150, 'initial emails and follow-ups still share a daily maximum of 150');

select is((select private.sending_ramp_ceiling(
  inbox_daily_send_cap::integer, ramp_start::integer, ramp_increment::integer, 1
) from private.current_sending_policy()),
  150, 'the first sending day and a restarted ramp both allow 150');

select is((select private.sending_ramp_ceiling(
  inbox_daily_send_cap::integer, ramp_start::integer, ramp_increment::integer, 3
) from private.current_sending_policy()),
  150, 'later sending days stay capped at 150');

select is((select minimum_warmup_hours::integer = 96 and minimum_health_score = 70
  and ramp_increment = 4 and ramp_restart_days = 7
  from private.current_sending_policy()),
  true, 'warmup readiness and the remaining ramp policy values are preserved');


reset role;
create function pg_temp.s187(n integer) returns uuid language sql immutable as $fn$
  select ('18700000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s187_sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed,'sha256'),'hex');
$fn$;
create function pg_temp.s187_snapshot() returns jsonb language sql stable as $fn$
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

insert into auth.users(id) values(pg_temp.s187(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s187(11),pg_temp.s187(1),'snd187@example.test','SND187 Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s187(21),'SND187 Company','snd187-company','UTC',pg_temp.s187(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s187(31),pg_temp.s187(21),'SND187 Role','active','UTC',pg_temp.s187(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s187(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',
    timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-31 00:00:00+00',pg_temp.s187(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s187(51),pg_temp.s187(21),pg_temp.s187(31),'snd187.example'::extensions.citext,
    'warming',timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-02 00:00:00+00',
    pg_temp.s187(41),pg_temp.s187(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s187(61),pg_temp.s187(51),pg_temp.s187(21),'sender',
    'sender@snd187.example'::extensions.citext,'Synthetic','Sender','Recruiter','ready',true,
    timestamptz '2026-08-01 00:00:00+00',99,pg_temp.s187(41),30);
-- Synthetic matching account proof, independent from this lane's day clock.
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.s187(61),'sender@snd187.example');
set local role provena_migrator;
select private.record_sending_mailbox_identity_observation(i.id,i.identity_revision,i.provider_mapping_id,i.email::text,i.first_name,i.last_name,clock_timestamp()) from app.sending_inboxes i where i.id=pg_temp.s187(61);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s187(71),pg_temp.s187(21),pg_temp.s187(31),pg_temp.s187(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s187(72),pg_temp.s187(71),pg_temp.s187(21),1,1,pg_temp.s187(11),'cpl_edited',pg_temp.s187_sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s187(72),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s187(72),2,3,null,'<p>Synthetic follow-up.</p>','[]');
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s187(81),pg_temp.s187(41),'campaign','provider_campaign',pg_temp.s187(91),
    pg_temp.s187(901)::text,'{}',timestamptz '2026-10-01 00:00:00+00',
    timestamptz '2026-10-31 00:00:00+00');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s187(91),pg_temp.s187(71),pg_temp.s187(31),pg_temp.s187(21),pg_temp.s187(61),
    pg_temp.s187(41),pg_temp.s187(81),'created','inactive',1);
update app.campaigns set status='launched',current_version_id=pg_temp.s187(72),
  launched_version_id=pg_temp.s187(72),launched_at=now(),
  client_reviewed_version_id=pg_temp.s187(72),client_reviewed_by_member_id=pg_temp.s187(11),
  client_reviewed_at=now() where id=pg_temp.s187(71);

update app.sending_policy set send_time_zone='UTC',
  send_weekdays='{1,2,3,4,5,6,7}'::smallint[] where id;

set local role provena_worker;
select is(private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-02 12:00:00+00')->>'outcome',
  'ready', 'the real worker door opens the first mailbox day');
set local role provena_migrator;
select ok((select total_allowance=30 and ramp_day=1
  and policy_snapshot_json->'dayPolicy'->>'rampStart'='150'
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s187(61)
    and policy_day=date '2026-11-02'),
  'the first persisted day respects the lower provider cap and pins the 150-email policy');

set local role provena_worker;
select is(private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-02 13:00:00+00')->>'created',
  'false', 'a retry reuses the authorized day');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.mailbox_send_ledger
  where sending_inbox_id=pg_temp.s187(61)),
  1, 'a retry cannot create a second allowance');

select is(private.sending_horizon_admission_capacity(
  pg_temp.s187(61),pg_temp.s187(72),pg_temp.s187_snapshot(),
  date '2026-11-02',1,30,10),
  15, '30 from day one still reserves capacity for each admitted member follow-up');

update app.sending_inboxes set provider_reported_daily_cap=12
where id=pg_temp.s187(61);
select is(private.sending_horizon_admission_capacity(
  pg_temp.s187(61),pg_temp.s187(72),pg_temp.s187_snapshot(),
  date '2026-11-02',1,30,0),
  6, 'a lower provider cap also bounds future follow-up admission');

select private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-03 12:00:00+00');
select is((select total_allowance::integer from app.mailbox_send_ledger
  where sending_inbox_id=pg_temp.s187(61) and policy_day=date '2026-11-03'),
  12, 'the next persisted day respects the lower provider cap');

-- A day authorized before a policy change keeps its original allowance.
update app.sending_inboxes set provider_reported_daily_cap=30 where id=pg_temp.s187(61);
update app.sending_policy set ramp_start=10 where id;
select private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-04 12:00:00+00');
update app.sending_policy set ramp_start=30 where id;
select private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-04 13:00:00+00');
select ok((select total_allowance=10 and policy_snapshot_json->'dayPolicy'->>'rampStart'='10'
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s187(61)
    and policy_day=date '2026-11-04'),
  'a policy change does not rewrite the allowance or snapshot of an existing day');

select private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-05 12:00:00+00');
select is((select total_allowance::integer from app.mailbox_send_ledger
  where sending_inbox_id=pg_temp.s187(61) and policy_day=date '2026-11-05'),
  30, 'a newly planned day adopts the new starting allowance');
update app.mailbox_send_ledger set sent_count=1,released_count=1
where sending_inbox_id=pg_temp.s187(61) and policy_day=date '2026-11-05';

do $history$
declare day_offset integer;
begin
  for day_offset in 1..7 loop
    perform private.ensure_mailbox_send_ledger(pg_temp.s187(91),
      timestamptz '2026-11-05 12:00:00+00'+pg_catalog.make_interval(days=>day_offset));
  end loop;
end
$history$;
select is(private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-13 12:00:00+00')->>'restarted',
  'true', 'seven confirmed zero-send days still restart the canonical ramp');
select ok((select total_allowance=30 and ramp_day=1
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s187(61)
    and policy_day=date '2026-11-13'),
  'a restarted mailbox still receives the 30-email starting allowance');

update app.mailbox_send_ledger set sent_count=null
where sending_inbox_id=pg_temp.s187(61) and policy_day=date '2026-11-12';
select is(private.ensure_mailbox_send_ledger(pg_temp.s187(91),
  timestamptz '2026-11-14 12:00:00+00')->>'reason',
  'history_incomplete', 'the full starting allowance does not bypass incomplete-history refusal');

select * from finish();
rollback;
