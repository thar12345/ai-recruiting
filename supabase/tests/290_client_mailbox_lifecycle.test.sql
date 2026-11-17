begin;
select plan(121);
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
 select ('27800000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.command(action_value text,resource_value uuid,key_value integer,version_value integer default 0,role_value integer default 31)
returns jsonb language sql as $fn$
 select pg_catalog.jsonb_build_object('action',action_value,'resourceId',resource_value,'companyId',pg_temp.tid(21),'roleId',pg_temp.tid(role_value),
   'expectedLockVersion',version_value,'idempotencyKey',pg_temp.tid(key_value),'correlationId',pg_temp.tid(50),'email','client@business.example.test',
   'firstName','Synthetic','lastName','Client','title','Recruiter','tokenHash',repeat('a',64),'adminTokenHash',repeat('b',64),'followupPolicy','finish');
$fn$;
create temp table results(name text primary key,value jsonb);
grant all on table results to provena_web,provena_worker,provena_migrator;
insert into auth.users(id) values(pg_temp.tid(1)),(pg_temp.tid(2));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.tid(11),pg_temp.tid(1),'mailbox-member@example.test','Synthetic Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.tid(21),'Connection Company','mailbox-connection-company','UTC',pg_temp.tid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
 (pg_temp.tid(31),pg_temp.tid(21),'Initial Role','active','UTC',pg_temp.tid(11)),
 (pg_temp.tid(32),pg_temp.tid(21),'Next Role','active','UTC',pg_temp.tid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
 values(pg_temp.tid(41),'instantly','global','global','Synthetic Provider','connected',jsonb_build_object('workspace_id',pg_temp.tid(51)),'{}',now(),pg_temp.tid(11));
select ok((select relrowsecurity from pg_class where oid='app.client_mailbox_invitations'::regclass),'invitation rows require RLS');
select ok((select relrowsecurity from pg_class where oid='app.client_mailbox_oauth_sessions'::regclass),'session rows require RLS');
select ok(not has_table_privilege('provena_web','app.client_mailbox_invitations','select'),'web cannot read private invitation table');
select ok(not has_table_privilege('provena_worker','app.client_mailbox_oauth_sessions','select'),'worker cannot read private session table');
select ok(has_function_privilege('provena_web','private.command_client_mailbox(uuid,uuid,jsonb)','execute'),'web may execute Member command');
select ok(not has_function_privilege('provena_worker','private.command_client_mailbox(uuid,uuid,jsonb)','execute'),'worker cannot impersonate Member command');
select ok(not has_function_privilege('provena_web','private.claim_client_mailbox_work()','execute'),'web cannot claim provider work');
select ok(not has_function_privilege('anon','private.load_client_mailbox_invitation(text,text)','execute'),'anonymous database role cannot use public transport door directly');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(2),pg_temp.command('invite',null,101))->>'outcome','actor_forbidden','actor pair is checked');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)||'{"email":"bad"}'::jsonb)->>'outcome','invalid_request','invalid address refused');
insert into results values('invite',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)));
select is((select value->>'outcome' from results where name='invite'),'accepted','Member creates invite');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)),(select value from results where name='invite'),'identical command replays exact receipt');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)||pg_catalog.jsonb_build_object('correlationId',pg_temp.tid(999))),(select value from results where name='invite'),'a new request correlation does not defeat idempotent replay');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,101)||pg_catalog.jsonb_build_object('tokenHash',repeat('c',64)))->>'outcome','idempotency_conflict','changed bearer under reused key refused');
select is(private.load_client_mailbox_invitation(repeat('a',64),'connect')->>'outcome','loaded','connect bearer can read invitation');
select is(private.load_client_mailbox_invitation(repeat('a',64),'admin')->>'outcome','unavailable','connect capability cannot serve as administrator capability');
select is(private.request_client_mailbox_connection(repeat('b',64))->>'outcome','unavailable','administrator capability cannot start OAuth');
select is(private.request_client_mailbox_connection(repeat('a',64))->>'outcome','accepted','explicit connect request persists intent');
select is(private.request_client_mailbox_connection(repeat('a',64))->>'outcome','pending','repeated start never creates parallel init');
set local role provena_worker;
insert into results values('claim',private.claim_client_mailbox_work());
select is((select value->>'operation' from results where name='claim'),'initialize','worker claims initialization');
select is((select value->>'providerWorkspaceId' from results where name='claim'),pg_temp.tid(51)::text,'a fresh bound connection admits first OAuth without an inbound webhook');
select is(private.claim_client_mailbox_work(),null::jsonb,'claimed attempt cannot be claimed twice');
select private.settle_client_mailbox_work((select (value->>'id')::uuid from results where name='claim'),pg_temp.tid(999),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','synthetic-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_migrator;
select is((select status from app.client_mailbox_oauth_sessions where id=(select(value->>'id')::uuid from results where name='claim')),'claimed','wrong claim token cannot settle');
set local role provena_worker;
select private.settle_client_mailbox_work((select (value->>'id')::uuid from results where name='claim'),(select (value->>'claimToken')::uuid from results where name='claim'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','synthetic-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_web;
select is(private.load_client_mailbox_invitation(repeat('a',64),'connect')->>'authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','connect bearer receives validated Google URL');
select is(private.load_client_mailbox_invitation(repeat('b',64),'admin')->>'authorizationUrl',null::text,'administrator never receives OAuth URL');
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set next_attempt_at=now() where invitation_id=(select(value->>'resourceId')::uuid from results where name='invite');
set local role provena_worker;
insert into results values('poll',private.claim_client_mailbox_work());
select is((select value->>'operation' from results where name='poll'),'poll','worker owns terminal-consuming poll');
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='poll'),(select(value->>'claimToken')::uuid from results where name='poll'),
 '{"outcome":"accepted","value":{"status":"connected","email":"client@business.example.test"}}'::jsonb);
set local role provena_migrator;
select is((select status from app.client_mailbox_invitations where id=(select(value->>'resourceId')::uuid from results where name='invite')),'connected','exact address binds connection');
select ok((select origin='client_connected' and not warmup_enabled and client_connection_status='connected' and sending_domain_id is null and last_health_sync_at is null from app.sending_inboxes where email='client@business.example.test'),'import skips warmup but still awaits health observation');
select is((select count(*)::integer from app.campaigns where company_id=pg_temp.tid(21)),0,'connection never launches or creates campaign');
select ok((select authorization_url is null and provider_session_id is null and completed_at is not null from app.client_mailbox_oauth_sessions where id=(select(value->>'id')::uuid from results where name='poll')),'terminal settlement destroys session secrets');
select is((select expires_at-created_at from app.client_mailbox_invitations where id=(select(value->>'resourceId')::uuid from results where name='invite')),interval '7 days','invitation lasts exactly seven days');
insert into results select 'inbox',pg_catalog.jsonb_build_object('id',id) from app.sending_inboxes where email='client@business.example.test';
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('assign',(select(value->>'id')::uuid from results where name='inbox'),102,0,32))->>'outcome','accepted','same company may reassign without OAuth');
set local role provena_migrator;
select is((select count(*)::integer from app.client_mailbox_assignments where sending_inbox_id=(select(value->>'id')::uuid from results where name='inbox')),2,'old role assignment retained');
select is((select role_id from app.client_mailbox_assignments where sending_inbox_id=(select(value->>'id')::uuid from results where name='inbox') and ended_at is null),pg_temp.tid(32),'only destination owns new outreach');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',(select(value->>'id')::uuid from results where name='inbox'),103,0,32))->>'outcome','state_conflict','stale command cannot disconnect');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',(select(value->>'id')::uuid from results where name='inbox'),104,1,32))->>'outcome','accepted','disconnect admits only after local fence');
set local role provena_migrator;
select is((select client_connection_status from app.sending_inboxes where id=(select(value->>'id')::uuid from results where name='inbox')),'disconnecting','local fence precedes provider removal');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,150)||pg_catalog.jsonb_build_object('tokenHash',repeat('e',64),'adminTokenHash',repeat('f',64)))->>'outcome','state_conflict','reconnect invitation refused while provider deletion is in flight');
select is(private.request_client_mailbox_connection(repeat('a',64))->>'outcome','unavailable','old capability cannot authorize during disconnect');
select is(private.load_client_mailbox_invitation(repeat('a',64),'connect')->>'outcome','unavailable','old public link does not report connected after disconnect intent');
set local role provena_worker;
insert into results values('disconnect',private.claim_client_mailbox_work());
select is((select value->>'operation' from results where name='disconnect'),'disconnect','worker receives durable disconnect intent');
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='disconnect'),(select(value->>'claimToken')::uuid from results where name='disconnect'),'{"outcome":"accepted","value":{"status":"disconnected"}}'::jsonb);
set local role provena_migrator;
select is((select client_connection_status from app.sending_inboxes where id=(select(value->>'id')::uuid from results where name='inbox')),'disconnected','provider settlement completes disconnect');
set local role provena_web;
select is(private.load_client_mailbox_invitation(repeat('a',64),'connect')->>'outcome','unavailable','old public link remains unavailable after provider disconnect');
insert into results values('retry',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,105)||pg_catalog.jsonb_build_object('tokenHash',repeat('c',64),'adminTokenHash',repeat('d',64))));
select is(private.request_client_mailbox_connection(repeat('c',64))->>'outcome','accepted','reconnect uses new consent capability');
set local role provena_worker;
insert into results values('retryClaim',private.claim_client_mailbox_work());
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='retry'),106,1))->>'outcome','accepted','Member can revoke in-flight consent');
set local role provena_worker;
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='retryClaim'),(select(value->>'claimToken')::uuid from results where name='retryClaim'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','revoked-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_web;
select is(private.load_client_mailbox_invitation(repeat('c',64),'connect')->>'outcome','unavailable','revoked consent cannot expose provider URL');
set local role provena_migrator;
select is((select client_connection_status from app.sending_inboxes where id=(select(value->>'id')::uuid from results where name='inbox')),'disconnected','in-flight revoke does not reconnect mailbox');
set local role provena_web;
insert into results values('wrongInvite',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,107)||pg_catalog.jsonb_build_object('tokenHash',repeat('e',64),'adminTokenHash',repeat('f',64))));
select private.request_client_mailbox_connection(repeat('e',64));
set local role provena_worker;
insert into results values('wrongInit',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='wrongInit'),(select(value->>'claimToken')::uuid from results where name='wrongInit'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','wrong-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set next_attempt_at=now() where invitation_id=(select(value->>'resourceId')::uuid from results where name='wrongInvite');
set local role provena_worker;
insert into results values('wrongPoll',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='wrongPoll'),(select(value->>'claimToken')::uuid from results where name='wrongPoll'),
 '{"outcome":"accepted","value":{"status":"connected","email":"someone-else@business.example.test"}}'::jsonb);
