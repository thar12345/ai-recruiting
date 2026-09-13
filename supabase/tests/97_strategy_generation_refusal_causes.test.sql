-- PRO-203: a refused Strategy generation attempt keeps its closed sub-code, a
-- refused first candidate is retried within the refinement budget, a job fails
-- only when every candidate of its cycle was refused, and a route left out of
-- range by a refused regeneration records that refusal. Synthetic data only;
-- no provider call.
begin;

select no_plan();

create function pg_temp.r203_id(n integer)
returns uuid language sql immutable as $function$
  select ('a2030000-0000-4000-9000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid
$function$;

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260913130100'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the refusal-cause revision preserves the runtime compatibility floor'
);

select ok(
  (select pg_catalog.bool_and(relation.relrowsecurity)
    from pg_catalog.pg_class relation
    where relation.oid in ('app.strategy_generation_attempt_refusals'::regclass,
      'app.strategy_generation_refinement_advances'::regclass))
  and pg_catalog.has_table_privilege('provena_backup',
    'app.strategy_generation_attempt_refusals', 'SELECT')
  and pg_catalog.has_table_privilege('provena_backup',
    'app.strategy_generation_refinement_advances', 'SELECT')
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    cross join pg_catalog.unnest(array[
      'app.strategy_generation_attempt_refusals',
      'app.strategy_generation_refinement_advances'
    ]) relation(name)
    where pg_catalog.has_table_privilege(caller.role_name, relation.name,
      'SELECT,INSERT,UPDATE,DELETE')
  ),
  'refusal and advance evidence is RLS-protected and readable only by backup'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.fail_strategy_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text,text)',
    'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.fail_strategy_generation_after_refusals(uuid,uuid)', 'EXECUTE')
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.fail_strategy_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text,text)',
      'private.fail_strategy_generation_after_refusals(uuid,uuid)',
      'private.strategy_generation_job_refusals(uuid)'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'public','anon','authenticated','provena_web','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name, signature.value, 'EXECUTE')
  )
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.strategy_generation_job_refusals(uuid)', 'EXECUTE'),
  'the refusal doors are worker-only and the projection helper has no caller'
);

select hasnt_function('private', 'pro_203_refusal_patch_function',
  'the migration-local patch helper is dropped');

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_role_strategy_workspace(uuid,uuid,uuid)'::regprocedure),
    'strategy_generation_job_refusals') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.strategy_version_generation_route_pools(uuid)'::regprocedure),
    'refinement_validation_error_code') > 0,
  'the workspace reads refusals and route pool refinement outcomes'
);

-- Three Roles with approved and ready Brains, each with one generation job
-- pinned to the seeded Filters V3 generation prompt.
reset role;
insert into auth.users(id) values (pg_temp.r203_id(1));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name, status)
values (pg_temp.r203_id(10), pg_temp.r203_id(1), 'pro203@example.test',
  'PRO-203 synthetic CPL', 'active');
insert into app.companies(id, name, slug, status, time_zone, created_by_member_id)
values (pg_temp.r203_id(20), 'PRO-203 Company', 'pro-203-company', 'active', 'UTC',
  pg_temp.r203_id(10));
insert into app.roles(id, company_id, title, status, weekly_approval_target,
  created_by_member_id)
select pg_temp.r203_id(base), pg_temp.r203_id(20), title, 'draft', 3,
  pg_temp.r203_id(10)
from (values (100, 'Refused Platform Engineer'), (200, 'Failed Platform Engineer'),
  (300, 'Refined Platform Engineer')) fixture(base, title);
