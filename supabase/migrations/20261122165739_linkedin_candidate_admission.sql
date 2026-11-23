begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create table app.linkedin_role_activations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  campaign_id uuid not null,
  activated_by_member_id uuid not null,
  activated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  enabled boolean not null default true,
  generation bigint not null default 1,
  constraint linkedin_role_activations_pkey primary key(id),
  constraint linkedin_role_activations_role_key unique(role_id),
  constraint linkedin_role_activations_campaign_role_key unique(campaign_id,role_id),
  constraint linkedin_role_activations_campaign_fkey foreign key(campaign_id,role_id) references app.campaigns(id,role_id) on delete restrict,
  constraint linkedin_role_activations_member_fkey foreign key(activated_by_member_id) references app.members(id) on delete restrict,
  constraint linkedin_role_activations_generation_check check(generation > 0)
);
comment on table app.linkedin_role_activations is 'Explicit CPL role-level enrollment authority. Approval, sender readiness and safety are rechecked for each admission; activation never performs provider I/O.';

alter table app.sequence_enrollments
  alter column campaign_version_id drop not null,
  add column linkedin_version_id uuid references app.linkedin_sequence_versions(id) on delete restrict,
  add column linkedin_sender_context_id uuid references app.linkedin_sequence_sender_contexts(id) on delete restrict,
  add column linkedin_sender_account_id uuid references app.linkedin_sender_accounts(id) on delete restrict,
  add column linkedin_review_id uuid references app.linkedin_sequence_reviews(id) on delete restrict,
  add column linkedin_rendering_json jsonb,
  add column linkedin_profile_url text,
  add column linkedin_first_eligible_at timestamptz,
  add column linkedin_queue_entered_at timestamptz,
  add constraint sequence_enrollments_channel_copy_check check (
    (channel in ('email','linkedin') and campaign_version_id is not null and linkedin_version_id is null
      and linkedin_sender_context_id is null and linkedin_sender_account_id is null and linkedin_review_id is null
      and linkedin_rendering_json is null and linkedin_profile_url is null and linkedin_first_eligible_at is null and linkedin_queue_entered_at is null)
    or (channel='linkedin' and campaign_version_id is null and company_id is not null
      and linkedin_version_id is not null and linkedin_sender_context_id is not null
      and linkedin_sender_account_id is not null and linkedin_review_id is not null
      and linkedin_rendering_json is not null and pg_catalog.jsonb_typeof(linkedin_rendering_json)='object'
      and linkedin_profile_url is not null and linkedin_profile_url ~ '^https://www[.]linkedin[.]com/in/[^/?#]+/?$'
      and linkedin_first_eligible_at is not null and linkedin_queue_entered_at is not null
      and sending_inbox_id is null and release_batch_id is null and released_at is null and contact_method_id is null)
  );
comment on column app.sequence_enrollments.linkedin_rendering_json is 'Frozen approved template inputs and exact rendered plaintext. Identifiers only are emitted in workflow events.';
comment on column app.sequence_enrollments.linkedin_first_eligible_at is 'Original completed-enrichment eligibility timestamp, retained across retries and copy changes for FIFO.';
comment on column app.sequence_enrollments.linkedin_queue_entered_at is 'First committed LinkedIn admission time, never rewritten by reconnect or retries.';
create unique index sequence_enrollments_linkedin_membership_key on app.sequence_enrollments(campaign_membership_id,channel) where channel='linkedin' and linkedin_version_id is not null;

create table app.linkedin_enrollment_actions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sequence_enrollment_id uuid not null,
  kind text not null,
  state text not null,
  eligible_at timestamptz,
  provider_attempted_at timestamptz,
  actual_sent_at timestamptz,
  observed_at timestamptz,
  constraint linkedin_enrollment_actions_pkey primary key(id),
  constraint linkedin_enrollment_actions_enrollment_fkey foreign key(sequence_enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_enrollment_actions_kind_key unique(sequence_enrollment_id,kind),
  constraint linkedin_enrollment_actions_kind_check check(kind in ('request','acceptance','message')),
  constraint linkedin_enrollment_actions_state_check check(state in ('waiting','ready','confirmed','skipped','held','unknown','stopped')),
  constraint linkedin_enrollment_actions_sent_check check(actual_sent_at is null or (kind in ('request','message') and state='confirmed'))
);
comment on table app.linkedin_enrollment_actions is 'Distinct invitation, acceptance observation and recruiting-message intent. Only actual_sent_at is confirmed contact evidence; queuing or provider acceptance alone is not contact.';

create table app.outreach_contact_history (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  person_id uuid not null,
  role_id uuid not null,
  channel app.message_channel not null,
  source_kind text not null,
  source_id uuid not null,
  contacted_at timestamptz not null,
  constraint outreach_contact_history_pkey primary key(id),
  constraint outreach_contact_history_company_fkey foreign key(company_id) references app.companies(id) on delete restrict,
  constraint outreach_contact_history_person_fkey foreign key(person_id) references app.people(id) on delete restrict,
  constraint outreach_contact_history_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint outreach_contact_history_source_key unique(source_kind,source_id),
  constraint outreach_contact_history_channel_check check(channel in ('email','linkedin')),
  constraint outreach_contact_history_source_check check(source_kind in ('membership','message','sequence_step','linkedin_action'))
);
create index outreach_contact_history_scope_idx on app.outreach_contact_history(company_id,person_id,role_id);
comment on table app.outreach_contact_history is 'Append-only actual-contact evidence, retained through role closure and identity remapping. Drafts, exports, existing connections and unsent provider intent do not create facts.';

create table app.outreach_contact_identity_keys (
  contact_history_id uuid not null,
  kind text not null,
  normalized_value text not null,
  constraint outreach_contact_identity_keys_pkey primary key(contact_history_id,kind,normalized_value),
  constraint outreach_contact_identity_keys_history_fkey foreign key(contact_history_id) references app.outreach_contact_history(id) on delete restrict,
  constraint outreach_contact_identity_keys_kind_check check(kind in ('email','linkedin_url')),
  constraint outreach_contact_identity_keys_value_check check(pg_catalog.btrim(normalized_value)<>'')
);
create index outreach_contact_identity_keys_lookup_idx on app.outreach_contact_identity_keys(kind,normalized_value,contact_history_id);
comment on table app.outreach_contact_identity_keys is 'Frozen canonical identifiers attached to confirmed contact. Source profile remapping cannot erase previously observed identity evidence.';

create table app.outreach_person_reservations (
  company_id uuid not null,
  person_id uuid not null,
  subject_kind text not null,
  subject_key text not null,
  role_id uuid not null,
  enrollment_id uuid not null,
  reserved_at timestamptz not null default pg_catalog.transaction_timestamp(),
  released_at timestamptz,
  release_proof text,
  constraint outreach_person_reservations_pkey primary key(company_id,subject_kind,subject_key),
  constraint outreach_person_reservations_subject_fkey foreign key(company_id,subject_kind,subject_key) references app.contact_safety_subjects(company_id,subject_kind,subject_key) on delete restrict,
  constraint outreach_person_reservations_subject_check check((subject_kind='person' and subject_key=person_id::text) or subject_kind in ('email','linkedin_url')),
  constraint outreach_person_reservations_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint outreach_person_reservations_person_fkey foreign key(person_id) references app.people(id) on delete restrict,
  constraint outreach_person_reservations_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint outreach_person_reservations_release_check check((released_at is null and release_proof is null) or (released_at is not null and release_proof='proven_no_dispatch'))
);
comment on table app.outreach_person_reservations is 'One current owner per canonical company contact subject, including person and normalized identifier aliases. No identity merge is performed; unknown provider effects cannot release ownership.';

