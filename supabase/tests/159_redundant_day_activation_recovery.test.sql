-- Redundant activation retirement preserves all possibly dispatched liability.
begin;
select plan(13);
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
   pg_temp.s67(90)::text,'{}','2026-09-10T08:00:00Z');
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

set local role provena_migrator;
update app.sending_policy set send_time_zone=current_setting('TimeZone'),send_weekdays='{1,2,3,4,5,6,7}',window_start_minute=0,window_end_minute=1439 where id;
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json)
 values(pg_temp.s67(80),pg_temp.s67(13),pg_temp.s67(8),pg_temp.s67(4),pg_temp.s67(3),'resume_sends','activate','running',1,repeat('c',64),'{}');
create temporary table activation_source as select jsonb_build_object(
 'externalId',pg_temp.s67(90)::text,'policyDay',policy_day,'totalAllowance',total_allowance,
 'policyRevision',encode(extensions.digest(policy_snapshot_json::text,'sha256'),'hex'),
 'mailboxEmail','sender@s67.example','policy',policy_snapshot_json->'dayPolicy',
 'copy',jsonb_build_object('versionId',pg_temp.s67(9))) as source from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s67(7);
grant select on activation_source to provena_worker;
set local role provena_worker;
select * from private.enqueue_provider_campaign_control(pg_temp.s67(81),pg_temp.s67(13),'provider_campaign_transition',pg_temp.s67(80),'activate',repeat('d',64),1);
set local role provena_migrator;
update app.provider_campaign_control_requests set pinned_source_json=(select source from activation_source) where id=pg_temp.s67(81);
set local role provena_worker;
create temporary table activation_claim as select * from private.claim_provider_campaign_control(pg_temp.s67(81),pg_temp.s67(82),pg_temp.s67(83),120);
grant select on activation_claim to provena_migrator;
select * from private.settle_provider_campaign_control(pg_temp.s67(81),pg_temp.s67(82),1,pg_temp.s67(83),1,'confirmed','readback',pg_temp.s67(90)::text);
-- Seed the immutable day-settlement receipt from the actual claimed fence.
-- Generic control settlement does not own this day-specific evidence row.
set local role provena_migrator;
insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,projection,external_id,reason)
 select pg_temp.s67(81),owner_token,owner_generation,effect_token,effect_generation,acquired_at,expires_at,'confirmed','current',pg_temp.s67(90)::text,'readback' from activation_claim;
set local role provena_worker;
select * from private.enqueue_provider_campaign_control(pg_temp.s67(84),pg_temp.s67(13),'provider_campaign_transition',pg_temp.s67(14),'activate',repeat('e',64),1);
set local role provena_migrator;
update app.provider_campaign_control_requests set pinned_source_json=(select source from activation_source) where id=pg_temp.s67(84);
reset role;

