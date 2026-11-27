begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;

-- Helpers are created by the session owner before any role switch so every
-- fixture role may execute them. Those that read app tables are only called
-- as provena_migrator.
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32400000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
create temporary table results(name text primary key,result jsonb);
grant select,insert,update on results to provena_web,provena_worker,provena_migrator;
create function pg_temp.r(p_name text) returns jsonb language sql stable as $function$
select result from results where name=p_name;
$function$;
create function pg_temp.incident(p_account uuid,p_episode bigint) returns app.linkedin_sender_incidents language sql stable as $function$
select * from app.linkedin_sender_incidents where sender_account_id=p_account and episode=p_episode;
$function$;
create function pg_temp.task_of(p_incident uuid) returns app.operator_tasks language sql stable as $function$
select * from app.operator_tasks where linkedin_sender_incident_id=p_incident;
$function$;
create function pg_temp.fixture_state() returns text language sql stable as $function$
select pg_catalog.md5(pg_catalog.concat_ws('|',
  (select pg_catalog.string_agg(pg_catalog.concat_ws(',',id,status,verified_at,owner_member_id,physical_sender_id,provider_account_id,lock_version,health_generation),';' order by id)
    from app.linkedin_sender_accounts where company_id in (pg_temp.lid(21),pg_temp.lid(22))),
  (select pg_catalog.string_agg(pg_catalog.concat_ws(',',role_id,sender_account_id,lock_version),';' order by role_id)
    from app.linkedin_role_senders where company_id in (pg_temp.lid(21),pg_temp.lid(22))),
  (select pg_catalog.string_agg(pg_catalog.concat_ws(',',id,status,linkedin_sender_account_id,stop_reason),';' order by id)
    from app.sequence_enrollments where company_id in (pg_temp.lid(21),pg_temp.lid(22))),
  (select pg_catalog.string_agg(pg_catalog.concat_ws(',',role_id,enabled,generation,pause_kind),';' order by role_id)
    from app.linkedin_role_activations where role_id in (pg_temp.lid(31),pg_temp.lid(32),pg_temp.lid(33)))));
$function$;
create function pg_temp.due(p_account uuid) returns void language sql volatile as $function$
update app.linkedin_sender_accounts set next_health_check_at=pg_catalog.transaction_timestamp()-interval '1 minute' where id=p_account;
$function$;
create function pg_temp.keys(p_document jsonb) returns text[] language sql immutable as $function$
select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(p_document) key;
$function$;

select ok(exists(select 1 from app.schema_revisions where revision='20261127081200' and minimum_runtime_revision='20261117030958' and release_sha is null),
  'the sender incident revision keeps the ledger floor');

select has_function('private','load_linkedin_sender_tasks',array['uuid','uuid','integer'],'the task page door exists');
select has_function('private','count_open_linkedin_sender_tasks',array['uuid','uuid'],'the task count door exists');
select has_function('private','dismiss_linkedin_sender_task',array['uuid','uuid','uuid','uuid','uuid'],'the dismiss door exists');
select has_function('private','restore_linkedin_sender_task',array['uuid','uuid','uuid','uuid','uuid'],'the restore door exists');
select has_function('private','load_company_linkedin_sender_incidents',array['uuid','uuid','uuid'],'the company incident door exists');
select has_function('private','load_role_linkedin_sender_incident',array['uuid','uuid','uuid'],'the role incident door exists');
select has_function('private','change_linkedin_sender_incident_owner',array['uuid','uuid','uuid','uuid','bigint','uuid','uuid'],'the owner door exists');
select is((select pg_catalog.count(*)::integer from (values
    ('private.load_linkedin_sender_tasks(uuid,uuid,integer)'),('private.count_open_linkedin_sender_tasks(uuid,uuid)'),
    ('private.dismiss_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid)'),('private.restore_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid)'),
    ('private.load_company_linkedin_sender_incidents(uuid,uuid,uuid)'),('private.load_role_linkedin_sender_incident(uuid,uuid,uuid)'),
    ('private.change_linkedin_sender_incident_owner(uuid,uuid,uuid,uuid,bigint,uuid,uuid)')) door(signature)
  cross join (values('provena_web',true),('provena_worker',false),('authenticated',false),('anon',false),('service_role',false),
    ('provena_backup',false),('provena_release_operator',false)) runtime(role_name,expected)
  where pg_catalog.has_function_privilege(runtime.role_name,door.signature,'EXECUTE')<>runtime.expected),0,
  'only the web runtime can execute the LinkedIn task and incident doors');
select is((select pg_catalog.count(*)::integer from (values
    ('private.linkedin_sender_incident_on_status()'),('private.backfill_linkedin_sender_incidents()'),('private.linkedin_member_label(uuid)'),('private.linkedin_member_is_authorized(uuid)'),
    ('private.linkedin_sender_role_is_affected(uuid,uuid)'),('private.linkedin_sender_affected_roles(uuid,uuid)'),
    ('private.linkedin_sender_reconnect_role(uuid,uuid,uuid)'),('private.linkedin_sender_task_is_visible(uuid,uuid)'),
    ('private.linkedin_sender_task_document(uuid,uuid)'),('private.change_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid,boolean)'),
    ('private.linkedin_sender_incident_document(uuid,uuid)')) helper(signature)
  cross join (values('provena_web'),('provena_worker'),('authenticated'),('anon'),('service_role'),('provena_backup')) runtime(role_name)
  where pg_catalog.has_function_privilege(runtime.role_name,helper.signature,'EXECUTE')),0,
  'helpers and the trigger function have no runtime grant');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_sender_incidents'::pg_catalog.regclass),
  'row-level security is enabled on sender incidents');
