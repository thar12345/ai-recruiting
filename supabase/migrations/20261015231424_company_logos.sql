begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-451: let a Member upload or replace a Company's logo.
--
-- The avatar otherwise depends on the Company domain serving a favicon. An
-- uploaded logo is a small raster image stored here rather than in a Storage
-- bucket, so the bytes and the row that names them commit together and the
-- logical backup already carries them. The two read doors that draw a Company
-- avatar gain logo_version, which the web uses to cache-bust the image URL.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure(
      'private.load_company_identity(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.search_active_role_companies(uuid,uuid,text,integer)') is null
  then
    raise exception 'PRO-451: an object this migration relies on is missing';
  end if;
end
$check$;

create table app.company_logos (
  company_id uuid not null,
  media_type text not null,
  content bytea not null,
  byte_size integer not null,
  sha256 text not null,
  uploaded_by_member_id uuid not null,
  uploaded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_logos_pkey primary key (company_id),
  constraint company_logos_company_id_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  constraint company_logos_uploaded_by_member_id_fkey
    foreign key (uploaded_by_member_id) references app.members (id)
    on delete restrict,
  constraint company_logos_media_type_check
    check (media_type in ('image/png', 'image/jpeg', 'image/webp')),
  constraint company_logos_byte_size_check
    check (
      byte_size between 1 and 262144
      and byte_size = pg_catalog.octet_length(content)
    ),
  constraint company_logos_signature_check
    check (
      (
        media_type = 'image/png'
        and pg_catalog.substring(content, 1, 8) = '\x89504e470d0a1a0a'::bytea
      )
      or (
        media_type = 'image/jpeg'
        and pg_catalog.substring(content, 1, 3) = '\xffd8ff'::bytea
      )
      or (
        media_type = 'image/webp'
        and pg_catalog.substring(content, 1, 4) = '\x52494646'::bytea
        and pg_catalog.substring(content, 9, 4) = '\x57454250'::bytea
      )
    ),
  constraint company_logos_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint company_logos_lock_version_check check (lock_version >= 0)
);

comment on table app.company_logos is
  'PRO-451. At most one Member-uploaded logo per Company, drawn in place of the domain favicon. Written only by private.upload_company_logo and read through private.load_company_logo.';
comment on column app.company_logos.content is
  'Raster image bytes. The media type is checked against the file signature here and by the door; SVG and other vector formats are refused because they can carry script.';
comment on column app.company_logos.sha256 is
  'Hex SHA-256 of content, computed by the door. Never taken from the caller.';
comment on column app.company_logos.lock_version is
  'Compare-and-set key for replacement and the cache-busting version in the logo URL. Separate from the Company lock_version so a logo change does not invalidate other Company edits.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['company_logos'] loop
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

