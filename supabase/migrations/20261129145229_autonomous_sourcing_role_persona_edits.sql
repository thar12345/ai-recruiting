begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-785. A Member changes a Role's personas: edit, add, retire, restore and hand back.
--
-- A persona is never edited in place. A Member's edit or add writes a new version marked as theirs
-- (origin human_edit, their id), and the persona is then held by that Member, so the persona writer's
-- completion refuses to write or retire it until the Member hands it back. A Member can retire a
-- persona with a note and restore it. No door here calls a model.
--
-- 1. app.autonomous_sourcing_role_persona_actions: one immutable row for every Member action, with
--    the lock version the persona had after it. Retire notes live here and nowhere else.
-- 2. A held persona is active (a check): a retirement clears the hold and a restore sets it.
-- 3. private.guard_autonomous_sourcing_role_persona() is replaced in full with the one transition the
--    store did not allow, retired to active, which only a restore makes: the retirement columns
--    cleared, a fresh hold, the same pointer and a higher lock version.
-- 4. private.change_autonomous_sourcing_role_persona behind three thin doors (retire, restore,
--    release), the edit door, the add door and a read door with everything a screen needs.
--
-- Locks. Every door takes the Member pair for share, then the Company for share, the Role for no key
-- update and the persona for update: the order of the store's complete door, so a Member action and a
-- completing persona run meet on the Role row and one of them answers member_held, persona_not_found
-- or stale. The read door takes no lock.
--
-- The doors check structure, ranges, the company rule, the active count and the label rule, as the
-- complete door does. What only code can judge (the title and place rules, protected attributes, the
-- seniority band) is checked by the application command before it calls a door, and the door cannot.
-- A label, a rationale and a retire note typed by a Member can name people.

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
    'app.roles', 'app.companies', 'app.members', 'app.role_brains', 'app.role_brain_versions',
    'app.audit_events', 'app.idempotency_records', 'app.autonomous_sourcing_settings',
    'app.autonomous_sourcing_policy_versions', 'app.autonomous_sourcing_briefs',
    'app.autonomous_sourcing_target_companies', 'app.autonomous_sourcing_persona_runs',
    'app.autonomous_sourcing_role_personas', 'app.autonomous_sourcing_role_persona_versions',
    'app.autonomous_sourcing_role_persona_companies', 'app.schema_revisions']::text[] loop
    if pg_catalog.to_regclass(required_table) is null then
      raise exception 'The Member persona edit prerequisites are missing: %.', required_table;
    end if;
  end loop;
  foreach required_function in array array[
    'private.reject_immutable_product_row()',
    'private.current_autonomous_sourcing_policy()',
    'private.guard_autonomous_sourcing_role_persona()',
    'private.autonomous_sourcing_role_persona_spec_is_valid(jsonb, integer)',
    'private.autonomous_sourcing_role_persona_line_is_valid(text, integer)',
    'private.autonomous_sourcing_role_persona_offerable_companies(uuid)',
    'private.complete_autonomous_sourcing_persona_run(uuid, uuid, jsonb, uuid[], uuid[], uuid)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The Member persona edit prerequisites are missing: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'autonomous_sourcing_settings.persona_mode',
    'autonomous_sourcing_policy_versions.personas_per_role_max',
    'autonomous_sourcing_policy_versions.persona_source_companies_max',
    'role_brain_versions.seniority_band_json',
    'role_brains.latest_approved_version_id']::text[] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = ('app.' || pg_catalog.split_part(required_column, '.', 1))::pg_catalog.regclass
        and attribute_row.attname = pg_catalog.split_part(required_column, '.', 2)
        and not attribute_row.attisdropped)
    then
      raise exception 'The Member persona edit prerequisites are missing: %.', required_column;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgname = 'autonomous_sourcing_role_personas_guard'
      and trigger_row.tgrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
      and not trigger_row.tgisinternal)
  then
    raise exception 'The Member persona edit prerequisites are missing: the persona guard trigger.';
  end if;
  if pg_catalog.to_regclass('app.autonomous_sourcing_role_persona_actions') is not null
    or pg_catalog.to_regprocedure('private.change_autonomous_sourcing_role_persona(text, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)') is not null
    or pg_catalog.to_regprocedure('private.edit_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, text, jsonb, uuid, uuid)') is not null
  then
    raise exception 'The Member persona edit objects already exist.';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_role_personas as persona_row
    where persona_row.held_by_member_id is not null and persona_row.status <> 'active')
  then
    raise exception 'A retired Role persona is held, so the held-active check cannot be added.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The action table
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_role_persona_actions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  persona_id uuid not null,
  action text not null,
  member_id uuid not null,
  version_id uuid,
  note text,
  lock_version_after bigint not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_role_persona_actions_pkey primary key (id),
  constraint autonomous_sourcing_role_persona_actions_lock_key
    unique (persona_id, lock_version_after),
  constraint autonomous_sourcing_role_persona_actions_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_role_persona_actions_persona_fkey
    foreign key (persona_id, role_id)
    references app.autonomous_sourcing_role_personas (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_actions_version_fkey
    foreign key (version_id, persona_id)
    references app.autonomous_sourcing_role_persona_versions (id, persona_id) on delete restrict,
  constraint autonomous_sourcing_role_persona_actions_member_fkey
    foreign key (member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_role_persona_actions_action_check check (
    action in ('edited', 'added', 'retired', 'restored', 'released')),
  constraint autonomous_sourcing_role_persona_actions_version_check check (
    (action in ('edited', 'added')) = (version_id is not null)),
  constraint autonomous_sourcing_role_persona_actions_note_check check (
    (action = 'retired') = (note is not null)
    and (note is null or private.autonomous_sourcing_role_persona_line_is_valid(note, 300))),
  constraint autonomous_sourcing_role_persona_actions_lock_check check (lock_version_after > 0)
);

create index autonomous_sourcing_role_persona_actions_role_idx
  on app.autonomous_sourcing_role_persona_actions (role_id, created_at desc);

create trigger autonomous_sourcing_role_persona_actions_immutable
  before update or delete on app.autonomous_sourcing_role_persona_actions
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array['autonomous_sourcing_role_persona_actions'] loop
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
-- 2. A held persona is active
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_role_personas
  add constraint autonomous_sourcing_role_personas_held_active_check check (
    held_by_member_id is null or status = 'active');

-- ---------------------------------------------------------------------------
-- 3. The persona guard, with the restore transition
-- ---------------------------------------------------------------------------

-- A persona row changes only forward. Counters, the pointer, the hold columns and the retirement
-- columns are the only columns an update may change. The pointer's foreign key names the Role, not the
-- persona: a composite key that names the persona's own primary key reads to Prisma as one-to-one
-- (PRO-92), so this trigger is what keeps the pointer on a version of the same persona. A retired
-- persona changes only through a restore: active again with every retirement column cleared, held by
-- the restoring Member from this transaction, the same pointer and a higher lock version.
create or replace function private.guard_autonomous_sourcing_role_persona()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  old_number integer;
  restoring boolean;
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
  if old.status = 'retired' then
    restoring := new.status = 'active'
      and new.retired_reason is null
      and new.retired_at is null
      and new.retired_by_member_id is null
      and new.retired_by_run_id is null
      and new.held_by_member_id is not null
      and new.held_at is not distinct from pg_catalog.transaction_timestamp()
      and new.current_version_id is not distinct from old.current_version_id
      and new.lock_version > old.lock_version;
    if not restoring and (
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

-- ---------------------------------------------------------------------------
-- 4. Retire, restore and release: one helper
-- ---------------------------------------------------------------------------

create function private.change_autonomous_sourcing_role_persona(
  p_command text,
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_persona_id uuid,
  p_expected_lock_version bigint,
  p_note text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  persona_status text,
  held boolean,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_company_id uuid;
  setting_mode text;
  persona_record app.autonomous_sourcing_role_personas%rowtype;
  version_label text;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  active_total integer;
  new_lock bigint;
  new_status text;
  new_held boolean;
  done_outcome text;
  audit_action text;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share)
  then
    return query select 'actor_forbidden'::text, null::text, null::boolean, null::bigint, false;
    return;
  end if;

  if p_command is null or p_command not in ('retire', 'restore', 'release')
    or p_role_id is null or p_persona_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null or p_correlation_id is null
    or (p_command = 'retire') <> (p_note is not null)
    or (p_note is not null
      and not private.autonomous_sourcing_role_persona_line_is_valid(p_note, 300))
  then
    return query select 'invalid_request'::text, null::text, null::boolean, null::bigint, false;
    return;
  end if;

  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = p_role_id;
  if role_company_id is null then
    return query select 'role_not_found'::text, null::text, null::boolean, null::bigint, false;
    return;
  end if;
  perform 1 from app.companies as company_row where company_row.id = role_company_id for share;
  perform 1 from app.roles as role_row where role_row.id = p_role_id for no key update;

  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = p_role_id;
  if setting_mode is distinct from 'role_personas' then
    return query select 'not_role_personas'::text, null::text, null::boolean, null::bigint, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.role_personas:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', p_command || '_autonomous_sourcing_role_persona',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'personaId', p_persona_id,
      'expectedLockVersion', p_expected_lock_version,
      'note', p_note)::text,
    'UTF8'), 'sha256'), 'hex');
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type is distinct from 'autonomous_sourcing_role_persona'
    then
      return query select 'idempotency_conflict'::text, null::text, null::boolean, null::bigint, false;
      return;
    end if;
    return query select 'replayed'::text,
      idempotency_record.response_json ->> 'personaStatus',
      (idempotency_record.response_json ->> 'held')::boolean,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  select persona_row.* into persona_record
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.id = p_persona_id and persona_row.role_id = p_role_id
  for update;
  if persona_record.id is null then
    return query select 'persona_not_found'::text, null::text, null::boolean, null::bigint, false;
    return;
  end if;

  if (p_command = 'retire' and persona_record.status = 'retired')
    or (p_command = 'restore' and persona_record.status = 'active')
    or (p_command = 'release' and persona_record.held_by_member_id is null)
  then
    return query select 'unchanged'::text, persona_record.status,
      persona_record.held_by_member_id is not null, persona_record.lock_version, false;
    return;
  end if;
  if persona_record.lock_version <> p_expected_lock_version then
    return query select 'stale'::text, persona_record.status,
      persona_record.held_by_member_id is not null, persona_record.lock_version, false;
    return;
  end if;

  select pg_catalog.count(*)::integer into active_total
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.role_id = p_role_id and persona_row.status = 'active';
  if p_command = 'retire' and active_total < 2 then
    return query select 'last_persona'::text, persona_record.status,
      persona_record.held_by_member_id is not null, persona_record.lock_version, false;
    return;
  end if;
  if p_command = 'restore' then
    policy_record := private.current_autonomous_sourcing_policy();
    if active_total >= policy_record.personas_per_role_max then
      return query select 'persona_count'::text, persona_record.status,
        persona_record.held_by_member_id is not null, persona_record.lock_version, false;
      return;
    end if;
    select version_row.label into version_label
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.id = persona_record.current_version_id
      and version_row.role_id = p_role_id;
    if exists (
      select 1 from app.autonomous_sourcing_role_personas as other_row
      join app.autonomous_sourcing_role_persona_versions as other_version
        on other_version.id = other_row.current_version_id
      where other_row.role_id = p_role_id and other_row.status = 'active'
        and pg_catalog.lower(other_version.label) = pg_catalog.lower(version_label))
    then
      return query select 'label_duplicate'::text, persona_record.status,
        persona_record.held_by_member_id is not null, persona_record.lock_version, false;
      return;
    end if;
  end if;

  if p_command = 'retire' then
    update app.autonomous_sourcing_role_personas as persona_row
    set status = 'retired',
      retired_reason = 'member_retired',
      retired_at = changed_time,
      retired_by_member_id = p_actor_member_id,
      held_by_member_id = null,
      held_at = null,
      lock_version = persona_row.lock_version + 1,
      updated_at = changed_time
    where persona_row.id = persona_record.id
    returning persona_row.lock_version into new_lock;
    done_outcome := 'retired';
    audit_action := 'autonomous_sourcing.role_persona_retired';
  elsif p_command = 'restore' then
    update app.autonomous_sourcing_role_personas as persona_row
    set status = 'active',
      retired_reason = null,
      retired_at = null,
      retired_by_member_id = null,
      retired_by_run_id = null,
      held_by_member_id = p_actor_member_id,
      held_at = changed_time,
      lock_version = persona_row.lock_version + 1,
      updated_at = changed_time
    where persona_row.id = persona_record.id
    returning persona_row.lock_version into new_lock;
    done_outcome := 'restored';
    audit_action := 'autonomous_sourcing.role_persona_restored';
  else
    update app.autonomous_sourcing_role_personas as persona_row
    set held_by_member_id = null,
      held_at = null,
      lock_version = persona_row.lock_version + 1,
      updated_at = changed_time
    where persona_row.id = persona_record.id
    returning persona_row.lock_version into new_lock;
    done_outcome := 'released';
    audit_action := 'autonomous_sourcing.role_persona_released';
  end if;
  new_status := case when p_command = 'retire' then 'retired' else 'active' end;
  new_held := p_command = 'restore';

  insert into app.autonomous_sourcing_role_persona_actions (
    role_id, persona_id, action, member_id, note, lock_version_after, created_at
  ) values (
    p_role_id, persona_record.id,
    case p_command when 'retire' then 'retired' when 'restore' then 'restored' else 'released' end,
    p_actor_member_id, p_note, new_lock, changed_time);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    audit_action, 'autonomous_sourcing_role_persona', persona_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'personaId', persona_record.id,
      'status', persona_record.status,
      'held', persona_record.held_by_member_id is not null,
      'lockVersion', persona_record.lock_version),
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'personaId', persona_record.id,
      'status', new_status,
      'held', new_held,
      'lockVersion', new_lock),
    changed_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_role_persona', persona_record.id,
    pg_catalog.jsonb_build_object(
      'outcome', done_outcome,
      'personaStatus', new_status,
      'held', new_held,
      'lockVersion', new_lock),
    changed_time, changed_time, changed_time + interval '24 hours');

  return query select done_outcome, new_status, new_held, new_lock, false;
