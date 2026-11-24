begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create function private.linkedin_stage_fixed_input_fingerprint(p_inputs jsonb) returns text
language sql immutable security definer set search_path='' as $f$
select case when pg_catalog.jsonb_typeof(p_inputs)='object'
  and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(case when pg_catalog.jsonb_typeof(p_inputs)='object' then p_inputs else '{}'::jsonb end))=4
  and p_inputs ?& array['{sender_first_name}','{sender_title}','{role_title}','{company_name}']
  and pg_catalog.jsonb_typeof(p_inputs->'{sender_first_name}') in ('string','null')
  and pg_catalog.jsonb_typeof(p_inputs->'{sender_title}') in ('string','null')
  and pg_catalog.jsonb_typeof(p_inputs->'{role_title}')='string'
  and pg_catalog.jsonb_typeof(p_inputs->'{company_name}')='string'
then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_inputs::text,'UTF8')),'hex') else null end
$f$;
comment on function private.linkedin_stage_fixed_input_fingerprint(jsonb) is 'Canonical fixed-variable cohort identity, excluding candidate first name. Called only by protected stage doors.';
revoke all on function private.linkedin_stage_fixed_input_fingerprint(jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create table app.linkedin_campaign_stages(
 id uuid not null default pg_catalog.gen_random_uuid(),
 company_id uuid not null references app.companies(id) on delete restrict,
 role_id uuid not null,
 campaign_id uuid not null references app.campaigns(id) on delete restrict,
 version_id uuid not null,
 sender_context_id uuid not null,
 review_id uuid not null,
 sender_account_id uuid not null,
 physical_sender_id uuid not null references app.linkedin_physical_senders(id) on delete restrict,
 provider_connection_id uuid not null references app.provider_connections(id) on delete restrict,
 provider_workspace_id text not null,
 stage text not null,
 fixed_inputs_json jsonb not null,
 rendering_fingerprint text not null,
 status text not null default 'requested',
 provider_list_id text,
 provider_campaign_id text,
 claim_token uuid,
 claim_generation bigint not null default 0,
 lease_expires_at timestamptz,
 next_attempt_at timestamptz not null default pg_catalog.transaction_timestamp(),
 last_reason_code text,
 created_at timestamptz not null default pg_catalog.transaction_timestamp(),
 updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
 constraint linkedin_campaign_stages_pkey primary key(id),
 constraint linkedin_campaign_stages_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
 constraint linkedin_campaign_stages_version_fkey foreign key(campaign_id,version_id) references app.linkedin_sequence_versions(campaign_id,id) on delete restrict,
 constraint linkedin_campaign_stages_context_fkey foreign key(campaign_id,sender_context_id) references app.linkedin_sequence_sender_contexts(campaign_id,id) on delete restrict,
 constraint linkedin_campaign_stages_review_fkey foreign key(campaign_id,review_id) references app.linkedin_sequence_reviews(campaign_id,id) on delete restrict,
 constraint linkedin_campaign_stages_account_fkey foreign key(sender_account_id,company_id) references app.linkedin_sender_accounts(id,company_id) on delete restrict,
 constraint linkedin_campaign_stages_cohort_key unique(company_id,role_id,version_id,sender_context_id,sender_account_id,rendering_fingerprint,stage),
 constraint linkedin_campaign_stages_stage_check check(stage in ('invite','message')),
 constraint linkedin_campaign_stages_status_check check(status in ('requested','preparing','unknown','blocked','blocked_schedule_verification','failed','prepared')),
 constraint linkedin_campaign_stages_fingerprint_check check(private.linkedin_stage_fixed_input_fingerprint(fixed_inputs_json) is not null and rendering_fingerprint=private.linkedin_stage_fixed_input_fingerprint(fixed_inputs_json)),
 constraint linkedin_campaign_stages_ids_check check((provider_list_id is null or provider_list_id ~ '^[1-9][0-9]{0,15}$') and (provider_campaign_id is null or provider_campaign_id ~ '^[1-9][0-9]{0,15}$')),
 constraint linkedin_campaign_stages_claim_check check((claim_token is null)=(lease_expires_at is null) and claim_generation>=0),
 constraint linkedin_campaign_stages_prepared_check check(status<>'prepared' or(provider_list_id is not null and provider_campaign_id is not null and claim_token is null))
);
comment on table app.linkedin_campaign_stages is 'Immutable reviewed version/original sender/frozen-variable cohort mapped to an inactive provider stage. Preparation never authorizes enrollment or outreach.';
comment on column app.linkedin_campaign_stages.fixed_inputs_json is 'Protected frozen sender/role/company variables from a trusted role snapshot or immutable enrollment. Candidate first name is excluded.';
comment on column app.linkedin_campaign_stages.rendering_fingerprint is 'Prevents different frozen fixed-variable cohorts from sharing one literal provider template.';
create index linkedin_campaign_stages_recovery_idx on app.linkedin_campaign_stages(status,next_attempt_at,lease_expires_at);

create table app.linkedin_campaign_stage_effects(
 id uuid not null default pg_catalog.gen_random_uuid(),
 stage_id uuid not null references app.linkedin_campaign_stages(id) on delete restrict,
 operation text not null,
 completed_at timestamptz,
 external_id text,
 constraint linkedin_campaign_stage_effects_pkey primary key(id),
 constraint linkedin_campaign_stage_effects_operation_key unique(stage_id,operation),
 constraint linkedin_campaign_stage_effects_operation_check check(operation in ('list_create','campaign_create','sequence','settings','schedule')),
 constraint linkedin_campaign_stage_effects_completion_check check((completed_at is null)=(external_id is null)),
 constraint linkedin_campaign_stage_effects_external_check check(external_id is null or external_id ~ '^[1-9][0-9]{0,15}$')
);
comment on table app.linkedin_campaign_stage_effects is 'Durable immutable provider-effect subjects for each inactive-stage operation. Generic provider claims govern mutation ambiguity.';

do $tables$ declare table_name text; begin
 foreach table_name in array array['linkedin_campaign_stages','linkedin_campaign_stage_effects'] loop
  execute pg_catalog.format('alter table app.%I enable row level security',table_name);
  execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
  execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
  execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',table_name);
 end loop;
end $tables$;

create function private.guard_linkedin_campaign_stage_identity() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if tg_op='DELETE' then raise exception 'LinkedIn stage identity is retained'; end if;
 if (new.id,new.company_id,new.role_id,new.campaign_id,new.version_id,new.sender_context_id,new.review_id,new.sender_account_id,new.physical_sender_id,new.provider_connection_id,new.provider_workspace_id,new.stage,new.fixed_inputs_json,new.rendering_fingerprint,new.created_at)
  is distinct from(old.id,old.company_id,old.role_id,old.campaign_id,old.version_id,old.sender_context_id,old.review_id,old.sender_account_id,old.physical_sender_id,old.provider_connection_id,old.provider_workspace_id,old.stage,old.fixed_inputs_json,old.rendering_fingerprint,old.created_at)
 then raise exception 'LinkedIn stage identity is immutable'; end if;
 if(old.provider_list_id is not null and new.provider_list_id is distinct from old.provider_list_id) or(old.provider_campaign_id is not null and new.provider_campaign_id is distinct from old.provider_campaign_id) then raise exception 'Provider resource identity is immutable'; end if;
 return new;
end $f$;
comment on function private.guard_linkedin_campaign_stage_identity() is 'Retains original provider resource and cohort bindings across copy/sender changes and retries.';
revoke all on function private.guard_linkedin_campaign_stage_identity() from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create trigger linkedin_campaign_stage_identity before update or delete on app.linkedin_campaign_stages for each row execute function private.guard_linkedin_campaign_stage_identity();

create function private.guard_linkedin_campaign_stage_effect_identity() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if tg_op='DELETE' then raise exception 'LinkedIn stage effect is retained'; end if;
 if(new.id,new.stage_id,new.operation) is distinct from(old.id,old.stage_id,old.operation) or(old.completed_at is not null and (new.completed_at,new.external_id) is distinct from(old.completed_at,old.external_id)) then raise exception 'LinkedIn stage effect identity is immutable'; end if;
 return new;
end $f$;
comment on function private.guard_linkedin_campaign_stage_effect_identity() is 'Keeps durable effect subjects and confirmed resources stable.';
revoke all on function private.guard_linkedin_campaign_stage_effect_identity() from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create trigger linkedin_campaign_stage_effect_identity before update or delete on app.linkedin_campaign_stage_effects for each row execute function private.guard_linkedin_campaign_stage_effect_identity();

create function private.install_linkedin_campaign_stage(
 p_role_id uuid,p_version_id uuid,p_sender_context_id uuid,p_review_id uuid,p_sender_account_id uuid,p_fixed_inputs jsonb,p_stage text,p_correlation_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare
 role_row app.roles%rowtype;
 campaign_row app.campaigns%rowtype;
 account_row app.linkedin_sender_accounts%rowtype;
 context_row app.linkedin_sequence_sender_contexts%rowtype;
 workspace_row app.linkedin_company_workspaces%rowtype;
 stage_row app.linkedin_campaign_stages%rowtype;
 fingerprint text;
 event_id uuid:=pg_catalog.gen_random_uuid();
 operation_name text;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||p_role_id::text,0));
 if p_stage is null or p_stage not in ('invite','message') or p_correlation_id is null then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
 fingerprint:=private.linkedin_stage_fixed_input_fingerprint(p_fixed_inputs);
 if fingerprint is null then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
 select * into role_row from app.roles where id=p_role_id and status<>'archived' for update;
 if not found or not exists(select 1 from app.companies where id=role_row.company_id and status='active') then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
 select * into campaign_row from app.campaigns where role_id=role_row.id for update;
 if not found then return pg_catalog.jsonb_build_object('outcome','not_ready'); end if;
 select * into context_row from app.linkedin_sequence_sender_contexts where id=p_sender_context_id and campaign_id=campaign_row.id;
 if not found or not exists(select 1 from app.linkedin_sequence_versions where id=p_version_id and campaign_id=campaign_row.id)
  or not exists(select 1 from app.linkedin_sequence_reviews where id=p_review_id and campaign_id=campaign_row.id and version_id=p_version_id and sender_context_id=p_sender_context_id)
 then return pg_catalog.jsonb_build_object('outcome','not_ready'); end if;
 select * into account_row from app.linkedin_sender_accounts where id=p_sender_account_id and company_id=role_row.company_id and physical_sender_id=context_row.physical_sender_id;
 if not found then return pg_catalog.jsonb_build_object('outcome','not_ready'); end if;
 select workspace.* into workspace_row from app.linkedin_company_workspaces workspace join app.provider_connections connection_row on connection_row.id=workspace.provider_connection_id
 where workspace.company_id=role_row.company_id and workspace.provider_connection_id=account_row.provider_connection_id and connection_row.provider='heyreach';
 if not found then return pg_catalog.jsonb_build_object('outcome','not_ready'); end if;
 select * into stage_row from app.linkedin_campaign_stages where company_id=role_row.company_id and role_id=role_row.id and version_id=p_version_id and sender_context_id=p_sender_context_id and sender_account_id=p_sender_account_id and rendering_fingerprint=fingerprint and stage=p_stage for update;
 if not found then
  insert into app.linkedin_campaign_stages(company_id,role_id,campaign_id,version_id,sender_context_id,review_id,sender_account_id,physical_sender_id,provider_connection_id,provider_workspace_id,stage,fixed_inputs_json,rendering_fingerprint)
  values(role_row.company_id,role_row.id,campaign_row.id,p_version_id,p_sender_context_id,p_review_id,account_row.id,account_row.physical_sender_id,account_row.provider_connection_id,workspace_row.provider_workspace_id,p_stage,p_fixed_inputs,fingerprint) returning * into stage_row;
  foreach operation_name in array array['list_create','campaign_create','sequence','settings','schedule'] loop
   insert into app.linkedin_campaign_stage_effects(stage_id,operation) values(stage_row.id,operation_name);
  end loop;
 end if;
 insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
 values(event_id,'linkedin_campaign_stage',stage_row.id,'provena/linkedin.stage.prepare.requested.v1',pg_catalog.jsonb_build_object('candidacyId',null,'causationId',null,'companyId',role_row.company_id,'correlationId',p_correlation_id,'outboxEventId',event_id,'recordId',stage_row.id,'roleId',role_row.id,'schemaVersion',1,'stageId',stage_row.id),1,'linkedin-stage-request:'||event_id::text,p_correlation_id);
 return pg_catalog.jsonb_build_object('outcome','accepted','stageId',stage_row.id,'state',stage_row.status,'outboxEventId',event_id);
