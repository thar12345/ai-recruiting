-- Only a mapped Instantly status readback records the desired generation it saw,
-- and the v3 sending-state read reports whether that readback is current.
begin;
select plan(47);
select set_config('TimeZone',case when extract(hour from clock_timestamp() at time zone 'UTC') between 6 and 17 then 'UTC' else 'Etc/GMT-12' end,true);
grant provena_web, provena_worker to postgres with inherit false, set true;

select ok(exists (select 1 from app.schema_revisions
    where revision = '20261210010227' and minimum_runtime_revision = '20261130133859'
      and release_sha is null),
  'the readback change keeps the serving runtime floor');
select has_column('app', 'provider_campaigns', 'status_readback_generation',
  'provider campaigns record the generation of their last mapped status readback');
select has_column('app', 'provider_campaigns', 'last_status_read_at',
  'provider campaigns record when Instantly last reported a mapped status');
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
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,provider_connection_id,
  warmup_started_at) values
  (pg_temp.s411(15),pg_temp.s411(6),pg_temp.s411(3),'standby',
   'standby@s411.example'::extensions.citext,'Synthetic','Standby','Recruiter',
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
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s411(16),pg_temp.s411(5),'campaign','provider_campaign',pg_temp.s411(17),
   'provider-campaign-411-standby','{}','2026-09-10T08:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,
  desired_generation,observed_generation,observed_state) values
  (pg_temp.s411(17),pg_temp.s411(8),pg_temp.s411(4),pg_temp.s411(3),pg_temp.s411(15),
   pg_temp.s411(5),pg_temp.s411(16),'live','active',1,1,'active');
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

-- Each scenario runs a sequence of worker recovery reads inside a rolled-back
-- subtransaction, so scenarios never see each other's writes. A step is an
-- Instantly status, 'unavailable', 'missing', or 'intent' (a newer pause intent
-- recorded between two reads, as a drift Pause or a Member's pause records one;
-- archiving a Role records none). The result is
-- last read generation/readback generation/desired generation/observed state/
-- open drift Pauses.
create function pg_temp.reads_case(steps text[], daily_limit integer)
returns text language plpgsql as $case$
declare result_value text; step text; outcome text;
begin
 begin
  foreach step in array steps loop
   if step = 'intent' then
    set local role provena_migrator;
    update app.provider_campaigns set desired_state='paused',
      desired_generation=desired_generation+1
    where id=pg_temp.s411(13);
    continue;
   end if;
   outcome := case when step in ('unavailable','missing') then step else 'observed' end;
   set local role provena_worker;
   perform private.record_provider_campaign_recovery(
    pg_temp.s411(13),outcome,'provider-campaign-411',
    case when outcome='observed' then step end,
    case when outcome='observed' then daily_limit end,
    case when outcome='observed' then 30 end,
    case when outcome='observed' then current_date end,
    case when outcome='observed' then current_setting('TimeZone') end,
    case when outcome='observed' then '00:00' end,
    case when outcome='observed' then '23:59' end,
    clock_timestamp(),pg_temp.s411(30));
  end loop;
  reset role;
  select coalesce(campaign.last_status_read_generation::text,'null')||'/'
    ||coalesce(campaign.status_readback_generation::text,'null')||'/'
    ||campaign.desired_generation::text||'/'||coalesce(campaign.observed_state,'null')
    ||'/'||(select count(*) from app.provider_campaign_transitions transition
      where transition.provider_campaign_id=campaign.id and transition.kind='pause'
        and transition.state='pending'
        and transition.inputs_json->>'recoveryReason'='authorization_drift')::text
  into result_value from app.provider_campaigns campaign where campaign.id=pg_temp.s411(13);
  raise exception using errcode='PT411',message='rollback synthetic scenario';
 exception when sqlstate 'PT411' then null;
 end;
 return result_value;
end
$case$;

select is((select array[last_status_read_generation,status_readback_generation]
    from app.provider_campaigns where id=pg_temp.s411(13)),
  array[null,null]::bigint[], 'a campaign never read back has no read generations');
