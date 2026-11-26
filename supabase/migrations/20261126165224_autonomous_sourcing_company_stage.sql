begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-672. Autonomous sourcing searches companies that are smaller than the client or growing more slowly,
-- because people do not leave for a company that is stronger than the one hiring them. The client's own
-- size and funding become structured data, every target company and every found person's current employer
-- is compared with it in code, and a Role runs no cycle while the client's stage is unknown.
--
-- The rule is the SQL twin of company-stage.ts in the domain package: a company is above the client when its
-- headcount is larger and its growth is at least the client's, a larger company with unknown growth, or a
-- client with unknown growth, makes it above, and round and funding decide only when a headcount is missing.
-- A company above the client is dropped with the reason on the Companies tab, a company with nothing to
-- compare is held, and a pin brings either back. A person is left out when the company they work at now is
-- above the client, whichever search found them, and waits when that company has not been looked up yet.
--
-- Facts come from the Exa company lookup a target already passes, kept now instead of discarded, and from a
-- paid lookup fenced by a persisted intent row: an Exa lookup by name that accepts only the company's own id,
-- and a Crustdata identify and company search by id for the 12-month growth of a company that is larger than
-- the client. Both are charged to the cycle and held against the Role's caps while they are in flight. The
-- client's own capture runs once per Company Brain job, and a Member's own figures are never overwritten.
--
-- Compatibility: the ledger floor stays at the previous head's. Every door that now returns a value an older
-- build cannot read exists under a new name for the new build, and the old name maps the value to the nearest
-- code it knows: client_stage_unknown reads as company_brain_missing and the five new status reasons read as
-- none, as low_approval already does for the first target list door. The new quick pick company_too_strong
-- reaches a deployed build through five doors that return the picks of decisions (the judgement batch, the
-- learning attempt, the Learnings read, the review queue and the Role Brain suggestions), so each is renamed
-- and its old name maps the pick to wrong_company_type, the nearest one that build knows, once per person.
-- Only the new web build writes the pick, and only builds that deploy after the migration read it as stored.
--
-- Lock order: a stage row is the last lock a door takes, after the cycle, its job run, the Role, targets
-- and market rows. The rule reads stage rows without a lock.

do $check$
declare
  function_signature text;
  relation_name text;
begin
  foreach function_signature in array array[
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.autonomous_sourcing_advance_state(uuid)',
    'private.autonomous_sourcing_targets_exhausted(uuid)',
    'private.autonomous_sourcing_review_picks_valid(text,text[])',
    'private.autonomous_sourcing_month_spend_micro_usd(uuid)',
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)',
    'private.autonomous_sourcing_cycle_spend(uuid)',
    'private.autonomous_sourcing_target_order(uuid)',
    'private.autonomous_sourcing_target_is_excluded(uuid,uuid)',
    'private.autonomous_sourcing_target_exclusions(uuid)',
    'private.autonomous_sourcing_waiting_results(uuid,uuid)',
    'private.autonomous_sourcing_result_reviewable(text,boolean)',
    'private.autonomous_sourcing_company_approval_stats(uuid)',
    'private.apply_autonomous_sourcing_company_approval(uuid)',
    'private.interrupt_autonomous_sourcing_lookups(uuid)',
    'private.claim_autonomous_sourcing_persona_stage(uuid)',
    'private.merge_autonomous_sourcing_target_list_build(uuid)',
    'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
    'private.plan_autonomous_sourcing_judgement_batches(uuid,integer,integer)',
    'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)',
    'private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)',
    'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)',
    'private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)',
    'private.release_autonomous_sourcing_cycle(uuid,uuid)',
    'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)',
    'private.load_autonomous_sourcing_role(uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)',
    'private.open_autonomous_sourcing_cycle(uuid,uuid,text)',
    'private.load_autonomous_sourcing_advance(uuid,uuid,uuid)',
    'private.advance_autonomous_sourcing_role(uuid,uuid)',
    'private.complete_autonomous_sourcing_target_list_build(uuid,uuid)',
    'private.fail_autonomous_sourcing_target_list_build(uuid,uuid,text)',
    'private.load_autonomous_sourcing_target_list_build(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_target_list_v2(uuid,uuid,uuid)',
    'private.current_autonomous_sourcing_policy()',
    'private.admit_crust_token_rate(uuid,text,numeric,boolean)',
    'private.exa_variant_price_micro_usd(jsonb)',
    'private.find_person_suppression(uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the company stage relies on is missing: %', function_signature;
    end if;
  end loop;
  foreach relation_name in array array[
    'app.client_company_stages', 'app.autonomous_sourcing_company_stages',
    'app.autonomous_sourcing_stage_lookups'
  ] loop
    if pg_catalog.to_regclass(relation_name) is not null then
      raise exception 'The company stage objects already exist: %', relation_name;
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like '%stage%'
        and proc_row.proname ~ '^(autonomous_sourcing_stage|client_company_stage|apply_autonomous_sourcing_company_stage|claim_autonomous_sourcing_stage|begin_autonomous_sourcing_stage|begin_client_company_stage|record_autonomous_sourcing_stage|record_client_company_stage|admit_autonomous_sourcing_stage|set_client_company_stage|load_client_company_stage)'))
  then
    raise exception 'The company stage functions already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The client's stage, what is known of every company, and the paid lookups
-- ---------------------------------------------------------------------------

create table app.client_company_stages (
  company_id uuid not null,
  headcount integer,
  growth_basis_points integer,
  latest_round text,
  latest_round_on date,
  funding_total_usd bigint,
  source text not null,
  provider_company_id text,
  crust_company_id bigint,
  observed_at timestamptz,
  set_by_member_id uuid,
  lock_version bigint not null default 1,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint client_company_stages_pkey primary key (company_id),
  constraint client_company_stages_company_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  constraint client_company_stages_member_fkey
    foreign key (set_by_member_id) references app.members (id) on delete restrict,
  constraint client_company_stages_source_check check (source in ('provider', 'member')),
  constraint client_company_stages_member_source_check check (
    (source = 'member') = (set_by_member_id is not null)),
  constraint client_company_stages_headcount_check check (
    headcount is null or headcount between 0 and 10000000),
  constraint client_company_stages_growth_check check (
    growth_basis_points is null or growth_basis_points between -10000 and 100000000),
  constraint client_company_stages_round_check check (
    latest_round is null or latest_round ~ '^[a-z0-9][a-z0-9_]{0,79}$'),
  constraint client_company_stages_funding_check check (
    funding_total_usd is null or funding_total_usd between 0 and 9007199254740991),
  constraint client_company_stages_provider_company_check check (
    provider_company_id is null or (
      pg_catalog.btrim(provider_company_id) <> ''
      and pg_catalog.char_length(provider_company_id) <= 64)),
  constraint client_company_stages_crust_company_check check (
    crust_company_id is null or crust_company_id > 0),
  constraint client_company_stages_known_check check (
    headcount is not null or latest_round is not null or funding_total_usd is not null),
  constraint client_company_stages_lock_version_check check (lock_version >= 1)
);

comment on table app.client_company_stages is
  'PRO-672. The client Company''s own size and funding, the figures autonomous sourcing compares every target company and every found person''s employer with. A row exists only once the stage is known: a headcount, or with none a round or a total funding. source provider is the Exa and Crustdata capture a Company Brain job makes, source member is a Member''s own entry on the Company page, and a capture never overwrites a Member''s figures. Company facts, no personal data. Written only by private.record_autonomous_sourcing_stage_lookup and private.set_client_company_stage, read through private.load_client_company_stage.';
comment on column app.client_company_stages.growth_basis_points is
  'The 12-month headcount growth in basis points, 180% as 18000, or null when it is not known. A null makes every larger company above the client.';
comment on column app.client_company_stages.latest_round is
  'A round token such as series_b. Only the rounds in the domain package''s order can be compared; any other token is a known round that decides nothing.';
comment on column app.client_company_stages.provider_company_id is
  'The Exa company id of the match a capture made, null for a Member''s own figures.';
comment on column app.client_company_stages.crust_company_id is
  'The Crustdata id of the company the growth came from, null when no growth was read.';
comment on column app.client_company_stages.set_by_member_id is
  'The Member who entered the figures. Set exactly when source is member.';

create table app.autonomous_sourcing_company_stages (
  provider text not null default 'exa',
  provider_company_id text not null,
  lookup_status text not null,
  headcount integer,
  funding_total_usd bigint,
  latest_round text,
  latest_round_on date,
  facts_observed_at timestamptz not null,
  growth_status text not null default 'none',
  growth_basis_points integer,
  crust_company_id bigint,
  growth_observed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_company_stages_pkey primary key (provider, provider_company_id),
  constraint autonomous_sourcing_company_stages_provider_check check (provider = 'exa'),
  constraint autonomous_sourcing_company_stages_company_check check (
    pg_catalog.btrim(provider_company_id) <> ''
    and pg_catalog.char_length(provider_company_id) <= 64),
  constraint autonomous_sourcing_company_stages_lookup_status_check check (
    lookup_status in ('found', 'not_returned')),
  constraint autonomous_sourcing_company_stages_miss_check check (
    lookup_status = 'found'
    or (headcount is null and funding_total_usd is null and latest_round is null
      and latest_round_on is null)),
  constraint autonomous_sourcing_company_stages_headcount_check check (
    headcount is null or headcount between 0 and 10000000),
  constraint autonomous_sourcing_company_stages_funding_check check (
    funding_total_usd is null or funding_total_usd between 0 and 9007199254740991),
  constraint autonomous_sourcing_company_stages_round_check check (
    latest_round is null or latest_round ~ '^[a-z0-9][a-z0-9_]{0,79}$'),
  constraint autonomous_sourcing_company_stages_growth_status_check check (
    growth_status in ('none', 'found', 'not_returned')),
  constraint autonomous_sourcing_company_stages_growth_check check (
    growth_basis_points is null or growth_basis_points between -10000 and 100000000),
  constraint autonomous_sourcing_company_stages_growth_shape_check check (
    case growth_status
      when 'found' then growth_basis_points is not null and growth_observed_at is not null
        and crust_company_id is not null
      when 'not_returned' then growth_basis_points is null and growth_observed_at is not null
      else growth_basis_points is null and growth_observed_at is null
        and crust_company_id is null
    end),
  constraint autonomous_sourcing_company_stages_crust_company_check check (
    crust_company_id is null or crust_company_id > 0)
);

comment on table app.autonomous_sourcing_company_stages is
  'PRO-672. What is known of one company by its Exa company id, shared by every Role and by target companies and found people''s employers alike. lookup_status found says the company was read (every fact may still be null), not_returned that the lookup by name did not return the id and is not repeated. growth_status says whether the 12-month growth was read from Crustdata. Company facts, no personal data. Written only by private.record_autonomous_sourcing_stage_facts and private.record_autonomous_sourcing_stage_lookup; read by the rule helpers, never by a runtime login.';
comment on column app.autonomous_sourcing_company_stages.lookup_status is
  'found: the company was read, from a confirmation answer or a lookup by name. not_returned: a lookup by name did not return this id and the miss is kept, so the company is not paid for again.';
comment on column app.autonomous_sourcing_company_stages.growth_status is
  'none: growth was never read, or the only attempts failed and a later cycle tries again. found: the 12-month growth is stored. not_returned: Crustdata had no matching company or no growth figure, and the miss is kept.';

create table app.autonomous_sourcing_stage_lookups (
  id uuid not null default pg_catalog.gen_random_uuid(),
  scope text not null,
  kind text not null,
  company_id uuid not null,
  role_id uuid,
  cycle_id uuid,
  job_run_id uuid not null,
  provider_company_id text,
  query_text text not null,
  status text not null default 'dispatching',
  error_code text,
  cost_micro_usd bigint not null default 0,
  cost_reported boolean not null default false,
  reserved_micro_usd bigint not null,
  dispatched_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_stage_lookups_pkey primary key (id),
  constraint autonomous_sourcing_stage_lookups_company_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  constraint autonomous_sourcing_stage_lookups_job_run_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint autonomous_sourcing_stage_lookups_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_stage_lookups_scope_check check (scope in ('client', 'cycle')),
  constraint autonomous_sourcing_stage_lookups_kind_check check (
    kind in ('exa_company', 'crust_growth')),
  constraint autonomous_sourcing_stage_lookups_scope_shape_check check (
    case scope
      when 'client' then role_id is null and cycle_id is null
      else role_id is not null and cycle_id is not null and provider_company_id is not null
    end),
  constraint autonomous_sourcing_stage_lookups_provider_company_check check (
    provider_company_id is null or (
      pg_catalog.btrim(provider_company_id) <> ''
      and pg_catalog.char_length(provider_company_id) <= 64)),
  constraint autonomous_sourcing_stage_lookups_query_check check (
    pg_catalog.char_length(query_text) between 1 and 200),
  constraint autonomous_sourcing_stage_lookups_status_check check (
    status in ('dispatching', 'found', 'not_returned', 'failed', 'ambiguous', 'interrupted',
      'not_sent')),
  constraint autonomous_sourcing_stage_lookups_error_code_check check (
    error_code is null or error_code in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'lookup_interrupted')),
  constraint autonomous_sourcing_stage_lookups_error_status_check check (
    case
      when status in ('dispatching', 'found', 'not_returned') then error_code is null
      when status in ('failed', 'ambiguous') then error_code is not null
      when status = 'interrupted' then error_code = 'lookup_interrupted'
      else true
    end),
  constraint autonomous_sourcing_stage_lookups_cost_check check (
    cost_micro_usd between 0 and 1000000000
    and reserved_micro_usd between 0 and 1000000000),
  constraint autonomous_sourcing_stage_lookups_settled_check check (
    (status = 'dispatching') = (settled_at is null)),
  constraint autonomous_sourcing_stage_lookups_dispatching_cost_check check (
    status <> 'dispatching' or (cost_micro_usd = 0 and not cost_reported))
);

comment on table app.autonomous_sourcing_stage_lookups is
  'PRO-672. One row per intent to read one company''s size or growth from a provider, written as dispatching before the paid call and settled after it. The provider has no idempotency key, so the row is the fence: a cycle has at most one lookup of a kind for a company that is not not_sent, a client capture has at most one of a kind for a Company Brain job, and a dispatching row left by a crash becomes interrupted at the reserve price instead of being sent again. kind exa_company is the Exa company lookup by name, kind crust_growth is the Crustdata identify and company search by id that one intent covers. scope client is the capture of the client Company made by a Company Brain job, scope cycle is a target company or a found person''s employer looked up for a cycle, and counts against the Role''s caps. Company names and cost only, no personal data.';
comment on column app.autonomous_sourcing_stage_lookups.query_text is
  'The company name sent to the provider, at most 200 characters, from a target company row, a found person''s employer name or the client Company''s name.';
comment on column app.autonomous_sourcing_stage_lookups.provider_company_id is
  'The Exa company id the lookup is for. For a scope cycle lookup it is set when the intent is written and the lookup accepts only that id. For a scope client exa_company lookup it is set when a record door settles the lookup, to the id of the company the match rule accepted.';
comment on column app.autonomous_sourcing_stage_lookups.reserved_micro_usd is
  'What the lookup holds against the Role''s caps while it is dispatching, and what an interrupted lookup is charged.';
comment on column app.autonomous_sourcing_stage_lookups.status is
  'dispatching until settled, then found (the company was read), not_returned (the provider answered and the company or its growth was not in it), failed, ambiguous (the provider may have charged and the answer is unknown), interrupted (a crash left it dispatching, charged the reserve) or not_sent (refused before the provider was reached, so a later cycle tries again).';

create unique index autonomous_sourcing_stage_lookups_client_key
  on app.autonomous_sourcing_stage_lookups (job_run_id, kind)
  where scope = 'client' and status <> 'not_sent';
create unique index autonomous_sourcing_stage_lookups_cycle_key
  on app.autonomous_sourcing_stage_lookups (cycle_id, kind, provider_company_id)
  where scope = 'cycle' and status <> 'not_sent';
create index autonomous_sourcing_stage_lookups_dispatching_idx
  on app.autonomous_sourcing_stage_lookups (role_id, cycle_id)
  where status = 'dispatching';
create index autonomous_sourcing_stage_lookups_company_idx
  on app.autonomous_sourcing_stage_lookups (company_id, created_at)
  where scope = 'client';

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'client_company_stages', 'autonomous_sourcing_company_stages',
    'autonomous_sourcing_stage_lookups'
  ] loop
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
-- 2. The closed lists that gain a value
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_target_companies
  drop constraint autonomous_sourcing_target_companies_status_reason_check,
  add constraint autonomous_sourcing_target_companies_status_reason_check check (
    status_reason is null or status_reason in (
      'no_match', 'lookup_failed', 'lookup_ambiguous', 'lookup_interrupted',
      'query_refused', 'duplicate_company', 'low_approval', 'above_client',
      'above_client_growth_unknown', 'above_client_by_funding', 'stage_unknown',
      'too_strong_rejects'));

