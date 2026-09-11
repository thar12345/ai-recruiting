-- A5-20: Filters V3. New Strategy content targets the widened V3 vocabulary
-- and its Crust Person Search mapping. V1/V2 history stays readable; an
-- approved V2 Strategy must pass the zero-warning compatibility review before
-- another Run, probe, import or AI proposal can use it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260911160000', '20260908022000', null);

-- Reviewed function bodies are patched in place, as A5-04 did, so every
-- untouched line keeps its reviewed bytes. A patch that does not match its
-- exact expected occurrence count aborts the migration.
create function private.strategy_filters_v3_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text,
  p_occurrences integer default 1
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  occurrences integer;
begin
  definition := pg_catalog.pg_get_functiondef(p_function);
  occurrences := (
    pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, p_old, ''))
  ) / pg_catalog.length(p_old);
  if occurrences is distinct from p_occurrences then
    raise exception 'A5-20 could not patch %: matched % time(s), expected %',
      p_function, occurrences, p_occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

create or replace function private.strategy_contract_pair_is_supported(
  p_filters_schema_version integer,
  p_mapping_contract_id text
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select (p_filters_schema_version, p_mapping_contract_id) in (
    (1, 'crust-person-search-2025-11-01.strategy-filters-v1'),
    (2, 'crust-person-search-2025-11-01.strategy-filters-v2'),
    (3, 'crust-person-search-2025-11-01.strategy-filters-v3')
  )
$function$;

-- Generation v9 and agent v5 are the first prompts whose output grammar is
-- Filters V3; earlier ordinals keep the pair they were reviewed under.
create or replace function private.strategy_prompt_mapping_contract_id(
  p_prompt_version_id uuid
)
returns text
language sql
stable
parallel safe
set search_path = ''
as $function$
  select case
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.provider = 'testkit'
      and prompt_row.model_default = 'strategy-generator-fake'
      and prompt_row.prompt_template in (
        'Synthetic local-only Strategy prompt.',
        'Synthetic browser-only Strategy prompt.'
      )
      and prompt_row.schema_hash =
        'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.provider = 'testkit'
      and prompt_row.model_default = 'strategy-agent-fake'
      and prompt_row.prompt_template in (
        'Synthetic local-only Strategy agent prompt.',
        'Synthetic browser-only Strategy agent prompt.'
      )
      and prompt_row.schema_hash =
        'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.version_number between 1 and 6
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.version_number between 7 and 8
      then 'crust-person-search-2025-11-01.strategy-filters-v2'
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.version_number = 9
      then 'crust-person-search-2025-11-01.strategy-filters-v3'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.version_number between 1 and 2
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.version_number between 3 and 4
      then 'crust-person-search-2025-11-01.strategy-filters-v2'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.version_number = 5
      then 'crust-person-search-2025-11-01.strategy-filters-v3'
    else null
  end
  from app.ai_prompt_versions prompt_row
  where prompt_row.id = p_prompt_version_id
$function$;

-- Validates only the leaves V3 introduces. Labels are the exact canonical
-- vocabulary the TypeScript normalizer writes; no case folding happens here.
create function private.strategy_filter_leaf_v3_is_valid(p_leaf jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  leaf_kind text;
  leaf_field text;
  leaf_text text;
  vocabulary text[];
  bound_minimum numeric;
  bound_maximum numeric;
begin
  if pg_catalog.jsonb_typeof(p_leaf) <> 'object'
    or (p_leaf ->> 'id') !~ '^[a-z][a-z0-9_]{0,63}$' then
    return false;
  end if;
  leaf_kind := p_leaf ->> 'kind';
  leaf_field := p_leaf ->> 'field';

  if leaf_kind = 'enum_set' then
    vocabulary := case
      when leaf_field in ('current_seniority', 'past_seniority', 'any_seniority')
        then array[
          'CXO', 'Director', 'Entry Level', 'Entry Level Manager',
          'Experienced Manager', 'In Training', 'Manager', 'Owner / Partner',
          'Senior', 'Strategic', 'Vice President'
        ]::text[]
      when leaf_field in ('current_function', 'past_function', 'any_function')
        then array[
          'Accounting', 'Administrative', 'Arts and Design',
          'Business Development', 'Community and Social Services', 'Consulting',
          'Customer Success and Support', 'Education', 'Engineering',
          'Entrepreneurship', 'Finance', 'Healthcare Services',
          'Human Resources', 'Information Technology', 'Legal', 'Marketing',
          'Media and Communication', 'Military and Protective Services',
          'Operations', 'Product Management', 'Program and Project Management',
          'Purchasing', 'Quality Assurance', 'Real Estate', 'Research', 'Sales',
          'Support'
        ]::text[]
      when leaf_field = 'current_company_status'
        then array['active', 'deleted']::text[]
    end;
    return vocabulary is not null
      and private.strategy_json_has_exact_keys(
        p_leaf, array['id','kind','field','values']::text[]
      )
      and pg_catalog.jsonb_typeof(p_leaf -> 'values') = 'array'
      and pg_catalog.jsonb_array_length(p_leaf -> 'values') between 1 and 12
      and not exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_leaf -> 'values') item(value)
        where pg_catalog.jsonb_typeof(item.value) <> 'string'
          or not ((item.value #>> '{}') = any(vocabulary))
      )
      and not exists (
        select 1
        from (
          select item.value #>> '{}' as value,
            pg_catalog.lag(item.value #>> '{}') over (
              order by item.ordinality
            ) as prior
          from pg_catalog.jsonb_array_elements(p_leaf -> 'values')
            with ordinality as item(value, ordinality)
        ) ordered
        where ordered.prior is not null
          and ordered.prior collate "C" >= ordered.value collate "C"
      );
  elsif leaf_kind = 'integer_bound' then
    if leaf_field = 'past_company_headcount' then
      bound_minimum := 1;
      bound_maximum := 10000000;
    elsif leaf_field in ('years_of_experience', 'current_company_tenure_years') then
      bound_minimum := 0;
      bound_maximum := 60;
    else
      return false;
    end if;
    return private.strategy_json_has_exact_keys(
        p_leaf, array['id','kind','field','comparison','value']::text[]
      )
      and p_leaf ->> 'comparison' in ('gt','gte','lt','lte')
      and pg_catalog.jsonb_typeof(p_leaf -> 'value') = 'number'
      and (p_leaf ->> 'value')::numeric
        = pg_catalog.trunc((p_leaf ->> 'value')::numeric)
      and (p_leaf ->> 'value')::numeric between bound_minimum and bound_maximum;
  elsif leaf_kind = 'recency_months' then
    return leaf_field in ('past_role_ended_within', 'profile_updated_within')
      and private.strategy_json_has_exact_keys(
        p_leaf, array['id','kind','field','months']::text[]
      )
      and pg_catalog.jsonb_typeof(p_leaf -> 'months') = 'number'
      and (p_leaf ->> 'months')::numeric
        = pg_catalog.trunc((p_leaf ->> 'months')::numeric)
      and (p_leaf ->> 'months')::numeric between 1 and 120;
  elsif leaf_kind = 'boolean' then
    return leaf_field in (
        'recently_changed_jobs', 'open_to_work', 'no_current_employment'
      )
      and private.strategy_json_has_exact_keys(
        p_leaf, array['id','kind','field','value']::text[]
      )
      and p_leaf -> 'value' = 'true'::jsonb;
  elsif leaf_kind = 'text' then
    leaf_text := p_leaf ->> 'value';
    return leaf_field = 'education_field_of_study'
      and private.strategy_json_has_exact_keys(
        p_leaf, array['id','kind','field','match','polarity','value']::text[]
      )
      and p_leaf ->> 'match' = 'all_words'
      and p_leaf ->> 'polarity' = 'include'
      and pg_catalog.jsonb_typeof(p_leaf -> 'value') = 'string'
      and pg_catalog.normalize(leaf_text, 'NFC') = leaf_text
      and pg_catalog.btrim(leaf_text) = leaf_text
      and pg_catalog.char_length(leaf_text) between 1 and 200
      and leaf_text !~ '[[:cntrl:]]'
      and pg_catalog.strpos(leaf_text, '|') = 0;
  end if;
  return false;
exception when others then
  return false;
end
$function$;

-- Validation-only translation: each V3 leaf becomes a V2 leaf with the same
-- id, employment scope and positivity, so the frozen V2/V1 validator stays the
-- authority for every structural rule. Invalid V3 leaves raise.
create function private.strategy_filters_v3_as_v2(p_value jsonb)
returns jsonb
language plpgsql
immutable
strict
parallel safe
set search_path = ''
as $function$
declare
  result jsonb;
  leaf_field text;
begin
  if pg_catalog.jsonb_typeof(p_value) = 'array' then
    select coalesce(
      pg_catalog.jsonb_agg(
        private.strategy_filters_v3_as_v2(item.value)
        order by item.ordinality
      ),
      '[]'::jsonb
    ) into result
    from pg_catalog.jsonb_array_elements(p_value)
      with ordinality as item(value, ordinality);
    return result;
  elsif pg_catalog.jsonb_typeof(p_value) = 'object' then
    leaf_field := p_value ->> 'field';
    if leaf_field in (
      'current_seniority', 'past_seniority', 'any_seniority',
      'current_function', 'past_function', 'any_function',
      'current_company_status', 'past_company_headcount',
      'years_of_experience', 'current_company_tenure_years',
      'past_role_ended_within', 'profile_updated_within',
      'recently_changed_jobs', 'open_to_work', 'no_current_employment',
      'education_field_of_study'
    ) then
      if not private.strategy_filter_leaf_v3_is_valid(p_value) then
        raise exception using errcode = '22023',
          message = 'Invalid Filters V3 leaf.';
      end if;
      return case
        when leaf_field in (
          'current_seniority', 'current_function', 'current_company_status',
          'current_company_tenure_years'
        ) then pg_catalog.jsonb_build_object(
          'id', p_value -> 'id', 'kind', 'integer_bound',
          'field', 'current_company_headcount', 'comparison', 'gte', 'value', 1
        )
        when leaf_field in (
          'past_seniority', 'past_function', 'past_company_headcount',
          'past_role_ended_within'
        ) then pg_catalog.jsonb_build_object(
          'id', p_value -> 'id', 'kind', 'set', 'field', 'past_title',
          'polarity', 'include', 'values', '["x"]'::jsonb
        )
        when leaf_field in ('any_seniority', 'any_function')
          then pg_catalog.jsonb_build_object(
            'id', p_value -> 'id', 'kind', 'set', 'field', 'any_title',
            'polarity', 'include', 'values', '["x"]'::jsonb
          )
        else pg_catalog.jsonb_build_object(
          'id', p_value -> 'id', 'kind', 'text', 'field', 'headline',
          'match', 'all_words', 'polarity', 'include', 'value', 'x'
        )
      end;
    end if;
    select coalesce(
      pg_catalog.jsonb_object_agg(
        item.key, private.strategy_filters_v3_as_v2(item.value)
      ),
      '{}'::jsonb
    ) into result
    from pg_catalog.jsonb_each(p_value) as item(key, value);
    return result;
  end if;
  return p_value;
end
$function$;

-- Every leaf with the chain of groups above it. Same-employment wrappers are
-- transparent: their predicate group is what joins or separates leaves.
create function private.strategy_filter_route_leaves(
  p_node jsonb,
  p_ancestors text[]
)
returns table (leaf jsonb, ancestors text[])
language plpgsql
immutable
set search_path = ''
as $function$
declare
  child jsonb;
  next_ancestors text[];
begin
  if p_node ->> 'kind' in ('all','any') then
    next_ancestors := p_ancestors
      || ((p_node ->> 'kind') || ':' || (p_node ->> 'id'));
    for child in
      select item.value
      from pg_catalog.jsonb_array_elements(p_node -> 'children')
        with ordinality item(value, ordinality)
      order by item.ordinality
    loop
      return query select nested.leaf, nested.ancestors
      from private.strategy_filter_route_leaves(child, next_ancestors) nested;
    end loop;
  elsif p_node ->> 'kind' in ('same_employment','same_employment_hard') then
    return query select nested.leaf, nested.ancestors
    from private.strategy_filter_route_leaves(
      p_node -> 'predicate', p_ancestors
    ) nested;
  else
    leaf := p_node;
    ancestors := p_ancestors;
    return next;
  end if;
end
$function$;

-- Two leaves meet in one retrieval route exactly when their lowest common
-- group is a conjunction.
create function private.strategy_filter_leaves_share_route(
  p_left text[],
  p_right text[]
)
returns boolean
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  shared_kind text := 'all';
  ancestor_position integer;
begin
  for ancestor_position in 1..least(
    coalesce(pg_catalog.array_length(p_left, 1), 0),
    coalesce(pg_catalog.array_length(p_right, 1), 0)
  ) loop
    exit when p_left[ancestor_position] is distinct from p_right[ancestor_position];
    shared_kind := pg_catalog.split_part(p_left[ancestor_position], ':', 1);
  end loop;
  return shared_kind = 'all';
end
$function$;

create function private.strategy_filter_leaves_contradict(
  p_left jsonb,
  p_right jsonb
)
returns boolean
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  current_fields constant text[] := array[
    'current_title', 'current_company_name', 'current_company_domain',
    'current_company_industry', 'current_company_type',
    'current_company_headcount', 'current_role_tenure',
    'current_role_is_primary', 'current_role_description',
    'current_seniority', 'current_function', 'current_company_status',
    'current_company_tenure_years'
  ]::text[];
  left_minimum numeric;
  left_maximum numeric;
  right_minimum numeric;
  right_maximum numeric;
begin
  if (
      p_left ->> 'kind' = 'boolean'
      and p_left ->> 'field' = 'no_current_employment'
      and (p_right ->> 'field') = any(current_fields)
      and coalesce(p_right ->> 'polarity', 'include') = 'include'
    ) or (
      p_right ->> 'kind' = 'boolean'
      and p_right ->> 'field' = 'no_current_employment'
      and (p_left ->> 'field') = any(current_fields)
      and coalesce(p_left ->> 'polarity', 'include') = 'include'
    ) then
    return true;
  end if;
  if p_left ->> 'kind' = 'integer_bound'
    and p_right ->> 'kind' = 'integer_bound'
    and p_left ->> 'field' = p_right ->> 'field'
    and p_left ->> 'field' in (
      'past_company_headcount', 'years_of_experience',
      'current_company_tenure_years'
    ) then
    left_minimum := case p_left ->> 'comparison'
      when 'gt' then (p_left ->> 'value')::numeric + 1
      when 'gte' then (p_left ->> 'value')::numeric
      else -1000000000 end;
    left_maximum := case p_left ->> 'comparison'
      when 'lt' then (p_left ->> 'value')::numeric - 1
      when 'lte' then (p_left ->> 'value')::numeric
      else 1000000000 end;
    right_minimum := case p_right ->> 'comparison'
      when 'gt' then (p_right ->> 'value')::numeric + 1
      when 'gte' then (p_right ->> 'value')::numeric
      else -1000000000 end;
    right_maximum := case p_right ->> 'comparison'
      when 'lt' then (p_right ->> 'value')::numeric - 1
      when 'lte' then (p_right ->> 'value')::numeric
      else 1000000000 end;
    return greatest(left_minimum, right_minimum)
      > least(left_maximum, right_maximum);
  end if;
  if p_left ->> 'kind' = 'enum_set'
    and p_right ->> 'kind' = 'enum_set'
    and p_left ->> 'field' = p_right ->> 'field' then
    return not exists (
      select 1
      from pg_catalog.jsonb_array_elements_text(p_left -> 'values') left_value
      join pg_catalog.jsonb_array_elements_text(p_right -> 'values') right_value
        on left_value = right_value
    );
  end if;
  return false;
end
$function$;

create function private.strategy_filters_v3_conflicts_absent(p_filters jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  with leaves as (
    select pg_catalog.row_number() over () as ordinal, route.leaf,
      route.ancestors
    from (
      select nested.leaf, nested.ancestors
      from private.strategy_filter_route_leaves(
        p_filters -> 'root', array['all:~top']::text[]
      ) nested
      union all
      select nested.leaf, nested.ancestors
      from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
        as clause(value)
      cross join lateral private.strategy_filter_route_leaves(
        clause.value, array['all:~top']::text[]
      ) nested
    ) route
  )
  select not exists (
    select 1
    from leaves left_leaf
    join leaves right_leaf on left_leaf.ordinal < right_leaf.ordinal
    where private.strategy_filter_leaves_contradict(
        left_leaf.leaf, right_leaf.leaf
      )
      and private.strategy_filter_leaves_share_route(
        left_leaf.ancestors, right_leaf.ancestors
      )
  )
$function$;

create function private.strategy_filters_v3_is_valid(p_filters jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  translated jsonb;
begin
  if not private.strategy_json_has_exact_keys(
    p_filters, array['schemaVersion','root','hardConstraints']::text[]
  ) or p_filters -> 'schemaVersion' <> '3'::jsonb then
    return false;
  end if;
  translated := pg_catalog.jsonb_set(
    private.strategy_filters_v3_as_v2(p_filters),
    '{schemaVersion}',
    '2'::jsonb
  );
  if not private.strategy_filters_v2_is_valid(translated) then
    return false;
  end if;
  return private.strategy_filters_v3_conflicts_absent(p_filters);
exception when others then
  return false;
end
$function$;

create function private.strategy_criteria_v3_is_valid(
  p_criteria jsonb,
  p_filters jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  translated jsonb;
begin
  if not private.strategy_filters_v3_is_valid(p_filters) then
    return false;
  end if;
  translated := pg_catalog.jsonb_set(
    private.strategy_filters_v3_as_v2(p_filters),
    '{schemaVersion}',
    '2'::jsonb
  );
  return private.strategy_criteria_v2_is_valid(p_criteria, translated);
exception when others then
  return false;
end
$function$;

create or replace function private.strategy_supported_content_is_valid(
  p_filters jsonb,
  p_criteria jsonb,
  p_filters_schema_version integer,
  p_criteria_schema_version integer,
  p_mapping_contract_id text
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select p_criteria_schema_version = 1
    and private.strategy_contract_pair_is_supported(
      p_filters_schema_version, p_mapping_contract_id
    )
    and case p_filters_schema_version
      when 1 then private.strategy_criteria_v1_is_valid(p_criteria, p_filters)
      when 2 then private.strategy_criteria_v2_is_valid(p_criteria, p_filters)
      when 3 then private.strategy_criteria_v3_is_valid(p_criteria, p_filters)
      else false
    end
$function$;

create or replace function private.strategy_grounding_v1_is_valid(
  p_grounding jsonb,
  p_filters jsonb,
  p_criteria jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  translated jsonb;
begin
  if p_filters -> 'schemaVersion' = '1'::jsonb then
    return private.strategy_grounding_v1_historical_is_valid(
      p_grounding, p_filters, p_criteria
    );
  elsif p_filters -> 'schemaVersion' = '2'::jsonb
    and private.strategy_criteria_v2_is_valid(p_criteria, p_filters) then
    translated := pg_catalog.jsonb_set(
      private.strategy_filters_v2_as_v1(p_filters),
      '{schemaVersion}',
      '1'::jsonb
    );
    return private.strategy_grounding_v1_historical_is_valid(
      p_grounding, translated, p_criteria
    );
  elsif p_filters -> 'schemaVersion' = '3'::jsonb
    and private.strategy_criteria_v3_is_valid(p_criteria, p_filters) then
    translated := pg_catalog.jsonb_set(
      private.strategy_filters_v2_as_v1(
        pg_catalog.jsonb_set(
          private.strategy_filters_v3_as_v2(p_filters),
          '{schemaVersion}',
          '2'::jsonb
        )
      ),
      '{schemaVersion}',
      '1'::jsonb
    );
    return private.strategy_grounding_v1_historical_is_valid(
      p_grounding, translated, p_criteria
    );
  end if;
  return false;
exception when others then
  return false;
end
$function$;

create or replace function private.strategy_content_checksum(
  p_filters jsonb,
  p_criteria jsonb
)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select case p_filters ->> 'schemaVersion'
    when '1' then private.strategy_content_checksum_v1(p_filters, p_criteria)
    when '2' then private.strategy_sha256(
      private.strategy_canonical_json(
        pg_catalog.jsonb_build_object(
          'content', pg_catalog.jsonb_build_object(
            'criteria', p_criteria,
            'filters', p_filters
          ),
          'mappingContractId',
            'crust-person-search-2025-11-01.strategy-filters-v2',
          'schemaVersion', 2
        )
      )
    )
    when '3' then private.strategy_sha256(
      private.strategy_canonical_json(
        pg_catalog.jsonb_build_object(
          'content', pg_catalog.jsonb_build_object(
            'criteria', p_criteria,
            'filters', p_filters
          ),
          'mappingContractId',
            'crust-person-search-2025-11-01.strategy-filters-v3',
          'schemaVersion', 2
        )
      )
    )
    else null
  end
$function$;

-- Byte-identical to renderStrategyFiltersV3 in packages/domain. Existing V1
-- and V2 labels and phrasing are unchanged.
create or replace function private.render_strategy_filter_leaf(p_leaf jsonb)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  label text;
  rendered_values text;
  center_value text;
begin
  label := case p_leaf ->> 'field'
    when 'any_company_domain' then 'company domain in any employment'
    when 'any_company_industry' then 'company industry in any employment'
    when 'any_company_name' then 'company in any employment'
    when 'any_function' then 'function in any employment'
    when 'any_seniority' then 'seniority in any employment'
    when 'any_title' then 'title in any employment'
    when 'current_company_domain' then 'current company domain'
    when 'current_company_headcount' then 'current company headcount'
    when 'current_company_industry' then 'current company industry'
    when 'current_company_name' then 'current company'
    when 'current_company_status' then 'current company status'
    when 'current_company_tenure_years' then 'current company tenure in years'
    when 'current_company_type' then 'current company type'
    when 'current_function' then 'current function'
    when 'current_role_description' then 'current role description'
    when 'current_role_is_primary' then 'current role is primary'
    when 'current_role_tenure' then 'current role tenure'
    when 'current_seniority' then 'current seniority'
    when 'current_title' then 'current title'
    when 'education_field_of_study' then 'education field of study'
    when 'headline' then 'headline'
    when 'no_current_employment' then 'no current employment'
    when 'open_to_work' then 'open to work'
    when 'past_company_domain' then 'past company domain'
    when 'past_company_headcount' then 'past company headcount'
    when 'past_company_industry' then 'past company industry'
    when 'past_company_name' then 'past company'
    when 'past_function' then 'past function'
    when 'past_role_ended_within' then 'past role ended'
    when 'past_seniority' then 'past seniority'
    when 'past_title' then 'past title'
    when 'person_city' then 'city'
    when 'person_country' then 'country'
    when 'person_location' then 'location'
    when 'person_region' then 'region'
    when 'profile_summary' then 'profile summary'
    when 'profile_updated_within' then 'profile updated'
    when 'recently_changed_jobs' then 'recently changed jobs'
    when 'skill' then 'skill'
    when 'years_of_experience' then 'years of experience'
  end;
  if p_leaf ->> 'kind' = 'text' then
    return label || ' ' || case (p_leaf ->> 'polarity')
      when 'exclude' then 'excludes phrase'
      else case (p_leaf ->> 'match')
        when 'phrase' then 'includes phrase' else 'includes all words' end
    end || ' ' || pg_catalog.to_jsonb(p_leaf ->> 'value')::text;
  elsif p_leaf ->> 'kind' = 'set' then
    select pg_catalog.string_agg(item.value::text, ', ' order by item.ordinality)
    into rendered_values
    from pg_catalog.jsonb_array_elements(p_leaf -> 'values')
      with ordinality item(value, ordinality);
    return label || ' ' || case (p_leaf ->> 'polarity')
      when 'include' then 'is any of ' else 'is none of ' end || rendered_values;
  elsif p_leaf ->> 'kind' = 'enum_set' then
    select pg_catalog.string_agg(item.value::text, ', ' order by item.ordinality)
    into rendered_values
    from pg_catalog.jsonb_array_elements(p_leaf -> 'values')
      with ordinality item(value, ordinality);
    return label || ' is any of ' || rendered_values;
  elsif p_leaf ->> 'kind' = 'integer_bound' then
    return label || ' ' || (p_leaf ->> 'comparison') || ' '
      || (p_leaf ->> 'value');
  elsif p_leaf ->> 'kind' = 'tenure_months' then
    return label || ' ' || (p_leaf ->> 'comparison') || ' '
      || (p_leaf ->> 'months') || ' months';
  elsif p_leaf ->> 'kind' = 'recency_months' then
    return label || ' within ' || (p_leaf ->> 'months') || ' months';
  elsif p_leaf ->> 'kind' = 'radius' then
    center_value := case (p_leaf -> 'center' ->> 'kind')
      when 'label' then pg_catalog.to_jsonb(
        p_leaf -> 'center' ->> 'value'
      )::text
      else (p_leaf -> 'center' ->> 'latitude') || ','
        || (p_leaf -> 'center' ->> 'longitude')
    end;
    return label || ' is ' || (p_leaf ->> 'relation') || ' '
      || (p_leaf ->> 'radiusKm') || ' km of ' || center_value;
  end if;
  return label;
end
$function$;

create or replace function private.normalize_strategy_v2_metadata()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.schema_version = 2 and new.filters_json -> 'schemaVersion' = '2'::jsonb
  then
    new.filters_schema_version := 2;
    new.criteria_schema_version := 1;
    new.mapping_contract_id :=
      'crust-person-search-2025-11-01.strategy-filters-v2';
  elsif new.schema_version = 2
    and new.filters_json -> 'schemaVersion' = '3'::jsonb then
    new.filters_schema_version := 3;
    new.criteria_schema_version := 1;
    new.mapping_contract_id :=
      'crust-person-search-2025-11-01.strategy-filters-v3';
  end if;
  return new;
end
$function$;

select private.strategy_filters_v3_patch_function(
  'private.strategy_direct_change_is_valid(jsonb,jsonb,text,jsonb,jsonb)',
  $old$        when '2' then
          'crust-person-search-2025-11-01.strategy-filters-v2'
        else ''$old$,
  $new$        when '2' then
          'crust-person-search-2025-11-01.strategy-filters-v2'
        when '3' then
          'crust-person-search-2025-11-01.strategy-filters-v3'
        else ''$new$
);

-- Generation output selects its pair from the pinned prompt row.
select private.strategy_filters_v3_patch_function(
  'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)',
  $old$        when 'crust-person-search-2025-11-01.strategy-filters-v2' then 2$old$,
  $new$        when 'crust-person-search-2025-11-01.strategy-filters-v2' then 2
        when 'crust-person-search-2025-11-01.strategy-filters-v3' then 3$new$
);

select private.strategy_filters_v3_patch_function(
  'private.load_strategy_generation_input(uuid,uuid)',
  $old$    and private.strategy_prompt_mapping_contract_id(prompt_record.id) =
      'crust-person-search-2025-11-01.strategy-filters-v2' then
    loaded.input_json := pg_catalog.jsonb_set(
      loaded.input_json,
      '{strategy,mappingContractId}',
      '"crust-person-search-2025-11-01.strategy-filters-v2"'::jsonb
    );$old$,
  $new$    and private.strategy_prompt_mapping_contract_id(prompt_record.id) in (
      'crust-person-search-2025-11-01.strategy-filters-v2',
      'crust-person-search-2025-11-01.strategy-filters-v3'
    ) then
    loaded.input_json := pg_catalog.jsonb_set(
      loaded.input_json,
      '{strategy,mappingContractId}',
      pg_catalog.to_jsonb(
        private.strategy_prompt_mapping_contract_id(prompt_record.id)
      )
    );$new$
);

-- New jobs pin the V3 execution target; V2-target contexts pinned before this
-- migration remain valid rows.
select private.strategy_filters_v3_patch_function(
  'private.current_strategy_capability_context(timestamp with time zone)',
  $old$      'compilerContractId', 'strategy-crustdata-compiler-v2',
      'filtersSchemaVersion', 2,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v2',$old$,
  $new$      'compilerContractId', 'strategy-crustdata-compiler-v3',
      'filtersSchemaVersion', 3,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v3',$new$
);

select private.strategy_filters_v3_patch_function(
  'private.strategy_capability_context_v1_is_valid(jsonb)',
  $old$    or p_context -> 'target' <> '{
      "apiVersion":"2025-11-01",
      "compilerContractId":"strategy-crustdata-compiler-v2",
      "filtersSchemaVersion":2,
      "mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v2",
      "preflightPolicyVersion":2
    }'::jsonb$old$,
  $new$    or p_context -> 'target' not in (
      '{
        "apiVersion":"2025-11-01",
        "compilerContractId":"strategy-crustdata-compiler-v2",
        "filtersSchemaVersion":2,
        "mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v2",
        "preflightPolicyVersion":2
      }'::jsonb,
      '{
        "apiVersion":"2025-11-01",
        "compilerContractId":"strategy-crustdata-compiler-v3",
        "filtersSchemaVersion":3,
        "mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v3",
        "preflightPolicyVersion":2
      }'::jsonb
    )$new$
);

select private.strategy_filters_v3_patch_function(
  'private.load_strategy_execution_readiness(uuid,uuid,uuid)',
  $old$  elsif version_record.filters_schema_version = 1 then$old$,
  $new$  elsif version_record.filters_schema_version in (1, 2) then$new$
);

-- Compatibility review now lands every historical V1 or V2 Strategy on V3.
select private.strategy_filters_v3_patch_function(
  'private.load_strategy_compatibility_review_base(uuid,uuid,uuid)',
  $old$    when version_record.filters_schema_version = 1$old$,
  $new$    when version_record.filters_schema_version in (1, 2)$new$
);

create or replace function private.strategy_compatibility_proposal_checksum(
  p_base_strategy_version_id uuid,
  p_base_content_checksum text,
  p_after_state jsonb,
  p_warnings jsonb
)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'afterState', p_after_state,
      'baseContentChecksum', p_base_content_checksum,
      'baseStrategyVersionId', p_base_strategy_version_id,
      'proposalSchemaVersion', 1,
      'targetFiltersSchemaVersion', 3,
      'targetMappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v3',
      'warnings', p_warnings
    )
  ))
$function$;

select private.strategy_filters_v3_patch_function(
  'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
  $old$    or p_expected_filters_schema_version is distinct from 1
    or p_expected_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
  $new$    or p_expected_filters_schema_version is null
    or p_expected_mapping_contract_id is null
    or (p_expected_filters_schema_version, p_expected_mapping_contract_id)
      not in (
        (1, 'crust-person-search-2025-11-01.strategy-filters-v1'),
        (2, 'crust-person-search-2025-11-01.strategy-filters-v2')
      )$new$
);

select private.strategy_filters_v3_patch_function(
  'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
  $old$    or p_target_filters_schema_version is distinct from 2
    or p_target_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or p_target_filters_schema_version is distinct from 3
    or p_target_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
  $old$  elsif base_version.filters_schema_version = 2 then$old$,
  $new$  elsif base_version.filters_schema_version = 3 then$new$
);

select private.strategy_filters_v3_patch_function(
  'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
  $old$      new_filters, new_criteria, 2, 1,
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$      new_filters, new_criteria, 3, 1,
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)',
  $old$    null, actor_record.id, 2, 2, 1,
    'crust-person-search-2025-11-01.strategy-filters-v2',$old$,
  $new$    null, actor_record.id, 2, 3, 1,
    'crust-person-search-2025-11-01.strategy-filters-v3',$new$
);

