begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Older reply workers bypass this shared admission; they must fail readiness.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260918040000','20260918040000',null);

-- All wrappers lock only their own operand before this shared row. No caller
-- takes a thread, Person or connection row lock after acquiring the budget.
create function private.lock_sending_email_endpoint_budget(p_connection_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare budget_id uuid;
begin
  if not exists(select 1 from app.provider_connections c
    where c.id=p_connection_id and c.provider='instantly'
      and c.scope_type='global' and c.scope_key='global' and c.revoked_at is null)
  then raise exception using errcode='22023',message='History admission scope is invalid.'; end if;
  insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
  values(p_connection_id,'sending_email_endpoint_budget_v1','{"schemaVersion":1,"admittedAt":[]}'::jsonb)
  on conflict(provider_connection_id,resource_type) do nothing;
  select id into budget_id from app.integration_sync_cursors
  where provider_connection_id=p_connection_id and resource_type='sending_email_endpoint_budget_v1' for update;
  if not exists(select 1 from app.provider_connections c
    where c.id=p_connection_id and c.provider='instantly'
      and c.scope_type='global' and c.scope_key='global' and c.revoked_at is null)
  then raise exception using errcode='22023',message='History admission scope is invalid.'; end if;
  return budget_id;
end
$function$;

-- Separate from page cursors and the existing two-key admission ledger. A
-- malformed persisted cooldown is never interpreted as no cooldown.
create function private.sending_email_endpoint_cooldown(p_connection_id uuid)
returns timestamptz language plpgsql volatile security definer set search_path = '' as $function$
declare state jsonb; retry_value timestamptz;
begin
  select cursor_json into state from app.integration_sync_cursors
  where provider_connection_id=p_connection_id and resource_type='sending_email_endpoint_cooldown_v1';
  if not found then return null; end if;
  if state is null or pg_catalog.jsonb_typeof(state)<>'object'
    or state->'schemaVersion' is distinct from '1'::jsonb
    or (select count(*) from pg_catalog.jsonb_object_keys(state))<>2
    or pg_catalog.jsonb_typeof(state->'retryAt') is distinct from 'string'
    or state->>'retryAt' !~ '^[+]?[0-9]{4,6}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
  then raise exception using errcode='22023',message='History cooldown state is invalid.'; end if;
  retry_value:=private.parse_sending_history_retry_at(state->>'retryAt');
  if retry_value is null or not pg_catalog.isfinite(retry_value)
  then raise exception using errcode='22023',message='History cooldown state is invalid.'; end if;
  return retry_value;
end
$function$;

create function private.admit_sending_email_endpoint_read_internal(
  p_connection_id uuid,p_valid_until timestamptz)
returns table(outcome text,retry_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare
  budget_cursor app.integration_sync_cursors;
  now_value timestamptz;
  admitted_times timestamptz[];
  oldest_time timestamptz;
  cooldown_until timestamptz;
  budget_id uuid;
begin
  budget_id:=private.lock_sending_email_endpoint_budget(p_connection_id);
  now_value:=pg_catalog.clock_timestamp();
  if p_valid_until is null or not pg_catalog.isfinite(p_valid_until) or p_valid_until<=now_value then
    return query select 'unavailable'::text,null::timestamptz; return;
  end if;
  select * into budget_cursor from app.integration_sync_cursors where id=budget_id;
  if budget_cursor.cursor_json is null
    or pg_catalog.jsonb_typeof(budget_cursor.cursor_json)<>'object'
    or budget_cursor.cursor_json->'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(budget_cursor.cursor_json->'admittedAt') is distinct from 'array'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(budget_cursor.cursor_json))<>2
  then raise exception using errcode='22023',message='History admission state is invalid.'; end if;
  if pg_catalog.jsonb_array_length(budget_cursor.cursor_json->'admittedAt')>20
    or exists(select 1 from pg_catalog.jsonb_array_elements(budget_cursor.cursor_json->'admittedAt') entry
      where pg_catalog.jsonb_typeof(entry)<>'string'
        or (entry#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
        or private.parse_sending_history_retry_at(entry#>>'{}') is null
        or not pg_catalog.isfinite(private.parse_sending_history_retry_at(entry#>>'{}')))
  then raise exception using errcode='22023',message='History admission state is invalid.'; end if;

  -- A provider refusal can arrive after candidate discovery but before this
  -- dispatch admission. Honor every same-connection history cooldown again.
  if exists(select 1 from app.integration_sync_cursors cursor_row
    where cursor_row.provider_connection_id=p_connection_id
      and cursor_row.resource_type like 'sending_history_v1:%'
      and cursor_row.cursor_json->>'kind' in ('inbound','outbound','attribution')
      and cursor_row.cursor_json ? 'retryAt'
      and cursor_row.cursor_json->'retryAt'<>'null'::jsonb
      and (pg_catalog.jsonb_typeof(cursor_row.cursor_json->'retryAt')<>'string'
        or (cursor_row.cursor_json->>'retryAt') !~ '^[+]?[0-9]{4,6}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
        or private.parse_sending_history_retry_at(cursor_row.cursor_json->>'retryAt') is null
        or not pg_catalog.isfinite(private.parse_sending_history_retry_at(cursor_row.cursor_json->>'retryAt'))))
  then raise exception using errcode='22023',message='History cooldown state is invalid.'; end if;
  select pg_catalog.max(private.parse_sending_history_retry_at(cursor_row.cursor_json->>'retryAt'))
  into cooldown_until from app.integration_sync_cursors cursor_row
  where cursor_row.provider_connection_id=p_connection_id
    and cursor_row.resource_type like 'sending_history_v1:%'
    and cursor_row.cursor_json->>'kind' in ('inbound','outbound','attribution');
  cooldown_until:=greatest(cooldown_until,private.sending_email_endpoint_cooldown(p_connection_id));
  if cooldown_until>now_value then
    return query select 'deferred'::text,cooldown_until; return;
  end if;

  select coalesce(pg_catalog.array_agg(value order by value),array[]::timestamptz[]),pg_catalog.min(value)
  into admitted_times,oldest_time
  from (select private.parse_sending_history_retry_at(entry#>>'{}') value
    from pg_catalog.jsonb_array_elements(budget_cursor.cursor_json->'admittedAt') entry) times
  where value>now_value-interval '60 seconds';
  if pg_catalog.cardinality(admitted_times)>=20 then
    return query select 'deferred'::text,oldest_time+interval '60 seconds'; return;
  end if;
  update app.integration_sync_cursors
  set cursor_json=pg_catalog.jsonb_build_object('schemaVersion',1,
      'admittedAt',pg_catalog.to_jsonb(pg_catalog.array_append(admitted_times,now_value))),
      updated_at=now_value
  where id=budget_cursor.id;
  return query select 'admitted'::text,null::timestamptz;
end
$function$;

create or replace function private.admit_sending_history_email_read(p_cursor_id uuid,p_claim_token text)
returns table(outcome text,retry_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare page_cursor app.integration_sync_cursors; admitted record;
begin
  if p_cursor_id is null or p_claim_token is null
    or p_claim_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  then raise exception using errcode='22023',message='History admission input is invalid.'; end if;
  select * into page_cursor from app.integration_sync_cursors
  where id=p_cursor_id and lease_owner=p_claim_token for update;
  if not found or page_cursor.lease_expires_at<=pg_catalog.clock_timestamp() then
    return query select 'lease_lost'::text,null::timestamptz; return;
  end if;
  if page_cursor.cursor_json->>'kind' not in ('inbound','outbound','attribution')
    or page_cursor.cursor_json->>'kind' is null
    or page_cursor.resource_type is distinct from private.sending_history_resource_key(
      page_cursor.provider_connection_id,page_cursor.cursor_json->>'kind',
      page_cursor.cursor_json->>'providerCampaignId',page_cursor.cursor_json->>'mailboxEmail')
  then raise exception using errcode='22023',message='History admission scope is invalid.'; end if;
  select * into admitted from private.admit_sending_email_endpoint_read_internal(
    page_cursor.provider_connection_id,page_cursor.lease_expires_at);
  -- The internal deadline check occurs AFTER waiting on the shared budget row.
  return query select case when admitted.outcome='unavailable' then 'lease_lost'::text
    else admitted.outcome end,admitted.retry_at;
end
$function$;

create function private.admit_triage_reply_history_read(
  p_send_id uuid,p_mailbox_address text,p_thread_id text,p_deadline_at timestamptz)
returns table(outcome text,retry_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare send_row app.triage_reply_sends; now_value timestamptz;
begin
  if p_send_id is null or nullif(pg_catalog.btrim(p_mailbox_address),'') is null
    or nullif(pg_catalog.btrim(p_thread_id),'') is null
    or pg_catalog.char_length(p_thread_id)>200 or p_deadline_at is null
    or not pg_catalog.isfinite(p_deadline_at)
  then raise exception using errcode='22023',message='Triage history admission input is invalid.'; end if;
  select * into send_row from app.triage_reply_sends where id=p_send_id for update;
  if not found then return query select 'unavailable'::text,null::timestamptz; return; end if;
  if send_row.status<>'ambiguous' or send_row.ambiguous_at is null
    or send_row.ambiguous_at>pg_catalog.clock_timestamp()-interval '5 minutes'
    or p_deadline_at<=pg_catalog.clock_timestamp()
  then return query select 'unavailable'::text,null::timestamptz; return; end if;
  if not exists(
    select 1 from app.sending_inboxes i
    join app.messages m on m.id=send_row.reply_to_message_id
    join app.conversations c on c.id=m.conversation_id
    where i.id=send_row.sending_inbox_id
      and i.provider_connection_id=send_row.provider_connection_id
      and m.provider_connection_id=send_row.provider_connection_id
      and c.provider_connection_id=send_row.provider_connection_id
      and pg_catalog.lower(i.email::text)=p_mailbox_address
      and c.external_thread_id=p_thread_id)
  then return query select 'unavailable'::text,null::timestamptz; return; end if;
  perform private.lock_sending_email_endpoint_budget(send_row.provider_connection_id);
  now_value:=pg_catalog.clock_timestamp();
  -- The send row is held, but a conversation binding may have changed while
  -- the shared budget was locked. Read it again after that wait.
  if p_deadline_at<=now_value or not exists(
    select 1 from app.sending_inboxes i
    join app.messages m on m.id=send_row.reply_to_message_id
    join app.conversations c on c.id=m.conversation_id
    where i.id=send_row.sending_inbox_id
      and i.provider_connection_id=send_row.provider_connection_id
      and m.provider_connection_id=send_row.provider_connection_id
      and c.provider_connection_id=send_row.provider_connection_id
      and pg_catalog.lower(i.email::text)=p_mailbox_address
      and c.external_thread_id=p_thread_id)
  then return query select 'unavailable'::text,null::timestamptz; return; end if;
  return query select * from private.admit_sending_email_endpoint_read_internal(
    send_row.provider_connection_id,p_deadline_at);
end
$function$;

create function private.record_triage_reply_history_cooldown(p_send_id uuid,p_retry_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $function$
declare connection_id uuid; existing_retry timestamptz; next_retry timestamptz;
begin
  if p_send_id is null or p_retry_at is null or not pg_catalog.isfinite(p_retry_at)
  then raise exception using errcode='22023',message='Triage history cooldown input is invalid.'; end if;
  -- The frozen send identifies the connection even when another worker settled
  -- it after this request was admitted. A late provider429 must not be lost.
  select provider_connection_id into connection_id from app.triage_reply_sends where id=p_send_id;
  if not found then raise exception using errcode='22023',message='Triage history cooldown scope is invalid.'; end if;
  perform private.lock_sending_email_endpoint_budget(connection_id);
  existing_retry:=private.sending_email_endpoint_cooldown(connection_id);
  next_retry:=greatest(existing_retry,p_retry_at);
  insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
  values(connection_id,'sending_email_endpoint_cooldown_v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'retryAt',next_retry))
  on conflict(provider_connection_id,resource_type) do update
    set cursor_json=excluded.cursor_json,updated_at=pg_catalog.clock_timestamp();
end
$function$;

revoke all on function
  private.lock_sending_email_endpoint_budget(uuid),
  private.sending_email_endpoint_cooldown(uuid),
  private.admit_sending_email_endpoint_read_internal(uuid,timestamptz),
  private.admit_sending_history_email_read(uuid,text),
  private.admit_triage_reply_history_read(uuid,text,text,timestamptz),
  private.record_triage_reply_history_cooldown(uuid,timestamptz)
from public,anon,authenticated,provena_web,provena_worker,provena_backup;
grant execute on function
  private.admit_sending_history_email_read(uuid,text),
  private.admit_triage_reply_history_read(uuid,text,text,timestamptz),
  private.record_triage_reply_history_cooldown(uuid,timestamptz)
to provena_worker;
reset search_path;
reset role;
commit;
