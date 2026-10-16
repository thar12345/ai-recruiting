begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create table app.company_sending_domains (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  domain_name extensions.citext not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_sending_domains_pkey primary key (id),
  constraint company_sending_domains_company_fkey foreign key (company_id)
    references app.companies(id) on delete restrict,
  constraint company_sending_domains_name_key unique (domain_name),
  constraint company_sending_domains_identity_key unique (id, company_id, domain_name)
);

comment on table app.company_sending_domains is
  'The company-owned domain identity shared by role-specific sending setups. The original setup ID is retained as this ID so existing dfy_domain provider mappings identify the same purchased domain.';

alter table app.company_sending_domains enable row level security;
revoke all on app.company_sending_domains from public, anon, authenticated,
  service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
  provena_release_operator, provena_backup;
grant select on app.company_sending_domains to provena_backup;
create policy backup_select on app.company_sending_domains
  for select to provena_backup using (true);

insert into app.company_sending_domains(id, company_id, domain_name, created_at)
select id, company_id, domain_name, created_at from app.sending_domains;

alter table app.sending_domains add column company_sending_domain_id uuid;
update app.sending_domains set company_sending_domain_id = id;
alter table app.sending_domains
  alter column company_sending_domain_id set not null,
  drop constraint sending_domains_domain_name_key,
  add constraint sending_domains_company_domain_fkey
    foreign key (company_sending_domain_id, company_id, domain_name)
    references app.company_sending_domains(id, company_id, domain_name) on delete restrict;
create index sending_domains_company_domain_idx
  on app.sending_domains(company_sending_domain_id);

comment on table app.sending_domains is
  'A role-specific sending setup on a company-owned domain. Readiness, retirement and mailbox capacity remain scoped to this setup; sharing its company domain never shares its mailboxes.';
comment on column app.sending_domains.company_sending_domain_id is
  'The physical company domain. A new domain order creates this identity with the original setup ID; another role references it and orders only extra accounts.';

create function private.attach_company_sending_domain()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    if row(new.company_sending_domain_id, new.company_id, new.domain_name, new.role_id)
      is distinct from row(old.company_sending_domain_id, old.company_id, old.domain_name, old.role_id)
    then
      raise exception using errcode = '23514', message = 'A sending setup cannot change its domain, company or role.';
    end if;
  elsif new.company_sending_domain_id is null then
    insert into app.company_sending_domains(id, company_id, domain_name)
    values(new.id, new.company_id, new.domain_name);
    new.company_sending_domain_id := new.id;
  end if;
  return new;
end
$function$;

create trigger sending_domains_company_domain_identity
before insert or update of company_sending_domain_id, company_id, domain_name, role_id
on app.sending_domains for each row execute function private.attach_company_sending_domain();

comment on function private.attach_company_sending_domain() is
  'Preserves the existing new-domain ordering door while creating a unique company domain, and prevents moving a role sending setup after creation.';

create function private.load_reusable_company_sending_domains(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid
)
returns table(outcome text, role_lock_version bigint, domains_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare role_record app.roles%rowtype;
begin
  if not exists(select 1 from app.members m where m.id = p_actor_member_id
    and m.auth_user_id = p_actor_auth_user_id and m.status = 'active') then
    return query select 'actor_forbidden'::text, null::bigint, null::jsonb;
    return;
  end if;
  select r.* into role_record from app.roles r where r.id = p_role_id;
  if role_record.id is null or role_record.status = 'archived' then
    return query select 'role_not_found'::text, null::bigint, null::jsonb;
    return;
  end if;
  return query select 'ready'::text, role_record.lock_version,
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', d.id, 'domainName', d.domain_name::text,
      'unavailableLocalParts', coalesce((
        select pg_catalog.jsonb_agg(i.local_part order by i.local_part)
        from app.sending_inboxes i join app.sending_domains s on s.id = i.sending_domain_id
        where s.company_sending_domain_id = d.id
      ), '[]'::jsonb)
    ) order by d.domain_name::text), '[]'::jsonb)
  from app.company_sending_domains d
  where d.company_id = role_record.company_id
    and exists (
      select 1 from app.provider_object_mappings mapping
      join app.provider_connections connection on connection.id = mapping.provider_connection_id
      where mapping.internal_type = 'sending_domain' and mapping.internal_id = d.id
        and mapping.object_type = 'dfy_domain' and mapping.deleted_at is null
        and pg_catalog.lower(mapping.external_id) = pg_catalog.lower(d.domain_name::text)
        and connection.provider = 'instantly' and connection.scope_type = 'global'
        and connection.scope_key = 'global' and connection.status = 'connected'
        and connection.revoked_at is null
    );
