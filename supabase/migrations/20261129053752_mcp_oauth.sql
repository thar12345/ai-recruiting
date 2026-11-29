begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.mcp_oauth_redirect_uris_valid(p_uris jsonb)
returns boolean language sql immutable set search_path = ''
as $function$
  select case
    when p_uris is null or pg_catalog.jsonb_typeof(p_uris) <> 'array' then false
    else pg_catalog.jsonb_array_length(p_uris) between 1 and 10
      and not exists (
        select 1 from pg_catalog.jsonb_array_elements_text(p_uris) as element(uri)
        where element.uri is null
          or pg_catalog.char_length(element.uri) > 2048
          or element.uri !~ '^(https://[^/?#@[:space:][:cntrl:]]+([/?][^#[:space:][:cntrl:]]*)?|http://(127\.0\.0\.1|localhost|\[::1\])(:[0-9]{1,5})?/[^#[:space:][:cntrl:]]*)$')
  end
$function$;
comment on function private.mcp_oauth_redirect_uris_valid(jsonb) is
  'Check-constraint helper. One to ten redirect URIs, each at most 2048 characters, https without userinfo or fragment, or http on a loopback host. The configured allow-list is the policy gate; this is the storage shape.';

create function private.mcp_oauth_redirect_key(p_uri text)
returns text language sql immutable set search_path = ''
as $function$
  select pg_catalog.regexp_replace(p_uri,
    '^(http://(?:127\.0\.0\.1|localhost|\[::1\]))(?::[0-9]{1,5})?/', '\1/')
$function$;
comment on function private.mcp_oauth_redirect_key(text) is
  'Comparison key for a redirect URI. A loopback http URI loses its port (RFC 8252 section 7.3); every other URI is its own key, so it must match exactly.';

create table app.mcp_oauth_clients (
  id uuid not null default pg_catalog.gen_random_uuid(),
  client_id text not null,
  kind text not null,
  client_name text,
  redirect_uris_json jsonb not null,
  metadata_checksum text not null,
  metadata_fetched_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint mcp_oauth_clients_pkey primary key (id),
  constraint mcp_oauth_clients_client_id_key unique (client_id),
  constraint mcp_oauth_clients_kind_shape check (
    (kind = 'cimd'
      and client_id ~ '^https://[^/?#@[:space:][:cntrl:]]+/[^?#[:space:][:cntrl:]]+$'
      and pg_catalog.char_length(client_id) <= 2048
      and metadata_fetched_at is not null)
    or (kind = 'dynamic'
      and client_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      and metadata_fetched_at is null)),
  constraint mcp_oauth_clients_name_check check (
    client_name is null or (
      client_name = pg_catalog.btrim(client_name)
      and pg_catalog.char_length(client_name) between 1 and 100
      and client_name !~ '[[:cntrl:]]')),
  constraint mcp_oauth_clients_redirects_check check (
    private.mcp_oauth_redirect_uris_valid(redirect_uris_json)),
  constraint mcp_oauth_clients_checksum_check check (metadata_checksum ~ '^[a-f0-9]{64}$')
);

create unique index mcp_oauth_clients_dynamic_checksum_key
  on app.mcp_oauth_clients (metadata_checksum) where kind = 'dynamic';

comment on table app.mcp_oauth_clients is
  'Public OAuth clients of the Provena connector: Client ID Metadata Document clients keyed by their https URL and dynamically registered clients keyed by a generated id. No secret is ever stored. Holds client metadata only, no personal data. Written only by private.register_mcp_oauth_client.';
comment on column app.mcp_oauth_clients.client_id is
  'For a metadata document client, the https URL that hosts the document. For a dynamic client, a generated uuid string.';
comment on column app.mcp_oauth_clients.kind is
  'cimd when the client id is a metadata document URL fetched and checked by the authorize route, dynamic when registered through the register endpoint.';
comment on column app.mcp_oauth_clients.client_name is
  'Self-asserted display name, at most 100 characters. Never an authority: the consent page names the client by its host.';
comment on column app.mcp_oauth_clients.redirect_uris_json is
  'Array of one to ten redirect URIs the client declared. Every one passed the configured allow-list before it was stored.';
