-- A5-15: a Search cannot spend before its exact scoring policy is executable.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260909180000','20260908022000',null);

create function private.sourcing_scoring_policy_is_ready(
  p_policy_id text,
  p_scoring_policy_version integer,
  p_thresholds_version integer,
  p_batch_size integer,
  p_reservation_milli_usd bigint
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  policy_record app.sourcing_scoring_cost_policies%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
begin
  -- Hold the reviewed policy and prompt through the admission transaction so
  -- retirement cannot race the committed calling transition.
  select * into policy_record from app.sourcing_scoring_cost_policies
  where id=p_policy_id for share;
  select * into prompt_record from app.ai_prompt_versions
  where id=policy_record.prompt_version_id for share;
  return coalesce(
    policy_record.id is not null
    and policy_record.activated_at is not null
    and policy_record.retired_at is null
    and prompt_record.id is not null
    and prompt_record.activated_at is not null
    and prompt_record.retired_at is null
    and prompt_record.capability='candidate_scoring'
    and prompt_record.provider=policy_record.provider
    and prompt_record.model_default=policy_record.model
    and prompt_record.schema_hash=policy_record.prompt_schema_hash
    and private.strategy_sha256(prompt_record.prompt_template)
      =policy_record.prompt_template_checksum
    and private.strategy_sha256(
      private.strategy_canonical_json(prompt_record.output_schema_json)
    )=policy_record.prompt_schema_hash
    and p_scoring_policy_version=policy_record.scoring_policy_version
    and p_thresholds_version=policy_record.thresholds_version
    and p_batch_size between 1 and 500
    and p_reservation_milli_usd=p_batch_size::bigint
      *policy_record.reserved_cost_milli_usd_per_attempt,
    false
  );
end
$function$;

revoke all on function private.sourcing_scoring_policy_is_ready(
  text,integer,integer,integer,bigint
) from public,anon,authenticated,provena_web,provena_worker;

-- Patch the current definitions, preserving later Run lifecycle and exact
-- feedback changes. Each marker must match exactly once or migration aborts.
do $patch$
declare
  definition text;
  marker text;
  replacement text;
begin
  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='request_sourcing_run';
  marker := E'  snapshot := private.sourcing_strategy_snapshot(p_role_id,true);';
  replacement := $body$  if not private.sourcing_scoring_policy_is_ready(
    p_scoring_cost_policy_id,p_scoring_policy_version,p_thresholds_version,
    p_requested_batch_size,p_scoring_maximum_milli_credits
  ) then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale_request'
    );
  end if;

$body$ || marker;
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'A5 scoring request preflight marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);

  definition := pg_catalog.pg_get_functiondef(
    'private.reserve_sourcing_search_attempt(uuid,bigint,uuid)'::regprocedure
  );
  marker := '  attempt_number_value:=coalesce(prior_attempt.attempt_number,0)+1;';
  replacement := $body$  if not private.sourcing_scoring_policy_is_ready(
    detail_record.scoring_cost_policy_id,detail_record.scoring_policy_version,
    detail_record.thresholds_version,run_record.requested_batch_size,
    detail_record.scoring_maximum_milli_credits
  ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','scoring_policy_unavailable'
    );
  end if;
