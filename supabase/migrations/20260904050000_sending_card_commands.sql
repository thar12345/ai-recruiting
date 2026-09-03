begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- One *live* domain per Role
-- ---------------------------------------------------------------------------

-- `sending_domains_one_per_role_key` was `unique (role_id)` with no retired
-- filter, while every reader and `setup_role_sending`'s `role_already_set_up`
-- check ask only about domains with `retired_at is null`. The two disagreed the
-- moment a Role's domain was retired: setting sending up again passed the
-- function's own check and then failed on a raw unique violation the caller
-- could not decode. The partial index says what the product means — a Role has
-- at most one domain it is currently sending from — and leaves the retired
-- rows in place, which is what keeps their names claimed and their mailboxes
-- readable as history.
alter table app.sending_domains
  drop constraint sending_domains_one_per_role_key;

create unique index sending_domains_one_live_per_role_idx
  on app.sending_domains (role_id)
  where retired_at is null;

comment on index app.sending_domains_one_live_per_role_idx is
  'A Role has at most one domain it has not retired. Retired rows are excluded so a refused order can be retired and replaced; app.sending_domains.domain_name stays globally unique, so a retired name is still claimed.';

-- ---------------------------------------------------------------------------
-- Correcting the person a mailbox sends as
-- ---------------------------------------------------------------------------

-- Before the first send the identity is still a draft: nothing has been
-- claimed to anybody, so a typo costs a correction rather than a warmed
-- mailbox. `sending_inboxes_freeze_sent_identity` refuses the edit once
-- `app.messages` points at the mailbox, and it stays the backstop; this
-- function asks the same question first so a CPL is told the mailbox has sent
-- rather than handed a constraint violation.
--
-- The warm-up sync carries the correction to the provider: it compares the
-- stored names and signature with what the provider reports and patches the
-- difference, so nothing here contacts a provider.
create function private.update_sending_inbox_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sending_inbox_id uuid,
  p_first_name text,
  p_last_name text,
  p_signature_text text,
  p_correlation_id uuid
)
returns table (outcome text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  next_first_name text;
  next_last_name text;
  next_signature_text text;
  changed_fields text[] := array[]::text[];
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text;
    return;
  end if;

  next_first_name := pg_catalog.btrim(coalesce(p_first_name, ''));
  next_last_name := pg_catalog.btrim(coalesce(p_last_name, ''));
  next_signature_text := pg_catalog.btrim(coalesce(p_signature_text, ''));

  -- The column checks would refuse a blank or over-long value anyway; refusing
  -- here names the problem instead of raising a constraint violation the
  -- caller must decode.
  if p_sending_inbox_id is null
    or p_correlation_id is null
    or next_first_name = ''
    or pg_catalog.char_length(next_first_name) > 60
    or next_last_name = ''
    or pg_catalog.char_length(next_last_name) > 60
    or next_signature_text = ''
    or pg_catalog.char_length(next_signature_text) > 2000
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  -- A retired mailbox and an archived Role's mailbox are both reported as
  -- absent rather than as a refusal: neither is a mailbox anything will send
  -- from again, so there is no identity left to correct.
  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  join app.roles as role_row
    on role_row.id = domain_row.role_id
  where inbox_row.id = p_sending_inbox_id
    and inbox_row.retired_at is null
    and role_row.status <> 'archived'::app.role_status
  for update of inbox_row;

  if inbox_record.id is null then
    return query select 'inbox_not_found'::text;
    return;
  end if;

  if exists (
    select 1
    from app.messages as message_row
    where message_row.sender_sending_inbox_id = inbox_record.id
  ) then
    return query select 'already_sent'::text;
    return;
  end if;

  if next_first_name <> inbox_record.first_name then
    changed_fields := pg_catalog.array_append(changed_fields, 'firstName');
  end if;
  if next_last_name <> inbox_record.last_name then
    changed_fields := pg_catalog.array_append(changed_fields, 'lastName');
  end if;
  if next_signature_text <> inbox_record.signature_text then
    changed_fields := pg_catalog.array_append(changed_fields, 'signatureText');
  end if;

  -- Re-submitting the identity the mailbox already carries is not an edit, so
  -- it moves no timestamp and records no audit; the caller still hears that
  -- the mailbox now reads the way it asked for.
  if pg_catalog.array_length(changed_fields, 1) is null then
    return query select 'updated'::text;
    return;
  end if;

  -- Nothing maintains `updated_at` on this table, so the write sets it.
  update app.sending_inboxes as inbox_row
  set first_name = next_first_name,
      last_name = next_last_name,
      signature_text = next_signature_text,
      updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = inbox_record.id;

  -- Redacted: which parts of the identity moved, never the names themselves.
  -- The current identity is readable from the row; the audit exists to say an
  -- operator changed it and when.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'role_sending.identity_updated',
    'sending_inbox',
    inbox_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'sendingDomainId', inbox_record.sending_domain_id,
      'changedFields', pg_catalog.to_jsonb(changed_fields)
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'updated'::text;
end
$function$;

comment on function private.update_sending_inbox_identity(
  uuid, uuid, uuid, text, text, text, uuid
) is
  'Corrects the person one mailbox sends as while it has never sent. Refused once app.messages points at the mailbox, which the freeze trigger also refuses; contacts no provider, because the warm-up sync carries the change.';

-- ---------------------------------------------------------------------------
-- Retiring a Role's sending so it can be set up again
-- ---------------------------------------------------------------------------

-- A refused order the CPL can fix — a domain someone else already owns, a name
-- the provider will not register — is fixed by choosing a different domain.
-- The Role's sending is retired rather than deleted: the refused name stays
-- claimed by the global unique on `domain_name`, and the mailbox rows stay as
-- the record of what was asked for. The draft campaign is untouched, because
-- the sequence a CPL wrote has nothing to do with which domain carries it.
--
-- The returned mailboxes are what the setup dialog reopens with, so the CPL
-- retypes only the domain.
create function private.retire_role_sending(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  retired_mailboxes jsonb
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  domain_record app.sending_domains%rowtype;
  mailboxes jsonb;
  retired_count integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  -- An archived Role keeps its domain and mailboxes attached so that
  -- un-archiving restores them, so it is not a Role whose sending may be
  -- retired; it is reported as absent rather than as a sending problem.
  if not exists (
    select 1
    from app.roles as role_row
    where role_row.id = p_role_id
      and role_row.status <> 'archived'::app.role_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  -- Locked so that two operators retiring at once are serialized: the second
  -- one finds the domain already retired and is told there is nothing to do.
  select domain_row.* into domain_record
  from app.sending_domains as domain_row
  where domain_row.role_id = p_role_id
    and domain_row.retired_at is null
  for update;

  if domain_record.id is null then
    return query select 'nothing_to_retire'::text, null::jsonb;
    return;
  end if;

  -- A mailbox that has sent is a matter of record: app.messages points at the
  -- mailbox rather than recording the address it went out from, so retiring it
  -- would leave sent mail attributed to a mailbox nothing describes any more.
  if exists (
    select 1
    from app.messages as message_row
    join app.sending_inboxes as inbox_row
      on inbox_row.id = message_row.sender_sending_inbox_id
    where inbox_row.sending_domain_id = domain_record.id
  ) then
    return query select 'has_sent'::text, null::jsonb;
    return;
  end if;

  select
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'localPart', inbox_row.local_part,
        'firstName', inbox_row.first_name,
        'lastName', inbox_row.last_name,
        'signatureText', inbox_row.signature_text
      )
      order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
    ),
    pg_catalog.count(*)::integer
  into mailboxes, retired_count
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = domain_record.id
    and inbox_row.retired_at is null;

  update app.sending_inboxes as inbox_row
  set warmup_status = 'retired'::app.inbox_warmup_status,
      retired_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.sending_domain_id = domain_record.id
    and inbox_row.retired_at is null;

  update app.sending_domains as domain_row
  set status = 'retired'::app.domain_status,
      retired_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
  where domain_row.id = domain_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'role_sending.retired',
    'sending_domain',
    domain_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'status', domain_record.status,
      'failureCode', domain_record.failure_code
    ),
    pg_catalog.jsonb_build_object(
      'status', 'retired',
      'retiredMailboxCount', retired_count
    ),
    pg_catalog.transaction_timestamp()
  );

  return query
  select 'retired'::text, coalesce(mailboxes, '[]'::jsonb);
