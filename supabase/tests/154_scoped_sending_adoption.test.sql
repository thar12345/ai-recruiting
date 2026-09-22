-- Scoped authority is permission, never general provider capability evidence.
-- Synthetic PostgreSQL lifecycle; no provider transport or real contact data.
begin;
select no_plan();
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
 'closesAt',to_char(window_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'dailyAllowanceCeiling',30) order by day_value),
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

select ok(has_function_privilege('provena_release_operator','private.prepare_scoped_sending_adoption(jsonb,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_worker','private.prepare_scoped_sending_adoption(jsonb,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_release_operator','private.approve_scoped_sending_adoption_grant(uuid,jsonb,uuid,uuid,uuid,uuid)','EXECUTE'),
 'only bounded operator doors expose adoption, never internal grant bypass');

create function pg_temp.adoption_case(p_case text) returns jsonb language plpgsql as $case$
declare scope jsonb;prepared jsonb;observation jsonb;finished jsonb;result jsonb:='{}';adoption_id uuid;key_value uuid:=pg_temp.ss(200);
begin
 begin
 select value into scope from scoped_results where name='scope';
 set local role provena_migrator;
 if p_case='pending_control' then
  insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,desired_generation)
   select pg_temp.ss(999),provider_campaign_id,3,subject_kind,subject_id,'pause',repeat('e',64),desired_generation from app.provider_campaign_control_requests where id=pg_temp.ss(91);
 end if;
 if p_case='historical_positive' then
  insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,desired_generation,state,resolution,projection,external_id,reason,settled_at)
   select pg_temp.ss(999),provider_campaign_id,3,subject_kind,subject_id,'activate',repeat('e',64),desired_generation,'settled','confirmed','current',external_id,'readback',clock_timestamp()
   from app.provider_campaign_control_requests where operation='create';
 end if;
 if p_case='mapping_conflict' then
  update app.provider_object_mappings set deleted_at=clock_timestamp() where internal_id=pg_temp.ss(50);
 end if;
 set local role provena_release_operator;
 prepared:=private.prepare_scoped_sending_adoption(scope,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(200),pg_temp.ss(201));
 result:=jsonb_build_object('prepare',prepared->>'outcome');
 if prepared->>'outcome'='ready' then
  adoption_id:=(prepared->>'adoptionId')::uuid;
  observation:=jsonb_build_object('externalCampaignId',prepared->>'externalCampaignId','mailboxEmail',prepared->>'mailboxEmail',
   'payloadSha256',prepared->>'acknowledgedPayloadSha256','status','paused','evergreen',false,'stopOnReply',true,
   'openTracking',false,'linkTracking',false,'unsubscribeHeader',false,'leadCount',0,'leadsComplete',true,'sentCount',0,
   'historyComplete',true,'historyThrough',prepared->>'historyThrough','subsequenceCount',0,'subsequencesComplete',true,'inboundCount',0,'inboundComplete',true);
  if p_case='duplicate' then result:=result||jsonb_build_object('duplicate',private.prepare_scoped_sending_adoption(scope,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(202),pg_temp.ss(201))->>'outcome');end if;
  if p_case='partial' then observation:=jsonb_set(observation,'{historyComplete}','false');end if;
  if p_case='sent' then observation:=jsonb_set(observation,'{sentCount}','1');end if;
  if p_case='leads' then observation:=jsonb_set(observation,'{leadCount}','1');end if;
  if p_case='subsequence' then observation:=jsonb_set(observation,'{subsequenceCount}','1');end if;
  if p_case='inbound' then observation:=jsonb_set(observation,'{inboundCount}','1');end if;
  if p_case='wrong_payload' then observation:=jsonb_set(observation,'{payloadSha256}',to_jsonb(repeat('f',64)));end if;
  if p_case='forged_ticket' then adoption_id:=pg_temp.ss(999);end if;
  if p_case='scope_changed' then scope:=jsonb_set(scope,'{payloadSha256}',to_jsonb(repeat('f',64)));end if;
  set local role provena_migrator;
  if p_case='expired' then
   -- A separate append-only expired synthetic ticket; no clock or existing
   -- authority/history row is edited to manufacture expiration.
   insert into app.scoped_sending_adoption_checks(id,campaign_id,provider_campaign_id,actor_member_id,actor_auth_user_id,idempotency_key,correlation_id,scope_sha256,snapshot_json,issued_at,expires_at)
   select pg_temp.ss(998),campaign_id,provider_campaign_id,actor_member_id,actor_auth_user_id,pg_temp.ss(202),correlation_id,scope_sha256,snapshot_json,
    date_trunc('milliseconds',clock_timestamp())-interval '61 seconds',date_trunc('milliseconds',clock_timestamp())-interval '1 second'
   from app.scoped_sending_adoption_checks where id=adoption_id;
   adoption_id:=pg_temp.ss(998);key_value:=pg_temp.ss(202);
  end if;
  if p_case='copy_changed' then update app.campaigns set current_version_id=pg_temp.ss(31),lock_version=lock_version+1 where id=pg_temp.ss(30);end if;
  if p_case='generation_changed' then update app.provider_campaigns set desired_generation=desired_generation+1 where id=pg_temp.ss(50);end if;
  if p_case='connection_changed' then update app.provider_connections set updated_at=clock_timestamp()+interval '1 second' where id=pg_temp.ss(20);end if;
  if p_case='actor_revoked' then update app.members set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.ss(2);end if;
  set local role provena_release_operator;
  finished:=private.finish_scoped_sending_adoption(adoption_id,scope,pg_temp.ss(2),pg_temp.ss(1),key_value,pg_temp.ss(201),observation);
  result:=result||jsonb_build_object('finish',finished->>'outcome');
  if p_case='prepare_replay' then result:=result||jsonb_build_object('prepareReplay',private.prepare_scoped_sending_adoption(scope,pg_temp.ss(2),pg_temp.ss(1),key_value,pg_temp.ss(201))->>'outcome');end if;
  if p_case='existing_grant' then result:=result||jsonb_build_object('secondGrant',private.prepare_scoped_sending_adoption(scope,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(205),pg_temp.ss(201))->>'outcome');end if;
  if p_case='replay' then result:=result||jsonb_build_object('replay',private.finish_scoped_sending_adoption(adoption_id,scope,pg_temp.ss(2),pg_temp.ss(1),key_value,pg_temp.ss(201),observation)->>'outcome');end if;
  if finished->>'outcome'='approved' then
   set local role provena_migrator;
   result:=result||jsonb_build_object('oldCreatePreserved',(select count(*)=1 from app.provider_campaign_control_requests where operation='create' and resolution='confirmed'),
    'noFakeAdmission',(select count(*)=0 from app.scoped_sending_effect_admissions),
    'exactBinding',(select external_campaign_id=pg_temp.ss(83)::text from app.scoped_sending_campaign_bindings),
    'pendingReview',private.current_scoped_sending_authority((finished->>'grantId')::uuid,'sha256:'||repeat('a',64)) is null);
   set local role provena_web;
   result:=result||jsonb_build_object('unreviewedResume',(select outcome from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),'{"clientReviewed":false}',pg_temp.ss(202))),
    'reviewedResume',(select outcome from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),'{"clientReviewed":true}',pg_temp.ss(203))));
   set local role provena_migrator;
   result:=result||jsonb_build_object('usesUpdate',(select count(*)=1 from app.provider_campaign_transitions where provider_campaign_id=pg_temp.ss(50) and kind='resume' and step='update'),
    'sameMapping',(select m.external_id=pg_temp.ss(83)::text from app.provider_campaigns p join app.provider_object_mappings m on m.id=p.provider_mapping_id where p.id=pg_temp.ss(50)));
  end if;
 end if;
 set local role provena_migrator;
 result:=result||jsonb_build_object('grants',(select count(*) from app.scoped_sending_grants),'generalEvidence',(select count(*) from app.sending_release_capability_evidence));
 raise exception using errcode='PT001',message='Rollback synthetic adoption case';
 exception when sqlstate 'PT001' then null;
 end;
 return result;
