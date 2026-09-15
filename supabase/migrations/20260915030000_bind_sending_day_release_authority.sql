begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- The legacy loader remains default-deny. Only workflow composition supplies
-- the credential digest; neither an event nor a UI command selects authority.
-- Load the candidate first to retain its existing campaign/connection locks,
-- then read the exact connection's current independently recorded evidence.
-- Pause is always available without positive-send proof. Day reopening obtains
-- a fresh owned Pause; expiry/Completed alone never becomes inactive evidence.
create function private.load_authorized_sending_day_control_candidate(
  p_provider_campaign_id uuid,
  p_trigger_id uuid,
  p_caller text,
  p_correlation_id uuid,
  p_candidate_request_id uuid,
  p_provider_credential_sha256 text,
  p_now timestamptz default null
)
-- Compose as the worker: the authority reader intentionally does not grant
-- EXECUTE to the migrator. Each nested protected reader owns its table access.
returns jsonb language plpgsql volatile security invoker set search_path = '' as $function$
declare
  candidate jsonb;
  authority jsonb;
begin
  candidate := private.load_sending_day_control_candidate(
    p_provider_campaign_id,p_trigger_id,p_caller,p_correlation_id,
    p_candidate_request_id,p_now);
  if candidate->>'outcome' is distinct from 'candidate'
    or candidate->>'operation'='pause' then
    return candidate;
  end if;
  authority := private.current_sending_release_authority(
    (candidate->>'providerConnectionId')::uuid,p_provider_credential_sha256);
  return pg_catalog.jsonb_set(candidate,'{safety,verifiedCapabilities}',
    case when authority->>'outcome'='authorized'
      then authority->'verifiedCapabilities' else '[]'::jsonb end);
end
$function$;

revoke all privileges on function
  private.load_authorized_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,text,timestamptz)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function
  private.load_authorized_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,text,timestamptz)
to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915030000','20260908022000',null);

reset search_path;
reset role;
commit;