comment on column app.autonomous_sourcing_target_companies.status_reason is
  'PRO-639, PRO-648, PRO-672. Why a company is not_found or dropped: no_match, lookup_failed, lookup_ambiguous, lookup_interrupted, query_refused, duplicate_company, low_approval for a queued company the persona plan dropped because the Members approved too few of its results, too_strong_rejects for one the Members rejected as too strong for the Role, above_client, above_client_growth_unknown or above_client_by_funding for one the company stage rule found stronger than the client, or stage_unknown for one whose size is not known yet and is held for a lookup. A pin or a changed reading puts a dropped company back to queued. Null otherwise.';

alter table app.autonomous_sourcing_review_decisions
  drop constraint autonomous_sourcing_review_decisions_quick_picks_check,
  add constraint autonomous_sourcing_review_decisions_quick_picks_check check (
    quick_picks <@ array[
      'wrong_level', 'wrong_background', 'wrong_company_type', 'company_too_strong',
      'job_hopper', 'location', 'great_fit', 'strong_company', 'other']::text[]);

alter table app.autonomous_sourcing_target_list_builds
  drop constraint autonomous_sourcing_target_list_builds_outcome_check,
  add constraint autonomous_sourcing_target_list_builds_outcome_check check (
    cycle_start_outcome is null or (
      status in ('completed', 'failed')
      and cycle_start_outcome in (
        'opened', 'not_enabled', 'paused', 'role_inactive', 'role_brain_not_approved',
        'company_brain_missing', 'client_stage_unknown', 'cycle_active',
        'sourcing_search_active', 'monthly_cap_reached', 'no_target_companies')));

-- The decision table's second CHECK calls the helper, so the CHECK goes first and comes back after it.
alter table app.autonomous_sourcing_review_decisions
  drop constraint autonomous_sourcing_review_decisions_picks_check;
drop function private.autonomous_sourcing_review_picks_valid(text, text[]);
create function private.autonomous_sourcing_review_picks_valid(p_decision text, p_picks text[])
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  allowed constant text[] := case p_decision
    when 'approved' then pg_catalog.string_to_array(
      $autonomous_approve_picks$great_fit,strong_company,other$autonomous_approve_picks$, ',')
    when 'rejected' then pg_catalog.string_to_array(
      $autonomous_reject_picks$wrong_level,wrong_background,wrong_company_type,company_too_strong,job_hopper,location,other$autonomous_reject_picks$, ',')
  end;
begin
  if p_picks is null or allowed is null then
    return false;
  end if;
  if pg_catalog.cardinality(p_picks) = 0 then
    return true;
  end if;
  if pg_catalog.array_ndims(p_picks) <> 1
    or pg_catalog.array_lower(p_picks, 1) <> 1
    or pg_catalog.array_position(p_picks, null::text) is not null then
    return false;
  end if;
  return p_picks <@ allowed
    and (select pg_catalog.count(distinct pick.code)
      from pg_catalog.unnest(p_picks) as pick(code)) = pg_catalog.cardinality(p_picks);
end
$function$;

comment on function private.autonomous_sourcing_review_picks_valid(text, text[]) is
  'PRO-636, PRO-672. Whether the quick picks of a decision are distinct codes of that decision''s own list: approved takes great_fit, strong_company and other, rejected takes wrong_level, wrong_background, wrong_company_type, company_too_strong, job_hopper, location and other. The same lists are in the decision table''s CHECK and in the domain package. Helper, granted to no runtime.';

revoke all privileges on function private.autonomous_sourcing_review_picks_valid(text, text[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

alter table app.autonomous_sourcing_review_decisions
  add constraint autonomous_sourcing_review_decisions_picks_check check (
    private.autonomous_sourcing_review_picks_valid(decision, quick_picks));

-- ---------------------------------------------------------------------------
-- 3. The rule, the readers of what is known, and the steps that apply it
-- ---------------------------------------------------------------------------

create function private.autonomous_sourcing_stage_round_rank(p_round text)
returns integer
language sql
immutable
set search_path = ''
as $function$
  select (pg_catalog.array_position(
    array['pre_seed', 'angel', 'seed', 'series_a', 'series_b', 'series_c', 'series_d',
      'series_e', 'series_f', 'series_g', 'series_h', 'series_i', 'series_j']::text[],
    p_round) - 1)::integer;
$function$;

create function private.autonomous_sourcing_stage_verdict(
  p_client_headcount integer, p_client_growth integer, p_client_round text,
  p_client_funding bigint, p_target_headcount integer, p_target_growth integer,
  p_target_round text, p_target_funding bigint)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  client_rank integer := private.autonomous_sourcing_stage_round_rank(p_client_round);
  target_rank integer := private.autonomous_sourcing_stage_round_rank(p_target_round);
begin
  if p_client_headcount is not null and p_target_headcount is not null then
    if p_target_headcount <= p_client_headcount then
      return 'below';
    end if;
    if p_client_growth is null or p_target_growth is null then
      return 'above_client_growth_unknown';
    end if;
    return case when p_target_growth >= p_client_growth then 'above_client' else 'below' end;
  end if;
  if client_rank is not null and target_rank is not null and client_rank <> target_rank then
    return case when target_rank > client_rank then 'above_client_by_funding' else 'below' end;
  end if;
  if p_client_funding is not null and p_target_funding is not null then
    return case when p_target_funding > p_client_funding
      then 'above_client_by_funding' else 'below' end;
  end if;
  return 'stage_unknown';
end
$function$;

create function private.autonomous_sourcing_stage_needs_growth(
  p_client_headcount integer, p_client_growth integer, p_target_headcount integer,
  p_target_growth integer)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_client_headcount is not null and p_target_headcount is not null
    and p_target_headcount > p_client_headcount
    and p_client_growth is not null and p_target_growth is null;
$function$;

create function private.client_company_stage_known(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from app.client_company_stages as stage_row
    where stage_row.company_id = p_company_id
      and (stage_row.headcount is not null or stage_row.latest_round is not null
        or stage_row.funding_total_usd is not null));
$function$;

-- The verdict on every identified target company of a Role. Nothing for a Role whose client stage is not
-- known: no verdict can be computed, and no cycle runs. A company with no stage row has no facts and reads
-- as stage_unknown; needs_growth says a growth lookup would change the verdict.
create function private.autonomous_sourcing_target_stage_verdicts(p_role_id uuid)
returns table (
  target_company_id uuid, provider_company_id text, verdict text, has_facts boolean,
  needs_growth boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select target_row.id, target_row.provider_company_id,
    private.autonomous_sourcing_stage_verdict(
      client_row.headcount, client_row.growth_basis_points, client_row.latest_round,
      client_row.funding_total_usd, stage_row.headcount,
      case when stage_row.growth_status = 'found' then stage_row.growth_basis_points end,
      stage_row.latest_round, stage_row.funding_total_usd),
    stage_row.provider_company_id is not null,
    coalesce(stage_row.growth_status = 'none'
      and private.autonomous_sourcing_stage_needs_growth(
        client_row.headcount, client_row.growth_basis_points, stage_row.headcount, null),
      false)
  from app.roles as role_row
  join app.client_company_stages as client_row on client_row.company_id = role_row.company_id
    and (client_row.headcount is not null or client_row.latest_round is not null
      or client_row.funding_total_usd is not null)
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.role_id = role_row.id and target_row.provider_company_id is not null
  left join app.autonomous_sourcing_company_stages as stage_row
    on stage_row.provider = target_row.provider
    and stage_row.provider_company_id = target_row.provider_company_id
  where role_row.id = p_role_id;
$function$;

-- The current employer of a found person, selected as selectCurrentExaEntry does in the application: the
-- entry that started latest, ties to the first listed, and an entry with no start date only when no other
-- has one. A profile with no current employment, or an employer with no company id, has none.
create function private.autonomous_sourcing_profile_current_employer(p_profile jsonb)
returns table (provider_company_id text, employer_name text)
language sql
immutable
set search_path = ''
as $function$
  select case when pg_catalog.char_length(employer.company_id) <= 64
      then employer.company_id end,
    employer.company_name
  from (
    select nullif(pg_catalog.btrim(entry.value ->> 'providerCompanyId'), '') as company_id,
      nullif(pg_catalog.btrim(entry.value ->> 'employerName'), '') as company_name
    from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(p_profile -> 'currentEmployment') = 'array'
        then p_profile -> 'currentEmployment' else '[]'::jsonb end
    ) with ordinality as entry(value, position)
    where pg_catalog.jsonb_typeof(entry.value) = 'object'
    order by (entry.value -> 'startDate' ->> 'value') collate "C" desc nulls last,
      entry.position
    limit 1
  ) as employer;
$function$;

-- Where the company a person works at stands against the client: above (left out), wait (not looked up
-- yet, or its growth would change the verdict and has not been read), or clear. A pinned company clears the
-- people who work there, an employer with no company id or one no lookup returned clears the person, and a
-- Role whose client stage is not known waits.
create function private.autonomous_sourcing_employer_state(p_role_id uuid, p_profile jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  employer_id text;
  employer_name text;
  client_record app.client_company_stages%rowtype;
  stage_record app.autonomous_sourcing_company_stages%rowtype;
  verdict text;
begin
  select employer.provider_company_id, employer.employer_name
  into employer_id, employer_name
  from private.autonomous_sourcing_profile_current_employer(p_profile) as employer;
  if employer_id is null then
    return 'clear';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = p_role_id
      and target_row.provider = 'exa'
      and target_row.provider_company_id = employer_id
      and target_row.pinned and not target_row.excluded
  ) then
    return 'clear';
  end if;
  select client_row.* into client_record
  from app.roles as role_row
  join app.client_company_stages as client_row on client_row.company_id = role_row.company_id
  where role_row.id = p_role_id
    and (client_row.headcount is not null or client_row.latest_round is not null
      or client_row.funding_total_usd is not null);
  if client_record.company_id is null then
    return 'wait';
  end if;
  select stage_row.* into stage_record
  from app.autonomous_sourcing_company_stages as stage_row
  where stage_row.provider = 'exa' and stage_row.provider_company_id = employer_id;
  -- An employer with no name cannot be looked up by name, so it is read as far as it is known.
  if stage_record.provider_company_id is null then
    return case when employer_name is null then 'clear' else 'wait' end;
  end if;
  if stage_record.lookup_status = 'not_returned' then
    return 'clear';
  end if;
  if stage_record.growth_status = 'none' and employer_name is not null
    and private.autonomous_sourcing_stage_needs_growth(
      client_record.headcount, client_record.growth_basis_points,
      stage_record.headcount, null) then
    return 'wait';
  end if;
  verdict := private.autonomous_sourcing_stage_verdict(
    client_record.headcount, client_record.growth_basis_points, client_record.latest_round,
    client_record.funding_total_usd, stage_record.headcount,
    case when stage_record.growth_status = 'found' then stage_record.growth_basis_points end,
    stage_record.latest_round, stage_record.funding_total_usd);
  return case when verdict like 'above\_%' then 'above' else 'clear' end;
end
$function$;

-- The same, for a stored result, read from its profile snapshot. A result with no readable profile has no
-- employer to compare and is clear.
create function private.autonomous_sourcing_result_employer_state(p_role_id uuid, p_result_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select private.autonomous_sourcing_employer_state(p_role_id, snapshot_row.profile_json)
    from app.autonomous_sourcing_results as result_row
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = result_row.profile_snapshot_id
      and snapshot_row.person_id = result_row.person_id
      and snapshot_row.profile_redacted_at is null
    where result_row.id = p_result_id and result_row.role_id = p_role_id), 'clear');
$function$;

-- The target companies a lookup can still make progress on, for one Role Brain version: identified, queued
-- or held by the rule, not pinned and not excluded, of the version's own mentions or of another group, with
-- no facts or with growth as the one fact that would change the verdict, and not given up on. A company is
-- given up on after three settled lookups of the same kind that failed, were ambiguous, were interrupted or
-- were never sent, which are one a cycle at most: it stays held as stage_unknown until a Member pins it,
-- instead of being paid for again every cycle. The persona plan's lookups and the cycle gate both read this,
-- so what the gate waits for is exactly what a cycle can fetch.
create function private.autonomous_sourcing_stage_target_candidates(
  p_role_id uuid, p_role_brain_version_id uuid)
returns table (
  target_company_id uuid, provider_company_id text, kind text, query_text text, domain text,
  order_position integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select target_row.id, target_row.provider_company_id,
    case when not verdict_row.has_facts then 'exa_company' else 'crust_growth' end,
    pg_catalog.left(target_row.name, 200), target_row.domain, ordered.list_position::integer
  from private.autonomous_sourcing_target_stage_verdicts(p_role_id) as verdict_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = verdict_row.target_company_id
  join private.autonomous_sourcing_target_order(p_role_id) as ordered
    on ordered.target_company_id = target_row.id
  where (target_row.status = 'queued'
      or (target_row.status = 'dropped' and target_row.status_reason in (
        'stage_unknown', 'above_client_growth_unknown')))
    and not target_row.excluded and not target_row.pinned
    and (target_row.source_group <> 'mentioned'
      or target_row.mentioned_in_role_brain_version_id = p_role_brain_version_id)
    and (not verdict_row.has_facts or verdict_row.needs_growth)
    and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
    and (select pg_catalog.count(*)
      from app.autonomous_sourcing_stage_lookups as lookup_row
      where lookup_row.provider_company_id = target_row.provider_company_id
        and lookup_row.kind = case when not verdict_row.has_facts
          then 'exa_company' else 'crust_growth' end
        and lookup_row.status in ('failed', 'ambiguous', 'interrupted', 'not_sent')) < 3;
$function$;

-- Whether a Role has a target company the next cycle's lookups can still change: one of the candidates for
-- the Role Brain version a new cycle pins. A settled miss, a company given up on and a company of an older
-- Role Brain version do not count, so a Role whose companies nothing more can be learned about reaches
-- targets_exhausted instead of opening cycles that look up nothing.
create function private.autonomous_sourcing_targets_awaiting_stage(p_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from private.autonomous_sourcing_stage_target_candidates(
      p_role_id,
      (select brain_row.latest_approved_version_id from app.role_brains as brain_row
        where brain_row.role_id = p_role_id)));
$function$;

-- Applies the rule to a Role's target companies. A dropped company whose reading changed goes back to the
-- queue, or takes the new reason, and a queued one the rule leaves out is dropped with its reason, one audit
-- row for each. A pinned company is never dropped and is queued again from any stage reason, and a Role
-- whose client has no known stage holds every company that is not pinned. Called by the persona plan and by the build merge,
-- under the locks they already hold.
create function private.apply_autonomous_sourcing_company_stage(p_role_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  changed record;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
  dropped_count integer := 0;
begin
  -- A Role whose client has no known stage has no verdict to compute, and a company that cannot be shown to
  -- be weaker is not searched: every queued company is held, so a cycle that was queued before the stage was
  -- required, or whose stage was lost, plans and searches nothing. A pin still brings a company through.
  if not exists (
    select 1 from app.roles as role_row
    where role_row.id = p_role_id and private.client_company_stage_known(role_row.company_id)
  ) then
    for changed in
      select target_row.id as target_id
      from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = p_role_id
        and target_row.status = 'queued'
        and not target_row.excluded and not target_row.pinned
        and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
      order by target_row.id
      for update of target_row
    loop
      update app.autonomous_sourcing_target_companies as target_row set
        status = 'dropped', status_reason = 'stage_unknown',
        lock_version = target_row.lock_version + 1, updated_at = changed_time
      where target_row.id = changed.target_id;
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind, after_json, occurred_at
      ) values (
        'autonomous_sourcing.target_dropped', 'autonomous_sourcing_target_company',
        changed.target_id, 'system'::app.actor_kind,
        pg_catalog.jsonb_build_object(
          'roleId', p_role_id, 'targetCompanyId', changed.target_id,
          'reason', 'stage_unknown'),
        changed_time);
      dropped_count := dropped_count + 1;
    end loop;
    return dropped_count;
  end if;

  for changed in
    select target_row.id as target_id, verdict_row.verdict as verdict,
      target_row.status_reason as old_reason, target_row.pinned as was_pinned
    from private.autonomous_sourcing_target_stage_verdicts(p_role_id) as verdict_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = verdict_row.target_company_id
    where target_row.status = 'dropped'
      and target_row.status_reason in (
        'above_client', 'above_client_growth_unknown', 'above_client_by_funding',
        'stage_unknown')
      and not target_row.excluded
      and (target_row.pinned or verdict_row.verdict is distinct from target_row.status_reason)
    order by target_row.id
    for update of target_row
  loop
    update app.autonomous_sourcing_target_companies as target_row set
      status = case when target_row.pinned or changed.verdict = 'below'
        then 'queued' else 'dropped' end,
      status_reason = case when target_row.pinned or changed.verdict = 'below'
        then null else changed.verdict end,
      lock_version = target_row.lock_version + 1,
      updated_at = changed_time
    where target_row.id = changed.target_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      case when changed.verdict = 'below' or changed.was_pinned
        then 'autonomous_sourcing.target_requeued'
        else 'autonomous_sourcing.target_dropped' end,
      'autonomous_sourcing_target_company', changed.target_id, 'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'targetCompanyId', changed.target_id,
        'reason', changed.verdict,
        'previousReason', changed.old_reason),
      changed_time);
  end loop;

  for changed in
    select target_row.id as target_id, verdict_row.verdict as verdict
    from private.autonomous_sourcing_target_stage_verdicts(p_role_id) as verdict_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = verdict_row.target_company_id
    where target_row.status = 'queued'
      and not target_row.excluded
      and not target_row.pinned
      and verdict_row.verdict <> 'below'
      and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
    order by target_row.id
    for update of target_row
  loop
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'dropped',
      status_reason = changed.verdict,
      lock_version = target_row.lock_version + 1,
      updated_at = changed_time
    where target_row.id = changed.target_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.target_dropped', 'autonomous_sourcing_target_company',
      changed.target_id, 'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'targetCompanyId', changed.target_id,
        'reason', changed.verdict),
      changed_time);
    dropped_count := dropped_count + 1;
  end loop;
  return dropped_count;
