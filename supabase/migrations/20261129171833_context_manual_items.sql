begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.context_items') is null
    or pg_catalog.to_regclass('app.context_item_segments') is null
    or pg_catalog.to_regclass('app.job_description_versions') is null
    or pg_catalog.to_regclass('app.intake_transcripts') is null
    or pg_catalog.to_regclass('app.transcript_lines') is null
    or pg_catalog.to_regprocedure('private.segment_context_item_text(text,text)') is null
    or pg_catalog.to_regprocedure('private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_items'::pg_catalog.regclass
        and constraint_row.conname = 'context_items_id_company_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.roles'::pg_catalog.regclass
        and constraint_row.conname = 'roles_company_id_id_key') then
    raise exception 'context manual item prerequisites are missing';
  end if;
end
$prerequisites$;

create table app.context_item_imports (
  source_table text not null,
  source_id uuid not null,
  company_id uuid not null,
  role_id uuid not null,
  item_id uuid,
  outcome text not null,
  imported_at timestamptz not null default pg_catalog.statement_timestamp(),
  correlation_id uuid not null,
  constraint context_item_imports_pkey primary key (source_table, source_id),
  constraint context_item_imports_role_fkey foreign key (company_id, role_id)
    references app.roles (company_id, id) on delete restrict,
  constraint context_item_imports_item_fkey foreign key (item_id, company_id)
    references app.context_items (id, company_id) on delete restrict,
  constraint context_item_imports_source_table_check check (
    source_table in ('job_description_versions', 'intake_transcripts')),
  constraint context_item_imports_outcome_check check (
    outcome in ('imported', 'duplicate', 'too_large', 'unusable')),
  constraint context_item_imports_item_check check (
    (item_id is not null) = (outcome in ('imported', 'duplicate')))
);

create index context_item_imports_item_idx
  on app.context_item_imports (item_id) where item_id is not null;
create index context_item_imports_role_idx on app.context_item_imports (role_id);

comment on table app.context_item_imports is
  'One row per job description version or intake transcript the import has handled. The source row is never changed and has no foreign key from here. duplicate points at the complete item that already held the text. Written only by private.import_role_inputs_as_context. Ids only, no personal data.';
comment on column app.context_item_imports.source_table is
  'The table the source row lives in: job_description_versions or intake_transcripts. Together with source_id it is the key, so a source is handled at most once.';
comment on column app.context_item_imports.outcome is
  'imported when the source became an item, duplicate when a complete item of the same Company, Role and text already existed, too_large when the text was over the item limits, unusable when it was empty or held a forbidden control character.';
comment on column app.context_item_imports.item_id is
  'The item the source became, or the complete item it repeated. Null for too_large and unusable.';

do $tables$
declare t text;
begin
  foreach t in array array['context_item_imports'] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

alter table app.context_item_segments alter column text drop not null;
alter table app.context_item_segments drop constraint context_item_segments_text_check;
alter table app.context_item_segments add constraint context_item_segments_text_check
  check (text is null or pg_catalog.char_length(text) between 1 and 10000);

comment on column app.context_item_segments.text is
  'The segment text, or null once the item is redacted. The position stays so evidence can still name it.';

