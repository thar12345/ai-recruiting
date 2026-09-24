-- A Role with no stored time zone is activated with the zone its Member
-- reviewed, and that reviewed zone is what the Role keeps.
begin;
select plan(14);

select ok(exists(select 1 from app.schema_revisions where revision='20260924060000'
  and minimum_runtime_revision='20260923073824'),
  'the reviewed time zone raises the head while preserving the shared runtime floor');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated',
  'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE'),
  'the recreated command keeps its web-only grant');

set local role provena_migrator;
grant execute on function
  private.load_role_sourcing_activation(uuid,uuid,uuid),
  private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)
to postgres;
reset role;

insert into auth.users(id) values('00000000-0000-4000-8000-000000017501');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000017511',
   '00000000-0000-4000-8000-000000017501',
   'reviewed-time-zone-fixture@example.com','Time Zone Member');
insert into app.companies(id,name,slug,created_by_member_id) values
  ('00000000-0000-4000-8000-000000017521','Zoneless Test Company',
   'reviewed-time-zone-fixture','00000000-0000-4000-8000-000000017511');
-- One Role inherited no zone; the other carries a stale one.
insert into app.roles(id,company_id,title,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000017531',
   '00000000-0000-4000-8000-000000017521','Zoneless Role',null,
   '00000000-0000-4000-8000-000000017511'),
  ('00000000-0000-4000-8000-000000017532',
   '00000000-0000-4000-8000-000000017521','Stale Zone Role','America/Toronto',
   '00000000-0000-4000-8000-000000017511');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000017541','00000000-0000-4000-8000-000000017531'),
  ('00000000-0000-4000-8000-000000017542','00000000-0000-4000-8000-000000017532');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,
  schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000017551','00000000-0000-4000-8000-000000017541',1,
   'human_edit',1,'reviewed-zone-fixture','{}'::jsonb,'00000000-0000-4000-8000-000000017511'),
  ('00000000-0000-4000-8000-000000017552','00000000-0000-4000-8000-000000017542',1,
   'human_edit',1,'reviewed-zone-fixture','{}'::jsonb,'00000000-0000-4000-8000-000000017511');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000017551',
  latest_approved_version_id='00000000-0000-4000-8000-000000017551'
where id='00000000-0000-4000-8000-000000017541';
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000017552',
  latest_approved_version_id='00000000-0000-4000-8000-000000017552'
where id='00000000-0000-4000-8000-000000017542';
insert into app.strategies(id,role_id,current_version_id,latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000017561','00000000-0000-4000-8000-000000017531',
   '00000000-0000-4000-8000-000000017571','00000000-0000-4000-8000-000000017571'),
  ('00000000-0000-4000-8000-000000017562','00000000-0000-4000-8000-000000017532',
   '00000000-0000-4000-8000-000000017572','00000000-0000-4000-8000-000000017572');
insert into app.strategy_versions(id,strategy_id,version_number,source,
  role_brain_version_id,filters_json,filters_display_text,
  criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000017571','00000000-0000-4000-8000-000000017561',1,
   'human_edit','00000000-0000-4000-8000-000000017551',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
   'Engineer','No ranking criteria','Fixture','00000000-0000-4000-8000-000000017511'),
  ('00000000-0000-4000-8000-000000017572','00000000-0000-4000-8000-000000017562',1,
   'human_edit','00000000-0000-4000-8000-000000017552',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
   'Engineer','No ranking criteria','Fixture','00000000-0000-4000-8000-000000017511');
reset role;

select is((select readiness||':'||coalesce(time_zone,'none')
  from private.load_role_sourcing_activation(
  '00000000-0000-4000-8000-000000017511','00000000-0000-4000-8000-000000017501',
  '00000000-0000-4000-8000-000000017531')),'ready:none',
  'a Role without a stored zone is ready for the Member to review one');

select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000017511','00000000-0000-4000-8000-000000017501',
  '00000000-0000-4000-8000-000000017531',0,'Mars/Olympus_Mons',
  '00000000-0000-4000-8000-000000017521','00000000-0000-4000-8000-000000017551',null,
  '00000000-0000-4000-8000-000000017561','00000000-0000-4000-8000-000000017571',0,
  '00000000-0000-4000-8000-000000017591','00000000-0000-4000-8000-000000017592')),
  'time_zone_missing','an unknown reviewed zone is refused');
select is((select status::text||':'||coalesce(time_zone,'none') from app.roles
  where id='00000000-0000-4000-8000-000000017531'),'draft:none',
  'a refused zone writes nothing');

select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000017511','00000000-0000-4000-8000-000000017501',
  '00000000-0000-4000-8000-000000017531',0,'America/Chicago',
  '00000000-0000-4000-8000-000000017521','00000000-0000-4000-8000-000000017551',null,
  '00000000-0000-4000-8000-000000017561','00000000-0000-4000-8000-000000017571',0,
  '00000000-0000-4000-8000-000000017593','00000000-0000-4000-8000-000000017594')),
  'activated','a zoneless Role activates with the reviewed zone');
select is((select status::text||':'||time_zone||':'||lock_version from app.roles
  where id='00000000-0000-4000-8000-000000017531'),'active:America/Chicago:1',
  'activation stores the reviewed zone with the Active status');
select is((select (before_json->>'timeZone') is null
    and after_json->>'timeZone'='America/Chicago'
  from app.audit_events where action='role.activated_for_sourcing'
    and resource_id='00000000-0000-4000-8000-000000017531'),true,
  'the audit records the zone before and after activation');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000017511','00000000-0000-4000-8000-000000017501',
  '00000000-0000-4000-8000-000000017531',0,'America/Chicago',
  '00000000-0000-4000-8000-000000017521','00000000-0000-4000-8000-000000017551',null,
  '00000000-0000-4000-8000-000000017561','00000000-0000-4000-8000-000000017571',0,
  '00000000-0000-4000-8000-000000017593','00000000-0000-4000-8000-000000017594')),
  'replayed','an exact replay returns the recorded activation');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000017511','00000000-0000-4000-8000-000000017501',
  '00000000-0000-4000-8000-000000017531',0,'Asia/Tokyo',
  '00000000-0000-4000-8000-000000017521','00000000-0000-4000-8000-000000017551',null,
  '00000000-0000-4000-8000-000000017561','00000000-0000-4000-8000-000000017571',0,
  '00000000-0000-4000-8000-000000017593','00000000-0000-4000-8000-000000017594')),
  'conflict','the same key with a different reviewed zone is a conflict');
select is((select time_zone from app.roles
  where id='00000000-0000-4000-8000-000000017531'),'America/Chicago',
  'a conflicting replay leaves the stored zone unchanged');

select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000017511','00000000-0000-4000-8000-000000017501',
  '00000000-0000-4000-8000-000000017532',0,'Europe/London',
  '00000000-0000-4000-8000-000000017521','00000000-0000-4000-8000-000000017552',null,
  '00000000-0000-4000-8000-000000017562','00000000-0000-4000-8000-000000017572',0,
  '00000000-0000-4000-8000-000000017595','00000000-0000-4000-8000-000000017596')),
  'activated','a Member may correct an inherited zone when activating');
select is((select time_zone from app.roles
  where id='00000000-0000-4000-8000-000000017532'),'Europe/London',
  'the reviewed zone replaces the inherited one');
select is((select pg_catalog.count(*)::integer from app.sourcing_runs
  where role_id in ('00000000-0000-4000-8000-000000017531',
    '00000000-0000-4000-8000-000000017532')),0,
  'activation with a reviewed zone still starts no search');

select * from finish();
rollback;
