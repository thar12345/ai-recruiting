begin;
select no_plan();
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.s108(n integer) returns uuid language sql immutable as $fn$
  select ('10800000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s108_sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed,'sha256'),'hex');
$fn$;
create function pg_temp.s108_snapshot() returns jsonb language sql stable as $fn$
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

insert into auth.users(id) values(pg_temp.s108(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s108(11),pg_temp.s108(1),'resume-pause@example.test','Resume Pause Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s108(21),'Resume Pause Company','resume-pause-company','UTC',pg_temp.s108(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s108(31),pg_temp.s108(21),'Resume Pause Role','active','UTC',pg_temp.s108(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s108(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',
    timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-31 00:00:00+00',pg_temp.s108(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s108(51),pg_temp.s108(21),pg_temp.s108(31),'resume-pause.example'::extensions.citext,
    'warming',timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-02 00:00:00+00',
    pg_temp.s108(41),pg_temp.s108(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s108(61),pg_temp.s108(51),pg_temp.s108(21),'sender',
    'sender@resume-pause.example'::extensions.citext,'Synthetic','Sender','Recruiter','ready',true,
    timestamptz '2026-08-01 00:00:00+00',99,pg_temp.s108(41),30);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s108(71),pg_temp.s108(21),pg_temp.s108(31),pg_temp.s108(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s108(72),pg_temp.s108(71),pg_temp.s108(21),2,1,pg_temp.s108(11),'cpl_edited',pg_temp.s108_sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s108(72),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s108(72),2,3,null,'<p>Synthetic follow-up.</p>','[]');
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s108(81),pg_temp.s108(41),'campaign','provider_campaign',pg_temp.s108(91),
    pg_temp.s108(901)::text,'{}',timestamptz '2026-10-01 00:00:00+00',
    timestamptz '2026-10-31 00:00:00+00');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s108(91),pg_temp.s108(71),pg_temp.s108(31),pg_temp.s108(21),pg_temp.s108(61),
    pg_temp.s108(41),pg_temp.s108(81),'created','inactive',1);
update app.campaigns set status='launched',current_version_id=pg_temp.s108(72),
  launched_version_id=pg_temp.s108(72),launched_at=now(),
  client_reviewed_version_id=pg_temp.s108(72),client_reviewed_by_member_id=pg_temp.s108(11),
  client_reviewed_at=now() where id=pg_temp.s108(71);
update app.sending_policy set send_time_zone='America/New_York',
  send_weekdays='{1,2,3,4,5,6,7}'::smallint[],window_start_minute=480,
  window_end_minute=960,inbox_daily_send_cap=30,ramp_start=10,ramp_increment=4,
  ramp_restart_days=7 where id;

-- Explicitly synthetic active provider and newer edited, reviewed Resume.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s108(73),pg_temp.s108(71),pg_temp.s108(21),1,1,pg_temp.s108(11),'cpl_edited',pg_temp.s108_sha('prior-copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.s108(73),1,0,'Prior synthetic subject','<p>Prior copy.</p>','[]'),
  (pg_temp.s108(73),2,3,null,'<p>Prior follow-up.</p>','[]');
update app.provider_campaigns set desired_state='active',desired_generation=3,
  observed_state='active',observed_generation=1,launch_state='live',serialized_version_id=pg_temp.s108(73),serialized_at=now()
where id=pg_temp.s108(91);
update app.provider_connections set connected_at=now()-interval '1 day',
  last_health_check_at=now() where id=pg_temp.s108(41);
update app.sending_policy set send_time_zone='UTC',window_start_minute=0,
  window_end_minute=1439 where id;
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
  role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
  created_by_member_id) values
  (pg_temp.s108(102),pg_temp.s108(91),pg_temp.s108(71),pg_temp.s108(31),pg_temp.s108(21),
    'pause','pause','pending',2,pg_temp.s108_sha('old-pause'),'{}',pg_temp.s108(11)),
  (pg_temp.s108(103),pg_temp.s108(91),pg_temp.s108(71),pg_temp.s108(31),pg_temp.s108(21),
    'resume','update','pending',3,pg_temp.s108_sha('resume'),'{}',pg_temp.s108(11));
create temporary table resume_results(name text primary key,value jsonb) on commit drop;
create temporary table resume_commands as select transition.id,transition.kind,
  event.id as event_id,event.correlation_id
from app.provider_campaign_transitions transition join app.outbox_events event
  on event.aggregate_id=transition.id
where transition.id in (pg_temp.s108(102),pg_temp.s108(103))
  and event.event_type='provena/provider-command.execute.requested.v1';
grant select,insert,update on resume_results to provena_worker;
grant select on resume_commands to provena_worker;
create function pg_temp.load_resume(n integer) returns jsonb language sql as $fn$
  select private.load_sending_day_control_candidate(pg_temp.s108(91),event_id,
    kind,correlation_id,pg_temp.s108(n)) from resume_commands
  where id=pg_temp.s108(103)
$fn$;
create function pg_temp.settle_resume(n integer,proof jsonb default null) returns jsonb
language sql as $fn$
  select private.settle_sending_day_control(pg_temp.s108(n),
    (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
    (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
    'confirmed','readback',pg_temp.s108(901)::text,proof)
  from resume_results where name='claim-'||n::text
$fn$;
grant execute on function pg_temp.load_resume(integer),pg_temp.settle_resume(integer,jsonb) to provena_worker;
set local role provena_worker;
select is((select private.load_sending_day_control_candidate(pg_temp.s108(91),event_id,
  kind,correlation_id,pg_temp.s108(200))->>'outcome' from resume_commands
  where id=pg_temp.s108(102)),'blocked','old Pause cannot mutate the newer Resume generation');
insert into resume_results values('first',pg_temp.load_resume(201));
select is((select value->>'operation' from resume_results where name='first'),'pause',
  'rapid Resume first pauses the still-active provider even without a prior day authorization');
select is((select value->>'desiredGeneration' from resume_results where name='first'),'3',
  'the safety Pause belongs to the current Resume generation');
select is((select value->>'subjectId' from resume_results where name='first'),pg_temp.s108(103)::text,
  'the safety Pause uses the Resume effect subject, not superseded Pause intent');
select ok((select value->'safety'='null'::jsonb from resume_results where name='first'),
  'a send-reducing Pause does not fabricate positive-send evidence');
set local role provena_migrator;
select private.ensure_mailbox_send_ledger(pg_temp.s108(91),clock_timestamp());
update app.mailbox_send_ledger set window_start_at=clock_timestamp()-interval '2 hours',
  window_end_at=clock_timestamp()-interval '1 hour' where sending_inbox_id=pg_temp.s108(61);
set local role provena_worker;
insert into resume_results select 'enqueue-pause',private.enqueue_sending_day_control_candidate(
  pg_temp.s108(201),pg_temp.s108(91),pg_temp.s108(103),'pause',pg_temp.s108_sha('pause'),3,
  (value->>'controlOrdinal')::bigint,null,null,value->'source',null)
from resume_results where name='first';
insert into resume_results select 'claim-201',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s108(201),pg_temp.s108(401),pg_temp.s108(501),120) claimed;
insert into resume_results select 'recheck-pause',private.recheck_sending_day_control(
  pg_temp.s108(201),(value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
  (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint)
from resume_results where name='claim-201';
select is((select value->>'outcome' from resume_results where name='recheck-pause'),'ready',
  'the exact current Resume safety Pause passes the final protected recheck');
select ok((select (value->>'validUntil')::bigint>floor(extract(epoch from clock_timestamp())*1000)
  from resume_results where name='recheck-pause'),
  'an expired sending window cannot expire the authority to pause');
select is(pg_temp.settle_resume(201)->>'projection','current',
  'confirmed Pause readback is current despite desired state remaining active');
set local role provena_migrator;
select ok((select observed_state='paused' and observed_generation=3 and desired_state='active'
  from app.provider_campaigns where id=pg_temp.s108(91)),
  'physical inactivity is recorded without changing Resume intent');
select ok((select state='pending' and settled_at is null
  from app.provider_campaign_transitions where id=pg_temp.s108(103)),
  'safety Pause does not prematurely finish Resume');

savepoint observed_drift;
update app.provider_campaigns set observed_state='active' where id=pg_temp.s108(91);
set local role provena_worker;
select is(pg_temp.load_resume(202)->>'outcome','blocked',
  'a later active observation cannot reuse a completed Pause as fresh inactivity evidence');
rollback to observed_drift;

-- Day/copy operands are explicitly synthetic. No capability ledger is touched.
select private.ensure_mailbox_send_ledger(pg_temp.s108(91),clock_timestamp());
update app.mailbox_send_ledger set window_start_at=date_trunc('milliseconds',clock_timestamp()-interval '1 hour'),
  window_end_at=date_trunc('milliseconds',clock_timestamp()+interval '1 hour'),
  sent_count=4,released_count=4,projected_followup_count=0,bounced_count=0,complained_count=0
where sending_inbox_id=pg_temp.s108(61);
insert into resume_results select 'authorization',to_jsonb(requested)
from private.request_provider_campaign_day_authorization(pg_temp.s108(91),(clock_timestamp() at time zone 'UTC')::date,3) requested;
set local role provena_worker;
select is(pg_temp.load_resume(202)->>'operation','update','confirmed inactivity unlocks the edited copy stage');
set local role provena_migrator;
insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,transition_id,
  source_version_id,payload_hash,prepared_request_hash,pinned_source_json,step_mapping_json,desired_generation)
select pg_temp.s108(91),pg_temp.s108(71),subject_id,pg_temp.s108(72),pg_temp.s108_sha('payload'),
  pg_temp.s108_sha('request'),'{}','[]',3 from (
    select pg_temp.s108(103) as subject_id union all
    select (value->>'transition_id')::uuid from resume_results where name='authorization') subjects;
set local role provena_worker;
insert into resume_results select 'enqueue-update',to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s108(202),pg_temp.s108(91),
  'provider_campaign_transition',pg_temp.s108(103),'update',pg_temp.s108_sha('update'),3) enqueued;
insert into resume_results select 'claim-202',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s108(202),pg_temp.s108(402),pg_temp.s108(502),120) claimed;
select is(pg_temp.settle_resume(202)->>'projection','current','edited copy settlement follows confirmed Pause');
select is(pg_temp.load_resume(203)->>'operation','configure_day','Resume configures a new generation after copy update');
set local role provena_migrator;
insert into resume_results select 'readback',jsonb_build_object(
  'externalId',pg_temp.s108(901)::text,'sourceVersionId',pg_temp.s108(72),
  'payloadSha256',pg_temp.s108_sha('payload'),'authorization',jsonb_build_object(
    'providerCampaignId',pg_temp.s108(91),'generation',3,'totalAllowance',total_allowance,
    'window',jsonb_build_object('policyDay',policy_day,
      'opensAt',floor(extract(epoch from window_start_at)*1000)::bigint,
      'closesAt',floor(extract(epoch from window_end_at)*1000)::bigint)))
from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s108(61);
set local role provena_worker;
insert into resume_results select 'enqueue-configure',to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s108(203),pg_temp.s108(91),
  'provider_campaign_transition',(select (value->>'transition_id')::uuid from resume_results where name='authorization'),
  'configure_day',pg_temp.s108_sha('configure'),3) enqueued;
