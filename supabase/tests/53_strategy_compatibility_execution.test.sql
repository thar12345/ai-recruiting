-- A5-04 Strategy Filters V2 compatibility, exact pair policy, and pinned
-- Crust capability context. Synthetic metadata only; no provider call.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260908094100'
      and minimum_runtime_revision = '20260908022000'
  )
  and exists (
    select 1 from app.schema_revisions
    where revision = '20260908111224'
      and minimum_runtime_revision = '20260908022000'
  )
  and exists (
    select 1 from app.schema_revisions
    where revision = '20260908170000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'A5-04 and both corrective revisions preserve the current runtime floor'
);

select ok(
  private.strategy_contract_pair_is_supported(
    1, 'crust-person-search-2025-11-01.strategy-filters-v1'
  )
  and private.strategy_contract_pair_is_supported(
    2, 'crust-person-search-2025-11-01.strategy-filters-v2'
  )
  and not private.strategy_contract_pair_is_supported(
    1, 'crust-person-search-2025-11-01.strategy-filters-v2'
  )
  and not private.strategy_contract_pair_is_supported(
    2, 'crust-person-search-2025-11-01.strategy-filters-v1'
  ),
  'only the two exact historical/current Filters and mapping pairs are supported'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000a'::uuid,
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-000000000007'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid
    )
    order by capability, version_number
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v1'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v1'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text)
  $$,
  'production V6/V2 remain V1 while V7/V3 select the V2 pair'
);

insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, activated_at
) values
  (
    '53000000-0000-4000-8000-000000000001',
    'strategy_generation', 108, 'testkit', 'strategy-generator-fake',
    'Synthetic local-only Strategy prompt.',
    '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
    'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
    pg_catalog.transaction_timestamp()
  ),
  (
    '53000000-0000-4000-8000-000000000002',
    'strategy_agent_response', 104, 'testkit', 'strategy-agent-fake',
    'Synthetic browser-only Strategy agent prompt.',
    '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
    'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
    pg_catalog.transaction_timestamp()
  );
select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      '53000000-0000-4000-8000-000000000001'::uuid,
      '53000000-0000-4000-8000-000000000002'::uuid
    )
    order by capability
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v1'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v1'::text)
  $$,
  'only the exact local/browser testkit fixtures stay historical V1 at later ordinals'
);

create function pg_temp.filters_v2() returns jsonb
language sql immutable as $function$
  select '{
    "schemaVersion":2,
    "root":{"id":"root","kind":"all","children":[
      {"id":"current","kind":"same_employment","scope":"current",
       "predicate":{"id":"current_predicate","kind":"all","children":[
         {"id":"description","kind":"text",
          "field":"current_role_description","match":"phrase",
          "polarity":"include","value":"distributed systems"},
         {"id":"title","kind":"set","field":"current_title",
          "polarity":"include","values":["Engineer"]}
       ]}}
    ]},
    "hardConstraints":[]
  }'::jsonb
$function$;

create function pg_temp.criteria_v1() returns jsonb
language sql immutable as $function$
  select '{
    "schemaVersion":1,
    "items":[{
      "id":"experience","label":"Relevant experience",
      "description":"Has relevant experience.","effect":"positive",
      "magnitude":3,"weightLabel":"high","ordinal":0,
      "hardConstraintFilterIds":[]
    }]
  }'::jsonb
$function$;

select ok(
  private.strategy_filters_v2_is_valid(pg_temp.filters_v2()),
  'Filters V2 admits current-role description inside a current-employment group'
);

select ok(
  not private.strategy_filters_v2_is_valid(
    '{
      "schemaVersion":2,
      "root":{"id":"root","kind":"all","children":[
        {"id":"description","kind":"text",
         "field":"current_role_description","match":"phrase",
         "polarity":"include","value":"distributed systems"},
        {"id":"title","kind":"set","field":"current_title",
         "polarity":"include","values":["Engineer"]}
      ]},
      "hardConstraints":[]
    }'::jsonb
  ),
  'Filters V2 refuses an uncorrelated current-role description'
);

select ok(
  private.strategy_filters_v1_is_valid(
    pg_catalog.jsonb_set(
      private.strategy_filters_v2_as_v1(pg_temp.filters_v2()),
      '{schemaVersion}', '1'::jsonb
    )
  ),
  'the frozen V1 validator remains the authority for historical content'
);

