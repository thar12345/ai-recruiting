-- PRO-797. Lessons that know about personas, a name check in code and real examples for the fit judge:
-- learning prompt version 2 seeded inactive, a persona on learning lines that a Member's edit keeps, two
-- count columns, four worker doors (the learning attempt with personas and facts, the completion that
-- drops a line naming a person and chooses the examples, the fit judge's examples and the persona
-- writer's lesson personas) and the helpers under them. Scenes run in a subtransaction that is undone
-- unless it says it commits, so one fixture serves many attempts.
begin;
select plan(78);

create temporary table pl_objects (signature text primary key, runtime_role text) on commit drop;
insert into pl_objects (signature, runtime_role) values
  ('private.begin_autonomous_sourcing_learning_attempt_v4(uuid, uuid)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_learning_run_v2(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text)', 'provena_worker'),
  ('private.load_autonomous_sourcing_fit_judge_examples(uuid, uuid, uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_persona_run_lesson_personas(uuid)', 'provena_worker'),
  ('private.inherit_autonomous_sourcing_learning_line_persona()', null),
  ('private.autonomous_sourcing_name_tokens(text, text, text)', null),
  ('private.autonomous_sourcing_text_mentions_name(text, text[])', null),
  ('private.autonomous_sourcing_text_names_person(uuid, text)', null),
  ('private.autonomous_sourcing_learning_run_personas(uuid)', null),
  ('private.autonomous_sourcing_learning_run_decision_facts(uuid)', null),
  ('private.autonomous_sourcing_usable_example_decisions(uuid, uuid[])', null),
  ('private.autonomous_sourcing_learning_example_picks(uuid, integer)', null),
  ('private.autonomous_sourcing_learning_answer_v2_is_valid(jsonb)', null),
  ('private.autonomous_sourcing_learning_counts_v2_are_valid(jsonb)', null),
  ('private.autonomous_sourcing_fit_judge_example_rows(uuid, uuid, uuid, integer, uuid[])', null);
grant select on pl_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants, shape
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from pl_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  15, 'the four doors, the ten helpers and the trigger function exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130133836'
    and revision.minimum_runtime_revision = '20261130074140'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor the one-click review set: nothing deployed lists the new columns or calls the new doors');
select is((select pg_catalog.count(*)::integer
  from pl_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the four doors run only as the worker and the helpers and the trigger function as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join pl_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proconfig is distinct from array['search_path=""']::text[]),
  0, 'every object has an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text || ':' || proc_row.prosecdef::text,
    ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join pl_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_fit_judge_example_rows:s:true,autonomous_sourcing_learning_answer_v2_is_valid:i:false,'
  || 'autonomous_sourcing_learning_counts_v2_are_valid:i:false,autonomous_sourcing_learning_example_picks:s:true,'
  || 'autonomous_sourcing_learning_run_decision_facts:s:true,autonomous_sourcing_learning_run_personas:s:true,'
  || 'autonomous_sourcing_name_tokens:i:false,autonomous_sourcing_text_mentions_name:i:false,'
  || 'autonomous_sourcing_text_names_person:s:true,autonomous_sourcing_usable_example_decisions:s:true,'
  || 'begin_autonomous_sourcing_learning_attempt_v4:v:true,complete_autonomous_sourcing_learning_run_v2:v:true,'
  || 'inherit_autonomous_sourcing_learning_line_persona:v:true,load_autonomous_sourcing_fit_judge_examples:v:true,'
  || 'load_autonomous_sourcing_persona_run_lesson_personas:s:true',
  'the readers and the pure helpers are stable or immutable, and every function that writes is volatile');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      select pg_catalog.to_regprocedure(object_row.signature) from pl_objects as object_row)
    and description_row.description like '%PRO-797%'), 15,
  'every new function names this change in its comment');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || pg_catalog.format_type(attribute_row.atttypid, null)
    || ':' || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_lines'::pg_catalog.regclass
    and attribute_row.attname = 'role_persona_id' and not attribute_row.attisdropped),
  'role_persona_id:uuid:false', 'a line gains one nullable persona');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || pg_catalog.format_type(attribute_row.atttypid, null)
    || ':' || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_runs'::pg_catalog.regclass
    and attribute_row.attname in ('dropped_persona_mismatch', 'dropped_named_person')
    and not attribute_row.attisdropped),
  'dropped_persona_mismatch:integer:true,dropped_named_person:integer:true',
  'a run gains the two counts, never null');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid) || ':' || constraint_row.convalidated::text
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_learning_lines_persona_fkey'),
  'FOREIGN KEY (role_persona_id, role_id) REFERENCES app.autonomous_sourcing_role_personas(id, role_id) ON DELETE RESTRICT:true',
  'a line names a persona of its own Role only, and the key is validated');
select is((select pg_catalog.string_agg(constraint_row.conname::text || ':' || constraint_row.convalidated::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_learning_lines_persona_fkey',
    'autonomous_sourcing_learning_runs_persona_counts_check')),
  'autonomous_sourcing_learning_lines_persona_fkey:true,autonomous_sourcing_learning_runs_persona_counts_check:true',
  'both constraints are named and validated');
select is((select index_row.indexdef from pg_catalog.pg_indexes as index_row
  where index_row.indexname = 'autonomous_sourcing_learning_lines_persona_idx'),
  'CREATE INDEX autonomous_sourcing_learning_lines_persona_idx ON app.autonomous_sourcing_learning_lines USING btree (role_persona_id) WHERE (role_persona_id IS NOT NULL)',
  'the foreign key has a partial index');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_learning_lines'::pg_catalog.regclass
    and trigger_row.tgname = 'autonomous_sourcing_learning_lines_inherit_persona'
    and trigger_row.tgenabled = 'O' and (trigger_row.tgtype & 2) = 2 and (trigger_row.tgtype & 4) = 4
    and (trigger_row.tgtype & 1) = 1),
  1, 'the inheritance trigger is an enabled ordinary before-insert row trigger');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid = any (array[
      'app.autonomous_sourcing_learning_lines_persona_idx'::pg_catalog.regclass::oid])
    and description_row.description like '%PRO-797%')
  + (select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
    join pg_catalog.pg_constraint as constraint_row on constraint_row.oid = description_row.objoid
    where constraint_row.conname in ('autonomous_sourcing_learning_lines_persona_fkey',
      'autonomous_sourcing_learning_runs_persona_counts_check')
      and description_row.description like '%PRO-797%')
  + (select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
    join pg_catalog.pg_attribute as attribute_row on attribute_row.attrelid = description_row.objoid
      and attribute_row.attnum = description_row.objsubid
    where attribute_row.attname in ('role_persona_id', 'dropped_persona_mismatch', 'dropped_named_person')
      and attribute_row.attrelid in ('app.autonomous_sourcing_learning_lines'::pg_catalog.regclass,
        'app.autonomous_sourcing_learning_runs'::pg_catalog.regclass)
      and description_row.description like '%PRO-797%')
  + (select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
    join pg_catalog.pg_trigger as trigger_row on trigger_row.oid = description_row.objoid
    where trigger_row.tgname = 'autonomous_sourcing_learning_lines_inherit_persona'
      and description_row.description like '%PRO-797%'),
  7, 'the columns, the two constraints, the index and the trigger name this change in their comments');

