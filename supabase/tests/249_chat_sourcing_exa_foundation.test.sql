-- PRO-481: the foundation for chat sourcing on Exa. Proves the exa_search run
-- source and the one-active-search rule across providers, the Exa provider
-- connection and the persist door that binds it (with suppression checked
-- before any person, snapshot or result row is written), the Exa request,
-- claim, settle and stopped-spend doors and their dollar caps, the Exa rate
-- gate, system turns and the nullable chat message, the stored query plan,
-- decision context version 3, evidence version 7, company facts keyed by
-- provider and text id, the new read doors' keys, that every door the
-- deployed build calls still exists, and that no door treats crust_search as
-- the only search.
begin;

select plan(149);

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261031000100'
      and revision.minimum_runtime_revision = '20261030202059'
      and revision.release_sha is null
  ),
  'the Exa foundation revision keeps the previous runtime floor: every deployed door survives'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_enum as enum_row
    join pg_catalog.pg_type as type_row on type_row.oid = enum_row.enumtypid
    where type_row.typnamespace = 'app'::pg_catalog.regnamespace
      and type_row.typname = 'run_source'
      and enum_row.enumlabel = 'exa_search'
  ),
  'app.run_source has exa_search'
);

select hasnt_index('app', 'sourcing_runs', 'sourcing_runs_one_active_crust_idx',
  'the Crust-only one-active index is gone');
select has_index('app', 'sourcing_runs', 'sourcing_runs_one_active_search_idx',
  array['role_id'], 'the one-active-search index covers both providers');

select is(
  (select pg_catalog.count(*)::integer from app.provider_connections as connection_row
    where connection_row.provider = 'exa'),
  0,
  'the migration seeds no connection row: a backup restores into a freshly migrated database'
);

-- Every new door, with the one runtime that calls it and no other role.
create temporary table expected_door_grants (
  signature text primary key,
  runtime_role text
) on commit drop;

insert into expected_door_grants (signature, runtime_role) values
  ('private.persist_sourcing_run_chunk(uuid, uuid, jsonb, uuid)', 'provena_worker'),
  ('private.persist_sourcing_run_chunk(uuid, uuid, jsonb)', 'provena_worker'),
  ('private.ensure_global_provider_connection_id(text)', 'provena_worker'),
  ('private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)', 'provena_web'),
  ('private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid)', 'provena_web'),
  ('private.claim_sourcing_run_page_v2(uuid, integer)', 'provena_worker'),
  ('private.claim_sourcing_run_page(uuid, integer)', 'provena_worker'),
  ('private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer)', 'provena_worker'),
  ('private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb)', 'provena_worker'),
  ('private.record_sourcing_system_turn(uuid, uuid, uuid, jsonb)', 'provena_worker'),
  ('private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint)', 'provena_worker'),
  ('private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb)', 'provena_worker'),
  ('private.claim_sourcing_chat_turn_v2(uuid)', 'provena_worker'),
  ('private.claim_sourcing_chat_turn(uuid)', 'provena_worker'),
  ('private.load_company_facts(text, text[])', 'provena_worker'),
  ('private.load_company_facts(bigint[])', 'provena_worker'),
  ('private.reserve_company_fact_fetches(uuid, uuid, text, text[], text, uuid)', 'provena_worker'),
  ('private.reserve_company_fact_fetches(uuid, uuid, bigint[], text, uuid)', 'provena_worker'),
  ('private.record_company_history(uuid, uuid, text, text, jsonb, jsonb, text)', 'provena_worker'),
  ('private.record_company_history(uuid, uuid, bigint, jsonb, jsonb, text)', 'provena_worker'),
  ('private.admit_exa_request(uuid, text, numeric, boolean)', 'provena_worker'),
  ('private.record_exa_rate_cooldown(uuid, integer)', 'provena_worker'),
  ('private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.load_sourcing_status_v2(uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.load_sourcing_status(uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint, bigint)', null),
  ('private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint)', null),
  ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)', null),
  ('private.is_search_run_source(app.run_source)', null),
  ('private.find_suppression_by_linkedin_url(uuid, text)', null),
  ('private.review_decision_context_v3_valid(jsonb)', null),
  ('private.persist_sourcing_run_chunk_bound(uuid, uuid, jsonb, uuid, boolean)', null),
  ('private.exa_variant_price_micro_usd(jsonb)', null),
  ('private.sourcing_query_plan_is_valid(jsonb)', null),
  ('private.sourcing_chat_components_are_valid(jsonb)', null);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_door_grants as expected
    where pg_catalog.to_regprocedure(expected.signature) is null
  ),
  0,
  'every new door and every wrapped signature the deployed build calls exists'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_door_grants as expected
    cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('anon'), ('authenticated')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(
        runtime_role.role_name,
        pg_catalog.to_regprocedure(expected.signature), 'execute')
      is distinct from coalesce(runtime_role.role_name = expected.runtime_role, false)
  ),
  0,
  'each door executes for exactly its one runtime and for no other role; helpers for none'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000024301');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values ('00000000-0000-4000-8000-000000024311',
  '00000000-0000-4000-8000-000000024301', 'exa-foundation@example.test', 'Exa CPL');

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values ('00000000-0000-4000-8000-000000024321', 'Exa Foundation Co',
  'exa-foundation-co', 'America/New_York', '00000000-0000-4000-8000-000000024311');

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  ('00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024321',
   'Exa Role', 'active'::app.role_status, 'America/New_York',
   '00000000-0000-4000-8000-000000024311'),
  ('00000000-0000-4000-8000-000000024332', '00000000-0000-4000-8000-000000024321',
   'Crust Role', 'active'::app.role_status, 'America/New_York',
   '00000000-0000-4000-8000-000000024311');

insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000024341', '00000000-0000-4000-8000-000000024331'),
  ('00000000-0000-4000-8000-000000024343', '00000000-0000-4000-8000-000000024332');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values
  ('00000000-0000-4000-8000-000000024342', '00000000-0000-4000-8000-000000024341',
   1, 'human_edit'::app.brain_version_source, 1, 'exa-foundation-brain-a', '{}'::jsonb,
   '00000000-0000-4000-8000-000000024311'),
  ('00000000-0000-4000-8000-000000024344', '00000000-0000-4000-8000-000000024343',
   1, 'human_edit'::app.brain_version_source, 1, 'exa-foundation-brain-b', '{}'::jsonb,
   '00000000-0000-4000-8000-000000024311');

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000024342',
  latest_approved_version_id = '00000000-0000-4000-8000-000000024342'
where id = '00000000-0000-4000-8000-000000024341';
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000024344',
  latest_approved_version_id = '00000000-0000-4000-8000-000000024344'
where id = '00000000-0000-4000-8000-000000024343';

-- Strategy 51: an approved version with a query plan (Exa and Crust requests).
-- Strategy 52: an approved version without one. Strategy 53 is the Crust Role's.
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000024351', '00000000-0000-4000-8000-000000024331',
   '00000000-0000-4000-8000-000000024361', '00000000-0000-4000-8000-000000024361'),
  ('00000000-0000-4000-8000-000000024352', '00000000-0000-4000-8000-000000024331',
   '00000000-0000-4000-8000-000000024362', '00000000-0000-4000-8000-000000024362'),
  ('00000000-0000-4000-8000-000000024353', '00000000-0000-4000-8000-000000024332',
   '00000000-0000-4000-8000-000000024363', '00000000-0000-4000-8000-000000024363');

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
) values
  ('00000000-0000-4000-8000-000000024361', '00000000-0000-4000-8000-000000024351',
   1, 'human_edit'::app.strategy_version_source,
   '00000000-0000-4000-8000-000000024342',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Employer includes Acme', 'No preferences yet', 'Synthetic Exa fixture.',
   '00000000-0000-4000-8000-000000024311', 'Senior engineers who worked at Acme.',
   '{"schemaVersion":1,"variants":[{"query":"senior engineer formerly at Acme","numResults":100},{"query":"staff engineer Acme alumni","numResults":10},{"query":"principal engineer Acme","numResults":100}]}'::jsonb),
  ('00000000-0000-4000-8000-000000024362', '00000000-0000-4000-8000-000000024352',
   1, 'human_edit'::app.strategy_version_source,
   '00000000-0000-4000-8000-000000024342',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Employer includes Acme', 'No preferences yet', 'Synthetic Exa fixture, no plan.',
   '00000000-0000-4000-8000-000000024311', null, null),
  ('00000000-0000-4000-8000-000000024363', '00000000-0000-4000-8000-000000024353',
   1, 'human_edit'::app.strategy_version_source,
   '00000000-0000-4000-8000-000000024344',
   '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
   'Employer includes Acme', 'No preferences yet', 'Synthetic Crust fixture.',
   '00000000-0000-4000-8000-000000024311', null, null);

-- ---------------------------------------------------------------------------
-- The stored query plan and the prompt text
-- ---------------------------------------------------------------------------

select throws_ok(
  $sql$insert into app.strategy_versions (
      id, strategy_id, version_number, source, role_brain_version_id, filters_json,
      filters_display_text, criteria_display_text, change_reason, created_by_member_id,
      query_plan_json)
    values ('00000000-0000-4000-8000-000000024399', '00000000-0000-4000-8000-000000024351',
      2, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000024342',
      '{}'::jsonb, 'x', 'x', 'x', '00000000-0000-4000-8000-000000024311',
      (select pg_catalog.jsonb_build_object('schemaVersion', 1, 'variants',
        pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('query', 'q', 'numResults', 10)))
       from pg_catalog.generate_series(1, 26)))$sql$,
  '23514', null, 'a query plan with 26 variants is refused'
);

select throws_ok(
  $sql$insert into app.strategy_versions (
      id, strategy_id, version_number, source, role_brain_version_id, filters_json,
      filters_display_text, criteria_display_text, change_reason, created_by_member_id,
      query_plan_json)
    values ('00000000-0000-4000-8000-000000024399', '00000000-0000-4000-8000-000000024351',
      2, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000024342',
      '{}'::jsonb, 'x', 'x', 'x', '00000000-0000-4000-8000-000000024311',
      pg_catalog.jsonb_build_object('schemaVersion', 1, 'variants',
        pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'query', pg_catalog.repeat('q', 501), 'numResults', 10))))$sql$,
  '23514', null, 'a 501-character query is refused'
);