-- Settling the deferred Role triggers creates each Role's Strategy root.
set constraints all immediate;
set constraints all deferred;
insert into app.company_brains(id, company_id) values (pg_temp.r203_id(43), pg_temp.r203_id(20));
insert into app.company_brain_versions(id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
select pg_temp.r203_id(44), pg_temp.r203_id(43), 1, 'human_edit', 2, repeat('b', 64),
  pg_catalog.jsonb_object_agg(section, pg_catalog.jsonb_build_object('coverage', 'unknown',
    'provenance', 'cpl_edited', 'researched_at', null, 'human_edit_reason', 'No verified fact.')),
  pg_temp.r203_id(10)
from pg_catalog.unnest(array['what_they_do','stage_and_funding','competitor',
  'talent_source','selling_point']) section;
update app.company_brains set current_version_id = pg_temp.r203_id(44)
where id = pg_temp.r203_id(43);

create function pg_temp.r203_role_brain(p_base integer)
returns void language plpgsql volatile as $function$
begin
  insert into app.role_brains(id, role_id)
  values (pg_temp.r203_id(p_base + 1), pg_temp.r203_id(p_base));
  insert into app.role_brain_versions(id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id)
  values (pg_temp.r203_id(p_base + 2), pg_temp.r203_id(p_base + 1), 1, 'human_edit', 1,
    repeat('a', 64),
    '{"must_have":"covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}',
    pg_temp.r203_id(10));
  insert into app.role_brain_items(id, role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id, evidence_exemption_reason)
  values (pg_temp.r203_id(p_base + 3), pg_temp.r203_id(p_base + 2), 'must_have:backend',
    'must_have', 'Production backend experience.', 0, 'human_authored',
    pg_temp.r203_id(10), 'Synthetic pgTAP fact.');
  insert into app.role_brain_approvals(role_brain_version_id, approved_by_member_id, approved_at)
  values (pg_temp.r203_id(p_base + 2), pg_temp.r203_id(10), pg_catalog.transaction_timestamp());
  update app.role_brains set current_version_id = pg_temp.r203_id(p_base + 2),
    latest_approved_version_id = pg_temp.r203_id(p_base + 2), lock_version = 1
  where id = pg_temp.r203_id(p_base + 1);
end
$function$;
select pg_temp.r203_role_brain(100);
select pg_temp.r203_role_brain(200);
select pg_temp.r203_role_brain(300);

update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
where capability = 'strategy_generation' and activated_at is not null and retired_at is null;
insert into app.ai_prompt_versions(id, capability, version_number, provider,
  model_default, prompt_template, output_schema_json, schema_hash, activated_at)
values (pg_temp.r203_id(50), 'strategy_generation', 900203001, 'testkit',
  'strategy-generator-fake', 'Synthetic local-only Strategy prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}',
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
  pg_catalog.transaction_timestamp());

create temporary table r203_jobs on commit drop as
select label, request.job_id, request.outbox_event_id, request.correlation_id,
  request.outcome
from (values ('a', 100), ('b', 200), ('c', 300)) fixture(label, base)
cross join lateral private.request_strategy_generation(pg_temp.r203_id(10),
  pg_temp.r203_id(1), pg_temp.r203_id(base), pg_temp.r203_id(base + 2),
  pg_temp.r203_id(44), null, 0, pg_temp.r203_id(base + 50),
  pg_temp.r203_id(base + 50)) request;
select is((select pg_catalog.string_agg(outcome, ',' order by label) from r203_jobs),
  'created,created,created',
  'three synthetic requests create generation intent');
select job_id as r203_job_a, outbox_event_id as r203_outbox_a, correlation_id as r203_corr_a
from r203_jobs where label = 'a' \gset
select job_id as r203_job_b, outbox_event_id as r203_outbox_b, correlation_id as r203_corr_b
from r203_jobs where label = 'b' \gset
select job_id as r203_job_c, outbox_event_id as r203_outbox_c, correlation_id as r203_corr_c
from r203_jobs where label = 'c' \gset

update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
where id = pg_temp.r203_id(50);
update app.ai_prompt_versions set activated_at = pg_catalog.transaction_timestamp()
where capability = 'strategy_generation' and version_number = 9;
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.strategy_generation_jobs as detail_row
set prompt_version_id = prompt_row.id, prompt_schema_hash = prompt_row.schema_hash
from app.ai_prompt_versions as prompt_row
where prompt_row.capability = 'strategy_generation' and prompt_row.version_number = 9
  and detail_row.job_run_id in (select job_id from r203_jobs);
reset role;
reset session_replication_role;
set local role provena_migrator;

select pg_catalog.count(*) from private.claim_outbox_events(3, 300, 'pgtap-r203',
  pg_temp.r203_id(52), array['provena/strategy.generate.requested.v1']);
select pg_catalog.count(*) from r203_jobs,
  lateral private.mark_outbox_published(outbox_event_id, pg_temp.r203_id(52),
    outbox_event_id, pg_catalog.transaction_timestamp());
select pg_catalog.count(*) from r203_jobs,
  lateral private.register_strategy_workflow_run(job_id, outbox_event_id,
    'pgtap-r203-' || label, correlation_id);
select ai_run_id as r203_run_a from private.claim_strategy_generation(
  :'r203_job_a'::uuid, :'r203_outbox_a'::uuid, 'pgtap-r203-a',
  :'r203_corr_a'::uuid, pg_temp.r203_id(90), 120) \gset
select ai_run_id as r203_run_b from private.claim_strategy_generation(
  :'r203_job_b'::uuid, :'r203_outbox_b'::uuid, 'pgtap-r203-b',
  :'r203_corr_b'::uuid, pg_temp.r203_id(91), 120) \gset
select ai_run_id as r203_run_c from private.claim_strategy_generation(
  :'r203_job_c'::uuid, :'r203_outbox_c'::uuid, 'pgtap-r203-c',
  :'r203_corr_c'::uuid, pg_temp.r203_id(92), 120) \gset

-- Job A: a refused first candidate is retried, and the job fails with the
-- last refusal's codes once no candidate of the cycle was valid.
select is(
  private.record_strategy_generation_candidate(:'r203_job_a'::uuid, pg_temp.r203_id(90),
    :'r203_run_a'::uuid, 0, 'invalid', null, null, null, 120, 40, 'reported',
    'synthetic-refused-a0', 'strategy_sources_invalid',
    'strategy_anti_pattern_coverage_invalid') ->> 'outcome',
  'recorded',
  'a refused first candidate is recorded with its closed sub-code'
);
select ok((
  select run_row.status::text = 'failed'
    and run_row.error_code = 'strategy_sources_invalid'
    and run_row.input_token_count = 120
  from app.ai_runs run_row where run_row.id = :'r203_run_a'::uuid),
  'the refused first attempt settles its AI run with its usage');
select is(
  private.load_strategy_generation_refinement(:'r203_job_a'::uuid, pg_temp.r203_id(90))
    ->> 'candidateStatus',
  'invalid', 'the refinement position names the refused first candidate'
);
select is(
  private.fail_strategy_generation_after_refusals(:'r203_job_a'::uuid, pg_temp.r203_id(99)),
  '{"outcome":"claim_lost"}'::jsonb,
  'another claim cannot fail the job'
);
select private.advance_strategy_generation_refinement(:'r203_job_a'::uuid,
  pg_temp.r203_id(90), :'r203_corr_a'::uuid) as r203_a_retry \gset
select is(
  :'r203_a_retry'::jsonb - 'aiRunId',
  '{"outcome":"advanced","executionAttemptNumber":2,"iteration":1,"refinementCycle":1}'::jsonb,
  'a refused first candidate is retried as the next iteration of its cycle'
);
select ok(exists (
  select 1 from app.strategy_generation_refinement_advances advance_row
  where advance_row.job_run_id = :'r203_job_a'::uuid
    and advance_row.execution_attempt_number = 2
    and advance_row.refinement_cycle = 1 and advance_row.iteration = 1),
  'the advanced attempt records its cycle and iteration');
select is(
  private.load_strategy_generation_refinement(:'r203_job_a'::uuid, pg_temp.r203_id(90))
    - 'aiRunId',
  '{"outcome":"current","refinementCycle":1,"iteration":1,"executionAttemptNumber":2,"aiRunStatus":"processing","candidateId":null,"candidateStatus":null}'::jsonb,
  'the retry is the next iteration of the same cycle, not a new cycle'
);
select is(
  private.fail_strategy_generation_after_refusals(:'r203_job_a'::uuid, pg_temp.r203_id(90)),
  '{"outcome":"not_refused"}'::jsonb,
  'a job whose latest attempt is still processing is not failed'
);
select is(
  private.record_strategy_generation_candidate(:'r203_job_a'::uuid, pg_temp.r203_id(90),
    (:'r203_a_retry'::jsonb ->> 'aiRunId')::uuid, 1, 'invalid', null, null, null,
    130, 45, 'reported', 'synthetic-refused-a1', 'strategy_output_invalid',
    'strategy_mapping_invalid') ->> 'outcome',
  'recorded',
  'the refused retry is recorded'
);
select throws_ok(
  pg_catalog.format($$delete from app.strategy_generation_refinement_advances
    where job_run_id = %L::uuid$$, :'r203_job_a'),
  '55000', 'Strategy generation refinement advances are immutable.',
  'advance evidence cannot be deleted'
);
select is(
  private.fail_strategy_generation_after_refusals(:'r203_job_a'::uuid, pg_temp.r203_id(90)),
  '{"outcome":"failed","errorCode":"strategy_output_invalid","validationErrorCode":"strategy_mapping_invalid"}'::jsonb,
  'a cycle whose every candidate was refused fails with the last refusal''s codes'
);
select ok((
  select job_row.status::text = 'failed'
    and job_row.error_code = 'strategy_output_invalid'
    and job_row.claim_token is null and job_row.completed_at is not null
  from app.job_runs job_row where job_row.id = :'r203_job_a'::uuid),
  'the job is terminally failed without a claim');
select is(
  private.strategy_generation_job_refusals(:'r203_job_a'::uuid),
  '[{"executionAttemptNumber":1,"iteration":0,"errorCode":"strategy_sources_invalid","validationErrorCode":"strategy_anti_pattern_coverage_invalid"},{"executionAttemptNumber":2,"iteration":1,"errorCode":"strategy_output_invalid","validationErrorCode":"strategy_mapping_invalid"}]'::jsonb,
  'every refused attempt is projected in attempt order'
);

-- Job B: a failure outside refinement keeps its sub-code.
select throws_ok(
  pg_catalog.format($$select * from private.fail_strategy_generation(%L::uuid, %L::uuid,
    %L::uuid, 'strategy_sources_invalid', false, 0, 0, 'unknown', null, 'Not closed')$$,
    :'r203_job_b', :'r203_run_b', pg_temp.r203_id(91)),
  '22023', 'Strategy generation failure input is invalid.',
  'a sub-code outside the closed pattern is refused'
);
select is(
  (select pg_catalog.jsonb_build_object('outcome', failed.outcome,
      'jobStatus', failed.job_status::text)
    from private.fail_strategy_generation(:'r203_job_b'::uuid, :'r203_run_b'::uuid,
      pg_temp.r203_id(91), 'strategy_sources_invalid', false, 17151, 7616, 'reported',
      'synthetic-refused-b', 'strategy_source_manifest_invalid') failed),
  '{"outcome":"failed","jobStatus":"failed"}'::jsonb,
  'the failure door with a sub-code fails the job like the reviewed door'
);
select is(
  private.strategy_generation_job_refusals(:'r203_job_b'::uuid),
  '[{"executionAttemptNumber":1,"iteration":null,"errorCode":"strategy_sources_invalid","validationErrorCode":"strategy_source_manifest_invalid"}]'::jsonb,
  'the failed attempt keeps its closed sub-code'
);
select throws_ok(
  pg_catalog.format($$update app.strategy_generation_attempt_refusals
    set validation_error_code = 'strategy_mapping_invalid' where job_run_id = %L::uuid$$,
    :'r203_job_b'),
  '55000', 'Strategy generation attempt refusals are immutable.',
  'a stored sub-code cannot be rewritten'
);

-- Job C: a measured route left out of range by a refused regeneration.
create function pg_temp.r203_output(p_second_title text)
returns jsonb language sql immutable as $function$
  with parts as (
    select
      pg_catalog.jsonb_build_object(
        'schemaVersion', 3,
        'hardConstraints', '[]'::jsonb,
        'root', pg_catalog.jsonb_build_object('id', 'root', 'kind', 'any',
          'children', pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object('id', 'swe', 'kind', 'text',
              'field', 'current_title', 'match', 'all_words',
              'polarity', 'include', 'value', 'software engineer'),
            pg_catalog.jsonb_build_object('id', 'staff', 'kind', 'text',
              'field', 'current_title', 'match', 'all_words',
              'polarity', 'include', 'value', p_second_title))),
        'routes', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('childId', 'swe', 'intent', 'Core engineers',
            'kind', 'filtered', 'share', 60, 'sort', 'profile_updated'),
          pg_catalog.jsonb_build_object('childId', 'staff', 'intent', 'Staff engineers',
            'kind', 'filtered', 'share', 40, 'sort', 'company_tenure'))
      ) as filters,
      '{"schemaVersion":1,"items":[{"id":"delivery","label":"Delivery","description":"Owns delivery.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb
        as criteria,
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'sourceKind', 'role_brain_item', 'sourceKey', 'role_source_001',
        'contentChecksum', repeat('a', 64))) as sources
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'content', pg_catalog.jsonb_build_object('filters', filters, 'criteria', criteria),
    'grounding', pg_catalog.jsonb_build_object('schemaVersion', 1,
      'entries', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('block', 'filters', 'itemKey', 'staff', 'sources', sources),
        pg_catalog.jsonb_build_object('block', 'filters', 'itemKey', 'swe', 'sources', sources),
        pg_catalog.jsonb_build_object('block', 'criteria', 'itemKey', 'delivery', 'sources', sources))))
  from parts