-- Historical compatibility versions (V1 -> V2) stay valid; new ones are V3
-- from a V1 or V2 parent.
select private.strategy_filters_v3_patch_function(
  'private.validate_strategy_compatibility_version(uuid)',
  $old$    or version_record.filters_schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or version_record.criteria_schema_version <> 1
    or not (
      (
        version_record.filters_schema_version = 2
        and version_record.mapping_contract_id =
          'crust-person-search-2025-11-01.strategy-filters-v2'
        and parent_record.filters_schema_version = 1
      ) or (
        version_record.filters_schema_version = 3
        and version_record.mapping_contract_id =
          'crust-person-search-2025-11-01.strategy-filters-v3'
        and parent_record.filters_schema_version in (1, 2)
      )
    )$new$
);

select private.strategy_filters_v3_patch_function(
  'private.validate_strategy_compatibility_version(uuid)',
  $old$    or parent_record.filters_schema_version <> 1
    or parent_record.criteria_schema_version <> 1
    or parent_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
  $new$    or parent_record.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      parent_record.filters_schema_version,
      parent_record.mapping_contract_id
    )$new$
);

-- Runs, activation, imports, indexed preflight and pool probes execute only
-- the current V3 contract.
select private.strategy_filters_v3_patch_function(
  'private.sourcing_strategy_snapshot(uuid,boolean)',
  $old$    or version_record.filters_schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or version_record.filters_schema_version <> 3
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid)',
  $old$    or p_expected_filters_schema_version <> 2
    or p_expected_criteria_schema_version <> 1
    or p_expected_mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or p_expected_filters_schema_version <> 3
    or p_expected_criteria_schema_version <> 1
    or p_expected_mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$    or p_expected_filters_schema_version <> 2
    or p_expected_criteria_schema_version <> 1
    or p_expected_mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or p_expected_filters_schema_version <> 3
    or p_expected_criteria_schema_version <> 1
    or p_expected_mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$    or p_capability_context #>> '{target,compilerContractId}' <>
      'strategy-crustdata-compiler-v2'
    or p_capability_context #>> '{target,filtersSchemaVersion}' <> '2'
    or p_capability_context #>> '{target,mappingContractId}' <>
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or p_capability_context #>> '{target,compilerContractId}' <>
      'strategy-crustdata-compiler-v3'
    or p_capability_context #>> '{target,filtersSchemaVersion}' <> '3'
    or p_capability_context #>> '{target,mappingContractId}' <>
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$      'compilerId','strategy-crustdata-compiler-v2',
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v2',$old$,
  $new$      'compilerId','strategy-crustdata-compiler-v3',
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v3',$new$,
  2
);

