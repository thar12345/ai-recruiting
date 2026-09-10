begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- SND-15's forward correction over M12. M12 is already merged and may not be
-- rewritten. The preceding 062000 position belongs to SND-07/PR #369.
-- These functions persist no provider effect and contact no provider.

create function private.sending_history_resource_key(
  p_provider_connection_id uuid,
  p_kind text,
  p_provider_campaign_id text,
  p_mailbox_address text)
returns text
language sql immutable security definer set search_path = '' as $function$
  select 'sending_history_v1:' || p_kind || ':' || pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(p_provider_connection_id::text, 'UTF8')
        || pg_catalog.decode('00', 'hex')
        || pg_catalog.convert_to(p_kind, 'UTF8')
        || pg_catalog.decode('00', 'hex')
        || pg_catalog.convert_to(p_provider_campaign_id, 'UTF8')
        || pg_catalog.decode('00', 'hex')
        || pg_catalog.convert_to(private.normalize_email(p_mailbox_address), 'UTF8'),
      'sha256'),
    'hex');
$function$;

-- Cursor state survives runtime releases. A malformed legacy retry value must
-- not turn candidate discovery into an exception; callers distinguish this
-- null from an intentional JSON null before deciding to suppress work.
create function private.parse_sending_history_retry_at(p_value text)
returns timestamptz
language plpgsql immutable security definer set search_path = '' as $function$
begin
  return p_value::timestamptz;
exception when others then
  return null;
end
$function$;

create function private.list_sending_history_resources(
  p_kinds text[],
  p_limit integer,
  p_now timestamptz)
returns table (
  kind text,
  mailbox_email text,
  provider_campaign_id text,
  provider_connection_id uuid,
  resource_inception_at timestamptz)
language plpgsql stable security definer set search_path = '' as $function$
begin
  if p_kinds is null or pg_catalog.cardinality(p_kinds) < 1
    or exists (select 1 from pg_catalog.unnest(p_kinds) as requested(kind)
      where requested.kind not in ('attribution', 'inbound', 'outbound'))
    or pg_catalog.cardinality(p_kinds) <> (
      select pg_catalog.count(distinct requested.kind)
      from pg_catalog.unnest(p_kinds) as requested(kind))
    or p_limit is null or p_limit < 1 or p_limit > 150
    or p_now is null then
    raise exception using errcode = '22023',
      message = 'Sending history resource input is invalid.';
  end if;

  return query
  select requested.kind,
    private.normalize_email(inbox.email::text), pg_catalog.lower(mapping.external_id),
    campaign.provider_connection_id,
    least(campaign.created_at, mapping.first_seen_at, inbox.created_at)
  from app.provider_campaigns as campaign
  inner join app.provider_connections as connection
    on connection.id = campaign.provider_connection_id
  inner join app.provider_object_mappings as mapping
    on mapping.id = campaign.provider_mapping_id
    and mapping.provider_connection_id = campaign.provider_connection_id
    and mapping.object_type = 'campaign'
    and mapping.internal_type = 'provider_campaign'
    and mapping.internal_id = campaign.id
    and mapping.deleted_at is null
  inner join app.sending_inboxes as inbox on inbox.id = campaign.sending_inbox_id
  cross join lateral pg_catalog.unnest(p_kinds) as requested(kind)
  left join app.integration_sync_cursors as cursor_row
    on cursor_row.provider_connection_id = campaign.provider_connection_id
    and cursor_row.resource_type = private.sending_history_resource_key(
      campaign.provider_connection_id, requested.kind, pg_catalog.lower(mapping.external_id),
      inbox.email::text)
  where connection.provider = 'instantly'
    and connection.revoked_at is null
    and campaign.retired_at is null
    and inbox.retired_at is null
    and mapping.external_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    and (cursor_row.lease_expires_at is null or cursor_row.lease_expires_at <= p_now)
    and not exists (
      select 1
      from app.integration_sync_cursors as cooldown
      where cooldown.provider_connection_id = campaign.provider_connection_id
        and cooldown.resource_type like 'sending_history_v1:%'
        and cooldown.cursor_json ->> 'kind' in ('attribution', 'inbound', 'outbound')
        and cooldown.cursor_json ? 'retryAt'
        and cooldown.cursor_json -> 'retryAt' <> 'null'::jsonb
        and (pg_catalog.jsonb_typeof(cooldown.cursor_json -> 'retryAt') <> 'string'
          or private.parse_sending_history_retry_at(
            cooldown.cursor_json ->> 'retryAt') is null
          or private.parse_sending_history_retry_at(
            cooldown.cursor_json ->> 'retryAt') > p_now))
  order by cursor_row.last_started_at asc nulls first,
    cursor_row.last_succeeded_at asc nulls first,
    campaign.created_at, campaign.id, inbox.id, requested.kind
  limit p_limit;
