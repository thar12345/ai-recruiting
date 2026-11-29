begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-783. The Role persona store: personas of a Role, their immutable versions, the companies each
-- version names, and the runs that write them.
--
-- A Role in the role_personas mode searches with a few personas, each a kind of person across
-- companies (titles, current and past employers, places, years, tenure, education level). A persona
-- is never edited: a change is a new version, and the persona points at its newest one. This
-- migration stores them and nothing writes them yet; the persona writer, the Member edit door and
-- the upkeep door call the doors below later.
--
-- 1. Helpers: the limits of a spec, the SQL twin of the domain validator of a spec, the line check of
--    a label and a rationale, the rule that a company is skipped when searches are planned, and the
--    list of companies a persona may name.
-- 2. app.autonomous_sourcing_persona_runs: one run of the writer for one Role, one open run per Role.
-- 3. app.autonomous_sourcing_role_personas, its versions, the companies of a version and the
--    companies a run left uncovered.
-- 4. Four doors: begin a run (returns everything the writer needs), complete it (all versions or
--    none), fail it, and read a Role's personas for the web.
--
-- Locks. Every door that writes takes the Company for share, then the Role for no key update, then
-- the run, then the Role's active personas in id order, the order of the engine's other doors, so a
-- Member's edit or a move to another mode and a run cannot both pass. The read door takes no lock.
--
-- The SQL spec check is looser than the domain validator on text (word count, punctuation, the deny
-- list, a calendar year, protected attributes, the seniority band clamp) which only code can judge,
-- and it never refuses what the domain accepts. A set of personas is checked for its size and its
-- labels here; two personas with equal specs are refused by the domain only.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_table text;
  required_function text;
  required_column text;
begin
  foreach required_table in array array[
    'app.roles', 'app.companies', 'app.members', 'app.ai_runs', 'app.ai_prompt_versions',
    'app.audit_events', 'app.autonomous_sourcing_target_companies',
    'app.autonomous_sourcing_target_company_sources', 'app.autonomous_sourcing_cycles',
    'app.autonomous_sourcing_settings', 'app.autonomous_sourcing_policy_versions',
    'app.autonomous_sourcing_learning_versions', 'app.autonomous_sourcing_learning_lines',
    'app.autonomous_sourcing_briefs', 'app.schema_revisions']::text[] loop
    if pg_catalog.to_regclass(required_table) is null then
      raise exception 'The Role persona store prerequisites are missing: %.', required_table;
    end if;
  end loop;
  foreach required_function in array array[
    'private.reject_immutable_product_row()',
    'private.current_autonomous_sourcing_policy()',
    'private.autonomous_sourcing_current_learnings_version(uuid)',
    'private.autonomous_sourcing_target_order(uuid)',
    'private.autonomous_sourcing_listed_target_ids(uuid)',
    'private.autonomous_sourcing_target_is_excluded(uuid, uuid)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The Role persona store prerequisites are missing: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'autonomous_sourcing_settings.persona_mode',
    'autonomous_sourcing_cycles.persona_mode',
    'autonomous_sourcing_cycles.brief_id',
    'autonomous_sourcing_policy_versions.personas_per_role_max',
    'autonomous_sourcing_policy_versions.persona_source_companies_max',
    'autonomous_sourcing_policy_versions.persona_company_pool']::text[] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = ('app.' || pg_catalog.split_part(required_column, '.', 1))::pg_catalog.regclass
        and attribute_row.attname = pg_catalog.split_part(required_column, '.', 2)
        and not attribute_row.attisdropped)
    then
      raise exception 'The Role persona store prerequisites are missing: %.', required_column;
    end if;
  end loop;
  if pg_catalog.to_regclass('app.autonomous_sourcing_persona_runs') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_role_personas') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_role_persona_versions') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_role_persona_companies') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_persona_run_uncovered_companies') is not null
    or pg_catalog.to_regprocedure('private.begin_autonomous_sourcing_persona_run(uuid, uuid, text, uuid, uuid, uuid, uuid)') is not null
  then
    raise exception 'The Role persona store objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The limits of a persona spec, label and rationale: the values of the domain's
-- autonomousSourcingRolePersonaLimits except titleWordsMaximum, which only code can count.
create function private.autonomous_sourcing_role_persona_limits()
returns table (limit_name text, limit_value integer)
language sql
immutable
set search_path = ''
as $function$
  select limits.limit_name, limits.limit_value
  from (values
    ('titlesMinimum', 1),
    ('titlesMaximum', 8),
    ('titleLength', 100),
    ('locationsMaximum', 5),
    ('locationLength', 100),
    ('experienceYearsMaximum', 50),
    ('minTenureMonthsMaximum', 120),
    ('labelLength', 80),
    ('rationaleLength', 300)
  ) as limits (limit_name, limit_value)
$function$;

-- One line of text a person reads: not null, trimmed, within the length, no line break.
create function private.autonomous_sourcing_role_persona_line_is_valid(p_text text, p_max integer)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    p_text is not null and p_max is not null
      and p_text = pg_catalog.btrim(p_text)
      and pg_catalog.char_length(p_text) between 1 and p_max
      and p_text !~ '[\r\n]',
    false)
$function$;

-- The SQL twin of the domain's structure and range checks of a persona spec (schema version 2).
-- p_source_companies_max is the most employers a list may name.
create function private.autonomous_sourcing_role_persona_spec_is_valid(
  p_spec jsonb,
  p_source_companies_max integer
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  titles_minimum integer;
  titles_maximum integer;
  title_length integer;
  locations_maximum integer;
  location_length integer;
  years_maximum integer;
  tenure_maximum integer;
  key_name text;
  employer_field text;
  list_value jsonb;
  element jsonb;
  element_text text;
  years_value jsonb;
  employer_ids text[];
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p_spec is null or p_source_companies_max is null or p_source_companies_max < 1
    or pg_catalog.jsonb_typeof(p_spec) <> 'object'
  then
    return false;
  end if;
  select limit_row.limit_value into titles_minimum
  from private.autonomous_sourcing_role_persona_limits() as limit_row
  where limit_row.limit_name = 'titlesMinimum';
  select limit_row.limit_value into titles_maximum
  from private.autonomous_sourcing_role_persona_limits() as limit_row
  where limit_row.limit_name = 'titlesMaximum';
  select limit_row.limit_value into title_length
  from private.autonomous_sourcing_role_persona_limits() as limit_row
  where limit_row.limit_name = 'titleLength';
  select limit_row.limit_value into locations_maximum
  from private.autonomous_sourcing_role_persona_limits() as limit_row
  where limit_row.limit_name = 'locationsMaximum';
  select limit_row.limit_value into location_length
  from private.autonomous_sourcing_role_persona_limits() as limit_row
  where limit_row.limit_name = 'locationLength';
  select limit_row.limit_value into years_maximum
  from private.autonomous_sourcing_role_persona_limits() as limit_row
  where limit_row.limit_name = 'experienceYearsMaximum';
  select limit_row.limit_value into tenure_maximum
  from private.autonomous_sourcing_role_persona_limits() as limit_row
  where limit_row.limit_name = 'minTenureMonthsMaximum';

  if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_spec)) <> 9 then
    return false;
  end if;
  foreach key_name in array array[
    'schemaVersion', 'titles', 'currentEmployers', 'employment', 'pastEmployers', 'locations',
    'experienceYears', 'minTenureMonths', 'educationLevel']::text[] loop
    if not (p_spec ? key_name) then
      return false;
    end if;
  end loop;

  if pg_catalog.jsonb_typeof(p_spec -> 'schemaVersion') <> 'number'
    or (p_spec -> 'schemaVersion') <> '2'::jsonb
  then
    return false;
  end if;

  list_value := p_spec -> 'titles';
  if pg_catalog.jsonb_typeof(list_value) <> 'array'
    or pg_catalog.jsonb_array_length(list_value) not between titles_minimum and titles_maximum
  then
    return false;
  end if;
  for element in select entry.value from pg_catalog.jsonb_array_elements(list_value) as entry (value) loop
    if pg_catalog.jsonb_typeof(element) <> 'string' then
      return false;
    end if;
    element_text := element #>> '{}';
    if element_text <> pg_catalog.btrim(element_text)
      or pg_catalog.char_length(element_text) not between 1 and title_length
      or element_text ~ '[\r\n]'
    then
      return false;
    end if;
  end loop;

  foreach employer_field in array array['currentEmployers', 'pastEmployers']::text[] loop
    list_value := p_spec -> employer_field;
    if pg_catalog.jsonb_typeof(list_value) <> 'array'
      or pg_catalog.jsonb_array_length(list_value) > p_source_companies_max
      or (employer_field = 'currentEmployers' and pg_catalog.jsonb_array_length(list_value) < 1)
    then
      return false;
    end if;
    employer_ids := array[]::text[];
    for element in select entry.value from pg_catalog.jsonb_array_elements(list_value) as entry (value) loop
      if pg_catalog.jsonb_typeof(element) <> 'string' then
        return false;
      end if;
      element_text := pg_catalog.lower(element #>> '{}');
      if element_text !~ uuid_pattern then
        return false;
      end if;
      employer_ids := employer_ids || element_text;
    end loop;
    if (select pg_catalog.count(distinct listed.employer_id)
        from pg_catalog.unnest(employer_ids) as listed (employer_id))
      <> pg_catalog.cardinality(employer_ids)
    then
      return false;
    end if;
  end loop;

  if pg_catalog.jsonb_typeof(p_spec -> 'employment') <> 'string'
    or (p_spec ->> 'employment') not in ('current', 'former', 'either')
  then
    return false;
  end if;

  list_value := p_spec -> 'locations';
  if pg_catalog.jsonb_typeof(list_value) <> 'array'
    or pg_catalog.jsonb_array_length(list_value) > locations_maximum
  then
    return false;
  end if;
  for element in select entry.value from pg_catalog.jsonb_array_elements(list_value) as entry (value) loop
    if pg_catalog.jsonb_typeof(element) <> 'string' then
      return false;
    end if;
    element_text := element #>> '{}';
    if element_text <> pg_catalog.btrim(element_text)
      or pg_catalog.char_length(element_text) not between 1 and location_length
      or element_text ~ '[\r\n]'
    then
      return false;
    end if;
  end loop;

  years_value := p_spec -> 'experienceYears';
  if pg_catalog.jsonb_typeof(years_value) <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(years_value)) <> 2
    or not (years_value ? 'min' and years_value ? 'max')
    or pg_catalog.jsonb_typeof(years_value -> 'min') <> 'number'
    or (years_value ->> 'min') !~ '^[0-9]{1,2}$'
  then
    return false;
  end if;
  if (years_value ->> 'min')::integer > years_maximum then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(years_value -> 'max') <> 'null' then
    if pg_catalog.jsonb_typeof(years_value -> 'max') <> 'number'
      or (years_value ->> 'max') !~ '^[0-9]{1,2}$'
    then
      return false;
    end if;
    if (years_value ->> 'max')::integer > years_maximum
      or (years_value ->> 'max')::integer < (years_value ->> 'min')::integer
    then
      return false;
    end if;
  end if;

  if pg_catalog.jsonb_typeof(p_spec -> 'minTenureMonths') <> 'number'
    or (p_spec ->> 'minTenureMonths') !~ '^[0-9]{1,3}$'
  then
    return false;
  end if;
  if (p_spec ->> 'minTenureMonths')::integer > tenure_maximum then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_spec -> 'educationLevel') <> 'string'
    or (p_spec ->> 'educationLevel') not in ('none', 'bachelor', 'master', 'doctorate')
  then
    return false;
  end if;
  return true;
