-- Pending day configuration must survive exact paused provider readback.
begin;
select plan(25);
select set_config('TimeZone',case when extract(hour from clock_timestamp() at time zone 'UTC') between 6 and 17 then 'UTC' else 'Etc/GMT-12' end,true);
grant provena_web, provena_worker, provena_backup to postgres
  with inherit false, set true;

create function pg_temp.s241(n integer) returns uuid language sql immutable as $fn$
  select ('24100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s241(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s241(2),pg_temp.s241(1),'s67@example.test','S67 Operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s241(3),'S67 Company','s67-company',current_setting('TimeZone'),pg_temp.s241(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s241(4),pg_temp.s241(3),'S67 Role','active',current_setting('TimeZone'),pg_temp.s241(2));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
  status,config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s241(5),'instantly','global','global','Synthetic','connected','{}','{}',
   ((current_date - 1)+time '00:00')::timestamptz,pg_temp.s241(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provider_connection_id,created_by_member_id) values
  (pg_temp.s241(6),pg_temp.s241(3),pg_temp.s241(4),'s67.example'::extensions.citext,
   'warming','2026-08-01T00:00:00Z',pg_temp.s241(5),pg_temp.s241(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,provider_connection_id,
  warmup_started_at) values
  (pg_temp.s241(7),pg_temp.s241(6),pg_temp.s241(3),'sender',
   'sender@s67.example'::extensions.citext,'Synthetic','Sender','Recruiter',
   'ready',true,pg_temp.s241(5),'2026-08-02T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id,status) values
  (pg_temp.s241(8),pg_temp.s241(3),pg_temp.s241(4),pg_temp.s241(2),'draft');
insert into app.campaign_versions(id,campaign_id,company_id,version_number,
  schema_version,created_by_member_id,origin,content_hash) values
  (pg_temp.s241(9),pg_temp.s241(8),pg_temp.s241(3),1,1,pg_temp.s241(2),
   'cpl_edited',repeat('a',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s241(10),pg_temp.s241(9),1,0,'Hello','<p>Hello</p>','[]'),
  (pg_temp.s241(11),pg_temp.s241(9),2,3,null,'<p>Again</p>','[]');
update app.campaigns set current_version_id=pg_temp.s241(9),
  launched_version_id=pg_temp.s241(9),client_reviewed_version_id=pg_temp.s241(9),
  client_reviewed_by_member_id=pg_temp.s241(2),client_reviewed_at='2026-09-10T08:00:00Z',
  status='launched',launched_at='2026-09-10T08:30:00Z'
where id=pg_temp.s241(8);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s241(12),pg_temp.s241(5),'campaign','provider_campaign',pg_temp.s241(13),
   'provider-campaign-67','{}','2026-09-10T08:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,
  desired_generation,observed_generation,observed_state) values
  (pg_temp.s241(13),pg_temp.s241(8),pg_temp.s241(4),pg_temp.s241(3),pg_temp.s241(7),
   pg_temp.s241(5),pg_temp.s241(12),'live','active',1,1,'active');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count,released_count,projected_followup_count) values
  (pg_temp.s241(3),pg_temp.s241(7),(current_date - 1),
   jsonb_set('{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5,6,7],"windowStartMinute":0,"windowEndMinute":1439},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb,'{dayPolicy,timeZone}',to_jsonb(current_setting('TimeZone'))),
   current_setting('TimeZone'),((current_date - 1)+time '00:00')::timestamptz,((current_date - 1)+time '23:59')::timestamptz,10,1,0,0,0);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
  role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
  ledger_day,settled_at) values
  (pg_temp.s241(14),pg_temp.s241(13),pg_temp.s241(8),pg_temp.s241(4),pg_temp.s241(3),
   'authorize_day','verify_day','done',1,repeat('b',64),'{}',(current_date - 1),
   '2026-09-10T08:30:00Z');
update app.provider_campaigns set authorized_ledger_day=(current_date - 1),
  authorized_transition_id=pg_temp.s241(14),authorization_state='confirmed',
  confirmed_daily_limit=10,confirmed_window_start_at=((current_date - 1)+time '00:00')::timestamptz,
  confirmed_window_end_at=((current_date - 1)+time '23:59')::timestamptz,
  authorization_confirmed_at='2026-09-10T08:30:00Z'
where id=pg_temp.s241(13);

insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
 policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
 ramp_day,sent_count,released_count,projected_followup_count)
select company_id,sending_inbox_id,current_date,policy_snapshot_json,send_time_zone,
 window_start_at+interval '1 day',window_end_at+interval '1 day',total_allowance,
 ramp_day,sent_count,released_count,projected_followup_count
from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s241(7);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
 role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,ledger_day)
