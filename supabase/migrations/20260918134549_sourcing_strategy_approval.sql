begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- F5: approving a Role's current sourcing strategy version
-- ---------------------------------------------------------------------------

-- `app.strategy_approvals` is the same bare, immutable shell F2 found:
-- `unique (strategy_version_id)`, no default on `approved_at`, and the
-- `strategy_approvals_immutable` trigger already refuses update and delete
-- with `55000`. Nothing here adds a table, column or index. Approval is a
-- pointer at an exact version, never a boolean: `app.strategies` already
-- carries `latest_approved_version_id`, and both `save_sourcing_strategy_edit`
-- and `complete_sourcing_chat_turn` move only `current_version_id`, so any
-- later version withdraws approval by arithmetic the moment the two pointers
-- stop matching -- this migration adds no write there and no new column.
--
-- Run stays disabled in F5 by owner decision (F6 gates it); this command's
-- only effect is the pointer, the immutable ledger row and the audit trail.
create function private.set_sourcing_strategy_approval(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_approved boolean,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  lock_version bigint,
  latest_approved_version_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  role_brain_version uuid;
  current_filter_count integer;
  updated_lock_version bigint;
  updated_pointer uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  if p_approved is null or p_correlation_id is null
    or p_expected_current_version_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  -- Re-checked at the door rather than trusted from the tab's lock, following
  -- `save_sourcing_strategy_edit`. Withdraw is the fail-safe direction and is
  -- never gated on the Brain.
  if p_approved then
    select brain_row.current_version_id into role_brain_version
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
    for share;

    if role_brain_version is null then
      return query select 'role_brain_not_approved'::text, null::uuid,
        null::bigint, null::uuid;
      return;
    end if;
  end if;

  -- Lock order stays role_brains then strategies, matching
  -- `save_sourcing_strategy_edit`.
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id
  for update;

  if strategy_record.id is null then
    return query select 'conflict'::text, null::uuid, null::bigint, null::uuid;
    return;
  end if;

  if strategy_record.current_version_id
      is distinct from p_expected_current_version_id
    or (p_expected_lock_version is not null
      and strategy_record.lock_version <> p_expected_lock_version)
  then
    return query select 'conflict'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  if p_approved then
    select pg_catalog.jsonb_array_length(version_row.filters_json -> 'filters')
    into current_filter_count
    from app.strategy_versions as version_row
    where version_row.id = strategy_record.current_version_id
      and version_row.strategy_id = strategy_record.id;

    if coalesce(current_filter_count, 0) = 0 then
      return query select 'strategy_empty'::text, strategy_record.id,
        strategy_record.lock_version,
        strategy_record.latest_approved_version_id;
      return;
    end if;
  end if;

  -- Undo is refused while a search runs against this Role. This is the
  -- command's own policy: nothing in the schema prevents it, and F6's run
  -- request must take this same `app.strategies` row lock to serialize
  -- against it rather than racing this check.
  if not p_approved and exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  ) then
    return query select 'run_active'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  -- Approving a version that is already the approved one, or withdrawing when
  -- the current version is not the approved one, changes nothing: the second
  -- case already reads as withdrawn by arithmetic, so there is no pointer to
  -- clear and no ledger row to write.
  if p_approved
    and strategy_record.latest_approved_version_id
      = strategy_record.current_version_id
  then
    return query select 'approved'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  if not p_approved
    and strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'withdrawn'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  if p_approved then
    -- Re-approving a version already attested (after an intervening withdraw)
    -- keeps the first ledger row rather than writing a second one: the row is
    -- immutable product history, and the pointer -- not the row -- is what
    -- moves.
    insert into app.strategy_approvals (
      id, strategy_version_id, approved_by_member_id, approved_at
    )
    values (
      pg_catalog.gen_random_uuid(), strategy_record.current_version_id,
      p_actor_member_id, pg_catalog.transaction_timestamp()
    )
    on conflict (strategy_version_id) do nothing;
  end if;

  update app.strategies as strategy_row
  set
    latest_approved_version_id = case
      when p_approved then strategy_record.current_version_id
    end,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version, strategy_row.latest_approved_version_id
    into updated_lock_version, updated_pointer;

  -- The audit records which version was attested or withdrawn and never the
  -- filters or ranking inside it, which is client-confidential.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    case
      when p_approved then 'sourcing.strategy_approved'
      else 'sourcing.strategy_approval_withdrawn'
    end,
    'strategy_version', strategy_record.current_version_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'latestApprovedVersionId', strategy_record.latest_approved_version_id
    ),
    pg_catalog.jsonb_build_object('latestApprovedVersionId', updated_pointer),
    pg_catalog.transaction_timestamp()
  );

  return query select
    case when p_approved then 'approved' else 'withdrawn' end::text,
    strategy_record.id, updated_lock_version, updated_pointer;