-- The prompt: version 2 is seeded inactive beside the active version 1.
select is((select prompt_row.id::text || ':' || prompt_row.version_number::text || ':' || prompt_row.provider || ':'
    || prompt_row.model_default || ':' || coalesce(prompt_row.reasoning_effort, '-') || ':'
    || (prompt_row.activated_at is null)::text || ':' || (prompt_row.retired_at is null)::text
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_learning' and prompt_row.version_number = 2),
  'a9000000-0000-4000-8000-000000000002:2:openai:gpt-6-sol:medium:true:true',
  'version 2 has the reviewed id, the priced model and medium effort, and is inactive and not retired');
select is((select prompt_row.schema_hash = pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_learning' and prompt_row.version_number = 2),
  true, 'its stored schema hash is the digest of its stored schema, computed in SQL');
select ok((select prompt_row.output_schema_json -> 'required' = '["lines"]'::jsonb
    and prompt_row.output_schema_json -> 'additionalProperties' = 'false'::jsonb
    and prompt_row.output_schema_json #> '{properties,lines,items,required}'
      = '["basedOnLineRef", "text", "decisionRefs", "personaRef"]'::jsonb
    and not (prompt_row.output_schema_json -> 'properties' ? 'examples')
    and (prompt_row.output_schema_json #> '{properties,lines,maxItems}')::integer = 15
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_learning' and prompt_row.version_number = 2),
  'the schema is closed, asks for lines with a persona ref and no examples, and holds the 15 cap');
select ok((select pg_catalog.strpos(prompt_row.prompt_template, 'untrusted quoted data') > 0
    and pg_catalog.strpos(prompt_row.prompt_template, 'Never mention age, generation, gender') > 0
    and pg_catalog.strpos(prompt_row.prompt_template, 'a line that names a person is discarded') > 0
    and pg_catalog.strpos(prompt_row.prompt_template, 'personaRef') > 0
    and pg_catalog.strpos(prompt_row.prompt_template, 'maxExamples') = 0
    and pg_catalog.strpos(prompt_row.prompt_template, 'Pick at most') = 0
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_learning' and prompt_row.version_number = 2),
  'the template calls every input untrusted data, bars protected attributes and names, explains the persona ref and no longer asks for examples');
select is((select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_learning'
    and prompt_row.activated_at is not null and prompt_row.retired_at is null),
  array['a9000000-0000-4000-8000-000000000001'::uuid],
  'version 1 is still the only active learning prompt, so nothing calls version 2');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
    || ':' || prompt_row.schema_hash
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a9000000-0000-4000-8000-000000000001'),
  '234f9e8e68390e6fc11015a6f4b6c63af11b731e31bcac13539817f9f82fd786:f058fa1fc7eed0e4837347816ffccb9df21a1df0da6ab609d1d3a926fc7c28ed',
  'and version 1 is byte for byte what it was');
set local role provena_migrator;
select throws_ok(
  $$insert into app.ai_prompt_versions (id, capability, version_number, provider,
    model_default, prompt_template, output_schema_json, schema_hash) values (
    'a9000000-0000-4000-8000-000000000012', 'autonomous_sourcing_learning',
    2, 'openai', 'gpt-6-sol', 'x', '{}'::jsonb, 'x')$$,
  '23505', null, 'a second version 2 of the prompt is refused');
reset role;

-- ---------------------------------------------------------------------------
-- The name helpers
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select is(private.autonomous_sourcing_name_tokens('Zephyrine', ' Quillfeather ', 'Zephyrine Q Quillfeather'),
  array['quillfeather', 'zephyrine'], 'the tokens are the first and the last name, trimmed and in lower case');
select is(private.autonomous_sourcing_name_tokens(null, null, 'Zed Van Marblethorpe'),
  array['marblethorpe', 'zed'], 'a row with a full name only is read from its first and last word');
select is(private.autonomous_sourcing_name_tokens('Zed', null, 'Zed Van Marblethorpe'),
  array['marblethorpe', 'zed'], 'a missing last name is read from the full name');
select is(private.autonomous_sourcing_name_tokens('J', ' ', 'J'), '{}'::text[],
  'a name of one character is no token');
select is(private.autonomous_sourcing_name_tokens(null, null, null), '{}'::text[], 'a row with no name has no token');
select is(private.autonomous_sourcing_text_mentions_name('Candidates named ZEPHYRINE were rejected', array['zephyrine']),
  true, 'a name matches in any case');
select is(private.autonomous_sourcing_text_mentions_name('Annual Alignment reviews stall', array['al']),
  false, 'a name inside a longer word is not a match');
select is(private.autonomous_sourcing_text_mentions_name('We hired Al last year', array['al']),
  true, 'a two-letter name matches as a whole word');
select is(private.autonomous_sourcing_text_mentions_name('Al-based tools', array['al']),
  true, 'a name before a hyphen is a whole word');
select is(private.autonomous_sourcing_text_mentions_name('Led by O''Brien-Smith', array['o''brien']),
  true, 'an apostrophe in a name is matched literally');
select is(private.autonomous_sourcing_text_mentions_name('Sam (a.b+c) here', array['a.b+c']), true,
  'the characters a pattern would read are matched literally');
select is(private.autonomous_sourcing_text_mentions_name('axb+c here', array['a.b+c']), false,
  'and a dot is not any character');
select is(private.autonomous_sourcing_text_mentions_name(null, array['al']), false, 'no text names nobody');
select is(private.autonomous_sourcing_text_mentions_name('Al', '{}'::text[]), false, 'no token names nobody');
reset role;

-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000037701'), ('00000000-0000-4000-8000-000000037702');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000377' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The id of result n, its person, its snapshot, its judgement and its batch.
create function pg_temp.rid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(1000 + p_n) $function$;
create function pg_temp.pe(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n) $function$;
create function pg_temp.sn(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(3000 + p_n) $function$;
create function pg_temp.jid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(4000 + p_n) $function$;
create function pg_temp.bt(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5000 + p_n) $function$;
-- The persona n of Role 1: its id and its version.
create function pg_temp.pid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(8100 + p_n) $function$;
create function pg_temp.pv(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(8200 + p_n) $function$;
create function pg_temp.rk(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(900 + p_n) $function$;
create function pg_temp.corr() returns uuid language sql immutable as $function$
  select pg_temp.tid(999) $function$;
create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000377' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
$function$;
-- The number n of a result id made by rid.
create function pg_temp.num(p_id text) returns integer language sql immutable as $function$
  select (pg_catalog.substr(p_id, 33, 4))::integer - 1000 $function$;
grant execute on function pg_temp.num(text) to public;
grant execute on function pg_temp.tid(integer), pg_temp.rid(integer), pg_temp.pe(integer), pg_temp.sn(integer),
  pg_temp.jid(integer), pg_temp.bt(integer), pg_temp.pid(integer), pg_temp.pv(integer), pg_temp.rk(integer),
  pg_temp.corr(), pg_temp.auth(integer) to public;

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
create function pg_temp.x(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
create function pg_temp.as_role(p_role text, p_sql text) returns text language plpgsql as $function$
declare caller text := current_user; found_value text;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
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
-- A scene: the calls run in order as the owner (each answer kept), the last statement reads the
-- owner's view, and everything the scene did is then undone.
create function pg_temp.scene(p_calls text[], p_after text default null)
returns text language plpgsql
as $function$
declare
  caller text := current_user;
  answers text[] := array[]::text[];
  call_sql text;
  one_answer text;
  joined text;
  violated text;
  detail_text text;
begin
  begin
    set local role provena_migrator;
    foreach call_sql in array p_calls loop
      execute call_sql into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end loop;
    set local role provena_migrator;
    if p_after is not null then
      execute p_after into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end if;
    joined := pg_catalog.array_to_string(answers, ' | ');
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
    when others then
      get stacked diagnostics violated = constraint_name, detail_text = message_text;
      joined := pg_catalog.array_to_string(answers, ' | ') || ' | raised ' || sqlstate
        || ' ' || coalesce(nullif(violated, ''), detail_text);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return joined;
end
$function$;
create temporary table kept (k text primary key, v text) on commit drop;
grant all on kept to public;
create function pg_temp.keep(p_key text, p_value text) returns text language sql as $function$
  insert into kept (k, v) values (p_key, p_value) on conflict (k) do update set v = excluded.v returning v
$function$;
create function pg_temp.kv(p_key text) returns text language sql as $function$
  select v from kept where k = p_key $function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.as_role(text, text), pg_temp.trap(text),
  pg_temp.scene(text[], text), pg_temp.keep(text, text), pg_temp.kv(text) to public;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), pg_temp.auth(11), 'pl-active-a@example.test', 'Active Member A', 'active'),
  (pg_temp.tid(12), pg_temp.auth(12), 'pl-active-b@example.test', 'Active Member B', 'active');
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Lessons Client', 'lessons-client', 'https://www.lessonsclient.example.test/about', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Other Lessons Client', 'other-lessons-client', 'https://www.otherlessons.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider'), (pg_temp.tid(22), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)), (pg_temp.tid(42), pg_temp.tid(22));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'pl-fixture-21', '{}'::jsonb, pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'pl-fixture-22', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);

-- Role n of company c in the persona mode, with an approved, banded Role Brain and a brief. The weekly
-- approval target is the largest the Role may have, so the approvals of the day cannot hold a round in
-- any time zone.
create function pg_temp.mk_role(p_n integer, p_company integer) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id, weekly_approval_target)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Lessons Role ' || p_n::text, 'active',
    'America/Toronto', pg_catalog.now(), pg_temp.tid(11), 50);
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'pl-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id)
  values (approved_id, 'must_have:1', 'must_have', 'Runs payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'must_have:2', 'must_have', 'Has led engineers', 1, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode, lock_version)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), 'role_personas', 1);
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (pg_temp.tid(p_n * 100 + 71), pg_temp.tid(p_n * 100), 'role_brain', approved_id,
    pg_temp.tid(case p_company when 21 then 51 else 52 end),
    (select stage_row.lock_version from app.client_company_stages as stage_row
      where stage_row.company_id = pg_temp.tid(p_company)), 1,
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(p_company),
        'title', 'Payments Engineer'),
      'mustHaves', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems'),
        pg_catalog.jsonb_build_object('id', 'm2', 'sourceKey', 'must_have:2', 'text', 'Has led engineers')),
      'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
      'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
      'seniority', pg_catalog.jsonb_build_object(
        'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
        'texts', '[]'::jsonb),
      'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
        'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
        'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
          'fundingTotalUsd', null, 'growthBasisPoints', null))),
    pg_catalog.md5('pl-brief-' || p_n::text) || pg_catalog.md5('pl-brief-x-' || p_n::text));
end
$function$;
-- A completed persona-mode cycle of Role n with this id and number.
create function pg_temp.mk_cycle(p_id integer, p_n integer, p_number integer) returns void
language plpgsql as $function$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_temp.tid(p_id), 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, reject_sample_drawn_at,
    persona_mode, brief_id)
  select pg_temp.tid(p_id), pg_temp.tid(p_n * 100), p_number, 'completed', 'manual',
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      order by policy_row.version_number desc limit 1),
    brain_row.latest_approved_version_id, new_job_id, pg_catalog.now(), pg_catalog.now(),
    'role_personas', pg_temp.tid(p_n * 100 + 71)
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_n * 100);
end
$function$;
-- Persona n of Role 1 with one version and a search of cycle 8002: the market, or the company at target
-- 1101. Personas are written a minute apart, in number order.
create function pg_temp.mk_persona(p_n integer, p_label text, p_scope text) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_personas (id, role_id, created_at)
  values (pg_temp.pid(p_n), pg_temp.tid(100), pg_catalog.now() - pg_catalog.make_interval(mins => 100 - p_n));
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  values (pg_temp.pv(p_n), pg_temp.tid(100), pg_temp.pid(p_n), 1, 'human_edit', 2,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 2,
      'titles', pg_catalog.jsonb_build_array('Payments Engineer'),
      'currentEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(1101)),
      'employment', 'current',
      'pastEmployers', '[]'::jsonb,
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
      'minTenureMonths', 12,
      'educationLevel', 'bachelor'),
    p_label, 'Persona rationale ' || p_n::text, pg_temp.tid(11));
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  values (pg_temp.pv(p_n), pg_temp.tid(100), 'source', 0, pg_temp.tid(1101));
  update app.autonomous_sourcing_role_personas
  set current_version_id = pg_temp.pv(p_n), lock_version = 1 where id = pg_temp.pid(p_n);
  insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned, market_searches_planned,
    variants_skipped_low_yield, duplicates_skipped)
  values (pg_temp.tid(8002), pg_temp.tid(100), pg_temp.pid(p_n), pg_temp.pv(p_n), p_n - 1, 'planned',
    case when p_scope = 'company' then 1 else 0 end, case when p_scope = 'market' then 1 else 0 end, 0, 0);
  insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
    num_results, reserve_micro_usd)
  values (pg_temp.tid(8300 + p_n), pg_temp.tid(100), pg_temp.tid(8002), pg_temp.pid(p_n), pg_temp.pv(p_n),
    p_n - 1, p_scope, case when p_scope = 'company' then pg_temp.tid(1101) end, 'title', 0,
    pg_catalog.md5('pl-search-' || p_n::text) || pg_catalog.md5('pl-search-x-' || p_n::text),
    'query ' || p_n::text, 20, private.autonomous_sourcing_search_reserve_micro_usd(20));
end
$function$;
-- A per-company search of the earlier engine for Role r in its cycle, at a target company of its own.
create function pg_temp.mk_osearch(p_role integer) returns void
language plpgsql as $function$
declare
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider_company_id, name, domain,
    source_group, rank, status)
  values (pg_temp.tid(1190 + p_role), pg_temp.tid(p_role * 100), 'pl-old-' || p_role::text,
    'Old Search Company ' || p_role::text, 'old-' || p_role::text || '.example.test', 'recommended', 90, 'queued');
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  values (new_version_id, pg_temp.tid(p_role * 100), pg_temp.tid(1190 + p_role), 1, 'human_edit', 1,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1190 + p_role),
        'providerCompanyId', 'pl-old-' || p_role::text),
      'employment', 'current',
      'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
      'minTenureMonths', 12,
      'education', null,
      'sourceGroup', 'recommended',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11), pg_temp.tid(p_role * 100 + 1));
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id, persona_version_id)
  values (pg_temp.tid(8400 + p_role), pg_temp.tid(p_role * 100),
    pg_temp.tid(case p_role when 1 then 8002 else 8102 end), pg_temp.tid(1190 + p_role), new_version_id);
end
$function$;
-- One judged result n of Role 1 found by persona p (null for the earlier engine): the judge gave this
-- verdict, p_inferred must-haves are read as inferred, the person is called first and last, and the
-- profile text is as given. A judge no is drawn into the reject sample so a Member can decide it.
create function pg_temp.mk_result(p_n integer, p_persona integer, p_verdict text, p_inferred integer,
  p_first text, p_last text, p_text text default 'Led a payments team for four years.',
  p_role integer default 1)
returns void language plpgsql as $function$
declare
  must_haves jsonb;
