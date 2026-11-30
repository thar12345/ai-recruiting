begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-730. Raw client text gets a lifetime. The text of every complete context item is redacted 90 days
-- after the Company's last Role was archived (or the Company was), the date clears while any Role is
-- open, and a Member can record a client's request to delete one item, one connection's items or a
-- whole Company at once. A redaction empties the item's text and its segments and keeps its title,
-- origin, kind, source group, dates, checksum and segment positions. The quotes stay on facts and on
-- Brain evidence through a timed redaction; a request to delete everything for a Company also deletes
-- the facts and their quotes, withdraws every Brain version that cites the Company's items, empties
-- the evidence quotes of those versions and queues a rebuild from what remains. Items still receiving
-- after 24 hours, refusal and call-log rows after 90 days, expired idempotency records of the context
-- doors and unconsumed authorization requests are deleted. Every redaction writes a record of ids and
-- counts, never of content. The current app's transcripts and job descriptions are not touched.

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.client_connections') is null
    or pg_catalog.to_regclass('app.client_connection_calls') is null
    or pg_catalog.to_regclass('app.context_items') is null
    or pg_catalog.to_regclass('app.context_item_parts') is null
    or pg_catalog.to_regclass('app.context_item_segments') is null
    or pg_catalog.to_regclass('app.context_item_refusals') is null
    or pg_catalog.to_regclass('app.context_item_extractions') is null
    or pg_catalog.to_regclass('app.context_facts') is null
    or pg_catalog.to_regclass('app.context_fact_quotes') is null
    or pg_catalog.to_regclass('app.context_brains') is null
    or pg_catalog.to_regclass('app.context_brain_versions') is null
    or pg_catalog.to_regclass('app.context_brain_items') is null
    or pg_catalog.to_regclass('app.context_brain_item_evidence') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.mcp_oauth_authorization_requests') is null
    or pg_catalog.to_regclass('app.mcp_oauth_grants') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure('private.remove_member_context_item(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.end_context_item_extraction(uuid,text,text)') is null
    or pg_catalog.to_regprocedure('private.withdraw_context_brain_versions(uuid[])') is null
    or pg_catalog.to_regprocedure('private.queue_context_brain_build(uuid,uuid,text,uuid,uuid,boolean,uuid)') is null
    or pg_catalog.to_regprocedure('private.context_brain_build_due_reason(uuid)') is null
    or pg_catalog.to_regprocedure('private.role_context_brain_build_due_reason(uuid)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_brain_item_evidence'::pg_catalog.regclass
        and constraint_row.conname = 'context_brain_item_evidence_pairing_check')
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.context_brain_item_evidence'::pg_catalog.regclass
        and trigger_row.tgname = 'context_brain_item_evidence_immutable'
        and not trigger_row.tgisinternal)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.client_connections'::pg_catalog.regclass
        and constraint_row.conname = 'client_connections_id_company_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_items'::pg_catalog.regclass
        and constraint_row.conname = 'context_items_id_company_key') then
    raise exception 'context retention prerequisites are missing';
  end if;
end
$prerequisites$;

-- One row per redaction or deletion request. Ids and counts only: there is no title, label or text
-- column, so no content can enter.
create table app.context_redactions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  cause text not null,
  scope text not null,
  connection_id uuid,
  item_id uuid,
  requested_by_member_id uuid,
  status text not null,
  requested_at timestamptz not null default pg_catalog.statement_timestamp(),
  completed_at timestamptz,
  item_count integer not null default 0,
  quote_count integer not null default 0,
  withdrawn_version_count integer not null default 0,
  correlation_id uuid not null,
  constraint context_redactions_pkey primary key (id),
  constraint context_redactions_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint context_redactions_connection_fkey foreign key (connection_id, company_id)
    references app.client_connections (id, company_id) on delete restrict,
  constraint context_redactions_item_fkey foreign key (item_id, company_id)
    references app.context_items (id, company_id) on delete restrict,
  constraint context_redactions_member_fkey foreign key (requested_by_member_id)
    references app.members (id) on delete restrict,
  constraint context_redactions_cause_check check (
    cause in ('retention', 'deletion_request', 'member_removal')),
  constraint context_redactions_scope_check check (scope in ('item', 'connection', 'company')),
  constraint context_redactions_status_check check (status in ('pending', 'completed')),
  constraint context_redactions_scope_pairing_check check (
    (scope = 'item' and item_id is not null and connection_id is null)
    or (scope = 'connection' and connection_id is not null and item_id is null)
    or (scope = 'company' and connection_id is null and item_id is null)),
  constraint context_redactions_cause_pairing_check check (
    (cause = 'retention' and scope = 'company' and requested_by_member_id is null
      and status = 'completed')
    or (cause = 'member_removal' and scope = 'item' and requested_by_member_id is not null
      and status = 'completed')
    or (cause = 'deletion_request' and requested_by_member_id is not null)),
  constraint context_redactions_completion_check check (
    (status = 'completed') = (completed_at is not null)),
  constraint context_redactions_counts_check check (
    item_count >= 0 and quote_count >= 0 and withdrawn_version_count >= 0
    and (cause <> 'retention' or quote_count = 0)
    and (cause in ('deletion_request', 'member_removal') or withdrawn_version_count = 0))
);

create unique index context_redactions_pending_key
  on app.context_redactions (company_id, scope, connection_id, item_id) nulls not distinct
  where status = 'pending';
create index context_redactions_pending_idx
  on app.context_redactions (requested_at, id) where status = 'pending';
create index context_redactions_company_idx
  on app.context_redactions (company_id, requested_at desc);

comment on table app.context_redactions is
  'One redaction or deletion request: who asked, what scope, when, how many items, quotes and Brain versions. Written by private.request_context_deletion (a pending request that private.process_context_deletion_requests completes), by private.redact_expired_context_items (one completed row per call and Company) and by private.remove_member_context_item. Ids and counts only; no title or text. No personal data.';
comment on column app.context_redactions.cause is
  'retention when the clock ran out, deletion_request when a Member recorded a client''s request, member_removal when a Member removed one item.';
comment on column app.context_redactions.scope is
  'item, connection or company. A retention redaction is always company scope.';
comment on column app.context_redactions.connection_id is
  'The connection whose items a connection-scope request covers. Null for the other scopes.';
comment on column app.context_redactions.item_id is
  'The item an item-scope request or a Member removal covers. Null for the other scopes.';
comment on column app.context_redactions.requested_by_member_id is
  'The Member who recorded the request or removed the item. Null for a retention redaction.';
comment on column app.context_redactions.status is
  'pending until the worker has redacted everything the request covers, then completed. Retention and Member removal rows are written completed.';
comment on column app.context_redactions.requested_at is
  'When the request was recorded. A deletion covers items received at or before this time.';
comment on column app.context_redactions.item_count is
  'Items redacted, or deleted while still receiving, for this row.';
comment on column app.context_redactions.quote_count is
  'Fact quotes deleted with the facts of the redacted items, and, for a deletion request or a Member removal, Brain evidence quotes emptied. Zero for a retention redaction, which keeps them.';
