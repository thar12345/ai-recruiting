begin;

select plan(139);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904040001'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Strategy generation records the additive schema revision'
);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904050001'
      and minimum_runtime_revision = '20260827114317'
  ),
  'the Strategy workspace readiness fix records an additive schema revision'
);

select results_eq(
  $$select id, daily_submission_limit, definition_hash
    from app.strategy_ai_submission_policies
    where capability = 'strategy_generation' and retired_at is null$$,
  $$values (
    'a4000000-0000-4000-8000-000000000001'::uuid,
    5,
    'f9bcf68aad03bcbd45f6d6c1b0f2f12130b6616929e344808b773a89ebfa4402'::text
  )$$,
  'the reviewed fixed daily submission policy is the only active policy'
);

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
    where capability = 'strategy_generation' and activated_at is not null
      and retired_at is null),
  0,
  'the migration does not activate a production Strategy prompt'
);

select is(
  (
    select column_default
    from information_schema.columns
    where table_schema = 'app' and table_name = 'strategy_versions'
      and column_name = 'schema_version'
  ),
  null,
  'Strategy schema version remains explicit without a persistent default'
);

select ok(
  (
    select is_nullable = 'NO' and column_default is null
    from information_schema.columns
    where table_schema = 'app' and table_name = 'strategy_approvals'
      and column_name = 'approval_schema_version'
  ),
  'Strategy approvals require an explicit persisted schema discriminator'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = any (array[
        'strategy_ai_submission_buckets',
        'strategy_ai_submission_policies',
        'strategy_content_sources',
        'strategy_generation_jobs'
      ]::text[])
      and relation.relrowsecurity
  ),
  4,
  'all new durable Strategy tables have row-level security enabled'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.request_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)',
      'private.retry_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)',
      'private.load_role_strategy_workspace(uuid,uuid,uuid)'
    ]) as signature(value)
    join pg_catalog.pg_proc as function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
      and pg_catalog.has_function_privilege(
        'provena_web', signature.value, 'EXECUTE'
      )
  ),
  3,
  'the exact Member Strategy surface is web-executable and safely defined'
);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

set local role provena_web;

select is(
  (
    select outcome from private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002580',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      pg_catalog.repeat('a', 64),
      0,
      '00000000-0000-4000-9000-000000002582',
      '00000000-0000-4000-9000-000000002583'
    )
  ),
  'idempotency_conflict',
  'retry requires null version and snapshot checksum expectations together'
);

select is(
  (
    select outcome from private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002580',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      '00000000-0000-4000-9000-000000002589',
      pg_catalog.repeat('A', 64),
      0,
      '00000000-0000-4000-9000-000000002584',
      '00000000-0000-4000-9000-000000002585'
    )
  ),
  'idempotency_conflict',
  'retry rejects a snapshot checksum outside lowercase SHA-256'
);

set local role provena_migrator;

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.register_strategy_workflow_run(uuid,uuid,text,uuid)',
      'private.claim_strategy_generation(uuid,uuid,text,uuid,uuid,integer)',
      'private.load_strategy_generation_input(uuid,uuid)',
      'private.heartbeat_strategy_generation(uuid,uuid,integer)',
      'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)',
      'private.fail_strategy_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text)',
      'private.dead_letter_strategy_generation(uuid,uuid,text,uuid)',
      'private.recover_strategy_work(integer)'
    ]) as signature(value)
    join pg_catalog.pg_proc as function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
      and pg_catalog.has_function_privilege(
        'provena_worker', signature.value, 'EXECUTE'
      )
  ),
  8,
  'the complete exact worker surface is worker-only and safely defined'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web',
    'private.create_role_draft_core_pre_strategy(uuid,uuid,uuid,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.create_role_draft_with_company_jd_pre_strategy(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE'
  ),
  'the pre-Strategy Role helpers cannot bypass the canonical protected surface'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_web', 'app.strategy_generation_jobs', 'SELECT,INSERT,UPDATE,DELETE'
  ) and not pg_catalog.has_table_privilege(
    'provena_worker', 'app.strategy_versions', 'INSERT,UPDATE,DELETE'
  ) and not pg_catalog.has_table_privilege(
    'provena_web', 'app.strategy_approvals', 'INSERT,UPDATE,DELETE'
  ) and not pg_catalog.has_table_privilege(
    'provena_worker', 'app.strategy_approvals', 'INSERT,UPDATE,DELETE'
  ),
  'runtime roles receive no direct Strategy durable-state mutation grant'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_policies
    where schemaname = 'app'
      and tablename = any (array[
        'strategy_ai_submission_buckets',
        'strategy_content_sources',
        'strategy_generation_jobs'
      ]::text[])
      and roles = array['provena_backup']::name[]
      and cmd = 'SELECT'
  ),
  3,
  'all exported Strategy tables expose only backup select policies'
);

select ok(
  pg_catalog.to_regprocedure(
    'private.request_company_brain_refresh(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid)'
  ) is not null
  and pg_catalog.has_function_privilege(
    'provena_web',
    'private.request_company_brain_refresh(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'the A3 refresh protected surface remains compatible'
);

reset role;

insert into auth.users (id)
values ('00000000-0000-4000-9000-000000002501');

set local role provena_migrator;

select ok(
  private.strategy_brain_coordinates_are_valid(
    '{"latitude":43.6532,"longitude":-79.3832}'::jsonb
  ),
  'strict Brain coordinate evidence accepts at most six decimal places'
);

select ok(
  not private.strategy_brain_coordinates_are_valid(
    '{"latitude":0.0000001,"longitude":-79.3832}'::jsonb
  ),
  'strict Brain coordinate evidence rejects checksum-ambiguous precision'
);

select ok(
  not private.strategy_filter_leaf_is_valid(
    '{"id":"precise","kind":"radius","field":"person_location","relation":"within","center":{"kind":"coordinates","latitude":43.6532001,"longitude":-79.3832},"radiusKm":50}'::jsonb,
    false,
    null
  ),
  'generated coordinate centers reject more than six decimal places'
);

insert into app.members (
  id, auth_user_id, email, display_name, status
) values (
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  'strategy-generation@example.com',
  'Strategy Generation',
  'active'
);

insert into app.companies (
  id, name, slug, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002521',
  'Strategy Company',
  'strategy-company',
  'active',
  'UTC',
  '00000000-0000-4000-9000-000000002511'
);

insert into app.roles (
  id, company_id, title, status, weekly_approval_target,
  created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002531',
  '00000000-0000-4000-9000-000000002521',
  'Strategy Engineer',
  'draft',
  3,
  '00000000-0000-4000-9000-000000002511'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategies
    where role_id = '00000000-0000-4000-9000-000000002531'),
  0,
  'the compatibility Strategy root trigger remains deferred'
);

set constraints all immediate;

select is(
  (select pg_catalog.count(*)::integer from app.strategies
    where role_id = '00000000-0000-4000-9000-000000002531'
      and company_id = '00000000-0000-4000-9000-000000002521'),
  1,
  'the deferred compatibility trigger creates one scoped Strategy root'
);

set constraints all deferred;

insert into app.role_brains (id, role_id) values (
  '00000000-0000-4000-9000-000000002541',
  '00000000-0000-4000-9000-000000002531'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002551',
  '00000000-0000-4000-9000-000000002541',
  1,
  'human_edit',
  1,
  pg_catalog.repeat('a', 64),
  '{
    "must_have":"covered",
    "nice_to_have":"not_covered",
    "anti_pattern":"not_covered",
    "target_company":"not_covered",
    "target_background":"not_covered",
    "salary_band":"not_covered",
    "location_rule":"covered",
    "seniority":"not_covered",
    "selling_point":"not_covered"
  }'::jsonb,
  '00000000-0000-4000-9000-000000002511'
);

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text,
  structured_value_json, ordinal, origin_kind, created_by_member_id,
  evidence_exemption_reason
) values
  (
    '00000000-0000-4000-9000-000000002561',
    '00000000-0000-4000-9000-000000002551',
    'must_have:typescript',
    'must_have',
    'TypeScript is required.',
    null,
    0,
    'human_authored',
    '00000000-0000-4000-9000-000000002511',
    'Synthetic pgTAP fact.'
  ),
  (
    '00000000-0000-4000-9000-000000002562',
    '00000000-0000-4000-9000-000000002551',
    'location_rule:toronto',
    'location_rule',
    'Toronto centre.',
    '{"latitude":43.6532,"longitude":-79.3832}'::jsonb,
    0,
    'human_authored',
    '00000000-0000-4000-9000-000000002511',
    'Synthetic pgTAP coordinate.'
  );

update app.role_brains
set current_version_id = '00000000-0000-4000-9000-000000002551'
where id = '00000000-0000-4000-9000-000000002541';

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      0,
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002571'
    )
  ),
  'approved',
  'an exact complete Role Brain becomes generation-ready'
);

select is(
  (select lock_version from app.role_brains
    where id = '00000000-0000-4000-9000-000000002541'),
  1::bigint,
  'Role Brain approval advances the lock captured by generation'
);

insert into app.company_brains (id, company_id) values (
  '00000000-0000-4000-9000-000000002542',
  '00000000-0000-4000-9000-000000002521'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002552',
  '00000000-0000-4000-9000-000000002542',
  1,
  'human_edit',
  2,
  pg_catalog.repeat('b', 64),
  '{
    "what_they_do":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "talent_source":{"coverage":"supported","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"CPL supplied Toronto evidence."},
    "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."}
  }'::jsonb,
  '00000000-0000-4000-9000-000000002511'
);

insert into app.company_brain_items (
  id, company_brain_version_id, section, display_text,
  structured_value_json, ordinal, stable_key, origin_kind,
  created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002563',
  '00000000-0000-4000-9000-000000002552',
  'talent_source',
  'Toronto centre.',
  '{"latitude":43.6532,"longitude":-79.3832}'::jsonb,
  0,
  'talent_source:toronto',
  'human_authored',
  '00000000-0000-4000-9000-000000002511'
);

update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002552'
where id = '00000000-0000-4000-9000-000000002542';

set local role provena_web;

select is(
  (
    select outcome from private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002572',
      '00000000-0000-4000-9000-000000002573'
    )
  ),
  'prompt_unavailable',
  'generation fails closed before intent when no active prompt exists'
);

set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.job_runs
    where job_type = 'generate-strategy-v1'),
  0,
  'prompt-unavailable generation creates no job or provider intent'
);

insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash
) values (
  '00000000-0000-4000-9000-000000002581',
  'strategy_generation',
  90,
  'testkit',
  'strategy-generator-fake',
  'Synthetic local-only Strategy prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
);

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002581';

set local role provena_web;

select results_eq(
  $$select outcome, workspace_json ->> 'state',
      (workspace_json ->> 'generationEligible')::boolean
    from private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531'
    )$$,
  $$values ('not_started'::text, 'not_started'::text, true)$$,
  'the authorized workspace exposes an eligible not-started Strategy'
);

select is(
  (
    select outcome from private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000009999',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002574',
      '00000000-0000-4000-9000-000000002575'
    )
  ),
  'actor_forbidden',
  'generation binds the active Member and Auth-user pair'
);

create temporary table first_request on commit drop as
select * from private.request_strategy_generation(
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  '00000000-0000-4000-9000-000000002531',
  '00000000-0000-4000-9000-000000002551',
  '00000000-0000-4000-9000-000000002552',
  null,
  0,
  '00000000-0000-4000-9000-000000002576',
  '00000000-0000-4000-9000-000000002577'
);

grant select on first_request to provena_migrator, provena_worker;

select results_eq(
  $$select outcome, attempt_number, replayed,
      company_id is not null and role_id is not null and strategy_id is not null
        and job_id is not null and outbox_event_id is not null
        and correlation_id is not null
    from first_request$$,
  $$values ('created'::text, 1, false, true)$$,
  'an eligible request returns the exact populated creation result'
);

select results_eq(
  $$select replay.outcome, replay.job_id = original.job_id,
      replay.outbox_event_id = original.outbox_event_id, replay.replayed
    from private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002576',
      '00000000-0000-4000-9000-000000002577'
    ) as replay cross join first_request as original$$,
  $$values ('replayed'::text, true, true, true)$$,
  'the exact 24-hour idempotency replay returns the same durable intent'
);

