begin;

select plan(64);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904030000'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Company Brain refresh records an additive schema revision'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_proc
    where oid = 'private.enforce_company_brain_outbox_causation()'::regprocedure
      and proowner = 'provena_migrator'::regrole and prosecdef
      and provolatile = 'v' and proconfig = array['search_path=""']::text[]
  ) and exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'app.outbox_events'::regclass
      and tgname = 'company_brain_outbox_causation_consistency'
      and tgenabled = 'O' and not tgisinternal
  ), 'Company Brain outbox causation is enforced by an empty-path trigger'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_proc
    where oid = 'private.enqueue_due_company_brain_refreshes(integer,uuid)'::regprocedure
      and proowner = 'provena_migrator'::regrole and prosecdef
      and provolatile = 'v' and proconfig = array['search_path=""']::text[]
  ),
  'the due sweep is a volatile empty-path migrator definer'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_proc
    where oid = 'private.request_company_brain_refresh(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid)'::regprocedure
      and proowner = 'provena_migrator'::regrole and prosecdef
      and provolatile = 'v' and proconfig = array['search_path=""']::text[]
  ),
  'the Member refresh command is a volatile empty-path migrator definer'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.request_company_brain_refresh(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'the web runtime can request a protected refresh'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.enqueue_due_company_brain_refreshes(integer,uuid)',
    'EXECUTE'
  ),
  'only the worker lane receives the due sweep'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web',
    'private.enqueue_due_company_brain_refreshes(integer,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.request_company_brain_refresh(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'web and worker authority remain separated'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_web', 'app.job_runs', 'INSERT,UPDATE,DELETE'
  ) and not pg_catalog.has_table_privilege(
    'provena_worker', 'app.company_brain_versions', 'INSERT,UPDATE,DELETE'
  ),
  'runtime roles receive no direct durable-state writes'
);

insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000005001'),
  ('00000000-0000-4000-8000-000000005002');

set local role provena_migrator;

-- Exercise the legacy wire format without reviving a retired prompt.
update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp()
where capability='company_brain_generation' and activated_at is not null and retired_at is null;
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash, reasoning_effort, activated_at
)
select '00000000-0000-4000-8000-000000005098'::uuid, capability,
  (select pg_catalog.max(version_number)+1 from app.ai_prompt_versions where capability='company_brain_generation'),
  provider, model_default, prompt_template, output_schema_json, schema_hash,
  reasoning_effort, pg_catalog.transaction_timestamp()
from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000001'::uuid;

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
) values
  (
    '00000000-0000-4000-8000-000000005011',
    '00000000-0000-4000-8000-000000005001',
    'a3-refresh@example.com', 'A3 Refresh', 'active', null
  ),
  (
    '00000000-0000-4000-8000-000000005012',
    '00000000-0000-4000-8000-000000005002',
    'a3-revoked-refresh@example.com', null, 'revoked',
    pg_catalog.transaction_timestamp()
  );

insert into app.companies (
  id, name, slug, status, time_zone, created_by_member_id
) values
  (
    '00000000-0000-4000-8000-000000005021', 'Refresh Company',
    'refresh-company', 'active', 'UTC',
    '00000000-0000-4000-8000-000000005011'
  ),
  (
    '00000000-0000-4000-8000-000000005022', 'Human Company',
    'human-company', 'active', 'UTC',
    '00000000-0000-4000-8000-000000005011'
  ),
  (
    '00000000-0000-4000-8000-000000005023', 'Legacy Company',
    'legacy-company', 'active', 'UTC',
    '00000000-0000-4000-8000-000000005011'
  ),
  (
    '00000000-0000-4000-8000-000000005024', 'Scheduled Company',
    'scheduled-company', 'active', 'UTC',
    '00000000-0000-4000-8000-000000005011'
  );

insert into app.company_brains (id, company_id) values
  (
    '00000000-0000-4000-8000-000000005031',
    '00000000-0000-4000-8000-000000005021'
  ),
  (
    '00000000-0000-4000-8000-000000005032',
    '00000000-0000-4000-8000-000000005022'
  ),
  (
    '00000000-0000-4000-8000-000000005033',
    '00000000-0000-4000-8000-000000005023'
  ),
  (
    '00000000-0000-4000-8000-000000005034',
    '00000000-0000-4000-8000-000000005024'
  );

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id, status,
  published_at
) values
  (
    '00000000-0000-4000-8000-000000005061', 'company_brain',
    '00000000-0000-4000-8000-000000005031',
    'provena/company-brain.generate.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000005081","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000005061","companyId":"00000000-0000-4000-8000-000000005021","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000005071"}'::jsonb,
    1, 'a3-refresh-initial',
    '00000000-0000-4000-8000-000000005081', 'succeeded',
    pg_catalog.transaction_timestamp() - interval '2 months'
  ),
  (
    '00000000-0000-4000-8000-000000005062', 'company_brain',
    '00000000-0000-4000-8000-000000005034',
    'provena/company-brain.generate.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000005082","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000005062","companyId":"00000000-0000-4000-8000-000000005024","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000005072"}'::jsonb,
    1, 'a3-scheduled-initial',
    '00000000-0000-4000-8000-000000005082', 'succeeded',
    pg_catalog.transaction_timestamp() - interval '2 months'
  );

