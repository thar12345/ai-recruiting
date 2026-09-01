begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

create function private.role_draft_request_hash(
  p_actor_member_id uuid,
  p_company_id uuid,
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
        case
          when p_job_description_kind = 'url' then
            pg_catalog.jsonb_build_object(
              'actorMemberId', p_actor_member_id,
              'companyId', p_company_id,
              'title', p_title,
              'hiringManagerName', p_hiring_manager_name,
              'hiringManagerEmail', p_hiring_manager_email,
              'pastedJobDescription', null,
              'jobDescriptionUrl', p_job_description_value,
              'schedulingUrl', p_scheduling_url,
              'weeklyTarget', p_weekly_target
            )
          else
            -- This is the exact P2 JSON shape. Mixed-version pasted/empty
            -- requests must replay rather than conflict during rollout.
            pg_catalog.jsonb_build_object(
              'actorMemberId', p_actor_member_id,
              'companyId', p_company_id,
              'title', p_title,
              'hiringManagerName', p_hiring_manager_name,
              'hiringManagerEmail', p_hiring_manager_email,
              'pastedJobDescription', p_job_description_value,
              'schedulingUrl', p_scheduling_url,
              'weeklyTarget', p_weekly_target
            )
        end::text,
        'UTF8'
      )
    ),
    'hex'
  )
$function$;