end
$function$;

create function private.retire_autonomous_sourcing_role_persona(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_persona_id uuid,
  p_expected_lock_version bigint,
  p_note text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  persona_status text,
  held boolean,
  lock_version bigint,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select changed.outcome, changed.persona_status, changed.held, changed.lock_version,
    changed.was_replayed
  from private.change_autonomous_sourcing_role_persona(
    'retire', p_actor_member_id, p_actor_auth_user_id, p_role_id, p_persona_id,
    p_expected_lock_version, p_note, p_idempotency_key, p_correlation_id) as changed
$function$;

create function private.restore_autonomous_sourcing_role_persona(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_persona_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  persona_status text,
  held boolean,
  lock_version bigint,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select changed.outcome, changed.persona_status, changed.held, changed.lock_version,
    changed.was_replayed
  from private.change_autonomous_sourcing_role_persona(
    'restore', p_actor_member_id, p_actor_auth_user_id, p_role_id, p_persona_id,
    p_expected_lock_version, null, p_idempotency_key, p_correlation_id) as changed
$function$;

create function private.release_autonomous_sourcing_role_persona(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_persona_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  persona_status text,
  held boolean,
  lock_version bigint,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select changed.outcome, changed.persona_status, changed.held, changed.lock_version,
    changed.was_replayed
  from private.change_autonomous_sourcing_role_persona(
    'release', p_actor_member_id, p_actor_auth_user_id, p_role_id, p_persona_id,
    p_expected_lock_version, null, p_idempotency_key, p_correlation_id) as changed
$function$;

-- ---------------------------------------------------------------------------
-- 5. The edit door
-- ---------------------------------------------------------------------------

create function private.edit_autonomous_sourcing_role_persona(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_persona_id uuid,
  p_expected_lock_version bigint,
  p_label text,
  p_rationale text,
  p_spec jsonb,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  version_id uuid,
  version_number integer,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_company_id uuid;
  setting_mode text;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  persona_record app.autonomous_sourcing_role_personas%rowtype;
  current_version app.autonomous_sourcing_role_persona_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  offered uuid[];
  kept_companies uuid[];
  newest_brief_id uuid;
  new_version_id uuid;
  new_number integer;
  new_lock bigint;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share)
  then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, null::bigint, false;
    return;
  end if;

  if p_role_id is null or p_persona_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_label is null or p_rationale is null
    or p_spec is null or pg_catalog.jsonb_typeof(p_spec) <> 'object'
    or p_idempotency_key is null or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::bigint, false;
    return;
  end if;

  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = p_role_id;
  if role_company_id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer, null::bigint, false;
    return;
  end if;
  perform 1 from app.companies as company_row where company_row.id = role_company_id for share;
  perform 1 from app.roles as role_row where role_row.id = p_role_id for no key update;

  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = p_role_id;
  if setting_mode is distinct from 'role_personas' then
    return query select 'not_role_personas'::text, null::uuid, null::integer, null::bigint, false;
    return;
  end if;

  policy_record := private.current_autonomous_sourcing_policy();
  if not private.autonomous_sourcing_role_persona_spec_is_valid(
      p_spec, policy_record.persona_source_companies_max)
    or not private.autonomous_sourcing_role_persona_line_is_valid(p_label, 80)
    or not private.autonomous_sourcing_role_persona_line_is_valid(p_rationale, 300)
  then
    return query select 'spec_invalid'::text, null::uuid, null::integer, null::bigint, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.role_personas:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'edit_autonomous_sourcing_role_persona',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'personaId', p_persona_id,
      'expectedLockVersion', p_expected_lock_version,
      'label', p_label,
      'rationale', p_rationale,
      'spec', p_spec)::text,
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
        is distinct from 'autonomous_sourcing_role_persona_version'
    then
      return query select 'idempotency_conflict'::text, null::uuid, null::integer, null::bigint, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'versionNumber')::integer,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  select persona_row.* into persona_record
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.id = p_persona_id and persona_row.role_id = p_role_id
  for update;
  if persona_record.id is null then
    return query select 'persona_not_found'::text, null::uuid, null::integer, null::bigint, false;
    return;
  end if;
  select version_row.* into current_version
  from app.autonomous_sourcing_role_persona_versions as version_row
  where version_row.id = persona_record.current_version_id and version_row.role_id = p_role_id;
  if persona_record.status <> 'active' then
    return query select 'persona_retired'::text, current_version.id,
      current_version.version_number, persona_record.lock_version, false;
    return;
  end if;
  if persona_record.lock_version <> p_expected_lock_version then
    return query select 'stale'::text, current_version.id, current_version.version_number,
      persona_record.lock_version, false;
    return;
  end if;
  if current_version.spec_json = p_spec and current_version.label = p_label
    and current_version.rationale = p_rationale
  then
    return query select 'unchanged'::text, current_version.id, current_version.version_number,
      persona_record.lock_version, false;
    return;
  end if;

  offered := coalesce(array(
    select offerable.target_company_id
    from private.autonomous_sourcing_role_persona_offerable_companies(p_role_id) as offerable),
    array[]::uuid[]);
  kept_companies := coalesce(array(
    select company_row.target_company_id
    from app.autonomous_sourcing_role_persona_companies as company_row
    where company_row.persona_version_id = current_version.id and company_row.role_id = p_role_id),
    array[]::uuid[]);
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements_text(
      (p_spec -> 'currentEmployers') || (p_spec -> 'pastEmployers')) as employer (id)
    where employer.id::uuid <> all (offered) and employer.id::uuid <> all (kept_companies))
  then
    return query select 'company_not_offered'::text, current_version.id,
      current_version.version_number, persona_record.lock_version, false;
    return;
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_role_personas as other_row
    join app.autonomous_sourcing_role_persona_versions as other_version
      on other_version.id = other_row.current_version_id
    where other_row.role_id = p_role_id and other_row.status = 'active'
      and other_row.id <> persona_record.id
      and pg_catalog.lower(other_version.label) = pg_catalog.lower(p_label))
  then
    return query select 'label_duplicate'::text, current_version.id,
      current_version.version_number, persona_record.lock_version, false;
    return;
  end if;

  select run_row.brief_id into newest_brief_id
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = p_role_id
  order by run_row.created_at desc, run_row.id desc
  limit 1;
  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1 into new_number
  from app.autonomous_sourcing_role_persona_versions as version_row
  where version_row.persona_id = persona_record.id;

  insert into app.autonomous_sourcing_role_persona_versions (
    role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale,
    brief_id, created_by_member_id, created_at
  ) values (
    p_role_id, persona_record.id, new_number, 'human_edit', 2, p_spec, p_label, p_rationale,
    newest_brief_id, p_actor_member_id, changed_time
  ) returning id into new_version_id;
  insert into app.autonomous_sourcing_role_persona_companies (
    persona_version_id, role_id, kind, ordinal, target_company_id
  )
  select new_version_id, p_role_id, 'source', (listed.ordinal - 1)::smallint, listed.id::uuid
  from pg_catalog.jsonb_array_elements_text(p_spec -> 'currentEmployers')
    with ordinality as listed (id, ordinal);
  insert into app.autonomous_sourcing_role_persona_companies (
    persona_version_id, role_id, kind, ordinal, target_company_id
  )
  select new_version_id, p_role_id, 'past', (listed.ordinal - 1)::smallint, listed.id::uuid
  from pg_catalog.jsonb_array_elements_text(p_spec -> 'pastEmployers')
    with ordinality as listed (id, ordinal);
  update app.autonomous_sourcing_role_personas as persona_row
  set current_version_id = new_version_id,
    held_by_member_id = p_actor_member_id,
    held_at = changed_time,
    lock_version = persona_row.lock_version + 1,
    updated_at = changed_time
  where persona_row.id = persona_record.id
  returning persona_row.lock_version into new_lock;

  insert into app.autonomous_sourcing_role_persona_actions (
    role_id, persona_id, action, member_id, version_id, lock_version_after, created_at
  ) values (
    p_role_id, persona_record.id, 'edited', p_actor_member_id, new_version_id, new_lock,
    changed_time);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.role_persona_edited', 'autonomous_sourcing_role_persona',
    persona_record.id, 'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'personaId', persona_record.id,
      'versionId', current_version.id,
      'versionNumber', current_version.version_number,
      'lockVersion', persona_record.lock_version),
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'personaId', persona_record.id,
      'versionId', new_version_id,
      'versionNumber', new_number,
      'lockVersion', new_lock,
      'titleCount', pg_catalog.jsonb_array_length(p_spec -> 'titles'),
      'currentEmployerCount', pg_catalog.jsonb_array_length(p_spec -> 'currentEmployers'),
      'pastEmployerCount', pg_catalog.jsonb_array_length(p_spec -> 'pastEmployers')),
    changed_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_role_persona_version', new_version_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'edited',
      'versionNumber', new_number,
      'lockVersion', new_lock),
    changed_time, changed_time, changed_time + interval '24 hours');

  return query select 'edited'::text, new_version_id, new_number, new_lock, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The add door
