begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- A mailbox carries a title, not a sign-off sentence
-- ---------------------------------------------------------------------------

-- `signature_text` held a free-text closing that the provider appended to every
-- message. The campaign copy already ends with the sender's name, so that
-- appended sentence repeated what the body had just said. A closing earns its
-- place only if it carries something the body cannot: who the person is. So the
-- mailbox stores the sender's title and Provena composes the closing inside the
-- message, and nothing is ever sent to the provider as an account signature.
--
-- The title is required. Every mailbox sends as a person with a role, and an
-- optional field would leave the closing looking different from one mailbox to
-- the next for no reason a recipient could see.
--
-- The trigger's column list depends on the column being dropped, so it goes
-- first and comes back below over the title.
drop trigger sending_inboxes_freeze_sent_identity on app.sending_inboxes;

alter table app.sending_inboxes
  add column title text;

-- No production mailbox exists: no real order has been placed, so every row
-- here is a local or CI fixture. The column is still filled from what the row
-- already carries rather than from a constant, because a constant would quietly
-- become somebody's job title if a real row did turn up. A signature was
-- written as a name over a title, so its last line is the candidate.
update app.sending_inboxes
set title = coalesce(
  nullif(
    pg_catalog.left(
      pg_catalog.btrim(pg_catalog.split_part(signature_text, E'\n', -1)),
      60
    ),
    ''
  ),
  '—'
);

-- A one-line signature is the person's own name, and a two-line one often ended
-- on the Company rather than on a role. Either would install a name as somebody
-- else's job title, and a title freezes the moment its mailbox sends, so both
-- become the placeholder: an operator reading "—" can see the title was never
-- set, where "Warp" or "Mike Delgado" reads like a fact somebody chose.
update app.sending_inboxes as inbox_row
set title = '—'
from app.companies as company_row
where company_row.id = inbox_row.company_id
  and (
    pg_catalog.lower(inbox_row.title)
      = pg_catalog.lower(inbox_row.first_name || ' ' || inbox_row.last_name)
    or pg_catalog.lower(inbox_row.title) = pg_catalog.lower(company_row.name)
  );

alter table app.sending_inboxes
  alter column title set not null,
  add constraint sending_inboxes_title_check check (
    pg_catalog.btrim(title) <> ''
    and pg_catalog.char_length(title) <= 60
  ),
  drop column signature_text;

comment on column app.sending_inboxes.title is
  'What the human this mailbox is does, such as "Head of Talent". Required, because Provena composes the closing of every message from the name and this; bounded on the same terms as the two names.';

-- Same guarantee as 20260903031043 over the columns that now make up the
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
    and new.title is not distinct from old.title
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
  before update of first_name, last_name, title
  on app.sending_inboxes
  for each row
  execute function private.freeze_sent_sender_identity();

comment on trigger sending_inboxes_freeze_sent_identity on app.sending_inboxes is
  'A mailbox that has sent cannot change who it sends as, because app.messages points at the mailbox rather than recording the name and title it used. Retire and replace instead of renaming.';

-- ---------------------------------------------------------------------------
-- The three commands that write an identity
-- ---------------------------------------------------------------------------

-- Each `p_inboxes` element is {localPart, firstName, lastName, title}; between
-- one and three entries. Everything else is as 20260903031043 left it.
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

-- A parameter cannot be renamed in place, so the two commands that took
-- `p_signature_text` are dropped and recreated around `p_title`. Their bodies
-- are otherwise as 20260904040000 and 20260904050000 left them.
drop function private.add_role_sending_mailbox(
  uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid
);