comment on column app.context_redactions.withdrawn_version_count is
  'Brain versions withdrawn because their evidence cites an item a deletion request covered or a Member removed. Zero for a retention redaction.';

do $tables$
declare t text;
begin
  foreach t in array array['context_redactions'] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

-- Why an item is redacted, strictly paired with its status. Items redacted before this migration were
-- removed by a Member, the only door that redacted.
alter table app.context_items add column redaction_reason text;
update app.context_items set redaction_reason = 'member_removal' where status = 'redacted';
alter table app.context_items
  add constraint context_items_redaction_reason_check check (
    redaction_reason is null or redaction_reason in ('retention', 'deletion_request', 'member_removal')),
  add constraint context_items_redaction_reason_pairing check (
    (status = 'redacted') = (redaction_reason is not null));

comment on column app.context_items.content is
  'Raw text, removed when the item is redacted. Set exactly when the item is complete: the parts joined in order, with a byte-order mark removed and line endings changed to LF.';
comment on column app.context_items.retention_expires_at is
  'The day the retention sweep removes the text: the later of 90 days after the Company''s last Role was archived (or after the Company was archived) and 90 days after the item was received. Null while an open Role exists or while the Company has none. Written only by private.redact_expired_context_items, which keeps it equal to private.context_item_retention_expires_at.';comment on column app.context_items.receiving_expires_at is
  'An item still receiving at this time is never extracted and is deleted by private.delete_expired_context_records.';
comment on column app.context_items.redaction_reason is
  'retention, deletion_request or member_removal, set exactly when the item is redacted. A redacted item keeps its title, origin, kind, source group, dates and digest and holds no text in its row or its segments.';

-- A Brain evidence quote is emptied only by a deletion request or a Member removal, on a withdrawn
-- version, once.
alter table app.context_brain_item_evidence add column quote_removed_at timestamptz;
alter table app.context_brain_item_evidence drop constraint context_brain_item_evidence_pairing_check;
alter table app.context_brain_item_evidence
  add constraint context_brain_item_evidence_pairing_check check (
    (kind = 'context_segment' and context_item_id is not null and segment_position is not null
      and (quote is not null) <> (quote_removed_at is not null) and web_url is null
      and web_title is null and web_publisher is null and member_id is null)
    or (kind = 'web_source' and web_url is not null and web_title is not null
      and web_publisher is not null and context_item_id is null and segment_position is null
      and quote is null and quote_removed_at is null and member_id is null)
    or (kind = 'member_statement' and member_id is not null and context_item_id is null
      and segment_position is null and quote is null and quote_removed_at is null
      and web_url is null and web_title is null and web_publisher is null));

comment on column app.context_brain_item_evidence.quote is
  'The normalized quote, found word for word in the segment text when the row was written. The segment may later be redacted; the quote stays with the version through a timed redaction. A deletion request or a Member removal withdraws the version and empties the quote (null with quote_removed_at).';
comment on column app.context_brain_item_evidence.quote_removed_at is
  'When a deletion request or a Member removal emptied the quote. Set exactly when a context segment row has no quote, and only on a withdrawn version.';
comment on table app.context_fact_quotes is
  'What a fact rests on: up to five normalized quotes, each found word for word in its segment of the item when it was written. The segment may later be redacted and the quote stays; a deletion request deletes the quotes and their facts (private.process_context_deletion_requests), as does a Member removal. Client text: personal data.';

create index client_connection_calls_occurred_idx on app.client_connection_calls (occurred_at);
create index context_item_refusals_occurred_idx on app.context_item_refusals (occurred_at);
create index mcp_oauth_authorization_requests_unconsumed_idx
  on app.mcp_oauth_authorization_requests (expires_at) where consumed_at is null;

comment on table app.client_connection_calls is
  'Append-only log of connector tool calls, one row per tools/call of a registered tool, written by private.record_client_connection_call. Holds the tool name, a closed outcome code and the duration; never an argument, a result or any content. Retention: 90 days, deleted by private.delete_expired_context_records. No personal data.';
comment on table app.context_item_refusals is
  'One row per connector call that was refused before anything was stored: source_not_allowed, limit_reached or a single part that was too_large. Holds the connection, Company, reason, source group, time and correlation id; never a title, key or text. Retention: 90 days, deleted by private.delete_expired_context_records. No personal data.';

-- The guard keeps Brain evidence append-only except for the one change a deletion request or a Member
-- removal makes.
create function private.guard_context_brain_item_evidence()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'context brain evidence cannot be deleted';
  end if;
  if (pg_catalog.to_jsonb(new) - 'quote' - 'quote_removed_at')
      is distinct from (pg_catalog.to_jsonb(old) - 'quote' - 'quote_removed_at')
    or old.quote is null or new.quote is not null
    or old.quote_removed_at is not null or new.quote_removed_at is null
    or not exists (
      select 1
      from app.context_brain_items as item_row
      join app.context_brain_versions as version_row on version_row.id = item_row.version_id
      where item_row.id = old.item_id and version_row.withdrawn_at is not null) then
    raise exception using errcode = '55000',
      message = 'context brain evidence can only lose its quote, once, on a withdrawn version';
  end if;
  return new;
end
$function$;
comment on function private.guard_context_brain_item_evidence() is
  'Trigger function, granted to no role. Evidence is never deleted and no column changes, except that the quote of a context segment row may become null with quote_removed_at set, once, when the version it belongs to is withdrawn. Anything else raises 55000.';

drop trigger context_brain_item_evidence_immutable on app.context_brain_item_evidence;
create trigger context_brain_item_evidence_immutable
  before update or delete on app.context_brain_item_evidence
  for each row execute function private.guard_context_brain_item_evidence();

-- The day a Company's text is redacted. The domain package computes the same rule in
-- contextRetentionExpiresAt. A Role is closed when it is archived and archiving cannot be undone, so
-- reopening means a new Role is created. The addition is in UTC days.
create function private.context_retention_expires_at(p_company_id uuid)
returns timestamptz language plpgsql stable security definer set search_path = '' as $function$
declare
  company_archived_at timestamptz;
  role_total integer;
  open_role_total integer;
  latest_role_archived_at timestamptz;
begin
  select company_row.archived_at into company_archived_at
  from app.companies as company_row
  where company_row.id = p_company_id;
  if not found then
    return null;
  end if;
  select pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where role_row.status <> 'archived'::app.role_status))::integer,
    pg_catalog.max(role_row.archived_at)
  into role_total, open_role_total, latest_role_archived_at
  from app.roles as role_row
  where role_row.company_id = p_company_id;
  if company_archived_at is null and (role_total = 0 or open_role_total > 0) then
    return null;
  end if;
  return pg_catalog.timezone('UTC',
    pg_catalog.timezone('UTC', greatest(company_archived_at, latest_role_archived_at))
      + interval '90 days');
end
$function$;
comment on function private.context_retention_expires_at(uuid) is
  'Internal read, granted to no role. The day the text of a Company''s items is redacted, or null. An active Company has none while it has a Role that is not archived, and none while it has no Role. Otherwise it is 90 UTC days after the latest of the Company''s archive date and its Roles'' archive dates, so an archived Company has a day whatever its Roles are doing. Null for an unknown Company. contextRetentionExpiresAt in the domain package is the same rule.';

