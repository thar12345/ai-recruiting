begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.client_connections') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.context_items') is null
    or pg_catalog.to_regclass('app.context_requests') is null
    or pg_catalog.to_regclass('app.context_request_asks') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_request_asks'::pg_catalog.regclass
        and constraint_row.conname = 'context_request_asks_id_company_key')
    or pg_catalog.to_regprocedure('private.accept_context_item_part(uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.context_request_answerable(text,timestamptz,timestamptz,timestamptz,timestamptz)') is null
    or pg_catalog.to_regprocedure('private.load_open_context_asks(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_company_client_connections(uuid,uuid,uuid)') is null then
    raise exception 'context sync tool prerequisites are missing';
  end if;
end
$prerequisites$;

alter table app.roles
  add column public_id uuid not null default pg_catalog.gen_random_uuid(),
  add constraint roles_public_id_key unique (public_id);

comment on column app.roles.public_id is
  'Opaque Role reference shown to a client''s assistant through the connector. Never the row id, random, unique across Companies; resolving it is always scoped to the caller''s Company, so it authenticates nothing.';

alter table app.client_connections
  add column reported_source_groups text[],
  add column sources_reported_at timestamptz,
  add constraint client_connections_reported_sources_check check (
    reported_source_groups is null or (
      reported_source_groups <@ array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes',
        'other_documents']::text[]
      and pg_catalog.cardinality(reported_source_groups) <= 6
      and pg_catalog.array_position(reported_source_groups, null) is null)),
  add constraint client_connections_reported_sources_at check (
    (reported_source_groups is null) = (sources_reported_at is null));

comment on column app.client_connections.reported_source_groups is
  'The kinds of source the assistant last said it can reach, sorted, self-reported and unverified. Written only by private.record_reported_context_sources. Null until first reported; an empty array is a valid report. Does not change lock_version.';
comment on column app.client_connections.sources_reported_at is
  'When reported_source_groups was last written. Set exactly when the list is.';

alter table app.context_items
  add column ask_id uuid,
  add column ask_linked boolean,
  add constraint context_items_ask_fkey foreign key (ask_id, company_id)
    references app.context_request_asks (id, company_id) on delete restrict,
  add constraint context_items_ask_link check ((ask_id is null) = (ask_linked is null));

create index context_items_ask_idx on app.context_items (ask_id) where ask_id is not null;

comment on column app.context_items.ask_id is
  'The ask the assistant named for this item, always one of the item''s Company. A refused duplicate row keeps it, which links the ask to the earlier item through duplicate_of_item_id.';
comment on column app.context_items.ask_linked is
  'True when the ask was answerable when the item''s first part arrived; false means the ask had closed and the item counts as unsolicited context in the ask''s scope. Null exactly when ask_id is null.';

drop function private.accept_context_item_part(uuid, uuid, uuid, text, text, text, text, text, date, text, integer, integer, text, text, uuid);