select is(
  (
    select pg_catalog.array_agg(private.sourcing_query_plan_is_valid(plan.value) order by plan.ordinal)
    from (values
      (1, '{"schemaVersion":1,"variants":[{"query":"a","numResults":101}]}'::jsonb),
      (2, '{"schemaVersion":1,"variants":[{"query":"a","numResults":0}]}'::jsonb),
      (3, '{"schemaVersion":2,"variants":[{"query":"a","numResults":5}]}'::jsonb),
      (4, '{"schemaVersion":1,"variants":[]}'::jsonb),
      (5, '{"schemaVersion":1,"variants":[{"query":"","numResults":5}]}'::jsonb),
      (6, '{"schemaVersion":1,"variants":[{"query":"a","numResults":5,"extra":1}]}'::jsonb),
      (7, '{"schemaVersion":1,"variants":[{"query":"a","numResults":5.5}]}'::jsonb),
      (8, '{"schemaVersion":1,"variants":[{"query":"a","numResults":100}],"extra":true}'::jsonb),
      (9, '{"schemaVersion":1,"variants":[{"query":"a","numResults":100}]}'::jsonb),
      (10, '"plan"'::jsonb)
    ) as plan(ordinal, value)
  ),
  array[false, false, false, false, false, false, false, false, true, false],
  'the plan validator admits only schemaVersion 1 with 1 to 25 closed variants of numResults 1 to 100'
);

select throws_ok(
  $sql$insert into app.strategy_versions (
      id, strategy_id, version_number, source, role_brain_version_id, filters_json,
      filters_display_text, criteria_display_text, change_reason, created_by_member_id,
      prompt_text)
    values ('00000000-0000-4000-8000-000000024399', '00000000-0000-4000-8000-000000024351',
      2, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000024342',
      '{}'::jsonb, 'x', 'x', 'x', '00000000-0000-4000-8000-000000024311', '   ')$sql$,
  '23514', null, 'a blank prompt text is refused'
);

-- ---------------------------------------------------------------------------
-- Run requests across providers
-- ---------------------------------------------------------------------------

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024362',
  0, 100, null, 'exa-no-plan', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024352',
  'exa_search', null, null
) \gset noplan_

select is(:'noplan_outcome'::text, 'plan_missing',
  'an exa_search request on a version without a query plan is refused');

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'exa-bad-cap', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'exa_search', 99999, null
) \gset badcap_

select is(:'badcap_outcome'::text, 'invalid_request',
  'an exa cost cap under 100000 micro-dollars is refused');

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'crust-with-cap', pg_catalog.gen_random_uuid(), 50, 30000,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'crust_search', 500000, null
) \gset crustcap_

select is(:'crustcap_outcome'::text, 'invalid_request',
  'a crust_search request that names a dollar cap is refused');

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'exa-unknown-source', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'candidate_csv', null, null
) \gset unknownsource_

select is(:'unknownsource_outcome'::text, 'invalid_request',
  'a source other than crust_search or exa_search is refused');

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'exa-run-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'exa_search', null, 25
) \gset exa_

select is(:'exa_outcome'::text, 'created', 'an exa_search request on a planned version creates a run');

select is(
  (select run_row.source::text || ':' || run_row.cost_cap_micro_usd::text || ':'
      || run_row.query_variant_cap::text || ':' || run_row.cost_micro_usd::text || ':'
      || run_row.page_size::text || ':' || run_row.requested_batch_size::text
    from app.sourcing_runs as run_row where run_row.id = :'exa_run_id'::uuid),
  'exa_search:2500000:3:0:100:100',
  'the run defaults to the $2.50 cap, bounds its variant cap by the plan length and starts at zero spend'
);

select is(
  (select job_row.job_type from app.job_runs as job_row where job_row.id = :'exa_job_id'::uuid),
  'execute-sourcing-scan-v1',
  'an exa run rides the scan job'
);

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'exa-run-2', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'exa_search', null, null
) \gset second_exa_

select is(:'second_exa_outcome'::text, 'run_active',
  'a second active exa_search run for the same Role is refused with the existing code');

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'crust-while-exa', pg_catalog.gen_random_uuid(), 50, 30000,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'crust_search', null, null
) \gset crust_while_exa_

select is(:'crust_while_exa_outcome'::text, 'run_active',
  'a crust_search request while an exa_search run is active is refused with run_active');

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'exa-run-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'exa_search', null, 25
) \gset exa_replay_

select is(:'exa_replay_outcome'::text, 'replayed', 'the same key replays the original exa request');

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024361',
  0, 100, null, 'exa-run-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024351',
  'exa_search', 500000, 25
) \gset exa_conflict_

select is(:'exa_conflict_outcome'::text, 'idempotency_conflict',
  'a changed cost cap under the same key conflicts');

-- The 14-argument door the deployed web calls still creates a Crust run.
select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024332', '00000000-0000-4000-8000-000000024363',
  0, 100, null, 'crust-run-1', pg_catalog.gen_random_uuid(), 50, 30000,
  null, current_date, '00000000-0000-4000-8000-000000024353'
) \gset crust_

select is(
  :'crust_outcome'::text || ':' || (select run_row.source::text
    from app.sourcing_runs as run_row where run_row.id = :'crust_run_id'::uuid),
  'created:crust_search',
  'the 14-argument request wrapper still creates a crust_search run'
);

-- ---------------------------------------------------------------------------
-- The Exa claim: variants, dollar cap, variant cap
-- ---------------------------------------------------------------------------

select outcome, job_id, run_id, role_id, company_id, page_id, page_ordinal,
  claim_token, (remaining_credit_milli is null) as credit_null,
  remaining_cost_micro_usd, variant_index, query_variant::text as query_variant_text
from private.claim_sourcing_run_page_v2(:'exa_job_id'::uuid, 1)
\gset exa_page1_

select is(
  :'exa_page1_outcome'::text || ':' || :'exa_page1_variant_index'::text || ':'
    || :'exa_page1_remaining_cost_micro_usd'::text,
  'page:0:2500000',
  'the first exa page is variant 0 with the whole dollar cap remaining'
);

select ok(
  :'exa_page1_credit_null'::boolean
    and :'exa_page1_query_variant_text'::jsonb ->> 'numResults' = '100',
  'an exa page carries no Crust credits and the plan''s own variant'
);

select is(
  (select effect.scope from app.idempotency_records as effect
    where effect.scope like 'provider_effect:%'
      and effect.idempotency_key = 'v1|sourcing_scan_page|' || :'exa_page1_page_id')
  ,
  'provider_effect:exa',
  'the page''s provider effect is fenced under provider_effect:exa'
);

select is(
  (select pg_catalog.count(*)::integer from app.crust_token_rate_gate as crust_gate
    where crust_gate.last_endpoint is not null),
  0,
  'claiming an exa page admits nothing through the Crust gate'
);

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid, :'exa_page1_page_id'::uuid
) \gset exa_dispatch_

select is(:'exa_dispatch_outcome'::text, 'dispatched', 'the exa page dispatches');

-- The Crust page door the deployed worker calls must never claim or pay for an
-- exa_search run, on a rollback or an old worker.
select outcome
from private.claim_sourcing_run_page(:'exa_job_id'::uuid, 2)
\gset old_claim_on_exa_

select is(
  :'old_claim_on_exa_outcome'::text || ':'
    || (select pg_catalog.count(*)::text from app.sourcing_run_pages as page_row
        where page_row.sourcing_run_id = :'exa_run_id'::uuid)
    || ':' || (select pg_catalog.count(*)::text from app.crust_token_rate_gate as crust_gate
        where crust_gate.last_endpoint is not null),
  'not_found:1:0',
  'the Crust page claim answers not_found for an exa run, claims no page and admits nothing through the Crust gate'
);

-- Persist against the Exa connection: a hidden row, a suppressed profile and a
-- match carrying evidence v7.
insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values ('00000000-0000-4000-8000-000000024391', '00000000-0000-4000-8000-000000024321',
  null, 'client_dnc', 'cpl_manual', true, 'member', '00000000-0000-4000-8000-000000024311');

insert into app.company_suppression_identifiers (
  suppression_id, company_id, kind, raw_value, normalized_value
) values ('00000000-0000-4000-8000-000000024391', '00000000-0000-4000-8000-000000024321',
  'linkedin_url', 'https://www.linkedin.com/in/do-not-contact',
  'linkedin.com/in/do-not-contact');

insert into app.provider_connections (
  provider, scope_type, scope_key, display_name, status, config_json, capabilities_json
) values ('crust', 'global', 'global', 'Crust Data', 'pending'::app.connection_status,
  '{}'::jsonb, '{}'::jsonb)
on conflict (provider, scope_type, scope_key) do nothing;

select private.ensure_global_provider_connection_id('exa') as exa_connection_id
\gset

select ok(
  exists (
    select 1 from app.provider_connections as connection_row
    where connection_row.id = :'exa_connection_id'::uuid
      and connection_row.provider = 'exa' and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global' and connection_row.display_name = 'Exa'
      and connection_row.status = 'pending'::app.connection_status
  ) and private.ensure_global_provider_connection_id('exa') = :'exa_connection_id'::uuid,
  'the first use creates the global Exa connection, pending like the Crust row, and later uses return it'
);
select private.ensure_global_provider_connection_id('crust') as crust_connection_id
\gset

select is(private.ensure_global_provider_connection_id('instantly'), null::uuid,
  'the connection door answers only for crust and exa');

select outcome, persisted_count, identity_conflict_count, run_duplicate_count,
  suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"exa-person-1","linkedinUrl":"https://www.linkedin.com/in/hidden-one","firstName":"Hidden","lastName":"One","fullName":"Hidden One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":5,"fullName":"Hidden One"},"contentChecksum":"e111111111111111111111111111111111111111111111111111111111111111","matchRank":null,"matchScore":0,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"hidden","checklistEvidence":{"schemaVersion":7,"closeness":0,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}},
    {"providerRank":2,"providerPersonId":"exa-person-2","linkedinUrl":"https://www.linkedin.com/in/do-not-contact","firstName":"Do","lastName":"Not","fullName":"Do Not","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":5,"fullName":"Do Not"},"contentChecksum":"e222222222222222222222222222222222222222222222222222222222222222","matchRank":null,"matchScore":0,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"hidden","checklistEvidence":{"schemaVersion":7,"closeness":0,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb,
  :'exa_connection_id'::uuid
) \gset exa_chunk_

select is(
  :'exa_chunk_outcome'::text || ':' || :'exa_chunk_persisted_count'::text || ':'
    || :'exa_chunk_suppressed_before_storage_count'::text,
  'persisted:1:1',
  'the exa chunk stores the unsuppressed row and counts the suppressed one before storage'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.people as person_row
    where person_row.full_name = 'Do Not'
  )
  + (select pg_catalog.count(*)::integer from app.person_identifiers as identifier_row
      where identifier_row.normalized_value in ('exa-person-2',
        'https://www.linkedin.com/in/do-not-contact'))
  + (select pg_catalog.count(*)::integer from app.person_profile_snapshots as snapshot_row
      where snapshot_row.full_name = 'Do Not')
  + (select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = :'exa_run_id'::uuid and result_row.provider_rank = 2),
  0,
  'no person, identifier, snapshot or result row is written for a suppressed URL'
);