end
$case$;
select is(pg_temp.adoption_case(name),'{"prepare":"ready","finish":"refused","grants":0,"generalEvidence":0}'::jsonb,'adoption refuses '||name)
 from unnest(array['partial','sent','leads','subsequence','inbound','wrong_payload','forged_ticket','scope_changed','copy_changed','generation_changed','connection_changed','actor_revoked','expired']) name;
select is(pg_temp.adoption_case('pending_control'),'{"prepare":"refused","grants":0,"generalEvidence":0}'::jsonb,'pending provider control cannot be adopted');
select is(pg_temp.adoption_case('historical_positive'),'{"prepare":"refused","grants":0,"generalEvidence":0}'::jsonb,'past positive dispatch excludes never-sent adoption');
select is(pg_temp.adoption_case('mapping_conflict'),'{"prepare":"refused","grants":0,"generalEvidence":0}'::jsonb,'deleted provider mapping cannot be adopted');
select is(pg_temp.adoption_case('happy'),'{"prepare":"ready","finish":"approved","grants":1,"generalEvidence":0,"oldCreatePreserved":true,"noFakeAdmission":true,"exactBinding":true,"pendingReview":true,"unreviewedResume":"client_review_required","reviewedResume":"resumed","usesUpdate":true,"sameMapping":true}'::jsonb,'adoption preserves old create and exact binding; reviewed Resume updates without creating');
select is(pg_temp.adoption_case('duplicate')->>'duplicate','refused','competing preflight cannot acquire a second live ticket');
select is(pg_temp.adoption_case('replay')->>'replay','replayed','lost finalization response replays the same grant');
select is(pg_temp.adoption_case('prepare_replay')->>'prepareReplay','replayed','operator retry replays durable approval before any provider read');
select is(pg_temp.adoption_case('existing_grant')->>'secondGrant','refused','another approval cannot replace or replenish adopted scope');

