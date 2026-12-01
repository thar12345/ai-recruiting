begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-788. Running a role_personas cycle's planned searches: the one paid call of each, the code
-- check of every returned profile against the persona that asked for it, and the storage of the
-- survivors as results awaiting judgement.
--
-- The plan of PRO-787 saved each search before any spend. This migration lets a search be sent and
-- settled, and keeps every safety rule in SQL, so a bug in the step cannot send a search twice,
-- store somebody a Company asked not to contact, or pass a cap.
--
-- 1. Persona searches gain a claim token and a lease, written only by the dispatch door, and the
--    columns of what came back: how many people, what was dropped and why, how many were stored.
-- 2. Results may now come from a persona search: a result links exactly one kind of search, a
--    persona result links the persona version that found it, and a market find has no target
--    company. A result of the per-company engine keeps both links and its target.
-- 3. Helpers: the blocker of a dispatch, the interrupt of a lapsed one, why a planned search is no
--    longer sent, and the employers no persona may find.
-- 4. private.autonomous_sourcing_cycle_spend(uuid) is replaced whole with the same signature and
--    shape: the body the persona writer left, plus the persona searches' charge and calls.
-- 5. Four worker doors: claim the next search, mark it dispatched, persist what it returned, and
--    settle a call that stored nothing.
--
-- Nothing calls the doors yet: the round job of a later ticket does, and no provider is called here.
--
-- Locks. Every door takes the Company for share, the Role for no key update, the cycle for update
-- and then the search for update, the order of the persona writer and the plan. The Role is locked
-- because a normal sourcing search request takes it before it reads the active run, so a dispatch
-- and a normal search serialise on it. A persist then takes the people rows, the snapshot for
-- share (the redaction job's meeting point), the persona's counters and the search's yield.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_table text;
  required_function text;
  inflight_definition text;
  spend_definition text;
begin
  foreach required_table in array array[
    'app.roles', 'app.companies', 'app.autonomous_sourcing_cycles',
    'app.autonomous_sourcing_settings', 'app.autonomous_sourcing_policy_versions',
    'app.autonomous_sourcing_target_companies', 'app.autonomous_sourcing_exclusions',
    'app.autonomous_sourcing_results', 'app.autonomous_sourcing_role_personas',
    'app.autonomous_sourcing_role_persona_versions',
    'app.autonomous_sourcing_role_persona_companies',
    'app.autonomous_sourcing_cycle_role_personas', 'app.autonomous_sourcing_persona_searches',
    'app.autonomous_sourcing_search_yields', 'app.provider_connections',
    'app.person_profile_snapshots', 'app.schema_revisions']::text[] loop
    if pg_catalog.to_regclass(required_table) is null then
      raise exception 'The persona search run prerequisites are missing: %.', required_table;
    end if;
  end loop;
  foreach required_function in array array[
    'private.autonomous_sourcing_persona_search_company_skip(uuid, uuid)',
    'private.autonomous_sourcing_persona_search_headroom(uuid)',
    'private.not_send_autonomous_sourcing_persona_search(uuid, text)',
    'private.guard_autonomous_sourcing_persona_search()',
    'private.autonomous_sourcing_profile_current_employer(jsonb)',
    'private.autonomous_sourcing_exclusion_matches(uuid, text, text, text, uuid, text, text, text, text)',
    'private.autonomous_sourcing_company_name_key(text)',
    'private.autonomous_sourcing_company_domain_key(text)',
    'private.autonomous_sourcing_search_reserve_micro_usd(integer)',
    'private.autonomous_sourcing_counts_are_valid(jsonb, text[])',
    'private.autonomous_sourcing_month_spend_micro_usd(uuid)',
    'private.is_search_run_source(app.run_source)',
    'private.normalize_linkedin_url(text)',
    'private.normalize_email(text)',
    'private.find_person_suppression(uuid, uuid)',
    'private.resolve_candidate_names(text, text, text)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The persona search run prerequisites are missing: %.', required_function;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
      and constraint_row.conname = 'autonomous_sourcing_persona_searches_failure_reason_check')
  then
    raise exception 'The persona search run prerequisites are missing: the failure reason check.';
  end if;

  -- The spend helper is replaced whole below, so its live text must be the one this migration was
  -- written against: with the stage lookups' and the persona writer's terms, and without the
  -- persona searches'. The in-flight helper must already count the persona searches.
  spend_definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_cycle_spend(uuid)'::pg_catalog.regprocedure);
  inflight_definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(spend_definition, 'autonomous_sourcing_stage_lookups') = 0
    or pg_catalog.strpos(spend_definition, 'autonomous_sourcing_judgement_batches') = 0
    or pg_catalog.strpos(spend_definition, 'autonomous_sourcing_persona_runs') = 0
    or pg_catalog.strpos(spend_definition, 'autonomous_sourcing_persona_searches') <> 0
    or pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_persona_searches') = 0
  then
    raise exception 'The persona search run found an unexpected spend helper definition.';
  end if;

  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
        and attribute_row.attname in (
          'claim_token', 'lease_expires_at', 'returned_count', 'drop_counts_json', 'profiles_found')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
        and attribute_row.attname in ('persona_search_id', 'role_persona_version_id')
        and not attribute_row.attisdropped)
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_persona_search(uuid)') is not null
  then
    raise exception 'The persona search run objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Persona searches: the lease of a send and what came back
-- ---------------------------------------------------------------------------

-- The guard of PRO-787 refuses a change of the plan columns and any backward move of the status.
-- These are not plan columns, so it stays as it is. It also allows no move from dispatched to
-- not_sent, so a call refused before any request was made is settled as failed with its provider code.
alter table app.autonomous_sourcing_persona_searches
  add column claim_token uuid,
  add column lease_expires_at timestamptz,
  add column returned_count integer,
  add column drop_counts_json jsonb,
  add column profiles_found integer not null default 0,
  drop constraint autonomous_sourcing_persona_searches_failure_reason_check,
  add constraint autonomous_sourcing_persona_searches_failure_reason_check check (
    failure_reason is null or failure_reason in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'search_interrupted', 'search_outcome_unknown', 'results_not_stored',
      'query_refused', 'cycle_cap_reached', 'monthly_cap_reached', 'not_enabled',
      'role_inactive', 'not_reached', 'configuration_unavailable',
      'target_removed', 'company_excluded', 'persona_retired', 'company_dropped')),
  add constraint autonomous_sourcing_persona_searches_claim_check check (
    (claim_token is null) = (lease_expires_at is null)
    and (claim_token is not null) = (status = 'dispatched')),
  add constraint autonomous_sourcing_persona_searches_returned_check check (
    returned_count is null or returned_count >= 0),
  add constraint autonomous_sourcing_persona_searches_drop_counts_check check (
    drop_counts_json is null or private.autonomous_sourcing_counts_are_valid(
      drop_counts_json, array[
        'quarantined', 'employer', 'excludedEmployer', 'title', 'location', 'experience',
        'tenure', 'pastEmployer', 'education', 'suppressed', 'pipeline', 'duplicate',
        'identityConflict', 'redactedProfile'])),
  add constraint autonomous_sourcing_persona_searches_persisted_check check (
    (status = 'persisted') = (returned_count is not null and drop_counts_json is not null)),
  add constraint autonomous_sourcing_persona_searches_profiles_found_check check (
    profiles_found >= 0 and (profiles_found = 0 or status = 'persisted'));

comment on column app.autonomous_sourcing_persona_searches.claim_token is
  'PRO-788. The fence of a send, written only by the dispatch door at the moment it marks the search dispatched and cleared when the search is settled. The step that holds it is the only one whose persist is accepted. Present exactly while the status is dispatched.';
comment on column app.autonomous_sourcing_persona_searches.lease_expires_at is
  'PRO-788. When a dispatched search is read as lost: 660 seconds after the dispatch, longer than the call''s own deadline. The next claim of the cycle settles a dispatched search past it as ambiguous and charges the reserve, so a crashed worker never leaves a search that is sent again. Null with the claim token.';
comment on column app.autonomous_sourcing_persona_searches.returned_count is
  'PRO-788. How many profiles Exa returned, before any check. Null until persisted.';
comment on column app.autonomous_sourcing_persona_searches.drop_counts_json is
  'PRO-788. Counts only, never an identity: how many returned profiles were not stored and why: quarantined (unreadable), the first code check each failed (employer, excludedEmployer, title, location, experience, tenure, pastEmployer, education), and what storage dropped (suppressed, pipeline, duplicate, identityConflict, redactedProfile). A person on a do-not-contact list is a number here and nothing else. Null until persisted.';
comment on column app.autonomous_sourcing_persona_searches.profiles_found is
  'PRO-788. How many results the persisted search stored. Zero for every other status.';
