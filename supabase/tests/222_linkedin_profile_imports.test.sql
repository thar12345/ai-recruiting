-- PRO-462: a Role's Sourcing tab can import LinkedIn profiles. Proves the
-- request door's refusals and writes, the worker doors' claim, duplicate,
-- suppression, crash-recovery, settlement, completion and dead-letter
-- behaviour, that an approved Candidacy is never touched, and that the
-- review and decision doors now accept an import run while a candidate_csv
-- run stays refused.
begin;

select plan(197);

-- ---------------------------------------------------------------------------
-- Structure: the revision, the doors, their grants and the widened doors
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261020145703'
      and revision.minimum_runtime_revision = '20261019064524'
      and revision.release_sha is null
  ),
  'the LinkedIn import revision keeps the previous runtime floor: no existing read gains a key'
);

select has_function('private', 'request_linkedin_import',
  array['uuid','uuid','uuid','uuid','uuid','bigint','text[]','text','uuid'],
  'the request door exists');
select has_function('private', 'load_linkedin_imports',
  array['uuid','uuid','uuid'], 'the imports read exists');
select has_function('private', 'load_linkedin_import_status',
  array['uuid','uuid','uuid'], 'the import status read exists');
select has_function('private', 'load_sourcing_run_sources',
  array['uuid','uuid','uuid','uuid[]'], 'the run sources read exists');
select function_privs_are('private', 'load_sourcing_run_sources',
  array['uuid','uuid','uuid','uuid[]'], 'provena_web', array['EXECUTE'],
  'the web runtime reads run sources');
select function_privs_are('private', 'load_sourcing_run_sources',
  array['uuid','uuid','uuid','uuid[]'], 'provena_worker', array[]::text[],
  'the worker cannot read run sources');
select function_privs_are('private', 'load_sourcing_run_sources',
  array['uuid','uuid','uuid','uuid[]'], 'authenticated', array[]::text[],
  'the browser role cannot read run sources');
select has_function('private', 'claim_linkedin_import_row',
  array['uuid','integer'], 'the row claim exists');
select has_function('private', 'settle_linkedin_import_row',
  array['uuid','uuid','uuid','text','text','bigint','bigint'],
  'the row settlement exists');
select has_function('private', 'complete_linkedin_import',
  array['uuid','uuid'], 'the import completion exists');
select has_function('private', 'dead_letter_linkedin_import',
  array['uuid','text'], 'the import dead-letter door exists');

select function_privs_are('private', 'request_linkedin_import',
  array['uuid','uuid','uuid','uuid','uuid','bigint','text[]','text','uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime requests imports');
select function_privs_are('private', 'request_linkedin_import',
  array['uuid','uuid','uuid','uuid','uuid','bigint','text[]','text','uuid'],
  'provena_worker', array[]::text[], 'the worker cannot request imports');
select function_privs_are('private', 'load_linkedin_imports',
  array['uuid','uuid','uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime reads imports');
select function_privs_are('private', 'load_linkedin_imports',
  array['uuid','uuid','uuid'], 'provena_worker', array[]::text[],
  'the worker cannot read imports');
select function_privs_are('private', 'load_linkedin_import_status',
  array['uuid','uuid','uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime reads import status');
select function_privs_are('private', 'claim_linkedin_import_row',
  array['uuid','integer'], 'provena_worker', array['EXECUTE'],
  'the worker claims rows');
select function_privs_are('private', 'claim_linkedin_import_row',
  array['uuid','integer'], 'provena_web', array[]::text[],
  'the web runtime cannot claim rows');
select function_privs_are('private', 'settle_linkedin_import_row',
  array['uuid','uuid','uuid','text','text','bigint','bigint'],
  'provena_worker', array['EXECUTE'], 'the worker settles rows');
select function_privs_are('private', 'complete_linkedin_import',
  array['uuid','uuid'], 'provena_worker', array['EXECUTE'],
  'the worker completes imports');
select function_privs_are('private', 'dead_letter_linkedin_import',
  array['uuid','text'], 'provena_worker', array['EXECUTE'],
  'the worker dead-letters imports');
select function_privs_are('private', 'dead_letter_linkedin_import',
  array['uuid','text'], 'authenticated', array[]::text[],
  'the browser role cannot dead-letter imports');

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    cross join lateral (values ('provena_web'), ('provena_worker'), ('anon'), ('authenticated'))
      as runtime_role(role_name)
    where function_row.pronamespace = 'private'::pg_catalog.regnamespace
      and function_row.proname in (
        'settle_linkedin_import_effect', 'record_linkedin_import_row',
        'record_linkedin_import_result', 'terminalize_linkedin_import',
        'finish_linkedin_import', 'linkedin_import_error_code_is_known',
        'linkedin_import_run_is_live')
      and pg_catalog.has_function_privilege(
        runtime_role.role_name, function_row.oid, 'execute')
  ),
  0,
  'no runtime or browser role can call an internal import helper'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    where function_row.pronamespace = 'private'::pg_catalog.regnamespace
      and function_row.proname in (
        'request_linkedin_import', 'claim_linkedin_import_row',
        'settle_linkedin_import_row', 'complete_linkedin_import',
        'dead_letter_linkedin_import', 'load_linkedin_imports',
        'load_linkedin_import_status', 'load_sourcing_run_sources',
        'settle_linkedin_import_effect',
        'record_linkedin_import_row', 'record_linkedin_import_result',
        'terminalize_linkedin_import', 'finish_linkedin_import',
        'linkedin_import_run_is_live')
      and function_row.prosecdef
      and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  14,
  'every import function is a migrator-owned security definer with an empty search path'
);

select is(
  (
    select pg_catalog.array_agg(table_row.relname::text order by table_row.relname)
    from pg_catalog.pg_class as table_row
    where table_row.oid in ('app.imports'::pg_catalog.regclass, 'app.import_rows'::pg_catalog.regclass)
      and table_row.relrowsecurity
  ),
  array['import_rows', 'imports'],
  'row-level security stays enabled on the import tables'
);

select is(
  (
    select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
    from pg_catalog.pg_policy as policy
    where policy.polrelid in ('app.imports'::pg_catalog.regclass, 'app.import_rows'::pg_catalog.regclass)
  ),
  array['import_rows_backup_select', 'imports_backup_select'],
  'only the backup read policies exist on the import tables'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
    cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
    where relation.oid in ('app.imports'::pg_catalog.regclass, 'app.import_rows'::pg_catalog.regclass)
      and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)
  ),
  0,
  'runtime roles hold no privilege on the import tables'
);

select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%import_complete%'
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_runs'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_runs_stop_reason_check'
  ),
  'a run may stop with import_complete'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from (values
      ('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)'),
      ('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'),
      ('private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)'),
      ('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)'),
      ('private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)'),
      ('private.request_sourcing_run_rescore(uuid,uuid,uuid,uuid,uuid,uuid,uuid)')
    ) as widened(signature)
    where pg_catalog.pg_get_functiondef(widened.signature::pg_catalog.regprocedure)
      like '%linkedin_url_import%'
  ),
  6,
  'the review, decision and repair doors name the import source'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid)'::pg_catalog.regprocedure
  ) not like '%linkedin_url_import%',
  'a search request still treats only its own source as the active search'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.company_facts_claim_job(uuid, uuid)'::pg_catalog.regprocedure
  ) like '%import-linkedin-profiles-v1%',
  'company-facts reservations fence on an import job claim'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.begin_sourcing_judgement_batch(uuid, integer)'::pg_catalog.regprocedure
  ) like '%checklist_import%',
  'the judgement claim names an import run so the judge never hides it'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

create function pg_temp.profile_row(
  p_rank integer, p_url text, p_name text, p_band text, p_provider_id text
) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'providerRank', p_rank, 'providerPersonId', p_provider_id,
    'linkedinUrl', p_url, 'firstName', null, 'lastName', null,
    'fullName', p_name, 'headline', 'Synthetic headline',
    'currentTitle', 'Synthetic title', 'currentCompanyName', 'Synthetic Co',
    'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object(
      'schemaVersion', 4, 'fullName', p_name, 'linkedinUrl', p_url),
    'contentChecksum', pg_catalog.md5('221-profile-' || p_url),
    'matchRank', p_rank, 'matchScore', 80,
    'signalScores', pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'criteria', '[]'::jsonb, 'judgementPending', 0,
      'facts', pg_catalog.jsonb_build_object(
        'tenure', pg_catalog.jsonb_build_object(
          'averageMonths', null, 'currentMonths', null, 'employers', 0),
        'trajectory', pg_catalog.jsonb_build_object(
          'label', 'unknown', 'promotions', 0, 'spanMonths', null))),
    'band', p_band,
    'checklistEvidence', pg_catalog.jsonb_build_object(
      'schemaVersion', 6, 'closeness', case p_band when 'match' then 1 else 0 end,
      'evaluatorVersion', 1,
      'judgement', pg_catalog.jsonb_build_object('state', 'none'),
      'requirements', '[]'::jsonb));
