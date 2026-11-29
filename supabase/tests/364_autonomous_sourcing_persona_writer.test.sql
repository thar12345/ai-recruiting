-- PRO-784. The Role persona writer: the prompt row of its capability, the attempt columns of the
-- store's run table, and seven worker doors that queue a run, claim it, reserve and settle the call
-- against the round's cap and the Role's monthly cap, refuse or repair an answer once, and hand the
-- answer to the store's completion door.
begin;
select plan(191);

create temporary table writer_objects (signature text primary key, runtime_role text) on commit drop;
insert into writer_objects (signature, runtime_role) values
  ('private.autonomous_sourcing_persona_writer_reserve_micro_usd()', null),
  ('private.autonomous_sourcing_persona_writer_refusals_are_valid(jsonb)', null),
  ('private.lock_autonomous_sourcing_persona_writing(uuid)', null),
  ('private.charge_autonomous_sourcing_persona_writing(uuid, bigint)', null),
  ('private.interrupt_autonomous_sourcing_persona_writing(uuid)', null),
  ('private.finish_autonomous_sourcing_persona_writing(uuid, text, text)', null),
  ('private.autonomous_sourcing_role_inflight_micro_usd(uuid)', null),
  ('private.autonomous_sourcing_cycle_spend(uuid)', null),
  ('private.request_autonomous_sourcing_persona_writing(uuid, uuid, text, uuid, uuid, uuid, uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_persona_writing(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_persona_writing_attempt(uuid, uuid)', 'provena_worker'),
  ('private.record_autonomous_sourcing_persona_writing_attempt(uuid, uuid, text, text, jsonb, jsonb, integer, integer, bigint, text)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_persona_writing(uuid, uuid, uuid, jsonb, jsonb, uuid[], uuid[], integer, integer, bigint, text)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_persona_writing(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_persona_writing(uuid)', 'provena_worker');
grant select on writer_objects to public;

-- The runner is not the owner of the private functions: calls to them go through the owner helpers.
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
grant execute on function pg_temp.q(text), pg_temp.x(text) to public;
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

-- Objects, ledger, prompt row and grants.
select is((select pg_catalog.count(*)::integer from writer_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  15, 'the seven doors, the six new helpers and the two replaced spend helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129133957'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from writer_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the seven doors run only as the worker and every helper as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join writer_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[]
      or (not proc_row.prosecdef
        and proc_row.proname not like 'autonomous_sourcing_persona_writer_%'))), 0,
  'every object has an empty search path and only the two immutable helpers are not security definer');
select is((select pg_catalog.string_agg(proc_row.proname, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('request_autonomous_sourcing_persona_writing',
      'claim_autonomous_sourcing_persona_writing', 'begin_autonomous_sourcing_persona_writing_attempt',
      'record_autonomous_sourcing_persona_writing_attempt', 'complete_autonomous_sourcing_persona_writing',
      'fail_autonomous_sourcing_persona_writing', 'dead_letter_autonomous_sourcing_persona_writing',
      'lock_autonomous_sourcing_persona_writing')
    and (pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') > 0
      or pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'lock_autonomous_sourcing_persona_writing') > 0)),
  'begin_autonomous_sourcing_persona_writing_attempt,claim_autonomous_sourcing_persona_writing,complete_autonomous_sourcing_persona_writing,dead_letter_autonomous_sourcing_persona_writing,fail_autonomous_sourcing_persona_writing,lock_autonomous_sourcing_persona_writing,record_autonomous_sourcing_persona_writing_attempt,request_autonomous_sourcing_persona_writing',
  'every door takes the locks in the one order, through the lock helper or the Company for share first');
select is(pg_temp.q($q$select private.autonomous_sourcing_persona_writer_reserve_micro_usd()::text$q$), '400000',
  'one attempt holds 400,000 millionths of a dollar');

-- The prompt row: seeded inactive with the reviewed id, model, effort and hashes.
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_role_personas'), 1,
  'the capability has one prompt version');
select is((select prompt_row.id::text || ':' || prompt_row.version_number::text || ':' || prompt_row.provider
    || ':' || prompt_row.model_default || ':' || prompt_row.reasoning_effort
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_role_personas'),
  'ac000000-0000-4000-8000-000000000001:1:openai:gpt-6-sol:medium',
  'it is version 1 on the judge''s model at medium effort with the reviewed id');
select is((select (prompt_row.activated_at is null and prompt_row.retired_at is null)
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_role_personas'),
  true, 'it is seeded inactive');
select is((select prompt_row.schema_hash = pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_role_personas'),
  true, 'its schema hash is the hash of its stored schema');
select is((select prompt_row.output_schema_json -> 'required'
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_role_personas'),
  '["keep", "personas"]'::jsonb, 'its schema has exactly the two keys of the answer');
select is((select (prompt_row.output_schema_json #>> '{properties,personas,items,properties,spec,additionalProperties}')
    || ':' || (prompt_row.output_schema_json #>> '{properties,personas,items,properties,spec,required}')
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_role_personas'),
  'false:["titles", "currentEmployers", "employment", "pastEmployers", "locations", "experienceYears", "minTenureMonths", "educationLevel"]',
  'its spec has the eight objective fields and no other key');
select is((select pg_catalog.strpos(prompt_row.prompt_template, 'untrustedRequest') > 0
    and pg_catalog.strpos(prompt_row.prompt_template, 'never a field') > 0
    and pg_catalog.strpos(prompt_row.prompt_template, 'Never mention age, generation, gender') > 0
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_role_personas'),
  true, 'its template names the one untrusted key, forbids a subjective field and an age or gender term');
select throws_ok($q$insert into app.ai_prompt_versions (id, capability, version_number, provider,
    model_default, prompt_template, output_schema_json, schema_hash)
  select pg_catalog.gen_random_uuid(), prompt_row.capability, 1, prompt_row.provider,
    prompt_row.model_default, 'x', prompt_row.output_schema_json, prompt_row.schema_hash
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_role_personas'$q$,
  '23505', null, 'a second version 1 of the capability is refused');
reset role;

-- The run table's new columns, checks and the failure list.
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and attribute_row.attnum > 21 and not attribute_row.attisdropped),
  'job_run_id:uuid:false,attempt_count:smallint:true,current_ai_run_id:uuid:false,prompt_version_id:uuid:false,inputs_json:jsonb:false,refusals_json:jsonb:false',
  'the run table has the six attempt columns');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.convalidated::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and constraint_row.conname in ('autonomous_sourcing_persona_runs_job_run_fkey',
      'autonomous_sourcing_persona_runs_job_run_key', 'autonomous_sourcing_persona_runs_current_ai_run_fkey',
      'autonomous_sourcing_persona_runs_current_ai_run_key', 'autonomous_sourcing_persona_runs_prompt_fkey',
      'autonomous_sourcing_persona_runs_attempts_check', 'autonomous_sourcing_persona_runs_attempt_pins_check',
      'autonomous_sourcing_persona_runs_writer_cycle_check', 'autonomous_sourcing_persona_runs_inputs_size_check',
      'autonomous_sourcing_persona_runs_refusals_check')),
  'autonomous_sourcing_persona_runs_attempt_pins_check:true,autonomous_sourcing_persona_runs_attempts_check:true,autonomous_sourcing_persona_runs_current_ai_run_fkey:true,autonomous_sourcing_persona_runs_current_ai_run_key:true,autonomous_sourcing_persona_runs_inputs_size_check:true,autonomous_sourcing_persona_runs_job_run_fkey:true,autonomous_sourcing_persona_runs_job_run_key:true,autonomous_sourcing_persona_runs_prompt_fkey:true,autonomous_sourcing_persona_runs_refusals_check:true,autonomous_sourcing_persona_runs_writer_cycle_check:true',
  'the ten new constraints exist, named and validated');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and constraint_row.conname in ('autonomous_sourcing_persona_runs_job_run_fkey',
      'autonomous_sourcing_persona_runs_current_ai_run_fkey', 'autonomous_sourcing_persona_runs_prompt_fkey')
    and constraint_row.confdeltype = 'r'), 3, 'the three new foreign keys restrict deletes');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%cycle_ended%completion_refused%'
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
    and constraint_row.conname = 'autonomous_sourcing_persona_runs_failure_reason_check'),
  true, 'the failure list now names cycle_ended and completion_refused');