comment on column app.autonomous_sourcing_persona_searches.failure_reason is
  'PRO-787, PRO-788. A closed reason code: the per-company search''s codes, persona_retired for a planned search whose persona a Member retired before it was sent, and company_dropped for one whose company the stage rule or another rule dropped after the plan was saved. Null for planned, dispatched and persisted searches.';

create index autonomous_sourcing_persona_searches_lease_idx
  on app.autonomous_sourcing_persona_searches (cycle_id, lease_expires_at)
  where status = 'dispatched';

-- ---------------------------------------------------------------------------
-- 2. Results: a persona search may be the one that found a person
-- ---------------------------------------------------------------------------

-- A result of the per-company engine links its search and its target company and nothing else. A
-- result of a persona search links that search and the persona version that asked for it, and has a
-- target company only when the search named one: a market find names none. A check cannot read the
-- cycle's mode, so a per-company result keeping its target is stated through its search link.
alter table app.autonomous_sourcing_results
  alter column search_id drop not null,
  alter column target_company_id drop not null,
  add column persona_search_id uuid,
  add column role_persona_version_id uuid,
  add constraint autonomous_sourcing_results_persona_search_fkey
    foreign key (persona_search_id, role_id)
    references app.autonomous_sourcing_persona_searches (id, role_id) on delete restrict,
  add constraint autonomous_sourcing_results_persona_version_fkey
    foreign key (role_persona_version_id, role_id)
    references app.autonomous_sourcing_role_persona_versions (id, role_id) on delete restrict,
  add constraint autonomous_sourcing_results_search_source_check check (
    (search_id is null) <> (persona_search_id is null)),
  add constraint autonomous_sourcing_results_persona_version_check check (
    (persona_search_id is null) = (role_persona_version_id is null)),
  add constraint autonomous_sourcing_results_old_search_target_check check (
    search_id is null or target_company_id is not null);

comment on table app.autonomous_sourcing_results is
  'PRO-631, PRO-788. A person a search found for a Role, one row per Role and person, so nobody is shown twice. It links to the shared person and profile snapshot rather than copying them, and to the one search that found it: a per-company search, with its target company, or a persona search, with the persona version that asked for it and the target company only when the search named one. status tracks the judge: awaiting_judgement, queued for review, hidden (judged no), or not_judged after invalid judge output. Personal data lives only in the linked person and snapshot rows.';
comment on column app.autonomous_sourcing_results.search_id is
  'PRO-631, PRO-788. The per-company search that found the person. Null exactly when persona_search_id is set.';
comment on column app.autonomous_sourcing_results.target_company_id is
  'PRO-631, PRO-788. The target company the finding search named. Required for a per-company result; null for a market find of a persona search, which names no company.';
comment on column app.autonomous_sourcing_results.persona_search_id is
  'PRO-788. The persona search that found the person. Null exactly when search_id is set.';
comment on column app.autonomous_sourcing_results.role_persona_version_id is
  'PRO-788. The persona version the finding persona search ran: the version the code check read. Set exactly when persona_search_id is set.';

create index autonomous_sourcing_results_persona_search_idx
  on app.autonomous_sourcing_results (persona_search_id)
  where persona_search_id is not null;

-- The counters of a persona are written by the persist door of this migration.
comment on column app.autonomous_sourcing_role_personas.found_count is
  'PRO-783, PRO-788. People the persona''s searches returned, before any check. Raised by the persist door of a persona search.';
comment on column app.autonomous_sourcing_role_personas.code_passed_count is
  'PRO-783, PRO-788. People of those that passed the code check of the persona''s spec and every storage filter, so each is a result awaiting judgement. Raised by the persist door of a persona search.';

-- ---------------------------------------------------------------------------
-- 3. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Why a persona search may not be sent right now, or null: the first rule that applies. A normal
-- sourcing search active on the Role is not a refusal: the engine waits and asks again. The reserve
-- is checked against the room both caps leave once every dispatched search of the cycle and every
-- call in flight of the Role has held its own.
create function private.autonomous_sourcing_persona_search_blocker(
  p_cycle_id uuid,
  p_reserve bigint
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  headroom_record record;
begin
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  if cycle_record.id is null or p_reserve is null or p_reserve < 0 then
    return 'role_inactive';
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = cycle_record.role_id;
  if settings_record.role_id is null
    or settings_record.persona_mode <> 'role_personas'
    or cycle_record.persona_mode <> 'role_personas'
    or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return 'not_enabled';
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = cycle_record.role_id;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  if role_record.id is null
    or role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return 'role_inactive';
  end if;

  select headroom_row.cycle_micro_usd, headroom_row.month_micro_usd into headroom_record
  from private.autonomous_sourcing_persona_search_headroom(p_cycle_id) as headroom_row;
  if headroom_record.cycle_micro_usd is null or p_reserve > headroom_record.cycle_micro_usd then
    return 'cycle_cap_reached';
  end if;
  if p_reserve > headroom_record.month_micro_usd then
    return 'monthly_cap_reached';
  end if;

  if exists (
    select 1 from app.sourcing_runs as run_row
    where run_row.role_id = cycle_record.role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status)
  ) then
    return 'waiting';
  end if;
  return null;
end
$function$;

