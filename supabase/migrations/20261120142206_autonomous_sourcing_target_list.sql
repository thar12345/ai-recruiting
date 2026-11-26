begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-639. A Member sees every company the engine plans to search for a Role,
-- in the order the planner will take them, with the group each came from, why it
-- is listed and whether it has been searched.
--
-- Each company gets one source row per group that listed it, so the reason is
-- kept after a later cycle reads a newer Role Brain. One helper holds the order,
-- and both the persona-stage planner and the web door read it, so the screen and
-- the planner cannot disagree. The planner and the cycle claim are changed in
-- place with their signatures and result shapes unchanged.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.role_brain_items') is null
    or pg_catalog.to_regclass('app.ai_runs') is null
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.claim_autonomous_sourcing_persona_stage(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_text(text)') is null then
    raise exception 'An object the autonomous sourcing target list relies on is missing.';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.source_group <> 'mentioned'
  ) then
    raise exception 'A target company that is not mentioned already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Why each company is listed: one row per target company and group
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_target_company_sources (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  target_company_id uuid not null,
  source_group text not null,
  reason text not null,
  ordinal integer not null,
  role_brain_item_id uuid,
  ai_run_id uuid,
  first_seen_at timestamptz not null default pg_catalog.transaction_timestamp(),
  last_seen_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_target_company_sources_pkey primary key (id),
  constraint autonomous_sourcing_target_company_sources_group_key
    unique (target_company_id, source_group),
  constraint autonomous_sourcing_target_company_sources_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_target_company_sources_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_target_company_sources_item_fkey
    foreign key (role_brain_item_id)
    references app.role_brain_items (id) on delete restrict,
  constraint autonomous_sourcing_target_company_sources_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_target_company_sources_group_check check (
    source_group in ('mentioned', 'recommended', 'market')),
  constraint autonomous_sourcing_target_company_sources_reason_check check (
    pg_catalog.char_length(pg_catalog.btrim(reason)) between 1 and 1000),
  constraint autonomous_sourcing_target_company_sources_ordinal_check check (ordinal >= 1),
  constraint autonomous_sourcing_target_company_sources_mentioned_check check (
    (source_group = 'mentioned' and role_brain_item_id is not null and ai_run_id is null)
    or (source_group <> 'mentioned' and role_brain_item_id is null)),
  constraint autonomous_sourcing_target_company_sources_seen_check check (
    last_seen_at >= first_seen_at)
);

comment on table app.autonomous_sourcing_target_company_sources is
  'PRO-639. Why a company is on a Role''s target list: one row per target company and group that listed it. A mentioned row points at the Role Brain item and is rewritten by each cycle that reads the item again; a recommended row (PRO-644) points at the AI run that suggested it; market rows come with the market signals. Holds company text only, no personal data.';
comment on column app.autonomous_sourcing_target_company_sources.reason is
  'The words shown to the Member: for a mentioned company the Role Brain item text, whitespace collapsed and cut at 1,000 characters.';
comment on column app.autonomous_sourcing_target_company_sources.ordinal is
  'The company''s position within its group, from 1. For a mentioned company it is its place among the distinct target_company items of the Role Brain version that last listed it. The order helper sorts by it after the group.';
comment on column app.autonomous_sourcing_target_company_sources.role_brain_item_id is
  'The target_company item a mentioned row came from. Null for every other group.';
comment on column app.autonomous_sourcing_target_company_sources.ai_run_id is
  'The AI run that recommended the company. Null for a mentioned row.';
comment on column app.autonomous_sourcing_target_company_sources.last_seen_at is
  'The last time a cycle listed the company under this group.';

create index autonomous_sourcing_target_company_sources_role_idx
  on app.autonomous_sourcing_target_company_sources (role_id);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['autonomous_sourcing_target_company_sources'] loop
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

comment on column app.autonomous_sourcing_target_companies.rank is
  'PRO-639. The company''s place in the Role Brain list of the cycle that last listed it. Only the lookup queue reads it; the order of the target list is private.autonomous_sourcing_target_order.';
comment on column app.autonomous_sourcing_target_companies.reason is
  'PRO-639. Superseded by app.autonomous_sourcing_target_company_sources. No door writes it.';

-- ---------------------------------------------------------------------------
-- 2. The order: one rule for the screen and the planner
-- ---------------------------------------------------------------------------