create table app.linkedin_sender_profile_owners (
  physical_sender_id uuid not null,
  normalized_profile_url text not null,
  enrollment_id uuid not null,
  reserved_at timestamptz not null default pg_catalog.transaction_timestamp(),
  released_at timestamptz,
  constraint linkedin_sender_profile_owners_pkey primary key(physical_sender_id,normalized_profile_url),
  constraint linkedin_sender_profile_owners_sender_fkey foreign key(physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_sender_profile_owners_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict
);
comment on table app.linkedin_sender_profile_owners is 'Physical hiring-manager and recipient-profile reservation independent of provider account bindings and duplicate person records.';

create table app.linkedin_admission_observations (
  campaign_membership_id uuid not null,
  reason text,
  enrollment_id uuid,
  observed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_admission_observations_pkey primary key(campaign_membership_id),
  constraint linkedin_admission_observations_membership_fkey foreign key(campaign_membership_id) references app.campaign_memberships(id) on delete restrict,
  constraint linkedin_admission_observations_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_admission_observations_outcome_check check((enrollment_id is not null and reason is null) or (enrollment_id is null and reason in ('not_activated','role_unavailable','review_required','sender_unavailable','not_linkedin_only','enrichment_incomplete','personal_email_available','profile_unavailable','suppressed','replied','prior_role_contact','concurrent_outreach','outcome_uncertain','email_outreach_exists','sender_profile_conflict','rendering_invalid')))
);
comment on table app.linkedin_admission_observations is 'Current scoped admission result for Members. Enrichment linkedin_only remains independent of LinkedIn sending state.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_role_activations','linkedin_enrollment_actions','outreach_contact_history','outreach_contact_identity_keys','outreach_person_reservations','linkedin_sender_profile_owners','linkedin_admission_observations'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)',table_name);
  end loop;
end
$tables$;

create or replace function private.guard_sequence_enrollment_version_scope()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_op='UPDATE' and new.campaign_version_id is distinct from old.campaign_version_id then
    raise exception using errcode='23514',message='The original enrollment version is immutable.';
  end if;
  if tg_op='UPDATE' and (new.linkedin_version_id is distinct from old.linkedin_version_id
    or new.linkedin_sender_context_id is distinct from old.linkedin_sender_context_id
    or new.linkedin_sender_account_id is distinct from old.linkedin_sender_account_id
    or new.linkedin_review_id is distinct from old.linkedin_review_id
    or new.linkedin_rendering_json is distinct from old.linkedin_rendering_json
    or new.linkedin_profile_url is distinct from old.linkedin_profile_url
    or new.linkedin_first_eligible_at is distinct from old.linkedin_first_eligible_at
    or new.linkedin_queue_entered_at is distinct from old.linkedin_queue_entered_at
    or (old.linkedin_version_id is not null and new.provider_connection_id is distinct from old.provider_connection_id)) then
    raise exception using errcode='23514',message='The original enrollment copy and sender identity are immutable.';
  end if;
  if new.channel='email' or new.linkedin_version_id is null then
    if not exists(select 1 from app.campaign_memberships membership
      join app.campaign_versions version on version.campaign_id=membership.campaign_id
      where membership.id=new.campaign_membership_id and version.id=new.campaign_version_id) then
      raise exception using errcode='23514',message='Enrollment version must belong to its membership campaign.';
    end if;
  else
    if not exists(select 1 from app.campaign_memberships membership
      join app.linkedin_sequence_versions version on version.campaign_id=membership.campaign_id
      join app.linkedin_sequence_reviews review on review.campaign_id=membership.campaign_id and review.version_id=version.id
      join app.linkedin_sequence_sender_contexts context on context.id=review.sender_context_id and context.campaign_id=membership.campaign_id
      join app.linkedin_sender_accounts account on account.id=new.linkedin_sender_account_id and account.company_id=new.company_id and account.physical_sender_id=context.physical_sender_id
      where membership.id=new.campaign_membership_id and version.id=new.linkedin_version_id
        and review.id=new.linkedin_review_id and context.id=new.linkedin_sender_context_id
        and account.provider_connection_id=new.provider_connection_id) then
      raise exception using errcode='23514',message='LinkedIn enrollment must pin one reviewed company, role and physical sender context.';
    end if;
  end if;
  return new;
end
$function$;
comment on function private.guard_sequence_enrollment_version_scope() is 'Channel-discriminated original copy and sender scope. Email and existing unmanaged LinkedIn versions retain their supported scope. New managed LinkedIn work requires independent reviewed copy and sender references.';

create function private.guard_linkedin_action_identity()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if new.sequence_enrollment_id is distinct from old.sequence_enrollment_id or new.kind is distinct from old.kind
    or (old.provider_attempted_at is not null and new.provider_attempted_at is distinct from old.provider_attempted_at)
    or (old.actual_sent_at is not null and new.actual_sent_at is distinct from old.actual_sent_at) then
    raise exception using errcode='23514',message='LinkedIn action identity and attempted/contact facts are immutable.';
  end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_action_identity() is 'Keep original action ownership and external-attempt facts so clearing operational state cannot fabricate proof of non-dispatch.';
create trigger linkedin_action_identity before update on app.linkedin_enrollment_actions
for each row execute function private.guard_linkedin_action_identity();