-- An item is redacted at the later of the Company's day and 90 days after it was received, so text
-- that arrives after a Company went quiet is not redacted minutes later. contextItemRetentionExpiresAt
-- in the domain package is the same rule.
create function private.context_item_retention_expires_at(
  p_company_expires_at timestamptz, p_received_at timestamptz)
returns timestamptz language sql immutable security definer set search_path = '' as $function$
  select case when p_company_expires_at is null or p_received_at is null then null
    else greatest(p_company_expires_at,
      pg_catalog.timezone('UTC', pg_catalog.timezone('UTC', p_received_at) + interval '90 days')) end
$function$;
comment on function private.context_item_retention_expires_at(timestamptz, timestamptz) is
  'Internal read, granted to no role. The day one item''s text is redacted: null when the Company has no day, otherwise the later of the Company''s day and 90 UTC days after the item was received. A first run therefore redacts the old items of a Company that has been quiet for long, and keeps an item that arrived after the Company''s day until 90 days after it arrived.';

-- Whether anything read out of an item outlives its text: a fact, or a Brain evidence quote that cites it.
create function private.context_item_has_leftovers(p_item_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (select 1 from app.context_facts as fact_row where fact_row.item_id = p_item_id)
    or exists (
      select 1 from app.context_brain_item_evidence as evidence_row
      where evidence_row.context_item_id = p_item_id and evidence_row.quote is not null)
$function$;
comment on function private.context_item_has_leftovers(uuid) is
  'Internal read, granted to no role. True while a fact of the item, or a Brain evidence quote that cites it, still exists. A timed redaction keeps both on purpose, so a deletion request for an item that is already redacted still has something to remove while this is true.';

-- The Member door a client's deletion request is recorded through. The worker carries it out.
create function private.request_context_deletion(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_scope text,
  p_connection_id uuid, p_item_id uuid, p_idempotency_key uuid, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  idempotency_scope_key text;
  request_hash text;
  existing_record app.idempotency_records%rowtype;
  locked_company_id uuid;
  item_state text;
  pending_id uuid;
  new_request_id constant uuid := pg_catalog.gen_random_uuid();
  response jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_scope is null or p_idempotency_key is null or p_correlation_id is null
    or p_scope <> all (array['item', 'connection', 'company'])
    or (p_scope = 'item') <> (p_item_id is not null)
    or (p_scope = 'connection') <> (p_connection_id is not null) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  idempotency_scope_key := p_actor_member_id::text || ':' || p_idempotency_key::text;
  -- One caller retrying the same key concurrently waits here, then replays the first answer
  -- instead of colliding on the idempotency record.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'context_deletion_request:' || idempotency_scope_key, 0));
  request_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'actorMemberId', p_actor_member_id, 'companyId', p_company_id, 'scope', p_scope,
    'connectionId', p_connection_id, 'itemId', p_item_id)::text, 'UTF8')), 'hex');
  select stored_record.* into existing_record
  from app.idempotency_records as stored_record
  where stored_record.scope = 'context_deletion.request'
    and stored_record.idempotency_key = idempotency_scope_key
  for update;
  if existing_record.id is not null then
    if existing_record.request_hash <> request_hash then
      return pg_catalog.jsonb_build_object('outcome', 'idempotency_conflict');
    end if;
    return existing_record.response_json;
  end if;

  -- An archived Company is allowed: a client may ask for deletion after it has left. The share lock
  -- keeps a Company-wide archive from interleaving with the request.
  select company_row.id into locked_company_id
  from app.companies as company_row
  where company_row.id = p_company_id
  for share;
  if locked_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if p_scope = 'connection' and not exists (
    select 1 from app.client_connections as connection_row
    where connection_row.id = p_connection_id and connection_row.company_id = p_company_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if p_scope = 'item' then
    select item_row.status into item_state
    from app.context_items as item_row
    where item_row.id = p_item_id and item_row.company_id = p_company_id;
    if item_state is null or item_state not in ('complete', 'redacted') then
      return pg_catalog.jsonb_build_object('outcome', 'not_found');
    end if;
    if item_state = 'redacted' and not private.context_item_has_leftovers(p_item_id) then
      return pg_catalog.jsonb_build_object('outcome', 'already_redacted', 'itemId', p_item_id);
    end if;
  end if;

  -- Two Members asking for the same target at once meet here, so the second finds the first.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'context_deletion_target:' || p_company_id::text || ':' || p_scope || ':'
      || coalesce(p_connection_id::text, '-') || ':' || coalesce(p_item_id::text, '-'), 0));
  select pending_row.id into pending_id
  from app.context_redactions as pending_row
  where pending_row.status = 'pending' and pending_row.company_id = p_company_id
    and pending_row.scope = p_scope
    and pending_row.connection_id is not distinct from p_connection_id
    and pending_row.item_id is not distinct from p_item_id;
  if pending_id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'already_pending', 'requestId', pending_id);
  end if;

  insert into app.context_redactions (
    id, company_id, cause, scope, connection_id, item_id, requested_by_member_id, status,
    requested_at, correlation_id)
  values (
    new_request_id, p_company_id, 'deletion_request', p_scope, p_connection_id, p_item_id,
    p_actor_member_id, 'pending', now_at, p_correlation_id);
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
    occurred_at)
  values ('context_deletion.requested', 'context_deletion_request', new_request_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', p_company_id, 'scope', p_scope,
      'connectionId', p_connection_id, 'itemId', p_item_id),
    now_at);
  response := pg_catalog.jsonb_build_object('outcome', 'recorded', 'requestId', new_request_id);
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id, response_json,
    started_at, completed_at, expires_at)
  values (
    'context_deletion.request', idempotency_scope_key, request_hash, 'completed',
    'context_deletion_request', new_request_id, response, now_at, now_at, now_at + interval '30 days');
  return response;
end
$function$;
comment on function private.request_context_deletion(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid) is
  'Active-Member door that records a client''s request to delete context: one item (p_scope item with p_item_id), everything one connection sent (connection with p_connection_id) or everything for a Company (company with neither). Any active Member may record one, for an archived Company too. Checks in order: the Member pair (actor_forbidden), shape (invalid_request, nothing locked: the scope word, the ids that scope pairs with, a key and a correlation id), the idempotency key under the Member (replay the first answer, or idempotency_conflict for a different request), the Company (not_found; locked for share), the target (a connection of the Company in any state, an item of the Company that is complete or redacted, otherwise not_found; an item already redacted answers already_redacted with its id when no fact or evidence quote read out of it is left, and otherwise is recorded so the request can remove them) and an identical pending request (already_pending with its id). Otherwise one pending request is written with one member audit row holding the Company, scope and target ids, and recorded for replay for 30 days. Nothing is redacted here: private.process_context_deletion_requests carries it out on the next run of the redaction job, at most five minutes later for a small one. A large request takes several runs, each of at most 300 items, because the job processes at most 30 batches of 10 items a run. It covers items received at or before the request. Never raises for a refusal and never returns text. Outcomes: recorded, already_pending, already_redacted, not_found, idempotency_conflict, invalid_request, actor_forbidden. Web only.';