select is(
  (
    select snapshot_row.provider || ':' || snapshot_row.evidence_scope || ':'
      || snapshot_row.profile_schema_version::text || ':'
      || (snapshot_row.provider_connection_id = :'exa_connection_id'::uuid)::text
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.full_name = 'Hidden One'
  ),
  'exa:exa_search:5:true',
  'the stored exa snapshot is bound to the Exa connection with provider, scope and schema version 5'
);

-- Canonical LinkedIn URLs on the Exa path. Rows with a differently cased or
-- slash-suffixed spelling must meet the person and the suppression that the
-- canonical spelling does.
create function pg_temp.exa_row(
  p_rank integer, p_person text, p_url text, p_name text
) returns jsonb language sql as $fn$
  select pg_catalog.jsonb_build_object(
    'providerRank', p_rank, 'providerPersonId', p_person, 'linkedinUrl', p_url,
    'firstName', null, 'lastName', null, 'fullName', p_name, 'headline', null,
    'currentTitle', null, 'currentCompanyName', null, 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', p_name),
    'contentChecksum', 'c' || pg_catalog.lpad(p_rank::text, 63, '0'),
    'matchRank', null, 'matchScore', 0,
    'signalScores', '{"schemaVersion":1,"criteria":[]}'::jsonb, 'band', 'hidden',
    'checklistEvidence', '{"schemaVersion":7,"closeness":0,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}'::jsonb);
$fn$;

select person_id as known_person_id from app.person_identifiers
where kind = 'linkedin_url' and provider_connection_id is null
  and normalized_value = 'https://www.linkedin.com/in/hidden-one'
\gset

select run_duplicate_count, persisted_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(30, 'exa-person-30',
    'HTTPS://WWW.LinkedIn.com/in/Hidden-One/', 'Hidden One Again')),
  :'exa_connection_id'::uuid
) \gset canon_dup_

select is(
  :'canon_dup_run_duplicate_count'::text || ':' || :'canon_dup_persisted_count'::text || ':'
    || (select pg_catalog.count(*)::text from app.people as person_row
        where person_row.full_name = 'Hidden One Again'),
  '1:0:0',
  'a differently cased, slash-suffixed spelling meets the stored person and creates no duplicate'
);

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values ('00000000-0000-4000-8000-000000024392', '00000000-0000-4000-8000-000000024321',
  :'known_person_id'::uuid, 'client_dnc', 'cpl_manual', true, 'member',
  '00000000-0000-4000-8000-000000024311');

select suppressed_before_storage_count, persisted_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(31, 'exa-person-31',
    'https://www.linkedin.com/in/hidden-one/', 'Hidden One Third')),
  :'exa_connection_id'::uuid
) \gset canon_person_

select is(
  :'canon_person_suppressed_before_storage_count'::text || ':' || :'canon_person_persisted_count'::text || ':'
    || (select pg_catalog.count(*)::text from app.people as person_row
        where person_row.full_name = 'Hidden One Third'),
  '1:0:0',
  'a person suppressed by id is matched through a slash-suffixed spelling of their stored URL'
);

select persisted_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(32, 'exa-person-32',
    'https://www.linkedin.com/in/email-person', 'Email Person')),
  :'exa_connection_id'::uuid
) \gset email_first_

insert into app.contact_methods (
  id, person_id, classification, value, normalized_value, verification_status,
  verified_at, first_seen_at, last_seen_at
) select '00000000-0000-4000-8000-000000024393', identifier_row.person_id,
  'personal', 'Email.Person@Example.test', 'email.person@example.test', 'verified',
  now(), now(), now()
from app.person_identifiers as identifier_row
where identifier_row.normalized_value = 'https://www.linkedin.com/in/email-person';

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values ('00000000-0000-4000-8000-000000024394', '00000000-0000-4000-8000-000000024321',
  null, 'client_dnc', 'cpl_manual', true, 'member', '00000000-0000-4000-8000-000000024311');

insert into app.company_suppression_identifiers (
  suppression_id, company_id, kind, raw_value, normalized_value
) values ('00000000-0000-4000-8000-000000024394', '00000000-0000-4000-8000-000000024321',
  'email', 'email.person@example.test', private.normalize_email('email.person@example.test'));

select suppressed_before_storage_count, persisted_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(33, 'exa-person-33',
    'https://www.linkedin.com/in/EMAIL-PERSON', 'Email Person Again')),
  :'exa_connection_id'::uuid
) \gset canon_email_

select is(
  :'email_first_persisted_count'::text || ':' || :'canon_email_suppressed_before_storage_count'::text || ':'
    || :'canon_email_persisted_count'::text,
  '1:1:0',
  'a person suppressed by email is matched through an upper-case spelling of their stored URL'
);

select suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(34, 'exa-person-34',
    'https://WWW.linkedin.com/in/Do-Not-Contact/', 'Url Variant')),
  :'exa_connection_id'::uuid
) \gset canon_url_

select is(:'canon_url_suppressed_before_storage_count'::text, '1',
  'a URL-suppressed profile is matched through a differently cased, slash-suffixed spelling');

-- A person stored through one provider and returned by the other, or by the
-- same provider under a changed vanity URL, gains the new identifier beside
-- the primary one they already have instead of raising on
-- person_identifiers_one_primary_idx, which allows one primary per person and
-- kind whatever the provider.
create function pg_temp.seed_known_person(
  p_person uuid, p_name text, p_connection uuid, p_provider_id text, p_url text
) returns void language sql as $fn$
  insert into app.people (id, full_name) values (p_person, p_name);
  insert into app.person_identifiers (
    person_id, kind, provider_connection_id, raw_value, normalized_value,
    is_primary, first_seen_at, last_seen_at
  ) values
    (p_person, 'provider_person_id', p_connection, p_provider_id, p_provider_id,
     true, pg_catalog.now(), pg_catalog.now()),
    (p_person, 'linkedin_url', null, p_url, p_url, true, pg_catalog.now(), pg_catalog.now());
$fn$;

select pg_temp.seed_known_person('00000000-0000-4000-8000-000000024401', 'Crust First',
  :'crust_connection_id'::uuid, 'crust-first-1', 'https://www.linkedin.com/in/crust-first');

select persisted_count, identity_conflict_count, run_duplicate_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(40, 'exa-first-1',
    'https://www.linkedin.com/in/crust-first', 'Crust First')),
  :'exa_connection_id'::uuid
) \gset known_crust_

select is(
  :'known_crust_persisted_count'::text || ':' || :'known_crust_identity_conflict_count'::text
    || ':' || :'known_crust_run_duplicate_count'::text,
  '1:0:0',
  'a person first stored through Crust and returned by Exa with the same URL and a new Exa id persists'
);

select is(
  (select pg_catalog.string_agg(
      (identifier_row.provider_connection_id = :'exa_connection_id'::uuid)::text
        || ':' || identifier_row.is_primary::text,
      ',' order by identifier_row.provider_connection_id = :'exa_connection_id'::uuid)
    from app.person_identifiers as identifier_row
    where identifier_row.person_id = '00000000-0000-4000-8000-000000024401'
      and identifier_row.kind = 'provider_person_id'),
  'false:true,true:false',
  'the Crust id stays primary and the Exa id is stored beside it as a non-primary identifier'
);

select pg_temp.seed_known_person('00000000-0000-4000-8000-000000024402', 'Vanity Change',
  :'exa_connection_id'::uuid, 'exa-vanity-1', 'https://www.linkedin.com/in/vanity-old');

select persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(41, 'exa-vanity-1',
    'https://www.linkedin.com/in/vanity-new', 'Vanity Change')),
  :'exa_connection_id'::uuid
) \gset known_exa_

select is(
  :'known_exa_persisted_count'::text || ':' || :'known_exa_identity_conflict_count'::text || ':'
    || (select pg_catalog.string_agg(identifier_row.normalized_value || '=' || identifier_row.is_primary::text,
          ',' order by identifier_row.normalized_value)
        from app.person_identifiers as identifier_row
        where identifier_row.person_id = '00000000-0000-4000-8000-000000024402'
          and identifier_row.kind = 'linkedin_url'),
  '1:0:https://www.linkedin.com/in/vanity-new=false,https://www.linkedin.com/in/vanity-old=true',
  'a known Exa id returned under a changed vanity URL persists and keeps the old URL as the primary'
);

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values ('00000000-0000-4000-8000-000000024395', '00000000-0000-4000-8000-000000024321',
  '00000000-0000-4000-8000-000000024402', 'client_dnc', 'cpl_manual', true, 'member',
  '00000000-0000-4000-8000-000000024311');

select is(
  private.find_suppression_by_linkedin_url('00000000-0000-4000-8000-000000024321',
    'https://www.linkedin.com/in/vanity-new'),
  '00000000-0000-4000-8000-000000024395'::uuid,
  'the changed URL is found through its person, so a later suppression of that person covers both spellings'
);

select pg_temp.seed_known_person('00000000-0000-4000-8000-000000024403', 'Suppressed Vanity',
  :'exa_connection_id'::uuid, 'exa-vanity-2', 'https://www.linkedin.com/in/suppressed-old');

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values ('00000000-0000-4000-8000-000000024396', '00000000-0000-4000-8000-000000024321',
  '00000000-0000-4000-8000-000000024403', 'client_dnc', 'cpl_manual', true, 'member',
  '00000000-0000-4000-8000-000000024311');

select suppressed_before_storage_count, persisted_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(42, 'exa-vanity-2',
    'https://www.linkedin.com/in/suppressed-new', 'Suppressed Vanity')),
  :'exa_connection_id'::uuid
) \gset known_suppressed_

select is(
  :'known_suppressed_suppressed_before_storage_count'::text || ':'
    || :'known_suppressed_persisted_count'::text,
  '1:0',
  'a suppressed known person returned under a changed vanity URL is dropped before storage'
);

select is(
  (select pg_catalog.count(*)::text from app.person_identifiers as identifier_row
    where identifier_row.person_id = '00000000-0000-4000-8000-000000024403')
  || ':' || (select pg_catalog.count(*)::text from app.person_profile_snapshots as snapshot_row
    where snapshot_row.person_id = '00000000-0000-4000-8000-000000024403')
  || ':' || (select pg_catalog.count(*)::text from app.sourcing_run_results as result_row
    where result_row.person_id = '00000000-0000-4000-8000-000000024403'),
  '2:0:0',
  'the dropped row writes no identifier, snapshot or result for the suppressed person'
);

select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid, %L::jsonb, %L::uuid)$sql$,
    :'exa_job_id', :'exa_page1_claim_token',
    pg_catalog.jsonb_build_array(pg_temp.exa_row(35, 'exa-person-35',
      'https://www.linkedin.com/pub/some-person/1/2/3', 'Unreadable Path'))::text,
    :'exa_connection_id'),
  '22023', null, 'an exa row whose LinkedIn URL cannot be read (a /pub/ path) is refused, not stored unchecked'
);