select throws_ok(
  $$update app.outbox_events
    set causation_id = '00000000-0000-4000-8000-000000005061'
    where id = '00000000-0000-4000-8000-000000005061'$$,
  '23514', 'Company Brain outbox causation is inconsistent.',
  'a canonical causation column cannot disagree with its envelope'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, output_summary_json,
  correlation_id, started_at, heartbeat_at, completed_at,
  execution_attempt_count, trigger_kind, workflow_outbox_event_id
) values
  (
    '00000000-0000-4000-8000-000000005071',
    'generate-company-brain-v1', 'interactive', 'company_brain',
    '00000000-0000-4000-8000-000000005031', 'succeeded', 1,
    'a3-refresh-initial-job',
    '{"companyId":"00000000-0000-4000-8000-000000005021","companyBrainId":"00000000-0000-4000-8000-000000005031"}'::jsonb,
    '{"versionId":"00000000-0000-4000-8000-000000005041"}'::jsonb,
    '00000000-0000-4000-8000-000000005081',
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.transaction_timestamp() - interval '2 months',
    1, 'initial', '00000000-0000-4000-8000-000000005061'
  ),
  (
    '00000000-0000-4000-8000-000000005072',
    'generate-company-brain-v1', 'interactive', 'company_brain',
    '00000000-0000-4000-8000-000000005034', 'succeeded', 1,
    'a3-scheduled-initial-job',
    '{"companyId":"00000000-0000-4000-8000-000000005024","companyBrainId":"00000000-0000-4000-8000-000000005034"}'::jsonb,
    '{"versionId":"00000000-0000-4000-8000-000000005044"}'::jsonb,
    '00000000-0000-4000-8000-000000005082',
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.transaction_timestamp() - interval '2 months',
    1, 'initial', '00000000-0000-4000-8000-000000005062'
  );

