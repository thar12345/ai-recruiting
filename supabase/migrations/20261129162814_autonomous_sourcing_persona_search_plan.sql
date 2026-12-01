begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-787. The search plan of a Role in the role_personas mode: the searches a round will send, saved
-- before any of them is paid for.
--
-- A persona describes a kind of person and a search is a paid call. The domain turns each active
-- persona's current version into ordered query variants per source company and for the wider market
-- and builds a plan inside the round's caps; this migration stores that plan and re-checks every
-- safety rule in SQL, so a bug in the planner cannot save a search the engine must not send.
--
-- 1. Two cycle columns: when the plan was saved, and why it stopped adding searches.
-- 2. app.autonomous_sourcing_cycle_role_personas: one immutable row per persona the plan served, with
--    the version it pinned and what came of it, so a later edit or retirement cannot change a plan.
-- 3. app.autonomous_sourcing_persona_searches: one row per planned search, saved as planned before
--    any call, or as not_sent when the query was refused. Its plan columns never change; its status
--    only moves forward.
-- 4. app.autonomous_sourcing_search_yields: for each Role and fingerprint, what its last send found,
--    so the next plan skips a search that found too few new people until its cool-down passes. The
--    persist door of the dispatch ticket writes it; nothing here does.
-- 5. Helpers: why a company gets no search, which fingerprints are exhausted, how much room the
--    caps leave, the check of a submitted plan's shape and of its rules, the settle of a planned
--    search that will not be sent, and the guard of a search row.
-- 6. private.autonomous_sourcing_role_inflight_micro_usd(uuid) is replaced whole with the same
--    signature and shape: the body the persona writer left, plus the reserve of a dispatched
--    persona search.
-- 7. Two worker doors: load the inputs of a plan, and save it all or nothing, once per cycle.
--
-- Nothing calls the doors yet and no provider is called. The save door does not move the cycle on:
-- the round job owns the stages.
--
-- Locks. The save door takes the Company for share, the Role for share and then the cycle for
-- update, the order of the persona writer's doors (PRO-784), which take the Role before the cycle,
-- so a writer attempt, a persona completion or a Member's edit of a persona cannot pass the plan
-- unseen. A Member's removal of a target company takes the cycle first and the target after it,
-- never the Role, so a removal and a save meet on the cycle row: one of them runs first and the
-- other either refuses the company or leaves a planned search the dispatch re-check settles. The
-- load door takes no lock.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_table text;
  required_function text;
  required_column text;
  inflight_definition text;
begin
  foreach required_table in array array[
    'app.roles', 'app.companies', 'app.autonomous_sourcing_cycles',
    'app.autonomous_sourcing_settings', 'app.autonomous_sourcing_policy_versions',
    'app.autonomous_sourcing_target_companies', 'app.autonomous_sourcing_exclusions',
    'app.autonomous_sourcing_searches', 'app.autonomous_sourcing_role_personas',
    'app.autonomous_sourcing_role_persona_versions',
    'app.autonomous_sourcing_role_persona_companies', 'app.schema_revisions']::text[] loop
    if pg_catalog.to_regclass(required_table) is null then
      raise exception 'The persona search plan prerequisites are missing: %.', required_table;
    end if;
  end loop;
  foreach required_function in array array[
    'private.reject_immutable_product_row()',
    'private.autonomous_sourcing_role_persona_company_is_skipped(uuid, uuid)',
    'private.autonomous_sourcing_target_order(uuid)',
    'private.autonomous_sourcing_exclusion_matches(uuid, text, text, text, uuid, text, text, text, text)',
    'private.autonomous_sourcing_company_name_key(text)',
    'private.autonomous_sourcing_company_domain_key(text)',
    'private.autonomous_sourcing_search_reserve_micro_usd(integer)',
    'private.autonomous_sourcing_month_spend_micro_usd(uuid)',
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The persona search plan prerequisites are missing: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'autonomous_sourcing_cycles.persona_mode',
    'autonomous_sourcing_cycles.brief_id',
    'autonomous_sourcing_cycles.policy_version_id',
    'autonomous_sourcing_target_companies.status_reason',
    'autonomous_sourcing_policy_versions.cycle_cap_micro_usd',
    'autonomous_sourcing_policy_versions.monthly_role_cap_micro_usd',
    'autonomous_sourcing_policy_versions.searches_per_cycle_max',
    'autonomous_sourcing_policy_versions.profiles_per_search',
    'autonomous_sourcing_policy_versions.market_searches_per_persona',
    'autonomous_sourcing_policy_versions.market_spend_share_max_percent',
    'autonomous_sourcing_policy_versions.search_min_new_percent',
    'autonomous_sourcing_policy_versions.search_cooldown_days']::text[] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = ('app.' || pg_catalog.split_part(required_column, '.', 1))::pg_catalog.regclass
        and attribute_row.attname = pg_catalog.split_part(required_column, '.', 2)
        and not attribute_row.attisdropped)
    then
      raise exception 'The persona search plan prerequisites are missing: %.', required_column;
    end if;
  end loop;

  -- The in-flight helper is replaced whole below, so its live text must be the one this migration
  -- was written against: with the stage lookups', the learning agent's and the persona writer's
  -- terms, and without the persona searches'.
  inflight_definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_stage_lookups') = 0
    or pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_learning_runs') = 0
    or pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_persona_runs') = 0
    or pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_persona_searches') <> 0
  then
    raise exception 'The persona search plan found an unexpected in-flight helper definition.';
  end if;

  if pg_catalog.to_regclass('app.autonomous_sourcing_cycle_role_personas') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_persona_searches') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_search_yields') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname in ('persona_searches_planned_at', 'persona_search_plan_stop')
        and not attribute_row.attisdropped)
    or pg_catalog.to_regprocedure('private.plan_autonomous_sourcing_persona_searches(uuid, jsonb, uuid)') is not null
  then
    raise exception 'The persona search plan objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Cycles: when the plan was saved and why it stopped
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_cycles
  add column persona_searches_planned_at timestamptz,
  add column persona_search_plan_stop text,
  add constraint autonomous_sourcing_cycles_persona_plan_mode_check check (
    persona_searches_planned_at is null or persona_mode = 'role_personas'),
  add constraint autonomous_sourcing_cycles_persona_plan_stop_check check (
    persona_search_plan_stop is null or (
      persona_search_plan_stop in ('search_limit', 'cycle_cap_reached', 'monthly_cap_reached')
      and persona_searches_planned_at is not null));

comment on column app.autonomous_sourcing_cycles.persona_searches_planned_at is
  'PRO-787. When a role_personas cycle saved its search plan. Null until the plan door writes it; the plan is saved once, so a retried step never plans a different set. Only a role_personas cycle has one.';
comment on column app.autonomous_sourcing_cycles.persona_search_plan_stop is
  'PRO-787. Why the plan stopped adding searches before every persona was served: search_limit, cycle_cap_reached or monthly_cap_reached. Null when the plan served every persona it could. Set with persona_searches_planned_at.';