select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid, %L::jsonb, %L::uuid)$sql$,
    :'exa_job_id', :'exa_page1_claim_token',
    pg_catalog.jsonb_build_array(pg_temp.exa_row(36, 'exa-person-36',
      'https://example.com/in/someone', 'Foreign Host'))::text,
    :'exa_connection_id'),
  '22023', null, 'an exa row whose host is not LinkedIn is refused'
);

select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid,
    '[{"providerRank":9,"providerPersonId":"exa-person-9","linkedinUrl":null,"fullName":"No Url","profileJson":{"schemaVersion":5},"contentChecksum":"e9","signalScores":{"schemaVersion":1,"criteria":[]},"band":"hidden","checklistEvidence":{"schemaVersion":7,"closeness":0,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb,
    %L::uuid)$sql$, :'exa_job_id', :'exa_page1_claim_token', :'exa_connection_id'),
  '22023', null,
  'an exa row without a LinkedIn URL cannot be checked against suppression and is refused'
);

select outcome
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  '[{"providerRank":10,"providerPersonId":"exa-person-10","linkedinUrl":"https://www.linkedin.com/in/hidden-ten","firstName":"Hidden","lastName":"Ten","fullName":"Hidden Ten","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":5},"contentChecksum":"e101010101010101010101010101010101010101010101010101010101010101","matchRank":null,"matchScore":0,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"hidden","checklistEvidence":{"schemaVersion":7,"closeness":0,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"}}}]'::jsonb,
  :'crust_connection_id'::uuid
) \gset exa_wrong_connection_

select is(:'exa_wrong_connection_outcome'::text, 'connection_unavailable',
  'an exa run refuses a chunk bound to the Crust connection, so it cannot skip the suppression check');

select outcome
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  '[{"providerRank":11,"providerPersonId":"x","linkedinUrl":"https://www.linkedin.com/in/x","fullName":"X","profileJson":{"schemaVersion":5},"contentChecksum":"e1","signalScores":{},"band":"hidden","checklistEvidence":{"schemaVersion":7}}]'::jsonb
) \gset exa_old_door_

select is(:'exa_old_door_outcome'::text, 'connection_unavailable',
  'the three-argument door binds Crust, so it is refused on an exa run');

select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid, '[]'::jsonb, %L::uuid)$sql$,
    :'exa_job_id', :'exa_page1_claim_token', :'exa_connection_id'),
  '22023', null, 'an empty chunk is refused'
);

select outcome
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, pg_catalog.gen_random_uuid(),
  '[{"providerRank":12,"providerPersonId":"x","linkedinUrl":"https://www.linkedin.com/in/x","fullName":"X","profileJson":{"schemaVersion":5},"contentChecksum":"e1","signalScores":{},"band":"hidden","checklistEvidence":{"schemaVersion":7}}]'::jsonb,
  :'exa_connection_id'::uuid
) \gset stale_chunk_

select is(:'stale_chunk_outcome'::text, 'stale', 'a chunk under the wrong claim token is stale');

-- Evidence v7: refused with evaluator version 1, an unknown provider or a
-- profile schema version 6.
select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid,
    '[{"providerRank":20,"providerPersonId":"v7a","linkedinUrl":"https://www.linkedin.com/in/v7a","fullName":"V Seven A","profileJson":{"schemaVersion":5},"contentChecksum":"e20","matchRank":1,"matchScore":80,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"match","checklistEvidence":{"schemaVersion":7,"closeness":1,"evaluatorVersion":1,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb,
    %L::uuid)$sql$, :'exa_job_id', :'exa_page1_claim_token', :'exa_connection_id'),
  '23514', null, 'evidence v7 with evaluatorVersion 1 is refused'
);

select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid,
    '[{"providerRank":21,"providerPersonId":"v7b","linkedinUrl":"https://www.linkedin.com/in/v7b","fullName":"V Seven B","profileJson":{"schemaVersion":5},"contentChecksum":"e21","matchRank":1,"matchScore":80,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"match","checklistEvidence":{"schemaVersion":7,"closeness":1,"evaluatorVersion":2,"provider":"other","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb,
    %L::uuid)$sql$, :'exa_job_id', :'exa_page1_claim_token', :'exa_connection_id'),
  '23514', null, 'evidence v7 with an unknown provider is refused'
);

select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid,
    '[{"providerRank":22,"providerPersonId":"v7c","linkedinUrl":"https://www.linkedin.com/in/v7c","fullName":"V Seven C","profileJson":{"schemaVersion":5},"contentChecksum":"e22","matchRank":1,"matchScore":80,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"match","checklistEvidence":{"schemaVersion":7,"closeness":1,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":6,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb,
    %L::uuid)$sql$, :'exa_job_id', :'exa_page1_claim_token', :'exa_connection_id'),
  '23514', null, 'evidence v7 with profileSchemaVersion 6 is refused'
);

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid,
  '[{"providerRank":23,"providerPersonId":"v7d","linkedinUrl":"https://www.linkedin.com/in/v7d","firstName":"V","lastName":"Seven","fullName":"V Seven D","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":5},"contentChecksum":"e23","matchRank":1,"matchScore":80,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"match","checklistEvidence":{"schemaVersion":7,"closeness":1,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb,
  :'exa_connection_id'::uuid
) \gset v7_ok_

select is(
  :'v7_ok_outcome'::text || ':' || :'v7_ok_persisted_count'::text || ':'
    || (select pg_catalog.count(*)::text from app.candidate_evaluations as evaluation_row
        join app.sourcing_run_results as result_row on result_row.id = evaluation_row.sourcing_run_result_id
        where result_row.sourcing_run_id = :'exa_run_id'::uuid
          and evaluation_row.checklist_evidence_json ->> 'schemaVersion' = '7'),
  'persisted:1:1',
  'evidence v7 with evaluatorVersion 2, provider exa and profile schema 5 is stored'
);

-- Settle the page: dollar cost, suppression count, running total.
select outcome
from private.settle_sourcing_run_page(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid, :'exa_page1_page_id'::uuid,
  'persisted', 3, null, null, 'more_available', null, null, '[]'::jsonb, 97000, 1
) \gset exa_settle_

select is(
  :'exa_settle_outcome'::text || ':' || (select page_row.cost_micro_usd::text || ':'
      || page_row.suppressed_before_storage_count::text
    from app.sourcing_run_pages as page_row where page_row.id = :'exa_page1_page_id'::uuid)
    || ':' || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
      where run_row.id = :'exa_run_id'::uuid),
  'persisted:97000:1:97000',
  'settling an exa page records its cost and suppressed count and adds the cost to the run once'
);

select outcome
from private.settle_sourcing_run_page(
  :'exa_job_id'::uuid, :'exa_page1_claim_token'::uuid, :'exa_page1_page_id'::uuid,
  'persisted', 3, null, null, 'more_available', null, null, '[]'::jsonb, 97000, 1
) \gset exa_settle_replay_

select is(
  :'exa_settle_replay_outcome'::text || ':' || (select run_row.cost_micro_usd::text
    from app.sourcing_runs as run_row where run_row.id = :'exa_run_id'::uuid),
  'replayed:97000',
  'a replayed settlement does not add the cost twice'
);

select is(
  (select effect.status from app.idempotency_records as effect
    where effect.scope = 'provider_effect:exa'
      and effect.idempotency_key = 'v1|sourcing_scan_page|' || :'exa_page1_page_id'),
  'completed',
  'the exa effect completes under its own scope'
);

-- Variant 1 is claimable; at spend 2,450,000 the next variant stops on the cap.
select outcome, variant_index, remaining_cost_micro_usd, claim_token
from private.claim_sourcing_run_page_v2(:'exa_job_id'::uuid, 2)
\gset exa_page2_

select is(:'exa_page2_outcome'::text || ':' || :'exa_page2_variant_index'::text,
  'page:1', 'the second exa page is the second variant');

select private.record_sourcing_system_turn(
  :'exa_job_id'::uuid, :'exa_page2_claim_token'::uuid, :'exa_run_id'::uuid,
  '[{"kind":"run_status","state":"scanning","variant":2}]'::jsonb) as exa_system_turn_id
\gset

select ok(:'exa_system_turn_id' is not null,
  'an evaluation or scan claim records a system turn in the exa run''s thread');

-- Identical components on another run record their own entry.
select private.record_sourcing_system_turn(
  :'exa_job_id'::uuid, :'exa_page2_claim_token'::uuid, :'exa_run_id'::uuid,
  '[{"kind":"run_status","state":"scanning"}]'::jsonb) as exa_shared_components_id
\gset

select is(
  private.record_sourcing_system_turn(
    :'exa_job_id'::uuid, :'exa_page2_claim_token'::uuid, :'exa_run_id'::uuid,
    '[{"kind":"run_status","state":"scanning"}]'::jsonb),
  :'exa_shared_components_id'::uuid,
  'a replay of the same transition of the same run records once');

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'exa_job_id'::uuid, :'exa_page2_claim_token'::uuid,
  (select page_row.id from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = :'exa_run_id'::uuid and page_row.page_ordinal = 2)
) \gset exa_dispatch2_

select outcome
from private.settle_sourcing_run_page(
  :'exa_job_id'::uuid, :'exa_page2_claim_token'::uuid,
  (select page_row.id from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = :'exa_run_id'::uuid and page_row.page_ordinal = 2),
  'persisted', 0, null, null, 'more_available', null, null, '[]'::jsonb, null, 0
) \gset exa_settle2_

select is(
  (select page_row.cost_micro_usd::text from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = :'exa_run_id'::uuid and page_row.page_ordinal = 2)
    || ':' || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
        where run_row.id = :'exa_run_id'::uuid),
  '7000:104000',
  'a page whose cost was not reported is charged its variant''s projected price, on the page and on the run'
);

select is(
  array[
    private.exa_variant_price_micro_usd('{"numResults":1}'),
    private.exa_variant_price_micro_usd('{"numResults":10}'),
    private.exa_variant_price_micro_usd('{"numResults":11}'),
    private.exa_variant_price_micro_usd('{"numResults":100}')],
  array[7000, 7000, 8000, 97000]::bigint[],
  'a variant costs 7000 micro-dollars plus 1000 for each result beyond ten'
);

update app.sourcing_runs set cost_micro_usd = 2450000
where id = :'exa_run_id'::uuid;

select outcome, stop_reason, remaining_cost_micro_usd
from private.claim_sourcing_run_page_v2(:'exa_job_id'::uuid, 3)
\gset exa_cap_

select is(:'exa_cap_outcome'::text || ':' || :'exa_cap_stop_reason'::text,
  'stop:credit_cap',
  'spend of 2,450,000 plus a 100-result variant''s projected price passes the 2,500,000 cap');

