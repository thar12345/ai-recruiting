begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.sending_mail_is_in_scope(
  p_provider_connection_id uuid, p_mailbox_address text,
  p_lead_email text, p_sender_address text, p_occurred_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from app.sending_inboxes as inbox
    join app.provider_connections as connection on connection.id = inbox.provider_connection_id
      and connection.provider = 'instantly'
    where inbox.provider_connection_id = p_provider_connection_id
      and private.normalize_email(inbox.email::text) = private.normalize_email(p_mailbox_address)
      and p_occurred_at is not null and pg_catalog.isfinite(p_occurred_at)
      and (inbox.origin = 'provisioned' or (inbox.origin = 'client_connected' and exists (
        select 1 from private.reply_ownership_candidates(
          p_provider_connection_id, p_mailbox_address, p_lead_email, p_sender_address) as candidate
        join app.sending_address_ownership as ownership
          on ownership.sequence_enrollment_id = candidate.sequence_enrollment_id
          and ownership.sending_inbox_id = inbox.id
          and ownership.company_id = inbox.company_id
        join app.sequence_enrollments as enrollment
          on enrollment.id = ownership.sequence_enrollment_id
          and enrollment.provider_connection_id = p_provider_connection_id
          and enrollment.sending_inbox_id = inbox.id
        where ownership.claimed_at <= p_occurred_at
          and (enrollment.enrolled_at is null or enrollment.enrolled_at <= p_occurred_at)
      )))
  );
$function$;
comment on function private.sending_mail_is_in_scope(uuid,text,text,text,timestamptz) is
  'Privacy admission: a known provider mailbox is required. Client mailbox mail additionally requires immutable recipient ownership predating the message; neither campaign hints nor current assignment grant access. Historical disconnected owners remain eligible for late outreach replies.';
revoke all on function private.sending_mail_is_in_scope(uuid,text,text,text,timestamptz)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;

create function private.instantly_webhook_is_in_scope(p_provider_connection_id uuid, p_payload jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $function$
declare
  occurred_at timestamptz;
begin
  if pg_catalog.jsonb_typeof(p_payload -> 'timestamp') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_payload -> 'email_account') is distinct from 'string' then
    return false;
  end if;
  begin
    occurred_at := (p_payload ->> 'timestamp')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    return false;
  end;
  return private.sending_mail_is_in_scope(p_provider_connection_id,
    p_payload ->> 'email_account', p_payload ->> 'lead_email',
    p_payload ->> 'email', occurred_at);
end
$function$;
comment on function private.instantly_webhook_is_in_scope(uuid,jsonb) is
  'Read only privacy admission for legacy webhook callers before any provider payload, dedupe key or outbox row is retained.';
revoke all on function private.instantly_webhook_is_in_scope(uuid,jsonb)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;

create function private.sanitize_instantly_control_payload(p_provider_connection_id uuid, p_event_type text, p_payload jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  mailbox_address text;
begin
  if p_event_type not in ('lead_not_interested','campaign_completed_for_lead_without_reply')
    or p_payload ->> 'event_type' is distinct from p_event_type
    or private.normalize_email(p_payload ->> 'email_account') is not null
    or pg_catalog.jsonb_typeof(p_payload -> 'campaign_id') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_payload -> 'lead_email') is distinct from 'string'
    or private.normalize_email(p_payload ->> 'lead_email') is null
    or pg_catalog.length(p_payload ->> 'lead_email') > 320
    or private.normalize_email(p_payload ->> 'lead_email') !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    return p_payload;
  end if;
  select pg_catalog.min(inbox.email::text) into mailbox_address
  from app.provider_object_mappings as mapping
  join app.provider_campaigns as campaign on campaign.id=mapping.internal_id
    and campaign.provider_mapping_id=mapping.id
    and campaign.provider_connection_id=p_provider_connection_id
  join app.sending_inboxes as inbox on inbox.id=campaign.sending_inbox_id
    and inbox.provider_connection_id=p_provider_connection_id
    and inbox.company_id=campaign.company_id
  where mapping.provider_connection_id=p_provider_connection_id
    and mapping.object_type='campaign' and mapping.internal_type='provider_campaign'
    and mapping.external_id=p_payload ->> 'campaign_id'
  having pg_catalog.count(*)=1 and pg_catalog.bool_and(inbox.origin='provisioned');
  if mailbox_address is null then return p_payload; end if;
  -- These negative-effect control events have no message content. Retain only
  -- their normalized identity and control operands, never arbitrary provider fields.
  return pg_catalog.jsonb_build_object('event_type',p_event_type,
    'timestamp',p_payload ->> 'timestamp',
    'workspace',case when pg_catalog.jsonb_typeof(p_payload -> 'workspace')='string'
      and pg_catalog.length(p_payload ->> 'workspace') between 1 and 200
      then p_payload ->> 'workspace' end,
    'campaign_id',p_payload ->> 'campaign_id','lead_email',private.normalize_email(p_payload ->> 'lead_email'),
    'email_account',mailbox_address,
    'provena_enrollment_id',case when p_payload ->> 'provena_enrollment_id' ~
      '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
      then p_payload ->> 'provena_enrollment_id' end,
    'step',case when pg_catalog.jsonb_typeof(p_payload -> 'step')='number'
      and p_payload ->> 'step' ~ '^[0-9]{1,5}$'
      and (p_payload ->> 'step')::integer <= 10000 then (p_payload ->> 'step')::integer end);