comment on column app.mcp_oauth_clients.metadata_checksum is
  'SHA-256 of the canonical redirect URIs and name. Identical dynamic registrations share one client row.';
comment on column app.mcp_oauth_clients.metadata_fetched_at is
  'When the metadata document was last fetched and accepted. Null for a dynamic client. A fetched document older than 24 hours is fetched again before use.';

create table app.mcp_oauth_authorization_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  handle_hash text not null,
  oauth_client_id uuid not null,
  redirect_uri text not null,
  code_challenge text not null,
  resource text not null,
  scopes text[] not null,
  state text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '10 minutes',
  consumed_at timestamptz,
  constraint mcp_oauth_authorization_requests_pkey primary key (id),
  constraint mcp_oauth_authorization_requests_handle_key unique (handle_hash),
  constraint mcp_oauth_authorization_requests_client_fkey foreign key (oauth_client_id)
    references app.mcp_oauth_clients (id) on delete restrict,
  constraint mcp_oauth_authorization_requests_handle_check check (handle_hash ~ '^[a-f0-9]{64}$'),
  constraint mcp_oauth_authorization_requests_redirect_check check (
    pg_catalog.char_length(redirect_uri) between 1 and 2048),
  constraint mcp_oauth_authorization_requests_challenge_check check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  constraint mcp_oauth_authorization_requests_resource_check check (
    pg_catalog.char_length(resource) between 1 and 2048),
  constraint mcp_oauth_authorization_requests_scopes_check check (
    scopes in ('{context:write}'::text[], '{context:write,offline_access}'::text[])),
  constraint mcp_oauth_authorization_requests_state_check check (
    state ~ '^[ -~]+$' and pg_catalog.char_length(state) <= 1024),
  constraint mcp_oauth_authorization_requests_expiry_check check (
    expires_at = created_at + interval '10 minutes')
);

create index mcp_oauth_authorization_requests_client_idx
  on app.mcp_oauth_authorization_requests (oauth_client_id);

comment on table app.mcp_oauth_authorization_requests is
  'A validated authorize request waiting ten minutes for the client to consent. The browser carries only the 43-character handle; only its SHA-256 is stored. Written by private.begin_mcp_authorization and consumed by private.issue_mcp_authorization_code. Holds no personal data.';
comment on column app.mcp_oauth_authorization_requests.handle_hash is
  'SHA-256 hex of the 32-byte base64url handle in the consent page path. The raw handle exists only in that URL.';
comment on column app.mcp_oauth_authorization_requests.redirect_uri is
  'The exact redirect URI of this request, already matched against the client and the allow-list. Loopback requests keep their port.';
comment on column app.mcp_oauth_authorization_requests.code_challenge is
  'PKCE S256 challenge, 43 base64url characters. The plain method is never accepted.';
comment on column app.mcp_oauth_authorization_requests.resource is
  'The connector address the client asked for, equal to the configured resource exactly.';
comment on column app.mcp_oauth_authorization_requests.scopes is
  'Requested scopes: context:write alone, or with offline_access. Always includes context:write.';
comment on column app.mcp_oauth_authorization_requests.state is
  'Opaque client state, one to 1024 visible ASCII characters, echoed on the redirect.';
comment on column app.mcp_oauth_authorization_requests.consumed_at is
  'Set when consent issues the grant. A consumed request is never used again.';