set local role provena_migrator;
select is((select status from app.client_mailbox_invitations where id=(select(value->>'resourceId')::uuid from results where name='wrongInvite')),'failed','wrong Google address refuses import');
select is((select count(*)::integer from app.sending_inboxes where email='someone-else@business.example.test'),0,'wrong mailbox is not imported or deleted');
set local role provena_web;
select is(private.request_client_mailbox_connection(repeat('e',64))->>'outcome','unavailable','wrong-address provider access requires review before retry');
select is(private.load_client_mailbox_invitation(repeat('e',64),'connect')->>'remediationRequired','true','public response signals review without disclosing actual address');
select ok(not (private.load_client_mailbox_invitation(repeat('e',64),'connect')::text like '%someone-else%'),'public capability does not reveal observed wrong address');
select is(private.load_client_mailbox_remediation(pg_temp.tid(11),pg_temp.tid(2),(select(value->>'resourceId')::uuid from results where name='wrongInvite'))->>'outcome','actor_forbidden','remediation detail requires matching active Member');
select is(private.load_client_mailbox_remediation(pg_temp.tid(11),pg_temp.tid(1),(select(value->>'resourceId')::uuid from results where name='wrongInvite'))->'entries'->0->>'observedEmail','someone-else@business.example.test','deliberate Member detail retains provider evidence');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,108)||pg_catalog.jsonb_build_object('tokenHash',repeat('1',64),'adminTokenHash',repeat('2',64)))->>'outcome','state_conflict','new invitation cannot conceal unresolved access');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='wrongPoll'),119,2)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','state_conflict','even terminal provider evidence cannot resolve while issued Google URL may remain valid');
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set provider_expires_at=now()-interval '1 second' where id=(select(value->>'id')::uuid from results where name='wrongPoll');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='wrongPoll'),160,2,32)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','not_found','another role cannot resolve role-scoped remediation');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='wrongPoll'),109,2,null)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','accepted','company management explicitly attests scoped role-invitation cleanup');
select is(private.load_client_mailbox_invitation(repeat('e',64),'connect')->>'remediationRequired','false','completed attestation clears required review indicator');
select is(private.request_client_mailbox_connection(repeat('e',64))->>'outcome','accepted','explicit retry creates fresh consent session after reviewed failure');
set local role provena_worker;
insert into results values('ambiguousInit',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='ambiguousInit'),(select(value->>'claimToken')::uuid from results where name='ambiguousInit'),
 '{"outcome":"ambiguous","reasonCode":"provider_timeout"}'::jsonb);
