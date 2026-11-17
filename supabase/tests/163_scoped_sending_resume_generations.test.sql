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
-- Every HTTP observation below is synthetic. The create/adoption/calendar above
-- and all Resume/Pause/control/admission/settlement doors are production SQL.
create function pg_temp.drive_generation(p_kind text,p_generation bigint) returns jsonb language plpgsql as $fn$
declare event_id uuid;correlation_value uuid;grant_value uuid;candidate jsonb;claimed record;
 request_id uuid;result jsonb;readback jsonb;l app.mailbox_send_ledger%rowtype;operations jsonb:='[]';
begin
 set local role provena_migrator;
 select (value->>'grantId')::uuid into grant_value from scoped_results where name='grant';
 select o.id,o.correlation_id into strict event_id,correlation_value
 from app.provider_campaign_transitions t join app.outbox_events o on o.aggregate_id=t.id
 where t.provider_campaign_id=pg_temp.ss(50) and t.kind=p_kind and t.desired_generation=p_generation
 and o.event_type='provena/provider-command.execute.requested.v1';
 for attempt in 1..8 loop
  request_id:=gen_random_uuid();
  set local role provena_worker;
  candidate:=private.load_scoped_sending_day_control_candidate(pg_temp.ss(50),event_id,p_kind,
   correlation_value,request_id,grant_value,'sha256:'||repeat('a',64));
  if candidate->>'outcome'='complete' then return jsonb_build_object('outcome','complete','operations',operations);end if;
  if candidate->>'outcome'<>'candidate' then return jsonb_build_object('stage','candidate','result',candidate,'operations',operations);end if;
  result:=private.enqueue_sending_day_control_candidate(request_id,pg_temp.ss(50),(candidate->>'subjectId')::uuid,
   candidate->>'operation',repeat('e',64),(candidate->>'desiredGeneration')::bigint,(candidate->>'controlOrdinal')::bigint,
   case when candidate->>'operation'='pause' then null else pg_temp.ss(32) end,
   case when candidate->>'operation'='pause' then null else repeat('b',64) end,candidate->'source',
   case when candidate->>'operation'='pause' then null else
   '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":1},{"position":3,"providerDelay":1}]'::jsonb end);
  if result->>'outcome'<>'enqueued' then return jsonb_build_object('stage','enqueue','result',result);end if;
  select * into claimed from private.claim_provider_campaign_control(request_id,gen_random_uuid(),gen_random_uuid(),120);
  if claimed.mode is distinct from 'perform' then return jsonb_build_object('stage','claim','result',to_jsonb(claimed));end if;
  if candidate->>'operation'<>'pause' then
   result:=private.admit_scoped_sending_control(grant_value,request_id,claimed.owner_token,claimed.owner_generation,
    claimed.effect_token,claimed.effect_generation,'sha256:'||repeat('a',64),gen_random_uuid());
   if result->>'outcome'<>'admitted' then return jsonb_build_object('stage','admit','result',result,'operation',candidate->>'operation');end if;
  end if;
  set local role provena_migrator;
  select * into l from app.mailbox_send_ledger where sending_inbox_id=pg_temp.ss(22)
   and policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
  readback:=jsonb_build_object('externalId',pg_temp.ss(83)::text,'sourceVersionId',pg_temp.ss(32),'payloadSha256',repeat('b',64),
   'authorization',jsonb_build_object('providerCampaignId',pg_temp.ss(50),'generation',p_generation,'totalAllowance',l.total_allowance,
    'window',jsonb_build_object('policyDay',l.policy_day,'opensAt',floor(extract(epoch from l.window_start_at)*1000)::bigint,
     'closesAt',floor(extract(epoch from l.window_end_at)*1000)::bigint)));
  set local role provena_worker;
  result:=private.settle_sending_day_control(request_id,claimed.owner_token,claimed.owner_generation,
   claimed.effect_token,claimed.effect_generation,'confirmed','readback',pg_temp.ss(83)::text,readback);
  if result->>'projection'<>'current' then return jsonb_build_object('stage','settle','result',result);end if;
  operations:=operations||jsonb_build_array(candidate->>'operation');
  if p_kind='pause' then return jsonb_build_object('outcome','complete','operations',operations);end if;
 end loop;
 return jsonb_build_object('stage','bounded_loop','operations',operations);
