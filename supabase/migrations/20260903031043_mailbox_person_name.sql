begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- A mailbox is a person, and the sending provider addresses that person by
-- first and last name: it requires both per mailbox, refuses the whole order
-- when the last name is blank, and composes the From name from the pair. It
-- has no separate display-name field. One free-text `sender_display_name`
-- therefore could not be sent as stored, and splitting it at order time would
-- guess at a boundary the operator never confirmed. The two names replace it;
-- the From name is "First Last", and a title such as "Head of Talent" belongs
-- in the signature.

-- The trigger's column list depends on the column being dropped, so it goes
-- first and comes back below on the two names.
drop trigger sending_inboxes_freeze_sent_identity on app.sending_inboxes;

alter table app.sending_inboxes
  add column first_name text,
  add column last_name text;

-- No production row exists. Local and CI rows are disposable fixtures whose
-- display names read "First Last" or "First Last at Company", so the first
-- token becomes the first name and the remainder the last name; a lone token
-- gets a placeholder rather than a guess, because the check below refuses a
-- blank and nothing downstream sends it.
update app.sending_inboxes
set
  first_name = pg_catalog.left(
    pg_catalog.split_part(pg_catalog.btrim(sender_display_name), ' ', 1),
    60
  ),
  last_name = coalesce(
    nullif(
      pg_catalog.left(
        pg_catalog.btrim(
          pg_catalog.substr(
            pg_catalog.btrim(sender_display_name),
            pg_catalog.length(
              pg_catalog.split_part(
                pg_catalog.btrim(sender_display_name), ' ', 1
              )
            ) + 1
          )
        ),
        60
      ),
      ''
    ),
    '—'
  );

alter table app.sending_inboxes
  alter column first_name set not null,
  alter column last_name set not null,
  add constraint sending_inboxes_first_name_check check (
    pg_catalog.btrim(first_name) <> ''
    and pg_catalog.char_length(first_name) <= 60
  ),
  add constraint sending_inboxes_last_name_check check (
    pg_catalog.btrim(last_name) <> ''
    and pg_catalog.char_length(last_name) <= 60
  ),
  drop column sender_display_name;

comment on column app.sending_inboxes.first_name is
  'The given name of the human this mailbox is. Lives here rather than on the campaign because a Role sends from several mailboxes belonging to several people; the provider requires it per mailbox and builds the From name from it and last_name.';

comment on column app.sending_inboxes.last_name is
  'The family name of the human this mailbox is. Required because the provider refuses an order with a blank one; a title belongs in signature_text, not here.';

-- Same guarantee as 20260902043251 over the columns that now make up the
-- identity: a mailbox that has sent cannot change who it sends as.
create or replace function private.freeze_sent_sender_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- `is not distinct from` rather than `=` so the guard does not depend on the
  -- columns staying NOT NULL. The early return matters because a trigger
  -- declared `of <columns>` fires on what the SET list names rather than on
  -- what actually changed, so a full-row write that carries the identity
  -- unchanged reaches here.
  if new.first_name is not distinct from old.first_name
    and new.last_name is not distinct from old.last_name
    and new.signature_text is not distinct from old.signature_text
  then
    return new;
  end if;

  if exists (
    select 1
    from app.messages as message_row
    where message_row.sender_sending_inbox_id = old.id
  ) then
    raise exception
      'sending inbox % has sent, so the person it sends as is a matter of record; retire it and set up a replacement instead',
      old.id
      using errcode = 'check_violation';
  end if;

  return new;
end
$function$;

create trigger sending_inboxes_freeze_sent_identity
  before update of first_name, last_name, signature_text
  on app.sending_inboxes
  for each row
  execute function private.freeze_sent_sender_identity();

comment on trigger sending_inboxes_freeze_sent_identity on app.sending_inboxes is
  'A mailbox that has sent cannot change who it sends as, because app.messages points at the mailbox rather than recording the name it used. Retire and replace instead of renaming.';

-- Each `p_inboxes` element is {localPart, firstName, lastName, signatureText};
-- between one and three entries. Everything else is as 20260903000639 left it.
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

  -- Every entry must name a person by first and last name. The provider
  -- refuses the whole order on a blank last name, and the column checks refuse
  -- a blank or over-long name anyway; refusing here names the problem instead
  -- of raising a constraint violation the caller must decode.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_inboxes) as entry
    where coalesce(pg_catalog.btrim(entry.value ->> 'localPart'), '') = ''
      or coalesce(pg_catalog.btrim(entry.value ->> 'firstName'), '') = ''
      or pg_catalog.char_length(pg_catalog.btrim(entry.value ->> 'firstName')) > 60
      or coalesce(pg_catalog.btrim(entry.value ->> 'lastName'), '') = ''
      or pg_catalog.char_length(pg_catalog.btrim(entry.value ->> 'lastName')) > 60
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
    first_name, last_name, signature_text,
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

-- The loaders change their return columns, which `create or replace` cannot
-- do, so both are dropped and recreated. Column order is otherwise unchanged.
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
    inbox_row.first_name,
    inbox_row.last_name,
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

revoke all privileges on function
  private.freeze_sent_sender_identity(),
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values ('20260903031043', '20260827114317', null);

reset search_path;
reset role;

commit;
