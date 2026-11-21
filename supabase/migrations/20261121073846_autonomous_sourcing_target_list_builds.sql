begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-644. When a Member switches the engine on, the target company agent proposes
-- companies, each recommended one is confirmed with one Exa lookup, and the
-- confirmed ones join the Role's list beside the companies the Role Brain names.
-- A build is one such run for one Role: a row of intent, a job run, an outbox
-- event and an audit row are written in the request's transaction, and a
-- background function does the rest. The agent's proposals and what the call
-- cost are saved before any Exa call, the proposals table is the record of every
-- name that was dropped and why, and a company only becomes a target after Exa
-- confirmed it. The agent runs again only when a Member presses Refresh or when
-- the Role Brain, the Company Brain or the job description changed.
--
-- The agent's prompt stays inactive here, so a real build ends `prompt_unavailable`
-- at no cost until a later reviewed change activates it. When a switch-on build
-- ends, completed or not, the Role's first cycle opens from whatever list exists.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_company_sources') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_company_lookups') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_exclusions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycle_personas') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.ai_prompt_versions') is null
    or pg_catalog.to_regclass('app.ai_runs') is null
    or pg_catalog.to_regclass('app.job_runs') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.job_description_versions') is null
    or pg_catalog.to_regclass('app.company_brain_versions') is null
    or pg_catalog.to_regprocedure('private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_cycle_blocker(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)')
      is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_target_order(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_month_spend_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_role_inflight_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_text(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_name_key(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_domain_key(text)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_exclusion_matches(uuid,text,text,text,uuid,text,text,text,text)')
      is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_is_excluded(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.not_send_autonomous_sourcing_search(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.ai_run_cost_is_valid(bigint,text)') is null
    or pg_catalog.to_regprocedure('private.record_ai_run_cost(uuid,boolean,bigint,text)')
      is null
    or pg_catalog.to_regprocedure('private.ai_run_is_open(uuid)') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure('private.exa_variant_price_micro_usd(jsonb)') is null
    or not exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_target_companies'
        and prompt_row.version_number = 1) then
    raise exception 'An object the autonomous sourcing target list builds rely on is missing.';
  end if;
  if (select attribute_row.attnotnull
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass
        and attribute_row.attname = 'cycle_id') then
    raise exception 'Company lookups still require a cycle.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Builds
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_target_list_builds (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  trigger_kind text not null,
  requested_by_member_id uuid,
  open_cycle_on_finish boolean not null default false,
  role_brain_version_id uuid not null,
  company_brain_version_id uuid not null,
  job_description_version_id uuid,
  prompt_version_id uuid,
  ai_run_id uuid,
  job_run_id uuid not null,
  status text not null default 'queued',
  error_code text,
  ai_cost_micro_usd bigint not null default 0,
  cycle_start_outcome text,
  opened_cycle_id uuid,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  active_role_id uuid generated always as (
    case when status in ('queued', 'researching', 'confirming') then role_id end
  ) stored,
  constraint autonomous_sourcing_target_list_builds_pkey primary key (id),
  constraint autonomous_sourcing_target_list_builds_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_target_list_builds_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_brain_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_company_brain_fkey
    foreign key (company_brain_version_id)
    references app.company_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_jd_fkey
    foreign key (job_description_version_id, role_id)
    references app.job_description_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_prompt_fkey
    foreign key (prompt_version_id) references app.ai_prompt_versions (id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_ai_run_key unique (ai_run_id),
  constraint autonomous_sourcing_target_list_builds_job_run_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_job_run_key unique (job_run_id),
  constraint autonomous_sourcing_target_list_builds_cycle_fkey
    foreign key (opened_cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_target_list_builds_trigger_check check (
    trigger_kind in ('switch_on', 'member_refresh', 'inputs_changed')),
  constraint autonomous_sourcing_target_list_builds_requester_check check (
    case trigger_kind
      when 'member_refresh' then requested_by_member_id is not null
      when 'inputs_changed' then requested_by_member_id is null
      else true end),
  constraint autonomous_sourcing_target_list_builds_status_check check (
    status in ('queued', 'researching', 'confirming', 'completed', 'failed')),
  constraint autonomous_sourcing_target_list_builds_error_check check (
    error_code is null or error_code in (
      'not_enabled', 'role_inactive', 'prompt_unavailable', 'monthly_cap_reached',
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied',
      'provider_rate_limited', 'provider_refused', 'provider_timeout',
      'provider_unavailable', 'provider_unknown_failure', 'provider_incomplete',
      'search_missing', 'output_invalid', 'protected_attribute',
      'research_interrupted', 'workflow_retries_exhausted')),
  constraint autonomous_sourcing_target_list_builds_failed_check check (
    (error_code is null) or status = 'failed'),
  constraint autonomous_sourcing_target_list_builds_ended_check check (
    (status in ('completed', 'failed')) = (completed_at is not null)),
  constraint autonomous_sourcing_target_list_builds_outcome_check check (
    cycle_start_outcome is null or (
      status in ('completed', 'failed')
      and cycle_start_outcome in (
        'opened', 'not_enabled', 'paused', 'role_inactive', 'role_brain_not_approved',
        'company_brain_missing', 'cycle_active', 'sourcing_search_active',
        'monthly_cap_reached', 'no_target_companies'))),
  constraint autonomous_sourcing_target_list_builds_opened_check check (
    (cycle_start_outcome = 'opened') = (opened_cycle_id is not null)),
  constraint autonomous_sourcing_target_list_builds_cost_check check (
    ai_cost_micro_usd between 0 and 1000000000),
  constraint autonomous_sourcing_target_list_builds_run_pair_check check (
    (ai_run_id is null) or (prompt_version_id is not null)),
  constraint autonomous_sourcing_target_list_builds_lock_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_target_list_builds is
  'PRO-644. One build of a Role''s target list: the target company agent proposes companies, each recommended one is confirmed with one Exa lookup, and the confirmed ones are merged into the list. It pins the approved Role Brain version, the current Company Brain version and the current job description version it read, so a later edit never changes what the build used. At most one build per Role is active. Switching the engine on, a Member pressing Refresh, and a change to those three inputs each write one. Holds counts, cost and closed codes, no company text and no personal data. Written through security definer doors only.';
comment on column app.autonomous_sourcing_target_list_builds.trigger_kind is
  'PRO-644. switch_on when a Member switched the engine on, member_refresh when a Member pressed Refresh, inputs_changed when a cycle found that no build had read the current Role Brain, Company Brain and job description.';
comment on column app.autonomous_sourcing_target_list_builds.open_cycle_on_finish is
  'PRO-644. True for a switch-on build, and for an active build a switch-on adopted: when the build ends, completed or failed, the Role''s first cycle opens from the list as it is. The outcome is cycle_start_outcome.';
comment on column app.autonomous_sourcing_target_list_builds.ai_cost_micro_usd is
  'PRO-644. What the agent call cost, in millionths of a US dollar: the calculated cost, or the reserve when a call was paid for and its cost is unknown or lost to a crash. Counted in the Role''s month spend.';
comment on column app.autonomous_sourcing_target_list_builds.cycle_start_outcome is
  'PRO-644. opened when the build opened the Role''s cycle, otherwise the reason the cycle gate refused. Null while the build is active and for a build that did not ask to open a cycle.';
comment on column app.autonomous_sourcing_target_list_builds.job_run_id is
  'PRO-644. The build-autonomous-sourcing-target-list-v1 job run that holds the worker lease, the retry count and the output counts. One job run per build.';

create unique index autonomous_sourcing_target_list_builds_one_active_key
  on app.autonomous_sourcing_target_list_builds (active_role_id);
comment on column app.autonomous_sourcing_target_list_builds.active_role_id is
  'PRO-644. The Role while the build is queued, researching or confirming, else null. Its unique index is the one-active-build-per-Role rule; a stored generated column rather than a partial index on role_id, because a unique index on a column that two composite foreign keys name reads to Prisma as total and infers those relations one-to-one, which is false (PRO-92).';
create index autonomous_sourcing_target_list_builds_role_idx
  on app.autonomous_sourcing_target_list_builds (role_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Proposals: every name the agent gave and what became of it
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_target_proposals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  build_id uuid not null,
  kind text not null,
  ordinal integer not null,
  name text not null,
  domain text,
  reason text,
  relation text,
  anti_pattern_item_key text,
  confirmation_status text,
  provider_company_id text,
  canonical_name text,
  canonical_domain text,
  merge_outcome text,
  target_company_id uuid,
  exclusion_id uuid,
  drop_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_target_proposals_pkey primary key (id),
  constraint autonomous_sourcing_target_proposals_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_target_proposals_slot_key unique (build_id, kind, ordinal),
  constraint autonomous_sourcing_target_proposals_build_fkey
    foreign key (build_id, role_id)
    references app.autonomous_sourcing_target_list_builds (id, role_id) on delete restrict,
  constraint autonomous_sourcing_target_proposals_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_target_proposals_exclusion_fkey
    foreign key (exclusion_id)
    references app.autonomous_sourcing_exclusions (id) on delete restrict,
  constraint autonomous_sourcing_target_proposals_kind_check check (
    kind in ('recommended', 'client_affiliate', 'anti_pattern_exclusion')),
  constraint autonomous_sourcing_target_proposals_ordinal_check check (ordinal >= 1),
  constraint autonomous_sourcing_target_proposals_name_check check (
    pg_catalog.char_length(name) between 1 and 200 and name = pg_catalog.btrim(name)),
  constraint autonomous_sourcing_target_proposals_domain_check check (
    domain is null or domain = private.autonomous_sourcing_company_domain_key(domain)),
  constraint autonomous_sourcing_target_proposals_reason_check check (
    (kind = 'recommended') = (reason is not null)
    and (reason is null or pg_catalog.char_length(reason) between 1 and 300)),
  constraint autonomous_sourcing_target_proposals_relation_check check (
    (kind = 'client_affiliate') = (relation is not null)
    and (relation is null or relation in ('parent', 'subsidiary', 'sister'))),
  constraint autonomous_sourcing_target_proposals_item_key_check check (
    (kind = 'anti_pattern_exclusion'
      and (anti_pattern_item_key is not null
        or drop_code = 'unknown_anti_pattern'))
    or (kind <> 'anti_pattern_exclusion' and anti_pattern_item_key is null)),
  constraint autonomous_sourcing_target_proposals_item_length_check check (
    anti_pattern_item_key is null
    or pg_catalog.char_length(anti_pattern_item_key) between 1 and 128),
  constraint autonomous_sourcing_target_proposals_status_check check (
    (kind = 'recommended') = (confirmation_status is not null)
    and (confirmation_status is null or confirmation_status in (
      'pending', 'confirmed', 'not_confirmed', 'uncertain', 'not_checked'))),
  constraint autonomous_sourcing_target_proposals_identity_check check (
    coalesce(confirmation_status = 'confirmed', false)
      = (provider_company_id is not null and canonical_name is not null)
    and (canonical_domain is null or confirmation_status = 'confirmed')
    and (provider_company_id is null
      or pg_catalog.char_length(provider_company_id) between 1 and 64)
    and (canonical_name is null
      or pg_catalog.char_length(canonical_name) between 1 and 300)),
  constraint autonomous_sourcing_target_proposals_merge_check check (
    (merge_outcome is null) = (target_company_id is null)
    and (merge_outcome is null
      or (merge_outcome in ('added', 'merged') and confirmation_status = 'confirmed'
        and drop_code is null))),
  constraint autonomous_sourcing_target_proposals_exclusion_kind_check check (
    exclusion_id is null
    or (kind <> 'recommended' and drop_code is null)),
  constraint autonomous_sourcing_target_proposals_outcome_check check (
    kind = 'recommended' or ((exclusion_id is not null) <> (drop_code is not null))),
  constraint autonomous_sourcing_target_proposals_drop_check check (
    drop_code is null or case kind
      when 'recommended' then case confirmation_status
        when 'not_confirmed' then drop_code in ('no_match', 'query_refused')
        when 'uncertain' then drop_code in (
          'lookup_ambiguous', 'lookup_failed', 'lookup_interrupted')
        when 'not_checked' then drop_code in ('not_checked', 'company_excluded')
        when 'confirmed' then drop_code in (
          'target_removed', 'duplicate_in_build', 'company_excluded')
        else false end
      else drop_code in (
        'already_excluded', 'exclusion_lifted', 'listed_by_member',
        'unknown_anti_pattern', 'name_invalid') end)
);

comment on table app.autonomous_sourcing_target_proposals is
  'PRO-644. Every company the target company agent proposed in one build, with what became of it: a recommended company that Exa confirmed and the merge listed (added or merged), one no Exa company matched (not_confirmed, never a target), one whose answer is unknown (uncertain), one the build ended before (not_checked), and the affiliate and anti-pattern companies written to the exclusion list or skipped, each with the code that says why. This table is the record of the names that were dropped; nothing else keeps them. Company names, domains and one-line reasons only, no personal data. Written through security definer doors only.';
comment on column app.autonomous_sourcing_target_proposals.reason is
  'PRO-644. The agent''s one-line reason for a recommended company, at most 300 characters. Null for the other kinds.';
comment on column app.autonomous_sourcing_target_proposals.anti_pattern_item_key is
  'PRO-644. The stable key of the Role Brain anti-pattern item the agent said rules the company out. Null when the agent named an item it was not shown, which is dropped as unknown_anti_pattern.';
comment on column app.autonomous_sourcing_target_proposals.confirmation_status is
  'PRO-644. Recommended proposals only. pending until Exa answers; confirmed when the one lookup returned a company the code rule accepts, not_confirmed when it returned none, uncertain when the answer is unknown or the lookup was interrupted, not_checked when the build ended first or an exclusion covered the name.';
comment on column app.autonomous_sourcing_target_proposals.provider_company_id is
  'PRO-644. The Exa company that confirmed the proposal. Set exactly when it is confirmed, with the canonical name and website the provider reported.';
comment on column app.autonomous_sourcing_target_proposals.drop_code is
  'PRO-644. A closed code for why the proposal did not become a target or an exclusion. Null for a pending or confirmed recommendation that was listed, and for an exclusion that was written.';

create index autonomous_sourcing_target_proposals_build_idx
  on app.autonomous_sourcing_target_proposals (build_id, kind, ordinal);
create index autonomous_sourcing_target_proposals_target_idx
  on app.autonomous_sourcing_target_proposals (target_company_id)
  where target_company_id is not null;

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_target_list_builds', 'autonomous_sourcing_target_proposals'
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
-- 3. A lookup can belong to a proposal instead of a target
-- ---------------------------------------------------------------------------

-- A recommended company must not exist as a target until Exa confirmed it, so its
-- lookup points at the proposal. The composite key is MATCH SIMPLE, so a null
-- proposal skips it, and the targets' own unique index ignores a null target.
alter table app.autonomous_sourcing_company_lookups
  alter column target_company_id drop not null,
  add column proposal_id uuid,
  add constraint autonomous_sourcing_company_lookups_proposal_fkey
    foreign key (proposal_id, role_id)
    references app.autonomous_sourcing_target_proposals (id, role_id) on delete restrict,
  add constraint autonomous_sourcing_company_lookups_subject_check check (
    pg_catalog.num_nonnulls(target_company_id, proposal_id) = 1
    and (proposal_id is null or cycle_id is null));

create unique index autonomous_sourcing_company_lookups_proposal_key
  on app.autonomous_sourcing_company_lookups (proposal_id, role_id)
  where proposal_id is not null and status <> 'not_sent';

comment on table app.autonomous_sourcing_company_lookups is
  'PRO-632, PRO-642, PRO-644. One row per intent to look one company up in Exa, written as dispatching before the paid call and settled after it. The provider has no idempotency key, so the row is the fence: a target or a proposal has at most one lookup that is not not_sent, ever, and a dispatching row left by a crash becomes interrupted and is charged the standard price instead of being sent again. The cycle worker writes the rows of the companies a Role Brain names; the Member company check writes the row of a Member-added company, with no cycle; a target list build writes the row of a recommended proposal, with no cycle and no target. Read through private.load_autonomous_sourcing_role. Holds company text and cost, no personal data.';
comment on column app.autonomous_sourcing_company_lookups.target_company_id is
  'The target company the lookup identifies. Null for the lookup of a recommended proposal, which is not a target until Exa confirms it; exactly one of this and proposal_id is set.';
comment on column app.autonomous_sourcing_company_lookups.proposal_id is
  'PRO-644. The recommended proposal a target list build is confirming. Such a lookup has no cycle, so its cost is counted in the Role''s month spend through this row.';

-- ---------------------------------------------------------------------------
-- 4. The job run of a build
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same
-- update, so a leased job can never be observed half-claimed.
alter table app.job_runs
  add constraint job_runs_autonomous_sourcing_target_list_shape_check check (
    job_type <> 'build-autonomous-sourcing-target-list-v1' or (
      workload_lane = 'bulk'
      and subject_type = 'autonomous_sourcing_target_list_build'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_autonomous_sourcing_target_list_shape_check;

-- ---------------------------------------------------------------------------
-- 5. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- A text delivered whole, or cut on a word boundary. The caller masks personal
-- data over the text it receives and only then cuts it to its own limit, so a cut
-- here must never leave half of an address or a number to be read as something
-- else. The limit is a margin past the limit the model reads.
create function private.autonomous_sourcing_whole_words(p_text text, p_limit integer)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_text is null then null
    when pg_catalog.char_length(p_text) <= p_limit then p_text
    else coalesce(
      nullif(
        pg_catalog.regexp_replace(pg_catalog.left(p_text, p_limit), '\s+\S*$', ''), ''),
      pg_catalog.left(p_text, p_limit)) end;
$function$;

-- What one agent call holds against the Role's monthly cap before its cost is
-- known: 16,000 output tokens (about 16 cents), eight web searches (8 cents) and
-- the input with search content (about 20 cents), rounded up to fifty cents. It
-- is charged whenever a paid call's cost is unpriced, unknown or lost to a crash.
create function private.autonomous_sourcing_build_reserve_micro_usd()
returns bigint
language sql
immutable
set search_path = ''
as $function$
  select 500000::bigint;
$function$;

-- Why a Role cannot start a build now, or null. The same reasons the web doors
-- and the Refresh button report.
create function private.autonomous_sourcing_target_list_build_blocker(p_role_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  effective_cap bigint;
begin
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return 'role_inactive';
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;

  if settings_record.role_id is null or not settings_record.enabled then
    return 'not_enabled';
  end if;
  if settings_record.pause_reason is not null then
    return 'paused';
  end if;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return 'role_inactive';
  end if;
  if brain_record.id is null
    or brain_record.current_version_id is null
    or brain_record.latest_approved_version_id
      is distinct from brain_record.current_version_id then
    return 'role_brain_not_approved';
  end if;
  if company_brain_record.id is null
    or company_brain_record.current_version_id is null then
    return 'company_brain_missing';
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(p_role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(p_role_id)
    + private.autonomous_sourcing_build_reserve_micro_usd() > effective_cap then
    return 'monthly_cap_reached';
  end if;
  return null;
end
$function$;

-- True when the engine is on and no build of the Role has read the Role Brain
-- version given, the Company Brain's current version and the Role's current job
-- description. A build of any status counts, so a build that failed is not tried
-- again by every later cycle; the Member presses Refresh for that.
create function private.autonomous_sourcing_target_list_build_inputs_stale(
  p_role_id uuid,
  p_role_brain_version_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select setting_row.enabled and setting_row.pause_reason is null
    from app.autonomous_sourcing_settings as setting_row
    where setting_row.role_id = p_role_id), false)
    and p_role_brain_version_id is not null
    and exists (
      select 1
      from app.roles as role_row
      join app.company_brains as company_brain_row
        on company_brain_row.company_id = role_row.company_id
      where role_row.id = p_role_id
        and company_brain_row.current_version_id is not null
        and not exists (
          select 1 from app.autonomous_sourcing_target_list_builds as build_row
          where build_row.role_id = p_role_id
            and build_row.role_brain_version_id = p_role_brain_version_id
            and build_row.company_brain_version_id = company_brain_row.current_version_id
            and build_row.job_description_version_id
              is not distinct from role_row.current_job_description_id));
$function$;

-- The single writer of the build event. Pins the inputs, then writes the outbox
-- event, the job run and the build, and one audit row of identifiers. A Role has
-- one active build: when there is one it is returned instead, and told to open the
-- first cycle when it ends if this request asked for that. Returns no build when
-- the Role has no approved Role Brain or no Company Brain version to read. The
-- caller holds the Role.
create function private.queue_autonomous_sourcing_target_list_build(
  p_role_id uuid,
  p_trigger_kind text,
  p_member_id uuid,
  p_correlation_id uuid,
  p_open_cycle boolean,
  p_role_brain_version_id uuid default null
)
returns table (build_id uuid, outbox_event_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  brain_version_id uuid;
  company_brain_version_id uuid;
  active_build app.autonomous_sourcing_target_list_builds%rowtype;
  queued_time timestamptz := pg_catalog.transaction_timestamp();
  created_build_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  inserted boolean := false;
  violated_constraint text;
begin
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select null::uuid, null::uuid, false;
    return;
  end if;
  select coalesce(p_role_brain_version_id, brain_row.latest_approved_version_id)
  into brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select company_brain_row.current_version_id into company_brain_version_id
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  if brain_version_id is null or company_brain_version_id is null then
    return query select null::uuid, null::uuid, false;
    return;
  end if;

  select build_row.* into active_build
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.role_id = p_role_id
    and build_row.status in ('queued', 'researching', 'confirming');
  if active_build.id is null then
    begin
      -- The job run's outbox foreign key is not deferrable, so the event is
      -- written first.
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id, causation_id
      ) values (
        created_outbox_id, 'autonomous_sourcing_target_list_build', created_build_id,
        'provena/autonomous-sourcing-target-list.build.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'correlationId', p_correlation_id,
          'causationId', null,
          'outboxEventId', created_outbox_id,
          'companyId', role_record.company_id,
          'roleId', p_role_id,
          'candidacyId', null,
          'recordId', created_build_id),
        1,
        'autonomous-sourcing-target-list.build.requested.v1:' || created_build_id::text,
        p_correlation_id,
        null
      );
      insert into app.job_runs (
        id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id,
        workflow_outbox_event_id
      ) values (
        created_job_run_id, 'build-autonomous-sourcing-target-list-v1', 'bulk',
        'autonomous_sourcing_target_list_build', created_build_id,
        'pending'::app.work_status, 1, created_build_id::text,
        pg_catalog.jsonb_build_object(
          'buildId', created_build_id,
          'roleId', p_role_id,
          'companyId', role_record.company_id,
          'triggerKind', p_trigger_kind),
        p_correlation_id,
        created_outbox_id
      );
      insert into app.autonomous_sourcing_target_list_builds (
        id, role_id, trigger_kind, requested_by_member_id, open_cycle_on_finish,
        role_brain_version_id, company_brain_version_id, job_description_version_id,
        job_run_id, created_at, updated_at
      ) values (
        created_build_id, p_role_id, p_trigger_kind, p_member_id,
        coalesce(p_open_cycle, false), brain_version_id, company_brain_version_id,
        role_record.current_job_description_id, created_job_run_id, queued_time,
        queued_time
      );
      inserted := true;
    exception when unique_violation then
      get stacked diagnostics violated_constraint = constraint_name;
      if violated_constraint
        is distinct from 'autonomous_sourcing_target_list_builds_one_active_key' then
        raise;
      end if;
    end;
  end if;

  if not inserted then
    -- Another request or a cycle queued a build in the meantime.
    if active_build.id is null then
      select build_row.* into active_build
      from app.autonomous_sourcing_target_list_builds as build_row
      where build_row.role_id = p_role_id
        and build_row.status in ('queued', 'researching', 'confirming');
    end if;
    if active_build.id is null then
      return query select null::uuid, null::uuid, false;
      return;
    end if;
    if p_open_cycle and not active_build.open_cycle_on_finish then
      update app.autonomous_sourcing_target_list_builds as build_row set
        open_cycle_on_finish = true,
        lock_version = build_row.lock_version + 1,
        updated_at = queued_time
      where build_row.id = active_build.id;
    end if;
    return query select active_build.id,
      (select job_row.workflow_outbox_event_id from app.job_runs as job_row
        where job_row.id = active_build.job_run_id),
      false;
    return;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.target_list_build_requested',
    'autonomous_sourcing_target_list_build', created_build_id,
    case when p_member_id is null
      then 'system'::app.actor_kind else 'member'::app.actor_kind end,
    p_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'buildId', created_build_id,
      'jobRunId', created_job_run_id,
      'triggerKind', p_trigger_kind,
      'openCycleOnFinish', coalesce(p_open_cycle, false)),
    queued_time
  );
  return query select created_build_id, created_outbox_id, true;
end
$function$;

-- Opens a Role's cycle from outside a Member's request, as the request door does:
-- the outbox event, the job run and the cycle, one audit row, refused by the same
-- gate. The cycle is attributed to the Member who switched the engine on. Returns
-- `opened` with the cycle, or the gate's reason. The caller holds the Company and
-- the Role, in that order, before any build or job row.
create function private.open_autonomous_sourcing_cycle(
  p_role_id uuid,
  p_correlation_id uuid,
  p_trigger text
)
returns table (outcome text, opened_cycle_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  refusal text;
  opened_time timestamptz := pg_catalog.transaction_timestamp();
  next_number integer;
  created_cycle_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  violated_constraint text;
begin
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_inactive'::text, null::uuid;
    return;
  end if;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  perform 1 from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id
  for share;

  refusal := private.autonomous_sourcing_cycle_blocker(p_role_id);
  if refusal is not null then
    return query select refusal, null::uuid;
    return;
  end if;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();

  begin
    select coalesce(pg_catalog.max(cycle_row.cycle_number), 0) + 1 into next_number
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id;

    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id, causation_id
    ) values (
      created_outbox_id, 'autonomous_sourcing_cycle', created_cycle_id,
      'provena/autonomous-sourcing-cycle.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', p_correlation_id,
        'causationId', null,
        'outboxEventId', created_outbox_id,
        'companyId', role_record.company_id,
        'roleId', p_role_id,
        'candidacyId', null,
        'recordId', created_cycle_id),
      1,
      'autonomous-sourcing-cycle.requested.v1:' || created_cycle_id::text,
      p_correlation_id,
      null
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id,
      workflow_outbox_event_id
    ) values (
      created_job_run_id, 'run-autonomous-sourcing-cycle-v1', 'bulk',
      'autonomous_sourcing_cycle', created_cycle_id, 'pending'::app.work_status,
      1, created_cycle_id::text,
      pg_catalog.jsonb_build_object(
        'cycleId', created_cycle_id,
        'roleId', p_role_id,
        'companyId', role_record.company_id,
        'policyVersionId', policy_record.id,
        'roleBrainVersionId', brain_record.latest_approved_version_id),
      p_correlation_id,
      created_outbox_id
    );
    insert into app.autonomous_sourcing_cycles (
      id, role_id, cycle_number, status, trigger, policy_version_id,
      role_brain_version_id, job_run_id, requested_by_member_id
    ) values (
      created_cycle_id, p_role_id, next_number, 'queued', p_trigger,
      policy_record.id, brain_record.latest_approved_version_id,
      created_job_run_id, settings_record.enabled_changed_by_member_id
    );
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'autonomous_sourcing_cycles_one_open_key' then
      raise;
    end if;
    return query select 'cycle_active'::text, null::uuid;
    return;
  end;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json,
    occurred_at
  ) values (
    'autonomous_sourcing.cycle_requested', 'autonomous_sourcing_cycle',
    created_cycle_id, 'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'cycleNumber', next_number,
      'policyVersionId', policy_record.id,
      'roleBrainVersionId', brain_record.latest_approved_version_id,
      'trigger', p_trigger),
    opened_time
  );
  return query select 'opened'::text, created_cycle_id;
end
$function$;

-- A call a crash left behind is never sent again. A research run still processing
-- fails as interrupted and the build is charged the reserve, because the provider
-- may have been paid; a recommended company's lookup a crash left dispatching
-- becomes interrupted at the standard price and its proposal uncertain. The caller
-- holds the build and its job run.
create function private.interrupt_autonomous_sourcing_target_list_build(p_build_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  run_record app.ai_runs%rowtype;
  dispatched record;
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
  interrupted_price bigint :=
    private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb);
begin
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id;
  if build_record.id is null then
    return;
  end if;

  if build_record.ai_run_id is not null then
    select run_row.* into run_record
    from app.ai_runs as run_row
    where run_row.id = build_record.ai_run_id
    for update;
    if run_record.status in ('pending'::app.work_status, 'processing'::app.work_status) then
      update app.ai_runs as run_row set
        status = 'failed'::app.work_status,
        error_code = 'workflow_interrupted',
        completed_at = interrupted_time
      where run_row.id = run_record.id;
      update app.autonomous_sourcing_target_list_builds as build_row set
        ai_cost_micro_usd = least(
          build_row.ai_cost_micro_usd
            + private.autonomous_sourcing_build_reserve_micro_usd(),
          1000000000),
        lock_version = build_row.lock_version + 1,
        updated_at = interrupted_time
      where build_row.id = build_record.id;
    end if;
  end if;

  for dispatched in
    select lookup_row.id, lookup_row.proposal_id
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.role_id = build_record.role_id
      and lookup_row.status = 'dispatching'
      and lookup_row.proposal_id in (
        select proposal_row.id
        from app.autonomous_sourcing_target_proposals as proposal_row
        where proposal_row.build_id = build_record.id)
    order by lookup_row.id
    for update
  loop
    update app.autonomous_sourcing_company_lookups as lookup_row set
      status = 'interrupted',
      error_code = 'lookup_interrupted',
      cost_micro_usd = interrupted_price,
      cost_reported = false,
      settled_at = interrupted_time
    where lookup_row.id = dispatched.id;
    update app.autonomous_sourcing_target_proposals as proposal_row set
      confirmation_status = 'uncertain',
      drop_code = 'lookup_interrupted',
      updated_at = interrupted_time
    where proposal_row.id = dispatched.proposal_id
      and proposal_row.confirmation_status = 'pending';
  end loop;
end
$function$;

-- What a new exclusion does to work an open cycle has not paid for yet: a persona
-- not yet drafted is settled as not reached (a status the web decoders already
-- read) and a search not yet sent is not sent. One being drafted or already sent
-- has been paid for and is left alone. The member exclusion door does the same.
-- The caller holds every open cycle of the Role, taken before anything below.
create function private.settle_autonomous_sourcing_exclusion_effects(
  p_role_id uuid,
  p_matched_ids uuid[]
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  planned_search_id uuid;
begin
  if p_matched_ids is null or pg_catalog.cardinality(p_matched_ids) = 0 then
    return;
  end if;
  with locked as (
    select persona_row.id
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.target_company_id = any (p_matched_ids)
      and persona_row.status = 'pending'
      and persona_row.cycle_id in (
        select cycle_row.id from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.role_id = p_role_id
          and cycle_row.status not in ('completed', 'failed'))
    order by persona_row.id
    for update
  )
  update app.autonomous_sourcing_cycle_personas as persona_row set
    status = 'not_reached',
    settled_at = settled_time,
    updated_at = settled_time
  from locked
  where persona_row.id = locked.id;

  for planned_search_id in
    select search_row.id
    from app.autonomous_sourcing_searches as search_row
    where search_row.target_company_id = any (p_matched_ids)
      and search_row.status = 'planned'
    order by search_row.id
    for update
  loop
    perform private.not_send_autonomous_sourcing_search(
      planned_search_id, 'company_excluded');
  end loop;
end
$function$;

-- Writes one affiliate or anti-pattern company of a build as an exclusion of the
-- Role with origin agent, or records why it was not. The agent never overrides a
-- Member: a company a Member's lifted exclusion named is never excluded again, one
-- the Role Brain, a Member or a pin lists is left listed, and one an active
-- exclusion already covers is not written twice. Returns `added` or the drop code.
-- The caller holds the Role's open cycles.
create function private.write_autonomous_sourcing_agent_exclusion(
  p_build_id uuid,
  p_role_id uuid,
  p_role_brain_version_id uuid,
  p_kind text,
  p_ordinal integer,
  p_name text,
  p_domain text,
  p_relation text,
  p_anti_pattern_key text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  name_value text := pg_catalog.btrim(pg_catalog.left(
    private.autonomous_sourcing_company_text(p_name), 200));
  domain_value text := private.autonomous_sourcing_company_domain_key(p_domain);
  key_value text;
  drop_value text;
  written_time timestamptz := pg_catalog.transaction_timestamp();
  exclusion_kind text :=
    case p_kind when 'client_affiliate' then 'client_affiliate'
      else 'role_brain_anti_pattern' end;
  new_exclusion_id uuid;
  matched_ids uuid[];
begin
  key_value := private.autonomous_sourcing_company_name_key(name_value);

  if p_kind = 'anti_pattern_exclusion' and (
    p_anti_pattern_key is null or not exists (
      select 1 from app.role_brain_items as item_row
      where item_row.role_brain_version_id = p_role_brain_version_id
        and item_row.section = 'anti_pattern'
        and item_row.stable_key = p_anti_pattern_key)) then
    drop_value := 'unknown_anti_pattern';
  elsif pg_catalog.char_length(key_value) < 2 and domain_value is null then
    drop_value := 'name_invalid';
  elsif exists (
    select 1 from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = p_role_id and exclusion_row.lifted_at is null
      and private.autonomous_sourcing_exclusion_matches(
        exclusion_row.target_company_id, exclusion_row.provider_company_id,
        exclusion_row.domain, exclusion_row.name_key, null, null, domain_value,
        name_value, null)
  ) then
    drop_value := 'already_excluded';
  elsif exists (
    select 1 from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = p_role_id and exclusion_row.lifted_at is not null
      and ((exclusion_row.name_key <> '' and exclusion_row.name_key = key_value)
        or (domain_value is not null and exclusion_row.domain = domain_value))
  ) then
    drop_value := 'exclusion_lifted';
  elsif exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = p_role_id
      and (target_row.pinned or exists (
        select 1 from app.autonomous_sourcing_target_company_sources as source_row
        where source_row.target_company_id = target_row.id
          and source_row.source_group in ('mentioned', 'member')))
      and private.autonomous_sourcing_exclusion_matches(
        null, null, domain_value, key_value, target_row.id,
        target_row.provider_company_id, target_row.domain, target_row.name,
        target_row.source_text)
  ) or exists (
    select 1 from app.role_brain_items as item_row
    where item_row.role_brain_version_id = p_role_brain_version_id
      and item_row.section = 'target_company'
      and private.autonomous_sourcing_exclusion_matches(
        null, null, domain_value, key_value, null, null, null, null,
        item_row.display_text)
  ) then
    drop_value := 'listed_by_member';
  end if;

  if drop_value is null then
    begin
      insert into app.autonomous_sourcing_exclusions (
        role_id, kind, origin, display_name, name_key, domain, created_at, updated_at
      ) values (
        p_role_id, exclusion_kind, 'agent', name_value, key_value, domain_value,
        written_time, written_time
      )
      returning id into new_exclusion_id;
    exception when unique_violation then
      -- A Member or another build excluded the same name or website a moment ago.
      drop_value := 'already_excluded';
    end;
  end if;

  insert into app.autonomous_sourcing_target_proposals (
    role_id, build_id, kind, ordinal, name, domain, relation, anti_pattern_item_key,
    exclusion_id, drop_code, created_at, updated_at
  ) values (
    p_role_id, p_build_id, p_kind, p_ordinal, name_value, domain_value, p_relation,
    p_anti_pattern_key, new_exclusion_id, drop_value, written_time, written_time
  );
  if new_exclusion_id is null then
    return drop_value;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, after_json, occurred_at
  ) values (
    'autonomous_sourcing.exclusion_added', 'autonomous_sourcing_exclusion',
    new_exclusion_id, 'system'::app.actor_kind,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'exclusionId', new_exclusion_id,
      'kind', exclusion_kind,
      'buildId', p_build_id),
    written_time);

  select coalesce(pg_catalog.array_agg(target_row.id order by target_row.id),
    '{}'::uuid[])
  into matched_ids
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = p_role_id
    and private.autonomous_sourcing_exclusion_matches(
      null, null, domain_value, key_value, target_row.id,
      target_row.provider_company_id, target_row.domain, target_row.name,
      target_row.source_text);
  perform private.settle_autonomous_sourcing_exclusion_effects(p_role_id, matched_ids);
  return 'added';
end
$function$;

-- Merges the confirmed proposals of a build into the Role's list, in the order
-- the agent gave them. Idempotent: a proposal that already has an outcome or a
-- drop code is not touched, and the renumbering below reaches the same numbers
-- again. A company that is on the list already gets a `recommended` source and
-- nothing else, so a company that is both mentioned and recommended is one entry,
-- ranked as mentioned, with both reasons kept. The columns of an existing target
-- (pinned, removed, a Member's, its status and position) are never written. A
-- company a Member removed stays removed. The caller holds the build and its job
-- run.
create function private.merge_autonomous_sourcing_target_list_build(p_build_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  proposal_record record;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  merged_time timestamptz := pg_catalog.transaction_timestamp();
  new_target_id uuid;
  outcome_value text;
  excluded_by_rule boolean;
  refreshed_base integer;
begin
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id;
  if build_record.id is null or build_record.ai_run_id is null then
    return;
  end if;

  for proposal_record in
    select proposal_row.id, proposal_row.ordinal, proposal_row.reason,
      proposal_row.provider_company_id, proposal_row.canonical_name,
      proposal_row.canonical_domain
    from app.autonomous_sourcing_target_proposals as proposal_row
    where proposal_row.build_id = build_record.id
      and proposal_row.kind = 'recommended'
      and proposal_row.confirmation_status = 'confirmed'
      and proposal_row.merge_outcome is null
      and proposal_row.drop_code is null
    order by proposal_row.ordinal, proposal_row.id
    for update
  loop
    if exists (
      select 1 from app.autonomous_sourcing_target_proposals as earlier_row
      where earlier_row.build_id = build_record.id
        and earlier_row.kind = 'recommended'
        and earlier_row.confirmation_status = 'confirmed'
        and earlier_row.provider_company_id = proposal_record.provider_company_id
        and earlier_row.ordinal < proposal_record.ordinal) then
      update app.autonomous_sourcing_target_proposals as proposal_row set
        drop_code = 'duplicate_in_build', updated_at = merged_time
      where proposal_row.id = proposal_record.id;
      continue;
    end if;

    target_record := null;
    select target_row.* into target_record
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = build_record.role_id
      and target_row.provider = 'exa'
      and target_row.provider_company_id = proposal_record.provider_company_id
    for share;
    outcome_value := 'merged';

    if target_record.id is null then
      select exists (
        select 1 from app.autonomous_sourcing_exclusions as exclusion_row
        where exclusion_row.role_id = build_record.role_id
          and exclusion_row.lifted_at is null
          and private.autonomous_sourcing_exclusion_matches(
            exclusion_row.target_company_id, exclusion_row.provider_company_id,
            exclusion_row.domain, exclusion_row.name_key, null,
            proposal_record.provider_company_id, proposal_record.canonical_domain,
            proposal_record.canonical_name, null))
      into excluded_by_rule;
      if excluded_by_rule then
        update app.autonomous_sourcing_target_proposals as proposal_row set
          drop_code = 'company_excluded', updated_at = merged_time
        where proposal_row.id = proposal_record.id;
        continue;
      end if;

      insert into app.autonomous_sourcing_target_companies as target_row (
        role_id, provider, provider_company_id, name, domain, source_group, status,
        created_at, updated_at
      ) values (
        build_record.role_id, 'exa', proposal_record.provider_company_id,
        proposal_record.canonical_name, proposal_record.canonical_domain,
        'recommended', 'queued', merged_time, merged_time
      )
      on conflict (role_id, provider, provider_company_id)
        where provider_company_id is not null do nothing
      returning target_row.id into new_target_id;
      if new_target_id is not null then
        outcome_value := 'added';
        select target_row.* into target_record
        from app.autonomous_sourcing_target_companies as target_row
        where target_row.id = new_target_id;
      else
        -- Another writer listed the same company a moment ago.
        select target_row.* into target_record
        from app.autonomous_sourcing_target_companies as target_row
        where target_row.role_id = build_record.role_id
          and target_row.provider = 'exa'
          and target_row.provider_company_id = proposal_record.provider_company_id
        for share;
      end if;
    end if;

    if target_record.excluded then
      update app.autonomous_sourcing_target_proposals as proposal_row set
        drop_code = 'target_removed', updated_at = merged_time
      where proposal_row.id = proposal_record.id;
      continue;
    end if;

    insert into app.autonomous_sourcing_target_company_sources as source_row (
      role_id, target_company_id, source_group, reason, ordinal, ai_run_id,
      first_seen_at, last_seen_at
    ) values (
      build_record.role_id, target_record.id, 'recommended', proposal_record.reason,
      proposal_record.ordinal, build_record.ai_run_id, merged_time, merged_time
    )
    on conflict (target_company_id, source_group) do update set
      reason = excluded.reason,
      ordinal = excluded.ordinal,
      ai_run_id = excluded.ai_run_id,
      last_seen_at = excluded.last_seen_at;
    update app.autonomous_sourcing_target_proposals as proposal_row set
      merge_outcome = outcome_value,
      target_company_id = target_record.id,
      updated_at = merged_time
    where proposal_row.id = proposal_record.id;
  end loop;

  -- Recommendations an earlier build made that this one did not repeat stay on the
  -- list after this build's, in their previous order. They are never deleted.
  select coalesce(pg_catalog.max(source_row.ordinal), 0) into refreshed_base
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.role_id = build_record.role_id
    and source_row.source_group = 'recommended'
    and source_row.ai_run_id = build_record.ai_run_id;
  if refreshed_base > 0 then
    with kept as (
      select source_row.id,
        pg_catalog.row_number() over (
          order by source_row.ordinal, source_row.id) as position
      from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.role_id = build_record.role_id
        and source_row.source_group = 'recommended'
        and source_row.ai_run_id is distinct from build_record.ai_run_id
    )
    update app.autonomous_sourcing_target_company_sources as source_row set
      ordinal = refreshed_base + kept.position
    from kept
    where source_row.id = kept.id
      and source_row.ordinal is distinct from refreshed_base + kept.position;
  end if;
end
$function$;

-- Ends a build: whatever a crash left in flight is settled, the names Exa has not
-- answered are not checked, the confirmed ones are merged, the build and its job
-- run end, and when the build was asked to open the Role's first cycle the cycle
-- gate decides. The gate's answer is stored, so a refused cycle is shown, not
-- lost. The caller holds the Company and the Role, then the build and its job run.
create function private.finish_autonomous_sourcing_target_list_build(
  p_build_id uuid,
  p_status text,
  p_error_code text,
  p_job_status text
)
returns table (
  cycle_start_outcome text,
  added_count integer,
  merged_count integer,
  not_confirmed_count integer,
  not_checked_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  finished_time timestamptz := pg_catalog.transaction_timestamp();
  start_outcome text;
  start_cycle_id uuid;
  counted_added integer;
  counted_merged integer;
  counted_not_confirmed integer;
  counted_not_checked integer;
begin
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id;

  perform private.interrupt_autonomous_sourcing_target_list_build(build_record.id);
  update app.autonomous_sourcing_target_proposals as proposal_row set
    confirmation_status = 'not_checked',
    drop_code = 'not_checked',
    updated_at = finished_time
  where proposal_row.build_id = build_record.id
    and proposal_row.confirmation_status = 'pending';
  perform private.merge_autonomous_sourcing_target_list_build(build_record.id);

  if build_record.open_cycle_on_finish then
    select opened.outcome, opened.opened_cycle_id
    into start_outcome, start_cycle_id
    from private.open_autonomous_sourcing_cycle(
      build_record.role_id, job_run_record.correlation_id, 'switch_on') as opened;
  end if;

  update app.autonomous_sourcing_target_list_builds as build_row set
    status = p_status,
    error_code = p_error_code,
    cycle_start_outcome = start_outcome,
    opened_cycle_id = start_cycle_id,
    completed_at = finished_time,
    lock_version = build_row.lock_version + 1,
    updated_at = finished_time
  where build_row.id = build_record.id;

  select
    pg_catalog.count(*) filter (where proposal_row.merge_outcome = 'added'),
    pg_catalog.count(*) filter (where proposal_row.merge_outcome = 'merged'),
    pg_catalog.count(*) filter (
      where proposal_row.confirmation_status in ('not_confirmed', 'uncertain')),
    pg_catalog.count(*) filter (where proposal_row.confirmation_status = 'not_checked')
  into counted_added, counted_merged, counted_not_confirmed, counted_not_checked
  from app.autonomous_sourcing_target_proposals as proposal_row
  where proposal_row.build_id = build_record.id;

  update app.job_runs as job_row set
    status = p_job_status::app.work_status,
    error_code = case when p_job_status = 'succeeded' then null else p_error_code end,
    output_summary_json = pg_catalog.jsonb_build_object(
      'status', p_status,
      'errorCode', p_error_code,
      'added', counted_added,
      'merged', counted_merged,
      'notConfirmed', counted_not_confirmed,
      'notChecked', counted_not_checked,
      'cycleStartOutcome', start_outcome),
    completed_at = finished_time,
    heartbeat_at = finished_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json,
    occurred_at
  ) values (
    case when p_status = 'completed'
      then 'autonomous_sourcing.target_list_built'
      else 'autonomous_sourcing.target_list_build_failed' end,
    'autonomous_sourcing_target_list_build', build_record.id,
    'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', build_record.role_id,
      'buildId', build_record.id,
      'jobRunId', job_run_record.id,
      'status', p_status,
      'errorCode', p_error_code,
      'added', counted_added,
      'merged', counted_merged,
      'notConfirmed', counted_not_confirmed,
      'notChecked', counted_not_checked,
      'cycleStartOutcome', start_outcome),
    finished_time);

  return query select start_outcome, counted_added, counted_merged,
    counted_not_confirmed, counted_not_checked;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. What a build costs the Role
-- ---------------------------------------------------------------------------

-- The Role's spend this UTC month: its cycles' cost, the cost of the lookups that
-- belong to no cycle (Member company checks and recommended proposals), and what
-- its target list builds' agent calls cost. A build's spend counts against the
-- Role's monthly cap before the first cycle exists as well as after. Same
-- signature, so every caller counts all three.
create or replace function private.autonomous_sourcing_month_spend_micro_usd(p_role_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select (
    coalesce((
      select pg_catalog.sum(cycle_row.cost_micro_usd)
      from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.role_id = p_role_id
        and cycle_row.created_at >= pg_catalog.timezone('UTC',
          pg_catalog.date_trunc('month',
            pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))), 0)
    + coalesce((
      select pg_catalog.sum(lookup_row.cost_micro_usd)
      from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.role_id = p_role_id
        and lookup_row.cycle_id is null
        and lookup_row.cost_micro_usd is not null
        and lookup_row.created_at >= pg_catalog.timezone('UTC',
          pg_catalog.date_trunc('month',
            pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))), 0)
    + coalesce((
      select pg_catalog.sum(build_row.ai_cost_micro_usd)
      from app.autonomous_sourcing_target_list_builds as build_row
      where build_row.role_id = p_role_id
        and build_row.created_at >= pg_catalog.timezone('UTC',
          pg_catalog.date_trunc('month',
            pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))), 0)
  )::bigint;
$function$;

comment on function private.autonomous_sourcing_month_spend_micro_usd(uuid) is
  'PRO-632, PRO-642, PRO-644. What a Role''s autonomous sourcing cost this UTC month: the cost of the cycles created this month, the settled cost of this month''s lookups that belong to no cycle (Member company checks and recommended proposals), and the agent cost of this month''s target list builds. Helper, granted to no runtime.';

-- A build's agent call is paid for before its cost is recorded, so a research run
-- still processing holds the reserve against the cap, as every other call in
-- flight does.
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
      select pg_catalog.sum(private.autonomous_sourcing_search_reserve_micro_usd(
        search_row.num_results::integer))
      from app.autonomous_sourcing_searches as search_row
      where search_row.role_id = p_role_id and search_row.status = 'dispatched'), 0)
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
  )::bigint;
$function$;

comment on function private.autonomous_sourcing_role_inflight_micro_usd(uuid) is
  'PRO-642, PRO-644. What a Role holds against its monthly cap for work paid for before its cost is recorded: dispatching lookups, dispatched searches, drafting persona attempts, claimed judgement batches and target list build research runs, each at its reserve. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 7. The record door settles a lookup of a proposal, and keeps what a dropped
--    duplicate was listed for
-- ---------------------------------------------------------------------------

-- Same signature, validation and outcomes. A lookup of a proposal settles the
-- proposal and touches no cycle and no target. A mentioned or Member company that
-- resolves to a provider company another target already holds is dropped as a
-- duplicate, and its sources move to the holder so the holder keeps every reason
-- it is listed for. A holder written by another transaction between the check and
-- the update is a duplicate too, never an error that would lose a paid answer.
create or replace function private.record_autonomous_sourcing_target_lookup(
  p_lookup_id uuid,
  p_outcome text,
  p_provider_company_id text,
  p_name text,
  p_domain text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_error_code text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  lookup_cycle_id uuid;
  lookup_proposal_id uuid;
  lookup_record app.autonomous_sourcing_company_lookups%rowtype;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  proposal_record app.autonomous_sourcing_target_proposals%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  duplicate_found boolean;
  holder_id uuid;
  violated_constraint text;
  cost_difference bigint;
begin
  if p_lookup_id is null
    or p_outcome is null
    or p_outcome not in ('resolved', 'unresolved', 'failed', 'ambiguous', 'not_sent')
    or p_cost_micro_usd is null
    or p_cost_micro_usd not between 0 and 1000000000
    or p_cost_reported is null
    or (p_outcome = 'resolved' and (
      p_provider_company_id is null
      or pg_catalog.btrim(p_provider_company_id) = ''
      or pg_catalog.char_length(p_provider_company_id) > 64
      or p_name is null
      or pg_catalog.btrim(p_name) = ''
      or (p_domain is not null and (
        pg_catalog.btrim(p_domain) = '' or pg_catalog.char_length(p_domain) > 253))))
    or (p_outcome <> 'resolved' and (
      p_provider_company_id is not null or p_name is not null or p_domain is not null))
    or (p_outcome in ('resolved', 'unresolved') and p_error_code is not null)
    or (p_outcome in ('failed', 'ambiguous') and p_error_code is null)
    or (p_error_code is not null and p_error_code not in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality'))
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select lookup_row.cycle_id, lookup_row.proposal_id
  into lookup_cycle_id, lookup_proposal_id
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.id = p_lookup_id;
  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  if lookup_cycle_id is not null then
    perform 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = lookup_cycle_id
    for update;
  end if;
  select lookup_row.* into lookup_record
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.id = p_lookup_id
  for update;
  if lookup_proposal_id is not null then
    select proposal_row.* into proposal_record
    from app.autonomous_sourcing_target_proposals as proposal_row
    where proposal_row.id = lookup_proposal_id
    for update;
  else
    select target_row.* into target_record
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.id = lookup_record.target_company_id
    for update;
  end if;

  if lookup_record.status = 'interrupted' then
    -- The crash was charged the standard price. A cost the provider did report
    -- replaces it; the company stays unconfirmed and is never sent again.
    if not p_cost_reported or p_cost_micro_usd = lookup_record.cost_micro_usd then
      return query select 'unchanged'::text;
      return;
    end if;
    cost_difference := p_cost_micro_usd - lookup_record.cost_micro_usd;
    update app.autonomous_sourcing_company_lookups as lookup_row set
      cost_micro_usd = p_cost_micro_usd,
      cost_reported = true
    where lookup_row.id = lookup_record.id;
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + cost_difference,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = lookup_record.cycle_id;
    return query select 'late_cost_recorded'::text;
    return;
  end if;
  if lookup_record.status <> 'dispatching' then
    return query select 'unchanged'::text;
    return;
  end if;

  update app.autonomous_sourcing_company_lookups as lookup_row set
    status = p_outcome,
    error_code = p_error_code,
    cost_micro_usd = p_cost_micro_usd,
    cost_reported = p_cost_reported,
    settled_at = settled_time
  where lookup_row.id = lookup_record.id;

  if p_cost_micro_usd > 0 then
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + p_cost_micro_usd,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = lookup_record.cycle_id;
  end if;

  if lookup_proposal_id is not null then
    -- A proposal Exa did not match is recorded as not confirmed and never becomes
    -- a target: the merge only reads confirmed ones.
    if proposal_record.confirmation_status = 'pending' and p_outcome <> 'not_sent' then
      update app.autonomous_sourcing_target_proposals as proposal_row set
        confirmation_status = case p_outcome
          when 'resolved' then 'confirmed'
          when 'unresolved' then 'not_confirmed'
          else 'uncertain' end,
        provider_company_id = p_provider_company_id,
        canonical_name = case when p_outcome = 'resolved'
          then pg_catalog.left(pg_catalog.btrim(p_name), 300) end,
        canonical_domain = p_domain,
        drop_code = case p_outcome
          when 'resolved' then null
          when 'unresolved' then 'no_match'
          when 'failed' then 'lookup_failed'
          else 'lookup_ambiguous' end,
        updated_at = settled_time
      where proposal_row.id = proposal_record.id;
    end if;
    return query select 'recorded'::text;
    return;
  end if;

  if target_record.status = 'pending_lookup' then
    if p_outcome = 'resolved' then
      select exists (
        select 1 from app.autonomous_sourcing_target_companies as other_row
        where other_row.role_id = target_record.role_id
          and other_row.provider = 'exa'
          and other_row.provider_company_id = p_provider_company_id
          and other_row.id <> target_record.id
      ) into duplicate_found;
      if not duplicate_found then
        begin
          update app.autonomous_sourcing_target_companies as target_row set
            status = 'queued',
            provider_company_id = p_provider_company_id,
            name = pg_catalog.left(pg_catalog.btrim(p_name), 300),
            domain = p_domain,
            lock_version = target_row.lock_version + 1,
            updated_at = settled_time
          where target_row.id = target_record.id;
        exception when unique_violation then
          get stacked diagnostics violated_constraint = constraint_name;
          if violated_constraint
            is distinct from 'autonomous_sourcing_target_companies_provider_key' then
            raise;
          end if;
          duplicate_found := true;
        end;
      end if;
      if duplicate_found then
        update app.autonomous_sourcing_target_companies as target_row set
          status = 'dropped',
          status_reason = 'duplicate_company',
          lock_version = target_row.lock_version + 1,
          updated_at = settled_time
        where target_row.id = target_record.id;
        select other_row.id into holder_id
        from app.autonomous_sourcing_target_companies as other_row
        where other_row.role_id = target_record.role_id
          and other_row.provider = 'exa'
          and other_row.provider_company_id = p_provider_company_id
          and other_row.id <> target_record.id;
        insert into app.autonomous_sourcing_target_company_sources (
          role_id, target_company_id, source_group, reason, ordinal,
          role_brain_item_id, ai_run_id, first_seen_at, last_seen_at
        )
        select source_row.role_id, holder_id, source_row.source_group,
          source_row.reason, source_row.ordinal, source_row.role_brain_item_id,
          source_row.ai_run_id, source_row.first_seen_at, source_row.last_seen_at
        from app.autonomous_sourcing_target_company_sources as source_row
        where source_row.target_company_id = target_record.id
          and holder_id is not null
        on conflict (target_company_id, source_group) do nothing;
      end if;
    elsif p_outcome <> 'not_sent' then
      update app.autonomous_sourcing_target_companies as target_row set
        status = 'not_found',
        status_reason = case p_outcome
          when 'unresolved' then 'no_match'
          when 'failed' then 'lookup_failed'
          else 'lookup_ambiguous' end,
        lock_version = target_row.lock_version + 1,
        updated_at = settled_time
      where target_row.id = target_record.id;
    end if;
  end if;

  return query select 'recorded'::text;
end
$function$;

comment on function private.record_autonomous_sourcing_target_lookup(
  uuid, text, text, text, text, bigint, boolean, text) is
  'PRO-632, PRO-642, PRO-644. Worker only. Settles one lookup, of a cycle, of a Member-added company or of a recommended proposal: the provider was paid whatever the answer was, so no claim is checked. A lookup with a cycle adds its cost to the cycle; one without a cycle is counted in the Role''s month spend through its own row. A proposal is confirmed, not confirmed or uncertain and never becomes a target here. A company that duplicates a listed one is dropped and its sources move to the listed one. Closed outcomes: recorded, late_cost_recorded, unchanged, invalid_request, not_found.';

-- ---------------------------------------------------------------------------
-- 8. Where the gate, the claim, the switch and the list read change
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a
-- replaced body that differs refuses the migration instead of silently skipping a
-- change. Signatures, result shapes and outcome sets stay as they were.
do $patch$
declare
  patches text[][] := array[
    -- A Role needs a list to start a cycle, not Role Brain companies: a company a
    -- Member added or the agent recommended that Exa confirmed is enough.
    array[
      'private.autonomous_sourcing_cycle_blocker(uuid)',
      $old$  ) then
    return 'no_target_companies';$old$,
      $new$  ) and not exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = p_role_id
      and target_row.source_group <> 'mentioned'
      and target_row.status = 'queued'
      and not target_row.excluded
      and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
  ) then
    return 'no_target_companies';$new$
    ],
    -- Switching on asks for a build in the same transaction, and the first cycle
    -- opens when it ends.
    array[
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$  if p_enabled then
    perform private.record_autonomous_sourcing_client_exclusion(
      p_role_id, company_record.id, p_actor_member_id, p_idempotency_key,
      p_correlation_id);
  end if;
$old$,
      $new$  if p_enabled then
    perform private.record_autonomous_sourcing_client_exclusion(
      p_role_id, company_record.id, p_actor_member_id, p_idempotency_key,
      p_correlation_id);
    perform private.queue_autonomous_sourcing_target_list_build(
      p_role_id, 'switch_on', p_actor_member_id, p_correlation_id, true);
  end if;
$new$
    ],
    -- A cycle that finds the Role Brain, Company Brain or job description changed
    -- since the last build queues a new one. The cycle runs on the list it has;
    -- the next one reads the new list.
    array[
      'private.claim_autonomous_sourcing_cycle(uuid)',
      $old$    perform private.record_autonomous_sourcing_mentioned_sources(
      cycle_record.role_id, cycle_record.role_brain_version_id);
$old$,
      $new$    perform private.record_autonomous_sourcing_mentioned_sources(
      cycle_record.role_id, cycle_record.role_brain_version_id);

    if private.autonomous_sourcing_target_list_build_inputs_stale(
      cycle_record.role_id, cycle_record.role_brain_version_id) then
      perform private.queue_autonomous_sourcing_target_list_build(
        cycle_record.role_id, 'inputs_changed', null, job_run_record.correlation_id,
        false, cycle_record.role_brain_version_id);
    end if;
$new$
    ],
    -- A Role Brain company another listed company already holds is shown once,
    -- under the holder, with both reasons.
    array[
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)',
      $old$      where target_row.source_group <> 'mentioned'
        or target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id
    ) as scoped;$old$,
      $new$      where (target_row.source_group <> 'mentioned'
        or target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id)
        and not (target_row.status = 'dropped'
          and target_row.status_reason = 'duplicate_company')
    ) as scoped;$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][2];
    select pg_catalog.pg_get_functiondef(
      patches[patch_index][1]::pg_catalog.regprocedure
    ) into strict definition;
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    execute pg_catalog.replace(definition, marker, patches[patch_index][3]);
  end loop;
