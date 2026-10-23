begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create function private.sending_forwarding_hostname(p_destination text)
returns text language sql immutable security definer set search_path = ''
as $function$
  select case when p_destination ~ '^https?://'
    then pg_catalog.split_part(pg_catalog.split_part(
      pg_catalog.regexp_replace(p_destination, '^https?://', ''), '/', 1), ':', 1)
    else p_destination end
$function$;
comment on function private.sending_forwarding_hostname(text) is
  'Extracts the hostname from an already validated forwarding destination so URL paths and ports cannot bypass the self-forwarding guard.';

create function private.is_valid_sending_forwarding_domain(p_domain text)
returns boolean language plpgsql immutable security definer set search_path = ''
as $function$
declare
  hostname text;
  authority text;
  port_text text;
  path_text text;
  query_text text;
  fragment_text text;
begin
  if p_domain is null or pg_catalog.char_length(p_domain) not between 3 and 2048
    or p_domain ~ '[^!-~]' or pg_catalog.strpos(p_domain, E'\\') > 0 then
    return false;
  end if;
  if p_domain ~ '^https?://' then
    if p_domain !~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?/'
      or p_domain ~ '["<>]' then return false; end if;
    authority := pg_catalog.split_part(pg_catalog.regexp_replace(p_domain, '^https?://', ''), '/', 1);
    port_text := pg_catalog.split_part(authority, ':', 2);
    if port_text <> '' and (port_text::integer > 65535 or port_text <> (port_text::integer)::text
      or (p_domain like 'https://%' and port_text = '443')
      or (p_domain like 'http://%' and port_text = '80')) then return false; end if;
    path_text := pg_catalog.split_part(pg_catalog.split_part(
      pg_catalog.regexp_replace(p_domain, '^https?://[^/]+', ''), '?', 1), '#', 1);
    -- URL serialization encodes different characters in each component. Refuse
    -- raw spellings that would become unreadable through the canonical reader.
    if path_text ~* '(^|/)([.]|%2e){1,2}(/|$)' or path_text ~ '[`{}^]' then return false; end if;
    query_text := pg_catalog.split_part(p_domain, '#', 1);
    if pg_catalog.strpos(query_text, '?') > 0 then
      query_text := pg_catalog.regexp_replace(query_text, '^[^?]*[?]', '');
      if pg_catalog.strpos(query_text, '''') > 0 then return false; end if;
    end if;
    if pg_catalog.strpos(p_domain, '#') > 0 then
      fragment_text := pg_catalog.regexp_replace(p_domain, '^[^#]*#', '');
      if pg_catalog.strpos(fragment_text, '`') > 0 then return false; end if;
    end if;
  end if;
  hostname := private.sending_forwarding_hostname(p_domain);
  return pg_catalog.char_length(hostname) between 3 and 253
    and hostname = pg_catalog.lower(hostname)
    and hostname ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
    and hostname !~ '(^|[.])([0-9]+|0x[0-9a-f]+)$'
    and hostname <> 'localhost' and hostname not like '%.localhost'
    and not exists(select 1 from pg_catalog.unnest(pg_catalog.string_to_array(hostname, '.')) label
      where pg_catalog.char_length(label) > 63);
end
$function$;
comment on function private.is_valid_sending_forwarding_domain(text) is
  'Validates a canonical bare hostname or serialized HTTP(S) website URL, including its path, query, fragment and optional port. Credentials, IP literals and localhost are refused.';

alter table app.company_sending_domains add column forwarding_domain text;
alter table app.company_sending_domains add constraint company_sending_domains_forwarding_domain_check
  check(forwarding_domain is null or (private.is_valid_sending_forwarding_domain(forwarding_domain)
    and private.sending_forwarding_hostname(forwarding_domain) <> pg_catalog.lower(domain_name::text)));
comment on column app.company_sending_domains.forwarding_domain is
  'Immutable forwarding destination captured by a new domain order. Null means the legacy order has no recorded forwarding destination; existing domains are not modified at the provider.';

create function private.preserve_sending_forwarding_domain()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.forwarding_domain is distinct from old.forwarding_domain then
    raise exception using errcode = '23514', message = 'A domain order forwarding destination cannot change.';
  end if;
  return new;
end
$function$;
comment on function private.preserve_sending_forwarding_domain() is
  'Keeps a paid domain order destination stable across retries and company website edits.';
create trigger company_sending_domains_forwarding_immutable
before update of forwarding_domain on app.company_sending_domains
for each row execute function private.preserve_sending_forwarding_domain();

-- Mailbox sync can observe warm-up before the paid effect records its domain
-- mapping. Recording the proven order must preserve that more advanced state.
do $mapping$
declare definition text;
begin
  definition := pg_catalog.pg_get_functiondef('private.record_sending_domain_ordered(uuid,text)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(definition, $old$    'provisioning'::app.domain_status
  ) then$old$) = 0 then
    raise exception 'Sending domain order status boundary is missing.';
  end if;
  definition := pg_catalog.replace(definition,
    $old$    'provisioning'::app.domain_status
  ) then$old$,
    $new$    'provisioning'::app.domain_status,
    'warming'::app.domain_status,
    'ready'::app.domain_status
  ) then$new$);
  definition := pg_catalog.replace(definition,
    $old$status = 'provisioning'::app.domain_status,$old$,
    $new$status = case when domain_row.status = 'requested'::app.domain_status
      then 'provisioning'::app.domain_status else domain_row.status end,$new$);
  execute definition;
end
$mapping$;

create or replace function private.setup_role_sending(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_domain_name extensions.citext,
  p_forwarding_domain text,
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
      or existing_event.payload_json->>'roleId' is distinct from p_role_id::text
      or not exists (select 1 from app.sending_domains s
        join app.company_sending_domains d on d.id = s.company_sending_domain_id
        where s.id = existing_event.aggregate_id and s.domain_name = p_domain_name
          and d.forwarding_domain is not distinct from p_forwarding_domain) then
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

  if not coalesce(private.is_valid_sending_forwarding_domain(p_forwarding_domain), false)
    or private.sending_forwarding_hostname(p_forwarding_domain) = pg_catalog.lower(p_domain_name::text) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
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

  insert into app.company_sending_domains(id, company_id, domain_name, forwarding_domain)
  values(new_domain_id, role_record.company_id, p_domain_name, p_forwarding_domain);

  insert into app.sending_domains (
    id, company_sending_domain_id, company_id, role_id, domain_name, status, ordered_at, created_by_member_id
  )
  values (
    new_domain_id,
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

create or replace function private.setup_role_sending(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_domain_name extensions.citext, p_inboxes jsonb, p_idempotency_key text, p_correlation_id uuid
)
returns table(outcome text, sending_domain_id uuid, campaign_id uuid, outbox_event_id uuid)
language plpgsql security definer set search_path = ''
as $function$
declare destination text;
begin
  if not exists(select 1 from app.members m where m.id = p_actor_member_id
    and m.auth_user_id = p_actor_auth_user_id and m.status = 'active') then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;
  -- A rolling caller has no destination input. Its first order uses the company
  -- website; an existing intent keeps its captured target after company edits.
  if exists(select 1 from app.outbox_events e where e.idempotency_key = p_idempotency_key) then
    select d.forwarding_domain into destination from app.outbox_events e
    join app.sending_domains s on s.id = e.aggregate_id
    join app.company_sending_domains d on d.id = s.company_sending_domain_id
    where e.idempotency_key = p_idempotency_key;
  else
    select c.primary_domain::text into destination from app.roles r
    join app.companies c on c.id = r.company_id where r.id = p_role_id;
  end if;
  return query select * from private.setup_role_sending(p_actor_member_id, p_actor_auth_user_id,
    p_role_id, p_domain_name, destination, p_inboxes, p_idempotency_key, p_correlation_id);
end
$function$;
comment on function private.setup_role_sending(uuid,uuid,uuid,extensions.citext,jsonb,text,uuid) is
  'Rolling-compatible setup using the saved company website for new orders and the immutable destination for replays. A missing website refuses a new purchase.';
comment on function private.setup_role_sending(uuid,uuid,uuid,extensions.citext,text,jsonb,text,uuid) is
  'Active-Member domain setup snapshots an explicit forwarding destination with its physical company domain and queues identifier-only provisioning intent. Replays cannot change the destination.';

create function private.load_role_outreach_summary_with_forwarding(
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
  policy_inbox_daily_send_cap smallint,
  company_primary_domain text,
  forwarding_domain text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select summary.*, company_row.primary_domain::text, domain_row.forwarding_domain
  from private.load_role_outreach_summary(p_actor_member_id, p_actor_auth_user_id, p_role_id) as summary
  left join app.companies company_row on company_row.id = summary.company_id
  left join app.sending_domains setup_row on setup_row.id = summary.sending_domain_id
  left join app.company_sending_domains domain_row on domain_row.id = setup_row.company_sending_domain_id
$function$;

create function private.load_role_sending_intent_with_forwarding(p_sending_domain_id uuid)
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
  mailbox_warmup_status text,
  mailbox_released boolean,
  role_archived boolean,
  forwarding_domain text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select intent.*, domain_row.forwarding_domain
  from private.load_role_sending_intent(p_sending_domain_id) as intent
  join app.sending_domains setup_row on setup_row.id = intent.sending_domain_id
  join app.company_sending_domains domain_row on domain_row.id = setup_row.company_sending_domain_id
$function$;

comment on function private.load_role_outreach_summary_with_forwarding(uuid,uuid,uuid) is
  'Active-Member Outreach projection with the company website default and immutable ordered forwarding destination; the previous read shape remains available.';
comment on function private.load_role_sending_intent_with_forwarding(uuid) is
  'Worker-only domain provisioning intent with its captured forwarding destination. Legacy null destinations must not initiate new domain purchases.';

revoke all privileges on function
  private.is_valid_sending_forwarding_domain(text),
  private.sending_forwarding_hostname(text),
  private.preserve_sending_forwarding_domain(),
  private.setup_role_sending(uuid,uuid,uuid,extensions.citext,text,jsonb,text,uuid),
  private.load_role_outreach_summary_with_forwarding(uuid,uuid,uuid),
  private.load_role_sending_intent_with_forwarding(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.setup_role_sending(uuid,uuid,uuid,extensions.citext,text,jsonb,text,uuid),
  private.load_role_outreach_summary_with_forwarding(uuid,uuid,uuid) to provena_web;
grant execute on function private.load_role_sending_intent_with_forwarding(uuid) to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.sending_forwarding_hostname(text)') is null
    or pg_catalog.to_regprocedure('private.is_valid_sending_forwarding_domain(text)') is null
    or pg_catalog.to_regprocedure('private.setup_role_sending(uuid,uuid,uuid,extensions.citext,text,jsonb,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_role_outreach_summary_with_forwarding(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_role_sending_intent_with_forwarding(uuid)') is null then
    raise exception 'Ordered-domain forwarding objects are incomplete.';
  end if;
end
$check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20261023064038', '20261023064038', null);

reset search_path;
reset role;
commit;
