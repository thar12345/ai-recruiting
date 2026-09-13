-- PRO-195: compact Strategy expansion and recent-feedback review v6 prompts are
-- immutable, inactive and chained from v5, and each pins an immutable
-- invocation policy whose deadline, output cap, claim lease and price ceiling
-- the purpose cost policy and both claims carry.
begin;

select plan(13);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912200000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the PRO-195 migration preserves the runtime compatibility floor'
);

select results_eq(
  $$
    select id, capability, version_number, provider, model_default,
      activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a5120000-0000-4000-8000-000000000006'::uuid,
      'a5130000-0000-4000-8000-000000000006'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a5120000-0000-4000-8000-000000000006'::uuid, 'strategy_expansion'::text,
       6::integer, 'openai'::text, 'gpt-5-mini'::text, true, true),
      ('a5130000-0000-4000-8000-000000000006'::uuid,
       'strategy_feedback_review'::text, 6::integer, 'openai'::text,
       'gpt-5-mini'::text, true, true)
  $$,
  'expansion and feedback review v6 are seeded inactive on their predecessor model'
);

select results_eq(
  $$
    select pg_catalog.encode(extensions.digest(
        pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex'),
      schema_hash,
      private.strategy_sha256(private.strategy_canonical_json(output_schema_json))
    from app.ai_prompt_versions
    where id in (
      'a5120000-0000-4000-8000-000000000006'::uuid,
      'a5130000-0000-4000-8000-000000000006'::uuid
    )
    order by id
  $$,
  $$
    values
      ('6689c3f51e2d651b48e117c26193bcd35ef70be1fae9caa3bd407f439a232bf2'::text,
       'e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb'::text,
       'e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb'::text),
      ('50926aa952985c67eee4012339ee19ad0c2227bd7bcb418659e7ebc438224aaf'::text,
       '5a0666b23a5ca8cf58de04447aeef80c5367de394dcb2978a2fce796460ac31a'::text,
       '5a0666b23a5ca8cf58de04447aeef80c5367de394dcb2978a2fce796460ac31a'::text)
  $$,
  'the v6 template and compact schema bytes reproduce their reviewed hashes'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.ai_prompt_versions as v6
    join app.ai_prompt_versions as v5
      on v5.capability = v6.capability and v5.version_number = 5
    where v6.version_number = 6
      and v6.capability in ('strategy_expansion', 'strategy_feedback_review')
      and pg_catalog.left(v6.prompt_template, pg_catalog.length(v5.prompt_template))
        = v5.prompt_template
      and pg_catalog.strpos(v6.prompt_template, 'Compact proposal amendment (v6)') > 0
      and v6.output_schema_json #> '{properties,afterState,properties,filters,anyOf,1}'
        = '{"type":"null"}'::jsonb
  ),
  2,
  'each v6 prompt appends its compact amendment to the exact v5 bytes'
);

select results_eq(
  $$
    select id, capability, prompt_version_id, output_token_maximum,
      request_timeout_milliseconds, claim_lease_seconds, maximum_cost_milli_usd,
      reasoning_effort, store_responses, tools_enabled, sdk_max_retries
    from app.sourcing_strategy_ai_invocation_policies
    order by capability
  $$,
  $$
    values
      ('a5-strategy_expansion-gpt-5-mini-2026-09-12-v2'::text,
       'strategy_expansion'::text,
       'a5120000-0000-4000-8000-000000000006'::uuid, 16000, 150000, 240,
       64::bigint, 'low'::text, false, false, 0),
      ('a5-strategy_feedback_review-gpt-5-mini-2026-09-12-v2'::text,
       'strategy_feedback_review'::text,
       'a5130000-0000-4000-8000-000000000006'::uuid, 16000, 150000, 240,
       64::bigint, 'low'::text, false, false, 0)
  $$,
  'each v6 prompt pins a 150-second deadline, 16,000 output tokens, a 240-second lease and a 64 milli-USD ceiling'
);

select throws_ok(
  $$update app.sourcing_strategy_ai_invocation_policies
    set output_token_maximum = 4000$$,
  '55000',
  null,
  'an invocation policy row cannot be rewritten'
);

select throws_ok(
  $$delete from app.sourcing_strategy_ai_invocation_policies$$,
  '55000',
  null,
  'an invocation policy row cannot be deleted'
);

select throws_ok(
  $$insert into app.sourcing_strategy_ai_invocation_policies (
      id, version_number, capability, prompt_version_id, prompt_schema_hash,
      prompt_template_checksum, provider, model, input_maximum_utf8_bytes,
      input_token_maximum, output_token_maximum, wire_overhead_utf8_bytes,
      request_timeout_milliseconds, claim_lease_seconds, reasoning_effort,
      store_responses, tools_enabled, sdk_max_retries, currency, rate_unit,
      input_rate_micro_usd_per_token, output_rate_micro_usd_per_token,
      rate_card_checked_on, rate_card_source_uri, maximum_cost_milli_usd
    )
    select 'pro-195-short-lease', 99, capability, id, schema_hash,
      private.strategy_sha256(prompt_template), 'openai', 'gpt-5-mini',
      128000, 128000, 16000, 4096, 150000, 180, 'low', false, false, 0, 'USD',
      'micro_usd_per_token', 0.25, 2, '2026-09-10',
      'https://developers.openai.com/api/docs/models/gpt-5-mini', 64
    from app.ai_prompt_versions
    where id = 'a5120000-0000-4000-8000-000000000006'::uuid$$,
  '23514',
  null,
  'a claim lease that cannot outlive the deadline plus settlement is refused'
);

select ok(
  not pg_catalog.has_table_privilege('provena_web',
      'app.sourcing_strategy_ai_invocation_policies', 'SELECT')
    and not pg_catalog.has_table_privilege('provena_worker',
      'app.sourcing_strategy_ai_invocation_policies', 'SELECT')
    and not pg_catalog.has_table_privilege('provena_backup',
      'app.sourcing_strategy_ai_invocation_policies', 'SELECT'),
  'runtime and backup roles read invocation limits only through the purpose policy'
);

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = 'a5120000-0000-4000-8000-000000000005'::uuid;

select ok(
  (select (policy ->> 'maximumCostMilliUsd')::bigint = 40
      and (policy ->> 'outputTokenMaximum')::integer = 4000
      and not policy ? 'requestTimeoutMilliseconds'
   from (select private.sourcing_strategy_ai_cost_policy(
     'a5120000-0000-4000-8000-000000000005'::uuid) as policy) as v5),
  'an earlier prompt keeps the unchanged v1 purpose policy'
);

select is(
  private.sourcing_strategy_ai_cost_policy(
    'a5120000-0000-4000-8000-000000000006'::uuid
  ),
  null,
  'an inactive v6 prompt has no purpose policy'
);

update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where id = 'a5120000-0000-4000-8000-000000000005'::uuid;
update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id in (
  'a5120000-0000-4000-8000-000000000006'::uuid,
  'a5130000-0000-4000-8000-000000000006'::uuid
);

select results_eq(
  $$
    select policy ->> 'id', (policy ->> 'schemaVersion')::integer,
      (policy ->> 'outputTokenMaximum')::integer,
      (policy ->> 'requestTimeoutMilliseconds')::integer,
      (policy ->> 'claimLeaseSeconds')::integer,
      (policy ->> 'maximumCostMilliUsd')::bigint,
      policy ->> 'promptSchemaHash'
    from (
      select private.sourcing_strategy_ai_cost_policy(id) as policy, capability
      from app.ai_prompt_versions
      where id in (
        'a5120000-0000-4000-8000-000000000006'::uuid,
        'a5130000-0000-4000-8000-000000000006'::uuid
      )
    ) as policies
    order by capability
  $$,
  $$
    values
      ('a5-strategy_expansion-gpt-5-mini-2026-09-12-v2'::text, 2, 16000, 150000,
       240, 64::bigint,
       'e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb'::text),
      ('a5-strategy_feedback_review-gpt-5-mini-2026-09-12-v2'::text, 2, 16000,
       150000, 240, 64::bigint,
       '5a0666b23a5ca8cf58de04447aeef80c5367de394dcb2978a2fce796460ac31a'::text)
  $$,
  'an active v6 prompt receives its pinned invocation policy'
);

select ok(
  (
    select pg_catalog.strpos(expansion, '''timeoutMilliseconds''') > 0
      and pg_catalog.strpos(expansion, '''maximumOutputTokens'',4000') = 0
      and pg_catalog.strpos(expansion, 'p_lease_seconds*1000<') > 0
      and pg_catalog.strpos(expansion, 'p_lease_seconds*1000<')
        < pg_catalog.strpos(expansion, 'reserve_sourcing_strategy_ai_call')
      and pg_catalog.strpos(feedback, '''timeoutMilliseconds''') > 0
      and pg_catalog.strpos(feedback, '''maximumOutputTokens'',4000') = 0
      and pg_catalog.strpos(feedback, 'p_lease_seconds*1000<') > 0
      and pg_catalog.strpos(feedback, 'p_lease_seconds*1000<')
        < pg_catalog.strpos(feedback, 'reserve_sourcing_strategy_ai_call')
    from (
      select
        pg_catalog.pg_get_functiondef(
          'private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid)'::regprocedure
        ) as expansion,
        pg_catalog.pg_get_functiondef(
          'private.claim_strategy_feedback_review(uuid,uuid,text,uuid,integer,uuid)'::regprocedure
        ) as feedback
    ) as definitions
  ),
  'both claims return the pinned limits and refuse a short lease before the paid-call reservation'
);

select * from finish();
rollback;