$function$;

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000022101'),
  ('00000000-0000-4000-8000-000000022102');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
   'import-fixture@example.test', 'Import Fixture CPL');

insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000022121', 'Import Fixture Co', 'import-fixture-co',
   'America/New_York', '00000000-0000-4000-8000-000000022111');

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022121',
   'Import Fixture Role', 'active', 'America/New_York',
   '00000000-0000-4000-8000-000000022111'),
  ('00000000-0000-4000-8000-000000022132', '00000000-0000-4000-8000-000000022121',
   'Paused Import Role', 'paused', 'America/New_York',
   '00000000-0000-4000-8000-000000022111'),
  ('00000000-0000-4000-8000-000000022133', '00000000-0000-4000-8000-000000022121',
   'Unapproved Brain Role', 'active', 'America/New_York',
   '00000000-0000-4000-8000-000000022111');

insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000022141', '00000000-0000-4000-8000-000000022131'),
  ('00000000-0000-4000-8000-000000022142', '00000000-0000-4000-8000-000000022133');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000022151', '00000000-0000-4000-8000-000000022141',
  1, 'human_edit'::app.brain_version_source, 1, 'import-fixture-checksum',
  '{}'::jsonb, '00000000-0000-4000-8000-000000022111'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000022151',
  latest_approved_version_id = '00000000-0000-4000-8000-000000022151'
where id = '00000000-0000-4000-8000-000000022141';

-- Thread 61: approved checklist, no judgement. 62: archived. 63: approved
-- checklist with a judgement preference. 64: current version never approved.
-- 65: a legacy (non-checklist) version. 66: on the Role whose Brain is unapproved.
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000022161', '00000000-0000-4000-8000-000000022131',
   '00000000-0000-4000-8000-000000022171', '00000000-0000-4000-8000-000000022171'),
  ('00000000-0000-4000-8000-000000022162', '00000000-0000-4000-8000-000000022131',
   null, null),
  ('00000000-0000-4000-8000-000000022163', '00000000-0000-4000-8000-000000022131',
   '00000000-0000-4000-8000-000000022173', '00000000-0000-4000-8000-000000022173'),
  ('00000000-0000-4000-8000-000000022164', '00000000-0000-4000-8000-000000022131',
   '00000000-0000-4000-8000-000000022174', null),
  ('00000000-0000-4000-8000-000000022165', '00000000-0000-4000-8000-000000022131',
   '00000000-0000-4000-8000-000000022175', '00000000-0000-4000-8000-000000022175'),
  ('00000000-0000-4000-8000-000000022166', '00000000-0000-4000-8000-000000022133',
   null, null);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values
  ('00000000-0000-4000-8000-000000022171', '00000000-0000-4000-8000-000000022161',
   1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000022151',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Employer includes Acme', 'No preferences yet', 'Synthetic import fixture.',
   '00000000-0000-4000-8000-000000022111'),
  ('00000000-0000-4000-8000-000000022173', '00000000-0000-4000-8000-000000022163',
   1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000022151',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[{"kind":"judgement","text":"Has built a go-to-market motion","weight":"high"}],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Employer includes Acme', 'Judged preference', 'Synthetic import fixture.',
   '00000000-0000-4000-8000-000000022111'),
  ('00000000-0000-4000-8000-000000022174', '00000000-0000-4000-8000-000000022164',
   1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000022151',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Unapproved', 'Unapproved', 'Synthetic import fixture.',
   '00000000-0000-4000-8000-000000022111'),
  ('00000000-0000-4000-8000-000000022175', '00000000-0000-4000-8000-000000022165',
   1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000022151',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
   'Current title includes Engineer', 'No ranking criteria', 'Synthetic import fixture.',
   '00000000-0000-4000-8000-000000022111');

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000022174'
where id = '00000000-0000-4000-8000-000000022164';

update app.strategies
set archived_at = pg_catalog.transaction_timestamp(),
  archived_by_member_id = '00000000-0000-4000-8000-000000022111'
where id = '00000000-0000-4000-8000-000000022162';

-- Sophia: already on the Role and approved before any import runs.
insert into app.people (id, full_name, current_headline) values
  ('00000000-0000-4000-8000-000000022181', 'Sophia Armitano', 'Approved already'),
  ('00000000-0000-4000-8000-000000022182', 'Suppressed Known', 'Known and suppressed');

insert into app.person_identifiers (
  person_id, kind, provider_connection_id, raw_value, normalized_value,
  is_primary, first_seen_at, last_seen_at
) values
  ('00000000-0000-4000-8000-000000022181', 'linkedin_url', null,
   'https://www.linkedin.com/in/sophia-armitano', 'https://www.linkedin.com/in/sophia-armitano',
   true, pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()),
  ('00000000-0000-4000-8000-000000022182', 'linkedin_url', null,
   'https://www.linkedin.com/in/suppressed-known', 'https://www.linkedin.com/in/suppressed-known',
   true, pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp());

select outcome, candidacy_id
from private.open_candidacy(
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022181',
  'system', null, null, null, null, 'sourcing_run_result',
  pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp(),
  pg_catalog.gen_random_uuid(), '{}'::jsonb
) \gset sophia_

select outcome from private.transition_candidate(
  :'sophia_candidacy_id'::uuid, 'cpl_approved'::app.candidate_pipeline_state,
  'member'::app.actor_kind, '00000000-0000-4000-8000-000000022111', null, null, null,
  'review', null, 'fixture approval', 0, pg_catalog.transaction_timestamp(),
  pg_catalog.gen_random_uuid(), null, '{}'::jsonb
) \gset sophia_approved_

select is(
  (select current_pipeline_state::text || ':' || lock_version::text
   from app.candidacies where id = :'sophia_candidacy_id'::uuid),
  'cpl_approved:1',
  'fixture: Sophia is approved on the Role before any import'
);

-- A company suppression by LinkedIn identifier only (no person row) and one on
-- a known person.
insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values
  ('00000000-0000-4000-8000-000000022191', '00000000-0000-4000-8000-000000022121',
   null, 'client_dnc', 'cpl_manual', true, 'member',
   '00000000-0000-4000-8000-000000022111'),
  ('00000000-0000-4000-8000-000000022192', '00000000-0000-4000-8000-000000022121',
   '00000000-0000-4000-8000-000000022182', 'client_dnc', 'cpl_manual', true, 'member',
   '00000000-0000-4000-8000-000000022111');

insert into app.company_suppression_identifiers (
  suppression_id, company_id, kind, raw_value, normalized_value
) values (
  '00000000-0000-4000-8000-000000022191', '00000000-0000-4000-8000-000000022121',
  'linkedin_url', 'https://www.linkedin.com/in/do-not-contact',
  'linkedin.com/in/do-not-contact'
);

set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- request_linkedin_import: refusals, run as the web runtime
-- ---------------------------------------------------------------------------

set local role provena_web;

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/one'], 'k-forbidden', pg_catalog.gen_random_uuid())),
  'actor_forbidden', 'a wrong auth user is forbidden');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array[]::text[], 'k-empty', pg_catalog.gen_random_uuid())),
  'invalid_request', 'no URL is an invalid request');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  (select pg_catalog.array_agg('https://www.linkedin.com/in/person-' || n)
   from pg_catalog.generate_series(1, 51) as n),
  'k-fifty-one', pg_catalog.gen_random_uuid())),
  'invalid_request', 'fifty-one URLs are an invalid request');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['linkedin.com/in/not-canonical'], 'k-not-canonical', pg_catalog.gen_random_uuid())),
  'invalid_request', 'a URL that is not in canonical form is refused');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/company/acme'], 'k-company', pg_catalog.gen_random_uuid())),
  'invalid_request', 'a company page URL is refused');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/one'], null, pg_catalog.gen_random_uuid())),
  'invalid_request', 'a missing idempotency key is refused');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/one'], 'k-no-role', pg_catalog.gen_random_uuid())),
  'role_not_found', 'an unknown Role is not found');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022132', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/one'], 'k-paused', pg_catalog.gen_random_uuid())),
  'role_inactive', 'a paused Role cannot import');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/one'], 'k-no-thread', pg_catalog.gen_random_uuid())),
  'thread_not_found', 'an unknown chat is not found');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022162',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/one'], 'k-archived-thread', pg_catalog.gen_random_uuid())),
  'thread_archived', 'an archived chat cannot import');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022133', '00000000-0000-4000-8000-000000022166',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/one'], 'k-brain', pg_catalog.gen_random_uuid())),
  'role_brain_not_approved', 'a Role whose Brain is not approved cannot import');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022164',
  '00000000-0000-4000-8000-000000022174', 0,
  array['https://www.linkedin.com/in/one'], 'k-not-approved', pg_catalog.gen_random_uuid())),
  'not_approved', 'a chat whose checklist is not approved cannot import');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022173', 0,
  array['https://www.linkedin.com/in/one'], 'k-wrong-version', pg_catalog.gen_random_uuid())),
  'conflict', 'a version other than the chat''s current one conflicts');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 7,
  array['https://www.linkedin.com/in/one'], 'k-stale-lock', pg_catalog.gen_random_uuid())),
  'conflict', 'a stale lock version conflicts');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022165',
  '00000000-0000-4000-8000-000000022175', 0,
  array['https://www.linkedin.com/in/one'], 'k-legacy', pg_catalog.gen_random_uuid())),
  'checklist_required', 'a legacy version cannot evaluate imported profiles');

