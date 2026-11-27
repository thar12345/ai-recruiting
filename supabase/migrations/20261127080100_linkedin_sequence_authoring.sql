begin;
  set local lock_timeout = '5s';
  set local statement_timeout = '60s';
  set role provena_migrator;
  set search_path = '';
  create function private.valid_linkedin_sequence_text(p_text text,p_limit integer) returns boolean language sql immutable security definer set search_path = '' as $f$
  select p_text is not null
  and pg_catalog.btrim(p_text, E' \t\n\r\f' || pg_catalog.chr(11) || pg_catalog.chr(160) || pg_catalog.chr(65279) || pg_catalog.chr(5760) || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195) || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199) || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202) || pg_catalog.chr(8232) || pg_catalog.chr(8233) || pg_catalog.chr(8239) || pg_catalog.chr(8287) || pg_catalog.chr(12288)) <> ''
  and pg_catalog.length(p_text) + (select pg_catalog.count(*)
  from pg_catalog.regexp_split_to_table(p_text,'') ch
  where pg_catalog.octet_length(ch)=4) <= p_limit
  and p_text !~* '</?[a-z][^>]*>|<!--(.|\n)*?-->'
  and pg_catalog.regexp_replace(p_text,'\{(first_name|sender_first_name|sender_title|role_title|company_name)\}','','g') !~ '[{}]'
  $f$;
  comment on function private.valid_linkedin_sequence_text(text,integer) is 'Shared storage guard for registered tokens, plain text and UTF-16 configuration bounds.';
  revoke all on function private.valid_linkedin_sequence_text(text,integer)
  from public, anon, authenticated, service_role, provena_web, provena_worker;
  create table app.linkedin_sequence_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null references app.campaigns(id) on delete restrict,
  version_number integer not null,
  connection_note text not null,
  recruiting_message text not null,
  origin text not null,
  restored_from_version_id uuid references app.linkedin_sequence_versions(id) on delete restrict,
  created_by_member_id uuid not null references app.members(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_sequence_versions_pkey primary key(id),
  constraint linkedin_sequence_versions_campaign_number_key unique(campaign_id,version_number),
  constraint linkedin_sequence_versions_campaign_id_key unique(campaign_id,id),
  constraint linkedin_sequence_versions_number_check check(version_number > 0),
  constraint linkedin_sequence_versions_copy_check check(private.valid_linkedin_sequence_text(connection_note,300)
  and private.valid_linkedin_sequence_text(recruiting_message,8000)),
  constraint linkedin_sequence_versions_origin_check check((origin = 'cpl_edited'
  and restored_from_version_id is null)
  or (origin = 'restored'
  and restored_from_version_id is not null))
  );
  comment on table app.linkedin_sequence_versions is 'Immutable CPL-authored LinkedIn copy. Writes pass through save_linkedin_sequence.';
  create table app.linkedin_sequence_sender_contexts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null references app.campaigns(id) on delete restrict,
  physical_sender_id uuid not null,
  first_name text not null,
  title text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_sequence_sender_contexts_pkey primary key(id),
  constraint linkedin_sequence_sender_contexts_campaign_id_key unique(campaign_id,id),
  constraint linkedin_sequence_sender_contexts_name_check check(pg_catalog.btrim(first_name) <> '')
  );
  comment on table app.linkedin_sequence_sender_contexts is 'Immutable verified sender rendering context. No client-writable installation door; verified account onboarding must install it.';
  comment on column app.linkedin_sequence_sender_contexts.physical_sender_id is 'Canonical physical sender identity supplied only by verified onboarding.';
  create table app.linkedin_sequence_reviews (
  id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null references app.campaigns(id) on delete restrict,
  version_id uuid not null,
  sender_context_id uuid not null,
  reviewed_by_member_id uuid not null references app.members(id) on delete restrict,
  reviewed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_sequence_reviews_pkey primary key(id),
  constraint linkedin_sequence_reviews_campaign_id_key unique(campaign_id,id),
  constraint linkedin_sequence_reviews_version_fkey foreign key(campaign_id,version_id) references app.linkedin_sequence_versions(campaign_id,id) on delete restrict,
  constraint linkedin_sequence_reviews_sender_fkey foreign key(campaign_id,sender_context_id) references app.linkedin_sequence_sender_contexts(campaign_id,id) on delete restrict
  );
  comment on table app.linkedin_sequence_reviews is 'Append-only exact version and sender attestation history, distinct from email approval.';
  create table app.linkedin_sequence_states (
  campaign_id uuid not null references app.campaigns(id) on delete restrict,
  current_version_id uuid,
  current_sender_context_id uuid,
  reviewed_id uuid,
  lock_version bigint not null default 0,
  constraint linkedin_sequence_states_pkey primary key(campaign_id),
  constraint linkedin_sequence_states_lock_check check(lock_version >= 0),
  constraint linkedin_sequence_states_version_key unique(campaign_id,current_version_id),
  constraint linkedin_sequence_states_sender_key unique(campaign_id,current_sender_context_id),
  constraint linkedin_sequence_states_review_key unique(campaign_id,reviewed_id),
  constraint linkedin_sequence_states_version_fkey foreign key(campaign_id,current_version_id) references app.linkedin_sequence_versions(campaign_id,id) on delete restrict,
  constraint linkedin_sequence_states_sender_fkey foreign key(campaign_id,current_sender_context_id) references app.linkedin_sequence_sender_contexts(campaign_id,id) on delete restrict,
  constraint linkedin_sequence_states_review_fkey foreign key(campaign_id,reviewed_id) references app.linkedin_sequence_reviews(campaign_id,id) on delete restrict
  );
  comment on table app.linkedin_sequence_states is 'Independent LinkedIn copy and review pointers under the shared role campaign. Email lifecycle is not changed.';
  do $tables$
  declare
  table_name text;
