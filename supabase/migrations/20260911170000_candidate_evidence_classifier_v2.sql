-- A5-18: criterion evidence classifier v2. A relocation or remote clause is a
-- separate `relocation` evidence kind: Search location can confirm a boundary
-- but never refute that alternative, so a positive relocation criterion is
-- matched or unknown and never missed. New Runs pin v2; pinned v1 rows keep
-- their classification. Inactive scorer prompt v4 and cost policy v4 carry the
-- matching guidance. Nothing here contacts a provider or activates a row.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260911170000','20260908022000',null);

-- The v1 kinds keep their alphabetical ranks; relocation is appended, so every
-- pinned v1 kind list stays canonical.
create or replace function private.strategy_criterion_evidence_kinds_valid(
  p_kinds text[]
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.cardinality(p_kinds) between 1 and 10
    and not exists (
      select 1
      from pg_catalog.unnest(p_kinds) with ordinality kind_row(kind,position)
      left join pg_catalog.unnest(array[
        'company_size','company_status','education','industry','location',
        'prose','seniority','tenure','title','relocation'
      ]::text[]) with ordinality known(kind,rank)
        on known.kind=kind_row.kind
      left join pg_catalog.unnest(p_kinds)
        with ordinality previous_row(kind,position)
        on previous_row.position=kind_row.position-1
      left join pg_catalog.unnest(array[
        'company_size','company_status','education','industry','location',
        'prose','seniority','tenure','title','relocation'
      ]::text[]) with ordinality previous_known(kind,rank)
        on previous_known.kind=previous_row.kind
      where known.rank is null
        or (previous_row.position is not null
          and (previous_known.rank is null or previous_known.rank>=known.rank))
    ),
    false
  )
$function$;

alter table app.strategy_criterion_evidence_profiles
  drop constraint strategy_criterion_evidence_profiles_classification_check,
  add constraint strategy_criterion_evidence_profiles_classification_check check (
    (
      (classifier_version = 'strategy-criterion-evidence-v1'
        and not ('relocation' = any(evidence_kinds)))
      or classifier_version = 'strategy-criterion-evidence-v2'
    )
    and private.strategy_criterion_evidence_kinds_valid(evidence_kinds)
    and resolvable_on_search = not ('prose' = any(evidence_kinds))
  );

