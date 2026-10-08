-- PRO-295: activation is a separate guarded Role transition, never a search.
begin;
select plan(52);

select ok(exists(select 1 from app.schema_revisions where revision='20260923041845'),
  'the Role activation revision is present');
select has_table('app','sourcing_judgement_batches',
  'durable scoring batches have their own protected recovery table');
select ok(not pg_catalog.has_table_privilege('provena_web',
  'app.sourcing_judgement_batches','SELECT')
  and not pg_catalog.has_table_privilege('provena_worker',
  'app.sourcing_judgement_batches','INSERT')
  and pg_catalog.has_table_privilege('provena_backup',
  'app.sourcing_judgement_batches','SELECT'),
  'runtime roles have no direct batch-table access and backup can export it');
select function_privs_are('private','settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint'],
  'provena_worker',array['EXECUTE'],
  'only the worker receives the batch settlement door');
select function_privs_are('private','request_sourcing_run_rescore',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid'],
  'provena_web',array['EXECUTE'],
  'only the web runtime receives the explicit scoring repair door');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_role_sourcing_activation(uuid,uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
  'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE'),
  'only the web runtime receives the activation read and command');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated',
  'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE'),
  'worker and API identities cannot activate');
select ok(not pg_catalog.has_function_privilege('provena_web',
  'private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.claim_sourcing_run_unchecked(uuid)','EXECUTE'),
  'unchecked historical bodies have no runtime grant');

-- The harness reads app rows beside command results. Give only its postgres
-- session temporary EXECUTE after asserting the production ACL above; rollback
-- removes these grants at the end of this file.
set local role provena_migrator;
grant execute on function
  private.load_role_sourcing_activation(uuid,uuid,uuid),
  private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid),
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid),
  private.claim_sourcing_run(uuid),
  private.complete_sourcing_run(uuid,uuid,integer,integer,bigint),
  private.begin_sourcing_run_evaluation(uuid),
  private.finalize_sourcing_run_evaluation(uuid)
to postgres;
reset role;

insert into auth.users(id) values('00000000-0000-4000-8000-000000015601');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000015611',
   '00000000-0000-4000-8000-000000015601',
   'pro295-activation-fixture@example.com','Activation Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015621','Activation Test Company',
   'pro295-activation-fixture','America/Toronto',
   '00000000-0000-4000-8000-000000015611');
insert into app.roles(id,company_id,title,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015631',
   '00000000-0000-4000-8000-000000015621','Activation Test Role',
   'America/Toronto','00000000-0000-4000-8000-000000015611');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000015641',
   '00000000-0000-4000-8000-000000015631');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,
  schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015651',
   '00000000-0000-4000-8000-000000015641',1,'human_edit',1,
   'pro295-fixture','{}'::jsonb,'00000000-0000-4000-8000-000000015611');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015651',
  latest_approved_version_id='00000000-0000-4000-8000-000000015651'
where id='00000000-0000-4000-8000-000000015641';
insert into app.strategies(id,role_id,current_version_id,latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000015661',
   '00000000-0000-4000-8000-000000015631',
   '00000000-0000-4000-8000-000000015671',
   '00000000-0000-4000-8000-000000015671');
insert into app.strategy_versions(id,strategy_id,version_number,source,
  role_brain_version_id,filters_json,filters_display_text,
  criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000015671',
   '00000000-0000-4000-8000-000000015661',1,'human_edit',
   '00000000-0000-4000-8000-000000015651',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
   'Engineer','No ranking criteria','Fixture',
   '00000000-0000-4000-8000-000000015611');
reset role;