select is((select constraint_row.convalidated from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.job_runs'::pg_catalog.regclass
    and constraint_row.conname = 'job_runs_autonomous_sourcing_persona_writing_shape_check'),
  true, 'the job run shape check of the writer is validated');
select is(pg_temp.q($q$select private.autonomous_sourcing_persona_writer_refusals_are_valid(
  '[{"reason": "output_invalid", "path": "personas[0].spec.skills"}, {"reason": "persona_ref_held", "path": "keep[1]"}]'::jsonb)::text$q$),
  'true', 'a list of reasons and places is a valid refusal list');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from (values
  ('[]'::jsonb), ('{}'::jsonb), ('"x"'::jsonb), ('null'::jsonb),
  ('[{"reason": "x"}]'::jsonb), ('[{"reason": "x", "path": "a", "text": "b"}]'::jsonb),
  ('[{"reason": "Bad", "path": "a"}]'::jsonb), ('[{"reason": "x", "path": "a b"}]'::jsonb),
  ('[{"reason": "x", "path": ""}]'::jsonb), ('[{"reason": 1, "path": "a"}]'::jsonb),
  ('["x"]'::jsonb)) as bad(value)
  where private.autonomous_sourcing_persona_writer_refusals_are_valid(bad.value)$q$), '0',
  'an empty list, a wrong type, a missing or extra key, text in a path and a bad reason are refused');
select is(pg_temp.q($q$select private.autonomous_sourcing_persona_writer_refusals_are_valid(
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason', 'output_invalid', 'path', 'a'))
   from pg_catalog.generate_series(1, 50)))::text$q$), 'true', 'fifty refusals are valid');
select is(pg_temp.q($q$select private.autonomous_sourcing_persona_writer_refusals_are_valid(
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason', 'output_invalid', 'path', 'a'))
   from pg_catalog.generate_series(1, 51)))::text$q$), 'false', 'fifty-one are not');

-- Fixture. Every row is synthetic and the test rolls it back.
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036401');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000364' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;


set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036401', 'pw-active@example.test', 'Active Member', 'active');
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Writer Alpha', 'pw-alpha', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'pw-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- Role p_n of Company 21 with an approved Role Brain and a switch that is on.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Writer Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'pw-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode) values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), p_mode);
end
$function$;
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');

create function pg_temp.mk_brief(p_role integer, p_number integer) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (pg_temp.tid(p_role * 100 + 70 + p_number), pg_temp.tid(p_role * 100), 'role_brain',
    pg_temp.tid(p_role * 100 + 1), pg_temp.tid(51), 1, 1,
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_role * 100), 'companyId', pg_temp.tid(21),
        'title', 'Writer Role ' || p_role::text),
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
    pg_catalog.md5('pw-brief-' || p_role::text || '-' || p_number::text)
      || pg_catalog.md5('pw-brief-x-' || p_role::text || '-' || p_number::text));
end
$function$;
-- A cycle written by hand: its job run first, then the cycle policy version 1 governs. p_status says
-- whether it is open.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_mode text, p_status text)
returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id)
  values (pg_temp.tid(p_role * 100 + 50 + p_number), 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_temp.tid(p_role * 100 + 10 + p_number), 'pending', 1,
    'pw-cycle-' || p_role::text || '-' || p_number::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, persona_mode, brief_id,
    learnings_version_id)
  values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, p_status,
    'manual', 'a5000000-0000-4000-8000-000000000001', pg_temp.tid(p_role * 100 + 1),
    pg_temp.tid(p_role * 100 + 50 + p_number),
    case when p_status in ('completed', 'failed') then pg_catalog.now() end, p_mode,
    case when p_mode = 'role_personas' then pg_temp.tid(p_role * 100 + 70 + 1) end,
    case when p_mode = 'role_personas' then pg_temp.tid(180) end);
end
$function$;

insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count) values
  (pg_temp.tid(180), pg_temp.tid(100), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
   pg_temp.tid(11), 1);
insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal,
  stable_key, display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(181), pg_temp.tid(100), pg_temp.tid(180), 0, 'agent-1', 'Prefers payments over lending', 'agent', null);
insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
values (pg_temp.tid(100), pg_temp.tid(180), 1);
select pg_temp.mk_brief(1, 1);
select pg_temp.mk_cycle(1, 1, 'role_personas', 'completed');
select pg_temp.mk_cycle(1, 2, 'role_personas', 'planning');
select pg_temp.mk_cycle(2, 1, 'per_company', 'planning');

insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  provider_company_id, excluded, removed_at, removed_by_member_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay', 'aurora.example.test', 'recommended', 'pending_lookup', 'prov-1101', false, null, null),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell', 'brightwell.example.test', 'recommended', 'queued', 'prov-1102', false, null, null),
  (pg_temp.tid(1103), pg_temp.tid(100), 'Cobalt Ledger', null, 'recommended', 'searching', 'prov-1103', false, null, null),
  (pg_temp.tid(1104), pg_temp.tid(100), 'Delta Rails', null, 'recommended', 'exhausted', 'prov-1104', false, null, null),
  (pg_temp.tid(1105), pg_temp.tid(100), 'Echo Bank', null, 'recommended', 'pending_lookup', null, false, null, null);
insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id, source_group, reason, ordinal) values
  (pg_temp.tid(100), pg_temp.tid(1101), 'recommended', 'Strong payments team', 1),
  (pg_temp.tid(100), pg_temp.tid(1102), 'recommended', 'Fast growing payments team', 2),
  (pg_temp.tid(100), pg_temp.tid(1103), 'recommended', 'Ledger engineers', 3),
  (pg_temp.tid(100), pg_temp.tid(1104), 'recommended', 'Rails engineers', 4),
  (pg_temp.tid(100), pg_temp.tid(1105), 'recommended', 'Bank engineers', 5);

-- A persona spec of Role 1 naming the target companies 1100 + n.
create function pg_temp.spec(p_current integer[] default array[1], p_title text default 'Payments Engineer')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 2,
    'titles', pg_catalog.jsonb_build_array(p_title),
    'currentEmployers', coalesce((select pg_catalog.jsonb_agg(pg_temp.tid(1100 + listed.n) order by listed.ordinality)
      from pg_catalog.unnest(p_current) with ordinality as listed (n, ordinality)), '[]'::jsonb),
    'employment', 'current',
    'pastEmployers', '[]'::jsonb,
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
    'minTenureMonths', 12,
    'educationLevel', 'none')
$function$;
create function pg_temp.wr(p_persona uuid, p_label text, p_spec jsonb)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('personaId', p_persona, 'label', p_label,
    'rationale', 'Engineers at payment companies.', 'spec', p_spec)
$function$;
grant execute on function pg_temp.spec(integer[], text), pg_temp.wr(uuid, text, jsonb) to public;

-- Three personas of Role 1 written through the store's own doors: Held (a Member holds it) and two
-- the writer owns, Alpha and Beta.
select pg_catalog.count(*) from private.begin_autonomous_sourcing_persona_run(
  pg_temp.tid(100), pg_temp.tid(9001), 'first', null, pg_temp.tid(171), null, pg_catalog.gen_random_uuid());
insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
  input_manifest_json, completed_at)
select pg_temp.tid(9101), 'autonomous_sourcing_role_personas', 'ac000000-0000-4000-8000-000000000001',
  'openai', 'fixture-model', 'succeeded', 'pw-setup-ai',
  pg_catalog.jsonb_build_object('personaRunId', run_row.id), pg_catalog.now()
from app.autonomous_sourcing_persona_runs as run_row where run_row.request_key = pg_temp.tid(9001);
select pg_catalog.count(*) from private.complete_autonomous_sourcing_persona_run(
  (select run_row.id from app.autonomous_sourcing_persona_runs as run_row where run_row.request_key = pg_temp.tid(9001)),
  pg_temp.tid(9101),
  pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Held payments leads', pg_temp.spec(array[1], 'Lead Payments Engineer')),
    pg_temp.wr(null, 'Alpha engineers', pg_temp.spec(array[2, 3], 'Payments Engineer')),
    pg_temp.wr(null, 'Beta engineers', pg_temp.spec(array[4], 'Ledger Engineer'))),
  array[]::uuid[], array[pg_temp.tid(1105)], pg_catalog.gen_random_uuid());
update app.autonomous_sourcing_role_personas as persona_row set
  held_by_member_id = pg_temp.tid(11), held_at = pg_catalog.now()
where persona_row.id = (select version_row.persona_id
  from app.autonomous_sourcing_role_persona_versions as version_row where version_row.label = 'Held payments leads');
reset role;

-- The ids of the three personas, by the label of their first version.
create function pg_temp.pid(p_label text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select version_row.persona_id::text
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.label = %L and version_row.version_number = 1$q$, p_label))::uuid
$function$;
grant execute on function pg_temp.pid(text) to public;

-- A snapshot of what the store holds, so a refusal can prove it left the personas as they were.
create function pg_temp.personas() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws(',',
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_personas where status = 'active'),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_versions),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_companies),
    (select pg_catalog.count(*) from app.autonomous_sourcing_persona_run_uncovered_companies),
    (select pg_catalog.string_agg(current_version_id::text, ';' order by id) from app.autonomous_sourcing_role_personas))$q$)
$function$;
grant execute on function pg_temp.personas() to public;

-- The door callers. The current run, its token and its attempt are kept in one row.
create temporary table cur (run_id uuid, token uuid, ai_run_id uuid, attempt integer, repair jsonb,
  inputs jsonb, role_id uuid) on commit drop;
grant all on cur to public;
insert into cur values (null, null, null, null, null, null, null);
create function pg_temp.req(p_key integer, p_cycle integer default 2, p_role integer default 1,
  p_brief integer default 1, p_trigger text default 'first') returns text language plpgsql as $function$
declare answer record;
begin
  select * into answer from private.request_autonomous_sourcing_persona_writing(
    pg_temp.tid(p_role * 100), pg_temp.tid(8000 + p_key), p_trigger,
    case when p_cycle = 0 then null else pg_temp.tid(p_role * 100 + 10 + p_cycle) end,
    pg_temp.tid(p_role * 100 + 70 + p_brief), null, pg_catalog.gen_random_uuid());
  if answer.run_id is not null then
    update cur set run_id = answer.run_id;
  end if;
  return answer.outcome || ':' || coalesce(answer.run_status, '-') || ':' || coalesce(answer.failure_reason, '-');
end
$function$;
create function pg_temp.cl() returns text language plpgsql as $function$
declare answer record;
begin
  select * into answer from private.claim_autonomous_sourcing_persona_writing((select run_id from cur));
  if answer.outcome = 'claimed' then update cur set token = answer.claim_token, role_id = answer.role_id; end if;
  return answer.outcome || ':' || coalesce(answer.attempt_count::text, '-');
end
$function$;
create function pg_temp.bg(p_token uuid default null) returns text language plpgsql as $function$
declare answer record;
begin
  select * into answer from private.begin_autonomous_sourcing_persona_writing_attempt(
    (select run_id from cur), coalesce(p_token, (select token from cur)));
  if answer.outcome = 'admitted' then
    update cur set ai_run_id = answer.ai_run_id, attempt = answer.attempt_number,
      repair = answer.repair_json, inputs = answer.inputs_json;
  end if;
  return answer.outcome || ':' || coalesce(answer.attempt_number::text, '-');
end
$function$;
create function pg_temp.rec(p_outcome text, p_code text, p_answer jsonb, p_refusals jsonb,
  p_cost bigint default null, p_status text default 'unknown') returns text language sql as $function$
  select answer.outcome || ':' || coalesce(answer.error_code, '-')
  from private.record_autonomous_sourcing_persona_writing_attempt((select run_id from cur),
    (select ai_run_id from cur), p_outcome, p_code, p_answer, p_refusals, 1000, 500, p_cost, p_status) as answer