set constraints all immediate;
create function pg_temp.retirement_case(scenario text) returns boolean language plpgsql as $case$
declare result_value boolean;reply jsonb;expected_state text:='queued';count_value integer;
begin
 begin
  set local role provena_migrator;
  if scenario='claimed' then
   set local role provena_worker;
   perform private.claim_provider_campaign_control(pg_temp.s67(84),pg_temp.s67(85),pg_temp.s67(86),120);
   set local role provena_migrator;
   expected_state:='claimed';
  elsif scenario='dispatch' then
   update app.provider_campaign_control_requests set dispatch_started_at=clock_timestamp() where id=pg_temp.s67(84);
  elsif scenario in ('effect_processing','effect_completed') then
   perform private.claim_provider_effect_fenced('provider_effect:instantly',('v1|instantly_campaign_activate|'||pg_temp.s67(14)::text),
    ('v1|instantly_campaign_activate|'||pg_temp.s67(14)::text),120,pg_temp.s67(86));
   if scenario='effect_completed' then
    update app.idempotency_records set status='completed',completed_at=clock_timestamp() where scope='provider_effect:instantly'
     and idempotency_key=('v1|instantly_campaign_activate|'||pg_temp.s67(14)::text);
   end if;
  elsif scenario='stale_generation' then
   update app.provider_campaigns set desired_generation=2 where id=pg_temp.s67(13);
  elsif scenario='expired' then
   update app.mailbox_send_ledger set window_end_at=clock_timestamp()-interval '1 minute' where sending_inbox_id=pg_temp.s67(7);
   update app.provider_campaigns set confirmed_window_end_at=clock_timestamp()-interval '1 minute' where id=pg_temp.s67(13);
  elsif scenario='paused' then
   update app.provider_campaigns set desired_state='paused' where id=pg_temp.s67(13);
  elsif scenario='missing_receipt' then
   -- Deliberate synthetic negative: current-state columns alone are no proof.
   alter table app.provider_campaign_control_settlement_receipts disable trigger user;
   delete from app.provider_campaign_control_settlement_receipts where request_id=pg_temp.s67(81);
   alter table app.provider_campaign_control_settlement_receipts enable trigger user;
  elsif scenario='changed_copy' then
   alter table app.provider_campaign_control_requests disable trigger user;
   update app.provider_campaign_control_requests set pinned_source_json=jsonb_set(pinned_source_json,'{copy,versionId}',to_jsonb(pg_temp.s67(89))) where id=pg_temp.s67(84);
   alter table app.provider_campaign_control_requests enable trigger user;
  elsif scenario='retry_receipt' then
   set local role provena_worker;
   perform private.claim_provider_campaign_control(pg_temp.s67(84),pg_temp.s67(85),pg_temp.s67(86),120);
   set local role provena_migrator;
   insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,projection,reason)
    select id,claim_token,claim_generation,pg_temp.s67(86),1,updated_at,lease_expires_at,'not_dispatched','evidence_only','not_dispatched'
     from app.provider_campaign_control_requests where id=pg_temp.s67(84);
   perform private.release_provider_effect_fenced('provider_effect:instantly',('v1|instantly_campaign_activate|'||pg_temp.s67(14)::text),pg_temp.s67(86),1);
   update app.provider_campaign_control_requests set state='queued',claim_token=null,claim_generation=null,lease_expires_at=null where id=pg_temp.s67(84);
   update app.provider_campaigns set owner_claim_token=null,owner_claim_generation=null,owner_lease_expires_at=null where id=pg_temp.s67(13);
  elsif scenario='later_work' then
   update app.mailbox_send_ledger set released_count=3 where sending_inbox_id=pg_temp.s67(7);
   set local role provena_worker;
   perform private.enqueue_provider_campaign_control(pg_temp.s67(87),pg_temp.s67(13),'provider_campaign_transition',pg_temp.s67(80),'pause',repeat('f',64),1);
   set local role provena_migrator;
  end if;
  if scenario in ('happy','replay','later_work','retry_receipt') then
   set local role provena_worker;
   reply:=private.load_sending_day_control_candidate(pg_temp.s67(13),pg_temp.s67(14),'daily_opening',pg_temp.s67(91),pg_temp.s67(92),clock_timestamp());
   if scenario='replay' then
    reply:=private.load_sending_day_control_candidate(pg_temp.s67(13),pg_temp.s67(14),'daily_opening',pg_temp.s67(91),pg_temp.s67(92),clock_timestamp());
   end if;
   reset role;
   result_value:=reply->>'outcome'='complete'
    and (select state='abandoned' and resolution is null and reason is null and dispatch_started_at is null
      from app.provider_campaign_control_requests where id=pg_temp.s67(84))
    and (select count(*)=1 from app.audit_events where action='sending.redundant_no_dispatch' and resource_id=pg_temp.s67(84))
    and not exists(select 1 from app.idempotency_records where scope='provider_effect:instantly' and idempotency_key=('v1|instantly_campaign_activate|'||pg_temp.s67(14)::text));
   if scenario='later_work' then
    set local role provena_worker;
    select count(*) into count_value from private.claim_provider_campaign_control(pg_temp.s67(87),pg_temp.s67(93),pg_temp.s67(94),120) where outcome='claimed';
    reset role;
    result_value:=result_value and count_value=1 and (select released_count=3 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s67(7));
   end if;
  else
   count_value:=private.retire_redundant_undispatched_day_activation(pg_temp.s67(13));
   reset role;
   result_value:=count_value=0 and (select state=expected_state from app.provider_campaign_control_requests where id=pg_temp.s67(84))
    and not exists(select 1 from app.audit_events where action='sending.redundant_no_dispatch' and resource_id=pg_temp.s67(84));
  end if;
  raise exception using errcode='PT159',message='rollback synthetic scenario';
 exception when sqlstate 'PT159' then null;
 end;
 return result_value;
end
$case$;
select ok(pg_temp.retirement_case('happy'),'ordinary daily loader retires exact redundant never-dispatched activation without transport');
select ok(pg_temp.retirement_case('replay'),'repeated complete load preserves one retirement audit');
select ok(pg_temp.retirement_case('later_work'),'later queued work can claim and existing release reservations remain unchanged');
select ok(pg_temp.retirement_case('claimed'),'claimed activation remains owned and unresolved');
select ok(pg_temp.retirement_case('dispatch'),'a dispatch marker prevents retirement');
select ok(pg_temp.retirement_case('effect_processing'),'an existing processing effect prevents retirement');
select ok(pg_temp.retirement_case('effect_completed'),'even a completed effect prevents retirement');
select ok(pg_temp.retirement_case('retry_receipt'),'retained proven no-dispatch history permits exact redundant retirement');
select ok(pg_temp.retirement_case('stale_generation'),'generation mismatch leaves retirement to historical recovery');
select ok(pg_temp.retirement_case('expired'),'expired authorization cannot justify current-day redundancy');
select ok(pg_temp.retirement_case('paused'),'current Pause intent prevents retirement');
select ok(pg_temp.retirement_case('missing_receipt'),'projected activation without its confirmed receipt is insufficient');
select ok(pg_temp.retirement_case('changed_copy'),'different frozen copy cannot share prior activation evidence');
select * from finish();
rollback;
