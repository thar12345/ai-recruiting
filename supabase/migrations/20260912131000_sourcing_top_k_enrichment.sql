-- A5-21: Stage-2 Person Enrich for the top-K Stage-1-ranked results of a
-- completed Crust Run, an optional GitHub follow-up for thin engineering
-- profiles, and one Member-requested enrichment per result with a single
-- replacement. Admission commits `calling` before HTTP; a possibly dispatched
-- call becomes terminal unknown and is never re-sent. Nothing here calls a
-- provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260912131000','20260908022000',null);

create table app.sourcing_enrichment_policies (
  id text primary key,
  version_number integer not null,
  schema_version integer not null default 1,
  top_k integer not null,
  profile_milli_credits_per_call bigint not null,
  dev_platform_milli_credits_per_call bigint not null,
  maximum_attempts_per_profile smallint not null,
  github_enrich_maximum_per_run integer not null,
  calls_per_chunk integer not null,
  rate_limit_rpm integer not null,
  thin_description_maximum_code_points integer not null,
  engineering_classifier_version text not null,
  ranking_version text not null,
  policy_checksum text not null,
  activated_at timestamptz,
  retired_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_enrichment_policies_version_key unique(version_number),
  constraint sourcing_enrichment_policies_values_check check((
    id ~ '^sourcing-enrichment-[0-9]{4}-[0-9]{2}-[0-9]{2}-v[1-9][0-9]{0,3}$'
    and version_number between 1 and 9999
    and schema_version=1
    and top_k between 1 and 500
    and profile_milli_credits_per_call between 1 and 10000
    and dev_platform_milli_credits_per_call between 1 and 10000
    and maximum_attempts_per_profile between 1 and 2
    and github_enrich_maximum_per_run between 0 and 500
    and calls_per_chunk between 1 and 50
    and rate_limit_rpm between 1 and 60
    and thin_description_maximum_code_points between 1 and 10000
    and engineering_classifier_version='role-engineering-classifier-v1'
    and ranking_version='sourcing-enrichment-rank-v1'
    and policy_checksum ~ '^[0-9a-f]{64}$'
    and (retired_at is null or (activated_at is not null and retired_at>=activated_at))) is true)
);
-- Every policy row has schema version 1, so this admits one active row.
create unique index sourcing_enrichment_policies_one_active_idx
  on app.sourcing_enrichment_policies(schema_version)
  where activated_at is not null and retired_at is null;

-- The reviewed content in canonical form; the TypeScript policy constant
-- hashes the same keys, so either side changing is a checksum mismatch.
create function private.sourcing_enrichment_policy_checksum(
  p_id text,p_version_number integer,p_top_k integer,
  p_profile_milli_credits bigint,p_dev_platform_milli_credits bigint,
  p_maximum_attempts smallint,p_github_maximum integer,p_calls_per_chunk integer,
  p_rate_limit_rpm integer,p_thin_maximum integer,p_engineering_version text,
  p_ranking_version text
)
returns text language sql stable set search_path='' as $function$
  select private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'callsPerChunk',p_calls_per_chunk,
      'devPlatformMilliCreditsPerCall',p_dev_platform_milli_credits,
      'engineeringClassifierVersion',p_engineering_version,
      'githubEnrichMaximumPerRun',p_github_maximum,
      'id',p_id,
      'maximumAttemptsPerProfile',p_maximum_attempts,
      'profileMilliCreditsPerCall',p_profile_milli_credits,
      'rankingVersion',p_ranking_version,
      'rateLimitRpm',p_rate_limit_rpm,
      'thinDescriptionMaximumCodePoints',p_thin_maximum,
      'topK',p_top_k,
      'versionNumber',p_version_number)))
$function$;

create function private.protect_sourcing_enrichment_policy()
returns trigger language plpgsql set search_path='' as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Sourcing enrichment policies cannot be deleted.';
  end if;
  if tg_op='INSERT' then
    if new.policy_checksum is distinct from private.sourcing_enrichment_policy_checksum(
        new.id,new.version_number,new.top_k,new.profile_milli_credits_per_call,
        new.dev_platform_milli_credits_per_call,new.maximum_attempts_per_profile,
        new.github_enrich_maximum_per_run,new.calls_per_chunk,new.rate_limit_rpm,
        new.thin_description_maximum_code_points,new.engineering_classifier_version,
        new.ranking_version) then
      raise exception using errcode='23514',
        message='Sourcing enrichment policy checksum mismatch.';
    end if;
    return new;
  end if;
  if (pg_catalog.to_jsonb(new)-'activated_at'-'retired_at')
      is distinct from (pg_catalog.to_jsonb(old)-'activated_at'-'retired_at')
    or (old.activated_at is not null
      and new.activated_at is distinct from old.activated_at)
    or (old.retired_at is not null
      and new.retired_at is distinct from old.retired_at)
    or (old.activated_at is null and new.retired_at is not null) then
    raise exception using errcode='55000',
      message='Sourcing enrichment policy content and lifecycle are immutable.';
  end if;
  return new;
end
$function$;

create trigger sourcing_enrichment_policies_immutable
before insert or update or delete on app.sourcing_enrichment_policies
for each row execute function private.protect_sourcing_enrichment_policy();

-- Seeded active: the Person Enrich and GitHub gates stay off in every
-- environment, so an active policy spends nothing on its own.
insert into app.sourcing_enrichment_policies(
  id,version_number,top_k,profile_milli_credits_per_call,
  dev_platform_milli_credits_per_call,maximum_attempts_per_profile,
  github_enrich_maximum_per_run,calls_per_chunk,rate_limit_rpm,
  thin_description_maximum_code_points,engineering_classifier_version,
  ranking_version,policy_checksum,activated_at
) values (
  'sourcing-enrichment-2026-09-12-v1',1,60,1000,2000,2,30,15,15,200,
  'role-engineering-classifier-v1','sourcing-enrichment-rank-v1',
  private.sourcing_enrichment_policy_checksum(
    'sourcing-enrichment-2026-09-12-v1',1,60,1000,2000,2::smallint,30,15,15,200,
    'role-engineering-classifier-v1','sourcing-enrichment-rank-v1'),
  pg_catalog.transaction_timestamp()
);

-- Runs that predate enrichment keep a zero ceiling and are never enriched
-- automatically; new Runs pin sixty profile calls plus thirty GitHub calls.
alter table app.sourcing_run_jobs
  add column enrichment_maximum_milli_credits bigint not null default 0,
  add constraint sourcing_run_jobs_enrichment_ceiling_check
    check(enrichment_maximum_milli_credits between 0 and 1000000);
alter table app.sourcing_run_jobs
  alter column enrichment_maximum_milli_credits set default 120000;

do $patch$
declare definition text; marker text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.protect_sourcing_run_job()'::regprocedure);
  foreach marker in array array['new.stage_2_scoring_maximum_milli_usd,',
    'old.stage_2_scoring_maximum_milli_usd,'] loop
    if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'A5-21 enrichment ceiling pin marker mismatch';
    end if;
    definition:=pg_catalog.replace(definition,marker,
      marker||pg_catalog.left(marker,4)||'enrichment_maximum_milli_credits,');
  end loop;
  execute definition;
end
$patch$;

-- Enrichment attempts name their work item through work_id only, so Run Search
-- accounting, replacement and reconciliation never select them. Every earlier
-- owner rule is preserved verbatim and this kind is added beside them.
do $owner$
declare definition text;
begin
  select pg_catalog.pg_get_constraintdef(constraint_row.oid) into strict definition
  from pg_catalog.pg_constraint constraint_row
  where constraint_row.conrelid='app.sourcing_provider_attempts'::regclass
    and constraint_row.conname='sourcing_provider_attempts_owner_check';
  if pg_catalog.left(definition,7)<>'CHECK (' or pg_catalog.right(definition,1)<>')' then
    raise exception 'A5-21 attempt owner constraint shape changed';
  end if;
  execute 'alter table app.sourcing_provider_attempts'
    ||' drop constraint sourcing_provider_attempts_owner_check,'
    ||' add constraint sourcing_provider_attempts_owner_check check(('
    ||pg_catalog.substr(definition,8,pg_catalog.length(definition)-8)
    ||') or (work_kind=''enrichment'' and endpoint=''profile'''
    ||' and sourcing_run_id is null and import_row_id is null'
    ||' and strategy_pool_probe_id is null and request_cardinality=1'
    ||' and generation between 1 and 2 and attempt_number=generation'
    ||' and max_credits_milli between 1 and 10000))';
end
$owner$;

create table app.sourcing_enrichment_authorizations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  role_id uuid not null,
  sourcing_run_result_id uuid not null,
  person_id uuid not null,
  generation smallint not null,
  enrichment_policy_id text not null
    references app.sourcing_enrichment_policies(id) on delete restrict,
  enrichment_increment_milli_credits bigint not null,
  scoring_increment_milli_usd bigint not null,
  previous_completion_revision bigint not null,
  next_completion_revision bigint not null,
  authorized_by_member_id uuid not null
    references app.members(id) on delete restrict,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  outbox_event_id uuid not null,
  authorized_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_enrichment_authorizations_idempotency_key
    unique(authorized_by_member_id,idempotency_key),
  constraint sourcing_enrichment_authorizations_result_generation_key
    unique(sourcing_run_result_id,generation),
  constraint sourcing_enrichment_authorizations_values_check check((
    generation between 1 and 2
    and enrichment_increment_milli_credits between 1 and 20000
    and scoring_increment_milli_usd between 0 and 100000
    and previous_completion_revision>=1
    and next_completion_revision=previous_completion_revision+1) is true),
  constraint sourcing_enrichment_authorizations_run_fkey foreign key(
    sourcing_run_id,role_id
  ) references app.sourcing_runs(id,role_id) on delete restrict,
  constraint sourcing_enrichment_authorizations_result_fkey foreign key(
    sourcing_run_result_id,role_id,person_id
  ) references app.sourcing_run_results(id,role_id,person_id) on delete restrict,
  constraint sourcing_enrichment_authorizations_outbox_fkey foreign key(
    outbox_event_id
  ) references app.outbox_events(id) on delete restrict
);
create index sourcing_enrichment_authorizations_run_idx
  on app.sourcing_enrichment_authorizations(sourcing_run_id,authorized_at);

create trigger sourcing_enrichment_authorizations_immutable
before update or delete on app.sourcing_enrichment_authorizations
for each row execute function private.reject_immutable_product_row();

