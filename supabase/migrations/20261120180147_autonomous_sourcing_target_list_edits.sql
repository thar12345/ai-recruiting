begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-640. A Member pins a target company to the top of the list, unpins it,
-- removes it and brings it back. A removed company is never looked up, planned or
-- searched, and the engine never adds it again or clears its removal: the cycle
-- claim's upsert does not touch `excluded`, and its lookup queue now leaves a
-- removed company out. Removing a company also settles a search that is planned
-- and not yet sent; a search that was dispatched has been paid for and is left
-- alone. Every change is one compare-and-set on the row's lock version and writes
-- one audit row of identifiers and flags.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.not_send_autonomous_sourcing_search(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_target_order(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)') is null then
    raise exception 'An object the autonomous sourcing target list edits rely on is missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Who pinned or removed a company, and when
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_target_companies
  add column pinned_at timestamptz,
  add column pinned_by_member_id uuid,
  add column removed_at timestamptz,
  add column removed_by_member_id uuid,
  add constraint autonomous_sourcing_target_companies_pinned_by_fkey
    foreign key (pinned_by_member_id) references app.members (id) on delete restrict,
  add constraint autonomous_sourcing_target_companies_removed_by_fkey
    foreign key (removed_by_member_id) references app.members (id) on delete restrict;

-- No runtime wrote either flag before this migration, so a row that has one was
-- set by hand. It keeps its flag and gets the time of its last change; a row that
-- has both keeps the removal, because a removed company is never pinned.
update app.autonomous_sourcing_target_companies as target_row set
  pinned_at = case when target_row.pinned and not target_row.excluded
    then target_row.updated_at end,
  removed_at = case when target_row.excluded then target_row.updated_at end,
  pinned = target_row.pinned and not target_row.excluded
where target_row.pinned or target_row.excluded;

alter table app.autonomous_sourcing_target_companies
  add constraint autonomous_sourcing_target_companies_pinned_at_check check (
    pinned = (pinned_at is not null)),
  add constraint autonomous_sourcing_target_companies_pinned_by_check check (
    pinned_by_member_id is null or pinned),
  add constraint autonomous_sourcing_target_companies_removed_at_check check (
    excluded = (removed_at is not null)),
  add constraint autonomous_sourcing_target_companies_removed_by_check check (
    removed_by_member_id is null or excluded),
  add constraint autonomous_sourcing_target_companies_removed_unpinned_check check (
    not (pinned and excluded));

comment on column app.autonomous_sourcing_target_companies.excluded is
  'PRO-640. A Member removed the company from the list (removed_at, removed_by_member_id). It is never looked up, planned or searched, and no worker door sets or clears it. It stays listed, last, so it is not added again and can be restored. The Role exclusion list (PRO-641) is separate and never writes this flag.';
comment on column app.autonomous_sourcing_target_companies.pinned is
  'PRO-640. A Member pinned the company to the top of the list (pinned_at, pinned_by_member_id). A removed company is never pinned.';
comment on column app.autonomous_sourcing_target_companies.pinned_at is
  'PRO-640. When the company was pinned; set exactly when pinned is true. Pins are ordered by it, oldest first.';
comment on column app.autonomous_sourcing_target_companies.pinned_by_member_id is
  'PRO-640. The Member who pinned the company. Null when it is not pinned.';
comment on column app.autonomous_sourcing_target_companies.removed_at is
  'PRO-640. When a Member removed the company; set exactly when excluded is true.';
comment on column app.autonomous_sourcing_target_companies.removed_by_member_id is
  'PRO-640. The Member who removed the company. Null when it is not removed.';

-- ---------------------------------------------------------------------------
-- 2. A search a removal settled
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_searches
  drop constraint autonomous_sourcing_searches_failure_reason_check,
  add constraint autonomous_sourcing_searches_failure_reason_check check (
    failure_reason is null or failure_reason in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'search_interrupted', 'search_outcome_unknown', 'results_not_stored',
      'query_refused', 'cycle_cap_reached', 'monthly_cap_reached', 'not_enabled',
      'role_inactive', 'not_reached', 'configuration_unavailable',
      'target_removed'));

comment on column app.autonomous_sourcing_searches.failure_reason is
  'PRO-634, PRO-640. A closed reason code: the provider error that failed or refused the search, search_interrupted or search_outcome_unknown for an ambiguous one, results_not_stored or configuration_unavailable for a failed one, query_refused, cycle_cap_reached, monthly_cap_reached, not_enabled or role_inactive for one refused before any call, not_reached for one the cycle ended before, and target_removed for a planned one a Member''s removal of its company settled before any call. Null for planned, dispatched and persisted searches.';

-- ---------------------------------------------------------------------------
-- 3. The order: removed last, pins by when they were pinned
-- ---------------------------------------------------------------------------

