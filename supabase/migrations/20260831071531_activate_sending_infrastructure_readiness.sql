begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- PRD V1-OUT-2: inboxes are function-named, never person-named, so the warmed
-- asset survives a hiring-manager change. A pattern cannot tell "talent" from
-- "tarik", so the rule is a closed reference table and a foreign key: the
-- database refuses a person-named inbox rather than trusting the writer, and
-- approving another function name stays a data change rather than a deploy.
create table app.sending_inbox_function_names (
  local_part text not null,
  purpose text not null,
  added_at timestamptz not null default pg_catalog.transaction_timestamp(),
  retired_at timestamptz,
  constraint sending_inbox_function_names_pkey primary key (local_part),
  constraint sending_inbox_function_names_shape_check check (
    local_part ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'
    and pg_catalog.length(local_part) <= 64
  ),
  constraint sending_inbox_function_names_purpose_check check (
    pg_catalog.btrim(purpose) <> ''
  )
);

insert into app.sending_inbox_function_names (local_part, purpose)
values
  ('recruiting', 'Primary outbound recruiting inbox'),
  ('talent', 'Warmed second inbox for a concurrent role'),
  ('careers', 'Careers-page facing inbox'),
  ('hiring', 'Hiring-team inbox'),
  ('jobs', 'Job-listing inbox'),
  ('people', 'People-team inbox'),
  ('team', 'General team inbox');

-- PRD V1-OUT-5: the daily cap is a property of what the provider actually sold,
-- not a number in code. The ceiling for each account type lives here so the
-- pilot order's observed type (provider spike P3) is recorded without a deploy.
create table app.sending_account_types (
  account_type text not null,
  daily_cap_ceiling smallint not null,
  purpose text not null,
  added_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_account_types_pkey primary key (account_type),
  constraint sending_account_types_ceiling_key unique (
    account_type,
    daily_cap_ceiling
  ),
  constraint sending_account_types_shape_check check (
    account_type ~ '^[a-z][a-z0-9]*(_[a-z0-9]+)*$'
    and pg_catalog.length(account_type) <= 64
  ),
  constraint sending_account_types_ceiling_check check (daily_cap_ceiling > 0),
  constraint sending_account_types_purpose_check check (
    pg_catalog.btrim(purpose) <> ''
  )
);

insert into app.sending_account_types (
  account_type,
  daily_cap_ceiling,
  purpose
)
values
  (
    'dfy_mailbox',
    30,
    'Done-for-you mailbox on the deliverability ceiling PRD V1-OUT-5 names'
  ),
  (
    'airmail_mailbox',
    20,
    'AirMail mailbox, which the provider caps below the V1-OUT-5 ceiling'
  );

-- PRD V1-OUT-27: the readiness gate is (elapsed >= time floor) AND (health >=
-- threshold). Both policy values are rows rather than constants or environment
-- variables, because the requirement is that a settings change moves them while
-- a hosted environment variable would need a redeploy. The 96-hour floor is the
-- bottom of the PRD's four-to-five day range.
--
-- The health threshold ships at 70, and the number it is deliberately not is
-- 90. Instantly's guidance names "health above 90" in the same breath as
-- "two to three weeks of warm-up"; those are one recommendation for cold sales
-- mail, and V1-OUT-27 already rejects its timing half on the grounds that
-- recruiting mail sent one-to-one draws a materially lower complaint rate.
-- Taking the aggressive half of the time decision and the conservative half of
-- the health decision would leave health binding at roughly two weeks and make
-- the four-to-five day policy decorative. So the time floor is the gate, and
-- this operand is the circuit breaker that holds the door shut for a domain
-- warming badly rather than the bar for a domain warming excellently.
--
-- 70 is a placeholder chosen for coherence with the policy above, not a value
-- derived from evidence: no account has ever reported a score, because nothing
-- writes one until provider synchronisation lands. Provider spike P3 records
-- the first real series and this value is expected to move onto it.
create table app.sending_warmup_policy (
  -- One row by construction: the gate must never be ambiguous about which
  -- policy it read.
  id boolean not null default true,
  minimum_warmup_hours integer not null,
  minimum_health_score smallint not null,
  updated_by_member_id uuid,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_warmup_policy_pkey primary key (id),
  constraint sending_warmup_policy_singleton_check check (id),
  constraint sending_warmup_policy_hours_check check (
    minimum_warmup_hours between 1 and 8760
  ),
  constraint sending_warmup_policy_score_check check (
    minimum_health_score between 0 and 100
  ),
  constraint sending_warmup_policy_member_fkey
    foreign key (updated_by_member_id) references app.members (id)
    on delete restrict
);