-- A group's place in the order, from 1, in the order of the domain tuple
-- autonomousSourcingTargetSourceGroups. scripts/database/autonomous-sourcing-
-- target-group-catalogue.test.ts keeps the literal and the tuple equal.
create function private.autonomous_sourcing_target_group_rank(p_source_group text)
returns integer
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.array_position(
    pg_catalog.string_to_array($groups$mentioned,recommended,market$groups$, ','),
    p_source_group);
$function$;

-- Every target company of a Role with its place in the list: pinned first, then
-- by the best group that lists it, then by its position in that group, then by
-- id. A company with no source row sorts last, so it is never hidden. Whoever
-- lists or plans companies reads this and filters it; approval-rate and openness
-- inputs join here and nowhere else.
create function private.autonomous_sourcing_target_order(p_role_id uuid)
returns table (target_company_id uuid, list_position bigint)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    ranked.target_id,
    pg_catalog.row_number() over (
      order by ranked.pinned desc, ranked.group_rank nulls last,
        ranked.source_ordinal nulls last, ranked.target_id)
  from (
    select
      target_row.id as target_id,
      target_row.pinned as pinned,
      best.group_rank as group_rank,
      best.source_ordinal as source_ordinal
    from app.autonomous_sourcing_target_companies as target_row
    left join lateral (
      select
        private.autonomous_sourcing_target_group_rank(source_row.source_group) as group_rank,
        source_row.ordinal as source_ordinal
      from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.target_company_id = target_row.id
      order by group_rank, source_ordinal
      limit 1
    ) as best on true
    where target_row.role_id = p_role_id
  ) as ranked;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Recording the mentioned sources of one Role Brain version
-- ---------------------------------------------------------------------------

-- Rebuilds the item list the cycle claim builds its mentioned targets from (the
-- distinct normalized target_company items, first by position, at most 50) and
-- upserts one mentioned source per target that version lists. A later cycle
-- over a newer version rewrites the reason, ordinal and item and never adds a
-- second row.
create function private.record_autonomous_sourcing_mentioned_sources(
  p_role_id uuid,
  p_role_brain_version_id uuid
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  recorded integer;
begin
  insert into app.autonomous_sourcing_target_company_sources as source_row (
    role_id, target_company_id, source_group, reason, ordinal, role_brain_item_id
  )
  select
    p_role_id, target_row.id, 'mentioned',
    pg_catalog.left(listed.company_text, 1000), listed.list_ordinal, listed.item_id
  from (
    select
      limited.company_key, limited.company_text, limited.item_id,
      (pg_catalog.row_number() over (order by limited.ordinal))::integer as list_ordinal
    from (
      select first_item.company_key, first_item.company_text, first_item.item_id,
        first_item.ordinal
      from (
        select distinct on (item_text.company_key)
          item_text.company_key, item_text.company_text, item_text.item_id,
          item_text.ordinal
        from (
          select
            item_row.id as item_id,
            item_row.ordinal,
            private.autonomous_sourcing_company_text(item_row.display_text) as company_text,
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              pg_catalog.lower(
                private.autonomous_sourcing_company_text(item_row.display_text)),
              'UTF8'), 'sha256'), 'hex') as company_key
          from app.role_brain_items as item_row
          where item_row.role_brain_version_id = p_role_brain_version_id
            and item_row.section = 'target_company'
        ) as item_text
        where item_text.company_text <> ''
        order by item_text.company_key, item_text.ordinal
      ) as first_item
      order by first_item.ordinal
      limit 50
    ) as limited
  ) as listed
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.role_id = p_role_id
    and target_row.source_group = 'mentioned'
    and target_row.source_key = listed.company_key
    and target_row.mentioned_in_role_brain_version_id = p_role_brain_version_id
  on conflict (target_company_id, source_group) do update set
    reason = excluded.reason,
    ordinal = excluded.ordinal,
    role_brain_item_id = excluded.role_brain_item_id,
    last_seen_at = pg_catalog.transaction_timestamp();
  get diagnostics recorded = row_count;
  return recorded;
end
$function$;

-- Targets written before this migration have no source row. Each distinct
-- (Role, version) is recorded once, and the migration stops if any mentioned
-- target is still without one.
do $backfill$
declare
  listed record;
