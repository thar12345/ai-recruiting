begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-348: record each client Company's data-use (training) policy.
--
-- Nothing recorded whether a customer allows its decisions to be used to
-- train a model, and consent cannot be added after the fact. This adds an
-- append-only policy history per Company, the pointer to the policy in force, a
-- Member door to record a policy, a read door for the Company page, and the
-- helper later export work calls. Absence of a policy row means unknown, and
-- unknown is not allowed: every reader fails closed.
--
-- A new Company records its opt-in in the same transaction as the Company, so
-- creation gets a new door that wraps the existing one. The existing door is
-- kept, unchanged, for the web build deployed before this change: a Company it
-- creates has no policy row and therefore starts unknown (excluded).
-- ---------------------------------------------------------------------------

create table app.company_data_use_policies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  training_use text not null,
  basis_code text not null,
  document_reference text,
  effective_from timestamptz not null,
  recorded_by_member_id uuid not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  note text,
  constraint company_data_use_policies_pkey primary key (id),
  constraint company_data_use_policies_company_id_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  constraint company_data_use_policies_recorded_by_member_id_fkey
    foreign key (recorded_by_member_id) references app.members (id) on delete restrict,
  constraint company_data_use_policies_training_use_check
    check (training_use in ('allowed', 'denied', 'unknown')),
  constraint company_data_use_policies_basis_code_check
    check (basis_code in (
      'onboarding_clause', 'contract_amendment', 'client_instruction', 'correction'
    )),
  constraint company_data_use_policies_document_reference_check
    check (
      document_reference is null
      or (
        pg_catalog.btrim(document_reference) <> ''
        and pg_catalog.char_length(document_reference) <= 500
      )
    ),
  constraint company_data_use_policies_note_check
    check (
      note is null
      or (pg_catalog.btrim(note) <> '' and pg_catalog.char_length(note) <= 2000)
    ),
  constraint company_data_use_policies_effective_check
    check (effective_from <= recorded_at)
);

comment on table app.company_data_use_policies is
  'PRO-348. Append-only history of whether a Company allows its decisions to be used for model training. Written only by private.record_company_data_use_policy and private.create_role_draft_with_company_policy_and_job_description; read through private.load_company_data_use_policies and private.company_training_use_allowed_at.';
comment on column app.company_data_use_policies.training_use is
  'allowed, denied or unknown. Only allowed permits training use; unknown and a Company with no row are excluded.';
comment on column app.company_data_use_policies.effective_from is
  'When this policy starts to apply. Never after recorded_at, so a policy is not dated into the future.';
comment on column app.company_data_use_policies.document_reference is
  'Staff-written pointer to the signed clause or instruction. Free text that may name people.';
comment on column app.company_data_use_policies.note is
  'Staff-written context. Free text that may name people.';

create index company_data_use_policies_company_effective_idx
  on app.company_data_use_policies (
    company_id, effective_from desc, recorded_at desc, id desc
  );

alter table app.companies add column current_data_use_policy_id uuid;
alter table app.companies
  add constraint companies_current_data_use_policy_fkey
  foreign key (current_data_use_policy_id)
  references app.company_data_use_policies (id)
  on delete restrict;

comment on column app.companies.current_data_use_policy_id is
  'Data-use policy in force now: the row with the greatest effective_from, which is also the first row private.company_training_use_allowed_at reads. Only the two doors that write policies set it, and each sets it to a policy of the same Company. Null means unknown, which exports treat as not allowed.';

create trigger company_data_use_policies_immutable
  before update or delete on app.company_data_use_policies
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array['company_data_use_policies'] loop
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

-- The contract later export work depends on. True only when the policy in
-- force at p_at is allowed. Never null.
create function private.company_training_use_allowed_at(
  p_company_id uuid,
  p_at timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select policy_row.training_use = 'allowed'
    from app.company_data_use_policies as policy_row
    where policy_row.company_id = p_company_id
      and policy_row.effective_from <= p_at
    order by
      policy_row.effective_from desc,
      policy_row.recorded_at desc,
      policy_row.id desc
    limit 1
  ), false)
$function$;

