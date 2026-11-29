-- PRO-783. The Role persona store: personas of a Role, their immutable versions, the companies each
-- version names and the runs that write them, with four doors: begin a run, complete it, fail it and
-- read a Role's personas for the web. The SQL spec check runs the shared vectors of the domain.
begin;
select plan(382);

create temporary table persona_store_objects (signature text primary key, runtime_role text) on commit drop;
insert into persona_store_objects (signature, runtime_role) values
  ('private.autonomous_sourcing_role_persona_limits()', null),
  ('private.autonomous_sourcing_role_persona_line_is_valid(text, integer)', null),
  ('private.autonomous_sourcing_role_persona_spec_is_valid(jsonb, integer)', null),
  ('private.autonomous_sourcing_role_persona_company_is_skipped(uuid, uuid)', null),
  ('private.autonomous_sourcing_role_persona_offerable_companies(uuid)', null),
  ('private.guard_autonomous_sourcing_role_persona()', null),
  ('private.autonomous_sourcing_persona_run_inputs(uuid)', null),
  ('private.begin_autonomous_sourcing_persona_run(uuid, uuid, text, uuid, uuid, uuid, uuid)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_persona_run(uuid, uuid, jsonb, uuid[], uuid[], uuid)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_persona_run(uuid, text, uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_role_personas(uuid, uuid, uuid)', 'provena_web');
grant select on persona_store_objects to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer from persona_store_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  11, 'the four doors, the six helpers and the trigger function exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129130512'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from persona_store_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the three run doors run only as the worker, the read door only as web and the helpers and the trigger function as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join persona_store_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proconfig is distinct from array['search_path=""']::text[]), 0,
  'every object has an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join persona_store_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace and not proc_row.prosecdef),
  'autonomous_sourcing_role_persona_limits,autonomous_sourcing_role_persona_line_is_valid,autonomous_sourcing_role_persona_spec_is_valid',
  'only the three immutable text and structure helpers are not security definer');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join persona_store_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_persona_run_inputs:s,autonomous_sourcing_role_persona_company_is_skipped:s,'
  || 'autonomous_sourcing_role_persona_limits:i,autonomous_sourcing_role_persona_line_is_valid:i,'
  || 'autonomous_sourcing_role_persona_offerable_companies:s,autonomous_sourcing_role_persona_spec_is_valid:i,'
  || 'begin_autonomous_sourcing_persona_run:v,complete_autonomous_sourcing_persona_run:v,'
  || 'fail_autonomous_sourcing_persona_run:v,guard_autonomous_sourcing_role_persona:v,'
  || 'load_autonomous_sourcing_role_personas:s',
  'the three text helpers are immutable, the readers stable, and the three run doors and the trigger function volatile');
select is((select pg_catalog.string_agg(proc_row.proname, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('begin_autonomous_sourcing_persona_run', 'complete_autonomous_sourcing_persona_run',
      'fail_autonomous_sourcing_persona_run')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') > 0),
  'begin_autonomous_sourcing_persona_run,complete_autonomous_sourcing_persona_run,fail_autonomous_sourcing_persona_run',
  'the three run doors take the Company for share and then the Role for no key update');

-- Tables.
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,role_id:uuid:true,request_key:uuid:true,trigger:text:true,status:text:true,cycle_id:uuid:false,brief_id:uuid:true,learnings_version_id:uuid:false,policy_version_id:uuid:true,requested_by_member_id:uuid:false,result_ai_run_id:uuid:false,ai_cost_micro_usd:bigint:true,personas_written:smallint:true,personas_kept:smallint:true,personas_retired:smallint:true,failure_reason:text:false,lock_version:bigint:true,created_at:timestamp with time zone:true,updated_at:timestamp with time zone:true,completed_at:timestamp with time zone:false,active_role_id:uuid:false,job_run_id:uuid:false,attempt_count:smallint:true,current_ai_run_id:uuid:false,prompt_version_id:uuid:false,inputs_json:jsonb:false,refusals_json:jsonb:false',
  'the run table has the columns the doors read and write, and the writer''s attempt columns');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_persona_runs_attempt_pins_check:c,autonomous_sourcing_persona_runs_attempts_check:c,autonomous_sourcing_persona_runs_brief_fkey:f,autonomous_sourcing_persona_runs_cost_check:c,autonomous_sourcing_persona_runs_counts_check:c,autonomous_sourcing_persona_runs_current_ai_run_fkey:f,autonomous_sourcing_persona_runs_current_ai_run_key:u,autonomous_sourcing_persona_runs_cycle_fkey:f,autonomous_sourcing_persona_runs_ended_check:c,autonomous_sourcing_persona_runs_failed_check:c,autonomous_sourcing_persona_runs_failure_reason_check:c,autonomous_sourcing_persona_runs_id_role_key:u,autonomous_sourcing_persona_runs_inputs_size_check:c,autonomous_sourcing_persona_runs_job_run_fkey:f,autonomous_sourcing_persona_runs_job_run_key:u,autonomous_sourcing_persona_runs_learnings_fkey:f,autonomous_sourcing_persona_runs_lock_check:c,autonomous_sourcing_persona_runs_member_fkey:f,autonomous_sourcing_persona_runs_pkey:p,autonomous_sourcing_persona_runs_policy_fkey:f,autonomous_sourcing_persona_runs_prompt_fkey:f,autonomous_sourcing_persona_runs_refusals_check:c,autonomous_sourcing_persona_runs_request_key_key:u,autonomous_sourcing_persona_runs_requester_check:c,autonomous_sourcing_persona_runs_result_ai_run_fkey:f,autonomous_sourcing_persona_runs_result_ai_run_key:u,autonomous_sourcing_persona_runs_result_check:c,autonomous_sourcing_persona_runs_role_fkey:f,autonomous_sourcing_persona_runs_status_check:c,autonomous_sourcing_persona_runs_trigger_check:c,autonomous_sourcing_persona_runs_writer_cycle_check:c',
  'the run table has its named, validated constraints, and the writer''s');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_persona_runs'),
  'autonomous_sourcing_persona_runs_current_ai_run_key,autonomous_sourcing_persona_runs_id_role_key,autonomous_sourcing_persona_runs_job_run_key,autonomous_sourcing_persona_runs_one_active_key,autonomous_sourcing_persona_runs_pkey,autonomous_sourcing_persona_runs_request_key_key,autonomous_sourcing_persona_runs_result_ai_run_key,autonomous_sourcing_persona_runs_role_idx',
  'the run table has its indexes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 10,
  'every foreign key of the run table restricts deletes');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,role_id:uuid:true,status:text:true,retired_reason:text:false,retired_at:timestamp with time zone:false,retired_by_member_id:uuid:false,retired_by_run_id:uuid:false,held_by_member_id:uuid:false,held_at:timestamp with time zone:false,current_version_id:uuid:false,created_by_run_id:uuid:false,found_count:integer:true,code_passed_count:integer:true,strong_count:integer:true,maybe_count:integer:true,no_count:integer:true,approved_count:integer:true,rejected_count:integer:true,lock_version:bigint:true,created_at:timestamp with time zone:true,updated_at:timestamp with time zone:true,exhausted_version_id:uuid:false,exhausted_at:timestamp with time zone:false,exhausted_cycle_id:uuid:false',
  'the persona table has the columns the doors read and write');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_role_personas_counts_check:c,autonomous_sourcing_role_personas_created_run_fkey:f,autonomous_sourcing_role_personas_current_version_fkey:f,autonomous_sourcing_role_personas_exhausted_check:c,autonomous_sourcing_role_personas_exhausted_cycle_fkey:f,autonomous_sourcing_role_personas_exhausted_version_fkey:f,autonomous_sourcing_role_personas_held_active_check:c,autonomous_sourcing_role_personas_held_check:c,autonomous_sourcing_role_personas_held_member_fkey:f,autonomous_sourcing_role_personas_id_role_key:u,autonomous_sourcing_role_personas_lock_check:c,autonomous_sourcing_role_personas_pkey:p,autonomous_sourcing_role_personas_retired_check:c,autonomous_sourcing_role_personas_retired_member_check:c,autonomous_sourcing_role_personas_retired_member_fkey:f,autonomous_sourcing_role_personas_retired_reason_check:c,autonomous_sourcing_role_personas_retired_run_check:c,autonomous_sourcing_role_personas_retired_run_fkey:f,autonomous_sourcing_role_personas_role_fkey:f,autonomous_sourcing_role_personas_status_check:c,autonomous_sourcing_role_personas_version_check:c',
  'the persona table has its named, validated constraints');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_role_personas'),
  'autonomous_sourcing_role_personas_id_role_key,autonomous_sourcing_role_personas_pkey,autonomous_sourcing_role_personas_role_idx',
  'the persona table has its indexes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 8,
  'every foreign key of the persona table restricts deletes');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_role_persona_versions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,role_id:uuid:true,persona_id:uuid:true,version_number:integer:true,origin:text:true,schema_version:smallint:true,spec_json:jsonb:true,label:text:true,rationale:text:true,run_id:uuid:false,ai_run_id:uuid:false,prompt_version_id:uuid:false,brief_id:uuid:false,learnings_version_id:uuid:false,created_by_member_id:uuid:false,created_at:timestamp with time zone:true',
  'the version table has the columns the doors read and write');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_persona_versions'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_role_persona_versions_ai_run_fkey:f,autonomous_sourcing_role_persona_versions_author_check:c,autonomous_sourcing_role_persona_versions_brief_fkey:f,autonomous_sourcing_role_persona_versions_id_persona_key:u,autonomous_sourcing_role_persona_versions_id_role_key:u,autonomous_sourcing_role_persona_versions_label_check:c,autonomous_sourcing_role_persona_versions_learnings_fkey:f,autonomous_sourcing_role_persona_versions_member_fkey:f,autonomous_sourcing_role_persona_versions_number_check:c,autonomous_sourcing_role_persona_versions_number_key:u,autonomous_sourcing_role_persona_versions_origin_check:c,autonomous_sourcing_role_persona_versions_persona_fkey:f,autonomous_sourcing_role_persona_versions_pkey:p,autonomous_sourcing_role_persona_versions_prompt_fkey:f,autonomous_sourcing_role_persona_versions_rationale_check:c,autonomous_sourcing_role_persona_versions_run_fkey:f,autonomous_sourcing_role_persona_versions_schema_check:c,autonomous_sourcing_role_persona_versions_spec_check:c',
  'the version table has its named, validated constraints');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_role_persona_versions'),
  'autonomous_sourcing_role_persona_versions_id_persona_key,autonomous_sourcing_role_persona_versions_id_role_key,autonomous_sourcing_role_persona_versions_number_key,autonomous_sourcing_role_persona_versions_pkey',
  'the version table has its indexes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_persona_versions'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 7,
  'every foreign key of the version table restricts deletes');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_role_persona_companies'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'persona_version_id:uuid:true,role_id:uuid:true,kind:text:true,ordinal:smallint:true,target_company_id:uuid:true',
  'the company table has the columns the doors read and write');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_persona_companies'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_role_persona_companies_kind_check:c,autonomous_sourcing_role_persona_companies_ordinal_check:c,autonomous_sourcing_role_persona_companies_ordinal_key:u,autonomous_sourcing_role_persona_companies_pkey:p,autonomous_sourcing_role_persona_companies_target_fkey:f,autonomous_sourcing_role_persona_companies_version_fkey:f',
  'the company table has its named, validated constraints');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_role_persona_companies'),
  'autonomous_sourcing_role_persona_companies_ordinal_key,autonomous_sourcing_role_persona_companies_pkey,autonomous_sourcing_role_persona_companies_target_idx',
  'the company table has its indexes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_persona_companies'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 2,
  'every foreign key of the company table restricts deletes');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_run_uncovered_companies'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'run_id:uuid:true,role_id:uuid:true,target_company_id:uuid:true',
  'the uncovered company table has the columns the doors read and write');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_run_uncovered_companies'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_persona_run_uncovered_companies_pkey:p,autonomous_sourcing_persona_run_uncovered_companies_run_fkey:f,autonomous_sourcing_persona_run_uncovered_companies_target_fkey:f',
  'the uncovered company table has its named, validated constraints');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_persona_run_uncovered_companies'),
  'autonomous_sourcing_persona_run_uncovered_companies_pkey,autonomous_sourcing_persona_run_uncovered_companies_target_idx',
  'the uncovered company table has its indexes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_run_uncovered_companies'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 2,
  'every foreign key of the uncovered company table restricts deletes');
select is((select pg_catalog.string_agg(table_name, ',' order by table_name collate pg_catalog."C")
  from (values ('autonomous_sourcing_persona_runs'), ('autonomous_sourcing_role_personas'),
    ('autonomous_sourcing_role_persona_versions'), ('autonomous_sourcing_role_persona_companies'),
    ('autonomous_sourcing_persona_run_uncovered_companies')) as listed (table_name)
  join pg_catalog.pg_class as relation on relation.oid = pg_catalog.to_regclass('app.' || listed.table_name)
  where relation.relrowsecurity),
  'autonomous_sourcing_persona_run_uncovered_companies,autonomous_sourcing_persona_runs,'
  || 'autonomous_sourcing_role_persona_companies,autonomous_sourcing_role_persona_versions,autonomous_sourcing_role_personas',
  'row-level security is enabled on all five tables');
select is((select pg_catalog.count(*)::integer
  from (values ('autonomous_sourcing_persona_runs'), ('autonomous_sourcing_role_personas'),
    ('autonomous_sourcing_role_persona_versions'), ('autonomous_sourcing_role_persona_companies'),
    ('autonomous_sourcing_persona_run_uncovered_companies')) as listed (table_name)
  cross join (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || listed.table_name, privilege.privilege_name)),
  0, 'the runtime roles hold no privilege on any of the five tables');
select is((select pg_catalog.count(*)::integer
  from (values ('autonomous_sourcing_persona_runs'), ('autonomous_sourcing_role_personas'),
    ('autonomous_sourcing_role_persona_versions'), ('autonomous_sourcing_role_persona_companies'),
    ('autonomous_sourcing_persona_run_uncovered_companies')) as listed (table_name)
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || listed.table_name, 'select')), 5,
  'the backup role can read all five tables');
select is((select pg_catalog.string_agg(policy.polrelid::pg_catalog.regclass::text || ':' || policy.polname,
    ',' order by policy.polrelid::pg_catalog.regclass::text collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid in (
    'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass,
    'app.autonomous_sourcing_role_personas'::pg_catalog.regclass,
    'app.autonomous_sourcing_role_persona_versions'::pg_catalog.regclass,
    'app.autonomous_sourcing_role_persona_companies'::pg_catalog.regclass,
    'app.autonomous_sourcing_persona_run_uncovered_companies'::pg_catalog.regclass)),
  'app.autonomous_sourcing_persona_run_uncovered_companies:backup_select,app.autonomous_sourcing_persona_runs:backup_select,'
  || 'app.autonomous_sourcing_role_persona_companies:backup_select,app.autonomous_sourcing_role_persona_versions:backup_select,'
  || 'app.autonomous_sourcing_role_personas:backup_select',
  'only the backup read policy exists on each table');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgrelid::pg_catalog.regclass::text
    || ':' || trigger_row.tgfoid::pg_catalog.regproc::text, ',' order by trigger_row.tgname collate pg_catalog."C")
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgname in ('autonomous_sourcing_role_personas_guard',
      'autonomous_sourcing_role_persona_versions_immutable', 'autonomous_sourcing_role_persona_companies_immutable',
      'autonomous_sourcing_persona_run_uncovered_companies_immutable')
    and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O'),
  'autonomous_sourcing_persona_run_uncovered_companies_immutable:app.autonomous_sourcing_persona_run_uncovered_companies:private.reject_immutable_product_row,'
  || 'autonomous_sourcing_role_persona_companies_immutable:app.autonomous_sourcing_role_persona_companies:private.reject_immutable_product_row,'
  || 'autonomous_sourcing_role_persona_versions_immutable:app.autonomous_sourcing_role_persona_versions:private.reject_immutable_product_row,'
  || 'autonomous_sourcing_role_personas_guard:app.autonomous_sourcing_role_personas:private.guard_autonomous_sourcing_role_persona',
  'the immutability triggers and the persona guard are enabled row triggers');
select is((select attribute_row.attgenerated::text from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and attribute_row.attname = 'active_role_id'), 's', 'active_role_id is a stored generated column');
select is((select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.autonomous_sourcing_persona_runs_one_active_key'::pg_catalog.regclass
    and index_row.indisunique),
  'CREATE UNIQUE INDEX autonomous_sourcing_persona_runs_one_active_key ON app.autonomous_sourcing_persona_runs USING btree (active_role_id)',
  'one unique index on the generated column keeps one open run per Role');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_role_personas_current_version_fkey'),
  'FOREIGN KEY (current_version_id, role_id) REFERENCES app.autonomous_sourcing_role_persona_versions(id, role_id) ON DELETE RESTRICT',
  'the pointer foreign key names the Role as well as the version');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036301'), ('00000000-0000-4000-8000-000000036302');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000363' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would
