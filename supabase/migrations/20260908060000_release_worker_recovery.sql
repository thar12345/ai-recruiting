begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- SND-09 owns keyset discovery for its bounded worker run. The earlier M9 and
-- M10 scans remain unchanged for their existing consumers and provenance.
create function private.list_release_campaigns_page(
  p_limit integer,
  p_after_reconciled_at timestamptz,
  p_after_id uuid
)
returns table (
  provider_campaign_id uuid,
  sending_inbox_id uuid,
  desired_generation bigint,
  last_reconciled_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select provider_row.id, provider_row.sending_inbox_id,
    provider_row.desired_generation, provider_row.last_reconciled_at
  from app.provider_campaigns as provider_row
  join app.provider_connections as connection_row
    on connection_row.id = provider_row.provider_connection_id
    and connection_row.status = 'connected'::app.connection_status
  where provider_row.retired_at is null
    and provider_row.launch_state not in ('stopped', 'failed')
    and (
      p_after_id is null
      or (
        p_after_reconciled_at is null
        and (
          (provider_row.last_reconciled_at is null and provider_row.id > p_after_id)
          or provider_row.last_reconciled_at is not null
        )
      )
      or (
        p_after_reconciled_at is not null
        and provider_row.last_reconciled_at is not null
        and (provider_row.last_reconciled_at, provider_row.id)
          > (p_after_reconciled_at, p_after_id)
      )
    )
  order by provider_row.last_reconciled_at asc nulls first, provider_row.id
  limit least(greatest(coalesce(p_limit, 1), 1), 200);
$function$;

comment on function private.list_release_campaigns_page(integer, timestamptz, uuid) is
  'Keyset page of live provider campaigns for the sole release worker, oldest observation first. Null observation timestamps sort before observed campaigns.';

create function private.list_unfinished_release_batches_page(
  p_limit integer,
  p_after_created_at timestamptz,
  p_after_id uuid
)
returns table(
  release_batch_id uuid,
  sending_inbox_id uuid,
  provider_campaign_id uuid,
  state text,
  unsettled_count integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select batch.id, batch.sending_inbox_id, batch.provider_campaign_id,
    batch.state,
    (select pg_catalog.count(*)::integer
      from app.send_release_batch_members as batch_member
      where batch_member.release_batch_id = batch.id
        and batch_member.outcome = 'not_observed'),
    batch.created_at
  from app.send_release_batches as batch
  where batch.state in ('prepared', 'running', 'ambiguous', 'partially_settled')
    and (
      p_after_id is null
      or (batch.created_at, batch.id) > (p_after_created_at, p_after_id)
    )
  order by batch.created_at, batch.id
  limit case when p_limit is null or p_limit < 1 then 50
    when p_limit > 500 then 500 else p_limit end;
$function$;

comment on function private.list_unfinished_release_batches_page(integer, timestamptz, uuid) is
  'Keyset page of every unfinished release batch, oldest first, so a fixed prefix cannot hide later recovery liabilities.';

-- A control claim exists before the final safety check. Preserve whether this
-- exact holder crossed the provider-dispatch boundary so an expired claim that
-- died before that boundary can be safely released instead of reconciling
-- forever. Existing claims are conservatively treated as dispatched.
alter table app.provider_campaign_control_requests
  add column dispatch_started_at timestamptz;

update app.provider_campaign_control_requests
set dispatch_started_at = updated_at
where state = 'claimed' and operation = 'leads_add';

comment on column app.provider_campaign_control_requests.dispatch_started_at is
  'Set under the current owner fence immediately before a leads_add HTTP call. Null on an expired claim proves that holder never crossed the dispatch boundary.';

create function private.mark_release_control_dispatched(
  p_request_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  marked integer;
begin
  if p_request_id is null or p_owner_token is null
    or p_owner_generation is null or p_owner_generation < 1 then
    raise exception using errcode = '22023', message = 'Release dispatch marker input is invalid.';
  end if;

  update app.provider_campaign_control_requests as control_row
  set dispatch_started_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where control_row.id = p_request_id
    and control_row.subject_kind = 'send_release_batch'
    and control_row.operation = 'leads_add'
    and control_row.state = 'claimed'
    and control_row.claim_token = p_owner_token
    and control_row.claim_generation = p_owner_generation
    and control_row.dispatch_started_at is null;
  get diagnostics marked = row_count;
  if marked = 1 then return 'marked'; end if;

  if exists (
    select 1 from app.provider_campaign_control_requests as control_row
    where control_row.id = p_request_id
      and control_row.state = 'claimed'
      and control_row.claim_token = p_owner_token
      and control_row.claim_generation = p_owner_generation
      and control_row.dispatch_started_at is not null
  ) then return 'already_marked'; end if;
  return 'stale';
end
$function$;

create function private.recover_pre_dispatch_release_control(p_request_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_row app.provider_campaign_control_requests%rowtype;
  owner_row app.provider_campaigns%rowtype;
  effect_row app.idempotency_records%rowtype;
  effect_key text;
  released boolean;
begin
  if p_request_id is null then
    raise exception using errcode = '22023', message = 'Release recovery input is invalid.';
  end if;

  select control_row.* into request_row
  from app.provider_campaign_control_requests as control_row
  where control_row.id = p_request_id
  for update;
  if request_row.id is null then return 'missing'; end if;
  if request_row.subject_kind <> 'send_release_batch'
    or request_row.operation <> 'leads_add'
    or request_row.state <> 'claimed'
    or request_row.lease_expires_at > pg_catalog.transaction_timestamp()
    or request_row.dispatch_started_at is not null then
    return 'not_recoverable';
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = request_row.provider_campaign_id
  for no key update;
  if owner_row.owner_claim_token is distinct from request_row.claim_token
    or owner_row.owner_claim_generation <> request_row.claim_generation then
    return 'stale';
  end if;

  effect_key := 'v1|instantly_leads_add|' || request_row.subject_id::text;
  select effect.* into effect_row
  from app.idempotency_records as effect
  where effect.scope = 'provider_effect:instantly'
    and effect.idempotency_key = effect_key;
  if effect_row.id is null or effect_row.status <> 'processing'
    or effect_row.claim_token is null or effect_row.claim_generation is null
    or effect_row.response_json is not null then
    return 'not_recoverable';
  end if;

  select private.release_provider_effect_fenced(
    'provider_effect:instantly', effect_key,
    effect_row.claim_token, effect_row.claim_generation
  ) into released;
  if not released then return 'stale'; end if;

  update app.provider_campaign_control_requests as control_row
  set state = 'queued', claim_token = null, claim_generation = null,
    lease_expires_at = null, updated_at = pg_catalog.transaction_timestamp()
  where control_row.id = request_row.id;
  update app.provider_campaigns as provider_row
  set owner_claim_token = null, owner_claim_generation = null,
    owner_lease_expires_at = null, updated_at = pg_catalog.transaction_timestamp()
  where provider_row.id = owner_row.id;
  return 'recovered';
end
$function$;

-- The release batch owns the request hash produced by the release transaction.
-- Expose that exact value; a JavaScript reimplementation over different IDs or
-- serialization is not the same request identity.
drop function private.load_release_batch_payload(uuid);
create function private.load_release_batch_payload(p_release_batch_id uuid)
returns table(
  release_batch_id uuid, request_hash text, state text,
  provider_campaign_id uuid, provider_campaign_external_id text,
  provider_connection_id uuid, desired_generation bigint,
  sending_inbox_id uuid, mailbox_email text, sender_inputs_json jsonb,
  ledger_day date, campaign_version_id uuid, correlation_id uuid,
  sequence_enrollment_id uuid, campaign_membership_id uuid, candidacy_id uuid,
  person_id uuid, normalized_email text, frozen_first_name text,
  frozen_last_name text, outcome text, provider_lead_id text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select batch.id, batch.request_hash, batch.state, batch.provider_campaign_id,
    mapping.external_id, provider_campaign.provider_connection_id,
    batch.desired_generation, batch.sending_inbox_id, inbox.email::text,
    batch.sender_inputs_json, batch.ledger_day, batch.campaign_version_id,
    batch.correlation_id, batch_member.sequence_enrollment_id,
    batch_member.campaign_membership_id, batch_member.candidacy_id,
    batch_member.person_id, batch_member.normalized_email,
    batch_member.frozen_first_name, batch_member.frozen_last_name,
    batch_member.outcome, batch_member.provider_lead_id
  from app.send_release_batches as batch
  join app.send_release_batch_members as batch_member
    on batch_member.release_batch_id = batch.id
  join app.provider_campaigns as provider_campaign
    on provider_campaign.id = batch.provider_campaign_id
  join app.sending_inboxes as inbox on inbox.id = batch.sending_inbox_id
  left join app.provider_object_mappings as mapping
    on mapping.id = provider_campaign.provider_mapping_id
  where batch.id = p_release_batch_id
  order by batch_member.id;
$function$;

comment on function private.load_release_batch_payload(uuid) is
  'Frozen release payload plus its exact database-authored request hash. No caller reserializes request identity.';

create function private.recheck_release_before_dispatch(p_release_batch_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  connection_status app.connection_status;
begin
  select connection_row.status into connection_status
  from app.send_release_batches as batch
  join app.provider_campaigns as provider_campaign
    on provider_campaign.id = batch.provider_campaign_id
  join app.provider_connections as connection_row
    on connection_row.id = provider_campaign.provider_connection_id
  where batch.id = p_release_batch_id;
  if connection_status is distinct from 'connected'::app.connection_status then
    return 'connection_unavailable';
  end if;
  return private.recheck_release_before_send(p_release_batch_id);
end
$function$;

create function private.guard_release_batch_connection_ready()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.provider_campaigns as provider_campaign
    join app.provider_connections as connection_row
      on connection_row.id = provider_campaign.provider_connection_id
    where provider_campaign.id = new.provider_campaign_id
      and connection_row.status = 'connected'::app.connection_status
  ) then
    raise exception using errcode = '55000',
      message = 'Release provider connection is unavailable.';
  end if;
  return new;
end
$function$;

create trigger send_release_batches_connection_ready
  before insert on app.send_release_batches
  for each row execute function private.guard_release_batch_connection_ready();

revoke all privileges on function
  private.list_release_campaigns_page(integer, timestamptz, uuid),
  private.list_unfinished_release_batches_page(integer, timestamptz, uuid),
  private.mark_release_control_dispatched(uuid, uuid, bigint),
  private.recover_pre_dispatch_release_control(uuid),
  private.load_release_batch_payload(uuid),
  private.recheck_release_before_dispatch(uuid),
  private.guard_release_batch_connection_ready()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function
  private.list_release_campaigns_page(integer, timestamptz, uuid),
  private.list_unfinished_release_batches_page(integer, timestamptz, uuid),
  private.mark_release_control_dispatched(uuid, uuid, bigint),
  private.recover_pre_dispatch_release_control(uuid),
  private.load_release_batch_payload(uuid),
  private.recheck_release_before_dispatch(uuid)
to provena_worker;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20260908060000', '20260907221500', null);

reset search_path;
reset role;
commit;