revoke all privileges on function private.company_training_use_allowed_at(uuid, timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

comment on function private.company_training_use_allowed_at(uuid, timestamptz) is
  'PRO-348. True only when the data-use policy in force at p_at (the row with the greatest effective_from not after p_at, ties broken by recorded_at then id) is allowed. False, never null, when the Company or the instant is null or unknown, when no policy is effective yet, or when the effective policy is denied or unknown. Policy only: Company status does not change the answer. Helper with no runtime grant; callers are security definer doors.';

create function private.load_company_data_use_policies(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  outcome text,
  company_lock_version bigint,
  current_policy_id uuid,
  policies_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  company_record app.companies%rowtype;
begin
  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint, null::uuid,
      null::jsonb;
    return;
  end if;

  select company_row.*
  into company_record
  from app.companies as company_row
  where company_row.id = p_company_id
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  if company_record.id is null then
    return query select 'not_found'::text, null::bigint, null::uuid,
      null::jsonb;
    return;
  end if;

  return query
  select
    'loaded'::text,
    company_record.lock_version,
    company_record.current_data_use_policy_id,
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'policyId', listed.id,
          'trainingUse', listed.training_use,
          'basisCode', listed.basis_code,
          'documentReference', listed.document_reference,
          'effectiveFrom', pg_catalog.to_char(
            listed.effective_from at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
          ),
          'recordedAt', pg_catalog.to_char(
            listed.recorded_at at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
          ),
          'recordedByMemberId', listed.recorded_by_member_id,
          'recordedByDisplayName', coalesce(
            nullif(pg_catalog.btrim(listed.display_name), ''),
            listed.email::text
          ),
          'note', listed.note
        )
        order by listed.effective_from desc, listed.recorded_at desc, listed.id desc
      )
      from (
        select
          policy_row.*,
          recorder.display_name,
          recorder.email
        from app.company_data_use_policies as policy_row
        join app.members as recorder
          on recorder.id = policy_row.recorded_by_member_id
        where policy_row.company_id = company_record.id
        order by
          policy_row.effective_from desc,
          policy_row.recorded_at desc,
          policy_row.id desc
        limit 200
      ) as listed
    ), '[]'::jsonb);
end
$function$;

