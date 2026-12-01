begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.client_connections') is null
    or pg_catalog.to_regclass('app.client_connection_source_grants') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.client_connections'::pg_catalog.regclass
        and constraint_row.conname = 'client_connections_id_company_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.roles'::pg_catalog.regclass
        and constraint_row.conname = 'roles_company_id_id_key')
    or pg_catalog.to_regprocedure('private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)') is null
    or pg_catalog.to_regprocedure('private.client_connection_resumable(uuid)') is null
    or pg_catalog.to_regprocedure('private.load_client_connection_status(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_company_client_connections(uuid,uuid,uuid)') is null then
    raise exception 'context request prerequisites are missing';
  end if;
end
$prerequisites$;

create table app.context_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid,
  kind text not null,
  status text not null default 'queued',
  queued_by text not null,
  requested_by_member_id uuid,
  queued_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz not null,
  first_activity_at timestamptz,
  fulfilled_at timestamptz,
  expired_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  superseded_at timestamptz,
  correlation_id uuid not null,
  constraint context_requests_pkey primary key (id),
  constraint context_requests_id_company_key unique (id, company_id),
  constraint context_requests_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint context_requests_role_fkey foreign key (company_id, role_id)
    references app.roles (company_id, id) on delete restrict,
  constraint context_requests_member_fkey foreign key (requested_by_member_id)
    references app.members (id) on delete restrict,
  constraint context_requests_kind_check check (kind in (
    'company_initial', 'role_initial', 'refresh', 'follow_up')),
  constraint context_requests_status_check check (status in (
    'queued', 'in_progress', 'fulfilled', 'expired', 'cancelled')),
  constraint context_requests_queued_by_check check (queued_by in (
    'client_connect', 'member', 'sweep')),
  constraint context_requests_cancel_reason_check check (
    cancel_reason is null or cancel_reason in ('role_archived', 'company_archived')),
  constraint context_requests_scope check (
    (kind <> 'company_initial' or role_id is null)
    and (kind <> 'role_initial' or role_id is not null)),
  constraint context_requests_member check (
    ((queued_by = 'member') = (requested_by_member_id is not null))
    and (kind <> 'refresh' or queued_by = 'member')),
  constraint context_requests_expiry check (expires_at = queued_at + interval '14 days'),
  constraint context_requests_activity check (
    (status <> 'queued' or first_activity_at is null)
    and (status not in ('in_progress', 'fulfilled') or first_activity_at is not null)),
  constraint context_requests_fulfilled check ((status = 'fulfilled') = (fulfilled_at is not null)),
  constraint context_requests_expired check ((status = 'expired') = (expired_at is not null)),
  constraint context_requests_cancelled check (
    ((status = 'cancelled') = (cancelled_at is not null))
    and ((status = 'cancelled') = (cancel_reason is not null))),
  constraint context_requests_superseded check (superseded_at is null or status = 'fulfilled')
);

create unique index context_requests_company_initial_key
  on app.context_requests (company_id) where kind = 'company_initial';
create unique index context_requests_role_initial_key
  on app.context_requests (role_id) where kind = 'role_initial';
create unique index context_requests_open_refresh_key
  on app.context_requests (company_id, role_id) nulls not distinct
  where kind = 'refresh' and status in ('queued', 'in_progress');
create index context_requests_open_idx
  on app.context_requests (expires_at) where status in ('queued', 'in_progress');
create index context_requests_company_idx on app.context_requests (company_id, queued_at desc);
create index context_requests_role_idx on app.context_requests (role_id) where role_id is not null;
create index context_requests_member_idx
  on app.context_requests (requested_by_member_id) where requested_by_member_id is not null;

comment on table app.context_requests is
  'One statement that Provena needs context from a connected Company, for the whole Company or one Role. A Company gets one company_initial and a Role one role_initial, ever; a Member''s refresh is a further request while none is open for the scope. Written only by private.queue_context_request, moved by private.record_context_ask_results and private.sweep_context_requests. Holds no personal data.';
comment on column app.context_requests.role_id is
  'The Role the request is about, or null for the whole Company. Together with company_id it references roles (company_id, id), so a request can never pair a Company with another Company''s Role.';
comment on column app.context_requests.kind is
  'company_initial or role_initial (queued once per scope, ever), refresh (a Member asked for fresh context) or follow_up (reserved for questions a later change adds; nothing writes it yet).';
comment on column app.context_requests.status is
  'queued until the first result, in_progress after it, fulfilled once every ask has a result from at least one connection, expired after 14 days, cancelled when the Role or Company was archived. Time is authoritative: a request past its window is closed whether or not this column says so yet.';
comment on column app.context_requests.queued_by is
  'client_connect when a connection became active, member for a Member''s door, sweep for the periodic sweep.';
comment on column app.context_requests.requested_by_member_id is
  'The Member who queued the request. Set exactly when queued_by is member.';
comment on column app.context_requests.expires_at is
  'Time is authoritative: a request past this is closed whether or not the sweep has recorded it. Always 14 days after queued_at.';
comment on column app.context_requests.first_activity_at is
  'When the first result arrived. Set exactly when the request has left queued.';
comment on column app.context_requests.fulfilled_at is
  'When every ask first had a result from some connection. A fulfilled request can still be answered by other connections for 7 days after this.';
comment on column app.context_requests.expired_at is
  'When a door or the sweep recorded the expiry. It can be later than expires_at.';
comment on column app.context_requests.cancel_reason is
  'role_archived or company_archived, set exactly when the request is cancelled. Ending every connection does not cancel a request: a new connection can still answer it inside its window.';
comment on column app.context_requests.superseded_at is
  'When a newer request for the same scope was queued after this one was fulfilled. From then on this request is no longer answerable, so a connection that never reported on it sees the newer request''s asks once, not both. Set only on a fulfilled request, by private.queue_context_request.';
comment on column app.context_requests.correlation_id is
  'The id of the request that queued it.';

create table app.context_request_asks (
  id uuid not null default pg_catalog.gen_random_uuid(),
  request_id uuid not null,
  company_id uuid not null,
  ask_code text not null,
  position smallint not null,
  constraint context_request_asks_pkey primary key (id),
  constraint context_request_asks_id_company_key unique (id, company_id),
  constraint context_request_asks_request_code_key unique (request_id, ask_code),
  constraint context_request_asks_request_position_key unique (request_id, position),
  constraint context_request_asks_request_fkey foreign key (request_id, company_id)
    references app.context_requests (id, company_id) on delete restrict,
  constraint context_request_asks_code_check check (ask_code in (
    'company_overview_product', 'company_customers_market', 'company_competitors',
    'company_technology', 'company_stage_funding', 'company_momentum_plans',
    'company_team_structure', 'company_past_hire_sources', 'company_why_join',
    'role_job_description', 'role_intake_notes', 'role_hire_discussions',
    'role_must_haves_dealbreakers', 'role_target_backgrounds', 'role_compensation_level',
    'role_location_setup', 'role_interview_process', 'role_why_attractive')),
  constraint context_request_asks_position_check check (position between 1 and 50)
);