$body$ || marker;
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'A5 scoring reservation preflight marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);

  definition := pg_catalog.pg_get_functiondef(
    'private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,uuid,uuid,uuid)'::regprocedure
  );
  marker := E'  update app.sourcing_provider_attempts attempt_row\n  set state=''calling'',possible_dispatch_at=now_value,updated_at=now_value';
  replacement := $body$  if not private.sourcing_scoring_policy_is_ready(
    detail_record.scoring_cost_policy_id,detail_record.scoring_policy_version,
    detail_record.thresholds_version,run_record.requested_batch_size,
    detail_record.scoring_maximum_milli_credits
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claim_lost');
  end if;
$body$ || marker;
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'A5 scoring calling preflight marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;

-- V2 purpose prompts persist the complete strict schema the adapters send.
-- V1 history remains immutable; these reviewed versions are seeded inactive.

insert into app.ai_prompt_versions(id,capability,version_number,provider,model_default,
 prompt_template,output_schema_json,schema_hash,created_at,activated_at,retired_at)
select 'a5120000-0000-4000-8000-000000000002',capability,2,provider,model_default,
 prompt_template,'{"$defs":{"content":{"additionalProperties":false,"properties":{"criteria":{"$ref":"#/$defs/criteria"},"filters":{"$ref":"#/$defs/filters"}},"required":["criteria","filters"],"type":"object"},"content_block":{"enum":["filters","criteria"],"type":"string"},"criteria":{"additionalProperties":false,"properties":{"items":{"items":{"anyOf":[{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["high"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["heavy"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["hard_exclude"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"type":"null"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"type":"null"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"}]},"maxItems":20,"minItems":1,"type":"array"},"schemaVersion":{"$ref":"#/$defs/schema_version"}},"required":["items","schemaVersion"],"type":"object"},"document_group_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/filter_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_1"},{"$ref":"#/$defs/same_employment_1"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_2"},{"$ref":"#/$defs/same_employment_2"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_4":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_3"},{"$ref":"#/$defs/same_employment_3"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_role_description"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"employment_predicate_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/employment_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_1"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_2"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"filter_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","headline","profile_summary","current_role_description","skill"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type","person_country","person_region","person_city"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"center":{"anyOf":[{"additionalProperties":false,"properties":{"kind":{"enum":["label"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"kind":{"enum":["coordinates"],"type":"string"},"latitude":{"maximum":90,"minimum":-90,"type":"number"},"longitude":{"maximum":180,"minimum":-180,"type":"number"}},"required":["kind","latitude","longitude"],"type":"object"}]},"field":{"enum":["person_location"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["radius"],"type":"string"},"radiusKm":{"maximum":500,"minimum":1,"type":"number"},"relation":{"enum":["within","outside"],"type":"string"}},"required":["center","field","id","kind","radiusKm","relation"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"filters":{"additionalProperties":false,"properties":{"hardConstraints":{"items":{"anyOf":[{"$ref":"#/$defs/filter_leaf"},{"$ref":"#/$defs/same_employment_hard"}]},"maxItems":20,"type":"array"},"root":{"$ref":"#/$defs/document_group_4"},"schemaVersion":{"$ref":"#/$defs/filters_schema_version_v2"}},"required":["hardConstraints","root","schemaVersion"],"type":"object"},"filters_schema_version_v2":{"enum":[2],"type":"integer"},"key":{"pattern":"^[a-z][a-z0-9_]{0,63}$","type":"string"},"literal":{"pattern":"^[^|]+$","type":"string"},"same_employment_1":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_1"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_2":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_2"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_3":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_hard":{"additionalProperties":false,"properties":{"hardLeafIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment_hard"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["hardLeafIds","id","kind","predicate","scope"],"type":"object"},"schema_version":{"enum":[1],"type":"integer"},"source_key":{"type":"string"}},"additionalProperties":false,"properties":{"afterState":{"$ref":"#/$defs/content"},"changedBlocks":{"items":{"enum":["filters","criteria"],"type":"string"},"maxItems":2,"type":"array"},"reason":{"type":"string"},"schemaVersion":{"$ref":"#/$defs/schema_version"},"sourceReferences":{"items":{"additionalProperties":false,"properties":{"sourceKey":{"type":"string"},"sourceKind":{"enum":["aggregate","company_brain","role_brain","strategy"],"type":"string"}},"required":["sourceKey","sourceKind"],"type":"object"},"maxItems":20,"minItems":1,"type":"array"},"warnings":{"items":{"additionalProperties":false,"properties":{"code":{"enum":["firm_constraint_changed","limited_recall_expected"],"type":"string"},"message":{"type":"string"},"requiresAcknowledgement":{"type":"boolean"}},"required":["code","message","requiresAcknowledgement"],"type":"object"},"maxItems":10,"type":"array"}},"required":["afterState","changedBlocks","reason","schemaVersion","sourceReferences","warnings"],"type":"object"}'::jsonb,
 private.strategy_sha256(private.strategy_canonical_json('{"$defs":{"content":{"additionalProperties":false,"properties":{"criteria":{"$ref":"#/$defs/criteria"},"filters":{"$ref":"#/$defs/filters"}},"required":["criteria","filters"],"type":"object"},"content_block":{"enum":["filters","criteria"],"type":"string"},"criteria":{"additionalProperties":false,"properties":{"items":{"items":{"anyOf":[{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["high"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["heavy"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["hard_exclude"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"type":"null"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"type":"null"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"}]},"maxItems":20,"minItems":1,"type":"array"},"schemaVersion":{"$ref":"#/$defs/schema_version"}},"required":["items","schemaVersion"],"type":"object"},"document_group_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/filter_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_1"},{"$ref":"#/$defs/same_employment_1"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_2"},{"$ref":"#/$defs/same_employment_2"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_4":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_3"},{"$ref":"#/$defs/same_employment_3"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_role_description"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"employment_predicate_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/employment_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_1"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_2"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"filter_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","headline","profile_summary","current_role_description","skill"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type","person_country","person_region","person_city"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"center":{"anyOf":[{"additionalProperties":false,"properties":{"kind":{"enum":["label"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"kind":{"enum":["coordinates"],"type":"string"},"latitude":{"maximum":90,"minimum":-90,"type":"number"},"longitude":{"maximum":180,"minimum":-180,"type":"number"}},"required":["kind","latitude","longitude"],"type":"object"}]},"field":{"enum":["person_location"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["radius"],"type":"string"},"radiusKm":{"maximum":500,"minimum":1,"type":"number"},"relation":{"enum":["within","outside"],"type":"string"}},"required":["center","field","id","kind","radiusKm","relation"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"filters":{"additionalProperties":false,"properties":{"hardConstraints":{"items":{"anyOf":[{"$ref":"#/$defs/filter_leaf"},{"$ref":"#/$defs/same_employment_hard"}]},"maxItems":20,"type":"array"},"root":{"$ref":"#/$defs/document_group_4"},"schemaVersion":{"$ref":"#/$defs/filters_schema_version_v2"}},"required":["hardConstraints","root","schemaVersion"],"type":"object"},"filters_schema_version_v2":{"enum":[2],"type":"integer"},"key":{"pattern":"^[a-z][a-z0-9_]{0,63}$","type":"string"},"literal":{"pattern":"^[^|]+$","type":"string"},"same_employment_1":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_1"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_2":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_2"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_3":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_hard":{"additionalProperties":false,"properties":{"hardLeafIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment_hard"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["hardLeafIds","id","kind","predicate","scope"],"type":"object"},"schema_version":{"enum":[1],"type":"integer"},"source_key":{"type":"string"}},"additionalProperties":false,"properties":{"afterState":{"$ref":"#/$defs/content"},"changedBlocks":{"items":{"enum":["filters","criteria"],"type":"string"},"maxItems":2,"type":"array"},"reason":{"type":"string"},"schemaVersion":{"$ref":"#/$defs/schema_version"},"sourceReferences":{"items":{"additionalProperties":false,"properties":{"sourceKey":{"type":"string"},"sourceKind":{"enum":["aggregate","company_brain","role_brain","strategy"],"type":"string"}},"required":["sourceKey","sourceKind"],"type":"object"},"maxItems":20,"minItems":1,"type":"array"},"warnings":{"items":{"additionalProperties":false,"properties":{"code":{"enum":["firm_constraint_changed","limited_recall_expected"],"type":"string"},"message":{"type":"string"},"requiresAcknowledgement":{"type":"boolean"}},"required":["code","message","requiresAcknowledgement"],"type":"object"},"maxItems":10,"type":"array"}},"required":["afterState","changedBlocks","reason","schemaVersion","sourceReferences","warnings"],"type":"object"}'::jsonb)),
 pg_catalog.transaction_timestamp(),null,null from app.ai_prompt_versions
where id='a5120000-0000-4000-8000-000000000001';

insert into app.ai_prompt_versions(id,capability,version_number,provider,model_default,
 prompt_template,output_schema_json,schema_hash,created_at,activated_at,retired_at)
select 'a5130000-0000-4000-8000-000000000002',capability,2,provider,model_default,
 prompt_template,'{"$defs":{"content":{"additionalProperties":false,"properties":{"criteria":{"$ref":"#/$defs/criteria"},"filters":{"$ref":"#/$defs/filters"}},"required":["criteria","filters"],"type":"object"},"content_block":{"enum":["filters","criteria"],"type":"string"},"criteria":{"additionalProperties":false,"properties":{"items":{"items":{"anyOf":[{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["high"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["heavy"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["hard_exclude"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"type":"null"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"type":"null"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"}]},"maxItems":20,"minItems":1,"type":"array"},"schemaVersion":{"$ref":"#/$defs/schema_version"}},"required":["items","schemaVersion"],"type":"object"},"document_group_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/filter_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_1"},{"$ref":"#/$defs/same_employment_1"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_2"},{"$ref":"#/$defs/same_employment_2"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_4":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_3"},{"$ref":"#/$defs/same_employment_3"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_role_description"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"employment_predicate_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/employment_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_1"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_2"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"filter_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","headline","profile_summary","current_role_description","skill"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type","person_country","person_region","person_city"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"center":{"anyOf":[{"additionalProperties":false,"properties":{"kind":{"enum":["label"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"kind":{"enum":["coordinates"],"type":"string"},"latitude":{"maximum":90,"minimum":-90,"type":"number"},"longitude":{"maximum":180,"minimum":-180,"type":"number"}},"required":["kind","latitude","longitude"],"type":"object"}]},"field":{"enum":["person_location"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["radius"],"type":"string"},"radiusKm":{"maximum":500,"minimum":1,"type":"number"},"relation":{"enum":["within","outside"],"type":"string"}},"required":["center","field","id","kind","radiusKm","relation"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"filters":{"additionalProperties":false,"properties":{"hardConstraints":{"items":{"anyOf":[{"$ref":"#/$defs/filter_leaf"},{"$ref":"#/$defs/same_employment_hard"}]},"maxItems":20,"type":"array"},"root":{"$ref":"#/$defs/document_group_4"},"schemaVersion":{"$ref":"#/$defs/filters_schema_version_v2"}},"required":["hardConstraints","root","schemaVersion"],"type":"object"},"filters_schema_version_v2":{"enum":[2],"type":"integer"},"key":{"pattern":"^[a-z][a-z0-9_]{0,63}$","type":"string"},"literal":{"pattern":"^[^|]+$","type":"string"},"same_employment_1":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_1"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_2":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_2"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_3":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_hard":{"additionalProperties":false,"properties":{"hardLeafIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment_hard"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["hardLeafIds","id","kind","predicate","scope"],"type":"object"},"schema_version":{"enum":[1],"type":"integer"},"source_key":{"type":"string"}},"additionalProperties":false,"properties":{"afterState":{"$ref":"#/$defs/content"},"changedBlocks":{"items":{"enum":["filters","criteria"],"type":"string"},"maxItems":2,"type":"array"},"reason":{"type":"string"},"schemaVersion":{"$ref":"#/$defs/schema_version"},"sourceFeedbackEventIds":{"items":{"format":"uuid","type":"string"},"maxItems":50,"minItems":1,"type":"array"},"warnings":{"items":{"additionalProperties":false,"properties":{"code":{"enum":["firm_constraint_changed","limited_feedback_evidence"],"type":"string"},"message":{"type":"string"},"requiresAcknowledgement":{"type":"boolean"}},"required":["code","message","requiresAcknowledgement"],"type":"object"},"maxItems":10,"type":"array"}},"required":["afterState","changedBlocks","reason","schemaVersion","sourceFeedbackEventIds","warnings"],"type":"object"}'::jsonb,
 private.strategy_sha256(private.strategy_canonical_json('{"$defs":{"content":{"additionalProperties":false,"properties":{"criteria":{"$ref":"#/$defs/criteria"},"filters":{"$ref":"#/$defs/filters"}},"required":["criteria","filters"],"type":"object"},"content_block":{"enum":["filters","criteria"],"type":"string"},"criteria":{"additionalProperties":false,"properties":{"items":{"items":{"anyOf":[{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["positive"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["high"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[1],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["low"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[2],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["medium"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["penalty"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":0,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"enum":[3],"type":"integer"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"enum":["heavy"],"type":"string"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"},{"additionalProperties":false,"properties":{"description":{"type":"string"},"effect":{"enum":["hard_exclude"],"type":"string"},"hardConstraintFilterIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"label":{"type":"string"},"magnitude":{"type":"null"},"ordinal":{"maximum":19,"minimum":0,"type":"integer"},"weightLabel":{"type":"null"}},"required":["description","effect","hardConstraintFilterIds","id","label","magnitude","ordinal","weightLabel"],"type":"object"}]},"maxItems":20,"minItems":1,"type":"array"},"schemaVersion":{"$ref":"#/$defs/schema_version"}},"required":["items","schemaVersion"],"type":"object"},"document_group_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/filter_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_1"},{"$ref":"#/$defs/same_employment_1"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_2"},{"$ref":"#/$defs/same_employment_2"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"document_group_4":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/document_group_3"},{"$ref":"#/$defs/same_employment_3"},{"$ref":"#/$defs/filter_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_role_description"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"employment_predicate_1":{"additionalProperties":false,"properties":{"children":{"items":{"$ref":"#/$defs/employment_leaf"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_2":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_1"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"employment_predicate_3":{"additionalProperties":false,"properties":{"children":{"items":{"anyOf":[{"$ref":"#/$defs/employment_predicate_2"},{"$ref":"#/$defs/employment_leaf"}]},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["all","any"],"type":"string"}},"required":["children","id","kind"],"type":"object"},"filter_leaf":{"anyOf":[{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","headline","profile_summary","current_role_description","skill"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["text"],"type":"string"},"match":{"enum":["all_words","phrase"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["field","id","kind","match","polarity","value"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_title","past_title","any_title","current_company_name","past_company_name","any_company_name","current_company_domain","past_company_domain","any_company_domain","current_company_industry","past_company_industry","any_company_industry","current_company_type","person_country","person_region","person_city"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["set"],"type":"string"},"polarity":{"enum":["include","exclude"],"type":"string"},"values":{"items":{"$ref":"#/$defs/literal"},"maxItems":25,"minItems":1,"type":"array"}},"required":["field","id","kind","polarity","values"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_company_headcount"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["integer_bound"],"type":"string"},"value":{"maximum":10000000,"minimum":1,"type":"integer"}},"required":["comparison","field","id","kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"comparison":{"enum":["gt","gte","lt","lte"],"type":"string"},"field":{"enum":["current_role_tenure"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["tenure_months"],"type":"string"},"months":{"maximum":600,"minimum":0,"type":"integer"}},"required":["comparison","field","id","kind","months"],"type":"object"},{"additionalProperties":false,"properties":{"center":{"anyOf":[{"additionalProperties":false,"properties":{"kind":{"enum":["label"],"type":"string"},"value":{"$ref":"#/$defs/literal"}},"required":["kind","value"],"type":"object"},{"additionalProperties":false,"properties":{"kind":{"enum":["coordinates"],"type":"string"},"latitude":{"maximum":90,"minimum":-90,"type":"number"},"longitude":{"maximum":180,"minimum":-180,"type":"number"}},"required":["kind","latitude","longitude"],"type":"object"}]},"field":{"enum":["person_location"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["radius"],"type":"string"},"radiusKm":{"maximum":500,"minimum":1,"type":"number"},"relation":{"enum":["within","outside"],"type":"string"}},"required":["center","field","id","kind","radiusKm","relation"],"type":"object"},{"additionalProperties":false,"properties":{"field":{"enum":["current_role_is_primary"],"type":"string"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["boolean"],"type":"string"},"value":{"enum":[true],"type":"boolean"}},"required":["field","id","kind","value"],"type":"object"}]},"filters":{"additionalProperties":false,"properties":{"hardConstraints":{"items":{"anyOf":[{"$ref":"#/$defs/filter_leaf"},{"$ref":"#/$defs/same_employment_hard"}]},"maxItems":20,"type":"array"},"root":{"$ref":"#/$defs/document_group_4"},"schemaVersion":{"$ref":"#/$defs/filters_schema_version_v2"}},"required":["hardConstraints","root","schemaVersion"],"type":"object"},"filters_schema_version_v2":{"enum":[2],"type":"integer"},"key":{"pattern":"^[a-z][a-z0-9_]{0,63}$","type":"string"},"literal":{"pattern":"^[^|]+$","type":"string"},"same_employment_1":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_1"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_2":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_2"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_3":{"additionalProperties":false,"properties":{"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["id","kind","predicate","scope"],"type":"object"},"same_employment_hard":{"additionalProperties":false,"properties":{"hardLeafIds":{"items":{"$ref":"#/$defs/key"},"maxItems":20,"minItems":1,"type":"array"},"id":{"$ref":"#/$defs/key"},"kind":{"enum":["same_employment_hard"],"type":"string"},"predicate":{"$ref":"#/$defs/employment_predicate_3"},"scope":{"enum":["current","past","any"],"type":"string"}},"required":["hardLeafIds","id","kind","predicate","scope"],"type":"object"},"schema_version":{"enum":[1],"type":"integer"},"source_key":{"type":"string"}},"additionalProperties":false,"properties":{"afterState":{"$ref":"#/$defs/content"},"changedBlocks":{"items":{"enum":["filters","criteria"],"type":"string"},"maxItems":2,"type":"array"},"reason":{"type":"string"},"schemaVersion":{"$ref":"#/$defs/schema_version"},"sourceFeedbackEventIds":{"items":{"format":"uuid","type":"string"},"maxItems":50,"minItems":1,"type":"array"},"warnings":{"items":{"additionalProperties":false,"properties":{"code":{"enum":["firm_constraint_changed","limited_feedback_evidence"],"type":"string"},"message":{"type":"string"},"requiresAcknowledgement":{"type":"boolean"}},"required":["code","message","requiresAcknowledgement"],"type":"object"},"maxItems":10,"type":"array"}},"required":["afterState","changedBlocks","reason","schemaVersion","sourceFeedbackEventIds","warnings"],"type":"object"}'::jsonb)),
 pg_catalog.transaction_timestamp(),null,null from app.ai_prompt_versions
where id='a5130000-0000-4000-8000-000000000001';

-- Each newly requested purpose call pins a versioned rate policy and a full
-- reservation in its existing protected AI manifest. Historical calls retain
-- their original evidence; no zero is retrospectively interpreted as usage.
create function private.sourcing_strategy_ai_cost_policy(p_prompt_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare prompt app.ai_prompt_versions%rowtype; input_rate numeric; output_rate numeric;
begin
  select * into prompt from app.ai_prompt_versions where id=p_prompt_id;
  if prompt.id is null or prompt.capability not in('strategy_expansion','strategy_feedback_review')
    or prompt.provider<>'openai' or prompt.activated_at is null or prompt.retired_at is not null
    or prompt.schema_hash<>private.strategy_sha256(private.strategy_canonical_json(prompt.output_schema_json))
    or prompt.schema_hash<>(case prompt.capability
      when 'strategy_expansion' then '0f0ac62a7b22279619cf24c6aa0c29e50bbcb3510cb355351591ac43be2e6dec'
      when 'strategy_feedback_review' then 'b63fc1624ca4374b9e9b12b136b736b0ad356aa144173981679fdc8089aceedd' end)
  then return null; end if;
  if prompt.model_default='gpt-5-mini' then input_rate:=0.25; output_rate:=2;
  elsif prompt.model_default='gpt-5.6-terra' then input_rate:=2; output_rate:=12;
  else return null; end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'id','a5-'||prompt.capability||'-'||prompt.model_default||'-2026-09-10-v1',
    'purpose',prompt.capability,'model',prompt.model_default,'provider','openai',
    'promptId',prompt.id,'promptSchemaHash',prompt.schema_hash,
    'promptTemplateChecksum',private.strategy_sha256(prompt.prompt_template),
    'inputMaximumUtf8Bytes',128000,'inputTokenMaximum',128000,'outputTokenMaximum',4000,
    'wireOverheadUtf8Bytes',4096,'inputRateMicroUsdPerToken',input_rate,
    'outputRateMicroUsdPerToken',output_rate,'currency','USD',
    'rateUnit','micro_usd_per_token','rateCheckedOn','2026-09-10',
    'rateSourceUri','https://developers.openai.com/api/docs/models/'||prompt.model_default,
    'maximumCostMilliUsd',pg_catalog.ceil((128000*input_rate+4000*output_rate)/1000),
    'maximumAttemptsPerBasis',2,'storeResponses',false,'sdkMaxRetries',0,'toolsEnabled',false
  );
end
$function$;

create function private.guard_sourcing_strategy_ai_cost()
returns trigger language plpgsql security definer set search_path='' as $function$
declare policy jsonb; actual_micro numeric;
begin
  if new.capability not in('strategy_expansion','strategy_feedback_review') then return new; end if;
  if tg_op='INSERT' then
    policy:=private.sourcing_strategy_ai_cost_policy(new.prompt_version_id);
    new.input_manifest_json:=new.input_manifest_json||pg_catalog.jsonb_build_object(
      'a5CostPolicy',policy,'a5ReservedCostMilliUsd',policy->'maximumCostMilliUsd'
    );
    new.input_token_count:=null; new.output_token_count:=null;
    new.total_token_count:=null; new.cost_minor:=null;
    new.usage_measurement_status:='unknown';
    return new;
  end if;
  if new.input_manifest_json->'a5CostPolicy' is distinct from old.input_manifest_json->'a5CostPolicy'
    or new.input_manifest_json->'a5ReservedCostMilliUsd' is distinct from old.input_manifest_json->'a5ReservedCostMilliUsd'
    or new.prompt_version_id is distinct from old.prompt_version_id
    or new.provider is distinct from old.provider or new.model is distinct from old.model
  then raise exception using errcode='55000',message='Sourcing AI cost pins are immutable.'; end if;
  policy:=old.input_manifest_json->'a5CostPolicy';
  if policy is null or policy='null'::jsonb then return new; end if;
  if new.input_token_count is null or new.output_token_count is null then
    new.cost_minor:=null; new.usage_measurement_status:='unknown';
    new.input_manifest_json:=new.input_manifest_json||pg_catalog.jsonb_build_object(
      'a5ActualCostMicroUsd',null,'a5ActualCostMilliUsd',null,'a5CostCeilingExceeded',null);
  else
    actual_micro:=new.input_token_count::numeric*(policy->>'inputRateMicroUsdPerToken')::numeric
      +new.output_token_count::numeric*(policy->>'outputRateMicroUsdPerToken')::numeric;
    -- ai_runs.cost_minor is USD cents, not milli-USD. Preserve precise cost in
    -- the protected manifest and conservatively round only the generic field.
    new.cost_minor:=pg_catalog.ceil(actual_micro/10000)::bigint;
    new.input_manifest_json:=new.input_manifest_json||pg_catalog.jsonb_build_object(
      'a5ActualCostMicroUsd',actual_micro,'a5ActualCostMilliUsd',pg_catalog.ceil(actual_micro/1000),
      'a5CostCeilingExceeded',actual_micro>(policy->>'maximumCostMilliUsd')::numeric*1000
        or new.input_token_count>(policy->>'inputTokenMaximum')::integer
        or new.output_token_count>(policy->>'outputTokenMaximum')::integer);
  end if;
  return new;
end
$function$;

create trigger ai_runs_sourcing_strategy_cost
before insert or update on app.ai_runs
for each row execute function private.guard_sourcing_strategy_ai_cost();

create function private.reserve_sourcing_strategy_ai_call(p_ai_run_id uuid,p_input jsonb)
returns boolean language plpgsql volatile security definer set search_path='' as $function$
declare run_row app.ai_runs%rowtype; prompt app.ai_prompt_versions%rowtype;
  policy jsonb; input_bytes integer;
begin
  select * into run_row from app.ai_runs where id=p_ai_run_id for update;
  select * into prompt from app.ai_prompt_versions where id=run_row.prompt_version_id for share;
  policy:=private.sourcing_strategy_ai_cost_policy(prompt.id);
  if run_row.id is null or run_row.status<>'processing' or policy is null
    or run_row.input_manifest_json->'a5CostPolicy' is distinct from policy
    or run_row.input_manifest_json ? 'a5Invocation'
    or run_row.provider<>prompt.provider or run_row.model<>prompt.model_default
    or pg_catalog.jsonb_typeof(p_input)<>'object'
  then return false; end if;
  input_bytes:=pg_catalog.octet_length(pg_catalog.convert_to(
    prompt.prompt_template||private.strategy_canonical_json(p_input)
      ||private.strategy_canonical_json(prompt.output_schema_json),'UTF8'))+4096;
  if input_bytes>128000 then return false; end if;
  update app.ai_runs set input_manifest_json=input_manifest_json||pg_catalog.jsonb_build_object(
    'a5Invocation',pg_catalog.jsonb_build_object('completeEnvelopeUtf8Bytes',input_bytes,
      'possibleDispatchAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()),
      'inputChecksum',private.strategy_sha256(private.strategy_canonical_json(p_input))))
    where id=p_ai_run_id;
  return true;
end
$function$;

revoke all on function private.sourcing_strategy_ai_cost_policy(uuid),
  private.guard_sourcing_strategy_ai_cost(),private.reserve_sourcing_strategy_ai_call(uuid,jsonb)
from public,anon,authenticated,provena_web,provena_worker;

do $patch$
declare definition text; marker text; replacement text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid)'::regprocedure);
  marker:=E'  return pg_catalog.jsonb_build_object(''schemaVersion'',1,''outcome'',''claimed'',\n';
  replacement:=$body$  if not private.reserve_sourcing_strategy_ai_call(ai_record.id,input_value) then
    update app.ai_runs set status='failed',error_code='configuration_unavailable',
      completed_at=pg_catalog.transaction_timestamp() where id=ai_record.id;
    update app.strategy_expansion_proposals set status='failed',outcome='generation_failed',
      explanation='The reviewed prompt or bounded cost reservation is unavailable. Manual Strategy editing remains available.',
      claim_token=null,claim_expires_at=null where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
