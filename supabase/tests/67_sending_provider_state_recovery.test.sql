-- SND-15: provider-free campaign drift/absence and suppressed-lead recovery.
begin;
select plan(62);
grant provena_web, provena_worker, provena_backup to postgres
  with inherit false, set true;

create function pg_temp.s67(n integer) returns uuid language sql immutable as $fn$
  select ('67000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

select ok(has_function_privilege('provena_worker',
  'private.list_provider_campaign_recovery_candidates(integer)','EXECUTE'),
  'worker can list provider campaign recovery candidates');
select ok(not has_function_privilege('provena_web',
  'private.list_provider_campaign_recovery_candidates(integer)','EXECUTE'),
  'web cannot list provider campaign recovery candidates');
select ok(not has_function_privilege('authenticated',
  'private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)','EXECUTE'),
  'API users cannot record campaign recovery');
select ok(has_function_privilege('provena_worker',
  'private.list_suppressed_lead_recovery_candidates(integer)','EXECUTE'),
  'worker can list suppressed leads');
select ok(not has_function_privilege('provena_web',
  'private.record_suppressed_lead_recovery(uuid,uuid,text,text,timestamptz,uuid)','EXECUTE'),
  'web cannot record suppressed lead readback');
select ok(has_function_privilege('provena_web',
  'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)','EXECUTE'),
  'web retains only the ordered Company suppression entry point');
select ok(not has_function_privilege('provena_web',
  'private.apply_company_suppression_pre_snd15_recovery(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)','EXECUTE'),
  'web cannot bypass ordered Company suppression');
select ok(has_function_privilege('provena_worker',
  'private.apply_triggered_company_suppression(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid)','EXECUTE'),
  'worker retains only the ordered triggered suppression entry point');
select ok(not has_function_privilege('provena_worker',
  'private.apply_triggered_company_suppression_pre_snd15_recovery(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid)','EXECUTE'),
  'worker cannot bypass ordered triggered suppression');

insert into auth.users(id) values (pg_temp.s67(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s67(2),pg_temp.s67(1),'s67@example.test','S67 Operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s67(3),'S67 Company','s67-company','UTC',pg_temp.s67(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s67(4),pg_temp.s67(3),'S67 Role','active','UTC',pg_temp.s67(2));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
  status,config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s67(5),'instantly','global','global','Synthetic','connected','{}','{}',
   '2026-09-10T09:00:00Z',pg_temp.s67(2));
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
  (pg_temp.s67(3),pg_temp.s67(7),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0,0,0);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
  role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
  ledger_day,settled_at) values
  (pg_temp.s67(14),pg_temp.s67(13),pg_temp.s67(8),pg_temp.s67(4),pg_temp.s67(3),
   'authorize_day','verify_day','done',1,repeat('b',64),'{}','2026-09-10',
   '2026-09-10T08:30:00Z');
update app.provider_campaigns set authorized_ledger_day='2026-09-10',
  authorized_transition_id=pg_temp.s67(14),authorization_state='confirmed',
  confirmed_daily_limit=10,confirmed_window_start_at='2026-09-10T09:00:00Z',
  confirmed_window_end_at='2026-09-10T17:00:00Z',
  authorization_confirmed_at='2026-09-10T08:30:00Z'
where id=pg_temp.s67(13);

insert into app.people(id,full_name) values(pg_temp.s67(15),'Synthetic Lead');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  first_seen_at,last_seen_at) values
  (pg_temp.s67(16),pg_temp.s67(15),'personal','lead@example.test',
   'lead@example.test','2026-09-01T00:00:00Z','2026-09-10T00:00:00Z');
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at) values
  (pg_temp.s67(17),pg_temp.s67(4),pg_temp.s67(15),pg_temp.s67(18),
   '2026-09-10T07:00:00Z');
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
  company_id,to_state,actor_kind,source_type,occurred_at) values
  (pg_temp.s67(18),pg_temp.s67(17),1,pg_temp.s67(4),pg_temp.s67(3),
   'surfaced','system','manual','2026-09-10T07:00:00Z');
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s67(19),pg_temp.s67(8),pg_temp.s67(9),pg_temp.s67(2),'s67-publish',
   '2026-09-10T07:10:00Z',repeat('c',64));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s67(20),pg_temp.s67(8),pg_temp.s67(9),pg_temp.s67(19),pg_temp.s67(17),
   pg_temp.s67(4),pg_temp.s67(15),'enrolled','2026-09-10T07:10:00Z',pg_temp.s67(16));
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,enrolled_at,idempotency_key) values
  (pg_temp.s67(21),pg_temp.s67(20),pg_temp.s67(9),pg_temp.s67(17),pg_temp.s67(15),
   'email',pg_temp.s67(16),'stopping',pg_temp.s67(5),pg_temp.s67(3),pg_temp.s67(7),
   '2026-09-10T07:20:00Z','s67-enrollment');
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind) values
  (pg_temp.s67(21),pg_temp.s67(3),pg_temp.s67(20),'suppression','system');