create function private.create_role_draft_core(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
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
  normalized_title text;
  normalized_hiring_manager_name text;
  normalized_hiring_manager_email text;
  normalized_job_description_value text;
  normalized_scheduling_url text;
  source_authority text;
  source_hostname text;
  derived_content_checksum text;
  request_hash text;
  created_role_id uuid := pg_catalog.gen_random_uuid();
  created_role_brain_id uuid := pg_catalog.gen_random_uuid();
  created_job_description_version_id uuid;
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

  normalized_title := nullif(
    pg_catalog.btrim(p_title, E' \t\n\r\f\x0B'),
    ''
  );
  normalized_hiring_manager_name := nullif(
    pg_catalog.btrim(p_hiring_manager_name, E' \t\n\r\f\x0B'),
    ''
  );
  normalized_job_description_value := nullif(
    pg_catalog.btrim(p_job_description_value, E' \t\n\r\f\x0B'),
    ''
  );
  normalized_scheduling_url := nullif(
    pg_catalog.btrim(p_scheduling_url, E' \t\n\r\f\x0B'),
    ''
  );

  if p_hiring_manager_email is null
    or pg_catalog.btrim(
      p_hiring_manager_email,
      E' \t\n\r\f\x0B'
    ) = ''
  then
    normalized_hiring_manager_email := null;
  else
    normalized_hiring_manager_email := private.normalize_member_email(
      p_hiring_manager_email
    );
  end if;

  if p_job_description_kind = 'url'
    and normalized_job_description_value is not null
  then
    source_authority := pg_catalog.substring(
      normalized_job_description_value,
      '^https://([^/?#]+)'
    );
    source_hostname := pg_catalog.regexp_replace(
      source_authority,
      ':443$',
      ''
    );
  end if;

  if p_company_id is null
    or normalized_title is null
    or pg_catalog.char_length(normalized_title) > 200
    or normalized_title ~ '[[:cntrl:]]'
    or (
      normalized_hiring_manager_name is not null
      and (
        pg_catalog.char_length(normalized_hiring_manager_name) > 200
        or normalized_hiring_manager_name ~ '[[:cntrl:]]'
      )
    )
    or (
      p_hiring_manager_email is not null
      and pg_catalog.btrim(
        p_hiring_manager_email,
        E' \t\n\r\f\x0B'
      ) <> ''
      and normalized_hiring_manager_email is null
    )
    or p_job_description_kind is null
    or p_job_description_kind not in ('none', 'pasted_text', 'url')
    or (
      p_job_description_kind = 'none'
      and (
        normalized_job_description_value is not null
        or p_extracted_job_description is not null
        or p_content_checksum is not null
      )
    )
    or (
      p_job_description_kind = 'pasted_text'
      and (
        normalized_job_description_value is null
        or pg_catalog.char_length(normalized_job_description_value) > 250000
        or p_extracted_job_description is not null
        or p_content_checksum is not null
      )
    )
    or (
      p_job_description_kind = 'url'
      and (
        normalized_job_description_value is null
        or normalized_job_description_value is distinct from p_job_description_value
        or pg_catalog.char_length(normalized_job_description_value) > 2048
        or normalized_job_description_value !~ '^https://'
        or normalized_job_description_value ~ '[[:space:][:cntrl:]]'
        or pg_catalog.strpos(normalized_job_description_value, E'\\') > 0
        or source_authority is null
        or source_authority = ''
        or pg_catalog.strpos(source_authority, '@') > 0
        or source_authority ~ ':(?!443$)'
        or source_hostname ~ '^[0-9]+([.][0-9]+){3}$'
        or source_hostname !~ '^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$'
        or p_extracted_job_description is null
        or pg_catalog.btrim(
          p_extracted_job_description,
          U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
        ) = ''
        or pg_catalog.char_length(p_extracted_job_description) > 250000
        or p_extracted_job_description ~ E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'
        or p_extracted_job_description ~ U&'[\007F-\009F]'
        or p_content_checksum is null
        or p_content_checksum !~ '^[0-9a-f]{64}$'
      )
    )
    or (
      normalized_scheduling_url is not null
      and (
        pg_catalog.char_length(normalized_scheduling_url) > 2048
        or normalized_scheduling_url ~ '[[:space:]]'
        or pg_catalog.lower(normalized_scheduling_url)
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
        pg_catalog.convert_to(normalized_job_description_value, 'UTF8')
      ),
      'hex'
    );
  end if;

  request_hash := private.role_draft_request_hash(
    p_actor_member_id,
    p_company_id,
    normalized_title,
    normalized_hiring_manager_name,
    normalized_hiring_manager_email,
    p_job_description_kind,
    normalized_job_description_value,
    normalized_scheduling_url,
    p_weekly_target
  );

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
    request_hash,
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

    if idempotency_record.request_hash is distinct from request_hash then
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
        'outcome', 'company_not_found'
      )
    then
      return query
      select
        'company_not_found'::text,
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
    join app.role_brains as role_brain_row
      on role_brain_row.role_id = role_row.id
    left join app.job_description_versions as original_version_row
      on original_version_row.role_id = role_row.id
      and original_version_row.id::text
        = idempotency_record.response_json ->> 'jobDescriptionVersionId'
    where role_row.id = idempotency_record.resource_id
      and role_row.id::text
        = idempotency_record.response_json ->> 'roleId'
      and role_row.company_id::text
        = idempotency_record.response_json ->> 'companyId'
      and role_brain_row.id::text
        = idempotency_record.response_json ->> 'roleBrainId'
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
  where company_row.id = p_company_id
  for share;

  if company_record.id is null then
    update app.idempotency_records as claimed_record
    set
      status = 'failed',
      response_json = pg_catalog.jsonb_build_object(
        'outcome', 'company_not_found'
      ),
      completed_at = pg_catalog.transaction_timestamp()
    where claimed_record.id = idempotency_record.id;

    return query
    select
      'company_not_found'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  if company_record.status <> 'active'::app.company_status
    or company_record.archived_at is not null
  then
    update app.idempotency_records as claimed_record
    set
      status = 'failed',
      response_json = pg_catalog.jsonb_build_object(
        'outcome', 'company_inactive'
      ),
      completed_at = pg_catalog.transaction_timestamp()
    where claimed_record.id = idempotency_record.id;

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
    company_record.id,
    normalized_title,
    'draft'::app.role_status,
    normalized_hiring_manager_name,
    normalized_hiring_manager_email::extensions.citext,
    normalized_scheduling_url,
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
          then normalized_job_description_value
        else null
      end,
      case
        when p_job_description_kind = 'pasted_text'
          then normalized_job_description_value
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
        else normalized_job_description_value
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
      'companyId', company_record.id,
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
      'companyId', company_record.id,
      'roleBrainId', created_role_brain_id,
      'jobDescriptionVersionId', created_job_description_version_id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where idempotency_row.id = idempotency_record.id;

  return query
  select
    'created'::text,
    created_role_id,
    company_record.id,
    created_role_brain_id,
    created_job_description_version_id,
    false;