-- ---------------------------------------------------------------------------

create function private.add_autonomous_sourcing_role_persona(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_label text,
  p_rationale text,
  p_spec jsonb,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  persona_id uuid,
  version_id uuid,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_company_id uuid;
  setting_mode text;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  offered uuid[];
  active_total integer;
  newest_brief_id uuid;
  new_persona_id uuid;
  new_version_id uuid;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share)
  then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;

  if p_role_id is null or p_label is null or p_rationale is null or p_spec is null
    or pg_catalog.jsonb_typeof(p_spec) <> 'object' or p_idempotency_key is null
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;

  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = p_role_id;
  if role_company_id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;
  perform 1 from app.companies as company_row where company_row.id = role_company_id for share;
  perform 1 from app.roles as role_row where role_row.id = p_role_id for no key update;

  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = p_role_id;
  if setting_mode is distinct from 'role_personas' then
    return query select 'not_role_personas'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;

  policy_record := private.current_autonomous_sourcing_policy();
  if not private.autonomous_sourcing_role_persona_spec_is_valid(
      p_spec, policy_record.persona_source_companies_max)
    or not private.autonomous_sourcing_role_persona_line_is_valid(p_label, 80)
    or not private.autonomous_sourcing_role_persona_line_is_valid(p_rationale, 300)
  then
    return query select 'spec_invalid'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.role_personas:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'add_autonomous_sourcing_role_persona',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'label', p_label,
      'rationale', p_rationale,
      'spec', p_spec)::text,
    'UTF8'), 'sha256'), 'hex');
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type is distinct from 'autonomous_sourcing_role_persona'
    then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::bigint, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'versionId')::uuid,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  offered := coalesce(array(
    select offerable.target_company_id
    from private.autonomous_sourcing_role_persona_offerable_companies(p_role_id) as offerable),
    array[]::uuid[]);
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements_text(
      (p_spec -> 'currentEmployers') || (p_spec -> 'pastEmployers')) as employer (id)
    where employer.id::uuid <> all (offered))
  then
    return query select 'company_not_offered'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;

  select pg_catalog.count(*)::integer into active_total
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.role_id = p_role_id and persona_row.status = 'active';
  if active_total >= policy_record.personas_per_role_max then
    return query select 'persona_count'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_role_personas as other_row
    join app.autonomous_sourcing_role_persona_versions as other_version
      on other_version.id = other_row.current_version_id
    where other_row.role_id = p_role_id and other_row.status = 'active'
      and pg_catalog.lower(other_version.label) = pg_catalog.lower(p_label))
  then
    return query select 'label_duplicate'::text, null::uuid, null::uuid, null::bigint, false;
    return;
  end if;

  select run_row.brief_id into newest_brief_id
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = p_role_id
  order by run_row.created_at desc, run_row.id desc
  limit 1;

  insert into app.autonomous_sourcing_role_personas (role_id)
  values (p_role_id)
  returning id into new_persona_id;
  insert into app.autonomous_sourcing_role_persona_versions (
    role_id, persona_id, version_number, origin, schema_version, spec_json, label, rationale,
    brief_id, created_by_member_id, created_at
  ) values (
    p_role_id, new_persona_id, 1, 'human_edit', 2, p_spec, p_label, p_rationale,
    newest_brief_id, p_actor_member_id, changed_time
  ) returning id into new_version_id;
  insert into app.autonomous_sourcing_role_persona_companies (
    persona_version_id, role_id, kind, ordinal, target_company_id
  )
  select new_version_id, p_role_id, 'source', (listed.ordinal - 1)::smallint, listed.id::uuid
  from pg_catalog.jsonb_array_elements_text(p_spec -> 'currentEmployers')
    with ordinality as listed (id, ordinal);
  insert into app.autonomous_sourcing_role_persona_companies (
    persona_version_id, role_id, kind, ordinal, target_company_id
  )
  select new_version_id, p_role_id, 'past', (listed.ordinal - 1)::smallint, listed.id::uuid
  from pg_catalog.jsonb_array_elements_text(p_spec -> 'pastEmployers')
    with ordinality as listed (id, ordinal);
  update app.autonomous_sourcing_role_personas as persona_row
  set current_version_id = new_version_id,
    held_by_member_id = p_actor_member_id,
    held_at = changed_time,
    lock_version = 1,
    updated_at = changed_time
  where persona_row.id = new_persona_id;

  insert into app.autonomous_sourcing_role_persona_actions (
    role_id, persona_id, action, member_id, version_id, lock_version_after, created_at
  ) values (
    p_role_id, new_persona_id, 'added', p_actor_member_id, new_version_id, 1, changed_time);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.role_persona_added', 'autonomous_sourcing_role_persona',
    new_persona_id, 'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'personaId', new_persona_id,
      'versionId', new_version_id,
      'versionNumber', 1,
      'lockVersion', 1,
      'titleCount', pg_catalog.jsonb_array_length(p_spec -> 'titles'),
      'currentEmployerCount', pg_catalog.jsonb_array_length(p_spec -> 'currentEmployers'),
      'pastEmployerCount', pg_catalog.jsonb_array_length(p_spec -> 'pastEmployers')),
    changed_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_role_persona', new_persona_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'added',
      'versionId', new_version_id,
      'lockVersion', 1),
    changed_time, changed_time, changed_time + interval '24 hours');

  return query select 'added'::text, new_persona_id, new_version_id, 1::bigint, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. The read door
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_role_persona_edit_context(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, context_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  setting_mode text;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  brain_record app.role_brains%rowtype;
  band_value jsonb;
  brain_version_value uuid;
  current_brief_value uuid;
  offerable_value jsonb;
  personas_value jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status)
  then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if p_role_id is null or not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id)
  then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = p_role_id;
  if setting_mode is distinct from 'role_personas' then
    return query select 'not_role_personas'::text, null::jsonb;
    return;
  end if;

  policy_record := private.current_autonomous_sourcing_policy();
  select brain_row.* into brain_record
  from app.role_brains as brain_row where brain_row.role_id = p_role_id;
  if brain_record.id is not null and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id
  then
    brain_version_value := brain_record.current_version_id;
    select version_row.seniority_band_json into band_value
    from app.role_brain_versions as version_row
    where version_row.id = brain_record.current_version_id;
  end if;

  select run_row.brief_id into current_brief_value
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = p_role_id
  order by run_row.created_at desc, run_row.id desc
  limit 1;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'targetCompanyId', target_row.id,
      'name', target_row.name,
      'listPosition', offered.list_position)
    order by offered.list_position), '[]'::jsonb)
  into offerable_value
  from private.autonomous_sourcing_role_persona_offerable_companies(p_role_id) as offered
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = offered.target_company_id and target_row.role_id = p_role_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'personaId', persona_row.id,
      'status', persona_row.status,
      'lockVersion', persona_row.lock_version,
      'versionId', version_row.id,
      'versionNumber', version_row.version_number,
      'origin', version_row.origin,
      'versionCreatedByName', coalesce(author_row.display_name, author_row.email::text),
      'label', version_row.label,
      'rationale', version_row.rationale,
      'spec', version_row.spec_json,
      'held', persona_row.held_by_member_id is not null,
      'heldByName', coalesce(holder_row.display_name, holder_row.email::text),
      'heldAt', persona_row.held_at,
      'retiredReason', persona_row.retired_reason,
      'retiredAt', persona_row.retired_at,
      'retiredByName', coalesce(retirer_row.display_name, retirer_row.email::text),
      'retiredNote', (
        select action_row.note
        from app.autonomous_sourcing_role_persona_actions as action_row
        where action_row.persona_id = persona_row.id and action_row.role_id = p_role_id
          and action_row.action = 'retired' and persona_row.status = 'retired'
        order by action_row.lock_version_after desc
        limit 1),
      'possiblyOutOfDate', persona_row.held_by_member_id is not null
        and current_brief_value is not null
        and version_row.brief_id is distinct from current_brief_value)
    order by persona_row.created_at, persona_row.id), '[]'::jsonb)
  into personas_value
  from app.autonomous_sourcing_role_personas as persona_row
  join app.autonomous_sourcing_role_persona_versions as version_row
    on version_row.id = persona_row.current_version_id and version_row.role_id = p_role_id
  left join app.members as author_row on author_row.id = version_row.created_by_member_id
  left join app.members as holder_row on holder_row.id = persona_row.held_by_member_id
  left join app.members as retirer_row on retirer_row.id = persona_row.retired_by_member_id
  where persona_row.role_id = p_role_id;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'roleId', p_role_id,
    'seniorityBand', band_value,
    'roleBrainVersionId', brain_version_value,
    'limits', pg_catalog.jsonb_build_object(
      'personasMax', policy_record.personas_per_role_max,
      'sourceCompaniesMax', policy_record.persona_source_companies_max),
    'offerableCompanies', offerable_value,
    'currentBriefId', current_brief_value,
    'personas', personas_value);
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Comments
-- ---------------------------------------------------------------------------