end
$function$;

-- Whether a target company is skipped when searches are planned: it is not the Role's, a Member
-- removed it from the list, or an active exclusion of the Role covers it. An old version keeps the
-- row; this is the one place the rule lives.
create function private.autonomous_sourcing_role_persona_company_is_skipped(
  p_role_id uuid,
  p_target_company_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select not exists (
      select 1 from app.autonomous_sourcing_target_companies as target_row
      where target_row.id = p_target_company_id and target_row.role_id = p_role_id
        and not target_row.excluded)
    or private.autonomous_sourcing_target_is_excluded(p_role_id, p_target_company_id)
$function$;

-- The target companies a new persona version may name, in the one target order: the companies the
-- Companies screen lists, minus the skipped ones and those whose lookup failed or that were dropped.
create function private.autonomous_sourcing_role_persona_offerable_companies(p_role_id uuid)
returns table (target_company_id uuid, list_position bigint)
language sql
stable
security definer
set search_path = ''
as $function$
  select listed.target_company_id, ordered.list_position
  from private.autonomous_sourcing_listed_target_ids(p_role_id) as listed
  join private.autonomous_sourcing_target_order(p_role_id) as ordered
    on ordered.target_company_id = listed.target_company_id
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = listed.target_company_id and target_row.role_id = p_role_id
  where target_row.status not in ('not_found', 'dropped')
    and not private.autonomous_sourcing_role_persona_company_is_skipped(
      p_role_id, listed.target_company_id)
  order by ordered.list_position
$function$;

-- ---------------------------------------------------------------------------
-- 2. Runs
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_persona_runs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  request_key uuid not null,
  trigger text not null,
  status text not null default 'writing',
  cycle_id uuid,
  brief_id uuid not null,
  learnings_version_id uuid,
  policy_version_id uuid not null,
  requested_by_member_id uuid,
  result_ai_run_id uuid,
  ai_cost_micro_usd bigint not null default 0,
  personas_written smallint not null default 0,
  personas_kept smallint not null default 0,
  personas_retired smallint not null default 0,
  failure_reason text,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  active_role_id uuid generated always as (
    case when status = 'writing' then role_id end
  ) stored,
  constraint autonomous_sourcing_persona_runs_pkey primary key (id),
  constraint autonomous_sourcing_persona_runs_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_persona_runs_request_key_key unique (request_key),
  constraint autonomous_sourcing_persona_runs_result_ai_run_key unique (result_ai_run_id),
  constraint autonomous_sourcing_persona_runs_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_persona_runs_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_runs_brief_fkey
    foreign key (brief_id, role_id)
    references app.autonomous_sourcing_briefs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_runs_learnings_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_runs_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint autonomous_sourcing_persona_runs_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_persona_runs_result_ai_run_fkey
    foreign key (result_ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_persona_runs_trigger_check check (
    trigger in ('first', 'brief_changed', 'feedback', 'lessons', 'member_request')),
  constraint autonomous_sourcing_persona_runs_status_check check (
    status in ('writing', 'completed', 'failed')),
  constraint autonomous_sourcing_persona_runs_failure_reason_check check (
    failure_reason is null or failure_reason in (
      'not_enabled', 'role_inactive', 'prompt_unavailable', 'cycle_cap_reached',
      'monthly_cap_reached', 'configuration_unavailable',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_permission_denied', 'provider_rate_limited', 'provider_refused',
      'provider_timeout', 'provider_unavailable', 'provider_unknown_failure',
      'provider_incomplete', 'output_invalid', 'attempt_interrupted',
      'workflow_retries_exhausted')),
  constraint autonomous_sourcing_persona_runs_failed_check check (
    (status = 'failed') = (failure_reason is not null)),
  constraint autonomous_sourcing_persona_runs_result_check check (
    (status = 'completed') = (result_ai_run_id is not null)),
  constraint autonomous_sourcing_persona_runs_ended_check check (
    (status <> 'writing') = (completed_at is not null)),
  constraint autonomous_sourcing_persona_runs_requester_check check (
    (trigger = 'member_request') = (requested_by_member_id is not null)),
  constraint autonomous_sourcing_persona_runs_counts_check check (
    personas_written >= 0 and personas_kept >= 0 and personas_retired >= 0
    and (status = 'completed'
      or (personas_written = 0 and personas_kept = 0 and personas_retired = 0))),
  constraint autonomous_sourcing_persona_runs_cost_check check (
    ai_cost_micro_usd between 0 and 1000000000),
  constraint autonomous_sourcing_persona_runs_lock_check check (lock_version >= 0)
);

create unique index autonomous_sourcing_persona_runs_one_active_key
  on app.autonomous_sourcing_persona_runs (active_role_id);
create index autonomous_sourcing_persona_runs_role_idx
  on app.autonomous_sourcing_persona_runs (role_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Personas, versions, companies and uncovered companies
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_role_personas (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  status text not null default 'active',
  retired_reason text,
  retired_at timestamptz,
  retired_by_member_id uuid,
  retired_by_run_id uuid,
  held_by_member_id uuid,
  held_at timestamptz,
  current_version_id uuid,
  created_by_run_id uuid,
  found_count integer not null default 0,
  code_passed_count integer not null default 0,
  strong_count integer not null default 0,
  maybe_count integer not null default 0,
  no_count integer not null default 0,
  approved_count integer not null default 0,
  rejected_count integer not null default 0,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_role_personas_pkey primary key (id),
  constraint autonomous_sourcing_role_personas_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_role_personas_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_role_personas_retired_run_fkey
    foreign key (retired_by_run_id, role_id)
    references app.autonomous_sourcing_persona_runs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_personas_created_run_fkey
    foreign key (created_by_run_id, role_id)
    references app.autonomous_sourcing_persona_runs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_personas_retired_member_fkey
    foreign key (retired_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_role_personas_held_member_fkey
    foreign key (held_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_role_personas_status_check check (
    status in ('active', 'retired')),
  constraint autonomous_sourcing_role_personas_retired_check check (
    (status = 'retired') = (retired_reason is not null)
    and (status = 'retired') = (retired_at is not null)),
  constraint autonomous_sourcing_role_personas_retired_reason_check check (
    retired_reason is null or retired_reason in (
      'writer_dropped', 'member_retired', 'low_approval')),
  constraint autonomous_sourcing_role_personas_retired_member_check check (
    retired_reason is distinct from 'member_retired' or retired_by_member_id is not null),
  constraint autonomous_sourcing_role_personas_retired_run_check check (
    retired_reason is distinct from 'writer_dropped' or retired_by_run_id is not null),
  constraint autonomous_sourcing_role_personas_held_check check (
    (held_by_member_id is null) = (held_at is null)),
  constraint autonomous_sourcing_role_personas_version_check check (
    (current_version_id is null) = (lock_version = 0)),
  constraint autonomous_sourcing_role_personas_counts_check check (
    found_count >= 0 and code_passed_count >= 0 and strong_count >= 0 and maybe_count >= 0
    and no_count >= 0 and approved_count >= 0 and rejected_count >= 0),
  constraint autonomous_sourcing_role_personas_lock_check check (lock_version >= 0)
);

create index autonomous_sourcing_role_personas_role_idx
  on app.autonomous_sourcing_role_personas (role_id, status, created_at);

create table app.autonomous_sourcing_role_persona_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  persona_id uuid not null,
  version_number integer not null,
  origin text not null,
  schema_version smallint not null,
  spec_json jsonb not null,
  label text not null,
  rationale text not null,
  run_id uuid,
  ai_run_id uuid,
  prompt_version_id uuid,
  brief_id uuid,
  learnings_version_id uuid,
  created_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_role_persona_versions_pkey primary key (id),
  constraint autonomous_sourcing_role_persona_versions_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_role_persona_versions_id_persona_key unique (id, persona_id),
  constraint autonomous_sourcing_role_persona_versions_number_key
    unique (persona_id, version_number),
  constraint autonomous_sourcing_role_persona_versions_persona_fkey
    foreign key (persona_id, role_id)
    references app.autonomous_sourcing_role_personas (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_versions_run_fkey
    foreign key (run_id, role_id)
    references app.autonomous_sourcing_persona_runs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_versions_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_role_persona_versions_prompt_fkey
    foreign key (prompt_version_id) references app.ai_prompt_versions (id) on delete restrict,
  constraint autonomous_sourcing_role_persona_versions_brief_fkey
    foreign key (brief_id, role_id)
    references app.autonomous_sourcing_briefs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_versions_learnings_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_versions_member_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_role_persona_versions_number_check check (version_number > 0),
  constraint autonomous_sourcing_role_persona_versions_origin_check check (
    origin in ('agent', 'human_edit')),
  constraint autonomous_sourcing_role_persona_versions_schema_check check (schema_version = 2),
  constraint autonomous_sourcing_role_persona_versions_spec_check check (
    private.autonomous_sourcing_role_persona_spec_is_valid(spec_json, 50)),
  constraint autonomous_sourcing_role_persona_versions_label_check check (
    private.autonomous_sourcing_role_persona_line_is_valid(label, 80)),
  constraint autonomous_sourcing_role_persona_versions_rationale_check check (
    private.autonomous_sourcing_role_persona_line_is_valid(rationale, 300)),
  constraint autonomous_sourcing_role_persona_versions_author_check check (
    (origin = 'agent' and run_id is not null and ai_run_id is not null
      and brief_id is not null and created_by_member_id is null)
    or (origin = 'human_edit' and created_by_member_id is not null
      and run_id is null and ai_run_id is null))
);

alter table app.autonomous_sourcing_role_personas
  add constraint autonomous_sourcing_role_personas_current_version_fkey
    foreign key (current_version_id, role_id)
    references app.autonomous_sourcing_role_persona_versions (id, role_id) on delete restrict;

create table app.autonomous_sourcing_role_persona_companies (
  persona_version_id uuid not null,
  role_id uuid not null,
  kind text not null,
  ordinal smallint not null,
  target_company_id uuid not null,
  constraint autonomous_sourcing_role_persona_companies_pkey
    primary key (persona_version_id, kind, target_company_id),
  constraint autonomous_sourcing_role_persona_companies_ordinal_key
    unique (persona_version_id, kind, ordinal),
  constraint autonomous_sourcing_role_persona_companies_version_fkey
    foreign key (persona_version_id, role_id)
    references app.autonomous_sourcing_role_persona_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_companies_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_companies_kind_check check (
    kind in ('source', 'past')),
  constraint autonomous_sourcing_role_persona_companies_ordinal_check check (
    ordinal between 0 and 49)
);

create index autonomous_sourcing_role_persona_companies_target_idx
  on app.autonomous_sourcing_role_persona_companies (target_company_id);

create table app.autonomous_sourcing_persona_run_uncovered_companies (
  run_id uuid not null,
  role_id uuid not null,
  target_company_id uuid not null,
  constraint autonomous_sourcing_persona_run_uncovered_companies_pkey
    primary key (run_id, target_company_id),
  constraint autonomous_sourcing_persona_run_uncovered_companies_run_fkey
    foreign key (run_id, role_id)
    references app.autonomous_sourcing_persona_runs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_run_uncovered_companies_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict
);

create index autonomous_sourcing_persona_run_uncovered_companies_target_idx
  on app.autonomous_sourcing_persona_run_uncovered_companies (target_company_id);

create trigger autonomous_sourcing_role_persona_versions_immutable
  before update or delete on app.autonomous_sourcing_role_persona_versions
  for each row execute function private.reject_immutable_product_row();
create trigger autonomous_sourcing_role_persona_companies_immutable
  before update or delete on app.autonomous_sourcing_role_persona_companies
  for each row execute function private.reject_immutable_product_row();
create trigger autonomous_sourcing_persona_run_uncovered_companies_immutable
  before update or delete on app.autonomous_sourcing_persona_run_uncovered_companies
  for each row execute function private.reject_immutable_product_row();

-- A persona row changes only forward. Counters, the pointer, the hold columns and the retirement
-- columns are the only columns an update may change. The pointer's foreign key names the Role, not the
-- persona: a composite key that names the persona's own primary key reads to Prisma as one-to-one
-- (PRO-92), so this trigger is what keeps the pointer on a version of the same persona.
create function private.guard_autonomous_sourcing_role_persona()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  old_number integer;
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'A Role persona is never deleted.';
  end if;
  if tg_op = 'INSERT' then
    if new.current_version_id is not null then
      raise exception using errcode = '55000',
        message = 'A new Role persona has no version yet.';
    end if;
    return new;
  end if;
  if new.id is distinct from old.id or new.role_id is distinct from old.role_id
    or new.created_at is distinct from old.created_at
    or new.created_by_run_id is distinct from old.created_by_run_id
  then
    raise exception using errcode = '55000',
      message = 'A Role persona keeps its identity.';
  end if;
  if old.status = 'retired' and (
    new.status is distinct from old.status
    or new.retired_reason is distinct from old.retired_reason
    or new.retired_at is distinct from old.retired_at
    or new.retired_by_member_id is distinct from old.retired_by_member_id
    or new.retired_by_run_id is distinct from old.retired_by_run_id
    or new.current_version_id is distinct from old.current_version_id
    or new.held_by_member_id is distinct from old.held_by_member_id
    or new.held_at is distinct from old.held_at)
  then
    raise exception using errcode = '55000',
      message = 'A retired Role persona does not change.';
  end if;
  if new.current_version_id is distinct from old.current_version_id then
    select version_row.version_number into old_number
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.id = old.current_version_id;
    if new.current_version_id is null or not exists (
      select 1 from app.autonomous_sourcing_role_persona_versions as version_row
      where version_row.id = new.current_version_id
        and version_row.persona_id = new.id
        and version_row.version_number > coalesce(old_number, 0))
    then
      raise exception using errcode = '55000',
        message = 'A Role persona moves only to a newer version of itself.';
    end if;
  end if;
  return new;
end
$function$;

create trigger autonomous_sourcing_role_personas_guard
  before insert or update or delete on app.autonomous_sourcing_role_personas
  for each row execute function private.guard_autonomous_sourcing_role_persona();

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_persona_runs',
    'autonomous_sourcing_role_personas',
    'autonomous_sourcing_role_persona_versions',
    'autonomous_sourcing_role_persona_companies',
    'autonomous_sourcing_persona_run_uncovered_companies'
  ] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 4. What a run reads: the inputs of the writer
-- ---------------------------------------------------------------------------

-- Everything the writer needs, read from the run's own pins: the brief, the lessons of the pinned
-- version and the limits of the pinned policy come from the run, so a replay sends the same ones.
-- The companies, the personas and the previous uncovered companies are read as they are now.
create function private.autonomous_sourcing_persona_run_inputs(p_run_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.autonomous_sourcing_persona_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  brief_value jsonb;
  lessons_value jsonb := '[]'::jsonb;
  targets_value jsonb;
  personas_value jsonb;
  previous_value jsonb := '[]'::jsonb;
  previous_run_id uuid;
begin
  select run_row.* into run_record
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.id = p_run_id;
  if run_record.id is null then
    return null;
  end if;
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;
  select brief_row.brief_json into brief_value
  from app.autonomous_sourcing_briefs as brief_row
  where brief_row.id = run_record.brief_id and brief_row.role_id = run_record.role_id;

  if run_record.learnings_version_id is not null then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'ref', 'l' || (line_row.ordinal + 1)::text,
        'text', line_row.display_text,
        'origin', line_row.origin_kind)
      order by line_row.ordinal), '[]'::jsonb)
    into lessons_value
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = run_record.learnings_version_id
      and line_row.role_id = run_record.role_id;
  end if;

  select coalesce(pg_catalog.jsonb_agg(picked.entry order by picked.list_position), '[]'::jsonb)
  into targets_value
  from (
    select offered.list_position,
      pg_catalog.jsonb_build_object(
        'targetCompanyId', target_row.id,
        'name', target_row.name,
        'domain', target_row.domain,
        'providerCompanyId', target_row.provider_company_id,
        'listPosition', offered.list_position,
        'sources', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'sourceGroup', source_row.source_group, 'reason', source_row.reason)
            order by source_row.ordinal, source_row.source_group)
          from app.autonomous_sourcing_target_company_sources as source_row
          where source_row.target_company_id = target_row.id
            and source_row.role_id = run_record.role_id), '[]'::jsonb)) as entry
    from private.autonomous_sourcing_role_persona_offerable_companies(run_record.role_id) as offered
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = offered.target_company_id and target_row.role_id = run_record.role_id
    order by offered.list_position
    limit policy_record.persona_company_pool
  ) as picked;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'personaId', persona_row.id,
      'held', persona_row.held_by_member_id is not null,
      'versionId', version_row.id,
      'versionNumber', version_row.version_number,
      'label', version_row.label,
      'rationale', version_row.rationale,
      'spec', version_row.spec_json,
      'numbers', pg_catalog.jsonb_build_object(
        'found', persona_row.found_count,
        'codePassed', persona_row.code_passed_count,
        'strong', persona_row.strong_count,
        'maybe', persona_row.maybe_count,
        'no', persona_row.no_count,
        'approved', persona_row.approved_count,
        'rejected', persona_row.rejected_count))
    order by persona_row.created_at, persona_row.id), '[]'::jsonb)
  into personas_value
  from app.autonomous_sourcing_role_personas as persona_row
  join app.autonomous_sourcing_role_persona_versions as version_row
    on version_row.id = persona_row.current_version_id
  where persona_row.role_id = run_record.role_id and persona_row.status = 'active';

  select run_row.id into previous_run_id
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = run_record.role_id and run_row.status = 'completed'
  order by run_row.completed_at desc, run_row.id desc
  limit 1;
  if previous_run_id is not null then
    select coalesce(pg_catalog.jsonb_agg(offered.target_company_id order by offered.list_position),
      '[]'::jsonb)
    into previous_value
    from app.autonomous_sourcing_persona_run_uncovered_companies as uncovered_row
    join private.autonomous_sourcing_role_persona_offerable_companies(run_record.role_id) as offered
      on offered.target_company_id = uncovered_row.target_company_id
    where uncovered_row.run_id = previous_run_id and uncovered_row.role_id = run_record.role_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'runId', run_record.id,
    'roleId', run_record.role_id,
    'trigger', run_record.trigger,
    'cycleId', run_record.cycle_id,
    'briefId', run_record.brief_id,
    'brief', brief_value,
    'learningsVersionId', run_record.learnings_version_id,
    'lessons', lessons_value,
    'limits', pg_catalog.jsonb_build_object(
      'personasMax', policy_record.personas_per_role_max,
      'sourceCompaniesMax', policy_record.persona_source_companies_max,
      'companyPool', policy_record.persona_company_pool),
    'targetCompanies', targets_value,
    'personas', personas_value,
    'previousUncovered', previous_value);
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. The begin door
-- ---------------------------------------------------------------------------

