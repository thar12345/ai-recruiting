-- A5-17: criterion evidence profiles pinned per Run, derived tenure evidence
-- and Candidate scoring policy v2, with the inactive scorer prompt v3 and cost
-- policy v3. Evaluations under earlier policies keep policy v1 unchanged.
-- Nothing here contacts a provider or activates a prompt or policy.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260911131000','20260908022000',null);

-- A sorted, unique, non-empty subset of the closed evidence kinds, in the
-- domain classifier's order rather than any collation's.
create function private.strategy_criterion_evidence_kinds_valid(p_kinds text[])
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.cardinality(p_kinds) between 1 and 9
    and not exists (
      select 1
      from pg_catalog.unnest(p_kinds) with ordinality kind_row(kind,position)
      left join pg_catalog.unnest(array[
        'company_size','company_status','education','industry','location',
        'prose','seniority','tenure','title'
      ]::text[]) with ordinality known(kind,rank)
        on known.kind=kind_row.kind
      left join pg_catalog.unnest(p_kinds)
        with ordinality previous_row(kind,position)
        on previous_row.position=kind_row.position-1
      left join pg_catalog.unnest(array[
        'company_size','company_status','education','industry','location',
        'prose','seniority','tenure','title'
      ]::text[]) with ordinality previous_known(kind,rank)
        on previous_known.kind=previous_row.kind
      where known.rank is null
        or (previous_row.position is not null
          and (previous_known.rank is null or previous_known.rank>=known.rank))
    ),
    false
  )
$function$;

create table app.strategy_criterion_evidence_profiles (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  strategy_version_id uuid not null,
  strategy_criterion_id uuid not null,
  criterion_key text not null,
  classifier_version text not null,
  evidence_kinds text[] not null,
  resolvable_on_search boolean not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_criterion_evidence_profiles_pkey primary key (id),
  constraint strategy_criterion_evidence_profiles_run_criterion_key unique (
    sourcing_run_id, strategy_criterion_id
  ),
  constraint strategy_criterion_evidence_profiles_run_key_key unique (
    sourcing_run_id, criterion_key
  ),
  constraint strategy_criterion_evidence_profiles_run_fkey foreign key (
    sourcing_run_id
  ) references app.sourcing_runs(id) on delete restrict,
  constraint strategy_criterion_evidence_profiles_criterion_fkey foreign key (
    strategy_criterion_id, strategy_version_id
  ) references app.strategy_criteria(id, strategy_version_id)
    on delete restrict,
  constraint strategy_criterion_evidence_profiles_classification_check check (
    classifier_version = 'strategy-criterion-evidence-v1'
    and private.strategy_criterion_evidence_kinds_valid(evidence_kinds)
    and resolvable_on_search = not ('prose' = any(evidence_kinds))
  )
);

create index strategy_criterion_evidence_profiles_criterion_idx
  on app.strategy_criterion_evidence_profiles(
    strategy_criterion_id, strategy_version_id
  );

comment on table app.strategy_criterion_evidence_profiles is
  'Immutable per-Run classification of which professional evidence can resolve each scoreable Strategy criterion.';

create trigger strategy_criterion_evidence_profiles_immutable
before update or delete on app.strategy_criterion_evidence_profiles
for each row execute function private.reject_immutable_product_row();

alter table app.strategy_criterion_evidence_profiles enable row level security;