begin
  foreach table_name in array array['linkedin_sequence_versions','linkedin_sequence_sender_contexts','linkedin_sequence_reviews','linkedin_sequence_states'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)',table_name);
  end loop;
end
$tables$;
  create function private.guard_linkedin_sequence_history() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  raise exception 'LinkedIn history is immutable';
end
$f$;
comment on function private.guard_linkedin_sequence_history() is 'Prevent rewriting reviewed copy, sender context and attestation history.';
revoke all on function private.guard_linkedin_sequence_history()
from public, anon, authenticated, service_role, provena_web, provena_worker;
create trigger linkedin_sequence_versions_immutable before update
or delete on app.linkedin_sequence_versions for each row execute function private.guard_linkedin_sequence_history();
create trigger linkedin_sequence_sender_contexts_immutable before update
or delete on app.linkedin_sequence_sender_contexts for each row execute function private.guard_linkedin_sequence_history();
create trigger linkedin_sequence_reviews_immutable before update
or delete on app.linkedin_sequence_reviews for each row execute function private.guard_linkedin_sequence_history();
create function private.load_linkedin_sequence(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid)
  returns jsonb language plpgsql stable security definer set search_path = '' as $f$
  declare
  campaign_row app.campaigns%rowtype;
  sequence_state app.linkedin_sequence_states%rowtype;
  v jsonb;
  current_version_document jsonb;
  reviewed_version_document jsonb;
  sender jsonb;
