begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Sending M9. Durable ordered campaign controls and compatible fenced effects.
--
-- Nothing here sends email or contacts a provider. What it adds is the record
-- that has to exist *before* a provider call so that a crash, a retry or a
-- second worker cannot turn one intent into two mutations, and so that a worker
-- which lost its lease cannot report the result of a call nobody is waiting for.
--
-- Four tables, in the order they are reasoned about:
--
--   provider_campaigns              one live row per (campaign, mailbox); the
--                                   launch state machine plus a *projection* of
--                                   day-authorization evidence
--   provider_campaign_transitions   the immutable intent; this row's id is the
--                                   single-UUID subject of every campaign-level
--                                   provider effect
--   provider_campaign_serializations  immutable copy-payload history
--   provider_campaign_control_requests  the ordered owner queue: one lane per
--                                   provider campaign that every mutation from
--                                   launch, release, stop and reconcile enters
--
-- Deliberately absent: no campaign-level outbox row is appended. See the note
-- above launch_campaign.

-- ---------------------------------------------------------------------------
-- Effect fencing on the shared store
-- ---------------------------------------------------------------------------

-- The existing store (20260903022653) has no claim identity. Takeover is
-- `expired_claim`, which moves the lease anchor and clears the ambiguous
-- marker; nothing then stops the *evicted* holder from completing, failing or
-- releasing the row the successor now owns. For Enrichment that has been
-- tolerable because its worker settles inside one transaction. For Sending it
-- is not: a campaign activation whose result is written by a stale holder can
-- project `live` for a call that was superseded.
--
-- The fence is on the ROW, not on the signature. A row claimed through the
-- fenced door carries a claim generation; the original four-argument finalizers
-- refuse such a row and are otherwise untouched. Enrichment and provisioning
-- never create a fenced row, so their behaviour is unchanged and suite 21 still
-- describes them exactly. Sending always creates one, so Sending is always
-- fenced. That keeps the compatibility claim checkable rather than asserted.
alter table app.idempotency_records
  add column claim_token uuid,
  add column claim_generation bigint;

alter table app.idempotency_records
  add constraint idempotency_records_claim_fence_check check ((
    (claim_token is null and claim_generation is null)
    or (claim_token is not null and claim_generation >= 1)
  ) is true);

comment on column app.idempotency_records.claim_token is
  'Current holder of a fenced claim. Null on every row created through the unfenced door; those rows keep their original semantics exactly.';
comment on column app.idempotency_records.claim_generation is
  'Monotonic per row. Increments on every takeover so an evicted holder can be told apart from the current one. Null means the row is not fenced.';