$function$;
create function pg_temp.cp(p_writes jsonb, p_retired uuid[] default array[]::uuid[],
  p_uncovered uuid[] default array[]::uuid[], p_token uuid default null, p_cost bigint default 90000,
  p_status text default 'calculated') returns text language sql as $function$
  select answer.outcome || ':' || coalesce(answer.personas_written::text, '-') || ':'
    || coalesce(answer.personas_kept::text, '-') || ':' || coalesce(answer.personas_retired::text, '-')
  from private.complete_autonomous_sourcing_persona_writing((select run_id from cur),
    coalesce(p_token, (select token from cur)), (select ai_run_id from cur),
    '{"keep": [], "personas": []}'::jsonb, p_writes, p_retired, p_uncovered, 1000, 500, p_cost, p_status) as answer
$function$;
create function pg_temp.fl(p_reason text, p_token uuid default null) returns text language sql as $function$
  select answer.outcome from private.fail_autonomous_sourcing_persona_writing((select run_id from cur),
    coalesce(p_token, (select token from cur)), p_reason) as answer
$function$;
create function pg_temp.dl() returns text language sql as $function$
  select answer.outcome from private.dead_letter_autonomous_sourcing_persona_writing((select run_id from cur)) as answer
$function$;
-- What the run holds: its status, failure reason, attempts and cost, and its cycle's cost.
create function pg_temp.run() returns text language sql as $function$
  select pg_temp.q($q$select run_row.status || ':' || coalesce(run_row.failure_reason, '-') || ':'
    || run_row.attempt_count::text || ':' || run_row.ai_cost_micro_usd::text || ':' || cycle_row.cost_micro_usd::text
    from app.autonomous_sourcing_persona_runs as run_row
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = run_row.cycle_id
    where run_row.id = (select run_id from pg_temp.cur)$q$)
$function$;
create function pg_temp.job() returns text language sql as $function$
  select pg_temp.q($q$select job_row.status::text || ':' || (job_row.claim_token is not null)::text || ':'
    || coalesce(job_row.error_code, '-')
    from app.job_runs as job_row join app.autonomous_sourcing_persona_runs as run_row on run_row.job_run_id = job_row.id
    where run_row.id = (select run_id from pg_temp.cur)$q$)
$function$;
create function pg_temp.ai() returns text language sql as $function$
  select pg_temp.q($q$select ai_row.status::text || ':' || coalesce(ai_row.error_code, '-')
    from app.ai_runs as ai_row where ai_row.id = (select ai_run_id from pg_temp.cur)$q$)
$function$;
create function pg_temp.ai_runs() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_runs
    where capability = 'autonomous_sourcing_role_personas' and idempotency_key like 'autonomous-sourcing-role-personas:%'$q$)::integer
$function$;
-- Lets the lease of the current job run lapse.
create function pg_temp.lapse() returns void language sql as $function$
  select pg_temp.x($q$update app.job_runs as job_row set lease_expires_at = pg_catalog.now() - interval '1 minute'
    from app.autonomous_sourcing_persona_runs as run_row
    where run_row.job_run_id = job_row.id and run_row.id = (select run_id from pg_temp.cur)$q$)
$function$;
grant execute on function pg_temp.req(integer, integer, integer, integer, text), pg_temp.cl(),
  pg_temp.bg(uuid), pg_temp.rec(text, text, jsonb, jsonb, bigint, text),
  pg_temp.cp(jsonb, uuid[], uuid[], uuid, bigint, text), pg_temp.fl(text, uuid), pg_temp.dl(),
  pg_temp.run(), pg_temp.job(), pg_temp.ai(), pg_temp.ai_runs(), pg_temp.lapse() to public;

create temporary table marks (k text primary key, v text) on commit drop;
grant all on marks to public;

insert into marks values ('start', pg_temp.personas());

-- ---------------------------------------------------------------------------
-- The request door
-- ---------------------------------------------------------------------------

set local role provena_worker;
select is((select pg_catalog.count(*)::integer from private.request_autonomous_sourcing_persona_writing(
  null, null, null, null, null, null, null) as answer where answer.outcome = 'invalid_request'), 1,
  'a request with nothing is invalid');
select is(pg_temp.req(1, 0), 'invalid_request:-:-', 'a request with no cycle is invalid');
select is(pg_temp.req(1, 1), 'cycle_ended:-:-', 'a request for a round that ended is refused');
select is((select outcome from private.request_autonomous_sourcing_persona_writing(
  pg_temp.tid(999), pg_temp.tid(8001), 'first', pg_temp.tid(111), pg_temp.tid(171), null, pg_catalog.gen_random_uuid())),
  'role_not_found', 'a Role that does not exist is not found');
select is(pg_temp.req(2, 1, 2), 'not_role_personas:-:-', 'a per_company Role is not asked for personas');
select is((select outcome from private.request_autonomous_sourcing_persona_writing(
  pg_temp.tid(100), pg_temp.tid(8003), 'first', pg_temp.tid(299), pg_temp.tid(171), null, pg_catalog.gen_random_uuid())),
  'invalid_request', 'a cycle the Role does not have is invalid');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_persona_runs
  where request_key::text like '00000000-0000-4000-8000-00000364800%'$q$), '0',
  'a refused request writes no run');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.job_runs where job_type = 'write-autonomous-sourcing-personas-v1'$q$),
  '0', 'nor a job run');
select is(pg_temp.req(10), 'queued:writing:-', 'a request for an open round of a role_personas Role is queued');
select is(pg_temp.q($q$select pg_catalog.concat_ws(',',
  (select pg_catalog.count(*) from app.job_runs where job_type = 'write-autonomous-sourcing-personas-v1'),
  (select pg_catalog.count(*) from app.outbox_events where event_type = 'provena/autonomous-sourcing-role-personas.write.requested.v1'),
  (select pg_catalog.count(*) from app.audit_events where action = 'autonomous_sourcing.persona_writing_requested'),
  (select job_row.status::text || ':' || job_row.workload_lane || ':' || job_row.subject_type || ':' || job_row.attempt_number::text
    from app.job_runs as job_row where job_row.job_type = 'write-autonomous-sourcing-personas-v1'))$q$),
  '1,1,1,pending:bulk:autonomous_sourcing_persona_run:1',
  'it wrote one job run, one outbox event and one audit row');
select is(pg_temp.q($q$select (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row (key))
  from app.outbox_events as event_row where event_row.event_type = 'provena/autonomous-sourcing-role-personas.write.requested.v1'$q$),
  'candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion',
  'its payload has exactly the keys of the event envelope');
