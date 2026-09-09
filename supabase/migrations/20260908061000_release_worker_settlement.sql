begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- A definite retryable response proves that the provider did not mutate. Only
-- the current holder may release that evidence and requeue the same immutable
-- control; an expired/taken-over effect remains reconcile-only.
create function private.retry_provider_campaign_control(
  p_request_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_effect_token uuid,
  p_effect_generation bigint
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_row app.provider_campaign_control_requests%rowtype;
  owner_row app.provider_campaigns%rowtype;
  released boolean;
  effect_key text;
  now_at timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_request_id is null or p_owner_token is null
    or p_owner_generation is null or p_owner_generation < 1
    or p_effect_token is null
    or p_effect_generation is null or p_effect_generation < 1 then
    raise exception using errcode = '22023',
      message = 'Control retry input is invalid.';
  end if;

  select control_row.* into request_row
  from app.provider_campaign_control_requests as control_row
  where control_row.id = p_request_id
  for update;

  if request_row.id is null then return 'missing'; end if;
  if request_row.operation <> 'leads_add'
    or request_row.state <> 'claimed'
    or request_row.claim_token is distinct from p_owner_token
    or request_row.claim_generation <> p_owner_generation then
    return 'stale';
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = request_row.provider_campaign_id
  for no key update;

  if owner_row.owner_claim_token is distinct from p_owner_token
    or owner_row.owner_claim_generation <> p_owner_generation then
    return 'stale';
  end if;

  effect_key := 'v1|instantly_leads_add|' || request_row.subject_id::text;
  select private.release_provider_effect_fenced(
    'provider_effect:instantly', effect_key, p_effect_token, p_effect_generation
  ) into released;
  if not released then return 'stale'; end if;

  update app.provider_campaign_control_requests as control_row
  set state = 'queued', claim_token = null, claim_generation = null,
    lease_expires_at = null, dispatch_started_at = null, updated_at = now_at
  where control_row.id = request_row.id;

  update app.provider_campaigns as provider_row
  set owner_claim_token = null, owner_claim_generation = null,
    owner_lease_expires_at = null, updated_at = now_at
  where provider_row.id = owner_row.id;

  return 'released';
end
$function$;

comment on function private.retry_provider_campaign_control(uuid, uuid, bigint, uuid, bigint) is
  'Requeues only the current leads_add control after a definite non-mutating retryable provider response, releasing the matching fenced effect. Expired or successor claims remain reconcile-only.';

-- The control is settled before member evidence inside this one database
-- transaction. A stale/missing control writes no enrollment outcome; a member
-- failure rolls the control settlement back with it.
create function private.settle_release_leads_add(
  p_request_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_effect_token uuid,
  p_effect_generation bigint,
  p_resolution text,
  p_reason text,
  p_external_id text,
  p_release_batch_id uuid,
  p_evidence_kind text,
  p_listing_complete boolean,
  p_items jsonb,
  p_correlation_id uuid
)
returns table(outcome text, projection text, settlements jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  control_result record;
  control_subject record;
  settlement_rows jsonb;
begin
  select control_row.subject_kind, control_row.subject_id,
    control_row.operation into control_subject
  from app.provider_campaign_control_requests as control_row
  where control_row.id = p_request_id;
  if control_subject.subject_id is null then
    return query select 'missing'::text, null::text, '[]'::jsonb;
    return;
  end if;
  if control_subject.subject_kind <> 'send_release_batch'
    or control_subject.operation <> 'leads_add'
    or control_subject.subject_id <> p_release_batch_id then
    return query select 'stale'::text, null::text, '[]'::jsonb;
    return;
  end if;

  select * into control_result
  from private.settle_provider_campaign_control(
    p_request_id, p_owner_token, p_owner_generation, p_effect_token,
    p_effect_generation, p_resolution, p_reason, p_external_id
  );

  if control_result.outcome <> 'settled' then
    return query select control_result.outcome, control_result.projection,
      '[]'::jsonb;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', settled.sequence_enrollment_id,
    'outcome', settled.outcome
  )), '[]'::jsonb) into settlement_rows
  from private.settle_pending_enrollments(
    p_release_batch_id, p_evidence_kind, p_listing_complete, p_items,
    p_correlation_id
  ) as settled;

  return query select control_result.outcome, control_result.projection,
    settlement_rows;