begin
  insert into app.people (id, first_name, last_name, full_name)
  values (pg_temp.pe(p_n), p_first, p_last, p_first || ' ' || p_last);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, first_name, last_name,
    full_name, current_headline, profile_json, content_checksum, observed_at)
  values (pg_temp.sn(p_n), pg_temp.pe(p_n), 5, p_first, p_last, p_first || ' ' || p_last,
    'Payments lead number ' || p_n::text,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', p_first || ' ' || p_last,
      'firstName', p_first, 'lastName', p_last, 'headline', 'Payments lead number ' || p_n::text,
      'currentTitle', 'Payments Lead', 'currentCompanyName', 'Employer ' || p_n::text,
      'location', 'London, UK', 'photoUrl', 'https://photos.example.test/p' || p_n::text,
      'linkedinUrl', 'https://www.linkedin.com/in/profile-' || p_n::text,
      'profileText', p_text,
      'currentEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'providerCompanyId', 'exa-pl-emp-' || p_n::text, 'employerName', 'Employer ' || p_n::text,
        'employerDomain', null, 'title', 'Payments Lead',
        'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2020-03'), 'endDate', null)),
      'pastEmployment', '[]'::jsonb,
      'schools', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'name', 'Example University', 'degree', 'BSc Computing', 'startYear', 2008, 'endYear', 2012))),
    'pl-checksum-' || p_n::text, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id, first_cycle_id,
    search_id, target_company_id, persona_search_id, role_persona_version_id, status)
  values (pg_temp.rid(p_n), pg_temp.tid(p_role * 100), pg_temp.pe(p_n), pg_temp.sn(p_n), pg_temp.tid(case p_role when 1 then 8002 else 8102 end),
    case when p_persona is null then pg_temp.tid(8400 + p_role) end,
    case when p_persona is null then pg_temp.tid(1190 + p_role)
      when p_persona <> 2 then pg_temp.tid(1101) end,
    case when p_persona is not null then pg_temp.tid(8300 + p_persona) end,
    case when p_persona is not null then pg_temp.pv(p_persona) end,
    'awaiting_judgement');
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  values (pg_temp.bt(p_n), pg_temp.tid(p_role * 100), pg_temp.tid(case p_role when 1 then 8002 else 8102 end), p_n, 'persisted',
    array[pg_temp.rid(p_n)], 1, pg_catalog.now());
  must_haves := case p_inferred
    when 0 then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key', 'must_have:1', 'modelReading', 'met', 'reading', 'met',
        'basis', 'stated', 'quotes', pg_catalog.jsonb_build_array('Ran the payment ledger'), 'inference', null),
      pg_catalog.jsonb_build_object('key', 'must_have:2', 'modelReading', 'met', 'reading', 'met',
        'basis', 'stated', 'quotes', pg_catalog.jsonb_build_array('Led a team of eight'), 'inference', null))
    when 1 then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key', 'must_have:1', 'modelReading', 'met', 'reading', 'met',
        'basis', 'stated', 'quotes', pg_catalog.jsonb_build_array('Ran the payment ledger'), 'inference', null),
      pg_catalog.jsonb_build_object('key', 'must_have:2', 'modelReading', 'met', 'reading', 'met',
        'basis', 'inferred', 'quotes', pg_catalog.jsonb_build_array('Ran the ledger on-call'),
        'inference', 'Ran the ledger, so led its engineers.'))
    when 2 then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key', 'must_have:1', 'modelReading', 'met', 'reading', 'met',
        'basis', 'inferred', 'quotes', pg_catalog.jsonb_build_array('Ran the payment ledger'),
        'inference', 'Ran the ledger, so ran payments.'),
      pg_catalog.jsonb_build_object('key', 'must_have:2', 'modelReading', 'met', 'reading', 'met',
        'basis', 'inferred', 'quotes', pg_catalog.jsonb_build_array('Ran the ledger on-call'),
        'inference', 'Ran the ledger, so led its engineers.'))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key', 'must_have:1', 'modelReading', 'met', 'reading', 'met',
        'basis', 'inferred', 'quotes', pg_catalog.jsonb_build_array('Ran the payment ledger'),
        'inference', 'Ran the ledger, so ran payments.'),
      pg_catalog.jsonb_build_object('key', 'must_have:2', 'modelReading', 'cant_tell', 'reading', 'cant_tell',
        'basis', 'inferred', 'quotes', '[]'::jsonb, 'inference', null)) end;
  if p_persona is not null then
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
      seniority_level, seniority_fit, fit_schema_version, brief_id, fit_must_haves_json, fit_nice_to_haves_json,
      fit_anti_patterns_json, still_to_check, confidence, fit_rank, fit_turns, fit_repair_json)
    values (pg_temp.jid(p_n), pg_temp.tid(p_role * 100), pg_temp.rid(p_n), pg_temp.tid(case p_role when 1 then 8002 else 8102 end), pg_temp.bt(p_n), 1,
      'judged', p_verdict, p_verdict, '[]'::jsonb, '[]'::jsonb,
      'Judge reason SECRETREASON' || p_n::text || ' on the profile.',
      'ad000000-0000-4000-8000-000000000001', pg_temp.tid(p_role * 100 + 1), pg_temp.sn(p_n), 2,
      'senior', 'within', 1, pg_temp.tid(p_role * 100 + 71), must_haves, '[]'::jsonb, '[]'::jsonb,
      'Confirm the notice period.', 'high', 0, 1, null);
  else
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
      seniority_level, seniority_fit)
    values (pg_temp.jid(p_n), pg_temp.tid(p_role * 100), pg_temp.rid(p_n), pg_temp.tid(case p_role when 1 then 8002 else 8102 end), pg_temp.bt(p_n), 1,
      'judged', p_verdict, p_verdict,
      case when p_verdict = 'no' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
          'reading', 'not_met', 'evidence', 'Gardener at a nursery'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
          'reading', 'cant_tell', 'evidence', null))
      when p_verdict = 'strong' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Led card payment systems.'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Led a team of eight.'))
      else pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Led card payment systems.'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
          'reading', 'cant_tell', 'evidence', null)) end,
      '[]'::jsonb,
      'Judge reason SECRETREASON' || p_n::text || ' on the profile.',
      (select prompt_row.id from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = 'autonomous_sourcing_judgement'),
      pg_temp.tid(p_role * 100 + 1), pg_temp.sn(p_n), 1, 'senior', 'within');
  end if;
  update app.autonomous_sourcing_results set
    status = case when p_verdict = 'no' then 'hidden' else 'queued' end,
    reject_sample = (p_verdict = 'no')
  where id = pg_temp.rid(p_n);
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer), pg_temp.mk_cycle(integer, integer, integer),
  pg_temp.mk_persona(integer, text, text), pg_temp.mk_osearch(integer),
  pg_temp.mk_result(integer, integer, text, integer, text, text, text, integer) to public;

select pg_temp.mk_role(1, 21);
select pg_temp.mk_role(2, 22);
insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  status_reason, provider_company_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay Exa', 'aurora.example.test', 'recommended', 'queued', null, 'prov-1101'),
  (pg_temp.tid(1201), pg_temp.tid(200), 'Foreign Pay Exa', 'foreign.example.test', 'recommended', 'queued', null, 'prov-1201');
select pg_temp.mk_cycle(8002, 1, 1);
select pg_temp.mk_cycle(8102, 2, 1);
-- Personas P1 and P2 are active, P3 will be retired by a scene. P1 and P3 searched one company, P2 the market.
select pg_temp.mk_osearch(1);
select pg_temp.mk_osearch(2);
select pg_temp.mk_persona(1, 'Payments leads at Aurora', 'company');
select pg_temp.mk_persona(2, 'Staff engineers in the market', 'market');
select pg_temp.mk_persona(3, 'Retired platform leads', 'company');
update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
  retired_at = pg_catalog.now(), retired_by_member_id = pg_temp.tid(11)
where id = pg_temp.pid(3);

-- Role 1's results. 1 to 7 and 16 to 20 were found by persona 1, 8 to 10 by persona 2, 12 to 14 by the
-- retired persona 3 and 15 by the earlier engine. The people are called PersN FamilyN, except 16
-- (Zephyrine Quillfeather), 17 (Al Nord) and 18 (whose profile text names Marblethorpe).
select pg_temp.mk_result(n, 1, v, i, 'Pers' || n::text, 'Family' || n::text)
from (values (1, 'no', 1), (2, 'no', 0), (3, 'no', 2), (4, 'strong', 0), (5, 'maybe', 0),
  (6, 'strong', 0), (7, 'no', 3), (19, 'strong', 0), (20, 'no', 0), (21, 'strong', 0)) as r(n, v, i);
select pg_temp.mk_result(8, 2, 'strong', 1, 'Pers8', 'Family8');
select pg_temp.mk_result(9, 2, 'maybe', 0, 'Pers9', 'Family9');
select pg_temp.mk_result(10, 2, 'maybe', 0, 'Pers10', 'Family10');
select pg_temp.mk_result(n, 3, v, 0, 'Pers' || n::text, 'Family' || n::text)
from (values (12, 'strong'), (13, 'maybe'), (14, 'strong')) as r(n, v);
select pg_temp.mk_result(15, null, 'no', 0, 'Pers15', 'Family15');
select pg_temp.mk_result(16, 1, 'no', 0, 'Zephyrine', 'Quillfeather');
select pg_temp.mk_result(17, 1, 'no', 0, 'Al', 'Nord');
select pg_temp.mk_result(18, 1, 'no', 0, 'Pers18', 'Marblethorpe', 'Marblethorpe led a payments team for four years.');
-- Role 2 has two results of its own, for the isolation cases: a rejection and an approval.
select pg_temp.mk_result(31, null, 'no', 0, 'Pers31', 'Family31', 'Led a payments team for four years.', 2);
select pg_temp.mk_result(32, null, 'strong', 0, 'Pers32', 'Family32', 'Led a payments team for four years.', 2);
reset role;

-- ---------------------------------------------------------------------------
-- Wrappers of the doors, and the decisions Members made
-- ---------------------------------------------------------------------------

-- The decide door for result n as Member 11 on Role r: outcome and whether it stored a decision.
create function pg_temp.dec(p_n integer, p_decision text, p_picks text[] default '{}'::text[], p_role integer default 1)
returns text language sql as $function$
  select door.outcome || ':' || (door.decision_id is not null)::text
  from private.decide_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
    pg_temp.tid(p_role * 100), pg_temp.rid(p_n), p_decision, pg_temp.jid(p_n), null, null, p_picks, null, 4200,
    pg_temp.rk(p_n), pg_temp.corr()) as door
$function$;
create function pg_temp.und(p_decision uuid, p_key integer default 100) returns text language sql as $function$
  select door.outcome
  from private.undo_autonomous_sourcing_review_decision(pg_temp.tid(11), pg_temp.auth(11),
    pg_temp.tid(100), p_decision, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
grant execute on function pg_temp.dec(integer, text, text[], integer), pg_temp.und(uuid, integer) to public;

select pg_temp.as_role('provena_web', pg_catalog.format($c$select pg_temp.dec(%s, %L, %L::text[])$c$, n, d, p))
from (values (1, 'rejected', '{wrong_level}'), (2, 'rejected', '{wrong_company_type}'),
  (3, 'rejected', '{wrong_level}'), (4, 'approved', '{}'), (5, 'approved', '{}'), (6, 'approved', '{}'),
  (7, 'approved', '{}'), (8, 'rejected', '{wrong_level}'), (9, 'rejected', '{location}'),
  (10, 'rejected', '{company_too_strong}'), (12, 'approved', '{}'), (13, 'approved', '{}'),
  (14, 'approved', '{}'), (15, 'rejected', '{wrong_company_type}'), (16, 'rejected', '{wrong_background}'),
  (17, 'rejected', '{wrong_background}'), (18, 'rejected', '{wrong_level}'), (19, 'approved', '{}'),
  (20, 'rejected', '{job_hopper}'), (21, 'approved', '{}')) as decided(n, d, p);
select pg_temp.as_role('provena_web', pg_catalog.format($c$select pg_temp.und(%L::uuid)$c$,
  pg_temp.q(pg_catalog.format($q$select decision_row.id::text from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = %L$q$, pg_temp.rid(21)))));
select pg_temp.as_role('provena_web', pg_catalog.format($c$select pg_temp.dec(%s, %L, %L::text[], 2)$c$, n, d, p))
from (values (31, 'rejected', '{wrong_level}'), (32, 'approved', '{}')) as decided(n, d, p);

-- The decisions are placed in time: result n was decided n minutes ago, except 18, the newest of all.
-- The snapshot of 19 is then redacted, and the person of 20 is suppressed for the Company.
set local role provena_migrator;
alter table app.autonomous_sourcing_review_decisions disable trigger autonomous_sourcing_review_decisions_immutable;
update app.autonomous_sourcing_review_decisions as decision_row
set decided_at = pg_catalog.now() - case when result_row.id = pg_temp.rid(18) then interval '30 seconds'
  else pg_catalog.make_interval(mins => pg_temp.num(result_row.id::text)) end
from app.autonomous_sourcing_results as result_row
where result_row.id = decision_row.result_id;
alter table app.autonomous_sourcing_review_decisions enable trigger autonomous_sourcing_review_decisions_immutable;
update app.person_profile_snapshots set profile_json = '{"redacted": true}'::jsonb,
  profile_redacted_at = pg_catalog.now() where id = pg_temp.sn(19);
insert into app.company_suppressions (company_id, person_id, reason, source_type, created_by_actor_kind,
  created_by_member_id) values (pg_temp.tid(21), pg_temp.pe(20), 'client_dnc', 'review_fixture', 'member', pg_temp.tid(11));
reset role;

-- ---------------------------------------------------------------------------
-- A learning run: queued by the cron, claimed, and begun through the persona-aware door
-- ---------------------------------------------------------------------------

-- Queues the run of Role 1, claims it and keeps its id and claim token. The learning prompt version 1 is
-- the active one, as the migrations leave it.
create function pg_temp.start_run() returns text language plpgsql as $function$
declare run_id uuid; token uuid;
begin
  perform pg_temp.as_role('provena_worker', pg_catalog.format(
    'select count(*)::text from private.enqueue_due_autonomous_sourcing_learning_runs(25, %L)', pg_temp.corr()));
  run_id := pg_temp.q(pg_catalog.format($q$select run_row.id::text from app.autonomous_sourcing_learning_runs as run_row
    where run_row.role_id = %L order by run_row.created_at desc limit 1$q$, pg_temp.tid(100)))::uuid;
  token := pg_temp.as_role('provena_worker', pg_catalog.format(
    'select claimed.claim_token::text from private.claim_autonomous_sourcing_learning_run(%L) as claimed', run_id))::uuid;
  perform pg_temp.keep('run', run_id::text);
  perform pg_temp.keep('token', token::text);
  return run_id::text;
end
$function$;
-- Begins an attempt through the persona-aware door; keeps the answer and the AI run it wrote.
create function pg_temp.begin4() returns text language plpgsql as $function$
declare answer text;
begin
  answer := pg_temp.as_role('provena_worker', pg_catalog.format(
    'select pg_catalog.to_jsonb(begun)::text from private.begin_autonomous_sourcing_learning_attempt_v4(%L, %L) as begun',
    pg_temp.kv('run'), pg_temp.kv('token')));
  perform pg_temp.keep('ctx', answer);
  perform pg_temp.keep('ai', answer::jsonb ->> 'ai_run_id');
  return answer::jsonb ->> 'outcome';
end
$function$;
-- The context the last attempt returned, at a path.
create function pg_temp.ctx(p_path text[]) returns text language sql as $function$
  select (pg_temp.kv('ctx')::jsonb #> ('{context_json,' || pg_catalog.array_to_string(p_path, ',') || '}')::text[])::text
$function$;
-- The number the agent knew the decision of result n by in this run.
create function pg_temp.dn(p_n integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select snapshot_row.ref_number::text
    from app.autonomous_sourcing_learning_run_decisions as snapshot_row
    join app.autonomous_sourcing_review_decisions as decision_row on decision_row.id = snapshot_row.decision_id
    where snapshot_row.run_id = %L and decision_row.result_id = %L$q$, pg_temp.kv('run'), pg_temp.rid(p_n)))::integer
$function$;
create function pg_temp.zero_counts() returns jsonb language sql as $function$
  select '{"droppedDismissed": 0, "droppedDuplicate": 0, "droppedMixedOutcome": 0, "droppedOverLimit": 0,
    "droppedPersonaMismatch": 0, "droppedPersonalData": 0, "droppedProtected": 0, "droppedUncited": 0}'::jsonb
