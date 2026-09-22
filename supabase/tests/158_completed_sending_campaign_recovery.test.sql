-- Completed is ready only inside an already activated exact day authority.
begin;
select plan(14);
select set_config('TimeZone',case when extract(hour from clock_timestamp() at time zone 'UTC') between 6 and 17 then 'UTC' else 'Etc/GMT-12' end,true);
grant provena_web, provena_worker, provena_backup to postgres
  with inherit false, set true;

create function pg_temp.s67(n integer) returns uuid language sql immutable as $fn$
  select ('67000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s67(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s67(2),pg_temp.s67(1),'s67@example.test','S67 Operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s67(3),'S67 Company','s67-company',current_setting('TimeZone'),pg_temp.s67(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s67(4),pg_temp.s67(3),'S67 Role','active',current_setting('TimeZone'),pg_temp.s67(2));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
  status,config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s67(5),'instantly','global','global','Synthetic','connected','{}','{}',
   (current_date+time '00:00')::timestamptz,pg_temp.s67(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provider_connection_id,created_by_member_id) values
  (pg_temp.s67(6),pg_temp.s67(3),pg_temp.s67(4),'s67.example'::extensions.citext,
   'warming','2026-08-01T00:00:00Z',pg_temp.s67(5),pg_temp.s67(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,provider_connection_id,
  warmup_started_at) values
  (pg_temp.s67(7),pg_temp.s67(6),pg_temp.s67(3),'sender',
   'sender@s67.example'::extensions.citext,'Synthetic','Sender','Recruiter',
   'ready',true,pg_temp.s67(5),'2026-08-02T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id,status) values
  (pg_temp.s67(8),pg_temp.s67(3),pg_temp.s67(4),pg_temp.s67(2),'draft');
insert into app.campaign_versions(id,campaign_id,company_id,version_number,
  schema_version,created_by_member_id,origin,content_hash) values
  (pg_temp.s67(9),pg_temp.s67(8),pg_temp.s67(3),1,1,pg_temp.s67(2),
   'cpl_edited',repeat('a',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s67(10),pg_temp.s67(9),1,0,'Hello','<p>Hello</p>','[]'),
  (pg_temp.s67(11),pg_temp.s67(9),2,3,null,'<p>Again</p>','[]');
update app.campaigns set current_version_id=pg_temp.s67(9),
  launched_version_id=pg_temp.s67(9),client_reviewed_version_id=pg_temp.s67(9),
  client_reviewed_by_member_id=pg_temp.s67(2),client_reviewed_at='2026-09-10T08:00:00Z',
  status='launched',launched_at='2026-09-10T08:30:00Z'
where id=pg_temp.s67(8);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s67(12),pg_temp.s67(5),'campaign','provider_campaign',pg_temp.s67(13),
   'provider-campaign-67','{}','2026-09-10T08:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,
  desired_generation,observed_generation,observed_state) values
  (pg_temp.s67(13),pg_temp.s67(8),pg_temp.s67(4),pg_temp.s67(3),pg_temp.s67(7),
   pg_temp.s67(5),pg_temp.s67(12),'live','active',1,1,'active');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count,released_count,projected_followup_count) values
  (pg_temp.s67(3),pg_temp.s67(7),current_date,
   jsonb_set('{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":0,"windowEndMinute":1439},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb,'{dayPolicy,timeZone}',to_jsonb(current_setting('TimeZone'))),
   current_setting('TimeZone'),(current_date+time '00:00')::timestamptz,(current_date+time '23:59')::timestamptz,10,1,0,0,0);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
  role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
  ledger_day,settled_at) values
  (pg_temp.s67(14),pg_temp.s67(13),pg_temp.s67(8),pg_temp.s67(4),pg_temp.s67(3),
   'authorize_day','verify_day','done',1,repeat('b',64),'{}',current_date,
   '2026-09-10T08:30:00Z');
update app.provider_campaigns set authorized_ledger_day=current_date,
  authorized_transition_id=pg_temp.s67(14),authorization_state='confirmed',
  confirmed_daily_limit=10,confirmed_window_start_at=(current_date+time '00:00')::timestamptz,
  confirmed_window_end_at=(current_date+time '23:59')::timestamptz,
  authorization_confirmed_at='2026-09-10T08:30:00Z'
where id=pg_temp.s67(13);


reset role;
-- Each scenario runs inside a rolled-back subtransaction: it changes only the
-- synthetic fixture, and calls the production protected worker entry point.
create function pg_temp.completed_case(scenario text) returns boolean language plpgsql as $case$
declare result_value boolean;reply record;opening text;observed_at timestamptz:=clock_timestamp();
begin
 begin
  set local role provena_migrator;
  if scenario='paused_intent' then
   update app.provider_campaigns set desired_state='paused' where id=pg_temp.s67(13);
  elsif scenario='not_activated' then
   update app.provider_campaigns set launch_state='created' where id=pg_temp.s67(13);
  elsif scenario='stale_generation' then
   update app.provider_campaigns set desired_generation=2 where id=pg_temp.s67(13);
  elsif scenario='unconfirmed' then
   update app.provider_campaigns set authorization_state='unverified',authorization_confirmed_at=null where id=pg_temp.s67(13);
  elsif scenario='expired' or scenario='backdated_expired' then
   update app.provider_campaigns set confirmed_window_end_at=clock_timestamp()-interval '1 minute' where id=pg_temp.s67(13);
   if scenario='backdated_expired' then observed_at:=clock_timestamp()-interval '2 minutes';end if;
  elsif scenario='future' then
   update app.provider_campaigns set confirmed_window_start_at=clock_timestamp()+interval '1 minute' where id=pg_temp.s67(13);
  elsif scenario='stale_observation' then observed_at:=current_date::timestamptz-interval '1 minute';
  elsif scenario='mailbox_hold' then
   update app.sending_inboxes set halted_at=clock_timestamp(),halt_reason='operator' where id=pg_temp.s67(7);
  end if;
  set local role provena_worker;
  select * into reply from private.record_provider_campaign_recovery(
   pg_temp.s67(13),'observed','provider-campaign-67','completed',
   case when scenario='limit_drift' then 9 else 10 end,30,current_date,
   current_setting('TimeZone'),
   case when scenario='future' then to_char(clock_timestamp()+interval '1 minute','HH24:MI') else '00:00' end,
   case when scenario in ('expired','backdated_expired') then to_char(clock_timestamp()-interval '1 minute','HH24:MI')
    when scenario='window_drift' then '23:58' else '23:59' end,
   observed_at,pg_temp.s67(30));
  reset role;
  if scenario in ('paused_intent','limit_drift','window_drift') then
   result_value := (select observed_state='stopped' and authorization_state='blocked' and desired_state='paused'
    from app.provider_campaigns where id=pg_temp.s67(13))
    and reply.outcome='drift_paused' and reply.transition_id is not null
    and exists(select 1 from app.provider_campaign_transitions where id=reply.transition_id and kind='pause' and state='pending');
   if scenario='paused_intent' then
    set local role provena_worker;
    perform private.record_provider_campaign_recovery(pg_temp.s67(13),'observed','provider-campaign-67','completed',
     10,30,current_date,current_setting('TimeZone'),'00:00','23:59',clock_timestamp(),pg_temp.s67(31));
    reset role;
    result_value:=result_value and (select count(*)=1 from app.provider_campaign_transitions where provider_campaign_id=pg_temp.s67(13) and kind='pause');
   end if;
  elsif scenario in ('happy','repeat','mailbox_hold') then
   if scenario='repeat' then
    set local role provena_worker;
    perform private.record_provider_campaign_recovery(pg_temp.s67(13),'observed','provider-campaign-67','completed',
     10,30,current_date,current_setting('TimeZone'),'00:00','23:59',clock_timestamp(),pg_temp.s67(31));
    reset role;
   end if;
   set local role provena_worker;
   select opening_state into opening from private.load_release_opening(pg_temp.s67(13));
   reset role;
   result_value := (select observed_state='active' and launch_state='live' and desired_generation=1 and observed_generation=1
    and authorization_state='confirmed' and confirmed_daily_limit=10 from app.provider_campaigns where id=pg_temp.s67(13))
    and opening=case when scenario='mailbox_hold' then 'mailbox_not_releasable' else 'open' end
    and not exists(select 1 from app.provider_campaign_transitions where provider_campaign_id=pg_temp.s67(13) and kind<>'authorize_day')
    and not exists(select 1 from app.provider_campaign_control_requests where provider_campaign_id=pg_temp.s67(13));
  else
   result_value := (select observed_state='stopped' from app.provider_campaigns where id=pg_temp.s67(13));
  end if;
  raise exception using errcode='PT158',message='rollback synthetic scenario';
 exception when sqlstate 'PT158' then null;
 end;
 return result_value;
end
$case$;
select ok(pg_temp.completed_case('happy'),'current activated exact Completed campaign remains releasable without a new Activate');
select ok(pg_temp.completed_case('repeat'),'repeated Completed observations preserve authority and create no provider work');
select ok(pg_temp.completed_case('paused_intent'),'Completed cannot prove Pause; exact fenced Pause remains durable and replay-safe');
select ok(pg_temp.completed_case('limit_drift'),'Completed with limit drift blocks release and queues Pause');
select ok(pg_temp.completed_case('window_drift'),'Completed with schedule drift blocks release and queues Pause');
select ok(pg_temp.completed_case('not_activated'),'Completed never promotes a campaign that has not activated');
select ok(pg_temp.completed_case('stale_generation'),'Completed cannot carry authority across a desired generation change');
select ok(pg_temp.completed_case('unconfirmed'),'Completed cannot supply absent day confirmation');
select ok(pg_temp.completed_case('expired'),'Completed after its confirmed window remains stopped');
select ok(pg_temp.completed_case('backdated_expired'),'backdated provider observation cannot defeat the real database expiry fence');
select ok(pg_temp.completed_case('future'),'Completed before its confirmed window remains stopped');
select ok(pg_temp.completed_case('stale_observation'),'observation outside the confirmed window cannot normalize Completed');
select ok(pg_temp.completed_case('mailbox_hold'),'normalized Completed leaves the independent mailbox hold gate intact');
select ok(not has_function_privilege('provena_web','private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)','EXECUTE'),'recovery stays worker-only');
select * from finish();
rollback;