create function private.store_member_context_item(
  p_company_id uuid, p_role_id uuid, p_member_id uuid, p_kind text, p_source_group text,
  p_origin_label text, p_title text, p_source_dated_on date, p_content text,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  item_max_bytes constant integer := 900000;
  max_segments constant integer := 20000;
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  line_kinds constant text[] := array['meeting_transcript', 'chat_thread', 'email_thread', 'org_chart'];
  normalized text;
  final_sha text;
  final_bytes integer;
  segment_mode text;
  segment_total integer;
  existing_item_id uuid;
  new_item_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_content is null then
    return pg_catalog.jsonb_build_object('outcome', 'empty_content');
  end if;
  normalized := p_content;
  if pg_catalog.left(normalized, 1) = U&'\FEFF' then
    normalized := pg_catalog.substr(normalized, 2);
  end if;
  normalized := pg_catalog.replace(pg_catalog.replace(normalized, E'\r\n', E'\n'), E'\r', E'\n');
  if normalized !~ '[^[:space:]﻿]' then
    return pg_catalog.jsonb_build_object('outcome', 'empty_content');
  end if;
  if normalized ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_text');
  end if;

  final_bytes := pg_catalog.octet_length(normalized);
  segment_mode := case when p_kind = any (line_kinds) then 'lines' else 'paragraphs' end;
  if final_bytes <= item_max_bytes then
    select pg_catalog.count(*)::integer into segment_total
    from private.segment_context_item_text(normalized, segment_mode);
  end if;
  if segment_total is null or segment_total > max_segments then
    return pg_catalog.jsonb_build_object('outcome', 'too_large');
  end if;

  final_sha := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(normalized, 'UTF8')), 'hex');
  -- The same lock key private.accept_context_item_part takes, so a Member add and a connector
  -- submission of one text in one scope cannot both find it new.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'context_item_content:' || p_company_id::text || ':' || coalesce(p_role_id::text, 'company')
      || ':' || final_sha, 0));
  select existing_row.id into existing_item_id
  from app.context_items as existing_row
  where existing_row.company_id = p_company_id
    and existing_row.role_id is not distinct from p_role_id
    and existing_row.content_sha256 = final_sha
    and existing_row.status = 'complete'
  for share;
  if existing_item_id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', existing_item_id);
  end if;

  insert into app.context_items (
    id, company_id, role_id, connection_id, added_by_member_id, provenance, kind, source_group,
    origin_label, title, source_dated_on, part_count, content, content_sha256, byte_length,
    segment_count, status, received_at, receiving_expires_at, completed_at, correlation_id)
  values (
    new_item_id, p_company_id, p_role_id, null, p_member_id, 'member', p_kind, p_source_group,
    p_origin_label, p_title, p_source_dated_on, 1, normalized, final_sha, final_bytes,
    segment_total, 'complete', now_at, now_at + interval '24 hours', now_at, p_correlation_id);
  insert into app.context_item_segments (item_id, position, text)
  select new_item_id, segment_row.seg_position, segment_row.seg_text
  from private.segment_context_item_text(normalized, segment_mode) as segment_row;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (
    new_outbox_id, 'context_item', new_item_id, 'provena/context-item.extraction.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
      'outboxEventId', new_outbox_id, 'companyId', p_company_id, 'roleId', p_role_id,
      'candidacyId', null, 'recordId', new_item_id),
    1, 'context-item.extraction.requested.v1:' || new_item_id::text, p_correlation_id);
  return pg_catalog.jsonb_build_object('outcome', 'added', 'itemId', new_item_id,
    'outboxEventId', new_outbox_id);
end
$function$;
comment on function private.store_member_context_item(uuid, uuid, uuid, text, text, text, text, date, text, uuid) is
  'Internal writer of every Member and imported context item, granted to no role and called only by private.add_member_context_item and private.import_role_inputs_as_context, which have already checked the actor, the shape and the scope. Normalizes the text like the connector door (one leading byte-order mark removed, line endings changed to LF), then answers empty_content, invalid_text or too_large (over 900000 bytes or 20000 segments) with nothing written. Takes the same content lock as private.accept_context_item_part, answers duplicate with the complete item of the same Company, Role scope and text, and otherwise stores a complete item with its segments and one ids-only extraction event. Writes no refused row. Outcomes: added, duplicate, empty_content, invalid_text, too_large.';

