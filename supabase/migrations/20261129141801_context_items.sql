begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.client_connections') is null
    or pg_catalog.to_regclass('app.client_connection_source_grants') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.client_connections'::pg_catalog.regclass
        and constraint_row.conname = 'client_connections_id_company_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.roles'::pg_catalog.regclass
        and constraint_row.conname = 'roles_company_id_id_key') then
    raise exception 'context item prerequisites are missing';
  end if;
end
$prerequisites$;

create table app.context_items (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid,
  connection_id uuid,
  added_by_member_id uuid,
  provenance text not null,
  kind text not null,
  source_group text not null,
  origin_label text not null,
  title text not null,
  source_url text,
  source_dated_on date,
  item_key_hash text,
  part_count integer not null,
  content text,
  content_sha256 text,
  byte_length integer,
  segment_count integer,
  part_digests text[],
  status text not null default 'receiving',
  refusal_reason text,
  duplicate_of_item_id uuid,
  received_at timestamptz not null default pg_catalog.statement_timestamp(),
  receiving_expires_at timestamptz not null,
  completed_at timestamptz,
  refused_at timestamptz,
  retention_expires_at timestamptz,
  redacted_at timestamptz,
  correlation_id uuid not null,
  constraint context_items_pkey primary key (id),
  constraint context_items_id_company_key unique (id, company_id),
  constraint context_items_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint context_items_role_fkey foreign key (company_id, role_id)
    references app.roles (company_id, id) on delete restrict,
  constraint context_items_connection_fkey foreign key (connection_id, company_id)
    references app.client_connections (id, company_id) on delete restrict,
  constraint context_items_member_fkey foreign key (added_by_member_id)
    references app.members (id) on delete restrict,
  constraint context_items_duplicate_fkey foreign key (duplicate_of_item_id, company_id)
    references app.context_items (id, company_id) on delete restrict,
  constraint context_items_provenance_check check (provenance in ('assistant_reported', 'member')),
  constraint context_items_kind_check check (kind in (
    'document', 'job_description', 'meeting_transcript', 'chat_thread', 'email_thread', 'org_chart', 'note')),
  constraint context_items_source_group_check check (source_group in (
    'slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents',
    'member_upload', 'member_paste', 'role_intake')),
  constraint context_items_origin_label_check check (
    origin_label = pg_catalog.normalize(origin_label, 'NFKC')
    and origin_label = pg_catalog.btrim(origin_label)
    and pg_catalog.char_length(origin_label) between 1 and 200
    and origin_label !~ '[[:cntrl:]]'
    and origin_label !~ '[[:space:]]{2,}'),
  constraint context_items_title_check check (
    title = pg_catalog.normalize(title, 'NFKC')
    and title = pg_catalog.btrim(title)
    and pg_catalog.char_length(title) between 1 and 300
    and title !~ '[[:cntrl:]]'
    and title !~ '[[:space:]]{2,}'),
  constraint context_items_source_url_check check (
    source_url is null or (
      source_url ~ '^https://[^[:space:][:cntrl:]]+$' and pg_catalog.char_length(source_url) <= 2048)),
  constraint context_items_source_dated_on_check check (
    source_dated_on is null or source_dated_on >= date '1990-01-01'),
  constraint context_items_item_key_hash_check check (
    item_key_hash is null or item_key_hash ~ '^[a-f0-9]{64}$'),
  constraint context_items_part_count_check check (part_count between 1 and 50),
  constraint context_items_content_sha256_check check (
    content_sha256 is null or content_sha256 ~ '^[a-f0-9]{64}$'),
  constraint context_items_byte_length_check check (byte_length is null or byte_length between 1 and 900000),
  constraint context_items_segment_count_check check (segment_count is null or segment_count between 1 and 20000),
  constraint context_items_part_digests_check check (
    part_digests is null or pg_catalog.cardinality(part_digests) = part_count),
  constraint context_items_status_check check (status in ('receiving', 'complete', 'refused', 'redacted')),
  constraint context_items_refusal_reason_check check (
    refusal_reason is null or refusal_reason in ('duplicate', 'too_large')),
  constraint context_items_provenance_pairing check (
    (provenance = 'assistant_reported' and connection_id is not null and added_by_member_id is null
      and source_group in ('slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents'))
    or (provenance = 'member' and connection_id is null and added_by_member_id is not null
      and source_group in ('member_upload', 'member_paste', 'role_intake'))),
  constraint context_items_item_key check ((item_key_hash is not null) = (part_count > 1)),
  constraint context_items_receiving_expiry check (receiving_expires_at = received_at + interval '24 hours'),
  constraint context_items_content check ((content is not null) = (status = 'complete')),
  constraint context_items_digest check (
    status not in ('complete', 'redacted')
    or (content_sha256 is not null and byte_length is not null and segment_count is not null)),
  constraint context_items_completed check ((completed_at is not null) = (status in ('complete', 'redacted'))),
  constraint context_items_refused_reason check ((status = 'refused') = (refusal_reason is not null)),
  constraint context_items_refused_at check ((status = 'refused') = (refused_at is not null)),
  constraint context_items_duplicate check (
    (refusal_reason is not distinct from 'duplicate') = (duplicate_of_item_id is not null)),
  constraint context_items_redacted check ((status = 'redacted') = (redacted_at is not null))
);

