begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Storage is platform-owned; application DDL below belongs to the migrator.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('heyreach-exports','heyreach-exports',false,5242880,array['text/csv']::text[]);

set role provena_migrator;
set search_path = '';

-- No checked writer predates this slice. Do not fabricate the original scope
-- or request identity for unexpected legacy rows: stop before changing them.
do $precondition$
begin
  if exists(select 1 from app.exports) then
    raise exception using errcode='55000', message='heyreach export legacy identity requires reviewed migration';
  end if;
end
$precondition$;

alter table app.exports
  add column idempotency_key uuid not null,
  add column request_hash text not null,
  add constraint exports_request_hash_check check(request_hash ~ '^[0-9a-f]{64}$'),
  add constraint exports_campaign_request_key unique(campaign_id,idempotency_key);

create trigger exports_immutable before update or delete on app.exports
for each row execute function private.reject_immutable_product_row();
create trigger export_rows_immutable before update or delete on app.export_rows
for each row execute function private.reject_immutable_product_row();

create function private.protect_heyreach_export_artifact()
returns trigger language plpgsql set search_path=''
as $function$
begin
  if old.purpose='heyreach_export' or (tg_op='UPDATE' and new.purpose='heyreach_export') then
    raise exception using errcode='55000',message='heyreach export artifact is immutable';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$function$;
create trigger file_artifacts_heyreach_immutable before update or delete on app.file_artifacts
for each row execute function private.protect_heyreach_export_artifact();

create function private.heyreach_export_scope(p_scope jsonb)
returns jsonb language plpgsql immutable set search_path=''
as $function$
declare kind text; key_count integer;
begin
  if p_scope is null or pg_catalog.jsonb_typeof(p_scope)<>'object' then return null; end if;
  select pg_catalog.count(*) into key_count from pg_catalog.jsonb_object_keys(p_scope);
  kind:=p_scope->>'kind';
  if kind='campaign' and key_count=1 then return pg_catalog.jsonb_build_object('kind','campaign'); end if;
  if kind='batch' and key_count=2 and pg_catalog.jsonb_typeof(p_scope->'batchId')='string'
    and p_scope->>'batchId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return pg_catalog.jsonb_build_object('kind','batch','batchId',(p_scope->>'batchId')::uuid);
  end if;
  if kind='member' and key_count=2 and pg_catalog.jsonb_typeof(p_scope->'membershipId')='string'
    and p_scope->>'membershipId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return pg_catalog.jsonb_build_object('kind','member','membershipId',(p_scope->>'membershipId')::uuid);
  end if;
  return null;
end
$function$;

create function private.heyreach_export_request_hash(p_role_id uuid,p_scope jsonb)
returns text language plpgsql immutable set search_path=''
as $function$
declare scope_value jsonb:=private.heyreach_export_scope(p_scope); document text;
begin
  if p_role_id is null or scope_value is null then return null; end if;
  -- Exact compact lexical-key JSON used by canonicalHeyReachExportRequestV1.
  document:='{"formatVersion":1,"roleId":"'||p_role_id::text||'","scope":'||
    case scope_value->>'kind'
      when 'batch' then '{"batchId":"'||(scope_value->>'batchId')||'","kind":"batch"}'
      when 'member' then '{"kind":"member","membershipId":"'||(scope_value->>'membershipId')||'"}'
      else '{"kind":"campaign"}' end || '}';
  return pg_catalog.encode(extensions.digest(document,'sha256'),'hex');
end
$function$;

-- Internal population is the single predicate shared by snapshot and commit.
-- Explicit member scope permits re-export; automatic scopes exclude prior rows.
create function private.heyreach_export_population(p_campaign_id uuid,p_scope jsonb)
returns table(membership_id uuid,candidacy_id uuid,person_id uuid,full_name text,
  first_name text,last_name text,linkedin_url text,company_name text,"position" text,location text)
