begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

create function private.inline_company_name_identity(p_company_name text)
returns text
language sql
immutable
parallel safe
returns null on null input
set search_path = ''
as $function$
  select pg_catalog.lower(
    pg_catalog.btrim(
      pg_catalog.regexp_replace(
        pg_catalog.normalize(p_company_name, 'NFKC'),
        U&'[ \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF]+',
        ' ',
        'g'
      ),
      ' '
    )
  )
$function$;

create function private.inline_company_slug(p_company_name text)
returns text
language sql
immutable
parallel safe
returns null on null input
set search_path = ''
as $function$
  with canonical as (
    select private.inline_company_name_identity(p_company_name) as value
  ),
  slugified as (
    select pg_catalog.btrim(
      pg_catalog.regexp_replace(
        canonical.value,
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      '-'
    ) as value
    from canonical
  ),
  hashed as (
    select
      canonical.value as canonical_name,
      slugified.value,
      pg_catalog.left(
        pg_catalog.encode(
          pg_catalog.sha256(
            pg_catalog.convert_to(
              canonical.value,
              'UTF8'
            )
          ),
          'hex'
        ),
        12
      ) as suffix
    from canonical
    cross join slugified
  )
  select case
    when hashed.value = '' then 'company-' || hashed.suffix
    when hashed.canonical_name
        !~ '^[a-z0-9]+(?: [a-z0-9]+)*$'
      or pg_catalog.char_length(hashed.value) > 80
    then pg_catalog.btrim(
      pg_catalog.left(hashed.value, 67),
      '-'
    ) || '-' || hashed.suffix
    else hashed.value
  end
  from hashed
$function$;

create function private.inline_company_collision_slug(p_company_name text)
returns text
language sql
immutable
parallel safe
returns null on null input
set search_path = ''
as $function$
  with canonical as (
    select private.inline_company_name_identity(p_company_name) as value
  ),
  slugified as (
    select pg_catalog.btrim(
      pg_catalog.regexp_replace(
        canonical.value,
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      '-'
    ) as value
    from canonical
  ),
  hashed as (
    select
      slugified.value,
      pg_catalog.left(
        pg_catalog.encode(
          pg_catalog.sha256(
            pg_catalog.convert_to(canonical.value, 'UTF8')
          ),
          'hex'
        ),
        24
    ) as suffix
    from canonical
    cross join slugified
  )
  select case
    when hashed.value = '' then 'company-' || hashed.suffix
    else pg_catalog.btrim(
      pg_catalog.left(hashed.value, 55),
      '-'
    ) || '-' || hashed.suffix
  end
  from hashed
$function$;

create function private.inline_company_final_slug(p_company_name text)
returns text
language sql
immutable
parallel safe
returns null on null input
set search_path = ''
as $function$
  select 'company-' || pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        private.inline_company_name_identity(p_company_name),
        'UTF8'
      )
    ),
    'hex'
  )
$function$;

create function private.inline_company_role_request_hash(
  p_actor_member_id uuid,
  p_company_name text,
  p_company_primary_domain text,
  p_title text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_job_description_kind text,
  p_job_description_value text,
  p_scheduling_url text,
  p_weekly_target smallint
)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'actorMemberId', p_actor_member_id,
          'company', pg_catalog.jsonb_build_object(
            'kind', 'new',
            'name', private.inline_company_name_identity(p_company_name),
            'primaryDomain', p_company_primary_domain
          ),
          'title', p_title,
          'hiringManagerName', p_hiring_manager_name,
          'hiringManagerEmail', p_hiring_manager_email,
          'jobDescription', pg_catalog.jsonb_build_object(
            'kind', p_job_description_kind,
            'value', p_job_description_value
          ),
          'schedulingUrl', p_scheduling_url,
          'weeklyTarget', p_weekly_target
        )::text,
        'UTF8'
      )
    ),
    'hex'
  )
$function$;