comment on table app.context_request_asks is
  'One row per ask of the fixed catalogue in a request, in catalogue order: nine for a Company request, nine for a Role request. The wording lives in the domain package; this table holds only the stable code. A later change adds question text for follow-ups. Holds no personal data.';
comment on column app.context_request_asks.ask_code is
  'A code of the closed catalogue. The same list is private.context_ask_codes and the domain list; a test keeps them equal.';
comment on column app.context_request_asks.position is
  'The ask''s place in the catalogue order of its scope, from 1.';

create table app.context_ask_results (
  ask_id uuid not null,
  connection_id uuid not null,
  company_id uuid not null,
  outcome text not null,
  reported_at timestamptz not null default pg_catalog.statement_timestamp(),
  correlation_id uuid not null,
  constraint context_ask_results_pkey primary key (ask_id, connection_id),
  constraint context_ask_results_ask_fkey foreign key (ask_id, company_id)
    references app.context_request_asks (id, company_id) on delete restrict,
  constraint context_ask_results_connection_fkey foreign key (connection_id, company_id)
    references app.client_connections (id, company_id) on delete restrict,
  constraint context_ask_results_outcome_check check (outcome in (
    'found', 'nothing_found', 'source_unavailable', 'declined'))
);

create index context_ask_results_connection_idx
  on app.context_ask_results (connection_id, reported_at desc);

comment on table app.context_ask_results is
  'One row per ask per connection: what that connection reported about the ask. Each active connection answers separately, and the first report wins. Written only by private.record_context_ask_results. Holds no personal data.';
comment on column app.context_ask_results.outcome is
  'found, nothing_found, source_unavailable or declined. Any of the four counts toward fulfilling the request.';
comment on column app.context_ask_results.correlation_id is
  'The id of the call that carried the report.';

do $tables$
declare t text;
begin
  foreach t in array array['context_requests', 'context_request_asks', 'context_ask_results'] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

create function private.context_ask_codes(p_scope text)
returns text[] language sql immutable set search_path = '' as $function$
  select case p_scope
    when 'company' then array[
      'company_overview_product', 'company_customers_market', 'company_competitors',
      'company_technology', 'company_stage_funding', 'company_momentum_plans',
      'company_team_structure', 'company_past_hire_sources', 'company_why_join']
    when 'role' then array[
      'role_job_description', 'role_intake_notes', 'role_hire_discussions',
      'role_must_haves_dealbreakers', 'role_target_backgrounds', 'role_compensation_level',
      'role_location_setup', 'role_interview_process', 'role_why_attractive']
    else null::text[] end
$function$;
comment on function private.context_ask_codes(text) is
  'Internal helper, no runtime grant. The nine ask codes of a scope, company or role, in catalogue order; null for any other scope. The only SQL copy of the order a request''s asks are numbered in. The domain package holds the wording, and a test keeps the two lists equal. Called by private.queue_context_request.';

create function private.context_request_answerable(
  p_status text, p_expires_at timestamptz, p_fulfilled_at timestamptz, p_superseded_at timestamptz,
  p_at timestamptz)
returns boolean language sql stable set search_path = '' as $function$
  select coalesce(case
    when p_status in ('queued', 'in_progress') then p_at < p_expires_at
    when p_status = 'fulfilled' then p_at < p_fulfilled_at + interval '7 days'
      and (p_superseded_at is null or p_at < p_superseded_at)
    else false end, false)
$function$;
comment on function private.context_request_answerable(text, timestamptz, timestamptz, timestamptz, timestamptz) is
  'Internal helper, no runtime grant. Whether a request can still be answered at a time: an open one until expires_at, a fulfilled one for 7 days after fulfilled_at or until a newer request for its scope superseded it, whichever is first, the end of each window exclusive, and never an expired or cancelled one. Decided by time, not by whether anything has recorded the expiry. Called by private.open_context_asks_for_connection and private.record_context_ask_results.';

create function private.queue_context_request(
  p_company_id uuid, p_role_id uuid, p_kind text, p_queued_by text, p_member_id uuid,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_value constant timestamptz := pg_catalog.transaction_timestamp();
  existing app.context_requests%rowtype;
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_company_id is null or p_correlation_id is null
    or p_kind is null or p_kind not in ('company_initial', 'role_initial', 'refresh')
    or p_queued_by is null or p_queued_by not in ('client_connect', 'member', 'sweep')
    or (p_kind = 'company_initial' and p_role_id is not null)
    or (p_kind = 'role_initial' and p_role_id is null)
    or ((p_queued_by = 'member') <> (p_member_id is not null))
    or (p_kind = 'refresh' and p_queued_by <> 'member') then
    raise exception 'context request queued with an invalid combination' using errcode = 'P0001';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'context_request:' || p_company_id::text || ':' || coalesce(p_role_id::text, 'company'), 0));

  if not exists (select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if p_role_id is not null and not exists (select 1 from app.roles as role_row
    where role_row.company_id = p_company_id and role_row.id = p_role_id
      and role_row.status in ('draft'::app.role_status, 'active'::app.role_status)) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if not exists (select 1 from app.client_connections as connection_row
    where connection_row.company_id = p_company_id and connection_row.status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'no_active_connection');
  end if;

  update app.context_requests
  set status = 'expired', expired_at = now_value
  where company_id = p_company_id and role_id is not distinct from p_role_id
    and status in ('queued', 'in_progress') and expires_at <= now_value;

  if p_kind = 'refresh' then
    select request_row.* into existing from app.context_requests as request_row
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and request_row.kind in ('company_initial', 'role_initial', 'refresh')
      and request_row.status in ('queued', 'in_progress')
    order by request_row.queued_at, request_row.id limit 1;
    if existing.id is not null then
      return pg_catalog.jsonb_build_object('outcome', 'already_open', 'requestId', existing.id,
        'kind', existing.kind, 'status', existing.status, 'outboxEventId', null);
    end if;
  else
    select request_row.* into existing from app.context_requests as request_row
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and request_row.kind = p_kind;
    if existing.id is not null then
      return pg_catalog.jsonb_build_object('outcome', 'already_queued', 'requestId', existing.id,
        'kind', existing.kind, 'status', existing.status, 'outboxEventId', null);
    end if;
  end if;

  insert into app.context_requests (
    id, company_id, role_id, kind, status, queued_by, requested_by_member_id, queued_at,
    expires_at, correlation_id)
  values (new_request_id, p_company_id, p_role_id, p_kind, 'queued', p_queued_by, p_member_id,
    now_value, now_value + interval '14 days', p_correlation_id)
  on conflict do nothing;
  if not found then
    -- The scope lock already serializes writers; the unique indexes are the backstop.
    select request_row.* into existing from app.context_requests as request_row
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and ((p_kind = 'refresh' and request_row.kind in ('company_initial', 'role_initial', 'refresh')
          and request_row.status in ('queued', 'in_progress'))
        or request_row.kind = p_kind)
    order by request_row.queued_at, request_row.id limit 1;
    if existing.id is null then
      raise exception 'context request conflicted with no existing request' using errcode = 'P0001';
    end if;
    return pg_catalog.jsonb_build_object(
      'outcome', case when p_kind = 'refresh' then 'already_open' else 'already_queued' end,
      'requestId', existing.id, 'kind', existing.kind, 'status', existing.status,
      'outboxEventId', null);
  end if;

  insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select new_request_id, p_company_id, ask_code_row.ask_code, ask_code_row.ask_position::smallint
  from pg_catalog.unnest(private.context_ask_codes(
    case when p_role_id is null then 'company' else 'role' end))
    with ordinality as ask_code_row(ask_code, ask_position);

  -- A request that was fulfilled earlier stops being answerable now, so a connection that never
  -- reported on it sees each ask code of the scope once, in the new request.
  update app.context_requests
  set superseded_at = now_value
  where company_id = p_company_id and role_id is not distinct from p_role_id
    and status = 'fulfilled' and superseded_at is null and id <> new_request_id;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (
    new_outbox_id, 'context_request', new_request_id, 'provena/context-request.queued.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
      'outboxEventId', new_outbox_id, 'companyId', p_company_id, 'roleId', p_role_id,
      'candidacyId', null, 'recordId', new_request_id),
    1, 'context-request.queued.v1:' || new_request_id::text, p_correlation_id);

  return pg_catalog.jsonb_build_object('outcome', 'queued', 'requestId', new_request_id,
    'kind', p_kind, 'status', 'queued', 'outboxEventId', new_outbox_id);