create function private.accept_context_item_part(
  p_connection_id uuid, p_company_id uuid, p_ask_id uuid, p_role_reference uuid,
  p_kind text, p_source_group text, p_origin_label text, p_title text, p_source_url text,
  p_source_dated_on date, p_item_key text, p_part_index integer, p_part_count integer,
  p_content text, p_idempotency_key text, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  part_max_characters constant integer := 100000;
  item_max_bytes constant integer := 900000;
  max_parts constant integer := 50;
  max_segments constant integer := 20000;
  daily_item_cap constant integer := 200;
  daily_byte_cap constant integer := 25000000;
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  current_day constant date := pg_catalog.timezone('UTC', now_at)::date;
  connector_groups constant text[] :=
    array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents'];
  line_kinds constant text[] := array['meeting_transcript', 'chat_thread', 'email_thread', 'org_chart'];
  response jsonb;
  recorded_item_id uuid;
  idempotency_scope_key text;
  request_hash text;
  item_key_digest text;
  part_sha text;
  part_bytes integer;
  existing_record app.idempotency_records%rowtype;
  counter app.context_item_daily_counters%rowtype;
  window_day date;
  item_total integer;
  byte_total bigint;
  item_row app.context_items%rowtype;
  stored_part app.context_item_parts%rowtype;
  new_item boolean := false;
  bytes_added integer := 0;
  part_digest_list text[];
  stored_parts integer;
  assembled text;
  final_sha text;
  final_bytes integer;
  segment_total integer;
  segment_mode text;
  existing_item_id uuid;
  new_outbox_id uuid;
  role_id_value uuid;
  reference_role_id uuid;
  ask_linked_value boolean;
  ask_request app.context_requests%rowtype;
begin
  -- Every constrained shape is checked here, before any write, so a check constraint can never
  -- fail on a row that holds submitted text.
  if p_connection_id is null or p_company_id is null or p_correlation_id is null
    or p_kind is null or p_source_group is null or p_origin_label is null or p_title is null
    or p_part_index is null or p_part_count is null or p_content is null
    or p_idempotency_key is null
    or p_kind <> all (array['document', 'job_description', 'meeting_transcript', 'chat_thread',
      'email_thread', 'org_chart', 'note'])
    or p_source_group <> all (connector_groups)
    or p_origin_label <> pg_catalog.normalize(p_origin_label, 'NFKC')
    or p_origin_label <> pg_catalog.btrim(p_origin_label)
    or pg_catalog.char_length(p_origin_label) not between 1 and 200
    or p_origin_label ~ '[[:cntrl:]]' or p_origin_label ~ '[[:space:]]{2,}'
    or p_title <> pg_catalog.normalize(p_title, 'NFKC')
    or p_title <> pg_catalog.btrim(p_title)
    or pg_catalog.char_length(p_title) not between 1 and 300
    or p_title ~ '[[:cntrl:]]' or p_title ~ '[[:space:]]{2,}'
    or (p_source_url is not null and (p_source_url !~ '^https://[^[:space:][:cntrl:]]+$'
      or pg_catalog.char_length(p_source_url) > 2048))
    or (p_source_dated_on is not null and (p_source_dated_on < date '1990-01-01'
      or p_source_dated_on > current_day + 1))
    or p_part_count not between 1 and max_parts
    or p_part_index not between 1 and p_part_count
    or (p_item_key is null) <> (p_part_count = 1)
    or (p_item_key is not null and p_item_key !~ '^[!-~]{1,200}$')
    or p_idempotency_key !~ '^[!-~]{1,200}$'
    or p_content !~ '[^[:space:]﻿]'
    or p_content ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  -- A share lock keeps a disconnect or a narrowing, which take the connection for update, out
  -- until this door commits. No grant row is locked.
  perform 1 from app.client_connections as connection_row
  where connection_row.id = p_connection_id and connection_row.company_id = p_company_id
    and connection_row.status = 'active'
  for share;
  if not found or not exists (
    select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  insert into app.context_item_daily_counters (connection_id, day_started_on, item_count, byte_count, updated_at)
  values (p_connection_id, current_day, 0, 0, now_at)
  on conflict (connection_id) do nothing;
  select counter_row.* into counter
  from app.context_item_daily_counters as counter_row
  where counter_row.connection_id = p_connection_id
  for update;
  if counter.day_started_on < current_day then
    window_day := current_day;
    item_total := 0;
    byte_total := 0;
  else
    window_day := counter.day_started_on;
    item_total := counter.item_count;
    byte_total := counter.byte_count;
  end if;

  part_sha := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_content, 'UTF8')), 'hex');
  part_bytes := pg_catalog.octet_length(p_content);
  item_key_digest := case when p_item_key is null then null else pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(p_item_key, 'UTF8')), 'hex') end;
  idempotency_scope_key := p_connection_id::text || ':'
    || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_idempotency_key, 'UTF8')), 'hex');
  request_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'connectionId', p_connection_id, 'companyId', p_company_id, 'askId', p_ask_id,
    'roleReference', p_role_reference, 'kind', p_kind, 'sourceGroup', p_source_group, 'originLabel', p_origin_label, 'title', p_title,
    'sourceUrl', p_source_url, 'sourceDatedOn', p_source_dated_on, 'itemKey', item_key_digest,
    'partIndex', p_part_index, 'partCount', p_part_count, 'contentSha256', part_sha)::text, 'UTF8')), 'hex');
  select stored.* into existing_record
  from app.idempotency_records as stored
  where stored.scope = 'context_item.submit' and stored.idempotency_key = idempotency_scope_key
  for update;
  -- A recorded answer about an item that is gone, or that expired while still receiving, is stale:
  -- the part is processed again against the restarted item.
  if existing_record.resource_id is not null and not exists (
    select 1 from app.context_items as bound_item
    where bound_item.id = existing_record.resource_id
      and (bound_item.status <> 'receiving' or bound_item.receiving_expires_at > now_at)) then
    delete from app.idempotency_records where id = existing_record.id;
    existing_record := null;
  end if;
  if existing_record.id is not null then
    if existing_record.request_hash <> request_hash then
      return pg_catalog.jsonb_build_object('outcome', 'idempotency_conflict');
    end if;
    return existing_record.response_json;
  end if;

  <<steps>>
  loop
    if p_ask_id is not null then
      select request_row.* into ask_request
      from app.context_request_asks as ask_row
      join app.context_requests as request_row
        on request_row.id = ask_row.request_id and request_row.company_id = ask_row.company_id
      where ask_row.id = p_ask_id and ask_row.company_id = p_company_id;
      if ask_request.id is null then
        response := pg_catalog.jsonb_build_object('outcome', 'not_found');
        exit steps;
      end if;
      role_id_value := ask_request.role_id;
      if p_role_reference is not null then
        select role_row.id into reference_role_id
        from app.roles as role_row
        where role_row.public_id = p_role_reference and role_row.company_id = p_company_id;
        if not found or reference_role_id is distinct from role_id_value then
          response := pg_catalog.jsonb_build_object('outcome', 'not_found');
          exit steps;
        end if;
      end if;
      ask_linked_value := private.context_request_answerable(
        ask_request.status, ask_request.expires_at, ask_request.fulfilled_at,
        ask_request.superseded_at, now_at);
    elsif p_role_reference is not null then
      select role_row.id into role_id_value
      from app.roles as role_row
      where role_row.public_id = p_role_reference and role_row.company_id = p_company_id;
      if not found then
        response := pg_catalog.jsonb_build_object('outcome', 'not_found');
        exit steps;
      end if;
    end if;

    if role_id_value is not null and not exists (
      select 1 from app.roles as role_row
      where role_row.id = role_id_value and role_row.company_id = p_company_id
        and role_row.status <> 'archived'::app.role_status and role_row.archived_at is null) then
      response := pg_catalog.jsonb_build_object('outcome', 'not_found');
      exit steps;
    end if;

    if not exists (
      select 1 from app.client_connection_source_grants as grant_row
      where grant_row.connection_id = p_connection_id
        and grant_row.source_group = p_source_group and grant_row.granted) then
      insert into app.context_item_refusals (connection_id, company_id, reason, source_group, correlation_id)
      values (p_connection_id, p_company_id, 'source_not_allowed', p_source_group, p_correlation_id);
      response := pg_catalog.jsonb_build_object('outcome', 'source_not_allowed');
      exit steps;
    end if;

    if pg_catalog.char_length(p_content) > part_max_characters then
      insert into app.context_item_refusals (connection_id, company_id, reason, source_group, correlation_id)
      values (p_connection_id, p_company_id, 'too_large', p_source_group, p_correlation_id);
      response := pg_catalog.jsonb_build_object('outcome', 'too_large');
      exit steps;
    end if;

    if item_key_digest is not null then
      select item_candidate.* into item_row
      from app.context_items as item_candidate
      where item_candidate.connection_id = p_connection_id
        and item_candidate.item_key_hash = item_key_digest
      for update;
      if item_row.id is not null then
        if item_row.status = 'receiving' and item_row.receiving_expires_at <= now_at then
          delete from app.context_item_parts where item_id = item_row.id;
          delete from app.context_items where id = item_row.id;
          item_row := null;
        else
          recorded_item_id := item_row.id;
          if item_row.role_id is distinct from role_id_value
            or item_row.ask_id is distinct from p_ask_id or item_row.kind <> p_kind
            or item_row.source_group <> p_source_group or item_row.origin_label <> p_origin_label
            or item_row.title <> p_title or item_row.source_url is distinct from p_source_url
            or item_row.source_dated_on is distinct from p_source_dated_on
            or item_row.part_count <> p_part_count
            or (item_row.status <> 'receiving'
              and item_row.part_digests[p_part_index] is not null
              and item_row.part_digests[p_part_index] <> part_sha) then
            response := pg_catalog.jsonb_build_object('outcome', 'part_conflict');
            exit steps;
          elsif item_row.status in ('complete', 'redacted') then
            response := pg_catalog.jsonb_build_object('outcome', 'accepted', 'itemId', item_row.id,
              'outboxEventId', null, 'askStatus', case when item_row.ask_id is null then 'none'
                when item_row.ask_linked then 'linked' else 'closed' end);
            exit steps;
          elsif item_row.status = 'refused' then
            response := case item_row.refusal_reason
              when 'duplicate' then pg_catalog.jsonb_build_object('outcome', 'duplicate',
                'itemId', item_row.duplicate_of_item_id, 'askStatus', case when item_row.ask_id is null
                  then 'none' when item_row.ask_linked then 'linked' else 'closed' end)
              else pg_catalog.jsonb_build_object('outcome', 'too_large') end;
            exit steps;
          end if;
        end if;
      end if;
    end if;

    if item_row.id is not null then
      select part_row.* into stored_part
      from app.context_item_parts as part_row
      where part_row.item_id = item_row.id and part_row.part_index = p_part_index;
      if stored_part.item_id is not null and stored_part.content_sha256 <> part_sha then
        response := pg_catalog.jsonb_build_object('outcome', 'part_conflict');
        exit steps;
      end if;
    end if;

    new_item := item_row.id is null;
    if (new_item and item_total + 1 > daily_item_cap)
      or (stored_part.item_id is null and byte_total + part_bytes > daily_byte_cap) then
      insert into app.context_item_refusals (connection_id, company_id, reason, source_group, correlation_id)
      values (p_connection_id, p_company_id, 'limit_reached', p_source_group, p_correlation_id);
      return pg_catalog.jsonb_build_object('outcome', 'limit_reached');
    end if;

    -- The counter row lock above serializes this connection's doors, so the item key cannot race.
    if new_item then
      insert into app.context_items (
        company_id, role_id, connection_id, ask_id, ask_linked, provenance, kind, source_group,
        origin_label, title, source_url, source_dated_on, item_key_hash, part_count, status,
        received_at, receiving_expires_at, correlation_id)
      values (
        p_company_id, role_id_value, p_connection_id, p_ask_id, ask_linked_value,
        'assistant_reported', p_kind, p_source_group,
        p_origin_label, p_title, p_source_url, p_source_dated_on, item_key_digest,
        p_part_count, 'receiving', now_at, now_at + interval '24 hours', p_correlation_id)
      returning * into item_row;
      recorded_item_id := item_row.id;
    end if;
    if stored_part.item_id is null then
      insert into app.context_item_parts (item_id, part_index, content, content_sha256, byte_length, received_at)
      values (item_row.id, p_part_index, p_content, part_sha, part_bytes, now_at);
      bytes_added := part_bytes;
    end if;
    if new_item or bytes_added > 0 then
      update app.context_item_daily_counters
      set day_started_on = window_day,
        item_count = item_total + case when new_item then 1 else 0 end,
        byte_count = byte_total + bytes_added, updated_at = now_at
      where connection_id = p_connection_id;
    end if;

    select pg_catalog.count(*) into stored_parts
    from app.context_item_parts as part_row where part_row.item_id = item_row.id;
    if stored_parts < p_part_count then
      response := pg_catalog.jsonb_build_object('outcome', 'received', 'itemId', item_row.id,
        'receivedPartCount', stored_parts, 'partCount', p_part_count, 'askStatus', case
          when item_row.ask_id is null then 'none' when item_row.ask_linked then 'linked'
          else 'closed' end);
      exit steps;
    end if;

    part_digest_list := array(
      select (select part_row.content_sha256 from app.context_item_parts as part_row
        where part_row.item_id = item_row.id and part_row.part_index = series.part_index)
      from pg_catalog.generate_series(1, p_part_count) as series(part_index)
      order by series.part_index);
    select pg_catalog.string_agg(part_row.content, '' order by part_row.part_index) into assembled
    from app.context_item_parts as part_row where part_row.item_id = item_row.id;
    if pg_catalog.left(assembled, 1) = U&'\FEFF' then
      assembled := pg_catalog.substr(assembled, 2);
    end if;
    assembled := pg_catalog.replace(pg_catalog.replace(assembled, E'\r\n', E'\n'), E'\r', E'\n');
    final_bytes := pg_catalog.octet_length(assembled);
    final_sha := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(assembled, 'UTF8')), 'hex');
    segment_mode := case when p_kind = any (line_kinds) then 'lines' else 'paragraphs' end;
    if final_bytes <= item_max_bytes then
      select pg_catalog.count(*)::integer into segment_total
      from private.segment_context_item_text(assembled, segment_mode);
    end if;
    if segment_total is null or segment_total > max_segments then
      delete from app.context_item_parts where item_id = item_row.id;
      update app.context_items
      set status = 'refused', refusal_reason = 'too_large', refused_at = now_at,
        part_digests = part_digest_list
      where id = item_row.id;
      response := pg_catalog.jsonb_build_object('outcome', 'too_large');
      exit steps;
    end if;

    -- One lock per content identity, so two connections of one Company sending the same text
    -- cannot both find it new.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'context_item_content:' || p_company_id::text || ':' || coalesce(role_id_value::text, 'company')
        || ':' || final_sha, 0));
    select existing_row.id into existing_item_id
    from app.context_items as existing_row
    where existing_row.company_id = p_company_id
      and existing_row.role_id is not distinct from role_id_value
      and existing_row.content_sha256 = final_sha
      and existing_row.status = 'complete'
    for share;
    if existing_item_id is not null then
      delete from app.context_item_parts where item_id = item_row.id;
      update app.context_items
      set status = 'refused', refusal_reason = 'duplicate', duplicate_of_item_id = existing_item_id,
        content_sha256 = final_sha, byte_length = final_bytes, refused_at = now_at,
        part_digests = part_digest_list
      where id = item_row.id;
      response := pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', existing_item_id,
        'askStatus', case when item_row.ask_id is null then 'none'
          when item_row.ask_linked then 'linked' else 'closed' end);
      if item_row.ask_linked then
        update app.context_requests as request_row
        set status = 'in_progress', first_activity_at = now_at
        from app.context_request_asks as ask_row
        where ask_row.id = item_row.ask_id and ask_row.company_id = p_company_id
          and request_row.id = ask_row.request_id and request_row.company_id = ask_row.company_id
          and request_row.status = 'queued' and request_row.expires_at > now_at;
      end if;
      exit steps;
    end if;

    update app.context_items
    set status = 'complete', content = assembled, content_sha256 = final_sha, byte_length = final_bytes,
      segment_count = segment_total, completed_at = now_at, part_digests = part_digest_list
    where id = item_row.id;
    insert into app.context_item_segments (item_id, position, text)
    select item_row.id, segment_row.seg_position, segment_row.seg_text
    from private.segment_context_item_text(assembled, segment_mode) as segment_row;
    delete from app.context_item_parts where item_id = item_row.id;

    new_outbox_id := pg_catalog.gen_random_uuid();
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (
      new_outbox_id, 'context_item', item_row.id, 'provena/context-item.extraction.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
        'outboxEventId', new_outbox_id, 'companyId', p_company_id, 'roleId', role_id_value,
        'candidacyId', null, 'recordId', item_row.id),
      1, 'context-item.extraction.requested.v1:' || item_row.id::text, p_correlation_id);
    response := pg_catalog.jsonb_build_object('outcome', 'accepted', 'itemId', item_row.id,
      'outboxEventId', new_outbox_id, 'askStatus', case when item_row.ask_id is null then 'none'
        when item_row.ask_linked then 'linked' else 'closed' end);
    if item_row.ask_linked then
      update app.context_requests as request_row
      set status = 'in_progress', first_activity_at = now_at
      from app.context_request_asks as ask_row
      where ask_row.id = item_row.ask_id and ask_row.company_id = p_company_id
        and request_row.id = ask_row.request_id and request_row.company_id = ask_row.company_id
        and request_row.status = 'queued' and request_row.expires_at > now_at;
    end if;
    exit steps;
  end loop steps;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id, response_json,
    started_at, completed_at, expires_at)
  values (
    'context_item.submit', idempotency_scope_key, request_hash, 'completed',
    case when recorded_item_id is null then null else 'context_item' end, recorded_item_id, response,
    now_at, now_at, now_at + interval '30 days');
  return response;