create function private.add_member_context_item(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_role_id uuid,
  p_kind text, p_source_group text, p_title text, p_content text, p_idempotency_key uuid,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  company_state app.company_status;
  company_archived_at timestamptz;
  role_state app.role_status;
  role_archived_at timestamptz;
  idempotency_scope_key text;
  request_hash text;
  existing_record app.idempotency_records%rowtype;
  stored jsonb;
  stored_item_id uuid;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_kind is null or p_source_group is null or p_title is null
    or p_content is null or p_idempotency_key is null or p_correlation_id is null
    or p_kind <> all (array['meeting_transcript', 'job_description', 'document', 'note'])
    or p_source_group <> all (array['member_upload', 'member_paste'])
    or p_title <> pg_catalog.normalize(p_title, 'NFKC')
    or p_title <> pg_catalog.btrim(p_title)
    or pg_catalog.char_length(p_title) not between 1 and 300
    or p_title ~ '[[:cntrl:]]' or p_title ~ '[[:space:]]{2,}' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  idempotency_scope_key := p_actor_member_id::text || ':' || p_idempotency_key::text;
  -- One caller retrying the same key concurrently waits here, then replays the first answer
  -- instead of colliding on the idempotency record.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'context_item_member_add:' || idempotency_scope_key, 0));
  request_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'actorMemberId', p_actor_member_id, 'companyId', p_company_id, 'roleId', p_role_id,
    'kind', p_kind, 'sourceGroup', p_source_group, 'title', p_title,
    'contentSha256', pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_content, 'UTF8')), 'hex')
  )::text, 'UTF8')), 'hex');
  select stored_record.* into existing_record
  from app.idempotency_records as stored_record
  where stored_record.scope = 'context_item.member_add'
    and stored_record.idempotency_key = idempotency_scope_key
  for update;
  if existing_record.id is not null then
    if existing_record.request_hash <> request_hash then
      return pg_catalog.jsonb_build_object('outcome', 'idempotency_conflict');
    end if;
    return existing_record.response_json;
  end if;

  -- The scope row is locked for share, so an archive of it waits until this door commits.
  if p_role_id is null then
    select company_row.status, company_row.archived_at into company_state, company_archived_at
    from app.companies as company_row
    where company_row.id = p_company_id
    for share;
  else
    select company_row.status, company_row.archived_at into company_state, company_archived_at
    from app.companies as company_row
    where company_row.id = p_company_id;
  end if;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if company_state = 'archived'::app.company_status or company_archived_at is not null then
    return pg_catalog.jsonb_build_object('outcome', 'company_archived');
  end if;
  if p_role_id is not null then
    select role_row.status, role_row.archived_at into role_state, role_archived_at
    from app.roles as role_row
    where role_row.id = p_role_id and role_row.company_id = p_company_id
    for share;
    if not found then
      return pg_catalog.jsonb_build_object('outcome', 'not_found');
    end if;
    if role_state = 'archived'::app.role_status or role_archived_at is not null then
      return pg_catalog.jsonb_build_object('outcome', 'role_archived');
    end if;
  end if;

  stored := private.store_member_context_item(
    p_company_id, p_role_id, p_actor_member_id, p_kind, p_source_group,
    case p_source_group when 'member_upload' then 'Member upload' else 'Member paste' end,
    p_title, null, p_content, p_correlation_id);
  if stored->>'outcome' = 'added' then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
      occurred_at)
    values ('context_item.added', 'context_item', (stored->>'itemId')::uuid,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
      pg_catalog.jsonb_build_object('companyId', p_company_id, 'roleId', p_role_id,
        'kind', p_kind, 'sourceGroup', p_source_group),
      now_at);
  end if;
  if stored->>'outcome' in ('added', 'duplicate') then
    stored_item_id := (stored->>'itemId')::uuid;
    insert into app.idempotency_records (
      scope, idempotency_key, request_hash, status, resource_type, resource_id, response_json,
      started_at, completed_at, expires_at)
    values (
      'context_item.member_add', idempotency_scope_key, request_hash, 'completed', 'context_item',
      stored_item_id, stored, now_at, now_at, now_at + interval '30 days');
  end if;
  return stored;
end
$function$;
comment on function private.add_member_context_item(uuid, uuid, uuid, uuid, text, text, text, text, uuid, uuid) is
  'Active-Member door that adds one item of pasted or uploaded text to a Company, or to one of its Roles when p_role_id is set. Any active Member may add to any Company. The kind is meeting_transcript, job_description, document or note and the source group member_upload or member_paste; the file type and size rules are checked by the caller before this door, which repeats the text rules. Checks in order: the Member pair (actor_forbidden), shape (invalid_request, nothing locked), the idempotency key under the Member (replay the first answer, or idempotency_conflict for a different request), the Company (not_found, company_archived) and the Role of that Company (not_found, role_archived; a draft or paused Role is allowed), then private.store_member_context_item, which refuses empty_content, invalid_text and too_large and answers duplicate with the earlier item for the same Company, Role scope and text. The scope row is locked for share. An added item writes its segments, one ids-only extraction event and one member audit row holding the Company, Role, kind and source group; added and duplicate are recorded for replay for 30 days. No other outcome writes anything. Never raises for a refusal and never returns text. Outcomes: added, duplicate, not_found, company_archived, role_archived, empty_content, invalid_text, too_large, idempotency_conflict, invalid_request, actor_forbidden. Web only.';

create function private.remove_member_context_item(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_item_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  item_row app.context_items%rowtype;
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_item_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  select item_candidate.* into item_row
  from app.context_items as item_candidate
  where item_candidate.id = p_item_id
  for update;
  if item_row.id is null or item_row.status in ('receiving', 'refused') then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if item_row.provenance = 'assistant_reported' then
    return pg_catalog.jsonb_build_object('outcome', 'connector_item');
  end if;
  if item_row.status = 'redacted' then
    return pg_catalog.jsonb_build_object('outcome', 'already_removed', 'itemId', item_row.id);
  end if;

  update app.context_items
  set status = 'redacted', content = null, redacted_at = now_at
  where id = item_row.id;
  update app.context_item_segments set text = null where item_id = item_row.id;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (
    new_outbox_id, 'context_item', item_row.id, 'provena/context-item.removed.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
      'outboxEventId', new_outbox_id, 'companyId', item_row.company_id, 'roleId', item_row.role_id,
      'candidacyId', null, 'recordId', item_row.id),
    1, 'context-item.removed.v1:' || item_row.id::text, p_correlation_id);
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
    occurred_at)
  values ('context_item.removed', 'context_item', item_row.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', item_row.company_id, 'roleId', item_row.role_id,
      'kind', item_row.kind, 'sourceGroup', item_row.source_group),
    now_at);
  return pg_catalog.jsonb_build_object('outcome', 'removed', 'itemId', item_row.id,
    'outboxEventId', new_outbox_id);
