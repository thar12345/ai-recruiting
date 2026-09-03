begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- The warm-up sync's side of the database: what the worker reads to know which
-- mailboxes to observe, and what it writes when the provider answers. Nothing
-- here calls a provider; the worker function that will is a later slice, and
-- until it lands these doors are reachable by `provena_worker` and used by
-- nobody.

-- ---------------------------------------------------------------------------
-- One provider number, and the sample it was measured over
-- ---------------------------------------------------------------------------

-- `daily_cap` and `provider_reported_daily_cap` both held what the provider
-- says about a mailbox, and the sync would have had to choose one to write.
-- Decided 2026-09-02: the pair collapses onto `provider_reported_daily_cap`.
-- Provena's fifteen a day is `sending_policy.inbox_daily_send_cap`; the
-- provider's figure is display-only and never governs.
alter table app.sending_inboxes
  drop constraint sending_inboxes_daily_cap_check,
  drop column daily_cap;

-- The health score the gate reads is a rate over a trailing window, and a rate
-- means little without the count it was taken over. The two totals sit beside
-- the score so the seventy-point floor can be reviewed against real sample
-- sizes once a pilot mailbox has produced a series.
alter table app.sending_inboxes
  add column warmup_sent_count integer,
  add column warmup_inbox_count integer,
  add constraint sending_inboxes_warmup_sent_count_check check (
    warmup_sent_count is null or warmup_sent_count >= 0
  ),
  add constraint sending_inboxes_warmup_inbox_count_check check (
    warmup_inbox_count is null or warmup_inbox_count >= 0
  );

comment on column app.sending_inboxes.warmup_sent_count is
  'Warm-up emails the provider reports as sent from this mailbox over its health-score window. The sample size behind warmup_health_score, for review; never an input to the readiness gate.';

comment on column app.sending_inboxes.warmup_inbox_count is
  'Warm-up emails the provider reports as landing in the inbox over the same window as warmup_sent_count. The other half of the sample behind warmup_health_score.';

-- The loader loses the dropped column and gains the two counts in its place.
-- Postgres cannot change a function's return type in place, so it is dropped
-- and recreated; the rest of the column order is unchanged.
drop function private.load_sending_inboxes(uuid, uuid, uuid);

