begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- The sending model the product owner settled on 2026-09-01, replacing the
-- Company-shared domain and the spare pool.
--
-- A Role owns one sending domain and up to three mailboxes on it. Each mailbox
-- is a person: `sarah@warpcareers.com`, not `recruiting@warpcareers.com`, and a
-- different person per mailbox. Archiving a Role keeps all of it attached, so a
-- client who pauses hiring and returns months later un-archives the Role and
-- everything is still there.
--
-- Three consequences follow from "the mailbox is a person", and they are the
-- reason this is one migration rather than five:
--
-- 1. The sending identity moves from `campaign_versions` to the mailbox. One
--    display name per campaign cannot serve three mailboxes belonging to three
--    people; mail from mike@ signed "Sarah" is the failure that model allows.
--    Address, display name and signature are facts about one human, so they
--    live on one row and the wrong combination becomes unrepresentable.
-- 2. `campaign_versions.sending_inbox_id` goes with it. A Role sends across all
--    its mailboxes for volume, so there is no single "the campaign's inbox",
--    and a stored pointer could only ever be a stale subset of the answer.
-- 3. The Role↔mailbox link becomes the domain. `assigned_role_id` was a second
--    way to say what the domain already says, and two ways to say one thing is
--    two ways to disagree.
--
-- Deliberately given up: a warmed mailbox no longer survives the person leaving.
-- Function naming existed for exactly that, and the product owner has traded it
-- for mail that comes from a named human. When Sarah leaves, her mailbox is
-- dead weight and the Role warms a replacement — an operational event with a
-- four-day recovery, not a rename.

-- No environment holds product sending rows, and a backfill would have to guess
-- which Role owns a Company-scoped domain. Assert rather than guess.
do $assert_empty$
begin
  if exists (select 1 from app.sending_domains)
    or exists (select 1 from app.sending_inboxes)
  then
    raise exception
      'sending rows exist; this consolidation cannot infer Role ownership, so migrate them by hand'
      using errcode = 'check_violation';
  end if;
end
$assert_empty$;

-- ---------------------------------------------------------------------------
-- Provena's own sending numbers, in one row
-- ---------------------------------------------------------------------------

-- The table stops being only about warm-up once it carries the daily cap, so it
-- takes the name it now deserves. The cap is Provena's number rather than the
-- provider's: 15 a day per mailbox, so a Role holding three sends 45. It lives
-- here for the same reason the warm-up thresholds do — moving it is a settings
-- change rather than a deploy.
alter table app.sending_warmup_policy rename to sending_policy;

alter table app.sending_policy rename constraint sending_warmup_policy_pkey
  to sending_policy_pkey;
alter table app.sending_policy rename constraint sending_warmup_policy_singleton_check
  to sending_policy_singleton_check;
alter table app.sending_policy rename constraint sending_warmup_policy_hours_check
  to sending_policy_hours_check;
alter table app.sending_policy rename constraint sending_warmup_policy_score_check
  to sending_policy_score_check;
alter table app.sending_policy rename constraint sending_warmup_policy_member_fkey
  to sending_policy_member_fkey;

alter table app.sending_policy
  add column inbox_daily_send_cap smallint not null default 15,
  add constraint sending_policy_daily_cap_check check (
    inbox_daily_send_cap between 1 and 1000
  );

alter table app.sending_policy alter column inbox_daily_send_cap drop default;

comment on column app.sending_policy.inbox_daily_send_cap is
  'Emails per day Provena will send from one mailbox. Provena-owned, not the provider''s: nothing enforces it yet because nothing sends yet, and the dispatcher that does must not exceed it.';

-- ---------------------------------------------------------------------------
-- One domain per Role
-- ---------------------------------------------------------------------------

alter table app.sending_domains
  add column role_id uuid not null,
  add constraint sending_domains_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  add constraint sending_domains_one_per_role_key unique (role_id);

-- A Role's domain must belong to that Role's Company. Company ownership is what
-- every data-access scope is drawn on, so the two cannot be allowed to drift.
create function private.assert_domain_role_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from app.roles as role_row
    where role_row.id = new.role_id
      and role_row.company_id = new.company_id
  ) then
    raise exception
      'sending domain % cannot belong to a Role at another Company', new.id
      using errcode = 'check_violation';
  end if;
  return new;
end
$function$;

create trigger sending_domains_role_company_check
  before insert or update of role_id, company_id
  on app.sending_domains
  for each row
  execute function private.assert_domain_role_company();

-- ---------------------------------------------------------------------------
-- The mailbox is a person
-- ---------------------------------------------------------------------------