language sql stable set search_path=''
as $function$
  select member.id,member.candidacy_id,person.id,person.full_name,
    coalesce(person.first_name,''),coalesce(person.last_name,''),linkedin.url,
    person.current_company_name,person.current_title,person.country_code
  from app.campaign_memberships as member
  join app.people as person on person.id=member.person_id
  join app.campaigns as campaign on campaign.id=member.campaign_id and campaign.role_id=member.role_id
  left join lateral (
    select 'https://www.'||private.normalize_linkedin_url(identifier.raw_value) as url
    from app.person_identifiers as identifier
    where identifier.person_id=person.id and identifier.kind='linkedin_url'
      and private.normalize_linkedin_url(identifier.raw_value) is not null
    order by identifier.is_primary desc,identifier.first_seen_at,identifier.id limit 1
  ) as linkedin on true
  where member.campaign_id=p_campaign_id
    and ((p_scope->>'kind'='member' and member.id=(p_scope->>'membershipId')::uuid
      and (member.status='linkedin_only' or (member.status='blocked' and member.blocked_reason='email_bounced')))
      or (p_scope->>'kind' in ('campaign','batch') and member.status='linkedin_only'
        and (p_scope->>'kind'='campaign' or member.publication_batch_id=(p_scope->>'batchId')::uuid)
        and not exists(select 1 from app.export_rows as row where row.campaign_membership_id=member.id)))
    and private.find_person_suppression(campaign.company_id,person.id) is null
  order by member.id;
$function$;

create function private.heyreach_export_receipt(p_export_id uuid,p_scope jsonb)
returns jsonb language sql stable set search_path=''
as $function$
  select pg_catalog.jsonb_build_object('exportId',export.id,'idempotencyKey',export.idempotency_key,
    'companyId',export.company_id,'roleId',export.role_id,'scope',p_scope,'formatVersion',export.format_version,
    'requestHash',export.request_hash,'rowCount',(select pg_catalog.count(*) from app.export_rows as row where row.export_id=export.id),
    'artifact',pg_catalog.jsonb_build_object('artifactId',artifact.id,'objectPath',artifact.object_path,'sha256',artifact.sha256,'sizeBytes',artifact.size_bytes))
  from app.exports as export join app.file_artifacts as artifact on artifact.id=export.file_artifact_id
    and artifact.company_id=export.company_id and artifact.role_id=export.role_id
  where export.id=p_export_id and export.type='heyreach_candidates' and export.format_version=1
    and artifact.purpose='heyreach_export' and artifact.bucket='heyreach-exports' and artifact.deleted_at is null;
$function$;

create function private.load_heyreach_export_replay(p_member_id uuid,p_auth_user_id uuid,p_role_id uuid,p_scope jsonb,p_key uuid)
returns table(outcome text,receipt_json jsonb)
language plpgsql stable security definer set search_path=''
as $function$
declare scope_value jsonb:=private.heyreach_export_scope(p_scope); campaign_id_value uuid; replay app.exports%rowtype;
begin
  if not exists(select 1 from app.members where id=p_member_id and auth_user_id=p_auth_user_id and status='active') then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  if p_role_id is null or p_key is null or scope_value is null then return query select 'invalid_request'::text,null::jsonb; return; end if;
  select campaign.id into campaign_id_value from app.roles as role join app.companies as company on company.id=role.company_id
    left join app.campaigns as campaign on campaign.role_id=role.id where role.id=p_role_id;
  if not found then return query select 'role_not_found'::text,null::jsonb; return; end if;
  select * into replay from app.exports where campaign_id=campaign_id_value and idempotency_key=p_key;
  if replay.id is null then return query select 'not_created'::text,null::jsonb; return; end if;
  if replay.request_hash<>private.heyreach_export_request_hash(p_role_id,scope_value) then
    return query select 'idempotency_conflict'::text,null::jsonb; return;
  end if;
  return query select 'replayed'::text,private.heyreach_export_receipt(replay.id,scope_value);
end
$function$;