-- Two independently suppressed rows model scan-to-record reply and successor
-- races without weakening the primary late-acceptance fixture.
insert into app.people(id,full_name) values
  (pg_temp.s67(50),'Synthetic Reply Race'),
  (pg_temp.s67(60),'Synthetic Successor Race');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  first_seen_at,last_seen_at) values
  (pg_temp.s67(51),pg_temp.s67(50),'personal','reply-race@example.test',
   'reply-race@example.test','2026-09-01','2026-09-10'),
  (pg_temp.s67(61),pg_temp.s67(60),'personal','successor-race@example.test',
   'successor-race@example.test','2026-09-01','2026-09-10');
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at) values
  (pg_temp.s67(52),pg_temp.s67(4),pg_temp.s67(50),pg_temp.s67(53),'2026-09-10T07:00:00Z'),
  (pg_temp.s67(62),pg_temp.s67(4),pg_temp.s67(60),pg_temp.s67(63),'2026-09-10T07:00:00Z');
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
  company_id,to_state,actor_kind,source_type,occurred_at) values
  (pg_temp.s67(53),pg_temp.s67(52),1,pg_temp.s67(4),pg_temp.s67(3),
   'surfaced','system','manual','2026-09-10T07:00:00Z'),
  (pg_temp.s67(63),pg_temp.s67(62),1,pg_temp.s67(4),pg_temp.s67(3),
   'surfaced','system','manual','2026-09-10T07:00:00Z');
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s67(54),pg_temp.s67(8),pg_temp.s67(9),pg_temp.s67(19),pg_temp.s67(52),
   pg_temp.s67(4),pg_temp.s67(50),'enrolled','2026-09-10T07:10:00Z',pg_temp.s67(51)),
  (pg_temp.s67(64),pg_temp.s67(8),pg_temp.s67(9),pg_temp.s67(19),pg_temp.s67(62),
   pg_temp.s67(4),pg_temp.s67(60),'enrolled','2026-09-10T07:10:00Z',pg_temp.s67(61));
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,enrolled_at,completed_at,provider_lead_id,
  idempotency_key) values
  (pg_temp.s67(55),pg_temp.s67(54),pg_temp.s67(9),pg_temp.s67(52),pg_temp.s67(50),
   'email',pg_temp.s67(51),'suppressed',pg_temp.s67(5),pg_temp.s67(3),pg_temp.s67(7),
   '2026-09-10T07:20:00Z','2026-09-10T07:30:00Z','reply-race-lead','s67-reply-race'),
  (pg_temp.s67(65),pg_temp.s67(64),pg_temp.s67(9),pg_temp.s67(62),pg_temp.s67(60),
   'email',pg_temp.s67(61),'suppressed',pg_temp.s67(5),pg_temp.s67(3),pg_temp.s67(7),
   '2026-09-10T07:20:00Z','2026-09-10T07:30:00Z','successor-race-lead',
   's67-successor-race');
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind) values
  (pg_temp.s67(55),pg_temp.s67(3),pg_temp.s67(54),'suppression','system'),
  (pg_temp.s67(65),pg_temp.s67(3),pg_temp.s67(64),'suppression','system');