insert into resume_results select 'claim-203',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s108(203),pg_temp.s108(403),pg_temp.s108(503),120) claimed;
select is(pg_temp.settle_resume(203,(select value from resume_results where name='readback'))->>'projection','current',
  'exact current-day configuration readback advances Resume');
select is(pg_temp.load_resume(204)->>'operation','activate','inactive configured Resume advances to activation');
insert into resume_results select 'enqueue-activate',to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s108(204),pg_temp.s108(91),
  'provider_campaign_transition',pg_temp.s108(103),'activate',pg_temp.s108_sha('activate'),3) enqueued;
insert into resume_results select 'claim-204',to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s108(204),pg_temp.s108(404),pg_temp.s108(504),120) claimed;

-- Production read boundary: activation must finish both immutable subjects.
set local role provena_migrator;
create function pg_temp.day_projection() returns jsonb language sql as $fn$
  select private.load_campaign_sending_state(pg_temp.s108(11),pg_temp.s108(1),pg_temp.s108(31));
$fn$;
grant execute on function pg_temp.day_projection() to provena_web;
set local role provena_web;
select is(pg_temp.day_projection()#>>'{providerCampaigns,0,currentEvidence,authorizationWindow}','false',
  'configured but not activated day does not claim completed authorization');
set local role provena_migrator;
savepoint before_final_activation;
set local role provena_worker;
select is(pg_temp.settle_resume(204,(select value from resume_results where name='readback'))->>'projection','current',
  'actual claimed Resume activation settles current');
