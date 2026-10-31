-- PRO-488: the chat approves, activates and continues an Exa version. Proves
-- that a checklist v2 version, whose search is its query plan and which has no
-- `filters`, is approved, reads as ready to activate and is activated, while a
-- version with neither filters nor plan is still refused as empty, and that
-- the workspace's Find more hint for an Exa run is true only for a completed
-- run of the approved current version whose cursor still holds a variant of
-- its plan, whatever stopped it.
begin;

select plan(13);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000025301');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values ('00000000-0000-4000-8000-000000025311',
  '00000000-0000-4000-8000-000000025301', 'exa-chat@example.test', 'Exa Chat CPL');

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values ('00000000-0000-4000-8000-000000025321', 'Exa Chat Co',
  'exa-chat-co', 'America/New_York', '00000000-0000-4000-8000-000000025311');

insert into app.roles (id, company_id, title, status, created_by_member_id)
values ('00000000-0000-4000-8000-000000025331', '00000000-0000-4000-8000-000000025321',
  'Exa Chat Role', 'draft'::app.role_status, '00000000-0000-4000-8000-000000025311');

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000025341', '00000000-0000-4000-8000-000000025331');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values ('00000000-0000-4000-8000-000000025342', '00000000-0000-4000-8000-000000025341',
  1, 'human_edit'::app.brain_version_source, 1, 'exa-chat-brain', '{}'::jsonb,
  '00000000-0000-4000-8000-000000025311');

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000025342',
  latest_approved_version_id = '00000000-0000-4000-8000-000000025342'
where id = '00000000-0000-4000-8000-000000025341';

-- Thread 1 holds a query-plan version of two variants; thread 2 a version with
-- neither filters nor a plan.
insert into app.strategies (id, role_id)
values ('00000000-0000-4000-8000-000000025351', '00000000-0000-4000-8000-000000025331'),
  ('00000000-0000-4000-8000-000000025352', '00000000-0000-4000-8000-000000025331');

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
) values
  ('00000000-0000-4000-8000-000000025361', '00000000-0000-4000-8000-000000025351',
    1, 'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000025342',
    '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"SDRs in New York","numResults":10},{"query":"sales development NYC","numResults":10}]},"ranking":[],"requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Search plan', 'No ranking criteria yet.', 'Synthetic Exa chat fixture.',
    '00000000-0000-4000-8000-000000025311', 'SDRs in New York.',
    '{"schemaVersion":1,"variants":[{"query":"SDRs in New York","numResults":10},{"query":"sales development NYC","numResults":10}]}'::jsonb),
  ('00000000-0000-4000-8000-000000025362', '00000000-0000-4000-8000-000000025352',
    1, 'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000025342',
    '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
    'No filters', 'No ranking criteria yet.', 'Synthetic empty fixture.',
    '00000000-0000-4000-8000-000000025311', null, null);

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000025361'
where id = '00000000-0000-4000-8000-000000025351';
update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000025362'
where id = '00000000-0000-4000-8000-000000025352';

-- ---------------------------------------------------------------------------
-- Approval and activation read a query plan
-- ---------------------------------------------------------------------------

