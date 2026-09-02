begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- PRD V1-OUT-5, amended 2026-09-01: the provider owns the daily cap.
--
-- The previous model made the cap Provena's to manage: an account type was
-- recorded on the inbox, its ceiling was copied beside it under a composite
-- foreign key, an operator could revise the cap downward, and a campaign
-- version could ask for less. That model existed to stop Provena promising a
-- send volume the mailbox could not carry.
--
-- It is removed because the provider already enforces its own limit and there
-- is no operational reason to hold a second, lower one. Under-using a cap is
-- not a problem worth a settings screen, a protected function, a domain module
-- and two launch gates. What remains is a single number the provider reports,
-- which Provena displays and never writes.
--
-- Two launch gates go with it. `inbox_account_type` refused a launch when no
-- account type was recorded, and `campaign_cap_override` refused a version
-- asking for more than the inbox allowed. Neither can arise once Provena stops
-- managing the number: an unknown cap is a fact we have not yet been told, not
-- a reason to withhold sending, and there is nothing left to override.

-- The cap is provider-reported from here on. Nothing in Provena writes it, so
-- it keeps only the constraint that makes it meaningful.
alter table app.sending_inboxes
  drop constraint sending_inboxes_account_type_fkey,
  drop constraint sending_inboxes_account_type_completeness_check,
  drop constraint sending_inboxes_daily_cap_check;

alter table app.sending_inboxes
  drop column provider_account_type,
  drop column daily_cap_ceiling;

alter table app.sending_inboxes
  add constraint sending_inboxes_daily_cap_check check (
    daily_cap is null or daily_cap > 0
  );

comment on column app.sending_inboxes.daily_cap is
  'Sends per day the provider reports for this mailbox. Provider-owned: no Provena command writes it, and it is not a launch precondition. Null means the provider has not reported one yet.';

-- A campaign version can no longer ask for a different number than the mailbox
-- carries, because there is no longer a Provena-side number to disagree with.
alter table app.campaign_versions
  drop constraint campaign_versions_cap_check,
  drop column daily_cap_override;

drop table app.sending_account_types;

drop function private.configure_inbox_daily_cap(uuid, uuid, uuid, smallint);

-- The three readers lose their cap-model columns. Postgres cannot change a
-- function's return type in place, so each is dropped and recreated rather than
-- replaced.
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
  inbox_daily_cap smallint,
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
    inbox_row.daily_cap,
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
  order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
$function$;

drop function private.load_role_outreach_summary(uuid, uuid, uuid);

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

drop function private.load_company_sending_infrastructure(uuid, uuid, uuid);

create function private.load_company_sending_infrastructure(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  domain_id uuid,
  domain_name text,
  domain_status text,
  domain_ordered_at timestamptz,
  inbox_id uuid,
  inbox_local_part text,
  inbox_email text,
  inbox_warmup_status text,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_safe_to_send_at timestamptz,
  inbox_daily_cap smallint,
  holding_role_id uuid,
  holding_role_title text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    domain_row.id,
    domain_row.domain_name::text,
    domain_row.status::text,
    domain_row.ordered_at,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.warmup_status::text,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.safe_to_send_at,
    inbox_row.daily_cap,
    holder.id,
    holder.title
  from app.sending_domains as domain_row
  left join app.sending_inboxes as inbox_row
    on inbox_row.sending_domain_id = domain_row.id
    and inbox_row.retired_at is null
  -- The holder is the Role that assignment records, not one inferred from a
  -- campaign version. A version keeps naming an inbox after the Role releases
  -- it, so deriving the holder from a version reports a spare as still held.
  left join app.roles as holder
    on holder.id = inbox_row.assigned_role_id
  where domain_row.company_id = p_company_id
    and domain_row.retired_at is null
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by domain_row.created_at, inbox_row.local_part collate pg_catalog."C"
$function$;

-- PRD V1-OUT-4. The gate set loses `inbox_account_type` and
-- `campaign_cap_override`; the other nine are unchanged. The effective cap is
-- now simply what the provider reported, reported for display rather than
-- consulted as a precondition.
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
    if version_record.id is not null then
      gates := pg_catalog.array_append(gates, 'sending_inbox');
    end if;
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

    -- Reported for the caller to display. A mailbox the provider has not yet
    -- reported a cap for still launches: not knowing the number is not a
    -- reason to withhold sending, and the provider enforces its own limit.
    resolved_cap := inbox_record.daily_cap;
  end if;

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
    lock_version = campaign_row.lock_version + 1
  where campaign_row.id = campaign_record.id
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
    campaign_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    pg_catalog.jsonb_build_object('status', previous_status),
    pg_catalog.jsonb_build_object(
      'status', 'launched',
      'publishedMembers', published_members
    ),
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
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid),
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

grant execute on function
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid),
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values ('20260901205459', '20260827114317', null);

reset search_path;
reset role;

commit;