comment on table app.autonomous_sourcing_role_persona_actions is
  'PRO-785. One immutable row for every change a Member makes to a Role persona (edited, added, retired, restored, released), with the lock version the persona had after it. An edit or an add names the version it wrote; a retirement carries the Member''s one-line note. Written by the five Member doors only, never read by the persona writer. The note is typed by a Member and can name people: it is never searched, sent to a model or shown to a client.';
comment on column app.autonomous_sourcing_role_persona_actions.note is
  'PRO-785. The reason a Member gave for a retirement, one trimmed line of at most 300 characters; null for every other action. Member-typed text that can name people.';
comment on column app.autonomous_sourcing_role_persona_actions.lock_version_after is
  'PRO-785. The persona''s lock version once the action was applied. Unique per persona, so one action produces one version of the lock.';
comment on constraint autonomous_sourcing_role_personas_held_active_check on app.autonomous_sourcing_role_personas is
  'PRO-785. Only an active persona is held by a Member: a retirement clears the hold, and a restore sets it.';
comment on column app.autonomous_sourcing_role_personas.held_by_member_id is
  'PRO-785. The Member who took the persona over by editing, adding or restoring it, so the persona writer leaves it as it is until the Member hands it back. Null when the writer owns it. Always null for a retired persona.';
comment on column app.autonomous_sourcing_role_persona_versions.label is
  'PRO-785. One line a person reads, written by the persona writer or typed by a Member. Never searched or checked for meaning, and screened for age and gender by the application before it reaches a door. A Member''s text can name people, so it is personal data.';