select ok(
  private.strategy_supported_content_is_valid(
    pg_temp.filters_v2(), pg_temp.criteria_v1(), 2, 1,
    'crust-person-search-2025-11-01.strategy-filters-v2'
  )
  and not private.strategy_supported_content_is_valid(
    pg_temp.filters_v2(), pg_temp.criteria_v1(), 2, 1,
    'crust-person-search-2025-11-01.strategy-filters-v1'
  ),
  'shared content validation accepts V2 only under its exact mapping pair'
);

select is(
  private.strategy_content_checksum(
    pg_catalog.jsonb_set(
      private.strategy_filters_v2_as_v1(pg_temp.filters_v2()),
      '{schemaVersion}', '1'::jsonb
    ),
    pg_temp.criteria_v1()
  ),
  private.strategy_content_checksum_v1(
    pg_catalog.jsonb_set(
      private.strategy_filters_v2_as_v1(pg_temp.filters_v2()),
      '{schemaVersion}', '1'::jsonb
    ),
    pg_temp.criteria_v1()
  ),
  'historical V1 content checksums retain the frozen checksum implementation'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_supported_content_is_valid') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'::regprocedure)
  and
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_prompt_mapping_contract_id') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'::regprocedure),
  'generation completion derives and validates the exact prompt contract pair'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_supported_content_is_valid') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.strategy_direct_change_is_valid(jsonb,jsonb,text,jsonb,jsonb)'::regprocedure)
  and
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'base_version.mapping_contract_id') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)'::regprocedure),
  'direct edit validates under and persists the exact base contract pair'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_supported_content_is_valid') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.complete_strategy_agent_turn(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'::regprocedure)
  and
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_supported_content_is_valid') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.validate_strategy_change_proposal()'::regprocedure),
  'agent completion and its persisted proposal validate under the exact base pair'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_supported_content_is_valid') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.confirm_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid)'::regprocedure)
  and
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'base_version.mapping_contract_id') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.confirm_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid)'::regprocedure),
  'agent confirmation validates and persists the exact base contract pair'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_contract_pair_is_supported') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.approve_strategy(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'::regprocedure),
  'approval accepts only the shared exact supported pair policy'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_contract_pair_is_supported') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.strategy_readiness_snapshot(uuid)'::regprocedure)
  and
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_readiness_snapshot(p_role_id)') > 0
   from pg_catalog.pg_proc p
   where p.oid =
     'private.load_approved_strategy_for_sourcing(uuid)'::regprocedure)
  and
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_readiness_snapshot(p_role_id)') > 0
   from pg_catalog.pg_proc p
   where p.oid =
     'private.lock_current_approved_strategy_for_sourcing(uuid,uuid,uuid,bigint,text,text,text,integer,integer)'::regprocedure),
  'worker readiness load and lock share the exact V1/V2 contract-pair policy'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'predecessor_prompt_detail.prompt_version_id = prompt_row.id') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'predecessor_prompt_detail.prompt_schema_hash = prompt_row.schema_hash')
        > 0
   from pg_catalog.pg_proc p
   where p.oid =
     'private.retry_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'::regprocedure),
  'generation retry reuses the predecessor exact prompt identity and contract'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'predecessor_prompt_detail.prompt_version_id = prompt_row.id') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'predecessor_prompt_detail.prompt_schema_hash = prompt_row.schema_hash')
        > 0
   from pg_catalog.pg_proc p
   where p.oid =
     'private.retry_strategy_agent_turn(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,uuid,uuid)'::regprocedure),
  'agent retry reuses the predecessor exact prompt identity and contract'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'strategy_prompt_mapping_contract_id') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.submit_strategy_agent_message(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,text,uuid,uuid)'::regprocedure),
  'new agent work requires its prompt and exact current Strategy pair to agree'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute attribute_row
    join pg_catalog.pg_class table_row on table_row.oid = attribute_row.attrelid
    join pg_catalog.pg_namespace schema_row on schema_row.oid = table_row.relnamespace
    where schema_row.nspname = 'app'
      and table_row.relname = 'strategy_generation_jobs'
      and attribute_row.attname = 'capability_context_json'
      and not attribute_row.attnotnull
  )
  and exists (
    select 1
    from pg_catalog.pg_attribute attribute_row
    join pg_catalog.pg_class table_row on table_row.oid = attribute_row.attrelid
    join pg_catalog.pg_namespace schema_row on schema_row.oid = table_row.relnamespace
    where schema_row.nspname = 'app'
      and table_row.relname = 'strategy_agent_turns'
      and attribute_row.attname = 'capability_context_json'
      and not attribute_row.attnotnull
  ),
  'capability context is additive and historical rows remain nullable'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.strategy_generation_jobs'::regclass
      and trigger_row.tgname = 'strategy_generation_jobs_pin_capability_context'
      and not trigger_row.tgisinternal
  )
  and exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.strategy_agent_turns'::regclass
      and trigger_row.tgname = 'strategy_agent_turns_pin_capability_context'
      and not trigger_row.tgisinternal
  ),
  'new generation and agent rows pin exact capability context'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'new.predecessor_job_run_id is not null') > 0
     and pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'predecessor.capability_context_schema_version') > 0
     and pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'predecessor.capability_context_json') > 0
     and pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid),
      'predecessor.capability_context_checksum') > 0
   from pg_catalog.pg_proc p
   where p.oid = 'private.pin_strategy_capability_context()'::regprocedure),
  'retry rows copy the predecessor context triple, including legacy nulls'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_strategy_compatibility_review_base(uuid,uuid,uuid)',
    'EXECUTE'
  )
  and pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_strategy_execution_readiness(uuid,uuid,uuid)',
    'EXECUTE'
  )
  and pg_catalog.has_function_privilege(
    'provena_web',
    'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
    'EXECUTE'
  ),
  'the web runtime receives only the protected A5-04 review/read doors'
);