create function private.record_outreach_contact(p_company_id uuid,p_person_id uuid,p_role_id uuid,p_channel app.message_channel,p_source_kind text,p_source_id uuid,p_contacted_at timestamptz)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare history_id uuid; frozen_profile text;
begin
  if p_company_id is null or p_person_id is null or p_role_id is null or p_contacted_at is null then return; end if;
  insert into app.outreach_contact_history(company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
  values(p_company_id,p_person_id,p_role_id,p_channel,p_source_kind,p_source_id,p_contacted_at)
  on conflict(source_kind,source_id) do nothing;
  select id into history_id from app.outreach_contact_history where source_kind=p_source_kind and source_id=p_source_id;
  insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
  select history_id,identifier.kind,identifier.normalized_value from private.person_contact_identifiers(p_person_id) identifier
  on conflict do nothing;
  if p_source_kind='linkedin_action' then
    select private.normalize_linkedin_url(enrollment.linkedin_profile_url) into frozen_profile
    from app.linkedin_enrollment_actions action join app.sequence_enrollments enrollment on enrollment.id=action.sequence_enrollment_id
    where action.id=p_source_id;
    if frozen_profile is not null then
      insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
      values(history_id,'linkedin_url',frozen_profile) on conflict do nothing;
    end if;
  end if;
end
$function$;
comment on function private.record_outreach_contact(uuid,uuid,uuid,app.message_channel,text,uuid,timestamptz) is 'Internal positive actual-contact recorder. No runtime grant permits a caller to fabricate contact or erase historical evidence.';

create function private.capture_outreach_contact_history()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments%rowtype;
  campaign_row app.campaigns%rowtype;
begin
  if tg_table_name='campaign_memberships' then
    if new.first_sent_at is not null then
      select * into campaign_row from app.campaigns where id=new.campaign_id;
      perform private.record_outreach_contact(campaign_row.company_id,new.person_id,new.role_id,'email','membership',new.id,new.first_sent_at);
    end if;
  elsif tg_table_name='messages' then
    if new.direction='outbound' and new.channel in ('email','linkedin') and new.sent_at is not null then
      perform private.record_outreach_contact(new.company_id,new.person_id,new.role_id,new.channel,'message',new.id,new.sent_at);
    end if;
  else
    select * into enrollment_row from app.sequence_enrollments where id=new.sequence_enrollment_id;
    select campaign.* into campaign_row from app.campaigns campaign
    join app.campaign_memberships membership on membership.campaign_id=campaign.id
    where membership.id=enrollment_row.campaign_membership_id;
    if tg_table_name='sequence_step_executions' then
      if new.sent_at is not null then
        perform private.record_outreach_contact(campaign_row.company_id,enrollment_row.person_id,campaign_row.role_id,enrollment_row.channel,'sequence_step',new.id,new.sent_at);
      end if;
    else
      if new.actual_sent_at is not null then
        perform private.record_outreach_contact(campaign_row.company_id,enrollment_row.person_id,campaign_row.role_id,enrollment_row.channel,'linkedin_action',new.id,new.actual_sent_at);
      end if;
    end if;
  end if;
  return new;
end
$function$;
comment on function private.capture_outreach_contact_history() is 'Copy only confirmed sent timestamps into durable cross-role history. Contact evidence survives later operational-state changes.';
create trigger campaign_memberships_contact_history after insert or update of first_sent_at on app.campaign_memberships
for each row execute function private.capture_outreach_contact_history();
create trigger messages_contact_history after insert or update of sent_at,company_id,person_id,role_id on app.messages
for each row execute function private.capture_outreach_contact_history();
create trigger sequence_steps_contact_history after insert or update of sent_at on app.sequence_step_executions
for each row execute function private.capture_outreach_contact_history();
create trigger linkedin_actions_contact_history after insert or update of actual_sent_at on app.linkedin_enrollment_actions
for each row execute function private.capture_outreach_contact_history();
create trigger outreach_contact_history_immutable before update or delete on app.outreach_contact_history
for each row execute function private.guard_linkedin_sequence_history();

insert into app.outreach_contact_history(company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
select campaign.company_id,membership.person_id,membership.role_id,'email','membership',membership.id,membership.first_sent_at
from app.campaign_memberships membership join app.campaigns campaign on campaign.id=membership.campaign_id
where membership.first_sent_at is not null;
insert into app.outreach_contact_history(company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
select message.company_id,message.person_id,message.role_id,message.channel,'message',message.id,message.sent_at
from app.messages message
where message.direction='outbound' and message.channel in ('email','linkedin') and message.sent_at is not null
  and message.company_id is not null and message.person_id is not null and message.role_id is not null;
insert into app.outreach_contact_history(company_id,person_id,role_id,channel,source_kind,source_id,contacted_at)
select campaign.company_id,enrollment.person_id,campaign.role_id,enrollment.channel,'sequence_step',execution.id,execution.sent_at
from app.sequence_step_executions execution join app.sequence_enrollments enrollment on enrollment.id=execution.sequence_enrollment_id
join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
join app.campaigns campaign on campaign.id=membership.campaign_id where execution.sent_at is not null;

insert into app.outreach_contact_identity_keys(contact_history_id,kind,normalized_value)
select history.id,identifier.kind,identifier.normalized_value from app.outreach_contact_history history
cross join lateral private.person_contact_identifiers(history.person_id) identifier on conflict do nothing;
create trigger outreach_contact_identity_keys_immutable before update or delete on app.outreach_contact_identity_keys
for each row execute function private.guard_linkedin_sequence_history();

create function private.outreach_people_share_identity(p_left_person_id uuid,p_right_person_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select p_left_person_id=p_right_person_id or exists(
    select 1 from private.person_contact_identifiers(p_left_person_id) left_identifier
    join private.person_contact_identifiers(p_right_person_id) right_identifier
      on right_identifier.kind=left_identifier.kind and right_identifier.normalized_value=left_identifier.normalized_value
  );
$function$;
comment on function private.outreach_people_share_identity(uuid,uuid) is 'Compare only exact canonical contact identifiers across supported provider-scoped person records. No name matching or entity merge.';

create function private.enrollment_has_no_dispatch_proof(p_enrollment_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.sequence_enrollments enrollment where enrollment.id=p_enrollment_id and (
    (enrollment.channel='email' and exists(select 1 from app.send_release_batch_members member where member.sequence_enrollment_id=enrollment.id and member.outcome='not_dispatched'))
    or (enrollment.channel='linkedin' and enrollment.status in ('stopped','failed')
      and (select pg_catalog.count(*) from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id)=3
      and not exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id
        and (action.provider_attempted_at is not null or action.actual_sent_at is not null or action.state='unknown')))
  ));
$function$;
comment on function private.enrollment_has_no_dispatch_proof(uuid) is 'Accept only canonical email non-dispatch settlement or terminal LinkedIn work whose durable actions were never attempted. Empty eventual provider readback is never proof.';

create function private.outreach_conflict_reason(p_company_id uuid,p_person_id uuid,p_role_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $function$
declare reservation_status app.sequence_status;
begin
  if exists(select 1 from app.outreach_contact_history history where history.company_id=p_company_id and history.role_id<>p_role_id
    and (private.outreach_people_share_identity(history.person_id,p_person_id) or exists(
      select 1 from app.outreach_contact_identity_keys frozen join private.person_contact_identifiers(p_person_id) requested
        on requested.kind=frozen.kind and requested.normalized_value=frozen.normalized_value
      where frozen.contact_history_id=history.id))) then
    return 'prior_role_contact';
  end if;
  select enrollment.status into reservation_status
  from app.outreach_person_reservations reservation join app.sequence_enrollments enrollment on enrollment.id=reservation.enrollment_id
  where reservation.company_id=p_company_id and reservation.role_id<>p_role_id
    and (private.outreach_people_share_identity(reservation.person_id,p_person_id) or exists(
      select 1 from private.person_contact_identifiers(p_person_id) requested where requested.kind=reservation.subject_kind and requested.normalized_value=reservation.subject_key))
    and reservation.released_at is null and not private.enrollment_has_no_dispatch_proof(enrollment.id)
  order by (enrollment.status in ('pending','active','stopping','paused')) desc,reservation.reserved_at,reservation.enrollment_id limit 1;
  if found then
    return case when reservation_status in ('pending','active','stopping','paused') then 'concurrent_outreach' else 'outcome_uncertain' end;
  end if;
  if exists(select 1 from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.campaigns campaign on campaign.id=membership.campaign_id
    where campaign.company_id=p_company_id and (private.outreach_people_share_identity(enrollment.person_id,p_person_id)
      or exists(select 1 from private.person_contact_identifiers(p_person_id) requested where requested.kind='linkedin_url' and requested.normalized_value=private.normalize_linkedin_url(enrollment.linkedin_profile_url))) and campaign.role_id<>p_role_id
      and enrollment.status in ('pending','active','stopping','paused')) then
    return 'concurrent_outreach';
  end if;
  if exists(select 1 from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.campaigns campaign on campaign.id=membership.campaign_id
    where campaign.company_id=p_company_id and (private.outreach_people_share_identity(enrollment.person_id,p_person_id)
      or exists(select 1 from private.person_contact_identifiers(p_person_id) requested where requested.kind='linkedin_url' and requested.normalized_value=private.normalize_linkedin_url(enrollment.linkedin_profile_url))) and campaign.role_id<>p_role_id
      and not private.enrollment_has_no_dispatch_proof(enrollment.id)) then
    return 'outcome_uncertain';
  end if;
  if exists(select 1 from app.messages where company_id=p_company_id and private.outreach_people_share_identity(person_id,p_person_id) and role_id is null
    and direction='outbound' and channel in ('email','linkedin') and sent_at is not null) then return 'outcome_uncertain'; end if;
  return null;
end
$function$;
comment on function private.outreach_conflict_reason(uuid,uuid,uuid) is 'Shared email and LinkedIn admission policy. Confirmed prior-role contact persists forever in V1; ambiguous historical provider effects remain held.';

create function private.reserve_outreach_person(p_company_id uuid,p_person_id uuid,p_role_id uuid,p_enrollment_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare subject record;
begin
  for subject in
    select 'person'::text as kind,p_person_id::text as key
    union select identifier.kind,identifier.normalized_value from private.person_contact_identifiers(p_person_id) identifier
    order by kind,key
  loop
    insert into app.outreach_person_reservations(company_id,person_id,subject_kind,subject_key,role_id,enrollment_id)
    values(p_company_id,p_person_id,subject.kind,subject.key,p_role_id,p_enrollment_id)
    on conflict(company_id,subject_kind,subject_key) do update
    set person_id=excluded.person_id,role_id=excluded.role_id,enrollment_id=excluded.enrollment_id,
      reserved_at=pg_catalog.transaction_timestamp(),released_at=null,release_proof=null
    where app.outreach_person_reservations.role_id=p_role_id or app.outreach_person_reservations.released_at is not null
      or private.enrollment_has_no_dispatch_proof(app.outreach_person_reservations.enrollment_id);
    if not found then raise exception using errcode='23514',message='Outreach contact ownership changed during admission.'; end if;
  end loop;
end
$function$;
comment on function private.reserve_outreach_person(uuid,uuid,uuid,uuid) is 'Reserve sorted canonical company subjects after shared locks. Provider-scoped aliases share identifier ownership without merging people.';

create function private.enqueue_linkedin_admission(p_role_id uuid,p_membership_id uuid,p_activation_id uuid,p_correlation_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare company_id uuid; candidacy_id uuid; event_id uuid := pg_catalog.gen_random_uuid();
begin
  select role.company_id into company_id from app.roles role where role.id=p_role_id;
  if p_membership_id is not null then
    select membership.candidacy_id into candidacy_id from app.campaign_memberships membership
    where membership.id=p_membership_id and membership.role_id=p_role_id;
    if not found then return; end if;
  end if;
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
  values(event_id,'role',p_role_id,'provena/linkedin.admission.requested.v1',pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outboxEventId',event_id,'recordId',coalesce(p_membership_id,p_role_id),
    'companyId',company_id,'roleId',p_role_id,'candidacyId',candidacy_id,'correlationId',p_correlation_id,
    'causationId',null,'membershipId',p_membership_id),1,
    case when p_membership_id is null then 'linkedin-admission-activation:'||p_activation_id::text else 'linkedin-admission-member:'||p_membership_id::text end,
    p_correlation_id) on conflict(idempotency_key) do nothing;
end
$function$;
comment on function private.enqueue_linkedin_admission(uuid,uuid,uuid,uuid) is 'Internal validated identifier-only eligibility hint. Bounded reconciliation recovers missing hints and previously held candidates.';

create function private.activate_linkedin_role(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_expected_version_id uuid,p_expected_sender_context_id uuid,p_expected_lock_version bigint,p_idempotency_key text,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  role_row app.roles%rowtype;
  campaign_row app.campaigns%rowtype;
  sequence_state app.linkedin_sequence_states%rowtype;
  activation_row app.linkedin_role_activations%rowtype;
  receipt app.idempotency_records%rowtype;
  command_scope text;
  command_hash text;
  result jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if p_expected_version_id is null or p_expected_sender_context_id is null or p_expected_lock_version is null or p_expected_lock_version<0
    or p_idempotency_key is null or pg_catalog.length(p_idempotency_key) not between 1 and 200 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  select * into role_row from app.roles where id=p_role_id;
  if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||p_role_id::text,0));
  perform 1 from app.companies where id=role_row.company_id and status='active' for no key update;
  if not found then return pg_catalog.jsonb_build_object('outcome','role_unavailable'); end if;
  select * into role_row from app.roles where id=p_role_id for share;
  select * into campaign_row from app.campaigns where role_id=p_role_id for no key update;
  if role_row.status<>'active' or campaign_row.id is null or campaign_row.status in ('paused','archived') then
    return pg_catalog.jsonb_build_object('outcome','role_unavailable');
  end if;
  command_scope:='linkedin.activate:'||p_actor_member_id::text||':'||p_role_id::text;
  command_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_role_id,p_expected_version_id,p_expected_sender_context_id,p_expected_lock_version)::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=command_scope and idempotency_key=p_idempotency_key for update;
  if found then
    if receipt.request_hash<>command_hash then return pg_catalog.jsonb_build_object('outcome','conflict'); end if;
    return receipt.response_json||pg_catalog.jsonb_build_object('outcome','replayed');
  end if;
  select * into sequence_state from app.linkedin_sequence_states where campaign_id=campaign_row.id for share;
  if sequence_state.lock_version is distinct from p_expected_lock_version or sequence_state.current_version_id is distinct from p_expected_version_id
    or sequence_state.current_sender_context_id is distinct from p_expected_sender_context_id then return pg_catalog.jsonb_build_object('outcome','conflict'); end if;
  if not exists(select 1 from app.linkedin_sequence_reviews review where review.id=sequence_state.reviewed_id
    and review.version_id=sequence_state.current_version_id and review.sender_context_id=sequence_state.current_sender_context_id) then
    return pg_catalog.jsonb_build_object('outcome','review_required');
  end if;
  if not exists(select 1 from app.linkedin_role_senders assignment
    join app.linkedin_sender_accounts account on account.id=assignment.sender_account_id and account.company_id=assignment.company_id
    join app.linkedin_sequence_sender_contexts context on context.id=sequence_state.current_sender_context_id and context.physical_sender_id=account.physical_sender_id
    join app.linkedin_company_workspaces workspace on workspace.company_id=account.company_id and workspace.provider_connection_id=account.provider_connection_id
    join app.provider_connections connection on connection.id=account.provider_connection_id
    where assignment.role_id=p_role_id and assignment.company_id=role_row.company_id and account.status='connected'
      and context.title is not distinct from assignment.sender_title
      and account.health_checked_at>pg_catalog.transaction_timestamp()-interval '30 minutes'
      and workspace.status='ready' and connection.provider='heyreach' and connection.status='connected') then
    return pg_catalog.jsonb_build_object('outcome','sender_unavailable');
  end if;
  insert into app.linkedin_role_activations(role_id,campaign_id,activated_by_member_id)
  values(p_role_id,campaign_row.id,p_actor_member_id) on conflict(role_id) do nothing;
  select * into activation_row from app.linkedin_role_activations where role_id=p_role_id;
  if not activation_row.enabled then return pg_catalog.jsonb_build_object('outcome','role_unavailable'); end if;
  perform private.enqueue_linkedin_admission(p_role_id,null,activation_row.id,p_correlation_id);
  result:=pg_catalog.jsonb_build_object('outcome','activated','activationId',activation_row.id);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
  values(command_scope,p_idempotency_key,command_hash,'completed','linkedin_role_activation',activation_row.id,result,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,occurred_at)
  values('linkedin.role_activated','role',p_role_id,'member',p_actor_member_id,p_correlation_id,pg_catalog.transaction_timestamp());
  return result;
end
$function$;
comment on function private.activate_linkedin_role(uuid,uuid,uuid,uuid,uuid,bigint,text,uuid) is 'Deliberate CPL activation of the current exact reviewed LinkedIn role context. This creates durable admission intent, never provider execution.';

create function private.enqueue_enriched_linkedin_member()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare activation app.linkedin_role_activations%rowtype;
begin
  if new.status='linkedin_only' and new.enrichment_completed_at is not null then
    select * into activation from app.linkedin_role_activations where role_id=new.role_id and enabled;
    if found then perform private.enqueue_linkedin_admission(new.role_id,new.id,activation.id,pg_catalog.gen_random_uuid()); end if;
  end if;
  return new;
end
$function$;
comment on function private.enqueue_enriched_linkedin_member() is 'Completed no-email enrichment joins the same role-activation admission path. Publication approval and all safety checks remain in the admission command.';
create trigger campaign_memberships_linkedin_admission after insert or update of status,enrichment_completed_at on app.campaign_memberships
for each row execute function private.enqueue_enriched_linkedin_member();

create function private.render_linkedin_admission_copy(p_note text,p_message text,p_inputs jsonb)
returns jsonb language plpgsql immutable security definer set search_path = '' as $function$
declare token text; value text; rendered_note text:=p_note; rendered_message text:=p_message;
begin
  if not private.valid_linkedin_sequence_text(p_note,300) or not private.valid_linkedin_sequence_text(p_message,8000) then return null; end if;
  foreach token in array array['{first_name}','{sender_first_name}','{sender_title}','{role_title}','{company_name}'] loop
    if pg_catalog.strpos(p_note,token)>0 or pg_catalog.strpos(p_message,token)>0 then
      value:=p_inputs->>token;
      if not coalesce(private.valid_linkedin_sequence_text(value,8000),false) or value~'[{}]' then return null; end if;
      rendered_note:=pg_catalog.replace(rendered_note,token,value);
      rendered_message:=pg_catalog.replace(rendered_message,token,value);
    end if;
  end loop;
  if not private.valid_linkedin_sequence_text(rendered_note,300) or not private.valid_linkedin_sequence_text(rendered_message,8000) then return null; end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'inputs',p_inputs,'connectionNote',rendered_note,'recruitingMessage',rendered_message);
end
$function$;
comment on function private.render_linkedin_admission_copy(text,text,jsonb) is 'Single-pass approved-token expansion. Referenced missing metadata and expanded length errors hold admission; unused values add no prerequisite.';

create function private.admit_linkedin_candidate(p_membership_id uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  membership_row app.campaign_memberships%rowtype;
  campaign_row app.campaigns%rowtype;
  company_row app.companies%rowtype;
  role_row app.roles%rowtype;
  activation_row app.linkedin_role_activations%rowtype;
  sequence_state app.linkedin_sequence_states%rowtype;
  version_row app.linkedin_sequence_versions%rowtype;
  context_row app.linkedin_sequence_sender_contexts%rowtype;
  account_row app.linkedin_sender_accounts%rowtype;
  person_row app.people%rowtype;
  existing_enrollment app.sequence_enrollments%rowtype;
  subject record;
  profile_url text;
  reason text;
  rendering jsonb;
  inputs jsonb;
  enrollment_id uuid:=pg_catalog.gen_random_uuid();
  event_id uuid:=pg_catalog.gen_random_uuid();
  now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_membership_id is null or p_correlation_id is null then return pg_catalog.jsonb_build_object('outcome','excluded','reason','not_found'); end if;
  select * into membership_row from app.campaign_memberships where id=p_membership_id;
  if not found then return pg_catalog.jsonb_build_object('outcome','excluded','reason','not_found'); end if;
  select * into campaign_row from app.campaigns where id=membership_row.campaign_id;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||membership_row.role_id::text,0));
  select * into company_row from app.companies where id=campaign_row.company_id for no key update;
  select * into role_row from app.roles where id=membership_row.role_id for share;
  select * into campaign_row from app.campaigns where id=membership_row.campaign_id for no key update;
  select * into activation_row from app.linkedin_role_activations where role_id=role_row.id for share;
  select * into sequence_state from app.linkedin_sequence_states where campaign_id=campaign_row.id for share;
  select * into version_row from app.linkedin_sequence_versions where id=sequence_state.current_version_id;
  select * into context_row from app.linkedin_sequence_sender_contexts where id=sequence_state.current_sender_context_id;
  select account.* into account_row from app.linkedin_sender_accounts account
  join app.linkedin_role_senders assignment on assignment.sender_account_id=account.id
    and assignment.company_id=account.company_id and assignment.role_id=role_row.id
  for share of account;
  select * into person_row from app.people where id=membership_row.person_id for no key update;
  for subject in
    select 'person'::text as kind,person_row.id::text as key
    union select identifier.kind,identifier.normalized_value from private.person_contact_identifiers(person_row.id) identifier
    order by kind,key
  loop
    insert into app.contact_safety_subjects(company_id,subject_kind,subject_key)
    values(company_row.id,subject.kind,subject.key) on conflict(company_id,subject_kind,subject_key) do nothing;
    perform 1 from app.contact_safety_subjects where company_id=company_row.id and subject_kind=subject.kind and subject_key=subject.key for update;
  end loop;
  select * into membership_row from app.campaign_memberships where id=p_membership_id for update;
  select * into existing_enrollment from app.sequence_enrollments where campaign_membership_id=p_membership_id and channel='linkedin' order by created_at limit 1;
  if existing_enrollment.id is not null and existing_enrollment.linkedin_version_id is not null then
    return pg_catalog.jsonb_build_object('outcome','already_admitted','enrollmentId',existing_enrollment.id,'membershipId',p_membership_id,
      'versionId',existing_enrollment.linkedin_version_id,'senderContextId',existing_enrollment.linkedin_sender_context_id,
      'senderAccountId',existing_enrollment.linkedin_sender_account_id,'queueEnteredAt',existing_enrollment.linkedin_queue_entered_at);
  end if;
  select 'https://www.'||private.normalize_linkedin_url(identifier.raw_value) into profile_url
  from app.person_identifiers identifier where identifier.person_id=person_row.id and identifier.kind='linkedin_url'
    and private.normalize_linkedin_url(identifier.raw_value) is not null
  order by identifier.is_primary desc,identifier.first_seen_at,identifier.id limit 1;
  reason:=case
    when existing_enrollment.id is not null then 'outcome_uncertain'
    when membership_row.first_sent_at is not null or exists(select 1 from app.sequence_enrollments email_enrollment
      join app.campaign_memberships email_membership on email_membership.id=email_enrollment.campaign_membership_id
      where email_membership.role_id=role_row.id and email_enrollment.channel='email'
        and private.outreach_people_share_identity(email_enrollment.person_id,person_row.id))
      or exists(select 1 from app.outreach_contact_history history where history.company_id=company_row.id and history.role_id=role_row.id and history.channel='email'
        and (private.outreach_people_share_identity(history.person_id,person_row.id) or exists(
          select 1 from app.outreach_contact_identity_keys frozen join private.person_contact_identifiers(person_row.id) requested
            on requested.kind=frozen.kind and requested.normalized_value=frozen.normalized_value where frozen.contact_history_id=history.id))) then 'email_outreach_exists'
    when activation_row.id is null or not activation_row.enabled then 'not_activated'
    when company_row.status<>'active' or role_row.status<>'active' or campaign_row.status in ('paused','archived') then 'role_unavailable'
    when not exists(select 1 from app.linkedin_sequence_reviews review where review.id=sequence_state.reviewed_id
      and review.version_id=sequence_state.current_version_id and review.sender_context_id=sequence_state.current_sender_context_id) then 'review_required'
    when account_row.id is null or account_row.company_id<>company_row.id or account_row.status<>'connected'
      or account_row.health_checked_at<=now_value-interval '30 minutes' or account_row.physical_sender_id is distinct from context_row.physical_sender_id
      or not exists(select 1 from app.linkedin_role_senders assignment where assignment.role_id=role_row.id
        and assignment.sender_account_id=account_row.id and assignment.sender_title is not distinct from context_row.title)
      or not exists(select 1 from app.linkedin_company_workspaces workspace join app.provider_connections connection on connection.id=workspace.provider_connection_id
        where workspace.company_id=company_row.id and workspace.provider_connection_id=account_row.provider_connection_id
          and workspace.status='ready' and connection.provider='heyreach' and connection.status='connected') then 'sender_unavailable'
    when membership_row.status<>'linkedin_only' then 'not_linkedin_only'
    when membership_row.enrichment_completed_at is null then 'enrichment_incomplete'
    when exists(select 1 from app.contact_methods contact where contact.person_id=person_row.id and contact.kind='email'
      and contact.classification='personal' and contact.verification_status='verified' and contact.invalidated_at is null) then 'personal_email_available'
    when profile_url is null then 'profile_unavailable'
    when private.find_person_suppression(company_row.id,person_row.id) is not null then 'suppressed'
    when exists(select 1 from app.candidacies candidate where candidate.id=membership_row.candidacy_id and candidate.current_pipeline_state='replied') then 'replied'
    when not exists(select 1 from app.candidacies candidate where candidate.id=membership_row.candidacy_id and candidate.current_pipeline_state='published') then 'role_unavailable'
    else private.outreach_conflict_reason(company_row.id,person_row.id,role_row.id) end;
  if reason is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin-profile:'||account_row.physical_sender_id::text||':'||profile_url,0));
    if exists(select 1 from app.linkedin_sender_profile_owners owner where owner.physical_sender_id=account_row.physical_sender_id
      and owner.normalized_profile_url=profile_url and owner.released_at is null) then reason:='sender_profile_conflict'; end if;
  end if;
  if reason is null then
    inputs:=pg_catalog.jsonb_build_object('{first_name}',private.normalize_sending_recipient_first_name(person_row.first_name),
      '{sender_first_name}',context_row.first_name,'{sender_title}',context_row.title,'{role_title}',role_row.title,'{company_name}',company_row.name);
    rendering:=private.render_linkedin_admission_copy(version_row.connection_note,version_row.recruiting_message,inputs);
    if rendering is null then reason:='rendering_invalid'; end if;
  end if;
  if reason is not null then
    insert into app.linkedin_admission_observations(campaign_membership_id,reason)
    values(p_membership_id,reason) on conflict(campaign_membership_id) do update set reason=excluded.reason,enrollment_id=null,observed_at=now_value;
    return pg_catalog.jsonb_build_object('outcome','excluded','reason',reason);
  end if;
  insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,
    provider_connection_id,idempotency_key,company_id,linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,
    linkedin_rendering_json,linkedin_profile_url,linkedin_first_eligible_at,linkedin_queue_entered_at)
  values(enrollment_id,p_membership_id,null,membership_row.candidacy_id,person_row.id,'linkedin',null,'pending',account_row.provider_connection_id,
    'linkedin-membership:'||p_membership_id::text,company_row.id,version_row.id,context_row.id,account_row.id,sequence_state.reviewed_id,
    rendering,profile_url,membership_row.enrichment_completed_at,now_value);
  perform private.reserve_outreach_person(company_row.id,person_row.id,role_row.id,enrollment_id);
  insert into app.linkedin_sender_profile_owners(physical_sender_id,normalized_profile_url,enrollment_id)
  values(account_row.physical_sender_id,profile_url,enrollment_id)
  on conflict(physical_sender_id,normalized_profile_url) do update set enrollment_id=excluded.enrollment_id,reserved_at=now_value,released_at=null
  where app.linkedin_sender_profile_owners.released_at is not null;
  insert into app.linkedin_enrollment_actions(sequence_enrollment_id,kind,state,eligible_at)
  values(enrollment_id,'request','ready',now_value),(enrollment_id,'acceptance','waiting',null),(enrollment_id,'message','waiting',null);
  insert into app.linkedin_admission_observations(campaign_membership_id,enrollment_id)
  values(p_membership_id,enrollment_id) on conflict(campaign_membership_id) do update set reason=null,enrollment_id=excluded.enrollment_id,observed_at=now_value;
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
  values(event_id,'sequence_enrollment',enrollment_id,'provena/linkedin.enrollment.admitted.v1',pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outboxEventId',event_id,'recordId',enrollment_id,'companyId',company_row.id,'roleId',role_row.id,
    'candidacyId',membership_row.candidacy_id,'correlationId',p_correlation_id,'causationId',null,'enrollmentId',enrollment_id),1,
    'linkedin-enrollment-admitted:'||enrollment_id::text,p_correlation_id);
  return pg_catalog.jsonb_build_object('outcome','admitted','enrollmentId',enrollment_id,'membershipId',p_membership_id,
    'versionId',version_row.id,'senderContextId',context_row.id,'senderAccountId',account_row.id,'queueEnteredAt',now_value);