$body$||marker;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker)
  then raise exception 'Expansion purpose reservation marker mismatch'; end if;
  execute pg_catalog.replace(definition,marker,replacement);
  definition:=pg_catalog.pg_get_functiondef(
    'private.claim_strategy_feedback_review(uuid,uuid,text,uuid,integer,uuid)'::regprocedure);
  replacement:=$body$  if not private.reserve_sourcing_strategy_ai_call(review_row.ai_run_id,input_value) then
    update app.ai_runs set status='failed',error_code='configuration_unavailable',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.ai_run_id;
    update app.job_runs set status='failed',error_code='configuration_unavailable',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
    update app.strategy_feedback_reviews set status='failed',error_code='configuration_unavailable',
      claim_token=null,claim_expires_at=null where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
$body$||marker;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker)
  then raise exception 'Feedback purpose reservation marker mismatch'; end if;
  execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;

-- An import lookup obtains one durable dispatch permission for the exact row
-- revision. A transport replay cannot grant a second paid attempt.
create function private.admit_candidate_import_lookup(
  p_import_id uuid,p_import_row_id uuid,p_row_revision_id uuid,
  p_expected_generation bigint,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare detail app.candidate_import_jobs%rowtype; imported app.imports%rowtype;
  row_value app.import_rows%rowtype; revision app.candidate_import_row_revisions%rowtype;
  role_row app.roles%rowtype; company app.companies%rowtype;
  connection app.provider_connections%rowtype; gate app.sourcing_endpoint_call_gates%rowtype;
  prior app.sourcing_provider_attempts%rowtype; proof jsonb; token_result jsonb; effect record;
  now_value timestamptz; request_hash_value text; next_attempt integer;
  attempt_id_value uuid:=pg_catalog.gen_random_uuid(); claim_token_value uuid:=pg_catalog.gen_random_uuid();
  permit_id_value uuid:=pg_catalog.gen_random_uuid(); token_limit numeric; rate_limit numeric;
begin
  if p_import_id is null or p_import_row_id is null or p_row_revision_id is null
    or p_expected_generation is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id;
  select * into company from app.companies where id=detail.company_id for update;
  select * into role_row from app.roles where id=detail.role_id for update;
  select * into detail from app.candidate_import_jobs where import_id=p_import_id for update;
  select * into imported from app.imports where id=p_import_id for update;
  select * into row_value from app.import_rows where id=p_import_row_id and import_id=p_import_id for update;
  select * into revision from app.candidate_import_row_revisions
    where id=p_row_revision_id and import_row_id=p_import_row_id;
  if detail.import_id is null or detail.work_generation<>p_expected_generation
    or detail.registered_at is null or row_value.id is null or row_value.status<>'pending'
    or revision.id is null or revision.resolution<>'pending'
    or exists(select 1 from app.candidate_import_row_revisions newer
      where newer.import_row_id=p_import_row_id and newer.revision>revision.revision)
    or not exists(select 1 from app.job_runs where id=detail.job_run_id
      and correlation_id=p_correlation_id and status='processing')
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  perform 1 from app.members where id=coalesce(revision.created_by_member_id,imported.created_by_member_id) and status='active' for share;
  if not found or company.status<>'active' or company.archived_at is not null
    or role_row.status<>'active' or role_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  if revision.normalized_json->>'fullName' is null or revision.normalized_json->>'company' is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','no_lookup'); end if;
  request_hash_value:=private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object('company',revision.normalized_json->>'company',
      'fullName',revision.normalized_json->>'fullName','limit',2,'schemaVersion',1)));
  gate:=private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(attempt_id_value,'search',null,false);
  select * into connection from app.provider_connections where provider='crust'
    and scope_type='global' and scope_key='global' for update;
  select * into prior from app.sourcing_provider_attempts
    where work_kind='import_row' and work_id=p_import_row_id and endpoint='search'
    order by attempt_number desc limit 1 for update;
  now_value:=pg_catalog.clock_timestamp();
  if prior.id is not null and prior.generation=revision.revision then
    if prior.state='calling' and prior.lease_expires_at>now_value then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000);
    end if;
    if prior.state='calling' then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','uncertain',
        'attemptId',prior.id,'claimToken',prior.claim_token,'requestHash',prior.request_hash);
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  next_attempt:=greatest(coalesce(prior.attempt_number,0),coalesce((
    select pg_catalog.count(*) from app.candidate_import_lookup_receipts
    where import_row_id=p_import_row_id and provider_dispatched),0))+1;
  if next_attempt>2 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','retry_exhausted'); end if;
  -- A successor is possible only on a new Member-authored repair revision.
  if next_attempt>1 and (revision.created_by_member_id is null or revision.revision<=1) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  now_value:=pg_catalog.clock_timestamp();
  proof:=private.sourcing_search_admission_proof(connection.config_json->'sourcingSearchAdmissionV1',now_value);
  if connection.id is null or connection.status='revoked' or proof is null
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.config_json ? 'sourcingSearchBillingV1'
    or connection.last_error_code='provider_discovery_billed'
    or(proof->'creditsRemaining'<>'null'::jsonb and(proof->>'creditsRemaining')::numeric<0.06)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_unavailable'); end if;
  if gate.permit_id is not null or greatest(gate.next_allowed_at,gate.cooldown_until)>now_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000); end if;
  rate_limit:=(proof->>'rateLimitRpm')::numeric;
  token_limit:=case when proof->'tokenLimitRpm'<>'null'::jsonb then(proof->>'tokenLimitRpm')::numeric end;
  token_result:=private.admit_crust_token_rate(attempt_id_value,'search',token_limit,true);
  if token_result->>'outcome'<>'admitted' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000); end if;
  insert into app.sourcing_provider_attempts(
    id,provider_connection_id,provider,endpoint,work_kind,work_id,import_row_id,generation,
    attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    state,claim_token,permit_id,lease_expires_at
  ) values(attempt_id_value,connection.id,'crust','search','import_row',p_import_row_id,p_import_row_id,
    revision.revision,next_attempt,'import-lookup:'||p_import_row_id::text||':'||revision.revision::text,
    request_hash_value,2,60,'reserved',claim_token_value,permit_id_value,now_value+interval '2 minutes');
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|import_search|'||attempt_id_value::text,'v1|import_search|'||attempt_id_value::text,120);
  if effect.outcome<>'claimed' then raise exception using errcode='55000',message='Import lookup effect unavailable.'; end if;
  update app.sourcing_endpoint_call_gates set permit_id=permit_id_value,attempt_id=attempt_id_value,
    work_id=p_import_row_id,generation=revision.revision,claim_token=claim_token_value,
    acquired_at=now_value,expires_at=now_value+interval '60 seconds',
    next_allowed_at=now_value+pg_catalog.ceil(60000/rate_limit)*interval '1 millisecond'
    where endpoint='search';
  update app.sourcing_provider_attempts set state='calling',possible_dispatch_at=now_value,
    updated_at=now_value where id=attempt_id_value;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','calling',
    'attemptId',attempt_id_value,'claimToken',claim_token_value,'requestHash',request_hash_value);