insert into app.enrollment_control_transitions(id,sequence_enrollment_id,
  provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
  person_id,contact_method_id,kind,cause,control_generation,desired_target,
  request_hash,state,actor_kind) values
  (pg_temp.s67(22),pg_temp.s67(21),pg_temp.s67(13),pg_temp.s67(8),pg_temp.s67(4),
   pg_temp.s67(3),pg_temp.s67(20),pg_temp.s67(15),pg_temp.s67(16),'stop',
   'suppression',1,'stopped',repeat('d',64),'pending','system');
select isnt(private.append_enrollment_control_event(
  pg_temp.s67(22),pg_temp.s67(29)),null::uuid,
  'the original Stop has registered provider work');
reset role;

set local role provena_worker;
select is((select outcome from private.claim_enrollment_control_request(
  pg_temp.s67(22),'s67-stop-worker',pg_temp.s67(40),pg_temp.s67(41),300)),
  'claimed','the original Stop is claimed through the production queue');
select is(private.mark_enrollment_control_request_dispatched(
  pg_temp.s67(22),pg_temp.s67(40)),'dispatched',
  'the original Stop records its real dispatch boundary');
select is((select outcome from private.record_enrollment_stopped(
  pg_temp.s67(22),pg_temp.s67(40),1,pg_catalog.jsonb_build_object(
    'providerCampaignId',pg_temp.s67(13),'scope','lead',
    'observedAt',pg_catalog.clock_timestamp(),'leadInterestStatus',-1))),
  'stopped','confirmed lead readback settles the original Stop');
reset role;
select is((select status::text from app.sequence_enrollments
  where id=pg_temp.s67(21)),'suppressed',
  'real confirmed Stop settlement projects canonical suppressed status');

-- Roll back each capacity scenario without rolling back pgTAP's own result counter.
create function pg_temp.capacity_recovery_case() returns jsonb language plpgsql as $case$
declare result jsonb; recovered text;
begin
 begin
  set local role provena_worker;
  select outcome into recovered from private.record_provider_campaign_recovery(
    pg_temp.s67(13),'observed','provider-campaign-67','active',10,30,
    '2026-09-10','UTC','09:00','17:00','2026-09-10T11:00:00Z',pg_temp.s67(300));
  result:=pg_catalog.jsonb_build_object('legacy',recovered);
  set local role provena_migrator;
  insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
    policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
    ramp_day,sent_count,released_count,projected_followup_count)
  select company_id,sending_inbox_id,date '2026-09-11',
    pg_catalog.jsonb_set(pg_catalog.jsonb_set(pg_catalog.jsonb_set(policy_snapshot_json,'{readiness,inboxDailySendCap}','150'),'{dayPolicy,dailyCap}','150'),'{dayPolicy,rampStart}','150'),
    send_time_zone,window_start_at+interval '1 day',window_end_at+interval '1 day',150,
    ramp_day,0,0,0 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s67(7);
  update app.provider_campaigns set authorized_ledger_day='2026-09-11',confirmed_daily_limit=150,
    confirmed_window_start_at='2026-09-11T09:00:00Z',confirmed_window_end_at='2026-09-11T17:00:00Z'
  where id=pg_temp.s67(13);
  set local role provena_worker;
  select outcome into recovered from private.record_provider_campaign_recovery(
    pg_temp.s67(13),'observed','provider-campaign-67','active',150,150,
    '2026-09-11','UTC','09:00','17:00','2026-09-11T11:00:00Z',pg_temp.s67(301));
  result:=result||pg_catalog.jsonb_build_object('expanded',recovered);
  set local role provena_migrator;
  result:=result||pg_catalog.jsonb_build_object('authorization',(select authorization_state from app.provider_campaigns where id=pg_temp.s67(13)));
  set local role provena_worker;
  select outcome into recovered from private.record_provider_campaign_recovery(
    pg_temp.s67(13),'observed','provider-campaign-67','active',150,30,
    '2026-09-11','UTC','09:00','17:00','2026-09-11T11:01:00Z',pg_temp.s67(302));
  result:=result||pg_catalog.jsonb_build_object('drift',recovered);
  raise exception using errcode='PT006',message='Rollback capacity case';
 exception when sqlstate 'PT006' then null;
 end;
 return result;
