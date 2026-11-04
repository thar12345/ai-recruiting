-- PRO-489: the web reads the requirement labels of the strategy versions a
-- Role's runs are pinned to. Proves the door returns labels and nothing else of
-- a spec, only for versions of the Member's own Role, keeps a removed
-- requirement's label on the version that had it, refuses an inactive Member and
-- a Role of an archived Company, and is callable by the web runtime alone.
begin;

select plan(24);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261031000500'
    and revision.minimum_runtime_revision = '20261031000300'
    and revision.release_sha is null),
  'the revision row records the floor this change keeps');

select has_function('private', 'load_sourcing_version_requirement_labels',
  array['uuid','uuid','uuid','uuid[]'], 'the version labels door exists');
select function_privs_are('private', 'load_sourcing_version_requirement_labels',
  array['uuid','uuid','uuid','uuid[]'], 'provena_web', array['EXECUTE'], 'the web runtime can read version labels');
select function_privs_are('private', 'load_sourcing_version_requirement_labels',
  array['uuid','uuid','uuid','uuid[]'], 'provena_worker', array[]::text[], 'the worker runtime cannot');
select function_privs_are('private', 'load_sourcing_version_requirement_labels',
  array['uuid','uuid','uuid','uuid[]'], 'provena_backup', array[]::text[], 'the backup role cannot');
select function_privs_are('private', 'load_sourcing_version_requirement_labels',
  array['uuid','uuid','uuid','uuid[]'], 'authenticated', array[]::text[], 'the browser role cannot');
select function_privs_are('private', 'load_sourcing_version_requirement_labels',
  array['uuid','uuid','uuid','uuid[]'], 'anon', array[]::text[], 'the anonymous role cannot');
select is((
  select pg_catalog.jsonb_build_object(
    'stable', procedure_row.provolatile = 's',
    'definer', procedure_row.prosecdef,
    'path', procedure_row.proconfig)
  from pg_catalog.pg_proc as procedure_row
  where procedure_row.oid = 'private.load_sourcing_version_requirement_labels(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure),
  '{"stable": true, "definer": true, "path": ["search_path=\"\""]}'::jsonb,
  'the door is stable, security definer and pins an empty search path');

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

insert into auth.users (id) values ('00000000-0000-4000-8000-000000025401'), ('00000000-0000-4000-8000-000000025402');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', 'labels-active@example.test', 'Labels Active');
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at)
values ('00000000-0000-4000-8000-000000025412', '00000000-0000-4000-8000-000000025402', 'labels-revoked@example.test', 'Labels Revoked',
  'revoked'::app.member_status, pg_catalog.now());

insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000025421', 'Labels Co', 'labels-co', 'America/New_York', '00000000-0000-4000-8000-000000025411'),
  ('00000000-0000-4000-8000-000000025422', 'Labels Other Co', 'labels-other-co', 'America/New_York', '00000000-0000-4000-8000-000000025411'),
  ('00000000-0000-4000-8000-000000025423', 'Labels Archived Co', 'labels-archived-co', 'America/New_York', '00000000-0000-4000-8000-000000025411');

insert into app.roles (id, company_id, title, status, created_by_member_id) values
  ('00000000-0000-4000-8000-000000025431', '00000000-0000-4000-8000-000000025421', 'Labels Role', 'draft'::app.role_status, '00000000-0000-4000-8000-000000025411'),
  ('00000000-0000-4000-8000-000000025432', '00000000-0000-4000-8000-000000025422', 'Labels Other Role', 'draft'::app.role_status, '00000000-0000-4000-8000-000000025411'),
  ('00000000-0000-4000-8000-000000025433', '00000000-0000-4000-8000-000000025423', 'Labels Archived Role', 'draft'::app.role_status, '00000000-0000-4000-8000-000000025411');

update app.companies set status = 'archived'::app.company_status,
  archived_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000000025423';

insert into app.role_brains (id, role_id) values ('00000000-0000-4000-8000-000000025443', '00000000-0000-4000-8000-000000025431');
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values ('00000000-0000-4000-8000-000000025442', '00000000-0000-4000-8000-000000025443', 1, 'human_edit'::app.brain_version_source, 1,
  'labels-brain', '{}'::jsonb, '00000000-0000-4000-8000-000000025411');