select is(pg_temp.reads_case(array['paused'],10),'1/null/1/paused/0',
  'a first mapped Paused read records its generation but is not yet current evidence');
select is(pg_temp.reads_case(array['completed'],10),'1/null/1/active/0',
  'a first mapped Completed read records its generation but is not yet current evidence');
select is(pg_temp.reads_case(array['unavailable'],null),'null/null/1/active/0',
  'a failed read records no read generation');
select is(pg_temp.reads_case(array['unknown'],10),'null/null/1/active/0',
  'an unmapped status records no read generation');
select is(pg_temp.reads_case(array['missing'],null),'null/null/2/missing/0',
  'a missing campaign records no read generation');
select is(pg_temp.reads_case(array['completed'],9),'2/null/2/stopped/1',
  'a Completed read that queues a drift Pause records the new generation without proving it');
select is(pg_temp.reads_case(array['paused'],9),'2/null/2/paused/0',
  'a Paused read that settles drift records the new generation without proving it');
select is(pg_temp.reads_case(array['unknown'],9),'null/null/2/active/1',
  'an unmapped status that queues a drift Pause records no read generation');
select is(pg_temp.reads_case(array['paused','paused'],10),'1/1/1/paused/0',
  'a second mapped read at the same generation is current evidence');
select is(pg_temp.reads_case(array['paused','unavailable','paused'],10),'1/1/1/paused/0',
  'a failed read between two mapped reads does not reset the evidence');
select is(pg_temp.reads_case(array['paused','intent','paused'],10),'2/null/2/paused/0',
  'a read recorded after a newer intent, and possibly fetched before it, is not current evidence');
select is(pg_temp.reads_case(array['paused','intent','paused','paused'],10),'2/2/2/paused/0',
  'the next read after a newer intent is current evidence at its generation');
-- An archived Completed campaign keeps reading Completed while the drift Pause
-- it queued stays open. Recovery treats the repeat as an observation of that
-- Pause's generation, so no new Pause is queued and the repeat is current.
select is(pg_temp.reads_case(array['completed','completed'],9),'2/2/2/stopped/1',
  'a repeat Completed read while the drift Pause is open is current at its generation');
select is(pg_temp.reads_case(array['completed','completed','unknown'],9),'null/null/2/stopped/1',
  'an unmapped status after current evidence clears it');

-- Each step runs at its own age before one anchor time, then the stored read
-- times and the v3 flag are read at the anchor. Failed and unmapped reads move
-- last_reconciled_at but never the read time, so a readback ages out.
create function pg_temp.timed_case(steps text[], ages interval[], daily_limit integer)
returns jsonb language plpgsql as $case$
declare result_value jsonb; v3 jsonb; i integer; outcome text;
  anchor timestamptz := pg_catalog.clock_timestamp();
begin
 begin
  for i in 1..pg_catalog.array_length(steps, 1) loop
   outcome := case when steps[i] in ('unavailable','missing') then steps[i] else 'observed' end;
   set local role provena_worker;
   perform private.record_provider_campaign_recovery(
    pg_temp.s411(13),outcome,'provider-campaign-411',
    case when outcome='observed' then steps[i] end,
    case when outcome='observed' then daily_limit end,
    case when outcome='observed' then 30 end,
    case when outcome='observed' then current_date end,
    case when outcome='observed' then current_setting('TimeZone') end,
    case when outcome='observed' then '00:00' end,
    case when outcome='observed' then '23:59' end,
    anchor - ages[i],pg_temp.s411(30));
  end loop;
  reset role;
  set local role provena_web;
  v3 := private.load_campaign_sending_state_v3(
    pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4));
  reset role;
  select pg_catalog.jsonb_build_object(
      'read', (anchor - campaign.last_status_read_at)::text,
      'reconciled', (anchor - campaign.last_reconciled_at)::text,
      'statusReadback', item.value #> '{currentEvidence,statusReadback}',
      'readAtShown', (item.value ->> 'lastStatusReadAt')::timestamptz
        is not distinct from campaign.last_status_read_at)
  into result_value
  from pg_catalog.jsonb_array_elements(v3 -> 'providerCampaigns') item
  join app.provider_campaigns campaign on campaign.id::text = item.value ->> 'id'
  where campaign.id = pg_temp.s411(13);
  raise exception using errcode='PT411',message='rollback synthetic scenario';
 exception when sqlstate 'PT411' then null;
 end;
 return result_value;