create function private.load_heyreach_export_candidates(p_member_id uuid,p_auth_user_id uuid,p_role_id uuid,p_scope jsonb)
returns table(outcome text,snapshot_json jsonb)
language plpgsql stable security definer set search_path=''
as $function$
declare scope_value jsonb:=private.heyreach_export_scope(p_scope); company_id_value uuid; campaign_id_value uuid;
begin
  if not exists(select 1 from app.members where id=p_member_id and auth_user_id=p_auth_user_id and status='active') then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  if p_role_id is null or scope_value is null then return query select 'invalid_request'::text,null::jsonb; return; end if;
  select company.id,campaign.id into company_id_value,campaign_id_value
    from app.roles as role join app.companies as company on company.id=role.company_id
    join app.campaigns as campaign on campaign.role_id=role.id
    where role.id=p_role_id and role.status<>'archived' and company.status='active' and campaign.status<>'archived';
  if not found then return query select 'role_not_found'::text,null::jsonb; return; end if;
  if (scope_value->>'kind'='batch' and not exists(select 1 from app.campaign_publication_batches where id=(scope_value->>'batchId')::uuid and campaign_id=campaign_id_value))
    or (scope_value->>'kind'='member' and not exists(select 1 from private.heyreach_export_population(campaign_id_value,scope_value))) then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  return query select 'loaded'::text,pg_catalog.jsonb_build_object('companyId',company_id_value,'roleId',p_role_id,'scope',scope_value,
    'candidates',coalesce((select pg_catalog.jsonb_agg(case when candidate.linkedin_url is null then
      pg_catalog.jsonb_build_object('kind','skipped','membershipId',candidate.membership_id,'fullName',candidate.full_name,'reason','no_linkedin_url')
      else pg_catalog.jsonb_build_object('kind','exportable','membershipId',candidate.membership_id,'fullName',candidate.full_name,
        'row',pg_catalog.jsonb_build_object('firstName',candidate.first_name,'lastName',candidate.last_name,'linkedinUrl',candidate.linkedin_url,
          'company',candidate.company_name,'position',candidate.position,'location',candidate.location)) end order by candidate.membership_id)
      from private.heyreach_export_population(campaign_id_value,scope_value) as candidate),'[]'::jsonb));
end
$function$;

create function private.create_heyreach_export(p_member_id uuid,p_auth_user_id uuid,p_role_id uuid,p_scope jsonb,p_members jsonb,
  p_artifact_id uuid,p_object_path text,p_sha256 text,p_size_bytes bigint,p_key uuid,p_correlation_id uuid)
returns table(outcome text,receipt_json jsonb)
language plpgsql security definer set search_path=''
as $function$
declare
  scope_value jsonb:=private.heyreach_export_scope(p_scope); company_id_value uuid;
  company_record app.companies%rowtype; role_record app.roles%rowtype; campaign_record app.campaigns%rowtype;
  replay app.exports%rowtype; request_hash_value text; person_ids uuid[]; locked_person_ids uuid[];
  current_members jsonb; member_value jsonb; export_id_value uuid:=pg_catalog.gen_random_uuid();