select is(
  (
    select outcome from private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002578',
      '00000000-0000-4000-9000-000000002579'
    )
  ),
  'already_active',
  'a second logical request cannot create concurrent Role generation'
);

set local role provena_migrator;

select results_eq(
  $$select submission_count, submission_policy_id
    from app.strategy_ai_submission_buckets
    where member_id = '00000000-0000-4000-9000-000000002511'
      and role_id = '00000000-0000-4000-9000-000000002531'$$,
  $$values (1, 'a4000000-0000-4000-8000-000000000001'::uuid)$$,
  'only created intent consumes the frozen Member-Role UTC-day bucket'
);

select ok(
  exists (
    select 1
    from app.outbox_events as event_row
    cross join first_request as requested
    where event_row.id = requested.outbox_event_id
      and event_row.aggregate_type = 'strategy'
      and event_row.aggregate_id = requested.strategy_id
      and event_row.event_type = 'provena/strategy.generate.requested.v1'
      and event_row.payload_schema_version = 1
      and event_row.payload_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'recordId', requested.job_id,
        'outboxEventId', requested.outbox_event_id,
        'companyId', requested.company_id,
        'roleId', requested.role_id,
        'candidacyId', null,
        'correlationId', requested.correlation_id,
        'causationId', null
      )
  ),
  'the registered outbox envelope is exact and PII-free'
);

select ok(
  exists (
    select 1 from app.audit_events as audit_row
    cross join first_request as requested
    where audit_row.action = 'strategy.generation_requested'
      and audit_row.resource_id = requested.job_id
      and not (audit_row.after_json ?| array[
        'promptTemplate','roleBrainContent','companyBrainContent'
      ]::text[])
  ),
  'generation request audit evidence contains identifiers but no prompt or Brain text'
);

set local role provena_worker;

select is(
  (
    select registration.outcome
    from first_request as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-strategy-run-1',
      requested.correlation_id
    ) as registration
  ),
  'duplicate_delivery',
  'registration refuses an outbox event that was not published'
);

create temporary table first_dispatch on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-dispatcher',
  '00000000-0000-4000-9000-000000002591',
  array['provena/strategy.generate.requested.v1']::text[]
);

select results_eq(
  $$select dispatched.id = requested.outbox_event_id,
      dispatched.returned_claim_token
        = '00000000-0000-4000-9000-000000002591'::uuid
    from first_dispatch as dispatched cross join first_request as requested$$,
  $$values (true, true)$$,
  'the A4 allowlist claims exactly the generated Strategy event'
);

select is(
  (
    select published.outcome
    from first_request as requested
    cross join lateral private.mark_outbox_published(
      requested.outbox_event_id,
      '00000000-0000-4000-9000-000000002591',
      requested.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the exact publisher lease finalizes the Strategy event'
);

select is(
  (
    select registration.outcome
    from first_request as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-strategy-run-1',
      requested.correlation_id
    ) as registration
  ),
  'registered',
  'the published event registers its exact workflow run'
);

select is(
  (
    select registration.outcome
    from first_request as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-strategy-run-1',
      requested.correlation_id
    ) as registration
  ),
  'replayed',
  'exact workflow registration replay converges'
);

select is(
  (
    select registration.outcome
    from first_request as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-superseded-run',
      requested.correlation_id
    ) as registration
  ),
  'duplicate_delivery',
  'a superseded workflow run cannot acquire the registered job'
);

set local role provena_migrator;

insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash
) values (
  '00000000-0000-4000-9000-000000002673',
  'strategy_generation_provenance_fixture',
  1,
  'testkit',
  'strategy-generator-fake',
  'Synthetic local-only Strategy prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
);

create function pg_temp.insert_invalid_strategy_ai_provenance(
  p_ai_run_id uuid,
  p_invalid_field text
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  detail_record app.strategy_generation_jobs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  manifest jsonb;
begin
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = (select job_id from pg_temp.first_request);
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = detail_record.prompt_version_id;
  manifest := pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'jobId', detail_record.job_run_id,
    'strategyId', detail_record.strategy_id,
    'baseStrategyVersionId', detail_record.base_strategy_version_id,
    'baseSnapshotChecksum', detail_record.base_snapshot_checksum,
    'roleBrainVersionId', detail_record.role_brain_version_id,
    'roleBrainContentChecksum', detail_record.role_brain_content_checksum,
    'companyBrainVersionId', detail_record.company_brain_version_id,
    'companyBrainContentChecksum',
      detail_record.company_brain_content_checksum,
    'coverageChecksum', detail_record.coverage_checksum,
    'inputManifestChecksum', detail_record.input_manifest_checksum,
    'promptVersionId', prompt_record.id,
    'promptSchemaHash', prompt_record.schema_hash,
    'mappingContractId',
      'crust-person-search-2025-11-01.strategy-filters-v1'
  );
  if p_invalid_field = 'manifest' then
    manifest := manifest || '{"unexpected":true}'::jsonb;
  end if;
  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json, output_schema_version,
    job_run_id, execution_attempt_number, tool_call_count,
    usage_measurement_status, cost_calculation_status, started_at
  ) values (
    p_ai_run_id,
    'strategy_generation',
    case when p_invalid_field = 'prompt'
      then '00000000-0000-4000-9000-000000002673'::uuid
      else prompt_record.id end,
    case when p_invalid_field = 'provider'
      then 'pgtap-wrong-provider' else prompt_record.provider end,
    case when p_invalid_field = 'model'
      then 'pgtap-wrong-model' else prompt_record.model_default end,
    'processing',
    'strategy-generation.execution:' || detail_record.job_run_id::text || ':1',
    manifest,
    1,
    detail_record.job_run_id,
    1,
    0,
    'unknown',
    'unknown',
    pg_catalog.transaction_timestamp()
  );
  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id,
    content_checksum, source_label
  ) values
    (
      p_ai_run_id, 0, 'role_brain_version',
      detail_record.role_brain_version_id,
      detail_record.role_brain_content_checksum, 'role_brain'
    ),
    (
      p_ai_run_id, 1, 'company_brain_version',
      detail_record.company_brain_version_id,
      detail_record.company_brain_content_checksum, 'company_brain'
    );
  set constraints app.strategy_ai_runs_provenance_valid immediate;
end
$function$;

select throws_ok(
  $$select pg_temp.insert_invalid_strategy_ai_provenance(
      '00000000-0000-4000-9000-000000002674', 'prompt'
    )$$,
  '23514',
  'Strategy generation AI provenance is invalid.',
  'deferred AI provenance rejects a mismatched prompt version'
);

select throws_ok(
  $$select pg_temp.insert_invalid_strategy_ai_provenance(
      '00000000-0000-4000-9000-000000002675', 'provider'
    )$$,
  '23503',
  null,
  'AI provenance rejects a provider that differs from the pinned prompt'
);

select throws_ok(
  $$select pg_temp.insert_invalid_strategy_ai_provenance(
      '00000000-0000-4000-9000-000000002676', 'model'
    )$$,
  '23514',
  'Strategy generation AI provenance is invalid.',
  'deferred AI provenance rejects a mismatched model'
);

select throws_ok(
  $$select pg_temp.insert_invalid_strategy_ai_provenance(
      '00000000-0000-4000-9000-000000002677', 'manifest'
    )$$,
  '23514',
  'Strategy generation AI provenance is invalid.',
  'deferred AI provenance rejects a mismatched input manifest'
);

set constraints all deferred;
set local role provena_worker;

create temporary table first_claim on commit drop as
select claim.*
from first_request as requested
cross join lateral private.claim_strategy_generation(
  requested.job_id,
  requested.outbox_event_id,
  'pgtap-strategy-run-1',
  requested.correlation_id,
  '00000000-0000-4000-9000-000000002592',
  120
) as claim;

select results_eq(
  $$select outcome, execution_attempt_number,
      job_id is not null and ai_run_id is not null
    from first_claim$$,
  $$values ('claimed'::text, 1, true)$$,
  'the exact registered delivery receives one fenced execution claim'
);

select is(
  (
    select loaded.outcome
    from first_request as requested
    cross join lateral private.load_strategy_generation_input(
      requested.job_id,
      '00000000-0000-4000-9000-000000009999'
    ) as loaded
  ),
  'claim_lost',
  'sensitive input reload rejects the wrong claim token'
);

create temporary table first_input on commit drop as
select loaded.*
from first_request as requested
cross join lateral private.load_strategy_generation_input(
  requested.job_id,
  '00000000-0000-4000-9000-000000002592'
) as loaded;

select ok(
  (
    select outcome = 'loaded'
      and input_json -> 'strategy' ->> 'mappingContractId'
        = 'crust-person-search-2025-11-01.strategy-filters-v1'
      and input_json -> 'roleBrain' -> 'items' -> 0 ->> 'sourceKey'
        = 'role_source_001'
      and input_json -> 'roleBrain' -> 'items' -> 1 ->> 'sourceKey'
        = 'role_source_002'
      and input_json -> 'roleBrain' -> 'items' -> 1 -> 'coordinates'
        = '{"latitude":43.6532,"longitude":-79.3832}'::jsonb
      and input_json -> 'companyBrain' -> 'items' -> 0 ->> 'sourceKey'
        = 'company_source_001'
      and input_json -> 'companyBrain' -> 'items' -> 0 -> 'coordinates'
        = '{"latitude":43.6532,"longitude":-79.3832}'::jsonb
      and input_json::text !~
        'sourceKey[^}]+00000000-0000-4000-9000-0000000025'
    from first_input
  ),
  'sensitive reload emits deterministic opaque aliases and strict coordinate evidence'
);

select is(
  (
    select heartbeat.outcome
    from first_request as requested
    cross join lateral private.heartbeat_strategy_generation(
      requested.job_id,
      '00000000-0000-4000-9000-000000009999',
      120
    ) as heartbeat
  ),
  'claim_lost',
  'heartbeat rejects a stale execution token'
);

select is(
  (
    select heartbeat.outcome
    from first_request as requested
    cross join lateral private.heartbeat_strategy_generation(
      requested.job_id,
      '00000000-0000-4000-9000-000000002592',
      120
    ) as heartbeat
  ),
  'extended',
  'heartbeat extends the exact live Strategy lease'
);

set local role provena_migrator;

create temporary table generated_output (
  mismatch jsonb not null,
  exact_value jsonb not null,
  mismatch_content_checksum text,
  exact_content_checksum text,
  grounding_checksum text
) on commit drop;

insert into generated_output (mismatch, exact_value)
values (
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'content', pg_catalog.jsonb_build_object(
      'filters', '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"toronto_radius","kind":"radius","field":"person_location","relation":"within","center":{"kind":"coordinates","latitude":43.7,"longitude":-79.3832},"radiusKm":50}]},"hardConstraints":[]}'::jsonb,
      'criteria', '{"schemaVersion":1,"items":[{"id":"typescript_depth","label":"TypeScript depth","description":"Prioritize strong TypeScript experience.","effect":"positive","magnitude":1,"weightLabel":"low","ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb
    ),
    'grounding', pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'entries', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'block', 'filters',
          'itemKey', 'toronto_radius',
          'sources', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'sourceKind', 'company_brain_item',
              'sourceKey', 'company_source_001',
              'contentChecksum', private.strategy_sha256('Toronto centre.')
            )
          )
        ),
        pg_catalog.jsonb_build_object(
          'block', 'criteria',
          'itemKey', 'typescript_depth',
          'sources', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'sourceKind', 'role_brain_item',
              'sourceKey', 'role_source_001',
              'contentChecksum', private.strategy_sha256(
                'TypeScript is required.'
              )
            )
          )
        )
      )
    )
  ),
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'content', pg_catalog.jsonb_build_object(
      'filters', '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"toronto_radius","kind":"radius","field":"person_location","relation":"within","center":{"kind":"coordinates","latitude":43.6532,"longitude":-79.3832},"radiusKm":50}]},"hardConstraints":[]}'::jsonb,
      'criteria', '{"schemaVersion":1,"items":[{"id":"typescript_depth","label":"TypeScript depth","description":"Prioritize strong TypeScript experience.","effect":"positive","magnitude":1,"weightLabel":"low","ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb
    ),
    'grounding', pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'entries', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'block', 'filters',
          'itemKey', 'toronto_radius',
          'sources', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'sourceKind', 'company_brain_item',
              'sourceKey', 'company_source_001',
              'contentChecksum', private.strategy_sha256('Toronto centre.')
            )
          )
        ),
        pg_catalog.jsonb_build_object(
          'block', 'criteria',
          'itemKey', 'typescript_depth',
          'sources', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'sourceKind', 'role_brain_item',
              'sourceKey', 'role_source_001',
              'contentChecksum', private.strategy_sha256(
                'TypeScript is required.'
              )
            )
          )
        )
      )
    )
  )
);