create table app.sourcing_enrichment_work_items (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  sourcing_run_result_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  person_id uuid not null,
  candidacy_id uuid not null,
  phase text not null,
  source text not null,
  selection_rank integer,
  enrichment_policy_id text not null
    references app.sourcing_enrichment_policies(id) on delete restrict,
  authorization_id uuid
    references app.sourcing_enrichment_authorizations(id) on delete restrict,
  generation smallint not null default 1,
  state text not null default 'pending',
  attempt_id uuid references app.sourcing_provider_attempts(id) on delete restrict,
  base_profile_snapshot_id uuid not null,
  enriched_profile_snapshot_id uuid,
  stage_2_state text not null default 'not_registered',
  stage_2_work_item_id uuid
    references app.sourcing_evaluation_work_items(id) on delete restrict,
  error_code text,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  constraint sourcing_enrichment_work_items_result_phase_key
    unique(sourcing_run_result_id,phase),
  constraint sourcing_enrichment_work_items_result_fkey foreign key(
    sourcing_run_result_id,role_id,person_id
  ) references app.sourcing_run_results(id,role_id,person_id) on delete restrict,
  constraint sourcing_enrichment_work_items_role_company_fkey foreign key(
    company_id,role_id
  ) references app.roles(company_id,id) on delete restrict,
  constraint sourcing_enrichment_work_items_base_snapshot_fkey foreign key(
    base_profile_snapshot_id,person_id
  ) references app.person_profile_snapshots(id,person_id) on delete restrict,
  constraint sourcing_enrichment_work_items_enriched_snapshot_fkey foreign key(
    enriched_profile_snapshot_id,person_id
  ) references app.person_profile_snapshots(id,person_id) on delete restrict,
  constraint sourcing_enrichment_work_items_values_check check((
    phase in ('profile','dev_platform')
    and source in ('automatic','manual')
    and (selection_rank is null or selection_rank between 1 and 500)
    and ((phase='profile' and source='automatic') = (selection_rank is not null))
    and (source='automatic' or authorization_id is not null)
    and generation between 1 and 2
    and (phase='profile' or generation=1)
    and stage_2_state in ('not_registered','registered','unavailable')
    and ((stage_2_state='registered') = (stage_2_work_item_id is not null))
    and (phase='profile' or stage_2_state='not_registered')
    and (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,79}$')
    and updated_at>=created_at
    and (completed_at is null or completed_at>=created_at)) is true),
  constraint sourcing_enrichment_work_items_state_check check((
    (state='pending' and attempt_id is null and completed_at is null
      and error_code is null and enriched_profile_snapshot_id is null) or
    (state='calling' and attempt_id is not null and completed_at is null
      and error_code is null and enriched_profile_snapshot_id is null) or
    (state='loaded' and attempt_id is not null and completed_at is not null
      and error_code is null and enriched_profile_snapshot_id is not null) or
    (state in ('not_found','redacted') and attempt_id is not null
      and completed_at is not null and error_code is null
      and enriched_profile_snapshot_id is null) or
    (state in ('identity_mismatch','unknown','failed') and completed_at is not null
      and error_code is not null and enriched_profile_snapshot_id is null) or
    (state in ('skipped_budget','skipped_suppressed','skipped_disabled','cancelled')
      and attempt_id is null and completed_at is not null
      and enriched_profile_snapshot_id is null)) is true)
);
create index sourcing_enrichment_work_items_run_state_idx
  on app.sourcing_enrichment_work_items(sourcing_run_id,state,phase,selection_rank);
create index sourcing_enrichment_work_items_attempt_idx
  on app.sourcing_enrichment_work_items(attempt_id) where attempt_id is not null;

create function private.protect_sourcing_enrichment_work_item()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Sourcing enrichment work cannot be deleted.';
  end if;
  if row(new.id,new.sourcing_run_id,new.sourcing_run_result_id,new.role_id,
      new.company_id,new.person_id,new.candidacy_id,new.phase,new.source,
      new.selection_rank,new.enrichment_policy_id,new.base_profile_snapshot_id,
      new.correlation_id,new.created_at)
    is distinct from row(old.id,old.sourcing_run_id,old.sourcing_run_result_id,
      old.role_id,old.company_id,old.person_id,old.candidacy_id,old.phase,
      old.source,old.selection_rank,old.enrichment_policy_id,
      old.base_profile_snapshot_id,old.correlation_id,old.created_at)
    or new.generation not in (old.generation,old.generation+1)
    or (new.generation=old.generation+1 and not (
      new.state='pending'
      and old.state in ('unknown','failed','skipped_budget','skipped_suppressed',
        'skipped_disabled','cancelled')
      and new.authorization_id is distinct from old.authorization_id))
    or (new.generation=old.generation
      and new.authorization_id is distinct from old.authorization_id)
    or (old.state in ('loaded','not_found','redacted','identity_mismatch')
      and new.state<>old.state)
    or (old.stage_2_state<>'not_registered'
      and new.stage_2_state is distinct from old.stage_2_state) then
    raise exception using errcode='55000',
      message='Sourcing enrichment work provenance or lifecycle is invalid.';
  end if;
  return new;
end
$function$;

create trigger sourcing_enrichment_work_items_protect
before update or delete on app.sourcing_enrichment_work_items
for each row execute function private.protect_sourcing_enrichment_work_item();