begin
  perform 1 from app.members where id=p_member_id and auth_user_id=p_auth_user_id and status='active' for share;
  if not found then return query select 'actor_forbidden'::text,null::jsonb; return; end if;
  if p_role_id is null or p_key is null or p_correlation_id is null or scope_value is null then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  request_hash_value:=private.heyreach_export_request_hash(p_role_id,scope_value);
  -- Discover ancestors, then lock strongest required modes in the shared order.
  select company_id into company_id_value from app.roles where id=p_role_id;
  select * into company_record from app.companies where id=company_id_value for share;
  select * into role_record from app.roles where id=p_role_id for share;
  if role_record.company_id is distinct from company_id_value then
    raise exception using errcode='40001',message='export root identity changed';
  end if;
  select * into campaign_record from app.campaigns where role_id=p_role_id for no key update;
  select * into replay from app.exports where campaign_id=campaign_record.id and idempotency_key=p_key;
  -- Replay is authoritative even after archive, status, profile or scope drift.
  if replay.id is not null then
    if replay.request_hash<>request_hash_value then return query select 'idempotency_conflict'::text,null::jsonb;
    else return query select 'replayed'::text,private.heyreach_export_receipt(replay.id,scope_value); end if;
    return;
  end if;
  if role_record.id is null or role_record.status='archived' or company_record.status is distinct from 'active'::app.company_status
    or campaign_record.id is null or campaign_record.status='archived' then
    return query select 'role_not_found'::text,null::jsonb; return;
  end if;
  if p_artifact_id is null or p_object_path is distinct from company_id_value::text||'/'||p_role_id::text||'/'||p_artifact_id::text||'/heyreach-v1.csv'
    or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_size_bytes is null or p_size_bytes not between 1 and 5242880
    or p_members is null or pg_catalog.jsonb_typeof(p_members)<>'array' then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  if pg_catalog.jsonb_array_length(p_members)=0 then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  for member_value in select value from pg_catalog.jsonb_array_elements(p_members) loop
    if pg_catalog.jsonb_typeof(member_value)<>'object' then
      return query select 'invalid_request'::text,null::jsonb; return;
    end if;
    if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(member_value))<>2
      or pg_catalog.jsonb_typeof(member_value->'membershipId') is distinct from 'string'
      or member_value->>'membershipId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or pg_catalog.jsonb_typeof(member_value->'linkedinUrlSnapshot') is distinct from 'string'
      or member_value->>'linkedinUrlSnapshot' is distinct from 'https://www.'||private.normalize_linkedin_url(member_value->>'linkedinUrlSnapshot') then
      return query select 'invalid_request'::text,null::jsonb; return;
    end if;
  end loop;
  if (select pg_catalog.count(distinct value->>'membershipId') from pg_catalog.jsonb_array_elements(p_members))<>pg_catalog.jsonb_array_length(p_members)
    or exists(select 1 from app.file_artifacts where id=p_artifact_id or (bucket='heyreach-exports' and object_path=p_object_path)) then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  if scope_value->>'kind'='batch' then
    perform 1 from app.campaign_publication_batches where id=(scope_value->>'batchId')::uuid and campaign_id=campaign_record.id for share;
    if not found then return query select 'invalid_request'::text,null::jsonb; return; end if;
  end if;
  -- Lock the whole campaign's existing people before descendant rows: a member
  -- becoming eligible during an await must be included in the complete recheck.
  person_ids:=array(select distinct person_id from app.campaign_memberships where campaign_id=campaign_record.id order by person_id);
  perform 1 from app.people where id=any(person_ids) order by id for no key update;
  -- export_rows' candidacy FK takes KEY SHARE implicitly; acquire it before the
  -- membership rank, even though export never changes candidate pipeline state.
  perform 1 from app.candidacies where id in(select candidacy_id from app.campaign_memberships where campaign_id=campaign_record.id) order by id for key share;
  perform 1 from app.campaign_memberships where campaign_id=campaign_record.id order by id for no key update;
  locked_person_ids:=array(select distinct person_id from app.campaign_memberships where campaign_id=campaign_record.id order by person_id);
  if person_ids is distinct from locked_person_ids then raise exception using errcode='40001',message='export person identity changed'; end if;
  if scope_value->>'kind'='member' and not exists(select 1 from private.heyreach_export_population(campaign_record.id,scope_value)) then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('membershipId',candidate.membership_id,'linkedinUrlSnapshot',candidate.linkedin_url)
    order by candidate.membership_id),'[]'::jsonb) into current_members
    from private.heyreach_export_population(campaign_record.id,scope_value) as candidate where candidate.linkedin_url is not null;
  if current_members='[]'::jsonb then return query select 'nothing_to_export'::text,null::jsonb; return; end if;
  if current_members<>p_members then return query select 'stale_selection'::text,null::jsonb; return; end if;
  insert into app.file_artifacts(id,bucket,object_path,purpose,company_id,role_id,original_filename,media_type,size_bytes,sha256,retention_class,uploaded_by_member_id,scan_status)
    values(p_artifact_id,'heyreach-exports',p_object_path,'heyreach_export',company_id_value,p_role_id,'heyreach-v1.csv','text/csv',p_size_bytes,p_sha256,'engagement',p_member_id,'succeeded');
  insert into app.exports(id,type,company_id,role_id,campaign_id,file_artifact_id,format_version,created_by_member_id,idempotency_key,request_hash)
    values(export_id_value,'heyreach_candidates',company_id_value,p_role_id,campaign_record.id,p_artifact_id,1,p_member_id,p_key,request_hash_value);
  insert into app.export_rows(export_id,campaign_id,row_number,candidacy_id,campaign_membership_id,linkedin_url_snapshot)
    select export_id_value,campaign_record.id,selected.ordinality::integer,membership.candidacy_id,membership.id,selected.value->>'linkedinUrlSnapshot'
    from pg_catalog.jsonb_array_elements(current_members) with ordinality as selected(value,ordinality)
    join app.campaign_memberships as membership on membership.id=(selected.value->>'membershipId')::uuid;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
    values('campaign.members_exported','export',export_id_value,'member',p_member_id,p_correlation_id,
      pg_catalog.jsonb_build_object('companyId',company_id_value,'roleId',p_role_id,'exportId',export_id_value,'rowCount',pg_catalog.jsonb_array_length(current_members)),pg_catalog.transaction_timestamp());
  return query select 'created'::text,private.heyreach_export_receipt(export_id_value,scope_value);