end
$function$;

create function private.load_sending_webhook_subscription(
  p_provider_connection_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare
  webhook jsonb;
begin
  select connection.config_json -> 'webhook' into webhook
  from app.provider_connections as connection
  where connection.id = p_provider_connection_id
    and connection.provider = 'instantly'
    and connection.revoked_at is null;

  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if webhook is null then
    return pg_catalog.jsonb_build_object('outcome', 'missing');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'subscription',
    pg_catalog.jsonb_build_object(
      'schemaVersion', webhook -> 'schemaVersion',
      'providerWebhookId', webhook -> 'id',
      'targetUrl', webhook -> 'url',
      'eventType', webhook -> 'eventType',
      'lifecycle', webhook -> 'lifecycle'));
end
$function$;

create function private.adopt_sending_webhook_subscription(
  p_provider_connection_id uuid,
  p_provider_webhook_id text,
  p_target_url text,
  p_lifecycle text,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  connection_row app.provider_connections;
  candidate jsonb;
  existing jsonb;
begin
  if p_provider_webhook_id is null or pg_catalog.btrim(p_provider_webhook_id) = ''
    or pg_catalog.length(p_provider_webhook_id) > 200
    or p_target_url is null or pg_catalog.length(p_target_url) > 2048
    or p_target_url !~ '^https://[^[:space:]]+$'
    or p_lifecycle not in ('active', 'disabled', 'unknown')
    or p_now is null then
    raise exception using errcode = '22023',
      message = 'Sending webhook subscription input is invalid.';
  end if;

  select * into connection_row from app.provider_connections as connection
  where connection.id = p_provider_connection_id
    and connection.provider = 'instantly' and connection.revoked_at is null
  for update;
  if not found then return query select 'not_found'::text; return; end if;

  existing := connection_row.config_json -> 'webhook';
  candidate := pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'id', p_provider_webhook_id, 'url', p_target_url,
    'eventType', 'all_events', 'lifecycle', p_lifecycle,
    'createdAt', p_now, 'health', '{}'::jsonb);
  if existing is not null then
    return query select case when
      existing ->> 'id' = p_provider_webhook_id
      and existing ->> 'url' = p_target_url
      and existing ->> 'eventType' = 'all_events'
      and existing ->> 'schemaVersion' = '1'
      then 'adopted' else 'conflict' end;
    return;
  end if;

  update app.provider_connections as connection
  set config_json = pg_catalog.jsonb_set(connection.config_json, '{webhook}', candidate, true),
      updated_at = p_now
  where connection.id = connection_row.id;
  return query select 'adopted'::text;
end
$function$;