select is(private.claim_client_mailbox_work(),null::jsonb,'ambiguous OAuth attempt is never automatically repeated');
set local role provena_web;
select is(private.load_client_mailbox_invitation(repeat('e',64),'connect')->>'status','uncertain','client sees uncertain state rather than false success');
select is(private.request_client_mailbox_connection(repeat('e',64))->>'outcome','accepted','client can explicitly request a new session after uncertainty');
set local role provena_worker;
insert into results values('lateInit',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='lateInit'),(select(value->>'claimToken')::uuid from results where name='lateInit'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','late-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set next_attempt_at=now() where id=(select(value->>'id')::uuid from results where name='lateInit');
set local role provena_worker;
insert into results values('latePoll',private.claim_client_mailbox_work());
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='wrongInvite'),110,6))->>'outcome','accepted','revocation fences a poll already in flight');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='latePoll'),111,7)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','state_conflict','operator cannot resolve before in-flight provider result settles');
select is((select e->>'canResolve' from pg_catalog.jsonb_array_elements(private.load_client_mailbox_remediation(pg_temp.tid(11),pg_temp.tid(1),(select(value->>'resourceId')::uuid from results where name='wrongInvite'))->'entries') e where e->>'sessionId'=(select value->>'id' from results where name='latePoll')),'false','active unknown session cannot be attested as cleaned up');
set local role provena_worker;
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='latePoll'),(select(value->>'claimToken')::uuid from results where name='latePoll'),
 '{"outcome":"accepted","value":{"status":"connected","email":"client@business.example.test"}}'::jsonb);
