begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;
-- Only the test assertion schema is exposed; protected business privileges stay
-- unchanged. This grant disappears with the fixture's rollback.
grant usage on schema extensions to provena_release_operator;
select ok(exists(select 1 from app.schema_revisions
  where revision='20261020042521' and minimum_runtime_revision='20261019064524'),
  'explicit non-expiring approval preserves the serving runtime floor');
create function pg_temp.lasting_id(n integer) returns uuid language sql immutable as $fn$
  select ('22100000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.lasting_id(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.lasting_id(2),pg_temp.lasting_id(1),'lasting@example.test','Lasting CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.lasting_id(3),'Lasting Company','lasting-company','UTC',pg_temp.lasting_id(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.lasting_id(4),pg_temp.lasting_id(3),'Lasting Role','active','UTC',pg_temp.lasting_id(2)),
  (pg_temp.lasting_id(5),pg_temp.lasting_id(3),'No campaign Role','active','UTC',pg_temp.lasting_id(2));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
values(pg_temp.lasting_id(6),'instantly','global','global','Synthetic Instantly','connected',
  '{}','{}',now(),now(),pg_temp.lasting_id(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id)
values(pg_temp.lasting_id(7),pg_temp.lasting_id(3),pg_temp.lasting_id(4),'approval.example'::extensions.citext,
  'ready',now(),now(),pg_temp.lasting_id(6),pg_temp.lasting_id(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,health_status,provider_connection_id)
values
  (pg_temp.lasting_id(8),pg_temp.lasting_id(7),pg_temp.lasting_id(3),'alpha','alpha@approval.example'::extensions.citext,
   'Alpha','Sender','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.lasting_id(6)),
  (pg_temp.lasting_id(9),pg_temp.lasting_id(7),pg_temp.lasting_id(3),'beta','beta@approval.example'::extensions.citext,
   'Beta','Sender','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.lasting_id(6));
insert into app.campaigns(id,company_id,role_id,created_by_member_id)
values(pg_temp.lasting_id(10),pg_temp.lasting_id(3),pg_temp.lasting_id(4),pg_temp.lasting_id(2));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash)
values(pg_temp.lasting_id(11),pg_temp.lasting_id(10),pg_temp.lasting_id(3),3,1,pg_temp.lasting_id(2),
  'cpl_edited',pg_catalog.repeat('a',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.lasting_id(12),pg_temp.lasting_id(11),1,0,'Hello','<p>Hello.</p>','[]'),
  (pg_temp.lasting_id(13),pg_temp.lasting_id(11),2,3,null,'<p>Following up.</p>','[]');
update app.campaigns set current_version_id=pg_temp.lasting_id(11),
  client_reviewed_version_id=pg_temp.lasting_id(11),
  client_reviewed_by_member_id=pg_temp.lasting_id(2),client_reviewed_at=now(),
  launched_version_id=pg_temp.lasting_id(11),launched_at=now(),status='launched'
where id=pg_temp.lasting_id(10);

update app.provider_connections set config_json='{"workspace_id":"lasting-workspace"}'
where id=pg_temp.lasting_id(6);
reset role;
create temporary table lasting_results(name text primary key,value jsonb) on commit drop;
grant select,insert on lasting_results to provena_release_operator,provena_worker,provena_web;
create function pg_temp.lasting_evidence(n integer,expiry timestamptz,observed timestamptz,
  actor uuid default pg_temp.lasting_id(2)) returns jsonb language sql as $fn$
  select private.record_sending_release_capability_evidence(
    pg_temp.lasting_id(6),'lasting-workspace','sha256:'||repeat('a',64),
    array['all_step_and_carry_over_counting','counter_reset_time_zone',
      'reopen_unfinished_positions','same_day_counter_preservation','seven_zero_day_restart',
      'stale_control_fencing','unattended_window_expiry'],
    observed,expiry,'sha256:'||pg_catalog.lpad(n::text,64,'0'),actor,pg_temp.lasting_id(n));
$fn$;
create function pg_temp.lasting_authorize(evidence_id uuid,n integer,expiry timestamptz,
  starts timestamptz,actor uuid default pg_temp.lasting_id(2)) returns jsonb language sql as $fn$
  select private.authorize_sending_release(evidence_id,actor,'Synthetic lasting approval',
    starts,expiry,pg_temp.lasting_id(n),pg_temp.lasting_id(n+1000));
$fn$;
select clock_timestamp() as observed,clock_timestamp()-interval '1 minute' as starts \gset

set local role provena_release_operator;
insert into lasting_results values('permanent-evidence',pg_temp.lasting_evidence(101,null,:'observed'));
select is((select value->>'outcome' from lasting_results where name='permanent-evidence'),
  'recorded','explicit non-expiring capability evidence is recorded');
select is(pg_temp.lasting_evidence(101,null,:'observed')->>'outcome','replayed',
  'non-expiring evidence replays idempotently');
select is(pg_temp.lasting_evidence(101,now()+interval '1 day',:'observed')->>'outcome','conflict',
  'reusing evidence identity with a different expiry conflicts');
select is(pg_temp.lasting_evidence(102,now()+interval '91 days',:'observed')->>'outcome','refused',
  'finite evidence still cannot exceed ninety days');
select is(pg_temp.lasting_evidence(103,now()-interval '1 day',:'observed')->>'outcome','refused',
  'expired finite evidence is refused');
select is(pg_temp.lasting_evidence(104,null,now()+interval '2 minutes')->>'outcome','refused',
  'no expiry does not allow future observations');
select is(pg_temp.lasting_evidence(105,null,:'observed',pg_temp.lasting_id(999))->>'outcome','refused',
  'no expiry does not waive active operator identity');
insert into lasting_results values('finite-evidence',pg_temp.lasting_evidence(106,now()+interval '5 days',:'observed'));
select is((select value->>'outcome' from lasting_results where name='finite-evidence'),
  'recorded','finite evidence remains supported');
set local role provena_worker;
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->>'outcome',
  'unavailable','non-expiring evidence alone never authorizes sending');
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.lasting_id(2),pg_temp.lasting_id(1),pg_temp.lasting_id(4))->>'sendingApprovalRecorded',
  'false','evidence alone is not displayed as approval');

set local role provena_release_operator;
select (value->>'evidenceId')::uuid as permanent_evidence from lasting_results where name='permanent-evidence' \gset
select (value->>'evidenceId')::uuid as finite_evidence from lasting_results where name='finite-evidence' \gset
select is(pg_temp.lasting_authorize(:'finite_evidence',201,null,:'starts')->>'outcome','refused',
  'finite evidence cannot authorize indefinite sending');
select is(pg_temp.lasting_authorize(:'finite_evidence',202,now()+interval '6 days',:'starts')->>'outcome','refused',
  'finite authorization cannot outlive finite evidence');
select is(pg_temp.lasting_authorize(:'permanent_evidence',203,now()+interval '31 days',:'starts')->>'outcome','refused',
  'finite authorization retains its thirty-day bound even with non-expiring evidence');
select is(pg_temp.lasting_authorize(:'permanent_evidence',204,null,now()+interval '2 minutes')->>'outcome','refused',
  'no expiry does not allow a future authorization start');
select is(pg_temp.lasting_authorize(:'permanent_evidence',205,null,:'starts',pg_temp.lasting_id(999))->>'outcome','refused',
  'no expiry does not waive active authorizer identity');
insert into lasting_results values('finite-authorization',pg_temp.lasting_authorize(:'permanent_evidence',206,now()+interval '1 day',:'starts'));
select is((select value->>'outcome' from lasting_results where name='finite-authorization'),
  'authorized','non-expiring evidence can support a bounded authorization');
set local role provena_worker;
select ok((private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->>'validUntil')::timestamptz
  between now() and now()+interval '2 days','bounded authorization keeps its finite effective expiry');
set local role provena_release_operator;
insert into lasting_results values('permanent-authorization',pg_temp.lasting_authorize(:'permanent_evidence',207,null,:'starts'));
select is((select value->>'outcome' from lasting_results where name='permanent-authorization'),
  'authorized','non-expiring evidence supports explicit non-expiring authorization');
select is(pg_temp.lasting_authorize(:'permanent_evidence',207,null,:'starts')->>'outcome','replayed',
  'non-expiring authorization replays idempotently');
select is(pg_temp.lasting_authorize(:'permanent_evidence',207,now()+interval '1 day',:'starts')->>'outcome','conflict',
  'reusing authorization idempotency with a different expiry conflicts');
set local role provena_worker;
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->>'outcome',
  'authorized','worker recognizes non-expiring approval');
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->'validUntil',
  'null'::jsonb,'no expiry is explicit in the authority projection');
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('b',64))->>'outcome',
  'unavailable','non-expiring approval remains pinned to the verified credential');
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.lasting_id(2),pg_temp.lasting_id(1),pg_temp.lasting_id(4))->>'sendingApprovalRecorded',
  'true','the campaign displays current non-expiring approval');