end
$function$;
comment on function private.accept_context_item_part(uuid, uuid, uuid, uuid, text, text, text, text, text, date, text, integer, integer, text, text, uuid) is
  'Worker door that accepts one part of one context item sent through a client connection. The Company comes from the connection, never from input. An ask of the Company sets the item''s scope (the ask''s Role, or the whole Company), and a Role reference, when given, must name that same scope; an ask or Role reference that is not the Company''s, or whose Role is archived, is not_found. An ask that can no longer be answered stores the item as unsolicited context (askStatus closed), and the first linked accepted or duplicate item moves a queued, unexpired request to in_progress. Checks in order: shape (invalid_request, nothing written or locked), connection and Company active (not_found), idempotency key (replay the first outcome unless it names an item that is gone or expired while receiving, which is processed again; idempotency_conflict for a different request), ask and Role scope (not_found), source group granted (source_not_allowed, with a refusal row), part size (too_large, with a refusal row), the item under its key (an expired one is deleted and restarted; changed metadata or a different ask, or a part whose digest differs from the one stored for that index, is part_conflict; otherwise a complete item answers accepted and a refused one repeats its reason), daily caps of 200 new items and 25000000 stored bytes per UTC day (limit_reached, with a refusal row), then stores the part (the same index with other text is part_conflict). An item with parts missing answers received. When every part is present it joins them in order, removes a byte-order mark, changes line endings to LF, refuses an item over 900000 bytes after that normalization or over 20000 segments as too_large, answers duplicate with the earlier item for the same Company and Role scope, and otherwise completes the item, writes its segments and one ids-only extraction event in the same transaction. The ask link is fixed when the first part arrives, and a refused duplicate row keeps it. Locks: connection (share), counter, idempotency record, item, content lock, existing item (share), request (update). Never raises for a refusal. Recorded for replay: accepted, received, duplicate, source_not_allowed, too_large, part_conflict and an ask or Role not_found. Not recorded: limit_reached, invalid_request, a connection not_found and idempotency_conflict. Outcomes: accepted, received, duplicate, source_not_allowed, too_large, limit_reached, not_found, part_conflict, idempotency_conflict, invalid_request.';

