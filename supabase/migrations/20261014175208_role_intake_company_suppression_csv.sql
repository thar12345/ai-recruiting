begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create function private.valid_role_intake_suppressions(p_entries jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $function$
declare entry jsonb; identifier jsonb; normalized text;
begin
  if p_entries is null or pg_catalog.jsonb_typeof(p_entries) <> 'array' then return false; end if;
  if pg_catalog.jsonb_array_length(p_entries) > 1000 then return false; end if;
  for entry in select value from pg_catalog.jsonb_array_elements(p_entries) loop
    if pg_catalog.jsonb_typeof(entry) <> 'object'
      or pg_catalog.jsonb_typeof(entry -> 'displayName') is distinct from 'string'
      or nullif(pg_catalog.btrim(entry ->> 'displayName'), '') is null
      or pg_catalog.char_length(entry ->> 'displayName') > 200
      or pg_catalog.jsonb_typeof(entry -> 'identifiers') is distinct from 'array'
      or entry - 'displayName' - 'identifiers' <> '{}'::jsonb then return false; end if;
    if pg_catalog.jsonb_array_length(entry -> 'identifiers') not between 1 and 2 then return false; end if;
    if pg_catalog.jsonb_array_length(entry -> 'identifiers') = 2
      and entry -> 'identifiers' -> 0 ->> 'kind' = entry -> 'identifiers' -> 1 ->> 'kind' then return false; end if;
    for identifier in select value from pg_catalog.jsonb_array_elements(entry -> 'identifiers') loop
      if pg_catalog.jsonb_typeof(identifier) <> 'object'
        or pg_catalog.jsonb_typeof(identifier -> 'rawValue') is distinct from 'string'
        or pg_catalog.jsonb_typeof(identifier -> 'normalizedValue') is distinct from 'string'
        or identifier - 'kind' - 'rawValue' - 'normalizedValue' <> '{}'::jsonb then return false; end if;
      normalized := case identifier ->> 'kind'
        when 'email' then private.normalize_email(identifier ->> 'rawValue')
        when 'linkedin_url' then private.normalize_linkedin_url(identifier ->> 'rawValue') else null end;
      if normalized is null or normalized is distinct from identifier ->> 'normalizedValue' then return false; end if;
    end loop;
  end loop;
  return true;
end
$function$;
comment on function private.valid_role_intake_suppressions(jsonb) is 'Validates bounded client DNC entries before role creation or suppression writes.';
revoke all privileges on function private.valid_role_intake_suppressions(jsonb) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;

create function private.role_intake_suppression_hash(p_entries jsonb)
returns text language sql immutable set search_path = ''
as $function$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_entries::text, 'UTF8')), 'hex')
$function$;
comment on function private.role_intake_suppression_hash(jsonb) is 'Binds the complete normalized DNC import to role creation retries without storing CSV bytes.';
revoke all privileges on function private.role_intake_suppression_hash(jsonb) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;