-- have succeeded, else the violated constraint or the SQLSTATE.
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      get stacked diagnostics violated = constraint_name;
      outcome := coalesce(nullif(violated, ''), sqlstate);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036301', 'rp-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000036302', 'rp-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Persona Alpha', 'rp-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Persona Beta', 'rp-beta', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'rp-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.tid(22);

-- A Role of Company p_company with an approved Role Brain. p_mode is the mode of its settings row, or
-- null for a Role with no settings row.
create function pg_temp.mk_role(p_n integer, p_company integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Persona Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'rp-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id) values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  if p_mode is not null then
    insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
      enabled_changed_at, persona_mode) values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), p_mode);
  end if;
end
$function$;
-- Role 1 is the Role under test. It starts per_company, with a per_company cycle, and moves to
-- role_personas below. Role 2 stays per_company, Role 3 is a second role_personas Role, Role 4 is an
-- archived Role, Role 5 belongs to an archived Company and Role 6 has no settings row.
select pg_temp.mk_role(1, 21, 'per_company');
select pg_temp.mk_role(2, 21, 'per_company');
select pg_temp.mk_role(3, 21, 'role_personas');
select pg_temp.mk_role(4, 21, 'role_personas');
select pg_temp.mk_role(5, 22, 'role_personas');
select pg_temp.mk_role(6, 21, null);
update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.tid(400);

-- A brief of Role p_role, written by hand. p_number tells the briefs of a Role apart.
create function pg_temp.mk_brief(p_role integer, p_number integer) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (pg_temp.tid(p_role * 100 + 70 + p_number), pg_temp.tid(p_role * 100), 'role_brain',
    pg_temp.tid(p_role * 100 + 1), pg_temp.tid(51), 1, 1,
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_role * 100), 'companyId', pg_temp.tid(21),
        'title', 'Persona Role ' || p_role::text),
      'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems')),
      'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
      'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
      'seniority', pg_catalog.jsonb_build_object(
        'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
        'texts', '[]'::jsonb),
      'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
        'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
        'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
          'fundingTotalUsd', null, 'growthBasisPoints', null))),
    pg_catalog.md5('rp-brief-' || p_role::text || '-' || p_number::text)
      || pg_catalog.md5('rp-brief-x-' || p_role::text || '-' || p_number::text));
end
$function$;
-- A cycle row written by hand: its job run first, then the cycle policy version 1 governs.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_mode text, p_learnings uuid)
returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id)
  values (pg_temp.tid(p_role * 100 + 50 + p_number), 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_temp.tid(p_role * 100 + 10 + p_number), 'pending', 1,
    'rp-cycle-' || p_role::text || '-' || p_number::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, learnings_version_id, role_brain_version_id, job_run_id, completed_at,
    persona_mode, brief_id)
  values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, 'completed',
    'manual', 'a5000000-0000-4000-8000-000000000001', p_learnings, pg_temp.tid(p_role * 100 + 1),
    pg_temp.tid(p_role * 100 + 50 + p_number), pg_catalog.now(), p_mode,
    case when p_mode = 'role_personas' then pg_temp.tid(p_role * 100 + 70 + p_number) end);
end
$function$;

-- Lessons of Role 1: one version of two lines, the Role's current one.
insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count) values
  (pg_temp.tid(180), pg_temp.tid(100), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
   pg_temp.tid(11), 2);
insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal,
  stable_key, display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(181), pg_temp.tid(100), pg_temp.tid(180), 0, 'agent-1', 'Prefers payments over lending', 'agent', null),
  (pg_temp.tid(182), pg_temp.tid(100), pg_temp.tid(180), 1, 'human:1', 'Skip consultancies', 'human', pg_temp.tid(11));
insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
values (pg_temp.tid(100), pg_temp.tid(180), 1);

-- Briefs and cycles. Role 1: a per_company cycle with no brief, then (after the move) a role_personas
-- cycle on brief 2 that reads the lessons and one on brief 3 that reads none.
select pg_temp.mk_cycle(1, 1, 'per_company', null);
update app.autonomous_sourcing_settings set persona_mode = 'role_personas' where role_id = pg_temp.tid(100);
select pg_temp.mk_brief(1, 1);
select pg_temp.mk_brief(1, 2);
select pg_temp.mk_brief(3, 1);
select pg_temp.mk_brief(4, 1);
select pg_temp.mk_brief(5, 1);
select pg_temp.mk_cycle(1, 2, 'role_personas', pg_temp.tid(180));
select pg_temp.mk_brief(1, 3);
select pg_temp.mk_cycle(1, 3, 'role_personas', null);
select pg_temp.mk_cycle(3, 1, 'role_personas', null);

-- Target companies. Role 1: 1101 to 1105 are offerable, 1106 was removed by a Member, 1107 was not found,
-- 1108 was dropped and 1109 is covered by an exclusion. Roles 2 and 3 own one each.
insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  provider_company_id, excluded, removed_at, removed_by_member_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay', 'aurora.example.test', 'recommended', 'pending_lookup', 'prov-1101', false, null, null),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell', 'brightwell.example.test', 'recommended', 'queued', 'prov-1102', false, null, null),
  (pg_temp.tid(1103), pg_temp.tid(100), 'Cobalt Ledger', null, 'recommended', 'searching', 'prov-1103', false, null, null),
  (pg_temp.tid(1104), pg_temp.tid(100), 'Delta Rails', null, 'recommended', 'exhausted', 'prov-1104', false, null, null),
  (pg_temp.tid(1105), pg_temp.tid(100), 'Echo Bank', null, 'recommended', 'pending_lookup', null, false, null, null),
  (pg_temp.tid(1106), pg_temp.tid(100), 'Foxtrot Removed', null, 'recommended', 'pending_lookup', null, true, pg_catalog.now(), pg_temp.tid(11)),
  (pg_temp.tid(1107), pg_temp.tid(100), 'Golf Missing', null, 'recommended', 'not_found', null, false, null, null),
  (pg_temp.tid(1108), pg_temp.tid(100), 'Hotel Dropped', null, 'recommended', 'dropped', null, false, null, null),
  (pg_temp.tid(1109), pg_temp.tid(100), 'India Excluded', null, 'recommended', 'pending_lookup', null, false, null, null),
  (pg_temp.tid(2101), pg_temp.tid(200), 'Role Two Company', null, 'recommended', 'pending_lookup', null, false, null, null),
  (pg_temp.tid(3101), pg_temp.tid(300), 'Role Three Company', null, 'recommended', 'pending_lookup', null, false, null, null),
  (pg_temp.tid(3102), pg_temp.tid(300), 'Role Three Second', null, 'recommended', 'pending_lookup', null, false, null, null);
-- The order of the list is the order of its sources: 1102 first, then 1101, 1103, 1104 and 1105.
insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id, source_group, reason, ordinal) values
  (pg_temp.tid(100), pg_temp.tid(1102), 'recommended', 'Fast growing payments team', 1),
  (pg_temp.tid(100), pg_temp.tid(1101), 'recommended', 'Strong payments team', 2),
  (pg_temp.tid(100), pg_temp.tid(1103), 'recommended', 'Ledger engineers', 3),
  (pg_temp.tid(100), pg_temp.tid(1104), 'recommended', 'Rails engineers', 4),
  (pg_temp.tid(100), pg_temp.tid(1105), 'recommended', 'Bank engineers', 5),
  (pg_temp.tid(100), pg_temp.tid(1109), 'recommended', 'Covered by an exclusion', 6);
insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name, name_key,
  target_company_id, created_by_member_id) values
  (pg_temp.tid(100), 'member_added', 'member', 'India Excluded', 'india excluded', pg_temp.tid(1109), pg_temp.tid(11));

-- AI runs: 7001 to 7005 are succeeded runs, 7006 is still processing. The manifests name a run later.
create function pg_temp.mk_ai(p_n integer, p_run uuid, p_status text default 'succeeded') returns uuid
language plpgsql as $function$
begin
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, completed_at)
  values (pg_temp.tid(7000 + p_n), 'autonomous_sourcing_role_personas', 'a2000000-0000-4000-8000-000000000001',
    'openai', 'fixture-model', p_status::app.work_status, 'rp-ai-' || p_n::text,
    pg_catalog.jsonb_build_object('personaRunId', p_run),
    case when p_status = 'processing' then null else pg_catalog.now() end);
  return pg_temp.tid(7000 + p_n);
end
$function$;
reset role;

-- Door callers. The begin door leaves its last answer in a table the tests read.
create temporary table last_begin (outcome text, run_id uuid, inputs jsonb) on commit drop;
grant all on last_begin to public;
create function pg_temp.bg(p_role integer, p_key integer, p_trigger text default 'first',
  p_cycle integer default null, p_brief integer default null, p_member integer default null) returns text
language plpgsql as $function$
declare answer record;
begin
  select * into answer from private.begin_autonomous_sourcing_persona_run(
    pg_temp.tid(p_role * 100), pg_temp.tid(8000 + p_key), p_trigger,
    case when p_cycle is null then null else pg_temp.tid(p_role * 100 + 10 + p_cycle) end,
    pg_temp.tid(p_role * 100 + 70 + coalesce(p_brief, 1)),
    case when p_member is null then null else pg_temp.tid(p_member) end,
    pg_catalog.gen_random_uuid());
  delete from last_begin;
  insert into last_begin values (answer.outcome, answer.run_id, answer.inputs_json);
  return answer.outcome;
end
$function$;
create function pg_temp.run_id() returns uuid language sql as $function$
  select run_id from last_begin
$function$;
create function pg_temp.inputs() returns jsonb language sql as $function$
  select inputs from last_begin
$function$;
-- The complete door, as outcome:written:kept:retired with - for a refusal.
create function pg_temp.cp(p_run uuid, p_ai uuid, p_writes jsonb, p_retired uuid[] default array[]::uuid[],
  p_uncovered uuid[] default array[]::uuid[]) returns text language sql as $function$
  select answer.outcome || ':' || coalesce(answer.personas_written::text, '-') || ':'
    || coalesce(answer.personas_kept::text, '-') || ':' || coalesce(answer.personas_retired::text, '-')
  from private.complete_autonomous_sourcing_persona_run(p_run, p_ai, p_writes, p_retired, p_uncovered,
    pg_catalog.gen_random_uuid()) as answer
$function$;
create function pg_temp.fl(p_run uuid, p_reason text) returns text language sql as $function$
  select answer.outcome
  from private.fail_autonomous_sourcing_persona_run(p_run, p_reason, pg_catalog.gen_random_uuid()) as answer
$function$;
grant execute on function pg_temp.bg(integer, integer, text, integer, integer, integer),
  pg_temp.run_id(), pg_temp.inputs(), pg_temp.cp(uuid, uuid, jsonb, uuid[], uuid[]),
  pg_temp.fl(uuid, text) to public;

-- A persona spec of Role 1 naming the target companies 1101 + n. Everything else is fixed.
create function pg_temp.spec(p_current integer[] default array[1], p_past integer[] default array[]::integer[],
  p_title text default 'Payments Engineer') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 2,
    'titles', pg_catalog.jsonb_build_array(p_title),
    'currentEmployers', coalesce((select pg_catalog.jsonb_agg(pg_temp.tid(1100 + listed.n) order by listed.ordinality)
      from pg_catalog.unnest(p_current) with ordinality as listed (n, ordinality)), '[]'::jsonb),
    'employment', 'current',
    'pastEmployers', coalesce((select pg_catalog.jsonb_agg(pg_temp.tid(1100 + listed.n) order by listed.ordinality)
      from pg_catalog.unnest(p_past) with ordinality as listed (n, ordinality)), '[]'::jsonb),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
    'minTenureMonths', 12,
    'educationLevel', 'none')
$function$;
-- One entry of the writes array.
create function pg_temp.wr(p_persona uuid, p_label text, p_spec jsonb,
  p_rationale text default 'Engineers at payment companies.') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('personaId', p_persona, 'label', p_label, 'rationale', p_rationale,
    'spec', p_spec)
$function$;
-- The id of the persona whose first version has this label.
create function pg_temp.pid(p_label text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select version_row.persona_id::text
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.label = %L and version_row.version_number = 1$q$, p_label))::uuid
$function$;
grant execute on function pg_temp.spec(integer[], integer[], text),
  pg_temp.wr(uuid, text, jsonb, text), pg_temp.pid(text) to public;

-- A snapshot of every table the doors write, so a refusal can prove it wrote nothing.
create temporary table marks (v text) on commit drop;
grant all on marks to public;
create function pg_temp.snap() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws(',',
    (select pg_catalog.count(*) from app.autonomous_sourcing_persona_runs),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_personas),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_versions),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_companies),
    (select pg_catalog.count(*) from app.autonomous_sourcing_persona_run_uncovered_companies),
    (select pg_catalog.count(*) from app.audit_events where action like 'autonomous_sourcing.persona_run_%'),
    (select coalesce(pg_catalog.sum(lock_version), 0) from app.autonomous_sourcing_role_personas),
    (select coalesce(pg_catalog.sum(lock_version), 0) from app.autonomous_sourcing_persona_runs),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_personas where status = 'retired'))$q$)
$function$;
create function pg_temp.mark() returns void language sql as $function$
  delete from marks;
  insert into marks select pg_temp.snap()
$function$;
create function pg_temp.same() returns boolean language sql as $function$
  select (select v from marks) = pg_temp.snap()
$function$;
grant execute on function pg_temp.snap(), pg_temp.mark(), pg_temp.same() to public;
-- A scalar from the tables, read as the owner.
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;
grant execute on function pg_temp.n(text) to public;

-- Runs the tests come back to, by name, with the inputs the begin door gave.
create temporary table kept (name text primary key, id uuid, inputs jsonb) on commit drop;
grant all on kept to public;
create function pg_temp.keep(p_name text) returns void language sql as $function$
  insert into kept select p_name, run_id, inputs from last_begin
$function$;
create function pg_temp.k(p_name text) returns uuid language sql as $function$
  select id from kept where name = p_name
$function$;
create function pg_temp.ki(p_name text) returns jsonb language sql as $function$
  select inputs from kept where name = p_name
$function$;
-- A succeeded AI run (or one in another status) whose manifest names run p_run.
create function pg_temp.ai(p_n integer, p_run uuid, p_status text default 'succeeded') returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_temp.mk_ai(%s, %L::uuid, %L)::text$q$, p_n, p_run, p_status))::uuid
$function$;
-- Moves a run p_hours into the past, so the tests do not depend on how the one transaction orders ties.
create function pg_temp.age(p_name text, p_hours integer) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_persona_runs
    set created_at = pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => %s),
      completed_at = case when completed_at is null then null
        else pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => %s) + interval '1 minute' end
    where id = %L$q$, p_hours, p_hours, pg_temp.k(p_name)))
$function$;
-- The text of one door answer's field, read from a persona of the web read by its label.
create function pg_temp.persona_of(p_json jsonb, p_label text) returns jsonb language sql as $function$
  select entry.value from pg_catalog.jsonb_array_elements(p_json) as entry (value)
  where entry.value ->> 'label' = p_label
$function$;
grant execute on function pg_temp.keep(text), pg_temp.k(text), pg_temp.ki(text),
  pg_temp.ai(integer, uuid, text), pg_temp.age(text, integer), pg_temp.persona_of(jsonb, text) to public;

-- ---------------------------------------------------------------------------
-- The SQL spec check, case by case
-- ---------------------------------------------------------------------------

create function pg_temp.sv(p_spec jsonb, p_max integer default 12) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_persona_spec_is_valid(%L::jsonb, %L::integer)::text$q$,
    p_spec::text, p_max::text))
$function$;
create function pg_temp.base() returns jsonb language sql as $function$
  select pg_temp.spec(array[1, 2], array[3])
$function$;
-- p_n distinct employers as a JSON list.
create function pg_temp.many(p_n integer) returns jsonb language sql as $function$
  select pg_catalog.jsonb_agg(pg_temp.tid(5000 + series.n) order by series.n)
  from pg_catalog.generate_series(1, p_n) as series (n)
$function$;
create function pg_temp.lv(p_text text, p_max integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_persona_line_is_valid(%L, %L::integer)::text$q$,
    p_text, p_max::text))
$function$;
grant execute on function pg_temp.sv(jsonb, integer), pg_temp.base(), pg_temp.many(integer),
  pg_temp.lv(text, integer) to public;

select is(pg_temp.n($q$select pg_catalog.count(*)::text from private.autonomous_sourcing_role_persona_limits()$q$), 9,
  'the limits helper returns nine limits');