create function private.begin_autonomous_sourcing_persona_run(
  p_role_id uuid,
  p_request_key uuid,
  p_trigger text,
  p_cycle_id uuid,
  p_brief_id uuid,
  p_requested_by_member_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, run_id uuid, inputs_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_company_id uuid;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  existing_run app.autonomous_sourcing_persona_runs%rowtype;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  setting_mode text;
  open_run_id uuid;
  new_run_id uuid;
  violated text;
  opened_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_role_id is null or p_request_key is null or p_trigger is null or p_brief_id is null
    or p_correlation_id is null
    or p_trigger not in ('first', 'brief_changed', 'feedback', 'lessons', 'member_request')
    or (p_trigger = 'member_request') <> (p_requested_by_member_id is not null)
  then
    return query select 'invalid_request'::text, null::uuid, null::jsonb;
    return;
  end if;
  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = p_role_id;
  if role_company_id is null then
    return query select 'role_not_found'::text, null::uuid, null::jsonb;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row where company_row.id = role_company_id for share;
  select role_row.* into role_record
  from app.roles as role_row where role_row.id = p_role_id for no key update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::jsonb;
    return;
  end if;

  -- A repeat of a request is answered before the Role is judged as it is now.
  select run_row.* into existing_run
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.request_key = p_request_key;
  if existing_run.id is not null then
    if existing_run.role_id <> p_role_id
      or existing_run.trigger <> p_trigger
      or existing_run.cycle_id is distinct from p_cycle_id
      or existing_run.brief_id <> p_brief_id
      or existing_run.requested_by_member_id is distinct from p_requested_by_member_id
    then
      return query select 'idempotency_conflict'::text, null::uuid, null::jsonb;
    elsif existing_run.status = 'writing' then
      return query select 'replayed'::text, existing_run.id,
        private.autonomous_sourcing_persona_run_inputs(existing_run.id);
    else
      return query select 'ended'::text, existing_run.id, null::jsonb;
    end if;
    return;
  end if;

  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null
  then
    return query select 'role_inactive'::text, null::uuid, null::jsonb;
    return;
  end if;
  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  if setting_mode is distinct from 'role_personas' then
    return query select 'not_role_personas'::text, null::uuid, null::jsonb;
    return;
  end if;

  if (p_requested_by_member_id is not null and not exists (
      select 1 from app.members as member_row
      where member_row.id = p_requested_by_member_id
        and member_row.status = 'active'::app.member_status))
    or not exists (
      select 1 from app.autonomous_sourcing_briefs as brief_row
      where brief_row.id = p_brief_id and brief_row.role_id = p_role_id)
  then
    return query select 'invalid_request'::text, null::uuid, null::jsonb;
    return;
  end if;
  if p_cycle_id is not null then
    select cycle_row.* into cycle_record
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = p_cycle_id and cycle_row.role_id = p_role_id;
    if cycle_record.id is null
      or cycle_record.persona_mode <> 'role_personas'
      or cycle_record.brief_id is distinct from p_brief_id
    then
      return query select 'invalid_request'::text, null::uuid, null::jsonb;
      return;
    end if;
  end if;

  select run_row.id into open_run_id
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = p_role_id and run_row.status = 'writing';
  if open_run_id is not null then
    return query select 'run_open'::text, open_run_id, null::jsonb;
    return;
  end if;

  begin
    insert into app.autonomous_sourcing_persona_runs (
      role_id, request_key, trigger, cycle_id, brief_id, learnings_version_id,
      policy_version_id, requested_by_member_id
    ) values (
      p_role_id, p_request_key, p_trigger, p_cycle_id, p_brief_id,
      case when p_cycle_id is not null then cycle_record.learnings_version_id
        else private.autonomous_sourcing_current_learnings_version(p_role_id) end,
      coalesce(cycle_record.policy_version_id,
        (private.current_autonomous_sourcing_policy()).id),
      p_requested_by_member_id
    ) returning id into new_run_id;
  exception
    when unique_violation then
      get stacked diagnostics violated = constraint_name;
      if violated = 'autonomous_sourcing_persona_runs_request_key_key' then
        return query select 'idempotency_conflict'::text, null::uuid, null::jsonb;
        return;
      end if;
      raise;
  end;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.persona_run_opened', 'autonomous_sourcing_persona_run', new_run_id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'runId', new_run_id,
      'trigger', p_trigger,
      'cycleId', p_cycle_id,
      'briefId', p_brief_id),
    opened_time);

  return query select 'opened'::text, new_run_id,
    private.autonomous_sourcing_persona_run_inputs(new_run_id);
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The complete door
-- ---------------------------------------------------------------------------