-- ---------------------------------------------------------------------------
-- 2. The personas a plan served
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_cycle_role_personas (
  cycle_id uuid not null,
  role_id uuid not null,
  persona_id uuid not null,
  persona_version_id uuid not null,
  plan_rank smallint not null,
  plan_status text not null,
  company_searches_planned smallint not null default 0,
  market_searches_planned smallint not null default 0,
  queries_refused smallint not null default 0,
  companies_skipped smallint not null default 0,
  variants_skipped_low_yield smallint not null default 0,
  pairs_exhausted smallint not null default 0,
  duplicates_skipped smallint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_cycle_role_personas_pkey primary key (cycle_id, persona_id),
  constraint autonomous_sourcing_cycle_role_personas_version_key
    unique (cycle_id, persona_version_id),
  constraint autonomous_sourcing_cycle_role_personas_rank_key unique (cycle_id, plan_rank),
  constraint autonomous_sourcing_cycle_role_personas_pin_key
    unique (cycle_id, persona_id, persona_version_id),
  constraint autonomous_sourcing_cycle_role_personas_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_cycle_role_personas_persona_fkey
    foreign key (persona_id, role_id)
    references app.autonomous_sourcing_role_personas (id, role_id) on delete restrict,
  constraint autonomous_sourcing_cycle_role_personas_version_fkey
    foreign key (persona_version_id, persona_id)
    references app.autonomous_sourcing_role_persona_versions (id, persona_id) on delete restrict,
  constraint autonomous_sourcing_cycle_role_personas_status_check check (
    plan_status in ('planned', 'exhausted', 'not_reached')),
  constraint autonomous_sourcing_cycle_role_personas_planned_check check (
    (plan_status = 'planned') = (company_searches_planned + market_searches_planned > 0)),
  constraint autonomous_sourcing_cycle_role_personas_counts_check check (
    plan_rank >= 0 and company_searches_planned >= 0 and market_searches_planned >= 0
    and queries_refused >= 0 and companies_skipped >= 0 and variants_skipped_low_yield >= 0
    and pairs_exhausted >= 0 and duplicates_skipped >= 0)
);

comment on table app.autonomous_sourcing_cycle_role_personas is
  'PRO-787. One row for each persona a cycle''s search plan served, with the persona version the plan pinned, its place in the search order and what came of it: planned (it has searches), exhausted (every search it could make is exhausted or refused, which the persona upkeep reads) or not_reached (a cap stopped the plan first). Immutable, written by the plan door only; a later edit or retirement of the persona never changes it. Counts only, no text.';
comment on column app.autonomous_sourcing_cycle_role_personas.plan_rank is
  'PRO-787. The persona''s place in the plan''s search order, from zero: personas no Member has judged yet first, then by approval rate.';
comment on column app.autonomous_sourcing_cycle_role_personas.company_searches_planned is
  'PRO-787. How many company searches the plan holds for the persona, at most one for each source company.';
comment on column app.autonomous_sourcing_cycle_role_personas.queries_refused is
  'PRO-787. How many of the persona''s queries the protected attribute screen refused; each is stored as a search that was not sent.';
comment on column app.autonomous_sourcing_cycle_role_personas.pairs_exhausted is
  'PRO-787. How many of the persona''s company pairs, and its market pair, had every variant exhausted or refused.';

create trigger autonomous_sourcing_cycle_role_personas_immutable
  before update or delete on app.autonomous_sourcing_cycle_role_personas
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 3. The searches of a plan
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_persona_searches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  cycle_id uuid not null,
  persona_id uuid not null,
  persona_version_id uuid not null,
  plan_ordinal smallint not null,
  scope text not null,
  target_company_id uuid,
  variant_kind text not null,
  variant_index smallint not null,
  fingerprint text not null,
  query_text text,
  num_results smallint not null,
  reserve_micro_usd bigint not null,
  status text not null default 'planned',
  failure_reason text,
  cost_micro_usd bigint not null default 0,
  cost_reported boolean,
  dispatched_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint autonomous_sourcing_persona_searches_pkey primary key (id),
  constraint autonomous_sourcing_persona_searches_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_persona_searches_fingerprint_key unique (cycle_id, fingerprint),
  constraint autonomous_sourcing_persona_searches_ordinal_key unique (cycle_id, plan_ordinal),
  constraint autonomous_sourcing_persona_searches_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_searches_pin_fkey
    foreign key (cycle_id, persona_id, persona_version_id)
    references app.autonomous_sourcing_cycle_role_personas (cycle_id, persona_id, persona_version_id)
    on delete restrict,
  constraint autonomous_sourcing_persona_searches_version_fkey
    foreign key (persona_version_id, persona_id)
    references app.autonomous_sourcing_role_persona_versions (id, persona_id) on delete restrict,
  constraint autonomous_sourcing_persona_searches_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_searches_scope_check check (
    scope in ('company', 'market') and (scope = 'company') = (target_company_id is not null)),
  constraint autonomous_sourcing_persona_searches_variant_check check (
    variant_kind in ('all_titles', 'title', 'place')
    and variant_index between 0 and 7
    and (variant_kind <> 'all_titles' or variant_index = 0)),
  constraint autonomous_sourcing_persona_searches_fingerprint_check check (
    fingerprint ~ '^[0-9a-f]{64}$'),
  constraint autonomous_sourcing_persona_searches_query_check check (
    query_text is null or (pg_catalog.char_length(query_text) between 1 and 500
      and query_text !~ '[\r\n]')),
  constraint autonomous_sourcing_persona_searches_query_present_check check (
    query_text is not null or (status = 'not_sent' and failure_reason = 'query_refused')),
  constraint autonomous_sourcing_persona_searches_num_results_check check (
    num_results between 1 and 100),
  constraint autonomous_sourcing_persona_searches_counts_check check (
    plan_ordinal >= 0 and reserve_micro_usd >= 0 and cost_micro_usd >= 0 and lock_version >= 0),
  constraint autonomous_sourcing_persona_searches_status_check check (
    status in ('planned', 'dispatched', 'persisted', 'failed', 'ambiguous', 'not_sent')),
  constraint autonomous_sourcing_persona_searches_failure_reason_check check (
    failure_reason is null or failure_reason in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'search_interrupted', 'search_outcome_unknown', 'results_not_stored',
      'query_refused', 'cycle_cap_reached', 'monthly_cap_reached', 'not_enabled',
      'role_inactive', 'not_reached', 'configuration_unavailable',
      'target_removed', 'company_excluded', 'persona_retired')),
  constraint autonomous_sourcing_persona_searches_reason_status_check check (
    (failure_reason is null) = (status in ('planned', 'dispatched', 'persisted'))),
  constraint autonomous_sourcing_persona_searches_planned_check check (
    status <> 'planned' or (dispatched_at is null and settled_at is null)),
  constraint autonomous_sourcing_persona_searches_dispatched_check check (
    status <> 'dispatched' or (dispatched_at is not null and settled_at is null)),
  constraint autonomous_sourcing_persona_searches_settled_check check (
    (status in ('persisted', 'failed', 'ambiguous', 'not_sent')) = (settled_at is not null)),
  constraint autonomous_sourcing_persona_searches_sent_check check (
    status not in ('persisted', 'failed', 'ambiguous') or dispatched_at is not null),
  constraint autonomous_sourcing_persona_searches_not_sent_check check (
    status <> 'not_sent' or (dispatched_at is null and cost_micro_usd = 0)),
  constraint autonomous_sourcing_persona_searches_cost_reported_check check (
    (status in ('persisted', 'failed', 'ambiguous')) = (cost_reported is not null))
);

comment on table app.autonomous_sourcing_persona_searches is
  'PRO-787. One search of a role_personas cycle''s plan: a persona version and one source company (or the wider market), worded one way. Saved as planned before any paid call, or as not_sent when the protected attribute screen refused its query. The plan columns never change and the status only moves forward, so a retry finds the same search and never pays twice. Holds query criteria and a company name, never a person. Written by the plan door; the dispatch ticket moves the status.';
comment on column app.autonomous_sourcing_persona_searches.scope is
  'PRO-787. company for a search naming one source company, market for one naming none (titles and places only).';
comment on column app.autonomous_sourcing_persona_searches.variant_kind is
  'PRO-787. How the query is worded: all_titles (every title together), title (one title with every place) or place (every title with one place). variant_index is the title or place counted from zero.';
comment on column app.autonomous_sourcing_persona_searches.fingerprint is
  'PRO-787. SHA-256 in lower case hex of the normalised query text, computed by the domain. A fingerprint appears once in a cycle, whatever its status, and the yields table keys what a send found by it across cycles.';