create function private.add_role_sending_mailbox(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_local_part extensions.citext,
  p_first_name text,
  p_last_name text,
  p_title text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  sending_inbox_id uuid,
  outbox_event_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  domain_record app.sending_domains%rowtype;
  existing_event app.outbox_events%rowtype;
  normalized_local_part text;
  live_inbox_count integer;
  new_inbox_id uuid := pg_catalog.gen_random_uuid();
  new_event_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid;
    return;
  end if;

  normalized_local_part := pg_catalog.lower(
    pg_catalog.btrim(coalesce(p_local_part::text, ''))
  );

  -- The column checks would refuse a bad local part, name or title anyway;
  -- refusing here names the problem instead of raising a constraint violation
  -- the caller must decode. The local-part shape is the one the column
  -- enforces.
  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or p_correlation_id is null
    or p_role_id is null
    or normalized_local_part = ''
    or pg_catalog.char_length(normalized_local_part) > 64
    or normalized_local_part !~ '^[a-z0-9]+([._-][a-z0-9]+)*$'
    or coalesce(pg_catalog.btrim(p_first_name), '') = ''
    or pg_catalog.char_length(pg_catalog.btrim(p_first_name)) > 60
    or coalesce(pg_catalog.btrim(p_last_name), '') = ''
    or pg_catalog.char_length(pg_catalog.btrim(p_last_name)) > 60
    or coalesce(pg_catalog.btrim(p_title), '') = ''
    or pg_catalog.char_length(pg_catalog.btrim(p_title)) > 60
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid;
    return;
  end if;

  -- Re-running the same confirmation returns the first result rather than
  -- ordering a second account. The outbox key is the identity of the intent.
  select event_row.*
  into existing_event
  from app.outbox_events as event_row
  where event_row.idempotency_key = p_idempotency_key;

  if existing_event.id is not null then
    if existing_event.event_type <> 'provena/role-sending.mailbox.requested.v1' then
      return query select 'invalid_request'::text, null::uuid, null::uuid;
      return;
    end if;
    return query
    select 'already_added'::text, existing_event.aggregate_id, existing_event.id;
    return;
  end if;

  -- An archived Role has stopped sending, and its domain stays attached only
  -- so that un-archiving restores it; it is not a Role a mailbox can be added
  -- to, so it is reported as absent rather than as a domain problem.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;

  if role_record.id is null
    or role_record.status = 'archived'::app.role_status
  then
    return query select 'role_not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  -- Locked so that two operators adding a mailbox at once are counted one
  -- after the other; the deferred table trigger would refuse a fourth at
  -- commit anyway, but a named outcome is the contract and the lock keeps it.
  select domain_row.* into domain_record
  from app.sending_domains as domain_row
  where domain_row.role_id = p_role_id
    and domain_row.retired_at is null
  for update;

  if domain_record.id is null
    or domain_record.status not in (
      'provisioning'::app.domain_status,
      'warming'::app.domain_status,
      'ready'::app.domain_status
    )
  then
    return query select 'domain_not_ready'::text, null::uuid, null::uuid;
    return;
  end if;

  select pg_catalog.count(*)::integer into live_inbox_count
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = domain_record.id
    and inbox_row.retired_at is null;

  if live_inbox_count >= 3 then
    return query select 'too_many_inboxes'::text, null::uuid, null::uuid;
    return;
  end if;

  -- `email` is unique across every row, retired ones included, so a retired
  -- mailbox still holds its address and the local part is taken.
  if exists (
    select 1
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = domain_record.id
      and inbox_row.local_part = normalized_local_part
  ) then
    return query select 'local_part_taken'::text, null::uuid, null::uuid;
    return;
  end if;

  -- The connection is copied from the domain so the mailbox is addressable by
  -- `app.messages` from its first send; the mapping arrives with the sync once
  -- the provider has created the account. Warm-up has not started, so there is
  -- no clock, no score and no provider-reported cap. Slow ramp is written on
  -- explicitly rather than left to the column default, because PRD V1-OUT-5
  -- requires it enabled.
  insert into app.sending_inboxes (
    id, sending_domain_id, company_id, local_part, email,
    first_name, last_name, title,
    warmup_status, warmup_enabled, slow_ramp_enabled, provider_connection_id
  )
  values (
    new_inbox_id,
    domain_record.id,
    domain_record.company_id,
    normalized_local_part,
    (normalized_local_part || '@' || domain_record.domain_name::text)::extensions.citext,
    pg_catalog.btrim(p_first_name),
    pg_catalog.btrim(p_last_name),
    pg_catalog.btrim(p_title),
    'not_started'::app.inbox_warmup_status,
    true,
    true,
    domain_record.provider_connection_id
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  )
  values (
    new_event_id,
    'sending_inbox',
    new_inbox_id,
    'provena/role-sending.mailbox.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_event_id,
      'companyId', domain_record.company_id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', new_inbox_id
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
    'role_sending.mailbox_added',
    'sending_inbox',
    new_inbox_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'sendingDomainId', domain_record.id,
      'domainStatus', domain_record.status,
      'warmupStatus', 'not_started',
      'liveInboxCount', live_inbox_count + 1
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'added'::text, new_inbox_id, new_event_id;
end
$function$;

comment on function private.add_role_sending_mailbox(
  uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid
) is
  'Adds one not_started mailbox to a Role''s already-ordered domain and appends the provena/role-sending.mailbox.requested.v1 outbox row that later orders it as an extra provider account. Refused while the domain is requested, failed or retired, at three live mailboxes, and for a taken local part; contacts no provider.';

drop function private.update_sending_inbox_identity(
  uuid, uuid, uuid, text, text, text, uuid
);

create function private.update_sending_inbox_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sending_inbox_id uuid,
  p_first_name text,
  p_last_name text,
  p_title text,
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
  next_title text;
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
  next_title := pg_catalog.btrim(coalesce(p_title, ''));

  -- The column checks would refuse a blank or over-long value anyway; refusing
  -- here names the problem instead of raising a constraint violation the
  -- caller must decode. A blank title is refused like a blank name: the
  -- composed closing has no shape without one.
  if p_sending_inbox_id is null
    or p_correlation_id is null
    or next_first_name = ''
    or pg_catalog.char_length(next_first_name) > 60
    or next_last_name = ''
    or pg_catalog.char_length(next_last_name) > 60
    or next_title = ''
    or pg_catalog.char_length(next_title) > 60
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
  if next_title <> inbox_record.title then
    changed_fields := pg_catalog.array_append(changed_fields, 'title');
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
      title = next_title,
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
  'Corrects the person one mailbox sends as - both names and the title - while it has never sent. Refused once app.messages points at the mailbox, which the freeze trigger also refuses; contacts no provider, because nothing about the title is held there.';

-- ---------------------------------------------------------------------------
-- Retiring a Role's sending, and the gap that left
-- ---------------------------------------------------------------------------

-- Retiring took only one refusal: a mailbox that had already sent. Nothing
-- asked whether the Role's campaign was live, so a launched campaign that had
-- not yet sent could have its domain and mailboxes retired out from under it,
-- leaving the campaign pointing at infrastructure that no longer exists. The
-- only thing standing in the way today is that the card does not render the
-- control on a live Role, and a guard that lives in button placement stops
-- working the moment a second entry point exists: this action is reachable by
-- any active Member, and there is no permission tier.
--
-- `has_sent` takes precedence over `campaign_live`. It is the more specific
-- fact and the more permanent one: sent mail is a matter of record whatever
-- the campaign later does, while a live campaign can be paused or archived.
-- The two read differently on purpose, because their fixes are different.
create or replace function private.retire_role_sending(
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

  -- A paused campaign counts as live: it was launched, it is still pointing at
  -- this domain, and resuming it must not find the sending gone.
  if exists (
    select 1
    from app.campaigns as campaign_row
    where campaign_row.role_id = p_role_id
      and campaign_row.status in (
        'launched'::app.campaign_status,
        'paused'::app.campaign_status
      )
  ) then
    return query select 'campaign_live'::text, null::jsonb;
    return;
  end if;

  select
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'localPart', inbox_row.local_part,
        'firstName', inbox_row.first_name,
        'lastName', inbox_row.last_name,
        'title', inbox_row.title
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
  'Retires a Role''s live sending domain and every mailbox on it so a different domain can be set up, and returns the retired mailboxes so the setup dialog can reopen with them. Refused once any of those mailboxes has sent, and refused while the Role''s campaign is launched or paused; has_sent takes precedence. The draft campaign is left alone and no provider is contacted.';

-- ---------------------------------------------------------------------------
-- What the readers carry
-- ---------------------------------------------------------------------------

-- Each loader loses the signature. The web loader carries the title in its
-- place, because the card shows it beside the sender's name and the edit dialog
-- reopens with it. The two provisioning intents drop it outright: an order
-- names the person by first and last name, and nothing about a title is ever
-- sent to the provider. `create or replace` cannot change a return type, so
-- each is dropped and recreated; the rest of the column order is unchanged.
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
  inbox_title text,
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
    inbox_row.title,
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

-- The sync keys the effect that carries an identity to the provider on what it
-- carries, and the title is part of the identity Provena stores, so it crosses
-- here even though only the two names are ever patched.
drop function private.list_sending_inboxes_for_provider_sync(integer);

create function private.list_sending_inboxes_for_provider_sync(
  p_limit integer
)
returns table (
  sending_inbox_id uuid,
  sending_domain_id uuid,
  email text,
  first_name text,
  last_name text,
  title text,
  warmup_status text,
  has_sent boolean,
  provider_mapping_id uuid,
  last_health_sync_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Provider sync batch size must be between 1 and 100.';
  end if;

  return query
  select
    inbox_row.id,
    inbox_row.sending_domain_id,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.title,
    inbox_row.warmup_status::text,
    exists (
      select 1
      from app.messages as message_row
      where message_row.sender_sending_inbox_id = inbox_row.id
    ),
    inbox_row.provider_mapping_id,
    inbox_row.last_health_sync_at
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where inbox_row.retired_at is null
    and domain_row.retired_at is null
    and domain_row.status in (
      'requested'::app.domain_status,
      'provisioning'::app.domain_status,
      'warming'::app.domain_status,
      'ready'::app.domain_status
    )
  order by inbox_row.last_health_sync_at asc nulls first, inbox_row.id
  limit p_limit;
end
$function$;

drop function private.load_role_sending_intent(uuid);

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
    inbox_row.warmup_status::text
  from app.sending_domains as domain_row
  left join app.sending_inboxes as inbox_row
    on inbox_row.sending_domain_id = domain_row.id
    and inbox_row.retired_at is null
  where domain_row.id = p_sending_domain_id
  order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
$function$;

drop function private.load_role_sending_mailbox_intent(uuid);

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
    inbox_row.warmup_status::text
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where inbox_row.id = p_sending_inbox_id
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.freeze_sent_sender_identity(),
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid),
  private.add_role_sending_mailbox(
    uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid
  ),
  private.update_sending_inbox_identity(uuid, uuid, uuid, text, text, text, uuid),
  private.retire_role_sending(uuid, uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid),
  private.list_sending_inboxes_for_provider_sync(integer),
  private.load_role_sending_intent(uuid),
  private.load_role_sending_mailbox_intent(uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid),
  private.add_role_sending_mailbox(
    uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid
  ),
  private.update_sending_inbox_identity(uuid, uuid, uuid, text, text, text, uuid),
  private.retire_role_sending(uuid, uuid, uuid, uuid),
  private.load_sending_inboxes(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.list_sending_inboxes_for_provider_sync(integer),
  private.load_role_sending_intent(uuid),
  private.load_role_sending_mailbox_intent(uuid)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904070000', '20260827114317', null);

reset search_path;
reset role;

commit;