update generated_output
set mismatch_content_checksum = private.strategy_content_checksum(
      mismatch -> 'content' -> 'filters',
      mismatch -> 'content' -> 'criteria'
    ),
  exact_content_checksum = private.strategy_content_checksum(
      exact_value -> 'content' -> 'filters',
      exact_value -> 'content' -> 'criteria'
    ),
  grounding_checksum = private.strategy_grounding_checksum(
    exact_value -> 'grounding'
  );

alter table generated_output
  alter column mismatch_content_checksum set not null,
  alter column exact_content_checksum set not null,
  alter column grounding_checksum set not null;

grant select on generated_output to provena_worker;

set local role provena_worker;

create temporary table invalid_completion on commit drop as
select completed.*
from first_request as requested
cross join first_claim as claimed
cross join generated_output as generated
cross join lateral private.complete_strategy_generation(
  requested.job_id,
  claimed.ai_run_id,
  '00000000-0000-4000-9000-000000002592',
  generated.mismatch,
  generated.mismatch_content_checksum,
  generated.grounding_checksum,
  12,
  24,
  'reported',
  'pgtap-response-mismatch'
) as completed;

select results_eq(
  $$select outcome, version_id, filter_count, criterion_count, source_count
    from invalid_completion$$,
  $$values ('invalid_content'::text, null::uuid, 0, 0, 0)$$,
  'completion rejects a coordinate not matched by its same-leaf Brain source'
);

set local role provena_migrator;

select results_eq(
  $$select status::text, error_code,
      (select pg_catalog.count(*)::integer from app.strategy_versions
        where strategy_id = requested.strategy_id)
    from app.job_runs as job_row cross join first_request as requested
    where job_row.id = requested.job_id$$,
  $$values ('failed'::text, 'strategy_sources_invalid'::text, 0)$$,
  'invalid coordinate evidence persists a safe terminal failure and no version'
);

set local role provena_web;

select results_eq(
  $$select workspace_json -> 'latestGeneration' ->> 'status',
      (workspace_json -> 'latestGeneration' ->> 'retryEligible')::boolean,
      (workspace_json ->> 'generationEligible')::boolean
    from private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531'
    )$$,
  $$values ('failed'::text, true, false)$$,
  'the failed exact generation is visible only through the explicit retry path'
);

select is(
  (
    select outcome from private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002593',
      '00000000-0000-4000-9000-000000002594'
    )
  ),
  'retry_required',
  'same-input terminal work cannot be bypassed with a fresh initial request'
);

set local role provena_migrator;

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  '00000000-0000-4000-9000-000000002678',
  version_row.role_brain_id,
  2,
  'human_edit',
  1,
  pg_catalog.repeat('e', 64),
  version_row.section_coverage_json,
  '00000000-0000-4000-9000-000000002511'
from app.role_brain_versions as version_row
where version_row.id = '00000000-0000-4000-9000-000000002551';

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id, causation_id,
  status, published_at
)
select
  '00000000-0000-4000-9000-000000002679',
  'strategy',
  detail.strategy_id,
  'provena/strategy.generate.requested.v1',
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'recordId', '00000000-0000-4000-9000-000000002680'::uuid,
    'outboxEventId', '00000000-0000-4000-9000-000000002679'::uuid,
    'companyId', detail.company_id,
    'roleId', detail.role_id,
    'candidacyId', null,
    'correlationId', '00000000-0000-4000-9000-000000002681'::uuid,
    'causationId', null
  ),
  1,
  'strategy:generation:00000000-0000-4000-9000-000000002680:initial',
  '00000000-0000-4000-9000-000000002681',
  null,
  'succeeded',
  pg_catalog.transaction_timestamp()
from first_request as requested
join app.strategy_generation_jobs as detail
  on detail.job_run_id = requested.job_id;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id,
  trigger_kind, workflow_outbox_event_id
)
select
  '00000000-0000-4000-9000-000000002680',
  'generate-strategy-v1',
  'bulk',
  'strategy',
  detail.strategy_id,
  'pending',
  1,
  '00000000-0000-4000-9000-000000002680',
  pg_catalog.jsonb_build_object(
    'companyId', detail.company_id,
    'roleId', detail.role_id,
    'strategyId', detail.strategy_id
  ),
  '00000000-0000-4000-9000-000000002681',
  'strategy_initial',
  '00000000-0000-4000-9000-000000002679'
from first_request as requested
join app.strategy_generation_jobs as detail
  on detail.job_run_id = requested.job_id;

insert into app.strategy_generation_jobs (
  job_run_id, strategy_id, role_id, company_id,
  base_strategy_version_id, base_snapshot_checksum,
  base_strategy_lock_version, role_brain_id, role_brain_version_id,
  role_brain_content_checksum, role_brain_lock_version,
  company_brain_id, company_brain_version_id,
  company_brain_content_checksum, company_brain_lock_version,
  requester_member_id, prompt_version_id, prompt_schema_hash,
  submission_policy_id, initial_outbox_event_id, predecessor_job_run_id,
  coverage_checksum, input_manifest_checksum
)
select
  '00000000-0000-4000-9000-000000002680',
  detail.strategy_id,
  detail.role_id,
  detail.company_id,
  detail.base_strategy_version_id,
  detail.base_snapshot_checksum,
  detail.base_strategy_lock_version,
  detail.role_brain_id,
  '00000000-0000-4000-9000-000000002678',
  pg_catalog.repeat('e', 64),
  detail.role_brain_lock_version,
  detail.company_brain_id,
  detail.company_brain_version_id,
  detail.company_brain_content_checksum,
  detail.company_brain_lock_version,
  detail.requester_member_id,
  detail.prompt_version_id,
  detail.prompt_schema_hash,
  detail.submission_policy_id,
  '00000000-0000-4000-9000-000000002679',
  null,
  detail.coverage_checksum,
  detail.input_manifest_checksum
from first_request as requested
join app.strategy_generation_jobs as detail
  on detail.job_run_id = requested.job_id;

set constraints all immediate;
set constraints all deferred;
set local role provena_web;

select is(
  (
    select outcome from private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      (select job_id from first_request),
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      null,
      0,
      '00000000-0000-4000-9000-000000002682',
      '00000000-0000-4000-9000-000000002683'
    )
  ),
  'already_active',
  'retry returns a controlled result while different-input work is active'
);

set local role provena_migrator;

update app.job_runs
set status = 'cancelled',
  completed_at = pg_catalog.clock_timestamp(),
  error_code = 'stale_input'
where id = '00000000-0000-4000-9000-000000002680';

set local role provena_web;

create temporary table retry_request on commit drop as
select * from private.retry_strategy_generation(
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  '00000000-0000-4000-9000-000000002531',
  (select job_id from first_request),
  '00000000-0000-4000-9000-000000002551',
  '00000000-0000-4000-9000-000000002552',
  null,
  null,
  0,
  '00000000-0000-4000-9000-000000002595',
  '00000000-0000-4000-9000-000000002596'
);

grant select on retry_request to provena_migrator, provena_worker;

select results_eq(
  $$select outcome, attempt_number, replayed,
      job_id is not null and outbox_event_id is not null
    from retry_request$$,
  $$values ('created'::text, 2, false, true)$$,
  'an exact latest terminal predecessor creates one bounded successor'
);

select results_eq(
  $$select replay.outcome, replay.job_id = original.job_id, replay.replayed
    from private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      (select job_id from first_request),
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      null,
      null,
      0,
      '00000000-0000-4000-9000-000000002595',
      '00000000-0000-4000-9000-000000002596'
    ) as replay cross join retry_request as original$$,
  $$values ('replayed'::text, true, true)$$,
  'the exact retry request replays its successor'
);

set local role provena_migrator;

select is(
  (select submission_count from app.strategy_ai_submission_buckets
    where member_id = '00000000-0000-4000-9000-000000002511'
      and role_id = '00000000-0000-4000-9000-000000002531'),
  2,
  'the explicit successor consumes one additional daily submission'
);

set local role provena_worker;

create temporary table retry_dispatch on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-dispatcher',
  '00000000-0000-4000-9000-000000002597',
  array['provena/strategy.generate.requested.v1']::text[]
);