create table app.mcp_oauth_grants (
  id uuid not null default pg_catalog.gen_random_uuid(),
  oauth_client_id uuid not null,
  authorization_request_id uuid not null,
  company_id uuid not null,
  connection_id uuid not null,
  redirect_uri text not null,
  code_challenge text not null,
  resource text not null,
  scopes text[] not null,
  code_hash text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  code_expires_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '5 minutes',
  code_consumed_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  constraint mcp_oauth_grants_pkey primary key (id),
  constraint mcp_oauth_grants_request_key unique (authorization_request_id),
  constraint mcp_oauth_grants_code_key unique (code_hash),
  constraint mcp_oauth_grants_client_fkey foreign key (oauth_client_id)
    references app.mcp_oauth_clients (id) on delete restrict,
  constraint mcp_oauth_grants_request_fkey foreign key (authorization_request_id)
    references app.mcp_oauth_authorization_requests (id) on delete restrict,
  constraint mcp_oauth_grants_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint mcp_oauth_grants_code_check check (code_hash ~ '^[a-f0-9]{64}$'),
  constraint mcp_oauth_grants_redirect_check check (pg_catalog.char_length(redirect_uri) between 1 and 2048),
  constraint mcp_oauth_grants_challenge_check check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  constraint mcp_oauth_grants_resource_check check (pg_catalog.char_length(resource) between 1 and 2048),
  constraint mcp_oauth_grants_scopes_check check (
    scopes in ('{context:write}'::text[], '{context:write,offline_access}'::text[])),
  constraint mcp_oauth_grants_code_expiry_check check (code_expires_at = created_at + interval '5 minutes'),
  constraint mcp_oauth_grants_revoke_reason_check check (
    revoke_reason is null or revoke_reason in (
      'client_revocation', 'authorization_code_reuse', 'refresh_token_reuse', 'member_disconnect')),
  constraint mcp_oauth_grants_revoked_check check ((revoked_at is null) = (revoke_reason is null))
);

create index mcp_oauth_grants_company_idx on app.mcp_oauth_grants (company_id);
create index mcp_oauth_grants_connection_idx on app.mcp_oauth_grants (connection_id);
create index mcp_oauth_grants_client_idx on app.mcp_oauth_grants (oauth_client_id);

comment on table app.mcp_oauth_grants is
  'One consent: a client may call the connector for one Company through one connection and one resource. Holds the single-use authorization code hash and the revocation state. Created only by private.issue_mcp_authorization_code and ended only by private.mcp_revoke_grant. Holds no personal data.';
comment on column app.mcp_oauth_grants.connection_id is
  'The client connection this grant acts through. It has no foreign key here because the connections table arrives with the consent step, which adds a composite key on the connection and its Company so a grant can never pair a Company with another Company''s connection.';
comment on column app.mcp_oauth_grants.company_id is
  'The only Company this grant authenticates for. Every exchange, refresh and authentication re-checks that it is still active.';
comment on column app.mcp_oauth_grants.code_hash is
  'SHA-256 hex of the one-time authorization code. The raw code leaves only in the redirect and is never stored.';
comment on column app.mcp_oauth_grants.code_expires_at is
  'Five minutes after the grant was created.';
comment on column app.mcp_oauth_grants.code_consumed_at is
  'Set by the first exchange attempt, successful or not. A second attempt revokes the grant.';
comment on column app.mcp_oauth_grants.revoke_reason is
  'Why the grant ended: client_revocation, authorization_code_reuse, refresh_token_reuse or member_disconnect. Set together with revoked_at.';

create table app.mcp_oauth_tokens (
  id uuid not null default pg_catalog.gen_random_uuid(),
  grant_id uuid not null,
  access_hash text not null,
  refresh_hash text not null,
  issued_at timestamptz not null default pg_catalog.transaction_timestamp(),
  access_expires_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '1 hour',
  refresh_expires_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '60 days',
  rotated_from_id uuid,
  refreshed_at timestamptz,
  constraint mcp_oauth_tokens_pkey primary key (id),
  constraint mcp_oauth_tokens_access_key unique (access_hash),
  constraint mcp_oauth_tokens_refresh_key unique (refresh_hash),
  constraint mcp_oauth_tokens_rotated_from_key unique (rotated_from_id),
  constraint mcp_oauth_tokens_grant_fkey foreign key (grant_id)
    references app.mcp_oauth_grants (id) on delete restrict,
  constraint mcp_oauth_tokens_rotated_from_fkey foreign key (rotated_from_id)
    references app.mcp_oauth_tokens (id) on delete restrict,
  constraint mcp_oauth_tokens_access_check check (access_hash ~ '^[a-f0-9]{64}$'),
  constraint mcp_oauth_tokens_refresh_check check (refresh_hash ~ '^[a-f0-9]{64}$'),
  constraint mcp_oauth_tokens_distinct_check check (access_hash <> refresh_hash),
  constraint mcp_oauth_tokens_access_expiry_check check (access_expires_at = issued_at + interval '1 hour'),
  constraint mcp_oauth_tokens_refresh_expiry_check check (refresh_expires_at = issued_at + interval '60 days')
);

