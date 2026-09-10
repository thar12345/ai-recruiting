begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- SND-15's forward correction over M12. M12 is already merged and may not be
-- rewritten. The preceding 062000 position belongs to SND-07/PR #369.
-- These functions persist no provider effect and contact no provider.

-- Exact outbound provider rows that have been consumed by reconciliation.
-- This is separate from sending_observations: a provider row can have no
-- callback observation, or can be ambiguous across several observations, and
-- its full content still has to survive before the page cursor advances.
create table app.sending_outbound_evidence_acknowledgements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider_resource_id text not null,
  external_message_id text not null,
  provider_campaign_external_id text,
  mailbox_address text,
  recipient_address text,
  provider_step text,
  subject text,
  body_text text,
  body_unavailable boolean not null,
  occurred_at timestamptz not null,
  resource_created_at timestamptz not null,
  disposition text not null,
  observation_ids jsonb not null,
  reason_code text,
  evidence_sha256 text not null,
  acknowledged_at timestamptz not null,
  retention_expires_at timestamptz not null,
  content_redacted_at timestamptz,
  constraint sending_outbound_evidence_connection_fkey
    foreign key (provider_connection_id)
    references app.provider_connections(id) on delete restrict,
  constraint sending_outbound_evidence_resource_key
    unique (provider_connection_id, provider_resource_id),
  constraint sending_outbound_evidence_identity_check check ((
    provider_resource_id = pg_catalog.btrim(provider_resource_id)
      and pg_catalog.length(provider_resource_id) between 1 and 500
    and external_message_id = pg_catalog.btrim(external_message_id)
      and pg_catalog.length(external_message_id) between 1 and 500
    and (provider_campaign_external_id is null or (
      provider_campaign_external_id = pg_catalog.btrim(provider_campaign_external_id)
      and pg_catalog.length(provider_campaign_external_id) between 1 and 200))
    and (provider_step is null or (
      provider_step = pg_catalog.btrim(provider_step)
      and pg_catalog.length(provider_step) between 1 and 100))) is true),
  constraint sending_outbound_evidence_content_check check ((
    case when content_redacted_at is null then
      mailbox_address = private.normalize_email(mailbox_address)
        and pg_catalog.length(mailbox_address) between 3 and 320
        and recipient_address = private.normalize_email(recipient_address)
        and pg_catalog.length(recipient_address) between 3 and 320
        and subject is not null and pg_catalog.length(subject) <= 1000
        and body_text is not null and pg_catalog.length(body_text) <= 100000
      else mailbox_address is null and recipient_address is null
        and subject is null and body_text is null
        and content_redacted_at >= acknowledged_at
    end) is true),
  constraint sending_outbound_evidence_observations_check check ((
    pg_catalog.jsonb_typeof(observation_ids) = 'array'
      and pg_catalog.jsonb_array_length(observation_ids) <= 8) is true),
  constraint sending_outbound_evidence_disposition_check check ((
    case disposition
      when 'attributed' then pg_catalog.jsonb_array_length(observation_ids) = 1
        and reason_code is null
      when 'unresolved' then reason_code ~ '^[a-z][a-z0-9_]{0,119}$'
      else false
    end) is true),
  constraint sending_outbound_evidence_sha_check check (
    evidence_sha256 ~ '^[a-f0-9]{64}$'),
  constraint sending_outbound_evidence_retention_check check ((
    resource_created_at <= acknowledged_at
      and retention_expires_at = acknowledged_at + interval '90 days') is true)
);

create index sending_outbound_evidence_unresolved_idx
  on app.sending_outbound_evidence_acknowledgements (
    acknowledged_at, provider_connection_id, id)
  where disposition = 'unresolved';
create index sending_outbound_evidence_retention_idx
  on app.sending_outbound_evidence_acknowledgements (retention_expires_at, id)
  where content_redacted_at is null;

comment on table app.sending_outbound_evidence_acknowledgements is
  'Private personal-content evidence for one exact outbound provider resource. Runtime roles have no direct table privileges; the worker can only write or redact through security-definer functions, and backup has the sole direct SELECT path.';
comment on column app.sending_outbound_evidence_acknowledgements.mailbox_address is
  'Private personal address. Never returned by the acknowledgement function or emitted to logs/events; redacted after the bounded evidence window.';
comment on column app.sending_outbound_evidence_acknowledgements.recipient_address is
  'Private candidate address. Never returned by the acknowledgement function or emitted to logs/events; redacted after the bounded evidence window.';