update app.sourcing_runs set cost_micro_usd = 0
where id = :'exa_run_id'::uuid;

update app.sourcing_runs set query_variant_cap = 2
where id = :'exa_run_id'::uuid;

select outcome, stop_reason
from private.claim_sourcing_run_page_v2(:'exa_job_id'::uuid, 3)
\gset exa_pagecap_

select is(:'exa_pagecap_outcome'::text || ':' || :'exa_pagecap_stop_reason'::text,
  'stop:page_cap', 'an ordinal past the run''s variant cap stops on page_cap');

-- The read doors are captured while the run is still live.
create temporary table workspace_v1 on commit drop as
select * from private.load_sourcing_workspace(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024351');
create temporary table workspace_v2 on commit drop as
select * from private.load_sourcing_workspace_v2(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024351');

create temporary table status_v1 on commit drop as
select * from private.load_sourcing_status(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024351', null);
create temporary table status_v2 on commit drop as
select * from private.load_sourcing_status_v2(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024351', null);

-- A late spend report for a stopped run's ambiguous page records once.
update app.sourcing_runs set query_variant_cap = 3
where id = :'exa_run_id'::uuid;

select outcome, claim_token
from private.claim_sourcing_run_page_v2(:'exa_job_id'::uuid, 3)
\gset exa_page3_

select pg_catalog.set_config('exa243.page3',
  (select page_row.id::text from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = :'exa_run_id'::uuid and page_row.page_ordinal = 3), true);

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'exa_job_id'::uuid, :'exa_page3_claim_token'::uuid,
  pg_catalog.current_setting('exa243.page3')::uuid
) \gset exa_dispatch3_

select outcome
from private.archive_sourcing_chat_thread(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024351',
  pg_catalog.gen_random_uuid()
) \gset exa_archive_

select is(:'exa_archive_outcome'::text, 'run_active',
  'a thread with an active exa_search run cannot be archived');

select outcome
from private.stop_sourcing_run(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', :'exa_run_id'::uuid,
  pg_catalog.gen_random_uuid()
) \gset exa_stop_

select is(
  :'exa_stop_outcome'::text || ':' || (select run_row.status::text from app.sourcing_runs as run_row
      where run_row.id = :'exa_run_id'::uuid)
    || ':' || (select page_row.status || ':' || page_row.failure_code
      from app.sourcing_run_pages as page_row where page_row.id = pg_catalog.current_setting('exa243.page3')::uuid),
  'stopped:cancelled:ambiguous:sourcing_search_outcome_unknown',
  'a Member can stop an exa_search run, leaving its dispatched page ambiguous'
);

select private.record_stopped_scan_page_spend(
  :'exa_job_id'::uuid, pg_catalog.current_setting('exa243.page3')::uuid, null, null, 9000);
select private.record_stopped_scan_page_spend(
  :'exa_job_id'::uuid, pg_catalog.current_setting('exa243.page3')::uuid, null, null, 9000);

select is(
  (select run_row.cost_micro_usd from app.sourcing_runs as run_row
    where run_row.id = :'exa_run_id'::uuid),
  9000::bigint,
  'a stopped page''s late dollar cost is recorded once on the run'
);

select private.record_stopped_scan_page_spend(
  :'exa_job_id'::uuid, pg_catalog.current_setting('exa243.page3')::uuid, null, null);

select is(
  (select run_row.cost_micro_usd from app.sourcing_runs as run_row
    where run_row.id = :'exa_run_id'::uuid),
  9000::bigint,
  'the four-argument stopped-spend wrapper records no dollar cost'
);

-- ---------------------------------------------------------------------------
-- The Crust path is unchanged: the old doors and the Crust connection
-- ---------------------------------------------------------------------------

select outcome, page_id, claim_token, remaining_credit_milli
from private.claim_sourcing_run_page(:'crust_job_id'::uuid, 1)
\gset crust_page_

select is(:'crust_page_outcome'::text, 'page', 'the old claim door still claims a Crust page');

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, :'crust_page_page_id'::uuid
) \gset crust_dispatch_

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-person-1","linkedinUrl":"https://www.linkedin.com/in/crust-one","fullName":"Crust One","profileJson":{"schemaVersion":4,"fullName":"Crust One"},"contentChecksum":"c111111111111111111111111111111111111111111111111111111111111111","matchRank":null,"matchScore":0,"signalScores":{"schemaVersion":1,"criteria":[]},"band":"hidden","checklistEvidence":{"schemaVersion":6,"closeness":0,"evaluatorVersion":1,"judgement":{"state":"none"},"requirements":[]}}]'::jsonb
) \gset crust_chunk_

select is(
  :'crust_chunk_outcome'::text || ':' || :'crust_chunk_persisted_count'::text || ':'
    || (select snapshot_row.provider || ':' || snapshot_row.evidence_scope
        || ':' || (snapshot_row.provider_connection_id = :'crust_connection_id'::uuid)::text
      from app.person_profile_snapshots as snapshot_row where snapshot_row.full_name = 'Crust One'),
  'persisted:1:crust:search:true',
  'the three-argument persist door still binds the Crust connection'
);

-- The deployed three-argument door binds the Crust row whatever its status; only
-- the door that takes a connection refuses a revoked one.
update app.provider_connections
set status = 'revoked'::app.connection_status, revoked_at = pg_catalog.transaction_timestamp()
where id = :'crust_connection_id'::uuid;

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(2, 'crust-person-2',
    'https://www.linkedin.com/in/crust-two', 'Crust Two'))
) \gset revoked_wrapper_

select outcome
from private.persist_sourcing_run_chunk(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(3, 'crust-person-3',
    'https://www.linkedin.com/in/crust-three', 'Crust Three')),
  :'crust_connection_id'::uuid
) \gset revoked_bound_

update app.provider_connections
set status = 'pending'::app.connection_status, revoked_at = null
where id = :'crust_connection_id'::uuid;

select is(:'revoked_wrapper_outcome'::text || ':' || :'revoked_wrapper_persisted_count'::text,
  'persisted:1',
  'the three-argument door keeps binding a revoked Crust connection, as the deployed door always did');
select is(:'revoked_bound_outcome'::text, 'connection_unavailable',
  'the door that takes a connection refuses a revoked one');

-- The Crust door has the same exposure: a person Exa stored first, and a
-- person Crust returns under a changed vanity URL.
select pg_temp.seed_known_person('00000000-0000-4000-8000-000000024404', 'Exa First',
  :'exa_connection_id'::uuid, 'exa-first-2', 'https://www.linkedin.com/in/exa-first');

select persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(20, 'crust-after-exa-1',
    'https://www.linkedin.com/in/exa-first', 'Exa First')),
  :'crust_connection_id'::uuid
) \gset exa_first_

select is(
  :'exa_first_persisted_count'::text || ':' || :'exa_first_identity_conflict_count'::text || ':'
    || (select pg_catalog.string_agg(identifier_row.normalized_value || '=' || identifier_row.is_primary::text,
          ',' order by identifier_row.normalized_value)
        from app.person_identifiers as identifier_row
        where identifier_row.person_id = '00000000-0000-4000-8000-000000024404'
          and identifier_row.kind = 'provider_person_id'),
  '1:0:crust-after-exa-1=false,exa-first-2=true',
  'a person Exa stored first and Crust returns persists, and the Exa id stays the primary'
);

select pg_temp.seed_known_person('00000000-0000-4000-8000-000000024405', 'Crust Vanity',
  :'crust_connection_id'::uuid, 'crust-vanity-1', 'https://www.linkedin.com/in/crust-vanity-old');

select persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid,
  pg_catalog.jsonb_build_array(pg_temp.exa_row(21, 'crust-vanity-1',
    'https://www.linkedin.com/in/crust-vanity-new', 'Crust Vanity')),
  :'crust_connection_id'::uuid
) \gset crust_vanity_

select is(
  :'crust_vanity_persisted_count'::text || ':' || :'crust_vanity_identity_conflict_count'::text || ':'
    || (select pg_catalog.count(*)::text from app.person_identifiers as identifier_row
        where identifier_row.person_id = '00000000-0000-4000-8000-000000024405'
          and identifier_row.kind = 'linkedin_url' and identifier_row.is_primary),
  '1:0:1',
  'a known Crust id returned under a changed vanity URL persists and keeps one primary URL'
);

select outcome
from private.settle_sourcing_run_page(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, :'crust_page_page_id'::uuid,
  'persisted', 1, 1000, null, 'provider_exhausted', 1, null, '[]'::jsonb
) \gset crust_settle_

select is(
  :'crust_settle_outcome'::text || ':' || (select run_row.cost_micro_usd::text
      || ':' || run_row.credits_used_milli::text
    from app.sourcing_runs as run_row where run_row.id = :'crust_run_id'::uuid),
  'persisted:0:1000',
  'the 11-argument settle wrapper records Crust credits and no dollar cost'
);

select is(
  (select effect.status from app.idempotency_records as effect
    where effect.scope = 'provider_effect:crust'
      and effect.idempotency_key = 'v1|sourcing_scan_page|' || :'crust_page_page_id'),
  'completed',
  'a Crust page completes its effect under provider_effect:crust'
);

-- ---------------------------------------------------------------------------
-- The Exa rate gate
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.array_agg(distinct privilege.privilege_type::text order by privilege.privilege_type::text)
    from information_schema.role_table_grants as privilege
    where privilege.table_schema = 'app' and privilege.table_name = 'exa_rate_gate'
      and privilege.grantee not in ('provena_migrator', 'postgres', 'supabase_admin')),
  array['SELECT']::text[],
  'exa_rate_gate grants nothing but SELECT, and only to the backup role'
);

select ok(
  (select relation.relrowsecurity from pg_catalog.pg_class as relation
    where relation.oid = 'app.exa_rate_gate'::pg_catalog.regclass)
  and exists (select 1 from pg_catalog.pg_policies as policy
    where policy.schemaname = 'app' and policy.tablename = 'exa_rate_gate'
      and policy.policyname = 'backup_select' and policy.roles = array['provena_backup']::name[]),
  'exa_rate_gate has row security and the backup read policy'
);

select is(private.admit_exa_request(pg_catalog.gen_random_uuid(), 'search', 5, true) ->> 'outcome',
  'admitted', 'the first exa request is admitted');

select is(private.admit_exa_request(pg_catalog.gen_random_uuid(), 'search', 5, true) ->> 'outcome',
  'waiting', 'a second request inside the 200 ms spacing waits');

select ok(
  (private.admit_exa_request(pg_catalog.gen_random_uuid(), 'search', 5, true)
    -> 'nextEligibleAt') is not null,
  'a waiting answer names nextEligibleAt'
);