comment on column app.autonomous_sourcing_role_persona_versions.rationale is
  'PRO-785. One line a person reads, written by the persona writer or typed by a Member. Never searched or checked for meaning, and screened for age and gender by the application before it reaches a door. A Member''s text can name people, so it is personal data.';

comment on function private.guard_autonomous_sourcing_role_persona() is
  'PRO-785. Before-insert-update-or-delete trigger of app.autonomous_sourcing_role_personas: raises 55000 on a delete, on an insert that already has a pointer, on a change of id, Role, creation time or creating run, on any change of a retired persona except its counters and a restore, and on a pointer that is not a version of the same persona with a higher number than the current one. A restore is the one change of a retired persona: active again with every retirement column cleared, held by a Member from this transaction, the same pointer and a higher lock version. Trigger function, granted to no runtime.';
comment on function private.change_autonomous_sourcing_role_persona(text, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid) is
  'PRO-785. The one body behind the retire, restore and release doors. It takes the Member pair for share, the Company for share, the Role for no key update and the persona for update, answers a repeated idempotency key before anything else changes, answers unchanged for a persona already as asked and stale for another lock version, refuses to retire the last active persona, refuses a restore at the policy maximum or with a label an active persona has, and otherwise changes the persona, writes one action row, one audit row without the note and one idempotency record. Retire clears the hold, restore sets it to the Member, release clears it. Helper, granted to no runtime.';