select is(pg_temp.sv(pg_temp.base()), 'true', 'a spec of every key inside every limit is valid');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(pg_temp.base())), 9,
  'the spec has nine keys');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(pg_temp.base()) as key_row (name)
  where pg_temp.sv(pg_temp.base() - key_row.name) = 'true'), 0, 'dropping any one of the nine keys is refused');
select is(pg_temp.sv(pg_temp.base() || '{"keywords": ["payments"]}'::jsonb), 'false', 'a tenth key is refused');
select is(pg_temp.sv(pg_temp.base() || '{"skills": ["go"]}'::jsonb), 'false', 'a skills key is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": 3}}'::jsonb), 'false', 'an experience range without max is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": 3, "max": null, "x": 1}}'::jsonb), 'false', 'an experience range with a third key is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": 3, "max": null}}'::jsonb), 'true', 'a range with a null max is valid');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": 51, "max": null}}'::jsonb), 'false', 'a minimum above 50 is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": 3, "max": 51}}'::jsonb), 'false', 'a maximum above 50 is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": 5, "max": 4}}'::jsonb), 'false', 'a maximum below the minimum is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": 3.5, "max": 8}}'::jsonb), 'false', 'a fractional minimum is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": -1, "max": 8}}'::jsonb), 'false', 'a negative minimum is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": {"min": "3", "max": 8}}'::jsonb), 'false', 'a minimum that is text is refused');
select is(pg_temp.sv(pg_temp.base() || '{"experienceYears": [3, 8]}'::jsonb), 'false', 'a range that is a list is refused');
select is(pg_temp.sv(pg_temp.base() || '{"schemaVersion": 1}'::jsonb), 'false', 'schema version 1 is refused');
select is(pg_temp.sv(pg_temp.base() || '{"schemaVersion": "2"}'::jsonb), 'false', 'a schema version that is text is refused');
select is(pg_temp.sv(pg_temp.base() || '{"minTenureMonths": 120}'::jsonb), 'true', 'a tenure of 120 months is valid');
select is(pg_temp.sv(pg_temp.base() || '{"minTenureMonths": 121}'::jsonb), 'false', 'a tenure of 121 months is refused');
select is(pg_temp.sv(pg_temp.base() || '{"minTenureMonths": "12"}'::jsonb), 'false', 'a tenure that is text is refused');
select is(pg_temp.sv(pg_temp.base() || '{"minTenureMonths": 1.5}'::jsonb), 'false', 'a fractional tenure is refused');
select is((select pg_catalog.string_agg(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('educationLevel', level.name)), ',' order by level.name)
  from (values ('none'), ('bachelor'), ('master'), ('doctorate')) as level (name)),
  'true,true,true,true', 'the four education levels are valid');
select is(pg_temp.sv(pg_temp.base() || '{"educationLevel": "phd"}'::jsonb), 'false', 'another education level is refused');
select is(pg_temp.sv(pg_temp.base() || '{"educationLevel": null}'::jsonb), 'false', 'a null education level is refused');
select is((select pg_catalog.string_agg(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('employment', employment.name)), ',' order by employment.name)
  from (values ('current'), ('former'), ('either')) as employment (name)),
  'true,true,true', 'the three employment values are valid');
select is(pg_temp.sv(pg_temp.base() || '{"employment": "past"}'::jsonb), 'false', 'another employment value is refused');

-- Titles.
select is(pg_temp.sv(pg_temp.base() || '{"titles": []}'::jsonb), 'false', 'no title is refused');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('titles',
  (select pg_catalog.jsonb_agg('Title ' || series.n::text) from pg_catalog.generate_series(1, 8) as series (n)))), 'true',
  'eight titles are valid');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('titles',
  (select pg_catalog.jsonb_agg('Title ' || series.n::text) from pg_catalog.generate_series(1, 9) as series (n)))), 'false',
  'nine titles are refused');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('titles',
  pg_catalog.jsonb_build_array(pg_catalog.repeat('t', 100)))), 'true', 'a title of 100 characters is valid');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('titles',
  pg_catalog.jsonb_build_array(pg_catalog.repeat('t', 101)))), 'false', 'a title of 101 characters is refused');
select is(pg_temp.sv(pg_temp.base() || '{"titles": [""]}'::jsonb), 'false', 'an empty title is refused');
select is(pg_temp.sv(pg_temp.base() || '{"titles": [" Engineer"]}'::jsonb), 'false', 'a title with a leading space is refused');
select is(pg_temp.sv(pg_temp.base() || '{"titles": ["Engineer "]}'::jsonb), 'false', 'a title with a trailing space is refused');
select is(pg_temp.sv(pg_temp.base() || '{"titles": ["Staff\nEngineer"]}'::jsonb), 'false', 'a title with a line break is refused');
select is(pg_temp.sv(pg_temp.base() || '{"titles": ["Engineer", 7]}'::jsonb), 'false', 'a title that is not text is refused');
select is(pg_temp.sv(pg_temp.base() || '{"titles": "Engineer"}'::jsonb), 'false', 'titles that are not a list are refused');

-- Employers.
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('currentEmployers', pg_temp.many(12))), 'true',
  'twelve current employers are valid at a maximum of twelve');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('currentEmployers', pg_temp.many(13))), 'false',
  'thirteen current employers are refused at a maximum of twelve');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('currentEmployers', pg_temp.many(13)), 13), 'true',
  'and valid at a maximum of thirteen');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('pastEmployers', pg_temp.many(13))), 'false',
  'thirteen past employers are refused at a maximum of twelve');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('currentEmployers', pg_temp.many(50)), 50), 'true',
  'fifty employers are valid at the column ceiling');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('currentEmployers', pg_temp.many(51)), 50), 'false',
  'fifty-one employers are refused at the column ceiling');
select is(pg_temp.sv(pg_temp.base() || '{"currentEmployers": []}'::jsonb), 'false', 'a persona with no current employer is refused');
select is(pg_temp.sv(pg_temp.base() || '{"pastEmployers": []}'::jsonb), 'true', 'a persona with no past employer is valid');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('currentEmployers',
  pg_catalog.jsonb_build_array(pg_temp.tid(1101), pg_catalog.upper(pg_temp.tid(1101)::text)))), 'false',
  'the same employer twice, in two cases, is refused');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('pastEmployers',
  pg_catalog.jsonb_build_array(pg_temp.tid(1103), pg_temp.tid(1103)))), 'false', 'the same past employer twice is refused');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('currentEmployers',
  pg_catalog.jsonb_build_array(pg_catalog.upper(pg_temp.tid(1101)::text)))), 'true', 'an upper-case id is valid');
select is(pg_temp.sv(pg_temp.base() || '{"currentEmployers": ["not-an-id"]}'::jsonb), 'false', 'an employer that is not an id is refused');
select is(pg_temp.sv(pg_temp.base() || '{"currentEmployers": [7]}'::jsonb), 'false', 'an employer that is a number is refused');
select is(pg_temp.sv(pg_temp.base() || '{"currentEmployers": "x"}'::jsonb), 'false', 'employers that are not a list are refused');

-- Locations.
select is(pg_temp.sv(pg_temp.base() || '{"locations": []}'::jsonb), 'true', 'no location is valid');
select is(pg_temp.sv(pg_temp.base() || '{"locations": ["A", "B", "C", "D", "E"]}'::jsonb), 'true', 'five locations are valid');
select is(pg_temp.sv(pg_temp.base() || '{"locations": ["A", "B", "C", "D", "E", "F"]}'::jsonb), 'false', 'six locations are refused');
select is(pg_temp.sv(pg_temp.base() || pg_catalog.jsonb_build_object('locations',
  pg_catalog.jsonb_build_array(pg_catalog.repeat('l', 101)))), 'false', 'a location of 101 characters is refused');
select is(pg_temp.sv(pg_temp.base() || '{"locations": [" London"]}'::jsonb), 'false', 'a location with a leading space is refused');
select is(pg_temp.sv(pg_temp.base() || '{"locations": ["Lon\ndon"]}'::jsonb), 'false', 'a location with a line break is refused');
select is(pg_temp.sv(pg_temp.base() || '{"locations": [""]}'::jsonb), 'false', 'an empty location is refused');

-- Other shapes.
select is(pg_temp.sv(null::jsonb), 'false', 'a null spec is refused');
select is(pg_temp.sv('[]'::jsonb), 'false', 'a spec that is a list is refused');
select is(pg_temp.sv('"spec"'::jsonb), 'false', 'a spec that is text is refused');
select is(pg_temp.sv('null'::jsonb), 'false', 'a spec that is JSON null is refused');
select is(pg_temp.sv(pg_temp.base(), 0), 'false', 'a maximum of zero employers is refused');
select is(pg_temp.q($q$select private.autonomous_sourcing_role_persona_spec_is_valid(null, null)::text$q$), 'false',
  'a missing maximum is refused');

-- Labels and rationales.
select is(pg_temp.lv('Payments engineers', 80), 'true', 'a plain label is valid');
select is(pg_temp.lv(pg_catalog.repeat('l', 80), 80), 'true', 'a label of 80 characters is valid');
select is(pg_temp.lv(pg_catalog.repeat('l', 81), 80), 'false', 'a label of 81 characters is refused');
select is(pg_temp.lv(pg_catalog.repeat('r', 300), 300), 'true', 'a rationale of 300 characters is valid');
select is(pg_temp.lv(pg_catalog.repeat('r', 301), 300), 'false', 'a rationale of 301 characters is refused');
select is(pg_temp.lv('', 80), 'false', 'an empty line is refused');
select is(pg_temp.lv(' padded', 80), 'false', 'a line with a leading space is refused');
select is(pg_temp.lv('padded ', 80), 'false', 'a line with a trailing space is refused');
select is(pg_temp.lv(E'two\nlines', 80), 'false', 'a line with a line break is refused');
select is(pg_temp.lv(E'two\rlines', 80), 'false', 'a line with a carriage return is refused');
select is(pg_temp.q($q$select private.autonomous_sourcing_role_persona_line_is_valid(null, 80)::text$q$), 'false',
  'a null line is refused');

-- ---------------------------------------------------------------------------
-- The tables: constraints, immutability and the persona guard
-- ---------------------------------------------------------------------------

-- Role 3 holds hand-written rows: a completed run, persona 9201 with two versions (the pointer is at
-- the second), persona 9202 with one, and persona 9203, retired, with one.
set local role provena_migrator;
select pg_temp.mk_ai(11, pg_temp.tid(9001));
insert into app.autonomous_sourcing_persona_runs (id, role_id, request_key, trigger, status, brief_id,
  learnings_version_id, policy_version_id, result_ai_run_id, personas_written, completed_at)
values (pg_temp.tid(9001), pg_temp.tid(300), pg_temp.tid(9101), 'first', 'completed', pg_temp.tid(371),
  null, 'a5000000-0000-4000-8000-000000000001', pg_temp.tid(7011), 3, pg_catalog.now());
insert into app.autonomous_sourcing_role_personas (id, role_id, created_by_run_id) values
  (pg_temp.tid(9201), pg_temp.tid(300), pg_temp.tid(9001)),
  (pg_temp.tid(9202), pg_temp.tid(300), pg_temp.tid(9001)),
  (pg_temp.tid(9203), pg_temp.tid(300), pg_temp.tid(9001));
create function pg_temp.mk_version(p_id integer, p_persona integer, p_number integer, p_label text) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, run_id, ai_run_id, prompt_version_id, brief_id)
  values (pg_temp.tid(p_id), pg_temp.tid(300), pg_temp.tid(p_persona), p_number, 'agent', 2,
    pg_catalog.jsonb_set(pg_temp.spec(array[1]), '{currentEmployers}',
      pg_catalog.jsonb_build_array(pg_temp.tid(3100 + p_persona - 9200))),
    p_label, 'Written for the scope tests.', pg_temp.tid(9001), pg_temp.tid(7011),
    'a2000000-0000-4000-8000-000000000001', pg_temp.tid(371));
end
$function$;
select pg_temp.mk_version(9301, 9201, 1, 'Role Three first');
select pg_temp.mk_version(9302, 9202, 1, 'Role Three second');
select pg_temp.mk_version(9303, 9201, 2, 'Role Three first, again');
select pg_temp.mk_version(9304, 9203, 1, 'Role Three retired');
update app.autonomous_sourcing_role_personas set current_version_id = pg_temp.tid(9303), lock_version = 2
  where id = pg_temp.tid(9201);
update app.autonomous_sourcing_role_personas set current_version_id = pg_temp.tid(9302), lock_version = 1
  where id = pg_temp.tid(9202);
update app.autonomous_sourcing_role_personas set current_version_id = pg_temp.tid(9304), lock_version = 1,
  status = 'retired', retired_reason = 'low_approval', retired_at = pg_catalog.now() where id = pg_temp.tid(9203);
insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal,
  target_company_id) values
  (pg_temp.tid(9303), pg_temp.tid(300), 'source', 0, pg_temp.tid(3101)),
  (pg_temp.tid(9303), pg_temp.tid(300), 'past', 0, pg_temp.tid(3102));
insert into app.autonomous_sourcing_persona_run_uncovered_companies (run_id, role_id, target_company_id)
values (pg_temp.tid(9001), pg_temp.tid(300), pg_temp.tid(3102));
reset role;

-- Versions.
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_persona_versions set label = 'Changed' where id = %L$q$,
  pg_temp.tid(9301))), '55000', 'a version cannot be updated');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_role_persona_versions where id = %L$q$,
  pg_temp.tid(9301))), '55000', 'a version cannot be deleted');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_persona_companies set ordinal = 1
  where persona_version_id = %L and kind = 'source'$q$, pg_temp.tid(9303))), '55000', 'a company row cannot be updated');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_role_persona_companies
  where persona_version_id = %L$q$, pg_temp.tid(9303))), '55000', 'a company row cannot be deleted');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_run_uncovered_companies set role_id = role_id
  where run_id = %L$q$, pg_temp.tid(9001))), '55000', 'an uncovered row cannot be updated');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_persona_run_uncovered_companies
  where run_id = %L$q$, pg_temp.tid(9001))), '55000', 'an uncovered row cannot be deleted');

select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id,
     prompt_version_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L,
    'a2000000-0000-4000-8000-000000000001', %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))), 'ok',
  'a valid third version of a persona can be inserted');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  (pg_temp.spec(array[1]) || '{"keywords": ["x"]}'::jsonb)::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_spec_check', 'a version with a spec the structure check refuses is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, E'two\nlines', 'A rationale', %L, %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_label_check', 'a label with a line break is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, 'A label', %L, %L, %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_catalog.repeat('r', 301), pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_rationale_check', 'a rationale of 301 characters is refused');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid) from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_role_persona_versions_origin_check'),
  'CHECK ((origin = ANY (ARRAY[''agent''::text, ''human_edit''::text])))', 'a version''s origin is agent or human_edit');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 3, 'agent', 1, %L::jsonb, 'A label', 'A rationale', %L, %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_schema_check', 'a schema version other than 2 is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 0, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_number_check', 'a version number of 0 is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 2, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_number_key', 'a version number is used once per persona');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_author_check', 'an agent version needs its AI run');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, created_by_member_id)
  values (%L, %L, 3, 'human_edit', 2, %L::jsonb, 'A label', 'A rationale', %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(11))), 'ok', 'a Member edit names its Member and no run');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, created_by_member_id)
  values (%L, %L, 3, 'human_edit', 2, %L::jsonb, 'A label', 'A rationale', %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(11))),
  'autonomous_sourcing_role_persona_versions_author_check', 'and a Member edit that names a run is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L, %L)$q$, pg_temp.tid(100), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(371))),
  'autonomous_sourcing_role_persona_versions_persona_fkey', 'a version of another Role than its persona''s is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L, %L)$q$, pg_temp.tid(300), pg_temp.tid(9201),
  pg_temp.spec(array[1])::text, pg_temp.tid(9001), pg_temp.tid(7011), pg_temp.tid(171))),
  'autonomous_sourcing_role_persona_versions_brief_fkey', 'a version that names another Role''s brief is refused');

