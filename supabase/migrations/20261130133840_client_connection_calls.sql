begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.client_connections') is null
    or pg_catalog.to_regclass('app.client_connection_source_grants') is null
    or pg_catalog.to_regclass('app.companies') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.client_connections'::pg_catalog.regclass
        and constraint_row.conname = 'client_connections_id_company_key')
    or pg_catalog.to_regprocedure('private.authenticate_mcp_token(text,text)') is null then
    raise exception 'client connection call prerequisites are missing';
  end if;
end
$prerequisites$;

create table app.client_connection_calls (
  id uuid not null default pg_catalog.gen_random_uuid(),
  connection_id uuid not null,
  company_id uuid not null,
  tool text not null,
  outcome text not null,
  duration_ms integer not null,
  correlation_id uuid not null,
  occurred_at timestamptz not null default pg_catalog.statement_timestamp(),
  constraint client_connection_calls_pkey primary key (id),
  constraint client_connection_calls_connection_fkey foreign key (connection_id, company_id)
    references app.client_connections (id, company_id) on delete restrict,
  constraint client_connection_calls_tool_check check (tool ~ '^[a-z][a-z0-9_]{0,63}$'),
  constraint client_connection_calls_outcome_check check (
    outcome in ('ok', 'invalid_input', 'rate_limited', 'not_found', 'output_invalid', 'tool_failed')),
  constraint client_connection_calls_duration_check check (duration_ms between 0 and 300000)
);

create index client_connection_calls_connection_idx
  on app.client_connection_calls (connection_id, occurred_at desc);
create index client_connection_calls_company_idx
  on app.client_connection_calls (company_id, occurred_at desc);

comment on table app.client_connection_calls is
  'Append-only log of connector tool calls, one row per admitted tools/call of a registered tool (a call that admission refused writes none), written by private.record_client_connection_call. Holds the tool name, a closed outcome code and the duration; never an argument, a result or any content. Retention: 90 days, swept by MC-11. No personal data.';
comment on column app.client_connection_calls.tool is
  'The registered tool name, checked against the same pattern the domain package uses. A name the server does not register is never written.';
comment on column app.client_connection_calls.outcome is
  'ok, invalid_input, rate_limited, not_found, output_invalid or tool_failed. The set is closed here and in the domain package.';
comment on column app.client_connection_calls.duration_ms is
  'Wall-clock milliseconds the call took inside the connector, 0 to 300000.';
comment on column app.client_connection_calls.correlation_id is
  'The id of the HTTP request that carried the call, also on its one log line.';

create table app.client_connection_call_counters (
  connection_id uuid not null,
  minute_started_at timestamptz not null,
  minute_count integer not null,
  day_started_on date not null,
  day_count integer not null,
  updated_at timestamptz not null,
  constraint client_connection_call_counters_pkey primary key (connection_id),
  constraint client_connection_call_counters_connection_fkey foreign key (connection_id)
    references app.client_connections (id) on delete restrict,
  constraint client_connection_call_counters_minute_check check (minute_count >= 0),
  constraint client_connection_call_counters_day_check check (day_count >= 0)
);

comment on table app.client_connection_call_counters is
  'One row per connection holding its fixed UTC minute and UTC day call counts, so the rate limit stays bounded and needs no sweep. Written only by private.admit_client_connection_call, which locks the row. No personal data.';
comment on column app.client_connection_call_counters.minute_started_at is
  'The start of the UTC minute minute_count belongs to. A door that finds an older minute counts from zero.';
comment on column app.client_connection_call_counters.day_started_on is
  'The UTC day day_count belongs to. A door that finds an older day counts from zero.';

do $tables$
declare t text;
begin
  foreach t in array array['client_connection_calls', 'client_connection_call_counters'] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

