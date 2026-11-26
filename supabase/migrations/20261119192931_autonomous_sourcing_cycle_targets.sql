begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-632. A Member starts one cycle for a Role, and the engine turns the target
-- companies of the Role's approved Role Brain into an identified list: each new
-- company is looked up once in Exa, and a company Exa cannot identify is kept as
-- not found and never searched. The cycle ends after the list is built; personas,
-- searches and judging are later tickets.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.role_brain_items') is null
    or pg_catalog.to_regclass('app.job_runs') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.sourcing_runs') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure(
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.exa_variant_price_micro_usd(jsonb)') is null then
    raise exception 'An object the autonomous sourcing cycle relies on is missing.';
  end if;
  -- Two cycle columns are added not null and the new target checks describe
  -- every row, and no door before this migration writes a cycle or a target.
  if exists (select 1 from app.autonomous_sourcing_cycles)
    or exists (select 1 from app.autonomous_sourcing_target_companies) then
    raise exception 'Autonomous sourcing cycles or target companies already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Cycles: the Role Brain version they read, their job run and why one stopped
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_cycles
  add column role_brain_version_id uuid not null,
  add column job_run_id uuid not null,
  add column stop_reason text,
  add constraint autonomous_sourcing_cycles_role_brain_version_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  add constraint autonomous_sourcing_cycles_job_run_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  add constraint autonomous_sourcing_cycles_job_run_key unique (job_run_id),
  add constraint autonomous_sourcing_cycles_stop_reason_check check (
    stop_reason is null or stop_reason in (
      'not_enabled', 'role_inactive', 'cycle_cap_reached', 'monthly_cap_reached',
      'provider_rate_limited', 'provider_unavailable', 'lookup_budget_exhausted')),
  add constraint autonomous_sourcing_cycles_stop_completed_check check (
    stop_reason is null or status = 'completed');

comment on column app.autonomous_sourcing_cycles.role_brain_version_id is
  'PRO-632. The approved Role Brain version the cycle was opened against, from role_brains.latest_approved_version_id. Only its target_company items become mentioned targets, so a later edit or approval never changes what the cycle read.';
comment on column app.autonomous_sourcing_cycles.job_run_id is
  'PRO-632. The run-autonomous-sourcing-cycle-v1 job run that holds the worker lease, the retry count and the output counts. One job run per cycle.';
comment on column app.autonomous_sourcing_cycles.stop_reason is
  'PRO-632. Why a completed cycle ended before it did all its work, without failing: the switch was turned off, the Role stopped being active, a cap was reached, the provider refused or was not configured, or the lookup rounds ran out. Null for a cycle that did everything or has not ended. Set only on a completed cycle.';

