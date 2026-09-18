-- SND-17: protected, exact provider-campaign launch progress read.
begin;
select plan(35);
grant provena_web, provena_worker to postgres with inherit false, set true;

select has_function('private','load_campaign_sending_state',array['uuid','uuid','uuid'],
  'campaign Sending state has one exact protected signature');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_campaign_sending_state(uuid,uuid,uuid)','EXECUTE'),
  'web may execute the protected read');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.load_campaign_sending_state(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.load_campaign_sending_state(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated',
  'private.load_campaign_sending_state(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('anon',
  'private.load_campaign_sending_state(uuid,uuid,uuid)','EXECUTE'),
  'worker and API roles cannot bypass the member read');

reset role;
create function pg_temp.s17(n integer) returns uuid language sql immutable as $fn$
  select ('68000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s17_snapshot() returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'readiness',pg_catalog.jsonb_build_object('minimumWarmupHours',minimum_warmup_hours,
      'minimumHealthScore',minimum_health_score,'inboxDailySendCap',inbox_daily_send_cap),
    'dayPolicy',pg_catalog.jsonb_build_object('dailyCap',inbox_daily_send_cap,
      'rampStart',ramp_start,'rampIncrement',ramp_increment,
      'rampRestartDays',ramp_restart_days,'timeZone',send_time_zone,
      'weekdays',send_weekdays,'windowStartMinute',window_start_minute,
      'windowEndMinute',window_end_minute),
    'releaseIntervalMinutes',release_interval_minutes,
    'bounceRateHalt',bounce_rate_halt,'complaintRateHalt',complaint_rate_halt,
    'rateMinimumSends',rate_minimum_sends) from app.sending_policy where id;
$fn$;
insert into auth.users(id) values(pg_temp.s17(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s17(2),pg_temp.s17(1),'snd17@example.test','SND17 CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s17(3),'SND17 Company','snd17-company','UTC',pg_temp.s17(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s17(4),pg_temp.s17(3),'SND17 Role','active','UTC',pg_temp.s17(2)),
  (pg_temp.s17(5),pg_temp.s17(3),'No campaign Role','active','UTC',pg_temp.s17(2));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
values(pg_temp.s17(6),'instantly','global','global','Synthetic Instantly','connected',
  '{}','{}',now(),now(),pg_temp.s17(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id)
values(pg_temp.s17(7),pg_temp.s17(3),pg_temp.s17(4),'snd17.example'::extensions.citext,
  'ready',now(),now(),pg_temp.s17(6),pg_temp.s17(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,health_status,provider_connection_id)
values
  (pg_temp.s17(8),pg_temp.s17(7),pg_temp.s17(3),'alpha','alpha@snd17.example'::extensions.citext,
   'Alpha','Sender','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.s17(6)),
  (pg_temp.s17(9),pg_temp.s17(7),pg_temp.s17(3),'beta','beta@snd17.example'::extensions.citext,
   'Beta','Sender','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.s17(6));
insert into app.campaigns(id,company_id,role_id,created_by_member_id)
values(pg_temp.s17(10),pg_temp.s17(3),pg_temp.s17(4),pg_temp.s17(2));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash)
values(pg_temp.s17(11),pg_temp.s17(10),pg_temp.s17(3),3,1,pg_temp.s17(2),
  'cpl_edited',pg_catalog.repeat('a',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s17(12),pg_temp.s17(11),1,0,'Hello','<p>Hello.</p>','[]'),
  (pg_temp.s17(13),pg_temp.s17(11),2,3,null,'<p>Following up.</p>','[]');
update app.campaigns set current_version_id=pg_temp.s17(11),
  client_reviewed_version_id=pg_temp.s17(11),
  client_reviewed_by_member_id=pg_temp.s17(2),client_reviewed_at=now(),
  launched_version_id=pg_temp.s17(11),launched_at=now(),status='launched'
where id=pg_temp.s17(10);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s17(14),pg_temp.s17(6),'campaign','provider_campaign',pg_temp.s17(16),
   'secret-provider-id','{}',now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,serialized_version_id,serialized_at,
  desired_generation,desired_state,observed_generation,observed_state,last_reconciled_at)
values
  (pg_temp.s17(16),pg_temp.s17(10),pg_temp.s17(4),pg_temp.s17(3),pg_temp.s17(8),
   pg_temp.s17(6),pg_temp.s17(14),'activating',pg_temp.s17(11),now(),2,'active',1,'inactive',now()),
  (pg_temp.s17(17),pg_temp.s17(10),pg_temp.s17(4),pg_temp.s17(3),pg_temp.s17(9),
   pg_temp.s17(6),null,'failed',null,null,1,'active',null,null,null);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,failure_code,desired_generation,request_hash,inputs_json,created_by_member_id,settled_at)
values
  (pg_temp.s17(18),pg_temp.s17(16),pg_temp.s17(10),pg_temp.s17(4),pg_temp.s17(3),
   'launch','serialise','done',null,2,pg_catalog.repeat('b',64),'{}',pg_temp.s17(2),now()),
  (pg_temp.s17(19),pg_temp.s17(16),pg_temp.s17(10),pg_temp.s17(4),pg_temp.s17(3),
   'launch','activate','ambiguous',null,2,pg_catalog.repeat('c',64),'{}',pg_temp.s17(2),null),
  (pg_temp.s17(20),pg_temp.s17(17),pg_temp.s17(10),pg_temp.s17(4),pg_temp.s17(3),
   'launch','create','failed','provider_not_configured',1,pg_catalog.repeat('d',64),'{}',pg_temp.s17(2),now());
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day)
values(pg_temp.s17(3),pg_temp.s17(8),'2026-09-10',pg_temp.s17_snapshot(),
  pg_temp.s17_snapshot()#>>'{dayPolicy,timeZone}',
  '2026-09-10 13:00Z','2026-09-10 14:00Z',10,1);
update app.provider_campaigns set authorization_state='waiting_window',
  authorized_ledger_day='2026-09-10',confirmed_window_start_at='2026-09-10 13:00Z',
  confirmed_window_end_at='2026-09-10 14:00Z' where id=pg_temp.s17(16);

set local role provena_web;
select is(private.load_campaign_sending_state(null,null,null)->>'outcome','role_not_found',
  'null scope fails closed without existence disclosure');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(99),pg_temp.s17(4))->>'outcome',
  'role_not_found','a mismatched active pair cannot probe Role existence');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(99))->>'outcome',
  'role_not_found','an absent Role has the same result');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(5))->>'outcome',
  'loaded','an authorized Role with no campaign remains a successful read');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(5))->'providerCampaigns',
  '[]'::jsonb,'absence of provider campaigns is explicit rather than fabricated progress');

