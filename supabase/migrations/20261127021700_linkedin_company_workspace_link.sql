begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

-- Before this, nothing outside test fixtures could write app.linkedin_company_workspaces,
-- so no Company could create a hiring-manager connection invitation.
create function private.link_linkedin_company_workspace(p_company_id uuid,p_workspace_id text,p_actor_member_id uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  existing app.linkedin_company_workspaces%rowtype;
  connection_id uuid:=pg_catalog.gen_random_uuid();
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_company_id is null or p_workspace_id is null or p_actor_member_id is null or p_correlation_id is null
    or p_workspace_id !~ '^[1-9][0-9]{0,18}$' then return '{"outcome":"invalid_input"}'::jsonb; end if;
  perform 1 from app.companies company where company.id=p_company_id for update;
  if not exists(select 1 from app.companies company where company.id=p_company_id and company.status='active')
    or not exists(select 1 from app.members member where member.id=p_actor_member_id and member.status='active') then
    return '{"outcome":"refused"}'::jsonb;
  end if;
  select * into existing from app.linkedin_company_workspaces where company_id=p_company_id;
  if existing.company_id is not null then
    return pg_catalog.jsonb_build_object('outcome',case when existing.provider_workspace_id=p_workspace_id and existing.status='ready'
        and exists(select 1 from app.provider_connections connection where connection.id=existing.provider_connection_id
          and connection.provider='heyreach' and connection.status='connected')
      then 'unchanged' else 'conflict' end,'providerConnectionId',existing.provider_connection_id);
  end if;
  insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
  values(connection_id,'heyreach','company',p_company_id::text,p_company_id,'HeyReach LinkedIn workspace','connected','{}','{}',now_value,p_actor_member_id);
  insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status)
  values(p_company_id,connection_id,p_workspace_id,'ready');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.company_workspace_linked','company',p_company_id,'system',p_correlation_id,
    pg_catalog.jsonb_build_object('providerConnectionId',connection_id,'linkedByMemberId',p_actor_member_id),now_value);
  return pg_catalog.jsonb_build_object('outcome','linked','providerConnectionId',connection_id);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"outcome":"refused"}'::jsonb;
end
$function$;
comment on function private.link_linkedin_company_workspace(uuid,text,uuid,uuid) is 'Operator-only. Bind one active Company to the HeyReach workspace named by HEYREACH_WORKSPACE_ID so its hiring managers can be invited to connect LinkedIn. Replays are unchanged; a different existing binding is a conflict and is never replaced.';
revoke all on function private.link_linkedin_company_workspace(uuid,text,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.link_linkedin_company_workspace(uuid,text,uuid,uuid) to provena_release_operator;

do $check$
begin
  if pg_catalog.to_regprocedure('private.link_linkedin_company_workspace(uuid,text,uuid,uuid)') is null
    or not pg_catalog.has_function_privilege('provena_release_operator','private.link_linkedin_company_workspace(uuid,text,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.link_linkedin_company_workspace(uuid,text,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.link_linkedin_company_workspace(uuid,text,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('authenticated','private.link_linkedin_company_workspace(uuid,text,uuid,uuid)','EXECUTE')
  then raise exception 'LinkedIn company workspace link function or grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261127021700','20261127021500',null);
reset search_path;
reset role;
commit;