select is((select role_status from private.load_role_sourcing_activation(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631')),'draft',
  'a newly approved Role remains Draft');
select is((select readiness from private.load_role_sourcing_activation(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631')),'ready',
  'the independent read reports exact activation readiness');
select is((select outcome from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',
  '00000000-0000-4000-8000-000000015671',0,150,'{}'::jsonb,
  'invalid-draft-request','00000000-0000-4000-8000-000000015680')),'invalid_request',
  'existing Run argument validation precedes inactive Role admission');
select is((select outcome from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',
  '00000000-0000-4000-8000-000000015671',0,100,'{}'::jsonb,
  'draft-request','00000000-0000-4000-8000-000000015681')),'role_locked',
  'a direct Run on Draft is refused');
select is((select pg_catalog.count(*)::integer from app.sourcing_runs
  where role_id='00000000-0000-4000-8000-000000015631'),0,
  'refused Draft Run creates no search');

-- Every mutable prerequisite is rechecked at the command under locks.
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015609','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'actor_forbidden','a mismatched Member identity cannot activate');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',1,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'conflict','a changed Strategy lock is a stale operand');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015629',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'conflict','a different Company id cannot be supplied');
set local role provena_migrator;
update app.members set status='revoked'::app.member_status,
  revoked_at=pg_catalog.transaction_timestamp() where id='00000000-0000-4000-8000-000000015611';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'actor_forbidden','a revoked Member cannot activate');
set local role provena_migrator;
update app.members set status='active'::app.member_status,
  revoked_at=null where id='00000000-0000-4000-8000-000000015611';
reset role;
set local role provena_migrator;
update app.companies set status='archived'::app.company_status,
  archived_at=pg_catalog.transaction_timestamp() where id='00000000-0000-4000-8000-000000015621';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'company_inactive','an archived Company cannot activate its Role');
set local role provena_migrator;
update app.companies set status='active'::app.company_status,
  archived_at=null where id='00000000-0000-4000-8000-000000015621';
reset role;
set local role provena_migrator;
update app.role_brains set latest_approved_version_id=null where role_id='00000000-0000-4000-8000-000000015631';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'role_brain_not_approved','a stale Role Brain approval blocks activation');
set local role provena_migrator;
update app.role_brains set latest_approved_version_id='00000000-0000-4000-8000-000000015651' where role_id='00000000-0000-4000-8000-000000015631';
reset role;
set local role provena_migrator;
update app.strategies set latest_approved_version_id=null where id='00000000-0000-4000-8000-000000015661';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'strategy_not_approved','a withdrawn strategy approval blocks activation');
set local role provena_migrator;
update app.strategies set latest_approved_version_id='00000000-0000-4000-8000-000000015671' where id='00000000-0000-4000-8000-000000015661';
reset role;
set local role provena_migrator;
insert into app.strategy_versions(id,strategy_id,version_number,source,
  role_brain_version_id,filters_json,filters_display_text,
  criteria_display_text,change_reason,created_by_member_id)
values('00000000-0000-4000-8000-000000015672',
  '00000000-0000-4000-8000-000000015661',2,'human_edit',
  '00000000-0000-4000-8000-000000015651',
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters','No ranking criteria','Fixture',
  '00000000-0000-4000-8000-000000015611');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000015672',
  latest_approved_version_id='00000000-0000-4000-8000-000000015672'
where id='00000000-0000-4000-8000-000000015661';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015672',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'strategy_empty','an approved empty Strategy is still insufficient');
set local role provena_migrator;
update app.strategies set current_version_id='00000000-0000-4000-8000-000000015671',
  latest_approved_version_id='00000000-0000-4000-8000-000000015671'
where id='00000000-0000-4000-8000-000000015661';
reset role;
set local role provena_migrator;
update app.roles set status='paused'::app.role_status where id='00000000-0000-4000-8000-000000015631';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'role_inactive','a paused Role cannot be activated as Draft');
set local role provena_migrator;
update app.roles set status='archived'::app.role_status,
  archived_at=pg_catalog.transaction_timestamp() where id='00000000-0000-4000-8000-000000015631';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'America/Toronto','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'role_inactive','an archived Role cannot be activated');