create index autonomous_sourcing_cycles_role_created_idx
  on app.autonomous_sourcing_cycles (role_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Target companies: the item a mentioned company came from
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_target_companies
  add column source_text text,
  add column source_key text,
  add column mentioned_in_role_brain_version_id uuid,
  add column status_reason text,
  add constraint autonomous_sourcing_target_companies_mentioned_version_fkey
    foreign key (mentioned_in_role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  add constraint autonomous_sourcing_target_companies_source_text_check check (
    source_text is null or pg_catalog.char_length(source_text) between 1 and 1000),
  add constraint autonomous_sourcing_target_companies_source_key_check check (
    source_key is null or source_key ~ '^[0-9a-f]{64}$'),
  add constraint autonomous_sourcing_target_companies_status_reason_check check (
    status_reason is null or status_reason in (
      'no_match', 'lookup_failed', 'lookup_ambiguous', 'lookup_interrupted',
      'query_refused', 'duplicate_company')),
  add constraint autonomous_sourcing_target_companies_reason_status_check check (
    status_reason is null or status in ('not_found', 'dropped')),
  add constraint autonomous_sourcing_target_companies_mentioned_source_check check (
    (source_group = 'mentioned'
      and source_text is not null and source_key is not null
      and mentioned_in_role_brain_version_id is not null)
    or (source_group <> 'mentioned'
      and source_text is null and source_key is null
      and mentioned_in_role_brain_version_id is null)),
  add constraint autonomous_sourcing_target_companies_identified_check check (
    status not in ('queued', 'searching', 'exhausted') or provider_company_id is not null),
  add constraint autonomous_sourcing_target_companies_provider_length_check check (
    provider_company_id is null
    or pg_catalog.char_length(provider_company_id) between 1 and 64);

comment on column app.autonomous_sourcing_target_companies.source_text is
  'PRO-632. For a mentioned company, the Role Brain target_company item it came from, whitespace collapsed and cut at 1,000 characters. Null for recommended and market companies. Company text only.';
comment on column app.autonomous_sourcing_target_companies.source_key is
  'PRO-632. For a mentioned company, the sha256 of its item text lower-cased, NFKC-normalized and whitespace-collapsed. A company is looked up once per Role and key, so an unchanged item is never looked up again by a later cycle.';
comment on column app.autonomous_sourcing_target_companies.mentioned_in_role_brain_version_id is
  'PRO-632. For a mentioned company, the latest Role Brain version of a cycle that listed its item. The company list of a cycle shows the companies pinned to the version that cycle read.';
comment on column app.autonomous_sourcing_target_companies.status_reason is
  'PRO-632. Why a company is not_found or dropped: no_match (the provider returned no company named in the item), lookup_failed, lookup_ambiguous, lookup_interrupted (a crash left the lookup unfinished, so it is not sent again), query_refused (the item text mentions a protected attribute) or duplicate_company (another company of the Role already holds the provider id).';
comment on constraint autonomous_sourcing_target_companies_identified_check
  on app.autonomous_sourcing_target_companies is
  'A company the provider did not identify is never searched: queued, searching and exhausted need a provider company id.';

create unique index autonomous_sourcing_target_companies_mentioned_key
  on app.autonomous_sourcing_target_companies (role_id, source_key)
  where source_group = 'mentioned';

-- ---------------------------------------------------------------------------
-- 3. Company lookups: one row per paid provider call, and its cost
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_company_lookups (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  cycle_id uuid not null,
  target_company_id uuid not null,
  query_text text not null,
  status text not null default 'dispatching',
  error_code text,
  cost_micro_usd bigint,
  cost_reported boolean,
  dispatched_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_company_lookups_pkey primary key (id),
  constraint autonomous_sourcing_company_lookups_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_company_lookups_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_company_lookups_query_check check (
    pg_catalog.char_length(query_text) between 1 and 200),
  constraint autonomous_sourcing_company_lookups_status_check check (
    status in ('dispatching', 'resolved', 'unresolved', 'failed', 'ambiguous',
      'interrupted', 'not_sent')),
  constraint autonomous_sourcing_company_lookups_error_code_check check (
    error_code is null or error_code in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'lookup_interrupted')),
  constraint autonomous_sourcing_company_lookups_error_status_check check (
    case
      when status in ('dispatching', 'resolved', 'unresolved') then error_code is null
      when status in ('failed', 'ambiguous') then error_code is not null
      when status = 'interrupted' then error_code = 'lookup_interrupted'
      else true
    end),
  constraint autonomous_sourcing_company_lookups_cost_check check (
    cost_micro_usd is null or cost_micro_usd between 0 and 1000000000),
  constraint autonomous_sourcing_company_lookups_cost_pair_check check (
    (cost_micro_usd is null) = (cost_reported is null)),
  constraint autonomous_sourcing_company_lookups_settled_check check (
    (status = 'dispatching') = (settled_at is null)),
  constraint autonomous_sourcing_company_lookups_dispatching_cost_check check (
    status <> 'dispatching' or cost_micro_usd is null),
  constraint autonomous_sourcing_company_lookups_settled_cost_check check (
    status in ('dispatching', 'not_sent') or cost_micro_usd is not null)
);

comment on table app.autonomous_sourcing_company_lookups is
  'PRO-632. One row per intent to look one target company up in Exa, written as dispatching before the paid call and settled after it. The provider has no idempotency key, so the row is the fence: a target has at most one lookup that is not not_sent, ever, and a dispatching row left by a crash becomes interrupted and is charged the standard price instead of being sent again. Written only by the cycle worker doors; read through private.load_autonomous_sourcing_role. Holds company text and cost, no personal data.';
comment on column app.autonomous_sourcing_company_lookups.query_text is
  'The company text sent to the provider, at most 200 characters of the target''s Role Brain item.';
comment on column app.autonomous_sourcing_company_lookups.status is
  'dispatching until settled, then resolved (a company named in the item was identified), unresolved (the provider returned none), failed, ambiguous (the provider may have charged and the answer is unknown), interrupted (a crash left it dispatching; charged the standard price) or not_sent (refused before the provider was reached, so the target is looked up by a later cycle).';
comment on column app.autonomous_sourcing_company_lookups.error_code is
  'A closed provider error code, or lookup_interrupted. Set for failed, ambiguous and interrupted lookups, and optionally for not_sent.';
comment on column app.autonomous_sourcing_company_lookups.cost_micro_usd is
  'What the lookup cost in millionths of a US dollar. Null until settled. Added to the cycle''s cost when recorded.';
comment on column app.autonomous_sourcing_company_lookups.cost_reported is
  'True when the provider reported the cost, false when it is the standard price or zero. Null until settled.';

-- Keyed on the whole foreign key, so the Prisma projection can model it.
create unique index autonomous_sourcing_company_lookups_target_key
  on app.autonomous_sourcing_company_lookups (target_company_id, role_id)
  where status <> 'not_sent';
create index autonomous_sourcing_company_lookups_cycle_idx
  on app.autonomous_sourcing_company_lookups (cycle_id, status);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['autonomous_sourcing_company_lookups'] loop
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
-- 4. The job run of a cycle
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same
-- update, so a leased job can never be observed half-claimed.
alter table app.job_runs
  add constraint job_runs_autonomous_sourcing_cycle_shape_check check (
    job_type <> 'run-autonomous-sourcing-cycle-v1' or (
      workload_lane = 'bulk' and subject_type = 'autonomous_sourcing_cycle'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs validate constraint job_runs_autonomous_sourcing_cycle_shape_check;

-- ---------------------------------------------------------------------------
-- 5. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

create function private.autonomous_sourcing_company_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_text, 'NFKC'), '\s+', ' ', 'g'));
$function$;