-- Every refusal is decided before the first write, so a refusal writes nothing; an error after the
-- first write raises and the transaction leaves nothing behind. p_writes is an array of objects
-- with exactly personaId (an active persona of the Role, or null for a new one), label, rationale
-- and spec. A write equal to the persona's current version writes nothing and counts as kept, and
-- so does an active persona the run neither wrote nor retired.
create function private.complete_autonomous_sourcing_persona_run(
  p_run_id uuid,
  p_ai_run_id uuid,
  p_writes jsonb,
  p_retired_persona_ids uuid[],
  p_uncovered_target_company_ids uuid[],
  p_correlation_id uuid
)
returns table (
  outcome text, personas_written integer, personas_kept integer, personas_retired integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  run_record app.autonomous_sourcing_persona_runs%rowtype;
  role_company_id uuid;
  role_record app.roles%rowtype;
  ai_run_record app.ai_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  current_version app.autonomous_sourcing_role_persona_versions%rowtype;
  entry record;
  named_ids uuid[] := array[]::uuid[];
  offered uuid[];
  existing_active integer;
  new_personas integer;
  result_count integer;
  label_total integer;
  label_distinct integer;
  target_persona_id uuid;
  new_version_id uuid;
  next_number integer;
  written_count integer := 0;
  replaced_count integer := 0;
  retired_count integer;
  kept_count integer;
  done_time timestamptz := pg_catalog.transaction_timestamp();
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p_run_id is null or p_ai_run_id is null or p_writes is null
    or p_retired_persona_ids is null or p_uncovered_target_company_ids is null
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  if pg_catalog.jsonb_typeof(p_writes) <> 'array' then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  if pg_catalog.jsonb_array_length(p_writes) > 30
    or exists (
      select 1 from pg_catalog.unnest(p_retired_persona_ids) as listed (id)
      where listed.id is null)
    or exists (
      select 1 from pg_catalog.unnest(p_uncovered_target_company_ids) as listed (id)
      where listed.id is null)
    or (select pg_catalog.count(distinct listed.id)
        from pg_catalog.unnest(p_retired_persona_ids) as listed (id))
      <> pg_catalog.cardinality(p_retired_persona_ids)
    or (select pg_catalog.count(distinct listed.id)
        from pg_catalog.unnest(p_uncovered_target_company_ids) as listed (id))
      <> pg_catalog.cardinality(p_uncovered_target_company_ids)
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  for entry in
    select write_item.value as item
    from pg_catalog.jsonb_array_elements(p_writes) as write_item (value)
  loop
    if pg_catalog.jsonb_typeof(entry.item) <> 'object' then
      return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
      return;
    end if;
    if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(entry.item)) <> 4
      or not (entry.item ? 'personaId' and entry.item ? 'label'
        and entry.item ? 'rationale' and entry.item ? 'spec')
      or pg_catalog.jsonb_typeof(entry.item -> 'personaId') not in ('string', 'null')
      or pg_catalog.jsonb_typeof(entry.item -> 'label') <> 'string'
      or pg_catalog.jsonb_typeof(entry.item -> 'rationale') <> 'string'
    then
      return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
      return;
    end if;
    if pg_catalog.jsonb_typeof(entry.item -> 'personaId') = 'string' then
      if (entry.item ->> 'personaId') !~* uuid_pattern then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
        return;
      end if;
      named_ids := named_ids || (entry.item ->> 'personaId')::uuid;
    end if;
  end loop;
  named_ids := named_ids || p_retired_persona_ids;
  if (select pg_catalog.count(distinct listed.id) from pg_catalog.unnest(named_ids) as listed (id))
    <> pg_catalog.cardinality(named_ids)
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.autonomous_sourcing_persona_runs as run_row where run_row.id = p_run_id;
  if run_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = run_record.role_id;
  perform 1 from app.companies as company_row where company_row.id = role_company_id for share;
  select role_row.* into role_record
  from app.roles as role_row where role_row.id = run_record.role_id for no key update;
  select run_row.* into run_record
  from app.autonomous_sourcing_persona_runs as run_row where run_row.id = p_run_id for update;

  if run_record.status = 'completed' and run_record.result_ai_run_id = p_ai_run_id then
    return query select 'replayed'::text, run_record.personas_written::integer,
      run_record.personas_kept::integer, run_record.personas_retired::integer;
    return;
  end if;
  if run_record.status <> 'writing' then
    return query select 'stale'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select ai_row.* into ai_run_record from app.ai_runs as ai_row where ai_row.id = p_ai_run_id;
  if ai_run_record.id is null
    or ai_run_record.status is distinct from 'succeeded'::app.work_status
    or (ai_run_record.input_manifest_json ->> 'personaRunId') is distinct from p_run_id::text
    or exists (
      select 1 from app.autonomous_sourcing_persona_runs as other_row
      where other_row.result_ai_run_id = p_ai_run_id)
  then
    return query select 'ai_run_invalid'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  perform 1 from app.autonomous_sourcing_role_personas as persona_lock
  where persona_lock.role_id = run_record.role_id and persona_lock.status = 'active'
  order by persona_lock.id
  for update;
  if exists (
    select 1 from pg_catalog.unnest(named_ids) as named (id)
    where not exists (
      select 1 from app.autonomous_sourcing_role_personas as persona_row
      where persona_row.id = named.id and persona_row.role_id = run_record.role_id
        and persona_row.status = 'active'))
  then
    return query select 'persona_not_found'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_role_personas as persona_row
    where persona_row.id = any (named_ids) and persona_row.held_by_member_id is not null)
  then
    return query select 'member_held'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;
  offered := coalesce(array(
    select offerable.target_company_id
    from private.autonomous_sourcing_role_persona_offerable_companies(run_record.role_id)
      as offerable), array[]::uuid[]);
  for entry in
    select write_item.value as item
    from pg_catalog.jsonb_array_elements(p_writes) as write_item (value)
  loop
    if not private.autonomous_sourcing_role_persona_spec_is_valid(
        entry.item -> 'spec', policy_record.persona_source_companies_max)
      or not private.autonomous_sourcing_role_persona_line_is_valid(entry.item ->> 'label', 80)
      or not private.autonomous_sourcing_role_persona_line_is_valid(
        entry.item ->> 'rationale', 300)
    then
      return query select 'spec_invalid'::text, null::integer, null::integer, null::integer;
      return;
    end if;
  end loop;
  for entry in
    select write_item.value as item
    from pg_catalog.jsonb_array_elements(p_writes) as write_item (value)
  loop
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements_text(
        (entry.item -> 'spec' -> 'currentEmployers') || (entry.item -> 'spec' -> 'pastEmployers'))
        as employer (id)
      where employer.id::uuid <> all (offered))
    then
      return query select 'company_not_offered'::text, null::integer, null::integer, null::integer;
      return;
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.unnest(p_uncovered_target_company_ids) as uncovered (id)
    where uncovered.id <> all (offered))
  then
    return query select 'company_not_offered'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select pg_catalog.count(*) into existing_active
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.role_id = run_record.role_id and persona_row.status = 'active';
  select pg_catalog.count(*) into new_personas
  from pg_catalog.jsonb_array_elements(p_writes) as write_item (value)
  where pg_catalog.jsonb_typeof(write_item.value -> 'personaId') = 'null';
  retired_count := pg_catalog.cardinality(p_retired_persona_ids);
  result_count := existing_active - retired_count + new_personas;
  if result_count < 1 or result_count > policy_record.personas_per_role_max then
    return query select 'persona_count'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  with written as (
    select (write_item.value ->> 'personaId')::uuid as persona_id,
      write_item.value ->> 'label' as label
    from pg_catalog.jsonb_array_elements(p_writes) as write_item (value)
  ),
  resulting as (
    select coalesce(written.label, version_row.label) as label
    from app.autonomous_sourcing_role_personas as persona_row
    left join app.autonomous_sourcing_role_persona_versions as version_row
      on version_row.id = persona_row.current_version_id
    left join written on written.persona_id = persona_row.id
    where persona_row.role_id = run_record.role_id and persona_row.status = 'active'
      and persona_row.id <> all (p_retired_persona_ids)
    union all
    select written.label from written where written.persona_id is null
  )
  select pg_catalog.count(resulting.label),
    pg_catalog.count(distinct pg_catalog.lower(resulting.label))
  into label_total, label_distinct
  from resulting;
  if label_total <> label_distinct then
    return query select 'label_duplicate'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  for entry in
    select write_item.value as item
    from pg_catalog.jsonb_array_elements(p_writes) with ordinality as write_item (value, ordinality)
    order by (write_item.value ->> 'personaId') is null,
      (write_item.value ->> 'personaId')::uuid, write_item.ordinality
  loop
    target_persona_id := (entry.item ->> 'personaId')::uuid;
    if target_persona_id is not null then
      select version_row.* into current_version
      from app.autonomous_sourcing_role_persona_versions as version_row
      join app.autonomous_sourcing_role_personas as persona_row
        on persona_row.current_version_id = version_row.id
      where persona_row.id = target_persona_id;
      if current_version.id is not null
        and current_version.spec_json = entry.item -> 'spec'
        and current_version.label = entry.item ->> 'label'
        and current_version.rationale = entry.item ->> 'rationale'
      then
        continue;
      end if;
      replaced_count := replaced_count + 1;
    else
      insert into app.autonomous_sourcing_role_personas (role_id, created_by_run_id)
      values (run_record.role_id, run_record.id)
      returning id into target_persona_id;
    end if;
    select coalesce(pg_catalog.max(version_row.version_number), 0) + 1 into next_number
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.persona_id = target_persona_id;
    insert into app.autonomous_sourcing_role_persona_versions (
      role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale,
      run_id, ai_run_id, prompt_version_id, brief_id, learnings_version_id
    ) values (
      run_record.role_id, target_persona_id, next_number, 'agent', 2, entry.item -> 'spec',
      entry.item ->> 'label', entry.item ->> 'rationale', run_record.id, p_ai_run_id,
      ai_run_record.prompt_version_id, run_record.brief_id, run_record.learnings_version_id
    ) returning id into new_version_id;
    insert into app.autonomous_sourcing_role_persona_companies (
      persona_version_id, role_id, kind, ordinal, target_company_id
    )
    select new_version_id, run_record.role_id, 'source', (listed.ordinal - 1)::smallint,
      listed.id::uuid
    from pg_catalog.jsonb_array_elements_text(entry.item -> 'spec' -> 'currentEmployers')
      with ordinality as listed (id, ordinal);
    insert into app.autonomous_sourcing_role_persona_companies (
      persona_version_id, role_id, kind, ordinal, target_company_id
    )
    select new_version_id, run_record.role_id, 'past', (listed.ordinal - 1)::smallint,
      listed.id::uuid
    from pg_catalog.jsonb_array_elements_text(entry.item -> 'spec' -> 'pastEmployers')
      with ordinality as listed (id, ordinal);
    update app.autonomous_sourcing_role_personas as persona_row
    set current_version_id = new_version_id,
      lock_version = persona_row.lock_version + 1,
      updated_at = done_time
    where persona_row.id = target_persona_id;
    written_count := written_count + 1;
  end loop;

  update app.autonomous_sourcing_role_personas as persona_row
  set status = 'retired',
    retired_reason = 'writer_dropped',
    retired_at = done_time,
    retired_by_run_id = run_record.id,
    lock_version = persona_row.lock_version + 1,
    updated_at = done_time
  where persona_row.id = any (p_retired_persona_ids);

  insert into app.autonomous_sourcing_persona_run_uncovered_companies (
    run_id, role_id, target_company_id
  )
  select run_record.id, run_record.role_id, uncovered.id
  from pg_catalog.unnest(p_uncovered_target_company_ids) as uncovered (id);

  kept_count := existing_active - retired_count - replaced_count;
  update app.autonomous_sourcing_persona_runs as run_row
  set status = 'completed',
    result_ai_run_id = p_ai_run_id,
    personas_written = written_count,
    personas_kept = kept_count,
    personas_retired = retired_count,
    completed_at = done_time,
    lock_version = run_row.lock_version + 1,
    updated_at = done_time
  where run_row.id = run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.persona_run_completed', 'autonomous_sourcing_persona_run',
    run_record.id, 'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', run_record.role_id,
      'runId', run_record.id,
      'aiRunId', p_ai_run_id,
      'personasWritten', written_count,
      'personasKept', kept_count,
      'personasRetired', retired_count,
      'uncoveredCompanies', pg_catalog.cardinality(p_uncovered_target_company_ids)),
    done_time);

  return query select 'completed'::text, written_count, kept_count, retired_count;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. The fail door