-- Company membership.
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_companies
  (persona_version_id, role_id, kind, ordinal, target_company_id) values (%L, %L, 'source', 1, %L)$q$,
  pg_temp.tid(9303), pg_temp.tid(300), pg_temp.tid(3102))), 'ok', 'a company row can name a target company of the Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_companies
  (persona_version_id, role_id, kind, ordinal, target_company_id) values (%L, %L, 'source', 1, %L)$q$,
  pg_temp.tid(9303), pg_temp.tid(300), pg_temp.tid(1101))), 'autonomous_sourcing_role_persona_companies_target_fkey',
  'a company row naming another Role''s target company is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_companies
  (persona_version_id, role_id, kind, ordinal, target_company_id) values (%L, %L, 'source', 1, %L)$q$,
  pg_temp.tid(9303), pg_temp.tid(100), pg_temp.tid(1101))), 'autonomous_sourcing_role_persona_companies_version_fkey',
  'a company row under another Role than its version''s is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_companies
  (persona_version_id, role_id, kind, ordinal, target_company_id) values (%L, %L, 'friend', 1, %L)$q$,
  pg_temp.tid(9303), pg_temp.tid(300), pg_temp.tid(3102))), 'autonomous_sourcing_role_persona_companies_kind_check',
  'a company kind other than source and past is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_companies
  (persona_version_id, role_id, kind, ordinal, target_company_id) values (%L, %L, 'source', 50, %L)$q$,
  pg_temp.tid(9303), pg_temp.tid(300), pg_temp.tid(3102))), 'autonomous_sourcing_role_persona_companies_ordinal_check',
  'an ordinal of 50 is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_companies
  (persona_version_id, role_id, kind, ordinal, target_company_id) values (%L, %L, 'source', 0, %L)$q$,
  pg_temp.tid(9303), pg_temp.tid(300), pg_temp.tid(3102))), 'autonomous_sourcing_role_persona_companies_ordinal_key',
  'a position is used once per version and kind');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_companies
  (persona_version_id, role_id, kind, ordinal, target_company_id) values (%L, %L, 'source', 1, %L)$q$,
  pg_temp.tid(9303), pg_temp.tid(300), pg_temp.tid(3101))), 'autonomous_sourcing_role_persona_companies_pkey',
  'and a company once per version and kind');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_run_uncovered_companies
  (run_id, role_id, target_company_id) values (%L, %L, %L)$q$, pg_temp.tid(9001), pg_temp.tid(300), pg_temp.tid(3101))),
  'ok', 'an uncovered row can name a target company of the Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_run_uncovered_companies
  (run_id, role_id, target_company_id) values (%L, %L, %L)$q$, pg_temp.tid(9001), pg_temp.tid(300), pg_temp.tid(1101))),
  'autonomous_sourcing_persona_run_uncovered_companies_target_fkey', 'an uncovered row naming another Role''s company is refused');

-- The persona guard.
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_role_personas where id = %L$q$,
  pg_temp.tid(9202))), '55000', 'a persona cannot be deleted');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'active',
  retired_reason = null, retired_at = null where id = %L$q$, pg_temp.tid(9203))), '55000', 'a retired persona cannot be made active again');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set retired_reason = 'writer_dropped',
  retired_by_run_id = %L where id = %L$q$, pg_temp.tid(9001), pg_temp.tid(9203))), '55000', 'nor can its reason be changed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set held_by_member_id = %L,
  held_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(11), pg_temp.tid(9203))), '55000', 'nor can a Member take it over');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set current_version_id = %L
  where id = %L$q$, pg_temp.tid(9301), pg_temp.tid(9201))), '55000', 'a pointer cannot move back to an older version');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set current_version_id = %L
  where id = %L$q$, pg_temp.tid(9302), pg_temp.tid(9201))), '55000', 'nor to another persona''s version');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set current_version_id = null
  where id = %L$q$, pg_temp.tid(9201))), '55000', 'nor away');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set id = %L where id = %L$q$,
  pg_temp.tid(9299), pg_temp.tid(9202))), '55000', 'a persona keeps its id');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set role_id = %L where id = %L$q$,
  pg_temp.tid(100), pg_temp.tid(9202))), '55000', 'its Role');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set created_at = created_at - interval '1 day'
  where id = %L$q$, pg_temp.tid(9202))), '55000', 'its creation time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set created_by_run_id = null
  where id = %L$q$, pg_temp.tid(9202))), '55000', 'and its creating run');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set found_count = 5, code_passed_count = 4,
  strong_count = 1, maybe_count = 1, no_count = 2, approved_count = 1, rejected_count = 1 where id = %L$q$, pg_temp.tid(9202))),
  'ok', 'the counters of an active persona can change');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set found_count = 5
  where id = %L$q$, pg_temp.tid(9203))), 'ok', 'and so can those of a retired one');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set strong_count = -1
  where id = %L$q$, pg_temp.tid(9202))), 'autonomous_sourcing_role_personas_counts_check', 'a counter is never negative');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set held_by_member_id = %L,
  held_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(11), pg_temp.tid(9202))), 'ok', 'an active persona can be taken over');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set held_by_member_id = %L
  where id = %L$q$, pg_temp.tid(11), pg_temp.tid(9202))), 'autonomous_sourcing_role_personas_held_check',
  'a takeover has a time as well as a Member');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired',
  retired_reason = 'low_approval', retired_at = pg_catalog.now(), lock_version = lock_version + 1 where id = %L$q$, pg_temp.tid(9202))),
  'ok', 'an active persona can be retired');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired'
  where id = %L$q$, pg_temp.tid(9202))), 'autonomous_sourcing_role_personas_retired_check', 'a retirement needs its reason and time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired',
  retired_reason = 'member_retired', retired_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(9202))),
  'autonomous_sourcing_role_personas_retired_member_check', 'a Member retirement names its Member');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired',
  retired_reason = 'writer_dropped', retired_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(9202))),
  'autonomous_sourcing_role_personas_retired_run_check', 'a retirement by the writer names its run');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired',
  retired_reason = 'bored', retired_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(9202))),
  'autonomous_sourcing_role_personas_retired_reason_check', 'a retire reason outside the three is refused');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'dormant'
  where id = %L$q$, pg_temp.tid(9202))), 'autonomous_sourcing_role_personas_status_check', 'a status outside the two is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_personas (role_id, lock_version)
  values (%L, 1)$q$, pg_temp.tid(300))), 'autonomous_sourcing_role_personas_version_check',
  'a persona with no version is at lock version 0');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_personas (role_id, created_by_run_id)
  values (%L, %L)$q$, pg_temp.tid(100), pg_temp.tid(9001))), 'autonomous_sourcing_role_personas_created_run_fkey',
  'a persona''s creating run is a run of its own Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_personas (role_id) values (%L)$q$,
  pg_temp.tid(300))), 'ok', 'a persona with no version can be inserted');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_personas (role_id, current_version_id, lock_version)
  values (%L, %L, 1)$q$, pg_temp.tid(300), pg_temp.tid(9301))), '55000', 'but not one that already points at a version');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions
    (role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale, run_id, ai_run_id, brief_id)
  values (%L, %L, 3, 'agent', 2, %L::jsonb, 'A label', 'A rationale', %L, %L, %L);
  update app.autonomous_sourcing_role_personas set current_version_id = (
    select version_row.id from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.persona_id = %L and version_row.version_number = 3), lock_version = lock_version + 1
  where id = %L$q$, pg_temp.tid(300), pg_temp.tid(9201), pg_temp.spec(array[1])::text, pg_temp.tid(9001),
  pg_temp.tid(7011), pg_temp.tid(371), pg_temp.tid(9201), pg_temp.tid(9201))), 'ok',
  'a pointer can move forward to a newer version of its own persona');

-- Runs.
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id) values (%L, %L, 'first', %L, 'a5000000-0000-4000-8000-000000000001')$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'ok', 'a writing run of a Role with no open run can be inserted');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
    brief_id, policy_version_id) values (%L, %L, 'first', %L, 'a5000000-0000-4000-8000-000000000001');
  insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
    brief_id, policy_version_id) values (%L, %L, 'feedback', %L, 'a5000000-0000-4000-8000-000000000001')$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371), pg_temp.tid(300), pg_temp.tid(9103), pg_temp.tid(371))),
  'autonomous_sourcing_persona_runs_one_active_key', 'a second writing run of one Role is refused by the unique index');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id) values (%L, %L, 'first', %L, 'a5000000-0000-4000-8000-000000000001')$q$,
  pg_temp.tid(300), pg_temp.tid(9101), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_request_key_key',
  'a request key is used by one run');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id, personas_written) values (%L, %L, 'first', %L, 'a5000000-0000-4000-8000-000000000001', 1)$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_counts_check',
  'a run that has not completed has no counts');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  status, brief_id, policy_version_id, completed_at) values (%L, %L, 'first', 'failed', %L,
  'a5000000-0000-4000-8000-000000000001', pg_catalog.now())$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_failed_check',
  'a failed run has its reason');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  status, brief_id, policy_version_id, completed_at) values (%L, %L, 'first', 'completed', %L,
  'a5000000-0000-4000-8000-000000000001', pg_catalog.now())$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_result_check',
  'a completed run has its AI run');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  status, brief_id, policy_version_id, failure_reason) values (%L, %L, 'first', 'writing', %L,
  'a5000000-0000-4000-8000-000000000001', 'output_invalid')$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_failed_check',
  'a writing run has no failure reason');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  status, brief_id, policy_version_id, failure_reason, completed_at) values (%L, %L, 'first', 'failed', %L,
  'a5000000-0000-4000-8000-000000000001', 'out_of_ideas', pg_catalog.now())$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_failure_reason_check',
  'a failure reason outside the closed list is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id) values (%L, %L, 'member_request', %L, 'a5000000-0000-4000-8000-000000000001')$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_requester_check',
  'a Member request names its Member');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id, requested_by_member_id) values (%L, %L, 'first', %L,
  'a5000000-0000-4000-8000-000000000001', %L)$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371), pg_temp.tid(11))), 'autonomous_sourcing_persona_runs_requester_check',
  'and no other trigger does');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id) values (%L, %L, 'daily', %L, 'a5000000-0000-4000-8000-000000000001')$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_trigger_check',
  'a trigger outside the five is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id) values (%L, %L, 'first', %L, 'a5000000-0000-4000-8000-000000000001')$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(171))), 'autonomous_sourcing_persona_runs_brief_fkey',
  'a run cannot pin another Role''s brief');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  cycle_id, brief_id, policy_version_id) values (%L, %L, 'first', %L, %L, 'a5000000-0000-4000-8000-000000000001')$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(112), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_cycle_fkey',
  'nor another Role''s cycle');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id, learnings_version_id) values (%L, %L, 'first', %L,
  'a5000000-0000-4000-8000-000000000001', %L)$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371), pg_temp.tid(180))), 'autonomous_sourcing_persona_runs_learnings_fkey',
  'nor another Role''s lessons');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_runs (role_id, request_key, trigger,
  brief_id, policy_version_id, ai_cost_micro_usd) values (%L, %L, 'first', %L,
  'a5000000-0000-4000-8000-000000000001', -1)$q$,
  pg_temp.tid(300), pg_temp.tid(9102), pg_temp.tid(371))), 'autonomous_sourcing_persona_runs_cost_check', 'a cost is never negative');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_runs set status = 'failed',
  failure_reason = 'provider_timeout', personas_written = 0, completed_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(9001))),
  'autonomous_sourcing_persona_runs_result_check', 'a completed run cannot be turned into a failed one');

-- ---------------------------------------------------------------------------
-- The helpers on Role 1's target companies
-- ---------------------------------------------------------------------------

-- The last four digits of an id tell the fixtures apart.
create function pg_temp.offer() returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(pg_catalog.right(offered.target_company_id::text, 4), ','
    order by offered.list_position)
    from private.autonomous_sourcing_role_persona_offerable_companies(%L) as offered$q$, pg_temp.tid(100)))
$function$;
create function pg_temp.skipped(p_company uuid, p_role integer default 1) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_persona_company_is_skipped(%L, %L)::text$q$,
    pg_temp.tid(p_role * 100), p_company))
$function$;
grant execute on function pg_temp.offer(), pg_temp.skipped(uuid, integer) to public;

select is(pg_temp.offer(), '1102,1101,1103,1104,1105',
  'the offerable companies are the listed ones that were neither removed, excluded, not found nor dropped, in the order of the list');
select is(pg_temp.skipped(pg_temp.tid(1106)), 'true', 'a company a Member removed is skipped');
select is(pg_temp.skipped(pg_temp.tid(1109)), 'true', 'a company an exclusion covers is skipped');
select is(pg_temp.skipped(pg_temp.tid(1101)), 'false', 'a company on the list is not skipped');
select is(pg_temp.skipped(pg_temp.tid(1107)), 'false', 'a company that was not found is not skipped, only not offered');
select is(pg_temp.skipped(pg_temp.tid(3101)), 'true', 'another Role''s company is skipped');
select is(pg_temp.skipped(pg_temp.tid(9998)), 'true', 'and so is an id that is no company');

-- ---------------------------------------------------------------------------
-- The begin door
-- ---------------------------------------------------------------------------

set local role provena_worker;
select pg_temp.mark();
select is(pg_temp.bg(1, 1, 'bogus'), 'invalid_request', 'a trigger outside the five is refused');
select is(pg_temp.bg(1, 1, 'member_request'), 'invalid_request', 'a Member request without its Member is refused');
select is(pg_temp.bg(1, 1, 'first', null, null, 11), 'invalid_request', 'a Member named on any other trigger is refused');
select is((select answer.outcome from private.begin_autonomous_sourcing_persona_run(null, pg_temp.tid(8001), 'first', null,
  pg_temp.tid(171), null, pg_catalog.gen_random_uuid()) as answer), 'invalid_request', 'a missing Role is refused');
select is((select answer.outcome from private.begin_autonomous_sourcing_persona_run(pg_temp.tid(100), null, 'first', null,
  pg_temp.tid(171), null, pg_catalog.gen_random_uuid()) as answer), 'invalid_request', 'a missing request key is refused');
select is((select answer.outcome from private.begin_autonomous_sourcing_persona_run(pg_temp.tid(100), pg_temp.tid(8001), 'first',
  null, null, null, pg_catalog.gen_random_uuid()) as answer), 'invalid_request', 'a missing brief is refused');
select is((select answer.outcome from private.begin_autonomous_sourcing_persona_run(pg_temp.tid(100), pg_temp.tid(8001), 'first',
  null, pg_temp.tid(171), null, null) as answer), 'invalid_request', 'a missing correlation id is refused');
select is((select answer.outcome from private.begin_autonomous_sourcing_persona_run(pg_temp.tid(9998), pg_temp.tid(8001), 'first',
  null, pg_temp.tid(171), null, pg_catalog.gen_random_uuid()) as answer), 'role_not_found', 'an unknown Role is not found');
select is(pg_temp.bg(2, 1), 'not_role_personas', 'a per_company Role is refused');
select is(pg_temp.bg(6, 1), 'not_role_personas', 'so is a Role with no settings row');
select is(pg_temp.bg(4, 1), 'role_inactive', 'an archived Role is refused');
select is(pg_temp.bg(5, 1), 'role_inactive', 'so is a Role of an archived Company');
select is(pg_temp.bg(1, 1, 'member_request', null, 1, 12), 'invalid_request', 'a request by a revoked Member is refused');
select is((select answer.outcome from private.begin_autonomous_sourcing_persona_run(pg_temp.tid(100), pg_temp.tid(8001), 'first',
  null, pg_temp.tid(371), null, pg_catalog.gen_random_uuid()) as answer), 'invalid_request', 'another Role''s brief is refused');
select is((select answer.outcome from private.begin_autonomous_sourcing_persona_run(pg_temp.tid(100), pg_temp.tid(8001), 'first',
  pg_temp.tid(311), pg_temp.tid(171), null, pg_catalog.gen_random_uuid()) as answer), 'invalid_request', 'another Role''s cycle is refused');
select is(pg_temp.bg(1, 1, 'first', 1, 1), 'invalid_request', 'a per_company cycle is refused');
select is(pg_temp.bg(1, 1, 'first', 2, 1), 'invalid_request', 'a cycle that opened with another brief is refused');
select ok(pg_temp.same(), 'every refusal wrote nothing');

select is(pg_temp.bg(1, 10, 'first'), 'opened', 'a role_personas Role with no open run opens one');
select pg_temp.keep('r0');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status || ':' || run_row.trigger || ':' || (run_row.brief_id = %L)::text
    || ':' || (run_row.policy_version_id = (select policy_row.id from private.current_autonomous_sourcing_policy() as policy_row))::text
    || ':' || (run_row.learnings_version_id = %L)::text || ':' || coalesce(run_row.cycle_id::text, '-') || ':'
    || coalesce(run_row.requested_by_member_id::text, '-') || ':' || run_row.lock_version::text
    from app.autonomous_sourcing_persona_runs as run_row where run_row.id = %L$q$,
  pg_temp.tid(171), pg_temp.tid(180), pg_temp.k('r0'))), 'writing:first:true:true:true:-:-:0',
  'the run pins the brief, the policy in force and the Role''s current lessons');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.persona_run_opened' and audit_row.resource_id = %L
    and audit_row.actor_kind = 'system' and audit_row.after_json ->> 'trigger' = 'first'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.k('r0'), pg_temp.tid(100))), 1,
  'one audit row of the opening carries ids and the trigger');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(pg_temp.ki('r0'))), 12,
  'the inputs have twelve keys');
select ok(pg_temp.ki('r0') ?& array['runId', 'roleId', 'trigger', 'cycleId', 'briefId', 'brief', 'learningsVersionId',
  'lessons', 'limits', 'targetCompanies', 'personas', 'previousUncovered'], 'and they are the twelve the writer reads');
