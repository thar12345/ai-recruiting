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

-- Reproduce the complete scoped dispatcher → renewal list → scoped loader path.
-- Seed an already confirmed current activation using the real generic fence,
-- then exercise canonical day no-dispatch settlement twice on its duplicate.
set local role provena_migrator;
update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp()
 where provider_campaign_id=pg_temp.ss(50) and kind='resume';
select private.ensure_mailbox_send_ledger(pg_temp.ss(50),clock_timestamp());
insert into scoped_results select 'retry-day',to_jsonb(requested) from private.request_provider_campaign_day_authorization(
 pg_temp.ss(50),(clock_timestamp() at time zone 'Asia/Tokyo')::date,3) requested;
update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp() where id=(select (value->>'transition_id')::uuid from scoped_results where name='retry-day');
update app.provider_campaigns p set launch_state='live',desired_state='active',observed_state='active',observed_generation=3,
 authorization_state='confirmed',authorized_transition_id=(select (value->>'transition_id')::uuid from scoped_results where name='retry-day'),
 authorized_ledger_day=l.policy_day,confirmed_daily_limit=l.total_allowance,confirmed_window_start_at=l.window_start_at,
 confirmed_window_end_at=l.window_end_at,authorization_confirmed_at=clock_timestamp()
 from app.mailbox_send_ledger l where p.id=pg_temp.ss(50) and l.sending_inbox_id=p.sending_inbox_id and l.policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
insert into scoped_results select 'retry-source',jsonb_build_object('externalId',pg_temp.ss(83)::text,'mailboxEmail','selected@scoped.example.test',
 'policyDay',l.policy_day,'policyRevision',encode(extensions.digest(l.policy_snapshot_json::text,'sha256'),'hex'),
 'policy',l.policy_snapshot_json->'dayPolicy','totalAllowance',l.total_allowance,'copy',jsonb_build_object('versionId',pg_temp.ss(32)))
 from app.mailbox_send_ledger l where sending_inbox_id=pg_temp.ss(22) and policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