$function$;
-- A line of an answer.
create function pg_temp.ln(p_based integer, p_text text, p_decisions integer[], p_persona integer default null)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('basedOnLine', p_based, 'decisions', pg_catalog.to_jsonb(p_decisions),
    'persona', p_persona, 'text', p_text)
$function$;
-- Completes the kept attempt with these lines, as the worker; keeps and returns the door's answer.
create function pg_temp.complete(p_lines jsonb, p_counts jsonb default null) returns text language plpgsql as $function$
declare answer text;
begin
  answer := pg_temp.as_role('provena_worker', pg_catalog.format(
    $q$select pg_catalog.to_jsonb(done)::text from private.complete_autonomous_sourcing_learning_run_v2(
      %L, %L, %L, %L::jsonb, %L::jsonb, 20000, 3000, 70000, 'calculated') as done$q$,
    pg_temp.kv('run'), pg_temp.kv('token'), pg_temp.kv('ai'),
    pg_catalog.jsonb_build_object('lines', p_lines), coalesce(p_counts, pg_temp.zero_counts())));
  perform pg_temp.keep('done', answer);
  return answer;
end
$function$;
-- The newest version of Role 1's learnings, as a column.
create function pg_temp.vq(p_sql text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$with newest as (
      select version_row.id, version_row.version_number from app.autonomous_sourcing_learning_versions as version_row
      where version_row.role_id = %L order by version_row.version_number desc limit 1)
    %s$q$, pg_temp.tid(100), p_sql))
$function$;
grant execute on function pg_temp.start_run(), pg_temp.begin4(), pg_temp.ctx(text[]), pg_temp.dn(integer),
  pg_temp.zero_counts(), pg_temp.ln(integer, text, integer[], integer),
  pg_temp.complete(jsonb, jsonb), pg_temp.vq(text) to public;

-- Version 2 of the prompt is switched on for a scene, version 1 off, with the immutability trigger lifted for
-- one statement.
create function pg_temp.use_prompt(p_version integer) returns text language plpgsql as $function$
begin
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions set activated_at = null where capability = 'autonomous_sourcing_learning';
  update app.ai_prompt_versions set activated_at = pg_catalog.now()
  where capability = 'autonomous_sourcing_learning' and version_number = p_version;
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  return 'v' || p_version::text;
end
$function$;
-- The base version of Role 1's learnings, written by a Member: a Member line about persona 1 and an agent
-- line about persona 2. The pointer names it.
create function pg_temp.base_version() returns text language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source, policy_version_id,
    created_by_member_id, line_count)
  values (pg_temp.tid(9001), pg_temp.tid(100), 1, 'human_edit',
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row order by policy_row.version_number desc limit 1),
    pg_temp.tid(11), 2);
  insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal, stable_key,
    display_text, origin_kind, created_by_member_id, role_persona_id) values
    (pg_temp.tid(9101), pg_temp.tid(100), pg_temp.tid(9001), 0, 'human:' || pg_temp.tid(9101)::text,
      'Prefer people who ran a team.', 'human', pg_temp.tid(11), pg_temp.pid(1)),
    (pg_temp.tid(9102), pg_temp.tid(100), pg_temp.tid(9001), 1, 'agent:old-line',
      'Agency backgrounds are rejected.', 'agent', null, pg_temp.pid(2));
  insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
  values (pg_temp.tid(100), pg_temp.tid(9001), 1);
  return 'base';
end
$function$;
grant execute on function pg_temp.use_prompt(integer), pg_temp.base_version() to public;

-- ---------------------------------------------------------------------------
-- The begin door: what the agent reads
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(array[
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.kv('ctx')::jsonb ->> 'prompt_version_number'$q$,
    $q$select ((pg_temp.kv('ctx')::jsonb ->> 'prompt_version_id') = 'a9000000-0000-4000-8000-000000000001')::text$q$,
    $q$select pg_temp.ctx(array['personas'])$q$,
    $q$select pg_catalog.jsonb_array_length(pg_temp.kv('ctx')::jsonb -> 'context_json' -> 'decisions')::text$q$,
    $q$select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name)
      from pg_catalog.jsonb_object_keys(pg_temp.kv('ctx')::jsonb -> 'context_json' -> 'decisions' -> 0) as key_row(key_name)$q$,
    $q$select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name)
      from pg_catalog.jsonb_object_keys(pg_temp.kv('ctx')::jsonb -> 'context_json') as key_row(key_name)$q$,
    $q$select pg_temp.q('select (input_manifest_json ->> ''promptVersionNumber'') || '':'' || (input_manifest_json ->> ''personaCount'')
      from app.ai_runs where id = ''' || pg_temp.kv('ai') || '''')$q$]),
  'true | admitted | 1 | true | [{"label": "Payments leads at Aurora", "active": true, "number": 1}, '
  || '{"label": "Staff engineers in the market", "active": true, "number": 2}, '
  || '{"label": "Retired platform leads", "active": false, "number": 3}] | 19 | '
  || 'decision,inferredMustHaves,judgeVerdict,kind,note,number,persona,personaLabel,quickPicks,source,targetCompany | '
  || 'decisions,dismissedLines,limits,lines,personas,roleBrain | 1:3',
  'with version 1 active the begin door admits, names version 1, lists the personas by when they were written, retired one included and marked, and gives each decision exactly its eleven keys');

select is(pg_temp.scene(array[
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    -- Result 1 is a company search of persona 1 whose judge read no must-have as inferred; 3 had two inferred; 7 had
    -- one inferred and one that could not be read; 8 is a market search of persona 2; 12 belongs to the retired
    -- persona 3; 15 was found by the earlier engine.
    $q$select pg_catalog.string_agg(coalesce(entry.value ->> 'persona', '-') || '/' || coalesce(entry.value ->> 'source', '-') || '/'
        || coalesce(entry.value ->> 'inferredMustHaves', '-') || '/' || coalesce(entry.value ->> 'personaLabel', '-'),
        ' ; ' order by (entry.value ->> 'number')::integer)
      from pg_catalog.jsonb_array_elements(pg_temp.kv('ctx')::jsonb -> 'context_json' -> 'decisions') as entry(value)
      where (entry.value ->> 'number')::integer = any (array[pg_temp.dn(1), pg_temp.dn(3), pg_temp.dn(7), pg_temp.dn(8), pg_temp.dn(12), pg_temp.dn(15)])$q$,
    $q$select coalesce(pg_temp.dn(21)::text, 'none')$q$]),
  'true | admitted | 1/company/1/Payments leads at Aurora ; 1/company/2/Payments leads at Aurora ; 1/company/1/Payments leads at Aurora ; 2/market/1/Staff engineers in the market ; 3/company/0/Retired platform leads ; -/-/-/- | none',
  'each decision carries the persona that found the person, its label, the scope of the search and the inferred must-haves, an unreadable one not counted, an earlier engine''s none of them, and the undone approval is not read');
select is(pg_temp.scene(array[
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select (strpos(pg_temp.kv('ctx'), 'SECRETREASON') > 0
      or strpos(pg_temp.kv('ctx'), 'Led a payments team') > 0 or strpos(pg_temp.kv('ctx'), 'Payments Lead"') > 0
      or strpos(pg_temp.kv('ctx'), 'Zephyrine') > 0 or strpos(pg_temp.kv('ctx'), 'Quillfeather') > 0
      or strpos(pg_temp.kv('ctx'), 'Marblethorpe') > 0 or strpos(pg_temp.kv('ctx'), 'Family') > 0
      or strpos(pg_temp.kv('ctx'), 'Pers1') > 0 or strpos(pg_temp.kv('ctx'), 'photos.example') > 0)::text$q$,
    $q$select (pg_temp.kv('ctx') ~ '"(reason|profile|profileText|title|headline|fullName|firstName|lastName|willingness|moveRead)"')::text$q$]),
  'true | admitted | false | false',
  'the context holds no judge reason, profile text, title, headline, name, link or willingness read, and no key for any');

-- A second attempt of the same run, after the first was recorded as an invalid answer.
select is(pg_temp.scene(array[
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      'select recorded.outcome from private.record_autonomous_sourcing_learning_attempt(%L, %L, ''output_invalid'', null, 100, 100, null, ''unknown'') as recorded',
      pg_temp.kv('run'), pg_temp.kv('ai')))$q$,
    $q$update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
      retired_at = pg_catalog.now(), retired_by_member_id = pg_temp.tid(11) where id = pg_temp.pid(2)
      returning 'retired'$q$,
    $q$insert into app.autonomous_sourcing_role_personas (id, role_id, created_at)
      values (pg_temp.pid(4), pg_temp.tid(100), pg_catalog.now() - interval '1 minute') returning 'added'$q$,
    $q$select pg_temp.keep('token', pg_temp.as_role('provena_worker', pg_catalog.format(
      'select claimed.claim_token::text from private.claim_autonomous_sourcing_learning_run(%L) as claimed', pg_temp.kv('run'))))
      is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.ctx(array['personas'])$q$]),
  'true | admitted | retry | retired | added | true | admitted | '
  || '[{"label": "Payments leads at Aurora", "active": true, "number": 1}, '
  || '{"label": "Staff engineers in the market", "active": false, "number": 2}, '
  || '{"label": "Retired platform leads", "active": false, "number": 3}]',
  'the second attempt reads the same refs after one persona is retired and another written: the retired one is marked, the new one has no decision and is not listed');