select is(pg_temp.q($q$select (event_row.payload_json ->> 'recordId') = run_row.id::text
    and (event_row.payload_json ->> 'roleId') = run_row.role_id::text
    and event_row.payload_json ->> 'candidacyId' is null and event_row.payload_json ->> 'causationId' is null
    and job_row.workflow_outbox_event_id = event_row.id and run_row.job_run_id = job_row.id
    and not (event_row.payload_json::text like '%Aurora%' or event_row.payload_json::text like '%payment%')
  from app.autonomous_sourcing_persona_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  join app.outbox_events as event_row on event_row.id = job_row.workflow_outbox_event_id$q$)::boolean,
  true, 'the event names the run and carries identifiers only');
select is(pg_temp.req(10), 'replayed:writing:-', 'the same key replays the run');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.job_runs where job_type = 'write-autonomous-sourcing-personas-v1'$q$),
  '1', 'and queues nothing more');
select is((select outcome from private.request_autonomous_sourcing_persona_writing(
  pg_temp.tid(100), pg_temp.tid(8009), 'first', pg_temp.tid(112), pg_temp.tid(171), null, pg_catalog.gen_random_uuid())),
  'run_open', 'a second key while a run is open is refused');
select is((select run_id from private.request_autonomous_sourcing_persona_writing(
  pg_temp.tid(100), pg_temp.tid(8008), 'feedback', pg_temp.tid(112), pg_temp.tid(171), null, pg_catalog.gen_random_uuid())),
  (select run_id from cur), 'and names the open run, whatever the trigger');
select is((select outcome from private.request_autonomous_sourcing_persona_writing(
  pg_temp.tid(100), pg_temp.tid(8010), 'feedback', pg_temp.tid(112), pg_temp.tid(171), null, pg_catalog.gen_random_uuid())),
  'idempotency_conflict', 'the same key with other input is a conflict');
reset role;

-- ---------------------------------------------------------------------------
-- The claim and the refusals of the begin door
-- ---------------------------------------------------------------------------

set local role provena_worker;
select is((select outcome from private.claim_autonomous_sourcing_persona_writing(null)), 'not_found',
  'a claim of nothing finds nothing');
select is((select outcome from private.claim_autonomous_sourcing_persona_writing(pg_temp.tid(998))), 'not_found',
  'a claim of an unknown run finds nothing');
select is(pg_temp.cl(), 'claimed:0', 'the first claim takes the lease with no attempt made');
select is((select role_id::text from cur), pg_temp.tid(100)::text, 'and returns the Role');
select is(pg_temp.job(), 'processing:true:-', 'the job run is processing with its token set');
select is(pg_temp.cl(), 'busy:0', 'a second claim under a live lease is busy');
select is((select outcome from private.begin_autonomous_sourcing_persona_writing_attempt(null, null)),
  'invalid_request', 'a begin of nothing is invalid');
select is((select outcome from private.begin_autonomous_sourcing_persona_writing_attempt(pg_temp.tid(998), pg_catalog.gen_random_uuid())),
  'not_found', 'a begin of an unknown run finds nothing');
select is(pg_temp.bg(pg_catalog.gen_random_uuid()), 'stale:-', 'a begin with another claim token is stale');
select is(pg_temp.bg(), 'prompt_unavailable:-', 'the shipped prompt is inactive, so no attempt begins');
select is(pg_temp.ai_runs(), 0, 'and no AI run was written');
reset role;

-- The prompt is activated for the rest of this test only; the rollback undoes it.
set local role provena_migrator;
update app.ai_prompt_versions set activated_at = pg_catalog.now()
where capability = 'autonomous_sourcing_role_personas';
reset role;

set local role provena_worker;
select pg_temp.x($q$update app.autonomous_sourcing_settings set enabled = false where role_id = '00000000-0000-4000-8000-000003640100'$q$);
select is(pg_temp.bg(), 'not_enabled:-', 'a switch that is off refuses the attempt');
select pg_temp.x($q$update app.autonomous_sourcing_settings set enabled = true where role_id = '00000000-0000-4000-8000-000003640100'$q$);
select pg_temp.x($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000003640100'$q$);
select is(pg_temp.bg(), 'role_inactive:-', 'an archived Role refuses the attempt');
select pg_temp.x($q$update app.roles set status = 'active', archived_at = null where id = '00000000-0000-4000-8000-000003640100'$q$);
select pg_temp.x($q$update app.autonomous_sourcing_cycles set status = 'completed', completed_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000003640112'$q$);
select is(pg_temp.bg(), 'cycle_ended:-', 'a round that ended refuses the attempt');
select pg_temp.x($q$update app.autonomous_sourcing_cycles set status = 'planning', completed_at = null where id = '00000000-0000-4000-8000-000003640112'$q$);
select pg_temp.x($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 74700000 where id = '00000000-0000-4000-8000-000003640112'$q$);
select is(pg_temp.bg(), 'cycle_cap_reached:-', 'a reserve that would pass the round''s cap refuses the attempt');
select pg_temp.x($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 74600000 where id = '00000000-0000-4000-8000-000003640112'$q$);
select is(pg_temp.bg(), 'admitted:1', 'one that just fits is admitted');
select is(pg_temp.ai_runs(), 1, 'writing exactly one AI run');
reset role;
select pg_temp.x($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 0 where id = '00000000-0000-4000-8000-000003640112'$q$);

-- The admitted attempt is processing before the call, and it holds the reserve.
select is(pg_temp.ai(), 'processing:-', 'the AI run is processing before any call');
select is(pg_temp.q($q$select (ai_row.input_manifest_json ->> 'personaRunId') = run_row.id::text
    and ai_row.input_manifest_json ->> 'roleId' = run_row.role_id::text
    and ai_row.input_manifest_json ->> 'cycleId' = run_row.cycle_id::text
    and ai_row.input_manifest_json ->> 'briefId' = run_row.brief_id::text
    and ai_row.input_manifest_json ->> 'attemptNumber' = '1'
    and ai_row.input_manifest_json ->> 'promptVersionId' = 'ac000000-0000-4000-8000-000000000001'
    and ai_row.idempotency_key = 'autonomous-sourcing-role-personas:' || run_row.id::text || ':1'
    and ai_row.capability = 'autonomous_sourcing_role_personas' and ai_row.model = 'gpt-6-sol'
  from app.autonomous_sourcing_persona_runs as run_row
  join app.ai_runs as ai_row on ai_row.id = run_row.current_ai_run_id
  where run_row.id = (select run_id from pg_temp.cur)$q$)::boolean, true,
  'its manifest names the run as personaRunId, and its key names the attempt');
select is(pg_temp.q($q$select (run_row.inputs_json = private.autonomous_sourcing_persona_run_inputs(run_row.id))
    and run_row.prompt_version_id = 'ac000000-0000-4000-8000-000000000001' and run_row.attempt_count = 1
  from app.autonomous_sourcing_persona_runs as run_row where run_row.id = (select run_id from pg_temp.cur)$q$)::boolean,
  true, 'the run keeps the inputs the store''s begin door builds, and the prompt it pinned');
select is((select inputs from cur) ->> 'runId', (select run_id::text from cur), 'the inputs name the run');
select is((select pg_catalog.jsonb_array_length(inputs -> 'personas') from cur), 3,
  'and hold the three personas, the held one marked');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$, pg_temp.tid(100))), '400000',
  'the Role''s in-flight reserve includes the attempt');