insert into scoped_results select 'retry-resume',jsonb_build_object('id',id) from app.provider_campaign_transitions where provider_campaign_id=pg_temp.ss(50) and kind='resume';
set local role provena_worker;
select private.enqueue_provider_campaign_control(pg_temp.ss(801),pg_temp.ss(50),'provider_campaign_transition',(select (value->>'id')::uuid from scoped_results where name='retry-resume'),'activate',repeat('d',64),3);
set local role provena_migrator;
update app.provider_campaign_control_requests set pinned_source_json=(select value from scoped_results where name='retry-source') where id=pg_temp.ss(801);
set local role provena_worker;
insert into scoped_results select 'retry-confirmed-claim',to_jsonb(claimed) from private.claim_provider_campaign_control(pg_temp.ss(801),pg_temp.ss(802),pg_temp.ss(803),120) claimed;
select private.settle_provider_campaign_control(pg_temp.ss(801),pg_temp.ss(802),1,pg_temp.ss(803),1,'confirmed','readback',pg_temp.ss(83)::text);
set local role provena_migrator;
insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,projection,external_id,reason)
 select pg_temp.ss(801),(value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 (value->>'acquired_at')::timestamptz,(value->>'expires_at')::timestamptz,'confirmed','current',pg_temp.ss(83)::text,'readback' from scoped_results where name='retry-confirmed-claim';
set local role provena_worker;
select private.enqueue_provider_campaign_control(pg_temp.ss(804),pg_temp.ss(50),'provider_campaign_transition',(select (value->>'transition_id')::uuid from scoped_results where name='retry-day'),'activate',repeat('e',64),3);
set local role provena_migrator;
update app.provider_campaign_control_requests set pinned_source_json=(select value from scoped_results where name='retry-source') where id=pg_temp.ss(804);
reset role;

create function pg_temp.scoped_retry_case(scenario text) returns jsonb language plpgsql as $case$
declare g uuid;day_id uuid;claim record;renewal record;settlement jsonb;loaded jsonb;result_value jsonb;counter integer;
begin
 begin
  set local role provena_migrator;
  select (value->>'grantId')::uuid into g from scoped_results where name='grant';
  select (value->>'transition_id')::uuid into day_id from scoped_results where name='retry-day';
  set local role provena_worker;
  for counter in 1..2 loop
   select * into claim from private.claim_provider_campaign_control(pg_temp.ss(804),pg_temp.ss(810+counter),pg_temp.ss(820+counter),120);
   settlement:=private.settle_sending_day_control(pg_temp.ss(804),claim.owner_token,claim.owner_generation,
    claim.effect_token,claim.effect_generation,'not_dispatched','not_dispatched',null,null);
   if settlement->>'outcome' is distinct from 'settled' then raise exception 'canonical retry fixture failed: %',settlement;end if;
  end loop;
  set local role provena_migrator;
  if scenario<>'no_dispatch' then
   insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,projection,external_id,reason)
    values(pg_temp.ss(804),pg_temp.ss(831),1,pg_temp.ss(832),1,clock_timestamp(),clock_timestamp()+interval '1 minute',
     case scenario when 'ambiguous' then 'ambiguous' when 'positive' then 'confirmed' else 'rejected_permanently' end,
     case scenario when 'positive' then 'current' else 'evidence_only' end,
     case scenario when 'positive' then pg_temp.ss(83)::text else null end,
     case scenario when 'ambiguous' then 'provider_unknown' when 'positive' then 'readback' else 'definite_rejection' end);
  end if;
  result_value:=jsonb_build_object('receiptCountBefore',(select count(*) from app.provider_campaign_control_settlement_receipts where request_id=pg_temp.ss(804)),
   'noEffect',not exists(select 1 from app.idempotency_records where scope='provider_effect:instantly' and idempotency_key='v1|instantly_campaign_activate|'||day_id::text));
  set local role provena_worker;
  select * into renewal from private.list_scoped_sending_day_renewals(g,'sha256:'||repeat('a',64),10);
  loaded:=private.load_scoped_sending_day_control_candidate(renewal.provider_campaign_id,renewal.transition_id,'daily_opening',pg_temp.ss(840),pg_temp.ss(841),g,'sha256:'||repeat('a',64));
  set local role provena_migrator;
  result_value:=result_value||jsonb_build_object('renewed',renewal.transition_id=day_id,'candidate',loaded->>'outcome',
   'requestState',(select state from app.provider_campaign_control_requests where id=pg_temp.ss(804)),
   'receiptCountAfter',(select count(*) from app.provider_campaign_control_settlement_receipts where request_id=pg_temp.ss(804)),
   'auditCount',(select count(*) from app.audit_events where resource_id=pg_temp.ss(804) and action='sending.redundant_no_dispatch'));
  raise exception using errcode='PT160',message='rollback scoped retry case';
 exception when sqlstate 'PT160' then null;
 end;
 return result_value;
end
$case$;
select is(pg_temp.scoped_retry_case('no_dispatch'),'{"receiptCountBefore":2,"noEffect":true,"renewed":true,"candidate":"complete","requestState":"abandoned","receiptCountAfter":2,"auditCount":1}'::jsonb,
 'full scoped renewal retires duplicate after two canonical no-dispatch retries and preserves both receipts');
select is(pg_temp.scoped_retry_case('ambiguous'),'{"receiptCountBefore":3,"noEffect":true,"renewed":true,"candidate":"complete","requestState":"queued","receiptCountAfter":3,"auditCount":0}'::jsonb,
 'one ambiguous historical receipt prevents retirement even when other attempts prove no dispatch');
select is(pg_temp.scoped_retry_case('positive'),'{"receiptCountBefore":3,"noEffect":true,"renewed":true,"candidate":"complete","requestState":"queued","receiptCountAfter":3,"auditCount":0}'::jsonb,
 'one positive historical receipt prevents retirement');
select is(pg_temp.scoped_retry_case('rejected'),'{"receiptCountBefore":3,"noEffect":true,"renewed":true,"candidate":"complete","requestState":"queued","receiptCountAfter":3,"auditCount":0}'::jsonb,
 'a definite provider rejection is still transport evidence and prevents no-dispatch retirement');
select * from finish();
rollback;