select ok(
  (
    select (
      pg_catalog.length(function_definition)
      - pg_catalog.length(pg_catalog.replace(
          function_definition,
          'private.strategy_contract_pair_is_supported(',
          ''
        ))
    ) / pg_catalog.length('private.strategy_contract_pair_is_supported(') = 2
      and pg_catalog.strpos(
        function_definition,
        'current_version.filters_schema_version = 1'
      ) = 0
      and pg_catalog.strpos(
        function_definition,
        'current_version.filters_schema_version is distinct from 1'
      ) = 0
    from (
      select pg_catalog.pg_get_functiondef(
        'private.load_role_strategy_workspace(uuid,uuid,uuid)'
          ::pg_catalog.regprocedure
      ) as function_definition
    ) definition
  ),
  'the workspace loader treats either exact supported pair as current before state and generation eligibility'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_role_strategy_workspace(uuid,uuid,uuid)',
    'EXECUTE'
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_worker', 'provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name,
      'private.load_role_strategy_workspace(uuid,uuid,uuid)',
      'EXECUTE'
    )
  )
  and pg_catalog.to_regprocedure(
    'private.load_role_strategy_workspace_pre_filters_v2(uuid,uuid,uuid)'
  ) is null,
  'the V1/V2 workspace loader remains one protected web-only function'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker', 'private.load_strategy_generation_input(uuid,uuid)',
    'EXECUTE'
  )
  and pg_catalog.has_function_privilege(
    'provena_worker', 'private.load_strategy_agent_input(uuid,uuid)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'provena_web', 'private.load_strategy_generation_input(uuid,uuid)',
    'EXECUTE'
  ),
  'only the worker receives the context-bearing claim loaders'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'anon','authenticated','service_role','provena_web','provena_worker',
      'provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name,
      'private.strategy_prompt_mapping_contract_id(uuid)',
      'EXECUTE'
    )
  ),
  'the prompt-to-contract classifier remains an internal ungranted helper'
);

select ok(
  pg_catalog.has_table_privilege(
    'provena_backup', 'app.strategy_generation_jobs', 'SELECT'
  )
  and pg_catalog.has_table_privilege(
    'provena_backup', 'app.strategy_agent_turns', 'SELECT'
  )
  and not pg_catalog.has_table_privilege(
    'provena_backup', 'app.strategy_generation_jobs', 'UPDATE'
  ),
  'existing Strategy job backup classification remains read-only'
);

select * from finish();
rollback;