create function private.load_sending_inboxes(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sending_domain_id uuid
)
returns table (
  inbox_id uuid,
  inbox_local_part text,
  inbox_email text,
  inbox_first_name text,
  inbox_last_name text,
  inbox_signature_text text,
  inbox_warmup_status app.inbox_warmup_status,
  inbox_warmup_enabled boolean,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_warmup_sent_count integer,
  inbox_warmup_inbox_count integer,
  inbox_slow_ramp_enabled boolean,
  inbox_safe_to_send_at timestamptz,
  inbox_health_status text,
  inbox_last_health_sync_at timestamptz,
  inbox_retired_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.signature_text,
    inbox_row.warmup_status,
    inbox_row.warmup_enabled,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.warmup_sent_count,
    inbox_row.warmup_inbox_count,
    inbox_row.slow_ramp_enabled,
    inbox_row.safe_to_send_at,
    inbox_row.health_status,
    inbox_row.last_health_sync_at,
    inbox_row.retired_at
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = p_sending_domain_id
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
$function$;

-- ---------------------------------------------------------------------------
-- The global Instantly connection
-- ---------------------------------------------------------------------------

-- Every Provena mailbox lives in one Instantly workspace, so the connection is
-- a single global row rather than one per Company. It is not seeded here:
-- `provider_connections` is an exported table, and a row a migration inserts
-- would collide with the same row restored from a backup. The first probe
-- creates it instead, and until then the connection reads as absent, which
-- callers treat as `pending`.
--
-- A row the probe creates has no Member who created it. The column stays
-- required for every scope an operator creates; only a global row may lack one.
alter table app.provider_connections
  alter column created_by_member_id drop not null,
  add constraint provider_connections_created_by_check check (
    created_by_member_id is not null or scope_type = 'global'
  );

-- ---------------------------------------------------------------------------
-- What the sync reads
-- ---------------------------------------------------------------------------

-- The mailboxes worth asking the provider about: live, on a live domain that is
-- somewhere between ordered and ready. A failed or retired domain is never
-- observed, and a mailbox that has not been synced is asked about before one
-- that has. `has_sent` tells the sync whether the person behind the mailbox may
-- still be corrected at the provider, which the identity freeze decides.
create function private.list_sending_inboxes_for_provider_sync(
  p_limit integer
)
returns table (
  sending_inbox_id uuid,
  sending_domain_id uuid,
  email text,
  first_name text,
  last_name text,
  signature_text text,
  warmup_status text,
  has_sent boolean,
  provider_mapping_id uuid,
  last_health_sync_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Provider sync batch size must be between 1 and 100.';
  end if;

  return query
  select
    inbox_row.id,
    inbox_row.sending_domain_id,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.signature_text,
    inbox_row.warmup_status::text,
    exists (
      select 1
      from app.messages as message_row
      where message_row.sender_sending_inbox_id = inbox_row.id
    ),
    inbox_row.provider_mapping_id,
    inbox_row.last_health_sync_at
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where inbox_row.retired_at is null
    and domain_row.retired_at is null
    and domain_row.status in (
      'requested'::app.domain_status,
      'provisioning'::app.domain_status,
      'warming'::app.domain_status,
      'ready'::app.domain_status
    )
  order by inbox_row.last_health_sync_at asc nulls first, inbox_row.id
  limit p_limit;
end
$function$;

-- Returns no row until the first probe has run; callers read absence as
-- `pending`.
create function private.load_provider_connection_status(p_provider text)
returns table (
  status text,
  last_health_check_at timestamptz,
  last_error_code text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_provider is distinct from 'instantly' then
    raise exception using errcode = '22023',
      message = 'Only the Instantly connection has a global status to read.';
  end if;

  return query
  select
    connection_row.status::text,
    connection_row.last_health_check_at,
    connection_row.last_error_code
  from app.provider_connections as connection_row
  where connection_row.provider = p_provider
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global';
end
$function$;

-- ---------------------------------------------------------------------------
-- What the sync writes
-- ---------------------------------------------------------------------------

-- One observation of one mailbox, mapped onto Provena's columns in one place.
-- The caller has already translated the provider's status codes into the inbox
-- enum and a health label; this function decides what Provena stores.
--
-- The readiness gate is Provena's, always. A provider may say a mailbox is
-- warming while its clock and score already clear both floors, in which case
-- it is stored as ready; and a mailbox stored as ready whose operands no longer
-- clear them goes back to warming. `safe_to_send_at` is re-projected from the
-- clock on every observation, so it is never stale relative to its operands.
--
-- The domain follows its mailboxes forward and never back. An observed account
-- means the order exists, so a requested domain becomes provisioning on the
-- first observation; the domain warms with the first warming mailbox and is
-- ready with the first ready one; while the provider still reports the account
-- as being set up, the domain stays at provisioning. A failed or retired domain
-- is not observed at all, and asking to raises rather than quietly moving it.
create function private.record_sending_inbox_observation(
  p_sending_inbox_id uuid,
  p_warmup_status text,
  p_health_status text,
  p_warmup_started_at timestamptz,
  p_warmup_health_score smallint,
  p_warmup_sent_count integer,
  p_warmup_inbox_count integer,
  p_provider_reported_daily_cap smallint,
  p_slow_ramp_enabled boolean,
  p_setup_pending boolean,
  p_observed_at timestamptz
)
returns table (inbox_status text, domain_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  domain_record app.sending_domains%rowtype;
  policy_record record;
  requested_status app.inbox_warmup_status;
  stored_status app.inbox_warmup_status;
  target_domain_status app.domain_status;
  gate_open boolean;
begin
  if p_sending_inbox_id is null
    or p_warmup_status is null
    or p_warmup_status not in ('not_started', 'warming', 'ready', 'paused', 'failed')
    or p_health_status is null
    or p_health_status !~ '^[a-z][a-z0-9_]{0,63}$'
    or (p_warmup_health_score is not null
      and p_warmup_health_score not between 0 and 100)
    or (p_warmup_sent_count is not null and p_warmup_sent_count < 0)
    or (p_warmup_inbox_count is not null and p_warmup_inbox_count < 0)
    or (p_provider_reported_daily_cap is not null
      and p_provider_reported_daily_cap <= 0)
    or p_slow_ramp_enabled is null
    or p_setup_pending is null
    or p_observed_at is null
  then
    raise exception using errcode = '22023',
      message = 'Sending inbox observation input is invalid.';
  end if;

  requested_status := p_warmup_status::app.inbox_warmup_status;

  -- The table's warm-up clock check would refuse this too; refusing first names
  -- the problem instead of surfacing a constraint violation to decode.
  if p_warmup_started_at is null
    and requested_status not in (
      'not_started'::app.inbox_warmup_status,
      'failed'::app.inbox_warmup_status
    )
  then
    raise exception using errcode = '22023',
      message = 'A warming, ready, or paused observation must carry the warm-up start time.';
  end if;

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = p_sending_inbox_id
  for update;

  if inbox_record.id is null then
    raise exception using errcode = 'P0002',
      message = 'Sending inbox does not exist.';
  end if;

  select domain_row.* into domain_record
  from app.sending_domains as domain_row
  where domain_row.id = inbox_record.sending_domain_id
  for update;

  if inbox_record.retired_at is not null
    or inbox_record.warmup_status = 'retired'::app.inbox_warmup_status
    or domain_record.retired_at is not null
    or domain_record.status in (
      'failed'::app.domain_status,
      'retired'::app.domain_status
    )
  then
    raise exception using errcode = '55000',
      message = 'A retired mailbox, or one on a failed or retired domain, is not observed.';
  end if;

  select policy_row.* into policy_record
  from private.current_sending_policy() as policy_row;

  gate_open := private.inbox_warmup_is_ready(
    p_warmup_started_at,
    p_warmup_health_score,
    policy_record.minimum_warmup_hours,
    policy_record.minimum_health_score,
    p_observed_at
  );

  stored_status := case
    when requested_status = 'warming'::app.inbox_warmup_status and gate_open
      then 'ready'::app.inbox_warmup_status
    when requested_status = 'ready'::app.inbox_warmup_status and not gate_open
      then 'warming'::app.inbox_warmup_status
    else requested_status
  end;

  update app.sending_inboxes as inbox_row
  set
    warmup_status = stored_status,
    health_status = p_health_status,
    warmup_started_at = p_warmup_started_at,
    warmup_health_score = p_warmup_health_score,
    warmup_sent_count = p_warmup_sent_count,
    warmup_inbox_count = p_warmup_inbox_count,
    provider_reported_daily_cap = p_provider_reported_daily_cap,
    slow_ramp_enabled = p_slow_ramp_enabled,
    safe_to_send_at = private.inbox_safe_to_send_at(
      p_warmup_started_at, policy_record.minimum_warmup_hours
    ),
    last_health_sync_at = p_observed_at,
    updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = inbox_record.id;

  target_domain_status := case
    when p_setup_pending then 'provisioning'::app.domain_status
    when stored_status = 'ready'::app.inbox_warmup_status
      then 'ready'::app.domain_status
    when stored_status = 'warming'::app.inbox_warmup_status
      then 'warming'::app.domain_status
    else 'provisioning'::app.domain_status
  end;

  -- The enum is declared in lifecycle order, so a greater label is a later
  -- state and the comparison is what keeps a domain from moving backwards.
  if target_domain_status > domain_record.status then
    update app.sending_domains as domain_row
    set
      status = target_domain_status,
      provisioning_started_at = coalesce(
        domain_row.provisioning_started_at, p_observed_at
      ),
      updated_at = pg_catalog.transaction_timestamp()
    where domain_row.id = domain_record.id
    returning domain_row.status into domain_record.status;
  end if;

  return query select stored_status::text, domain_record.status::text;
end
$function$;

-- The provider has finished setting a mailbox up and Provena has configured it
-- once, so the mailbox now has a provider identity. The mapping is keyed by
-- the address because that is how the provider addresses an account; it must
-- be the mailbox's own address, since a mapping onto someone else's account
-- would send that person's mail as this one. Repeating the call is a no-op
-- that refreshes `last_synced_at`.
create function private.record_sending_inbox_provisioned(
  p_sending_inbox_id uuid,
  p_external_id text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  connection_id uuid;
  mapping_id uuid;
begin
  if p_sending_inbox_id is null
    or p_external_id is null
    or pg_catalog.btrim(p_external_id) = ''
  then
    raise exception using errcode = '22023',
      message = 'Sending inbox provisioning input is invalid.';
  end if;

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = p_sending_inbox_id
  for update;

  if inbox_record.id is null then
    raise exception using errcode = 'P0002',
      message = 'Sending inbox does not exist.';
  end if;

  -- Under an empty search_path the citext operators are out of reach, so the
  -- case-insensitive comparison is spelled out.
  if pg_catalog.lower(inbox_record.email::text)
    <> pg_catalog.lower(pg_catalog.btrim(p_external_id))
  then
    raise exception using errcode = '22023',
      message = 'A mailbox is provisioned under its own address, not another.';
  end if;

  select connection_row.id into connection_id
  from app.provider_connections as connection_row
  where connection_row.provider = 'instantly'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global';

  if connection_id is null then
    raise exception using errcode = '55000',
      message = 'The global Instantly connection has not been probed yet.';
  end if;

  -- app.messages reaches a mailbox through its connection, so once one is
  -- recorded it is the one the mailbox keeps.
  if inbox_record.provider_connection_id is not null
    and inbox_record.provider_connection_id <> connection_id
  then
    raise exception using errcode = '55000',
      message = 'A mailbox cannot move to a different provider connection.';
  end if;

  insert into app.provider_object_mappings as mapping_row (
    provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at, last_synced_at
  )
  -- The address is stored as the mailbox spells it, so the mapping's unique
  -- key does not depend on how the provider happened to case it.
  values (
    connection_id,
    'email_account',
    'sending_inbox',
    inbox_record.id,
    inbox_record.email::text,
    '{}'::jsonb,
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp()
  )
  on conflict (provider_connection_id, object_type, external_id) do update
  set last_synced_at = excluded.last_synced_at
  where mapping_row.internal_type = excluded.internal_type
    and mapping_row.internal_id = excluded.internal_id
  returning mapping_row.id into mapping_id;

  -- The update arm's WHERE is what makes a stale mapping detectable: an
  -- existing row for this address that names some other internal object is
  -- neither updated nor returned.
  if mapping_id is null then
    raise exception using errcode = '55000',
      message = 'The provider already maps this address to a different object.';
  end if;

  update app.sending_inboxes as inbox_row
  set
    provider_connection_id = connection_id,
    provider_mapping_id = mapping_id,
    updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = inbox_record.id
    and (
      inbox_row.provider_connection_id is distinct from connection_id
      or inbox_row.provider_mapping_id is distinct from mapping_id
    );

  return mapping_id;
end
$function$;

-- The probe's verdict on the global connection. The first probe creates the
-- row; every later one updates it. A probe observes and never revokes, so
-- `revoked` is an operator's state rather than one it can record, and a
-- revoked row is left as the operator left it.
create function private.record_provider_connection_probe(
  p_provider text,
  p_status text,
  p_error_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  probe_status app.connection_status;
  probed_id uuid;
begin
  if p_provider is distinct from 'instantly'
    or p_status is null
    or p_status not in ('pending', 'connected', 'degraded', 'disconnected')
    or (p_error_code is not null and p_error_code !~ '^[a-z][a-z0-9_]{0,63}$')
  then
    raise exception using errcode = '22023',
      message = 'Provider connection probe input is invalid.';
  end if;

  probe_status := p_status::app.connection_status;

  insert into app.provider_connections as connection_row (
    provider, scope_type, scope_key, company_id, display_name, status,
    credential_secret_ref, config_json, capabilities_json, connected_at,
    last_health_check_at, last_error_code, created_by_member_id
  )
  values (
    p_provider,
    'global',
    'global',
    null,
    'Instantly',
    probe_status,
    null,
    '{}'::jsonb,
    '{}'::jsonb,
    case
      when probe_status = 'connected'::app.connection_status
        then pg_catalog.transaction_timestamp()
      else null
    end,
    pg_catalog.transaction_timestamp(),
    p_error_code,
    null
  )
  on conflict (provider, scope_type, scope_key) do update
  set
    status = excluded.status,
    connected_at = case
      when excluded.status = 'connected'::app.connection_status
        then coalesce(connection_row.connected_at, excluded.connected_at)
      else connection_row.connected_at
    end,
    last_health_check_at = excluded.last_health_check_at,
    last_error_code = excluded.last_error_code,
    updated_at = pg_catalog.transaction_timestamp()
  where connection_row.status <> 'revoked'::app.connection_status
  returning connection_row.id into probed_id;

  -- The update arm's WHERE leaves a revoked row untouched and unreturned.
  if probed_id is null then
    raise exception using errcode = '55000',
      message = 'The global provider connection has been revoked.';
  end if;
end
$function$;

revoke all privileges on function
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.list_sending_inboxes_for_provider_sync(integer),
  private.load_provider_connection_status(text),
  private.record_sending_inbox_observation(
    uuid, text, text, timestamptz, smallint, integer, integer, smallint,
    boolean, boolean, timestamptz
  ),
  private.record_sending_inbox_provisioned(uuid, text),
  private.record_provider_connection_probe(text, text, text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_sending_inboxes(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.list_sending_inboxes_for_provider_sync(integer),
  private.load_provider_connection_status(text),
  private.record_sending_inbox_observation(
    uuid, text, text, timestamptz, smallint, integer, integer, smallint,
    boolean, boolean, timestamptz
  ),
  private.record_sending_inbox_provisioned(uuid, text),
  private.record_provider_connection_probe(text, text, text)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260903045345', '20260827114317', null);

reset search_path;
reset role;

commit;