comment on column app.autonomous_sourcing_persona_searches.query_text is
  'PRO-787. The text sent to Exa, at most 500 characters on one line: titles, whether the person is at the company now or was, the company, its domain and places. Persona criteria and a company name only, never a person''s name, an age or a gender. Null for a query the screen refused, which is never kept.';
comment on column app.autonomous_sourcing_persona_searches.num_results is
  'PRO-787. How many results the call asks for: the pinned policy''s profiles per search, at most 100 because Exa returns at most 100 a call.';
comment on column app.autonomous_sourcing_persona_searches.reserve_micro_usd is
  'PRO-787. What the search holds against the cycle and monthly caps before its cost is known, the price of a search for num_results results; zero for a search that was not sent.';
comment on column app.autonomous_sourcing_persona_searches.status is
  'PRO-787. planned (saved before any spend), dispatched (marked just before the one paid call), persisted (the call answered and its people are stored), failed (a request was made and it failed), ambiguous (the call may have charged and its answer is unknown) or not_sent (refused before a request was made: a refused query, a cap, a company or persona that stopped being searchable).';
comment on column app.autonomous_sourcing_persona_searches.failure_reason is
  'PRO-787. A closed reason code, the per-company search''s codes and persona_retired for a planned search whose persona a Member retired before it was sent. Null for planned, dispatched and persisted searches.';
comment on column app.autonomous_sourcing_persona_searches.cost_micro_usd is
  'PRO-787. What the search cost: the provider''s figure, or the reserve when it is unreported or unknown; zero until a call is settled.';

create unique index autonomous_sourcing_persona_searches_one_pair_key
  on app.autonomous_sourcing_persona_searches (cycle_id, persona_version_id, target_company_id)
  where scope = 'company' and status <> 'not_sent';
create index autonomous_sourcing_persona_searches_role_fingerprint_idx
  on app.autonomous_sourcing_persona_searches (role_id, fingerprint);
create index autonomous_sourcing_persona_searches_cycle_status_idx
  on app.autonomous_sourcing_persona_searches (cycle_id, status);
create index autonomous_sourcing_persona_searches_target_idx
  on app.autonomous_sourcing_persona_searches (target_company_id);

-- ---------------------------------------------------------------------------
-- 4. What a send found
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_search_yields (
  role_id uuid not null,
  fingerprint text not null,
  last_persona_search_id uuid not null,
  last_sent_at timestamptz not null,
  last_returned_count integer not null,
  last_new_count integer not null,
  last_new_percent smallint not null,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_search_yields_pkey primary key (role_id, fingerprint),
  constraint autonomous_sourcing_search_yields_search_fkey
    foreign key (last_persona_search_id, role_id)
    references app.autonomous_sourcing_persona_searches (id, role_id) on delete restrict,
  constraint autonomous_sourcing_search_yields_fingerprint_check check (
    fingerprint ~ '^[0-9a-f]{64}$'),
  constraint autonomous_sourcing_search_yields_counts_check check (
    last_returned_count >= 0 and last_new_count >= 0
    and last_new_count <= last_returned_count),
  constraint autonomous_sourcing_search_yields_percent_check check (
    last_new_percent = case
      when last_returned_count = 0 then 0
      else (last_new_count * 100) / last_returned_count end)
);

comment on table app.autonomous_sourcing_search_yields is
  'PRO-787. For each Role and search fingerprint, what its last send found: how many people came back, how many were new to the Role and the share. The next plan skips a fingerprint whose share is below the pinned policy''s minimum until the policy''s cool-down has passed since it was sent, so a search that found nothing new is not paid for again at once. One row for each fingerprint, replaced on each send by the dispatch ticket''s persist door; this migration writes none. Counts only.';
comment on column app.autonomous_sourcing_search_yields.last_new_percent is
  'PRO-787. Whole percent, rounded down, of the returned people that were new to the Role; zero when none came back. Exhaustion is read from it at plan time with the cycle''s pinned policy, so a change of policy applies from the next round.';

-- ---------------------------------------------------------------------------
-- 5. Row-level security and grants of the three tables
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_cycle_role_personas', 'autonomous_sourcing_persona_searches',
    'autonomous_sourcing_search_yields'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name);
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name);
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name);
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name);
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 6. The guard of a search row
-- ---------------------------------------------------------------------------

-- A search is never deleted and its plan never changes. Its status only moves forward: a planned
-- search is dispatched or not sent, a dispatched one is persisted, failed or ambiguous, and the
-- rest are final. The columns of the call's outcome are not plan columns and change with the status.
create function private.guard_autonomous_sourcing_persona_search()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'A persona search is never deleted.';
  end if;
  if new.id is distinct from old.id
    or new.role_id is distinct from old.role_id
    or new.cycle_id is distinct from old.cycle_id
    or new.persona_id is distinct from old.persona_id
    or new.persona_version_id is distinct from old.persona_version_id
    or new.plan_ordinal is distinct from old.plan_ordinal
    or new.scope is distinct from old.scope
    or new.target_company_id is distinct from old.target_company_id
    or new.variant_kind is distinct from old.variant_kind
    or new.variant_index is distinct from old.variant_index
    or new.fingerprint is distinct from old.fingerprint
    or new.query_text is distinct from old.query_text
    or new.num_results is distinct from old.num_results
    or new.reserve_micro_usd is distinct from old.reserve_micro_usd
    or new.created_at is distinct from old.created_at
  then
    raise exception using errcode = '55000',
      message = 'The plan of a persona search never changes.';
  end if;
  if new.status is distinct from old.status and not (
    (old.status = 'planned' and new.status in ('dispatched', 'not_sent'))
    or (old.status = 'dispatched' and new.status in ('persisted', 'failed', 'ambiguous')))
  then
    raise exception using errcode = '55000',
      message = 'A persona search status only moves forward.';
  end if;
  return new;
end
$function$;

comment on function private.guard_autonomous_sourcing_persona_search() is
  'PRO-787. Trigger function of app.autonomous_sourcing_persona_searches: refuses a delete, a change of the plan columns and any status move but planned to dispatched or not_sent and dispatched to persisted, failed or ambiguous. Granted to no runtime.';

create trigger autonomous_sourcing_persona_searches_guard
  before update or delete on app.autonomous_sourcing_persona_searches
  for each row execute function private.guard_autonomous_sourcing_persona_search();