comment on function private.retire_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid) is
  'PRO-785. Web only. A Member retires an active persona with a one-line note of at most 300 characters; nothing plans searches for a retired persona. Active-Member-pair checked. Outcomes: retired, replayed, unchanged, stale, actor_forbidden, invalid_request, role_not_found, not_role_personas, persona_not_found, last_persona, idempotency_conflict. A refusal writes nothing.';
comment on function private.restore_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-785. Web only. A Member restores a retired persona at its last version and holds it, so the persona writer leaves it as it is. Active-Member-pair checked. Outcomes: restored, replayed, unchanged, stale, actor_forbidden, invalid_request, role_not_found, not_role_personas, persona_not_found, persona_count, label_duplicate, idempotency_conflict. A refusal writes nothing.';
comment on function private.release_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-785. Web only. A Member hands a held persona back to the persona writer; the persona keeps its version. Active-Member-pair checked. Outcomes: released, replayed, unchanged, stale, actor_forbidden, invalid_request, role_not_found, not_role_personas, persona_not_found, idempotency_conflict. A refusal writes nothing.';
comment on function private.edit_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, text, jsonb, uuid, uuid) is
  'PRO-785. Web only. A Member gives an active persona a new version marked as theirs (origin human_edit): the spec, the label and the rationale, with company rows, pinned to the newest persona run''s brief, and the persona is then held by the Member. It re-checks the structure and ranges of the spec, the length of the texts, that every employer is offered or already in the persona''s current version, and that the label differs from every other active persona''s. The title and place rules, protected attributes and the seniority band are checked by the application before the call; the door cannot. Active-Member-pair checked. Outcomes: edited, replayed, unchanged, stale, actor_forbidden, invalid_request, role_not_found, not_role_personas, persona_not_found, persona_retired, spec_invalid, company_not_offered, label_duplicate, idempotency_conflict. A refusal writes nothing.';