insert into app.ai_runs (
  id, capability, prompt_version_id, provider, model, status,
  idempotency_key, input_manifest_json, output_json, output_schema_version,
  started_at, completed_at, job_run_id, execution_attempt_number,
  usage_measurement_status, cost_calculation_status
) values
  (
    '00000000-0000-4000-8000-000000005091',
    'company_brain_generation',
    (select id from app.ai_prompt_versions
      where capability = 'company_brain_generation' and activated_at is not null
        and retired_at is null),
    'openai', 'gpt-5-mini', 'succeeded', 'a3-refresh-initial-run',
    '{}'::jsonb, '{}'::jsonb, 1,
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.transaction_timestamp() - interval '2 months',
    '00000000-0000-4000-8000-000000005071', 1, 'reported', 'unknown'
  ),
  (
    '00000000-0000-4000-8000-000000005092',
    'company_brain_generation',
    (select id from app.ai_prompt_versions
      where capability = 'company_brain_generation' and activated_at is not null
        and retired_at is null),
    'openai', 'gpt-5-mini', 'succeeded', 'a3-scheduled-initial-run',
    '{}'::jsonb, '{}'::jsonb, 1,
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.transaction_timestamp() - interval '2 months',
    '00000000-0000-4000-8000-000000005072', 1, 'reported', 'unknown'
  );

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, ai_run_id, created_by_member_id
) values
  (
    '00000000-0000-4000-8000-000000005041',
    '00000000-0000-4000-8000-000000005031', 1, 'ai', 2,
    pg_catalog.repeat('a', 64),
    pg_catalog.jsonb_build_object(
      'what_they_do', pg_catalog.jsonb_build_object('coverage','supported','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'stage_and_funding', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'competitor', pg_catalog.jsonb_build_object('coverage','supported','provenance','mixed','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason','CPL correction'),
      'talent_source', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'selling_point', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null)
    ),
    '00000000-0000-4000-8000-000000005091', null
  ),
  (
    '00000000-0000-4000-8000-000000005042',
    '00000000-0000-4000-8000-000000005032', 1, 'human_edit', 2,
    pg_catalog.repeat('b', 64),
    '{
      "what_they_do":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Cleared"},
      "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Cleared"},
      "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Cleared"},
      "talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Cleared"},
      "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Cleared"}
    }'::jsonb,
    null, '00000000-0000-4000-8000-000000005011'
  ),
  (
    '00000000-0000-4000-8000-000000005043',
    '00000000-0000-4000-8000-000000005033', 1, 'human_edit', 2,
    pg_catalog.repeat('e', 64),
    pg_catalog.jsonb_build_object(
      'what_they_do', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'stage_and_funding', pg_catalog.jsonb_build_object('coverage','unknown','provenance','cpl_edited','researched_at',null,'human_edit_reason','CPL cleared'),
      'competitor', pg_catalog.jsonb_build_object('coverage','unknown','provenance','cpl_edited','researched_at',null,'human_edit_reason','CPL cleared'),
      'talent_source', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'selling_point', pg_catalog.jsonb_build_object('coverage','unknown','provenance','legacy_unverified','researched_at',null,'human_edit_reason',null)
    ),
    null, '00000000-0000-4000-8000-000000005011'
  ),
  (
    '00000000-0000-4000-8000-000000005044',
    '00000000-0000-4000-8000-000000005034', 1, 'ai', 2,
    pg_catalog.repeat('f', 64),
    pg_catalog.jsonb_build_object(
      'what_they_do', pg_catalog.jsonb_build_object('coverage','supported','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'stage_and_funding', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'competitor', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'talent_source', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null),
      'selling_point', pg_catalog.jsonb_build_object('coverage','unknown','provenance','ai_researched','researched_at',pg_catalog.transaction_timestamp() - interval '2 months','human_edit_reason',null)
    ),
    '00000000-0000-4000-8000-000000005092', null
  );

insert into app.company_brain_items (
  id, company_brain_version_id, section, display_text, ordinal,
  stable_key, origin_kind, created_by_member_id
) values
  (
    '00000000-0000-4000-8000-000000005051',
    '00000000-0000-4000-8000-000000005041', 'what_they_do',
    'Old machine description.', 0, 'what_they_do:old', 'web_researched', null
  ),
  (
    '00000000-0000-4000-8000-000000005052',
    '00000000-0000-4000-8000-000000005041', 'competitor',
    'Human competitor.', 0, 'competitor:human', 'web_researched', null
  ),
  (
    '00000000-0000-4000-8000-000000005053',
    '00000000-0000-4000-8000-000000005044', 'what_they_do',
    'Scheduled machine description.', 0, 'what_they_do:scheduled',
    'web_researched', null
  );

insert into app.company_brain_sources (
  id, company_brain_version_id, company_brain_item_id, url, title,
  publisher, retrieved_at, content_checksum
) values
  (
    '00000000-0000-4000-8000-000000005101',
    '00000000-0000-4000-8000-000000005041',
    '00000000-0000-4000-8000-000000005051',
    'https://example.com/old', 'Old source', 'example.com',
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.repeat('c', 64)
  ),
  (
    '00000000-0000-4000-8000-000000005102',
    '00000000-0000-4000-8000-000000005041',
    '00000000-0000-4000-8000-000000005052',
    'https://example.com/human', 'Human source', 'example.com',
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.repeat('d', 64)
  ),
  (
    '00000000-0000-4000-8000-000000005103',
    '00000000-0000-4000-8000-000000005044',
    '00000000-0000-4000-8000-000000005053',
    'https://example.com/scheduled', 'Scheduled source', 'example.com',
    pg_catalog.transaction_timestamp() - interval '2 months',
    pg_catalog.repeat('e', 64)
  );

update app.company_brains set
  current_version_id = case id
    when '00000000-0000-4000-8000-000000005031' then '00000000-0000-4000-8000-000000005041'::uuid
    when '00000000-0000-4000-8000-000000005032' then '00000000-0000-4000-8000-000000005042'::uuid
    when '00000000-0000-4000-8000-000000005033' then '00000000-0000-4000-8000-000000005043'::uuid
    else '00000000-0000-4000-8000-000000005044'::uuid end,
  lock_version = 1
where id in (
  '00000000-0000-4000-8000-000000005031',
  '00000000-0000-4000-8000-000000005032',
  '00000000-0000-4000-8000-000000005033',
  '00000000-0000-4000-8000-000000005034'
);

select is(
  (select outcome from private.request_company_brain_refresh(
    '00000000-0000-4000-8000-000000005012',
    '00000000-0000-4000-8000-000000005002',
    '00000000-0000-4000-8000-000000005021', 1,
    '00000000-0000-4000-8000-000000005041', null,
    '00000000-0000-4000-8000-000000005111',
    '00000000-0000-4000-8000-000000005121'
  )), 'actor_forbidden', 'a revoked Member cannot request refresh'
);

select is(
  (select outcome from private.request_company_brain_refresh(
    '00000000-0000-4000-8000-000000005011',
    '00000000-0000-4000-8000-000000005001',
    '00000000-0000-4000-8000-000000005022', 1,
    '00000000-0000-4000-8000-000000005042', null,
    '00000000-0000-4000-8000-000000005112',
    '00000000-0000-4000-8000-000000005122'
  )), 'no_refreshable_sections', 'an all-human Brain cannot request research'
);

create temporary table legacy_refresh_result as
select * from private.request_company_brain_refresh(
  '00000000-0000-4000-8000-000000005011',
  '00000000-0000-4000-8000-000000005001',
  '00000000-0000-4000-8000-000000005023', 1,
  '00000000-0000-4000-8000-000000005043', null,
  '00000000-0000-4000-8000-000000005115',
  '00000000-0000-4000-8000-000000005128'
);

select is((select outcome from legacy_refresh_result), 'created',
  'untouched legacy content can request explicit research without a prior run');

select ok(
  exists (
    select 1
    from app.job_runs job_row
    join legacy_refresh_result result on result.job_id = job_row.id
    join app.outbox_events event_row on event_row.id = result.outbox_event_id
    where job_row.trigger_kind = 'manual_legacy_reresearch'
      and job_row.attempt_number = 1
      and job_row.idempotency_key = 'company-brain.refresh:'
        || '00000000-0000-4000-8000-000000005023:'
        || pg_catalog.to_char(job_row.refresh_bucket, 'YYYY-MM')
      and event_row.idempotency_key =
        'company-brain.generate.requested.v1:' || job_row.id::text
  ),
  'legacy intent uses the monthly logical key and job-based outbox key'
);

update app.outbox_events set status = 'succeeded',
  published_at = pg_catalog.transaction_timestamp()
where id = (select outbox_event_id from legacy_refresh_result);

create temporary table legacy_registration as
select * from private.register_company_brain_workflow_run(
  (select job_id from legacy_refresh_result),
  (select outbox_event_id from legacy_refresh_result), 'refresh-legacy-1'
);

create temporary table legacy_refresh_claim as
select * from private.claim_company_brain_generation(
  (select job_id from legacy_refresh_result),
  (select outbox_event_id from legacy_refresh_result),
  '00000000-0000-4000-8000-000000005129', 120, 'refresh-legacy-1'
);

select ok(
  (select outcome = 'claimed' from legacy_refresh_claim)
    and (select requested_sections from legacy_refresh_claim) = array[
      'what_they_do', 'talent_source', 'selling_point'
    ]::text[],
  'legacy claim includes machine and untouched legacy sections but excludes CPL'
);

create temporary table refresh_result as
select * from private.request_company_brain_refresh(
  '00000000-0000-4000-8000-000000005011',
  '00000000-0000-4000-8000-000000005001',
  '00000000-0000-4000-8000-000000005021', 1,
  '00000000-0000-4000-8000-000000005041', null,
  '00000000-0000-4000-8000-000000005113',
  '00000000-0000-4000-8000-000000005123'
);

select is((select outcome from refresh_result), 'created',
  'a due machine-owned Brain creates refresh intent');

select ok(
  exists (
    select 1 from app.job_runs job_row join refresh_result result
      on result.job_id = job_row.id
    where job_row.trigger_kind = 'manual_refresh'
      and job_row.workload_lane = 'interactive'
      and job_row.attempt_number = 1
      and job_row.idempotency_key = 'company-brain.refresh:'
        || '00000000-0000-4000-8000-000000005021:'
        || pg_catalog.to_char(job_row.refresh_bucket, 'YYYY-MM')
      and job_row.base_company_brain_version_id =
        '00000000-0000-4000-8000-000000005041'
      and job_row.base_company_brain_lock_version = 1
      and job_row.refresh_bucket = pg_catalog.date_trunc(
        'month', pg_catalog.transaction_timestamp() at time zone 'UTC'
      )::date
      and job_row.input_json = '{"companyId":"00000000-0000-4000-8000-000000005021","companyBrainId":"00000000-0000-4000-8000-000000005031"}'::jsonb
  ),
  'manual intent captures its exact base, UTC bucket, and IDs-only input'
);

select ok(
  exists (
    select 1 from app.outbox_events event_row join refresh_result result
      on result.outbox_event_id = event_row.id
    where event_row.event_type = 'provena/company-brain.generate.requested.v1'
      and event_row.idempotency_key =
        'company-brain.generate.requested.v1:' || result.job_id::text
      and event_row.payload_json - array[
        'schemaVersion','correlationId','causationId','outboxEventId',
        'companyId','roleId','candidacyId','recordId'
      ] = '{}'::jsonb
      and event_row.payload_json::text not like '%Refresh Company%'
  ),
  'refresh reuses the registered IDs-only Company envelope'
);

select ok(
  exists (
    select 1 from app.idempotency_records record_row
    where record_row.scope = 'company_brain.refresh.request'
      and record_row.idempotency_key =
        '00000000-0000-4000-8000-000000005113'
      and record_row.expires_at = record_row.started_at + interval '30 days'
      and record_row.request_hash = pg_catalog.encode(extensions.digest(
        pg_catalog.convert_to(pg_catalog.jsonb_build_object(
          'companyId', '00000000-0000-4000-8000-000000005021'::uuid,
          'companyBrainId', '00000000-0000-4000-8000-000000005031'::uuid,
          'expectedCurrentVersionId',
            '00000000-0000-4000-8000-000000005041'::uuid,
          'expectedLockVersion', 1::bigint,
          'expectedTerminalRefreshJobId', null,
          'refreshTrigger', 'manual_refresh',
          'refreshBucket', pg_catalog.date_trunc(
            'month', pg_catalog.transaction_timestamp() at time zone 'UTC'
          )::date
        )::text, 'UTF8'), 'sha256'), 'hex')
  ),
  'web dedupe hashes the exact Brain, trigger, UTC bucket, and CAS for 30 days'
);

select is(
  (select outcome from private.request_company_brain_refresh(
    '00000000-0000-4000-8000-000000005011',
    '00000000-0000-4000-8000-000000005001',
    '00000000-0000-4000-8000-000000005021', 2,
    '00000000-0000-4000-8000-000000005041', null,
    '00000000-0000-4000-8000-000000005113',
    '00000000-0000-4000-8000-000000005124'
  )), 'idempotency_conflict',
  'a reused web UUID rejects changed CAS input instead of replaying'
);

select is(
  (select outcome from private.request_company_brain_refresh(
    '00000000-0000-4000-8000-000000005011',
    '00000000-0000-4000-8000-000000005001',
    '00000000-0000-4000-8000-000000005021', 1,
    '00000000-0000-4000-8000-000000005041', null,
    '00000000-0000-4000-8000-000000005113',
    '00000000-0000-4000-8000-000000005124'
  )), 'replayed', 'manual refresh is replay-safe after creation'
);

select is(
  (select outcome from private.request_company_brain_refresh(
    '00000000-0000-4000-8000-000000005011',
    '00000000-0000-4000-8000-000000005001',
    '00000000-0000-4000-8000-000000005021', 1,
    '00000000-0000-4000-8000-000000005041', null,
    '00000000-0000-4000-8000-000000005114',
    '00000000-0000-4000-8000-000000005125'
  )), 'active_job_exists', 'a second active refresh is rejected'
);

create temporary table scheduled_refresh_result as
select * from private.enqueue_due_company_brain_refreshes(
  25, '00000000-0000-4000-8000-000000005126'
);

select is((select pg_catalog.count(*) from scheduled_refresh_result), 1::bigint,
  'the scheduler selects the due machine Brain but skips active and human Brains');

select ok(
  exists (
    select 1 from scheduled_refresh_result result
    join app.job_runs job_row on job_row.id = result.job_id
    join app.outbox_events event_row on event_row.id = result.outbox_event_id
    where result.company_brain_id = '00000000-0000-4000-8000-000000005034'
      and job_row.trigger_kind = 'scheduled_refresh'
      and job_row.workload_lane = 'bulk'
      and job_row.base_company_brain_version_id =
        '00000000-0000-4000-8000-000000005044'
      and job_row.base_company_brain_lock_version = 1
      and event_row.payload_json ->> 'recordId' = job_row.id::text
  ), 'scheduled intent captures the exact due Brain and IDs-only envelope'
);

select is(
  (select pg_catalog.count(*) from private.enqueue_due_company_brain_refreshes(
    25, '00000000-0000-4000-8000-000000005127'
  )), 0::bigint, 'duplicate scheduler delivery creates no second UTC-bucket intent'
);

update app.outbox_events set status = 'succeeded',
  published_at = pg_catalog.transaction_timestamp()
where id = (select outbox_event_id from refresh_result);

select is(
  (select outcome from private.register_company_brain_workflow_run(
    (select job_id from refresh_result),
    (select outbox_event_id from refresh_result), 'refresh-run-1'
  )), 'registered', 'the existing generator registers refresh intent'
);

create temporary table refresh_claim as
select * from private.claim_company_brain_generation(
  (select job_id from refresh_result),
  (select outbox_event_id from refresh_result),
  '00000000-0000-4000-8000-000000005131', 120, 'refresh-run-1'
);

select is((select outcome from refresh_claim), 'claimed',
  'the shared generator claims a due refresh');

select is(
  (select requested_sections from refresh_claim),
  array['what_they_do','stage_and_funding','talent_source','selling_point']::text[],
  'claim reloads ownership and excludes the CPL-owned section'
);

select is(
  (select pg_catalog.count(*) from app.ai_runs where job_run_id =
    (select job_id from refresh_result)),
  1::bigint, 'claim creates exactly one fenced AI execution'
);

select is(
  (select outcome from private.complete_company_brain_generation(
    (select job_id from refresh_result), (select ai_run_id from refresh_claim),
    '00000000-0000-4000-8000-000000005131', '{}'::jsonb,
    '{
      "canonicalContent":"refresh",
      "contentState":"partial",
      "coverage":{"what_they_do":"supported","stage_and_funding":"unknown","competitor":"unknown","talent_source":"unknown","selling_point":"unknown"},
      "items":[{"ordinal":0,"origin":"web_researched","section":"what_they_do","sourceUrls":["https://example.com/new"],"stableKey":"what_they_do:new","text":"New machine description."}],
      "sources":[{"checksumInput":"new-source","publisher":"example.com","title":"New source","url":"https://example.com/new"}]
    }'::jsonb,
    10, 5, 'reported', 'response-refresh', 1
  )), 'created', 'a grounded refresh appends a merged version'
);