end
$function$;

-- Whether a company's rejects say it is too strong: at least the minimum of current rejects and the pick on at
-- least the share of them, and never a pinned company. Integer arithmetic, so PostgreSQL and TypeScript cannot
-- round differently. The twin of isAutonomousSourcingCompanyTooStrong.
create function private.autonomous_sourcing_company_too_strong(
  p_total integer, p_too_strong integer, p_min integer, p_share integer, p_pinned boolean)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select not p_pinned and p_total >= p_min and p_too_strong > 0
    and p_too_strong::bigint * 100 >= p_share::bigint * p_total;
$function$;

-- The target companies whose rejected results the Members marked company_too_strong at least as often as the
-- policy's share, among at least its minimum of current non-sample rejects: the cluster rule of a persona,
-- from the same two policy columns. A reject counts for the company only when the person works at the
-- searched company now, because a person found by one company's search and working at a stronger one says
-- nothing about the first.
create function private.autonomous_sourcing_company_too_strong_clusters(
  p_role_id uuid, p_min integer, p_share integer)
returns table (target_company_id uuid, reject_count integer, total_rejects integer)
language sql
stable
security definer
set search_path = ''
as $function$
  with rejects as (
    select result_row.target_company_id,
      ('company_too_strong' = any (decision_row.quick_picks)
        and target_row.provider_company_id is not null
        and employer.provider_company_id is not distinct from target_row.provider_company_id)
        as too_strong
    from app.autonomous_sourcing_review_decisions as decision_row
    join app.autonomous_sourcing_results as result_row
      on result_row.id = decision_row.result_id and result_row.role_id = decision_row.role_id
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = result_row.target_company_id
    left join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = result_row.profile_snapshot_id
      and snapshot_row.person_id = result_row.person_id
      and snapshot_row.profile_redacted_at is null
    left join lateral private.autonomous_sourcing_profile_current_employer(
      snapshot_row.profile_json) as employer on true
    where decision_row.role_id = p_role_id
      and decision_row.decision = 'rejected'
      and not decision_row.reject_sample
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
  )
  select rejects.target_company_id,
    (pg_catalog.count(*) filter (where rejects.too_strong))::integer,
    pg_catalog.count(*)::integer
  from rejects
  group by rejects.target_company_id
  having private.autonomous_sourcing_company_too_strong(
    pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where rejects.too_strong))::integer,
    p_min, p_share, false);
$function$;

-- ---------------------------------------------------------------------------
-- 4. What a cycle still has to look up, and the paid lookups that fetch it
-- ---------------------------------------------------------------------------

-- The companies a cycle's lookups still have to read, for the two groups it needs: the target companies it
-- will plan, and the employers of the results it will judge. A target is pending when it is one of the
-- candidates for the cycle's Role Brain version; an employer is pending when the rule waits on it. A company
-- a lookup of the same kind has already been written for in this cycle is not pending, so a company is paid
-- for at most once a cycle, and one whose lookups failed three times is given up on instead of being tried by
-- every cycle after.
create function private.autonomous_sourcing_stage_pending(p_cycle_id uuid)
returns table (
  scope text, kind text, provider_company_id text, query_text text, domain text,
  list_position integer)
language sql
stable
security definer
set search_path = ''
as $function$
  with cycle_row as (
    select cycle.id, cycle.role_id, cycle.role_brain_version_id,
      cycle.personas_planned_at, cycle.judgements_planned_at
    from app.autonomous_sourcing_cycles as cycle
    where cycle.id = p_cycle_id
  ),
  targets as (
    select 'targets'::text as scope, candidate.kind, candidate.provider_company_id,
      candidate.query_text, candidate.domain,
      (pg_catalog.row_number() over (order by candidate.order_position))::integer
        as list_position
    from cycle_row
    join private.autonomous_sourcing_stage_target_candidates(
      cycle_row.role_id, cycle_row.role_brain_version_id) as candidate
      on cycle_row.personas_planned_at is null
    where not exists (
      select 1 from app.autonomous_sourcing_stage_lookups as lookup_row
      where lookup_row.cycle_id = cycle_row.id
        and lookup_row.kind = candidate.kind
        and lookup_row.provider_company_id = candidate.provider_company_id
        and lookup_row.status <> 'not_sent')
  ),
  waiting as (
    select employer.provider_company_id as company_id,
      employer.employer_name as company_name,
      pg_catalog.min(result_row.created_at) as first_seen,
      pg_catalog.min(result_row.id::text) as first_result
    from cycle_row
    join app.autonomous_sourcing_results as result_row
      on result_row.role_id = cycle_row.role_id
      and cycle_row.judgements_planned_at is null
      and result_row.status in ('awaiting_judgement', 'not_judged')
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = result_row.profile_snapshot_id
      and snapshot_row.person_id = result_row.person_id
      and snapshot_row.profile_redacted_at is null
    cross join lateral private.autonomous_sourcing_profile_current_employer(
      snapshot_row.profile_json) as employer
    where employer.provider_company_id is not null
      and private.autonomous_sourcing_employer_state(
        cycle_row.role_id, snapshot_row.profile_json) = 'wait'
      and not exists (
        select 1
        from private.autonomous_sourcing_target_exclusions(cycle_row.role_id) as ruled
        where ruled.target_company_id = result_row.target_company_id)
    group by employer.provider_company_id, employer.employer_name
  ),
  employers as (
    select 'employers'::text as scope,
      case when stage_row.provider_company_id is null
        then 'exa_company' else 'crust_growth' end as kind,
      waiting.company_id as provider_company_id,
      pg_catalog.left(waiting.company_name, 200) as query_text,
      null::text as domain,
      (pg_catalog.row_number() over (
        order by waiting.first_seen, waiting.first_result, waiting.company_id))::integer
        as list_position
    from cycle_row
    join waiting on true
    left join app.autonomous_sourcing_company_stages as stage_row
      on stage_row.provider = 'exa' and stage_row.provider_company_id = waiting.company_id
    where waiting.company_name is not null
      and not exists (
        select 1 from app.autonomous_sourcing_stage_lookups as lookup_row
        where lookup_row.cycle_id = cycle_row.id
          and lookup_row.kind = case when stage_row.provider_company_id is null
            then 'exa_company' else 'crust_growth' end
          and lookup_row.provider_company_id = waiting.company_id
          and lookup_row.status <> 'not_sent')
      and (select pg_catalog.count(*)
        from app.autonomous_sourcing_stage_lookups as lookup_row
        where lookup_row.provider_company_id = waiting.company_id
          and lookup_row.kind = case when stage_row.provider_company_id is null
            then 'exa_company' else 'crust_growth' end
          and lookup_row.status in ('failed', 'ambiguous', 'interrupted', 'not_sent')) < 3
  )
  select targets.scope, targets.kind, targets.provider_company_id, targets.query_text,
    targets.domain, targets.list_position
  from targets
  where targets.list_position <= 100
  union all
  select employers.scope, employers.kind, employers.provider_company_id,
    employers.query_text, employers.domain, employers.list_position
  from employers
  where employers.list_position <= 200;
$function$;

-- Settles a cycle's dispatching stage lookups as interrupted at the reserve and charges the cycle, as a lapsed
-- lease does for every other paid call of the cycle. Called by the helper that interrupts the cycle's lookups.
create function private.interrupt_autonomous_sourcing_stage_lookups(p_cycle_id uuid)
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
    select lookup_row.id, lookup_row.reserved_micro_usd
    from app.autonomous_sourcing_stage_lookups as lookup_row
    where lookup_row.cycle_id = p_cycle_id and lookup_row.status = 'dispatching'
    order by lookup_row.id
    for update
  loop
    update app.autonomous_sourcing_stage_lookups as lookup_row set
      status = 'interrupted',
      error_code = 'lookup_interrupted',
      cost_micro_usd = dispatched.reserved_micro_usd,
      cost_reported = false,
      settled_at = pg_catalog.transaction_timestamp()
    where lookup_row.id = dispatched.id;
    interrupted_count := interrupted_count + 1;
    interrupted_cost := interrupted_cost + dispatched.reserved_micro_usd;
  end loop;
  if interrupted_count > 0 then
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + interrupted_cost,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = p_cycle_id;
  end if;
  return interrupted_count;
end
$function$;

-- The worker's claim of the cycle for one group of lookups, with the 660 second lease of every cycle stage.
-- It lists nothing once the stage it feeds has planned: the persona plan for the targets, the judgement plan
-- for the employers.
create function private.claim_autonomous_sourcing_stage_lookups(p_cycle_id uuid, p_scope text)
returns table (
  outcome text, claim_token uuid, lease_expires_at timestamptz, pending_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  pending_lookups jsonb;
begin
  if p_cycle_id is null or p_scope is null or p_scope not in ('targets', 'employers') then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-cycle-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_cycle'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  if cycle_record.status not in ('planning', 'searching', 'judging')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at,
      null::jsonb;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is settled and never sent again.
  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_personas(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_searches(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_judgement_batches(cycle_record.id);

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'kind', pending.kind,
      'providerCompanyId', pending.provider_company_id,
      'queryText', pending.query_text,
      'domain', pending.domain)
    order by pending.list_position), '[]'::jsonb)
  into pending_lookups
  from private.autonomous_sourcing_stage_pending(cycle_record.id) as pending
  where pending.scope = p_scope;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    pending_lookups;
end
$function$;

-- The fence before one paid lookup of a cycle: the claim and lease, the switch and the Role, one pending
-- company and the two caps, then the dispatching row. The reserve is held against both caps until the
-- lookup settles. Outcomes: admitted, already_resolved, stale, not_found, not_enabled, role_inactive,
-- cycle_cap_reached, monthly_cap_reached, invalid_request.
create function private.begin_autonomous_sourcing_stage_lookup(
  p_cycle_id uuid, p_claim_token uuid, p_kind text, p_provider_company_id text)
returns table (
  outcome text, lookup_id uuid, query_text text, domain text, credit_price_micro_usd bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  pending_record record;
  lookup_reserve bigint;
  cycle_reserved bigint;
  effective_cap bigint;
  created_lookup_id uuid := pg_catalog.gen_random_uuid();
  violated_constraint text;
begin
  if p_cycle_id is null or p_claim_token is null
    or p_kind is null or p_kind not in ('exa_company', 'crust_growth')
    or p_provider_company_id is null or pg_catalog.btrim(p_provider_company_id) = ''
    or pg_catalog.char_length(p_provider_company_id) > 64 then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;
  if cycle_record.status not in ('planning', 'searching', 'judging')
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;

  select pending.* into pending_record
  from private.autonomous_sourcing_stage_pending(cycle_record.id) as pending
  where pending.kind = p_kind and pending.provider_company_id = p_provider_company_id
  limit 1;
  if pending_record.provider_company_id is null then
    return query select 'already_resolved'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = cycle_record.role_id;
  if settings_record.role_id is null or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return query select 'not_enabled'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = cycle_record.role_id;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  -- An Exa lookup is the price of one company lookup; a Crustdata growth read is 50 milli-credits at the
  -- policy's credit price, which covers the paid search by id (the identify is free).
  lookup_reserve := case p_kind
    when 'exa_company' then private.exa_variant_price_micro_usd(
      '{"numResults": 5}'::pg_catalog.jsonb)
    else pg_catalog.ceil(policy_record.market_credit_price_micro_usd::numeric * 50 / 1000)::bigint
  end;

  select coalesce(pg_catalog.sum(reserved.micro_usd), 0)::bigint into cycle_reserved
  from (
    select private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)
      as micro_usd
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
    union all
    select stage_row.reserved_micro_usd
    from app.autonomous_sourcing_stage_lookups as stage_row
    where stage_row.cycle_id = cycle_record.id and stage_row.status = 'dispatching'
  ) as reserved;
  if cycle_record.cost_micro_usd + cycle_reserved + lookup_reserve
    > policy_record.cycle_cap_micro_usd then
    return query select 'cycle_cap_reached'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(cycle_record.role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(cycle_record.role_id)
    + lookup_reserve > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;

  begin
    insert into app.autonomous_sourcing_stage_lookups (
      id, scope, kind, company_id, role_id, cycle_id, job_run_id, provider_company_id,
      query_text, status, reserved_micro_usd
    ) values (
      created_lookup_id, 'cycle', p_kind, role_record.company_id, cycle_record.role_id,
      cycle_record.id, job_run_record.id, p_provider_company_id,
      pending_record.query_text, 'dispatching', lookup_reserve
    );
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'autonomous_sourcing_stage_lookups_cycle_key' then
      raise;
    end if;
    return query select 'already_resolved'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end;
  return query select 'admitted'::text, created_lookup_id, pending_record.query_text,
    pending_record.domain,
    case p_kind when 'crust_growth' then policy_record.market_credit_price_micro_usd::bigint end;
end
$function$;

-- The fence before one paid lookup of the client Company, made by the Company Brain job that just ran:
-- one lookup of each kind for a job. A Member's own figures are never replaced, so nothing is looked up for
-- them, and a growth read needs the capture's headcount. A lookup a crash left dispatching for more than
-- fifteen minutes is settled as interrupted first. Outcomes: admitted, already_dispatched, member_entered,
-- not_needed, company_inactive, not_found, invalid_request.
create function private.begin_client_company_stage_lookup(p_job_run_id uuid, p_kind text)
returns table (
  outcome text, lookup_id uuid, query_text text, domain text, credit_price_micro_usd bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_run_record app.job_runs%rowtype;
  company_record app.companies%rowtype;
  client_record app.client_company_stages%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  lookup_reserve bigint;
  created_lookup_id uuid := pg_catalog.gen_random_uuid();
  violated_constraint text;
begin
  if p_job_run_id is null or p_kind is null or p_kind not in ('exa_company', 'crust_growth') then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'generate-company-brain-v1'
    and job_run_row.subject_type = 'company_brain';
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;
  select company_row.* into company_record
  from app.company_brains as brain_row
  join app.companies as company_row on company_row.id = brain_row.company_id
  where brain_row.id = job_run_record.subject_id
  for share of company_row;
  if company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;
  if company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'company_inactive'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;

  select client_row.* into client_record
  from app.client_company_stages as client_row
  where client_row.company_id = company_record.id
  for update;
  if client_record.company_id is not null and client_record.source = 'member' then
    return query select 'member_entered'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;
  if p_kind = 'crust_growth' and client_record.headcount is null then
    return query select 'not_needed'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end if;

  update app.autonomous_sourcing_stage_lookups as lookup_row set
    status = 'interrupted',
    error_code = 'lookup_interrupted',
    cost_micro_usd = lookup_row.reserved_micro_usd,
    cost_reported = false,
    settled_at = pg_catalog.transaction_timestamp()
  where lookup_row.scope = 'client'
    and lookup_row.company_id = company_record.id
    and lookup_row.status = 'dispatching'
    and lookup_row.dispatched_at < pg_catalog.transaction_timestamp() - interval '15 minutes';

  select policy_row.* into policy_record from private.current_autonomous_sourcing_policy() as policy_row;
  lookup_reserve := case p_kind
    when 'exa_company' then private.exa_variant_price_micro_usd(
      '{"numResults": 5}'::pg_catalog.jsonb)
    else pg_catalog.ceil(policy_record.market_credit_price_micro_usd::numeric * 50 / 1000)::bigint
  end;
  begin
    insert into app.autonomous_sourcing_stage_lookups (
      id, scope, kind, company_id, job_run_id, query_text, status, reserved_micro_usd
    ) values (
      created_lookup_id, 'client', p_kind, company_record.id, job_run_record.id,
      pg_catalog.left(company_record.name, 200), 'dispatching', lookup_reserve
    );
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'autonomous_sourcing_stage_lookups_client_key' then
      raise;
    end if;
    return query select 'already_dispatched'::text, null::uuid, null::text, null::text, null::bigint;
    return;
  end;
  return query select 'admitted'::text, created_lookup_id,
    pg_catalog.left(company_record.name, 200), company_record.primary_domain::text,
    case p_kind when 'crust_growth' then policy_record.market_credit_price_micro_usd::bigint end;
end
$function$;

-- Admits one Crustdata call of a growth lookup at the account's pacing: the identify at 30 a minute and the
-- search by id at 15. A lookup that is not dispatching admits nothing.
create function private.admit_autonomous_sourcing_stage_crust_call(
  p_lookup_id uuid, p_endpoint text)
returns table (outcome text, next_eligible_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  lookup_record app.autonomous_sourcing_stage_lookups%rowtype;
  admission jsonb;
begin
  if p_lookup_id is null or p_endpoint is null
    or p_endpoint not in ('identify', 'company_search') then
    return query select 'invalid_request'::text, null::timestamptz;
    return;
  end if;
  select lookup_row.* into lookup_record
  from app.autonomous_sourcing_stage_lookups as lookup_row
  where lookup_row.id = p_lookup_id;
  if lookup_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  if lookup_record.kind <> 'crust_growth' or lookup_record.status <> 'dispatching' then
    return query select 'not_dispatching'::text, null::timestamptz;
    return;
  end if;
  admission := private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(), p_endpoint,
    case p_endpoint when 'identify' then 30 else 15 end, true);
  if admission ->> 'outcome' = 'admitted' then
    return query select 'admitted'::text, null::timestamptz;
  elsif admission ->> 'outcome' = 'waiting' then
    return query select 'waiting'::text, (admission ->> 'nextEligibleAt')::timestamptz;
  else
    return query select 'invalid_request'::text, null::timestamptz;
  end if;
end
$function$;

-- Writes what a confirmation answer already says about a company, so the lookup a target passes is not paid
-- for twice. The company must be one some Role lists or a build confirmed for one, which keeps the table to
-- the companies the engine is about. A newer reading replaces an older one, and the growth already read is kept.
create function private.record_autonomous_sourcing_stage_facts(
  p_provider_company_id text, p_headcount integer, p_funding_total_usd bigint,
  p_latest_round text, p_latest_round_on date)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  observed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_provider_company_id is null or pg_catalog.btrim(p_provider_company_id) = ''
    or pg_catalog.char_length(p_provider_company_id) > 64
    or (p_headcount is not null and p_headcount not between 0 and 10000000)
    or (p_funding_total_usd is not null
      and p_funding_total_usd not between 0 and 9007199254740991)
    or (p_latest_round is not null and p_latest_round !~ '^[a-z0-9][a-z0-9_]{0,79}$') then
    return query select 'invalid_request'::text;
    return;
  end if;
  if not exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.provider = 'exa' and target_row.provider_company_id = p_provider_company_id
  ) and not exists (
    select 1 from app.autonomous_sourcing_target_proposals as proposal_row
    where proposal_row.provider_company_id = p_provider_company_id
  ) and not exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = lookup_row.target_company_id
    where target_row.provider_company_id = p_provider_company_id
  ) then
    return query select 'not_found'::text;
    return;
  end if;
  insert into app.autonomous_sourcing_company_stages as stage_row (
    provider, provider_company_id, lookup_status, headcount, funding_total_usd, latest_round,
    latest_round_on, facts_observed_at
  ) values (
    'exa', p_provider_company_id, 'found', p_headcount, p_funding_total_usd, p_latest_round,
    p_latest_round_on, observed_time
  )
  on conflict (provider, provider_company_id) do update set
    lookup_status = 'found',
    headcount = excluded.headcount,
    funding_total_usd = excluded.funding_total_usd,
    latest_round = excluded.latest_round,
    latest_round_on = excluded.latest_round_on,
    facts_observed_at = excluded.facts_observed_at,
    updated_at = excluded.facts_observed_at;
  return query select 'recorded'::text;