set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.imports
   where company_id = '00000000-0000-4000-8000-000000022121'),
  0, 'no refusal wrote an import');

-- ---------------------------------------------------------------------------
-- request_linkedin_import: the happy path and its guards
-- ---------------------------------------------------------------------------

set local role provena_web;

select outcome, import_id, run_id, job_id, run_number, outbox_event_id
from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array[
    'https://www.linkedin.com/in/new-person',
    'https://www.linkedin.com/in/sophia-armitano',
    'https://www.linkedin.com/in/do-not-contact',
    'https://www.linkedin.com/in/not-found-person',
    'https://www.linkedin.com/in/suppressed-known',
    'https://www.linkedin.com/in/new-person'],
  'k-import-1', '00000000-0000-4000-8000-000000022199') \gset import1_

set local role provena_migrator;

select is(:'import1_outcome'::text, 'created',
  'an approved chat imports; a repeated URL collapses');

select is(
  (select row_count::text || ':' || type || ':' || status::text
   from app.imports where id = :'import1_import_id'::uuid),
  '5:linkedin_urls:pending', 'one import of five rows, pending');

select is(
  (select pg_catalog.array_agg(normalized_json ->> 'linkedinUrl' order by row_number)
   from app.import_rows where import_id = :'import1_import_id'::uuid),
  array[
    'https://www.linkedin.com/in/new-person',
    'https://www.linkedin.com/in/sophia-armitano',
    'https://www.linkedin.com/in/do-not-contact',
    'https://www.linkedin.com/in/not-found-person',
    'https://www.linkedin.com/in/suppressed-known']::text[],
  'rows keep the order the URLs arrived in');

select is(
  (select source::text || ':' || (source_import_id = :'import1_import_id'::uuid)::text
     || ':' || status::text || ':' || (requested_by_member_id
       = '00000000-0000-4000-8000-000000022111')::text
     || ':' || (strategy_version_id = '00000000-0000-4000-8000-000000022171')::text
   from app.sourcing_runs where id = :'import1_run_id'::uuid),
  'linkedin_url_import:true:queued:true:true',
  'the run records the source, the import, who requested it and the pinned version');

select is(
  (select job_type || ':' || workload_lane || ':' || subject_type || ':' || status::text
   from app.job_runs where id = :'import1_job_id'::uuid),
  'import-linkedin-profiles-v1:bulk:sourcing_run:pending',
  'one pending bulk job for the run');

select is(
  (select pg_catalog.array_agg(key order by key)
   from app.outbox_events as outbox
   cross join lateral pg_catalog.jsonb_object_keys(outbox.payload_json) as key
   where outbox.id = :'import1_outbox_event_id'::uuid),
  array['candidacyId','causationId','companyId','correlationId','outboxEventId',
    'recordId','roleId','schemaVersion']::text[],
  'the outbox payload carries exactly the envelope identifiers');

select is(
  (select event_type || ':' || (payload_json ->> 'recordId')
   from app.outbox_events where id = :'import1_outbox_event_id'::uuid),
  'provena/linkedin-import.requested.v1:' || :'import1_job_id',
  'the event names the job it wakes');

select ok(
  not exists (
    select 1 from app.outbox_events as outbox
    where outbox.id = :'import1_outbox_event_id'::uuid
      and outbox.payload_json::text like '%linkedin.com%'),
  'the event carries no URL');

select is(
  (select action || ':' || (after_json ->> 'urlCount')
   from app.audit_events where resource_id = :'import1_import_id'::uuid),
  'sourcing.linkedin_import_requested:5', 'one audit row with the URL count');

select ok(
  not exists (
    select 1 from app.audit_events
    where resource_id = :'import1_import_id'::uuid
      and after_json::text like '%linkedin.com%'),
  'the audit row carries no URL');

set local role provena_web;

select is((select outcome || ':' || was_replayed::text
  || ':' || (run_id = :'import1_run_id'::uuid)::text
  from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array[
    'https://www.linkedin.com/in/new-person',
    'https://www.linkedin.com/in/sophia-armitano',
    'https://www.linkedin.com/in/do-not-contact',
    'https://www.linkedin.com/in/not-found-person',
    'https://www.linkedin.com/in/suppressed-known'],
  'k-import-1', pg_catalog.gen_random_uuid())),
  'replayed:true:true', 'the same key and URLs replay the original import');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/other'], 'k-import-1', pg_catalog.gen_random_uuid())),
  'idempotency_conflict', 'the same key with other URLs conflicts');

select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/other'], 'k-import-2', pg_catalog.gen_random_uuid())),
  'import_active', 'a second import is refused while one is in flight');

