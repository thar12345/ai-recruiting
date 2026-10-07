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


select is(private.sending_mailbox_identity_status(pg_temp.ss(22)),'pending','existing prepared mailbox starts pending, never inferred from warmup');
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.ss(22),'selected@scoped.example.test');
set local role provena_migrator;
create temporary table identity_fixture as select identity_revision,provider_mapping_id from app.sending_inboxes where id=pg_temp.ss(22);
grant select,update on identity_fixture to provena_worker,provena_release_operator;
set local role provena_worker;
select is(private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'selected@scoped.example.test','Synthetic','Wrong',clock_timestamp()),'mismatch','actual differing names record mismatch');
set local role provena_migrator;
select is(private.sending_mailbox_identity_status(pg_temp.ss(22)),'mismatch','mismatch is distinct from warmup readiness');
select is(private.triage_reply_mailbox_refusal(pg_temp.ss(22),pg_temp.ss(20)),'mailbox_unusable','unverified sender cannot authorize a new Triage reply');
set local role provena_worker;
select is(private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'selected@scoped.example.test','Synthetic','Selected',clock_timestamp()),'verified','fresh exact account read verifies current identity');
set local role provena_migrator;
select ok(private.sending_mailbox_identity_verified(pg_temp.ss(22)),'verified identity opens central prerequisite');
select is(private.triage_reply_mailbox_refusal(pg_temp.ss(22),pg_temp.ss(20)),null::text,'verified sender preserves existing usable reply mailbox');
update app.sending_inboxes set first_name='Changed' where id=pg_temp.ss(22);
select is(private.sending_mailbox_identity_status(pg_temp.ss(22)),'pending','identity edit immediately invalidates proof');
set local role provena_worker;
select is(private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'selected@scoped.example.test','Synthetic','Selected',clock_timestamp()),'stale','read started before identity edit cannot verify new revision');
set local role provena_migrator;
update app.sending_inboxes set first_name='Synthetic' where id=pg_temp.ss(22);
update identity_fixture set identity_revision=(select identity_revision from app.sending_inboxes where id=pg_temp.ss(22));
set local role provena_worker;
select is(private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),pg_temp.ss(999),'selected@scoped.example.test','Synthetic','Selected',clock_timestamp()),'stale','wrong mapping cannot provide proof');
select is(private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'other@example.test','Synthetic','Selected',clock_timestamp()),'stale','different account cannot provide proof');
select is(private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'selected@scoped.example.test','Synthetic','Selected',clock_timestamp()-interval '6 minutes'),'stale','old read is not fresh proof');
select private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'selected@scoped.example.test','Synthetic','Selected',clock_timestamp());
savepoint launch_identity;
set local role provena_migrator;
update app.campaigns set status='draft',launched_at=null,launched_version_id=null,client_reviewed_version_id=current_version_id where id=pg_temp.ss(30);
set local role provena_worker;
select private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'selected@scoped.example.test','Synthetic','Wrong',clock_timestamp());
set local role provena_web;
select ok((select outcome='blocked' and 'sender_identity'=any(unmet_gates) from private.launch_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(780))),'normal Launch refuses warm mailbox with mismatched provider identity');
set local role provena_worker;
select private.record_sending_mailbox_identity_observation(pg_temp.ss(22),(select identity_revision from identity_fixture),(select provider_mapping_id from identity_fixture),'selected@scoped.example.test','Synthetic','Selected',clock_timestamp());
set local role provena_web;
select is((select outcome from private.launch_campaign(pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(30),null,pg_temp.ss(781))),'launched','normal Launch succeeds after actual matching read proof');
rollback to launch_identity;
set local role provena_release_operator;
insert into scoped_results select 'approved',private.approve_scoped_sending_grant(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(60),pg_temp.ss(61)) from scoped_results where name='scope';
select is((select value->>'outcome' from scoped_results where name='approved'),'approved','scope approval still uses unchanged authority contract');
insert into scoped_results select 'alignmentRequest',jsonb_build_object('grantId',value->>'grantId','providerCredentialSha256','sha256:'||repeat('a',64)) from scoped_results where name='approved';
select is(private.prepare_sending_mailbox_identity_alignment(jsonb_set((select value from scoped_results where name='alignmentRequest'),'{providerCredentialSha256}',to_jsonb('sha256:'||repeat('b',64))),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(700),pg_temp.ss(701))->>'outcome','refused','wrong credential cannot align');
select is(private.prepare_sending_mailbox_identity_alignment((select value from scoped_results where name='alignmentRequest'),pg_temp.ss(2),pg_temp.ss(999),pg_temp.ss(700),pg_temp.ss(701))->>'outcome','refused','wrong auth pair cannot align');
select is(private.prepare_sending_mailbox_identity_alignment('[]',pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(702),pg_temp.ss(701))->>'outcome','refused','malformed request refuses without creating authority');
insert into scoped_results select 'alignment',private.prepare_sending_mailbox_identity_alignment(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(700),pg_temp.ss(701)) from scoped_results where name='alignmentRequest';
select is((select value->>'mode' from scoped_results where name='alignment'),'perform','first alignment has one bounded write authority');
select is(private.admit_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='alignment'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(700),pg_temp.ss(701),1)->>'outcome','admitted','fresh exact ticket admits one name patch');
select is(private.admit_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='alignment'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(700),pg_temp.ss(701),1)->>'outcome','refused','dispatch marker cannot authorize another patch');
select is(private.finish_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='alignment'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(700),pg_temp.ss(701),1,'{"email":"selected@scoped.example.test","firstName":"Synthetic","lastName":"Wrong"}')->>'outcome','refused','mismatched readback cannot settle held effect');
select is(private.finish_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='alignment'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(700),pg_temp.ss(701),1,'{"email":"selected@scoped.example.test","firstName":"Synthetic","lastName":"Selected"}')->>'outcome','confirmed','exact readback settles same effect and records verified revision');
select is(private.prepare_sending_mailbox_identity_alignment((select value from scoped_results where name='alignmentRequest'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(700),pg_temp.ss(701))->>'outcome','replayed','lost finish response replays without another provider request');
set local role provena_migrator;
select is((select count(*)::integer from app.sending_mailbox_identity_alignment_receipts),1,'one immutable alignment receipt');
select is((select count(*)::integer from app.audit_events where action='sending.mailbox_identity_aligned'),1,'one names-free alignment audit');
select ok(not exists(select 1 from app.sending_release_capability_evidence),'identity alignment creates no general sending capability');
set local role provena_release_operator;
insert into scoped_results select 'retryAlignment',private.prepare_sending_mailbox_identity_alignment(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(710),pg_temp.ss(711)) from scoped_results where name='alignmentRequest';
select is(private.admit_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='retryAlignment'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(710),pg_temp.ss(711),1)->>'outcome','admitted','second explicit ticket records an independent single dispatch');
set local role provena_migrator;
-- Outlast the wall-clock lease offset so this also exercises a long transaction.
-- The claim door compares against transaction_timestamp(), not clock_timestamp().
select pg_sleep(2);
update app.sending_mailbox_identity_alignments set expires_at=transaction_timestamp()-interval '1 second' where id=(select (value->>'alignmentId')::uuid from scoped_results where name='retryAlignment');
update app.idempotency_records set started_at=transaction_timestamp()-interval '61 seconds' where idempotency_key='v1|instantly_mailbox_alignment|'||(select value->>'alignmentId' from scoped_results where name='retryAlignment');
set local role provena_release_operator;
insert into scoped_results select 'retried',private.prepare_sending_mailbox_identity_alignment(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(710),pg_temp.ss(711)) from scoped_results where name='alignmentRequest';
select is((select value->>'mode' from scoped_results where name='retried'),'reconcile_only','expired uncertain dispatch retries as reads only');
select is(private.admit_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='retried'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(710),pg_temp.ss(711),2)->>'outcome','refused','fresh claim cannot erase original dispatch marker');
select is(private.finish_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='retried'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(710),pg_temp.ss(711),1,'{"email":"selected@scoped.example.test","firstName":"Synthetic","lastName":"Selected"}')->>'outcome','refused','expired original caller cannot borrow renewed effect generation');
select is(private.finish_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='retried'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(710),pg_temp.ss(711),2,'{"email":"selected@scoped.example.test","firstName":"Synthetic","lastName":"Selected"}')->>'outcome','confirmed','fresh reconciliation may confirm exact names under renewed fence');
savepoint stale_identity_alignment;
insert into scoped_results select 'staleAlignment',private.prepare_sending_mailbox_identity_alignment(value,pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(720),pg_temp.ss(721)) from scoped_results where name='alignmentRequest';
set local role provena_migrator;
update app.sending_inboxes set first_name='Changed' where id=pg_temp.ss(22);
set local role provena_release_operator;
select is(private.admit_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='staleAlignment'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(720),pg_temp.ss(721),1)->>'outcome','refused','identity edited during provider read refuses dispatch');
select is(private.finish_sending_mailbox_identity_alignment((select (value->>'alignmentId')::uuid from scoped_results where name='staleAlignment'),pg_temp.ss(2),pg_temp.ss(1),pg_temp.ss(720),pg_temp.ss(721),1,'{"email":"selected@scoped.example.test","firstName":"Synthetic","lastName":"Selected"}')->>'outcome','refused','stale identity observation cannot settle old alignment');
rollback to stale_identity_alignment;
reset role;
select ok(not has_function_privilege('provena_release_operator','private.record_sending_mailbox_identity_observation(uuid,bigint,uuid,text,text,text,timestamptz)','execute')
 and not has_function_privilege('provena_web','private.prepare_sending_mailbox_identity_alignment(jsonb,uuid,uuid,uuid,uuid)','execute'),'operator has only bounded alignment doors and web cannot align');
select * from finish();
rollback;