set local role provena_migrator;
update app.provider_connections set last_health_check_at=now()-interval '1 hour' where id=pg_temp.lasting_id(6);
set local role provena_worker;
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->>'outcome',
  'unavailable','non-expiring approval still requires fresh provider health');
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.lasting_id(2),pg_temp.lasting_id(1),pg_temp.lasting_id(4))->>'sendingApprovalRecorded',
  'false','stale provider health is not displayed as ready approval');
set local role provena_migrator;
update app.provider_connections set last_health_check_at=now(),config_json='{"workspace_id":"changed-workspace"}' where id=pg_temp.lasting_id(6);
set local role provena_worker;
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->>'outcome',
  'unavailable','non-expiring approval cannot follow a changed workspace');
set local role provena_migrator;
update app.provider_connections set config_json='{"workspace_id":"lasting-workspace"}' where id=pg_temp.lasting_id(6);
set local role provena_release_operator;
select is(private.revoke_sending_release_authorization(
  (select (value->>'authorizationId')::uuid from lasting_results where name='permanent-authorization'),
  pg_temp.lasting_id(2),'Synthetic stop',pg_temp.lasting_id(301),pg_temp.lasting_id(302))->>'outcome',
  'revoked','non-expiring approval remains revocable');
set local role provena_worker;
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->>'outcome',
  'unavailable','revoking the latest approval does not resurrect the older bounded approval');
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.lasting_id(2),pg_temp.lasting_id(1),pg_temp.lasting_id(4))->>'sendingApprovalRecorded',
  'false','campaign projection also refuses fallback after revocation');