-- An enriched snapshot is professional schema 2, so only a Run whose pinned
-- scoring policy reads schema 2 can score it; earlier Runs are never enriched.
create function private.sourcing_run_reads_enriched_evidence(p_sourcing_run_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select exists(
    select 1 from app.sourcing_run_jobs job_row
    join app.sourcing_scoring_cost_policies policy_row
      on policy_row.id=job_row.scoring_cost_policy_id
    where job_row.sourcing_run_id=p_sourcing_run_id
      and policy_row.scoring_policy_version>=2
      and policy_row.profile_schema_version>=2
  )
$function$;

-- SQL mirror of sourcingDescriptionExceedsOneSentence.
create function private.sourcing_description_exceeds_one_sentence(p_text text)
returns boolean language sql immutable parallel safe set search_path='' as $function$
  select pg_catalog.char_length(pg_catalog.btrim(p_text))>200
    or pg_catalog.btrim(p_text) ~ '[.!?]["'')\]]* +[^ ]'
$function$;

-- SQL mirror of sourcingEnrichedProfileIsThin: no summary and no employment
-- description longer than a sentence.
create function private.sourcing_enriched_profile_is_thin(p_profile jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select not (
    (p_profile#>>'{profileSummary,availability}'='present'
      and pg_catalog.jsonb_typeof(p_profile#>'{profileSummary,value}')='string'
      and pg_catalog.btrim(p_profile#>>'{profileSummary,value}')<>'')
    or exists(
      select 1
      from pg_catalog.jsonb_array_elements(
        coalesce(p_profile->'currentEmployment','[]'::jsonb)
        ||coalesce(p_profile->'pastEmployment','[]'::jsonb)
      ) employment(value)
      where employment.value#>>'{description,availability}'='present'
        and pg_catalog.jsonb_typeof(employment.value#>'{description,value}')='string'
        and pg_catalog.btrim(employment.value#>>'{description,value}')<>''
        and private.sourcing_description_exceeds_one_sentence(
          employment.value#>>'{description,value}')
    ))
$function$;

-- SQL mirror of roleMarksEngineering (role-engineering-classifier-v1).
create function private.role_marks_engineering(
  p_role_id uuid,p_role_brain_version_id uuid
)
returns boolean language sql stable security definer set search_path='' as $function$
  with texts(text_value) as (
    select role_row.title from app.roles role_row where role_row.id=p_role_id
    union all
    select item_row.display_text from app.role_brain_items item_row
    where item_row.role_brain_version_id=p_role_brain_version_id
      and item_row.section in ('must_have','seniority','target_background')
  )
  select exists(
    select 1 from texts
    cross join lateral pg_catalog.regexp_split_to_table(
      pg_catalog.lower(pg_catalog.normalize(coalesce(texts.text_value,''),'NFC')),
      '[^a-z0-9]+'
    ) token(value)
    where token.value in ('developer','developers','devops','engineer',
      'engineering','engineers','programmer','programmers','software','sre','swe')
  )
$function$;

-- SQL mirror of sourcingEnrichmentRankValue: score_bp × (5000 + receptivity_bp/2).
create function private.sourcing_enrichment_rank_value(
  p_score numeric,p_receptivity_score integer
)
returns bigint language sql immutable parallel safe set search_path='' as $function$
  select pg_catalog.floor((p_score*10000+50)/100)::bigint
    *(5000+coalesce(p_receptivity_score,0)*100/2)::bigint
$function$;

-- Closed, identity-free GitHub evidence as stored in a profile-enrich snapshot.
create function private.sourcing_dev_platform_evidence_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path='' as $function$
declare evidence jsonb; repository jsonb; text_value text;
begin
  if not private.enrichment_json_keys(p_value,array['availability','sourceFieldId','truncation','value'])
    or p_value->>'sourceFieldId'<>'basic_profile.dev_platform'
    or p_value->'truncation'<>'null'::jsonb
    or private.sourcing_search_contains_contact_data(p_value) then
    return false;
  end if;
  if p_value->>'availability'='absent' then return p_value->'value'='null'::jsonb; end if;
  evidence:=p_value->'value';
  if p_value->>'availability'<>'present'
    or not private.enrichment_json_keys(evidence,array['lastPushedOn','maximumRepositoryStars',
      'platform','primaryLanguages','repositoryCount','topRepositories','totalStars'])
    or evidence->>'platform'<>'github'
    or not private.employer_fact_integer(evidence->'repositoryCount',0,100000000)
    or not private.employer_fact_integer(evidence->'totalStars',0,100000000)
    or not private.employer_fact_integer(evidence->'maximumRepositoryStars',0,100000000)
    or not (evidence->'lastPushedOn'='null'::jsonb or private.employer_fact_date(evidence->'lastPushedOn'))
    or pg_catalog.jsonb_typeof(evidence->'primaryLanguages')<>'array'
    or pg_catalog.jsonb_array_length(evidence->'primaryLanguages')>5
    or pg_catalog.jsonb_typeof(evidence->'topRepositories')<>'array'
    or pg_catalog.jsonb_array_length(evidence->'topRepositories')>5 then
    return false;
  end if;
  for text_value in select value from pg_catalog.jsonb_array_elements_text(evidence->'primaryLanguages') loop
    if pg_catalog.char_length(text_value) not between 1 and 50 or text_value ~ '[[:cntrl:]]' then return false; end if;
  end loop;
  for repository in select value from pg_catalog.jsonb_array_elements(evidence->'topRepositories') loop
    if not private.enrichment_json_keys(repository,array['description','language','stars','topics'])
      or not private.employer_fact_integer(repository->'stars',0,100000000)
      or not (repository->'language'='null'::jsonb or (pg_catalog.jsonb_typeof(repository->'language')='string'
        and pg_catalog.char_length(repository->>'language') between 1 and 50))
      or not (repository->'description'='null'::jsonb or (pg_catalog.jsonb_typeof(repository->'description')='string'
        and pg_catalog.char_length(repository->>'description') between 1 and 300
        and repository->>'description' !~* '(https?://|www\.|github\.com|@[a-z0-9_-])'))
      or pg_catalog.jsonb_typeof(repository->'topics')<>'array'
      or pg_catalog.jsonb_array_length(repository->'topics')>10 then
      return false;
    end if;
    for text_value in select value from pg_catalog.jsonb_array_elements_text(repository->'topics') loop
      if pg_catalog.char_length(text_value) not between 1 and 50 or text_value ~ '[[:cntrl:]]' then return false; end if;
    end loop;
  end loop;
  return true;
exception when others then return false;
end
$function$;

-- Snapshot schema 2 may carry GitHub evidence only in profile-enrich scope.
do $patch$
declare definition text;
  marker constant text:=$marker$    if not private.strategy_json_has_exact_keys(
      snapshot,
      snapshot_keys||array['profileUpdatedAt','profileRanking','normalizedTitle']
    ) or pg_catalog.jsonb_typeof(snapshot -> 'currentEmployment') <> 'array'$marker$;
  replacement constant text:=$replacement$    if not (private.strategy_json_has_exact_keys(
      snapshot,
      snapshot_keys||array['profileUpdatedAt','profileRanking','normalizedTitle']
    ) or (snapshot ->> 'evidenceScope' = 'profile_enrich'
      and private.strategy_json_has_exact_keys(
        snapshot,
        snapshot_keys||array['profileUpdatedAt','profileRanking','normalizedTitle','devPlatform']
      )
      and private.sourcing_dev_platform_evidence_valid(snapshot -> 'devPlatform')))
      or pg_catalog.jsonb_typeof(snapshot -> 'currentEmployment') <> 'array'$replacement$;
begin
  definition:=pg_catalog.pg_get_functiondef('private.sourcing_search_profile_record_valid(jsonb)'::regprocedure);
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
    <>pg_catalog.length(marker) then
    raise exception 'A5-21 profile record marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;

-- Stage-2 selection: eligible, currently unsuppressed results with an accepted
-- stage-1 evaluation, a LinkedIn profile URL and no enrichment yet, ordered by
-- Fit x Receptivity quadrant, then score_bp x (5000 + receptivity_bp / 2),
-- then provider order and identity.
create function private.select_sourcing_enrichment_candidates(
  p_sourcing_run_id uuid,p_limit integer
)
returns table(
  sourcing_run_result_id uuid,selection_rank integer,quadrant text,
  rank_value bigint
)
language sql stable security definer set search_path='' as $function$
  with context as (
    select run_row.id run_id,role_row.company_id
    from app.sourcing_runs run_row
    join app.roles role_row on role_row.id=run_row.role_id
    where run_row.id=p_sourcing_run_id
  ), candidates as (
    select result_row.id result_id,result_row.provider_rank,
      private.sourcing_enrichment_rank_value(
        evaluation_row.score,signal.receptivity_score::integer) rank_value,
      case
        when signal.id is null then 'unscored'
        when exists(
          select 1 from pg_catalog.jsonb_array_elements_text(
            signal.policy_json#>'{quadrant,strongFitTiers}') tier(value)
          where tier.value::integer=evaluation_row.tier)
        then case when signal.receptivity_score>=(
            signal.policy_json#>>'{quadrant,likelyToMoveMinimumScore}')::integer
          then 'strong_fit_likely_to_move' else 'strong_fit_less_likely' end
        when signal.receptivity_score>=(
          signal.policy_json#>>'{quadrant,likelyToMoveMinimumScore}')::integer
        then 'weaker_fit_likely_to_move'
        else 'weaker_fit_less_likely'
      end quadrant
    from context
    join app.sourcing_run_results result_row
      on result_row.sourcing_run_id=context.run_id
    join app.candidate_evaluations evaluation_row
      on evaluation_row.id=result_row.accepted_evaluation_id
    join app.person_profile_snapshots snapshot_row
      on snapshot_row.id=result_row.profile_snapshot_id
      and snapshot_row.person_id=result_row.person_id
    left join lateral (
      select signal_row.id,signal_row.receptivity_score,policy_row.policy_json
      from app.candidate_signal_evaluations signal_row
      join app.candidate_signal_policies policy_row
        on policy_row.id=signal_row.signal_policy_id
      where signal_row.sourcing_run_result_id=result_row.id
      order by policy_row.version_number desc
      limit 1
    ) signal on true
    where result_row.eligibility='eligible'
      and evaluation_row.evidence_stage=1
      and snapshot_row.profile_json#>>'{professionalNetworkProfileUrl,availability}'='present'
      and pg_catalog.jsonb_typeof(
        snapshot_row.profile_json#>'{professionalNetworkProfileUrl,value}')='string'
      and private.find_person_suppression(context.company_id,result_row.person_id) is null
      and not exists(
        select 1 from app.sourcing_enrichment_work_items item_row
        where item_row.sourcing_run_result_id=result_row.id)
  )
  select ranked.result_id,ranked.position::integer,ranked.quadrant,ranked.rank_value
  from (
    select candidates.*,pg_catalog.row_number() over(order by
      case candidates.quadrant
        when 'strong_fit_likely_to_move' then 0
        when 'strong_fit_less_likely' then 1
        when 'weaker_fit_likely_to_move' then 2
        when 'weaker_fit_less_likely' then 3
        else 4 end,
      candidates.rank_value desc,
      candidates.provider_rank nulls last,
      candidates.result_id) position
    from candidates
  ) ranked
  where ranked.position<=greatest(coalesce(p_limit,0),0)
  order by ranked.position
$function$;

create function private.sourcing_enrichment_counts(p_sourcing_run_id uuid)
returns jsonb language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object(
    'items',pg_catalog.count(*),
    'pending',pg_catalog.count(*) filter(where state='pending'),
    'calling',pg_catalog.count(*) filter(where state='calling'),
    'loaded',pg_catalog.count(*) filter(where state='loaded'),
    'notFound',pg_catalog.count(*) filter(where state='not_found'),
    'redacted',pg_catalog.count(*) filter(where state='redacted'),
    'failed',pg_catalog.count(*) filter(where state in ('identity_mismatch','unknown','failed')),
    'skipped',pg_catalog.count(*) filter(where state in (
      'skipped_budget','skipped_suppressed','skipped_disabled')),
    'cancelled',pg_catalog.count(*) filter(where state='cancelled'),
    'stage2Registered',pg_catalog.count(*) filter(where stage_2_state='registered'),
    'stage2Unavailable',pg_catalog.count(*) filter(where stage_2_state='unavailable'))
  from app.sourcing_enrichment_work_items
  where sourcing_run_id=p_sourcing_run_id
$function$;

-- A result's enrichment continuation reopens its completed Run exactly like a
-- recent-contact continuation: a new completion revision, and any pending
-- expansion or feedback decision tied to the old completion is invalidated.
create function private.reopen_sourcing_run_for_enrichment(p_sourcing_run_id uuid,p_now timestamptz)
returns bigint language plpgsql volatile security definer set search_path='' as $function$
declare revision_value bigint;
begin
  update app.sourcing_runs run_row
  set status='evaluating',completed_at=null,failure_code=null,failure_detail=null,
    completion_revision=run_row.completion_revision+1
  where run_row.id=p_sourcing_run_id and run_row.status='completed'
  returning run_row.completion_revision into revision_value;
  if revision_value is null then
    raise exception using errcode='40001',message='Sourcing Run is no longer completed.';
  end if;
  update app.strategy_expansion_proposals proposal
  set basis_invalidated_at=p_now,basis_invalidation_reason='sourcing_run_continued'
  where proposal.triggering_run_id=p_sourcing_run_id
    and proposal.status='pending' and proposal.basis_invalidated_at is null;
  update app.strategy_feedback_reviews review_row
  set basis_invalidated_at=p_now,basis_invalidation_reason='sourcing_run_continued'
  where review_row.after_sourcing_run_id=p_sourcing_run_id
    and review_row.status='pending' and review_row.basis_invalidated_at is null;
  return revision_value;
end
$function$;

-- Registers stage-2 scoring for one enriched result on the given snapshot, or
-- records that it cannot run. Stage-2 state always lives on the profile item.
create function private.register_sourcing_stage_2_evaluation(
  p_item_id uuid,p_snapshot_id uuid,p_now timestamptz
)
returns text language plpgsql volatile security definer set search_path='' as $function$
declare item_record app.sourcing_enrichment_work_items%rowtype;
  profile_record app.sourcing_enrichment_work_items%rowtype;
  stage_one app.sourcing_evaluation_work_items%rowtype;
  job app.sourcing_run_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  policy_record app.sourcing_scoring_cost_policies%rowtype;
  existing_id uuid; reserved bigint; ceiling bigint;
  new_id uuid:=pg_catalog.gen_random_uuid();
begin
  select * into item_record from app.sourcing_enrichment_work_items where id=p_item_id;
  select * into profile_record from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=item_record.sourcing_run_result_id and phase='profile' for update;
  if profile_record.id is null then return 'unavailable'; end if;
  select id into existing_id from app.sourcing_evaluation_work_items
    where sourcing_run_result_id=profile_record.sourcing_run_result_id and evidence_stage=2;
  if existing_id is not null then
    if profile_record.stage_2_state='not_registered' then
      update app.sourcing_enrichment_work_items set stage_2_state='registered',
        stage_2_work_item_id=existing_id,updated_at=p_now where id=profile_record.id;
    end if;
    return 'registered';
  end if;
  if profile_record.stage_2_state<>'not_registered' then return profile_record.stage_2_state; end if;
  select * into stage_one from app.sourcing_evaluation_work_items
    where sourcing_run_result_id=profile_record.sourcing_run_result_id and evidence_stage=1;
  select * into run_record from app.sourcing_runs where id=profile_record.sourcing_run_id;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=profile_record.sourcing_run_id;
  select * into policy_record from app.sourcing_scoring_cost_policies where id=job.scoring_cost_policy_id;
  select coalesce(pg_catalog.sum(work_row.reserved_scoring_milli_credits),0) into reserved
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_id=profile_record.sourcing_run_id and work_row.evidence_stage=2;
  select job.stage_2_scoring_maximum_milli_usd
    +coalesce(pg_catalog.sum(auth_row.scoring_increment_milli_usd),0) into ceiling
    from app.sourcing_enrichment_authorizations auth_row
    where auth_row.sourcing_run_id=profile_record.sourcing_run_id;
  if stage_one.id is null or stage_one.status<>'succeeded'
    or run_record.status<>'evaluating'
    or policy_record.id is null or policy_record.activated_at is null
    or policy_record.retired_at is not null
    or policy_record.scoring_policy_version<2 or policy_record.profile_schema_version<2
    or private.find_person_suppression(profile_record.company_id,profile_record.person_id) is not null
    or reserved+policy_record.reserved_cost_milli_usd_per_attempt>ceiling then
    update app.sourcing_enrichment_work_items set stage_2_state='unavailable',updated_at=p_now
      where id=profile_record.id;
    return 'unavailable';
  end if;
  insert into app.sourcing_evaluation_work_items(
    id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,person_id,
    candidacy_id,profile_snapshot_id,strategy_version_id,contact_safety_check_id,
    scoring_policy_version,thresholds_version,scoring_cost_policy_id,
    reserved_scoring_milli_credits,correlation_id,evidence_stage
  ) values (
    new_id,stage_one.sourcing_run_result_id,stage_one.sourcing_run_id,stage_one.role_id,
    stage_one.company_id,stage_one.person_id,stage_one.candidacy_id,p_snapshot_id,
    stage_one.strategy_version_id,stage_one.contact_safety_check_id,
    policy_record.scoring_policy_version,policy_record.thresholds_version,
    policy_record.id,policy_record.reserved_cost_milli_usd_per_attempt,
    profile_record.correlation_id,2
  );
  update app.sourcing_enrichment_work_items set stage_2_state='registered',
    stage_2_work_item_id=new_id,updated_at=p_now where id=profile_record.id;
  return 'registered';
end
$function$;

-- A GitHub follow-up that cannot run, or that ends without evidence, leaves
-- stage 2 to score the profile snapshot: missing GitHub is unknown, never negative.
create function private.finish_sourcing_dev_platform_item(p_item_id uuid,p_now timestamptz)
returns text language plpgsql volatile security definer set search_path='' as $function$
declare item_record app.sourcing_enrichment_work_items%rowtype;
begin
  select * into item_record from app.sourcing_enrichment_work_items where id=p_item_id;
  return private.register_sourcing_stage_2_evaluation(
    item_record.id,item_record.base_profile_snapshot_id,p_now);
end
$function$;

create function private.release_sourcing_enrichment_calling_attempt(
  p_attempt app.sourcing_provider_attempts,p_now timestamptz
)
returns void language plpgsql volatile security definer set search_path='' as $function$
declare item_record app.sourcing_enrichment_work_items%rowtype;
begin
  update app.sourcing_provider_attempts set state='unknown',completed_at=p_now,updated_at=p_now,
    usage_outcome='unknown',credits_used_milli=null,error_code='provider_call_ambiguous'
  where id=p_attempt.id and state='calling';
  perform private.mark_provider_effect_ambiguous('provider_effect:crust',
    'v1|enrichment|'||p_attempt.id::text,'provider_call_ambiguous');
  update app.sourcing_enrichment_work_items set state='unknown',error_code='provider_call_ambiguous',
    completed_at=p_now,updated_at=p_now
  where attempt_id=p_attempt.id and state='calling'
  returning * into item_record;
  if item_record.phase='dev_platform' then
    perform private.finish_sourcing_dev_platform_item(item_record.id,p_now);
  end if;
  update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=p_now
  where endpoint='profile' and attempt_id=p_attempt.id and permit_id=p_attempt.permit_id;
end
$function$;

-- Appended by reconciliation when a Crust Run first completes: IDs only, one
-- automatic request per Run, and only when a candidate can be enriched.
create function private.request_automatic_sourcing_enrichment(
  p_sourcing_run_id uuid,p_correlation_id uuid
)
returns void language plpgsql volatile security definer set search_path='' as $function$
declare run_record app.sourcing_runs%rowtype; job app.sourcing_run_jobs%rowtype;
  company_id_value uuid; event_id uuid:=pg_catalog.gen_random_uuid();
begin
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  select company_id into company_id_value from app.roles where id=run_record.role_id;
  if run_record.id is null or job.job_run_id is null or run_record.source<>'crust_search'
    or run_record.status<>'completed' or job.enrichment_maximum_milli_credits=0
    or not private.sourcing_run_reads_enriched_evidence(p_sourcing_run_id)
    or not private.sourcing_run_candidate_signals_settled(p_sourcing_run_id)
    or not exists(select 1 from app.sourcing_enrichment_policies
      where activated_at is not null and retired_at is null)
    or exists(select 1 from app.sourcing_enrichment_work_items
      where sourcing_run_id=p_sourcing_run_id and source='automatic')
    or not exists(select 1 from private.select_sourcing_enrichment_candidates(p_sourcing_run_id,1))
  then return; end if;
  insert into app.outbox_events(
    id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,causation_id
  ) values (
    event_id,'sourcing_run',p_sourcing_run_id,
    'provena/sourcing-run.enrich.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',p_sourcing_run_id,'outboxEventId',event_id,
      'companyId',company_id_value,'roleId',run_record.role_id,'candidacyId',null,
      'correlationId',p_correlation_id,'causationId',null),
    1,'sourcing:run:'||p_sourcing_run_id::text||':enrichment:automatic',
    p_correlation_id,null
  ) on conflict(idempotency_key) do nothing;
end
$function$;

-- Selection ranks by receptivity, so the automatic request waits until every
-- eligible, unsuppressed result carries a signal evaluation under the active
-- policy: the same set the signal worker reads.
create function private.sourcing_run_candidate_signals_settled(p_sourcing_run_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.candidate_signal_policies
      where activated_at is not null and retired_at is null)
    and not exists(
      select 1
      from app.sourcing_run_results result_row
      join app.sourcing_runs run_row on run_row.id=result_row.sourcing_run_id
      join app.roles role_row on role_row.id=run_row.role_id
      where result_row.sourcing_run_id=p_sourcing_run_id
        and result_row.eligibility='eligible'
        and not exists(
          select 1 from app.candidate_signal_evaluations signal_row
          join app.candidate_signal_policies policy_row
            on policy_row.id=signal_row.signal_policy_id
          where signal_row.sourcing_run_result_id=result_row.id
            and policy_row.activated_at is not null and policy_row.retired_at is null)
        and private.find_person_suppression(role_row.company_id,result_row.person_id) is null)
$function$;

-- Worker-only. The Run executor offers the automatic request after its signal
-- steps; reconciliation offers it again when scoring completes. Both hold the
-- Company, Role and Run locks, so whichever happens last appends the event.
create function private.request_sourcing_run_enrichment(
  p_sourcing_run_id uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare role_id_value uuid; run_record app.sourcing_runs%rowtype;
begin
  if p_sourcing_run_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select role_id into role_id_value from app.sourcing_runs where id=p_sourcing_run_id;
  perform 1 from app.companies
    where id=(select company_id from app.roles where id=role_id_value) for update;
  perform 1 from app.roles where id=role_id_value for update;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id for update;
  if run_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  perform private.request_automatic_sourcing_enrichment(p_sourcing_run_id,p_correlation_id);
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
    case when exists(select 1 from app.outbox_events
        where idempotency_key='sourcing:run:'||p_sourcing_run_id::text||':enrichment:automatic')
      then 'requested' else 'not_ready' end);
end
$function$;

-- Worker-only. Registers the policy-pinned top K for an automatic request and
-- reopens the completed Run; a manual request's items already exist.
create function private.register_sourcing_enrichment_work(
  p_sourcing_run_id uuid,p_outbox_event_id uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare job app.sourcing_run_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  role_row app.roles%rowtype; company_row app.companies%rowtype;
  event_row app.outbox_events%rowtype; policy_record app.sourcing_enrichment_policies%rowtype;
  now_value timestamptz:=pg_catalog.clock_timestamp(); k integer; inserted integer;
begin
  if p_sourcing_run_id is null or p_outbox_event_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_row from app.companies where id=job.company_id for update;
  select * into role_row from app.roles where id=job.role_id for update;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id for update;
  select * into event_row from app.outbox_events
    where id=p_outbox_event_id and aggregate_type='sourcing_run'
      and aggregate_id=p_sourcing_run_id
      and event_type='provena/sourcing-run.enrich.requested.v1';
  if run_record.id is null or event_row.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if company_row.status<>'active' or company_row.archived_at is not null
    or role_row.status<>'active' or role_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  if run_record.source<>'crust_search' or run_record.status in ('failed','cancelled') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  if event_row.causation_id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','manual',
      'completionRevision',run_record.completion_revision,
      'counts',private.sourcing_enrichment_counts(p_sourcing_run_id));
  end if;
  if exists(select 1 from app.sourcing_enrichment_work_items
      where sourcing_run_id=p_sourcing_run_id and source='automatic') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'completionRevision',run_record.completion_revision,
      'counts',private.sourcing_enrichment_counts(p_sourcing_run_id));
  end if;
  select * into policy_record from app.sourcing_enrichment_policies
    where activated_at is not null and retired_at is null;
  if policy_record.id is null or job.enrichment_maximum_milli_credits=0
    or not private.sourcing_run_reads_enriched_evidence(p_sourcing_run_id)
    or run_record.status<>'completed'
    or exists(select 1 from app.sourcing_runs newer where newer.role_id=run_record.role_id
      and newer.run_number>run_record.run_number)
    or exists(select 1 from app.sourcing_runs active_run where active_run.role_id=run_record.role_id
      and active_run.id<>run_record.id and active_run.source='crust_search'
      and active_run.status in ('queued','running','evaluating','partially_completed')) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  k:=least(policy_record.top_k,
    (job.enrichment_maximum_milli_credits/policy_record.profile_milli_credits_per_call)::integer);
  insert into app.sourcing_enrichment_work_items(
    sourcing_run_id,sourcing_run_result_id,role_id,company_id,person_id,candidacy_id,
    phase,source,selection_rank,enrichment_policy_id,base_profile_snapshot_id,
    correlation_id,created_at,updated_at
  )
  select p_sourcing_run_id,result_row.id,result_row.role_id,company_row.id,result_row.person_id,
    result_row.candidacy_id,'profile','automatic',selected.selection_rank,policy_record.id,
    result_row.profile_snapshot_id,p_correlation_id,now_value,now_value
  from private.select_sourcing_enrichment_candidates(p_sourcing_run_id,k) selected
  join app.sourcing_run_results result_row on result_row.id=selected.sourcing_run_result_id;
  get diagnostics inserted = row_count;
  if inserted=0 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','nothing_to_enrich',
      'completionRevision',run_record.completion_revision,
      'counts',private.sourcing_enrichment_counts(p_sourcing_run_id));
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','registered',
    'completionRevision',private.reopen_sourcing_run_for_enrichment(p_sourcing_run_id,now_value),
    'counts',private.sourcing_enrichment_counts(p_sourcing_run_id));
end
$function$;

-- Worker-only, used when the Person Enrich gate is off: pending work ends as
-- skipped_disabled without any provider call so the Run can complete.
create function private.skip_sourcing_enrichment_work(
  p_sourcing_run_id uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare job app.sourcing_run_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  item_record app.sourcing_enrichment_work_items%rowtype;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_sourcing_run_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  perform 1 from app.companies where id=job.company_id for update;
  perform 1 from app.roles where id=job.role_id for update;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id for update;
  for item_record in select * from app.sourcing_enrichment_work_items
    where sourcing_run_id=p_sourcing_run_id and state='pending'
    order by (phase='dev_platform'),id for update
  loop
    update app.sourcing_enrichment_work_items set state='skipped_disabled',
      completed_at=now_value,updated_at=now_value where id=item_record.id;
    if item_record.phase='dev_platform' then
      perform private.finish_sourcing_dev_platform_item(item_record.id,now_value);
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','skipped',
    'counts',private.sourcing_enrichment_counts(p_sourcing_run_id));
end
$function$;

-- Admission reserves and marks one Person Enrich call committed before HTTP on
-- the profile endpoint permit and the shared token gate. An expired `calling`
-- attempt becomes terminal unknown; it is never re-sent.
create function private.admit_sourcing_enrichment_call(
  p_sourcing_run_id uuid,p_include_dev_platform boolean,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare job app.sourcing_run_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  role_row app.roles%rowtype; company_row app.companies%rowtype;
  connection app.provider_connections%rowtype; gate app.sourcing_endpoint_call_gates%rowtype;
  stale_attempt app.sourcing_provider_attempts%rowtype; live_attempt app.sourcing_provider_attempts%rowtype;
  item_record app.sourcing_enrichment_work_items%rowtype;
  policy_record app.sourcing_enrichment_policies%rowtype;
  search_profile jsonb; proof jsonb; token_result jsonb; effect record;
  now_value timestamptz; wait_until timestamptz; reserved_total bigint; ceiling bigint;
  max_credits bigint; request_hash_value text; token_limit numeric; spacing_ms numeric;
  profile_url text;
  attempt_id_value uuid:=pg_catalog.gen_random_uuid(); claim_token_value uuid:=pg_catalog.gen_random_uuid();
  permit_id_value uuid:=pg_catalog.gen_random_uuid();
begin
  if p_sourcing_run_id is null or p_include_dev_platform is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_row from app.companies where id=job.company_id for update;
  select * into role_row from app.roles where id=job.role_id for update;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id for update;
  now_value:=pg_catalog.clock_timestamp();
  if run_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if run_record.status in ('failed','cancelled') then
    update app.sourcing_enrichment_work_items set state='cancelled',completed_at=now_value,updated_at=now_value
      where sourcing_run_id=p_sourcing_run_id and state='pending';
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  if company_row.status<>'active' or company_row.archived_at is not null
    or role_row.status<>'active' or role_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  if run_record.status<>'evaluating' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;

  perform private.lock_sourcing_endpoint_permit('profile');
  perform private.admit_crust_token_rate(attempt_id_value,'profile',null,false);
  select * into connection from app.provider_connections
    where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value:=pg_catalog.clock_timestamp();
  for stale_attempt in select attempt_row.* from app.sourcing_provider_attempts attempt_row
    join app.sourcing_enrichment_work_items stale_item on stale_item.id=attempt_row.work_id
    where attempt_row.work_kind='enrichment' and stale_item.sourcing_run_id=p_sourcing_run_id
      and attempt_row.state='calling' and attempt_row.lease_expires_at<=now_value
    order by attempt_row.id for update of attempt_row
  loop
    perform private.release_sourcing_enrichment_calling_attempt(stale_attempt,now_value);
  end loop;
  select attempt_row.* into live_attempt from app.sourcing_provider_attempts attempt_row
    join app.sourcing_enrichment_work_items live_item on live_item.id=attempt_row.work_id
    where attempt_row.work_kind='enrichment' and live_item.sourcing_run_id=p_sourcing_run_id
      and attempt_row.state='calling'
    order by attempt_row.lease_expires_at desc limit 1;
  if live_attempt.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',
      least(125000,greatest(1000,pg_catalog.ceil(extract(epoch from live_attempt.lease_expires_at-now_value)*1000)::bigint+1000)));
  end if;

  select * into item_record from app.sourcing_enrichment_work_items
    where sourcing_run_id=p_sourcing_run_id and state='pending'
    order by (phase='dev_platform'),(source='automatic'),selection_rank nulls last,created_at,id
    limit 1 for update;
  if item_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','complete',
      'counts',private.sourcing_enrichment_counts(p_sourcing_run_id));
  end if;
  if private.find_person_suppression(company_row.id,item_record.person_id) is not null then
    update app.sourcing_enrichment_work_items set state='skipped_suppressed',
      completed_at=now_value,updated_at=now_value where id=item_record.id;
    if item_record.phase='dev_platform' then
      perform private.finish_sourcing_dev_platform_item(item_record.id,now_value);
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','skipped',
      'reason','suppressed','workItemId',item_record.id);
  end if;
  if item_record.phase='dev_platform' and not p_include_dev_platform then
    update app.sourcing_enrichment_work_items set state='skipped_disabled',
      completed_at=now_value,updated_at=now_value where id=item_record.id;
    perform private.finish_sourcing_dev_platform_item(item_record.id,now_value);
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','skipped',
      'reason','disabled','workItemId',item_record.id);
  end if;

  select * into policy_record from app.sourcing_enrichment_policies where id=item_record.enrichment_policy_id;
  max_credits:=case item_record.phase when 'profile' then policy_record.profile_milli_credits_per_call
    else policy_record.dev_platform_milli_credits_per_call end;
  select coalesce(pg_catalog.sum(attempt_row.max_credits_milli),0) into reserved_total
    from app.sourcing_provider_attempts attempt_row
    join app.sourcing_enrichment_work_items budget_item on budget_item.id=attempt_row.work_id
    where attempt_row.work_kind='enrichment' and budget_item.sourcing_run_id=p_sourcing_run_id;
  select job.enrichment_maximum_milli_credits
      +coalesce(pg_catalog.sum(auth_row.enrichment_increment_milli_credits),0)
    into ceiling
    from app.sourcing_enrichment_authorizations auth_row
    where auth_row.sourcing_run_id=p_sourcing_run_id;
  if ceiling-reserved_total<max_credits then
    update app.sourcing_enrichment_work_items set state='skipped_budget',
      completed_at=now_value,updated_at=now_value where id=item_record.id;
    if item_record.phase='dev_platform' then
      perform private.finish_sourcing_dev_platform_item(item_record.id,now_value);
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','budget_exhausted',
      'counts',private.sourcing_enrichment_counts(p_sourcing_run_id));
  end if;

  proof:=private.sourcing_profile_admission_proof(connection.config_json->'sourcingProfileAdmissionV1',now_value);
  if connection.id is null or connection.status='revoked' or proof is null
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.config_json ? 'sourcingSearchBillingV1'
    or connection.config_json ? 'sourcingProfileBillingV1'
    or connection.last_error_code='provider_discovery_billed'
    or (proof->'creditsRemaining'<>'null'::jsonb and (proof->>'creditsRemaining')::numeric*1000<max_credits)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_unavailable'); end if;
  select * into gate from app.sourcing_endpoint_call_gates where endpoint='profile';
  wait_until:=greatest(gate.next_allowed_at,gate.cooldown_until,
    case when gate.permit_id is not null then gate.expires_at end);
  if gate.permit_id is not null or wait_until>now_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',
      least(125000,greatest(1000,pg_catalog.ceil(extract(epoch from wait_until-now_value)*1000)::bigint)));
  end if;
  token_limit:=case when proof->'tokenLimitRpm'<>'null'::jsonb then (proof->>'tokenLimitRpm')::numeric end;
  token_result:=private.admit_crust_token_rate(attempt_id_value,'profile',token_limit,true);
  if token_result->>'outcome'<>'admitted' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000); end if;
  spacing_ms:=greatest(4000,pg_catalog.ceil(60000/least((proof->>'rateLimitRpm')::numeric,
    policy_record.rate_limit_rpm::numeric)));

  select snapshot_row.profile_json into search_profile
    from app.sourcing_run_results result_row
    join app.person_profile_snapshots snapshot_row
      on snapshot_row.id=result_row.profile_snapshot_id and snapshot_row.person_id=result_row.person_id
    where result_row.id=item_record.sourcing_run_result_id;
  profile_url:=case when search_profile#>>'{professionalNetworkProfileUrl,availability}'='present'
    then search_profile#>>'{professionalNetworkProfileUrl,value}' end;
  if profile_url is null or profile_url !~ '^https://www\.linkedin\.com/in/[A-Za-z0-9_%.-]+/?$' then
    update app.sourcing_enrichment_work_items set state='failed',error_code='profile_url_unavailable',
      completed_at=now_value,updated_at=now_value where id=item_record.id;
    if item_record.phase='dev_platform' then
      perform private.finish_sourcing_dev_platform_item(item_record.id,now_value);
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','skipped',
      'reason','disabled','workItemId',item_record.id);
  end if;

  request_hash_value:=private.strategy_sha256(private.strategy_canonical_json(pg_catalog.jsonb_build_object(
    'phase',item_record.phase,'profileUrl',profile_url,
    'projection','person-enrich-professional-v1','schemaVersion',1)));
  insert into app.sourcing_provider_attempts(
    id,provider_connection_id,provider,endpoint,work_kind,work_id,sourcing_run_id,generation,
    attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    state,claim_token,permit_id,lease_expires_at,created_at,updated_at
  ) values(attempt_id_value,connection.id,'crust','profile','enrichment',item_record.id,null,
    item_record.generation,item_record.generation,
    'enrichment:'||item_record.id::text||':'||item_record.generation::text,
    request_hash_value,1,max_credits,'reserved',
    claim_token_value,permit_id_value,now_value+interval '2 minutes',now_value,now_value);
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|enrichment|'||attempt_id_value::text,'v1|enrichment|'||attempt_id_value::text,120);
  if effect.outcome<>'claimed' then
    raise exception using errcode='55000',message='Enrichment effect unavailable.'; end if;
  update app.sourcing_endpoint_call_gates set permit_id=permit_id_value,attempt_id=attempt_id_value,
    work_id=item_record.id,generation=item_record.generation,claim_token=claim_token_value,
    acquired_at=now_value,expires_at=now_value+interval '60 seconds',
    next_allowed_at=now_value+spacing_ms*interval '1 millisecond'
  where endpoint='profile';
  update app.sourcing_provider_attempts set state='calling',possible_dispatch_at=now_value,updated_at=now_value
    where id=attempt_id_value;
  update app.sourcing_enrichment_work_items set state='calling',attempt_id=attempt_id_value,updated_at=now_value
    where id=item_record.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','calling','attemptId',attempt_id_value,
    'claimToken',claim_token_value,'workItemId',item_record.id,'phase',item_record.phase,
    'generation',item_record.generation,'profileUrl',profile_url,
    'expectedProviderPersonId',private.sourcing_signal_probe_person_id(search_profile),
    'requestHash',request_hash_value,'maxCreditsMilli',max_credits,
    'leaseExpiresAt',private.enrichment_timestamp(now_value+interval '2 minutes'));