end
$fn$;
insert into scoped_results values('first-live',pg_temp.drive_generation('resume',3));
reset role;
select is((select value->>'outcome' from scoped_results where name='first-live'),'complete','initial reviewed Resume completes through real scoped admission and synthetic readbacks');
set local role provena_migrator;
-- Preserve a spent same-day ledger: a subsequent generation is not a new day.
update app.mailbox_send_ledger set released_count=1,sent_count=1 where sending_inbox_id=pg_temp.ss(22)
 and policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
insert into scoped_results select 'original-grant',to_jsonb(g) from app.scoped_sending_grants g;
insert into scoped_results select 'original-ledger',to_jsonb(l) from app.mailbox_send_ledger l where sending_inbox_id=pg_temp.ss(22)
 and policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
set local role provena_web;
select is((select outcome from private.pause_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(801))),
 'paused','ordinary Pause advances the live generation');
select isnt((select outcome from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),
 '{"clientReviewed":true}',pg_temp.ss(804))),'resumed','unconfirmed Pause cannot authorize a successor');
reset role;
insert into scoped_results values('confirmed-pause',pg_temp.drive_generation('pause',4));
reset role;
select is((select value->>'outcome' from scoped_results where name='confirmed-pause'),'complete','ordinary Pause has a real current confirmed control receipt');

create function pg_temp.resume_case(p_case text) returns text language plpgsql as $fn$
declare answer text;lock_value bigint;grant_value uuid;
begin
 begin
  set local role provena_migrator;
  select id into grant_value from app.scoped_sending_grants;
  select lock_version into lock_value from app.campaigns where id=pg_temp.ss(30);
  if p_case='actor' then update app.members set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.ss(2);
  elsif p_case='copy' then update app.campaigns set current_version_id=pg_temp.ss(31) where id=pg_temp.ss(30);
  elsif p_case='workspace' then update app.provider_connections set config_json='{"workspace_id":"changed"}' where id=pg_temp.ss(20);
  elsif p_case='policy' then update app.sending_policy set ramp_start=ramp_start+1 where id;
  elsif p_case='contact' then update app.contact_methods set normalized_value='changed@example.test',value='changed@example.test' where id=pg_temp.ss(42);
  elsif p_case='revoked' then
   set local role provena_release_operator;
   perform private.revoke_scoped_sending_grant(grant_value,pg_temp.ss(2),pg_temp.ss(1),'Synthetic revoked case',gen_random_uuid(),gen_random_uuid());
  elsif p_case='expired' then
   -- Model elapsed time only in this rolled-back synthetic fixture. Production
   -- authority history is immutable; no runtime caller has this table access.
   alter table app.scoped_sending_calendar_amendments disable trigger immutable_scoped_history;
   update app.scoped_sending_calendar_amendments set valid_until=clock_timestamp()-interval '1 second' where grant_id=grant_value;
   alter table app.scoped_sending_calendar_amendments enable trigger immutable_scoped_history;
  elsif p_case='held_effect' then
   insert into app.idempotency_records(scope,idempotency_key,request_hash,status,claim_token,claim_generation,started_at,expires_at,response_json)
   values('provider_effect:instantly','synthetic-unknown-held-effect','synthetic-unknown-held-effect','processing',gen_random_uuid(),1,clock_timestamp(),clock_timestamp()+interval '1 minute','{}');
  elsif p_case='stale' then lock_value:=lock_value-1;
  end if;
  set local role provena_web;
  select outcome into answer from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),lock_value,pg_temp.ss(32),
   '{"clientReviewed":true}',pg_temp.ss(802));
  raise exception using errcode='P0002',message='rollback isolated refusal case';
 exception when sqlstate 'P0002' then null;
 end;
 return answer;
