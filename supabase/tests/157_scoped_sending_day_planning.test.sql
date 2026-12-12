-- Scoped authority is permission, never general provider capability evidence.
-- Synthetic PostgreSQL lifecycle; no provider transport or real contact data.
begin;
select no_plan();
-- The scoped calendar requires the real clock inside its first Asia/Tokyo day's
-- send window, and a window ends no later than 23:59, so no window holds the
-- day's last minute. Start after Tokyo midnight rather than in or near it.
select pg_sleep(case when (clock_timestamp() at time zone 'Asia/Tokyo')::time>=time '23:58'
 then extract(epoch from date_trunc('day',clock_timestamp() at time zone 'Asia/Tokyo')+interval '1 day 1 second'
  -(clock_timestamp() at time zone 'Asia/Tokyo')) else 0 end);
grant provena_web,provena_worker,provena_backup to postgres with inherit false,set true;
-- pgTAP is test-only; give the operator schema visibility for assertions here.
grant usage on schema extensions to provena_release_operator;
create function pg_temp.ss(n integer) returns uuid language sql immutable as $fn$
 select ('15100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$fn$;
create temporary table scoped_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on scoped_results to provena_web,provena_worker,provena_migrator,provena_release_operator;

reset role;
insert into auth.users(id) values(pg_temp.ss(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
 (pg_temp.ss(2),pg_temp.ss(1),'scoped-operator@example.test','Synthetic scoped operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
 (pg_temp.ss(10),'Scoped Company','scoped-acceptance-company','UTC',pg_temp.ss(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
 (pg_temp.ss(11),pg_temp.ss(10),'Scoped Role','active','UTC',pg_temp.ss(2));
insert into app.role_brains(id,role_id) values(pg_temp.ss(12),pg_temp.ss(11));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
 content_checksum,section_coverage_json,created_by_member_id) values
 (pg_temp.ss(13),pg_temp.ss(12),1,'human_edit',1,'scoped-synthetic-brain','{}',pg_temp.ss(2));
update app.role_brains set current_version_id=pg_temp.ss(13),latest_approved_version_id=pg_temp.ss(13) where id=pg_temp.ss(12);
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
 config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
 (pg_temp.ss(20),'instantly','global','global','Synthetic scoped Instantly','connected',
 '{"workspace_id":"synthetic-scoped-workspace"}','{}',clock_timestamp(),clock_timestamp(),pg_temp.ss(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,provisioning_started_at,
 provider_connection_id,created_by_member_id) values
 (pg_temp.ss(21),pg_temp.ss(10),pg_temp.ss(11),'scoped.example.test','warming',
 now()-interval '30 days',now()-interval '29 days',pg_temp.ss(20),pg_temp.ss(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,
 warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,provider_connection_id) values
 (pg_temp.ss(22),pg_temp.ss(21),pg_temp.ss(10),'selected','selected@scoped.example.test','Synthetic','Selected','Recruiter',
 'ready',true,now()-interval '28 days',99,pg_temp.ss(20)),
 (pg_temp.ss(23),pg_temp.ss(21),pg_temp.ss(10),'other','other@scoped.example.test','Synthetic','Other','Recruiter',
 'ready',true,now()-interval '28 days',99,pg_temp.ss(20));
-- This lane injects a matching synthetic account observation; identity drift is covered by162.
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.ss(22),'selected@scoped.example.test');
select private.record_sending_inbox_provisioned(pg_temp.ss(23),'other@scoped.example.test');
set local role provena_migrator;
select private.record_sending_mailbox_identity_observation(i.id,i.identity_revision,i.provider_mapping_id,i.email::text,i.first_name,i.last_name,clock_timestamp())
 from app.sending_inboxes i where i.id in(pg_temp.ss(22),pg_temp.ss(23));
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
 (pg_temp.ss(30),pg_temp.ss(10),pg_temp.ss(11),pg_temp.ss(2));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
 (pg_temp.ss(31),pg_temp.ss(30),pg_temp.ss(10),1,1,pg_temp.ss(2),'cpl_edited',repeat('1',64)),
 (pg_temp.ss(32),pg_temp.ss(30),pg_temp.ss(10),2,1,pg_temp.ss(2),'cpl_edited',repeat('2',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
 select v,position,position-1,case when position=1 then 'Synthetic scope subject' end,'<p>Synthetic scoped copy.</p>','[]'
 from unnest(array[pg_temp.ss(31),pg_temp.ss(32)]) v cross join generate_series(1,3) position;
update app.campaigns set status='launched',current_version_id=pg_temp.ss(31),launched_version_id=pg_temp.ss(31),launched_at=now(),
 client_reviewed_version_id=pg_temp.ss(31),client_reviewed_by_member_id=pg_temp.ss(2),client_reviewed_at=now() where id=pg_temp.ss(30);
-- Choose a fixed-offset zone where the real database clock is in the noon hour;
-- tests never inject a caller clock and cannot straddle a window edge at UTC midnight.
update app.sending_policy set send_time_zone=(select name from pg_catalog.pg_timezone_names
 where name like 'Etc/GMT%' and extract(hour from clock_timestamp() at time zone name)=12 order by name limit 1),
 send_weekdays='{1,2,3,4,5,6,7}',window_start_minute=0,window_end_minute=1439 where id;
insert into app.people(id,full_name) values(pg_temp.ss(40),'Selected synthetic recipient'),(pg_temp.ss(41),'Excluded synthetic recipient');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values
 (pg_temp.ss(42),pg_temp.ss(40),'personal','selected@example.test','selected@example.test','verified',now(),now(),now()),
 (pg_temp.ss(43),pg_temp.ss(41),'personal','other@example.test','other@example.test','verified',now(),now(),now());
create temporary table scoped_candidates as select n,person_id,opened.candidacy_id from
 (values(1,pg_temp.ss(40)),(2,pg_temp.ss(41))) source(n,person_id)
 cross join lateral private.open_candidacy(pg_temp.ss(11),source.person_id,'system',null,null,null,null,
 'scoped_fixture',null,now(),null,null) opened;
select private.transition_candidate(candidacy_id,'cpl_approved','member',pg_temp.ss(2),null,null,null,
 'review_action',null,null,null,now(),null,null,null) from scoped_candidates;
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
 select pg_temp.ss(44),pg_temp.ss(30),pg_temp.ss(32),pg_temp.ss(2),'scoped-fixture',now(),
 private.campaign_publication_request_hash(array_agg(candidacy_id order by candidacy_id)) from scoped_candidates;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,selected_contact_method_id)
 select pg_temp.ss(44+n),pg_temp.ss(30),pg_temp.ss(32),pg_temp.ss(44),candidacy_id,pg_temp.ss(11),person_id,'email_eligible',now(),pg_temp.ss(41+n)
 from scoped_candidates;
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id,launch_state,desired_state,desired_generation) values
 (pg_temp.ss(50),pg_temp.ss(30),pg_temp.ss(11),pg_temp.ss(10),pg_temp.ss(22),pg_temp.ss(20),'queued','inactive',1);
insert into scoped_results select 'scope',jsonb_build_object('campaignId',pg_temp.ss(30),'sendingInboxId',pg_temp.ss(22),
 'providerConnectionId',pg_temp.ss(20),'sourceVersionId',pg_temp.ss(32),'providerWorkspaceKey','synthetic-scoped-workspace',
 'providerCredentialSha256','sha256:'||repeat('a',64),'payloadSha256',repeat('b',64),'memberIds',jsonb_build_array(pg_temp.ss(45)),
 'members',jsonb_build_array(jsonb_build_object('campaignMembershipId',pg_temp.ss(45),'contactMethodId',pg_temp.ss(42),'contactValue','selected@example.test')),
 'days',jsonb_agg(jsonb_build_object('policyDay',day_value,'opensAt',to_char(window_start_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'closesAt',to_char(window_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'dailyAllowanceCeiling',3) order by day_value),
 'validFrom',to_char(min(window_start_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'validUntil',to_char(max(window_end_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 from app.sending_policy policy cross join generate_series(0,2) offset_days
 cross join lateral (select (clock_timestamp() at time zone policy.send_time_zone)::date+offset_days as day_value) day
 cross join lateral private.sending_day_window(day_value,policy.send_time_zone,policy.window_start_minute,policy.window_end_minute,policy.send_weekdays) w where policy.id;


-- Establish the original provider identity using the real create claim and
-- settlement doors, before any scoped authority exists.
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
 kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.ss(70),pg_temp.ss(50),pg_temp.ss(30),pg_temp.ss(11),pg_temp.ss(10),'launch','create','pending',1,repeat('c',64),
 jsonb_build_object('schemaVersion',1,'targetState','active','campaignVersionId',pg_temp.ss(31),
 'sendingInboxId',pg_temp.ss(22),'mailboxAddress','selected@scoped.example.test','desiredGeneration',1),pg_temp.ss(2));
insert into scoped_results select 'create',jsonb_build_object('transitionId',t.id,'requestId',t.outbox_event_id,'correlationId',o.correlation_id)
 from app.provider_campaign_transitions t join app.outbox_events o on o.id=t.outbox_event_id where t.id=pg_temp.ss(70);
set local role provena_worker;
insert into scoped_results select 'loaded',private.load_sending_launch_event((value->>'transitionId')::uuid,(value->>'correlationId')::uuid) from scoped_results where name='create';
select is((select value->>'outcome' from scoped_results where name='loaded'),'loaded','original unscoped launch loads');
select private.record_sending_launch_serialization(pg_temp.ss(70),repeat('b',64),repeat('d',64),value->'source',
 '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":1},{"position":3,"providerDelay":1}]') from scoped_results where name='loaded';
insert into scoped_results select 'claim',to_jsonb(claimed) from private.claim_provider_campaign_control(
 (select (value->>'requestId')::uuid from scoped_results where name='create'),pg_temp.ss(80),pg_temp.ss(81),120) claimed;
select private.settle_sending_launch_control((select (value->>'requestId')::uuid from scoped_results where name='create'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'confirmed','readback',pg_temp.ss(83)::text) from scoped_results where name='claim';
select private.finalize_sending_launch(pg_temp.ss(70),(value->>'requestId')::uuid,1) from scoped_results where name='create';
set local role provena_web;
select is((select outcome from private.pause_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(90))),'paused','ordinary Pause preserves the created campaign');
set local role provena_migrator;
insert into scoped_results select 'pause-event',jsonb_build_object('eventId',o.id,'correlationId',o.correlation_id)
 from app.outbox_events o join app.provider_campaign_transitions t on t.id=o.aggregate_id
 where t.provider_campaign_id=pg_temp.ss(50) and t.kind='pause' and o.event_type='provena/provider-command.execute.requested.v1';
set local role provena_worker;
insert into scoped_results select 'pause-candidate',private.load_sending_day_control_candidate(pg_temp.ss(50),(value->>'eventId')::uuid,
 'pause',(value->>'correlationId')::uuid,pg_temp.ss(91),null) from scoped_results where name='pause-event';
select private.enqueue_sending_day_control_candidate(pg_temp.ss(91),pg_temp.ss(50),(value->>'subjectId')::uuid,'pause',repeat('f',64),
 (value->>'desiredGeneration')::bigint,(value->>'controlOrdinal')::bigint,null,null,value->'source',null) from scoped_results where name='pause-candidate';
insert into scoped_results select 'pause-claim',to_jsonb(claimed) from private.claim_provider_campaign_control(pg_temp.ss(91),pg_temp.ss(92),pg_temp.ss(93),120) claimed;
select private.settle_sending_day_control(pg_temp.ss(91),(value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,
 (value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,'confirmed','readback',pg_temp.ss(83)::text,null) from scoped_results where name='pause-claim';
-- The saved new version is pending review; the provider still has acknowledged
-- old copy. Adoption is not permission to claim otherwise or skip Resume.
set local role provena_migrator;
update app.campaigns set current_version_id=pg_temp.ss(32),lock_version=lock_version+1 where id=pg_temp.ss(30);
reset role;

-- Original calendar remains immutable; only the effective timezone changes.
-- A fixed offset keeps every original window below the grant's 24-hour limit,
-- including when the three-day fixture crosses a daylight-saving fall-back.
set local role provena_migrator;
update app.sending_policy set send_time_zone='Etc/GMT+6' where id;
update scoped_results set value=scoped_results.value||calendar.value from (
 select jsonb_build_object('days',jsonb_agg(jsonb_build_object('policyDay',day_value,'opensAt',to_char(window_start_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'closesAt',to_char(window_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'dailyAllowanceCeiling',3) order by day_value),
 'validFrom',to_char(min(window_start_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'validUntil',to_char(max(window_end_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) as value
 from app.sending_policy policy cross join generate_series(0,2) offset_days
 cross join lateral (select (clock_timestamp() at time zone 'Asia/Tokyo')::date+offset_days as day_value) day
 cross join lateral private.sending_day_window(day_value,policy.send_time_zone,policy.window_start_minute,policy.window_end_minute,policy.send_weekdays) w where policy.id
) calendar where name='scope';
create function pg_temp.calendar_observation(prepared jsonb) returns jsonb language sql as $fn$
 select jsonb_build_object('externalCampaignId',prepared->>'externalCampaignId','mailboxEmail',prepared->>'mailboxEmail',
 'payloadSha256',prepared->>'acknowledgedPayloadSha256','status','paused','evergreen',false,'stopOnReply',true,
 'openTracking',false,'linkTracking',false,'unsubscribeHeader',false,'leadCount',0,'leadsComplete',true,'sentCount',0,
 'historyComplete',true,'historyThrough',prepared->>'historyThrough','subsequenceCount',0,'subsequencesComplete',true,'inboundCount',0,'inboundComplete',true);
$fn$;
grant execute on function pg_temp.calendar_observation(jsonb) to provena_release_operator;
set local role provena_release_operator;
insert into scoped_results select 'adopt',private.prepare_scoped_sending_adoption(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(200),pg_temp.ss(201)) from scoped_results where name='scope';
insert into scoped_results select 'grant',private.finish_scoped_sending_adoption((a.value->>'adoptionId')::uuid,s.value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(200),pg_temp.ss(201),pg_temp.calendar_observation(a.value))
 from scoped_results a cross join scoped_results s where a.name='adopt' and s.name='scope';
select is((select value->>'outcome' from scoped_results where name='grant'),'approved','calendar fixture adopts exact existing campaign');
set local role provena_web;
select private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),' {"clientReviewed":true}',pg_temp.ss(230));
reset role;
set local role provena_release_operator;
insert into scoped_results select 'calendar-request',jsonb_build_object('grantId',value->>'grantId','timeZone','Asia/Tokyo','providerCredentialSha256','sha256:'||repeat('a',64)) from scoped_results where name='grant';
insert into scoped_results select 'calendar',private.prepare_scoped_sending_calendar(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(500),pg_temp.ss(501)) from scoped_results where name='calendar-request';
select is(private.finish_scoped_sending_calendar((p.value->>'calendarId')::uuid,r.value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(500),pg_temp.ss(501),pg_temp.calendar_observation(p.value))->>'outcome','amended','discovery fixture has current scoped calendar authority')
 from scoped_results p cross join scoped_results r where p.name='calendar' and r.name='calendar-request';
reset role;
create function pg_temp.planning_case(p_case text) returns jsonb language plpgsql as $case$
declare grant_value uuid;resume_id uuid;event_id uuid;correlation_value uuid;old_day uuid;new_day uuid;l app.mailbox_send_ledger%rowtype;old_inputs jsonb;result jsonb;candidate jsonb;requested record;repair_result text;
begin
 begin
 set local role provena_migrator;
 select (value->>'grantId')::uuid into grant_value from scoped_results where name='grant';
 select id into resume_id from app.provider_campaign_transitions where provider_campaign_id=pg_temp.ss(50) and kind='resume';
 select id,correlation_id into event_id,correlation_value from app.outbox_events where aggregate_id=resume_id and event_type='provena/provider-command.execute.requested.v1';
 if p_case in ('fresh','renewal','renewal_waits') then
  if p_case='renewal' then update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp() where id=resume_id;end if;
  set local role provena_worker;
  if p_case='fresh' then
   candidate:=private.load_scoped_sending_day_control_candidate(pg_temp.ss(50),event_id,'resume',correlation_value,pg_temp.ss(701),grant_value,'sha256:'||repeat('a',64));
   result:=jsonb_build_object('candidate',candidate->>'outcome','sourceAllowance',candidate->'source'->'totalAllowance','authorityAllowance',candidate->'safety'->'scopedAuthority'->'totalAllowance');
  else
   select * into requested from private.list_scoped_sending_day_renewals(grant_value,'sha256:'||repeat('a',64),10);
   result:=jsonb_build_object('renewed',requested.provider_campaign_id is not null);
  end if;
  set local role provena_migrator;
  result:=result||jsonb_build_object('ledgerAllowance',(select total_allowance from app.mailbox_send_ledger where sending_inbox_id=pg_temp.ss(22) and policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date),
   'policyRamp',(select ramp_start from app.sending_policy where id));
 else
  perform private.ensure_mailbox_send_ledger(pg_temp.ss(50),clock_timestamp());
  -- Reproduce the shipped pre-fix calculation as a synthetic unused ledger.
  update app.mailbox_send_ledger set total_allowance=10 where sending_inbox_id=pg_temp.ss(22) and policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date returning * into l;
  select transition_id into old_day from private.request_provider_campaign_day_authorization(pg_temp.ss(50),l.policy_day,3);
  select inputs_json into old_inputs from app.provider_campaign_transitions where id=old_day;
  if p_case='counter' then update app.mailbox_send_ledger set released_count=1 where id=l.id;end if;
  if p_case='control' then
   insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,desired_generation)
   values(pg_temp.ss(710),pg_temp.ss(50),3,'provider_campaign_transition',resume_id,'pause',repeat('a',64),3);
  end if;
  if p_case='admission' then
   insert into app.scoped_sending_effect_admissions(grant_id,control_request_id,owner_token,owner_generation,effect_token,effect_generation,effect_key,valid_until,correlation_id)
   select grant_value,id,pg_temp.ss(711),1,pg_temp.ss(712),1,'synthetic-admission',clock_timestamp()+interval '1 minute',pg_temp.ss(713)
   from app.provider_campaign_control_requests where operation='create';
  end if;
  if p_case='effect' then
   insert into app.idempotency_records(scope,idempotency_key,request_hash,status,claim_token,claim_generation,started_at,expires_at,response_json)
   values('provider_effect:instantly','v1|instantly_campaign_update|'||resume_id::text,'v1|instantly_campaign_update|'||resume_id::text,'processing',pg_temp.ss(714),1,clock_timestamp(),clock_timestamp()+interval '1 minute','{}');
  end if;
  if p_case='serialization' then
   insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation)
   values(pg_temp.ss(50),pg_temp.ss(30),resume_id,pg_temp.ss(32),repeat('b',64),'[]',3);
  end if;
  if p_case='running' then update app.provider_campaign_transitions set state='running' where id=old_day;end if;
  set local role provena_release_operator;
  repair_result:=private.repair_unused_scoped_sending_day_plan(grant_value,'sha256:'||repeat('a',64));
  result:=jsonb_build_object('repair',repair_result);
  if repair_result='repaired' then
   result:=result||jsonb_build_object('retry',private.repair_unused_scoped_sending_day_plan(grant_value,'sha256:'||repeat('a',64)));
   set local role provena_migrator;
   select replacement_transition_id into new_day from app.scoped_sending_day_planning_repairs where ledger_id=l.id;
   result:=result||jsonb_build_object('oldPreserved',(select state='superseded' and inputs_json=old_inputs from app.provider_campaign_transitions where id=old_day),
    'newExact',(select id<>old_day and inputs_json->>'totalAllowance'='3' and state='pending' from app.provider_campaign_transitions where id=new_day),
    'ledgerPreserved',(select id=l.id and ramp_day=l.ramp_day and released_count=l.released_count and sent_count=l.sent_count and policy_snapshot_json=l.policy_snapshot_json and total_allowance=3 from app.mailbox_send_ledger where id=l.id),
    'auditCount',(select count(*) from app.scoped_sending_day_planning_repairs where ledger_id=l.id));
   set local role provena_worker;
   candidate:=private.load_scoped_sending_day_control_candidate(pg_temp.ss(50),old_day,'daily_opening',pg_temp.ss(715),pg_temp.ss(716),grant_value,'sha256:'||repeat('a',64));
   result:=result||jsonb_build_object('oldBlocked',candidate->>'outcome'='blocked');
   candidate:=private.load_scoped_sending_day_control_candidate(pg_temp.ss(50),event_id,'resume',correlation_value,pg_temp.ss(717),grant_value,'sha256:'||repeat('a',64));
   result:=result||jsonb_build_object('candidate',candidate->>'outcome','sourceAllowance',candidate->'source'->'totalAllowance','authorityAllowance',candidate->'safety'->'scopedAuthority'->'totalAllowance');
  else
   set local role provena_migrator;
   result:=result||jsonb_build_object('untouched',(select total_allowance=10 from app.mailbox_send_ledger where id=l.id),
    'auditCount',(select count(*) from app.scoped_sending_day_planning_repairs where ledger_id=l.id));
  end if;
 end if;
 raise exception using errcode='PT005',message='Rollback planning case';
 exception when sqlstate 'PT005' then null;
 end;
 return result;
end
$case$;
select is(pg_temp.planning_case('fresh'),'{"candidate":"candidate","sourceAllowance":3,"authorityAllowance":3,"ledgerAllowance":3,"policyRamp":150}'::jsonb,'canonical Resume candidate caps new ledger to grant3 while preserving policy ramp150 and valid authority');
select is(pg_temp.planning_case('repair'),'{"repair":"repaired","retry":"unchanged","oldPreserved":true,"newExact":true,"ledgerPreserved":true,"auditCount":1,"oldBlocked":true,"candidate":"candidate","sourceAllowance":3,"authorityAllowance":3}'::jsonb,'operator narrows unused10 ledger and supersedes old intent without erasing history or replenishing liability');
select is(pg_temp.planning_case(name),'{"repair":"refused","untouched":true,"auditCount":0}'::jsonb,'planning repair refuses existing '||name) from unnest(array['counter','control','admission','effect','serialization','running']) name;
select is(pg_temp.planning_case('renewal_waits'),'{"renewed":false,"ledgerAllowance":null,"policyRamp":150}'::jsonb,'scoped renewal respects pending interactive Resume ordering');
select is(pg_temp.planning_case('renewal'),'{"renewed":true,"ledgerAllowance":3,"policyRamp":150}'::jsonb,'scoped renewal uses database clock and creates canonical grant-capped day after interactive completion');
select ok(has_function_privilege('provena_release_operator','private.repair_unused_scoped_sending_day_plan(uuid,text)','EXECUTE') and not has_function_privilege('provena_worker','private.repair_unused_scoped_sending_day_plan(uuid,text)','EXECUTE'),'unused historical plan repair is explicit operator-only');
reset role;
select * from finish();
rollback;