insert into app.strategies (id, role_id) values ('00000000-0000-4000-8000-000000025451', '00000000-0000-4000-8000-000000025431'), ('00000000-0000-4000-8000-000000025452', '00000000-0000-4000-8000-000000025431'), ('00000000-0000-4000-8000-000000025453', '00000000-0000-4000-8000-000000025432');

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
) values
  ('00000000-0000-4000-8000-000000025461', '00000000-0000-4000-8000-000000025451', 1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000025442',
    '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"secret plan query text","numResults":10}]},"ranking":[{"kind":"judgement","text":"secret ranking text"}],"requirements":[{"id":"held-the-role","label":"Held the role for two years","rule":{"kind":"role_tenure_months","min":24,"max":null},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"dropped-later","label":"Dropped in the refinement","rule":{"kind":"judgement","text":"secret rule text"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":["secret assumption note"],"answers":[]}}'::jsonb, 'Fixture', 'Fixture', 'Synthetic labels fixture.', '00000000-0000-4000-8000-000000025411', 'Fixture.', null),
  ('00000000-0000-4000-8000-000000025462', '00000000-0000-4000-8000-000000025451', 2, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000025442',
    '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"secret plan query text","numResults":10}]},"ranking":[],"requirements":[{"id":"held-the-role","label":"Held the role for three years","rule":{"kind":"role_tenure_months","min":36,"max":null},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb, 'Fixture', 'Fixture', 'Synthetic labels fixture.', '00000000-0000-4000-8000-000000025411', 'Fixture.', null),
  ('00000000-0000-4000-8000-000000025463', '00000000-0000-4000-8000-000000025452', 1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000025442',
    '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb, 'Fixture', 'Fixture', 'Synthetic labels fixture.', '00000000-0000-4000-8000-000000025411', 'Fixture.', null),
  ('00000000-0000-4000-8000-000000025464', '00000000-0000-4000-8000-000000025453', 1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000025442',
    '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"q","numResults":10}]},"ranking":[],"requirements":[{"id":"other-role-requirement","label":"Belongs to another Role","rule":{"kind":"role_tenure_months","min":12,"max":null},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb, 'Fixture', 'Fixture', 'Synthetic labels fixture.', '00000000-0000-4000-8000-000000025411', 'Fixture.', null);

set local role provena_web;

select is(
  (select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[])),
  'loaded', 'a Member reads their Role''s version labels');

select is(
  (select versions_json from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[])),
  '[{"versionId": "00000000-0000-4000-8000-000000025461", "requirements": [{"id": "held-the-role", "label": "Held the role for two years"}, {"id": "dropped-later", "label": "Dropped in the refinement"}]}]'::jsonb,
  'the older version keeps both its labels, a requirement the refinement removed among them');

select is(
  (select versions_json from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025462']::uuid[])),
  '[{"versionId": "00000000-0000-4000-8000-000000025462", "requirements": [{"id": "held-the-role", "label": "Held the role for three years"}]}]'::jsonb,
  'the refined version names the same requirement id in its own words');

select is(
  (select pg_catalog.jsonb_array_length(versions_json)
   from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025462','00000000-0000-4000-8000-000000025461','00000000-0000-4000-8000-000000025462']::uuid[])),
  2, 'a repeated id is read once');

select is(
  (select pg_catalog.array_agg(distinct key_row.key order by key_row.key)
   from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[]) as result_row
   cross join pg_catalog.jsonb_array_elements(result_row.versions_json) as version_item(item)
   cross join pg_catalog.jsonb_object_keys(version_item.item) as key_row(key)),
  array['requirements', 'versionId'],
  'a version carries exactly its id and its requirements');

select is(
  (select pg_catalog.array_agg(distinct key_row.key order by key_row.key)
   from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[]) as result_row
   cross join pg_catalog.jsonb_array_elements(result_row.versions_json) as version_item(item)
   cross join pg_catalog.jsonb_array_elements(version_item.item -> 'requirements') as requirement(item)
   cross join pg_catalog.jsonb_object_keys(requirement.item) as key_row(key)),
  array['id', 'label'],
  'a requirement carries exactly its id and its label');

select ok(
  (select versions_json::text !~ '(secret plan query|secret ranking|secret rule|secret assumption|queryPlan|ranking|notes|rule|allowance|origin)'
   from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[])),
  'no query text, ranking, rule or note of the spec comes back');

select is(
  (select versions_json from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025464']::uuid[])),
  '[]'::jsonb, 'another Role''s version returns nothing');

select is(
  (select pg_catalog.jsonb_array_length(versions_json)
   from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025464','00000000-0000-4000-8000-000000025462']::uuid[])),
  1, 'a list mixing another Role''s version returns only the Member''s Role''s');

select is(
  (select versions_json from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025463','00000000-0000-4000-8000-000000025465']::uuid[])),
  '[]'::jsonb, 'a version that is not a checklist and an unknown id are left out');

select is(
  (select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025412', '00000000-0000-4000-8000-000000025402', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[])),
  'actor_forbidden', 'a revoked Member is refused');
select is(
  (select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[])),
  'actor_forbidden', 'a Member with another auth user is refused');
select is(
  (select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025433', array['00000000-0000-4000-8000-000000025461']::uuid[])),
  'role_not_found', 'a Role of an archived Company is refused');
select is(
  (select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', pg_catalog.gen_random_uuid(), array['00000000-0000-4000-8000-000000025461']::uuid[])),
  'role_not_found', 'an unknown Role is refused');

select is(
  (select pg_catalog.array_agg(outcome order by outcome) from (
     select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array[]::uuid[])
     union all select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', null::uuid[])
     union all select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461', null]::uuid[])
     union all select outcome from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', (select pg_catalog.array_agg(pg_catalog.gen_random_uuid()) from pg_catalog.generate_series(1, 26)))
   ) as refusals),
  array['invalid_request', 'invalid_request', 'invalid_request', 'invalid_request'],
  'an empty, null, null-holding or over-long list is refused');

set local role provena_worker;
select throws_ok(
  $$select * from private.load_sourcing_version_requirement_labels('00000000-0000-4000-8000-000000025411', '00000000-0000-4000-8000-000000025401', '00000000-0000-4000-8000-000000025431', array['00000000-0000-4000-8000-000000025461']::uuid[])$$,
  '42501', null, 'the worker runtime cannot call the door');
reset role;

select * from finish();
rollback;
