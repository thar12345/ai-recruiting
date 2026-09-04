begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- The launch gate reads the sequence, not the pointer at it
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-4 holds a campaign shut until its copy is ready, and the
-- `sequence_version` gate is the operand that says so. It only ever asked
-- whether `current_version_id` resolved to a row, and `setup_role_sending`
-- created an empty version 1 as a side effect of ordering a domain -- so the
-- gate was open on every Role from the moment its sending was set up, and a
-- campaign with no copy at all could pass the one check that exists to stop it.
--
-- Two changes close that, and they belong in one migration because either one
-- alone leaves the hole reachable: the gate now reads `app.campaign_steps`, and
-- setting sending up stops writing the version it has no copy to put in.
--
-- Existing empty version-1 rows are left alone. `app.campaign_versions` is
-- immutable by trigger, so they cannot be deleted, and they do not need to be:
-- they fail the new gate, and the sequence-save command appends over them.

-- ---------------------------------------------------------------------------
-- Launch
-- ---------------------------------------------------------------------------

-- Otherwise as 20260902004107 left it.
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
  policy_minimum_health_score smallint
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
      policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::text[], null::app.campaign_status,
      null::bigint, null::timestamptz, null::smallint, null::timestamptz, null::smallint,
      policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  previous_status := campaign_record.status;

  if p_expected_lock_version is not null
    and campaign_record.lock_version <> p_expected_lock_version
  then
    return query select 'conflict'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  if previous_status in ('launched', 'paused') then
    return query select 'already_launched'::text, array[]::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  if previous_status = 'archived' then
    return query select 'campaign_archived'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  select version_row.* into version_record
  from app.campaign_versions as version_row
  where version_row.id = campaign_record.current_version_id;

  -- The gate is the sequence, not the pointer at it. A version with no steps
  -- is a campaign nobody has written copy for, and until 2026-09-04 setting
  -- sending up created exactly that, so the one gate that exists to stop an
  -- empty campaign was satisfied by every Role the moment it was set up. Two
  -- steps with a body each and a subject on the first is the least that can be
  -- sent. Every clause counts rather than testing a row, so a blank or absent
  -- body or subject shuts the gate instead of slipping through as unknown.
  if not exists (
    select 1
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = version_record.id
    having pg_catalog.count(*) >= 2
      and pg_catalog.count(*) filter (
        where pg_catalog.btrim(step_row.body_template) <> ''
      ) = pg_catalog.count(*)
      and pg_catalog.count(*) filter (
        where step_row.position = 1
          and pg_catalog.btrim(step_row.subject_template) <> ''
      ) = 1
  ) then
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
  where membership_row.campaign_id = campaign_record.id;

  if published_members = 0 then
    gates := pg_catalog.array_append(gates, 'published_members');
  end if;

  if pg_catalog.array_length(gates, 1) is not null then
    return query select 'blocked'::text, gates, previous_status, campaign_record.lock_version,
      inbox_record.warmup_started_at, inbox_record.warmup_health_score, safe_to_send,
      resolved_cap, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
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
      'sendableInboxes', sendable_count
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'launched'::text, array[]::text[], 'launched'::app.campaign_status,
    updated_lock_version, inbox_record.warmup_started_at, inbox_record.warmup_health_score,
    safe_to_send, resolved_cap, policy_record.minimum_warmup_hours,
    policy_record.minimum_health_score;
end
$function$;

-- ---------------------------------------------------------------------------
-- Setting a Role's sending up
-- ---------------------------------------------------------------------------