end
$function$;
revoke all on function private.admit_candidate_import_lookup(uuid,uuid,uuid,bigint,uuid)
  from public,anon,authenticated,provena_web;
grant execute on function private.admit_candidate_import_lookup(uuid,uuid,uuid,bigint,uuid) to provena_worker;

-- Settlement accepts dispatched evidence only for its exact committed permit.
-- URL-only non-dispatch receipts remain independent and spend nothing.
alter table app.candidate_import_lookup_receipts
  add column retry_after_ms bigint check(retry_after_ms between 0 and 86400250),
  add column rate_remaining bigint check(rate_remaining between 0 and 9007199254740991),
  add column provider_error_code text check(provider_error_code ~ '^[a-z][a-z0-9_]{0,79}$'),
  add column provider_outcome text check(provider_outcome in('accepted','failed','ambiguous'));

do $patch$
declare definition text; marker text; replacement text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.settle_candidate_import_row(uuid,uuid,uuid,bigint,text,text,jsonb,text,jsonb,uuid)'::regprocedure);
  marker:='  success_count integer; failed_count integer; pending_count integer; run_status text;';
  if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import settlement declaration marker mismatch'; end if;
  definition:=pg_catalog.replace(definition,marker,marker||E'\n  lookup_attempt app.sourcing_provider_attempts%rowtype;\n  lookup_retry_ms bigint; lookup_now timestamptz;');
  marker:='  insert into app.candidate_import_lookup_receipts(import_row_id,row_revision_id,';
  replacement:=$body$  if p_receipt->>'endpoint'='search' and (coalesce((p_receipt->>'providerDispatched')::boolean,false)
    or p_receipt->>'attemptId' is not null) then
    perform private.lock_sourcing_endpoint_permit('search');
    perform private.admit_crust_token_rate((p_receipt->>'attemptId')::uuid,'search',null,false);
    select * into connection_record from app.provider_connections where provider='crust'
      and scope_type='global' and scope_key='global' for update;
    select * into lookup_attempt from app.sourcing_provider_attempts
      where id=(p_receipt->>'attemptId')::uuid and work_kind='import_row'
        and work_id=p_import_row_id and import_row_id=p_import_row_id
        and generation=revision_record.revision and endpoint='search'
        and claim_token=(p_receipt->>'claimToken')::uuid
        and request_hash=p_receipt->>'requestHash' and state='calling' for update;
    if lookup_attempt.id is null then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
    lookup_now:=pg_catalog.clock_timestamp();
    lookup_retry_ms:=(p_receipt->>'retryAfterMs')::bigint;
    if lookup_retry_ms is not null and lookup_retry_ms not between 0 and 86400250 then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
    update app.sourcing_provider_attempts set
      state=case when not coalesce((p_receipt->>'providerDispatched')::boolean,false) then 'failed_before_dispatch'
        when (p_receipt->>'providerOutcome'='ambiguous' or p_receipt->>'providerOutcome' is null)
          and p_receipt->>'usageOutcome'='unknown' and p_resolution='provider_unavailable' then 'unknown'
        when p_resolution in('matched','not_found','ambiguous','redacted','identity_conflict') then 'succeeded' else 'refused' end,
      possible_dispatch_at=case when coalesce((p_receipt->>'providerDispatched')::boolean,false)
        then possible_dispatch_at else null end,
      completed_at=lookup_now,updated_at=lookup_now,
      usage_outcome=p_receipt->>'usageOutcome',credits_used_milli=(p_receipt->>'creditsUsedMilli')::bigint,
      provider_request_id=p_receipt->>'providerRequestId',
      error_code=case when not coalesce((p_receipt->>'providerDispatched')::boolean,false) then 'provider_not_configured'
        when p_resolution not in('matched','not_found','ambiguous','redacted','identity_conflict')
          then coalesce(p_receipt->>'providerErrorCode','provider_call_ambiguous') else null end
      where id=lookup_attempt.id returning * into lookup_attempt;
    if lookup_attempt.state='succeeded' then
      perform private.complete_provider_effect('provider_effect:crust','v1|import_search|'||lookup_attempt.id::text,
        p_receipt->>'providerRequestId','candidate_import_lookup_receipt');
    elsif lookup_attempt.state='unknown' then
      perform private.mark_provider_effect_ambiguous('provider_effect:crust','v1|import_search|'||lookup_attempt.id::text,
        'provider_call_ambiguous');
    else
      perform private.fail_provider_effect('provider_effect:crust','v1|import_search|'||lookup_attempt.id::text,
        lookup_attempt.error_code);
    end if;
    update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
      claim_token=null,acquired_at=null,expires_at=null,last_released_at=lookup_now,
      cooldown_until=case when lookup_retry_ms is null then cooldown_until
        else greatest(cooldown_until,lookup_now+lookup_retry_ms*interval '1 millisecond') end
      where endpoint='search' and attempt_id=lookup_attempt.id and permit_id=lookup_attempt.permit_id;
    if lookup_retry_ms is not null then
      update app.crust_token_rate_gate set cooldown_until=greatest(cooldown_until,
        lookup_now+lookup_retry_ms*interval '1 millisecond') where singleton;
    end if;
    if lookup_attempt.credits_used_milli>lookup_attempt.max_credits_milli then
      update app.provider_connections set config_json=(config_json-'sourcingSearchBillingV1')
        ||pg_catalog.jsonb_build_object('sourcingSearchBillingV1',pg_catalog.jsonb_build_object(
          'schemaVersion',1,'attemptId',lookup_attempt.id,'maximumCreditsMilli',lookup_attempt.max_credits_milli,
          'creditsUsedMilli',lookup_attempt.credits_used_milli,'observedAt',lookup_now)),updated_at=lookup_now
        where id=lookup_attempt.provider_connection_id;
    end if;
  end if;
$body$||marker;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker)
  then raise exception 'Import settlement permission marker mismatch'; end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  marker:='    provider_request_id,credits_used_milli,usage_outcome)';
  if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import receipt metadata columns mismatch'; end if;
  definition:=pg_catalog.replace(definition,marker,
    '    provider_request_id,credits_used_milli,usage_outcome,retry_after_ms,rate_remaining,provider_error_code,provider_outcome)');
  marker:=$body$    (p_receipt->>'creditsUsedMilli')::bigint,p_receipt->>'usageOutcome');$body$;
  if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import receipt metadata values mismatch'; end if;
  definition:=pg_catalog.replace(definition,marker,$body$    (p_receipt->>'creditsUsedMilli')::bigint,p_receipt->>'usageOutcome',
    (p_receipt->>'retryAfterMs')::bigint,(p_receipt->>'rateRemaining')::bigint,
    p_receipt->>'providerErrorCode',p_receipt->>'providerOutcome');$body$);
  execute definition;

  definition:=pg_catalog.pg_get_functiondef(
    'private.repair_candidate_import_row(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid)'::regprocedure);
  marker:='  if next_generation>2 then';
  replacement:=$body$  if next_generation>9007199254740991 or greatest(
    coalesce((select pg_catalog.count(*) from app.candidate_import_lookup_receipts
      where import_row_id=p_import_row_id and provider_dispatched),0),
    coalesce((select pg_catalog.max(attempt_number) from app.sourcing_provider_attempts
      where work_kind='import_row' and work_id=p_import_row_id),0)
  )>=2 then$body$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker)
  then raise exception 'Import per-row replacement marker mismatch'; end if;
  execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;