set local role provena_migrator;
select is((select client_connection_status from app.sending_inboxes where id=(select(value->>'id')::uuid from results where name='inbox')),'disconnected','provider success after revoke cannot import or reconnect');
select ok((select observed_email='client@business.example.test' and remediation_reason='revoked' and remediation_resolved_at is null and provider_session_id is null from app.client_mailbox_oauth_sessions where id=(select(value->>'id')::uuid from results where name='latePoll')),'late success retains remediation evidence while clearing OAuth secrets');
select is((select count(*)::integer from app.client_mailbox_oauth_sessions where invitation_id=(select(value->>'resourceId')::uuid from results where name='wrongInvite') and remediation_reason is not null),2,'later attempt preserves earlier wrong-address evidence');
set local role provena_web;
select is((select v->>'remediationRequired' from pg_catalog.jsonb_array_elements(private.load_client_mailboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(31))->'invitations') v where v->>'id'=(select value->>'resourceId' from results where name='wrongInvite')),'true','revoked invitation remains visible for Member remediation');
insert into results values('pendingInvite',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,120)||pg_catalog.jsonb_build_object('email','pending@business.example.test','tokenHash',repeat('1',64),'adminTokenHash',repeat('2',64))));
select private.request_client_mailbox_connection(repeat('1',64));
set local role provena_worker;
insert into results values('pendingInit',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='pendingInit'),(select(value->>'claimToken')::uuid from results where name='pendingInit'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','pending-revoked-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('revoke',(select(value->>'resourceId')::uuid from results where name='pendingInvite'),121,1))->>'outcome','accepted','issued pending consent can be revoked');
set local role provena_worker;
select is(private.claim_client_mailbox_work(),null::jsonb,'revoked pending session is settled without another provider call');
set local role provena_migrator;
select ok((select completed_at is not null and observed_email is null and provider_expires_at>now() and remediation_reason='revoked' from app.client_mailbox_oauth_sessions where id=(select(value->>'id')::uuid from results where name='pendingInit')),'revoked cleanup retains the still-valid consent deadline and unknown account evidence');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='pendingInit'),122,2)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','state_conflict','settled revoked poll cannot be cleared before old consent URL expires');
select is(private.load_client_mailbox_remediation(pg_temp.tid(11),pg_temp.tid(1),(select(value->>'resourceId')::uuid from results where name='pendingInvite'))->'entries'->0->>'canResolve','false','Member UI receives the cleanup expiry fence');
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set provider_expires_at=now()-interval '1 second' where id=(select(value->>'id')::uuid from results where name='pendingInit');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='pendingInit'),123,2)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','accepted','cleanup attestation after expiry closes the residual-access review');
set local role provena_web;
insert into results values('rejectedInvite',private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,130)||pg_catalog.jsonb_build_object('email','rejected@business.example.test','tokenHash',repeat('3',64),'adminTokenHash',repeat('4',64))));
select private.request_client_mailbox_connection(repeat('3',64));
set local role provena_worker;
insert into results values('rejectedInit',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='rejectedInit'),(select(value->>'claimToken')::uuid from results where name='rejectedInit'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','rejected-poll-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set next_attempt_at=now() where id=(select(value->>'id')::uuid from results where name='rejectedInit');
set local role provena_worker;
insert into results values('rejectedPoll',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='rejectedPoll'),(select(value->>'claimToken')::uuid from results where name='rejectedPoll'),
 '{"outcome":"rejected","retryable":false,"reasonCode":"provider_http_401"}'::jsonb);