comment on column app.sending_outbound_evidence_acknowledgements.body_text is
  'Private message content. SQL NULL is permitted only after content_redacted_at is set. Never returned by the acknowledgement function or emitted to logs/events; redacted after the bounded evidence window.';
comment on column app.sending_outbound_evidence_acknowledgements.body_unavailable is
  'Non-content evidence marker distinguishing a provider-omitted body from a real empty body; retained after private content redaction.';
comment on column app.sending_outbound_evidence_acknowledgements.retention_expires_at is
  'Ninety-day evidence-content boundary owned by private.redact_sending_outbound_evidence; identity and SHA-256 remain for replay after redaction.';
comment on column app.sending_outbound_evidence_acknowledgements.evidence_sha256 is
  'Immutable digest of the complete canonical provider row only. Disposition, reason and observation references remain separately comparable state so unresolved evidence can promote exactly once.';

alter table app.sending_outbound_evidence_acknowledgements enable row level security;
revoke all privileges on table app.sending_outbound_evidence_acknowledgements
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.sending_outbound_evidence_acknowledgements to provena_backup;
create policy sending_outbound_evidence_backup_select
  on app.sending_outbound_evidence_acknowledgements
  as permissive for select to provena_backup using (true);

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

create function private.sending_outbound_evidence_sha256(
  p_provider_resource_id text,
  p_external_message_id text,
  p_provider_campaign_external_id text,
  p_mailbox_address text,
  p_recipient_address text,
  p_provider_step text,
  p_subject text,
  p_body_text text,
  p_occurred_at timestamptz,
  p_resource_created_at timestamptz)
returns text
language sql immutable security definer set search_path = '' as $function$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'providerResourceId', p_provider_resource_id,
      'externalMessageId', p_external_message_id,
      'providerCampaignId', p_provider_campaign_external_id,
      'mailboxAddress', p_mailbox_address,
      'recipientAddress', p_recipient_address,
      'providerStep', p_provider_step,
      'subject', p_subject,
      'bodyText', p_body_text,
      'occurredAtEpoch', extract(epoch from p_occurred_at),
      'resourceCreatedAtEpoch', extract(epoch from p_resource_created_at))::text,
    'UTF8'), 'sha256'), 'hex');
$function$;