end
$function$;

-- Inserts one profile-enrich snapshot beside the search snapshot it enriches,
-- reusing that row's provider identity and display columns.
create function private.insert_sourcing_enriched_snapshot(
  p_base_snapshot_id uuid,p_person_id uuid,p_profile jsonb,p_checksum text,p_observed_at timestamptz
)
returns uuid language plpgsql volatile security definer set search_path='' as $function$
declare base_row app.person_profile_snapshots%rowtype; snapshot_id uuid;
begin
  select * into base_row from app.person_profile_snapshots
    where id=p_base_snapshot_id and person_id=p_person_id;
  if base_row.id is null then return null; end if;
  insert into app.person_profile_snapshots(
    person_id,provider_connection_id,external_profile_id,profile_schema_version,
    first_name,last_name,full_name,current_headline,current_company_name,current_title,
    country_code,photo_url,evidence_scope,profile_json,content_checksum,observed_at
  ) values (
    p_person_id,base_row.provider_connection_id,base_row.external_profile_id,
    (p_profile->>'schemaVersion')::integer,base_row.first_name,base_row.last_name,
    base_row.full_name,base_row.current_headline,base_row.current_company_name,
    base_row.current_title,base_row.country_code,base_row.photo_url,'profile_enrich',
    p_profile,p_checksum,p_observed_at
  ) on conflict(provider_connection_id,external_profile_id,content_checksum) do nothing
  returning id into snapshot_id;
  if snapshot_id is null then
    select id into snapshot_id from app.person_profile_snapshots
      where provider_connection_id is not distinct from base_row.provider_connection_id
        and external_profile_id is not distinct from base_row.external_profile_id
        and content_checksum=p_checksum and person_id=p_person_id;
  end if;
  return snapshot_id;