end $case$;
create temporary table capacity_result as select pg_temp.capacity_recovery_case() value;
select is((select value->>'legacy' from capacity_result),'observed','existing smaller-day provider ceilings remain valid');
select is((select value->>'expanded' from capacity_result),'observed','a matching 150-email provider campaign is not drift');
select is((select value->>'authorization' from capacity_result),'confirmed','expanded capacity does not pause the campaign');
select is((select value->>'drift' from capacity_result),'drift_paused','a stale 30-lead ceiling on an expanded day still triggers recovery');

set local role provena_worker;
select is((select count(*)::integer from
  private.list_provider_campaign_recovery_candidates(50)),1,
  'mapped live campaign is discovered');
select is((select outcome from private.record_provider_campaign_recovery(
  pg_temp.s67(13),'observed','provider-campaign-67','active',9,30,
  '2026-09-10','UTC','09:00','17:00','2026-09-10T12:00:00Z',pg_temp.s67(30))),
  'drift_paused','daily-limit drift queues a pause');
reset role;

select is((select authorization_state from app.provider_campaigns
  where id=pg_temp.s67(13)),'blocked','drift blocks release authorization');
select is((select desired_state from app.provider_campaigns
  where id=pg_temp.s67(13)),'paused','drift changes desired state to paused');
select is((select count(*)::integer from app.provider_campaign_transitions
  where provider_campaign_id=pg_temp.s67(13) and kind='pause'
    and inputs_json->>'recoveryReason'='authorization_drift'),1,
  'drift appends one immutable system pause transition');
select is((select count(*)::integer from app.outbox_events
  where idempotency_key like 'provider-command.execute.requested.v1:%'),1,
  'pause transition produces registered command work');

set local role provena_worker;
select is((select outcome from private.record_provider_campaign_recovery(
  pg_temp.s67(13),'observed','provider-campaign-67','active',9,30,
  '2026-09-10','UTC','09:00','17:00','2026-09-10T12:01:00Z',pg_temp.s67(31))),
  'observed','blocked authorization does not mint repeated pauses');
reset role;
select is((select count(*)::integer from app.provider_campaign_transitions
  where provider_campaign_id=pg_temp.s67(13) and kind='pause'),1,
  'drift replay is idempotent');

set local role provena_worker;
select is((select count(*)::integer from
  private.list_suppressed_lead_recovery_candidates(200)
  where sequence_enrollment_id=pg_temp.s67(21)),1,
  'suppressed lead scan includes a row whose prior Stop is terminal');
select is((select outcome from private.record_suppressed_lead_recovery(
  pg_temp.s67(21),pg_temp.s67(13),'late-lead','active',
  '2026-09-10T12:02:00Z',pg_temp.s67(32))),'stop_queued',
  'late active readback queues a fresh Stop');
reset role;
select is((select max(control_generation) from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.s67(21)),2::bigint,
  'fresh Stop advances the enrollment control generation');
select is((select status::text from app.sequence_enrollments
  where id=pg_temp.s67(21)),'suppressed',
  'corrective Stop work preserves the canonical suppressed projection');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.s67(21) and state='pending'),1,
  'fresh Stop remains durable pending work');
select is((select count(*)::integer from app.outbox_events
  where aggregate_type='enrollment_control_transition'),2,
  'fresh Stop appends registered dispatch work after the settled first Stop');