select is(private.admit_exa_request(pg_catalog.gen_random_uuid(), 'search', 5, false) ->> 'outcome',
  'locked', 'a non-consuming call reports locked');

select is(private.admit_exa_request(pg_catalog.gen_random_uuid(), 'identify', 5, true) ->> 'outcome',
  'unavailable', 'an unknown endpoint is unavailable');

select is(private.admit_exa_request(pg_catalog.gen_random_uuid(), 'company_search', 0, true) ->> 'outcome',
  'unavailable', 'a zero rate is unavailable');

update app.exa_rate_gate set next_allowed_at = '-infinity' where singleton;
select private.record_exa_rate_cooldown(pg_catalog.gen_random_uuid(), 60000);

select is(private.admit_exa_request(pg_catalog.gen_random_uuid(), 'company_search', 5, true) ->> 'outcome',
  'waiting', 'a Retry-After cooldown holds every admission back');

select private.record_exa_rate_cooldown(pg_catalog.gen_random_uuid(), 1);

select ok(
  (select exa_gate.cooldown_until > pg_catalog.clock_timestamp() + interval '30 seconds'
    from app.exa_rate_gate as exa_gate where exa_gate.singleton),
  'a shorter cooldown never shortens an active one'
);

select throws_ok(
  $sql$select private.record_exa_rate_cooldown(null, 10)$sql$,
  '22023', null, 'a cooldown without an admission is refused'
);

update app.exa_rate_gate set cooldown_until = null, next_allowed_at = '-infinity'
where singleton;

-- ---------------------------------------------------------------------------
-- System turns and the nullable chat message
-- ---------------------------------------------------------------------------

select private.record_sourcing_system_turn(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, :'crust_run_id'::uuid,
  '[{"kind":"run_status","state":"scanning"}]'::jsonb) as system_turn_id
\gset

select ok(:'system_turn_id' is not null,
  'a scan job''s claim records a system turn for its own run');

select is(
  (select turn_row.turn_intent || ':' || turn_row.status || ':' || turn_row.envelope_version::text
      || ':' || (turn_row.member_message is null)::text || ':'
      || (turn_row.ai_run_id is null and turn_row.job_run_id is null)::text
    from app.sourcing_chat_turns as turn_row where turn_row.id = :'system_turn_id'::uuid),
  'system:succeeded:6:true:true',
  'a system turn is succeeded, envelope 6, with no member message, no AI run and no job'
);

select is(
  private.record_sourcing_system_turn(
    :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, :'crust_run_id'::uuid,
    '[{"kind":"run_status","state":"scanning"}]'::jsonb),
  :'system_turn_id'::uuid,
  'a replayed step records the same entry once'
);

select ok(
  :'system_turn_id'::uuid <> :'exa_shared_components_id'::uuid
    and (select pg_catalog.count(*) from app.sourcing_chat_turns as turn_row
      where turn_row.components_json = '[{"kind":"run_status","state":"scanning"}]'::jsonb) = 2,
  'two runs that report identical components each record their own entry'
);

select private.record_sourcing_system_turn(
  :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, :'crust_run_id'::uuid,
  '[{"kind":"run_status","state":"finishing"}]'::jsonb) as crust_second_entry_id
\gset

select is(
  private.record_sourcing_system_turn(
    :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, :'crust_run_id'::uuid,
    '[{"kind":"run_status","state":"scanning"}]'::jsonb),
  :'system_turn_id'::uuid,
  'a replay of an earlier transition records nothing even after a later entry'
);

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_chat_turns as turn_row
    where turn_row.system_run_id = :'crust_run_id'::uuid),
  2,
  'a run keeps one entry per distinct transition'
);

select is(
  private.record_sourcing_system_turn(
    :'crust_job_id'::uuid, pg_catalog.gen_random_uuid(), :'crust_run_id'::uuid,
    '[{"kind":"run_status","state":"done"}]'::jsonb),
  null::uuid,
  'a stale claim token records nothing'
);

select is(
  private.record_sourcing_system_turn(
    :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, :'exa_run_id'::uuid,
    '[{"kind":"run_status","state":"done"}]'::jsonb),
  null::uuid,
  'a job cannot record an entry for another job''s run'
);

select throws_ok(
  pg_catalog.format($sql$select private.record_sourcing_system_turn(%L::uuid, %L::uuid, %L::uuid,
    '[{"kind":"candidate_cards"}]'::jsonb)$sql$,
    :'crust_job_id', :'crust_page_claim_token', :'crust_run_id'),
  '22023', null, 'a system turn may carry only a run_status component'
);

select throws_ok(
  $sql$insert into app.sourcing_chat_turns (
      role_id, company_id, strategy_id, member_message, status, kind,
      role_brain_version_id, correlation_id, created_by_member_id,
      ai_run_id, job_run_id)
    values ('00000000-0000-4000-8000-000000024332', '00000000-0000-4000-8000-000000024321',
      '00000000-0000-4000-8000-000000024353', null, 'pending', 'message',
      '00000000-0000-4000-8000-000000024344', pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-000000024311', pg_catalog.gen_random_uuid(),
      pg_catalog.gen_random_uuid())$sql$,
  '23514', null, 'a message turn with a null member message is refused'
);

select throws_ok(
  $sql$update app.sourcing_chat_turns set components_json = '{"kind":"x"}'::jsonb
    where turn_intent = 'system'$sql$,
  '23514', null, 'components_json must be an array'
);

select throws_ok(
  $sql$update app.sourcing_chat_turns set components_json = '[{"kind":1}]'::jsonb
    where turn_intent = 'system'$sql$,
  '23514', null, 'every component must carry a string kind'
);

select throws_ok(
  $sql$update app.sourcing_chat_turns
    set components_json = pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('kind', 'text', 'body', pg_catalog.repeat('a', 70000)))
    where turn_intent = 'system'$sql$,
  '23514', null, 'components_json is bounded at 64 KiB'
);

select throws_ok(
  $sql$update app.sourcing_chat_turns set turn_intent = 'shout' where turn_intent = 'system'$sql$,
  '23514', null, 'turn_intent is a closed set'
);

-- ---------------------------------------------------------------------------
-- Chat turns: the claim that carries the thread, and the 23-argument completion
-- ---------------------------------------------------------------------------

create temporary table envelope_turn on commit drop as
select requested.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', 'Find senior engineers from Acme',
  'exa-envelope-turn', pg_catalog.gen_random_uuid(), null, null,
  '00000000-0000-4000-8000-000000024352', 'message'
) as requested;

select is((select outcome from envelope_turn), 'created', 'a chat turn is requested on the planless thread');

create temporary table envelope_claim on commit drop as
select claimed.*
from envelope_turn as created
cross join lateral private.claim_sourcing_chat_turn_v2(created.job_id) as claimed
limit 1;

select is(
  (select claim.outcome || ':' || claim.locked::text || ':' || coalesce(claim.newest_run_source, '<none>')
      || ':' || (claim.prompt_text is null)::text || ':' || (claim.query_plan_json is null)::text
    from envelope_claim as claim),
  'claimed:true:<none>:true:true',
  'the v2 claim reads the thread: its checklist v1 spec locks it, it has no search run and its base version has no prompt or plan'
);

select throws_ok(
  pg_catalog.format($sql$select * from private.complete_sourcing_chat_turn(
    %L::uuid, %L::uuid, %L::uuid,
    '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"a","numResults":5}]}}'::jsonb,
    'Here is a proposal.', 'Filters', 'Criteria', '[]'::jsonb, '{"reply":"ok"}'::jsonb,
    10, 5, 0, null::jsonb, '[]'::jsonb, null::jsonb, null::jsonb, null::jsonb,
    'proposal', 6, '[{"kind":"proposal"}]'::jsonb, 'The refined prompt.',
    '{"schemaVersion":1,"variants":[{"query":"different","numResults":5}]}'::jsonb, 1500)$sql$,
    (select job_id from envelope_claim limit 1), (select ai_run_id from envelope_claim limit 1),
    (select claim_token from envelope_claim limit 1)),
  '22023', null,
  'a query plan that differs from the spec''s own queryPlan is refused'
);

select throws_ok(
  pg_catalog.format($sql$select * from private.complete_sourcing_chat_turn(
    %L::uuid, %L::uuid, %L::uuid, null::jsonb, 'Reply.', null::text, null::text,
    '[]'::jsonb, '{"reply":"ok"}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
    null::jsonb, null::jsonb, null::jsonb, 'system', 6, null::jsonb, null::text,
    null::jsonb, 0)$sql$,
    (select job_id from envelope_claim limit 1), (select ai_run_id from envelope_claim limit 1),
    (select claim_token from envelope_claim limit 1)),
  '22023', null, 'a completed turn can never claim the system intent'
);

select outcome, result_version_id, version_number
from private.complete_sourcing_chat_turn(
  (select job_id from envelope_claim limit 1), (select ai_run_id from envelope_claim limit 1),
  (select claim_token from envelope_claim limit 1),
  '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"a","numResults":5}]}}'::jsonb,
  'Here is a proposal.', 'Filters', 'Criteria', '[]'::jsonb, '{"reply":"ok"}'::jsonb,
  10, 5, 0, null::jsonb, '[]'::jsonb, null::jsonb, null::jsonb, null::jsonb,
  'proposal', 6,
  '[{"kind":"proposal","promptText":"The refined prompt."},{"kind":"text","paragraphs":["Acme sells synthetic software."]},{"kind":"candidate_cards","cards":[{"fullName":"Private Person"}]},{"kind":"company_list","title":"Acme peers","companies":[{"providerCompanyId":"synthetic-company-1","name":"Northwind Synthetic","headcount":120,"note":null}]},{"kind":"suggested_actions","actions":[{"id":"a","label":"Go","message":"Go"}]}]'::jsonb,
  'The refined prompt.',
  '{"schemaVersion":1,"variants":[{"query":"a","numResults":5}]}'::jsonb, 1500
) \gset envelope_done_

select is(:'envelope_done_outcome'::text, 'completed', 'the 23-argument door completes the turn and saves a version');

select is(
  (select turn_row.turn_intent || ':' || turn_row.envelope_version::text || ':'
      || turn_row.cost_micro_usd::text || ':' || (turn_row.components_json -> 0 ->> 'kind')
    from app.sourcing_chat_turns as turn_row where turn_row.id = (select turn_id from envelope_turn)),
  'proposal:6:1500:proposal',
  'the turn stores its intent, envelope version, dollar cost and components'
);

select is(
  (select version_row.prompt_text || ':' || (version_row.query_plan_json -> 'variants' -> 0 ->> 'query')
    from app.strategy_versions as version_row where version_row.id = :'envelope_done_result_version_id'::uuid),
  'The refined prompt.:a',
  'the new version stores the prompt text and a copy of the spec''s query plan'
);

update app.sourcing_chat_turns
set created_at = created_at - interval '2 hours'
where id = (select turn_id from envelope_turn);