revoke all privileges on function private.load_company_data_use_policies(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_company_data_use_policies(uuid, uuid, uuid)
to provena_web;

comment on function private.load_company_data_use_policies(uuid, uuid, uuid) is
  'PRO-348. Active-Member-pair checked read of one active Company''s data-use policy history, newest first, at most 200 rows, with the Company lock_version and the current policy id. Outcomes: loaded, actor_forbidden, not_found (missing or archived Company). Web only.';

create function private.record_company_data_use_policy(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_expected_lock_version bigint,
  p_training_use text,
  p_basis_code text,
  p_document_reference text,
  p_effective_from timestamptz,
  p_note text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  policy_id uuid,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  company_record app.companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_document_reference text;
  normalized_note text;
  command_hash text;
  created_policy_id uuid := pg_catalog.gen_random_uuid();
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint, false;
    return;
  end if;

  normalized_document_reference := nullif(
    pg_catalog.btrim(pg_catalog.normalize(p_document_reference, 'NFC')), ''
  );
  normalized_note := nullif(
    pg_catalog.btrim(pg_catalog.normalize(p_note, 'NFC')), ''
  );

  if p_company_id is null
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_training_use is null
    or p_training_use not in ('allowed', 'denied', 'unknown')
    or p_basis_code is null
    or p_basis_code not in (
      'onboarding_clause', 'contract_amendment', 'client_instruction', 'correction'
    )
    or pg_catalog.char_length(normalized_document_reference) > 500
    or pg_catalog.char_length(normalized_note) > 2000
    or p_effective_from is null
    or p_effective_from > pg_catalog.transaction_timestamp()
    or p_effective_from < '2000-01-01T00:00:00Z'::timestamptz
    or p_idempotency_key is null
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::bigint, false;
    return;
  end if;

  select company_row.*
  into company_record
  from app.companies as company_row
  where company_row.id = p_company_id
  for update;

  if company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::bigint, false;
    return;
  end if;

  if company_record.status = 'archived'::app.company_status
    or company_record.archived_at is not null
  then
    return query select 'company_inactive'::text, null::uuid,
      company_record.lock_version, false;
    return;
  end if;

  command_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'command', 'record_company_data_use_policy',
          'actorMemberId', p_actor_member_id,
          'companyId', p_company_id,
          'trainingUse', p_training_use,
          'basisCode', p_basis_code,
          'documentReference', normalized_document_reference,
          'effectiveFrom', pg_catalog.to_char(
            p_effective_from at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
          ),
          'note', normalized_note,
          'expectedLockVersion', p_expected_lock_version
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  select existing_record.*
  into idempotency_record
  from app.idempotency_records as existing_record
  where existing_record.scope = 'company.data_use_policy:' || p_company_id::text
    and existing_record.idempotency_key = p_idempotency_key::text
  for update;

  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash
      or idempotency_record.status <> 'completed'
    then
      return query select 'idempotency_conflict'::text, null::uuid,
        company_record.lock_version, false;
      return;
    end if;
    return query select
      idempotency_record.response_json ->> 'outcome',
      (idempotency_record.response_json ->> 'policyId')::uuid,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  if company_record.lock_version <> p_expected_lock_version then
    return query select 'lock_conflict'::text, null::uuid,
      company_record.lock_version, false;
    return;
  end if;

  insert into app.company_data_use_policies (
    id, company_id, training_use, basis_code, document_reference,
    effective_from, recorded_by_member_id, recorded_at, note
  ) values (
    created_policy_id, p_company_id, p_training_use, p_basis_code,
    normalized_document_reference, p_effective_from, p_actor_member_id,
    pg_catalog.transaction_timestamp(), normalized_note
  );

  next_version := company_record.lock_version + 1;
  -- The pointer names the policy in force now. A policy recorded for an
  -- earlier effective date is history and leaves it where it was.
  update app.companies as company_row
  set
    current_data_use_policy_id = (
      select policy_row.id
      from app.company_data_use_policies as policy_row
      where policy_row.company_id = p_company_id
      order by
        policy_row.effective_from desc,
        policy_row.recorded_at desc,
        policy_row.id desc
      limit 1
    ),
    lock_version = next_version,
    updated_at = pg_catalog.transaction_timestamp()
  where company_row.id = p_company_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'company.data_use_policy.recorded', 'company', p_company_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'policyId', created_policy_id,
      'trainingUse', p_training_use,
      'basisCode', p_basis_code,
      'effectiveFrom', pg_catalog.to_char(
        p_effective_from at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
      ),
      'hasDocumentReference', normalized_document_reference is not null,
      'hasNote', normalized_note is not null
    ),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'company.data_use_policy:' || p_company_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'company_data_use_policy', created_policy_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'recorded',
      'policyId', created_policy_id,
      'lockVersion', next_version
    ),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'recorded'::text, created_policy_id, next_version, false;
end
$function$;

revoke all privileges on function private.record_company_data_use_policy(
  uuid, uuid, uuid, bigint, text, text, text, timestamptz, text, uuid, uuid
)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.record_company_data_use_policy(
  uuid, uuid, uuid, bigint, text, text, text, timestamptz, text, uuid, uuid
)
to provena_web;

comment on function private.record_company_data_use_policy(
  uuid, uuid, uuid, bigint, text, text, text, timestamptz, text, uuid, uuid
) is
  'PRO-348. Active-Member-pair checked door that appends one data-use policy to an active Company under a Company lock_version compare-and-set and idempotency scope company.data_use_policy:<company>, then points the Company at the policy in force now and writes one audit row without free text. Outcomes: recorded, actor_forbidden, invalid_request, not_found, company_inactive, idempotency_conflict, lock_conflict. Web only.';