-- Exact mirror of classifyStrategyCriterionEvidence in packages/domain. The
-- keyword rows are generated from strategyCriterionEvidenceKeywordsV1; the
-- scoring worker recomputes the classification and fails closed on drift.
create function private.classify_strategy_criterion_evidence(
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

-- Every Run pins the classification of its exact Strategy criteria at
-- creation, in the creating transaction, whichever command creates the Run.
create function private.pin_strategy_criterion_evidence_profiles()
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
    criterion_row.criterion_key,'strategy-criterion-evidence-v1',
    classified.evidence_kinds,classified.resolvable_on_search
  from app.strategy_criteria criterion_row
  cross join lateral private.classify_strategy_criterion_evidence(
    criterion_row.label,criterion_row.description
  ) classified
  where criterion_row.strategy_version_id=new.strategy_version_id
    and criterion_row.effect in ('positive','penalty');
  return null;
end
$function$;

create trigger sourcing_runs_pin_criterion_evidence
after insert on app.sourcing_runs
for each row execute function private.pin_strategy_criterion_evidence_profiles();

-- Partial-date arithmetic mirroring packages/domain partial-date-months.ts.
create function private.sourcing_partial_date_bounds(p_date jsonb)
returns table(earliest date, latest date)
language plpgsql
immutable
set search_path = ''
as $function$
declare
  precision_value text;
  text_value text;
  first_day date;
begin
  if pg_catalog.jsonb_typeof(p_date)<>'object'
    or pg_catalog.jsonb_typeof(p_date->'value')<>'string' then
    return;
  end if;
  precision_value:=p_date->>'precision';
  text_value:=p_date->>'value';
  if precision_value='year' and text_value~'^[1-9][0-9]{3}$' then
    earliest:=pg_catalog.make_date(text_value::integer,1,1);
    latest:=pg_catalog.make_date(text_value::integer,12,31);
  elsif precision_value='month'
    and text_value~'^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then
    first_day:=pg_catalog.make_date(
      pg_catalog.left(text_value,4)::integer,
      pg_catalog.substr(text_value,6,2)::integer,1
    );
    earliest:=first_day;
    latest:=(first_day+interval '1 month'-interval '1 day')::date;
  elsif precision_value='day'
    and text_value~'^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then
    begin
      earliest:=pg_catalog.make_date(
        pg_catalog.left(text_value,4)::integer,
        pg_catalog.substr(text_value,6,2)::integer,
        pg_catalog.substr(text_value,9,2)::integer
      );
    exception when others then
      return;
    end;
    latest:=earliest;
  else
    return;
  end if;
  return next;
end
$function$;

create function private.sourcing_whole_months_between(p_from date,p_to date)
returns integer
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select ((extract(year from p_to)-extract(year from p_from))*12
    +(extract(month from p_to)-extract(month from p_from))
    -case when extract(day from p_to)<extract(day from p_from)
      then 1 else 0 end)::integer
$function$;

create function private.sourcing_partial_date_month_span(
  p_start jsonb,
  p_as_of date
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
declare
  earliest_value date;
  latest_value date;
  maximum_months integer;
begin
  select bounds.earliest,bounds.latest into earliest_value,latest_value
  from private.sourcing_partial_date_bounds(p_start) bounds;
  if earliest_value is null or p_as_of is null then return null; end if;
  maximum_months:=private.sourcing_whole_months_between(earliest_value,p_as_of);
  if maximum_months<0 then return null; end if;
  return pg_catalog.jsonb_build_object(
    'maximumMonths',maximum_months,
    'minimumMonths',greatest(
      0,private.sourcing_whole_months_between(latest_value,p_as_of)
    )
  );
end
$function$;

-- Mirrors deriveSourcingTenureMonthSpans: the current role is the lowest
-- ordinal current employment with a start date; company tenure walks back
-- through same-named employments ending within three months of the running
-- start, and an employment with no end always joins.
create function private.sourcing_derived_tenure_evidence(
  p_profile jsonb,
  p_as_of date
)
returns table(field_id text, availability text, field_value jsonb)
language plpgsql
immutable
set search_path = ''
as $function$
declare
  anchor_value jsonb;
  anchor_ordinal integer;
  company_name_value text;
  current_span jsonb;
  company_span jsonb;
  chain_start jsonb;
  chain_earliest date;
  end_latest date;
  candidate_record record;
begin
  select employment.value,(employment.value->>'ordinal')::integer
  into anchor_value,anchor_ordinal
  from pg_catalog.jsonb_array_elements(
    case when pg_catalog.jsonb_typeof(p_profile->'currentEmployment')='array'
      then p_profile->'currentEmployment' else '[]'::jsonb end
  ) employment(value)
  cross join lateral private.sourcing_partial_date_bounds(
    employment.value#>'{startDate,value}'
  ) bounds
  where employment.value#>>'{startDate,availability}'='present'
  order by (employment.value->>'ordinal')::integer
  limit 1;

  if anchor_value is not null then
    current_span:=private.sourcing_partial_date_month_span(
      anchor_value#>'{startDate,value}',p_as_of
    );
    if anchor_value#>>'{companyName,availability}'='present'
      and pg_catalog.jsonb_typeof(anchor_value#>'{companyName,value}')='string'
    then
      company_name_value:=anchor_value#>>'{companyName,value}';
      chain_start:=anchor_value#>'{startDate,value}';
      select bounds.earliest into chain_earliest
      from private.sourcing_partial_date_bounds(chain_start) bounds;
      for candidate_record in
        select employment.value,bounds.earliest
        from (
          select entry.value,0 as scope_rank
          from pg_catalog.jsonb_array_elements(
            case when pg_catalog.jsonb_typeof(p_profile->'currentEmployment')='array'
              then p_profile->'currentEmployment' else '[]'::jsonb end
          ) entry(value)
          union all
          select entry.value,1 as scope_rank
          from pg_catalog.jsonb_array_elements(
            case when pg_catalog.jsonb_typeof(p_profile->'pastEmployment')='array'
              then p_profile->'pastEmployment' else '[]'::jsonb end
          ) entry(value)
        ) employment
        cross join lateral private.sourcing_partial_date_bounds(
          employment.value#>'{startDate,value}'
        ) bounds
        where employment.value#>>'{startDate,availability}'='present'
          and employment.value#>>'{companyName,availability}'='present'
          and pg_catalog.jsonb_typeof(
            employment.value#>'{companyName,value}'
          )='string'
          and employment.value#>>'{companyName,value}'=company_name_value
          and not (
            employment.scope_rank=0
            and (employment.value->>'ordinal')::integer=anchor_ordinal
          )
        order by bounds.earliest desc,employment.scope_rank,
          (employment.value->>'ordinal')::integer
      loop
        if candidate_record.earliest>=chain_earliest then continue; end if;
        end_latest:=null;
        if candidate_record.value#>>'{endDate,availability}'='present' then
          select bounds.latest into end_latest
          from private.sourcing_partial_date_bounds(
            candidate_record.value#>'{endDate,value}'
          ) bounds;
        end if;
        if end_latest is not null
          and private.sourcing_whole_months_between(end_latest,chain_earliest)>3
        then
          exit;
        end if;
        chain_start:=candidate_record.value#>'{startDate,value}';
        chain_earliest:=candidate_record.earliest;
      end loop;
      company_span:=private.sourcing_partial_date_month_span(
        chain_start,p_as_of
      );
    end if;
  end if;

  field_id:='basic_profile.derived_current_tenure_months';
  availability:=case when current_span is null then 'absent' else 'present' end;
  field_value:=current_span;
  return next;
  field_id:='basic_profile.derived_company_tenure_months';
  availability:=case when company_span is null then 'absent' else 'present' end;
  field_value:=company_span;
  return next;
end
$function$;

-- The Run-pinned evidence profile of one work item's criteria, scoped to its
-- snapshot, or null when any scoreable criterion was not pinned.
create function private.sourcing_scoring_criterion_evidence_json(
  p_work_item_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  scope_value text;
  scoreable_count integer;
  pinned_count integer;
  classifier_value text;
  criteria_value jsonb;
begin
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  select snapshot_row.evidence_scope into scope_value
  from app.person_profile_snapshots snapshot_row
  where snapshot_row.id=work_record.profile_snapshot_id
    and snapshot_row.person_id=work_record.person_id;
  if work_record.id is null or scope_value is null then return null; end if;
  select pg_catalog.count(*)::integer,
    pg_catalog.count(profile_row.id)::integer,
    pg_catalog.min(profile_row.classifier_version),
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'criterionId',criterion_row.criterion_key,
        'evidenceKinds',pg_catalog.to_jsonb(profile_row.evidence_kinds),
        'resolvableOnSearch',profile_row.resolvable_on_search,
        'resolvableOnThisScope',case when scope_value='search'
          then profile_row.resolvable_on_search else true end
      ) order by criterion_row.ordinal
    ) filter (where profile_row.id is not null),'[]'::jsonb)
  into scoreable_count,pinned_count,classifier_value,criteria_value
  from app.strategy_criteria criterion_row
  left join app.strategy_criterion_evidence_profiles profile_row
    on profile_row.sourcing_run_id=work_record.sourcing_run_id
    and profile_row.strategy_criterion_id=criterion_row.id
  where criterion_row.strategy_version_id=work_record.strategy_version_id
    and criterion_row.effect in ('positive','penalty');
  if scoreable_count=0 or pinned_count<>scoreable_count then return null; end if;
  return pg_catalog.jsonb_build_object(
    'classifierVersion',classifier_value,
    'evidenceScope',scope_value,
    'criteria',criteria_value
  );
end
$function$;

-- The exact policy-v2 rubric: the V1 criterion projection plus each
-- criterion's pinned evidence kinds and resolvability on this scope.
create function private.sourcing_scoring_criteria_v2_json(p_work_item_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  strategy_version_value uuid;
  evidence jsonb;
begin
  select work_row.strategy_version_id into strategy_version_value
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  evidence:=private.sourcing_scoring_criterion_evidence_json(p_work_item_id);
  if strategy_version_value is null or evidence is null then return null; end if;
  return (
    select pg_catalog.jsonb_agg(
      criterion.value||pg_catalog.jsonb_build_object(
        'evidenceKinds',profile.value->'evidenceKinds',
        'resolvableOnThisScope',profile.value->'resolvableOnThisScope'
      ) order by criterion.position
    )
    from pg_catalog.jsonb_array_elements(
      private.sourcing_scoring_criteria_json(strategy_version_value)
    ) with ordinality criterion(value,position)
    join pg_catalog.jsonb_array_elements(evidence->'criteria') profile(value)
      on profile.value->>'criterionId'=criterion.value->>'id'
  );
end
$function$;

alter table app.candidate_evaluations
  add column needs_enriched_evidence boolean,
  add column unresolvable_weight smallint,
  drop constraint candidate_evaluations_scoring_v1_check,
  add constraint candidate_evaluations_scoring_check check(
    sourcing_evaluation_attempt_id is null or (
      scoring_cost_policy_id is not null
      and thresholds_version=1
      and evidence_coverage between 0 and 1
      and has_limited_evidence is not null
      and all_positive_evidence_unknown is not null
      and manual_review_required=all_positive_evidence_unknown
      and (not all_positive_evidence_unknown or has_limited_evidence)
      and ranking_reason_criterion_ids is not null
      and pg_catalog.cardinality(ranking_reason_criterion_ids) between 1 and 20
      and pg_catalog.jsonb_typeof(ranking_reason_evidence_json)='array'
      and (
        (scoring_policy_version=1 and evaluation_schema_version=1
          and needs_enriched_evidence is null and unresolvable_weight is null)
        or (scoring_policy_version=2 and evaluation_schema_version=2
          and needs_enriched_evidence is not null
          and unresolvable_weight between 0 and 60
          and (tier<>1 or (score>=80 and evidence_coverage>=0.5))
          and (tier<>2 or (score>=50 and evidence_coverage>=0.35
            and not (score>=80 and evidence_coverage>=0.5)))
          and (tier<>3 or not (score>=50 and evidence_coverage>=0.35))
          and (not ((score>=80 and tier>1) or (score>=50 and tier>2))
            or needs_enriched_evidence)
          and (not needs_enriched_evidence or tier>1))
      )
    )
  );

alter table app.criterion_evaluations
  add column resolvable_on_scope boolean,
  add constraint criterion_evaluations_scope_check check(
    resolvable_on_scope is null or (
      effect is not null
      and (resolvable_on_scope or outcome='unknown')
    )
  );

-- Reads the snapshot schema the pinned policy supports (an older snapshot
-- version stays scorable), the Run's frozen as-of date and, for policy v2, the
-- Run-pinned criterion evidence profile.
create or replace function private.load_sourcing_candidate_evaluation_input(
  p_work_item_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  admission jsonb;
  work_record app.sourcing_evaluation_work_items%rowtype;
  snapshot_record app.person_profile_snapshots%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  policy_record app.sourcing_scoring_cost_policies%rowtype;
  as_of_date_value date;
  criterion_evidence_value jsonb;
begin
  admission:=private.load_sourcing_evaluation_work_admission(
    p_work_item_id,p_expected_generation,p_correlation_id
  );
  if admission->>'outcome'<>'ready' then return admission; end if;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  select prompt_row.* into prompt_record from app.ai_prompt_versions prompt_row
  where prompt_row.id=work_record.scoring_prompt_version_id;
  select policy_row.* into policy_record
  from app.sourcing_scoring_cost_policies policy_row
  where policy_row.id=work_record.scoring_cost_policy_id;
  if prompt_record.id is null or prompt_record.activated_at is null
    or prompt_record.retired_at is not null or policy_record.id is null
    or policy_record.activated_at is null or policy_record.retired_at is not null
    or prompt_record.schema_hash<>work_record.scoring_prompt_schema_hash
    or private.strategy_sha256(prompt_record.prompt_template)
      <>work_record.scoring_prompt_template_checksum then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','configuration_unavailable'
    );
  end if;
  select snapshot_row.* into snapshot_record
  from app.person_profile_snapshots snapshot_row
  where snapshot_row.id=work_record.profile_snapshot_id
    and snapshot_row.person_id=work_record.person_id;
  select detail_row.as_of_date_utc into as_of_date_value
  from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=work_record.sourcing_run_id;
  if policy_record.input_schema_version=2 then
    criterion_evidence_value:=
      private.sourcing_scoring_criterion_evidence_json(work_record.id);
  end if;
  if snapshot_record.id is null
    or snapshot_record.profile_schema_version>policy_record.profile_schema_version
    or as_of_date_value is null
    or policy_record.input_schema_version not in (1,2)
    or (policy_record.input_schema_version=2
      and criterion_evidence_value is null)
    or private.sourcing_scoring_criteria_json(work_record.strategy_version_id)
      ='[]'::jsonb then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_input'
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','workItemId',work_record.id,
    'workGeneration',work_record.work_generation,
    'profileSnapshotId',snapshot_record.id,
    'profileContentChecksum',snapshot_record.content_checksum,
    'strategyVersionId',work_record.strategy_version_id,
    'criteriaSchemaVersion',1,
    'asOfDateUtc',as_of_date_value,
    'criterionEvidence',criterion_evidence_value,
    'professionalEvidence',
      private.sourcing_professional_evidence(snapshot_record.profile_json),
    'criteria',
      private.sourcing_scoring_criteria_json(work_record.strategy_version_id),
    'prompt',pg_catalog.jsonb_build_object(
      'id',prompt_record.id,'template',prompt_record.prompt_template,
      'schema',prompt_record.output_schema_json,
      'schemaHash',prompt_record.schema_hash,
      'templateChecksum',work_record.scoring_prompt_template_checksum
    ),
    'policy',pg_catalog.jsonb_build_object(
      'id',policy_record.id,'provider',policy_record.provider,
      'model',policy_record.model,
      'scoringPolicyVersion',policy_record.scoring_policy_version,
      'thresholdsVersion',policy_record.thresholds_version,
      'profileSchemaVersion',policy_record.profile_schema_version,
      'inputSchemaVersion',policy_record.input_schema_version,
      'maximumCriteria',policy_record.maximum_criteria,
      'maximumInputUtf8Bytes',policy_record.maximum_input_utf8_bytes,
      'maximumInputTokens',policy_record.maximum_input_tokens,
      'maximumOutputTokens',policy_record.maximum_output_tokens,
      'requestTimeoutMilliseconds',policy_record.request_timeout_milliseconds,
      'storeResponses',policy_record.store_responses,
      'toolsEnabled',policy_record.tools_enabled,
      'sdkMaxRetries',policy_record.sdk_max_retries,
      'reservedCostMilliUsd',policy_record.reserved_cost_milli_usd_per_attempt
    )
  );
end
$function$;

-- Policy-v2 manifest backstop. Evidence resolves only against the
-- professional projection of the pinned snapshot plus the tenure spans
-- recomputed from its dates at the Run's frozen as-of date.
create function private.sourcing_scoring_manifest_v2_is_valid(
  p_manifest jsonb,
  p_work_item_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  snapshot_record app.person_profile_snapshots%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  evidence_record record;
  source_record record;
  evaluation_input jsonb;
  expected_criteria jsonb;
  professional_profile jsonb;
  as_of_date_value date;
  prompt_bytes integer;
  manifest_bytes integer;
  evaluation_input_bytes integer;
begin
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  select snapshot_row.* into snapshot_record
  from app.person_profile_snapshots snapshot_row
  where snapshot_row.id=work_record.profile_snapshot_id
    and snapshot_row.person_id=work_record.person_id;
  select prompt_row.* into prompt_record from app.ai_prompt_versions prompt_row
  where prompt_row.id=work_record.scoring_prompt_version_id;
  select detail_row.as_of_date_utc into as_of_date_value
  from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=work_record.sourcing_run_id;
  expected_criteria:=private.sourcing_scoring_criteria_v2_json(p_work_item_id);
  evaluation_input:=p_manifest->'evaluationInput';
  prompt_bytes:=pg_catalog.octet_length(pg_catalog.convert_to(
    prompt_record.prompt_template,'UTF8'
  ));
  manifest_bytes:=pg_catalog.octet_length(pg_catalog.convert_to(
    private.strategy_canonical_json(p_manifest),'UTF8'
  ))-pg_catalog.octet_length(pg_catalog.convert_to(
    private.strategy_canonical_json(evaluation_input),'UTF8'
  ));
  evaluation_input_bytes:=pg_catalog.octet_length(pg_catalog.convert_to(
    private.strategy_canonical_json(evaluation_input),'UTF8'
  ));
  if work_record.id is null or snapshot_record.id is null
    or prompt_record.id is null or as_of_date_value is null
    or expected_criteria is null
    or pg_catalog.jsonb_typeof(p_manifest)<>'object'
    or (select pg_catalog.array_agg(key order by key)
        from pg_catalog.jsonb_object_keys(p_manifest) key)
      is distinct from array[
        'criteriaSchemaVersion','evaluationInput','profileContentChecksum',
        'profileSnapshotId','schemaVersion','strategyVersionId'
      ]::text[]
    or p_manifest->>'schemaVersion'<>'1'
    or p_manifest->>'criteriaSchemaVersion'<>'1'
    or p_manifest->>'profileSnapshotId'<>work_record.profile_snapshot_id::text
    or p_manifest->>'profileContentChecksum'<>snapshot_record.content_checksum
    or p_manifest->>'strategyVersionId'<>work_record.strategy_version_id::text
    or pg_catalog.jsonb_typeof(p_manifest->'evaluationInput')<>'object'
    or (select pg_catalog.array_agg(key order by key)
        from pg_catalog.jsonb_object_keys(p_manifest->'evaluationInput') key)
      is distinct from array[
        'criteria','professionalEvidence','schemaVersion','truncation'
      ]::text[]
    or p_manifest#>>'{evaluationInput,schemaVersion}'<>'2'
    or p_manifest#>'{evaluationInput,criteria}' is distinct from expected_criteria
    or pg_catalog.jsonb_typeof(
      p_manifest#>'{evaluationInput,professionalEvidence}'
    )<>'array'
    or p_manifest#>>'{evaluationInput,truncation,completeEnvelopeMaximumUtf8Bytes}'
      <>'64000'
    or (p_manifest#>>'{evaluationInput,truncation,reservedPromptUtf8Bytes}')::integer
      <>prompt_bytes
    or (p_manifest#>>'{evaluationInput,truncation,reservedManifestUtf8Bytes}')::integer
      <>manifest_bytes
    or (p_manifest#>>'{evaluationInput,truncation,inputUtf8ByteMaximum}')::integer
      <>64000-prompt_bytes-manifest_bytes
    or evaluation_input_bytes>
      (p_manifest#>>'{evaluationInput,truncation,inputUtf8ByteMaximum}')::integer
    or prompt_bytes+pg_catalog.octet_length(pg_catalog.convert_to(
      private.strategy_canonical_json(p_manifest),'UTF8'
    ))>64000 then
    return false;
  end if;

  if (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(
      evaluation_input->'professionalEvidence'
    ))<>(select pg_catalog.count(distinct evidence.value->>'fieldId')
    from pg_catalog.jsonb_array_elements(
      evaluation_input->'professionalEvidence'
    ) evidence(value)
    ) then return false; end if;

  professional_profile:=private.sourcing_professional_evidence(
    snapshot_record.profile_json
  );
  for evidence_record in
    select evidence.value
    from pg_catalog.jsonb_array_elements(
      evaluation_input->'professionalEvidence'
    ) evidence(value)
  loop
    if pg_catalog.jsonb_typeof(evidence_record.value)<>'object'
      or (select pg_catalog.array_agg(key order by key)
          from pg_catalog.jsonb_object_keys(evidence_record.value) key)
        is distinct from array[
          'availability','fieldId','inputTruncated','sourceTruncated','valueJson'
        ]::text[] then return false; end if;
    select source.* into source_record
    from (
      select snapshot_field.field_id,snapshot_field.availability,
        snapshot_field.field_value,snapshot_field.truncation
      from private.sourcing_snapshot_field_rows(professional_profile)
        snapshot_field
      union all
      select derived.field_id,derived.availability,derived.field_value,
        null::jsonb
      from private.sourcing_derived_tenure_evidence(
        snapshot_record.profile_json,as_of_date_value
      ) derived
    ) source
    where source.field_id=evidence_record.value->>'fieldId';
    if source_record.field_id is null
      or evidence_record.value->>'availability'<>source_record.availability
      or (evidence_record.value->>'sourceTruncated')::boolean
        is distinct from (source_record.truncation is not null)
      or (
        source_record.availability<>'present' and (
          evidence_record.value->'valueJson'<>'null'::jsonb
          or (evidence_record.value->>'inputTruncated')::boolean
          or (evidence_record.value->>'sourceTruncated')::boolean
        )
      ) or (
        source_record.availability='present'
        and not (evidence_record.value->>'inputTruncated')::boolean
        and evidence_record.value->>'valueJson'<>
          private.strategy_canonical_json(source_record.field_value)
      ) or (
        source_record.availability='present'
        and (evidence_record.value->>'inputTruncated')::boolean
        and evidence_record.value->'valueJson'<>'null'::jsonb
        and not private.sourcing_scoring_truncated_value_matches(
          source_record.field_value,evidence_record.value->>'valueJson'
        )
      ) then return false; end if;
  end loop;
  return true;
exception when others then
  return false;
end
$function$;

create function private.sourcing_scoring_manifest_is_valid(
  p_manifest jsonb,
  p_work_item_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  input_schema_value integer;
begin
  select policy_row.input_schema_version into input_schema_value
  from app.sourcing_evaluation_work_items work_row
  join app.sourcing_scoring_cost_policies policy_row
    on policy_row.id=work_row.scoring_cost_policy_id
  where work_row.id=p_work_item_id;
  return case input_schema_value
    when 1 then private.sourcing_scoring_manifest_v1_is_valid(
      p_manifest,p_work_item_id
    )
    when 2 then private.sourcing_scoring_manifest_v2_is_valid(
      p_manifest,p_work_item_id
    )
    else false
  end;
end
$function$;

-- Policy v2 accepts everything policy v1 accepts except a supported finding on
-- a criterion the evidence scope cannot resolve, which must stay unknown.
create function private.sourcing_candidate_evaluation_v2_validation(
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
    where criterion.value->'resolvableOnThisScope'='false'::jsonb
      and assessment.value->>'outcome'<>'unknown'
  ) then return 'invalid_evidence'; end if;
  return 'valid';
exception when others then
  return 'invalid_schema';
end
$function$;

do $patch$
declare
  definition text;
  marker text := '  if not private.sourcing_scoring_manifest_v1_is_valid(';
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.claim_sourcing_candidate_evaluation(uuid,bigint,uuid,uuid,integer,jsonb,text,integer)'::regprocedure
  );
  if (pg_catalog.length(definition)-pg_catalog.length(
      pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'A5-17 scoring manifest claim marker mismatch';
  end if;
  execute pg_catalog.replace(
    definition,marker,'  if not private.sourcing_scoring_manifest_is_valid('
  );
end
$patch$;

-- The reviewed A5-08 settlement body, extended by an explicit policy-v2 branch.
-- Policy v1 arithmetic is unchanged. Policy v2 divides supported fit by the
-- resolvable positive weight, keeps coverage over every positive weight and
-- caps the score tier by coverage.
create or replace function private.settle_sourcing_candidate_evaluation_a508(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_usage jsonb,
  p_provider_response_id text,
  p_evaluation jsonb,
  p_error_code text,
  p_error_detail text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  attempt_record app.sourcing_evaluation_attempts%rowtype;
  work_record app.sourcing_evaluation_work_items%rowtype;
  policy_record app.sourcing_scoring_cost_policies%rowtype;
  validation_outcome text;
  final_outcome text;
  input_tokens integer;
  output_tokens integer;
  actual_micro bigint;
  actual_milli bigint;
  actual_currency_minor bigint;
  positive_weight numeric;
  resolvable_weight numeric;
  unresolvable_weight_value numeric;
  raw_score numeric;
  final_score numeric(8,4);
  coverage numeric(8,4);
  limited boolean;
  all_unknown boolean;
  score_tier smallint;
  tier_value smallint;
  needs_enriched boolean;
  policy_v2 boolean;
  manifest_value jsonb;
  evaluation_id_value uuid:=pg_catalog.gen_random_uuid();
  reason_criterion_ids text[];
  prior_projection_run_number integer;
  this_run_number integer;
  assessment_record record;
begin
  select attempt_row.* into attempt_record
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=p_attempt_id for update;
  if attempt_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  if attempt_record.claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','claim_lost');
  end if;
  if attempt_record.status in ('succeeded','failed') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'outcome',case when attempt_record.status='succeeded'
        then 'accepted' else 'failed' end,
      'attemptOutcome',attempt_record.outcome,
      'attemptId',attempt_record.id,
      'candidateEvaluationId',(select evaluation_row.id
        from app.candidate_evaluations evaluation_row
        where evaluation_row.sourcing_evaluation_attempt_id=attempt_record.id)
    );
  end if;
  if p_outcome not in (
      'succeeded','configuration_unavailable','insufficient_credit',
      'refusal','timeout','unknown','invalid_schema','invalid_evidence',
      'lifecycle_stopped','suppressed','retries_exhausted'
    ) or (p_error_code is not null
      and p_error_code!~'^[a-z0-9][a-z0-9_]{0,63}$')
    or (p_error_detail is not null and pg_catalog.length(p_error_detail)>2000)
    or (p_evaluation is not null and pg_catalog.octet_length(
      pg_catalog.convert_to(p_evaluation::text,'UTF8')
    )>262144) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_input');
  end if;
  if p_usage is null or pg_catalog.jsonb_typeof(p_usage)<>'object'
    or p_usage->>'measurementStatus' not in ('unknown','measured') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_input');
  end if;
  if p_usage->>'measurementStatus'='unknown' then
    if (select pg_catalog.array_agg(key order by key)
        from pg_catalog.jsonb_object_keys(p_usage) key)
      is distinct from array['measurementStatus']::text[] then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','invalid_input');
    end if;
  else
    begin
      if (select pg_catalog.array_agg(key order by key)
          from pg_catalog.jsonb_object_keys(p_usage) key)
        is distinct from array[
          'inputTokens','measurementStatus','outputTokens'
        ]::text[] then raise exception using errcode='22023'; end if;
      input_tokens:=(p_usage->>'inputTokens')::integer;
      output_tokens:=(p_usage->>'outputTokens')::integer;
      if input_tokens<0 or output_tokens<0 then
        raise exception using errcode='22023';
      end if;
    exception when others then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','invalid_input');
    end;
  end if;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=attempt_record.work_item_id for update;
  if work_record.work_generation<>attempt_record.work_generation
    or work_record.status<>'processing' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale');
  end if;
  select policy_row.* into policy_record
  from app.sourcing_scoring_cost_policies policy_row
  where policy_row.id=attempt_record.scoring_cost_policy_id;
  if p_outcome='succeeded' and (
      attempt_record.status<>'calling'
      or attempt_record.possible_dispatch_at is null
    ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_input'
    );
  end if;
  if p_usage->>'measurementStatus'='measured' and (
      input_tokens>policy_record.maximum_input_tokens
      or output_tokens>policy_record.maximum_output_tokens
    ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_input'
    );
  end if;
  policy_v2:=work_record.scoring_policy_version=2;
  validation_outcome:=case when p_outcome<>'succeeded' then p_outcome
    when policy_v2 then private.sourcing_candidate_evaluation_v2_validation(
      p_attempt_id,p_evaluation
    )
    else private.sourcing_candidate_evaluation_v1_validation(
      p_attempt_id,p_evaluation
    ) end;
  final_outcome:=case when validation_outcome='valid'
    then 'succeeded' else validation_outcome end;
  if p_usage->>'measurementStatus'='measured' then
    actual_micro:=input_tokens::bigint
        *policy_record.input_rate_micro_usd_per_token
      +output_tokens::bigint*policy_record.output_rate_micro_usd_per_token;
    actual_milli:=(actual_micro+999)/1000;
    actual_currency_minor:=(actual_micro+9999)/10000;
  end if;

  if attempt_record.possible_dispatch_at is null then
    perform private.fail_provider_effect(
      'provider_effect:openai',attempt_record.provider_effect_key,
      coalesce(p_error_code,final_outcome)
    );
  elsif final_outcome in ('timeout','unknown') then
    perform private.mark_provider_effect_ambiguous(
      'provider_effect:openai',attempt_record.provider_effect_key,
      final_outcome
    );
  else
    perform private.complete_provider_effect(
      'provider_effect:openai',attempt_record.provider_effect_key,
      p_provider_response_id,'candidate_scoring_attempt'
    );
  end if;

  update app.ai_runs run_row set
    status=case when final_outcome='succeeded' then 'succeeded'::app.work_status
      else 'failed'::app.work_status end,
    output_json=p_evaluation,
    output_schema_version=case when final_outcome in (
      'succeeded','invalid_evidence'
    ) then 1 else null end,
    error_code=case when final_outcome='succeeded' then null
      else coalesce(p_error_code,final_outcome) end,
    error_detail=case when final_outcome='succeeded' then null
      else p_error_detail end,
    input_token_count=input_tokens,output_token_count=output_tokens,
    total_token_count=case when input_tokens is null then null
      else input_tokens+output_tokens end,
    -- Generic ai_runs.cost_minor is USD cents; the dedicated attempt ledger
    -- above retains exact micro-USD and conservative integer milli-USD.
    cost_minor=actual_currency_minor,currency='USD',
    provider_response_id=p_provider_response_id,
    usage_measurement_status=p_usage->>'measurementStatus',
    cost_calculation_status=case when actual_micro is null
      then 'unknown' else 'calculated' end,
    completed_at=pg_catalog.transaction_timestamp()
  where run_row.id=attempt_record.ai_run_id;

  update app.sourcing_evaluation_attempts attempt_row set
    status=case when final_outcome='succeeded' then 'succeeded' else 'failed' end,
    outcome=final_outcome,
    possible_dispatch_at=case when attempt_record.possible_dispatch_at is null
      then null else attempt_record.possible_dispatch_at end,
    provider_response_id=p_provider_response_id,
    usage_measurement_status=p_usage->>'measurementStatus',
    input_token_count=input_tokens,output_token_count=output_tokens,
    total_token_count=case when input_tokens is null then null
      else input_tokens+output_tokens end,
    cost_calculation_status=case when actual_micro is null
      then 'unknown' else 'calculated' end,
    actual_cost_micro_usd=actual_micro,actual_cost_milli_usd=actual_milli,
    error_code=case when final_outcome='succeeded' then null
      else coalesce(p_error_code,final_outcome) end,
    error_detail=case when final_outcome='succeeded' then null
      else p_error_detail end,
    completed_at=pg_catalog.transaction_timestamp()
  where attempt_row.id=attempt_record.id;

  if final_outcome='succeeded' then
    select run_row.input_manifest_json into manifest_value
    from app.ai_runs run_row where run_row.id=attempt_record.ai_run_id;
    -- Policy v1 treats every positive criterion as resolvable, so its
    -- denominator is the total positive weight exactly as before.
    select pg_catalog.sum(criterion_row.weight),
      coalesce(pg_catalog.sum(criterion_row.weight) filter (
        where not policy_v2
          or scope_row.value->'resolvableOnThisScope'='true'::jsonb
      ),0),
      coalesce(pg_catalog.sum(criterion_row.weight) filter (
        where policy_v2
          and scope_row.value->'resolvableOnThisScope'='false'::jsonb
      ),0)
    into positive_weight,resolvable_weight,unresolvable_weight_value
    from app.strategy_criteria criterion_row
    left join pg_catalog.jsonb_array_elements(
      manifest_value#>'{evaluationInput,criteria}'
    ) scope_row(value)
      on scope_row.value->>'id'=criterion_row.criterion_key
    where criterion_row.strategy_version_id=work_record.strategy_version_id
      and criterion_row.effect='positive';
    select
      pg_catalog.sum(case when resolvable_weight=0 then 0
        when criterion_row.effect='positive'
          and assessment.value->>'outcome'='matched'
        then 100*criterion_row.weight
          *(assessment.value->>'fulfillment')::numeric/resolvable_weight
        when criterion_row.effect='penalty'
          and assessment.value->>'outcome'='matched'
        then -(case criterion_row.weight::integer
          when 1 then 10 when 2 then 25 else 50 end)
          *(assessment.value->>'severity')::numeric
        else 0 end),
      pg_catalog.round(pg_catalog.sum(case when criterion_row.effect='positive'
          and assessment.value->>'outcome'<>'unknown' then criterion_row.weight
          else 0 end)/positive_weight,4),
      pg_catalog.bool_or(criterion_row.effect='positive'
        and assessment.value->>'outcome'='unknown'),
      pg_catalog.bool_and(case when criterion_row.effect='positive'
        then assessment.value->>'outcome'='unknown' else true end)
    into raw_score,coverage,limited,all_unknown
    from pg_catalog.jsonb_array_elements(p_evaluation->'assessments')
      assessment(value)
    join app.strategy_criteria criterion_row
      on criterion_row.strategy_version_id=work_record.strategy_version_id
      and criterion_row.criterion_key=assessment.value->>'criterionId';
    final_score:=pg_catalog.round(
      greatest(0::numeric,least(100::numeric,raw_score)),4
    );
    score_tier:=case when final_score>=80 then 1
      when final_score>=50 then 2 else 3 end;
    if policy_v2 then
      tier_value:=case when score_tier=1 and coverage>=0.5 then 1
        when score_tier<=2 and coverage>=0.35 then 2 else 3 end;
      needs_enriched:=resolvable_weight=0 or tier_value>score_tier;
    else
      tier_value:=score_tier;
      needs_enriched:=null;
      unresolvable_weight_value:=null;
    end if;
    select pg_catalog.array_agg(criterion_id)
    into reason_criterion_ids
    from pg_catalog.jsonb_array_elements_text(
      p_evaluation#>'{reason,criterionIds}'
    ) criterion_id;
    insert into app.candidate_evaluations(
      id,sourcing_run_result_id,role_id,person_id,candidacy_id,
      strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,
      ranking_reason,thresholds_version,sourcing_evaluation_attempt_id,
      scoring_cost_policy_id,scoring_policy_version,
      evaluation_schema_version,evidence_coverage,has_limited_evidence,
      all_positive_evidence_unknown,manual_review_required,
      ranking_reason_criterion_ids,ranking_reason_evidence_json,
      needs_enriched_evidence,unresolvable_weight
    ) values (
      evaluation_id_value,work_record.sourcing_run_result_id,
      work_record.role_id,work_record.person_id,work_record.candidacy_id,
      work_record.strategy_version_id,work_record.profile_snapshot_id,
      attempt_record.ai_run_id,final_score,tier_value,
      p_evaluation#>>'{reason,text}',work_record.thresholds_version,
      attempt_record.id,work_record.scoring_cost_policy_id,
      work_record.scoring_policy_version,
      case when policy_v2 then 2 else 1 end,coverage,limited,all_unknown,
      all_unknown,reason_criterion_ids,p_evaluation#>'{reason,evidence}',
      needs_enriched,unresolvable_weight_value::smallint
    );
    for assessment_record in
      select assessment.value from pg_catalog.jsonb_array_elements(
        p_evaluation->'assessments'
      ) assessment(value)
    loop
      insert into app.criterion_evaluations(
        candidate_evaluation_id,strategy_criterion_id,strategy_version_id,
        outcome,score_contribution,explanation,evidence_json,effect,magnitude,
        fulfillment,severity,evidence_field_ids,resolvable_on_scope
      ) select evaluation_id_value,criterion_row.id,
        work_record.strategy_version_id,assessment_record.value->>'outcome',
        case when resolvable_weight=0 then 0
          when criterion_row.effect='positive'
            and assessment_record.value->>'outcome'='matched'
          then 100*criterion_row.weight
            *(assessment_record.value->>'fulfillment')::numeric
            /resolvable_weight
          when criterion_row.effect='penalty'
            and assessment_record.value->>'outcome'='matched'
          then -(case criterion_row.weight::integer
            when 1 then 10 when 2 then 25 else 50 end)
            *(assessment_record.value->>'severity')::numeric
          else 0 end,
        assessment_record.value->>'explanation',
        assessment_record.value->'evidence',criterion_row.effect,
        criterion_row.weight::smallint,
        (assessment_record.value->>'fulfillment')::numeric,
        (assessment_record.value->>'severity')::numeric,
        coalesce((select pg_catalog.array_agg(evidence.value->>'fieldId')
          from pg_catalog.jsonb_array_elements(
            assessment_record.value->'evidence'
          ) evidence(value)),array[]::text[]),
        case when policy_v2 then (
          select (scope_row.value->'resolvableOnThisScope')='true'::jsonb
          from pg_catalog.jsonb_array_elements(
            manifest_value#>'{evaluationInput,criteria}'
          ) scope_row(value)
          where scope_row.value->>'id'=criterion_row.criterion_key
        ) end
      from app.strategy_criteria criterion_row
      where criterion_row.strategy_version_id=work_record.strategy_version_id
        and criterion_row.criterion_key=
          assessment_record.value->>'criterionId';
    end loop;
    select run_row.run_number into this_run_number
    from app.sourcing_runs run_row where run_row.id=work_record.sourcing_run_id;
    select current_run.run_number into prior_projection_run_number
    from app.candidacies candidacy_row
    join app.candidate_evaluations current_evaluation
      on current_evaluation.id=candidacy_row.latest_evaluation_id
    join app.sourcing_run_results current_result
      on current_result.id=current_evaluation.sourcing_run_result_id
    join app.sourcing_runs current_run
      on current_run.id=current_result.sourcing_run_id
    where candidacy_row.id=work_record.candidacy_id;
    update app.candidacies candidacy_row set
      current_tier=tier_value,current_score=final_score,
      current_ranking_reason=p_evaluation#>>'{reason,text}',
      current_profile_snapshot_id=work_record.profile_snapshot_id,
      latest_evaluation_id=evaluation_id_value,
      lock_version=candidacy_row.lock_version+1,
      updated_at=pg_catalog.transaction_timestamp()
    where candidacy_row.id=work_record.candidacy_id
      and (prior_projection_run_number is null
        or prior_projection_run_number<=this_run_number);
    update app.sourcing_evaluation_work_items work_row set
      status='succeeded',accepted_evaluation_id=evaluation_id_value,
      failure_code=null,completed_at=pg_catalog.transaction_timestamp(),
      updated_at=pg_catalog.transaction_timestamp(),
      lock_version=work_row.lock_version+1
    where work_row.id=work_record.id;
  else
    update app.sourcing_evaluation_work_items work_row set
      status='failed',accepted_evaluation_id=null,
      failure_code=final_outcome,
      completed_at=pg_catalog.transaction_timestamp(),
      updated_at=pg_catalog.transaction_timestamp(),
      lock_version=work_row.lock_version+1
    where work_row.id=work_record.id;
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'outcome',case when final_outcome='succeeded' then 'accepted' else 'failed' end,
    'attemptOutcome',final_outcome,'attemptId',attempt_record.id,
    'candidateEvaluationId',case when final_outcome='succeeded'
      then evaluation_id_value else null end
  );
end
$function$;

-- Scorer prompt v3: the reviewed v2 template plus the evidence-scope rules.
-- Same model and strict output schema; seeded inactive.
do $candidate_scoring_prompt_v3$
declare
  prompt_id constant uuid := 'a5080000-0000-4000-8000-000000000003';
  previous_template_hash constant text :=
    'a2a665159924499e5de53b65d9ed5458b30533f41991bb1253e90bfd167142d4';
  expected_prompt_hash constant text :=
    '8cb2a4591f4de92785471e6008d28a121ee38440c3111903d6e463fb7f2d465e';
  schema_hash_value constant text :=
    '182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7';
  unknown_marker constant text :=
    'Prefer the missing summary, skills or employment description field that would establish the criterion.';
  unknown_replacement constant text :=
    'Prefer the missing summary, skills or employment description field that would establish the criterion; when a criterion''s resolvableOnThisScope is false, cite that unavailable field.';
  previous app.ai_prompt_versions%rowtype;
  expected_prompt text;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions prompt_row
  where prompt_row.id='a5080000-0000-4000-8000-000000000002'::uuid
    and prompt_row.capability='candidate_scoring'
    and prompt_row.version_number=2
    and prompt_row.provider='openai'
    and prompt_row.model_default='gpt-5.6-terra'
    and prompt_row.schema_hash=schema_hash_value
    and private.strategy_sha256(prompt_row.prompt_template)
      =previous_template_hash;
  if previous.id is null then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring V2 prompt is unavailable.';
  end if;
  if (pg_catalog.length(previous.prompt_template)-pg_catalog.length(
      pg_catalog.replace(previous.prompt_template,unknown_marker,'')))
    <>pg_catalog.length(unknown_marker) then
    raise exception using errcode='23514',
      message='The Candidate-scoring V2 unknown-evidence sentence changed.';
  end if;
  expected_prompt:=pg_catalog.replace(
    previous.prompt_template,unknown_marker,unknown_replacement
  )||$v3_amendment$

## Evidence scope amendment (v3)
Each criterion carries evidenceKinds and resolvableOnThisScope, pinned for the Run. When resolvableOnThisScope is false, the supplied evidence scope cannot establish that criterion: its outcome MUST be unknown, citing the unavailable summary, skills or employment description field, even when a title or employer looks suggestive. Only a criterion whose resolvableOnThisScope is true may be matched or missed.

For resolvable criteria, use the structured professional fields that actually state the fact:
- Location: basic_profile.location_raw, location_city, location_region and location_country. Never look for location in basic_profile.summary.
- Seniority, level and individual-contributor scope: employment titles, basic_profile.normalized_title and each employment's seniority_level and function_category.
- Tenure and timing: employment start_date and end_date, years_at_company_raw, basic_profile.derived_current_tenure_months and basic_profile.derived_company_tenure_months. A derived value gives minimumMonths and maximumMonths at the Run's as-of date; when they differ the dates are imprecise, so do not claim a boundary the range does not settle.
- Company size and status: employment company_headcount, company_headcount_range and company_status.

Judge founder, executive and people-management penalties from current and past titles, basic_profile.normalized_title, seniority_level and company headcount. A founder, chief or head-of title at a very small company is title evidence, not proof of hands-on individual work.

A structured or derived field is evidence only for what it states. Do not infer skills, ownership, impact or achievements from titles, dates, employers or headcount.$v3_amendment$;
  if private.strategy_sha256(expected_prompt) is distinct from expected_prompt_hash then
    raise exception using errcode='23514',
      message='Candidate-scoring V3 prompt hash changed.';
  end if;
  if exists(
    select 1 from app.ai_prompt_versions prompt_row
    where prompt_row.id=prompt_id
      or (prompt_row.capability='candidate_scoring'
        and prompt_row.version_number=3)
  ) then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring V3 prompt identity is already in use.';
  end if;
  insert into app.ai_prompt_versions(
    id,capability,version_number,provider,model_default,prompt_template,
    output_schema_json,schema_hash
  ) values (
    prompt_id,'candidate_scoring',3,previous.provider,previous.model_default,
    expected_prompt,previous.output_schema_json,previous.schema_hash
  );
end
$candidate_scoring_prompt_v3$;

-- Cost policy v3 pins prompt v3, scoring policy 2, snapshot schema 2 and
-- evaluation input schema 2. Model, schema, bounds and rates are the v2 row's.
do $candidate_scoring_policy_v3$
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
  select 'openai-gpt-5.6-terra-2026-09-11-v3',3,prompt_row.id,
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
  where policy.id='openai-gpt-5.6-terra-2026-09-10-v2'
    and policy.version_number=2
    and policy.scoring_policy_version=1
    and policy.profile_schema_version=1
    and prompt_row.id='a5080000-0000-4000-8000-000000000003';
  get diagnostics inserted_count = row_count;
  if inserted_count<>1 then
    raise exception using errcode='23514',
      message='The reviewed Candidate-scoring cost policy V2 is unavailable.';
  end if;
end
$candidate_scoring_policy_v3$;

revoke all privileges on table app.strategy_criterion_evidence_profiles
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

grant select on table app.strategy_criterion_evidence_profiles
to provena_backup;

create policy strategy_criterion_evidence_profiles_backup_select
on app.strategy_criterion_evidence_profiles as permissive for select
to provena_backup using (true);

revoke all privileges on function
  private.strategy_criterion_evidence_kinds_valid(text[]),
  private.classify_strategy_criterion_evidence(text,text),
  private.pin_strategy_criterion_evidence_profiles(),
  private.sourcing_partial_date_bounds(jsonb),
  private.sourcing_whole_months_between(date,date),
  private.sourcing_partial_date_month_span(jsonb,date),
  private.sourcing_derived_tenure_evidence(jsonb,date),
  private.sourcing_scoring_criterion_evidence_json(uuid),
  private.sourcing_scoring_criteria_v2_json(uuid),
  private.sourcing_scoring_manifest_v2_is_valid(jsonb,uuid),
  private.sourcing_scoring_manifest_is_valid(jsonb,uuid),
  private.sourcing_candidate_evaluation_v2_validation(uuid,jsonb)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

comment on function private.classify_strategy_criterion_evidence(text,text) is
  'SQL mirror of the domain criterion evidence classifier strategy-criterion-evidence-v1.';
comment on function private.sourcing_derived_tenure_evidence(jsonb,date) is
  'SQL mirror of deriveSourcingTenureMonthSpans: derived tenure evidence at a frozen as-of date.';

reset search_path;
reset role;
commit;