select is(
  (select outcome || ':' || (import_id = :'import1_import_id'::uuid)::text
     || ':' || run_status || ':' || row_count::text || ':' || settled_row_count::text
   from private.load_linkedin_import_status(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131')),
  'loaded:true:queued:5:0', 'the status read reports the in-flight import');

set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Worker doors
-- ---------------------------------------------------------------------------

select is((select outcome from private.claim_linkedin_import_row(
  :'import1_job_id'::uuid, 0)), 'not_found', 'ordinal zero is not found');
select is((select outcome from private.claim_linkedin_import_row(
  pg_catalog.gen_random_uuid(), 1)), 'not_found', 'an unknown job is not found');
select is((select outcome from private.claim_linkedin_import_row(
  :'import1_job_id'::uuid, 8)), 'not_found',
  'a row far past the end is not found, not a stop');

-- Row 1: a new person is claimed for a paid fetch.
select outcome, claim_token, linkedin_url, import_row_id, remaining_credit_milli,
  spec_json ->> 'kind' as spec_kind
from private.claim_linkedin_import_row(:'import1_job_id'::uuid, 1) \gset claim1_

select is(:'claim1_outcome'::text || ':' || :'claim1_linkedin_url'::text || ':' || :'claim1_spec_kind'::text,
  'row:https://www.linkedin.com/in/new-person:checklist',
  'a new person returns the row operands with the pinned checklist');
select is(:'claim1_remaining_credit_milli'::integer, 250000,
  'the whole credit cap is the first row''s budget');
select is(
  (select run_row.status::text || ':' || job_row.status::text || ':' || import_row.status::text
     || ':' || (select status::text from app.import_rows where id = :'claim1_import_row_id'::uuid)
   from app.sourcing_runs as run_row
   join app.job_runs as job_row on job_row.id = run_row.job_run_id
   join app.imports as import_row on import_row.id = run_row.source_import_id
   where run_row.id = :'import1_run_id'::uuid),
  'running:processing:processing:processing',
  'the first claim moves the run, job, import and row forward');
select is(
  (select status from app.idempotency_records
   where scope = 'provider_effect:crust'
     and idempotency_key = 'v1|linkedin_import_row|' || :'claim1_import_row_id'),
  'processing', 'the paid fetch is fenced by a provider effect');

-- Reset the shared account-wide gate so each row below is admitted at once.
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

-- Row 2: Sophia is already on the Role and approved. No fetch, nothing touched.
select outcome, import_row_id from private.claim_linkedin_import_row(
  :'import1_job_id'::uuid, 2) \gset claim2_

select is(:'claim2_outcome'::text, 'duplicate', 'a person already on the Role is never fetched');
select is(
  (select status::text || ':' || (normalized_json ->> 'outcome') || ':'
     || (person_id = '00000000-0000-4000-8000-000000022181')::text || ':'
     || (candidacy_id = :'sophia_candidacy_id'::uuid)::text
   from app.import_rows where id = :'claim2_import_row_id'::uuid),
  'succeeded:already_in_role:true:true',
  'the row names the existing person and Candidacy');
select is(
  (select current_pipeline_state::text || ':' || lock_version::text
   from app.candidacies where id = :'sophia_candidacy_id'::uuid),
  'cpl_approved:1', 'Sophia stays approved at the same lock version');
select ok(
  not exists (
    select 1 from app.idempotency_records
    where scope = 'provider_effect:crust'
      and idempotency_key = 'v1|linkedin_import_row|' || :'claim2_import_row_id'),
  'no provider effect was claimed for a duplicate');

-- Row 3: suppressed by identifier alone. Row 5: a known person who is suppressed.
select outcome, import_row_id from private.claim_linkedin_import_row(
  :'import1_job_id'::uuid, 3) \gset claim3_
select is(:'claim3_outcome'::text, 'suppressed', 'a suppressed identifier is not fetched');
select is(
  (select status::text || ':' || error_code || ':'
     || (suppression_id = '00000000-0000-4000-8000-000000022191')::text
   from app.import_rows where id = :'claim3_import_row_id'::uuid),
  'cancelled:suppressed:true', 'the row names the suppression that stopped it');

select outcome, import_row_id from private.claim_linkedin_import_row(
  :'import1_job_id'::uuid, 5) \gset claim5_
select is(:'claim5_outcome'::text, 'suppressed', 'a known suppressed person is not fetched');
select is(
  (select (suppression_id = '00000000-0000-4000-8000-000000022192')::text
     || ':' || (person_id = '00000000-0000-4000-8000-000000022182')::text
   from app.import_rows where id = :'claim5_import_row_id'::uuid),
  'true:true', 'the row names the known person and their suppression');

-- Row 4: claimed for a fetch.
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null
where singleton;
select outcome, claim_token, import_row_id from private.claim_linkedin_import_row(
  :'import1_job_id'::uuid, 4) \gset claim4_
select is(:'claim4_outcome'::text, 'row', 'a not-yet-known person is claimed');

-- The gate holds the next claim: waiting names when to come back.
select outcome, next_eligible_at is not null as has_time
from private.claim_linkedin_import_row(:'import1_job_id'::uuid, 6) \gset past_end_
select is(:'past_end_outcome'::text, 'stop', 'the claim past the last row stops');

-- A stale claim token and an expired lease fence the settle door.
select is((select outcome from private.settle_linkedin_import_row(
  :'import1_job_id'::uuid, pg_catalog.gen_random_uuid(),
  :'claim1_import_row_id'::uuid, 'failed', 'profile_not_found', null, null)),
  'stale', 'a settle with another claim token is stale');

select is((select outcome from private.complete_linkedin_import(
  :'import1_job_id'::uuid, pg_catalog.gen_random_uuid())),
  'stale', 'a completion with another claim token is stale');

-- Completion needs every row settled.
select claim_token from private.claim_linkedin_import_row(:'import1_job_id'::uuid, 6)
\gset stop_
select is((select outcome from private.complete_linkedin_import(
  :'import1_job_id'::uuid, :'stop_claim_token'::uuid)),
  'rows_unsettled', 'an import with a row still processing does not complete');

-- Persist row 1 through the shared door, then settle it imported.
select outcome, persisted_count from private.persist_sourcing_run_chunk(
  :'import1_job_id'::uuid, :'stop_claim_token'::uuid,
  pg_catalog.jsonb_build_array(
    pg_temp.profile_row(1, 'https://www.linkedin.com/in/new-person',
      'New Person', 'near_miss', 'crust-221-new')
  )) \gset persist1_
select is(:'persist1_outcome'::text || ':' || :'persist1_persisted_count'::text,
  'persisted:1', 'the profile persists through the shared door');

select is((select outcome from private.settle_linkedin_import_row(
  :'import1_job_id'::uuid, :'stop_claim_token'::uuid,
  :'claim1_import_row_id'::uuid, 'imported', null, 1000, 0)),
  'settled', 'row 1 settles imported');

select is(
  (select status::text || ':' || (normalized_json ->> 'outcome') || ':'
     || (person_id is not null)::text || ':' || (candidacy_id is not null)::text
   from app.import_rows where id = :'claim1_import_row_id'::uuid),
  'succeeded:imported:true:true',
  'the row derives its person and Candidacy from the persisted result');

select is(
  (select current_pipeline_state::text from app.candidacies
   where id = (select candidacy_id from app.import_rows where id = :'claim1_import_row_id'::uuid)),
  'surfaced', 'an imported person enters the review queue surfaced, never approved');

select is(
  (select status from app.idempotency_records
   where scope = 'provider_effect:crust'
     and idempotency_key = 'v1|linkedin_import_row|' || :'claim1_import_row_id'),
  'completed', 'the provider effect completes with the row');

select is((select outcome from private.settle_linkedin_import_row(
  :'import1_job_id'::uuid, :'stop_claim_token'::uuid,
  :'claim1_import_row_id'::uuid, 'imported', null, 1000, 0)),
  'replayed', 'settling a settled row replays without writing');

select is(
  (select credits_used_milli::text || ':' || scanned_count::text || ':' || near_miss_count::text
   from app.sourcing_runs where id = :'import1_run_id'::uuid),
  '1000:1:1', 'a replay did not count the row twice');

-- Row 4 fails: the profile is not on the provider.
select is((select outcome from private.settle_linkedin_import_row(
  :'import1_job_id'::uuid, :'stop_claim_token'::uuid,
  :'claim4_import_row_id'::uuid, 'failed', 'profile_not_found', 1000, null)),
  'settled', 'row 4 settles failed');
select is(
  (select status::text || ':' || error_code from app.import_rows
   where id = :'claim4_import_row_id'::uuid),
  'failed:profile_not_found', 'the row carries its closed code');

-- ---------------------------------------------------------------------------
-- Completion: the run ranks and stops for its own reason
-- ---------------------------------------------------------------------------

select outcome, run_id, net_new_count from private.complete_linkedin_import(
  :'import1_job_id'::uuid, :'stop_claim_token'::uuid) \gset done1_

select is(:'done1_outcome'::text || ':' || :'done1_net_new_count'::text, 'completed:1',
  'an import whose rows all settled completes');

select is(
  (select run_row.status::text || ':' || run_row.stop_reason || ':' || run_row.returned_count::text
     || ':' || run_row.scanned_count::text || ':' || run_row.credits_used_milli::text
     || ':' || (run_row.completed_at is not null)::text
   from app.sourcing_runs as run_row where run_row.id = :'import1_run_id'::uuid),
  'completed:import_complete:1:1:2000:true',
  'the run completes with the import stop reason and its spend');

select is(
  (select import_row.status::text || ':' || import_row.succeeded_row_count::text
     || ':' || import_row.failed_row_count::text || ':' || (import_row.completed_at is not null)::text
   from app.imports as import_row where import_row.id = :'import1_import_id'::uuid),
  'succeeded:2:1:true',
  'the import counts the imported and existing rows as succeeded and the missing profile as failed');

select is(
  (select job_row.status::text || ':' || (job_row.claim_token is null)::text
   from app.job_runs as job_row where job_row.id = :'import1_job_id'::uuid),
  'succeeded:true', 'the job succeeds and releases its claim');

select is((select outcome from private.complete_linkedin_import(
  :'import1_job_id'::uuid, :'stop_claim_token'::uuid)),
  'replayed', 'completing a completed import replays');
select is((select outcome from private.claim_linkedin_import_row(:'import1_job_id'::uuid, 1)),
  'already_settled', 'a finished job claims nothing more');
select is((select outcome from private.dead_letter_linkedin_import(:'import1_job_id'::uuid)),
  'replayed', 'dead-lettering a finished job replays');
select is((select outcome from private.dead_letter_linkedin_import(pg_catalog.gen_random_uuid())),
  'not_found', 'dead-lettering an unknown job is not found');

select is(
  (select pg_catalog.count(*)::integer from app.people p
   join app.person_identifiers i on i.person_id = p.id
   where i.normalized_value = 'https://www.linkedin.com/in/sophia-armitano'),
  1, 'Sophia is still one person');

-- ---------------------------------------------------------------------------
-- The review surface reads the import run; decisions work on it
-- ---------------------------------------------------------------------------

set local role provena_web;

select is(
  (select outcome || ':' || (run_json ->> 'status') || ':' || (rows_json -> 0 ->> 'fullName')
     || ':' || pg_catalog.jsonb_array_length(rows_json)::text
   from private.load_sourcing_run_results_filtered_page(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', :'import1_run_id'::uuid, 1, 25,
     null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000022161', 'all')),
  'loaded:completed:New Person:1',
  'the results page reads the import run');

select is(
  (select pg_catalog.array_agg(run_key order by run_key collate "C")
   from private.load_sourcing_run_results_filtered_page(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', :'import1_run_id'::uuid, 1, 25,
     null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000022161', 'all') as page
   cross join lateral pg_catalog.jsonb_object_keys(page.run_json) as run_key),
  array['batchSize','completedAt','createdAt','eligibleCount','evaluationJobId','failureCode',
    'hiddenCount','id','judgementCriteriaCount','kind','matchCount','missingCount',
    'nearMissCount','netNewCount','pendingJudgementCount','returnedCount','runNumber',
    'scoredCount','status']::text[],
  'the results run summary carries exactly the keys an older web build decodes');

select is(
  (select rows_json -> 0 ->> 'band' || ':' || (rows_json -> 0 ->> 'eligibility')
   from private.load_sourcing_run_results_filtered_page(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', :'import1_run_id'::uuid, 1, 25,
     null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000022161', 'all')),
  'near_miss:eligible', 'the imported person is reviewable with their band');

select is(
  (select outcome from private.load_sourcing_run_results_filtered_page(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', :'import1_run_id'::uuid, 1, 25,
     null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000022163', 'all')),
  'run_not_found', 'another chat cannot read the import run');

select run_json ->> 'undecidedCount' as undecided from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', :'import1_run_id'::uuid, array[]::uuid[], false)
where run_json is not null \gset facets1_
select is(:'facets1_undecided'::text, '1', 'the facets read counts the import run''s undecided person');

set local role provena_migrator;
select id as only_result_id from app.sourcing_run_results
where sourcing_run_id = :'import1_run_id'::uuid \gset import1_
set local role provena_web;

select (row_json ->> 'resultId') as result_id, (row_json ->> 'candidacyId') as candidacy_id,
  (row_json ->> 'profileSnapshotId') as snapshot_id,
  (row_json ->> 'strategyVersionId') as version_id,
  (row_json ->> 'candidacyLockVersion') as lock_version
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', :'import1_run_id'::uuid,
  array[:'import1_only_result_id'::uuid], false)
where row_json is not null \gset facet_row1_

select is(
  (select (row_json ->> 'runId') || ':' || (row_json ->> 'pendingCount')
   from private.load_unfinished_candidate_review_runs(
    '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
    '00000000-0000-4000-8000-000000022131') where row_json is not null limit 1),
  :'import1_run_id'::text || ':1', 'the review queue lists the import run with its pending count');
select is(
  (select pg_catalog.array_agg(run_key order by run_key collate "C")
   from private.load_unfinished_candidate_review_runs(
    '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
    '00000000-0000-4000-8000-000000022131') as unfinished
   cross join lateral pg_catalog.jsonb_object_keys(unfinished.row_json) as run_key
   where unfinished.row_json is not null limit 14),
  array['approvedCount','completedAt','entryPass','entryResultId','pendingCount','rejectedCount',
    'runId','runNumber','skippedCount','storedCount','strategyId','threadNumber','threadTitle',
    'unavailableCount']::text[],
  'the review queue rows carry exactly the keys an older web build decodes');

select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', :'import1_run_id'::uuid,
  :'facet_row1_result_id'::uuid, :'facet_row1_candidacy_id'::uuid,
  :'facet_row1_snapshot_id'::uuid, :'facet_row1_version_id'::uuid,
  :'facet_row1_lock_version'::bigint, 'pending',
  '00000000-0000-4000-8000-000000022201', '00000000-0000-4000-8000-000000022202',
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb) \gset approve1_
select is(:'approve1_outcome'::text, 'approved', 'an imported person is approved through the existing door');

set local role provena_migrator;

select is(
  (select current_pipeline_state::text || ':' || lock_version::text
   from app.candidacies where id = :'facet_row1_candidacy_id'::uuid),
  'cpl_approved:2', 'approval moves surfaced to Ready and nothing else');

select ok(
  not exists (
    select 1 from app.outbox_events
    where event_type in ('provena/publication.enrich.requested.v1',
      'provena/provider-campaign.launch.requested.v1',
      'provena/message-draft.generate.requested.v1')
      and aggregate_id in (
        select id from app.sourcing_runs where role_id = '00000000-0000-4000-8000-000000022131')),
  'importing and approving enqueue no publication, launch or draft work');

select ok(
  not exists (select 1 from app.messages),
  'no message was created');

-- ---------------------------------------------------------------------------
-- Read model
-- ---------------------------------------------------------------------------

set local role provena_web;

select is(
  (select pg_catalog.jsonb_array_length(imports_json)::text
     || ':' || (imports_json -> 0 ->> 'status')
     || ':' || (imports_json -> 0 ->> 'importedByName')
     || ':' || (imports_json -> 0 ->> 'runStatus')
     || ':' || (imports_json -> 0 ->> 'strategyId')
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131')),
  '1:succeeded:Import Fixture CPL:completed:00000000-0000-4000-8000-000000022161',
  'the read lists the import with who ran it and its chat');

-- A Member with no display name still has a readable import.
set local role provena_migrator;
update app.members set display_name = '   ' where id = '00000000-0000-4000-8000-000000022111';
set local role provena_web;
select is(
  (select (imports_json -> 0 -> 'importedByName') = 'null'::jsonb
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131')),
  true, 'a blank display name reads as null, not as an empty name');
select is(
  (select (sources_json -> 0 -> 'requestedByName') = 'null'::jsonb
   from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', array[:'import1_run_id'::uuid])),
  true, 'a blank requester name reads as null from the run sources door');
set local role provena_migrator;
update app.members set display_name = 'Import Fixture CPL'
where id = '00000000-0000-4000-8000-000000022111';
set local role provena_web;

select is(
  (select pg_catalog.array_agg(row_value ->> 'outcome' order by (row_value ->> 'rowNumber')::integer)
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json -> 0 -> 'rows') as row_value),
  array['imported', 'already_in_role', 'suppressed', 'failed', 'suppressed']::text[],
  'each URL carries its own outcome');

select is(
  (select (row_value ->> 'candidacyState') || ':' || (row_value ->> 'fullName')
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json -> 0 -> 'rows') as row_value
   where (row_value ->> 'rowNumber')::integer = 2),
  'cpl_approved:Sophia Armitano', 'an existing approved Candidacy is reported as such');

select is(
  (select (row_value ->> 'errorCode') || ':' || (row_value ->> 'status')
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json -> 0 -> 'rows') as row_value
   where (row_value ->> 'rowNumber')::integer = 4),
  'profile_not_found:failed', 'a failed URL carries its closed code');

select is(
  (select outcome || ':' || coalesce(import_id::text, 'none')
   from private.load_linkedin_import_status(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131')),
  'loaded:none', 'no import is in flight once it completed');

select is((select outcome from private.load_linkedin_imports(
  '00000000-0000-4000-8000-000000022111', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000022131')), 'actor_forbidden',
  'the read refuses a wrong auth user');
select is((select outcome from private.load_linkedin_imports(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  pg_catalog.gen_random_uuid())), 'role_not_found', 'the read refuses an unknown Role');

-- ---------------------------------------------------------------------------
-- A second import: crash recovery, a rejected decision, retried failures
-- ---------------------------------------------------------------------------

select outcome, import_id, run_id, job_id from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array[
    'https://www.linkedin.com/in/crashed-before-persist',
    'https://www.linkedin.com/in/second-person',
    'https://www.linkedin.com/in/crashed-after-persist'],
  'k-import-second', pg_catalog.gen_random_uuid()) \gset import2_
select is(:'import2_outcome'::text, 'created', 'a new import starts once the previous one finished');

set local role provena_migrator;
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;

select import_row_id from private.claim_linkedin_import_row(:'import2_job_id'::uuid, 1) \gset i2row1_
-- The worker dies after the paid call and before persistence: the same row
-- claimed again fails as unknown instead of paying twice.
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select outcome from private.claim_linkedin_import_row(:'import2_job_id'::uuid, 1) \gset i2row1_again_
select is(:'i2row1_again_outcome'::text, 'ambiguous', 'a row left processing with no result is not fetched again');
select is(
  (select status::text || ':' || error_code from app.import_rows where id = :'i2row1_import_row_id'::uuid),
  'failed:sourcing_search_outcome_unknown', 'the row says the outcome is unknown');
select is(
  (select response_json ->> 'state' from app.idempotency_records
   where scope = 'provider_effect:crust'
     and idempotency_key = 'v1|linkedin_import_row|' || :'i2row1_import_row_id'),
  'ambiguous', 'the provider effect is marked ambiguous');
select is(
  (select run_row.status::text from app.sourcing_runs run_row where run_row.id = :'import2_run_id'::uuid),
  'running', 'an unknown row does not fail the whole import');

update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select import_row_id, claim_token from private.claim_linkedin_import_row(:'import2_job_id'::uuid, 2) \gset i2row2_
select outcome from private.persist_sourcing_run_chunk(:'import2_job_id'::uuid, :'i2row2_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.profile_row(2, 'https://www.linkedin.com/in/second-person',
    'Second Person', 'near_miss', null))) \gset i2persist2_
select outcome from private.settle_linkedin_import_row(
  :'import2_job_id'::uuid, :'i2row2_claim_token'::uuid, :'i2row2_import_row_id'::uuid,
  'imported', null, 1000, null) \gset i2settle2_
select is(:'i2persist2_outcome'::text || ':' || :'i2settle2_outcome'::text, 'persisted:settled',
  'row 2 persists and settles');

update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select import_row_id, claim_token from private.claim_linkedin_import_row(:'import2_job_id'::uuid, 3) \gset i2row3_
select outcome from private.persist_sourcing_run_chunk(:'import2_job_id'::uuid, :'i2row3_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.profile_row(3, 'https://www.linkedin.com/in/crashed-after-persist',
    'Persisted Then Lost', 'match', 'crust-221-lost'))) \gset i2persist3_
-- The worker dies after persistence and before settlement.
select outcome from private.claim_linkedin_import_row(:'import2_job_id'::uuid, 3) \gset i2row3_again_
select is(:'i2row3_again_outcome'::text, 'row_settled',
  'a row whose profile reached the database settles from it');
select is(
  (select status::text || ':' || (normalized_json ->> 'outcome')
   from app.import_rows where id = :'i2row3_import_row_id'::uuid),
  'succeeded:imported', 'the recovered row is imported, not unknown');

select claim_token from private.claim_linkedin_import_row(:'import2_job_id'::uuid, 4) \gset i2stop_
select outcome from private.complete_linkedin_import(:'import2_job_id'::uuid, :'i2stop_claim_token'::uuid)
\gset i2done_
select is(:'i2done_outcome'::text, 'completed', 'the second import completes with a failed row');
select is(
  (select match_count::text || ':' || near_miss_count::text || ':' || scanned_count::text
   from app.sourcing_runs where id = :'import2_run_id'::uuid),
  '1:1:2', 'the run counts its two persisted profiles by band');
select is(
  (select match_rank::text from app.sourcing_run_results
   where sourcing_run_id = :'import2_run_id'::uuid and provider_rank = 3),
  '1', 'completion re-ranks the run so a match precedes a near miss');

-- A rejection works on an import run too.
select id as second_result_id from app.sourcing_run_results
where sourcing_run_id = :'import2_run_id'::uuid and provider_rank = 2 \gset import2_
set local role provena_web;
select (row_json ->> 'resultId') as result_id, (row_json ->> 'candidacyId') as candidacy_id,
  (row_json ->> 'profileSnapshotId') as snapshot_id,
  (row_json ->> 'strategyVersionId') as version_id,
  (row_json ->> 'candidacyLockVersion') as lock_version
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', :'import2_run_id'::uuid,
  array[:'import2_second_result_id'::uuid], false)
where row_json is not null \gset facet_row2_
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', :'import2_run_id'::uuid,
  :'facet_row2_result_id'::uuid, :'facet_row2_candidacy_id'::uuid,
  :'facet_row2_snapshot_id'::uuid, :'facet_row2_version_id'::uuid,
  :'facet_row2_lock_version'::bigint, 'pending',
  '00000000-0000-4000-8000-000000022203', '00000000-0000-4000-8000-000000022204',
  'standard', 'too_senior', 1, null, null, 'Too senior for this team') \gset reject2_
select is(:'reject2_outcome'::text, 'rejected', 'an imported person is rejected through the existing door');

-- Retrying a failed URL fetches only that URL. A URL that already succeeded is
-- recognised from the identity and costs nothing.
select outcome, import_id, run_id, job_id from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/not-found-person',
    'https://www.linkedin.com/in/second-person'],
  'k-import-3', pg_catalog.gen_random_uuid()) \gset import3_
select is(:'import3_outcome'::text, 'created', 'a retry is a new import under a new key');

set local role provena_migrator;
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select outcome from private.claim_linkedin_import_row(:'import3_job_id'::uuid, 2) \gset retry2_
select is(:'retry2_outcome'::text, 'duplicate',
  'a URL that already holds a Candidacy is not fetched or duplicated on retry');
select is(
  (select pg_catalog.count(*)::integer from app.candidacies
   where role_id = '00000000-0000-4000-8000-000000022131'),
  4, 'the Role holds one Candidacy per person: Sophia, New Person, Second Person, Persisted Then Lost');
select is(
  (select current_pipeline_state::text from app.candidacies
   where id = :'facet_row2_candidacy_id'::uuid),
  'cpl_rejected', 'a retry does not reset a decision');

update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select outcome, claim_token, import_row_id from private.claim_linkedin_import_row(:'import3_job_id'::uuid, 1) \gset retry1_
select is(:'retry1_outcome'::text, 'row', 'the failed URL is fetched again');

-- ---------------------------------------------------------------------------
-- Dead letter: busy under a live lease, then the import is salvaged
-- ---------------------------------------------------------------------------

select outcome, lease_expires_at is not null as has_lease from private.dead_letter_linkedin_import(
  :'import3_job_id'::uuid) \gset busy_
select is(:'busy_outcome'::text, 'busy', 'a live lease keeps the dead-letter door out');
select is((select status::text from app.import_rows where id = :'retry1_import_row_id'::uuid),
  'processing', 'a busy dead-letter wrote nothing');

update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = :'import3_job_id'::uuid;

select throws_ok(
  format($sql$select * from private.dead_letter_linkedin_import(%L::uuid, 'not_a_code')$sql$,
    :'import3_job_id'),
  '22023', 'LinkedIn import dead-letter failure code is invalid.',
  'the dead-letter door accepts only closed failure codes');

select is((select outcome from private.dead_letter_linkedin_import(
  :'import3_job_id'::uuid, 'workflow_retries_exhausted')), 'dead_lettered',
  'an expired lease lets the dead-letter door through');

select is(
  (select status::text || ':' || error_code from app.import_rows where id = :'retry1_import_row_id'::uuid),
  'failed:sourcing_search_outcome_unknown',
  'a dispatched row that never settled fails as unknown');
select is(
  (select run_row.status::text || ':' || run_row.stop_reason
   from app.sourcing_runs run_row where run_row.id = :'import3_run_id'::uuid),
  'completed:import_complete',
  'the run of a lost worker is completed so what persisted stays reviewable');
select is(
  (select job_row.status::text || ':' || job_row.error_code
   from app.job_runs job_row where job_row.id = :'import3_job_id'::uuid),
  'dead_lettered:workflow_retries_exhausted', 'the job records that its worker was lost');
select is(
  (select import_row.status::text || ':' || import_row.succeeded_row_count::text
     || ':' || import_row.failed_row_count::text
   from app.imports import_row where import_row.id = :'import3_import_id'::uuid),
  'succeeded:1:1', 'the import keeps its succeeded row and counts its failed one');
select is((select outcome from private.dead_letter_linkedin_import(:'import3_job_id'::uuid)),
  'replayed', 'a second dead-letter replays');

-- ---------------------------------------------------------------------------
-- A version with a judged criterion hands the run to the judge
-- ---------------------------------------------------------------------------

set local role provena_web;
select outcome, import_id, run_id, job_id from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022163',
  '00000000-0000-4000-8000-000000022173', 0,
  array['https://www.linkedin.com/in/judged-person'],
  'k-import-judged', pg_catalog.gen_random_uuid()) \gset import4_
select is(:'import4_outcome'::text, 'created', 'the judged chat imports once the earlier import finished');

set local role provena_migrator;
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select import_row_id, claim_token from private.claim_linkedin_import_row(:'import4_job_id'::uuid, 1) \gset i4row1_
select outcome from private.persist_sourcing_run_chunk(:'import4_job_id'::uuid, :'i4row1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.profile_row(1, 'https://www.linkedin.com/in/judged-person',
    'Judged Person', 'near_miss', null))) \gset i4persist_