end
$function$;
comment on function private.admit_linkedin_candidate(uuid,uuid) is 'Atomic candidate admission under shared company/person/safety guards. Pin exact approved channel-specific identity, copy and rendered inputs before any provider effect.';

create function private.list_pending_linkedin_admissions(p_role_id uuid,p_limit integer)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(pg_catalog.jsonb_agg(candidate.id order by candidate.last_observed,candidate.first_eligible,candidate.id),'[]'::jsonb)
  from (
    select membership.id,coalesce(observation.observed_at,'-infinity'::timestamptz) as last_observed,membership.enrichment_completed_at as first_eligible
    from app.campaign_memberships membership
    join app.linkedin_role_activations activation on activation.role_id=membership.role_id and activation.enabled
    join app.roles role on role.id=membership.role_id
    join app.companies company on company.id=role.company_id
    left join app.linkedin_admission_observations observation on observation.campaign_membership_id=membership.id
    where (p_role_id is null or membership.role_id=p_role_id) and membership.status='linkedin_only'
      and membership.enrichment_completed_at is not null and role.status='active' and company.status='active'
      and not exists(select 1 from app.sequence_enrollments enrollment where enrollment.campaign_membership_id=membership.id and enrollment.channel='linkedin')
    order by last_observed,first_eligible,membership.id limit least(greatest(coalesce(p_limit,100),1),250)
  ) candidate;