create or replace function private.load_open_context_asks(p_connection_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  allowed_groups jsonb;
  company_name_value text;
  asks_json jsonb;
  probe_count integer;
begin
  if p_connection_id is null or p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.client_connections as connection_row
    join app.companies as company_row on company_row.id = connection_row.company_id
    where connection_row.id = p_connection_id and connection_row.company_id = p_company_id
      and connection_row.status = 'active'
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  select company_row.name into company_name_value from app.companies as company_row
  where company_row.id = p_company_id;
  select coalesce(pg_catalog.jsonb_agg(grant_row.source_group
      order by grant_row.source_group collate pg_catalog."C"), '[]'::jsonb)
  into allowed_groups
  from app.client_connection_source_grants as grant_row
  where grant_row.connection_id = p_connection_id and grant_row.granted;
  select pg_catalog.count(*) into probe_count from (
    select 1 from private.open_context_asks_for_connection(p_connection_id, p_company_id) as probe
    limit 201) as limited;
  select coalesce(pg_catalog.jsonb_agg(page.document
      order by page.queued_at, page.request_id, page.ask_position), '[]'::jsonb)
  into asks_json
  from (
    select open_ask.queued_at, open_ask.request_id, open_ask.ask_position,
      pg_catalog.jsonb_build_object(
        'requestId', open_ask.request_id,
        'requestKind', open_ask.request_kind,
        'requestStatus', open_ask.request_status,
        'expiresAt', open_ask.expires_at,
        'fulfilledAt', open_ask.fulfilled_at,
        'askId', open_ask.ask_id,
        'askCode', open_ask.ask_code,
        'roleId', open_ask.role_id,
        'roleTitle', open_ask.role_title,
        'roleReference', role_row.public_id) as document
    from private.open_context_asks_for_connection(p_connection_id, p_company_id) as open_ask
    left join app.roles as role_row
      on role_row.company_id = p_company_id and role_row.id = open_ask.role_id
    order by open_ask.queued_at, open_ask.request_id, open_ask.ask_position
    limit 200) as page;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyName', company_name_value,
    'allowedSourceGroups', allowed_groups, 'asks', asks_json, 'truncated', probe_count > 200);
