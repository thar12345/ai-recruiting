-- PRO-829: the Company card warns when a Role's Calendly link is not the
-- connected hiring manager's own page. Calendly user webhooks report only
-- that user's events, so a team, round-robin or coordinator page books
-- meetings Provena never hears about. Setup records the connected user's own
-- scheduling page, and a second Company card read returns it beside each
-- Role's link. The first read keeps its exact shape for deployed web builds,
-- whose reader refuses any key it does not know.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.booking_accounts') is null
    or pg_catalog.to_regprocedure('private.settle_booking_connection_work(uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.load_booking_connections(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.scheduling_link_tool(text)') is null
    or pg_catalog.to_regprocedure('private.booking_identifier_is_valid(text,text,text)') is null
    or pg_catalog.to_regprocedure('private.calcom_envelope_is_valid(text)') is null
    or pg_catalog.to_regprocedure('private.complete_calcom_task(text)') is null then
    raise exception 'Calendly link ownership prerequisites are missing';
  end if;
end
$check$;

alter table app.booking_accounts
  add column provider_scheduling_url text,
  add constraint booking_accounts_provider_scheduling_url_check check (provider_scheduling_url is null
    or (provider = 'calendly' and pg_catalog.length(provider_scheduling_url) <= 2048
      and provider_scheduling_url ~ '^https://calendly[.]com/[!-~]+$'));

comment on column app.booking_accounts.provider_scheduling_url is
  'Calendly only: the connected user''s own scheduling page, recorded at setup and cleared at teardown. A Role link outside it books meetings the user''s webhook never reports.';