create unique index context_items_content_key
  on app.context_items (company_id, role_id, content_sha256) nulls not distinct
  where status = 'complete';
create unique index context_items_item_key
  on app.context_items (connection_id, item_key_hash) where item_key_hash is not null;
create index context_items_receiving_idx
  on app.context_items (receiving_expires_at) where status = 'receiving';
create index context_items_company_idx on app.context_items (company_id, received_at desc);
create index context_items_role_idx on app.context_items (role_id) where role_id is not null;
create index context_items_connection_idx
  on app.context_items (connection_id, received_at desc) where connection_id is not null;
create index context_items_member_idx
  on app.context_items (added_by_member_id) where added_by_member_id is not null;
create index context_items_duplicate_idx
  on app.context_items (duplicate_of_item_id) where duplicate_of_item_id is not null;

comment on table app.context_items is
  'One piece of context handed to Provena for a Company and optionally a Role: a document, job description, meeting transcript, chat or email thread, org chart or note. Provenance is as claimed by the sender; source_group and origin_label on a connector item are what the assistant reported. Written only by private.accept_context_item_part for connector items. Holds other people''s names and messages (personal data).';
comment on column app.context_items.role_id is
  'The Role the item is about, or null for the whole Company. Together with company_id it references roles (company_id, id), so an item can never pair a Company with another Company''s Role.';
comment on column app.context_items.connection_id is
  'The client connection that sent the item. Null for an item a Member added. Together with company_id it references client_connections (id, company_id).';
comment on column app.context_items.added_by_member_id is
  'The Member who added the item. Null for a connector item.';
comment on column app.context_items.provenance is
  'assistant_reported for a connector item, member for an item a Member added. A label of who vouches for the text, never an authority.';
comment on column app.context_items.kind is
  'document, job_description, meeting_transcript, chat_thread, email_thread, org_chart or note. Transcripts, threads, email threads and org charts are split by line, the rest by paragraph.';
comment on column app.context_items.source_group is
  'Where the sender says the text came from: the six client source groups, or member_upload, member_paste or role_intake for a Member item. For a connector item this is only what the assistant reported.';
comment on column app.context_items.origin_label is
  'A short label the sender gave the origin, for example Google Drive · Hiring. Personal data when it names people. As reported by the sender.';
comment on column app.context_items.title is
  'The title the sender gave the item. Normalized NFKC, trimmed, one space between words, no control characters.';
comment on column app.context_items.source_url is
  'An https link the sender gave for the item, or null. Never fetched.';
comment on column app.context_items.item_key_hash is
  'SHA-256 of the item key the assistant chose to send the parts of one item under. Set exactly when the item has more than one part. The key itself is never stored.';