select is((select pg_catalog.count(*)::integer from (values('provena_web'),('provena_worker')) runtime(role_name)
  cross join (values('select'),('insert'),('update'),('delete')) privilege(name)
  where pg_catalog.has_table_privilege(runtime.role_name,'app.linkedin_sender_incidents',privilege.name)),0,
  'runtime roles hold no privilege on sender incidents');
select is((select pg_catalog.array_agg(polname::text) from pg_catalog.pg_policy where polrelid='app.linkedin_sender_incidents'::pg_catalog.regclass),
  array['backup_select'],'only the backup read policy exists on sender incidents');
select is((select pg_catalog.array_agg(indexname::text order by indexname collate "C") from pg_catalog.pg_indexes where indexname in (
    'linkedin_sender_incidents_unresolved_key','linkedin_sender_incidents_episode_key','linkedin_sender_incidents_company_unresolved_idx',
    'operator_tasks_linkedin_sender_incident_key','linkedin_role_senders_account_idx','sequence_enrollments_linkedin_sender_account_idx')),
  array['linkedin_role_senders_account_idx','linkedin_sender_incidents_company_unresolved_idx','linkedin_sender_incidents_episode_key',
    'linkedin_sender_incidents_unresolved_key','operator_tasks_linkedin_sender_incident_key','sequence_enrollments_linkedin_sender_account_idx'],
  'incident, task and affected-role indexes exist');
select is(pg_catalog.pg_get_indexdef('app.linkedin_sender_incidents_unresolved_key'::pg_catalog.regclass),
  'CREATE UNIQUE INDEX linkedin_sender_incidents_unresolved_key ON app.linkedin_sender_incidents USING btree (sender_account_id, company_id) WHERE (resolved_at IS NULL)',
  'one unresolved episode per sender account, keyed like the account foreign key');
select is(pg_catalog.pg_get_indexdef('app.operator_tasks_linkedin_sender_incident_key'::pg_catalog.regclass),
  'CREATE UNIQUE INDEX operator_tasks_linkedin_sender_incident_key ON app.operator_tasks USING btree (linkedin_sender_incident_id, company_id) WHERE (linkedin_sender_incident_id IS NOT NULL)',
  'one task per incident in any status, keyed like the incident foreign key');
select ok((select pg_catalog.pg_get_constraintdef(oid) like '%linkedin_sender_disconnected%' from pg_catalog.pg_constraint
  where conname='operator_tasks_type_check' and conrelid='app.operator_tasks'::pg_catalog.regclass),'the task type vocabulary admits LinkedIn sender tasks');
