begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260923140000', '20260923041845', null);

alter table app.submission_decisions
  add column request_hash text,
  add column company_suppression_id uuid references app.company_suppressions(id),
  add column client_snapshot_json jsonb,
  add constraint submission_decisions_client_snapshot_check check (
    (request_hash is null and client_snapshot_json is null) or
    (request_hash ~ '^[a-f0-9]{64}$' and pg_catalog.jsonb_typeof(client_snapshot_json) = 'object'));
alter table app.feedback_events
  add column role_brain_version_id uuid references app.role_brain_versions(id),
  drop constraint feedback_events_reason_check,
  add constraint feedback_events_reason_check check (
    kind not in ('cpl_rejection','client_pass','strategy_edit','triage_decline','candidate_not_interested','copy_redraft','draft_regenerate')
    or coalesce(pg_catalog.btrim(reason_code), '') <> ''
    or coalesce(pg_catalog.btrim(reason_text), '') <> ''
    or coalesce((kind = 'client_pass' and role_brain_version_id is not null
      and pg_catalog.jsonb_typeof(structured_feedback_json->'reasonCodes') = 'array'
      and pg_catalog.jsonb_array_length(structured_feedback_json->'reasonCodes') > 0),false));

create table app.submission_decision_corrections (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  submission_id uuid not null,
  original_decision_id uuid not null references app.submission_decisions(id),
  role_id uuid not null,
  company_id uuid not null,
  decision text not null check (decision in ('approve','pass')),
  note_text text not null check (pg_catalog.char_length(pg_catalog.btrim(note_text)) between 1 and 4000),
  actor_member_id uuid not null references app.members(id),
  submission_lock_version bigint not null check (submission_lock_version >= 0),
  occurred_at timestamptz not null default pg_catalog.transaction_timestamp(),
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  idempotency_key uuid not null,
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  correlation_id uuid not null,
  unique(actor_member_id,idempotency_key),
  unique(submission_id,submission_lock_version),
  foreign key(submission_id,role_id,company_id) references app.submissions(id,role_id,company_id)
);
create index submission_decision_corrections_latest_idx
on app.submission_decision_corrections(submission_id,submission_lock_version desc);

alter table app.messages
  add column slack_attachments_json jsonb not null default '[]'::jsonb,
  add column slack_edited_at timestamptz,
  add column slack_deleted_at timestamptz,
  add column slack_last_event_at timestamptz,
  add constraint messages_slack_projection_check check (
    pg_catalog.jsonb_typeof(slack_attachments_json) = 'array'
    and pg_catalog.jsonb_array_length(slack_attachments_json) <= 20
    and (channel = 'slack' or (slack_attachments_json = '[]'::jsonb
      and slack_edited_at is null and slack_deleted_at is null and slack_last_event_at is null)));
create table app.message_revisions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  message_id uuid not null references app.messages(id),
  provider_connection_id uuid not null references app.provider_connections(id),
  external_event_id text not null check (pg_catalog.char_length(external_event_id) between 1 and 200),
  kind text not null check (kind in ('edited','deleted')),
  previous_body_text text not null,
  new_body_text text,
  previous_attachments_json jsonb not null,
  new_attachments_json jsonb,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  unique(provider_connection_id,external_event_id)
);
create index message_revisions_message_idx on app.message_revisions(message_id,occurred_at,id);
create table app.slack_thread_events (
  provider_connection_id uuid not null references app.provider_connections(id),
  external_event_id text not null check (pg_catalog.char_length(external_event_id) between 1 and 200),
  message_id uuid not null references app.messages(id),
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  primary key(provider_connection_id,external_event_id)
);

alter table app.submissions
  add column slack_thread_last_listed_at timestamptz,
  add column decision_card_updated_at timestamptz,
  add column decision_notice_external_id text,
  add constraint submissions_decision_card_receipt_check check (
    (decision_card_updated_at is null) = (decision_notice_external_id is null)
    and (decision_notice_external_id is null or
      (status in ('approved','passed') and decision_notice_external_id ~ '^[0-9]{1,20}\.[0-9]{1,9}$')));
alter table app.operator_tasks
  add column dismissed_at timestamptz,
  add column dismissed_by_member_id uuid references app.members(id),
  add constraint operator_tasks_dismissal_pair_check check (
    (dismissed_at is null) = (dismissed_by_member_id is null)),
  drop constraint operator_tasks_type_check,
  add constraint operator_tasks_type_check check (type in (
    'role_request_alert','post_approval_intro','pending_client_chase','manual_triage',
    'provider_failure','sending_attention','slack_channel_unhealthy',
    'submission_delivery_failed','client_passed'));
create table app.slack_client_policy (
  singleton boolean primary key default true check (singleton),
  business_days integer not null default 3 check (business_days between 1 and 30),
  time_zone text not null default 'America/New_York' check (time_zone = 'America/New_York'),
  local_delay_seconds integer check (local_delay_seconds between 1 and 86400)
);
insert into app.slack_client_policy(singleton) values(true);

create function private.slack_outcome(p_outcome text)
returns jsonb language sql immutable set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',p_outcome)
$function$;
create function private.slack_active_member(p_member uuid,p_auth uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.members where id=p_member and auth_user_id=p_auth and status='active')
$function$;
create function private.slack_hash(p_document jsonb)
returns text language sql immutable set search_path = '' as $function$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(p_document::text,'UTF8'),'sha256'),'hex')
$function$;
create function private.slack_business_days(p_posted_at timestamptz,p_now timestamptz)
returns integer language sql stable set search_path = '' as $function$
  select pg_catalog.count(*)::integer from pg_catalog.generate_series(
    (pg_catalog.timezone('America/New_York',p_posted_at)::date+1)::timestamp,
    pg_catalog.timezone('America/New_York',p_now)::date::timestamp,'1 day'::interval) d
  where pg_catalog.date_part('isodow',d)<=5
$function$;