-- The prompt the attempt loads decides what it is told.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.kv('ctx')::jsonb ->> 'prompt_version_number'$q$,
    $q$select ((pg_temp.kv('ctx')::jsonb ->> 'prompt_version_id') = 'a9000000-0000-4000-8000-000000000002')::text$q$,
    $q$select (pg_temp.kv('ctx')::jsonb -> 'output_schema_json' -> 'properties' ? 'examples')::text$q$,
    $q$select (pg_temp.kv('ctx')::jsonb ->> 'prompt_template') like 'Learn from a recruiting team%personaRef%'$q$]),
  'v2 | true | admitted | 2 | true | false | true',
  'with version 2 active the door names version 2 and returns its template and schema');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(1)$q$,
    $q$insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default, prompt_template,
        output_schema_json, schema_hash, reasoning_effort, activated_at)
      select pg_temp.tid(9500), prompt_row.capability, 3, prompt_row.provider, prompt_row.model_default,
        'a version no door reads', prompt_row.output_schema_json, prompt_row.schema_hash, prompt_row.reasoning_effort, null
      from app.ai_prompt_versions as prompt_row where prompt_row.id = 'a9000000-0000-4000-8000-000000000001'
      returning 'seeded'$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.use_prompt(3)$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select (pg_temp.kv('ctx')::jsonb ->> 'ai_run_id') is null$q$,
    $q$select count(*)::text from app.ai_runs where capability = 'autonomous_sourcing_learning'$q$,
    $q$select attempt_count::text || ':' || status from app.autonomous_sourcing_learning_runs where id = pg_temp.kv('run')::uuid$q$]),
  'v1 | seeded | true | v3 | prompt_unavailable | true | 0 | 0:drafting',
  'a prompt that is neither version 1 nor version 2 is refused before anything is written: no AI run and no attempt');

-- A run that is not the caller's, or a claim that is not held, falls through to the earlier door's answers.
select is(pg_temp.scene(array[
    $q$select pg_temp.as_role('provena_worker', 'select begun.outcome from private.begin_autonomous_sourcing_learning_attempt_v4(null, null) as begun')$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format('select begun.outcome from private.begin_autonomous_sourcing_learning_attempt_v4(%L, %L) as begun', pg_temp.tid(9999), pg_temp.tid(9998)))$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format('select begun.outcome from private.begin_autonomous_sourcing_learning_attempt_v4(%L, %L) as begun', pg_temp.kv('run'), pg_temp.tid(9998)))$q$]),
  'invalid_request | not_found | true | stale',
  'a missing argument, an unknown run and a claim that is not held are refused as the earlier door refuses them');
-- ---------------------------------------------------------------------------
-- The completion door: the persona on a line, the name check, the guards, the examples
-- ---------------------------------------------------------------------------

-- What the last completion answered: outcome, Member lines kept, lines written, examples written, names dropped.
create function pg_temp.done() returns text language sql as $function$
  select (pg_temp.kv('done')::jsonb ->> 'outcome') || ':' || coalesce(pg_temp.kv('done')::jsonb ->> 'human_lines_kept', '-')
    || ':' || coalesce(pg_temp.kv('done')::jsonb ->> 'lines_written', '-')
    || ':' || coalesce(pg_temp.kv('done')::jsonb ->> 'examples_written', '-')
    || ':' || coalesce(pg_temp.kv('done')::jsonb ->> 'dropped_named_person', '-')
$function$;
-- The state of the kept run after a completion: run status and error, AI run status and error.
create function pg_temp.settled() returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select run_row.status || '/' || coalesce(run_row.error_code, '-') || '/'
      || ai_row.status::text || '/' || coalesce(ai_row.error_code, '-')
    from app.autonomous_sourcing_learning_runs as run_row
    join app.ai_runs as ai_row on ai_row.id = run_row.current_ai_run_id where run_row.id = %L$q$, pg_temp.kv('run')))
$function$;
-- Whether Role 1 has a version beyond what it started with.
create function pg_temp.versions() returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_learning_versions
    where role_id = %L$q$, pg_temp.tid(100)))
$function$;
-- The result numbers of the examples of the newest version, in order, with their kinds.
create function pg_temp.examples() returns text language sql as $function$
  select pg_temp.vq($q$select coalesce(pg_catalog.string_agg(pg_temp.num(decision_row.result_id::text)::text || ':' || example_row.kind,
      ' ' order by example_row.ordinal), '-')
    from newest join app.autonomous_sourcing_learning_examples as example_row on example_row.learnings_version_id = newest.id
    join app.autonomous_sourcing_review_decisions as decision_row on decision_row.id = example_row.decision_id$q$)
$function$;
grant execute on function pg_temp.done(), pg_temp.settled(), pg_temp.versions(), pg_temp.examples() to public;

-- A version 2 run with a line about persona 1 that cites three of its rejections.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level of seniority.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1),
      pg_temp.ln(null, 'Approved when they ran the whole team.', array[pg_temp.dn(4), pg_temp.dn(5), pg_temp.dn(6)], null))) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.settled()$q$,
    $q$select pg_temp.vq($q2$select pg_catalog.string_agg(coalesce((select persona_row.id = pg_temp.pid(1)
        from app.autonomous_sourcing_role_personas as persona_row where persona_row.id = line_row.role_persona_id)::text, 'none'),
        ',' order by line_row.ordinal)
      from newest join app.autonomous_sourcing_learning_lines as line_row on line_row.learnings_version_id = newest.id$q2$)$q$,
    $q$select pg_temp.vq($q2$select pg_catalog.string_agg(line_row.origin_kind || ':' || line_row.display_text, ' | ' order by line_row.ordinal)
      from newest join app.autonomous_sourcing_learning_lines as line_row on line_row.learnings_version_id = newest.id$q2$)$q$]),
  'v2 | true | admitted | true | completed:0:2:10:0 | completed/-/succeeded/- | true,none | '
  || 'agent:Rejected for the wrong level of seniority. | agent:Approved when they ran the whole team.',
  'a line about persona 1 that cites three decisions persona 1 found is stored with that persona, and a line about none keeps none');

-- The examples follow the rule: newest approval and rejection, then overrules newest first, then
-- approvals and rejections alternately, never a redacted, suppressed or name-bearing profile.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete('[]'::jsonb) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.examples()$q$]),
  'v2 | true | admitted | true | completed:0:0:10:0 | '
  || '4:approval 1:reject 7:overrule 8:overrule 5:approval 2:reject 6:approval 3:reject 12:approval 9:reject',
  'the examples are the newest approval, the newest rejection, the overrules newest first and then approvals and rejections alternately, ten at most, and none of the redacted 19, the suppressed 20 or the name-bearing 18');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_catalog.string_agg(pg_temp.num(decision_row.result_id::text)::text || ':' || pick_row.kind || ':' || pick_row.ordinal::text, ' ' order by pick_row.ordinal)
      from private.autonomous_sourcing_learning_example_picks(pg_temp.kv('run')::uuid, 3) as pick_row
      join app.autonomous_sourcing_review_decisions as decision_row on decision_row.id = pick_row.decision_id$q$,
    $q$select count(*)::text from private.autonomous_sourcing_learning_example_picks(pg_temp.kv('run')::uuid, 0)$q$,
    $q$select count(*)::text from private.autonomous_sourcing_learning_example_picks(pg_temp.kv('run')::uuid, 500)$q$,
    $q$select count(*)::text from private.autonomous_sourcing_learning_example_picks(pg_temp.tid(9999), 10)$q$]),
  'v2 | true | admitted | 4:approval:0 1:reject:1 7:overrule:2 | 0 | 16 | 0',
  'a limit cuts the same order short, a limit of none picks none, every usable decision is a candidate without one, and an unknown run has none');

-- The kind of each stored example comes from the run's snapshot, and a version never keeps a decision twice.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete('[]'::jsonb) is not null$q$,
    $q$select pg_temp.vq($q2$select (count(*) = count(distinct example_row.decision_id))::text || ':' || (count(*) filter (where example_row.kind <> snapshot_row.kind))::text
      from newest join app.autonomous_sourcing_learning_examples as example_row on example_row.learnings_version_id = newest.id
      join app.autonomous_sourcing_learning_run_decisions as snapshot_row on snapshot_row.decision_id = example_row.decision_id
        and snapshot_row.run_id = pg_temp.kv('run')::uuid$q2$)$q$]),
  'v2 | true | admitted | true | true:0', 'each stored example appears once and has the kind its snapshot row has');

-- A decision undone after the snapshot is no example.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.as_role('provena_web', pg_catalog.format($c$select pg_temp.und(%L::uuid, 101)$c$,
      pg_temp.q(pg_catalog.format($q2$select decision_row.id::text from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.result_id = %L and decision_row.supersedes_decision_id is null$q2$, pg_temp.rid(4)))))$q$,
    $q$select pg_temp.complete('[]'::jsonb) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.examples()$q$]),
  'v2 | true | admitted | undone | true | completed:0:0:10:0 | '
  || '5:approval 1:reject 7:overrule 8:overrule 6:approval 2:reject 12:approval 3:reject 13:approval 9:reject',
  'the approval undone after the snapshot is not an example, and the next one takes its place');

-- Names: the first or last name of a person in the run's decisions, cited or not.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Candidates like zephyrine keep being rejected.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1),
      pg_temp.ln(null, 'People such as QUILLFEATHER were rejected for the level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], null),
      pg_temp.ln(null, 'Marblethorpe was rejected too.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], null),
      pg_temp.ln(null, 'Annual Alignment reviews stall for the level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], null),
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1))) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.vq($q2$select pg_catalog.string_agg(line_row.display_text, ' | ' order by line_row.ordinal)
      from newest join app.autonomous_sourcing_learning_lines as line_row on line_row.learnings_version_id = newest.id$q2$)$q$,
    $q$select (output_json::text ~* '(zephyrine|quillfeather|marblethorpe)')::text || ':' || jsonb_array_length(output_json -> 'lines')::text
      from app.ai_runs where id = pg_temp.kv('ai')::uuid$q$,
    $q$select (select count(*) from app.autonomous_sourcing_learning_lines where display_text ~* '(zephyrine|quillfeather|marblethorpe)')::text
      || ':' || (select count(*) from app.ai_runs where output_json::text ~* '(zephyrine|quillfeather|marblethorpe)')::text
      || ':' || (select count(*) from app.job_runs where output_summary_json::text ~* '(zephyrine|quillfeather|marblethorpe)')::text
      || ':' || (select count(*) from app.audit_events where after_json::text ~* '(zephyrine|quillfeather|marblethorpe)')::text$q$,
    $q$select run_row.dropped_named_person::text || ':' || run_row.lines_written::text || ':' || run_row.dropped_persona_mismatch::text
      from app.autonomous_sourcing_learning_runs as run_row where run_row.id = pg_temp.kv('run')::uuid$q$,
    $q$select (job_row.output_summary_json ->> 'droppedNamedPerson') || ':' ||
      (select (audit_row.after_json ->> 'droppedNamedPerson') from app.audit_events as audit_row
        where audit_row.action = 'autonomous_sourcing.learnings_updated' order by audit_row.occurred_at desc limit 1)
      from app.job_runs as job_row where job_row.id = (select run_row.job_run_id from app.autonomous_sourcing_learning_runs as run_row
        where run_row.id = pg_temp.kv('run')::uuid)$q$]),
  'v2 | true | admitted | true | completed:0:2:10:3 | Annual Alignment reviews stall for the level. | Rejected for the wrong level. | '
  || 'false:2 | 0:0:0:0 | 3:2:0 | 3:3',
  'a line with a person''s first or last name, in any case and cited or not, is dropped and counted, and is stored nowhere: not in the lines, the AI run, the job summary or the audit row, and "Al" does not match Annual or Alignment');
-- ---------------------------------------------------------------------------
-- The completion door refuses what it re-checks
-- ---------------------------------------------------------------------------