-- A search a crash left dispatched may or may not have reached the provider, so it is charged its
-- reserve and is never sent again. With p_lapsed_only only the searches whose lease has lapsed are
-- settled, which is what the claim door does; the round's end and a dead letter settle every one.
create function private.interrupt_autonomous_sourcing_persona_searches(
  p_cycle_id uuid,
  p_lapsed_only boolean
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  dispatched record;
  interrupted_count integer := 0;
  interrupted_cost bigint := 0;
begin
  for dispatched in
    select search_row.id, search_row.reserve_micro_usd
    from app.autonomous_sourcing_persona_searches as search_row
    where search_row.cycle_id = p_cycle_id
      and search_row.status = 'dispatched'
      and (not coalesce(p_lapsed_only, false)
        or search_row.lease_expires_at <= pg_catalog.transaction_timestamp())
    order by search_row.id
    for update
  loop
    update app.autonomous_sourcing_persona_searches as search_row set
      status = 'ambiguous',
      failure_reason = 'search_interrupted',
      cost_micro_usd = dispatched.reserve_micro_usd,
      cost_reported = false,
      claim_token = null,
      lease_expires_at = null,
      settled_at = pg_catalog.transaction_timestamp(),
      lock_version = search_row.lock_version + 1
    where search_row.id = dispatched.id;
    interrupted_count := interrupted_count + 1;
    interrupted_cost := interrupted_cost + dispatched.reserve_micro_usd;
  end loop;

  if interrupted_count > 0 then
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + interrupted_cost,
      searches_count = cycle_row.searches_count + interrupted_count,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = p_cycle_id;
  end if;
  return interrupted_count;
end
$function$;

-- Why a planned search is no longer sent, or null: a Member retired its persona, or its company is
-- no longer searchable (removed, excluded, the client, dropped by the stage rule or another rule, or
-- not looked up). A market search names no company, so only its persona can stop it.
create function private.autonomous_sourcing_persona_search_skip_reason(p_search_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  search_record app.autonomous_sourcing_persona_searches%rowtype;
  persona_status text;
  company_reason text;
begin
  select search_row.* into search_record
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.id = p_search_id;
  if search_record.id is null then
    return null;
  end if;
  select persona_row.status into persona_status
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.id = search_record.persona_id and persona_row.role_id = search_record.role_id;
  if persona_status is distinct from 'active' then
    return 'persona_retired';
  end if;
  if search_record.scope = 'market' then
    return null;
  end if;
  company_reason := private.autonomous_sourcing_persona_search_company_skip(
    search_record.role_id, search_record.target_company_id);
  return case company_reason
    when 'removed' then 'target_removed'
    when 'excluded' then 'company_excluded'
    when 'client' then 'company_excluded'
    when 'stage_dropped' then 'company_dropped'
    when 'dropped' then 'company_dropped'
    when 'not_searchable' then 'company_dropped'
  end;
end
$function$;

-- The employers no persona may find, as the rules the exclusion match reads: the client itself, by
-- the Company's name and website, then every active exclusion of the Role, oldest first. A person
-- whose current employer one of them covers is never stored. The client is added here because a
-- Role that moved to the role_personas mode never passed through the switch that records it.
create function private.autonomous_sourcing_role_blocked_employers(p_role_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_agg(rule.item order by rule.rank, rule.created_at, rule.id)
  from (
    select 0 as rank, null::timestamptz as created_at, null::uuid as id,
      pg_catalog.jsonb_build_object(
        'targetCompanyId', null,
        'providerCompanyId', null,
        'domain', private.autonomous_sourcing_company_domain_key(company_row.primary_domain::text),
        'name', pg_catalog.left(pg_catalog.btrim(company_row.name), 300)) as item
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
    union all
    select 1, exclusion_row.created_at, exclusion_row.id,
      pg_catalog.jsonb_build_object(
        'targetCompanyId', exclusion_row.target_company_id,
        'providerCompanyId', exclusion_row.provider_company_id,
        'domain', exclusion_row.domain,
        'name', exclusion_row.display_name)
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = p_role_id and exclusion_row.lifted_at is null
  ) as rule
$function$;

-- ---------------------------------------------------------------------------
-- 4. One cycle's spend, with the persona searches' term
-- ---------------------------------------------------------------------------

-- The live body, with the stage lookups' term and the persona writer's terms, and one term added:
-- the persona searches' charge joins the searches' (a search's cost is the provider's figure or its
-- reserve, so the cap counts it either way) and a dispatched persona search is a call in flight.
-- The two charged amounts still add up to cycles.cost_micro_usd.
create or replace function private.autonomous_sourcing_cycle_spend(p_cycle_id uuid)
returns table (
  exa_charged bigint,
  exa_known bigint,
  exa_unknown integer,
  ai_charged bigint,
  ai_known bigint,
  ai_unknown integer,
  calls_in_flight integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    searches.charged_value + lookups.charged_value,
    searches.known_value + lookups.known_value,
    searches.unknown_value + lookups.unknown_value,
    agents.charged_value,
    agents.known_value,
    agents.unknown_value,
    flight.call_count
  from (
    select
      coalesce(pg_catalog.sum(search_row.cost_micro_usd), 0)::bigint as charged_value,
      coalesce(pg_catalog.sum(search_row.cost_micro_usd) filter (
        where search_row.cost_reported), 0)::bigint as known_value,
      (pg_catalog.count(*) filter (where search_row.cost_reported is false))::integer
        as unknown_value
    from (
      select company_search.cost_micro_usd as cost_micro_usd,
        company_search.cost_reported as cost_reported
      from app.autonomous_sourcing_searches as company_search
      where company_search.cycle_id = p_cycle_id
      union all
      select persona_search.cost_micro_usd, persona_search.cost_reported
      from app.autonomous_sourcing_persona_searches as persona_search
      where persona_search.cycle_id = p_cycle_id
    ) as search_row
  ) as searches
  cross join (
    select
      coalesce(pg_catalog.sum(lookup_row.cost_micro_usd), 0)::bigint as charged_value,
      coalesce(pg_catalog.sum(lookup_row.cost_micro_usd) filter (
        where lookup_row.cost_reported), 0)::bigint as known_value,
      (pg_catalog.count(*) filter (where lookup_row.cost_reported is false))::integer
        as unknown_value
    from (
      select company_lookup.cost_micro_usd as cost_micro_usd,
        company_lookup.cost_reported as cost_reported
      from app.autonomous_sourcing_company_lookups as company_lookup
      where company_lookup.cycle_id = p_cycle_id
      union all
      select stage_lookup.cost_micro_usd,
        case when stage_lookup.status = 'dispatching' then null
          else stage_lookup.cost_reported end
      from app.autonomous_sourcing_stage_lookups as stage_lookup
      where stage_lookup.cycle_id = p_cycle_id
    ) as lookup_row
  ) as lookups
  cross join (
    select
      (coalesce((
        select pg_catalog.sum(persona_row.cost_micro_usd)
        from app.autonomous_sourcing_cycle_personas as persona_row
        where persona_row.cycle_id = p_cycle_id), 0)
      + coalesce((
        select pg_catalog.sum(batch_row.cost_micro_usd)
        from app.autonomous_sourcing_judgement_batches as batch_row
        where batch_row.cycle_id = p_cycle_id), 0)
      + coalesce((
        select pg_catalog.sum(writer_row.ai_cost_micro_usd)
        from app.autonomous_sourcing_persona_runs as writer_row
        where writer_row.cycle_id = p_cycle_id), 0))::bigint as charged_value,
      coalesce(pg_catalog.sum(attempt.known_micro_usd), 0)::bigint as known_value,
      coalesce(pg_catalog.sum(attempt.unknown_count), 0)::integer as unknown_value
    from (
      select 'autonomous_sourcing_persona'::text as capability,
        'autonomous-sourcing-persona:' || persona_row.id::text || ':' as key_prefix,
        persona_row.attempt_count::integer as attempts
      from app.autonomous_sourcing_cycle_personas as persona_row
      where persona_row.cycle_id = p_cycle_id
      union all
      select 'autonomous_sourcing_judgement'::text,
        'autonomous-sourcing-judgement:' || batch_row.id::text || ':',
        batch_row.attempt_count::integer
      from app.autonomous_sourcing_judgement_batches as batch_row
      where batch_row.cycle_id = p_cycle_id
      union all
      select 'autonomous_sourcing_role_personas'::text,
        'autonomous-sourcing-role-personas:' || writer_row.id::text || ':',
        writer_row.attempt_count::integer
      from app.autonomous_sourcing_persona_runs as writer_row
      where writer_row.cycle_id = p_cycle_id
    ) as agent_call
    cross join lateral private.autonomous_sourcing_ai_attempt_costs(
      agent_call.capability, agent_call.key_prefix, agent_call.attempts) as attempt
  ) as agents
  cross join (
    select (
      (select pg_catalog.count(*) from app.autonomous_sourcing_company_lookups as lookup_row
        where lookup_row.cycle_id = p_cycle_id and lookup_row.status = 'dispatching')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_stage_lookups as stage_row
        where stage_row.cycle_id = p_cycle_id and stage_row.status = 'dispatching')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_searches as search_row
        where search_row.cycle_id = p_cycle_id and search_row.status = 'dispatched')
      + (select pg_catalog.count(*)
        from app.autonomous_sourcing_persona_searches as persona_search
        where persona_search.cycle_id = p_cycle_id and persona_search.status = 'dispatched')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_cycle_personas as persona_row
        where persona_row.cycle_id = p_cycle_id and persona_row.status = 'drafting')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_judgement_batches as batch_row
        where batch_row.cycle_id = p_cycle_id and batch_row.status = 'claimed')
      + (select pg_catalog.count(*)
        from app.autonomous_sourcing_persona_runs as writer_row
        join app.ai_runs as run_row on run_row.id = writer_row.current_ai_run_id
        where writer_row.cycle_id = p_cycle_id
          and run_row.status = 'processing'::app.work_status)
    )::integer as call_count
  ) as flight;
$function$;

comment on function private.autonomous_sourcing_cycle_spend(uuid) is
  'PRO-651, PRO-784, PRO-788. One cycle''s spend in two kinds: Exa (searches of either kind and company lookups) and agent (persona rows, judgement batches and persona writer runs), each as the cost the cap counted (charged), the part whose cost is known and the number of paid calls with no known cost, plus the calls paid for whose cost is not recorded yet. The two charged amounts add up to cycles.cost_micro_usd. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 5. Worker doors
-- ---------------------------------------------------------------------------

