begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- What Settings may say about the sending provider
-- ---------------------------------------------------------------------------

-- The Settings connection card claimed a healthy Instantly connection from a
-- constant, which was true only by coincidence. This reader gives the card the
-- stored row instead: the status the last probe wrote, when it ran, and the
-- code it recorded, beside the size and warm-up position of the estate that
-- connection is carrying.
--
-- Absence is `pending`, not an error. `private.record_provider_connection_probe`
-- creates the single global row on the first probe -- the table is exported, so
-- no migration seeds it -- and until a probe has run there is nothing stored.
-- A card told "pending" says the connection is not configured, which is exactly
-- what an environment with no Instantly key looks like.
--
-- Only a provider Provena keeps a global sending connection for is answerable;
-- anything else returns no row rather than an invented `pending`, so a caller
-- cannot read the HeyReach or Slack tile's placeholder as a stored fact. The
-- reader is deliberately quiet about that difference to its caller in the same
-- way it is quiet about an inactive Member: both are simply no row.
--
-- The counts span every Role. The card describes the provider's estate rather
-- than one Role's sending, so a mailbox belonging to an archived Role still
-- counts -- it still exists at the provider, and warms up there, until it is
-- retired. `retired_at is null` is the filter rather than the warm-up status,
-- because a mailbox can be retired while still carrying the position it had
-- reached.
create function private.load_sending_connection_summary(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_provider text
)
returns table (
  status text,
  last_health_check_at timestamptz,
  last_error_code text,
  mailboxes_not_started integer,
  mailboxes_warming integer,
  mailboxes_ready integer,
  mailboxes_paused integer,
  mailboxes_failed integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    coalesce(connection_row.status::text, 'pending'),
    connection_row.last_health_check_at,
    connection_row.last_error_code,
    counted.not_started,
    counted.warming,
    counted.ready,
    counted.paused,
    counted.failed
  from (values ('instantly'::text)) as tracked(provider)
  left join app.provider_connections as connection_row
    on connection_row.provider = tracked.provider
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global'
  cross join lateral (
    select
      pg_catalog.count(*) filter (
        where inbox_row.warmup_status
          = 'not_started'::app.inbox_warmup_status
      )::integer as not_started,
      pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'warming'::app.inbox_warmup_status
      )::integer as warming,
      pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'ready'::app.inbox_warmup_status
      )::integer as ready,
      pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'paused'::app.inbox_warmup_status
      )::integer as paused,
      pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'failed'::app.inbox_warmup_status
      )::integer as failed
    from app.sending_inboxes as inbox_row
    where inbox_row.retired_at is null
  ) as counted
  where tracked.provider = p_provider
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.load_sending_connection_summary(uuid, uuid, text)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_sending_connection_summary(uuid, uuid, text)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904060000', '20260827114317', null);

reset search_path;
reset role;

commit;