-- ---------------------------------------------------------------------------
-- 7. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Why a source company gets no search, or null when it may be searched: the first rule that
-- applies. A Member removed it, an exclusion of the Role covers it, it is the client itself, the
-- stage rule or another rule dropped it, or its lookup has not found it. The client is checked
-- here with the Role's Company name and website, because a Role that moved to the role_personas
-- mode never passed through the switch that records the client's exclusion.
create function private.autonomous_sourcing_persona_search_company_skip(
  p_role_id uuid,
  p_target_company_id uuid
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  target_record app.autonomous_sourcing_target_companies%rowtype;
  client_name text;
  client_domain text;
begin
  select target_row.* into target_record
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = p_target_company_id and target_row.role_id = p_role_id;

  if private.autonomous_sourcing_role_persona_company_is_skipped(p_role_id, p_target_company_id) then
    return case when coalesce(target_record.excluded, false) then 'removed' else 'excluded' end;
  end if;

  select pg_catalog.left(pg_catalog.btrim(company_row.name), 300),
    private.autonomous_sourcing_company_domain_key(company_row.primary_domain::text)
  into client_name, client_domain
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id;
  if private.autonomous_sourcing_exclusion_matches(
    null, null, client_domain,
    coalesce(private.autonomous_sourcing_company_name_key(client_name), ''),
    target_record.id, target_record.provider_company_id, target_record.domain,
    target_record.name, target_record.source_text)
  then
    return 'client';
  end if;

  if target_record.status = 'dropped' then
    return case when target_record.status_reason in (
      'above_client', 'above_client_growth_unknown', 'above_client_by_funding', 'stage_unknown')
      then 'stage_dropped' else 'dropped' end;
  end if;
  if target_record.status in ('pending_lookup', 'not_found')
    or target_record.provider_company_id is null
  then
    return 'not_searchable';
  end if;
  return null;
end
$function$;

comment on function private.autonomous_sourcing_persona_search_company_skip(uuid, uuid) is
  'PRO-787. Why a Role''s target company gets no persona search, the first rule that applies: removed, excluded, client, stage_dropped, dropped or not_searchable; null when it may be searched. The dispatch re-checks it. Helper, granted to no runtime.';

-- The fingerprints a plan must skip: the last send of each found fewer new people than the minimum
-- share and was sent less than the cool-down ago. Read with the policy the cycle pinned.
create function private.autonomous_sourcing_exhausted_search_fingerprints(
  p_role_id uuid,
  p_min_new_percent integer,
  p_cooldown_days integer
)
returns table (fingerprint text)
language sql
stable
security definer
set search_path = ''
as $function$
  select yield_row.fingerprint
  from app.autonomous_sourcing_search_yields as yield_row
  where yield_row.role_id = p_role_id
    and yield_row.last_new_percent < p_min_new_percent
    and yield_row.last_sent_at + pg_catalog.make_interval(days => p_cooldown_days)
      > pg_catalog.transaction_timestamp()
$function$;

comment on function private.autonomous_sourcing_exhausted_search_fingerprints(uuid, integer, integer) is
  'PRO-787. The Role''s search fingerprints whose last send found fewer new people than the minimum percent and was sent less than the cool-down ago. Helper, granted to no runtime.';

-- How much a plan may still reserve: the cycle's cap less its cost and the reserve of every search
-- it has dispatched, in both search tables; and the Role's month, the effective cap less the month's
-- spend and everything the Role has in flight. Either can be negative. The dispatch reads it again.
create function private.autonomous_sourcing_persona_search_headroom(p_cycle_id uuid)
returns table (cycle_micro_usd bigint, month_micro_usd bigint)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    (policy_row.cycle_cap_micro_usd - cycle_row.cost_micro_usd
      - coalesce((
        select pg_catalog.sum(private.autonomous_sourcing_search_reserve_micro_usd(
          search_row.num_results::integer))
        from app.autonomous_sourcing_searches as search_row
        where search_row.cycle_id = cycle_row.id and search_row.status = 'dispatched'), 0)
      - coalesce((
        select pg_catalog.sum(persona_search.reserve_micro_usd)
        from app.autonomous_sourcing_persona_searches as persona_search
        where persona_search.cycle_id = cycle_row.id
          and persona_search.status = 'dispatched'), 0))::bigint,
    (coalesce(settings_row.monthly_cap_micro_usd, policy_row.monthly_role_cap_micro_usd)
      - private.autonomous_sourcing_month_spend_micro_usd(cycle_row.role_id)
      - private.autonomous_sourcing_role_inflight_micro_usd(cycle_row.role_id))::bigint
  from app.autonomous_sourcing_cycles as cycle_row
  join app.autonomous_sourcing_policy_versions as policy_row
    on policy_row.id = cycle_row.policy_version_id
  left join app.autonomous_sourcing_settings as settings_row
    on settings_row.role_id = cycle_row.role_id
  where cycle_row.id = p_cycle_id
$function$;

comment on function private.autonomous_sourcing_persona_search_headroom(uuid) is
  'PRO-787. What a cycle''s plan may still reserve against the pinned cycle cap and against the Role''s monthly cap, counting dispatched searches and everything in flight; negative when a cap is already passed. Helper, granted to no runtime.';

-- A planned search that will not be sent is on record with its reason and costs nothing. The caller
-- is the dispatch: a persona a Member retired, a company a Member removed or excluded, or a cap.
create function private.not_send_autonomous_sourcing_persona_search(
  p_search_id uuid,
  p_reason text
)
returns void
language sql
volatile
security definer
set search_path = ''
as $function$
  update app.autonomous_sourcing_persona_searches as search_row set
    status = 'not_sent',
    failure_reason = p_reason,
    cost_micro_usd = 0,
    settled_at = pg_catalog.transaction_timestamp(),
    lock_version = search_row.lock_version + 1
  where search_row.id = p_search_id and search_row.status = 'planned';
$function$;

comment on function private.not_send_autonomous_sourcing_persona_search(uuid, text) is
  'PRO-787. Settles a planned persona search as not_sent with the reason and no cost, and does nothing to a search in any other status. The update takes the row lock; the twin of the per-company search''s helper. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 8. The in-flight reserve gains the persona searches' term
-- ---------------------------------------------------------------------------

-- A persona search is paid for before its cost is recorded, so a dispatched one holds its reserve
-- against the Role's monthly cap like every other call in flight. This is the live body, with the
-- stage lookups', the learning agent's and the persona writer's terms, and one term added.
create or replace function private.autonomous_sourcing_role_inflight_micro_usd(p_role_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select (
    (select pg_catalog.count(*)
      from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.role_id = p_role_id and lookup_row.status = 'dispatching')
      * private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)
    + coalesce((
      select pg_catalog.sum(stage_row.reserved_micro_usd)
      from app.autonomous_sourcing_stage_lookups as stage_row
      where stage_row.role_id = p_role_id and stage_row.status = 'dispatching'), 0)
    + coalesce((
      select pg_catalog.sum(private.autonomous_sourcing_search_reserve_micro_usd(
        search_row.num_results::integer))
      from app.autonomous_sourcing_searches as search_row
      where search_row.role_id = p_role_id and search_row.status = 'dispatched'), 0)
    + coalesce((
      select pg_catalog.sum(persona_search.reserve_micro_usd)
      from app.autonomous_sourcing_persona_searches as persona_search
      where persona_search.role_id = p_role_id and persona_search.status = 'dispatched'), 0)
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_cycle_personas as persona_row
      where persona_row.role_id = p_role_id and persona_row.status = 'drafting')
      * private.autonomous_sourcing_persona_reserve_micro_usd()
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_judgement_batches as batch_row
      where batch_row.role_id = p_role_id and batch_row.status = 'claimed')
      * private.autonomous_sourcing_judgement_reserve_micro_usd()
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_target_list_builds as build_row
      join app.ai_runs as run_row on run_row.id = build_row.ai_run_id
      where build_row.role_id = p_role_id
        and run_row.status = 'processing'::app.work_status)
      * private.autonomous_sourcing_build_reserve_micro_usd()
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_learning_runs as learning_row
      join app.ai_runs as run_row on run_row.id = learning_row.current_ai_run_id
      where learning_row.role_id = p_role_id
        and run_row.status = 'processing'::app.work_status)
      * private.autonomous_sourcing_learning_reserve_micro_usd()
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_persona_runs as writer_row
      join app.ai_runs as run_row on run_row.id = writer_row.current_ai_run_id
      where writer_row.role_id = p_role_id
        and run_row.status = 'processing'::app.work_status)
      * private.autonomous_sourcing_persona_writer_reserve_micro_usd()
  )::bigint;
$function$;

comment on function private.autonomous_sourcing_role_inflight_micro_usd(uuid) is
  'PRO-642, PRO-644, PRO-647, PRO-784, PRO-787. What a Role holds against its monthly cap for work paid for before its cost is recorded: dispatching lookups, dispatched searches of either kind, drafting persona attempts, claimed judgement batches, target list build research runs, learning agent attempts and persona writer attempts, each at its reserve. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 9. The check of a submitted plan
-- ---------------------------------------------------------------------------

-- Whether an object has exactly these keys.
create function private.autonomous_sourcing_persona_search_keys_are(
  p_object jsonb,
  p_keys text[]
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    p_object is not null and p_keys is not null
      and pg_catalog.jsonb_typeof(p_object) = 'object'
      and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_object))
        = pg_catalog.cardinality(p_keys)
      and not exists (
        select 1 from pg_catalog.unnest(p_keys) as expected (key_name)
        where not (p_object ? expected.key_name)),
    false)