select is(pg_temp.ki('r0') ->> 'runId', pg_temp.k('r0')::text, 'the inputs name the run');
select is(pg_temp.q(pg_catalog.format($q$select (%L::jsonb = brief_row.brief_json)::text
  from app.autonomous_sourcing_briefs as brief_row where brief_row.id = %L$q$, (pg_temp.ki('r0') -> 'brief')::text, pg_temp.tid(171))),
  'true', 'the inputs carry the stored brief as it is');
select is(pg_temp.ki('r0') -> 'lessons',
  '[{"ref": "l1", "text": "Prefers payments over lending", "origin": "agent"}, {"ref": "l2", "text": "Skip consultancies", "origin": "human"}]'::jsonb,
  'and the lessons of the pinned version, numbered from l1 in order');
select is(pg_temp.ki('r0') -> 'limits', '{"personasMax": 15, "sourceCompaniesMax": 12, "companyPool": 40}'::jsonb,
  'and the limits of the pinned policy');
select is((select pg_catalog.string_agg(pg_catalog.right(entry.value ->> 'targetCompanyId', 4), ',' order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.ki('r0') -> 'targetCompanies') with ordinality as entry (value, ordinality)),
  '1102,1101,1103,1104,1105', 'and the offered companies in target order');
select is((pg_temp.ki('r0') -> 'targetCompanies' -> 0) - 'listPosition' - 'targetCompanyId',
  '{"name": "Brightwell", "domain": "brightwell.example.test", "providerCompanyId": "prov-1102",
    "sources": [{"reason": "Fast growing payments team", "sourceGroup": "recommended"}]}'::jsonb,
  'each with its name, domain, provider id and the reasons it is listed');
select is((select pg_catalog.bool_and(ahead.next_position > ahead.position)
  from (select (entry.value ->> 'listPosition')::bigint as position,
      pg_catalog.lead((entry.value ->> 'listPosition')::bigint) over (order by entry.ordinality) as next_position
    from pg_catalog.jsonb_array_elements(pg_temp.ki('r0') -> 'targetCompanies') with ordinality as entry (value, ordinality)) as ahead
  where ahead.next_position is not null), true, 'whose list positions grow');
select is(pg_temp.ki('r0') -> 'personas', '[]'::jsonb, 'a Role with no persona sends none');
select is(pg_temp.ki('r0') -> 'previousUncovered', '[]'::jsonb, 'and no uncovered company');

select is(pg_temp.bg(1, 11, 'feedback'), 'run_open', 'a second request while a run is writing answers run_open');
select is(pg_temp.run_id(), pg_temp.k('r0'), 'and names the open run');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_persona_runs
  where role_id = %L$q$, pg_temp.tid(100))), 1, 'and opens nothing');
select is(pg_temp.bg(1, 10, 'first'), 'replayed', 'the same request again is replayed');
select is(pg_temp.run_id(), pg_temp.k('r0'), 'with the same run');
select is(pg_temp.inputs(), pg_temp.ki('r0'), 'and the same inputs');
select is(pg_temp.bg(1, 10, 'feedback'), 'idempotency_conflict', 'the same key with another trigger is a conflict');
select is(pg_temp.bg(1, 10, 'first', null, 2), 'idempotency_conflict', 'with another brief');
select is(pg_temp.bg(3, 10), 'idempotency_conflict', 'and for another Role');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_persona_runs
  where role_id = %L$q$, pg_temp.tid(100))), 1, 'none of them wrote a run');

-- ---------------------------------------------------------------------------
-- The fail door
-- ---------------------------------------------------------------------------

select pg_temp.mark();
select is(pg_temp.fl(pg_temp.k('r0'), 'out_of_ideas'), 'invalid_request', 'a failure reason outside the closed list is refused');
select is(pg_temp.fl(pg_temp.k('r0'), null), 'invalid_request', 'a missing reason is refused');
select is(pg_temp.fl(null, 'output_invalid'), 'invalid_request', 'a missing run is refused');
select is((select answer.outcome from private.fail_autonomous_sourcing_persona_run(pg_temp.k('r0'), 'output_invalid', null) as answer),
  'invalid_request', 'a missing correlation id is refused');
select is(pg_temp.fl(pg_temp.tid(9998), 'output_invalid'), 'not_found', 'an unknown run is not found');
select ok(pg_temp.same(), 'a refused failure wrote nothing');
select is(pg_temp.fl(pg_temp.k('r0'), 'provider_timeout'), 'failed', 'a writing run fails with a closed reason');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status || ':' || run_row.failure_reason || ':'
    || (run_row.completed_at is not null)::text || ':' || run_row.lock_version::text
    from app.autonomous_sourcing_persona_runs as run_row where run_row.id = %L$q$, pg_temp.k('r0'))),
  'failed:provider_timeout:true:1', 'the run holds the reason and its end');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.persona_run_failed' and audit_row.resource_id = %L
    and audit_row.after_json ->> 'failureReason' = 'provider_timeout'$q$, pg_temp.k('r0'))), 1, 'and one audit row names it');
select is(pg_temp.fl(pg_temp.k('r0'), 'output_invalid'), 'replayed', 'failing a failed run again is a replay');
select is(pg_temp.n(pg_catalog.format($q$select run_row.lock_version::text from app.autonomous_sourcing_persona_runs as run_row
  where run_row.id = %L and run_row.failure_reason = 'provider_timeout'$q$, pg_temp.k('r0'))), 1, 'that changes nothing');
select is(pg_temp.bg(1, 10, 'first'), 'ended', 'the request of a failed run answers ended');
select is(pg_temp.run_id(), pg_temp.k('r0'), 'with the run');
select is(pg_temp.cp(pg_temp.k('r0'), pg_temp.tid(7002), '[]'::jsonb), 'stale:-:-:-', 'a failed run cannot be completed');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_personas
  where role_id = %L$q$, pg_temp.tid(100))), 0, 'and no persona changed');
select pg_temp.age('r0', 6);

-- ---------------------------------------------------------------------------
-- The complete door: every refusal first, then the answer
-- ---------------------------------------------------------------------------

select is(pg_temp.bg(1, 12, 'first'), 'opened', 'after a failed run a new request opens the next run');
select pg_temp.keep('r1');
select pg_temp.ai(1, pg_temp.k('r1'));
select pg_temp.ai(2, pg_temp.k('r1'), 'processing');
select pg_temp.ai(3, pg_temp.tid(9998));
select pg_temp.mark();

-- The writes of the first run: three new personas.
create function pg_temp.first_writes() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Payments engineers', pg_temp.spec(array[1, 2], array[3])),
    pg_temp.wr(null, 'Ledger engineers', pg_temp.spec(array[2], array[]::integer[], 'Ledger Engineer')),
    pg_temp.wr(null, 'Rails engineers', pg_temp.spec(array[4], array[1], 'Rails Engineer')))
$function$;
grant execute on function pg_temp.first_writes() to public;
create function pg_temp.good(p_label text default 'Fine', p_current integer[] default array[1],
  p_past integer[] default array[]::integer[]) returns jsonb language sql as $function$
  select pg_temp.wr(null, p_label, pg_temp.spec(p_current, p_past))
$function$;
grant execute on function pg_temp.good(text, integer[], integer[]) to public;

select is(pg_temp.cp(null, pg_temp.tid(7001), '[]'::jsonb), 'invalid_request:-:-:-', 'a missing run is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '{}'::jsonb), 'invalid_request:-:-:-', 'writes that are not a list are refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001),
  (select pg_catalog.jsonb_agg(pg_temp.good('Persona ' || series.n::text)) from pg_catalog.generate_series(1, 31) as series (n))),
  'invalid_request:-:-:-', 'thirty-one writes are refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good() || '{"extra": 1}'::jsonb)),
  'invalid_request:-:-:-', 'a write with an extra key is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good() - 'spec')),
  'invalid_request:-:-:-', 'a write with no spec is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good() || '{"label": 7}'::jsonb)),
  'invalid_request:-:-:-', 'a label that is not text is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good() || '{"personaId": "bogus"}'::jsonb)),
  'invalid_request:-:-:-', 'a persona id that is not an id is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good() || '{"personaId": 7}'::jsonb)),
  'invalid_request:-:-:-', 'or a number');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001),
  pg_catalog.jsonb_build_array(pg_temp.wr(pg_temp.tid(9998), 'Same', pg_temp.spec())), array[pg_temp.tid(9998)]),
  'invalid_request:-:-:-', 'a persona both written and retired is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001),
  pg_catalog.jsonb_build_array(pg_temp.wr(pg_temp.tid(9998), 'Same', pg_temp.spec()), pg_temp.wr(pg_temp.tid(9998), 'Twice', pg_temp.spec()))),
  'invalid_request:-:-:-', 'a persona written twice is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '[]'::jsonb, array[pg_temp.tid(9998), pg_temp.tid(9998)]),
  'invalid_request:-:-:-', 'a persona retired twice is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '[]'::jsonb, '{NULL}'::uuid[]), 'invalid_request:-:-:-',
  'a null persona id in the retirements is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '[]'::jsonb, array[]::uuid[], array[pg_temp.tid(1105), pg_temp.tid(1105)]),
  'invalid_request:-:-:-', 'a company twice among the uncovered is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '[]'::jsonb, array[]::uuid[], '{NULL}'::uuid[]),
  'invalid_request:-:-:-', 'a null company among the uncovered is refused');
select is((select answer.outcome from private.complete_autonomous_sourcing_persona_run(pg_temp.k('r1'), pg_temp.tid(7001),
  '[]'::jsonb, array[]::uuid[], array[]::uuid[], null) as answer), 'invalid_request', 'a missing correlation id is refused');
select is(pg_temp.cp(pg_temp.tid(9998), pg_temp.tid(7001), '[]'::jsonb), 'not_found:-:-:-', 'an unknown run is not found');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7999), pg_temp.first_writes()), 'ai_run_invalid:-:-:-', 'an unknown AI run is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7002), pg_temp.first_writes()), 'ai_run_invalid:-:-:-', 'an AI run that has not succeeded is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7003), pg_temp.first_writes()), 'ai_run_invalid:-:-:-', 'an AI run that names another run is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7011), pg_temp.first_writes()), 'ai_run_invalid:-:-:-', 'an AI run another run already completed with is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.wr(pg_temp.tid(9998), 'Ghost', pg_temp.spec()))),
  'persona_not_found:-:-:-', 'a write naming a persona that does not exist is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '[]'::jsonb, array[pg_temp.tid(9998)]), 'persona_not_found:-:-:-',
  'so is a retirement of one');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.wr(pg_temp.tid(9201), 'Other Role', pg_temp.spec()))),
  'persona_not_found:-:-:-', 'a write naming another Role''s persona is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '[]'::jsonb, array[pg_temp.tid(9201)]), 'persona_not_found:-:-:-',
  'and so is retiring it');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(
  pg_temp.wr(null, 'Bad spec', pg_temp.spec() || '{"keywords": ["payments"]}'::jsonb))), 'spec_invalid:-:-:-', 'a spec with a tenth key is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.wr(null, E'Two\nlines', pg_temp.spec()))),
  'spec_invalid:-:-:-', 'a label with a line break is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(
  pg_temp.wr(null, 'Long', pg_temp.spec(), pg_catalog.repeat('r', 301)))), 'spec_invalid:-:-:-', 'a rationale of 301 characters is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.wr(null, 'No spec', 'null'::jsonb))),
  'spec_invalid:-:-:-', 'a null spec is refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good('Removed', array[6]))),
  'company_not_offered:-:-:-', 'a company a Member removed is not offered');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good('Missing', array[7]))),
  'company_not_offered:-:-:-', 'one that was not found is not offered');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good('Dropped', array[8]))),
  'company_not_offered:-:-:-', 'one that was dropped is not offered');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good('Excluded', array[9]))),
  'company_not_offered:-:-:-', 'one an exclusion covers is not offered');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(
  pg_temp.wr(null, 'Foreign', pg_temp.spec() || pg_catalog.jsonb_build_object('currentEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(3101)))))),
  'company_not_offered:-:-:-', 'another Role''s company is not offered');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(pg_temp.good('Past', array[1], array[6]))),
  'company_not_offered:-:-:-', 'nor as a past employer');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_temp.first_writes(), array[]::uuid[], array[pg_temp.tid(1106)]),
  'company_not_offered:-:-:-', 'nor among the uncovered companies');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(
  pg_temp.good('First'), pg_temp.good('Second', array[2]), pg_temp.good('Third', array[6]))),
  'company_not_offered:-:-:-', 'a refusal that comes from the last write leaves the first two unwritten');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(
  pg_temp.good('First'), pg_temp.good('Second', array[2]), pg_temp.good('FIRST', array[3]))),
  'label_duplicate:-:-:-', 'labels that differ only in case are refused');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001),
  (select pg_catalog.jsonb_agg(pg_temp.good('Persona ' || series.n::text)) from pg_catalog.generate_series(1, 16) as series (n))),
  'persona_count:-:-:-', 'sixteen personas are more than the policy''s fifteen');
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), '[]'::jsonb), 'persona_count:-:-:-', 'a Role left with no persona is refused');
select ok(pg_temp.same(), 'no refusal wrote a run, a persona, a version, a company row, an uncovered row or an audit row');

select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_temp.first_writes(), array[]::uuid[], array[pg_temp.tid(1105)]),
  'completed:3:0:0', 'three new personas are written');
select pg_temp.age('r1', 5);
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_personas where status = 'active'
  and role_id = '00000000-0000-4000-8000-000003630100'$q$), 3, 'the Role has three active personas');
select is(pg_temp.q($q$select pg_catalog.string_agg(version_row.label || ':' || version_row.version_number::text || ':' || version_row.origin
    || ':' || version_row.schema_version::text || ':' || (version_row.run_id = run_row.id)::text || ':'
    || (version_row.ai_run_id = '00000000-0000-4000-8000-000003637001')::text || ':'
    || (version_row.prompt_version_id = 'a2000000-0000-4000-8000-000000000001')::text || ':'
    || (version_row.brief_id = '00000000-0000-4000-8000-000003630171')::text || ':'
    || (version_row.learnings_version_id = '00000000-0000-4000-8000-000003630180')::text, ',' order by version_row.label)
  from app.autonomous_sourcing_role_persona_versions as version_row
  join app.autonomous_sourcing_persona_runs as run_row on run_row.id = version_row.run_id
  where version_row.role_id = '00000000-0000-4000-8000-000003630100'$q$),
  'Ledger engineers:1:agent:2:true:true:true:true:true,Payments engineers:1:agent:2:true:true:true:true:true,'
  || 'Rails engineers:1:agent:2:true:true:true:true:true',
  'each version is the first of its persona and records the run, the AI run, the prompt, the brief and the lessons it was written from');
select is(pg_temp.q($q$select pg_catalog.string_agg(version_row.label || ':' || company_row.kind || ':' || company_row.ordinal::text || ':'
    || pg_catalog.right(company_row.target_company_id::text, 4), ',' order by version_row.label, company_row.kind, company_row.ordinal)
  from app.autonomous_sourcing_role_persona_companies as company_row
  join app.autonomous_sourcing_role_persona_versions as version_row on version_row.id = company_row.persona_version_id
  where company_row.role_id = '00000000-0000-4000-8000-000003630100'$q$),
  'Ledger engineers:source:0:1102,Payments engineers:past:0:1103,Payments engineers:source:0:1101,'
  || 'Payments engineers:source:1:1102,Rails engineers:past:0:1101,Rails engineers:source:0:1104',
  'the company rows are the spec''s employers in the order the spec lists them');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_personas as persona_row
  join app.autonomous_sourcing_role_persona_versions as version_row on version_row.id = persona_row.current_version_id
  join app.autonomous_sourcing_persona_runs as run_row on run_row.id = persona_row.created_by_run_id
  where persona_row.role_id = '00000000-0000-4000-8000-000003630100' and persona_row.lock_version = 1
    and version_row.version_number = 1 and persona_row.found_count = 0 and persona_row.held_by_member_id is null
    and run_row.trigger = 'first'$q$), '3', 'each persona points at its version, was created by the run and is at lock version 1');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status || ':' || run_row.personas_written::text || ':' || run_row.personas_kept::text
    || ':' || run_row.personas_retired::text || ':' || (run_row.result_ai_run_id = %L)::text || ':'
    || (run_row.completed_at is not null)::text || ':' || run_row.lock_version::text || ':' || run_row.ai_cost_micro_usd::text
    from app.autonomous_sourcing_persona_runs as run_row where run_row.id = %L$q$, pg_temp.tid(7001), pg_temp.k('r1'))),
  'completed:3:0:0:true:true:1:0', 'the run is completed with its counts and its AI run and no cost it did not record');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(pg_catalog.right(uncovered_row.target_company_id::text, 4), ',')
  from app.autonomous_sourcing_persona_run_uncovered_companies as uncovered_row where uncovered_row.run_id = %L$q$, pg_temp.k('r1'))),
  '1105', 'the uncovered company is recorded');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.persona_run_completed' and audit_row.resource_id = %L
    and audit_row.after_json = pg_catalog.jsonb_build_object('roleId', %L::text, 'runId', %L::text, 'aiRunId', %L::text,
      'personasWritten', 3, 'personasKept', 0, 'personasRetired', 0, 'uncoveredCompanies', 1)$q$,
  pg_temp.k('r1'), pg_temp.tid(100), pg_temp.k('r1'), pg_temp.tid(7001))), '1', 'one audit row carries ids and counts only');
