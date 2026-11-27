begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create table app.linkedin_sender_incidents (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  sender_account_id uuid not null,
  episode bigint not null,
  opened_at timestamptz not null default pg_catalog.transaction_timestamp(),
  opened_by text not null,
  resolved_at timestamptz,
  resolution_code text,
  owner_member_id uuid not null,
  owner_lock_version bigint not null default 0,
  owner_changed_at timestamptz,
  owner_changed_by_member_id uuid,
  constraint linkedin_sender_incidents_pkey primary key(id),
  constraint linkedin_sender_incidents_id_company_key unique(id,company_id),
  constraint linkedin_sender_incidents_episode_key unique(sender_account_id,episode),
  constraint linkedin_sender_incidents_account_fkey foreign key(sender_account_id,company_id) references app.linkedin_sender_accounts(id,company_id) on delete restrict,
  constraint linkedin_sender_incidents_owner_fkey foreign key(owner_member_id) references app.members(id) on delete restrict,
  constraint linkedin_sender_incidents_changed_by_fkey foreign key(owner_changed_by_member_id) references app.members(id) on delete restrict,
  constraint linkedin_sender_incidents_episode_check check(episode>0),
  constraint linkedin_sender_incidents_opened_by_check check(opened_by in ('health','attempt','backfill')),
  constraint linkedin_sender_incidents_resolution_check check((resolved_at is null)=(resolution_code is null)
    and (resolution_code is null or resolution_code='verified_reconnected') and (resolved_at is null or resolved_at>=opened_at)),
  constraint linkedin_sender_incidents_owner_version_check check(owner_lock_version>=0),
  constraint linkedin_sender_incidents_owner_change_check check((owner_changed_at is null)=(owner_changed_by_member_id is null)
    and (owner_changed_at is null)=(owner_lock_version=0))
);
-- Unique keys cover the same columns as the scoped composite foreign keys.
-- The account (and the incident) determines its Company, so uniqueness on the
-- pair equals uniqueness on the id, and the Prisma projection stays valid.
create unique index linkedin_sender_incidents_unresolved_key on app.linkedin_sender_incidents(sender_account_id,company_id) where resolved_at is null;
create index linkedin_sender_incidents_company_unresolved_idx on app.linkedin_sender_incidents(company_id,opened_at) where resolved_at is null;
comment on table app.linkedin_sender_incidents is 'One episode per definite LinkedIn sender disconnect, closed only by verified reconnection. Owner changes route Member work; they grant no sending authority and never change the sender account, Role bindings or holds.';
comment on column app.linkedin_sender_incidents.owner_member_id is 'Current incident owner. A new episode inherits the owner of the newest earlier episode, falling back to the account setup owner, which is never rewritten.';
comment on column app.linkedin_sender_incidents.owner_lock_version is 'Compare-and-set version for explicit claim and reassignment.';

alter table app.linkedin_sender_incidents enable row level security;
revoke all on app.linkedin_sender_incidents from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
grant select on app.linkedin_sender_incidents to provena_backup;
create policy backup_select on app.linkedin_sender_incidents for select to provena_backup using (true);

alter table app.operator_tasks
  add column linkedin_sender_incident_id uuid,
  add constraint operator_tasks_linkedin_sender_incident_fkey foreign key(linkedin_sender_incident_id,company_id)
    references app.linkedin_sender_incidents(id,company_id) on delete restrict,
  drop constraint operator_tasks_type_check,
  add constraint operator_tasks_type_check check (type in (
    'role_request_alert','post_approval_intro','pending_client_chase','manual_triage',
    'provider_failure','sending_attention','slack_channel_unhealthy',
    'submission_delivery_failed','client_passed',
    'calcom_booking_ambiguous','candidate_meeting_cancelled','calcom_connection_unhealthy',
    'candidate_not_booked','linkedin_sender_disconnected')),
  add constraint operator_tasks_linkedin_sender_incident_check check (
    (type='linkedin_sender_disconnected')=(linkedin_sender_incident_id is not null)
    and (linkedin_sender_incident_id is null or (company_id is not null and role_id is null and assigned_member_id is not null
      and dedupe_key='linkedin_sender_disconnected:'||linkedin_sender_incident_id::text)));
