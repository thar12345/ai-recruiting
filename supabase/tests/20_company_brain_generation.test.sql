begin;

select plan(44);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260903230000'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Company Brain generation records an additive schema revision'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.register_company_brain_workflow_run(uuid,uuid,text)',
      'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)',
      'private.heartbeat_company_brain_generation(uuid,uuid,integer)',
      'private.complete_company_brain_generation(uuid,uuid,uuid,jsonb,jsonb,integer,integer,text,text,integer)',
      'private.fail_company_brain_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text,integer)',
      'private.dead_letter_company_brain_generation(uuid,uuid,text)',
      'private.recover_company_brain_generations(integer)',
      'private.claim_company_brain_outbox_events(integer,integer,text,uuid)',
      'private.mark_company_brain_outbox_published(uuid,uuid,uuid,timestamptz)',
      'private.fail_company_brain_outbox_event(uuid,uuid,text,timestamptz,integer,text,timestamptz,text)'
    ]) as signature(value)
    join pg_catalog.pg_proc as function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  10,
  'all Company generation functions are empty-path migrator security definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.register_company_brain_workflow_run(uuid,uuid,text)',
      'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)',
      'private.heartbeat_company_brain_generation(uuid,uuid,integer)',
      'private.complete_company_brain_generation(uuid,uuid,uuid,jsonb,jsonb,integer,integer,text,text,integer)',
      'private.fail_company_brain_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text,integer)',
      'private.dead_letter_company_brain_generation(uuid,uuid,text)',
      'private.recover_company_brain_generations(integer)',
      'private.claim_company_brain_outbox_events(integer,integer,text,uuid)',
      'private.mark_company_brain_outbox_published(uuid,uuid,uuid,timestamptz)',
      'private.fail_company_brain_outbox_event(uuid,uuid,text,timestamptz,integer,text,timestamptz,text)'
    ]) as signature(value)
    where pg_catalog.has_function_privilege(
      'provena_worker', signature.value, 'EXECUTE'
    )
  ),
  10,
  'only the worker receives the Company generation commands in P1'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web',
    'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)',
    'EXECUTE'
  ),
  'the web runtime cannot execute a Company provider claim'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_worker', 'app.company_brain_versions',
    'SELECT,INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_worker', 'app.company_brain_sources',
    'SELECT,INSERT,UPDATE,DELETE'
  ),
  'the worker has no direct Company Brain table privileges'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.claim_company_brain_outbox_events(integer,integer,text,uuid)'::regprocedure
  ) like '%provena/company-brain.generate.requested.v1%'
  and pg_catalog.pg_get_functiondef(
    'private.claim_company_brain_outbox_events(integer,integer,text,uuid)'::regprocedure
  ) not like '%provena/role-brain.generate.requested.v1%'
  and pg_catalog.pg_get_functiondef(
    'private.claim_company_brain_outbox_events(integer,integer,text,uuid)'::regprocedure
  ) not like '%claim_outbox_events%text[]%'
  ,
  'the A3 outbox function is singleton and does not delegate to a caller list'
);

set local role provena_migrator;

-- Exercise the legacy wire format without reviving a retired prompt.
update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp()
where capability='company_brain_generation' and activated_at is not null and retired_at is null;
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash, reasoning_effort, activated_at
)
select '00000000-0000-4000-8000-000000002098'::uuid, capability,
  (select pg_catalog.max(version_number)+1 from app.ai_prompt_versions where capability='company_brain_generation'),
  provider, model_default, prompt_template, output_schema_json, schema_hash,
  reasoning_effort, pg_catalog.transaction_timestamp()
from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000001'::uuid;

insert into app.ai_runs (
  id, capability, prompt_version_id, provider, model, status,
  idempotency_key, input_manifest_json
)
select
  '00000000-0000-4000-8000-000000002001',
  'role_brain_generation', prompt_row.id, prompt_row.provider,
  prompt_row.model_default, 'pending', 'synthetic-a2-null-compatibility',
  '{}'::jsonb
from app.ai_prompt_versions as prompt_row
where prompt_row.capability = 'role_brain_generation'
  and prompt_row.activated_at is not null
  and prompt_row.retired_at is null;