$function$;
comment on function private.list_pending_linkedin_admissions(uuid,integer) is 'Bounded durable admission reconciliation. Least-recently observed candidates prevent held work from starving other ready candidates; committed FIFO facts remain independent.';

create function private.load_linkedin_admission_status(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_membership_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare observations jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if p_membership_ids is null or pg_catalog.cardinality(p_membership_ids)>100 or pg_catalog.array_position(p_membership_ids,null) is not null
    or pg_catalog.cardinality(p_membership_ids)<>(select pg_catalog.count(distinct id) from pg_catalog.unnest(p_membership_ids) item(id)) then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  if not exists(select 1 from app.roles role join app.companies company on company.id=role.company_id
    where role.id=p_role_id and role.status<>'archived' and company.status='active')
    or exists(select 1 from pg_catalog.unnest(p_membership_ids) requested(id)
      where not exists(select 1 from app.campaign_memberships membership where membership.id=requested.id and membership.role_id=p_role_id)) then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('membershipId',membership.id,'enrollmentId',observation.enrollment_id,
    'reason',observation.reason,'observedAt',observation.observed_at) order by membership.id),'[]'::jsonb)
  into observations from app.campaign_memberships membership
  left join app.linkedin_admission_observations observation on observation.campaign_membership_id=membership.id
  where membership.role_id=p_role_id and membership.id=any(p_membership_ids);
  return pg_catalog.jsonb_build_object('outcome','loaded','observations',observations);