select private.strategy_filters_v3_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  $old$    '2025-11-01','strategy-crustdata-compiler-v2',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',$old$,
  $new$    '2025-11-01','strategy-crustdata-compiler-v3',3,1,
    'crust-person-search-2025-11-01.strategy-filters-v3',$new$
);

alter table app.sourcing_run_jobs
  drop constraint sourcing_run_jobs_contract_check,
  add constraint sourcing_run_jobs_contract_check check (
    request_schema_version = 1
    and sourcing_contract_version = 1
    and run_policy_version = 1
    and scoring_policy_version = 1
    and thresholds_version = 1
    and search_cost_policy_version = 1
    and api_version = '2025-11-01'
    and criteria_schema_version = 1
    and (compiler_id, filters_schema_version, mapping_contract_id) in (
      ('strategy-crustdata-compiler-v2', 2,
        'crust-person-search-2025-11-01.strategy-filters-v2'),
      ('strategy-crustdata-compiler-v3', 3,
        'crust-person-search-2025-11-01.strategy-filters-v3')
    )
  );

select private.strategy_filters_v3_patch_function(
  'private.commit_candidate_import(uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid,uuid)',
  $old$    or strategy_version_record.filters_schema_version<>2 or strategy_version_record.criteria_schema_version<>1$old$,
  $new$    or strategy_version_record.filters_schema_version<>3 or strategy_version_record.criteria_schema_version<>1$new$
);