select ok(
  exists (
    select 1 from app.ai_runs
    where id = '00000000-0000-4000-8000-000000002001'
      and job_run_id is null
      and execution_attempt_number is null
      and usage_measurement_status is null
      and cost_calculation_status is null
  ),
  'the additive A3 run metadata leaves existing A2 semantics null-compatible'
);

insert into app.members (id, email, display_name, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000002011',
  'company-brain-fixture@example.com',
  'Company Brain Fixture',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (
  id, name, slug, primary_domain, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000002021',
  'Synthetic Research Company',
  'synthetic-research-company',
  'synthetic.example',
  'active',
  '00000000-0000-4000-8000-000000002011'
);

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000002031',
  '00000000-0000-4000-8000-000000002021'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000002041',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000002031', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000002021',
  '{"companyId":"00000000-0000-4000-8000-000000002021","companyBrainId":"00000000-0000-4000-8000-000000002031"}'::jsonb,
  '00000000-0000-4000-8000-000000002051'
);

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
) values (
  '00000000-0000-4000-8000-000000002061',
  'company_brain',
  '00000000-0000-4000-8000-000000002031',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002051","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002061","companyId":"00000000-0000-4000-8000-000000002021","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002041"}'::jsonb,
  1,
  'company-brain.generate.requested.v1:00000000-0000-4000-8000-000000002021',
  '00000000-0000-4000-8000-000000002051'
);

create temporary table company_claimed_outbox on commit drop as
select * from private.claim_company_brain_outbox_events(
  50, 300, 'inngest:company-brain-test',
  '00000000-0000-4000-8000-000000002071'
);

select is(
  (select pg_catalog.count(*)::integer from company_claimed_outbox),
  1,
  'the A3 claimant takes the one Company event'
);

select is(
  (
    select outcome from private.register_company_brain_workflow_run(
      '00000000-0000-4000-8000-000000002041',
      '00000000-0000-4000-8000-000000002061',
      'run-company-brain-1'
    )
  ),
  'registered',
  'a delivered post-migration A1 job initializes metadata and binds its run'
);

select is(
  (
    select trigger_kind || ':' || workflow_outbox_event_id::text
    from app.job_runs
    where id = '00000000-0000-4000-8000-000000002041'
  ),
  'initial:00000000-0000-4000-8000-000000002061',
  'registration preserves A1 input while initializing exact A3 metadata'
);

select is(
  (
    select outcome from private.mark_company_brain_outbox_published(
      '00000000-0000-4000-8000-000000002061',
      '00000000-0000-4000-8000-000000002071',
      '00000000-0000-4000-8000-000000002061',
      pg_catalog.transaction_timestamp()
    )
  ),
  'finalized',
  'the singleton publisher finalizes only its own leased event'
);

create temporary table company_generation_claim on commit drop as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000002041',
  '00000000-0000-4000-8000-000000002061',
  '00000000-0000-4000-8000-000000002081',
  120,
  'run-company-brain-1'
);

select is(
  (select outcome from company_generation_claim),
  'claimed',
  'the exact registered Company job receives a fenced claim'
);

select is(
  (select execution_attempt_number from company_generation_claim),
  1,
  'the first provider execution receives attempt number one'
);

select is(
  (select pg_catalog.count(*)::integer from app.ai_runs
    where job_run_id = '00000000-0000-4000-8000-000000002041'),
  1,
  'a successful claim creates exactly one AI run before provider work'
);

select is(
  (
    select outcome from private.heartbeat_company_brain_generation(
      '00000000-0000-4000-8000-000000002041',
      '00000000-0000-4000-8000-000000002081',
      120
    )
  ),
  'extended',
  'the winning fence extends its exact lease before completion'
);

create temporary table company_completion on commit drop as
select * from private.complete_company_brain_generation(
  '00000000-0000-4000-8000-000000002041',
  (select ai_run_id from company_generation_claim),
  '00000000-0000-4000-8000-000000002081',
  '{"what_they_do":{"coverage":"supported","items":[{"text":"Builds synthetic recruiting software.","source_urls":["https://research.example/company"]}]},"stage_and_funding":{"coverage":"unknown","items":[]},"competitors":{"coverage":"unknown","items":[]},"talent_sources":{"coverage":"unknown","items":[]},"selling_points":{"coverage":"unknown","items":[]}}'::jsonb,
  '{"canonicalContent":"synthetic-canonical-v1","contentState":"partial","coverage":{"what_they_do":"supported","stage_and_funding":"unknown","competitor":"unknown","talent_source":"unknown","selling_point":"unknown"},"items":[{"ordinal":0,"origin":"web_researched","section":"what_they_do","sourceUrls":["https://research.example/company"],"stableKey":"what_they_do:0123456789abcdef","text":"Builds synthetic recruiting software."}],"sources":[{"checksumInput":"synthetic-source-v1","publisher":"research.example","title":"Synthetic company research","url":"https://research.example/company"}]}'::jsonb,
  12,
  18,
  'reported',
  'response_synthetic',
  1
);