select is(
  (select version_number from app.company_brain_versions where id =
    (select current_version_id from app.company_brains where id =
      '00000000-0000-4000-8000-000000005031')),
  2, 'refresh moves the pointer to one immutable successor'
);

select is(
  (select lock_version from app.company_brains where id =
    '00000000-0000-4000-8000-000000005031'),
  2::bigint, 'refresh advances the aggregate lock exactly once'
);

select is(
  (select display_text from app.company_brain_items where
    company_brain_version_id = (select current_version_id from app.company_brains
      where id = '00000000-0000-4000-8000-000000005031')
    and section = 'competitor'),
  'Human competitor.', 'the human-owned canonical item is preserved'
);

select ok(
  exists (
    select 1 from app.company_brain_items item_row
    join app.company_brain_versions version_row
      on version_row.id = item_row.company_brain_version_id
    where version_row.id = (select current_version_id from app.company_brains
      where id = '00000000-0000-4000-8000-000000005031')
      and item_row.section = 'competitor'
      and item_row.origin_kind = 'web_researched'
      and item_row.parent_item_id = '00000000-0000-4000-8000-000000005052'
      and version_row.section_coverage_json -> 'competitor' ->> 'provenance'
        = 'mixed'
  ),
  'human provenance and item lineage survive the refresh'
);