$function$;

select private.record_strategy_generation_candidate(:'r203_job_c'::uuid,
  pg_temp.r203_id(92), :'r203_run_c'::uuid, 0, 'valid',
  pg_temp.r203_output('staff software engineer'),
  private.strategy_content_checksum(
    pg_temp.r203_output('staff software engineer') #> '{content,filters}',
    pg_temp.r203_output('staff software engineer') #> '{content,criteria}'),
  private.strategy_grounding_checksum(
    pg_temp.r203_output('staff software engineer') -> 'grounding'),
  120, 40, 'reported', 'synthetic-valid-c0', null, null) as r203_c0 \gset
select is(:'r203_c0'::jsonb ->> 'outcome', 'recorded', 'a valid first candidate is recorded');

insert into app.provider_connections(id, provider, scope_type, scope_key, display_name,
  status, connected_at, capabilities_json, config_json)
values (pg_temp.r203_id(60), 'crust', 'global', 'global', 'Synthetic PRO-203 proof',
  'connected', pg_catalog.transaction_timestamp(), '{}', '{}')
on conflict (provider, scope_type, scope_key) do nothing;
insert into app.strategy_pool_probes(id, role_id, strategy_generation_candidate_id,
  route_id, compiler_id, mapping_contract_id, as_of_date, filter_hash, request_hash,
  provider_connection_id, requested_by_member_id, status, total_count,
  credits_used_milli, claim_expires_at, observed_at, expires_at, correlation_id)
select probe.id, pg_temp.r203_id(300),
  (:'r203_c0'::jsonb ->> 'candidateId')::uuid, probe.route_id,
  'strategy-crustdata-compiler-v3',
  'crust-person-search-2025-11-01.strategy-filters-v3',
  (pg_catalog.transaction_timestamp() at time zone 'UTC')::date, repeat('f', 64),
  probe.request_hash,
  (select connection_row.id from app.provider_connections connection_row
    where connection_row.provider = 'crust' and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'),
  pg_temp.r203_id(10), 'succeeded', probe.total_count, 30,
  pg_catalog.transaction_timestamp() + interval '2 minutes',
  pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp() + interval '24 hours', :'r203_corr_c'::uuid
from (values
  (pg_temp.r203_id(70), 'swe', repeat('1', 64), 80000),
  (pg_temp.r203_id(71), 'staff', repeat('2', 64), 900)
) probe(id, route_id, request_hash, total_count);

select private.advance_strategy_generation_refinement(:'r203_job_c'::uuid,
  pg_temp.r203_id(92), :'r203_corr_c'::uuid) as r203_c_second \gset
select is(
  private.record_strategy_generation_candidate(:'r203_job_c'::uuid, pg_temp.r203_id(92),
    (:'r203_c_second'::jsonb ->> 'aiRunId')::uuid, 1, 'invalid', null, null, null,
    140, 50, 'reported', 'synthetic-refused-c1', 'strategy_sources_invalid',
    'strategy_anti_pattern_coverage_invalid') ->> 'outcome',
  'recorded',
  'the refused regeneration is recorded'
);
select is(
  private.record_strategy_generation_route_pools(:'r203_job_c'::uuid, pg_temp.r203_id(92),
    (:'r203_c0'::jsonb ->> 'candidateId')::uuid,
    ('[{"routeId":"swe","requestHash":"' || repeat('1', 64)
      || '"},{"routeId":"staff","requestHash":"' || repeat('2', 64) || '"}]')::jsonb)
    ->> 'outcome',
  'recorded',
  'the kept candidate''s route pools are recorded'
);
select ok((
  select pg_catalog.bool_and(case pool.route_ordinal
      when 0 then pool.pool_band = 'too_broad'
        and pool.refinement_outcome = 'regeneration_refused'
        and pool.refinement_error_code = 'strategy_sources_invalid'
        and pool.refinement_validation_error_code = 'strategy_anti_pattern_coverage_invalid'
      else pool.pool_band = 'within_range' and pool.refinement_outcome is null end)
    and pg_catalog.count(*) = 2
  from app.strategy_generation_route_pools pool
  where pool.strategy_generation_candidate_id = (:'r203_c0'::jsonb ->> 'candidateId')::uuid),
  'only the out-of-range route names the refused regeneration that kept it');
select is(
  private.fail_strategy_generation_after_refusals(:'r203_job_c'::uuid, pg_temp.r203_id(92)),
  '{"outcome":"not_refused"}'::jsonb,
  'a cycle with a valid candidate is not failed'
);

select * from finish();
rollback;