-- Canonical subject rows, not labels, establish ownership of unrelated work.
create function pg_temp.seed_workspace_effect(p_kind text) returns uuid language plpgsql as $seed$
declare effect_key text;policy jsonb:='{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":0,"windowEndMinute":1439},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}';
begin
 if p_kind in ('unrelated_work','unrelated_batch','unrelated_resume') then
  insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id)
   values(pg_temp.ss(400),pg_temp.ss(30),pg_temp.ss(11),pg_temp.ss(10),pg_temp.ss(23),pg_temp.ss(20));
  insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json)
   values(pg_temp.ss(401),pg_temp.ss(400),pg_temp.ss(30),pg_temp.ss(11),pg_temp.ss(10),'join','create','pending',1,repeat('a',64),
   jsonb_build_object('schemaVersion',1,'targetState','active','campaignVersionId',pg_temp.ss(32),'sendingInboxId',pg_temp.ss(23),'mailboxAddress','other@scoped.example.test','desiredGeneration',1));
  effect_key:='v1|instantly_campaign_create|'||pg_temp.ss(401)::text;
  if p_kind in ('unrelated_batch','unrelated_resume') then
   insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation)
    values(pg_temp.ss(402),pg_temp.ss(400),pg_temp.ss(30),pg_temp.ss(401),pg_temp.ss(32),repeat('a',64),'[]',1);
   insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day)
    values(pg_temp.ss(10),pg_temp.ss(23),current_date,policy,'UTC',date_trunc('day',now()),date_trunc('day',now())+interval '23 hours 59 minutes',10,1);
   insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,provider_campaign_id,sending_inbox_id,ledger_day,
    run_id,slot_key,request_hash,serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,frozen_member_count,excluded_json,correlation_id)
    values(pg_temp.ss(403),pg_temp.ss(10),pg_temp.ss(11),pg_temp.ss(30),pg_temp.ss(32),pg_temp.ss(400),pg_temp.ss(23),current_date,
     pg_temp.ss(404),'synthetic-unrelated',repeat('a',64),pg_temp.ss(402),1,'{}',policy,1,'{"schemaVersion":1,"excluded":[]}',pg_temp.ss(405));
   effect_key:='v1|instantly_leads_add|'||pg_temp.ss(403)::text;
   if p_kind='unrelated_resume' then
    insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,idempotency_key,company_id,sending_inbox_id,release_batch_id,released_at)
     select pg_temp.ss(406),id,campaign_version_id,candidacy_id,person_id,'email',selected_contact_method_id,'pending',pg_temp.ss(20),'synthetic-unrelated',pg_temp.ss(10),pg_temp.ss(23),pg_temp.ss(403),now()
     from app.campaign_memberships where id=pg_temp.ss(46);
    insert into app.enrollment_control_transitions(id,sequence_enrollment_id,provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,person_id,contact_method_id,
     kind,cause,control_generation,desired_target,request_hash,actor_kind)
     values(pg_temp.ss(407),pg_temp.ss(406),pg_temp.ss(400),pg_temp.ss(30),pg_temp.ss(11),pg_temp.ss(10),pg_temp.ss(46),pg_temp.ss(41),pg_temp.ss(43),
      'resume','mailbox_health',1,'active',repeat('a',64),'system');
    effect_key:='v1|instantly_lead_resume|'||pg_temp.ss(407)::text;
   end if;
  end if;
 elsif p_kind='target_work' then effect_key:='v1|instantly_campaign_update|'||pg_temp.ss(70)::text;
 else effect_key:='v1|instantly_leads_add|'||pg_temp.ss(499)::text;
 end if;
 insert into app.idempotency_records(id,scope,idempotency_key,request_hash,status,claim_token,claim_generation,started_at,expires_at,response_json)
  values(pg_temp.ss(410),'provider_effect:instantly',effect_key,effect_key,'processing',pg_temp.ss(411),3,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day',
   '{"state":"ambiguous","reasonCode":"synthetic_uncertainty"}');
 return pg_temp.ss(410);