set local role provena_migrator;
select ok((select completed_at is not null and observed_email is null and provider_expires_at>now() and remediation_reason='connection_unconfirmed' and provider_session_id is null and authorization_url is null from app.client_mailbox_oauth_sessions where id=(select(value->>'id')::uuid from results where name='rejectedPoll')),'HTTP poll rejection retains unresolved access and issued consent deadline after clearing secrets');
set local role provena_web;
select is(private.load_client_mailbox_invitation(repeat('3',64),'connect')->>'remediationRequired','true','HTTP rejection without provider result requires scoped review');
select is(private.request_client_mailbox_connection(repeat('3',64))->>'outcome','unavailable','rejected poll cannot start another consent attempt');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,131)||pg_catalog.jsonb_build_object('email','rejected@business.example.test','tokenHash',repeat('5',64),'adminTokenHash',repeat('6',64)))->>'outcome','state_conflict','replacement invitation cannot hide the rejected poll');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='rejectedPoll'),132,2)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','state_conflict','rejected poll cannot be attested while original Google URL remains valid');
select is(private.load_client_mailbox_remediation(pg_temp.tid(11),pg_temp.tid(1),(select(value->>'resourceId')::uuid from results where name='rejectedInvite'))->'entries'->0->>'canResolve','false','rejected poll exposes the unresolved expiry fence to the Member');
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set provider_expires_at=now()-interval '1 second' where id=(select(value->>'id')::uuid from results where name='rejectedPoll');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('resolve_remediation',(select(value->>'id')::uuid from results where name='rejectedPoll'),133,2)||'{"remediationResolution":"account_removed"}'::jsonb)->>'outcome','accepted','rejected poll cleanup can be attested after issued consent expires');
select is(private.request_client_mailbox_connection(repeat('3',64))->>'outcome','accepted','reviewed rejected poll permits explicit consent retry');
set local role provena_worker;
insert into results values('disabledInit',private.claim_client_mailbox_work());
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='disabledInit'),(select(value->>'claimToken')::uuid from results where name='disabledInit'),
 pg_catalog.jsonb_build_object('outcome','accepted','value',pg_catalog.jsonb_build_object('sessionId','disabled-provider-session','authorizationUrl','https://accounts.google.com/o/oauth2/v2/auth?synthetic=true','expiresAt',now()+interval '1 hour')));
set local role provena_migrator;
update app.client_mailbox_oauth_sessions set next_attempt_at=now() where id=(select(value->>'id')::uuid from results where name='disabledInit');
set local role provena_worker;
insert into results values('disabledPoll',private.claim_client_mailbox_work());
set local role provena_migrator;
update app.provider_connections set status='revoked',revoked_at=now() where id=pg_temp.tid(41);
set local role provena_worker;
select private.settle_client_mailbox_work((select(value->>'id')::uuid from results where name='disabledPoll'),(select(value->>'claimToken')::uuid from results where name='disabledPoll'),
 '{"outcome":"accepted","value":{"status":"pending"}}'::jsonb);
set local role provena_migrator;
select ok((select completed_at is not null and provider_expires_at>now() and remediation_reason='connection_unconfirmed' from app.client_mailbox_oauth_sessions where id=(select(value->>'id')::uuid from results where name='disabledPoll')),'provider disablement while polling pending consent retains unresolved access');
update app.provider_connections set status='connected',revoked_at=null where id=pg_temp.tid(41);
set local role provena_web;
select is(private.request_client_mailbox_connection(repeat('3',64))->>'outcome','unavailable','reenabling provider cannot bypass pending-consent remediation');

set local role provena_migrator;
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
 (pg_temp.tid(33),pg_temp.tid(21),'Finish handoff role','active','UTC',pg_temp.tid(11)),
 (pg_temp.tid(34),pg_temp.tid(21),'Stop handoff role','active','UTC',pg_temp.tid(11));
insert into app.sending_inboxes(id,company_id,local_part,email,first_name,last_name,title,
 provider_connection_id,origin,warmup_enabled,client_connection_status)
values(pg_temp.tid(3000),pg_temp.tid(21),'handoff','handoff@business.example.test',
 'Synthetic','Sender','Recruiter',pg_temp.tid(41),'client_connected',false,'connected');
insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
values(pg_temp.tid(3000),pg_temp.tid(21),pg_temp.tid(31),pg_temp.tid(11));
create function pg_temp.pending_enrollment(slot integer, enrollment_status app.sequence_status)
returns void language plpgsql as $fn$
declare
 base integer:=3000+slot*100;
 candidacy uuid;
 role_id_value uuid:=pg_temp.tid(30+slot);