-- Exact mirror of classifyStrategyCriterionEvidence(criterion, v2) in
-- packages/domain. Rows one to nine are the unchanged v1 keyword table.
create function private.classify_strategy_criterion_evidence_v2(
  p_label text,
  p_description text
)
returns table(evidence_kinds text[], resolvable_on_search boolean)
language sql
immutable
parallel safe
set search_path = ''
as $function$
  with normalized as (
    select ' '||pg_catalog.btrim(pg_catalog.regexp_replace(
      pg_catalog.translate(
        p_label||' '||p_description,
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'
      ),
      '[^a-z0-9]+',' ','g'
    ))||' ' as text_value
  ), keyword_table(kind_rank,kind,keywords) as (values
    (1,'company_size',array[
      'big tech','company size','early stage','employees',
      'enterprise','headcount','large company','scale up','scaleup',
      'seed stage','series a','series b','small companies',
      'small company','start up','startup','startups'
    ]::text[]),
    (2,'company_status',array[
      'acquired','acquisition','bankrupt','bankruptcy','defunct',
      'laid off','layoff','layoffs','shut down','shutdown'
    ]::text[]),
    (3,'education',array[
      'bachelor','bachelors','bootcamp','college','degree','degrees',
      'doctorate','education','graduate','master','masters','phd',
      'school','university'
    ]::text[]),
    (4,'industry',array[
      'industries','industry','sector','vertical'
    ]::text[]),
    (5,'location',array[
      'based in','city','commute','country','hybrid','live in',
      'lives','located','location','metro','metropolitan','nyc',
      'on site','onsite','region','relocate','relocating',
      'relocation','remote','time zone','timezone'
    ]::text[]),
    (6,'prose',array[
      'agency','ai','ambiguity','autonomous','autonomy','aws',
      'azure','build','building','builds','built','code',
      'code review','coding','collaborate','collaborates',
      'collaboration','collaborative','communicates','communication',
      'consulting','customer','customers','decisions','deliver',
      'delivered','delivers','delivery','distributed systems',
      'end to end','experience with','expert','expertise','familiar',
      'familiarity','gcp','golang','hands on','impact','independent',
      'independently','infrastructure','java','javascript',
      'judgement','judgment','knowledge','kubernetes','launch',
      'launched','leadership','machine learning','mentor',
      'mentoring','mentors','mentorship','ml','own','owned','owner',
      'ownership','owning','owns','performance','problem solving',
      'product sense','production','proficiency','proficient',
      'python','quality','react','reliability','responsibilities',
      'responsibility','responsible','rust','scalable','scale',
      'scaling','ship','shipped','ships','skill','skills','sql',
      'stack','system design','systems design','technologies',
      'technology','typescript'
    ]::text[]),
    (7,'seniority',array[
      'entry level','junior','lead','mid level','principal','senior',
      'seniority','staff'
    ]::text[]),
    (8,'tenure',array[
      'job hopper','job hopping','months at','recently joined',
      'recently left','recently started','stayed','tenure','time at',
      'years at'
    ]::text[]),
    (9,'title',array[
      'architect','ceo','cfo','chief','co founder','cofounder','coo',
      'cto','developer','developers','director','directors',
      'engineer','engineering manager','engineers','executive',
      'founder','founders','head of','ic','individual contributor',
      'job title','management','manager','managers','title','titles',
      'vice president','vp'
    ]::text[]),
    (10,'relocation',array[
      'relocate','relocating','relocation','remote','remotely',
      'willing to move'
    ]::text[])
  ), matched as (
    select coalesce(
      pg_catalog.array_agg(keyword_table.kind order by keyword_table.kind_rank),
      array[]::text[]
    ) as kinds
    from keyword_table
    cross join normalized
    where exists (
      select 1 from pg_catalog.unnest(keyword_table.keywords) keyword(value)
      where pg_catalog.strpos(normalized.text_value,' '||keyword.value||' ')>0
    )
  )
  select classified.kinds,not ('prose'=any(classified.kinds))
  from (
    select case when pg_catalog.cardinality(matched.kinds)=0
      then array['prose']::text[] else matched.kinds end as kinds
    from matched
  ) classified
$function$;

-- New Runs pin classifier v2 in their creating transaction. Earlier pinned
-- rows are immutable and keep v1.
create or replace function private.pin_strategy_criterion_evidence_profiles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  )
  select new.id,criterion_row.strategy_version_id,criterion_row.id,
    criterion_row.criterion_key,'strategy-criterion-evidence-v2',
    classified.evidence_kinds,classified.resolvable_on_search
  from app.strategy_criteria criterion_row
  cross join lateral private.classify_strategy_criterion_evidence_v2(
    criterion_row.label,criterion_row.description
  ) classified
  where criterion_row.strategy_version_id=new.strategy_version_id
    and criterion_row.effect in ('positive','penalty');
  return null;
end
$function$;