-- A lost final lookup-step acknowledgement reloads persisted totals and resumes
-- surfacing without another lookup, including a new SDK engine for that event.
do $patch$
declare definition text; marker text; replacement text;
begin
 definition:=pg_catalog.pg_get_functiondef('private.load_candidate_import_work_page(uuid,bigint,integer,uuid)'::regprocedure);
 marker:=$body$    'sourcingRunId',detail.sourcing_run_id,'roleId',detail.role_id,$body$;
 replacement:=marker||$body$
    'failedCount',(select pg_catalog.count(*) from app.import_rows where import_id=p_import_id and status='failed'),
    'pendingCount',(select pg_catalog.count(*) from app.import_rows where import_id=p_import_id and status='pending'),
    'succeededCount',(select pg_catalog.count(*) from app.import_rows where import_id=p_import_id and status='succeeded'),$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import persisted counts marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,replacement);
 definition:=pg_catalog.pg_get_functiondef('private.register_candidate_import_workflow(uuid,uuid,uuid,uuid,text,uuid)'::regprocedure);
 marker:=$body$  if import_record.status in('succeeded','failed','dead_lettered','cancelled') then$body$;
 replacement:=$body$  if import_record.status in('dead_lettered','cancelled') or (
    import_record.status in('succeeded','failed') and detail.registered_at is null
  ) then$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import acknowledged registration marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;

-- A Member selects an existing ambiguous receipt; selection cannot authorize a
-- fresh lookup or rewrite the professional evidence that was actually returned.
alter table app.candidate_import_row_revisions
 add column selected_lookup_receipt_id uuid references app.candidate_import_lookup_receipts(id) on delete restrict;

create function private.candidate_import_selected_profile(p_revision_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare revision app.candidate_import_row_revisions%rowtype;
 receipt app.candidate_import_lookup_receipts%rowtype; matches jsonb;
begin
 select * into revision from app.candidate_import_row_revisions where id=p_revision_id;
 select * into receipt from app.candidate_import_lookup_receipts
 where id=revision.selected_lookup_receipt_id and import_row_id=revision.import_row_id
   and outcome='ambiguous' and provider_dispatched;
 if receipt.id is null or pg_catalog.jsonb_typeof(receipt.evidence_json->'profiles')<>'array'
   or pg_catalog.jsonb_array_length(receipt.evidence_json->'profiles') not between 1 and 2
   or receipt.evidence_checksum is distinct from private.strategy_sha256(private.strategy_canonical_json(receipt.evidence_json))
 then return null; end if;
 select pg_catalog.jsonb_agg(value) into matches
 from pg_catalog.jsonb_array_elements(receipt.evidence_json->'profiles')
 where value#>>'{providerPersonId,value}'=revision.selected_provider_person_id;
 if pg_catalog.jsonb_array_length(matches)<>1 then return null; end if;
 return matches->0;
end
$function$;
revoke all on function private.candidate_import_selected_profile(uuid)
 from public,anon,authenticated,provena_web,provena_worker;

do $patch$
declare definition text; marker text; replacement text;
begin
 definition:=pg_catalog.pg_get_functiondef('private.repair_candidate_import_row(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid)'::regprocedure);
 definition:=pg_catalog.replace(definition,'private.repair_candidate_import_row(','private.repair_candidate_import_row_v2(');
 definition:=pg_catalog.replace(definition,'p_correlation_id uuid)','p_correlation_id uuid, p_selection jsonb)');
 definition:=pg_catalog.replace(definition,'error_code=null,error_detail=null,','error_code=null,');
 marker:='  response jsonb;';
 definition:=pg_catalog.replace(definition,marker,marker||E'\n  selection_receipt app.candidate_import_lookup_receipts%rowtype; selection_matches jsonb;');
 marker:=$body$      'normalized',p_normalized,'reason',pg_catalog.btrim(p_reason))$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import selection request hash marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,$body$      'normalized',p_normalized,'reason',pg_catalog.btrim(p_reason),'selection',p_selection)$body$);
 marker:='  next_generation:=detail.work_generation+1;';
 replacement:=$body$  if exists(select 1 from app.import_rows where import_id=p_import_id and status='pending') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  if p_selection is not null then
    if not private.enrichment_json_keys(p_selection,array['receiptId','providerPersonId'])
      or p_selection->>'providerPersonId'!~'^[A-Za-z0-9._:-]{1,200}$'
      or revision_record.resolution<>'ambiguous' then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
    select receipt.* into selection_receipt from app.candidate_import_lookup_receipts receipt
      join app.candidate_import_row_revisions source_revision on source_revision.id=receipt.row_revision_id
      where receipt.id=(p_selection->>'receiptId')::uuid and receipt.import_row_id=p_import_row_id
        and source_revision.revision=revision_record.revision-1 and receipt.outcome='ambiguous'
        and receipt.provider_dispatched;
    if selection_receipt.id is null or pg_catalog.jsonb_typeof(selection_receipt.evidence_json->'profiles')<>'array'
      or pg_catalog.jsonb_array_length(selection_receipt.evidence_json->'profiles') not between 1 and 2
      or selection_receipt.evidence_checksum is distinct from private.strategy_sha256(private.strategy_canonical_json(selection_receipt.evidence_json))
    then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
    select pg_catalog.jsonb_agg(value) into selection_matches
      from pg_catalog.jsonb_array_elements(selection_receipt.evidence_json->'profiles')
      where value#>>'{providerPersonId,value}'=p_selection->>'providerPersonId';
    if coalesce(pg_catalog.jsonb_array_length(selection_matches),0)<>1 then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
    if revision_record.normalized_json->>'linkedInUrl' is not null and
      private.normalize_linkedin_url(revision_record.normalized_json->>'linkedInUrl') is distinct from
        private.normalize_linkedin_url(selection_matches#>>'{0,professionalNetworkProfileUrl,value}') then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
    p_normalized:=revision_record.normalized_json;
  end if;
$body$||marker;
 definition:=pg_catalog.replace(definition,marker,replacement);
 definition:=pg_catalog.replace(definition,'if next_generation>9007199254740991 or greatest(',
   'if next_generation>9007199254740991 or (p_selection is null and greatest(');
 definition:=pg_catalog.replace(definition,')>=2 then',')>=2) then');
 marker:=$body$    resolution,created_by_member_id)
  values(p_import_row_id,revision_record.revision+1,p_normalized,'pending',p_actor_member_id);$body$;
 replacement:=$body$    resolution,created_by_member_id,selected_provider_person_id,selected_lookup_receipt_id)
  values(p_import_row_id,revision_record.revision+1,p_normalized,'pending',p_actor_member_id,
    p_selection->>'providerPersonId',selection_receipt.id);$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import selection revision marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,replacement);
 execute definition;
end
$patch$;
revoke all on function private.repair_candidate_import_row_v2(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid,jsonb)
 from public,anon,authenticated,provena_worker;
grant execute on function private.repair_candidate_import_row_v2(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid,jsonb) to provena_web;

-- Keep the former protected signature as a compatibility wrapper only.
create or replace function private.repair_candidate_import_row(
 p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_import_id uuid,p_import_row_id uuid,
 p_expected_revision integer,p_normalized jsonb,p_reason text,p_idempotency_key uuid,p_correlation_id uuid
) returns jsonb language sql volatile security definer set search_path='' as $function$
 select private.repair_candidate_import_row_v2(p_actor_member_id,p_actor_auth_user_id,p_role_id,p_import_id,
  p_import_row_id,p_expected_revision,p_normalized,p_reason,p_idempotency_key,p_correlation_id,null)
$function$;

do $patch$
declare definition text; marker text; replacement text;
begin
 definition:=pg_catalog.pg_get_functiondef('private.admit_candidate_import_lookup(uuid,uuid,uuid,bigint,uuid)'::regprocedure);
 marker:=$body$  if revision.normalized_json->>'fullName' is null or revision.normalized_json->>'company' is null then$body$;
 replacement:=$body$  if revision.selected_lookup_receipt_id is not null then
    proof:=private.candidate_import_selected_profile(revision.id);
    if proof is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','selected','profile',proof,
      'profileChecksum',private.strategy_sha256(private.strategy_canonical_json(proof)),
      'sourceReceiptId',revision.selected_lookup_receipt_id,'requestHash',(
        select request_hash from app.candidate_import_lookup_receipts where id=revision.selected_lookup_receipt_id));
  end if;
$body$||marker;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import selected admission marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,replacement);
 definition:=pg_catalog.pg_get_functiondef('private.settle_candidate_import_row(uuid,uuid,uuid,bigint,text,text,jsonb,text,jsonb,uuid)'::regprocedure);
 marker:=$body$  if p_receipt->>'endpoint'='search' and (coalesce((p_receipt->>'providerDispatched')::boolean,false)$body$;
 replacement:=$body$  if revision_record.selected_lookup_receipt_id is not null and (
    p_resolution<>'matched' or p_receipt->>'sourceReceiptId' is distinct from revision_record.selected_lookup_receipt_id::text
    or coalesce((p_receipt->>'providerDispatched')::boolean,true)
    or p_profile_json is distinct from private.candidate_import_selected_profile(revision_record.id)
    or p_profile_checksum is distinct from private.strategy_sha256(private.strategy_canonical_json(p_profile_json))
  ) then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
$body$||marker;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import selected settlement marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,replacement);
 marker:='  insert into app.candidate_import_lookup_receipts(import_row_id,row_revision_id,';
 definition:=pg_catalog.replace(definition,marker,E'  if revision_record.selected_lookup_receipt_id is null then\n'||marker);
 marker:='  next_revision:=revision_record.revision+1;';
 definition:=pg_catalog.replace(definition,marker,E'  end if;\n'||marker);
 execute definition;
 definition:=pg_catalog.pg_get_functiondef('private.load_candidate_import_workspace(uuid,uuid,uuid)'::regprocedure);
 marker:=$body$      'candidacyId',row_row.candidacy_id) order by row_row.row_number)$body$;
 replacement:=$body$      'candidacyId',row_row.candidacy_id,'selectionChoices',case when revision_row.resolution='ambiguous' then
        coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'receiptId',receipt.id,'providerPersonId',profile.value#>>'{providerPersonId,value}',
          'fullName',profile.value#>>'{fullName,value}',
          'company',profile.value#>>'{currentEmployment,0,companyName,value}',
          'title',profile.value#>>'{currentEmployment,0,title,value}') order by profile.ordinality)
          from app.candidate_import_lookup_receipts receipt
          join app.candidate_import_row_revisions source_revision on source_revision.id=receipt.row_revision_id
          cross join lateral pg_catalog.jsonb_array_elements(receipt.evidence_json->'profiles') with ordinality profile(value,ordinality)
          where receipt.import_row_id=row_row.id and source_revision.revision=revision_row.revision-1
            and receipt.outcome='ambiguous' and receipt.provider_dispatched
            and profile.value#>>'{providerPersonId,value}' is not null
            and profile.value#>>'{fullName,value}' is not null
            and pg_catalog.jsonb_array_length(receipt.evidence_json->'profiles') between 1 and 2
        ),'[]'::jsonb) else '[]'::jsonb end) order by row_row.row_number)$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import stored match projection marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;