end
$function$;

-- Settles one paid lookup and keeps what it read. Not fenced by the claim, because the provider was paid
-- either way: a lookup the crash interrupted keeps its reserve and takes a cost the provider reported late.
-- A cycle's Exa lookup writes the company's facts and its growth read writes the growth; the client's
-- capture writes the client row unless a Member's figures are there. Outcomes: recorded, unchanged,
-- late_cost_recorded, not_found, invalid_request.
create function private.record_autonomous_sourcing_stage_lookup(
  p_lookup_id uuid, p_outcome text, p_provider_company_id text, p_headcount integer,
  p_funding_total_usd bigint, p_latest_round text, p_latest_round_on date,
  p_growth_basis_points integer, p_crust_company_id bigint, p_cost_micro_usd bigint,
  p_cost_reported boolean, p_error_code text)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  lookup_record app.autonomous_sourcing_stage_lookups%rowtype;
  client_record app.client_company_stages%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  cost_difference bigint;
  has_facts boolean;
begin
  if p_lookup_id is null
    or p_outcome is null
    or p_outcome not in ('found', 'not_returned', 'failed', 'ambiguous', 'not_sent')
    or p_cost_micro_usd is null or p_cost_micro_usd not between 0 and 1000000000
    or p_cost_reported is null
    or (p_outcome in ('failed', 'ambiguous') and p_error_code is null)
    or (p_outcome in ('found', 'not_returned') and p_error_code is not null)
    or (p_error_code is not null and p_error_code not in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality'))
    or (p_provider_company_id is not null and (
      pg_catalog.btrim(p_provider_company_id) = ''
      or pg_catalog.char_length(p_provider_company_id) > 64))
    or (p_headcount is not null and p_headcount not between 0 and 10000000)
    or (p_funding_total_usd is not null
      and p_funding_total_usd not between 0 and 9007199254740991)
    or (p_latest_round is not null and p_latest_round !~ '^[a-z0-9][a-z0-9_]{0,79}$')
    or (p_growth_basis_points is not null
      and p_growth_basis_points not between -10000 and 100000000)
    or (p_crust_company_id is not null and p_crust_company_id <= 0)
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select lookup_row.* into lookup_record
  from app.autonomous_sourcing_stage_lookups as lookup_row
  where lookup_row.id = p_lookup_id;
  if lookup_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if lookup_record.cycle_id is not null then
    perform 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = lookup_record.cycle_id
    for update;
  end if;
  select lookup_row.* into lookup_record
  from app.autonomous_sourcing_stage_lookups as lookup_row
  where lookup_row.id = p_lookup_id
  for update;

  has_facts := p_headcount is not null or p_funding_total_usd is not null
    or p_latest_round is not null or p_latest_round_on is not null;
  if p_outcome = 'found' and lookup_record.kind = 'exa_company' and (
      p_growth_basis_points is not null or p_crust_company_id is not null
      or p_provider_company_id is null
      or (lookup_record.scope = 'cycle'
        and p_provider_company_id is distinct from lookup_record.provider_company_id))
    or p_outcome = 'found' and lookup_record.kind = 'crust_growth' and (
      p_growth_basis_points is null or p_crust_company_id is null or has_facts
      or p_provider_company_id is not null)
    or p_outcome <> 'found' and (
      has_facts or p_growth_basis_points is not null or p_crust_company_id is not null
      or p_provider_company_id is not null)
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  if lookup_record.status = 'interrupted' then
    if not p_cost_reported or p_cost_micro_usd = lookup_record.cost_micro_usd then
      return query select 'unchanged'::text;
      return;
    end if;
    cost_difference := p_cost_micro_usd - lookup_record.cost_micro_usd;
    update app.autonomous_sourcing_stage_lookups as lookup_row set
      cost_micro_usd = p_cost_micro_usd,
      cost_reported = true
    where lookup_row.id = lookup_record.id;
    if lookup_record.cycle_id is not null then
      update app.autonomous_sourcing_cycles as cycle_row set
        cost_micro_usd = cycle_row.cost_micro_usd + cost_difference,
        lock_version = cycle_row.lock_version + 1
      where cycle_row.id = lookup_record.cycle_id;
    end if;
    return query select 'late_cost_recorded'::text;
    return;
  end if;
  if lookup_record.status <> 'dispatching' then
    return query select 'unchanged'::text;
    return;
  end if;

  update app.autonomous_sourcing_stage_lookups as lookup_row set
    status = p_outcome,
    error_code = p_error_code,
    cost_micro_usd = p_cost_micro_usd,
    cost_reported = p_cost_reported,
    provider_company_id = case when lookup_record.scope = 'client' and p_outcome = 'found'
      and lookup_record.kind = 'exa_company' then p_provider_company_id
      else lookup_row.provider_company_id end,
    settled_at = settled_time
  where lookup_row.id = lookup_record.id;
  if lookup_record.cycle_id is not null and p_cost_micro_usd > 0 then
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + p_cost_micro_usd,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = lookup_record.cycle_id;
  end if;

  if lookup_record.scope = 'cycle' then
    if lookup_record.kind = 'exa_company' and p_outcome = 'found' then
      insert into app.autonomous_sourcing_company_stages as stage_row (
        provider, provider_company_id, lookup_status, headcount, funding_total_usd,
        latest_round, latest_round_on, facts_observed_at
      ) values (
        'exa', lookup_record.provider_company_id, 'found', p_headcount, p_funding_total_usd,
        p_latest_round, p_latest_round_on, settled_time
      )
      on conflict (provider, provider_company_id) do update set
        lookup_status = 'found',
        headcount = excluded.headcount,
        funding_total_usd = excluded.funding_total_usd,
        latest_round = excluded.latest_round,
        latest_round_on = excluded.latest_round_on,
        facts_observed_at = excluded.facts_observed_at,
        updated_at = excluded.facts_observed_at;
    elsif lookup_record.kind = 'exa_company' and p_outcome = 'not_returned' then
      insert into app.autonomous_sourcing_company_stages as stage_row (
        provider, provider_company_id, lookup_status, facts_observed_at
      ) values (
        'exa', lookup_record.provider_company_id, 'not_returned', settled_time
      )
      on conflict (provider, provider_company_id) do nothing;
    elsif lookup_record.kind = 'crust_growth' and p_outcome = 'found' then
      update app.autonomous_sourcing_company_stages as stage_row set
        growth_status = 'found',
        growth_basis_points = p_growth_basis_points,
        crust_company_id = p_crust_company_id,
        growth_observed_at = settled_time,
        updated_at = settled_time
      where stage_row.provider = 'exa'
        and stage_row.provider_company_id = lookup_record.provider_company_id;
    elsif lookup_record.kind = 'crust_growth' and p_outcome = 'not_returned' then
      update app.autonomous_sourcing_company_stages as stage_row set
        growth_status = 'not_returned',
        growth_observed_at = settled_time,
        updated_at = settled_time
      where stage_row.provider = 'exa'
        and stage_row.provider_company_id = lookup_record.provider_company_id
        and stage_row.growth_status = 'none';
    end if;
    return query select 'recorded'::text;
    return;
  end if;

  select client_row.* into client_record
  from app.client_company_stages as client_row
  where client_row.company_id = lookup_record.company_id
  for update;
  if client_record.company_id is not null and client_record.source = 'member' then
    return query select 'recorded'::text;
    return;
  end if;
  if lookup_record.kind = 'exa_company' and p_outcome = 'found'
    and (p_headcount is not null or p_latest_round is not null
      or p_funding_total_usd is not null) then
    insert into app.client_company_stages as client_row (
      company_id, headcount, latest_round, latest_round_on, funding_total_usd, source,
      provider_company_id, observed_at, lock_version, created_at, updated_at
    ) values (
      lookup_record.company_id, p_headcount, p_latest_round, p_latest_round_on,
      p_funding_total_usd, 'provider', p_provider_company_id, settled_time, 1, settled_time,
      settled_time
    )
    on conflict (company_id) do update set
      headcount = excluded.headcount,
      latest_round = excluded.latest_round,
      latest_round_on = excluded.latest_round_on,
      funding_total_usd = excluded.funding_total_usd,
      provider_company_id = excluded.provider_company_id,
      observed_at = excluded.observed_at,
      lock_version = client_row.lock_version + 1,
      updated_at = excluded.updated_at;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.client_stage_captured', 'company', lookup_record.company_id,
      'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'companyId', lookup_record.company_id,
        'lookupId', lookup_record.id,
        'headcount', p_headcount,
        'latestRound', p_latest_round,
        'fundingTotalUsd', p_funding_total_usd),
      settled_time);
  elsif lookup_record.kind = 'crust_growth' and p_outcome = 'found'
    and client_record.company_id is not null then
    update app.client_company_stages as client_row set
      growth_basis_points = p_growth_basis_points,
      crust_company_id = p_crust_company_id,
      observed_at = settled_time,
      lock_version = client_row.lock_version + 1,
      updated_at = settled_time
    where client_row.company_id = client_record.company_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.client_stage_captured', 'company', lookup_record.company_id,
      'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'companyId', lookup_record.company_id,
        'lookupId', lookup_record.id,
        'growthBasisPoints', p_growth_basis_points),
      settled_time);
  end if;
  return query select 'recorded'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. The Company page: read the client's stage and enter it by hand
-- ---------------------------------------------------------------------------