create function private.normalize_inline_company_role_intent(
  p_actor_member_id uuid,
  p_company_mode text,
  p_company_id uuid,
  p_company_name text,
  p_company_primary_domain text,
  p_title text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_job_description_kind text,
  p_job_description_value text,
  p_scheduling_url text,
  p_weekly_target smallint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  is_valid boolean,
  normalized_company_name text,
  normalized_company_primary_domain text,
  normalized_company_slug text,
  normalized_title text,
  normalized_hiring_manager_name text,
  normalized_hiring_manager_email text,
  normalized_job_description_value text,
  normalized_scheduling_url text,
  request_hash text
)
language plpgsql
immutable
set search_path = ''
as $function$
declare
  company_name_value text;
  company_primary_domain_value text;
  title_value text;
  hiring_manager_name_value text;
  hiring_manager_email_value text;
  job_description_value text;
  scheduling_url_value text;
  source_authority text;
  source_hostname text;
begin
  company_name_value := nullif(
    pg_catalog.btrim(
      pg_catalog.regexp_replace(
        pg_catalog.normalize(p_company_name, 'NFKC'),
        U&'[ \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF]+',
        ' ',
        'g'
      ),
      E' \t\n\r\f\x0B'
    ),
    ''
  );
  company_primary_domain_value := nullif(
    pg_catalog.lower(
      pg_catalog.btrim(
        pg_catalog.normalize(p_company_primary_domain, 'NFKC'),
        U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
      )
    ),
    ''
  );
  title_value := nullif(
    pg_catalog.btrim(p_title, E' \t\n\r\f\x0B'),
    ''
  );
  hiring_manager_name_value := nullif(
    pg_catalog.btrim(p_hiring_manager_name, E' \t\n\r\f\x0B'),
    ''
  );
  job_description_value := nullif(
    pg_catalog.btrim(p_job_description_value, E' \t\n\r\f\x0B'),
    ''
  );
  scheduling_url_value := nullif(
    pg_catalog.btrim(p_scheduling_url, E' \t\n\r\f\x0B'),
    ''
  );

  if p_hiring_manager_email is null
    or pg_catalog.btrim(
      p_hiring_manager_email,
      E' \t\n\r\f\x0B'
    ) = ''
  then
    hiring_manager_email_value := null;
  else
    hiring_manager_email_value := private.normalize_member_email(
      p_hiring_manager_email
    );
  end if;

  if p_job_description_kind = 'url'
    and job_description_value is not null
  then
    source_authority := pg_catalog.substring(
      job_description_value,
      '^https://([^/?#]+)'
    );
    source_hostname := pg_catalog.regexp_replace(
      source_authority,
      ':443$',
      ''
    );
  end if;

  if p_company_mode is distinct from 'new'
    or p_company_id is not null
    or company_name_value is null
    or pg_catalog.char_length(company_name_value) > 200
    or company_name_value ~ '[[:cntrl:]]'
    or (
      company_primary_domain_value is not null
      and (
        pg_catalog.char_length(company_primary_domain_value) > 253
        or company_primary_domain_value
          ~ '^[0-9]+([.][0-9]+){3}$'
        or company_primary_domain_value
          !~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:[.][a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
      )
    )
    or title_value is null
    or pg_catalog.char_length(title_value) > 200
    or title_value ~ '[[:cntrl:]]'
    or (
      hiring_manager_name_value is not null
      and (
        pg_catalog.char_length(hiring_manager_name_value) > 200
        or hiring_manager_name_value ~ '[[:cntrl:]]'
      )
    )
    or (
      p_hiring_manager_email is not null
      and pg_catalog.btrim(
        p_hiring_manager_email,
        E' \t\n\r\f\x0B'
      ) <> ''
      and hiring_manager_email_value is null
    )
    or p_job_description_kind is null
    or p_job_description_kind not in ('none', 'pasted_text', 'url')
    or (
      p_job_description_kind = 'none'
      and job_description_value is not null
    )
    or (
      p_job_description_kind = 'pasted_text'
      and (
        job_description_value is null
        or pg_catalog.char_length(job_description_value) > 250000
      )
    )
    or (
      p_job_description_kind = 'url'
      and (
        job_description_value is null
        or job_description_value is distinct from p_job_description_value
        or pg_catalog.char_length(job_description_value) > 2048
        or job_description_value !~ '^https://'
        or job_description_value ~ '[[:space:][:cntrl:]]'
        or pg_catalog.strpos(job_description_value, E'\\') > 0
        or source_authority is null
        or source_authority = ''
        or pg_catalog.strpos(source_authority, '@') > 0
        or source_authority ~ ':(?!443$)'
        or source_hostname ~ '^[0-9]+([.][0-9]+){3}$'
        or source_hostname
          !~ '^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$'
      )
    )
    or (
      scheduling_url_value is not null
      and (
        pg_catalog.char_length(scheduling_url_value) > 2048
        or scheduling_url_value ~ '[[:space:]]'
        or pg_catalog.lower(scheduling_url_value)
          !~ '^https://([a-z0-9-]+[.])*(calendly[.]com|cal[.]com)/[^/?#[:space:]][^[:space:]]*$'
      )
    )
    or p_weekly_target is null
    or p_weekly_target not between 1 and 50
    or p_idempotency_key is null
    or p_correlation_id is null
  then
    return query
    select
      false,
      null::text,
      null::text,
      null::text,
      null::text,
      null::text,
      null::text,
      null::text,
      null::text,
      null::text;
    return;
  end if;

  return query
  select
    true,
    company_name_value,
    company_primary_domain_value,
    private.inline_company_slug(company_name_value),
    title_value,
    hiring_manager_name_value,
    hiring_manager_email_value,
    job_description_value,
    scheduling_url_value,
    private.inline_company_role_request_hash(
      p_actor_member_id,
      company_name_value,
      company_primary_domain_value,
      title_value,
      hiring_manager_name_value,
      hiring_manager_email_value,
      p_job_description_kind,
      job_description_value,
      scheduling_url_value,
      p_weekly_target
    );
end
$function$;

create function private.preflight_create_role_draft_with_company(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_mode text,
  p_company_id uuid,
  p_company_name text,
  p_company_primary_domain text,
  p_title text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_job_description_kind text,
  p_job_description_value text,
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
stable
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  intent_record record;
  replayed_role_id uuid;
  replayed_company_id uuid;
  replayed_role_brain_id uuid;
  replayed_job_description_version_id uuid;
begin
  select member_row.*
  into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;

  if actor_record.id is null then
    return query
    select
      'actor_forbidden'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  if p_company_mode = 'existing'
    and p_company_id is not null
    and p_company_name is null
    and p_company_primary_domain is null
  then
    return query
    select existing_preflight.*
    from private.preflight_create_role_draft(
      p_actor_member_id,
      p_actor_auth_user_id,
      p_company_id,
      p_title,
      p_hiring_manager_name,
      p_hiring_manager_email,
      p_job_description_kind,
      p_job_description_value,
      p_scheduling_url,
      p_weekly_target,
      p_idempotency_key,
      p_correlation_id
    ) as existing_preflight;
    return;
  end if;

  select normalized.*
  into intent_record
  from private.normalize_inline_company_role_intent(
    p_actor_member_id,
    p_company_mode,
    p_company_id,
    p_company_name,
    p_company_primary_domain,
    p_title,
    p_hiring_manager_name,
    p_hiring_manager_email,
    p_job_description_kind,
    p_job_description_value,
    p_scheduling_url,
    p_weekly_target,
    p_idempotency_key,
    p_correlation_id
  ) as normalized;

  if not coalesce(intent_record.is_valid, false) then
    return query
    select
      'invalid_request'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  select existing_record.*
  into idempotency_record
  from app.idempotency_records as existing_record
  where existing_record.scope = 'role.create_draft'
    and existing_record.idempotency_key = p_idempotency_key::text;

  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from intent_record.request_hash
    then
      return query
      select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    if idempotency_record.status = 'failed'
      and idempotency_record.resource_type is null
      and idempotency_record.resource_id is null
      and idempotency_record.response_json = pg_catalog.jsonb_build_object(
        'outcome', 'company_already_exists'
      )
    then
      return query
      select
        'company_already_exists'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    if idempotency_record.status = 'failed'
      and idempotency_record.resource_type is null
      and idempotency_record.resource_id is null
      and idempotency_record.response_json = pg_catalog.jsonb_build_object(
        'outcome', 'company_inactive'
      )
    then
      return query
      select
        'company_inactive'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    if idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'role'
      or idempotency_record.resource_id is null
      or idempotency_record.response_json is null
    then
      return query
      select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    select
      role_row.id,
      role_row.company_id,
      role_brain_row.id,
      original_version_row.id
    into
      replayed_role_id,
      replayed_company_id,
      replayed_role_brain_id,
      replayed_job_description_version_id
    from app.roles as role_row
    join app.companies as company_row
      on company_row.id = role_row.company_id
    join app.role_brains as role_brain_row
      on role_brain_row.role_id = role_row.id
    join app.company_brains as company_brain_row
      on company_brain_row.company_id = company_row.id
      and company_brain_row.id::text
        = idempotency_record.response_json ->> 'companyBrainId'
    join app.job_runs as job_run_row
      on job_run_row.id::text
        = idempotency_record.response_json ->> 'companyBrainJobRunId'
      and job_run_row.job_type = 'generate-company-brain-v1'
      and job_run_row.workload_lane = 'bulk'
      and job_run_row.subject_type = 'company_brain'
      and job_run_row.subject_id = company_brain_row.id
      and job_run_row.input_json = pg_catalog.jsonb_build_object(
        'companyId', company_row.id,
        'companyBrainId', company_brain_row.id
      )
    join app.outbox_events as outbox_row
      on outbox_row.id::text
        = idempotency_record.response_json ->> 'companyBrainOutboxEventId'
      and outbox_row.aggregate_type = 'company_brain'
      and outbox_row.aggregate_id = company_brain_row.id
      and outbox_row.event_type
        = 'provena/company-brain.generate.requested.v1'
      and outbox_row.payload_schema_version = 1
      and outbox_row.payload_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', outbox_row.correlation_id,
        'causationId', null,
        'outboxEventId', outbox_row.id,
        'companyId', company_row.id,
        'roleId', null,
        'candidacyId', null,
        'recordId', job_run_row.id
      )
    left join app.job_description_versions as original_version_row
      on original_version_row.role_id = role_row.id
      and original_version_row.id::text
        = idempotency_record.response_json ->> 'jobDescriptionVersionId'
    where role_row.id = idempotency_record.resource_id
      and role_row.id::text
        = idempotency_record.response_json ->> 'roleId'
      and company_row.id::text
        = idempotency_record.response_json ->> 'companyId'
      and role_brain_row.id::text
        = idempotency_record.response_json ->> 'roleBrainId'
      and idempotency_record.response_json -> 'companyCreated' = 'true'::jsonb
      and (
        idempotency_record.response_json
          -> 'jobDescriptionVersionId' = 'null'::jsonb
        or original_version_row.id is not null
      );

    if replayed_role_id is null then
      return query
      select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    return query
    select
      'replayed'::text,
      replayed_role_id,
      replayed_company_id,
      replayed_role_brain_id,
      replayed_job_description_version_id,
      true;
    return;
  end if;

  select company_row.*
  into company_record
  from app.companies as company_row
  where private.inline_company_name_identity(company_row.name)
    = private.inline_company_name_identity(
      intent_record.normalized_company_name
    )
  order by (
    company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) desc,
  company_row.created_at,
  company_row.id
  limit 1;

  if company_record.id is not null then
    return query
    select
      case
        when company_record.status = 'active'::app.company_status
          and company_record.archived_at is null
          then 'company_already_exists'::text
        else 'company_inactive'::text
      end,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  select company_row.*
  into company_record
  from app.companies as company_row
  where company_row.slug = intent_record.normalized_company_slug;

  if company_record.id is not null then
    intent_record.normalized_company_slug :=
      private.inline_company_collision_slug(
        intent_record.normalized_company_name
      );

    select fallback_row.*
    into company_record
    from app.companies as fallback_row
    where fallback_row.slug = intent_record.normalized_company_slug;

    if company_record.id is not null then
      intent_record.normalized_company_slug :=
        private.inline_company_final_slug(
          intent_record.normalized_company_name
        );

      select final_row.*
      into company_record
      from app.companies as final_row
      where final_row.slug = intent_record.normalized_company_slug;

      if company_record.id is null then
        return query
        select
          'ready'::text,
          null::uuid,
          null::uuid,
          null::uuid,
          null::uuid,
          false;
        return;
      end if;

      return query
      select
        'invalid_request'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;
  end if;

  return query
  select
    'ready'::text,
    null::uuid,
    null::uuid,
    null::uuid,
    null::uuid,
    false;
end
$function$;

create function private.create_role_draft_with_company_and_job_description(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_mode text,
  p_company_id uuid,
  p_company_name text,
  p_company_primary_domain text,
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
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  intent_record record;
  collision_outcome text;
  derived_content_checksum text;
  created_company_id uuid;
  created_company_brain_id uuid;
  created_company_brain_job_run_id uuid;
  created_company_brain_outbox_event_id uuid;
  created_role_id uuid;
  created_role_brain_id uuid;
  created_job_description_version_id uuid;
  replayed_role_id uuid;
  replayed_company_id uuid;
  replayed_role_brain_id uuid;
  replayed_job_description_version_id uuid;
  slug_attempt integer;
begin
  select member_row.*
  into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;

  if actor_record.id is null then
    return query
    select
      'actor_forbidden'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  if p_company_mode = 'existing'
    and p_company_id is not null
    and p_company_name is null
    and p_company_primary_domain is null
  then
    return query
    select existing_creation.*
    from private.create_role_draft_with_job_description(
      p_actor_member_id,
      p_actor_auth_user_id,
      p_company_id,
      p_title,
      p_hiring_manager_name,
      p_hiring_manager_email,
      p_job_description_kind,
      p_job_description_value,
      p_extracted_job_description,
      p_content_checksum,
      p_scheduling_url,
      p_weekly_target,
      p_idempotency_key,
      p_correlation_id
    ) as existing_creation;
    return;
  end if;

  select normalized.*
  into intent_record
  from private.normalize_inline_company_role_intent(
    p_actor_member_id,
    p_company_mode,
    p_company_id,
    p_company_name,
    p_company_primary_domain,
    p_title,
    p_hiring_manager_name,
    p_hiring_manager_email,
    p_job_description_kind,
    p_job_description_value,
    p_scheduling_url,
    p_weekly_target,
    p_idempotency_key,
    p_correlation_id
  ) as normalized;

  if not coalesce(intent_record.is_valid, false)
    or (
      p_job_description_kind = 'none'
      and (
        p_extracted_job_description is not null
        or p_content_checksum is not null
      )
    )
    or (
      p_job_description_kind = 'pasted_text'
      and (
        p_extracted_job_description is not null
        or p_content_checksum is not null
      )
    )
    or (
      p_job_description_kind = 'url'
      and (
        p_extracted_job_description is null
        or pg_catalog.btrim(
          p_extracted_job_description,
          U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
        ) = ''
        or pg_catalog.char_length(p_extracted_job_description) > 250000
        or p_extracted_job_description
          ~ E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'
        or p_extracted_job_description ~ U&'[\007F-\009F]'
        or p_content_checksum is null
        or p_content_checksum !~ '^[0-9a-f]{64}$'
      )
    )
  then
    return query
    select
      'invalid_request'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  if p_job_description_kind = 'url' then
    derived_content_checksum := pg_catalog.encode(
      pg_catalog.sha256(
        pg_catalog.convert_to(p_extracted_job_description, 'UTF8')
      ),
      'hex'
    );
    if derived_content_checksum is distinct from p_content_checksum then
      return query
      select
        'invalid_request'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;
  elsif p_job_description_kind = 'pasted_text' then
    derived_content_checksum := pg_catalog.encode(
      pg_catalog.sha256(
        pg_catalog.convert_to(
          intent_record.normalized_job_description_value,
          'UTF8'
        )
      ),
      'hex'
    );
  end if;

  insert into app.idempotency_records as idempotency_row (
    scope,
    idempotency_key,
    request_hash,
    status,
    started_at,
    expires_at
  )
  values (
    'role.create_draft',
    p_idempotency_key::text,
    intent_record.request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + '30 days'::interval
  )
  on conflict (scope, idempotency_key) do nothing
  returning idempotency_row.* into idempotency_record;

  if idempotency_record.id is null then
    select existing_record.*
    into idempotency_record
    from app.idempotency_records as existing_record
    where existing_record.scope = 'role.create_draft'
      and existing_record.idempotency_key = p_idempotency_key::text
    for update;

    if idempotency_record.request_hash is distinct from intent_record.request_hash
    then
      return query
      select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    if idempotency_record.status = 'failed'
      and idempotency_record.resource_type is null
      and idempotency_record.resource_id is null
      and idempotency_record.response_json = pg_catalog.jsonb_build_object(
        'outcome', 'company_already_exists'
      )
    then
      return query
      select
        'company_already_exists'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    if idempotency_record.status = 'failed'
      and idempotency_record.resource_type is null
      and idempotency_record.resource_id is null
      and idempotency_record.response_json = pg_catalog.jsonb_build_object(
        'outcome', 'company_inactive'
      )
    then
      return query
      select
        'company_inactive'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    if idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'role'
      or idempotency_record.resource_id is null
      or idempotency_record.response_json is null
    then
      return query
      select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    select
      role_row.id,
      role_row.company_id,
      role_brain_row.id,
      original_version_row.id
    into
      replayed_role_id,
      replayed_company_id,
      replayed_role_brain_id,
      replayed_job_description_version_id
    from app.roles as role_row
    join app.companies as company_row
      on company_row.id = role_row.company_id
    join app.role_brains as role_brain_row
      on role_brain_row.role_id = role_row.id
    join app.company_brains as company_brain_row
      on company_brain_row.company_id = company_row.id
      and company_brain_row.id::text
        = idempotency_record.response_json ->> 'companyBrainId'
    join app.job_runs as job_run_row
      on job_run_row.id::text
        = idempotency_record.response_json ->> 'companyBrainJobRunId'
      and job_run_row.job_type = 'generate-company-brain-v1'
      and job_run_row.workload_lane = 'bulk'
      and job_run_row.subject_type = 'company_brain'
      and job_run_row.subject_id = company_brain_row.id
      and job_run_row.input_json = pg_catalog.jsonb_build_object(
        'companyId', company_row.id,
        'companyBrainId', company_brain_row.id
      )
    join app.outbox_events as outbox_row
      on outbox_row.id::text
        = idempotency_record.response_json ->> 'companyBrainOutboxEventId'
      and outbox_row.aggregate_type = 'company_brain'
      and outbox_row.aggregate_id = company_brain_row.id
      and outbox_row.event_type
        = 'provena/company-brain.generate.requested.v1'
      and outbox_row.payload_schema_version = 1
      and outbox_row.payload_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', outbox_row.correlation_id,
        'causationId', null,
        'outboxEventId', outbox_row.id,
        'companyId', company_row.id,
        'roleId', null,
        'candidacyId', null,
        'recordId', job_run_row.id
      )
    left join app.job_description_versions as original_version_row
      on original_version_row.role_id = role_row.id
      and original_version_row.id::text
        = idempotency_record.response_json ->> 'jobDescriptionVersionId'
    where role_row.id = idempotency_record.resource_id
      and role_row.id::text
        = idempotency_record.response_json ->> 'roleId'
      and company_row.id::text
        = idempotency_record.response_json ->> 'companyId'
      and role_brain_row.id::text
        = idempotency_record.response_json ->> 'roleBrainId'
      and idempotency_record.response_json -> 'companyCreated' = 'true'::jsonb
      and (
        idempotency_record.response_json
          -> 'jobDescriptionVersionId' = 'null'::jsonb
        or original_version_row.id is not null
      );

    if replayed_role_id is null then
      return query
      select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        false;
      return;
    end if;

    return query
    select
      'replayed'::text,
      replayed_role_id,
      replayed_company_id,
      replayed_role_brain_id,
      replayed_job_description_version_id,
      true;
    return;
  end if;

  select company_row.*
  into company_record
  from app.companies as company_row
  where private.inline_company_name_identity(company_row.name)
    = private.inline_company_name_identity(
      intent_record.normalized_company_name
    )
  order by (
    company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) desc,
  company_row.created_at,
  company_row.id
  limit 1
  for share;

  if company_record.id is not null then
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

    return query
    select
      collision_outcome,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  created_company_id := pg_catalog.gen_random_uuid();
  created_company_brain_id := pg_catalog.gen_random_uuid();
  created_company_brain_job_run_id := pg_catalog.gen_random_uuid();
  created_company_brain_outbox_event_id := pg_catalog.gen_random_uuid();
  created_role_id := pg_catalog.gen_random_uuid();
  created_role_brain_id := pg_catalog.gen_random_uuid();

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
      intent_record.normalized_company_name,
      intent_record.normalized_company_slug::extensions.citext,
      intent_record.normalized_company_primary_domain::extensions.citext,
      'active'::app.company_status,
      actor_record.id
    )
    on conflict (slug) do nothing
    returning company_row.* into company_record;

    exit when company_record.id is not null;

    select collision_row.*
    into company_record
    from app.companies as collision_row
    where collision_row.slug = intent_record.normalized_company_slug
    for share;

    if company_record.id is null then
      raise exception 'Inline Company slug conflict could not be resolved.'
        using errcode = '40001';
    end if;

    if private.inline_company_name_identity(company_record.name)
      is distinct from private.inline_company_name_identity(
        intent_record.normalized_company_name
      )
    then
      if intent_record.normalized_company_slug
        is distinct from private.inline_company_collision_slug(
          intent_record.normalized_company_name
        )
      then
        intent_record.normalized_company_slug :=
          private.inline_company_collision_slug(
            intent_record.normalized_company_name
          );
        continue;
      end if;

      if intent_record.normalized_company_slug
        is distinct from private.inline_company_final_slug(
          intent_record.normalized_company_name
        )
      then
        intent_record.normalized_company_slug :=
          private.inline_company_final_slug(
            intent_record.normalized_company_name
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

    return query
    select
      collision_outcome,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end loop;

  if company_record.id is null then
    raise exception 'Inline Company slug allocation did not complete.'
      using errcode = '40001';
  end if;

  insert into app.company_brains (id, company_id)
  values (created_company_brain_id, created_company_id);

  insert into app.job_runs (
    id,
    job_type,
    workload_lane,
    subject_type,
    subject_id,
    status,
    attempt_number,
    idempotency_key,
    input_json,
    correlation_id
  )
  values (
    created_company_brain_job_run_id,
    'generate-company-brain-v1',
    'bulk',
    'company_brain',
    created_company_brain_id,
    'pending'::app.work_status,
    1,
    'company-brain.generate:' || created_company_id::text,
    pg_catalog.jsonb_build_object(
      'companyId', created_company_id,
      'companyBrainId', created_company_brain_id
    ),
    p_correlation_id
  );

  insert into app.outbox_events (
    id,
    aggregate_type,
    aggregate_id,
    event_type,
    payload_json,
    payload_schema_version,
    idempotency_key,
    correlation_id
  )
  values (
    created_company_brain_outbox_event_id,
    'company_brain',
    created_company_brain_id,
    'provena/company-brain.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_company_brain_outbox_event_id,
      'companyId', created_company_id,
      'roleId', null,
      'candidacyId', null,
      'recordId', created_company_brain_job_run_id
    ),
    1,
    'company-brain.generate.requested.v1:' || created_company_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action,
    resource_type,
    resource_id,
    actor_kind,
    member_id,
    correlation_id,
    before_json,
    after_json,
    occurred_at
  )
  values (
    'company.created',
    'company',
    created_company_id,
    'member'::app.actor_kind,
    actor_record.id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'status', 'active',
      'hasPrimaryDomain',
        intent_record.normalized_company_primary_domain is not null,
      'companyBrainId', created_company_brain_id,
      'companyBrainJobRunId', created_company_brain_job_run_id,
      'companyBrainOutboxEventId', created_company_brain_outbox_event_id
    ),
    pg_catalog.transaction_timestamp()
  );

  insert into app.roles (
    id,
    company_id,
    title,
    status,
    hiring_manager_name,
    hiring_manager_email,
    scheduling_url,
    assigned_member_id,
    weekly_approval_target,
    time_zone,
    created_by_member_id
  )
  values (
    created_role_id,
    created_company_id,
    intent_record.normalized_title,
    'draft'::app.role_status,
    intent_record.normalized_hiring_manager_name,
    intent_record.normalized_hiring_manager_email::extensions.citext,
    intent_record.normalized_scheduling_url,
    actor_record.id,
    p_weekly_target,
    company_record.time_zone,
    actor_record.id
  );

  insert into app.role_target_events (
    role_id,
    sequence_number,
    old_target,
    new_target,
    effective_at,
    actor_member_id,
    reason
  )
  values (
    created_role_id,
    1,
    null,
    p_weekly_target,
    pg_catalog.transaction_timestamp(),
    actor_record.id,
    'initial_role_target'
  );

  insert into app.role_brains (id, role_id)
  values (created_role_brain_id, created_role_id);

  if p_job_description_kind <> 'none' then
    created_job_description_version_id := pg_catalog.gen_random_uuid();

    insert into app.job_description_versions (
      id,
      role_id,
      version_number,
      source_kind,
      source_url,
      pasted_text,
      extracted_text,
      effective_text,
      fetch_status,
      fetched_at,
      content_checksum,
      created_by_member_id
    )
    values (
      created_job_description_version_id,
      created_role_id,
      1,
      p_job_description_kind,
      case
        when p_job_description_kind = 'url'
          then intent_record.normalized_job_description_value
        else null
      end,
      case
        when p_job_description_kind = 'pasted_text'
          then intent_record.normalized_job_description_value
        else null
      end,
      case
        when p_job_description_kind = 'url'
          then p_extracted_job_description
        else null
      end,
      case
        when p_job_description_kind = 'url'
          then p_extracted_job_description
        else intent_record.normalized_job_description_value
      end,
      'succeeded'::app.work_status,
      pg_catalog.transaction_timestamp(),
      derived_content_checksum,
      actor_record.id
    );

    update app.roles as role_row
    set current_job_description_id = created_job_description_version_id
    where role_row.id = created_role_id;
  end if;

  insert into app.audit_events (
    action,
    resource_type,
    resource_id,
    actor_kind,
    member_id,
    correlation_id,
    before_json,
    after_json,
    occurred_at
  )
  values (
    'role.draft_created',
    'role',
    created_role_id,
    'member'::app.actor_kind,
    actor_record.id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'companyId', created_company_id,
      'status', 'draft',
      'weeklyTarget', p_weekly_target,
      'hasPastedJobDescription',
        p_job_description_kind = 'pasted_text'
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as idempotency_row
  set
    status = 'completed',
    resource_type = 'role',
    resource_id = created_role_id,
    response_json = pg_catalog.jsonb_build_object(
      'roleId', created_role_id,
      'companyId', created_company_id,
      'roleBrainId', created_role_brain_id,
      'jobDescriptionVersionId', created_job_description_version_id,
      'companyCreated', true,
      'companyBrainId', created_company_brain_id,
      'companyBrainJobRunId', created_company_brain_job_run_id,
      'companyBrainOutboxEventId', created_company_brain_outbox_event_id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where idempotency_row.id = idempotency_record.id;

  return query
  select
    'created'::text,
    created_role_id,
    created_company_id,
    created_role_brain_id,
    created_job_description_version_id,
    false;
end
$function$;

revoke all privileges on function private.inline_company_name_identity(text)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

revoke all privileges on function private.inline_company_slug(text)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

revoke all privileges on function private.inline_company_collision_slug(text)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

revoke all privileges on function private.inline_company_final_slug(text)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

revoke all privileges on function private.inline_company_role_request_hash(
  uuid, text, text, text, text, text, text, text, text, smallint
)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

revoke all privileges on function private.normalize_inline_company_role_intent(
  uuid, text, uuid, text, text, text, text, text, text, text, text,
  smallint, uuid, uuid
)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

revoke all privileges on function private.preflight_create_role_draft_with_company(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

revoke all privileges on function private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, text, text, smallint, uuid, uuid
)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

grant execute on function private.preflight_create_role_draft_with_company(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
)
to provena_web;

grant execute on function private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, text, text, smallint, uuid, uuid
)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260901180000',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