select private.strategy_filters_v3_patch_function(
  'private.commit_candidate_import(uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid,uuid)',
  $old$    'strategy-crustdata-compiler-v2',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',p_selection_checksum,$old$,
  $new$    'strategy-crustdata-compiler-v3',3,1,
    'crust-person-search-2025-11-01.strategy-filters-v3',p_selection_checksum,$new$
);

select private.strategy_filters_v3_patch_function(
  'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
  $old$and strategy_id=strategy_record.id and filters_schema_version=2)$old$,
  $new$and strategy_id=strategy_record.id and filters_schema_version=3)$new$
);

select private.strategy_filters_v3_patch_function(
  'private.strategy_indexed_literals(uuid)',
  $old$where version.id=p_version_id and version.filters_schema_version=2$old$,
  $new$where version.id=p_version_id and version.filters_schema_version=3$new$
);

select private.strategy_filters_v3_patch_function(
  'private.load_strategy_pool_probe_basis(uuid,uuid,uuid,uuid)',
  $old$    or version_record.filters_schema_version is distinct from 2
    or version_record.mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or version_record.filters_schema_version is distinct from 3
    or version_record.mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.load_strategy_pool_probe_basis(uuid,uuid,uuid,uuid)',
  $old$    'filtersSchemaVersion', 2,$old$,
  $new$    'filtersSchemaVersion', 3,$new$
);