end
$function$;

comment on function private.set_sourcing_strategy_approval(
  uuid, uuid, uuid, bigint, uuid, boolean, uuid
) is
  'Approves or withdraws approval of a Role''s exact current sourcing strategy version. Approval is a pointer, not a boolean: any later version withdraws it by arithmetic. Refuses an unapproved Role Brain, an empty spec, and an undo while a search is active; re-approving a version keeps its first ledger row.';

-- ---------------------------------------------------------------------------
-- The workspace read now reports the approval pointer and whether a search
-- is active, so the Sourcing tab can render Approve/Undo without a second
-- round trip.
-- ---------------------------------------------------------------------------

drop function private.load_sourcing_workspace(uuid, uuid, uuid);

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
  latest_run_json jsonb,
  approval_json jsonb,
  run_active boolean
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
  turns jsonb;
  approval jsonb;
  active_run boolean;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean;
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
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', turn_row.id,
        'status', turn_row.status,
        'progressLabel', turn_row.progress_label,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'assumptions', turn_row.assumptions_json,
        'errorCode', turn_row.error_code,
        'baseVersionId', turn_row.base_version_id,
        'resultVersionId', turn_row.result_version_id,
        'createdAt', turn_row.created_at,
        'completedAt', turn_row.completed_at
      )
      order by turn_row.created_at, turn_row.id
    ),
    '[]'::jsonb
  ) into turns
  from (
    select newest_turn.*
    from app.sourcing_chat_turns as newest_turn
    where newest_turn.role_id = p_role_id
    order by newest_turn.created_at desc, newest_turn.id desc
    limit 20
  ) as turn_row;

  active_run := exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  );

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, null::jsonb,
      null::jsonb, active_run;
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

  if strategy_record.latest_approved_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', approved_version_row.id,
      'versionNumber', approved_version_row.version_number,
      'approvedAt', approval_row.approved_at,
      'approvedByName', approver_row.display_name
    ) into approval
    from app.strategy_versions as approved_version_row
    join app.strategy_approvals as approval_row
      on approval_row.strategy_version_id = approved_version_row.id
    left join app.members as approver_row
      on approver_row.id = approval_row.approved_by_member_id
    where approved_version_row.id = strategy_record.latest_approved_version_id
      and approved_version_row.strategy_id = strategy_record.id;
  end if;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    null::jsonb, approval, active_run;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'The Sourcing tab''s read: the Role''s current strategy version, its newest twenty chat turns, whether a search is currently active, and who approved which version when the approval pointer is set. The latest run is F6''s placeholder.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.load_sourcing_workspace(uuid, uuid, uuid),
  private.set_sourcing_strategy_approval(
    uuid, uuid, uuid, bigint, uuid, boolean, uuid
  )
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_sourcing_workspace(uuid, uuid, uuid),
  private.set_sourcing_strategy_approval(
    uuid, uuid, uuid, bigint, uuid, boolean, uuid
  )
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260918134549', '20260917042941', null);

reset search_path;
reset role;

commit;