select outcome from private.settle_linkedin_import_row(
  :'import4_job_id'::uuid, :'i4row1_claim_token'::uuid, :'i4row1_import_row_id'::uuid,
  'imported', null, 1000, null) \gset i4settle_
select is(
  (select result_row.eligibility || ':' || (result_row.candidacy_id is null)::text
     || ':' || (result_row.code_checklist_evidence_json is not null)::text
   from app.sourcing_run_results result_row where result_row.sourcing_run_id = :'import4_run_id'::uuid),
  'awaiting_judgement:true:true',
  'a judged chat stages the profile for the judge without opening a Candidacy');
select is(
  (select status::text || ':' || (normalized_json ->> 'outcome') || ':' || (candidacy_id is null)::text
   from app.import_rows where id = :'i4row1_import_row_id'::uuid),
  'succeeded:imported:true', 'the row is imported while it waits for the judge');

select claim_token from private.claim_linkedin_import_row(:'import4_job_id'::uuid, 2) \gset i4stop_
select outcome from private.complete_linkedin_import(:'import4_job_id'::uuid, :'i4stop_claim_token'::uuid) \gset i4done_
select is(:'i4done_outcome'::text, 'evaluating', 'an import with a staged profile hands off to evaluation');
select is(
  (select run_row.status::text || ':' || run_row.stop_reason
   from app.sourcing_runs run_row where run_row.id = :'import4_run_id'::uuid),
  'evaluating:import_complete', 'the run waits for the judge');