end
$seed$;

create function pg_temp.workspace_case(p_case text) returns jsonb language plpgsql as $case$
declare scope jsonb;result jsonb;bound jsonb;observed text:=pg_temp.ss(300)::text;effect_id uuid;effect_before jsonb;
begin
 begin
 set local role provena_migrator;
 select jsonb_set(value,'{providerWorkspaceKey}',to_jsonb(observed)) into scope from scoped_results where name='scope';
 update app.provider_connections set config_json='{}' where id=pg_temp.ss(20);
 if p_case in ('unrelated_work','unrelated_batch','unrelated_resume','target_work','unknown_work') then
  effect_id:=pg_temp.seed_workspace_effect(p_case);
  select to_jsonb(e) into effect_before from app.idempotency_records e where id=effect_id;
 end if;
 if p_case='target_control' then
  insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,subject_kind,subject_id,operation,request_hash,desired_generation)
   select pg_temp.ss(499),provider_campaign_id,3,subject_kind,subject_id,'pause',repeat('e',64),desired_generation from app.provider_campaign_control_requests where id=pg_temp.ss(91);
 end if;
 if p_case='mismatch' then update app.provider_connections set config_json=jsonb_build_object('workspace_id',pg_temp.ss(301)::text) where id=pg_temp.ss(20);end if;
 if p_case='actor_revoked' then update app.members set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.ss(2);end if;
 if p_case='disconnected' then update app.provider_connections set status='disconnected',last_error_code='provider_authentication_failed' where id=pg_temp.ss(20);end if;
 if p_case='wrong_observation' then observed:=pg_temp.ss(301)::text;end if;
 set local role provena_release_operator;
 result:=jsonb_build_object('prepare',private.prepare_scoped_sending_adoption(scope,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(310),pg_temp.ss(311))->>'outcome');
 bound:=private.bind_scoped_sending_adoption_workspace(scope,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(310),pg_temp.ss(311),observed);
 result:=result||jsonb_build_object('bind',bound->>'outcome');
 if bound->>'outcome'='bound' then
  result:=result||jsonb_build_object('replay',private.bind_scoped_sending_adoption_workspace(scope,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(310),pg_temp.ss(311),observed)->>'outcome',
   'readyAfter',private.prepare_scoped_sending_adoption(scope,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(310),pg_temp.ss(311))->>'outcome');
 end if;
 set local role provena_migrator;
 if effect_id is not null then result:=result||jsonb_build_object('effectPreserved',(select to_jsonb(e)=effect_before from app.idempotency_records e where id=effect_id));end if;
 result:=result||jsonb_build_object('audits',(select count(*) from app.audit_events where action='sending.adoption_workspace_bound'),
  'grants',(select count(*) from app.scoped_sending_grants),'evidence',(select count(*) from app.sending_release_capability_evidence));
 raise exception using errcode='PT002',message='Rollback workspace case';
 exception when sqlstate 'PT002' then null;
 end;
 return result;