insert into app.sending_warmup_policy (
  minimum_warmup_hours,
  minimum_health_score
)
values (96, 70);

-- PRD V1-OUT-26/27: the gate needs operands. The baseline stored an outcome
-- (warmup_status, safe_to_send_at) but neither input, so readiness could only
-- be asserted by whatever wrote the status. These columns are the inputs, named
-- for what they mean to Provena rather than for the provider field that will
-- fill them.
alter table app.sending_inboxes
  add column warmup_started_at timestamptz,
  add column warmup_health_score smallint,
  add column slow_ramp_enabled boolean not null default true,
  add column provider_account_type text,
  add column daily_cap_ceiling smallint;

-- The configured cap becomes an optional downward override of the ceiling the
-- account type carries. Before an account type is recorded there is no ceiling
-- and therefore no cap: an inbox whose provider account is unknown cannot be
-- launched from, which is the honest outcome rather than a default of thirty.
alter table app.sending_inboxes
  alter column daily_cap drop default,
  alter column daily_cap drop not null;

alter table app.sending_inboxes
  drop constraint sending_inboxes_daily_cap_check,
  drop constraint sending_inboxes_local_part_check;

alter table app.sending_inboxes
  add constraint sending_inboxes_local_part_function_fkey
    foreign key (local_part)
    references app.sending_inbox_function_names (local_part)
    on delete restrict,
  -- The ceiling is copied beside the account type it came from, and the
  -- composite key makes that copy provably the derivation rather than a number
  -- a writer chose. Both columns are nullable, so MATCH SIMPLE alone would
  -- accept a half-filled pair; the completeness check closes that.
  add constraint sending_inboxes_account_type_fkey
    foreign key (provider_account_type, daily_cap_ceiling)
    references app.sending_account_types (account_type, daily_cap_ceiling)
    on delete restrict,
  add constraint sending_inboxes_account_type_completeness_check check (
    (provider_account_type is null) = (daily_cap_ceiling is null)
  ),
  add constraint sending_inboxes_daily_cap_check check (
    daily_cap is null
    or (
      daily_cap_ceiling is not null
      and daily_cap between 1 and daily_cap_ceiling
    )
  ),
  add constraint sending_inboxes_health_score_check check (
    warmup_health_score is null or warmup_health_score between 0 and 100
  ),
  add constraint sending_inboxes_warmup_clock_check check (
    warmup_started_at is not null
    or warmup_status in ('not_started', 'failed', 'retired')
  ),
  -- safe_to_send_at is the readiness gate's output. It may exist only once the
  -- clock it is projected from exists, and no gate reads it back.
  add constraint sending_inboxes_safe_to_send_derivation_check check (
    safe_to_send_at is null or warmup_started_at is not null
  );

-- The version override loses its literal for the same reason the inbox cap did.
-- Its upper bound is the inbox's effective cap, which lives on another table,
-- so it is enforced in private.launch_campaign rather than pretended here.
alter table app.campaign_versions
  drop constraint campaign_versions_cap_check,
  add constraint campaign_versions_cap_check check (
    daily_cap_override is null or daily_cap_override >= 1
  );

create index sending_inboxes_domain_warmup_idx
  on app.sending_inboxes (sending_domain_id, warmup_status);