select pg_temp.mark();
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_temp.first_writes(), array[]::uuid[], array[pg_temp.tid(1105)]),
  'replayed:3:0:0', 'the same completion again is a replay with the stored counts');
select ok(pg_temp.same(), 'and writes nothing');
select pg_temp.ai(8, pg_temp.k('r1'));
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7008), pg_temp.first_writes()), 'stale:-:-:-',
  'a completed run cannot be completed with another AI run');
select is(pg_temp.fl(pg_temp.k('r1'), 'output_invalid'), 'stale', 'nor failed');
select ok(pg_temp.same(), 'and neither writes anything');

-- ---------------------------------------------------------------------------
-- A second run reads the personas, keeps one, rewrites one, adds one and retires one
-- ---------------------------------------------------------------------------

select is(pg_temp.bg(1, 13, 'feedback', 2, 2), 'opened', 'a run of a cycle opens');
select pg_temp.keep('r2');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status || ':' || run_row.trigger || ':' || (run_row.cycle_id = %L)::text
    || ':' || (run_row.brief_id = %L)::text || ':' || (run_row.learnings_version_id = %L)::text || ':'
    || (run_row.policy_version_id = 'a5000000-0000-4000-8000-000000000001')::text
    from app.autonomous_sourcing_persona_runs as run_row where run_row.id = %L$q$,
  pg_temp.tid(112), pg_temp.tid(172), pg_temp.tid(180), pg_temp.k('r2'))), 'writing:feedback:true:true:true:true',
  'it pins the cycle, its brief, its lessons and its policy');
select is(pg_catalog.jsonb_array_length(pg_temp.ki('r2') -> 'personas'), 3, 'the inputs carry the three active personas');
select is((select (pg_temp.persona_of(pg_temp.ki('r2') -> 'personas', 'Payments engineers')) - 'personaId' - 'versionId'),
  pg_catalog.jsonb_build_object('held', false, 'versionNumber', 1, 'label', 'Payments engineers',
    'rationale', 'Engineers at payment companies.', 'spec', pg_temp.spec(array[1, 2], array[3]),
    'numbers', '{"found": 0, "codePassed": 0, "strong": 0, "maybe": 0, "no": 0, "approved": 0, "rejected": 0}'::jsonb),
  'each with its current version in full, whether a Member holds it, and its seven numbers');
select is(pg_temp.ki('r2') -> 'previousUncovered', pg_catalog.jsonb_build_array(pg_temp.tid(1105)),
  'and the companies the last completed run left uncovered');
select pg_temp.ai(4, pg_temp.k('r2'));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set held_by_member_id = %L,
  held_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(11), pg_temp.pid('Payments engineers')));
select pg_temp.mark();
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004), pg_catalog.jsonb_build_array(
  pg_temp.wr(pg_temp.pid('Payments engineers'), 'Payments engineers', pg_temp.spec(array[1], array[]::integer[], 'Payments Lead')))),
  'member_held:-:-:-', 'a write naming a persona a Member holds is refused');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004), '[]'::jsonb, array[pg_temp.pid('Payments engineers')]),
  'member_held:-:-:-', 'and so is retiring it');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set held_by_member_id = null, held_at = null
  where id = %L$q$, pg_temp.pid('Payments engineers')));
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004), '[]'::jsonb,
  array[pg_temp.pid('Payments engineers'), pg_temp.pid('Ledger engineers'), pg_temp.pid('Rails engineers')]),
  'persona_count:-:-:-', 'retiring every persona and writing none is refused');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004),
  (select pg_catalog.jsonb_agg(pg_temp.good('Extra ' || series.n::text)) from pg_catalog.generate_series(1, 13) as series (n))),
  'persona_count:-:-:-', 'three personas and thirteen new ones are sixteen');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004), pg_catalog.jsonb_build_array(pg_temp.good('payments ENGINEERS', array[5]))),
  'label_duplicate:-:-:-', 'a new persona that repeats an existing label is refused');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004), pg_catalog.jsonb_build_array(
  pg_temp.wr(pg_temp.pid('Ledger engineers'), 'Payments Engineers', pg_temp.spec(array[5])))),
  'label_duplicate:-:-:-', 'a rewrite that takes another persona''s label is refused');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004), '[]'::jsonb, array[pg_temp.pid('Rails engineers')], array[pg_temp.tid(1101), pg_temp.tid(1106)]),
  'company_not_offered:-:-:-', 'a retirement with an uncovered company that is not offered is refused');
select ok(pg_temp.same(), 'none of them wrote anything');

select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7004), pg_catalog.jsonb_build_array(
    pg_temp.wr(pg_temp.pid('Payments engineers'), 'Payments engineers', pg_temp.spec(array[1, 2], array[3])),
    pg_temp.wr(pg_temp.pid('Ledger engineers'), 'Ledger engineers', pg_temp.spec(array[2], array[]::integer[], 'Senior Ledger Engineer')),
    pg_temp.wr(null, 'Cards engineers', pg_temp.spec(array[5]))),
  array[pg_temp.pid('Rails engineers')], array[pg_temp.tid(1104)]), 'completed:2:1:1',
  'the run keeps one persona, rewrites one, adds one and retires one');
select pg_temp.age('r2', 4);
select is(pg_temp.q($q$select pg_catalog.string_agg(version_row.label || ':' || version_row.version_number::text || ':'
    || (version_row.brief_id = '00000000-0000-4000-8000-000003630172')::text, ',' order by version_row.label, version_row.version_number)
  from app.autonomous_sourcing_role_persona_versions as version_row where version_row.role_id = '00000000-0000-4000-8000-000003630100'$q$),
  'Cards engineers:1:true,Ledger engineers:1:false,Ledger engineers:2:true,Payments engineers:1:false,Rails engineers:1:false',
  'the kept persona has no new version, the rewritten one has a second, and the new one a first that read the cycle''s brief');
select is(pg_temp.q($q$select pg_catalog.string_agg(persona_row.status || ':' || coalesce(persona_row.retired_reason, '-') || ':' || persona_row.lock_version::text
    || ':' || (version_row.version_number)::text || ':' || version_row.label, ',' order by version_row.label)
  from app.autonomous_sourcing_role_personas as persona_row
  join app.autonomous_sourcing_role_persona_versions as version_row on version_row.id = persona_row.current_version_id
  where persona_row.role_id = '00000000-0000-4000-8000-000003630100'$q$),
  'active:-:1:1:Cards engineers,active:-:2:2:Ledger engineers,active:-:1:1:Payments engineers,retired:writer_dropped:2:1:Rails engineers',
  'the pointers moved only for the rewritten and the new persona, and the dropped one is retired by the writer');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.retired_by_run_id = %L and persona_row.retired_at is not null and persona_row.retired_by_member_id is null$q$,
  pg_temp.k('r2'))), '1', 'the retirement names the run');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status || ':' || run_row.personas_written::text || ':' || run_row.personas_kept::text
    || ':' || run_row.personas_retired::text from app.autonomous_sourcing_persona_runs as run_row where run_row.id = %L$q$, pg_temp.k('r2'))),
  'completed:2:1:1', 'the run holds its three counts');
select is(pg_temp.q($q$select pg_catalog.string_agg(pg_catalog.right(uncovered_row.target_company_id::text, 4), ',' order by uncovered_row.run_id, uncovered_row.target_company_id)
  from app.autonomous_sourcing_persona_run_uncovered_companies as uncovered_row where uncovered_row.role_id = '00000000-0000-4000-8000-000003630100'$q$)
  ~ '^(1105,1104|1104,1105)$', true, 'each run keeps its own uncovered rows');

-- ---------------------------------------------------------------------------
-- More runs: pins, a Member's request and the skip rule
-- ---------------------------------------------------------------------------

select is(pg_temp.bg(1, 14, 'lessons', 3, 3), 'opened', 'a run of a cycle that read no lessons opens');
select pg_temp.keep('r3');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.learnings_version_id is null)::text || ':' || (run_row.cycle_id = %L)::text
    from app.autonomous_sourcing_persona_runs as run_row where run_row.id = %L$q$, pg_temp.tid(113), pg_temp.k('r3'))), 'true:true',
  'it takes the lessons of its cycle, which are none, not the Role''s current ones');
select is(pg_temp.ki('r3') -> 'lessons', '[]'::jsonb, 'and sends no lessons');
select is(pg_catalog.jsonb_array_length(pg_temp.ki('r3') -> 'personas'), 3, 'the inputs carry the three persona that are active now');
select is((pg_temp.persona_of(pg_temp.ki('r3') -> 'personas', 'Ledger engineers') ->> 'versionNumber'), '2',
  'at their newest version');
select is(pg_temp.ki('r3') -> 'previousUncovered', pg_catalog.jsonb_build_array(pg_temp.tid(1104)),
  'and the companies the newest completed run left uncovered');
select is(pg_temp.fl(pg_temp.k('r3'), 'output_invalid'), 'failed', 'the run fails');
select pg_temp.age('r3', 3);

select is(pg_temp.bg(1, 15, 'member_request', null, 1, 11), 'opened', 'a request of an active Member opens a run');
select pg_temp.keep('r4');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.requested_by_member_id = %L)::text from app.autonomous_sourcing_persona_runs as run_row
  where run_row.id = %L$q$, pg_temp.tid(11), pg_temp.k('r4'))), 'true', 'it records the Member');
select pg_temp.ai(5, pg_temp.k('r4'));
select pg_temp.mark();
select is(pg_temp.cp(pg_temp.k('r4'), pg_temp.tid(7005), '[]'::jsonb, array[pg_temp.pid('Payments engineers'), pg_temp.pid('Ledger engineers'),
  pg_temp.pid('Cards engineers')]), 'persona_count:-:-:-', 'retiring all three leaves no persona and is refused');
select ok(pg_temp.same(), 'and writes nothing');
select is(pg_temp.fl(pg_temp.k('r4'), 'workflow_retries_exhausted'), 'failed', 'the run fails');
select pg_temp.age('r4', 2);

-- A Member removes one company and excludes another that the personas name.
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set excluded = true, removed_at = pg_catalog.now(),
  removed_by_member_id = %L where id = %L$q$, pg_temp.tid(11), pg_temp.tid(1102)));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name, name_key,
  target_company_id, created_by_member_id) values (%L, 'member_added', 'member', 'Aurora Pay', 'aurora pay', %L, %L)$q$,
  pg_temp.tid(100), pg_temp.tid(1101), pg_temp.tid(11)));
select is(pg_temp.skipped(pg_temp.tid(1102)), 'true', 'the company a Member removed is skipped');
select is(pg_temp.skipped(pg_temp.tid(1101)), 'true', 'the one an exclusion covers is skipped');
select is(pg_temp.skipped(pg_temp.tid(1103)), 'false', 'the others are not');
select is(pg_temp.offer(), '1103,1104,1105', 'and the offerable list no longer names them');
select is(pg_temp.bg(1, 16, 'brief_changed'), 'opened', 'a run opens after the change');
select pg_temp.keep('r5');
select is((select pg_catalog.string_agg(pg_catalog.right(entry.value ->> 'targetCompanyId', 4), ',' order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.ki('r5') -> 'targetCompanies') with ordinality as entry (value, ordinality)),
  '1103,1104,1105', 'its inputs offer only the companies still offered');
select is((pg_temp.persona_of(pg_temp.ki('r5') -> 'personas', 'Ledger engineers') -> 'spec' -> 'currentEmployers'),
  pg_catalog.jsonb_build_array(pg_temp.tid(1102)), 'while a persona keeps the company in its version');
select pg_temp.ai(6, pg_temp.k('r5'));
select pg_temp.mark();
select is(pg_temp.cp(pg_temp.k('r5'), pg_temp.tid(7006), pg_catalog.jsonb_build_array(pg_temp.good('Skipped one', array[1]))),
  'company_not_offered:-:-:-', 'a new version cannot name a company that is skipped now');
select ok(pg_temp.same(), 'and the refusal wrote nothing');
select is(pg_temp.fl(pg_temp.k('r5'), 'prompt_unavailable'), 'failed', 'the run fails');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_persona_runs
  where role_id = '00000000-0000-4000-8000-000003630100' and status = 'writing'$q$), 0, 'no run of the Role is open');
select is(pg_temp.q($q$select pg_catalog.string_agg(audit_row.action || ':' || audit_row.n::text, ',' order by audit_row.action)
  from (select action, pg_catalog.count(*) as n from app.audit_events where action like 'autonomous_sourcing.persona_run_%'
    group by action) as audit_row$q$),
  'autonomous_sourcing.persona_run_completed:2,autonomous_sourcing.persona_run_failed:4,autonomous_sourcing.persona_run_opened:6',
  'each run left one audit row for its opening and one for its end');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.audit_events where action like 'autonomous_sourcing.persona_run_%'
  and (after_json ?| array['label', 'rationale', 'spec', 'brief', 'lessons', 'inputs'])$q$), 0, 'and none of them carries persona text');
reset role;

-- ---------------------------------------------------------------------------
-- The read door
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set found_count = 10, code_passed_count = 8,
  strong_count = 3, maybe_count = 2, no_count = 3, approved_count = 1, rejected_count = 1 where id = %L$q$, pg_temp.pid('Payments engineers')));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set held_by_member_id = %L, held_at = pg_catalog.now()
  where id = %L$q$, pg_temp.tid(11), pg_temp.pid('Cards engineers')));
create temporary table last_read (outcome text, personas jsonb, latest jsonb, uncovered jsonb) on commit drop;
grant all on last_read to public;
create function pg_temp.rd(p_member integer, p_auth integer, p_role integer) returns text language plpgsql as $function$
declare answer record;
begin
  select * into answer from private.load_autonomous_sourcing_role_personas(
    case when p_member is null then null else pg_temp.tid(p_member) end,
    case when p_auth is null then null else ('00000000-0000-4000-8000-0000000363' || pg_catalog.lpad(p_auth::text, 2, '0'))::uuid end,
    pg_temp.tid(p_role * 100));
  delete from last_read;
  insert into last_read values (answer.outcome, answer.personas_json, answer.latest_run_json, answer.uncovered_json);
  return answer.outcome;
end
$function$;
grant execute on function pg_temp.rd(integer, integer, integer) to public;

set local role provena_web;
select pg_temp.mark();
select is(pg_temp.rd(12, 2, 1), 'actor_forbidden', 'a revoked Member cannot read');
select is(pg_temp.rd(11, 2, 1), 'actor_forbidden', 'nor an active Member with another Member''s login');
select is(pg_temp.rd(null, 1, 1), 'actor_forbidden', 'nor a missing Member');
select is(pg_temp.rd(11, 1, 99), 'role_not_found', 'an unknown Role is not found');
select is((select pg_catalog.count(*)::integer from last_read where personas is null and latest is null and uncovered is null), 1,
  'and a refusal carries nothing');
select is(pg_temp.rd(11, 1, 2), 'loaded', 'a per_company Role loads');
select is((select personas::text || '|' || coalesce(latest::text, 'null') || '|' || uncovered::text from last_read), '[]|null|[]',
  'as an empty list');
select is(pg_temp.rd(11, 1, 6), 'loaded', 'and so does a Role with no settings row');
select is((select personas::text from last_read), '[]', 'as an empty list too');
select is(pg_temp.rd(11, 1, 1), 'loaded', 'the Role under test loads');
select is((select pg_catalog.string_agg(entry.value ->> 'label', ',' order by entry.value ->> 'label')
  from last_read, pg_catalog.jsonb_array_elements(personas) as entry (value)),
  'Cards engineers,Ledger engineers,Payments engineers', 'with its three active personas and not the retired one');
select is((select (pg_temp.persona_of(personas, 'Payments engineers')) - 'personaId' - 'versionCreatedAt' from last_read),
  pg_catalog.jsonb_build_object('lockVersion', 1, 'label', 'Payments engineers', 'rationale', 'Engineers at payment companies.',
    'titles', pg_catalog.jsonb_build_array('Payments Engineer'), 'employment', 'current',
    'locations', pg_catalog.jsonb_build_array('London'), 'experienceYearsMin', 3, 'experienceYearsMax', 8,
    'minTenureMonths', 12, 'educationLevel', 'none',
    'sourceCompanies', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1101), 'name', 'Aurora Pay', 'skipped', true),
      pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1102), 'name', 'Brightwell', 'skipped', true)),
    'pastEmployers', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1103), 'name', 'Cobalt Ledger', 'skipped', false)),
    'origin', 'agent', 'versionNumber', 1, 'versionCount', 1, 'held', false, 'heldAt', null,
    'numbers', '{"found": 10, "codePassed": 8, "strong": 3, "maybe": 2, "no": 3, "approved": 1, "rejected": 1}'::jsonb),
  'a persona reads in plain fields with its companies by name, whether each is skipped now, its numbers and its version count');