exception when unique_violation then
  -- A fresh artifact identity collision rolls this entire function's writes back.
  return query select 'invalid_request'::text,null::jsonb;
end
$function$;

create function private.load_heyreach_export_download(p_member_id uuid,p_auth_user_id uuid,p_role_id uuid,p_export_id uuid)
returns table(outcome text,descriptor_json jsonb)
language plpgsql stable security definer set search_path=''
as $function$
declare descriptor jsonb;
begin
  if not exists(select 1 from app.members where id=p_member_id and auth_user_id=p_auth_user_id and status='active') then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  if p_role_id is null or p_export_id is null then return query select 'invalid_request'::text,null::jsonb; return; end if;
  select pg_catalog.jsonb_build_object('exportId',export.id,'companyId',export.company_id,'roleId',export.role_id,'formatVersion',export.format_version,
    'artifact',pg_catalog.jsonb_build_object('artifactId',artifact.id,'objectPath',artifact.object_path,'sha256',artifact.sha256,'sizeBytes',artifact.size_bytes)) into descriptor
  from app.exports as export join app.roles as role on role.id=export.role_id and role.company_id=export.company_id
  join app.file_artifacts as artifact on artifact.id=export.file_artifact_id and artifact.role_id=export.role_id and artifact.company_id=export.company_id
  where export.id=p_export_id and export.role_id=p_role_id and export.type='heyreach_candidates' and export.format_version=1
    and artifact.bucket='heyreach-exports' and artifact.purpose='heyreach_export' and artifact.deleted_at is null;
  if descriptor is null then return query select 'not_found'::text,null::jsonb; return; end if;
  return query select 'loaded'::text,descriptor;
end
$function$;

create function private.load_heyreach_exports(p_member_id uuid,p_auth_user_id uuid,p_role_id uuid)
returns table(outcome text,row_json jsonb)
language plpgsql stable security definer set search_path=''
as $function$
begin
  if not exists(select 1 from app.members where id=p_member_id and auth_user_id=p_auth_user_id and status='active') then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  if p_role_id is null then return query select 'invalid_request'::text,null::jsonb; return; end if;
  if not exists(select 1 from app.roles where id=p_role_id) then return query select 'role_not_found'::text,null::jsonb; return; end if;
  return query select 'loaded'::text,null::jsonb;
  return query select 'loaded'::text,pg_catalog.jsonb_build_object('exportId',export.id,'createdAt',export.created_at,'createdByName',member.display_name,
    'rowCount',(select pg_catalog.count(*) from app.export_rows as row where row.export_id=export.id),'formatVersion',export.format_version,
    'fileArtifactId',artifact.id,'objectPath',artifact.object_path)
  from app.exports as export join app.file_artifacts as artifact on artifact.id=export.file_artifact_id
    and artifact.role_id=export.role_id and artifact.company_id=export.company_id
  left join app.members as member on member.id=export.created_by_member_id
  where export.role_id=p_role_id and export.type='heyreach_candidates' and export.format_version=1
    and artifact.bucket='heyreach-exports' and artifact.purpose='heyreach_export' and artifact.deleted_at is null
  order by export.created_at desc,export.id desc;
end
$function$;