select is(
  (
    select published.outcome
    from retry_request as requested
    cross join lateral private.mark_outbox_published(
      requested.outbox_event_id,
      '00000000-0000-4000-9000-000000002597',
      requested.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the successor event is durably published before execution'
);

select is(
  (
    select registration.outcome
    from retry_request as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-strategy-run-2',
      requested.correlation_id
    ) as registration
  ),
  'registered',
  'the successor registers an independent exact workflow run'
);

set local role provena_migrator;
update app.ai_prompt_versions
set retired_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002581';

set local role provena_worker;
savepoint retired_generation_claim;
select claim.outcome as retired_generation_claim_outcome
from retry_request as requested
cross join lateral private.claim_strategy_generation(
  requested.job_id,
  requested.outbox_event_id,
  'pgtap-strategy-run-2',
  requested.correlation_id,
  '00000000-0000-4000-9000-000000002659',
  120
) as claim
\gset
rollback to savepoint retired_generation_claim;

select is(
  :'retired_generation_claim_outcome'::text,
  'prompt_retired',
  'an unclaimed generation job fails closed after its pinned prompt retires'
);

set local role provena_migrator;
alter table app.ai_prompt_versions
  disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions
set retired_at=null
where id='00000000-0000-4000-9000-000000002581';
alter table app.ai_prompt_versions
  enable trigger ai_prompt_versions_immutable;

set local role provena_worker;

create temporary table retry_claim on commit drop as
select claim.*
from retry_request as requested
cross join lateral private.claim_strategy_generation(
  requested.job_id,
  requested.outbox_event_id,
  'pgtap-strategy-run-2',
  requested.correlation_id,
  '00000000-0000-4000-9000-000000002598',
  120
) as claim;

select results_eq(
  $$select outcome, execution_attempt_number from retry_claim$$,
  $$values ('claimed'::text, 1)$$,
  'a Member retry starts a fresh bounded provider execution lineage'
);

set local role provena_migrator;
update app.ai_prompt_versions
set retired_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002581';

set local role provena_worker;

create temporary table successful_completion on commit drop as
select completed.*
from retry_request as requested
cross join retry_claim as claimed
cross join generated_output as generated
cross join lateral private.complete_strategy_generation(
  requested.job_id,
  claimed.ai_run_id,
  '00000000-0000-4000-9000-000000002598',
  generated.exact_value,
  generated.exact_content_checksum,
  generated.grounding_checksum,
  13,
  25,
  'reported',
  'pgtap-response-success'
) as completed;

grant select on successful_completion to provena_migrator, provena_web;

select results_eq(
  $$select outcome, version_number, filter_count, criterion_count, source_count,
      version_id is not null from successful_completion$$,
  $$values ('created'::text, 1, 1, 1, 2, true)$$,
  'an exact claimed generation settles after its pinned prompt retires mid-flight'
);

set local role provena_migrator;
alter table app.ai_prompt_versions
  disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions
set retired_at=null
where id='00000000-0000-4000-9000-000000002581';
alter table app.ai_prompt_versions
  enable trigger ai_prompt_versions_immutable;

set constraints all immediate;
set constraints all deferred;

set local role provena_migrator;

select ok(
  exists (
    select 1
    from successful_completion as completed
    join app.strategy_versions as version_row on version_row.id = completed.version_id
    join app.strategies as strategy_row
      on strategy_row.current_version_id = version_row.id
    where version_row.schema_version = 2
      and version_row.creation_channel = 'brain_generation'
      and version_row.initiated_by_member_id
        = '00000000-0000-4000-9000-000000002511'
      and strategy_row.latest_approved_version_id is null
      and strategy_row.lock_version = 1
      and (select pg_catalog.count(*) from app.strategy_feedback_reviews) = 0
  ),
  'success advances only the current pointer and creates no approval or Feedback'
);

select lives_ok(
  $$insert into app.strategy_approvals (
      id, strategy_version_id, approval_schema_version,
      strategy_id, role_id, company_id, strategy_content_checksum,
      approved_by_member_id, approved_at
    )
    select
      '00000000-0000-4000-9000-000000002671',
      version_row.id,
      2,
      version_row.strategy_id,
      version_row.role_id,
      version_row.company_id,
      version_row.content_checksum,
      '00000000-0000-4000-9000-000000002511',
      pg_catalog.clock_timestamp()
    from successful_completion as completed
    join app.strategy_versions as version_row
      on version_row.id = completed.version_id$$,
  'an explicit schema-v2 approval accepts exact copied provenance'
);

select throws_ok(
  $$insert into app.strategy_approvals (
      id, strategy_version_id, approval_schema_version,
      strategy_id, role_id, company_id, strategy_content_checksum,
      approved_by_member_id, approved_at
    )
    select
      '00000000-0000-4000-9000-000000002672',
      version_row.id,
      2,
      version_row.strategy_id,
      version_row.role_id,
      version_row.company_id,
      pg_catalog.repeat('f', 64),
      '00000000-0000-4000-9000-000000002511',
      pg_catalog.clock_timestamp()
    from successful_completion as completed
    join app.strategy_versions as version_row
      on version_row.id = completed.version_id$$,
  '23514',
  'Schema-v2 Strategy approval provenance is invalid.',
  'schema-v2 approvals reject a copied provenance mismatch'
);

select ok(
  exists (
    select 1
    from successful_completion as completed
    join app.strategy_content_sources as source_row
      on source_row.strategy_version_id = completed.version_id
    where source_row.block_kind = 'filter'
      and source_row.item_key = 'toronto_radius'
      and source_row.company_brain_item_id
        = '00000000-0000-4000-9000-000000002563'
  ),
  'same-leaf coordinate grounding resolves back to the exact pinned Brain item'
);

select results_eq(
  $$select source_row.ordinal, source_row.source_type,
      source_row.source_id = case source_row.ordinal
        when 0 then '00000000-0000-4000-9000-000000002551'::uuid
        else '00000000-0000-4000-9000-000000002552'::uuid
      end
    from successful_completion as completed
    join app.strategy_versions as version_row
      on version_row.id = completed.version_id
    join app.ai_run_sources as source_row
      on source_row.ai_run_id = version_row.ai_run_id
    order by source_row.ordinal$$,
  $$values
      (0, 'role_brain_version'::text, true),
      (1, 'company_brain_version'::text, true)$$,
  'generated provenance keeps exactly the ordered Role and Company inputs'
);

set constraints app.strategy_ai_run_sources_provenance_valid immediate;

select throws_ok(
  $third_strategy_ai_source$
    insert into app.ai_run_sources (
      ai_run_id, ordinal, source_type, source_id,
      content_checksum, source_label
    )
    select version_row.ai_run_id, 2, 'role_brain_version',
      '00000000-0000-4000-9000-000000002551',
      pg_catalog.repeat('a', 64), 'extra_role_brain'
    from successful_completion as completed
    join app.strategy_versions as version_row
      on version_row.id = completed.version_id
  $third_strategy_ai_source$,
  '23514',
  'Strategy generation AI provenance is invalid.',
  'deferred provenance rejects any third Strategy AI input source'
);

set constraints all deferred;

select throws_ok(
  $immutable_strategy_ai_source$
    update app.ai_run_sources as source_row
    set source_label = 'tampered'
    from successful_completion as completed
    join app.strategy_versions as version_row
      on version_row.id = completed.version_id
    where source_row.ai_run_id = version_row.ai_run_id
      and source_row.ordinal = 0
  $immutable_strategy_ai_source$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'Strategy generation AI input provenance cannot be rewritten'
);

set local role provena_worker;

select results_eq(
  $$select replay.outcome, replay.version_id = created.version_id,
      replay.filter_count, replay.criterion_count, replay.source_count
    from retry_request as requested
    cross join retry_claim as claimed
    cross join generated_output as generated
    cross join successful_completion as created
    cross join lateral private.complete_strategy_generation(
      requested.job_id,
      claimed.ai_run_id,
      '00000000-0000-4000-9000-000000002598',
      generated.exact_value,
      generated.exact_content_checksum,
      generated.grounding_checksum,
      13,
      25,
      'reported',
      'pgtap-response-success'
    ) as replay$$,
  $$values ('replayed'::text, true, 1, 1, 2)$$,
  'late exact completion replay returns the existing Strategy version'
);

set local role provena_web;

select results_eq(
  $$select outcome, workspace_json ->> 'state',
      (workspace_json ->> 'generationEligible')::boolean,
      workspace_json -> 'latestGeneration' ->> 'status',
      workspace_json -> 'currentVersion' ->> 'snapshotChecksum'
        = workspace_json -> 'currentVersion' ->> 'contentChecksum'
    from private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531'
    )$$,
  $$values ('ready'::text, 'generated_unreviewed'::text, false,
    'succeeded'::text, true)$$,
  'the generated current workspace is truthful and not generation-eligible'
);

select is(
  (
    select outcome from private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      '00000000-0000-4000-9000-000000002531',
      '00000000-0000-4000-9000-000000002551',
      '00000000-0000-4000-9000-000000002552',
      (select version_id from successful_completion),
      1,
      '00000000-0000-4000-9000-000000002599',
      '00000000-0000-4000-9000-000000002600'
    )
  ),
  'strategy_current',
  'an exact current schema-v2 Strategy cannot be regenerated redundantly'
);

set local role provena_worker;

select is(
  (
    select dead_letter.outcome
    from retry_request as requested
    cross join lateral private.dead_letter_strategy_generation(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-superseded-run',
      requested.correlation_id
    ) as dead_letter
  ),
  'claim_lost',
  'terminal dead-letter replay still fences a superseded handler run'
);

select is(
  (
    select dead_letter.outcome
    from retry_request as requested
    cross join lateral private.dead_letter_strategy_generation(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-strategy-run-2',
      requested.correlation_id
    ) as dead_letter
  ),
  'replayed',
  'only the exact terminal handler replay converges idempotently'
);

set local role provena_migrator;

select throws_ok(
  $immutable_strategy_version$
    update app.strategy_versions
    set filters_display_text = 'tampered'
    where id = (select version_id from successful_completion)
  $immutable_strategy_version$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'persisted Strategy content is immutable'
);

select throws_ok(
  $immutable_strategy_source$
    update app.strategy_content_sources
    set content_checksum = pg_catalog.repeat('f', 64)
    where strategy_version_id = (select version_id from successful_completion)
  $immutable_strategy_source$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'persisted Strategy source provenance is immutable'
);

set local role provena_web;

create temporary table protected_role_create on commit drop as
select * from private.create_role_draft(
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  '00000000-0000-4000-9000-000000002521',
  'Second Strategy Role',
  null,
  null,
  null,
  null,
  3::smallint,
  '00000000-0000-4000-9000-000000002601',
  '00000000-0000-4000-9000-000000002602'
);

grant select on protected_role_create to provena_migrator;

set local role provena_migrator;

select ok(
  exists (
    select 1
    from protected_role_create as created
    join app.strategies as strategy_row on strategy_row.role_id = created.role_id
    where created.outcome = 'created'
      and strategy_row.company_id = created.company_id
  ),
  'the existing-Company Role command returns with its scoped Strategy root'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  '00000000-0000-4000-9000-000000002603',
  created.role_brain_id,
  1,
  'human_edit',
  1,
  pg_catalog.repeat('d', 64),
  '{
    "must_have":"covered",
    "nice_to_have":"not_covered",
    "anti_pattern":"not_covered",
    "target_company":"not_covered",
    "target_background":"not_covered",
    "salary_band":"not_covered",
    "location_rule":"not_covered",
    "seniority":"not_covered",
    "selling_point":"not_covered"
  }'::jsonb,
  '00000000-0000-4000-9000-000000002511'
from protected_role_create as created;

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind, created_by_member_id, evidence_exemption_reason
) values (
  '00000000-0000-4000-9000-000000002604',
  '00000000-0000-4000-9000-000000002603',
  'must_have:recovery',
  'must_have',
  'Recovery-safe systems are required.',
  0,
  'human_authored',
  '00000000-0000-4000-9000-000000002511',
  'Synthetic pgTAP fact.'
);

update app.role_brains as brain_row
set current_version_id = '00000000-0000-4000-9000-000000002603'
from protected_role_create as created
where brain_row.id = created.role_brain_id;

set local role provena_web;

select results_eq(
  $$select workspace.outcome,
      workspace.workspace_json ->> 'state',
      workspace.workspace_json ->> 'unavailableReason',
      pg_catalog.jsonb_typeof(
        workspace.workspace_json -> 'generationEligible'
      ),
      (workspace.workspace_json ->> 'generationEligible')::boolean
    from protected_role_create as created
    cross join lateral private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id
    ) as workspace$$,
  $$values (
    'unavailable'::text,
    'unavailable'::text,
    'role_brain_not_approved'::text,
    'boolean'::text,
    false
  )$$,
  'an unapproved current Role Brain emits strict false generation eligibility'
);

select is(
  (
    select approval.outcome
    from protected_role_create as created
    cross join lateral private.approve_role_brain(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id,
      0,
      '00000000-0000-4000-9000-000000002603',
      '00000000-0000-4000-9000-000000002605'
    ) as approval
  ),
  'approved',
  'the recovery fixture uses an exact approved Role Brain'
);

create temporary table recovery_request on commit drop as
select requested.*
from protected_role_create as created
cross join lateral private.request_strategy_generation(
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  created.role_id,
  '00000000-0000-4000-9000-000000002603',
  '00000000-0000-4000-9000-000000002552',
  null,
  0,
  '00000000-0000-4000-9000-000000002606',
  '00000000-0000-4000-9000-000000002607'
) as requested;

grant select on recovery_request to provena_migrator, provena_worker;

select is(
  (select outcome from recovery_request),
  'created',
  'the recovery fixture starts with durable generation intent'
);

set local role provena_worker;

create temporary table recovery_dispatch_one on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-recovery',
  '00000000-0000-4000-9000-000000002608',
  array['provena/strategy.generate.requested.v1']::text[]
);

select is(
  (
    select published.outcome
    from recovery_request as requested
    cross join lateral private.mark_outbox_published(
      requested.outbox_event_id,
      '00000000-0000-4000-9000-000000002608',
      requested.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the preclaim recovery fixture publishes its initial event'
);

set local role provena_migrator;

update app.outbox_events as event_row
set published_at = pg_catalog.transaction_timestamp() - interval '11 minutes'
from recovery_request as requested
where event_row.id = requested.outbox_event_id;

set local role provena_worker;

create temporary table preclaim_recovery on commit drop as
select * from private.recover_strategy_work(25);

grant select on preclaim_recovery to provena_migrator, provena_web;

select results_eq(
  $$select recovered.job_id = requested.job_id,
      recovered.outbox_event_id is not null, recovered.outcome
    from preclaim_recovery as recovered
    cross join recovery_request as requested$$,
  $$values (true, true, 'requeued_preclaim'::text)$$,
  'recovery republishes an old published event exactly once before claim'
);

set local role provena_web;

select results_eq(
  $$select workspace_json ->> 'state',
      workspace_json -> 'latestGeneration' ->> 'errorCode'
    from protected_role_create as created
    cross join lateral private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id
    ) as workspace$$,
  $$values ('retrying'::text, 'workflow_start_delayed'::text)$$,
  'preclaim recovery is visible as retrying rather than fresh queued work'
);

set local role provena_worker;

create temporary table recovery_dispatch_two on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-recovery',
  '00000000-0000-4000-9000-000000002609',
  array['provena/strategy.generate.requested.v1']::text[]
);

