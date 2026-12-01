begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create table app.landing_search_requests (
  id uuid not null,
  payload jsonb not null,
  status text not null default 'pending',
  claim_token uuid,
  claimed_at timestamptz,
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default pg_catalog.transaction_timestamp(),
  slack_message_ts text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid not null,
  constraint landing_search_requests_pkey primary key (id),
  constraint landing_search_requests_payload_check check (
    pg_catalog.jsonb_typeof(payload) = 'object' and pg_catalog.octet_length(payload::text) <= 8192
  ),
  constraint landing_search_requests_status_check check (
    status in ('pending', 'claimed', 'posted', 'failed', 'uncertain')
  ),
  constraint landing_search_requests_attempts_check check (attempt_count between 0 and 5),
  constraint landing_search_requests_claim_check check (
    (status = 'claimed') = (claim_token is not null and claimed_at is not null)
  ),
  constraint landing_search_requests_message_check check (
    (status = 'posted') = (slack_message_ts is not null)
  )
);
comment on table app.landing_search_requests is
  'Public landing form submissions and internal Slack delivery state. The web role can write only through the intake door, and the worker reads contact details only under a delivery claim.';
create index landing_search_requests_created_idx on app.landing_search_requests (created_at);
create index landing_search_requests_due_idx on app.landing_search_requests (next_attempt_at)
  where status = 'pending';

alter table app.landing_search_requests enable row level security;
revoke all on app.landing_search_requests from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
grant select on app.landing_search_requests to provena_backup;
create policy backup_select on app.landing_search_requests for select to provena_backup using (true);

create function private.enqueue_landing_search_request(p_id uuid, p_correlation_id uuid, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  existing_request jsonb;
  event_id uuid := pg_catalog.gen_random_uuid();
  window_start timestamptz := pg_catalog.transaction_timestamp() - interval '1 hour';
  field_name text;
begin
  if p_id is null or p_correlation_id is null or p_request is null
    or pg_catalog.jsonb_typeof(p_request) <> 'object'
    or pg_catalog.octet_length(p_request::text) > 8192
  then return '{"outcome":"invalid"}'::jsonb; end if;
  if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_request)) <> 9
  then return '{"outcome":"invalid"}'::jsonb; end if;

  foreach field_name in array array['name','email','company','website','role','stage','timing','location','notes'] loop
    if pg_catalog.jsonb_typeof(p_request -> field_name) is distinct from 'string'
    then return '{"outcome":"invalid"}'::jsonb; end if;
  end loop;
  if p_request ->> 'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or pg_catalog.length(p_request ->> 'email') > 254
    or pg_catalog.length(p_request ->> 'name') not between 1 and 100
    or pg_catalog.length(p_request ->> 'company') not between 1 and 120
    or pg_catalog.length(p_request ->> 'role') not between 1 and 120
    or pg_catalog.length(p_request ->> 'website') > 250
    or pg_catalog.length(p_request ->> 'location') > 120
    or pg_catalog.length(p_request ->> 'notes') > 800
    or p_request ->> 'stage' not in ('Pre-seed / Seed','Series A','Series B','Series C+')
    or p_request ->> 'timing' not in ('As soon as possible','In 1–3 months','In 3+ months')
  then return '{"outcome":"invalid"}'::jsonb; end if;

  -- A dedicated lock key serializes admissions against the shared public limits.
  perform pg_catalog.pg_advisory_xact_lock(19370117, 1);
  select payload into existing_request from app.landing_search_requests where id = p_id;
  if found then
    return pg_catalog.jsonb_build_object('outcome', case when existing_request = p_request
      then 'duplicate' else 'conflict' end);
  end if;
  if (select pg_catalog.count(*) from app.landing_search_requests
      where created_at >= window_start) >= 100
    or (select pg_catalog.count(*) from app.landing_search_requests
      where created_at >= window_start and pg_catalog.lower(payload ->> 'email') =
        pg_catalog.lower(p_request ->> 'email')) >= 5
  then return '{"outcome":"rate_limited"}'::jsonb; end if;

  insert into app.landing_search_requests (id, payload, correlation_id)
  values (p_id, p_request, p_correlation_id);
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  )
  values (event_id, 'landing_search_request', p_id, 'provena/landing-search.notify.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', event_id, 'companyId', null, 'roleId', null,
      'candidacyId', null, 'recordId', p_id),
    1, 'landing-search.notify.requested.v1:' || p_id::text, p_correlation_id, null);
  return pg_catalog.jsonb_build_object('outcome','accepted','outboxEventId',event_id);