select private.strategy_filters_v3_patch_function(
  'private.admit_strategy_pool_probe(uuid,uuid,uuid,uuid,text,text,text,text,text,text,uuid,uuid)',
  $old$    or p_compiler_id is distinct from 'strategy-crustdata-compiler-v2'
    or p_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or p_compiler_id is distinct from 'strategy-crustdata-compiler-v3'
    or p_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.admit_strategy_pool_probe(uuid,uuid,uuid,uuid,text,text,text,text,text,text,uuid,uuid)',
  $old$    or version_record.filters_schema_version is distinct from 2$old$,
  $new$    or version_record.filters_schema_version is distinct from 3$new$
);

alter table app.strategy_pool_probes
  drop constraint strategy_pool_probes_contract_check,
  add constraint strategy_pool_probes_contract_check check ((
    (compiler_id, mapping_contract_id) in (
      ('strategy-crustdata-compiler-v2',
        'crust-person-search-2025-11-01.strategy-filters-v2'),
      ('strategy-crustdata-compiler-v3',
        'crust-person-search-2025-11-01.strategy-filters-v3')
    )) is true);

-- New expansion and recent-feedback proposals need a V3 base and a prompt
-- whose output schema is the V3 grammar; in-flight V2 proposals keep their
-- own base pair through output validation and confirmation.
select private.strategy_filters_v3_patch_function(
  'private.request_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
  $old$    or version_record.schema_version<>2 or version_record.filters_schema_version<>2$old$,
  $new$    or version_record.schema_version<>2 or version_record.filters_schema_version<>3$new$
);