end
$patch$;

comment on function private.load_autonomous_sourcing_target_list(uuid, uuid, uuid) is
  'PRO-639, PRO-642, PRO-644. Web only. A Role''s target companies in the planner''s order, at most 200, each with its position, status, lock version and the groups and reasons that list it. A Role with no cycle lists its non-mentioned companies. A Role Brain company dropped as a duplicate of a listed one is not a row of its own: its reason is on the listed company. Closed outcomes: loaded, actor_forbidden, role_not_found. Writes nothing.';

-- ---------------------------------------------------------------------------
-- 9. Web doors
-- ---------------------------------------------------------------------------

-- Refresh: a Member asks for a new build. The Company is shared and the Role locked
-- for no key update in the order the switch and the cycle request use, so two
-- requests for one Role are serialized and the second finds the first's build. A
-- Role has one active build: a request made while one runs answers with it and
-- writes nothing. A repeat of a finished request answers before any check of the
-- Role as it is now.
create function private.request_autonomous_sourcing_target_list_build(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  build_id uuid,
  outbox_event_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  queued record;
  request_scope text;
  request_hash text;
  refusal text;
  requested_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, false;
    return;
  end if;

  if p_role_id is null or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid, false;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;
  perform 1 from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  perform 1 from app.company_brains as company_brain_row
  where company_brain_row.company_id = company_record.id
  for share;

  request_scope := 'autonomous_sourcing.target_list:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'request_autonomous_sourcing_target_list_build',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_target_list_build' then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
    return;
  end if;

  refusal := private.autonomous_sourcing_target_list_build_blocker(p_role_id);
  -- A build that is running is answered with, whatever the cap says now.
  if refusal is not null and not (
    refusal = 'monthly_cap_reached' and exists (
      select 1 from app.autonomous_sourcing_target_list_builds as build_row
      where build_row.role_id = p_role_id
        and build_row.status in ('queued', 'researching', 'confirming'))
  ) then
    return query select refusal, null::uuid, null::uuid, false;
    return;
  end if;

  select queue_row.* into queued
  from private.queue_autonomous_sourcing_target_list_build(
    p_role_id, 'member_refresh', p_actor_member_id, p_correlation_id, false) as queue_row;
  if queued.build_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid, false;
    return;
  end if;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_target_list_build', queued.build_id,
    pg_catalog.jsonb_build_object('outboxEventId', queued.outbox_event_id),
    requested_time, requested_time, requested_time + interval '24 hours'
  );

  return query select
    case when queued.created then 'requested' else 'running' end::text,
    queued.build_id, queued.outbox_event_id, false;