select ok((select bool_and(pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%'''||task_type||'''%')
  from pg_catalog.pg_constraint constraint_row,
    pg_catalog.unnest(array['client_passed','calcom_booking_ambiguous','candidate_meeting_cancelled','calcom_connection_unhealthy','candidate_not_booked']) task_type
  where constraint_row.conname='operator_tasks_type_check' and constraint_row.conrelid='app.operator_tasks'::pg_catalog.regclass),
  'the LinkedIn vocabulary keeps every task type earlier migrations admit');
select ok(exists(select 1 from pg_catalog.pg_constraint where conname='operator_tasks_linkedin_sender_incident_check'
  and conrelid='app.operator_tasks'::pg_catalog.regclass),'the LinkedIn task subject check exists');
select ok(exists(select 1 from pg_catalog.pg_trigger where tgname='linkedin_sender_accounts_incident_status' and not tgisinternal
  and tgrelid='app.linkedin_sender_accounts'::pg_catalog.regclass),'the account status trigger produces incidents');
select ok((select prosrc not like '%linkedin%' from pg_catalog.pg_proc where oid='private.slack_task_is_visible(uuid,uuid)'::pg_catalog.regprocedure),
  'the Slack visibility allow-list still excludes LinkedIn tasks');

insert into auth.users(id) values(pg_temp.lid(1)),(pg_temp.lid(2)),(pg_temp.lid(3)),(pg_temp.lid(4)),(pg_temp.lid(5));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
(pg_temp.lid(11),pg_temp.lid(1),'owner324@example.test','Setup Owner'),
(pg_temp.lid(12),pg_temp.lid(2),'cpl324@example.test','Role CPL'),
(pg_temp.lid(13),pg_temp.lid(3),'unrelated324@example.test','   '),
(pg_temp.lid(14),pg_temp.lid(4),'otherco324@example.test','Other CPL'),
(pg_temp.lid(15),pg_temp.lid(5),'leaver324@example.test','Leaving Owner'),
(pg_temp.lid(16),null,'unbound324@example.test','Unbound Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Incident Co A','incident324-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Incident Co B','incident324-b','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id,assigned_member_id,archived_at) values
(pg_temp.lid(31),pg_temp.lid(21),'Enrolled Role','active','UTC',pg_temp.lid(11),pg_temp.lid(12),null),
(pg_temp.lid(32),pg_temp.lid(21),'Bound Role','active','UTC',pg_temp.lid(11),pg_temp.lid(12),null),
(pg_temp.lid(33),pg_temp.lid(22),'Other Company Role','active','UTC',pg_temp.lid(11),pg_temp.lid(14),null),
(pg_temp.lid(34),pg_temp.lid(21),'Archived Role','archived','UTC',pg_temp.lid(11),pg_temp.lid(13),now());
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status)
values(pg_temp.lid(21),pg_temp.lid(41),'3241','ready'),(pg_temp.lid(22),pg_temp.lid(41),'3242','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values
(pg_temp.lid(51),'https://www.linkedin.com/in/manager-324a/'),(pg_temp.lid(52),'https://www.linkedin.com/in/manager-324b/'),
(pg_temp.lid(53),'https://www.linkedin.com/in/manager-324c/');
-- verified_at trails the transaction clock so one verified reconnection can advance it.
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at,next_health_check_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'3241001','Taylor Example',pg_temp.lid(11),now()-interval '1 hour',now()+interval '1 hour'),
(pg_temp.lid(62),pg_temp.lid(22),pg_temp.lid(41),pg_temp.lid(52),'3242001','Robin Example',pg_temp.lid(11),now()-interval '1 hour',now()+interval '1 hour'),
(pg_temp.lid(63),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(53),'3241002','Casey Example',pg_temp.lid(11),now()-interval '1 hour',now()+interval '1 hour');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
values(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('4',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.lid(81),1,0,'Hello','<p>Plain email copy</p>','[]'::jsonb),(pg_temp.lid(81),2,3,null,'<p>Plain email copy</p>','[]'::jsonb);
update app.campaigns set current_version_id=pg_temp.lid(81) where id=pg_temp.lid(71);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub324-a',now(),repeat('4',64));
insert into app.people(id,full_name) values(pg_temp.lid(101),'Ada Example');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.lid(101),'linkedin_url','https://www.linkedin.com/in/ada-example-324/','linkedin.com/in/ada-example-324',true,now(),now());
insert into results select 'candidacy',pg_catalog.to_jsonb(opened.candidacy_id)
from private.open_candidacy(pg_temp.lid(31),pg_temp.lid(101),'system',null,null,null,null,'incident324',null,now(),null,null) opened;
select result.outcome from private.transition_candidate((pg_temp.r('candidacy')#>>'{}')::uuid,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
values(pg_temp.lid(111),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(91),(pg_temp.r('candidacy')#>>'{}')::uuid,pg_temp.lid(31),pg_temp.lid(101),'linkedin_only',now(),now(),now());
select result.outcome from private.transition_candidate((pg_temp.r('candidacy')#>>'{}')::uuid,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',pg_temp.lid(111),null,null,now(),null,null,null) result;

set local role provena_web;
insert into results values
('attach-31',private.attach_client_linkedin_sender(pg_temp.lid(12),pg_temp.lid(2),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach324-31',pg_temp.lid(901))),
('attach-32',private.attach_client_linkedin_sender(pg_temp.lid(12),pg_temp.lid(2),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach324-32',pg_temp.lid(902))),
('attach-33',private.attach_client_linkedin_sender(pg_temp.lid(14),pg_temp.lid(4),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach324-33',pg_temp.lid(903)));
select is((select pg_catalog.array_agg(result->>'outcome' order by name) from results where name like 'attach-%'),array['accepted','accepted','accepted'],'the fixture Roles bind their senders');
insert into results values('copy-31',private.save_linkedin_sequence(pg_temp.lid(12),pg_temp.lid(2),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy324-31',pg_temp.lid(901)));
insert into results values('state-31',private.load_linkedin_sequence(pg_temp.lid(12),pg_temp.lid(2),pg_temp.lid(31)));
select private.review_linkedin_sequence(pg_temp.lid(12),pg_temp.lid(2),pg_temp.lid(31),(pg_temp.r('copy-31')->>'versionId')::uuid,2,(pg_temp.r('state-31')#>>'{snapshot,sender,id}')::uuid);
insert into results values('activate-31',private.activate_linkedin_role(pg_temp.lid(12),pg_temp.lid(2),pg_temp.lid(31),(pg_temp.r('copy-31')->>'versionId')::uuid,(pg_temp.r('state-31')#>>'{snapshot,sender,id}')::uuid,3,'activate324-31',pg_temp.lid(901)));
select is(pg_temp.r('activate-31')->>'outcome','activated','the enrolled Role is activated');
set local role provena_worker;
insert into results values('admit-31',private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901)));
select is(pg_temp.r('admit-31')->>'outcome','admitted','one enrollment uses the sender account');
set local role provena_migrator;
-- The enrolled Role later loses its prospective binding, so it is affected only through its enrollment.
delete from app.linkedin_role_senders where role_id=pg_temp.lid(31);
insert into app.linkedin_role_senders(role_id,company_id,sender_account_id,sender_title,assigned_by_member_id)
values(pg_temp.lid(34),pg_temp.lid(21),pg_temp.lid(61),'',pg_temp.lid(11));
select is((select linkedin_sender_account_id from app.sequence_enrollments where id=(pg_temp.r('admit-31')->>'enrollmentId')::uuid),pg_temp.lid(61),
  'the enrollment pins the sender account');
select throws_ok($$insert into app.operator_tasks(type,company_id,assigned_member_id,dedupe_key) values('linkedin_sender_disconnected','32400000-0000-4000-8000-000000000021','32400000-0000-4000-8000-000000000011','linkedin_sender_disconnected:x')$$,
  '23514',null,'a LinkedIn sender task needs an incident');
insert into results values('slack-count-before',private.count_open_operator_tasks(pg_temp.lid(11),pg_temp.lid(1)));

-- Restricted and unknown from connected never open work.
update app.linkedin_sender_accounts set status='restricted' where id=pg_temp.lid(62);
update app.linkedin_sender_accounts set status='unknown',health_generation=health_generation+1 where id=pg_temp.lid(62);
select is((select pg_catalog.count(*)::integer from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(62)),0,
  'restricted and unknown states open no incident');
update app.linkedin_sender_accounts set status='connected' where id=pg_temp.lid(62);

-- Definite disconnect through the worker health settlement.
select pg_temp.due(pg_temp.lid(61));
set local role provena_worker;
select is((select pg_catalog.string_agg(private.settle_linkedin_account_health((claim->>'senderAccountId')::uuid,(claim->>'claimToken')::uuid,(claim->>'generation')::bigint,'disconnected',null),',')
  from pg_catalog.jsonb_array_elements(private.claim_linkedin_account_health('3241',10)) claim),'settled','the health check settles a definite disconnect');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('episode',episode,'openedBy',opened_by,'owner',owner_member_id,'resolved',resolved_at is not null)
  from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(61)),
  pg_catalog.jsonb_build_object('episode',1,'openedBy','health','owner',pg_temp.lid(11),'resolved',false),
  'a health disconnect opens episode one owned by the setup CPL');
select is((select pg_catalog.jsonb_build_object('status',status,'assigned',assigned_member_id,'role',role_id,'company',company_id,'dedupe',dedupe_key)
  from app.operator_tasks where linkedin_sender_incident_id=(pg_temp.incident(pg_temp.lid(61),1)).id),
  pg_catalog.jsonb_build_object('status','open','assigned',pg_temp.lid(11),'role',null,'company',pg_temp.lid(21),
    'dedupe','linkedin_sender_disconnected:'||(pg_temp.incident(pg_temp.lid(61),1)).id::text),
  'the incident opens one roleless open task assigned to its owner');

-- Repeated disconnects, unknown, restricted and claim-time unknown are no-ops.
select pg_temp.due(pg_temp.lid(61));
set local role provena_worker;
select is((select pg_catalog.string_agg(private.settle_linkedin_account_health((claim->>'senderAccountId')::uuid,(claim->>'claimToken')::uuid,(claim->>'generation')::bigint,'disconnected',null),',')
  from pg_catalog.jsonb_array_elements(private.claim_linkedin_account_health('3241',10)) claim),'settled','a repeat health disconnect settles');
set local role provena_migrator;
update app.linkedin_sender_accounts set status='unknown',health_generation=health_generation+1 where id=pg_temp.lid(61);
update app.linkedin_sender_accounts set status='restricted' where id=pg_temp.lid(61);
update app.linkedin_sender_accounts set status='disconnected' where id=pg_temp.lid(61);
select is((select pg_catalog.count(*)::integer from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(61)),1,
  'repeat disconnects and intermediate states keep one episode');
select is((select pg_catalog.count(*)::integer from app.operator_tasks where linkedin_sender_incident_id in
  (select id from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(61))),1,'and one task');

-- Definite disconnect through a fenced web attempt settlement.
insert into app.client_linkedin_invitations(id,company_id,role_id,expected_profile_url,sender_title,proxy_country_code,token_hash,created_by_member_id,status,generation,sender_account_id,correlation_id)
values(pg_temp.lid(121),pg_temp.lid(21),pg_temp.lid(32),'https://www.linkedin.com/in/manager-324c/','','US',repeat('c',64),pg_temp.lid(11),'verifying',1,pg_temp.lid(63),pg_temp.lid(904));
insert into app.client_linkedin_attempts(id,invitation_id,provider_connection_id,provider_workspace_id,generation,operation,claim_token,lease_expires_at,provider_account_id)
values(pg_temp.lid(131),pg_temp.lid(121),pg_temp.lid(41),'3241',1,'reconnect',pg_temp.lid(141),now()+interval '90 seconds','3241002');
set local role provena_web;
select is(private.settle_client_linkedin_attempt(pg_temp.lid(131),pg_temp.lid(141),1,'{"status":"disconnected","providerAccountId":"3241002"}')->>'outcome',
  'settled','the attempt settles a definite disconnect');
set local role provena_migrator;
select is((select opened_by from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(63) and resolved_at is null),'attempt',
  'an attempt disconnect opens one episode');
select is((select pg_catalog.count(*)::integer from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(63)),1,'exactly one attempt episode');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.sender_incident_opened'
  and resource_id in (select id from app.linkedin_sender_incidents where company_id in (pg_temp.lid(21),pg_temp.lid(22)))),2,'each opened episode is audited once');
insert into results values('task-61',pg_catalog.to_jsonb((pg_temp.task_of((pg_temp.incident(pg_temp.lid(61),1)).id)).id)),
('task-63',pg_catalog.to_jsonb((pg_temp.task_of((pg_temp.incident(pg_temp.lid(63),1)).id)).id)),
('incident-61',pg_catalog.to_jsonb((pg_temp.incident(pg_temp.lid(61),1)).id));

-- Visibility, the frozen task row shape and Slack isolation.
set local role provena_web;
insert into results values
('owner-tasks',private.load_linkedin_sender_tasks(pg_temp.lid(11),pg_temp.lid(1),100)),
('cpl-tasks',private.load_linkedin_sender_tasks(pg_temp.lid(12),pg_temp.lid(2),100)),
('unrelated-tasks',private.load_linkedin_sender_tasks(pg_temp.lid(13),pg_temp.lid(3),100)),
('otherco-tasks',private.load_linkedin_sender_tasks(pg_temp.lid(14),pg_temp.lid(4),100)),
('slack-owner-tasks',private.load_operator_tasks(pg_temp.lid(11),pg_temp.lid(1),100)),
('slack-count-after',private.count_open_operator_tasks(pg_temp.lid(11),pg_temp.lid(1)));
select is(pg_catalog.jsonb_array_length(pg_temp.r('owner-tasks')->'rows'),2,'the owner sees both incident tasks');
select is(pg_catalog.jsonb_array_length(pg_temp.r('cpl-tasks')->'rows'),1,'a CPL of two affected Roles sees one task');
select is(private.count_open_linkedin_sender_tasks(pg_temp.lid(12),pg_temp.lid(2))->>'count','1','and counts it once');
select is(pg_catalog.jsonb_array_length(pg_temp.r('unrelated-tasks')->'rows'),0,'an archived-Role CPL and unrelated Member see nothing');
select is(pg_catalog.jsonb_array_length(pg_temp.r('otherco-tasks')->'rows'),0,'another Company CPL sees nothing');
select is(private.count_open_linkedin_sender_tasks(pg_temp.lid(13),pg_temp.lid(3))->>'count','0','unrelated Members count nothing');
select is(private.load_linkedin_sender_tasks(pg_temp.lid(11),pg_temp.lid(2),10),'{"outcome":"actor_forbidden"}'::jsonb,'a wrong auth user is forbidden');
select is(private.count_open_linkedin_sender_tasks(pg_temp.lid(16),null),'{"outcome":"actor_forbidden"}'::jsonb,'an unbound Member is forbidden');
select throws_ok($$select private.load_linkedin_sender_tasks('32400000-0000-4000-8000-000000000011','32400000-0000-4000-8000-000000000001',0)$$,
  '22023',null,'a page limit outside 1..100 is invalid input');
select is(pg_temp.keys(pg_temp.r('cpl-tasks')->'rows'->0),
  array['affectedRoles','affectedRolesTruncated','companyId','companyName','companySlug','createdAt','dismissedAt','episode','id','incidentId','kind','openedAt','ownerAuthorized','ownerLockVersion','ownerMemberId','ownerName','reconnectRoleId','senderAccountId','senderFullName','status','viewerRelation'],
  'the task row has exactly the frozen keys');
select is(pg_temp.keys(pg_temp.r('cpl-tasks')),array['generatedAt','outcome','rows','truncated'],'the task page has exactly the frozen keys');
select is((pg_temp.r('cpl-tasks')->'rows'->0)-'createdAt'-'openedAt'-'id'-'incidentId',
  pg_catalog.jsonb_build_object('kind','linkedin_sender_disconnected','status','open','episode',1,'companyId',pg_temp.lid(21),
    'companyName','Incident Co A','companySlug','incident324-a','senderAccountId',pg_temp.lid(61),'senderFullName','Taylor Example',
    'ownerMemberId',pg_temp.lid(11),'ownerName','Setup Owner','ownerAuthorized',true,'ownerLockVersion',0,'viewerRelation','role_cpl',
    'affectedRoles',pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('roleId',pg_temp.lid(32),'title','Bound Role','current',true),
      pg_catalog.jsonb_build_object('roleId',pg_temp.lid(31),'title','Enrolled Role','current',false)),
    'affectedRolesTruncated',false,'reconnectRoleId',pg_temp.lid(32),'dismissedAt',null),
  'the CPL row names non-archived bound and enrolled Roles and prefers the bound Role for reconnect');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.r('owner-tasks')->'rows') row_value
  where row_value->>'viewerRelation'='owner'),2,'the owner relation is reported');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.r('owner-tasks')->'rows') row_value
  where (row_value->>'status'='dismissed')<>(row_value->>'dismissedAt' is not null)),0,'dismissedAt is present exactly for dismissed rows');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.r('slack-owner-tasks')->'rows') row_value
  where row_value->>'id' in (pg_temp.r('task-61')#>>'{}',pg_temp.r('task-63')#>>'{}')),0,'the Slack task page never returns LinkedIn tasks');
select is(pg_temp.r('slack-count-after')->'count',pg_temp.r('slack-count-before')->'count','the Slack badge count is unchanged');
select is(private.dismiss_operator_task(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('task-61')#>>'{}')::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())->>'outcome',
  'not_found','the Slack dismiss door cannot touch a LinkedIn task');
select is(private.restore_operator_task(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('task-61')#>>'{}')::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())->>'outcome',
  'not_found','the Slack restore door cannot touch a LinkedIn task');

set local role provena_migrator;
insert into results values('state-before',pg_catalog.to_jsonb(pg_temp.fixture_state()));

-- Dismiss and restore.
set local role provena_web;
insert into results values('dismiss-1',private.dismiss_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(201),pg_temp.lid(905)));
select is(pg_temp.r('dismiss-1'),pg_catalog.jsonb_build_object('outcome','dismissed','taskId',pg_temp.r('task-61')#>>'{}'),'an affected Role CPL dismisses the task');
select is(private.dismiss_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(201),pg_temp.lid(905)),
  pg_catalog.jsonb_build_object('outcome','replayed','taskId',pg_temp.r('task-61')#>>'{}'),'the same dismissal replays');
select is(private.restore_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(201),pg_temp.lid(905))->>'outcome',
  'idempotency_conflict','a reused key with another command conflicts');
select is(private.dismiss_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(202),pg_temp.lid(905))->>'outcome',
  'not_open','a dismissed task cannot be dismissed again');
select is(private.dismiss_linkedin_sender_task(pg_temp.lid(13),pg_temp.lid(3),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(203),pg_temp.lid(905))->>'outcome',
  'not_found','an unrelated Member cannot see or dismiss the task');
select is(private.dismiss_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(3),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(204),pg_temp.lid(905))->>'outcome',
  'actor_forbidden','a mismatched auth user is forbidden');
select is(private.restore_linkedin_sender_task(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('task-63')#>>'{}')::uuid,pg_temp.lid(205),pg_temp.lid(905))->>'outcome',
  'not_dismissed','an open task cannot be restored');
select is(private.count_open_linkedin_sender_tasks(pg_temp.lid(12),pg_temp.lid(2))->>'count','0','a dismissed task leaves the count');
insert into results values('cpl-dismissed',private.load_linkedin_sender_tasks(pg_temp.lid(12),pg_temp.lid(2),100));
select is((pg_temp.r('cpl-dismissed')->'rows'->0->>'status'),'dismissed','the dismissed task stays listed');
select ok((pg_temp.r('cpl-dismissed')->'rows'->0->>'dismissedAt') is not null,'with its dismissal time');
select is(private.restore_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(206),pg_temp.lid(905))->>'outcome',
  'restored','a recent dismissal can be restored');
select is(private.load_linkedin_sender_tasks(pg_temp.lid(12),pg_temp.lid(2),100)#>>'{rows,0,dismissedAt}',null,'a restored task has no dismissal time');
select is(private.dismiss_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(207),pg_temp.lid(905))->>'outcome',
  'dismissed','the task is dismissed again');

-- Owner claim and reassignment.
insert into results values('claim',private.change_linkedin_sender_incident_owner(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(12),0,pg_temp.lid(301),pg_temp.lid(906)));
select is(pg_temp.r('claim'),pg_catalog.jsonb_build_object('outcome','claimed','incidentId',pg_temp.r('incident-61')#>>'{}','ownerMemberId',pg_temp.lid(12),'ownerLockVersion',1),
  'a Member claims the incident');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(12),0,pg_temp.lid(301),pg_temp.lid(906)),
  pg_temp.r('claim')||'{"outcome":"replayed"}'::jsonb,'the same claim replays');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(13),0,pg_temp.lid(301),pg_temp.lid(906))->>'outcome',
  'idempotency_conflict','a reused owner key with another target conflicts');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(13),0,pg_temp.lid(302),pg_temp.lid(906)),
  pg_catalog.jsonb_build_object('outcome','state_conflict','ownerMemberId',pg_temp.lid(12),'ownerLockVersion',1),'a stale owner version loses');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(16),1,pg_temp.lid(303),pg_temp.lid(906))->>'outcome',
  'target_ineligible','an unbound Member cannot own the incident');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.gen_random_uuid(),pg_temp.lid(11),0,pg_temp.lid(304),pg_temp.lid(906))->>'outcome',
  'not_found','an unknown incident is not found');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(3),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(11),1,pg_temp.lid(305),pg_temp.lid(906))->>'outcome',
  'actor_forbidden','a mismatched auth user cannot change ownership');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(15),1,pg_temp.lid(306),pg_temp.lid(906))->>'outcome',
  'reassigned','an active Member with Company access reassigns the incident');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(15),2,pg_temp.lid(309),pg_temp.lid(906)),
  pg_catalog.jsonb_build_object('outcome','unchanged','incidentId',pg_temp.r('incident-61')#>>'{}','ownerMemberId',pg_temp.lid(15),'ownerLockVersion',2),
  'naming the current owner is unchanged and keeps the version');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(15),2,pg_temp.lid(309),pg_temp.lid(906)),
  pg_catalog.jsonb_build_object('outcome','replayed','incidentId',pg_temp.r('incident-61')#>>'{}','ownerMemberId',pg_temp.lid(15),'ownerLockVersion',2),
  'an unchanged result replays from its receipt');