insert into app.sourcing_chat_turns (
  role_id, company_id, strategy_id, member_message, agent_reply, status,
  kind, role_brain_version_id, correlation_id, created_by_member_id,
  completed_at, turn_intent, envelope_version, components_json, created_at,
  system_run_id, system_entry_digest
) values (
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024321',
  '00000000-0000-4000-8000-000000024352', null, 'Run update.', 'succeeded',
  'message', '00000000-0000-4000-8000-000000024342', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000024311', pg_catalog.transaction_timestamp(),
  'system', 6, '[{"kind":"run_status","state":"done"}]'::jsonb,
  pg_catalog.transaction_timestamp() - interval '1 hour',
  :'exa_run_id'::uuid, 'direct-fixture'
);

create temporary table envelope_turn_two on commit drop as
select requested.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', 'Narrow it to staff engineers',
  'exa-envelope-turn-2', pg_catalog.gen_random_uuid(), null, null,
  '00000000-0000-4000-8000-000000024352', 'message'
) as requested;

create temporary table envelope_claim_two on commit drop as
select claimed.*
from envelope_turn_two as created
cross join lateral private.claim_sourcing_chat_turn_v2(created.job_id) as claimed
limit 1;

select is(
  (select claim.locked::text || ':' || claim.prompt_text || ':' || (claim.query_plan_json -> 'variants' -> 0 ->> 'query')
    from envelope_claim_two as claim),
  'false:The refined prompt.:a',
  'a thread whose current version is a checklist v2 spec with no search run is not locked, and the claim carries the base version''s prompt and plan'
);

select is(
  (select claim.recent_turns_json from envelope_claim_two as claim),
  (select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'memberMessage', 'Find senior engineers from Acme',
      'agentReply', 'Here is a proposal.', 'questions', null, 'answers', null,
      'components', '[{"kind":"text","paragraphs":["Acme sells synthetic software."]},{"kind":"company_list","title":"Acme peers","companies":[{"providerCompanyId":"synthetic-company-1","name":"Northwind Synthetic","headcount":120,"note":null}]}]'::jsonb))),
  'the recent turns the agent sees leave out a system turn that sits between them, and carry only the information the agent wrote: no candidate card, proposal or suggested action'
);

-- The locked rule is a real boolean for every kind of current version: a legacy
-- spec with no kind or schemaVersion compares to null, and must still lock the
-- thread rather than answer null; a thread with no version yet is not locked.
create function pg_temp.locked_for_spec(
  p_n integer, p_filters jsonb
) returns text language plpgsql as $fn$
declare
  strategy_value uuid := ('00000000-0000-4000-8000-0000000244' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid;
  version_value uuid := ('00000000-0000-4000-8000-0000000245' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid;
  job_value uuid;
  answer text;
begin
  insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
  values (strategy_value, '00000000-0000-4000-8000-000000024331',
    case when p_filters is null then null else version_value end, null);
  if p_filters is not null then
    insert into app.strategy_versions (
      id, strategy_id, version_number, source, role_brain_version_id, filters_json,
      filters_display_text, criteria_display_text, change_reason,
      created_by_member_id, prompt_text, query_plan_json
    ) values (
      version_value, strategy_value, 1, 'human_edit'::app.strategy_version_source,
      '00000000-0000-4000-8000-000000024342', p_filters,
      'Synthetic', 'Synthetic', 'Synthetic locked-rule fixture.',
      '00000000-0000-4000-8000-000000024311', null, null);
  end if;
  select requested.job_id into job_value
  from private.request_sourcing_chat_turn(
    '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
    '00000000-0000-4000-8000-000000024331', 'Find engineers',
    'exa-locked-rule-' || p_n::text, pg_catalog.gen_random_uuid(), null, null,
    strategy_value, 'message') as requested;
  select claimed.outcome || ':' || coalesce(claimed.locked::text, '<null>')
  into answer
  from private.claim_sourcing_chat_turn_v2(job_value) as claimed;
  return answer;
end
$fn$;

select is(
  pg_temp.locked_for_spec(1, '{"filters":{"pool":[]},"requirements":[]}'::jsonb),
  'claimed:true',
  'a legacy spec with no kind or schemaVersion locks the thread with a real boolean'
);

select is(
  pg_temp.locked_for_spec(2, '{"schemaVersion":2,"filters":{"pool":[]}}'::jsonb),
  'claimed:true',
  'a spec with a schemaVersion of 2 but no kind is not a checklist v2 spec and locks the thread'
);

select is(
  pg_temp.locked_for_spec(3, '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"requirements":[]}'::jsonb),
  'claimed:true',
  'a checklist v1 spec locks the thread'
);

select is(
  pg_temp.locked_for_spec(4, '{"kind":"checklist","schemaVersion":2,"filters":{"pool":[]},"requirements":[]}'::jsonb),
  'claimed:false',
  'a checklist v2 spec with no search run does not lock the thread'
);

select is(
  pg_temp.locked_for_spec(5, null),
  'claimed:false',
  'a thread with no version yet is not locked'
);

-- A system turn is not part of the conversation: it never makes a pending
-- question bundle stale, and it never takes a slot in the Member's message window.
select outcome
from private.complete_sourcing_chat_turn(
  (select job_id from envelope_claim_two limit 1),
  (select ai_run_id from envelope_claim_two limit 1),
  (select claim_token from envelope_claim_two limit 1),
  null::jsonb, 'Which seniority?', null::text, null::text, '[]'::jsonb,
  '{"reply":"ok","spec":null}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  '[{"id":"q1","prompt":"Seniority?","options":[{"id":"o1","label":"Senior"},{"id":"o2","label":"Lead"}],"defaultOptionId":"o1"}]'::jsonb,
  null::jsonb, null::jsonb
) \gset question_done_

insert into app.sourcing_chat_turns (
  role_id, company_id, strategy_id, member_message, agent_reply, status,
  kind, role_brain_version_id, correlation_id, created_by_member_id,
  completed_at, turn_intent, envelope_version, components_json, created_at,
  system_run_id, system_entry_digest
) values (
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024321',
  '00000000-0000-4000-8000-000000024352', null, 'Run update.', 'succeeded',
  'message', '00000000-0000-4000-8000-000000024342', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000024311', pg_catalog.transaction_timestamp(),
  'system', 6, '[{"kind":"run_status","state":"after-question"}]'::jsonb,
  pg_catalog.transaction_timestamp() + interval '1 minute',
  :'exa_run_id'::uuid, 'after-question'
);

select outcome
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', null, 'exa-answer-1',
  pg_catalog.gen_random_uuid(), (select turn_id from envelope_turn_two),
  '[{"questionId":"q1","optionId":"o1"}]'::jsonb,
  '00000000-0000-4000-8000-000000024352'
) \gset answer_after_system_

select is(:'answer_after_system_outcome'::text, 'created',
  'an answer to a question bundle is not stale because a system turn is newer');

insert into app.sourcing_chat_turns (
  role_id, company_id, strategy_id, member_message, agent_reply, status,
  kind, role_brain_version_id, correlation_id, created_by_member_id,
  completed_at, turn_intent, envelope_version, components_json, created_at,
  system_run_id, system_entry_digest
) select
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024321',
  '00000000-0000-4000-8000-000000024352', null, 'Run update.', 'succeeded',
  'message', '00000000-0000-4000-8000-000000024342', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000024311', pg_catalog.transaction_timestamp(),
  'system', 6, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'run_status', 'step', step.n)),
  pg_catalog.transaction_timestamp() + (step.n + 1) * interval '1 minute',
  :'exa_run_id'::uuid, 'bulk-' || step.n::text
from pg_catalog.generate_series(1, 22) as step(n);