end
$function$;

-- The Role's latest build and whether Refresh is allowed now. Writes nothing.
create function private.load_autonomous_sourcing_target_list_build(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, build_json jsonb, refresh_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  blocker text;
  summary jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  blocker := private.autonomous_sourcing_target_list_build_blocker(p_role_id);
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.role_id = p_role_id
  order by build_row.created_at desc, build_row.id desc
  limit 1;
  -- Pressing Refresh while a build runs shows the running build, so a cap that the
  -- running build's own reserve causes does not disable the button.
  if blocker = 'monthly_cap_reached'
    and build_record.status in ('queued', 'researching', 'confirming') then
    blocker := null;
  end if;

  if build_record.id is not null then
    select pg_catalog.jsonb_build_object(
      'buildId', build_record.id,
      'status', build_record.status,
      'triggerKind', build_record.trigger_kind,
      'errorCode', build_record.error_code,
      'cycleStartOutcome', build_record.cycle_start_outcome,
      'requestedAt', build_record.created_at,
      'completedAt', build_record.completed_at,
      'counts', pg_catalog.jsonb_build_object(
        'recommended', pg_catalog.count(*) filter (
          where proposal_row.kind = 'recommended'),
        'confirmed', pg_catalog.count(*) filter (
          where proposal_row.confirmation_status = 'confirmed'),
        'added', pg_catalog.count(*) filter (where proposal_row.merge_outcome = 'added'),
        'merged', pg_catalog.count(*) filter (where proposal_row.merge_outcome = 'merged'),
        'notConfirmed', pg_catalog.count(*) filter (
          where proposal_row.confirmation_status = 'not_confirmed'),
        'uncertain', pg_catalog.count(*) filter (
          where proposal_row.confirmation_status = 'uncertain'),
        'notChecked', pg_catalog.count(*) filter (
          where proposal_row.confirmation_status = 'not_checked'),
        'exclusionsAdded', pg_catalog.count(*) filter (
          where proposal_row.kind <> 'recommended' and proposal_row.exclusion_id is not null),
        'exclusionsSkipped', pg_catalog.count(*) filter (
          where proposal_row.kind <> 'recommended' and proposal_row.drop_code is not null)),
      'aiCostMicroUsd', build_record.ai_cost_micro_usd,
      'exaCostMicroUsd', coalesce((
        select pg_catalog.sum(lookup_row.cost_micro_usd)
        from app.autonomous_sourcing_company_lookups as lookup_row
        where lookup_row.role_id = build_record.role_id
          and lookup_row.proposal_id in (
            select inner_row.id from app.autonomous_sourcing_target_proposals as inner_row
            where inner_row.build_id = build_record.id)), 0))
    into summary
    from app.autonomous_sourcing_target_proposals as proposal_row
    where proposal_row.build_id = build_record.id;
  end if;

  return query select 'loaded'::text, summary,
    pg_catalog.jsonb_build_object('allowed', blocker is null, 'blocker', blocker);
end
$function$;

-- ---------------------------------------------------------------------------
-- 10. Worker doors. Lock order: Company and Role (only the doors that can end a
--     build), then build, job run, lookup, proposal, target. A cycle, when one is
--     taken, is taken before any of these.
-- ---------------------------------------------------------------------------

-- The proposals the agent returned, in a shape the record door can write. Names
-- are reduced to the company text rule and every length is bounded, so a stored
-- answer never fails a check after a paid call.
create function private.autonomous_sourcing_target_list_answer_is_valid(p_answer jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  entry jsonb;
  list_name text;
  maximum integer;
begin
  if p_answer is null or pg_catalog.jsonb_typeof(p_answer) <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_answer)) <> 4
    or not (p_answer ?& array[
      'recommended', 'clientAffiliates', 'antiPatternExclusions', 'droppedAntiPatterns'])
  then
    return false;
  end if;
  foreach list_name in array array[
    'recommended', 'clientAffiliates', 'antiPatternExclusions', 'droppedAntiPatterns'
  ] loop
    maximum := case list_name when 'clientAffiliates' then 20 else 40 end;
    if pg_catalog.jsonb_typeof(p_answer -> list_name) <> 'array'
      or pg_catalog.jsonb_array_length(p_answer -> list_name) > maximum then
      return false;
    end if;
    for entry in select value from pg_catalog.jsonb_array_elements(p_answer -> list_name)
    loop
      if pg_catalog.jsonb_typeof(entry) <> 'object'
        or pg_catalog.jsonb_typeof(entry -> 'name') is distinct from 'string'
        or pg_catalog.btrim(pg_catalog.left(
          private.autonomous_sourcing_company_text(entry ->> 'name'), 200)) = ''
        or pg_catalog.jsonb_typeof(entry -> 'domain') not in ('string', 'null')
        or (list_name = 'recommended' and (
          pg_catalog.jsonb_typeof(entry -> 'reason') is distinct from 'string'
          or pg_catalog.btrim(private.autonomous_sourcing_company_text(
            entry ->> 'reason')) = ''))
        or (list_name = 'clientAffiliates' and not coalesce(
          (entry ->> 'relation') = any (array['parent', 'subsidiary', 'sister']), false))
        or (list_name = 'antiPatternExclusions' and (
          pg_catalog.jsonb_typeof(entry -> 'antiPatternStableKey') is distinct from 'string'
          or pg_catalog.char_length(entry ->> 'antiPatternStableKey') not between 1 and 128))
      then
        return false;
      end if;
    end loop;
  end loop;
  return true;