-- PRD V1-OUT-27 in one place. Callers that only need the hard block ask this;
-- packages/domain computes the same predicate and additionally explains which
-- operand failed, which is what the screen and the refusal message need.
create function private.inbox_warmup_is_ready(
  p_warmup_started_at timestamptz,
  p_warmup_health_score smallint,
  p_minimum_warmup_hours integer,
  p_minimum_health_score smallint,
  p_now timestamptz
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select
    p_warmup_started_at is not null
    and p_warmup_health_score is not null
    and p_now >= p_warmup_started_at
      + pg_catalog.make_interval(hours => p_minimum_warmup_hours)
    and p_warmup_health_score >= p_minimum_health_score
$function$;

-- The projection the screen shows as "safe to send from". It is derived from
-- the clock and the policy floor, and is never read back into the gate.
create function private.inbox_safe_to_send_at(
  p_warmup_started_at timestamptz,
  p_minimum_warmup_hours integer
)
returns timestamptz
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select case
    when p_warmup_started_at is null then null
    else p_warmup_started_at
      + pg_catalog.make_interval(hours => p_minimum_warmup_hours)
  end
$function$;

create function private.current_sending_warmup_policy()
returns table (
  minimum_warmup_hours integer,
  minimum_health_score smallint
)
language sql
stable
set search_path = ''
as $function$
  select policy_row.minimum_warmup_hours, policy_row.minimum_health_score
  from app.sending_warmup_policy as policy_row
  where policy_row.id
$function$;

-- Zero rows means the caller is not an active Member; one row with a null role
-- identifier means the Role does not exist. Both are distinguishable without
-- telling an unauthenticated caller whether a Role exists.
create function private.load_role_outreach_summary(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  role_id uuid,
  role_title text,
  company_id uuid,
  company_name text,
  company_slug text,
  hiring_manager_name text,
  hiring_manager_email text,
  sending_domain_id uuid,
  domain_name text,
  domain_status app.domain_status,
  domain_ordered_at timestamptz,
  campaign_id uuid,
  campaign_status app.campaign_status,
  campaign_lock_version bigint,
  current_version_id uuid,
  launched_version_id uuid,
  client_reviewed_version_id uuid,
  sender_display_name text,
  signature_text text,
  campaign_sending_inbox_id uuid,
  campaign_daily_cap_override smallint,
  published_member_count bigint,
  policy_minimum_warmup_hours integer,
  policy_minimum_health_score smallint
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    role_row.id,
    role_row.title,
    role_row.company_id,
    company_row.name,
    company_row.slug::text,
    role_row.hiring_manager_name,
    role_row.hiring_manager_email::text,
    domain_row.id,
    domain_row.domain_name::text,
    domain_row.status,
    domain_row.ordered_at,
    campaign_row.id,
    campaign_row.status,
    campaign_row.lock_version,
    campaign_row.current_version_id,
    campaign_row.launched_version_id,
    campaign_row.client_reviewed_version_id,
    version_row.sender_display_name,
    version_row.signature_text,
    version_row.sending_inbox_id,
    version_row.daily_cap_override,
    coalesce(membership_count.total, 0),
    policy.minimum_warmup_hours,
    policy.minimum_health_score
  from private.current_sending_warmup_policy() as policy
  left join app.roles as role_row
    on role_row.id = p_role_id
  left join app.companies as company_row
    on company_row.id = role_row.company_id
  left join app.campaigns as campaign_row
    on campaign_row.role_id = role_row.id
  left join app.campaign_versions as version_row
    on version_row.id = campaign_row.current_version_id
  -- V1 keeps one lookalike domain per Company (PRD V1-OUT-1). A retired domain
  -- is history, so the newest live order is the one this screen is about.
  left join lateral (
    select live_domain.*
    from app.sending_domains as live_domain
    where live_domain.company_id = role_row.company_id
      and live_domain.status <> 'retired'
    order by live_domain.ordered_at desc nulls last, live_domain.created_at desc
    limit 1
  ) as domain_row on true
  left join lateral (
    select pg_catalog.count(*) as total
    from app.campaign_memberships as membership_row
    where membership_row.campaign_id = campaign_row.id
  ) as membership_count on true
  where exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  )
$function$;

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

-- PRD V1-OUT-1: the availability this reports is Provena's own record of what
-- has been ordered. Registrar availability needs the provider call that this
-- slice deliberately does not make, so the answer must not be dressed up as one.
create function private.check_sending_domain_availability(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_domain_name extensions.citext
)
returns table (outcome text)
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when not exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    ) then 'actor_forbidden'
    when exists (
      select 1
      from app.sending_domains as domain_row
      where domain_row.domain_name = p_domain_name
    ) then 'already_ordered'
    else 'unclaimed'
  end::text
$function$;

-- PRD V1-OUT-1/2/3 and ADR 0005. This writes the durable intent and the outbox
-- row that will later cause the provider order, in one transaction, and makes
-- no provider call itself. The outbox payload carries identifiers only; the
-- dispatcher reads the rows.
create function private.order_sending_domain(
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
    slow_ramp_enabled
  )
  select
    new_domain_id,
    role_record.company_id,
    requested.part,
    (requested.part || '@' || p_domain_name::text)::extensions.citext,
    'not_started'::app.inbox_warmup_status,
    true,
    true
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

