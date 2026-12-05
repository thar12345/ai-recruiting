-- Only a mapped Instantly status readback records the desired generation it saw,
-- and the v3 sending-state read reports whether that readback is current.
begin;
select plan(20);
select set_config('TimeZone',case when extract(hour from clock_timestamp() at time zone 'UTC') between 6 and 17 then 'UTC' else 'Etc/GMT-12' end,true);
grant provena_web, provena_worker to postgres with inherit false, set true;

select ok(exists (select 1 from app.schema_revisions
    where revision = '20261205044104' and minimum_runtime_revision = '20261130133859'
      and release_sha is null),
  'the readback change keeps the serving runtime floor');
select has_column('app', 'provider_campaigns', 'status_readback_generation',
  'provider campaigns record the generation of their last mapped status readback');
select has_function('private', 'load_campaign_sending_state_v3', array['uuid','uuid','uuid'],
  'sending progress has a versioned read with readback evidence');
select ok(pg_catalog.has_function_privilege('provena_web',
    'private.load_campaign_sending_state_v3(uuid,uuid,uuid)', 'EXECUTE'),
  'the web runtime may read readback evidence');
select ok(not exists (select 1 from pg_catalog.unnest(array['anon','authenticated','service_role',
      'authenticator','supabase_auth_admin','provena_worker','provena_backup','provena_release_operator']) as runtime
    where pg_catalog.has_function_privilege(runtime,
      'private.load_campaign_sending_state_v3(uuid,uuid,uuid)', 'EXECUTE')),
  'no other role may read readback evidence');

