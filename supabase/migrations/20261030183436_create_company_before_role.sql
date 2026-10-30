begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create function private.create_company(
  p_actor_member_id uuid, p_actor_auth_user_id uuid,
  p_name text, p_primary_domain text, p_training_use text,
  p_idempotency_key uuid, p_correlation_id uuid
)
returns table (outcome text, company_id uuid, company_slug text,
  job_id uuid, outbox_event_id uuid, replayed boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  company_name_value text;
  company_domain_value text;
  company_slug_value text;
  request_hash text;
  collision_outcome text;
  created_company_id uuid;
  slug_attempt integer;
  policy_result record;
  brain_result record;
begin
  select member_row.* into actor_record from app.members as member_row
  where member_row.id = p_actor_member_id and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::text, null::uuid, null::uuid, false;
    return;
  end if;
  company_name_value := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_name, 'NFKC'),
    U&'[ \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF]+', ' ', 'g')), '');
  company_domain_value := nullif(pg_catalog.lower(pg_catalog.btrim(pg_catalog.normalize(p_primary_domain, 'NFKC'))), '');
  if company_name_value is null or pg_catalog.char_length(company_name_value) > 200
    or company_name_value ~ '[[:cntrl:]]'
    or (company_domain_value is not null and (pg_catalog.char_length(company_domain_value) > 253 or company_domain_value ~ '^[0-9]+([.][0-9]+){3}$' or company_domain_value !~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:[.][a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'))
    or p_training_use is null or p_training_use not in ('allowed', 'denied')
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::text, null::uuid, null::uuid, false;
    return;
  end if;
  request_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'actorMemberId', p_actor_member_id, 'name', company_name_value,
    'primaryDomain', company_domain_value, 'trainingUse', p_training_use)::text, 'UTF8')), 'hex');
  insert into app.idempotency_records (scope, idempotency_key, request_hash, status, started_at, expires_at)
  values ('company.create', p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp() + interval '30 days')
  on conflict (scope, idempotency_key) do nothing;
  select stored.* into idempotency_record from app.idempotency_records as stored
  where stored.scope = 'company.create' and stored.idempotency_key = p_idempotency_key::text for update;
  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::text, null::uuid, null::uuid, false;
    return;
  end if;
  if idempotency_record.status = 'completed' then
    select company_row.* into company_record from app.companies as company_row
    where company_row.id = idempotency_record.resource_id for share;
    if company_record.id is null or company_record.status <> 'active'::app.company_status or company_record.archived_at is not null then
      return query select 'company_inactive'::text, null::uuid, null::text, null::uuid, null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text, company_record.id, company_record.slug::text,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
    return;
  elsif idempotency_record.status = 'failed' then
    return query select idempotency_record.response_json ->> 'outcome', null::uuid, null::text, null::uuid, null::uuid, false;
    return;
  end if;
  select company_row.* into company_record from app.companies as company_row
  where private.inline_company_name_identity(company_row.name) = private.inline_company_name_identity(company_name_value)
  order by (company_row.status = 'active'::app.company_status and company_row.archived_at is null) desc,
    company_row.created_at, company_row.id limit 1 for share;
  if company_record.id is not null then
    collision_outcome := case when company_record.status = 'active'::app.company_status and company_record.archived_at is null
      then 'company_already_exists' else 'company_inactive' end;
    update app.idempotency_records as stored set status = 'failed',
      response_json = pg_catalog.jsonb_build_object('outcome', collision_outcome), completed_at = pg_catalog.transaction_timestamp()
    where stored.id = idempotency_record.id;
    return query select collision_outcome, null::uuid, null::text, null::uuid, null::uuid, false;
    return;
  end if;
  created_company_id := pg_catalog.gen_random_uuid();
  company_slug_value := private.inline_company_slug(company_name_value);
  for slug_attempt in 1..3 loop
    insert into app.companies as company_row (
      id,
      name,
      slug,
      primary_domain,
      status,
      created_by_member_id
    )
    values (
      created_company_id,
      company_name_value,
      company_slug_value::extensions.citext,
      company_domain_value::extensions.citext,
      'active'::app.company_status,
      actor_record.id
    )
    on conflict (slug) do nothing
    returning company_row.* into company_record;

    exit when company_record.id is not null;

    select collision_row.*
    into company_record
    from app.companies as collision_row
    where collision_row.slug = company_slug_value
    for share;

    if company_record.id is null then
      raise exception 'Inline Company slug conflict could not be resolved.'
        using errcode = '40001';
    end if;

    if private.inline_company_name_identity(company_record.name)
      is distinct from private.inline_company_name_identity(
        company_name_value
      )
    then
      if company_slug_value
        is distinct from private.inline_company_collision_slug(
          company_name_value
        )
      then
        company_slug_value :=
          private.inline_company_collision_slug(
            company_name_value
          );
        continue;
      end if;

      if company_slug_value
        is distinct from private.inline_company_final_slug(
          company_name_value
        )
      then
        company_slug_value :=
          private.inline_company_final_slug(
            company_name_value
          );
        continue;
      end if;

      raise exception 'Inline Company hash slug is occupied by another name.'
        using errcode = 'P0001';
    end if;

    collision_outcome := case
      when company_record.status = 'active'::app.company_status
        and company_record.archived_at is null
        then 'company_already_exists'
      else 'company_inactive'
    end;

    update app.idempotency_records as claimed_record
    set
      status = 'failed',
      response_json = pg_catalog.jsonb_build_object(
        'outcome', collision_outcome
      ),
      completed_at = pg_catalog.transaction_timestamp()
    where claimed_record.id = idempotency_record.id;

    return query select collision_outcome, null::uuid, null::text, null::uuid, null::uuid, false;
    return;
  end loop;

  if company_record.id is null then
    raise exception 'Inline Company slug allocation did not complete.'
      using errcode = '40001';
  end if;


  select recorded.* into policy_result from private.record_company_data_use_policy(
    p_actor_member_id, p_actor_auth_user_id, company_record.id, company_record.lock_version,
    p_training_use, 'onboarding_clause', null, pg_catalog.transaction_timestamp(), null,
    p_idempotency_key, p_correlation_id) as recorded;
  if policy_result.outcome is distinct from 'recorded' then
    raise exception 'Company policy initialization failed.' using errcode = 'P0001';
  end if;
  select started.* into brain_result from private.start_company_brain_generation(
    p_actor_member_id, p_actor_auth_user_id, company_record.id, p_idempotency_key, p_correlation_id) as started;
  if brain_result.outcome is distinct from 'created' then
    raise exception 'Company research initialization failed.' using errcode = 'P0001';
  end if;
  insert into app.audit_events (action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json, occurred_at)
  values ('company.created', 'company', company_record.id, 'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', company_record.id, 'jobId', brain_result.job_id), pg_catalog.transaction_timestamp());
  update app.idempotency_records as stored set status = 'completed', resource_type = 'company', resource_id = company_record.id,
    response_json = pg_catalog.jsonb_build_object('jobId', brain_result.job_id, 'outboxEventId', brain_result.outbox_event_id),
    completed_at = pg_catalog.transaction_timestamp() where stored.id = idempotency_record.id;
  return query select 'created'::text, company_record.id, company_record.slug::text, brain_result.job_id, brain_result.outbox_event_id, false;
end
$function$;

revoke all privileges on function private.create_company(uuid, uuid, text, text, text, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.create_company(uuid, uuid, text, text, text, uuid, uuid) to provena_web;
comment on function private.create_company(uuid, uuid, text, text, text, uuid, uuid) is
  'Active Member creates a standalone Company, records its training-use choice and queues the existing Brain workflow atomically. No Role is created. Replays return the original identifiers; duplicate and inactive Companies refuse.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.start_company_brain_generation(uuid,uuid,uuid,uuid,uuid)') is null then
    raise exception 'Company research door is required.';
  end if;
end $check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261030183436', '20261030175501', null);
reset search_path;
reset role;
commit;