end
$function$;
comment on function private.sanitize_instantly_control_payload(uuid,text,jsonb) is
  'Retains mailbox-less stop and lead-completion controls only through an exact known provisioned campaign, stripping all message content and unknown fields. Client mailbox controls cannot infer privacy scope from campaign hints.';
revoke all on function private.sanitize_instantly_control_payload(uuid,text,jsonb)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;

do $patch$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.accept_webhook_event(text,uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)'::pg_catalog.regprocedure);
  anchor text := $anchor$  -- Only a JSON string can latch connection identity.$anchor$;
begin
  if pg_catalog.strpos(definition, anchor) = 0 then
    raise exception 'Webhook privacy admission anchor differs';
  end if;
  execute pg_catalog.replace(definition, anchor, $guard$  if p_provider = 'instantly' then
    p_payload := private.sanitize_instantly_control_payload(connection_row.id, p_event_type, p_payload);
  end if;
  if p_provider = 'instantly'
    and not private.instantly_webhook_is_in_scope(connection_row.id, p_payload) then
    return query select 'ignored'::text, null::uuid, null::uuid;
    return;
  end if;

$guard$ || anchor);
end
$patch$;

create function private.accept_instantly_webhook(
  p_connection_public_id uuid, p_event_type text, p_payload jsonb,
  p_payload_sha256 text, p_dedupe_key text, p_authenticated_at timestamptz,
  p_received_at timestamptz, p_correlation_id uuid, p_mailbox_address text,
  p_lead_email text, p_sender_address text, p_occurred_at timestamptz)
returns table (outcome text, webhook_inbox_id uuid, outbox_event_id uuid)
language plpgsql security definer set search_path = '' as $function$
begin
  -- A trusted normalized envelope must still describe the payload being saved.
  if private.normalize_email(p_mailbox_address) is distinct from private.normalize_email(p_payload ->> 'email_account')
    or private.normalize_email(p_lead_email) is distinct from private.normalize_email(p_payload ->> 'lead_email')
    or private.normalize_email(p_sender_address) is distinct from private.normalize_email(p_payload ->> 'email')
    or p_occurred_at is null then
    return query select 'ignored'::text, null::uuid, null::uuid;
    return;
  end if;
  return query select accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
  from private.accept_webhook_event('instantly', p_connection_public_id,
    p_event_type, p_payload, p_payload_sha256, p_dedupe_key,
    p_authenticated_at, p_received_at, p_correlation_id) as accepted;
end
$function$;
comment on function private.accept_instantly_webhook(uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid,text,text,text,timestamptz) is
  'Accept authenticated Instantly deliveries only after mailbox and historical recipient privacy admission. Ignored deliveries retain no payload, dedupe row or outbox event.';
revoke all on function private.accept_instantly_webhook(uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid,text,text,text,timestamptz)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;
grant execute on function private.accept_instantly_webhook(uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid,text,text,text,timestamptz)
  to provena_worker;