select ok(
  exists (
    select 1 from app.company_brain_sources source_row
    where source_row.company_brain_version_id = (
      select current_version_id from app.company_brains
      where id = '00000000-0000-4000-8000-000000005031'
    ) and source_row.url = 'https://example.com/human'
      and source_row.title = 'Human source'
      and source_row.content_checksum = pg_catalog.repeat('d', 64)
  ),
  'the protected citation mapping is copied exactly'
);

select is(
  (select display_text from app.company_brain_items where
    company_brain_version_id = (select current_version_id from app.company_brains
      where id = '00000000-0000-4000-8000-000000005031')
    and section = 'what_they_do'),
  'New machine description.', 'supported machine output replaces its section'
);

select ok(
  exists (
    select 1 from app.job_runs where id = (select job_id from refresh_result)
      and status = 'succeeded' and error_code is null
      and output_summary_json ->> 'outcome' = 'created'
      and output_summary_json -> 'replacedSections' = '["what_they_do"]'::jsonb
  ),
  'refresh completion retains bounded telemetry without content'
);

select ok(
  exists (
    select 1 from app.audit_events
    where action = 'company_brain.refresh_completed'
      and resource_id = (select current_version_id from app.company_brains
        where id = '00000000-0000-4000-8000-000000005031')
      and coalesce(before_json, '{}'::jsonb)::text not like '%description%'
      and coalesce(after_json, '{}'::jsonb)::text not like '%description%'
  ),
  'refresh audits contain IDs and counts rather than researched content'
);

