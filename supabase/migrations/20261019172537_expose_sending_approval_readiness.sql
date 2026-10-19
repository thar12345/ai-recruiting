begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Keep the existing projection intact for a rolling web deployment. This read
-- reports recorded approval only; the worker still verifies its own credential,
-- selected policy, exact scope and effect fences immediately before dispatch.
create function private.load_campaign_sending_state_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  result_value jsonb;
  campaign_value app.campaigns%rowtype;
  approval_recorded boolean := false;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  result_value := private.load_campaign_sending_state(
    p_actor_member_id, p_actor_auth_user_id, p_role_id);
  if result_value ->> 'outcome' is distinct from 'loaded' then
    return result_value;
  end if;
  select campaign.* into campaign_value
  from app.campaigns campaign where campaign.role_id = p_role_id;
  if campaign_value.id is not null then
    select exists (
      select 1
      from app.provider_connections connection
      join lateral (
        select authorization_row.*
        from app.sending_release_authorizations authorization_row
        where authorization_row.provider_connection_id = connection.id
        order by authorization_row.generation desc limit 1
      ) authorization_row on true
      join app.sending_release_capability_evidence evidence
        on evidence.id = authorization_row.capability_evidence_id
      where connection.provider = 'instantly'
        and connection.scope_type = 'global' and connection.scope_key = 'global'
        and (
          not exists (select 1 from app.provider_campaigns provider
            where provider.campaign_id = campaign_value.id and provider.retired_at is null)
          or exists (select 1 from app.provider_campaigns provider
            where provider.campaign_id = campaign_value.id and provider.retired_at is null
              and provider.provider_connection_id = connection.id)
        )
        and authorization_row.valid_from <= now_value and authorization_row.valid_until > now_value
        and evidence.observed_at <= now_value and evidence.valid_until > now_value
        and evidence.provider_connection_id = connection.id
        and evidence.provider_workspace_key = authorization_row.provider_workspace_key
        and connection.company_id is null
        and connection.status = 'connected' and connection.revoked_at is null
        and connection.last_error_code is null
        and connection.last_health_check_at between now_value - interval '30 minutes'
          and now_value + interval '1 minute'
        and connection.config_json ->> 'workspace_id' = authorization_row.provider_workspace_key
        and not exists (select 1 from app.sending_release_authorization_revocations revocation
          where revocation.authorization_id = authorization_row.id and revocation.revoked_at <= now_value)
    ) or exists (
      select 1 from app.scoped_sending_grants grant_row
      join app.provider_connections connection on connection.id = grant_row.provider_connection_id
      left join app.scoped_sending_calendar_amendments calendar
        on calendar.grant_id = grant_row.id
      where grant_row.campaign_id = campaign_value.id
        and grant_row.source_version_id = campaign_value.current_version_id
        and coalesce(calendar.valid_from,grant_row.valid_from) <= now_value
        and coalesce(calendar.valid_until,grant_row.valid_until) > now_value
        and connection.status = 'connected' and connection.revoked_at is null
        and connection.last_error_code is null
        and connection.last_health_check_at between now_value - interval '30 minutes'
          and now_value + interval '1 minute'
        and connection.config_json ->> 'workspace_id' = grant_row.provider_workspace_key
        and not exists (select 1 from app.scoped_sending_grant_revocations revocation
          where revocation.grant_id = grant_row.id and revocation.revoked_at <= now_value)
    ) into approval_recorded;
  end if;
  return result_value || pg_catalog.jsonb_build_object(
    'sendingApprovalRecorded', approval_recorded);
end
$function$;

comment on function private.load_campaign_sending_state_v2(uuid,uuid,uuid) is
  'Active-Member-scoped sending progress with current recorded approval presence. Does not grant authority or replace credential-bound worker admission.';

revoke all on function private.load_campaign_sending_state_v2(uuid,uuid,uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
    provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.load_campaign_sending_state_v2(uuid,uuid,uuid)
  to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_campaign_sending_state(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.current_sending_release_authority(uuid,text)') is null then
    raise exception 'sending approval read prerequisites missing';
  end if;
end
$check$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261019172537','20261019032012',null);

reset search_path;
reset role;
commit;