create function private.slack_decision_document(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(d.client_snapshot_json,pg_catalog.jsonb_build_object(
    'id',d.id,'decision',d.decision,'externalActorId',d.external_actor_id,
    'actorName',a.display_name,'workspaceId',a.external_workspace_id,
    'occurredAt',d.occurred_at,'note',d.note_text,'reasonCodes','[]'::jsonb,
    'reasonLabels','[]'::jsonb,'roleBrainVersionId',s.role_brain_version_id))
  from app.submission_decisions d join app.submissions s on s.id=d.submission_id
  left join app.external_actors a on a.id=d.external_actor_id
  where d.submission_id=p_submission_id and d.decision_source='client'
$function$;
create function private.slack_correction_document(p_correction_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('id',c.id,'decision',c.decision,
    'memberId',c.actor_member_id,'memberName',m.display_name,'note',c.note_text,'occurredAt',c.occurred_at)
  from app.submission_decision_corrections c join app.members m on m.id=c.actor_member_id
  where c.id=p_correction_id
$function$;

-- Recheck original pin, never the Company's replacement. Refusals have no writes.
create function private.slack_action_check(
  p_submission_id uuid,p_action_nonce uuid,p_channel_id text,p_team_id text,p_user_id text)
returns text language plpgsql stable security definer set search_path = '' as $function$
declare s app.submissions%rowtype; channel_row record;
begin
  if p_submission_id is null or p_action_nonce is null or p_channel_id is null
    or p_channel_id !~ '^[A-Z][A-Z0-9]{1,63}$' or p_team_id is null
    or p_team_id !~ '^[A-Z][A-Z0-9]{1,63}$' or p_user_id is null
    or p_user_id !~ '^[A-Z][A-Z0-9]{1,63}$' then
    raise exception using errcode='22023',message='Slack action input is invalid.';
  end if;
  select * into s from app.submissions where id=p_submission_id;
  if s.id is null or s.action_reference_nonce<>p_action_nonce then return 'stale_reference'; end if;
  select c.channel_id,c.remote_team_ids_json,i.team_id into channel_row
  from app.slack_channels c join app.slack_installations i on i.id=c.slack_installation_id
  where c.id=s.delivery_channel_id and c.company_id=s.company_id;
  if channel_row is null or channel_row.channel_id<>p_channel_id then return 'channel_mismatch'; end if;
  if channel_row.team_id=p_team_id then return 'provena_member'; end if;
  if not (channel_row.remote_team_ids_json ? p_team_id) then return 'channel_mismatch'; end if;
  if s.status='withdrawn' then return 'withdrawn'; end if;
  if s.status<>'pending' then return 'not_pending'; end if;
  return 'ok';
end
$function$;

create function private.upsert_slack_external_actor(p_connection uuid,p_team text,p_user text,p_name text,p_now timestamptz)
returns uuid language plpgsql volatile security definer set search_path = '' as $function$
declare actor_id uuid;
begin
  insert into app.external_actors(provider_connection_id,provider,external_workspace_id,
    external_user_id,display_name,first_seen_at,last_seen_at,metadata_json)
  values(p_connection,'slack',p_team,p_user,nullif(pg_catalog.btrim(p_name),''),p_now,p_now,'{}')
  on conflict(provider_connection_id,external_workspace_id,external_user_id) do update set
    display_name=coalesce(excluded.display_name,app.external_actors.display_name),
    last_seen_at=greatest(app.external_actors.last_seen_at,excluded.last_seen_at)
  returning id into actor_id;
  return actor_id;
end
$function$;

create function private.authorize_slack_action(
  p_submission_id uuid,p_action_nonce uuid,p_channel_id text,p_team_id text,p_user_id text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare checked text; s app.submissions%rowtype; actor_id uuid; connection_id uuid; patterns jsonb; candidate_name text; company_name text;
begin
  checked:=private.slack_action_check(p_submission_id,p_action_nonce,p_channel_id,p_team_id,p_user_id);
  if checked in ('stale_reference','channel_mismatch') then return private.slack_outcome(checked); end if;
  -- These identities are revealed only after exact nonce and original-channel
  -- validation. A refusal stays a refusal; no Member read or actor upsert runs.
  select * into s from app.submissions where id=p_submission_id;
  select coalesce(s.delivery_snapshot_json->>'candidateName',person.full_name),company.name
    into candidate_name,company_name from app.candidacies candidate
    join app.people person on person.id=candidate.person_id
    join app.companies company on company.id=s.company_id where candidate.id=s.candidacy_id;
  if checked='provena_member' then return private.slack_outcome(checked)||pg_catalog.jsonb_build_object('companyName',company_name); end if;
  if checked='withdrawn' then return private.slack_outcome(checked)||pg_catalog.jsonb_build_object('candidateName',candidate_name); end if;
  if checked='not_pending' then return private.slack_outcome(checked)||pg_catalog.jsonb_build_object('candidateName',candidate_name,'decision',private.slack_decision_document(p_submission_id)); end if;
  select i.provider_connection_id into connection_id from app.slack_channels c
  join app.slack_installations i on i.id=c.slack_installation_id where c.id=s.delivery_channel_id;
  actor_id:=private.upsert_slack_external_actor(connection_id,p_team_id,p_user_id,null,pg_catalog.transaction_timestamp());
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('itemId',id,'label',display_text) order by ordinal,id),'[]')
  into patterns from (select id,display_text,ordinal from app.role_brain_items
    where role_brain_version_id=s.role_brain_version_id and section='anti_pattern' order by ordinal,id limit 4) items;
  return private.slack_outcome('ok')||pg_catalog.jsonb_build_object(
    'submissionId',s.id,'candidateName',s.delivery_snapshot_json->>'candidateName',
    'roleTitle',s.delivery_snapshot_json->>'roleTitle','cplFirstName',s.delivery_snapshot_json->>'cplFirstName',
    'roleBrainVersionId',s.role_brain_version_id,'antiPatterns',patterns,'externalActorId',actor_id);
end
$function$;

-- Every decision enters the suppression lock order even when its reason does not
-- suppress. This prevents a later already-known choice from upgrading backwards.
create function private.lock_slack_submission_scope(p_submission_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare s app.submissions%rowtype; person_id uuid; identifiers jsonb; matched uuid[];
  people_ids uuid[]; subject record; original_thread uuid;
begin
  select * into s from app.submissions where id=p_submission_id;
  if s.id is null then return; end if;
  perform 1 from app.companies where id=s.company_id for no key update;
  perform 1 from app.provider_campaigns where company_id=s.company_id order by id for key share;
  select c.person_id into person_id from app.candidacies c where c.id=s.candidacy_id;
  identifiers:=private.triage_suppression_identifiers(person_id);
  matched:=array(select distinct i.suppression_id from app.company_suppression_identifiers i
    join pg_catalog.jsonb_array_elements(identifiers) j on i.kind=j->>'kind' and i.normalized_value=j->>'normalizedValue'
    where i.company_id=s.company_id order by i.suppression_id);
  select coalesce(pg_catalog.jsonb_agg(x),'[]') into identifiers from (
    select value x from pg_catalog.jsonb_array_elements(identifiers)
    union select pg_catalog.jsonb_build_object('kind',i.kind,'rawValue',i.normalized_value,'normalizedValue',i.normalized_value)
    from app.company_suppression_identifiers i where i.suppression_id=any(matched)) keys;
  people_ids:=array(select id from private.find_suppression_person_ids(s.company_id,person_id,identifiers) as matched_people(id)
    union select c.person_id from app.company_suppressions c where c.id=any(matched) and c.person_id is not null order by id);
  perform 1 from app.people where id=any(people_ids) order by id for no key update;
  for subject in select 'person'::text kind,id::text key from pg_catalog.unnest(people_ids) id
    union select value->>'kind',value->>'normalizedValue' from pg_catalog.jsonb_array_elements(identifiers)
    order by kind,key
  loop
    insert into app.contact_safety_subjects(company_id,subject_kind,subject_key)
    values(s.company_id,subject.kind,subject.key) on conflict do nothing;
    perform 1 from app.contact_safety_subjects where company_id=s.company_id
      and subject_kind=subject.kind and subject_key=subject.key for update;
  end loop;
  perform 1 from app.candidacies c where c.person_id=any(people_ids)
    and exists(select 1 from app.roles r where r.id=c.role_id and r.company_id=s.company_id) order by c.id for update;
  perform 1 from app.contact_methods where app.contact_methods.person_id=any(people_ids) order by id for update;
  perform 1 from app.campaign_memberships where app.campaign_memberships.person_id=any(people_ids) order by id for update;
  perform 1 from app.sequence_enrollments where app.sequence_enrollments.person_id=any(people_ids) order by id for update;
  select conversation_id into original_thread from app.messages where id=s.submitted_from_reply_message_id;
  if original_thread is not null then perform 1 from app.conversations where id=original_thread for update; end if;
  perform 1 from app.submissions where id=p_submission_id for update;
  if not exists(select 1 from app.submissions current_row where current_row.id=s.id
      and current_row.candidacy_id=s.candidacy_id and current_row.company_id=s.company_id
      and current_row.submitted_from_reply_message_id is not distinct from s.submitted_from_reply_message_id)
    then raise exception using errcode='40001',message='Submission owner changed while locking.'; end if;
end
$function$;

create function private.slack_task_is_visible(p_task_id uuid,p_member_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.operator_tasks t left join app.roles r on r.id=t.role_id
    where t.id=p_task_id and t.type in ('post_approval_intro','pending_client_chase','client_passed',
      'submission_delivery_failed','slack_channel_unhealthy')
    and (t.role_id is null or r.assigned_member_id is null or r.assigned_member_id=p_member_id))
$function$;
create function private.raise_submission_operator_task(p_submission_id uuid,p_type text)
returns uuid language plpgsql volatile security definer set search_path = '' as $function$
declare task_id uuid;
begin
  if p_type not in ('post_approval_intro','client_passed','pending_client_chase') then
    raise exception using errcode='22023',message='Submission task type is invalid.'; end if;
  select id into task_id from app.operator_tasks where submission_id=p_submission_id
    and type=p_type and status='open' order by created_at,id limit 1;
  if task_id is not null then return task_id; end if;
  insert into app.operator_tasks(type,assigned_member_id,company_id,role_id,candidacy_id,submission_id,dedupe_key)
  select p_type,r.assigned_member_id,s.company_id,s.role_id,s.candidacy_id,s.id,p_type||':'||s.id::text
  from app.submissions s join app.roles r on r.id=s.role_id where s.id=p_submission_id
  on conflict(dedupe_key) where status='open' do nothing returning id into task_id;
  return task_id;
end
$function$;
create function private.complete_operator_task_for(
  p_subject_type text,p_subject_id uuid,p_type text,p_resolution_code text,p_correlation_id uuid)
returns integer language plpgsql volatile security definer set search_path = '' as $function$
declare completed integer;
begin
  if p_subject_type<>'submission' or p_subject_id is null
    or p_type not in ('post_approval_intro','client_passed','pending_client_chase','submission_delivery_failed')
    or p_resolution_code !~ '^[a-z][a-z0-9_]{0,63}$' or p_resolution_code is null or p_correlation_id is null then
    raise exception using errcode='22023',message='Task completion input is invalid.'; end if;
  with updated as (update app.operator_tasks set status='completed',completed_at=pg_catalog.transaction_timestamp()
    where submission_id=p_subject_id and type=p_type and status in ('open','dismissed') returning id)
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  select 'operator_task.completed','operator_task',id,'system',p_correlation_id,
    pg_catalog.jsonb_build_object('resolutionCode',p_resolution_code),pg_catalog.transaction_timestamp() from updated;
  get diagnostics completed=row_count;
  return completed;
end
$function$;

-- Actual completion retires dismissed work too; dismissal is not completion.
create or replace function private.complete_slack_operator_task(
  p_dedupe_key text,p_resolution_code text,p_correlation_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $function$
declare completed integer;
begin
  if p_dedupe_key is null
    or not (p_dedupe_key like 'slack\_channel\_unhealthy:%' or p_dedupe_key like 'submission\_delivery\_failed:%')
    or p_resolution_code is null or p_resolution_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode='22023',message='Slack operator task completion input is invalid.'; end if;
  with updated as (
    update app.operator_tasks set status='completed',completed_at=pg_catalog.transaction_timestamp()
    where dedupe_key=p_dedupe_key and status in ('open','dismissed') returning id
  )
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  select 'operator_task.completed','operator_task',id,'system',p_correlation_id,
    pg_catalog.jsonb_build_object('status','completed','resolutionCode',p_resolution_code,'dedupeKey',p_dedupe_key),
    pg_catalog.transaction_timestamp() from updated;
  get diagnostics completed=row_count;
  return completed>0;
end
$function$;

create function private.slack_reopen_submission_thread(p_submission_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  update app.conversations c set triage_state='open',reopened_at=pg_catalog.transaction_timestamp(),
    reopened_from_outcome='submitted',triage_lock_version=c.triage_lock_version+1,updated_at=pg_catalog.transaction_timestamp()
  from app.submissions s join app.messages m on m.id=s.submitted_from_reply_message_id
  where s.id=p_submission_id and c.id=m.conversation_id and c.triage_state='handled';
  update app.replies r set triage_status='open',close_outcome=null from app.submissions s
  where s.id=p_submission_id and r.message_id=s.submitted_from_reply_message_id and r.triage_status='handled';
end
$function$;
create function private.append_slack_decision_update(p_submission_id uuid,p_correlation_id uuid)
returns uuid language plpgsql volatile security definer set search_path = '' as $function$
declare event_id uuid:=pg_catalog.gen_random_uuid();
begin
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
  select event_id,'submission',s.id,'provena/submission.card.update.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',p_correlation_id,'causationId',null,
    'outboxEventId',event_id,'companyId',s.company_id,'roleId',s.role_id,'candidacyId',s.candidacy_id,
    'recordId',s.id,'reason','decision'),1,'submission.card.update.requested.v1:'||s.id::text||':decision',p_correlation_id
  from app.submissions s where s.id=p_submission_id;
  return event_id;
end
$function$;

-- Internal external-client overload shares canonical identifier merging and stop cascade.
create function private.apply_company_suppression(
  p_external_actor_id uuid, p_company_id uuid,
  p_display_name text, p_reason text, p_source_type text, p_identifiers jsonb,
  p_occurred_at timestamptz, p_correlation_id uuid
)
returns table(outcome text, suppression_id uuid,
  stopped_sequence_member_count integer, queued_provider_stop_count integer)
language plpgsql security definer set search_path = ''
as $function$
declare
  identifier jsonb;
  normalized text;
  target_id uuid;
  matched_ids uuid[];
  known_person_id uuid;
  people_ids uuid[];
  refreshed_people_ids uuid[];
  effective_identifiers jsonb;
  subject record;
  aggregate_record record;
  was_revoked boolean := false;
  added_count integer := 0;
  cascade_result record;
  result_outcome text;
  event_action text;
begin
  perform 1 from app.companies as company where company.id = p_company_id for no key update;
  if not found then
    return query select 'company_not_found'::text, null::uuid, null::integer, null::integer; return;
  end if;
  if p_identifiers is null or pg_catalog.jsonb_typeof(p_identifiers) <> 'array'
    or pg_catalog.jsonb_array_length(p_identifiers) = 0
    or p_correlation_id is null or p_occurred_at is null
    or p_reason is null
    or p_reason not in ('client_dnc', 'manual', 'complaint', 'not_interested', 'other')
    or nullif(pg_catalog.btrim(p_source_type), '') is null then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::integer; return;
  end if;
  for identifier in select value from pg_catalog.jsonb_array_elements(p_identifiers) loop
    normalized := case identifier ->> 'kind'
      when 'email' then private.normalize_email(identifier ->> 'rawValue')
      when 'linkedin_url' then private.normalize_linkedin_url(identifier ->> 'rawValue') else null end;
    if normalized is null or normalized is distinct from identifier ->> 'normalizedValue' then
      return query select 'invalid_request'::text, null::uuid, null::integer, null::integer; return;
    end if;
  end loop;
  matched_ids := array(select distinct existing.suppression_id
    from app.company_suppression_identifiers as existing
    join pg_catalog.jsonb_array_elements(p_identifiers) as supplied
      on existing.kind = supplied ->> 'kind' and existing.normalized_value = supplied ->> 'normalizedValue'
    where existing.company_id = p_company_id order by existing.suppression_id);
  target_id := matched_ids[1];
  select suppression.person_id into known_person_id from app.company_suppressions as suppression where suppression.id = target_id;
  select coalesce(pg_catalog.jsonb_agg(keys.identifier), '[]'::jsonb) into effective_identifiers from (
    select pg_catalog.jsonb_build_object('kind', entry ->> 'kind', 'normalizedValue', entry ->> 'normalizedValue') as identifier
      from pg_catalog.jsonb_array_elements(p_identifiers) as entry
    union
    select pg_catalog.jsonb_build_object('kind', existing.kind, 'normalizedValue', existing.normalized_value)
      from app.company_suppression_identifiers as existing where existing.suppression_id = any(matched_ids)
  ) as keys;
  people_ids := array(
    select id from private.find_suppression_person_ids(p_company_id, known_person_id, effective_identifiers) as people(id)
    union select suppression.person_id from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) and suppression.person_id is not null
    order by id
  );
  perform 1 from app.people as person where person.id = any(people_ids) order by person.id for no key update;
  refreshed_people_ids := array(
    select id from private.find_suppression_person_ids(p_company_id, known_person_id, effective_identifiers) as people(id)
    union select suppression.person_id from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) and suppression.person_id is not null
    order by id
  );
  if people_ids is distinct from refreshed_people_ids then
    raise exception using errcode = '40001', message = 'suppression person identity changed';
  end if;
  for subject in
    select 'person'::text as kind, id::text as key from pg_catalog.unnest(people_ids) as people(id)
    union
    select entry ->> 'kind', entry ->> 'normalizedValue' from pg_catalog.jsonb_array_elements(effective_identifiers) as entry
    order by kind, key
  loop
    insert into app.contact_safety_subjects(company_id, subject_kind, subject_key)
    values(p_company_id, subject.kind, subject.key) on conflict(company_id, subject_kind, subject_key) do nothing;
    perform 1 from app.contact_safety_subjects as safety where safety.company_id = p_company_id
      and safety.subject_kind = subject.kind and safety.subject_key = subject.key for update;
  end loop;
  -- Global Person locks serialize address invalidation; descendants are sorted
  -- before any updates. No Company/Role/campaign lock is acquired down here.
  perform 1 from app.candidacies as candidacy where exists(select 1 from app.roles as role where role.id = candidacy.role_id and role.company_id = p_company_id)
    and candidacy.person_id = any(people_ids) order by candidacy.id for update;
  perform 1 from app.contact_methods as contact where contact.person_id = any(people_ids) order by contact.id for update;
  perform 1 from app.campaign_memberships as membership where membership.person_id = any(people_ids)
    order by membership.id for update;
  perform 1 from app.sequence_enrollments as enrollment where enrollment.person_id = any(people_ids)
    order by enrollment.id for update;
  if target_id is null then
    target_id := pg_catalog.gen_random_uuid();
    insert into app.company_suppressions(id, company_id, display_name, reason, source_type,
      created_by_actor_kind, created_by_external_actor_id)
    values(target_id, p_company_id, p_display_name, p_reason, p_source_type, 'external_user'::app.actor_kind, p_external_actor_id);
    result_outcome := 'created'; event_action := 'added';
  else
    for aggregate_record in select suppression.* from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) order by suppression.id for update
    loop
      if not aggregate_record.is_active then
        was_revoked := true;
        update app.company_suppressions as suppression set is_active = true, revoked_at = null, revoked_by_member_id = null
          where suppression.id = aggregate_record.id;
        if aggregate_record.id <> target_id then
          insert into app.suppression_events(suppression_id, action, reason, actor_kind, external_actor_id, occurred_at, correlation_id)
          values(aggregate_record.id, 'reactivated', p_reason, 'external_user'::app.actor_kind, p_external_actor_id, p_occurred_at, p_correlation_id);
        end if;
      end if;
    end loop;
    result_outcome := case when was_revoked then 'reactivated' else 'already_suppressed' end;
    event_action := case when was_revoked then 'reactivated' else 'identifier_added' end;
  end if;
  for identifier in select value from pg_catalog.jsonb_array_elements(p_identifiers)
    order by value ->> 'kind', value ->> 'normalizedValue'
  loop
    insert into app.company_suppression_identifiers(suppression_id, company_id, kind, raw_value, normalized_value)
    values(target_id, p_company_id, identifier ->> 'kind', identifier ->> 'rawValue', identifier ->> 'normalizedValue')
    on conflict(company_id, kind, normalized_value) do nothing;
    if found then added_count := added_count + 1; end if;
  end loop;
  if result_outcome = 'already_suppressed' and added_count > 0 then result_outcome := 'identifiers_added'; end if;
  -- An optional aggregate Person is an optimization, never the complete set.
  -- Do not attach an arbitrary first Person when an identifier matches several.
  if pg_catalog.cardinality(people_ids) = 1 and known_person_id is null
    and not exists(select 1 from app.company_suppressions as suppression
      where suppression.company_id = p_company_id and suppression.person_id = people_ids[1]) then
    update app.company_suppressions as suppression set person_id = people_ids[1] where suppression.id = target_id;
  end if;
  insert into app.suppression_events(suppression_id, action, reason, actor_kind, external_actor_id, occurred_at, correlation_id)
  values(target_id, event_action, p_reason, 'external_user'::app.actor_kind, p_external_actor_id, p_occurred_at, p_correlation_id);
  select * into cascade_result from private.cascade_company_suppression(
    p_company_id, people_ids, target_id, p_correlation_id,
    'system'::app.actor_kind, null, null, p_occurred_at);
  -- The historical operand is memberships plus enrollments, kept so existing
  -- callers and pgTAP 37/38 read the same number they always did.
  return query select result_outcome, target_id,
    cascade_result.blocked_member_count + cascade_result.stopping_enrollment_count,
    cascade_result.queued_provider_stop_count;
