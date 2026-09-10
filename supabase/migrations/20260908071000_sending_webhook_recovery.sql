begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- SND-15 forward correction after Publish PS27/070000. The worker needs the
-- connection's non-secret route id to derive the one exact callback URL. A
-- completed operator task is the durable transition that alone authorizes a
-- disabled webhook resume; observation of `disabled` never does.
create function private.list_sending_webhook_recovery_candidates(
  p_limit integer)
returns table (
  provider_connection_id uuid,
  public_id uuid,
  resume_transition_id uuid)
language plpgsql stable security definer set search_path = '' as $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Sending webhook recovery limit is invalid.';
  end if;
  return query
  select connection.id, connection.public_id,
    (select task.id
     from app.operator_tasks as task
     where task.status = 'completed'
       and task.dedupe_key =
         'sending_webhook:resume_required:' || connection.id::text
       and task.id::text is distinct from
         connection.config_json #>> '{webhook,lastResumeTaskId}'
     order by task.completed_at desc nulls last, task.created_at desc, task.id desc
     limit 1)
  from app.provider_connections as connection
  where connection.provider = 'instantly'
    and connection.scope_type = 'global'
    and connection.scope_key = 'global'
    and connection.revoked_at is null
  order by connection.created_at, connection.id
  limit p_limit;
end
$function$;

-- This is the deliberately narrow operator door used after a human has
-- confirmed that the disabled subscription may be resumed. It changes only
-- the exact open task; the worker still owns provider mutation and consumption
-- of the completed transition. Keeping this worker-only also avoids exposing a
-- general operator-task mutation surface to the web role.
create function private.authorize_sending_webhook_resume(
  p_provider_connection_id uuid,
  p_operator_task_id uuid,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  updated_count integer;
begin
  if p_provider_connection_id is null or p_operator_task_id is null
    or p_now is null then
    raise exception using errcode = '22023',
      message = 'Sending webhook resume authorization input is invalid.';
  end if;

  update app.operator_tasks as task
  set status = 'completed', completed_at = p_now
  where task.id = p_operator_task_id
    and task.type = 'provider_failure'
    and task.status = 'open'
    and task.dedupe_key =
      'sending_webhook:resume_required:' || p_provider_connection_id::text
    and exists (
      select 1 from app.provider_connections as connection
      where connection.id = p_provider_connection_id
        and connection.provider = 'instantly'
        and connection.scope_type = 'global'
        and connection.scope_key = 'global'
        and connection.revoked_at is null
        and connection.config_json #>> '{webhook,lifecycle}' = 'disabled');
  get diagnostics updated_count = row_count;

  if updated_count = 1 then
    insert into app.audit_events(
      action, resource_type, resource_id, actor_kind, correlation_id,
      before_json, after_json, occurred_at)
    values(
      'sending.webhook_resume_authorized', 'operator_task', p_operator_task_id,
      'system'::app.actor_kind, p_operator_task_id,
      pg_catalog.jsonb_build_object('status','open'),
      pg_catalog.jsonb_build_object(
        'status','completed',
        'providerConnectionId',p_provider_connection_id),
      p_now);
  end if;

  return query select case when updated_count = 1
    then 'completed' else 'conflict' end;
end
$function$;

create function private.complete_sending_webhook_resume(
  p_provider_connection_id uuid,
  p_resume_transition_id uuid,
  p_expected_provider_webhook_id text,
  p_expected_target_url text,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  updated_count integer;
begin
  if p_provider_connection_id is null or p_resume_transition_id is null
    or p_expected_provider_webhook_id is null
    or pg_catalog.btrim(p_expected_provider_webhook_id) = ''
    or pg_catalog.length(p_expected_provider_webhook_id) > 200
    or p_expected_target_url is null
    or pg_catalog.length(p_expected_target_url) > 2048
    or p_expected_target_url !~ '^https://[^[:space:]]+$'
    or p_now is null then
    raise exception using errcode = '22023',
      message = 'Sending webhook resume completion input is invalid.';
  end if;

  update app.provider_connections as connection
  set config_json = pg_catalog.jsonb_set(
        pg_catalog.jsonb_set(connection.config_json, '{webhook,lifecycle}',
          '"active"'::jsonb, false),
        '{webhook,lastResumeTaskId}',
        pg_catalog.to_jsonb(p_resume_transition_id::text), true),
      updated_at = p_now
  where connection.id = p_provider_connection_id
    and connection.provider = 'instantly'
    and connection.revoked_at is null
    and connection.config_json #>> '{webhook,id}' = p_expected_provider_webhook_id
    and connection.config_json #>> '{webhook,url}' = p_expected_target_url
    and connection.config_json #>> '{webhook,eventType}' = 'all_events'
    and connection.config_json #>> '{webhook,schemaVersion}' = '1'
    and connection.config_json #>> '{webhook,lifecycle}' in ('active','disabled')
    and exists (
      select 1 from app.operator_tasks as task
      where task.id = p_resume_transition_id
        and task.status = 'completed'
        and task.dedupe_key =
          'sending_webhook:resume_required:' || connection.id::text)
    and p_resume_transition_id::text is distinct from
      connection.config_json #>> '{webhook,lastResumeTaskId}';
  get diagnostics updated_count = row_count;
  return query select case when updated_count = 1
    then 'completed' else 'conflict' end;
end
$function$;

revoke all privileges on function
  private.list_sending_webhook_recovery_candidates(integer),
  private.authorize_sending_webhook_resume(uuid,uuid,timestamptz),
  private.complete_sending_webhook_resume(uuid,uuid,text,text,timestamptz)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.list_sending_webhook_recovery_candidates(integer),
  private.authorize_sending_webhook_resume(uuid,uuid,timestamptz),
  private.complete_sending_webhook_resume(uuid,uuid,text,text,timestamptz)
to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908071000','20260908070000',null);

reset search_path;
reset role;
commit;