select is((private.load_linkedin_sender_tasks(pg_temp.lid(11),pg_temp.lid(1),100)->'rows')->0->>'senderAccountId',pg_temp.lid(63)::text,
  'the former owner keeps only the tasks they still own');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('owner',owner_member_id,'version',owner_lock_version,'changedBy',owner_changed_by_member_id)
  from app.linkedin_sender_incidents where id=(pg_temp.r('incident-61')#>>'{}')::uuid),
  pg_catalog.jsonb_build_object('owner',pg_temp.lid(15),'version',2,'changedBy',pg_temp.lid(11)),'the incident records the new owner and version');
select is((select assigned_member_id from app.operator_tasks where id=(pg_temp.r('task-61')#>>'{}')::uuid),pg_temp.lid(15),'the task follows the owner');
select is((select owner_member_id from app.linkedin_sender_accounts where id=pg_temp.lid(61)),pg_temp.lid(11),'the account setup owner is never rewritten');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.sender_incident_owner_changed'
  and resource_id=(pg_temp.r('incident-61')#>>'{}')::uuid),2,'each owner change is audited once');
update app.members set status='revoked',revoked_at=now() where id=pg_temp.lid(15);

-- Company and Role incident documents.
set local role provena_web;
insert into results values
('company-a',private.load_company_linkedin_sender_incidents(pg_temp.lid(13),pg_temp.lid(3),pg_temp.lid(21))),
('role-31',private.load_role_linkedin_sender_incident(pg_temp.lid(13),pg_temp.lid(3),pg_temp.lid(31))),
('role-32',private.load_role_linkedin_sender_incident(pg_temp.lid(13),pg_temp.lid(3),pg_temp.lid(32))),
('role-33',private.load_role_linkedin_sender_incident(pg_temp.lid(13),pg_temp.lid(3),pg_temp.lid(33)));
select is(pg_temp.keys(pg_temp.r('company-a')),array['companyId','eligibleMembers','eligibleMembersTruncated','incidents','incidentsTruncated','outcome'],
  'the company document has exactly the frozen keys');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.r('company-a')->'incidents') incident
  where pg_temp.keys(incident)<>array['affectedRoles','affectedRolesTruncated','episode','incidentId','openedAt','openedBy','ownerAuthorized','ownerChangedAt','ownerLockVersion','ownerMemberId','ownerName','reconnectRoleId','senderAccountId','senderFullName','taskId','taskStatus','viewerIsOwner']),
  0,'every incident document has exactly the frozen keys');
select is(pg_catalog.jsonb_array_length(pg_temp.r('company-a')->'incidents'),2,'any active Member reads both unresolved Company incidents');
select is((select pg_catalog.jsonb_build_object('owner',incident->>'ownerMemberId','authorized',incident->'ownerAuthorized','name',incident->>'ownerName','task',incident->>'taskStatus')
  from pg_catalog.jsonb_array_elements(pg_temp.r('company-a')->'incidents') incident where incident->>'senderAccountId'=pg_temp.lid(61)::text),
  pg_catalog.jsonb_build_object('owner',pg_temp.lid(15),'authorized',false,'name','Leaving Owner','task','dismissed'),
  'a revoked owner stays owner and is flagged as needing handoff');
select is((select pg_catalog.array_agg(member->>'id' order by member->>'id') from pg_catalog.jsonb_array_elements(pg_temp.r('company-a')->'eligibleMembers') member
  where member->>'id' like '32400000-%'),
  array[pg_temp.lid(11)::text,pg_temp.lid(12)::text,pg_temp.lid(13)::text,pg_temp.lid(14)::text],'only active auth-bound Members are eligible owners');
select is((select member->>'displayName' from pg_catalog.jsonb_array_elements(pg_temp.r('company-a')->'eligibleMembers') member where member->>'id'=pg_temp.lid(13)::text),
  'unrelated324@example.test','a blank display name falls back to the email');
select is(private.load_company_linkedin_sender_incidents(pg_temp.lid(13),pg_temp.lid(3),pg_catalog.gen_random_uuid()),'{"outcome":"not_found"}'::jsonb,'an unknown Company is not found');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(15),2,pg_temp.lid(307),pg_temp.lid(906))->>'outcome',
  'target_ineligible','a revoked Member cannot receive ownership');