begin
  if not exists(select 1
  from app.members
  where id=p_actor_member_id
  and auth_user_id=p_actor_auth_user_id
  and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if not exists(select 1
  from app.roles r
  join app.companies co on co.id=r.company_id
  where r.id=p_role_id
  and r.status <> 'archived'
  and co.status='active') then
    return pg_catalog.jsonb_build_object('outcome','role_not_found');
  end if;
  select * into campaign_row
  from app.campaigns
  where role_id=p_role_id;
  select * into sequence_state
  from app.linkedin_sequence_states
  where campaign_id=campaign_row.id;
  select coalesce(pg_catalog.jsonb_agg(q.document
  order by q.number desc),'[]'::jsonb) into v
  from (
  select ver.version_number as number, pg_catalog.jsonb_build_object('id',ver.id,'versionNumber',ver.version_number,'connectionNote',ver.connection_note,'recruitingMessage',ver.recruiting_message,'origin',ver.origin,'restoredFromVersionId',ver.restored_from_version_id,'createdAt',ver.created_at,'authorName',m.display_name) as document
  from app.linkedin_sequence_versions ver
  left join app.members m on m.id=ver.created_by_member_id
  where ver.campaign_id=campaign_row.id
  order by ver.version_number desc
  limit 51
  ) q;
  select entry into current_version_document
  from pg_catalog.jsonb_array_elements(v) entry
  where entry->>'id'=sequence_state.current_version_id::text;
  -- Reviewed reviewed_copy can be older than the bounded history window.
  select pg_catalog.jsonb_build_object('id',ver.id,'versionNumber',ver.version_number,'connectionNote',ver.connection_note,'recruitingMessage',ver.recruiting_message,'origin',ver.origin,'restoredFromVersionId',ver.restored_from_version_id,'createdAt',ver.created_at,'authorName',m.display_name) into reviewed_version_document
  from app.linkedin_sequence_reviews rev
  join app.linkedin_sequence_versions ver on ver.id=rev.version_id
  left join app.members m on m.id=ver.created_by_member_id
  where rev.id=sequence_state.reviewed_id;
  select pg_catalog.jsonb_build_object('id',ctx.id,'firstName',ctx.first_name,'title',ctx.title) into sender
  from app.linkedin_sequence_sender_contexts ctx
  where ctx.id=sequence_state.current_sender_context_id;
  return pg_catalog.jsonb_build_object('outcome','loaded','snapshot',pg_catalog.jsonb_build_object('campaignId',campaign_row.id,'currentVersionId',sequence_state.current_version_id,'reviewedVersionId',case when exists(select 1
  from app.linkedin_sequence_reviews rev
  where rev.id=sequence_state.reviewed_id
  and rev.sender_context_id=sequence_state.current_sender_context_id) then
    reviewed_version_document->>'id'
  else
    null end,'lockVersion',sequence_state.lock_version::text,'currentVersion',current_version_document,'reviewedVersion',reviewed_version_document,'versions',v,'hasMore',pg_catalog.jsonb_array_length(v)>50,'sender',sender));
end
$f$;
comment on function private.load_linkedin_sequence(uuid,uuid,uuid) is 'Scoped CPL authoring snapshot with bounded immutable history and pinned reviewed copy.';
create function private.save_linkedin_sequence(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_expected_lock_version bigint,p_expected_current_version_id uuid,p_connection_note text,p_recruiting_message text,p_restored_from_version_id uuid,p_idempotency_key text,p_correlation_id uuid)
  returns jsonb language plpgsql volatile security definer set search_path = '' as $f$
  declare
  campaign_row app.campaigns%rowtype;
  sequence_state app.linkedin_sequence_states%rowtype;
  source_version app.linkedin_sequence_versions%rowtype;
  connection_note_text text := p_connection_note;
  recruiting_message_text text := p_recruiting_message;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  next_version_number integer;
  request_hash_value text;
  prior app.idempotency_records%rowtype;
  result jsonb;
  receipt_scope text;
begin
  if not exists(select 1
  from app.members
  where id=p_actor_member_id
  and auth_user_id=p_actor_auth_user_id
  and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if not exists(select 1
  from app.roles r
  join app.companies co on co.id=r.company_id
  where r.id=p_role_id
  and r.status <> 'archived'
  and co.status='active') then
    return pg_catalog.jsonb_build_object('outcome','role_not_found');
  end if;
  if p_idempotency_key is null
  or pg_catalog.btrim(p_idempotency_key)=''
  or pg_catalog.length(p_idempotency_key)>200
  or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||p_role_id::text,0));
  perform 1
  from app.roles r
  join app.companies co on co.id=r.company_id
  where r.id=p_role_id
  and r.status <> 'archived'
  and co.status='active' for update of co,r;
  if not found then
    return pg_catalog.jsonb_build_object('outcome','role_not_found');
  end if;
  receipt_scope := 'linkedin.save:'||p_actor_member_id::text||':'||p_role_id::text;
  request_hash_value := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_role_id,p_expected_lock_version,p_expected_current_version_id,connection_note_text,recruiting_message_text,p_restored_from_version_id)::text,'UTF8')),'hex');
  select * into prior
  from app.idempotency_records
  where app.idempotency_records.scope=receipt_scope
  and idempotency_key=p_idempotency_key for update;
  if found then
    if prior.request_hash <> request_hash_value then
      return pg_catalog.jsonb_build_object('outcome','conflict');
    end if;
    return prior.response_json || pg_catalog.jsonb_build_object('outcome','replayed');
  end if;
  if p_restored_from_version_id is null
  and (not private.valid_linkedin_sequence_text(connection_note_text,300)
  or not private.valid_linkedin_sequence_text(recruiting_message_text,8000)) then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  if p_restored_from_version_id is not null
  and not exists(select 1
  from app.linkedin_sequence_versions v
  join app.campaigns cp on cp.id=v.campaign_id
  where v.id=p_restored_from_version_id
  and cp.role_id=p_role_id) then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  select * into campaign_row
  from app.campaigns
  where role_id=p_role_id for update;
  if campaign_row.status='archived' then
    return pg_catalog.jsonb_build_object('outcome','campaign_locked');
  end if;
  if campaign_row.id is null then
    if p_expected_lock_version is not null
    or p_expected_current_version_id is not null then
      return pg_catalog.jsonb_build_object('outcome','conflict');
    end if;
    insert into app.campaigns(company_id,role_id,status,created_by_member_id) select company_id,id,'draft',p_actor_member_id
    from app.roles
    where id=p_role_id
    returning * into campaign_row;
  end if;
  insert into app.linkedin_sequence_states(campaign_id)
  values(campaign_row.id)
  on conflict do nothing;
  select * into sequence_state
  from app.linkedin_sequence_states
  where campaign_id=campaign_row.id for update;
  if sequence_state.current_version_id is distinct
  from p_expected_current_version_id
  or (sequence_state.lock_version <> coalesce(p_expected_lock_version,0)) then
    return pg_catalog.jsonb_build_object('outcome','conflict');
  end if;
  if p_restored_from_version_id is not null then
    if campaign_row.status='launched' then
      return pg_catalog.jsonb_build_object('outcome','campaign_locked');
    end if;
    select * into source_version
    from app.linkedin_sequence_versions
    where id=p_restored_from_version_id
    and campaign_id=campaign_row.id;
    if not found then
      return pg_catalog.jsonb_build_object('outcome','invalid_request');
    end if;
    connection_note_text := source_version.connection_note;
    recruiting_message_text := source_version.recruiting_message;
  end if;
  if not private.valid_linkedin_sequence_text(connection_note_text,300)
  or not private.valid_linkedin_sequence_text(recruiting_message_text,8000) then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  select * into source_version
  from app.linkedin_sequence_versions
  where id=sequence_state.current_version_id;
  if p_restored_from_version_id is null
  and source_version.connection_note=connection_note_text
  and source_version.recruiting_message=recruiting_message_text then
    result := pg_catalog.jsonb_build_object('outcome','unchanged','campaignId',campaign_row.id,'versionId',source_version.id,'versionNumber',source_version.version_number,'lockVersion',sequence_state.lock_version::text);
    insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
    values(receipt_scope,p_idempotency_key,request_hash_value,'completed','linkedin_sequence_version',source_version.id,result,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '7 days');
    return result;
  end if;
  select coalesce(pg_catalog.max(version_number),0)+1 into next_version_number
  from app.linkedin_sequence_versions
  where campaign_id=campaign_row.id;
  insert into app.linkedin_sequence_versions(id,campaign_id,version_number,connection_note,recruiting_message,origin,restored_from_version_id,created_by_member_id)
  values(new_version_id,campaign_row.id,next_version_number,connection_note_text,recruiting_message_text,case when p_restored_from_version_id is null then
    'cpl_edited'
  else
    'restored' end,p_restored_from_version_id,p_actor_member_id);
    update app.linkedin_sequence_states set current_version_id=new_version_id,lock_version=lock_version+1
    where campaign_id=campaign_row.id
    returning * into sequence_state;
    result := pg_catalog.jsonb_build_object('outcome','saved','campaignId',campaign_row.id,'versionId',new_version_id,'versionNumber',next_version_number,'lockVersion',sequence_state.lock_version::text);
    insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
    values(receipt_scope,p_idempotency_key,request_hash_value,'completed','linkedin_sequence_version',new_version_id,result,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '7 days');
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
    values('linkedin.sequence_saved','campaign',campaign_row.id,'member',p_actor_member_id,p_correlation_id,pg_catalog.jsonb_build_object('versionId',new_version_id),pg_catalog.transaction_timestamp());
    return result;