-- Claim: the next planned search of the cycle, in plan order, with everything its code check reads.
-- It settles first whatever a lapsed lease left dispatched, then walks the planned searches: one
-- whose persona or company is no longer searchable is settled as not sent and passed over, a
-- normal search in the way answers waiting and writes nothing, a cap or a refusal settles the search
-- and stops the step, and the first search that may be sent is returned. The claim writes no token:
-- only the dispatch door fences a send.
create function private.claim_autonomous_sourcing_persona_search(p_cycle_id uuid)
returns table (outcome text, search_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_role_id uuid;
  role_company_id uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  planned record;
  skip_reason text;
  blocker text;
  criteria jsonb;
begin
  if p_cycle_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select role_row.id, role_row.company_id into cycle_role_id, role_company_id
  from app.autonomous_sourcing_cycles as cycle_row
  join app.roles as role_row on role_row.id = cycle_row.role_id
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  if cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::jsonb;
    return;
  end if;
  if cycle_record.persona_searches_planned_at is null then
    return query select 'not_planned'::text, null::jsonb;
    return;
  end if;
  if cycle_record.status <> 'searching' then
    return query select 'stale'::text, null::jsonb;
    return;
  end if;

  perform private.interrupt_autonomous_sourcing_persona_searches(cycle_record.id, true);

  for planned in
    select search_row.*
    from app.autonomous_sourcing_persona_searches as search_row
    where search_row.cycle_id = cycle_record.id and search_row.status = 'planned'
    order by search_row.plan_ordinal
    for update
  loop
    skip_reason := private.autonomous_sourcing_persona_search_skip_reason(planned.id);
    if skip_reason is not null then
      perform private.not_send_autonomous_sourcing_persona_search(planned.id, skip_reason);
      continue;
    end if;

    blocker := private.autonomous_sourcing_persona_search_blocker(
      cycle_record.id, planned.reserve_micro_usd);
    if blocker = 'waiting' then
      return query select 'waiting'::text, null::jsonb;
      return;
    end if;
    if blocker is not null then
      perform private.not_send_autonomous_sourcing_persona_search(planned.id, blocker);
      return query select blocker, null::jsonb;
      return;
    end if;

    -- A source company that a Member removed or excluded since the plan, or that is no longer
    -- searchable, is left out of the match: a person is never stored as found for it.
    select pg_catalog.jsonb_build_object(
      'titles', version_row.spec_json -> 'titles',
      'employment', version_row.spec_json -> 'employment',
      'locations', version_row.spec_json -> 'locations',
      'experienceYears', version_row.spec_json -> 'experienceYears',
      'minTenureMonths', version_row.spec_json -> 'minTenureMonths',
      'educationLevel', version_row.spec_json -> 'educationLevel',
      'sourceCompanies', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'targetCompanyId', company_row.target_company_id,
          'providerCompanyId', target_row.provider_company_id)
          order by company_row.ordinal)
        from app.autonomous_sourcing_role_persona_companies as company_row
        join app.autonomous_sourcing_target_companies as target_row
          on target_row.id = company_row.target_company_id
          and target_row.role_id = company_row.role_id
        where company_row.persona_version_id = version_row.id
          and company_row.kind = 'source'
          and target_row.provider = 'exa'
          and target_row.provider_company_id is not null
          and private.autonomous_sourcing_persona_search_company_skip(
            planned.role_id, company_row.target_company_id) is null), '[]'::pg_catalog.jsonb),
      'pastEmployersNamed', exists (
        select 1 from app.autonomous_sourcing_role_persona_companies as company_row
        where company_row.persona_version_id = version_row.id and company_row.kind = 'past'),
      'pastEmployerProviderIds', coalesce((
        select pg_catalog.jsonb_agg(target_row.provider_company_id order by company_row.ordinal)
        from app.autonomous_sourcing_role_persona_companies as company_row
        join app.autonomous_sourcing_target_companies as target_row
          on target_row.id = company_row.target_company_id
          and target_row.role_id = company_row.role_id
        where company_row.persona_version_id = version_row.id
          and company_row.kind = 'past'
          and target_row.provider = 'exa'
          and target_row.provider_company_id is not null), '[]'::pg_catalog.jsonb),
      'blockedEmployers', coalesce(
        private.autonomous_sourcing_role_blocked_employers(planned.role_id),
        '[]'::pg_catalog.jsonb))
    into criteria
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.id = planned.persona_version_id
      and version_row.persona_id = planned.persona_id;

    return query select 'claimed'::text, pg_catalog.jsonb_build_object(
      'searchId', planned.id,
      'scope', planned.scope,
      'targetCompanyId', planned.target_company_id,
      'queryText', planned.query_text,
      'numResults', planned.num_results,
      'reserveMicroUsd', planned.reserve_micro_usd,
      'criteria', criteria);
    return;
  end loop;

  return query select 'done'::text, null::jsonb;
end
$function$;

-- Mark dispatched: the one door between the stored query and the provider. It takes the Role's lock,
-- the one a normal search request takes before it reads the active run, so a normal search and this
-- dispatch serialise: whichever commits second sees the other. The persona, the company and both
-- caps are read again under it. Only this door moves a search from planned to dispatched, under the
-- search's row lock, with a fresh claim token and lease, so two callers of one search cannot both
-- send it: the second answers already_dispatched and gets no token.
create function private.mark_autonomous_sourcing_persona_search_dispatched(
  p_search_id uuid,
  p_query_text text
)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  num_results integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  search_cycle_id uuid;
  cycle_role_id uuid;
  role_company_id uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  search_record app.autonomous_sourcing_persona_searches%rowtype;
  skip_reason text;
  blocker text;
  dispatched_time timestamptz := pg_catalog.transaction_timestamp();
  new_claim_token uuid;
  new_lease_expires_at timestamptz;
begin
  if p_search_id is null or p_query_text is null
    or pg_catalog.char_length(p_query_text) not between 1 and 500
    or p_query_text ~ '[\r\n]' then
    return query select 'invalid_request'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;
  select search_row.cycle_id, role_row.id, role_row.company_id
  into search_cycle_id, cycle_role_id, role_company_id
  from app.autonomous_sourcing_persona_searches as search_row
  join app.roles as role_row on role_row.id = search_row.role_id
  where search_row.id = p_search_id;
  if search_cycle_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = search_cycle_id
  for update;
  select search_row.* into search_record
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.id = p_search_id
  for update;
  if cycle_record.id is null or search_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;

  if cycle_record.status <> 'searching' or cycle_record.persona_mode <> 'role_personas' then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;
  if search_record.status = 'dispatched' then
    return query select 'already_dispatched'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;
  if search_record.status <> 'planned' then
    return query select 'already_settled'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;
  if p_query_text is distinct from search_record.query_text then
    return query select 'invalid_request'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;

  skip_reason := private.autonomous_sourcing_persona_search_skip_reason(search_record.id);
  if skip_reason is not null then
    perform private.not_send_autonomous_sourcing_persona_search(search_record.id, skip_reason);
    return query select
      case when skip_reason = 'persona_retired' then 'persona_retired' else 'company_skipped' end,
      null::uuid, null::timestamptz, null::integer;
    return;
  end if;

  blocker := private.autonomous_sourcing_persona_search_blocker(
    cycle_record.id, search_record.reserve_micro_usd);
  if blocker = 'waiting' then
    return query select 'waiting'::text, null::uuid, null::timestamptz, null::integer;
    return;
  end if;
  if blocker is not null then
    perform private.not_send_autonomous_sourcing_persona_search(search_record.id, blocker);
    return query select blocker, null::uuid, null::timestamptz, null::integer;
    return;
  end if;

  -- The call may take up to its deadline, so the lease is a full one from the moment of the mark.
  new_claim_token := pg_catalog.gen_random_uuid();
  new_lease_expires_at := dispatched_time + interval '660 seconds';
  update app.autonomous_sourcing_persona_searches as search_row set
    status = 'dispatched',
    dispatched_at = dispatched_time,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    lock_version = search_row.lock_version + 1
  where search_row.id = search_record.id;

  return query select 'dispatched'::text, new_claim_token, new_lease_expires_at,
    search_record.num_results::integer;
end
$function$;