create index mcp_oauth_tokens_grant_idx on app.mcp_oauth_tokens (grant_id);
create unique index mcp_oauth_tokens_initial_key
  on app.mcp_oauth_tokens ((case when rotated_from_id is null then grant_id end));

comment on table app.mcp_oauth_tokens is
  'Access and refresh token pair, stored only as SHA-256 hashes. A refresh keeps the old row and adds a child, so a replayed refresh token is detected. Written only by the exchange and refresh doors. Holds no personal data.';
comment on column app.mcp_oauth_tokens.access_hash is
  'SHA-256 hex of the opaque access token, valid one hour. The raw token is returned once.';
comment on column app.mcp_oauth_tokens.refresh_hash is
  'SHA-256 hex of the opaque refresh token, valid 60 days from issue and used at most once.';
comment on column app.mcp_oauth_tokens.rotated_from_id is
  'The row whose refresh token produced this one. Unique, so a refresh token rotates at most once.';
comment on column app.mcp_oauth_tokens.refreshed_at is
  'Set when this row''s refresh token was exchanged. Presenting it again revokes the whole grant.';
comment on index app.mcp_oauth_tokens_initial_key is
  'A grant has exactly one initial token pair, issued by the code exchange. The key is the grant id on initial rows and null on rotated rows, and nulls never collide.';

do $tables$
declare t text;
begin
  foreach t in array array[
    'mcp_oauth_clients', 'mcp_oauth_authorization_requests', 'mcp_oauth_grants', 'mcp_oauth_tokens'
  ] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