create function private.load_client_company_stage(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns table (outcome text, stage_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  client_record app.client_company_stages%rowtype;
  capture_record app.autonomous_sourcing_stage_lookups%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if p_company_id is null
    or not exists (select 1 from app.companies as company_row where company_row.id = p_company_id)
  then
    return query select 'company_not_found'::text, null::jsonb;
    return;
  end if;
  select client_row.* into client_record
  from app.client_company_stages as client_row
  where client_row.company_id = p_company_id;
  select lookup_row.* into capture_record
  from app.autonomous_sourcing_stage_lookups as lookup_row
  where lookup_row.scope = 'client' and lookup_row.company_id = p_company_id
    and lookup_row.kind = 'exa_company'
  order by lookup_row.created_at desc, lookup_row.id desc
  limit 1;
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'lockVersion', coalesce(client_record.lock_version, 0),
    'stage', case when client_record.company_id is null then null
      else pg_catalog.jsonb_build_object(
        'headcount', client_record.headcount,
        'growthBasisPoints', client_record.growth_basis_points,
        'latestRound', client_record.latest_round,
        'latestRoundOn', client_record.latest_round_on,
        'fundingTotalUsd', client_record.funding_total_usd,
        'source', client_record.source,
        'observedAt', client_record.observed_at) end,
    'capture', case when capture_record.id is null then null
      else pg_catalog.jsonb_build_object(
        'status', capture_record.status,
        'settledAt', capture_record.settled_at) end);
end
$function$;

create function private.set_client_company_stage(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid,
  p_headcount integer, p_growth_basis_points integer, p_latest_round text,
  p_funding_total_usd bigint)
returns table (outcome text, lock_version bigint, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  company_record app.companies%rowtype;
  client_record app.client_company_stages%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
  next_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::bigint, false;
    return;
  end if;

  -- A stage is known by a headcount or, with none, a round or a total funding; growth alone is not one.
  if p_company_id is null or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_idempotency_key is null or p_correlation_id is null
    or (p_headcount is null and p_latest_round is null and p_funding_total_usd is null)
    or (p_headcount is not null and p_headcount not between 0 and 10000000)
    or (p_growth_basis_points is not null
      and p_growth_basis_points not between -10000 and 100000000)
    or (p_latest_round is not null and p_latest_round !~ '^[a-z0-9][a-z0-9_]{0,79}$')
    or (p_funding_total_usd is not null
      and p_funding_total_usd not between 0 and 9007199254740991)
  then
    return query select 'invalid_request'::text, null::bigint, false;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = p_company_id
  for share;
  if company_record.id is null then
    return query select 'company_not_found'::text, null::bigint, false;
    return;
  end if;
  select client_row.* into client_record
  from app.client_company_stages as client_row
  where client_row.company_id = p_company_id
  for update;

  request_scope := 'client_company_stage:' || p_company_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'set_client_company_stage',
      'actorMemberId', p_actor_member_id,
      'companyId', p_company_id,
      'expectedLockVersion', p_expected_lock_version,
      'headcount', p_headcount,
      'growthBasisPoints', p_growth_basis_points,
      'latestRound', p_latest_round,
      'fundingTotalUsd', p_funding_total_usd)::text,
    'UTF8'), 'sha256'), 'hex');
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed' then
      return query select 'idempotency_conflict'::text,
        coalesce(client_record.lock_version, 0), false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'lockVersion')::bigint, true;
    return;
  end if;

  if coalesce(client_record.lock_version, 0) <> p_expected_lock_version then
    return query select 'state_conflict'::text, coalesce(client_record.lock_version, 0), false;
    return;
  end if;

  -- A row starts at lock version 1, so 0 always means there is none.
  if client_record.company_id is null then
    next_lock := 1;
    insert into app.client_company_stages (
      company_id, headcount, growth_basis_points, latest_round, funding_total_usd, source,
      set_by_member_id, observed_at, lock_version, created_at, updated_at
    ) values (
      p_company_id, p_headcount, p_growth_basis_points, p_latest_round, p_funding_total_usd,
      'member', p_actor_member_id, changed_time, next_lock, changed_time, changed_time
    );
  else
    next_lock := client_record.lock_version + 1;
    update app.client_company_stages as client_row set
      headcount = p_headcount,
      growth_basis_points = p_growth_basis_points,
      latest_round = p_latest_round,
      latest_round_on = null,
      funding_total_usd = p_funding_total_usd,
      source = 'member',
      provider_company_id = null,
      crust_company_id = null,
      set_by_member_id = p_actor_member_id,
      observed_at = changed_time,
      lock_version = next_lock,
      updated_at = changed_time
    where client_row.company_id = p_company_id;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.client_stage_set', 'company', p_company_id, 'member'::app.actor_kind,
    p_actor_member_id, p_idempotency_key, p_correlation_id,
    case when client_record.company_id is null then null
      else pg_catalog.jsonb_build_object(
        'headcount', client_record.headcount,
        'growthBasisPoints', client_record.growth_basis_points,
        'latestRound', client_record.latest_round,
        'fundingTotalUsd', client_record.funding_total_usd,
        'source', client_record.source) end,
    pg_catalog.jsonb_build_object(
      'companyId', p_company_id,
      'headcount', p_headcount,
      'growthBasisPoints', p_growth_basis_points,
      'latestRound', p_latest_round,
      'fundingTotalUsd', p_funding_total_usd,
      'lockVersion', next_lock),
    changed_time);
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id, response_json,
    started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed', 'client_company_stage',
    p_company_id, pg_catalog.jsonb_build_object('lockVersion', next_lock), changed_time,
    changed_time, changed_time + interval '24 hours');
  return query select 'saved'::text, next_lock, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The Companies tab: the real reasons, each company's figures and the client's
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_target_list_v3(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, list_json jsonb, companies_json jsonb, truncated boolean)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  loaded record;
  client_json jsonb;
  client_name text;
begin
  select second_row.* into loaded
  from private.load_autonomous_sourcing_target_list_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as second_row;
  if loaded.outcome is distinct from 'loaded' then
    return query select loaded.outcome, loaded.list_json, loaded.companies_json,
      loaded.truncated;
    return;
  end if;

  select company_row.name,
    case when client_row.company_id is null then null
      else pg_catalog.jsonb_build_object(
        'headcount', client_row.headcount,
        'growthBasisPoints', client_row.growth_basis_points,
        'latestRound', client_row.latest_round,
        'fundingTotalUsd', client_row.funding_total_usd,
        'source', client_row.source) end
  into client_name, client_json
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  left join app.client_company_stages as client_row on client_row.company_id = company_row.id
  where role_row.id = p_role_id;

  return query select
    loaded.outcome,
    loaded.list_json || pg_catalog.jsonb_build_object(
      'clientName', client_name,
      'clientStage', client_json),
    (select coalesce(pg_catalog.jsonb_agg(
        listed.company || pg_catalog.jsonb_build_object(
          'statusReason', target_row.status_reason,
          'stage', case when stage_row.provider_company_id is null then null
            else pg_catalog.jsonb_build_object(
              'headcount', stage_row.headcount,
              'growthBasisPoints', case when stage_row.growth_status = 'found'
                then stage_row.growth_basis_points end,
              'latestRound', stage_row.latest_round,
              'fundingTotalUsd', stage_row.funding_total_usd) end)
        order by listed.ordinal), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(loaded.companies_json)
        with ordinality as listed(company, ordinal)
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.id = (listed.company ->> 'targetCompanyId')::uuid
        and target_row.role_id = p_role_id
      left join app.autonomous_sourcing_company_stages as stage_row
        on stage_row.provider = target_row.provider
        and stage_row.provider_company_id = target_row.provider_company_id),
    loaded.truncated;
end
$function$;

-- What the engine would do for a Role now. The state read gains one wait, client_stage_unknown, between the
-- Company Brain and a search in flight: a Role whose client's own stage is not known starts nothing. Dropped and
-- created again so the whole body is in this migration beside the closed list it names.
drop function private.autonomous_sourcing_advance_state(uuid);
create function private.autonomous_sourcing_advance_state(p_role_id uuid)
returns table (
  state text,
  pause_condition text,
  cleared_reason text,
  start_trigger text,
  latest_cycle_id uuid,
  latest_cycle_number integer,
  waiting_count integer,
  decided_count integer,
  undecided_total integer,
  decisions_since_cycle integer,
  run_now_blocker text)
language plpgsql
stable
security definer
set search_path = ''
AS $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  ended_record record;
  counts_record record;
  blocker text;
  run_now text;
  found_state text;
  found_condition text;
  found_cleared text;
  found_trigger text;
  waiting_value integer := 0;
  decided_value integer := 0;
  undecided_value integer := 0;
  since_value integer;
  newest_ended_number integer;
  low_override_number integer;
  low_total integer;
  low_count integer;
  queue_overridden boolean;
  learning_active boolean;
begin
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  blocker := private.autonomous_sourcing_cycle_blocker(p_role_id);

  if role_record.id is null or settings_record.role_id is null
    or not settings_record.enabled then
    return query select 'not_enabled'::text, null::text, null::text, null::text,
      null::uuid, null::integer, 0, 0, 0, null::integer, blocker;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();

  -- The newest ended cycle since the switch was last turned on is the one the next
  -- cycle waits for; a cycle from before it belongs to an earlier run of the engine.
  select cycle_row.id, cycle_row.cycle_number, cycle_row.judged_count,
    cycle_row.reject_sample_drawn_at
  into ended_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
    and cycle_row.status in ('completed', 'failed')
    and cycle_row.created_at >= settings_record.enabled_changed_at
  order by cycle_row.cycle_number desc
  limit 1;
  if ended_record.id is not null then
    select * into counts_record
    from private.autonomous_sourcing_cycle_review_counts(ended_record.id);
    waiting_value := counts_record.waiting_count;
    decided_value := counts_record.decided_count;
  end if;
  undecided_value := (
    select pg_catalog.count(*)::integer
    from private.autonomous_sourcing_waiting_results(p_role_id, null));
  since_value := private.autonomous_sourcing_decisions_since_cycle(p_role_id);
  learning_active := exists (
    select 1 from app.autonomous_sourcing_learning_runs as run_row
    where run_row.active_role_id = p_role_id);

  run_now := blocker;
  if run_now is null and since_value is not null
    and since_value < policy_record.decision_batch_min then
    run_now := 'too_few_decisions';
  elsif run_now is null and learning_active then
    run_now := 'waiting_for_learning';
  end if;

  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
      and cycle_row.status not in ('completed', 'failed')
  ) then
    found_state := 'waiting_for_cycle';
  elsif exists (
    select 1 from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.active_role_id = p_role_id
  ) then
    found_state := 'waiting_for_target_list_build';
  else
    select coalesce(pg_catalog.max(cycle_row.cycle_number), 0) into newest_ended_number
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
      and cycle_row.status in ('completed', 'failed');
    queue_overridden := settings_record.pause_override_reason = 'queue_full'
      and newest_ended_number <= settings_record.pause_override_cycle_number;

    found_condition := case
      when role_record.status is distinct from 'active'::app.role_status
        or role_record.archived_at is not null
        or company_record.id is null
        or company_record.status is distinct from 'active'::app.company_status
        or company_record.archived_at is not null then 'role_inactive'
      when brain_record.id is null
        or brain_record.current_version_id is null
        or brain_record.latest_approved_version_id
          is distinct from brain_record.current_version_id then 'role_brain_not_approved'
      when private.autonomous_sourcing_monthly_cap_reached(p_role_id)
        then 'monthly_cap_reached'
      when private.autonomous_sourcing_targets_exhausted(p_role_id)
        then 'targets_exhausted'
      when undecided_value > policy_record.pause_queue_undecided_max
        and not coalesce(queue_overridden, false) then 'queue_full'
      else null
    end;

    -- Low approval: the newest ended cycles since the switch, as many as the policy's
    -- low_approval_cycle_count (two by default), and above the cycle a Resume saw, were
    -- all low. Fewer cycles than that are never enough.
    if found_condition is null then
      low_override_number := case
        when settings_record.pause_override_reason = 'low_approval'
          then settings_record.pause_override_cycle_number
        else 0 end;
      select pg_catalog.count(*)::integer,
        (pg_catalog.count(*) filter (
          where private.autonomous_sourcing_cycle_is_low_approval(
            review.queued_count, review.decided_non_sample, review.approved_non_sample,
            policy_record.pause_low_approval_min_decisions,
            policy_record.pause_low_approval_max_percent)))::integer
      into low_total, low_count
      from (
        select cycle_row.id
        from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.role_id = p_role_id
          and cycle_row.status in ('completed', 'failed')
          and cycle_row.created_at >= settings_record.enabled_changed_at
          and cycle_row.cycle_number > low_override_number
        order by cycle_row.cycle_number desc
        limit policy_record.low_approval_cycle_count
      ) as newest
      cross join lateral private.autonomous_sourcing_cycle_review_counts(newest.id)
        as review;
      if low_total = policy_record.low_approval_cycle_count
        and low_count = policy_record.low_approval_cycle_count then
        found_condition := 'low_approval';
      end if;
    end if;

    if found_condition is not null then
      found_state := 'paused';
    else
      found_cleared := settings_record.pause_reason;
      if company_brain_record.id is null
        or company_brain_record.current_version_id is null then
        found_state := 'company_brain_missing';
      elsif not private.client_company_stage_known(role_record.company_id) then
        found_state := 'client_stage_unknown';
      elsif exists (
        select 1 from app.sourcing_runs as run_row
        where run_row.role_id = p_role_id
          and private.is_search_run_source(run_row.source)
          and run_row.status in (
            'queued'::app.run_status, 'running'::app.run_status,
            'evaluating'::app.run_status, 'partially_completed'::app.run_status)
      ) then
        found_state := 'waiting_for_sourcing_run';
      elsif ended_record.id is null then
        found_state := 'starting';
        found_trigger := 'switch_on';
      elsif not (ended_record.reject_sample_drawn_at is not null
          or ended_record.judged_count = 0)
        or not private.autonomous_sourcing_cycle_is_decided_enough(
          waiting_value, decided_value, policy_record.cycle_decided_percent) then
        found_state := 'waiting_for_decisions';
      elsif learning_active then
        found_state := 'waiting_for_learning';
      else
        found_state := 'starting';
        found_trigger := 'threshold';
      end if;
    end if;
  end if;

  return query select found_state, found_condition, found_cleared, found_trigger,
    ended_record.id, ended_record.cycle_number, waiting_value, decided_value,
    undecided_value, since_value, run_now;
end
$function$;

comment on function private.autonomous_sourcing_advance_state(uuid) is
  'PRO-649, PRO-659, PRO-672. What the engine would do for a Role now: not_enabled, paused with the first pause condition that holds, one of seven waits, or starting with the trigger a cycle would carry; the stored pause whose cause has gone; the newest ended cycle since the switch with its waiting and decided counts; the results waiting for a decision over all cycles; the decisions since the last cycle; and why Run next cycle now would be refused. A cycle or target list build in flight is waited for before any pause is read. The low approval pause counts the newest ended cycles, as many as low_approval_cycle_count of the current policy version says (two by default). A Role whose client has no recorded stage waits as client_stage_unknown after the Company Brain. The cron reads it under the Role''s locks and the Role page without them. Helper, granted to no runtime.';

revoke all privileges on function private.autonomous_sourcing_advance_state(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

-- ---------------------------------------------------------------------------
-- 7. Where the rule is applied: the bodies that change
-- ---------------------------------------------------------------------------

-- The doors a deployed build calls change name, never meaning: each door below that now returns a value an
-- older build cannot read is renamed to its new-build name, and the old name is a wrapper over it that reads
-- the new code as the nearest one the old build knows. A renamed door keeps its body, its owner and its grant.
alter function private.load_autonomous_sourcing_role(uuid, uuid, uuid)
  rename to load_autonomous_sourcing_role_v2;
alter function private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid)
  rename to request_autonomous_sourcing_cycle_v3;
alter function private.load_autonomous_sourcing_advance(uuid, uuid, uuid)
  rename to load_autonomous_sourcing_advance_v2;
alter function private.advance_autonomous_sourcing_role(uuid, uuid)
  rename to advance_autonomous_sourcing_role_v2;
alter function private.complete_autonomous_sourcing_target_list_build(uuid, uuid)
  rename to complete_autonomous_sourcing_target_list_build_v2;
alter function private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text)
  rename to fail_autonomous_sourcing_target_list_build_v2;
alter function private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid)
  rename to load_autonomous_sourcing_target_list_build_v2;