-- Persist: store the people one persona search returned and settle the search in the same
-- transaction, so there is no moment between the two for a crash to leave people stored and the
-- search still dispatched. The per-row checks are those of private.persist_autonomous_sourcing_results:
-- suppression fails closed before anything is written for a row, and a row the Company suppressed
-- leaves only a count. A profile that failed the code check was counted by the step and never
-- reaches this door; one whose current employer the client or an exclusion covers is dropped here
-- as well, under the locks, so an exclusion added while the call was in flight still holds. Each
-- row names the target company it was matched to (null for a market find), and that link is
-- checked against the persona version and the profile before anything is written.
create function private.persist_autonomous_sourcing_persona_results(
  p_search_id uuid,
  p_claim_token uuid,
  p_provider_connection_id uuid,
  p_rows jsonb,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_returned_count integer,
  p_filter_counts jsonb
)
returns table (
  outcome text,
  persisted_count integer,
  suppressed_count integer,
  pipeline_count integer,
  duplicate_count integer,
  identity_conflict_count integer,
  redacted_profile_count integer,
  excluded_employer_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submitted_rows integer := case
    when p_rows is not null and pg_catalog.jsonb_typeof(p_rows) = 'array'
      then pg_catalog.jsonb_array_length(p_rows) end;
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  search_cycle_id uuid;
  company_id_value uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  search_record app.autonomous_sourcing_persona_searches%rowtype;
  connection_record app.provider_connections%rowtype;
  blocked_rules jsonb;
  row_value jsonb;
  row_ordinal integer;
  matched_target_value uuid;
  link_is_valid boolean;
  employer_provider_id_value text;
  employer_name_value text;
  provider_rank_value integer;
  provider_person_id_value text;
  linkedin_normalized_value text;
  canonical_url_value text;
  first_name_value text;
  last_name_value text;
  full_name_value text;
  headline_value text;
  title_value text;
  company_name_value text;
  photo_url_value text;
  profile_json_value jsonb;
  checksum_value text;
  external_profile_id_value text;
  provider_identifier app.person_identifiers%rowtype;
  network_identifier app.person_identifiers%rowtype;
  person_id_value uuid;
  snapshot_id_value uuid;
  snapshot_redacted_at timestamptz;
  observed_at_value timestamptz := pg_catalog.transaction_timestamp();
  inserted_results integer;
  chunk_canonical_urls text[];
  chunk_url_suppressed boolean[];
  chunk_suppressed_person_ids uuid[] := array[]::uuid[];
  chunk_evaluated_person_ids uuid[] := array[]::uuid[];
  loop_created_person_ids uuid[] := array[]::uuid[];
  person_suppressed boolean;
  persisted_delta integer := 0;
  suppressed_delta integer := 0;
  pipeline_delta integer := 0;
  duplicate_delta integer := 0;
  identity_conflict_delta integer := 0;
  redacted_delta integer := 0;
  excluded_delta integer := 0;
  excluded_total integer;
  charged bigint;
  charged_reported boolean;
begin
  if p_search_id is null or p_claim_token is null
    or p_provider_connection_id is null
    or submitted_rows is null
    or p_cost_reported is null
    or (p_cost_micro_usd is not null
      and p_cost_micro_usd not between 0 and 1000000000)
    or (p_cost_micro_usd is null and p_cost_reported)
    or p_returned_count is null or p_returned_count not between 0 and 1000
    or p_returned_count < submitted_rows
    or not private.autonomous_sourcing_counts_are_valid(p_filter_counts, array[
      'quarantined', 'employer', 'excludedEmployer', 'title', 'location', 'experience',
      'tenure', 'pastEmployer', 'education'])
  then
    return query select 'invalid_request'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_rows) as item(value)
    where pg_catalog.jsonb_typeof(item.value) <> 'object'
      or not (item.value ? 'matchedTargetCompanyId')
      or pg_catalog.jsonb_typeof(item.value -> 'matchedTargetCompanyId') not in ('null', 'string')
      or (pg_catalog.jsonb_typeof(item.value -> 'matchedTargetCompanyId') = 'string'
        and (item.value ->> 'matchedTargetCompanyId') !~ uuid_pattern))
  then
    return query select 'invalid_request'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select search_row.cycle_id, role_row.company_id into search_cycle_id, company_id_value
  from app.autonomous_sourcing_persona_searches as search_row
  join app.roles as role_row on role_row.id = search_row.role_id
  where search_row.id = p_search_id;
  if search_cycle_id is null then
    return query select 'not_found'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = company_id_value
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = (
    select search_row.role_id from app.autonomous_sourcing_persona_searches as search_row
    where search_row.id = p_search_id)
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = search_cycle_id
  for update;
  select search_row.* into search_record
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.id = p_search_id
  for update;
  if cycle_record.id is null or search_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  -- A search already persisted answers with what it stored and writes nothing.
  if search_record.status = 'persisted' then
    return query select 'replayed'::text, search_record.profiles_found,
      (search_record.drop_counts_json ->> 'suppressed')::integer,
      (search_record.drop_counts_json ->> 'pipeline')::integer,
      (search_record.drop_counts_json ->> 'duplicate')::integer,
      (search_record.drop_counts_json ->> 'identityConflict')::integer,
      (search_record.drop_counts_json ->> 'redactedProfile')::integer,
      (search_record.drop_counts_json ->> 'excludedEmployer')::integer;
    return;
  end if;
  -- A search settled as failed, ambiguous or not sent (a lapsed lease the next claim interrupted,
  -- for one) keeps its settlement and stores nothing.
  if search_record.status in ('failed', 'ambiguous', 'not_sent') then
    return query select 'already_settled'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  if cycle_record.status <> 'searching'
    or search_record.status <> 'dispatched'
    or search_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  if search_record.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'lease_expired'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  if submitted_rows > search_record.num_results then
    return query select 'invalid_request'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select connection_row.* into connection_record
  from app.provider_connections as connection_row
  where connection_row.id = p_provider_connection_id
    and connection_row.scope_type = 'global'
    and connection_row.status <> 'revoked'::app.connection_status
    and connection_row.provider = 'exa';
  if connection_record.id is null then
    return query select 'connection_unavailable'::text, null::integer, null::integer,
      null::integer, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  -- Every row's link is checked before anything is written. A company search's row names a source
  -- company of the persona version that the profile has a job at; a market search's row names none
  -- and has a current employer with a company id. A row that breaks either refuses the whole call.
  for row_value, row_ordinal in
    select item.value, item.ordinality::integer
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
  loop
    profile_json_value := row_value -> 'profileJson';
    matched_target_value := case
      when pg_catalog.jsonb_typeof(row_value -> 'matchedTargetCompanyId') = 'string'
        then (row_value ->> 'matchedTargetCompanyId')::uuid end;
    if profile_json_value is null or pg_catalog.jsonb_typeof(profile_json_value) <> 'object' then
      link_is_valid := false;
    elsif search_record.scope = 'company' then
      link_is_valid := matched_target_value is not null and exists (
        select 1
        from app.autonomous_sourcing_role_persona_companies as company_row
        join app.autonomous_sourcing_target_companies as target_row
          on target_row.id = company_row.target_company_id
          and target_row.role_id = company_row.role_id
        where company_row.persona_version_id = search_record.persona_version_id
          and company_row.role_id = search_record.role_id
          and company_row.kind = 'source'
          and company_row.target_company_id = matched_target_value
          and target_row.provider = 'exa'
          and target_row.provider_company_id is not null
          and exists (
            select 1
            from pg_catalog.jsonb_array_elements(
              case when pg_catalog.jsonb_typeof(profile_json_value -> 'currentEmployment') = 'array'
                then profile_json_value -> 'currentEmployment' else '[]'::pg_catalog.jsonb end
              || case when pg_catalog.jsonb_typeof(profile_json_value -> 'pastEmployment') = 'array'
                then profile_json_value -> 'pastEmployment' else '[]'::pg_catalog.jsonb end
            ) as entry(value)
            where pg_catalog.jsonb_typeof(entry.value) = 'object'
              and (entry.value ->> 'providerCompanyId') = target_row.provider_company_id));
    else
      link_is_valid := matched_target_value is null and exists (
        select 1
        from private.autonomous_sourcing_profile_current_employer(profile_json_value) as employer
        where employer.provider_company_id is not null);
    end if;
    if not link_is_valid then
      return query select 'invalid_request'::text, null::integer, null::integer,
        null::integer, null::integer, null::integer, null::integer, null::integer;
      return;
    end if;
  end loop;

  blocked_rules := coalesce(
    private.autonomous_sourcing_role_blocked_employers(search_record.role_id),
    '[]'::pg_catalog.jsonb);

  -- The chunk resolves its suppression once, before any row is stored, so the
  -- loop below only reads the answers: every distinct URL spelling is
  -- normalised once, and the people the chunk already knows (by stored URL or
  -- by the provider's id) are checked against the Company's active
  -- suppressions in one pass. A person this loop creates cannot be suppressed:
  -- its only identifier is a URL that the row's own check just cleared. Any
  -- other person a row resolves to (an identifier another transaction
  -- committed after this pass) was never evaluated, so it is asked of
  -- find_person_suppression inline: not evaluated never means not suppressed.
  if submitted_rows > 0 then
    with chunk_row as (
      select item.ordinality::integer as ordinal,
        item.value ->> 'linkedinUrl' as raw_url,
        item.value ->> 'providerPersonId' as provider_person_id
      from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
    ), spelling as (
      select distinct_url.raw_url,
        private.normalize_linkedin_url(distinct_url.raw_url) as canonical_url
      from (
        select distinct chunk_row.raw_url from chunk_row where chunk_row.raw_url is not null
      ) as distinct_url
    ), chunk_url as materialized (
      select chunk_row.ordinal, chunk_row.provider_person_id, spelling.canonical_url,
        'https://www.' || spelling.canonical_url as stored_url
      from chunk_row
      left join spelling on spelling.raw_url = chunk_row.raw_url
    ), active_suppression as (
      select suppression_row.id, suppression_row.person_id
      from app.company_suppressions as suppression_row
      where suppression_row.company_id = company_id_value and suppression_row.is_active
    ), url_person as (
      select identifier_row.normalized_value as stored_url, identifier_row.person_id
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
        and identifier_row.normalized_value in (
          select chunk_url.stored_url from chunk_url where chunk_url.stored_url is not null)
    ), known_person as (
      select url_person.person_id from url_person
      union
      select identifier_row.person_id
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'provider_person_id'
        and identifier_row.provider_connection_id = connection_record.id
        and identifier_row.normalized_value in (
          select chunk_url.provider_person_id from chunk_url
          where chunk_url.provider_person_id is not null)
    ), suppressed_person as materialized (
      select known_person.person_id
      from known_person
      where exists (select 1 from active_suppression)
        and (
          exists (
            select 1 from active_suppression
            where active_suppression.person_id = known_person.person_id
          )
          or exists (
            select 1
            from app.person_identifiers as identifier_row
            join app.company_suppression_identifiers as suppressed_identifier
              on suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'linkedin_url'
              and suppressed_identifier.normalized_value
                = private.normalize_linkedin_url(identifier_row.raw_value)
            where identifier_row.person_id = known_person.person_id
              and identifier_row.kind = 'linkedin_url'
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
          or exists (
            select 1
            from app.contact_methods as contact_row
            join app.company_suppression_identifiers as suppressed_identifier
              on suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'email'
              and suppressed_identifier.normalized_value
                = private.normalize_email(contact_row.value::pg_catalog.text)
            where contact_row.person_id = known_person.person_id
              and contact_row.kind = 'email'
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
        )
    )
    select
      pg_catalog.array_agg(resolved.canonical_url order by resolved.ordinal),
      pg_catalog.array_agg(resolved.url_suppressed order by resolved.ordinal),
      (
        select coalesce(pg_catalog.array_agg(suppressed_person.person_id), array[]::uuid[])
        from suppressed_person
      ),
      (
        select coalesce(pg_catalog.array_agg(known_person.person_id), array[]::uuid[])
        from known_person
      )
    into chunk_canonical_urls, chunk_url_suppressed, chunk_suppressed_person_ids,
      chunk_evaluated_person_ids
    from (
      select chunk_url.ordinal, chunk_url.canonical_url,
        case
          -- A URL that already belongs to a person is answered through that
          -- person only, never through the Company's URL identifiers, as the
          -- LinkedIn import answers it.
          when url_person.person_id is not null
            then url_person.person_id in (
              select suppressed_person.person_id from suppressed_person)
          else exists (
            select 1
            from app.company_suppression_identifiers as suppressed_identifier
            where suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'linkedin_url'
              and suppressed_identifier.normalized_value = chunk_url.canonical_url
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
        end as url_suppressed
      from chunk_url
      left join url_person on url_person.stored_url = chunk_url.stored_url
    ) as resolved;
  end if;

  for row_value, row_ordinal in
    select item.value, item.ordinality::integer
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
  loop
    provider_rank_value := (row_value ->> 'providerRank')::integer;
    provider_person_id_value := row_value ->> 'providerPersonId';
    first_name_value := row_value ->> 'firstName';
    last_name_value := row_value ->> 'lastName';
    full_name_value := row_value ->> 'fullName';
    headline_value := row_value ->> 'headline';
    title_value := row_value ->> 'currentTitle';
    company_name_value := row_value ->> 'currentCompanyName';
    photo_url_value := row_value ->> 'photoUrl';
    profile_json_value := row_value -> 'profileJson';
    checksum_value := row_value ->> 'contentChecksum';

    if provider_rank_value is null or provider_rank_value <= 0
      or provider_person_id_value is null
      or full_name_value is null or pg_catalog.btrim(full_name_value) = ''
      or profile_json_value is null
      or pg_catalog.jsonb_typeof(profile_json_value) <> 'object'
      or (profile_json_value ->> 'schemaVersion') is distinct from '5'
      or checksum_value is null
    then
      raise exception using errcode = '22023',
        message = 'Autonomous sourcing result row is missing a required field.';
    end if;

    -- A suppressed profile is identified by its LinkedIn URL before anything is
    -- stored, so a row is admitted only with a URL the shared normaliser can
    -- read, and that URL is used in its canonical https://www.linkedin.com/in/
    -- form for the suppression lookup, the known-person lookup and storage. An
    -- unreadable one (a /pub/ path, a foreign host) is refused rather than
    -- stored unchecked.
    canonical_url_value := chunk_canonical_urls[row_ordinal];
    if canonical_url_value is null then
      raise exception using errcode = '22023',
        message = 'Autonomous sourcing result row requires a readable LinkedIn URL.';
    end if;
    linkedin_normalized_value := 'https://www.' || canonical_url_value;

    -- A person whose current employer the client or an exclusion of the Role covers is never
    -- stored, whatever persona asked for them: the rule is read here, under the locks, so an
    -- exclusion a Member added while the call was in flight still holds. Nothing is written.
    select employer.provider_company_id, employer.employer_name
    into employer_provider_id_value, employer_name_value
    from private.autonomous_sourcing_profile_current_employer(profile_json_value) as employer;
    if exists (
      select 1
      from pg_catalog.jsonb_to_recordset(blocked_rules) as rule_row (
        "targetCompanyId" uuid, "providerCompanyId" text, domain text, name text)
      where private.autonomous_sourcing_exclusion_matches(
        rule_row."targetCompanyId", rule_row."providerCompanyId", rule_row.domain,
        private.autonomous_sourcing_company_name_key(rule_row.name),
        null, employer_provider_id_value, null, coalesce(employer_name_value, ''), null)
    ) then
      excluded_delta := excluded_delta + 1;
      continue;
    end if;

    -- Fails closed on suppression: a suppressed profile never becomes a person,
    -- a snapshot or a result row, so there is nothing to purge later.
    if chunk_url_suppressed[row_ordinal] is distinct from false then
      suppressed_delta := suppressed_delta + 1;
      continue;
    end if;

    select identifier_row.* into provider_identifier
    from app.person_identifiers as identifier_row
    where identifier_row.kind = 'provider_person_id'
      and identifier_row.provider_connection_id = connection_record.id
      and identifier_row.normalized_value = provider_person_id_value
    for update;

    select identifier_row.* into network_identifier
    from app.person_identifiers as identifier_row
    where identifier_row.kind = 'linkedin_url'
      and identifier_row.provider_connection_id is null
      and identifier_row.normalized_value = linkedin_normalized_value
    for update;

    if provider_identifier.id is not null and network_identifier.id is not null
      and provider_identifier.person_id <> network_identifier.person_id
    then
      identity_conflict_delta := identity_conflict_delta + 1;
      continue;
    end if;

    person_id_value := coalesce(provider_identifier.person_id, network_identifier.person_id);

    -- A person already stored under the other spelling of the URL, or matched
    -- only by the provider's id, is not found by the URL lookup above when the
    -- Company suppressed them by person, so the suppression is asked of the
    -- person before anything is written for the new spelling.
    if person_id_value is not null then
      person_suppressed := person_id_value = any (chunk_suppressed_person_ids);
      if not person_suppressed
        and person_id_value <> all (chunk_evaluated_person_ids)
        and person_id_value <> all (loop_created_person_ids)
      then
        person_suppressed := private.find_person_suppression(
          company_id_value, person_id_value) is not null;
      end if;
      if person_suppressed then
        suppressed_delta := suppressed_delta + 1;
        continue;
      end if;

      -- Somebody the Role already has, in any pipeline state, or an earlier
      -- search found, is not stored again: nothing is written for the row.
      if exists (
        select 1 from app.candidacies as candidacy_row
        where candidacy_row.role_id = search_record.role_id
          and candidacy_row.person_id = person_id_value
      ) then
        pipeline_delta := pipeline_delta + 1;
        continue;
      end if;
      if exists (
        select 1 from app.autonomous_sourcing_results as result_row
        where result_row.role_id = search_record.role_id
          and result_row.person_id = person_id_value
      ) then
        duplicate_delta := duplicate_delta + 1;
        continue;
      end if;
    end if;

    if person_id_value is null then
      person_id_value := pg_catalog.gen_random_uuid();
      loop_created_person_ids := loop_created_person_ids || person_id_value;
      insert into app.people (
        id, first_name, last_name, full_name, current_headline,
        current_company_name, current_title, photo_url
      ) values (
        person_id_value, first_name_value, last_name_value, full_name_value,
        headline_value, company_name_value, title_value, photo_url_value
      );
    else
      perform 1 from app.people where id = person_id_value for update;
    end if;

    -- person_identifiers_one_primary_idx allows one primary identifier of a
    -- kind per person whatever its provider, so an identifier a known person
    -- gains from another provider, or a changed spelling of their URL, is
    -- stored beside the existing primary instead of replacing it.
    if provider_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'provider_person_id', connection_record.id,
        provider_person_id_value, provider_person_id_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'provider_person_id' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;

    if network_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'linkedin_url', null, linkedin_normalized_value,
        linkedin_normalized_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'linkedin_url' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;

    external_profile_id_value := provider_person_id_value;

    insert into app.person_profile_snapshots (
      person_id, provider_connection_id, external_profile_id,
      profile_schema_version, first_name, last_name, full_name,
      current_headline, current_company_name, current_title, country_code,
      photo_url, evidence_scope, profile_json, content_checksum, observed_at,
      provider
    ) values (
      person_id_value, connection_record.id, external_profile_id_value,
      5,
      first_name_value, last_name_value, full_name_value, headline_value,
      company_name_value, title_value, null, photo_url_value, 'exa_search',
      profile_json_value, checksum_value, observed_at_value,
      'exa'
    )
    on conflict (provider_connection_id, external_profile_id, content_checksum)
    do nothing;

    -- The redaction job blanks a profile only while no autonomous result
    -- references it. Reading the profile's state under a share lock makes the
    -- two meet: a redaction that already committed is seen here, and one that
    -- has not yet claimed the profile skips it while this transaction runs.
    select snapshot_row.id, snapshot_row.profile_redacted_at
    into snapshot_id_value, snapshot_redacted_at
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.provider_connection_id = connection_record.id
      and snapshot_row.external_profile_id = external_profile_id_value
      and snapshot_row.content_checksum = checksum_value
    for share;

    -- A result never points at a blanked profile.
    if snapshot_redacted_at is not null then
      redacted_delta := redacted_delta + 1;
      continue;
    end if;

    update app.people as person_row
    set (first_name,last_name) = (
      select names.first_name,names.last_name from private.resolve_candidate_names(
        full_name_value,person_row.first_name,person_row.last_name) names),
      full_name = full_name_value,
      current_headline = coalesce(headline_value, person_row.current_headline),
      current_company_name = coalesce(company_name_value, person_row.current_company_name),
      current_title = coalesce(title_value, person_row.current_title),
      photo_url = coalesce(photo_url_value, person_row.photo_url),
      current_profile_snapshot_id = snapshot_id_value,
      updated_at = observed_at_value
    where person_row.id = person_id_value
      and (
        person_row.current_profile_snapshot_id is null
        or exists (
          select 1 from app.person_profile_snapshots as current_snapshot
          where current_snapshot.id = person_row.current_profile_snapshot_id
            and current_snapshot.observed_at <= observed_at_value
        )
      );

    matched_target_value := case
      when pg_catalog.jsonb_typeof(row_value -> 'matchedTargetCompanyId') = 'string'
        then (row_value ->> 'matchedTargetCompanyId')::uuid end;
    insert into app.autonomous_sourcing_results (
      role_id, person_id, profile_snapshot_id, first_cycle_id, search_id,
      persona_search_id, role_persona_version_id, target_company_id, status
    ) values (
      search_record.role_id, person_id_value, snapshot_id_value, cycle_record.id,
      null, search_record.id, search_record.persona_version_id, matched_target_value,
      'awaiting_judgement'
    )
    on conflict (role_id, person_id) do nothing;
    get diagnostics inserted_results = row_count;
    if inserted_results = 0 then
      duplicate_delta := duplicate_delta + 1;
    else
      persisted_delta := persisted_delta + 1;
    end if;
  end loop;

  -- A cost the provider did not report is charged the reserve the plan held for the search.
  charged := coalesce(p_cost_micro_usd, search_record.reserve_micro_usd);
  charged_reported := p_cost_micro_usd is not null and p_cost_reported;
  excluded_total := (p_filter_counts ->> 'excludedEmployer')::integer + excluded_delta;

  update app.autonomous_sourcing_persona_searches as search_row set
    status = 'persisted',
    cost_micro_usd = charged,
    cost_reported = charged_reported,
    returned_count = p_returned_count,
    drop_counts_json = pg_catalog.jsonb_build_object(
      'quarantined', (p_filter_counts ->> 'quarantined')::integer,
      'employer', (p_filter_counts ->> 'employer')::integer,
      'excludedEmployer', excluded_total,
      'title', (p_filter_counts ->> 'title')::integer,
      'location', (p_filter_counts ->> 'location')::integer,
      'experience', (p_filter_counts ->> 'experience')::integer,
      'tenure', (p_filter_counts ->> 'tenure')::integer,
      'pastEmployer', (p_filter_counts ->> 'pastEmployer')::integer,
      'education', (p_filter_counts ->> 'education')::integer,
      'suppressed', suppressed_delta,
      'pipeline', pipeline_delta,
      'duplicate', duplicate_delta,
      'identityConflict', identity_conflict_delta,
      'redactedProfile', redacted_delta),
    profiles_found = persisted_delta,
    claim_token = null,
    lease_expires_at = null,
    settled_at = observed_at_value,
    lock_version = search_row.lock_version + 1
  where search_row.id = search_record.id;

  update app.autonomous_sourcing_cycles as cycle_row set
    cost_micro_usd = cycle_row.cost_micro_usd + charged,
    searches_count = cycle_row.searches_count + 1,
    profiles_found = cycle_row.profiles_found + persisted_delta,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;

  -- The persona's counters change on any persona, retired or not, and never move its lock version:
  -- a Member's open edit is about the spec, not about how many people it found.
  update app.autonomous_sourcing_role_personas as persona_row set
    found_count = persona_row.found_count + p_returned_count,
    code_passed_count = persona_row.code_passed_count + persisted_delta
  where persona_row.id = search_record.persona_id
    and persona_row.role_id = search_record.role_id;

  -- What this send found, for the next plan to read: the share of the people it returned that are
  -- new to the Role and passed every check, so a query whose profiles mostly fail or are known is as
  -- unproductive as one that returns nobody. The percent is the table's own formula.
  insert into app.autonomous_sourcing_search_yields (
    role_id, fingerprint, last_persona_search_id, last_sent_at, last_returned_count,
    last_new_count, last_new_percent, updated_at
  ) values (
    search_record.role_id, search_record.fingerprint, search_record.id,
    search_record.dispatched_at, p_returned_count, persisted_delta,
    case when p_returned_count = 0 then 0
      else (persisted_delta * 100) / p_returned_count end,
    observed_at_value
  )
  on conflict (role_id, fingerprint) do update set
    last_persona_search_id = excluded.last_persona_search_id,
    last_sent_at = excluded.last_sent_at,
    last_returned_count = excluded.last_returned_count,
    last_new_count = excluded.last_new_count,
    last_new_percent = excluded.last_new_percent,
    updated_at = excluded.updated_at;

  return query select 'persisted'::text, persisted_delta, suppressed_delta,
    pipeline_delta, duplicate_delta, identity_conflict_delta, redacted_delta, excluded_total;
end
$function$;

-- Settle: record how a dispatched search ended when its people were not stored. The provider was
-- paid whatever the answer was, so no claim is checked and a taken-over attempt keeps its result.
-- A call refused before any request was made is settled as failed with its provider code at the
-- cost the provider reported, or none: the status guard allows no move from dispatched to not_sent.
create function private.settle_autonomous_sourcing_persona_search(
  p_search_id uuid,
  p_outcome text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_failure_reason text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  search_cycle_id uuid;
  cycle_role_id uuid;
  role_company_id uuid;
  search_record app.autonomous_sourcing_persona_searches%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  charged bigint;
begin
  if p_search_id is null
    or p_outcome is null or p_outcome not in ('failed', 'ambiguous')
    or p_cost_reported is null
    or (p_cost_micro_usd is not null and p_cost_micro_usd not between 0 and 1000000000)
    or (p_cost_micro_usd is null and p_cost_reported)
    or p_failure_reason is null
    or (p_outcome = 'failed' and p_failure_reason not in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'results_not_stored', 'configuration_unavailable'))
    or (p_outcome = 'ambiguous' and p_failure_reason <> 'search_outcome_unknown')
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select search_row.cycle_id, role_row.id, role_row.company_id
  into search_cycle_id, cycle_role_id, role_company_id
  from app.autonomous_sourcing_persona_searches as search_row
  join app.roles as role_row on role_row.id = search_row.role_id
  where search_row.id = p_search_id;
  if search_cycle_id is null then
    return query select 'not_found'::text;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  perform 1 from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = search_cycle_id
  for update;
  select search_row.* into search_record
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.id = p_search_id
  for update;

  if search_record.status = 'ambiguous'
    and search_record.failure_reason = 'search_interrupted' then
    -- The crash was charged the reserve. A cost the provider did report replaces it; the search
    -- stays uncertain and is never sent again.
    if not p_cost_reported or p_cost_micro_usd = search_record.cost_micro_usd then
      return query select 'unchanged'::text;
      return;
    end if;
    update app.autonomous_sourcing_persona_searches as search_row set
      cost_micro_usd = p_cost_micro_usd,
      cost_reported = true,
      lock_version = search_row.lock_version + 1
    where search_row.id = search_record.id;
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + p_cost_micro_usd
        - search_record.cost_micro_usd,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = search_record.cycle_id;
    return query select 'late_cost_recorded'::text;
    return;
  end if;
  if search_record.status <> 'dispatched' then
    return query select 'unchanged'::text;
    return;
  end if;

  charged := case p_outcome
    when 'ambiguous' then coalesce(p_cost_micro_usd, search_record.reserve_micro_usd)
    else coalesce(p_cost_micro_usd, 0) end;

  update app.autonomous_sourcing_persona_searches as search_row set
    status = p_outcome,
    failure_reason = p_failure_reason,
    cost_micro_usd = charged,
    cost_reported = p_cost_micro_usd is not null and p_cost_reported,
    claim_token = null,
    lease_expires_at = null,
    settled_at = settled_time,
    lock_version = search_row.lock_version + 1
  where search_row.id = search_record.id;

  update app.autonomous_sourcing_cycles as cycle_row set
    cost_micro_usd = cycle_row.cost_micro_usd + charged,
    searches_count = cycle_row.searches_count + 1,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = search_record.cycle_id;

  return query select 'settled'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_persona_search_blocker(uuid, bigint) is
  'PRO-788. Why a persona search of a cycle may not be sent right now, the first rule that applies: not_enabled (the switch is off, the Role is paused, or either mode is not role_personas), role_inactive, cycle_cap_reached or monthly_cap_reached (the reserve passes the room PRO-787''s headroom leaves), or waiting (a normal sourcing search is active on the Role); null when it may be sent. Helper, granted to no runtime.';
comment on function private.interrupt_autonomous_sourcing_persona_searches(uuid, boolean) is
  'PRO-788. Settles a cycle''s dispatched persona searches as ambiguous with search_interrupted, charged each one''s reserve, and raises the cycle''s cost and search count. With p_lapsed_only only the searches whose lease has lapsed; otherwise every one, for the round''s end and a dead letter. Returns how many it settled. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_persona_search_skip_reason(uuid) is
  'PRO-788. Why a planned persona search is no longer sent, or null: persona_retired, target_removed, company_excluded (excluded or the client) or company_dropped (dropped by the stage rule or another rule, or not searchable). A market search is stopped only by its persona. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_role_blocked_employers(uuid) is
  'PRO-788. The employers no persona may find, as exclusion rules in the order they are read: the Role''s client by the Company''s name and website, then every active exclusion of the Role, oldest first. Company names and hosts only, no personal data. Helper, granted to no runtime.';
comment on function private.claim_autonomous_sourcing_persona_search(uuid) is
  'PRO-788. Worker only. The next planned persona search of a role_personas cycle in searching, in plan order, with the query text, result count, reserve and the criteria its code check reads, or a closed outcome. First settles every dispatched search whose lease has lapsed as ambiguous. A search whose persona or company is no longer searchable is settled as not sent and passed over; a cap or a refusal settles the search and is the outcome; a normal search active on the Role is waiting and writes nothing for the row. Mints no token: only the dispatch door fences a send. Closed outcomes: claimed, done, waiting, not_enabled, role_inactive, cycle_cap_reached, monthly_cap_reached, stale, not_planned, not_role_personas, not_found, invalid_request.';
comment on function private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text) is
  'PRO-788. Worker only. The one door between a planned persona search and the provider: under the Company, Role, cycle and search locks it re-checks the persona, the company and both caps, requires the text to equal the stored query, and moves the search from planned to dispatched with a new claim token and a 660-second lease, returned once. A second call answers already_dispatched with no token. Closed outcomes: dispatched, already_dispatched, already_settled, persona_retired, company_skipped, waiting, not_enabled, role_inactive, cycle_cap_reached, monthly_cap_reached, stale, not_found, invalid_request.';
comment on function private.persist_autonomous_sourcing_persona_results(uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb) is
  'PRO-788. Worker only. Stores the people a dispatched persona search returned that passed the code check, and settles the search in the same transaction, fenced by the claim token and the lease. Drops a person whose current employer the client or an exclusion covers, whom the Company suppressed (by person, LinkedIn URL or email, failing closed on an unreadable URL), who is in the Role''s pipeline, already has a result, has a conflicting identity or a redacted profile, and stores the rest as awaiting_judgement results linked to the search and its persona version, a market find with no target company. Charges the cycle, raises the persona''s found and code-passed counters and writes the search''s yield. Closed outcomes: persisted, replayed, already_settled, stale, lease_expired, connection_unavailable, invalid_request, not_found.';
comment on function private.settle_autonomous_sourcing_persona_search(uuid, text, bigint, boolean, text) is
  'PRO-788. Worker only. Records how a dispatched persona search ended without storing people: failed (a provider code, results_not_stored or configuration_unavailable) at the reported cost or none, or ambiguous (search_outcome_unknown) at the reported cost or the reserve. Not fenced by the claim. A cost the provider reports late replaces the reserve of a search the interrupt settled. Closed outcomes: settled, late_cost_recorded, unchanged, invalid_request, not_found.';

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_persona_search_blocker(uuid, bigint),
  private.interrupt_autonomous_sourcing_persona_searches(uuid, boolean),
  private.autonomous_sourcing_persona_search_skip_reason(uuid),
  private.autonomous_sourcing_role_blocked_employers(uuid),
  private.autonomous_sourcing_cycle_spend(uuid),
  private.claim_autonomous_sourcing_persona_search(uuid),
  private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text),
  private.persist_autonomous_sourcing_persona_results(
    uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb),
  private.settle_autonomous_sourcing_persona_search(uuid, text, bigint, boolean, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.claim_autonomous_sourcing_persona_search(uuid),
  private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text),
  private.persist_autonomous_sourcing_persona_results(
    uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb),
  private.settle_autonomous_sourcing_persona_search(uuid, text, bigint, boolean, text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 8. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door_signature text;
  helper_signature text;
  runtime_role text;
  spend_definition text;
  door_signatures constant text[] := array[
    'private.claim_autonomous_sourcing_persona_search(uuid)',
    'private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text)',
    'private.persist_autonomous_sourcing_persona_results(uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb)',
    'private.settle_autonomous_sourcing_persona_search(uuid, text, bigint, boolean, text)'];
  helper_signatures constant text[] := array[
    'private.autonomous_sourcing_persona_search_blocker(uuid, bigint)',
    'private.interrupt_autonomous_sourcing_persona_searches(uuid, boolean)',
    'private.autonomous_sourcing_persona_search_skip_reason(uuid)',
    'private.autonomous_sourcing_role_blocked_employers(uuid)',
    'private.autonomous_sourcing_cycle_spend(uuid)'];
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
        and attribute_row.attname in (
          'claim_token', 'lease_expires_at', 'returned_count', 'drop_counts_json', 'profiles_found')
        and not attribute_row.attisdropped) <> 5
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
        and attribute_row.attname in ('persona_search_id', 'role_persona_version_id')
        and not attribute_row.attisdropped) <> 2
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
        and attribute_row.attname in ('search_id', 'target_company_id')
        and attribute_row.attnotnull)
  then
    raise exception 'The persona search run columns are not as written.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname in (
        'autonomous_sourcing_persona_searches_failure_reason_check',
        'autonomous_sourcing_persona_searches_claim_check',
        'autonomous_sourcing_persona_searches_returned_check',
        'autonomous_sourcing_persona_searches_drop_counts_check',
        'autonomous_sourcing_persona_searches_persisted_check',
        'autonomous_sourcing_persona_searches_profiles_found_check',
        'autonomous_sourcing_results_persona_search_fkey',
        'autonomous_sourcing_results_persona_version_fkey',
        'autonomous_sourcing_results_search_source_check',
        'autonomous_sourcing_results_persona_version_check',
        'autonomous_sourcing_results_old_search_target_check')
      and not constraint_row.convalidated)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
        'autonomous_sourcing_persona_searches_failure_reason_check',
        'autonomous_sourcing_persona_searches_claim_check',
        'autonomous_sourcing_persona_searches_returned_check',
        'autonomous_sourcing_persona_searches_drop_counts_check',
        'autonomous_sourcing_persona_searches_persisted_check',
        'autonomous_sourcing_persona_searches_profiles_found_check',
        'autonomous_sourcing_results_persona_search_fkey',
        'autonomous_sourcing_results_persona_version_fkey',
        'autonomous_sourcing_results_search_source_check',
        'autonomous_sourcing_results_persona_version_check',
        'autonomous_sourcing_results_old_search_target_check')) <> 11
  then
    raise exception 'The persona search run constraints are missing or not validated.';
  end if;
  if not exists (
      select 1 from pg_catalog.pg_index as index_row
      where index_row.indexrelid = 'app.autonomous_sourcing_persona_searches_lease_idx'::pg_catalog.regclass
        and index_row.indpred is not null)
    or not exists (
      select 1 from pg_catalog.pg_index as index_row
      where index_row.indexrelid = 'app.autonomous_sourcing_results_persona_search_idx'::pg_catalog.regclass
        and index_row.indpred is not null)
  then
    raise exception 'The persona search run lacks a partial index.';
  end if;
  spend_definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_cycle_spend(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(spend_definition, 'autonomous_sourcing_stage_lookups') = 0
    or pg_catalog.strpos(spend_definition, 'autonomous_sourcing_judgement_batches') = 0
    or pg_catalog.strpos(spend_definition, 'autonomous_sourcing_persona_runs') = 0
    or pg_catalog.strpos(spend_definition, 'autonomous_sourcing_persona_searches') = 0
  then
    raise exception 'The cycle spend helper lost a term or lacks the persona searches'' term.';
  end if;
  foreach door_signature in array door_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, door_signature, 'EXECUTE')
        is distinct from (runtime_role = 'provena_worker')
      then
        raise exception 'The persona search run door % has the wrong grant for %.',
          door_signature, runtime_role;
      end if;
    end loop;
  end loop;
  foreach helper_signature in array helper_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, helper_signature, 'EXECUTE') then
        raise exception 'The persona search run helper % is granted to %.',
          helper_signature, runtime_role;
      end if;
    end loop;
  end loop;
end
$check$;

-- Additive: nullable columns, a nullable relaxation of two result columns, helpers, a replaced
-- helper with the same signature and shape, and doors nothing calls yet, so only the schema head
-- moves and every minimum stays at the floor of the previous head.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129175350', '20261127081500', null);

reset search_path;
reset role;

commit;