end
$function$;

-- Claim: take the lease and settle whatever a crashed attempt left in flight. The
-- answer says where the build stands, so the worker never repeats paid work:
-- research not begun, interrupted (a run a crash left is failed and charged, and
-- never sent again) or settled. The lease is longer than the research call's own
-- five minutes and the workflows route's maximum duration, so a live step can
-- never outlive it.
create function private.claim_autonomous_sourcing_target_list_build(p_build_id uuid)
returns table (
  outcome text,
  role_id uuid,
  claim_token uuid,
  lease_expires_at timestamptz,
  build_status text,
  research_state text,
  pending_proposals_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  run_record app.ai_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  claimed_time timestamptz := pg_catalog.transaction_timestamp();
  state_value text;
  pending jsonb;
begin
  if p_build_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::timestamptz,
      null::text, null::text, null::jsonb;
    return;
  end if;
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  if build_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::timestamptz,
      null::text, null::text, null::jsonb;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
    and job_row.job_type = 'build-autonomous-sourcing-target-list-v1'
    and job_row.subject_type = 'autonomous_sourcing_target_list_build'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::timestamptz,
      null::text, null::text, null::jsonb;
    return;
  end if;

  if build_record.status in ('completed', 'failed')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, build_record.role_id, null::uuid,
      null::timestamptz, build_record.status, null::text, null::jsonb;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > claimed_time
  then
    return query select 'busy'::text, build_record.role_id, null::uuid,
      job_run_record.lease_expires_at, build_record.status, null::text, null::jsonb;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is not sent
  -- again.
  perform private.interrupt_autonomous_sourcing_target_list_build(build_record.id);

  if build_record.status = 'queued' then
    update app.autonomous_sourcing_target_list_builds as build_row set
      status = 'researching',
      started_at = claimed_time,
      lock_version = build_row.lock_version + 1,
      updated_at = claimed_time
    where build_row.id = build_record.id
    returning build_row.status into build_record.status;
  end if;
  update app.job_runs as job_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1,
    started_at = coalesce(job_row.started_at, claimed_time),
    heartbeat_at = claimed_time
  where job_row.id = job_run_record.id;

  if build_record.ai_run_id is null then
    state_value := 'not_begun';
  else
    select run_row.* into run_record from app.ai_runs as run_row
    where run_row.id = build_record.ai_run_id;
    state_value := case when run_record.status = 'succeeded'::app.work_status
      then 'settled' else 'interrupted' end;
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'proposalId', proposal_row.id,
      'name', proposal_row.name,
      'domain', proposal_row.domain,
      'queryText', pg_catalog.left(
        proposal_row.name || coalesce(' ' || proposal_row.domain, ''), 200))
    order by proposal_row.ordinal), '[]'::jsonb)
  into pending
  from app.autonomous_sourcing_target_proposals as proposal_row
  where proposal_row.build_id = build_record.id
    and proposal_row.kind = 'recommended'
    and proposal_row.confirmation_status = 'pending'
    and not exists (
      select 1 from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.proposal_id = proposal_row.id
        and lookup_row.status <> 'not_sent');

  return query select 'claimed'::text, build_record.role_id, new_claim_token,
    new_lease_expires_at, build_record.status, state_value, pending;