select is(
  (
    select published.outcome
    from preclaim_recovery as recovered
    cross join lateral private.mark_outbox_published(
      recovered.outbox_event_id,
      '00000000-0000-4000-9000-000000002609',
      recovered.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the one-shot replacement event can be published normally'
);

set local role provena_migrator;

update app.outbox_events as event_row
set published_at = pg_catalog.transaction_timestamp() - interval '11 minutes'
from preclaim_recovery as recovered
where event_row.id = recovered.outbox_event_id;

set local role provena_worker;

create temporary table exhausted_preclaim on commit drop as
select * from private.recover_strategy_work(25);

grant select on exhausted_preclaim to provena_migrator, provena_web;

select results_eq(
  $$select recovered.job_id = requested.job_id,
      recovered.outbox_event_id, recovered.outcome
    from exhausted_preclaim as recovered
    cross join recovery_request as requested$$,
  $$values (true, null::uuid, 'dead_lettered'::text)$$,
  'a second missing workflow start dead-letters without republishing'
);

set local role provena_migrator;

select results_eq(
  $$select job_row.status::text, job_row.error_code,
      job_row.preclaim_recovery_count,
      (select pg_catalog.count(*)::integer
        from app.operator_tasks as task_row
        where task_row.dedupe_key = 'strategy_job:' || job_row.id::text)
    from app.job_runs as job_row
    cross join recovery_request as requested
    where job_row.id = requested.job_id$$,
  $$values ('dead_lettered'::text, 'workflow_start_unavailable'::text, 1, 1)$$,
  'preclaim exhaustion persists one terminal job and one deduplicated task'
);

set local role provena_web;

create temporary table recovery_retry on commit drop as
select retried.*
from protected_role_create as created
cross join recovery_request as predecessor
cross join lateral private.retry_strategy_generation(
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  created.role_id,
  predecessor.job_id,
  '00000000-0000-4000-9000-000000002603',
  '00000000-0000-4000-9000-000000002552',
  null,
  null,
  0,
  '00000000-0000-4000-9000-000000002610',
  '00000000-0000-4000-9000-000000002611'
) as retried;

grant select on recovery_retry to provena_migrator, provena_worker;

select results_eq(
  $$select outcome, attempt_number from recovery_retry$$,
  $$values ('created'::text, 2)$$,
  'preclaim terminal work has one explicit business successor'
);

set local role provena_worker;

create temporary table recovery_retry_dispatch on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-recovery',
  '00000000-0000-4000-9000-000000002612',
  array['provena/strategy.generate.requested.v1']::text[]
);

select is(
  (
    select published.outcome
    from recovery_retry as requested
    cross join lateral private.mark_outbox_published(
      requested.outbox_event_id,
      '00000000-0000-4000-9000-000000002612',
      requested.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the recovery successor outbox event publishes'
);

select is(
  (
    select registered.outcome
    from recovery_retry as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-expiring-run',
      requested.correlation_id
    ) as registered
  ),
  'registered',
  'the recovery successor registers before its lease expires'
);

create temporary table expiring_claim on commit drop as
select claimed.*
from recovery_retry as requested
cross join lateral private.claim_strategy_generation(
  requested.job_id,
  requested.outbox_event_id,
  'pgtap-expiring-run',
  requested.correlation_id,
  '00000000-0000-4000-9000-000000002613',
  120
) as claimed;

grant select on expiring_claim to provena_migrator;

set local role provena_migrator;

update app.job_runs as job_row
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
from recovery_retry as requested
where job_row.id = requested.job_id;

set local role provena_worker;

create temporary table expired_recovery on commit drop as
select * from private.recover_strategy_work(25);

grant select on expired_recovery to provena_migrator, provena_web;

select results_eq(
  $$select recovered.job_id = requested.job_id,
      recovered.outbox_event_id is not null, recovered.outcome
    from expired_recovery as recovered
    cross join recovery_retry as requested$$,
  $$values (true, true, 'requeued_expired'::text)$$,
  'an expired live lease receives a per-execution replacement event'
);

set local role provena_migrator;

select ok(
  exists (
    select 1
    from expired_recovery as recovered
    join app.outbox_events as replacement
      on replacement.id = recovered.outbox_event_id
    join recovery_retry as requested on requested.job_id = recovered.job_id
    join app.outbox_events as prior
      on prior.id = requested.outbox_event_id
    join app.ai_runs as run_row
      on run_row.job_run_id = requested.job_id
      and run_row.execution_attempt_number = 1
    where replacement.causation_id = prior.id
      and replacement.status = 'pending'
      and run_row.status = 'cancelled'
      and run_row.error_code = 'claim_lease_expired'
  ),
  'lease recovery cancels only the expired AI run and preserves causation'
);

set local role provena_worker;

create temporary table expired_dispatch on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-recovery',
  '00000000-0000-4000-9000-000000002614',
  array['provena/strategy.generate.requested.v1']::text[]
);

select is(
  (
    select published.outcome
    from expired_recovery as recovered
    cross join lateral private.mark_outbox_published(
      recovered.outbox_event_id,
      '00000000-0000-4000-9000-000000002614',
      recovered.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the expired-lease replacement event publishes'
);

select is(
  (
    select registered.outcome
    from recovery_retry as requested
    cross join expired_recovery as recovered
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      recovered.outbox_event_id,
      'pgtap-recovered-run',
      requested.correlation_id
    ) as registered
  ),
  'registered',
  'lease recovery requires a new exact workflow run registration'
);

create temporary table recovered_claim on commit drop as
select claimed.*
from recovery_retry as requested
cross join expired_recovery as recovered
cross join lateral private.claim_strategy_generation(
  requested.job_id,
  recovered.outbox_event_id,
  'pgtap-recovered-run',
  requested.correlation_id,
  '00000000-0000-4000-9000-000000002615',
  120
) as claimed;

select is(
  (select execution_attempt_number from recovered_claim),
  2,
  'the replacement delivery increments rather than duplicates execution evidence'
);

select is(
  (
    select failed.outcome
    from recovery_retry as requested
    cross join recovered_claim as claimed
    cross join lateral private.fail_strategy_generation(
      requested.job_id,
      claimed.ai_run_id,
      '00000000-0000-4000-9000-000000002615',
      'provider_timeout',
      true,
      0,
      0,
      'unknown',
      null
    ) as failed
  ),
  'retry_scheduled',
  'a retryable provider failure returns the bound job to pending'
);

select is(
  (
    select dead_letter.outcome
    from recovery_retry as requested
    cross join expired_recovery as recovered
    cross join lateral private.dead_letter_strategy_generation(
      requested.job_id,
      recovered.outbox_event_id,
      'pgtap-recovered-run',
      requested.correlation_id
    ) as dead_letter
  ),
  'finalized',
  'the verified terminal handler can dead-letter bound pending work'
);

set local role provena_web;

create temporary table final_business_retry on commit drop as
select retried.*
from protected_role_create as created
cross join recovery_retry as predecessor
cross join lateral private.retry_strategy_generation(
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  created.role_id,
  predecessor.job_id,
  '00000000-0000-4000-9000-000000002603',
  '00000000-0000-4000-9000-000000002552',
  null,
  null,
  0,
  '00000000-0000-4000-9000-000000002616',
  '00000000-0000-4000-9000-000000002617'
) as retried;

grant select on final_business_retry to provena_migrator, provena_worker;

select results_eq(
  $$select outcome, attempt_number from final_business_retry$$,
  $$values ('created'::text, 3)$$,
  'business retry lineage is bounded to a third attempt'
);

set local role provena_worker;

create temporary table final_retry_dispatch on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-recovery',
  '00000000-0000-4000-9000-000000002618',
  array['provena/strategy.generate.requested.v1']::text[]
);

select is(
  (
    select published.outcome
    from final_business_retry as requested
    cross join lateral private.mark_outbox_published(
      requested.outbox_event_id,
      '00000000-0000-4000-9000-000000002618',
      requested.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the final business attempt publishes once'
);

select is(
  (
    select registered.outcome
    from final_business_retry as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-max-six-run',
      requested.correlation_id
    ) as registered
  ),
  'registered',
  'the final business attempt registers one workflow run'
);

do $max_six_execution_fixture$
declare
  requested record;
  claimed record;
  failed record;
  execution_token uuid;
  execution_number integer;
begin
  select * into requested from final_business_retry;
  for execution_number in 1..5 loop
    execution_token := pg_catalog.gen_random_uuid();
    select * into claimed from private.claim_strategy_generation(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-max-six-run',
      requested.correlation_id,
      execution_token,
      120
    );
    if claimed.outcome <> 'claimed'
      or claimed.execution_attempt_number <> execution_number then
      raise exception 'unexpected max-six claim % at %',
        claimed.outcome, execution_number;
    end if;
    select * into failed from private.fail_strategy_generation(
      requested.job_id,
      claimed.ai_run_id,
      execution_token,
      'provider_timeout',
      true,
      0,
      0,
      'unknown',
      null
    );
    if failed.outcome <> 'retry_scheduled' then
      raise exception 'unexpected max-six failure % at %',
        failed.outcome, execution_number;
    end if;
  end loop;
  execution_token := pg_catalog.gen_random_uuid();
  select * into claimed from private.claim_strategy_generation(
    requested.job_id,
    requested.outbox_event_id,
    'pgtap-max-six-run',
    requested.correlation_id,
    execution_token,
    120
  );
  if claimed.outcome <> 'claimed'
    or claimed.execution_attempt_number <> 6 then
    raise exception 'unexpected sixth execution claim %/%',
      claimed.outcome, claimed.execution_attempt_number;
  end if;
end
$max_six_execution_fixture$;

set local role provena_migrator;

select is(
  (
    select job_row.execution_attempt_count
    from app.job_runs as job_row
    cross join final_business_retry as requested
    where job_row.id = requested.job_id and job_row.status = 'processing'
  ),
  6,
  'automatic execution evidence is bounded at the sixth live attempt'
);

update app.job_runs as job_row
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
from final_business_retry as requested
where job_row.id = requested.job_id;

set local role provena_worker;

create temporary table max_six_recovery on commit drop as
select * from private.recover_strategy_work(25);

grant select on max_six_recovery to provena_migrator;

select results_eq(
  $$select recovered.job_id = requested.job_id,
      recovered.outbox_event_id, recovered.outcome
    from max_six_recovery as recovered
    cross join final_business_retry as requested$$,
  $$values (true, null::uuid, 'dead_lettered'::text)$$,
  'recovery dead-letters an expired sixth execution without republishing'
);

set local role provena_migrator;

select results_eq(
  $$select job_row.status::text, job_row.error_code,
      (select pg_catalog.count(*)::integer from app.ai_runs as run_row
        where run_row.job_run_id = job_row.id),
      (select pg_catalog.count(*)::integer from app.operator_tasks as task_row
        where task_row.dedupe_key = 'strategy_job:' || job_row.id::text)
    from app.job_runs as job_row
    cross join final_business_retry as requested
    where job_row.id = requested.job_id$$,
  $$values ('dead_lettered'::text, 'automatic_retries_exhausted'::text, 6, 1)$$,
  'max-six recovery preserves six AI attempts and one operator task'
);

create temporary table recovered_job_pointer on commit drop as
select requested.job_id, job_row.workflow_outbox_event_id
from recovery_request as requested
join app.job_runs as job_row on job_row.id = requested.job_id;

grant select on recovered_job_pointer to provena_web;

set local role provena_web;

select is(
  (
    select retried.outcome
    from protected_role_create as created
    cross join final_business_retry as predecessor
    cross join lateral private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id,
      predecessor.job_id,
      '00000000-0000-4000-9000-000000002603',
      '00000000-0000-4000-9000-000000002552',
      null,
      null,
      0,
      '00000000-0000-4000-9000-000000002619',
      '00000000-0000-4000-9000-000000002620'
    ) as retried
  ),
  'retry_exhausted',
  'a fourth business attempt is rejected without durable intent'
);

set local role provena_migrator;

select ok(
  not private.strategy_filters_v1_is_valid(
    '{
      "schemaVersion":1,
      "root":{"id":"root","kind":"all","children":[
        {"id":"title","kind":"set","field":"current_title","polarity":"include","values":["SDR"]},
        {"id":"headcount","kind":"integer_bound","field":"current_company_headcount","comparison":"lt","value":500}
      ]},
      "hardConstraints":[]
    }'::jsonb
  ),
  'SQL rejects an all-group that splits one employment scope across branches'
);

