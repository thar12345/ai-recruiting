begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create or replace function private.enqueue_landing_search_request(p_id uuid, p_correlation_id uuid, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  existing_request jsonb;
  event_id uuid := pg_catalog.gen_random_uuid();
  window_start timestamptz := pg_catalog.transaction_timestamp() - interval '1 hour';
  field_name text;
  applicant_name text;
  website text;
begin
  if p_id is null or p_correlation_id is null or p_request is null
    or pg_catalog.jsonb_typeof(p_request) <> 'object'
    or pg_catalog.octet_length(p_request::text) > 8192
  then return '{"outcome":"invalid"}'::jsonb; end if;
  if pg_catalog.jsonb_typeof(p_request -> 'email') is distinct from 'string'
    or p_request ->> 'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or pg_catalog.length(p_request ->> 'email') > 254
  then return '{"outcome":"invalid"}'::jsonb; end if;

  if p_request - array['email', 'name', 'website'] = '{}'::jsonb then
    applicant_name := pg_catalog.btrim(p_request ->> 'name',
      U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\202F\205F\3000\FEFF');
    if p_request ? 'name' and (
      pg_catalog.jsonb_typeof(p_request -> 'name') is distinct from 'string'
      or pg_catalog.length(applicant_name) not between 1 and 100
      or applicant_name ~ U&'[[:cntrl:]\007F-\009F\2028\2029]'
    ) then return '{"outcome":"invalid"}'::jsonb; end if;
    if p_request ? 'website' and pg_catalog.jsonb_typeof(p_request -> 'website') is distinct from 'string'
    then return '{"outcome":"invalid"}'::jsonb; end if;
    website := pg_catalog.btrim(p_request ->> 'website');
    if website <> '' and (
      pg_catalog.length(website) > 250
      or website ~ '[[:cntrl:]]'
      or pg_catalog.strpos(website, E'\\') > 0
      or website !~* '^https?://(\[[0-9a-f:.]+\]|[^@/:?#[:space:]]+)(:[0-9]{1,5})?([/?#].*)?$'
    ) then return '{"outcome":"invalid"}'::jsonb; end if;
    p_request := pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'email', pg_catalog.lower(p_request ->> 'email'),
      'name', applicant_name, 'website', nullif(website, '')
    ));
  else
    if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_request)) <> 9
    then return '{"outcome":"invalid"}'::jsonb; end if;
    foreach field_name in array array['name','company','website','role','stage','timing','location','notes'] loop
      if pg_catalog.jsonb_typeof(p_request -> field_name) is distinct from 'string'
      then return '{"outcome":"invalid"}'::jsonb; end if;
    end loop;
    if pg_catalog.length(p_request ->> 'name') not between 1 and 100
      or pg_catalog.length(p_request ->> 'company') not between 1 and 120
      or pg_catalog.length(p_request ->> 'role') not between 1 and 120
      or pg_catalog.length(p_request ->> 'website') > 250
      or pg_catalog.length(p_request ->> 'location') > 120
      or pg_catalog.length(p_request ->> 'notes') > 800
      or p_request ->> 'stage' not in ('Pre-seed / Seed','Series A','Series B','Series C+')
      or p_request ->> 'timing' not in ('As soon as possible','In 1–3 months','In 3+ months')
    then return '{"outcome":"invalid"}'::jsonb; end if;
  end if;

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

create function private.claim_landing_search_request(
  p_id uuid, p_claim_token uuid, p_channel_id text, p_accepts_waitlist boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare request app.landing_search_requests%rowtype;
begin
  if p_accepts_waitlist is null or p_claim_token is null or p_channel_id is null or p_channel_id !~ '^[CG][A-Z0-9]{1,31}$'
    or exists (select 1 from app.slack_channels where channel_id = p_channel_id)
  then return null; end if;

  if p_id is null then
    update app.landing_search_requests
    set status = 'uncertain', claim_token = null, claimed_at = null
    where status = 'claimed' and claimed_at < pg_catalog.transaction_timestamp() - interval '5 minutes';
  end if;
  select * into request from app.landing_search_requests
    where status = 'pending' and next_attempt_at <= pg_catalog.transaction_timestamp()
      and (p_accepts_waitlist or payload ? 'role')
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
comment on function private.claim_landing_search_request(uuid, uuid, text, boolean) is
  'Worker-only claim of one due request. Client channels cannot receive public form submissions. Expired claims become uncertain rather than being resent.';

create or replace function private.claim_landing_search_request(p_id uuid, p_claim_token uuid, p_channel_id text)
returns jsonb language sql security definer set search_path = '' as $function$
  select private.claim_landing_search_request(p_id, p_claim_token, p_channel_id, false);
$function$;
comment on function private.claim_landing_search_request(uuid, uuid, text) is
  'Legacy workers can claim only full search requests, which their payload decoder understands.';

revoke all on function private.claim_landing_search_request(uuid, uuid, text, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;
grant execute on function private.claim_landing_search_request(uuid, uuid, text, boolean) to provena_worker;

do $check$
begin
  if not pg_catalog.has_function_privilege('provena_web', 'private.enqueue_landing_search_request(uuid,uuid,jsonb)', 'execute')
    or not pg_catalog.has_function_privilege('provena_worker', 'private.claim_landing_search_request(uuid,uuid,text)', 'execute')
    or not pg_catalog.has_function_privilege('provena_worker', 'private.claim_landing_search_request(uuid,uuid,text,boolean)', 'execute')
  then raise exception 'landing waitlist requires web intake and both worker claim signatures'; end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261203043659','20261130133859',null);

reset search_path;
reset role;
commit;