select is(
  (select outcome from company_completion),
  'created',
  'validated fake research atomically creates one immutable version'
);

select is(
  (select content_state from company_completion),
  'partial',
  'supported and unknown sections derive the partial content state'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_brain_versions as version_row
    cross join lateral pg_catalog.jsonb_object_keys(
      version_row.section_coverage_json
    ) as coverage_key(value)
    where version_row.id = (select version_id from company_completion)
  ),
  5,
  'the schema-v2 version persists the exact five-section manifest'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_brain_items as item_row
    join app.company_brain_sources as source_row
      on source_row.company_brain_item_id = item_row.id
    where item_row.company_brain_version_id =
      (select version_id from company_completion)
      and item_row.origin_kind = 'web_researched'
  ),
  1,
  'every persisted machine item has an item-linked consulted source'
);

select is(
  (
    select usage_measurement_status || ':' || cost_calculation_status
      || ':' || tool_call_count::text
    from app.ai_runs
    where id = (select ai_run_id from company_generation_claim)
  ),
  'reported:unknown:1',
  'the winning AI run distinguishes reported usage from unknown cost'
);

select is(
  (
    select status::text || ':' || execution_attempt_count::text
    from app.job_runs
    where id = '00000000-0000-4000-8000-000000002041'
  ),
  'succeeded:1',
  'the logical job succeeds without extending its execution budget'
);

select is(
  (
    select outcome from private.claim_company_brain_generation(
      '00000000-0000-4000-8000-000000002041',
      '00000000-0000-4000-8000-000000002061',
      '00000000-0000-4000-8000-000000002091',
      120,
      'run-company-brain-1'
    )
  ),
  'replayed',
  'a succeeded duplicate delivery returns the existing version without a run'
);

select is(
  (
    select outcome from private.fail_company_brain_generation(
      '00000000-0000-4000-8000-000000002041',
      (select ai_run_id from company_generation_claim),
      '00000000-0000-4000-8000-000000002091',
      'provider_timeout', true, 0, 0, 'unknown', null, 0
    )
  ),
  'claim_lost',
  'a late token cannot rewrite a completed execution'
);

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
) values (
  '00000000-0000-4000-8000-000000002101',
  'role_brain', '00000000-0000-4000-8000-000000002102',
  'provena/role-brain.generate.requested.v1',
  '{"schemaVersion":1}'::jsonb, 1, 'synthetic-a2-row',
  '00000000-0000-4000-8000-000000002103'
);

select is(
  (
    select status::text from app.outbox_events
    where id = '00000000-0000-4000-8000-000000002101'
  ),
  'pending',
  'the A3 claimant leaves an A2 event untouched'
);

insert into app.companies (
  id, name, slug, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000002121',
  'Retry Company', 'retry-company', 'active',
  '00000000-0000-4000-8000-000000002011'
);
insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000002131',
  '00000000-0000-4000-8000-000000002121'
);
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id,
  trigger_kind
) values (
  '00000000-0000-4000-8000-000000002141',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000002131', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000002121',
  '{"companyId":"00000000-0000-4000-8000-000000002121","companyBrainId":"00000000-0000-4000-8000-000000002131"}'::jsonb,
  '00000000-0000-4000-8000-000000002151', 'initial'
);
insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id,
  status, published_at
) values (
  '00000000-0000-4000-8000-000000002161', 'company_brain',
  '00000000-0000-4000-8000-000000002131',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002151","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002161","companyId":"00000000-0000-4000-8000-000000002121","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002141"}'::jsonb,
  1, 'company-brain.generate.requested.v1:retry',
  '00000000-0000-4000-8000-000000002151', 'succeeded',
  pg_catalog.transaction_timestamp()
);
update app.job_runs set
  workflow_outbox_event_id = '00000000-0000-4000-8000-000000002161',
  inngest_run_id = 'run-company-brain-retry'