-- PRD V1-OUT-5: downward only. The ceiling comes from the recorded account type
-- and the configured cap may only move toward one, so a mistaken raise is
-- refused here as well as by the check constraint.
create function private.configure_inbox_daily_cap(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sending_inbox_id uuid,
  p_daily_cap smallint
)
returns table (
  outcome text,
  configured_daily_cap smallint,
  configured_daily_cap_ceiling smallint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  effective_cap smallint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query
    select 'actor_forbidden'::text, null::smallint, null::smallint;
    return;
  end if;

  select inbox_row.*
  into inbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = p_sending_inbox_id
  for update;

  if inbox_record.id is null then
    return query
    select 'inbox_not_found'::text, null::smallint, null::smallint;
    return;
  end if;

  if inbox_record.daily_cap_ceiling is null then
    return query
    select 'account_type_unknown'::text, null::smallint, null::smallint;
    return;
  end if;

  effective_cap :=
    coalesce(inbox_record.daily_cap, inbox_record.daily_cap_ceiling);

  if p_daily_cap is null or p_daily_cap < 1 then
    return query
    select
      'cap_out_of_range'::text,
      effective_cap,
      inbox_record.daily_cap_ceiling;
    return;
  end if;

  if p_daily_cap > inbox_record.daily_cap_ceiling then
    return query
    select
      'cap_above_ceiling'::text,
      effective_cap,
      inbox_record.daily_cap_ceiling;
    return;
  end if;

  if p_daily_cap > effective_cap then
    return query
    select
      'cap_raise_forbidden'::text,
      effective_cap,
      inbox_record.daily_cap_ceiling;
    return;
  end if;

  if p_daily_cap = effective_cap and inbox_record.daily_cap is not null then
    return query
    select 'unchanged'::text, effective_cap, inbox_record.daily_cap_ceiling;
    return;
  end if;

  update app.sending_inboxes as inbox_row
  set daily_cap = p_daily_cap,
      updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = p_sending_inbox_id;

  insert into app.audit_events (
    action,
    resource_type,
    resource_id,
    actor_kind,
    member_id,
    before_json,
    after_json,
    occurred_at
  )
  values (
    'sending_inbox.daily_cap_lowered',
    'sending_inbox',
    p_sending_inbox_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    pg_catalog.jsonb_build_object('dailyCap', effective_cap),
    pg_catalog.jsonb_build_object('dailyCap', p_daily_cap),
    pg_catalog.transaction_timestamp()
  );

  return query
  select 'configured'::text, p_daily_cap, inbox_record.daily_cap_ceiling;
end
$function$;

-- PRD V1-OUT-4: the hard block, at the database door as well as in the server
-- action, so a caller that reaches PostgreSQL directly is refused too. Every
-- unmet gate is reported rather than only the first: the warm-up gate is one of
-- several preconditions, and a message naming only it would misdescribe what is
-- actually blocking the launch. There is no override argument by design.
create function private.launch_campaign(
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
  resolved_cap smallint;
  safe_to_send timestamptz;
  previous_status app.campaign_status;
  published_members bigint;
  updated_lock_version bigint;
begin
  select policy_row.*
  into policy_record
  from private.current_sending_warmup_policy() as policy_row;

  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query
    select
      'actor_forbidden'::text, null::text[], null::app.campaign_status,
      null::bigint, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score;
    return;
  end if;

  select campaign_row.*
  into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query
    select
      'campaign_not_found'::text, null::text[], null::app.campaign_status,
      null::bigint, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score;
    return;
  end if;

  previous_status := campaign_record.status;

  if p_expected_lock_version is not null
    and campaign_record.lock_version <> p_expected_lock_version
  then
    return query
    select
      'conflict'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint,
      null::timestamptz, null::smallint, policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score;
    return;
  end if;

  if previous_status in ('launched', 'paused') then
    return query
    select
      'already_launched'::text, array[]::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint,
      null::timestamptz, null::smallint, policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score;
    return;
  end if;

  if previous_status = 'archived' then
    return query
    select
      'campaign_archived'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint,
      null::timestamptz, null::smallint, policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score;
    return;
  end if;

  select version_row.*
  into version_record
  from app.campaign_versions as version_row
  where version_row.id = campaign_record.current_version_id;

  if version_record.id is null then
    gates := pg_catalog.array_append(gates, 'sequence_version');
  else
    select inbox_row.*
    into inbox_record
    from app.sending_inboxes as inbox_row
    where inbox_row.id = version_record.sending_inbox_id;
  end if;

  if inbox_record.id is null then
    gates := pg_catalog.array_append(gates, 'sending_inbox');
  else
    safe_to_send := private.inbox_safe_to_send_at(
      inbox_record.warmup_started_at,
      policy_record.minimum_warmup_hours
    );

    if inbox_record.warmup_started_at is null then
      gates := pg_catalog.array_append(gates, 'warmup_not_started');
    elsif pg_catalog.transaction_timestamp() < safe_to_send then
      gates := pg_catalog.array_append(gates, 'warmup_time_floor');
    end if;

    if inbox_record.warmup_health_score is null then
      gates := pg_catalog.array_append(gates, 'warmup_health_unknown');
    elsif inbox_record.warmup_health_score
      < policy_record.minimum_health_score
    then
      gates := pg_catalog.array_append(gates, 'warmup_health');
    end if;

    if inbox_record.retired_at is not null
      or not inbox_record.warmup_enabled
      or inbox_record.warmup_status in ('paused', 'failed', 'retired')
    then
      gates := pg_catalog.array_append(gates, 'inbox_unusable');
    end if;

    if inbox_record.daily_cap_ceiling is null then
      gates := pg_catalog.array_append(gates, 'inbox_account_type');
    else
      resolved_cap :=
        coalesce(inbox_record.daily_cap, inbox_record.daily_cap_ceiling);

      -- A version asking to send more than the inbox allows is refused rather
      -- than quietly clamped. Silently lowering a send volume the operator
      -- chose would hide a real disagreement about how much this inbox may do.
      if version_record.daily_cap_override is not null
        and version_record.daily_cap_override > resolved_cap
      then
        gates := pg_catalog.array_append(gates, 'campaign_cap_override');
      else
        resolved_cap :=
          coalesce(version_record.daily_cap_override, resolved_cap);
      end if;
    end if;
  end if;

  -- PRD V1-OUT-28, owned by the client-review slice. It is evaluated here so a
  -- refusal never implies the warm-up gate is the only thing in the way, and a
  -- campaign with no version fails it: nothing has been reviewed.
  if version_record.id is null
    or campaign_record.client_reviewed_version_id is null
    or campaign_record.client_reviewed_version_id <> version_record.id
  then
    gates := pg_catalog.array_append(gates, 'client_review');
  end if;

  select pg_catalog.count(*)
  into published_members
  from app.campaign_memberships as membership_row
  where membership_row.campaign_id = campaign_record.id;

  -- PRD V1-OUT-16, owned by the publish slice.
  if published_members = 0 then
    gates := pg_catalog.array_append(gates, 'published_members');
  end if;

  if pg_catalog.array_length(gates, 1) is not null then
    return query
    select
      'blocked'::text, gates, previous_status, campaign_record.lock_version,
      inbox_record.warmup_started_at, inbox_record.warmup_health_score,
      safe_to_send, resolved_cap, policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score;
    return;
  end if;

  update app.campaigns as campaign_row
  set
    status = 'launched'::app.campaign_status,
    launched_version_id = version_record.id,
    launched_at = pg_catalog.transaction_timestamp(),
    lock_version = campaign_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where campaign_row.id = p_campaign_id
  returning campaign_row.lock_version into updated_lock_version;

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
    'campaign.launched',
    'campaign',
    p_campaign_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    pg_catalog.jsonb_build_object('status', previous_status),
    pg_catalog.jsonb_build_object('status', 'launched'),
    pg_catalog.transaction_timestamp()
  );

  return query
  select
    'launched'::text, array[]::text[], 'launched'::app.campaign_status,
    updated_lock_version, inbox_record.warmup_started_at,
    inbox_record.warmup_health_score, safe_to_send, resolved_cap,
    policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
end
$function$;

revoke all privileges on function
  private.inbox_warmup_is_ready(
    timestamptz, smallint, integer, smallint, timestamptz
  ),
  private.inbox_safe_to_send_at(timestamptz, integer),
  private.current_sending_warmup_policy(),
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.check_sending_domain_availability(uuid, uuid, extensions.citext),
  private.order_sending_domain(
    uuid, uuid, uuid, extensions.citext, text[], text, text, text, uuid
  ),
  private.configure_inbox_daily_cap(uuid, uuid, uuid, smallint),
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

-- Sending setup is an operator screen, so only the web runtime opens these
-- doors. Provider synchronisation of the warm-up clock and health score is a
-- separate slice and will grant the worker its own function.
grant execute on function
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.check_sending_domain_availability(uuid, uuid, extensions.citext),
  private.order_sending_domain(
    uuid, uuid, uuid, extensions.citext, text[], text, text, text, uuid
  ),
  private.configure_inbox_daily_cap(uuid, uuid, uuid, smallint),
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid)
to provena_web;

-- New product tables join the default-deny baseline: RLS on, every privilege
-- revoked, and only the backup role may read.
do $product_table_security$
declare
  table_name text;
begin
  foreach table_name in array array[
    'sending_inbox_function_names',
    'sending_account_types',
    'sending_warmup_policy'
  ]
  loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security',
      table_name
    );
    execute pg_catalog.format(
      'revoke all privileges on table app.%I from public, anon, authenticated, service_role, authenticator, provena_web, provena_worker, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on table app.%I to provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'create policy %I on app.%I as permissive for select to provena_backup using (true)',
      table_name || '_backup_select',
      table_name
    );
  end loop;
end
$product_table_security$;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260831071531',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