-- Fenced claim. Same outcomes as the unfenced door plus the generation the
-- caller must present to settle. A takeover raises the generation, which is the
-- whole mechanism: the previous holder still carries the old number.
create function private.claim_provider_effect_fenced(
  p_scope text,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_lease_seconds integer,
  p_claim_token uuid
)
returns table (
  outcome text,
  external_id text,
  error_code text,
  claim_generation bigint,
  lease_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  inserted app.idempotency_records%rowtype;
  existing app.idempotency_records%rowtype;
  next_generation bigint;
begin
  if p_scope is null
    or p_scope !~ '^provider_effect:[a-z]+$'
    or p_idempotency_key is null
    or p_idempotency_key !~ '^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_request_fingerprint is null
    or pg_catalog.btrim(p_request_fingerprint) = ''
    or pg_catalog.length(p_request_fingerprint) > 512
    or p_lease_seconds is null
    or p_lease_seconds < 30
    or p_lease_seconds > 3600
    or p_claim_token is null then
    raise exception using errcode = '22023',
      message = 'Fenced provider effect claim input is invalid.';
  end if;

  insert into app.idempotency_records as effect_row (
    scope, idempotency_key, request_hash, status, started_at, expires_at,
    claim_token, claim_generation
  )
  values (
    p_scope, p_idempotency_key, p_request_fingerprint, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '30 days',
    p_claim_token, 1
  )
  on conflict (scope, idempotency_key) do nothing
  returning effect_row.* into inserted;

  if inserted.id is not null then
    return query select 'claimed'::text, null::text, null::text, 1::bigint,
      inserted.started_at + pg_catalog.make_interval(secs => p_lease_seconds);
    return;
  end if;

  select effect_row.* into existing
  from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
  for update;

  if existing.request_hash is distinct from p_request_fingerprint then
    return query select 'fingerprint_conflict'::text, null::text, null::text,
      null::bigint, null::timestamptz;
    return;
  end if;

  -- An unfenced row cannot be adopted by the fenced door. Doing so would give a
  -- fresh generation to a claim whose current holder has no way to learn it was
  -- superseded, which is exactly the gap this migration closes.
  if existing.claim_generation is null then
    return query select 'unfenced_conflict'::text, null::text, null::text,
      null::bigint, null::timestamptz;
    return;
  end if;

  if existing.status = 'completed' then
    return query select 'completed'::text, existing.response_json ->> 'externalId',
      null::text, existing.claim_generation, null::timestamptz;
    return;
  end if;

  if existing.status = 'failed' then
    return query select 'failed_permanently'::text, null::text,
      existing.response_json ->> 'errorCode', existing.claim_generation,
      null::timestamptz;
    return;
  end if;

  if existing.started_at + pg_catalog.make_interval(secs => p_lease_seconds)
    > pg_catalog.transaction_timestamp() then
    return query select 'in_flight'::text, null::text, null::text,
      existing.claim_generation, null::timestamptz;
    return;
  end if;

  -- Takeover. The ambiguous marker is retained rather than cleared: for Sending
  -- an ambiguous older call is an outstanding liability, and §3.1 requires the
  -- taker to resolve it before issuing a conflicting mutation. The unfenced
  -- door still clears it, which is why that behaviour is not shared here.
  next_generation := existing.claim_generation + 1;
  update app.idempotency_records as effect_row
  set started_at = pg_catalog.transaction_timestamp(),
    expires_at = pg_catalog.transaction_timestamp() + interval '30 days',
    claim_token = p_claim_token,
    claim_generation = next_generation
  where effect_row.id = existing.id;

  return query select 'expired_claim'::text, null::text, null::text,
    next_generation,
    pg_catalog.transaction_timestamp()
      + pg_catalog.make_interval(secs => p_lease_seconds);
end
$function$;

comment on function private.claim_provider_effect_fenced(text, text, text, integer, uuid) is
  'Fenced provider-effect claim. Returns the claim generation a settler must present. Takeover increments the generation and retains an ambiguous marker as an unresolved liability. Refuses to adopt an unfenced row.';

-- Fenced settlement. Returns false rather than raising when the presented fence
-- is not the current one: a stale holder finding out it lost is an ordinary
-- outcome the worker must handle, not an error.
create function private.settle_provider_effect_fenced(
  p_scope text,
  p_idempotency_key text,
  p_claim_token uuid,
  p_claim_generation bigint,
  p_state text,
  p_external_id text,
  p_resource_type text,
  p_code text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  existing app.idempotency_records%rowtype;
begin
  if p_scope is null
    or p_scope !~ '^provider_effect:[a-z]+$'
    or p_idempotency_key is null
    or p_idempotency_key !~ '^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_claim_token is null
    or p_claim_generation is null
    or p_claim_generation < 1
    or p_state is null
    or p_state not in ('completed', 'failed', 'ambiguous')
    or (p_state = 'completed' and (
      p_resource_type is null or p_resource_type !~ '^[a-z][a-z0-9_]{0,63}$'
      or (p_external_id is not null and (
        pg_catalog.btrim(p_external_id) = ''
        or pg_catalog.length(p_external_id) > 200))))
    or (p_state <> 'completed' and (
      p_code is null or p_code !~ '^[a-z0-9][a-z0-9_]{0,63}$'))
    or (p_state = 'completed' and p_code is not null) then
    raise exception using errcode = '22023',
      message = 'Fenced provider effect settlement input is invalid.';
  end if;

  select effect_row.* into existing
  from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
  for update;

  if existing.id is null
    or existing.status <> 'processing'
    or existing.claim_generation is null
    or existing.claim_token is distinct from p_claim_token
    or existing.claim_generation <> p_claim_generation then
    return false;
  end if;

  if p_state = 'completed' then
    update app.idempotency_records as effect_row
    set status = 'completed',
      completed_at = pg_catalog.transaction_timestamp(),
      response_json = pg_catalog.jsonb_build_object(
        'state', 'completed', 'externalId', p_external_id,
        'resourceType', p_resource_type
      )
    where effect_row.id = existing.id;
  elsif p_state = 'failed' then
    update app.idempotency_records as effect_row
    set status = 'failed',
      completed_at = pg_catalog.transaction_timestamp(),
      response_json = pg_catalog.jsonb_build_object(
        'state', 'failed', 'errorCode', p_code
      )
    where effect_row.id = existing.id;
  else
    -- Ambiguous keeps the claim held, exactly as the unfenced door does, so no
    -- second call can be made while the liability stands.
    update app.idempotency_records as effect_row
    set response_json = pg_catalog.jsonb_build_object(
      'state', 'ambiguous', 'reasonCode', p_code,
      'observedAt', pg_catalog.transaction_timestamp()
    )
    where effect_row.id = existing.id;
  end if;

  return true;
end
$function$;

comment on function private.settle_provider_effect_fenced(text, text, uuid, bigint, text, text, text, text) is
  'Fenced completion, failure and ambiguity in one door. Returns false when the presented token/generation is not current, so a superseded holder cannot overwrite a successor. Never deletes evidence.';

-- The four original finalizers keep their signatures, their validation and
-- their behaviour on every row they can actually reach. They gain one refusal:
-- a fenced row is not theirs to settle. This is why the compatibility claim is
-- testable — claim through the fenced door, call the legacy door, observe that
-- the row did not move.
--
-- These raise rather than silently no-op. They return void, so a no-op would be
-- indistinguishable from success to a caller that believes it settled the row.
create or replace function private.complete_provider_effect(
  p_scope text,
  p_idempotency_key text,
  p_external_id text,
  p_resource_type text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  existing app.idempotency_records%rowtype;
begin
  if p_scope is null
    or p_scope !~ '^provider_effect:[a-z]+$'
    or p_idempotency_key is null
    or p_idempotency_key !~ '^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or (p_external_id is not null and (
      pg_catalog.btrim(p_external_id) = ''
      or pg_catalog.length(p_external_id) > 200
    ))
    or p_resource_type is null
    or p_resource_type !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception using errcode = '22023',
      message = 'Provider effect completion input is invalid.';
  end if;

  select effect_row.* into existing
  from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
  for update;

  if existing.id is null or existing.status <> 'processing' then
    raise exception using errcode = '55000',
      message = 'Provider effect is not processing.';
  end if;

  if existing.claim_generation is not null then
    raise exception using errcode = '55000',
      message = 'Provider effect is fenced.';
  end if;

  update app.idempotency_records as effect_row
  set status = 'completed',
    completed_at = pg_catalog.transaction_timestamp(),
    response_json = pg_catalog.jsonb_build_object(
      'state', 'completed',
      'externalId', p_external_id,
      'resourceType', p_resource_type
    )
  where effect_row.id = existing.id;
end
$function$;

create or replace function private.fail_provider_effect(
  p_scope text,
  p_idempotency_key text,
  p_error_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  existing app.idempotency_records%rowtype;
begin
  if p_scope is null
    or p_scope !~ '^provider_effect:[a-z]+$'
    or p_idempotency_key is null
    or p_idempotency_key !~ '^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_error_code is null
    or p_error_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode = '22023',
      message = 'Provider effect failure input is invalid.';
  end if;

  select effect_row.* into existing
  from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
  for update;

  if existing.id is null or existing.status <> 'processing' then
    raise exception using errcode = '55000',
      message = 'Provider effect is not processing.';
  end if;

  if existing.claim_generation is not null then
    raise exception using errcode = '55000',
      message = 'Provider effect is fenced.';
  end if;

  update app.idempotency_records as effect_row
  set status = 'failed',
    completed_at = pg_catalog.transaction_timestamp(),
    response_json = pg_catalog.jsonb_build_object(
      'state', 'failed',
      'errorCode', p_error_code
    )
  where effect_row.id = existing.id;
end
$function$;

create or replace function private.mark_provider_effect_ambiguous(
  p_scope text,
  p_idempotency_key text,
  p_reason_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  existing app.idempotency_records%rowtype;
begin
  if p_scope is null
    or p_scope !~ '^provider_effect:[a-z]+$'
    or p_idempotency_key is null
    or p_idempotency_key !~ '^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_reason_code is null
    or p_reason_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode = '22023',
      message = 'Provider effect ambiguity input is invalid.';
  end if;

  select effect_row.* into existing
  from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
  for update;

  if existing.id is null or existing.status <> 'processing' then
    raise exception using errcode = '55000',
      message = 'Provider effect is not processing.';
  end if;

  if existing.claim_generation is not null then
    raise exception using errcode = '55000',
      message = 'Provider effect is fenced.';
  end if;

  update app.idempotency_records as effect_row
  set response_json = pg_catalog.jsonb_build_object(
    'state', 'ambiguous',
    'reasonCode', p_reason_code,
    'observedAt', pg_catalog.transaction_timestamp()
  )
  where effect_row.id = existing.id;
end
$function$;

-- Release deletes, which makes it the most dangerous door for a stale holder.
-- It keeps its boolean idiom: a fenced row is simply not released, and the
-- caller learns that the same way it learns about any row it could not release.
create or replace function private.release_provider_effect(
  p_scope text,
  p_idempotency_key text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  released_id uuid;
begin
  if p_scope is null
    or p_scope !~ '^provider_effect:[a-z]+$'
    or p_idempotency_key is null
    or p_idempotency_key !~ '^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception using errcode = '22023',
      message = 'Provider effect release input is invalid.';
  end if;

  delete from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
    and effect_row.status = 'processing'
    and effect_row.claim_generation is null
  returning effect_row.id into released_id;

  return released_id is not null;
end
$function$;

-- The fenced counterpart: a successor may release its own claim, and only its
-- own. Evidence of a completed or failed call is never deleted by either door.
create function private.release_provider_effect_fenced(
  p_scope text,
  p_idempotency_key text,
  p_claim_token uuid,
  p_claim_generation bigint
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  released_id uuid;
begin
  if p_scope is null
    or p_scope !~ '^provider_effect:[a-z]+$'
    or p_idempotency_key is null
    or p_idempotency_key !~ '^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_claim_token is null
    or p_claim_generation is null
    or p_claim_generation < 1 then
    raise exception using errcode = '22023',
      message = 'Fenced provider effect release input is invalid.';
  end if;

  delete from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
    and effect_row.status = 'processing'
    and effect_row.claim_token = p_claim_token
    and effect_row.claim_generation = p_claim_generation
  returning effect_row.id into released_id;

  return released_id is not null;
end
$function$;

comment on function private.release_provider_effect(text, text) is
  'Unfenced release. Never releases a fenced row; a stale holder cannot delete a successor claim through the legacy door.';
comment on function private.release_provider_effect_fenced(text, text, uuid, bigint) is
  'Releases only the caller''s own current fenced claim. Completed and failed evidence is never deleted.';

-- ---------------------------------------------------------------------------
-- Provider campaigns
-- ---------------------------------------------------------------------------

create table app.provider_campaigns (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  sending_inbox_id uuid not null,
  provider_connection_id uuid not null references app.provider_connections(id) on delete restrict,
  provider_mapping_id uuid references app.provider_object_mappings(id) on delete restrict,
  launch_state text not null default 'queued',
  serialized_version_id uuid,
  serialized_at timestamptz,
  desired_generation bigint not null default 1,
  desired_state text not null default 'inactive',
  observed_generation bigint,
  observed_state text,
  last_reconciled_at timestamptz,
  -- The ordered resource owner's lease lives here: one lane per provider
  -- campaign, so every mutation from launch, release, stop and reconcile is
  -- serialized by acquiring this row rather than by Inngest concurrency keys.
  owner_claim_token uuid,
  owner_claim_generation bigint,
  owner_lease_expires_at timestamptz,
  next_control_ordinal bigint not null default 1,
  -- Day-authorization projection. Derived evidence, never independent policy.
  authorized_ledger_day date,
  authorized_transition_id uuid,
  authorization_state text not null default 'unverified',
  confirmed_daily_limit integer,
  confirmed_window_start_at timestamptz,
  confirmed_window_end_at timestamptz,
  authorization_confirmed_at timestamptz,
  retired_at timestamptz,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint provider_campaigns_pkey primary key (id),
  -- Lets a transition's composite FK prove it belongs to this campaign's Role
  -- and Company without re-joining.
  constraint provider_campaigns_id_scope_key unique (id, campaign_id, role_id, company_id),
  constraint provider_campaigns_id_campaign_key unique (id, campaign_id),
  constraint provider_campaigns_campaign_fkey foreign key (campaign_id, role_id, company_id)
    references app.campaigns (id, role_id, company_id) on delete restrict,
  constraint provider_campaigns_inbox_fkey foreign key (sending_inbox_id, company_id)
    references app.sending_inboxes (id, company_id) on delete restrict,
  constraint provider_campaigns_version_fkey foreign key (serialized_version_id, campaign_id)
    references app.campaign_versions (id, campaign_id) on delete restrict,
  -- Nine of these eleven have a producer in M9. `creating` and `resuming` are
  -- the transient states the launch worker occupies while a provider call is in
  -- flight, and that worker is SND-06; nothing here can currently write them.
  -- They are declared now because the state machine is the architecture's, not
  -- this migration's, and a constraint that permitted only what M9 writes would
  -- have to be widened by every later slice. Named so the vocabulary is not
  -- mistaken for an implemented transition.
  constraint provider_campaigns_launch_state_check check (
    launch_state in (
      'queued', 'creating', 'created', 'activating', 'live',
      'pausing', 'paused', 'resuming', 'stopped', 'failed', 'missing'
    )
  ),
  constraint provider_campaigns_desired_state_check check (
    desired_state in ('inactive', 'active', 'paused', 'stopped')
  ),
  constraint provider_campaigns_observed_state_check check (
    observed_state is null
    or observed_state in ('inactive', 'active', 'paused', 'stopped', 'missing')
  ),
  constraint provider_campaigns_generation_check check (
    (desired_generation >= 1
      and (observed_generation is null or observed_generation >= 1)) is true
  ),
  constraint provider_campaigns_ordinal_check check ((next_control_ordinal >= 1) is true),
  -- A mapping is the provider's own id for this campaign. Once known it never
  -- changes, and it cannot exist without the connection it was read from.
  constraint provider_campaigns_serialized_check check ((
    (serialized_version_id is null) = (serialized_at is null)
  ) is true),
  constraint provider_campaigns_owner_lease_check check ((
    (owner_claim_token is null and owner_claim_generation is null
      and owner_lease_expires_at is null)
    or (owner_claim_token is not null and owner_claim_generation >= 1
      and owner_lease_expires_at is not null)
  ) is true),
  -- `unverified` is the default, and M9 writes `waiting_window`, `blocked` and
  -- `confirmed`. `configuring` belongs to the worker mid-configure and `expired`
  -- to window expiry at release; both arrive with SND-06 and S2. No M9 function
  -- writes either.
  constraint provider_campaigns_authorization_state_check check (
    authorization_state in (
      'unverified', 'waiting_window', 'configuring', 'confirmed', 'expired', 'blocked'
    )
  ),
  -- `confirmed` is unreachable unless every piece of evidence is present. An
  -- absent field must never read as a satisfied operand: that is the difference
  -- between "we verified a window" and "we have no idea".
  constraint provider_campaigns_authorization_evidence_check check ((
    (authorization_state = 'confirmed'
      and authorized_ledger_day is not null
      and authorized_transition_id is not null
      and confirmed_daily_limit is not null
      and confirmed_window_start_at is not null
      and confirmed_window_end_at is not null
      and authorization_confirmed_at is not null
      and confirmed_window_end_at > confirmed_window_start_at
      and confirmed_daily_limit >= 1)
    or (authorization_state <> 'confirmed'
      and authorization_confirmed_at is null)
  ) is true),
  constraint provider_campaigns_mapping_state_check check ((
    provider_mapping_id is not null
    or launch_state in ('queued', 'creating', 'failed', 'stopped')
  ) is true),
  constraint provider_campaigns_lock_version_check check ((lock_version >= 0) is true)
);

-- I1. One non-retired provider campaign per (campaign, mailbox). A retired row
-- stays as history, so this is partial rather than total.
create unique index provider_campaigns_live_key
  on app.provider_campaigns (campaign_id, sending_inbox_id)
  where retired_at is null;
create index provider_campaigns_campaign_idx
  on app.provider_campaigns (campaign_id, id);
create index provider_campaigns_reconcile_idx
  on app.provider_campaigns (last_reconciled_at, id)
  where retired_at is null;

comment on table app.provider_campaigns is
  'One live row per campaign and mailbox. Carries the launch state machine and a projection of fenced day-authorization evidence. Campaign Daily Limit enforces Provena''s total mailbox/day allowance; no mailbox limit is written; activation requires verified bounded authorization (S2).';
comment on column app.provider_campaigns.provider_mapping_id is
  'The provider''s own campaign id, set once. A missing provider campaign is never recreated.';
comment on column app.provider_campaigns.authorization_state is
  'Projection of day-control evidence, not independent policy. Only `confirmed` permits activation, and the evidence check makes it unreachable without every field.';
comment on column app.provider_campaigns.next_control_ordinal is
  'Next ordinal the ordered owner will allocate. Starts at 1: the control contract treats an ordinal as a positive integer, so a zero would be rejected at the application boundary with no database error.';

-- I2's Role half. The composite FKs prove the mailbox and campaign share a
-- Company; the mailbox's Role lives on its domain, so it needs a join.
create function private.guard_provider_campaign_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from app.sending_inboxes as inbox_row
    join app.sending_domains as domain_row
      on domain_row.id = inbox_row.sending_domain_id
    where inbox_row.id = new.sending_inbox_id
      and domain_row.role_id = new.role_id
  ) then
    raise exception using errcode = '23514',
      message = 'Provider campaign mailbox belongs to a different Role.';
  end if;
  return new;
end
$function$;

create trigger provider_campaigns_role_guard
  before insert or update of sending_inbox_id, role_id on app.provider_campaigns
  for each row execute function private.guard_provider_campaign_role();

-- ---------------------------------------------------------------------------
-- Transitions: the immutable intent, and the subject of every effect
-- ---------------------------------------------------------------------------

create table app.provider_campaign_transitions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_campaign_id uuid not null,
  campaign_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  -- Null until SND-06 registers a consumer for the campaign-level events. See
  -- the note above launch_campaign.
  outbox_event_id uuid references app.outbox_events(id) on delete restrict,
  kind text not null,
  step text not null,
  state text not null default 'pending',
  failure_code text,
  desired_generation bigint not null,
  request_hash text not null,
  inputs_json jsonb not null,
  created_by_member_id uuid references app.members(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint provider_campaign_transitions_pkey primary key (id),
  constraint provider_campaign_transitions_id_campaign_key unique (id, provider_campaign_id),
  constraint provider_campaign_transitions_scope_fkey
    foreign key (provider_campaign_id, campaign_id, role_id, company_id)
    references app.provider_campaigns (id, campaign_id, role_id, company_id) on delete restrict,
  -- M9 writes `launch`, `pause`, `resume` and `authorize_day`. The other four
  -- have no producer here and each belongs to a named later slice: `join` to the
  -- release worker when a mailbox becomes ready, `stop` to the Role archive
  -- command, and `halt` and `resume_sends` to mailbox health and Member resume.
  constraint provider_campaign_transitions_kind_check check (
    kind in ('launch', 'join', 'pause', 'resume', 'stop', 'halt', 'resume_sends', 'authorize_day')
  ),
  constraint provider_campaign_transitions_step_check check (
    step in ('create', 'serialise', 'configure_day', 'verify_day', 'activate', 'pause', 'update')
  ),
  constraint provider_campaign_transitions_state_check check (
    state in ('pending', 'running', 'ambiguous', 'done', 'failed', 'superseded')
  ),
  constraint provider_campaign_transitions_failure_check check ((
    (state = 'failed' and failure_code is not null)
    or (state <> 'failed' and failure_code is null)
  ) is true),
  constraint provider_campaign_transitions_failure_code_check check (
    failure_code is null or failure_code ~ '^[a-z0-9][a-z0-9_]{0,63}$'
  ),
  constraint provider_campaign_transitions_settled_check check ((
    (state in ('done', 'failed', 'superseded')) = (settled_at is not null)
  ) is true),
  constraint provider_campaign_transitions_generation_check check ((desired_generation >= 1) is true),
  constraint provider_campaign_transitions_hash_check check (
    request_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint provider_campaign_transitions_inputs_check check (
    pg_catalog.jsonb_typeof(inputs_json) = 'object'
  )
);

-- The pinned authorization must be evidence about THIS provider campaign.
-- Without the composite key, `confirmed` could cite another campaign's verified
-- day and every not-null check on provider_campaigns would still pass. The two
-- tables reference each other, so this half is added once both exist. It is
-- enforced immediately rather than deferred: the transition a projection pins
-- always exists before the pin, so there is no cycle to defer around, and a
-- deferred violation would surface at commit rather than at the statement that
-- caused it.
alter table app.provider_campaigns
  add constraint provider_campaigns_authorized_transition_fkey
  foreign key (authorized_transition_id, id)
  references app.provider_campaign_transitions (id, provider_campaign_id)
  on delete restrict;

-- The pairing above is already one-to-one: the referencing side includes this
-- table's own primary key, so at most one provider campaign can pin any given
-- transition. Declaring it makes that fact readable to anything that reasons
-- about the schema rather than leaving it to be inferred from the primary key.
alter table app.provider_campaigns
  add constraint provider_campaigns_authorized_transition_key
  unique (authorized_transition_id, id);

-- The day a `authorize_day` transition is about. It is a typed column rather
-- than a key inside inputs_json because the uniqueness below has to be an
-- index: an expression index over a JSON key permits duplicates whenever the
-- key is absent, since NULLs do not conflict, and "the row forgot to say which
-- day" is exactly the case the constraint exists to catch.
alter table app.provider_campaign_transitions
  add column ledger_day date;

alter table app.provider_campaign_transitions
  add constraint provider_campaign_transitions_ledger_day_check check ((
    (kind = 'authorize_day') = (ledger_day is not null)
  ) is true);

-- One authorization per campaign, day and generation. A repeated request finds
-- this row instead of ordering a second day configuration; a new generation is
-- a genuinely different authorization and gets its own.
create unique index provider_campaign_transitions_authorize_day_key
  on app.provider_campaign_transitions (provider_campaign_id, ledger_day, desired_generation)
  where kind = 'authorize_day';

create index provider_campaign_transitions_campaign_idx
  on app.provider_campaign_transitions (provider_campaign_id, created_at desc, id);
create index provider_campaign_transitions_open_idx
  on app.provider_campaign_transitions (state, created_at)
  where state in ('pending', 'running', 'ambiguous');

comment on table app.provider_campaign_transitions is
  'Immutable campaign-level intent. This row''s id is the single-UUID subject of every campaign-level provider effect, so a second Resume is a second row and a second effect, and "failed at <step> for <mailbox>" is a query.';
comment on column app.provider_campaign_transitions.inputs_json is
  'Immutable input snapshot: sequence version, sender identity inputs, mailbox address, schedule, switches and target state; for authorize_day also ledger day, canonical total allowance and window bounds. Identifiers and settings only — copy and addresses reload from protected rows inside sensitive steps.';
comment on column app.provider_campaign_transitions.outbox_event_id is
  'Null until a dispatcher registers the campaign-level events. M9 appends no outbox row: an event no dispatcher claims is never claimed and never dead-lettered.';

-- The intent is immutable. Only the settlement columns may move, and only
-- forwards out of a non-terminal state.
create function private.guard_provider_campaign_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.id is distinct from old.id
    or new.provider_campaign_id is distinct from old.provider_campaign_id
    or new.campaign_id is distinct from old.campaign_id
    or new.role_id is distinct from old.role_id
    or new.company_id is distinct from old.company_id
    or new.kind is distinct from old.kind
    or new.step is distinct from old.step
    or new.desired_generation is distinct from old.desired_generation
    or new.request_hash is distinct from old.request_hash
    or new.inputs_json is distinct from old.inputs_json
    or new.created_by_member_id is distinct from old.created_by_member_id
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '23514',
      message = 'Provider campaign transition inputs are immutable.';
  end if;
  if old.state in ('done', 'failed', 'superseded')
    and new.state is distinct from old.state then
    raise exception using errcode = '23514',
      message = 'Provider campaign transition is already settled.';
  end if;
  return new;
end
$function$;

create trigger provider_campaign_transitions_immutable
  before update on app.provider_campaign_transitions
  for each row execute function private.guard_provider_campaign_transition();

create function private.guard_provider_campaign_transition_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  raise exception using errcode = '23514',
    message = 'Provider campaign transitions are append-only.';
end
$function$;

create trigger provider_campaign_transitions_no_delete
  before delete on app.provider_campaign_transitions
  for each row execute function private.guard_provider_campaign_transition_delete();

-- ---------------------------------------------------------------------------
-- Serializations
-- ---------------------------------------------------------------------------

create table app.provider_campaign_serializations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_campaign_id uuid not null,
  campaign_id uuid not null,
  transition_id uuid not null,
  source_version_id uuid not null,
  payload_hash text not null,
  step_mapping_json jsonb not null,
  desired_generation bigint not null,
  requested_at timestamptz not null default pg_catalog.transaction_timestamp(),
  acknowledged_at timestamptz,
  constraint provider_campaign_serializations_pkey primary key (id),
  constraint provider_campaign_serializations_scope_fkey
    foreign key (provider_campaign_id, campaign_id)
    references app.provider_campaigns (id, campaign_id) on delete restrict,
  constraint provider_campaign_serializations_transition_fkey
    foreign key (transition_id, provider_campaign_id)
    references app.provider_campaign_transitions (id, provider_campaign_id) on delete restrict,
  constraint provider_campaign_serializations_version_fkey
    foreign key (source_version_id, campaign_id)
    references app.campaign_versions (id, campaign_id) on delete restrict,
  constraint provider_campaign_serializations_hash_check check (
    payload_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint provider_campaign_serializations_mapping_check check (
    pg_catalog.jsonb_typeof(step_mapping_json) = 'array'
  ),
  constraint provider_campaign_serializations_generation_check check ((desired_generation >= 1) is true),
  constraint provider_campaign_serializations_ack_check check ((
    acknowledged_at is null or acknowledged_at >= requested_at
  ) is true)
);

create index provider_campaign_serializations_campaign_idx
  on app.provider_campaign_serializations (provider_campaign_id, requested_at desc, id);

comment on table app.provider_campaign_serializations is
  'Immutable copy-payload history. Provider acceptance time is not proof of when old queued copy stopped being used, so this history exists separately from provider_campaigns.serialized_version_id, which is a convenient current projection only.';

create function private.guard_provider_campaign_serialization()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Provider campaign serializations are append-only.';
  end if;
  if new.id is distinct from old.id
    or new.provider_campaign_id is distinct from old.provider_campaign_id
    or new.campaign_id is distinct from old.campaign_id
    or new.transition_id is distinct from old.transition_id
    or new.source_version_id is distinct from old.source_version_id
    or new.payload_hash is distinct from old.payload_hash
    or new.step_mapping_json is distinct from old.step_mapping_json
    or new.desired_generation is distinct from old.desired_generation
    or new.requested_at is distinct from old.requested_at
    or (old.acknowledged_at is not null
      and new.acknowledged_at is distinct from old.acknowledged_at) then
    raise exception using errcode = '23514',
      message = 'Provider campaign serialization is immutable once acknowledged.';
  end if;
  return new;
end
$function$;

create trigger provider_campaign_serializations_immutable
  before update or delete on app.provider_campaign_serializations
  for each row execute function private.guard_provider_campaign_serialization();

-- ---------------------------------------------------------------------------
-- The ordered control owner
-- ---------------------------------------------------------------------------

create table app.provider_campaign_control_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_campaign_id uuid not null references app.provider_campaigns(id) on delete restrict,
  control_ordinal bigint not null,
  subject_kind text not null,
  subject_id uuid not null,
  operation text not null,
  request_hash text not null,
  desired_generation bigint not null,
  claim_token uuid,
  claim_generation bigint,
  lease_expires_at timestamptz,
  state text not null default 'queued',
  resolution text,
  projection text,
  external_id text,
  reason text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint provider_campaign_control_requests_pkey primary key (id),
  constraint provider_campaign_control_requests_ordinal_key
    unique (provider_campaign_id, control_ordinal),
  constraint provider_campaign_control_requests_ordinal_check
    check ((control_ordinal >= 1) is true),
  constraint provider_campaign_control_requests_generation_check
    check ((desired_generation >= 1) is true),
  constraint provider_campaign_control_requests_hash_check
    check (request_hash ~ '^[a-f0-9]{64}$'),
  constraint provider_campaign_control_requests_subject_kind_check check (
    subject_kind in (
      'provider_campaign_transition', 'send_release_batch', 'enrollment_control_transition'
    )
  ),
  constraint provider_campaign_control_requests_operation_check check (
    operation in (
      'create', 'update', 'configure_day', 'activate', 'pause',
      'leads_add', 'lead_stop', 'lead_resume'
    )
  ),
  -- The subject/operation compatibility matrix, mirroring subjectAllows in
  -- packages/domain. It is enforced here as well as at the boundary because a
  -- mismatched pair is what makes two different intents share one effect key:
  -- `update` and `configure_day` both derive `instantly_campaign_update`, and
  -- they are collision-free only because their subjects can never coincide.
  constraint provider_campaign_control_requests_subject_operation_check check ((
    (subject_kind = 'send_release_batch' and operation = 'leads_add')
    or (subject_kind = 'enrollment_control_transition'
      and operation in ('lead_stop', 'lead_resume'))
    or (subject_kind = 'provider_campaign_transition'
      and operation in ('create', 'update', 'configure_day', 'activate', 'pause'))
  ) is true),
  constraint provider_campaign_control_requests_state_check check (
    state in ('queued', 'claimed', 'settled', 'abandoned')
  ),
  constraint provider_campaign_control_requests_claim_check check ((
    (state = 'claimed' and claim_token is not null and claim_generation >= 1
      and lease_expires_at is not null)
    or (state <> 'claimed' and claim_token is null and claim_generation is null
      and lease_expires_at is null)
  ) is true),
  constraint provider_campaign_control_requests_resolution_check check (
    resolution is null
    or resolution in (
      'confirmed', 'absent', 'rejected_retryable', 'rejected_permanently',
      'ambiguous', 'not_dispatched'
    )
  ),
  constraint provider_campaign_control_requests_projection_check check (
    projection is null or projection in ('current', 'evidence_only')
  ),
  constraint provider_campaign_control_requests_reason_check check (
    reason is null
    or reason in (
      'readback', 'definite_rejection', 'provider_unknown',
      'readback_unknown', 'readback_mismatch', 'not_dispatched'
    )
  ),
  constraint provider_campaign_control_requests_settled_check check ((
    (state = 'settled' and resolution is not null and projection is not null
      and reason is not null and settled_at is not null)
    or (state <> 'settled' and resolution is null and projection is null
      and reason is null and settled_at is null)
  ) is true),
  constraint provider_campaign_control_requests_external_check check (
    external_id is null
    or (pg_catalog.btrim(external_id) <> '' and pg_catalog.length(external_id) <= 200)
  )
);

create index provider_campaign_control_requests_lane_idx
  on app.provider_campaign_control_requests (provider_campaign_id, control_ordinal);
create index provider_campaign_control_requests_open_idx
  on app.provider_campaign_control_requests (state, provider_campaign_id, control_ordinal)
  where state in ('queued', 'claimed');
create index provider_campaign_control_requests_subject_idx
  on app.provider_campaign_control_requests (subject_kind, subject_id);

comment on table app.provider_campaign_control_requests is
  'The ordered resource owner. Every campaign and lead mutation from launch, release, stop and reconcile enters this per-provider-campaign lane. The durable claim and generation serialize mutations across Inngest functions; function-local concurrency alone does not.';
comment on column app.provider_campaign_control_requests.projection is
  'Whether settlement projected current state or was retained as evidence only. A confirmed but superseded mutation is compensation liability, never a fresh activation permit.';

create function private.guard_provider_campaign_control_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Provider campaign control requests are append-only.';
  end if;
  if new.id is distinct from old.id
    or new.provider_campaign_id is distinct from old.provider_campaign_id
    or new.control_ordinal is distinct from old.control_ordinal
    or new.subject_kind is distinct from old.subject_kind
    or new.subject_id is distinct from old.subject_id
    or new.operation is distinct from old.operation
    or new.request_hash is distinct from old.request_hash
    or new.desired_generation is distinct from old.desired_generation
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '23514',
      message = 'Provider campaign control request inputs are immutable.';
  end if;
  if old.state = 'settled' and new.state is distinct from old.state then
    raise exception using errcode = '23514',
      message = 'Provider campaign control request is already settled.';
  end if;
  return new;
end
$function$;

create trigger provider_campaign_control_requests_immutable
  before update or delete on app.provider_campaign_control_requests
  for each row execute function private.guard_provider_campaign_control_request();

-- ---------------------------------------------------------------------------
-- Grants, RLS and backup classification
-- ---------------------------------------------------------------------------

alter table app.provider_campaigns enable row level security;
revoke all privileges on table app.provider_campaigns
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.provider_campaigns to provena_backup;
create policy provider_campaigns_backup_select on app.provider_campaigns
as permissive for select to provena_backup using (true);

alter table app.provider_campaign_transitions enable row level security;
revoke all privileges on table app.provider_campaign_transitions
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.provider_campaign_transitions to provena_backup;
create policy provider_campaign_transitions_backup_select on app.provider_campaign_transitions
as permissive for select to provena_backup using (true);

alter table app.provider_campaign_serializations enable row level security;
revoke all privileges on table app.provider_campaign_serializations
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.provider_campaign_serializations to provena_backup;
create policy provider_campaign_serializations_backup_select on app.provider_campaign_serializations
as permissive for select to provena_backup using (true);

alter table app.provider_campaign_control_requests enable row level security;
revoke all privileges on table app.provider_campaign_control_requests
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.provider_campaign_control_requests to provena_backup;
create policy provider_campaign_control_requests_backup_select on app.provider_campaign_control_requests
as permissive for select to provena_backup using (true);

revoke all privileges on function private.guard_provider_campaign_role()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.guard_provider_campaign_transition()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.guard_provider_campaign_transition_delete()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.guard_provider_campaign_serialization()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.guard_provider_campaign_control_request()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- Operator tasks
-- ---------------------------------------------------------------------------

-- Sending raises tasks about subjects the current vocabulary cannot name. Both
-- halves are widened together: widening only the function would make every such
-- insert fail on the table's own check.
alter table app.operator_tasks
  drop constraint operator_tasks_type_check;
alter table app.operator_tasks
  add constraint operator_tasks_type_check check (
    type in ('role_request_alert', 'post_approval_intro', 'pending_client_chase',
      'manual_triage', 'provider_failure', 'sending_attention')
  );

create or replace function private.raise_operator_task(
  p_type text,
  p_dedupe_key text,
  p_subject_type text,
  p_subject_id uuid,
  p_reason_code text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id uuid;
begin
  if p_type is null
    or p_type not in (
      'post_approval_intro', 'pending_client_chase', 'manual_triage',
      'provider_failure', 'sending_attention'
    )
    or p_dedupe_key is null
    or pg_catalog.btrim(p_dedupe_key) = ''
    or pg_catalog.length(p_dedupe_key) > 200
    or p_subject_type is null
    or p_subject_type not in (
      'outbox_event', 'provider_effect', 'sending_domain', 'sending_inbox',
      'provider_campaign', 'sequence_enrollment', 'webhook_inbox',
      'mailbox_send_ledger', 'provider_connection'
    )
    or p_subject_id is null
    or p_reason_code is null
    or p_reason_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode = '22023',
      message = 'Operator task input is invalid.';
  end if;
  insert into app.operator_tasks (type, status, dedupe_key)
  values (p_type, 'open', p_dedupe_key)
  on conflict (dedupe_key) where status = 'open' do nothing
  returning app.operator_tasks.id into task_id;
  if task_id is null then
    select task_row.id into task_id
    from app.operator_tasks as task_row
    where task_row.dedupe_key = p_dedupe_key
      and task_row.status = 'open';
  end if;
  return task_id;
end
$function$;

comment on function private.raise_operator_task(text, text, text, uuid, text) is
  'Widened for Sending subjects and the sending_attention type. The table check is widened in the same migration; otherwise a valid call would fail on insert.';

-- ---------------------------------------------------------------------------
-- Launch
-- ---------------------------------------------------------------------------

-- Publish's migration-3 body, unchanged in every gate and refusal, plus one
-- provider campaign and one immutable launch intent per ready mailbox.
--
-- No outbox row is appended. `private.claim_outbox_events` only considers rows
-- whose event_type appears in the calling dispatcher's allowlist, and the
-- 24-hour dead-letter sweep sits inside that same predicate — so an event no
-- dispatcher claims is never claimed AND never dead-lettered, accumulating as
-- permanently pending work that raises no operator task. The campaign-level
-- events are therefore appended by SND-06, in the change that registers their
-- consumer, not here.
--
-- Recreated rather than replaced because the OUT columns change.
drop function private.launch_campaign(uuid, uuid, uuid, bigint, uuid);
create or replace function private.launch_campaign(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (
  outcome text,
  unmet_gates text[],
  launched_campaign_status app.campaign_status,
  launched_lock_version bigint,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  projected_safe_to_send_at timestamptz,
  effective_daily_cap smallint,
  policy_minimum_warmup_hours integer,
  policy_minimum_health_score smallint,
  provider_campaign_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  campaign_record app.campaigns%rowtype;
  version_record app.campaign_versions%rowtype;
  inbox_record app.sending_inboxes%rowtype;
  policy_record record;
  gates text[] := array[]::text[];
  sendable_count integer := 0;
  resolved_cap smallint;
  safe_to_send timestamptz;
  previous_status app.campaign_status;
  published_members bigint;
  updated_lock_version bigint;
  created_provider_campaigns integer := 0;
  connection_id uuid;
  ready_inbox record;
  new_provider_campaign_id uuid;
begin
  select policy_row.* into policy_record
  from private.current_sending_policy() as policy_row;

  if not exists (
    select 1 from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text[], null::app.campaign_status,
      null::bigint, null::timestamptz, null::smallint, null::timestamptz, null::smallint,
      policy_record.minimum_warmup_hours, policy_record.minimum_health_score, null::integer;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::text[], null::app.campaign_status,
      null::bigint, null::timestamptz, null::smallint, null::timestamptz, null::smallint,
      policy_record.minimum_warmup_hours, policy_record.minimum_health_score, null::integer;
    return;
  end if;

  previous_status := campaign_record.status;

  if p_expected_lock_version is not null
    and campaign_record.lock_version <> p_expected_lock_version
  then
    return query select 'conflict'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score, null::integer;
    return;
  end if;

  if previous_status in ('launched', 'paused') then
    return query select 'already_launched'::text, array[]::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score, null::integer;
    return;
  end if;

  if previous_status = 'archived' then
    return query select 'campaign_archived'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score, null::integer;
    return;
  end if;

  select version_row.* into version_record
  from app.campaign_versions as version_row
  where version_row.id = campaign_record.current_version_id;

  -- The gate is the sequence, not the pointer at it.
  if not private.campaign_sequence_is_sendable(version_record.id) then
    gates := pg_catalog.array_append(gates, 'sequence_version');
  end if;

  -- How many of this Role's mailboxes can send today, and the one closest to
  -- ready for the refusal message.
  select pg_catalog.count(*)::integer into sendable_count
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = campaign_record.role_id
    and inbox_row.retired_at is null
    and inbox_row.warmup_enabled
    and inbox_row.warmup_status not in ('paused', 'failed', 'retired')
    and private.inbox_warmup_is_ready(
      inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,
      policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score,
      pg_catalog.transaction_timestamp()
    );

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = campaign_record.role_id
    and inbox_row.retired_at is null
  order by
    inbox_row.warmup_started_at desc nulls last,
    inbox_row.warmup_health_score desc nulls last,
    inbox_row.local_part collate pg_catalog."C"
  limit 1;

  if inbox_record.id is null then
    gates := pg_catalog.array_append(gates, 'sending_inbox');
  elsif sendable_count = 0 then
    safe_to_send := private.inbox_safe_to_send_at(
      inbox_record.warmup_started_at, policy_record.minimum_warmup_hours
    );

    if inbox_record.warmup_started_at is null then
      gates := pg_catalog.array_append(gates, 'warmup_not_started');
    elsif pg_catalog.transaction_timestamp() < safe_to_send then
      gates := pg_catalog.array_append(gates, 'warmup_time_floor');
    end if;

    if inbox_record.warmup_health_score is null then
      gates := pg_catalog.array_append(gates, 'warmup_health_unknown');
    elsif inbox_record.warmup_health_score < policy_record.minimum_health_score then
      gates := pg_catalog.array_append(gates, 'warmup_health');
    end if;

    if inbox_record.retired_at is not null
      or not inbox_record.warmup_enabled
      or inbox_record.warmup_status in ('paused', 'failed', 'retired')
    then
      gates := pg_catalog.array_append(gates, 'inbox_unusable');
    end if;
  else
    safe_to_send := private.inbox_safe_to_send_at(
      inbox_record.warmup_started_at, policy_record.minimum_warmup_hours
    );
  end if;

  -- Capacity is Provena's per-mailbox number times the mailboxes that can
  -- actually send today. A Role with nothing sendable has no capacity rather
  -- than a capacity of zero: zero would read as a measured throughput of none,
  -- and the difference matters to what the card tells the CPL.
  resolved_cap := case
    when sendable_count = 0 then null
    else (policy_record.inbox_daily_send_cap * sendable_count)::smallint
  end;

  if version_record.id is null
    or campaign_record.client_reviewed_version_id is null
    or campaign_record.client_reviewed_version_id <> version_record.id
  then
    gates := pg_catalog.array_append(gates, 'client_review');
  end if;

  select pg_catalog.count(*) into published_members
  from app.campaign_memberships as membership_row
  where membership_row.campaign_id = campaign_record.id
    and membership_row.status = 'email_eligible'::app.campaign_member_status;

  if published_members = 0 then
    gates := pg_catalog.array_append(gates, 'published_members');
  end if;

  if pg_catalog.array_length(gates, 1) is not null then
    return query select 'blocked'::text, gates, previous_status, campaign_record.lock_version,
      inbox_record.warmup_started_at, inbox_record.warmup_health_score, safe_to_send,
      resolved_cap, policy_record.minimum_warmup_hours, policy_record.minimum_health_score, null::integer;
    return;
  end if;

  update app.campaigns as campaign_row
  set
    status = 'launched'::app.campaign_status,
    launched_version_id = version_record.id,
    launched_at = pg_catalog.transaction_timestamp(),
    lock_version = campaign_row.lock_version + 1
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  -- One provider campaign per mailbox that can send today, each in `queued`
  -- with its own immutable launch intent. The provider is not contacted here
  -- and no outbox row is appended; see the note above this function.
  --
  -- A mailbox with no provider connection is skipped rather than given an
  -- invented one. It reaches the provider later through the join path, which is
  -- the same route a mailbox added after launch takes.
  for ready_inbox in
    select inbox_row.id, inbox_row.email, inbox_row.provider_connection_id
    from app.sending_inboxes as inbox_row
    join app.sending_domains as domain_row
      on domain_row.id = inbox_row.sending_domain_id
    where domain_row.role_id = campaign_record.role_id
      and inbox_row.retired_at is null
      and inbox_row.warmup_enabled
      and inbox_row.warmup_status not in ('paused', 'failed', 'retired')
      and inbox_row.provider_connection_id is not null
      and private.inbox_warmup_is_ready(
        inbox_row.warmup_started_at,
        inbox_row.warmup_health_score,
        policy_record.minimum_warmup_hours,
        policy_record.minimum_health_score,
        pg_catalog.transaction_timestamp()
      )
    order by inbox_row.id
  loop
    connection_id := ready_inbox.provider_connection_id;

    insert into app.provider_campaigns (
      campaign_id, role_id, company_id, sending_inbox_id,
      provider_connection_id, launch_state, desired_state, desired_generation
    )
    values (
      campaign_record.id, campaign_record.role_id, campaign_record.company_id,
      ready_inbox.id, connection_id, 'queued', 'inactive', 1
    )
    returning app.provider_campaigns.id into new_provider_campaign_id;

    insert into app.provider_campaign_transitions (
      provider_campaign_id, campaign_id, role_id, company_id,
      kind, step, state, desired_generation, request_hash, inputs_json,
      created_by_member_id
    )
    values (
      new_provider_campaign_id, campaign_record.id, campaign_record.role_id,
      campaign_record.company_id, 'launch', 'create', 'pending', 1,
      pg_catalog.encode(
        extensions.digest(
          'launch|1|' || new_provider_campaign_id::text || '|'
            || version_record.id::text || '|' || ready_inbox.id::text
            || '|' || ready_inbox.email::text,
          'sha256'
        ),
        'hex'
      ),
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'targetState', 'active',
        'campaignVersionId', version_record.id,
        'sendingInboxId', ready_inbox.id,
        'mailboxAddress', ready_inbox.email::text,
        'desiredGeneration', 1
      ),
      p_actor_member_id
    );

    created_provider_campaigns := created_provider_campaigns + 1;
  end loop;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'campaign.launched', 'campaign', campaign_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('status', previous_status),
    pg_catalog.jsonb_build_object(
      'status', 'launched',
      'publishedMembers', published_members,
      'sendableInboxes', sendable_count,
      'providerCampaigns', created_provider_campaigns
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'launched'::text, array[]::text[], 'launched'::app.campaign_status,
    updated_lock_version, inbox_record.warmup_started_at, inbox_record.warmup_health_score,
    safe_to_send, resolved_cap, policy_record.minimum_warmup_hours,
    policy_record.minimum_health_score, created_provider_campaigns;
end
$function$;

create or replace function private.pause_campaign(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  lock_version bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  campaign_record app.campaigns%rowtype;
  updated_lock_version bigint;
  target_campaign record;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid,
      null::app.campaign_status, null::bigint;
    return;
  end if;

  if p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid,
      null::app.campaign_status, null::bigint;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::uuid,
      null::app.campaign_status, null::bigint;
    return;
  end if;

  if p_expected_lock_version is not null
    and campaign_record.lock_version <> p_expected_lock_version
  then
    return query select 'conflict'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version;
    return;
  end if;

  if campaign_record.status <> 'launched'::app.campaign_status then
    return query select 'not_launched'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version;
    return;
  end if;

  update app.campaigns as campaign_row
  set
    status = 'paused'::app.campaign_status,
    lock_version = campaign_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  -- One immutable intent per live provider campaign of this Role. The desired
  -- generation advances so a control still in flight for the previous
  -- generation cannot settle as current. No provider is contacted and no outbox
  -- row is appended; SND-06 registers the consumer and the event together.
  for target_campaign in
    select provider_row.id, provider_row.desired_generation + 1 as next_generation
    from app.provider_campaigns as provider_row
    where provider_row.campaign_id = campaign_record.id
      and provider_row.retired_at is null
      and provider_row.launch_state not in ('stopped', 'failed')
    order by provider_row.id
    for update
  loop
    update app.provider_campaigns as provider_row
    set desired_generation = target_campaign.next_generation,
      desired_state = 'paused',
      lock_version = provider_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where provider_row.id = target_campaign.id;

    insert into app.provider_campaign_transitions (
      provider_campaign_id, campaign_id, role_id, company_id,
      kind, step, state, desired_generation, request_hash, inputs_json,
      created_by_member_id
    )
    values (
      target_campaign.id, campaign_record.id, campaign_record.role_id,
      campaign_record.company_id, 'pause', 'pause', 'pending',
      target_campaign.next_generation,
      pg_catalog.encode(
        extensions.digest(
          'pause|' || target_campaign.next_generation::text || '|'
            || target_campaign.id::text,
          'sha256'
        ),
        'hex'
      ),
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'targetState', 'paused',
        'desiredGeneration', target_campaign.next_generation
      ),
      p_actor_member_id
    );
  end loop;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'campaign.paused', 'campaign', campaign_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('status', campaign_record.status),
    pg_catalog.jsonb_build_object('status', 'paused'),
    pg_catalog.transaction_timestamp()
  );

  return query select 'paused'::text, campaign_record.id,
    'paused'::app.campaign_status, updated_lock_version;
end
$function$;


create or replace function private.resume_campaign(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_expected_lock_version bigint,
  p_expected_version_id uuid,
  p_review jsonb,
  p_correlation_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  lock_version bigint,
  launched_version_id uuid,
  client_reviewed_version_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  campaign_record app.campaigns%rowtype;
  attests boolean;
  reviewed_version_id uuid;
  reviewed_by_member_id uuid;
  reviewed_at timestamptz;
  updated_lock_version bigint;
  target_campaign record;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  -- `p_review` is either absent or an object stating the attestation. The
  -- missing-key case is spelled out rather than left to a null comparison,
  -- because a guard that evaluates to null is a guard that does not fire.
  if p_correlation_id is null
    or (p_review is not null
      and (pg_catalog.jsonb_typeof(p_review) <> 'object'
        or coalesce(
          pg_catalog.jsonb_typeof(p_review -> 'clientReviewed'), 'null'
        ) <> 'boolean'))
  then
    return query select 'invalid_request'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  attests := coalesce((p_review ->> 'clientReviewed')::boolean, false);

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  if campaign_record.current_version_id is distinct from p_expected_version_id
    or (p_expected_lock_version is not null
      and campaign_record.lock_version <> p_expected_lock_version)
  then
    return query select 'conflict'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  if campaign_record.status <> 'paused'::app.campaign_status then
    return query select 'not_paused'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  -- The version about to go live is the one that has to be sendable, whether
  -- or not the pause was used to change it.
  if not private.campaign_sequence_is_sendable(
    campaign_record.current_version_id
  ) then
    return query select 'sequence_not_sendable'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  if not attests
    and campaign_record.current_version_id
      is distinct from campaign_record.launched_version_id
  then
    return query select 'client_review_required'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  if attests then
    reviewed_version_id := campaign_record.current_version_id;
    reviewed_by_member_id := p_actor_member_id;
    reviewed_at := pg_catalog.transaction_timestamp();
  else
    -- The unedited resume: the attestation already names the version going
    -- live, so it is left alone rather than restamped with today's date and
    -- whoever pressed the button.
    reviewed_version_id := campaign_record.client_reviewed_version_id;
    reviewed_by_member_id := campaign_record.client_reviewed_by_member_id;
    reviewed_at := campaign_record.client_reviewed_at;
  end if;

  update app.campaigns as campaign_row
  set
    status = 'launched'::app.campaign_status,
    launched_version_id = campaign_record.current_version_id,
    client_reviewed_version_id = reviewed_version_id,
    client_reviewed_by_member_id = reviewed_by_member_id,
    client_reviewed_at = reviewed_at,
    lock_version = campaign_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  -- One immutable intent per live provider campaign of this Role. The desired
  -- generation advances so a control still in flight for the previous
  -- generation cannot settle as current. No provider is contacted and no outbox
  -- row is appended; SND-06 registers the consumer and the event together.
  for target_campaign in
    select provider_row.id, provider_row.desired_generation + 1 as next_generation
    from app.provider_campaigns as provider_row
    where provider_row.campaign_id = campaign_record.id
      and provider_row.retired_at is null
      and provider_row.launch_state not in ('stopped', 'failed')
    order by provider_row.id
    for update
  loop
    update app.provider_campaigns as provider_row
    set desired_generation = target_campaign.next_generation,
      desired_state = 'active',
      lock_version = provider_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where provider_row.id = target_campaign.id;

    insert into app.provider_campaign_transitions (
      provider_campaign_id, campaign_id, role_id, company_id,
      kind, step, state, desired_generation, request_hash, inputs_json,
      created_by_member_id
    )
    values (
      target_campaign.id, campaign_record.id, campaign_record.role_id,
      campaign_record.company_id, 'resume', 'update', 'pending',
      target_campaign.next_generation,
      pg_catalog.encode(
        extensions.digest(
          'resume|' || target_campaign.next_generation::text || '|'
            || target_campaign.id::text,
          'sha256'
        ),
        'hex'
      ),
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'targetState', 'active',
        'desiredGeneration', target_campaign.next_generation
      ),
      p_actor_member_id
    );
  end loop;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'campaign.resumed', 'campaign', campaign_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'status', campaign_record.status,
      'launchedVersionId', campaign_record.launched_version_id
    ),
    pg_catalog.jsonb_build_object(
      'status', 'launched',
      'launchedVersionId', campaign_record.current_version_id,
      'clientReviewRecorded', attests
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'resumed'::text, campaign_record.id,
    'launched'::app.campaign_status, updated_lock_version,
    campaign_record.current_version_id, reviewed_version_id;
end
$function$;


comment on function private.launch_campaign(uuid, uuid, uuid, bigint, uuid) is
  'Publish migration-3 launch, unchanged in every gate and refusal, plus one queued provider campaign and one immutable launch intent per ready mailbox. Contacts no provider and appends no outbox row.';
comment on function private.pause_campaign(uuid, uuid, uuid, bigint, uuid) is
  'Stop a launched campaign so its copy can be edited; the launched and reviewed pointers are left where they are. Appends one pause intent per live provider campaign and advances its desired generation.';

revoke all privileges on function private.launch_campaign(uuid, uuid, uuid, bigint, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.launch_campaign(uuid, uuid, uuid, bigint, uuid) to provena_web;

-- ---------------------------------------------------------------------------
-- The ordered control owner: enqueue, claim, settle
-- ---------------------------------------------------------------------------

-- Enqueue is worker-only and allocates the next ordinal under the owner row, so
-- two producers cannot mint the same slot. Replay of the same request id returns
-- the row it already wrote, and a different payload under that id is refused
-- rather than silently re-scoped.
create function private.enqueue_provider_campaign_control(
  p_request_id uuid,
  p_provider_campaign_id uuid,
  p_subject_kind text,
  p_subject_id uuid,
  p_operation text,
  p_request_hash text,
  p_desired_generation bigint
)
returns table (outcome text, control_ordinal bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  owner_row app.provider_campaigns%rowtype;
  existing app.provider_campaign_control_requests%rowtype;
  allocated bigint;
  subject_relation text;
  subject_exists boolean;
begin
  if p_request_id is null
    or p_provider_campaign_id is null
    or p_subject_kind is null
    or p_subject_id is null
    or p_operation is null
    or p_request_hash is null
    or p_request_hash !~ '^[a-f0-9]{64}$'
    or p_desired_generation is null
    or p_desired_generation < 1 then
    raise exception using errcode = '22023',
      message = 'Control request input is invalid.';
  end if;

  select request_row.* into existing
  from app.provider_campaign_control_requests as request_row
  where request_row.id = p_request_id;

  if existing.id is not null then
    if existing.provider_campaign_id <> p_provider_campaign_id
      or existing.subject_kind <> p_subject_kind
      or existing.subject_id <> p_subject_id
      or existing.operation <> p_operation
      or existing.request_hash <> p_request_hash
      or existing.desired_generation <> p_desired_generation then
      return query select 'fingerprint_conflict'::text, null::bigint;
      return;
    end if;
    return query select 'replayed'::text, existing.control_ordinal;
    return;
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = p_provider_campaign_id
  for no key update;

  if owner_row.id is null then
    return query select 'not_found'::text, null::bigint;
    return;
  end if;

  -- `subject_id` is polymorphic across three tables, so it can carry no foreign
  -- key. Without this it was taken entirely on trust, and a control request
  -- naming a subject that does not exist would be enqueued, claimed, and only
  -- discovered when a worker tried to reload it.
  --
  -- Every kind is checked, not the one whose table happens to exist today: a
  -- rule covering one of three reads as coverage while providing almost none.
  -- The two tables M10 and M11 add are resolved at run time, so a subject kind
  -- whose table this schema revision does not yet have is refused rather than
  -- silently unchecked.
  subject_relation := case p_subject_kind
    when 'provider_campaign_transition' then 'app.provider_campaign_transitions'
    when 'send_release_batch' then 'app.send_release_batches'
    when 'enrollment_control_transition' then 'app.enrollment_control_transitions'
  end;

  if pg_catalog.to_regclass(subject_relation) is null then
    return query select 'subject_kind_unavailable'::text, null::bigint;
    return;
  end if;

  execute pg_catalog.format(
    'select pg_catalog.count(*) > 0 from %s as subject where subject.id = $1',
    subject_relation
  )
  into subject_exists
  using p_subject_id;

  if not subject_exists then
    return query select 'subject_missing'::text, null::bigint;
    return;
  end if;

  -- Existence is all the other two kinds can be checked for here, because M9
  -- cannot know what column relates them to a provider campaign. This kind it
  -- owns, so it is also checked for scope: a transition belonging to a
  -- different provider campaign is not this lane's subject.
  if p_subject_kind = 'provider_campaign_transition'
    and not exists (
      select 1 from app.provider_campaign_transitions as transition_row
      where transition_row.id = p_subject_id
        and transition_row.provider_campaign_id = p_provider_campaign_id
    ) then
    return query select 'subject_scope_mismatch'::text, null::bigint;
    return;
  end if;

  allocated := owner_row.next_control_ordinal;
  update app.provider_campaigns as provider_row
  set next_control_ordinal = allocated + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_row.id = owner_row.id;

  insert into app.provider_campaign_control_requests (
    id, provider_campaign_id, control_ordinal, subject_kind, subject_id,
    operation, request_hash, desired_generation
  )
  values (
    p_request_id, p_provider_campaign_id, allocated, p_subject_kind, p_subject_id,
    p_operation, p_request_hash, p_desired_generation
  );

  return query select 'enqueued'::text, allocated;
end
$function$;

comment on function private.enqueue_provider_campaign_control(uuid, uuid, text, uuid, text, text, bigint) is
  'Allocates the next ordinal in a provider campaign''s control lane under the owner row. Replay returns the original ordinal; a changed payload under the same id is refused.';

-- Claim acquires the resource owner and the fenced effect together, which is
-- what the application-side fence carries as its owner/effect pair. A request
-- whose lane predecessor is unresolved is refused rather than overtaken: the
-- lane is ordered, and skipping is how two mutations reach the provider out of
-- sequence.
create function private.claim_provider_campaign_control(
  p_request_id uuid,
  p_owner_token uuid,
  p_effect_token uuid,
  p_lease_seconds integer
)
returns table (
  outcome text,
  owner_token uuid,
  owner_generation bigint,
  effect_token uuid,
  effect_generation bigint,
  acquired_at timestamptz,
  expires_at timestamptz,
  mode text,
  resolution text,
  projection text,
  external_id text,
  reason text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_row app.provider_campaign_control_requests%rowtype;
  owner_row app.provider_campaigns%rowtype;
  effect record;
  effect_key text;
  effect_name text;
  owner_generation_value bigint;
  now_at timestamptz := pg_catalog.transaction_timestamp();
  lease_until timestamptz;
begin
  if p_request_id is null
    or p_owner_token is null
    or p_effect_token is null
    or p_lease_seconds is null
    or p_lease_seconds < 30
    or p_lease_seconds > 3600 then
    raise exception using errcode = '22023',
      message = 'Control claim input is invalid.';
  end if;

  select control_row.* into request_row
  from app.provider_campaign_control_requests as control_row
  where control_row.id = p_request_id
  for update;

  if request_row.id is null then
    return query select 'missing'::text, null::uuid, null::bigint, null::uuid,
      null::bigint, null::timestamptz, null::timestamptz, null::text, null::text,
      null::text, null::text, null::text;
    return;
  end if;

  if request_row.state = 'settled' then
    return query select 'completed'::text, null::uuid, null::bigint, null::uuid,
      null::bigint, null::timestamptz, null::timestamptz, null::text,
      request_row.resolution, request_row.projection, request_row.external_id,
      request_row.reason;
    return;
  end if;

  if request_row.state = 'abandoned' then
    return query select 'stale'::text, null::uuid, null::bigint, null::uuid,
      null::bigint, null::timestamptz, null::timestamptz, null::text, null::text,
      null::text, null::text, null::text;
    return;
  end if;

  if request_row.state = 'claimed'
    and request_row.lease_expires_at > now_at then
    return query select 'in_flight'::text, null::uuid, null::bigint, null::uuid,
      null::bigint, null::timestamptz, null::timestamptz, null::text, null::text,
      null::text, null::text, null::text;
    return;
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = request_row.provider_campaign_id
  for no key update;

  -- The lane is ordered. An earlier unsettled request in the same lane must
  -- resolve first; overtaking it is how two mutations reach the provider out of
  -- sequence, which no amount of per-function concurrency can undo afterwards.
  if exists (
    select 1
    from app.provider_campaign_control_requests as earlier_row
    where earlier_row.provider_campaign_id = request_row.provider_campaign_id
      and earlier_row.control_ordinal < request_row.control_ordinal
      and earlier_row.state in ('queued', 'claimed')
  ) then
    return query select 'predecessor_unresolved'::text, null::uuid, null::bigint,
      null::uuid, null::bigint, null::timestamptz, null::timestamptz, null::text,
      null::text, null::text, null::text, null::text;
    return;
  end if;

  -- A control minted for a superseded generation must not act. This is the
  -- check that stops a late Resume from reactivating a campaign a later Pause
  -- already owns.
  if request_row.desired_generation <> owner_row.desired_generation then
    -- Abandon it rather than leaving it queued. A superseded request can never
    -- be claimed and has no settlement path, so a queued one would block every
    -- successor in its lane through the predecessor check above -- the ordering
    -- rule turning into a deadlock the moment a Pause overtakes a Resume.
    update app.provider_campaign_control_requests as control_row
    set state = 'abandoned', updated_at = now_at
    where control_row.id = request_row.id;
    return query select 'stale'::text, null::uuid, null::bigint, null::uuid,
      null::bigint, null::timestamptz, null::timestamptz, null::text, null::text,
      null::text, null::text, null::text;
    return;
  end if;

  effect_name := case request_row.operation
    when 'create' then 'instantly_campaign_create'
    when 'update' then 'instantly_campaign_update'
    when 'configure_day' then 'instantly_campaign_update'
    when 'activate' then 'instantly_campaign_activate'
    when 'pause' then 'instantly_campaign_pause'
    when 'leads_add' then 'instantly_leads_add'
    when 'lead_stop' then 'instantly_lead_stop'
    when 'lead_resume' then 'instantly_lead_resume'
  end;
  effect_key := 'v1|' || effect_name || '|' || request_row.subject_id::text;

  select * into effect
  from private.claim_provider_effect_fenced(
    'provider_effect:instantly', effect_key, effect_key, p_lease_seconds,
    p_effect_token
  );

  if effect.outcome in ('fingerprint_conflict', 'unfenced_conflict') then
    return query select 'fingerprint_conflict'::text, null::uuid, null::bigint,
      null::uuid, null::bigint, null::timestamptz, null::timestamptz, null::text,
      null::text, null::text, null::text, null::text;
    return;
  end if;

  if effect.outcome = 'in_flight' then
    return query select 'in_flight'::text, null::uuid, null::bigint, null::uuid,
      null::bigint, null::timestamptz, null::timestamptz, null::text, null::text,
      null::text, null::text, null::text;
    return;
  end if;

  owner_generation_value := coalesce(owner_row.owner_claim_generation, 0) + 1;
  lease_until := now_at + pg_catalog.make_interval(secs => p_lease_seconds);

  update app.provider_campaigns as provider_row
  set owner_claim_token = p_owner_token,
    owner_claim_generation = owner_generation_value,
    owner_lease_expires_at = lease_until,
    updated_at = now_at
  where provider_row.id = owner_row.id;

  update app.provider_campaign_control_requests as control_row
  set state = 'claimed',
    claim_token = p_owner_token,
    claim_generation = owner_generation_value,
    lease_expires_at = lease_until,
    updated_at = now_at
  where control_row.id = request_row.id;

  -- An effect that is already completed or permanently failed, or that was
  -- taken over from an expired holder, may only be reconciled: the provider may
  -- already have acted, so performing again could duplicate a mutation.
  return query select 'claimed'::text, p_owner_token, owner_generation_value,
    p_effect_token, effect.claim_generation, now_at, lease_until,
    case
      when effect.outcome = 'claimed' then 'perform'
      else 'reconcile'
    end,
    null::text, null::text, null::text, null::text;
end
$function$;

comment on function private.claim_provider_campaign_control(uuid, uuid, uuid, integer) is
  'Acquires the ordered resource owner and the fenced effect together. Refuses to overtake an unresolved lane predecessor or to act for a superseded generation. A taken-over or already-terminal effect claims in reconcile mode only.';

-- Settlement writes the effect, the queue row and the business projection in
-- one transaction. Both fences must still be current: the owner's, and the
-- effect's. A superseded holder is told it is stale and changes nothing.
create function private.settle_provider_campaign_control(
  p_request_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_effect_token uuid,
  p_effect_generation bigint,
  p_resolution text,
  p_reason text,
  p_external_id text
)
returns table (outcome text, projection text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_row app.provider_campaign_control_requests%rowtype;
  owner_row app.provider_campaigns%rowtype;
  effect_key text;
  effect_name text;
  effect_state text;
  effect_code text;
  fenced boolean;
  projected text;
  now_at timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_request_id is null
    or p_owner_token is null
    or p_owner_generation is null
    or p_owner_generation < 1
    or p_effect_token is null
    or p_effect_generation is null
    or p_effect_generation < 1
    or p_resolution is null
    or p_resolution not in (
      'confirmed', 'absent', 'rejected_retryable', 'rejected_permanently',
      'ambiguous', 'not_dispatched'
    )
    or p_reason is null
    or p_reason not in (
      'readback', 'definite_rejection', 'provider_unknown',
      'readback_unknown', 'readback_mismatch', 'not_dispatched'
    )
    or (p_external_id is not null and (
      pg_catalog.btrim(p_external_id) = ''
      or pg_catalog.length(p_external_id) > 200)) then
    raise exception using errcode = '22023',
      message = 'Control settlement input is invalid.';
  end if;

  select control_row.* into request_row
  from app.provider_campaign_control_requests as control_row
  where control_row.id = p_request_id
  for update;

  if request_row.id is null then
    return query select 'missing'::text, null::text;
    return;
  end if;

  -- Replay of the exact settlement returns what was written, so a lost response
  -- does not become a second settlement.
  if request_row.state = 'settled' then
    if request_row.claim_token is null
      and request_row.resolution = p_resolution
      and request_row.reason = p_reason then
      return query select 'settled'::text, request_row.projection;
    else
      return query select 'stale'::text, null::text;
    end if;
    return;
  end if;

  if request_row.state <> 'claimed'
    or request_row.claim_token is distinct from p_owner_token
    or request_row.claim_generation <> p_owner_generation then
    return query select 'stale'::text, null::text;
    return;
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = request_row.provider_campaign_id
  for no key update;

  if owner_row.owner_claim_token is distinct from p_owner_token
    or owner_row.owner_claim_generation <> p_owner_generation then
    return query select 'stale'::text, null::text;
    return;
  end if;

  effect_name := case request_row.operation
    when 'create' then 'instantly_campaign_create'
    when 'update' then 'instantly_campaign_update'
    when 'configure_day' then 'instantly_campaign_update'
    when 'activate' then 'instantly_campaign_activate'
    when 'pause' then 'instantly_campaign_pause'
    when 'leads_add' then 'instantly_leads_add'
    when 'lead_stop' then 'instantly_lead_stop'
    when 'lead_resume' then 'instantly_lead_resume'
  end;
  effect_key := 'v1|' || effect_name || '|' || request_row.subject_id::text;

  if p_resolution = 'confirmed' then
    effect_state := 'completed';
    effect_code := null;
  elsif p_resolution = 'ambiguous' then
    effect_state := 'ambiguous';
    effect_code := 'ambiguous';
  else
    effect_state := 'failed';
    effect_code := p_resolution;
  end if;

  select private.settle_provider_effect_fenced(
    'provider_effect:instantly', effect_key, p_effect_token, p_effect_generation,
    effect_state, p_external_id, 'provider_campaign', effect_code
  ) into fenced;

  if not fenced then
    return query select 'stale'::text, null::text;
    return;
  end if;

  -- A confirmed mutation for a generation the owner has since moved past is
  -- retained as evidence for compensation, never projected as current state.
  projected := case
    when p_resolution = 'confirmed'
      and request_row.desired_generation = owner_row.desired_generation
      then 'current'
    else 'evidence_only'
  end;

  update app.provider_campaign_control_requests as control_row
  set state = 'settled',
    claim_token = null,
    claim_generation = null,
    lease_expires_at = null,
    resolution = p_resolution,
    projection = projected,
    external_id = p_external_id,
    reason = p_reason,
    settled_at = now_at,
    updated_at = now_at
  where control_row.id = request_row.id;

  update app.provider_campaigns as provider_row
  set owner_claim_token = null,
    owner_claim_generation = null,
    owner_lease_expires_at = null,
    last_reconciled_at = now_at,
    updated_at = now_at
  where provider_row.id = owner_row.id;

  return query select 'settled'::text, projected;
end
$function$;

comment on function private.settle_provider_campaign_control(uuid, uuid, bigint, uuid, bigint, text, text, text) is
  'Atomically settles the fenced effect, the queue row and the projection. Requires both the owner and effect fences to be current. A confirmed result for a superseded generation is retained as evidence_only, never projected as current.';

-- ---------------------------------------------------------------------------
-- Worker transition writers
-- ---------------------------------------------------------------------------

create function private.record_provider_campaign_created(
  p_transition_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_external_id text,
  p_version_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  transition_row app.provider_campaign_transitions%rowtype;
  owner_row app.provider_campaigns%rowtype;
  mapping_id uuid;
begin
  if p_transition_id is null
    or p_owner_token is null
    or p_owner_generation is null
    or p_owner_generation < 1
    or p_external_id is null
    or pg_catalog.btrim(p_external_id) = ''
    or pg_catalog.length(p_external_id) > 200
    or p_version_id is null then
    raise exception using errcode = '22023',
      message = 'Provider campaign creation input is invalid.';
  end if;

  select row_value.* into transition_row
  from app.provider_campaign_transitions as row_value
  where row_value.id = p_transition_id;

  if transition_row.id is null then
    return 'not_found';
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = transition_row.provider_campaign_id
  for no key update;

  if owner_row.owner_claim_token is distinct from p_owner_token
    or owner_row.owner_claim_generation <> p_owner_generation
    or transition_row.desired_generation <> owner_row.desired_generation then
    return 'stale';
  end if;

  -- I6. The provider campaign id, once known, never changes.
  if owner_row.provider_mapping_id is not null then
    return 'stale';
  end if;

  insert into app.provider_object_mappings (
    provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at, last_synced_at
  )
  values (
    owner_row.provider_connection_id, 'campaign', 'provider_campaign',
    owner_row.id, p_external_id, '{}'::jsonb,
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
  )
  on conflict (provider_connection_id, object_type, external_id) do update
  set last_synced_at = pg_catalog.transaction_timestamp()
  returning app.provider_object_mappings.id into mapping_id;

  update app.provider_campaigns as provider_row
  set provider_mapping_id = mapping_id,
    serialized_version_id = p_version_id,
    serialized_at = pg_catalog.transaction_timestamp(),
    launch_state = 'created',
    observed_state = 'inactive',
    observed_generation = owner_row.desired_generation,
    last_reconciled_at = pg_catalog.transaction_timestamp(),
    lock_version = provider_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_row.id = owner_row.id;

  return 'recorded';
end
$function$;

create function private.record_provider_campaign_transition(
  p_transition_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_step text,
  p_state text,
  p_failure_code text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  transition_row app.provider_campaign_transitions%rowtype;
  owner_row app.provider_campaigns%rowtype;
  next_launch_state text;
begin
  if p_transition_id is null
    or p_owner_token is null
    or p_owner_generation is null
    or p_owner_generation < 1
    or p_step is null
    or p_step not in ('create', 'serialise', 'configure_day', 'verify_day', 'activate', 'pause', 'update')
    or p_state is null
    or p_state not in ('running', 'ambiguous', 'done', 'failed')
    or (p_state = 'failed' and (
      p_failure_code is null or p_failure_code !~ '^[a-z0-9][a-z0-9_]{0,63}$'))
    or (p_state <> 'failed' and p_failure_code is not null) then
    raise exception using errcode = '22023',
      message = 'Provider campaign transition input is invalid.';
  end if;

  select row_value.* into transition_row
  from app.provider_campaign_transitions as row_value
  where row_value.id = p_transition_id
  for update;

  if transition_row.id is null then
    return 'not_found';
  end if;

  if transition_row.state in ('done', 'failed', 'superseded') then
    return 'stale';
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = transition_row.provider_campaign_id
  for no key update;

  if owner_row.owner_claim_token is distinct from p_owner_token
    or owner_row.owner_claim_generation <> p_owner_generation then
    return 'stale';
  end if;

  -- A transition minted for a generation the campaign has moved past records
  -- its own outcome but never moves the campaign's state.
  if transition_row.desired_generation <> owner_row.desired_generation then
    update app.provider_campaign_transitions as row_value
    set state = 'superseded',
      settled_at = pg_catalog.transaction_timestamp()
    where row_value.id = transition_row.id;
    return 'stale';
  end if;

  update app.provider_campaign_transitions as row_value
  set step = row_value.step,
    state = p_state,
    failure_code = p_failure_code,
    settled_at = case
      when p_state in ('done', 'failed') then pg_catalog.transaction_timestamp()
      else null
    end
  where row_value.id = transition_row.id;

  next_launch_state := case
    when p_state = 'failed' then 'failed'
    when p_state = 'ambiguous' then owner_row.launch_state
    when p_step = 'activate' and p_state = 'done' then 'live'
    when p_step = 'pause' and p_state = 'done' then 'paused'
    when p_step = 'create' and p_state = 'done' then 'created'
    when p_step = 'activate' then 'activating'
    when p_step = 'pause' then 'pausing'
    else owner_row.launch_state
  end;

  update app.provider_campaigns as provider_row
  set launch_state = next_launch_state,
    observed_generation = owner_row.desired_generation,
    observed_state = case
      when next_launch_state = 'live' then 'active'
      when next_launch_state = 'paused' then 'paused'
      else provider_row.observed_state
    end,
    last_reconciled_at = pg_catalog.transaction_timestamp(),
    lock_version = provider_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_row.id = owner_row.id;

  return 'recorded';
end
$function$;

create function private.list_provider_campaigns_for_reconcile(p_limit integer)
returns table (
  provider_campaign_id uuid,
  campaign_id uuid,
  role_id uuid,
  company_id uuid,
  sending_inbox_id uuid,
  launch_state text,
  desired_generation bigint,
  observed_generation bigint,
  authorization_state text,
  last_reconciled_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select provider_row.id, provider_row.campaign_id, provider_row.role_id,
    provider_row.company_id, provider_row.sending_inbox_id,
    provider_row.launch_state, provider_row.desired_generation,
    provider_row.observed_generation, provider_row.authorization_state,
    provider_row.last_reconciled_at
  from app.provider_campaigns as provider_row
  where provider_row.retired_at is null
    and provider_row.launch_state not in ('stopped', 'failed')
  order by provider_row.last_reconciled_at asc nulls first, provider_row.id
  limit least(greatest(coalesce(p_limit, 1), 1), 200);
$function$;

comment on function private.list_provider_campaigns_for_reconcile(integer) is
  'Worker-only reconciliation scan, oldest observation first. Carries identifiers and states only.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.claim_provider_effect_fenced(text, text, text, integer, uuid),
  private.settle_provider_effect_fenced(text, text, uuid, bigint, text, text, text, text),
  private.release_provider_effect_fenced(text, text, uuid, bigint),
  private.enqueue_provider_campaign_control(uuid, uuid, text, uuid, text, text, bigint),
  private.claim_provider_campaign_control(uuid, uuid, uuid, integer),
  private.settle_provider_campaign_control(uuid, uuid, bigint, uuid, bigint, text, text, text),
  private.record_provider_campaign_created(uuid, uuid, bigint, text, uuid),
  private.record_provider_campaign_transition(uuid, uuid, bigint, text, text, text),
  private.list_provider_campaigns_for_reconcile(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function
  private.claim_provider_effect_fenced(text, text, text, integer, uuid),
  private.settle_provider_effect_fenced(text, text, uuid, bigint, text, text, text, text),
  private.release_provider_effect_fenced(text, text, uuid, bigint),
  private.enqueue_provider_campaign_control(uuid, uuid, text, uuid, text, text, bigint),
  private.claim_provider_campaign_control(uuid, uuid, uuid, integer),
  private.settle_provider_campaign_control(uuid, uuid, bigint, uuid, bigint, text, text, text),
  private.record_provider_campaign_created(uuid, uuid, bigint, text, uuid),
  private.record_provider_campaign_transition(uuid, uuid, bigint, text, text, text),
  private.list_provider_campaigns_for_reconcile(integer)
to provena_worker;

-- ---------------------------------------------------------------------------
-- Day authorization
-- ---------------------------------------------------------------------------

-- The pinned day must be a real mailbox/day the ledger actually holds. M8 owns
-- that row; M9 only reads it and compares it against what the provider read
-- back. No window arithmetic happens here -- recomputing it would put the same
-- DST reasoning in a third place.
alter table app.provider_campaigns
  add constraint provider_campaigns_authorized_day_fkey
  foreign key (sending_inbox_id, authorized_ledger_day)
  references app.mailbox_send_ledger (sending_inbox_id, policy_day)
  on delete restrict;

-- Turns a provider readback into a confirmed authorization, or refuses.
--
-- Every refusal is a distinct outcome rather than a boolean, because "we
-- checked and the day is closed" and "we have no idea what has been sent" are
-- different facts and the second must never be reported as the first.
create function private.record_provider_campaign_day_authorization(
  p_transition_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_ledger_day date,
  p_confirmed_daily_limit integer,
  p_window_start_at timestamptz,
  p_window_end_at timestamptz
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  transition_row app.provider_campaign_transitions%rowtype;
  owner_row app.provider_campaigns%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
begin
  if p_transition_id is null
    or p_owner_token is null
    or p_owner_generation is null
    or p_owner_generation < 1
    or p_ledger_day is null
    or p_confirmed_daily_limit is null
    or p_confirmed_daily_limit < 0
    or p_window_start_at is null
    or p_window_end_at is null
    or p_window_end_at <= p_window_start_at then
    raise exception using errcode = '22023',
      message = 'Day authorization input is invalid.';
  end if;

  select row_value.* into transition_row
  from app.provider_campaign_transitions as row_value
  where row_value.id = p_transition_id;

  if transition_row.id is null or transition_row.kind <> 'authorize_day' then
    return 'not_found';
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = transition_row.provider_campaign_id
  for no key update;

  if owner_row.owner_claim_token is distinct from p_owner_token
    or owner_row.owner_claim_generation <> p_owner_generation
    or transition_row.desired_generation <> owner_row.desired_generation then
    return 'stale';
  end if;

  -- Scoped by mailbox AND Company: the ledger's own composite key to
  -- sending_inboxes keeps company_id honest, and reading both here means a row
  -- belonging to another Company cannot satisfy this campaign's day.
  select ledger.* into ledger_row
  from app.mailbox_send_ledger as ledger
  where ledger.sending_inbox_id = owner_row.sending_inbox_id
    and ledger.company_id = owner_row.company_id
    and ledger.policy_day = p_ledger_day;

  if ledger_row.id is null then
    return 'no_ledger_day';
  end if;

  -- A closed weekday carries no window and no allowance. It is a definite
  -- answer, not missing evidence.
  if ledger_row.window_start_at is null or ledger_row.window_end_at is null then
    update app.provider_campaigns as provider_row
    set authorization_state = 'waiting_window',
      authorized_ledger_day = p_ledger_day,
      updated_at = pg_catalog.transaction_timestamp()
    where provider_row.id = owner_row.id;
    return 'window_closed';
  end if;

  -- `over_allowance` is generated from `sent_count > total_allowance`, so it is
  -- null exactly when the day is unmeasured and false only when the day was
  -- measured and is within allowance. Testing `is not false` therefore blocks
  -- both the over-limit day and the unknown one. Coalescing it to false would
  -- turn an unmeasured day into a compliant one and restart the ramp -- which
  -- is why the ledger's counts are nullable rather than defaulted to zero.
  if ledger_row.over_allowance is not false then
    update app.provider_campaigns as provider_row
    set authorization_state = 'blocked',
      authorized_ledger_day = p_ledger_day,
      updated_at = pg_catalog.transaction_timestamp()
    where provider_row.id = owner_row.id;
    return 'incomplete_evidence';
  end if;

  -- The provider's readback must agree with what Provena stored. A mismatch is
  -- the provider's or the writer's fault; it is never arithmetic drift, because
  -- this function does no arithmetic.
  if p_confirmed_daily_limit <> ledger_row.total_allowance
    or p_window_start_at <> ledger_row.window_start_at
    or p_window_end_at <> ledger_row.window_end_at then
    update app.provider_campaigns as provider_row
    set authorization_state = 'blocked',
      authorized_ledger_day = p_ledger_day,
      updated_at = pg_catalog.transaction_timestamp()
    where provider_row.id = owner_row.id;
    return 'readback_mismatch';
  end if;

  update app.provider_campaigns as provider_row
  set authorization_state = 'confirmed',
    authorized_ledger_day = p_ledger_day,
    authorized_transition_id = transition_row.id,
    confirmed_daily_limit = p_confirmed_daily_limit,
    confirmed_window_start_at = p_window_start_at,
    confirmed_window_end_at = p_window_end_at,
    authorization_confirmed_at = pg_catalog.transaction_timestamp(),
    lock_version = provider_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_row.id = owner_row.id;

  return 'confirmed';
end
$function$;

comment on function private.record_provider_campaign_day_authorization(uuid, uuid, bigint, date, integer, timestamptz, timestamptz) is
  'Confirms a day authorization only when the stored ledger day is measured, within allowance, and matches the provider readback exactly. Reads M8''s window and allowance; computes neither. An unmeasured day blocks rather than reading as compliant.';

-- Requests one day authorization, replay-safe. The immutable input snapshot is
-- built here from the stored ledger row rather than from the caller's
-- arguments: a worker cannot pin a window or an allowance Provena never stored,
-- and the snapshot cannot silently omit the day it is about.
create function private.request_provider_campaign_day_authorization(
  p_provider_campaign_id uuid,
  p_ledger_day date,
  p_desired_generation bigint
)
returns table (outcome text, transition_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  owner_row app.provider_campaigns%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
  existing app.provider_campaign_transitions%rowtype;
  new_id uuid;
  snapshot jsonb;
begin
  if p_provider_campaign_id is null
    or p_ledger_day is null
    or p_desired_generation is null
    or p_desired_generation < 1 then
    raise exception using errcode = '22023',
      message = 'Day authorization request input is invalid.';
  end if;

  select provider_row.* into owner_row
  from app.provider_campaigns as provider_row
  where provider_row.id = p_provider_campaign_id
  for no key update;

  if owner_row.id is null or owner_row.retired_at is not null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  if owner_row.desired_generation <> p_desired_generation then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  -- Replay before anything else, so a repeated opening returns the transition
  -- it already has rather than racing the unique index below.
  select row_value.* into existing
  from app.provider_campaign_transitions as row_value
  where row_value.provider_campaign_id = p_provider_campaign_id
    and row_value.kind = 'authorize_day'
    and row_value.ledger_day = p_ledger_day
    and row_value.desired_generation = p_desired_generation;

  if existing.id is not null then
    return query select 'replayed'::text, existing.id;
    return;
  end if;

  select ledger.* into ledger_row
  from app.mailbox_send_ledger as ledger
  where ledger.sending_inbox_id = owner_row.sending_inbox_id
    and ledger.company_id = owner_row.company_id
    and ledger.policy_day = p_ledger_day;

  if ledger_row.id is null then
    return query select 'no_ledger_day'::text, null::uuid;
    return;
  end if;

  snapshot := pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'ledgerDay', p_ledger_day,
    'sendTimeZone', ledger_row.send_time_zone,
    'totalAllowance', ledger_row.total_allowance,
    'rampDay', ledger_row.ramp_day,
    'windowStartAt', ledger_row.window_start_at,
    'windowEndAt', ledger_row.window_end_at,
    'desiredGeneration', p_desired_generation
  );

  insert into app.provider_campaign_transitions (
    provider_campaign_id, campaign_id, role_id, company_id,
    kind, step, state, desired_generation, request_hash, inputs_json, ledger_day
  )
  values (
    owner_row.id, owner_row.campaign_id, owner_row.role_id, owner_row.company_id,
    'authorize_day', 'configure_day', 'pending', p_desired_generation,
    pg_catalog.encode(extensions.digest(snapshot::text, 'sha256'), 'hex'),
    snapshot, p_ledger_day
  )
  returning app.provider_campaign_transitions.id into new_id;

  return query select 'requested'::text, new_id;
end
$function$;

comment on function private.request_provider_campaign_day_authorization(uuid, date, bigint) is
  'Replay-safe authorize_day request, unique per provider campaign, ledger day and desired generation. Pins the window and allowance from the stored ledger rather than from its caller. Contacts no provider.';

revoke all privileges on function
  private.request_provider_campaign_day_authorization(uuid, date, bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.request_provider_campaign_day_authorization(uuid, date, bigint)
to provena_worker;

revoke all privileges on function
  private.record_provider_campaign_day_authorization(uuid, uuid, bigint, date, integer, timestamptz, timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.record_provider_campaign_day_authorization(uuid, uuid, bigint, date, integer, timestamptz, timestamptz)
to provena_worker;

-- MAX advances. Two things bind the floor, and neither is what a reader might
-- assume from how the floor is consumed. Stored per-row values must be
-- non-decreasing -- suite 01 asserts it pairwise, and reading the effective
-- floor with max() is exactly what conceals a backwards step -- and the value
-- must name an already-applied revision, because the column is a foreign key.
-- So it is the highest floor standing when this merges, re-derived then rather
-- than at authoring time.
--
-- M9 itself requires no newer runtime than M7 already does. Recording M7'''s
-- revision is deference to the floor that stands, not a dependency of M9'''s own.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20260908020000', '20260907221500', null);

reset search_path;
reset role;
commit;