end
$function$;

create function private.record_submission_decision(
  p_submission_id uuid,p_action_nonce uuid,p_channel_id text,p_trigger_id text,
  p_team_id text,p_user_id text,p_display_name text,p_decision text,
  p_reason_codes text[],p_note_text text,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare s app.submissions%rowtype; existing app.submission_decisions%rowtype;
  checked text; command_hash text; normalized_note text:=nullif(pg_catalog.btrim(p_note_text),'');
  reason_code text; labels text[]:='{}'; label text; actor_id uuid; connection_id uuid;
  decision_id uuid:=pg_catalog.gen_random_uuid(); feedback_id uuid; suppression_id uuid; event_id uuid;
  person_id uuid; identifiers jsonb; suppressed record; transitioned record; decision_json jsonb;
begin
  if p_trigger_id is null or pg_catalog.char_length(p_trigger_id) not between 1 and 200
    or p_decision is null or p_decision not in ('approve','pass') or p_reason_codes is null
    or pg_catalog.cardinality(p_reason_codes)>10 or p_correlation_id is null
    or pg_catalog.char_length(coalesce(normalized_note,''))>4000
    or pg_catalog.char_length(coalesce(p_display_name,''))>255 then
    raise exception using errcode='22023',message='Client decision input is invalid.'; end if;
  checked:=private.slack_action_check(p_submission_id,p_action_nonce,p_channel_id,p_team_id,p_user_id);
  if checked not in ('ok','not_pending') then return private.slack_outcome(checked); end if;
  command_hash:=private.slack_hash(pg_catalog.jsonb_build_object('submissionId',p_submission_id,
    'nonce',p_action_nonce,'channel',p_channel_id,'team',p_team_id,'user',p_user_id,'decision',p_decision,
    'reasons',p_reason_codes,'note',normalized_note));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slack-trigger:'||p_trigger_id,0));
  begin
    perform private.lock_slack_submission_scope(p_submission_id);
    checked:=private.slack_action_check(p_submission_id,p_action_nonce,p_channel_id,p_team_id,p_user_id);
    if checked not in ('ok','not_pending') then
      raise exception using errcode='P0004',message=checked; end if;
    select * into s from app.submissions where id=p_submission_id;
    select * into existing from app.submission_decisions where slack_interaction_id=p_trigger_id;
    if existing.id is not null then
      if existing.submission_id<>s.id or existing.request_hash is distinct from command_hash then
        raise exception using errcode='P0004',message='idempotency_conflict'; end if;
      return private.slack_outcome('replayed')||pg_catalog.jsonb_build_object('decision',private.slack_decision_document(s.id),
        'feedbackEventId',existing.feedback_event_id,'suppressionId',existing.company_suppression_id,
        'outboxEventId',(select id from app.outbox_events where idempotency_key='submission.card.update.requested.v1:'||s.id::text||':decision'));
    end if;
    select * into existing from app.submission_decisions where submission_id=s.id;
    if existing.id is not null then
      return private.slack_outcome('already_decided')||pg_catalog.jsonb_build_object('decision',private.slack_decision_document(s.id),
        'feedbackEventId',existing.feedback_event_id,'suppressionId',null,'outboxEventId',null);
    end if;
    if checked<>'ok' then raise exception using errcode='P0004',message=checked; end if;
    if p_decision='approve' and pg_catalog.cardinality(p_reason_codes)>0 then
      raise exception using errcode='P0004',message='invalid_reason'; end if;
    if p_decision='pass' and pg_catalog.cardinality(p_reason_codes)=0 and normalized_note is null then
      raise exception using errcode='P0004',message='empty_pass'; end if;
    foreach reason_code in array p_reason_codes loop
      label:=case reason_code when 'too_senior' then 'Too senior' when 'too_junior' then 'Too junior'
        when 'not_right_background' then 'Not the right background' when 'compensation_mismatch' then 'Compensation mismatch'
        when 'location' then 'Location' when 'already_known' then 'We already know this person' else null end;
      if label is null and reason_code like 'brain:%' then
        select display_text into label from app.role_brain_items where role_brain_version_id=s.role_brain_version_id
          and section='anti_pattern' and 'brain:'||id::text=reason_code;
      end if;
      if label is null or (select pg_catalog.count(*) from pg_catalog.unnest(p_reason_codes) x where x=reason_code)>1 then
        raise exception using errcode='P0004',message='invalid_reason'; end if;
      labels:=pg_catalog.array_append(labels,label);
    end loop;
    select i.provider_connection_id into connection_id from app.slack_channels c
      join app.slack_installations i on i.id=c.slack_installation_id where c.id=s.delivery_channel_id;
    actor_id:=private.upsert_slack_external_actor(connection_id,p_team_id,p_user_id,p_display_name,pg_catalog.transaction_timestamp());
    select c.person_id into person_id from app.candidacies c where c.id=s.candidacy_id;
    if p_decision='pass' then
      feedback_id:=pg_catalog.gen_random_uuid();
      insert into app.feedback_events(id,company_id,role_id,candidacy_id,submission_id,role_brain_version_id,
        kind,reason_text,structured_feedback_json,actor_kind,external_actor_id,occurred_at,source_type,source_id)
      values(feedback_id,s.company_id,s.role_id,s.candidacy_id,s.id,s.role_brain_version_id,'client_pass',normalized_note,
        pg_catalog.jsonb_build_object('schemaVersion',1,'reasonCodes',p_reason_codes,'reasonLabels',labels),
        'external_user',actor_id,pg_catalog.transaction_timestamp(),'submission',s.id);
      if 'already_known'=any(p_reason_codes) then
        identifiers:=private.triage_suppression_identifiers(person_id);
        select * into suppressed from private.apply_company_suppression(actor_id,s.company_id,
          s.delivery_snapshot_json->>'candidateName','client_dnc','slack_client_pass',identifiers,
          pg_catalog.transaction_timestamp(),p_correlation_id);
        if suppressed.outcome not in ('created','reactivated','already_suppressed','identifiers_added') then
          raise exception using errcode='23514',message='Client suppression could not be recorded.'; end if;
        suppression_id:=suppressed.suppression_id;
      end if;
    end if;
    decision_json:=pg_catalog.jsonb_build_object('id',decision_id,'decision',p_decision,'externalActorId',actor_id,
      'actorName',nullif(pg_catalog.btrim(p_display_name),''),'workspaceId',p_team_id,
      'occurredAt',pg_catalog.transaction_timestamp(),'note',normalized_note,'reasonCodes',p_reason_codes,
      'reasonLabels',labels,'roleBrainVersionId',s.role_brain_version_id);
    insert into app.submission_decisions(id,submission_id,decision,decision_source,note_text,feedback_event_id,
      actor_kind,external_actor_id,occurred_at,slack_interaction_id,request_hash,client_snapshot_json,company_suppression_id)
    values(decision_id,s.id,p_decision,'client',normalized_note,feedback_id,'external_user',actor_id,
      pg_catalog.transaction_timestamp(),p_trigger_id,command_hash,decision_json,suppression_id);
    update app.submissions set status=(case p_decision when 'approve' then 'approved' else 'passed' end)::app.submission_status,
      decided_at=pg_catalog.transaction_timestamp(),lock_version=lock_version+1,updated_at=pg_catalog.transaction_timestamp() where id=s.id;
    select * into transitioned from private.transition_candidate(s.candidacy_id,
      (case p_decision when 'approve' then 'client_approved' else 'client_passed' end)::app.candidate_pipeline_state,
      'external_user',null,null,actor_id,null,'submission_decision',decision_id,
      case when p_decision='pass' then coalesce(normalized_note,pg_catalog.array_to_string(labels,', ')) else null end,
      null,pg_catalog.transaction_timestamp(),p_correlation_id,null,'{}');
    if transitioned.outcome not in ('transitioned','already_applied') then
      raise exception using errcode='23514',message='Client decision pipeline transition refused.'; end if;
    perform private.complete_operator_task_for('submission',s.id,'pending_client_chase','client_decided',p_correlation_id);
    perform private.raise_submission_operator_task(s.id,case when p_decision='approve' then 'post_approval_intro' else 'client_passed' end);
    if p_decision='approve' then perform private.slack_reopen_submission_thread(s.id); end if;
    event_id:=private.append_slack_decision_update(s.id,p_correlation_id);
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,external_actor_id,correlation_id,after_json,occurred_at)
    values('submission.client_decided','submission',s.id,'external_user',actor_id,p_correlation_id,
      pg_catalog.jsonb_build_object('decision',p_decision,'decisionId',decision_id,'feedbackEventId',feedback_id,'suppressionId',suppression_id),pg_catalog.transaction_timestamp());
    return private.slack_outcome('recorded')||pg_catalog.jsonb_build_object('decision',decision_json,
      'feedbackEventId',feedback_id,'suppressionId',suppression_id,'outboxEventId',event_id);
  exception when sqlstate 'P0004' then
    get stacked diagnostics checked=message_text;
    return private.slack_outcome(checked);
  end;
end
$function$;

create function private.slack_attachments_valid(p_attachments jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare item jsonb;
begin
  if p_attachments is null or pg_catalog.jsonb_typeof(p_attachments)<>'array'
    or pg_catalog.jsonb_array_length(p_attachments)>20 then return false; end if;
  for item in select value from pg_catalog.jsonb_array_elements(p_attachments) loop
    if pg_catalog.jsonb_typeof(item)<>'object' or not (item ?& array['name','mediaType','url'])
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(item))<>3
      or pg_catalog.jsonb_typeof(item->'name')<>'string'
      or pg_catalog.char_length(item->>'name') not between 1 and 255
      or (item->'mediaType'<>'null'::jsonb and (pg_catalog.jsonb_typeof(item->'mediaType')<>'string'
        or pg_catalog.char_length(item->>'mediaType') not between 1 and 100))
      or pg_catalog.jsonb_typeof(item->'url')<>'string'
      or pg_catalog.char_length(item->>'url')>2048 or item->>'url' !~ '^https://[^[:space:]]+$'
      then return false; end if;
  end loop;
  return true;
end
$function$;