end
$function$;

comment on function private.load_open_context_asks(uuid, uuid) is
  'Worker door that lists the asks open for one connection, oldest request first and at most 200, with whether more were left, and the source groups the connection allows, sorted. The result also names the Company. Each ask carries its request, kind and status, the request''s expiry and fulfilment time, the ask id and code, and the Role id, title and opaque Role reference (roles.public_id) for a Role ask; the wording and the source hints come from the domain package. An ask is open for a connection until that connection reports on it, while its request can still be answered. The connection must be active and its Company active and unarchived and paired with it, else not_found. Writes nothing. Outcomes: loaded, not_found, invalid_request. Worker only.';

create or replace function private.load_company_client_connections(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  now_value constant timestamptz := pg_catalog.transaction_timestamp();
  connections_json jsonb;
  invitations_json jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select coalesce(pg_catalog.jsonb_agg(page.document order by page.connected_at desc, page.id),
    '[]'::jsonb)
  into connections_json
  from (
    select connection_row.id, connection_row.connected_at,
      pg_catalog.jsonb_build_object(
        'connectionId', connection_row.id,
        'contactName', connection_row.contact_name,
        'contactTitle', connection_row.contact_title,
        'contactEmail', connection_row.contact_email::text,
        'assistant', connection_row.assistant,
        'status', connection_row.status,
        'connectedAt', connection_row.connected_at,
        'endedAt', connection_row.ended_at,
        'endReason', connection_row.end_reason,
        'disconnectReason', connection_row.disconnect_reason,
        'lastSeenAt', connection_row.last_seen_at,
        'companyDomainMismatch', connection_row.company_domain_mismatch,
        'lockVersion', connection_row.lock_version,
        'refreshExpiresAt', (
          select pg_catalog.max(token_row.refresh_expires_at)
          from app.mcp_oauth_grants as grant_row
          join app.mcp_oauth_tokens as token_row on token_row.grant_id = grant_row.id
          where grant_row.connection_id = connection_row.id
            and grant_row.company_id = connection_row.company_id
            and grant_row.revoked_at is null
            and token_row.refreshed_at is null),
        'pendingCodeExpiresAt', (
          select pg_catalog.max(grant_row.code_expires_at)
          from app.mcp_oauth_grants as grant_row
          where grant_row.connection_id = connection_row.id
            and grant_row.company_id = connection_row.company_id
            and grant_row.revoked_at is null
            and grant_row.code_consumed_at is null),
        'callsLast7Days', (
          select pg_catalog.count(*)
          from app.client_connection_calls as call_row
          where call_row.connection_id = connection_row.id
            and call_row.occurred_at > now_value - interval '7 days'),
        'openRequest', connection_row.status = 'active' and exists (
          select 1 from private.open_context_asks_for_connection(
            connection_row.id, connection_row.company_id)),
        'reportedSourceGroups', pg_catalog.to_jsonb(connection_row.reported_source_groups),
        'sourcesReportedAt', connection_row.sources_reported_at,
        'sourceGroups', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'sourceGroup', source_row.source_group,
              'granted', source_row.granted,
              'changedByKind', source_row.changed_by_kind,
              'changedAt', source_row.changed_at)
            order by source_row.source_group collate pg_catalog."C")
          from app.client_connection_source_grants as source_row
          where source_row.connection_id = connection_row.id), '[]'::jsonb)
      ) as document
    from app.client_connections as connection_row
    where connection_row.company_id = p_company_id
    order by connection_row.connected_at desc, connection_row.id
    limit 200
  ) as page;

  select coalesce(pg_catalog.jsonb_agg(page.document order by page.created_at desc, page.id),
    '[]'::jsonb)
  into invitations_json
  from (
    select invite_row.id, invite_row.created_at,
      pg_catalog.jsonb_build_object(
        'invitationId', invite_row.id,
        'contactEmail', invite_row.contact_email::text,
        'contactName', invite_row.contact_name,
        'status', invite_row.status,
        'createdAt', invite_row.created_at,
        'expiresAt', invite_row.expires_at,
        'openedAt', invite_row.opened_at,
        'invitedByName', (
          select coalesce(nullif(pg_catalog.btrim(member_row.display_name), ''),
            member_row.email::text)
          from app.members as member_row
          where member_row.id = invite_row.created_by_member_id)
      ) as document
    from app.client_connect_invitations as invite_row
    where invite_row.company_id = p_company_id
      and invite_row.status in ('pending', 'opened')
      and invite_row.expires_at > now_value
    order by invite_row.created_at desc, invite_row.id
    limit 200
  ) as page;

  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyId', p_company_id,
    'connections', connections_json, 'invitations', invitations_json);