select is(
  (select pg_catalog.count(*) from private.enqueue_due_company_brain_refreshes(
    25, '00000000-0000-4000-8000-000000005127'
  )), 0::bigint, 'the same UTC month cannot enqueue a duplicate after success'
);

select is(
  (select pg_catalog.count(*) from app.company_brain_versions
    where company_brain_id = '00000000-0000-4000-8000-000000005031'),
  2::bigint, 'refresh history is append-only'
);

select is(
  (select pg_catalog.count(*) from app.job_runs
    where subject_id = '00000000-0000-4000-8000-000000005032'),
  0::bigint, 'all-human content creates no scheduled job'
);

select ok(
  not exists (
    select 1 from app.audit_events
    where action like 'company_brain.refresh%'
      and (coalesce(before_json, '{}'::jsonb)::text like '%Human competitor%'
        or coalesce(after_json, '{}'::jsonb)::text like '%Human competitor%')
  ),
  'refresh request and completion audits remain content-free'
);

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id, status,
  published_at
) values
  (
    '00000000-0000-4000-8000-000000005141', 'company_brain',
    '00000000-0000-4000-8000-000000005031',
    'provena/company-brain.generate.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000005143","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000005141","companyId":"00000000-0000-4000-8000-000000005021","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000005142"}'::jsonb,
    1, 'a3-refresh-no-change',
    '00000000-0000-4000-8000-000000005143', 'succeeded',
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000005151', 'company_brain',
    '00000000-0000-4000-8000-000000005031',
    'provena/company-brain.generate.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000005153","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000005151","companyId":"00000000-0000-4000-8000-000000005021","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000005152"}'::jsonb,
    1, 'company-brain.generate.requested.v1:00000000-0000-4000-8000-000000005152',
    '00000000-0000-4000-8000-000000005153', 'succeeded',
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000005161', 'company_brain',
    '00000000-0000-4000-8000-000000005032',
    'provena/company-brain.generate.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000005163","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000005161","companyId":"00000000-0000-4000-8000-000000005022","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000005162"}'::jsonb,
    1, 'a3-refresh-human-skip',
    '00000000-0000-4000-8000-000000005163', 'succeeded',
    pg_catalog.transaction_timestamp()
  );

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id,
  trigger_kind, base_company_brain_version_id,
  base_company_brain_lock_version, refresh_bucket,
  workflow_outbox_event_id
) values
  (
    '00000000-0000-4000-8000-000000005142',
    'generate-company-brain-v1', 'interactive', 'company_brain',
    '00000000-0000-4000-8000-000000005031', 'pending', 1,
    'a3-refresh-no-change-job',
    '{"companyId":"00000000-0000-4000-8000-000000005021","companyBrainId":"00000000-0000-4000-8000-000000005031"}'::jsonb,
    '00000000-0000-4000-8000-000000005143', 'manual_refresh',
    (select current_version_id from app.company_brains
      where id = '00000000-0000-4000-8000-000000005031'),
    2, pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
    '00000000-0000-4000-8000-000000005141'
  ),
  (
    '00000000-0000-4000-8000-000000005162',
    'generate-company-brain-v1', 'bulk', 'company_brain',
    '00000000-0000-4000-8000-000000005032', 'pending', 1,
    'a3-refresh-human-skip-job',
    '{"companyId":"00000000-0000-4000-8000-000000005022","companyBrainId":"00000000-0000-4000-8000-000000005032"}'::jsonb,
    '00000000-0000-4000-8000-000000005163', 'scheduled_refresh',
    '00000000-0000-4000-8000-000000005042', 1,
    pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
    '00000000-0000-4000-8000-000000005161'
  );

select is(
  (select outcome from private.register_company_brain_workflow_run(
    '00000000-0000-4000-8000-000000005142',
    '00000000-0000-4000-8000-000000005141', 'refresh-no-change'
  )), 'registered', 'an identical refresh registers through the shared worker'
);

create temporary table no_change_claim as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000005142',
  '00000000-0000-4000-8000-000000005141',
  '00000000-0000-4000-8000-000000005144', 120, 'refresh-no-change'
);

select is(
  (select outcome from private.complete_company_brain_generation(
    '00000000-0000-4000-8000-000000005142',
    (select ai_run_id from no_change_claim),
    '00000000-0000-4000-8000-000000005144', '{}'::jsonb,
    '{
      "canonicalContent":"identical",
      "contentState":"partial",
      "coverage":{"what_they_do":"supported","stage_and_funding":"unknown","competitor":"unknown","talent_source":"unknown","selling_point":"unknown"},
      "items":[{"ordinal":0,"origin":"web_researched","section":"what_they_do","sourceUrls":["https://example.com/new"],"stableKey":"what_they_do:new","text":"New machine description."}],
      "sources":[{"checksumInput":"new-source","publisher":"example.com","title":"New source","url":"https://example.com/new"}]
    }'::jsonb,
    7, 3, 'reported', 'response-no-change', 1
  )), 'no_change', 'identical applied content succeeds without a version'
);

select is(
  (select pg_catalog.count(*) from app.company_brain_versions
    where company_brain_id = '00000000-0000-4000-8000-000000005031'),
  2::bigint, 'no-change completion does not append redundant history'
);