set local role provena_migrator;
select is((select state from app.provider_campaign_transitions where id=pg_temp.s108(103)),'done',
  'activation finishes its original Resume subject');
select is((select state from app.provider_campaign_transitions where id=(
  select (value->>'transition_id')::uuid from resume_results where name='authorization')),'done',
  'activation also finishes the exact configured-day subject');
select is((select step from app.provider_campaign_transitions where id=(
  select (value->>'transition_id')::uuid from resume_results where name='authorization')),'configure_day',
  'configured-day immutable historical step is never rewritten to activate');
set local role provena_web;
select is(pg_temp.day_projection()#>>'{providerCampaigns,0,currentEvidence,authorizationWindow}','true',
  'the actual Member reader confirms a live current authorization after Resume');
set local role provena_migrator;
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'replaying exact completion is an idempotent no-op');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s108(61)),4,
  'authorization completion never changes measured send accounting');

-- Model the precise pre-upgrade history by temporarily omitting only the new
-- hook in this rollback transaction, then run the same finalizer as migration repair.
rollback to before_final_activation;
do $test$
declare definition text; needle text;
begin
  definition:=pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure);
  needle:=$old$  if q.operation='activate' and p_resolution='confirmed' and projection_value='current' then
    perform private.complete_confirmed_sending_day_authorization(q.id);
  end if;