end
$function$;
comment on function private.load_linkedin_admission_status(uuid,uuid,uuid,uuid[]) is 'Scoped per-candidate admission facts for Members. A missing observation is unevaluated, never fabricated queue or provider success.';

create function private.release_linkedin_pre_contact_reservation(p_enrollment_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare enrollment_row app.sequence_enrollments%rowtype; campaign_row app.campaigns%rowtype;
begin
  select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id and channel='linkedin' and linkedin_version_id is not null;
  if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  select campaign.* into campaign_row from app.campaigns campaign join app.campaign_memberships membership on membership.campaign_id=campaign.id
  where membership.id=enrollment_row.campaign_membership_id;
  perform 1 from app.companies where id=campaign_row.company_id for no key update;
  perform 1 from app.people where id=enrollment_row.person_id for no key update;
  select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id for update;
  if not private.enrollment_has_no_dispatch_proof(p_enrollment_id)
    or exists(select 1 from app.outreach_contact_history where company_id=campaign_row.company_id and person_id=enrollment_row.person_id and role_id=campaign_row.role_id) then
    return pg_catalog.jsonb_build_object('outcome','held');
  end if;
  update app.outreach_person_reservations set released_at=coalesce(released_at,pg_catalog.transaction_timestamp()),release_proof='proven_no_dispatch'
  where enrollment_id=p_enrollment_id;
  update app.linkedin_sender_profile_owners set released_at=coalesce(released_at,pg_catalog.transaction_timestamp()) where enrollment_id=p_enrollment_id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,after_json,occurred_at)
  values('linkedin.pre_contact_reservation_released','sequence_enrollment',p_enrollment_id,'system',pg_catalog.jsonb_build_object('proof','proven_no_dispatch'),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','released');
end
$function$;
comment on function private.release_linkedin_pre_contact_reservation(uuid) is 'Release only terminal, never-attempted managed work without any role contact. Timeouts, stopped remote work and empty readback cannot prove absence.';

do $email_policy$
declare definition text;
  declaration_anchor text:='  suppression_id_value uuid;';
  decision_anchor text:='      reason_value := case';
  exclusion_anchor text:='        when candidate.person_first_name is null then ''first_name_unusable''';
  reservation_anchor text:='        company_row.id, p_sending_inbox_id, batch_id_value, now_value);';
begin
  definition:=pg_catalog.pg_get_functiondef('private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(definition,declaration_anchor)=0 or pg_catalog.strpos(definition,decision_anchor)=0
    or pg_catalog.strpos(definition,exclusion_anchor)=0 or pg_catalog.strpos(definition,reservation_anchor)=0 then
    raise exception 'Email release ownership policy anchors changed';
  end if;
  definition:=pg_catalog.replace(definition,declaration_anchor,declaration_anchor||E'\n  contact_ownership_reason text;');
  definition:=pg_catalog.replace(definition,decision_anchor,E'      contact_ownership_reason := private.outreach_conflict_reason(company_row.id, candidate.person_id, role_row.id);\n'||decision_anchor);
  definition:=pg_catalog.replace(definition,exclusion_anchor,E'        when contact_ownership_reason is not null then contact_ownership_reason\n'||exclusion_anchor);
  definition:=pg_catalog.replace(definition,reservation_anchor,reservation_anchor||E'\n      perform private.reserve_outreach_person(company_row.id, (decision ->> ''personId'')::uuid, role_row.id, enrollment_id_value);');
  execute definition;
end
$email_policy$;

do $scoped_release_lock_order$
declare definition text;
  anchor text:='    perform 1 from app.campaigns where id=g.campaign_id for update;';
begin
  definition:=pg_catalog.pg_get_functiondef('private.release_members(uuid,uuid,uuid[],uuid,text,uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(definition,anchor)=0 then raise exception 'Scoped email release root-lock anchor changed'; end if;
  definition:=pg_catalog.replace(definition,anchor,
    E'    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(''campaign-role:''||p.role_id::text,0));\n'
    ||E'    perform 1 from app.companies where id=p.company_id for no key update;\n'
    ||E'    perform 1 from app.roles where id=p.role_id for share;\n'||anchor);
  execute definition;
end
$scoped_release_lock_order$;

create function private.outreach_release_batch_conflict(p_release_batch_id uuid)
returns text
language sql stable security definer set search_path = '' as $function$
  select conflict.reason
  from app.send_release_batches batch
  join app.send_release_batch_members member on member.release_batch_id=batch.id
  cross join lateral (select private.outreach_conflict_reason(batch.company_id,member.person_id,batch.role_id) as reason) conflict
  where batch.id=p_release_batch_id and member.outcome='not_observed' and conflict.reason is not null
  order by case conflict.reason when 'prior_role_contact' then 1 when 'concurrent_outreach' then 2 else 3 end,member.id
  limit 1;
$function$;
comment on function private.outreach_release_batch_conflict(uuid) is 'Fresh company-scoped outreach policy over the exact unsettled frozen batch. Known contradictory contact holds dispatch without releasing uncertain ownership or creating suppression.';

create function private.outreach_provider_effect_conflict(p_control_request_id uuid)
returns text
language sql stable security definer set search_path = '' as $function$
  with control as (
    select request.*,provider.campaign_id,provider.sending_inbox_id
    from app.provider_campaign_control_requests request
    join app.provider_campaigns provider on provider.id=request.provider_campaign_id
    where request.id=p_control_request_id
  ), conflicts as (
    select private.outreach_release_batch_conflict(control.subject_id) as reason
    from control
    join app.send_release_batches batch on batch.id=control.subject_id and batch.provider_campaign_id=control.provider_campaign_id
    where control.operation='leads_add' and control.subject_kind='send_release_batch'
    union all
    select private.outreach_conflict_reason(campaign.company_id,enrollment.person_id,campaign.role_id)
    from control
    join app.campaigns campaign on campaign.id=control.campaign_id
    join app.campaign_memberships membership on membership.campaign_id=campaign.id
    join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id
    where enrollment.channel='email' and enrollment.sending_inbox_id=control.sending_inbox_id
      and (
        (control.operation='activate' and control.subject_kind='provider_campaign_transition'
          and enrollment.status in ('pending','active','paused','stopping')
          and exists(select 1 from app.provider_campaign_transitions transition where transition.id=control.subject_id and transition.provider_campaign_id=control.provider_campaign_id))
        or (control.operation='lead_resume' and control.subject_kind='enrollment_control_transition'
          and exists(select 1 from app.enrollment_control_transitions transition where transition.id=control.subject_id
            and transition.sequence_enrollment_id=enrollment.id and transition.provider_campaign_id=control.provider_campaign_id and transition.kind='resume'))
      )
  )
  select reason from conflicts where reason is not null
  order by case reason when 'prior_role_contact' then 1 when 'concurrent_outreach' then 2 else 3 end
  limit 1;
$function$;
comment on function private.outreach_provider_effect_conflict(uuid) is 'Resolve only positive automated email effects to their canonical company/role/recipient scope. Pause, stop, provisioning, and manual conversation replies are not broadened into outreach policy.';

revoke all on function private.outreach_release_batch_conflict(uuid),private.outreach_provider_effect_conflict(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

do $fresh_outreach_policy$
declare
  definition text;
  patch record;
  policy_check text := E'  outreach_reason := private.outreach_provider_effect_conflict(p_control_request_id);\n'
    || E'  if outreach_reason is not null then\n'
    || E'    return pg_catalog.jsonb_build_object(''schemaVersion'',1,''outcome'',''denied'',''reason'',outreach_reason);\n'
    || E'  end if;\n';
begin
  for patch in select * from (values
    ('private.recheck_release_before_send(uuid)',
      '  now_value timestamptz;',E'  now_value timestamptz;\n  outreach_reason text;'),
    ('private.recheck_release_before_send(uuid)',
      E'  return ''clear'';\n',
      E'  outreach_reason := private.outreach_release_batch_conflict(batch_row.id);\n  if outreach_reason is not null then return outreach_reason; end if;\n  return ''clear'';\n'),
    ('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  effect_kind_value text;',E'  effect_kind_value text;\n  outreach_reason text;'),
    ('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  select admission.* into existing',policy_check||'  select admission.* into existing'),
    ('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  insert into app.sending_release_effect_admissions(',policy_check||'  insert into app.sending_release_effect_admissions('),
    ('private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  valid_until_value timestamptz;created_id uuid:=pg_catalog.gen_random_uuid();',
      E'  valid_until_value timestamptz;created_id uuid:=pg_catalog.gen_random_uuid();\n  outreach_reason text;'),
    ('private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  -- Keep the existing owner/lifecycle/suppression/window check.',policy_check||'  -- Keep the existing owner/lifecycle/suppression/window check.'),
    ('private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  select * into admission from app.scoped_sending_effect_admissions',policy_check||'  select * into admission from app.scoped_sending_effect_admissions')
  ) patches(signature,anchor,replacement) loop
    definition := pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure);
    if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,patch.anchor,'')))/pg_catalog.length(patch.anchor)<>1 then
      raise exception 'Fresh outreach policy boundary changed: %',patch.signature;
    end if;
    execute pg_catalog.replace(definition,patch.anchor,patch.replacement);
  end loop;
