-- PRO-671. The cycle and target list build gates refuse a Role whose approved Role Brain version
-- has no seniority band, the same way the switch does. The behaviour is proved where each door
-- is tested (314 for the cycle request and the Role read, 327 for the build request, Refresh and
-- the finished build, 337 for the advance state, the cron's visit and Run next cycle now); this
-- suite proves what the migration leaves in the catalogue: the ledger row, the patched bodies and
-- their order, the widened check, the comments, and that no grant moved.
begin;
select plan(24);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261127041922'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor: no deployed build writes anything that stops being valid');

select ok(pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure),
    'company_brain_missing')
  < pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure),
    'seniority_band_missing')
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure),
    'seniority_band_missing')
  < pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure),
    'cycle_active'),
  'the cycle gate names a missing band after the Company Brain and before an open cycle');
select ok(pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_target_list_build_blocker(uuid)'::pg_catalog.regprocedure),
    'company_brain_missing')
  < pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_target_list_build_blocker(uuid)'::pg_catalog.regprocedure),
    'seniority_band_missing')
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_target_list_build_blocker(uuid)'::pg_catalog.regprocedure),
    'seniority_band_missing')
  < pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_target_list_build_blocker(uuid)'::pg_catalog.regprocedure),
    'monthly_cap_reached'),
  'the build gate names a missing band after the Company Brain and before the monthly cap');
select ok(pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure),
    'found_state := ''company_brain_missing''')
  < pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure),
    'found_state := ''seniority_band_missing''')
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure),
    'found_state := ''seniority_band_missing''')
  < pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure),
    'found_state := ''waiting_for_sourcing_run'''),
  'the advance state waits for a band after the Company Brain and before a sourcing search');
select ok((select (pg_catalog.length(def.definition_text) - pg_catalog.length(
      pg_catalog.replace(def.definition_text, 'seniority_band_missing', '')))
    / pg_catalog.length('seniority_band_missing') = 2
  from (select pg_catalog.pg_get_functiondef(
    'private.advance_autonomous_sourcing_role_v2(uuid,uuid)'::pg_catalog.regprocedure)
    as definition_text) as def),
  'the visit names the wait for a start the gate refused, once as the refusal and once as the state');

select ok(pg_catalog.pg_get_constraintdef((select constraint_row.oid
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'autonomous_sourcing_target_list_builds_outcome_check'))
  like '%''client_stage_unknown''::text, ''seniority_band_missing''::text, ''cycle_active''::text%',
  'the builds table accepts the band refusal as the outcome of the first cycle, beside the others');
select ok(pg_catalog.pg_get_constraintdef((select constraint_row.oid
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'autonomous_sourcing_target_list_builds_outcome_check'))
  like '%status = ANY (ARRAY[''completed''::text, ''failed''::text])%',
  'and still only for a build that has ended');

select ok((select pg_catalog.bool_and(comment_text like '%seniority_band_missing%')
  from (select pg_catalog.obj_description(procedure_oid, 'pg_proc') as comment_text
    from (values
      ('private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure),
      ('private.autonomous_sourcing_target_list_build_blocker(uuid)'::pg_catalog.regprocedure),
      ('private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure),
      ('private.request_autonomous_sourcing_target_list_build(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure))
      as listed(procedure_oid)) as comments),
  'the gates and the two request doors list the band refusal among their answers');
select ok(pg_catalog.obj_description(
    'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure, 'pg_proc')
  like '%one of eight waits%',
  'the advance state''s comment counts eight waits');
select ok(pg_catalog.obj_description(
    'private.advance_autonomous_sourcing_role_v2(uuid,uuid)'::pg_catalog.regprocedure, 'pg_proc')
  like 'PRO-650, PRO-672, PRO-671.%',
  'the visit''s comment keeps its tickets and adds this one');

-- The old names a deployed build calls read the new code as one that build knows.
select ok((select pg_catalog.bool_and(
      pg_catalog.pg_get_functiondef(procedure_oid) like '%''seniority_band_missing''%'
      and pg_catalog.pg_get_functiondef(procedure_oid) like '%''client_stage_unknown''%'
      and pg_catalog.pg_get_functiondef(procedure_oid) like '%''company_brain_missing''%')
  from (values
    ('private.load_autonomous_sourcing_role(uuid,uuid,uuid)'::pg_catalog.regprocedure),
    ('private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure),
    ('private.load_autonomous_sourcing_advance(uuid,uuid,uuid)'::pg_catalog.regprocedure),
    ('private.advance_autonomous_sourcing_role(uuid,uuid)'::pg_catalog.regprocedure),
    ('private.complete_autonomous_sourcing_target_list_build(uuid,uuid)'::pg_catalog.regprocedure),
    ('private.fail_autonomous_sourcing_target_list_build(uuid,uuid,text)'::pg_catalog.regprocedure),
    ('private.load_autonomous_sourcing_target_list_build(uuid,uuid,uuid)'::pg_catalog.regprocedure))
    as listed(procedure_oid)),
  'each of the seven old-name wrappers reads both new codes as company_brain_missing');
select function_privs_are('private', 'load_autonomous_sourcing_role',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime still reads a Role as a deployed build does');
select function_privs_are('private', 'load_autonomous_sourcing_role',
  array['uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'and the worker runtime still cannot');
select function_privs_are('private', 'complete_autonomous_sourcing_target_list_build',
  array['uuid', 'uuid'], 'provena_worker', array['EXECUTE'],
  'the worker runtime still ends a build as a deployed worker does');
select function_privs_are('private', 'complete_autonomous_sourcing_target_list_build',
  array['uuid', 'uuid'], 'provena_web', array[]::text[], 'and the web runtime still cannot');
select function_privs_are('private', 'advance_autonomous_sourcing_role_v2',
  array['uuid', 'uuid'], 'provena_worker', array['EXECUTE'],
  'the worker runtime calls the visit the new build calls');
select function_privs_are('private', 'advance_autonomous_sourcing_role_v2',
  array['uuid', 'uuid'], 'provena_web', array[]::text[], 'and the web runtime cannot');

-- No grant moved: the helpers stay closed and each door keeps its one runtime.
select ok(not exists (
  select 1
  from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('authenticated'), ('anon'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  cross join (values
    ('private.autonomous_sourcing_cycle_blocker(uuid)'),
    ('private.autonomous_sourcing_target_list_build_blocker(uuid)'),
    ('private.autonomous_sourcing_advance_state(uuid)')
  ) as helper(signature)
  where pg_catalog.has_function_privilege(
    runtime_role.role_name, helper.signature, 'EXECUTE')),
  'no runtime role can call a gate or the advance state');
select function_privs_are('private', 'request_autonomous_sourcing_cycle',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime still requests a cycle');
select function_privs_are('private', 'request_autonomous_sourcing_cycle',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'and the worker runtime still cannot');
select function_privs_are('private', 'request_autonomous_sourcing_target_list_build',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime still asks for a build');
select function_privs_are('private', 'request_autonomous_sourcing_target_list_build',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'and the worker runtime still cannot');
select function_privs_are('private', 'advance_autonomous_sourcing_role',
  array['uuid', 'uuid'], 'provena_worker', array['EXECUTE'],
  'the worker runtime still visits a Role');
select function_privs_are('private', 'advance_autonomous_sourcing_role',
  array['uuid', 'uuid'], 'provena_web', array[]::text[], 'and the web runtime still cannot');

select * from finish();
rollback;