select is(
  (select pg_catalog.count(*)::integer from app.job_runs
   where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'import4_run_id'::uuid),
  1, 'one evaluation job was queued');
select is(
  (select pg_catalog.count(*)::integer from app.outbox_events
   where event_type = 'provena/sourcing-run.evaluation.requested.v1'
     and aggregate_id = :'import4_run_id'::uuid),
  1, 'one evaluation event was queued');

set local role provena_web;
select is((select outcome from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/anyone'], 'k-while-judging', pg_catalog.gen_random_uuid())),
  'import_active', 'an import being judged still counts as in flight');
select is(
  (select outcome || ':' || run_status from private.load_linkedin_import_status(
    '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
    '00000000-0000-4000-8000-000000022131')),
  'loaded:evaluating', 'the status read shows the import while it is judged');
select is(
  (select (row_value ->> 'eligibility') || ':' || (row_value ->> 'outcome')
   from private.load_linkedin_imports(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131') as imports
   cross join lateral pg_catalog.jsonb_array_elements(imports.imports_json) as import_value
   cross join lateral pg_catalog.jsonb_array_elements(import_value -> 'rows') as row_value
   where import_value ->> 'importId' = :'import4_import_id'),
  'awaiting_judgement:imported', 'the read shows an imported profile still being judged');

-- An evaluation whose judge died is no longer reported in flight, and the next
-- request settles it.
set local role provena_migrator;
update app.job_runs
set heartbeat_at = pg_catalog.transaction_timestamp() - interval '10 minutes',
  created_at = pg_catalog.transaction_timestamp() - interval '10 minutes'
where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'import4_run_id'::uuid;
set local role provena_web;
select is(
  (select import_id from private.load_linkedin_import_status(
    '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
    '00000000-0000-4000-8000-000000022131')),
  null, 'the status read does not report an import whose judge stopped');

-- ---------------------------------------------------------------------------
-- A Role that stops being active mid-import
-- ---------------------------------------------------------------------------

set local role provena_web;
select outcome, import_id, run_id, job_id from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/inactive-one', 'https://www.linkedin.com/in/inactive-two'],
  'k-import-inactive', pg_catalog.gen_random_uuid()) \gset import5_
select is(:'import5_outcome'::text, 'created', 'an import starts once the dead judge is settled by the request');
set local role provena_migrator;
select is(
  (select run_row.status::text || ':' || run_row.failure_code
   from app.sourcing_runs run_row where run_row.id = :'import4_run_id'::uuid),
  'failed:sourcing_scoring_incomplete',
  'the request ended the run whose judge died as incompletely scored, as a search is');

set local role provena_migrator;
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select import_row_id from private.claim_linkedin_import_row(:'import5_job_id'::uuid, 1) \gset i5row1_
update app.roles set status = 'paused' where id = '00000000-0000-4000-8000-000000022131';
select outcome from private.claim_linkedin_import_row(:'import5_job_id'::uuid, 2) \gset i5row2_
select is(:'i5row2_outcome'::text, 'role_inactive', 'a claim on a paused Role stops the import');
select is(
  (select run_row.status::text || ':' || run_row.failure_code || ':' || run_row.stop_reason
   from app.sourcing_runs run_row where run_row.id = :'import5_run_id'::uuid),
  'failed:role_inactive:failed', 'the run fails closed');
select is(
  (select import_row.status::text || ':' || import_row.error_summary
   from app.imports import_row where import_row.id = :'import5_import_id'::uuid),
  'failed:role_inactive', 'the import records why');
select is(
  (select pg_catalog.array_agg(error_code order by row_number)
   from app.import_rows where import_id = :'import5_import_id'::uuid),
  array['sourcing_search_outcome_unknown', 'role_inactive']::text[],
  'a dispatched row is unknown and a waiting row names the Role');
select is(
  (select job_row.status::text || ':' || job_row.error_code
   from app.job_runs job_row where job_row.id = :'import5_job_id'::uuid),
  'dead_lettered:role_inactive', 'the job dead-letters');
update app.roles set status = 'active' where id = '00000000-0000-4000-8000-000000022131';

-- ---------------------------------------------------------------------------
-- The gate, suppression precedence, provider failures and an expired lease
-- ---------------------------------------------------------------------------

set local role provena_web;
select outcome, import_id, run_id, job_id from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/rate-limited-person',
    'https://www.linkedin.com/in/lease-person',
    'https://www.linkedin.com/in/sophia-armitano'],
  'k-import-gate', pg_catalog.gen_random_uuid()) \gset import6_

