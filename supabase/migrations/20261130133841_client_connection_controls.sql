begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.client_connections') is null
    or pg_catalog.to_regclass('app.client_connection_source_grants') is null
    or pg_catalog.to_regclass('app.client_connection_calls') is null
    or pg_catalog.to_regclass('app.client_connect_invitations') is null
    or pg_catalog.to_regclass('app.mcp_oauth_grants') is null
    or pg_catalog.to_regclass('app.mcp_oauth_tokens') is null
    or pg_catalog.to_regprocedure('private.mcp_revoke_grant(uuid,text,uuid)') is null then
    raise exception 'client connection control prerequisites are missing';
  end if;
end
$prerequisites$;

alter table app.client_connections
  add column ended_by_member_id uuid,
  add column disconnect_reason text;

alter table app.client_connections
  add constraint client_connections_ended_by_member_fkey foreign key (ended_by_member_id)
    references app.members (id) on delete restrict,
  add constraint client_connections_disconnect_reason_check check (
    disconnect_reason is null or disconnect_reason in (
      'client_request', 'person_left', 'wrong_person', 'security_concern',
      'engagement_ended', 'other')),
  add constraint client_connections_member_end check (
    (end_reason is not distinct from 'member_disconnect') = (ended_by_member_id is not null)),
  add constraint client_connections_member_end_reason check (
    (ended_by_member_id is null) = (disconnect_reason is null));

create index client_connections_ended_by_member_idx
  on app.client_connections (ended_by_member_id) where ended_by_member_id is not null;

comment on column app.client_connections.ended_by_member_id is
  'The Member who disconnected the connection. Set together with disconnect_reason and only when end_reason is member_disconnect; null for every other ending.';
comment on column app.client_connections.disconnect_reason is
  'Why the Member disconnected: client_request, person_left, wrong_person, security_concern, engagement_ended or other. A closed code, never free text, so no personal data reaches an audit row. Set together with ended_by_member_id.';
comment on column app.client_connections.end_reason is
  'Why the connection ended. Set together with ended_at: member_disconnect, client_revocation, authorization_code_reuse, refresh_token_reuse or refresh_token_expired. Every grant revocation writes its own reason here; an expiry that nothing recorded is derived when the connection is read.';