comment on column app.context_items.part_count is
  'How many parts the item arrives in, 1 to 50.';
comment on column app.context_items.content is
  'Raw text, kept until MC-11 redacts it (D4). Set exactly when the item is complete: the parts joined in order, with a byte-order mark removed and line endings changed to LF.';
comment on column app.context_items.content_sha256 is
  'SHA-256 of the assembled content. Dedupe compares it within a Company and Role (or Company-wide) against complete items.';
comment on column app.context_items.byte_length is
  'UTF-8 byte length of the assembled content, at most 900000, the same ceiling as intake transcripts.';
comment on column app.context_items.segment_count is
  'How many numbered segments the assembled content was split into, at most 20000.';
comment on column app.context_items.part_digests is
  'SHA-256 of each part as sent, by part index, with null for a part that never arrived. Set when the item leaves receiving, because its parts are deleted then. A later part under the same item key is compared with it, so a retry answers as before and a different part is a part_conflict.';
comment on column app.context_items.status is
  'receiving while parts are still missing, complete once every part arrived, refused when the item was too large or duplicated an earlier one, redacted after its text was removed.';
comment on column app.context_items.refusal_reason is
  'duplicate or too_large on a refused item. A refused item keeps no text.';
comment on column app.context_items.duplicate_of_item_id is
  'The complete item a duplicate repeated. Set exactly when refusal_reason is duplicate.';
comment on column app.context_items.receiving_expires_at is
  'An item still receiving at this time is never extracted and is deleted by the retention sweep.';
comment on column app.context_items.retention_expires_at is
  'When the retention sweep will remove the text. Written by MC-11.';
comment on column app.context_items.correlation_id is
  'The id of the request that carried the first part of the item.';

create table app.context_item_parts (
  item_id uuid not null,
  part_index integer not null,
  content text not null,
  content_sha256 text not null,
  byte_length integer not null,
  received_at timestamptz not null,
  constraint context_item_parts_pkey primary key (item_id, part_index),
  constraint context_item_parts_item_fkey foreign key (item_id)
    references app.context_items (id) on delete restrict,
  constraint context_item_parts_index_check check (part_index between 1 and 50),
  constraint context_item_parts_content_check check (pg_catalog.char_length(content) between 1 and 100000),
  constraint context_item_parts_sha256_check check (content_sha256 ~ '^[a-f0-9]{64}$'),
  constraint context_item_parts_byte_length_check check (byte_length between 1 and 400000)
);

comment on table app.context_item_parts is
  'The parts of an item that is still receiving. Deleted when the item completes, is refused or expires. Raw text, personal data.';
comment on column app.context_item_parts.content_sha256 is
  'SHA-256 of this part as sent. A retried part with the same digest changes nothing; the same index with another digest is a part_conflict.';

create table app.context_item_segments (
  item_id uuid not null,
  position integer not null,
  text text not null,
  constraint context_item_segments_pkey primary key (item_id, position),
  constraint context_item_segments_item_fkey foreign key (item_id)
    references app.context_items (id) on delete restrict,
  constraint context_item_segments_position_check check (position > 0),
  constraint context_item_segments_text_check check (pg_catalog.char_length(text) between 1 and 10000)
);

comment on table app.context_item_segments is
  'The numbered segments of a complete item, so evidence can point at an exact place. A line for transcripts and threads, a paragraph otherwise, cut into pieces of at most 10000 characters. Raw text, personal data.';
comment on column app.context_item_segments.position is
  'The segment number, from 1 with no gaps.';

create table app.context_item_refusals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  connection_id uuid not null,
  company_id uuid not null,
  reason text not null,
  source_group text not null,
  occurred_at timestamptz not null default pg_catalog.statement_timestamp(),
  correlation_id uuid not null,
  constraint context_item_refusals_pkey primary key (id),
  constraint context_item_refusals_connection_fkey foreign key (connection_id, company_id)
    references app.client_connections (id, company_id) on delete restrict,
  constraint context_item_refusals_reason_check check (
    reason in ('source_not_allowed', 'limit_reached', 'too_large')),
  constraint context_item_refusals_source_group_check check (
    source_group in ('slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents'))
);

