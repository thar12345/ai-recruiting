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

select is((select count(*)::integer from pg_catalog.pg_class
 where relnamespace='app'::regnamespace and relname like 'scoped_sending_%' and relkind='r' and relrowsecurity),17,
 'all seventeen scoped ledgers have default-deny RLS');
select ok(not exists(select 1 from pg_catalog.pg_class relation
 cross join unnest(array['public','anon','authenticated','service_role','provena_web','provena_worker','provena_release_operator']) caller(name)
 where relation.relnamespace='app'::regnamespace and relation.relname like 'scoped_sending_%' and relation.relkind='r'
 and has_table_privilege(caller.name,relation.oid,'SELECT,INSERT,UPDATE,DELETE')),
 'runtime and operator roles have no direct scoped ledger access');
select is((select count(*)::integer from pg_catalog.pg_class relation
 where relation.relnamespace='app'::regnamespace and relation.relname like 'scoped_sending_%' and relation.relkind='r'
 and has_table_privilege('provena_backup',relation.oid,'SELECT')
 and not has_table_privilege('provena_backup',relation.oid,'INSERT,UPDATE,DELETE')),17,
 'backup may restore all seventeen ledgers through its read-only export');
select ok(not exists(select 1 from (values
 ('private.recheck_sending_launch_control_pre_scoped(uuid,uuid,bigint,uuid,bigint)'),
 ('private.recheck_sending_day_control_pre_scoped(uuid,uuid,bigint,uuid,bigint)'),
 ('private.load_sending_launch_event_pre_scoped(uuid,uuid)'),
 ('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)'),
 ('private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'),
 ('private.check_scoped_sending_stop_claim(uuid,uuid,bigint,uuid,bigint,boolean)')) f(signature)
 cross join unnest(array['public','anon','authenticated','service_role','provena_web','provena_worker','provena_release_operator','provena_backup']) caller(name)
 where has_function_privilege(caller.name,f.signature,'EXECUTE')),
 'renamed legacy functions cannot bypass scope through a runtime or operator identity');
select ok(has_function_privilege('provena_release_operator','private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_worker','private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_web','private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_migrator','private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid)','EXECUTE'),
 'only the dedicated operator door may mint scope');
