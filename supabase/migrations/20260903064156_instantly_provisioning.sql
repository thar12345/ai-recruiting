begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- The provisioning consumer's side of the database: what the worker reads to
-- know what a done-for-you order must contain, and what it writes when the
-- provider accepts or rejects one. Nothing here calls a provider, and nothing
-- yet calls these functions; until the consumer lands they are reachable by
-- `provena_worker` and used by nobody.

-- ---------------------------------------------------------------------------
-- What an order needs
-- ---------------------------------------------------------------------------

-- Everything a domain order carries, one row per live mailbox. The domain's
-- own facts repeat on every row so a caller reads them from any row; a domain
-- with no live mailbox still returns one row with the mailbox columns null,
-- because "no mailbox to order" and "no such domain" are different answers.
-- The domain is returned in every status, including failed and retired: its
-- status is the fact the caller decides on, so hiding the row would hide the
-- reason. Retired mailboxes are left out because they are not ordered; the
-- three-mailbox ceiling is a table constraint, so the rows here have already
-- passed it and there are never more than three.
create function private.load_role_sending_intent(p_sending_domain_id uuid)
returns table (
  sending_domain_id uuid,
  company_id uuid,
  role_id uuid,
  domain_name text,
  domain_status text,
  failure_code text,
  mailbox_id uuid,
  local_part text,
  email text,
  first_name text,
  last_name text,
  signature_text text,
  mailbox_warmup_status text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    domain_row.id,
    domain_row.company_id,
    domain_row.role_id,
    domain_row.domain_name::text,
    domain_row.status::text,
    domain_row.failure_code,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.signature_text,
    inbox_row.warmup_status::text
  from app.sending_domains as domain_row
  left join app.sending_inboxes as inbox_row
    on inbox_row.sending_domain_id = domain_row.id
    and inbox_row.retired_at is null
  where domain_row.id = p_sending_domain_id
  order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
$function$;

-- The same shape for one mailbox, for an extra-accounts order. A retired
-- mailbox is returned rather than hidden, with `retired` in its status column,
-- so a caller refuses for the stated reason instead of reporting it missing.
create function private.load_role_sending_mailbox_intent(p_sending_inbox_id uuid)
returns table (
  sending_domain_id uuid,
  company_id uuid,
  role_id uuid,
  domain_name text,
  domain_status text,
  failure_code text,
  mailbox_id uuid,
  local_part text,
  email text,
  first_name text,
  last_name text,
  signature_text text,
  mailbox_warmup_status text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    domain_row.id,
    domain_row.company_id,
    domain_row.role_id,
    domain_row.domain_name::text,
    domain_row.status::text,
    domain_row.failure_code,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.signature_text,
    inbox_row.warmup_status::text
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where inbox_row.id = p_sending_inbox_id
$function$;

-- ---------------------------------------------------------------------------
-- What an order's outcome writes
-- ---------------------------------------------------------------------------

-- The reasons an order can end for good, as one list both writers share. They
-- are Provena's names for the provider's enumerated order errors plus the two
-- states in which no order was attempted; the consumer maps the provider's
-- words onto these before it writes.
create function private.sending_order_failure_code_is_known(p_failure_code text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(p_failure_code in (
    'domain_unavailable',
    'domain_restricted',
    'domain_invalid',
    'mailbox_invalid',
    'payment_failed',
    'provider_not_configured',
    'provider_unavailable'
  ), false)
$function$;

-- The provider accepted the domain order. The mapping is keyed by the domain
-- name because that is how the provider addresses a done-for-you domain: its
-- accounts are keyed by address and its domains by name, and the order that
-- carried them is not an object the domain is later looked up by. The caller
-- still passes the identifier the provider echoed so a mismatch is caught here
-- rather than stored, exactly as a mailbox is mapped under its own address.
--
-- Recording is allowed from `requested`, and also from `provisioning` when the
-- domain has no mapping yet: the warm-up sync lists `requested` domains and
-- moves one to `provisioning` on the first account it observes, which can
-- happen between the provider accepting the order and this call recording it.
-- The domain then keeps `provisioning` and its first-observed time and gains
-- the ids it was missing. Recording the same identifier again for a domain
-- that already carries it is a no-op that returns the mapping, so a retried
-- step is harmless; any other repeat, and any other status, raises rather than
-- moving the domain or rewriting its mapping.
create function private.record_sending_domain_ordered(
  p_sending_domain_id uuid,
  p_external_id text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  domain_record app.sending_domains%rowtype;
  requested_external_id text;
  connection_id uuid;
  mapping_id uuid;
  recorded_external_id text;
begin
  if p_sending_domain_id is null
    or p_external_id is null
    or pg_catalog.btrim(p_external_id) = ''
  then
    raise exception using errcode = '22023',
      message = 'Sending domain order input is invalid.';
  end if;

  requested_external_id := pg_catalog.lower(pg_catalog.btrim(p_external_id));

  select domain_row.* into domain_record
  from app.sending_domains as domain_row
  where domain_row.id = p_sending_domain_id
  for update;

  if domain_record.id is null then
    raise exception using errcode = 'P0002',
      message = 'Sending domain does not exist.';
  end if;

  if domain_record.provider_mapping_id is not null then
    select mapping_row.external_id into recorded_external_id
    from app.provider_object_mappings as mapping_row
    where mapping_row.id = domain_record.provider_mapping_id;

    if pg_catalog.lower(recorded_external_id) = requested_external_id
      and domain_record.status in (
        'provisioning'::app.domain_status,
        'warming'::app.domain_status,
        'ready'::app.domain_status
      )
    then
      return domain_record.provider_mapping_id;
    end if;

    raise exception using errcode = '55000',
      message = 'The sending domain is already recorded as ordered under another identifier, or has since failed or retired.';
  end if;

  if domain_record.status not in (
    'requested'::app.domain_status,
    'provisioning'::app.domain_status
  ) then
    raise exception using errcode = '55000',
      message = 'Only a sending domain still awaiting its order can be recorded as ordered.';
  end if;

  -- Under an empty search_path the citext operators are out of reach, so the
  -- case-insensitive comparison is spelled out.
  if pg_catalog.lower(domain_record.domain_name::text) <> requested_external_id then
    raise exception using errcode = '22023',
      message = 'A sending domain is ordered under its own name, not another.';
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

  -- app.messages reaches a mailbox through its connection, so a domain or a
  -- mailbox that already names one keeps it; an order cannot move it.
  if domain_record.provider_connection_id is not null
    and domain_record.provider_connection_id <> connection_id
  then
    raise exception using errcode = '55000',
      message = 'A sending domain cannot move to a different provider connection.';
  end if;

  if exists (
    select 1
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = domain_record.id
      and inbox_row.retired_at is null
      and inbox_row.provider_connection_id is not null
      and inbox_row.provider_connection_id <> connection_id
  ) then
    raise exception using errcode = '55000',
      message = 'A mailbox cannot move to a different provider connection.';
  end if;

  insert into app.provider_object_mappings as mapping_row (
    provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at, last_synced_at
  )
  -- The name is stored as the domain spells it, so the mapping's unique key
  -- does not depend on how the provider happened to case it.
  values (
    connection_id,
    'dfy_domain',
    'sending_domain',
    domain_record.id,
    domain_record.domain_name::text,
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
  -- existing row for this name that names some other internal object is
  -- neither updated nor returned.
  if mapping_id is null then
    raise exception using errcode = '55000',
      message = 'The provider already maps this domain name to a different object.';
  end if;

  -- The sync may have observed the first account before this call and set the
  -- status and the first-observed time; both are kept, and the ids are added.
  update app.sending_domains as domain_row
  set
    status = 'provisioning'::app.domain_status,
    provisioning_started_at = coalesce(
      domain_row.provisioning_started_at, pg_catalog.transaction_timestamp()
    ),
    provider_connection_id = connection_id,
    provider_mapping_id = mapping_id,
    updated_at = pg_catalog.transaction_timestamp()
  where domain_row.id = domain_record.id;

  update app.sending_inboxes as inbox_row
  set
    provider_connection_id = connection_id,
    updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.sending_domain_id = domain_record.id
    and inbox_row.retired_at is null
    and inbox_row.provider_connection_id is null;

  return mapping_id;
end
$function$;

-- The provider rejected the domain order for good, or no order could be
-- attempted. Only a domain still waiting on its order can fail this way: a
-- warming or ready domain has accounts that exist, and a retired one is
-- nobody's concern. The mailboxes stay `not_started`, because the domain's
-- failure is the one fact and repeating it on each mailbox would be a second
-- record to disagree. Repeating the same failure is a no-op so a retried step
-- is harmless; a different reason on an already-failed domain raises rather
-- than rewriting history.
create function private.record_sending_domain_failed(
  p_sending_domain_id uuid,
  p_failure_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  domain_record app.sending_domains%rowtype;
begin
  if p_sending_domain_id is null
    or not private.sending_order_failure_code_is_known(p_failure_code)
  then
    raise exception using errcode = '22023',
      message = 'Sending domain failure input is invalid.';
  end if;

  select domain_row.* into domain_record
  from app.sending_domains as domain_row
  where domain_row.id = p_sending_domain_id
  for update;

  if domain_record.id is null then
    raise exception using errcode = 'P0002',
      message = 'Sending domain does not exist.';
  end if;

  if domain_record.status = 'failed'::app.domain_status
    and domain_record.failure_code = p_failure_code
  then
    return;
  end if;

  if domain_record.status not in (
    'requested'::app.domain_status,
    'provisioning'::app.domain_status
  ) then
    raise exception using errcode = '55000',
      message = 'Only a requested or provisioning sending domain can be recorded as failed.';
  end if;

  update app.sending_domains as domain_row
  set
    status = 'failed'::app.domain_status,
    failure_code = p_failure_code,
    updated_at = pg_catalog.transaction_timestamp()
  where domain_row.id = domain_record.id;
end
$function$;

-- The provider rejected an extra-accounts order for one mailbox, or none could
-- be attempted. The mailbox alone fails; its domain and the other mailboxes
-- are untouched, because they were not part of the order. Only a mailbox that
-- has never started can fail this way: one that is warming exists at the
-- provider and is the sync's to observe. `failed` needs no warm-up clock, and
-- the mailbox never had one, so the row satisfies the clock check as it is.
-- The reason is stored as the health label, which is the column the card
-- reads a mailbox's condition from. Repeating the same failure is a no-op.
create function private.record_sending_inbox_order_failed(
  p_sending_inbox_id uuid,
  p_failure_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
begin
  if p_sending_inbox_id is null
    or not private.sending_order_failure_code_is_known(p_failure_code)
  then
    raise exception using errcode = '22023',
      message = 'Sending inbox order failure input is invalid.';
  end if;

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = p_sending_inbox_id
  for update;

  if inbox_record.id is null then
    raise exception using errcode = 'P0002',
      message = 'Sending inbox does not exist.';
  end if;

  if inbox_record.retired_at is null
    and inbox_record.warmup_status = 'failed'::app.inbox_warmup_status
    and inbox_record.health_status = p_failure_code
  then
    return;
  end if;

  if inbox_record.retired_at is not null
    or inbox_record.warmup_status <> 'not_started'::app.inbox_warmup_status
  then
    raise exception using errcode = '55000',
      message = 'Only a mailbox that has not started can be recorded as order-failed.';
  end if;

  update app.sending_inboxes as inbox_row
  set
    warmup_status = 'failed'::app.inbox_warmup_status,
    health_status = p_failure_code,
    updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = inbox_record.id;
end
$function$;

revoke all privileges on function
  private.load_role_sending_intent(uuid),
  private.load_role_sending_mailbox_intent(uuid),
  private.sending_order_failure_code_is_known(text),
  private.record_sending_domain_ordered(uuid, text),
  private.record_sending_domain_failed(uuid, text),
  private.record_sending_inbox_order_failed(uuid, text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_role_sending_intent(uuid),
  private.load_role_sending_mailbox_intent(uuid),
  private.record_sending_domain_ordered(uuid, text),
  private.record_sending_domain_failed(uuid, text),
  private.record_sending_inbox_order_failed(uuid, text)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260903064156', '20260827114317', null);

reset search_path;
reset role;

commit;