-- The worker door that carries pending deletion requests out.
create function private.process_context_deletion_requests(p_limit integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  remaining integer := p_limit;
  completed_total integer := 0;
  item_total integer := 0;
  purged_total integer := 0;
  more_exists boolean := false;
  request_row app.context_redactions%rowtype;
  locked_company_id uuid;
  complete_ids uuid[];
  receiving_ids uuid[];
  purge_ids uuid[];
  batch_total integer;
  locked_total integer;
  scope_left boolean;
  scope_item_ids uuid[];
  version_ids uuid[];
  brain_ids uuid[];
  brain_record record;
  quote_total integer;
  batch_quotes integer;
  removed_count integer;
  live_extraction_id uuid;
  withdrawal jsonb;
  withdrawn_total integer;
begin
  if p_limit is null or p_limit not between 1 and 100 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  loop
    if remaining <= 0 then
      more_exists := true;
      exit;
    end if;
    select pending_row.* into request_row
    from app.context_redactions as pending_row
    where pending_row.status = 'pending'
    order by pending_row.requested_at, pending_row.id
    limit 1
    for update skip locked;
    if request_row.id is null then
      exit;
    end if;
    -- Role creation takes a key share on the Company, which this share lock allows; an archive of
    -- the Company waits.
    select company_row.id into locked_company_id
    from app.companies as company_row
    where company_row.id = request_row.company_id
    for share;

    batch_quotes := 0;
    -- A deletion must finish, so it waits for an item another transaction holds.
    with locked as (
      select item_row.id, item_row.status
      from app.context_items as item_row
      where item_row.company_id = request_row.company_id
        and item_row.received_at <= request_row.requested_at
        and (item_row.status in ('complete', 'receiving')
          or (item_row.status = 'redacted' and exists (
            select 1 from app.context_facts as fact_row where fact_row.item_id = item_row.id)))
        and (request_row.scope = 'company'
          or (request_row.scope = 'connection' and item_row.connection_id = request_row.connection_id)
          or (request_row.scope = 'item' and item_row.id = request_row.item_id))
      order by item_row.id
      limit remaining
      for no key update)
    select
      pg_catalog.array_agg(locked.id) filter (where locked.status = 'complete'),
      pg_catalog.array_agg(locked.id) filter (where locked.status = 'receiving'),
      pg_catalog.array_agg(locked.id) filter (where locked.status = 'redacted')
    into complete_ids, receiving_ids, purge_ids
    from locked;
    if receiving_ids is not null then
      delete from app.context_item_parts where item_id = any (receiving_ids);
      delete from app.context_items where id = any (receiving_ids);
    end if;
    if complete_ids is not null then
      update app.context_items
      set status = 'redacted', content = null, redacted_at = now_at,
        redaction_reason = 'deletion_request'
      where id = any (complete_ids);
      update app.context_item_segments set text = null where item_id = any (complete_ids);
      -- The facts and quotes read out of the text go with it, after any extraction still open for
      -- an item has ended, as private.remove_member_context_item does. The item locks are held, so
      -- no window is recorded in between.
      for live_extraction_id in
        select extraction_row.id from app.context_item_extractions as extraction_row
        where extraction_row.item_id = any (complete_ids)
          and extraction_row.status in ('queued', 'extracting')
        order by extraction_row.id
      loop
        perform private.end_context_item_extraction(live_extraction_id, 'cancelled', 'item_unavailable');
      end loop;
      delete from app.context_fact_quotes where item_id = any (complete_ids);
      get diagnostics batch_quotes = row_count;
      delete from app.context_facts where item_id = any (complete_ids);
    end if;
    -- An item a timed redaction already emptied keeps its facts and quotes on purpose. A client's
    -- request removes them too, and the item is not counted again.
    if purge_ids is not null then
      delete from app.context_fact_quotes where item_id = any (purge_ids);
      get diagnostics removed_count = row_count;
      batch_quotes := batch_quotes + removed_count;
      delete from app.context_facts where item_id = any (purge_ids);
    end if;
    batch_quotes := coalesce(batch_quotes, 0);
    batch_total := coalesce(pg_catalog.cardinality(complete_ids), 0)
      + coalesce(pg_catalog.cardinality(receiving_ids), 0);
    locked_total := batch_total + coalesce(pg_catalog.cardinality(purge_ids), 0);
    remaining := remaining - locked_total;
    item_total := item_total + batch_total;
    purged_total := purged_total + coalesce(pg_catalog.cardinality(purge_ids), 0);

    scope_left := exists (
      select 1 from app.context_items as item_row
      where item_row.company_id = request_row.company_id
        and item_row.received_at <= request_row.requested_at
        and (item_row.status in ('complete', 'receiving')
          or (item_row.status = 'redacted' and exists (
            select 1 from app.context_facts as fact_row where fact_row.item_id = item_row.id)))
        and (request_row.scope = 'company'
          or (request_row.scope = 'connection' and item_row.connection_id = request_row.connection_id)
          or (request_row.scope = 'item' and item_row.id = request_row.item_id)));
    if scope_left then
      update app.context_redactions
      set item_count = item_count + batch_total, quote_count = quote_count + batch_quotes
      where id = request_row.id;
      more_exists := true;
      exit;
    end if;

    -- Nothing of the request is left to redact. The versions a Brain still serves from the items it
    -- covered go too, for every scope: a build with no facts left ends nothing_to_build and would
    -- leave them live. Company (held for share above), then the Company's open Roles, then the
    -- Brains and their builds: the order the build queue takes them in.
    quote_total := batch_quotes;
    withdrawn_total := 0;
    perform 1
    from app.roles as role_row
    where role_row.company_id = request_row.company_id
      and role_row.status <> 'archived'::app.role_status
    order by role_row.id
    for share;
    scope_item_ids := array(
      select item_row.id from app.context_items as item_row
      where item_row.company_id = request_row.company_id
        and item_row.received_at <= request_row.requested_at
        and (request_row.scope = 'company'
          or (request_row.scope = 'connection' and item_row.connection_id = request_row.connection_id)
          or (request_row.scope = 'item' and item_row.id = request_row.item_id)));
    delete from app.context_fact_quotes
    where company_id = request_row.company_id and item_id = any (scope_item_ids);
    get diagnostics removed_count = row_count;
    quote_total := quote_total + removed_count;
    delete from app.context_facts
    where company_id = request_row.company_id and item_id = any (scope_item_ids);

    select pg_catalog.array_agg(distinct version_row.id),
      pg_catalog.array_agg(distinct version_row.brain_id) filter (where version_row.withdrawn_at is null)
    into version_ids, brain_ids
    from app.context_brain_item_evidence as evidence_row
    join app.context_brain_items as brain_item_row on brain_item_row.id = evidence_row.item_id
    join app.context_brain_versions as version_row on version_row.id = brain_item_row.version_id
    where evidence_row.company_id = request_row.company_id
      and evidence_row.kind = 'context_segment'
      and evidence_row.context_item_id = any (scope_item_ids);
    if version_ids is not null then
      withdrawal := private.withdraw_context_brain_versions(version_ids);
      withdrawn_total := (withdrawal ->> 'withdrawnCount')::integer;
    end if;
    update app.context_brain_item_evidence
    set quote = null, quote_removed_at = now_at
    where company_id = request_row.company_id
      and context_item_id = any (scope_item_ids) and quote is not null;
    get diagnostics removed_count = row_count;
    quote_total := quote_total + removed_count;
    if brain_ids is not null then
      for brain_record in
        select brain_row.company_id, brain_row.role_id
        from app.context_brains as brain_row
        where brain_row.id = any (brain_ids)
        order by brain_row.id
      loop
        -- An archived Company or Role answers company_archived or role_archived: nothing to rebuild.
        perform private.queue_context_brain_build(
          brain_record.company_id, brain_record.role_id, 'item_removed', null, null, true,
          p_correlation_id);
      end loop;
    end if;

    update app.context_redactions
    set status = 'completed', completed_at = now_at, item_count = item_count + batch_total,
      quote_count = quote_count + quote_total, withdrawn_version_count = withdrawn_total
    where id = request_row.id;
    completed_total := completed_total + 1;
    -- This transaction now holds Brain locks. The next request locks its items first, and an item
    -- lock taken after a Brain lock would run against the publish door and the Member removal door,
    -- which take items before Brains. The next call starts in a new transaction.
    if version_ids is not null then
      more_exists := exists (
        select 1 from app.context_redactions as pending_row where pending_row.status = 'pending');
      exit;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('outcome', 'processed', 'completedCount', completed_total,
    'itemCount', item_total, 'purgedCount', purged_total, 'hasMore', more_exists);
end
$function$;
comment on function private.process_context_deletion_requests(integer, uuid) is
  'Worker door the redaction function calls to carry out pending deletion requests, oldest first, up to p_limit (1 to 100) items in all. Checks the shape (invalid_request). A request another session holds is skipped. For each request it locks the Company for share and then the items it covers that were received at or before the request, in id order, waiting for a lock (a deletion must finish): a complete item becomes redacted with its content and segment text cleared and the reason deletion_request, the facts and fact quotes read out of it are deleted and a queued or running extraction of it is cancelled as item_unavailable, an item still receiving is deleted with its parts, and an item a timed redaction already emptied loses the facts and quotes that redaction kept (it is not counted again as an item). A request whose items are not all done within the limit stays pending and the answer says hasMore. When none is left, for every scope, it deletes the facts and fact quotes that remain of the covered items, withdraws every Brain version whose evidence cites them (taking the Company''s open Roles for share and then the Brains), empties the quotes of that evidence with quote_removed_at, and queues a rebuild of each Brain that lost a version through private.queue_context_brain_build (an archived Company or Role is not rebuilt), because a build with no facts left would otherwise leave those versions live. The request becomes completed with its item, quote and version counts. A call that withdrew versions stops after that request, with hasMore set when another request is pending, because it holds Brain locks and the next request locks its items first; the next call runs in a new transaction. Items received after the request are not touched. Returns completedCount (requests finished), itemCount (items redacted or deleted), purgedCount (items of a timed redaction that lost their facts and quotes) and hasMore, never an identifier or text. Outcomes: processed, invalid_request. Worker only.';

-- The worker door that redacts items past their date.
create function private.redact_expired_context_items(p_limit integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  scan_maximum constant integer := 200;
  remaining integer := p_limit;
  dated_total integer := 0;
  cleared_total integer := 0;
  redacted_total integer := 0;
  scanned_total integer := 0;
  more_exists boolean := false;
  candidate record;
  locked_company_id uuid;
  clock timestamptz;
  changed_dated integer;
  changed_cleared integer;
  redact_ids uuid[];
  live_extraction_id uuid;
begin
  if p_limit is null or p_limit not between 1 and 100 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  -- Only Companies with something to do: an item whose date differs from the Company's clock, or a
  -- clock that has passed. Companies that are in step drop out, so every call makes progress.
  for candidate in
    select dated.company_id
    from (
      select company_row.id as company_id,
        private.context_retention_expires_at(company_row.id) as expires_at
      from app.companies as company_row
      where exists (
        select 1 from app.context_items as item_row
        where item_row.company_id = company_row.id and item_row.status = 'complete')) as dated
    where exists (
      select 1 from app.context_items as item_row
      where item_row.company_id = dated.company_id and item_row.status = 'complete'
        and (item_row.retention_expires_at is distinct from
            private.context_item_retention_expires_at(dated.expires_at, item_row.received_at)
          or private.context_item_retention_expires_at(dated.expires_at, item_row.received_at) <= now_at))
    order by dated.company_id
    limit scan_maximum
  loop
    if remaining <= 0 then
      more_exists := true;
      exit;
    end if;
    scanned_total := scanned_total + 1;
    -- A Role being created holds a key share on its Company until it commits, which this lock
    -- conflicts with, so no item is redacted while a Role may be opening. Skipped, not waited for.
    select company_row.id into locked_company_id
    from app.companies as company_row
    where company_row.id = candidate.company_id
    for update skip locked;
    if locked_company_id is null then
      more_exists := true;
      continue;
    end if;
    clock := private.context_retention_expires_at(candidate.company_id);

    with changing as (
      select item_row.id
      from app.context_items as item_row
      where item_row.company_id = candidate.company_id and item_row.status = 'complete'
        and item_row.retention_expires_at is distinct from
          private.context_item_retention_expires_at(clock, item_row.received_at)
      order by item_row.id
      for no key update skip locked),
    changed as (
      update app.context_items as item_row
      set retention_expires_at = private.context_item_retention_expires_at(clock, item_row.received_at)
      from changing
      where item_row.id = changing.id
      returning item_row.retention_expires_at as new_date)
    select
      (pg_catalog.count(*) filter (where changed.new_date is not null))::integer,
      (pg_catalog.count(*) filter (where changed.new_date is null))::integer
    into changed_dated, changed_cleared
    from changed;
    dated_total := dated_total + changed_dated;
    cleared_total := cleared_total + changed_cleared;
    if exists (
      select 1 from app.context_items as item_row
      where item_row.company_id = candidate.company_id and item_row.status = 'complete'
        and item_row.retention_expires_at is distinct from
          private.context_item_retention_expires_at(clock, item_row.received_at)) then
      more_exists := true;
    end if;

    if clock is not null and clock <= now_at then
      redact_ids := array(
        select item_row.id
        from app.context_items as item_row
        where item_row.company_id = candidate.company_id and item_row.status = 'complete'
          and private.context_item_retention_expires_at(clock, item_row.received_at) <= now_at
        order by item_row.id
        limit remaining
        for no key update skip locked);
      if pg_catalog.cardinality(redact_ids) > 0 then
        update app.context_items
        set status = 'redacted', content = null, redacted_at = now_at, redaction_reason = 'retention'
        where id = any (redact_ids);
        update app.context_item_segments set text = null where item_id = any (redact_ids);
        -- An extraction still open for an item ends with it, as when a Member removes the item. The
        -- facts and quotes of an extraction that finished stay.
        for live_extraction_id in
          select extraction_row.id from app.context_item_extractions as extraction_row
          where extraction_row.item_id = any (redact_ids)
            and extraction_row.status in ('queued', 'extracting')
          order by extraction_row.id
        loop
          perform private.end_context_item_extraction(live_extraction_id, 'cancelled', 'item_unavailable');
        end loop;
        insert into app.context_redactions (
          company_id, cause, scope, status, requested_at, completed_at, item_count, correlation_id)
        values (
          candidate.company_id, 'retention', 'company', 'completed', now_at, now_at,
          pg_catalog.cardinality(redact_ids), p_correlation_id);
        remaining := remaining - pg_catalog.cardinality(redact_ids);
        redacted_total := redacted_total + pg_catalog.cardinality(redact_ids);
      end if;
      if exists (
        select 1 from app.context_items as item_row
        where item_row.company_id = candidate.company_id and item_row.status = 'complete'
          and private.context_item_retention_expires_at(clock, item_row.received_at) <= now_at) then
        more_exists := true;
      end if;
    end if;
  end loop;
  if scanned_total >= scan_maximum then
    more_exists := true;
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'redacted', 'datedCount', dated_total,
    'clearedCount', cleared_total, 'redactedCount', redacted_total, 'hasMore', more_exists);
end
$function$;
comment on function private.redact_expired_context_items(integer, uuid) is
  'Worker door the redaction function calls to keep retention dates current and to redact text past its date, up to p_limit (1 to 100) items in all. Checks the shape (invalid_request). It looks at up to 200 Companies in id order that have a complete item whose date differs from private.context_item_retention_expires_at (the later of the Company''s day and 90 days after the item was received), or whose date has passed. Each Company is locked for update without waiting (a Company held by a Role being created or by another door is skipped and the answer says hasMore), the Company''s day is read again under the lock, the dates of its complete items are written (datedCount for a day, clearedCount for none) and up to the remaining limit of its complete items whose own date has passed and that no one else holds are redacted with the reason retention: content and segment text cleared, title, origin, kind, source group, dates, digest and segment positions kept, and one completed record with the item count written. Facts, fact quotes and Brain evidence quotes of finished extractions are untouched, an extraction still queued or running for a redacted item is cancelled as item_unavailable, and no event or audit row is written. A second call finds nothing to change. Returns counts and whether more work waits, never an identifier or text. Outcomes: redacted, invalid_request. Worker only.';

-- The worker door that deletes rows whose time has passed.
create function private.delete_expired_context_records(p_limit integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  receiving_ids uuid[];
  receiving_total integer;
  refusal_total integer;
  call_total integer;
  idempotency_total integer;
  authorization_total integer;
begin
  if p_limit is null or p_limit not between 1 and 1000 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  -- An item that did not finish arriving within 24 hours, with its parts. A holder of the row, such
  -- as the accept door finishing the item, is skipped.
  receiving_ids := array(
    select item_row.id
    from app.context_items as item_row
    where item_row.status = 'receiving' and item_row.receiving_expires_at <= now_at
    order by item_row.receiving_expires_at, item_row.id
    limit p_limit
    for update skip locked);
  delete from app.context_item_parts where item_id = any (receiving_ids);
  delete from app.context_items where id = any (receiving_ids);
  receiving_total := pg_catalog.cardinality(receiving_ids);

  delete from app.context_item_refusals
  where id = any (array(
    select refusal_row.id from app.context_item_refusals as refusal_row
    where refusal_row.occurred_at <= now_at - interval '90 days'
    order by refusal_row.occurred_at, refusal_row.id
    limit p_limit
    for update skip locked));
  get diagnostics refusal_total = row_count;

  delete from app.client_connection_calls
  where id = any (array(
    select call_row.id from app.client_connection_calls as call_row
    where call_row.occurred_at <= now_at - interval '90 days'
    order by call_row.occurred_at, call_row.id
    limit p_limit
    for update skip locked));
  get diagnostics call_total = row_count;

  delete from app.idempotency_records
  where id = any (array(
    select record_row.id from app.idempotency_records as record_row
    where record_row.scope = any (array[
        'context_item.submit', 'context_item.member_add', 'context_deletion.request'])
      and record_row.expires_at <= now_at
    order by record_row.expires_at, record_row.id
    limit p_limit
    for update skip locked));
  get diagnostics idempotency_total = row_count;

  delete from app.mcp_oauth_authorization_requests
  where id = any (array(
    select request_row.id from app.mcp_oauth_authorization_requests as request_row
    where request_row.consumed_at is null
      and request_row.expires_at <= now_at - interval '24 hours'
      and not exists (
        select 1 from app.mcp_oauth_grants as grant_row
        where grant_row.authorization_request_id = request_row.id)
    order by request_row.expires_at, request_row.id
    limit p_limit
    for update skip locked));
  get diagnostics authorization_total = row_count;

  return pg_catalog.jsonb_build_object('outcome', 'deleted', 'receivingItemCount', receiving_total,
    'refusalCount', refusal_total, 'callCount', call_total,
    'idempotencyRecordCount', idempotency_total, 'authorizationRequestCount', authorization_total,
    'hasMore', greatest(receiving_total, refusal_total, call_total, idempotency_total,
      authorization_total) >= p_limit);
end
$function$;
comment on function private.delete_expired_context_records(integer, uuid) is
  'Worker door the redaction function calls to delete what has outlived its purpose, up to p_limit (1 to 1000) rows of each kind, oldest first, skipping any row another session holds. Checks the shape (invalid_request). Deletes items still receiving 24 hours after their first part, with their parts; refusal rows and connector call-log rows older than 90 days; idempotency records of the context item, Member add and deletion request scopes past their expiry (a key can then be used again); and authorization requests that nobody consumed, 24 hours after they expired and when no grant names them. Returns the count of each kind and whether any kind hit the limit, never an identifier or text. Outcomes: deleted, invalid_request. Worker only.';

-- The Member removal door now names the reason and writes the record.
create or replace function private.remove_member_context_item(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_item_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  item_row app.context_items%rowtype;
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  live_extraction_id uuid;
  removed_quotes integer;
  evidence_quotes integer;
  version_ids uuid[];
  withdrawn_versions integer := 0;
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
  set status = 'redacted', content = null, redacted_at = now_at, redaction_reason = 'member_removal'
  where id = item_row.id;
  update app.context_item_segments set text = null where item_id = item_row.id;

  -- The facts and quotes read out of the text go with it, after any extraction still open for the item
  -- has ended: the item lock is held, so no window is recorded in between.
  for live_extraction_id in
    select extraction_row.id from app.context_item_extractions as extraction_row
    where extraction_row.item_id = item_row.id and extraction_row.status in ('queued', 'extracting')
    order by extraction_row.id
  loop
    perform private.end_context_item_extraction(live_extraction_id, 'cancelled', 'item_unavailable');
  end loop;
  delete from app.context_fact_quotes as quote_row where quote_row.item_id = item_row.id;
  get diagnostics removed_quotes = row_count;
  delete from app.context_facts as fact_row where fact_row.item_id = item_row.id;

  -- A Brain version that cites the item is withdrawn and its quotes of the item emptied, since a
  -- build left with no facts ends nothing_to_build and would leave the version live. The item lock is
  -- held before the Brains are locked, the order the publish door takes them in. The removal event
  -- below starts the rebuild, so nothing is queued here.
  select pg_catalog.array_agg(distinct version_row.id)
  into version_ids
  from app.context_brain_item_evidence as evidence_row
  join app.context_brain_items as brain_item_row on brain_item_row.id = evidence_row.item_id
  join app.context_brain_versions as version_row on version_row.id = brain_item_row.version_id
  where evidence_row.company_id = item_row.company_id
    and evidence_row.kind = 'context_segment'
    and evidence_row.context_item_id = item_row.id;
  if version_ids is not null then
    withdrawn_versions := (private.withdraw_context_brain_versions(version_ids) ->> 'withdrawnCount')::integer;
  end if;
  update app.context_brain_item_evidence
  set quote = null, quote_removed_at = now_at
  where company_id = item_row.company_id and context_item_id = item_row.id and quote is not null;
  get diagnostics evidence_quotes = row_count;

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
  insert into app.context_redactions (
    company_id, cause, scope, item_id, requested_by_member_id, status, requested_at, completed_at,
    item_count, quote_count, withdrawn_version_count, correlation_id)
  values (
    item_row.company_id, 'member_removal', 'item', item_row.id, p_actor_member_id, 'completed',
    now_at, now_at, 1, removed_quotes + evidence_quotes, withdrawn_versions, p_correlation_id);
  return pg_catalog.jsonb_build_object('outcome', 'removed', 'itemId', item_row.id,
    'outboxEventId', new_outbox_id);
end
$function$;
comment on function private.remove_member_context_item(uuid, uuid, uuid, uuid) is
  'Active-Member door that removes the text of a Member or imported item. Any active Member may remove any such item, on an archived Company or Role too. The item is locked for update. An unknown item, or one still receiving or refused, answers not_found; a connector item answers connector_item and is deleted through a client''s deletion request (private.request_context_deletion); an item already removed answers already_removed with its id. Otherwise the item becomes redacted with the reason member_removal: its content and every segment text are cleared, while the title, origin, kind, group, dates, digest and segment positions stay. The facts and quotes read out of the item are deleted, and a queued or running extraction of it is cancelled as item_unavailable, in the same transaction. Every Brain version that cites the item is withdrawn (its Brain pointing at the newest version that is left, or at none) and its quotes of the item are emptied, with the item locked before the Brains, the order the publish door takes them in. One ids-only removal event, which starts the rebuild of the Brain the item belonged to, one member audit row holding the Company, Role, kind and source group, and one completed redaction record with the number of fact quotes and evidence quotes removed and of versions withdrawn are written in the same transaction. A refusal writes nothing. Outcomes: removed, already_removed, connector_item, not_found, invalid_request, actor_forbidden. Web only.';

-- A redaction by the clock does not make a build due: the live version keeps the quotes it was built
-- from. A removal by a Member or a client's request still does.
create or replace function private.context_brain_build_due_reason(p_company_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  today constant date := pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date;
  cooldown constant interval := interval '60 minutes';
  failure_window constant interval := interval '24 hours';
  brain_row app.context_brains%rowtype;
  latest_row app.context_brain_builds%rowtype;
  settled_row app.context_brain_builds%rowtype;
  research_id uuid;
  recent_failed boolean;
begin
  select brain_candidate.* into brain_row
  from app.context_brains as brain_candidate
  where brain_candidate.company_id = p_company_id and brain_candidate.role_id is null;
  if brain_row.id is not null then
    if exists (
      select 1 from app.context_brain_builds as open_build
      where open_build.brain_id = brain_row.id and open_build.status in ('queued', 'composing')) then
      return null;
    end if;
    select build_candidate.* into latest_row
    from app.context_brain_builds as build_candidate
    where build_candidate.brain_id = brain_row.id
    order by build_candidate.created_at desc, build_candidate.id desc limit 1;
    if latest_row.status = 'failed' and (
      latest_row.completed_at > now_at - cooldown
      or (latest_row.error_code = 'spend_ceiling_reached'
        and pg_catalog.timezone('UTC', latest_row.completed_at)::date = today)) then
      return null;
    end if;
    select pg_catalog.count(*) = 3 and pg_catalog.bool_and(recent.status = 'failed')
    into recent_failed
    from (
      select build_candidate.status
      from app.context_brain_builds as build_candidate
      where build_candidate.brain_id = brain_row.id
      order by build_candidate.created_at desc, build_candidate.id desc limit 3) as recent;
    if recent_failed and latest_row.completed_at > now_at - failure_window then
      return null;
    end if;
    select build_candidate.* into settled_row
    from app.context_brain_builds as build_candidate
    where build_candidate.brain_id = brain_row.id
      and build_candidate.status in ('published', 'unchanged', 'nothing_to_build')
      and build_candidate.read_at is not null
    order by build_candidate.created_at desc, build_candidate.id desc limit 1;
  end if;

  select research_row.current_version_id into research_id
  from app.company_brains as research_row where research_row.company_id = p_company_id;
  if research_id is not null
    and (settled_row.id is null or settled_row.research_version_id is distinct from research_id) then
    return 'research_published';
  end if;
  if exists (
    select 1
    from app.context_item_extractions as extraction_row
    join app.context_items as item_row on item_row.id = extraction_row.item_id
    where extraction_row.company_id = p_company_id and extraction_row.status = 'extracted'
      and item_row.status = 'complete' and item_row.role_id is null
      and (settled_row.read_at is null or extraction_row.completed_at > settled_row.read_at)
      and exists (
        select 1 from app.context_facts as fact_row
        where fact_row.extraction_id = extraction_row.id and fact_row.scope = 'company')) then
    return 'extraction_finished';
  end if;
  if settled_row.id is not null and exists (
    select 1
    from app.context_brain_build_inputs as input_row
    join app.context_items as item_row on item_row.id = input_row.context_item_id
    where input_row.build_id = settled_row.id and item_row.status <> 'complete'
      and item_row.redaction_reason is distinct from 'retention') then
    return 'item_removed';
  end if;
  return null;
end
$function$;
comment on function private.context_brain_build_due_reason(uuid) is
  'Internal read, granted to no role. Why the Company Brain of a Company needs a build now, or null. Never while a build is queued or composing, while the latest build failed less than 60 minutes ago, failed as spend_ceiling_reached today (UTC), or while the latest three builds all failed and the newest did so within 24 hours. Otherwise, against the latest build that read and settled (published, unchanged or nothing_to_build): research_published when the current app''s Company Brain has a current version that build did not read (or no build read at all), extraction_finished when a Company-wide item has an extracted attempt with a Company fact completed after that build read, and item_removed when an item that build used is no longer complete and was not redacted by the retention clock.';

create or replace function private.role_context_brain_build_due_reason(p_role_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  today constant date := pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date;
  cooldown constant interval := interval '60 minutes';
  failure_window constant interval := interval '24 hours';
  brain_row app.context_brains%rowtype;
  latest_row app.context_brain_builds%rowtype;
  settled_row app.context_brain_builds%rowtype;
  recent_failed boolean;
begin
  select brain_candidate.* into brain_row
  from app.context_brains as brain_candidate
  where brain_candidate.role_id = p_role_id;
  if brain_row.id is not null then
    if exists (
      select 1 from app.context_brain_builds as open_build
      where open_build.brain_id = brain_row.id and open_build.status in ('queued', 'composing')) then
      return null;
    end if;
    select build_candidate.* into latest_row
    from app.context_brain_builds as build_candidate
    where build_candidate.brain_id = brain_row.id
    order by build_candidate.created_at desc, build_candidate.id desc limit 1;
    if latest_row.status = 'failed' and (
      latest_row.completed_at > now_at - cooldown
      or (latest_row.error_code = 'spend_ceiling_reached'
        and pg_catalog.timezone('UTC', latest_row.completed_at)::date = today)) then
      return null;
    end if;
    select pg_catalog.count(*) = 3 and pg_catalog.bool_and(recent.status = 'failed')
    into recent_failed
    from (
      select build_candidate.status
      from app.context_brain_builds as build_candidate
      where build_candidate.brain_id = brain_row.id
      order by build_candidate.created_at desc, build_candidate.id desc limit 3) as recent;
    if recent_failed and latest_row.completed_at > now_at - failure_window then
      return null;
    end if;
    select build_candidate.* into settled_row
    from app.context_brain_builds as build_candidate
    where build_candidate.brain_id = brain_row.id
      and build_candidate.status in ('published', 'unchanged', 'nothing_to_build')
      and build_candidate.read_at is not null
    order by build_candidate.created_at desc, build_candidate.id desc limit 1;
  end if;

  if exists (
    select 1
    from app.context_item_extractions as extraction_row
    join app.context_items as item_row on item_row.id = extraction_row.item_id
    where extraction_row.status = 'extracted' and item_row.status = 'complete'
      and (item_row.role_id is null or item_row.role_id = p_role_id)
      and (settled_row.read_at is null or extraction_row.completed_at > settled_row.read_at)
      and exists (
        select 1 from app.context_facts as fact_row
        where fact_row.extraction_id = extraction_row.id and fact_row.scope = 'role'
          and fact_row.role_id = p_role_id)) then
    return 'extraction_finished';
  end if;
  if settled_row.id is not null and exists (
    select 1
    from app.context_brain_build_inputs as input_row
    join app.context_items as item_row on item_row.id = input_row.context_item_id
    where input_row.build_id = settled_row.id and item_row.status <> 'complete'
      and item_row.redaction_reason is distinct from 'retention') then
    return 'item_removed';
  end if;
  return null;
end
$function$;
comment on function private.role_context_brain_build_due_reason(uuid) is
  'Internal read, granted to no role. Why the Brain of a Role needs a build now, or null: the rule of private.context_brain_build_due_reason without the web research. Never while a build is queued or composing, while the latest build failed less than 60 minutes ago, failed as spend_ceiling_reached today (UTC), or while the latest three builds all failed and the newest did so within 24 hours. Otherwise, against the latest build that read and settled (published, unchanged or nothing_to_build): extraction_finished when an extracted attempt of a complete Company-wide or Role item holds a fact of this Role and completed after that build read (or no build read at all), and item_removed when an item that build used is no longer complete and was not redacted by the retention clock. The Company Brain publishing is not a reason: the selling points are background.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.guard_context_brain_item_evidence()',
    'private.context_retention_expires_at(uuid)',
    'private.context_item_retention_expires_at(timestamptz,timestamptz)',
    'private.context_item_has_leftovers(uuid)',
    'private.request_context_deletion(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)',
    'private.process_context_deletion_requests(integer,uuid)',
    'private.redact_expired_context_items(integer,uuid)',
    'private.delete_expired_context_records(integer,uuid)',
    'private.remove_member_context_item(uuid,uuid,uuid,uuid)',
    'private.context_brain_build_due_reason(uuid)',
    'private.role_context_brain_build_due_reason(uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.request_context_deletion(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid),
  private.remove_member_context_item(uuid, uuid, uuid, uuid)
to provena_web;
grant execute on function
  private.process_context_deletion_requests(integer, uuid),
  private.redact_expired_context_items(integer, uuid),
  private.delete_expired_context_records(integer, uuid)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.context_redactions') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.context_items'::pg_catalog.regclass
        and column_row.attname = 'redaction_reason' and not column_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.context_brain_item_evidence'::pg_catalog.regclass
        and column_row.attname = 'quote_removed_at' and not column_row.attisdropped)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conrelid = 'app.context_items'::pg_catalog.regclass
          and constraint_row.conname in (
            'context_items_redaction_reason_check', 'context_items_redaction_reason_pairing')) <> 2
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_brain_item_evidence'::pg_catalog.regclass
        and constraint_row.conname = 'context_brain_item_evidence_pairing_check'
        and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%quote_removed_at%')
    or not exists (
      select 1
      from pg_catalog.pg_trigger as trigger_row
      join pg_catalog.pg_proc as function_row on function_row.oid = trigger_row.tgfoid
      where trigger_row.tgrelid = 'app.context_brain_item_evidence'::pg_catalog.regclass
        and trigger_row.tgname = 'context_brain_item_evidence_immutable'
        and function_row.proname = 'guard_context_brain_item_evidence')
    or (select pg_catalog.count(*) from pg_catalog.pg_indexes as index_row
        where index_row.schemaname = 'app' and index_row.indexname in (
          'context_redactions_pending_key', 'context_redactions_pending_idx',
          'context_redactions_company_idx', 'client_connection_calls_occurred_idx',
          'context_item_refusals_occurred_idx', 'mcp_oauth_authorization_requests_unconsumed_idx')) <> 6
    or pg_catalog.to_regprocedure('private.guard_context_brain_item_evidence()') is null
    or pg_catalog.to_regprocedure('private.context_retention_expires_at(uuid)') is null
    or pg_catalog.to_regprocedure('private.context_item_retention_expires_at(timestamptz,timestamptz)') is null
    or pg_catalog.to_regprocedure('private.context_item_has_leftovers(uuid)') is null
    or pg_catalog.to_regprocedure('private.request_context_deletion(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.process_context_deletion_requests(integer,uuid)') is null
    or pg_catalog.to_regprocedure('private.redact_expired_context_items(integer,uuid)') is null
    or pg_catalog.to_regprocedure('private.delete_expired_context_records(integer,uuid)') is null
    or pg_catalog.to_regprocedure('private.remove_member_context_item(uuid,uuid,uuid,uuid)') is null then
    raise exception 'context retention objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130020445', '20261127081500', null);

reset search_path;
reset role;

commit;