select ok(
  exists (
    select 1 from app.job_runs job_row join app.ai_runs run_row
      on run_row.job_run_id = job_row.id
    where job_row.id = '00000000-0000-4000-8000-000000005142'
      and job_row.status = 'succeeded'
      and job_row.output_summary_json ->> 'outcome' = 'no_change'
      and run_row.status = 'succeeded' and run_row.input_token_count = 7
      and run_row.output_token_count = 3
  ), 'no-change retains terminal run and usage evidence'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id,
  trigger_kind, base_company_brain_version_id,
  base_company_brain_lock_version, refresh_bucket,
  workflow_outbox_event_id
) values (
  '00000000-0000-4000-8000-000000005152',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000005031', 'pending', 2,
  'company-brain.refresh:00000000-0000-4000-8000-000000005021:'
    || pg_catalog.to_char(
      pg_catalog.date_trunc(
        'month', pg_catalog.transaction_timestamp() at time zone 'UTC'
      )::date,
      'YYYY-MM'
    ),
  '{"companyId":"00000000-0000-4000-8000-000000005021","companyBrainId":"00000000-0000-4000-8000-000000005031"}'::jsonb,
  '00000000-0000-4000-8000-000000005153', 'scheduled_refresh',
  '00000000-0000-4000-8000-000000005041', 1,
  pg_catalog.date_trunc(
    'month', pg_catalog.transaction_timestamp() at time zone 'UTC'
  )::date,
  '00000000-0000-4000-8000-000000005151'
);

select is(
  (select outcome from private.register_company_brain_workflow_run(
    '00000000-0000-4000-8000-000000005152',
    '00000000-0000-4000-8000-000000005151', 'refresh-stale'
  )), 'registered', 'a stale captured intent can still reach claim'
);

select is(
  (select outcome from private.claim_company_brain_generation(
    '00000000-0000-4000-8000-000000005152',
    '00000000-0000-4000-8000-000000005151',
    '00000000-0000-4000-8000-000000005154', 120, 'refresh-stale'
  )), 'stale_superseded', 'claim cancels an obsolete base before provider work'
);

select is(
  (select pg_catalog.count(*) from app.ai_runs where job_run_id =
    '00000000-0000-4000-8000-000000005152'),
  0::bigint, 'a stale preclaim creates no AI execution'
);

create temporary table stale_successor as
select * from private.request_company_brain_refresh(
  '00000000-0000-4000-8000-000000005011',
  '00000000-0000-4000-8000-000000005001',
  '00000000-0000-4000-8000-000000005021', 2,
  (select current_version_id from app.company_brains
    where id = '00000000-0000-4000-8000-000000005031'),
  '00000000-0000-4000-8000-000000005152',
  '00000000-0000-4000-8000-000000005171',
  '00000000-0000-4000-8000-000000005181'
);

select is(
  (select outcome from stale_successor), 'created',
  'a stale refresh can create one exact successor in the same bucket'
);

select ok(
  exists (
    select 1
    from app.job_runs successor
    join app.job_runs prior
      on prior.id = '00000000-0000-4000-8000-000000005152'
    join app.outbox_events event_row
      on event_row.id = successor.workflow_outbox_event_id
    where successor.id = (select job_id from stale_successor)
      and successor.attempt_number = prior.attempt_number + 1
      and successor.idempotency_key = 'company-brain.refresh:'
        || '00000000-0000-4000-8000-000000005021:'
        || pg_catalog.to_char(prior.refresh_bucket, 'YYYY-MM')
      and successor.idempotency_key = prior.idempotency_key
      and event_row.idempotency_key =
        'company-brain.generate.requested.v1:' || successor.id::text
      and event_row.causation_id = prior.workflow_outbox_event_id
  ),
  'a terminal successor keeps the monthly key and increments its attempt once'
);

update app.job_runs set status = 'failed',
  completed_at = pg_catalog.transaction_timestamp(),
  error_code = 'provider_timeout'
where id = (select job_id from stale_successor);

select is(
  (select outcome from private.request_company_brain_refresh(
    '00000000-0000-4000-8000-000000005011',
    '00000000-0000-4000-8000-000000005001',
    '00000000-0000-4000-8000-000000005021', 2,
    (select current_version_id from app.company_brains
      where id = '00000000-0000-4000-8000-000000005031'),
    '00000000-0000-4000-8000-000000005152',
    '00000000-0000-4000-8000-000000005172',
    '00000000-0000-4000-8000-000000005182'
  )), 'conflict', 'one terminal refresh cannot fork multiple successors'
);

create temporary table chained_successor as
select * from private.request_company_brain_refresh(
  '00000000-0000-4000-8000-000000005011',
  '00000000-0000-4000-8000-000000005001',
  '00000000-0000-4000-8000-000000005021', 2,
  (select current_version_id from app.company_brains
    where id = '00000000-0000-4000-8000-000000005031'),
  (select job_id from stale_successor),
  '00000000-0000-4000-8000-000000005173',
  '00000000-0000-4000-8000-000000005183'
);

select is((select outcome from chained_successor), 'created',
  'a failed successor remains retryable through its own identity');

select ok(
  exists (
    select 1 from app.job_runs chained
    join app.job_runs prior on prior.id = (select job_id from stale_successor)
    where chained.id = (select job_id from chained_successor)
      and chained.attempt_number = prior.attempt_number + 1
      and chained.attempt_number = 4
      and chained.idempotency_key = prior.idempotency_key
  ),
  'successive terminal retries advance the same bounded monthly chain'
);

update app.outbox_events set status = 'succeeded',
  published_at = pg_catalog.transaction_timestamp()
where id = (select outbox_event_id from chained_successor);