set local role provena_migrator;
update app.roles set status='draft'::app.role_status,archived_at=null
where id='00000000-0000-4000-8000-000000015631';
reset role;
set local role provena_migrator;
update app.roles set time_zone=null where id='00000000-0000-4000-8000-000000015631';
reset role;
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',
  0,'Not/A_Zone','00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,'00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,'00000000-0000-4000-8000-000000015699','00000000-0000-4000-8000-000000015698')),
  'time_zone_missing','an unknown reviewed time zone blocks activation');
set local role provena_migrator;
update app.roles set time_zone='America/Toronto' where id='00000000-0000-4000-8000-000000015631';
reset role;

select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',1,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'conflict',
  'a stale Role lock cannot activate');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',null,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'invalid_request',
  'missing required reviewed operands are refused');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',0,'',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'time_zone_missing',
  'an empty reviewed time zone is refused before the operand fence');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',0,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015659',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'conflict',
  'a cross-Role or stale Role Brain version is not adopted');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',0,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',
  '00000000-0000-4000-8000-000000015659',
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'conflict',
  'a nullable Company Brain pointer is pinned by the view');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',0,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015679',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'conflict',
  'a changed Strategy version is a conflict');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',0,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'activated',
  'exact reviewed operands activate');
select is((select status::text from app.roles where id='00000000-0000-4000-8000-000000015631'),
  'active','the Role is Active');
select is((select time_zone from app.roles where id='00000000-0000-4000-8000-000000015631'),
  'America/Toronto','the reviewed time zone is preserved');
select is((select lock_version from app.roles where id='00000000-0000-4000-8000-000000015631'),
  1::bigint,'activation advances the Role lock exactly once');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',0,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015691',
  '00000000-0000-4000-8000-000000015692')),'replayed',
  'an exact replay returns the one recorded activation');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action='role.activated_for_sourcing'
    and resource_id='00000000-0000-4000-8000-000000015631'),1,
  'replay writes no second activation audit');
select is((select pg_catalog.count(*)::integer from app.sourcing_runs
  where role_id='00000000-0000-4000-8000-000000015631'),0,
  'activation neither requests nor replays a search');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where aggregate_id='00000000-0000-4000-8000-000000015631'),0,
  'activation creates no Role outbox event');
select is((select outcome from private.activate_role_for_sourcing(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',0,'America/Toronto',
  '00000000-0000-4000-8000-000000015621',
  '00000000-0000-4000-8000-000000015651',null,
  '00000000-0000-4000-8000-000000015661',
  '00000000-0000-4000-8000-000000015671',0,
  '00000000-0000-4000-8000-000000015693',
  '00000000-0000-4000-8000-000000015694')),'role_inactive',
  'a fresh request cannot reactivate an Active Role');
select is((select outcome from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631',
  '00000000-0000-4000-8000-000000015671',0,100,'{}'::jsonb,
  'active-request','00000000-0000-4000-8000-000000015681')),'created',
  'Run becomes available after activation');

-- A job queued before a Role becomes inactive cannot dispatch a paid search.
set local role provena_migrator;
update app.roles set status='paused'::app.role_status where id='00000000-0000-4000-8000-000000015631';
reset role;
select is((select outcome from private.claim_sourcing_run(
  (select j.id from app.job_runs j where j.idempotency_key='active-request'))),
  'role_inactive',
  'a queued legacy job refuses its provider claim after Role pause');
select is((select j.status::text||':'||r.status::text||':'||r.failure_code
  from app.job_runs j join app.sourcing_runs r on r.job_run_id=j.id
  where j.idempotency_key='active-request'),'failed:failed:role_inactive',
  'queued job and run settle together with a truthful terminal reason');
select is((select pg_catalog.count(*)::integer from app.sourcing_runs
  where role_id='00000000-0000-4000-8000-000000015631' and status='completed'),0,
  'the queued legacy job leaves no reviewable completed run');

-- A dispatched worker may have saved evidence, but a stale token cannot
-- settle it and the live token cannot publish a completed review queue.
set local role provena_migrator;
insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,
  attempt_number,idempotency_key,input_json,correlation_id,claim_token,lease_expires_at)