-- The spare pool's machinery reads assigned_role_id, so it goes first.
drop function private.assign_sending_inbox(uuid, uuid, uuid, uuid);
drop function private.release_sending_inbox(uuid, uuid, uuid);
drop trigger sending_inboxes_assignment_company_check on app.sending_inboxes;
drop function private.assert_inbox_role_company();

alter table app.sending_inboxes
  drop constraint sending_inboxes_assignment_completeness_check,
  drop constraint sending_inboxes_assigned_role_fkey;

drop index app.sending_inboxes_assigned_role_idx;

alter table app.sending_inboxes
  drop column assigned_role_id,
  drop column assigned_at;

alter table app.sending_inboxes
  add column sender_display_name text not null,
  add column signature_text text not null,
  add constraint sending_inboxes_sender_display_name_check check (
    pg_catalog.btrim(sender_display_name) <> ''
    and pg_catalog.length(sender_display_name) <= 120
  ),
  add constraint sending_inboxes_signature_check check (
    pg_catalog.btrim(signature_text) <> ''
    and pg_catalog.length(signature_text) <= 2000
  );

comment on column app.sending_inboxes.sender_display_name is
  'The human this mailbox is. Lives here rather than on the campaign because a Role sends from several mailboxes belonging to several people, and one name per campaign would sign mail from one person as another.';

-- Three mailboxes per Role, and the Role owns exactly one domain, so the limit
-- is expressed per domain. A statement-level trigger because a single insert
-- adds several rows and a row-level check would see only one at a time.
create function private.assert_domain_inbox_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  offending uuid;
begin
  select inbox_row.sending_domain_id
  into offending
  from app.sending_inboxes as inbox_row
  where inbox_row.retired_at is null
  group by inbox_row.sending_domain_id
  having pg_catalog.count(*) > 3
  limit 1;

  if offending is not null then
    raise exception 'sending domain % may hold at most three mailboxes', offending
      using errcode = 'check_violation';
  end if;

  return null;
end
$function$;

create constraint trigger sending_inboxes_domain_limit_check
  after insert or update on app.sending_inboxes
  deferrable initially deferred
  for each row
  execute function private.assert_domain_inbox_limit();

-- ---------------------------------------------------------------------------
-- The campaign version keeps the sequence and nothing about identity
-- ---------------------------------------------------------------------------

alter table app.campaign_versions
  drop column sending_inbox_id,
  drop column sender_display_name,
  drop column signature_text;

-- ---------------------------------------------------------------------------
-- Archiving a Role stops its campaign and keeps the sending assets
-- ---------------------------------------------------------------------------

-- The domain and mailboxes are archived by association: they belong to the Role,
-- so the Role's status is what says whether they are dormant. Nothing is set on
-- archive and nothing has to be unset on unarchive, which is what makes coming
-- back months later work rather than merely be intended.
--
-- The campaign is different. A launched campaign under an archived Role is an
-- illegal state rather than a dormant one, so it stops. A trigger rather than a
-- step inside an archive command because that command belongs to another slice
-- and does not exist yet; a rule that only holds when a caller remembers it is
-- not a rule.
create function private.stop_campaign_on_role_archive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update app.campaigns as campaign_row
  set
    status = 'archived'::app.campaign_status,
    archived_at = pg_catalog.transaction_timestamp(),
    lock_version = campaign_row.lock_version + 1
  where campaign_row.role_id = new.id
    and campaign_row.status <> 'archived'::app.campaign_status;

  return new;
end
$function$;

create trigger roles_archive_stops_campaign
  after update of status on app.roles
  for each row
  when (
    new.status = 'archived'::app.role_status
    and old.status is distinct from 'archived'::app.role_status
  )
  execute function private.stop_campaign_on_role_archive();

comment on trigger roles_archive_stops_campaign on app.roles is
  'Archiving a Role stops its campaign. The domain and mailboxes stay attached so un-archiving restores everything.';

-- The accessor takes the table's new name and its new column.
drop function private.current_sending_warmup_policy();

create function private.current_sending_policy()
returns table (
  minimum_warmup_hours integer,
  minimum_health_score smallint,
  inbox_daily_send_cap smallint
)
language sql
stable
set search_path = ''
as $function$
  select
    policy_row.minimum_warmup_hours,
    policy_row.minimum_health_score,
    policy_row.inbox_daily_send_cap
  from app.sending_policy as policy_row
  where policy_row.id
$function$;