$function$;

comment on function private.autonomous_sourcing_persona_search_keys_are(jsonb, text[]) is
  'PRO-787. Whether a JSON object has exactly the given keys. Helper, granted to no runtime.';

-- The shape of a plan the application submits, and nothing about whether it may be saved: exact keys
-- at every level, closed values, rows and ranks numbered from zero without a gap, at most 30
-- personas and 5,000 rows, a planned row with its text and a refused row without, and each persona's
-- status and counts agreeing with its rows. The rules of the plan are in the next function.
create function private.autonomous_sourcing_persona_search_plan_is_valid(p_plan jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  element jsonb;
  counts_value jsonb;
  element_text text;
  position_value integer;
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if not private.autonomous_sourcing_persona_search_keys_are(
    p_plan, array['stopReason', 'personas', 'searches']::text[])
  then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(p_plan -> 'stopReason') <> 'null'
    and (pg_catalog.jsonb_typeof(p_plan -> 'stopReason') <> 'string'
      or (p_plan ->> 'stopReason') not in ('search_limit', 'cycle_cap_reached', 'monthly_cap_reached'))
  then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(p_plan -> 'personas') <> 'array'
    or pg_catalog.jsonb_typeof(p_plan -> 'searches') <> 'array'
    or pg_catalog.jsonb_array_length(p_plan -> 'personas') > 30
    or pg_catalog.jsonb_array_length(p_plan -> 'searches') > 5000
  then
    return false;
  end if;

  position_value := 0;
  for element in select entry.value
    from pg_catalog.jsonb_array_elements(p_plan -> 'personas') as entry (value) loop
    if not private.autonomous_sourcing_persona_search_keys_are(
      element, array['personaId', 'versionId', 'rank', 'status', 'counts']::text[])
    then
      return false;
    end if;
    if pg_catalog.jsonb_typeof(element -> 'personaId') <> 'string'
      or (element ->> 'personaId') !~ uuid_pattern
      or pg_catalog.jsonb_typeof(element -> 'versionId') <> 'string'
      or (element ->> 'versionId') !~ uuid_pattern
      or pg_catalog.jsonb_typeof(element -> 'rank') <> 'number'
      or (element ->> 'rank') !~ '^[0-9]{1,4}$'
      or (element ->> 'rank')::integer <> position_value
      or pg_catalog.jsonb_typeof(element -> 'status') <> 'string'
      or (element ->> 'status') not in ('planned', 'exhausted', 'not_reached')
    then
      return false;
    end if;
    counts_value := element -> 'counts';
    if not private.autonomous_sourcing_persona_search_keys_are(counts_value, array[
        'companySearchesPlanned', 'marketSearchesPlanned', 'queriesRefused', 'companiesSkipped',
        'variantsSkippedLowYield', 'pairsExhausted', 'duplicatesSkipped']::text[])
      or exists (
        select 1 from pg_catalog.jsonb_each(counts_value) as count_entry
        where pg_catalog.jsonb_typeof(count_entry.value) <> 'number'
          or (count_entry.value #>> '{}') !~ '^[0-9]{1,4}$')
    then
      return false;
    end if;
    position_value := position_value + 1;
  end loop;
  if (select pg_catalog.count(distinct entry.value ->> 'personaId')
      from pg_catalog.jsonb_array_elements(p_plan -> 'personas') as entry (value))
      <> pg_catalog.jsonb_array_length(p_plan -> 'personas')
    or (select pg_catalog.count(distinct entry.value ->> 'versionId')
      from pg_catalog.jsonb_array_elements(p_plan -> 'personas') as entry (value))
      <> pg_catalog.jsonb_array_length(p_plan -> 'personas')
  then
    return false;
  end if;

  position_value := 0;
  for element in select entry.value
    from pg_catalog.jsonb_array_elements(p_plan -> 'searches') as entry (value) loop
    if not private.autonomous_sourcing_persona_search_keys_are(element, array[
        'ordinal', 'personaId', 'versionId', 'scope', 'targetCompanyId', 'variantKind',
        'variantIndex', 'fingerprint', 'status', 'queryText', 'failureReason']::text[])
    then
      return false;
    end if;
    if pg_catalog.jsonb_typeof(element -> 'ordinal') <> 'number'
      or (element ->> 'ordinal') !~ '^[0-9]{1,4}$'
      or (element ->> 'ordinal')::integer <> position_value
      or pg_catalog.jsonb_typeof(element -> 'personaId') <> 'string'
      or (element ->> 'personaId') !~ uuid_pattern
      or pg_catalog.jsonb_typeof(element -> 'versionId') <> 'string'
      or (element ->> 'versionId') !~ uuid_pattern
      or pg_catalog.jsonb_typeof(element -> 'scope') <> 'string'
      or (element ->> 'scope') not in ('company', 'market')
      or pg_catalog.jsonb_typeof(element -> 'variantKind') <> 'string'
      or (element ->> 'variantKind') not in ('all_titles', 'title', 'place')
      or pg_catalog.jsonb_typeof(element -> 'variantIndex') <> 'number'
      or (element ->> 'variantIndex') !~ '^[0-7]$'
      or ((element ->> 'variantKind') = 'all_titles' and (element ->> 'variantIndex') <> '0')
      or pg_catalog.jsonb_typeof(element -> 'fingerprint') <> 'string'
      or (element ->> 'fingerprint') !~ '^[0-9a-f]{64}$'
      or pg_catalog.jsonb_typeof(element -> 'status') <> 'string'
      or (element ->> 'status') not in ('planned', 'not_sent')
    then
      return false;
    end if;
    if (element ->> 'scope') = 'company' then
      if pg_catalog.jsonb_typeof(element -> 'targetCompanyId') <> 'string'
        or (element ->> 'targetCompanyId') !~ uuid_pattern
      then
        return false;
      end if;
    elsif pg_catalog.jsonb_typeof(element -> 'targetCompanyId') <> 'null' then
      return false;
    end if;
    if (element ->> 'status') = 'planned' then
      element_text := element ->> 'queryText';
      if pg_catalog.jsonb_typeof(element -> 'queryText') <> 'string'
        or pg_catalog.char_length(element_text) not between 1 and 500
        or element_text ~ '[\r\n]'
        or pg_catalog.jsonb_typeof(element -> 'failureReason') <> 'null'
      then
        return false;
      end if;
    elsif pg_catalog.jsonb_typeof(element -> 'queryText') <> 'null'
      or pg_catalog.jsonb_typeof(element -> 'failureReason') <> 'string'
      or (element ->> 'failureReason') <> 'query_refused'
    then
      return false;
    end if;
    position_value := position_value + 1;
  end loop;

  -- Every row belongs to a persona of the plan at the version the plan names for it.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_plan -> 'searches') as search_entry (value)
    where not exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_plan -> 'personas') as persona_entry (value)
      where persona_entry.value ->> 'personaId' = search_entry.value ->> 'personaId'
        and persona_entry.value ->> 'versionId' = search_entry.value ->> 'versionId'))
  then
    return false;
  end if;

  -- Each persona's status and counts agree with its rows.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_plan -> 'personas') as persona_entry (value)
    cross join lateral (
      select
        pg_catalog.count(*) filter (
          where search_entry.value ->> 'status' = 'planned'
            and search_entry.value ->> 'scope' = 'company') as company_planned,
        pg_catalog.count(*) filter (
          where search_entry.value ->> 'status' = 'planned'
            and search_entry.value ->> 'scope' = 'market') as market_planned,
        pg_catalog.count(*) filter (
          where search_entry.value ->> 'status' = 'not_sent') as refused
      from pg_catalog.jsonb_array_elements(p_plan -> 'searches') as search_entry (value)
      where search_entry.value ->> 'personaId' = persona_entry.value ->> 'personaId') as row_counts
    where (persona_entry.value -> 'counts' ->> 'companySearchesPlanned')::integer
        <> row_counts.company_planned
      or (persona_entry.value -> 'counts' ->> 'marketSearchesPlanned')::integer
        <> row_counts.market_planned
      or (persona_entry.value -> 'counts' ->> 'queriesRefused')::integer <> row_counts.refused
      or (persona_entry.value ->> 'status' = 'planned')
        <> (row_counts.company_planned + row_counts.market_planned > 0))
  then
    return false;
  end if;
  return true;