end
$function$;
comment on function private.enqueue_landing_search_request(uuid, uuid, jsonb) is
  'Web-only public intake. Atomically accepts one bounded request and its identifier-only outbox event. Replaying the same id and data is harmless.';

create function private.claim_landing_search_request(p_id uuid, p_claim_token uuid, p_channel_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare request app.landing_search_requests%rowtype;
begin
  if p_claim_token is null or p_channel_id is null or p_channel_id !~ '^[CG][A-Z0-9]{1,31}$'
    or exists (select 1 from app.slack_channels where channel_id = p_channel_id)
  then return null; end if;

  if p_id is null then
    update app.landing_search_requests
    set status = 'uncertain', claim_token = null, claimed_at = null
    where status = 'claimed' and claimed_at < pg_catalog.transaction_timestamp() - interval '5 minutes';
  end if;
  select * into request from app.landing_search_requests
    where status = 'pending' and next_attempt_at <= pg_catalog.transaction_timestamp()
      and (p_id is null or id = p_id)
    order by next_attempt_at, id limit 1 for update skip locked;
  if not found then return null; end if;
  update app.landing_search_requests
  set status = 'claimed', claim_token = p_claim_token, claimed_at = pg_catalog.transaction_timestamp(),
    attempt_count = attempt_count + 1
  where id = request.id;
  return pg_catalog.jsonb_build_object('requestId', request.id, 'request', request.payload);
end
$function$;
comment on function private.claim_landing_search_request(uuid, uuid, text) is
  'Worker-only claim of one due request. Client channels cannot receive public form submissions. Expired claims become uncertain rather than being resent.';

create function private.settle_landing_search_request(
  p_id uuid, p_claim_token uuid, p_status text, p_message_ts text, p_retry_delay_seconds integer
)
returns text language plpgsql security definer set search_path = '' as $function$
begin
  if p_status is null or p_status not in ('posted','failed','uncertain','retry')
    or (p_status = 'posted' and (p_message_ts is null or p_message_ts !~ '^[0-9]{1,12}[.][0-9]{1,8}$'))
    or (p_status <> 'posted' and p_message_ts is not null)
  then return 'claim_lost'; end if;
  update app.landing_search_requests
  set status = case
      when p_status = 'retry' and attempt_count < 5 then 'pending'
      when p_status = 'retry' then 'failed' else p_status end,
    next_attempt_at = case when p_status = 'retry' then
      pg_catalog.transaction_timestamp() + interval '1 second' * least(3600, greatest(60, coalesce(p_retry_delay_seconds, 60)))
      else next_attempt_at end,
    claim_token = null, claimed_at = null, slack_message_ts = p_message_ts
  where id = p_id and status = 'claimed' and claim_token = p_claim_token;
  return case when found then 'settled' else 'claim_lost' end;
end
$function$;
comment on function private.settle_landing_search_request(uuid, uuid, text, text, integer) is
  'Worker-only settlement of the current claim, including bounded retry after an explicit provider refusal.';

revoke all on function private.enqueue_landing_search_request(uuid, uuid, jsonb),
  private.claim_landing_search_request(uuid, uuid, text),
  private.settle_landing_search_request(uuid, uuid, text, text, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.enqueue_landing_search_request(uuid, uuid, jsonb) to provena_web;
grant execute on function private.claim_landing_search_request(uuid, uuid, text),
  private.settle_landing_search_request(uuid, uuid, text, text, integer) to provena_worker;

do $check$
begin
  if not pg_catalog.has_function_privilege('provena_web', 'private.enqueue_landing_search_request(uuid,uuid,jsonb)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker', 'private.claim_landing_search_request(uuid,uuid,text)', 'EXECUTE')
    or pg_catalog.has_function_privilege('provena_web', 'private.claim_landing_search_request(uuid,uuid,text)', 'EXECUTE')
  then raise exception 'Landing search request permissions invalid'; end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129093717','20261127081500',null);

reset search_path;
reset role;
commit;