create function private.acknowledge_sending_outbound_evidence(
  p_provider_connection_id uuid,
  p_provider_resource_id text,
  p_external_message_id text,
  p_provider_campaign_external_id text,
  p_mailbox_address text,
  p_recipient_address text,
  p_provider_step text,
  p_subject text,
  p_body_text text,
  p_occurred_at timestamptz,
  p_resource_created_at timestamptz,
  p_disposition text,
  p_observation_ids uuid[],
  p_reason_code text,
  p_acknowledged_at timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  existing app.sending_outbound_evidence_acknowledgements;
  normalized_campaign text;
  normalized_mailbox text;
  normalized_recipient text;
  normalized_observation_ids uuid[];
  evidence_digest text;
  promote_unresolved boolean := false;
begin
  normalized_campaign := case when p_provider_campaign_external_id is null
    then null else pg_catalog.lower(pg_catalog.btrim(p_provider_campaign_external_id)) end;
  normalized_mailbox := private.normalize_email(p_mailbox_address);
  normalized_recipient := private.normalize_email(p_recipient_address);
  select coalesce(pg_catalog.array_agg(distinct item order by item), '{}'::uuid[])
    into normalized_observation_ids
  from pg_catalog.unnest(p_observation_ids) as item;

  if p_provider_connection_id is null
    or p_provider_resource_id is null
    or p_provider_resource_id <> pg_catalog.btrim(p_provider_resource_id)
    or pg_catalog.length(p_provider_resource_id) not between 1 and 500
    or p_external_message_id is null
    or p_external_message_id <> pg_catalog.btrim(p_external_message_id)
    or pg_catalog.length(p_external_message_id) not between 1 and 500
    or (p_provider_campaign_external_id is not null and (
      normalized_campaign = '' or pg_catalog.length(normalized_campaign) > 200))
    or normalized_mailbox is null
    or pg_catalog.length(normalized_mailbox) not between 3 and 320
    or normalized_recipient is null
    or pg_catalog.length(normalized_recipient) not between 3 and 320
    or (p_provider_step is not null and (
      p_provider_step <> pg_catalog.btrim(p_provider_step)
      or pg_catalog.length(p_provider_step) not between 1 and 100))
    or p_subject is null or pg_catalog.length(p_subject) > 1000
    or (p_body_text is not null and pg_catalog.length(p_body_text) > 100000)
    or p_occurred_at is null or p_resource_created_at is null
    or p_acknowledged_at is null
    or p_resource_created_at > p_acknowledged_at
    or p_observation_ids is null
    or pg_catalog.cardinality(p_observation_ids) > 8
    or pg_catalog.cardinality(p_observation_ids)
      <> pg_catalog.cardinality(normalized_observation_ids)
    or pg_catalog.array_position(p_observation_ids, null) is not null
    or p_disposition not in ('attributed', 'unresolved')
    or (p_disposition = 'attributed' and (
      pg_catalog.cardinality(normalized_observation_ids) <> 1
      or p_reason_code is not null
      or p_body_text is null
      or p_provider_campaign_external_id is null
      or p_provider_step is null))
    or (p_disposition = 'unresolved' and (
      p_reason_code is null or p_reason_code !~ '^[a-z][a-z0-9_]{0,119}$')) then
    raise exception using errcode = '22023',
      message = 'Sending outbound evidence acknowledgement input is invalid.';
  end if;

  evidence_digest := private.sending_outbound_evidence_sha256(
    p_provider_resource_id, p_external_message_id, normalized_campaign,
    normalized_mailbox, normalized_recipient, p_provider_step, p_subject,
    p_body_text, p_occurred_at, p_resource_created_at);

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending-outbound-evidence:' || p_provider_connection_id::text || ':' ||
      p_provider_resource_id, 0));

  select acknowledgement.* into existing
  from app.sending_outbound_evidence_acknowledgements as acknowledgement
  where acknowledgement.provider_connection_id = p_provider_connection_id
    and acknowledgement.provider_resource_id = p_provider_resource_id;
  if found then
    if existing.evidence_sha256 <> evidence_digest then
      return query select 'conflict'::text;
      return;
    end if;
    if existing.disposition = 'attributed' then
      return query select case when p_disposition = 'attributed'
          and existing.observation_ids = pg_catalog.to_jsonb(normalized_observation_ids)
          and existing.reason_code is null
        then 'already_acknowledged' else 'conflict' end;
      return;
    end if;
    if p_disposition = 'unresolved' then
      return query select case when
          existing.observation_ids = pg_catalog.to_jsonb(normalized_observation_ids)
          and existing.reason_code = p_reason_code
        then 'already_acknowledged' else 'conflict' end;
      return;
    end if;
    promote_unresolved := true;
  end if;

  if not exists (
    select 1 from app.provider_connections as connection
    where connection.id = p_provider_connection_id
      and connection.provider = 'instantly' and connection.revoked_at is null) then
    return query select 'failed'::text;
    return;
  end if;
  if (select pg_catalog.count(*) from app.sending_observations as observation
      where observation.id = any(normalized_observation_ids)
        and observation.provider_connection_id = p_provider_connection_id)
      <> pg_catalog.cardinality(normalized_observation_ids) then
    return query select 'failed'::text;
    return;
  end if;
  if p_disposition = 'attributed' and not exists (
    select 1
    from app.sending_observations as observation
    inner join app.message_delivery_events as delivery
      on delivery.sending_observation_id = observation.id
      and delivery.status = 'sent'
    inner join app.messages as message on message.id = delivery.message_id
    inner join app.sequence_step_executions as execution
      on execution.id = observation.sequence_step_execution_id
      and execution.message_id = message.id
      and execution.sequence_enrollment_id = observation.sequence_enrollment_id
      and execution.campaign_version_id = observation.campaign_version_id
      and execution.status = 'sent'
    inner join app.sequence_enrollments as enrollment
      on enrollment.id = execution.sequence_enrollment_id
      and enrollment.provider_connection_id = observation.provider_connection_id
      and enrollment.sending_inbox_id = message.sender_sending_inbox_id
    inner join app.campaign_memberships as membership
      on membership.id = enrollment.campaign_membership_id
      and membership.candidacy_id = enrollment.candidacy_id
      and membership.person_id = enrollment.person_id
      and membership.campaign_version_id = execution.campaign_version_id
    inner join app.sending_address_ownership as ownership
      on ownership.sequence_enrollment_id = enrollment.id
      and ownership.sending_inbox_id = enrollment.sending_inbox_id
      and ownership.normalized_email = normalized_recipient
    inner join app.provider_campaigns as provider_campaign
      on provider_campaign.id = ownership.provider_campaign_id
      and provider_campaign.campaign_id = membership.campaign_id
      and provider_campaign.role_id = membership.role_id
      and provider_campaign.company_id = enrollment.company_id
      and provider_campaign.sending_inbox_id = enrollment.sending_inbox_id
      and provider_campaign.provider_connection_id = observation.provider_connection_id
    inner join app.provider_object_mappings as campaign_mapping
      on campaign_mapping.id = provider_campaign.provider_mapping_id
      and campaign_mapping.provider_connection_id = observation.provider_connection_id
      and campaign_mapping.object_type = 'campaign'
      and campaign_mapping.internal_type = 'provider_campaign'
      and campaign_mapping.internal_id = provider_campaign.id
      and campaign_mapping.deleted_at is null
    inner join app.sending_inboxes as inbox
      on inbox.id = enrollment.sending_inbox_id
      and inbox.company_id = enrollment.company_id
    inner join app.send_release_batch_members as release_member
      on release_member.sequence_enrollment_id = enrollment.id
      and release_member.release_batch_id = enrollment.release_batch_id
      and release_member.sending_inbox_id = enrollment.sending_inbox_id
      and release_member.normalized_email = normalized_recipient
    inner join app.send_release_batches as release_batch
      on release_batch.id = release_member.release_batch_id
      and release_batch.provider_campaign_id = provider_campaign.id
      and release_batch.campaign_id = membership.campaign_id
      and release_batch.campaign_version_id = execution.campaign_version_id
      and release_batch.sending_inbox_id = enrollment.sending_inbox_id
    inner join app.provider_campaign_serializations as serialization
      on serialization.id = release_batch.serialization_id
      and serialization.provider_campaign_id = provider_campaign.id
      and serialization.source_version_id = execution.campaign_version_id
    cross join lateral pg_catalog.jsonb_array_elements(
      serialization.step_mapping_json) as step_mapping
    where observation.id = normalized_observation_ids[1]
      and observation.provider_connection_id = p_provider_connection_id
      and observation.campaign_version_id is not null
      and observation.sequence_step_execution_id is not null
      and observation.association_state = 'attributed'
      and observation.application_state = 'applied'
      and observation.kind = 'send'
      and observation.occurred_at = p_occurred_at
      and observation.observed_provider_campaign_external_id = normalized_campaign
      and observation.observed_mailbox_address = normalized_mailbox
      and observation.observed_lead_email = normalized_recipient
      and message.direction = 'outbound'
      and message.channel = 'email'
      and message.provider_connection_id = p_provider_connection_id
      and message.external_message_id = p_external_message_id
      and message.subject is not distinct from p_subject
      and message.body_text = p_body_text
      and message.occurred_at = p_occurred_at
      and message.sent_at = p_occurred_at
      and private.normalize_email(inbox.email::text) = normalized_mailbox
      and pg_catalog.lower(campaign_mapping.external_id) = normalized_campaign
      and step_mapping ?& array['body','providerStep','sourceStepId','sourcePosition','subject']
      and step_mapping ->> 'sourceStepId' = execution.campaign_step_id::text
      and step_mapping ->> 'sourcePosition' = (
        select step.position::text from app.campaign_steps as step
        where step.id = execution.campaign_step_id
          and step.campaign_version_id = execution.campaign_version_id)
      and step_mapping ->> 'providerStep' = p_provider_step
      and pg_catalog.replace(step_mapping ->> 'subject','{{firstName}}',
        coalesce(release_member.frozen_first_name,'')) = p_subject
      and pg_catalog.replace(step_mapping ->> 'body','{{firstName}}',
        pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
          coalesce(release_member.frozen_first_name,''),'&','&amp;'),'<','&lt;'),'>','&gt;'))
        = p_body_text) then
    return query select 'failed'::text;
    return;
  end if;

  if promote_unresolved then
    update app.sending_outbound_evidence_acknowledgements as acknowledgement
    set disposition = 'attributed',
        observation_ids = pg_catalog.to_jsonb(normalized_observation_ids),
        reason_code = null
    where acknowledgement.id = existing.id
      and acknowledgement.disposition = 'unresolved'
      and acknowledgement.evidence_sha256 = evidence_digest;
    if found then
      return query select 'acknowledged'::text;
    else
      return query select 'conflict'::text;
    end if;
    return;
  end if;

  insert into app.sending_outbound_evidence_acknowledgements(
    provider_connection_id, provider_resource_id, external_message_id,
    provider_campaign_external_id, mailbox_address, recipient_address,
    provider_step, subject, body_text, body_unavailable, occurred_at, resource_created_at,
    disposition, observation_ids, reason_code, evidence_sha256, acknowledged_at,
    retention_expires_at)
  values(p_provider_connection_id, p_provider_resource_id, p_external_message_id,
    normalized_campaign, normalized_mailbox, normalized_recipient,
    p_provider_step, p_subject, coalesce(p_body_text, ''), p_body_text is null,
    p_occurred_at, p_resource_created_at,
    p_disposition, pg_catalog.to_jsonb(normalized_observation_ids), p_reason_code,
    evidence_digest, p_acknowledged_at,
    p_acknowledged_at + interval '90 days');
  return query select 'acknowledged'::text;