create function private.autonomous_sourcing_month_spend_micro_usd(p_role_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.sum(cycle_row.cost_micro_usd), 0)::bigint
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
    and cycle_row.created_at >= pg_catalog.timezone('UTC',
      pg_catalog.date_trunc('month',
        pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())));
$function$;

create function private.autonomous_sourcing_cycle_blocker(p_role_id uuid)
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
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return 'role_inactive';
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
  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
      and cycle_row.status not in ('completed', 'failed')
  ) then
    return 'cycle_active';
  end if;
  if exists (
    select 1 from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status)
  ) then
    return 'sourcing_search_active';
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  -- A cycle needs at least one lookup, so a Role that cannot pay for one is capped.
  if private.autonomous_sourcing_month_spend_micro_usd(p_role_id)
    + private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)
    > effective_cap then
    return 'monthly_cap_reached';
  end if;

  if not exists (
    select 1 from app.role_brain_items as item_row
    where item_row.role_brain_version_id = brain_record.latest_approved_version_id
      and item_row.section = 'target_company'
      and private.autonomous_sourcing_company_text(item_row.display_text) <> ''
  ) then
    return 'no_target_companies';
  end if;
  return null;
end
$function$;

-- A lookup a crash left dispatching may or may not have reached the provider, so
-- it is charged the standard price and its company is never looked up again.
create function private.interrupt_autonomous_sourcing_lookups(p_cycle_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  dispatched record;
  interrupted_count integer := 0;
  interrupted_price bigint :=
    private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb);
begin
  for dispatched in
    select lookup_row.id, lookup_row.target_company_id
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = p_cycle_id and lookup_row.status = 'dispatching'
    order by lookup_row.id
    for update
  loop
    update app.autonomous_sourcing_company_lookups as lookup_row set
      status = 'interrupted',
      error_code = 'lookup_interrupted',
      cost_micro_usd = interrupted_price,
      cost_reported = false,
      settled_at = pg_catalog.transaction_timestamp()
    where lookup_row.id = dispatched.id;
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'not_found',
      status_reason = 'lookup_interrupted',
      lock_version = target_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where target_row.id = dispatched.target_company_id
      and target_row.status = 'pending_lookup';
    interrupted_count := interrupted_count + 1;
  end loop;

  if interrupted_count > 0 then
    update app.autonomous_sourcing_cycles as cycle_row set
      cost_micro_usd = cycle_row.cost_micro_usd + interrupted_count * interrupted_price,
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = p_cycle_id;
  end if;
  return interrupted_count;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Web read: one Role, its latest cycle, its spend and its company list
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_role(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_json jsonb,
  cycle_json jsonb,
  spend_json jsonb,
  targets_json jsonb,
  targets_truncated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  cycle_object jsonb;
  listed_targets jsonb := '[]'::jsonb;
  listed_total bigint := 0;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
  order by cycle_row.cycle_number desc
  limit 1;

  if cycle_record.id is not null then
    cycle_object := pg_catalog.jsonb_build_object(
      'cycleId', cycle_record.id,
      'cycleNumber', cycle_record.cycle_number,
      'status', cycle_record.status,
      'trigger', cycle_record.trigger,
      'stopReason', cycle_record.stop_reason,
      'failureReason', cycle_record.failure_reason,
      'costMicroUsd', cycle_record.cost_micro_usd,
      'startedAt', cycle_record.started_at,
      'completedAt', cycle_record.completed_at,
      'roleBrainVersionId', cycle_record.role_brain_version_id);

    select
      coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'targetCompanyId', listed.target_id,
          'sourceText', listed.source_text,
          'name', listed.name,
          'domain', listed.domain,
          'status', listed.status,
          'statusReason', listed.status_reason,
          'lookupCostMicroUsd', listed.lookup_cost)
        order by listed.list_position) filter (where listed.list_position <= 200),
        '[]'::jsonb),
      pg_catalog.count(*)
    into listed_targets, listed_total
    from (
      select
        target_row.id as target_id,
        target_row.source_text as source_text,
        target_row.name as name,
        target_row.domain as domain,
        target_row.status as status,
        target_row.status_reason as status_reason,
        (select pg_catalog.sum(lookup_row.cost_micro_usd)::bigint
          from app.autonomous_sourcing_company_lookups as lookup_row
          where lookup_row.target_company_id = target_row.id) as lookup_cost,
        pg_catalog.row_number() over (
          order by target_row.rank, target_row.id) as list_position
      from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = p_role_id
        and target_row.source_group = 'mentioned'
        and target_row.mentioned_in_role_brain_version_id
          = cycle_record.role_brain_version_id
    ) as listed;
  end if;

  return query select
    'loaded'::text,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'roleTitle', role_record.title,
      'companyId', company_record.id,
      'companyName', company_record.name,
      'enabled', coalesce(settings_record.enabled, false),
      'pauseReason', settings_record.pause_reason,
      'startBlocker', private.autonomous_sourcing_cycle_blocker(p_role_id)),
    cycle_object,
    pg_catalog.jsonb_build_object(
      'monthSpendMicroUsd', private.autonomous_sourcing_month_spend_micro_usd(p_role_id),
      'monthlyCapMicroUsd', coalesce(
        settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd),
      'cycleCapMicroUsd', policy_record.cycle_cap_micro_usd,
      'policyVersionId', policy_record.id),
    listed_targets,
    listed_total > 200;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Web command: start one cycle