values(pg_temp.s241(80),pg_temp.s241(13),pg_temp.s241(8),pg_temp.s241(4),pg_temp.s241(3),
 'authorize_day','configure_day','pending',1,repeat('c',64),'{}',current_date);
create temporary table configure_source as select jsonb_build_object(
 'externalId','provider-campaign-67','policyDay',policy_day,'totalAllowance',total_allowance,
 'policy',policy_snapshot_json->'dayPolicy','copy',jsonb_build_object('versionId',pg_temp.s241(9))) source
from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s241(7) and policy_day=current_date;
set local role provena_worker;
select * from private.enqueue_provider_campaign_control(pg_temp.s241(81),pg_temp.s241(13),
 'provider_campaign_transition',pg_temp.s241(80),'configure_day',repeat('d',64),1);
reset role;

create function pg_temp.pending_day_case(scenario text) returns boolean language plpgsql as $case$
declare result_value boolean; reply record; source_value jsonb; observed_status text:='paused';
 limit_value integer:=10; max_leads integer:=30; day_value date:=current_date;
 timezone_value text:=current_setting('TimeZone'); from_value text:='00:00'; to_value text:='23:59';
begin
 begin
  set local role provena_migrator;
  select source into source_value from configure_source;
  if scenario='wrong_source_day' then source_value:=jsonb_set(source_value,'{policyDay}',to_jsonb((current_date+1)::text));
  elsif scenario='wrong_source_copy' then source_value:=jsonb_set(source_value,'{copy,versionId}',to_jsonb(pg_temp.s241(88)::text));
  elsif scenario='wrong_source_limit' then source_value:=jsonb_set(source_value,'{totalAllowance}','11');
  elsif scenario='wrong_source_policy' then source_value:=jsonb_set(source_value,'{policy,windowEndMinute}','1438');
  elsif scenario='wrong_source_campaign' then source_value:=jsonb_set(source_value,'{externalId}','"other-campaign"');
  elsif scenario='stale_generation' then update app.provider_campaigns set desired_generation=2 where id=pg_temp.s241(13);
  elsif scenario='paused_intent' then update app.provider_campaigns set desired_state='paused' where id=pg_temp.s241(13);
  elsif scenario='terminal_transition' then update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp() where id=pg_temp.s241(80);
  elsif scenario='abandoned_request' then update app.provider_campaign_control_requests set state='abandoned' where id=pg_temp.s241(81);
  elsif scenario='unreviewed_copy' then
   insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
   values(pg_temp.s241(89),pg_temp.s241(8),pg_temp.s241(3),2,1,pg_temp.s241(2),'cpl_edited',repeat('e',64));
   update app.campaigns set current_version_id=pg_temp.s241(89) where id=pg_temp.s241(8);
   source_value:=jsonb_set(source_value,'{copy,versionId}',to_jsonb(pg_temp.s241(89)::text));
  elsif scenario='limit_drift' then limit_value:=11;
  elsif scenario='lead_limit_drift' then max_leads:=31;
  elsif scenario='day_drift' then day_value:=current_date+1;
  elsif scenario='timezone_drift' then timezone_value:='America/Chicago';
  elsif scenario='opening_drift' then from_value:='00:01';
  elsif scenario='closing_drift' then to_value:='23:58';
  elsif scenario='active_provider' then observed_status:='active';
  end if;
  if scenario not in ('missing_source','abandoned_request') then
   update app.provider_campaign_control_requests set pinned_source_json=source_value where id=pg_temp.s241(81);
  end if;
  set local role provena_worker;
  if scenario in ('claimed','ambiguous') then
   perform private.claim_provider_campaign_control(pg_temp.s241(81),pg_temp.s241(82),pg_temp.s241(83),120);
  end if;
  if scenario='ambiguous' then
   perform private.settle_provider_campaign_control(pg_temp.s241(81),pg_temp.s241(82),1,pg_temp.s241(83),1,'ambiguous','provider_unknown','provider-campaign-67');
  end if;
  select * into reply from private.record_provider_campaign_recovery(pg_temp.s241(13),'observed',
   'provider-campaign-67',observed_status,limit_value,max_leads,day_value,timezone_value,from_value,to_value,
   clock_timestamp()+case when scenario='future_clock' then interval '5 minutes' else interval '0' end,pg_temp.s241(30));
  reset role;
  if scenario in ('pending','claimed','ambiguous','future_clock') then
   result_value:=reply.outcome='deferred' and reply.transition_id is null
    and (select desired_generation=1 and desired_state='active' and observed_state='paused'
      and last_status_read_generation=1 and status_readback_generation is null
      and case when scenario='future_clock'
        then last_status_read_at<last_reconciled_at and last_status_read_at<=clock_timestamp()
        else last_status_read_at=last_reconciled_at end
      and authorization_state='confirmed' and authorized_ledger_day=current_date-1
      from app.provider_campaigns where id=pg_temp.s241(13))
    and not exists(select 1 from app.provider_campaign_transitions where inputs_json->>'recoveryReason'='authorization_drift');
  else
   result_value:=reply.outcome='drift_paused'
    and (select authorization_state='blocked' from app.provider_campaigns where id=pg_temp.s241(13));
  end if;
  raise exception using errcode='ZX241',message='rollback synthetic scenario';
 exception when sqlstate 'ZX241' then null;
 end;
 return result_value;