values('00000000-0000-4000-8000-000000015682','execute-sourcing-run-v1','bulk',
  'sourcing_run','00000000-0000-4000-8000-000000015683','processing',1,
  'legacy-running','{}'::jsonb,'00000000-0000-4000-8000-000000015684',
  '00000000-0000-4000-8000-000000015685',pg_catalog.transaction_timestamp()+interval '5 minutes');
insert into app.sourcing_runs(id,role_id,strategy_id,run_number,source,strategy_version_id,
  role_brain_version_id,requested_batch_size,status,requested_by_member_id,
  job_run_id,correlation_id)
values('00000000-0000-4000-8000-000000015683',
  '00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015661',2,'crust_search',
  '00000000-0000-4000-8000-000000015671',
  '00000000-0000-4000-8000-000000015651',100,'running',
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015682','00000000-0000-4000-8000-000000015684');
reset role;
select throws_ok(
  $$select outcome from private.complete_sourcing_run(
    '00000000-0000-4000-8000-000000015682',
    '00000000-0000-4000-8000-000000015685',-1,0,10)$$,
  '22023',null,'inactive completion preserves input validation');
select is((select outcome from private.complete_sourcing_run(
  '00000000-0000-4000-8000-000000015682',
  '00000000-0000-4000-8000-000000015686',1,0,10)),'role_inactive',
  'inactive completion reports the Role fence for a stale token');
select is((select status::text from app.sourcing_runs where id='00000000-0000-4000-8000-000000015683'),
  'running','the stale token cannot settle another worker claim');
select is((select outcome from private.complete_sourcing_run(
  '00000000-0000-4000-8000-000000015682',
  '00000000-0000-4000-8000-000000015685',1,0,10)),'role_inactive',
  'the current token settles inactive completion without creating a review queue');
select is((select j.status::text||':'||r.status::text||':'||r.failure_code
  from app.job_runs j join app.sourcing_runs r on r.job_run_id=j.id
  where j.id='00000000-0000-4000-8000-000000015682'),
  'failed:failed:role_inactive','current completion fences both job and run');

-- Evaluate-only legacy work is independently fenced before judging and
-- before finalize, even if another worker attempts to revisit it.
set local role provena_migrator;
insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,
  attempt_number,idempotency_key,input_json,correlation_id)
values('00000000-0000-4000-8000-000000015687','evaluate-sourcing-run-v1','bulk',
  'sourcing_run','00000000-0000-4000-8000-000000015688','pending',1,
  'legacy-evaluate','{}'::jsonb,'00000000-0000-4000-8000-000000015689');
insert into app.sourcing_runs(id,role_id,strategy_id,run_number,source,strategy_version_id,
  role_brain_version_id,requested_batch_size,status,requested_by_member_id,
  job_run_id,correlation_id)
values('00000000-0000-4000-8000-000000015688',
  '00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015661',3,'crust_search',
  '00000000-0000-4000-8000-000000015671',
  '00000000-0000-4000-8000-000000015651',100,'evaluating',
  '00000000-0000-4000-8000-000000015611',
  '00000000-0000-4000-8000-000000015687','00000000-0000-4000-8000-000000015689');
reset role;
select is((select outcome from private.begin_sourcing_run_evaluation(
  '00000000-0000-4000-8000-000000015687')),'role_inactive',
  'evaluation begin refuses inactive Role before judging');
select is((select j.status::text||':'||r.status::text||':'||r.failure_code
  from app.job_runs j join app.sourcing_runs r on r.id=j.subject_id
  where j.id='00000000-0000-4000-8000-000000015687'),
  'failed:failed:role_inactive','evaluation refusal settles job and parent run');
select is((select outcome from private.finalize_sourcing_run_evaluation(
  '00000000-0000-4000-8000-000000015687')),'role_inactive',
  'finalize replay cannot turn an inactive legacy run into completed');
select is((select status::text from app.sourcing_runs where id='00000000-0000-4000-8000-000000015688'),
  'failed','a later finalization leaves the terminal inactive state intact');

select * from finish();
rollback;