create function private.preflight_create_role_draft_with_company_suppressions(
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
  p_scheduling_url text,
  p_weekly_target smallint,
  p_idempotency_key uuid,
  p_correlation_id uuid,
  p_suppressions jsonb
)
returns table (outcome text, role_id uuid, company_id uuid, role_brain_id uuid, job_description_version_id uuid, was_replayed boolean)
language plpgsql stable security definer set search_path = ''
as $function$
declare created record; stored_hash text; recorded_training_use text;
begin
  if not exists (select 1 from app.members as actor where actor.id = p_actor_member_id and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
  end if;
  if (p_company_mode = 'new' and (p_company_training_use is null or p_company_training_use not in ('allowed', 'denied')))
    or (p_company_mode is distinct from 'new' and p_company_training_use is not null) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
  end if;
  if not private.valid_role_intake_suppressions(p_suppressions) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
  end if;
  select result.* into created from private.preflight_create_role_draft_with_company(
    p_actor_member_id, p_actor_auth_user_id, p_company_mode, p_company_id, p_company_name, p_company_primary_domain, p_title, p_hiring_manager_name, p_hiring_manager_email, p_job_description_kind, p_job_description_value, p_scheduling_url, p_weekly_target, p_idempotency_key, p_correlation_id
  ) as result;
  if created.outcome = 'replayed' then
    if p_company_mode = 'new' then
      select policy_row.training_use into recorded_training_use
      from app.company_data_use_policies as policy_row
      where policy_row.company_id = created.company_id and policy_row.basis_code = 'onboarding_clause'
      order by policy_row.recorded_at, policy_row.id limit 1;
      if recorded_training_use is distinct from p_company_training_use then
        return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
      end if;
    end if;
    select receipt.response_json ->> 'suppressionHash' into stored_hash
    from app.idempotency_records as receipt
    where receipt.scope = 'role.create_draft' and receipt.idempotency_key = p_idempotency_key::text
      and receipt.resource_id = created.role_id;
    if coalesce(stored_hash, private.role_intake_suppression_hash('[]'::jsonb))
      is distinct from private.role_intake_suppression_hash(p_suppressions) then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
    end if;
  end if;
  return query select created.outcome::text, created.role_id::uuid, created.company_id::uuid, created.role_brain_id::uuid, created.job_description_version_id::uuid, created.was_replayed::boolean;
end
$function$;
comment on function private.preflight_create_role_draft_with_company_suppressions(uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text, smallint, uuid, uuid, jsonb) is 'Checks role intake and the DNC import receipt before optional job-description resolution.';
revoke all privileges on function private.preflight_create_role_draft_with_company_suppressions(uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text, smallint, uuid, uuid, jsonb) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function private.preflight_create_role_draft_with_company_suppressions(uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text, smallint, uuid, uuid, jsonb) to provena_web;

create function private.create_role_draft_with_company_and_suppressions(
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
  p_correlation_id uuid,
  p_suppressions jsonb
)
returns table (outcome text, role_id uuid, company_id uuid, role_brain_id uuid, job_description_version_id uuid, was_replayed boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare created record; stored_hash text; entry jsonb; applied record;
begin
  if not exists (select 1 from app.members as actor where actor.id = p_actor_member_id and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
  end if;
  if (p_company_mode = 'new' and (p_company_training_use is null or p_company_training_use not in ('allowed', 'denied')))
    or (p_company_mode is distinct from 'new' and p_company_training_use is not null) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
  end if;
  if not private.valid_role_intake_suppressions(p_suppressions) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
  end if;
  select result.* into created from private.create_role_draft_with_company_policy_and_job_description(
    p_actor_member_id, p_actor_auth_user_id, p_company_mode, p_company_id, p_company_name, p_company_primary_domain, p_company_training_use, p_title, p_hiring_manager_name, p_hiring_manager_email, p_job_description_kind, p_job_description_value, p_extracted_job_description, p_content_checksum, p_scheduling_url, p_weekly_target, p_idempotency_key, p_correlation_id
  ) as result;
  if created.outcome = 'replayed' then
    select receipt.response_json ->> 'suppressionHash' into stored_hash
    from app.idempotency_records as receipt
    where receipt.scope = 'role.create_draft' and receipt.idempotency_key = p_idempotency_key::text
      and receipt.resource_id = created.role_id;
    if coalesce(stored_hash, private.role_intake_suppression_hash('[]'::jsonb))
      is distinct from private.role_intake_suppression_hash(p_suppressions) then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::uuid, false; return;
    end if;
  end if;
  if created.outcome = 'created' then
    for entry in select value from pg_catalog.jsonb_array_elements(p_suppressions) loop
      select result.* into applied from private.apply_company_suppression(
        p_actor_member_id, p_actor_auth_user_id, created.company_id,
        entry ->> 'displayName', 'client_dnc', 'manual_add', entry -> 'identifiers',
        pg_catalog.transaction_timestamp(), p_correlation_id
      ) as result;
      if applied.outcome is null or applied.outcome not in ('created', 'already_suppressed', 'identifiers_added', 'reactivated') then
        raise exception using errcode = 'PDC01', message = 'Role suppression import refused';
      end if;
    end loop;
    if pg_catalog.jsonb_array_length(p_suppressions) > 0 then
      update app.idempotency_records as receipt
      set response_json = receipt.response_json || pg_catalog.jsonb_build_object('suppressionHash', private.role_intake_suppression_hash(p_suppressions))
      where receipt.scope = 'role.create_draft' and receipt.idempotency_key = p_idempotency_key::text
        and receipt.resource_id = created.role_id;
      if not found then raise exception using errcode = 'PDC01', message = 'Role suppression receipt unavailable'; end if;
    end if;
  end if;
  return query select created.outcome::text, created.role_id::uuid, created.company_id::uuid, created.role_brain_id::uuid, created.job_description_version_id::uuid, created.was_replayed::boolean;
exception when sqlstate 'PDC01' then
  return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid, null::uuid, false;
end
$function$;
comment on function private.create_role_draft_with_company_and_suppressions(uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text, text, text, smallint, uuid, uuid, jsonb) is 'Creates a Draft and imports client DNC entries atomically; replay never repeats suppression or outreach effects.';
revoke all privileges on function private.create_role_draft_with_company_and_suppressions(uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text, text, text, smallint, uuid, uuid, jsonb) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function private.create_role_draft_with_company_and_suppressions(uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text, text, text, smallint, uuid, uuid, jsonb) to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.create_role_draft_with_company_policy_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)') is null
    or not private.valid_role_intake_suppressions('[]'::jsonb)
    or private.valid_role_intake_suppressions('[{}]'::jsonb) then
    raise exception 'Role suppression validation contract is unavailable';
  end if;
end
$check$;
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha) values ('20261014175208', '20261013221715', null);
reset search_path;
reset role;
commit;