end
$case$;
select ok(pg_temp.pending_day_case('pending'),'exact queued new-day configuration survives paused readback');
select ok(pg_temp.pending_day_case('claimed'),'exact claimed configuration keeps its generation until settlement');
select ok(pg_temp.pending_day_case('ambiguous'),'ambiguous configuration remains recoverable without granting authority');
select ok(pg_temp.pending_day_case('future_clock'),'a deferred read dated ahead of the database clock is stored at the database clock');
select ok(pg_temp.pending_day_case('missing_source'),'missing immutable source cannot excuse drift');
select ok(pg_temp.pending_day_case('wrong_source_day'),'another source day cannot excuse drift');
select ok(pg_temp.pending_day_case('wrong_source_copy'),'another copy version cannot excuse drift');
select ok(pg_temp.pending_day_case('wrong_source_limit'),'another source limit cannot excuse drift');
select ok(pg_temp.pending_day_case('wrong_source_policy'),'another source policy cannot excuse drift');
select ok(pg_temp.pending_day_case('wrong_source_campaign'),'another provider campaign cannot excuse drift');
select ok(pg_temp.pending_day_case('stale_generation'),'superseded configuration cannot excuse drift');
select ok(pg_temp.pending_day_case('paused_intent'),'pending configuration cannot override a pause intent');
select ok(pg_temp.pending_day_case('terminal_transition'),'completed transition cannot excuse later drift');
select ok(pg_temp.pending_day_case('abandoned_request'),'abandoned request cannot excuse drift');
select ok(pg_temp.pending_day_case('unreviewed_copy'),'unreviewed current copy cannot excuse drift');
select ok(pg_temp.pending_day_case('limit_drift'),'unexpected daily limit still blocks sending');
select ok(pg_temp.pending_day_case('lead_limit_drift'),'unexpected new-lead limit still blocks sending');
select ok(pg_temp.pending_day_case('day_drift'),'unexpected provider day still blocks sending');
select ok(pg_temp.pending_day_case('timezone_drift'),'unexpected timezone still blocks sending');
select ok(pg_temp.pending_day_case('opening_drift'),'unexpected opening time still blocks sending');
select ok(pg_temp.pending_day_case('closing_drift'),'unexpected closing time still blocks sending');
select ok(pg_temp.pending_day_case('active_provider'),'active provider cannot use a paused-configuration exception');
select ok(exists(select 1 from app.schema_revisions where revision='20261027234351' and minimum_runtime_revision='20261021042258'),'compatible recovery change preserves the runtime floor');
select ok(has_function_privilege('provena_worker','private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)','EXECUTE'),'recovery remains worker callable');
select ok(not has_function_privilege('provena_web','private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)','EXECUTE'),'web cannot record recovery');
select * from finish();
rollback;