-- ---------------------------------------------------------------------------

create function private.request_autonomous_sourcing_cycle(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  cycle_id uuid,
  cycle_number integer,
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
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  requested_time timestamptz := pg_catalog.transaction_timestamp();
  refusal text;
  created_cycle_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  next_number integer;
  violated_constraint text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      null::uuid, false;
    return;
  end if;

  if p_role_id is null or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::uuid, false;
    return;
  end if;

  -- Company, then Role, then the Role Brain and Company Brain, in the order the
  -- switch locks them. The Role lock serializes two requests for one Role and a
  -- request against a switch-off.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer,
      null::uuid, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer,
      null::uuid, false;
    return;
  end if;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = company_record.id
  for share;

  request_scope := 'autonomous_sourcing.cycle:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'request_autonomous_sourcing_cycle',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the Role as it
  -- is now, so a retry reports what its first attempt did.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_cycle' then
      return query select 'idempotency_conflict'::text, null::uuid, null::integer,
        null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'cycleNumber')::integer,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      true;
    return;
  end if;

  refusal := private.autonomous_sourcing_cycle_blocker(p_role_id);
  if refusal is not null then
    return query select refusal, null::uuid, null::integer, null::uuid, false;
    return;
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();

  begin
    select coalesce(pg_catalog.max(cycle_row.cycle_number), 0) + 1 into next_number
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id;

    -- The job run's outbox foreign key is not deferrable, so the event is
    -- written first, and the cycle's job run foreign key comes after the job run.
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
        'companyId', company_record.id,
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
        'companyId', company_record.id,
        'policyVersionId', policy_record.id,
        'roleBrainVersionId', brain_record.latest_approved_version_id),
      p_correlation_id,
      created_outbox_id
    );

    insert into app.autonomous_sourcing_cycles (
      id, role_id, cycle_number, status, trigger, policy_version_id,
      role_brain_version_id, job_run_id, requested_by_member_id
    ) values (
      created_cycle_id, p_role_id, next_number, 'queued', 'manual',
      policy_record.id, brain_record.latest_approved_version_id,
      created_job_run_id, p_actor_member_id
    );
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'autonomous_sourcing_cycles_one_open_key' then
      raise;
    end if;
    return query select 'cycle_active'::text, null::uuid, null::integer,
      null::uuid, false;
    return;
  end;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_requested', 'autonomous_sourcing_cycle',
    created_cycle_id, 'member'::app.actor_kind, p_actor_member_id,
    p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'cycleNumber', next_number,
      'policyVersionId', policy_record.id,
      'roleBrainVersionId', brain_record.latest_approved_version_id),
    requested_time
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_cycle', created_cycle_id,
    pg_catalog.jsonb_build_object(
      'cycleNumber', next_number, 'outboxEventId', created_outbox_id),
    requested_time, requested_time, requested_time + interval '24 hours'
  );

  return query select 'requested'::text, created_cycle_id, next_number,
    created_outbox_id, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Worker doors. Lock order: cycle, job run, lookup, target.
-- ---------------------------------------------------------------------------