select is(pg_temp.q(pg_catalog.format($q$select calls_in_flight::text from private.autonomous_sourcing_cycle_spend(%L)$q$, pg_temp.tid(112))), '1',
  'and the cycle counts one call in flight');
set local role provena_worker;
select is(pg_temp.bg(), 'stale:-', 'a second begin while the attempt is open is stale');
select is(pg_temp.cl(), 'busy:1', 'and the lease is busy, one attempt made');
reset role;

-- A refused answer on the first attempt is charged, kept, and sends the job back for the repair turn.
set local role provena_worker;
select is(pg_temp.rec('refused', null, null, null), 'invalid_request:-', 'a refused attempt needs refusals');
select is(pg_temp.rec('refused', null, null, '[{"reason": "output_invalid", "path": "a b"}]'::jsonb), 'invalid_request:-',
  'refusals that carry text are invalid');
select is(pg_temp.rec('provider_failed', null, null, null), 'invalid_request:-', 'a provider failure needs a code');
select is(pg_temp.rec('provider_failed', 'provider_timeout', null, '[{"reason": "x", "path": "a"}]'::jsonb),
  'invalid_request:-', 'a provider failure has no refusals');
select is(pg_temp.rec('agent_unavailable', 'provider_timeout', null, null), 'invalid_request:-',
  'an unavailable agent has an account or configuration code');
select is(pg_temp.rec('refused', null, '{"keep": ["p1"], "personas": []}'::jsonb,
  '[{"reason": "persona_ref_held", "path": "keep[0]"}]'::jsonb, 150000, 'calculated'), 'retry:-',
  'a refused first answer is retried');
select is(pg_temp.run(), 'writing:-:1:150000:150000', 'its cost is on the run and on the round');
select is(pg_temp.ai(), 'failed:role_personas_answer_refused', 'the AI run failed as refused');
select is(pg_temp.job(), 'pending:false:-', 'the job is back to pending with its claim cleared');
select is(pg_temp.q($q$select (ai_row.output_json = '{"keep": ["p1"], "personas": []}'::jsonb)
    and run_row.refusals_json = '[{"reason": "persona_ref_held", "path": "keep[0]"}]'::jsonb
  from app.autonomous_sourcing_persona_runs as run_row join app.ai_runs as ai_row on ai_row.id = run_row.current_ai_run_id
  where run_row.id = (select run_id from pg_temp.cur)$q$)::boolean, true,
  'the answer is kept on the AI run and the refusals on the run');
select is(pg_temp.rec('refused', null, null, '[{"reason": "output_invalid", "path": "a"}]'::jsonb), 'replayed:-',
  'recording the settled attempt again is a replay');
select is(pg_temp.q($q$select cost_micro_usd::text || ':' || cost_calculation_status from app.ai_runs
  where id = (select ai_run_id from pg_temp.cur)$q$), '150000:calculated', 'the AI run has its calculated cost');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$, pg_temp.tid(100))), '0',
  'a settled attempt holds no reserve');
select is(pg_temp.q(pg_catalog.format($q$select calls_in_flight::text from private.autonomous_sourcing_cycle_spend(%L)$q$, pg_temp.tid(112))), '0',
  'and is no call in flight');

-- The repair turn: the second attempt keeps the pins and returns the first answer and its refusals.
set local role provena_worker;
select is(pg_temp.cl(), 'claimed:1', 'the next claim sees one attempt made');
select is(pg_temp.bg(), 'admitted:2', 'the second attempt is admitted');
select is((select repair ->> 'previousAnswer' from cur), '{"keep": ["p1"], "personas": []}',
  'it returns the first answer');
select is((select repair -> 'refusals' from cur), '[{"reason": "persona_ref_held", "path": "keep[0]"}]'::jsonb,
  'and what code refused in it');
select is(pg_temp.q($q$select (run_row.inputs_json = (select inputs from pg_temp.cur))::text
  from app.autonomous_sourcing_persona_runs as run_row where run_row.id = (select run_id from pg_temp.cur)$q$), 'true',
  'it reads the stored inputs, so its refs are the first attempt''s');
select is(pg_temp.rec('refused', null, '{"keep": [], "personas": []}'::jsonb,
  '[{"reason": "persona_count", "path": "personas"}]'::jsonb), 'failed:output_invalid',
  'a second refused answer ends the run output_invalid');
select is(pg_temp.run(), 'failed:output_invalid:2:550000:550000', 'it was charged the reserve, the cost being unknown');
select is(pg_temp.job(), 'failed:false:output_invalid', 'and the job failed');
select is(pg_temp.personas(), (select v from marks where k = 'start'), 'the personas are as they were');
select is(pg_temp.bg(), 'stale:-', 'a failed run begins no third attempt');
select is(pg_temp.cl(), 'stale:-', 'and cannot be claimed');
select is(pg_temp.ai_runs(), 2, 'two AI runs were written, never three');
reset role;

-- A run that ended says how when its key is asked again.
set local role provena_worker;
select is(pg_temp.req(10), 'ended:failed:output_invalid', 'a repeat of the ended request says how it ended');
reset role;
select is(pg_temp.q($q$select pg_catalog.concat_ws(',', (select pg_catalog.count(*) from app.autonomous_sourcing_persona_runs
  where status = 'writing'), (select pg_catalog.count(*) from app.autonomous_sourcing_persona_runs))$q$), '0,2',
  'the Role has no open run and two runs');