set local role provena_migrator;
select is(private.scoped_json_has_keys('[]',array['a']),false,'array input is refused without evaluating object keys');
select is(private.scoped_json_has_keys('null',array['a']),false,'JSON null input is refused');
select is(private.scoped_json_has_keys('{"a":1,"b":2}',array['a']),false,'unexpected authority keys are refused');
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
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
 (pg_temp.ss(30),pg_temp.ss(10),pg_temp.ss(11),pg_temp.ss(2));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
 (pg_temp.ss(31),pg_temp.ss(30),pg_temp.ss(10),1,1,pg_temp.ss(2),'cpl_edited',repeat('1',64)),
 (pg_temp.ss(32),pg_temp.ss(30),pg_temp.ss(10),2,1,pg_temp.ss(2),'cpl_edited',repeat('2',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
 select v,position,position-1,case when position=1 then 'Synthetic scope subject' end,'<p>Synthetic scoped copy.</p>','[]'
 from unnest(array[pg_temp.ss(31),pg_temp.ss(32)]) v cross join generate_series(1,3) position;
update app.campaigns set status='paused',current_version_id=pg_temp.ss(32),launched_version_id=pg_temp.ss(31),launched_at=now(),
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
 (pg_temp.ss(50),pg_temp.ss(30),pg_temp.ss(11),pg_temp.ss(10),pg_temp.ss(23),pg_temp.ss(20),'queued','inactive',1);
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

-- Each probe case rolls back, preserving the independent grant lifecycle below.
reset role;
select ok(not exists(select 1 from (values('private.prepare_scoped_sending_health_probe(jsonb)'),
 ('private.finish_scoped_sending_health_probe(uuid,jsonb,jsonb)')) f(signature)
 cross join unnest(array['public','anon','authenticated','service_role','provena_web','provena_worker','provena_backup','provena_migrator']) caller(name)
 where has_function_privilege(caller.name,f.signature,'EXECUTE'))
 and has_function_privilege('provena_release_operator','private.prepare_scoped_sending_health_probe(jsonb)','EXECUTE')
 and not has_function_privilege('provena_release_operator','private.scoped_sending_health_probe_connection(jsonb)','EXECUTE'),
 'health refresh has only bounded operator doors, never runtime or direct helper access');
create function pg_temp.scoped_health_case(p_case text) returns jsonb language plpgsql as $case$
declare request jsonb; prepared jsonb; finished jsonb; observation jsonb:='{"status":"connected","errorCode":null}';
  result jsonb; old_health timestamptz; old_config jsonb;
begin
 begin
  set local role provena_migrator;
  update app.provider_connections set last_health_check_at=clock_timestamp()-interval '2 hours' where id=pg_temp.ss(20);
  select last_health_check_at,config_json into old_health,old_config from app.provider_connections where id=pg_temp.ss(20);
  request:=jsonb_build_object('projectRef','awlmdhtbmdygijyshhyp','campaignId',pg_temp.ss(30),'sendingInboxId',pg_temp.ss(22),
    'providerConnectionId',pg_temp.ss(20),'providerWorkspaceKey','synthetic-scoped-workspace','providerCredentialSha256','sha256:'||repeat('a',64),
    'actorMemberId',pg_temp.ss(2),'actorAuthUserId',pg_temp.ss(1),'correlationId',pg_temp.ss(400));
  if p_case='array' then request:='[]'; end if;
  if p_case='bad_uuid' then request:=jsonb_set(request,'{campaignId}','"not-a-uuid"'); end if;
  if p_case='bad_actor' then request:=jsonb_set(request,'{actorAuthUserId}',to_jsonb(pg_temp.ss(99))); end if;
  if p_case='bad_workspace' then request:=jsonb_set(request,'{providerWorkspaceKey}','"unrelated-workspace"'); end if;
  if p_case='bad_project' then request:=jsonb_set(request,'{projectRef}','"abcdefghijklmnopqrst"'); end if;
  if p_case='bad_input' then request:=request||'{"observedAt":"2099-01-01"}'; end if;
  set local role provena_release_operator;
  prepared:=private.prepare_scoped_sending_health_probe(request);
  result:=jsonb_build_object('prepare',prepared->>'outcome');
  if prepared->>'outcome'='ready' then
    result:=result||jsonb_build_object('deadlineBounded',(prepared->>'expiresAt')::timestamptz between clock_timestamp() and clock_timestamp()+interval '61 seconds');
    if p_case='duplicate' then
      result:=result||jsonb_build_object('duplicate',private.prepare_scoped_sending_health_probe(request)->>'outcome');
    end if;
    set local role provena_migrator;
    if p_case='revoked' then update app.provider_connections set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.ss(20); end if;
    if p_case='workspace_drift' then update app.provider_connections set config_json=jsonb_set(config_json,'{workspace_id}','"changed"') where id=pg_temp.ss(20); end if;
    if p_case='worker_probe_drift' then
      set local role provena_worker;
      perform private.record_provider_connection_probe('instantly','disconnected','provider_authentication_failed');
      set local role provena_migrator;
      select last_health_check_at into old_health from app.provider_connections where id=pg_temp.ss(20);
    end if;
    if p_case='version_drift' then update app.provider_connections set updated_at=clock_timestamp()+interval '1 second' where id=pg_temp.ss(20); end if;
    if p_case='actor_drift' then update app.members set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.ss(2); end if;
    if p_case='mailbox_drift' then update app.sending_inboxes set provider_connection_id=null where id=pg_temp.ss(22); end if;
    if p_case='expired' then update app.provider_connections set config_json=jsonb_set(config_json,'{scopedSendingHealthProbeV1,expiresAt}',to_jsonb(clock_timestamp()-interval '1 second')) where id=pg_temp.ss(20); end if;
    if p_case='request_drift' then request:=jsonb_set(request,'{providerCredentialSha256}',to_jsonb('sha256:'||repeat('b',64))); end if;
    if p_case='malformed_observation' then observation:='{"status":"connected","errorCode":"provider_authentication_failed"}'; end if;
    if p_case='disconnected' then observation:='{"status":"disconnected","errorCode":"provider_authentication_failed"}'; end if;
    set local role provena_release_operator;
    finished:=private.finish_scoped_sending_health_probe((prepared->>'probeId')::uuid,request,observation);
    result:=result||jsonb_build_object('finish',finished->>'outcome');
    if p_case='replay' then result:=result||jsonb_build_object('replay',private.finish_scoped_sending_health_probe((prepared->>'probeId')::uuid,request,observation)->>'outcome'); end if;
  end if;
  set local role provena_migrator;
  result:=result||jsonb_build_object('freshened',(select last_health_check_at>old_health from app.provider_connections where id=pg_temp.ss(20)),
    'noGrant',(select count(*)=0 from app.scoped_sending_grants),'noCapabilities',(select count(*)=0 from app.sending_release_capability_evidence));
  if p_case='worker_probe_drift' then result:=result||jsonb_build_object('competingStatusPreserved',
    (select status='disconnected' and last_error_code='provider_authentication_failed' from app.provider_connections where id=pg_temp.ss(20))); end if;
  if finished->>'outcome'='recorded' then result:=result||jsonb_build_object('leaseConsumed',
    (select not config_json ? 'scopedSendingHealthProbeV1' from app.provider_connections where id=pg_temp.ss(20)),
    'canonicalStatus',(select status::text from app.provider_connections where id=pg_temp.ss(20))); end if;
  raise exception using errcode='PT002',message='Roll back synthetic health case';
 exception when sqlstate 'PT002' then null;
 end;
 return result;
end
$case$;
select is(pg_temp.scoped_health_case(name),'{"prepare":"refused","freshened":false,"noGrant":true,"noCapabilities":true}'::jsonb,
 'health preflight refuses '||name) from unnest(array['array','bad_uuid','bad_actor','bad_workspace','bad_project','bad_input']) name;
select is(pg_temp.scoped_health_case(name),'{"prepare":"ready","deadlineBounded":true,"finish":"refused","freshened":false,"noGrant":true,"noCapabilities":true}'::jsonb,
 'health finalization refuses '||name||' without freshening') from unnest(array['revoked','workspace_drift','version_drift','actor_drift','mailbox_drift','expired','request_drift','malformed_observation']) name;
select is(pg_temp.scoped_health_case('worker_probe_drift'),'{"prepare":"ready","deadlineBounded":true,"finish":"refused","freshened":false,"noGrant":true,"noCapabilities":true,"competingStatusPreserved":true}'::jsonb,
 'canonical worker health probe invalidates the operator lease and its result remains authoritative');
select is(pg_temp.scoped_health_case('connected'),'{"prepare":"ready","deadlineBounded":true,"finish":"recorded","freshened":true,"noGrant":true,"noCapabilities":true,"leaseConsumed":true,"canonicalStatus":"connected"}'::jsonb,
 'bounded connected health refresh uses canonical state and creates no grant or capability');
select is(pg_temp.scoped_health_case('disconnected'),'{"prepare":"ready","deadlineBounded":true,"finish":"recorded","freshened":true,"noGrant":true,"noCapabilities":true,"leaseConsumed":true,"canonicalStatus":"disconnected"}'::jsonb,
 'negative provider health is recorded truthfully');
select is(pg_temp.scoped_health_case('duplicate'),'{"prepare":"ready","deadlineBounded":true,"duplicate":"refused","finish":"recorded","freshened":true,"noGrant":true,"noCapabilities":true,"leaseConsumed":true,"canonicalStatus":"connected"}'::jsonb,
 'an active probe lease refuses a second concurrent probe');
select is(pg_temp.scoped_health_case('replay'),'{"prepare":"ready","deadlineBounded":true,"finish":"recorded","replay":"refused","freshened":true,"noGrant":true,"noCapabilities":true,"leaseConsumed":true,"canonicalStatus":"connected"}'::jsonb,
 'consumed probe cannot replay a later health timestamp');

-- This lane injects a matching synthetic account observation; identity drift is covered by162.
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.ss(22),'selected@scoped.example.test');
select private.record_sending_inbox_provisioned(pg_temp.ss(23),'other@scoped.example.test');
set local role provena_migrator;
select private.record_sending_mailbox_identity_observation(i.id,i.identity_revision,i.provider_mapping_id,i.email::text,i.first_name,i.last_name,clock_timestamp())
 from app.sending_inboxes i where i.id in(pg_temp.ss(22),pg_temp.ss(23));
set local role provena_release_operator;
select is(private.approve_scoped_sending_grant('[]',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(60),pg_temp.ss(61))->>'outcome','refused','malformed approval writes no intent');
insert into scoped_results select 'wrong-actor',private.approve_scoped_sending_grant(value,pg_temp.ss(2),pg_temp.ss(99),pg_temp.ss(60),pg_temp.ss(61)) from scoped_results where name='scope';
select is((select value->>'outcome' from scoped_results where name='wrong-actor'),'refused','approval checks the active Member pair');
insert into scoped_results select 'approved',private.approve_scoped_sending_grant(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(60),pg_temp.ss(61)) from scoped_results where name='scope';
select is((select value->>'outcome' from scoped_results where name='approved'),'approved','pending-review approval reserves one exact cohort');
insert into scoped_results select 'replayed',private.approve_scoped_sending_grant(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(60),pg_temp.ss(61)) from scoped_results where name='scope';
select is((select value->>'outcome' from scoped_results where name='replayed'),'replayed','exact approval replay writes nothing');
select is(private.approve_scoped_sending_grant((select value from scoped_results where name='scope'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(62),pg_temp.ss(61))->>'outcome','conflict','a second grant cannot refill the same campaign liability');
set local role provena_migrator;
select is((select count(*)::integer from app.scoped_sending_grants),1,'replay and conflict preserve one grant');
select is((select sum(reserved_liability)::integer from app.scoped_sending_grant_members),3,'one frozen member reserves all three lifetime obligations');
select is((select count(*)::integer from app.scoped_sending_stop_obligations),3,'every approved calendar close already owns a durable stop obligation');
select is((select count(*)::integer from app.sending_release_capability_evidence),0,'scoped approval fabricates no general capability evidence');
select is(private.current_scoped_sending_authority((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64)),null::jsonb,'paused pending review cannot authorize positive work');
select throws_ok($sql$ update app.scoped_sending_grants set lifetime_liability_limit=9 $sql$,'23514','Scoped sending authority history is immutable.','grant lifetime liability cannot be increased');
select throws_ok($sql$ delete from app.scoped_sending_grant_members $sql$,'23514','Scoped sending authority history is immutable.','frozen member liability cannot be deleted and refunded');
set local role provena_web;
insert into scoped_results select 'unreviewed-resume',to_jsonb(r) from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),'{"clientReviewed":false}',pg_temp.ss(63)) r;
select is((select value->>'outcome' from scoped_results where name='unreviewed-resume'),'client_review_required','ordinary Resume still requires review of edited copy');
insert into scoped_results select 'resumed',to_jsonb(r) from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),'{"clientReviewed":true}',pg_temp.ss(64)) r;
select is((select value->>'outcome' from scoped_results where name='resumed'),'resumed','ordinary reviewed Resume advances the selected provider generation');
set local role provena_migrator;
insert into scoped_results select 'authority',private.current_scoped_sending_authority((value->>'grantId')::uuid,'sha256:'||repeat('a',64)) from scoped_results where name='approved';
select is((select value->>'kind' from scoped_results where name='authority'),'scoped_acceptance_v1','reviewed Resume produces distinct scoped permission');
select ok(not (select value ? 'verifiedCapabilities' from scoped_results where name='authority'),'scoped permission never becomes seven capability assertions');
select is((select desired_generation::integer from app.provider_campaigns where id=pg_temp.ss(50)),1,'Resume leaves the unselected mailbox generation alone');
select is((select count(*)::integer from app.provider_campaign_transitions where provider_campaign_id=pg_temp.ss(50)),0,'Resume appends no unrelated mailbox transition');
select is((select count(*)::integer from app.provider_campaign_transitions where campaign_id=pg_temp.ss(30) and kind='join'),1,'only the selected absent remote campaign gets one join');
select is(private.current_scoped_sending_authority((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('c',64)),null::jsonb,'a rotated credential cannot consume prior scope');
set local role provena_worker;
insert into scoped_results select 'unbound-provider-scope',private.load_scoped_sending_provider_scope((value->>'grantId')::uuid,'sha256:'||repeat('a',64)) from scoped_results where name='approved';
select is((select value->>'outcome' from scoped_results where name='unbound-provider-scope'),'ready','live provider scope loads before external campaign binding');
select is((select value->>'externalCampaignId' from scoped_results where name='unbound-provider-scope'),null::text,'pre-create provider scope has no invented remote identity');
insert into scoped_results select 'selected-work',private.list_scoped_sending_work((value->>'grantId')::uuid,'sha256:'||repeat('a',64),25) from scoped_results where name='approved';
select is((select jsonb_array_length(value->'memberIds') from scoped_results where name='selected-work'),1,'worker discovery returns only the frozen cohort');
select is((select count(*)::integer from private.list_scoped_sending_sync_mailboxes((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64))),1,'health synchronization touches only the selected mailbox');
-- Real protected create/admission/binding lifecycle with synthetic readback.
set local role provena_migrator;
insert into scoped_results select 'join',jsonb_build_object('transitionId',t.id,'requestId',t.outbox_event_id,'correlationId',o.correlation_id,
 'providerCampaignId',t.provider_campaign_id,'generation',t.desired_generation)
 from app.provider_campaign_transitions t join app.outbox_events o on o.id=t.outbox_event_id
 where t.campaign_id=pg_temp.ss(30) and t.kind='join';
set local role provena_worker;
insert into scoped_results select 'launch-loaded',private.load_sending_launch_event((value->>'transitionId')::uuid,(value->>'correlationId')::uuid)
 from scoped_results where name='join';
select is((select value->>'outcome' from scoped_results where name='launch-loaded'),'loaded','selected create loads through the shipping protected door');
insert into scoped_results select 'serialized',private.record_sending_launch_serialization(
 (select (value->>'transitionId')::uuid from scoped_results where name='join'),repeat('b',64),repeat('d',64),value->'source',
 '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":1},{"position":3,"providerDelay":1}]')
 from scoped_results where name='launch-loaded';
select is((select value->>'outcome' from scoped_results where name='serialized'),'recorded','create pins immutable payload matching approval');
insert into scoped_results select 'create-claim',to_jsonb(claimed) from private.claim_provider_campaign_control(
 (select (value->>'requestId')::uuid from scoped_results where name='join'),pg_temp.ss(80),pg_temp.ss(81),120) claimed;
select is((select value->>'mode' from scoped_results where name='create-claim'),'perform','first create claim enters the real ordered effect lane');
insert into scoped_results select 'general-denied',private.admit_sending_release_effect(
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
select is((select value->>'outcome' from scoped_results where name='general-denied'),'denied','general admission cannot consume scoped permission');
insert into scoped_results select 'create-admitted',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
select is((select value->>'outcome' from scoped_results where name='create-admitted'),'admitted','scoped admission binds exact owner, effect, serialization and day');
insert into scoped_results select 'create-replayed',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
select is((select value->>'admissionId' from scoped_results where name='create-replayed'),
 (select value->>'admissionId' from scoped_results where name='create-admitted'),'an exact live admission replay reuses its immutable receipt');
insert into scoped_results select 'create-stale',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 pg_temp.ss(99),(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
select is((select value->>'outcome' from scoped_results where name='create-stale'),'denied','stale owner cannot reuse a prior admission');
insert into scoped_results select 'create-settled',private.settle_sending_launch_control(
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'confirmed','readback',pg_temp.ss(83)::text) from scoped_results where name='create-claim';
select is((select value->>'outcome' from scoped_results where name='create-settled'),'settled','synthetic confirmed create settles through the shipping function');
insert into scoped_results select 'finalized',private.finalize_sending_launch((value->>'transitionId')::uuid,(value->>'requestId')::uuid,(value->>'generation')::bigint)
 from scoped_results where name='join';
set local role provena_migrator;
select is((select external_campaign_id from app.scoped_sending_campaign_bindings),pg_temp.ss(83)::text,'confirmed admitted create permanently binds the provider identity');
set local role provena_worker;
select is(private.load_scoped_sending_provider_scope((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64))->>'externalCampaignId',pg_temp.ss(83)::text,'provider scope reload agrees with exact confirmed remote campaign binding');
set local role provena_migrator;
insert into scoped_results select 'day-command',jsonb_build_object('providerCampaignId',t.provider_campaign_id,'eventId',o.id,'correlationId',o.correlation_id)
 from app.provider_campaign_transitions t join app.outbox_events o on o.aggregate_id=t.id
 where t.campaign_id=pg_temp.ss(30) and o.event_type='provena/provider-command.execute.requested.v1';
set local role provena_worker;
insert into scoped_results select 'day-candidate',private.load_scoped_sending_day_control_candidate(
 (value->>'providerCampaignId')::uuid,(value->>'eventId')::uuid,'join',(value->>'correlationId')::uuid,pg_temp.ss(190),
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64))
 from scoped_results where name='day-command';
select is((select value->>'outcome' from scoped_results where name='day-candidate'),'candidate','confirmed create exposes the shipping day configuration candidate');
select is((select value->'safety'->'scopedAuthority'->>'grantId' from scoped_results where name='day-candidate'),
 (select value->>'grantId' from scoped_results where name='approved'),'day candidate carries the exact independent scoped authority');
select ok(not (select value->'safety' ? 'verifiedCapabilities' from scoped_results where name='day-candidate'),'day candidate does not fabricate general verified capabilities');
insert into scoped_results select 'day-enqueued',private.enqueue_sending_day_control_candidate(
 (value->>'requestId')::uuid,(select (value->>'providerCampaignId')::uuid from scoped_results where name='join'),(value->>'subjectId')::uuid,value->>'operation',
 repeat('e',64),(value->>'desiredGeneration')::bigint,(value->>'controlOrdinal')::bigint,
 (value->'source'->'copy'->>'versionId')::uuid,repeat('b',64),value->'source',
 '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":1},{"position":3,"providerDelay":1}]')
 from scoped_results where name='day-candidate';
select is((select value->>'outcome' from scoped_results where name='day-enqueued'),'enqueued','day configuration uses the ordinary protected enqueue');
insert into scoped_results select 'day-claim',to_jsonb(claimed) from private.claim_provider_campaign_control(
 (select (value->>'requestId')::uuid from scoped_results where name='day-candidate'),pg_temp.ss(91),pg_temp.ss(92),120) claimed;
select is((select value->>'mode' from scoped_results where name='day-claim'),'perform','pending day configuration acquires its real ordered claim');
insert into scoped_results select 'day-admitted',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='day-candidate'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(93)) from scoped_results where name='day-claim';
select is((select value->>'outcome' from scoped_results where name='day-admitted'),'admitted','scoped admission accepts the canonical pending configure-day transition');
set local role provena_migrator;
select is((select state from app.provider_campaign_transitions where id=(select (value->>'subjectId')::uuid from scoped_results where name='day-candidate')),'pending','configuration admission does not invent a running projection');
set local role provena_worker;
insert into scoped_results select 'day-unsent',private.settle_sending_day_control(
 (select (value->>'requestId')::uuid from scoped_results where name='day-candidate'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'not_dispatched','not_dispatched',null,null) from scoped_results where name='day-claim';
select is((select value->>'outcome' from scoped_results where name='day-unsent'),'settled','synthetic configure claim closes with proven non-dispatch');
insert into scoped_results select 'day-retry-claim',to_jsonb(claimed) from private.claim_provider_campaign_control(
 (select (value->>'requestId')::uuid from scoped_results where name='day-candidate'),pg_temp.ss(94),pg_temp.ss(95),120) claimed;
select is((select value->>'mode' from scoped_results where name='day-retry-claim'),'perform','proven non-dispatch can acquire a fresh claim on the same day control');
insert into scoped_results select 'day-retry-admitted',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='day-candidate'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(96)) from scoped_results where name='day-retry-claim';
select is((select value->>'outcome' from scoped_results where name='day-retry-admitted'),'admitted','a fresh currently valid retry earns its own immutable admission');
select isnt((select value->>'admissionId' from scoped_results where name='day-retry-admitted'),
 (select value->>'admissionId' from scoped_results where name='day-admitted'),'fresh claim evidence does not rewrite the original receipt');
set local role provena_migrator;
select is((select count(*)::integer from app.scoped_sending_effect_admissions where control_request_id=(select (value->>'requestId')::uuid from scoped_results where name='day-candidate')),2,'both admitted attempt histories survive retry');
set local role provena_worker;
insert into scoped_results select 'day-retry-confirmed',private.settle_sending_day_control(
 (select (value->>'requestId')::uuid from scoped_results where name='day-candidate'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'confirmed','readback',pg_temp.ss(83)::text,
 (select jsonb_build_object('externalId',pg_temp.ss(83)::text,'sourceVersionId',pg_temp.ss(32),'payloadSha256',repeat('b',64),
   'authorization',jsonb_build_object('providerCampaignId',(value->>'providerCampaignId')::uuid,
    'generation',(value->>'generation')::bigint,'totalAllowance',10,
    'window',(select jsonb_build_object('policyDay',value->'safety'->'scopedAuthority'->>'policyDay',
      'opensAt',value->'safety'->'scopedAuthority'->'opensAt','closesAt',value->'safety'->'scopedAuthority'->'closesAt')
      from scoped_results where name='day-candidate'))) from scoped_results where name='join'))
 from scoped_results where name='day-retry-claim';
select is((select value->>'projection' from scoped_results where name='day-retry-confirmed'),'current','confirmed exact configure readback projects current authorization');
set local role provena_migrator;
select ok((select acknowledged_at is not null from app.provider_campaign_serializations
 where transition_id=(select (value->>'subjectId')::uuid from scoped_results where name='day-candidate')),
 'exact confirmed configure readback acknowledges its new serialization for ordinary release');
set local role provena_release_operator;
insert into scoped_results select 'revoked',private.revoke_scoped_sending_grant((value->>'grantId')::uuid,pg_temp.ss(2),pg_temp.ss(1),'Synthetic safety stop',pg_temp.ss(70),pg_temp.ss(71)) from scoped_results where name='approved';
select is((select value->>'outcome' from scoped_results where name='revoked'),'revoked','operator revocation persists exact stop intent');
select is(private.revoke_scoped_sending_grant((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(2),pg_temp.ss(1),'Synthetic safety stop',pg_temp.ss(70),pg_temp.ss(71))->>'outcome','replayed','revocation replay adds no second stop');
set local role provena_migrator;
select is(private.current_scoped_sending_authority((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64)),null::jsonb,'revocation immediately closes positive authority');
select is((select sum(reserved_liability)::integer from app.scoped_sending_grant_members),3,'revocation retains original liability');
set local role provena_worker;
select is((select count(*)::integer from private.list_scoped_sending_stops((select (value->>'grantId')::uuid from scoped_results where name='approved'),25)),1,'negative cleanup is discoverable with no positive authority or credential');
select is(private.record_scoped_sending_failure((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64),pg_temp.ss(72)),'recorded','a provider-scope failure leaves an independent durable stop');
select is(private.record_scoped_sending_failure((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64),pg_temp.ss(72)),'replayed','failure retry cannot replenish authority or duplicate cleanup');
-- Expired/revoked permission does not prevent owned negative cleanup. A
-- provably undispatched pause is retryable and cannot manufacture completion.
set local role provena_migrator;
insert into scoped_results select 'stop-id',jsonb_build_object('obligationId',id) from app.scoped_sending_stop_obligations where reason='revoked';
set local role provena_worker;
insert into scoped_results select 'stop-loaded',private.load_scoped_sending_stop_control((value->>'obligationId')::uuid,pg_temp.ss(90),pg_temp.ss(91))
 from scoped_results where name='stop-id';
select is((select value->>'outcome' from scoped_results where name='stop-loaded'),'control','revoked grant still loads exact owned pause intent');
insert into scoped_results select 'stop-claim',to_jsonb(claimed) from private.claim_provider_campaign_control(pg_temp.ss(90),pg_temp.ss(92),pg_temp.ss(93),120) claimed;
select is((select value->>'outcome' from scoped_results where name='stop-claim'),'claimed','negative cleanup uses the ordinary ordered claim');
insert into scoped_results select 'stop-unsent',private.settle_scoped_sending_stop_control(pg_temp.ss(90),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'not_dispatched','not_dispatched',null) from scoped_results where name='stop-claim';
select is((select value->>'projection' from scoped_results where name='stop-unsent'),'evidence_only','pretransport stop refusal records no false provider success');
set local role provena_migrator;
select is((select count(*)::integer from app.scoped_sending_stop_receipts),0,'known-unsent cleanup leaves the obligation outstanding');
set local role provena_worker;
insert into scoped_results select 'stop-reclaim',to_jsonb(claimed) from private.claim_provider_campaign_control(pg_temp.ss(90),pg_temp.ss(94),pg_temp.ss(95),120) claimed;
select is((select value->>'mode' from scoped_results where name='stop-reclaim'),'perform','a known-unsent negative effect can be retried under fresh fences');
insert into scoped_results select 'stop-confirmed',private.settle_scoped_sending_stop_control(pg_temp.ss(90),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'confirmed','readback',pg_temp.ss(83)::text) from scoped_results where name='stop-reclaim';
select is((select value->>'projection' from scoped_results where name='stop-confirmed'),'current','exact confirmed owned pause closes its stop obligation');
set local role provena_migrator;
select is((select count(*)::integer from app.scoped_sending_stop_receipts),1,'only proven stop completion gets a durable receipt');
select is((select observed_state from app.provider_campaigns where id=(select (value->>'providerCampaignId')::uuid from scoped_results where name='approved')),'paused','provider projection follows confirmed cleanup readback');
set local role provena_worker;
select is(private.load_scoped_sending_stop_control((select (value->>'obligationId')::uuid from scoped_results where name='stop-id'),pg_temp.ss(96),pg_temp.ss(97))->>'outcome',
 'complete','duplicate cleanup delivery replays completion without new work');
-- Each scenario rolls its mutations back inside the helper while retaining
-- measured results, so both schedules start from the same real scoped fixture.
reset role;
create function pg_temp.scoped_stop_supersession_case(p_ambiguous boolean)
returns jsonb language plpgsql as $case$
declare result jsonb:='{}'; obligation uuid;provider_id uuid;campaign_lock bigint;
  old_generation bigint;before_projection jsonb;loaded jsonb;claimed record;settled jsonb;
  pause_result record;ordinary_event uuid;ordinary_correlation uuid;candidate jsonb;
  request_id uuid:=pg_temp.ss(301);ordinary_request uuid:=pg_temp.ss(306);
begin
  begin
    set local role provena_migrator;
    select id into obligation from app.scoped_sending_stop_obligations where reason='failure';
    select id,desired_generation into provider_id,old_generation from app.provider_campaigns
      where sending_inbox_id=pg_temp.ss(22);
    set local role provena_worker;
    loaded:=private.load_scoped_sending_stop_control(obligation,request_id,pg_temp.ss(302));
    if p_ambiguous then
      select * into claimed from private.claim_provider_campaign_control(request_id,pg_temp.ss(303),pg_temp.ss(304),30);
      settled:=private.settle_scoped_sending_stop_control(request_id,claimed.owner_token,claimed.owner_generation,
        claimed.effect_token,claimed.effect_generation,'ambiguous','readback_unknown',null);
      result:=result||jsonb_build_object('originalAmbiguity',settled->>'projection');
      -- Model an expired retained effect; full worker acceptance separately
      -- waits for the actual lease clock rather than changing timestamps.
      set local role provena_migrator;
      update app.idempotency_records set started_at=clock_timestamp()-interval '1 minute'
        where scope='provider_effect:instantly' and idempotency_key='v1|instantly_campaign_pause|'||obligation::text;
    end if;
    set local role provena_migrator;
    select lock_version into campaign_lock from app.campaigns where id=pg_temp.ss(30);
    set local role provena_web;
    select * into pause_result from private.pause_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),campaign_lock,pg_temp.ss(305));
    result:=result||jsonb_build_object('pause',pause_result.outcome);
    set local role provena_migrator;
    select o.id,o.correlation_id into ordinary_event,ordinary_correlation from app.outbox_events o
      join app.provider_campaign_transitions t on t.id=o.aggregate_id
      where t.provider_campaign_id=provider_id and t.kind='pause'
        and o.event_type='provena/provider-command.execute.requested.v1';
    select jsonb_build_object('state',observed_state,'generation',observed_generation,'launch',launch_state)
      into before_projection from app.provider_campaigns where id=provider_id;
    set local role provena_worker;
    candidate:=private.load_sending_day_control_candidate(provider_id,ordinary_event,'pause',ordinary_correlation,ordinary_request,null);
    perform private.enqueue_sending_day_control_candidate(ordinary_request,provider_id,(candidate->>'subjectId')::uuid,'pause',
      repeat('f',64),(candidate->>'desiredGeneration')::bigint,(candidate->>'controlOrdinal')::bigint,null,null,candidate->'source',null);
    select * into claimed from private.claim_provider_campaign_control(ordinary_request,pg_temp.ss(307),pg_temp.ss(308),30);
    result:=result||jsonb_build_object('successorBefore',claimed.outcome);
    loaded:=private.load_scoped_sending_stop_control(obligation,pg_temp.ss(309),pg_temp.ss(310));
    result:=result||jsonb_build_object('historicalLoaded',loaded->>'outcome',
      'originalGenerationPreserved',(loaded->'intent'->>'desiredGeneration')::bigint=old_generation);
    select * into claimed from private.claim_provider_campaign_control(request_id,pg_temp.ss(311),pg_temp.ss(312),30);
    if p_ambiguous then
      result:=result||jsonb_build_object('historicalMode',claimed.mode);
      settled:=private.recheck_scoped_sending_stop_control(request_id,claimed.owner_token,claimed.owner_generation,
        claimed.effect_token,claimed.effect_generation);
      result:=result||jsonb_build_object('historicalPerform',settled->>'outcome');
      settled:=private.settle_scoped_sending_stop_control(request_id,claimed.owner_token,claimed.owner_generation,
        claimed.effect_token,claimed.effect_generation,'confirmed','readback',pg_temp.ss(83)::text);
      result:=result||jsonb_build_object('historicalProjection',settled->>'projection');
      set local role provena_migrator;
      result:=result||jsonb_build_object('receipt',(select count(*)=1 from app.scoped_sending_stop_receipts where obligation_id=obligation),
        'projectionUnchanged',(select jsonb_build_object('state',observed_state,'generation',observed_generation,'launch',launch_state)=before_projection from app.provider_campaigns where id=provider_id));
      set local role provena_worker;
      loaded:=private.load_scoped_sending_stop_control(obligation,pg_temp.ss(313),pg_temp.ss(314));
      result:=result||jsonb_build_object('finalLoad',loaded->>'outcome');
    else
      result:=result||jsonb_build_object('untouchedRetirement',claimed.outcome);
      loaded:=private.load_scoped_sending_stop_control(obligation,pg_temp.ss(313),pg_temp.ss(314));
      result:=result||jsonb_build_object('freshLoad',loaded->>'outcome',
        'freshGeneration',(loaded->'intent'->>'desiredGeneration')::bigint=old_generation+1);
    end if;
    select * into claimed from private.claim_provider_campaign_control(ordinary_request,pg_temp.ss(315),pg_temp.ss(316),30);
    result:=result||jsonb_build_object('successorAfter',claimed.outcome,'successorMode',claimed.mode);
    raise exception using errcode='PT001',message='Rollback this synthetic concurrency schedule.';
  exception when sqlstate 'PT001' then null;
  end;
  return result;
end
$case$;
insert into scoped_results values('stop-superseded-untouched',pg_temp.scoped_stop_supersession_case(false));
insert into scoped_results values('stop-superseded-ambiguous',pg_temp.scoped_stop_supersession_case(true));
select is((select value from scoped_results where name='stop-superseded-untouched'),
 '{"pause":"paused","successorBefore":"predecessor_unresolved","historicalLoaded":"control","originalGenerationPreserved":true,"untouchedRetirement":"stale","freshLoad":"control","freshGeneration":true,"successorAfter":"claimed","successorMode":"perform"}'::jsonb,
 'ordinary Pause can retire an untouched older scoped stop and claim its own ordered control');
select is((select value from scoped_results where name='stop-superseded-ambiguous'),
 '{"originalAmbiguity":"evidence_only","pause":"paused","successorBefore":"predecessor_unresolved","historicalLoaded":"control","originalGenerationPreserved":true,"historicalMode":"reconcile","historicalPerform":"blocked","historicalProjection":"evidence_only","receipt":true,"projectionUnchanged":true,"finalLoad":"complete","successorAfter":"claimed","successorMode":"perform"}'::jsonb,
 'ambiguous superseded scoped stop reconciles without a second physical Pause or a newer-generation projection');

reset role;
select * from finish();
rollback;