end
$case$;

select is(pg_temp.timed_case(array['paused','paused','unavailable'],
    array[interval '10 minutes',interval '5 minutes',interval '0'],10),
  '{"read":"00:05:00","reconciled":"00:00:00","statusReadback":true,"readAtShown":true}'::jsonb,
  'a failed read after current evidence moves last_reconciled_at but not the read time');
select is(pg_temp.timed_case(array['paused','paused','unavailable','unavailable'],
    array[interval '2 hours',interval '115 minutes',interval '30 minutes',interval '0'],10),
  '{"read":"01:55:00","reconciled":"00:00:00","statusReadback":false,"readAtShown":true}'::jsonb,
  'a confirmed readback followed only by failed reads stops counting after an hour');
select is(pg_temp.timed_case(array['paused','paused','unknown'],
    array[interval '10 minutes',interval '5 minutes',interval '0'],10),
  '{"read":"00:05:00","reconciled":"00:00:00","statusReadback":false,"readAtShown":true}'::jsonb,
  'an unmapped status keeps the last mapped read time and clears the evidence');
select is(pg_temp.timed_case(array['paused','paused','paused'],
    array[interval '2 hours',interval '115 minutes',interval '0'],10),
  '{"read":"00:00:00","reconciled":"00:00:00","statusReadback":true,"readAtShown":true}'::jsonb,
  'the next mapped read restores lapsed evidence at the same generation');
select is(pg_temp.timed_case(array['completed'],array[interval '0'],9),
  '{"read":"00:00:00","reconciled":"00:00:00","statusReadback":false,"readAtShown":true}'::jsonb,
  'a read that queues a drift Pause records its read time without proving it');
select is(pg_temp.timed_case(array['paused'],array[interval '0'],9),
  '{"read":"00:00:00","reconciled":"00:00:00","statusReadback":false,"readAtShown":true}'::jsonb,
  'a Paused read that settles drift records its read time without proving it');

-- A worker clock running ahead must not stretch the hour a read counts for, so
-- the stored read time is capped at the database clock on every recording path.
create function pg_temp.future_read_case(steps text[], daily_limit integer)
returns text language plpgsql as $case$
declare result_value text; v3 jsonb; i integer;
  anchor timestamptz := pg_catalog.clock_timestamp();