-- Provider failures end the run with their code; an unavailable agent costs nothing.
set local role provena_worker;
select is(pg_temp.req(11), 'queued:writing:-', 'a new request is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
select is(pg_temp.rec('agent_unavailable', 'configuration_unavailable', null, null, null, 'unknown'),
  'failed:configuration_unavailable', 'an unavailable agent ends the run');
select is(pg_temp.run(), 'failed:configuration_unavailable:1:0:550000', 'and is charged nothing');
select is(pg_temp.req(12), 'queued:writing:-', 'the next request is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
select is(pg_temp.rec('provider_failed', 'provider_timeout', null, null, null, 'unknown'), 'failed:provider_timeout',
  'a provider timeout ends the run');
select is(pg_temp.run(), 'failed:provider_timeout:1:400000:950000', 'and is charged the reserve');
select is(pg_temp.job(), 'failed:false:provider_timeout', 'its job failed with the code');
reset role;

-- A lapsed lease: the next claim charges the reserve, marks the attempt interrupted and never resends it.
set local role provena_worker;
select is(pg_temp.req(13), 'queued:writing:-', 'a run is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
select pg_temp.lapse();
select is(pg_temp.cl(), 'claimed:1', 'a lapsed lease is claimed again');
select is(pg_temp.ai(), 'failed:workflow_interrupted', 'the open attempt was marked interrupted');
select is(pg_temp.run(), 'writing:-:1:400000:1350000', 'and charged the reserve on the run and the round');
select is(pg_temp.bg(), 'admitted:2', 'the second attempt begins');
select pg_temp.lapse();
select is(pg_temp.cl(), 'claimed:2', 'the lease lapses again');
select is(pg_temp.run(), 'writing:-:2:800000:1750000', 'charging the reserve once more');
select is(pg_temp.bg(), 'attempts_exhausted:-', 'a third attempt is never begun');
select is(pg_temp.fl('bogus'), 'invalid_request', 'the fail door refuses an unknown reason');
select is(pg_temp.fl('attempt_interrupted', pg_catalog.gen_random_uuid()), 'stale', 'and a stale claim');
select is(pg_temp.fl('attempt_interrupted'), 'failed', 'a run whose attempts a crash used up fails attempt_interrupted');
select is(pg_temp.fl('attempt_interrupted'), 'replayed', 'failing it again is a replay');
select is(pg_temp.run(), 'failed:attempt_interrupted:2:800000:1750000', 'its cost is kept');
select is((select outcome from private.fail_autonomous_sourcing_persona_writing(null, null, null)), 'invalid_request',
  'a fail of nothing is invalid');
select is((select outcome from private.fail_autonomous_sourcing_persona_writing(pg_temp.tid(998), pg_catalog.gen_random_uuid(), 'not_enabled')),
  'not_found', 'a fail of an unknown run finds nothing');
reset role;

-- The dead letter: a live lease is waited out, an abandoned claim is dead-lettered and charged.
set local role provena_worker;
select is(pg_temp.req(14), 'queued:writing:-', 'a run is queued');
select is(pg_temp.dl(), 'dead_lettered', 'a run nobody claimed is dead-lettered');
select is(pg_temp.run(), 'failed:workflow_retries_exhausted:0:0:1750000', 'with nothing charged');
select is(pg_temp.job(), 'dead_lettered:false:workflow_retries_exhausted', 'and its job is dead-lettered');
select is(pg_temp.dl(), 'replayed', 'dead-lettering it again is a replay');
select is(pg_temp.req(15), 'queued:writing:-', 'another run is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
select is(pg_temp.dl(), 'busy', 'a live lease is waited out');
select pg_temp.lapse();
select is(pg_temp.dl(), 'dead_lettered', 'a lapsed one is dead-lettered');
select is(pg_temp.run(), 'failed:workflow_retries_exhausted:1:400000:2150000', 'charging the open attempt its reserve');
select is(pg_temp.ai(), 'failed:workflow_interrupted', 'and marking it interrupted');
select is((select outcome from private.dead_letter_autonomous_sourcing_persona_writing(null)), 'not_found',
  'a dead letter of nothing finds nothing');
reset role;

-- The cap refusals end the run with no AI run and no charge.
set local role provena_worker;
select is(pg_temp.req(16), 'queued:writing:-', 'a run is queued');
select is(pg_temp.cl(), 'claimed:0', 'claimed');
reset role;
select pg_temp.x($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 2300000 where role_id = '00000000-0000-4000-8000-000003640100'$q$);
select is(pg_temp.ai_runs(), 7, 'seven AI runs so far');
set local role provena_worker;
select is(pg_temp.bg(), 'monthly_cap_reached:-', 'a reserve that would pass the Role''s monthly cap refuses the attempt');
select is(pg_temp.ai_runs(), 7, 'and writes no AI run');
select is(pg_temp.fl('monthly_cap_reached'), 'failed', 'the worker ends the run');
select is(pg_temp.run(), 'failed:monthly_cap_reached:0:0:2150000', 'with no charge');
reset role;
select pg_temp.x($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = null where role_id = '00000000-0000-4000-8000-000003640100'$q$);

-- A valid answer is handed to the store: versions carry the prompt, the uncovered row is written, the
-- held persona is untouched and the cost lands on the run and the round.
set local role provena_worker;
select is(pg_temp.req(17), 'queued:writing:-', 'a run is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
reset role;
insert into marks values ('before', pg_temp.personas());
insert into marks values ('held_version', pg_temp.q($q$select persona_row.current_version_id::text from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.held_by_member_id is not null$q$));
set local role provena_worker;
select is(pg_temp.cp(null, null, null), 'invalid_request:-:-:-', 'a completion with no writes is invalid');
select is(pg_temp.cp(pg_catalog.jsonb_build_array(
    pg_temp.wr(pg_temp.pid('Alpha engineers'), 'Alpha rewritten', pg_temp.spec(array[2, 3, 5], 'Senior Payments Engineer')),
    pg_temp.wr(null, 'New data engineers', pg_temp.spec(array[1], 'Senior Data Engineer'))),
  array[pg_temp.pid('Beta engineers')], array[pg_temp.tid(1104)]),
  'completed:2:1:1', 'a valid answer writes two versions, retires one and keeps the held persona');
select is(pg_temp.run(), 'completed:-:1:90000:2240000', 'the run completed with its cost, the round''s cost being the sum');
select is(pg_temp.job(), 'succeeded:false:-', 'the job succeeded and cleared its claim');
select is(pg_temp.ai(), 'succeeded:-', 'the AI run succeeded');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_persona_versions as version_row
  where version_row.prompt_version_id = 'ac000000-0000-4000-8000-000000000001'
    and version_row.ai_run_id = (select ai_run_id from pg_temp.cur) and version_row.origin = 'agent'$q$), '2',
  'both versions carry the prompt version and the AI run');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_persona_run_uncovered_companies
  where run_id = (select run_id from pg_temp.cur)$q$), '1', 'the uncovered company is recorded on the run');
select is(pg_temp.q($q$select persona_row.current_version_id::text from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.held_by_member_id is not null$q$), (select v from marks where k = 'held_version'),
  'the held persona has the version it had');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_personas
  where status = 'active'$q$), '3', 'three personas are active: the held one, the rewritten one and the new one');
select is(pg_temp.cp(pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Another', pg_temp.spec(array[1], 'Senior Data Engineer')))),
  'replayed:2:1:1', 'completing the same attempt again replays the counts');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_persona_versions$q$), '5',
  'and writes nothing more');
reset role;
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'autonomous_sourcing.persona_writing_completed'), 1, 'one completion audit row was written');