-- Never pair a supplied LinkedIn identity with a different returned provider
-- identity merely because names and employers agree. Retain the paid receipt.
do $patch$
declare definition text; marker text; replacement text;
begin
 definition:=pg_catalog.pg_get_functiondef('private.settle_candidate_import_row(uuid,uuid,uuid,bigint,text,text,jsonb,text,jsonb,uuid)'::regprocedure);
 marker:=$body$  if p_receipt->>'endpoint'='search' and (coalesce((p_receipt->>'providerDispatched')::boolean,false)$body$;
 replacement:=$body$  if p_profile_json is not null and p_profile_json#>>'{providerPersonId,value}' is not null
    and revision_record.normalized_json->>'linkedInUrl' is not null
    and private.normalize_linkedin_url(revision_record.normalized_json->>'linkedInUrl') is distinct from
      private.normalize_linkedin_url(p_profile_json#>>'{professionalNetworkProfileUrl,value}') then
    p_profile_json:=null; p_profile_checksum:=null;
    p_resolution:='identity_conflict'; p_error_code:='identity_conflict';
  end if;
$body$||marker;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import supplied identity guard marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,replacement);
 definition:=pg_catalog.pg_get_functiondef('private.repair_candidate_import_row_v2(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid,jsonb)'::regprocedure);
 definition:=pg_catalog.replace(definition,'  response jsonb;',E'  response jsonb;\n  company_record app.companies%rowtype;');
 marker:='  select * into role_record from app.roles where id=p_role_id for update;';
 replacement:=$body$  select company_row.* into company_record from app.companies company_row
    join app.roles role_row on role_row.company_id=company_row.id where role_row.id=p_role_id for update of company_row;
$body$||marker;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Import Company safety lock marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,replacement);
 definition:=pg_catalog.replace(definition,$body$  if role_record.status<>'active' or role_record.archived_at is not null then$body$,
   $body$  if role_record.status<>'active' or role_record.archived_at is not null
    or company_record.status<>'active' or company_record.archived_at is not null then$body$);
 execute definition;
end
$patch$;



-- Receipt ordinals include zero-dispatch observations. They are history, not
-- paid permission: lifetime paid limits count dispatched receipts/attempts.
alter table app.candidate_import_lookup_receipts
 drop constraint candidate_import_lookup_receipts_attempt_check,
 add constraint candidate_import_lookup_receipts_attempt_check check(attempt_number between 1 and 2147483647);

-- A Member explicitly authorizes one replacement expansion on the exact failed
-- AI attempt and still-current basis. The old AI run/reservation remains intact.
create function private.request_strategy_expansion_v2(
 p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
 p_sourcing_run_id uuid,p_completion_revision_id uuid,p_counts_checksum text,
 p_base_strategy_version_id uuid,p_strategy_root_lock_version bigint,
 p_idempotency_key uuid,p_correlation_id uuid,p_retry jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
 company_id_value uuid; role_record app.roles%rowtype; company_record app.companies%rowtype;
 proposal app.strategy_expansion_proposals%rowtype; prior_ai app.ai_runs%rowtype;
 prompt app.ai_prompt_versions%rowtype; claim app.idempotency_records%rowtype;
 request_hash_value text; scope_value text; result_value jsonb; policy jsonb;
 ai_id uuid:=pg_catalog.gen_random_uuid(); outbox_id uuid:=pg_catalog.gen_random_uuid();
begin
 if p_retry is null then return private.request_strategy_expansion(p_actor_member_id,p_actor_auth_user_id,p_role_id,
   p_sourcing_run_id,p_completion_revision_id,p_counts_checksum,p_base_strategy_version_id,p_strategy_root_lock_version,
   p_idempotency_key,p_correlation_id); end if;
 if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null or p_idempotency_key is null
   or p_correlation_id is null or not private.strategy_json_has_exact_keys(p_retry,array['proposalId','aiRunId','generation','reservationMilliUsd'])
   or p_retry->'generation'<>'1'::jsonb or p_counts_checksum!~'^[0-9a-f]{64}$'
   or p_strategy_root_lock_version is null or p_strategy_root_lock_version<0
 then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
 perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
 if not found then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
 select company_id into company_id_value from app.roles where id=p_role_id;
 select * into company_record from app.companies where id=company_id_value for update;
 select * into role_record from app.roles where id=p_role_id for update;
 if role_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
 if role_record.status<>'active' or role_record.archived_at is not null or company_record.status<>'active' or company_record.archived_at is not null
 then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
 scope_value:='strategy.expansion.retry:'||p_actor_member_id::text||':'||p_role_id::text;
 request_hash_value:=private.strategy_sha256(private.strategy_canonical_json(pg_catalog.jsonb_build_object(
 'retry',p_retry,'runId',p_sourcing_run_id,'completionId',p_completion_revision_id,'countsChecksum',p_counts_checksum,
 'strategyId',p_base_strategy_version_id,'strategyLock',p_strategy_root_lock_version)));
 select * into claim from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text for update;
 if claim.id is not null then
   if claim.request_hash<>request_hash_value then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
   if claim.status='completed' then return claim.response_json; end if;
 end if;
 perform 1 from app.strategies where role_id=p_role_id and lock_version=p_strategy_root_lock_version for update;
 if not found then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
 perform 1 from app.role_brains where role_id=p_role_id for share;
 perform 1 from app.company_brains where company_id=company_id_value for share;
 perform 1 from app.sourcing_runs where id=p_sourcing_run_id and role_id=p_role_id for share;
 select * into proposal from app.strategy_expansion_proposals where id=(p_retry->>'proposalId')::uuid and role_id=p_role_id for update;
 if proposal.id is null or proposal.ai_run_id is distinct from (p_retry->>'aiRunId')::uuid
   or proposal.generation<>1 or proposal.status<>'failed'
   or proposal.triggering_run_id is distinct from p_sourcing_run_id
   or proposal.completion_revision_id is distinct from p_completion_revision_id
   or proposal.counts_checksum is distinct from p_counts_checksum
   or proposal.base_strategy_version_id is distinct from p_base_strategy_version_id
   or proposal.base_strategy_lock_version is distinct from p_strategy_root_lock_version
   or not private.strategy_expansion_basis_is_current(proposal.id)
 then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
 select * into prior_ai from app.ai_runs where id=proposal.ai_run_id for update;
 select * into prompt from app.ai_prompt_versions where id=proposal.prompt_version_id for share;
 policy:=private.sourcing_strategy_ai_cost_policy(prompt.id);
 if not(prior_ai.status='failed' or(prior_ai.status='cancelled' and prior_ai.error_code='workflow_retries_exhausted')) or prompt.activated_at is null or prompt.retired_at is not null or policy is null
 then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable'); end if;
 if (p_retry->>'reservationMilliUsd')::bigint is distinct from (policy->>'maximumCostMilliUsd')::bigint
 then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
 insert into app.ai_runs(id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json)
 values(ai_id,'strategy_expansion',prompt.id,prompt.provider,prompt.model_default,'pending',
 'strategy-expansion:'||proposal.id::text||':generation:2',
 (prior_ai.input_manifest_json-'a5CostPolicy'-'a5Invocation'-'a5ReservedCostMilliUsd'-'a5ActualCostMicroUsd'-'a5ActualCostMilliUsd'-'a5CostCeilingExceeded')||pg_catalog.jsonb_build_object(
 'replacementAuthorization',pg_catalog.jsonb_build_object('actorMemberId',p_actor_member_id,'priorAiRunId',prior_ai.id,
 'idempotencyKey',p_idempotency_key,'reservedCostMilliUsd',(policy->>'maximumCostMilliUsd')::bigint,
 'authorizedAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()))));
 insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,content_checksum,source_label)
 select ai_id,ordinal,source_type,source_id,content_checksum,source_label from app.ai_run_sources where ai_run_id=prior_ai.id;
 update app.strategy_expansion_proposals set ai_run_id=ai_id,generation=2,status='generating',outcome='pending_generation',
 explanation='Generating the Member-authorized replacement proposal.',correlation_id=p_correlation_id,
 claim_token=null,claim_expires_at=null,workflow_run_id=null where id=proposal.id;
 insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
 values(outbox_id,'strategy_expansion',proposal.id,'provena/strategy-expansion.generate.requested.v1',
 pg_catalog.jsonb_build_object('schemaVersion',1,'recordId',proposal.id,'outboxEventId',outbox_id,'companyId',company_id_value,
 'roleId',p_role_id,'candidacyId',null,'correlationId',p_correlation_id,'causationId',null),1,
 'strategy-expansion:'||proposal.id::text||':generation:2',p_correlation_id);
 result_value:=pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','queued','proposalId',proposal.id,'outboxEventId',outbox_id);
 insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at)
 values(scope_value,p_idempotency_key::text,request_hash_value,'completed',result_value,pg_catalog.transaction_timestamp(),
 pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '7 days');
 return result_value;
exception when invalid_text_representation or numeric_value_out_of_range then
 return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
end
$function$;
revoke all on function private.request_strategy_expansion_v2(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid,jsonb)
 from public,anon,authenticated,provena_worker;
grant execute on function private.request_strategy_expansion_v2(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid,jsonb) to provena_web;

do $patch$
declare definition text; marker text;
begin
 definition:=pg_catalog.pg_get_functiondef('private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid)'::regprocedure);
 marker:='  if not exists (';
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Expansion delivery association marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,'  if proposal.correlation_id is distinct from p_correlation_id or not exists (');
 execute definition;
 definition:=pg_catalog.pg_get_functiondef('private.load_strategy_expansion_workspace(uuid,uuid,uuid)'::regprocedure);
 marker:=$body$      'proposalId',proposal.id,'completionRevisionId',proposal.completion_revision_id,$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Expansion retry read marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,marker||$body$
      'retry',case when proposal.status='failed' and proposal.generation=1 and eligible_value
        and private.strategy_expansion_basis_is_current(proposal.id)
        and exists(select 1 from app.ai_prompt_versions where id=proposal.prompt_version_id and activated_at is not null and retired_at is null)
        and private.sourcing_strategy_ai_cost_policy(proposal.prompt_version_id) is not null
      then pg_catalog.jsonb_build_object('proposalId',proposal.id,'aiRunId',proposal.ai_run_id,'generation',1,
        'reservationMilliUsd',(private.sourcing_strategy_ai_cost_policy(proposal.prompt_version_id)->>'maximumCostMilliUsd')::bigint)
      else null end,
$body$);
 execute definition;