select is((select provider_lead_id from app.sequence_enrollments
  where id=pg_temp.s67(21)),'late-lead','late provider lead identity is retained');

-- A provider-paused drift races an older activation owner. The readback itself
-- is enough to settle a new ordered Pause truth, but it must first advance the
-- generation so the older owner can never project current state.
set local role provena_migrator;
update app.provider_campaigns set desired_state='active',desired_generation=10,
  observed_state='active',observed_generation=10,launch_state='live',
  authorization_state='confirmed',authorization_confirmed_at='2026-09-10T08:30:00Z'
where id=pg_temp.s67(13);
update app.provider_campaign_control_requests
set state='abandoned',claim_token=null,claim_generation=null,
  lease_expires_at=null,updated_at=pg_catalog.clock_timestamp()
where provider_campaign_id=pg_temp.s67(13) and state in ('queued','claimed');
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
  role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json)
values(pg_temp.s67(24),pg_temp.s67(13),pg_temp.s67(8),pg_temp.s67(4),
  pg_temp.s67(3),'resume_sends','activate','running',10,repeat('e',64),'{}');
set local role provena_worker;
select is((select outcome from private.enqueue_provider_campaign_control(
  pg_temp.s67(27),pg_temp.s67(13),'provider_campaign_transition',pg_temp.s67(24),
  'activate',repeat('f',64),10)),'enqueued',
  'the older activation has durable provider-control work');
select is((select outcome from private.claim_provider_campaign_control(
  pg_temp.s67(27),pg_temp.s67(38),pg_temp.s67(39),300)),'claimed',
  'the older activation is in flight before paused recovery');
set local role provena_worker;
select is((select outcome from private.record_provider_campaign_recovery(
  pg_temp.s67(13),'observed','provider-campaign-67','paused',9,30,
  '2026-09-10','UTC','09:00','17:00','2026-09-10T12:02:30Z',pg_temp.s67(35))),
  'drift_paused','paused provider proof still fences drift in ordered state');
reset role;
select is((select desired_generation=11 and observed_generation=11
    and desired_state='paused' and observed_state='paused'
  from app.provider_campaigns where id=pg_temp.s67(13)),true,
  'paused readback advances and reconciles the desired generation atomically');
select is((select launch_state||'/'||authorization_state
  from app.provider_campaigns where id=pg_temp.s67(13)),'paused/blocked',
  'paused drift remains release-blocked while retaining provider truth');
select is((select desired_generation<>(select desired_generation
    from app.provider_campaigns where id=pg_temp.s67(13))
  from app.provider_campaign_transitions where id=pg_temp.s67(24)),true,
  'the in-flight older activation generation cannot settle as current');
set local role provena_worker;
select is((select projection from private.settle_provider_campaign_control(
  pg_temp.s67(27),pg_temp.s67(38),1,pg_temp.s67(39),1,
  'confirmed','readback','provider-campaign-67')),'evidence_only',
  'the real older activation settlement is retained as evidence only');
reset role;
select is((select count(*)::integer from app.provider_campaign_transitions
  where provider_campaign_id=pg_temp.s67(13) and kind='pause' and state='done'
    and inputs_json->>'providerReadback'='paused'
    and not exists (select 1 from app.outbox_events as event
      where event.aggregate_id=provider_campaign_transitions.id)),1,
  'exact paused proof persists a terminal Pause without another HTTP command');

-- Candidate discovery is only a hint. A reply/completion or a newer successor
-- between scan and record must make the locked recheck a side-effect-free stale.
set local role provena_worker;
select is((select count(*)::integer
  from private.list_suppressed_lead_recovery_candidates(200)
  where sequence_enrollment_id=pg_temp.s67(55)),1,
  'reply-race enrollment is discoverable before its terminal change');
reset role;
create temporary table s67_race_baseline(name text primary key,
  outbox_count bigint,audit_count bigint) on commit drop;