create function private.refresh_sending_webhook_lifecycle(
  p_provider_connection_id uuid,
  p_expected_provider_webhook_id text,
  p_expected_target_url text,
  p_expected_lifecycle text,
  p_lifecycle text,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare updated_count integer;
begin
  if p_expected_lifecycle not in ('active', 'disabled', 'unknown')
    or p_lifecycle not in ('active', 'disabled', 'unknown') or p_now is null then
    raise exception using errcode = '22023', message = 'Sending webhook lifecycle input is invalid.';
  end if;
  update app.provider_connections as connection
  set config_json = pg_catalog.jsonb_set(connection.config_json,
        '{webhook,lifecycle}', pg_catalog.to_jsonb(p_lifecycle), false),
      updated_at = p_now
  where connection.id = p_provider_connection_id
    and connection.provider = 'instantly' and connection.revoked_at is null
    and connection.config_json #>> '{webhook,id}' = p_expected_provider_webhook_id
    and connection.config_json #>> '{webhook,url}' = p_expected_target_url
    and connection.config_json #>> '{webhook,eventType}' = 'all_events'
    and connection.config_json #>> '{webhook,schemaVersion}' = '1'
    and connection.config_json #>> '{webhook,lifecycle}' = p_expected_lifecycle;
  get diagnostics updated_count = row_count;
  return query select case when updated_count = 1 then 'refreshed' else 'conflict' end;
end
$function$;

create function private.merge_sending_webhook_delivery_lag(
  p_provider_connection_id uuid,
  p_expected_provider_webhook_id text,
  p_expected_target_url text,
  p_expected_lifecycle text,
  p_lagging boolean,
  p_delivery_count integer,
  p_oldest_unresolved_failure_at timestamptz,
  p_checked_at timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare updated_count integer;
begin
  if p_expected_lifecycle not in ('active', 'disabled', 'unknown')
    or p_lagging is null or p_delivery_count is null
    or p_delivery_count < 0 or p_delivery_count > 100000
    or (p_delivery_count = 0 and p_oldest_unresolved_failure_at is not null)
    or (p_oldest_unresolved_failure_at is not null
      and p_oldest_unresolved_failure_at > p_checked_at)
    or p_checked_at is null then
    raise exception using errcode = '22023', message = 'Sending webhook lag input is invalid.';
  end if;
  update app.provider_connections as connection
  set config_json = pg_catalog.jsonb_set(
        pg_catalog.jsonb_set(
          pg_catalog.jsonb_set(
            pg_catalog.jsonb_set(connection.config_json,
              '{webhook,health,lagging}', pg_catalog.to_jsonb(p_lagging), true),
            '{webhook,health,deliveryCount}',
            pg_catalog.to_jsonb(p_delivery_count), true),
          '{webhook,health,oldestUnresolvedFailureAt}',
          coalesce(pg_catalog.to_jsonb(p_oldest_unresolved_failure_at),
            'null'::jsonb), true),
        '{webhook,health,checkedAt}', pg_catalog.to_jsonb(p_checked_at), true),
      updated_at = greatest(connection.updated_at, p_checked_at)
  where connection.id = p_provider_connection_id
    and connection.provider = 'instantly' and connection.revoked_at is null
    and connection.config_json #>> '{webhook,id}' = p_expected_provider_webhook_id
    and connection.config_json #>> '{webhook,url}' = p_expected_target_url
    and connection.config_json #>> '{webhook,eventType}' = 'all_events'
    and connection.config_json #>> '{webhook,schemaVersion}' = '1'
    and connection.config_json #>> '{webhook,lifecycle}' = p_expected_lifecycle
    and (connection.config_json #>> '{webhook,health,checkedAt}' is null
      or (connection.config_json #>> '{webhook,health,checkedAt}')::timestamptz
        <= p_checked_at);
  get diagnostics updated_count = row_count;
  return query select case when updated_count = 1 then 'merged' else 'conflict' end;
end
$function$;

revoke all privileges on function private.sending_history_resource_key(uuid,text,text,text) from public, anon, authenticated, provena_web, provena_worker;
revoke all privileges on function private.parse_sending_history_retry_at(text) from public, anon, authenticated, provena_web, provena_worker;
revoke all privileges on function private.list_sending_history_resources(text[],integer,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.load_sending_webhook_subscription(uuid) from public, anon, authenticated, provena_web;
revoke all privileges on function private.adopt_sending_webhook_subscription(uuid,text,text,text,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.refresh_sending_webhook_lifecycle(uuid,text,text,text,text,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.merge_sending_webhook_delivery_lag(uuid,text,text,text,boolean,integer,timestamptz,timestamptz) from public, anon, authenticated, provena_web;
grant execute on function private.list_sending_history_resources(text[],integer,timestamptz) to provena_worker;
grant execute on function private.load_sending_webhook_subscription(uuid) to provena_worker;
grant execute on function private.adopt_sending_webhook_subscription(uuid,text,text,text,timestamptz) to provena_worker;
grant execute on function private.refresh_sending_webhook_lifecycle(uuid,text,text,text,text,timestamptz) to provena_worker;
grant execute on function private.merge_sending_webhook_delivery_lag(uuid,text,text,text,boolean,integer,timestamptz,timestamptz) to provena_worker;

insert into private.schema_revisions(revision,minimum_runtime_revision,minimum_web_runtime_revision)
values('20260908063000','20260908022000',null);

commit;
