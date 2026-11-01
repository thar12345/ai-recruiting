-- PRO-490: private.load_protected_attribute_rule_usage names the provider. A
-- version run through the Crust doors reports crust_search and crust
-- snapshots, a version run through the Exa doors reports exa_search and exa
-- snapshots, and a version whose only runs are imports reports
-- candidate_csv and linkedin_url_import with no snapshot provider. The door
-- still returns identifiers, booleans, counts, timestamps and the two closed
-- provider vocabularies only. Suite 195 covers the rest of the door.
begin;

select plan(19);

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-0000000255' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid;
$fn$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261031085646'
    and revision.minimum_runtime_revision = '20261031000300'
    and revision.release_sha is null),
  'the provider column revision is additive and keeps the runtime floor');

select has_function('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'the usage door keeps its signature');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can read the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_web', array[]::text[], 'the web runtime cannot read the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_backup', array[]::text[], 'the backup role cannot call the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'authenticated', array[]::text[], 'the browser role cannot call the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'anon', array[]::text[], 'the anonymous role cannot call the usage');
select ok((select proc.proowner = 'provena_migrator'::pg_catalog.regrole
    and proc.prosecdef and proc.provolatile = 's' and proc.proconfig = array['search_path=""']
  from pg_catalog.pg_proc as proc
  where proc.oid = 'private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure),
  'the usage is a stable security definer with an empty search path, owned by the migrator');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargmodes, 1) as position
  where proc.oid = 'private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position] = 't'),
  17, 'the usage returns its 17 columns');
select is((select pg_catalog.array_agg(proc.proargnames[position] order by position)
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargmodes, 1) as position
  where proc.oid = 'private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position] = 't' and position > 19),
  array['run_sources', 'snapshot_providers'],
  'the last two columns are the run sources and the snapshot providers');

-- ---------------------------------------------------------------------------
-- Fixtures: one Role per version, in one Company
-- ---------------------------------------------------------------------------
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values (pg_temp.tid(1));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'provider-usage@example.test', 'Provider Usage Member');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(21), 'Provider Usage Co', 'provider-usage-co', 'UTC', pg_temp.tid(11));