begin
 insert into app.campaigns(id,company_id,role_id,created_by_member_id)
 values(pg_temp.tid(base+1),pg_temp.tid(21),role_id_value,pg_temp.tid(11));
 insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash)
 values(pg_temp.tid(base+2),pg_temp.tid(base+1),pg_temp.tid(21),1,1,pg_temp.tid(11),'cpl_edited',repeat('a',64));
 insert into app.people(id,full_name) values(pg_temp.tid(base+3),'Synthetic pending recipient '||slot);
 insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at)
 values(pg_temp.tid(base+4),pg_temp.tid(base+3),'personal','pending-'||slot||'@example.test',
  'pending-'||slot||'@example.test','verified',now(),now(),now());
 select opened.candidacy_id into candidacy from private.open_candidacy(role_id_value,
  pg_temp.tid(base+3),'system',null,null,null,null,'handoff_fixture',null,now(),null,null) opened;
 perform * from private.transition_candidate(candidacy,'cpl_approved','member',pg_temp.tid(11),
  null,null,null,'review_action',null,null,null,now(),null,null,null);
 insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,
  idempotency_key,confirmed_at,request_hash)
 values(pg_temp.tid(base+5),pg_temp.tid(base+1),pg_temp.tid(base+2),pg_temp.tid(11),
  'handoff-pending-batch-'||slot,now(),private.campaign_publication_request_hash(array[candidacy]));
 insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,
  candidacy_id,role_id,person_id,status,published_at,selected_contact_method_id)
 values(pg_temp.tid(base+6),pg_temp.tid(base+1),pg_temp.tid(base+2),pg_temp.tid(base+5),
  candidacy,role_id_value,pg_temp.tid(base+3),'email_eligible',now(),pg_temp.tid(base+4));
 perform * from private.transition_candidate(candidacy,'published','member',pg_temp.tid(11),
  null,null,null,'campaign_membership',pg_temp.tid(base+6),null,null,now(),null,null,null);
 insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,
  person_id,channel,contact_method_id,status,provider_connection_id,company_id,sending_inbox_id,
  enrolled_at,idempotency_key)
 values(pg_temp.tid(base+7),pg_temp.tid(base+6),pg_temp.tid(base+2),candidacy,pg_temp.tid(base+3),
  'email',pg_temp.tid(base+4),enrollment_status,pg_temp.tid(41),pg_temp.tid(21),pg_temp.tid(3000),
  now(),'handoff-pending-enrollment-'||slot);
end
$fn$;
create function pg_temp.pending_provider(slot integer) returns void language plpgsql as $fn$
declare base integer:=3000+slot*100;
begin
 insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at)
 values(pg_temp.tid(base+8),pg_temp.tid(41),'campaign','provider_campaign',pg_temp.tid(base+9),
  'handoff-pending-provider-'||slot,'{}',now());
 insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id)
 values(pg_temp.tid(base+9),pg_temp.tid(base+1),pg_temp.tid(30+slot),pg_temp.tid(21),
  pg_temp.tid(3000),pg_temp.tid(41),pg_temp.tid(base+8));
end
$fn$;
select pg_temp.pending_enrollment(1,'pending');
select pg_temp.pending_enrollment(2,'paused');
select pg_temp.pending_provider(1);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('assign',pg_temp.tid(3000),300,0,32))->>'outcome',
 'accepted','fixture records role B ownership before creating its provider campaign');
set local role provena_migrator;
select pg_temp.pending_provider(2);
update app.provider_campaigns set retired_at=now() where id=pg_temp.tid(3209);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',pg_temp.tid(3000),301,1,32))->>'outcome',
 'mailbox_in_use','disconnect refuses real pending and paused enrollments');
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('assign',pg_temp.tid(3000),302,1,33))->>'outcome',
 'accepted','finish handoff accepts an inbox with unfinished enrollments');
set local role provena_migrator;
select results_eq($$select id,status::text,sending_inbox_id from app.sequence_enrollments where id in (pg_temp.tid(3107),pg_temp.tid(3207)) order by id$$,
 $$select * from (values(pg_temp.tid(3107),'pending'::text,pg_temp.tid(3000)),(pg_temp.tid(3207),'paused'::text,pg_temp.tid(3000))) as expected(id,status,sending_inbox_id) order by id$$,
 'finish preserves pending and paused enrollments on their original inbox');
select is((select count(*)::integer from app.enrollment_control_transitions where sequence_enrollment_id in (pg_temp.tid(3107),pg_temp.tid(3207))),
 0,'finish creates no stop controls');
select is((select role_id from app.client_mailbox_assignments where sending_inbox_id=pg_temp.tid(3000) and ended_at is null),
 pg_temp.tid(33),'finish changes only the owner of new outreach');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('assign',pg_temp.tid(3000),303,2,34)||'{"followupPolicy":"stop"}'::jsonb)->>'outcome',
 'mailbox_in_use','stop handoff refuses when a later enrollment has no active provider campaign');
set local role provena_migrator;
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(3107)),'pending',
 'failed handoff rolls back the earlier enrollment stop');
select is((select count(*)::integer from app.enrollment_control_transitions where sequence_enrollment_id in (pg_temp.tid(3107),pg_temp.tid(3207))),
 0,'failed handoff rolls back all stop controls');
select is((select count(*)::integer from app.enrollment_holds where sequence_enrollment_id in (pg_temp.tid(3107),pg_temp.tid(3207))),
 0,'failed handoff rolls back all enrollment holds');
select is((select count(*)::integer from app.audit_events where action='enrollment.stop_requested' and resource_id=pg_temp.tid(3107)),
 0,'failed handoff rolls back the earlier stop audit');
select ok((select client_connection_lock_version=2 and client_connection_status='connected' from app.sending_inboxes where id=pg_temp.tid(3000)),
 'failed handoff preserves the mailbox version and connection');