-- Same signature and result shape as before. A removed company sorts after every
-- other, a pinned company comes first and the oldest pin leads, and a tie falls
-- through to the group, the place in the group and the id as it always did. The
-- planner filters this order and the screen shows all of it, so a removed company
-- is listed but never planned.
create or replace function private.autonomous_sourcing_target_order(p_role_id uuid)
returns table (target_company_id uuid, list_position bigint)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    ranked.target_id,
    pg_catalog.row_number() over (
      order by ranked.excluded, ranked.pinned_at nulls last,
        ranked.group_rank nulls last, ranked.source_ordinal nulls last,
        ranked.target_id)
  from (
    select
      target_row.id as target_id,
      target_row.excluded as excluded,
      target_row.pinned_at as pinned_at,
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

comment on function private.autonomous_sourcing_target_order(uuid) is
  'PRO-639, PRO-640. The one order of a Role''s target companies: pinned ones first by when they were pinned, then by best group, position in the group and id, with removed companies last. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 4. The cycle claim leaves a removed company out of its lookup queue
-- ---------------------------------------------------------------------------

-- A mentioned company that was removed before it was ever looked up would
-- otherwise be paid for. The claim's upsert already leaves `excluded` alone.
do $patch$
declare
  definition text;
  claim_markers text[][] := array[
    array[
      $old$    and target_row.status = 'pending_lookup'
    and not exists ($old$,
      $new$    and target_row.status = 'pending_lookup'
    and not target_row.excluded
    and not exists ($new$
    ]
  ];
  marker_index integer;
  marker text;
  replacement text;
begin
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
-- 5. The edit: one helper, three web doors
-- ---------------------------------------------------------------------------

-- Lock order is the worker's: the Role's open cycle, then the target company,
-- then each planned search. The Role and the Company are never locked, because
-- the dispatch door takes the cycle first and the Role later. A planned search
-- is settled under its own row lock, so the worker either marked it dispatched
-- first, and it is left alone, or finds it settled and moves on.
create function private.edit_autonomous_sourcing_target(
  p_command text,
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_target_company_id uuid,
  p_pinned boolean,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  pinned boolean,
  removed boolean,
  lock_version bigint,
  cancelled_search_count integer,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target_record app.autonomous_sourcing_target_companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  edited_time timestamptz := pg_catalog.transaction_timestamp();
  next_lock bigint;
  next_pinned boolean;
  next_removed boolean;
  already_done boolean;
  cancelled_ids uuid[] := '{}'::uuid[];
  planned_search_id uuid;
  done_outcome text;
  audit_action text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::boolean,
      null::bigint, null::integer, false;
    return;
  end if;

  if p_command is null or p_command not in ('pin', 'remove', 'restore')
    or (p_command = 'pin') is distinct from (p_pinned is not null)
    or p_role_id is null or p_target_company_id is null
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::boolean, null::boolean,
      null::bigint, null::integer, false;
    return;
  end if;

  if not exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.id = p_target_company_id and target_row.role_id = p_role_id
  ) then
    return query select 'not_found'::text, null::boolean, null::boolean,
      null::bigint, null::integer, false;
    return;
  end if;

  perform 1 from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
    and cycle_row.status not in ('completed', 'failed')
  order by cycle_row.id
  for update;

  select target_row.* into target_record
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = p_target_company_id and target_row.role_id = p_role_id
  for no key update;
  if target_record.id is null then
    return query select 'not_found'::text, null::boolean, null::boolean,
      null::bigint, null::integer, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.target_list:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', p_command,
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'targetCompanyId', p_target_company_id,
      'pinned', p_pinned,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the company as it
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
        is distinct from 'autonomous_sourcing_target_company'
      or idempotency_record.resource_id is distinct from p_target_company_id then
      return query select 'idempotency_conflict'::text, target_record.pinned,
        target_record.excluded, target_record.lock_version, 0, false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'pinned')::boolean,
      (idempotency_record.response_json ->> 'removed')::boolean,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      (idempotency_record.response_json ->> 'cancelledSearchCount')::integer,
      true;
    return;
  end if;

  -- The state already is what was asked for: nothing to write or audit. This
  -- comes before the compare-and-set, so a stale repeat never reports a conflict.
  already_done := case p_command
    when 'pin' then target_record.pinned = p_pinned
    when 'remove' then target_record.excluded
    else not target_record.excluded
  end;
  if already_done then
    return query select 'unchanged'::text, target_record.pinned,
      target_record.excluded, target_record.lock_version, 0, false;
    return;
  end if;

  if target_record.lock_version <> p_expected_lock_version then
    return query select 'state_conflict'::text, target_record.pinned,
      target_record.excluded, target_record.lock_version, 0, false;
    return;
  end if;

  -- A removed company cannot be pinned: restore it first.
  if p_command = 'pin' and p_pinned and target_record.excluded then
    return query select 'target_removed'::text, target_record.pinned,
      target_record.excluded, target_record.lock_version, 0, false;
    return;
  end if;

  if p_command = 'pin' then
    next_pinned := p_pinned;
    next_removed := false;
    update app.autonomous_sourcing_target_companies as target_row set
      pinned = p_pinned,
      pinned_at = case when p_pinned then edited_time end,
      pinned_by_member_id = case when p_pinned then p_actor_member_id end,
      lock_version = target_row.lock_version + 1,
      updated_at = edited_time
    where target_row.id = target_record.id
    returning target_row.lock_version into next_lock;
    done_outcome := case when p_pinned then 'pinned' else 'unpinned' end;
    audit_action := case when p_pinned then 'autonomous_sourcing.target_pinned'
      else 'autonomous_sourcing.target_unpinned' end;
  elsif p_command = 'remove' then
    next_pinned := false;
    next_removed := true;
    update app.autonomous_sourcing_target_companies as target_row set
      excluded = true,
      removed_at = edited_time,
      removed_by_member_id = p_actor_member_id,
      pinned = false,
      pinned_at = null,
      pinned_by_member_id = null,
      lock_version = target_row.lock_version + 1,
      updated_at = edited_time
    where target_row.id = target_record.id
    returning target_row.lock_version into next_lock;
    -- Only a search that has not been sent. One that was dispatched, or ended
    -- after a call, has been paid for and stays as it is.
    for planned_search_id in
      select search_row.id
      from app.autonomous_sourcing_searches as search_row
      where search_row.target_company_id = target_record.id
        and search_row.status = 'planned'
      order by search_row.id
      for update
    loop
      perform private.not_send_autonomous_sourcing_search(
        planned_search_id, 'target_removed');
      cancelled_ids := cancelled_ids || planned_search_id;
    end loop;
    done_outcome := 'removed';
    audit_action := 'autonomous_sourcing.target_removed';
  else
    next_pinned := false;
    next_removed := false;
    update app.autonomous_sourcing_target_companies as target_row set
      excluded = false,
      removed_at = null,
      removed_by_member_id = null,
      lock_version = target_row.lock_version + 1,
      updated_at = edited_time
    where target_row.id = target_record.id
    returning target_row.lock_version into next_lock;
    done_outcome := 'restored';
    audit_action := 'autonomous_sourcing.target_restored';
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    audit_action, 'autonomous_sourcing_target_company', target_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'pinned', target_record.pinned,
      'removed', target_record.excluded,
      'lockVersion', target_record.lock_version),
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'targetCompanyId', target_record.id,
      'pinned', next_pinned,
      'removed', next_removed,
      'lockVersion', next_lock,
      'cancelledSearchIds', pg_catalog.to_jsonb(cancelled_ids)),
    edited_time
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_target_company', target_record.id,
    pg_catalog.jsonb_build_object(
      'outcome', done_outcome,
      'pinned', next_pinned,
      'removed', next_removed,
      'lockVersion', next_lock,
      'cancelledSearchCount', pg_catalog.cardinality(cancelled_ids)),
    edited_time, edited_time, edited_time + interval '24 hours'
  );

  return query select done_outcome, next_pinned, next_removed, next_lock,
    pg_catalog.cardinality(cancelled_ids), false;