select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))->>'campaignStatus',
  'launched','the projection retains local campaign status separately');
select ok(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))->>'observedAt' is not null,
  'the snapshot carries one database observation time');
select is(pg_catalog.jsonb_array_length(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))->'providerCampaigns'),
  2,'one current row is returned per provider campaign');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,mailboxEmail}',
  'alpha@snd17.example','provider rows are deterministically ordered by mailbox');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,serializedVersion,number}',
  '3','the exact serialized immutable version is projected');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,desiredGeneration}',
  '2','the current desired generation is projected');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,observedGeneration}',
  '1','the current observed generation is not conflated with desired');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,latestTransition,state}',
  'ambiguous','the latest transition preserves uncertain provider evidence');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,1,latestTransition,failureCode}',
  'provider_not_configured','a named latest failure is projected');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,authorization,state}',
  'waiting_window','day authorization state remains explicit');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,authorization,ledgerDay}',
  '2026-09-10','the exact authorized ledger day is projected');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,authorization,windowEndAt}',
  '2026-09-10T14:00:00+00:00','the bounded provider window is projected');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,currentEvidence,generation}',
  'false','stale observed generation is explicit');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,currentEvidence,serializedVersion}',
  'true','serialization evidence is bound to the currently launched version');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,currentEvidence,authorizationWindow}',
  'false','a waiting or out-of-window authorization cannot be reported current');
select ok((private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))::text !~ 'secret-provider-id'),
  'the provider external object id is never exposed');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>'{providerCampaigns,1,observedGeneration}',
  'null'::jsonb,'a failed campaign with no observation retains a null raw generation');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>'{providerCampaigns,1,currentEvidence}',
  '{"generation":false,"serializedVersion":false,"authorizationWindow":false}'::jsonb,
  'a failed unobserved campaign projects three false booleans rather than null evidence');

set local role provena_migrator;
update app.sending_inboxes set halted_at=now(),halt_reason='bounce_rate',halt_rate=0.2,
  halt_window_sent_count=20,halt_evidence_hash=pg_catalog.repeat('e',64)
where id=pg_temp.s17(8);
set local role provena_web;
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,0,mailboxHealthHalt,reason}',
  'bounce_rate','mailbox-scoped health halt is distinct from local campaign status');
set local role provena_migrator;
-- Reuse the second mailbox only after the original failed-transition checks.
-- A new queued generation has no current transition or provider observation;
-- the previous failed transition remains immutable historical evidence.
update app.provider_campaigns set launch_state='queued',desired_generation=2,
  observed_generation=default,observed_state=default,last_reconciled_at=default
where id=pg_temp.s17(17);
set local role provena_web;
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>>'{providerCampaigns,1,launchState}',
  'queued','a queued provider campaign remains visible before the worker observes it');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>'{providerCampaigns,1,observedGeneration}',
  'null'::jsonb,'queued progress preserves the default null raw observed generation');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>'{providerCampaigns,1,currentEvidence}',
  '{"generation":false,"serializedVersion":false,"authorizationWindow":false}'::jsonb,
  'queued unobserved progress returns exactly three false JSON booleans');
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>'{providerCampaigns,1,latestTransition}',
  'null'::jsonb,'the previous failed generation is not presented as the queued generation transition');
set local role provena_migrator;
update app.provider_campaigns set observed_generation=desired_generation
where id=pg_temp.s17(16);
set local role provena_web;
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))#>'{providerCampaigns,0,currentEvidence,generation}',
  'true'::jsonb,'a matching observed generation still produces true evidence rather than a constant false');
set local role provena_migrator;
update app.provider_campaigns set retired_at=now() where id=pg_temp.s17(17);
set local role provena_web;
select is(pg_catalog.jsonb_array_length(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))->'providerCampaigns'),
  1,'retired provider history is excluded from current progress');
set local role provena_migrator;
update app.members set status='revoked',revoked_at=now() where id=pg_temp.s17(2);
set local role provena_web;
select is(private.load_campaign_sending_state(pg_temp.s17(2),pg_temp.s17(1),pg_temp.s17(4))->>'outcome',
  'role_not_found','revocation closes the next protected read');

reset role;
select is((select minimum_runtime_revision from app.schema_revisions where revision='20260908073000'),
  '20260908022000','M13 remains the global compatibility floor after the read seam');
select * from finish();
rollback;