create or replace function private.mcp_revoke_grant(p_grant_id uuid, p_reason text, p_correlation_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $function$
declare
  grant_row app.mcp_oauth_grants%rowtype;
  sibling record;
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
  if p_reason = 'member_disconnect' and exists (
    select 1 from app.client_connections as connection_row
    where connection_row.id = grant_row.connection_id
      and connection_row.company_id = grant_row.company_id
      and connection_row.status = 'active') then
    raise exception 'member disconnect must end the connection before it revokes the grant'
      using errcode = 'P0001';
  end if;
  update app.mcp_oauth_grants set revoked_at = now_value, revoke_reason = p_reason
  where id = grant_row.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
  values ('mcp_oauth.grant_revoked', 'mcp_oauth_grant', grant_row.id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object('reason', p_reason, 'companyId', grant_row.company_id), now_value);

  -- A grant that never issued a token pair is a code that was refused or burnt, and its client may
  -- still resume the same connection from a new sign-in. Only a grant that issued tokens ends it.
  if p_reason <> 'member_disconnect' and exists (
    select 1 from app.mcp_oauth_tokens as token_row where token_row.grant_id = grant_row.id) then
    for sibling in
      select other_grant.id from app.mcp_oauth_grants as other_grant
      where other_grant.connection_id = grant_row.connection_id
        and other_grant.company_id = grant_row.company_id
        and other_grant.id <> grant_row.id and other_grant.revoked_at is null
      order by other_grant.id for update
    loop
      update app.mcp_oauth_grants set revoked_at = now_value, revoke_reason = p_reason
      where id = sibling.id;
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
      values ('mcp_oauth.grant_revoked', 'mcp_oauth_grant', sibling.id,
        'system'::app.actor_kind, p_correlation_id,
        pg_catalog.jsonb_build_object('reason', p_reason, 'companyId', grant_row.company_id), now_value);
    end loop;
    update app.client_connections
    set status = 'inactive', ended_at = now_value, end_reason = p_reason,
      lock_version = lock_version + 1
    where id = grant_row.connection_id and company_id = grant_row.company_id
      and status = 'active';
  end if;
  return true;
end
$function$;
comment on function private.mcp_revoke_grant(uuid, text, uuid) is
  'Internal helper, no runtime grant. Locks the grant and, only if it is still live, records the revocation reason and a system audit row holding the reason and the Company id. When the grant ever issued a token pair it also revokes every other live grant of the connection with the same reason, and ends the connection with that reason, so a revoked session never leaves an active connection behind. A grant that never issued tokens is revoked alone and its connection stays active, so the client can resume from a new sign-in. Idempotent: it returns false for an unknown, already revoked or badly reasoned call. Lock order is the grant, then its siblings by id, then the connection, in every caller. member_disconnect revokes only the grant and is refused with an exception while the connection is still active, because the disconnect door ends the connection and revokes every live grant itself.';

create function private.load_company_client_connections(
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
        'openRequest', false,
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
  'Active-Member door. Returns one Company''s client connections, newest first and at most 200, and its live client connect links (pending or opened, unexpired), newest first and at most 200. A connection carries the person, title, email, assistant, stored status, the dates, the rolling seven-day call count of every recorded call, the six source grants and the two expiry facts the domain needs to derive an expired connection (the unrevoked leaf refresh token expiry and the unexchanged code expiry); health itself is derived by the caller, never stored. Never returns a hash, a grant id or a token row. Writes nothing. Outcomes: loaded, actor_forbidden, invalid_request, not_found (unknown, inactive or archived Company). Web only.';

create function private.disconnect_client_connection(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_connection_id uuid,
  p_reason text, p_expected_lock_version bigint, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  connection_row app.client_connections%rowtype;
  open_grant record;
  revoked_count integer := 0;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_connection_id is null or p_correlation_id is null
    or p_reason is null or p_reason not in (
      'client_request', 'person_left', 'wrong_person', 'security_concern',
      'engagement_ended', 'other')
    or p_expected_lock_version is null or p_expected_lock_version < 0 then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  -- Grants first, then the connection: the token doors lock in that order too.
  perform 1 from app.mcp_oauth_grants as lock_grant
  where lock_grant.connection_id = p_connection_id and lock_grant.company_id = p_company_id
  order by lock_grant.id for update;
  select connection_candidate.* into connection_row
  from app.client_connections as connection_candidate
  where connection_candidate.id = p_connection_id and connection_candidate.company_id = p_company_id
  for update;
  if connection_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if connection_row.status = 'inactive' then
    return pg_catalog.jsonb_build_object('outcome', 'already_inactive',
      'endReason', connection_row.end_reason, 'endedAt', connection_row.ended_at);
  end if;
  if connection_row.lock_version <> p_expected_lock_version then
    return pg_catalog.jsonb_build_object('outcome', 'stale',
      'lockVersion', connection_row.lock_version);
  end if;

  update app.client_connections
  set status = 'inactive', ended_at = now_value, end_reason = 'member_disconnect',
    ended_by_member_id = p_actor_member_id, disconnect_reason = p_reason,
    lock_version = lock_version + 1
  where id = connection_row.id;

  for open_grant in
    select grant_row.id from app.mcp_oauth_grants as grant_row
    where grant_row.connection_id = connection_row.id
      and grant_row.company_id = connection_row.company_id
      and grant_row.revoked_at is null
    order by grant_row.id
  loop
    if private.mcp_revoke_grant(open_grant.id, 'member_disconnect', p_correlation_id) then
      revoked_count := revoked_count + 1;
    end if;
  end loop;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json, occurred_at)
  values ('client_connection.disconnected', 'client_connection', connection_row.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', p_company_id, 'reason', p_reason,
      'revokedGrantCount', revoked_count, 'lockVersion', connection_row.lock_version + 1),
    now_value);

  return pg_catalog.jsonb_build_object('outcome', 'disconnected',
    'connectionId', connection_row.id, 'endedAt', now_value,
    'lockVersion', connection_row.lock_version + 1);
end
$function$;
comment on function private.disconnect_client_connection(uuid, uuid, uuid, uuid, text, bigint, uuid) is
  'Active-Member door. Ends one connection of the given active Company for a closed reason code: locks the connection''s grants and then the connection, compares the expected lock version, marks the connection inactive with the Member and the reason, revokes every live grant through private.mcp_revoke_grant so the next token check fails, and writes a member audit row holding only the Company id, the reason code and counts. Calls, pulled items and Brains are never touched. A connection that already ended is already_inactive and nothing is written. A connection that only reads as expired may still be disconnected. Outcomes: disconnected, actor_forbidden, invalid_request, not_found (including another Company''s connection), already_inactive, stale (with the current lockVersion). Web only.';

create function private.narrow_client_connection_sources(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_connection_id uuid,
  p_source_groups text[], p_expected_lock_version bigint, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  all_source_groups constant text[] :=
    array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents'];
  connection_row app.client_connections%rowtype;
  not_granted text[];
  removed text[];
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_connection_id is null or p_correlation_id is null
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_source_groups is null
    or pg_catalog.cardinality(p_source_groups) not between 1 and 6
    or exists (select 1 from pg_catalog.unnest(p_source_groups) as chosen(source_group)
      where chosen.source_group is null or chosen.source_group <> all (all_source_groups))
    or (select pg_catalog.count(distinct chosen.source_group)
      from pg_catalog.unnest(p_source_groups) as chosen(source_group))
      <> pg_catalog.cardinality(p_source_groups) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select connection_candidate.* into connection_row
  from app.client_connections as connection_candidate
  where connection_candidate.id = p_connection_id and connection_candidate.company_id = p_company_id
  for update;
  if connection_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if connection_row.status = 'inactive' then
    return pg_catalog.jsonb_build_object('outcome', 'inactive');
  end if;
  if connection_row.lock_version <> p_expected_lock_version then
    return pg_catalog.jsonb_build_object('outcome', 'stale',
      'lockVersion', connection_row.lock_version);
  end if;

  perform 1 from app.client_connection_source_grants as lock_source
  where lock_source.connection_id = connection_row.id
  order by lock_source.source_group for update;

  select pg_catalog.array_agg(requested.source_group order by requested.source_group collate pg_catalog."C")
  into not_granted
  from pg_catalog.unnest(p_source_groups) as requested(source_group)
  where not exists (
    select 1 from app.client_connection_source_grants as source_row
    where source_row.connection_id = connection_row.id
      and source_row.source_group = requested.source_group
      and source_row.granted);
  if not_granted is not null then
    return pg_catalog.jsonb_build_object('outcome', 'cannot_widen',
      'sourceGroups', pg_catalog.to_jsonb(not_granted));
  end if;

  select pg_catalog.array_agg(source_row.source_group order by source_row.source_group collate pg_catalog."C")
  into removed
  from app.client_connection_source_grants as source_row
  where source_row.connection_id = connection_row.id
    and source_row.granted
    and source_row.source_group <> all (p_source_groups);
  if removed is null then
    return pg_catalog.jsonb_build_object('outcome', 'unchanged',
      'lockVersion', connection_row.lock_version);
  end if;

  update app.client_connection_source_grants
  set granted = false, changed_at = now_value, changed_by_kind = 'member',
    changed_by_member_id = p_actor_member_id
  where connection_id = connection_row.id and source_group = any (removed);
  update app.client_connections set lock_version = lock_version + 1
  where id = connection_row.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json, occurred_at)
  values ('client_connection.sources_narrowed', 'client_connection', connection_row.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', p_company_id,
      'removedSourceGroups', pg_catalog.to_jsonb(removed),
      'allowedSourceGroups', (select pg_catalog.to_jsonb(pg_catalog.array_agg(
        chosen.source_group order by chosen.source_group collate pg_catalog."C"))
        from pg_catalog.unnest(p_source_groups) as chosen(source_group)),
      'lockVersion', connection_row.lock_version + 1),
    now_value);

  return pg_catalog.jsonb_build_object('outcome', 'narrowed',
    'allowedSourceGroups', (select pg_catalog.to_jsonb(pg_catalog.array_agg(
      chosen.source_group order by chosen.source_group collate pg_catalog."C"))
      from pg_catalog.unnest(p_source_groups) as chosen(source_group)),
    'lockVersion', connection_row.lock_version + 1);