end
$function$;

comment on function private.autonomous_sourcing_persona_search_plan_is_valid(jsonb) is
  'PRO-787. Whether a submitted search plan has the exact shape the plan door reads: exact keys, closed values, contiguous ranks and ordinals, a planned row with its text and a refused one without, and each persona''s status and counts agreeing with its rows. Says nothing of whether the plan may be saved. Helper, granted to no runtime.';

-- The first rule a well-formed plan breaks, or null. It is read under the cycle's lock, so the
-- personas, the companies and the yields are those a commit would see. The plan's own order is not
-- re-derived here: the planner chooses which variant and in what order, and this holds only what
-- must never be saved.
create function private.autonomous_sourcing_persona_search_plan_refusal(
  p_cycle_id uuid,
  p_plan jsonb
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  headroom_record record;
  reserve bigint;
  planned_count integer;
  market_count integer;
begin
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  -- Every active persona is in the plan at its current version, and nothing else is.
  if exists (
      select 1 from app.autonomous_sourcing_role_personas as persona_row
      where persona_row.role_id = cycle_record.role_id
        and persona_row.status = 'active' and persona_row.current_version_id is not null
        and not exists (
          select 1
          from pg_catalog.jsonb_to_recordset(p_plan -> 'personas')
            as plan_persona ("personaId" uuid, "versionId" uuid)
          where plan_persona."personaId" = persona_row.id
            and plan_persona."versionId" = persona_row.current_version_id))
    or exists (
      select 1
      from pg_catalog.jsonb_to_recordset(p_plan -> 'personas')
        as plan_persona ("personaId" uuid, "versionId" uuid)
      where not exists (
        select 1 from app.autonomous_sourcing_role_personas as persona_row
        where persona_row.id = plan_persona."personaId"
          and persona_row.role_id = cycle_record.role_id
          and persona_row.status = 'active'
          and persona_row.current_version_id = plan_persona."versionId"))
  then
    return 'persona_not_current';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
      as plan_row ("versionId" uuid, "targetCompanyId" uuid)
    where plan_row."targetCompanyId" is not null
      and not exists (
        select 1 from app.autonomous_sourcing_role_persona_companies as company_row
        where company_row.persona_version_id = plan_row."versionId"
          and company_row.role_id = cycle_record.role_id
          and company_row.kind = 'source'
          and company_row.target_company_id = plan_row."targetCompanyId"))
  then
    return 'company_not_in_persona';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
      as plan_row ("targetCompanyId" uuid)
    where plan_row."targetCompanyId" is not null
      and private.autonomous_sourcing_persona_search_company_skip(
        cycle_record.role_id, plan_row."targetCompanyId") is not null)
  then
    return 'company_not_plannable';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(p_plan -> 'searches') as plan_row (fingerprint text)
    group by plan_row.fingerprint
    having pg_catalog.count(*) > 1)
  then
    return 'fingerprint_duplicate';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(p_plan -> 'searches') as plan_row (fingerprint text)
    join private.autonomous_sourcing_exhausted_search_fingerprints(
      cycle_record.role_id, policy_record.search_min_new_percent::integer,
      policy_record.search_cooldown_days::integer) as exhausted_row
      on exhausted_row.fingerprint = plan_row.fingerprint)
  then
    return 'fingerprint_exhausted';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
      as plan_row ("versionId" uuid, scope text, "targetCompanyId" uuid, status text)
    where plan_row.scope = 'company' and plan_row.status = 'planned'
    group by plan_row."versionId", plan_row."targetCompanyId"
    having pg_catalog.count(*) > 1)
  then
    return 'pair_duplicate';
  end if;

  select pg_catalog.count(*) filter (where plan_row.status = 'planned'),
    pg_catalog.count(*) filter (where plan_row.status = 'planned' and plan_row.scope = 'market')
  into planned_count, market_count
  from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
    as plan_row (scope text, status text);
  if planned_count > policy_record.searches_per_cycle_max then
    return 'search_limit';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
      as plan_row ("personaId" uuid, scope text, status text)
    where plan_row.scope = 'market' and plan_row.status = 'planned'
    group by plan_row."personaId"
    having pg_catalog.count(*) > policy_record.market_searches_per_persona)
  then
    return 'market_per_persona';
  end if;
  if market_count * 100 > policy_record.market_spend_share_max_percent * planned_count then
    return 'market_share';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
      as market_row (ordinal integer, scope text, status text)
    where market_row.scope = 'market' and market_row.status = 'planned'
      and market_row.ordinal < (
        select pg_catalog.max(company_row.ordinal)
        from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
          as company_row (ordinal integer, scope text, status text)
        where company_row.scope = 'company' and company_row.status = 'planned'))
  then
    return 'market_before_company';
  end if;

  -- An empty plan reserves nothing, so a cap already passed does not refuse it.
  if planned_count > 0 then
    reserve := private.autonomous_sourcing_search_reserve_micro_usd(
      least(policy_record.profiles_per_search::integer, 100));
    select headroom_row.cycle_micro_usd, headroom_row.month_micro_usd into headroom_record
    from private.autonomous_sourcing_persona_search_headroom(p_cycle_id) as headroom_row;
    if planned_count * reserve > headroom_record.cycle_micro_usd then
      return 'cycle_cap';
    end if;
    if planned_count * reserve > headroom_record.month_micro_usd then
      return 'monthly_cap';
    end if;
  end if;
  return null;
end
$function$;

comment on function private.autonomous_sourcing_persona_search_plan_refusal(uuid, jsonb) is
  'PRO-787. The first rule a well-formed search plan breaks, or null: a persona not current or missing, a company not in its persona or no longer searchable, a duplicate or exhausted fingerprint, two searches of one pair, the search limit, the market per persona and market share limits, a market search before a company search, and the cycle and monthly headroom. Read under the cycle''s lock. Helper, granted to no runtime.';

-- What a saved plan came to, read back for a replay and for the report to the persona upkeep.
create function private.autonomous_sourcing_persona_search_plan_summary(p_cycle_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'plannedCount', (select pg_catalog.count(*)
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = cycle_row.id and search_row.query_text is not null),
    'notSentCount', (select pg_catalog.count(*)
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = cycle_row.id and search_row.query_text is null),
    'stopReason', cycle_row.persona_search_plan_stop,
    'exhaustedPersonaIds', coalesce((
      select pg_catalog.jsonb_agg(persona_row.persona_id order by persona_row.plan_rank)
      from app.autonomous_sourcing_cycle_role_personas as persona_row
      where persona_row.cycle_id = cycle_row.id and persona_row.plan_status = 'exhausted'),
      '[]'::pg_catalog.jsonb))
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
$function$;

comment on function private.autonomous_sourcing_persona_search_plan_summary(uuid) is
  'PRO-787. A saved plan''s counts, stop reason and the personas it found exhausted, as JSON. A planned count is the searches with a text; a refused query has none. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 10. The doors
-- ---------------------------------------------------------------------------

