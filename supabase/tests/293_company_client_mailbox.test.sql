begin;
select plan(57);
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
 select ('29300000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.command(action_value text,resource_value uuid,key_value integer,version_value integer default 0,role_value integer default null)
returns jsonb language sql as $fn$
 select pg_catalog.jsonb_build_object('action',action_value,'resourceId',resource_value,'companyId',pg_temp.tid(21),'roleId',pg_temp.tid(role_value),
   'expectedLockVersion',version_value,'idempotencyKey',pg_temp.tid(key_value),'correlationId',pg_temp.tid(50),'email','company-client@business.example.test',
   'firstName','Synthetic','lastName','Client','title','Recruiter','tokenHash',repeat('a',64),'adminTokenHash',repeat('b',64));
$fn$;
create temp table results(name text primary key,value jsonb);
grant all on table results to provena_web,provena_worker,provena_migrator;
insert into auth.users(id) values(pg_temp.tid(1)),(pg_temp.tid(2));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.tid(11),pg_temp.tid(1),'company-mailbox-member@example.test','Synthetic Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
 (pg_temp.tid(21),'Company Without Roles','company-without-roles','UTC',pg_temp.tid(11)),
 (pg_temp.tid(22),'Other Company','other-company-mailbox','UTC',pg_temp.tid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
 values(pg_temp.tid(41),'instantly','global','global','Synthetic Provider','connected','{}','{}',now(),pg_temp.tid(11));
select ok(has_function_privilege('provena_web','private.load_client_mailboxes(uuid,uuid,uuid,uuid)','execute'),'web may read explicit company scope');
select ok(not has_function_privilege('provena_worker','private.load_client_mailboxes(uuid,uuid,uuid,uuid)','execute'),'worker cannot read Member company inventory');
select ok(not has_function_privilege('anon','private.load_client_mailboxes(uuid,uuid,uuid,uuid)','execute'),'anonymous role cannot read company inventory');
select ok(not has_function_privilege('authenticated','private.load_client_mailboxes(uuid,uuid,uuid,uuid)','execute'),'authenticated role cannot read company inventory');
select col_is_null('app','client_mailbox_invitations','role_id','company invitation has a genuinely optional role');
select fk_ok('app','client_mailbox_invitations','company_id','app','companies','id','company invitations retain direct company referential integrity');
set local role provena_web;
select is(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(2),pg_temp.tid(21),null)->>'outcome','actor_forbidden','company inventory checks actor pair');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(2),pg_temp.command('invite',null,101))->>'outcome','actor_forbidden','company invite checks actor pair');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)-'roleId')->>'outcome','invalid_request','omitted role scope is not implicitly company scope');
select is(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(999),null)->>'outcome','not_found','unknown company is refused');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)||pg_catalog.jsonb_build_object('companyId',pg_temp.tid(999)))->>'outcome','not_found','unknown company cannot receive invitation');
insert into results values('invite',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)));
select is((select value->>'outcome' from results where name='invite'),'accepted','company with no roles can invite');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)),(select value from results where name='invite'),'company invitation replays its exact receipt');
select is(private.load_client_mailbox_invitation(repeat('a',64),'connect')->>'roleTitle',null::text,'company public consent has no invented role title');
select is(private.load_client_mailbox_invitation(repeat('a',64),'connect')->>'companyName','Company Without Roles','company public consent names its company');
select is(private.load_client_mailbox_invitation(repeat('b',64),'admin')->>'authorizationUrl',null::text,'company admin help cannot expose OAuth URL');
select is(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(21),null)->>'roleId',null::text,'company inventory has no destination role');
select is(pg_catalog.jsonb_array_length(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(21),null)->'invitations'),1,'company inventory includes company invitation');
select is(private.request_client_mailbox_connection(repeat('a',64))->>'outcome','accepted','company consent creates durable work without a role');
set local role provena_worker;
insert into results values('init',private.claim_client_mailbox_work());
select is((select value->>'operation' from results where name='init'),'initialize','company consent claims initialization');
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='init'),(select(value->>'claimToken')::uuid from results where name='init'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','company-synthetic-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set next_attempt_at=now() where id=(select(value->>'id')::uuid from results where name='init');
set local role provena_worker;
insert into results values('poll',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='poll'),(select(value->>'claimToken')::uuid from results where name='poll'),
 '{"outcome":"accepted","value":{"status":"connected","email":"company-client@business.example.test"}}'::jsonb);