end
$patch$;


-- Correlation is trace context, not delivery identity. Exact generation keys
-- fence both the main worker and its failure handler, even when traces repeat.
do $patch$
declare definition text; marker text;
begin
 definition:=pg_catalog.pg_get_functiondef('private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid)'::regprocedure);
 marker:='      and event_row.correlation_id=p_correlation_id';
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Expansion claim event key marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,marker||E'\n      and event_row.idempotency_key=''strategy-expansion:''||proposal.id::text||'':generation:''||proposal.generation::text');
 execute definition;
 definition:=pg_catalog.pg_get_functiondef('private.dead_letter_strategy_expansion(uuid,uuid,text,uuid)'::regprocedure);
 marker:='      and event_row.correlation_id=p_correlation_id;';
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Expansion failure event key marker mismatch'; end if;
 definition:=pg_catalog.replace(definition,marker,$body$      and event_row.correlation_id=p_correlation_id
      and event_row.idempotency_key='strategy-expansion:'||proposal.id::text||':generation:'||proposal.generation::text;$body$);
 execute definition;
 definition:=pg_catalog.pg_get_functiondef('private.settle_strategy_expansion(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid)'::regprocedure);
 definition:=pg_catalog.replace(definition,'proposal.claim_token<>p_claim_token','proposal.claim_token is distinct from p_claim_token');
 definition:=pg_catalog.replace(definition,'or proposal.claim_expires_at<=pg_catalog.transaction_timestamp()',
 'or proposal.correlation_id is distinct from p_correlation_id or proposal.claim_expires_at is null or proposal.claim_expires_at<=pg_catalog.clock_timestamp()');
 execute definition;
end
$patch$;


-- Exact indexed-value preflight is a refreshable private observation. A Run
-- freezes the complete exact observation set in its immutable request envelope.
create function private.strategy_autocomplete_fields_v1() returns jsonb language sql immutable parallel safe set search_path='' as $f$
 select '{"current_company_domain":"experience.employment_details.current.company_website_domain","current_company_industry":"experience.employment_details.current.company_industries","current_company_name":"experience.employment_details.current.name","current_company_type":"experience.employment_details.current.company_type","current_title":"experience.employment_details.current.title","past_company_name":"experience.employment_details.past.name","past_title":"experience.employment_details.past.title","person_city":"basic_profile.location.city","person_country":"basic_profile.location.country","person_region":"basic_profile.location.state"}'::jsonb
$f$;
create function private.strategy_indexed_literals(p_version_id uuid)
returns table(filter_id text,field text,requested_value text) language sql stable set search_path='' as $f$
 with recursive nodes(value) as (
   select value from app.strategy_versions version cross join lateral pg_catalog.jsonb_array_elements(
     pg_catalog.jsonb_build_array(version.filters_json->'root')||coalesce(version.filters_json->'hardConstraints','[]'::jsonb))
   where version.id=p_version_id and version.filters_schema_version=2
   union all
   select child.value from nodes cross join lateral pg_catalog.jsonb_array_elements(
     (case when pg_catalog.jsonb_typeof(nodes.value->'children')='array' then nodes.value->'children' else '[]'::jsonb end)||
     (case when pg_catalog.jsonb_typeof(nodes.value->'predicate')='object' then pg_catalog.jsonb_build_array(nodes.value->'predicate') else '[]'::jsonb end)) child(value)
 ) select distinct nodes.value->>'id',nodes.value->>'field',literal.value
 from nodes cross join lateral pg_catalog.jsonb_array_elements_text(
   case when nodes.value->>'kind'='set' then nodes.value->'values' else '[]'::jsonb end) literal(value)
 where private.strategy_autocomplete_fields_v1() ? (nodes.value->>'field')
$f$;
create table app.strategy_indexed_value_checks(
 id uuid primary key default pg_catalog.gen_random_uuid(),
 strategy_version_id uuid not null references app.strategy_versions(id) on delete restrict,
 filter_id text not null check(pg_catalog.char_length(filter_id) between 1 and 200),
 field text not null check(private.strategy_autocomplete_fields_v1()?field),
 requested_value text not null check(pg_catalog.char_length(requested_value) between 1 and 200),
 provider_connection_id uuid not null references app.provider_connections(id) on delete restrict,
 account_observed_at timestamptz not null,
 status text not null check(status in('calling','exact','mismatch','unverified')),
 suggestions_json jsonb not null default '[]'::jsonb check(pg_catalog.jsonb_typeof(suggestions_json)='array' and pg_catalog.jsonb_array_length(suggestions_json)<=10),
 claim_token uuid,claim_expires_at timestamptz,observed_at timestamptz,expires_at timestamptz,
 credits_used_milli bigint check(credits_used_milli between 0 and 9007199254740991),
 correlation_id uuid not null,created_at timestamptz not null default pg_catalog.transaction_timestamp(),
 updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
 constraint strategy_indexed_value_checks_exact_key unique(strategy_version_id,filter_id,field,requested_value),
 constraint strategy_indexed_value_checks_claim_check check((
   (status='calling' and claim_token is not null and claim_expires_at is not null and observed_at is null and expires_at is null)
   or(status<>'calling' and claim_token is null and claim_expires_at is null and observed_at is not null and expires_at>observed_at)) is true)
);
create index strategy_indexed_value_checks_connection_idx on app.strategy_indexed_value_checks(provider_connection_id);
alter table app.strategy_indexed_value_checks enable row level security;
revoke all on app.strategy_indexed_value_checks from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant select on app.strategy_indexed_value_checks to provena_backup;
create policy strategy_indexed_value_checks_backup_select on app.strategy_indexed_value_checks
 as permissive for select to provena_backup using (true);
comment on table app.strategy_indexed_value_checks is 'Private refreshable autocomplete evidence for exact immutable Strategy literals; no Person data, no candidate count estimate. Paid Run requests freeze exact checks separately.';

-- A cache refresh never destroys a potentially dispatched free request. Late
-- billed/cooldown evidence can still stop the account after a newer claim wins.
create table app.strategy_indexed_value_attempts(
 id uuid primary key,
 strategy_indexed_value_check_id uuid not null references app.strategy_indexed_value_checks(id) on delete restrict,
 provider_connection_id uuid not null references app.provider_connections(id) on delete restrict,
 requested_by_member_id uuid not null references app.members(id) on delete restrict,
 admitted_at timestamptz not null,claim_expires_at timestamptz not null,
 settled_at timestamptz,observation_json jsonb,
 constraint strategy_indexed_value_attempts_shape_check check((
  claim_expires_at>admitted_at and ((settled_at is null and observation_json is null) or
  (settled_at is not null and pg_catalog.jsonb_typeof(observation_json)='object'))) is true)
);
create index strategy_indexed_value_attempts_check_idx on app.strategy_indexed_value_attempts(strategy_indexed_value_check_id);
create index strategy_indexed_value_attempts_connection_idx on app.strategy_indexed_value_attempts(provider_connection_id);
create index strategy_indexed_value_attempts_member_idx on app.strategy_indexed_value_attempts(requested_by_member_id);
alter table app.strategy_indexed_value_attempts enable row level security;
revoke all on app.strategy_indexed_value_attempts from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant select on app.strategy_indexed_value_attempts to provena_backup;
create policy strategy_indexed_value_attempts_backup_select on app.strategy_indexed_value_attempts
 as permissive for select to provena_backup using (true);
comment on table app.strategy_indexed_value_attempts is 'Private durable autocomplete request claims and bounded observations; late billing is retained even after cache replacement. No raw provider response or profile.';

alter table app.sourcing_endpoint_call_gates drop constraint sourcing_endpoint_call_gates_endpoint_check,
 add constraint sourcing_endpoint_call_gates_endpoint_check check(endpoint in('search','profile','autocomplete'));
alter table app.crust_token_rate_gate drop constraint crust_token_rate_gate_last_admission_check,
 add constraint crust_token_rate_gate_last_admission_check check((
 (last_admission_id is null and last_endpoint is null and last_admitted_at is null) or
 (last_admission_id is not null and last_endpoint in('discovery','search','profile','contact','autocomplete') and last_admitted_at is not null)) is true);
do $patch$ declare definition text; begin
 definition:=pg_catalog.pg_get_functiondef('private.lock_sourcing_endpoint_permit(text)'::regprocedure);
 execute pg_catalog.replace(definition,'''search'',''profile''','''search'',''profile'',''autocomplete''');
 definition:=pg_catalog.pg_get_functiondef('private.admit_crust_token_rate(uuid,text,numeric,boolean)'::regprocedure);
 execute pg_catalog.replace(definition,'''discovery'',''search'',''profile'',''contact''','''discovery'',''search'',''profile'',''contact'',''autocomplete''');
end $patch$;

create function private.load_strategy_indexed_checks(p_version_id uuid) returns jsonb language sql stable set search_path='' as $f$
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('field',check_row.field,'filterId',check_row.filter_id,
 'requestedValue',check_row.requested_value,'status',check_row.status,'suggestions',check_row.suggestions_json)
 order by check_row.filter_id,check_row.field,check_row.requested_value),'[]'::jsonb)
 from private.strategy_indexed_literals(p_version_id) literal
 join app.strategy_indexed_value_checks check_row on check_row.strategy_version_id=p_version_id and
   check_row.filter_id=literal.filter_id and check_row.field=literal.field and check_row.requested_value=literal.requested_value
 join app.provider_connections connection on connection.id=check_row.provider_connection_id and connection.provider='crust'
   and connection.scope_type='global' and connection.scope_key='global'
 where check_row.status<>'calling' and check_row.expires_at>pg_catalog.transaction_timestamp()
   and private.sourcing_search_admission_proof(connection.config_json->'sourcingSearchAdmissionV1',pg_catalog.transaction_timestamp()) is not null
   and connection.status<>'revoked' and connection.last_error_code is distinct from 'provider_discovery_billed'
   and not(connection.config_json?'contactEnrichmentBillingV1' or connection.config_json?'sourcingSearchBillingV1')
$f$;
create function private.strategy_indexed_checks_are_exact(p_version_id uuid) returns boolean language sql stable set search_path='' as $f$
 select pg_catalog.jsonb_array_length(private.load_strategy_indexed_checks(p_version_id))=(select pg_catalog.count(*) from private.strategy_indexed_literals(p_version_id))
 and not exists(select 1 from pg_catalog.jsonb_array_elements(private.load_strategy_indexed_checks(p_version_id)) item where item->>'status'<>'exact')
$f$;