begin
  for listed in
    select distinct target_row.role_id, target_row.mentioned_in_role_brain_version_id as version_id
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.source_group = 'mentioned'
  loop
    perform private.record_autonomous_sourcing_mentioned_sources(
      listed.role_id, listed.version_id);
  end loop;
  if exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.source_group = 'mentioned'
      and not exists (
        select 1 from app.autonomous_sourcing_target_company_sources as source_row
        where source_row.target_company_id = target_row.id
          and source_row.source_group = 'mentioned')
  ) then
    raise exception 'A mentioned target company has no mentioned source after the backfill.';
  end if;
end
$backfill$;

-- ---------------------------------------------------------------------------
-- 4. The planner and the cycle claim, changed in place
-- ---------------------------------------------------------------------------

-- The persona stage takes its companies from the shared order instead of sorting
-- target rows itself, and the cycle claim records the mentioned sources right
-- after it writes the targets. Everything else in each body is the earlier
-- definition, so each is changed with every anchor checked once.
do $patch$
declare
  definition text;
  persona_markers text[][] := array[
    array[
      $old$        (pg_catalog.row_number() over (
          order by target_row.pinned desc, target_row.rank nulls last, target_row.id
        ))::integer as plan_position
      from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = cycle_record.role_id$old$,
      $new$        (pg_catalog.row_number() over (order by ordered.list_position))::integer
          as plan_position
      from app.autonomous_sourcing_target_companies as target_row
      join private.autonomous_sourcing_target_order(cycle_record.role_id) as ordered
        on ordered.target_company_id = target_row.id
      where target_row.role_id = cycle_record.role_id$new$
    ],
    array[
      $old$      order by target_row.pinned desc, target_row.rank nulls last, target_row.id
      limit policy_record.companies_per_cycle$old$,
      $new$      order by ordered.list_position
      limit policy_record.companies_per_cycle$new$
    ]
  ];
  claim_markers text[][] := array[
    array[
      $old$      updated_at = pg_catalog.transaction_timestamp();

    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'planning',$old$,
      $new$      updated_at = pg_catalog.transaction_timestamp();

    perform private.record_autonomous_sourcing_mentioned_sources(
      cycle_record.role_id, cycle_record.role_brain_version_id);

    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'planning',$new$
    ]
  ];
  marker_index integer;
  marker text;
  replacement text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.claim_autonomous_sourcing_persona_stage(uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  for marker_index in 1 .. pg_catalog.array_length(persona_markers, 1) loop
    marker := persona_markers[marker_index][1];
    replacement := persona_markers[marker_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected claim_autonomous_sourcing_persona_stage definition at marker %', marker_index;
    end if;
    definition := pg_catalog.replace(definition, marker, replacement);
  end loop;
  execute definition;

  select pg_catalog.pg_get_functiondef(
    'private.claim_autonomous_sourcing_cycle(uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  for marker_index in 1 .. pg_catalog.array_length(claim_markers, 1) loop
    marker := claim_markers[marker_index][1];
    replacement := claim_markers[marker_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected claim_autonomous_sourcing_cycle definition at marker %', marker_index;
    end if;
    definition := pg_catalog.replace(definition, marker, replacement);
  end loop;
  execute definition;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 5. Web read: a Role's target list with its order, sources and search status
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_target_list(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  list_json jsonb,
  companies_json jsonb,
  truncated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  listed_companies jsonb := '[]'::jsonb;
  listed_total bigint := 0;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
  order by cycle_row.cycle_number desc
  limit 1;

  -- The planner's scope: a company the Role Brain named is listed for the cycle
  -- that read it, and the other groups are listed whenever they exist.
  if cycle_record.id is not null then
    select
      coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'targetCompanyId', scoped.target_id,
          'position', scoped.list_position,
          'name', scoped.name,
          'domain', scoped.domain,
          'identified', scoped.provider_company_id is not null,
          'status', scoped.status,
          'statusReason', scoped.status_reason,
          'excluded', scoped.excluded,
          'pinned', scoped.pinned,
          'lockVersion', scoped.lock_version,
          'sources', (
            select coalesce(pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'group', source_row.source_group,
                'reason', source_row.reason,
                'lastSeenAt', source_row.last_seen_at)
              order by private.autonomous_sourcing_target_group_rank(source_row.source_group),
                source_row.ordinal), '[]'::jsonb)
            from app.autonomous_sourcing_target_company_sources as source_row
            where source_row.target_company_id = scoped.target_id),
          'lastSearch', (
            select pg_catalog.jsonb_build_object(
              'status', search_row.status,
              'profilesFound', search_row.profiles_found,
              'settledAt', search_row.settled_at,
              'cycleNumber', search_cycle.cycle_number)
            from app.autonomous_sourcing_searches as search_row
            join app.autonomous_sourcing_cycles as search_cycle
              on search_cycle.id = search_row.cycle_id
            where search_row.target_company_id = scoped.target_id
            order by search_cycle.cycle_number desc
            limit 1))
        order by scoped.list_position) filter (where scoped.list_position <= 200),
        '[]'::jsonb),
      pg_catalog.count(*)
    into listed_companies, listed_total
    from (
      select
        target_row.id as target_id,
        target_row.name as name,
        target_row.domain as domain,
        target_row.provider_company_id as provider_company_id,
        target_row.status as status,
        target_row.status_reason as status_reason,
        target_row.excluded as excluded,
        target_row.pinned as pinned,
        target_row.lock_version as lock_version,
        pg_catalog.row_number() over (order by ordered.list_position) as list_position
      from private.autonomous_sourcing_target_order(p_role_id) as ordered
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.id = ordered.target_company_id
      where target_row.source_group <> 'mentioned'
        or target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id
    ) as scoped;
  end if;

  return query select
    'loaded'::text,
    pg_catalog.jsonb_build_object(
      'enabled', coalesce(settings_record.enabled, false),
      'pauseReason', settings_record.pause_reason,
      'cycleNumber', cycle_record.cycle_number),
    listed_companies,
    listed_total > 200;
