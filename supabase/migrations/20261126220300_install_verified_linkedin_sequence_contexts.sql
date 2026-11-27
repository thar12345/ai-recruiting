begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $dependencies$
begin
  if pg_catalog.to_regclass('app.linkedin_sequence_sender_contexts') is null
    or pg_catalog.to_regclass('app.linkedin_role_senders') is null then
    raise exception 'Verified sender contexts require LinkedIn authoring and client connection migrations';
  end if;
end
$dependencies$;

create function private.sync_verified_linkedin_sequence_context(p_role_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare
  assignment_row app.linkedin_role_senders%rowtype;
  account_row app.linkedin_sender_accounts%rowtype;
  campaign_row app.campaigns%rowtype;
  sequence_state app.linkedin_sequence_states%rowtype;
  current_context app.linkedin_sequence_sender_contexts%rowtype;
  verified_first_name text;
  next_context_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:' || p_role_id::text,0));
  select * into assignment_row from app.linkedin_role_senders where role_id = p_role_id;
  if not found then return; end if;
  select account_record.* into account_row
  from app.linkedin_sender_accounts account_record
  join app.linkedin_company_workspaces workspace_record on workspace_record.company_id = account_record.company_id
    and workspace_record.provider_connection_id = account_record.provider_connection_id
  join app.provider_connections connection_record on connection_record.id = account_record.provider_connection_id
  where account_record.id = assignment_row.sender_account_id and account_record.company_id = assignment_row.company_id
    and account_record.status = 'connected' and account_record.health_checked_at > pg_catalog.transaction_timestamp() - interval '30 minutes'
    and workspace_record.status = 'ready' and connection_record.provider = 'heyreach' and connection_record.status = 'connected';
  if not found then return; end if;
  select names.first_name into verified_first_name from private.resolve_candidate_names(account_row.full_name,null,null) names;
  if verified_first_name is null then return; end if;
  select * into campaign_row from app.campaigns where role_id = p_role_id for update;
  if campaign_row.id is null then
    insert into app.campaigns(company_id,role_id,status,created_by_member_id)
    values(assignment_row.company_id,p_role_id,'draft',assignment_row.assigned_by_member_id)
    returning * into campaign_row;
  end if;
  insert into app.linkedin_sequence_states(campaign_id) values(campaign_row.id) on conflict do nothing;
  select * into sequence_state from app.linkedin_sequence_states where campaign_id = campaign_row.id for update;
  select * into current_context from app.linkedin_sequence_sender_contexts where id = sequence_state.current_sender_context_id;
  if current_context.physical_sender_id = account_row.physical_sender_id
    and current_context.first_name = verified_first_name
    and current_context.title = assignment_row.sender_title then return; end if;
  insert into app.linkedin_sequence_sender_contexts(campaign_id,physical_sender_id,first_name,title)
  values(campaign_row.id,account_row.physical_sender_id,verified_first_name,assignment_row.sender_title)
  returning id into next_context_id;
  update app.linkedin_sequence_states set current_sender_context_id = next_context_id,lock_version = lock_version + 1
  where campaign_id = campaign_row.id;
end
$function$;
comment on function private.sync_verified_linkedin_sequence_context(uuid) is 'Internal verified account to immutable authoring context bridge. Historical contexts and reviews remain intact. Repeated same-context setup is a no-op.';
revoke all on function private.sync_verified_linkedin_sequence_context(uuid) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;

alter function private.attach_client_linkedin_sender(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid)
rename to attach_client_linkedin_sender_without_context;
revoke all on function private.attach_client_linkedin_sender_without_context(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;

create function private.attach_client_linkedin_sender(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid,p_role_id uuid,
  p_sender_account_id uuid,p_sender_title text,p_expected_lock_version bigint,p_idempotency_key text,p_correlation_id uuid
) returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare result jsonb;
begin
  result := private.attach_client_linkedin_sender_without_context(p_actor_member_id,p_actor_auth_user_id,p_company_id,p_role_id,
    p_sender_account_id,p_sender_title,p_expected_lock_version,p_idempotency_key,p_correlation_id);
  if result->>'outcome' = 'accepted' then
    perform private.sync_verified_linkedin_sequence_context(p_role_id);
  end if;
  return result;
end
$function$;
comment on function private.attach_client_linkedin_sender(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid) is 'Scoped verified sender assignment also installs the prospective immutable reviewed-rendering context.';
revoke all on function private.attach_client_linkedin_sender(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.attach_client_linkedin_sender(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid) to provena_web;

alter function private.settle_client_linkedin_attempt(uuid,uuid,bigint,jsonb)
rename to settle_client_linkedin_attempt_without_context;
revoke all on function private.settle_client_linkedin_attempt_without_context(uuid,uuid,bigint,jsonb) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;

create function private.settle_client_linkedin_attempt(p_attempt_id uuid,p_claim_token uuid,p_generation bigint,p_observation jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare result jsonb; role_id uuid;
begin
  result := private.settle_client_linkedin_attempt_without_context(p_attempt_id,p_claim_token,p_generation,p_observation);
  if result->>'outcome' = 'settled' then
    select invitation.role_id into role_id
    from app.client_linkedin_attempts attempt
    join app.client_linkedin_invitations invitation on invitation.id = attempt.invitation_id
    where attempt.id = p_attempt_id and invitation.status = 'connected';
    if role_id is not null then perform private.sync_verified_linkedin_sequence_context(role_id); end if;
  end if;
  return result;
end
$function$;
comment on function private.settle_client_linkedin_attempt(uuid,uuid,bigint,jsonb) is 'Fenced connection settlement installs trusted sender context only after verified identity and same-company association.';
revoke all on function private.settle_client_linkedin_attempt(uuid,uuid,bigint,jsonb) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.settle_client_linkedin_attempt(uuid,uuid,bigint,jsonb) to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261126220300','20261117030958',null);
reset search_path;
reset role;
commit;