end
$function$;

comment on function private.settle_release_leads_add(uuid, uuid, bigint, uuid, bigint, text, text, text, uuid, text, boolean, jsonb, uuid) is
  'Atomically settles one fenced leads_add control and its release-batch member evidence. A stale or missing control changes no member; any member-settlement failure rolls back the control.';

-- A definite terminal response did not mutate the provider. Close the control
-- and the batch in one transaction, retain the conservative ledger debit, and
-- persist the operational gate that prevents another batch being admitted.
create function private.settle_release_provider_failure(
  p_request_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_effect_token uuid,
  p_effect_generation bigint,
  p_release_batch_id uuid,
  p_kind text,
  p_error_code text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  batch_row app.send_release_batches%rowtype;
  control_subject record;
  control_result record;
  now_at timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_release_batch_id is null
    or p_kind not in ('conflict', 'invalid_request', 'permanent',
      'unauthorized', 'unknown')
    or p_error_code is null
    or p_error_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode = '22023', message = 'Release provider failure input is invalid.';
  end if;

  select batch.* into batch_row
  from app.send_release_batches as batch
  where batch.id = p_release_batch_id;
  if batch_row.id is null then return 'missing'; end if;

  select control_row.subject_kind, control_row.subject_id,
    control_row.operation into control_subject
  from app.provider_campaign_control_requests as control_row
  where control_row.id = p_request_id;
  if control_subject.subject_id is null then return 'missing'; end if;
  if control_subject.subject_kind <> 'send_release_batch'
    or control_subject.operation <> 'leads_add'
    or control_subject.subject_id <> p_release_batch_id then
    return 'stale';
  end if;

  select * into control_result
  from private.settle_provider_campaign_control(
    p_request_id, p_owner_token, p_owner_generation,
    p_effect_token, p_effect_generation,
    'rejected_permanently', 'definite_rejection', null
  );
  if control_result.outcome <> 'settled' then return control_result.outcome; end if;

  update app.send_release_batches as batch
  set state = 'failed', failure_code = p_error_code,
    settled_at = now_at, updated_at = now_at
  where batch.id = batch_row.id and batch.state not in ('settled', 'failed');

  if p_kind = 'unauthorized' then
    update app.provider_connections as connection_row
    set status = 'disconnected'::app.connection_status,
      last_health_check_at = now_at,
      last_error_code = 'provider_unauthorized',
      updated_at = now_at
    from app.provider_campaigns as provider_campaign
    where provider_campaign.id = batch_row.provider_campaign_id
      and connection_row.id = provider_campaign.provider_connection_id
      and connection_row.status <> 'revoked'::app.connection_status;
  else
    update app.sending_inboxes as inbox
    set halted_at = coalesce(inbox.halted_at, now_at),
      halt_reason = coalesce(inbox.halt_reason, 'provider_disabled'),
      updated_at = now_at
    where inbox.id = batch_row.sending_inbox_id;
  end if;

  perform private.raise_operator_task(
    'provider_failure',
    'sending_release:' || batch_row.id::text,
    'sending_inbox', batch_row.sending_inbox_id, p_error_code
  );
  return 'settled';
end
$function$;

revoke all privileges on function
  private.retry_provider_campaign_control(uuid, uuid, bigint, uuid, bigint),
  private.settle_release_leads_add(uuid, uuid, bigint, uuid, bigint, text, text, text, uuid, text, boolean, jsonb, uuid),
  private.settle_release_provider_failure(uuid, uuid, bigint, uuid, bigint, uuid, text, text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.retry_provider_campaign_control(uuid, uuid, bigint, uuid, bigint),
  private.settle_release_leads_add(uuid, uuid, bigint, uuid, bigint, text, text, text, uuid, text, boolean, jsonb, uuid),
  private.settle_release_provider_failure(uuid, uuid, bigint, uuid, bigint, uuid, text, text)
to provena_worker;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20260908061000', '20260908022000', null);

reset search_path;
reset role;
commit;