-- Each marker is the latest body's own text and must appear exactly once; a body that differs refuses the
-- migration instead of silently skipping an enforcement point.
do $patch$
declare
  patches text[][] := array[
    -- A Role cannot run a cycle while the client's own stage is unknown, and a held company with something
    -- left to look up is work a cycle can still do.
    array[
      'private.autonomous_sourcing_cycle_blocker(uuid)',
      $old$    return 'company_brain_missing';
  end if;$old$,
      $new$    return 'company_brain_missing';
  end if;
  if not private.client_company_stage_known(role_record.company_id) then
    return 'client_stage_unknown';
  end if;$new$
    ],
    array[
      'private.autonomous_sourcing_cycle_blocker(uuid)',
      $old$  ) and not exists (
    select 1 from private.autonomous_sourcing_market_candidates(
      p_role_id, policy_record.id)
  ) then
    return 'no_target_companies';$old$,
      $new$  ) and not private.autonomous_sourcing_targets_awaiting_stage(p_role_id)
  and not exists (
    select 1 from private.autonomous_sourcing_market_candidates(
      p_role_id, policy_record.id)
  ) then
    return 'no_target_companies';$new$
    ],
    array[
      'private.autonomous_sourcing_targets_exhausted(uuid)',
      $old$  ) or exists (
    select 1 from private.autonomous_sourcing_market_candidates($old$,
      $new$  ) or private.autonomous_sourcing_targets_awaiting_stage(p_role_id)
  or exists (
    select 1 from private.autonomous_sourcing_market_candidates($new$
    ],
    array[
      'private.advance_autonomous_sourcing_role_v2(uuid,uuid)',
      $old$      when 'sourcing_search_active' then 'waiting_for_sourcing_run'
      else 'company_brain_missing' end,$old$,
      $new$      when 'sourcing_search_active' then 'waiting_for_sourcing_run'
      when 'client_stage_unknown' then 'client_stage_unknown'
      else 'company_brain_missing' end,$new$
    ],
    -- The stage rule runs before the plan, so a company stronger than the client is never planned, and
    -- after a build merge, so the Companies tab says why a recommendation was left out.
    array[
      'private.claim_autonomous_sourcing_persona_stage(uuid)',
      $old$    perform private.apply_autonomous_sourcing_company_approval(cycle_record.id);$old$,
      $new$    perform private.apply_autonomous_sourcing_company_stage(cycle_record.role_id);
    perform private.apply_autonomous_sourcing_company_approval(cycle_record.id);$new$
    ],
    array[
      'private.merge_autonomous_sourcing_target_list_build(uuid)',
      $old$        and proposal_row.merge_outcome is not null));$old$,
      $new$        and proposal_row.merge_outcome is not null));

  -- The facts the confirmations kept are in place, so the rule can say at once which recommendations the
  -- client outgrows.
  perform private.apply_autonomous_sourcing_company_stage(build_record.role_id);$new$
    ],
    -- A pin puts a company back from any reason the engine left it out for.
    array[
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$    was_requeued := p_pinned and target_record.status = 'dropped'
      and target_record.status_reason is not distinct from 'low_approval';$old$,
      $new$    was_requeued := p_pinned and target_record.status = 'dropped'
      and coalesce(target_record.status_reason in (
        'low_approval', 'too_strong_rejects', 'above_client',
        'above_client_growth_unknown', 'above_client_by_funding', 'stage_unknown'), false);$new$
    ],
    -- A company the Members keep rejecting as too strong leaves the list through the drop step that low
    -- approval uses, and returns when a pin or a changed mind ends the cluster.
    array[
      'private.apply_autonomous_sourcing_company_approval(uuid)',
      $old$  return dropped_count;$old$,
      $new$  for changed in
    select target_row.id as target_id
    from app.autonomous_sourcing_target_companies as target_row
    left join private.autonomous_sourcing_company_too_strong_clusters(
      cycle_record.role_id, policy_record.persona_rewrite_min_rejects::integer,
      policy_record.persona_rewrite_share_percent::integer) as cluster_row
      on cluster_row.target_company_id = target_row.id
    where target_row.role_id = cycle_record.role_id
      and target_row.status = 'dropped'
      and target_row.status_reason = 'too_strong_rejects'
      and not target_row.excluded
      and (target_row.pinned or cluster_row.target_company_id is null)
    order by target_row.id
    for update of target_row
  loop
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'queued',
      status_reason = null,
      lock_version = target_row.lock_version + 1,
      updated_at = changed_time
    where target_row.id = changed.target_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.target_requeued', 'autonomous_sourcing_target_company',
      changed.target_id, 'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'roleId', cycle_record.role_id,
        'cycleId', cycle_record.id,
        'targetCompanyId', changed.target_id,
        'reason', 'too_strong_rejects',
        'policyVersionId', policy_record.id),
      changed_time);
  end loop;

  for changed in
    select target_row.id as target_id, cluster_row.reject_count, cluster_row.total_rejects
    from app.autonomous_sourcing_target_companies as target_row
    join private.autonomous_sourcing_company_too_strong_clusters(
      cycle_record.role_id, policy_record.persona_rewrite_min_rejects::integer,
      policy_record.persona_rewrite_share_percent::integer) as cluster_row
      on cluster_row.target_company_id = target_row.id
    where target_row.role_id = cycle_record.role_id
      and target_row.status = 'queued'
      and not target_row.excluded
      and not target_row.pinned
      and not private.autonomous_sourcing_target_is_excluded(
        cycle_record.role_id, target_row.id)
    order by target_row.id
    for update of target_row
  loop
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'dropped',
      status_reason = 'too_strong_rejects',
      lock_version = target_row.lock_version + 1,
      updated_at = changed_time
    where target_row.id = changed.target_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.target_dropped', 'autonomous_sourcing_target_company',
      changed.target_id, 'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'roleId', cycle_record.role_id,
        'cycleId', cycle_record.id,
        'targetCompanyId', changed.target_id,
        'reason', 'too_strong_rejects',
        'rejectCount', changed.reject_count,
        'ofRejects', changed.total_rejects,
        'policyVersionId', policy_record.id),
      changed_time);
    dropped_count := dropped_count + 1;
  end loop;
  return dropped_count;$new$
    ],
    -- A person whose current employer is above the client is not judged, not listed and not approvable,
    -- and a person whose employer has not been looked up yet waits for the cycle that looks it up.
    array[
      'private.plan_autonomous_sourcing_judgement_batches(uuid,integer,integer)',
      $old$          where ruled.target_company_id = result_row.target_company_id)
      order by (result_row.first_cycle_id = cycle_record.id) desc,$old$,
      $new$          where ruled.target_company_id = result_row.target_company_id)
        and private.autonomous_sourcing_employer_state(
          cycle_record.role_id, snapshot_row.profile_json) = 'clear'
      order by (result_row.first_cycle_id = cycle_record.id) desc,$new$
    ],
    array[
      'private.autonomous_sourcing_waiting_results(uuid,uuid)',
      $old$      where ruled.target_company_id = result_row.target_company_id)
    and private.find_person_suppression(role_row.company_id, result_row.person_id) is null$old$,
      $new$      where ruled.target_company_id = result_row.target_company_id)
    and private.autonomous_sourcing_employer_state(
      p_role_id, snapshot_row.profile_json) <> 'above'
    and private.find_person_suppression(role_row.company_id, result_row.person_id) is null$new$
    ],
    array[
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)',
      $old$        where ruled.target_company_id = result_row.target_company_id)
  ),$old$,
      $new$        where ruled.target_company_id = result_row.target_company_id)
      and private.autonomous_sourcing_employer_state(
        p_role_id, snapshot_row.profile_json) <> 'above'
  ),$new$
    ],
    array[
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)',
      $old$        and not private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_row.target_company_id)
        and private.find_person_suppression($old$,
      $new$        and not private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_row.target_company_id)
        and private.autonomous_sourcing_result_employer_state(
          p_role_id, result_row.id) <> 'above'
        and private.find_person_suppression($new$
    ],
    array[
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)',
      $old$        where ruled.target_company_id = result_row.target_company_id)
  ),$old$,
      $new$        where ruled.target_company_id = result_row.target_company_id)
      and private.autonomous_sourcing_employer_state(
        p_role_id, snapshot_row.profile_json) <> 'above'
  ),$new$
    ],
    array[
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)',
      $old$        and not private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_row.target_company_id)
        and private.find_person_suppression($old$,
      $new$        and not private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_row.target_company_id)
        and private.autonomous_sourcing_result_employer_state(
          p_role_id, result_row.id) <> 'above'
        and private.find_person_suppression($new$
    ],
    array[
      'private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)',
      $old$    or private.autonomous_sourcing_target_is_excluded(
      p_role_id, result_record.target_company_id) then
    delete from app.contact_safety_subjects$old$,
      $new$    or private.autonomous_sourcing_target_is_excluded(
      p_role_id, result_record.target_company_id)
    or private.autonomous_sourcing_result_employer_state(
      p_role_id, result_record.id) = 'above' then
    delete from app.contact_safety_subjects$new$
    ],
    array[
      'private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)',
      $old$    or private.autonomous_sourcing_target_is_excluded(
      p_role_id, result_record.target_company_id) then
    return query select 'not_reviewable'::text, null::timestamptz;$old$,
      $new$    or private.autonomous_sourcing_target_is_excluded(
      p_role_id, result_record.target_company_id)
    or private.autonomous_sourcing_result_employer_state(
      p_role_id, result_record.id) = 'above' then
    return query select 'not_reviewable'::text, null::timestamptz;$new$
    ],
    array[
      'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)',
      $old$      or not private.autonomous_sourcing_target_is_excluded(
        p_role_id, result_row.target_company_id));$old$,
      $new$      or (not private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_row.target_company_id)
        and private.autonomous_sourcing_result_employer_state(
          p_role_id, result_row.id) <> 'above'));$new$
    ],
    -- A stage lookup is a paid call of the cycle: it holds its reserve against the caps while it is in
    -- flight, is settled as interrupted by a lapsed lease, and keeps the cycle from releasing or ending.
    array[
      'private.autonomous_sourcing_role_inflight_micro_usd(uuid)',
      $old$    + coalesce((
      select pg_catalog.sum(private.autonomous_sourcing_search_reserve_micro_usd($old$,
      $new$    + coalesce((
      select pg_catalog.sum(stage_row.reserved_micro_usd)
      from app.autonomous_sourcing_stage_lookups as stage_row
      where stage_row.role_id = p_role_id and stage_row.status = 'dispatching'), 0)
    + coalesce((
      select pg_catalog.sum(private.autonomous_sourcing_search_reserve_micro_usd($new$
    ],
    array[
      'private.autonomous_sourcing_cycle_spend(uuid)',
      $old$    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = p_cycle_id
  ) as lookups$old$,
      $new$    from (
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
  ) as lookups$new$
    ],
    array[
      'private.autonomous_sourcing_cycle_spend(uuid)',
      $old$      + (select pg_catalog.count(*) from app.autonomous_sourcing_searches as search_row
        where search_row.cycle_id = p_cycle_id and search_row.status = 'dispatched')$old$,
      $new$      + (select pg_catalog.count(*) from app.autonomous_sourcing_stage_lookups as stage_row
        where stage_row.cycle_id = p_cycle_id and stage_row.status = 'dispatching')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_searches as search_row
        where search_row.cycle_id = p_cycle_id and search_row.status = 'dispatched')$new$
    ],
    array[
      'private.interrupt_autonomous_sourcing_lookups(uuid)',
      $old$  return interrupted_count;$old$,
      $new$  perform private.interrupt_autonomous_sourcing_stage_lookups(p_cycle_id);
  return interrupted_count;$new$
    ],
    array[
      'private.release_autonomous_sourcing_cycle(uuid,uuid)',
      $old$  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists ($old$,
      $new$  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists (
    select 1 from app.autonomous_sourcing_stage_lookups as stage_row
    where stage_row.cycle_id = cycle_record.id and stage_row.status = 'dispatching'
  ) or exists ($new$
    ],
    array[
      'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)',
      $old$  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists ($old$,
      $new$  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists (
    select 1 from app.autonomous_sourcing_stage_lookups as stage_row
    where stage_row.cycle_id = cycle_record.id and stage_row.status = 'dispatching'
  ) or exists ($new$
    ],
    -- A deployed web build reads the reasons a company is dropped for from a closed list. The first and the
    -- second target list door and the Role read leave the engine's new reasons out, as the first already
    -- leaves out low_approval.
    array[
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)',
      $old$          'statusReason', nullif(scoped.status_reason, 'low_approval'),$old$,
      $new$          'statusReason', case when scoped.status_reason in (
            'low_approval', 'too_strong_rejects', 'above_client',
            'above_client_growth_unknown', 'above_client_by_funding', 'stage_unknown')
            then null else scoped.status_reason end,$new$
    ],
    array[
      'private.load_autonomous_sourcing_target_list_v2(uuid,uuid,uuid)',
      $old$          'statusReason', target_row.status_reason,$old$,
      $new$          'statusReason', case when target_row.status_reason in (
            'too_strong_rejects', 'above_client', 'above_client_growth_unknown',
            'above_client_by_funding', 'stage_unknown')
            then null else target_row.status_reason end,$new$
    ],
    array[
      'private.load_autonomous_sourcing_role_v2(uuid,uuid,uuid)',
      $old$      'statusReason', nullif(listed.status_reason, 'low_approval'),$old$,
      $new$      'statusReason', case when listed.status_reason in (
        'low_approval', 'too_strong_rejects', 'above_client',
        'above_client_growth_unknown', 'above_client_by_funding', 'stage_unknown')
        then null else listed.status_reason end,$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
  current_signature text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    if current_signature is distinct from patches[patch_index][1] then
      current_signature := patches[patch_index][1];
      select pg_catalog.pg_get_functiondef(
        current_signature::pg_catalog.regprocedure
      ) into strict definition;
    end if;
    marker := patches[patch_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    definition := pg_catalog.replace(definition, marker, patches[patch_index][3]);
    if patch_index = pg_catalog.array_length(patches, 1)
      or patches[patch_index + 1][1] is distinct from current_signature then
      execute definition;
    end if;
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 8. The old names: wrappers that read the new codes as the nearest code a deployed build knows
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_role(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (
  outcome text, role_json jsonb, cycle_json jsonb, spend_json jsonb, targets_json jsonb,
  targets_truncated boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    case when loaded.role_json ->> 'startBlocker' = 'client_stage_unknown'
      then loaded.role_json || pg_catalog.jsonb_build_object(
        'startBlocker', 'company_brain_missing')
      else loaded.role_json end,
    loaded.cycle_json, loaded.spend_json, loaded.targets_json, loaded.targets_truncated
  from private.load_autonomous_sourcing_role_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

create function private.request_autonomous_sourcing_cycle_v2(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_idempotency_key uuid,
  p_correlation_id uuid)
returns table (
  outcome text, cycle_id uuid, cycle_number integer, outbox_event_id uuid,
  was_replayed boolean, decisions_since_cycle integer, decision_batch_min integer)
language sql
volatile
security definer
set search_path = ''
as $function$
  select case when requested.outcome = 'client_stage_unknown'
      then 'company_brain_missing' else requested.outcome end,
    requested.cycle_id, requested.cycle_number, requested.outbox_event_id,
    requested.was_replayed, requested.decisions_since_cycle, requested.decision_batch_min
  from private.request_autonomous_sourcing_cycle_v3(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_idempotency_key,
    p_correlation_id) as requested;
$function$;

create function private.load_autonomous_sourcing_advance(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, advance_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    case when loaded.advance_json ->> 'state' = 'client_stage_unknown'
        or loaded.advance_json ->> 'runNowBlocker' = 'client_stage_unknown'
      then loaded.advance_json || pg_catalog.jsonb_build_object(
        'state', case when loaded.advance_json ->> 'state' = 'client_stage_unknown'
          then 'company_brain_missing' else loaded.advance_json ->> 'state' end,
        'runNowBlocker', case when loaded.advance_json ->> 'runNowBlocker' = 'client_stage_unknown'
          then 'company_brain_missing' else loaded.advance_json ->> 'runNowBlocker' end)
      else loaded.advance_json end
  from private.load_autonomous_sourcing_advance_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

create function private.advance_autonomous_sourcing_role(p_role_id uuid, p_correlation_id uuid)
returns table (
  outcome text, state text, cleared_reason text, cycle_id uuid, outbox_event_id uuid)
language sql
volatile
security definer
set search_path = ''
as $function$
  select advanced.outcome,
    case when advanced.state = 'client_stage_unknown'
      then 'company_brain_missing' else advanced.state end,
    advanced.cleared_reason, advanced.cycle_id, advanced.outbox_event_id
  from private.advance_autonomous_sourcing_role_v2(p_role_id, p_correlation_id) as advanced;
$function$;

create function private.complete_autonomous_sourcing_target_list_build(
  p_build_id uuid, p_claim_token uuid)
returns table (
  outcome text, cycle_start_outcome text, added_count integer, merged_count integer,
  not_confirmed_count integer, not_checked_count integer)
language sql
volatile
security definer
set search_path = ''
as $function$
  select completed.outcome,
    case when completed.cycle_start_outcome = 'client_stage_unknown'
      then 'company_brain_missing' else completed.cycle_start_outcome end,
    completed.added_count, completed.merged_count, completed.not_confirmed_count,
    completed.not_checked_count
  from private.complete_autonomous_sourcing_target_list_build_v2(
    p_build_id, p_claim_token) as completed;
$function$;

create function private.fail_autonomous_sourcing_target_list_build(
  p_build_id uuid, p_claim_token uuid, p_error_code text)
returns table (outcome text, cycle_start_outcome text)
language sql
volatile
security definer
set search_path = ''
as $function$
  select failed.outcome,
    case when failed.cycle_start_outcome = 'client_stage_unknown'
      then 'company_brain_missing' else failed.cycle_start_outcome end
  from private.fail_autonomous_sourcing_target_list_build_v2(
    p_build_id, p_claim_token, p_error_code) as failed;
$function$;

create function private.load_autonomous_sourcing_target_list_build(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, build_json jsonb, refresh_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    case when loaded.build_json ->> 'cycleStartOutcome' = 'client_stage_unknown'
      then loaded.build_json || pg_catalog.jsonb_build_object(
        'cycleStartOutcome', 'company_brain_missing')
      else loaded.build_json end,
    loaded.refresh_json
  from private.load_autonomous_sourcing_target_list_build_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

-- The doors that hand a deployed build the quick picks of decisions. A build from before this change reads
-- an unknown pick as a corrupt answer, and a rejection that carried only company_too_strong would then have
-- no pick and no note, which its readers refuse too. Each door is renamed to its new-build name, and the old
-- name maps company_too_strong to wrong_company_type, the nearest pick the old build knows, once per person.
create function private.autonomous_sourcing_pick_codes_for_deployed_build(p_picks jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(first_pick.code order by first_pick.position), '[]'::jsonb)
  from (
    select mapped.code, pg_catalog.min(mapped.position) as position
    from (
      select case when pick.code = 'company_too_strong' then 'wrong_company_type'
        else pick.code end as code, pick.position
      from pg_catalog.jsonb_array_elements_text(p_picks) with ordinality as pick(code, position)
    ) as mapped
    group by mapped.code
  ) as first_pick;
$function$;

create function private.autonomous_sourcing_document_for_deployed_build(p_document jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
begin
  case pg_catalog.jsonb_typeof(p_document)
    when 'object' then
      return coalesce((
        select pg_catalog.jsonb_object_agg(entry.key,
          case when entry.key = 'quickPicks'
              and pg_catalog.jsonb_typeof(entry.value) = 'array'
            then private.autonomous_sourcing_pick_codes_for_deployed_build(entry.value)
            else private.autonomous_sourcing_document_for_deployed_build(entry.value) end)
        from pg_catalog.jsonb_each(p_document) as entry), '{}'::jsonb);
    when 'array' then
      return coalesce((
        select pg_catalog.jsonb_agg(
          private.autonomous_sourcing_document_for_deployed_build(element.value)
          order by element.position)
        from pg_catalog.jsonb_array_elements(p_document)
          with ordinality as element(value, position)), '[]'::jsonb);
    else
      return p_document;
  end case;
end
$function$;

alter function private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid)
  rename to begin_autonomous_sourcing_judgement_batch_v3;
alter function private.begin_autonomous_sourcing_learning_attempt(uuid, uuid)
  rename to begin_autonomous_sourcing_learning_attempt_v2;
alter function private.load_autonomous_sourcing_learnings(uuid, uuid, uuid)
  rename to load_autonomous_sourcing_learnings_v2;
alter function private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid)
  rename to load_autonomous_sourcing_review_queue_v3;
alter function private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid)
  rename to load_autonomous_sourcing_role_brain_suggestions_v2;

create function private.begin_autonomous_sourcing_judgement_batch_v2(
  p_cycle_id uuid, p_claim_token uuid, p_batch_id uuid)
returns table (
  outcome text, batch_claim_token uuid, ai_run_id uuid, attempt_number integer,
  prompt_version_id uuid, model text, prompt_template text, output_schema_json jsonb,
  reasoning_effort text, projection_version integer, role_brain_json jsonb, rows_json jsonb,
  learnings_version_id uuid, learnings_json jsonb, examples_json jsonb)
language sql
volatile
security definer
set search_path = ''
as $function$
  select begun.outcome, begun.batch_claim_token, begun.ai_run_id, begun.attempt_number,
    begun.prompt_version_id, begun.model, begun.prompt_template, begun.output_schema_json,
    begun.reasoning_effort, begun.projection_version, begun.role_brain_json, begun.rows_json,
    begun.learnings_version_id, begun.learnings_json,
    private.autonomous_sourcing_document_for_deployed_build(begun.examples_json)
  from private.begin_autonomous_sourcing_judgement_batch_v3(
    p_cycle_id, p_claim_token, p_batch_id) as begun;
$function$;

create function private.begin_autonomous_sourcing_learning_attempt(
  p_run_id uuid, p_claim_token uuid)
returns table (
  outcome text, ai_run_id uuid, attempt_number integer, prompt_version_id uuid, model text,
  prompt_template text, output_schema_json jsonb, reasoning_effort text, context_json jsonb)
language sql
volatile
security definer
set search_path = ''
as $function$
  select begun.outcome, begun.ai_run_id, begun.attempt_number, begun.prompt_version_id,
    begun.model, begun.prompt_template, begun.output_schema_json, begun.reasoning_effort,
    private.autonomous_sourcing_document_for_deployed_build(begun.context_json)
  from private.begin_autonomous_sourcing_learning_attempt_v2(p_run_id, p_claim_token) as begun;
$function$;

create function private.load_autonomous_sourcing_learnings(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, learnings_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    private.autonomous_sourcing_document_for_deployed_build(loaded.learnings_json)
  from private.load_autonomous_sourcing_learnings_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

create function private.load_autonomous_sourcing_review_queue_v2(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, summary_json jsonb, cards_json jsonb, decided_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome, loaded.summary_json, loaded.cards_json,
    private.autonomous_sourcing_document_for_deployed_build(loaded.decided_json)
  from private.load_autonomous_sourcing_review_queue_v3(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

create function private.load_autonomous_sourcing_role_brain_suggestions(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, suggestions_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    private.autonomous_sourcing_document_for_deployed_build(loaded.suggestions_json)
  from private.load_autonomous_sourcing_role_brain_suggestions_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments, grants and the post-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_pick_codes_for_deployed_build(jsonb) is
  'PRO-672. A list of quick picks as a deployed build reads it: company_too_strong becomes wrong_company_type, once, in the place of the first of the two. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_document_for_deployed_build(jsonb) is
  'PRO-672. A JSON document as a deployed build reads it: every quickPicks list of the document, at any depth, mapped by private.autonomous_sourcing_pick_codes_for_deployed_build. Helper, granted to no runtime.';
comment on function private.begin_autonomous_sourcing_judgement_batch_v3(uuid, uuid, uuid) is
  'PRO-672. The judgement batch door as the new build reads it, with every quick pick as stored, company_too_strong included. The old name maps it for a deployed build. Worker only.';
comment on function private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid) is
  'PRO-672. The judgement batch door as a deployed build reads it: the third door with company_too_strong read as wrong_company_type. Worker only.';
comment on function private.begin_autonomous_sourcing_learning_attempt_v2(uuid, uuid) is
  'PRO-672. The learning attempt door as the new build reads it, with every quick pick as stored. The old name maps company_too_strong for a deployed build. Worker only.';
comment on function private.begin_autonomous_sourcing_learning_attempt(uuid, uuid) is
  'PRO-672. The learning attempt door as a deployed build reads it: the second door with company_too_strong read as wrong_company_type. Worker only.';
comment on function private.load_autonomous_sourcing_learnings_v2(uuid, uuid, uuid) is
  'PRO-672. The Learnings read as the new build reads it, with every quick pick as stored. The old name maps company_too_strong for a deployed build. Web only.';
comment on function private.load_autonomous_sourcing_learnings(uuid, uuid, uuid) is
  'PRO-672. The Learnings read as a deployed build reads it: the second door with company_too_strong read as wrong_company_type. Web only.';
comment on function private.load_autonomous_sourcing_review_queue_v3(uuid, uuid, uuid) is
  'PRO-672. The review queue read as the new build reads it, with every quick pick as stored. The old name maps company_too_strong for a deployed build. Web only.';
comment on function private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid) is
  'PRO-672. The review queue read as a deployed build reads it: the third door with company_too_strong read as wrong_company_type. Web only.';
comment on function private.load_autonomous_sourcing_role_brain_suggestions_v2(uuid, uuid, uuid) is
  'PRO-672. The Role Brain suggestions read as the new build reads it, with every quick pick as stored. The old name maps company_too_strong for a deployed build. Web only.';
comment on function private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid) is
  'PRO-672. The Role Brain suggestions read as a deployed build reads it: the second door with company_too_strong read as wrong_company_type. Web only.';
comment on function private.autonomous_sourcing_stage_round_rank(text) is
  'PRO-672. The place of a funding round in the order the stage rule compares, pre_seed first, or null for a round with no place. The twin of autonomousSourcingStageRoundRank in the domain package. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_stage_verdict(
  integer, integer, text, bigint, integer, integer, text, bigint) is
  'PRO-672. below, above_client, above_client_growth_unknown, above_client_by_funding or stage_unknown for a target company against the client, from the client''s headcount, growth in basis points, round and total funding and then the target''s. Larger and growing at least as fast is above; larger with either growth unknown is above; round and funding decide only when a headcount is missing; nothing to compare is stage_unknown. The SQL twin of autonomousSourcingStageVerdict in the domain package; company-stage.vectors.json is executed by both. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_stage_needs_growth(integer, integer, integer, integer) is
  'PRO-672. Whether a company''s growth is worth a paid read: both headcounts are known, the company is the larger, the client''s growth is known and the company''s is not. The twin of autonomousSourcingStageNeedsGrowth. Helper, granted to no runtime.';
comment on function private.client_company_stage_known(uuid) is
  'PRO-672. Whether a Company''s own stage is known, which a cycle of any of its Roles needs: a headcount or, with none, a round or a total funding. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_target_stage_verdicts(uuid) is
  'PRO-672. The stage rule''s verdict on every identified target company of a Role, with whether its facts are known and whether a growth read would change the verdict. Nothing for a Role whose client stage is not known. Reads stage rows without a lock. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_profile_current_employer(jsonb) is
  'PRO-672. The Exa company id and the name of the current employer of a stored profile, chosen as selectCurrentExaEntry chooses it in the application: the entry that started latest, ties to the first listed, an entry with no start date only when no other has one. Nothing for a profile with no current employment or an employer with no id. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_employer_state(uuid, jsonb) is
  'PRO-672. clear, above or wait for the company a stored profile''s person works at now, against the Role''s client. A pin on that company, an employer with no company id, one no lookup returned and a company that is not above the client are clear; a company above the client is above; one not looked up yet, or whose growth would change the verdict and has not been read, and any employer of a Role whose client stage is not known are wait. The surfacing doors leave out above and the judgement plan takes only clear. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_result_employer_state(uuid, uuid) is
  'PRO-672. private.autonomous_sourcing_employer_state for a stored result, read from its profile snapshot; clear for a result with no readable profile. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_targets_awaiting_stage(uuid) is
  'PRO-672. Whether a Role has a target company the stage rule holds that a lookup can still change: one of the candidates for the Role Brain version a new cycle pins. A settled miss, a company given up on after three failed lookups and a company of an older Role Brain version do not count. Read by the start gate and by the exhausted check, so a cycle that would do a lookup is not refused and one that would do none ends the Role''s targets as exhausted. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_stage_target_candidates(uuid, uuid) is
  'PRO-672. The identified target companies of a Role a stage lookup can still change for one Role Brain version, with the kind of lookup and the text it sends, in the list''s order. Read by the persona plan''s lookups and by the cycle gate. Helper, granted to no runtime.';
comment on function private.apply_autonomous_sourcing_company_stage(uuid) is
  'PRO-672. Applies the stage rule to a Role''s target companies: a dropped company whose reading changed goes back to the queue or takes the new reason, a queued company the rule leaves out is dropped with its reason, one audit row each, and a pinned company is never dropped and is queued again from any stage reason. Holds every company that is not pinned while the Role''s client stage is not known, so nothing is planned or searched. Called by the persona plan and by the build merge under the locks they hold. Returns how many companies it dropped. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_company_too_strong(integer, integer, integer, integer, boolean) is
  'PRO-672. Whether a company''s current non-sample rejects say it is too strong: at least the minimum of them, company_too_strong on at least the share, in whole percent, and the company not pinned. The SQL twin of isAutonomousSourcingCompanyTooStrong; reason-clusters.vectors.json is executed by both. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_company_too_strong_clusters(uuid, integer, integer) is
  'PRO-672. The target companies whose current non-sample rejects carry company_too_strong on at least the given share, in whole percent, of at least the given minimum of rejects, with the counts. A reject counts for the pick only when the person''s current employer is the searched company. The SQL twin of isAutonomousSourcingCompanyTooStrong; reason-clusters.vectors.json is executed by both. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_stage_pending(uuid) is
  'PRO-672. What a cycle still has to look up, in order: the target companies it will plan that have no facts or need their growth read, and the employers of the results it will judge that the rule waits on, each with the name to send. A company with a lookup of the same kind already written in the cycle is left out. Helper, granted to no runtime.';
comment on function private.interrupt_autonomous_sourcing_stage_lookups(uuid) is
  'PRO-672. Settles a cycle''s dispatching stage lookups as interrupted at their reserve and charges the cycle, called by the helper that interrupts the cycle''s company lookups. Helper, granted to no runtime.';
comment on function private.claim_autonomous_sourcing_stage_lookups(uuid, text) is
  'PRO-672. Worker claim of one cycle''s job run with a 660 second lease for one group of stage lookups, targets or employers. A live lease returns busy with its expiry; a finished cycle or job returns stale. A lapsed lease first settles the previous claimant''s dispatching calls as interrupted. Returns the companies still to look up, each with its kind, Exa company id, name and domain, and nothing once the stage the group feeds has planned. Outcomes: claimed, busy, stale, not_found. Worker only.';
comment on function private.begin_autonomous_sourcing_stage_lookup(uuid, uuid, text, text) is
  'PRO-672. Worker door between the claim and one paid lookup of a cycle. It checks the claim and lease, that the company is still pending, the switch, the Role and both caps with every in-flight call held at its reserve, and writes the dispatching row that fences the call. Outcomes: admitted, already_resolved, stale, not_found, not_enabled, role_inactive, cycle_cap_reached, monthly_cap_reached, invalid_request. Worker only.';
comment on function private.begin_client_company_stage_lookup(uuid, text) is
  'PRO-672. Worker door before one paid lookup of the client Company, made by the Company Brain job that just ran: one lookup of each kind for a job. Nothing is looked up for a Member''s own figures, a growth read needs the capture''s headcount, and a call a crash left dispatching for fifteen minutes is settled as interrupted first. Outcomes: admitted, already_dispatched, member_entered, not_needed, company_inactive, not_found, invalid_request. Worker only.';
comment on function private.admit_autonomous_sourcing_stage_crust_call(uuid, text) is
  'PRO-672. Worker door that admits one Crustdata call of a dispatching growth lookup at the account''s pacing, the identify at 30 a minute and the search by id at 15. Outcomes: admitted, waiting with the time, not_dispatching, not_found, invalid_request. Worker only.';
comment on function private.record_autonomous_sourcing_stage_facts(text, integer, bigint, text, date) is
  'PRO-672. Worker door that keeps what a confirmation answer says about a company some Role lists, so the lookup the company passes is not paid for twice. A newer reading replaces an older one and the growth already read is kept. Outcomes: recorded, not_found, invalid_request. Worker only.';
comment on function private.record_autonomous_sourcing_stage_lookup(
  uuid, text, text, integer, bigint, text, date, integer, bigint, bigint, boolean, text) is
  'PRO-672. Worker door that settles one stage lookup and keeps what it read. Not fenced by the claim, because the provider was paid either way: an interrupted lookup keeps its reserve and takes a cost the provider reported late. A cycle''s lookup writes the company''s facts or growth and charges the cycle; the client''s capture writes the client row unless a Member''s figures are there. Outcomes: recorded, unchanged, late_cost_recorded, not_found, invalid_request. Worker only.';
comment on function private.load_client_company_stage(uuid, uuid, uuid) is
  'PRO-672. Web read of a Company''s stage for its page: the figures with their source and the lock version, null when none is known, and the status of the newest capture. Outcomes: loaded, actor_forbidden, company_not_found. Active-Member-pair checked, writes nothing. Web only.';
comment on function private.set_client_company_stage(
  uuid, uuid, uuid, bigint, uuid, uuid, integer, integer, text, bigint) is
  'PRO-672. Web door for a Member to enter a Company''s own stage. It needs a headcount or, with none, a round or a total funding, replaces every figure, marks the source as the Member, and a capture never overwrites it. Lock version 0 means there is no row. Idempotent for 24 hours. Outcomes: saved, replayed, actor_forbidden, invalid_request, company_not_found, state_conflict, idempotency_conflict. Active-Member-pair checked. Web only.';
comment on function private.load_autonomous_sourcing_target_list_v3(uuid, uuid, uuid) is
  'PRO-672. The Companies tab read: the second door''s list with every company''s real status reason, including the stage reasons and too_strong_rejects, each company''s known size and funding, the client''s name and stage. Outcomes: loaded, actor_forbidden, role_not_found. Writes nothing. Web only.';
comment on function private.load_autonomous_sourcing_role_v2(uuid, uuid, uuid) is
  'PRO-632, PRO-672. The Role read with the start blocker as it is, including client_stage_unknown. The first door reads that code as company_brain_missing for a build that does not know it. Web only.';
comment on function private.load_autonomous_sourcing_role(uuid, uuid, uuid) is
  'PRO-632, PRO-672. The Role read as a deployed build reads it: the second door with client_stage_unknown read as company_brain_missing. Web only.';
comment on function private.request_autonomous_sourcing_cycle_v3(uuid, uuid, uuid, uuid, uuid) is
  'PRO-653, PRO-672. The request door with the refusal as it is, including client_stage_unknown. The second door reads that code as company_brain_missing for a build that does not know it. Web only.';
comment on function private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid) is
  'PRO-653, PRO-672. The request door as a deployed build reads it: the third door with client_stage_unknown read as company_brain_missing. Web only.';
comment on function private.load_autonomous_sourcing_advance_v2(uuid, uuid, uuid) is
  'PRO-650, PRO-672. The engine''s state read for the Role page with the wait state and the run-now blocker as they are, including client_stage_unknown. Web only.';
comment on function private.load_autonomous_sourcing_advance(uuid, uuid, uuid) is
  'PRO-650, PRO-672. The state read as a deployed build reads it: the second door with client_stage_unknown read as company_brain_missing. Web only.';
comment on function private.advance_autonomous_sourcing_role_v2(uuid, uuid) is
  'PRO-650, PRO-672. One visit of the cron to one Role with the wait state as it is, including client_stage_unknown. Worker only.';
comment on function private.advance_autonomous_sourcing_role(uuid, uuid) is
  'PRO-650, PRO-672. One visit as a deployed worker reads it: the second door with client_stage_unknown read as company_brain_missing. Worker only.';
comment on function private.complete_autonomous_sourcing_target_list_build_v2(uuid, uuid) is
  'PRO-644, PRO-672. Ends a build as completed with the outcome of the first cycle start as it is, including client_stage_unknown. Worker only.';
comment on function private.complete_autonomous_sourcing_target_list_build(uuid, uuid) is
  'PRO-644, PRO-672. Ends a build as a deployed worker reads it: the second door with client_stage_unknown read as company_brain_missing. Worker only.';
comment on function private.fail_autonomous_sourcing_target_list_build_v2(uuid, uuid, text) is
  'PRO-644, PRO-672. Ends a build as failed with the outcome of the first cycle start as it is, including client_stage_unknown. Worker only.';
comment on function private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text) is
  'PRO-644, PRO-672. Fails a build as a deployed worker reads it: the second door with client_stage_unknown read as company_brain_missing. Worker only.';
comment on function private.load_autonomous_sourcing_target_list_build_v2(uuid, uuid, uuid) is
  'PRO-644, PRO-672. The latest build of a Role with the outcome of its cycle start as it is, including client_stage_unknown. Web only.';
comment on function private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid) is
  'PRO-644, PRO-672. The latest build as a deployed build reads it: the second door with client_stage_unknown read as company_brain_missing. Web only.';

comment on column app.client_company_stages.lock_version is
  'Starts at 1 when the row is written and moves with every change, so a lock version of 0 means a Company has no row. The Member door compares it.';

-- Helpers get no grant. Every door is revoked from every role and granted to the one runtime that calls it.
revoke all privileges on function
  private.autonomous_sourcing_stage_round_rank(text),
  private.autonomous_sourcing_stage_verdict(
    integer, integer, text, bigint, integer, integer, text, bigint),
  private.autonomous_sourcing_stage_needs_growth(integer, integer, integer, integer),
  private.client_company_stage_known(uuid),
  private.autonomous_sourcing_target_stage_verdicts(uuid),
  private.autonomous_sourcing_profile_current_employer(jsonb),
  private.autonomous_sourcing_employer_state(uuid, jsonb),
  private.autonomous_sourcing_result_employer_state(uuid, uuid),
  private.autonomous_sourcing_targets_awaiting_stage(uuid),
  private.apply_autonomous_sourcing_company_stage(uuid),
  private.autonomous_sourcing_company_too_strong(integer, integer, integer, integer, boolean),
  private.autonomous_sourcing_company_too_strong_clusters(uuid, integer, integer),
  private.autonomous_sourcing_stage_pending(uuid),
  private.interrupt_autonomous_sourcing_stage_lookups(uuid),
  private.claim_autonomous_sourcing_stage_lookups(uuid, text),
  private.begin_autonomous_sourcing_stage_lookup(uuid, uuid, text, text),
  private.begin_client_company_stage_lookup(uuid, text),
  private.admit_autonomous_sourcing_stage_crust_call(uuid, text),
  private.record_autonomous_sourcing_stage_facts(text, integer, bigint, text, date),
  private.record_autonomous_sourcing_stage_lookup(
    uuid, text, text, integer, bigint, text, date, integer, bigint, bigint, boolean, text),
  private.load_client_company_stage(uuid, uuid, uuid),
  private.set_client_company_stage(
    uuid, uuid, uuid, bigint, uuid, uuid, integer, integer, text, bigint),
  private.load_autonomous_sourcing_target_list_v3(uuid, uuid, uuid),
  private.load_autonomous_sourcing_role(uuid, uuid, uuid),
  private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid),
  private.load_autonomous_sourcing_advance(uuid, uuid, uuid),
  private.advance_autonomous_sourcing_role(uuid, uuid),
  private.complete_autonomous_sourcing_target_list_build(uuid, uuid),
  private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text),
  private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid),
  private.autonomous_sourcing_pick_codes_for_deployed_build(jsonb),
  private.autonomous_sourcing_document_for_deployed_build(jsonb),
  private.autonomous_sourcing_stage_target_candidates(uuid, uuid),
  private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid),
  private.begin_autonomous_sourcing_learning_attempt(uuid, uuid),
  private.load_autonomous_sourcing_learnings(uuid, uuid, uuid),
  private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid),
  private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.claim_autonomous_sourcing_stage_lookups(uuid, text),
  private.begin_autonomous_sourcing_stage_lookup(uuid, uuid, text, text),
  private.begin_client_company_stage_lookup(uuid, text),
  private.admit_autonomous_sourcing_stage_crust_call(uuid, text),
  private.record_autonomous_sourcing_stage_facts(text, integer, bigint, text, date),
  private.record_autonomous_sourcing_stage_lookup(
    uuid, text, text, integer, bigint, text, date, integer, bigint, bigint, boolean, text),
  private.advance_autonomous_sourcing_role(uuid, uuid),
  private.complete_autonomous_sourcing_target_list_build(uuid, uuid),
  private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text),
  private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid),
  private.begin_autonomous_sourcing_learning_attempt(uuid, uuid)
to provena_worker;

grant execute on function
  private.load_client_company_stage(uuid, uuid, uuid),
  private.set_client_company_stage(
    uuid, uuid, uuid, bigint, uuid, uuid, integer, integer, text, bigint),
  private.load_autonomous_sourcing_target_list_v3(uuid, uuid, uuid),
  private.load_autonomous_sourcing_role(uuid, uuid, uuid),
  private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid),
  private.load_autonomous_sourcing_advance(uuid, uuid, uuid),
  private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid),
  private.load_autonomous_sourcing_learnings(uuid, uuid, uuid),
  private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid),
  private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid)