end
$function$;

-- Begin research: the one door between the claim and the paid agent call. It writes
-- the AI run as processing before the call, so a retry never sends the Role twice,
-- and returns the stored prompt and the bounded Brain and job description text the
-- build pinned. The text is cut on a word boundary at a margin past the limits the
-- model reads, because the caller masks personal data over what it receives and
-- only then cuts it.
create function private.begin_autonomous_sourcing_target_list_research(
  p_build_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  ai_run_id uuid,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  context_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  reserve bigint := private.autonomous_sourcing_build_reserve_micro_usd();
  effective_cap bigint;
  created_run_id uuid := pg_catalog.gen_random_uuid();
  role_brain_json jsonb;
  company_brain_json jsonb;
  job_description_text text;
  item_limit constant integer := 1256;
begin
  if p_build_id is null or p_claim_token is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  if build_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
  for update;

  if build_record.status <> 'researching'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  if build_record.ai_run_id is not null then
    return query select 'already_begun'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = build_record.role_id;
  if settings_record.role_id is null
    or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return query select 'not_enabled'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = build_record.role_id;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_target_companies'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null;
  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(build_record.role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(build_record.role_id)
    + reserve > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  -- At most twenty items to a Role Brain section, forty Company Brain items and
  -- twelve thousand characters of job description, each cut on a word boundary.
  -- Salary, selling points and the names of the client's people never leave the
  -- database.
  select pg_catalog.jsonb_build_object(
    'antiPatterns', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('stableKey', picked.stable_key, 'text', picked.item_text)
      order by picked.ordinal) filter (where picked.section = 'anti_pattern'),
      '[]'::jsonb),
    'locationRule', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (where picked.section = 'location_rule'),
      '[]'::jsonb),
    'mustHaves', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (where picked.section = 'must_have'),
      '[]'::jsonb),
    'niceToHaves', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (where picked.section = 'nice_to_have'),
      '[]'::jsonb),
    'seniority', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (where picked.section = 'seniority'),
      '[]'::jsonb),
    'targetBackgrounds', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (where picked.section = 'target_background'),
      '[]'::jsonb),
    'targetCompanies', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (where picked.section = 'target_company'),
      '[]'::jsonb))
  into role_brain_json
  from (
    select item_row.section, item_row.ordinal, item_row.stable_key,
      private.autonomous_sourcing_whole_words(item_row.display_text, item_limit)
        as item_text,
      pg_catalog.row_number() over (
        partition by item_row.section order by item_row.ordinal) as item_position
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = build_record.role_brain_version_id
      and item_row.section in (
        'anti_pattern', 'location_rule', 'must_have', 'nice_to_have', 'seniority',
        'target_background', 'target_company')
      and pg_catalog.btrim(item_row.display_text) <> ''
  ) as picked
  where picked.item_position <= 20;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('section', picked.section, 'text', picked.item_text)
    order by picked.section_rank, picked.ordinal), '[]'::jsonb)
  into company_brain_json
  from (
    select item_row.section, item_row.ordinal,
      pg_catalog.array_position(array[
        'what_they_do', 'customers_and_business_model', 'competitor',
        'stage_and_funding', 'technology_and_engineering', 'growth_and_momentum',
        'talent_source'], item_row.section) as section_rank,
      private.autonomous_sourcing_whole_words(item_row.display_text, item_limit)
        as item_text
    from app.company_brain_items as item_row
    where item_row.company_brain_version_id = build_record.company_brain_version_id
      and item_row.section in (
        'what_they_do', 'customers_and_business_model', 'competitor',
        'stage_and_funding', 'technology_and_engineering', 'growth_and_momentum',
        'talent_source')
      and pg_catalog.btrim(item_row.display_text) <> ''
    order by pg_catalog.array_position(array[
        'what_they_do', 'customers_and_business_model', 'competitor',
        'stage_and_funding', 'technology_and_engineering', 'growth_and_momentum',
        'talent_source'], item_row.section), item_row.ordinal
    limit 40
  ) as picked;

  select private.autonomous_sourcing_whole_words(
    nullif(pg_catalog.btrim(job_row.effective_text), ''), 12256)
  into job_description_text
  from app.job_description_versions as job_row
  where job_row.id = build_record.job_description_version_id
    and job_row.role_id = build_record.role_id;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at
  ) values (
    created_run_id, 'autonomous_sourcing_target_companies', prompt_record.id,
    prompt_record.provider, prompt_record.model_default,
    'processing'::app.work_status,
    'autonomous-sourcing-target-list:' || build_record.id::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'buildId', build_record.id,
      'roleId', build_record.role_id,
      'roleBrainVersionId', build_record.role_brain_version_id,
      'companyBrainVersionId', build_record.company_brain_version_id,
      'jobDescriptionVersionId', build_record.job_description_version_id,
      'promptVersionId', prompt_record.id),
    pg_catalog.transaction_timestamp()
  );
  update app.autonomous_sourcing_target_list_builds as build_row set
    ai_run_id = created_run_id,
    prompt_version_id = prompt_record.id,
    lock_version = build_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where build_row.id = build_record.id;

  return query select 'admitted'::text, created_run_id, prompt_record.id,
    prompt_record.model_default, prompt_record.prompt_template,
    prompt_record.output_schema_json, prompt_record.reasoning_effort,
    pg_catalog.jsonb_build_object(
      'roleTitle', role_record.title,
      'client', pg_catalog.jsonb_build_object(
        'name', company_record.name,
        'domain', company_record.primary_domain::pg_catalog.text),
      'roleBrain', role_brain_json,
      'companyBrain', company_brain_json,
      'jobDescription', job_description_text);
