-- A5-22: Strategy generation pool refinement. Every regeneration is its own
-- execution attempt with a sourced AI run, candidates are immutable facts, and
-- candidate route probes share the Search fences. No provider call.
begin;

select no_plan();

create function pg_temp.a522_id(n integer)
returns uuid language sql immutable as $function$
  select ('a5220000-0000-4000-9000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid
$function$;

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912120200'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the refinement revision preserves the runtime compatibility floor'
);

select ok(
  (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.strategy_generation_candidates'::regclass)
  and pg_catalog.has_table_privilege('provena_backup',
    'app.strategy_generation_candidates', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_backup',
    'app.strategy_generation_candidates', 'INSERT,UPDATE,DELETE'),
  'backup reads candidates under row-level security without mutation'
);

select ok(not exists (
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(caller.role_name,
    'app.strategy_generation_candidates', 'SELECT,INSERT,UPDATE,DELETE')
), 'runtime and platform roles have no direct candidate access');

create temporary table a522_doors on commit drop as
select signature from pg_catalog.unnest(array[
  'private.load_strategy_generation_refinement(uuid,uuid)',
  'private.record_strategy_generation_candidate(uuid,uuid,uuid,integer,text,jsonb,text,text,integer,integer,text,text,text,text)',
  'private.advance_strategy_generation_refinement(uuid,uuid,uuid)',
  'private.load_strategy_generation_candidate(uuid,uuid,uuid)',
  'private.supersede_strategy_generation_candidates(uuid,uuid,uuid)',
  'private.admit_strategy_candidate_pool_probe(uuid,uuid,uuid,text,text,text,text,text,text,uuid,uuid)',
  'private.load_strategy_candidate_pool_evidence(uuid,uuid,uuid,jsonb)'
]) door(signature);

select ok(
  not exists (
    select 1 from a522_doors
    where not pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')
  )
  and not exists (
    select 1 from a522_doors
    cross join pg_catalog.unnest(array[
      'public','anon','authenticated','provena_web','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name, signature, 'EXECUTE')
  ),
  'every refinement door is worker-only'
);

select ok(not exists (
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker','provena_backup'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(caller.role_name,
      'private.strategy_generation_current_iteration(uuid)', 'EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,
      'private.guard_strategy_generation_candidate()', 'EXECUTE')
), 'internal refinement helpers have no caller');

select hasnt_function('private', 'a5_22_refinement_patch_function',
  'the migration-local patch helper is dropped');

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'::regprocedure),
    'app.strategy_generation_candidates') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.recover_strategy_generation_work(integer)'::regprocedure),
    'app.strategy_generation_candidates') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.dead_letter_strategy_generation(uuid,uuid,text,uuid)'::regprocedure),
    'app.strategy_generation_candidates') > 0,
  'completion, recovery and dead-letter settle candidates'
);

select ok(
  exists (select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.strategy_pool_probes'::regclass
      and conname = 'strategy_pool_probes_subject_check')
  and (select not attnotnull from pg_catalog.pg_attribute
    where attrelid = 'app.strategy_pool_probes'::regclass
      and attname = 'strategy_version_id'),
  'a probe names exactly one subject: a Strategy version or a candidate'
);

-- A Role with approved and ready Brains, and one generation job pinned to the
-- seeded Filters V3 generation prompt.
reset role;
insert into auth.users(id) values (pg_temp.a522_id(1));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name, status)
values (pg_temp.a522_id(10), pg_temp.a522_id(1), 'a522@example.test',
  'A5-22 synthetic CPL', 'active');
insert into app.companies(id, name, slug, status, time_zone, created_by_member_id)
values (pg_temp.a522_id(20), 'A5-22 Company', 'a522-company', 'active', 'UTC',
  pg_temp.a522_id(10));
insert into app.roles(id, company_id, title, status, weekly_approval_target,
  created_by_member_id)
values (pg_temp.a522_id(30), pg_temp.a522_id(20), 'Platform Engineer', 'draft', 3,
  pg_temp.a522_id(10));
set constraints all immediate;
set constraints all deferred;
insert into app.role_brains(id, role_id) values (pg_temp.a522_id(40), pg_temp.a522_id(30));
insert into app.role_brain_versions(id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.a522_id(41), pg_temp.a522_id(40), 1, 'human_edit', 1, repeat('a', 64),
  '{"must_have":"covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}',
  pg_temp.a522_id(10));