set local role provena_migrator;
insert into results select 'inbox',pg_catalog.jsonb_build_object('id',id) from app.sending_inboxes where email='company-client@business.example.test';
select is((select count(*)::integer from app.roles where company_id=pg_temp.tid(21)),0,'connection does not create a placeholder role');
select is((select count(*)::integer from app.client_mailbox_assignments where sending_inbox_id=(select(value->>'id')::uuid from results where name='inbox')),0,'company connection creates no assignment history');
select ok((select origin='client_connected' and client_connection_status='connected' and not warmup_enabled and sending_domain_id is null from app.sending_inboxes where id=(select(value->>'id')::uuid from results where name='inbox')),'company connection creates a connected client mailbox without warmup');
select is((select count(*)::integer from app.campaigns where company_id=pg_temp.tid(21)),0,'company connection never launches outreach');
select is((select role_id from app.client_mailbox_invitations where id=(select(value->>'resourceId')::uuid from results where name='invite')),null::uuid,'stored company invitation remains role independent');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
 (pg_temp.tid(31),pg_temp.tid(21),'First Role','active','UTC',pg_temp.tid(11)),
 (pg_temp.tid(32),pg_temp.tid(21),'Archived Role','active','UTC',pg_temp.tid(11)),
 (pg_temp.tid(33),pg_temp.tid(22),'Other Company Role','active','UTC',pg_temp.tid(11));