-- Slot k owns ids 40 + 5k .. 42 + 5k: Role Brain, its version and the strategy.
create function pg_temp.usage_role(p_slot integer, p_role uuid) returns void
language plpgsql as $fn$
declare
  base integer := 40 + p_slot * 5;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (p_role, pg_temp.tid(21), 'Provider Usage Role ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
  insert into app.role_brains(id, role_id) values (pg_temp.tid(base), p_role);
  insert into app.role_brain_versions(id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
    values (pg_temp.tid(base + 1), pg_temp.tid(base), 1, 'human_edit', 1, 'provider-usage-v1-' || p_slot, '{}',
      pg_temp.tid(11));
  update app.role_brains set current_version_id = pg_temp.tid(base + 1),
    latest_approved_version_id = pg_temp.tid(base + 1) where id = pg_temp.tid(base);
  insert into app.strategies(id, role_id) values (pg_temp.tid(base + 2), p_role);
end
$fn$;

select pg_temp.usage_role(1, pg_temp.tid(31));
select pg_temp.usage_role(2, pg_temp.tid(32));
select pg_temp.usage_role(3, pg_temp.tid(33));

-- V1 (Crust run), V2 (Exa run, carrying a query plan) and V3 (a LinkedIn import
-- run and a CSV import run) all hold an estimated_age rule.
insert into app.strategy_versions(id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id,
  created_at)
values (pg_temp.tid(71), pg_temp.tid(47), 1, 'human_edit', pg_temp.tid(46),
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[],"requirements":[
    {"id":"age-band","label":"Age","rule":{"kind":"estimated_age","min":null,"max":60},"allowance":{"min":null,"max":null},"origin":"agent"}],
    "definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Filters', 'Criteria', 'Provider usage fixture', pg_temp.tid(11), pg_catalog.now() - interval '3 days');
insert into app.strategy_versions(id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id,
  prompt_text, query_plan_json, created_at)
values (pg_temp.tid(72), pg_temp.tid(52), 1, 'human_edit', pg_temp.tid(51),
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[],"requirements":[
    {"id":"age-band","label":"Age","rule":{"kind":"estimated_age","min":null,"max":60},"allowance":{"min":null,"max":null},"origin":"agent"}],
    "definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Filters', 'Criteria', 'Provider usage fixture', pg_temp.tid(11),
  'Senior engineers under sixty.',
  '{"schemaVersion":1,"variants":[{"query":"senior engineer","numResults":10},{"query":"staff engineer","numResults":10}]}'::jsonb,
  pg_catalog.now() - interval '2 days');
insert into app.strategy_versions(id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id,
  created_at)
values (pg_temp.tid(73), pg_temp.tid(57), 1, 'human_edit', pg_temp.tid(56),
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[],"requirements":[
    {"id":"age-band","label":"Age","rule":{"kind":"estimated_age","min":null,"max":50},"allowance":{"min":null,"max":null},"origin":"agent"}],
    "definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Filters', 'Criteria', 'Provider usage fixture', pg_temp.tid(11), pg_catalog.now() - interval '1 day');

update app.strategies set current_version_id = pg_temp.tid(71),
  latest_approved_version_id = pg_temp.tid(71) where id = pg_temp.tid(47);
update app.strategies set current_version_id = pg_temp.tid(72),
  latest_approved_version_id = pg_temp.tid(72) where id = pg_temp.tid(52);

-- The Crust run, through the Crust doors with three matches (as suite 195).
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select requested.job_id as job, requested.run_id as run
from private.request_sourcing_run(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31), pg_temp.tid(71),
  null, 100, null, 'provider-usage-crust-run', pg_catalog.gen_random_uuid(), 50, 30000, null, current_date,
  pg_temp.tid(47)) as requested \gset
select claim_token as claim, page_id as page from private.claim_sourcing_run_page(:'job'::uuid, 1) \gset
select private.mark_sourcing_run_page_dispatched(:'job'::uuid, :'claim'::uuid, :'page'::uuid) as dispatched \gset
select private.persist_sourcing_run_chunk(:'job'::uuid, :'claim'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'providerRank', n, 'providerPersonId', 'provider-usage-person-' || n,
      'linkedinUrl', 'https://www.linkedin.com/in/provider-usage-' || n,
      'firstName', 'Usage', 'lastName', n::text, 'fullName', 'Usage Person ' || n,
      'headline', 'Engineer', 'currentTitle', 'Engineer', 'currentCompanyName', 'Usage Fixture',
      'photoUrl', null,
      'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 2, 'fullName', 'Usage Person ' || n,
        'currentEmployment', '[]'::jsonb, 'pastEmployment', '[]'::jsonb, 'schools', '[]'::jsonb),
      'contentChecksum', pg_catalog.md5('provider-usage-' || n), 'matchRank', n, 'matchScore', 90 - n,
      'band', 'match',
      'checklistEvidence', pg_catalog.jsonb_build_object('schemaVersion', 5, 'closeness', 1,
        'judgement', pg_catalog.jsonb_build_object('state', 'none'),
        'requirements', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('id', 'age-band', 'status', 'pass', 'closeness', 1,
            'evidence', pg_catalog.jsonb_build_object('estimatedAge', null, 'ageBasis', null),
            'judgement', null))),
      'signalScores', pg_catalog.jsonb_build_object('schemaVersion', 1, 'criteria', '[]'::jsonb,
        'judgementPending', 0,
        'facts', pg_catalog.jsonb_build_object(
          'tenure', pg_catalog.jsonb_build_object('averageMonths', null, 'currentMonths', null, 'employers', 0),
          'trajectory', pg_catalog.jsonb_build_object('label', 'unknown', 'promotions', 0, 'spanMonths', null))))
      order by n)
    from pg_catalog.generate_series(1, 3) as n)) as persisted \gset
select private.settle_sourcing_run_page(:'job'::uuid, :'claim'::uuid, :'page'::uuid,
  'persisted', 3, 1000, null, 'provider_exhausted', 3, null,
  '[{"id":"age-band","passedCount":3}]'::jsonb) as settled \gset
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select claim_token as stop_claim, stop_reason as stop_reason from private.claim_sourcing_run_page(:'job'::uuid, 2) \gset
select private.complete_sourcing_run(:'job'::uuid, :'stop_claim'::uuid, 0, 0, null, :'stop_reason'::text) as completed \gset

-- The Exa run, through the Exa claim and the persist door bound to the Exa
-- connection, with one hidden row (suite 249 persists the same shape).
select requested.job_id as exa_job, requested.run_id as exa_run
from private.request_sourcing_run(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(32), pg_temp.tid(72),
  0, 100, null, 'provider-usage-exa-run', pg_catalog.gen_random_uuid(), 50, null, null, current_date,
  pg_temp.tid(52), 'exa_search', null, null) as requested \gset
select claim_token as exa_claim, page_id as exa_page
from private.claim_sourcing_run_page_v2(:'exa_job'::uuid, 1) \gset
select private.mark_sourcing_run_page_dispatched(:'exa_job'::uuid, :'exa_claim'::uuid, :'exa_page'::uuid)
  as exa_dispatched \gset