create function private.admit_client_connection_call(p_connection_id uuid, p_company_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  calls_per_minute constant integer := 30;
  calls_per_day constant integer := 1000;
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  current_minute constant timestamptz := pg_catalog.date_trunc('minute', now_at, 'UTC');
  current_day constant date := pg_catalog.timezone('UTC', now_at)::date;
  counter app.client_connection_call_counters%rowtype;
  window_minute timestamptz;
  window_day date;
  minute_total integer;
  day_total integer;
  retry_after integer;
begin
  if p_connection_id is null or p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (
    select 1
    from app.client_connections as connection_row
    join app.companies as company_row on company_row.id = connection_row.company_id
    where connection_row.id = p_connection_id
      and connection_row.company_id = p_company_id
      and connection_row.status = 'active'
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  insert into app.client_connection_call_counters (
    connection_id, minute_started_at, minute_count, day_started_on, day_count, updated_at)
  values (p_connection_id, current_minute, 0, current_day, 0, now_at)
  on conflict (connection_id) do nothing;
  select counter_row.* into counter
  from app.client_connection_call_counters as counter_row
  where counter_row.connection_id = p_connection_id
  for update;

  -- A door that waited on the lock may hold a clock older than the row's window; it joins that window.
  if counter.minute_started_at < current_minute then
    window_minute := current_minute;
    minute_total := 0;
  else
    window_minute := counter.minute_started_at;
    minute_total := counter.minute_count;
  end if;
  if counter.day_started_on < current_day then
    window_day := current_day;
    day_total := 0;
  else
    window_day := counter.day_started_on;
    day_total := counter.day_count;
  end if;

  if minute_total >= calls_per_minute then
    retry_after := pg_catalog.ceil(pg_catalog.date_part('epoch',
      (window_minute + interval '1 minute') - now_at))::integer;
    return pg_catalog.jsonb_build_object('outcome', 'rate_limited', 'window', 'minute',
      'retryAfterSeconds', greatest(1, retry_after));
  end if;
  if day_total >= calls_per_day then
    retry_after := pg_catalog.ceil(pg_catalog.date_part('epoch',
      pg_catalog.timezone('UTC', (window_day + 1)::timestamp) - now_at))::integer;
    return pg_catalog.jsonb_build_object('outcome', 'rate_limited', 'window', 'day',
      'retryAfterSeconds', greatest(1, retry_after));
  end if;

  update app.client_connection_call_counters
  set minute_started_at = window_minute, minute_count = minute_total + 1,
    day_started_on = window_day, day_count = day_total + 1, updated_at = now_at
  where connection_id = p_connection_id;
  return pg_catalog.jsonb_build_object('outcome', 'admitted');
end
$function$;
comment on function private.admit_client_connection_call(uuid, uuid) is
  'Worker door that admits one tools/call for a connection. The connection must belong to the given Company and be active, and the Company must be active and not archived; otherwise not_found. Counts the call in the connection''s counter row, locked for the update, against 30 calls per UTC minute and 1000 per UTC day. A refused call is not counted. Outcomes: admitted, rate_limited (with window and retryAfterSeconds), not_found, invalid_request.';

create function private.record_client_connection_call(
  p_connection_id uuid, p_company_id uuid, p_tool text, p_outcome text,
  p_duration_ms integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  if p_connection_id is null or p_company_id is null or p_correlation_id is null
    or p_tool is null or p_tool !~ '^[a-z][a-z0-9_]{0,63}$'
    or p_outcome is null
    or p_outcome not in ('ok', 'invalid_input', 'rate_limited', 'not_found', 'output_invalid', 'tool_failed')
    or p_duration_ms is null or p_duration_ms not between 0 and 300000 then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (
    select 1 from app.client_connections as connection_row
    where connection_row.id = p_connection_id and connection_row.company_id = p_company_id
  ) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  insert into app.client_connection_calls (
    connection_id, company_id, tool, outcome, duration_ms, correlation_id)
  values (p_connection_id, p_company_id, p_tool, p_outcome, p_duration_ms, p_correlation_id);

  -- Telemetry only: lock_version stays put so a Member's pending edit is not made stale by a call.
  update app.client_connections
  set last_seen_at = greatest(coalesce(last_seen_at, '-infinity'::timestamptz), pg_catalog.statement_timestamp())
  where id = p_connection_id and company_id = p_company_id and status = 'active';
  return pg_catalog.jsonb_build_object('outcome', 'recorded');
end
$function$;
comment on function private.record_client_connection_call(uuid, uuid, text, text, integer, uuid) is
  'Worker door that appends one row to the call log for a tools/call of a registered tool, whatever its outcome, and moves the connection''s last_seen_at forward while it is active without changing lock_version. Takes the tool name, a closed outcome code and a duration; never an argument or a result. A connection and Company that do not pair are not_found and write nothing. Outcomes: recorded, not_found, invalid_request.';

create function private.load_client_connection_status(p_connection_id uuid, p_company_id uuid)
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
  -- openRequest is constant until MC-08 replaces this body with the real question.
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyName', company_name,
    'contactName', contact_name, 'sourceGroups', granted_groups, 'openRequest', false);
end
$function$;
comment on function private.load_client_connection_status(uuid, uuid) is
  'Worker door behind the provena_connection_status tool. For an active connection of the given Company, whose Company is active and not archived, returns the Company name, the connected person''s name, the source groups the client allowed sorted by name, and whether a request is open (false until a later ticket asks for context). Any other pair is not_found. Writes nothing. Outcomes: loaded, not_found, invalid_request.';

create or replace function private.authenticate_mcp_token(p_access_hash text, p_resource text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  found_row record;
begin
  if p_access_hash is null or p_access_hash !~ '^[a-f0-9]{64}$'
    or p_resource is null or pg_catalog.char_length(p_resource) > 2048 then
    return pg_catalog.jsonb_build_object('outcome', 'unauthenticated');
  end if;
  select grant_row.id as grant_id, grant_row.connection_id, grant_row.company_id,
    grant_row.scopes, token_row.access_expires_at
  into found_row
  from app.mcp_oauth_tokens as token_row
  join app.mcp_oauth_grants as grant_row on grant_row.id = token_row.grant_id
  join app.client_connections as connection_row
    on connection_row.id = grant_row.connection_id
    and connection_row.company_id = grant_row.company_id
    and connection_row.status = 'active'
  join app.companies as company_row on company_row.id = grant_row.company_id
  where token_row.access_hash = p_access_hash
    and token_row.access_expires_at > pg_catalog.statement_timestamp()
    and grant_row.revoked_at is null
    and grant_row.resource = p_resource
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'unauthenticated');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'authenticated', 'grantId', found_row.grant_id,
    'connectionId', found_row.connection_id, 'companyId', found_row.company_id,
    'scopes', pg_catalog.to_jsonb(found_row.scopes), 'accessExpiresAt', found_row.access_expires_at);
end
$function$;
comment on function private.authenticate_mcp_token(text, text) is
  'Worker door for the connector endpoint. Resolves an access token hash to its grant''s own connection and Company only while the token is unexpired, the grant is live, the connection is active, the resource equals the grant''s resource exactly and the Company is active. Every other case is the same unauthenticated answer. Outcomes: authenticated, unauthenticated.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.admit_client_connection_call(uuid,uuid)',
    'private.record_client_connection_call(uuid,uuid,text,text,integer,uuid)',
    'private.load_client_connection_status(uuid,uuid)',
    'private.authenticate_mcp_token(text,text)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.admit_client_connection_call(uuid, uuid),
  private.record_client_connection_call(uuid, uuid, text, text, integer, uuid),
  private.load_client_connection_status(uuid, uuid),
  private.authenticate_mcp_token(text, text)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.client_connection_calls') is null
    or pg_catalog.to_regclass('app.client_connection_call_counters') is null
    or pg_catalog.to_regprocedure('private.admit_client_connection_call(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.record_client_connection_call(uuid,uuid,text,text,integer,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_client_connection_status(uuid,uuid)') is null then
    raise exception 'client connection call objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133840', '20261130074140', null);

reset search_path;
reset role;

commit;