$old$;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Historical fixture requires exact completion hook'; end if;
  execute replace(definition,needle,'');
end $test$;
set local role provena_worker;
select is(pg_temp.settle_resume(204,(select value from resume_results where name='readback'))->>'projection','current',
  'legacy settlement fixture records genuine final activate receipt without lifecycle repair');
set local role provena_migrator;
select is((select state from app.provider_campaign_transitions where id=(
  select (value->>'transition_id')::uuid from resume_results where name='authorization')),'pending',
  'pre-upgrade confirmed activation leaves its configured-day subject pending');
set local role provena_web;
select is(pg_temp.day_projection()#>>'{providerCampaigns,0,currentEvidence,authorizationWindow}','false',
  'pre-upgrade history reproduces the actual Live-zero read mismatch');
set local role provena_migrator;
savepoint legacy_completed;
update app.provider_campaigns set desired_generation=desired_generation+1 where id=pg_temp.s108(91);
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'a superseded activation cannot finalize a newer generation');
rollback to legacy_completed;
update app.provider_campaign_transitions set state='failed',failure_code='synthetic_refusal',settled_at=now() where id=(
  select (value->>'transition_id')::uuid from resume_results where name='authorization');
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'repair cannot reopen a failed configured-day decision');
rollback to legacy_completed;
update app.mailbox_send_ledger set window_end_at=clock_timestamp()-interval '1 minute'
where sending_inbox_id=pg_temp.s108(61);
update app.provider_campaigns set confirmed_window_end_at=(
  select window_end_at from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s108(61))
where id=pg_temp.s108(91);
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'an expired matching window cannot be repaired as current');
rollback to legacy_completed;
update app.provider_campaign_control_requests set settled_effect_token=pg_temp.s108(599) where id=pg_temp.s108(203);
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'missing exact configure effect receipt identity fails closed');
rollback to legacy_completed;
update app.provider_connections set status='disconnected' where id=pg_temp.s108(41);
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'disconnected provider state cannot acquire current completion evidence');
rollback to legacy_completed;
update app.mailbox_send_ledger set total_allowance=total_allowance+1 where sending_inbox_id=pg_temp.s108(61);
update app.provider_campaigns set confirmed_daily_limit=confirmed_daily_limit+1 where id=pg_temp.s108(91);
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'matching mutable ledger and provider limits cannot borrow a differently configured immutable receipt');
rollback to legacy_completed;
update app.provider_object_mappings set deleted_at=now() where id=pg_temp.s108(81);
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'a deleted provider mapping cannot repair current authorization evidence');
rollback to legacy_completed;
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),true,
  'exact existing configured-and-activated receipts repair lifecycle without a provider call');
set local role provena_web;
select is(pg_temp.day_projection()#>>'{providerCampaigns,0,currentEvidence,authorizationWindow}','true',
  'repaired existing history is visible through the unchanged protected reader');
set local role provena_migrator;
select is(private.complete_confirmed_sending_day_authorization(pg_temp.s108(204)),false,
  'historical repair is replay-safe');
select is((select count(*)::integer from (values('public'),('provena_web'),('provena_worker'),
  ('provena_backup'),('provena_release_operator')) caller(name)
  where has_function_privilege(caller.name,'private.complete_confirmed_sending_day_authorization(uuid)','EXECUTE')),0,
  'runtime callers cannot directly manufacture day completion');
select * from finish();
rollback;