select private.strategy_filters_v3_patch_function(
  'private.request_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
  $old$  if prompt_record.id is null then$old$,
  $new$  if prompt_record.id is null
    or prompt_record.output_schema_json
      #> '{$defs,filters_schema_version_v3,enum}' is distinct from '[3]'::jsonb then$new$
);

select private.strategy_filters_v3_patch_function(
  'private.request_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
  $old$    or version_record.filters_schema_version<>2
    or version_record.mapping_contract_id<>'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    or version_record.filters_schema_version<>3
    or version_record.mapping_contract_id<>'crust-person-search-2025-11-01.strategy-filters-v3'$new$
);

select private.strategy_filters_v3_patch_function(
  'private.request_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
  $old$  if prompt_record.id is null then$old$,
  $new$  if prompt_record.id is null
    or prompt_record.output_schema_json
      #> '{$defs,filters_schema_version_v3,enum}' is distinct from '[3]'::jsonb then$new$
);

select private.strategy_filters_v3_patch_function(
  'private.strategy_expansion_output_is_valid(jsonb,jsonb,uuid,uuid,jsonb,jsonb)',
  $old$    after_state->'filters',after_state->'criteria',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    after_state->'filters',after_state->'criteria',
    (p_base_filters->>'schemaVersion')::integer,1,
    case p_base_filters->>'schemaVersion'
      when '2' then 'crust-person-search-2025-11-01.strategy-filters-v2'
      when '3' then 'crust-person-search-2025-11-01.strategy-filters-v3'
      else '' end$new$
);