-- Claim: take the lease, recover a crashed attempt, and on the first claim turn
-- the pinned Role Brain version's target_company items into mentioned targets.
-- The lease is longer than the workflows route's 600 second maximum duration,
-- so a live step can never outlive its lease.
create function private.claim_autonomous_sourcing_cycle(p_cycle_id uuid)
returns table (
  outcome text,
  cycle_id uuid,
  role_id uuid,
  company_id uuid,
  claim_token uuid,
  lease_expires_at timestamptz,
  pending_lookups_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
-- The conflict target of the target insert names role_id, which is also an output
-- column of this function; every other reference below is qualified.
#variable_conflict use_column
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  role_record app.roles%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  pending_lookups jsonb;
  -- The Role Brain generator keeps at most 50 target companies, so a cycle
  -- reads no more.
  maximum_targets constant integer := 50;
begin
  if p_cycle_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-cycle-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_cycle'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  if cycle_record.status not in ('queued', 'planning')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, cycle_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, cycle_record.id, null::uuid, null::uuid,
      null::uuid, job_run_record.lease_expires_at, null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = cycle_record.role_id;

  -- The previous claimant's lease lapsed: whatever it left dispatching is not
  -- sent again.
  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);

  if cycle_record.status = 'queued' then
    insert into app.autonomous_sourcing_target_companies as target_row (
      role_id, provider, name, source_group, source_text, source_key,
      mentioned_in_role_brain_version_id, rank, status
    )
    select
      cycle_record.role_id, 'exa',
      pg_catalog.left(listed.company_text, 300), 'mentioned',
      pg_catalog.left(listed.company_text, 1000), listed.company_key,
      cycle_record.role_brain_version_id,
      (pg_catalog.row_number() over (order by listed.ordinal))::integer,
      'pending_lookup'
    from (
      select first_item.company_key, first_item.company_text, first_item.ordinal
      from (
        select distinct on (item_text.company_key)
          item_text.company_key, item_text.company_text, item_text.ordinal
        from (
          select
            item_row.ordinal,
            private.autonomous_sourcing_company_text(item_row.display_text) as company_text,
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              pg_catalog.lower(
                private.autonomous_sourcing_company_text(item_row.display_text)),
              'UTF8'), 'sha256'), 'hex') as company_key
          from app.role_brain_items as item_row
          where item_row.role_brain_version_id = cycle_record.role_brain_version_id
            and item_row.section = 'target_company'
        ) as item_text
        where item_text.company_text <> ''
        order by item_text.company_key, item_text.ordinal
      ) as first_item
      order by first_item.ordinal
      limit maximum_targets
    ) as listed
    on conflict (role_id, source_key) where source_group = 'mentioned' do update set
      mentioned_in_role_brain_version_id = excluded.mentioned_in_role_brain_version_id,
      rank = excluded.rank,
      lock_version = target_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp();

    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'planning',
      started_at = pg_catalog.transaction_timestamp(),
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = cycle_record.id;
  end if;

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
      'targetCompanyId', target_row.id,
      'queryText', pg_catalog.left(
        private.autonomous_sourcing_company_text(target_row.source_text), 200))
    order by target_row.rank, target_row.id), '[]'::jsonb)
  into pending_lookups
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = cycle_record.role_id
    and target_row.source_group = 'mentioned'
    and target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id
    and target_row.status = 'pending_lookup'
    and not exists (
      select 1 from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.target_company_id = target_row.id
        and lookup_row.status <> 'not_sent');

  return query select 'claimed'::text, cycle_record.id, cycle_record.role_id,
    role_record.company_id, new_claim_token, new_lease_expires_at, pending_lookups;
end
$function$;

-- Begin: the one door between the shared Exa gate and the provider. It writes the
-- dispatching row, so a company is never sent twice.
create function private.begin_autonomous_sourcing_target_lookup(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_target_company_id uuid,
  p_skip_reason text
)
returns table (outcome text, lookup_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  cycle_policy_record app.autonomous_sourcing_policy_versions%rowtype;
  lookup_price bigint :=
    private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb);
  role_reserved bigint;
  cycle_reserved bigint;
  effective_cap bigint;
  created_lookup_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_cycle_id is null or p_claim_token is null or p_target_company_id is null
    or (p_skip_reason is not null and p_skip_reason <> 'query_refused') then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if cycle_record.status <> 'planning'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  select target_row.* into target_record
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = p_target_company_id
    and target_row.role_id = cycle_record.role_id
    and target_row.source_group = 'mentioned'
    and target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id
  for update;
  if target_record.id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  if target_record.status <> 'pending_lookup' or exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.target_company_id = target_record.id
      and lookup_row.status <> 'not_sent'
  ) then
    return query select 'already_dispatched'::text, null::uuid;
    return;
  end if;

  -- A refused query is never sent, so it costs nothing and needs no cap check.
  if p_skip_reason = 'query_refused' then
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'not_found',
      status_reason = 'query_refused',
      lock_version = target_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where target_row.id = target_record.id;
    return query select 'skipped'::text, null::uuid;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = cycle_record.role_id;
  if settings_record.role_id is null
    or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return query select 'not_enabled'::text, null::uuid;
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
    return query select 'role_inactive'::text, null::uuid;
    return;
  end if;

  select policy_row.* into cycle_policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  -- A dispatching lookup is paid for before its cost is recorded, so each one
  -- holds the standard price against both caps.
  select pg_catalog.count(*) * lookup_price into role_reserved
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.role_id = cycle_record.role_id
    and lookup_row.status = 'dispatching';
  select pg_catalog.count(*) * lookup_price into cycle_reserved
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.cycle_id = cycle_record.id
    and lookup_row.status = 'dispatching';

  if cycle_record.cost_micro_usd + cycle_reserved + lookup_price
    > cycle_policy_record.cycle_cap_micro_usd then
    return query select 'cycle_cap_reached'::text, null::uuid;
    return;
  end if;

  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, cycle_policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(cycle_record.role_id)
    + role_reserved + lookup_price > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid;
    return;
  end if;

  insert into app.autonomous_sourcing_company_lookups (
    id, role_id, cycle_id, target_company_id, query_text, status
  ) values (
    created_lookup_id, cycle_record.role_id, cycle_record.id, target_record.id,
    pg_catalog.left(
      private.autonomous_sourcing_company_text(target_record.source_text), 200),
    'dispatching'
  );
  return query select 'admitted'::text, created_lookup_id;
end
$function$;

