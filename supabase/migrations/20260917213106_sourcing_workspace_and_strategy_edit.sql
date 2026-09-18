begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- F2: the Sourcing tab reads a Role's stored strategy, and removing a chip
-- appends an immutable human_edit version
-- ---------------------------------------------------------------------------

-- `app.strategies` and `app.strategy_versions` were recreated as empty shells
-- with no runtime grants by 20260917042941, which also dropped the trigger
-- that used to open a strategy root on approval. Nothing here adds a table or
-- a column: `filters_json`, `filters_display_text`, `criteria_display_text`,
-- `change_reason`, `role_brain_version_id` and the `human_edit` source already
-- exist with the shape a human edit needs. This migration adds the two doors:
-- a read that returns the Role's current version or an honest empty state, and
-- a write that appends one version by hand.
--
-- A human edit needs a base version, and F2 does not create a root: the first
-- writer of a Role's strategy is F3's agent turn. A Role with no root reads as
-- an empty strategy and refuses an edit as `conflict`, the same way a save
-- against a stale pointer does -- there is no chip to remove from nothing.
--
-- Archived Roles still load, read-only: `screens.md`'s Roles-home history
-- keeps an archived Role's tabs reachable. Editing one is refused as
-- `role_locked` rather than folded into `role_not_found`, because the Role
-- and its Company both still exist; only the door to write is shut.

-- ---------------------------------------------------------------------------
-- Reading a Role's strategy
-- ---------------------------------------------------------------------------

create function private.load_sourcing_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_brain_approved boolean,
  strategy_id uuid,
  lock_version bigint,
  current_version_id uuid,
  latest_approved_version_id uuid,
  current_version_json jsonb,
  turns_json jsonb,
  latest_run_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  -- Archived reads read-only, so the join does not exclude an archived Role
  -- the way `load_campaign_sequence`'s does.
  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, '[]'::jsonb, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source::text,
    'spec', version_row.filters_json,
    'filtersDisplayText', version_row.filters_display_text,
    'criteriaDisplayText', version_row.criteria_display_text,
    'changeReason', version_row.change_reason,
    'createdAt', version_row.created_at,
    'createdByName', author_row.display_name
  ) into current_version
  from app.strategy_versions as version_row
  left join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, '[]'::jsonb,
    null::jsonb;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'The Sourcing tab''s read: the Role''s current strategy version, or an honest empty state when no root exists yet. Chat turns and the latest run are the ticket''s placeholders until F3 and F6.';

-- ---------------------------------------------------------------------------
-- Removing a filter by hand
-- ---------------------------------------------------------------------------