end
$function$;

-- Record: settle the one agent call and its cost, and keep every proposal before
-- anything is sent to Exa. The provider was paid whatever the answer was, so no
-- claim is checked and a stopped or taken-over attempt keeps its result. A call
-- that failed ends the build, which opens the first cycle when it was asked to, so
-- that path takes the Company and the Role before the build.
create function private.record_autonomous_sourcing_target_list_proposals(
  p_build_id uuid,
  p_ai_run_id uuid,
  p_outcome text,
  p_answer_json jsonb,
  p_error_code text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (
  outcome text,
  recommended_count integer,
  exclusions_added integer,
  exclusions_skipped integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  run_record app.ai_runs%rowtype;
  company_id_value uuid;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  was_open boolean;
  charged bigint;
  failure_code text;
  entry jsonb;
  entry_position integer;
  written text;
  added_total integer := 0;
  skipped_total integer := 0;
  recommended_total integer := 0;
  name_value text;
  domain_value text;
  excluded_by_rule boolean;
  exclusion_count integer;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  if p_build_id is null or p_ai_run_id is null
    or p_outcome is null
    or p_outcome not in (
      'succeeded', 'output_invalid', 'protected_attribute', 'provider_failed',
      'agent_unavailable')
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or (p_outcome = 'succeeded' and (
      p_error_code is not null
      or not private.autonomous_sourcing_target_list_answer_is_valid(p_answer_json)))
    or (p_outcome <> 'succeeded' and p_answer_json is not null)
    or (p_outcome in ('output_invalid', 'protected_attribute') and p_error_code is not null)
    or (p_outcome = 'provider_failed' and (p_error_code is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied',
      'provider_rate_limited', 'provider_refused', 'provider_timeout',
      'provider_unavailable', 'provider_unknown_failure', 'provider_incomplete',
      'search_missing')))
    or (p_outcome = 'agent_unavailable' and (p_error_code is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied')))
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id;
  if build_record.id is null or build_record.ai_run_id is distinct from p_ai_run_id then
    return query select 'not_found'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  -- A failed call ends the build and may open the first cycle, so the Company and
  -- the Role are held before the build, as every door that opens a cycle holds them.
  if p_outcome <> 'succeeded' then
    select role_row.company_id into company_id_value
    from app.roles as role_row
    where role_row.id = build_record.role_id;
    perform 1 from app.companies as company_row
    where company_row.id = company_id_value
    for share;
    perform 1 from app.roles as role_row
    where role_row.id = build_record.role_id
    for no key update;
  end if;

  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
  for update;
  select run_row.* into run_record
  from app.ai_runs as run_row
  where run_row.id = p_ai_run_id
    and run_row.capability = 'autonomous_sourcing_target_companies'
  for update;
  if run_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  -- A call that already settled, here or by an interrupt, is not charged or
  -- written again.
  if run_record.status not in ('pending'::app.work_status, 'processing'::app.work_status)
  then
    return query select 'replayed'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  if build_record.status <> 'researching' then
    return query select 'stale'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  was_open := private.ai_run_is_open(p_ai_run_id);
  failure_code := case p_outcome
    when 'succeeded' then null
    when 'output_invalid' then 'output_invalid'
    when 'protected_attribute' then 'protected_attribute'
    else p_error_code end;
  update app.ai_runs as run_row set
    status = case when p_outcome = 'succeeded'
      then 'succeeded'::app.work_status else 'failed'::app.work_status end,
    output_schema_version = case when p_outcome = 'succeeded' then 1 else null end,
    error_code = failure_code,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    completed_at = settled_time
  where run_row.id = p_ai_run_id;
  charged := case
    when p_ai_cost_calculation_status = 'calculated' then p_ai_cost_micro_usd
    when p_outcome = 'agent_unavailable' then 0
    else private.autonomous_sourcing_build_reserve_micro_usd() end;
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
  update app.autonomous_sourcing_target_list_builds as build_row set
    ai_cost_micro_usd = least(build_row.ai_cost_micro_usd + charged, 1000000000),
    lock_version = build_row.lock_version + 1,
    updated_at = settled_time
  where build_row.id = build_record.id;

  if p_outcome <> 'succeeded' then
    perform private.finish_autonomous_sourcing_target_list_build(
      build_record.id, 'failed', failure_code, 'failed');
    return query select 'recorded'::text, 0, 0, 0;
    return;
  end if;

  -- The Role's open cycles are locked before anything an exclusion can settle, in
  -- the order the member exclusion door takes them.
  exclusion_count := pg_catalog.jsonb_array_length(p_answer_json -> 'clientAffiliates')
    + pg_catalog.jsonb_array_length(p_answer_json -> 'antiPatternExclusions')
    + pg_catalog.jsonb_array_length(p_answer_json -> 'droppedAntiPatterns');
  if exclusion_count > 0 then
    perform 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = build_record.role_id
      and cycle_row.status not in ('completed', 'failed')
    order by cycle_row.id
    for update;
  end if;

  -- The companies the agent says the Role must never search come first, so a
  -- recommendation they cover is never looked up.
  entry_position := 0;
  for entry in select value from pg_catalog.jsonb_array_elements(
    p_answer_json -> 'clientAffiliates') loop
    entry_position := entry_position + 1;
    written := private.write_autonomous_sourcing_agent_exclusion(
      build_record.id, build_record.role_id, build_record.role_brain_version_id,
      'client_affiliate', entry_position, entry ->> 'name', entry ->> 'domain',
      entry ->> 'relation', null);
    if written = 'added' then added_total := added_total + 1;
    else skipped_total := skipped_total + 1; end if;
  end loop;
  entry_position := 0;
  for entry in select value from pg_catalog.jsonb_array_elements(
    p_answer_json -> 'antiPatternExclusions') loop
    entry_position := entry_position + 1;
    written := private.write_autonomous_sourcing_agent_exclusion(
      build_record.id, build_record.role_id, build_record.role_brain_version_id,
      'anti_pattern_exclusion', entry_position, entry ->> 'name', entry ->> 'domain',
      null, entry ->> 'antiPatternStableKey');
    if written = 'added' then added_total := added_total + 1;
    else skipped_total := skipped_total + 1; end if;
  end loop;
  -- An entry whose reference was not one of the items the agent was shown.
  for entry in select value from pg_catalog.jsonb_array_elements(
    p_answer_json -> 'droppedAntiPatterns') loop
    entry_position := entry_position + 1;
    written := private.write_autonomous_sourcing_agent_exclusion(
      build_record.id, build_record.role_id, build_record.role_brain_version_id,
      'anti_pattern_exclusion', entry_position, entry ->> 'name', entry ->> 'domain',
      null, null);
    skipped_total := skipped_total + 1;
  end loop;

  entry_position := 0;
  for entry in select value from pg_catalog.jsonb_array_elements(
    p_answer_json -> 'recommended') loop
    entry_position := entry_position + 1;
    recommended_total := recommended_total + 1;
    name_value := pg_catalog.btrim(pg_catalog.left(
      private.autonomous_sourcing_company_text(entry ->> 'name'), 200));
    domain_value := private.autonomous_sourcing_company_domain_key(entry ->> 'domain');
    select exists (
      select 1 from app.autonomous_sourcing_exclusions as exclusion_row
      where exclusion_row.role_id = build_record.role_id
        and exclusion_row.lifted_at is null
        and private.autonomous_sourcing_exclusion_matches(
          exclusion_row.target_company_id, exclusion_row.provider_company_id,
          exclusion_row.domain, exclusion_row.name_key, null, null, domain_value,
          name_value, null))
    into excluded_by_rule;
    insert into app.autonomous_sourcing_target_proposals (
      role_id, build_id, kind, ordinal, name, domain, reason, confirmation_status,
      drop_code, created_at, updated_at
    ) values (
      build_record.role_id, build_record.id, 'recommended', entry_position, name_value,
      domain_value,
      pg_catalog.left(private.autonomous_sourcing_company_text(entry ->> 'reason'), 300),
      case when excluded_by_rule then 'not_checked' else 'pending' end,
      case when excluded_by_rule then 'company_excluded' end,
      settled_time, settled_time);
  end loop;

  update app.autonomous_sourcing_target_list_builds as build_row set
    status = 'confirming',
    lock_version = build_row.lock_version + 1,
    updated_at = settled_time
  where build_row.id = build_record.id;
  return query select 'recorded'::text, recommended_total, added_total, skipped_total;
end
$function$;

-- Begin a proposal's lookup: the one door between the shared Exa gate and the
-- provider. It writes the dispatching row, so a proposal is never sent twice. A
-- name an exclusion now covers is never sent, and the caps count everything the
-- Role has in flight.
create function private.begin_autonomous_sourcing_proposal_lookup(
  p_build_id uuid,
  p_claim_token uuid,
  p_proposal_id uuid,
  p_skip_reason text
)
returns table (outcome text, lookup_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  proposal_record app.autonomous_sourcing_target_proposals%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  lookup_price bigint :=
    private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb);
  effective_cap bigint;
  created_lookup_id uuid := pg_catalog.gen_random_uuid();
  settled_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_build_id is null or p_claim_token is null or p_proposal_id is null
    or (p_skip_reason is not null and p_skip_reason <> 'query_refused') then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  if build_record.id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
  for update;
  if build_record.status <> 'confirming'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  select proposal_row.* into proposal_record
  from app.autonomous_sourcing_target_proposals as proposal_row
  where proposal_row.id = p_proposal_id
    and proposal_row.build_id = build_record.id
    and proposal_row.kind = 'recommended'
  for update;
  if proposal_record.id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if proposal_record.confirmation_status <> 'pending' or exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.proposal_id = proposal_record.id
      and lookup_row.status <> 'not_sent'
  ) then
    return query select 'already_dispatched'::text, null::uuid;
    return;
  end if;

  -- A refused query is never sent, so it costs nothing and needs no cap check.
  if p_skip_reason = 'query_refused' then
    update app.autonomous_sourcing_target_proposals as proposal_row set
      confirmation_status = 'not_confirmed',
      drop_code = 'query_refused',
      updated_at = settled_time
    where proposal_row.id = proposal_record.id;
    return query select 'skipped'::text, null::uuid;
    return;
  end if;

  if exists (
    select 1 from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = build_record.role_id
      and exclusion_row.lifted_at is null
      and private.autonomous_sourcing_exclusion_matches(
        exclusion_row.target_company_id, exclusion_row.provider_company_id,
        exclusion_row.domain, exclusion_row.name_key, null, null,
        proposal_record.domain, proposal_record.name, null)
  ) then
    update app.autonomous_sourcing_target_proposals as proposal_row set
      confirmation_status = 'not_checked',
      drop_code = 'company_excluded',
      updated_at = settled_time
    where proposal_row.id = proposal_record.id;
    return query select 'company_excluded'::text, null::uuid;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = build_record.role_id;
  if settings_record.role_id is null
    or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return query select 'not_enabled'::text, null::uuid;
    return;
  end if;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = build_record.role_id;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid;
    return;
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(build_record.role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(build_record.role_id)
    + lookup_price > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid;
    return;
  end if;

  insert into app.autonomous_sourcing_company_lookups (
    id, role_id, cycle_id, target_company_id, proposal_id, query_text, status
  ) values (
    created_lookup_id, build_record.role_id, null, null, proposal_record.id,
    pg_catalog.left(
      proposal_record.name || coalesce(' ' || proposal_record.domain, ''), 200),
    'dispatching'
  );
  return query select 'admitted'::text, created_lookup_id;
end
$function$;

-- Hands the job back after a research or confirmation step, so the next step
-- claims cleanly. Nothing else changes.
create function private.release_autonomous_sourcing_target_list_build(
  p_build_id uuid,
  p_claim_token uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_build_id is null or p_claim_token is null then
    return query select 'stale'::text;
    return;
  end if;
  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  if build_record.id is null then
    return query select 'stale'::text;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
  for update;
  if build_record.status in ('completed', 'failed')
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;
  update app.job_runs as job_row set
    status = 'pending'::app.work_status,
    claim_token = null,
    lease_expires_at = null,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_row.id = job_run_record.id;
  return query select 'released'::text;
end
$function$;

-- Ends a build whose confirmations are done. The Company and the Role are held
-- before the build, because the build may open the Role's first cycle.
create function private.complete_autonomous_sourcing_target_list_build(
  p_build_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  cycle_start_outcome text,
  added_count integer,
  merged_count integer,
  not_confirmed_count integer,
  not_checked_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  company_id_value uuid;
  finished record;
begin
  if p_build_id is null or p_claim_token is null then
    return query select 'stale'::text, null::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;
  select role_row.company_id into company_id_value
  from app.autonomous_sourcing_target_list_builds as build_row
  join app.roles as role_row on role_row.id = build_row.role_id
  where build_row.id = p_build_id;
  if company_id_value is null then
    return query select 'not_found'::text, null::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;
  perform 1 from app.companies as company_row
  where company_row.id = company_id_value
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = (select build_row.role_id
    from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.id = p_build_id)
  for no key update;

  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
  for update;

  if build_record.status = 'completed' then
    return query select 'replayed'::text, build_record.cycle_start_outcome, null::integer,
      null::integer, null::integer, null::integer;
    return;
  end if;
  if build_record.status = 'failed'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;
  if build_record.status <> 'confirming' then
    return query select 'invalid_state'::text, null::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select finish_row.* into finished
  from private.finish_autonomous_sourcing_target_list_build(
    build_record.id, 'completed', null, 'succeeded') as finish_row;
  return query select 'completed'::text, finished.cycle_start_outcome,
    finished.added_count, finished.merged_count, finished.not_confirmed_count,
    finished.not_checked_count;
end
$function$;

-- Ends a build that cannot continue, with a closed reason. Whatever it did before
-- stays: the confirmed names are merged and the first cycle still opens from the
-- list that exists.
create function private.fail_autonomous_sourcing_target_list_build(
  p_build_id uuid,
  p_claim_token uuid,
  p_error_code text
)
returns table (outcome text, cycle_start_outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  company_id_value uuid;
  finished record;
begin
  if p_build_id is null or p_claim_token is null or p_error_code is null
    or p_error_code not in (
      'not_enabled', 'role_inactive', 'prompt_unavailable', 'monthly_cap_reached',
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied',
      'provider_rate_limited', 'provider_refused', 'provider_timeout',
      'provider_unavailable', 'provider_unknown_failure', 'provider_incomplete',
      'search_missing', 'output_invalid', 'protected_attribute',
      'research_interrupted')
  then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;
  select role_row.company_id into company_id_value
  from app.autonomous_sourcing_target_list_builds as build_row
  join app.roles as role_row on role_row.id = build_row.role_id
  where build_row.id = p_build_id;
  if company_id_value is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  perform 1 from app.companies as company_row
  where company_row.id = company_id_value
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = (select build_row.role_id
    from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.id = p_build_id)
  for no key update;

  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
  for update;

  if build_record.status = 'failed' then
    return query select 'replayed'::text, build_record.cycle_start_outcome;
    return;
  end if;
  if build_record.status = 'completed'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::text;
    return;
  end if;

  select finish_row.* into finished
  from private.finish_autonomous_sourcing_target_list_build(
    build_record.id, 'failed', p_error_code, 'failed') as finish_row;
  return query select 'failed'::text, finished.cycle_start_outcome;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that
-- finishes wins and an abandoned final claim becomes visible as retries exhausted.
-- What a crash left in flight is settled first, and the first cycle still opens.
create function private.dead_letter_autonomous_sourcing_target_list_build(
  p_build_id uuid
)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  job_run_record app.job_runs%rowtype;
  company_id_value uuid;
begin
  if p_build_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select role_row.company_id into company_id_value
  from app.autonomous_sourcing_target_list_builds as build_row
  join app.roles as role_row on role_row.id = build_row.role_id
  where build_row.id = p_build_id;
  if company_id_value is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  perform 1 from app.companies as company_row
  where company_row.id = company_id_value
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = (select build_row.role_id
    from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.id = p_build_id)
  for no key update;

  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = build_record.job_run_id
  for update;

  if build_record.status in ('completed', 'failed')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_run_record.lease_expires_at;
    return;
  end if;

  perform private.finish_autonomous_sourcing_target_list_build(
    build_record.id, 'failed', 'workflow_retries_exhausted', 'dead_lettered');
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 11. Comments, grants and checks
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_whole_words(text, integer) is
  'PRO-644. A text whole, or cut on a word boundary at the limit, so a caller that masks personal data before it cuts never receives half of an address or a number. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_build_reserve_micro_usd() is
  'PRO-644. What one agent call holds against the Role''s monthly cap until its cost is known, and is charged when the cost is unknown or lost to a crash: 500000 millionths of a US dollar. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_target_list_build_blocker(uuid) is
  'PRO-644. Why a Role cannot start a target list build now, or null: not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing or monthly_cap_reached (month spend plus everything in flight plus the build reserve). Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_target_list_build_inputs_stale(uuid, uuid) is
  'PRO-644. True when the engine is on and no build of the Role, of any status, has read the Role Brain version given, the Company Brain''s current version and the Role''s current job description. Helper, granted to no runtime.';
comment on function private.queue_autonomous_sourcing_target_list_build(
  uuid, text, uuid, uuid, boolean, uuid) is
  'PRO-644. The single producer of the target list build event. Pins the inputs and writes the outbox event, the job run, the build and one audit row of identifiers; returns the active build instead when the Role has one, marking it to open the first cycle when asked. The caller holds the Role. Helper, granted to no runtime.';
comment on function private.open_autonomous_sourcing_cycle(uuid, uuid, text) is
  'PRO-644. Opens a Role''s cycle outside a Member''s request, attributed to the Member who switched the engine on, through the same gate as the request door: outbox event, job run, cycle and audit row. Returns opened with the cycle, or the gate''s reason. The caller holds the Company and the Role. Helper, granted to no runtime.';
comment on function private.interrupt_autonomous_sourcing_target_list_build(uuid) is
  'PRO-644. Settles what a crashed build left in flight so it is never sent again: a research run still processing fails as interrupted and is charged the reserve, and a proposal lookup left dispatching becomes interrupted at the standard price with its proposal uncertain. The caller holds the build and its job run. Helper, granted to no runtime.';
comment on function private.settle_autonomous_sourcing_exclusion_effects(uuid, uuid[]) is
  'PRO-644. What a new exclusion does to unpaid work in the Role''s open cycles: a persona not yet drafted is settled as not reached, a search not yet sent is not sent. The caller holds the open cycles. Helper, granted to no runtime.';
comment on function private.write_autonomous_sourcing_agent_exclusion(
  uuid, uuid, uuid, text, integer, text, text, text, text) is
  'PRO-644. Writes one affiliate or anti-pattern company of a build as an agent exclusion with its proposal row and an audit row, or records why it was skipped: unknown_anti_pattern, name_invalid, already_excluded, exclusion_lifted (a Member''s lift is never undone) or listed_by_member. Returns added or the drop code. The caller holds the Role''s open cycles. Helper, granted to no runtime.';
comment on function private.merge_autonomous_sourcing_target_list_build(uuid) is
  'PRO-644. Idempotent. Merges a build''s confirmed proposals into the Role''s list in the agent''s order: a listed company gets a recommended source only, a new one is added queued, one a Member removed or an exclusion covers is dropped, a repeat in the build is dropped, and earlier recommendations the build did not repeat follow it. Never writes a column of an existing target. Helper, granted to no runtime.';
comment on function private.finish_autonomous_sourcing_target_list_build(
  uuid, text, text, text) is
  'PRO-644. Ends a build: settles what a crash left in flight, marks the unanswered proposals not checked, merges, ends the build and its job run, opens the first cycle when asked and stores the gate''s answer, and writes one audit row of identifiers and counts. The caller holds the Company, the Role, the build and its job run. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_target_list_answer_is_valid(jsonb) is
  'PRO-644. Whether the agent''s resolved answer has the shape the record door writes, with every list within its limit. Helper, granted to no runtime.';

comment on function private.request_autonomous_sourcing_target_list_build(
  uuid, uuid, uuid, uuid, uuid) is
  'PRO-644. Web only. A Member asks for a new target list build for a Role. Refused, with nothing written, when the engine is off or paused, the Role or its Brains are not ready, or the build reserve would pass the monthly cap. A Role has one active build: a request made while one runs answers with it. An accepted request writes the build, its job run, the outbox event, an audit row and an idempotency record in one transaction. Closed outcomes: requested, running, replayed, actor_forbidden, invalid_request, role_not_found, role_inactive, not_enabled, paused, role_brain_not_approved, company_brain_missing, monthly_cap_reached, idempotency_conflict.';
comment on function private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid) is
  'PRO-644. Web only. A Role''s latest build with its counts, its cost and how it ended, and whether Refresh is allowed now. Holds no company text. Closed outcomes: loaded, actor_forbidden, role_not_found. Writes nothing.';
comment on function private.claim_autonomous_sourcing_target_list_build(uuid) is
  'PRO-644. Worker only. Takes the lease on a build and settles what a lapsed claim left in flight, so a call is never sent again. Reports whether research is not begun, interrupted or settled, and the proposals still to confirm. Closed outcomes: claimed, busy, stale, not_found.';
comment on function private.begin_autonomous_sourcing_target_list_research(uuid, uuid) is
  'PRO-644. Worker only. Writes the processing AI run that fences the one paid agent call, after the claim, the switch, the Role, the prompt and the monthly cap (month spend plus everything in flight plus the reserve), and returns the stored prompt with the bounded Brain and job description text the build pinned. Closed outcomes: admitted, already_begun, stale, invalid_request, not_found, not_enabled, role_inactive, prompt_unavailable, monthly_cap_reached.';
comment on function private.record_autonomous_sourcing_target_list_proposals(
  uuid, uuid, text, jsonb, text, integer, integer, bigint, text) is
  'PRO-644. Worker only. Settles the agent call and its cost, not fenced by the claim because the provider was paid either way, and keeps every proposal and every exclusion before any Exa call. A call that failed ends the build. Closed outcomes: recorded, replayed, stale, invalid_request, not_found.';
comment on function private.begin_autonomous_sourcing_proposal_lookup(uuid, uuid, uuid, text) is
  'PRO-644. Worker only. Writes the dispatching lookup that fences the one paid call for a recommended proposal, after the claim, the proposal''s state, an exclusion, the Role and the monthly cap. Closed outcomes: admitted, skipped, already_dispatched, stale, invalid_request, not_found, company_excluded, not_enabled, role_inactive, monthly_cap_reached.';
comment on function private.release_autonomous_sourcing_target_list_build(uuid, uuid) is
  'PRO-644. Worker only. Hands the job back after a step so the next step claims cleanly. Closed outcomes: released, stale.';
comment on function private.complete_autonomous_sourcing_target_list_build(uuid, uuid) is
  'PRO-644. Worker only. Ends a build whose confirmations are done: marks the unanswered proposals not checked, merges, and opens the first cycle when asked. Closed outcomes: completed, replayed, stale, invalid_state, not_found.';
comment on function private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text) is
  'PRO-644. Worker only. Ends a build that cannot continue with a closed reason; the confirmed names are still merged and the first cycle still opens. Closed outcomes: failed, replayed, stale, invalid_request, not_found.';
comment on function private.dead_letter_autonomous_sourcing_target_list_build(uuid) is
  'PRO-644. Worker only. Ends a build whose retries are exhausted: a live lease is waited out, what a crash left in flight is settled, the confirmed names are merged and the first cycle still opens. Closed outcomes: dead_lettered, replayed, busy, not_found.';

revoke all privileges on function
  private.autonomous_sourcing_whole_words(text, integer),
  private.autonomous_sourcing_build_reserve_micro_usd(),
  private.autonomous_sourcing_target_list_build_blocker(uuid),
  private.autonomous_sourcing_target_list_build_inputs_stale(uuid, uuid),
  private.queue_autonomous_sourcing_target_list_build(
    uuid, text, uuid, uuid, boolean, uuid),
  private.open_autonomous_sourcing_cycle(uuid, uuid, text),
  private.interrupt_autonomous_sourcing_target_list_build(uuid),
  private.settle_autonomous_sourcing_exclusion_effects(uuid, uuid[]),
  private.write_autonomous_sourcing_agent_exclusion(
    uuid, uuid, uuid, text, integer, text, text, text, text),
  private.merge_autonomous_sourcing_target_list_build(uuid),
  private.finish_autonomous_sourcing_target_list_build(uuid, text, text, text),
  private.autonomous_sourcing_target_list_answer_is_valid(jsonb),
  private.request_autonomous_sourcing_target_list_build(uuid, uuid, uuid, uuid, uuid),
  private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid),
  private.claim_autonomous_sourcing_target_list_build(uuid),
  private.begin_autonomous_sourcing_target_list_research(uuid, uuid),
  private.record_autonomous_sourcing_target_list_proposals(
    uuid, uuid, text, jsonb, text, integer, integer, bigint, text),
  private.begin_autonomous_sourcing_proposal_lookup(uuid, uuid, uuid, text),
  private.release_autonomous_sourcing_target_list_build(uuid, uuid),
  private.complete_autonomous_sourcing_target_list_build(uuid, uuid),
  private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_target_list_build(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.request_autonomous_sourcing_target_list_build(uuid, uuid, uuid, uuid, uuid),
  private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid)
to provena_web;
grant execute on function
  private.claim_autonomous_sourcing_target_list_build(uuid),
  private.begin_autonomous_sourcing_target_list_research(uuid, uuid),
  private.record_autonomous_sourcing_target_list_proposals(
    uuid, uuid, text, jsonb, text, integer, integer, bigint, text),
  private.begin_autonomous_sourcing_proposal_lookup(uuid, uuid, uuid, text),
  private.release_autonomous_sourcing_target_list_build(uuid, uuid),
  private.complete_autonomous_sourcing_target_list_build(uuid, uuid),
  private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_target_list_build(uuid)
to provena_worker;

do $check$
declare
  door text;
  helper text;
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_list_builds') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_proposals') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_list_builds_one_active_key')
      is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_company_lookups_proposal_key')
      is null
    or not exists (
      select 1 from pg_catalog.pg_class as class_row
      where class_row.oid in (
        'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass,
        'app.autonomous_sourcing_target_proposals'::pg_catalog.regclass)
        and not class_row.relrowsecurity)
      is false
    or (select attribute_row.attnotnull
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass
        and attribute_row.attname = 'target_company_id')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'job_runs_autonomous_sourcing_target_list_shape_check'
        and constraint_row.convalidated)
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'))
      not like '%queue_autonomous_sourcing_target_list_build%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.claim_autonomous_sourcing_cycle(uuid)'))
      not like '%autonomous_sourcing_target_list_build_inputs_stale%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.autonomous_sourcing_cycle_blocker(uuid)'))
      not like '%source_group <> ''mentioned''%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)'))
      not like '%duplicate_company%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)'))
      not like '%proposal_id%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.autonomous_sourcing_month_spend_micro_usd(uuid)'))
      not like '%ai_cost_micro_usd%' then
    raise exception 'The autonomous sourcing target list build objects are incomplete.';
  end if;

  -- No helper is callable by a runtime role.
  foreach helper in array array[
    'private.autonomous_sourcing_whole_words(text,integer)',
    'private.autonomous_sourcing_build_reserve_micro_usd()',
    'private.autonomous_sourcing_target_list_build_blocker(uuid)',
    'private.autonomous_sourcing_target_list_build_inputs_stale(uuid,uuid)',
    'private.queue_autonomous_sourcing_target_list_build(uuid,text,uuid,uuid,boolean,uuid)',
    'private.open_autonomous_sourcing_cycle(uuid,uuid,text)',
    'private.interrupt_autonomous_sourcing_target_list_build(uuid)',
    'private.settle_autonomous_sourcing_exclusion_effects(uuid,uuid[])',
    'private.write_autonomous_sourcing_agent_exclusion(uuid,uuid,uuid,text,integer,text,text,text,text)',
    'private.merge_autonomous_sourcing_target_list_build(uuid)',
    'private.finish_autonomous_sourcing_target_list_build(uuid,text,text,text)',
    'private.autonomous_sourcing_target_list_answer_is_valid(jsonb)',
    'private.autonomous_sourcing_month_spend_micro_usd(uuid)',
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A target list build helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  -- The two web doors are web only.
  foreach door in array array[
    'private.request_autonomous_sourcing_target_list_build(uuid,uuid,uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_target_list_build(uuid,uuid,uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) or not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
      raise exception 'A target list build web door is not web only: %', door;
    end if;
  end loop;

  -- The eight worker doors are worker only, and the redefined record door keeps
  -- its worker grant.
  foreach door in array array[
    'private.claim_autonomous_sourcing_target_list_build(uuid)',
    'private.begin_autonomous_sourcing_target_list_research(uuid,uuid)',
    'private.record_autonomous_sourcing_target_list_proposals(uuid,uuid,text,jsonb,text,integer,integer,bigint,text)',
    'private.begin_autonomous_sourcing_proposal_lookup(uuid,uuid,uuid,text)',
    'private.release_autonomous_sourcing_target_list_build(uuid,uuid)',
    'private.complete_autonomous_sourcing_target_list_build(uuid,uuid)',
    'private.fail_autonomous_sourcing_target_list_build(uuid,uuid,text)',
    'private.dead_letter_autonomous_sourcing_target_list_build(uuid)',
    'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) or not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'A target list build worker door is not worker only: %', door;
    end if;
  end loop;
end
$check$;

-- A new web door pair and eight new worker doors the new web and worker builds
-- call, so the head and both runtime minimums move to this revision. Nothing is
-- dropped, renamed or re-signed: replaced bodies keep every signature, result
-- shape and outcome set, the only loosened column is a lookup's target (which no
-- deployed reader requires, because every row a deployed build writes still has
-- one), the new checks bind columns no deployed writer sets, and no stored data
-- becomes unreadable. A deployed worker never claims the new event type, so a
-- build waits for the new worker instead of being lost. So the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261121073846', '20261117030958', null);

reset search_path;
reset role;

commit;