-- The subject arrives as p_auth_user_id rather than being re-derived in-body, matching
-- authorize_intake_transcript_object. This body is security definer owned by provena_migrator,
-- which holds no usage on schema auth, so an in-body auth.uid() raises permission denied and the
-- bucket authorizes nothing. The storage.objects policies are the only reachable callers -- they
-- pass auth.uid() literally -- because authenticated has EXECUTE but no usage on schema private.
create function private.authorize_heyreach_export_object(p_auth_user_id uuid,p_object_path text,p_operation text)
returns boolean language plpgsql stable security definer set search_path=''
as $function$
declare company_id_value uuid; role_id_value uuid; artifact_id_value uuid;
begin
  if p_auth_user_id is null or p_operation is null or p_operation not in('insert','select')
    or p_object_path is null or p_object_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/heyreach-v1[.]csv$' then return false; end if;
  company_id_value:=pg_catalog.split_part(p_object_path,'/',1)::uuid;
  role_id_value:=pg_catalog.split_part(p_object_path,'/',2)::uuid;
  artifact_id_value:=pg_catalog.split_part(p_object_path,'/',3)::uuid;
  if not exists(select 1 from app.members as member join app.roles as role on role.id=role_id_value and role.company_id=company_id_value
    join app.companies as company on company.id=role.company_id where member.auth_user_id=p_auth_user_id and member.status='active') then return false; end if;
  if p_operation='insert' then
    return exists(select 1 from app.roles as role join app.companies as company on company.id=role.company_id
      join app.campaigns as campaign on campaign.role_id=role.id
      where role.id=role_id_value and role.status<>'archived' and company.status='active' and campaign.status<>'archived')
      and not exists(select 1 from app.file_artifacts where id=artifact_id_value or (bucket='heyreach-exports' and object_path=p_object_path));
  end if;
  return exists(select 1 from app.file_artifacts as artifact join app.exports as export on export.file_artifact_id=artifact.id
    and export.company_id=artifact.company_id and export.role_id=artifact.role_id
    where artifact.id=artifact_id_value and artifact.company_id=company_id_value and artifact.role_id=role_id_value
      and artifact.bucket='heyreach-exports' and artifact.object_path=p_object_path and artifact.purpose='heyreach_export'
      and artifact.deleted_at is null and export.type='heyreach_candidates' and export.format_version=1);
end
$function$;

create or replace function private.load_campaign_members(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_offset integer, p_limit integer
)
returns table(outcome text, row_json jsonb, summary_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  company_id_value uuid;
  archived boolean;
  campaign_id_value uuid;
  campaign_status_value app.campaign_status;
  total integer;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb; return;
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'invalid publication page';
  end if;
  select role.company_id, role.status = 'archived'::app.role_status into company_id_value, archived
    from app.roles as role join app.companies as company on company.id = role.company_id where role.id = p_role_id;
  if not found then return query select 'role_not_found'::text, null::jsonb, null::jsonb; return; end if;
  select campaign.id, campaign.status into campaign_id_value, campaign_status_value
    from app.campaigns as campaign where campaign.role_id = p_role_id;
  select pg_catalog.count(*)::integer into total from app.campaign_memberships as membership
    where membership.campaign_id = campaign_id_value;
  return query select 'loaded'::text, null::jsonb, pg_catalog.jsonb_build_object(
    'companyId', company_id_value, 'roleId', p_role_id, 'campaignId', campaign_id_value,
    'campaignStatus', campaign_status_value, 'roleArchived', archived,
    'statusCounts', private.campaign_member_status_counts(campaign_id_value, null),
    'totalMembers', total, 'offset', p_offset, 'limit', p_limit,
    'pageCount', (total + p_limit - 1) / p_limit,
    -- Internal full-scope operands contain IDs/state only. The adapter joins
    -- sibling refinements here, never derives whole-Role buckets from one page.
    'members', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'membershipId', membership.id, 'status', membership.status, 'blockedReason', membership.blocked_reason)
      order by membership.id) from app.campaign_memberships as membership
      where membership.campaign_id = campaign_id_value), '[]'::jsonb));
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'membershipId', membership.id, 'candidacyId', membership.candidacy_id, 'personId', person.id,
    'fullName', person.full_name, 'currentTitle', person.current_title, 'currentCompanyName', person.current_company_name,
    'status', membership.status, 'blockedReason', membership.blocked_reason,
    'publishedAt', membership.published_at, 'enrichmentCompletedAt', membership.enrichment_completed_at,
    'linkedinOnlyAt', membership.linkedin_only_at, 'batchId', batch.id, 'batchConfirmedAt', batch.confirmed_at,
    'exportedAt', exported.at, 'otherRoleTitle', other_role.title), null::jsonb
    from app.campaign_memberships as membership join app.people as person on person.id = membership.person_id
    join app.campaign_publication_batches as batch on batch.id = membership.publication_batch_id
    left join lateral (
      select role.title from app.campaign_memberships as other_membership
      join app.roles as role on role.id = other_membership.role_id
      where other_membership.person_id = person.id and role.company_id = company_id_value and role.id <> p_role_id
      order by other_membership.published_at desc, other_membership.id desc limit 1
    ) as other_role on true
    left join lateral (
      select pg_catalog.max(export.created_at) as at
      from app.export_rows as row join app.exports as export on export.id=row.export_id and export.campaign_id=row.campaign_id
      join app.file_artifacts as artifact on artifact.id=export.file_artifact_id and artifact.company_id=export.company_id and artifact.role_id=export.role_id
      where row.campaign_membership_id=membership.id and export.role_id=p_role_id and export.company_id=company_id_value
        and export.type='heyreach_candidates' and export.format_version=1 and artifact.bucket='heyreach-exports'
        and artifact.purpose='heyreach_export' and artifact.deleted_at is null
    ) as exported on true
    where membership.campaign_id = campaign_id_value
    -- M6 composes export facts globally before paging. One aggregate row per
    -- membership preserves counts/cardinality across explicit repeat exports.
    -- M7/M13 retain this reader when adding their own factual refinements.
    order by batch.confirmed_at desc, batch.id desc,
      case membership.status
        when 'blocked' then 0
        when 'pending_enrichment' then 1
        when 'linkedin_only' then 2
        when 'email_eligible' then 3
        when 'enrolled' then 4
        when 'completed' then 5
      end,
      case when membership.status='linkedin_only' and exported.at is not null then 1 else 0 end,
      pg_catalog.lower(pg_catalog.btrim(person.full_name) collate pg_catalog."unicode") collate pg_catalog."C",
      membership.id
    offset p_offset limit p_limit;