grant select,insert on s67_race_baseline to provena_migrator,provena_worker;
insert into s67_race_baseline
select 'reply',count(*),(select count(*) from app.audit_events)
from app.outbox_events;
set local role provena_migrator;
update app.sequence_enrollments set status='replied',completed_at=pg_catalog.clock_timestamp()
where id=pg_temp.s67(55);
set local role provena_worker;
select is((select outcome from private.record_suppressed_lead_recovery(
  pg_temp.s67(55),pg_temp.s67(13),'reply-race-lead','active',
  '2026-09-10T12:02:40Z',pg_temp.s67(56))),'stale',
  'reply completed after scan is rejected by the locked record recheck');
reset role;
select ok((select enrollment.status='replied' and enrollment.last_reconciled_at is null
    and enrollment.provider_lead_id='reply-race-lead'
    and not exists(select 1 from app.enrollment_control_transitions transition
      where transition.sequence_enrollment_id=enrollment.id)
    and baseline.outbox_count=(select count(*) from app.outbox_events)
    and baseline.audit_count=(select count(*) from app.audit_events)
  from app.sequence_enrollments enrollment cross join s67_race_baseline baseline
  where enrollment.id=pg_temp.s67(55) and baseline.name='reply'),
  'stale reply race changes no identity, status, control, audit, or outbox');

set local role provena_worker;
select is((select count(*)::integer
  from private.list_suppressed_lead_recovery_candidates(200)
  where sequence_enrollment_id=pg_temp.s67(65)),1,
  'successor-race enrollment is discoverable before reassignment');
reset role;
insert into s67_race_baseline
select 'successor',count(*),(select count(*) from app.audit_events)
from app.outbox_events;
set local role provena_migrator;
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,enrolled_at,idempotency_key) values
  (pg_temp.s67(66),pg_temp.s67(64),pg_temp.s67(9),pg_temp.s67(62),pg_temp.s67(60),
   'email',pg_temp.s67(61),'pending',pg_temp.s67(5),pg_temp.s67(3),pg_temp.s67(7),
   '2026-09-10T12:02:50Z','s67-successor');
set local role provena_worker;
select is((select outcome from private.record_suppressed_lead_recovery(
  pg_temp.s67(65),pg_temp.s67(13),'successor-race-lead','active',
  '2026-09-10T12:02:55Z',pg_temp.s67(57))),'stale',
  'a successor created after scan retires the old recovery candidate');
reset role;
select ok((select predecessor.status='suppressed'
    and predecessor.last_reconciled_at is null
    and predecessor.provider_lead_id='successor-race-lead'
    and successor.status='pending'
    and not exists(select 1 from app.enrollment_control_transitions transition
      where transition.sequence_enrollment_id=predecessor.id)
    and baseline.outbox_count=(select count(*) from app.outbox_events)
    and baseline.audit_count=(select count(*) from app.audit_events)
  from app.sequence_enrollments predecessor
  join app.sequence_enrollments successor
    on successor.id=pg_temp.s67(66)
  cross join s67_race_baseline baseline
  where predecessor.id=pg_temp.s67(65) and baseline.name='successor'),
  'stale successor race preserves both projections and creates no work');

set local role provena_worker;
select is((select outcome from private.record_provider_campaign_recovery(
  pg_temp.s67(13),'missing','provider-campaign-67',null,null,null,null,null,null,null,
  '2026-09-10T12:03:00Z',pg_temp.s67(33))),'missing_held',
  'definite absence enters the missing hold path');
reset role;
select is((select launch_state from app.provider_campaigns
  where id=pg_temp.s67(13)),'missing','provider campaign is durably missing');
select is((select status::text from app.sequence_enrollments
  where id=pg_temp.s67(21)),'suppressed',
  'missing campaign preserves the stronger canonical suppression hold');
select is((select count(*)::integer from app.enrollment_holds
  where sequence_enrollment_id=pg_temp.s67(21) and cause='mailbox_unusable'
    and cleared_at is null),0,
  'missing campaign does not duplicate a stronger terminal suppression hold');