create function private.record_slack_thread_message(
  p_provider_connection_id uuid,p_channel_id text,p_thread_ts text,p_message_ts text,
  p_event_id text,p_actor_team_id text,p_actor_user_id text,p_display_name text,
  p_is_bot boolean,p_body_text text,p_attachments jsonb,p_occurred_at timestamptz,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare scope record; receipt app.slack_thread_events%rowtype; existing app.messages%rowtype;
  command_hash text; message_id uuid:=pg_catalog.gen_random_uuid(); actor_id uuid;
  actor_team text:=p_actor_team_id; actor_user text:=p_actor_user_id;
begin
  if p_provider_connection_id is null or p_channel_id is null or p_channel_id !~ '^[A-Z][A-Z0-9]{1,63}$'
    or p_thread_ts is null or p_thread_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
    or p_message_ts is null or p_message_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
    or p_event_id is null or pg_catalog.char_length(p_event_id) not between 1 and 200
    or p_is_bot is null or p_body_text is null or pg_catalog.char_length(p_body_text)>40000
    or p_occurred_at is null or p_correlation_id is null or not private.slack_attachments_valid(p_attachments)
    or pg_catalog.char_length(coalesce(p_display_name,''))>255
    or (not p_is_bot and (p_actor_team_id is null or p_actor_user_id is null))
    or (p_actor_team_id is not null and p_actor_team_id !~ '^[A-Z][A-Z0-9]{1,63}$')
    or (p_actor_user_id is not null and p_actor_user_id !~ '^[A-Z][A-Z0-9]{1,63}$') then
    raise exception using errcode='22023',message='Slack message input is invalid.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slack-event:'||p_provider_connection_id::text||':'||p_event_id,0));
  select c.id conversation_id,c.company_id,c.role_id,c.candidacy_id,s.id submission_id,
    candidate.person_id,i.team_id,i.bot_user_id
  into scope from app.conversations c join app.submissions s on s.id=c.submission_id
  join app.slack_channels ch on ch.id=s.delivery_channel_id
  join app.slack_installations i on i.id=ch.slack_installation_id
  join app.candidacies candidate on candidate.id=s.candidacy_id
  where c.provider_connection_id=p_provider_connection_id and c.channel='slack'
    and c.external_thread_id=p_thread_ts and ch.channel_id=p_channel_id
    and s.slack_conversation_id=c.id for update of c;
  if not found then return private.slack_outcome('unmatched'); end if;
  command_hash:=private.slack_hash(pg_catalog.jsonb_build_object('channel',p_channel_id,'thread',p_thread_ts,
    'message',p_message_ts,'body',p_body_text,'attachments',p_attachments,'at',p_occurred_at));
  select * into receipt from app.slack_thread_events where provider_connection_id=p_provider_connection_id and external_event_id=p_event_id;
  if receipt.message_id is not null then
    if receipt.request_hash<>command_hash then return private.slack_outcome('conflict'); end if;
    return private.slack_outcome('replayed')||pg_catalog.jsonb_build_object('messageId',receipt.message_id);
  end if;
  select * into existing from app.messages where provider_connection_id=p_provider_connection_id
    and channel='slack' and external_message_id=p_message_ts for update;
  if existing.id is not null then
    if existing.conversation_id<>scope.conversation_id then return private.slack_outcome('conflict'); end if;
    message_id:=existing.id;
  else
    if p_is_bot then actor_team:=coalesce(actor_team,scope.team_id); actor_user:=coalesce(actor_user,scope.bot_user_id); end if;
    if actor_team is null or actor_user is null then return private.slack_outcome('unmatched'); end if;
    actor_id:=private.upsert_slack_external_actor(p_provider_connection_id,actor_team,actor_user,p_display_name,p_occurred_at);
    insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,
      sender_actor_kind,sender_external_actor_id,sender_provider_connection_id,body_text,external_message_id,
      external_parent_message_id,provider_connection_id,delivery_status,occurred_at,slack_attachments_json,slack_last_event_at)
    values(message_id,scope.conversation_id,scope.company_id,scope.role_id,scope.candidacy_id,scope.person_id,'slack',
      case when actor_team=scope.team_id then 'outbound'::app.message_direction else 'inbound'::app.message_direction end,
      case when p_is_bot then 'provider'::app.actor_kind else 'external_user'::app.actor_kind end,
      case when p_is_bot then null else actor_id end,case when p_is_bot then p_provider_connection_id else null end,
      p_body_text,p_message_ts,p_thread_ts,p_provider_connection_id,'received',p_occurred_at,p_attachments,p_occurred_at);
  end if;
  insert into app.slack_thread_events(provider_connection_id,external_event_id,message_id,request_hash)
    values(p_provider_connection_id,p_event_id,message_id,command_hash);
  update app.conversations set last_message_at=greatest(last_message_at,p_occurred_at),updated_at=pg_catalog.transaction_timestamp()
    where id=scope.conversation_id;
  return private.slack_outcome(case when existing.id is null then 'recorded' else 'replayed' end)
    ||pg_catalog.jsonb_build_object('messageId',message_id);
end
$function$;

create function private.record_slack_message_revision(
  p_provider_connection_id uuid,p_channel_id text,p_message_ts text,p_event_id text,
  p_revision_kind text,p_body_text text,p_attachments jsonb,p_occurred_at timestamptz,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare message_row app.messages%rowtype; receipt app.slack_thread_events%rowtype;
  command_hash text; stale boolean;
begin
  if p_provider_connection_id is null or p_channel_id is null or p_channel_id !~ '^[A-Z][A-Z0-9]{1,63}$'
    or p_message_ts is null or p_message_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$' or p_event_id is null
    or pg_catalog.char_length(p_event_id) not between 1 and 200 or p_revision_kind is null
    or p_revision_kind not in ('edited','deleted') or (p_revision_kind='edited' and p_body_text is null)
    or pg_catalog.char_length(coalesce(p_body_text,''))>40000 or not private.slack_attachments_valid(p_attachments)
    or p_occurred_at is null or p_correlation_id is null then
    raise exception using errcode='22023',message='Slack revision input is invalid.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slack-event:'||p_provider_connection_id::text||':'||p_event_id,0));
  perform 1 from app.conversations c where c.id=(select m.conversation_id from app.messages m where m.provider_connection_id=p_provider_connection_id and m.channel='slack' and m.external_message_id=p_message_ts) for update;
  select m.* into message_row from app.messages m join app.conversations c on c.id=m.conversation_id
    join app.submissions s on s.id=c.submission_id join app.slack_channels ch on ch.id=s.delivery_channel_id
    where m.provider_connection_id=p_provider_connection_id and m.channel='slack'
      and m.external_message_id=p_message_ts and ch.channel_id=p_channel_id
      and s.slack_conversation_id=c.id for update of m;
  if message_row.id is null then return private.slack_outcome('unmatched'); end if;
  command_hash:=private.slack_hash(pg_catalog.jsonb_build_object('channel',p_channel_id,'message',p_message_ts,
    'kind',p_revision_kind,'body',p_body_text,'attachments',p_attachments,'at',p_occurred_at));
  select * into receipt from app.slack_thread_events where provider_connection_id=p_provider_connection_id and external_event_id=p_event_id;
  if receipt.message_id is not null then
    if receipt.request_hash<>command_hash then return private.slack_outcome('conflict'); end if;
    return private.slack_outcome('replayed')||pg_catalog.jsonb_build_object('messageId',receipt.message_id);
  end if;
  stale:=p_occurred_at<coalesce(message_row.slack_last_event_at,message_row.occurred_at)
    or (message_row.slack_deleted_at is not null and p_revision_kind='edited');
  insert into app.message_revisions(message_id,provider_connection_id,external_event_id,kind,
    previous_body_text,new_body_text,previous_attachments_json,new_attachments_json,occurred_at)
  values(message_row.id,p_provider_connection_id,p_event_id,p_revision_kind,message_row.body_text,
    case when p_revision_kind='edited' then p_body_text end,message_row.slack_attachments_json,
    case when p_revision_kind='edited' then p_attachments end,p_occurred_at);
  insert into app.slack_thread_events(provider_connection_id,external_event_id,message_id,request_hash)
  values(p_provider_connection_id,p_event_id,message_row.id,command_hash);
  if not stale then
    update app.messages set body_text=case when p_revision_kind='edited' then p_body_text else body_text end,
      slack_attachments_json=case when p_revision_kind='edited' then p_attachments else slack_attachments_json end,
      slack_edited_at=case when p_revision_kind='edited' then p_occurred_at else slack_edited_at end,
      slack_deleted_at=case when p_revision_kind='deleted' then p_occurred_at else slack_deleted_at end,
      slack_last_event_at=p_occurred_at where id=message_row.id;
  end if;
  update app.conversations set last_message_at=greatest(last_message_at,p_occurred_at),updated_at=pg_catalog.transaction_timestamp()
    where id=message_row.conversation_id;
  return private.slack_outcome(case when stale then 'stale' else 'recorded' end)||pg_catalog.jsonb_build_object('messageId',message_row.id);
end
$function$;