select ok(
  not private.strategy_filters_v1_is_valid(
    '{
      "schemaVersion":1,
      "root":{"id":"root","kind":"all","children":[
        {"id":"current_group","kind":"same_employment","scope":"current","predicate":{"id":"current_predicate","kind":"all","children":[
          {"id":"root_title","kind":"set","field":"current_title","polarity":"include","values":["SDR"]},
          {"id":"root_company","kind":"set","field":"current_company_name","polarity":"include","values":["Acme"]}
        ]}}
      ]},
      "hardConstraints":[
        {"id":"current_hard","kind":"same_employment_hard","scope":"current","predicate":{"id":"hard_predicate","kind":"all","children":[
          {"id":"hard_title","kind":"set","field":"current_title","polarity":"include","values":["BDR"]}
        ]},"hardLeafIds":["hard_title"]}
      ]
    }'::jsonb
  ),
  'SQL rejects a correlated hard scope already represented in the root'
);

select ok(
  not private.strategy_filters_v1_is_valid(
    (
      select pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'root', pg_catalog.jsonb_build_object(
          'id', 'root', 'kind', 'all', 'children', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'id', 'headline', 'kind', 'text', 'field', 'headline',
              'match', 'phrase', 'polarity', 'include', 'value', 'Revenue'
            )
          )
        ),
        'hardConstraints', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'id', 'current_hard', 'kind', 'same_employment_hard',
            'scope', 'current', 'hardLeafIds', '["employment_01"]'::jsonb,
            'predicate', pg_catalog.jsonb_build_object(
              'id', 'hard_predicate', 'kind', 'all',
              'children', pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object(
                  'id', 'left_group', 'kind', 'all', 'children', (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'id', 'employment_' || pg_catalog.lpad(value::text, 2, '0'),
                        'kind', 'set', 'field', 'current_title',
                        'polarity', 'include', 'values', '["SDR"]'::jsonb
                      ) order by value
                    ) from pg_catalog.generate_series(1, 11) value
                  )
                ),
                pg_catalog.jsonb_build_object(
                  'id', 'right_group', 'kind', 'all', 'children', (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'id', 'employment_' || pg_catalog.lpad(value::text, 2, '0'),
                        'kind', 'set', 'field', 'current_title',
                        'polarity', 'include', 'values', '["SDR"]'::jsonb
                      ) order by value
                    ) from pg_catalog.generate_series(12, 22) value
                  )
                )
              )
            )
          )
        )
      )
    )
  ),
  'SQL bounds each correlated hard predicate to twenty total leaves'
);

select ok(
  not private.strategy_filters_v1_is_valid(
    '{
      "schemaVersion":1,
      "root":{"id":"root","kind":"all","children":[{"id":"headline","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Revenue"}]},
      "hardConstraints":[{"id":"hard","kind":"same_employment_hard","scope":"current","predicate":{"id":"predicate","kind":"all","children":[
        {"id":"a_leaf","kind":"set","field":"current_title","polarity":"include","values":["AE"]},
        {"id":"b_leaf","kind":"set","field":"current_company_name","polarity":"include","values":["Acme"]}
      ]},"hardLeafIds":["b_leaf","a_leaf"]}]
    }'::jsonb
  ),
  'SQL requires correlated hard leaf IDs in canonical byte order'
);

select ok(
  not private.strategy_criteria_v1_is_valid(
    '{"schemaVersion":1,"items":[
      {"id":"positive","label":"Revenue","description":"Prefer revenue experience.","effect":"positive","magnitude":1,"weightLabel":"low","hardConstraintFilterIds":[],"ordinal":0},
      {"id":"exclude","label":"Excluded","description":"Exclude conflicts.","effect":"hard_exclude","magnitude":null,"weightLabel":null,"hardConstraintFilterIds":["b_hard","a_hard"],"ordinal":1}
    ]}'::jsonb,
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"headline","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Revenue"}]},"hardConstraints":[
      {"id":"a_hard","kind":"set","field":"person_country","polarity":"exclude","values":["Canada"]},
      {"id":"b_hard","kind":"set","field":"person_city","polarity":"exclude","values":["Toronto"]}
    ]}'::jsonb
  ),
  'SQL requires criterion hard references in canonical byte order'
);

select ok(
  not private.strategy_filter_leaf_is_valid(
    '{"id":"location","kind":"radius","field":"person_location","relation":"within","center":{"kind":"label","value":"Cafe\u0301"},"radiusKm":25}'::jsonb,
    false,
    null
  ) and not private.strategy_criteria_v1_is_valid(
    '{"schemaVersion":1,"items":[{"id":"positive","label":"Profile","description":"Read basic_profile.headline.","effect":"positive","magnitude":1,"weightLabel":"low","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb,
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"headline","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Revenue"}]},"hardConstraints":[]}'::jsonb
  ),
  'SQL rejects noncanonical radius labels and provider-path prose'
);

select ok(
  not private.strategy_grounding_v1_is_valid(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'entries', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'block', 'criteria', 'itemKey', 'positive',
          'sources', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'sourceKind', 'role_brain_item',
              'sourceKey', 'role_source_001',
              'contentChecksum', pg_catalog.repeat('a', 64)
            )
          )
        ),
        pg_catalog.jsonb_build_object(
          'block', 'filters', 'itemKey', 'headline',
          'sources', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'sourceKind', 'role_brain_item',
              'sourceKey', 'role_source_001',
              'contentChecksum', pg_catalog.repeat('a', 64)
            )
          )
        )
      )
    ),
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"headline","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Revenue"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"positive","label":"Revenue","description":"Prefer revenue experience.","effect":"positive","magnitude":1,"weightLabel":"low","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),
  'SQL rejects complete grounding entries outside canonical block/key order'
);

select ok(
  not private.strategy_grounding_v1_is_valid(
    '{
      "schemaVersion":1,
      "entries":[
        {"block":"filters","itemKey":"b_summary","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]},
        {"block":"filters","itemKey":"a_headline","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]},
        {"block":"criteria","itemKey":"positive","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}
      ]
    }'::jsonb,
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[
      {"id":"a_headline","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Revenue"},
      {"id":"b_summary","kind":"text","field":"profile_summary","match":"phrase","polarity":"include","value":"Enterprise"}
    ]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"positive","label":"Revenue","description":"Prefer revenue experience.","effect":"positive","magnitude":1,"weightLabel":"low","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),
  'SQL rejects same-block grounding entries outside canonical C order'
);

select ok(
  not private.strategy_grounding_v1_is_valid(
    '{
      "schemaVersion":1,
      "entries":[
        {"block":"filters","itemKey":"a_headline","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]},
        {"block":"filters","itemKey":"a_headline","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]},
        {"block":"criteria","itemKey":"positive","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}
      ]
    }'::jsonb,
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[
      {"id":"a_headline","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Revenue"},
      {"id":"b_summary","kind":"text","field":"profile_summary","match":"phrase","polarity":"include","value":"Enterprise"}
    ]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"positive","label":"Revenue","description":"Prefer revenue experience.","effect":"positive","magnitude":1,"weightLabel":"low","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),
  'SQL rejects duplicate grounding identities even when the entry count matches'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  company_brain_version_id, filters_json, filters_display_text,
  criteria_display_text, generation_prompt, schema_version
)
select
  '00000000-0000-4000-9000-000000002689',
  strategy_row.id,
  1,
  'prompt_generated',
  '00000000-0000-4000-9000-000000002603',
  '00000000-0000-4000-9000-000000002552',
  '{}'::jsonb,
  'Legacy filters',
  'Legacy criteria',
  'Legacy prompt',
  1
from protected_role_create as created
join app.strategies as strategy_row on strategy_row.role_id = created.role_id;

select lives_ok(
  $legacy_restore_approval$
    insert into app.strategy_approvals (
      strategy_version_id, approval_schema_version,
      approved_by_member_id, approved_at
    ) values (
      '00000000-0000-4000-9000-000000002689',
      1,
      '00000000-0000-4000-9000-000000002511',
      pg_catalog.clock_timestamp()
    )
  $legacy_restore_approval$,
  'an explicit restore-shaped schema-v1 approval retains null copied provenance'
);

set local role provena_web;

select results_eq(
  $$select replay.outcome,
      replay.outbox_event_id = original.outbox_event_id,
      replay.outbox_event_id <> pointer.workflow_outbox_event_id
    from protected_role_create as created
    cross join recovery_request as original
    join recovered_job_pointer as pointer on pointer.job_id = original.job_id
    cross join lateral private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id,
      '00000000-0000-4000-9000-000000002603',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002606',
      '00000000-0000-4000-9000-000000002607'
    ) as replay$$,
  $$values ('replayed'::text, true, true)$$,
  'request replay returns the immutable initial event after delivery recovery'
);

set local role provena_migrator;

insert into app.role_brain_versions (
  id, role_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
)
select
  '00000000-0000-4000-9000-000000002621',
  created.role_brain_id,
  2,
  '00000000-0000-4000-9000-000000002603',
  'human_edit',
  1,
  pg_catalog.repeat('e', 64),
  '{
    "must_have":"covered",
    "nice_to_have":"not_covered",
    "anti_pattern":"covered",
    "target_company":"not_covered",
    "target_background":"not_covered",
    "salary_band":"not_covered",
    "location_rule":"not_covered",
    "seniority":"not_covered",
    "selling_point":"not_covered"
  }'::jsonb,
  '00000000-0000-4000-9000-000000002511'
from protected_role_create as created;

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind, created_by_member_id, evidence_exemption_reason
) values
  (
    '00000000-0000-4000-9000-000000002622',
    '00000000-0000-4000-9000-000000002621',
    'must_have:durability', 'must_have',
    'Durable workflow systems are required.', 0, 'human_authored',
    '00000000-0000-4000-9000-000000002511', 'Synthetic pgTAP fact.'
  ),
  (
    '00000000-0000-4000-9000-000000002623',
    '00000000-0000-4000-9000-000000002621',
    'anti_pattern:fragile', 'anti_pattern',
    'Avoid fragile retry handling.', 0, 'human_authored',
    '00000000-0000-4000-9000-000000002511', 'Synthetic pgTAP fact.'
  );

update app.role_brains as brain_row
set current_version_id = '00000000-0000-4000-9000-000000002621'
from protected_role_create as created
where brain_row.id = created.role_brain_id;

set local role provena_web;

select is(
  (
    select approval.outcome
    from protected_role_create as created
    cross join lateral private.approve_role_brain(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id,
      1,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002624'
    ) as approval
  ),
  'approved',
  'a newer exact approved Role Brain begins an independent lineage'
);

set local role provena_migrator;

select ok(
  not private.strategy_generated_anti_patterns_are_grounded(
    '{"schemaVersion":1,"items":[{"id":"positive","label":"Durability","description":"Prefer durable workflows.","effect":"positive","magnitude":1,"weightLabel":"low","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'entries', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'block', 'criteria', 'itemKey', 'positive',
          'sources', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object(
              'sourceKind', 'role_brain_item',
              'sourceKey', 'role_source_002',
              'contentChecksum', private.strategy_sha256(
                'Avoid fragile retry handling.'
              )
            )
          )
        )
      )
    ),
    '00000000-0000-4000-9000-000000002621'
  ),
  'generated positive-only output cannot silently drop a Role anti-pattern'
);