-- The activity read: the cycle's parts still add up to its cost, and the month's parts to the month.
select is(pg_temp.q(pg_catalog.format($q$select (spend.exa_charged + spend.ai_charged)::text
  from private.autonomous_sourcing_cycle_spend(%L) as spend$q$, pg_temp.tid(112))),
  (select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.tid(112)),
  'the cycle''s spend parts add up to the cycle''s cost');
select is(pg_temp.q(pg_catalog.format($q$select spend.ai_charged::text
  from private.autonomous_sourcing_cycle_spend(%L) as spend$q$, pg_temp.tid(112))), '2240000',
  'the writer''s charge is the cycle''s agent cost');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.sum(part.exa_charged + part.ai_charged)::text
  from private.autonomous_sourcing_month_spend_parts(%L) as part$q$, pg_temp.tid(100))),
  pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_month_spend_micro_usd(%L)::text$q$, pg_temp.tid(100))),
  'the month''s parts add up to the month''s spend');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_month_spend_micro_usd(%L)::text$q$, pg_temp.tid(100))), '2240000',
  'and the writer''s cost is in it, through the cycle');

-- A request for a run that completed answers ended with its status.
set local role provena_worker;
select is(pg_temp.req(17), 'ended:completed:-', 'a repeat of the completed request says so');
reset role;

-- A write that changes nothing writes no version and no retirement.
set local role provena_worker;
select is(pg_temp.req(18), 'queued:writing:-', 'a run is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
reset role;
insert into marks values ('nochange', pg_temp.personas());
set local role provena_worker;
select is(pg_temp.cp('[]'::jsonb, array[]::uuid[], array[]::uuid[], null, 50000, 'calculated'),
  'completed:0:3:0', 'an answer that changes nothing writes nothing and keeps all three');
select is(pg_temp.personas(), (select v from marks where k = 'nochange'), 'no version, company row or retirement changed');
reset role;

-- The store refusing the answer ends the run completion_refused, the cost kept and the personas as they were.
set local role provena_worker;
select is(pg_temp.req(19), 'queued:writing:-', 'a run is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
reset role;
insert into marks values ('refusal', pg_temp.personas());
insert into marks values ('cost', (select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.tid(112)));
set local role provena_worker;
select is(pg_temp.cp(pg_catalog.jsonb_build_array(
    pg_temp.wr(pg_temp.pid('Held payments leads'), 'Held rewritten', pg_temp.spec(array[1], 'Senior Payments Engineer'))),
  array[]::uuid[], array[]::uuid[], null, 70000, 'calculated'), 'completion_refused:-:-:-',
  'an answer that rewrites a Member''s persona is refused by the store');
select is(pg_temp.run(), 'failed:completion_refused:1:70000:2360000', 'the run failed completion_refused with its cost kept');
select is(pg_temp.job(), 'failed:false:completion_refused', 'and its job failed');
select is(pg_temp.ai(), 'succeeded:-', 'the call itself succeeded and stays settled');
select is(pg_temp.personas(), (select v from marks where k = 'refusal'), 'the personas are as they were');
reset role;
select is((select cycle_row.cost_micro_usd - (select v::bigint from marks where k = 'cost')
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.tid(112)), 70000::bigint,
  'and the cost is on the round');

-- A claim that lapsed before the answer came back keeps the cost and writes nothing.
set local role provena_worker;
select is(pg_temp.req(20), 'queued:writing:-', 'a run is queued');
select is(pg_temp.cl() || ':' || pg_temp.bg(), 'claimed:0:admitted:1', 'claimed and admitted');
select pg_temp.lapse();
select is(pg_temp.cp(pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Late engineers', pg_temp.spec(array[2], 'Senior Platform Engineer'))),
  array[]::uuid[], array[]::uuid[], null, 30000, 'calculated'), 'stale:-:-:-', 'a lost claim writes no persona');
select is(pg_temp.ai(), 'cancelled:claim_lost', 'the AI run is cancelled as claim_lost');
select is(pg_temp.run(), 'writing:-:1:30000:2390000', 'the cost is charged to the run and the round');
select is(pg_temp.cp(pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Late engineers', pg_temp.spec(array[2], 'Senior Platform Engineer'))),
  array[]::uuid[], array[]::uuid[], null, 30000, 'calculated'), 'stale:-:-:-', 'completing again is stale and charges nothing more');
select is(pg_temp.run(), 'writing:-:1:30000:2390000', 'the cost is unchanged');
select is(pg_temp.cl(), 'claimed:1', 'the run can be claimed again');
select is(pg_temp.fl('prompt_unavailable'), 'failed', 'and failed by its claim');
select is(pg_temp.fl('prompt_unavailable'), 'replayed', 'and again');
reset role;

-- A completed run is stale for the fail door, and a round that ended fails a later attempt.
select is(pg_temp.q($q$select failed.outcome from private.fail_autonomous_sourcing_persona_writing(
  (select run_row.id from app.autonomous_sourcing_persona_runs as run_row where run_row.request_key = '00000000-0000-4000-8000-000003648017'),
  pg_catalog.gen_random_uuid(), 'not_enabled') as failed$q$), 'stale', 'a completed run cannot be failed');
set local role provena_worker;
select is(pg_temp.req(21), 'queued:writing:-', 'a run is queued');
select is(pg_temp.cl(), 'claimed:0', 'claimed');
reset role;
select pg_temp.x($q$update app.autonomous_sourcing_cycles set status = 'completed', completed_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000003640112'$q$);
set local role provena_worker;
select is(pg_temp.bg(), 'cycle_ended:-', 'a round that ended refuses the begin');
select is(pg_temp.fl('cycle_ended'), 'failed', 'the run fails cycle_ended');
select is(pg_temp.run(), 'failed:cycle_ended:0:0:2390000', 'at no cost');
reset role;

-- Grants.
set local role provena_web;
select throws_ok($q$select * from private.request_autonomous_sourcing_persona_writing(null, null, null, null, null, null, null)$q$,
  '42501', null, 'the web runtime cannot request a run');
select throws_ok($q$select * from private.claim_autonomous_sourcing_persona_writing(null)$q$,
  '42501', null, 'nor claim one');
select throws_ok($q$select * from private.dead_letter_autonomous_sourcing_persona_writing(null)$q$,
  '42501', null, 'nor dead-letter one');
reset role;
set local role provena_worker;
select throws_ok($q$select private.autonomous_sourcing_persona_writer_reserve_micro_usd()$q$, '42501', null,
  'the worker cannot call a helper');
select throws_ok($q$select * from private.autonomous_sourcing_cycle_spend(null)$q$, '42501', null,
  'nor a spend helper');
select throws_ok($q$select * from app.autonomous_sourcing_persona_runs$q$, '42501', null,
  'and it cannot read the run table');
reset role;

select * from finish();

rollback;