create function private.upload_company_logo(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_expected_lock_version bigint,
  p_media_type text,
  p_content bytea,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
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
  logo_record app.company_logos%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  content_sha256 text;
  command_hash text;
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint, false;
    return;
  end if;

  if p_company_id is null
    or p_expected_lock_version < 0
    or p_media_type is null
    or p_media_type not in ('image/png', 'image/jpeg', 'image/webp')
    or p_content is null
    or pg_catalog.octet_length(p_content) not between 1 and 262144
    or not (
      (
        p_media_type = 'image/png'
        and pg_catalog.substring(p_content, 1, 8) = '\x89504e470d0a1a0a'::bytea
      )
      or (
        p_media_type = 'image/jpeg'
        and pg_catalog.substring(p_content, 1, 3) = '\xffd8ff'::bytea
      )
      or (
        p_media_type = 'image/webp'
        and pg_catalog.substring(p_content, 1, 4) = '\x52494646'::bytea
        and pg_catalog.substring(p_content, 9, 4) = '\x57454250'::bytea
      )
    )
    or p_idempotency_key is null
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::bigint, false;
    return;
  end if;

  -- The Company row lock serializes two first uploads, which have no logo row
  -- to lock yet.
  select company_row.*
  into company_record
  from app.companies as company_row
  where company_row.id = p_company_id
  for no key update;

  if company_record.id is null then
    return query select 'not_found'::text, null::bigint, false;
    return;
  end if;

  if company_record.status = 'archived'::app.company_status
    or company_record.archived_at is not null
  then
    return query select 'company_inactive'::text, null::bigint, false;
    return;
  end if;

  content_sha256 := pg_catalog.encode(pg_catalog.sha256(p_content), 'hex');
  command_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'command', 'upload_company_logo',
          'actorMemberId', p_actor_member_id,
          'companyId', p_company_id,
          'mediaType', p_media_type,
          'sha256', content_sha256,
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
  where existing_record.scope = 'company.logo:' || p_company_id::text
    and existing_record.idempotency_key = p_idempotency_key::text
  for update;

  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash
      or idempotency_record.status <> 'completed'
    then
      return query select 'idempotency_conflict'::text, null::bigint, false;
      return;
    end if;
    return query select
      idempotency_record.response_json ->> 'outcome',
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  select existing_logo.*
  into logo_record
  from app.company_logos as existing_logo
  where existing_logo.company_id = p_company_id
  for update;

  -- A null expected version means the caller saw no logo.
  if logo_record.company_id is null then
    if p_expected_lock_version is not null then
      return query select 'lock_conflict'::text, null::bigint, false;
      return;
    end if;
    next_version := 0;
    insert into app.company_logos (
      company_id, media_type, content, byte_size, sha256,
      uploaded_by_member_id, uploaded_at, lock_version
    ) values (
      p_company_id, p_media_type, p_content, pg_catalog.octet_length(p_content),
      content_sha256, p_actor_member_id, pg_catalog.transaction_timestamp(),
      next_version
    );
  else
    if p_expected_lock_version is distinct from logo_record.lock_version then
      return query select 'lock_conflict'::text, logo_record.lock_version, false;
      return;
    end if;
    next_version := logo_record.lock_version + 1;
    update app.company_logos as logo_row
    set
      media_type = p_media_type,
      content = p_content,
      byte_size = pg_catalog.octet_length(p_content),
      sha256 = content_sha256,
      uploaded_by_member_id = p_actor_member_id,
      uploaded_at = pg_catalog.transaction_timestamp(),
      lock_version = next_version
    where logo_row.company_id = p_company_id;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'company.logo.uploaded', 'company', p_company_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'mediaType', p_media_type,
      'byteSize', pg_catalog.octet_length(p_content),
      'sha256', content_sha256,
      'lockVersion', next_version,
      'replaced', logo_record.company_id is not null
    ),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'company.logo:' || p_company_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'company_logo', p_company_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'uploaded',
      'lockVersion', next_version
    ),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'uploaded'::text, next_version, false;
end
$function$;

revoke all privileges on function private.upload_company_logo(
  uuid, uuid, uuid, bigint, text, bytea, uuid, uuid
)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.upload_company_logo(
  uuid, uuid, uuid, bigint, text, bytea, uuid, uuid
)
to provena_web;

comment on function private.upload_company_logo(
  uuid, uuid, uuid, bigint, text, bytea, uuid, uuid
) is
  'PRO-451. Active-Member-pair checked door that stores or replaces the logo of an active Company under a logo lock_version compare-and-set (null expected means no logo yet) and idempotency scope company.logo:<company>, re-checking size, media type and file signature, and writes one audit row with the hash and size but never the bytes. Outcomes: uploaded, actor_forbidden, invalid_request, not_found, company_inactive, idempotency_conflict, lock_conflict. Web only.';