create index context_item_refusals_connection_idx
  on app.context_item_refusals (connection_id, occurred_at desc);

comment on table app.context_item_refusals is
  'One row per connector call that was refused before anything was stored: source_not_allowed, limit_reached or a single part that was too_large. Holds the connection, Company, reason, source group, time and correlation id; never a title, key or text. Retention: 90 days, swept by MC-11. No personal data.';
comment on column app.context_item_refusals.source_group is
  'The source group the assistant claimed, one of the six client groups.';

create table app.context_item_daily_counters (
  connection_id uuid not null,
  day_started_on date not null,
  item_count integer not null,
  byte_count bigint not null,
  updated_at timestamptz not null,
  constraint context_item_daily_counters_pkey primary key (connection_id),
  constraint context_item_daily_counters_connection_fkey foreign key (connection_id)
    references app.client_connections (id) on delete restrict,
  constraint context_item_daily_counters_item_check check (item_count >= 0),
  constraint context_item_daily_counters_byte_check check (byte_count >= 0)
);

comment on table app.context_item_daily_counters is
  'One row per connection holding its new items and stored bytes for one UTC day, so the daily caps stay bounded and need no sweep. Locked for update by private.accept_context_item_part, which also serializes one connection''s submissions. No personal data.';
comment on column app.context_item_daily_counters.day_started_on is
  'The UTC day the counts belong to. A door that finds an older day counts from zero.';
comment on column app.context_item_daily_counters.byte_count is
  'Bytes of parts stored today, including parts of items that were refused afterwards.';

do $tables$
declare t text;
begin
  foreach t in array array[
    'context_items', 'context_item_parts', 'context_item_segments', 'context_item_refusals',
    'context_item_daily_counters'
  ] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

create function private.segment_context_item_text(p_text text, p_mode text)
returns table (seg_position integer, seg_text text)
language sql immutable set search_path = '' as $function$
  select (pg_catalog.row_number() over (order by cut.unit_ordinal, cut.piece_ordinal))::integer,
    cut.piece_text
  from (
    select unit.ordinal as unit_ordinal, piece.piece_ordinal,
      pg_catalog.substr(unit.unit_text, (piece.piece_ordinal - 1) * 10000 + 1, 10000) as piece_text
    from pg_catalog.regexp_split_to_table(p_text,
      case p_mode when 'lines' then E'\n' when 'paragraphs' then E'\n(?:[ \t]*\n)+' end)
      with ordinality as unit(unit_text, ordinal)
    cross join lateral pg_catalog.generate_series(1,
      pg_catalog.ceil(pg_catalog.char_length(unit.unit_text) / 10000.0)::integer) as piece(piece_ordinal)
    where unit.unit_text ~ '[^[:space:]]'
  ) as cut
$function$;
comment on function private.segment_context_item_text(text, text) is
  'Internal splitter, granted to no role and called only inside the context item doors. Mode lines splits at every newline and mode paragraphs at every blank line (a line holding only spaces or tabs counts as blank). A unit with no non-space character is dropped, the rest keep their text exactly, and a unit over 10000 characters is cut into consecutive pieces of 10000. Positions run from 1 with no gaps. One implementation for every caller, so the segments of an item never depend on how its parts arrived.';