create function private.record_submission_decision_correction(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_submission_id uuid,p_decision text,
  p_note_text text,p_expected_lock_version bigint,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare s app.submissions%rowtype; original app.submission_decisions%rowtype;
  prior app.submission_decision_corrections%rowtype; correction_id uuid:=pg_catalog.gen_random_uuid();
  command_hash text; note text:=nullif(pg_catalog.btrim(p_note_text),''); transitioned record;
  new_version bigint; thread_id uuid; latest_reply_id uuid;
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  if p_submission_id is null or p_decision is null or p_decision not in ('approve','pass')
    or p_expected_lock_version is null or p_expected_lock_version<0 or p_idempotency_key is null
    or p_correlation_id is null or pg_catalog.char_length(coalesce(note,''))>4000 then
    raise exception using errcode='22023',message='Correction input is invalid.'; end if;
  if note is null then return private.slack_outcome('note_required'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slack-correction:'||p_actor_member_id::text||':'||p_idempotency_key::text,0));
  command_hash:=private.slack_hash(pg_catalog.jsonb_build_object('submission',p_submission_id,'decision',p_decision,
    'note',note,'version',p_expected_lock_version));
  select * into prior from app.submission_decision_corrections where actor_member_id=p_actor_member_id and idempotency_key=p_idempotency_key;
  if prior.id is not null then
    if prior.request_hash<>command_hash then return private.slack_outcome('idempotency_conflict'); end if;
    select lock_version into new_version from app.submissions where id=prior.submission_id;
    return private.slack_outcome('replayed')||pg_catalog.jsonb_build_object('correction',private.slack_correction_document(prior.id),'lockVersion',new_version);
  end if;
  perform private.lock_slack_submission_scope(p_submission_id);
  select * into s from app.submissions where id=p_submission_id;
  if s.id is null then return private.slack_outcome('not_found'); end if;
  select * into original from app.submission_decisions where submission_id=s.id and decision_source='client';
  if original.id is null then return private.slack_outcome('not_decided'); end if;
  if s.lock_version<>p_expected_lock_version then return private.slack_outcome('conflict')||pg_catalog.jsonb_build_object('lockVersion',s.lock_version); end if;
  if exists(select 1 from app.candidacies where id=s.candidacy_id and current_pipeline_state not in ('client_passed','client_approved')) then
    return private.slack_outcome('correction_not_supported'); end if;
  insert into app.submission_decision_corrections(id,submission_id,original_decision_id,role_id,company_id,
    decision,note_text,actor_member_id,submission_lock_version,idempotency_key,request_hash,correlation_id)
  values(correction_id,s.id,original.id,s.role_id,s.company_id,p_decision,note,p_actor_member_id,s.lock_version+1,p_idempotency_key,command_hash,p_correlation_id);
  if exists(select 1 from app.candidacies where id=s.candidacy_id and current_pipeline_state =
    (case p_decision when 'approve' then 'client_passed' else 'client_approved' end)::app.candidate_pipeline_state) then
    select * into transitioned from private.transition_candidate(s.candidacy_id,
      (case p_decision when 'approve' then 'client_approved' else 'client_passed' end)::app.candidate_pipeline_state,
      'member',p_actor_member_id,
      null,null,null,'submission_decision_correction',correction_id,note,null,pg_catalog.transaction_timestamp(),p_correlation_id,null,'{}');
    if transitioned.outcome not in ('transitioned','already_applied') then
      raise exception using errcode='23514',message='Correction pipeline transition refused.'; end if;
  end if;
  -- The original Submission status and client decision remain historical truth.
  update app.submissions set lock_version=lock_version+1,updated_at=pg_catalog.transaction_timestamp()
    where id=s.id returning lock_version into new_version;
  if p_decision='approve' then
    perform private.slack_reopen_submission_thread(s.id);
    perform private.complete_operator_task_for('submission',s.id,'client_passed','correction_approved',p_correlation_id);
    perform private.raise_submission_operator_task(s.id,'post_approval_intro');
  else
    perform private.complete_operator_task_for('submission',s.id,'post_approval_intro','correction_passed',p_correlation_id);
    perform private.raise_submission_operator_task(s.id,'client_passed');
    -- Approve reopened only the submitted reply. A later candidate reply must
    -- remain open for a Member, so close only that same thread/reply lineage.
    select m.conversation_id into thread_id from app.messages m where m.id=s.submitted_from_reply_message_id;
    select r.message_id into latest_reply_id from app.replies r join app.messages m on m.id=r.message_id
      where m.conversation_id=thread_id order by r.received_at desc,r.message_id desc limit 1;
    if latest_reply_id=s.submitted_from_reply_message_id
      and exists(select 1 from app.conversations c where c.id=thread_id and c.candidacy_id=s.candidacy_id and c.triage_state='open')
      and exists(select 1 from app.replies r where r.message_id=latest_reply_id and r.triage_status in ('open','unread')) then
      perform private.close_triage_thread_internal(thread_id,latest_reply_id,'submitted',p_actor_member_id,null,null);
    end if;
  end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values('submission.correction_recorded','submission',s.id,'member',p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('correctionId',correction_id,'decision',p_decision),pg_catalog.transaction_timestamp());
  return private.slack_outcome('recorded')||pg_catalog.jsonb_build_object('correction',private.slack_correction_document(correction_id),'lockVersion',new_version);
end
$function$;

create function private.slack_task_work_is_done(p_task_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select case t.type
    when 'pending_client_chase' then s.status<>'pending'
    when 'submission_delivery_failed' then s.slack_message_external_id is not null
    when 'post_approval_intro' then c.current_pipeline_state in ('introduced','scheduled','interviewing','offer')
    when 'slack_channel_unhealthy' then exists(select 1 from app.slack_channels ch where ch.company_id=t.company_id
      and ch.retired_at is null and ch.status='connected')
    else false end
  from app.operator_tasks t left join app.submissions s on s.id=t.submission_id
    left join app.candidacies c on c.id=t.candidacy_id where t.id=p_task_id
$function$;
create function private.change_slack_operator_task(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_task_id uuid,p_idempotency_key uuid,
  p_correlation_id uuid,p_restore boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare t app.operator_tasks%rowtype; previous app.idempotency_records%rowtype;
  idempotency_scope text:='slack_task:'||p_actor_member_id::text; command_hash text; response jsonb;
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  if p_task_id is null or p_idempotency_key is null or p_correlation_id is null or p_restore is null then
    raise exception using errcode='22023',message='Task change input is invalid.'; end if;
  if not private.slack_task_is_visible(p_task_id,p_actor_member_id) then return private.slack_outcome('not_found'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(idempotency_scope||':'||p_idempotency_key::text,0));
  command_hash:=private.slack_hash(pg_catalog.jsonb_build_object('task',p_task_id,'restore',p_restore));
  select * into previous from app.idempotency_records i where i.scope=idempotency_scope and idempotency_key=p_idempotency_key::text;
  if previous.id is not null then
    if previous.request_hash<>command_hash then return private.slack_outcome('idempotency_conflict'); end if;
    return private.slack_outcome('replayed')||pg_catalog.jsonb_build_object('taskId',p_task_id);
  end if;
  select * into t from app.operator_tasks where id=p_task_id for update;
  if p_restore then
    if t.status='completed' and private.slack_task_work_is_done(t.id) then return private.slack_outcome('work_completed'); end if;
    if t.status<>'dismissed' then return private.slack_outcome('not_dismissed'); end if;
    if t.dismissed_at is null or t.dismissed_at<=pg_catalog.transaction_timestamp()-interval '7 days' then return private.slack_outcome('restore_expired'); end if;
    if private.slack_task_work_is_done(t.id) then return private.slack_outcome('work_completed'); end if;
    if exists(select 1 from app.operator_tasks where dedupe_key=t.dedupe_key and status='open') then return private.slack_outcome('dedupe_conflict'); end if;
    update app.operator_tasks set status='open',completed_at=null,dismissed_at=null,dismissed_by_member_id=null where id=t.id;
  else
    if t.status<>'open' then return private.slack_outcome('not_open'); end if;
    update app.operator_tasks set status='dismissed',completed_at=pg_catalog.transaction_timestamp(),
      dismissed_at=pg_catalog.transaction_timestamp(),dismissed_by_member_id=p_actor_member_id where id=t.id;
  end if;
  response:=private.slack_outcome(case when p_restore then 'restored' else 'dismissed' end)||pg_catalog.jsonb_build_object('taskId',t.id);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
  values(idempotency_scope,p_idempotency_key::text,command_hash,'completed','operator_task',t.id,response,
    pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values(case when p_restore then 'operator_task.restored' else 'operator_task.dismissed' end,'operator_task',t.id,'member',p_actor_member_id,
    p_correlation_id,pg_catalog.jsonb_build_object('status',case when p_restore then 'open' else 'dismissed' end),pg_catalog.transaction_timestamp());
  return response;
end
$function$;
create function private.dismiss_operator_task(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_task_id uuid,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $function$
  select private.change_slack_operator_task(p_actor_member_id,p_actor_auth_user_id,p_task_id,p_idempotency_key,p_correlation_id,false)
$function$;
create function private.restore_operator_task(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_task_id uuid,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $function$
  select private.change_slack_operator_task(p_actor_member_id,p_actor_auth_user_id,p_task_id,p_idempotency_key,p_correlation_id,true)
$function$;
create function private.raise_pending_client_chase_tasks(p_now timestamptz,p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare s record; policy app.slack_client_policy%rowtype; raised integer:=0;
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode='22023',message='Chase sweep input is invalid.'; end if;
  select * into policy from app.slack_client_policy where singleton;
  for s in select candidate.id from app.submissions candidate
    where candidate.status='pending' and not exists(select 1 from app.operator_tasks t where t.submission_id=candidate.id and t.type='pending_client_chase')
      and case when policy.local_delay_seconds is null then private.slack_business_days(candidate.posted_at,p_now)>=policy.business_days
        else candidate.posted_at<=p_now-pg_catalog.make_interval(secs=>policy.local_delay_seconds) end
    order by candidate.posted_at,candidate.id limit p_limit for update skip locked
  loop
    perform private.raise_submission_operator_task(s.id,'pending_client_chase');
    raised:=raised+1;
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'raisedCount',raised);
end
$function$;

create function private.slack_client_state_document(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('submissionId',s.id,'candidacyId',s.candidacy_id,
    'conversationId',m.conversation_id,'roleId',s.role_id,'companyId',s.company_id,'companyName',co.name,
    'candidateName',coalesce(s.delivery_snapshot_json->>'candidateName',person.full_name),
    'roleTitle',coalesce(s.delivery_snapshot_json->>'roleTitle',r.title),'status',s.status::text,
    'lockVersion',s.lock_version,'postedAt',s.posted_at,'decidedAt',s.decided_at,'cardUrl',s.card_permalink,
    'roleBrainVersionId',s.role_brain_version_id,'decision',private.slack_decision_document(s.id),
    'correction',(select private.slack_correction_document(c.id) from app.submission_decision_corrections c
      where c.submission_id=s.id order by c.submission_lock_version desc limit 1),
    'messages',coalesce((select pg_catalog.jsonb_agg(page.document order by page.occurred_at,page.id) from (
      select msg.id,msg.occurred_at,pg_catalog.jsonb_build_object('id',msg.id,'externalMessageId',msg.external_message_id,
        'actorName',actor.display_name,'workspaceId',actor.external_workspace_id,
        'isBot',msg.sender_actor_kind='provider','bodyText',msg.body_text,'attachments',msg.slack_attachments_json,
        'occurredAt',msg.occurred_at,'editedAt',msg.slack_edited_at,'deletedAt',msg.slack_deleted_at) document
      from app.messages msg left join app.external_actors actor on actor.id=msg.sender_external_actor_id
      where msg.conversation_id=s.slack_conversation_id and msg.channel='slack'
      order by msg.occurred_at desc,msg.id desc limit 200) page),'[]'::jsonb),
    'messagesTruncated',(select pg_catalog.count(*)>200 from app.messages msg where msg.conversation_id=s.slack_conversation_id and msg.channel='slack'))
  from app.submissions s join app.companies co on co.id=s.company_id join app.roles r on r.id=s.role_id
  join app.candidacies candidate on candidate.id=s.candidacy_id join app.people person on person.id=candidate.person_id
  left join app.messages m on m.id=s.submitted_from_reply_message_id where s.id=p_submission_id
$function$;
create function private.load_submission_client_state(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_submission_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare state jsonb;
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  if p_submission_id is null then raise exception using errcode='22023',message='Submission read input is invalid.'; end if;
  state:=private.slack_client_state_document(p_submission_id);
  if state is null then return private.slack_outcome('not_found'); end if;
  return private.slack_outcome('loaded')||pg_catalog.jsonb_build_object('state',state);
end
$function$;
create function private.slack_task_document(p_task_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('id',t.id,'type',t.type,'status',t.status,'companyId',t.company_id,
    'companyName',co.name,'companySlug',co.slug,'roleId',t.role_id,'roleTitle',r.title,
    'hiringManagerName',nullif(pg_catalog.btrim(r.hiring_manager_name),''),
    'candidacyId',t.candidacy_id,'submissionId',t.submission_id,
    'candidateName',coalesce(s.delivery_snapshot_json->>'candidateName',person.full_name),
    'conversationId',m.conversation_id,'cardUrl',s.card_permalink,'createdAt',t.created_at,
    'dismissedAt',t.dismissed_at,'reason',case t.type
      when 'client_passed' then coalesce((select case when c.decision='pass' then c.note_text end
        from app.submission_decision_corrections c where c.submission_id=s.id
        order by c.submission_lock_version desc limit 1),
        private.slack_decision_document(s.id)->'reasonLabels'->>0,
        private.slack_decision_document(s.id)->>'note')
      when 'submission_delivery_failed' then s.delivery_last_error
      when 'slack_channel_unhealthy' then (select health_reason from app.slack_channels where company_id=t.company_id and retired_at is null limit 1)
      else null end,'postedAt',s.posted_at,'businessDays',case when s.posted_at is not null then private.slack_business_days(s.posted_at,pg_catalog.transaction_timestamp()) end)
  from app.operator_tasks t join app.companies co on co.id=t.company_id left join app.roles r on r.id=t.role_id
    left join app.submissions s on s.id=t.submission_id left join app.candidacies candidate on candidate.id=t.candidacy_id
    left join app.people person on person.id=candidate.person_id left join app.messages m on m.id=s.submitted_from_reply_message_id
  where t.id=p_task_id
$function$;
create function private.load_operator_tasks(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare rows_json jsonb; more boolean;
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception using errcode='22023',message='Task page input is invalid.'; end if;
  select coalesce(pg_catalog.jsonb_agg(private.slack_task_document(page.id)
    order by (page.status='open') desc,page.created_at desc,page.id desc),'[]') into rows_json
  from (select id,status,created_at from app.operator_tasks t where private.slack_task_is_visible(t.id,p_actor_member_id)
    and (t.status='open' or (t.status='dismissed' and t.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'))
    order by (t.status='open') desc,t.created_at desc,t.id desc limit p_limit) page;
  select pg_catalog.count(*)>p_limit into more from app.operator_tasks t where private.slack_task_is_visible(t.id,p_actor_member_id)
    and (t.status='open' or (t.status='dismissed' and t.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'));
  return private.slack_outcome('loaded')||pg_catalog.jsonb_build_object('generatedAt',pg_catalog.transaction_timestamp(),'rows',rows_json,'truncated',more);
end
$function$;
create function private.count_open_operator_tasks(p_actor_member_id uuid,p_actor_auth_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  return private.slack_outcome('loaded')||pg_catalog.jsonb_build_object('count',(select pg_catalog.count(*) from app.operator_tasks t
    where t.status='open' and private.slack_task_is_visible(t.id,p_actor_member_id)));
end
$function$;
create function private.load_role_submissions(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare rows_json jsonb; more boolean; pending_count integer; oldest_days integer;
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  if p_role_id is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode='22023',message='Role submission page input is invalid.'; end if;
  if not exists(select 1 from app.roles where id=p_role_id) then return private.slack_outcome('not_found'); end if;
  select coalesce(pg_catalog.jsonb_agg(private.slack_client_state_document(page.id) order by page.post_requested_at desc,page.id desc),'[]') into rows_json
    from (select id,post_requested_at from app.submissions where role_id=p_role_id order by post_requested_at desc,id desc limit p_limit) page;
  select pg_catalog.count(*)>p_limit into more from app.submissions where role_id=p_role_id;
  select pg_catalog.count(*)::integer,private.slack_business_days(pg_catalog.min(posted_at),pg_catalog.transaction_timestamp())
    into pending_count,oldest_days from app.submissions where role_id=p_role_id and status='pending';
  return private.slack_outcome('loaded')||pg_catalog.jsonb_build_object('generatedAt',pg_catalog.transaction_timestamp(),
    'rows',rows_json,'truncated',more,'pendingCount',pending_count,'oldestPendingBusinessDays',case when pending_count=0 then null else oldest_days end);
end
$function$;
create function private.load_triage_thread_with_client_state(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_conversation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare original jsonb; submission_id uuid;
begin
  original:=private.load_triage_thread(p_actor_member_id,p_actor_auth_user_id,p_conversation_id);
  if original->>'outcome'<>'loaded' then return pg_catalog.jsonb_build_object('schemaVersion',2,'outcome',original->>'outcome'); end if;
  select s.id into submission_id from app.submissions s join app.messages m on m.id=s.submitted_from_reply_message_id
    where m.conversation_id=p_conversation_id order by s.attempt_number desc,s.id desc limit 1;
  return pg_catalog.jsonb_build_object('schemaVersion',2,'outcome','loaded','triage',original,
    'clientState',private.slack_client_state_document(submission_id));
end
$function$;
create function private.load_member_sending_facets_with_client_decisions(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_campaign_id uuid,p_page_membership_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare original jsonb; members jsonb;
begin
  original:=private.load_member_sending_facets_with_client_delivery(p_actor_member_id,p_actor_auth_user_id,p_campaign_id,p_page_membership_ids);
  if original->>'outcome'<>'loaded' then return original||pg_catalog.jsonb_build_object('schemaVersion',3); end if;
  select coalesce(pg_catalog.jsonb_agg(case when item.value->'clientDelivery'='null'::jsonb then item.value
    else pg_catalog.jsonb_set(item.value,'{clientDelivery}',item.value->'clientDelivery'||pg_catalog.jsonb_build_object(
      'decision',private.slack_decision_document((item.value->'clientDelivery'->>'submissionId')::uuid),
      'correction',(select private.slack_correction_document(c.id) from app.submission_decision_corrections c
        where c.submission_id=(item.value->'clientDelivery'->>'submissionId')::uuid order by c.submission_lock_version desc limit 1))) end
    order by item.ordinal),'[]') into members from pg_catalog.jsonb_array_elements(original->'members') with ordinality item(value,ordinal);
  return pg_catalog.jsonb_set(original,'{members}',members)||pg_catalog.jsonb_build_object('schemaVersion',3);
end
$function$;

create function private.mark_submission_decision_card_updated(
  p_submission_id uuid,p_decision_id uuid,p_card_message_ts text,p_notice_ts text,p_notice_text text,p_now timestamptz)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare s app.submissions%rowtype; conversation_row app.conversations%rowtype; previous app.messages%rowtype;
begin
  if p_submission_id is null or p_decision_id is null or p_card_message_ts is null or p_notice_ts is null
    or p_card_message_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$' or p_notice_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
    or p_card_message_ts=p_notice_ts or p_now is null or p_notice_text is null
    or pg_catalog.char_length(p_notice_text) not between 1 and 4000 then
    raise exception using errcode='22023',message='Decision card receipt input is invalid.'; end if;
  select * into s from app.submissions where id=p_submission_id for update;
  if s.id is null then return private.slack_outcome('not_found'); end if;
  if s.status not in ('approved','passed') or s.slack_message_external_id is distinct from p_card_message_ts
    or not exists(select 1 from app.submission_decisions where id=p_decision_id and submission_id=s.id) then
    return private.slack_outcome('stale'); end if;
  select * into conversation_row from app.conversations where id=s.slack_conversation_id;
  select * into previous from app.messages where provider_connection_id=conversation_row.provider_connection_id
    and channel='slack' and external_message_id=p_notice_ts;
  if previous.id is not null and (previous.conversation_id<>conversation_row.id or previous.body_text<>p_notice_text) then
    return private.slack_outcome('conflict'); end if;
  if s.decision_card_updated_at is not null then
    return private.slack_outcome(case when s.decision_notice_external_id=p_notice_ts then 'replayed' else 'conflict' end); end if;
  insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,
    sender_actor_kind,sender_provider_connection_id,body_text,external_message_id,external_parent_message_id,
    provider_connection_id,delivery_status,sent_at,occurred_at)
  select conversation_row.id,s.company_id,s.role_id,s.candidacy_id,c.person_id,'slack','outbound','provider',
    conversation_row.provider_connection_id,p_notice_text,p_notice_ts,p_card_message_ts,conversation_row.provider_connection_id,'sent',p_now,p_now
  from app.candidacies c where c.id=s.candidacy_id
  on conflict(provider_connection_id,channel,external_message_id) where external_message_id is not null do nothing;
  update app.submissions set decision_card_updated_at=p_now,decision_notice_external_id=p_notice_ts,
    updated_at=pg_catalog.transaction_timestamp() where id=s.id;
  update app.conversations set last_message_at=greatest(last_message_at,p_now) where id=conversation_row.id;
  return private.slack_outcome('recorded');
end
$function$;
-- Match the original card before exposing installation or author identity.
create function private.load_slack_thread_context(
  p_provider_connection_id uuid,p_channel_id text,p_thread_ts text,p_actor_user_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare matched record; actor_document jsonb;
begin
  if p_provider_connection_id is null or p_channel_id is null
    or p_channel_id !~ '^[A-Z][A-Z0-9]{1,63}$' or p_thread_ts is null
    or p_thread_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
    or (p_actor_user_id is not null and p_actor_user_id !~ '^[A-Z][A-Z0-9]{1,63}$') then
    raise exception using errcode='22023',message='Slack thread context input is invalid.'; end if;
  select s.id as submission_id,i.team_id,i.bot_user_id into matched
  from app.submissions s join app.slack_channels ch on ch.id=s.delivery_channel_id
    join app.slack_installations i on i.id=ch.slack_installation_id
    join app.conversations c on c.id=s.slack_conversation_id
  where i.provider_connection_id=p_provider_connection_id and c.provider_connection_id=p_provider_connection_id
    and ch.channel_id=p_channel_id and s.slack_message_external_id=p_thread_ts;
  if matched is null then return private.slack_outcome('unmatched'); end if;
  if p_actor_user_id is not null then
    select case when count(*)=1 then (pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'teamId',a.external_workspace_id,'displayName',a.display_name)))->0 else null end
    into actor_document from app.external_actors a
    where a.provider_connection_id=p_provider_connection_id and a.provider='slack'
      and a.external_user_id=p_actor_user_id;
  end if;
  return private.slack_outcome('matched')||pg_catalog.jsonb_build_object(
    'submissionId',matched.submission_id,'installationTeamId',matched.team_id,
    'botUserId',matched.bot_user_id,'actor',actor_document);
end
$function$;

create function private.load_submission_decision_card(p_submission_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare s app.submissions%rowtype; decision_document jsonb;
begin
  if p_submission_id is null then raise exception using errcode='22023',message='Decision card read input is invalid.'; end if;
  select * into s from app.submissions where id=p_submission_id;
  decision_document:=private.slack_decision_document(s.id);
  if s.id is null or decision_document is null then return private.slack_outcome('not_found'); end if;
  return private.slack_outcome('loaded')||pg_catalog.jsonb_build_object('submissionId',s.id,
    'decision',decision_document,'deciderUserId',(select external_user_id from app.external_actors
      where id=(decision_document->>'externalActorId')::uuid),
    'cardUpdatedAt',s.decision_card_updated_at,'noticeTs',s.decision_notice_external_id);
end
$function$;

create function private.list_slack_submission_threads(p_limit integer,p_now timestamptz)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare rows_json jsonb;
begin
  if p_limit is null or p_limit not between 1 and 100 or p_now is null then
    raise exception using errcode='22023',message='Slack thread list input is invalid.'; end if;
  -- This cursor records hand-out, not a successful provider observation. An
  -- unsuccessful poll rotates fairly behind untouched/older eligible threads.
  with selected as materialized (
    select s.id,s.slack_thread_last_listed_at from app.submissions s
    join app.conversations c on c.id=s.slack_conversation_id
    join app.slack_channels ch on ch.id=s.delivery_channel_id
    where s.status='pending'
      or (s.status in ('approved','passed') and s.decision_card_updated_at is null)
      or greatest(c.last_message_at,s.decided_at)>=p_now-interval '7 days'
    order by s.slack_thread_last_listed_at nulls first,s.id
    limit p_limit for update of s skip locked
  ), stamped as (
    update app.submissions s set slack_thread_last_listed_at=p_now
    from selected where s.id=selected.id returning s.id
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('submissionId',s.id,
    'connectionId',c.provider_connection_id,'channelId',ch.channel_id,'threadTs',s.slack_message_external_id,
    'status',s.status::text,'decision',private.slack_decision_document(s.id),'cardUpdatedAt',s.decision_card_updated_at)
    order by selected.slack_thread_last_listed_at nulls first,s.id),'[]') into rows_json
  from stamped join selected on selected.id=stamped.id join app.submissions s on s.id=stamped.id
    join app.conversations c on c.id=s.slack_conversation_id join app.slack_channels ch on ch.id=s.delivery_channel_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'rows',rows_json);
end
$function$;

create or replace function private.candidate_transition_is_legal(
  p_from app.candidate_pipeline_state,
  p_to app.candidate_pipeline_state
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select exists (
    select 1
    from (
      values
        ('surfaced', 'cpl_approved'),
        ('surfaced', 'cpl_rejected'),
        ('cpl_approved', 'published'),
        -- LinkedIn-only candidates are published and worked in HeyReach; they
        -- never enter an email sequence, so their reply arrives from published.
        ('published', 'in_sequence'),
        ('published', 'replied'),
        ('in_sequence', 'replied'),
        ('replied', 'submitted'),
        ('submitted', 'client_approved'),
        ('submitted', 'client_passed'),
        ('client_passed', 'client_approved'),
        ('client_approved', 'client_passed'),
        -- Roles with client review switched off (V1-CLI-11) record a bypassed
        -- Submission and introduce without any client decision.
        ('submitted', 'introduced'),
        ('client_approved', 'introduced'),
        ('introduced', 'scheduled'),
        ('scheduled', 'interviewing'),
        ('interviewing', 'offer')
    ) as legal (from_state, to_state)
    where legal.from_state::app.candidate_pipeline_state = p_from
      and legal.to_state::app.candidate_pipeline_state = p_to
  )
$function$;

create or replace function private.withdraw_submission_internal(
  p_submission_id uuid, p_actor_member_id uuid, p_correlation_id uuid)
returns table (outcome text, lock_version bigint, outbox_event_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submission_record app.submissions%rowtype;
  thread_id uuid;
  next_version bigint;
  new_outbox_id uuid;
begin
  if p_submission_id is null or p_actor_member_id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Submission withdrawal input is invalid.';
  end if;

  perform private.lock_slack_submission_scope(p_submission_id);
  select submission_row.* into submission_record
  from app.submissions as submission_row
  where submission_row.id = p_submission_id
  for update;
  if submission_record.id is null then
    return query select 'not_found'::text, null::bigint, null::uuid;
    return;
  end if;
  if submission_record.status not in ('awaiting_delivery', 'posting', 'pending') then
    return query select 'not_pending'::text, submission_record.lock_version, null::uuid;
    return;
  end if;

  -- A claim in flight keeps its token, so the worker's settle still matches
  -- and records the card it just posted against a withdrawn submission.
  update app.submissions as submission_row set
    status = 'withdrawn'::app.submission_status,
    delivery_hold_reason = null,
    delivery_lease_expires_at = null,
    withdrawn_at = pg_catalog.transaction_timestamp(),
    withdrawn_by_member_id = p_actor_member_id,
    lock_version = submission_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where submission_row.id = submission_record.id
  returning submission_row.lock_version into next_version;

  if submission_record.slack_message_external_id is not null then
    new_outbox_id := pg_catalog.gen_random_uuid();
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      new_outbox_id, 'submission', submission_record.id,
      'provena/submission.card.update.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', p_correlation_id,
        'causationId', null,
        'outboxEventId', new_outbox_id,
        'companyId', submission_record.company_id,
        'roleId', submission_record.role_id,
        'candidacyId', submission_record.candidacy_id,
        'recordId', submission_record.id,
        'reason', 'withdrawn'),
      1,
      'submission.card.update.requested.v1:' || submission_record.id::text || ':withdrawn',
      p_correlation_id
    );
  end if;

  -- The thread the submission came from opens again for the Member.
  select message_row.conversation_id into thread_id
  from app.messages as message_row
  where message_row.id = submission_record.submitted_from_reply_message_id;
  if thread_id is not null then
    update app.conversations as conversation set
      triage_state = 'open',
      reopened_at = pg_catalog.transaction_timestamp(),
      reopened_from_outcome = 'submitted',
      triage_lock_version = conversation.triage_lock_version + 1,
      triage_last_actor_member_id = p_actor_member_id,
      updated_at = pg_catalog.transaction_timestamp()
    where conversation.id = thread_id
      and conversation.triage_state = 'handled';
    if found then
      update app.replies as reply_row set
        triage_status = 'open',
        close_outcome = null
      where reply_row.message_id = submission_record.submitted_from_reply_message_id
        and reply_row.triage_status = 'handled';
    end if;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    'submission.withdrawn', 'submission', submission_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('status', submission_record.status::text),
    pg_catalog.jsonb_build_object(
      'status', 'withdrawn',
      'cardPosted', submission_record.slack_message_external_id is not null,
      'conversationId', thread_id),
    pg_catalog.transaction_timestamp()
  );

  perform private.complete_operator_task_for('submission',p_submission_id,'pending_client_chase','submission_withdrawn',p_correlation_id);
  return query select 'withdrawn'::text, next_version, new_outbox_id;
end
$function$;

create or replace function private.withdraw_submission(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_submission_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid)
returns table (outcome text, lock_version bigint, outbox_event_id uuid, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submission_record app.submissions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  command_hash text;
  withdrawal record;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint, null::uuid, false;
    return;
  end if;

  if p_submission_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null
  then
    raise exception using errcode = '22023',
      message = 'Submission withdrawal input is invalid.';
  end if;

  perform private.lock_slack_submission_scope(p_submission_id);
  select submission_row.* into submission_record
  from app.submissions as submission_row
  where submission_row.id = p_submission_id
  for update;
  if submission_record.id is null then
    return query select 'not_found'::text, null::bigint, null::uuid, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'withdraw_submission',
      'actorMemberId', p_actor_member_id,
      'submissionId', p_submission_id,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'submission:' || p_submission_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, submission_record.lock_version,
        null::uuid, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'lockVersion')::bigint,
        (idempotency_record.response_json ->> 'outboxEventId')::uuid,
        true;
      return;
    end if;
  end if;

  if submission_record.status not in ('awaiting_delivery', 'posting', 'pending') then
    return query select 'not_pending'::text, submission_record.lock_version, null::uuid, false;
    return;
  end if;
  if submission_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, submission_record.lock_version, null::uuid, false;
    return;
  end if;

  select * into withdrawal
  from private.withdraw_submission_internal(
    submission_record.id, p_actor_member_id, p_correlation_id);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'submission:' || p_submission_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'submission', submission_record.id,
    pg_catalog.jsonb_build_object(
      'outcome', withdrawal.outcome,
      'lockVersion', withdrawal.lock_version,
      'outboxEventId', withdrawal.outbox_event_id),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select withdrawal.outcome, withdrawal.lock_version,
    withdrawal.outbox_event_id, false;
end
$function$;

create or replace function private.settle_submission_delivery(
  p_submission_id uuid, p_claim_token uuid, p_outcome text, p_message_ts text,
  p_channel_external_id text, p_error_code text, p_now timestamptz,
  p_correlation_id uuid, p_retry_after_seconds integer)
returns table (outcome text, candidacy_transitioned boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submission_record app.submissions%rowtype;
  live_channel app.slack_channels%rowtype;
  installation_record app.slack_installations%rowtype;
  card_summary text;
  new_conversation_id uuid;
  new_outbox_id uuid;
  transition_outcome text;
  next_attempts smallint;
begin
  if p_submission_id is null or p_claim_token is null or p_now is null
    or p_correlation_id is null
    or (p_retry_after_seconds is not null and p_retry_after_seconds not between 0 and 86400)
    or p_outcome is null or p_outcome not in ('posted', 'retry', 'failed')
    or (p_outcome = 'posted' and (
      p_message_ts is null or p_message_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
      or p_channel_external_id is null or p_channel_external_id !~ '^[CG][A-Z0-9]{1,31}$'
      or p_error_code is not null))
    or (p_outcome <> 'posted' and (
      p_error_code is null or p_error_code !~ '^[a-z][a-z0-9_]{0,63}$'
      or p_message_ts is not null))
  then
    raise exception using errcode = '22023',
      message = 'Submission delivery settlement input is invalid.';
  end if;

  perform private.lock_slack_submission_scope(p_submission_id);
  select submission_row.* into submission_record
  from app.submissions as submission_row
  where submission_row.id = p_submission_id
  for update;
  if submission_record.id is null then
    return query select 'not_found'::text, false;
    return;
  end if;
  if submission_record.delivery_claim_token is distinct from p_claim_token then
    return query select 'claim_lost'::text, false;
    return;
  end if;
  -- A settle delivered twice writes nothing the second time, whether the
  -- submission is still pending or was withdrawn while the card went up.
  if submission_record.status in ('pending', 'withdrawn') and p_outcome = 'posted'
    and submission_record.slack_message_external_id = p_message_ts
  then
    return query select case when submission_record.status = 'withdrawn'
      then 'withdrawn' else 'replayed' end::text, false;
    return;
  end if;
  if submission_record.status not in ('posting', 'withdrawn') then
    return query select 'claim_lost'::text, false;
    return;
  end if;

  if p_outcome = 'posted' then
    select channel_row.* into live_channel
    from app.slack_channels as channel_row
    where channel_row.company_id = submission_record.company_id
      and channel_row.channel_id = p_channel_external_id
      and channel_row.id = submission_record.delivery_channel_id
    order by channel_row.retired_at desc nulls first
    limit 1;
    if live_channel.id is null then
      raise exception using errcode = '22023',
        message = 'The posted channel is not one of the Company''s channels.';
    end if;
    select installation_row.* into installation_record
    from app.slack_installations as installation_row
    where installation_row.id = live_channel.slack_installation_id;

    card_summary := (submission_record.delivery_snapshot_json ->> 'candidateName')
      || ' for ' || (submission_record.delivery_snapshot_json ->> 'roleTitle');

    new_conversation_id := pg_catalog.gen_random_uuid();
    insert into app.conversations (
      id, company_id, role_id, candidacy_id, submission_id, channel,
      provider_connection_id, external_thread_id, subject_snapshot, status,
      last_message_at
    ) values (
      new_conversation_id, submission_record.company_id, submission_record.role_id,
      submission_record.candidacy_id, submission_record.id, 'slack'::app.message_channel,
      installation_record.provider_connection_id, p_message_ts, card_summary, 'open',
      p_now
    );

    if submission_record.status = 'withdrawn' then
      -- Withdrawn while the card was going up: the reference is kept so the
      -- card can be rewritten, and the submission stays withdrawn.
      update app.submissions as submission_row set
        slack_channel_id = live_channel.id,
        slack_conversation_id = new_conversation_id,
        slack_message_external_id = p_message_ts,
        posted_at = p_now,
        delivery_lease_expires_at = null,
        updated_at = pg_catalog.transaction_timestamp()
      where submission_row.id = submission_record.id;
      new_outbox_id := pg_catalog.gen_random_uuid();
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id
      ) values (
        new_outbox_id, 'submission', submission_record.id,
        'provena/submission.card.update.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'correlationId', p_correlation_id,
          'causationId', null,
          'outboxEventId', new_outbox_id,
          'companyId', submission_record.company_id,
          'roleId', submission_record.role_id,
          'candidacyId', submission_record.candidacy_id,
          'recordId', submission_record.id,
          'reason', 'withdrawn'),
        1,
        'submission.card.update.requested.v1:' || submission_record.id::text || ':withdrawn',
        p_correlation_id
      );
      return query select 'withdrawn'::text, false;
      return;
    end if;

    update app.submissions as submission_row set
      status = 'pending'::app.submission_status,
      slack_channel_id = live_channel.id,
      slack_conversation_id = new_conversation_id,
      slack_message_external_id = p_message_ts,
      posted_at = p_now,
      delivery_last_error = null,
      delivery_lease_expires_at = null,
      lock_version = submission_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where submission_row.id = submission_record.id;

    -- The card is up: the candidate is submitted. A replayed source returns
    -- the event it already wrote; anything else is recorded, not raised.
    select transition.outcome into transition_outcome
    from private.transition_candidate(
      submission_record.candidacy_id, 'submitted'::app.candidate_pipeline_state,
      'system'::app.actor_kind, null, null, null, null, 'submission',
      submission_record.id, null, null, p_now, p_correlation_id, null,
      '{}'::jsonb) as transition;

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id,
      after_json, occurred_at
    ) values (
      'submission.posted', 'submission', submission_record.id,
      'system'::app.actor_kind, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'slackChannelId', live_channel.id,
        'conversationId', new_conversation_id,
        'attempt', submission_record.delivery_attempts + 1,
        'candidacyTransition', transition_outcome),
      p_now
    );

    perform private.complete_slack_operator_task(
      'submission_delivery_failed:' || submission_record.id::text,
      'delivery_posted', p_correlation_id);
    return query select 'posted'::text, transition_outcome = 'transitioned';
    return;
  end if;

  if submission_record.status = 'withdrawn' then
    update app.submissions as submission_row set
      delivery_last_error = p_error_code,
      delivery_lease_expires_at = null,
      updated_at = pg_catalog.transaction_timestamp()
    where submission_row.id = submission_record.id;
    return query select 'withdrawn'::text, false;
    return;
  end if;

  next_attempts := least(submission_record.delivery_attempts + 1, 5);
  if p_outcome = 'retry' and next_attempts < 5 then
    update app.submissions as submission_row set
      status = 'awaiting_delivery'::app.submission_status,
      delivery_attempts = next_attempts,
      delivery_resume_after = case when p_retry_after_seconds is null then delivery_resume_after
        else greatest(delivery_resume_after, p_now + pg_catalog.make_interval(secs => p_retry_after_seconds)) end,
      delivery_last_error = p_error_code,
      delivery_claim_token = null,
      delivery_lease_expires_at = null,
      updated_at = pg_catalog.transaction_timestamp()
    where submission_row.id = submission_record.id;
    -- Backs off a minute per attempt made so far.
    perform private.request_submission_delivery_internal(
      submission_record.id, p_correlation_id, null,
      p_now + pg_catalog.make_interval(secs => greatest(next_attempts * 60, coalesce(p_retry_after_seconds, 0))));
    return query select 'retry_requested'::text, false;
    return;
  end if;

  update app.submissions as submission_row set
    status = 'post_failed'::app.submission_status,
    delivery_attempts = next_attempts,
    delivery_last_error = p_error_code,
    delivery_claim_token = null,
    delivery_lease_expires_at = null,
    lock_version = submission_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where submission_row.id = submission_record.id;

  perform private.raise_slack_operator_task(
    'submission_delivery_failed',
    'submission_delivery_failed:' || submission_record.id::text,
    'submission', submission_record.id, p_error_code,
    submission_record.company_id, submission_record.role_id,
    submission_record.candidacy_id, submission_record.id);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'submission.delivery_failed', 'submission', submission_record.id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'attempts', next_attempts,
      'errorCode', p_error_code,
      'attemptsExhausted', p_outcome = 'retry'),
    p_now
  );

  return query select 'failed'::text, false;
end
$function$;

create or replace function private.submit_from_triage(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid,
  p_note_text text, p_source_draft_id uuid)
returns table (
  outcome text, triage_lock_version bigint, last_actor_display_name text,
  submission_id uuid, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  thread_record app.conversations%rowtype;
  latest_reply_id uuid;
  role_record app.roles%rowtype;
  source_draft app.message_drafts%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_note text;
  approved_version_id uuid;
  linkedin_url text;
  next_attempt integer;
  transcript_count integer;
  command_hash text;
  created_submission_id uuid := pg_catalog.gen_random_uuid();
  delivery_event_id uuid;
  next_version bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint, null::text, null::uuid, false;
    return;
  end if;

  normalized_note := pg_catalog.btrim(pg_catalog.normalize(p_note_text, 'NFC'));
  if p_conversation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null or normalized_note is null
    or pg_catalog.char_length(normalized_note) not between 1 and 4000
  then
    return query select 'invalid_request'::text, null::bigint, null::text, null::uuid, false;
    return;
  end if;

  if not exists (
    select 1 from app.conversations as conversation_row
    where conversation_row.id = p_conversation_id
      and conversation_row.triage_state is not null
  ) then
    return query select 'not_found'::text, null::bigint, null::text, null::uuid, false;
    return;
  end if;

  select lock_row.latest_reply_message_id into latest_reply_id
  from private.lock_triage_thread(p_conversation_id, 'update') as lock_row;
  if not found or latest_reply_id is null
    or not private.triage_thread_owner_is_live(p_conversation_id)
  then
    return query select 'not_found'::text, null::bigint, null::text, null::uuid, false;
    return;
  end if;

  select conversation_row.* into thread_record
  from app.conversations as conversation_row
  where conversation_row.id = p_conversation_id;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'submit_from_triage',
      'actorMemberId', p_actor_member_id,
      'conversationId', p_conversation_id,
      'noteText', normalized_note,
      'sourceDraftId', p_source_draft_id,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'triage_thread:' || p_conversation_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, thread_record.triage_lock_version,
        null::text, null::uuid, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'triageLockVersion')::bigint,
        null::text,
        (idempotency_record.response_json ->> 'submissionId')::uuid,
        true;
      return;
    end if;
  end if;

  if exists(select 1 from app.candidacies where id=thread_record.candidacy_id and current_pipeline_state='client_passed') then
    return query select 'client_passed_for_role'::text,thread_record.triage_lock_version,null::text,null::uuid,false; return;
  end if;

  if thread_record.status = 'unmatched' then
    return query select 'thread_unmatched'::text, thread_record.triage_lock_version,
      null::text, null::uuid, false;
    return;
  end if;

  -- A reopened thread may be submitted; a handled one may not.
  if thread_record.triage_state = 'handled' then
    return query select 'thread_closed'::text, thread_record.triage_lock_version,
      null::text, null::uuid, false;
    return;
  end if;

  if thread_record.triage_lock_version <> p_expected_lock_version then
    return query select 'triage_conflict'::text, thread_record.triage_lock_version,
      private.triage_member_display_name(thread_record.triage_last_actor_member_id),
      null::uuid, false;
    return;
  end if;

  -- The same predicate as submissions_one_open_post_idx.
  if exists (
    select 1 from app.submissions as submission_row
    where submission_row.candidacy_id = thread_record.candidacy_id
      and submission_row.status not in ('draft', 'approved', 'passed', 'bypassed', 'post_failed', 'withdrawn')
  ) then
    return query select 'submission_in_flight'::text, thread_record.triage_lock_version,
      null::text, null::uuid, false;
    return;
  end if;

  select brain_row.latest_approved_version_id into approved_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = thread_record.role_id;
  if approved_version_id is null then
    return query select 'role_brain_unapproved'::text, thread_record.triage_lock_version,
      null::text, null::uuid, false;
    return;
  end if;

  if p_source_draft_id is not null then
    select draft_row.* into source_draft
    from app.message_drafts as draft_row
    where draft_row.id = p_source_draft_id
    for update;
    if source_draft.id is null
      or source_draft.candidacy_id <> thread_record.candidacy_id
      or source_draft.kind <> 'submission_note'
      or source_draft.status in ('sent', 'discarded')
    then
      return query select 'draft_not_usable'::text, thread_record.triage_lock_version,
        null::text, null::uuid, false;
      return;
    end if;
    -- A draft carries at most one submission. One an earlier submission used
    -- is refused by name, even after that submission settled.
    if source_draft.submission_id is not null or source_draft.status = 'approved' then
      return query select 'draft_already_submitted'::text, thread_record.triage_lock_version,
        null::text, null::uuid, false;
      return;
    end if;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = thread_record.role_id;

  select coalesce(pg_catalog.max(submission_row.attempt_number), 0) + 1 into next_attempt
  from app.submissions as submission_row
  where submission_row.candidacy_id = thread_record.candidacy_id;

  -- The client receives this as a link, so only a value that normalises to a
  -- LinkedIn profile is kept, and it is stored in that normal form.
  select 'https://' || normalized.value into linkedin_url
  from app.candidacies as candidacy_row
  join app.person_identifiers as identifier on identifier.person_id = candidacy_row.person_id
  cross join lateral (
    select private.normalize_linkedin_url(identifier.raw_value) as value) as normalized
  where candidacy_row.id = thread_record.candidacy_id
    and identifier.kind = 'linkedin_url'
    and normalized.value is not null
    and pg_catalog.char_length(normalized.value) <= 2040
  order by identifier.is_primary desc, identifier.last_seen_at desc, identifier.id desc
  limit 1;

  insert into app.submissions (
    id, candidacy_id, attempt_number, role_id, company_id, review_mode,
    role_brain_version_id, status, note_text, source_draft_id,
    submitted_by_member_id, post_requested_at, linkedin_url_snapshot,
    submitted_from_reply_message_id
  ) values (
    created_submission_id, thread_record.candidacy_id, next_attempt,
    thread_record.role_id, thread_record.company_id,
    case when role_record.client_review_enabled then 'required' else 'bypassed' end,
    approved_version_id, 'awaiting_delivery'::app.submission_status, normalized_note,
    source_draft.id, p_actor_member_id, pg_catalog.transaction_timestamp(),
    linkedin_url, latest_reply_id
  );

  insert into app.submission_transcript_messages (submission_id, ordinal, message_id)
  select created_submission_id,
    (pg_catalog.row_number() over (
      order by thread_message.occurred_at, thread_message.id) - 1)::integer,
    thread_message.id
  from app.messages as thread_message
  where thread_message.conversation_id = p_conversation_id
    and thread_message.direction in ('inbound', 'outbound');
  get diagnostics transcript_count = row_count;

  delivery_event_id := private.request_submission_delivery_internal(
    created_submission_id, p_correlation_id, null, null);

  -- The Member's text is what is submitted; a note that differs from the draft
  -- records the edit on the draft.
  if source_draft.id is not null then
    update app.message_drafts as draft_row set
      status = 'approved',
      submission_id = created_submission_id,
      edited_by_member_id = case when pg_catalog.btrim(draft_row.body_text) <> normalized_note
        then p_actor_member_id else draft_row.edited_by_member_id end,
      edited_at = case when pg_catalog.btrim(draft_row.body_text) <> normalized_note
        then pg_catalog.transaction_timestamp() else draft_row.edited_at end
    where draft_row.id = source_draft.id;
  end if;

  next_version := private.close_triage_thread_internal(
    p_conversation_id, latest_reply_id, 'submitted', p_actor_member_id, null, null);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'triage.thread_submitted', 'conversation', p_conversation_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'submissionId', created_submission_id,
      'attemptNumber', next_attempt,
      'reviewMode', case when role_record.client_review_enabled
        then 'required' else 'bypassed' end,
      'transcriptMessageCount', transcript_count,
      'hasLinkedin', linkedin_url is not null,
      'sourceDraftId', source_draft.id,
      'deliveryEventId', delivery_event_id),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'triage_thread:' || p_conversation_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'submission', created_submission_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'submitted',
      'triageLockVersion', next_version,
      'submissionId', created_submission_id),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'submitted'::text, next_version, null::text, created_submission_id, false;
end
$function$;

alter table app.submission_decision_corrections enable row level security;
revoke all on table app.submission_decision_corrections from public,anon,authenticated,service_role,provena_web,provena_worker;
grant select on table app.submission_decision_corrections to provena_backup;
create policy submission_decision_corrections_backup_select on app.submission_decision_corrections for select to provena_backup using(true);
create trigger submission_decision_corrections_immutable before update or delete on app.submission_decision_corrections for each row execute function private.reject_immutable_product_row();
alter table app.message_revisions enable row level security;
revoke all on table app.message_revisions from public,anon,authenticated,service_role,provena_web,provena_worker;
grant select on table app.message_revisions to provena_backup;
create policy message_revisions_backup_select on app.message_revisions for select to provena_backup using(true);
create trigger message_revisions_immutable before update or delete on app.message_revisions for each row execute function private.reject_immutable_product_row();
alter table app.slack_thread_events enable row level security;
revoke all on table app.slack_thread_events from public,anon,authenticated,service_role,provena_web,provena_worker;
grant select on table app.slack_thread_events to provena_backup;
create policy slack_thread_events_backup_select on app.slack_thread_events for select to provena_backup using(true);
create trigger slack_thread_events_immutable before update or delete on app.slack_thread_events for each row execute function private.reject_immutable_product_row();
alter table app.slack_client_policy enable row level security;
revoke all on table app.slack_client_policy from public,anon,authenticated,service_role,provena_web,provena_worker;
grant select on table app.slack_client_policy to provena_backup;
create policy slack_client_policy_backup_select on app.slack_client_policy for select to provena_backup using(true);
revoke all privileges on function private.complete_slack_operator_task(text,text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.load_slack_thread_context(uuid,text,text,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_slack_thread_context(uuid,text,text,text) to provena_worker;
revoke all privileges on function private.load_submission_decision_card(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_submission_decision_card(uuid) to provena_worker;
revoke all privileges on function private.slack_outcome(text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_active_member(uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_hash(jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_business_days(timestamptz,timestamptz) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_decision_document(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_correction_document(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_action_check(uuid,uuid,text,text,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.upsert_slack_external_actor(uuid,text,text,text,timestamptz) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.authorize_slack_action(uuid,uuid,text,text,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.authorize_slack_action(uuid,uuid,text,text,text) to provena_web;
revoke all privileges on function private.lock_slack_submission_scope(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_task_is_visible(uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.raise_submission_operator_task(uuid,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.complete_operator_task_for(text,uuid,text,text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.slack_reopen_submission_thread(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.append_slack_decision_update(uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.apply_company_suppression(uuid,uuid,text,text,text,jsonb,timestamptz,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.record_submission_decision(uuid,uuid,text,text,text,text,text,text,text[],text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.record_submission_decision(uuid,uuid,text,text,text,text,text,text,text[],text,uuid) to provena_web;
revoke all privileges on function private.slack_attachments_valid(jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.record_slack_thread_message(uuid,text,text,text,text,text,text,text,boolean,text,jsonb,timestamptz,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.record_slack_thread_message(uuid,text,text,text,text,text,text,text,boolean,text,jsonb,timestamptz,uuid) to provena_worker;
revoke all privileges on function private.record_slack_message_revision(uuid,text,text,text,text,text,jsonb,timestamptz,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.record_slack_message_revision(uuid,text,text,text,text,text,jsonb,timestamptz,uuid) to provena_worker;
revoke all privileges on function private.record_submission_decision_correction(uuid,uuid,uuid,text,text,bigint,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.record_submission_decision_correction(uuid,uuid,uuid,text,text,bigint,uuid,uuid) to provena_web;
revoke all privileges on function private.slack_task_work_is_done(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.change_slack_operator_task(uuid,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.dismiss_operator_task(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.dismiss_operator_task(uuid,uuid,uuid,uuid,uuid) to provena_web;
revoke all privileges on function private.restore_operator_task(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.restore_operator_task(uuid,uuid,uuid,uuid,uuid) to provena_web;
revoke all privileges on function private.raise_pending_client_chase_tasks(timestamptz,integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.raise_pending_client_chase_tasks(timestamptz,integer) to provena_worker;
revoke all privileges on function private.slack_client_state_document(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.load_submission_client_state(uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_submission_client_state(uuid,uuid,uuid) to provena_web;
revoke all privileges on function private.slack_task_document(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.load_operator_tasks(uuid,uuid,integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_operator_tasks(uuid,uuid,integer) to provena_web;
revoke all privileges on function private.count_open_operator_tasks(uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.count_open_operator_tasks(uuid,uuid) to provena_web;
revoke all privileges on function private.load_role_submissions(uuid,uuid,uuid,integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_role_submissions(uuid,uuid,uuid,integer) to provena_web;
revoke all privileges on function private.load_triage_thread_with_client_state(uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_triage_thread_with_client_state(uuid,uuid,uuid) to provena_web;
revoke all privileges on function private.load_member_sending_facets_with_client_decisions(uuid,uuid,uuid,uuid[]) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_member_sending_facets_with_client_decisions(uuid,uuid,uuid,uuid[]) to provena_web;
revoke all privileges on function private.mark_submission_decision_card_updated(uuid,uuid,text,text,text,timestamptz) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.mark_submission_decision_card_updated(uuid,uuid,text,text,text,timestamptz) to provena_worker;
revoke all privileges on function private.list_slack_submission_threads(integer,timestamptz) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.list_slack_submission_threads(integer,timestamptz) to provena_worker;
revoke all privileges on function private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.withdraw_submission_internal(uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all privileges on function private.withdraw_submission(uuid,uuid,uuid,bigint,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.withdraw_submission(uuid,uuid,uuid,bigint,uuid,uuid) to provena_web;
revoke all privileges on function private.settle_submission_delivery(uuid,uuid,text,text,text,text,timestamptz,uuid,integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.settle_submission_delivery(uuid,uuid,text,text,text,text,timestamptz,uuid,integer) to provena_worker;
revoke all privileges on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid) to provena_web;

reset search_path;
reset role;
commit;