end
$function$;

comment on function private.load_reusable_company_sending_domains(uuid, uuid, uuid) is
  'Active-Member read of provider-mapped domains belonging to the target role company. Includes claimed addresses, including retired mailboxes, and the role revision for setup confirmation.';

create function private.reuse_company_sending_domain(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_company_sending_domain_id uuid, p_expected_role_lock_version bigint,
  p_inboxes jsonb, p_idempotency_key uuid, p_correlation_id uuid
)
returns table(outcome text, sending_domain_id uuid, outbox_event_ids uuid[])
language plpgsql security definer set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  domain_record app.company_sending_domains%rowtype;
  replay app.idempotency_records%rowtype;
  command_hash text;
  connection_id uuid;
  new_setup_id uuid := pg_catalog.gen_random_uuid();
  created_events uuid[] := array[]::uuid[];
  mailbox record;
  added record;
begin
  if not exists(select 1 from app.members m where m.id = p_actor_member_id
    and m.auth_user_id = p_actor_auth_user_id and m.status = 'active') then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid[];
    return;
  end if;
  if p_role_id is null or p_company_sending_domain_id is null
    or p_expected_role_lock_version is null or p_expected_role_lock_version < 0
    or p_idempotency_key is null or p_correlation_id is null
    or p_inboxes is null or pg_catalog.jsonb_typeof(p_inboxes) <> 'array' then
    return query select 'invalid_request'::text, null::uuid, null::uuid[];
    return;
  end if;
  if pg_catalog.jsonb_array_length(p_inboxes) not between 1 and 3 then
    return query select 'invalid_request'::text, null::uuid, null::uuid[];
    return;
  end if;
  if exists(select 1 from pg_catalog.jsonb_array_elements(p_inboxes) e
    where pg_catalog.jsonb_typeof(e.value) <> 'object') then
    return query select 'invalid_request'::text, null::uuid, null::uuid[];
    return;
  end if;
  if exists(select 1 from pg_catalog.jsonb_array_elements(p_inboxes) e where
    coalesce(e.value->>'localPart', '') !~ '^[a-z0-9]+([._-][a-z0-9]+)*$'
    or pg_catalog.char_length(e.value->>'localPart') > 64
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(e.value->>'firstName', ''))) not between 1 and 60
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(e.value->>'lastName', ''))) not between 1 and 60
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(e.value->>'title', ''))) not between 1 and 60
    or (e.value - array['localPart','firstName','lastName','title']) <> '{}'::jsonb
    or pg_catalog.jsonb_typeof(e.value->'localPart') <> 'string'
    or pg_catalog.jsonb_typeof(e.value->'firstName') <> 'string'
    or pg_catalog.jsonb_typeof(e.value->'lastName') <> 'string'
    or pg_catalog.jsonb_typeof(e.value->'title') <> 'string'
  ) or (select pg_catalog.count(distinct e.value->>'localPart')
    from pg_catalog.jsonb_array_elements(p_inboxes) e) <> pg_catalog.jsonb_array_length(p_inboxes) then
    return query select 'invalid_request'::text, null::uuid, null::uuid[];
    return;
  end if;

  select r.* into role_record from app.roles r where r.id = p_role_id for no key update;
  if role_record.id is null or role_record.status = 'archived' then
    return query select 'role_not_found'::text, null::uuid, null::uuid[];
    return;
  end if;
  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('actor', p_actor_member_id, 'role', p_role_id,
      'domain', p_company_sending_domain_id, 'revision', p_expected_role_lock_version,
      'inboxes', p_inboxes)::text, 'UTF8'), 'sha256'), 'hex');
  select r.* into replay from app.idempotency_records r
  where r.scope = 'reuse_company_sending_domain:' || p_role_id::text
    and r.idempotency_key = p_idempotency_key::text for update;
  if replay.id is not null then
    if replay.request_hash is distinct from command_hash or replay.status <> 'completed' then
      return query select 'conflict'::text, null::uuid, null::uuid[];
    else
      return query select 'already_set_up'::text, replay.resource_id,
        array(select value::uuid from pg_catalog.jsonb_array_elements_text(replay.response_json->'outboxEventIds'));
    end if;
    return;
  end if;
  if role_record.lock_version <> p_expected_role_lock_version then
    return query select 'conflict'::text, null::uuid, null::uuid[];
    return;
  end if;
  if exists(select 1 from app.sending_domains d where d.role_id = p_role_id and d.retired_at is null) then
    return query select 'role_already_set_up'::text, null::uuid, null::uuid[];
    return;
  end if;
  select d.* into domain_record from app.company_sending_domains d
  where d.id = p_company_sending_domain_id and d.company_id = role_record.company_id for update;
  if domain_record.id is null then
    return query select 'domain_not_available'::text, null::uuid, null::uuid[];
    return;
  end if;
  select connection.id into connection_id
  from app.provider_object_mappings mapping
  join app.provider_connections connection on connection.id = mapping.provider_connection_id
  where mapping.internal_type = 'sending_domain' and mapping.internal_id = domain_record.id
    and mapping.object_type = 'dfy_domain' and mapping.deleted_at is null
    and pg_catalog.lower(mapping.external_id) = pg_catalog.lower(domain_record.domain_name::text)
    and connection.provider = 'instantly' and connection.scope_type = 'global'
    and connection.scope_key = 'global' and connection.status = 'connected'
    and connection.revoked_at is null
  for share of mapping, connection;
  if connection_id is null then
    return query select 'domain_not_available'::text, null::uuid, null::uuid[];
    return;
  end if;
  if exists(select 1 from app.sending_inboxes i
    join pg_catalog.jsonb_array_elements(p_inboxes) e on
      pg_catalog.lower(i.email::text) = (e.value->>'localPart') || '@' || pg_catalog.lower(domain_record.domain_name::text)) then
    return query select 'local_part_taken'::text, null::uuid, null::uuid[];
    return;
  end if;

  insert into app.sending_domains(id, company_id, role_id, domain_name,
    company_sending_domain_id, status, provider_connection_id, created_by_member_id)
  values(new_setup_id, role_record.company_id, p_role_id, domain_record.domain_name,
    domain_record.id, 'provisioning', connection_id, p_actor_member_id);

  for mailbox in select value, ordinality from pg_catalog.jsonb_array_elements(p_inboxes) with ordinality loop
    select * into added from private.add_role_sending_mailbox(
      p_actor_member_id, p_actor_auth_user_id, p_role_id,
      (mailbox.value->>'localPart')::extensions.citext,
      mailbox.value->>'firstName', mailbox.value->>'lastName', mailbox.value->>'title',
      'company-domain-mailbox:' || new_setup_id::text || ':' || mailbox.ordinality::text,
      p_correlation_id);
    if added.outcome <> 'added' then
      raise exception using errcode = '23514', message = 'A validated company-domain mailbox could not be recorded.';
    end if;
    created_events := pg_catalog.array_append(created_events, added.outbox_event_id);
  end loop;

  insert into app.campaigns(company_id, role_id, status, created_by_member_id)
  select role_record.company_id, p_role_id, 'draft', p_actor_member_id
  where not exists(select 1 from app.campaigns c where c.role_id = p_role_id);
  update app.roles set lock_version = lock_version + 1, updated_at = pg_catalog.transaction_timestamp()
  where id = p_role_id and lock_version = p_expected_role_lock_version;

  insert into app.audit_events(action, resource_type, resource_id, actor_kind,
    member_id, correlation_id, after_json, occurred_at)
  values('role_sending.company_domain_reused', 'sending_domain', new_setup_id, 'member',
    p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companySendingDomainId', domain_record.id,
      'inboxCount', pg_catalog.jsonb_array_length(p_inboxes)), pg_catalog.transaction_timestamp());
  insert into app.idempotency_records(scope, idempotency_key, request_hash, status,
    resource_type, resource_id, response_json, started_at, completed_at, expires_at)
  values('reuse_company_sending_domain:' || p_role_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'sending_domain', new_setup_id,
    pg_catalog.jsonb_build_object('outboxEventIds', pg_catalog.to_jsonb(created_events)),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours');
  return query select 'set_up'::text, new_setup_id, created_events;
end
$function$;

comment on function private.reuse_company_sending_domain(uuid, uuid, uuid, uuid, bigint, jsonb, uuid, uuid) is
  'Active-Member command attaching a company domain to a new role sending setup. Creates exclusive mailboxes and only mailbox-requested events. Fences the role revision, serializes domain address claims and replays the exact idempotent command.';

create or replace function private.add_role_sending_mailbox(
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

  -- One company-domain lock serializes address claims across different roles.
  perform 1 from app.company_sending_domains asset
  join app.sending_domains setup on setup.company_sending_domain_id = asset.id
  where setup.role_id = p_role_id and setup.retired_at is null
  for update of asset;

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

  -- Re-running the same confirmation returns the first result rather than
  -- ordering a second account. The outbox key is the identity of the intent.
  select event_row.*
  into existing_event
  from app.outbox_events as event_row
  where event_row.idempotency_key = p_idempotency_key;

  if existing_event.id is not null then
    if existing_event.event_type <> 'provena/role-sending.mailbox.requested.v1'
      or existing_event.payload_json->>'roleId' is distinct from p_role_id::text then
      return query select 'invalid_request'::text, null::uuid, null::uuid;
      return;
    end if;
    return query
    select 'already_added'::text, existing_event.aggregate_id, existing_event.id;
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
    where pg_catalog.lower(inbox_row.email::text) = normalized_local_part
      || '@' || pg_catalog.lower(domain_record.domain_name::text)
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

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
  for no key update;

  if role_record.id is null or role_record.status = 'archived'::app.role_status then
    return query select 'role_not_found'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- Re-running the same confirmation returns the first result rather than
  -- ordering a second domain. The outbox key is the identity of the intent.
  select event_row.*
  into existing_event
  from app.outbox_events as event_row
  where event_row.idempotency_key = p_idempotency_key;

  if existing_event.id is not null then
    if existing_event.event_type <> 'provena/role-sending.setup.requested.v1'
      or existing_event.payload_json->>'roleId' is distinct from p_role_id::text then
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

revoke all privileges on function private.attach_company_sending_domain(),
  private.load_reusable_company_sending_domains(uuid, uuid, uuid),
  private.reuse_company_sending_domain(uuid, uuid, uuid, uuid, bigint, jsonb, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_reusable_company_sending_domains(uuid, uuid, uuid),
  private.reuse_company_sending_domain(uuid, uuid, uuid, uuid, bigint, jsonb, uuid, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.company_sending_domains') is null
    or pg_catalog.to_regprocedure('private.reuse_company_sending_domain(uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid)') is null
    or exists(select 1 from app.sending_domains where company_sending_domain_id is null)
  then
    raise exception 'Company sending domain objects are incomplete.';
  end if;
end
$check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20261016054857', '20261014222656', null);

reset search_path;
reset role;
commit;
