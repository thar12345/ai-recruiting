-- A5-21: scorer prompt v5 and cost policy v5. Stage-2 scoring reads an
-- enriched profile, so v5 names the enriched professional fields and how the
-- bounded GitHub evidence may and may not support a criterion. Model, output
-- schema, bounds, rates and reservation are the v4 row's; both rows are seeded
-- inactive. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260912132000','20260908022000',null);

do $candidate_scoring_prompt_v5$
declare
  prompt_id constant uuid := 'a5080000-0000-4000-8000-000000000005';
  previous_template_hash constant text :=
    '1acb6335e7f703f0a8bcb057b6765b79651aaa04265f719ad62fae8d7e242658';
  expected_prompt_hash constant text :=
    '004f0e089f0d8ff89e1f0aed2d0f9c90f2c3dc595cff99b0adbb5b648b675685';
  schema_hash_value constant text :=
    '182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7';
  previous app.ai_prompt_versions%rowtype;
  expected_prompt text;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions prompt_row
  where prompt_row.id='a5080000-0000-4000-8000-000000000004'::uuid
    and prompt_row.capability='candidate_scoring'
    and prompt_row.version_number=4
    and prompt_row.provider='openai'
    and prompt_row.model_default='gpt-5.6-terra'
    and prompt_row.schema_hash=schema_hash_value
    and private.strategy_sha256(prompt_row.prompt_template)
      =previous_template_hash;
  if previous.id is null then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring V4 prompt is unavailable.';
  end if;
  expected_prompt:=previous.prompt_template||$v5_amendment$

## Enriched evidence amendment (v5)
When the evidence scope is an enriched profile, every criterion's resolvableOnThisScope is true. Judge prose, ownership and hands-on criteria from basic_profile.summary, each employment description, basic_profile.skills, basic_profile.honors and basic_profile.certifications, and cite the exact field that states the fact. An enriched field that is absent or empty is still missing evidence: the criterion stays unknown, never missed.

basic_profile.dev_platform, when present, summarises public GitHub activity: primary languages, repository count, total and maximum repository stars, the most recent push date and the language, topics and description of the top repositories. It may support a skills, technology or hands-on engineering criterion when it states the relevant language, topic or recent activity. It never establishes seniority, ownership, employment, impact or location, and stars alone are not proof of skill. When basic_profile.dev_platform is absent or not requested, GitHub evidence is unavailable: a criterion that depends on it stays unknown and is never missed or penalised because no GitHub profile was found.$v5_amendment$;
  if private.strategy_sha256(expected_prompt) is distinct from expected_prompt_hash then
    raise exception using errcode='23514',
      message='Candidate-scoring V5 prompt hash changed.';
  end if;
  if exists(
    select 1 from app.ai_prompt_versions prompt_row
    where prompt_row.id=prompt_id
      or (prompt_row.capability='candidate_scoring'
        and prompt_row.version_number=5)
  ) then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring V5 prompt identity is already in use.';
  end if;
  insert into app.ai_prompt_versions(
    id,capability,version_number,provider,model_default,prompt_template,
    output_schema_json,schema_hash
  ) values (
    prompt_id,'candidate_scoring',5,previous.provider,previous.model_default,
    expected_prompt,previous.output_schema_json,previous.schema_hash
  );
end
$candidate_scoring_prompt_v5$;

-- Cost policy v5 pins prompt v5 with scoring policy 2 and snapshot/input
-- schema 2. Model, schema, bounds and rates are the v4 row's.
do $candidate_scoring_policy_v5$
declare
  inserted_count integer;
begin
  insert into app.sourcing_scoring_cost_policies(
    id,version_number,prompt_version_id,prompt_schema_hash,
    prompt_template_checksum,provider,model,scoring_policy_version,
    thresholds_version,profile_schema_version,input_schema_version,
    output_schema_version,maximum_criteria,maximum_input_utf8_bytes,
    maximum_input_tokens,maximum_output_tokens,request_timeout_milliseconds,
    store_responses,tools_enabled,sdk_max_retries,request_settings_json,
    request_settings_checksum,currency,rate_unit,
    input_rate_micro_usd_per_token,output_rate_micro_usd_per_token,
    rate_card_effective_on,rate_card_checked_on,rate_card_source_uri,
    rate_card_source_checksum,reserved_cost_micro_usd_per_attempt,
    reserved_cost_milli_usd_per_attempt
  )
  select 'openai-gpt-5.6-terra-2026-09-12-v5',5,prompt_row.id,
    prompt_row.schema_hash,private.strategy_sha256(prompt_row.prompt_template),
    policy.provider,policy.model,2,policy.thresholds_version,2,2,
    policy.output_schema_version,policy.maximum_criteria,
    policy.maximum_input_utf8_bytes,policy.maximum_input_tokens,
    policy.maximum_output_tokens,policy.request_timeout_milliseconds,
    policy.store_responses,policy.tools_enabled,policy.sdk_max_retries,
    policy.request_settings_json,policy.request_settings_checksum,
    policy.currency,policy.rate_unit,policy.input_rate_micro_usd_per_token,
    policy.output_rate_micro_usd_per_token,policy.rate_card_effective_on,
    policy.rate_card_checked_on,policy.rate_card_source_uri,
    policy.rate_card_source_checksum,
    policy.reserved_cost_micro_usd_per_attempt,
    policy.reserved_cost_milli_usd_per_attempt
  from app.sourcing_scoring_cost_policies policy
  cross join app.ai_prompt_versions prompt_row
  where policy.id='openai-gpt-5.6-terra-2026-09-11-v4'
    and policy.version_number=4
    and policy.scoring_policy_version=2
    and policy.profile_schema_version=2
    and policy.input_schema_version=2
    and prompt_row.id='a5080000-0000-4000-8000-000000000005';
  get diagnostics inserted_count = row_count;
  if inserted_count<>1 then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring cost policy V4 is unavailable.';
  end if;
end
$candidate_scoring_policy_v5$;

reset search_path;
reset role;
commit;