end
$function$;

create function private.settle_sourcing_enrichment_call(
  p_attempt_id uuid,p_claim_token uuid,p_result jsonb
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare attempt app.sourcing_provider_attempts%rowtype; connection app.provider_connections%rowtype;
  item_record app.sourcing_enrichment_work_items%rowtype; run_record app.sourcing_runs%rowtype;
  base_row app.person_profile_snapshots%rowtype; policy_record app.sourcing_enrichment_policies%rowtype;
  now_value timestamptz; outcome_value text; dispatched boolean; error_value text; credits bigint;
  retry_ms bigint; state_value text; usage_value text; item_state text; stage2_value text:='not_applicable';
  match_value text; record_value jsonb; snapshot_value jsonb; search_profile jsonb;
  snapshot_id uuid; expected_person bigint; new_checksum text;
  work_id_value uuid; run_id_value uuid; role_id_value uuid; company_id_value uuid;
begin
  if p_attempt_id is null or p_claim_token is null
    or not private.enrichment_json_keys(p_result,array['outcome','dispatched','errorCode','creditsUsedMilli',
      'providerRequestId','retryAfterMs','responseChecksum','matchStatus','snapshotRecord','devPlatformEvidence'])
    or p_result->>'outcome' not in('accepted','failed','ambiguous')
    or pg_catalog.jsonb_typeof(p_result->'dispatched')<>'boolean'
    or not private.employer_fact_integer(p_result->'creditsUsedMilli',0,9007199254740991)
    or not private.employer_fact_integer(p_result->'retryAfterMs',0,86400250)
    or not (p_result->'providerRequestId'='null'::jsonb or (pg_catalog.jsonb_typeof(p_result->'providerRequestId')='string'
      and p_result->>'providerRequestId' ~ '^[A-Za-z0-9._:-]{1,200}$'))
    or not (p_result->'errorCode'='null'::jsonb or (pg_catalog.jsonb_typeof(p_result->'errorCode')='string'
      and p_result->>'errorCode' ~ '^[a-z][a-z0-9_]{0,79}$'))
    or not (p_result->'responseChecksum'='null'::jsonb or (pg_catalog.jsonb_typeof(p_result->'responseChecksum')='string'
      and p_result->>'responseChecksum' ~ '^[0-9a-f]{64}$'))
    or not (p_result->'matchStatus'='null'::jsonb or p_result->>'matchStatus' in ('matched','not_found','redacted'))
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_result'); end if;
  outcome_value:=p_result->>'outcome'; dispatched:=(p_result->'dispatched')::boolean;
  error_value:=p_result->>'errorCode'; credits:=(p_result->>'creditsUsedMilli')::bigint;
  retry_ms:=(p_result->>'retryAfterMs')::bigint; match_value:=p_result->>'matchStatus';
  if (outcome_value='accepted' and (not dispatched or error_value is not null
      or p_result->>'responseChecksum' is null or match_value is null))
    or (outcome_value<>'accepted' and (error_value is null or match_value is not null
      or p_result->'snapshotRecord'<>'null'::jsonb or p_result->'devPlatformEvidence'<>'null'::jsonb))
    or (outcome_value='ambiguous' and (not dispatched or error_value not in('provider_timeout','provider_unavailable')))
    or (match_value is distinct from 'matched' and (p_result->'snapshotRecord'<>'null'::jsonb
      or p_result->'devPlatformEvidence'<>'null'::jsonb))
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_result'); end if;

  -- Canonical order: Company, Role, Run, profile permit, token gate, connection,
  -- attempt, work item. Admission and recovery take the same order.
  select item_row.id,item_row.sourcing_run_id,item_row.role_id,item_row.company_id
    into work_id_value,run_id_value,role_id_value,company_id_value
    from app.sourcing_provider_attempts attempt_row
    join app.sourcing_enrichment_work_items item_row on item_row.id=attempt_row.work_id
    where attempt_row.id=p_attempt_id and attempt_row.work_kind='enrichment';
  if work_id_value is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  perform 1 from app.companies where id=company_id_value for update;
  perform 1 from app.roles where id=role_id_value for update;
  select * into run_record from app.sourcing_runs where id=run_id_value for update;
  perform private.lock_sourcing_endpoint_permit('profile');
  perform private.admit_crust_token_rate(p_attempt_id,'profile',null,false);
  select * into connection from app.provider_connections
    where provider='crust' and scope_type='global' and scope_key='global' for update;
  select * into attempt from app.sourcing_provider_attempts
    where id=p_attempt_id and work_kind='enrichment' and endpoint='profile' for update;
  if attempt.id is null or attempt.claim_token<>p_claim_token then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if attempt.state<>'calling' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_settled'); end if;
  select * into item_record from app.sourcing_enrichment_work_items
    where id=work_id_value and attempt_id=attempt.id and state='calling' for update;
  if item_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into policy_record from app.sourcing_enrichment_policies where id=item_record.enrichment_policy_id;
  now_value:=pg_catalog.clock_timestamp();

  state_value:=case when not dispatched then 'failed_before_dispatch'
    when outcome_value='accepted' then 'succeeded'
    when outcome_value='ambiguous' then 'unknown' else 'refused' end;
  usage_value:=case when state_value='failed_before_dispatch' then 'not_dispatched'
    when state_value='unknown' or credits is null then 'unknown' else 'known' end;

  if state_value='succeeded' and match_value='matched' then
    select snapshot_row.profile_json into search_profile
      from app.sourcing_run_results result_row
      join app.person_profile_snapshots snapshot_row
        on snapshot_row.id=result_row.profile_snapshot_id and snapshot_row.person_id=result_row.person_id
      where result_row.id=item_record.sourcing_run_result_id;
    if item_record.phase='profile' then
      record_value:=p_result->'snapshotRecord';
      snapshot_value:=record_value->'snapshot';
      expected_person:=private.sourcing_signal_probe_person_id(search_profile);
      if not coalesce(private.sourcing_search_profile_record_valid(record_value),false)
        or snapshot_value->>'evidenceScope'<>'profile_enrich'
        or snapshot_value ? 'devPlatform'
        or private.crust_discovery_timestamp(record_value->'observedAt') is null then
        item_state:='failed'; error_value:='provider_response_malformed';
      elsif (snapshot_value#>>'{providerPersonId,availability}'='present'
          and expected_person is not null
          and private.sourcing_signal_probe_person_id(snapshot_value) is distinct from expected_person)
        or (snapshot_value#>>'{professionalNetworkProfileUrl,availability}'='present'
          and pg_catalog.lower(pg_catalog.rtrim(snapshot_value#>>'{professionalNetworkProfileUrl,value}','/'))
            is distinct from pg_catalog.lower(pg_catalog.rtrim(search_profile#>>'{professionalNetworkProfileUrl,value}','/'))) then
        item_state:='identity_mismatch'; error_value:='provider_identity_mismatch';
      else
        snapshot_id:=private.insert_sourcing_enriched_snapshot(item_record.base_profile_snapshot_id,
          item_record.person_id,snapshot_value,record_value->>'contentChecksum',
          private.crust_discovery_timestamp(record_value->'observedAt'));
        if snapshot_id is null then
          item_state:='failed'; error_value:='provider_response_malformed';
        else item_state:='loaded'; error_value:=null; end if;
      end if;
    else
      select * into base_row from app.person_profile_snapshots
        where id=item_record.base_profile_snapshot_id and person_id=item_record.person_id;
      if base_row.id is null or base_row.evidence_scope::text<>'profile_enrich'
        or not private.sourcing_dev_platform_evidence_valid(p_result->'devPlatformEvidence') then
        item_state:='failed'; error_value:='provider_response_malformed';
      else
        snapshot_value:=base_row.profile_json||pg_catalog.jsonb_build_object(
          'devPlatform',p_result->'devPlatformEvidence');
        new_checksum:=private.strategy_sha256(private.strategy_canonical_json(snapshot_value));
        if not coalesce(private.sourcing_search_profile_record_valid(pg_catalog.jsonb_build_object(
            'contentChecksum',new_checksum,'observedAt',private.enrichment_timestamp(now_value),
            'snapshot',snapshot_value)),false) then
          item_state:='failed'; error_value:='provider_response_malformed';
        else
          snapshot_id:=private.insert_sourcing_enriched_snapshot(base_row.id,item_record.person_id,
            snapshot_value,new_checksum,now_value);
          item_state:=case when snapshot_id is null then 'failed' else 'loaded' end;
          error_value:=case when snapshot_id is null then 'provider_response_malformed' end;
        end if;
      end if;
    end if;
  elsif state_value='succeeded' then
    item_state:=match_value; error_value:=null;
  elsif state_value='unknown' then
    item_state:='unknown'; error_value:='provider_call_ambiguous';
  else
    item_state:=case when error_value='provider_identity_mismatch' then 'identity_mismatch' else 'failed' end;
  end if;

  update app.sourcing_provider_attempts set state=state_value,
    possible_dispatch_at=case when state_value='failed_before_dispatch' then null else possible_dispatch_at end,
    completed_at=now_value,updated_at=now_value,usage_outcome=usage_value,
    credits_used_milli=case when usage_value='known' then credits end,
    provider_request_id=case when dispatched then p_result->>'providerRequestId' end,
    error_code=case when state_value='succeeded' then null else coalesce(p_result->>'errorCode',error_value) end
  where id=attempt.id returning * into attempt;
  update app.sourcing_enrichment_work_items set state=item_state,
    enriched_profile_snapshot_id=case when item_state='loaded' then snapshot_id end,
    error_code=case when item_state in ('identity_mismatch','unknown','failed') then error_value end,
    completed_at=now_value,updated_at=now_value
  where id=item_record.id returning * into item_record;

  if state_value='succeeded' then
    perform private.complete_provider_effect('provider_effect:crust','v1|enrichment|'||attempt.id::text,
      p_result->>'providerRequestId','enrichment_call');
  elsif state_value='unknown' then
    perform private.mark_provider_effect_ambiguous('provider_effect:crust','v1|enrichment|'||attempt.id::text,
      'provider_call_ambiguous');
  else
    perform private.fail_provider_effect('provider_effect:crust','v1|enrichment|'||attempt.id::text,
      coalesce(p_result->>'errorCode',error_value));
  end if;

  if item_record.phase='dev_platform' then
    stage2_value:=private.register_sourcing_stage_2_evaluation(item_record.id,
      coalesce(item_record.enriched_profile_snapshot_id,item_record.base_profile_snapshot_id),now_value);
  elsif item_state='loaded' then
    if private.sourcing_enriched_profile_is_thin(snapshot_value)
      and private.role_marks_engineering(run_record.role_id,run_record.role_brain_version_id)
      and (select pg_catalog.count(*) from app.sourcing_enrichment_work_items dev_row
        where dev_row.sourcing_run_id=item_record.sourcing_run_id and dev_row.phase='dev_platform')
        <policy_record.github_enrich_maximum_per_run then
      insert into app.sourcing_enrichment_work_items(
        sourcing_run_id,sourcing_run_result_id,role_id,company_id,person_id,candidacy_id,
        phase,source,selection_rank,enrichment_policy_id,authorization_id,base_profile_snapshot_id,
        correlation_id,created_at,updated_at
      ) values (
        item_record.sourcing_run_id,item_record.sourcing_run_result_id,item_record.role_id,
        item_record.company_id,item_record.person_id,item_record.candidacy_id,'dev_platform',
        item_record.source,null,item_record.enrichment_policy_id,item_record.authorization_id,
        snapshot_id,item_record.correlation_id,now_value,now_value
      ) on conflict(sourcing_run_result_id,phase) do nothing;
      stage2_value:='awaiting_dev_platform';
    else
      stage2_value:=private.register_sourcing_stage_2_evaluation(item_record.id,snapshot_id,now_value);
    end if;
  elsif item_state in ('not_found','redacted','identity_mismatch') then
    update app.sourcing_enrichment_work_items set stage_2_state='unavailable',updated_at=now_value
      where id=item_record.id;
  end if;

  update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=now_value,
    cooldown_until=case when retry_ms is null then cooldown_until
      else greatest(cooldown_until,now_value+retry_ms*interval '1 millisecond') end
  where endpoint='profile' and attempt_id=attempt.id and permit_id=attempt.permit_id;
  if retry_ms is not null then
    update app.crust_token_rate_gate set cooldown_until=greatest(cooldown_until,
      now_value+retry_ms*interval '1 millisecond') where singleton;
  end if;
  if credits is not null and credits>attempt.max_credits_milli and connection.id is not null then
    update app.provider_connections set config_json=(config_json-'sourcingProfileBillingV1')
      ||pg_catalog.jsonb_build_object('sourcingProfileBillingV1',pg_catalog.jsonb_build_object(
        'schemaVersion',1,'attemptId',attempt.id,'maximumCreditsMilli',attempt.max_credits_milli,
        'creditsUsedMilli',credits,'observedAt',private.enrichment_timestamp(now_value))),updated_at=now_value
    where id=connection.id;
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled','attemptState',state_value,
    'itemState',item_state,'stage2',stage2_value);
end
$function$;

-- Worker-only bounded recovery: expired calling attempts become terminal
-- unknown under the admission lock order, and Runs with pending work are
-- returned so their IDs-only request can be re-sent. Nothing is re-dispatched.
create function private.recover_sourcing_enrichment_work(
  p_maximum_runs integer,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare candidate record; stale_attempt app.sourcing_provider_attempts%rowtype;
  run_record app.sourcing_runs%rowtype; event_row app.outbox_events%rowtype;
  expired_count integer:=0; runs_json jsonb:='[]'::jsonb;
  now_value timestamptz:=pg_catalog.clock_timestamp(); pending_value integer;
begin
  if p_maximum_runs is null or p_maximum_runs not between 1 and 25 or p_correlation_id is null then
    raise exception using errcode='22023',message='Enrichment recovery requires a bounded batch.';
  end if;
  for candidate in
    select item_row.sourcing_run_id,item_row.role_id,item_row.company_id
    from app.sourcing_enrichment_work_items item_row
    join app.sourcing_runs run_row on run_row.id=item_row.sourcing_run_id
    where run_row.status='evaluating' and item_row.state in ('pending','calling')
      and not exists(
        select 1 from app.sourcing_provider_attempts recent_attempt
        join app.sourcing_enrichment_work_items recent_item on recent_item.id=recent_attempt.work_id
        where recent_attempt.work_kind='enrichment'
          and recent_item.sourcing_run_id=item_row.sourcing_run_id
          and (recent_attempt.created_at>now_value-interval '5 minutes'
            or (recent_attempt.state='calling' and recent_attempt.lease_expires_at>now_value)))
      and item_row.updated_at<=now_value-interval '2 minutes'
    group by item_row.sourcing_run_id,item_row.role_id,item_row.company_id
    order by pg_catalog.min(item_row.updated_at),item_row.sourcing_run_id
    limit p_maximum_runs
  loop
    perform 1 from app.companies where id=candidate.company_id for update;
    perform 1 from app.roles where id=candidate.role_id for update;
    select * into run_record from app.sourcing_runs where id=candidate.sourcing_run_id for update skip locked;
    continue when run_record.id is null or run_record.status<>'evaluating';
    perform private.lock_sourcing_endpoint_permit('profile');
    perform private.admit_crust_token_rate(pg_catalog.gen_random_uuid(),'profile',null,false);
    perform 1 from app.provider_connections
      where provider='crust' and scope_type='global' and scope_key='global' for update;
    for stale_attempt in select attempt_row.* from app.sourcing_provider_attempts attempt_row
      join app.sourcing_enrichment_work_items stale_item on stale_item.id=attempt_row.work_id
      where attempt_row.work_kind='enrichment' and stale_item.sourcing_run_id=run_record.id
        and attempt_row.state='calling' and attempt_row.lease_expires_at<=now_value
      order by attempt_row.id for update of attempt_row
    loop
      perform private.release_sourcing_enrichment_calling_attempt(stale_attempt,now_value);
      expired_count:=expired_count+1;
    end loop;
    select pg_catalog.count(*)::integer into pending_value from app.sourcing_enrichment_work_items
      where sourcing_run_id=run_record.id and state='pending';
    select * into event_row from app.outbox_events
      where aggregate_type='sourcing_run' and aggregate_id=run_record.id
        and event_type='provena/sourcing-run.enrich.requested.v1'
      order by created_at desc,id desc limit 1;
    if pending_value>0 and event_row.id is not null then
      runs_json:=runs_json||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'sourcingRunId',run_record.id,'roleId',candidate.role_id,'companyId',candidate.company_id,
        'completionRevision',run_record.completion_revision,'pendingCount',pending_value,
        'outboxEventId',event_row.id,'causationId',event_row.causation_id,
        'correlationId',event_row.correlation_id));
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','recovered',
    'expiredCallingCount',expired_count,'runs',runs_json);
end
$function$;

-- Shared by the results page and the Member request: whether the Run can take
-- another enrichment and at what server price.
create function private.sourcing_enrichment_request_context(p_sourcing_run_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare run_record app.sourcing_runs%rowtype; job app.sourcing_run_jobs%rowtype;
  policy_record app.sourcing_enrichment_policies%rowtype;
  scoring_record app.sourcing_scoring_cost_policies%rowtype; engineering boolean;
begin
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  if run_record.id is null or job.job_run_id is null then return null; end if;
  select * into policy_record from app.sourcing_enrichment_policies
    where activated_at is not null and retired_at is null;
  select * into scoring_record from app.sourcing_scoring_cost_policies where id=job.scoring_cost_policy_id;
  engineering:=private.role_marks_engineering(run_record.role_id,run_record.role_brain_version_id);
  return pg_catalog.jsonb_build_object(
    'companyId',job.company_id,
    'policyId',policy_record.id,
    'runReason',case
      when policy_record.id is null or scoring_record.id is null then 'policy_unavailable'
      when run_record.source<>'crust_search' or run_record.status in ('failed','cancelled')
        or not private.sourcing_run_reads_enriched_evidence(run_record.id) then 'not_eligible'
      when exists(select 1 from app.sourcing_runs newer where newer.role_id=run_record.role_id
        and newer.run_number>run_record.run_number) then 'not_latest'
      when run_record.status<>'completed' or exists(select 1 from app.sourcing_runs active_run
        where active_run.role_id=run_record.role_id and active_run.id<>run_record.id
          and active_run.source='crust_search'
          and active_run.status in ('queued','running','evaluating','partially_completed')) then 'run_active'
      else 'available' end,
    'priceMilliCredits',case when policy_record.id is null then null
      else policy_record.profile_milli_credits_per_call
        +case when engineering then policy_record.dev_platform_milli_credits_per_call else 0 end end,
    'scoringReservationMilliUsd',scoring_record.reserved_cost_milli_usd_per_attempt);
end
$function$;

create function private.sourcing_run_result_enrichment_json(
  p_context jsonb,p_sourcing_run_result_id uuid
)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare result_record app.sourcing_run_results%rowtype;
  profile_item app.sourcing_enrichment_work_items%rowtype;
  dev_item app.sourcing_enrichment_work_items%rowtype;
  stage_two app.sourcing_evaluation_work_items%rowtype;
  stage_one_status text; url_present boolean; reason text; generation_value integer;
  enriched_json jsonb;
begin
  select * into result_record from app.sourcing_run_results where id=p_sourcing_run_result_id;
  if result_record.id is null or p_context is null then return null; end if;
  select * into profile_item from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=result_record.id and phase='profile';
  select * into dev_item from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=result_record.id and phase='dev_platform';
  select * into stage_two from app.sourcing_evaluation_work_items
    where sourcing_run_result_id=result_record.id and evidence_stage=2;
  select status into stage_one_status from app.sourcing_evaluation_work_items
    where sourcing_run_result_id=result_record.id and evidence_stage=1;
  select snapshot_row.profile_json#>>'{professionalNetworkProfileUrl,availability}'='present'
    into url_present from app.person_profile_snapshots snapshot_row
    where snapshot_row.id=result_record.profile_snapshot_id and snapshot_row.person_id=result_record.person_id;
  reason:=p_context->>'runReason';
  if reason='available' then
    if result_record.eligibility<>'eligible' or stage_one_status is distinct from 'succeeded'
      or not coalesce(url_present,false) then reason:='not_eligible';
    elsif private.find_person_suppression((p_context->>'companyId')::uuid,result_record.person_id) is not null then
      reason:='suppressed';
    elsif profile_item.id is null then generation_value:=1;
    elsif profile_item.state in ('pending','calling') or dev_item.state in ('pending','calling')
      or stage_two.status in ('awaiting_prompt','pending','processing') then reason:='in_progress';
    elsif profile_item.state in ('loaded','not_found','redacted','identity_mismatch') then
      reason:='already_enriched';
    elsif profile_item.generation>=2 then reason:='replacement_exhausted';
    else generation_value:=2;
    end if;
  end if;
  select snapshot_row.profile_json into enriched_json from app.person_profile_snapshots snapshot_row
    where snapshot_row.id=coalesce(
      case when dev_item.state='loaded' then dev_item.enriched_profile_snapshot_id end,
      case when profile_item.state='loaded' then profile_item.enriched_profile_snapshot_id end)
      and snapshot_row.person_id=result_record.person_id;
  return pg_catalog.jsonb_build_object(
    'state',coalesce(profile_item.state,'not_requested'),
    'source',profile_item.source,
    'generation',profile_item.generation,
    'devPlatformState',dev_item.state,
    'stage2Status',case when stage_two.id is not null then stage_two.status
      when profile_item.stage_2_state='unavailable' then 'unavailable'
      else 'not_registered' end,
    'enrichedProfileSnapshot',enriched_json,
    'request',pg_catalog.jsonb_build_object(
      'available',reason='available',
      'reason',reason,
      'generation',case when reason='available' then generation_value end,
      'priceMilliCredits',case when reason='available' then p_context->'priceMilliCredits' end,
      'scoringReservationMilliUsd',case when reason='available' then p_context->'scoringReservationMilliUsd' end));
end
$function$;

-- Active-Member request to enrich one exact result of the latest completed
-- Crust Run, at the server price the Member confirmed. One replacement follows
-- an unsuccessful or skipped first request; suppression is rechecked under lock.
create function private.request_candidate_enrichment(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_sourcing_run_id uuid,
  p_sourcing_run_result_id uuid,p_expected_price_milli_credits bigint,
  p_expected_scoring_reservation_milli_usd bigint,p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare member_record app.members%rowtype; role_record app.roles%rowtype;
  company_record app.companies%rowtype; run_record app.sourcing_runs%rowtype;
  result_record app.sourcing_run_results%rowtype; existing app.sourcing_enrichment_authorizations%rowtype;
  item_record app.sourcing_enrichment_work_items%rowtype; context jsonb; row_state jsonb;
  generation_value integer; authorization_id_value uuid:=pg_catalog.gen_random_uuid();
  event_id uuid:=pg_catalog.gen_random_uuid(); now_value timestamptz:=pg_catalog.clock_timestamp();
  revision_value bigint;
begin
  select * into member_record from app.members
    where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active';
  if member_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  if p_role_id is null or p_sourcing_run_id is null or p_sourcing_run_result_id is null
    or p_idempotency_key is null or p_correlation_id is null
    or p_expected_price_milli_credits is null or p_expected_scoring_reservation_milli_usd is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into role_record from app.roles where id=p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_record from app.companies where id=role_record.company_id for update;
  select * into role_record from app.roles where id=p_role_id for update;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id and role_id=p_role_id for update;
  select * into result_record from app.sourcing_run_results
    where id=p_sourcing_run_result_id and sourcing_run_id=p_sourcing_run_id and role_id=p_role_id;
  if run_record.id is null or result_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into existing from app.sourcing_enrichment_authorizations
    where authorized_by_member_id=member_record.id and idempotency_key=p_idempotency_key;
  if existing.id is not null then
    if existing.sourcing_run_result_id<>p_sourcing_run_result_id then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','idempotency_conflict'); end if;
    select * into item_record from app.sourcing_enrichment_work_items
      where sourcing_run_result_id=p_sourcing_run_result_id and phase='profile';
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'enrichmentWorkItemId',item_record.id,'generation',existing.generation,
      'completionRevision',existing.next_completion_revision);
  end if;
  if company_record.status<>'active' or company_record.archived_at is not null
    or role_record.status<>'active' or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  context:=private.sourcing_enrichment_request_context(run_record.id);
  row_state:=private.sourcing_run_result_enrichment_json(context,result_record.id);
  if row_state is null or row_state#>>'{request,available}'<>'true' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
      coalesce(row_state#>>'{request,reason}','not_eligible'));
  end if;
  if (row_state#>>'{request,priceMilliCredits}')::bigint<>p_expected_price_milli_credits
    or (row_state#>>'{request,scoringReservationMilliUsd}')::bigint<>p_expected_scoring_reservation_milli_usd then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','price_changed'); end if;
  generation_value:=(row_state#>>'{request,generation}')::integer;
  revision_value:=run_record.completion_revision;

  insert into app.outbox_events(
    id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,causation_id
  ) values (
    event_id,'sourcing_run',run_record.id,'provena/sourcing-run.enrich.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',run_record.id,'outboxEventId',event_id,
      'companyId',company_record.id,'roleId',role_record.id,'candidacyId',null,
      'correlationId',p_correlation_id,'causationId',authorization_id_value),
    1,'sourcing:run:'||run_record.id::text||':enrichment:authorization:'||authorization_id_value::text,
    p_correlation_id,authorization_id_value
  );
  insert into app.sourcing_enrichment_authorizations(
    id,sourcing_run_id,role_id,sourcing_run_result_id,person_id,generation,enrichment_policy_id,
    enrichment_increment_milli_credits,scoring_increment_milli_usd,previous_completion_revision,
    next_completion_revision,authorized_by_member_id,idempotency_key,correlation_id,outbox_event_id,
    authorized_at
  ) values (
    authorization_id_value,run_record.id,role_record.id,result_record.id,result_record.person_id,
    generation_value,context->>'policyId',p_expected_price_milli_credits,
    p_expected_scoring_reservation_milli_usd,revision_value,revision_value+1,member_record.id,
    p_idempotency_key,p_correlation_id,event_id,now_value
  );
  select * into item_record from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=result_record.id and phase='profile' for update;
  if item_record.id is null then
    insert into app.sourcing_enrichment_work_items(
      sourcing_run_id,sourcing_run_result_id,role_id,company_id,person_id,candidacy_id,phase,
      source,selection_rank,enrichment_policy_id,authorization_id,generation,base_profile_snapshot_id,
      correlation_id,created_at,updated_at
    ) values (
      run_record.id,result_record.id,role_record.id,company_record.id,result_record.person_id,
      result_record.candidacy_id,'profile','manual',null,context->>'policyId',authorization_id_value,
      generation_value,result_record.profile_snapshot_id,p_correlation_id,now_value,now_value
    ) returning * into item_record;
  else
    update app.sourcing_enrichment_work_items set generation=generation_value,state='pending',
      authorization_id=authorization_id_value,attempt_id=null,error_code=null,completed_at=null,
      updated_at=now_value
    where id=item_record.id returning * into item_record;
  end if;
  perform private.reopen_sourcing_run_for_enrichment(run_record.id,now_value);
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at
  ) values (
    'sourcing_candidate_enrichment_requested','sourcing_run_result',result_record.id,'member',
    member_record.id,p_correlation_id,
    pg_catalog.jsonb_build_object('authorizationId',authorization_id_value,'generation',generation_value,
      'enrichmentIncrementMilliCredits',p_expected_price_milli_credits,
      'scoringIncrementMilliUsd',p_expected_scoring_reservation_milli_usd),
    now_value
  );
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','requested',
    'enrichmentWorkItemId',item_record.id,'generation',generation_value,
    'completionRevision',revision_value+1);
end
$function$;

-- Reconciliation keeps a Run open while enrichment work is pending or calling
-- and appends the automatic enrichment request when a Crust Run completes.
do $patch$
declare definition text; marker text; replacement text;
  newline constant text:=pg_catalog.chr(10);
begin
  definition:=pg_catalog.pg_get_functiondef('private.reconcile_sourcing_run(uuid,uuid)'::regprocedure);
  for marker,replacement in select patch.marker_text,patch.replacement_text from (values
    ('  active_count:=(counts#>>''{scoring,pending}'')::integer'||newline||
     '    +(counts#>>''{scoring,processing}'')::integer;',
     '  active_count:=(counts#>>''{scoring,pending}'')::integer'||newline||
     '    +(counts#>>''{scoring,processing}'')::integer'||newline||
     '    +(select pg_catalog.count(*)::integer from app.sourcing_enrichment_work_items enrichment_row'||newline||
     '      where enrichment_row.sourcing_run_id=p_sourcing_run_id'||newline||
     '        and enrichment_row.state in (''pending'',''calling''));'),
    ('        case when (counts->>''qualified'')::integer>0'||newline||
     '          then ''worker_not_implemented'' else ''no_eligible_signal'' end'||newline||
     '      );',
     '        case when (counts->>''qualified'')::integer>0'||newline||
     '          then ''worker_not_implemented'' else ''no_eligible_signal'' end'||newline||
     '      );'||newline||
     '      perform private.request_automatic_sourcing_enrichment(run_record.id,p_correlation_id);')
  ) patch(marker_text,replacement_text) loop
    if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'A5-21 reconciliation marker mismatch: %',marker;
    end if;
    definition:=pg_catalog.replace(definition,marker,replacement);
  end loop;
  execute definition;

  definition:=pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure);
  for marker,replacement in select patch.marker_text,patch.replacement_text from (values
    ('  pool_size bigint;',
     '  pool_size bigint;'||newline||'  enrichment_context jsonb;'),
    ('  with candidate_rows as (',
     '  enrichment_context:=private.sourcing_enrichment_request_context(run_record.id);'||newline||
     '  with candidate_rows as ('),
    ('    left join app.candidate_evaluations evaluation_row'||newline||
     '      on evaluation_row.sourcing_run_result_id=result_row.id',
     '    left join app.candidate_evaluations evaluation_row'||newline||
     '      on evaluation_row.id=result_row.accepted_evaluation_id'),
    ('      coalesce(evaluation_row.needs_enriched_evidence,false) needs_enriched,',
     '      coalesce(evaluation_row.needs_enriched_evidence,false) needs_enriched,'||newline||
     '      evaluation_row.evidence_stage evidence_stage,'),
    ('      null::numeric evidence_coverage,false needs_enriched,',
     '      null::numeric evidence_coverage,false needs_enriched,null::smallint evidence_stage,'),
    ('        ''quadrant'',quadrant.value,',
     '        ''quadrant'',quadrant.value,'||newline||
     '        ''enrichment'',private.sourcing_run_result_enrichment_json('||newline||
     '          enrichment_context,result_row.id),'),
    ('        ''needsEnrichedEvidenceCount'',pg_catalog.count(*) filter ('||newline||
     '          where summary_row.needs_enriched)::integer,',
     '        ''needsEnrichedEvidenceCount'',pg_catalog.count(*) filter ('||newline||
     '          where summary_row.needs_enriched)::integer,'||newline||
     '        ''enrichedCount'',pg_catalog.count(*) filter ('||newline||
     '          where summary_row.evidence_stage=2)::integer,')
  ) patch(marker_text,replacement_text) loop
    if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'A5-21 results page marker mismatch: %',marker;
    end if;
    definition:=pg_catalog.replace(definition,marker,replacement);
  end loop;
  execute definition;
end
$patch$;

comment on table app.sourcing_enrichment_policies is
  'Immutable, checksummed Stage-2 Person Enrich policies: top K, per-call milli-credit prices, attempt and GitHub bounds, pacing and rule versions. Exactly one is active.';
comment on table app.sourcing_enrichment_work_items is
  'Per result and phase (profile, dev_platform): one Stage-2 Person Enrich intent with its fenced attempt, enriched snapshot and stage-2 scoring registration. Identifiers only.';
comment on table app.sourcing_enrichment_authorizations is
  'Immutable Member authorization for one result enrichment generation at the server price, with the completion revision it reopened.';
comment on column app.sourcing_run_jobs.enrichment_maximum_milli_credits is
  'Pinned automatic Person Enrich reservation ceiling for this Run; zero for Runs that predate enrichment.';
comment on function private.select_sourcing_enrichment_candidates(uuid,integer) is
  'Stage-2 selection in quadrant, score_bp x (5000 + receptivity_bp/2), provider rank and identity order; suppression rechecked.';
comment on function private.register_sourcing_enrichment_work(uuid,uuid,uuid) is
  'Worker-only: freezes the policy-pinned top K for an automatic request and reopens the completed Run.';
comment on function private.admit_sourcing_enrichment_call(uuid,boolean,uuid) is
  'Worker-only: expires stale enrichment calls as unknown, rechecks suppression and budget, and commits calling on the profile permit before HTTP.';
comment on function private.settle_sourcing_enrichment_call(uuid,uuid,jsonb) is
  'Worker-only: settles one exact calling enrichment attempt, stores the enriched snapshot and registers the GitHub follow-up or stage-2 scoring.';
comment on function private.recover_sourcing_enrichment_work(integer,uuid) is
  'Worker-only bounded recovery: expired calls become unknown and Runs with pending enrichment are returned for re-delivery.';
comment on function private.skip_sourcing_enrichment_work(uuid,uuid) is
  'Worker-only: with the Person Enrich gate off, pending enrichment ends skipped_disabled without a provider call.';
comment on function private.request_candidate_enrichment(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid) is
  'Active-Member request to enrich one exact result of the latest completed Crust Run at the confirmed server price; one replacement.';
comment on function private.role_marks_engineering(uuid,uuid) is
  'SQL mirror of roleMarksEngineering (role-engineering-classifier-v1).';
comment on function private.sourcing_enriched_profile_is_thin(jsonb) is
  'SQL mirror of sourcingEnrichedProfileIsThin.';

alter table app.sourcing_enrichment_policies enable row level security;
alter table app.sourcing_enrichment_work_items enable row level security;
alter table app.sourcing_enrichment_authorizations enable row level security;
revoke all privileges on table app.sourcing_enrichment_policies,app.sourcing_enrichment_work_items,
  app.sourcing_enrichment_authorizations
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant select on table app.sourcing_enrichment_policies,app.sourcing_enrichment_work_items,
  app.sourcing_enrichment_authorizations to provena_backup;
create policy sourcing_enrichment_policies_backup_select on app.sourcing_enrichment_policies
  as permissive for select to provena_backup using (true);
create policy sourcing_enrichment_work_items_backup_select on app.sourcing_enrichment_work_items
  as permissive for select to provena_backup using (true);
create policy sourcing_enrichment_authorizations_backup_select on app.sourcing_enrichment_authorizations
  as permissive for select to provena_backup using (true);

revoke all on function
  private.sourcing_enrichment_policy_checksum(text,integer,integer,bigint,bigint,smallint,integer,integer,integer,integer,text,text),
  private.protect_sourcing_enrichment_policy(),
  private.protect_sourcing_enrichment_work_item(),
  private.sourcing_description_exceeds_one_sentence(text),
  private.sourcing_enriched_profile_is_thin(jsonb),
  private.role_marks_engineering(uuid,uuid),
  private.sourcing_enrichment_rank_value(numeric,integer),
  private.sourcing_dev_platform_evidence_valid(jsonb),
  private.select_sourcing_enrichment_candidates(uuid,integer),
  private.sourcing_enrichment_counts(uuid),
  private.reopen_sourcing_run_for_enrichment(uuid,timestamptz),
  private.register_sourcing_stage_2_evaluation(uuid,uuid,timestamptz),
  private.finish_sourcing_dev_platform_item(uuid,timestamptz),
  private.release_sourcing_enrichment_calling_attempt(app.sourcing_provider_attempts,timestamptz),
  private.request_automatic_sourcing_enrichment(uuid,uuid),
  private.sourcing_run_candidate_signals_settled(uuid),
  private.request_sourcing_run_enrichment(uuid,uuid),
  private.register_sourcing_enrichment_work(uuid,uuid,uuid),
  private.skip_sourcing_enrichment_work(uuid,uuid),
  private.admit_sourcing_enrichment_call(uuid,boolean,uuid),
  private.insert_sourcing_enriched_snapshot(uuid,uuid,jsonb,text,timestamptz),
  private.settle_sourcing_enrichment_call(uuid,uuid,jsonb),
  private.recover_sourcing_enrichment_work(integer,uuid),
  private.sourcing_enrichment_request_context(uuid),
  private.sourcing_run_result_enrichment_json(jsonb,uuid),
  private.request_candidate_enrichment(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid)
  from public,anon,authenticated,provena_web,provena_worker;
grant execute on function
  private.request_sourcing_run_enrichment(uuid,uuid),
  private.register_sourcing_enrichment_work(uuid,uuid,uuid),
  private.skip_sourcing_enrichment_work(uuid,uuid),
  private.admit_sourcing_enrichment_call(uuid,boolean,uuid),
  private.settle_sourcing_enrichment_call(uuid,uuid,jsonb),
  private.recover_sourcing_enrichment_work(integer,uuid)
  to provena_worker;
grant execute on function
  private.request_candidate_enrichment(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid)
  to provena_web;

reset search_path;
reset role;
commit;