where id = '00000000-0000-4000-8000-000000002141';

create temporary table retry_claim on commit drop as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000002141',
  '00000000-0000-4000-8000-000000002161',
  '00000000-0000-4000-8000-000000002171', 120,
  'run-company-brain-retry'
);

select is(
  (select outcome from retry_claim),
  'claimed',
  'a second logical Company receives its first fenced execution'
);

select is(
  (
    select outcome from private.fail_company_brain_generation(
      '00000000-0000-4000-8000-000000002141',
      (select ai_run_id from retry_claim),
      '00000000-0000-4000-8000-000000002171',
      'provider_timeout', true, 0, 0, 'unknown', null, 0
    )
  ),
  'retry_scheduled',
  'a retryable failure preserves its AI run and returns the job to pending'
);

create temporary table retry_claim_two on commit drop as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000002141',
  '00000000-0000-4000-8000-000000002161',
  '00000000-0000-4000-8000-000000002181', 120,
  'run-company-brain-retry'
);

select is(
  (select execution_attempt_number from retry_claim_two),
  2,
  'an automatic retry appends a second execution under the same logical job'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.ai_runs
    where job_run_id = '00000000-0000-4000-8000-000000002141'
  ),
  2,
  'both provider execution attempts remain durably attributable'
);

update app.job_runs
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = '00000000-0000-4000-8000-000000002141';

select is(
  (
    select outcome from private.recover_company_brain_generations(25)
    where job_id = '00000000-0000-4000-8000-000000002141'
  ),
  'requeued_expired',
  'an expired worker cannot strand the job and receives one recovery event'
);

select is(
  (
    select status::text || ':' || error_code
    from app.job_runs
    where id = '00000000-0000-4000-8000-000000002141'
  ),
  'pending:claim_lease_expired',
  'expired recovery clears the fence and exposes a controlled retrying state'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events
    where idempotency_key =
      'company-brain.generate.recovery.v1:00000000-0000-4000-8000-000000002141:2'
  ),
  1,
  'the abandoned execution can append at most one recovery event'
);

select is(
  (
    select status::text from app.ai_runs
    where id = (select ai_run_id from retry_claim_two)
  ),
  'cancelled',
  'recovery retains the abandoned run as cancelled evidence'
);

select throws_ok(
  $$select * from private.claim_company_brain_generation(
    '00000000-0000-4000-8000-000000002141',
    '00000000-0000-4000-8000-000000002161',
    null, 120, 'run-company-brain-retry'
  )$$,
  '22023',
  'Company Brain claim input is invalid.',
  'malformed worker input fails closed as a contract defect'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_brain_versions
    where company_brain_id = '00000000-0000-4000-8000-000000002031'
  ),
  1,
  'replay and late callbacks cannot create a duplicate immutable version'
);

insert into app.companies (
  id, name, slug, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000002221',
  'Preclaim Company', 'preclaim-company', 'active',
  '00000000-0000-4000-8000-000000002011'
);
insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000002231',
  '00000000-0000-4000-8000-000000002221'
);
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000002241',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000002231', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000002221',
  '{"companyId":"00000000-0000-4000-8000-000000002221","companyBrainId":"00000000-0000-4000-8000-000000002231"}'::jsonb,
  '00000000-0000-4000-8000-000000002251'
);
insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id, status,
  published_at
) values (
  '00000000-0000-4000-8000-000000002261', 'company_brain',
  '00000000-0000-4000-8000-000000002231',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002251","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002261","companyId":"00000000-0000-4000-8000-000000002221","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002241"}'::jsonb,
  1, 'company-brain.generate.requested.v1:preclaim',
  '00000000-0000-4000-8000-000000002251', 'succeeded',
  pg_catalog.transaction_timestamp() - interval '11 minutes'
);

create temporary table preclaim_recovery on commit drop as
select * from private.recover_company_brain_generations(25);

select is(
  (select outcome from preclaim_recovery
    where job_id = '00000000-0000-4000-8000-000000002241'),
  'requeued_preclaim',
  'a unique delivered A1 event initializes null metadata and requeues once'
);