-- ---------------------------------------------------------------------------

create function private.fail_autonomous_sourcing_persona_run(
  p_run_id uuid,
  p_failure_reason text,
  p_correlation_id uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  run_record app.autonomous_sourcing_persona_runs%rowtype;
  role_company_id uuid;
  failed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_run_id is null or p_failure_reason is null or p_correlation_id is null
    or p_failure_reason not in (
      'not_enabled', 'role_inactive', 'prompt_unavailable', 'cycle_cap_reached',
      'monthly_cap_reached', 'configuration_unavailable',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_permission_denied', 'provider_rate_limited', 'provider_refused',
      'provider_timeout', 'provider_unavailable', 'provider_unknown_failure',
      'provider_incomplete', 'output_invalid', 'attempt_interrupted',
      'workflow_retries_exhausted')
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  select run_row.* into run_record
  from app.autonomous_sourcing_persona_runs as run_row where run_row.id = p_run_id;
  if run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = run_record.role_id;
  perform 1 from app.companies as company_row where company_row.id = role_company_id for share;
  perform 1 from app.roles as role_row where role_row.id = run_record.role_id for no key update;
  select run_row.* into run_record
  from app.autonomous_sourcing_persona_runs as run_row where run_row.id = p_run_id for update;

  if run_record.status = 'failed' then
    return query select 'replayed'::text;
    return;
  end if;
  if run_record.status = 'completed' then
    return query select 'stale'::text;
    return;
  end if;

  update app.autonomous_sourcing_persona_runs as run_row
  set status = 'failed',
    failure_reason = p_failure_reason,
    completed_at = failed_time,
    lock_version = run_row.lock_version + 1,
    updated_at = failed_time
  where run_row.id = run_record.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.persona_run_failed', 'autonomous_sourcing_persona_run',
    run_record.id, 'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', run_record.role_id,
      'runId', run_record.id,
      'failureReason', p_failure_reason),
    failed_time);
  return query select 'failed'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. The read door
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_role_personas(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, personas_json jsonb, latest_run_json jsonb, uncovered_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  setting_mode text;
  latest_run app.autonomous_sourcing_persona_runs%rowtype;
  completed_run_id uuid;
  personas_value jsonb;
  uncovered_value jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status)
  then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;
  if p_role_id is null or not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id)
  then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;
  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = p_role_id;
  if setting_mode is distinct from 'role_personas' then
    return query select 'loaded'::text, '[]'::jsonb, null::jsonb, '[]'::jsonb;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'personaId', persona_row.id,
      'lockVersion', persona_row.lock_version,
      'label', version_row.label,
      'rationale', version_row.rationale,
      'titles', version_row.spec_json -> 'titles',
      'employment', version_row.spec_json -> 'employment',
      'locations', version_row.spec_json -> 'locations',
      'experienceYearsMin', version_row.spec_json -> 'experienceYears' -> 'min',
      'experienceYearsMax', version_row.spec_json -> 'experienceYears' -> 'max',
      'minTenureMonths', version_row.spec_json -> 'minTenureMonths',
      'educationLevel', version_row.spec_json -> 'educationLevel',
      'sourceCompanies', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'targetCompanyId', company_row.target_company_id,
            'name', target_row.name,
            'skipped', private.autonomous_sourcing_role_persona_company_is_skipped(
              p_role_id, company_row.target_company_id))
          order by company_row.ordinal)
        from app.autonomous_sourcing_role_persona_companies as company_row
        join app.autonomous_sourcing_target_companies as target_row
          on target_row.id = company_row.target_company_id
          and target_row.role_id = company_row.role_id
        where company_row.persona_version_id = version_row.id and company_row.kind = 'source'),
        '[]'::jsonb),
      'pastEmployers', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'targetCompanyId', company_row.target_company_id,
            'name', target_row.name,
            'skipped', private.autonomous_sourcing_role_persona_company_is_skipped(
              p_role_id, company_row.target_company_id))
          order by company_row.ordinal)
        from app.autonomous_sourcing_role_persona_companies as company_row
        join app.autonomous_sourcing_target_companies as target_row
          on target_row.id = company_row.target_company_id
          and target_row.role_id = company_row.role_id
        where company_row.persona_version_id = version_row.id and company_row.kind = 'past'),
        '[]'::jsonb),
      'origin', version_row.origin,
      'versionNumber', version_row.version_number,
      'versionCount', (
        select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_versions as count_row
        where count_row.persona_id = persona_row.id),
      'versionCreatedAt', version_row.created_at,
      'held', persona_row.held_by_member_id is not null,
      'heldAt', persona_row.held_at,
      'numbers', pg_catalog.jsonb_build_object(
        'found', persona_row.found_count,
        'codePassed', persona_row.code_passed_count,
        'strong', persona_row.strong_count,
        'maybe', persona_row.maybe_count,
        'no', persona_row.no_count,
        'approved', persona_row.approved_count,
        'rejected', persona_row.rejected_count))
    order by persona_row.created_at, persona_row.id), '[]'::jsonb)
  into personas_value
  from app.autonomous_sourcing_role_personas as persona_row
  join app.autonomous_sourcing_role_persona_versions as version_row
    on version_row.id = persona_row.current_version_id
  where persona_row.role_id = p_role_id and persona_row.status = 'active';

  select run_row.* into latest_run
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = p_role_id
  order by run_row.created_at desc, run_row.id desc
  limit 1;
  select run_row.id into completed_run_id
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = p_role_id and run_row.status = 'completed'
  order by run_row.completed_at desc, run_row.id desc
  limit 1;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'targetCompanyId', target_row.id, 'name', target_row.name)
    order by target_row.name collate pg_catalog."C", target_row.id), '[]'::jsonb)
  into uncovered_value
  from app.autonomous_sourcing_persona_run_uncovered_companies as uncovered_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = uncovered_row.target_company_id and target_row.role_id = uncovered_row.role_id
  where uncovered_row.run_id = completed_run_id and uncovered_row.role_id = p_role_id;

  return query select 'loaded'::text, personas_value,
    case when latest_run.id is null then null::jsonb
      else pg_catalog.jsonb_build_object(
        'runId', latest_run.id,
        'trigger', latest_run.trigger,
        'status', latest_run.status,
        'failureReason', latest_run.failure_reason,
        'personasWritten', latest_run.personas_written,
        'personasKept', latest_run.personas_kept,
        'personasRetired', latest_run.personas_retired,
        'createdAt', latest_run.created_at,
        'completedAt', latest_run.completed_at) end,
    uncovered_value;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments
-- ---------------------------------------------------------------------------

comment on table app.autonomous_sourcing_persona_runs is
  'PRO-783. One run of the persona writer for one Role: it pins the brief snapshot, the policy version and the lessons version it reads, and ends completed (every version, company row, retirement and uncovered row written in one transaction) or failed with a closed reason. At most one run per Role is writing. A completed run records its counts and the AI run that wrote the answer. Holds ids, counts, cost and closed codes, no persona text. Written through security definer doors only.';
comment on column app.autonomous_sourcing_persona_runs.request_key is
  'PRO-783. The caller''s idempotency key, unique across runs: a repeat of the same request returns the same run, the same key with other input is refused.';
comment on column app.autonomous_sourcing_persona_runs.trigger is
  'PRO-783. What made the run necessary: first (the Role has no persona), brief_changed, feedback, lessons or member_request. A member_request names the requesting Member and no other trigger does.';
comment on column app.autonomous_sourcing_persona_runs.brief_id is
  'PRO-783. The brief snapshot the writer reads, pinned when the run opens. It is a brief of the run''s own Role.';
comment on column app.autonomous_sourcing_persona_runs.learnings_version_id is
  'PRO-783. The lessons version the writer reads: the cycle''s when the run belongs to a cycle, else the Role''s current one. Null when the Role has no lessons yet.';