end
$function$;
comment on function private.remove_member_context_item(uuid, uuid, uuid, uuid) is
  'Active-Member door that removes the text of a Member or imported item. Any active Member may remove any such item, on an archived Company or Role too. The item is locked for update. An unknown item, or one still receiving or refused, answers not_found; a connector item answers connector_item and is removed through the retention flow (MC-11); an item already removed answers already_removed with its id. Otherwise the item becomes redacted: its content and every segment text are cleared, while the title, origin, kind, group, dates, digest and segment positions stay. One ids-only removal event and one member audit row holding the Company, Role, kind and source group are written in the same transaction. A refusal writes nothing. Outcomes: removed, already_removed, connector_item, not_found, invalid_request, actor_forbidden. Web only.';

create function private.role_inputs_to_import(p_limit integer)
returns table (
  source_table text, source_id uuid, company_id uuid, role_id uuid, member_id uuid, kind text,
  title text, source_dated_on date, content text, created_at timestamptz)
language sql stable security definer set search_path = '' as $function$
  with candidates as (
    select 'job_description_versions'::text as source_table, version_row.id as source_id,
      role_row.company_id as company_id, role_row.id as role_id,
      version_row.created_by_member_id as member_id,
      case when pg_catalog.timezone('UTC', version_row.created_at)::date
          between date '1990-01-01' and current_date + 1
        then pg_catalog.timezone('UTC', version_row.created_at)::date end as source_dated_on,
      version_row.created_at as created_at
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    join app.job_description_versions as version_row
      on version_row.id = role_row.current_job_description_id and version_row.role_id = role_row.id
    where role_row.status <> 'archived'::app.role_status and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status and company_row.archived_at is null
      and version_row.fetch_status = 'succeeded'::app.work_status
      and version_row.effective_text is not null
      and not exists (select 1 from app.context_item_imports as import_row
        where import_row.source_table = 'job_description_versions'
          and import_row.source_id = version_row.id)
    union all
    select 'intake_transcripts'::text, transcript_row.id, role_row.company_id, role_row.id,
      transcript_row.created_by_member_id,
      case when pg_catalog.timezone('UTC', coalesce(transcript_row.call_occurred_at,
          transcript_row.captured_at))::date between date '1990-01-01' and current_date + 1
        then pg_catalog.timezone('UTC', coalesce(transcript_row.call_occurred_at,
          transcript_row.captured_at))::date end,
      transcript_row.created_at
    from app.intake_transcripts as transcript_row
    join app.roles as role_row on role_row.id = transcript_row.role_id
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.status <> 'archived'::app.role_status and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status and company_row.archived_at is null
      and not exists (select 1 from app.context_item_imports as import_row
        where import_row.source_table = 'intake_transcripts'
          and import_row.source_id = transcript_row.id)
  ),
  picked as (
    select candidate.* from candidates as candidate
    order by candidate.created_at, candidate.source_id
    limit p_limit
  )
  select picked.source_table, picked.source_id, picked.company_id, picked.role_id, picked.member_id,
    case picked.source_table when 'job_description_versions' then 'job_description'
      else 'meeting_transcript' end,
    case picked.source_table
      when 'job_description_versions' then 'Job description v' || (
        select version_row.version_number from app.job_description_versions as version_row
        where version_row.id = picked.source_id)::text
      else 'Intake transcript v' || (
        select transcript_row.version_number from app.intake_transcripts as transcript_row
        where transcript_row.id = picked.source_id)::text end,
    picked.source_dated_on,
    case picked.source_table
      when 'job_description_versions' then (
        select version_row.effective_text from app.job_description_versions as version_row
        where version_row.id = picked.source_id)
      else (
        select coalesce(transcript_row.raw_text, (
          select pg_catalog.string_agg(
            case when line_row.speaker_label is null then line_row.text
              else line_row.speaker_label || ': ' || line_row.text end,
            E'\n' order by line_row.line_number)
          from app.transcript_lines as line_row
          where line_row.transcript_id = transcript_row.id))
        from app.intake_transcripts as transcript_row
        where transcript_row.id = picked.source_id) end,
    picked.created_at
  from picked
  order by picked.created_at, picked.source_id
