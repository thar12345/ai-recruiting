begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- The provider-effect store behind `ProviderIdempotencyPort`. No V1 outreach
-- provider offers an idempotency key, so a retried or duplicated dispatch is
-- only ever stopped here: one row per `(scope, idempotency_key)` in
-- `app.idempotency_records`, where the insert itself is the lock.
--
-- The row is read as: `started_at` anchors the lease (`started_at +
-- lease_seconds`), `expires_at` is the thirty-day retention window the table
-- check requires to sit after `started_at`, `request_hash` is the canonical
-- fingerprint (`v1|<effect>|<uuid>`, never digested, so an operator can read
-- which intent a stuck row belongs to), and `response_json` carries the state
-- the executor needs back: `{state: completed, externalId, resourceType}`,
-- `{state: failed, errorCode}`, or `{state: ambiguous, reasonCode, observedAt}`
-- while a claim is still held for reconciliation. `resource_type` and
-- `resource_id` stay null because provider identifiers are not UUIDs.
--
-- The outcomes map one-to-one onto the port's `ProviderIdempotencyClaim`.
-- `expired_claim` is a takeover: the lease anchor moves to now and the held
-- ambiguous marker is cleared, because the caller reconciles with the provider
-- before it performs anything, and its own attempt starts from a clean row.
-- Provider network calls never happen inside these functions.
create function private.claim_provider_effect(
  p_scope text,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_lease_seconds integer
)
returns table (outcome text, external_id text, error_code text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  inserted_id uuid;
  existing app.idempotency_records%rowtype;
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
    or p_lease_seconds > 3600 then
    raise exception using errcode = '22023',
      message = 'Provider effect claim input is invalid.';
  end if;

  insert into app.idempotency_records as effect_row (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  )
  values (
    p_scope,
    p_idempotency_key,
    p_request_fingerprint,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '30 days'
  )
  on conflict (scope, idempotency_key) do nothing
  returning effect_row.id into inserted_id;

  if inserted_id is not null then
    return query select 'claimed'::text, null::text, null::text;
    return;
  end if;

  select effect_row.* into existing
  from app.idempotency_records as effect_row
  where effect_row.scope = p_scope
    and effect_row.idempotency_key = p_idempotency_key
  for update;

  -- Under the outbox model the intent columns are immutable, so a different
  -- fingerprint under the same key is corruption, not a retry: fail closed.
  if existing.request_hash is distinct from p_request_fingerprint then
    return query select 'fingerprint_conflict'::text, null::text, null::text;
    return;
  end if;

  if existing.status = 'completed' then
    return query
    select 'completed'::text, existing.response_json ->> 'externalId', null::text;
    return;
  end if;

  if existing.status = 'failed' then
    return query
    select 'failed_permanently'::text, null::text, existing.response_json ->> 'errorCode';
    return;
  end if;

  if existing.started_at + pg_catalog.make_interval(secs => p_lease_seconds)
    > pg_catalog.transaction_timestamp() then
    return query select 'in_flight'::text, null::text, null::text;
    return;
  end if;

  update app.idempotency_records as effect_row
  set started_at = pg_catalog.transaction_timestamp(),
    expires_at = pg_catalog.transaction_timestamp() + interval '30 days',
    response_json = null
  where effect_row.id = existing.id;

  return query select 'expired_claim'::text, null::text, null::text;
end
$function$;

create function private.complete_provider_effect(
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

create function private.fail_provider_effect(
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

-- Ambiguous is not a status of its own: the claim stays held (`processing`) so
-- no second call can be made, and the marker makes the stuck effect findable
-- with one query instead of being inferred from an old lease. A reason code
-- cannot carry free text, and therefore cannot carry personal data.
create function private.mark_provider_effect_ambiguous(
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

  update app.idempotency_records as effect_row
  set response_json = pg_catalog.jsonb_build_object(
    'state', 'ambiguous',
    'reasonCode', p_reason_code,
    'observedAt', pg_catalog.transaction_timestamp()
  )
  where effect_row.id = existing.id;
end
$function$;

-- Legal only after a definite provider rejection or a reconciliation that
-- proved the effect absent. A completed or failed row is the record that a
-- person may have been contacted or an order placed, so it is never deleted.
create function private.release_provider_effect(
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
  returning effect_row.id into released_id;

  return released_id is not null;
end
$function$;

revoke all privileges on function
  private.claim_provider_effect(text, text, text, integer),
  private.complete_provider_effect(text, text, text, text),
  private.fail_provider_effect(text, text, text),
  private.mark_provider_effect_ambiguous(text, text, text),
  private.release_provider_effect(text, text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.claim_provider_effect(text, text, text, integer),
  private.complete_provider_effect(text, text, text, text),
  private.fail_provider_effect(text, text, text),
  private.mark_provider_effect_ambiguous(text, text, text),
  private.release_provider_effect(text, text)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260903022653', '20260827114317', null);

reset search_path;
reset role;

commit;