select is((select role_id from app.client_mailbox_assignments where sending_inbox_id=pg_temp.tid(3000) and ended_at is null),
 pg_temp.tid(33),'failed handoff preserves the current role assignment');
update app.provider_campaigns set retired_at=null where id=pg_temp.tid(3209);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('assign',pg_temp.tid(3000),303,2,34)||'{"followupPolicy":"stop"}'::jsonb)->>'outcome',
 'accepted','same stop request can succeed once every old enrollment is stoppable');
set local role provena_migrator;
select is((select count(*)::integer from app.sequence_enrollments where id in (pg_temp.tid(3107),pg_temp.tid(3207)) and status='stopping'),
 2,'successful stop handoff fences both old follow-up enrollments');
select is((select count(*)::integer from app.enrollment_control_transitions where sequence_enrollment_id in (pg_temp.tid(3107),pg_temp.tid(3207))
 and kind='stop' and desired_target='stopped' and outbox_event_id is not null),2,'successful handoff persists both provider stop intents');
select is((select role_id from app.client_mailbox_assignments where sending_inbox_id=pg_temp.tid(3000) and ended_at is null),
 pg_temp.tid(34),'successful stop handoff assigns new outreach to the destination');
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',pg_temp.tid(3000),304,3,34))->>'outcome',
 'mailbox_in_use','disconnect remains fenced until requested stops settle');
set local role provena_migrator;
update app.sequence_enrollments set status='stopped',completed_at=now() where id in (pg_temp.tid(3107),pg_temp.tid(3207));
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,provider_connection_id)
select pg_temp.tid(3300),pg_temp.tid(21),pg_temp.tid(31),candidacy_id,pg_temp.tid(3101),'email',pg_temp.tid(41)
from app.sequence_enrollments where id=pg_temp.tid(3107);
insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,
 sender_actor_kind,sender_person_id,subject,body_text,external_message_id,provider_connection_id,delivery_status,occurred_at)
select pg_temp.tid(3301),pg_temp.tid(3300),pg_temp.tid(21),pg_temp.tid(31),candidacy_id,person_id,'email','inbound',
 'person',person_id,'Synthetic reply','Synthetic reply body','handoff-inbound',pg_temp.tid(41),'received',now()
from app.sequence_enrollments where id=pg_temp.tid(3107);
insert into app.replies(message_id,campaign_id,match_status,received_at,last_activity_at,address_differs)
values(pg_temp.tid(3301),pg_temp.tid(3101),'matched',now(),now(),false);
insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
values(pg_temp.tid(3302),'triage_reply_send',pg_temp.tid(3303),'triage.reply.send.requested','{}',1,'handoff-reply-send',pg_temp.tid(50));
insert into app.triage_reply_sends(id,company_id,role_id,candidacy_id,reply_to_message_id,reply_to_external_email_id,
 sending_inbox_id,provider_connection_id,subject,body_text,requested_by_member_id,outbox_event_id,correlation_id)
select pg_temp.tid(3303),pg_temp.tid(21),pg_temp.tid(31),candidacy_id,pg_temp.tid(3301),'handoff-inbound',
 pg_temp.tid(3000),pg_temp.tid(41),'Synthetic reply','Synthetic response',pg_temp.tid(11),pg_temp.tid(3302),pg_temp.tid(50)
from app.sequence_enrollments where id=pg_temp.tid(3107);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',pg_temp.tid(3000),305,3,34))->>'outcome',
 'mailbox_in_use','an old-role queued reply prevents disconnect after reassignment');
set local role provena_migrator;
update app.triage_reply_sends set status='claimed',claim_token=pg_temp.tid(3304),lease_expires_at=now()+interval '2 minutes',first_claimed_at=now(),claim_count=1 where id=pg_temp.tid(3303);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',pg_temp.tid(3000),306,3,34))->>'outcome',
 'mailbox_in_use','a claimed reply prevents disconnect');
set local role provena_migrator;
update app.triage_reply_sends set status='ambiguous',claim_token=null,lease_expires_at=null,ambiguous_at=now(),ambiguous_code='provider_timeout' where id=pg_temp.tid(3303);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',pg_temp.tid(3000),307,3,34))->>'outcome',
 'mailbox_in_use','an ambiguous reply prevents disconnect');
set local role provena_migrator;
update app.triage_reply_sends set status='failed',error_code='provider_outcome_unknown',completed_at=now() where id=pg_temp.tid(3303);
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('disconnect',pg_temp.tid(3000),308,3,34))->>'outcome',
 'mailbox_in_use','a terminal reply with unknown provider outcome still prevents disconnect');
set local role provena_migrator;
select is((select count(*)::integer from app.client_mailbox_oauth_sessions where sending_inbox_id=pg_temp.tid(3000) and operation='disconnect'),
 0,'refused disconnects never create provider deletion work');

