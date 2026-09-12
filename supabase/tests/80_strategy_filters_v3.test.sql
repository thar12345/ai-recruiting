-- A5-20 Strategy Filters V3: closed vocabulary, route conflicts, TypeScript
-- parity, the V3 execution target and V2 repair. Synthetic data only; no
-- provider call.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260911160000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the Filters V3 contract revision preserves the runtime compatibility floor'
);

select ok(
  private.strategy_contract_pair_is_supported(
    1, 'crust-person-search-2025-11-01.strategy-filters-v1'
  )
  and private.strategy_contract_pair_is_supported(
    2, 'crust-person-search-2025-11-01.strategy-filters-v2'
  )
  and private.strategy_contract_pair_is_supported(
    3, 'crust-person-search-2025-11-01.strategy-filters-v3'
  )
  and not private.strategy_contract_pair_is_supported(
    3, 'crust-person-search-2025-11-01.strategy-filters-v2'
  )
  and not private.strategy_contract_pair_is_supported(
    2, 'crust-person-search-2025-11-01.strategy-filters-v3'
  ),
  'exactly the V1, V2 and V3 Filters/mapping pairs are supported'
);

select results_eq(
  $$
    select capability::text, version_number::integer,
      private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number in (8, 9))
      or (capability = 'strategy_agent_response' and version_number in (4, 5))
    order by capability, version_number
  $$,
  $$
    values
      ('strategy_agent_response'::text, 4,
        'crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('strategy_agent_response'::text, 5,
        'crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('strategy_generation'::text, 8,
        'crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('strategy_generation'::text, 9,
        'crust-person-search-2025-11-01.strategy-filters-v3'::text)
  $$,
  'generation v9 and agent v5 select V3 while earlier ordinals keep their pair'
);

-- Exactly the content checked by the TypeScript parity vector in
-- packages/domain/test/strategy-filters-v3.test.ts.
create function pg_temp.parity_filters() returns jsonb
language sql immutable as $function$
  select '{"hardConstraints":[],"root":{"children":[{"id":"current_role","kind":"same_employment","predicate":{"children":[{"field":"current_title","id":"title","kind":"set","polarity":"include","values":["Software Engineer"]},{"field":"current_seniority","id":"seniority","kind":"enum_set","values":["Director","Senior"]},{"comparison":"gte","field":"current_company_tenure_years","id":"tenure","kind":"integer_bound","value":2}],"id":"current_predicate","kind":"all"},"scope":"current"},{"comparison":"gte","field":"years_of_experience","id":"experience","kind":"integer_bound","value":5},{"field":"profile_updated_within","id":"fresh","kind":"recency_months","months":6},{"field":"education_field_of_study","id":"study","kind":"text","match":"all_words","polarity":"include","value":"Computer Science"},{"field":"open_to_work","id":"open","kind":"boolean","value":true}],"id":"root","kind":"all"},"schemaVersion":3}'::jsonb
$function$;

create function pg_temp.parity_criteria() returns jsonb
language sql immutable as $function$
  select '{"items":[{"description":"Builds distributed systems.","effect":"positive","hardConstraintFilterIds":[],"id":"systems","label":"Systems depth","magnitude":3,"ordinal":0,"weightLabel":"high"}],"schemaVersion":1}'::jsonb
$function$;

create function pg_temp.root_filters(p_kind text, p_children jsonb)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 3,
    'root', pg_catalog.jsonb_build_object(
      'id', 'root', 'kind', p_kind, 'children', p_children
    ),
    'hardConstraints', '[]'::jsonb
  )
$function$;

create function pg_temp.current_employment(p_children jsonb)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'id', 'current_role', 'kind', 'same_employment', 'scope', 'current',
    'predicate', pg_catalog.jsonb_build_object(
      'id', 'current_predicate', 'kind', 'all', 'children', p_children
    )
  )
$function$;

select ok(
  private.strategy_filters_v3_is_valid(pg_temp.parity_filters())
  and private.strategy_criteria_v3_is_valid(
    pg_temp.parity_criteria(), pg_temp.parity_filters()
  )
  and private.strategy_supported_content_is_valid(
    pg_temp.parity_filters(), pg_temp.parity_criteria(), 3, 1,
    'crust-person-search-2025-11-01.strategy-filters-v3'
  ),
  'every V3 leaf kind validates under the exact V3 pair'
);