create function private.load_company_logo(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  outcome text,
  media_type text,
  content bytea,
  byte_size integer,
  sha256 text,
  lock_version bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text, null::bytea,
      null::integer, null::text, null::bigint;
    return;
  end if;

  return query
  select 'loaded'::text, logo_row.media_type, logo_row.content,
    logo_row.byte_size, logo_row.sha256, logo_row.lock_version
  from app.company_logos as logo_row
  join app.companies as company_row on company_row.id = logo_row.company_id
  where logo_row.company_id = p_company_id
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  if not found then
    return query select 'not_found'::text, null::text, null::bytea,
      null::integer, null::text, null::bigint;
  end if;
end
$function$;

revoke all privileges on function private.load_company_logo(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_company_logo(uuid, uuid, uuid)
to provena_web;

comment on function private.load_company_logo(uuid, uuid, uuid) is
  'PRO-451. Active-Member-pair checked read of one active Company''s uploaded logo bytes, media type, hash and version. Outcomes: loaded, actor_forbidden, not_found (missing or archived Company, or no logo). Web only.';

drop function private.load_company_identity(uuid, uuid, text);

create function private.load_company_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_slug text
)
returns table (
  outcome text,
  company_id uuid,
  company_name text,
  company_slug text,
  company_status text,
  primary_domain text,
  logo_version bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text,
      null::text, null::text, null::text, null::bigint;
    return;
  end if;

  return query
  select 'loaded'::text, company_row.id, company_row.name,
    company_row.slug::text, company_row.status::text,
    company_row.primary_domain::text, logo_row.lock_version
  from app.companies as company_row
  left join app.company_logos as logo_row
    on logo_row.company_id = company_row.id
  where company_row.slug = p_company_slug
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text,
      null::text, null::text, null::text, null::bigint;
  end if;
end
$function$;

revoke all privileges on function private.load_company_identity(uuid, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_company_identity(uuid, uuid, text)
to provena_web;

comment on function private.load_company_identity(uuid, uuid, text) is
  'Active-Member-pair checked read of one active Company by slug, with its primary domain and the version of its uploaded logo (null when none). Outcomes: loaded, actor_forbidden, not_found. Web only.';

drop function private.search_active_role_companies(uuid, uuid, text, integer);

create function private.search_active_role_companies(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_query text,
  p_limit integer
)
returns table (
  outcome text,
  company_id uuid,
  company_name text,
  company_slug text,
  primary_domain text,
  logo_version bigint
)
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    ) as allowed
  ),
  request as (
    select
      actor.allowed,
      p_query is not null
        and pg_catalog.char_length(p_query) <= 200
        and p_limit is not null
        and p_limit between 1 and 50 as valid,
      pg_catalog.lower(pg_catalog.btrim(p_query)) as normalized_query
    from actor
  ),
  matches as (
    select
      company_row.id as company_id,
      company_row.name as company_name,
      company_row.slug::text as company_slug,
      company_row.primary_domain::text as primary_domain,
      logo_row.lock_version as logo_version
    from app.companies as company_row
    cross join request
    left join app.company_logos as logo_row
      on logo_row.company_id = company_row.id
    where request.allowed
      and request.valid
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
      and (
        request.normalized_query = ''
        or pg_catalog.strpos(
          pg_catalog.lower(company_row.name),
          request.normalized_query
        ) > 0
        or pg_catalog.strpos(
          pg_catalog.lower(company_row.slug::text),
          request.normalized_query
        ) > 0
        or pg_catalog.strpos(
          pg_catalog.lower(
            coalesce(company_row.primary_domain::text, '')
          ),
          request.normalized_query
        ) > 0
      )
    order by
      (pg_catalog.lower(company_row.name) = request.normalized_query) desc,
      (pg_catalog.strpos(
        pg_catalog.lower(company_row.name),
        request.normalized_query
      ) = 1) desc,
      company_row.name collate pg_catalog."C",
      company_row.id
    limit case when p_limit between 1 and 50 then p_limit else 1 end
  )
  select
    case
      when not request.allowed then 'actor_forbidden'
      when not request.valid then 'invalid_request'
      else 'loaded'
    end,
    matches.company_id,
    matches.company_name,
    matches.company_slug,
    matches.primary_domain,
    matches.logo_version
  from request
  left join matches on request.allowed and request.valid;
$function$;

revoke all privileges on function
  private.search_active_role_companies(uuid, uuid, text, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.search_active_role_companies(uuid, uuid, text, integer)
to provena_web;

comment on function
  private.search_active_role_companies(uuid, uuid, text, integer) is
  'Active-Member-pair checked search of active Companies by name, slug or domain, with the version of each uploaded logo (null when none). Outcomes: loaded, actor_forbidden, invalid_request. Web only.';

-- Older web builds select these read doors by column name, so the added
-- column does not refuse them; only this web build needs the new head.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261015231424', '20261014222656', null);

reset search_path;
reset role;

commit;