set local role provena_web;
insert into results values('unusedExpiredInvite',private.command_client_mailbox(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.command('invite',null,400)||
 pg_catalog.jsonb_build_object('email','unused-expiry@example.test',
  'tokenHash',repeat('7',64),'adminTokenHash',repeat('8',64))));
select is((select value->>'outcome' from results where name='unusedExpiredInvite'),
 'accepted','an unused invitation starts through the Member command');
select is(private.load_client_mailbox_invitation(repeat('7',64),'connect')->>'outcome',
 'loaded','the unused connect capability is valid before its expiry');
set local role provena_migrator;
-- Keep the seven-day invariant while advancing only this unused fixture's age.
update app.client_mailbox_invitations
 set created_at=now()-interval '8 days',expires_at=now()-interval '1 day'
 where id=(select(value->>'resourceId')::uuid from results where name='unusedExpiredInvite');
set local role provena_web;
select is(private.load_client_mailbox_invitation(repeat('7',64),'connect')->>'outcome',
 'unavailable','an expired unused connect capability cannot read invitation details');
select is(private.load_client_mailbox_invitation(repeat('8',64),'admin')->>'outcome',
 'unavailable','the administrator capability expires with the unused invitation');
select is(private.request_client_mailbox_connection(repeat('7',64))->>'outcome',
 'unavailable','an expired unused invitation cannot start provider authorization');
set local role provena_migrator;
select is((select count(*)::integer from app.client_mailbox_oauth_sessions
 where invitation_id=(select(value->>'resourceId')::uuid from results where name='unusedExpiredInvite')),
 0,'expired capability requests create no OAuth work');
select ok((select status='pending' and lock_version=0 from app.client_mailbox_invitations
 where id=(select(value->>'resourceId')::uuid from results where name='unusedExpiredInvite')),
 'expiry refusal does not move the unused invitation into a connection attempt');

set local role provena_migrator;
update app.provider_connections set config_json='{}' where id=pg_temp.tid(41);
insert into app.client_mailbox_oauth_sessions(id,sending_inbox_id,provider_connection_id,operation,correlation_id,next_attempt_at)
 values(pg_temp.tid(9000),pg_temp.tid(3000),pg_temp.tid(41),'disconnect',pg_temp.tid(9001),now()-interval '1 hour');
set local role provena_worker;
insert into results values('unboundDisconnect',private.claim_client_mailbox_work());
select is((select value->>'providerWorkspaceId' from results where name='unboundDisconnect'),null::text,'an unbound active connection cannot authorize a provider call');
select private.settle_client_mailbox_work(pg_temp.tid(9000),(select(value->>'claimToken')::uuid from results where name='unboundDisconnect'),
 '{"outcome":"rejected","errorCode":"provider_connection_unavailable","kind":"unauthorized","retryable":false,"retryAfterMs":null}'::jsonb);
set local role provena_migrator;
select ok((select status='settled' and result_code='failed' and completed_at is not null from app.client_mailbox_oauth_sessions where id=pg_temp.tid(9000)),
 'workspace refusal settles deletion permanently instead of replaying it');
update app.provider_connections set config_json=jsonb_build_object('workspace_id',pg_temp.tid(51)),status='revoked',revoked_at=now(),scope_type='workspace',scope_key=pg_temp.tid(51)::text where id=pg_temp.tid(41);
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
 values(pg_temp.tid(42),'instantly','global','global','Replacement Provider','connected',jsonb_build_object('workspace_id',pg_temp.tid(52)),'{}',now(),pg_temp.tid(11));
insert into app.client_mailbox_oauth_sessions(id,sending_inbox_id,provider_connection_id,operation,correlation_id,next_attempt_at)
 values(pg_temp.tid(9002),pg_temp.tid(3000),pg_temp.tid(41),'disconnect',pg_temp.tid(9003),now()-interval '1 hour');
set local role provena_worker;
insert into results values('revokedDisconnect',private.claim_client_mailbox_work());
select is((select value->>'providerConnectionId' from results where name='revokedDisconnect'),pg_temp.tid(41)::text,'old deletion intent retains its original connection');
select is((select value->>'providerWorkspaceId' from results where name='revokedDisconnect'),null::text,'a replacement global connection never lends its workspace to a revoked claim');
select private.settle_client_mailbox_work(pg_temp.tid(9002),(select(value->>'claimToken')::uuid from results where name='revokedDisconnect'),
 '{"outcome":"rejected","errorCode":"provider_connection_unavailable","kind":"unauthorized","retryable":false,"retryAfterMs":null}'::jsonb);
set local role provena_migrator;
select is((select client_connection_status from app.sending_inboxes where id=pg_temp.tid(3000)),'connected','refusing old-workspace deletion does not mark the current inbox disconnected');

reset role;
select * from finish();
rollback;
