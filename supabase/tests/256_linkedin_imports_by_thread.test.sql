-- PRO-491: a chat shows its own LinkedIn imports. Proves the by-chat read is
-- scoped to the chat before it takes the newest ten, carries each run's failure
-- code in an exact set of keys, refuses a wrong actor, Role or chat, is granted
-- to the web runtime alone, and leaves the Role-wide read in place.
begin;

select plan(23);

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261031090000'
      and revision.minimum_runtime_revision = '20261031000300'
      and revision.release_sha is null
  ),
  'the revision keeps the previous runtime floor: only the web build calls the new read'
);

select has_function('private', 'load_linkedin_imports_v2',
  array['uuid','uuid','uuid','uuid'], 'the by-chat imports read exists');
select has_function('private', 'load_linkedin_imports',
  array['uuid','uuid','uuid'], 'the Role-wide imports read is kept for builds that call it');

select function_privs_are('private', 'load_linkedin_imports_v2',
  array['uuid','uuid','uuid','uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime reads a chat''s imports');
select function_privs_are('private', 'load_linkedin_imports_v2',
  array['uuid','uuid','uuid','uuid'], 'provena_worker', array[]::text[],
  'the worker cannot read a chat''s imports');
select function_privs_are('private', 'load_linkedin_imports_v2',
  array['uuid','uuid','uuid','uuid'], 'authenticated', array[]::text[],
  'the browser role cannot read a chat''s imports');
select function_privs_are('private', 'load_linkedin_imports_v2',
  array['uuid','uuid','uuid','uuid'], 'anon', array[]::text[],
  'the anonymous role cannot read a chat''s imports');
select function_privs_are('private', 'load_linkedin_imports_v2',
  array['uuid','uuid','uuid','uuid'], 'provena_backup', array[]::text[],
  'the backup role cannot read a chat''s imports');

select ok(
  (select function_row.prosecdef
     and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
     and function_row.proconfig = array['search_path=""']::text[]
     and function_row.provolatile = 's'
   from pg_catalog.pg_proc as function_row
   where function_row.oid =
     'private.load_linkedin_imports_v2(uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure),
  'the read is a stable migrator-owned security definer with an empty search path'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

insert into auth.users (id) values ('00000000-0000-4000-8000-000000025601');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
   'imports-by-thread@example.test', 'Imports By Chat');

insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000025621', 'Imports By Chat Co', 'imports-by-chat-co',
   'America/New_York', '00000000-0000-4000-8000-000000025611');

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025621',
   'Imports By Chat Role', 'active', 'America/New_York',
   '00000000-0000-4000-8000-000000025611'),
  ('00000000-0000-4000-8000-000000025632', '00000000-0000-4000-8000-000000025621',
   'Other Imports Role', 'active', 'America/New_York',
   '00000000-0000-4000-8000-000000025611');

insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000025641', '00000000-0000-4000-8000-000000025631'),
  ('00000000-0000-4000-8000-000000025642', '00000000-0000-4000-8000-000000025632');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values
  ('00000000-0000-4000-8000-000000025651', '00000000-0000-4000-8000-000000025641',
   1, 'human_edit'::app.brain_version_source, 1, 'imports-by-chat-checksum-a',
   '{}'::jsonb, '00000000-0000-4000-8000-000000025611'),
  ('00000000-0000-4000-8000-000000025652', '00000000-0000-4000-8000-000000025642',
   1, 'human_edit'::app.brain_version_source, 1, 'imports-by-chat-checksum-b',
   '{}'::jsonb, '00000000-0000-4000-8000-000000025611');

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000025651',
  latest_approved_version_id = '00000000-0000-4000-8000-000000025651'
where id = '00000000-0000-4000-8000-000000025641';
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000025652',
  latest_approved_version_id = '00000000-0000-4000-8000-000000025652'
where id = '00000000-0000-4000-8000-000000025642';