end
$fn$;
select isnt(pg_temp.resume_case('actor'),'resumed','revoked actor cannot authorize a successor');
select isnt(pg_temp.resume_case('copy'),'resumed','changed copy cannot authorize a successor');
select isnt(pg_temp.resume_case('workspace'),'resumed','changed provider workspace cannot authorize a successor');
select isnt(pg_temp.resume_case('policy'),'resumed','changed effective policy cannot authorize a successor');
select isnt(pg_temp.resume_case('contact'),'resumed','changed frozen recipient address cannot authorize a successor');
select isnt(pg_temp.resume_case('revoked'),'resumed','revoked grant cannot authorize a successor');
select isnt(pg_temp.resume_case('expired'),'resumed','shortened effective calendar expiry prevents a successor');
select isnt(pg_temp.resume_case('held_effect'),'resumed','uncertain processing provider effect prevents a successor');
select isnt(pg_temp.resume_case('stale'),'resumed','stale human CAS cannot authorize a successor');
-- A fully elapsed daily window is distinct from the final multi-day expiry.
-- This isolated fixture models an already-approved short daily window; all
-- temporal fixture changes and the successful intent roll back together.
create function pg_temp.outside_window_case() returns jsonb language plpgsql as $fn$
declare g app.scoped_sending_grants%rowtype;policy app.sending_policy%rowtype;days_value jsonb;
 result jsonb;answer text;authority jsonb;event_id uuid;correlation_value uuid;candidate jsonb;transition_id uuid;blocked boolean:=false;
begin
 begin
  set local role provena_migrator;
  select * into g from app.scoped_sending_grants;
  update app.sending_policy set window_start_minute=case when extract(hour from clock_timestamp() at time zone send_time_zone)=0 then 120 else 0 end,
   window_end_minute=case when extract(hour from clock_timestamp() at time zone send_time_zone)=0 then 121 else 1 end
   where id returning * into policy;
  select jsonb_agg(jsonb_build_object('policyDay',entry->>'policyDay','opensAt',w.window_start_at,'closesAt',w.window_end_at,
   'dailyAllowanceCeiling',(entry->>'dailyAllowanceCeiling')::integer) order by entry->>'policyDay') into days_value
  from app.scoped_sending_calendar_amendments a cross join lateral jsonb_array_elements(a.days_json) entry
  cross join lateral private.sending_day_window((entry->>'policyDay')::date,policy.send_time_zone,
   policy.window_start_minute,policy.window_end_minute,policy.send_weekdays) w where a.grant_id=g.id;
  alter table app.scoped_sending_calendar_amendments disable trigger immutable_scoped_history;
  update app.scoped_sending_calendar_amendments set effective_policy_json=to_jsonb(policy),days_json=days_value,
   valid_from=(days_value->0->>'opensAt')::timestamptz,valid_until=(days_value->2->>'closesAt')::timestamptz where grant_id=g.id;
  alter table app.scoped_sending_calendar_amendments enable trigger immutable_scoped_history;
  set local role provena_web;
  select outcome into answer from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),
   '{"clientReviewed":true}',pg_temp.ss(807));
  set local role provena_migrator;
  authority:=private.current_scoped_sending_authority(g.id,g.provider_credential_sha256);
  select t.id,o.id,o.correlation_id into transition_id,event_id,correlation_value from app.provider_campaign_transitions t
   join app.outbox_events o on o.aggregate_id=t.id and o.event_type='provena/provider-command.execute.requested.v1'
   where t.provider_campaign_id=g.provider_campaign_id and t.kind='resume' and t.desired_generation=5;
  set local role provena_worker;
  candidate:=private.load_scoped_sending_day_control_candidate(g.provider_campaign_id,event_id,'resume',correlation_value,
   pg_temp.ss(808),g.id,g.provider_credential_sha256);
  set local role provena_migrator;
  begin
   insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,desired_generation)
   select pg_temp.ss(809),g.provider_campaign_id,coalesce(max(control_ordinal),0)+1,'provider_campaign_transition',transition_id,'update',repeat('f',64),5
   from app.provider_campaign_control_requests where provider_campaign_id=g.provider_campaign_id;
  exception when check_violation then blocked:=true;
  end;
  result:=jsonb_build_object('resume',answer,'authorityAbsent',authority is null,'candidate',candidate->>'outcome',
   'positiveControlBlocked',blocked,'receiptCount',(select count(*) from app.scoped_sending_generation_successors),
   'dailyWindowClosed',not(clock_timestamp()>=(days_value->0->>'opensAt')::timestamptz and clock_timestamp()<(days_value->0->>'closesAt')::timestamptz),
   'finalExpiryFuture',clock_timestamp()<(days_value->2->>'closesAt')::timestamptz);
  raise exception using errcode='P0002',message='rollback outside-window scenario';
 exception when sqlstate 'P0002' then null;
 end;
 return result;