select is(pg_temp.r('role-31')->>'incidentCount','1','the enrolled-only Role is affected');
select is(pg_temp.r('role-31')#>>'{incident,senderAccountId}',pg_temp.lid(61)::text,'through its enrollment sender');
select is(pg_temp.keys(pg_temp.r('role-31')->'incident'),
  array['companySlug','episode','incidentId','openedAt','ownerAuthorized','ownerMemberId','ownerName','reconnectRoleId','senderAccountId','senderFullName','taskId','taskStatus'],
  'the role incident has exactly the frozen keys');
select is(pg_temp.keys(pg_temp.r('role-31')),array['incident','incidentCount','outcome','roleId'],'the role document has exactly the frozen keys');
select is(pg_temp.r('role-32')#>>'{incident,reconnectRoleId}',pg_temp.lid(32)::text,'the bound Role reconnects in place');
select is(pg_temp.r('role-33')->'incident','null'::jsonb,'an unaffected Role has no incident');
select is(pg_temp.r('role-33')->>'incidentCount','0','and a zero count');
select is((select pg_catalog.count(*)::integer from results where name like 'role-3%'
  and ((result->'incident'='null'::jsonb)<>((result->>'incidentCount')::integer=0)
    or (result->'incident'<>'null'::jsonb and ((result#>>'{incident,taskId}') is null)<>((result#>>'{incident,taskStatus}') is null)))),0,
  'incident is null exactly when the count is zero and task id and status are null together');
select is(private.load_role_linkedin_sender_incident(pg_temp.lid(13),pg_temp.lid(3),pg_catalog.gen_random_uuid()),'{"outcome":"not_found"}'::jsonb,'an unknown Role is not found');

set local role provena_migrator;
select is(pg_temp.fixture_state(),pg_temp.r('state-before')#>>'{}','task and owner actions leave sender accounts, Role senders, enrollments and activations unchanged');

-- A disconnect during a dismissed episode creates no new work.
select pg_temp.due(pg_temp.lid(61));
set local role provena_worker;
select is((select pg_catalog.string_agg(private.settle_linkedin_account_health((claim->>'senderAccountId')::uuid,(claim->>'claimToken')::uuid,(claim->>'generation')::bigint,'disconnected',null),',')
  from pg_catalog.jsonb_array_elements(private.claim_linkedin_account_health('3241',10)) claim),'settled','another disconnect settles while dismissed');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('tasks',pg_catalog.count(*),'status',pg_catalog.min(status)) from app.operator_tasks
  where linkedin_sender_incident_id in (select id from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(61))),
  '{"tasks":1,"status":"dismissed"}'::jsonb,'dismissal is never re-created within an episode');

-- Verified recovery completes open and dismissed tasks.
select pg_temp.due(pg_temp.lid(61));
select pg_temp.due(pg_temp.lid(63));
set local role provena_worker;
select is((select pg_catalog.string_agg(private.settle_linkedin_account_health((claim->>'senderAccountId')::uuid,(claim->>'claimToken')::uuid,(claim->>'generation')::bigint,'connected',
    case claim->>'senderAccountId' when pg_temp.lid(61)::text then 'https://www.linkedin.com/in/manager-324a/' else 'https://www.linkedin.com/in/manager-324c/' end),',')
  from pg_catalog.jsonb_array_elements(private.claim_linkedin_account_health('3241',10)) claim),'settled,settled','both senders verify a reconnection');
set local role provena_migrator;
select is((select pg_catalog.array_agg(resolution_code order by sender_account_id) from app.linkedin_sender_incidents where sender_account_id in (pg_temp.lid(61),pg_temp.lid(63))),
  array['verified_reconnected','verified_reconnected'],'verified reconnection resolves both episodes');
select is((select pg_catalog.array_agg(status order by id) from app.operator_tasks where id in ((pg_temp.r('task-61')#>>'{}')::uuid,(pg_temp.r('task-63')#>>'{}')::uuid)),
  array['completed','completed'],'the dismissed and the open task are both completed');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='operator_task.completed'
  and resource_id in ((pg_temp.r('task-61')#>>'{}')::uuid,(pg_temp.r('task-63')#>>'{}')::uuid)),2,'each completion is audited');
set local role provena_web;
select is(private.restore_linkedin_sender_task(pg_temp.lid(12),pg_temp.lid(2),(pg_temp.r('task-61')#>>'{}')::uuid,pg_temp.lid(208),pg_temp.lid(905))->>'outcome',
  'work_completed','a resolved episode cannot be restored');
select is(private.change_linkedin_sender_incident_owner(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('incident-61')#>>'{}')::uuid,pg_temp.lid(11),2,pg_temp.lid(308),pg_temp.lid(906))->>'outcome',
  'resolved','a resolved incident cannot change owner');
select is(pg_catalog.jsonb_array_length(private.load_linkedin_sender_tasks(pg_temp.lid(12),pg_temp.lid(2),100)->'rows'),0,'completed tasks leave the page');
select is(private.load_role_linkedin_sender_incident(pg_temp.lid(12),pg_temp.lid(2),pg_temp.lid(31)),
  pg_catalog.jsonb_build_object('outcome','loaded','roleId',pg_temp.lid(31),'incident',null,'incidentCount',0),'the Role has no unresolved incident');

-- A later genuine disconnect is a new episode that keeps the current owner.
set local role provena_migrator;
update app.linkedin_sender_accounts set verified_at=now()-interval '1 hour' where id=pg_temp.lid(61);
select pg_temp.due(pg_temp.lid(61));
set local role provena_worker;
select is((select pg_catalog.string_agg(private.settle_linkedin_account_health((claim->>'senderAccountId')::uuid,(claim->>'claimToken')::uuid,(claim->>'generation')::bigint,'disconnected',null),',')
  from pg_catalog.jsonb_array_elements(private.claim_linkedin_account_health('3241',10)) claim),'settled','a later disconnect settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('owner',owner_member_id,'version',owner_lock_version,'resolved',resolved_at is not null) from app.linkedin_sender_incidents
  where sender_account_id=pg_temp.lid(61) and episode=2),
  pg_catalog.jsonb_build_object('owner',pg_temp.lid(15),'version',0,'resolved',false),'episode two inherits the reassigned owner even while that owner needs handoff');
select is((select pg_catalog.jsonb_build_object('status',status,'assigned',assigned_member_id) from app.operator_tasks
  where linkedin_sender_incident_id=(pg_temp.incident(pg_temp.lid(61),2)).id),
  pg_catalog.jsonb_build_object('status','open','assigned',pg_temp.lid(15)),'episode two has its own open task');
select is((select owner_member_id from app.linkedin_sender_accounts where id=pg_temp.lid(61)),pg_temp.lid(11),'the setup owner still is not rewritten');

-- Another Company keeps its own visibility.
select pg_temp.due(pg_temp.lid(62));
set local role provena_worker;
select is((select pg_catalog.string_agg(private.settle_linkedin_account_health((claim->>'senderAccountId')::uuid,(claim->>'claimToken')::uuid,(claim->>'generation')::bigint,'disconnected',null),',')
  from pg_catalog.jsonb_array_elements(private.claim_linkedin_account_health('3242',10)) claim),'settled','another Company sender disconnects');
set local role provena_web;
select is((private.load_linkedin_sender_tasks(pg_temp.lid(14),pg_temp.lid(4),100)->'rows')->0->>'viewerRelation','role_cpl','the other Company CPL sees its task');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(private.load_linkedin_sender_tasks(pg_temp.lid(12),pg_temp.lid(2),100)->'rows') row_value
  where row_value->>'companyId'=pg_temp.lid(22)::text),0,'a CPL of another Company does not');

set local role provena_migrator;
select ok(exists(select 1 from app.idempotency_records where scope='linkedin_incident_owner:'||pg_temp.lid(11)::text
  and idempotency_key=pg_temp.lid(309)::text and response_json->>'outcome'='unchanged'),'the unchanged result stores its receipt');

-- The migration backfill: a disconnected account without an unresolved episode gets one. Insert does not fire the status trigger.
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(54),'https://www.linkedin.com/in/manager-324d/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,status,verified_at,next_health_check_at)
values(pg_temp.lid(64),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(54),'3241003','Jordan Example',pg_temp.lid(12),'disconnected',now()-interval '1 hour',now()+interval '1 hour');
select is((select pg_catalog.count(*)::integer from app.linkedin_sender_incidents where sender_account_id=pg_temp.lid(64)),0,'an inserted disconnected account has no episode yet');
select ok(private.backfill_linkedin_sender_incidents()>=1,'the backfill opens at least the fixture episode');
select is((select pg_catalog.jsonb_build_object('episode',incident.episode,'openedBy',incident.opened_by,'owner',incident.owner_member_id,
    'taskStatus',task.status,'assigned',task.assigned_member_id,'audits',(select pg_catalog.count(*) from app.audit_events audit
      where audit.action='linkedin.sender_incident_opened' and audit.resource_id=incident.id))
  from app.linkedin_sender_incidents incident join app.operator_tasks task on task.linkedin_sender_incident_id=incident.id
  where incident.sender_account_id=pg_temp.lid(64)),
  pg_catalog.jsonb_build_object('episode',1,'openedBy','backfill','owner',pg_temp.lid(12),'taskStatus','open','assigned',pg_temp.lid(12),'audits',1),
  'the backfill opens episode one, an open task for the setup owner and one audit');
select ok(private.backfill_linkedin_sender_incidents()>=0,'the backfill runs again');
select is((select pg_catalog.count(*)::integer from app.linkedin_sender_incidents where sender_account_id in (pg_temp.lid(61),pg_temp.lid(62),pg_temp.lid(63),pg_temp.lid(64))),5,
  'a repeated backfill opens nothing for senders that already have an unresolved episode');
select is((select pg_catalog.count(*)::integer from app.linkedin_sender_accounts account where account.company_id in (pg_temp.lid(21),pg_temp.lid(22))
  and account.status='disconnected' and not exists(select 1 from app.linkedin_sender_incidents incident where incident.sender_account_id=account.id and incident.resolved_at is null)),
  0,'every disconnected fixture sender has an unresolved episode');

select * from finish();
rollback;