-- Threads 61 and 62 belong to the first Role, 63 to the other one.
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000025661', '00000000-0000-4000-8000-000000025631',
   '00000000-0000-4000-8000-000000025671', '00000000-0000-4000-8000-000000025671'),
  ('00000000-0000-4000-8000-000000025662', '00000000-0000-4000-8000-000000025631',
   '00000000-0000-4000-8000-000000025672', '00000000-0000-4000-8000-000000025672'),
  ('00000000-0000-4000-8000-000000025663', '00000000-0000-4000-8000-000000025632',
   '00000000-0000-4000-8000-000000025673', '00000000-0000-4000-8000-000000025673');

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values
  ('00000000-0000-4000-8000-000000025671', '00000000-0000-4000-8000-000000025661',
   1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000025651',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Imports by chat', 'No preferences yet', 'Synthetic fixture.',
   '00000000-0000-4000-8000-000000025611'),
  ('00000000-0000-4000-8000-000000025672', '00000000-0000-4000-8000-000000025662',
   1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000025651',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Imports by chat', 'No preferences yet', 'Synthetic fixture.',
   '00000000-0000-4000-8000-000000025611'),
  ('00000000-0000-4000-8000-000000025673', '00000000-0000-4000-8000-000000025663',
   1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000025652',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Imports by chat', 'No preferences yet', 'Synthetic fixture.',
   '00000000-0000-4000-8000-000000025611');

-- Eleven imports into the first chat, one after another (each is ended before
-- the next, since a Role runs one import at a time), the newest ended as a run
-- whose judging ran out. One import each into the second chat and the other Role.
do $fixture$
declare
  imported record;
  position integer;
begin
  for position in 1..11 loop
    select * into imported from private.request_linkedin_import(
      '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
      '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661',
      '00000000-0000-4000-8000-000000025671', 0,
      array['https://www.linkedin.com/in/imports-by-chat-' || position::text],
      'k-256-first-' || position::text, pg_catalog.gen_random_uuid());
    if imported.outcome <> 'created' then
      raise exception 'fixture import % was %', position, imported.outcome;
    end if;
    perform private.terminalize_linkedin_import(imported.job_id,
      'workflow_retries_exhausted');
    -- A row's error code cannot be the scoring one, so the newest run is given
    -- the failure code a run gets when its judging ran out.
    if position = 11 then
      update app.sourcing_runs
      set failure_code = 'sourcing_scoring_incomplete'
      where id = imported.run_id;
    end if;
    update app.imports
    set created_at = pg_catalog.transaction_timestamp()
      - (12 - position) * interval '1 minute'
    where id = imported.import_id;
  end loop;

  select * into imported from private.request_linkedin_import(
    '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
    '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025662',
    '00000000-0000-4000-8000-000000025672', 0,
    array['https://www.linkedin.com/in/imports-by-chat-second'],
    'k-256-second', pg_catalog.gen_random_uuid());
  if imported.outcome <> 'created' then
    raise exception 'second chat import was %', imported.outcome;
  end if;
  perform private.terminalize_linkedin_import(imported.job_id, 'workflow_retries_exhausted');

  select * into imported from private.request_linkedin_import(
    '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
    '00000000-0000-4000-8000-000000025632', '00000000-0000-4000-8000-000000025663',
    '00000000-0000-4000-8000-000000025673', 0,
    array['https://www.linkedin.com/in/imports-by-chat-other-role'],
    'k-256-other-role', pg_catalog.gen_random_uuid());
  if imported.outcome <> 'created' then
    raise exception 'other Role import was %', imported.outcome;
  end if;
  perform private.terminalize_linkedin_import(imported.job_id, 'workflow_retries_exhausted');
end
$fixture$;

set local role provena_web;

-- ---------------------------------------------------------------------------
-- Scope, limit and order
-- ---------------------------------------------------------------------------

select is(
  (select outcome || ':' || pg_catalog.jsonb_array_length(imports_json)::text
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661')),
  'loaded:10',
  'a chat with eleven imports reads its ten newest'
);

select is(
  (select pg_catalog.array_agg(import_value #>> '{rows,0,linkedinUrl}'
     order by ordinality)
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json)
     with ordinality as import_row(import_value, ordinality)),
  array[
    'https://www.linkedin.com/in/imports-by-chat-11',
    'https://www.linkedin.com/in/imports-by-chat-10',
    'https://www.linkedin.com/in/imports-by-chat-9',
    'https://www.linkedin.com/in/imports-by-chat-8',
    'https://www.linkedin.com/in/imports-by-chat-7',
    'https://www.linkedin.com/in/imports-by-chat-6',
    'https://www.linkedin.com/in/imports-by-chat-5',
    'https://www.linkedin.com/in/imports-by-chat-4',
    'https://www.linkedin.com/in/imports-by-chat-3',
    'https://www.linkedin.com/in/imports-by-chat-2'
  ]::text[],
  'the ten are newest first and the oldest is the one left out'
);