end
$case$;
select is(pg_temp.workspace_case('happy'),'{"prepare":"workspace_required","bind":"bound","replay":"replayed","readyAfter":"ready","audits":1,"grants":0,"evidence":0}'::jsonb,'fresh workspace bootstrap binds once, audits IDs, and grants no sending permission');
select is(pg_temp.workspace_case(name),'{"prepare":"workspace_required","bind":"bound","replay":"replayed","readyAfter":"ready","effectPreserved":true,"audits":1,"grants":0,"evidence":0}'::jsonb,'durably unrelated '||name||' does not block identity bootstrap or change its liability') from unnest(array['unrelated_work','unrelated_batch']) name;
select is(pg_temp.workspace_case('unrelated_resume'),'{"prepare":"workspace_required","bind":"bound","replay":"replayed","readyAfter":"refused","effectPreserved":true,"audits":1,"grants":0,"evidence":0}'::jsonb,'unrelated provider resume is preserved; same local campaign enrollment still independently blocks adoption');
select is(pg_temp.workspace_case(name),'{"prepare":"refused","bind":"refused","effectPreserved":true,"audits":0,"grants":0,"evidence":0}'::jsonb,'workspace bootstrap refuses '||name||' and leaves liability unchanged') from unnest(array['target_work','unknown_work']) name;
select is(pg_temp.workspace_case('target_control'),'{"prepare":"refused","bind":"refused","audits":0,"grants":0,"evidence":0}'::jsonb,'queued target control still blocks first workspace binding');
select is(pg_temp.workspace_case('mismatch'),'{"prepare":"refused","bind":"refused","audits":0,"grants":0,"evidence":0}'::jsonb,'workspace mismatch never overwrites existing account identity');
select is(pg_temp.workspace_case('wrong_observation'),'{"prepare":"workspace_required","bind":"refused","audits":0,"grants":0,"evidence":0}'::jsonb,'provider observation must match exact requested workspace');
select is(pg_temp.workspace_case(name),'{"prepare":"refused","bind":"refused","audits":0,"grants":0,"evidence":0}'::jsonb,'workspace bootstrap refuses '||name) from unnest(array['actor_revoked','disconnected']) name;

set local role provena_release_operator;
insert into scoped_results select 'history-ticket',private.prepare_scoped_sending_adoption(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(320),pg_temp.ss(321)) from scoped_results where name='scope';
select is(private.admit_scoped_sending_adoption_history((select (value->>'adoptionId')::uuid from scoped_results where name='history-ticket'),
 (select value from scoped_results where name='scope'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(320),pg_temp.ss(321))->>'outcome','admitted','operator history shares the canonical endpoint budget');
select is(private.record_scoped_sending_adoption_history_cooldown((select (value->>'adoptionId')::uuid from scoped_results where name='history-ticket'),
 (select value from scoped_results where name='scope'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(320),pg_temp.ss(321),60000)->>'outcome','recorded','observed provider429 establishes bounded shared cooldown');
select is(private.admit_scoped_sending_adoption_history((select (value->>'adoptionId')::uuid from scoped_results where name='history-ticket'),
 (select value from scoped_results where name='scope'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(320),pg_temp.ss(321))->>'outcome','refused','subsequent operator email read honors shared cooldown');
reset role;
select * from finish();
rollback;
