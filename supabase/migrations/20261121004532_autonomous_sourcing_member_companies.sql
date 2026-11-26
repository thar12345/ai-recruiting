begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-642. A Member adds a company to a Role's target list by name and an optional
-- website, and the engine confirms it with Exa before it is ever searched. Exa has
-- no exact company lookup, so confirmation is a code rule over one search by
-- meaning (the domain's matchConfirmedCompany). The company is written as a
-- `member` target in `pending_lookup`; a background job confirms it with exactly
-- one lookup, through the same lookups table, fence, price, interrupt rule and
-- record door the cycle uses for the companies a Role Brain names. The lookup has
-- no cycle, so its cost is counted in the Role's month spend through the lookup
-- row. A lookup a crash left behind is never sent again: the company is marked
-- uncertain (`not_found`, `lookup_interrupted`) and charged the standard price.
-- This migration never writes `app.company_facts`, PRO-640's removal flag or an
-- exclusion.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_company_sources') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_company_lookups') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_exclusions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycle_personas') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judgement_batches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.job_runs') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)')
      is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_target_lookup(uuid,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_month_spend_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_persona_json_is_valid(jsonb,smallint,uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_target_group_rank(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_target_order(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_listed_target_ids(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_text(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_name_key(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_domain_key(text)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_exclusion_matches(uuid,text,text,text,uuid,text,text,text,text)')
      is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_is_excluded(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.exa_variant_price_micro_usd(jsonb)') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_search_reserve_micro_usd(integer)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_persona_reserve_micro_usd()') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_judgement_reserve_micro_usd()') is null then
    raise exception 'An object the autonomous sourcing member companies rely on is missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The member group
-- ---------------------------------------------------------------------------

-- Both group checks only gain a value. A company's group is `member` exactly when
-- a Member added it, which no deployed writer ever did, so no row can violate the
-- new check.
alter table app.autonomous_sourcing_target_companies
  drop constraint autonomous_sourcing_target_companies_source_group_check,
  add constraint autonomous_sourcing_target_companies_source_group_check check (
    source_group in ('mentioned', 'member', 'recommended', 'market')),
  add constraint autonomous_sourcing_target_companies_member_added_check check (
    (source_group = 'member') = (added_by_member_id is not null));

alter table app.autonomous_sourcing_target_company_sources
  drop constraint autonomous_sourcing_target_company_sources_group_check,
  add constraint autonomous_sourcing_target_company_sources_group_check check (
    source_group in ('mentioned', 'member', 'recommended', 'market'));

comment on table app.autonomous_sourcing_target_companies is
  'PRO-631, PRO-642. The ranked list of companies the engine searches for one Role. mentioned comes from the Role Brain, member from a Member who added the company by name and website, recommended from the target company agent, market from the market signals. Rows are Role-scoped: a company is a separate row for every Role. Holds company names, no personal data.';
comment on column app.autonomous_sourcing_target_companies.added_by_member_id is
  'PRO-642. The Member who added the company; set exactly when source_group is member.';
comment on column app.autonomous_sourcing_target_companies.status is
  'pending_lookup until the provider has been asked about the company (a Member-added company stays pending until its background check settles), not_found when it knows no such company or the check could not finish, then queued, searching, exhausted or dropped. Only queued companies are planned and searched.';
comment on constraint autonomous_sourcing_target_companies_member_added_check
  on app.autonomous_sourcing_target_companies is
  'A company is in the member group exactly when a Member added it.';

-- A group's place in the order, in the order of the domain tuple
-- autonomousSourcingTargetSourceGroups. scripts/database/autonomous-sourcing-
-- target-group-catalogue.test.ts keeps the literal and the tuple equal. The order
-- helper reads this, so a Member's company sorts after the Role Brain's and
-- before the agent's.
create or replace function private.autonomous_sourcing_target_group_rank(p_source_group text)
returns integer
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.array_position(
    pg_catalog.string_to_array($groups$mentioned,member,recommended,market$groups$, ','),
    p_source_group);
$function$;

comment on function private.autonomous_sourcing_target_group_rank(text) is
  'PRO-639, PRO-642. A source group''s place in the order, in the order of the domain tuple: mentioned, member, recommended, market. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 2. Lookups with no cycle, and what they cost
-- ---------------------------------------------------------------------------

-- The composite foreign key to the cycle is MATCH SIMPLE, so a null cycle skips it.
alter table app.autonomous_sourcing_company_lookups
  alter column cycle_id drop not null;

comment on table app.autonomous_sourcing_company_lookups is
  'PRO-632, PRO-642. One row per intent to look one target company up in Exa, written as dispatching before the paid call and settled after it. The provider has no idempotency key, so the row is the fence: a target has at most one lookup that is not not_sent, ever, and a dispatching row left by a crash becomes interrupted and is charged the standard price instead of being sent again. The cycle worker writes the rows of the companies a Role Brain names; the Member company check writes the row of a Member-added company, with no cycle. Read through private.load_autonomous_sourcing_role. Holds company text and cost, no personal data.';
comment on column app.autonomous_sourcing_company_lookups.cycle_id is
  'The cycle whose Role Brain item the lookup resolves. Null for the confirmation of a Member-added company, which belongs to no cycle; its cost is counted in the Role''s month spend through this row, and no cycle cost is touched.';

-- The Role's spend this UTC month: its cycles' cost, and the cost of the lookups
-- that belong to no cycle. Same signature, so every caller counts both.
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
  )::bigint;
$function$;

comment on function private.autonomous_sourcing_month_spend_micro_usd(uuid) is
  'PRO-632, PRO-642. What a Role''s autonomous sourcing cost this UTC month: the cost of the cycles created this month plus the settled cost of this month''s lookups that belong to no cycle (Member company checks). Helper, granted to no runtime.';

-- What the Role has in flight and has not yet paid for: every dispatching lookup,
-- dispatched search, drafting persona attempt and claimed judgement batch holds its
-- standard price against the monthly cap, because each is paid for before its
-- cost is recorded. The same predicates as the doors that dispatch them.
create function private.autonomous_sourcing_role_inflight_micro_usd(p_role_id uuid)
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
  )::bigint;
$function$;

comment on function private.autonomous_sourcing_role_inflight_micro_usd(uuid) is
  'PRO-642. What a Role holds against its monthly cap for work paid for before its cost is recorded: dispatching lookups, dispatched searches, drafting persona attempts and claimed judgement batches, each at its reserve. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 3. The record door settles a lookup with or without a cycle
-- ---------------------------------------------------------------------------

-- The door settles whichever lookup it is given. A lookup with a cycle locks the
-- cycle first, as before; one without locks the lookup and then the target. A
-- null cycle matches no cycle row in the cost updates below it, so a Member check
-- never touches a cycle's cost. Signature, validation and outcomes are unchanged.
do $patch$
declare
  definition text;
  marker text := $old$  select lookup_row.cycle_id into lookup_cycle_id
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.id = p_lookup_id;
  if lookup_cycle_id is null then
    return query select 'not_found'::text;
    return;
  end if;

  perform 1 from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = lookup_cycle_id
  for update;
$old$;
  replacement text := $new$  select lookup_row.cycle_id into lookup_cycle_id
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
$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected record_autonomous_sourcing_target_lookup definition';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

comment on function private.record_autonomous_sourcing_target_lookup(
  uuid, text, text, text, text, bigint, boolean, text) is
  'PRO-632, PRO-642. Worker only. Settles one lookup, of a cycle or of a Member-added company: the provider was paid whatever the answer was, so no claim is checked. A lookup with a cycle adds its cost to the cycle; one without a cycle is counted in the Role''s month spend through its own row. Closed outcomes: recorded, late_cost_recorded, unchanged, invalid_request, not_found.';

-- ---------------------------------------------------------------------------
-- 4. A Member's company shows before the Role's first cycle
-- ---------------------------------------------------------------------------

-- The companies the Companies screen lists: every non-mentioned company, and the
-- mentioned ones of the latest cycle's Role Brain version. A Role with no cycle
-- lists its Member companies.
create or replace function private.autonomous_sourcing_listed_target_ids(p_role_id uuid)
returns table (target_company_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select target_row.id
  from app.autonomous_sourcing_target_companies as target_row
  left join lateral (
    select cycle_row.role_brain_version_id
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
    order by cycle_row.cycle_number desc
    limit 1
  ) as latest on true
  where target_row.role_id = p_role_id
    and (target_row.source_group <> 'mentioned'
      or target_row.mentioned_in_role_brain_version_id = latest.role_brain_version_id);
$function$;

comment on function private.autonomous_sourcing_listed_target_ids(uuid) is
  'PRO-641, PRO-642. The ids of the target companies the Companies screen lists for a Role: every non-mentioned company and the mentioned ones of the latest cycle''s Role Brain version. A Role with no cycle lists its non-mentioned companies. Helper, granted to no runtime.';

-- The target list door lists the same scope: its filter already keeps every
-- non-mentioned company, and a mentioned one only for the latest cycle's version,
-- so it no longer needs a cycle to run. Keys and outcomes are unchanged.
do $patch$
declare
  definition text;
  patches text[][] := array[
    array[
      $old$  if cycle_record.id is not null then
    select
      coalesce(pg_catalog.jsonb_agg($old$,
      $new$  select
      coalesce(pg_catalog.jsonb_agg($new$
    ],
    array[
      $old$    ) as scoped;
  end if;
$old$,
      $new$    ) as scoped;
$new$
    ]
  ];
  patch_index integer;
  marker text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][1];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected load_autonomous_sourcing_target_list definition at patch %',
        patch_index;
    end if;
    definition := pg_catalog.replace(definition, marker, patches[patch_index][2]);
  end loop;
  execute definition;
end
$patch$;

comment on function private.load_autonomous_sourcing_target_list(uuid, uuid, uuid) is
  'PRO-639, PRO-642. Web only. A Role''s target companies in the planner''s order, at most 200, each with its position, status, lock version and the groups and reasons that list it. A Role with no cycle lists its non-mentioned companies. Closed outcomes: loaded, actor_forbidden, role_not_found. Writes nothing.';

-- ---------------------------------------------------------------------------
-- 5. The persona check accepts the member group
-- ---------------------------------------------------------------------------

-- Widens the one closed list in the stored persona's shape. Existing rows are not
-- revalidated and every one of them stays valid.
do $patch$
declare
  definition text;
  marker text := $old$not in ('mentioned', 'recommended', 'market') then$old$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_persona_json_is_valid(jsonb,smallint,uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected autonomous_sourcing_persona_json_is_valid definition';
  end if;
  execute pg_catalog.replace(definition, marker,
    $new$not in ('mentioned', 'member', 'recommended', 'market') then$new$);
end
$patch$;

-- ---------------------------------------------------------------------------
-- 6. The job run of a company check
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same
-- update, so a leased job can never be observed half-claimed.
alter table app.job_runs
  add constraint job_runs_autonomous_sourcing_confirmation_shape_check check (
    job_type <> 'confirm-autonomous-sourcing-target-company-v1' or (
      workload_lane = 'interactive'
      and subject_type = 'autonomous_sourcing_target_company'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_autonomous_sourcing_confirmation_shape_check;

-- ---------------------------------------------------------------------------
-- 7. A lookup a crash left dispatching
-- ---------------------------------------------------------------------------

-- A check a crash left dispatching may or may not have reached the provider, so it
-- is charged the standard price and the company is never looked up again. The
-- caller holds the job run. Month spend counts the lookup row, so no cycle cost is
-- touched. Returns how many lookups it settled, 0 or 1.
create function private.interrupt_autonomous_sourcing_confirmation(p_target_company_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  dispatched_id uuid;
  interrupted_price bigint :=
    private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb);
begin
  select lookup_row.id into dispatched_id
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.target_company_id = p_target_company_id
    and lookup_row.cycle_id is null
    and lookup_row.status = 'dispatching'
  for update;
  if dispatched_id is null then
    return 0;
  end if;

  update app.autonomous_sourcing_company_lookups as lookup_row set
    status = 'interrupted',
    error_code = 'lookup_interrupted',
    cost_micro_usd = interrupted_price,
    cost_reported = false,
    settled_at = pg_catalog.transaction_timestamp()
  where lookup_row.id = dispatched_id;
  update app.autonomous_sourcing_target_companies as target_row set
    status = 'not_found',
    status_reason = 'lookup_interrupted',
    lock_version = target_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where target_row.id = p_target_company_id
    and target_row.status = 'pending_lookup';
  return 1;
end
$function$;

comment on function private.interrupt_autonomous_sourcing_confirmation(uuid) is
  'PRO-642. Settles the cycle-less lookup of a Member-added company that a crash left dispatching as interrupted at the standard price, and marks a still pending company not_found with lookup_interrupted, so it is never sent again. The caller holds the job run. Returns 0 or 1. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 8. Web door: add a company
-- ---------------------------------------------------------------------------

-- Writes the company, why it is listed, the outbox event, the job run, an audit row
-- and the idempotency record in one transaction. The Role is locked for no key
-- update after its Company is shared, as the cycle request does, so two adds for
-- one Role are serialized and the second sees the first. No cycle is taken: no
-- lock here ever follows the Role lock with a cycle lock, which the dispatch door
-- takes first. A repeat of a finished request answers before any check of the list
-- as it is now.
create function private.add_autonomous_sourcing_target_company(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_name text,
  p_domain text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  target_company_id uuid,
  job_run_id uuid,
  outbox_event_id uuid,
  existing_target_company_id uuid,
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
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  name_value text;
  name_key text;
  requested_time timestamptz := pg_catalog.transaction_timestamp();
  lookup_price bigint :=
    private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb);
  effective_cap bigint;
  existing_id uuid;
  existing_removed boolean;
  next_ordinal integer;
  created_target_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  if p_role_id is null or p_name is null or p_idempotency_key is null
    or p_correlation_id is null or pg_catalog.char_length(p_name) > 1000 then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;
  name_value := private.autonomous_sourcing_company_text(p_name);
  name_key := private.autonomous_sourcing_company_name_key(name_value);
  if pg_catalog.char_length(name_value) not between 1 and 300
    or pg_catalog.char_length(name_key) < 2
    or (p_domain is not null
      and p_domain is distinct from private.autonomous_sourcing_company_domain_key(p_domain))
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid, null::uuid,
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
    return query select 'role_not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.target_list:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'add_autonomous_sourcing_target_company',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'name', name_value,
      'domain', p_domain)::text,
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
        is distinct from 'autonomous_sourcing_target_company' then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobRunId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      null::uuid, true;
    return;
  end if;

  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  -- The one match rule of the exclusion list: a company an exclusion covers is
  -- never added, so it is never looked up.
  if exists (
    select 1 from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = p_role_id and exclusion_row.lifted_at is null
      and private.autonomous_sourcing_exclusion_matches(
        exclusion_row.target_company_id, exclusion_row.provider_company_id,
        exclusion_row.domain, exclusion_row.name_key, null, null, p_domain,
        name_value, null)
  ) then
    return query select 'company_excluded'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  -- Already on the Role's list, by the same name or website: a removed company is
  -- refused so a Member restores it instead, and one not found or dropped is not,
  -- because adding it again is how a mistyped website is fixed. Only the companies
  -- the screen lists count.
  select target_row.id, target_row.excluded into existing_id, existing_removed
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = p_role_id
    and target_row.id in (
      select listed.target_company_id
      from private.autonomous_sourcing_listed_target_ids(p_role_id) as listed)
    and (private.autonomous_sourcing_company_name_key(target_row.name) = name_key
      or (p_domain is not null
        and private.autonomous_sourcing_company_domain_key(target_row.domain) = p_domain))
    and (target_row.excluded
      or target_row.status in ('pending_lookup', 'queued', 'searching', 'exhausted'))
  order by target_row.excluded desc, target_row.created_at, target_row.id
  limit 1;
  if existing_id is not null then
    return query select
      case when existing_removed then 'target_removed' else 'already_listed' end,
      null::uuid, null::uuid, null::uuid, existing_id, false;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(p_role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(p_role_id)
    + lookup_price > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  -- The job run's outbox foreign key is not deferrable, so the event is written
  -- first.
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'autonomous_sourcing_target_company', created_target_id,
    'provena/autonomous-sourcing-target-company.confirm.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_outbox_id,
      'companyId', company_record.id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', created_job_run_id),
    1,
    'autonomous-sourcing-target-company.confirm.requested.v1:' || created_target_id::text,
    p_correlation_id,
    null
  );

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    workflow_outbox_event_id
  ) values (
    created_job_run_id, 'confirm-autonomous-sourcing-target-company-v1', 'interactive',
    'autonomous_sourcing_target_company', created_target_id, 'pending'::app.work_status,
    1, created_target_id::text,
    pg_catalog.jsonb_build_object(
      'targetCompanyId', created_target_id,
      'roleId', p_role_id,
      'companyId', company_record.id),
    p_correlation_id,
    created_outbox_id
  );

  insert into app.autonomous_sourcing_target_companies (
    id, role_id, provider, name, domain, source_group, status, added_by_member_id,
    created_at, updated_at
  ) values (
    created_target_id, p_role_id, 'exa', name_value, p_domain, 'member',
    'pending_lookup', p_actor_member_id, requested_time, requested_time
  );

  select coalesce(pg_catalog.max(source_row.ordinal), 0) + 1 into next_ordinal
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.role_id = p_role_id and source_row.source_group = 'member';
  -- The typed request stays as the reason after the provider makes the name
  -- canonical.
  insert into app.autonomous_sourcing_target_company_sources (
    role_id, target_company_id, source_group, reason, ordinal, first_seen_at,
    last_seen_at
  ) values (
    p_role_id, created_target_id, 'member',
    pg_catalog.left(
      name_value || coalesce(' (' || p_domain || ')', ''), 1000),
    next_ordinal, requested_time, requested_time
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.target_company_added', 'autonomous_sourcing_target_company',
    created_target_id, 'member'::app.actor_kind, p_actor_member_id,
    p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'targetCompanyId', created_target_id,
      'jobRunId', created_job_run_id,
      'hasDomain', p_domain is not null),
    requested_time
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_target_company', created_target_id,
    pg_catalog.jsonb_build_object(
      'jobRunId', created_job_run_id, 'outboxEventId', created_outbox_id),
    requested_time, requested_time, requested_time + interval '24 hours'
  );

  return query select 'requested'::text, created_target_id, created_job_run_id,
    created_outbox_id, null::uuid, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Worker doors. Lock order: job run, lookup, target. Never a cycle.
-- ---------------------------------------------------------------------------

-- Claim: take the lease and settle whatever a crashed attempt left dispatching as
-- interrupted. The target comes back as it is, so a worker that finds it no longer
-- pending settles the job without calling the provider. The lease is longer than
-- the workflows route's maximum duration, so a live step can never outlive it.
create function private.claim_autonomous_sourcing_target_confirmation(p_job_run_id uuid)
returns table (
  outcome text,
  role_id uuid,
  target_company_id uuid,
  claim_token uuid,
  lease_expires_at timestamptz,
  target_status text,
  target_status_reason text,
  name text,
  requested_domain text,
  query_text text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  job_run_record app.job_runs%rowtype;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::timestamptz, null::text, null::text, null::text, null::text, null::text;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'confirm-autonomous-sourcing-target-company-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_target_company'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::timestamptz, null::text, null::text, null::text, null::text, null::text;
    return;
  end if;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::timestamptz, null::text, null::text, null::text, null::text, null::text;
    return;
  end if;

  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, null::uuid, null::uuid, null::uuid,
      job_run_record.lease_expires_at, null::text, null::text, null::text,
      null::text, null::text;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left dispatching is not
  -- sent again.
  perform private.interrupt_autonomous_sourcing_confirmation(job_run_record.subject_id);

  select target_row.* into target_record
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = job_run_record.subject_id
    and target_row.source_group = 'member'
  for update;
  if target_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::timestamptz, null::text, null::text, null::text, null::text, null::text;
    return;
  end if;

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;

  return query select 'claimed'::text, target_record.role_id, target_record.id,
    new_claim_token, new_lease_expires_at, target_record.status,
    target_record.status_reason, target_record.name, target_record.domain,
    pg_catalog.left(
      target_record.name || coalesce(' ' || target_record.domain, ''), 200);
end
$function$;

-- Begin: the one door between the shared Exa gate and the provider. It writes the
-- dispatching row, so a company is never sent twice. The caps count every lookup,
-- search, persona attempt and judgement batch the Role has in flight.
create function private.begin_autonomous_sourcing_target_confirmation(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_skip_reason text
)
returns table (outcome text, lookup_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_run_record app.job_runs%rowtype;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  lookup_price bigint :=
    private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb);
  effective_cap bigint;
  created_lookup_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_job_run_id is null or p_claim_token is null
    or (p_skip_reason is not null and p_skip_reason <> 'query_refused') then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'confirm-autonomous-sourcing-target-company-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_target_company'
  for update;
  if job_run_record.id is null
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
  where target_row.id = job_run_record.subject_id
    and target_row.source_group = 'member'
  for update;
  if target_record.id is null
    or target_record.status <> 'pending_lookup'
    or exists (
      select 1 from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.target_company_id = target_record.id
        and lookup_row.status <> 'not_sent')
  then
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

  -- A Member removed the company, or an exclusion now covers it, since it was
  -- added. Nothing is paid for.
  if target_record.excluded then
    return query select 'target_removed'::text, null::uuid;
    return;
  end if;
  if private.autonomous_sourcing_target_is_excluded(
    target_record.role_id, target_record.id) then
    return query select 'company_excluded'::text, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = target_record.role_id;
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

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = target_record.role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(target_record.role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(target_record.role_id)
    + lookup_price > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid;
    return;
  end if;

  insert into app.autonomous_sourcing_company_lookups (
    id, role_id, cycle_id, target_company_id, query_text, status
  ) values (
    created_lookup_id, target_record.role_id, null, target_record.id,
    pg_catalog.left(
      target_record.name || coalesce(' ' || target_record.domain, ''), 200),
    'dispatching'
  );
  return query select 'admitted'::text, created_lookup_id;
end
$function$;

-- Settle: record the paid lookup, then end this attempt. The record is not fenced
-- by the claim, because the provider was paid whatever the answer was; the rest
-- is. The lookup must be this job's own.
create function private.settle_autonomous_sourcing_target_confirmation(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_lookup_id uuid,
  p_outcome text,
  p_provider_company_id text,
  p_name text,
  p_domain text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_error_code text,
  p_result_code text,
  p_release boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_run_record app.job_runs%rowtype;
  lookup_record app.autonomous_sourcing_company_lookups%rowtype;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  recorded_outcome text;
  final_status text;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  succeeded boolean;
begin
  if p_job_run_id is null or p_claim_token is null or p_release is null
    or (p_lookup_id is null and (
      p_outcome is not null or p_provider_company_id is not null
      or p_name is not null or p_domain is not null or p_cost_micro_usd is not null
      or p_cost_reported is not null or p_error_code is not null))
    or (p_lookup_id is not null and p_outcome is null)
    or (p_release and p_result_code is not null)
    or (not p_release and (p_result_code is null or p_result_code not in (
      'confirmed', 'not_confirmed', 'uncertain', 'refused', 'already_settled',
      'target_removed', 'company_excluded',
      'provider_not_configured', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_not_entitled', 'provider_rate_limited',
      'provider_unavailable', 'monthly_cap_reached', 'role_inactive')))
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'confirm-autonomous-sourcing-target-company-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_target_company'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if p_lookup_id is not null then
    select lookup_row.* into lookup_record
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.id = p_lookup_id;
    if lookup_record.id is null
      or lookup_record.cycle_id is not null
      or lookup_record.target_company_id is distinct from job_run_record.subject_id then
      return query select 'invalid_request'::text;
      return;
    end if;
    select recorded.outcome into recorded_outcome
    from private.record_autonomous_sourcing_target_lookup(
      p_lookup_id, p_outcome, p_provider_company_id, p_name, p_domain,
      p_cost_micro_usd, p_cost_reported, p_error_code) as recorded;
    if recorded_outcome in ('invalid_request', 'not_found') then
      return query select 'invalid_request'::text;
      return;
    end if;
  end if;

  if job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  select target_row.* into target_record
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = job_run_record.subject_id
  for update;

  -- A rate-limited attempt hands the job back, and the company stays pending for
  -- the next round.
  if p_release then
    update app.job_runs as job_run_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = settled_time
    where job_run_row.id = job_run_record.id;
    return query select 'released'::text;
    return;
  end if;

  -- Nothing is left pending forever: a company the check never reached is not
  -- found, its reason on the job run.
  if target_record.status = 'pending_lookup' then
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'not_found',
      status_reason = 'lookup_failed',
      lock_version = target_row.lock_version + 1,
      updated_at = settled_time
    where target_row.id = target_record.id;
  end if;
  select target_row.status into final_status
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = target_record.id;

  succeeded := p_result_code in (
    'confirmed', 'not_confirmed', 'uncertain', 'refused', 'already_settled',
    'target_removed', 'company_excluded');
  update app.job_runs as job_run_row set
    status = case when succeeded
      then 'succeeded'::app.work_status else 'failed'::app.work_status end,
    error_code = case when succeeded then null else p_result_code end,
    output_summary_json = pg_catalog.jsonb_build_object(
      'resultCode', p_result_code, 'targetStatus', final_status),
    completed_at = settled_time,
    heartbeat_at = settled_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.target_company_checked', 'autonomous_sourcing_target_company',
    target_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', target_record.role_id,
      'targetCompanyId', target_record.id,
      'jobRunId', job_run_record.id,
      'resultCode', p_result_code,
      'targetStatus', final_status),
    settled_time
  );
  return query select 'settled'::text;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that
-- finishes wins and an abandoned final claim becomes visible as retries exhausted.
create function private.dead_letter_autonomous_sourcing_target_confirmation(
  p_job_run_id uuid
)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_run_record app.job_runs%rowtype;
  target_record app.autonomous_sourcing_target_companies%rowtype;
  dead_lettered_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'confirm-autonomous-sourcing-target-company-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_target_company'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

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

  perform private.interrupt_autonomous_sourcing_confirmation(job_run_record.subject_id);
  select target_row.* into target_record
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = job_run_record.subject_id
  for update;
  if target_record.id is not null and target_record.status = 'pending_lookup' then
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'not_found',
      status_reason = 'lookup_failed',
      lock_version = target_row.lock_version + 1,
      updated_at = dead_lettered_time
    where target_row.id = target_record.id;
  end if;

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
    'autonomous_sourcing.target_company_dead_lettered',
    'autonomous_sourcing_target_company', job_run_record.subject_id,
    'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'targetCompanyId', job_run_record.subject_id,
      'jobRunId', job_run_record.id),
    dead_lettered_time
  );
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 10. Comments, grants and checks
-- ---------------------------------------------------------------------------

comment on function private.add_autonomous_sourcing_target_company(
  uuid, uuid, uuid, text, text, uuid, uuid) is
  'PRO-642. Web only. Adds a company to a Role''s target list by name and an optional website as a member company in pending_lookup, with its source row, an outbox event, a job run, an audit row and an idempotency record in one transaction. Nothing is written when the Role or its Company is inactive, an exclusion covers the company, it is already listed or was removed, or one more lookup would pass the Role''s monthly cap. Closed outcomes: requested, replayed, actor_forbidden, invalid_request, role_not_found, role_inactive, company_excluded, target_removed, already_listed, monthly_cap_reached, idempotency_conflict.';
comment on function private.claim_autonomous_sourcing_target_confirmation(uuid) is
  'PRO-642. Worker only. Takes the lease on a Member company check and settles a lookup a lapsed claim left dispatching as interrupted, so it is never sent again. Closed outcomes: claimed, busy, stale, not_found.';
comment on function private.begin_autonomous_sourcing_target_confirmation(uuid, uuid, text) is
  'PRO-642. Worker only. Writes the dispatching lookup that fences the one paid call, after the claim, the target''s state, a removal, an exclusion, the Role and the monthly cap (month spend plus everything the Role has in flight plus this lookup). Closed outcomes: admitted, skipped, already_dispatched, stale, invalid_request, target_removed, company_excluded, role_inactive, monthly_cap_reached.';
comment on function private.settle_autonomous_sourcing_target_confirmation(
  uuid, uuid, uuid, text, text, text, text, bigint, boolean, text, text, boolean) is
  'PRO-642. Worker only. Records the paid lookup (not fenced by the claim) and then, fenced by it, hands the job back for another round or ends it with a result code, one audit row of identifiers and codes, and a target that is never left pending. Closed outcomes: settled, released, stale, invalid_request, not_found.';
comment on function private.dead_letter_autonomous_sourcing_target_confirmation(uuid) is
  'PRO-642. Worker only. Ends a Member company check whose retries are exhausted: a live lease is waited out, a lookup left dispatching becomes interrupted, a company still pending becomes not_found, and the job run is dead-lettered. Closed outcomes: dead_lettered, replayed, busy, not_found.';

revoke all privileges on function
  private.autonomous_sourcing_role_inflight_micro_usd(uuid),
  private.interrupt_autonomous_sourcing_confirmation(uuid),
  private.add_autonomous_sourcing_target_company(uuid, uuid, uuid, text, text, uuid, uuid),
  private.claim_autonomous_sourcing_target_confirmation(uuid),
  private.begin_autonomous_sourcing_target_confirmation(uuid, uuid, text),
  private.settle_autonomous_sourcing_target_confirmation(
    uuid, uuid, uuid, text, text, text, text, bigint, boolean, text, text, boolean),
  private.dead_letter_autonomous_sourcing_target_confirmation(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.add_autonomous_sourcing_target_company(uuid, uuid, uuid, text, text, uuid, uuid)
to provena_web;
grant execute on function
  private.claim_autonomous_sourcing_target_confirmation(uuid),
  private.begin_autonomous_sourcing_target_confirmation(uuid, uuid, text),
  private.settle_autonomous_sourcing_target_confirmation(
    uuid, uuid, uuid, text, text, text, text, bigint, boolean, text, text, boolean),
  private.dead_letter_autonomous_sourcing_target_confirmation(uuid)
to provena_worker;

do $check$
declare
  door text;
  helper text;
begin
  if (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_target_companies_source_group_check')
      not like '%''member''%'
    or (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_target_company_sources_group_check')
      not like '%''member''%'
    or private.autonomous_sourcing_target_group_rank('member') is distinct from 2
    or private.autonomous_sourcing_target_group_rank('market') is distinct from 4
    or (select attribute_row.attnotnull
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass
        and attribute_row.attname = 'cycle_id')
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.autonomous_sourcing_month_spend_micro_usd(uuid)'))
      not like '%cycle_id is null%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)'))
      not like '%if lookup_cycle_id is not null then%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)'))
      like '%if cycle_record.id is not null then%'
    or not private.autonomous_sourcing_persona_json_is_valid(
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'company', pg_catalog.jsonb_build_object(
          'targetCompanyId', '00000000-0000-4000-8000-000000000001',
          'providerCompanyId', 'exa-1'),
        'employment', 'current',
        'titles', pg_catalog.jsonb_build_array('Engineer'),
        'locations', '[]'::pg_catalog.jsonb,
        'experienceYears', pg_catalog.jsonb_build_object('min', 1, 'max', null),
        'minTenureMonths', 12,
        'education', null,
        'sourceGroup', 'member',
        'rationale', 'A member company.'),
      1::smallint, '00000000-0000-4000-8000-000000000001'::uuid)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'job_runs_autonomous_sourcing_confirmation_shape_check'
        and constraint_row.convalidated) then
    raise exception 'The autonomous sourcing member company objects are incomplete.';
  end if;

  -- No helper is callable by a runtime role.
  foreach helper in array array[
    'private.autonomous_sourcing_role_inflight_micro_usd(uuid)',
    'private.interrupt_autonomous_sourcing_confirmation(uuid)',
    'private.autonomous_sourcing_month_spend_micro_usd(uuid)',
    'private.autonomous_sourcing_listed_target_ids(uuid)',
    'private.autonomous_sourcing_target_group_rank(text)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A member company helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  -- The add door is web only.
  door := 'private.add_autonomous_sourcing_target_company(uuid,uuid,uuid,text,text,uuid,uuid)';
  if exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
  ) or not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
    raise exception 'The add company door is not web only.';
  end if;

  -- The four check doors are worker only.
  foreach door in array array[
    'private.claim_autonomous_sourcing_target_confirmation(uuid)',
    'private.begin_autonomous_sourcing_target_confirmation(uuid,uuid,text)',
    'private.settle_autonomous_sourcing_target_confirmation(uuid,uuid,uuid,text,text,text,text,bigint,boolean,text,text,boolean)',
    'private.dead_letter_autonomous_sourcing_target_confirmation(uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) or not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'A member company check door is not worker only: %', door;
    end if;
  end loop;

  -- The redefined record door keeps its worker grant.
  if not pg_catalog.has_function_privilege('provena_worker',
    'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)',
    'EXECUTE') then
    raise exception 'The record door lost its worker grant.';
  end if;
end
$check$;

-- A new web door and four new worker doors the new function calls, so the head
-- and both runtime minimums move to this revision. Nothing is dropped, renamed or
-- re-signed: replaced bodies keep every signature and outcome set, the only
-- loosened column is cycle_id, the new check binds a column no deployed writer
-- sets, and no stored data becomes unreadable (member rows exist only after the
-- new web build writes them). So the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261121004532', '20261117030958', null);

reset search_path;
reset role;

commit;