create temporary table window_v1 on commit drop as
select * from private.load_sourcing_workspace(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024352');
create temporary table window_v2 on commit drop as
select * from private.load_sourcing_workspace_v2(
  '00000000-0000-4000-8000-000000024311', '00000000-0000-4000-8000-000000024301',
  '00000000-0000-4000-8000-000000024331', '00000000-0000-4000-8000-000000024352');

select is(
  (select pg_catalog.jsonb_array_length(turns_json)::text || ':' || (
      select pg_catalog.count(*)::text
      from pg_catalog.jsonb_array_elements(turns_json) as turn(value)
      where turn.value -> 'memberMessage' <> 'null'::jsonb)
    from window_v1),
  '3:3',
  'twenty-four system turns leave the deployed workspace its three member messages and show none of them'
);

select is(
  (select pg_catalog.jsonb_array_length(turns_json)::text || ':' || (
      select pg_catalog.count(*)::text
      from pg_catalog.jsonb_array_elements(turns_json) as turn(value)
      where turn.value -> 'memberMessage' <> 'null'::jsonb)
    from window_v2),
  '27:3',
  'the v2 workspace shows every member message and the system turns since the oldest of them'
);

-- ---------------------------------------------------------------------------
-- Decision context version 3 and the dispatcher
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(private.review_decision_context_valid(context.value) order by context.ordinal)
    from (values
      (1, '{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":2,"cardsShown":5,"band":"match","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":1200,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb),
      (2, '{"schemaVersion":3,"view":"table","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":2,"cardsShown":5,"band":"match","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":1200,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb),
      (3, '{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":6,"cardsShown":5,"band":"match","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":1200,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb),
      (4, '{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":2,"cardsShown":5,"band":"hidden","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":1200,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb),
      (5, '{"schemaVersion":3,"view":"chat","turnId":"x","cardOrdinal":2,"cardsShown":5,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":1200,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb),
      (6, '{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":2,"cardsShown":5,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":86400001,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb),
      (7, '{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":2,"cardsShown":5,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":0,"dialogOpenMs":30,"firstReasonCode":"too_junior"}'::jsonb),
      (8, '{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":2,"cardsShown":5,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":0,"dialogOpenMs":30,"firstReasonCode":"Too Junior"}'::jsonb),
      (9, '{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-000000000001","cardOrdinal":2,"cardsShown":5,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-000000000002","dwellMs":0,"dialogOpenMs":30,"firstReasonCode":null,"page":1}'::jsonb),
      (10, '{"schemaVersion":4}'::jsonb)
    ) as context(ordinal, value)
  ),
  array[true, false, false, false, false, false, true, false, false, false],
  'version 3 is valid only as a chat card decision: table view, a card past the cards shown, the hidden band, a bad id, an over-long dwell, a bad reason code and an extra key are refused'
);

select ok(
  private.review_decision_context_valid('{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'::jsonb)
  and private.review_decision_context_valid('{"schemaVersion":2,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"focus","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321,"firstReasonCode":null,"dialogOpenMs":null}'::jsonb),
  'versions 1 and 2 still validate'
);

select ok(
  not private.review_decision_context_valid(
    '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"chat","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'::jsonb),
  'the chat view does not validate through the version 1 shape'
);

-- ---------------------------------------------------------------------------
-- Company facts: provider and text id, and the doors the deployed worker calls
-- ---------------------------------------------------------------------------

insert into app.company_facts (provider, provider_company_id, name, snapshot_observed_at)
values
  ('crust', '24301', 'Crust Fact Co', pg_catalog.transaction_timestamp()),
  ('exa', 'exa-company-243', 'Exa Fact Co', pg_catalog.transaction_timestamp());

select is(
  (select pg_catalog.array_agg(facts.provider_company_id order by facts.provider_company_id)
    from private.load_company_facts('exa', array['exa-company-243', '24301']) as facts),
  array['exa-company-243']::text[],
  'the text-keyed reader returns only the named provider''s rows'
);

select is(
  (select pg_catalog.array_agg(facts.provider_company_id order by facts.provider_company_id)
    from private.load_company_facts(array[24301, 99999999]::bigint[]) as facts),
  array[24301]::bigint[],
  'the bigint[] reader the deployed worker calls returns Crust rows with integer ids'
);

select throws_ok(
  $sql$insert into app.company_facts (provider, provider_company_id) values ('crust', 'not-a-number')$sql$,
  '23514', null, 'a Crust company id must be a positive integer'
);
select throws_ok(
  $sql$insert into app.company_facts (provider, provider_company_id) values ('exa', ' padded ')$sql$,
  '23514', null, 'an Exa company id cannot carry surrounding spaces'
);
select throws_ok(
  $sql$insert into app.company_facts (provider, provider_company_id) values ('crust', '24301')$sql$,
  '23505', null, 'the key is unique per provider and id'
);

select is(
  (select reserved.outcome from private.reserve_company_fact_fetches(
    :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, 'exa',
    array['exa-company-244'], 'snapshot', null) as reserved),
  'reserve',
  'the provider-aware reservation reserves a new Exa company'
);

select is(
  (select reserved.company_id from private.reserve_company_fact_fetches(
    :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid,
    array[24302]::bigint[], 'snapshot', null) as reserved),
  24302::bigint,
  'the bigint[] reservation the deployed worker calls still answers integer ids'
);

select is(
  private.record_company_fact_snapshots(
    :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid,
    '[{"providerCompanyId":24302,"name":"Numeric Id Co"},{"provider":"exa","providerCompanyId":"exa-company-244","name":"Exa Reserved Co"}]'::jsonb),
  2,
  'the snapshot writer accepts a numeric Crust id and a string Exa id'
);

select is(
  (select pg_catalog.array_agg(fact.provider || ':' || fact.provider_company_id || ':' || fact.name
      order by fact.provider, fact.provider_company_id)
    from app.company_facts as fact where fact.provider_company_id in ('24302', 'exa-company-244')),
  array['crust:24302:Numeric Id Co', 'exa:exa-company-244:Exa Reserved Co'],
  'both snapshots land under their own provider key'
);

select is(
  private.record_company_history(
    :'crust_job_id'::uuid, :'crust_page_claim_token'::uuid, 24302,
    '[{"observedOn":"2026-01-05","headcount":10}]'::jsonb, '[]'::jsonb, 'complete'),
  'recorded',
  'the bigint history writer the deployed worker calls still records Crust history'
);

select is(
  (select history_row.provider || ':' || history_row.provider_company_id
    from app.company_headcount_history as history_row
    where history_row.provider_company_id = '24302'),
  'crust:24302',
  'Crust history keeps its text key'
);

-- ---------------------------------------------------------------------------
-- Read doors: v2 adds keys, v1 gains none
-- ---------------------------------------------------------------------------

-- Pin the keys of every JSON object the v1 and v2 doors build.
select is(
  (select v1.outcome || ':' || v2.outcome from workspace_v1 as v1, workspace_v2 as v2),
  'loaded:loaded', 'both workspace doors load the thread'
);

select is(
  (select pg_catalog.array_agg(key order by key) from (
    select pg_catalog.jsonb_object_keys(v2.current_version_json) as key from workspace_v2 as v2
    except
    select pg_catalog.jsonb_object_keys(v1.current_version_json) from workspace_v1 as v1) as added),
  array['promptText', 'queryPlan'],
  'the v2 version adds exactly promptText and queryPlan'
);

select is(
  (select pg_catalog.count(*)::integer from (
    select pg_catalog.jsonb_object_keys(v1.current_version_json) as key from workspace_v1 as v1
    except
    select pg_catalog.jsonb_object_keys(v2.current_version_json) from workspace_v2 as v2) as lost),
  0, 'the v2 version loses no key'
);

select ok(
  (select not (v1.current_version_json ?| array['promptText', 'queryPlan'])
    from workspace_v1 as v1),
  'the v1 version carries no new key'
);

select is(
  (select pg_catalog.jsonb_array_length(v1.turns_json) from workspace_v1 as v1)
    ::text || ':' || (select pg_catalog.jsonb_array_length(v2.turns_json) from workspace_v2 as v2)::text,
  '0:2',
  'the v1 workspace leaves system turns out and the v2 workspace includes them'
);

select is(
  (select pg_catalog.array_agg(key order by key) from (
    select pg_catalog.jsonb_object_keys(v2.turns_json -> 0) as key from workspace_v2 as v2
    except
    select pg_catalog.jsonb_object_keys('{"id":1,"status":1,"progressLabel":1,"progressDetail":1,"kind":1,"memberMessage":1,"agentReply":1,"assumptions":1,"preview":1,"webSources":1,"questions":1,"answers":1,"estimate":1,"errorCode":1,"baseVersionId":1,"baseVersionNumber":1,"resultVersionId":1,"createdAt":1,"completedAt":1,"analysis":1}'::jsonb)) as added),
  array['components', 'costMicroUsd', 'envelopeVersion', 'turnIntent'],
  'the v2 turn adds exactly turnIntent, envelopeVersion, components and costMicroUsd to the v1 keys'
);

select is(
  (select (v2.turns_json -> 0 ->> 'memberMessage') is null from workspace_v2 as v2),
  true, 'a system turn reads with a null memberMessage'
);

select is(
  (select pg_catalog.array_agg(key order by key) from (
    select pg_catalog.jsonb_object_keys(v2_thread.value) as key
    from workspace_v2 as v2, pg_catalog.jsonb_array_elements(v2.threads_json) as v2_thread(value)
    where v2_thread.value ->> 'id' = '00000000-0000-4000-8000-000000024351'
    except
    select pg_catalog.jsonb_object_keys(v1_thread.value)
    from workspace_v1 as v1, pg_catalog.jsonb_array_elements(v1.threads_json) as v1_thread(value)
    where v1_thread.value ->> 'id' = '00000000-0000-4000-8000-000000024351') as added),
  array['newestRunSource'],
  'the v2 thread adds exactly newestRunSource'
);

select is(
  (select v2_thread.value ->> 'newestRunSource'
    from workspace_v2 as v2, pg_catalog.jsonb_array_elements(v2.threads_json) as v2_thread(value)
    where v2_thread.value ->> 'id' = '00000000-0000-4000-8000-000000024351'),
  'exa_search', 'the thread''s newest search run source is read from its runs'
);

select is(
  (select pg_catalog.array_agg(key order by key) from (
    select pg_catalog.jsonb_object_keys(v2.latest_run_json) as key from workspace_v2 as v2
    except
    select pg_catalog.jsonb_object_keys(v1.latest_run_json) from workspace_v1 as v1) as added),
  array['costCapMicroUsd', 'costMicroUsd', 'provider', 'queryVariantCap', 'source'],
  'the v2 run adds exactly the dollar, variant and source keys; provider is the run''s source'
);

select is(
  (select v2.latest_run_json ->> 'provider' || ':' || (v2.latest_run_json ->> 'costCapMicroUsd')
    from workspace_v2 as v2),
  'exa_search:2500000',
  'the v2 run reports provider as the source and the dollar cap'
);

select is(
  (select pg_catalog.array_agg(attribute.attname::text order by attribute.attnum)
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = 'status_v2'::pg_catalog.regclass and attribute.attnum > 0
      and attribute.attnum > (select pg_catalog.count(*) from pg_catalog.pg_attribute as v1_attribute
        where v1_attribute.attrelid = 'status_v1'::pg_catalog.regclass and v1_attribute.attnum > 0)),
  array['active_run_source', 'thread_run_source', 'thread_run_provider',
    'thread_run_cost_micro_usd', 'thread_run_cost_cap_micro_usd',
    'thread_run_query_variant_cap'],
  'the v2 status appends exactly the source, provider, cost, cap and variant-cap columns to the v1 columns'
);

select is(
  (select v2.thread_run_source || ':' || v2.thread_run_provider || ':'
      || v2.thread_run_cost_cap_micro_usd::text
    from status_v2 as v2),
  'exa_search:exa_search:2500000',
  'the v2 status reads the thread''s newest search run'
);

select is(
  (select v1.thread_run_id = v2.thread_run_id from status_v1 as v1, status_v2 as v2),
  true, 'the v1 status finds the exa run as the thread''s newest search run'
);

-- ---------------------------------------------------------------------------
-- No door treats crust_search as the only search
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(function_row.oid::pg_catalog.regprocedure::text
      order by function_row.oid::pg_catalog.regprocedure::text collate pg_catalog."C")
    from pg_catalog.pg_proc as function_row
    where function_row.pronamespace = 'private'::pg_catalog.regnamespace
      and function_row.prokind = 'f'
      and pg_catalog.pg_get_functiondef(function_row.oid) like '%crust_search%'
      and function_row.oid::pg_catalog.regprocedure::text not like 'private.request_sourcing_run%'
  ),
  array[
    'private.claim_sourcing_chat_turn_v2(uuid)',
    'private.claim_sourcing_run_page(uuid,integer)',
    'private.is_search_run_source(app.run_source)',
    'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)',
    'private.request_sourcing_checklist_rescore(uuid,uuid,uuid,uuid,uuid,uuid)',
    'private.save_sourcing_checklist_tuning(uuid,uuid,uuid,bigint,uuid,jsonb,text,text,text,text,uuid,uuid)'
  ],
  'the only doors outside the request doors that still name crust_search are the helper, the thread lock, the Crust-only guard of the old page claim, the Crust-only Find more in the deployed workspace read, the rescore fallback and a comment in the tuning door'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    where function_row.pronamespace = 'private'::pg_catalog.regnamespace
      and function_row.prokind = 'f'
      and function_row.proname like 'request_sourcing_run%'
      and pg_catalog.pg_get_functiondef(function_row.oid) like '%crust_search%'
  ),
  3,
  'the request doors that name crust_search are the 17-argument door (Crust validation and the continuation lookup) and the two 14-argument wrappers'
);

select * from finish();
rollback;