$function$;
comment on function private.role_inputs_to_import(integer) is
  'Internal read, granted to no role and called only by private.import_role_inputs_as_context. The one definition of a role input not yet mirrored as a context item: the current job description version of a Role (only when its fetch succeeded and it has text) and every intake transcript, of a Role that is not archived in an active Company, with no row in app.context_item_imports. A paste transcript carries its raw text; an uploaded transcript carries its lines joined as speaker: text, one per line, in line order. Oldest first, at most p_limit rows. Reads the source rows without locking or changing them.';

create function private.import_role_inputs_as_context(p_limit integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  imported_total integer := 0;
  duplicate_total integer := 0;
  refused_total integer := 0;
  candidate record;
  stored jsonb;
  stored_outcome text;
  import_outcome text;
  import_item_id uuid;
begin
  if p_limit is null or p_limit not between 1 and 100 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  for candidate in select * from private.role_inputs_to_import(p_limit) loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'context_item_import:' || candidate.source_table || ':' || candidate.source_id::text, 0));
    if exists (select 1 from app.context_item_imports as import_row
      where import_row.source_table = candidate.source_table
        and import_row.source_id = candidate.source_id) then
      continue;
    end if;
    stored := private.store_member_context_item(
      candidate.company_id, candidate.role_id, candidate.member_id, candidate.kind, 'role_intake',
      'Role intake', candidate.title, candidate.source_dated_on, candidate.content,
      p_correlation_id);
    stored_outcome := stored->>'outcome';
    import_item_id := (stored->>'itemId')::uuid;
    if stored_outcome = 'added' then
      import_outcome := 'imported';
      imported_total := imported_total + 1;
    elsif stored_outcome = 'duplicate' then
      import_outcome := 'duplicate';
      duplicate_total := duplicate_total + 1;
    else
      import_outcome := case stored_outcome when 'too_large' then 'too_large' else 'unusable' end;
      import_item_id := null;
      refused_total := refused_total + 1;
    end if;
    insert into app.context_item_imports (
      source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
    values (
      candidate.source_table, candidate.source_id, candidate.company_id, candidate.role_id,
      import_item_id, import_outcome, p_correlation_id);
  end loop;

  return pg_catalog.jsonb_build_object('outcome', 'imported', 'importedCount', imported_total,
    'duplicateCount', duplicate_total, 'refusedCount', refused_total,
    'hasMore', exists (select 1 from private.role_inputs_to_import(1)));
end
$function$;
comment on function private.import_role_inputs_as_context(integer, uuid) is
  'Worker door, called by the context request sweep, that mirrors up to p_limit (1 to 100) Role inputs as context items, oldest first: private.role_inputs_to_import names them. For each one it takes a per-source lock, skips a source another run handled meanwhile, and stores the text through private.store_member_context_item with source group role_intake and the author of the source row as the adding Member. The source is then recorded in app.context_item_imports as imported, duplicate (the text already held by a complete item of the same Company and Role scope), too_large, or unusable (empty text or a forbidden control character). It never writes the job description, transcript or transcript line rows. Writes no audit row: the item and the import row are the record. Returns counts and whether more sources wait, never an identifier or text. Outcomes: imported, invalid_request. Worker only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.store_member_context_item(uuid,uuid,uuid,text,text,text,text,date,text,uuid)',
    'private.add_member_context_item(uuid,uuid,uuid,uuid,text,text,text,text,uuid,uuid)',
    'private.remove_member_context_item(uuid,uuid,uuid,uuid)',
    'private.role_inputs_to_import(integer)',
    'private.import_role_inputs_as_context(integer,uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.add_member_context_item(uuid, uuid, uuid, uuid, text, text, text, text, uuid, uuid),
  private.remove_member_context_item(uuid, uuid, uuid, uuid)
to provena_web;
grant execute on function private.import_role_inputs_as_context(integer, uuid) to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.context_item_imports') is null
    or pg_catalog.to_regprocedure('private.store_member_context_item(uuid,uuid,uuid,text,text,text,text,date,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.add_member_context_item(uuid,uuid,uuid,uuid,text,text,text,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.remove_member_context_item(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.role_inputs_to_import(integer)') is null
    or pg_catalog.to_regprocedure('private.import_role_inputs_as_context(integer,uuid)') is null then
    raise exception 'context manual item objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129171833', '20261127081500', null);

reset search_path;
reset role;

commit;