select is(
  (select outcome from private.register_company_brain_workflow_run(
    (select job_id from chained_successor),
    (select outbox_event_id from chained_successor), 'refresh-edit-race'
  )), 'registered', 'an exact terminal retry registers before its race'
);

create temporary table edit_race_claim as
select * from private.claim_company_brain_generation(
  (select job_id from chained_successor),
  (select outbox_event_id from chained_successor),
  '00000000-0000-4000-8000-000000005174', 120, 'refresh-edit-race'
);

select is((select outcome from edit_race_claim), 'claimed',
  'the exact retry claims against its captured current version');

insert into app.company_brain_versions (
  id, company_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000005045',
  '00000000-0000-4000-8000-000000005031', 3,
  (select current_version_id from app.company_brains
    where id = '00000000-0000-4000-8000-000000005031'),
  'human_edit', 2, pg_catalog.repeat('9', 64),
  '{
    "what_they_do":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"CPL cleared"},
    "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"CPL cleared"},
    "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"CPL cleared"},
    "talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"CPL cleared"},
    "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"CPL cleared"}
  }'::jsonb,
  '00000000-0000-4000-8000-000000005011'
);

update app.company_brains set
  current_version_id = '00000000-0000-4000-8000-000000005045',
  lock_version = 3
where id = '00000000-0000-4000-8000-000000005031';

select is(
  (select outcome from private.complete_company_brain_generation(
    (select job_id from chained_successor),
    (select ai_run_id from edit_race_claim),
    '00000000-0000-4000-8000-000000005174', '{}'::jsonb,
    '{
      "canonicalContent":"late refresh",
      "contentState":"partial",
      "coverage":{"what_they_do":"supported","stage_and_funding":"unknown","competitor":"unknown","talent_source":"unknown","selling_point":"unknown"},
      "items":[{"ordinal":0,"origin":"web_researched","section":"what_they_do","sourceUrls":["https://example.com/late"],"stableKey":"what_they_do:late","text":"Late machine description."}],
      "sources":[{"checksumInput":"late-source","publisher":"example.com","title":"Late source","url":"https://example.com/late"}]
    }'::jsonb,
    9, 4, 'reported', 'response-late', 1
  )), 'stale_superseded',
  'a human pointer change wins over late researched completion'
);

select ok(
  (select current_version_id = '00000000-0000-4000-8000-000000005045'
    and lock_version = 3 from app.company_brains
    where id = '00000000-0000-4000-8000-000000005031')
  and (select pg_catalog.count(*) = 3 from app.company_brain_versions
    where company_brain_id = '00000000-0000-4000-8000-000000005031'),
  'late completion appends no version and leaves the human pointer exact'
);

select ok(
  exists (
    select 1 from app.job_runs job_row join app.ai_runs run_row
      on run_row.job_run_id = job_row.id
    where job_row.id = (select job_id from chained_successor)
      and job_row.status = 'cancelled'
      and job_row.error_code = 'stale_superseded'
      and run_row.status = 'cancelled'
      and run_row.error_code = 'stale_superseded'
      and run_row.input_token_count = 9
      and run_row.output_token_count = 4
  ), 'the losing refresh retains bounded terminal usage evidence'
);

select is(
  (select outcome from private.register_company_brain_workflow_run(
    '00000000-0000-4000-8000-000000005162',
    '00000000-0000-4000-8000-000000005161', 'refresh-human-skip'
  )), 'registered', 'an already-persisted all-human intent registers safely'
);

select is(
  (select outcome from private.claim_company_brain_generation(
    '00000000-0000-4000-8000-000000005162',
    '00000000-0000-4000-8000-000000005161',
    '00000000-0000-4000-8000-000000005164', 120, 'refresh-human-skip'
  )), 'no_eligible_sections', 'claim skips when every section is now human-owned'
);

select ok(
  exists (
    select 1 from app.job_runs where id =
      '00000000-0000-4000-8000-000000005162'
      and status = 'succeeded' and error_code is null
      and output_summary_json ->> 'outcome' = 'no_refreshable_sections'
  ) and not exists (
    select 1 from app.ai_runs where job_run_id =
      '00000000-0000-4000-8000-000000005162'
  ), 'all-human claim finalizes skipped without a provider execution'
);

update app.job_runs set
  lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = (select job_id from legacy_refresh_result);

create temporary table expired_refresh_recovery as
select * from private.recover_company_brain_generations(25);

select is(
  (select outcome from expired_refresh_recovery
    where job_id = (select job_id from legacy_refresh_result)),
  'requeued_expired', 'an expired legacy refresh lease receives one recovery event'
);

select ok(
  exists (
    select 1 from app.job_runs job_row
    where job_row.id = (select job_id from legacy_refresh_result)
      and job_row.status = 'pending'
      and job_row.error_code = 'claim_lease_expired'
  ) and exists (
    select 1 from app.ai_runs run_row
    where run_row.id = (select ai_run_id from legacy_refresh_claim)
      and run_row.status = 'cancelled'
  ), 'lease recovery clears the job fence and retains the abandoned AI run'
);

select ok(
  exists (
    select 1 from expired_refresh_recovery recovery
    join app.outbox_events event_row on event_row.id = recovery.outbox_event_id
    where recovery.job_id = (select job_id from legacy_refresh_result)
      and event_row.status = 'pending'
      and event_row.causation_id =
        (select outbox_event_id from legacy_refresh_result)
      and event_row.payload_json ->> 'causationId' =
        (select outbox_event_id::text from legacy_refresh_result)
  ), 'refresh lease recovery preserves causal publication history'
);

select * from finish();
rollback;