create unique index operator_tasks_linkedin_sender_incident_key on app.operator_tasks(linkedin_sender_incident_id,company_id) where linkedin_sender_incident_id is not null;
comment on column app.operator_tasks.linkedin_sender_incident_id is 'The LinkedIn sender incident episode a linkedin_sender_disconnected task follows. One task per episode, so dismissal never re-creates work within an episode.';

create index linkedin_role_senders_account_idx on app.linkedin_role_senders(sender_account_id);
create index sequence_enrollments_linkedin_sender_account_idx on app.sequence_enrollments(linkedin_sender_account_id) where linkedin_sender_account_id is not null;

create function private.linkedin_sender_incident_on_status() returns trigger
language plpgsql volatile security definer set search_path = '' as $function$
declare
  incident_row app.linkedin_sender_incidents%rowtype;
  previous_owner uuid;
  previous_episode bigint;
  task_id uuid;
  correlation uuid:=pg_catalog.gen_random_uuid();
begin
  if new.status='disconnected' then
    if exists(select 1 from app.linkedin_sender_incidents where sender_account_id=new.id and resolved_at is null) then return null; end if;
    select owner_member_id,episode into previous_owner,previous_episode from app.linkedin_sender_incidents
    where sender_account_id=new.id order by episode desc limit 1;
    insert into app.linkedin_sender_incidents(company_id,sender_account_id,episode,opened_by,owner_member_id)
    values(new.company_id,new.id,coalesce(previous_episode,0)+1,
      case when new.health_generation=old.health_generation then 'health' else 'attempt' end,
      coalesce(previous_owner,new.owner_member_id))
    on conflict (sender_account_id,company_id) where resolved_at is null do nothing
    returning * into incident_row;
    if incident_row.id is null then return null; end if;
    insert into app.operator_tasks(type,assigned_member_id,company_id,linkedin_sender_incident_id,dedupe_key)
    values('linkedin_sender_disconnected',incident_row.owner_member_id,incident_row.company_id,incident_row.id,
      'linkedin_sender_disconnected:'||incident_row.id::text)
    returning id into task_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.sender_incident_opened','linkedin_sender_incident',incident_row.id,'system',correlation,
      pg_catalog.jsonb_build_object('senderAccountId',new.id,'episode',incident_row.episode,'openedBy',incident_row.opened_by,
        'ownerMemberId',incident_row.owner_member_id,'taskId',task_id),pg_catalog.transaction_timestamp());
  elsif new.status='connected' and new.verified_at>old.verified_at then
    with resolved as (
      update app.linkedin_sender_incidents set resolved_at=pg_catalog.transaction_timestamp(),resolution_code='verified_reconnected'
      where sender_account_id=new.id and resolved_at is null returning id,episode
    ), resolved_audit as (
      insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
      select 'linkedin.sender_incident_resolved','linkedin_sender_incident',resolved.id,'system',correlation,
        pg_catalog.jsonb_build_object('senderAccountId',new.id,'episode',resolved.episode,'resolutionCode','verified_reconnected'),
        pg_catalog.transaction_timestamp() from resolved
    ), completed as (
      update app.operator_tasks task set status='completed',completed_at=pg_catalog.transaction_timestamp()
      from resolved where task.linkedin_sender_incident_id=resolved.id and task.status in ('open','dismissed')
      returning task.id
    )
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    select 'operator_task.completed','operator_task',completed.id,'system',correlation,
      pg_catalog.jsonb_build_object('status','completed','resolutionCode','verified_reconnected'),pg_catalog.transaction_timestamp()
    from completed;
  end if;
  return null;
end
$function$;
comment on function private.linkedin_sender_incident_on_status() is 'Derives sender incident episodes from canonical account state under the settling writer''s account row lock. Only definite disconnects open work and only verified reconnection resolves it; unknown, restricted and claim-time states are no-ops. Guarded inserts, no exception handler.';
create trigger linkedin_sender_accounts_incident_status
after update of status,verified_at on app.linkedin_sender_accounts
for each row when (new.status='disconnected' or (new.status='connected' and new.verified_at>old.verified_at))
execute function private.linkedin_sender_incident_on_status();

