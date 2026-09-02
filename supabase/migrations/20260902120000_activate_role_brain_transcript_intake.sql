begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Storage is platform-owned, so bucket and policy DDL run as the migration
-- connection. Provena-owned functions below remain owned by provena_migrator.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'intake-transcripts',
  'intake-transcripts',
  false,
  900000,
  array['text/plain', 'text/markdown', 'text/vtt']::text[]
)
on conflict (id) do update
set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

set role provena_migrator;
set search_path = '';

create function private.authorize_intake_transcript_object(
  p_auth_user_id uuid,
  p_object_path text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when p_auth_user_id is null
      or p_object_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/transcript[.](txt|md|vtt)$'
      then false
    else exists (
        select 1
        from app.members as member_row
        join app.roles as role_row
          on role_row.id = pg_catalog.split_part(p_object_path, '/', 2)::uuid
        join app.companies as company_row
          on company_row.id = role_row.company_id
          and company_row.id = pg_catalog.split_part(p_object_path, '/', 1)::uuid
        where member_row.auth_user_id = p_auth_user_id
          and member_row.status = 'active'::app.member_status
          and role_row.archived_at is null
          and company_row.status = 'active'::app.company_status
          and company_row.archived_at is null
      )
  end
$function$;

create function private.record_role_transcript(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_source_kind text,
  p_raw_text text,
  p_artifact_id uuid,
  p_artifact_object_path text,
  p_original_filename text,
  p_media_type text,
  p_size_bytes bigint,
  p_content_checksum text,
  p_lines jsonb,
  p_call_occurred_at timestamptz,
  p_captured_at timestamptz,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  transcript_id uuid,
  role_id uuid,
  company_id uuid,
  role_brain_id uuid,
  version_number integer,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_record app.role_brains%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  created_transcript_id uuid := pg_catalog.gen_random_uuid();
  next_version integer;
  line_count integer;
  request_hash text;
  expected_object_path text;
  filename_extension text;
  replayed_transcript app.intake_transcripts%rowtype;
begin
  select member_row.*
  into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;

  if actor_record.id is null then
    return query select
      'actor_forbidden'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      null::integer,
      false;
    return;
  end if;

  if pg_catalog.jsonb_typeof(p_lines) = 'array' then
    select pg_catalog.count(*)::integer
    into line_count
    from pg_catalog.jsonb_array_elements(p_lines);
  else
    line_count := 0;
  end if;

  filename_extension := pg_catalog.lower(
    pg_catalog.substring(p_original_filename, '[.][^.]+$')
  );

  if p_role_id is null
    or p_source_kind is null
    or p_source_kind not in ('granola_paste', 'granola_upload')
    or p_content_checksum is null
    or p_content_checksum !~ '^[0-9a-f]{64}$'
    or p_captured_at is null
    or p_idempotency_key is null
    or p_correlation_id is null
    or line_count not between 1 and 10000
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_lines)
        with ordinality as input_line(value, ordinal)
      where pg_catalog.jsonb_typeof(input_line.value) <> 'object'
        or (
          select pg_catalog.count(*)
          from pg_catalog.jsonb_object_keys(input_line.value)
        ) <> 5
        or exists (
          select 1
          from pg_catalog.jsonb_object_keys(input_line.value) as item_key(key)
          where item_key.key not in (
            'contentChecksum',
            'lineNumber',
            'speakerLabel',
            'startedOffsetMs',
            'text'
          )
        )
        or pg_catalog.jsonb_typeof(input_line.value -> 'lineNumber') <> 'number'
        or (input_line.value ->> 'lineNumber') !~ '^[1-9][0-9]*$'
        or (input_line.value ->> 'lineNumber')::bigint <> input_line.ordinal
        or pg_catalog.jsonb_typeof(input_line.value -> 'text') <> 'string'
        or pg_catalog.char_length(input_line.value ->> 'text') > 10000
        or (input_line.value ->> 'text') ~ '[[:cntrl:]]'
        or not (
          input_line.value -> 'speakerLabel' = 'null'::jsonb
          or (
            pg_catalog.jsonb_typeof(input_line.value -> 'speakerLabel') = 'string'
            and pg_catalog.char_length(input_line.value ->> 'speakerLabel') between 1 and 80
            and (input_line.value ->> 'speakerLabel') !~ '[[:cntrl:]]'
          )
        )
        or not (
          input_line.value -> 'startedOffsetMs' = 'null'::jsonb
          or (
            pg_catalog.jsonb_typeof(input_line.value -> 'startedOffsetMs') = 'number'
            and (input_line.value ->> 'startedOffsetMs') ~ '^[0-9]+$'
            and (input_line.value ->> 'startedOffsetMs')::numeric <= 2147483647
          )
        )
        or pg_catalog.jsonb_typeof(input_line.value -> 'contentChecksum') <> 'string'
        or (input_line.value ->> 'contentChecksum') !~ '^[0-9a-f]{64}$'
        or (input_line.value ->> 'contentChecksum') is distinct from
          pg_catalog.encode(
            pg_catalog.sha256(
              pg_catalog.convert_to(
                input_line.ordinal::text
                  || pg_catalog.chr(31)
                  || coalesce(input_line.value ->> 'speakerLabel', '')
                  || pg_catalog.chr(31)
                  || coalesce(input_line.value ->> 'startedOffsetMs', '')
                  || pg_catalog.chr(31)
                  || (input_line.value ->> 'text'),
                'UTF8'
              )
            ),
            'hex'
          )
    )
    or (
      p_source_kind = 'granola_paste'
      and (
        p_raw_text is null
        or pg_catalog.octet_length(p_raw_text) > 900000
        or pg_catalog.btrim(p_raw_text, E' \t\n\r\f\x0B') = ''
        or pg_catalog.regexp_replace(p_raw_text, E'[\t\n\r]', '', 'g')
          ~ '[[:cntrl:]]'
        or p_content_checksum is distinct from pg_catalog.encode(
          pg_catalog.sha256(pg_catalog.convert_to(p_raw_text, 'UTF8')),
          'hex'
        )
        or pg_catalog.num_nonnulls(
          p_artifact_id,
          p_artifact_object_path,
          p_original_filename,
          p_media_type,
          p_size_bytes
        ) <> 0
      )
    )
    or (
      p_source_kind = 'granola_upload'
      and (
        p_raw_text is not null
        or pg_catalog.num_nonnulls(
          p_artifact_id,
          p_artifact_object_path,
          p_original_filename,
          p_media_type,
          p_size_bytes
        ) <> 5
        or p_size_bytes not between 1 and 900000
        or p_original_filename = ''
        or pg_catalog.char_length(p_original_filename) > 255
        or p_original_filename ~ '[\\/]'
        or p_original_filename like '%..%'
        or p_original_filename ~ '[[:cntrl:]]'
        or filename_extension not in ('.txt', '.md', '.vtt')
        or not (
          (filename_extension = '.txt' and p_media_type = 'text/plain')
          or (
            filename_extension = '.md'
            and p_media_type in ('text/markdown', 'text/plain')
          )
          or (filename_extension = '.vtt' and p_media_type = 'text/vtt')
        )
      )
    )
  then
    return query select
      'invalid_request'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      null::integer,
      false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'actorMemberId', p_actor_member_id,
          'roleId', p_role_id,
          'sourceKind', p_source_kind,
          'contentChecksum', p_content_checksum,
          'callOccurredAt', p_call_occurred_at,
          'lineChecksums', (
            select pg_catalog.jsonb_agg(
              input_line.value -> 'contentChecksum'
              order by input_line.ordinal
            )
            from pg_catalog.jsonb_array_elements(p_lines)
              with ordinality as input_line(value, ordinal)
          )
        )::text,
        'UTF8'
      )
    ),
    'hex'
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
    'role.transcript.record',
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
    where existing_record.scope = 'role.transcript.record'
      and existing_record.idempotency_key = p_idempotency_key::text
    for update;

    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'intake_transcript'
      or idempotency_record.resource_id is null
    then
      return query select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        null::integer,
        false;
      return;
    end if;

    select transcript_row.*
    into replayed_transcript
    from app.intake_transcripts as transcript_row
    where transcript_row.id = idempotency_record.resource_id;

    select role_row.*
    into role_record
    from app.roles as role_row
    where role_row.id = replayed_transcript.role_id;

    select company_row.*
    into company_record
    from app.companies as company_row
    where company_row.id = role_record.company_id;

    select role_brain_row.*
    into role_brain_record
    from app.role_brains as role_brain_row
    where role_brain_row.role_id = role_record.id;

    if replayed_transcript.id is null or role_record.id is null then
      return query select
        'idempotency_conflict'::text,
        null::uuid,
        null::uuid,
        null::uuid,
        null::uuid,
        null::integer,
        false;
      return;
    end if;

    return query select
      'replayed'::text,
      replayed_transcript.id,
      role_record.id,
      company_record.id,
      role_brain_record.id,
      replayed_transcript.version_number,
      true;
    return;
  end if;

  select role_row.*
  into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  join app.role_brains as role_brain_row on role_brain_row.role_id = role_row.id
  where role_row.id = p_role_id
    and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  for update of role_row;

  if role_record.id is null then
    update app.idempotency_records as claimed_record
    set
      status = 'failed',
      response_json = pg_catalog.jsonb_build_object('outcome', 'role_not_found'),
      completed_at = pg_catalog.transaction_timestamp()
    where claimed_record.id = idempotency_record.id;

    return query select
      'role_not_found'::text,
      null::uuid,
      null::uuid,
      null::uuid,
      null::uuid,
      null::integer,
      false;
    return;
  end if;

  select company_row.*
  into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  select role_brain_row.*
  into role_brain_record
  from app.role_brains as role_brain_row
  where role_brain_row.role_id = role_record.id
  for update;

  select coalesce(pg_catalog.max(transcript_row.version_number), 0) + 1
  into next_version
  from app.intake_transcripts as transcript_row
  where transcript_row.role_id = role_record.id;

  if p_source_kind = 'granola_upload' then
    expected_object_path := company_record.id::text
      || '/' || role_record.id::text
      || '/' || p_artifact_id::text
      || '/transcript' || filename_extension;
    if p_artifact_object_path is distinct from expected_object_path then
      raise exception 'Transcript artifact path did not match its Role.'
        using errcode = '22023';
    end if;

    insert into app.file_artifacts (
      id,
      bucket,
      object_path,
      purpose,
      company_id,
      role_id,
      original_filename,
      media_type,
      size_bytes,
      sha256,
      retention_class,
      uploaded_by_member_id,
      scan_status
    )
    values (
      p_artifact_id,
      'intake-transcripts',
      p_artifact_object_path,
      'role_intake_transcript',
      company_record.id,
      role_record.id,
      p_original_filename,
      p_media_type,
      p_size_bytes,
      p_content_checksum,
      'engagement',
      actor_record.id,
      'succeeded'::app.work_status
    );
  end if;

  insert into app.intake_transcripts (
    id,
    role_id,
    version_number,
    source_kind,
    raw_text,
    file_artifact_id,
    call_occurred_at,
    captured_at,
    content_checksum,
    created_by_member_id
  )
  values (
    created_transcript_id,
    role_record.id,
    next_version,
    p_source_kind,
    p_raw_text,
    p_artifact_id,
    p_call_occurred_at,
    p_captured_at,
    p_content_checksum,
    actor_record.id
  );

  insert into app.transcript_lines (
    transcript_id,
    line_number,
    speaker_label,
    text,
    started_offset_ms,
    content_checksum
  )
  select
    created_transcript_id,
    input_line.ordinal::integer,
    input_line.value ->> 'speakerLabel',
    input_line.value ->> 'text',
    (input_line.value ->> 'startedOffsetMs')::integer,
    input_line.value ->> 'contentChecksum'
  from pg_catalog.jsonb_array_elements(p_lines)
    with ordinality as input_line(value, ordinal)
  order by input_line.ordinal;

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
    'role.transcript_recorded',
    'intake_transcript',
    created_transcript_id,
    'member'::app.actor_kind,
    actor_record.id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'companyId', company_record.id,
      'sourceKind', p_source_kind,
      'versionNumber', next_version,
      'byteCount', case when p_source_kind = 'granola_upload'
        then p_size_bytes else pg_catalog.octet_length(p_raw_text) end,
      'lineCount', line_count,
      'parserVersion', 1,
      'artifactId', p_artifact_id
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as idempotency_row
  set
    status = 'completed',
    resource_type = 'intake_transcript',
    resource_id = created_transcript_id,
    response_json = pg_catalog.jsonb_build_object(
      'transcriptId', created_transcript_id,
      'roleId', role_record.id,
      'companyId', company_record.id,
      'roleBrainId', role_brain_record.id,
      'versionNumber', next_version
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where idempotency_row.id = idempotency_record.id;

  return query select
    'created'::text,
    created_transcript_id,
    role_record.id,
    company_record.id,
    role_brain_record.id,
    next_version,
    false;
end
$function$;

create function private.load_role_brain_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  company_id uuid,
  role_brain_id uuid,
  current_version_id uuid,
  latest_approved_version_id uuid,
  transcript_id uuid,
  transcript_version_number integer,
  transcript_source_kind text,
  transcript_call_occurred_at timestamptz,
  transcript_captured_at timestamptz,
  transcript_created_at timestamptz,
  transcript_media_type text,
  transcript_line_count integer,
  line_id uuid,
  line_number integer,
  line_speaker_label text,
  line_text text,
  line_started_offset_ms integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor_exists boolean;
  role_exists boolean;
begin
  select exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) into actor_exists;

  if not actor_exists then
    return query select
      'actor_forbidden'::text,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, null::text,
      null::timestamptz, null::timestamptz, null::timestamptz,
      null::text, null::integer, null::uuid, null::integer,
      null::text, null::text, null::integer;
    return;
  end if;

  select exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    join app.role_brains as role_brain_row on role_brain_row.role_id = role_row.id
    where role_row.id = p_role_id
      and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) into role_exists;

  if not role_exists then
    return query select
      'role_not_found'::text,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, null::text,
      null::timestamptz, null::timestamptz, null::timestamptz,
      null::text, null::integer, null::uuid, null::integer,
      null::text, null::text, null::integer;
    return;
  end if;

  return query
  select
    'loaded'::text,
    role_row.id,
    company_row.id,
    role_brain_row.id,
    role_brain_row.current_version_id,
    role_brain_row.latest_approved_version_id,
    transcript_row.id,
    transcript_row.version_number,
    transcript_row.source_kind,
    transcript_row.call_occurred_at,
    transcript_row.captured_at,
    transcript_row.created_at,
    artifact_row.media_type,
    line_totals.line_count,
    line_row.id,
    line_row.line_number,
    line_row.speaker_label,
    line_row.text,
    line_row.started_offset_ms
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  join app.role_brains as role_brain_row on role_brain_row.role_id = role_row.id
  left join app.intake_transcripts as transcript_row
    on transcript_row.role_id = role_row.id
  left join app.file_artifacts as artifact_row
    on artifact_row.id = transcript_row.file_artifact_id
  left join lateral (
    select pg_catalog.count(*)::integer as line_count
    from app.transcript_lines as counted_line
    where counted_line.transcript_id = transcript_row.id
  ) as line_totals on true
  left join app.transcript_lines as line_row
    on line_row.transcript_id = transcript_row.id
  where role_row.id = p_role_id
    and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  order by transcript_row.version_number desc nulls last, line_row.line_number;
end
$function$;

revoke all privileges on function private.authorize_intake_transcript_object(uuid, text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

revoke all privileges on function private.record_role_transcript(
  uuid, uuid, uuid, text, text, uuid, text, text, text, bigint, text,
  jsonb, timestamptz, timestamptz, uuid, uuid
)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

revoke all privileges on function private.load_role_brain_workspace(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function private.authorize_intake_transcript_object(uuid, text)
to authenticated;

grant execute on function private.record_role_transcript(
  uuid, uuid, uuid, text, text, uuid, text, text, text, bigint, text,
  jsonb, timestamptz, timestamptz, uuid, uuid
)
to provena_web;

grant execute on function private.load_role_brain_workspace(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260902120000',
  '20260827114317',
  null
);

reset search_path;
reset role;

create policy intake_transcripts_member_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'intake-transcripts'
  and private.authorize_intake_transcript_object(auth.uid(), name)
);

create policy intake_transcripts_member_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'intake-transcripts'
  and private.authorize_intake_transcript_object(auth.uid(), name)
);

create policy intake_transcripts_member_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'intake-transcripts'
  and private.authorize_intake_transcript_object(auth.uid(), name)
);

commit;