end
$function$;
comment on function private.narrow_client_connection_sources(uuid, uuid, uuid, uuid, text[], bigint, uuid) is
  'Active-Member door. Takes the full set of source groups to keep (one to six, known, no repeats) for one active connection of the given active Company and unticks the rest. A Member can only remove: a requested group the client did not allow is cannot_widen (listing those groups) and nothing is written, and the same set as today is unchanged. Compares the expected lock version, marks each removed group not granted by the Member, bumps the connection''s lock version and writes a member audit row holding the Company id and group names. Outcomes: narrowed, unchanged, cannot_widen, actor_forbidden, invalid_request, not_found, inactive, stale (with the current lockVersion). Web only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.mcp_revoke_grant(uuid,text,uuid)',
    'private.load_company_client_connections(uuid,uuid,uuid)',
    'private.disconnect_client_connection(uuid,uuid,uuid,uuid,text,bigint,uuid)',
    'private.narrow_client_connection_sources(uuid,uuid,uuid,uuid,text[],bigint,uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.load_company_client_connections(uuid, uuid, uuid),
  private.disconnect_client_connection(uuid, uuid, uuid, uuid, text, bigint, uuid),
  private.narrow_client_connection_sources(uuid, uuid, uuid, uuid, text[], bigint, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_company_client_connections(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.disconnect_client_connection(uuid,uuid,uuid,uuid,text,bigint,uuid)') is null
    or pg_catalog.to_regprocedure('private.narrow_client_connection_sources(uuid,uuid,uuid,uuid,text[],bigint,uuid)') is null
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.client_connections'::pg_catalog.regclass
        and attribute_row.attname in ('ended_by_member_id', 'disconnect_reason')
        and not attribute_row.attisdropped) <> 2 then
    raise exception 'client connection control objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133841', '20261130074140', null);

reset search_path;
reset role;

commit;