create function private.backfill_linkedin_sender_incidents() returns integer
language plpgsql volatile security definer set search_path = '' as $function$
declare opened_count integer;
begin
  with opened as (
    insert into app.linkedin_sender_incidents(company_id,sender_account_id,episode,opened_by,owner_member_id)
    select account.company_id,account.id,coalesce(latest.episode,0)+1,'backfill',coalesce(latest.owner_member_id,account.owner_member_id)
    from app.linkedin_sender_accounts account
    left join lateral (select incident.episode,incident.owner_member_id from app.linkedin_sender_incidents incident
      where incident.sender_account_id=account.id order by incident.episode desc limit 1) latest on true
    where account.status='disconnected'
      and not exists(select 1 from app.linkedin_sender_incidents incident where incident.sender_account_id=account.id and incident.resolved_at is null)
    for update of account
    on conflict (sender_account_id,company_id) where resolved_at is null do nothing
    returning id,company_id,sender_account_id,episode,owner_member_id
  ), tasks as (
    insert into app.operator_tasks(type,assigned_member_id,company_id,linkedin_sender_incident_id,dedupe_key)
    select 'linkedin_sender_disconnected',opened.owner_member_id,opened.company_id,opened.id,'linkedin_sender_disconnected:'||opened.id::text
    from opened returning id,linkedin_sender_incident_id
  ), audited as (
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    select 'linkedin.sender_incident_opened','linkedin_sender_incident',opened.id,'system',pg_catalog.gen_random_uuid(),
      pg_catalog.jsonb_build_object('senderAccountId',opened.sender_account_id,'episode',opened.episode,'openedBy','backfill',
        'ownerMemberId',opened.owner_member_id,'taskId',tasks.id),pg_catalog.transaction_timestamp()
    from opened join tasks on tasks.linkedin_sender_incident_id=opened.id
    returning 1
  )
  select pg_catalog.count(*)::integer into opened_count from audited;
  return opened_count;
end
$function$;
comment on function private.backfill_linkedin_sender_incidents() is 'Opens the next episode and task for every disconnected sender account without an unresolved episode, using the same owner inheritance as the status trigger. Runs once from this migration after the trigger exists; no runtime grant.';
select private.backfill_linkedin_sender_incidents();

create function private.linkedin_member_label(p_member_id uuid) returns text
language sql stable security definer set search_path = '' as $function$
  select coalesce(nullif(pg_catalog.btrim(member.display_name),''),member.email::text) from app.members member where member.id=p_member_id
$function$;

create function private.linkedin_member_is_authorized(p_member_id uuid) returns boolean
language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.members where id=p_member_id and status='active' and auth_user_id is not null)
$function$;

create function private.linkedin_sender_role_is_affected(p_role_id uuid,p_sender_account_id uuid) returns boolean
language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.linkedin_role_senders binding where binding.role_id=p_role_id and binding.sender_account_id=p_sender_account_id)
    or exists(select 1 from app.sequence_enrollments enrollment join app.candidacies candidacy on candidacy.id=enrollment.candidacy_id
      where enrollment.linkedin_sender_account_id=p_sender_account_id and candidacy.role_id=p_role_id)
$function$;

create function private.linkedin_sender_affected_roles(p_sender_account_id uuid,p_company_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $function$
  with affected as (
    select role_row.id,role_row.title,
      exists(select 1 from app.linkedin_role_senders binding where binding.role_id=role_row.id and binding.sender_account_id=p_sender_account_id) as current_binding
    from app.roles role_row
    where role_row.company_id=p_company_id and role_row.status<>'archived'
      and role_row.id in (
        select binding.role_id from app.linkedin_role_senders binding where binding.sender_account_id=p_sender_account_id
        union
        select candidacy.role_id from app.sequence_enrollments enrollment join app.candidacies candidacy on candidacy.id=enrollment.candidacy_id
        where enrollment.linkedin_sender_account_id=p_sender_account_id)
  )
  select pg_catalog.jsonb_build_object(
    'roles',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('roleId',page.id,'title',page.title,'current',page.current_binding)
      order by page.current_binding desc,page.title,page.id)
      from (select * from affected order by current_binding desc,title,id limit 20) page),'[]'::jsonb),
    'truncated',(select pg_catalog.count(*)>20 from affected))
$function$;

create function private.linkedin_sender_reconnect_role(p_sender_account_id uuid,p_company_id uuid,p_viewer_member_id uuid) returns uuid
language sql stable security definer set search_path = '' as $function$
  select role_row.id from app.roles role_row
  where role_row.company_id=p_company_id and role_row.status<>'archived'
    and private.linkedin_sender_role_is_affected(role_row.id,p_sender_account_id)
  order by exists(select 1 from app.linkedin_role_senders binding where binding.role_id=role_row.id and binding.sender_account_id=p_sender_account_id) desc,
    (role_row.assigned_member_id is not distinct from p_viewer_member_id) desc,role_row.created_at desc,role_row.id
  limit 1