select is(
  (select outcome from private.set_sourcing_strategy_approval(
    '00000000-0000-4000-8000-000000025311', '00000000-0000-4000-8000-000000025301',
    '00000000-0000-4000-8000-000000025331',
    (select lock_version from app.strategies
      where id = '00000000-0000-4000-8000-000000025352'),
    '00000000-0000-4000-8000-000000025362', true, pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000000025352')),
  'strategy_empty',
  'a version with neither filters nor a query plan is still refused as empty'
);

select is(
  (select outcome from private.set_sourcing_strategy_approval(
    '00000000-0000-4000-8000-000000025311', '00000000-0000-4000-8000-000000025301',
    '00000000-0000-4000-8000-000000025331',
    (select lock_version from app.strategies
      where id = '00000000-0000-4000-8000-000000025351'),
    '00000000-0000-4000-8000-000000025361', true, pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000000025351')),
  'approved',
  'a checklist v2 version is approved: its query plan is its search'
);

select is(
  (select latest_approved_version_id from app.strategies
    where id = '00000000-0000-4000-8000-000000025351'),
  '00000000-0000-4000-8000-000000025361'::uuid,
  'the approval pointer names the query-plan version'
);

select is(
  (select readiness from private.load_role_sourcing_activation(
    '00000000-0000-4000-8000-000000025311', '00000000-0000-4000-8000-000000025301',
    '00000000-0000-4000-8000-000000025331', '00000000-0000-4000-8000-000000025351')),
  'ready',
  'a draft Role with an approved query-plan version is ready to activate'
);

select is(
  (select readiness from private.load_role_sourcing_activation(
    '00000000-0000-4000-8000-000000025311', '00000000-0000-4000-8000-000000025301',
    '00000000-0000-4000-8000-000000025331', '00000000-0000-4000-8000-000000025352')),
  'strategy_not_approved',
  'a version nobody approved is not ready, and an empty one is refused on approval'
);

select is(
  (select outcome from private.activate_role_for_sourcing(
    '00000000-0000-4000-8000-000000025311', '00000000-0000-4000-8000-000000025301',
    '00000000-0000-4000-8000-000000025331',
    (select lock_version from app.roles
      where id = '00000000-0000-4000-8000-000000025331'),
    'America/Toronto', '00000000-0000-4000-8000-000000025321',
    '00000000-0000-4000-8000-000000025342', null,
    '00000000-0000-4000-8000-000000025351', '00000000-0000-4000-8000-000000025361',
    (select lock_version from app.strategies
      where id = '00000000-0000-4000-8000-000000025351'),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())),
  'activated',
  'a draft Role is activated against an approved query-plan version'
);

select is(
  (select status::text || ':' || time_zone from app.roles
    where id = '00000000-0000-4000-8000-000000025331'),
  'active:America/Toronto',
  'the Role is active with the zone its Member reviewed'
);

-- ---------------------------------------------------------------------------
-- The Find more hint for an Exa run
-- ---------------------------------------------------------------------------

create function pg_temp.seed_run(
  p_id uuid, p_run_number integer, p_stop_reason text, p_cursor jsonb
) returns void language sql as $fn$
  with job as (
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, completed_at
    ) values (
      pg_catalog.gen_random_uuid(), 'execute-sourcing-scan-v1', 'bulk',
      'sourcing_run', p_id, 'succeeded'::app.work_status, 1, p_id::text,
      '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_catalog.now()
    ) returning id, correlation_id
  )
  insert into app.sourcing_runs (
    id, role_id, strategy_id, run_number, source, strategy_version_id,
    role_brain_version_id, requested_batch_size, status,
    requested_by_member_id, job_run_id, correlation_id, requested_match_count,
    page_size, cost_micro_usd, cost_cap_micro_usd, query_variant_cap,
    stop_reason, completed_at, provider_cursor_json
  )
  select p_id, '00000000-0000-4000-8000-000000025331'::uuid,
    '00000000-0000-4000-8000-000000025351'::uuid, p_run_number,
    'exa_search'::app.run_source, '00000000-0000-4000-8000-000000025361'::uuid,
    '00000000-0000-4000-8000-000000025342'::uuid, 100,
    'completed'::app.run_status, '00000000-0000-4000-8000-000000025311'::uuid,
    job.id, job.correlation_id, 50, 100, 2500000, 2500000, 2, p_stop_reason,
    pg_catalog.now(), p_cursor
  from job;
$fn$;

create function pg_temp.hint(p_run_number integer) returns text
language sql as $fn$
  select (w.latest_run_json -> 'findMore' ->> 'available') || ':'
    || (w.latest_run_json -> 'findMore' ->> 'reason')
  from private.load_sourcing_workspace_v2(
    '00000000-0000-4000-8000-000000025311', '00000000-0000-4000-8000-000000025301',
    '00000000-0000-4000-8000-000000025331', '00000000-0000-4000-8000-000000025351') as w
  where (w.latest_run_json ->> 'runNumber')::integer = p_run_number;
$fn$;

select pg_temp.seed_run(
  '00000000-0000-4000-8000-000000025371', 1, 'target_reached',
  '{"state":"more_available","cursor":"1"}'::jsonb);
select is(pg_temp.hint(1), 'true:none',
  'a completed Exa run with a variant left may be continued');

update app.sourcing_runs
set run_number = 1, stop_reason = 'credit_cap'
where id = '00000000-0000-4000-8000-000000025371';
select is(pg_temp.hint(1), 'true:none',
  'a run that stopped at its dollar cap may be continued: the child has a cap of its own');

update app.sourcing_runs
set provider_cursor_json = '{"state":"more_available","cursor":"2"}'::jsonb
where id = '00000000-0000-4000-8000-000000025371';
select is(pg_temp.hint(1), 'false:none',
  'a cursor past the last variant of the plan has nothing to continue');

update app.sourcing_runs
set provider_cursor_json = '{"state":"provider_exhausted","cursor":"1"}'::jsonb
where id = '00000000-0000-4000-8000-000000025371';
select is(pg_temp.hint(1), 'false:pool_exhausted',
  'a run whose provider has nothing more reads as pool exhausted');

update app.sourcing_runs
set provider_cursor_json = null
where id = '00000000-0000-4000-8000-000000025371';
select is(pg_temp.hint(1), 'false:no_cursor',
  'a run with no cursor has nothing to continue');

update app.sourcing_runs
set provider_cursor_json = '{"state":"more_available","cursor":"1"}'::jsonb
where id = '00000000-0000-4000-8000-000000025371';
update app.strategies
set latest_approved_version_id = null
where id = '00000000-0000-4000-8000-000000025351';
select is(pg_temp.hint(1), 'false:not_approved',
  'a version that is no longer approved cannot be continued');

select * from finish();
rollback;