select private.strategy_filters_v3_patch_function(
  'private.strategy_feedback_review_output_is_valid(uuid,jsonb,jsonb,jsonb)',
  $old$    after_state->'filters',after_state->'criteria',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2'$old$,
  $new$    after_state->'filters',after_state->'criteria',
    (p_base_filters->>'schemaVersion')::integer,1,
    case p_base_filters->>'schemaVersion'
      when '2' then 'crust-person-search-2025-11-01.strategy-filters-v2'
      when '3' then 'crust-person-search-2025-11-01.strategy-filters-v3'
      else '' end$new$
);

select private.strategy_filters_v3_patch_function(
  'private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid)',
  $old$    or not private.strategy_supported_content_is_valid(new_filters,new_criteria,2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2')$old$,
  $new$    or not private.strategy_supported_content_is_valid(new_filters,new_criteria,
    base_version.filters_schema_version,1,base_version.mapping_contract_id)$new$
);

select private.strategy_filters_v3_patch_function(
  'private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid)',
  $old$    proposal.ai_run_id,member_record.id,2,2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',p_role_id,company_record.id,$old$,
  $new$    proposal.ai_run_id,member_record.id,2,base_version.filters_schema_version,1,
    base_version.mapping_contract_id,p_role_id,company_record.id,$new$
);

select private.strategy_filters_v3_patch_function(
  'private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid)',
  $old$  if not private.strategy_supported_content_is_valid(new_filters,new_criteria,2,1,
      'crust-person-search-2025-11-01.strategy-filters-v2')$old$,
  $new$  if not private.strategy_supported_content_is_valid(new_filters,new_criteria,
      base_version.filters_schema_version,1,base_version.mapping_contract_id)$new$
);

select private.strategy_filters_v3_patch_function(
  'private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid)',
  $old$    review_row.ai_run_id,member_row.id,2,2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',p_role_id,company_row.id,$old$,
  $new$    review_row.ai_run_id,member_row.id,2,base_version.filters_schema_version,1,
    base_version.mapping_contract_id,p_role_id,company_row.id,$new$
);

select private.strategy_filters_v3_patch_function(
  'private.load_strategy_expansion_workspace(uuid,uuid,uuid)',
  $old$'baseState',case when base_version.filters_schema_version=2 then$old$,
  $new$'baseState',case when base_version.filters_schema_version in (2,3) then$new$
);

drop function private.strategy_filters_v3_patch_function(
  pg_catalog.regprocedure, text, text, integer
);

comment on function private.strategy_filters_v3_is_valid(jsonb) is
  'Closed Filters V3 validator: the V2 structure over the V3 vocabulary plus the V3 route conflict rule.';
comment on function private.strategy_filter_leaf_v3_is_valid(jsonb) is
  'Exact canonical shape of each leaf Filters V3 introduces.';
comment on function private.strategy_filters_v3_conflicts_absent(jsonb) is
  'True when no retrieval route requires contradictory V3 leaves.';

revoke all privileges on function
  private.strategy_filter_leaf_v3_is_valid(jsonb),
  private.strategy_filters_v3_as_v2(jsonb),
  private.strategy_filter_route_leaves(jsonb,text[]),
  private.strategy_filter_leaves_share_route(text[],text[]),
  private.strategy_filter_leaves_contradict(jsonb,jsonb),
  private.strategy_filters_v3_conflicts_absent(jsonb),
  private.strategy_filters_v3_is_valid(jsonb),
  private.strategy_criteria_v3_is_valid(jsonb,jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

reset search_path;
reset role;
commit;