create function private.accept_context_item_part(
  p_connection_id uuid, p_company_id uuid, p_role_id uuid,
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
    'connectionId', p_connection_id, 'companyId', p_company_id, 'roleId', p_role_id,
    'kind', p_kind, 'sourceGroup', p_source_group, 'originLabel', p_origin_label, 'title', p_title,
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
    if p_role_id is not null and not exists (
      select 1 from app.roles as role_row
      where role_row.id = p_role_id and role_row.company_id = p_company_id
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
          if item_row.role_id is distinct from p_role_id or item_row.kind <> p_kind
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
              'outboxEventId', null);
            exit steps;
          elsif item_row.status = 'refused' then
            response := case item_row.refusal_reason
              when 'duplicate' then pg_catalog.jsonb_build_object('outcome', 'duplicate',
                'itemId', item_row.duplicate_of_item_id)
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
        company_id, role_id, connection_id, provenance, kind, source_group, origin_label, title,
        source_url, source_dated_on, item_key_hash, part_count, status, received_at,
        receiving_expires_at, correlation_id)
      values (
        p_company_id, p_role_id, p_connection_id, 'assistant_reported', p_kind, p_source_group,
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
        'receivedPartCount', stored_parts, 'partCount', p_part_count);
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
      delete from app.context_item_parts where item_id = item_row.id;
      update app.context_items
      set status = 'refused', refusal_reason = 'duplicate', duplicate_of_item_id = existing_item_id,
        content_sha256 = final_sha, byte_length = final_bytes, refused_at = now_at,
        part_digests = part_digest_list
      where id = item_row.id;
      response := pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', existing_item_id);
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
        'outboxEventId', new_outbox_id, 'companyId', p_company_id, 'roleId', p_role_id,
        'candidacyId', null, 'recordId', item_row.id),
      1, 'context-item.extraction.requested.v1:' || item_row.id::text, p_correlation_id);
    response := pg_catalog.jsonb_build_object('outcome', 'accepted', 'itemId', item_row.id,
      'outboxEventId', new_outbox_id);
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
comment on function private.accept_context_item_part(uuid, uuid, uuid, text, text, text, text, text, date, text, integer, integer, text, text, uuid) is
  'Worker door that accepts one part of one context item sent through a client connection. The Company comes from the connection, never from input. Checks in order: shape (invalid_request, nothing written or locked), connection and Company active (not_found), idempotency key (replay the first outcome unless it names an item that is gone or expired while receiving, which is processed again; idempotency_conflict for a different request), Role of the Company and not archived (not_found), source group granted (source_not_allowed, with a refusal row), part size (too_large, with a refusal row), the item under its key (an expired one is deleted and restarted; changed metadata, or a part whose digest differs from the one stored for that index, is part_conflict; otherwise a complete item answers accepted and a refused one repeats its reason), daily caps of 200 new items and 25000000 stored bytes per UTC day (limit_reached, with a refusal row), then stores the part (the same index with other text is part_conflict). An item with parts missing answers received. When every part is present it joins them in order, removes a byte-order mark, changes line endings to LF, refuses an item over 900000 bytes after that normalization or over 20000 segments as too_large, answers duplicate with the earlier item for the same Company and Role scope, and otherwise completes the item, writes its segments and one ids-only extraction event in the same transaction. Locks: connection (share), counter, idempotency record, item, content lock, existing item (share). Never raises for a refusal. Recorded for replay: accepted, received, duplicate, source_not_allowed, too_large, part_conflict and a Role not_found. Not recorded: limit_reached, invalid_request, a connection not_found and idempotency_conflict. Outcomes: accepted, received, duplicate, source_not_allowed, too_large, limit_reached, not_found, part_conflict, idempotency_conflict, invalid_request.';

revoke all on function private.segment_context_item_text(text, text)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
revoke all on function private.accept_context_item_part(uuid, uuid, uuid, text, text, text, text, text, date, text, integer, integer, text, text, uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
grant execute on function private.accept_context_item_part(uuid, uuid, uuid, text, text, text, text, text, date, text, integer, integer, text, text, uuid)
  to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.segment_context_item_text(text,text)') is null
    or pg_catalog.to_regprocedure('private.accept_context_item_part(uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)') is null
    or pg_catalog.to_regclass('app.context_items') is null
    or pg_catalog.to_regclass('app.context_item_parts') is null
    or pg_catalog.to_regclass('app.context_item_segments') is null
    or pg_catalog.to_regclass('app.context_item_refusals') is null
    or pg_catalog.to_regclass('app.context_item_daily_counters') is null then
    raise exception 'context item objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129141801', '20261127081500', null);

reset search_path;
reset role;

commit;