-- Historical immutable facts prove persistence without moving the database clock.
set local role provena_migrator;
insert into app.sending_release_capability_evidence(id,provider_connection_id,provider_workspace_key,
  provider_credential_sha256,capabilities,observed_at,valid_until,evidence_sha256,
  recorded_by_member_id,correlation_id,recorded_at)
select pg_temp.lasting_id(401),provider_connection_id,provider_workspace_key,provider_credential_sha256,
  capabilities,now()-interval '1 year',null,'sha256:'||repeat('f',64),recorded_by_member_id,
  pg_temp.lasting_id(402),now()-interval '1 year'
from app.sending_release_capability_evidence where id=:'permanent_evidence';
insert into app.sending_release_authorizations(id,provider_connection_id,provider_workspace_key,
  capability_evidence_id,authorized_by_member_id,generation,normalized_reason,idempotency_key,
  correlation_id,valid_from,valid_until,authorized_at)
values(pg_temp.lasting_id(403),pg_temp.lasting_id(6),'lasting-workspace',pg_temp.lasting_id(401),
  pg_temp.lasting_id(2),3,'Synthetic historical non-expiring approval',pg_temp.lasting_id(404),
  pg_temp.lasting_id(405),now()-interval '1 year',null,now()-interval '1 year');
set local role provena_worker;
select is(private.current_sending_release_authority(pg_temp.lasting_id(6),'sha256:'||repeat('a',64))->>'outcome',
  'authorized','explicit non-expiring evidence and approval remain valid after a year');
set local role provena_web;
select is(private.load_campaign_sending_state_v2(pg_temp.lasting_id(2),pg_temp.lasting_id(1),pg_temp.lasting_id(4))->>'sendingApprovalRecorded',
  'true','campaign projection recognizes historical non-expiring approval');
reset role;
select * from finish();
rollback;
