begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- Outreach M3 (PUB-04). A launch needs an email-eligible membership, while
-- published lifecycle state continues to include all six membership states.
-- This replaces only the existing membership operand and summary projection;
-- it creates no provider campaign, outbox event, enrollment or send.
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

-- PostgreSQL requires an explicit recreation when OUT columns change.
-- Restore the same owner and grants in this transaction before the new web build.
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
  domain_provisioning_started_at timestamptz,
  domain_failure_code text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  campaign_lock_version bigint,
  current_version_id uuid,
  launched_version_id uuid,
  client_reviewed_version_id uuid,
  campaign_sequence_sendable boolean,
  member_counts_json jsonb,
  policy_minimum_warmup_hours integer,
  policy_minimum_health_score smallint,
  policy_inbox_daily_send_cap smallint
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
    domain_row.provisioning_started_at,
    domain_row.failure_code,
    campaign_row.id,
    campaign_row.status,
    campaign_row.lock_version,
    campaign_row.current_version_id,
    campaign_row.launched_version_id,
    campaign_row.client_reviewed_version_id,
    private.campaign_sequence_is_sendable(campaign_row.current_version_id),
    membership_count.counts,
    policy.minimum_warmup_hours,
    policy.minimum_health_score,
    policy.inbox_daily_send_cap
  from private.current_sending_policy() as policy
  left join app.roles as role_row
    on role_row.id = p_role_id
  left join app.companies as company_row
    on company_row.id = role_row.company_id
  left join app.campaigns as campaign_row
    on campaign_row.role_id = role_row.id
  -- A Role owns one domain, so this is a join rather than a pick.
  left join app.sending_domains as domain_row
    on domain_row.role_id = role_row.id
    and domain_row.retired_at is null
  left join lateral (
    select pg_catalog.jsonb_build_object(
      'pending', pg_catalog.count(*) filter (where membership_row.status = 'pending_enrichment'),
      'eligible', pg_catalog.count(*) filter (where membership_row.status = 'email_eligible'),
      'linkedinOnly', pg_catalog.count(*) filter (where membership_row.status = 'linkedin_only'),
      'blocked', pg_catalog.count(*) filter (where membership_row.status = 'blocked'),
      'enrolled', pg_catalog.count(*) filter (where membership_row.status = 'enrolled'),
      'completed', pg_catalog.count(*) filter (where membership_row.status = 'completed')
    ) as counts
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

comment on function private.launch_campaign(uuid, uuid, uuid, bigint, uuid) is
  'Active-Member-pair-checked launch. Requires an email_eligible member plus the unchanged mailbox, sequence and exact client-review gates. No provider or outbox effect.';
comment on function private.load_role_outreach_summary(uuid, uuid, uuid) is
  'Active-Member-pair-checked Outreach projection with exact pending, eligible, linkedinOnly, blocked, enrolled and completed counts. The eligible count is the Launch membership operand.';

revoke all privileges on function private.launch_campaign(uuid, uuid, uuid, bigint, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.launch_campaign(uuid, uuid, uuid, bigint, uuid) to provena_web;

revoke all privileges on function private.load_role_outreach_summary(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_role_outreach_summary(uuid, uuid, uuid) to provena_web;

-- The web build requires M3; the existing worker contract remains compatible.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20260907051537', '20260904200000', null);

reset search_path;
reset role;
commit;