end
$function$;

-- Resolve one bounded outbound page against provisional send observations. The
-- input and output are JSON only because one provider page is a heterogeneous
-- set; neither value is persisted or exposed outside the worker-only function.
create function private.list_relevant_provisional_sends(
  p_provider_connection_id uuid,
  p_evidence jsonb,
  p_max_candidates_per_evidence integer,
  p_max_attribution_candidates integer,
  p_occurrence_tolerance_ms bigint)
returns table (value jsonb)
language plpgsql stable security definer set search_path = '' as $function$
declare
  evidence_item jsonb;
  evidence_ordinal bigint;
  resource_id text;
  external_message_id text;
  campaign_external_id text;
  mailbox_address text;
  recipient_address text;
  provider_step_value text;
  subject_value text;
  body_text_value text;
  occurred_at_value timestamptz;
  resource_created_at_value timestamptz;
  evidence_digest text;
  matched_ids uuid[];
  matched_count integer;
  observation_row jsonb;
  attribution_candidates jsonb;
  attribution_count integer;
  consumed_row record;
begin
  if p_provider_connection_id is null
    or pg_catalog.jsonb_typeof(p_evidence) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_evidence) > 50
    or p_max_candidates_per_evidence is distinct from 8
    or p_max_attribution_candidates is distinct from 50
    or p_occurrence_tolerance_ms is distinct from 60000
    or not exists (
      select 1 from app.provider_connections as connection
      where connection.id = p_provider_connection_id
        and connection.provider = 'instantly' and connection.revoked_at is null)
  then
    raise exception using errcode = '22023',
      message = 'Provisional send lookup input is invalid.';
  end if;

  if (select pg_catalog.count(distinct item ->> 'providerResourceId')
      from pg_catalog.jsonb_array_elements(p_evidence) as item)
      <> pg_catalog.jsonb_array_length(p_evidence) then
    raise exception using errcode = '22023',
      message = 'Provisional send lookup input is invalid.';
  end if;

  for evidence_item, evidence_ordinal in
    select item, ordinal
    from pg_catalog.jsonb_array_elements(p_evidence) with ordinality as supplied(item, ordinal)
    order by ordinal
  loop
    if pg_catalog.jsonb_typeof(evidence_item) is distinct from 'object'
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(evidence_item)) <> 10
      or exists (select 1 from pg_catalog.jsonb_object_keys(evidence_item) as key
        where key not in ('providerResourceId','externalMessageId','providerCampaignId',
          'mailboxAddress','recipientAddress','providerStep','subject','bodyText',
          'occurredAt','createdAt'))
      or evidence_item ->> 'providerResourceId' is null
      or evidence_item ->> 'externalMessageId' is null
      or evidence_item ->> 'mailboxAddress' is null
      or evidence_item ->> 'recipientAddress' is null
      or not (evidence_item ? 'providerStep')
      or evidence_item ->> 'subject' is null
      or not (evidence_item ? 'bodyText')
      or evidence_item ->> 'occurredAt' is null then
      raise exception using errcode = '22023',
        message = 'Provisional send lookup input is invalid.';
    end if;

    resource_id := evidence_item ->> 'providerResourceId';
    external_message_id := evidence_item ->> 'externalMessageId';
    campaign_external_id := case when evidence_item ->> 'providerCampaignId' is null
      then null else pg_catalog.lower(pg_catalog.btrim(
        evidence_item ->> 'providerCampaignId')) end;
    mailbox_address := private.normalize_email(evidence_item ->> 'mailboxAddress');
    recipient_address := private.normalize_email(evidence_item ->> 'recipientAddress');
    provider_step_value := evidence_item ->> 'providerStep';
    subject_value := evidence_item ->> 'subject';
    body_text_value := evidence_item ->> 'bodyText';
    begin
      occurred_at_value := (evidence_item ->> 'occurredAt')::timestamptz;
      resource_created_at_value := (evidence_item ->> 'createdAt')::timestamptz;
    exception when others then
      raise exception using errcode = '22023',
        message = 'Provisional send lookup input is invalid.';
    end;
    if resource_id <> pg_catalog.btrim(resource_id)
      or pg_catalog.length(resource_id) not between 1 and 500
      or external_message_id <> pg_catalog.btrim(external_message_id)
      or pg_catalog.length(external_message_id) not between 1 and 500
      or (campaign_external_id is not null and (
        campaign_external_id = '' or pg_catalog.length(campaign_external_id) > 200))
      or mailbox_address is null or pg_catalog.length(mailbox_address) not between 3 and 320
      or recipient_address is null or pg_catalog.length(recipient_address) not between 3 and 320
      or (provider_step_value is not null and (
        provider_step_value <> pg_catalog.btrim(provider_step_value)
        or pg_catalog.length(provider_step_value) not between 1 and 100))
      or pg_catalog.length(subject_value) > 1000
      or (body_text_value is not null and pg_catalog.length(body_text_value) > 100000)
      or occurred_at_value is null or resource_created_at_value is null then
      raise exception using errcode = '22023',
        message = 'Provisional send lookup input is invalid.';
    end if;

    -- An attributed acknowledgement is the strongest replay proof. Unresolved
    -- acknowledgements intentionally remain eligible for later repair.
    evidence_digest := private.sending_outbound_evidence_sha256(
      resource_id, external_message_id, campaign_external_id, mailbox_address,
      recipient_address, provider_step_value, subject_value, body_text_value,
      occurred_at_value, resource_created_at_value);

    select acknowledgement.external_message_id,
      acknowledgement.evidence_sha256,
      acknowledgement.observation_ids ->> 0 as observation_id
      into consumed_row
    from app.sending_outbound_evidence_acknowledgements as acknowledgement
    where acknowledgement.provider_connection_id = p_provider_connection_id
      and acknowledgement.provider_resource_id = resource_id
      and acknowledgement.disposition = 'attributed';
    if found then
      if consumed_row.evidence_sha256 <> evidence_digest then
        return query select pg_catalog.jsonb_build_object(
          'state','evidence_conflict','providerResourceId',resource_id);
        continue;
      end if;
      return query select pg_catalog.jsonb_build_object(
        'state','already_consumed','providerResourceId',resource_id,
        'externalMessageId',consumed_row.external_message_id,
        'observationId',consumed_row.observation_id);
      continue;
    end if;

    if campaign_external_id is null then
      return query select pg_catalog.jsonb_build_object(
        'state','unobserved','providerResourceId',resource_id);
      continue;
    end if;

    -- Every join is part of the attribution scope. An address match cannot
    -- cross Role, campaign, mailbox, Company, connection or provider mapping.
    with scoped as (
      select observation.id, observation.occurred_at,
        observation.observed_mailbox_address,
        observation.observed_lead_email,
        observation.observed_provider_campaign_external_id,
        enrollment.id as enrollment_id,
        delivery.message_id,
        message.external_message_id as bound_external_message_id,
        member.frozen_first_name, batch.serialization_id
      from app.sending_observations as observation
      join app.sequence_enrollments as enrollment
        on enrollment.id = observation.sequence_enrollment_id
       and enrollment.provider_connection_id = observation.provider_connection_id
      join app.campaign_memberships as membership
        on membership.id = enrollment.campaign_membership_id
       and membership.candidacy_id = enrollment.candidacy_id
       and membership.person_id = enrollment.person_id
      join app.sending_address_ownership as ownership
        on ownership.sequence_enrollment_id = enrollment.id
       and ownership.sending_inbox_id = enrollment.sending_inbox_id
       and ownership.normalized_email = recipient_address
      join app.provider_campaigns as provider_campaign
        on provider_campaign.id = ownership.provider_campaign_id
       and provider_campaign.campaign_id = membership.campaign_id
       and provider_campaign.role_id = membership.role_id
       and provider_campaign.company_id = enrollment.company_id
       and provider_campaign.sending_inbox_id = enrollment.sending_inbox_id
       and provider_campaign.provider_connection_id = observation.provider_connection_id
      join app.provider_object_mappings as campaign_mapping
        on campaign_mapping.id = provider_campaign.provider_mapping_id
       and campaign_mapping.provider_connection_id = observation.provider_connection_id
       and campaign_mapping.object_type = 'campaign'
       and campaign_mapping.internal_type = 'provider_campaign'
       and campaign_mapping.internal_id = provider_campaign.id
       and campaign_mapping.deleted_at is null
      join app.sending_inboxes as inbox
        on inbox.id = enrollment.sending_inbox_id
       and inbox.company_id = enrollment.company_id
      join app.message_delivery_events as delivery
        on delivery.sending_observation_id = observation.id
       and delivery.status = 'sent'
      join app.messages as message
        on message.id = delivery.message_id
       and message.direction = 'outbound'
       and message.channel = 'email'
       and message.provider_connection_id = observation.provider_connection_id
       and message.sender_sending_inbox_id = enrollment.sending_inbox_id
       and message.person_id = enrollment.person_id
       and message.candidacy_id = enrollment.candidacy_id
      join app.send_release_batch_members as member
        on member.sequence_enrollment_id = enrollment.id
       and member.release_batch_id = enrollment.release_batch_id
       and member.sending_inbox_id = enrollment.sending_inbox_id
       and member.normalized_email = recipient_address
       and member.frozen_first_name is not null
      join app.send_release_batches as batch
        on batch.id = member.release_batch_id
       and batch.provider_campaign_id = provider_campaign.id
       and batch.campaign_id = membership.campaign_id
       and batch.campaign_version_id = enrollment.campaign_version_id
       and batch.sending_inbox_id = enrollment.sending_inbox_id
      where observation.provider_connection_id = p_provider_connection_id
        and observation.kind = 'send'
        and observation.association_state = 'attributed'
        and observation.application_state = 'applied'
        and observation.observed_provider_campaign_external_id = campaign_external_id
        and observation.observed_mailbox_address = mailbox_address
        and observation.observed_lead_email = recipient_address
        and private.normalize_email(inbox.email::text) = mailbox_address
        and pg_catalog.lower(campaign_mapping.external_id) = campaign_external_id
        and observation.occurred_at between
          occurred_at_value - p_occurrence_tolerance_ms * interval '1 millisecond'
          and occurred_at_value + p_occurrence_tolerance_ms * interval '1 millisecond'
      order by observation.occurred_at, observation.id
      limit p_max_candidates_per_evidence + 1
    )
    select pg_catalog.count(*)::integer,
      coalesce(pg_catalog.array_agg(id order by occurred_at,id),'{}'::uuid[]),
      (pg_catalog.jsonb_agg(pg_catalog.to_jsonb(scoped)
        order by occurred_at,id) -> 0)
      into matched_count, matched_ids, observation_row
    from scoped;

    if matched_count = 0 then
      return query select pg_catalog.jsonb_build_object(
        'state','unobserved','providerResourceId',resource_id);
      continue;
    end if;
    if matched_count > p_max_candidates_per_evidence then
      return query select pg_catalog.jsonb_build_object(
        'state','overflow','providerResourceId',resource_id,
        'matchedCountAtLeast',matched_count);
      continue;
    end if;
    if matched_count > 1 then
      return query select pg_catalog.jsonb_build_object(
        'state','ambiguous','providerResourceId',resource_id,
        'observationIds',pg_catalog.to_jsonb(matched_ids));
      continue;
    end if;

    with candidates as (
      select execution.id, execution.campaign_version_id,
        execution.scheduled_for, mapping
      from app.sequence_step_executions as execution
      join app.provider_campaign_serializations as serialization
        on serialization.id = (observation_row ->> 'serialization_id')::uuid
       and serialization.source_version_id = execution.campaign_version_id
      cross join lateral pg_catalog.jsonb_array_elements(serialization.step_mapping_json)
        as mapping
      where execution.sequence_enrollment_id = (observation_row ->> 'enrollment_id')::uuid
        and mapping ?& array['body','providerStep','sourceStepId','sourcePosition','subject']
        and mapping ->> 'sourceStepId' = execution.campaign_step_id::text
        and mapping ->> 'sourcePosition' = (
          select step.position::text from app.campaign_steps as step
          where step.id = execution.campaign_step_id
            and step.campaign_version_id = execution.campaign_version_id)
        and pg_catalog.length(mapping ->> 'body') <= 100000
        and pg_catalog.length(mapping ->> 'subject') <= 1000
        and pg_catalog.length(mapping ->> 'providerStep') between 1 and 100
      order by execution.scheduled_for, execution.id
      limit p_max_attribution_candidates + 1
    )
    select pg_catalog.count(*)::integer,
      coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'bodyText', pg_catalog.replace(mapping ->> 'body','{{firstName}}',
          pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
            coalesce(observation_row ->> 'frozen_first_name',''),'&','&amp;'),'<','&lt;'),'>','&gt;')),
        'campaignVersionId', campaign_version_id,
        'messageId', observation_row ->> 'message_id',
        'providerStep', mapping ->> 'providerStep',
        'sequenceStepExecutionId', id,
        'subject', pg_catalog.replace(mapping ->> 'subject','{{firstName}}',
          coalesce(observation_row ->> 'frozen_first_name','')))
        order by scheduled_for, id),'[]'::jsonb)
      into attribution_count, attribution_candidates
    from candidates;

    if attribution_count > p_max_attribution_candidates then
      return query select pg_catalog.jsonb_build_object(
        'state','overflow','providerResourceId',resource_id,
        'matchedCountAtLeast',attribution_count);
      continue;
    end if;
    return query select pg_catalog.jsonb_build_object(
      'state','candidate','providerResourceId',resource_id,'observation',
      pg_catalog.jsonb_build_object(
        'attributionCandidates',attribution_candidates,
        'boundExternalMessageId',observation_row -> 'bound_external_message_id',
        'mailboxAddress',observation_row -> 'observed_mailbox_address',
        'observationId',observation_row -> 'id',
        'occurredAt',observation_row -> 'occurred_at',
        'providerCampaignId',observation_row -> 'observed_provider_campaign_external_id',
        'recipientAddress',observation_row -> 'observed_lead_email'));
  end loop;