comment on column app.autonomous_sourcing_persona_runs.policy_version_id is
  'PRO-783. The policy version whose persona limits the run is held to: the cycle''s when the run belongs to a cycle, else the one in force.';
comment on column app.autonomous_sourcing_persona_runs.ai_cost_micro_usd is
  'PRO-783. What the writer''s calls cost, in millionths of a US dollar. Written by the writer''s attempt doors; not yet counted in the Role''s month spend.';
comment on column app.autonomous_sourcing_persona_runs.personas_kept is
  'PRO-783. The active personas the run neither wrote nor retired, Member-held ones included. Zero unless the run completed.';
comment on column app.autonomous_sourcing_persona_runs.failure_reason is
  'PRO-783. A closed reason, set exactly when the run failed.';
comment on column app.autonomous_sourcing_persona_runs.active_role_id is
  'PRO-783. The Role while the run is writing, else null. Its unique index is the one-open-run-per-Role rule; a stored generated column rather than a partial index on role_id, because a unique index on a column that composite foreign keys name reads to Prisma as total and infers those relations one-to-one, which is false (PRO-92).';

comment on table app.autonomous_sourcing_role_personas is
  'PRO-783. A search persona of a Role: a kind of person searched across companies. The row holds only what changes: its status (active, or retired once with a reason), whether a Member has taken it over, a pointer to its newest version and the numbers its results have earned. What the persona says is in its versions. Never deleted, and a trigger lets the pointer move only forward. Written through security definer doors only.';
comment on column app.autonomous_sourcing_role_personas.current_version_id is
  'PRO-783. The newest version of this persona. Null only before its first version, when the lock version is 0. The foreign key names a version of the same Role and the guard trigger a version of this persona.';
comment on column app.autonomous_sourcing_role_personas.held_by_member_id is
  'PRO-783. The Member who took the persona over, so the writer leaves it as it is. Null when the writer owns it.';
comment on column app.autonomous_sourcing_role_personas.retired_reason is
  'PRO-783. writer_dropped (a run left it out), member_retired or low_approval. Set exactly when the persona is retired, and never changed after.';
comment on column app.autonomous_sourcing_role_personas.found_count is
  'PRO-783. People the persona''s searches returned. Counters are written by later doors; every counter starts at 0 and none is negative.';
comment on column app.autonomous_sourcing_role_personas.code_passed_count is
  'PRO-783. People of those that passed the code check of the persona''s spec.';
comment on column app.autonomous_sourcing_role_personas.strong_count is
  'PRO-783. No door of this migration writes it. People the judge called strong.';
comment on column app.autonomous_sourcing_role_personas.maybe_count is
  'PRO-783. No door of this migration writes it. People the judge called maybe.';
comment on column app.autonomous_sourcing_role_personas.no_count is
  'PRO-783. No door of this migration writes it. People the judge called no.';
comment on column app.autonomous_sourcing_role_personas.approved_count is
  'PRO-783. No door of this migration writes it. People a Member approved.';
comment on column app.autonomous_sourcing_role_personas.rejected_count is
  'PRO-783. No door of this migration writes it. People a Member rejected.';
comment on column app.autonomous_sourcing_role_personas.lock_version is
  'PRO-783. Bumped by every new version and by the retirement; a Member door compares it.';

comment on table app.autonomous_sourcing_role_persona_versions is
  'PRO-783. One version of a persona, immutable: its spec (schema version 2), a one-line label and rationale, who wrote it (the persona writer, with the run, the AI run, the prompt version, the brief snapshot and the lessons version it read, or a Member edit) and a version number that counts up from 1 per persona. A trigger rejects every update and delete. Both keys carry the Role.';
comment on column app.autonomous_sourcing_role_persona_versions.spec_json is
  'PRO-783. The persona spec, schema version 2: titles, current and past employers as target company ids, employment, locations, experience years, minimum tenure and education level. A check re-runs the structure and range rules of the domain validator; text rules stay in code. Holds no personal data.';
comment on column app.autonomous_sourcing_role_persona_versions.label is
  'PRO-783. Model text, one line a person reads. Written by the persona writer or a Member, never searched or checked for meaning, screened for age and gender by the application before it reaches a door. May describe kinds of people in the model''s words.';
comment on column app.autonomous_sourcing_role_persona_versions.rationale is
  'PRO-783. Model text, one line a person reads. Written by the persona writer or a Member, never searched or checked for meaning, screened for age and gender by the application before it reaches a door.';
comment on column app.autonomous_sourcing_role_persona_versions.origin is
  'PRO-783. agent when the persona writer wrote it, human_edit when a Member did.';

comment on table app.autonomous_sourcing_role_persona_companies is
  'PRO-783. The companies one persona version names, immutable: source companies (where its people work now) and past employers (where they used to work), each a target company of the same Role. A company a Member later removes or excludes keeps its row and is skipped when searches are planned. Holds ids and an order.';
comment on column app.autonomous_sourcing_role_persona_companies.ordinal is
  'PRO-783. The position of the company in the spec''s list, from 0.';

comment on table app.autonomous_sourcing_persona_run_uncovered_companies is
  'PRO-783. The offered target companies no persona of a completed run covers, immutable, each a target company of the same Role. The next run reads them first. Holds ids.';