create function private.create_role_draft_with_company_policy_and_job_description(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_mode text,
  p_company_id uuid,
  p_company_name text,
  p_company_primary_domain text,
  p_company_training_use text,
  p_title text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_job_description_kind text,
  p_job_description_value text,
  p_extracted_job_description text,
  p_content_checksum text,
  p_scheduling_url text,
  p_weekly_target smallint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  company_id uuid,
  role_brain_id uuid,
  job_description_version_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  created record;
  created_policy_id uuid;
  recorded_training_use text;
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, false;
    return;
  end if;

  if (
    p_company_mode = 'new'
    and (
      p_company_training_use is null
      or p_company_training_use not in ('allowed', 'denied')
    )
  ) or (
    p_company_mode is distinct from 'new'
    and p_company_training_use is not null
  ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, false;
    return;
  end if;

  select inner_door.*
  into created
  from private.create_role_draft_with_company_and_job_description(
    p_actor_member_id, p_actor_auth_user_id, p_company_mode, p_company_id,
    p_company_name, p_company_primary_domain, p_title, p_hiring_manager_name,
    p_hiring_manager_email, p_job_description_kind, p_job_description_value,
    p_extracted_job_description, p_content_checksum, p_scheduling_url,
    p_weekly_target, p_idempotency_key, p_correlation_id
  ) as inner_door;

  if p_company_mode = 'new' and created.outcome = 'created' then
    created_policy_id := pg_catalog.gen_random_uuid();

    insert into app.company_data_use_policies (
      id, company_id, training_use, basis_code, effective_from,
      recorded_by_member_id, recorded_at
    ) values (
      created_policy_id, created.company_id, p_company_training_use,
      'onboarding_clause', pg_catalog.transaction_timestamp(),
      p_actor_member_id, pg_catalog.transaction_timestamp()
    );

    update app.companies as company_row
    set
      current_data_use_policy_id = created_policy_id,
      lock_version = company_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where company_row.id = created.company_id
    returning company_row.lock_version into next_version;

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id,
      correlation_id, after_json, occurred_at
    ) values (
      'company.data_use_policy.recorded', 'company', created.company_id,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'policyId', created_policy_id,
        'trainingUse', p_company_training_use,
        'basisCode', 'onboarding_clause',
        'effectiveFrom', pg_catalog.to_char(
          pg_catalog.transaction_timestamp() at time zone 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
        ),
        'hasDocumentReference', false,
        'hasNote', false
      ),
      pg_catalog.transaction_timestamp()
    );
  elsif p_company_mode = 'new' and created.outcome = 'replayed' then
    -- The stored request hash predates the opt-in, so a replay is checked
    -- against the policy the first request recorded.
    select policy_row.training_use
    into recorded_training_use
    from app.company_data_use_policies as policy_row
    where policy_row.company_id = created.company_id
      and policy_row.basis_code = 'onboarding_clause'
    order by policy_row.recorded_at, policy_row.id
    limit 1;

    if recorded_training_use is distinct from p_company_training_use then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, false;
      return;
    end if;
  end if;

  return query select created.outcome, created.role_id, created.company_id,
    created.role_brain_id, created.job_description_version_id,
    created.was_replayed;
end
$function$;

revoke all privileges on function private.create_role_draft_with_company_policy_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text,
  text, text, smallint, uuid, uuid
)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.create_role_draft_with_company_policy_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text,
  text, text, smallint, uuid, uuid
)
to provena_web;

comment on function private.create_role_draft_with_company_policy_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text,
  text, text, smallint, uuid, uuid
) is
  'PRO-348. Creates a draft Role, and for mode new its Company, through private.create_role_draft_with_company_and_job_description, and in the same transaction records the Company''s required opt-in as an onboarding_clause policy (allowed or denied) with its audit row. A replay must repeat the recorded opt-in. Outcomes: those of the wrapped door, plus invalid_request for a missing, unknown or misplaced opt-in. Active-Member-pair checked. Web only.';

comment on function private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
) is
  'Kept for rolling compatibility with the web build deployed before PRO-348 and wrapped by private.create_role_draft_with_company_policy_and_job_description. It records no data-use policy, so a Company it creates starts unknown, which is excluded from training use.';

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.create_role_draft_with_company_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or not exists (
      select 1
      from pg_catalog.pg_attribute as attribute
      where attribute.attrelid = 'app.companies'::pg_catalog.regclass
        and attribute.attname = 'current_data_use_policy_id'
        and not attribute.attisdropped
    )
  then
    raise exception 'PRO-348: an object this migration relies on is missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012150600', '20261010000000', null);

reset search_path;
reset role;

commit;