create function pg_temp.s411(n integer) returns uuid language sql immutable as $fn$
  select ('41100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s411(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s411(2),pg_temp.s411(1),'s411@example.test','S411 Operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s411(3),'S411 Company','s411-company',current_setting('TimeZone'),pg_temp.s411(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s411(4),pg_temp.s411(3),'S411 Role','active',current_setting('TimeZone'),pg_temp.s411(2));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
  status,config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s411(5),'instantly','global','global','Synthetic','connected','{}','{}',
   (current_date+time '00:00')::timestamptz,pg_temp.s411(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provider_connection_id,created_by_member_id) values
  (pg_temp.s411(6),pg_temp.s411(3),pg_temp.s411(4),'s411.example'::extensions.citext,
   'warming','2026-08-01T00:00:00Z',pg_temp.s411(5),pg_temp.s411(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,provider_connection_id,
  warmup_started_at) values
  (pg_temp.s411(7),pg_temp.s411(6),pg_temp.s411(3),'sender',
   'sender@s411.example'::extensions.citext,'Synthetic','Sender','Recruiter',
   'ready',true,pg_temp.s411(5),'2026-08-02T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id,status) values
  (pg_temp.s411(8),pg_temp.s411(3),pg_temp.s411(4),pg_temp.s411(2),'draft');
insert into app.campaign_versions(id,campaign_id,company_id,version_number,
  schema_version,created_by_member_id,origin,content_hash) values
  (pg_temp.s411(9),pg_temp.s411(8),pg_temp.s411(3),1,1,pg_temp.s411(2),
   'cpl_edited',repeat('a',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s411(10),pg_temp.s411(9),1,0,'Hello','<p>Hello</p>','[]');
update app.campaigns set current_version_id=pg_temp.s411(9),
  launched_version_id=pg_temp.s411(9),client_reviewed_version_id=pg_temp.s411(9),
  client_reviewed_by_member_id=pg_temp.s411(2),client_reviewed_at='2026-09-10T08:00:00Z',
  status='launched',launched_at='2026-09-10T08:30:00Z'
where id=pg_temp.s411(8);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s411(12),pg_temp.s411(5),'campaign','provider_campaign',pg_temp.s411(13),
   'provider-campaign-411','{}','2026-09-10T08:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,
  desired_generation,observed_generation,observed_state) values
  (pg_temp.s411(13),pg_temp.s411(8),pg_temp.s411(4),pg_temp.s411(3),pg_temp.s411(7),
   pg_temp.s411(5),pg_temp.s411(12),'live','active',1,1,'active');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count,released_count,projected_followup_count) values
  (pg_temp.s411(3),pg_temp.s411(7),current_date,
   jsonb_set('{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":0,"windowEndMinute":1439},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb,'{dayPolicy,timeZone}',to_jsonb(current_setting('TimeZone'))),
   current_setting('TimeZone'),(current_date+time '00:00')::timestamptz,(current_date+time '23:59')::timestamptz,10,1,0,0,0);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
  role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
  ledger_day,settled_at) values
  (pg_temp.s411(14),pg_temp.s411(13),pg_temp.s411(8),pg_temp.s411(4),pg_temp.s411(3),
   'authorize_day','verify_day','done',1,repeat('b',64),'{}',current_date,
   '2026-09-10T08:30:00Z');
update app.provider_campaigns set authorized_ledger_day=current_date,
  authorized_transition_id=pg_temp.s411(14),authorization_state='confirmed',
  confirmed_daily_limit=10,confirmed_window_start_at=(current_date+time '00:00')::timestamptz,
  confirmed_window_end_at=(current_date+time '23:59')::timestamptz,
  authorization_confirmed_at='2026-09-10T08:30:00Z'
where id=pg_temp.s411(13);
reset role;

-- Each scenario runs the worker's recovery door inside a rolled-back
-- subtransaction and reports (readback generation, desired generation,
-- observed state), so scenarios never see each other's writes.
create function pg_temp.readback_case(outcome text, status text, daily_limit integer)
returns text language plpgsql as $case$
declare result_value text;
begin
 begin
  set local role provena_worker;
  perform private.record_provider_campaign_recovery(
   pg_temp.s411(13),outcome,'provider-campaign-411',
   case when outcome='observed' then status end,
   case when outcome='observed' then daily_limit end,
   case when outcome='observed' then 30 end,
   case when outcome='observed' then current_date end,
   case when outcome='observed' then current_setting('TimeZone') end,
   case when outcome='observed' then '00:00' end,
   case when outcome='observed' then '23:59' end,
   clock_timestamp(),pg_temp.s411(30));
  reset role;
  select coalesce(status_readback_generation::text,'null')||'/'||desired_generation::text
    ||'/'||coalesce(observed_state,'null')
  into result_value from app.provider_campaigns where id=pg_temp.s411(13);
  raise exception using errcode='PT411',message='rollback synthetic scenario';
 exception when sqlstate 'PT411' then null;
 end;
 return result_value;
end
$case$;

select is((select status_readback_generation from app.provider_campaigns where id=pg_temp.s411(13)),
  null::bigint, 'a campaign never read back has no readback generation');
select is(pg_temp.readback_case('observed','paused',10),'1/1/paused',
  'a mapped Paused readback records the current desired generation');
select is(pg_temp.readback_case('observed','completed',10),'1/1/active',
  'a mapped Completed readback records the current desired generation');
select is(pg_temp.readback_case('unavailable',null,null),'null/1/active',
  'a failed read records no readback generation');
select is(pg_temp.readback_case('observed','unknown',10),'null/1/active',
  'an unmapped status records no readback generation');
select is(pg_temp.readback_case('missing',null,null),'null/2/missing',
  'a missing campaign records no readback generation');
select is(pg_temp.readback_case('observed','completed',9),'2/2/stopped',
  'a Completed readback that queues a drift Pause is current at the new generation');
select is(pg_temp.readback_case('observed','paused',9),'2/2/paused',
  'a Paused readback that settles drift is current at the new generation');
select is(pg_temp.readback_case('observed','unknown',9),'null/2/active',
  'an unmapped status that queues a drift Pause stays unproven at the new generation');

-- The v3 read compares the recorded readback generation with the projected
-- desired generation of an archived campaign.
set local role provena_migrator;
update app.campaigns set status='archived',archived_at=clock_timestamp() where id=pg_temp.s411(8);
update app.provider_campaigns set desired_state='paused',desired_generation=2,
  observed_state='stopped',status_readback_generation=1
where id=pg_temp.s411(13);
reset role;

set local role provena_web;
select is(private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    #>> '{providerCampaigns,0,currentEvidence,statusReadback}',
  'false', 'a readback from before the newest intent is not current evidence');
select is(private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    ->> 'campaignStatus',
  'archived', 'the v3 read keeps the v2 projection');
select ok(not ((private.load_campaign_sending_state_v2(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    #> '{providerCampaigns,0,currentEvidence}') ? 'statusReadback'),
  'the v2 read keeps its shape for older web builds');
reset role;

set local role provena_migrator;
update app.provider_campaigns set status_readback_generation=2 where id=pg_temp.s411(13);
reset role;
set local role provena_web;
select is(private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    #>> '{providerCampaigns,0,currentEvidence,statusReadback}',
  'true', 'a readback recorded at the current desired generation is current evidence');
select is((private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    #> '{providerCampaigns,0}') - 'currentEvidence',
  (private.load_campaign_sending_state_v2(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    #> '{providerCampaigns,0}') - 'currentEvidence',
  'v3 adds readback evidence without changing any other provider field');
select is(private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(9),pg_temp.s411(4)),
  '{"outcome":"role_not_found"}'::jsonb, 'an actor mismatch reads nothing');
reset role;

select * from finish();
rollback;