end
$function$;
comment on function private.load_company_client_connections(uuid, uuid, uuid) is
  'Active-Member door. Returns one Company''s client connections, newest first and at most 200, and its live client connect links (pending or opened, unexpired), newest first and at most 200. A connection carries the person, title, email, assistant, stored status, the dates, the rolling seven-day call count of every recorded call, the six source grants and the two expiry facts the domain needs to derive an expired connection (the unrevoked leaf refresh token expiry and the unexchanged code expiry); whether an ask is open for it (true only for an active connection that has an ask it has not reported on); the source groups its assistant last said it can reach (reportedSourceGroups, sorted, null until first reported, self-reported and unverified) and when (sourcesReportedAt); health itself is derived by the caller, never stored. Never returns a hash, a grant id or a token row. Writes nothing. Outcomes: loaded, actor_forbidden, invalid_request, not_found (unknown, inactive or archived Company). Web only.';

create function private.record_reported_context_sources(
  p_connection_id uuid, p_company_id uuid, p_source_groups text[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  connector_groups constant text[] :=
    array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents'];
  sorted_groups text[];
begin
  if p_connection_id is null or p_company_id is null or p_source_groups is null
    or pg_catalog.cardinality(p_source_groups) > 6
    or pg_catalog.array_position(p_source_groups, null) is not null
    or not p_source_groups <@ connector_groups
    or (select pg_catalog.count(distinct reported.group_name)
      from pg_catalog.unnest(p_source_groups) as reported(group_name))
      <> pg_catalog.cardinality(p_source_groups) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select coalesce(pg_catalog.array_agg(reported.group_name order by reported.group_name collate pg_catalog."C"),
    '{}'::text[])
  into sorted_groups
  from pg_catalog.unnest(p_source_groups) as reported(group_name);
  update app.client_connections
  set reported_source_groups = sorted_groups, sources_reported_at = pg_catalog.statement_timestamp()
  where id = p_connection_id and company_id = p_company_id and status = 'active'
    and exists (select 1 from app.companies as company_row
      where company_row.id = p_company_id
        and company_row.status = 'active'::app.company_status
        and company_row.archived_at is null);
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'recorded',
    'reportedSourceGroups', pg_catalog.to_jsonb(sorted_groups));
end
$function$;
comment on function private.record_reported_context_sources(uuid, uuid, text[]) is
  'Worker door behind provena_start_sync. Stores the kinds of source the assistant says it can reach on one active connection of an active, unarchived Company: at most 6 distinct groups of the six connector groups, no null, sorted on write; an empty list is a valid report. Self-reported and unverified, it changes neither the grants nor lock_version, so a Member''s narrowing never fails because the assistant reported. The call log records the call, so there is no audit row. Outcomes: recorded, not_found (unknown, inactive or paired with another Company), invalid_request. Worker only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)',
    'private.load_open_context_asks(uuid,uuid)',
    'private.load_company_client_connections(uuid,uuid,uuid)',
    'private.record_reported_context_sources(uuid,uuid,text[])'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.load_company_client_connections(uuid, uuid, uuid)
to provena_web;
grant execute on function
  private.accept_context_item_part(uuid, uuid, uuid, uuid, text, text, text, text, text, date, text, integer, integer, text, text, uuid),
  private.load_open_context_asks(uuid, uuid),
  private.record_reported_context_sources(uuid, uuid, text[])
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.context_request_asks') is null
    or pg_catalog.to_regclass('app.context_requests') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_request_asks'::pg_catalog.regclass
        and constraint_row.conname = 'context_request_asks_id_company_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.roles'::pg_catalog.regclass
        and constraint_row.conname = 'roles_public_id_key')
    or pg_catalog.to_regprocedure('private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.accept_context_item_part(uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)') is not null
    or pg_catalog.to_regprocedure('private.load_open_context_asks(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_company_client_connections(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.record_reported_context_sources(uuid,uuid,text[])') is null then
    raise exception 'context sync tool objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129161622', '20261127081500', null);

reset search_path;
reset role;

commit;