-- ---------------------------------------------------------------------------
-- Readers
-- ---------------------------------------------------------------------------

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
  published_member_count bigint,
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
    campaign_row.id,
    campaign_row.status,
    campaign_row.lock_version,
    campaign_row.current_version_id,
    campaign_row.launched_version_id,
    campaign_row.client_reviewed_version_id,
    coalesce(membership_count.total, 0),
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
  -- A Role owns one domain, so this is a join rather than a pick. The lateral
  -- that used to choose the Company's newest domain is what made a second Role
  -- read as though it already had sending infrastructure.
  left join app.sending_domains as domain_row
    on domain_row.role_id = role_row.id
    and domain_row.retired_at is null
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
  inbox_sender_display_name text,
  inbox_signature_text text,
  inbox_warmup_status app.inbox_warmup_status,
  inbox_warmup_enabled boolean,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_slow_ramp_enabled boolean,
  inbox_daily_cap smallint,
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
    inbox_row.sender_display_name,
    inbox_row.signature_text,
    inbox_row.warmup_status,
    inbox_row.warmup_enabled,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.slow_ramp_enabled,
    inbox_row.daily_cap,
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
  inbox_sender_display_name text,
  inbox_warmup_status text,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_safe_to_send_at timestamptz,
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
    inbox_row.sender_display_name,
    inbox_row.warmup_status::text,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.safe_to_send_at,
    holder.id,
    holder.title
  from app.sending_domains as domain_row
  -- The holder is the Role that owns the domain. Every mailbox on it belongs to
  -- that Role, so there is no per-mailbox holder to resolve any more.
  join app.roles as holder on holder.id = domain_row.role_id
  left join app.sending_inboxes as inbox_row
    on inbox_row.sending_domain_id = domain_row.id
    and inbox_row.retired_at is null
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

-- ---------------------------------------------------------------------------
-- Setup Sending: one command, one transaction, no provider call
-- ---------------------------------------------------------------------------

-- Replaces private.order_sending_domain. A Role's sending setup happens once:
-- its domain and its mailboxes are ordered together, because a domain with no
-- mailbox cannot send and a mailbox needs a domain to exist on.
--
-- Each mailbox carries its own person. `p_inboxes` is a JSON array of
-- {localPart, senderDisplayName, signatureText}; between one and three entries.
--
-- Like the command it replaces, this writes durable intent and an outbox row in
-- one transaction and contacts no provider. The outbox row is what a dispatcher
-- will later turn into the real Instantly order.
create function private.setup_role_sending(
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
  new_version_id uuid := pg_catalog.gen_random_uuid();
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
    if existing_event.event_type <> 'role_sending.setup_requested' then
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

  -- Every entry must name a person. A blank display name would produce mail
  -- from nobody, which the column check refuses anyway; refusing here names the
  -- problem instead of raising a constraint violation the caller must decode.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_inboxes) as entry
    where coalesce(pg_catalog.btrim(entry.value ->> 'localPart'), '') = ''
      or coalesce(pg_catalog.btrim(entry.value ->> 'senderDisplayName'), '') = ''
      or coalesce(pg_catalog.btrim(entry.value ->> 'signatureText'), '') = ''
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
    sender_display_name, signature_text,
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
    pg_catalog.btrim(entry.value ->> 'senderDisplayName'),
    pg_catalog.btrim(entry.value ->> 'signatureText'),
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

  -- The campaign version carries the sequence only. Who the mail comes from is
  -- a property of the mailbox it leaves through.
  if new_campaign_id is null then
    new_campaign_id := pg_catalog.gen_random_uuid();

    insert into app.campaigns (
      id, company_id, role_id, status, current_version_id, created_by_member_id
    )
    values (
      new_campaign_id, role_record.company_id, p_role_id,
      'draft'::app.campaign_status, new_version_id, p_actor_member_id
    );

    insert into app.campaign_versions (
      id, campaign_id, company_id, version_number, schema_version, created_by_member_id
    )
    values (
      new_version_id, new_campaign_id, role_record.company_id, 1, 1, p_actor_member_id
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
    'role_sending.setup_requested',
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

drop function private.order_sending_domain(
  uuid, uuid, uuid, extensions.citext, text[], text, text, text, uuid
);


-- ---------------------------------------------------------------------------
-- Launch
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-4, unchanged as a hard block. What changes is which mailbox the
-- gate reads: a Role sends across all its mailboxes, so the gate asks whether
-- *any* of them can send rather than whether one named mailbox can. A Role with
-- one warm mailbox launches at fifteen a day rather than waiting for the other
-- two, and a mailbox added later warms without blocking a running campaign.
--
-- When nothing is sendable the refusal reports the mailbox closest to ready, so
-- the CPL is told the operand they are actually waiting on rather than a
-- generic no.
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

  if version_record.id is null then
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

revoke all privileges on function
  private.current_sending_policy(),
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid),
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid),
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid),
  private.assert_domain_role_company(),
  private.assert_domain_inbox_limit(),
  private.stop_campaign_on_role_archive()
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid),
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid),
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid)
to provena_web;


insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values ('20260902004107', '20260827114317', null);

reset search_path;
reset role;

commit;