end
$function$;

comment on function private.retire_role_sending(uuid, uuid, uuid, uuid) is
  'Retires a Role''s live sending domain and every mailbox on it so a different domain can be set up, and returns the retired mailboxes so the setup dialog can reopen with them. Refused once any of those mailboxes has sent; the draft campaign is left alone and no provider is contacted.';

-- ---------------------------------------------------------------------------
-- What the readers were missing
-- ---------------------------------------------------------------------------

-- The provisioning writers record why an order failed and when the provider
-- accepted it, and the card already splits a failure by who can act on it, but
-- the Role loader carried neither column — so every failed domain read as a
-- reason Provena had not recorded. The loaders change their return columns,
-- which `create or replace` cannot do, so each is dropped and recreated; the
-- existing column order is unchanged.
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
    domain_row.provisioning_started_at,
    domain_row.failure_code,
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
  -- A Role owns one live domain, so this is a join rather than a pick. The
  -- lateral that used to choose the Company's newest domain is what made a
  -- second Role read as though it already had sending infrastructure.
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

-- The mailbox loader gains the provider's own daily cap, which the card shows
-- beside Provena's whenever the two disagree, and whether the mailbox has sent,
-- which is what decides whether its identity may still be corrected.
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
  inbox_provider_reported_daily_cap smallint,
  inbox_safe_to_send_at timestamptz,
  inbox_health_status text,
  inbox_last_health_sync_at timestamptz,
  inbox_has_sent boolean,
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
    inbox_row.provider_reported_daily_cap,
    inbox_row.safe_to_send_at,
    inbox_row.health_status,
    inbox_row.last_health_sync_at,
    exists (
      select 1
      from app.messages as message_row
      where message_row.sender_sending_inbox_id = inbox_row.id
    ),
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

-- The Company register shows the same domain states as the Role card and must
-- name a failure the same way, so it reads the same stored code.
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
  domain_failure_code text,
  inbox_id uuid,
  inbox_local_part text,
  inbox_email text,
  inbox_first_name text,
  inbox_last_name text,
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
    domain_row.failure_code,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.warmup_status::text,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.safe_to_send_at,
    holder.id,
    holder.title
  from app.sending_domains as domain_row
  -- The holder is the Role that owns the domain. Every mailbox on it belongs to
  -- that Role, so there is no per-mailbox holder to resolve.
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
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.update_sending_inbox_identity(uuid, uuid, uuid, text, text, text, uuid),
  private.retire_role_sending(uuid, uuid, uuid, uuid),
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.update_sending_inbox_identity(uuid, uuid, uuid, text, text, text, uuid),
  private.retire_role_sending(uuid, uuid, uuid, uuid),
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904050000', '20260827114317', null);

reset search_path;
reset role;

commit;