create or replace function private.settle_booking_connection_work(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  outcome_value text := p_result->>'outcome';
  now_value timestamptz := pg_catalog.transaction_timestamp();
  error_code text := p_result->>'errorCode';
begin
  select * into account from app.booking_accounts
  where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.work_status <> 'claimed'
    or account.claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  perform 1 from app.provider_connections where id = p_connection_id for update;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'booking settlement error code is invalid';
  end if;

  if outcome_value = 'connected' and account.work_operation in ('setup', 'teardown') then
    if not private.calcom_envelope_is_valid(p_result->>'accessTokenEnvelope')
      or not private.calcom_envelope_is_valid(p_result->>'webhookSecretEnvelope')
      or not private.booking_identifier_is_valid(account.provider, 'subscription', p_result->>'subscriptionId')
      or (p_result->>'subscriptionCreator' is not null and (account.provider <> 'calendly'
        or p_result->>'subscriptionCreator' !~ '^https://api[.]calendly[.]com/(users|organizations)/[A-Za-z0-9_-]{1,64}$'))
      -- A Calendly delivery is checked against its creator, so one without
      -- a creator would refuse every delivery.
      or (account.provider = 'calendly' and p_result->>'subscriptionCreator' is null)
      or (p_result->>'subscriptionResourceId' is not null and (account.provider <> 'google_calendar'
        or not (p_result->>'subscriptionResourceId' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'subscriptionResourceId') <= 512)))
      or (p_result->>'subscriptionExpiresAt' is not null and account.provider <> 'google_calendar')
      or (p_result->>'syncToken' is not null and (account.provider <> 'google_calendar'
        or not (p_result->>'syncToken' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'syncToken') <= 2048))) then
      raise exception 'booking settlement is malformed';
    end if;
  end if;

  if account.work_operation = 'setup' and outcome_value = 'connected' then
    if (p_result->>'refreshTokenEnvelope' is not null
        and not private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope'))
      or not private.booking_identifier_is_valid(account.provider, 'user', p_result->>'providerUserId')
      or (p_result->>'providerSchedulingUrl' is not null and (account.provider <> 'calendly'
        or pg_catalog.length(p_result->>'providerSchedulingUrl') > 2048
        or p_result->>'providerSchedulingUrl' !~ '^https://calendly[.]com/[!-~]+$')) then
      raise exception 'booking settlement is malformed';
    end if;
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0, last_error_code = null,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = p_result->>'refreshTokenEnvelope',
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      provider_user_id = p_result->>'providerUserId',
      provider_email = nullif(pg_catalog.lower(pg_catalog.btrim(p_result->>'providerEmail')), ''),
      provider_scheduling_url = p_result->>'providerSchedulingUrl',
      subscription_id = p_result->>'subscriptionId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      subscription_creator = p_result->>'subscriptionCreator',
      subscription_resource_id = p_result->>'subscriptionResourceId',
      subscription_expires_at = (p_result->>'subscriptionExpiresAt')::timestamptz,
      sync_token = p_result->>'syncToken', subscription_lost_at = null,
      -- A catch-up still running holds the replaced credential, so it loses its
      -- claim rather than writing that credential over this one.
      reconcile_claim_token = null, reconcile_claimed_at = null,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set status = 'connected', connected_at = now_value,
      revoked_at = null, last_health_check_at = now_value, last_error_code = null, updated_at = now_value
    where id = p_connection_id;
    update app.booking_connect_invitations set status = 'connected'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;

  -- A disconnect that arrived while setup was in flight: keep what setup
  -- created so the teardown can remove it, then let the teardown run.
  if account.work_operation = 'teardown' and outcome_value = 'connected' then
    update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
      next_attempt_at = now_value, attempt_count = 0,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = case when private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope')
        then p_result->>'refreshTokenEnvelope' else null end,
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      subscription_id = p_result->>'subscriptionId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      subscription_creator = p_result->>'subscriptionCreator',
      subscription_resource_id = p_result->>'subscriptionResourceId',
      subscription_expires_at = (p_result->>'subscriptionExpiresAt')::timestamptz,
      subscription_lost_at = null,
      reconcile_claim_token = null, reconcile_claimed_at = null,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'teardown' and outcome_value in ('torn_down', 'failed') then
    -- With no access token there is nothing a retry could remove.
    if outcome_value = 'failed' and coalesce((p_result->>'retryable')::boolean, false)
      and account.attempt_count < 5 and account.access_token_envelope is not null then
      update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 5 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    -- After the last attempt the secrets go regardless: the hiring manager can
    -- still revoke Provena's access at the provider, and Provena keeps nothing usable.
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0,
      last_error_code = case when outcome_value = 'failed' then 'teardown_incomplete' else null end,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = null, refresh_token_envelope = null, access_token_expires_at = null,
      subscription_id = null, webhook_secret_envelope = null, subscription_creator = null,
      subscription_resource_id = null, subscription_expires_at = null, sync_token = null,
      provider_scheduling_url = null,
      subscription_lost_at = null, token_lease_token = null, token_lease_expires_at = null,
      -- A catch-up still running loses its claim, so it cannot write a token
      -- back once the secrets are gone.
      reconcile_claim_token = null, reconcile_claimed_at = null, updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'setup' and outcome_value = 'failed' then
    -- A consumed OAuth code cannot be exchanged twice, so only an untouched
    -- credential is retried.
    if coalesce((p_result->>'retryable')::boolean, false) and account.attempt_count < 5
      and not coalesce((p_result->>'credentialConsumed')::boolean, false) then
      update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 2 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, last_error_code = coalesce(error_code, 'setup_failed'),
      pending_credential_envelope = null, pending_verifier_envelope = null,
      -- A catch-up that read the old subscription before it was removed loses
      -- its claim, so it cannot report the connection healthy afterwards.
      reconcile_claim_token = case when coalesce((p_result->>'subscriptionAtRisk')::boolean, false)
        then null else reconcile_claim_token end,
      reconcile_claimed_at = case when coalesce((p_result->>'subscriptionAtRisk')::boolean, false)
        then null else reconcile_claimed_at end,
      subscription_lost_at = case when coalesce((p_result->>'subscriptionAtRisk')::boolean, false)
        then coalesce(subscription_lost_at, now_value) else subscription_lost_at end,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set
      -- A rejected new credential leaves an earlier working connection as it
      -- was: its own token and subscription are untouched. A reconnect that
      -- may have removed that subscription leaves it degraded instead, so the
      -- hiring manager is asked to reconnect rather than shown a connection
      -- that receives nothing. Only a connected connection is degraded. A
      -- reconnect of any other connection reads pending, and that cannot tell
      -- a degraded connection from one whose disconnect was still queued.
      status = case when coalesce((p_result->>'revoked')::boolean, false) then 'revoked'::app.connection_status
        when coalesce((p_result->>'subscriptionAtRisk')::boolean, false) and status = 'connected'
          then 'degraded'::app.connection_status
        else status end,
      revoked_at = case when coalesce((p_result->>'revoked')::boolean, false) then now_value else revoked_at end,
      last_health_check_at = now_value, last_error_code = coalesce(error_code, 'setup_failed'),
      updated_at = now_value
    where id = p_connection_id;
    -- A setup that failed for good on a connection that is not working and
    -- holds no token (a first attempt, or a reconnect after its teardown
    -- finished) releases the hiring manager to try another provider. A row that
    -- still holds a token stays live, so it can still be seen and disconnected.
    update app.booking_accounts set retired_at = now_value
    where provider_connection_id = p_connection_id and retired_at is null
      and access_token_envelope is null
      and not exists (select 1 from app.provider_connections
        where id = p_connection_id and status = 'connected');
    -- A retired connection no longer needs a new link, so its unhealthy task closes.
    if found then
      perform private.complete_calcom_task('booking_connection_unhealthy:' || p_connection_id::text);
    end if;
    update app.booking_connect_invitations set status = 'failed'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;
  raise exception 'booking settlement outcome does not match the claimed work';
end
$function$;

comment on function private.settle_booking_connection_work(uuid, uuid, jsonb) is
  'Worker door. Fenced on the claim token: records a finished setup (tokens, provider user, email and Calendly scheduling page, subscription and its provider-specific detail), a teardown, or a failure; a failed reconnect that may have removed the live subscription leaves the connection degraded and marks the subscription lost, and a successful setup or a teardown clears that mark. Returns settled or claim_lost. Worker only.';

create function private.load_booking_connections_v2(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or not exists (select 1 from app.companies where id = p_company_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyId', p_company_id,
    'hiringManagers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'email', person.email,
        'roleTitles', coalesce((select pg_catalog.jsonb_agg(r.title order by r.title, r.id)
          from app.roles r where r.company_id = p_company_id and r.status <> 'archived'
            and pg_catalog.lower(r.hiring_manager_email::text) = person.email), '[]'::jsonb),
        'roles', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('roleId', r.id,
            'title', r.title, 'linkTool', private.scheduling_link_tool(r.scheduling_url),
            'schedulingUrl', r.scheduling_url)
            order by r.title, r.id)
          from app.roles r where r.company_id = p_company_id and r.status <> 'archived'
            and pg_catalog.lower(r.hiring_manager_email::text) = person.email), '[]'::jsonb),
        -- The live connection, or else the most recently retired one.
        'connection', (
          select pg_catalog.jsonb_build_object('id', c.id, 'provider', a.provider, 'status', c.status::text,
            'workOperation', a.work_operation, 'lastErrorCode', a.last_error_code,
            'connectedAt', c.connected_at,
            'emailMismatch', a.provider_email is not null and pg_catalog.lower(a.provider_email) <> a.hiring_manager_email,
            'schedulingUrl', a.provider_scheduling_url)
          from app.booking_accounts a join app.provider_connections c on c.id = a.provider_connection_id
          where a.company_id = p_company_id and a.hiring_manager_email = person.email
          order by (a.retired_at is null) desc, a.retired_at desc, a.provider_connection_id
          limit 1),
        'invitation', (
          select pg_catalog.jsonb_build_object('id', v.id,
            'status', case when v.status in ('pending', 'failed') and v.expires_at <= pg_catalog.statement_timestamp()
              then 'expired' else v.status end,
            'expiresAt', v.expires_at)
          from app.booking_connect_invitations v
          where v.company_id = p_company_id and v.email = person.email and v.status <> 'revoked'
          order by v.created_at desc, v.id limit 1))
        order by person.email)
      from (
        select pg_catalog.lower(r.hiring_manager_email::text) as email from app.roles r
        where r.company_id = p_company_id and r.status <> 'archived' and r.hiring_manager_email is not null
        union
        select a.hiring_manager_email from app.booking_accounts a where a.company_id = p_company_id
      ) as person), '[]'::jsonb));
end
$function$;

comment on function private.load_booking_connections_v2(uuid, uuid, uuid) is
  'Active-Member read. private.load_booking_connections with each Role''s booking link and the connection''s recorded scheduling page, so the Company card can tell a Calendly link that is not the hiring manager''s own. Outcomes: loaded, actor_forbidden, not_found. Web only.';

revoke all on function private.load_booking_connections_v2(uuid, uuid, uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
grant execute on function private.load_booking_connections_v2(uuid, uuid, uuid) to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261211021508', '20261130133859', null);

reset search_path;
reset role;

commit;