select ok(
  not private.strategy_supported_content_is_valid(
    pg_temp.parity_filters(), pg_temp.parity_criteria(), 3, 1,
    'crust-person-search-2025-11-01.strategy-filters-v2'
  )
  and not private.strategy_filters_v2_is_valid(
    pg_catalog.jsonb_set(pg_temp.parity_filters(), '{schemaVersion}', '2')
  )
  and not private.strategy_filters_v3_is_valid(
    pg_catalog.jsonb_set(pg_temp.parity_filters(), '{schemaVersion}', '2')
  ),
  'V3 leaves never validate as V2 and V3 content requires its own mapping'
);

select ok(
  private.strategy_filters_v3_is_valid(
    pg_temp.root_filters('all', pg_catalog.jsonb_build_array(
      pg_temp.current_employment('[
        {"id":"description","kind":"text","field":"current_role_description",
         "match":"phrase","polarity":"include","value":"distributed systems"},
        {"id":"title","kind":"set","field":"current_title",
         "polarity":"include","values":["Engineer"]}
      ]'::jsonb)
    ))
  ),
  'the V3 vocabulary is a superset: reviewed V2 content validates as V3'
);

select is(
  private.strategy_content_checksum(
    pg_temp.parity_filters(), pg_temp.parity_criteria()
  ),
  'a719fe6eb280b7c33a2b2cdc66f7ef23eaca25eb280ddae22d2dc6f36491eb87',
  'the V3 content checksum matches the TypeScript canonical checksum'
);

select is(
  private.render_strategy_filters_v1(pg_temp.parity_filters()),
  'Targeting: (same current employment (current title is any of "Software Engineer" AND current seniority is any of "Director", "Senior" AND current company tenure in years gte 2) AND years of experience gte 5 AND profile updated within 6 months AND education field of study includes all words "Computer Science" AND open to work)',
  'the stored V3 rendering matches the TypeScript renderer byte for byte'
);

select results_eq(
  $$
    select private.strategy_filter_leaf_v3_is_valid(leaf.value)
    from (values
      (1, '{"id":"a","kind":"enum_set","field":"current_seniority","values":["Director","Senior"]}'::jsonb),
      (2, '{"id":"a","kind":"enum_set","field":"current_seniority","values":["senior"]}'::jsonb),
      (3, '{"id":"a","kind":"enum_set","field":"current_seniority","values":["Senior","Director"]}'::jsonb),
      (4, '{"id":"a","kind":"enum_set","field":"past_seniority","values":["Senior","Senior"]}'::jsonb),
      (5, '{"id":"a","kind":"enum_set","field":"any_function","values":["Arts and Design","Consulting","Customer Success and Support","Engineering","Finance","Human Resources","Legal","Marketing","Operations","Product Management","Research","Sales"]}'::jsonb),
      (6, '{"id":"a","kind":"enum_set","field":"any_seniority","values":["Manager"]}'::jsonb),
      (7, '{"id":"a","kind":"enum_set","field":"current_company_status","values":["active"]}'::jsonb),
      (8, '{"id":"a","kind":"enum_set","field":"current_company_status","values":["Active"]}'::jsonb),
      (9, '{"id":"a","kind":"enum_set","field":"current_title","values":["Senior"]}'::jsonb),
      (10, '{"id":"a","kind":"integer_bound","field":"years_of_experience","comparison":"lte","value":60}'::jsonb),
      (11, '{"id":"a","kind":"integer_bound","field":"years_of_experience","comparison":"lte","value":61}'::jsonb),
      (12, '{"id":"a","kind":"integer_bound","field":"past_company_headcount","comparison":"gte","value":0}'::jsonb),
      (13, '{"id":"a","kind":"integer_bound","field":"current_company_tenure_years","comparison":"gte","value":1.5}'::jsonb),
      (14, '{"id":"a","kind":"recency_months","field":"past_role_ended_within","months":120}'::jsonb),
      (15, '{"id":"a","kind":"recency_months","field":"profile_updated_within","months":0}'::jsonb),
      (16, '{"id":"a","kind":"recency_months","field":"profile_updated_within","months":121}'::jsonb),
      (17, '{"id":"a","kind":"boolean","field":"open_to_work","value":false}'::jsonb),
      (18, '{"id":"a","kind":"boolean","field":"no_current_employment","value":true,"extra":1}'::jsonb),
      (19, '{"id":"a","kind":"text","field":"education_field_of_study","match":"phrase","polarity":"include","value":"Physics"}'::jsonb),
      (20, '{"id":"a","kind":"text","field":"education_field_of_study","match":"all_words","polarity":"exclude","value":"Physics"}'::jsonb),
      (21, '{"id":"a","kind":"text","field":"education_field_of_study","match":"all_words","polarity":"include","value":"Physics"}'::jsonb)
    ) as leaf(ordinal, value)
    order by leaf.ordinal
  $$,
  $$
    values (true), (false), (false), (false), (true), (false), (true),
      (false), (false), (true), (false), (false), (false), (true), (false),
      (false), (false), (false), (false), (false), (true)
  $$,
  'V3 leaves accept only canonical sorted labels, bounded integers and closed shapes'
);

