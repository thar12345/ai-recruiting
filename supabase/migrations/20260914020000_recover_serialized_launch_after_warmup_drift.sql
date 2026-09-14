begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The original SND-06 migration used SET LOCAL ROLE without its own BEGIN.
-- Supabase applies that file transactionally, but the isolated backup-recovery
-- harness intentionally replays parsed statements one by one. Normalize the
-- owner so both supported migration executors replace the same function.
alter function private.load_sending_launch_event(uuid, uuid)
  owner to provena_migrator;

set role provena_migrator;
set search_path = '';

-- A provider campaign create that may already have committed must remain
-- reconcilable after a later mailbox observation changes mutable warm-up
-- readiness.  This does not admit a new create: without a matching durable
-- ambiguous provider-effect row the ordinary readiness gate still applies, and a
-- perform-mode claim still passes through the immediate fenced recheck.
create or replace function private.load_sending_launch_event(
  p_transition_id uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  t app.provider_campaign_transitions%rowtype;
  p app.provider_campaigns%rowtype;
  o app.outbox_events%rowtype;
  s app.provider_campaign_serializations%rowtype;
  c app.campaigns%rowtype;
  r app.roles%rowtype;
  co app.companies%rowtype;
  i app.sending_inboxes%rowtype;
  policy_row app.sending_policy%rowtype;
  ordinal_value bigint;
  enqueue_result record;
  mapping_external text;
  steps jsonb;
  day_value date;
  from_value text;
  to_value text;
  source_value jsonb;
  recoverable_ambiguous_effect boolean;
  effect_key text;
begin
  if p_transition_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;

  select * into t
  from app.provider_campaign_transitions
  where id = p_transition_id
  for update;

  if t.id is null or t.kind not in ('launch', 'join') or t.outbox_event_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'missing');
  end if;

  select * into o from app.outbox_events where id = t.outbox_event_id;
  if o.id is null
    or o.event_type <> 'provena/provider-campaign.launch.requested.v1'
    or o.correlation_id is distinct from p_correlation_id
    or o.payload_json ->> 'recordId' is distinct from t.id::text
    or o.payload_json ->> 'correlationId' is distinct from p_correlation_id::text then
    return pg_catalog.jsonb_build_object('outcome', 'missing');
  end if;

  if t.state = 'done' then
    return pg_catalog.jsonb_build_object('outcome', 'prepared');
  end if;
  if t.state in ('failed', 'superseded') then
    return pg_catalog.jsonb_build_object(
      'outcome', 'blocked', 'reason', 'lifecycle_unavailable'
    );
  end if;

  select * into p
  from app.provider_campaigns
  where id = t.provider_campaign_id
  for no key update;
  select * into s
  from app.provider_campaign_serializations
  where transition_id = t.id;
  select * into c from app.campaigns where id = t.campaign_id;
  select * into r from app.roles where id = t.role_id;
  select * into co from app.companies where id = t.company_id;
  select * into i from app.sending_inboxes where id = p.sending_inbox_id;
  select * into policy_row from app.sending_policy where id;

  if p.retired_at is not null
    or c.status <> 'launched'
    or r.status = 'archived'
    or co.status <> 'active'
    or i.retired_at is not null
    or i.halted_at is not null then
    return pg_catalog.jsonb_build_object(
      'outcome', 'blocked', 'reason', 'lifecycle_unavailable'
    );
  end if;

  effect_key := 'v1|instantly_campaign_create|' || t.id::text;
  select (
    s.id is not null
    and s.transition_id = t.id
    and s.provider_campaign_id = p.id
    and s.campaign_id = t.campaign_id
    and s.source_version_id = (t.inputs_json ->> 'campaignVersionId')::uuid
    and s.desired_generation = t.desired_generation
    and s.prepared_request_hash is not null
    and s.pinned_source_json is not null
    and exists(
    select 1
    from app.provider_campaign_control_requests as control_row
    join app.idempotency_records as effect_row
      on effect_row.scope = 'provider_effect:instantly'
      and effect_row.idempotency_key = effect_key
      and effect_row.request_hash = effect_key
      and effect_row.status = 'processing'
      and effect_row.response_json ->> 'state' = 'ambiguous'
      and effect_row.claim_token is not null
      and effect_row.claim_generation is not null
    where control_row.id = t.outbox_event_id
      and control_row.provider_campaign_id = p.id
      and control_row.subject_kind = 'provider_campaign_transition'
      and control_row.subject_id = t.id
      and control_row.operation = 'create'
      and control_row.request_hash = t.request_hash
      and control_row.desired_generation = t.desired_generation
      and control_row.state in ('queued', 'claimed')
    )
  ) into recoverable_ambiguous_effect;

  if p.provider_mapping_id is null
    and not recoverable_ambiguous_effect
    and (
      not i.warmup_enabled
      or i.warmup_status in ('paused', 'failed', 'retired')
      or not private.inbox_warmup_is_ready(
        i.warmup_started_at,
        i.warmup_health_score,
        policy_row.minimum_warmup_hours,
        policy_row.minimum_health_score,
        pg_catalog.clock_timestamp()
      )
    ) then
    return pg_catalog.jsonb_build_object('outcome', 'blocked', 'reason', 'held');
  end if;

  select external_id into mapping_external
  from app.provider_object_mappings
  where id = p.provider_mapping_id;

  select control_ordinal into ordinal_value
  from app.provider_campaign_control_requests
  where id = t.outbox_event_id
    and provider_campaign_id = p.id
    and subject_kind = 'provider_campaign_transition'
    and subject_id = t.id
    and operation = 'create'
    and request_hash = t.request_hash
    and desired_generation = t.desired_generation;

  if ordinal_value is null then
    select * into enqueue_result
    from private.enqueue_provider_campaign_control(
      t.outbox_event_id,
      p.id,
      'provider_campaign_transition',
      t.id,
      'create',
      t.request_hash,
      t.desired_generation
    );
    if enqueue_result.outcome not in ('enqueued', 'replayed') then
      return pg_catalog.jsonb_build_object('outcome', 'unavailable');
    end if;
    ordinal_value := enqueue_result.control_ordinal;
  end if;

  if recoverable_ambiguous_effect then
    source_value := s.pinned_source_json;
  elsif s.id is not null then
    if s.pinned_source_json is null then
      return pg_catalog.jsonb_build_object('outcome', 'unavailable');
    end if;
    source_value := s.pinned_source_json;
  else
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', step_row.id,
        'position', step_row.position,
        'dayOffset', step_row.day_offset,
        'subject', step_row.subject_template,
        'body', step_row.body_template
      ) order by step_row.position
    ) into steps
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = (t.inputs_json ->> 'campaignVersionId')::uuid;

    day_value := (pg_catalog.clock_timestamp() at time zone policy_row.send_time_zone)::date;
    from_value := pg_catalog.lpad((policy_row.window_start_minute / 60)::text, 2, '0')
      || ':' || pg_catalog.lpad((policy_row.window_start_minute % 60)::text, 2, '0');
    to_value := pg_catalog.lpad((policy_row.window_end_minute / 60)::text, 2, '0')
      || ':' || pg_catalog.lpad((policy_row.window_end_minute % 60)::text, 2, '0');
    source_value := pg_catalog.jsonb_build_object(
      'mailboxEmail', i.email::text,
      'day', pg_catalog.jsonb_build_object(
        'policyDay', day_value,
        'timezone', policy_row.send_time_zone,
        'from', from_value,
        'to', to_value,
        'totalDailyLimit', policy_row.inbox_daily_send_cap
      ),
      'copy', pg_catalog.jsonb_build_object(
        'versionId', (t.inputs_json ->> 'campaignVersionId')::uuid,
        'steps', coalesce(steps, '[]'::jsonb),
        'sender', pg_catalog.jsonb_build_object(
          'inboxId', i.id,
          'firstName', i.first_name,
          'lastName', i.last_name,
          'title', i.title,
          'companyName', co.name
        ),
        'roleTitle', r.title
      )
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'outcome', 'loaded',
    'intent', pg_catalog.jsonb_build_object(
      'requestId', t.outbox_event_id,
      'providerCampaignId', p.id,
      'campaignId', p.campaign_id,
      'roleId', p.role_id,
      'companyId', p.company_id,
      'sendingInboxId', p.sending_inbox_id,
      'providerConnectionId', p.provider_connection_id,
      'controlOrdinal', ordinal_value,
      'desiredGeneration', t.desired_generation,
      'subject', pg_catalog.jsonb_build_object(
        'kind', 'provider_campaign_transition',
        'id', t.id,
        'transitionKind', t.kind
      ),
      'operation', 'create',
      'requestHash', t.request_hash
    ),
    'source', source_value,
    'externalId', mapping_external
  );
end
$function$;

comment on function private.load_sending_launch_event(uuid, uuid) is
  'Loads immutable launch input. Mutable warm-up readiness blocks a not-yet-attempted create, but cannot hide an exact durable ambiguous provider-effect liability that must be reconciled read-only; perform mode remains protected by the fenced recheck.';

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260914020000', '20260908022000', null);

reset role;

commit;