-- Record: settle one lookup. The provider was paid whatever the answer was, so
-- no claim is checked and a stopped or taken-over attempt keeps its result.
create function private.record_autonomous_sourcing_target_lookup(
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
  lookup_record app.autonomous_sourcing_company_lookups%rowtype;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  duplicate_found boolean;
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

  select lookup_row.cycle_id into lookup_cycle_id
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.id = p_lookup_id;
  if lookup_cycle_id is null then
    return query select 'not_found'::text;
    return;
  end if;

  perform 1 from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = lookup_cycle_id
  for update;
  select lookup_row.* into lookup_record
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.id = p_lookup_id
  for update;
  select target_row.* into target_record
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = lookup_record.target_company_id
  for update;

  if lookup_record.status = 'interrupted' then
    -- The crash was charged the standard price. A cost the provider did report
    -- replaces it; the target stays not found and is never sent again.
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

  if target_record.status = 'pending_lookup' then
    if p_outcome = 'resolved' then
      select exists (
        select 1 from app.autonomous_sourcing_target_companies as other_row
        where other_row.role_id = target_record.role_id
          and other_row.provider = 'exa'
          and other_row.provider_company_id = p_provider_company_id
          and other_row.id <> target_record.id
      ) into duplicate_found;
      if duplicate_found then
        update app.autonomous_sourcing_target_companies as target_row set
          status = 'dropped',
          status_reason = 'duplicate_company',
          lock_version = target_row.lock_version + 1,
          updated_at = settled_time
        where target_row.id = target_record.id;
      else
        update app.autonomous_sourcing_target_companies as target_row set
          status = 'queued',
          provider_company_id = p_provider_company_id,
          name = pg_catalog.left(pg_catalog.btrim(p_name), 300),
          domain = p_domain,
          lock_version = target_row.lock_version + 1,
          updated_at = settled_time
        where target_row.id = target_record.id;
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

-- Release: end one step's claim between steps, so the next step claims cleanly.
create function private.release_autonomous_sourcing_cycle(
  p_cycle_id uuid,
  p_claim_token uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_cycle_id is null or p_claim_token is null then
    return query select 'stale'::text;
    return;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'stale'::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if cycle_record.status <> 'planning'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  -- An unsettled lookup means the claimant has not finished with the provider.
  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) then
    return query select 'invalid_state'::text;
    return;
  end if;

  update app.job_runs as job_run_row set
    status = 'pending'::app.work_status,
    claim_token = null,
    lease_expires_at = null,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;
  return query select 'released'::text;
end
$function$;

-- Finalize: end the cycle after the target list is built.
create function private.finalize_autonomous_sourcing_cycle(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_stop_reason text
)
returns table (
  outcome text,
  targets_count integer,
  resolved_count integer,
  unresolved_count integer,
  pending_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  counted_targets integer;
  counted_resolved integer;
  counted_unresolved integer;
  counted_pending integer;
  counted_queued integer;
  finished_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null or p_claim_token is null
    or (p_stop_reason is not null and p_stop_reason not in (
      'not_enabled', 'role_inactive', 'cycle_cap_reached', 'monthly_cap_reached',
      'provider_rate_limited', 'provider_unavailable', 'lookup_budget_exhausted'))
  then
    return query select 'invalid_request'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  select
    pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (
      where target_row.status in ('queued', 'searching', 'exhausted')))::integer,
    (pg_catalog.count(*) filter (
      where target_row.status in ('not_found', 'dropped')))::integer,
    (pg_catalog.count(*) filter (where target_row.status = 'pending_lookup'))::integer,
    (pg_catalog.count(*) filter (where target_row.status = 'queued'))::integer
  into counted_targets, counted_resolved, counted_unresolved, counted_pending,
    counted_queued
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = cycle_record.role_id
    and target_row.source_group = 'mentioned'
    and target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id;

  if cycle_record.status = 'completed' then
    return query select 'replayed'::text, counted_targets, counted_resolved,
      counted_unresolved, counted_pending;
    return;
  end if;

  if cycle_record.status <> 'planning'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) then
    return query select 'invalid_state'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'completed',
    stop_reason = p_stop_reason,
    companies_planned = least(counted_queued, policy_record.companies_per_cycle),
    completed_at = finished_time,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;

  update app.job_runs as job_run_row set
    status = 'succeeded'::app.work_status,
    output_summary_json = pg_catalog.jsonb_build_object(
      'targetsCount', counted_targets,
      'resolvedCount', counted_resolved,
      'unresolvedCount', counted_unresolved,
      'pendingCount', counted_pending,
      'stopReason', p_stop_reason),
    completed_at = finished_time,
    heartbeat_at = finished_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_completed', 'autonomous_sourcing_cycle',
    cycle_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number,
      'targetsCount', counted_targets,
      'resolvedCount', counted_resolved,
      'unresolvedCount', counted_unresolved,
      'pendingCount', counted_pending,
      'costMicroUsd', cycle_record.cost_micro_usd,
      'stopReason', p_stop_reason),
    finished_time
  );

  return query select 'completed'::text, counted_targets, counted_resolved,
    counted_unresolved, counted_pending;
end
$function$;

-- Fail: end the cycle for a reason no retry can fix.
create function private.fail_autonomous_sourcing_cycle(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_error_code text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  failed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  -- workflow_retries_exhausted belongs to dead-lettering.
  if p_cycle_id is null or p_claim_token is null or p_error_code is null
    or p_error_code not in (
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled')
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'stale'::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if cycle_record.status not in ('queued', 'planning')
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);

  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'failed',
    failure_reason = p_error_code,
    completed_at = failed_time,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;
  update app.job_runs as job_run_row set
    status = 'failed'::app.work_status,
    error_code = p_error_code,
    completed_at = failed_time,
    heartbeat_at = failed_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_failed', 'autonomous_sourcing_cycle',
    cycle_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number,
      'errorCode', p_error_code),
    failed_time
  );
  return query select 'failed'::text;