select results_eq(
  $$
    select private.strategy_filters_v3_is_valid(fixture.filters)
    from (values
      (1, pg_temp.root_filters('all', '[
        {"id":"unemployed","kind":"boolean","field":"no_current_employment","value":true},
        {"id":"title","kind":"set","field":"current_title","polarity":"include","values":["Engineer"]}
      ]'::jsonb)),
      (2, pg_temp.root_filters('any', '[
        {"id":"unemployed","kind":"boolean","field":"no_current_employment","value":true},
        {"id":"title","kind":"set","field":"current_title","polarity":"include","values":["Engineer"]}
      ]'::jsonb)),
      (3, pg_temp.root_filters('all', '[
        {"id":"senior","kind":"integer_bound","field":"years_of_experience","comparison":"gte","value":10},
        {"id":"junior","kind":"integer_bound","field":"years_of_experience","comparison":"lte","value":5}
      ]'::jsonb)),
      (4, pg_temp.root_filters('all', '[
        {"id":"senior","kind":"integer_bound","field":"years_of_experience","comparison":"gte","value":5},
        {"id":"junior","kind":"integer_bound","field":"years_of_experience","comparison":"lt","value":6}
      ]'::jsonb)),
      (5, pg_temp.root_filters('all', pg_catalog.jsonb_build_array(
        pg_temp.current_employment('[
          {"id":"senior","kind":"enum_set","field":"current_seniority","values":["Senior"]},
          {"id":"director","kind":"enum_set","field":"current_seniority","values":["Director"]}
        ]'::jsonb)))),
      (6, pg_temp.root_filters('all', pg_catalog.jsonb_build_array(
        pg_temp.current_employment('[
          {"id":"senior","kind":"enum_set","field":"current_seniority","values":["Director","Senior"]},
          {"id":"director","kind":"enum_set","field":"current_seniority","values":["Senior"]}
        ]'::jsonb)))),
      (7, pg_temp.root_filters('all', pg_catalog.jsonb_build_array(
        pg_temp.current_employment('[
          {"id":"title","kind":"set","field":"current_title","polarity":"include","values":["Engineer"]},
          {"id":"past_level","kind":"enum_set","field":"past_seniority","values":["Senior"]}
        ]'::jsonb)))),
      (8, pg_temp.root_filters('all', '[
        {"id":"title","kind":"set","field":"current_title","polarity":"include","values":["Engineer"]},
        {"id":"level","kind":"enum_set","field":"current_seniority","values":["Senior"]}
      ]'::jsonb)),
      (9, pg_catalog.jsonb_set(
        pg_temp.root_filters('all', '[
          {"id":"title","kind":"set","field":"current_title","polarity":"include","values":["Engineer"]}
        ]'::jsonb),
        '{hardConstraints}',
        '[{"id":"hard_level","kind":"enum_set","field":"current_seniority","values":["Senior"]}]'
      )),
      (10, pg_catalog.jsonb_set(
        pg_temp.root_filters('all', '[
          {"id":"unemployed","kind":"boolean","field":"no_current_employment","value":true}
        ]'::jsonb),
        '{hardConstraints}',
        '[{"id":"hard_intern","kind":"text","field":"current_title","match":"phrase","polarity":"exclude","value":"Intern"}]'
      )),
      (11, pg_temp.root_filters('all', '[
        {"id":"recent","kind":"same_employment","scope":"past","predicate":{"id":"recent_predicate","kind":"all","children":[
          {"id":"past_title","kind":"set","field":"past_title","polarity":"include","values":["Engineer"]},
          {"id":"ended","kind":"recency_months","field":"past_role_ended_within","months":6}
        ]}},
        {"id":"unemployed","kind":"boolean","field":"no_current_employment","value":true}
      ]'::jsonb))
    ) as fixture(ordinal, filters)
    order by fixture.ordinal
  $$,
  $$
    values (false), (true), (false), (true), (false), (true), (false),
      (false), (false), (true), (true)
  $$,
  'one retrieval route cannot require contradictory V3 leaves, and scope and hard-constraint rules still hold'
);

select ok(
  (private.current_strategy_capability_context(
    pg_catalog.transaction_timestamp()
  ) -> 'target') = '{
    "apiVersion":"2025-11-01",
    "compilerContractId":"strategy-crustdata-compiler-v3",
    "filtersSchemaVersion":3,
    "mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v3",
    "preflightPolicyVersion":2
  }'::jsonb
  and private.strategy_capability_context_v1_is_valid(
    private.current_strategy_capability_context(
      pg_catalog.transaction_timestamp()
    )
  ),
  'new capability contexts pin the exact V3 execution target'
);

select ok(
  private.strategy_capability_context_v1_is_valid(
    pg_catalog.jsonb_set(
      private.current_strategy_capability_context(
        pg_catalog.transaction_timestamp()
      ),
      '{target}',
      '{"apiVersion":"2025-11-01","compilerContractId":"strategy-crustdata-compiler-v2","filtersSchemaVersion":2,"mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v2","preflightPolicyVersion":2}'
    )
  )
  and not private.strategy_capability_context_v1_is_valid(
    pg_catalog.jsonb_set(
      private.current_strategy_capability_context(
        pg_catalog.transaction_timestamp()
      ),
      '{target}',
      '{"apiVersion":"2025-11-01","compilerContractId":"strategy-crustdata-compiler-v3","filtersSchemaVersion":2,"mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v2","preflightPolicyVersion":2}'
    )
  ),
  'contexts pinned before V3 stay valid while a mixed target is refused'
);

select is(
  private.strategy_compatibility_proposal_checksum(
    'a5200000-0000-4000-8000-000000000001', repeat('a', 64),
    '{"filters":{},"criteria":{}}'::jsonb, '[]'::jsonb
  ),
  private.strategy_sha256(private.strategy_canonical_json(
    '{"afterState":{"filters":{},"criteria":{}},"baseContentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","baseStrategyVersionId":"a5200000-0000-4000-8000-000000000001","proposalSchemaVersion":1,"targetFiltersSchemaVersion":3,"targetMappingContractId":"crust-person-search-2025-11-01.strategy-filters-v3","warnings":[]}'::jsonb
  )),
  'compatibility proposals are bound to the V3 target pair'
);

select ok(
  (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      like '%strategy-crustdata-compiler-v2%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid)
      like '%strategy-crustdata-compiler-v3%'
   from pg_catalog.pg_constraint constraint_row
   where constraint_row.conrelid = 'app.sourcing_run_jobs'::regclass
     and constraint_row.conname = 'sourcing_run_jobs_contract_check')
  and
  (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      like '%strategy-crustdata-compiler-v2%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid)
      like '%strategy-crustdata-compiler-v3%'
   from pg_catalog.pg_constraint constraint_row
   where constraint_row.conrelid = 'app.strategy_pool_probes'::regclass
     and constraint_row.conname = 'strategy_pool_probes_contract_check'),
  'historical V2 jobs and probes stay valid rows beside new V3 rows'
);

create function pg_temp.definition_contains(p_function text, p_needle text)
returns boolean language sql stable as $function$
  select pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(p_function::pg_catalog.regprocedure),
    p_needle
  ) > 0
$function$;

select ok(
  pg_temp.definition_contains(
    'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
    'p_expected_filters_schema_version <> 3')
  and not pg_temp.definition_contains(
    'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
    'strategy-crustdata-compiler-v2')
  and pg_temp.definition_contains(
    'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid)',
    'p_expected_filters_schema_version <> 3')
  and pg_temp.definition_contains(
    'private.sourcing_strategy_snapshot(uuid,boolean)',
    'version_record.filters_schema_version <> 3')
  and pg_temp.definition_contains(
    'private.commit_candidate_import(uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid,uuid)',
    'strategy_version_record.filters_schema_version<>3')
  and pg_temp.definition_contains(
    'private.load_strategy_pool_probe_basis(uuid,uuid,uuid,uuid)',
    '''filtersSchemaVersion'', 3,')
  and pg_temp.definition_contains(
    'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
    'filters_schema_version=3'),
  'Runs, activation, imports, probes and indexed preflight execute only the V3 contract'
);

select ok(
  pg_temp.definition_contains(
    'private.load_strategy_execution_readiness(uuid,uuid,uuid)',
    'filters_schema_version in (1, 2)')
  and pg_temp.definition_contains(
    'private.load_strategy_compatibility_review_base(uuid,uuid,uuid)',
    'filters_schema_version in (1, 2)')
  and pg_temp.definition_contains(
    'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
    'p_target_filters_schema_version is distinct from 3')
  and pg_temp.definition_contains(
    'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
    '(2, ''crust-person-search-2025-11-01.strategy-filters-v2'')')
  and pg_temp.definition_contains(
    'private.validate_strategy_compatibility_version(uuid)',
    'parent_record.filters_schema_version in (1, 2)'),
  'approved V1 and V2 Strategies are repaired through the zero-warning V3 compatibility review'
);

select ok(
  pg_temp.definition_contains(
    'private.request_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
    '{$defs,filters_schema_version_v3,enum}')
  and pg_temp.definition_contains(
    'private.request_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
    '{$defs,filters_schema_version_v3,enum}')
  and pg_temp.definition_contains(
    'private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid)',
    'base_version.mapping_contract_id')
  and pg_temp.definition_contains(
    'private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid)',
    'base_version.mapping_contract_id'),
  'new expansion and feedback work needs a V3 base and V3 prompt grammar while pending proposals keep their base pair'
);

select ok(
  pg_temp.definition_contains(
    'private.normalize_strategy_v2_metadata()',
    'crust-person-search-2025-11-01.strategy-filters-v3')
  and pg_temp.definition_contains(
    'private.strategy_direct_change_is_valid(jsonb,jsonb,text,jsonb,jsonb)',
    'crust-person-search-2025-11-01.strategy-filters-v3')
  and pg_temp.definition_contains(
    'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)',
    'strategy-filters-v3'' then 3')
  and pg_temp.definition_contains(
    'private.load_strategy_generation_input(uuid,uuid)',
    'private.strategy_prompt_mapping_contract_id(prompt_record.id)'),
  'version metadata, direct edits and generation derive the V3 pair from content or prompt'
);

select ok(
  pg_catalog.to_regprocedure(
    'private.strategy_filters_v3_patch_function(regprocedure,text,text,integer)'
  ) is null,
  'the migration-only patch helper does not survive the migration'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.strategy_filter_leaf_v3_is_valid(jsonb)',
      'private.strategy_filters_v3_as_v2(jsonb)',
      'private.strategy_filter_route_leaves(jsonb,text[])',
      'private.strategy_filter_leaves_share_route(text[],text[])',
      'private.strategy_filter_leaves_contradict(jsonb,jsonb)',
      'private.strategy_filters_v3_conflicts_absent(jsonb)',
      'private.strategy_filters_v3_is_valid(jsonb)',
      'private.strategy_criteria_v3_is_valid(jsonb,jsonb)'
    ]::text[]) as function_row(signature)
    cross join pg_catalog.unnest(array[
      'anon', 'authenticated', 'service_role', 'provena_web',
      'provena_worker', 'provena_backup'
    ]::text[]) as caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name, function_row.signature, 'EXECUTE'
    )
  ),
  'the V3 validators are internal helpers with no runtime grant'
);

-- A5-17 projection V2 composes with the V3 compiler: a V3 wire filter under the
-- additive V2 fields and the recency-first sort is a snapshot-schema-2 request.
select is(
  private.sourcing_request_profile_schema_version(pg_catalog.jsonb_build_object(
    'fields','[
      "crustdata_person_id","basic_profile.name","basic_profile.headline",
      "basic_profile.current_title","basic_profile.location",
      "professional_network.profile_picture_permalink",
      "social_handles.professional_network_identifier.profile_url",
      "experience.employment_details.current",
      "experience.employment_details.past","education.schools",
      "metadata.updated_at","profile_ranking","basic_profile.normalized_title"
    ]'::jsonb,
    'filters','{"op":"and","conditions":[
      {"field":"experience.employment_details.current.title","type":"in",
        "value":["Software Engineer"]},
      {"field":"experience.employment_details.current.seniority_level",
        "type":"=","value":"Senior"},
      {"field":"experience.employment_details.current.function_category",
        "type":"=","value":"Engineering"}
    ]}'::jsonb,
    'limit',300,
    'sorts','[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
  )),
  2,
  'a V3 compiled request with projection V2 and the recency sort is a V2 request'
);

select ok(
  pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%scoring_policy_version = ANY (ARRAY[1, 2])%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%strategy-crustdata-compiler-v3%',
  'the Run job contract keeps scoring policy 2 beside the V3 compiler pair'
)
from pg_catalog.pg_constraint constraint_row
where constraint_row.conrelid = 'app.sourcing_run_jobs'::regclass
  and constraint_row.conname = 'sourcing_run_jobs_contract_check';

select * from finish();
rollback;