update app.roles set status='archived',archived_at=now() where id=pg_temp.tid(32);
set local role provena_web;
select is(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(21),null)->'mailboxes'->0->>'roleId',null::text,'company inventory exposes the mailbox as available');
select is(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(21),pg_temp.tid(31))->'mailboxes'->0->>'roleId',null::text,'role inventory can find company available mailbox');
select is(pg_catalog.jsonb_array_length(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(21),pg_temp.tid(31))->'invitations'),0,'role inventory does not own company invitation');
select is(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(22),pg_temp.tid(31))->>'outcome','not_found','inventory rejects role from another company');
select is(pg_catalog.jsonb_array_length(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(22),null)->'mailboxes'),0,'other company cannot list the connected mailbox');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('attach',(select(value->>'id')::uuid from results where name='inbox'),102))->>'outcome','invalid_request','attach requires a real destination role');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('assign',(select(value->>'id')::uuid from results where name='inbox'),103))->>'outcome','invalid_request','explicit transfer requires a destination role');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('attach',(select(value->>'id')::uuid from results where name='inbox'),104,0,33))->>'outcome','not_found','attach cannot cross company boundary');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('attach',(select(value->>'id')::uuid from results where name='inbox'),105,0,32))->>'outcome','not_found','attach cannot target archived role');
insert into results values('attach',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('attach',(select(value->>'id')::uuid from results where name='inbox'),106,0,31)));
select is((select value->>'outcome' from results where name='attach'),'accepted','Add mailbox attaches available connection without another consent');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('attach',(select(value->>'id')::uuid from results where name='inbox'),106,0,31)),(select value from results where name='attach'),'attach replays same receipt');
set local role provena_migrator;
select is((select count(*)::integer from app.client_mailbox_assignments where sending_inbox_id=(select(value->>'id')::uuid from results where name='inbox')),1,'attachment records exactly one role assignment');
select is((select count(*)::integer from app.client_mailbox_oauth_sessions),1,'attachment creates no extra OAuth work');
select is((select role_id from app.client_mailbox_assignments where sending_inbox_id=(select(value->>'id')::uuid from results where name='inbox') and ended_at is null),pg_temp.tid(31),'available inbox belongs to selected role');
update app.roles set status='active',archived_at=null where id=pg_temp.tid(32);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('attach',(select(value->>'id')::uuid from results where name='inbox'),107,0,32))->>'outcome','state_conflict','stale picker cannot replace winning attachment');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('attach',(select(value->>'id')::uuid from results where name='inbox'),108,1,32))->>'outcome','mailbox_in_use','fresh picker cannot steal another role mailbox');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('assign',(select(value->>'id')::uuid from results where name='inbox'),109,1,32)||'{"followupPolicy":"finish"}'::jsonb)->>'outcome','accepted','explicit company transfer remains separate from Add mailbox');
insert into results values('revocable',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,110)||pg_catalog.jsonb_build_object('email','company-revoke@business.example.test','tokenHash',repeat('c',64),'adminTokenHash',repeat('d',64))));
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='revocable'),111,0,31))->>'outcome','not_found','role scope cannot revoke company invitation');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='revocable'),112))->>'outcome','accepted','company scope revokes its own invitation');
insert into results values('roleInvite',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,118,0,31)||pg_catalog.jsonb_build_object('email','role-invite@business.example.test','tokenHash',repeat('1',64),'adminTokenHash',repeat('2',64))));
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(21),null)->'invitations') v where v->>'id'=(select value->>'resourceId' from results where name='roleInvite')),'company inventory includes role-scoped invitations');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='roleInvite'),119,0,32))->>'outcome','not_found','another role cannot revoke role-scoped invitation');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='roleInvite'),120)||pg_catalog.jsonb_build_object('companyId',pg_temp.tid(22)))->>'outcome','not_found','another company cannot revoke role-scoped invitation');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='roleInvite'),121))->>'outcome','accepted','company management can revoke its role-scoped invitation');
insert into results values('archivedInvite',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,113)||pg_catalog.jsonb_build_object('email','company-archive@business.example.test','tokenHash',repeat('e',64),'adminTokenHash',repeat('f',64))));
select private.request_client_mailbox_connection(repeat('e',64));
set local role provena_worker;
insert into results values('archivedInit',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='archivedInit'),(select(value->>'claimToken')::uuid from results where name='archivedInit'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','archived-company-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set next_attempt_at=now() where id=(select(value->>'id')::uuid from results where name='archivedInit');
update app.companies set status='archived',archived_at=now() where id=pg_temp.tid(21);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,114))->>'outcome','not_found','archived company cannot invite');
select is(private.request_client_mailbox_connection(repeat('e',64))->>'outcome','unavailable','archived company cannot request another OAuth attempt');
set local role provena_worker;
insert into results values('archivedPoll',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='archivedPoll'),(select(value->>'claimToken')::uuid from results where name='archivedPoll'),
 '{"outcome":"accepted","value":{"status":"connected","email":"company-archive@business.example.test"}}'::jsonb);
set local role provena_migrator;
select is((select count(*)::integer from app.sending_inboxes where email='company-archive@business.example.test'),0,'late provider success cannot import into archived company');
select ok((select remediation_reason='ownership_conflict' and remediation_resolved_at is null from app.client_mailbox_oauth_sessions where id=(select(value->>'id')::uuid from results where name='archivedPoll')),'late archived success retains scoped remediation evidence');
update app.client_mailbox_oauth_sessions set provider_expires_at=now()-interval '1 second' where id=(select(value->>'id')::uuid from results where name='archivedPoll');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='archivedPoll'),115,2,31)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','not_found','role scope cannot resolve company invitation remediation');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='archivedPoll'),116,2)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','accepted','company cleanup remains available after archive');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',(select(value->>'id')::uuid from results where name='inbox'),117,2))->>'outcome','accepted','company disconnect does not require selecting its assigned role');
set local role provena_migrator;
select is((select client_connection_status from app.sending_inboxes where id=(select(value->>'id')::uuid from results where name='inbox')),'disconnecting','company disconnect fences provider sending');
select is((select count(*)::integer from app.client_mailbox_assignments where sending_inbox_id=(select(value->>'id')::uuid from results where name='inbox') and ended_at is null),0,'company disconnect ends active assignment');
reset role;
select * from finish();
rollback;