create function private.admit_strategy_indexed_preflight(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
 p_strategy_version_id uuid,p_claim_token uuid,p_correlation_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare company_id_value uuid; role_record app.roles%rowtype; company_record app.companies%rowtype;
 strategy_record app.strategies%rowtype; connection app.provider_connections%rowtype; gate app.sourcing_endpoint_call_gates%rowtype;
 check_row app.strategy_indexed_value_checks%rowtype; literal record; proof jsonb; token_result jsonb; now_value timestamptz; observed_value timestamptz;
begin
 if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null or p_strategy_version_id is null or p_claim_token is null or p_correlation_id is null
 then return '{"outcome":"unavailable"}'::jsonb; end if;
 perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
 if not found then return '{"outcome":"forbidden"}'::jsonb; end if;
 select company_id into company_id_value from app.roles where id=p_role_id;
 select * into company_record from app.companies where id=company_id_value for share;
 select * into role_record from app.roles where id=p_role_id for share;
 select * into strategy_record from app.strategies where role_id=p_role_id for share;
 if role_record.id is null or role_record.status<>'active' or role_record.archived_at is not null or company_record.status<>'active' or company_record.archived_at is not null
   or strategy_record.current_version_id is distinct from p_strategy_version_id or strategy_record.latest_approved_version_id is distinct from p_strategy_version_id
   or not exists(select 1 from app.strategy_versions where id=p_strategy_version_id and strategy_id=strategy_record.id and filters_schema_version=2)
 then return '{"outcome":"stale"}'::jsonb; end if;
 if not exists(select 1 from private.strategy_indexed_literals(p_strategy_version_id)) then return '{"outcome":"complete"}'::jsonb; end if;
 gate:=private.lock_sourcing_endpoint_permit('autocomplete');
 perform private.admit_crust_token_rate(p_claim_token,'autocomplete',null,false);
 select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global' for update;
 now_value:=pg_catalog.clock_timestamp();
 proof:=private.sourcing_search_admission_proof(connection.config_json->'sourcingSearchAdmissionV1',now_value);
 if connection.id is null or connection.status='revoked' or proof is null or connection.last_error_code='provider_discovery_billed'
   or connection.config_json?'contactEnrichmentBillingV1' or connection.config_json?'sourcingSearchBillingV1'
 then return '{"outcome":"unavailable"}'::jsonb; end if;
 observed_value:=private.crust_discovery_timestamp(connection.config_json#>'{sourcingSearchAdmissionV1,observedAt}');
 select requested.* into literal from private.strategy_indexed_literals(p_strategy_version_id) requested
 left join app.strategy_indexed_value_checks existing on existing.strategy_version_id=p_strategy_version_id and existing.filter_id=requested.filter_id
   and existing.field=requested.field and existing.requested_value=requested.requested_value
 where existing.id is null or existing.status='calling' or existing.expires_at<=now_value or existing.provider_connection_id<>connection.id
 order by requested.filter_id,requested.field,requested.requested_value limit 1;
 if literal.filter_id is null then return '{"outcome":"complete"}'::jsonb; end if;
 select * into check_row from app.strategy_indexed_value_checks where strategy_version_id=p_strategy_version_id and
 filter_id=literal.filter_id and field=literal.field and requested_value=literal.requested_value for update;
 if check_row.status='calling' and check_row.claim_expires_at>now_value then return '{"outcome":"waiting"}'::jsonb; end if;
 if greatest(gate.next_allowed_at,gate.cooldown_until)>now_value then return '{"outcome":"waiting"}'::jsonb; end if;
 token_result:=private.admit_crust_token_rate(p_claim_token,'autocomplete',(proof->>'tokenLimitRpm')::numeric,true);
 if token_result->>'outcome'<>'admitted' then return '{"outcome":"waiting"}'::jsonb; end if;
 insert into app.strategy_indexed_value_checks(strategy_version_id,filter_id,field,requested_value,provider_connection_id,account_observed_at,
 status,claim_token,claim_expires_at,correlation_id)
 values(p_strategy_version_id,literal.filter_id,literal.field,literal.requested_value,connection.id,observed_value,'calling',p_claim_token,now_value+interval '15 seconds',p_correlation_id)
 on conflict(strategy_version_id,filter_id,field,requested_value) do update set provider_connection_id=excluded.provider_connection_id,
 account_observed_at=excluded.account_observed_at,status='calling',suggestions_json='[]',claim_token=excluded.claim_token,claim_expires_at=excluded.claim_expires_at,
 observed_at=null,expires_at=null,credits_used_milli=null,correlation_id=excluded.correlation_id,updated_at=now_value returning * into check_row;
 insert into app.strategy_indexed_value_attempts(id,strategy_indexed_value_check_id,provider_connection_id,requested_by_member_id,admitted_at,claim_expires_at)
 values(p_claim_token,check_row.id,connection.id,p_actor_member_id,now_value,check_row.claim_expires_at);
 update app.sourcing_endpoint_call_gates set next_allowed_at=now_value+interval '1334 milliseconds' where endpoint='autocomplete';
 return pg_catalog.jsonb_build_object('outcome','admitted','checkId',check_row.id,'claimToken',check_row.claim_token,'field',check_row.field,'requestedValue',check_row.requested_value);
end $f$;

create function private.settle_strategy_indexed_preflight(p_check_id uuid,p_claim_token uuid,p_observation jsonb)
returns text language plpgsql volatile security definer set search_path='' as $f$
declare check_row app.strategy_indexed_value_checks%rowtype; connection app.provider_connections%rowtype; attempt app.strategy_indexed_value_attempts%rowtype;
 now_value timestamptz; credits bigint; cooldown bigint; status_value text; suggestions jsonb;
begin
 if p_check_id is null or p_claim_token is null or not private.strategy_json_has_exact_keys(p_observation,array['outcome','suggestions','creditsUsedMilli','retryAfterMs'])
 or p_observation->>'outcome' not in('answered','unverified') or pg_catalog.jsonb_typeof(p_observation->'suggestions')<>'array'
 or pg_catalog.jsonb_array_length(p_observation->'suggestions')>10
 or exists(select 1 from pg_catalog.jsonb_array_elements(p_observation->'suggestions') item where pg_catalog.jsonb_typeof(item)<>'string' or pg_catalog.char_length(item#>>'{}') not between 1 and 200)
 then return 'stale'; end if;
 credits:=(p_observation->>'creditsUsedMilli')::bigint; cooldown:=(p_observation->>'retryAfterMs')::bigint;
 if credits not between 0 and 9007199254740991 or cooldown not between 0 and 86400250 then return 'stale'; end if;
 perform private.lock_sourcing_endpoint_permit('autocomplete');
 perform private.admit_crust_token_rate(p_claim_token,'autocomplete',null,false);
 select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global' for update;
 select * into check_row from app.strategy_indexed_value_checks where id=p_check_id and provider_connection_id=connection.id for update;
 select * into attempt from app.strategy_indexed_value_attempts where id=p_claim_token
 and strategy_indexed_value_check_id=p_check_id and provider_connection_id=connection.id for update;
 if check_row.id is null or attempt.id is null then return 'stale'; end if;
 if attempt.settled_at is not null then
   return case when attempt.observation_json=p_observation then 'recorded' else 'stale' end;
 end if;
 now_value:=pg_catalog.clock_timestamp();
 if credits>0 then
   update app.provider_connections set config_json=config_json||pg_catalog.jsonb_build_object('sourcingSearchBillingV1',pg_catalog.jsonb_build_object(
   'schemaVersion',1,'endpoint','autocomplete','creditsUsedMilli',credits,'checkId',p_check_id,'observedAt',private.enrichment_timestamp(now_value))),
   last_error_code='provider_discovery_billed' where id=connection.id;
 end if;
 if cooldown>0 then
   update app.sourcing_endpoint_call_gates set cooldown_until=greatest(cooldown_until,now_value+cooldown*interval '1 millisecond') where endpoint='autocomplete';
   update app.crust_token_rate_gate set cooldown_until=greatest(cooldown_until,now_value+cooldown*interval '1 millisecond') where singleton;
 end if;
 update app.strategy_indexed_value_attempts set settled_at=now_value,observation_json=p_observation where id=attempt.id;
 if check_row.status<>'calling' or check_row.claim_token is distinct from p_claim_token then return 'stale'; end if;
 suggestions:=p_observation->'suggestions';
 status_value:=case when p_observation->>'outcome'<>'answered' or credits>0 or check_row.claim_expires_at<=now_value then 'unverified'
   when suggestions ? check_row.requested_value then 'exact'
   when pg_catalog.jsonb_array_length(suggestions)>0 then 'mismatch' else 'unverified' end;
 update app.strategy_indexed_value_checks set status=status_value,suggestions_json=case when status_value='mismatch' then suggestions else '[]'::jsonb end,
 claim_token=null,claim_expires_at=null,observed_at=now_value,expires_at=now_value+interval '24 hours',credits_used_milli=credits,updated_at=now_value where id=check_row.id;
 return 'recorded';
exception when data_exception then return 'stale';
end $f$;
revoke all on function private.strategy_autocomplete_fields_v1(),private.strategy_indexed_literals(uuid),private.load_strategy_indexed_checks(uuid),
 private.strategy_indexed_checks_are_exact(uuid),private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid),
 private.settle_strategy_indexed_preflight(uuid,uuid,jsonb) from public,anon,authenticated,provena_web,provena_worker;
grant execute on function private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid),private.settle_strategy_indexed_preflight(uuid,uuid,jsonb) to provena_worker;

-- Both reads and the authoritative Run command consume the same fresh checks.
do $patch$
declare definition text; marker text;
begin
 definition:=pg_catalog.pg_get_functiondef('private.load_strategy_execution_readiness(uuid,uuid,uuid)'::regprocedure);
 marker:=$body$'indexedValueChecks', '[]'::jsonb$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Indexed readiness read marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,$body$'indexedValueChecks', private.load_strategy_indexed_checks(version_record.id)$body$);
 definition:=pg_catalog.pg_get_functiondef('private.load_sourcing_run_preparation(uuid,uuid,uuid)'::regprocedure);
 marker:=$body$'indexedValueChecks','[]'::jsonb$body$;
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Indexed Run preparation marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,$body$'indexedValueChecks',private.load_strategy_indexed_checks((snapshot->>'strategyVersionId')::uuid)$body$);
 select pg_catalog.pg_get_functiondef(proc.oid) into definition from pg_catalog.pg_proc proc join pg_catalog.pg_namespace ns on ns.oid=proc.pronamespace
 where ns.nspname='private' and proc.proname='request_sourcing_run';
 marker:='  if private.strategy_sha256(private.strategy_canonical_json(p_indexed_value_checks))';
 if pg_catalog.strpos(definition,marker)=0 then raise exception 'Indexed Run authority marker mismatch'; end if;
 execute pg_catalog.replace(definition,marker,$body$  if p_indexed_value_checks is distinct from private.load_strategy_indexed_checks(p_expected_strategy_version_id)
    or not private.strategy_indexed_checks_are_exact(p_expected_strategy_version_id)
    or private.strategy_sha256(private.strategy_canonical_json(p_indexed_value_checks))$body$);
end $patch$;

reset role;
commit;