begin
 begin
  for i in 1..pg_catalog.array_length(steps, 1) loop
   set local role provena_worker;
   perform private.record_provider_campaign_recovery(
    pg_temp.s411(13),'observed','provider-campaign-411',steps[i],daily_limit,30,
    current_date,current_setting('TimeZone'),'00:00','23:59',
    anchor + interval '2 hours',pg_temp.s411(30));
  end loop;
  reset role;
  set local role provena_web;
  v3 := private.load_campaign_sending_state_v3(
    pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4));
  reset role;
  select pg_catalog.format('%s/%s',
      campaign.last_status_read_at between anchor and pg_catalog.clock_timestamp(),
      item.value #> '{currentEvidence,statusReadback}')
  into result_value
  from pg_catalog.jsonb_array_elements(v3 -> 'providerCampaigns') item
  join app.provider_campaigns campaign on campaign.id::text = item.value ->> 'id'
  where campaign.id = pg_temp.s411(13);
  raise exception using errcode='PT411',message='rollback synthetic scenario';
 exception when sqlstate 'PT411' then null;
 end;
 return result_value;
end
$case$;

select is(pg_temp.future_read_case(array['paused','paused'],10),'t/true',
  'a read dated ahead of the database clock is stored at the database clock');
select is(pg_temp.future_read_case(array['completed'],9),'t/false',
  'a future-dated read that queues a drift Pause is stored at the database clock');
select is(pg_temp.future_read_case(array['paused'],9),'t/false',
  'a future-dated Paused read that settles drift is stored at the database clock');

-- The v3 read compares the recorded readback generation with the projected
-- desired generation of an archived campaign.
set local role provena_migrator;
update app.campaigns set status='archived',archived_at=clock_timestamp() where id=pg_temp.s411(8);
update app.provider_campaigns set desired_state='paused',desired_generation=2,
  observed_state='stopped',status_readback_generation=1,
  last_status_read_at=pg_catalog.clock_timestamp()
where id=pg_temp.s411(13);
reset role;

-- A recovery readback that commits while v3 runs must not pair its fresh
-- generation with the older observation v2 projected. The stand-in v2 returns
-- the real projection, then records an Active readback at the current
-- generation, as a concurrent recovery commit would. Renaming the real v2
-- invalidates any plan v3 cached earlier in this session, and the case reports
-- the generation the stand-in wrote, so it cannot pass with the real v2.
create function pg_temp.race_case() returns jsonb language plpgsql as $case$
declare result_value jsonb; standin_generation bigint;
begin
 begin
  set local role provena_migrator;
  alter function private.load_campaign_sending_state_v2(uuid,uuid,uuid)
    rename to load_campaign_sending_state_v2_s411;
  create function private.load_campaign_sending_state_v2(
    p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
  returns jsonb language plpgsql security definer set search_path = '' as $standin$
  declare projection jsonb;
  begin
    projection := private.load_campaign_sending_state_v2_s411(
      p_actor_member_id, p_actor_auth_user_id, p_role_id);
    update app.provider_campaigns
    set status_readback_generation = desired_generation, observed_state = 'active'
    where id = '41100000-0000-4000-8000-000000000013';
    return projection;
  end
  $standin$;
  reset role;
  set local role provena_web;
  result_value := private.load_campaign_sending_state_v3(
    pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4)) #> '{providerCampaigns,0}';
  reset role;
  select status_readback_generation into standin_generation
  from app.provider_campaigns where id = pg_temp.s411(13);
  result_value := result_value || pg_catalog.jsonb_build_object('standinGeneration', standin_generation);
  raise exception using errcode='PT411',message='rollback synthetic race';
 exception when sqlstate 'PT411' then null;
 end;
 return result_value;
end
$case$;
create temporary table race_result as select pg_temp.race_case() as provider;
select is((select provider->>'standinGeneration' from race_result),'2',
  'the stand-in v2 ran inside v3 and recorded a readback at the current generation');
select is((select provider->>'observedState' from race_result),'stopped',
  'the race case pairs v3 with the observation projected before the concurrent readback');
select is((select provider#>>'{currentEvidence,statusReadback}' from race_result),'false',
  'a readback committed after the generations are read cannot confirm the older observation');
select ok(pg_catalog.to_regprocedure('private.load_campaign_sending_state_v2_s411(uuid,uuid,uuid)') is null
    and (select status_readback_generation from app.provider_campaigns where id=pg_temp.s411(13)) = 1,
  'the race stand-in and its write roll back');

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
    #> '{providerCampaigns,0}') - 'currentEvidence' - 'lastStatusReadAt',
  (private.load_campaign_sending_state_v2(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    #> '{providerCampaigns,0}') - 'currentEvidence',
  'v3 adds readback evidence without changing any other provider field');
select is(private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(9),pg_temp.s411(4)),
  '{"outcome":"role_not_found"}'::jsonb, 'an actor mismatch reads nothing');
reset role;

-- A confirmed readback counts for an hour from its newest mapped read. The age is
-- set from the transaction timestamp v3 measures against, so it holds however
-- long this file's transaction has run.
create function pg_temp.readback_at(age interval) returns text language plpgsql as $case$
declare result_value text;
begin
 begin
  set local role provena_migrator;
  update app.provider_campaigns
  set last_status_read_at = pg_catalog.transaction_timestamp() - age
  where id = pg_temp.s411(13);
  reset role;
  set local role provena_web;
  select item.value #>> '{currentEvidence,statusReadback}' into result_value
  from pg_catalog.jsonb_array_elements(private.load_campaign_sending_state_v3(
    pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4)) -> 'providerCampaigns') item
  where item.value ->> 'id' = pg_temp.s411(13)::text;
  reset role;
  raise exception using errcode='PT411',message='rollback synthetic scenario';
 exception when sqlstate 'PT411' then null;
 end;
 return result_value;
end
$case$;
select is(pg_temp.readback_at(interval '59 minutes'),'true',
  'a current readback whose newest read is under an hour old is current evidence');
select is(pg_temp.readback_at(interval '61 minutes'),'false',
  'a current readback whose newest read is over an hour old is not current evidence');

-- The hour is measured at the transaction timestamp the projection reports as
-- observedAt, so a page can compute the lapse from the read alone. Any later
-- clock would already count this boundary read as over an hour old.
create function pg_temp.readback_at_observed_boundary() returns text language plpgsql as $case$
declare result_value text;
begin
 begin
  set local role provena_migrator;
  update app.provider_campaigns
  set last_status_read_at = pg_catalog.transaction_timestamp() - interval '1 hour'
  where id = pg_temp.s411(13);
  reset role;
  set local role provena_web;
  select pg_catalog.format('%s/%s', item.value #>> '{currentEvidence,statusReadback}',
      (state.value ->> 'observedAt')::timestamptz
        - (item.value ->> 'lastStatusReadAt')::timestamptz)
  into result_value
  from (select private.load_campaign_sending_state_v3(
      pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4)) as value) state
  cross join pg_catalog.jsonb_array_elements(state.value -> 'providerCampaigns') item
  where item.value ->> 'id' = pg_temp.s411(13)::text;
  reset role;
  raise exception using errcode='PT411',message='rollback synthetic scenario';
 exception when sqlstate 'PT411' then null;
 end;
 return result_value;