-- A line about persona 1 that cites a decision persona 2 found, one that cites a decision no persona found,
-- one about a persona the run never listed, two citations, a mix of outcomes and a repeated citation: each
-- refuses the whole completion, ends the run and the AI run and writes no version.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.versions()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(8)], 1))) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.settled()$q$,
    $q$select pg_temp.versions()$q$]),
  'v2 | true | admitted | 0 | true | completion_refused:-:-:-:- | failed/completion_refused/failed/completion_refused | 0',
  'a line about persona 1 that cites a decision persona 2 found is refused whole: the run and the AI run fail and no version is written');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(15)], 1))) is not null$q$,
    $q$select pg_temp.done()$q$]),
  'v2 | true | admitted | true | completion_refused:-:-:-:-',
  'a line about a persona that cites a decision no persona found is refused');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 9))) is not null$q$,
    $q$select pg_temp.done()$q$]),
  'v2 | true | admitted | true | completion_refused:-:-:-:-',
  'a line about a persona number the run never listed is refused');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2)], 1))) is not null$q$,
    $q$select pg_temp.done()$q$]),
  'v2 | true | admitted | true | completion_refused:-:-:-:-',
  'a line that cites two decisions is refused: the minimum of three is held in SQL too');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Mixed outcomes.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(4)], null))) is not null$q$,
    $q$select pg_temp.done()$q$]),
  'v2 | true | admitted | true | completion_refused:-:-:-:-',
  'a line that cites an approval and rejections is refused');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Repeated citation.', array[pg_temp.dn(1), pg_temp.dn(1), pg_temp.dn(2)], null))) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'A decision that is not the run''s.', array[pg_temp.dn(1), pg_temp.dn(2), 400], null))) is not null$q$,
    $q$select pg_temp.done()$q$]),
  'v2 | true | admitted | true | completion_refused:-:-:-:- | true | replayed:-:-:-:-',
  'a line that cites one decision twice or a decision the run never read is refused, and the call is then replayed');
-- A named line is dropped before the rules run, so it never causes a refusal.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Zephyrine was rejected.', array[pg_temp.dn(1)], 7),
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1))) is not null$q$,
    $q$select pg_temp.done()$q$]),
  'v2 | true | admitted | true | completed:0:1:10:1',
  'a line that names a person is dropped before every other rule, so one that would also have been refused does not end the run');
-- A version 1 prompt takes no persona, and the call is not settled: nothing changes.
select is(pg_temp.scene(array[
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1))) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.settled()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], null))) is not null$q$,
    $q$select pg_temp.done()$q$]),
  'true | admitted | true | invalid_request:-:-:-:- | drafting/-/processing/- | true | completed:0:1:10:0',
  'a line with a persona under the version 1 prompt is invalid_request and settles nothing; the same line with none completes through the same door, with the examples chosen by the database');
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      $c$select done.outcome from private.complete_autonomous_sourcing_learning_run_v2(%L, %L, %L,
        '{"lines": [], "examples": []}'::jsonb, %L::jsonb, 1, 1, 1, 'calculated') as done$c$,
      pg_temp.kv('run'), pg_temp.kv('token'), pg_temp.kv('ai'), pg_temp.zero_counts()))$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      $c$select done.outcome from private.complete_autonomous_sourcing_learning_run_v2(%L, %L, %L,
        '{"lines": [{"basedOnLine": null, "decisions": [1,2,3], "text": "x"}]}'::jsonb, %L::jsonb, 1, 1, 1, 'calculated') as done$c$,
      pg_temp.kv('run'), pg_temp.kv('token'), pg_temp.kv('ai'), pg_temp.zero_counts()))$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      $c$select done.outcome from private.complete_autonomous_sourcing_learning_run_v2(%L, %L, %L,
        '{"lines": []}'::jsonb, '{"examplesFilled": 0}'::jsonb, 1, 1, 1, 'calculated') as done$c$,
      pg_temp.kv('run'), pg_temp.kv('token'), pg_temp.kv('ai')))$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      $c$select done.outcome from private.complete_autonomous_sourcing_learning_run_v2(%L, %L, %L,
        '{"lines": []}'::jsonb, %L::jsonb, 1, 1, 1, 'calculated') as done$c$,
      pg_temp.tid(9990), pg_temp.kv('token'), pg_temp.kv('ai'), pg_temp.zero_counts()))$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      $c$select done.outcome from private.complete_autonomous_sourcing_learning_run_v2(%L, %L, %L,
        '{"lines": []}'::jsonb, %L::jsonb, 1, 1, 1, 'calculated') as done$c$,
      pg_temp.kv('run'), pg_temp.tid(9991), pg_temp.kv('ai'), pg_temp.zero_counts()))$q$,
    $q$select pg_temp.settled()$q$]),
  'v2 | true | admitted | invalid_request | invalid_request | invalid_request | not_found | stale | drafting/-/cancelled/claim_lost',
  'an answer with examples, a line without a persona key and counts of the first door are invalid requests; an unknown run is not found; a claim that is not held settles the cost and keeps nothing');

-- ---------------------------------------------------------------------------
-- Member lines, a Member's save and a replay
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.base_version()$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(2, 'Agency backgrounds are rejected at the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1))) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.vq($q2$select pg_catalog.string_agg(line_row.origin_kind || ':' || line_row.display_text || ':'
        || coalesce((select persona_row.id = pg_temp.pid(1) from app.autonomous_sourcing_role_personas as persona_row
          where persona_row.id = line_row.role_persona_id)::text, 'none') || ':'
        || (line_row.stable_key = base_line.stable_key)::text || ':' || coalesce(line_row.edited_from_line_id::text = base_line.id::text, false)::text,
        ' | ' order by line_row.ordinal)
      from newest join app.autonomous_sourcing_learning_lines as line_row on line_row.learnings_version_id = newest.id
      join app.autonomous_sourcing_learning_lines as base_line on base_line.learnings_version_id = pg_temp.tid(9001)
        and base_line.ordinal = line_row.ordinal$q2$)$q$]),
  'v2 | base | true | admitted | true | completed:1:1:10:0 | '
  || 'human:Prefer people who ran a team.:true:true:false | '
  || 'agent:Agency backgrounds are rejected at the wrong level.:true:true:true',
  'the Member line is copied byte for byte with its persona and stable key; the agent line that rewrites an agent line keeps its key and takes the persona the agent named');

select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.base_version()$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.as_role('provena_web', pg_catalog.format(
      $c$select edited.outcome from private.edit_autonomous_sourcing_learnings(%L, %L, %L, %L, 1,
        pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('sourceLineId', %L, 'text', 'Prefer people who ran a team.'),
          pg_catalog.jsonb_build_object('sourceLineId', %L, 'text', 'Reworded by a Member.')), %L, %L) as edited$c$,
      pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(100), pg_temp.tid(9001), pg_temp.tid(9101), pg_temp.tid(9102),
      pg_temp.rk(200), pg_temp.corr()))$q$,
    $q$select pg_temp.complete('[]'::jsonb) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.settled()$q$,
    $q$select pg_temp.versions()$q$]),
  'v2 | base | true | admitted | edited | true | superseded:-:-:-:- | superseded/-/cancelled/stale_superseded | 2',
  'a Member''s save that lands first supersedes the completion');

select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete('[]'::jsonb) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.complete('[]'::jsonb) is not null$q$,
    $q$select pg_temp.done()$q$,
    $q$select pg_temp.versions()$q$]),
  'v2 | true | admitted | true | completed:0:0:10:0 | true | replayed:-:-:-:- | 1',
  'a second completion of the same attempt is replayed and writes nothing');

-- The new doors write no outbox event and move no persona counter, and the counts the run keeps are the application''s.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select (pg_temp.keep('before', (select count(*)::text from app.outbox_events) || ':' || (select count(*)::text from app.idempotency_records)
      || ':' || (select coalesce(sum(found_count + code_passed_count + strong_count + maybe_count + no_count + approved_count + rejected_count), 0)::text
        from app.autonomous_sourcing_role_personas) || ':' || (select coalesce(sum(queued_count + judged_count), 0)::text
        from app.autonomous_sourcing_cycles)) is not null)::text$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1)),
      '{"droppedDismissed": 1, "droppedDuplicate": 2, "droppedMixedOutcome": 3, "droppedOverLimit": 4,
        "droppedPersonaMismatch": 5, "droppedPersonalData": 6, "droppedProtected": 7, "droppedUncited": 8}'::jsonb) is not null$q$,
    $q$select ((select count(*)::text from app.outbox_events) || ':' || (select count(*)::text from app.idempotency_records)
      || ':' || (select coalesce(sum(found_count + code_passed_count + strong_count + maybe_count + no_count + approved_count + rejected_count), 0)::text
        from app.autonomous_sourcing_role_personas) || ':' || (select coalesce(sum(queued_count + judged_count), 0)::text
        from app.autonomous_sourcing_cycles)) = pg_temp.kv('before')$q$,
    $q$select run_row.dropped_dismissed::text || run_row.dropped_duplicate::text || run_row.dropped_mixed_outcome::text
      || run_row.dropped_over_limit::text || run_row.dropped_persona_mismatch::text || run_row.dropped_personal_data::text
      || run_row.dropped_protected::text || run_row.dropped_uncited::text || ':' || run_row.dropped_named_person::text
      || ':' || run_row.examples_filled::text
      from app.autonomous_sourcing_learning_runs as run_row where run_row.id = pg_temp.kv('run')::uuid$q$,
    $q$select (audit_row.after_json -> 'counts')::text from app.audit_events as audit_row
      where audit_row.action = 'autonomous_sourcing.learnings_updated' order by audit_row.occurred_at desc limit 1$q$]),
  'v2 | true | admitted | true | true | true | 12345678:0:0 | {"droppedUncited": 8, "droppedDismissed": 1, "droppedDuplicate": 2, "droppedOverLimit": 4, "droppedProtected": 7, "droppedMixedOutcome": 3, "droppedPersonalData": 6, "droppedPersonaMismatch": 5}',
  'a completion writes no outbox event and no idempotency record, moves no persona or cycle counter, and keeps the application''s counts on the run and in its audit row; the examples it filled are none');
-- ---------------------------------------------------------------------------
-- A Member's edit keeps a line's persona
-- ---------------------------------------------------------------------------

-- The lines of the newest version of Role 1 as origin:text:persona, a persona by its number.
create function pg_temp.newest_lines() returns text language sql as $function$
  select pg_temp.vq($q$select pg_catalog.string_agg(line_row.origin_kind || ':' || line_row.display_text || ':'
      || coalesce((select case persona_row.id when pg_temp.pid(1) then 'p1' when pg_temp.pid(2) then 'p2' end
        from app.autonomous_sourcing_role_personas as persona_row where persona_row.id = line_row.role_persona_id), 'none'),
      ' | ' order by line_row.ordinal)
    from newest join app.autonomous_sourcing_learning_lines as line_row on line_row.learnings_version_id = newest.id$q$)
$function$;
-- A Member's save of Role 1's lines on top of the version and lock given.
create function pg_temp.save(p_version uuid, p_lock bigint, p_lines jsonb, p_key integer) returns text language sql as $function$
  select pg_temp.as_role('provena_web', pg_catalog.format(
    $c$select edited.outcome from private.edit_autonomous_sourcing_learnings(%L, %L, %L, %L, %s, %L::jsonb, %L, %L) as edited$c$,
    pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(100), p_version, p_lock, p_lines, pg_temp.rk(p_key), pg_temp.corr()))
$function$;
grant execute on function pg_temp.newest_lines(), pg_temp.save(uuid, bigint, jsonb, integer) to public;

select is(pg_temp.scene(array[
    $q$select pg_temp.base_version()$q$,
    $q$select pg_temp.save(pg_temp.tid(9001), 1, pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('sourceLineId', pg_temp.tid(9101), 'text', 'Prefer people who ran a team.'),
      pg_catalog.jsonb_build_object('sourceLineId', pg_temp.tid(9102), 'text', 'Reworded by a Member.'),
      pg_catalog.jsonb_build_object('sourceLineId', null, 'text', 'A brand new Member line.')), 200)$q$,
    $q$select pg_temp.newest_lines()$q$,
    $q$select pg_temp.vq('select newest.version_number::text from newest')$q$]),
  'base | edited | human:Prefer people who ran a team.:p1 | human:Reworded by a Member.:p2 | human:A brand new Member line.:none | 2',
  'a Member''s save keeps the persona of an unchanged line and of a line whose text was changed, gives a line added new none, and the changed agent line is now the Member''s');
select is(pg_temp.scene(array[
    $q$select pg_temp.base_version()$q$,
    $q$select pg_temp.save(pg_temp.tid(9001), 1, pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('sourceLineId', pg_temp.tid(9101), 'text', 'Prefer people who ran a team.')), 201)$q$,
    $q$select pg_temp.newest_lines()$q$,
    $q$select pg_temp.vq($q2$select count(*)::text from app.autonomous_sourcing_learning_dismissals as dismissal_row
      join newest on newest.id = dismissal_row.learnings_version_id where dismissal_row.line_id = pg_temp.tid(9102)$q2$)$q$]),
  'base | edited | human:Prefer people who ran a team.:p1 | 1',
  'a line a Member deletes leaves a dismissal as before, and the line that stays keeps its persona');