comment on function private.autonomous_sourcing_role_persona_limits() is
  'PRO-783. The limits of a persona spec, label and rationale: the values of the domain''s autonomousSourcingRolePersonaLimits except titleWordsMaximum, which only code can count. scripts/database/autonomous-sourcing-role-persona-catalogue.test.ts fails when a value differs. Immutable helper, granted to no runtime.';
comment on function private.autonomous_sourcing_role_persona_line_is_valid(text, integer) is
  'PRO-783. True for a label or rationale that is not null, trimmed, within the length and free of line breaks. Immutable helper, granted to no runtime.';
comment on function private.autonomous_sourcing_role_persona_spec_is_valid(jsonb, integer) is
  'PRO-783. The SQL twin of the structure and range checks of the domain''s persona validator, schema version 2: exactly the nine keys of the spec, typed values, list sizes within the limits (employers within p_source_companies_max, current employers at least 1, no employer twice), trimmed titles and places without line breaks, a closed employment and education level, and whole numbers in range. Looser than the domain on text content (word count, punctuation, the deny list, a calendar year, protected attributes, the seniority band clamp), which only code can judge, and it never refuses what the domain accepts. Immutable helper, granted to no runtime.';
comment on function private.autonomous_sourcing_role_persona_company_is_skipped(uuid, uuid) is
  'PRO-783. Whether a target company is skipped when searches are planned: it is not the Role''s, a Member removed it (excluded), or an active exclusion of the Role covers it. Old versions keep the row. The one place the rule lives, so the search planner and the read agree. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_role_persona_offerable_companies(uuid) is
  'PRO-783. The target companies a new persona version may name, with their position in the one target order: the companies the Companies screen lists, minus skipped ones and those whose lookup failed (not_found) or that were dropped. Helper, granted to no runtime.';
comment on function private.guard_autonomous_sourcing_role_persona() is
  'PRO-783. Before-insert-update-or-delete trigger of app.autonomous_sourcing_role_personas: raises 55000 on a delete, on an insert that already has a pointer, on a change of id, Role, creation time or creating run, on any change of a retired persona except its counters, and on a pointer that is not a version of the same persona with a higher number than the current one. Trigger function, granted to no runtime.';
comment on function private.autonomous_sourcing_persona_run_inputs(uuid) is
  'PRO-783. Everything the writer reads for one run as a JSON document with exactly the keys runId, roleId, trigger, cycleId, briefId, brief, learningsVersionId, lessons, limits, targetCompanies, personas and previousUncovered. The brief, the lessons and the limits come from the run''s own pins; the offered companies (the first companyPool in target order), the active personas with their current version and numbers, and the uncovered companies of the latest completed run that are still offered are read as they are now. Takes no lock and writes nothing. Helper, granted to no runtime.';
comment on function private.begin_autonomous_sourcing_persona_run(uuid, uuid, text, uuid, uuid, uuid, uuid) is
  'PRO-783. Worker only. Opens a persona-writing run for a role_personas Role and returns the writer''s inputs. It takes Company share and Role no key update; a repeat of a request key is answered first (replayed with rebuilt inputs while the run is writing, ended after, idempotency_conflict for other input), then it refuses an inactive Role or Company, a Role that is not in role_personas mode, an unknown or inactive requesting Member, a brief or cycle that is not the Role''s and a cycle that did not open with that brief. Another writing run answers run_open. It pins the cycle''s policy and lessons versions, or the current ones, and writes one audit row with ids only. Checks no switch, pause, prompt or cap: the writer''s attempt doors do. Outcomes: opened, replayed, ended, run_open, idempotency_conflict, invalid_request, role_not_found, role_inactive, not_role_personas.';
comment on function private.complete_autonomous_sourcing_persona_run(uuid, uuid, jsonb, uuid[], uuid[], uuid) is
  'PRO-783. Worker only. Completes a writing run with the persona writer''s answer: for each write a new persona or a new version of an active persona of the Role, with its company rows, then the retirements (writer_dropped) and the uncovered companies, all in one transaction. It takes Company share, Role no key update, the run and the Role''s active personas in id order, requires a succeeded AI run whose manifest names this run, and decides every refusal before the first write. A write equal to the persona''s current version writes nothing. Held personas are never written or retired by it. Outcomes: completed, replayed (same AI run), stale, not_found, invalid_request, ai_run_invalid, persona_not_found, member_held, company_not_offered, spec_invalid, persona_count, label_duplicate. Two personas with equal specs are refused by the domain only.';
comment on function private.fail_autonomous_sourcing_persona_run(uuid, text, uuid) is
  'PRO-783. Worker only. Ends a writing run as failed with a closed reason and writes one audit row; the personas stay as they were, so the previous ones stay in force. Outcomes: failed, replayed, stale (the run completed), not_found, invalid_request.';
comment on function private.load_autonomous_sourcing_role_personas(uuid, uuid, uuid) is
  'PRO-783. Web only. Active-Member read of a Role''s active personas, each with its newest version in plain fields, its source and past-employer companies by name (skipped says a Member has since removed or excluded the company), its version count, whether a Member holds it and its seven numbers; the Role''s newest run; and the companies the newest completed run left uncovered. A Role that is not in role_personas mode loads an empty list. Takes no lock and writes nothing. Outcomes: loaded, actor_forbidden, role_not_found.';

-- ---------------------------------------------------------------------------
-- 10. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_role_persona_limits(),
  private.autonomous_sourcing_role_persona_line_is_valid(text, integer),
  private.autonomous_sourcing_role_persona_spec_is_valid(jsonb, integer),
  private.autonomous_sourcing_role_persona_company_is_skipped(uuid, uuid),
  private.autonomous_sourcing_role_persona_offerable_companies(uuid),
  private.guard_autonomous_sourcing_role_persona(),
  private.autonomous_sourcing_persona_run_inputs(uuid),
  private.begin_autonomous_sourcing_persona_run(uuid, uuid, text, uuid, uuid, uuid, uuid),
  private.complete_autonomous_sourcing_persona_run(uuid, uuid, jsonb, uuid[], uuid[], uuid),
  private.fail_autonomous_sourcing_persona_run(uuid, text, uuid),
  private.load_autonomous_sourcing_role_personas(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.begin_autonomous_sourcing_persona_run(uuid, uuid, text, uuid, uuid, uuid, uuid),
  private.complete_autonomous_sourcing_persona_run(uuid, uuid, jsonb, uuid[], uuid[], uuid),
  private.fail_autonomous_sourcing_persona_run(uuid, text, uuid)
to provena_worker;
grant execute on function
  private.load_autonomous_sourcing_role_personas(uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 11. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
  door_signature text;
  runtime_role text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_persona_runs',
    'autonomous_sourcing_role_personas',
    'autonomous_sourcing_role_persona_versions',
    'autonomous_sourcing_role_persona_companies',
    'autonomous_sourcing_persona_run_uncovered_companies'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_class as relation
      where relation.oid = pg_catalog.to_regclass('app.' || table_name)
        and relation.relrowsecurity)
      or not exists (
        select 1 from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select')
      or pg_catalog.has_table_privilege('provena_web', 'app.' || table_name, 'select')
      or pg_catalog.has_table_privilege('provena_worker', 'app.' || table_name, 'select')
      or not pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name, 'select')
    then
      raise exception 'The Role persona store table % lacks its row-level security or grants.',
        table_name;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_persona_runs'::pg_catalog.regclass
      and attribute_row.attname = 'active_role_id' and attribute_row.attgenerated = 's')
    or pg_catalog.to_regclass('app.autonomous_sourcing_persona_runs_one_active_key') is null
    or (select pg_catalog.count(*) from private.autonomous_sourcing_role_persona_limits()) <> 9
  then
    raise exception 'The Role persona store lacks its one-open-run key or its limits.';
  end if;
  foreach door_signature in array array[
    'private.begin_autonomous_sourcing_persona_run(uuid, uuid, text, uuid, uuid, uuid, uuid)',
    'private.complete_autonomous_sourcing_persona_run(uuid, uuid, jsonb, uuid[], uuid[], uuid)',
    'private.fail_autonomous_sourcing_persona_run(uuid, text, uuid)',
    'private.load_autonomous_sourcing_role_personas(uuid, uuid, uuid)'
  ]::text[] loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, door_signature, 'EXECUTE')
        is distinct from (
          runtime_role = case when door_signature like 'private.load_%'
            then 'provena_web' else 'provena_worker' end)
      then
        raise exception 'The Role persona store door % has the wrong grant for %.',
          door_signature, runtime_role;
      end if;
    end loop;
  end loop;
end
$check$;

-- Additive: tables, helpers and four doors that nothing calls yet, so only the schema head moves and
-- every minimum stays where it was.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129115217', '20261127081500', null);

reset search_path;
reset role;

commit;