select is((select (pg_temp.persona_of(personas, 'Ledger engineers') ->> 'versionNumber') || ':' || (pg_temp.persona_of(personas, 'Ledger engineers') ->> 'versionCount')
  || ':' || (pg_temp.persona_of(personas, 'Ledger engineers') ->> 'lockVersion') || ':' || (pg_temp.persona_of(personas, 'Ledger engineers') -> 'titles')::text
  from last_read), '2:2:2:["Senior Ledger Engineer"]', 'a persona with two versions reads its newest and counts both');
select is((select (pg_temp.persona_of(personas, 'Cards engineers') ->> 'held') || ':' || ((pg_temp.persona_of(personas, 'Cards engineers') ->> 'heldAt') is not null)::text
  from last_read), 'true:true', 'a persona a Member holds says so');
select is((select latest - 'runId' - 'createdAt' - 'completedAt' from last_read),
  '{"trigger": "brief_changed", "status": "failed", "failureReason": "prompt_unavailable", "personasWritten": 0, "personasKept": 0, "personasRetired": 0}'::jsonb,
  'the newest run is the last one that failed');
select is((select latest ->> 'runId' from last_read), pg_temp.k('r5')::text, 'by its id');
select is((select uncovered from last_read), pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1104), 'name', 'Delta Rails')),
  'and the uncovered companies are those of the newest completed run');
select is(pg_temp.rd(11, 1, 3), 'loaded', 'another Role loads');
select is((select pg_catalog.string_agg(entry.value ->> 'label', ',' order by entry.value ->> 'label')
  from last_read, pg_catalog.jsonb_array_elements(personas) as entry (value)),
  'Role Three first, again,Role Three second', 'with only its own personas');
select is((select (pg_temp.persona_of(personas, 'Role Three first, again') -> 'sourceCompanies')::text || '|'
  || (pg_temp.persona_of(personas, 'Role Three first, again') -> 'pastEmployers')::text from last_read),
  '[{"name": "Role Three Company", "skipped": false, "targetCompanyId": "' || pg_temp.tid(3101)::text || '"}]|'
  || '[{"name": "Role Three Second", "skipped": false, "targetCompanyId": "' || pg_temp.tid(3102)::text || '"}]',
  'and the companies of its own version');
select is((select latest ->> 'status' || ':' || (latest ->> 'personasWritten') from last_read), 'completed:3', 'its newest run is its own');
select is((select uncovered from last_read), pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(3102), 'name', 'Role Three Second')), 'and so are its uncovered companies');
select ok(pg_temp.same(), 'reading wrote nothing');
reset role;

-- ---------------------------------------------------------------------------
-- Runtime roles
-- ---------------------------------------------------------------------------

set local role provena_web;
select throws_ok($q$select * from private.begin_autonomous_sourcing_persona_run(null, null, null, null, null, null, null)$q$,
  '42501', null, 'the web runtime cannot open a run');
select throws_ok($q$select * from private.complete_autonomous_sourcing_persona_run(null, null, null, null, null, null)$q$,
  '42501', null, 'nor complete one');
select throws_ok($q$select * from private.fail_autonomous_sourcing_persona_run(null, null, null)$q$,
  '42501', null, 'nor fail one');
select throws_ok($q$select * from app.autonomous_sourcing_role_personas$q$, '42501', null,
  'and it cannot read the persona table');
reset role;
set local role provena_worker;
select throws_ok($q$select * from private.load_autonomous_sourcing_role_personas(null, null, null)$q$,
  '42501', null, 'the worker runtime cannot call the read door');
select throws_ok($q$select * from app.autonomous_sourcing_persona_runs$q$, '42501', null,
  'and it cannot read the run table');
select throws_ok($q$select * from private.autonomous_sourcing_role_persona_spec_is_valid('{}'::jsonb, 12)$q$, '42501', null,
  'nor call a helper');
reset role;

-- ---------------------------------------------------------------------------
-- The shared vectors: the spec check never refuses a persona the domain accepts, and refuses the
-- structural refusals of the domain
-- ---------------------------------------------------------------------------