-- The application layer re-reads the workspace, removes one chip in pure
-- code, re-validates the spec and renders its display text; this command
-- takes the result and appends it under compare-and-swap. It does not compile
-- a provider filter tree and does not contact anything: writing a strategy is
-- not a search.
create function private.save_sourcing_strategy_edit(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_spec jsonb,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_change_reason text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  version_id uuid,
  version_number integer,
  lock_version bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_hash text;
  new_strategy_id uuid;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
  updated_lock_version bigint;
  role_brain_version uuid;
  company_brain_version uuid;
  filter_count integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- The shape backstop. `sourcingSearchSpecSchema` is the authority on the
  -- spec's content; this refuses a request this door cannot describe before
  -- it is trusted to compute a hash or hold a lock.
  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or p_spec is null
    or pg_catalog.jsonb_typeof(p_spec) <> 'object'
    or pg_catalog.jsonb_typeof(p_spec -> 'filters') <> 'array'
    or pg_catalog.jsonb_typeof(p_spec -> 'ranking') <> 'array'
    or pg_catalog.jsonb_typeof(p_spec -> 'sort') <> 'string'
    or p_filters_display_text is null
    or pg_catalog.btrim(p_filters_display_text) = ''
    or pg_catalog.length(p_filters_display_text) > 20000
    or p_criteria_display_text is null
    or pg_catalog.btrim(p_criteria_display_text) = ''
    or pg_catalog.length(p_criteria_display_text) > 20000
    or p_change_reason is null
    or pg_catalog.btrim(p_change_reason) = ''
    or pg_catalog.length(p_change_reason) > 2000
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- Re-checked here rather than trusted from the tab's lock, following
  -- `save_campaign_sequence`: a lock on a tab is a screen, and approval fails
  -- closed at the door.
  select brain_row.current_version_id into role_brain_version
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version
  from app.company_brains as brain_row
  where brain_row.company_id = role_record.company_id;

  request_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(p_role_id::text || ':' || p_spec::text, 'UTF8')
    ),
    'hex'
  );

  -- A retry of an edit that already landed answers with the version it wrote,
  -- following `save_campaign_sequence`'s replay rather than comparing the
  -- request hash: the key is generated fresh per command, never reused for a
  -- different one.
  select existing_record.* into idempotency_record
  from app.idempotency_records as existing_record
  where existing_record.scope = 'sourcing.strategy_edit'
    and existing_record.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.id is not null then
    return query
    select
      'replayed'::text,
      (idempotency_record.response_json ->> 'strategyId')::uuid,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'versionNumber')::integer,
      (idempotency_record.response_json ->> 'lockVersion')::bigint;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id
  for update;

  -- No root exists until F3's first agent turn writes one; a human edit needs
  -- a base version, so there is nothing here to CAS against.
  if strategy_record.id is null then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if strategy_record.current_version_id
      is distinct from p_expected_current_version_id
    or (p_expected_lock_version is not null
      and strategy_record.lock_version <> p_expected_lock_version)
  then
    return query select 'conflict'::text, strategy_record.id, null::uuid,
      null::integer, strategy_record.lock_version;
    return;
  end if;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.strategy_versions as version_row
  where version_row.strategy_id = strategy_record.id;

  insert into app.strategy_versions (
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, change_reason,
    created_by_member_id
  )
  values (
    new_version_id,
    strategy_record.id,
    new_version_number,
    strategy_record.current_version_id,
    'human_edit'::app.strategy_version_source,
    role_brain_version,
    company_brain_version,
    p_spec,
    p_filters_display_text,
    p_criteria_display_text,
    p_change_reason,
    p_actor_member_id
  );

  -- Approval withdraws by arithmetic: `latest_approved_version_id` is left
  -- alone, so it stops equalling the new current pointer.
  update app.strategies as strategy_row
  set
    current_version_id = new_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version into updated_lock_version;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  )
  values (
    'sourcing.strategy_edit',
    p_idempotency_key,
    request_hash,
    'completed',
    'strategy_version',
    new_version_id,
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'versionNumber', new_version_number,
      'lockVersion', updated_lock_version
    ),
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + '30 days'::interval
  );

  select pg_catalog.jsonb_array_length(p_spec -> 'filters') into filter_count;

  -- The strategy is client-confidential, so the audit records that a version
  -- exists and never what it filters for.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'sourcing.strategy_edited', 'strategy_version', new_version_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'currentVersionId', strategy_record.current_version_id
    ),
    pg_catalog.jsonb_build_object(
      'versionNumber', new_version_number,
      'filterCount', filter_count
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'saved'::text, strategy_record.id, new_version_id,
    new_version_number, updated_lock_version;
end
$function$;

comment on function private.save_sourcing_strategy_edit(
  uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid
) is
  'Removing a filter by hand: appends one immutable human_edit version and repoints the strategy. Refuses a Role nobody approved a Brain for, an archived Role, and a stale or missing root.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.load_sourcing_workspace(uuid, uuid, uuid),
  private.save_sourcing_strategy_edit(
    uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid
  )
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_sourcing_workspace(uuid, uuid, uuid),
  private.save_sourcing_strategy_edit(
    uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid
  )
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260917213106', '20260917042941', null);

reset search_path;
reset role;

commit;