insert into app.role_brain_items(id, role_brain_version_id, stable_key, section,
  display_text, ordinal, origin_kind, created_by_member_id, evidence_exemption_reason)
values (pg_temp.a522_id(42), pg_temp.a522_id(41), 'must_have:backend', 'must_have',
  'Production backend experience.', 0, 'human_authored', pg_temp.a522_id(10),
  'Synthetic pgTAP fact.');
insert into app.role_brain_approvals(role_brain_version_id, approved_by_member_id, approved_at)
values (pg_temp.a522_id(41), pg_temp.a522_id(10), pg_catalog.transaction_timestamp());
update app.role_brains set current_version_id = pg_temp.a522_id(41),
  latest_approved_version_id = pg_temp.a522_id(41), lock_version = 1
where id = pg_temp.a522_id(40);
insert into app.company_brains(id, company_id) values (pg_temp.a522_id(43), pg_temp.a522_id(20));
insert into app.company_brain_versions(id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
select pg_temp.a522_id(44), pg_temp.a522_id(43), 1, 'human_edit', 2, repeat('b', 64),
  pg_catalog.jsonb_object_agg(section, pg_catalog.jsonb_build_object('coverage', 'unknown',
    'provenance', 'cpl_edited', 'researched_at', null, 'human_edit_reason', 'No verified fact.')),
  pg_temp.a522_id(10)
from pg_catalog.unnest(array['what_they_do','stage_and_funding','competitor',
  'talent_source','selling_point']) section;
update app.company_brains set current_version_id = pg_temp.a522_id(44)
where id = pg_temp.a522_id(43);

update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
where capability = 'strategy_generation' and activated_at is not null and retired_at is null;
insert into app.ai_prompt_versions(id, capability, version_number, provider,
  model_default, prompt_template, output_schema_json, schema_hash, activated_at)
values (pg_temp.a522_id(50), 'strategy_generation', 900022001, 'testkit',
  'strategy-generator-fake', 'Synthetic local-only Strategy prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}',
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
  pg_catalog.transaction_timestamp());

create temporary table a522_request on commit drop as
select request.outcome, request.job_id, request.outbox_event_id, request.correlation_id
from private.request_strategy_generation(pg_temp.a522_id(10), pg_temp.a522_id(1),
  pg_temp.a522_id(30), pg_temp.a522_id(41), pg_temp.a522_id(44), null, 0,
  pg_temp.a522_id(51), pg_temp.a522_id(51)) request;
select is((select outcome from a522_request), 'created',
  'a synthetic request creates generation intent');
select job_id as a522_job, outbox_event_id as a522_outbox,
  correlation_id as a522_correlation
from a522_request \gset

-- Pin the pending job to the seeded V3 prompt before its first claim.
update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
where id = pg_temp.a522_id(50);
update app.ai_prompt_versions set activated_at = pg_catalog.transaction_timestamp()
where capability = 'strategy_generation' and version_number = 9;
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.strategy_generation_jobs as detail_row
set prompt_version_id = prompt_row.id, prompt_schema_hash = prompt_row.schema_hash
from app.ai_prompt_versions as prompt_row
where prompt_row.capability = 'strategy_generation' and prompt_row.version_number = 9
  and detail_row.job_run_id = :'a522_job'::uuid;
reset role;
reset session_replication_role;
set local role provena_migrator;

select pg_catalog.count(*) from private.claim_outbox_events(1, 300, 'pgtap-a522',
  pg_temp.a522_id(52), array['provena/strategy.generate.requested.v1']);
select private.mark_outbox_published(:'a522_outbox'::uuid, pg_temp.a522_id(52),
  :'a522_outbox'::uuid, pg_catalog.transaction_timestamp());
select pg_catalog.count(*) from private.register_strategy_workflow_run(:'a522_job'::uuid,
  :'a522_outbox'::uuid, 'pgtap-a522', :'a522_correlation'::uuid);
select outcome as a522_claimed, ai_run_id as a522_run1
from private.claim_strategy_generation(:'a522_job'::uuid, :'a522_outbox'::uuid,
  'pgtap-a522', :'a522_correlation'::uuid, pg_temp.a522_id(90), 120) \gset
select is(:'a522_claimed'::text, 'claimed', 'the V3 job is claimed as execution attempt 1');

create function pg_temp.a522_output(p_second_title text)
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

create function pg_temp.a522_record(p_run uuid, p_iteration integer, p_output jsonb)
returns jsonb language sql volatile as $function$
  select private.record_strategy_generation_candidate(
    (select job_id from a522_request), pg_temp.a522_id(90), p_run, p_iteration,
    'valid', p_output,
    private.strategy_content_checksum(p_output #> '{content,filters}',
      p_output #> '{content,criteria}'),
    private.strategy_grounding_checksum(p_output -> 'grounding'),
    120, 40, 'reported', 'synthetic-response', null, null)
$function$;

create function pg_temp.a522_advance(p_correlation uuid)
returns jsonb language sql volatile as $function$
  select private.advance_strategy_generation_refinement(
    (select job_id from a522_request), pg_temp.a522_id(90), p_correlation)
$function$;

-- The first iteration.
select is(
  private.load_strategy_generation_refinement(:'a522_job'::uuid, pg_temp.a522_id(91)),
  '{"outcome":"claim_lost"}'::jsonb,
  'another claim token cannot read the refinement position'
);
select is(
  private.load_strategy_generation_refinement(:'a522_job'::uuid, pg_temp.a522_id(90)),
  pg_catalog.jsonb_build_object('outcome', 'current', 'refinementCycle', 1,
    'iteration', 0, 'executionAttemptNumber', 1, 'aiRunId', :'a522_run1'::uuid,
    'aiRunStatus', 'processing', 'candidateId', null, 'candidateStatus', null),
  'a fresh claim is iteration 0 of the cycle starting at its attempt'
);
select is(
  pg_temp.a522_advance(:'a522_correlation'::uuid) ->> 'outcome', 'not_valid',
  'no regeneration starts before a valid candidate is recorded'
);
select is(
  private.record_strategy_generation_candidate(:'a522_job'::uuid, pg_temp.a522_id(90),
    :'a522_run1'::uuid, 0, 'invalid', null, null, null, 0, 0, 'unknown', null,
    'strategy_output_invalid', 'strategy_generation_envelope_invalid') ->> 'outcome',
  'invalid_input',
  'a first candidate that is not valid fails the job instead of being recorded'
);
select is(
  pg_temp.a522_record(:'a522_run1'::uuid, 0,
    pg_catalog.jsonb_set(pg_temp.a522_output('staff software engineer'),
      '{content,filters,schemaVersion}', '2'::jsonb)) ->> 'outcome',
  'invalid_input',
  'a candidate outside the pinned Filters V3 pair is refused'
);

select pg_temp.a522_record(:'a522_run1'::uuid, 0,
  pg_temp.a522_output('staff software engineer')) as a522_first \gset
select is(:'a522_first'::jsonb ->> 'outcome', 'recorded',
  'a valid first candidate is recorded');
select ok((
  select candidate.refinement_cycle = 1 and candidate.iteration = 0
    and candidate.execution_attempt_number = 1 and candidate.route_count = 2
    and candidate.status = 'valid' and candidate.settled_at is null
    and run_row.status = 'processing'
  from app.strategy_generation_candidates candidate
  join app.ai_runs run_row on run_row.id = candidate.ai_run_id
  where candidate.id = (:'a522_first'::jsonb ->> 'candidateId')::uuid),
  'a valid candidate keeps its AI run processing until it is settled');
select is(
  pg_temp.a522_record(:'a522_run1'::uuid, 0,
    pg_temp.a522_output('staff software engineer')) - 'refinementCycle',
  pg_catalog.jsonb_build_object('outcome', 'replayed',
    'candidateId', (:'a522_first'::jsonb ->> 'candidateId')::uuid, 'iteration', 0),
  'a lost acknowledgement replays the recorded candidate'
);
select is(
  pg_temp.a522_record(:'a522_run1'::uuid, 1,
    pg_temp.a522_output('staff software engineer')) ->> 'outcome',
  'claim_lost',
  'an AI run records exactly one iteration'
);

select throws_ok(
  pg_catalog.format($$update app.strategy_generation_candidates set route_count = 1
    where id = %L::uuid$$, :'a522_first'::jsonb ->> 'candidateId'),
  '55000', 'Strategy generation candidates are immutable.',
  'candidate content cannot be rewritten'
);
select throws_ok(
  pg_catalog.format($$update app.strategy_generation_candidates set status = 'accepted'
    where id = %L::uuid$$, :'a522_first'::jsonb ->> 'candidateId'),
  '55000', 'Strategy generation candidates are immutable.',
  'a candidate settles only with its settlement time'
);
select throws_ok(
  pg_catalog.format($$delete from app.strategy_generation_candidates where id = %L::uuid$$,
    :'a522_first'::jsonb ->> 'candidateId'),
  '55000', 'Strategy generation candidates are immutable.',
  'a candidate cannot be deleted'
);

-- Regenerations.
select is(
  pg_temp.a522_advance(pg_temp.a522_id(92)) ->> 'outcome', 'claim_lost',
  'a regeneration is fenced by the delivery correlation'
);
select pg_temp.a522_advance(:'a522_correlation'::uuid) as a522_second_run \gset
select is(
  :'a522_second_run'::jsonb - 'aiRunId',
  '{"outcome":"advanced","executionAttemptNumber":2,"iteration":1,"refinementCycle":1}'::jsonb,
  'a regeneration starts the next execution attempt of the cycle'
);
select ok((
  select run_row.status = 'processing' and run_row.execution_attempt_number = 2
    and run_row.idempotency_key = 'strategy-generation.execution:' || job_row.id::text || ':2'
    and run_row.prompt_version_id = detail_row.prompt_version_id
    and job_row.execution_attempt_count = 2
    and (select pg_catalog.count(*) from app.ai_run_sources source_row
      where source_row.ai_run_id = run_row.id) = 2
  from app.ai_runs run_row
  join app.job_runs job_row on job_row.id = run_row.job_run_id
  join app.strategy_generation_jobs detail_row on detail_row.job_run_id = job_row.id
  where run_row.id = (:'a522_second_run'::jsonb ->> 'aiRunId')::uuid),
  'each model call has its own sourced AI run'
);
select is(
  private.load_strategy_generation_refinement(:'a522_job'::uuid, pg_temp.a522_id(90))
    - 'aiRunId',
  '{"outcome":"current","refinementCycle":1,"iteration":1,"executionAttemptNumber":2,"aiRunStatus":"processing","candidateId":null,"candidateStatus":null}'::jsonb,
  'an unrecorded attempt after a valid candidate is the next iteration'
);
select is(
  private.record_strategy_generation_candidate(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_second_run'::jsonb ->> 'aiRunId')::uuid, 1, 'failed',
    pg_temp.a522_output('lead engineer'), null, null, 0, 0, 'unknown', null,
    'provider_call_ambiguous', null) ->> 'outcome',
  'invalid_input',
  'a failed regeneration never carries content'
);
select pg_temp.a522_record((:'a522_second_run'::jsonb ->> 'aiRunId')::uuid, 1,
  pg_temp.a522_output('lead software engineer')) as a522_second \gset
select is(:'a522_second'::jsonb ->> 'outcome', 'recorded',
  'the first regeneration is recorded');
select pg_temp.a522_advance(:'a522_correlation'::uuid) as a522_third_run \gset
select is(:'a522_third_run'::jsonb ->> 'iteration', '2',
  'a second regeneration is allowed');
select pg_temp.a522_record((:'a522_third_run'::jsonb ->> 'aiRunId')::uuid, 2,
  pg_temp.a522_output('principal software engineer')) as a522_third \gset
select is(:'a522_third'::jsonb ->> 'outcome', 'recorded',
  'the second regeneration is recorded');
select is(
  pg_temp.a522_advance(:'a522_correlation'::uuid) ->> 'outcome', 'limit_reached',
  'a cycle never exceeds three model calls'
);

select is(
  private.load_strategy_generation_candidate(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_first'::jsonb ->> 'candidateId')::uuid) - 'output'
    - 'contentChecksum' - 'groundingChecksum' - 'aiRunId',
  pg_catalog.jsonb_build_object('outcome', 'loaded',
    'candidateId', (:'a522_first'::jsonb ->> 'candidateId')::uuid,
    'iteration', 0, 'status', 'valid', 'routeCount', 2,
    'inputTokenCount', 120, 'outputTokenCount', 40,
    'usageMeasurementStatus', 'reported', 'providerResponseId', 'synthetic-response'),
  'an earlier candidate of the cycle loads under the claim'
);
select is(
  private.load_strategy_generation_candidate(:'a522_job'::uuid, pg_temp.a522_id(90),
    pg_temp.a522_id(93)) ->> 'outcome',
  'not_found', 'an unknown candidate is not found'
);

-- Candidate route probes.
insert into app.provider_connections(id, provider, scope_type, scope_key, display_name,
  status, connected_at, capabilities_json, config_json)
values (pg_temp.a522_id(60), 'crust', 'global', 'global', 'Synthetic A5-22 proof',
  'connected', pg_catalog.transaction_timestamp(), '{}',
  pg_catalog.jsonb_build_object('sourcingSearchAdmissionV1', pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'apiVersion', '2025-11-01',
    'mappingContractId', 'crust-person-search-2025-11-01.strategy-filters-v1',
    'observedAt', private.enrichment_timestamp(pg_catalog.clock_timestamp()),
    'expiresAt', private.enrichment_timestamp(pg_catalog.clock_timestamp() + interval '10 minutes'),
    'endpointGranted', true, 'creditsRemaining', 100, 'effectiveRateLimitRpm', 30,
    'tokenLimitRpm', null,
    'selectedResponseFields', '["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools"]'::jsonb)))
on conflict (provider, scope_type, scope_key) do update
  set status = excluded.status, config_json = excluded.config_json, last_error_code = null;

create function pg_temp.a522_open_gates() returns void language sql volatile as $function$
  update app.sourcing_endpoint_call_gates
  set next_allowed_at = pg_catalog.transaction_timestamp(),
    cooldown_until = pg_catalog.transaction_timestamp()
  where endpoint = 'search';
  update app.crust_token_rate_gate
  set next_allowed_at = pg_catalog.transaction_timestamp(),
    cooldown_until = pg_catalog.transaction_timestamp()
  where singleton;
$function$;
create function pg_temp.a522_admit(
  p_job_claim uuid, p_candidate uuid, p_route text, p_compiler text,
  p_request_hash text, p_claim integer
)
returns jsonb language sql volatile as $function$
  select private.admit_strategy_candidate_pool_probe(
    (select job_id from a522_request), p_job_claim, p_candidate, p_route,
    pg_catalog.to_char((pg_catalog.clock_timestamp() at time zone 'UTC')::date, 'YYYY-MM-DD'),
    p_compiler, 'crust-person-search-2025-11-01.strategy-filters-v3',
    repeat('f', 64), p_request_hash, pg_temp.a522_id(p_claim), pg_temp.a522_id(99))
$function$;
select pg_temp.a522_open_gates();

select is(
  pg_temp.a522_admit(pg_temp.a522_id(90), (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    'swe', 'strategy-crustdata-compiler-v2', repeat('a', 64), 70) ->> 'outcome',
  'unavailable', 'only the Filters V3 compiler can be probed'
);
select is(
  pg_temp.a522_admit(pg_temp.a522_id(91), (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    'swe', 'strategy-crustdata-compiler-v3', repeat('a', 64), 70) ->> 'outcome',
  'stale', 'another job claim cannot probe a candidate'
);
select is(
  pg_temp.a522_admit(pg_temp.a522_id(90), (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    'lead', 'strategy-crustdata-compiler-v3', repeat('a', 64), 70) ->> 'outcome',
  'stale', 'a route outside the candidate cannot be probed'
);

select pg_temp.a522_admit(pg_temp.a522_id(90), (:'a522_second'::jsonb ->> 'candidateId')::uuid,
  'swe', 'strategy-crustdata-compiler-v3', repeat('a', 64), 71) as a522_probe \gset
select is(:'a522_probe'::jsonb ->> 'outcome', 'admitted',
  'a valid candidate route is admitted behind the Search fences');
select ok((
  select probe.strategy_version_id is null
    and probe.strategy_generation_candidate_id = (:'a522_second'::jsonb ->> 'candidateId')::uuid
    and probe.route_id = 'swe' and probe.status = 'calling'
    and probe.role_id = pg_temp.a522_id(30)
    and probe.requested_by_member_id = pg_temp.a522_id(10)
    and attempt.state = 'calling' and attempt.work_kind = 'strategy_probe'
    and attempt.max_credits_milli = 30 and attempt.request_cardinality = 1
  from app.strategy_pool_probes probe
  join app.sourcing_provider_attempts attempt on attempt.strategy_pool_probe_id = probe.id
  where probe.id = (:'a522_probe'::jsonb ->> 'probeId')::uuid),
  'the candidate probe commits its one-row calling fence before any HTTP operation');
select is(
  pg_temp.a522_admit(pg_temp.a522_id(90), (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    'swe', 'strategy-crustdata-compiler-v3', repeat('a', 64), 72) ->> 'outcome',
  'waiting', 'the exact request cannot dispatch twice while calling'
);
select is(
  private.settle_strategy_pool_probe((:'a522_probe'::jsonb ->> 'probeId')::uuid,
    (:'a522_probe'::jsonb ->> 'attemptId')::uuid, pg_temp.a522_id(71),
    '{"providerDispatched":true,"providerOutcome":"accepted","totalCount":70000,"creditsUsedMilli":30,"usageOutcome":"known","providerRequestId":null,"providerErrorCode":null,"retryAfterMs":null}'::jsonb)
    - 'observedAt',
  '{"outcome":"recorded","status":"succeeded","totalCount":70000}'::jsonb,
  'the shared settlement records the candidate route total'
);
select pg_temp.a522_open_gates();
select is(
  pg_temp.a522_admit(pg_temp.a522_id(90), (:'a522_third'::jsonb ->> 'candidateId')::uuid,
    'swe', 'strategy-crustdata-compiler-v3', repeat('a', 64), 73) - 'observedAt',
  pg_catalog.jsonb_build_object('outcome', 'cached',
    'probeId', (:'a522_probe'::jsonb ->> 'probeId')::uuid, 'totalCount', 70000),
  'a later candidate with the exact same route request reuses the fresh count'
);

select is(
  private.load_strategy_candidate_pool_evidence(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('routeId', 'swe', 'requestHash', repeat('a', 64)),
      pg_catalog.jsonb_build_object('routeId', 'staff', 'requestHash', repeat('b', 64)))),
  '{"outcome":"loaded","routes":[{"routeId":"swe","totalCount":70000},{"routeId":"staff","totalCount":null}]}'::jsonb,
  'evidence returns a fresh count or null for each route in candidate order'
);
select is(
  private.load_strategy_candidate_pool_evidence(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('routeId', 'staff', 'requestHash', repeat('b', 64)),
      pg_catalog.jsonb_build_object('routeId', 'swe', 'requestHash', repeat('a', 64)))) ->> 'outcome',
  'not_found', 'evidence refuses routes that are not the candidate routes in order'
);

-- PRO-184: the candidate about to be persisted freezes each route's pool state.
select ok(
  (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.strategy_generation_route_pools'::regclass)
  and pg_catalog.has_table_privilege('provena_backup',
    'app.strategy_generation_route_pools', 'SELECT')
  and not exists (
    select 1 from pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    where pg_catalog.has_table_privilege(caller.role_name,
      'app.strategy_generation_route_pools', 'SELECT,INSERT,UPDATE,DELETE')
  ),
  'route pool states are backup-readable under row-level security only'
);
select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.record_strategy_generation_route_pools(uuid,uuid,uuid,jsonb)', 'EXECUTE')
  and not exists (
    select 1 from pg_catalog.unnest(array[
      'public','anon','authenticated','provena_web','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name,
      'private.record_strategy_generation_route_pools(uuid,uuid,uuid,jsonb)', 'EXECUTE')
  )
  and not exists (
    select 1 from pg_catalog.unnest(array[
      'public','anon','authenticated','provena_web','provena_worker','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name,
        'private.strategy_version_generation_route_pools(uuid)', 'EXECUTE')
      or pg_catalog.has_function_privilege(caller.role_name,
        'private.guard_strategy_generation_route_pool()', 'EXECUTE')
      or pg_catalog.has_function_privilege(caller.role_name,
        'private.strategy_indexed_preflight_wait_ms(timestamptz,timestamptz)', 'EXECUTE')
  ),
  'recording route pools is worker-only and the projection helpers have no caller'
);
select is(
  private.record_strategy_generation_route_pools(:'a522_job'::uuid, pg_temp.a522_id(91),
    (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('routeId', 'swe', 'requestHash', repeat('a', 64)),
      pg_catalog.jsonb_build_object('routeId', 'staff', 'requestHash', repeat('b', 64)))) ->> 'outcome',
  'claim_lost', 'another job claim cannot record route pools'
);
select is(
  private.record_strategy_generation_route_pools(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('routeId', 'staff', 'requestHash', repeat('b', 64)),
      pg_catalog.jsonb_build_object('routeId', 'swe', 'requestHash', repeat('a', 64)))) ->> 'outcome',
  'not_found', 'route pools are recorded only for the candidate routes in order'
);
select is(
  private.record_strategy_generation_route_pools(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('routeId', 'swe', 'requestHash', repeat('a', 64)),
      pg_catalog.jsonb_build_object('routeId', 'staff', 'requestHash', repeat('b', 64)))),
  '{"outcome":"recorded","routes":[{"routeId":"swe","poolState":"measured","totalCount":70000},{"routeId":"staff","poolState":"unmeasured","totalCount":null}]}'::jsonb,
  'a counted route is measured and a route with no fresh count is recorded as unmeasured'
);
select is(
  (select pg_catalog.array_agg(pool.pool_band order by pool.route_ordinal)
   from app.strategy_generation_route_pools pool
   where pool.strategy_generation_candidate_id = (:'a522_second'::jsonb ->> 'candidateId')::uuid),
  array['too_broad', null]::text[],
  'the measured band follows the reviewed 50 to 50,000 pool policy'
);
select is(
  private.record_strategy_generation_route_pools(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_second'::jsonb ->> 'candidateId')::uuid,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('routeId', 'swe', 'requestHash', repeat('c', 64)),
      pg_catalog.jsonb_build_object('routeId', 'staff', 'requestHash', repeat('a', 64)))) -> 'routes',
  '[{"routeId":"swe","poolState":"measured","totalCount":70000},{"routeId":"staff","poolState":"unmeasured","totalCount":null}]'::jsonb,
  'a replay returns the first record unchanged'
);
select throws_ok(
  $$update app.strategy_generation_route_pools set route_id = 'changed'$$,
  '55000', 'Strategy generation route pools are immutable.',
  'recorded route pool states cannot be rewritten'
);
select is(
  private.strategy_version_generation_route_pools(pg_temp.a522_id(98)), null,
  'a version without an accepted refinement candidate projects no route pools'
);
select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_role_strategy_workspace(uuid,uuid,uuid)'::regprocedure),
    '''generationRoutePools'', case when current_version.id is null then null') > 0,
  'the workspace read projects the current version route pools'
);

-- Settlement before completion.
select is(
  private.supersede_strategy_generation_candidates(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_second'::jsonb ->> 'candidateId')::uuid),
  '{"outcome":"superseded","supersededCount":2}'::jsonb,
  'choosing an earlier candidate supersedes every other valid candidate'
);
select ok((
  select pg_catalog.bool_and(
    case when candidate.id = (:'a522_second'::jsonb ->> 'candidateId')::uuid
      then candidate.status = 'valid' and run_row.status = 'processing'
      else candidate.status = 'superseded' and candidate.settled_at is not null
        and run_row.status = 'cancelled'
        and run_row.error_code = 'strategy_candidate_superseded'
        and run_row.input_token_count = 120 and run_row.output_token_count = 40
    end)
  from app.strategy_generation_candidates candidate
  join app.ai_runs run_row on run_row.id = candidate.ai_run_id
  where candidate.job_run_id = :'a522_job'::uuid),
  'superseded candidates settle their AI runs with retained usage');
select is(
  pg_temp.a522_admit(pg_temp.a522_id(90), (:'a522_first'::jsonb ->> 'candidateId')::uuid,
    'staff', 'strategy-crustdata-compiler-v3', repeat('c', 64), 74) ->> 'outcome',
  'stale', 'a superseded candidate cannot be probed'
);
select is(
  private.supersede_strategy_generation_candidates(:'a522_job'::uuid, pg_temp.a522_id(90),
    (:'a522_first'::jsonb ->> 'candidateId')::uuid) ->> 'outcome',
  'not_found', 'a superseded candidate cannot be chosen'
);

-- Lease expiry settles every processing AI run and valid candidate of the job.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.job_runs
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = :'a522_job'::uuid;
reset role;
reset session_replication_role;
set local role provena_migrator;
select pg_catalog.count(*) from private.recover_strategy_generation_work(25);
select ok(
  not exists (select 1 from app.ai_runs
    where job_run_id = :'a522_job'::uuid and status = 'processing')
  and not exists (select 1 from app.strategy_generation_candidates
    where job_run_id = :'a522_job'::uuid and status = 'valid'),
  'recovery leaves no processing AI run or valid candidate behind'
);

select lives_ok('set constraints all immediate',
  'deferred provenance checks accept every refinement AI run');

select * from finish();
rollback;