end
$fn$;
insert into scoped_results values('outside-window',pg_temp.outside_window_case());
reset role;
select is((select value from scoped_results where name='outside-window'),
 '{"resume":"resumed","authorityAbsent":true,"candidate":"blocked","positiveControlBlocked":true,"receiptCount":1,"dailyWindowClosed":true,"finalExpiryFuture":true}'::jsonb,
 'outside the daily window human Resume records intent while discovery and positive control admission stay closed');
set local role provena_web;
select is((select outcome from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),
 '{"clientReviewed":true}',pg_temp.ss(803))),'resumed','ordinary reviewed Resume authorizes generation five under the same grant');
reset role;
select is((select count(*)::integer from app.scoped_sending_generation_successors),1,'exactly one immutable successor receipt exists');
select is((select generation from app.scoped_sending_generation_successors),5::bigint,'receipt names only the new human generation');
select is((select to_jsonb(g) from app.scoped_sending_grants g),(select value from scoped_results where name='original-grant'),
 'original grant, lifetime reservation and expiry are not rewritten');
set local role provena_migrator;
select is((select private.current_scoped_sending_authority(g.id,g.provider_credential_sha256)->>'generation' from app.scoped_sending_grants g),'5','authority projects the exact latest successor');
set local role provena_web;
select isnt((select outcome from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),
 '{"clientReviewed":true}',pg_temp.ss(803))),'resumed','repeated Resume cannot append another generation');
reset role;
select is((select count(*)::integer from app.scoped_sending_generation_successors),1,'repeated Resume retains one receipt');
insert into scoped_results values('successor-live',pg_temp.drive_generation('resume',5));
reset role;
select is((select value->>'outcome' from scoped_results where name='successor-live'),'complete','successor uses real discover/enqueue/claim/admit/settle and completes');
select is((select jsonb_build_object('released',released_count,'sent',sent_count,'allowance',total_allowance)
 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.ss(22) and policy_day=(clock_timestamp() at time zone 'Asia/Tokyo')::date),
 '{"released":1,"sent":1,"allowance":3}'::jsonb,'same-day counters and total ceiling survive Pause and Resume');
select is((select count(*)::integer from app.scoped_sending_grants),1,'Resume never reissues authority');
select is((select sum(reserved_liability)::integer from app.scoped_sending_grant_members),3,'existing lifetime recipient liability is not replenished');
select is((select count(*)::integer from app.send_release_batches),0,'Resume does not upload or debit another release batch');
set local role provena_migrator;
select throws_ok($sql$delete from app.scoped_sending_generation_successors$sql$,'23514',
 'Scoped sending authority history is immutable.','generation provenance cannot be deleted');
select ok(not has_function_privilege('provena_worker','private.prepare_scoped_sending_resume_generation(uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_web','private.append_scoped_sending_resume_generation(jsonb,uuid,uuid,uuid)','EXECUTE'),
 'runtime callers cannot bypass ordinary human Resume to mint a generation');
set local role provena_web;
select is((select outcome from private.pause_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(805))),
 'paused','second ordinary Pause advances to generation six');
reset role;
select is(pg_temp.drive_generation('pause',6)->>'outcome','complete','second ordinary Pause is confirmed through the same owner');
set local role provena_web;
select is((select outcome from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),
 '{"clientReviewed":true}',pg_temp.ss(806))),'resumed','a later human Resume extends the same exact generation chain');
reset role;
select is((select jsonb_agg(jsonb_build_array(previous_generation,pause_generation,generation) order by generation)
 from app.scoped_sending_generation_successors),'[[3,4,5],[5,6,7]]'::jsonb,'append-only chain retains both prior Pause and Resume generations');
set local role provena_migrator;
select is((select private.current_scoped_sending_authority(g.id,g.provider_credential_sha256)->>'generation' from app.scoped_sending_grants g),
 '7','only the latest authorized generation is projected');
reset role;
select is((select count(*)::integer from app.scoped_sending_grants),1,'multiple Resumes still retain one original grant');
select * from finish();
rollback;