end
$function$;

comment on function private.load_autonomous_sourcing_target_list(uuid, uuid, uuid) is
  'PRO-639. Web only. A Role''s target companies in the planner''s order, at most 200, each with its position, status, lock version and the groups and reasons that list it. Closed outcomes: loaded, actor_forbidden, role_not_found. Writes nothing.';
comment on function private.autonomous_sourcing_target_order(uuid) is
  'PRO-639. The one order of a Role''s target companies: pinned, best group, position in the group, id. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_target_group_rank(text) is
  'PRO-639. A source group''s place in the order, in the order of the domain tuple. Helper, granted to no runtime.';
comment on function private.record_autonomous_sourcing_mentioned_sources(uuid, uuid) is
  'PRO-639. Writes the mentioned source rows of one Role Brain version. Helper called by the cycle claim, granted to no runtime.';

revoke all privileges on function
  private.autonomous_sourcing_target_group_rank(text),
  private.autonomous_sourcing_target_order(uuid),
  private.record_autonomous_sourcing_mentioned_sources(uuid, uuid),
  private.load_autonomous_sourcing_target_list(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_autonomous_sourcing_target_list(uuid, uuid, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_company_sources') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_group_rank(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_target_order(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_mentioned_sources(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)') is null
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.claim_autonomous_sourcing_persona_stage(uuid)'))
      not like '%autonomous_sourcing_target_order%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.claim_autonomous_sourcing_persona_stage(uuid)'))
      like '%rank nulls last%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.claim_autonomous_sourcing_cycle(uuid)'))
      not like '%record_autonomous_sourcing_mentioned_sources%' then
    raise exception 'The autonomous sourcing target list objects are incomplete.';
  end if;

  -- Only the web door is callable by a runtime role.
  if exists (
    select 1
    from (values
      ('private.autonomous_sourcing_target_group_rank(text)'),
      ('private.autonomous_sourcing_target_order(uuid)'),
      ('private.record_autonomous_sourcing_mentioned_sources(uuid,uuid)')
    ) as helper(signature)
    cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')
  ) then
    raise exception 'A target list helper is callable by a runtime role.';
  end if;
  if exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(
      runtime_role.role_name,
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)', 'EXECUTE')
  ) or not pg_catalog.has_function_privilege(
    'provena_web', 'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)', 'EXECUTE') then
    raise exception 'The target list door is not web only.';
  end if;
end
$check$;

-- Purely additive: a new table and its backfill, helpers no runtime calls, a new
-- web read door, and two worker doors replaced with their signatures and result
-- shapes unchanged. Only the web build calls the new door, so the head and the web
-- minimum move to this revision. The worker behaves the same against the earlier
-- schema, so its minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261120142206', '20261117030958', null);

reset search_path;
reset role;

commit;