end
$function$;

comment on function private.create_heyreach_export(uuid,uuid,uuid,jsonb,jsonb,uuid,text,text,bigint,uuid,uuid) is
  'Active-Member immutable CSV metadata commit; campaign-serialized replay precedes eligibility and exact membership/URL comparison. No Storage network or object deletion.';
comment on function private.authorize_heyreach_export_object(uuid,text,text) is
  'Authenticated operation-specific private CSV object authorization: fresh INSERT before commit; committed same-Role SELECT including archived history. No UPDATE or DELETE.';
comment on column app.exports.idempotency_key is 'Campaign-scoped request identity, independent of the fresh immutable artifact UUID.';
comment on column app.exports.request_hash is 'SHA256 of compact canonical formatVersion/Role/scope JSON; excludes current selection and artifact identity.';

revoke all privileges on function private.protect_heyreach_export_artifact(),private.heyreach_export_scope(jsonb),
  private.heyreach_export_request_hash(uuid,jsonb),private.heyreach_export_population(uuid,jsonb),private.heyreach_export_receipt(uuid,jsonb),
  private.load_heyreach_export_replay(uuid,uuid,uuid,jsonb,uuid),private.load_heyreach_export_candidates(uuid,uuid,uuid,jsonb),
  private.create_heyreach_export(uuid,uuid,uuid,jsonb,jsonb,uuid,text,text,bigint,uuid,uuid),
  private.load_heyreach_export_download(uuid,uuid,uuid,uuid),private.load_heyreach_exports(uuid,uuid,uuid),
  private.authorize_heyreach_export_object(uuid,text,text)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_heyreach_export_replay(uuid,uuid,uuid,jsonb,uuid),
  private.load_heyreach_export_candidates(uuid,uuid,uuid,jsonb),
  private.create_heyreach_export(uuid,uuid,uuid,jsonb,jsonb,uuid,text,text,bigint,uuid,uuid),
  private.load_heyreach_export_download(uuid,uuid,uuid,uuid),private.load_heyreach_exports(uuid,uuid,uuid)
to provena_web;
grant execute on function private.authorize_heyreach_export_object(uuid,text,text) to authenticated;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260907103253','20260907053807',null);
reset search_path;
reset role;

create policy heyreach_exports_member_insert on storage.objects for insert to authenticated
with check(bucket_id='heyreach-exports' and private.authorize_heyreach_export_object(auth.uid(),name,'insert'));
create policy heyreach_exports_member_select on storage.objects for select to authenticated
using(bucket_id='heyreach-exports' and private.authorize_heyreach_export_object(auth.uid(),name,'select'));

commit;
