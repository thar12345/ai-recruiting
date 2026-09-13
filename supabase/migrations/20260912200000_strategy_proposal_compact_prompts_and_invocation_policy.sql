-- PRO-195: Strategy expansion and recent-feedback review proposals inside a
-- reviewed deadline. On a String AI-sized synthetic Strategy the complete
-- after-state took 35 to 71 seconds and up to 5,147 output tokens, past the
-- 30-second deadline and 4,000-token cap the v1 purpose policy pins. Output
-- size, not reasoning, set the latency, so expansion v6 and feedback review v6
-- answer an unchanged block as null and name the Filters edits that validate.
-- Immutable invocation policy rows pin each v6 prompt's deadline, output cap,
-- claim lease and price ceiling; every earlier prompt keeps the v1 policy.
-- Both prompt rows are seeded inactive and form one reviewed activation set.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912200000', '20260908022000', null);

do $strategy_expansion_prompt_v6$
declare
  prompt_id constant uuid := 'a5120000-0000-4000-8000-000000000006';
  expected_prompt_hash constant text :=
    '6689c3f51e2d651b48e117c26193bcd35ef70be1fae9caa3bd407f439a232bf2';
  expected_schema_hash constant text :=
    'e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb';
  output_schema constant jsonb := $strategy_expansion_prompt_v6_schema${"$defs":{"company_cohort_query":{"additionalProperties":false,"properties":{"acquisitionStatus":{"anyOf":[{"enum":["acquired"],"type":"string"},{"type":"null"}]},"companyDomains":{"items":{"type":"string"},"maxItems":10,"type":"array"},"companyLimit":{"maximum":50,"minimum":1,"type":"integer"},"companyNames":{"items":{"type":"string"},"maxItems":10,"type":"array"},"headcountGrowth":{"anyOf":[{"additionalProperties":false,"properties":{"comparison":{"enum":["gte","lte"],"type":"string"},"percent":{"maximum":1000,"minimum":-100,"type":"integer"},"window":{"enum":["3m","6m","12m"],"type":"string"}},"required":["comparison","percent","window"],"type":"object"},{"type":"null"}]},"headcountTotal":{"anyOf":[{"additionalProperties":false,"properties":{"maximum":{"anyOf":[{"maximum":10000000,"minimum":1,"type":"integer"},{"type":"null"}]},"minimum":{"anyOf":[{"maximum":10000000,"minimum":1,"type":"integer"},{"type":"null"}]}},"required":["maximum","minimum"],"type":"object"},{"type":"null"}]},"industries":{"items":{"type":"string"},"maxItems":5,"type":"array"},"lastFundraiseBeforeMonths":{"anyOf":[{"maximum":240,"minimum":1,"type":"integer"},{"type":"null"}]}},"required":["acquisitionStatus","companyDomains","companyLimit","companyNames","headcountGrowth","headcountTotal","industries","lastFundraiseBeforeMonths"],"type":"object"},"content":{"additionalProperties":false,"properties":{"criteria":{"$ref":"#/$defs/criteria"},"filters":{"$ref":"#/$defs/filters"}},"required":["criteria","filters"],"type":"object"},"content_block":{"enum":["filters","criteria"],"type":"string"},"criteria":{"additionalProperties":false,"properties":{"items":{"items":{"anyOf":[{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["high"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["heavy"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["hard_exclude"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"type":"null"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"type":"null"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"}]},"maxItems":20,"minItems":1,"type":"array"},"schemaVersion":{"$ref":"#/$defs/schema_version"}},"required":["items","schemaVersion"],"type":"object"},"document_group_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/filter_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_1"},{"$ref":"#/$defs/same_employment_1"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_2"},{"$ref":"#/$defs/same_employment_2"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_4":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_3"},{"$ref":"#/$defs/same_employment_3"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_role_description"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_seniority","past_seniority","any_seniority"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["CXO","Director","Entry Level","Entry Level Manager","Experienced Manager","In Training","Owner / Partner","Senior","Strategic","Vice President"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_function","past_function","any_function"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["Arts and Design","Consulting","Customer Success and Support","Engineering","Finance","Human Resources","Legal","Marketing","Operations","Product Management","Research","Sales"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_company_status"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["active","deleted"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount","past_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_tenure_years"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":60,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["past_role_ended_within"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["recency_months"],"type":"string"},"months":{"maximum":120,"minimum":1,"type":"integer"}},"required":["field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"employment_predicate_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/employment_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_1"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_2"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"filter_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","headline","profile_summary","current_role_description","skill"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["education_field_of_study"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words"],"type":"string"},"polarity":{"enum":["include"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type","person_country","person_region","person_city"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_seniority","past_seniority","any_seniority"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["CXO","Director","Entry Level","Entry Level Manager","Experienced Manager","In Training","Owner / Partner","Senior","Strategic","Vice President"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_function","past_function","any_function"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["Arts and Design","Consulting","Customer Success and Support","Engineering","Finance","Human Resources","Legal","Marketing","Operations","Product Management","Research","Sales"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_company_status"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["active","deleted"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount","past_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["years_of_experience","current_company_tenure_years"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":60,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["past_role_ended_within","profile_updated_within"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["recency_months"],"type":"string"},"months":{"maximum":120,"minimum":1,"type":"integer"}},"required":["field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"center":{"anyOf":[{"additionalProperties":false,"properties":{"kind":{"enum":["label"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"kind":{"enum":["coordinates"],"type":"string"},"latitude":{"maximum":90,"minimum":-90,"type":"number"},"longitude":{"maximum":180,"minimum":-180,"type":"number"}},"required":["kind","latitude","longitude"],"type":"object"}]},"field":{"enum":["person_location"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["radius"],"type":"string"},"radiusKm":{"maximum":500,"minimum":1,"type":"number"},"relation":{"enum":["within","outside"],"type":"string"}},"required":["center","field","id","kind","radiusKm","relation"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary","recently_changed_jobs","open_to_work","no_current_employment"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"filters":{"additionalProperties":false,"properties":{"hardConstraints":{"items":{"anyOf":[{"$ref":"#/$defs/filter_leaf"},{"$ref":"#/$defs/same_employment_hard"}]},"maxItems":20,"type":"array"},"root":{"$ref":"#/$defs/document_group_4"},"routes":{"anyOf":[{"items":{"$ref":"#/$defs/route"},"maxItems":4,"minItems":1,"type":"array"},{"type":"null"}]},"schemaVersion":{"$ref":"#/$defs/filters_schema_version_v3"}},"required":["hardConstraints","root","routes","schemaVersion"],"type":"object"},"filters_schema_version_v3":{"enum":[3],"type":"integer"},"key":{"pattern":"^[a-z][a-z0-9_]{0,63}$","type":"string"},"literal":{"pattern":"^[^|]+$","type":"string"},"route":{"anyOf":[{"additionalProperties":false,"properties":{"childId":{"$ref":"#/$defs/key"},"intent":{"type":"string"},"kind":{"enum":["filtered"],"type":"string"},"share":{"maximum":100,"minimum":10,"type":"integer"},"sort":{"enum":["provider_id","recently_changed_jobs","profile_updated","role_started","company_tenure"],"type":"string"}},"required":["childId","intent","kind","share","sort"],"type":"object"},{"additionalProperties":false,"properties":{"childId":{"$ref":"#/$defs/key"},"intent":{"type":"string"},"kind":{"enum":["ranked"],"type":"string"},"query":{"type":"string"},"share":{"maximum":100,"minimum":10,"type":"integer"}},"required":["childId","intent","kind","query","share"],"type":"object"},{"additionalProperties":false,"properties":{"childId":{"$ref":"#/$defs/key"},"companyQuery":{"$ref":"#/$defs/company_cohort_query"},"employment":{"enum":["current","recently_left"],"type":"string"},"intent":{"type":"string"},"kind":{"enum":["company_cohort"],"type":"string"},"leftWithinMonths":{"anyOf":[{"maximum":24,"minimum":1,"type":"integer"},{"type":"null"}]},"share":{"maximum":100,"minimum":10,"type":"integer"},"sort":{"enum":["provider_id","recently_changed_jobs","profile_updated","role_started","company_tenure"],"type":"string"}},"required":["childId","companyQuery","employment","intent","kind","leftWithinMonths","share","sort"],"type":"object"}]},"same_employment_1":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_1"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_2":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_2"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_3":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_hard":{"additionalProperties":false,"properties":{"hardLeafIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment_hard"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["hardLeafIds","id","kind","predicate","scope"],"type":"object"},"schema_version":{"enum":[1],"type":"integer"},"source_key":{"type":"string"}},"additionalProperties":false,"properties":{"afterState":{"additionalProperties":false,"properties":{"criteria":{"anyOf":[{"$ref":"#/$defs/criteria"},{"type":"null"}]},"filters":{"anyOf":[{"$ref":"#/$defs/filters"},{"type":"null"}]}},"required":["criteria","filters"],"type":"object"},"changedBlocks":{"items":{"enum":["filters","criteria"],"type":"string"},"maxItems":2,"type":"array"},"reason":{"type":"string"},"schemaVersion":{"$ref":"#/$defs/schema_version"},"sourceReferences":{"items":{"additionalProperties":false,"properties":{"sourceKey":{"type":"string"},"sourceKind":{"enum":["aggregate","company_brain","role_brain","strategy"],"type":"string"}},"required":["sourceKey","sourceKind"],"type":"object"},"maxItems":20,"minItems":1,"type":"array"},"warnings":{"items":{"additionalProperties":false,"properties":{"code":{"enum":["firm_constraint_changed","limited_recall_expected"],"type":"string"},"message":{"type":"string"},"requiresAcknowledgement":{"type":"boolean"}},"required":["code","message","requiresAcknowledgement"],"type":"object"},"maxItems":10,"type":"array"}},"required":["afterState","changedBlocks","reason","schemaVersion","sourceReferences","warnings"],"type":"object"}$strategy_expansion_prompt_v6_schema$;
  amendment constant text := $strategy_expansion_prompt_v6_amendment$

Compact proposal amendment (v6): afterState.filters and afterState.criteria are each null when that block is unchanged from the base; return a block in full only when you change it, and list exactly the returned blocks in changedBlocks. When no safe change exists, return both blocks null and an empty changedBlocks. Make the smallest change the evidence supports, using only these Filters edits: add or remove values in an existing set or enum_set leaf; change an integer_bound, tenure or recency value; remove a narrowing leaf from a group that keeps at least one child, or from a same_employment predicate that keeps at least two leaves; add an exclusion as a new text leaf with polarity exclude in hardConstraints; change a route share or sort. Never put an exclusion leaf inside root, never add a positive title, seniority, function, company status, headcount or tenure leaf to hardConstraints, never add a group, a same_employment node or a root child, and never remove a root child or its route. Each values list names every value once, in ascending order; Staff and Principal individual contributors are labelled Senior, so never repeat a label to express them. A new leaf takes a new id used nowhere else. Criteria edits change a label, a description or a magnitude with its matching weightLabel, or add or remove a positive or penalty item; list the items so the first has ordinal 0 and each next ordinal is one more, renumbering after a removal. Every hardConstraintFilterIds list names only ids present in the after-state hardConstraints, each once, sorted in ascending order, and a new hard constraint's id goes into exactly one hard_exclude criterion at its sorted position: adding exclude_lead to exclude_director and exclude_vp gives exclude_director, exclude_lead, exclude_vp. When the returned hardConstraints differ from the base in any way, warnings includes firm_constraint_changed with requiresAcknowledgement true. reason is one non-empty plain sentence.$strategy_expansion_prompt_v6_amendment$;
  expected_prompt text;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
begin
  if private.strategy_sha256(private.strategy_canonical_json(output_schema))
      is distinct from expected_schema_hash
    or output_schema #> '{$defs,filters_schema_version_v3,enum}'
      is distinct from '[3]'::jsonb
    or pg_catalog.jsonb_array_length(output_schema #> '{$defs,route,anyOf}') <> 3
    or pg_catalog.jsonb_array_length(
      output_schema #> '{properties,afterState,properties,filters,anyOf}'
    ) <> 2
    or pg_catalog.jsonb_array_length(
      output_schema #> '{properties,afterState,properties,criteria,anyOf}'
    ) <> 2 then
    raise exception using errcode = '23514',
      message = 'Strategy expansion V6 schema hash changed.';
  end if;

  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a5120000-0000-4000-8000-000000000005'::uuid
    and prompt_row.capability = 'strategy_expansion'
    and prompt_row.version_number = 5
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5-mini'
    and prompt_row.schema_hash =
      '388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637'
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = '06c0cc6f2702527897143837ba7ed9534e7c86bdfba9e1d0ca6b2c24c3210d8f';

  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy expansion V5 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || amendment;

  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy expansion V6 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_expansion'
    and prompt_row.version_number = 6;

  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5-mini'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from output_schema
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy expansion V6 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy expansion V6 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_expansion', 6, 'openai', 'gpt-5-mini',
      expected_prompt, output_schema, expected_schema_hash
    );
  end if;
end
$strategy_expansion_prompt_v6$;

do $strategy_feedback_review_prompt_v6$
declare
  prompt_id constant uuid := 'a5130000-0000-4000-8000-000000000006';
  expected_prompt_hash constant text :=
    '50926aa952985c67eee4012339ee19ad0c2227bd7bcb418659e7ebc438224aaf';
  expected_schema_hash constant text :=
    '5a0666b23a5ca8cf58de04447aeef80c5367de394dcb2978a2fce796460ac31a';
  output_schema constant jsonb := $strategy_feedback_review_prompt_v6_schema${"$defs":{"company_cohort_query":{"additionalProperties":false,"properties":{"acquisitionStatus":{"anyOf":[{"enum":["acquired"],"type":"string"},{"type":"null"}]},"companyDomains":{"items":{"type":"string"},"maxItems":10,"type":"array"},"companyLimit":{"maximum":50,"minimum":1,"type":"integer"},"companyNames":{"items":{"type":"string"},"maxItems":10,"type":"array"},"headcountGrowth":{"anyOf":[{"additionalProperties":false,"properties":{"comparison":{"enum":["gte","lte"],"type":"string"},"percent":{"maximum":1000,"minimum":-100,"type":"integer"},"window":{"enum":["3m","6m","12m"],"type":"string"}},"required":["comparison","percent","window"],"type":"object"},{"type":"null"}]},"headcountTotal":{"anyOf":[{"additionalProperties":false,"properties":{"maximum":{"anyOf":[{"maximum":10000000,"minimum":1,"type":"integer"},{"type":"null"}]},"minimum":{"anyOf":[{"maximum":10000000,"minimum":1,"type":"integer"},{"type":"null"}]}},"required":["maximum","minimum"],"type":"object"},{"type":"null"}]},"industries":{"items":{"type":"string"},"maxItems":5,"type":"array"},"lastFundraiseBeforeMonths":{"anyOf":[{"maximum":240,"minimum":1,"type":"integer"},{"type":"null"}]}},"required":["acquisitionStatus","companyDomains","companyLimit","companyNames","headcountGrowth","headcountTotal","industries","lastFundraiseBeforeMonths"],"type":"object"},"content":{"additionalProperties":false,"properties":{"criteria":{"$ref":"#/$defs/criteria"},"filters":{"$ref":"#/$defs/filters"}},"required":["criteria","filters"],"type":"object"},"content_block":{"enum":["filters","criteria"],"type":"string"},"criteria":{"additionalProperties":false,"properties":{"items":{"items":{"anyOf":[{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["high"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["heavy"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["hard_exclude"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"type":"null"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"type":"null"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"}]},"maxItems":20,"minItems":1,"type":"array"},"schemaVersion":{"$ref":"#/$defs/schema_version"}},"required":["items","schemaVersion"],"type":"object"},"document_group_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/filter_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_1"},{"$ref":"#/$defs/same_employment_1"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_2"},{"$ref":"#/$defs/same_employment_2"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_4":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_3"},{"$ref":"#/$defs/same_employment_3"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_role_description"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_seniority","past_seniority","any_seniority"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["CXO","Director","Entry Level","Entry Level Manager","Experienced Manager","In Training","Owner / Partner","Senior","Strategic","Vice President"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_function","past_function","any_function"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["Arts and Design","Consulting","Customer Success and Support","Engineering","Finance","Human Resources","Legal","Marketing","Operations","Product Management","Research","Sales"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_company_status"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["active","deleted"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount","past_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_tenure_years"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":60,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["past_role_ended_within"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["recency_months"],"type":"string"},"months":{"maximum":120,"minimum":1,"type":"integer"}},"required":["field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"employment_predicate_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/employment_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_1"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_2"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"filter_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","headline","profile_summary","current_role_description","skill"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["education_field_of_study"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words"],"type":"string"},"polarity":{"enum":["include"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type","person_country","person_region","person_city"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_seniority","past_seniority","any_seniority"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["CXO","Director","Entry Level","Entry Level Manager","Experienced Manager","In Training","Owner / Partner","Senior","Strategic","Vice President"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_function","past_function","any_function"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["Arts and Design","Consulting","Customer Success and Support","Engineering","Finance","Human Resources","Legal","Marketing","Operations","Product Management","Research","Sales"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_company_status"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["enum_set"],"type":"string"},"values":{"items":{"enum":["active","deleted"],"type":"string"},"maxItems":12,"minItems":1,"type":"array"}},"required":["field","id","kind","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount","past_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["years_of_experience","current_company_tenure_years"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":60,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["past_role_ended_within","profile_updated_within"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["recency_months"],"type":"string"},"months":{"maximum":120,"minimum":1,"type":"integer"}},"required":["field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"center":{"anyOf":[{"additionalProperties":false,"properties":{"kind":{"enum":["label"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"kind":{"enum":["coordinates"],"type":"string"},"latitude":{"maximum":90,"minimum":-90,"type":"number"},"longitude":{"maximum":180,"minimum":-180,"type":"number"}},"required":["kind","latitude","longitude"],"type":"object"}]},"field":{"enum":["person_location"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["radius"],"type":"string"},"radiusKm":{"maximum":500,"minimum":1,"type":"number"},"relation":{"enum":["within","outside"],"type":"string"}},"required":["center","field","id","kind","radiusKm","relation"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary","recently_changed_jobs","open_to_work","no_current_employment"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"filters":{"additionalProperties":false,"properties":{"hardConstraints":{"items":{"anyOf":[{"$ref":"#/$defs/filter_leaf"},{"$ref":"#/$defs/same_employment_hard"}]},"maxItems":20,"type":"array"},"root":{"$ref":"#/$defs/document_group_4"},"routes":{"anyOf":[{"items":{"$ref":"#/$defs/route"},"maxItems":4,"minItems":1,"type":"array"},{"type":"null"}]},"schemaVersion":{"$ref":"#/$defs/filters_schema_version_v3"}},"required":["hardConstraints","root","routes","schemaVersion"],"type":"object"},"filters_schema_version_v3":{"enum":[3],"type":"integer"},"key":{"pattern":"^[a-z][a-z0-9_]{0,63}$","type":"string"},"literal":{"pattern":"^[^|]+$","type":"string"},"route":{"anyOf":[{"additionalProperties":false,"properties":{"childId":{"$ref":"#/$defs/key"},"intent":{"type":"string"},"kind":{"enum":["filtered"],"type":"string"},"share":{"maximum":100,"minimum":10,"type":"integer"},"sort":{"enum":["provider_id","recently_changed_jobs","profile_updated","role_started","company_tenure"],"type":"string"}},"required":["childId","intent","kind","share","sort"],"type":"object"},{"additionalProperties":false,"properties":{"childId":{"$ref":"#/$defs/key"},"intent":{"type":"string"},"kind":{"enum":["ranked"],"type":"string"},"query":{"type":"string"},"share":{"maximum":100,"minimum":10,"type":"integer"}},"required":["childId","intent","kind","query","share"],"type":"object"},{"additionalProperties":false,"properties":{"childId":{"$ref":"#/$defs/key"},"companyQuery":{"$ref":"#/$defs/company_cohort_query"},"employment":{"enum":["current","recently_left"],"type":"string"},"intent":{"type":"string"},"kind":{"enum":["company_cohort"],"type":"string"},"leftWithinMonths":{"anyOf":[{"maximum":24,"minimum":1,"type":"integer"},{"type":"null"}]},"share":{"maximum":100,"minimum":10,"type":"integer"},"sort":{"enum":["provider_id","recently_changed_jobs","profile_updated","role_started","company_tenure"],"type":"string"}},"required":["childId","companyQuery","employment","intent","kind","leftWithinMonths","share","sort"],"type":"object"}]},"same_employment_1":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_1"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_2":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_2"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_3":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_hard":{"additionalProperties":false,"properties":{"hardLeafIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment_hard"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["hardLeafIds","id","kind","predicate","scope"],"type":"object"},"schema_version":{"enum":[1],"type":"integer"},"source_key":{"type":"string"}},"additionalProperties":false,"properties":{"afterState":{"additionalProperties":false,"properties":{"criteria":{"anyOf":[{"$ref":"#/$defs/criteria"},{"type":"null"}]},"filters":{"anyOf":[{"$ref":"#/$defs/filters"},{"type":"null"}]}},"required":["criteria","filters"],"type":"object"},"changedBlocks":{"items":{"enum":["filters","criteria"],"type":"string"},"maxItems":2,"type":"array"},"reason":{"type":"string"},"schemaVersion":{"$ref":"#/$defs/schema_version"},"sourceFeedbackEventIds":{"items":{"format":"uuid","type":"string"},"maxItems":50,"minItems":1,"type":"array"},"warnings":{"items":{"additionalProperties":false,"properties":{"code":{"enum":["firm_constraint_changed","limited_feedback_evidence"],"type":"string"},"message":{"type":"string"},"requiresAcknowledgement":{"type":"boolean"}},"required":["code","message","requiresAcknowledgement"],"type":"object"},"maxItems":10,"type":"array"}},"required":["afterState","changedBlocks","reason","schemaVersion","sourceFeedbackEventIds","warnings"],"type":"object"}$strategy_feedback_review_prompt_v6_schema$;
  amendment constant text := $strategy_feedback_review_prompt_v6_amendment$

Compact proposal amendment (v6): afterState.filters and afterState.criteria are each null when that block is unchanged from the base; return a block in full only when you change it, and list exactly the returned blocks in changedBlocks. When no safe change exists, return both blocks null and an empty changedBlocks. Make the smallest change the evidence supports, using only these Filters edits: add or remove values in an existing set or enum_set leaf; change an integer_bound, tenure or recency value; remove a narrowing leaf from a group that keeps at least one child, or from a same_employment predicate that keeps at least two leaves; add an exclusion as a new text leaf with polarity exclude in hardConstraints; change a route share or sort. Never put an exclusion leaf inside root, never add a positive title, seniority, function, company status, headcount or tenure leaf to hardConstraints, never add a group, a same_employment node or a root child, and never remove a root child or its route. Each values list names every value once, in ascending order; Staff and Principal individual contributors are labelled Senior, so never repeat a label to express them. A new leaf takes a new id used nowhere else. Criteria edits change a label, a description or a magnitude with its matching weightLabel, or add or remove a positive or penalty item; list the items so the first has ordinal 0 and each next ordinal is one more, renumbering after a removal. Every hardConstraintFilterIds list names only ids present in the after-state hardConstraints, each once, sorted in ascending order, and a new hard constraint's id goes into exactly one hard_exclude criterion at its sorted position: adding exclude_lead to exclude_director and exclude_vp gives exclude_director, exclude_lead, exclude_vp. When the returned hardConstraints differ from the base in any way, warnings includes firm_constraint_changed with requiresAcknowledgement true. reason is one non-empty plain sentence. sourceFeedbackEventIds copies each cited feedbackEventId exactly once from the supplied feedbackInputs.$strategy_feedback_review_prompt_v6_amendment$;
  expected_prompt text;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
begin
  if private.strategy_sha256(private.strategy_canonical_json(output_schema))
      is distinct from expected_schema_hash
    or output_schema #> '{$defs,filters_schema_version_v3,enum}'
      is distinct from '[3]'::jsonb
    or pg_catalog.jsonb_array_length(output_schema #> '{$defs,route,anyOf}') <> 3
    or pg_catalog.jsonb_array_length(
      output_schema #> '{properties,afterState,properties,filters,anyOf}'
    ) <> 2
    or pg_catalog.jsonb_array_length(
      output_schema #> '{properties,afterState,properties,criteria,anyOf}'
    ) <> 2 then
    raise exception using errcode = '23514',
      message = 'Strategy feedback review V6 schema hash changed.';
  end if;

  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a5130000-0000-4000-8000-000000000005'::uuid
    and prompt_row.capability = 'strategy_feedback_review'
    and prompt_row.version_number = 5
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5-mini'
    and prompt_row.schema_hash =
      '8c441e9197f965a20b8b6b3a282719210cf2f9e686bb87ff20206faa9ea9c83b'
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = '8f83d97ad138e597ede9204084ff37ec94e29521753c6859a7c740ea4b166d31';

  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy feedback review V5 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || amendment;

  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy feedback review V6 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_feedback_review'
    and prompt_row.version_number = 6;

  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5-mini'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from output_schema
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy feedback review V6 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy feedback review V6 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_feedback_review', 6, 'openai', 'gpt-5-mini',
      expected_prompt, output_schema, expected_schema_hash
    );
  end if;
end
$strategy_feedback_review_prompt_v6$;

-- One immutable row per prompt pins what a claimed call may spend and wait.
-- The lease must outlive the deadline plus a minute of validation and
-- settlement, so a result inside its deadline always settles under its claim.
create table app.sourcing_strategy_ai_invocation_policies (
  id text not null,
  version_number integer not null,
  capability text not null,
  prompt_version_id uuid not null,
  prompt_schema_hash text not null,
  prompt_template_checksum text not null,
  provider text not null,
  model text not null,
  input_maximum_utf8_bytes integer not null,
  input_token_maximum integer not null,
  output_token_maximum integer not null,
  wire_overhead_utf8_bytes integer not null,
  request_timeout_milliseconds integer not null,
  claim_lease_seconds integer not null,
  reasoning_effort text not null,
  store_responses boolean not null,
  tools_enabled boolean not null,
  sdk_max_retries integer not null,
  currency text not null,
  rate_unit text not null,
  input_rate_micro_usd_per_token numeric not null,
  output_rate_micro_usd_per_token numeric not null,
  rate_card_checked_on date not null,
  rate_card_source_uri text not null,
  maximum_cost_milli_usd bigint not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_strategy_ai_invocation_policies_pkey primary key (id),
  constraint sourcing_strategy_ai_invocation_policies_version_key
    unique (capability, version_number),
  -- The foreign key fixes the schema hash for a prompt id, so this pair is
  -- one policy per prompt and matches the relation Prisma can project.
  constraint sourcing_strategy_ai_invocation_policies_prompt_key
    unique (prompt_version_id, prompt_schema_hash),
  constraint sourcing_strategy_ai_invocation_policies_prompt_fkey
    foreign key (prompt_version_id, prompt_schema_hash)
    references app.ai_prompt_versions (id, schema_hash) on delete restrict,
  constraint sourcing_strategy_ai_invocation_policies_identity_check check (
    id ~ '^[a-z0-9][a-z0-9._:-]{0,127}$' and version_number > 0
      and capability in ('strategy_expansion', 'strategy_feedback_review')
      and provider = 'openai'
      and model in ('gpt-5-mini', 'gpt-5.6-terra')
      and prompt_schema_hash ~ '^[0-9a-f]{64}$'
      and prompt_template_checksum ~ '^[0-9a-f]{64}$'
  ),
  constraint sourcing_strategy_ai_invocation_policies_limits_check check (
    input_maximum_utf8_bytes = 128000 and input_token_maximum = 128000
      and wire_overhead_utf8_bytes = 4096
      and output_token_maximum between 1 and 32000
      and request_timeout_milliseconds between 1000 and 240000
      and claim_lease_seconds between 30 and 300
      and claim_lease_seconds * 1000 >= request_timeout_milliseconds + 60000
      and reasoning_effort = 'low'
      and not store_responses and not tools_enabled and sdk_max_retries = 0
  ),
  constraint sourcing_strategy_ai_invocation_policies_rate_check check (
    currency = 'USD' and rate_unit = 'micro_usd_per_token'
      and input_rate_micro_usd_per_token > 0
      and output_rate_micro_usd_per_token > 0
      and rate_card_source_uri ~ '^https://'
      and maximum_cost_milli_usd = pg_catalog.ceil((
        input_token_maximum * input_rate_micro_usd_per_token
          + output_token_maximum * output_rate_micro_usd_per_token
      ) / 1000)
  )
);
alter table app.sourcing_strategy_ai_invocation_policies enable row level security;
revoke all on app.sourcing_strategy_ai_invocation_policies from public, anon,
  authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
comment on table app.sourcing_strategy_ai_invocation_policies is
  'Immutable per-prompt Strategy expansion and feedback-review invocation limits: deadline, output cap, claim lease and price ceiling. Read only through private.sourcing_strategy_ai_cost_policy. No Person data.';
create trigger sourcing_strategy_ai_invocation_policies_immutable
before update or delete on app.sourcing_strategy_ai_invocation_policies
for each row execute function private.reject_immutable_product_row();

do $strategy_proposal_invocation_policies_v2$
declare
  inserted_count integer;
begin
  -- The gpt-5-mini standard rate card as the v1 policy checked it on
  -- 2026-09-10: 0.25 and 2 micro-USD per input and output token.
  insert into app.sourcing_strategy_ai_invocation_policies (
    id, version_number, capability, prompt_version_id, prompt_schema_hash,
    prompt_template_checksum, provider, model, input_maximum_utf8_bytes,
    input_token_maximum, output_token_maximum, wire_overhead_utf8_bytes,
    request_timeout_milliseconds, claim_lease_seconds, reasoning_effort,
    store_responses, tools_enabled, sdk_max_retries, currency, rate_unit,
    input_rate_micro_usd_per_token, output_rate_micro_usd_per_token,
    rate_card_checked_on, rate_card_source_uri, maximum_cost_milli_usd
  )
  select
    'a5-' || prompt_row.capability || '-gpt-5-mini-2026-09-12-v2', 2,
    prompt_row.capability, prompt_row.id, prompt_row.schema_hash,
    private.strategy_sha256(prompt_row.prompt_template), 'openai',
    prompt_row.model_default, 128000, 128000, 16000, 4096, 150000, 240, 'low',
    false, false, 0, 'USD', 'micro_usd_per_token', 0.25, 2, '2026-09-10',
    'https://developers.openai.com/api/docs/models/gpt-5-mini', 64
  from app.ai_prompt_versions as prompt_row
  where (prompt_row.id, prompt_row.capability, prompt_row.version_number,
      prompt_row.model_default, prompt_row.schema_hash) in (
    ('a5120000-0000-4000-8000-000000000006'::uuid, 'strategy_expansion', 6,
      'gpt-5-mini', 'e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb'),
    ('a5130000-0000-4000-8000-000000000006'::uuid, 'strategy_feedback_review', 6,
      'gpt-5-mini', '5a0666b23a5ca8cf58de04447aeef80c5367de394dcb2978a2fce796460ac31a')
  );
  get diagnostics inserted_count = row_count;
  if inserted_count <> 2 then
    raise exception using errcode = '23514',
      message = 'PRO-195 could not seed both invocation policies.';
  end if;
end
$strategy_proposal_invocation_policies_v2$;

-- A prompt with an invocation policy row gets that row as its purpose policy;
-- every other prompt keeps the unchanged v1 policy and its hash allowlist.
do $cost_policy_patch$
declare
  definition text;
  declare_marker constant text :=
    'declare prompt app.ai_prompt_versions%rowtype; input_rate numeric; output_rate numeric;';
  select_marker constant text := $select_marker$  select * into prompt from app.ai_prompt_versions where id=p_prompt_id;
$select_marker$;
  select_replacement constant text := $select_replacement$  select * into prompt from app.ai_prompt_versions where id=p_prompt_id;
  select policy_row.* into invocation
  from app.sourcing_strategy_ai_invocation_policies as policy_row
  where policy_row.prompt_version_id=p_prompt_id;
  if invocation.id is not null then
    if prompt.id is null or prompt.capability<>invocation.capability
      or prompt.provider<>invocation.provider
      or prompt.model_default<>invocation.model
      or prompt.activated_at is null or prompt.retired_at is not null
      or prompt.schema_hash<>invocation.prompt_schema_hash
      or prompt.schema_hash<>private.strategy_sha256(private.strategy_canonical_json(prompt.output_schema_json))
      or private.strategy_sha256(prompt.prompt_template)<>invocation.prompt_template_checksum
    then return null; end if;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',2,'id',invocation.id,'purpose',prompt.capability,
      'model',invocation.model,'provider',invocation.provider,
      'promptId',prompt.id,'promptSchemaHash',prompt.schema_hash,
      'promptTemplateChecksum',invocation.prompt_template_checksum,
      'inputMaximumUtf8Bytes',invocation.input_maximum_utf8_bytes,
      'inputTokenMaximum',invocation.input_token_maximum,
      'outputTokenMaximum',invocation.output_token_maximum,
      'wireOverheadUtf8Bytes',invocation.wire_overhead_utf8_bytes,
      'requestTimeoutMilliseconds',invocation.request_timeout_milliseconds,
      'claimLeaseSeconds',invocation.claim_lease_seconds,
      'reasoningEffort',invocation.reasoning_effort,
      'inputRateMicroUsdPerToken',invocation.input_rate_micro_usd_per_token,
      'outputRateMicroUsdPerToken',invocation.output_rate_micro_usd_per_token,
      'currency',invocation.currency,'rateUnit',invocation.rate_unit,
      'rateCheckedOn',invocation.rate_card_checked_on,
      'rateSourceUri',invocation.rate_card_source_uri,
      'maximumCostMilliUsd',invocation.maximum_cost_milli_usd,
      'maximumAttemptsPerBasis',2,'storeResponses',invocation.store_responses,
      'sdkMaxRetries',invocation.sdk_max_retries,
      'toolsEnabled',invocation.tools_enabled
    );
  end if;
$select_replacement$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.sourcing_strategy_ai_cost_policy(uuid)'::regprocedure
  );
  if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, declare_marker, '')
    ) <> pg_catalog.length(declare_marker)
    or pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, select_marker, '')
    ) <> pg_catalog.length(select_marker) then
    raise exception 'PRO-195 could not patch the purpose cost policy';
  end if;
  definition := pg_catalog.replace(
    definition, declare_marker,
    declare_marker || ' invocation app.sourcing_strategy_ai_invocation_policies%rowtype;'
  );
  execute pg_catalog.replace(definition, select_marker, select_replacement);
end
$cost_policy_patch$;

-- Claims hand the worker the limits the run pinned and refuse, before the
-- paid-call reservation, a lease that cannot outlive the pinned deadline. The
-- v1 policy predates a deadline key; its reviewed deadline is 30 seconds.
do $claim_patch$
declare
  definition text;
  expansion_limits_marker constant text :=
    $marker$'promptTemplate',prompt_record.prompt_template,'maximumOutputTokens',4000,$marker$;
  expansion_limits constant text :=
    $replacement$'promptTemplate',prompt_record.prompt_template,
      'maximumOutputTokens',(ai_record.input_manifest_json->'a5CostPolicy'->>'outputTokenMaximum')::integer,
      'timeoutMilliseconds',coalesce((ai_record.input_manifest_json->'a5CostPolicy'->>'requestTimeoutMilliseconds')::integer,30000),$replacement$;
  expansion_reserve_marker constant text :=
    $marker$  if not private.reserve_sourcing_strategy_ai_call(ai_record.id,input_value) then$marker$;
  expansion_lease_check constant text := $replacement$  if p_lease_seconds*1000<coalesce((ai_record.input_manifest_json->'a5CostPolicy'->>'requestTimeoutMilliseconds')::integer,30000)+60000 then
    update app.ai_runs set status='failed',error_code='configuration_unavailable',
      completed_at=pg_catalog.transaction_timestamp() where id=ai_record.id;
    update app.strategy_expansion_proposals set status='failed',outcome='generation_failed',
      explanation='The claim cannot outlive the reviewed provider deadline. Manual Strategy editing remains available.',
      claim_token=null,claim_expires_at=null where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
$replacement$;
  feedback_limits_marker constant text :=
    $marker$'promptTemplate',prompt_row.prompt_template,'maximumOutputTokens',4000,$marker$;
  feedback_limits constant text :=
    $replacement$'promptTemplate',prompt_row.prompt_template,
      'maximumOutputTokens',(select (run_row.input_manifest_json->'a5CostPolicy'->>'outputTokenMaximum')::integer
        from app.ai_runs run_row where run_row.id=review_row.ai_run_id),
      'timeoutMilliseconds',(select coalesce((run_row.input_manifest_json->'a5CostPolicy'->>'requestTimeoutMilliseconds')::integer,30000)
        from app.ai_runs run_row where run_row.id=review_row.ai_run_id),$replacement$;
  feedback_reserve_marker constant text :=
    $marker$  if not private.reserve_sourcing_strategy_ai_call(review_row.ai_run_id,input_value) then$marker$;
  feedback_lease_check constant text := $replacement$  if p_lease_seconds*1000<(select coalesce((run_row.input_manifest_json->'a5CostPolicy'->>'requestTimeoutMilliseconds')::integer,30000)
      from app.ai_runs run_row where run_row.id=review_row.ai_run_id)+60000 then
    update app.ai_runs set status='failed',error_code='configuration_unavailable',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.ai_run_id;
    update app.job_runs set status='failed',error_code='configuration_unavailable',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
    update app.strategy_feedback_reviews set status='failed',error_code='configuration_unavailable',
      claim_token=null,claim_expires_at=null where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
$replacement$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid)'::regprocedure
  );
  if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, expansion_limits_marker, '')
    ) <> pg_catalog.length(expansion_limits_marker)
    or pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, expansion_reserve_marker, '')
    ) <> pg_catalog.length(expansion_reserve_marker) then
    raise exception 'PRO-195 could not patch the expansion claim';
  end if;
  definition := pg_catalog.replace(definition, expansion_limits_marker, expansion_limits);
  execute pg_catalog.replace(
    definition, expansion_reserve_marker,
    expansion_lease_check || expansion_reserve_marker
  );

  definition := pg_catalog.pg_get_functiondef(
    'private.claim_strategy_feedback_review(uuid,uuid,text,uuid,integer,uuid)'::regprocedure
  );
  if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, feedback_limits_marker, '')
    ) <> pg_catalog.length(feedback_limits_marker)
    or pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, feedback_reserve_marker, '')
    ) <> pg_catalog.length(feedback_reserve_marker) then
    raise exception 'PRO-195 could not patch the feedback-review claim';
  end if;
  definition := pg_catalog.replace(definition, feedback_limits_marker, feedback_limits);
  execute pg_catalog.replace(
    definition, feedback_reserve_marker,
    feedback_lease_check || feedback_reserve_marker
  );
end
$claim_patch$;

reset search_path;
reset role;
commit;