end
$function$;

create function private.redact_sending_outbound_evidence(
  p_limit integer,
  p_now timestamptz)
returns integer
language plpgsql security definer set search_path = '' as $function$
declare redacted_count integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 or p_now is null then
    raise exception using errcode = '22023',
      message = 'Sending outbound evidence redaction input is invalid.';
  end if;
  with due as (
    select acknowledgement.id
    from app.sending_outbound_evidence_acknowledgements as acknowledgement
    where acknowledgement.content_redacted_at is null
      and acknowledgement.retention_expires_at <= p_now
    order by acknowledgement.retention_expires_at, acknowledgement.id
    limit p_limit
    for update skip locked
  )
  update app.sending_outbound_evidence_acknowledgements as acknowledgement
  set mailbox_address = null, recipient_address = null,
      subject = null, body_text = null, content_redacted_at = p_now
  from due where acknowledgement.id = due.id;
  get diagnostics redacted_count = row_count;
  return redacted_count;
end
$function$;

revoke all privileges on function private.sending_history_resource_key(uuid,text,text,text) from public, anon, authenticated, provena_web, provena_worker;
revoke all privileges on function private.parse_sending_history_retry_at(text) from public, anon, authenticated, provena_web, provena_worker;
revoke all privileges on function private.sending_outbound_evidence_sha256(text,text,text,text,text,text,text,text,timestamptz,timestamptz) from public, anon, authenticated, provena_web, provena_worker;
revoke all privileges on function private.list_sending_history_resources(text[],integer,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.load_sending_webhook_subscription(uuid) from public, anon, authenticated, provena_web;
revoke all privileges on function private.adopt_sending_webhook_subscription(uuid,text,text,text,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.refresh_sending_webhook_lifecycle(uuid,text,text,text,text,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.merge_sending_webhook_delivery_lag(uuid,text,text,text,boolean,integer,timestamptz,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz) from public, anon, authenticated, provena_web;
revoke all privileges on function private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint) from public, anon, authenticated, provena_web;
revoke all privileges on function private.redact_sending_outbound_evidence(integer,timestamptz) from public, anon, authenticated, provena_web;
grant execute on function private.list_sending_history_resources(text[],integer,timestamptz) to provena_worker;
grant execute on function private.load_sending_webhook_subscription(uuid) to provena_worker;
grant execute on function private.adopt_sending_webhook_subscription(uuid,text,text,text,timestamptz) to provena_worker;
grant execute on function private.refresh_sending_webhook_lifecycle(uuid,text,text,text,text,timestamptz) to provena_worker;
grant execute on function private.merge_sending_webhook_delivery_lag(uuid,text,text,text,boolean,integer,timestamptz,timestamptz) to provena_worker;
grant execute on function private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz) to provena_worker;
grant execute on function private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint) to provena_worker;
grant execute on function private.redact_sending_outbound_evidence(integer,timestamptz) to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908063000','20260908022000',null);

reset search_path;
reset role;
commit;