-- Otherwise as 20260904070000 left it.
create or replace function private.setup_role_sending(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_domain_name extensions.citext,
  p_inboxes jsonb,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  sending_domain_id uuid,
  campaign_id uuid,
  outbox_event_id uuid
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
  new_event_id uuid := pg_catalog.gen_random_uuid();
  inbox_count integer;
  created_inbox_ids uuid[];
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or p_correlation_id is null
    or p_domain_name is null
    or p_inboxes is null
    or pg_catalog.jsonb_typeof(p_inboxes) <> 'array'
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- Re-running the same confirmation returns the first result rather than
  -- ordering a second domain. The outbox key is the identity of the intent.
  select event_row.*
  into existing_event
  from app.outbox_events as event_row
  where event_row.idempotency_key = p_idempotency_key;

  if existing_event.id is not null then
    if existing_event.event_type <> 'provena/role-sending.setup.requested.v1' then
      return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
      return;
    end if;
    return query
    select
      'already_set_up'::text,
      existing_event.aggregate_id,
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = p_role_id
      ),
      existing_event.id;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- A Role owns one domain, so a Role that has one has nothing to set up.
  if exists (
    select 1
    from app.sending_domains as domain_row
    where domain_row.role_id = p_role_id
      and domain_row.retired_at is null
  ) then
    return query
    select 'role_already_set_up'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  select pg_catalog.count(*)::integer into inbox_count
  from pg_catalog.jsonb_array_elements(p_inboxes) as entry;

  if inbox_count < 1 then
    return query select 'inbox_required'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if inbox_count > 3 then
    return query select 'too_many_inboxes'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- Every entry must name a person by first name, last name and title. The
  -- provider refuses the whole order on a blank last name, the composed closing
  -- has no shape without a title, and the column checks refuse a blank or
  -- over-long value anyway; refusing here names the problem instead of raising
  -- a constraint violation the caller must decode.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_inboxes) as entry
    where coalesce(pg_catalog.btrim(entry.value ->> 'localPart'), '') = ''
      or coalesce(pg_catalog.btrim(entry.value ->> 'firstName'), '') = ''
      or pg_catalog.char_length(pg_catalog.btrim(entry.value ->> 'firstName')) > 60
      or coalesce(pg_catalog.btrim(entry.value ->> 'lastName'), '') = ''
      or pg_catalog.char_length(pg_catalog.btrim(entry.value ->> 'lastName')) > 60
      or coalesce(pg_catalog.btrim(entry.value ->> 'title'), '') = ''
      or pg_catalog.char_length(pg_catalog.btrim(entry.value ->> 'title')) > 60
  ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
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
    id, company_id, role_id, domain_name, status, ordered_at, created_by_member_id
  )
  values (
    new_domain_id,
    role_record.company_id,
    p_role_id,
    p_domain_name,
    'requested'::app.domain_status,
    pg_catalog.transaction_timestamp(),
    p_actor_member_id
  );

  -- Warm-up has not started, so there is no clock, no health score and no
  -- provider-reported cap. Slow ramp is written on explicitly rather than left
  -- to the column default, because PRD V1-OUT-5 requires it enabled.
  insert into app.sending_inboxes (
    sending_domain_id, company_id, local_part, email,
    first_name, last_name, title,
    warmup_status, warmup_enabled, slow_ramp_enabled
  )
  select
    new_domain_id,
    role_record.company_id,
    pg_catalog.btrim(entry.value ->> 'localPart'),
    (
      pg_catalog.btrim(entry.value ->> 'localPart')
      || '@' || p_domain_name::text
    )::extensions.citext,
    pg_catalog.btrim(entry.value ->> 'firstName'),
    pg_catalog.btrim(entry.value ->> 'lastName'),
    pg_catalog.btrim(entry.value ->> 'title'),
    'not_started'::app.inbox_warmup_status,
    true,
    true
  from pg_catalog.jsonb_array_elements(p_inboxes) as entry;

  select pg_catalog.array_agg(inbox_row.id order by inbox_row.local_part collate pg_catalog."C")
  into created_inbox_ids
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = new_domain_id;

  select campaign_row.id into new_campaign_id
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id;

  -- PRD V1-OUT-7: setup attaches to the campaign that exists, or opens one if
  -- none does. It opens no version. Ordering a domain is not writing copy, and
  -- the empty version 1 this used to create was a sequence the launch gate then
  -- read as written. `current_version_id` stays null until a sequence is saved.
  if new_campaign_id is null then
    new_campaign_id := pg_catalog.gen_random_uuid();

    insert into app.campaigns (
      id, company_id, role_id, status, created_by_member_id
    )
    values (
      new_campaign_id, role_record.company_id, p_role_id,
      'draft'::app.campaign_status, p_actor_member_id
    );
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  )
  values (
    new_event_id,
    'sending_domain',
    new_domain_id,
    'provena/role-sending.setup.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_event_id,
      'companyId', role_record.company_id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', new_domain_id
    ),
    1,
    p_idempotency_key,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'role_sending.set_up',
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
  select 'set_up'::text, new_domain_id, new_campaign_id, new_event_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid),
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid),
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904080000', '20260827114317', null);

reset search_path;
reset role;

commit;