end $f$;
comment on function private.install_linkedin_campaign_stage(uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid) is 'Internal trusted-cohort installer. Callable only through Member review checks or immutable enrollment admission.';
revoke all on function private.install_linkedin_campaign_stage(uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.request_linkedin_stage_preparation(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare
 role_row app.roles%rowtype;
 campaign_row app.campaigns%rowtype;
 sequence_row app.linkedin_sequence_states%rowtype;
 context_row app.linkedin_sequence_sender_contexts%rowtype;
 binding_row app.linkedin_role_senders%rowtype;
 enrollment_row app.sequence_enrollments%rowtype;
 company_name text;
 inputs jsonb;
 receipt app.idempotency_records%rowtype;
 receipt_scope text;
 request_hash text;
 response jsonb;
begin
 if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return pg_catalog.jsonb_build_object('outcome','actor_forbidden'); end if;
 if pg_catalog.jsonb_typeof(p_command) is distinct from 'object' then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
 if(select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_command))<>9
  or not(p_command ?& array['companyId','roleId','versionId','senderContextId','enrollmentId','stage','expectedLockVersion','idempotencyKey','correlationId'])
  or coalesce(p_command->>'companyId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' or coalesce(p_command->>'roleId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  or coalesce(p_command->>'versionId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' or coalesce(p_command->>'senderContextId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  or coalesce(p_command->>'stage','') not in ('invite','message') or coalesce(p_command->>'expectedLockVersion','') !~ '^[0-9]{1,18}$'
  or coalesce(p_command->>'idempotencyKey','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' or coalesce(p_command->>'correlationId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  or(not(p_command?'enrollmentId')) or(p_command->'enrollmentId'<>'null'::jsonb and coalesce(p_command->>'enrollmentId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
 then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||(p_command->>'roleId'),0));
 select r.* into role_row from app.roles r join app.companies co on co.id=r.company_id where r.id=(p_command->>'roleId')::uuid and r.company_id=(p_command->>'companyId')::uuid and r.status<>'archived' and co.status='active' for update of r;
 if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
 receipt_scope:='linkedin-stage-request:'||p_actor_member_id::text||':'||role_row.id::text;
 request_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((p_command-'correlationId')::text,'UTF8')),'hex');
 select * into receipt from app.idempotency_records where scope=receipt_scope and idempotency_key=p_command->>'idempotencyKey' for update;
 if found then
  if receipt.request_hash<>request_hash then return pg_catalog.jsonb_build_object('outcome','conflict'); end if;
  return receipt.response_json;
 end if;
 select * into campaign_row from app.campaigns where role_id=role_row.id for update;
 select * into sequence_row from app.linkedin_sequence_states where campaign_id=campaign_row.id for update;
 if sequence_row.lock_version is distinct from(p_command->>'expectedLockVersion')::bigint then return pg_catalog.jsonb_build_object('outcome','conflict'); end if;
 if p_command->'enrollmentId'<>'null'::jsonb then
  select enrollment.* into enrollment_row from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where enrollment.id=(p_command->>'enrollmentId')::uuid and membership.role_id=role_row.id and enrollment.channel='linkedin';
  if not found or enrollment_row.linkedin_version_id is distinct from(p_command->>'versionId')::uuid or enrollment_row.linkedin_sender_context_id is distinct from(p_command->>'senderContextId')::uuid then return pg_catalog.jsonb_build_object('outcome','not_ready'); end if;
  inputs:=(enrollment_row.linkedin_rendering_json->'inputs')-'{first_name}';
  response:=private.install_linkedin_campaign_stage(role_row.id,enrollment_row.linkedin_version_id,enrollment_row.linkedin_sender_context_id,enrollment_row.linkedin_review_id,enrollment_row.linkedin_sender_account_id,inputs,p_command->>'stage',(p_command->>'correlationId')::uuid);
 else
  if sequence_row.current_version_id is distinct from(p_command->>'versionId')::uuid or sequence_row.current_sender_context_id is distinct from(p_command->>'senderContextId')::uuid then return pg_catalog.jsonb_build_object('outcome','conflict'); end if;
  if not exists(select 1 from app.linkedin_sequence_reviews where id=sequence_row.reviewed_id and version_id=sequence_row.current_version_id and sender_context_id=sequence_row.current_sender_context_id) then return pg_catalog.jsonb_build_object('outcome','not_ready'); end if;
  select * into context_row from app.linkedin_sequence_sender_contexts where id=sequence_row.current_sender_context_id;
  select * into binding_row from app.linkedin_role_senders where role_id=role_row.id;
  select name into company_name from app.companies where id=role_row.company_id;
  inputs:=pg_catalog.jsonb_build_object('{sender_first_name}',context_row.first_name,'{sender_title}',context_row.title,'{role_title}',role_row.title,'{company_name}',company_name);
  response:=private.install_linkedin_campaign_stage(role_row.id,sequence_row.current_version_id,sequence_row.current_sender_context_id,sequence_row.reviewed_id,binding_row.sender_account_id,inputs,p_command->>'stage',(p_command->>'correlationId')::uuid);
 end if;
 if response->>'outcome'<>'accepted' then return response; end if;
 insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
 values('linkedin.stage_preparation_requested','linkedin_campaign_stage',(response->>'stageId')::uuid,'member',p_actor_member_id,(p_command->>'correlationId')::uuid,pg_catalog.jsonb_build_object('roleId',role_row.id,'stage',p_command->>'stage'),pg_catalog.transaction_timestamp());
 insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at) values(receipt_scope,p_command->>'idempotencyKey',request_hash,'completed',response,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
 return response;
end $f$;
comment on function private.request_linkedin_stage_preparation(uuid,uuid,jsonb) is 'Scoped Member request freezes reviewed copy and trusted fixed variables, persists intents and outbox atomically. It performs no provider I/O.';
revoke all on function private.request_linkedin_stage_preparation(uuid,uuid,jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.request_linkedin_stage_preparation(uuid,uuid,jsonb) to provena_web;

create function private.request_linkedin_stage_for_enrollment(p_enrollment_id uuid,p_stage text,p_correlation_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare enrollment_row app.sequence_enrollments%rowtype; enrollment_role_id uuid;
begin
 select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id and channel='linkedin' and status in ('pending','active','paused');
 if not found then return pg_catalog.jsonb_build_object('outcome','not_ready'); end if;
 select role_id into enrollment_role_id from app.campaign_memberships where id=enrollment_row.campaign_membership_id;
 return private.install_linkedin_campaign_stage(enrollment_role_id,enrollment_row.linkedin_version_id,enrollment_row.linkedin_sender_context_id,enrollment_row.linkedin_review_id,enrollment_row.linkedin_sender_account_id,(enrollment_row.linkedin_rendering_json->'inputs')-'{first_name}',p_stage,p_correlation_id);
end $f$;
comment on function private.request_linkedin_stage_for_enrollment(uuid,text,uuid) is 'Worker requests exact original cohort from admitted immutable rendering inputs. No browser-supplied provider copy or fingerprint is accepted.';
revoke all on function private.request_linkedin_stage_for_enrollment(uuid,text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.request_linkedin_stage_for_enrollment(uuid,text,uuid) to provena_worker;

create function private.linkedin_campaign_stage_is_usable(p_stage_id uuid) returns boolean language sql stable security definer set search_path='' as $f$
 select exists(select 1 from app.linkedin_campaign_stages stage_row
 join app.roles role_row on role_row.id=stage_row.role_id and role_row.company_id=stage_row.company_id
 join app.companies company_row on company_row.id=stage_row.company_id
 join app.campaigns campaign_row on campaign_row.id=stage_row.campaign_id and campaign_row.status not in ('paused','archived')
 join app.linkedin_sender_accounts account_row on account_row.id=stage_row.sender_account_id and account_row.company_id=stage_row.company_id
 join app.linkedin_company_workspaces workspace_row on workspace_row.company_id=stage_row.company_id and workspace_row.provider_connection_id=stage_row.provider_connection_id and workspace_row.provider_workspace_id=stage_row.provider_workspace_id
 join app.provider_connections connection_row on connection_row.id=stage_row.provider_connection_id
 where stage_row.id=p_stage_id and role_row.status='active' and company_row.status='active'
 and account_row.status='connected' and account_row.health_checked_at>pg_catalog.transaction_timestamp()-interval '30 minutes'
 and account_row.provider_connection_id=stage_row.provider_connection_id and account_row.physical_sender_id=stage_row.physical_sender_id
 and workspace_row.status='ready' and connection_row.provider='heyreach' and connection_row.status='connected' and connection_row.revoked_at is null)
$f$;
comment on function private.linkedin_campaign_stage_is_usable(uuid) is 'Rechecks company, role, original sender health and exact configured workspace before each inactive resource mutation.';
revoke all on function private.linkedin_campaign_stage_is_usable(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.claim_linkedin_stage_preparation(p_stage_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare stage_row app.linkedin_campaign_stages%rowtype; version_row app.linkedin_sequence_versions%rowtype; account_id text; effect_ids jsonb;
begin
 select * into stage_row from app.linkedin_campaign_stages where id=p_stage_id for update;
 if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
 if stage_row.claim_token is not null and stage_row.lease_expires_at>pg_catalog.transaction_timestamp() then return pg_catalog.jsonb_build_object('outcome','busy'); end if;
 if stage_row.status in ('prepared','failed','blocked','blocked_schedule_verification') then return pg_catalog.jsonb_build_object('outcome','terminal'); end if;
 if stage_row.next_attempt_at>pg_catalog.transaction_timestamp() or not private.linkedin_campaign_stage_is_usable(stage_row.id) then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
 update app.linkedin_campaign_stages set status='preparing',claim_token=pg_catalog.gen_random_uuid(),claim_generation=claim_generation+1,lease_expires_at=pg_catalog.transaction_timestamp()+interval '5 minutes',updated_at=pg_catalog.transaction_timestamp() where id=stage_row.id returning * into stage_row;
 select * into version_row from app.linkedin_sequence_versions where id=stage_row.version_id;
 select provider_account_id into account_id from app.linkedin_sender_accounts where id=stage_row.sender_account_id;
 select pg_catalog.jsonb_object_agg(operation,id) into effect_ids from app.linkedin_campaign_stage_effects where stage_id=stage_row.id;
 return pg_catalog.jsonb_build_object('outcome','claimed','stageId',stage_row.id,'claimToken',stage_row.claim_token,'generation',stage_row.claim_generation,
 'companyId',stage_row.company_id,'roleId',stage_row.role_id,'versionId',stage_row.version_id,'senderContextId',stage_row.sender_context_id,'reviewId',stage_row.review_id,'senderAccountId',stage_row.sender_account_id,'physicalSenderId',stage_row.physical_sender_id,
 'providerConnectionId',stage_row.provider_connection_id,'workspaceId',stage_row.provider_workspace_id,'providerAccountId',account_id,'renderingFingerprint',stage_row.rendering_fingerprint,'stage',stage_row.stage,
 'listName','pv-li-list-'||stage_row.id::text,'campaignName','pv-li-'||stage_row.stage||'-'||stage_row.id::text,'externalReference',stage_row.id::text,
 'providerListId',stage_row.provider_list_id,'providerCampaignId',stage_row.provider_campaign_id,'connectionNote',version_row.connection_note,'recruitingMessage',version_row.recruiting_message,
 'senderFirstName',stage_row.fixed_inputs_json->'{sender_first_name}','senderTitle',stage_row.fixed_inputs_json->'{sender_title}','roleTitle',stage_row.fixed_inputs_json->'{role_title}','companyName',stage_row.fixed_inputs_json->'{company_name}','effects',effect_ids);
end $f$;
comment on function private.claim_linkedin_stage_preparation(uuid) is 'Fenced five-minute lease over immutable reviewed inactive stage scope. Returned copy is private-step data only.';
revoke all on function private.claim_linkedin_stage_preparation(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.claim_linkedin_stage_preparation(uuid) to provena_worker;

create function private.authorize_linkedin_stage_effect(p_stage_id uuid,p_claim_token uuid,p_generation bigint,p_operation text) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare stage_row app.linkedin_campaign_stages%rowtype;
begin
 select * into stage_row from app.linkedin_campaign_stages where id=p_stage_id for update;
 if not found or stage_row.status<>'preparing' or stage_row.claim_token is distinct from p_claim_token or stage_row.claim_generation is distinct from p_generation or stage_row.lease_expires_at<=pg_catalog.transaction_timestamp() then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
 if not exists(select 1 from app.linkedin_campaign_stage_effects where stage_id=stage_row.id and operation=p_operation) or not private.linkedin_campaign_stage_is_usable(stage_row.id) then return pg_catalog.jsonb_build_object('outcome','held'); end if;
 if p_operation<>'list_create' and stage_row.provider_list_id is null or p_operation in ('sequence','settings','schedule') and stage_row.provider_campaign_id is null then return pg_catalog.jsonb_build_object('outcome','held'); end if;
 return pg_catalog.jsonb_build_object('outcome','authorized');
end $f$;
comment on function private.authorize_linkedin_stage_effect(uuid,uuid,bigint,text) is 'Checks current stage fence and original scope immediately before every generic-effect perform or reconciliation.';
revoke all on function private.authorize_linkedin_stage_effect(uuid,uuid,bigint,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.authorize_linkedin_stage_effect(uuid,uuid,bigint,text) to provena_worker;

create function private.record_linkedin_stage_effect(p_stage_id uuid,p_claim_token uuid,p_generation bigint,p_operation text,p_external_id text) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare stage_row app.linkedin_campaign_stages%rowtype; effect_row app.linkedin_campaign_stage_effects%rowtype;
begin
 select * into stage_row from app.linkedin_campaign_stages where id=p_stage_id for update;
 if not found or stage_row.status<>'preparing' or stage_row.claim_token is distinct from p_claim_token or stage_row.claim_generation is distinct from p_generation or stage_row.lease_expires_at<=pg_catalog.transaction_timestamp() then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
 if p_external_id is null or p_external_id !~ '^[1-9][0-9]{0,15}$' then return pg_catalog.jsonb_build_object('outcome','conflict'); end if;
 select * into effect_row from app.linkedin_campaign_stage_effects where stage_id=stage_row.id and operation=p_operation for update;
 if not found or(effect_row.external_id is not null and effect_row.external_id<>p_external_id)
 or(p_operation='list_create' and stage_row.provider_list_id is not null and stage_row.provider_list_id<>p_external_id)
 or(p_operation<>'list_create' and stage_row.provider_campaign_id is not null and stage_row.provider_campaign_id<>p_external_id)
 or(p_operation<>'list_create' and stage_row.provider_list_id is null)
 or(p_operation in ('sequence','settings','schedule') and stage_row.provider_campaign_id is null)
 then return pg_catalog.jsonb_build_object('outcome','conflict'); end if;
 if effect_row.completed_at is null then update app.linkedin_campaign_stage_effects set completed_at=pg_catalog.transaction_timestamp(),external_id=p_external_id where id=effect_row.id; end if;
 update app.linkedin_campaign_stages set provider_list_id=case when p_operation='list_create' then p_external_id else provider_list_id end,provider_campaign_id=case when p_operation='campaign_create' then p_external_id else provider_campaign_id end,updated_at=pg_catalog.transaction_timestamp() where id=stage_row.id;
 return pg_catalog.jsonb_build_object('outcome','recorded');
end $f$;
comment on function private.record_linkedin_stage_effect(uuid,uuid,bigint,text,text) is 'Fenced write-once resource adoption after generic durable provider-effect completion. Stale workers cannot retarget a stage.';
revoke all on function private.record_linkedin_stage_effect(uuid,uuid,bigint,text,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.record_linkedin_stage_effect(uuid,uuid,bigint,text,text) to provena_worker;

create function private.settle_linkedin_stage_preparation(p_stage_id uuid,p_claim_token uuid,p_generation bigint,p_state text,p_reason_code text) returns jsonb language plpgsql volatile security definer set search_path='' as $f$
declare stage_row app.linkedin_campaign_stages%rowtype;
begin
 select * into stage_row from app.linkedin_campaign_stages where id=p_stage_id for update;
 if not found or stage_row.status<>'preparing' or stage_row.claim_token is distinct from p_claim_token or stage_row.claim_generation is distinct from p_generation or stage_row.lease_expires_at<=pg_catalog.transaction_timestamp() then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
 if p_state is null or p_state not in ('unknown','blocked','blocked_schedule_verification','failed','prepared') or p_reason_code is null or p_reason_code !~ '^[a-z][a-z0-9_]{0,79}$' then raise exception 'Invalid LinkedIn preparation settlement'; end if;
 if p_state='prepared' and(not private.linkedin_campaign_stage_is_usable(stage_row.id) or(select pg_catalog.count(*) from app.linkedin_campaign_stage_effects where stage_id=stage_row.id and completed_at is not null)<>5 or p_reason_code not in ('configuration_verified','configuration_verified_schedule_unread')) then raise exception 'Unverified LinkedIn preparation'; end if;
 update app.linkedin_campaign_stages set status=p_state,last_reason_code=p_reason_code,claim_token=null,lease_expires_at=null,next_attempt_at=pg_catalog.transaction_timestamp()+interval '5 minutes',updated_at=pg_catalog.transaction_timestamp() where id=stage_row.id;
 return pg_catalog.jsonb_build_object('outcome','settled');
end $f$;
comment on function private.settle_linkedin_stage_preparation(uuid,uuid,bigint,text,text) is 'Settles inactive preparation only. Prepared requires five completed durable operations plus exact final readback; a schedule HeyReach does not read back is accepted as configuration_verified_schedule_unread by owner decision (PRO-609 T6).';
revoke all on function private.settle_linkedin_stage_preparation(uuid,uuid,bigint,text,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.settle_linkedin_stage_preparation(uuid,uuid,bigint,text,text) to provena_worker;

create function private.recover_linkedin_stage_preparations(p_limit integer) returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('stageId',stage_row.id,'companyId',stage_row.company_id,'roleId',stage_row.role_id)),'[]'::jsonb)
 from(select id,company_id,role_id from app.linkedin_campaign_stages where p_limit between 1 and 2 and status in ('requested','unknown','preparing') and private.linkedin_campaign_stage_is_usable(id) and next_attempt_at<=pg_catalog.transaction_timestamp() and(claim_token is null or lease_expires_at<=pg_catalog.transaction_timestamp()) order by next_attempt_at,id limit least(greatest(p_limit,0),2)) stage_row
$f$;
comment on function private.recover_linkedin_stage_preparations(integer) is 'Bounded non-sensitive sweep for at most two inactive stages. The claim door rechecks readiness before returning private copy.';
revoke all on function private.recover_linkedin_stage_preparations(integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.recover_linkedin_stage_preparations(integer) to provena_worker;

create function private.load_linkedin_stage_preparations(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid,p_role_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare rows_json jsonb; row_count integer;
begin
 if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return pg_catalog.jsonb_build_object('outcome','actor_forbidden'); end if;
 if not exists(select 1 from app.roles where id=p_role_id and company_id=p_company_id) then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
 select pg_catalog.count(*)::integer into row_count from(select id from app.linkedin_campaign_stages where role_id=p_role_id and company_id=p_company_id limit 51) bounded;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('stageId',stage_row.id,'versionId',stage_row.version_id,'senderAccountId',stage_row.sender_account_id,'stage',stage_row.stage,'state',stage_row.status,'reasonCode',stage_row.last_reason_code) order by stage_row.created_at desc,stage_row.id),'[]'::jsonb) into rows_json
 from(select * from app.linkedin_campaign_stages where role_id=p_role_id and company_id=p_company_id order by created_at desc,id limit 50) stage_row;
 return pg_catalog.jsonb_build_object('outcome','loaded','stages',rows_json,'hasMore',row_count>50);
end $f$;
comment on function private.load_linkedin_stage_preparations(uuid,uuid,uuid,uuid) is 'Bounded Member-scoped inactive-stage projection. Prepared is not live or sent; no private copy or provider identifiers are exposed.';
revoke all on function private.load_linkedin_stage_preparations(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.load_linkedin_stage_preparations(uuid,uuid,uuid,uuid) to provena_web;

create function private.list_pending_linkedin_stage_requests(p_limit integer) returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(pg_catalog.jsonb_agg(enrollment.id),'[]'::jsonb) from(
 select cohort.id from(
 select distinct on(membership.role_id,source.linkedin_version_id,source.linkedin_sender_context_id,source.linkedin_sender_account_id,private.linkedin_stage_fixed_input_fingerprint((source.linkedin_rendering_json->'inputs')-'{first_name}')) source.id,source.created_at
 from app.sequence_enrollments source
 join app.campaign_memberships membership on membership.id=source.campaign_membership_id
 join app.roles role_row on role_row.id=membership.role_id and role_row.company_id=source.company_id and role_row.status='active'
 join app.companies company_row on company_row.id=source.company_id and company_row.status='active'
 join app.campaigns campaign_row on campaign_row.role_id=membership.role_id and campaign_row.status not in ('paused','archived')
 join app.linkedin_sequence_versions version_row on version_row.id=source.linkedin_version_id and version_row.campaign_id=campaign_row.id
 join app.linkedin_sequence_sender_contexts context_row on context_row.id=source.linkedin_sender_context_id and context_row.campaign_id=campaign_row.id
 join app.linkedin_sequence_reviews review_row on review_row.id=source.linkedin_review_id and review_row.version_id=source.linkedin_version_id and review_row.sender_context_id=source.linkedin_sender_context_id and review_row.campaign_id=campaign_row.id
 join app.linkedin_sender_accounts account_row on account_row.id=source.linkedin_sender_account_id and account_row.company_id=source.company_id and account_row.physical_sender_id=context_row.physical_sender_id
 join app.linkedin_company_workspaces workspace_row on workspace_row.company_id=source.company_id and workspace_row.provider_connection_id=account_row.provider_connection_id
 join app.provider_connections connection_row on connection_row.id=workspace_row.provider_connection_id and connection_row.provider='heyreach'
 where p_limit between 1 and 100 and source.channel='linkedin' and source.linkedin_version_id is not null and source.status in ('pending','active')
 and private.linkedin_stage_fixed_input_fingerprint((source.linkedin_rendering_json->'inputs')-'{first_name}') is not null
 and not exists(select 1 from app.linkedin_campaign_stages stage_row where stage_row.company_id=source.company_id and stage_row.role_id=membership.role_id and stage_row.version_id=source.linkedin_version_id and stage_row.sender_context_id=source.linkedin_sender_context_id and stage_row.sender_account_id=source.linkedin_sender_account_id and stage_row.rendering_fingerprint=private.linkedin_stage_fixed_input_fingerprint((source.linkedin_rendering_json->'inputs')-'{first_name}') and stage_row.stage='invite')
 order by membership.role_id,source.linkedin_version_id,source.linkedin_sender_context_id,source.linkedin_sender_account_id,private.linkedin_stage_fixed_input_fingerprint((source.linkedin_rendering_json->'inputs')-'{first_name}'),source.created_at,source.id
 ) cohort order by cohort.created_at,cohort.id limit least(greatest(p_limit,0),100)) enrollment
$f$;
comment on function private.list_pending_linkedin_stage_requests(integer) is 'Recovers missed enrollment events with no exact original invite cohort mapping. Discovery does not depend on transient provider health and performs no network calls.';
revoke all on function private.list_pending_linkedin_stage_requests(integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.list_pending_linkedin_stage_requests(integer) to provena_worker;

do $check$ begin
 if pg_catalog.to_regclass('app.linkedin_campaign_stages') is null or pg_catalog.to_regclass('app.linkedin_campaign_stage_effects') is null
 or not exists(select 1 from information_schema.columns where table_schema='app' and table_name='sequence_enrollments' and column_name='linkedin_rendering_json')
 or pg_catalog.to_regclass('app.idempotency_records') is null
 then raise exception 'LinkedIn preparation dependencies missing'; end if;
end $check$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261122165807','20261117030958',null);
reset search_path;
reset role;
commit;