set local role provena_migrator;

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id, causation_id
)
select
  '00000000-0000-4000-9000-000000002625',
  'strategy', strategy_row.id,
  'provena/strategy.generate.requested.v1',
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'recordId', '00000000-0000-4000-9000-000000002626'::uuid,
    'outboxEventId', '00000000-0000-4000-9000-000000002625'::uuid,
    'companyId', created.company_id,
    'roleId', created.role_id,
    'candidacyId', null,
    'correlationId', '00000000-0000-4000-9000-000000002627'::uuid,
    'causationId', null
  ),
  1,
  'strategy:generation:00000000-0000-4000-9000-000000002626:initial',
  '00000000-0000-4000-9000-000000002627',
  null
from protected_role_create as created
join app.strategies as strategy_row on strategy_row.role_id = created.role_id;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id,
  trigger_kind, workflow_outbox_event_id, created_at
)
select
  '00000000-0000-4000-9000-000000002626',
  'generate-strategy-v1', 'bulk', 'strategy', strategy_row.id, 'pending',
  1, 'pgtap-stale-input-active',
  pg_catalog.jsonb_build_object(
    'companyId', created.company_id,
    'roleId', created.role_id,
    'strategyId', strategy_row.id
  ),
  '00000000-0000-4000-9000-000000002627',
  'strategy_initial',
  '00000000-0000-4000-9000-000000002625',
  pg_catalog.clock_timestamp()
from protected_role_create as created
join app.strategies as strategy_row on strategy_row.role_id = created.role_id;

insert into app.strategy_generation_jobs (
  job_run_id, strategy_id, role_id, company_id,
  base_strategy_version_id, base_snapshot_checksum,
  base_strategy_lock_version, role_brain_id, role_brain_version_id,
  role_brain_content_checksum, role_brain_lock_version,
  company_brain_id, company_brain_version_id,
  company_brain_content_checksum, company_brain_lock_version,
  requester_member_id, prompt_version_id, prompt_schema_hash,
  submission_policy_id, initial_outbox_event_id, predecessor_job_run_id,
  coverage_checksum, input_manifest_checksum
)
select
  '00000000-0000-4000-9000-000000002626',
  prior.strategy_id, prior.role_id, prior.company_id,
  prior.base_strategy_version_id, prior.base_snapshot_checksum,
  prior.base_strategy_lock_version, prior.role_brain_id,
  prior.role_brain_version_id, prior.role_brain_content_checksum,
  prior.role_brain_lock_version, prior.company_brain_id,
  prior.company_brain_version_id, prior.company_brain_content_checksum,
  prior.company_brain_lock_version, prior.requester_member_id,
  prior.prompt_version_id, prior.prompt_schema_hash,
  prior.submission_policy_id,
  '00000000-0000-4000-9000-000000002625',
  null,
  prior.coverage_checksum, prior.input_manifest_checksum
from recovery_request as requested
join app.strategy_generation_jobs as prior
  on prior.job_run_id = requested.job_id;

set local role provena_web;

select is(
  (
    select requested.outcome
    from protected_role_create as created
    cross join lateral private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002628',
      '00000000-0000-4000-9000-000000002629'
    ) as requested
  ),
  'already_active',
  'active work over obsolete Brain inputs returns a controlled outcome'
);

set local role provena_migrator;

update app.job_runs
set status = 'cancelled',
  completed_at = pg_catalog.clock_timestamp(),
  error_code = 'stale_input'
where id = '00000000-0000-4000-9000-000000002626';

update app.outbox_events
set status = 'dead_lettered',
  last_error_code = 'stale_input'
where id = '00000000-0000-4000-9000-000000002625';

insert into app.company_brain_versions (
  id, company_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002631',
  '00000000-0000-4000-9000-000000002542',
  2,
  '00000000-0000-4000-9000-000000002552',
  'human_edit',
  2,
  pg_catalog.repeat('f', 64),
  '{
    "what_they_do":{"coverage":"supported","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Edited prose retained old evidence."},
    "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."}
  }'::jsonb,
  '00000000-0000-4000-9000-000000002511'
);

insert into app.company_brain_items (
  id, company_brain_version_id, section, display_text, ordinal,
  stable_key, origin_kind
) values (
  '00000000-0000-4000-9000-000000002632',
  '00000000-0000-4000-9000-000000002631',
  'what_they_do', 'Legacy retained item.', 0,
  'what_they_do:legacy-retained', 'legacy_unverified'
);

update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002631'
where id = '00000000-0000-4000-9000-000000002542';

set local role provena_web;

select is(
  (
    select requested.outcome
    from protected_role_create as created
    cross join lateral private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002631',
      null,
      0,
      '00000000-0000-4000-9000-000000002633',
      '00000000-0000-4000-9000-000000002634'
    ) as requested
  ),
  'company_brain_unavailable',
  'a mixed-v2 Company Brain retaining a legacy item cannot create intent'
);

select results_eq(
  $$select workspace.outcome,
      workspace.workspace_json -> 'companyBrain' ->> 'coverageState',
      (workspace.workspace_json ->> 'generationEligible')::boolean
    from protected_role_create as created
    cross join lateral private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id
    ) as workspace$$,
  $$values ('unavailable'::text, 'unavailable'::text, false)$$,
  'workspace projection exposes retained legacy Company items as unavailable'
);

set local role provena_migrator;

update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002552'
where id = '00000000-0000-4000-9000-000000002542';

set local role provena_web;

create temporary table dispatch_request on commit drop as
select requested.*
from protected_role_create as created
cross join lateral private.request_strategy_generation(
  '00000000-0000-4000-9000-000000002511',
  '00000000-0000-4000-9000-000000002501',
  created.role_id,
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002552',
  null,
  0,
  '00000000-0000-4000-9000-000000002635',
  '00000000-0000-4000-9000-000000002636'
) as requested;

grant select on dispatch_request to provena_migrator, provena_worker;

select is(
  (select outcome from dispatch_request),
  'created',
  'a clean current Company snapshot creates the next durable lineage'
);

set local role provena_migrator;

update app.outbox_events as event_row
set status = 'dead_lettered', last_error_code = 'outbox_delivery_exhausted'
from dispatch_request as requested
where event_row.id = requested.outbox_event_id;

set local role provena_worker;

create temporary table dispatch_recovery on commit drop as
select * from private.recover_strategy_work(25);

grant select on dispatch_recovery to provena_migrator;

select results_eq(
  $$select recovered.job_id = requested.job_id,
      recovered.outbox_event_id = requested.outbox_event_id,
      recovered.outcome
    from dispatch_recovery as recovered
    cross join dispatch_request as requested$$,
  $$values (true, true, 'dispatch_dead_lettered'::text)$$,
  'latest outbox publication exhaustion fails the job without republishing'
);

select is(
  (select pg_catalog.count(*)::integer
    from private.recover_strategy_work(25)),
  0,
  'dispatch publication exhaustion is terminal on repeated recovery sweeps'
);

reset role;

insert into auth.users (id)
values ('00000000-0000-4000-9000-000000002502');

set local role provena_migrator;

insert into app.members (
  id, auth_user_id, email, display_name, status
) values (
  '00000000-0000-4000-9000-000000002512',
  '00000000-0000-4000-9000-000000002502',
  'strategy-retry-b@example.com',
  'Strategy Retry B',
  'active'
);

update app.members
set status = 'revoked',
  revoked_at = pg_catalog.clock_timestamp(),
  revoked_by_member_id = '00000000-0000-4000-9000-000000002512'
where id = '00000000-0000-4000-9000-000000002511';

update app.idempotency_records as record_row
set started_at = pg_catalog.transaction_timestamp() - interval '26 hours',
  completed_at = pg_catalog.transaction_timestamp() - interval '25 hours',
  expires_at = pg_catalog.transaction_timestamp() - interval '1 hour'
from dispatch_request as requested
where record_row.resource_type = 'job_run'
  and record_row.resource_id = requested.job_id;

set local role provena_web;

select is(
  (
    select replay.outcome
    from protected_role_create as created
    cross join lateral private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002511',
      '00000000-0000-4000-9000-000000002501',
      created.role_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002635',
      '00000000-0000-4000-9000-000000002636'
    ) as replay
  ),
  'actor_forbidden',
  'a revoked requester cannot replay previously completed generation intent'
);

set local role provena_migrator;

select ok(
  exists (
    select 1
    from app.idempotency_records as record_row
    cross join dispatch_request as requested
    where record_row.resource_type = 'job_run'
      and record_row.resource_id = requested.job_id
  ),
  'locked authorization runs before an expired replay record is reclaimed'
);

set local role provena_web;

create temporary table b_retry on commit drop as
select retried.*
from protected_role_create as created
cross join dispatch_request as predecessor
cross join lateral private.retry_strategy_generation(
  '00000000-0000-4000-9000-000000002512',
  '00000000-0000-4000-9000-000000002502',
  created.role_id,
  predecessor.job_id,
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002552',
  null,
  null,
  0,
  '00000000-0000-4000-9000-000000002637',
  '00000000-0000-4000-9000-000000002638'
) as retried;

grant select on b_retry to provena_migrator, provena_worker;

select results_eq(
  $$select outcome, attempt_number from b_retry$$,
  $$values ('created'::text, 2)$$,
  'an active Member B can retry terminal work requested by revoked Member A'
);

select is(
  (
    select replay.outcome
    from protected_role_create as created
    cross join dispatch_request as predecessor
    cross join lateral private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002512',
      '00000000-0000-4000-9000-000000002502',
      created.role_id,
      predecessor.job_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      null,
      null,
      0,
      '00000000-0000-4000-9000-000000002637',
      '00000000-0000-4000-9000-000000002638'
    ) as replay
  ),
  'replayed',
  'Member B exact retry replay converges before lifecycle drift'
);

set local role provena_worker;

create temporary table b_retry_dispatch on commit drop as
select * from private.claim_outbox_events(
  1,
  300,
  'pgtap-a4-cancelled-lineage',
  '00000000-0000-4000-9000-000000002639',
  array['provena/strategy.generate.requested.v1']::text[]
);

select is(
  (
    select published.outcome
    from b_retry as requested
    cross join lateral private.mark_outbox_published(
      requested.outbox_event_id,
      '00000000-0000-4000-9000-000000002639',
      requested.outbox_event_id,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'Member B retry publishes before a lifecycle cancellation race'
);

select is(
  (
    select registered.outcome
    from b_retry as requested
    cross join lateral private.register_strategy_workflow_run(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-cancelled-lineage-run',
      requested.correlation_id
    ) as registered
  ),
  'registered',
  'Member B retry registers its exact delivery before cancellation'
);

set local role provena_migrator;

update app.roles as role_row
set status = 'archived', archived_at = pg_catalog.clock_timestamp()
from protected_role_create as created
where role_row.id = created.role_id;

set local role provena_worker;

select results_eq(
  $$select claimed.outcome, claimed.terminal_status::text, claimed.error_code
    from b_retry as requested
    cross join lateral private.claim_strategy_generation(
      requested.job_id,
      requested.outbox_event_id,
      'pgtap-cancelled-lineage-run',
      requested.correlation_id,
      '00000000-0000-4000-9000-000000002640',
      120
    ) as claimed$$,
  $$values ('cancelled'::text, 'cancelled'::text,
    'role_or_company_inactive'::text)$$,
  'claim closes safely when the Role is archived before provider reach'
);

set local role provena_web;

select is(
  (
    select replay.outcome
    from protected_role_create as created
    cross join dispatch_request as predecessor
    cross join lateral private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002512',
      '00000000-0000-4000-9000-000000002502',
      created.role_id,
      predecessor.job_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      null,
      null,
      0,
      '00000000-0000-4000-9000-000000002637',
      '00000000-0000-4000-9000-000000002638'
    ) as replay
  ),
  'role_not_found',
  'an archived Role cannot replay Member B retry identifiers'
);

set local role provena_migrator;

update app.roles as role_row
set status = 'draft', archived_at = null
from protected_role_create as created
where role_row.id = created.role_id;

set local role provena_web;

select results_eq(
  $$select workspace.outcome,
      workspace.workspace_json ->> 'state',
      (workspace.workspace_json ->> 'generationEligible')::boolean,
      workspace.workspace_json -> 'latestGeneration' ->> 'status'
    from protected_role_create as created
    cross join lateral private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002512',
      '00000000-0000-4000-9000-000000002502',
      created.role_id
    ) as workspace$$,
  $$values ('not_started'::text, 'not_started'::text, true,
    'cancelled'::text)$$,
  'a restored Role with latest cancelled work is not started and eligible'
);