select is((select count(*)::integer from app.operator_tasks
  where dedupe_key='provider_campaign:missing:'||pg_temp.s67(13)::text),1,
  'missing campaign raises durable operator work');
select is((select count(*)::integer from app.provider_campaign_transitions
  where provider_campaign_id=pg_temp.s67(13) and kind in ('launch','join')
    and created_at >= '2026-09-10T12:03:00Z'),0,
  'missing campaign is never recreated automatically');
set local role provena_worker;
select is((select outcome from private.record_suppressed_lead_recovery(
  pg_temp.s67(21),pg_temp.s67(13),'late-lead','active',
  '2026-09-10T12:03:30Z',pg_temp.s67(36))),'stale',
  'a missing provider campaign rejects late lead recovery under lock');
reset role;

set local role provena_worker;
select is((select outcome from private.record_provider_campaign_recovery(
  pg_temp.s67(13),'unavailable','provider-campaign-67',null,null,null,null,null,null,null,
  '2026-09-10T12:04:00Z',pg_temp.s67(34))),'deferred',
  'provider outage advances only the fairness checkpoint');
reset role;
select is((select launch_state from app.provider_campaigns
  where id=pg_temp.s67(13)),'missing','outage checkpoint cannot erase missing state');
set local role provena_worker;
select is((select count(*)::integer from
  private.list_provider_campaign_recovery_candidates(50)),0,
  'missing campaign leaves the automatic candidate inventory');
reset role;

-- A replacement provider campaign must not reuse the old campaign's open Stop.
set local role provena_migrator;
update app.provider_campaigns set launch_state='paused',
  retired_at='2026-09-10T12:05:00Z'
where id=pg_temp.s67(13);
insert into s67_race_baseline
select 'retired',count(*),(select count(*) from app.audit_events)
from app.outbox_events;
set local role provena_worker;
select is((select outcome from private.record_suppressed_lead_recovery(
  pg_temp.s67(21),pg_temp.s67(13),'late-lead','active',
  '2026-09-10T12:05:10Z',pg_temp.s67(58))),'stale',
  'direct recovery against a retired provider campaign is stale');
reset role;
select ok((select enrollment.status='suppressed'
    and enrollment.provider_lead_id='late-lead'
    and baseline.outbox_count=(select count(*) from app.outbox_events)
    and baseline.audit_count=(select count(*) from app.audit_events)
    and (select count(*) from app.enrollment_control_transitions transition
      where transition.sequence_enrollment_id=enrollment.id)=2
  from app.sequence_enrollments enrollment cross join s67_race_baseline baseline
  where enrollment.id=pg_temp.s67(21) and baseline.name='retired'),
  'retired recovery changes no identity, status, controls, audit, or outbox');
set local role provena_migrator;
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s67(26),pg_temp.s67(5),'campaign','provider_campaign',pg_temp.s67(25),
   'provider-campaign-67-replacement','{}','2026-09-10T12:05:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,
  desired_generation,observed_generation,observed_state) values
  (pg_temp.s67(25),pg_temp.s67(8),pg_temp.s67(4),pg_temp.s67(3),pg_temp.s67(7),
   pg_temp.s67(5),pg_temp.s67(26),'live','active',1,1,'active');
set local role provena_worker;
select is((select outcome from private.record_suppressed_lead_recovery(
  pg_temp.s67(21),pg_temp.s67(25),'late-lead','active',
  '2026-09-10T12:05:30Z',pg_temp.s67(37))),'stop_queued',
  'replacement campaign readback queues an exact fresh Stop');
reset role;
select is((select state from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.s67(21) and control_generation=2),
  'superseded','the old campaign Stop cannot mask replacement-campaign safety');
select is((select provider_campaign_id=pg_temp.s67(25) and state='pending'
  from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.s67(21) and control_generation=3),true,
  'the new Stop is fenced to the exact current provider campaign');

select * from finish();
rollback;