create temporary table role_persona_vectors (v jsonb not null) on commit drop;
grant all on role_persona_vectors to public;
insert into role_persona_vectors values ($role_persona_vectors$
{
  "schemaVersion": 1,
  "rules": {
    "sourceCompaniesMax": 12,
    "personasMax": 15
  },
  "titles": [
    {
      "title": "Software Engineer",
      "expected": null
    },
    {
      "title": "Sr. Software Engineer",
      "expected": null
    },
    {
      "title": "Jr. Data Analyst",
      "expected": null
    },
    {
      "title": "Associate Director, Platform",
      "expected": null
    },
    {
      "title": "Head of Sales & Partnerships",
      "expected": null
    },
    {
      "title": "Mid-Market Account Executive",
      "expected": null
    },
    {
      "title": "VP, Engineering",
      "expected": null
    },
    {
      "title": "Assoc. Director",
      "expected": null
    },
    {
      "title": "Director of Engineering (Payments)",
      "expected": null
    },
    {
      "title": "Product Manager / Growth",
      "expected": null
    },
    {
      "title": "Senior Staff Software Engineer",
      "expected": null
    },
    {
      "title": "U.S. Sales Manager",
      "expected": null
    },
    {
      "title": "Head of Product for Payments Infrastructure",
      "expected": null
    },
    {
      "title": "Ledger Engineer",
      "expected": null
    },
    {
      "title": "Builder Success Manager",
      "expected": null
    },
    {
      "title": "Head of Sales & Partnerships Europe",
      "expected": null
    },
    {
      "title": "Account Executive - Enterprise",
      "expected": null
    },
    {
      "title": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      "expected": null
    },
    {
      "title": "Head of Product for Payments Infrastructure Teams",
      "expected": "title_too_many_words"
    },
    {
      "title": "Head of Sales & Partnerships for Europe Retail",
      "expected": "title_too_many_words"
    },
    {
      "title": "Software Engineer!",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Engineer? Manager",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Engineer; Manager",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Engineering: Payments",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "\"Software Engineer\"",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "“Software Engineer”",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Software Engineer.",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Software Engineer..",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Engineer.Manager",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Engineer. Built payments",
      "expected": "title_sentence_punctuation"
    },
    {
      "title": "Worked on payments",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Working on Payments Infrastructure",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Worked at Stripe",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Worked with APIs",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Experience with Kubernetes",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Experience in Sales",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Experienced in Payments",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Responsible for Payments",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Years of Sales Leadership",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Built Payments Systems",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Led Payments Team",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Engineer who builds payments",
      "expected": "title_verb_phrase"
    },
    {
      "title": "LED Product Engineer",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Product-Led Growth Manager",
      "expected": "title_verb_phrase"
    },
    {
      "title": "Software Engineer 2015",
      "expected": "calendar_year"
    },
    {
      "title": "Graduate Engineer Class of 2019",
      "expected": "calendar_year"
    },
    {
      "title": "Engineer (2020-2024)",
      "expected": "calendar_year"
    },
    {
      "title": "",
      "expected": "title_invalid"
    },
    {
      "title": " Software Engineer",
      "expected": "title_invalid"
    },
    {
      "title": "Software Engineer ",
      "expected": "title_invalid"
    },
    {
      "title": "Software\nEngineer",
      "expected": "title_invalid"
    },
    {
      "title": "Software | Engineer",
      "expected": "title_invalid"
    },
    {
      "title": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      "expected": "title_invalid"
    },
    {
      "title": "Café Manager",
      "expected": "title_invalid"
    }
  ],
  "personas": [
    {
      "name": "a persona inside every limit is accepted as written",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "eight titles are accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": [
            "Software Engineer",
            "Backend Engineer",
            "Platform Engineer",
            "Data Engineer",
            "Payments Engineer",
            "Infrastructure Engineer",
            "Product Engineer",
            "Site Reliability Engineer"
          ],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": [
          "Software Engineer",
          "Backend Engineer",
          "Platform Engineer",
          "Data Engineer",
          "Payments Engineer",
          "Infrastructure Engineer",
          "Product Engineer",
          "Site Reliability Engineer"
        ],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "nine titles are refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": [
            "Software Engineer",
            "Backend Engineer",
            "Platform Engineer",
            "Data Engineer",
            "Payments Engineer",
            "Infrastructure Engineer",
            "Product Engineer",
            "Site Reliability Engineer",
            "Systems Engineer"
          ],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "titles_count",
        "path": "spec.titles"
      }
    },
    {
      "name": "no title is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": [],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "titles_count",
        "path": "spec.titles"
      }
    },
    {
      "name": "twelve current employers are accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": [
            "00000000-0000-4000-8000-000000000001",
            "00000000-0000-4000-8000-000000000002",
            "00000000-0000-4000-8000-000000000003",
            "00000000-0000-4000-8000-000000000004",
            "00000000-0000-4000-8000-000000000005",
            "00000000-0000-4000-8000-000000000006",
            "00000000-0000-4000-8000-000000000007",
            "00000000-0000-4000-8000-000000000008",
            "00000000-0000-4000-8000-000000000009",
            "00000000-0000-4000-8000-000000000010",
            "00000000-0000-4000-8000-000000000011",
            "00000000-0000-4000-8000-000000000012"
          ],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "thirteen current employers are refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": [
            "00000000-0000-4000-8000-000000000001",
            "00000000-0000-4000-8000-000000000002",
            "00000000-0000-4000-8000-000000000003",
            "00000000-0000-4000-8000-000000000004",
            "00000000-0000-4000-8000-000000000005",
            "00000000-0000-4000-8000-000000000006",
            "00000000-0000-4000-8000-000000000007",
            "00000000-0000-4000-8000-000000000008",
            "00000000-0000-4000-8000-000000000009",
            "00000000-0000-4000-8000-000000000010",
            "00000000-0000-4000-8000-000000000011",
            "00000000-0000-4000-8000-000000000012",
            "00000000-0000-4000-8000-000000000013"
          ],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "current_employers_count",
        "path": "spec.currentEmployers"
      }
    },
    {
      "name": "no current employer is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": [],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "current_employers_count",
        "path": "spec.currentEmployers"
      }
    },
    {
      "name": "twelve past employers are accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [
            "00000000-0000-4000-8000-000000000021",
            "00000000-0000-4000-8000-000000000022",
            "00000000-0000-4000-8000-000000000023",
            "00000000-0000-4000-8000-000000000024",
            "00000000-0000-4000-8000-000000000025",
            "00000000-0000-4000-8000-000000000026",
            "00000000-0000-4000-8000-000000000027",
            "00000000-0000-4000-8000-000000000028",
            "00000000-0000-4000-8000-000000000029",
            "00000000-0000-4000-8000-000000000030",
            "00000000-0000-4000-8000-000000000031",
            "00000000-0000-4000-8000-000000000032"
          ],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "thirteen past employers are refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [
            "00000000-0000-4000-8000-000000000021",
            "00000000-0000-4000-8000-000000000022",
            "00000000-0000-4000-8000-000000000023",
            "00000000-0000-4000-8000-000000000024",
            "00000000-0000-4000-8000-000000000025",
            "00000000-0000-4000-8000-000000000026",
            "00000000-0000-4000-8000-000000000027",
            "00000000-0000-4000-8000-000000000028",
            "00000000-0000-4000-8000-000000000029",
            "00000000-0000-4000-8000-000000000030",
            "00000000-0000-4000-8000-000000000031",
            "00000000-0000-4000-8000-000000000032",
            "00000000-0000-4000-8000-000000000033"
          ],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "past_employers_count",
        "path": "spec.pastEmployers"
      }
    },
    {
      "name": "a company may be both a current and a past employer",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": ["00000000-0000-4000-8000-000000000001"],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "five locations are accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London", "Paris", "Berlin", "Madrid", "Dublin"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "six locations are refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": [
            "London",
            "Paris",
            "Berlin",
            "Madrid",
            "Dublin",
            "Rome"
          ],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "locations_count",
        "path": "spec.locations"
      }
    },
    {
      "name": "no location is accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": [],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a location of one hundred characters is accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": [
            "LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL"
          ],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a location of one hundred and one characters is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": [
            "LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL"
          ],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "location_invalid",
        "path": "spec.locations[0]"
      }
    },
    {
      "name": "a location with a pipe is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London", "Paris | France"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "location_invalid",
        "path": "spec.locations[1]"
      }
    },
    {
      "name": "an empty location is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": [""],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "location_invalid",
        "path": "spec.locations[0]"
      }
    },
    {
      "name": "a minimum above the maximum is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 9,
            "max": 4
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "experience_years_invalid",
        "path": "spec.experienceYears"
      }
    },
    {
      "name": "a maximum of fifty-one is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 51
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "experience_years_invalid",
        "path": "spec.experienceYears"
      }
    },
    {
      "name": "a minimum of fifty-one is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 51,
            "max": null
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "experience_years_invalid",
        "path": "spec.experienceYears"
      }
    },
    {
      "name": "a negative minimum is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": -1,
            "max": 5
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "experience_years_invalid",
        "path": "spec.experienceYears"
      }
    },
    {
      "name": "an open maximum is closed by the band",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 4,
            "max": null
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 4,
          "max": 10
        }
      }
    },
    {
      "name": "fifty years is the widest range and the band cuts it",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 0,
            "max": 50
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 10
        }
      }
    },
    {
      "name": "a tenure of zero is accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 0,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a tenure of one hundred and twenty is accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 120,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a tenure of one hundred and twenty-one is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 121,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "min_tenure_invalid",
        "path": "spec.minTenureMonths"
      }
    },
    {
      "name": "a negative tenure is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": -1,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "min_tenure_invalid",
        "path": "spec.minTenureMonths"
      }
    },
    {
      "name": "employment former and a doctorate are accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "former",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "doctorate"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "employment either and a master's degree are accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "either",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "master"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a label of eighty characters is accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a label of eighty-one characters is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "label_invalid",
        "path": "label"
      }
    },
    {
      "name": "an empty label is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "label_invalid",
        "path": "label"
      }
    },
    {
      "name": "a label with a leading space is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": " Payments engineers",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "label_invalid",
        "path": "label"
      }
    },
    {
      "name": "a label over two lines is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments\nengineers",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "label_invalid",
        "path": "label"
      }
    },
    {
      "name": "a rationale of three hundred characters is accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a rationale of three hundred and one characters is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "rationale_invalid",
        "path": "rationale"
      }
    },
    {
      "name": "an empty rationale is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "rationale_invalid",
        "path": "rationale"
      }
    },
    {
      "name": "a rationale over two lines is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers.\nAt payment companies.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "rationale_invalid",
        "path": "rationale"
      }
    },
    {
      "name": "a year in the label is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Class of 2015 engineers",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "calendar_year",
        "path": "label"
      }
    },
    {
      "name": "a year in the rationale is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers who graduated in 2012 or later.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "calendar_year",
        "path": "rationale"
      }
    },
    {
      "name": "a year in a title is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer", "Engineer 2015"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "calendar_year",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "a year in a location is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London", "London 2012"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "calendar_year",
        "path": "spec.locations[1]"
      }
    },
    {
      "name": "titles that differ only in case are duplicates",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer", "software engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "title_duplicate",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "current employers that repeat are refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": [
            "00000000-0000-4000-8000-000000000001",
            "00000000-0000-4000-8000-000000000002",
            "00000000-0000-4000-8000-000000000001"
          ],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "employer_duplicate",
        "path": "spec.currentEmployers[2]"
      }
    },
    {
      "name": "past employers that repeat are refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [
            "00000000-0000-4000-8000-000000000005",
            "00000000-0000-4000-8000-000000000005"
          ],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "employer_duplicate",
        "path": "spec.pastEmployers[1]"
      }
    },
    {
      "name": "locations that differ only in case are duplicates",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London", "Paris", "london"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "location_duplicate",
        "path": "spec.locations[2]"
      }
    },
    {
      "name": "a title with seven words is refused, not trimmed",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": [
            "Software Engineer",
            "Head of Product for Payments Infrastructure Teams"
          ],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "title_too_many_words",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "a title with a period that ends a sentence is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer."],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "title_sentence_punctuation",
        "path": "spec.titles[0]"
      }
    },
    {
      "name": "a title that says what someone did is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer", "Built Payments Systems"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "title_verb_phrase",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "an empty title is refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer", ""],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "title_invalid",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "the first failure wins: the label before everything else",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": [],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "label_invalid",
        "path": "label"
      }
    },
    {
      "name": "the first failure wins: titles before employers",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Built Systems"],
          "currentEmployers": [],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "title_verb_phrase",
        "path": "spec.titles[0]"
      }
    },
    {
      "name": "years inside the band stay as they are",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 5,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 5,
          "max": 8
        }
      }
    },
    {
      "name": "years that overlap the band are cut to the overlap",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 1,
            "max": 15
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 10
        }
      }
    },
    {
      "name": "years wholly above the band get the band's range",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 15,
            "max": 20
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 10
        }
      }
    },
    {
      "name": "years wholly below the band get the band's range",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 0,
            "max": 2
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 10
        }
      }
    },
    {
      "name": "a title above the band is dropped and one with no marker is kept",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Staff Engineer", "Software Engineer", "Senior Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer", "Senior Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "a title below the band is dropped",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Junior Engineer", "Senior Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Senior Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "titles that all lie outside the band leave no title",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Staff Engineer", "Principal Engineer", "VP Engineering"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "no_title_in_band",
        "path": "spec.titles"
      }
    },
    {
      "name": "a wider band keeps what a narrower band drops",
      "band": {
        "levelMin": "junior",
        "levelMax": "lead",
        "yearsMin": 1,
        "yearsMax": 15
      },
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Staff Engineer", "Junior Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 0,
            "max": 20
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Staff Engineer", "Junior Engineer"],
        "experienceYears": {
          "min": 1,
          "max": 15
        }
      }
    }
  ],
  "shapes": [
    {
      "name": "an unknown key in the persona",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        },
        "keywords": ["payments"]
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "keywords"
      }
    },
    {
      "name": "a skills key in the persona",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        },
        "skills": ["go"]
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "skills"
      }
    },
    {
      "name": "a criteria key in the persona",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        },
        "criteria": "worked on payment infrastructure"
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "criteria"
      }
    },
    {
      "name": "a keywords key in the spec",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none",
          "keywords": ["payments"]
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "spec.keywords"
      }
    },
    {
      "name": "a skills key in the spec",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none",
          "skills": ["go"]
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "spec.skills"
      }
    },
    {
      "name": "a criteria key in the spec",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none",
          "criteria": "led a team"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "spec.criteria"
      }
    },
    {
      "name": "an unknown key in the experience years",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8,
            "preferred": 5
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "spec.experienceYears.preferred"
      }
    },
    {
      "name": "an unknown key wins over a wrong type",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": "Software Engineer",
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        },
        "extra": 1
      },
      "expected": {
        "outcome": "refused",
        "reason": "unknown_field",
        "path": "extra"
      }
    },
    {
      "name": "a missing label",
      "value": {
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "label"
      }
    },
    {
      "name": "a missing rationale",
      "value": {
        "label": "Payments engineers at fintechs",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "rationale"
      }
    },
    {
      "name": "a missing spec",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience."
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec"
      }
    },
    {
      "name": "a missing past employers list",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.pastEmployers"
      }
    },
    {
      "name": "a missing education level",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.educationLevel"
      }
    },
    {
      "name": "a titles string instead of a list",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": "Software Engineer",
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.titles"
      }
    },
    {
      "name": "a title that is not a string",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer", 7],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "schema version one",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 1,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.schemaVersion"
      }
    },
    {
      "name": "an unknown employment",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "past",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.employment"
      }
    },
    {
      "name": "an unknown education level",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "phd"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.educationLevel"
      }
    },
    {
      "name": "a current employer that is not a uuid",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["stripe"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.currentEmployers[0]"
      }
    },
    {
      "name": "a past employer that is not a uuid",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": ["00000000-0000-4000-8000-000000000001", "adyen"],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.pastEmployers[1]"
      }
    },
    {
      "name": "a maximum left out instead of null",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.experienceYears.max"
      }
    },
    {
      "name": "a minimum that is a string",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": "3",
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.experienceYears.min"
      }
    },
    {
      "name": "a fractional minimum",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 2.5,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.experienceYears.min"
      }
    },
    {
      "name": "a fractional tenure",
      "value": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 6.5,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "spec.minTenureMonths"
      }
    },
    {
      "name": "a persona that is null",
      "value": null,
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "persona"
      }
    },
    {
      "name": "a persona that is a list",
      "value": [],
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "persona"
      }
    },
    {
      "name": "a label that is a number",
      "value": {
        "label": 5,
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "shape_invalid",
        "path": "label"
      }
    }
  ],
  "screens": [
    {
      "name": "a clean persona passes the screen",
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "accepted",
        "titles": ["Software Engineer"],
        "experienceYears": {
          "min": 3,
          "max": 8
        }
      }
    },
    {
      "name": "an age term in a title",
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer", "Young Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "protected_attribute",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "a gender term in a title",
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Salesman Manager", "Sales Guy"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "protected_attribute",
        "path": "spec.titles[1]"
      }
    },
    {
      "name": "a gender term in a location",
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London", "Female founders hub"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "protected_attribute",
        "path": "spec.locations[1]"
      }
    },
    {
      "name": "a generation term in the label",
      "persona": {
        "label": "Digital natives who write code",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "protected_attribute",
        "path": "label"
      }
    },
    {
      "name": "an age term in the rationale",
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "A young team player with fresh ideas.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "protected_attribute",
        "path": "rationale"
      }
    },
    {
      "name": "an age bound in the rationale",
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers aged 28 or under.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "protected_attribute",
        "path": "rationale"
      }
    },
    {
      "name": "a screened title is refused even when the band clamp would drop it",
      "persona": {
        "label": "Payments engineers at fintechs",
        "rationale": "Engineers at payment companies with the right level of experience.",
        "spec": {
          "schemaVersion": 2,
          "titles": ["Software Engineer", "Young Staff Engineer"],
          "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
          "employment": "current",
          "pastEmployers": [],
          "locations": ["London"],
          "experienceYears": {
            "min": 3,
            "max": 8
          },
          "minTenureMonths": 12,
          "educationLevel": "none"
        }
      },
      "expected": {
        "outcome": "refused",
        "reason": "protected_attribute",
        "path": "spec.titles[1]"
      }
    }
  ],
  "sets": [
    {
      "name": "a valid set",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000003",
        "00000000-0000-4000-8000-000000000004"
      ],
      "personas": [
        {
          "label": "Payments engineers",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "Platform engineers",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Platform Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000002"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "Data engineers",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Data Engineer"],
            "currentEmployers": [
              "00000000-0000-4000-8000-000000000001",
              "00000000-0000-4000-8000-000000000003"
            ],
            "employment": "current",
            "pastEmployers": ["00000000-0000-4000-8000-000000000002"],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "accepted"
      }
    },
    {
      "name": "a set of no persona",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": ["00000000-0000-4000-8000-000000000001"],
      "personas": [],
      "expected": {
        "outcome": "refused",
        "reason": "persona_count",
        "path": "personas"
      }
    },
    {
      "name": "fifteen personas are accepted",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": ["00000000-0000-4000-8000-000000000001"],
      "personas": [
        {
          "label": "Persona 00",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 0,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 01",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 1,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 02",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 2,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 03",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 3,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 04",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 4,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 05",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 5,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 06",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 6,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 07",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 7,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 08",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 8,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 09",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 9,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 10",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 10,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 11",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 11,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 12",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 13",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 13,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 14",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 14,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "accepted"
      }
    },
    {
      "name": "sixteen personas are refused",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": ["00000000-0000-4000-8000-000000000001"],
      "personas": [
        {
          "label": "Persona 00",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 0,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 01",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 1,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 02",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 2,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 03",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 3,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 04",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 4,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 05",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 5,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 06",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 6,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 07",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 7,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 08",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 8,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 09",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 9,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 10",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 10,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 11",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 11,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 12",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 13",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 13,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 14",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 14,
            "educationLevel": "none"
          }
        },
        {
          "label": "Persona 15",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 15,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "refused",
        "reason": "persona_count",
        "path": "personas"
      }
    },
    {
      "name": "labels that differ only in case are duplicates",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002"
      ],
      "personas": [
        {
          "label": "Payments engineers",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "PAYMENTS ENGINEERS",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Platform Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "refused",
        "reason": "label_duplicate",
        "path": "personas[1].label"
      }
    },
    {
      "name": "equal specs written in another order and case are duplicates",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002"
      ],
      "personas": [
        {
          "label": "First",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer", "Backend Engineer"],
            "currentEmployers": [
              "00000000-0000-4000-8000-000000000001",
              "00000000-0000-4000-8000-000000000002"
            ],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London", "Paris"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "Second",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["backend engineer", "SOFTWARE ENGINEER"],
            "currentEmployers": [
              "00000000-0000-4000-8000-000000000002",
              "00000000-0000-4000-8000-000000000001"
            ],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["paris", "LONDON"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "refused",
        "reason": "spec_duplicate",
        "path": "personas[1]"
      }
    },
    {
      "name": "specs that differ in employment are not duplicates",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": ["00000000-0000-4000-8000-000000000001"],
      "personas": [
        {
          "label": "Current",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "Former",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "former",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "accepted"
      }
    },
    {
      "name": "a current employer that was not offered",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": ["00000000-0000-4000-8000-000000000001"],
      "personas": [
        {
          "label": "First",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "Second",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Data Engineer"],
            "currentEmployers": [
              "00000000-0000-4000-8000-000000000001",
              "00000000-0000-4000-8000-000000000009"
            ],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "refused",
        "reason": "employer_not_offered",
        "path": "personas[1].spec.currentEmployers[1]"
      }
    },
    {
      "name": "a past employer that was not offered",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": ["00000000-0000-4000-8000-000000000001"],
      "personas": [
        {
          "label": "First",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": ["00000000-0000-4000-8000-000000000007"],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "refused",
        "reason": "employer_not_offered",
        "path": "personas[0].spec.pastEmployers[0]"
      }
    },
    {
      "name": "an employer that was not offered wins over a duplicate label",
      "band": {
        "levelMin": "mid",
        "levelMax": "senior",
        "yearsMin": 3,
        "yearsMax": 10
      },
      "targetCompanyIds": ["00000000-0000-4000-8000-000000000001"],
      "personas": [
        {
          "label": "Same",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "same",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000009"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": {
        "outcome": "refused",
        "reason": "employer_not_offered",
        "path": "personas[1].spec.currentEmployers[0]"
      }
    }
  ],
  "coverage": [
    {
      "name": "every offered company is covered",
      "offered": [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002"
      ],
      "personas": [
        {
          "label": "A",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        },
        {
          "label": "B",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000002"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": []
    },
    {
      "name": "one offered company is not covered",
      "offered": [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000003"
      ],
      "personas": [
        {
          "label": "A",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": [
              "00000000-0000-4000-8000-000000000001",
              "00000000-0000-4000-8000-000000000003"
            ],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": ["00000000-0000-4000-8000-000000000002"]
    },
    {
      "name": "a company named only as a past employer stays uncovered",
      "offered": [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002"
      ],
      "personas": [
        {
          "label": "A",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": ["00000000-0000-4000-8000-000000000002"],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": ["00000000-0000-4000-8000-000000000002"]
    },
    {
      "name": "repeated offered ids are reported once, in the order offered",
      "offered": [
        "00000000-0000-4000-8000-000000000003",
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000003",
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000001"
      ],
      "personas": [
        {
          "label": "A",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": ["00000000-0000-4000-8000-000000000001"],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": [
        "00000000-0000-4000-8000-000000000003",
        "00000000-0000-4000-8000-000000000002"
      ]
    },
    {
      "name": "no persona leaves every offered company uncovered",
      "offered": [
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000001"
      ],
      "personas": [],
      "expected": [
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000001"
      ]
    },
    {
      "name": "a persona's company that was not offered is ignored",
      "offered": ["00000000-0000-4000-8000-000000000001"],
      "personas": [
        {
          "label": "A",
          "rationale": "Engineers at payment companies with the right level of experience.",
          "spec": {
            "schemaVersion": 2,
            "titles": ["Software Engineer"],
            "currentEmployers": [
              "00000000-0000-4000-8000-000000000001",
              "00000000-0000-4000-8000-000000000008"
            ],
            "employment": "current",
            "pastEmployers": [],
            "locations": ["London"],
            "experienceYears": {
              "min": 3,
              "max": 8
            },
            "minTenureMonths": 12,
            "educationLevel": "none"
          }
        }
      ],
      "expected": []
    }
  ]
}
$role_persona_vectors$::jsonb);
grant select on role_persona_vectors to provena_migrator;

-- Every vector with a spec: the personas and screens carry it under persona, the shapes under value.
create temporary table role_persona_vector_specs on commit drop as
select vector.section, vector.name, vector.spec, vector.expected ->> 'outcome' as outcome,
  vector.expected ->> 'reason' as reason, vector.expected ->> 'path' as path,
  (select (role_persona_vectors.v -> 'rules' ->> 'sourceCompaniesMax')::integer from role_persona_vectors) as employers_max
from (
  select 'personas' as section, entry.value ->> 'name' as name, entry.value -> 'persona' -> 'spec' as spec, entry.value -> 'expected' as expected
  from role_persona_vectors, pg_catalog.jsonb_array_elements(v -> 'personas') as entry (value)
  union all
  select 'screens', entry.value ->> 'name', entry.value -> 'persona' -> 'spec', entry.value -> 'expected'
  from role_persona_vectors, pg_catalog.jsonb_array_elements(v -> 'screens') as entry (value)
  union all
  select 'shapes', entry.value ->> 'name', case when pg_catalog.jsonb_typeof(entry.value -> 'value') = 'object'
      then entry.value -> 'value' -> 'spec' end, entry.value -> 'expected'
  from role_persona_vectors, pg_catalog.jsonb_array_elements(v -> 'shapes') as entry (value)
) as vector;
grant select on role_persona_vector_specs to provena_migrator;

select is((select pg_catalog.jsonb_array_length(v -> 'personas') + pg_catalog.jsonb_array_length(v -> 'shapes')
    + pg_catalog.jsonb_array_length(v -> 'screens') from role_persona_vectors),
  95, 'there are 95 shared role persona vectors');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from role_persona_vector_specs as vector
  where vector.outcome = 'accepted'), 24, 'the vectors hold 24 personas the domain accepts');
select is((select pg_catalog.count(*)::integer from role_persona_vector_specs as vector
  where vector.outcome = 'accepted'
    and not private.autonomous_sourcing_role_persona_spec_is_valid(vector.spec, vector.employers_max)), 0,
  'the SQL check accepts every one of them');
select is((select pg_catalog.count(*)::integer
  from role_persona_vectors, pg_catalog.jsonb_array_elements(v -> 'personas') as entry (value)
  where entry.value -> 'expected' ->> 'outcome' = 'accepted'
    and not (private.autonomous_sourcing_role_persona_line_is_valid(entry.value -> 'persona' ->> 'label', 80)
      and private.autonomous_sourcing_role_persona_line_is_valid(entry.value -> 'persona' ->> 'rationale', 300))), 0,
  'and the SQL line check accepts every label and rationale of them');
select is((select pg_catalog.count(*)::integer from role_persona_vector_specs as vector
  where vector.outcome = 'refused' and vector.path like 'spec%'
    and vector.reason in ('unknown_field', 'shape_invalid', 'titles_count', 'current_employers_count',
      'past_employers_count', 'employer_duplicate', 'locations_count', 'experience_years_invalid', 'min_tenure_invalid')),
  32, 'the vectors hold 32 refusals of the structure and the ranges');
select is((select pg_catalog.count(*)::integer from role_persona_vector_specs as vector
  where vector.outcome = 'refused' and vector.path like 'spec%'
    and vector.reason in ('unknown_field', 'shape_invalid', 'titles_count', 'current_employers_count',
      'past_employers_count', 'employer_duplicate', 'locations_count', 'experience_years_invalid', 'min_tenure_invalid')
    and private.autonomous_sourcing_role_persona_spec_is_valid(vector.spec, vector.employers_max)), 0,
  'the SQL check refuses every one of them');
select is((select pg_catalog.count(*)::integer
  from role_persona_vectors,
    pg_catalog.jsonb_array_elements(v -> 'sets') as set_entry (value),
    pg_catalog.jsonb_array_elements(set_entry.value -> 'personas') as persona_entry (value)
  where not private.autonomous_sourcing_role_persona_spec_is_valid(persona_entry.value -> 'spec', 50)), 0,
  'the SQL check accepts every persona of the set vectors at the column ceiling');
select is((select pg_catalog.count(*)::integer
  from role_persona_vectors,
    pg_catalog.jsonb_array_elements(v -> 'coverage') as coverage_entry (value),
    pg_catalog.jsonb_array_elements(coverage_entry.value -> 'personas') as persona_entry (value)
  where not private.autonomous_sourcing_role_persona_spec_is_valid(persona_entry.value -> 'spec', 50)), 0,
  'and every persona of the coverage vectors');
reset role;

select * from finish();
rollback;