-- Everything the planner reads, in one call and under no lock: the pinned policy's numbers, what a
-- search reserves and the room the caps leave, the fingerprints to skip, and every active persona at
-- its current version with its source companies in target order and why any is skipped. A cycle that
-- is not planning, is not role_personas, or is already planned answers with its outcome and no inputs.
create function private.load_autonomous_sourcing_persona_search_plan_inputs(p_cycle_id uuid)
returns table (outcome text, inputs_json jsonb, summary_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  headroom_record record;
  num_results integer;
  reserve bigint;
  loaded_inputs jsonb;
begin
  if p_cycle_id is null then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if cycle_record.persona_searches_planned_at is not null then
    return query select 'already_planned'::text, null::jsonb,
      private.autonomous_sourcing_persona_search_plan_summary(p_cycle_id);
    return;
  end if;
  if cycle_record.status <> 'planning' then
    return query select 'stale'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  num_results := least(policy_record.profiles_per_search::integer, 100);
  reserve := private.autonomous_sourcing_search_reserve_micro_usd(num_results);
  select headroom_row.cycle_micro_usd, headroom_row.month_micro_usd into headroom_record
  from private.autonomous_sourcing_persona_search_headroom(p_cycle_id) as headroom_row;

  select pg_catalog.jsonb_build_object(
    'cycleId', cycle_record.id,
    'roleId', cycle_record.role_id,
    'limits', pg_catalog.jsonb_build_object(
      'searchesMax', policy_record.searches_per_cycle_max,
      'marketSearchesPerPersona', policy_record.market_searches_per_persona,
      'marketSpendShareMaxPercent', policy_record.market_spend_share_max_percent),
    'numResults', num_results,
    'reserveMicroUsd', reserve,
    'headroom', pg_catalog.jsonb_build_object(
      'cycleMicroUsd', headroom_record.cycle_micro_usd,
      'monthMicroUsd', headroom_record.month_micro_usd),
    'exhaustedFingerprints', coalesce((
      select pg_catalog.jsonb_agg(exhausted_row.fingerprint order by exhausted_row.fingerprint)
      from private.autonomous_sourcing_exhausted_search_fingerprints(
        cycle_record.role_id, policy_record.search_min_new_percent::integer,
        policy_record.search_cooldown_days::integer) as exhausted_row), '[]'::pg_catalog.jsonb),
    'personas', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'personaId', persona_row.id,
        'versionId', version_row.id,
        'approvedCount', persona_row.approved_count,
        'rejectedCount', persona_row.rejected_count,
        'createdAt', pg_catalog.to_char(
          pg_catalog.timezone('UTC', persona_row.created_at), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'titles', version_row.spec_json -> 'titles',
        'employment', version_row.spec_json -> 'employment',
        'locations', version_row.spec_json -> 'locations',
        'sourceCompanies', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'targetCompanyId', company_row.target_company_id,
            'name', target_row.name,
            'domain', target_row.domain,
            'listPosition', coalesce(order_row.list_position, 2147483647),
            'skipReason', private.autonomous_sourcing_persona_search_company_skip(
              cycle_record.role_id, company_row.target_company_id))
            order by company_row.ordinal)
          from app.autonomous_sourcing_role_persona_companies as company_row
          join app.autonomous_sourcing_target_companies as target_row
            on target_row.id = company_row.target_company_id
            and target_row.role_id = company_row.role_id
          left join private.autonomous_sourcing_target_order(cycle_record.role_id) as order_row
            on order_row.target_company_id = company_row.target_company_id
          where company_row.persona_version_id = version_row.id
            and company_row.kind = 'source'), '[]'::pg_catalog.jsonb))
        order by persona_row.created_at, persona_row.id)
      from app.autonomous_sourcing_role_personas as persona_row
      join app.autonomous_sourcing_role_persona_versions as version_row
        on version_row.id = persona_row.current_version_id
        and version_row.persona_id = persona_row.id
      where persona_row.role_id = cycle_record.role_id
        and persona_row.status = 'active'), '[]'::pg_catalog.jsonb))
  into loaded_inputs;

  return query select 'loaded'::text, loaded_inputs, null::jsonb;
end
$function$;