$function$;

create function private.linkedin_sender_task_is_visible(p_task_id uuid,p_member_id uuid) returns boolean
language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.operator_tasks task
    join app.linkedin_sender_incidents incident on incident.id=task.linkedin_sender_incident_id and incident.company_id=task.company_id
    where task.id=p_task_id and task.type='linkedin_sender_disconnected'
      and (incident.owner_member_id=p_member_id or exists(select 1 from app.roles role_row
        where role_row.company_id=incident.company_id and role_row.status<>'archived' and role_row.assigned_member_id=p_member_id
          and private.linkedin_sender_role_is_affected(role_row.id,incident.sender_account_id))))
$function$;
comment on function private.linkedin_sender_task_is_visible(uuid,uuid) is 'LinkedIn sender task visibility: the incident owner or the CPL of a non-archived Role bound to, or enrolled through, the sender. There is no roleless or global branch.';

create function private.linkedin_sender_task_document(p_task_id uuid,p_viewer_member_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('id',task.id,'kind',task.type,'status',task.status,'incidentId',incident.id,'episode',incident.episode,
    'companyId',company_row.id,'companyName',company_row.name,'companySlug',company_row.slug::text,
    'senderAccountId',account.id,'senderFullName',account.full_name,
    'ownerMemberId',incident.owner_member_id,'ownerName',private.linkedin_member_label(incident.owner_member_id),
    'ownerAuthorized',private.linkedin_member_is_authorized(incident.owner_member_id),'ownerLockVersion',incident.owner_lock_version,
    'viewerRelation',case when incident.owner_member_id=p_viewer_member_id then 'owner' else 'role_cpl' end,
    'affectedRoles',roles_value.affected->'roles','affectedRolesTruncated',roles_value.affected->'truncated',
    'reconnectRoleId',private.linkedin_sender_reconnect_role(account.id,company_row.id,p_viewer_member_id),
    'openedAt',incident.opened_at,'createdAt',task.created_at,'dismissedAt',case when task.status='dismissed' then task.dismissed_at end)
  from app.operator_tasks task
  join app.linkedin_sender_incidents incident on incident.id=task.linkedin_sender_incident_id and incident.company_id=task.company_id
  join app.linkedin_sender_accounts account on account.id=incident.sender_account_id and account.company_id=incident.company_id
  join app.companies company_row on company_row.id=incident.company_id
  cross join lateral (select private.linkedin_sender_affected_roles(account.id,company_row.id) as affected) roles_value
  where task.id=p_task_id
$function$;

create function private.load_linkedin_sender_tasks(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare rows_json jsonb; more boolean;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode='22023',message='LinkedIn task page input is invalid.'; end if;
  select coalesce(pg_catalog.jsonb_agg(private.linkedin_sender_task_document(page.id,p_actor_member_id)
    order by (page.status='open') desc,page.created_at desc,page.id desc),'[]'::jsonb) into rows_json
  from (select task.id,task.status,task.created_at from app.operator_tasks task
    where task.linkedin_sender_incident_id is not null and private.linkedin_sender_task_is_visible(task.id,p_actor_member_id)
      and (task.status='open' or (task.status='dismissed' and task.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'))
    order by (task.status='open') desc,task.created_at desc,task.id desc limit p_limit) page;
  select pg_catalog.count(*)>p_limit into more from app.operator_tasks task
  where task.linkedin_sender_incident_id is not null and private.linkedin_sender_task_is_visible(task.id,p_actor_member_id)
    and (task.status='open' or (task.status='dismissed' and task.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'));
  return pg_catalog.jsonb_build_object('outcome','loaded','generatedAt',pg_catalog.transaction_timestamp(),'rows',rows_json,'truncated',more);
end
$function$;
comment on function private.load_linkedin_sender_tasks(uuid,uuid,integer) is 'Web-only LinkedIn sender task page for the incident owner and affected Role CPLs. Never returns Slack tasks or sender profile URLs.';

create function private.count_open_linkedin_sender_tasks(p_actor_member_id uuid,p_actor_auth_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('outcome','loaded','count',(select pg_catalog.count(*) from app.operator_tasks task
    where task.linkedin_sender_incident_id is not null and task.status='open'
      and private.linkedin_sender_task_is_visible(task.id,p_actor_member_id)));
end
$function$;
comment on function private.count_open_linkedin_sender_tasks(uuid,uuid) is 'Web-only open LinkedIn sender task count under the same visibility as the task page.';

create function private.change_linkedin_sender_task(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_task_id uuid,p_idempotency_key uuid,p_correlation_id uuid,p_restore boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  task_row app.operator_tasks%rowtype;
  receipt app.idempotency_records%rowtype;
  scope_value text:='linkedin_task:'||p_actor_member_id::text;
  request_hash_value text;
  work_done boolean;
  response_value jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_task_id is null or p_idempotency_key is null or p_correlation_id is null or p_restore is null then
    raise exception using errcode='22023',message='LinkedIn task change input is invalid.'; end if;
  if not private.linkedin_sender_task_is_visible(p_task_id,p_actor_member_id) then return '{"outcome":"not_found"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(scope_value||':'||p_idempotency_key::text,0));
  request_hash_value:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('task',p_task_id,'restore',p_restore)::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
  if found then
    if receipt.request_hash<>request_hash_value then return '{"outcome":"idempotency_conflict"}'::jsonb; end if;
    return pg_catalog.jsonb_build_object('outcome','replayed','taskId',p_task_id);
  end if;
  select * into task_row from app.operator_tasks where id=p_task_id for update;
  select incident.resolved_at is not null into work_done from app.linkedin_sender_incidents incident where incident.id=task_row.linkedin_sender_incident_id;
  if p_restore then
    if task_row.status='completed' or work_done then return '{"outcome":"work_completed"}'::jsonb; end if;
    if task_row.status<>'dismissed' then return '{"outcome":"not_dismissed"}'::jsonb; end if;
    if task_row.dismissed_at is null or task_row.dismissed_at<=pg_catalog.transaction_timestamp()-interval '7 days' then
      return '{"outcome":"restore_expired"}'::jsonb; end if;
    update app.operator_tasks set status='open',completed_at=null,dismissed_at=null,dismissed_by_member_id=null where id=task_row.id;
  else
    if task_row.status<>'open' then return '{"outcome":"not_open"}'::jsonb; end if;
    update app.operator_tasks set status='dismissed',completed_at=pg_catalog.transaction_timestamp(),
      dismissed_at=pg_catalog.transaction_timestamp(),dismissed_by_member_id=p_actor_member_id where id=task_row.id;
  end if;
  response_value:=pg_catalog.jsonb_build_object('outcome',case when p_restore then 'restored' else 'dismissed' end,'taskId',task_row.id);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
  values(scope_value,p_idempotency_key::text,request_hash_value,'completed','operator_task',task_row.id,response_value,
    pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values(case when p_restore then 'operator_task.restored' else 'operator_task.dismissed' end,'operator_task',task_row.id,'member',p_actor_member_id,
    p_correlation_id,pg_catalog.jsonb_build_object('status',case when p_restore then 'open' else 'dismissed' end,
      'linkedinSenderIncidentId',task_row.linkedin_sender_incident_id),pg_catalog.transaction_timestamp());
  return response_value;
end
$function$;
comment on function private.change_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid,boolean) is 'Dismiss or restore one visible LinkedIn sender task. Changes task status only; never touches the incident, sender account, Role bindings or holds.';

create function private.dismiss_linkedin_sender_task(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_task_id uuid,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $function$
  select private.change_linkedin_sender_task(p_actor_member_id,p_actor_auth_user_id,p_task_id,p_idempotency_key,p_correlation_id,false)
$function$;
comment on function private.dismiss_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid) is 'Web-only LinkedIn sender task dismissal. Dismissal is not resolution and never re-creates the task within the episode.';
create function private.restore_linkedin_sender_task(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_task_id uuid,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $function$
  select private.change_linkedin_sender_task(p_actor_member_id,p_actor_auth_user_id,p_task_id,p_idempotency_key,p_correlation_id,true)
$function$;
comment on function private.restore_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid) is 'Web-only LinkedIn sender task restore within seven days; refuses once verified reconnection resolved the episode.';

create function private.linkedin_sender_incident_document(p_incident_id uuid,p_viewer_member_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('incidentId',incident.id,'episode',incident.episode,'senderAccountId',account.id,
    'senderFullName',account.full_name,'openedAt',incident.opened_at,'openedBy',incident.opened_by,
    'taskId',task.id,'taskStatus',task.status,
    'ownerMemberId',incident.owner_member_id,'ownerName',private.linkedin_member_label(incident.owner_member_id),
    'ownerAuthorized',private.linkedin_member_is_authorized(incident.owner_member_id),'ownerLockVersion',incident.owner_lock_version,
    'ownerChangedAt',incident.owner_changed_at,'viewerIsOwner',incident.owner_member_id=p_viewer_member_id,
    'affectedRoles',roles_value.affected->'roles','affectedRolesTruncated',roles_value.affected->'truncated',
    'reconnectRoleId',private.linkedin_sender_reconnect_role(account.id,incident.company_id,p_viewer_member_id))
  from app.linkedin_sender_incidents incident
  join app.linkedin_sender_accounts account on account.id=incident.sender_account_id and account.company_id=incident.company_id
  left join app.operator_tasks task on task.linkedin_sender_incident_id=incident.id
  cross join lateral (select private.linkedin_sender_affected_roles(account.id,incident.company_id) as affected) roles_value
  where incident.id=p_incident_id
$function$;

create function private.load_company_linkedin_sender_incidents(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare incidents_value jsonb; incidents_more boolean; members_value jsonb; members_more boolean;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_company_id is null then raise exception using errcode='22023',message='LinkedIn incident company input is invalid.'; end if;
  if not exists(select 1 from app.companies where id=p_company_id and status='active') then return '{"outcome":"not_found"}'::jsonb; end if;
  select coalesce(pg_catalog.jsonb_agg(private.linkedin_sender_incident_document(page.id,p_actor_member_id) order by page.opened_at desc,page.id desc),'[]'::jsonb)
  into incidents_value from (select id,opened_at from app.linkedin_sender_incidents
    where company_id=p_company_id and resolved_at is null order by opened_at desc,id desc limit 50) page;
  select pg_catalog.count(*)>50 into incidents_more from app.linkedin_sender_incidents where company_id=p_company_id and resolved_at is null;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',page.id,'displayName',page.label) order by page.label,page.id),'[]'::jsonb)
  into members_value from (select member.id,private.linkedin_member_label(member.id) as label from app.members member
    where member.status='active' and member.auth_user_id is not null
    order by private.linkedin_member_label(member.id),member.id limit 100) page;
  select pg_catalog.count(*)>100 into members_more from app.members where status='active' and auth_user_id is not null;
  return pg_catalog.jsonb_build_object('outcome','loaded','companyId',p_company_id,'incidents',incidents_value,'incidentsTruncated',incidents_more,
    'eligibleMembers',members_value,'eligibleMembersTruncated',members_more);
end
$function$;
comment on function private.load_company_linkedin_sender_incidents(uuid,uuid,uuid) is 'Web-only unresolved LinkedIn sender incidents for an active Company with bounded eligible owners. Any active Member with Company access may read it; no profile URLs.';

create function private.load_role_linkedin_sender_incident(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare role_row app.roles%rowtype; chosen_incident_id uuid; incident_total integer; incident_value jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_role_id is null then raise exception using errcode='22023',message='LinkedIn incident role input is invalid.'; end if;
  select role_record.* into role_row from app.roles role_record join app.companies company_row on company_row.id=role_record.company_id
  where role_record.id=p_role_id and company_row.status='active';
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  select pg_catalog.count(*)::integer into incident_total from app.linkedin_sender_incidents incident
  where incident.company_id=role_row.company_id and incident.resolved_at is null
    and private.linkedin_sender_role_is_affected(role_row.id,incident.sender_account_id);
  select incident.id into chosen_incident_id from app.linkedin_sender_incidents incident
  where incident.company_id=role_row.company_id and incident.resolved_at is null
    and private.linkedin_sender_role_is_affected(role_row.id,incident.sender_account_id)
  order by exists(select 1 from app.linkedin_role_senders binding where binding.role_id=role_row.id and binding.sender_account_id=incident.sender_account_id) desc,
    incident.opened_at desc,incident.id desc limit 1;
  if chosen_incident_id is not null then
    select pg_catalog.jsonb_build_object('incidentId',incident.id,'episode',incident.episode,'taskId',task.id,'taskStatus',task.status,
      'senderAccountId',account.id,'senderFullName',account.full_name,'openedAt',incident.opened_at,
      'ownerMemberId',incident.owner_member_id,'ownerName',private.linkedin_member_label(incident.owner_member_id),
      'ownerAuthorized',private.linkedin_member_is_authorized(incident.owner_member_id),'companySlug',company_row.slug::text,
      'reconnectRoleId',private.linkedin_sender_reconnect_role(account.id,incident.company_id,p_actor_member_id))
    into incident_value
    from app.linkedin_sender_incidents incident
    join app.linkedin_sender_accounts account on account.id=incident.sender_account_id and account.company_id=incident.company_id
    join app.companies company_row on company_row.id=incident.company_id
    left join app.operator_tasks task on task.linkedin_sender_incident_id=incident.id
    where incident.id=chosen_incident_id;
  end if;
  return pg_catalog.jsonb_build_object('outcome','loaded','roleId',role_row.id,'incident',coalesce(incident_value,'null'::jsonb),'incidentCount',incident_total);
end
$function$;
comment on function private.load_role_linkedin_sender_incident(uuid,uuid,uuid) is 'Web-only unresolved sender incident affecting one Role, preferring its current sender binding. Read only.';

create function private.change_linkedin_sender_incident_owner(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_incident_id uuid,p_target_member_id uuid,
  p_expected_owner_lock_version bigint,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  incident_row app.linkedin_sender_incidents%rowtype;
  receipt app.idempotency_records%rowtype;
  scope_value text:='linkedin_incident_owner:'||p_actor_member_id::text;
  request_hash_value text;
  previous_owner uuid;
  response_value jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_incident_id is null or p_target_member_id is null or p_expected_owner_lock_version is null or p_expected_owner_lock_version<0
    or p_idempotency_key is null or p_correlation_id is null then
    raise exception using errcode='22023',message='LinkedIn incident owner input is invalid.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(scope_value||':'||p_idempotency_key::text,0));
  request_hash_value:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('incident',p_incident_id,
    'target',p_target_member_id,'expectedOwnerLockVersion',p_expected_owner_lock_version)::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
  if found then
    if receipt.request_hash<>request_hash_value then return '{"outcome":"idempotency_conflict"}'::jsonb; end if;
    return receipt.response_json||'{"outcome":"replayed"}'::jsonb;
  end if;
  select incident.* into incident_row from app.linkedin_sender_incidents incident
  join app.companies company_row on company_row.id=incident.company_id
  where incident.id=p_incident_id and company_row.status='active'
  for update of incident;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  if incident_row.resolved_at is not null then return '{"outcome":"resolved"}'::jsonb; end if;
  if incident_row.owner_lock_version<>p_expected_owner_lock_version then
    return pg_catalog.jsonb_build_object('outcome','state_conflict','ownerMemberId',incident_row.owner_member_id,'ownerLockVersion',incident_row.owner_lock_version);
  end if;
  if not private.linkedin_member_is_authorized(p_target_member_id) then return '{"outcome":"target_ineligible"}'::jsonb; end if;
  previous_owner:=incident_row.owner_member_id;
  if previous_owner=p_target_member_id then
    response_value:=pg_catalog.jsonb_build_object('outcome','unchanged','incidentId',incident_row.id,
      'ownerMemberId',incident_row.owner_member_id,'ownerLockVersion',incident_row.owner_lock_version);
  else
    update app.linkedin_sender_incidents set owner_member_id=p_target_member_id,owner_lock_version=owner_lock_version+1,
      owner_changed_at=pg_catalog.transaction_timestamp(),owner_changed_by_member_id=p_actor_member_id
    where id=incident_row.id returning * into incident_row;
    update app.operator_tasks set assigned_member_id=p_target_member_id where linkedin_sender_incident_id=incident_row.id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,before_json,after_json,occurred_at)
    values('linkedin.sender_incident_owner_changed','linkedin_sender_incident',incident_row.id,'member',p_actor_member_id,p_correlation_id,
      pg_catalog.jsonb_build_object('ownerMemberId',previous_owner),
      pg_catalog.jsonb_build_object('ownerMemberId',p_target_member_id,'ownerLockVersion',incident_row.owner_lock_version),
      pg_catalog.transaction_timestamp());
    response_value:=pg_catalog.jsonb_build_object('outcome',case when p_target_member_id=p_actor_member_id then 'claimed' else 'reassigned' end,
      'incidentId',incident_row.id,'ownerMemberId',incident_row.owner_member_id,'ownerLockVersion',incident_row.owner_lock_version);
  end if;
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
  values(scope_value,p_idempotency_key::text,request_hash_value,'completed','linkedin_sender_incident',incident_row.id,response_value,
    pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  return response_value;
end
$function$;
comment on function private.change_linkedin_sender_incident_owner(uuid,uuid,uuid,uuid,bigint,uuid,uuid) is 'Web-only explicit claim or reassignment of an unresolved sender incident to an active auth-bound Member. Owner lock compare-and-set, receipt idempotency and audit. Naming the current owner returns unchanged without a version bump or audit. Updates incident ownership and task assignment only; grants no sending authority, clears no holds and never rewrites the sender account owner.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.linkedin_sender_incident_on_status()',
    'private.backfill_linkedin_sender_incidents()',
    'private.linkedin_member_label(uuid)',
    'private.linkedin_member_is_authorized(uuid)',
    'private.linkedin_sender_role_is_affected(uuid,uuid)',
    'private.linkedin_sender_affected_roles(uuid,uuid)',
    'private.linkedin_sender_reconnect_role(uuid,uuid,uuid)',
    'private.linkedin_sender_task_is_visible(uuid,uuid)',
    'private.linkedin_sender_task_document(uuid,uuid)',
    'private.load_linkedin_sender_tasks(uuid,uuid,integer)',
    'private.count_open_linkedin_sender_tasks(uuid,uuid)',
    'private.change_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid,boolean)',
    'private.dismiss_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid)',
    'private.restore_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid)',
    'private.linkedin_sender_incident_document(uuid,uuid)',
    'private.load_company_linkedin_sender_incidents(uuid,uuid,uuid)',
    'private.load_role_linkedin_sender_incident(uuid,uuid,uuid)',
    'private.change_linkedin_sender_incident_owner(uuid,uuid,uuid,uuid,bigint,uuid,uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.load_linkedin_sender_tasks(uuid,uuid,integer),private.count_open_linkedin_sender_tasks(uuid,uuid),
  private.dismiss_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid),private.restore_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid),
  private.load_company_linkedin_sender_incidents(uuid,uuid,uuid),private.load_role_linkedin_sender_incident(uuid,uuid,uuid),
  private.change_linkedin_sender_incident_owner(uuid,uuid,uuid,uuid,bigint,uuid,uuid) to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.settle_linkedin_account_health(uuid,uuid,bigint,text,text)') is null
    or pg_catalog.to_regprocedure('private.settle_client_linkedin_attempt_without_context(uuid,uuid,bigint,jsonb)') is null
    or pg_catalog.to_regprocedure('private.slack_task_is_visible(uuid,uuid)') is null
    or not exists(select 1 from pg_catalog.pg_attribute where attrelid='app.sequence_enrollments'::pg_catalog.regclass
      and attname='linkedin_sender_account_id' and not attisdropped)
    or exists(select 1 from pg_catalog.pg_proc where oid='private.slack_task_is_visible(uuid,uuid)'::pg_catalog.regprocedure
      and prosrc like '%linkedin%')
    or not exists(select 1 from pg_catalog.pg_trigger where tgname='linkedin_sender_accounts_incident_status'
      and tgrelid='app.linkedin_sender_accounts'::pg_catalog.regclass and not tgisinternal)
    or pg_catalog.has_function_privilege('provena_worker','private.load_linkedin_sender_tasks(uuid,uuid,integer)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.change_linkedin_sender_incident_owner(uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.change_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid,boolean)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.linkedin_sender_task_is_visible(uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.linkedin_sender_incident_on_status()','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.backfill_linkedin_sender_incidents()','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.backfill_linkedin_sender_incidents()','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web','private.load_company_linkedin_sender_incidents(uuid,uuid,uuid)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web','private.dismiss_linkedin_sender_task(uuid,uuid,uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_table_privilege('provena_web','app.linkedin_sender_incidents','SELECT')
    or pg_catalog.has_table_privilege('provena_worker','app.linkedin_sender_incidents','SELECT')
    or exists(select 1 from app.linkedin_sender_accounts account where account.status='disconnected'
      and not exists(select 1 from app.linkedin_sender_incidents incident where incident.sender_account_id=account.id and incident.resolved_at is null))
  then raise exception 'LinkedIn sender incident tasks invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261126221200','20261117030958',null);
reset search_path;
reset role;
commit;