end
$case$;
select is(pg_temp.readback_at_observed_boundary(),'true/01:00:00',
  'a read exactly an hour before observedAt is still current evidence');
set local role provena_migrator;
update app.provider_campaigns set last_status_read_at=null where id=pg_temp.s411(13);
reset role;
set local role provena_web;
select is(private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4))
    #> '{providerCampaigns}' @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', pg_temp.s411(13), 'lastStatusReadAt', null,
      'currentEvidence', pg_catalog.jsonb_build_object('statusReadback', false))),
  true, 'a readback generation without a read time is not current evidence');
reset role;

-- Each provider campaign carries its own readback evidence.
set local role provena_migrator;
update app.provider_campaigns set status_readback_generation=1,
  last_status_read_at=pg_catalog.clock_timestamp() where id=pg_temp.s411(13);
update app.provider_campaigns set desired_state='paused',desired_generation=3,
  observed_state='paused',status_readback_generation=3,
  last_status_read_at=pg_catalog.clock_timestamp()
where id=pg_temp.s411(17);
reset role;
set local role provena_web;
create temporary table multi_result as select
  private.load_campaign_sending_state_v3(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4)) as v3,
  private.load_campaign_sending_state_v2(pg_temp.s411(2),pg_temp.s411(1),pg_temp.s411(4)) as v2;
reset role;
select is((select item#>>'{currentEvidence,statusReadback}' from multi_result,
    pg_catalog.jsonb_array_elements(v3->'providerCampaigns') item
    where item->>'id' = pg_temp.s411(13)::text),
  'false', 'a mailbox read back before its newest intent stays unproven beside a current one');
select is((select item#>>'{currentEvidence,statusReadback}' from multi_result,
    pg_catalog.jsonb_array_elements(v3->'providerCampaigns') item
    where item->>'id' = pg_temp.s411(17)::text),
  'true', 'a mailbox read back at its desired generation is current beside a stale one');
select is((select pg_catalog.jsonb_agg((item.value #- '{currentEvidence,statusReadback}')
      - 'lastStatusReadAt' order by item.position) from multi_result,
    pg_catalog.jsonb_array_elements(v3->'providerCampaigns') with ordinality as item(value, position)),
  (select v2->'providerCampaigns' from multi_result),
  'v3 keeps every provider campaign, in v2 order, with only the readback flag and read time added');

select * from finish();
rollback;