-- Saves a plan all or nothing, once per cycle. The shape is checked before any lock; then the
-- Company and the Role for share and the cycle for update, a replay answers with the stored
-- summary, and a plan that breaks a rule is refused with its code and writes nothing. The reserve of
-- a search and its result count come from the pinned policy here, never from the caller.
create function private.plan_autonomous_sourcing_persona_searches(
  p_cycle_id uuid,
  p_plan jsonb,
  p_correlation_id uuid
)
returns table (
  outcome text,
  refusal_code text,
  planned_count integer,
  not_sent_count integer,
  stop_reason text,
  exhausted_persona_ids uuid[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  cycle_role_id uuid;
  role_company_id uuid;
  refusal text;
  num_results integer;
  reserve bigint;
  summary jsonb;
  planned_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null or p_plan is null or p_correlation_id is null
    or not private.autonomous_sourcing_persona_search_plan_is_valid(p_plan)
  then
    return query select 'invalid_request'::text, null::text, null::integer, null::integer,
      null::text, null::uuid[];
    return;
  end if;

  select role_row.id, role_row.company_id into cycle_role_id, role_company_id
  from app.autonomous_sourcing_cycles as cycle_row
  join app.roles as role_row on role_row.id = cycle_row.role_id
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'not_found'::text, null::text, null::integer, null::integer,
      null::text, null::uuid[];
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for share;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::text, null::integer, null::integer,
      null::text, null::uuid[];
    return;
  end if;

  if cycle_record.persona_searches_planned_at is not null then
    summary := private.autonomous_sourcing_persona_search_plan_summary(p_cycle_id);
    return query select 'replayed'::text, null::text,
      (summary ->> 'plannedCount')::integer, (summary ->> 'notSentCount')::integer,
      summary ->> 'stopReason',
      coalesce((select pg_catalog.array_agg((entry.value #>> '{}')::uuid
          order by entry.item_position)
        from pg_catalog.jsonb_array_elements(summary -> 'exhaustedPersonaIds')
          with ordinality as entry (value, item_position)), array[]::uuid[]);
    return;
  end if;
  if cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::text, null::integer, null::integer,
      null::text, null::uuid[];
    return;
  end if;
  if cycle_record.status <> 'planning' then
    return query select 'stale'::text, null::text, null::integer, null::integer,
      null::text, null::uuid[];
    return;
  end if;

  refusal := private.autonomous_sourcing_persona_search_plan_refusal(p_cycle_id, p_plan);
  if refusal is not null then
    return query select 'refused'::text, refusal, null::integer, null::integer,
      null::text, null::uuid[];
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  num_results := least(policy_record.profiles_per_search::integer, 100);
  reserve := private.autonomous_sourcing_search_reserve_micro_usd(num_results);

  insert into app.autonomous_sourcing_cycle_role_personas (
    cycle_id, role_id, persona_id, persona_version_id, plan_rank, plan_status,
    company_searches_planned, market_searches_planned, queries_refused, companies_skipped,
    variants_skipped_low_yield, pairs_exhausted, duplicates_skipped, created_at)
  select p_cycle_id, cycle_record.role_id, plan_persona."personaId", plan_persona."versionId",
    plan_persona.rank, plan_persona.status,
    (plan_persona.counts ->> 'companySearchesPlanned')::smallint,
    (plan_persona.counts ->> 'marketSearchesPlanned')::smallint,
    (plan_persona.counts ->> 'queriesRefused')::smallint,
    (plan_persona.counts ->> 'companiesSkipped')::smallint,
    (plan_persona.counts ->> 'variantsSkippedLowYield')::smallint,
    (plan_persona.counts ->> 'pairsExhausted')::smallint,
    (plan_persona.counts ->> 'duplicatesSkipped')::smallint,
    planned_time
  from pg_catalog.jsonb_to_recordset(p_plan -> 'personas')
    as plan_persona ("personaId" uuid, "versionId" uuid, rank integer, status text, counts jsonb)
  order by plan_persona.rank;

  insert into app.autonomous_sourcing_persona_searches (
    role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope, target_company_id,
    variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd,
    status, failure_reason, cost_micro_usd, settled_at, created_at)
  select cycle_record.role_id, p_cycle_id, plan_row."personaId", plan_row."versionId",
    plan_row.ordinal, plan_row.scope, plan_row."targetCompanyId", plan_row."variantKind",
    plan_row."variantIndex", plan_row.fingerprint, plan_row."queryText", num_results,
    case when plan_row.status = 'planned' then reserve else 0 end,
    plan_row.status, plan_row."failureReason", 0,
    case when plan_row.status = 'not_sent' then planned_time end,
    planned_time
  from pg_catalog.jsonb_to_recordset(p_plan -> 'searches')
    as plan_row (
      ordinal integer, "personaId" uuid, "versionId" uuid, scope text, "targetCompanyId" uuid,
      "variantKind" text, "variantIndex" integer, fingerprint text, status text,
      "queryText" text, "failureReason" text)
  order by plan_row.ordinal;

  update app.autonomous_sourcing_cycles as cycle_row set
    persona_searches_planned_at = planned_time,
    persona_search_plan_stop = p_plan ->> 'stopReason',
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = p_cycle_id;

  summary := private.autonomous_sourcing_persona_search_plan_summary(p_cycle_id);
  return query select 'planned'::text, null::text,
    (summary ->> 'plannedCount')::integer, (summary ->> 'notSentCount')::integer,
    summary ->> 'stopReason',
    coalesce((select pg_catalog.array_agg((entry.value #>> '{}')::uuid
        order by entry.item_position)
      from pg_catalog.jsonb_array_elements(summary -> 'exhaustedPersonaIds')
        with ordinality as entry (value, item_position)), array[]::uuid[]);
end
$function$;

comment on function private.load_autonomous_sourcing_persona_search_plan_inputs(uuid) is
  'PRO-787. Worker only. Everything the persona search planner reads for a role_personas cycle in planning: the pinned policy''s limits, the reserve of a search and the room the caps leave, the fingerprints to skip, and every active persona at its current version with its source companies in target order and each one''s skip reason. Locks nothing and writes nothing. Closed outcomes: loaded, already_planned (with the saved plan''s summary), not_found, invalid_request, not_role_personas, stale.';
comment on function private.plan_autonomous_sourcing_persona_searches(uuid, jsonb, uuid) is
  'PRO-787. Worker only. Saves a role_personas cycle''s search plan all or nothing, once: one row for each persona the plan served and one for each search, planned or refused, with the reserve and result count taken from the pinned policy. Refuses a plan that breaks a rule with its code and writes nothing. The Company and the Role are locked for share and the cycle for update, in the persona writer''s order. Does not move the cycle on and writes no audit or outbox row; the correlation id ties the call to the worker step and is not stored. Closed outcomes: planned, replayed, refused (with a refusal code), not_found, invalid_request, not_role_personas, stale.';

-- ---------------------------------------------------------------------------
-- 11. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.guard_autonomous_sourcing_persona_search(),
  private.autonomous_sourcing_persona_search_company_skip(uuid, uuid),
  private.autonomous_sourcing_exhausted_search_fingerprints(uuid, integer, integer),
  private.autonomous_sourcing_persona_search_headroom(uuid),
  private.not_send_autonomous_sourcing_persona_search(uuid, text),
  private.autonomous_sourcing_role_inflight_micro_usd(uuid),
  private.autonomous_sourcing_persona_search_keys_are(jsonb, text[]),
  private.autonomous_sourcing_persona_search_plan_is_valid(jsonb),
  private.autonomous_sourcing_persona_search_plan_refusal(uuid, jsonb),
  private.autonomous_sourcing_persona_search_plan_summary(uuid),
  private.load_autonomous_sourcing_persona_search_plan_inputs(uuid),
  private.plan_autonomous_sourcing_persona_searches(uuid, jsonb, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.load_autonomous_sourcing_persona_search_plan_inputs(uuid),
  private.plan_autonomous_sourcing_persona_searches(uuid, jsonb, uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 12. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
  door_signature text;
  helper_signature text;
  runtime_role text;
  inflight_definition text;
  door_signatures constant text[] := array[
    'private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)',
    'private.plan_autonomous_sourcing_persona_searches(uuid, jsonb, uuid)'];
  helper_signatures constant text[] := array[
    'private.guard_autonomous_sourcing_persona_search()',
    'private.autonomous_sourcing_persona_search_company_skip(uuid, uuid)',
    'private.autonomous_sourcing_exhausted_search_fingerprints(uuid, integer, integer)',
    'private.autonomous_sourcing_persona_search_headroom(uuid)',
    'private.not_send_autonomous_sourcing_persona_search(uuid, text)',
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)',
    'private.autonomous_sourcing_persona_search_keys_are(jsonb, text[])',
    'private.autonomous_sourcing_persona_search_plan_is_valid(jsonb)',
    'private.autonomous_sourcing_persona_search_plan_refusal(uuid, jsonb)',
    'private.autonomous_sourcing_persona_search_plan_summary(uuid)'];
begin
  foreach table_name in array array[
    'autonomous_sourcing_cycle_role_personas', 'autonomous_sourcing_persona_searches',
    'autonomous_sourcing_search_yields'] loop
    if not exists (
        select 1 from pg_catalog.pg_class as relation
        where relation.oid = ('app.' || table_name)::pg_catalog.regclass
          and relation.relrowsecurity)
      or not exists (
        select 1 from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = ('app.' || table_name)::pg_catalog.regclass
          and policy_row.polname = 'backup_select')
      or pg_catalog.has_table_privilege('provena_web', 'app.' || table_name, 'select')
      or pg_catalog.has_table_privilege('provena_worker', 'app.' || table_name, 'select')
      or not pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name, 'select')
    then
      raise exception 'The persona search plan table % lacks its row-level security or grants.',
        table_name;
    end if;
  end loop;
  if not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgname = 'autonomous_sourcing_persona_searches_guard'
        and trigger_row.tgrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
        and trigger_row.tgfoid = 'private.guard_autonomous_sourcing_persona_search()'::pg_catalog.regprocedure
        and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O')
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgname = 'autonomous_sourcing_cycle_role_personas_immutable'
        and trigger_row.tgrelid = 'app.autonomous_sourcing_cycle_role_personas'::pg_catalog.regclass
        and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O')
    or not exists (
      select 1 from pg_catalog.pg_index as index_row
      where index_row.indexrelid = 'app.autonomous_sourcing_persona_searches_one_pair_key'::pg_catalog.regclass
        and index_row.indisunique and index_row.indpred is not null)
  then
    raise exception 'The persona search plan lacks a trigger or the one-search-per-pair index.';
  end if;
  inflight_definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_stage_lookups') = 0
    or pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_learning_runs') = 0
    or pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_persona_runs') = 0
    or pg_catalog.strpos(inflight_definition, 'autonomous_sourcing_persona_searches') = 0
  then
    raise exception 'The in-flight helper lost a term or lacks the persona searches'' term.';
  end if;
  foreach door_signature in array door_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, door_signature, 'EXECUTE')
        is distinct from (runtime_role = 'provena_worker')
      then
        raise exception 'The persona search plan door % has the wrong grant for %.',
          door_signature, runtime_role;
      end if;
    end loop;
  end loop;
  foreach helper_signature in array helper_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, helper_signature, 'EXECUTE') then
        raise exception 'The persona search plan helper % is granted to %.',
          helper_signature, runtime_role;
      end if;
    end loop;
  end loop;
end
$check$;

-- Additive: three tables, two nullable cycle columns, helpers, a replaced helper with the same
-- signature and doors nothing calls yet, so only the schema head moves and every minimum stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129162814', '20261127081500', null);

reset search_path;
reset role;

commit;