set local role provena_migrator;
update app.crust_token_rate_gate
set next_allowed_at = pg_catalog.clock_timestamp() + interval '1 minute'
where singleton;
select outcome, next_eligible_at is not null as has_time from private.claim_linkedin_import_row(
  :'import6_job_id'::uuid, 1) \gset gate_
select is(:'gate_outcome'::text || ':' || :'gate_has_time'::text, 'waiting:t',
  'a held gate answers waiting with when to come back');
select is(
  (select pg_catalog.count(*)::integer from app.import_rows
   where import_id = :'import6_import_id'::uuid and status = 'pending'),
  3, 'a held gate leaves every row pending');

update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select import_row_id, claim_token from private.claim_linkedin_import_row(:'import6_job_id'::uuid, 1) \gset i6row1_
select is((select outcome from private.settle_linkedin_import_row(
  :'import6_job_id'::uuid, :'i6row1_claim_token'::uuid, :'i6row1_import_row_id'::uuid,
  'failed', 'provider_rate_limited', null, null)), 'settled', 'a provider failure settles the row');
select is(
  (select status::text || ':' || error_code from app.import_rows where id = :'i6row1_import_row_id'::uuid),
  'failed:provider_rate_limited', 'the row carries the provider code');
select is(
  (select response_json ->> 'state' from app.idempotency_records
   where scope = 'provider_effect:crust'
     and idempotency_key = 'v1|linkedin_import_row|' || :'i6row1_import_row_id'),
  'failed', 'the provider effect records the failure');
select throws_ok(
  format($sql$select * from private.settle_linkedin_import_row(%L::uuid, %L::uuid, %L::uuid, 'failed', 'not_a_code', null, null)$sql$,
    :'import6_job_id', :'i6row1_claim_token', :'i6row1_import_row_id'),
  '22023', null, 'a settle rejects a code outside the closed set');
select throws_ok(
  format($sql$select * from private.settle_linkedin_import_row(%L::uuid, %L::uuid, %L::uuid, 'imported', 'profile_not_found', null, null)$sql$,
    :'import6_job_id', :'i6row1_claim_token', :'i6row1_import_row_id'),
  '22023', null, 'an imported settle carries no error code');

update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select import_row_id, claim_token from private.claim_linkedin_import_row(:'import6_job_id'::uuid, 2) \gset i6row2_
update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = :'import6_job_id'::uuid;
select is((select outcome from private.settle_linkedin_import_row(
  :'import6_job_id'::uuid, :'i6row2_claim_token'::uuid, :'i6row2_import_row_id'::uuid,
  'failed', 'provider_timeout', null, null)), 'lease_expired',
  'a settle after the lease ran out is refused');
select is((select status::text from app.import_rows where id = :'i6row2_import_row_id'::uuid),
  'processing', 'an expired settle wrote nothing');

-- A suppressed person who also holds a Candidacy is reported suppressed.
insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000022193', '00000000-0000-4000-8000-000000022121',
  '00000000-0000-4000-8000-000000022181', 'client_dnc', 'cpl_manual', true, 'member',
  '00000000-0000-4000-8000-000000022111');
select outcome from private.claim_linkedin_import_row(:'import6_job_id'::uuid, 3) \gset i6row3_
select is(:'i6row3_outcome'::text, 'suppressed',
  'a suppressed person is never reported as already on the Role');

-- ---------------------------------------------------------------------------
-- An abandoned import does not block the Role
-- ---------------------------------------------------------------------------

update app.job_runs
set created_at = pg_catalog.transaction_timestamp() - interval '10 minutes',
  heartbeat_at = pg_catalog.transaction_timestamp() - interval '10 minutes',
  lease_expires_at = pg_catalog.transaction_timestamp() - interval '9 minutes'
where id = :'import6_job_id'::uuid;

set local role provena_web;
select is(
  (select import_id from private.load_linkedin_import_status(
    '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
    '00000000-0000-4000-8000-000000022131')),
  null, 'the status read does not report an import whose worker stopped');
select outcome, import_id, run_id, job_id from private.request_linkedin_import(
  '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022161',
  '00000000-0000-4000-8000-000000022171', 0,
  array['https://www.linkedin.com/in/provider-known'],
  'k-import-after-abandoned', pg_catalog.gen_random_uuid()) \gset import7_
select is(:'import7_outcome'::text, 'created', 'an import whose worker stopped does not block a new one');