-- The line an agent wrote with a persona keeps it when a Member rewords it.
select is(pg_temp.scene(array[
    $q$select pg_temp.use_prompt(2)$q$,
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.begin4()$q$,
    $q$select pg_temp.complete(pg_catalog.jsonb_build_array(
      pg_temp.ln(null, 'Rejected for the wrong level.', array[pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3)], 1))) is not null$q$,
    $q$select pg_temp.save(
      (select pointer_row.current_version_id from app.autonomous_sourcing_learnings as pointer_row where pointer_row.role_id = pg_temp.tid(100)),
      (select pointer_row.lock_version from app.autonomous_sourcing_learnings as pointer_row where pointer_row.role_id = pg_temp.tid(100)),
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'sourceLineId', (select line_row.id from app.autonomous_sourcing_learning_lines as line_row
          join app.autonomous_sourcing_learnings as pointer_row on pointer_row.current_version_id = line_row.learnings_version_id
          where pointer_row.role_id = pg_temp.tid(100) and line_row.ordinal = 0),
        'text', 'Reworded by a Member.')), 202)$q$,
    $q$select pg_temp.newest_lines()$q$]),
  'v2 | true | admitted | true | edited | human:Reworded by a Member.:p1',
  'a Member who rewords a line the agent tagged with a persona keeps the tag');