end
$f$;
comment on function private.save_linkedin_sequence(uuid,uuid,uuid,bigint,uuid,text,text,uuid,text,uuid) is 'Append or restore role LinkedIn copy under CAS and actor-scoped full request idempotency.';
create function private.review_linkedin_sequence(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_expected_current_version_id uuid,p_expected_lock_version bigint,p_expected_sender_context_id uuid)
  returns jsonb language plpgsql volatile security definer set search_path = '' as $f$
  declare
  campaign_row app.campaigns%rowtype;
  sequence_state app.linkedin_sequence_states%rowtype;
  new_review_id uuid;
  reviewed_copy app.linkedin_sequence_versions%rowtype;
  sender app.linkedin_sequence_sender_contexts%rowtype;
  value_row record;
  note_text text;
  message_text text;
begin
  if not exists(select 1
  from app.members
  where id=p_actor_member_id
  and auth_user_id=p_actor_auth_user_id
  and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if not exists(select 1
  from app.roles r
  join app.companies co on co.id=r.company_id
  where r.id=p_role_id
  and r.status <> 'archived'
  and co.status='active') then
    return pg_catalog.jsonb_build_object('outcome','role_not_found');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||p_role_id::text,0));
  perform 1
  from app.roles r
  join app.companies co on co.id=r.company_id
  where r.id=p_role_id
  and r.status <> 'archived'
  and co.status='active' for update of co,r;
  if not found then
    return pg_catalog.jsonb_build_object('outcome','role_not_found');
  end if;
  select * into campaign_row
  from app.campaigns
  where role_id=p_role_id;
  select * into sequence_state
  from app.linkedin_sequence_states
  where campaign_id=campaign_row.id for update;
  if sequence_state.current_version_id is null
  or sequence_state.current_version_id is distinct
  from p_expected_current_version_id
  or sequence_state.lock_version is distinct
  from p_expected_lock_version then
    return pg_catalog.jsonb_build_object('outcome','conflict');
  end if;
  if sequence_state.current_sender_context_id is null then
    return pg_catalog.jsonb_build_object('outcome','sender_unavailable');
  end if;
  if sequence_state.current_sender_context_id is distinct
  from p_expected_sender_context_id then
    return pg_catalog.jsonb_build_object('outcome','conflict');
  end if;
  select * into reviewed_copy
  from app.linkedin_sequence_versions
  where id=sequence_state.current_version_id;
  select * into sender
  from app.linkedin_sequence_sender_contexts
  where id=sequence_state.current_sender_context_id;
  note_text := reviewed_copy.connection_note;
  message_text := reviewed_copy.recruiting_message;
  for value_row in
  select '{sender_first_name}' as token, sender.first_name as value
  union all select '{sender_title}', sender.title
  union all select '{role_title}', r.title
  from app.roles r
  where r.id=p_role_id
  union all select '{company_name}', co.name
  from app.companies co
  where co.id=campaign_row.company_id
  loop
  if pg_catalog.strpos(note_text,value_row.token)>0
  or pg_catalog.strpos(message_text,value_row.token)>0 then
    if value_row.value is null
    or not private.valid_linkedin_sequence_text(value_row.value,8000)
    or value_row.value ~ '[{}]' then
      return pg_catalog.jsonb_build_object('outcome','sender_unavailable');
    end if;
    note_text := pg_catalog.replace(note_text,value_row.token,value_row.value);
    message_text := pg_catalog.replace(message_text,value_row.token,value_row.value);
  end if;
  end loop;
  if not private.valid_linkedin_sequence_text(note_text,300)
  or not private.valid_linkedin_sequence_text(message_text,8000) then
    return pg_catalog.jsonb_build_object('outcome','sender_unavailable');
  end if;
  if exists(select 1
  from app.linkedin_sequence_reviews
  where id=sequence_state.reviewed_id
  and version_id=sequence_state.current_version_id
  and sender_context_id=sequence_state.current_sender_context_id) then
    return pg_catalog.jsonb_build_object('outcome','reviewed');
  end if;
  insert into app.linkedin_sequence_reviews(campaign_id,version_id,sender_context_id,reviewed_by_member_id)
  values(campaign_row.id,sequence_state.current_version_id,sequence_state.current_sender_context_id,p_actor_member_id)
  returning id into new_review_id;
  update app.linkedin_sequence_states set reviewed_id=new_review_id,lock_version=lock_version+1
  where campaign_id=campaign_row.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,after_json,occurred_at)
  values('linkedin.sequence_reviewed','campaign',campaign_row.id,'member',p_actor_member_id,pg_catalog.jsonb_build_object('reviewId',new_review_id),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','reviewed');
end
$f$;
comment on function private.review_linkedin_sequence(uuid,uuid,uuid,uuid,bigint,uuid) is 'Attest the exact current LinkedIn copy with the installed trusted sender context. No send authority is granted.';
do $doors$
declare
sig text;
begin
  foreach sig in array array['private.load_linkedin_sequence(uuid,uuid,uuid)','private.save_linkedin_sequence(uuid,uuid,uuid,bigint,uuid,text,text,uuid,text,uuid)','private.review_linkedin_sequence(uuid,uuid,uuid,uuid,bigint,uuid)'] loop
    execute 'revoke all on function '||sig||' from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup';
    execute 'grant execute on function '||sig||' to provena_web';
  end loop;
end
$doors$;
do $check$
begin
  if pg_catalog.to_regprocedure('private.save_linkedin_sequence(uuid,uuid,uuid,bigint,uuid,text,text,uuid,text,uuid)') is null then
    raise exception 'LinkedIn authoring door missing';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261127080100','20261117030958',null);
reset search_path;
reset role;
commit;