select private.ensure_global_provider_connection_id('exa') as exa_connection \gset
select private.persist_sourcing_run_chunk(:'exa_job'::uuid, :'exa_claim'::uuid,
  '[{"providerRank":1,"providerPersonId":"provider-usage-exa-1","linkedinUrl":"https://www.linkedin.com/in/provider-usage-exa-1","firstName":null,"lastName":null,"fullName":"Usage Exa One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":5,"fullName":"Usage Exa One"},"contentChecksum":"e333333333333333333333333333333333333333333333333333333333333333","matchRank":null,"matchScore":0,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"hidden","checklistEvidence":{"schemaVersion":7,"closeness":0,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb,
  :'exa_connection'::uuid) as exa_persisted \gset

-- V3's two import runs, inserted as suite 250 inserts its import runs: an
-- import is not a provider search, so neither run has a snapshot provider.
insert into app.imports (id, type, company_id, role_id, status, row_count, created_by_member_id,
  completed_at)
values
  (pg_temp.tid(81), 'linkedin_urls', pg_temp.tid(21), pg_temp.tid(33), 'succeeded', 0,
    pg_temp.tid(11), pg_catalog.transaction_timestamp()),
  (pg_temp.tid(82), 'candidate_csv', pg_temp.tid(21), pg_temp.tid(33), 'succeeded', 0,
    pg_temp.tid(11), pg_catalog.transaction_timestamp());
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at)
select pg_temp.tid(82 + n), 'execute-sourcing-run-v1', 'bulk', 'sourcing_run', pg_temp.tid(84 + n),
  'succeeded'::app.work_status, 1, 'provider-usage-import-job-' || n, '{}'::jsonb,
  pg_temp.tid(86 + n), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 2) as n;
insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source, source_import_id,
  strategy_version_id, role_brain_version_id, requested_batch_size, status,
  requested_by_member_id, job_run_id, correlation_id, completed_at)
select pg_temp.tid(84 + n), pg_temp.tid(33), pg_temp.tid(57), n,
  case n when 1 then 'linkedin_url_import' else 'candidate_csv' end::app.run_source,
  pg_temp.tid(80 + n), pg_temp.tid(73), pg_temp.tid(56), 100, 'completed'::app.run_status,
  pg_temp.tid(11), pg_temp.tid(82 + n), pg_temp.tid(86 + n),
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 2) as n;

-- ---------------------------------------------------------------------------
-- Reads, as the worker runtime
-- ---------------------------------------------------------------------------
set local role provena_worker;
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_all
from private.load_protected_attribute_rule_usage(null, null, 500, null) with ordinality as l \gset
set local role provena_migrator;

select is((select pg_catalog.jsonb_agg(entry ->> 'strategy_version_id' order by ordinality)
    from pg_catalog.jsonb_array_elements(:'page_all'::jsonb) with ordinality as page(entry, ordinality)),
  pg_catalog.jsonb_build_array(pg_temp.tid(71)::text, pg_temp.tid(72)::text, pg_temp.tid(73)::text),
  'the page lists the Crust, the Exa and the import-only version in creation order');

select is((:'page_all'::jsonb -> 0) -> 'run_sources', '["crust_search"]'::jsonb,
  'the Crust run reports crust_search');
select is((:'page_all'::jsonb -> 0) -> 'snapshot_providers', '["crust"]'::jsonb,
  'the Crust run reports its snapshots as crust');
select is((:'page_all'::jsonb -> 1) -> 'run_sources', '["exa_search"]'::jsonb,
  'the Exa run reports exa_search');
select is((:'page_all'::jsonb -> 1) -> 'snapshot_providers', '["exa"]'::jsonb,
  'the Exa run reports its snapshots as exa');
select is((:'page_all'::jsonb -> 2) -> 'run_sources',
  '["candidate_csv","linkedin_url_import"]'::jsonb,
  'the import runs report both import sources, sorted');
select is((:'page_all'::jsonb -> 2) -> 'snapshot_providers', '[]'::jsonb,
  'import runs with no result report no snapshot provider');

select is((select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'page_all'::jsonb) as entry
    cross join lateral pg_catalog.jsonb_each(entry) as field(key, value)
    where pg_catalog.jsonb_typeof(field.value) in ('object', 'array')
      and field.key not in ('run_sources', 'snapshot_providers')),
  0, 'no column besides the two provider lists is a nested json value');
select ok(not exists (
    select 1
    from pg_catalog.jsonb_array_elements(:'page_all'::jsonb) as entry
    cross join lateral pg_catalog.jsonb_array_elements_text(
      (entry -> 'run_sources') || (entry -> 'snapshot_providers')) as label(value)
    where label.value not in ('crust_search', 'exa_search', 'candidate_csv',
      'linkedin_url_import', 'crust', 'exa', 'import')),
  'the provider lists carry only the closed provider vocabulary');

select * from finish();
rollback;