end
$function$;
comment on function private.queue_context_request(uuid, uuid, text, text, uuid, uuid) is
  'Internal helper, no runtime grant: the only writer of context requests. Takes an advisory lock for the scope (Company or Role), so racing callers queue one request. A Company that is not active and unarchived, or a Role of another Company or one that is not draft or active, is not_found. A Company with no active connection is no_active_connection and nothing is written. An open request past its window in the scope is first recorded as expired. A company_initial or role_initial is queued once per scope, ever: a later call answers already_queued with the first. A refresh answers already_open with any open company_initial, role_initial or refresh of the scope, so asks are never duplicated; otherwise it queues. A queued request gets one ask per catalogue code of its scope and one ids-only provena/context-request.queued.v1 outbox row in the same transaction, and ends the answer window of any earlier fulfilled request of the scope so each ask code is open once. Raises only for a call that breaks the argument rules. Called by the accept door, the Member doors and the sweep.';

create function private.queue_initial_context_requests(
  p_company_id uuid, p_queued_by text, p_correlation_id uuid, p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  remaining integer := p_limit;
  queued_total integer := 0;
  first_outbox_id uuid;
  more_roles boolean := false;
  attempt jsonb;
  role_to_queue uuid;
begin
  if p_company_id is null or p_correlation_id is null
    or p_queued_by is null or p_queued_by not in ('client_connect', 'sweep')
    or p_limit is null or p_limit < 1 then
    raise exception 'initial context requests queued with an invalid combination'
      using errcode = 'P0001';
  end if;

  attempt := private.queue_context_request(
    p_company_id, null, 'company_initial', p_queued_by, null, p_correlation_id);
  if attempt->>'outcome' in ('not_found', 'no_active_connection') then
    return pg_catalog.jsonb_build_object('queuedCount', 0, 'firstOutboxEventId', null,
      'hasMore', false);
  end if;
  if attempt->>'outcome' = 'queued' then
    queued_total := queued_total + 1;
    remaining := remaining - 1;
    first_outbox_id := (attempt->>'outboxEventId')::uuid;
  end if;

  for role_to_queue in
    select role_row.id from app.roles as role_row
    where role_row.company_id = p_company_id
      and role_row.status in ('draft'::app.role_status, 'active'::app.role_status)
      and not exists (select 1 from app.context_requests as request_row
        where request_row.role_id = role_row.id and request_row.kind = 'role_initial')
    order by role_row.created_at, role_row.id
  loop
    if remaining < 1 then
      more_roles := true;
      exit;
    end if;
    attempt := private.queue_context_request(
      p_company_id, role_to_queue, 'role_initial', p_queued_by, null, p_correlation_id);
    if attempt->>'outcome' = 'queued' then
      queued_total := queued_total + 1;
      remaining := remaining - 1;
      first_outbox_id := coalesce(first_outbox_id, (attempt->>'outboxEventId')::uuid);
    end if;
  end loop;

  return pg_catalog.jsonb_build_object('queuedCount', queued_total,
    'firstOutboxEventId', first_outbox_id, 'hasMore', more_roles);
end
$function$;
comment on function private.queue_initial_context_requests(uuid, text, uuid, integer) is
  'Internal helper, no runtime grant. Queues a company_initial for the Company if it has none, then a role_initial for each draft or active Role without one, oldest Role first, at most p_limit new requests in total. A Company that is inactive or has no active connection queues nothing. Idempotent: a repeat call finds the earlier requests and queues nothing. Returns the number queued, the outbox event id of the first request this call wrote (null when none), and whether Roles were left over for the next call. Called by the accept door (client_connect) and the sweep (sweep).';

create function private.context_request_sweep_companies(p_limit integer)
returns setof uuid language sql stable security definer set search_path = '' as $function$
  select company_row.id from app.companies as company_row
  where company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
    and exists (select 1 from app.client_connections as connection_row
      where connection_row.company_id = company_row.id and connection_row.status = 'active')
    and (not exists (select 1 from app.context_requests as request_row
        where request_row.company_id = company_row.id and request_row.kind = 'company_initial')
      or exists (select 1 from app.roles as role_row
        where role_row.company_id = company_row.id
          and role_row.status in ('draft'::app.role_status, 'active'::app.role_status)
          and not exists (select 1 from app.context_requests as request_row
            where request_row.role_id = role_row.id and request_row.kind = 'role_initial')))
  order by company_row.id
  limit p_limit
$function$;
comment on function private.context_request_sweep_companies(integer) is
  'Internal helper, no runtime grant. The ids of up to p_limit active Companies that have an active connection and lack a company_initial, or have a draft or active Role without a role_initial, in id order. The one definition of what the sweep still has to queue. Called by private.sweep_context_requests.';

create function private.open_context_asks_for_connection(p_connection_id uuid, p_company_id uuid)
returns table (
  request_id uuid, request_kind text, request_status text, expires_at timestamptz,
  fulfilled_at timestamptz, ask_id uuid, ask_code text, ask_position smallint, role_id uuid,
  role_title text, queued_at timestamptz)
language sql stable security definer set search_path = '' as $function$
  select request_row.id, request_row.kind, request_row.status, request_row.expires_at,
    request_row.fulfilled_at, ask_row.id, ask_row.ask_code, ask_row.position, request_row.role_id,
    role_row.title, request_row.queued_at
  from app.context_requests as request_row
  join app.context_request_asks as ask_row
    on ask_row.request_id = request_row.id and ask_row.company_id = request_row.company_id
  left join app.roles as role_row
    on role_row.company_id = request_row.company_id and role_row.id = request_row.role_id
  where p_connection_id is not null
    and request_row.company_id = p_company_id
    and private.context_request_answerable(
      request_row.status, request_row.expires_at, request_row.fulfilled_at,
      request_row.superseded_at, pg_catalog.transaction_timestamp())
    and (request_row.role_id is null or role_row.status <> 'archived'::app.role_status)
    and not exists (select 1 from app.context_ask_results as result_row
      where result_row.ask_id = ask_row.id and result_row.connection_id = p_connection_id)
  order by request_row.queued_at, request_row.id, ask_row.position
$function$;
comment on function private.open_context_asks_for_connection(uuid, uuid) is
  'Internal helper, no runtime grant. The asks that are open for one connection of a Company: asks of a request that can still be answered (open and inside its 14 days, or fulfilled and inside 7 days of fulfilment), whose Role is not archived, and on which that connection has not reported. Oldest request first, then catalogue order. It does not check the connection or the Company; every caller does. The one definition of open for a connection, shared by private.load_open_context_asks, private.load_client_connection_status and private.load_company_client_connections.';

create function private.request_role_context(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  role_company_id uuid;
  queued jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_role_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select role_row.company_id into role_company_id from app.roles as role_row
  where role_row.id = p_role_id;
  if role_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  queued := private.queue_context_request(
    role_company_id, p_role_id, 'role_initial', 'member', p_actor_member_id, p_correlation_id);
  if queued->>'outcome' = 'queued' then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
      occurred_at)
    values ('context_request.queued', 'context_request', (queued->>'requestId')::uuid,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
      pg_catalog.jsonb_build_object('companyId', role_company_id, 'roleId', p_role_id,
        'kind', 'role_initial'),
      pg_catalog.transaction_timestamp());
  end if;
  return queued;
end
$function$;
comment on function private.request_role_context(uuid, uuid, uuid, uuid) is
  'Active-Member door that asks the connected Company for context about one draft or active Role. The Company comes from the Role. Queues a role_initial once per Role, ever: a repeat call answers already_queued with the first request and writes nothing. A Company with no active connection answers no_active_connection so the screen can offer the manual path. A queued request writes an ids-only outbox row in the same transaction and one member audit row holding the Company, Role and kind. Outcomes: queued, already_queued, no_active_connection, not_found (unknown, paused or archived Role, or an inactive Company), actor_forbidden, invalid_request. Web only.';

create function private.request_context_refresh(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_role_id uuid,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  queued jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  queued := private.queue_context_request(
    p_company_id, p_role_id, 'refresh', 'member', p_actor_member_id, p_correlation_id);
  if queued->>'outcome' = 'queued' then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
      occurred_at)
    values ('context_request.queued', 'context_request', (queued->>'requestId')::uuid,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
      pg_catalog.jsonb_build_object('companyId', p_company_id, 'roleId', p_role_id,
        'kind', 'refresh'),
      pg_catalog.transaction_timestamp());
  end if;
  return queued;
end
$function$;
comment on function private.request_context_refresh(uuid, uuid, uuid, uuid, uuid) is
  'Active-Member door that asks a connected Company, or one of its Roles when p_role_id is set, for fresh context. At most one request is open per scope: while a company_initial, role_initial or refresh is open the door answers already_open with it and writes nothing. Otherwise it queues a refresh with every ask of the scope, an ids-only outbox row in the same transaction and one member audit row holding the Company, Role and kind. A Role of another Company, or one that is not draft or active, is not_found. A Company with no active connection answers no_active_connection. Outcomes: queued, already_open, no_active_connection, not_found, actor_forbidden, invalid_request. Web only.';

create function private.sweep_context_requests(p_limit integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_value constant timestamptz := pg_catalog.transaction_timestamp();
  expired_total integer := 0;
  cancelled_total integer := 0;
  queued_total integer := 0;
  remaining integer := p_limit;
  company_to_queue uuid;
  attempt jsonb;
begin
  if p_limit is null or p_limit not between 1 and 500 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  for company_to_queue in select candidate.company_id
    from private.context_request_sweep_companies(p_limit) as candidate(company_id)
  loop
    attempt := private.queue_initial_context_requests(
      company_to_queue, 'sweep', p_correlation_id, remaining);
    queued_total := queued_total + (attempt->>'queuedCount')::integer;
    remaining := remaining - (attempt->>'queuedCount')::integer;
    exit when remaining < 1;
  end loop;

  with due as (
    select request_row.id from app.context_requests as request_row
    where request_row.status in ('queued', 'in_progress') and request_row.expires_at <= now_value
    order by request_row.expires_at, request_row.id
    limit p_limit
    for update skip locked),
  changed as (
    update app.context_requests as target
    set status = 'expired', expired_at = now_value
    from due where target.id = due.id
    returning target.id)
  select pg_catalog.count(*) into expired_total from changed;

  with doomed as (
    select request_row.id,
      case when company_row.status <> 'active'::app.company_status
          or company_row.archived_at is not null
        then 'company_archived' else 'role_archived' end as reason
    from app.context_requests as request_row
    join app.companies as company_row on company_row.id = request_row.company_id
    left join app.roles as role_row
      on role_row.company_id = request_row.company_id and role_row.id = request_row.role_id
    where request_row.status in ('queued', 'in_progress')
      and (company_row.status <> 'active'::app.company_status
        or company_row.archived_at is not null
        or role_row.status = 'archived'::app.role_status)
    order by request_row.id
    limit p_limit
    for update of request_row skip locked),
  changed as (
    update app.context_requests as target
    set status = 'cancelled', cancelled_at = now_value, cancel_reason = doomed.reason
    from doomed where target.id = doomed.id
    returning target.id)
  select pg_catalog.count(*) into cancelled_total from changed;

  return pg_catalog.jsonb_build_object('outcome', 'swept', 'expiredCount', expired_total,
    'cancelledCount', cancelled_total, 'queuedCount', queued_total,
    'hasMore', expired_total >= p_limit or cancelled_total >= p_limit
      or exists (select 1 from private.context_request_sweep_companies(1)));
end
$function$;
comment on function private.sweep_context_requests(integer, uuid) is
  'Worker door the periodic sweep calls. In order: queues the missing company_initial and role_initial requests of connected Companies, oldest Company id first, at most p_limit new requests in total; then records the expiry of up to p_limit open requests past their window; then cancels up to p_limit open requests whose Role is archived (role_archived) or whose Company is archived (company_archived). Queueing comes first so that every path takes a scope''s advisory lock before that scope''s request rows; the two later steps skip rows another transaction holds and never wait, and the next sweep finds them. Queueing a scope also records the expiry of its own past-due open request, which the expired count then omits. Time is authoritative in every other door, so a late sweep delays only the record. Returns counts and whether work was left over; no ids. p_limit outside 1 to 500, or no correlation id, is invalid_request. Outcomes: swept, invalid_request. Worker only.';

create function private.load_open_context_asks(p_connection_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  allowed_groups jsonb;
  asks_json jsonb;
  probe_count integer;
begin
  if p_connection_id is null or p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.client_connections as connection_row
    join app.companies as company_row on company_row.id = connection_row.company_id
    where connection_row.id = p_connection_id and connection_row.company_id = p_company_id
      and connection_row.status = 'active'
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  select coalesce(pg_catalog.jsonb_agg(grant_row.source_group
      order by grant_row.source_group collate pg_catalog."C"), '[]'::jsonb)
  into allowed_groups
  from app.client_connection_source_grants as grant_row
  where grant_row.connection_id = p_connection_id and grant_row.granted;
  select pg_catalog.count(*) into probe_count from (
    select 1 from private.open_context_asks_for_connection(p_connection_id, p_company_id) as probe
    limit 201) as limited;
  select coalesce(pg_catalog.jsonb_agg(page.document
      order by page.queued_at, page.request_id, page.ask_position), '[]'::jsonb)
  into asks_json
  from (
    select open_ask.queued_at, open_ask.request_id, open_ask.ask_position,
      pg_catalog.jsonb_build_object(
        'requestId', open_ask.request_id,
        'requestKind', open_ask.request_kind,
        'requestStatus', open_ask.request_status,
        'expiresAt', open_ask.expires_at,
        'fulfilledAt', open_ask.fulfilled_at,
        'askId', open_ask.ask_id,
        'askCode', open_ask.ask_code,
        'roleId', open_ask.role_id,
        'roleTitle', open_ask.role_title) as document
    from private.open_context_asks_for_connection(p_connection_id, p_company_id) as open_ask
    order by open_ask.queued_at, open_ask.request_id, open_ask.ask_position
    limit 200) as page;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'allowedSourceGroups', allowed_groups,
    'asks', asks_json, 'truncated', probe_count > 200);
end
$function$;
comment on function private.load_open_context_asks(uuid, uuid) is
  'Worker door that lists the asks open for one connection, oldest request first and at most 200, with whether more were left, and the source groups the connection allows, sorted. Each ask carries its request, kind and status, the request''s expiry and fulfilment time, the ask id and code, and the Role id and title for a Role ask; the wording and the source hints come from the domain package. An ask is open for a connection until that connection reports on it, while its request can still be answered. The connection must be active and its Company active and unarchived and paired with it, else not_found. Writes nothing. Outcomes: loaded, not_found, invalid_request. Worker only.';

create function private.record_context_ask_results(
  p_connection_id uuid, p_company_id uuid, p_request_id uuid, p_results jsonb,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_value constant timestamptz := pg_catalog.transaction_timestamp();
  uuid_pattern constant text := '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
  request_row app.context_requests%rowtype;
  role_state app.role_status;
  reported_count integer;
  recorded_count integer;
  open_ask_count integer;
  new_status text;
begin
  if p_connection_id is null or p_company_id is null or p_request_id is null
    or p_correlation_id is null or p_results is null
    or pg_catalog.jsonb_typeof(p_results) <> 'array'
    or pg_catalog.jsonb_array_length(p_results) not between 1 and 50 then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_results) as element(value)
    where case
      when pg_catalog.jsonb_typeof(element.value) <> 'object' then true
      else (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(element.value)) <> 2
        or pg_catalog.jsonb_typeof(element.value -> 'askId') is distinct from 'string'
        or pg_catalog.jsonb_typeof(element.value -> 'outcome') is distinct from 'string'
        or (element.value ->> 'askId') !~ uuid_pattern
        or (element.value ->> 'outcome') <> all (array[
          'found', 'nothing_found', 'source_unavailable', 'declined'])
      end) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select pg_catalog.count(distinct element.value ->> 'askId') into reported_count
  from pg_catalog.jsonb_array_elements(p_results) as element(value);
  if reported_count <> pg_catalog.jsonb_array_length(p_results) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  perform 1 from app.client_connections as connection_row
  join app.companies as company_row on company_row.id = connection_row.company_id
  where connection_row.id = p_connection_id and connection_row.company_id = p_company_id
    and connection_row.status = 'active'
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  for share of connection_row;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select request_candidate.* into request_row from app.context_requests as request_candidate
  where request_candidate.id = p_request_id and request_candidate.company_id = p_company_id
  for update;
  if request_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if (select pg_catalog.count(*) from app.context_request_asks as ask_row
    where ask_row.request_id = request_row.id
      and ask_row.id in (select (element.value ->> 'askId')::uuid
        from pg_catalog.jsonb_array_elements(p_results) as element(value)))
    <> pg_catalog.jsonb_array_length(p_results) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  if request_row.role_id is not null then
    select role_row.status into role_state from app.roles as role_row
    where role_row.company_id = request_row.company_id and role_row.id = request_row.role_id;
  end if;
  if not private.context_request_answerable(
      request_row.status, request_row.expires_at, request_row.fulfilled_at,
      request_row.superseded_at, now_value)
    or role_state = 'archived'::app.role_status then
    return pg_catalog.jsonb_build_object('outcome', 'request_closed', 'requestId', request_row.id,
      'status', case when request_row.status in ('queued', 'in_progress')
          and request_row.expires_at <= now_value then 'expired' else request_row.status end);
  end if;

  with reported as (
    insert into app.context_ask_results (ask_id, connection_id, company_id, outcome, correlation_id)
    select (element.value ->> 'askId')::uuid, p_connection_id, p_company_id,
      element.value ->> 'outcome', p_correlation_id
    from pg_catalog.jsonb_array_elements(p_results) as element(value)
    on conflict (ask_id, connection_id) do nothing
    returning ask_id)
  select pg_catalog.count(*) into recorded_count from reported;

  new_status := request_row.status;
  if recorded_count > 0 and request_row.status in ('queued', 'in_progress') then
    new_status := case when exists (select 1 from app.context_request_asks as ask_row
        where ask_row.request_id = request_row.id
          and not exists (select 1 from app.context_ask_results as result_row
            where result_row.ask_id = ask_row.id))
      then 'in_progress' else 'fulfilled' end;
    update app.context_requests
    set status = new_status, first_activity_at = coalesce(first_activity_at, now_value),
      fulfilled_at = case when new_status = 'fulfilled' then now_value else null end
    where id = request_row.id;
  end if;

  select pg_catalog.count(*) into open_ask_count from app.context_request_asks as ask_row
  where ask_row.request_id = request_row.id
    and not exists (select 1 from app.context_ask_results as result_row
      where result_row.ask_id = ask_row.id and result_row.connection_id = p_connection_id);
  return pg_catalog.jsonb_build_object('outcome', 'recorded', 'requestId', request_row.id,
    'status', new_status, 'recordedCount', recorded_count,
    'alreadyReportedCount', pg_catalog.jsonb_array_length(p_results) - recorded_count,
    'openAskCount', open_ask_count);
end
$function$;
comment on function private.record_context_ask_results(uuid, uuid, uuid, jsonb, uuid) is
  'Worker door that records what one connection reports about asks of one request. Shape first, with no lock: 1 to 50 results, each exactly an ask id and one of found, nothing_found, source_unavailable or declined, no ask twice, else invalid_request. Then the connection (share) must be active with an active Company, and the request, locked for update, must belong to the Company; every ask id must belong to the request, else not_found with nothing written. A request that can no longer be answered, or whose Role is archived, is request_closed with nothing written. Otherwise each result is stored once per ask and connection: the first report wins and a repeat is counted as already reported. The first stored result moves a queued request to in_progress and sets first_activity_at; when every ask has a result from at least one connection the request becomes fulfilled, and other connections may still answer for 7 days. Lock order is connection, then request. Outcomes: recorded, request_closed, not_found, invalid_request. Worker only.';

create or replace function private.accept_client_connection(
  p_handle_hash text, p_invite_token_hash text, p_contact_name text, p_contact_title text,
  p_company_name text, p_company_domain text, p_source_groups text[], p_code_hash text,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  space_pattern constant text :=
    U&'[ \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF]+';
  all_source_groups constant text[] :=
    array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents'];
  request_row app.mcp_oauth_authorization_requests%rowtype;
  client_row app.mcp_oauth_clients%rowtype;
  invite app.client_connect_invitations%rowtype;
  inviter app.members%rowtype;
  connection_row app.client_connections%rowtype;
  company_row app.companies%rowtype;
  matched app.companies%rowtype;
  created record;
  issued jsonb;
  queue_result jsonb;
  normalized_name text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_contact_name, 'NFKC'), space_pattern, ' ', 'g')), '');
  normalized_title text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_contact_title, 'NFKC'), space_pattern, ' ', 'g')), '');
  normalized_company text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_company_name, 'NFKC'), space_pattern, ' ', 'g')), '');
  normalized_domain text := nullif(pg_catalog.lower(pg_catalog.btrim(
    pg_catalog.normalize(p_company_domain, 'NFKC'))), '');
  resuming boolean := false;
  stop_reason text;
  stop_company_id uuid;
  target_company_id uuid;
  new_connection_id uuid := pg_catalog.gen_random_uuid();
  company_created boolean := false;
  outbox_event uuid;
  email_domain text;
  company_domain text;
  client_host text;
  assistant_label text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_handle_hash is null or p_handle_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  if p_invite_token_hash is null or p_invite_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invite_required');
  end if;

  select request_candidate.* into request_row
  from app.mcp_oauth_authorization_requests as request_candidate
  where request_candidate.handle_hash = p_handle_hash for update;
  if request_row.id is null or request_row.consumed_at is not null
    or request_row.expires_at <= pg_catalog.statement_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;

  select invite_row.* into invite from app.client_connect_invitations as invite_row
  where invite_row.token_hash = p_invite_token_hash for update;
  if invite.id is null or invite.expires_at <= pg_catalog.statement_timestamp()
    or invite.status not in ('pending', 'opened', 'accepted') then
    return pg_catalog.jsonb_build_object('outcome', 'invite_required');
  end if;
  if invite.status = 'accepted' then
    select connection_candidate.* into connection_row
    from app.client_connections as connection_candidate
    where connection_candidate.invitation_id = invite.id for update;
    if connection_row.id is null
      or connection_row.oauth_client_id <> request_row.oauth_client_id
      or not private.client_connection_resumable(connection_row.id) then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
    resuming := true;
  end if;

  if normalized_name is null or pg_catalog.char_length(normalized_name) > 200
    or normalized_name ~ '[[:cntrl:]]' or normalized_name ~ '[[:space:]]{2,}'
    or normalized_title is null or pg_catalog.char_length(normalized_title) > 200
    or normalized_title ~ '[[:cntrl:]]' or normalized_title ~ '[[:space:]]{2,}'
    or p_source_groups is null
    or pg_catalog.cardinality(p_source_groups) not between 1 and 6
    or exists (select 1 from pg_catalog.unnest(p_source_groups) as chosen(source_group)
      where chosen.source_group is null or chosen.source_group <> all (all_source_groups))
    or (select pg_catalog.count(distinct chosen.source_group)
      from pg_catalog.unnest(p_source_groups) as chosen(source_group))
      <> pg_catalog.cardinality(p_source_groups)
    or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
    or p_correlation_id is null
    or ((resuming or invite.company_id is not null)
      and (p_company_name is not null or p_company_domain is not null))
    or (not resuming and invite.company_id is null and (normalized_company is null
      or pg_catalog.char_length(normalized_company) > 200
      or normalized_company ~ '[[:cntrl:]]' or normalized_company ~ '[[:space:]]{2,}'
      or (normalized_domain is not null and (
        pg_catalog.char_length(normalized_domain) > 253
        or normalized_domain ~ '^[0-9]+([.][0-9]+){3}$'
        or normalized_domain !~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:[.][a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$')))) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  if resuming then
    select company_candidate.* into company_row from app.companies as company_candidate
    where company_candidate.id = connection_row.company_id
      and company_candidate.status = 'active'::app.company_status
      and company_candidate.archived_at is null
    for share;
    if company_row.id is null then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
    target_company_id := company_row.id;
  else
    select member_row.* into inviter from app.members as member_row
    where member_row.id = invite.created_by_member_id for share;
  end if;
  if resuming then
    null;
  elsif inviter.id is null or inviter.status <> 'active'::app.member_status then
    stop_reason := 'inviter_inactive';
  elsif invite.company_id is not null then
    select company_candidate.* into company_row from app.companies as company_candidate
    where company_candidate.id = invite.company_id
      and company_candidate.status = 'active'::app.company_status
      and company_candidate.archived_at is null
    for share;
    if company_row.id is null then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
    target_company_id := company_row.id;
  else
    select creation.outcome, creation.company_id, creation.outbox_event_id into created
    from private.create_company(inviter.id, inviter.auth_user_id, normalized_company,
      normalized_domain, invite.proposed_training_use, invite.id, p_correlation_id) as creation;
    if created.outcome = 'created' then
      target_company_id := created.company_id;
      company_created := true;
      outbox_event := created.outbox_event_id;
    elsif created.outcome in ('company_already_exists', 'company_inactive') then
      stop_reason := 'company_name_collision';
      select matched_candidate.* into matched from app.companies as matched_candidate
      where private.inline_company_name_identity(matched_candidate.name)
        = private.inline_company_name_identity(normalized_company)
      order by (matched_candidate.status = 'active'::app.company_status
        and matched_candidate.archived_at is null) desc,
        matched_candidate.created_at, matched_candidate.id
      limit 1 for share;
      stop_company_id := matched.id;
    else
      raise exception 'client connect company creation failed' using errcode = 'P0001';
    end if;
  end if;

  if stop_reason is not null then
    update app.mcp_oauth_authorization_requests set consumed_at = now_value
    where id = request_row.id;
    update app.client_connect_invitations
    set status = 'needs_review', accepted_at = now_value, opened_at = coalesce(opened_at, now_value),
      review_reason = stop_reason, review_company_id = stop_company_id,
      confirmed_company_name = case when stop_reason = 'company_name_collision'
        then normalized_company else null end,
      lock_version = lock_version + 1
    where id = invite.id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
    values ('client_connect.invitation_needs_review', 'client_connect_invitation', invite.id,
      'system'::app.actor_kind, p_correlation_id,
      pg_catalog.jsonb_build_object('invitationId', invite.id, 'reason', stop_reason,
        'matchedCompanyId', stop_company_id), now_value);
    return pg_catalog.jsonb_build_object('outcome', 'needs_review');
  end if;

  if resuming then
    update app.client_connections
    set contact_name = normalized_name, contact_title = normalized_title,
      lock_version = lock_version + 1
    where id = connection_row.id;
    update app.client_connection_source_grants as grant_row
    set granted = grant_row.source_group = any (p_source_groups),
      changed_at = case
        when grant_row.granted is distinct from (grant_row.source_group = any (p_source_groups))
          then now_value else grant_row.changed_at end
    where grant_row.connection_id = connection_row.id and grant_row.changed_by_kind = 'client';
    queue_result := private.queue_initial_context_requests(
      target_company_id, 'client_connect', p_correlation_id, 200);
    issued := private.issue_mcp_authorization_code(
      p_handle_hash, target_company_id, connection_row.id, p_code_hash);
    if issued->>'outcome' is distinct from 'issued' then
      raise exception 'client connect code issue failed' using errcode = 'P0001';
    end if;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
    values ('client_connect.connection_resumed', 'client_connection', connection_row.id,
      'system'::app.actor_kind, p_correlation_id,
      pg_catalog.jsonb_build_object('connectionId', connection_row.id, 'companyId', target_company_id,
        'invitationId', invite.id,
        'sourceGroups', pg_catalog.to_jsonb((
          select pg_catalog.array_agg(chosen.source_group order by chosen.source_group)
          from pg_catalog.unnest(p_source_groups) as chosen(source_group)))),
      now_value);
    return pg_catalog.jsonb_build_object('outcome', 'connected',
      'redirectUri', issued->>'redirectUri', 'state', issued->>'state',
      'outboxEventId', (queue_result->>'firstOutboxEventId')::uuid);
  end if;

  if company_row.id is distinct from target_company_id then
    select company_candidate.* into company_row from app.companies as company_candidate
    where company_candidate.id = target_company_id;
  end if;
  select client_candidate.* into client_row from app.mcp_oauth_clients as client_candidate
  where client_candidate.id = request_row.oauth_client_id;
  client_host := pg_catalog.lower(coalesce(pg_catalog.substring(
    case when client_row.kind = 'cimd' then client_row.client_id else request_row.redirect_uri end,
    '^https?://([^/?#:]+)'), ''));
  assistant_label := case
    when client_host in ('claude.ai', 'claude.com') then 'claude'
    when client_host in ('chatgpt.com', 'chat.openai.com') then 'chatgpt'
    else 'other' end;
  email_domain := pg_catalog.lower(pg_catalog.split_part(invite.contact_email::text, '@', 2));
  company_domain := pg_catalog.lower(company_row.primary_domain::text);

  insert into app.client_connections (
    id, company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title,
    assistant, status, connected_at, company_domain_mismatch, correlation_id, created_at)
  values (new_connection_id, target_company_id, invite.id, request_row.oauth_client_id,
    invite.contact_email, normalized_name, normalized_title, assistant_label, 'active', now_value,
    company_domain is not null and email_domain <> company_domain
      and pg_catalog.right(email_domain, pg_catalog.char_length(company_domain) + 1)
        <> '.' || company_domain,
    p_correlation_id, now_value);

  insert into app.client_connection_source_grants (
    connection_id, source_group, granted, changed_at, changed_by_kind)
  select new_connection_id, every_group.source_group,
    every_group.source_group = any (p_source_groups), now_value, 'client'
  from pg_catalog.unnest(all_source_groups) as every_group(source_group);

  update app.client_connect_invitations
  set status = 'accepted', accepted_at = now_value, opened_at = coalesce(opened_at, now_value),
    lock_version = lock_version + 1
  where id = invite.id;

  queue_result := private.queue_initial_context_requests(
    target_company_id, 'client_connect', p_correlation_id, 200);
  issued := private.issue_mcp_authorization_code(
    p_handle_hash, target_company_id, new_connection_id, p_code_hash);
  if issued->>'outcome' is distinct from 'issued' then
    raise exception 'client connect code issue failed' using errcode = 'P0001';
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
  values ('client_connect.connection_created', 'client_connection', new_connection_id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object('connectionId', new_connection_id, 'companyId', target_company_id,
      'invitationId', invite.id, 'companyCreated', company_created,
      'sourceGroups', pg_catalog.to_jsonb((
        select pg_catalog.array_agg(chosen.source_group order by chosen.source_group)
        from pg_catalog.unnest(p_source_groups) as chosen(source_group)))),
    now_value);

  return pg_catalog.jsonb_build_object('outcome', 'connected',
    'redirectUri', issued->>'redirectUri', 'state', issued->>'state',
    'outboxEventId', coalesce(outbox_event, (queue_result->>'firstOutboxEventId')::uuid));
end
$function$;
comment on function private.accept_client_connection(text, text, text, text, text, text, text[], text, uuid) is
  'Public bearer door behind the consent page Allow button. The sign-in handle hash and the invite link token hash are the two capabilities; no Member session is read. One transaction locks the authorization request, then the invitation, then the connection of an accepted invitation, then the inviting Member and the Company, and either connects or stops for review. Connects: creates the Company when the invite proposed one (private.create_company with the inviting Member as actor and the invite id as idempotency key), creates the connection and its six source grant rows, marks the invite accepted, queues the Company''s first context requests (private.queue_initial_context_requests: a company_initial if it has none and a role_initial for each draft or active Role that has none, at most 200, in the same transaction), issues the single-use authorization code and writes a system audit row without personal data. Stops for review (needs_review, handle consumed, nothing attached, no code) when the inviting Member is no longer active or the confirmed name matches another Company. An invitation already accepted resumes instead: while its connection is active, belongs to the same client as the handle and has never had a token pair issued, a new handle reuses that connection and its Company, replaces the source choices and name with the ones submitted, queues any initial request still missing (none are duplicated, because a Company and a Role get one initial request each, ever), issues a fresh code and writes a system audit row. Once any token pair exists the invitation is finished and the door answers invite_required. The connected outcome carries outboxEventId, the first outbox event this transaction wrote for the post-commit wake: the Company creation event, else the first context request event, else null. Outcomes: connected, needs_review, unavailable, invite_required, invalid_request. Web only.';

create or replace function private.load_client_connection_status(p_connection_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  company_name text;
  contact_name text;
  granted_groups jsonb;
begin
  if p_connection_id is null or p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select company_row.name, connection_row.contact_name
  into company_name, contact_name
  from app.client_connections as connection_row
  join app.companies as company_row on company_row.id = connection_row.company_id
  where connection_row.id = p_connection_id
    and connection_row.company_id = p_company_id
    and connection_row.status = 'active'
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  select coalesce(pg_catalog.jsonb_agg(grant_row.source_group order by grant_row.source_group collate pg_catalog."C"),
    '[]'::jsonb)
  into granted_groups
  from app.client_connection_source_grants as grant_row
  where grant_row.connection_id = p_connection_id and grant_row.granted;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyName', company_name,
    'contactName', contact_name, 'sourceGroups', granted_groups,
    'openRequest', exists (
      select 1 from private.open_context_asks_for_connection(p_connection_id, p_company_id)));
end
$function$;
comment on function private.load_client_connection_status(uuid, uuid) is
  'Worker door behind the provena_connection_status tool. For an active connection of the given Company, whose Company is active and not archived, returns the Company name, the connected person''s name, the source groups the client allowed sorted by name, and whether an ask is open for this connection (a request that can still be answered has an ask the connection has not reported on). Any other pair is not_found. Writes nothing. Outcomes: loaded, not_found, invalid_request.';

create or replace function private.load_company_client_connections(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  now_value constant timestamptz := pg_catalog.transaction_timestamp();
  connections_json jsonb;
  invitations_json jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select coalesce(pg_catalog.jsonb_agg(page.document order by page.connected_at desc, page.id),
    '[]'::jsonb)
  into connections_json
  from (
    select connection_row.id, connection_row.connected_at,
      pg_catalog.jsonb_build_object(
        'connectionId', connection_row.id,
        'contactName', connection_row.contact_name,
        'contactTitle', connection_row.contact_title,
        'contactEmail', connection_row.contact_email::text,
        'assistant', connection_row.assistant,
        'status', connection_row.status,
        'connectedAt', connection_row.connected_at,
        'endedAt', connection_row.ended_at,
        'endReason', connection_row.end_reason,
        'disconnectReason', connection_row.disconnect_reason,
        'lastSeenAt', connection_row.last_seen_at,
        'companyDomainMismatch', connection_row.company_domain_mismatch,
        'lockVersion', connection_row.lock_version,
        'refreshExpiresAt', (
          select pg_catalog.max(token_row.refresh_expires_at)
          from app.mcp_oauth_grants as grant_row
          join app.mcp_oauth_tokens as token_row on token_row.grant_id = grant_row.id
          where grant_row.connection_id = connection_row.id
            and grant_row.company_id = connection_row.company_id
            and grant_row.revoked_at is null
            and token_row.refreshed_at is null),
        'pendingCodeExpiresAt', (
          select pg_catalog.max(grant_row.code_expires_at)
          from app.mcp_oauth_grants as grant_row
          where grant_row.connection_id = connection_row.id
            and grant_row.company_id = connection_row.company_id
            and grant_row.revoked_at is null
            and grant_row.code_consumed_at is null),
        'callsLast7Days', (
          select pg_catalog.count(*)
          from app.client_connection_calls as call_row
          where call_row.connection_id = connection_row.id
            and call_row.occurred_at > now_value - interval '7 days'),
        'openRequest', connection_row.status = 'active' and exists (
          select 1 from private.open_context_asks_for_connection(
            connection_row.id, connection_row.company_id)),
        'sourceGroups', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'sourceGroup', source_row.source_group,
              'granted', source_row.granted,
              'changedByKind', source_row.changed_by_kind,
              'changedAt', source_row.changed_at)
            order by source_row.source_group collate pg_catalog."C")
          from app.client_connection_source_grants as source_row
          where source_row.connection_id = connection_row.id), '[]'::jsonb)
      ) as document
    from app.client_connections as connection_row
    where connection_row.company_id = p_company_id
    order by connection_row.connected_at desc, connection_row.id
    limit 200
  ) as page;

  select coalesce(pg_catalog.jsonb_agg(page.document order by page.created_at desc, page.id),
    '[]'::jsonb)
  into invitations_json
  from (
    select invite_row.id, invite_row.created_at,
      pg_catalog.jsonb_build_object(
        'invitationId', invite_row.id,
        'contactEmail', invite_row.contact_email::text,
        'contactName', invite_row.contact_name,
        'status', invite_row.status,
        'createdAt', invite_row.created_at,
        'expiresAt', invite_row.expires_at,
        'openedAt', invite_row.opened_at,
        'invitedByName', (
          select coalesce(nullif(pg_catalog.btrim(member_row.display_name), ''),
            member_row.email::text)
          from app.members as member_row
          where member_row.id = invite_row.created_by_member_id)
      ) as document
    from app.client_connect_invitations as invite_row
    where invite_row.company_id = p_company_id
      and invite_row.status in ('pending', 'opened')
      and invite_row.expires_at > now_value
    order by invite_row.created_at desc, invite_row.id
    limit 200
  ) as page;

  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyId', p_company_id,
    'connections', connections_json, 'invitations', invitations_json);
end
$function$;
comment on function private.load_company_client_connections(uuid, uuid, uuid) is
  'Active-Member door. Returns one Company''s client connections, newest first and at most 200, and its live client connect links (pending or opened, unexpired), newest first and at most 200. A connection carries the person, title, email, assistant, stored status, the dates, the rolling seven-day call count of every recorded call, the six source grants and the two expiry facts the domain needs to derive an expired connection (the unrevoked leaf refresh token expiry and the unexchanged code expiry); whether an ask is open for it (true only for an active connection that has an ask it has not reported on); health itself is derived by the caller, never stored. Never returns a hash, a grant id or a token row. Writes nothing. Outcomes: loaded, actor_forbidden, invalid_request, not_found (unknown, inactive or archived Company). Web only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.context_ask_codes(text)',
    'private.context_request_answerable(text,timestamptz,timestamptz,timestamptz,timestamptz)',
    'private.queue_context_request(uuid,uuid,text,text,uuid,uuid)',
    'private.queue_initial_context_requests(uuid,text,uuid,integer)',
    'private.context_request_sweep_companies(integer)',
    'private.open_context_asks_for_connection(uuid,uuid)',
    'private.request_role_context(uuid,uuid,uuid,uuid)',
    'private.request_context_refresh(uuid,uuid,uuid,uuid,uuid)',
    'private.sweep_context_requests(integer,uuid)',
    'private.load_open_context_asks(uuid,uuid)',
    'private.record_context_ask_results(uuid,uuid,uuid,jsonb,uuid)',
    'private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)',
    'private.load_client_connection_status(uuid,uuid)',
    'private.load_company_client_connections(uuid,uuid,uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.request_role_context(uuid, uuid, uuid, uuid),
  private.request_context_refresh(uuid, uuid, uuid, uuid, uuid),
  private.accept_client_connection(text, text, text, text, text, text, text[], text, uuid),
  private.load_company_client_connections(uuid, uuid, uuid)
to provena_web;
grant execute on function
  private.sweep_context_requests(integer, uuid),
  private.load_open_context_asks(uuid, uuid),
  private.record_context_ask_results(uuid, uuid, uuid, jsonb, uuid),
  private.load_client_connection_status(uuid, uuid)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.context_requests') is null
    or pg_catalog.to_regclass('app.context_request_asks') is null
    or pg_catalog.to_regclass('app.context_ask_results') is null
    or pg_catalog.to_regprocedure('private.context_ask_codes(text)') is null
    or pg_catalog.to_regprocedure('private.context_request_answerable(text,timestamptz,timestamptz,timestamptz,timestamptz)') is null
    or pg_catalog.to_regprocedure('private.queue_context_request(uuid,uuid,text,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.queue_initial_context_requests(uuid,text,uuid,integer)') is null
    or pg_catalog.to_regprocedure('private.context_request_sweep_companies(integer)') is null
    or pg_catalog.to_regprocedure('private.open_context_asks_for_connection(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.request_role_context(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.request_context_refresh(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.sweep_context_requests(integer,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_open_context_asks(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.record_context_ask_results(uuid,uuid,uuid,jsonb,uuid)') is null then
    raise exception 'context request objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133843', '20261130074140', null);

reset search_path;
reset role;

commit;