comment on function private.add_autonomous_sourcing_role_persona(uuid, uuid, uuid, text, text, jsonb, uuid, uuid) is
  'PRO-785. Web only. A Member adds a persona to a Role as its version 1 (origin human_edit) and holds it. It re-checks what the edit door checks, requires every employer to be offered and the active personas to be fewer than the policy maximum. Active-Member-pair checked. Outcomes: added, replayed, actor_forbidden, invalid_request, role_not_found, not_role_personas, spec_invalid, company_not_offered, persona_count, label_duplicate, idempotency_conflict. A refusal writes nothing.';
comment on function private.load_autonomous_sourcing_role_persona_edit_context(uuid, uuid, uuid) is
  'PRO-785. Web only. Active-Member read of what the Member commands need: the Role''s seniority band (the current Role Brain version''s band when that version is the approved one, else null), the persona limits, the offerable companies in target order, the brief of the newest persona run and every persona of the Role, retired ones included, each with its newest version, who wrote it, whether and by whom it is held, why and by whom it was retired with the Member''s note, and whether it is possibly out of date (held, and written against another brief than the newest run''s). Takes no lock and writes nothing. Outcomes: loaded, actor_forbidden, role_not_found, not_role_personas.';

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.change_autonomous_sourcing_role_persona(text, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid),
  private.retire_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid),
  private.restore_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid),
  private.release_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid),
  private.edit_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, text, jsonb, uuid, uuid),
  private.add_autonomous_sourcing_role_persona(uuid, uuid, uuid, text, text, jsonb, uuid, uuid),
  private.load_autonomous_sourcing_role_persona_edit_context(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.retire_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid),
  private.restore_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid),
  private.release_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid),
  private.edit_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, text, jsonb, uuid, uuid),
  private.add_autonomous_sourcing_role_persona(uuid, uuid, uuid, text, text, jsonb, uuid, uuid),
  private.load_autonomous_sourcing_role_persona_edit_context(uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 10. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door_signature text;
  runtime_role text;
begin
  if not exists (
    select 1 from pg_catalog.pg_class as relation
    where relation.oid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass
      and relation.relrowsecurity)
    or not exists (
      select 1 from pg_catalog.pg_policy as policy_row
      where policy_row.polrelid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass
        and policy_row.polname = 'backup_select')
    or pg_catalog.has_table_privilege(
      'provena_web', 'app.autonomous_sourcing_role_persona_actions', 'select')
    or pg_catalog.has_table_privilege(
      'provena_worker', 'app.autonomous_sourcing_role_persona_actions', 'select')
    or not pg_catalog.has_table_privilege(
      'provena_backup', 'app.autonomous_sourcing_role_persona_actions', 'select')
  then
    raise exception 'The persona action table lacks its row-level security or grants.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgname = 'autonomous_sourcing_role_persona_actions_immutable'
      and trigger_row.tgrelid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass
      and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O')
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgname = 'autonomous_sourcing_role_personas_guard'
        and trigger_row.tgrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
        and trigger_row.tgfoid = 'private.guard_autonomous_sourcing_role_persona()'::pg_catalog.regprocedure
        and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_role_personas_held_active_check'
        and constraint_row.conrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
        and constraint_row.convalidated)
  then
    raise exception 'The persona action table or the persona guard lacks a trigger or a check.';
  end if;
  if (select proc_row.provolatile from pg_catalog.pg_proc as proc_row
      where proc_row.oid = 'private.load_autonomous_sourcing_role_persona_edit_context(uuid, uuid, uuid)'::pg_catalog.regprocedure)
    <> 's'
  then
    raise exception 'The persona edit read door is not stable.';
  end if;
  foreach door_signature in array array[
    'private.change_autonomous_sourcing_role_persona(text, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)',
    'private.retire_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)',
    'private.restore_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.release_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.edit_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, text, jsonb, uuid, uuid)',
    'private.add_autonomous_sourcing_role_persona(uuid, uuid, uuid, text, text, jsonb, uuid, uuid)',
    'private.load_autonomous_sourcing_role_persona_edit_context(uuid, uuid, uuid)'
  ]::text[] loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, door_signature, 'EXECUTE')
        is distinct from (
          runtime_role = 'provena_web'
          and door_signature not like 'private.change_%')
      then
        raise exception 'The persona edit door % has the wrong grant for %.',
          door_signature, runtime_role;
      end if;
    end loop;
  end loop;
end
$check$;

-- Additive: one table, a check no row breaks, a trigger function that only allows one more
-- transition and doors nothing calls yet, so only the schema head moves and every minimum stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129145229', '20261127081500', null);

reset search_path;
reset role;

commit;
