begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- The Outreach tab has to know which Role holds each inbox, or it cannot show a
-- Role its own capacity and cannot stop offering one another Role is sending
-- from. The loader gains the column; the launch gate gains the rule.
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
  inbox_warmup_status app.inbox_warmup_status,
  inbox_warmup_enabled boolean,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_slow_ramp_enabled boolean,
  inbox_provider_account_type text,
  inbox_daily_cap smallint,
  inbox_daily_cap_ceiling smallint,
  inbox_safe_to_send_at timestamptz,
  inbox_health_status text,
  inbox_last_health_sync_at timestamptz,
  inbox_retired_at timestamptz,
  inbox_assigned_role_id uuid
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
    inbox_row.warmup_status,
    inbox_row.warmup_enabled,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.slow_ramp_enabled,
    inbox_row.provider_account_type,
    inbox_row.daily_cap,
    inbox_row.daily_cap_ceiling,
    inbox_row.safe_to_send_at,
    inbox_row.health_status,
    inbox_row.last_health_sync_at,
    inbox_row.retired_at,
    inbox_row.assigned_role_id
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = p_sending_domain_id
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by inbox_row.local_part;
$function$;

revoke all privileges on function
  private.load_sending_inboxes(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_sending_inboxes(uuid, uuid, uuid)
to provena_web;

-- Ordering inboxes for a Role assigns them to it.
--
-- Before assignment existed the inboxes simply belonged to the domain, and a
-- Role's tab listed every inbox on it. Now a Role sees only what it holds, so
-- an order that assigned nothing would leave the Role with no usable inbox and
-- the tab reading as though no domain had been ordered at all. A CPL orders
-- inboxes for a Role; they are that Role's from the moment they exist.
create or replace function private.order_sending_domain(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_domain_name extensions.citext,
  p_local_parts text[],
  p_sender_display_name text,
  p_signature_text text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  ordered_sending_domain_id uuid,
  ordered_campaign_id uuid,
  ordered_outbox_event_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  existing_event app.outbox_events%rowtype;
  new_domain_id uuid := pg_catalog.gen_random_uuid();
  new_campaign_id uuid;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_event_id uuid := pg_catalog.gen_random_uuid();
  approved_parts text[];
  primary_inbox_id uuid;
  created_inbox_ids uuid[];
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query
    select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or p_correlation_id is null
    or p_domain_name is null
    or coalesce(pg_catalog.btrim(p_sender_display_name), '') = ''
    or coalesce(pg_catalog.btrim(p_signature_text), '') = ''
  then
    return query
    select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- Re-running the same confirmation returns the first result rather than
  -- ordering a second domain. The outbox key is the identity of the intent.
  select event_row.*
  into existing_event
  from app.outbox_events as event_row
  where event_row.idempotency_key = p_idempotency_key;

  if existing_event.id is not null then
    if existing_event.event_type <> 'sending_domain.order_requested' then
      return query
      select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
      return;
    end if;

    return query
    select
      'already_ordered'::text,
      existing_event.aggregate_id,
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = p_role_id
      ),
      existing_event.id;
    return;
  end if;

  select role_row.*
  into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;

  if role_record.id is null then
    return query
    select 'role_not_found'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  select pg_catalog.array_agg(distinct requested.part order by requested.part)
  into approved_parts
  from pg_catalog.unnest(coalesce(p_local_parts, array[]::text[]))
    as requested(part);

  if approved_parts is null
    or pg_catalog.array_length(approved_parts, 1) is null
  then
    return query
    select 'inbox_required'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if exists (
    select 1
    from pg_catalog.unnest(approved_parts) as requested(part)
    where not exists (
      select 1
      from app.sending_inbox_function_names as approved
      where approved.local_part = requested.part
        and approved.retired_at is null
    )
  ) then
    return query
    select 'inbox_not_function_named'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if exists (
    select 1
    from app.sending_domains as domain_row
    where domain_row.domain_name = p_domain_name
  ) then
    return query
    select 'domain_already_ordered'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  insert into app.sending_domains (
    id,
    company_id,
    domain_name,
    status,
    ordered_at,
    created_by_member_id
  )
  values (
    new_domain_id,
    role_record.company_id,
    p_domain_name,
    'requested'::app.domain_status,
    pg_catalog.transaction_timestamp(),
    p_actor_member_id
  );

  -- Warm-up has not started, so there is no clock, no health score and no cap.
  -- Slow ramp is written on explicitly rather than left to the column default,
  -- because PRD V1-OUT-5 requires it enabled, not merely defaulted.
  insert into app.sending_inboxes (
    sending_domain_id,
    company_id,
    local_part,
    email,
    warmup_status,
    warmup_enabled,
    slow_ramp_enabled,
    assigned_role_id,
    assigned_at
  )
  select
    new_domain_id,
    role_record.company_id,
    requested.part,
    (requested.part || '@' || p_domain_name::text)::extensions.citext,
    'not_started'::app.inbox_warmup_status,
    true,
    true,
    p_role_id,
    pg_catalog.transaction_timestamp()
  from pg_catalog.unnest(approved_parts) as requested(part);

  select
    pg_catalog.array_agg(
      inbox_row.id order by inbox_row.local_part collate pg_catalog."C"
    ),
    (
      pg_catalog.array_agg(
        inbox_row.id order by inbox_row.local_part collate pg_catalog."C"
      )
    )[1]
  into created_inbox_ids, primary_inbox_id
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = new_domain_id;

  select campaign_row.id
  into new_campaign_id
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id;

  -- PRD V1-OUT-3: the sending identity is per campaign, so it lives on the
  -- campaign version rather than on the inbox. The caller defaults it from the
  -- Role's hiring manager; the warmed inbox stays reusable across Roles.
  if new_campaign_id is null then
    new_campaign_id := pg_catalog.gen_random_uuid();

    insert into app.campaigns (
      id,
      company_id,
      role_id,
      status,
      current_version_id,
      created_by_member_id
    )
    values (
      new_campaign_id,
      role_record.company_id,
      p_role_id,
      'draft'::app.campaign_status,
      new_version_id,
      p_actor_member_id
    );

    insert into app.campaign_versions (
      id,
      campaign_id,
      company_id,
      version_number,
      sending_inbox_id,
      sender_display_name,
      signature_text,
      schema_version,
      created_by_member_id
    )
    values (
      new_version_id,
      new_campaign_id,
      role_record.company_id,
      1,
      primary_inbox_id,
      pg_catalog.btrim(p_sender_display_name),
      pg_catalog.btrim(p_signature_text),
      1,
      p_actor_member_id
    );
  end if;

  insert into app.outbox_events (
    id,
    aggregate_type,
    aggregate_id,
    event_type,
    payload_json,
    payload_schema_version,
    idempotency_key,
    correlation_id
  )
  values (
    new_event_id,
    'sending_domain',
    new_domain_id,
    'sending_domain.order_requested',
    pg_catalog.jsonb_build_object(
      'sendingDomainId', new_domain_id,
      'companyId', role_record.company_id,
      'roleId', p_role_id,
      'sendingInboxIds', pg_catalog.to_jsonb(created_inbox_ids)
    ),
    1,
    p_idempotency_key,
    p_correlation_id
  );

  insert into app.audit_events (
    action,
    resource_type,
    resource_id,
    actor_kind,
    member_id,
    correlation_id,
    before_json,
    after_json,
    occurred_at
  )
  values (
    'sending_domain.ordered',
    'sending_domain',
    new_domain_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'status', 'requested',
      'inboxCount', pg_catalog.array_length(created_inbox_ids, 1)
    ),
    pg_catalog.transaction_timestamp()
  );

  return query
  select 'ordered'::text, new_domain_id, new_campaign_id, new_event_id;
end
$function$;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values ('20260901011636', '20260827114317', null);

reset search_path;
reset role;

commit;