select is(
  (
    select trigger_kind || ':' || preclaim_recovery_count::text
    from app.job_runs
    where id = '00000000-0000-4000-8000-000000002241'
  ),
  'initial:1',
  'the preclaim repair records its single-use fence on the legacy job'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.outbox_events
    where idempotency_key like
      'company-brain.generate.preclaim-recovery.v1:00000000-0000-4000-8000-000000002241:%'
  ),
  1,
  'preclaim recovery appends exactly one job-derived replacement event'
);

update app.outbox_events
set status = 'succeeded',
  published_at = pg_catalog.transaction_timestamp() - interval '11 minutes'
where id = (select outbox_event_id from preclaim_recovery
  where job_id = '00000000-0000-4000-8000-000000002241');

select is(
  (
    select outcome from private.recover_company_brain_generations(25)
    where job_id = '00000000-0000-4000-8000-000000002241'
  ),
  'dead_lettered',
  'a second delivered event without registration terminalizes visibly'
);

insert into app.companies (
  id, name, slug, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000002321',
  'Expired Dispatch Company', 'expired-dispatch-company', 'active',
  '00000000-0000-4000-8000-000000002011'
);
insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000002331',
  '00000000-0000-4000-8000-000000002321'
);
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000002341',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000002331', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000002321',
  '{"companyId":"00000000-0000-4000-8000-000000002321","companyBrainId":"00000000-0000-4000-8000-000000002331"}'::jsonb,
  '00000000-0000-4000-8000-000000002351'
);
insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id, first_eligible_at,
  available_at
) values (
  '00000000-0000-4000-8000-000000002361', 'company_brain',
  '00000000-0000-4000-8000-000000002331',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002351","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002361","companyId":"00000000-0000-4000-8000-000000002321","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002341"}'::jsonb,
  1, 'company-brain.generate.requested.v1:expired',
  '00000000-0000-4000-8000-000000002351',
  pg_catalog.transaction_timestamp() - interval '25 hours',
  pg_catalog.transaction_timestamp() - interval '25 hours'
);

select is(
  (
    select status::text from app.outbox_events
    where id = '00000000-0000-4000-8000-000000002361'
  ),
  'pending',
  'the old Company request starts pending before the direct expiry sweep'
);

create temporary table expired_company_claim on commit drop as
select * from private.claim_company_brain_outbox_events(
  50, 300, 'inngest:company-brain-expiry-test',
  '00000000-0000-4000-8000-000000002371'
);

select is(
  (
    select pg_catalog.count(*)::integer from expired_company_claim
    where id = '00000000-0000-4000-8000-000000002361'
  ),
  0,
  'the direct expiry sweep does not return the terminalized row as claimed'
);

select is(
  (
    select status::text from app.outbox_events
    where id = '00000000-0000-4000-8000-000000002361'
  ),
  'dead_lettered',
  'a Company request beyond 24 hours is not published'
);

select is(
  (
    select status::text || ':' || error_code || ':' || trigger_kind
    from app.job_runs
    where id = '00000000-0000-4000-8000-000000002341'
  ),
  'failed:dispatch_dead_lettered:initial',
  'direct expiry atomically fails the exact legacy-null pending job'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.operator_tasks
    where dedupe_key =
      'outbox_event:00000000-0000-4000-8000-000000002361'
      and status = 'open'
  ),
  1,
  'direct expiry opens one content-free operator task'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000002401',
  '00000000-0000-4000-8000-000000002031', 2,
  (select current_version_id from app.company_brains
    where id = '00000000-0000-4000-8000-000000002031'),
  'human_edit', 2, repeat('b', 64),
  '{"what_they_do":{"coverage":"supported","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Synthetic guard proof"},"stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Synthetic guard proof"},"competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Synthetic guard proof"},"talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Synthetic guard proof"},"selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Synthetic guard proof"}}'::jsonb,
  '00000000-0000-4000-8000-000000002011'
);

select throws_ok(
  $$update app.company_brains
    set current_version_id = '00000000-0000-4000-8000-000000002401'
    where id = '00000000-0000-4000-8000-000000002031'$$,
  '23514',
  'Company Brain section coverage is invalid.',
  'the pointer guard refuses supported v2 coverage without an item'
);

select * from finish();

rollback;