set local role provena_migrator;

update app.ai_prompt_versions
set retired_at = pg_catalog.clock_timestamp()
where id = '00000000-0000-4000-9000-000000002581';

set local role provena_web;

select results_eq(
  $$select workspace.outcome,
      workspace.workspace_json ->> 'unavailableReason',
      (workspace.workspace_json ->> 'generationEligible')::boolean
    from protected_role_create as created
    cross join lateral private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002512',
      '00000000-0000-4000-9000-000000002502',
      created.role_id
    ) as workspace$$,
  $$values ('unavailable'::text, 'prompt_unavailable'::text, false)$$,
  'prompt retirement remains visible after cancelled no-current work'
);

set local role provena_migrator;

insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, activated_at
) values (
  '00000000-0000-4000-9000-000000002651',
  'strategy_generation', 1000000000, 'testkit', 'strategy-generator-fake',
  'Synthetic browser-only Strategy prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
  pg_catalog.clock_timestamp()
);

update app.strategy_ai_submission_policies
set retired_at = pg_catalog.clock_timestamp()
where id = 'a4000000-0000-4000-8000-000000000001';

insert into app.strategy_ai_submission_policies (
  id, capability, version_number, daily_submission_limit,
  definition_hash, activated_at
) values (
  '00000000-0000-4000-9000-000000002652',
  'strategy_generation', 2, 1, pg_catalog.repeat('2', 64),
  pg_catalog.clock_timestamp()
);

set local role provena_web;

create temporary table cancelled_restart on commit drop as
select requested.*
from protected_role_create as created
cross join lateral private.request_strategy_generation(
  '00000000-0000-4000-9000-000000002512',
  '00000000-0000-4000-9000-000000002502',
  created.role_id,
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002552',
  null,
  0,
  '00000000-0000-4000-9000-000000002641',
  '00000000-0000-4000-9000-000000002642'
) as requested;

grant select on cancelled_restart to provena_migrator;

set local role provena_migrator;

create temporary table cancelled_restart_policy on commit drop as
select requested.outcome, requested.attempt_number,
  detail.submission_policy_id
    = 'a4000000-0000-4000-8000-000000000001'::uuid as kept_bucket_policy
from cancelled_restart as requested
join app.strategy_generation_jobs as detail
  on detail.job_run_id = requested.job_id;

grant select on cancelled_restart_policy to provena_web;

set local role provena_web;

select results_eq(
  $$select outcome, attempt_number, kept_bucket_policy
    from cancelled_restart_policy$$,
  $$values ('created'::text, 1, true)$$,
  'cancelled latest work starts a fresh lineage on the bucket pinned policy'
);

set local role provena_migrator;

update app.job_runs as job_row
set status = 'cancelled',
  completed_at = pg_catalog.clock_timestamp(),
  error_code = 'stale_input'
from cancelled_restart as requested
where job_row.id = requested.job_id;

update app.idempotency_records as record_row
set started_at = pg_catalog.transaction_timestamp() - interval '26 hours',
  completed_at = pg_catalog.transaction_timestamp() - interval '25 hours',
  expires_at = pg_catalog.transaction_timestamp() - interval '1 hour'
from cancelled_restart as requested
where record_row.resource_type = 'job_run'
  and record_row.resource_id = requested.job_id;

set local role provena_web;

create temporary table reclaimed_restart on commit drop as
select requested.*
from protected_role_create as created
cross join lateral private.request_strategy_generation(
  '00000000-0000-4000-9000-000000002512',
  '00000000-0000-4000-9000-000000002502',
  created.role_id,
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002552',
  null,
  0,
  '00000000-0000-4000-9000-000000002641',
  '00000000-0000-4000-9000-000000002643'
) as requested;

grant select on reclaimed_restart to provena_migrator;

select results_eq(
  $$select reclaimed.outcome, reclaimed.replayed,
      reclaimed.job_id <> expired.job_id
    from reclaimed_restart as reclaimed
    cross join cancelled_restart as expired$$,
  $$values ('created'::text, false, true)$$,
  'an exact terminal idempotency key is reclaimable after twenty-four hours'
);

set local role provena_migrator;

update app.job_runs as job_row
set status = 'failed',
  completed_at = pg_catalog.clock_timestamp(),
  error_code = 'provider_timeout'
from reclaimed_restart as requested
where job_row.id = requested.job_id;

update app.strategies as strategy_row
set lock_version = strategy_row.lock_version + 1,
  updated_at = pg_catalog.clock_timestamp()
from protected_role_create as created
where strategy_row.role_id = created.role_id;

set local role provena_web;

select is(
  (
    select retried.outcome
    from protected_role_create as created
    cross join reclaimed_restart as predecessor
    cross join lateral private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002512',
      '00000000-0000-4000-9000-000000002502',
      created.role_id,
      predecessor.job_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      null,
      null,
      1,
      '00000000-0000-4000-9000-000000002644',
      '00000000-0000-4000-9000-000000002645'
    ) as retried
  ),
  'stale',
  'retry rejects a caller lock that differs from the predecessor base lock'
);

set local role provena_migrator;

update app.roles as role_row
set status = 'archived', archived_at = pg_catalog.clock_timestamp()
from protected_role_create as created
where role_row.id = created.role_id;

set local role provena_web;

select is(
  (
    select replay.outcome
    from protected_role_create as created
    cross join lateral private.request_strategy_generation(
      '00000000-0000-4000-9000-000000002512',
      '00000000-0000-4000-9000-000000002502',
      created.role_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      null,
      0,
      '00000000-0000-4000-9000-000000002641',
      '00000000-0000-4000-9000-000000002643'
    ) as replay
  ),
  'role_not_found',
  'an archived Role cannot replay a reclaimed initial request'
);

reset role;

insert into auth.users (id)
values ('00000000-0000-4000-9000-000000002691');

set local role provena_migrator;

insert into app.members (
  id, auth_user_id, email, display_name, status
) values (
  '00000000-0000-4000-9000-000000002692',
  '00000000-0000-4000-9000-000000002691',
  'strategy-snapshot-retry@example.com',
  'Strategy Snapshot Retry',
  'active'
);

update app.roles as role_row
set status = 'draft', archived_at = null
from protected_role_create as created
where role_row.id = created.role_id;

update app.strategies as strategy_row
set current_version_id = '00000000-0000-4000-9000-000000002689',
  lock_version = strategy_row.lock_version + 1,
  updated_at = pg_catalog.clock_timestamp()
from protected_role_create as created
where strategy_row.role_id = created.role_id;

insert into app.strategy_ai_submission_buckets (
  capability, member_id, role_id, company_id, bucket_date,
  submission_policy_id, submission_count
)
select
  'strategy_generation',
  '00000000-0000-4000-9000-000000002692',
  created.role_id,
  created.company_id,
  (pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
  'a4000000-0000-4000-8000-000000000001',
  0
from protected_role_create as created;

create temporary table legacy_snapshot on commit drop as
select private.strategy_legacy_snapshot_checksum(
  '00000000-0000-4000-9000-000000002689'
) as checksum;

grant select on legacy_snapshot to provena_web;

set local role provena_web;

create temporary table legacy_base_request on commit drop as
select requested.*
from protected_role_create as created
cross join lateral private.request_strategy_generation(
  '00000000-0000-4000-9000-000000002692',
  '00000000-0000-4000-9000-000000002691',
  created.role_id,
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002552',
  '00000000-0000-4000-9000-000000002689',
  2,
  '00000000-0000-4000-9000-000000002693',
  '00000000-0000-4000-9000-000000002694'
) as requested;

grant select on legacy_base_request to provena_migrator;

set local role provena_migrator;

update app.job_runs as job_row
set status = 'failed',
  completed_at = pg_catalog.clock_timestamp(),
  error_code = 'provider_timeout'
from legacy_base_request as requested
where job_row.id = requested.job_id;

set local role provena_web;

create temporary table legacy_workspace on commit drop as
select workspace.*
from protected_role_create as created
cross join lateral private.load_role_strategy_workspace(
  '00000000-0000-4000-9000-000000002692',
  '00000000-0000-4000-9000-000000002691',
  created.role_id
) as workspace;

grant select on legacy_workspace to provena_migrator;

set local role provena_migrator;

select results_eq(
  $$select workspace.outcome,
      workspace.workspace_json ->> 'state',
      pg_catalog.jsonb_typeof(
        workspace.workspace_json -> 'currentVersion' -> 'contentChecksum'
      ) = 'null',
      workspace.workspace_json -> 'currentVersion' ->> 'snapshotChecksum'
        = snapshot.checksum
    from legacy_workspace as workspace
    cross join legacy_snapshot as snapshot$$,
  $$values ('ready'::text, 'stale'::text, true, true)$$,
  'workspace exposes the opaque effective checksum for a legacy Strategy'
);

set local role provena_web;

select is(
  (
    select retried.outcome
    from protected_role_create as created
    cross join legacy_base_request as predecessor
    cross join lateral private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002692',
      '00000000-0000-4000-9000-000000002691',
      created.role_id,
      predecessor.job_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      '00000000-0000-4000-9000-000000002689',
      pg_catalog.repeat('f', 64),
      2,
      '00000000-0000-4000-9000-000000002695',
      '00000000-0000-4000-9000-000000002696'
    ) as retried
  ),
  'stale',
  'retry rejects a validly shaped checksum that differs from the current snapshot'
);

create temporary table legacy_retry on commit drop as
select retried.*
from protected_role_create as created
cross join legacy_base_request as predecessor
cross join legacy_snapshot as snapshot
cross join lateral private.retry_strategy_generation(
  '00000000-0000-4000-9000-000000002692',
  '00000000-0000-4000-9000-000000002691',
  created.role_id,
  predecessor.job_id,
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002552',
  '00000000-0000-4000-9000-000000002689',
  snapshot.checksum,
  2,
  '00000000-0000-4000-9000-000000002697',
  '00000000-0000-4000-9000-000000002698'
) as retried;

select results_eq(
  $$select outcome, attempt_number, replayed from legacy_retry$$,
  $$values ('created'::text, 2, false)$$,
  'retry accepts the exact current legacy Strategy snapshot checksum'
);

select is(
  (
    select retried.outcome
    from protected_role_create as created
    cross join legacy_base_request as predecessor
    cross join lateral private.retry_strategy_generation(
      '00000000-0000-4000-9000-000000002692',
      '00000000-0000-4000-9000-000000002691',
      created.role_id,
      predecessor.job_id,
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002552',
      '00000000-0000-4000-9000-000000002689',
      pg_catalog.repeat('e', 64),
      2,
      '00000000-0000-4000-9000-000000002697',
      '00000000-0000-4000-9000-000000002698'
    ) as retried
  ),
  'idempotency_conflict',
  'retry idempotency identity includes the expected Strategy snapshot checksum'
);

create temporary table inline_company_role on commit drop as
select * from private.create_role_draft_with_company_and_job_description(
  '00000000-0000-4000-9000-000000002512',
  '00000000-0000-4000-9000-000000002502',
  'new',
  null,
  'Strategy Inline Company',
  null,
  'Strategy Inline Role',
  null,
  null,
  'none',
  null,
  null,
  null,
  null,
  3::smallint,
  '00000000-0000-4000-9000-000000002661',
  '00000000-0000-4000-9000-000000002662'
);

grant select on inline_company_role to provena_migrator;

set local role provena_migrator;

select ok(
  exists (
    select 1
    from inline_company_role as created
    join app.strategies as strategy_row
      on strategy_row.role_id = created.role_id
      and strategy_row.company_id = created.company_id
    where created.outcome = 'created'
  ),
  'the inline-Company Role command returns with its scoped Strategy root'
);

select * from finish();

rollback;