end
$function$;

create or replace function private.create_role_draft(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_title text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_pasted_job_description text,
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
language sql
volatile
security definer
set search_path = ''
as $function$
  select created.*
  from private.create_role_draft_core(
    p_actor_member_id,
    p_actor_auth_user_id,
    p_company_id,
    p_title,
    p_hiring_manager_name,
    p_hiring_manager_email,
    case
      when nullif(
        pg_catalog.btrim(p_pasted_job_description, E' \t\n\r\f\x0B'),
        ''
      ) is null then 'none'
      else 'pasted_text'
    end,
    p_pasted_job_description,
    null,
    null,
    p_scheduling_url,
    p_weekly_target,
    p_idempotency_key,
    p_correlation_id
  ) as created
$function$;

create function private.create_role_draft_with_job_description(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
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
language sql
volatile
security definer
set search_path = ''
as $function$
  select created.*
  from private.create_role_draft_core(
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
  ) as created
$function$;

create function private.preflight_create_role_draft(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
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
  normalized_title text;
  normalized_hiring_manager_name text;
  normalized_hiring_manager_email text;
  normalized_job_description_value text;
  normalized_scheduling_url text;
  source_authority text;
  source_hostname text;
  request_hash text;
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

  normalized_title := nullif(
    pg_catalog.btrim(p_title, E' \t\n\r\f\x0B'),
    ''
  );
  normalized_hiring_manager_name := nullif(
    pg_catalog.btrim(p_hiring_manager_name, E' \t\n\r\f\x0B'),
    ''
  );
  normalized_job_description_value := nullif(
    pg_catalog.btrim(p_job_description_value, E' \t\n\r\f\x0B'),
    ''
  );
  normalized_scheduling_url := nullif(
    pg_catalog.btrim(p_scheduling_url, E' \t\n\r\f\x0B'),
    ''
  );

  if p_hiring_manager_email is null
    or pg_catalog.btrim(
      p_hiring_manager_email,
      E' \t\n\r\f\x0B'
    ) = ''
  then
    normalized_hiring_manager_email := null;
  else
    normalized_hiring_manager_email := private.normalize_member_email(
      p_hiring_manager_email
    );
  end if;

  if p_job_description_kind = 'url'
    and normalized_job_description_value is not null
  then
    source_authority := pg_catalog.substring(
      normalized_job_description_value,
      '^https://([^/?#]+)'
    );
    source_hostname := pg_catalog.regexp_replace(
      source_authority,
      ':443$',
      ''
    );
  end if;

  if p_company_id is null
    or normalized_title is null
    or pg_catalog.char_length(normalized_title) > 200
    or normalized_title ~ '[[:cntrl:]]'
    or (
      normalized_hiring_manager_name is not null
      and (
        pg_catalog.char_length(normalized_hiring_manager_name) > 200
        or normalized_hiring_manager_name ~ '[[:cntrl:]]'
      )
    )
    or (
      p_hiring_manager_email is not null
      and pg_catalog.btrim(
        p_hiring_manager_email,
        E' \t\n\r\f\x0B'
      ) <> ''
      and normalized_hiring_manager_email is null
    )
    or p_job_description_kind is null
    or p_job_description_kind not in ('none', 'pasted_text', 'url')
    or (
      p_job_description_kind = 'none'
      and normalized_job_description_value is not null
    )
    or (
      p_job_description_kind = 'pasted_text'
      and (
        normalized_job_description_value is null
        or pg_catalog.char_length(normalized_job_description_value) > 250000
      )
    )
    or (
      p_job_description_kind = 'url'
      and (
        normalized_job_description_value is null
        or normalized_job_description_value is distinct from p_job_description_value
        or pg_catalog.char_length(normalized_job_description_value) > 2048
        or normalized_job_description_value !~ '^https://'
        or normalized_job_description_value ~ '[[:space:][:cntrl:]]'
        or pg_catalog.strpos(normalized_job_description_value, E'\\') > 0
        or source_authority is null
        or source_authority = ''
        or pg_catalog.strpos(source_authority, '@') > 0
        or source_authority ~ ':(?!443$)'
        or source_hostname ~ '^[0-9]+([.][0-9]+){3}$'
        or source_hostname !~ '^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$'
      )
    )
    or (
      normalized_scheduling_url is not null
      and (
        pg_catalog.char_length(normalized_scheduling_url) > 2048
        or normalized_scheduling_url ~ '[[:space:]]'
        or pg_catalog.lower(normalized_scheduling_url)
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
      'invalid_request'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  request_hash := private.role_draft_request_hash(
    p_actor_member_id,
    p_company_id,
    normalized_title,
    normalized_hiring_manager_name,
    normalized_hiring_manager_email,
    p_job_description_kind,
    normalized_job_description_value,
    normalized_scheduling_url,
    p_weekly_target
  );

  select existing_record.*
  into idempotency_record
  from app.idempotency_records as existing_record
  where existing_record.scope = 'role.create_draft'
    and existing_record.idempotency_key = p_idempotency_key::text;

  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash then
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
        'outcome', 'company_not_found'
      )
    then
      return query
      select
        'company_not_found'::text,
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
    join app.role_brains as role_brain_row
      on role_brain_row.role_id = role_row.id
    left join app.job_description_versions as original_version_row
      on original_version_row.role_id = role_row.id
      and original_version_row.id::text
        = idempotency_record.response_json ->> 'jobDescriptionVersionId'
    where role_row.id = idempotency_record.resource_id
      and role_row.id::text
        = idempotency_record.response_json ->> 'roleId'
      and role_row.company_id::text
        = idempotency_record.response_json ->> 'companyId'
      and role_brain_row.id::text
        = idempotency_record.response_json ->> 'roleBrainId'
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
  where company_row.id = p_company_id;

  if company_record.id is null then
    return query
    select
      'company_not_found'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      false;
    return;
  end if;

  if company_record.status <> 'active'::app.company_status
    or company_record.archived_at is not null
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

revoke all privileges on function private.role_draft_request_hash(
  uuid, uuid, text, text, text, text, text, text, smallint
)
from public;

revoke all privileges on function private.create_role_draft_core(
  uuid, uuid, uuid, text, text, text, text, text, text, text, text,
  smallint, uuid, uuid
)
from public;

revoke all privileges on function private.create_role_draft(
  uuid, uuid, uuid, text, text, text, text, text, smallint, uuid, uuid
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

revoke all privileges on function private.create_role_draft_with_job_description(
  uuid, uuid, uuid, text, text, text, text, text, text, text, text,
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

revoke all privileges on function private.preflight_create_role_draft(
  uuid, uuid, uuid, text, text, text, text, text, text, smallint, uuid, uuid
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

grant execute on function private.create_role_draft(
  uuid, uuid, uuid, text, text, text, text, text, smallint, uuid, uuid
)
to provena_web;

grant execute on function private.create_role_draft_with_job_description(
  uuid, uuid, uuid, text, text, text, text, text, text, text, text,
  smallint, uuid, uuid
)
to provena_web;

grant execute on function private.preflight_create_role_draft(
  uuid, uuid, uuid, text, text, text, text, text, text, smallint, uuid, uuid
)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260901150000',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