select is(
  (select pg_catalog.array_agg(distinct import_value ->> 'strategyId')
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json) as import_row(import_value)),
  array['00000000-0000-4000-8000-000000025661']::text[],
  'every import read belongs to the chat asked for'
);

select is(
  (select pg_catalog.array_agg(import_value #>> '{rows,0,linkedinUrl}')
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025662') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json) as import_row(import_value)),
  array['https://www.linkedin.com/in/imports-by-chat-second']::text[],
  'another chat of the Role reads only its own import, whatever the first chat holds'
);

select is(
  (select pg_catalog.array_agg(import_value #>> '{rows,0,linkedinUrl}')
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025632', '00000000-0000-4000-8000-000000025663') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json) as import_row(import_value)),
  array['https://www.linkedin.com/in/imports-by-chat-other-role']::text[],
  'another Role reads only its own import'
);

select is(
  (select pg_catalog.jsonb_array_length(imports_json)::text
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631')),
  '10',
  'the Role-wide read still returns the Role''s ten newest across chats'
);

-- ---------------------------------------------------------------------------
-- Failure code and keys
-- ---------------------------------------------------------------------------

select is(
  (select (imports_json -> 0 ->> 'failureCode') || ':' || (imports_json -> 1 ->> 'failureCode')
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661')),
  'sourcing_scoring_incomplete:workflow_retries_exhausted',
  'each import carries its run''s failure code'
);

select is(
  (select pg_catalog.array_agg(key_name order by key_name collate pg_catalog."C")
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661') as imports
   cross join lateral pg_catalog.jsonb_object_keys(imports.imports_json -> 0) as import_key(key_name)),
  array['completedAt', 'createdAt', 'failedRowCount', 'failureCode', 'importId',
    'importedByName', 'rowCount', 'rows', 'runId', 'runNumber', 'runStatus',
    'status', 'strategyId', 'succeededRowCount']::text[],
  'an import carries exactly the keys the Role-wide read does plus the failure code'
);

select is(
  (select pg_catalog.array_agg(key_name order by key_name collate pg_catalog."C")
   from private.load_linkedin_imports_v2(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661') as imports
   cross join lateral pg_catalog.jsonb_object_keys(imports.imports_json -> 0 -> 'rows' -> 0) as row_key(key_name)),
  (select pg_catalog.array_agg(key_name order by key_name collate pg_catalog."C")
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
     '00000000-0000-4000-8000-000000025631') as imports
   cross join lateral pg_catalog.jsonb_object_keys(imports.imports_json -> 0 -> 'rows' -> 0) as row_key(key_name)),
  'a URL row carries the keys the Role-wide read gives it'
);

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is((select outcome from private.load_linkedin_imports_v2(
  '00000000-0000-4000-8000-000000025611', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025661')),
  'actor_forbidden', 'the read refuses a wrong auth user');

select is((select outcome from private.load_linkedin_imports_v2(
  '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
  pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000025661')),
  'role_not_found', 'the read refuses an unknown Role');

select is((select outcome from private.load_linkedin_imports_v2(
  '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
  '00000000-0000-4000-8000-000000025631', pg_catalog.gen_random_uuid())),
  'thread_not_found', 'the read refuses an unknown chat');

select is((select outcome from private.load_linkedin_imports_v2(
  '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
  '00000000-0000-4000-8000-000000025631', '00000000-0000-4000-8000-000000025663')),
  'thread_not_found', 'the read refuses a chat of another Role');

select is((select outcome from private.load_linkedin_imports_v2(
  '00000000-0000-4000-8000-000000025611', '00000000-0000-4000-8000-000000025601',
  '00000000-0000-4000-8000-000000025631', null)),
  'thread_not_found', 'the read refuses no chat at all');

select * from finish();

rollback;
