begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260916140000','20260916140000',null);

-- The three history consumers share the configured global Instantly connection.
-- Store the rolling admission window separately from their scan cursors. This
-- resource is never produced by list_sending_history_resources and does not use
-- the sending_history_v1 prefix consumed by discovery/cooldown projection.
-- A reservation is spent even if the subsequent process crashes before HTTP.
create function private.admit_sending_history_email_read(
  p_cursor_id uuid, p_claim_token text)
returns table(outcome text, retry_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare
  page_cursor app.integration_sync_cursors;
  budget_cursor app.integration_sync_cursors;
  now_value timestamptz;
  admitted_times timestamptz[];
  oldest_time timestamptz;
  cooldown_until timestamptz;
begin
  if p_cursor_id is null or p_claim_token is null
    or p_claim_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  then raise exception using errcode='22023',message='History admission input is invalid.'; end if;

  select * into page_cursor from app.integration_sync_cursors
  where id=p_cursor_id and lease_owner=p_claim_token for update;
  now_value:=pg_catalog.clock_timestamp();
  if not found or page_cursor.lease_expires_at<=now_value then
    return query select 'lease_lost'::text,null::timestamptz; return;
  end if;
  if page_cursor.cursor_json->>'kind' not in ('inbound','outbound','attribution')
    or page_cursor.cursor_json->>'kind' is null
    or page_cursor.resource_type is distinct from private.sending_history_resource_key(
      page_cursor.provider_connection_id,page_cursor.cursor_json->>'kind',
      page_cursor.cursor_json->>'providerCampaignId',page_cursor.cursor_json->>'mailboxEmail')
    or not exists(select 1 from app.provider_connections connection
      where connection.id=page_cursor.provider_connection_id and connection.provider='instantly'
        and connection.scope_type='global' and connection.scope_key='global'
        and connection.revoked_at is null)
  then raise exception using errcode='22023',message='History admission scope is invalid.'; end if;

  insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
  values(page_cursor.provider_connection_id,'sending_email_endpoint_budget_v1',
    '{"schemaVersion":1,"admittedAt":[]}'::jsonb)
  on conflict(provider_connection_id,resource_type) do nothing;
  select * into budget_cursor from app.integration_sync_cursors
  where provider_connection_id=page_cursor.provider_connection_id
    and resource_type='sending_email_endpoint_budget_v1' for update;
  -- Re-read the clock after any contended lock wait, never transaction start.
  now_value:=pg_catalog.clock_timestamp();
  if page_cursor.lease_expires_at<=now_value then
    return query select 'lease_lost'::text,null::timestamptz; return;
  end if;
  if not exists(select 1 from app.provider_connections connection
    where connection.id=page_cursor.provider_connection_id and connection.provider='instantly'
      and connection.scope_type='global' and connection.scope_key='global'
      and connection.revoked_at is null)
  then raise exception using errcode='22023',message='History admission scope is invalid.'; end if;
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
    where cursor_row.provider_connection_id=page_cursor.provider_connection_id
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
  where cursor_row.provider_connection_id=page_cursor.provider_connection_id
    and cursor_row.resource_type like 'sending_history_v1:%'
    and cursor_row.cursor_json->>'kind' in ('inbound','outbound','attribution');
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

revoke all on function private.admit_sending_history_email_read(uuid,text)
from public,anon,authenticated,provena_web,provena_worker;
grant execute on function private.admit_sending_history_email_read(uuid,text) to provena_worker;

reset search_path;
reset role;
commit;