end
$fresh_outreach_policy$;

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.record_outreach_contact(uuid,uuid,uuid,app.message_channel,text,uuid,timestamptz)',
    'private.capture_outreach_contact_history()',
    'private.guard_linkedin_action_identity()',
    'private.enrollment_has_no_dispatch_proof(uuid)',
    'private.outreach_people_share_identity(uuid,uuid)',
    'private.outreach_conflict_reason(uuid,uuid,uuid)',
    'private.reserve_outreach_person(uuid,uuid,uuid,uuid)',
    'private.enqueue_linkedin_admission(uuid,uuid,uuid,uuid)',
    'private.enqueue_enriched_linkedin_member()',
    'private.render_linkedin_admission_copy(text,text,jsonb)',
    'private.activate_linkedin_role(uuid,uuid,uuid,uuid,uuid,bigint,text,uuid)',
    'private.admit_linkedin_candidate(uuid,uuid)',
    'private.list_pending_linkedin_admissions(uuid,integer)',
    'private.load_linkedin_admission_status(uuid,uuid,uuid,uuid[])',
    'private.release_linkedin_pre_contact_reservation(uuid)'
  ] loop
    execute 'revoke all on function '||signature||' from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup';
  end loop;
end
$permissions$;
grant execute on function private.activate_linkedin_role(uuid,uuid,uuid,uuid,uuid,bigint,text,uuid) to provena_web;
grant execute on function private.load_linkedin_admission_status(uuid,uuid,uuid,uuid[]) to provena_web;
grant execute on function private.admit_linkedin_candidate(uuid,uuid) to provena_worker;
grant execute on function private.list_pending_linkedin_admissions(uuid,integer) to provena_worker;
grant execute on function private.release_linkedin_pre_contact_reservation(uuid) to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.admit_linkedin_candidate(uuid,uuid)') is null then raise exception 'LinkedIn admission door missing'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261122165739','20261117030958',null);
reset search_path;
reset role;
commit;