to provena_web;

do $check$
declare
  function_signature text;
  role_name text;
  holders text[];
  expected_holders text[];
  literal_holders text[];
begin
  -- No helper is callable by any role, and every door by exactly its runtime.
  foreach function_signature in array array[
    'private.autonomous_sourcing_stage_round_rank(text)',
    'private.autonomous_sourcing_stage_verdict(integer,integer,text,bigint,integer,integer,text,bigint)',
    'private.autonomous_sourcing_stage_needs_growth(integer,integer,integer,integer)',
    'private.client_company_stage_known(uuid)',
    'private.autonomous_sourcing_target_stage_verdicts(uuid)',
    'private.autonomous_sourcing_profile_current_employer(jsonb)',
    'private.autonomous_sourcing_employer_state(uuid,jsonb)',
    'private.autonomous_sourcing_result_employer_state(uuid,uuid)',
    'private.autonomous_sourcing_targets_awaiting_stage(uuid)',
    'private.apply_autonomous_sourcing_company_stage(uuid)',
    'private.autonomous_sourcing_company_too_strong(integer,integer,integer,integer,boolean)',
    'private.autonomous_sourcing_company_too_strong_clusters(uuid,integer,integer)',
    'private.autonomous_sourcing_stage_pending(uuid)',
    'private.interrupt_autonomous_sourcing_stage_lookups(uuid)',
    'private.autonomous_sourcing_review_picks_valid(text,text[])',
    'private.autonomous_sourcing_stage_target_candidates(uuid,uuid)',
    'private.autonomous_sourcing_pick_codes_for_deployed_build(jsonb)',
    'private.autonomous_sourcing_document_for_deployed_build(jsonb)'
  ] loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(
        role_name, function_signature::pg_catalog.regprocedure, 'EXECUTE')
      then
        raise exception 'A role can execute a company stage helper: % by %',
          function_signature, role_name;
      end if;
    end loop;
  end loop;
  foreach function_signature in array array[
    'private.claim_autonomous_sourcing_stage_lookups(uuid,text)',
    'private.begin_autonomous_sourcing_stage_lookup(uuid,uuid,text,text)',
    'private.begin_client_company_stage_lookup(uuid,text)',
    'private.admit_autonomous_sourcing_stage_crust_call(uuid,text)',
    'private.record_autonomous_sourcing_stage_facts(text,integer,bigint,text,date)',
    'private.record_autonomous_sourcing_stage_lookup(uuid,text,text,integer,bigint,text,date,integer,bigint,bigint,boolean,text)',
    'private.advance_autonomous_sourcing_role(uuid,uuid)',
    'private.advance_autonomous_sourcing_role_v2(uuid,uuid)',
    'private.complete_autonomous_sourcing_target_list_build(uuid,uuid)',
    'private.complete_autonomous_sourcing_target_list_build_v2(uuid,uuid)',
    'private.fail_autonomous_sourcing_target_list_build(uuid,uuid,text)',
    'private.fail_autonomous_sourcing_target_list_build_v2(uuid,uuid,text)',
    'private.load_client_company_stage(uuid,uuid,uuid)',
    'private.set_client_company_stage(uuid,uuid,uuid,bigint,uuid,uuid,integer,integer,text,bigint)',
    'private.load_autonomous_sourcing_target_list_v3(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_role(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_role_v2(uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_cycle_v3(uuid,uuid,uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_advance(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_advance_v2(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_target_list_build(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_target_list_build_v2(uuid,uuid,uuid)',
    'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)',
    'private.begin_autonomous_sourcing_judgement_batch_v3(uuid,uuid,uuid)',
    'private.begin_autonomous_sourcing_learning_attempt(uuid,uuid)',
    'private.begin_autonomous_sourcing_learning_attempt_v2(uuid,uuid)',
    'private.load_autonomous_sourcing_learnings(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_learnings_v2(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_review_queue_v3(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_role_brain_suggestions(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_role_brain_suggestions_v2(uuid,uuid,uuid)'
  ] loop
    select pg_catalog.array_agg(candidate.role_name order by candidate.role_name)
    into holders
    from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
      ('provena_backup'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as candidate(role_name)
    where pg_catalog.has_function_privilege(
      candidate.role_name, function_signature::pg_catalog.regprocedure, 'EXECUTE');
    expected_holders := case
      when function_signature ~ '^private\.(claim_autonomous_sourcing_stage_lookups|begin_autonomous_sourcing_stage_lookup|begin_client_company_stage_lookup|admit_autonomous_sourcing_stage_crust_call|record_autonomous_sourcing_stage_facts|record_autonomous_sourcing_stage_lookup|advance_autonomous_sourcing_role|complete_autonomous_sourcing_target_list_build|fail_autonomous_sourcing_target_list_build|begin_autonomous_sourcing_judgement_batch|begin_autonomous_sourcing_learning_attempt)'
        then array['provena_worker']
      else array['provena_web'] end;
    if holders is distinct from expected_holders then
      raise exception 'A company stage door has the wrong runtime: % holders %',
        function_signature, holders;
    end if;
  end loop;

  -- The bodies that change carry their change.
  foreach function_signature in array array[
    'private.autonomous_sourcing_cycle_blocker(uuid)|client_company_stage_known',
    'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)|autonomous_sourcing_document_for_deployed_build',
    'private.load_autonomous_sourcing_learnings(uuid,uuid,uuid)|autonomous_sourcing_document_for_deployed_build',
    'private.begin_autonomous_sourcing_learning_attempt(uuid,uuid)|autonomous_sourcing_document_for_deployed_build',
    'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)|autonomous_sourcing_document_for_deployed_build',
    'private.load_autonomous_sourcing_role_brain_suggestions(uuid,uuid,uuid)|autonomous_sourcing_document_for_deployed_build',
    'private.autonomous_sourcing_cycle_blocker(uuid)|autonomous_sourcing_targets_awaiting_stage',
    'private.autonomous_sourcing_targets_exhausted(uuid)|autonomous_sourcing_targets_awaiting_stage',
    'private.autonomous_sourcing_advance_state(uuid)|client_stage_unknown',
    'private.advance_autonomous_sourcing_role_v2(uuid,uuid)|client_stage_unknown',
    'private.claim_autonomous_sourcing_persona_stage(uuid)|apply_autonomous_sourcing_company_stage',
    'private.merge_autonomous_sourcing_target_list_build(uuid)|apply_autonomous_sourcing_company_stage',
    'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)|stage_unknown',
    'private.apply_autonomous_sourcing_company_approval(uuid)|too_strong_rejects',
    'private.plan_autonomous_sourcing_judgement_batches(uuid,integer,integer)|autonomous_sourcing_employer_state',
    'private.autonomous_sourcing_waiting_results(uuid,uuid)|autonomous_sourcing_employer_state',
    'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)|autonomous_sourcing_employer_state',
    'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)|autonomous_sourcing_result_employer_state',
    'private.load_autonomous_sourcing_review_queue_v3(uuid,uuid,uuid)|autonomous_sourcing_employer_state',
    'private.load_autonomous_sourcing_review_queue_v3(uuid,uuid,uuid)|autonomous_sourcing_result_employer_state',
    'private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)|autonomous_sourcing_result_employer_state',
    'private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)|autonomous_sourcing_result_employer_state',
    'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)|autonomous_sourcing_result_employer_state',
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)|autonomous_sourcing_stage_lookups',
    'private.autonomous_sourcing_cycle_spend(uuid)|autonomous_sourcing_stage_lookups',
    'private.interrupt_autonomous_sourcing_lookups(uuid)|interrupt_autonomous_sourcing_stage_lookups',
    'private.release_autonomous_sourcing_cycle(uuid,uuid)|autonomous_sourcing_stage_lookups',
    'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)|autonomous_sourcing_stage_lookups',
    'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)|above_client_by_funding',
    'private.load_autonomous_sourcing_target_list_v2(uuid,uuid,uuid)|above_client_by_funding',
    'private.load_autonomous_sourcing_role_v2(uuid,uuid,uuid)|above_client_by_funding'
  ] loop
    if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        pg_catalog.split_part(function_signature, '|', 1)::pg_catalog.regprocedure),
      pg_catalog.split_part(function_signature, '|', 2)) = 0
    then
      raise exception 'A body the company stage changes does not carry its change: %',
        function_signature;
    end if;
  end loop;

  -- Only the doors that map the code, the engine's own readers of it and the gate mention it.
  select pg_catalog.array_agg(proc_row.proname::text order by proc_row.proname)
  into literal_holders
  from pg_catalog.pg_proc as proc_row
  join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
  where namespace_row.nspname = 'private'
    and proc_row.prosrc like '%client_stage_unknown%';
  expected_holders := array[
    'advance_autonomous_sourcing_role', 'advance_autonomous_sourcing_role_v2',
    'autonomous_sourcing_advance_state', 'autonomous_sourcing_cycle_blocker',
    'complete_autonomous_sourcing_target_list_build', 'fail_autonomous_sourcing_target_list_build',
    'load_autonomous_sourcing_advance', 'load_autonomous_sourcing_role',
    'load_autonomous_sourcing_target_list_build', 'request_autonomous_sourcing_cycle_v2'];
  if literal_holders is distinct from expected_holders then
    raise exception 'The client_stage_unknown code is named by an unexpected function: %',
      literal_holders;
  end if;

  -- The table CHECKs hold the new values.
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'autonomous_sourcing_target_companies_status_reason_check'
      and constraint_row.convalidated
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%too_strong_rejects%')
    or not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'autonomous_sourcing_review_decisions_quick_picks_check'
      and constraint_row.convalidated
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%company_too_strong%')
    or not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'autonomous_sourcing_review_decisions_picks_check'
      and constraint_row.convalidated)
    or not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'autonomous_sourcing_target_list_builds_outcome_check'
      and constraint_row.convalidated
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%client_stage_unknown%')
  then
    raise exception 'A company stage check is missing or not validated.';
  end if;
end
$check$;

-- Purely additive for a deployed build: three tables, helpers nothing deployed calls, doors that exist only
-- here, and bodies that keep their signatures and shapes. The one change a deployed build could see, a new
-- value from a door it calls, is mapped by the wrapper that now holds the old name. The ledger floor stays at
-- the previous head's. Both runtimes' new builds call a door that exists only here, so both minimums move.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261126165224', '20261117030958', null);

reset search_path;
reset role;

commit;
