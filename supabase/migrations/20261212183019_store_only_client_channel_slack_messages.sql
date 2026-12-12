begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- Slack delivers every message in every channel the bot is in, including the
-- internal interested-reply channel, whose alerts carry a candidate's name,
-- profile link and reply. Only a client channel's messages are ever captured,
-- so any other channel's are refused here rather than kept as a raw copy until
-- retention redacts it. A message without a channel is refused the same way.
create or replace function private.accept_slack_event(
  p_event_type text, p_external_event_id text, p_payload jsonb,
  p_payload_sha256 text, p_received_at timestamptz, p_correlation_id uuid)
returns table (outcome text, webhook_inbox_id uuid, outbox_event_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  connection_public_id uuid;
begin
  if p_event_type is null or p_event_type !~ '^[a-z][a-z0-9_]{0,63}(:[a-z][a-z0-9_]{0,63})?$'
    or p_external_event_id is null or p_external_event_id !~ '^[A-Za-z0-9._-]{1,64}$'
    or p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object'
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$'
    or p_received_at is null or p_correlation_id is null
  then
    raise exception using errcode = '22023',
      message = 'Slack event input is invalid.';
  end if;

  insert into app.provider_connections as connection_row (
    provider, scope_type, scope_key, company_id, display_name, status,
    credential_secret_ref, config_json, capabilities_json, connected_at,
    last_health_check_at, last_error_code, created_by_member_id
  )
  values (
    'slack', 'global', 'global', null, 'Slack',
    'disconnected'::app.connection_status, null, '{}'::jsonb, '{}'::jsonb,
    null, null, 'not_probed', null
  )
  on conflict (provider, scope_type, scope_key) do nothing;

  select connection_row.public_id into connection_public_id
  from app.provider_connections as connection_row
  where connection_row.provider = 'slack'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global'
    and connection_row.revoked_at is null;
  if connection_public_id is null then
    return query select 'connection_not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  if p_event_type ~ '^message(:|$)' and not exists (
    select 1
    from app.slack_channels as channel_row
    join app.slack_installations as installation_row
      on installation_row.id = channel_row.slack_installation_id
    join app.provider_connections as connection_row
      on connection_row.id = installation_row.provider_connection_id
    where connection_row.public_id = connection_public_id
      and channel_row.channel_id = p_payload #>> '{event,channel}')
  then
    return query select 'not_client_channel'::text, null::uuid, null::uuid;
    return;
  end if;

  return query select accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
  from private.accept_webhook_event(
    'slack', connection_public_id, p_event_type, p_payload, p_payload_sha256,
    'slack:event:' || p_external_event_id, p_received_at, p_received_at,
    p_correlation_id) as accepted;
end
$function$;

comment on function private.accept_slack_event(text, text, jsonb, text, timestamptz, uuid) is
  'Web: accepts one Slack callback into the webhook inbox against the global Slack connection, creating it disconnected before the first probe. Stores nothing for a message outside a client channel.';

do $check$
begin
  if not pg_catalog.has_function_privilege('provena_web',
      'private.accept_slack_event(text,text,jsonb,text,timestamptz,uuid)', 'EXECUTE')
  then
    raise exception 'the replaced Slack event intake lost its web grant';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261212183019', '20261130133859', null);

reset search_path;
reset role;

commit;