end
$function$;

create function private.set_autonomous_sourcing_target_pin(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_target_company_id uuid,
  p_pinned boolean,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  pinned boolean,
  removed boolean,
  lock_version bigint,
  cancelled_search_count integer,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select edited.*
  from private.edit_autonomous_sourcing_target(
    'pin', p_actor_member_id, p_actor_auth_user_id, p_role_id, p_target_company_id,
    p_pinned, p_expected_lock_version, p_idempotency_key, p_correlation_id) as edited;
$function$;

create function private.remove_autonomous_sourcing_target(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_target_company_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  pinned boolean,
  removed boolean,
  lock_version bigint,
  cancelled_search_count integer,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select edited.*
  from private.edit_autonomous_sourcing_target(
    'remove', p_actor_member_id, p_actor_auth_user_id, p_role_id, p_target_company_id,
    null::boolean, p_expected_lock_version, p_idempotency_key, p_correlation_id) as edited;
$function$;

create function private.restore_autonomous_sourcing_target(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_target_company_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  pinned boolean,
  removed boolean,
  lock_version bigint,
  cancelled_search_count integer,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select edited.*
  from private.edit_autonomous_sourcing_target(
    'restore', p_actor_member_id, p_actor_auth_user_id, p_role_id, p_target_company_id,
    null::boolean, p_expected_lock_version, p_idempotency_key, p_correlation_id) as edited;
$function$;

comment on function private.edit_autonomous_sourcing_target(
  text, uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid) is
  'PRO-640. The one edit of a target company behind the three web doors: pin or unpin, remove, restore. Checks the Active Member pair, compares and sets the row''s lock version, replays a finished request, writes one audit row of identifiers and flags and one idempotency record. A removal also settles the company''s planned searches as not_sent with target_removed; it locks the open cycle, then the company, then each planned search. Helper, granted to no runtime.';
comment on function private.set_autonomous_sourcing_target_pin(
  uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid) is
  'PRO-640. Web only. Pins a target company to the top of its Role''s list, or unpins it. Closed outcomes: pinned, unpinned, unchanged, replayed, actor_forbidden, invalid_request, not_found, state_conflict, idempotency_conflict, target_removed.';
comment on function private.remove_autonomous_sourcing_target(
  uuid, uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-640. Web only. Removes a target company: it is never looked up, planned or searched, and its planned searches are settled as not sent. Closed outcomes: removed, unchanged, replayed, actor_forbidden, invalid_request, not_found, state_conflict, idempotency_conflict.';
comment on function private.restore_autonomous_sourcing_target(
  uuid, uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-640. Web only. Brings a removed target company back, unpinned. Closed outcomes: restored, unchanged, replayed, actor_forbidden, invalid_request, not_found, state_conflict, idempotency_conflict.';

revoke all privileges on function
  private.edit_autonomous_sourcing_target(
    text, uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid),
  private.set_autonomous_sourcing_target_pin(
    uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid),
  private.remove_autonomous_sourcing_target(uuid, uuid, uuid, uuid, bigint, uuid, uuid),
  private.restore_autonomous_sourcing_target(uuid, uuid, uuid, uuid, bigint, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.set_autonomous_sourcing_target_pin(
    uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid),
  private.remove_autonomous_sourcing_target(uuid, uuid, uuid, uuid, bigint, uuid, uuid),
  private.restore_autonomous_sourcing_target(uuid, uuid, uuid, uuid, bigint, uuid, uuid)
to provena_web;

do $check$
declare
  door text;
begin
  if (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid
        = 'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
        and attribute_row.attname in (
          'pinned_at', 'pinned_by_member_id', 'removed_at', 'removed_by_member_id')
        and not attribute_row.attisdropped) <> 4
    or (select pg_catalog.count(*)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid
        = 'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
        and constraint_row.conname in (
          'autonomous_sourcing_target_companies_pinned_at_check',
          'autonomous_sourcing_target_companies_pinned_by_check',
          'autonomous_sourcing_target_companies_removed_at_check',
          'autonomous_sourcing_target_companies_removed_by_check',
          'autonomous_sourcing_target_companies_removed_unpinned_check',
          'autonomous_sourcing_target_companies_pinned_by_fkey',
          'autonomous_sourcing_target_companies_removed_by_fkey')) <> 7
    or (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_searches_failure_reason_check')
      not like '%target_removed%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.autonomous_sourcing_target_order(uuid)'))
      not like '%pinned_at%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
        where proc_row.oid = pg_catalog.to_regprocedure(
          'private.claim_autonomous_sourcing_cycle(uuid)'))
      not like '%and not target_row.excluded%'
    or pg_catalog.to_regprocedure(
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure(
      'private.set_autonomous_sourcing_target_pin(uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure(
      'private.remove_autonomous_sourcing_target(uuid,uuid,uuid,uuid,bigint,uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure(
      'private.restore_autonomous_sourcing_target(uuid,uuid,uuid,uuid,bigint,uuid,uuid)')
      is null then
    raise exception 'The autonomous sourcing target list edit objects are incomplete.';
  end if;

  -- The helper is callable by no runtime role.
  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      'EXECUTE')
  ) then
    raise exception 'The target edit helper is callable by a runtime role.';
  end if;

  -- Each door is web only.
  foreach door in array array[
    'private.set_autonomous_sourcing_target_pin(uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
    'private.remove_autonomous_sourcing_target(uuid,uuid,uuid,uuid,bigint,uuid,uuid)',
    'private.restore_autonomous_sourcing_target(uuid,uuid,uuid,uuid,bigint,uuid,uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) or not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
      raise exception 'A target edit door is not web only: %', door;
    end if;
  end loop;
end
$check$;

-- Purely additive: nullable columns and checks no deployed writer can violate
-- (no runtime wrote either flag), a reason added to a closed list, a replaced
-- helper with its signature and shape unchanged, a cycle claim that only
-- filters a queue, and three new web doors. Only the web build calls them, so the
-- head and the web minimum move to this revision. The worker behaves the same
-- against the earlier schema, so its minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261120180147', '20261117030958', null);

reset search_path;
reset role;

commit;
