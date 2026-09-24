-- Scoped authority is permission, never general provider capability evidence.
-- Synthetic PostgreSQL lifecycle; no provider transport or real contact data.
begin;
select no_plan();
grant provena_web,provena_worker,provena_backup to postgres with inherit false,set true;
-- pgTAP is test-only; give the operator schema visibility for assertions here.
grant usage on schema extensions to provena_release_operator;
create function pg_temp.ss(n integer) returns uuid language sql immutable as $fn$
 select ('16500000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$fn$;
create temporary table scoped_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on scoped_results to provena_web,provena_worker,provena_migrator,provena_release_operator;

set local role provena_migrator;
reset role;
insert into auth.users(id) values(pg_temp.ss(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
 (pg_temp.ss(2),pg_temp.ss(1),'scoped-operator@example.test','Synthetic scoped operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
 (pg_temp.ss(10),'Scoped Company','scoped-daily-allowance-company','UTC',pg_temp.ss(2));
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
insert into app.people(id,full_name) select pg_temp.ss(100+n),'Synthetic recipient '||n from generate_series(1,5) n;
insert into app.contact_methods(id,person_id,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
 select pg_temp.ss(200+n),pg_temp.ss(100+n),'personal','recipient-'||n||'@example.test','recipient-'||n||'@example.test','verified',now(),now(),now() from generate_series(1,5) n;
create temporary table scoped_candidates as select n,pg_temp.ss(100+n) as person_id,opened.candidacy_id
 from generate_series(1,5) n cross join lateral private.open_candidacy(pg_temp.ss(11),pg_temp.ss(100+n),'system',null,null,null,null,'scoped_fixture',null,now(),null,null) opened;
select private.transition_candidate(candidacy_id,'cpl_approved','member',pg_temp.ss(2),null,null,null,'review_action',null,null,null,now(),null,null,null) from scoped_candidates;
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
 select pg_temp.ss(44),pg_temp.ss(30),pg_temp.ss(32),pg_temp.ss(2),'scoped-fixture',now(),private.campaign_publication_request_hash(array_agg(candidacy_id order by candidacy_id)) from scoped_candidates;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,selected_contact_method_id)
 select pg_temp.ss(300+n),pg_temp.ss(30),pg_temp.ss(32),pg_temp.ss(44),candidacy_id,pg_temp.ss(11),person_id,'email_eligible',now(),pg_temp.ss(200+n) from scoped_candidates;
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id,launch_state,desired_state,desired_generation) values
 (pg_temp.ss(50),pg_temp.ss(30),pg_temp.ss(11),pg_temp.ss(10),pg_temp.ss(23),pg_temp.ss(20),'queued','inactive',1);
insert into scoped_results select 'scope',jsonb_build_object('campaignId',pg_temp.ss(30),'sendingInboxId',pg_temp.ss(22),
 'providerConnectionId',pg_temp.ss(20),'sourceVersionId',pg_temp.ss(32),'providerWorkspaceKey','synthetic-scoped-workspace',
 'providerCredentialSha256','sha256:'||repeat('a',64),'payloadSha256',repeat('b',64),'memberIds',(select jsonb_agg(pg_temp.ss(300+n)) from generate_series(1,3) n),
 'members',(select jsonb_agg(jsonb_build_object('campaignMembershipId',pg_temp.ss(300+n),'contactMethodId',pg_temp.ss(200+n),'contactValue','recipient-'||n||'@example.test')) from generate_series(1,3) n),
 'days',jsonb_agg(jsonb_build_object('policyDay',day_value,'opensAt',to_char(window_start_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'closesAt',to_char(window_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'dailyAllowanceCeiling',3) order by day_value),
 'validFrom',to_char(min(window_start_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'validUntil',to_char(max(window_end_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 from app.sending_policy policy cross join generate_series(0,2) offset_days
 cross join lateral (select (clock_timestamp() at time zone policy.send_time_zone)::date+offset_days as day_value) day
 cross join lateral private.sending_day_window(day_value,policy.send_time_zone,policy.window_start_minute,policy.window_end_minute,policy.send_weekdays) w where policy.id;

-- This lane injects a matching synthetic account observation; identity drift is covered by162.
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.ss(22),'selected@scoped.example.test');
select private.record_sending_inbox_provisioned(pg_temp.ss(23),'other@scoped.example.test');
set local role provena_migrator;
select private.record_sending_mailbox_identity_observation(i.id,i.identity_revision,i.provider_mapping_id,i.email::text,i.first_name,i.last_name,clock_timestamp())
 from app.sending_inboxes i where i.id in(pg_temp.ss(22),pg_temp.ss(23));
set local role provena_release_operator;
insert into scoped_results select 'wrong-actor',private.approve_scoped_sending_grant(value,pg_temp.ss(2),pg_temp.ss(99),pg_temp.ss(60),pg_temp.ss(61)) from scoped_results where name='scope';
insert into scoped_results select 'approved',private.approve_scoped_sending_grant(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(60),pg_temp.ss(61)) from scoped_results where name='scope';
insert into scoped_results select 'replayed',private.approve_scoped_sending_grant(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(60),pg_temp.ss(61)) from scoped_results where name='scope';
set local role provena_migrator;
set local role provena_web;
insert into scoped_results select 'unreviewed-resume',to_jsonb(r) from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),'{"clientReviewed":false}',pg_temp.ss(63)) r;
insert into scoped_results select 'resumed',to_jsonb(r) from private.resume_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(32),'{"clientReviewed":true}',pg_temp.ss(64)) r;
set local role provena_migrator;
insert into scoped_results select 'authority',private.current_scoped_sending_authority((value->>'grantId')::uuid,'sha256:'||repeat('a',64)) from scoped_results where name='approved';
set local role provena_worker;
insert into scoped_results select 'unbound-provider-scope',private.load_scoped_sending_provider_scope((value->>'grantId')::uuid,'sha256:'||repeat('a',64)) from scoped_results where name='approved';
insert into scoped_results select 'selected-work',private.list_scoped_sending_work((value->>'grantId')::uuid,'sha256:'||repeat('a',64),25) from scoped_results where name='approved';
-- Real protected create/admission/binding lifecycle with synthetic readback.
set local role provena_migrator;
insert into scoped_results select 'join',jsonb_build_object('transitionId',t.id,'requestId',t.outbox_event_id,'correlationId',o.correlation_id,
 'providerCampaignId',t.provider_campaign_id,'generation',t.desired_generation)
 from app.provider_campaign_transitions t join app.outbox_events o on o.id=t.outbox_event_id
 where t.campaign_id=pg_temp.ss(30) and t.kind='join';
set local role provena_worker;
insert into scoped_results select 'launch-loaded',private.load_sending_launch_event((value->>'transitionId')::uuid,(value->>'correlationId')::uuid)
 from scoped_results where name='join';
insert into scoped_results select 'serialized',private.record_sending_launch_serialization(
 (select (value->>'transitionId')::uuid from scoped_results where name='join'),repeat('b',64),repeat('d',64),value->'source',
 '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":1},{"position":3,"providerDelay":1}]')
 from scoped_results where name='launch-loaded';
insert into scoped_results select 'create-claim',to_jsonb(claimed) from private.claim_provider_campaign_control(
 (select (value->>'requestId')::uuid from scoped_results where name='join'),pg_temp.ss(80),pg_temp.ss(81),120) claimed;
insert into scoped_results select 'general-denied',private.admit_sending_release_effect(
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
insert into scoped_results select 'create-admitted',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
insert into scoped_results select 'create-replayed',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
insert into scoped_results select 'create-stale',private.admit_scoped_sending_control(
 (select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 pg_temp.ss(99),(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'sha256:'||repeat('a',64),pg_temp.ss(82)) from scoped_results where name='create-claim';
insert into scoped_results select 'create-settled',private.settle_sending_launch_control(
 (select (value->>'requestId')::uuid from scoped_results where name='join'),
 (value->>'owner_token')::uuid,(value->>'owner_generation')::bigint,(value->>'effect_token')::uuid,(value->>'effect_generation')::bigint,
 'confirmed','readback',pg_temp.ss(83)::text) from scoped_results where name='create-claim';
insert into scoped_results select 'finalized',private.finalize_sending_launch((value->>'transitionId')::uuid,(value->>'requestId')::uuid,(value->>'generation')::bigint)
 from scoped_results where name='join';
set local role provena_migrator;
set local role provena_worker;
set local role provena_migrator;

create temporary table before_fourth as select to_jsonb(g) as grant_row,
 (select jsonb_agg(to_jsonb(d) order by policy_day) from app.scoped_sending_grant_days d where d.grant_id=g.id) as days,
 (select count(*) from app.scoped_sending_stop_obligations where grant_id=g.id) as stops
 from app.scoped_sending_grants g;
reset role;
select ok(has_function_privilege('provena_release_operator','private.approve_scoped_sending_fourth_recipient(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_worker','private.approve_scoped_sending_fourth_recipient(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_web','private.approve_scoped_sending_fourth_recipient(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)','EXECUTE'),'fourth-recipient amendment is operator-only');
set local role provena_release_operator;
select is(private.approve_scoped_sending_fourth_recipient((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(304),pg_temp.ss(204),'recipient-4@example.test',pg_temp.ss(2),pg_temp.ss(99),pg_temp.ss(500),pg_temp.ss(501))->>'outcome','actor_forbidden','wrong actor cannot widen scope');
select is(private.approve_scoped_sending_fourth_recipient((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(304),pg_temp.ss(204),'wrong@example.test',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(500),pg_temp.ss(501))->>'outcome','member_unavailable','address must match the verified resolved contact');
savepoint fourth_contact_case;
set local role provena_migrator;
update app.contact_methods set verification_status='risky',verified_at=null where id=pg_temp.ss(204);
set local role provena_release_operator;
select is(private.approve_scoped_sending_fourth_recipient((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(304),pg_temp.ss(204),'recipient-4@example.test',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(500),pg_temp.ss(501))->>'outcome','member_unavailable','risky contact cannot widen sending authority');
rollback to fourth_contact_case;
release savepoint fourth_contact_case;
savepoint fourth_contact_case;
set local role provena_migrator;
update app.contact_methods set verification_status='invalid',invalidated_at=clock_timestamp(),invalid_reason='manual' where id=pg_temp.ss(204);
set local role provena_release_operator;
select is(private.approve_scoped_sending_fourth_recipient((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(304),pg_temp.ss(204),'recipient-4@example.test',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(500),pg_temp.ss(501))->>'outcome','member_unavailable','invalidated contact cannot widen sending authority');
rollback to fourth_contact_case;
release savepoint fourth_contact_case;
insert into scoped_results select 'fourth',private.approve_scoped_sending_fourth_recipient((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(304),pg_temp.ss(204),'recipient-4@example.test',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(500),pg_temp.ss(501));
select is((select value->>'outcome' from scoped_results where name='fourth'),'approved','one exact fourth recipient is admitted');
select is(private.approve_scoped_sending_fourth_recipient((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(304),pg_temp.ss(204),'recipient-4@example.test',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(500),pg_temp.ss(501))->>'outcome','replayed','exact retry reserves nothing twice');
select is(private.approve_scoped_sending_fourth_recipient((select (value->>'grantId')::uuid from scoped_results where name='approved'),pg_temp.ss(305),pg_temp.ss(205),'recipient-5@example.test',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(502),pg_temp.ss(501))->>'outcome','amendment_conflict','a fifth recipient is refused');
set local role provena_migrator;
select is((select to_jsonb(g) from app.scoped_sending_grants g),(select grant_row from before_fourth),'original grant including expiry and liability remains immutable');
select is((select jsonb_agg(to_jsonb(d) order by policy_day) from app.scoped_sending_grant_days d),(select days from before_fourth),'daily cap and windows are unchanged');
select is((select count(*) from app.scoped_sending_stop_obligations),(select stops from before_fourth),'stop obligations are unchanged');
select is((select count(*)::integer from app.scoped_sending_grant_members),4,'four exact contacts retained');
select is((select sum(reserved_liability)::integer from app.scoped_sending_grant_members),12,'all original liability plus three additional emails is retained');
select is(private.current_scoped_sending_authority((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64))->>'lifetimeLiabilityLimit','12','current authority includes additional liability');
select throws_ok($sql$ delete from app.scoped_sending_recipient_amendments $sql$,'23514','Scoped sending authority history is immutable.','amendment cannot be deleted to refill capacity');
set local role provena_worker;
select is(jsonb_array_length(private.load_scoped_sending_provider_scope((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64))->'members'),4,'provider projection carries all four exact contacts');
select is(jsonb_array_length(private.list_scoped_sending_work((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64),25)->'memberIds'),4,'worker discovery includes the admitted fourth member');

set local role provena_migrator;
select private.ensure_mailbox_send_ledger((select provider_campaign_id from app.scoped_sending_grants),clock_timestamp());
-- Synthetic provider readback establishes the already-active, three-email day.
update app.mailbox_send_ledger set sent_count=2,released_count=0 where sending_inbox_id=pg_temp.ss(22);
update app.provider_campaigns p set observed_state='active',observed_generation=p.desired_generation,
 authorization_state='confirmed',authorized_ledger_day=l.policy_day,
 authorized_transition_id=(select id from app.provider_campaign_transitions where provider_campaign_id=p.id and kind='join'),
 confirmed_daily_limit=3,confirmed_window_start_at=l.window_start_at,confirmed_window_end_at=l.window_end_at,
 authorization_confirmed_at=clock_timestamp()
 from app.mailbox_send_ledger l where p.sending_inbox_id=pg_temp.ss(22) and l.sending_inbox_id=p.sending_inbox_id;
create temporary table before_allowance as select to_jsonb(l) as ledger from app.mailbox_send_ledger l where sending_inbox_id=pg_temp.ss(22);
grant select on before_allowance to provena_release_operator;
set local role provena_release_operator;
select is(private.approve_scoped_sending_daily_allowance((select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (ledger->>'policy_day')::date from before_allowance),pg_temp.ss(2),pg_temp.ss(99),pg_temp.ss(600),pg_temp.ss(601))->>'outcome','actor_forbidden','wrong actor cannot raise allowance');
select is(private.approve_scoped_sending_daily_allowance((select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (ledger->>'policy_day')::date+1 from before_allowance),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(600),pg_temp.ss(601))->>'outcome','scope_unavailable','future days cannot be raised');
select is(private.approve_scoped_sending_daily_allowance((select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (ledger->>'policy_day')::date from before_allowance),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(600),pg_temp.ss(601))->>'outcome','approved','current active day admits exactly one more email');
select is(private.approve_scoped_sending_daily_allowance((select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (ledger->>'policy_day')::date from before_allowance),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(600),pg_temp.ss(601))->>'outcome','replayed','retry cannot refill allowance');
select is(private.approve_scoped_sending_daily_allowance((select (value->>'grantId')::uuid from scoped_results where name='approved'),
 (select (ledger->>'policy_day')::date from before_allowance),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(602),pg_temp.ss(601))->>'outcome','amendment_conflict','another request cannot raise allowance to five');
set local role provena_migrator;
select is((select to_jsonb(l)-'total_allowance'-'updated_at' from app.mailbox_send_ledger l where sending_inbox_id=pg_temp.ss(22)),
 (select ledger-'total_allowance'-'updated_at' from before_allowance),'all counters, reservations and window facts remain unchanged');
select is((select total_allowance::integer from app.mailbox_send_ledger where sending_inbox_id=pg_temp.ss(22)),4,'ledger allowance is exactly four');
select is(private.current_scoped_sending_authority((select (value->>'grantId')::uuid from scoped_results where name='approved'),'sha256:'||repeat('a',64))->>'totalAllowance','4','canonical scoped authority projects four');
select is(private.scoped_sending_day_allowance_ceiling((select provider_campaign_id from app.scoped_sending_grants),
 (select (ledger->>'policy_day')::date+1 from before_allowance)),3,'next day retains its original allowance');
select is((select confirmed_daily_limit from app.provider_campaigns where sending_inbox_id=pg_temp.ss(22)),3,'old provider readback is not rewritten to claim four');
select is((select to_jsonb(g) from app.scoped_sending_grants g),(select grant_row from before_fourth),'original grant stays unchanged');
select throws_ok($sql$ delete from app.scoped_sending_daily_allowance_amendments $sql$,'23514','Scoped sending authority history is immutable.','allowance receipt cannot be removed to refill');
reset role;
select ok(has_function_privilege('provena_release_operator','private.approve_scoped_sending_daily_allowance(uuid,date,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_worker','private.approve_scoped_sending_daily_allowance(uuid,date,uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('provena_web','private.approve_scoped_sending_daily_allowance(uuid,date,uuid,uuid,uuid,uuid)','EXECUTE'),'allowance amendment is operator-only');
set constraints all immediate;
select * from finish();
rollback;