end
$function$;

-- Dead letter: the retries ran out, so the cycle ends failed. A live lease means
-- a claimant is still working, and the caller waits through it.
create function private.dead_letter_autonomous_sourcing_cycle(p_cycle_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  dead_lettered_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
  for update;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_run_record.lease_expires_at;
    return;
  end if;

  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);

  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'failed',
    failure_reason = 'workflow_retries_exhausted',
    completed_at = dead_lettered_time,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;
  update app.job_runs as job_run_row set
    status = 'dead_lettered'::app.work_status,
    error_code = 'workflow_retries_exhausted',
    completed_at = dead_lettered_time,
    heartbeat_at = dead_lettered_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_dead_lettered', 'autonomous_sourcing_cycle',
    cycle_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number),
    dead_lettered_time
  );
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_company_text(text) is
  'PRO-632. A company item as the engine compares and sends it: NFKC-normalized, whitespace collapsed and trimmed. The target key is the sha256 of its lower-cased form. A helper for the cycle doors; granted to no runtime role.';
comment on function private.autonomous_sourcing_month_spend_micro_usd(uuid) is
  'PRO-632. What the Role''s cycles cost in the current UTC calendar month, in millionths of a US dollar, attributed by each cycle''s creation time. Dispatching lookups are not included; the begin door adds them. A helper for the cycle doors; granted to no runtime role.';
comment on function private.autonomous_sourcing_cycle_blocker(uuid) is
  'PRO-632. The first reason a Role cannot start a cycle, or null: not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, cycle_active, sourcing_search_active (a Crust or Exa search run of the Role is queued, running, evaluating or partially completed), monthly_cap_reached (the month''s spend plus one lookup would pass the Role''s cap) or no_target_companies (the approved Role Brain version has no non-blank target_company item). The request door and the Role read both call it, so the button and the command agree. A helper; granted to no runtime role.';
comment on function private.interrupt_autonomous_sourcing_lookups(uuid) is
  'PRO-632. Settles every dispatching lookup of a cycle as interrupted: charged the standard Exa price as an estimate, its target not_found with lookup_interrupted so it is never looked up again, and the charge added to the cycle. Called by the claim door when a lease lapsed, and by the fail and dead-letter doors. A helper; granted to no runtime role.';
comment on function private.load_autonomous_sourcing_role(uuid, uuid, uuid) is
  'PRO-632. Active-Member read for one Role''s autonomous sourcing page: the Role and Company names, the switch and pause reason, the start blocker, the latest cycle, the month''s spend against the cap, and up to 200 mentioned target companies of the latest cycle''s Role Brain version in rank order, each with its status, reason and lookup cost. targets_truncated is true when more qualified. Writes nothing. Outcomes: loaded, actor_forbidden, role_not_found. Web only.';
comment on function private.request_autonomous_sourcing_cycle(uuid, uuid, uuid, uuid, uuid) is
  'PRO-632. Active-Member command that starts one manual cycle for a Role. Refuses, writing nothing, with the first code private.autonomous_sourcing_cycle_blocker returns. Otherwise one transaction writes the outbox event, the job run, the queued cycle pinned to the current policy and the approved Role Brain version, one autonomous_sourcing.cycle_requested audit row and a 24 hour idempotency record; a repeat of a finished request returns replayed with the same ids, and the same key for another request returns idempotency_conflict. Closed outcomes: requested, replayed, actor_forbidden, invalid_request, role_not_found, idempotency_conflict, not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, cycle_active, sourcing_search_active, monthly_cap_reached, no_target_companies. Web only.';
comment on function private.claim_autonomous_sourcing_cycle(uuid) is
  'PRO-632. Worker claim of one cycle''s job run with a 660 second lease. A live lease returns busy with its expiry; a finished cycle or job returns stale. A lapsed lease first settles the previous claimant''s dispatching lookups as interrupted. The first claim moves the cycle from queued to planning and turns the pinned Role Brain version''s target_company items (at most 50, non-blank, one per normalized text) into mentioned targets, reusing a company the Role already has. Returns the targets that still need a lookup. Outcomes: claimed, busy, stale, not_found. Worker only.';
comment on function private.begin_autonomous_sourcing_target_lookup(uuid, uuid, uuid, text) is
  'PRO-632. Worker admission of one company lookup, called after the shared Exa gate and before the provider. Checks the claim and lease, then that the target is still waiting and has no lookup, then the switch, the Role, the cycle cap and the monthly cap, counting each dispatching lookup at the standard price. Writes the dispatching lookup, so the company is never sent twice. A skip reason of query_refused marks the target not_found without a lookup. Outcomes: admitted, skipped, already_dispatched, stale, not_found, invalid_request, not_enabled, role_inactive, cycle_cap_reached, monthly_cap_reached. Worker only.';