create function private.mcp_revoke_grant(p_grant_id uuid, p_reason text, p_correlation_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $function$
declare
  grant_row app.mcp_oauth_grants%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_grant_id is null or p_reason is null or p_reason not in (
    'client_revocation', 'authorization_code_reuse', 'refresh_token_reuse', 'member_disconnect') then
    return false;
  end if;
  select grant_candidate.* into grant_row from app.mcp_oauth_grants as grant_candidate
  where grant_candidate.id = p_grant_id for update;
  if grant_row.id is null or grant_row.revoked_at is not null then
    return false;
  end if;
  update app.mcp_oauth_grants set revoked_at = now_value, revoke_reason = p_reason
  where id = grant_row.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
  values ('mcp_oauth.grant_revoked', 'mcp_oauth_grant', grant_row.id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object('reason', p_reason, 'companyId', grant_row.company_id), now_value);
  return true;
end
$function$;
comment on function private.mcp_revoke_grant(uuid, text, uuid) is
  'Internal helper, no runtime grant. Locks the grant and, only if it is still live, records the revocation reason and a system audit row holding the reason and the Company id. Idempotent: it returns false for an unknown, already revoked or badly reasoned call. Takes the grant lock first, the same order as the refresh door.';

create function private.issue_mcp_authorization_code(
  p_handle_hash text, p_company_id uuid, p_connection_id uuid, p_code_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  request_row app.mcp_oauth_authorization_requests%rowtype;
  new_grant_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_handle_hash is null or p_handle_hash !~ '^[a-f0-9]{64}$'
    or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
    or p_company_id is null or p_connection_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select request_candidate.* into request_row
  from app.mcp_oauth_authorization_requests as request_candidate
  where request_candidate.handle_hash = p_handle_hash for update;
  if request_row.id is null or request_row.consumed_at is not null
    or request_row.expires_at <= pg_catalog.statement_timestamp()
    or not exists (select 1 from app.companies as company_row
      where company_row.id = p_company_id
        and company_row.status = 'active'::app.company_status
        and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  update app.mcp_oauth_authorization_requests set consumed_at = now_value where id = request_row.id;
  insert into app.mcp_oauth_grants (
    id, oauth_client_id, authorization_request_id, company_id, connection_id, redirect_uri,
    code_challenge, resource, scopes, code_hash, created_at, code_expires_at)
  values (new_grant_id, request_row.oauth_client_id, request_row.id, p_company_id, p_connection_id,
    request_row.redirect_uri, request_row.code_challenge, request_row.resource, request_row.scopes,
    p_code_hash, now_value, now_value + interval '5 minutes');
  return pg_catalog.jsonb_build_object('outcome', 'issued', 'grantId', new_grant_id,
    'redirectUri', request_row.redirect_uri, 'state', request_row.state,
    'codeExpiresAt', now_value + interval '5 minutes');
end
$function$;
comment on function private.issue_mcp_authorization_code(text, uuid, uuid, text) is
  'Internal helper, no runtime grant: the consent step calls it inside its own transaction. Consumes a live authorization request by its handle hash and creates the grant bound to the given Company and connection with a five-minute code. Outcomes: issued, invalid_request, unavailable (missing, consumed, expired or inactive-Company, indistinguishable).';

create function private.register_mcp_oauth_client(
  p_kind text, p_client_id text, p_client_name text, p_redirect_uris jsonb, p_metadata_checksum text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  client_row app.mcp_oauth_clients%rowtype;
begin
  if p_kind is null or p_kind not in ('cimd', 'dynamic')
    or p_metadata_checksum is null or p_metadata_checksum !~ '^[a-f0-9]{64}$'
    or not private.mcp_oauth_redirect_uris_valid(p_redirect_uris)
    or (p_client_name is not null and (p_client_name <> pg_catalog.btrim(p_client_name)
      or pg_catalog.char_length(p_client_name) not between 1 and 100
      or p_client_name ~ '[[:cntrl:]]'))
    or (p_kind = 'dynamic' and p_client_id is not null)
    or (p_kind = 'cimd' and (p_client_id is null
      or pg_catalog.char_length(p_client_id) > 2048
      or p_client_id !~ '^https://[^/?#@[:space:][:cntrl:]]+/[^?#[:space:][:cntrl:]]+$')) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  if p_kind = 'dynamic' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('mcp-client:' || p_metadata_checksum, 0));
    select existing.* into client_row from app.mcp_oauth_clients as existing
    where existing.kind = 'dynamic' and existing.metadata_checksum = p_metadata_checksum;
    if client_row.id is not null then
      if client_row.redirect_uris_json is distinct from p_redirect_uris
        or client_row.client_name is distinct from p_client_name then
        return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
      end if;
    else
      insert into app.mcp_oauth_clients (client_id, kind, client_name, redirect_uris_json, metadata_checksum)
      values (pg_catalog.gen_random_uuid()::text, 'dynamic', p_client_name, p_redirect_uris, p_metadata_checksum)
      returning * into client_row;
    end if;
  else
    insert into app.mcp_oauth_clients (
      client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
    values (p_client_id, 'cimd', p_client_name, p_redirect_uris, p_metadata_checksum,
      pg_catalog.statement_timestamp())
    on conflict (client_id) do update
    set client_name = excluded.client_name,
      redirect_uris_json = excluded.redirect_uris_json,
      metadata_checksum = excluded.metadata_checksum,
      metadata_fetched_at = excluded.metadata_fetched_at,
      updated_at = pg_catalog.transaction_timestamp()
    returning * into client_row;
  end if;

  return pg_catalog.jsonb_build_object('outcome', 'registered', 'clientId', client_row.client_id,
    'kind', client_row.kind, 'clientName', client_row.client_name,
    'redirectUris', client_row.redirect_uris_json, 'issuedAt', client_row.created_at);
end
$function$;
comment on function private.register_mcp_oauth_client(text, text, text, jsonb, text) is
  'Worker door. Stores a public OAuth client after the application fetched and allow-listed its metadata (no provider call runs in this transaction). A dynamic client is deduplicated on its metadata checksum under an advisory lock, so an identical registration returns the same client id. A metadata document client is upserted by its URL and its fetch time refreshed. Outcomes: registered, invalid_request.';

create function private.load_mcp_oauth_client(p_client_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  client_row app.mcp_oauth_clients%rowtype;
begin
  if p_client_id is null or pg_catalog.char_length(p_client_id) > 2048 then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  select client_candidate.* into client_row from app.mcp_oauth_clients as client_candidate
  where client_candidate.client_id = p_client_id;
  if client_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'clientId', client_row.client_id,
    'kind', client_row.kind, 'clientName', client_row.client_name,
    'redirectUris', client_row.redirect_uris_json, 'metadataFetchedAt', client_row.metadata_fetched_at);
end
$function$;
comment on function private.load_mcp_oauth_client(text) is
  'Worker door. Reads one stored OAuth client by its client id, so the authorize route can reuse a fresh metadata document. Outcomes: loaded, not_found.';

create function private.begin_mcp_authorization(
  p_client_id text, p_redirect_uri text, p_code_challenge text, p_resource text,
  p_scopes text[], p_state text, p_handle_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  client_row app.mcp_oauth_clients%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_client_id is null or pg_catalog.char_length(p_client_id) > 2048
    or p_redirect_uri is null or pg_catalog.char_length(p_redirect_uri) not between 1 and 2048
    or p_code_challenge is null or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
    or p_resource is null or pg_catalog.char_length(p_resource) not between 1 and 2048
    or p_scopes is null
    or p_scopes not in ('{context:write}'::text[], '{context:write,offline_access}'::text[])
    or p_state is null or p_state !~ '^[ -~]+$' or pg_catalog.char_length(p_state) > 1024
    or p_handle_hash is null or p_handle_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select client_candidate.* into client_row from app.mcp_oauth_clients as client_candidate
  where client_candidate.client_id = p_client_id;
  if client_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'unknown_client');
  end if;
  if not exists (
    select 1 from pg_catalog.jsonb_array_elements_text(client_row.redirect_uris_json) as registered(uri)
    where private.mcp_oauth_redirect_key(registered.uri) = private.mcp_oauth_redirect_key(p_redirect_uri)) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  insert into app.mcp_oauth_authorization_requests (
    oauth_client_id, redirect_uri, code_challenge, resource, scopes, state,
    handle_hash, created_at, expires_at)
  values (client_row.id, p_redirect_uri, p_code_challenge, p_resource, p_scopes, p_state,
    p_handle_hash, now_value, now_value + interval '10 minutes');
  return pg_catalog.jsonb_build_object('outcome', 'accepted',
    'expiresAt', now_value + interval '10 minutes');
end
$function$;
comment on function private.begin_mcp_authorization(text, text, text, text, text[], text, text) is
  'Worker door. Stores a validated authorize request under the hash of its handle for ten minutes. Re-checks that the redirect URI matches one the client registered (a loopback URI on any port), as defence in depth behind the application. Outcomes: accepted, invalid_request, unknown_client.';

create function private.exchange_mcp_authorization_code(
  p_code_hash text, p_client_id text, p_redirect_uri text, p_code_challenge text,
  p_resource text, p_access_hash text, p_refresh_hash text, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  client_row app.mcp_oauth_clients%rowtype;
  grant_row app.mcp_oauth_grants%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
    or p_access_hash is null or p_access_hash !~ '^[a-f0-9]{64}$'
    or p_refresh_hash is null or p_refresh_hash !~ '^[a-f0-9]{64}$'
    or p_access_hash = p_refresh_hash
    or p_client_id is null or pg_catalog.char_length(p_client_id) not between 1 and 2048
    or p_redirect_uri is null or pg_catalog.char_length(p_redirect_uri) not between 1 and 2048
    or p_code_challenge is null or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
    or p_resource is null or pg_catalog.char_length(p_resource) not between 1 and 2048
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select client_candidate.* into client_row from app.mcp_oauth_clients as client_candidate
  where client_candidate.client_id = p_client_id;
  if client_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_client');
  end if;
  select grant_candidate.* into grant_row from app.mcp_oauth_grants as grant_candidate
  where grant_candidate.code_hash = p_code_hash for update;
  if grant_row.id is null or grant_row.revoked_at is not null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  if grant_row.code_consumed_at is not null then
    perform private.mcp_revoke_grant(grant_row.id, 'authorization_code_reuse', p_correlation_id);
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  if grant_row.code_expires_at <= pg_catalog.statement_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  if grant_row.oauth_client_id <> client_row.id
    or grant_row.redirect_uri <> p_redirect_uri
    or grant_row.code_challenge <> p_code_challenge
    or grant_row.resource <> p_resource
    or not exists (select 1 from app.companies as company_row
      where company_row.id = grant_row.company_id
        and company_row.status = 'active'::app.company_status
        and company_row.archived_at is null) then
    update app.mcp_oauth_grants set code_consumed_at = now_value where id = grant_row.id;
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  update app.mcp_oauth_grants set code_consumed_at = now_value where id = grant_row.id;
  insert into app.mcp_oauth_tokens (
    grant_id, access_hash, refresh_hash, issued_at, access_expires_at, refresh_expires_at)
  values (grant_row.id, p_access_hash, p_refresh_hash, now_value,
    now_value + interval '1 hour', now_value + interval '60 days');
  return pg_catalog.jsonb_build_object('outcome', 'issued',
    'scope', pg_catalog.array_to_string(grant_row.scopes, ' '),
    'accessExpiresAt', now_value + interval '1 hour',
    'refreshExpiresAt', now_value + interval '60 days');
end
$function$;
comment on function private.exchange_mcp_authorization_code(text, text, text, text, text, text, text, uuid) is
  'Worker door. Exchanges a single-use authorization code under a row lock on its grant, so of two concurrent exchanges exactly one issues tokens. A second use of a consumed code revokes the grant (authorization_code_reuse). Any client, redirect URI, PKCE challenge, resource or inactive-Company mismatch burns the code. The challenge is the S256 of the presented verifier, computed by the caller. Outcomes: issued, invalid_request, invalid_client, invalid_grant.';

create function private.refresh_mcp_token(
  p_refresh_hash text, p_client_id text, p_resource text, p_scopes text[],
  p_access_hash text, p_new_refresh_hash text, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  client_row app.mcp_oauth_clients%rowtype;
  grant_row app.mcp_oauth_grants%rowtype;
  token_row app.mcp_oauth_tokens%rowtype;
  token_grant_id uuid;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_refresh_hash is null or p_refresh_hash !~ '^[a-f0-9]{64}$'
    or p_access_hash is null or p_access_hash !~ '^[a-f0-9]{64}$'
    or p_new_refresh_hash is null or p_new_refresh_hash !~ '^[a-f0-9]{64}$'
    or p_access_hash = p_new_refresh_hash
    or p_client_id is null or pg_catalog.char_length(p_client_id) not between 1 and 2048
    or (p_resource is not null and pg_catalog.char_length(p_resource) not between 1 and 2048)
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select client_candidate.* into client_row from app.mcp_oauth_clients as client_candidate
  where client_candidate.client_id = p_client_id;
  if client_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_client');
  end if;
  select token_candidate.grant_id into token_grant_id from app.mcp_oauth_tokens as token_candidate
  where token_candidate.refresh_hash = p_refresh_hash;
  if token_grant_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  select grant_candidate.* into grant_row from app.mcp_oauth_grants as grant_candidate
  where grant_candidate.id = token_grant_id for update;
  select token_candidate.* into token_row from app.mcp_oauth_tokens as token_candidate
  where token_candidate.refresh_hash = p_refresh_hash for update;
  if grant_row.id is null or token_row.id is null or grant_row.revoked_at is not null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  if token_row.refreshed_at is not null then
    perform private.mcp_revoke_grant(grant_row.id, 'refresh_token_reuse', p_correlation_id);
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  if token_row.refresh_expires_at <= pg_catalog.statement_timestamp()
    or grant_row.oauth_client_id <> client_row.id
    or (p_resource is not null and grant_row.resource <> p_resource)
    or not exists (select 1 from app.companies as company_row
      where company_row.id = grant_row.company_id
        and company_row.status = 'active'::app.company_status
        and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_grant');
  end if;
  if p_scopes is not null and not (p_scopes <@ grant_row.scopes) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_scope');
  end if;
  update app.mcp_oauth_tokens set refreshed_at = now_value where id = token_row.id;
  insert into app.mcp_oauth_tokens (
    grant_id, access_hash, refresh_hash, issued_at, access_expires_at, refresh_expires_at, rotated_from_id)
  values (grant_row.id, p_access_hash, p_new_refresh_hash, now_value,
    now_value + interval '1 hour', now_value + interval '60 days', token_row.id);
  return pg_catalog.jsonb_build_object('outcome', 'issued',
    'scope', pg_catalog.array_to_string(grant_row.scopes, ' '),
    'accessExpiresAt', now_value + interval '1 hour',
    'refreshExpiresAt', now_value + interval '60 days');
end
$function$;
comment on function private.refresh_mcp_token(text, text, text, text[], text, text, uuid) is
  'Worker door. Rotates a refresh token: locks the grant, then the token (the same order as revocation), marks the old pair refreshed and issues a child pair. The old access token stays valid until its own expiry. Presenting an already rotated refresh token revokes the whole grant (refresh_token_reuse). A requested scope the grant does not hold is refused with no state change. Outcomes: issued, invalid_request, invalid_client, invalid_grant, invalid_scope.';

create function private.revoke_mcp_grant(p_token_hash text, p_client_id text, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  found_grant_id uuid;
  found_client_id uuid;
  presenting_client_id uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or (p_client_id is not null and pg_catalog.char_length(p_client_id) not between 1 and 2048)
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select grant_row.id, grant_row.oauth_client_id into found_grant_id, found_client_id
  from app.mcp_oauth_tokens as token_row
  join app.mcp_oauth_grants as grant_row on grant_row.id = token_row.grant_id
  where token_row.access_hash = p_token_hash or token_row.refresh_hash = p_token_hash
  limit 1;
  if found_grant_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'ignored');
  end if;
  if p_client_id is not null then
    select client_row.id into presenting_client_id from app.mcp_oauth_clients as client_row
    where client_row.client_id = p_client_id;
    if presenting_client_id is distinct from found_client_id then
      return pg_catalog.jsonb_build_object('outcome', 'ignored');
    end if;
  end if;
  perform private.mcp_revoke_grant(found_grant_id, 'client_revocation', p_correlation_id);
  return pg_catalog.jsonb_build_object('outcome', 'revoked');
end
$function$;
comment on function private.revoke_mcp_grant(text, text, uuid) is
  'Worker door for RFC 7009. Either token of a grant revokes the whole grant. An unknown token, or a token of another client when a client id is given, changes nothing and returns ignored, so the response never says whether a token exists. Revoking a grant already revoked is recorded once. Outcomes: revoked, ignored, invalid_request.';

create function private.authenticate_mcp_token(p_access_hash text, p_resource text)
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
  'Worker door for the connector endpoint. Resolves an access token hash to its grant''s own connection and Company only while the token is unexpired, the grant is live, the resource equals the grant''s resource exactly and the Company is active. Every other case is the same unauthenticated answer. Outcomes: authenticated, unauthenticated.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.mcp_oauth_redirect_uris_valid(jsonb)',
    'private.mcp_oauth_redirect_key(text)',
    'private.mcp_revoke_grant(uuid,text,uuid)',
    'private.issue_mcp_authorization_code(text,uuid,uuid,text)',
    'private.register_mcp_oauth_client(text,text,text,jsonb,text)',
    'private.load_mcp_oauth_client(text)',
    'private.begin_mcp_authorization(text,text,text,text,text[],text,text)',
    'private.exchange_mcp_authorization_code(text,text,text,text,text,text,text,uuid)',
    'private.refresh_mcp_token(text,text,text,text[],text,text,uuid)',
    'private.revoke_mcp_grant(text,text,uuid)',
    'private.authenticate_mcp_token(text,text)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.register_mcp_oauth_client(text, text, text, jsonb, text),
  private.load_mcp_oauth_client(text),
  private.begin_mcp_authorization(text, text, text, text, text[], text, text),
  private.exchange_mcp_authorization_code(text, text, text, text, text, text, text, uuid),
  private.refresh_mcp_token(text, text, text, text[], text, text, uuid),
  private.revoke_mcp_grant(text, text, uuid),
  private.authenticate_mcp_token(text, text)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regtype('app.company_status') is null
    or pg_catalog.to_regtype('app.actor_kind') is null then
    raise exception 'mcp oauth prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129053752', '20261127081500', null);

reset search_path;
reset role;

commit;