-- A line cannot be given a persona after it is written, nor one of another Role.
select is(pg_temp.scene(array[
    $q$select pg_temp.base_version()$q$,
    $q$select pg_temp.trap('update app.autonomous_sourcing_learning_lines set role_persona_id = null where id = ' || quote_literal(pg_temp.tid(9101)))$q$,
    $q$select pg_temp.trap('insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal, stable_key, display_text,
      origin_kind, created_by_member_id, role_persona_id) values (' || quote_literal(pg_temp.tid(9199)) || ', ' || quote_literal(pg_temp.tid(100)) || ', '
      || quote_literal(pg_temp.tid(9001)) || ', 2, ''human:x'', ''Another''''s persona.'', ''human'', ' || quote_literal(pg_temp.tid(11)) || ', '
      || quote_literal(pg_temp.pid(1)) || ')')$q$]),
  'base | 55000 | ok',
  'a line is immutable, so its persona cannot change, and a persona of the same Role is accepted');
select is(pg_temp.scene(array[
    $q$select pg_temp.base_version()$q$,
    $q$insert into app.autonomous_sourcing_role_personas (id, role_id) values (pg_temp.tid(9301), pg_temp.tid(200)) returning 'persona'$q$,
    $q$select pg_temp.trap('insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal, stable_key, display_text,
      origin_kind, created_by_member_id, role_persona_id) values (' || quote_literal(pg_temp.tid(9198)) || ', ' || quote_literal(pg_temp.tid(100)) || ', '
      || quote_literal(pg_temp.tid(9001)) || ', 3, ''human:y'', ''A persona of another Role.'', ''human'', ' || quote_literal(pg_temp.tid(11)) || ', '
      || quote_literal(pg_temp.tid(9301)) || ')')$q$]),
  'base | persona | autonomous_sourcing_learning_lines_persona_fkey',
  'a line that names a persona of another Role is refused by the foreign key');
-- ---------------------------------------------------------------------------
-- The fit judge's examples
-- ---------------------------------------------------------------------------

-- A learnings version written by a completion, a judging round of Role 1 that pinned it, and a claimed
-- batch that judges result p_result with an open AI run of the first turn. The batch's claim token is
-- tid(9700), the AI run tid(9600) and the batch tid(5099).
create function pg_temp.fit_setup(p_result integer, p_pin boolean default true) returns text language plpgsql as $function$
begin
  perform pg_temp.use_prompt(2);
  perform pg_temp.start_run();
  perform pg_temp.begin4();
  perform pg_temp.complete('[]'::jsonb);
  perform pg_temp.mk_cycle(8010, 1, 2);
  if p_pin then
    update app.autonomous_sourcing_cycles set learnings_version_id = (pg_temp.kv('done')::jsonb ->> 'version_id')::uuid
    where id = pg_temp.tid(8010);
  end if;
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at)
  values (pg_temp.tid(9600), 'autonomous_sourcing_fit_judge', 'a7000000-0000-4000-8000-000000000001', 'openai', 'gpt-6-sol',
    'processing', 'fit-test-1', pg_catalog.jsonb_build_object('schemaVersion', 1, 'cycleId', pg_temp.tid(8010),
      'batchId', pg_temp.tid(5099), 'attemptNumber', 1, 'turn', 1, 'repairOfAiRunId', null), pg_catalog.now());
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status, claim_token,
    lease_expires_at, result_ids, attempt_count, current_ai_run_id)
  values (pg_temp.tid(5099), pg_temp.tid(100), pg_temp.tid(8010), 99, 'claimed', pg_temp.tid(9700),
    pg_catalog.now() + interval '10 minutes', array[pg_temp.rid(p_result)], 1, pg_temp.tid(9600));
  return 'judging';
end
$function$;
-- A second AI run for the batch: turn 1 of another attempt, or turn 2 repairing the first.
create function pg_temp.fit_next_run(p_turn integer) returns text language plpgsql as $function$
begin
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at)
  values (pg_temp.tid(9601), 'autonomous_sourcing_fit_judge', 'a7000000-0000-4000-8000-000000000001', 'openai', 'gpt-6-sol',
    'processing', 'fit-test-2', pg_catalog.jsonb_build_object('schemaVersion', 1, 'cycleId', pg_temp.tid(8010),
      'batchId', pg_temp.tid(5099), 'attemptNumber', case p_turn when 1 then 2 else 1 end, 'turn', p_turn,
      'repairOfAiRunId', case p_turn when 2 then pg_temp.tid(9600) end), pg_catalog.now());
  update app.autonomous_sourcing_judgement_batches set current_ai_run_id = pg_temp.tid(9601), attempt_count = 2
  where id = pg_temp.tid(5099);
  return 'next';
end
$function$;
create function pg_temp.fit(p_ai uuid default pg_temp.tid(9600), p_token uuid default pg_temp.tid(9700),
  p_batch uuid default pg_temp.tid(5099)) returns text language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    $c$select pg_catalog.to_jsonb(loaded)::text from private.load_autonomous_sourcing_fit_judge_examples(%L, %L, %L) as loaded$c$,
    p_batch, p_token, p_ai))
$function$;
-- The door's answer as outcome and, for each example, the number of its profile, its outcome and its reasons.
create function pg_temp.fit_summary(p_answer text) returns text language sql as $function$
  select (p_answer::jsonb ->> 'outcome') || ':' || coalesce((
    select pg_catalog.string_agg(pg_catalog.regexp_replace(entry.value -> 'profileJson' ->> 'headline', '\D', '', 'g')
      || '/' || (entry.value ->> 'outcome') || '/' || (entry.value ->> 'rejectReasons'), ' ' order by entry.position)
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(p_answer::jsonb -> 'examples_json') = 'array'
      then p_answer::jsonb -> 'examples_json' else '[]'::jsonb end) with ordinality as entry(value, position)), '-')
$function$;
create function pg_temp.manifest_ids(p_ai uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(pg_catalog.string_agg(pg_temp.num(decision_row.result_id::text)::text, ',' order by listed.position), '-')
    from app.ai_runs as ai_row
    cross join lateral pg_catalog.jsonb_array_elements_text(ai_row.input_manifest_json -> 'exampleDecisionIds') with ordinality as listed(id, position)
    join app.autonomous_sourcing_review_decisions as decision_row on decision_row.id = listed.id::uuid
    where ai_row.id = %L$q$, p_ai))
$function$;
grant execute on function pg_temp.fit_setup(integer, boolean), pg_temp.fit_next_run(integer),
  pg_temp.fit(uuid, uuid, uuid), pg_temp.fit_summary(text), pg_temp.manifest_ids(uuid) to public;


-- The version's examples in order, the profile being judged left out, each as the outcome, the reasons the
-- Member picked for a rejection and the profile as stored, and a repeat of the call giving the same.
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4)$q$,
    $q$select pg_temp.keep('first', pg_temp.fit()) is not null$q$,
    $q$select pg_temp.fit_summary(pg_temp.kv('first'))$q$,
    $q$select pg_temp.manifest_ids(pg_temp.tid(9600))$q$,
    $q$select (pg_temp.fit() = pg_temp.kv('first'))::text$q$,
    $q$select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name)
      from pg_catalog.jsonb_object_keys(pg_temp.kv('first')::jsonb -> 'examples_json' -> 0) as key_row(key_name)$q$,
    $q$select (pg_temp.kv('first') ~* '(note|SECRETREASON)')::text$q$]),
  'judging | true | loaded:1/rejected/["wrong_level"] 7/approved/[] 8/rejected/["wrong_level"] 5/approved/[] 2/rejected/["wrong_company_type"] '
  || '6/approved/[] 3/rejected/["wrong_level"] 12/approved/[] 9/rejected/["location"] | 1,7,8,5,2,6,3,12,9 | true | outcome,profileJson,rejectReasons | false',
  'the door gives the pinned version''s examples in order, without the profile being judged, as outcome, reject reasons and profile and never a note or a judge reason, and writes their ids into the AI run once');

-- A profile that was redacted since the version was written is skipped, on a new call and on a repeat.
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4)$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit()) like 'loaded:1/rejected/%'$q$,
    $q$update app.person_profile_snapshots set profile_json = '{"redacted": true}'::jsonb, profile_redacted_at = pg_catalog.now()
      where id = pg_temp.sn(1) returning 'redacted'$q$,
    $q$select pg_temp.fit_next_run(1)$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit(pg_temp.tid(9601)))$q$,
    $q$select pg_temp.manifest_ids(pg_temp.tid(9601))$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit(pg_temp.tid(9601)))$q$]),
  'judging | true | redacted | next | '
  || 'loaded:7/approved/[] 8/rejected/["wrong_level"] 5/approved/[] 2/rejected/["wrong_company_type"] 6/approved/[] 3/rejected/["wrong_level"] 12/approved/[] 9/rejected/["location"] | 7,8,5,2,6,3,12,9 | '
  || 'loaded:7/approved/[] 8/rejected/["wrong_level"] 5/approved/[] 2/rejected/["wrong_company_type"] 6/approved/[] 3/rejected/["wrong_level"] 12/approved/[] 9/rejected/["location"]',
  'a profile redacted since the version was written is no longer shown');
-- A suppressed person and a profile that now holds the person''s name are skipped too, and an undone decision.
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4)$q$,
    $q$insert into app.company_suppressions (company_id, person_id, reason, source_type, created_by_actor_kind, created_by_member_id)
      values (pg_temp.tid(21), pg_temp.pe(7), 'client_dnc', 'review_fixture', 'member', pg_temp.tid(11)) returning 'suppressed'$q$,
    $q$update app.people set first_name = 'Payments' where id = pg_temp.pe(2) returning 'named'$q$,
    $q$select pg_temp.as_role('provena_web', pg_catalog.format($c$select pg_temp.und(%L::uuid, 102)$c$,
      pg_temp.q(pg_catalog.format($q2$select decision_row.id::text from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.result_id = %L and decision_row.supersedes_decision_id is null$q2$, pg_temp.rid(8)))))$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit())$q$]),
  'judging | suppressed | named | undone | '
  || 'loaded:1/rejected/["wrong_level"] 5/approved/[] 6/approved/[] 3/rejected/["wrong_level"] 12/approved/[] 9/rejected/["location"]',
  'a suppressed person, a profile that holds the person''s name and a decision undone since are skipped, and the rest keep their order');

-- The second turn reads the first turn's examples, less any that may no longer be shown.
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4)$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit()) like 'loaded:1/%'$q$,
    $q$update app.person_profile_snapshots set profile_json = '{"redacted": true}'::jsonb, profile_redacted_at = pg_catalog.now()
      where id = pg_temp.sn(2) returning 'redacted'$q$,
    $q$select pg_temp.fit_next_run(2)$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit(pg_temp.tid(9601)))$q$,
    $q$select pg_temp.manifest_ids(pg_temp.tid(9601))$q$,
    $q$select pg_temp.manifest_ids(pg_temp.tid(9600))$q$]),
  'judging | true | redacted | next | '
  || 'loaded:1/rejected/["wrong_level"] 7/approved/[] 8/rejected/["wrong_level"] 5/approved/[] 6/approved/[] 3/rejected/["wrong_level"] 12/approved/[] 9/rejected/["location"] | '
  || '1,7,8,5,6,3,12,9 | 1,7,8,5,2,6,3,12,9',
  'the repair turn reads the first turn''s decisions and no others, less a profile redacted between the two turns');

-- Refusals.
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4)$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit(pg_temp.tid(9600), pg_temp.tid(9701)))$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit(pg_temp.tid(9600), pg_temp.tid(9700), pg_temp.tid(5098)))$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit(pg_temp.tid(9602)))$q$,
    $q$select pg_temp.as_role('provena_worker', 'select (to_jsonb(loaded) ->> ''outcome'') from private.load_autonomous_sourcing_fit_judge_examples(null, null, null) as loaded')$q$,
    $q$update app.autonomous_sourcing_judgement_batches set lease_expires_at = pg_catalog.now() - interval '1 minute' where id = pg_temp.tid(5099) returning 'lapsed'$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit())$q$,
    $q$select coalesce(pg_temp.manifest_ids(pg_temp.tid(9600)), 'none')$q$]),
  'judging | stale:- | not_found:- | stale:- | invalid_request | lapsed | stale:- | -',
  'a token that is not the batch''s, an unknown batch, an AI run that is not the batch''s, missing arguments and a lapsed lease are refused, and nothing is written into the AI run');
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4)$q$,
    $q$update app.ai_runs set status = 'succeeded', output_json = '{}'::jsonb, output_schema_version = 1,
      input_token_count = 0, output_token_count = 0, total_token_count = 0, completed_at = pg_catalog.now()
      where id = pg_temp.tid(9600) returning 'closed'$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit())$q$]),
  'judging | closed | stale:-',
  'a call whose AI run is closed is stale');
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4, false)$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit())$q$,
    $q$select (select input_manifest_json -> 'exampleDecisionIds' from app.ai_runs where id = pg_temp.tid(9600))::text$q$]),
  'judging | loaded:- | []',
  'a round that pinned no learnings version reads no example, and the AI run records that none was shown');
select is(pg_temp.scene(array[
    $q$select pg_temp.fit_setup(4)$q$,
    $q$update app.autonomous_sourcing_judgement_batches set result_ids = array[pg_temp.rid(4), pg_temp.rid(5)]
      where id = pg_temp.tid(5099) returning 'batch of two'$q$,
    $q$select pg_temp.fit_summary(pg_temp.fit())$q$]),
  'judging | batch of two | not_found:-',
  'a batch of more than one profile, which only the earlier engine saves, is not found');

-- Another Role's decisions are never an example, whatever version names them.
select is(pg_temp.scene(array[
    $q$insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source, policy_version_id, created_by_member_id, line_count)
      select pg_temp.tid(9201), pg_temp.tid(200), 1, 'human_edit', policy_row.id, pg_temp.tid(11), 0
      from app.autonomous_sourcing_policy_versions as policy_row order by policy_row.version_number desc limit 1
      returning 'foreign version'$q$,
    $q$insert into app.autonomous_sourcing_learning_examples (role_id, learnings_version_id, decision_id, kind, ordinal)
      select pg_temp.tid(200), pg_temp.tid(9201), decision_row.id, case decision_row.decision when 'rejected' then 'reject' else 'approval' end,
        row_number() over (order by decision_row.decided_at) - 1
      from app.autonomous_sourcing_review_decisions as decision_row where decision_row.role_id = pg_temp.tid(200)
      returning 'examples'$q$,
    $q$select count(*)::text from private.autonomous_sourcing_fit_judge_example_rows(pg_temp.tid(200), pg_temp.tid(9201), null, 10, null)$q$,
    $q$select count(*)::text from private.autonomous_sourcing_fit_judge_example_rows(pg_temp.tid(100), pg_temp.tid(9201), null, 10, null)$q$,
    $q$select count(*)::text from private.autonomous_sourcing_fit_judge_example_rows(pg_temp.tid(100), null, null, 10,
      (select pg_catalog.array_agg(decision_row.id) from app.autonomous_sourcing_review_decisions as decision_row where decision_row.role_id = pg_temp.tid(200)))$q$,
    $q$select count(*)::text from private.autonomous_sourcing_usable_example_decisions(pg_temp.tid(100),
      (select pg_catalog.array_agg(decision_row.id) from app.autonomous_sourcing_review_decisions as decision_row where decision_row.role_id = pg_temp.tid(200)))$q$,
    $q$select pg_temp.trap('update app.autonomous_sourcing_cycles set learnings_version_id = ' || quote_literal(pg_temp.tid(9201)) || ' where id = ' || quote_literal(pg_temp.tid(8002)))$q$]),
  'foreign version | examples | 2 | 0 | 0 | 0 | autonomous_sourcing_cycles_learnings_version_fkey',
  'Role B''s examples are read for Role B and never for Role 1, by version or by decision, and a round of Role 1 cannot pin a version of Role B');

-- ---------------------------------------------------------------------------
-- The persona writer's lessons
-- ---------------------------------------------------------------------------

-- A persona-writing run of Role 1 pinned to the Role's current learnings version.
create function pg_temp.writing_run(p_key integer) returns text language plpgsql as $function$
declare opened text;
begin
  opened := pg_temp.as_role('provena_worker', pg_catalog.format(
    $c$select to_jsonb(opened)::text from private.begin_autonomous_sourcing_persona_run(%L, %L, 'lessons', null, %L, null, %L) as opened$c$,
    pg_temp.tid(100), pg_temp.rk(p_key), pg_temp.tid(171), pg_temp.corr()));
  perform pg_temp.keep('writing', opened);
  return opened::jsonb ->> 'outcome';
end
$function$;
create function pg_temp.lessons(p_run uuid) returns text language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    $c$select to_jsonb(loaded)::text from private.load_autonomous_sourcing_persona_run_lesson_personas(%L) as loaded$c$, p_run))
$function$;
create function pg_temp.lesson_refs() returns text language sql as $function$
  select pg_catalog.string_agg(lesson.value ->> 'ref', ',' order by lesson.value ->> 'ref')
  from pg_catalog.jsonb_array_elements(pg_temp.kv('writing')::jsonb -> 'inputs_json' -> 'lessons') as lesson(value)
$function$;
create function pg_temp.lesson_personas(p_answer text) returns text language sql as $function$
  select (p_answer::jsonb ->> 'outcome') || ':' || coalesce((
    select pg_catalog.string_agg((entry.value ->> 'ref') || '=' || case entry.value ->> 'personaId'
        when pg_temp.pid(1)::text then 'p1' when pg_temp.pid(2)::text then 'p2' else 'other' end, ',' order by entry.value ->> 'ref')
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(p_answer::jsonb -> 'lessons_json') = 'array'
      then p_answer::jsonb -> 'lessons_json' else '[]'::jsonb end) as entry(value)), '-')
$function$;
grant execute on function pg_temp.writing_run(integer), pg_temp.lessons(uuid), pg_temp.lesson_refs(),
  pg_temp.lesson_personas(text) to public;

select is(pg_temp.scene(array[
    $q$select pg_temp.base_version()$q$,
    $q$select pg_temp.writing_run(300)$q$,
    $q$select pg_temp.lesson_refs()$q$,
    $q$select pg_temp.lesson_personas(pg_temp.lessons((pg_temp.kv('writing')::jsonb ->> 'run_id')::uuid))$q$]),
  'base | opened | l1,l2 | loaded:l1=p1,l2=p2',
  'the lesson door names each lesson by the ref the writer''s own inputs give it, with the persona it is about');
select is(pg_temp.scene(array[
    $q$select pg_temp.base_version()$q$,
    $q$select pg_temp.save(pg_temp.tid(9001), 1, pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('sourceLineId', pg_temp.tid(9101), 'text', 'Prefer people who ran a team.'),
      pg_catalog.jsonb_build_object('sourceLineId', null, 'text', 'A brand new Member line.'),
      pg_catalog.jsonb_build_object('sourceLineId', pg_temp.tid(9102), 'text', 'Agency backgrounds are rejected.')), 301)$q$,
    $q$select pg_temp.writing_run(302)$q$,
    $q$select pg_temp.lesson_refs()$q$,
    $q$select pg_temp.lesson_personas(pg_temp.lessons((pg_temp.kv('writing')::jsonb ->> 'run_id')::uuid))$q$]),
  'base | edited | opened | l1,l2,l3 | loaded:l1=p1,l3=p2',
  'a line with no persona is absent from the door''s answer, and the refs are those of the saved version');
select is(pg_temp.scene(array[
    $q$select pg_temp.writing_run(303)$q$,
    $q$select pg_temp.lesson_personas(pg_temp.lessons((pg_temp.kv('writing')::jsonb ->> 'run_id')::uuid))$q$,
    $q$select pg_temp.lesson_personas(pg_temp.lessons(pg_temp.tid(9999)))$q$,
    $q$select pg_temp.as_role('provena_worker', 'select (to_jsonb(loaded) ->> ''outcome'') from private.load_autonomous_sourcing_persona_run_lesson_personas(null) as loaded')$q$,
    $q$select pg_temp.as_role('provena_web', pg_catalog.format($c$select count(*)::text from private.load_autonomous_sourcing_persona_run_lesson_personas(%L)$c$, pg_temp.tid(9999)))$q$]),
  'opened | loaded:- | not_found:- | invalid_request | raised 42501 permission denied for function load_autonomous_sourcing_persona_run_lesson_personas',
  'a run with no lessons has none, an unknown run is not found, a missing argument is refused, and the web runtime cannot call the door');

-- ---------------------------------------------------------------------------
-- The earlier doors still work
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(array[
    $q$select pg_temp.start_run() is not null$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      'select begun.outcome from private.begin_autonomous_sourcing_learning_attempt_v3(%L, %L) as begun', pg_temp.kv('run'), pg_temp.kv('token')))$q$,
    $q$select pg_temp.keep('ai', (select run_row.current_ai_run_id::text from app.autonomous_sourcing_learning_runs as run_row
      where run_row.id = pg_temp.kv('run')::uuid)) is not null$q$,
    $q$select pg_temp.as_role('provena_worker', pg_catalog.format(
      $c$select to_jsonb(done)::text from private.complete_autonomous_sourcing_learning_run(%L, %L, %L,
        pg_catalog.jsonb_build_object('lines', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('basedOnLine', null,
          'decisions', pg_catalog.jsonb_build_array(%s, %s, %s), 'text', 'Rejected for the wrong level.')),
          'examples', pg_catalog.jsonb_build_array(%s, %s, %s)),
        '{"droppedDismissed": 0, "droppedDuplicate": 0, "droppedMixedOutcome": 0, "droppedOverLimit": 0, "droppedPersonalData": 0,
          "droppedProtected": 0, "droppedUncited": 0, "examplesFilled": 0}'::jsonb, 1, 1, 1, 'calculated') as done$c$,
      pg_temp.kv('run'), pg_temp.kv('token'), pg_temp.kv('ai'), pg_temp.dn(1), pg_temp.dn(2), pg_temp.dn(3),
      pg_temp.dn(1), pg_temp.dn(4), pg_temp.dn(7)))::jsonb ->> 'outcome'$q$,
    $q$select pg_temp.examples()$q$,
    $q$select pg_temp.newest_lines()$q$,
    $q$select run_row.dropped_persona_mismatch::text || ':' || run_row.dropped_named_person::text
      from app.autonomous_sourcing_learning_runs as run_row where run_row.id = pg_temp.kv('run')::uuid$q$]),
  'true | admitted | true | completed | 1:reject 4:approval 7:overrule | agent:Rejected for the wrong level.:none | 0:0',
  'the earlier attempt and completion doors still write a version: the examples are the ones the agent picked, and no line has a persona');

select * from finish();
rollback;