comment on function private.record_autonomous_sourcing_target_lookup(uuid, text, text, text, text, bigint, boolean, text) is
  'PRO-632. Worker record of one settled lookup and its cost, added to the cycle. Not fenced on the claim: the provider was paid either way. resolved queues the target with the provider id, name and domain, or drops it as duplicate_company when another target of the Role holds the id; unresolved, failed and ambiguous make it not_found; not_sent leaves it waiting for a later cycle. A lookup already interrupted by a crash only has its cost replaced by one the provider reported. Outcomes: recorded, late_cost_recorded, unchanged, invalid_request, not_found. Worker only.';
comment on function private.release_autonomous_sourcing_cycle(uuid, uuid) is
  'PRO-632. Worker release of a cycle''s claim between steps: the job run returns to pending with no token or lease. Refused while a lookup is dispatching. Outcomes: released, stale, invalid_state. Worker only.';
comment on function private.finalize_autonomous_sourcing_cycle(uuid, uuid, text) is
  'PRO-632. Worker end of a cycle after its target list is built: the cycle is completed with an optional stop reason and the number of queued companies up to the policy''s companies per cycle, the job run succeeds with the counts, and one autonomous_sourcing.cycle_completed audit row is written. Refused while a lookup is dispatching. Outcomes: completed, replayed, stale, invalid_state, invalid_request. Worker only.';
comment on function private.fail_autonomous_sourcing_cycle(uuid, uuid, text) is
  'PRO-632. Worker terminal failure of a claimed cycle when the provider refuses the engine itself (authentication failed, credits exhausted, not entitled): dispatching lookups are interrupted, the cycle and job run fail, and one autonomous_sourcing.cycle_failed audit row is written. Outcomes: failed, stale, invalid_request. Worker only.';
comment on function private.dead_letter_autonomous_sourcing_cycle(uuid) is
  'PRO-632. Worker dead-lettering of a cycle whose workflow ran out of retries: dispatching lookups are interrupted, the cycle fails and the job run is dead-lettered with workflow_retries_exhausted. A live lease returns busy with its expiry. Outcomes: dead_lettered, replayed, busy, not_found. Worker only.';

revoke all privileges on function
  private.autonomous_sourcing_company_text(text),
  private.autonomous_sourcing_month_spend_micro_usd(uuid),
  private.autonomous_sourcing_cycle_blocker(uuid),
  private.interrupt_autonomous_sourcing_lookups(uuid),
  private.load_autonomous_sourcing_role(uuid, uuid, uuid),
  private.request_autonomous_sourcing_cycle(uuid, uuid, uuid, uuid, uuid),
  private.claim_autonomous_sourcing_cycle(uuid),
  private.begin_autonomous_sourcing_target_lookup(uuid, uuid, uuid, text),
  private.record_autonomous_sourcing_target_lookup(uuid, text, text, text, text, bigint, boolean, text),
  private.release_autonomous_sourcing_cycle(uuid, uuid),
  private.finalize_autonomous_sourcing_cycle(uuid, uuid, text),
  private.fail_autonomous_sourcing_cycle(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_cycle(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_autonomous_sourcing_role(uuid, uuid, uuid),
  private.request_autonomous_sourcing_cycle(uuid, uuid, uuid, uuid, uuid)
to provena_web;
grant execute on function
  private.claim_autonomous_sourcing_cycle(uuid),
  private.begin_autonomous_sourcing_target_lookup(uuid, uuid, uuid, text),
  private.record_autonomous_sourcing_target_lookup(uuid, text, text, text, text, bigint, boolean, text),
  private.release_autonomous_sourcing_cycle(uuid, uuid),
  private.finalize_autonomous_sourcing_cycle(uuid, uuid, text),
  private.fail_autonomous_sourcing_cycle(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_cycle(uuid)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_company_lookups') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_text(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_month_spend_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_cycle_blocker(uuid)') is null
    or pg_catalog.to_regprocedure('private.interrupt_autonomous_sourcing_lookups(uuid)') is null
    or pg_catalog.to_regprocedure('private.load_autonomous_sourcing_role(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_target_lookup(uuid,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)') is null
    or pg_catalog.to_regprocedure('private.release_autonomous_sourcing_cycle(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.fail_autonomous_sourcing_cycle(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.dead_letter_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_companies_mentioned_key') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_company_lookups_target_key') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname in ('role_brain_version_id', 'job_run_id', 'stop_reason')
        and not attribute_row.attisdropped
      having pg_catalog.count(*) = 3)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
        and attribute_row.attname in (
          'source_text', 'source_key', 'mentioned_in_role_brain_version_id', 'status_reason')
        and not attribute_row.attisdropped
      having pg_catalog.count(*) = 4)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.job_runs'::pg_catalog.regclass
        and constraint_row.conname = 'job_runs_autonomous_sourcing_cycle_shape_check'
        and constraint_row.convalidated) then
    raise exception 'The autonomous sourcing cycle objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: three columns on an empty cycles table, four nullable columns
-- on targets, one new table and doors no older build calls. Both runtimes call
-- the new doors, so the head and both runtime minimums move to this revision;
-- an older build never calls them, so the ledger floor stays put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261119192931', '20261117030958', null);

reset search_path;
reset role;

commit;