-- Policy v2 also refuses a missed verdict on a positive criterion whose pinned
-- evidence kinds include relocation. A v1-pinned manifest never carries that
-- kind, so earlier Runs validate exactly as before.
create or replace function private.sourcing_candidate_evaluation_v2_validation(
  p_attempt_id uuid,
  p_output jsonb
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  base_outcome text;
  manifest jsonb;
begin
  base_outcome:=private.sourcing_candidate_evaluation_v1_validation(
    p_attempt_id,p_output
  );
  if base_outcome<>'valid' then return base_outcome; end if;
  select run_row.input_manifest_json into manifest
  from app.sourcing_evaluation_attempts attempt_row
  join app.ai_runs run_row on run_row.id=attempt_row.ai_run_id
  where attempt_row.id=p_attempt_id;
  if manifest#>>'{evaluationInput,schemaVersion}'<>'2' then
    return 'invalid_schema';
  end if;
  if exists(
    select 1
    from pg_catalog.jsonb_array_elements(
      manifest#>'{evaluationInput,criteria}'
    ) criterion(value)
    join pg_catalog.jsonb_array_elements(p_output->'assessments')
      assessment(value)
      on assessment.value->>'criterionId'=criterion.value->>'id'
    where (criterion.value->'resolvableOnThisScope'='false'::jsonb
        and assessment.value->>'outcome'<>'unknown')
      or (criterion.value->>'effect'='positive'
        and criterion.value->'evidenceKinds' ? 'relocation'
        and assessment.value->>'outcome'='missed')
  ) then return 'invalid_evidence'; end if;
  return 'valid';
exception when others then
  return 'invalid_schema';
end
$function$;

-- Scorer prompt v4: the reviewed v3 template plus the relocation clause rule.
-- Same model and strict output schema; seeded inactive.
do $candidate_scoring_prompt_v4$
declare
  prompt_id constant uuid := 'a5080000-0000-4000-8000-000000000004';
  previous_template_hash constant text :=
    '8cb2a4591f4de92785471e6008d28a121ee38440c3111903d6e463fb7f2d465e';
  expected_prompt_hash constant text :=
    '1acb6335e7f703f0a8bcb057b6765b79651aaa04265f719ad62fae8d7e242658';
  schema_hash_value constant text :=
    '182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7';
  previous app.ai_prompt_versions%rowtype;
  expected_prompt text;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions prompt_row
  where prompt_row.id='a5080000-0000-4000-8000-000000000003'::uuid
    and prompt_row.capability='candidate_scoring'
    and prompt_row.version_number=3
    and prompt_row.provider='openai'
    and prompt_row.model_default='gpt-5.6-terra'
    and prompt_row.schema_hash=schema_hash_value
    and private.strategy_sha256(prompt_row.prompt_template)
      =previous_template_hash;
  if previous.id is null then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring V3 prompt is unavailable.';
  end if;
  expected_prompt:=previous.prompt_template||$v4_amendment$

## Relocation clause amendment (v4)
A criterion whose evidenceKinds include relocation also accepts an alternative, such as willingness to relocate or remote work, that the supplied evidence scope does not show. For a positive relocation criterion, match it from basic_profile.location_raw, location_city, location_region or location_country only when the stated location is inside the criterion's boundary. Otherwise its outcome MUST be unknown, never missed: cite the unavailable basic_profile.summary field (or another field whose availability is not present) with a null valueJson, and explain that the alternative cannot be established from this evidence. A location outside the boundary is not evidence against relocation or remote work.$v4_amendment$;
  if private.strategy_sha256(expected_prompt) is distinct from expected_prompt_hash then
    raise exception using errcode='23514',
      message='Candidate-scoring V4 prompt hash changed.';
  end if;
  if exists(
    select 1 from app.ai_prompt_versions prompt_row
    where prompt_row.id=prompt_id
      or (prompt_row.capability='candidate_scoring'
        and prompt_row.version_number=4)
  ) then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring V4 prompt identity is already in use.';
  end if;
  insert into app.ai_prompt_versions(
    id,capability,version_number,provider,model_default,prompt_template,
    output_schema_json,schema_hash
  ) values (
    prompt_id,'candidate_scoring',4,previous.provider,previous.model_default,
    expected_prompt,previous.output_schema_json,previous.schema_hash
  );
end
$candidate_scoring_prompt_v4$;

-- Cost policy v4 pins prompt v4 with scoring policy 2 and snapshot/input
-- schema 2. Model, schema, bounds and rates are the v3 row's.
do $candidate_scoring_policy_v4$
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
  select 'openai-gpt-5.6-terra-2026-09-11-v4',4,prompt_row.id,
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
  where policy.id='openai-gpt-5.6-terra-2026-09-11-v3'
    and policy.version_number=3
    and policy.scoring_policy_version=2
    and policy.profile_schema_version=2
    and policy.input_schema_version=2
    and prompt_row.id='a5080000-0000-4000-8000-000000000004';
  get diagnostics inserted_count = row_count;
  if inserted_count<>1 then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring cost policy V3 is unavailable.';
  end if;
end
$candidate_scoring_policy_v4$;

revoke all privileges on function
  private.strategy_criterion_evidence_kinds_valid(text[]),
  private.classify_strategy_criterion_evidence_v2(text,text),
  private.pin_strategy_criterion_evidence_profiles(),
  private.sourcing_candidate_evaluation_v2_validation(uuid,jsonb)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

comment on function private.classify_strategy_criterion_evidence_v2(text,text) is
  'SQL mirror of the domain criterion evidence classifier strategy-criterion-evidence-v2.';
comment on function private.pin_strategy_criterion_evidence_profiles() is
  'Pins classifier strategy-criterion-evidence-v2 profiles for every scoreable criterion of a new Run.';

reset search_path;
reset role;
commit;