set local role provena_migrator;
select is(
  (select run_row.status::text from app.sourcing_runs run_row where run_row.id = :'import6_run_id'::uuid),
  'completed', 'the abandoned run was completed so its suppressed row stays on record');
select is(
  (select pg_catalog.array_agg(row_row.status::text || ':' || coalesce(row_row.error_code, '-') order by row_row.row_number)
   from app.import_rows row_row where row_row.import_id = :'import6_import_id'::uuid),
  array['failed:provider_rate_limited', 'failed:sourcing_search_outcome_unknown', 'cancelled:suppressed']::text[],
  'each abandoned row kept or took its own outcome');

-- A person known only by the provider's id is recognised after the fetch: the
-- persisted result is a duplicate, and the row reports the existing Candidacy.
insert into app.people (id, full_name, current_headline) values
  ('00000000-0000-4000-8000-000000022183', 'Provider Known', 'Known by provider id');
insert into app.person_identifiers (
  person_id, kind, provider_connection_id, raw_value, normalized_value,
  is_primary, first_seen_at, last_seen_at
)
select '00000000-0000-4000-8000-000000022183', 'provider_person_id', connection.id,
  'crust-221-known', 'crust-221-known', true, pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp()
from app.provider_connections as connection
where connection.provider = 'crust' and connection.scope_type = 'global';
select outcome, candidacy_id from private.open_candidacy(
  '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022183',
  'system', null, null, null, null, 'sourcing_run_result',
  pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp(),
  pg_catalog.gen_random_uuid(), '{}'::jsonb) \gset providerknown_

update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select outcome, import_row_id, claim_token from private.claim_linkedin_import_row(
  :'import7_job_id'::uuid, 1) \gset i7row1_
select is(:'i7row1_outcome'::text, 'row',
  'a person known only by the provider id is not recognised before the fetch');
select outcome from private.persist_sourcing_run_chunk(:'import7_job_id'::uuid, :'i7row1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.profile_row(1, 'https://www.linkedin.com/in/provider-known',
    'Provider Known', 'match', 'crust-221-known'))) \gset i7persist_
select outcome from private.settle_linkedin_import_row(
  :'import7_job_id'::uuid, :'i7row1_claim_token'::uuid, :'i7row1_import_row_id'::uuid,
  'imported', null, 1000, null) \gset i7settle_
select is(
  (select (normalized_json ->> 'outcome') || ':' || (candidacy_id = :'providerknown_candidacy_id'::uuid)::text
     || ':' || (person_id = '00000000-0000-4000-8000-000000022183')::text
   from app.import_rows where id = :'i7row1_import_row_id'::uuid),
  'already_in_role:true:true',
  'the fetched profile resolves to the existing person and Candidacy');
select is(
  (select current_pipeline_state::text || ':' || lock_version::text from app.candidacies
   where id = :'providerknown_candidacy_id'::uuid),
  'surfaced:0', 'an existing Candidacy is left exactly as it was');

-- A Role that stopped being active ends the import whichever claim finds out.
update app.roles set status = 'paused' where id = '00000000-0000-4000-8000-000000022131';
select outcome from private.complete_linkedin_import(
  :'import7_job_id'::uuid, pg_catalog.gen_random_uuid()) \gset i7done_
select is(:'i7done_outcome'::text, 'role_inactive',
  'a completion on a paused Role answers role_inactive');
select is(
  (select job_row.status::text from app.job_runs job_row where job_row.id = :'import7_job_id'::uuid),
  'dead_lettered', 'a superseded claim still ends the import of a paused Role');
update app.roles set status = 'active' where id = '00000000-0000-4000-8000-000000022131';

-- ---------------------------------------------------------------------------
-- candidate_csv stays out of the review surface
-- ---------------------------------------------------------------------------

insert into app.imports (
  id, type, company_id, role_id, status, row_count, created_by_member_id,
  completed_at
) values (
  '00000000-0000-4000-8000-000000022211', 'candidate_csv',
  '00000000-0000-4000-8000-000000022121', '00000000-0000-4000-8000-000000022131',
  'succeeded', 0, '00000000-0000-4000-8000-000000022111',
  pg_catalog.transaction_timestamp());
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
) values (
  '00000000-0000-4000-8000-000000022212', 'fixture-candidate-csv', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-000000022213', 'succeeded', 1,
  'candidate-csv-fixture', '{}'::jsonb, pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp());
insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, source_import_id,
  strategy_version_id, role_brain_version_id, requested_batch_size, status,
  requested_by_member_id, job_run_id, correlation_id, completed_at
) values (
  '00000000-0000-4000-8000-000000022213', '00000000-0000-4000-8000-000000022131',
  '00000000-0000-4000-8000-000000022161',
  (select pg_catalog.max(run_number) + 1 from app.sourcing_runs
   where role_id = '00000000-0000-4000-8000-000000022131'),
  'candidate_csv', '00000000-0000-4000-8000-000000022211',
  '00000000-0000-4000-8000-000000022171', '00000000-0000-4000-8000-000000022151',
  100, 'completed', '00000000-0000-4000-8000-000000022111',
  '00000000-0000-4000-8000-000000022212', pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp());

set local role provena_web;
select is(
  (select outcome from private.load_sourcing_run_results_filtered_page(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022213', 1, 25,
     null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000022161', 'all')),
  'run_not_found', 'a candidate_csv run is still not readable as results');
select is(
  (select outcome from private.load_sourcing_run_review_facets(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', '00000000-0000-4000-8000-000000022213',
     array[]::uuid[], false) limit 1),
  'run_not_found', 'a candidate_csv run is still not readable as review facets');

-- ---------------------------------------------------------------------------
-- Run sources: the one read that names a run's source and requester
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
) values (
  '00000000-0000-4000-8000-000000022221', 'fixture-crust-search', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-000000022222', 'succeeded', 1,
  'crust-search-fixture', '{}'::jsonb, pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp());
insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
) values (
  '00000000-0000-4000-8000-000000022222', '00000000-0000-4000-8000-000000022131',
  '00000000-0000-4000-8000-000000022161',
  (select pg_catalog.max(run_number) + 1 from app.sourcing_runs
   where role_id = '00000000-0000-4000-8000-000000022131'),
  'crust_search', '00000000-0000-4000-8000-000000022171',
  '00000000-0000-4000-8000-000000022151', 100, 'completed',
  '00000000-0000-4000-8000-000000022111',
  '00000000-0000-4000-8000-000000022221', pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp());

set local role provena_web;
select is(
  (select pg_catalog.array_agg(
     (source_row ->> 'source') || ':' || coalesce(source_row ->> 'requestedByName', '-')
     order by source_row ->> 'source')
   from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131',
     array[:'import1_run_id'::uuid, '00000000-0000-4000-8000-000000022222']::uuid[]) as sources
   cross join lateral pg_catalog.jsonb_array_elements(sources.sources_json) as source_row),
  array['crust_search:Import Fixture CPL', 'linkedin_url_import:Import Fixture CPL']::text[],
  'a search run and an import run are told apart, each with its requester');
select is(
  (select (sources_json -> 0 ->> 'runId')::uuid = :'import1_run_id'::uuid
   from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', array[:'import1_run_id'::uuid])),
  true, 'each entry names its run');
select is(
  (select outcome || ':' || pg_catalog.jsonb_array_length(sources_json)::text
   from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022132', array[:'import1_run_id'::uuid])),
  'loaded:0', 'another Role''s run is left out, not reported');
select is(
  (select outcome || ':' || pg_catalog.jsonb_array_length(sources_json)::text
   from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131',
     array['00000000-0000-4000-8000-000000022213', '00000000-0000-4000-8000-0000000222ff']::uuid[])),
  'loaded:0', 'a candidate_csv run and an unknown id are left out');
select is(
  (select outcome from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022102',
     '00000000-0000-4000-8000-000000022131', array[:'import1_run_id'::uuid])),
  'actor_forbidden', 'a Member pair that does not match is refused');
select is(
  (select outcome from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     pg_catalog.gen_random_uuid(), array[:'import1_run_id'::uuid])),
  'role_not_found', 'an unknown Role is refused');
select is(
  (select outcome from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', array[]::uuid[])),
  'invalid_request', 'no run id is refused');
select is(
  (select outcome from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131',
     (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
      from pg_catalog.generate_series(1, 51)))),
  'invalid_request', 'more than fifty run ids are refused');
select is(
  (select outcome from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', array[null::uuid])),
  'invalid_request', 'a null run id is refused');
select is(
  (select outcome from private.load_sourcing_run_sources(
     '00000000-0000-4000-8000-000000022111', '00000000-0000-4000-8000-000000022101',
     '00000000-0000-4000-8000-000000022131', null::uuid[])),
  'invalid_request', 'a null list is refused');

select * from finish();
rollback;