-- A worker cannot bypass webhook admission through a history/observation door.
-- The guard precedes even the content digest and duplicate lookup.
do $patch$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.record_sending_observation(uuid,text,text,uuid,text,text,timestamptz,timestamptz,text,uuid,text,uuid,integer,text,text,text,uuid,text,text,text,boolean,text,text,boolean)'::pg_catalog.regprocedure);
  anchor text := $anchor$  normalized_observed_campaign_id := nullif($anchor$;
begin
  if pg_catalog.strpos(definition, anchor) = 0 then
    raise exception 'Observation privacy admission anchor differs';
  end if;
  execute pg_catalog.replace(definition, anchor, $guard$  if not private.sending_mail_is_in_scope(p_provider_connection_id,
      p_observed_mailbox_address, p_observed_lead_email,
      p_reply_sender_address, p_occurred_at)
    and not (p_kind not in ('reply', 'unattributed_inbound')
      and p_observed_mailbox_address is null
      and exists (select 1 from app.sequence_enrollments as scoped_enrollment
        join app.sending_inboxes as scoped_inbox on scoped_inbox.id=scoped_enrollment.sending_inbox_id
          and scoped_inbox.provider_connection_id=p_provider_connection_id
          and scoped_inbox.company_id=scoped_enrollment.company_id and scoped_inbox.origin='provisioned'
        where scoped_enrollment.id=p_sequence_enrollment_id
          and scoped_enrollment.provider_connection_id=p_provider_connection_id)) then
    return query select 'ignored'::text, null::uuid, null::text;
    return;
  end if;

$guard$ || anchor);
end
$patch$;

do $patch$
declare
  target text;
  definition text;
  anchor_position integer;
  guard text := $guard$  if not private.sending_mail_is_in_scope(p_provider_connection_id,
    p_mailbox_address, p_lead_email, null, p_occurred_at) then
    return query select 'ignored'::text;
    return;
  end if;
$guard$;
begin
  foreach target in array array[
    'private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)',
    'private.recover_outbound_history_send_pre_triage(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)']
  loop
    definition := pg_catalog.pg_get_functiondef(target::pg_catalog.regprocedure);
    anchor_position := pg_catalog.strpos(definition,E'\nbegin\n');
    if anchor_position=0 then raise exception 'Outbound history privacy anchor differs'; end if;
    execute pg_catalog.substr(definition,1,anchor_position+6) || guard
      || pg_catalog.substr(definition,anchor_position+7);
  end loop;
end
$patch$;

-- Legacy observations cannot be used to smuggle private content through a
-- lower-level reply writer after the admission policy changes.
do $patch$
declare
  target record;
  definition text;
  anchor_position integer;
  guard text;
begin
  for target in select * from (values
    ('private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)',
      'p_reply_sender_address', 'null::uuid, null::text, null::uuid, 0::integer, 0::integer'),
    ('private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)',
      'p_sender_address', 'null::uuid, null::text, null::uuid, null::uuid'),
    ('private.record_ownerless_reply(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)',
      'p_sender_address', 'null::uuid, null::text, null::uuid, null::uuid'),
    ('private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)',
      'p_reply_sender_address', 'null::uuid')
  ) as targets(signature,sender_argument,empty_result)
  loop
    definition := pg_catalog.pg_get_functiondef(target.signature::pg_catalog.regprocedure);
    anchor_position := pg_catalog.strpos(definition, E'\nbegin\n');
    if anchor_position = 0 then raise exception 'Reply privacy writer anchor differs'; end if;
    guard := E'  if exists (select 1 from app.sending_observations as privacy_observation\n'
      || E'    where privacy_observation.id = p_observation_id\n'
      || E'      and privacy_observation.kind in (''reply'', ''unattributed_inbound'')\n'
      || E'      and not private.sending_mail_is_in_scope(privacy_observation.provider_connection_id,\n'
      || E'        privacy_observation.observed_mailbox_address, privacy_observation.observed_lead_email,\n'
      || '        ' || target.sender_argument || E', privacy_observation.occurred_at)) then\n'
      || '    return query select ''observation_mismatch''::text, ' || target.empty_result || E';\n    return;\n  end if;\n';
    execute pg_catalog.substr(definition,1,anchor_position+6) || guard
      || pg_catalog.substr(definition,anchor_position+7);
  end loop;
end
$patch$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261117030958', '20261117030958', null);
reset search_path;
reset role;
commit;
