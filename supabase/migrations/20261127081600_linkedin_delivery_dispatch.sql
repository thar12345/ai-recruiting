begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

alter table app.linkedin_enrollment_actions add column sent_observed_at timestamptz;
alter table app.linkedin_enrollment_actions add column delivery_skipped_until timestamptz,add column delivery_skip_code text,
  add constraint linkedin_enrollment_actions_delivery_skip_check check((delivery_skipped_until is null)=(delivery_skip_code is null)
    and (delivery_skip_code is null or delivery_skip_code in ('enrollment_stopped','inbound_received','person_suppressed','contact_policy','possible_dispatch_elsewhere','subject_unresolved')));
comment on column app.linkedin_enrollment_actions.delivery_skipped_until is 'Until when the delivery scheduler passes over this ready invitation or message because a recipient fence refused it. Only orders the scan so refused heads cannot fill its window; every fence runs again when it lapses and again at the mark.';
comment on column app.linkedin_enrollment_actions.delivery_skip_code is 'Content-free recipient-level refusal code that set delivery_skipped_until, or subject_unresolved when the dispatch writer declined the head. Stage-level refusals never write a skip.';
comment on column app.linkedin_enrollment_actions.sent_observed_at is 'Database time of the first fenced provider readback showing this invitation or message as sent. Not a sent timestamp: actual_sent_at comes only from timestamped evidence. Records contact history.';

create or replace function private.guard_linkedin_action_identity()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if new.sequence_enrollment_id is distinct from old.sequence_enrollment_id or new.kind is distinct from old.kind
    or (old.provider_attempted_at is not null and new.provider_attempted_at is distinct from old.provider_attempted_at)
    or (old.actual_sent_at is not null and new.actual_sent_at is distinct from old.actual_sent_at)
    or (old.sent_observed_at is not null and new.sent_observed_at is distinct from old.sent_observed_at) then
    raise exception using errcode='23514',message='LinkedIn action identity and attempted/contact facts are immutable.';
  end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_action_identity() is 'Keep original action ownership and external-attempt, sent and sent-observed facts so clearing operational state cannot fabricate proof of non-dispatch.';

create or replace function private.capture_outreach_contact_history()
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
      if coalesce(new.actual_sent_at,new.sent_observed_at) is not null then
        perform private.record_outreach_contact(campaign_row.company_id,enrollment_row.person_id,campaign_row.role_id,enrollment_row.channel,'linkedin_action',new.id,coalesce(new.actual_sent_at,new.sent_observed_at));
      end if;
    end if;
  end if;
  return new;
end
$function$;
comment on function private.capture_outreach_contact_history() is 'Copy confirmed sent timestamps, and for LinkedIn actions the first observed-sent time, into durable cross-role history. Contact evidence survives later operational-state changes.';
drop trigger linkedin_actions_contact_history on app.linkedin_enrollment_actions;
create trigger linkedin_actions_contact_history after insert or update of actual_sent_at,sent_observed_at on app.linkedin_enrollment_actions
for each row execute function private.capture_outreach_contact_history();

alter table app.linkedin_campaign_stages add column delivery_start_blocked_reason text,add column delivery_start_blocked_at timestamptz,
  add constraint linkedin_campaign_stages_start_blocked_check check((delivery_start_blocked_reason is null)=(delivery_start_blocked_at is null)
    and (delivery_start_blocked_reason is null or delivery_start_blocked_reason in ('authority_missing','authority_expired','authority_revoked','credential_mismatch','scope_mismatch',
      'capability_unproven','activation_disabled','role_paused','provider_campaign_paused','enrollment_stopped','inbound_received','person_suppressed','contact_policy',
      'sender_unhealthy','sender_incident_open','stage_not_prepared','possible_dispatch_elsewhere','recipient_held','subject_unresolved',
      'activation_superseded','start_unknown','start_operator_required')));
comment on column app.linkedin_campaign_stages.delivery_start_blocked_reason is 'Content-free reason the stage''s Start was last held or refused (a dispatch refusal code), written only when it changes and cleared when a Start dispatch is created. recipient_held means a lead whose import may have reached HeyReach is stopped, held or has unsettled inbound, so starting would contact them.';
alter table app.linkedin_campaign_stages add column delivery_start_held_code text,add column delivery_start_checked_at timestamptz,
  add constraint linkedin_campaign_stages_start_held_check check((delivery_start_held_code is null)=(delivery_start_checked_at is null)
    and (delivery_start_held_code is null or delivery_start_held_code in ('person_suppressed','contact_policy','possible_dispatch_elsewhere')));
comment on column app.linkedin_campaign_stages.delivery_start_held_code is 'The costlier recipient check (suppression, contact policy, possible dispatch elsewhere) that last held the Start. The claim trusts it for fifteen minutes instead of re-running that check every run; Stop, held, inbound and stage checks still run every run, and the mark always runs everything.';
comment on column app.linkedin_campaign_stages.delivery_start_checked_at is 'Database time delivery_start_held_code was last confirmed.';
comment on column app.linkedin_campaign_stages.delivery_start_blocked_at is 'Database time the current Start-blocked reason was first recorded.';

alter table app.linkedin_delivery_effect_members add column list_observed_at timestamptz;
comment on column app.linkedin_delivery_effect_members.list_observed_at is 'Database time of the first fenced readback that found this import''s recipient on the stage''s own HeyReach list. HeyReach refuses leads on a DRAFT campaign and enrolls list leads only at Start, so this, not campaign membership, admits the Start. Set once; not membership, contact or send proof.';

create or replace function private.guard_linkedin_delivery_ledger() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='LinkedIn delivery lineage is retained'; end if;
  if tg_table_name='linkedin_stage_participations' then
    if (pg_catalog.to_jsonb(new)-array['provider_list_id','provider_campaign_id','campaign_lead_id','member_id','membership_observed_at'])
      is distinct from (pg_catalog.to_jsonb(old)-array['provider_list_id','provider_campaign_id','campaign_lead_id','member_id','membership_observed_at'])
      or (old.provider_list_id is not null and new.provider_list_id is distinct from old.provider_list_id)
      or (old.provider_campaign_id is not null and new.provider_campaign_id is distinct from old.provider_campaign_id)
      or (old.membership_observed_at is not null and (new.campaign_lead_id,new.member_id,new.membership_observed_at) is distinct from (old.campaign_lead_id,old.member_id,old.membership_observed_at))
    then raise exception using errcode='55000',message='LinkedIn participation identity is immutable'; end if;
  elsif tg_table_name='linkedin_delivery_effect_subjects' then
    if (pg_catalog.to_jsonb(new)-array['revision','possible_dispatch_at','acknowledged_at','unknown_at','unknown_reason'])
      is distinct from (pg_catalog.to_jsonb(old)-array['revision','possible_dispatch_at','acknowledged_at','unknown_at','unknown_reason'])
      or new.revision<old.revision
      or (old.possible_dispatch_at is not null and new.possible_dispatch_at is distinct from old.possible_dispatch_at)
      or (old.acknowledged_at is not null and new.acknowledged_at is distinct from old.acknowledged_at)
      or (old.unknown_at is not null and (new.unknown_at,new.unknown_reason) is distinct from (old.unknown_at,old.unknown_reason))
    then raise exception using errcode='55000',message='LinkedIn effect scope and uncertainty are immutable'; end if;
  elsif (new.subject_id,new.participation_id) is distinct from (old.subject_id,old.participation_id)
    or (old.membership_observed_at is not null and new.membership_observed_at is distinct from old.membership_observed_at)
    or (old.list_observed_at is not null and new.list_observed_at is distinct from old.list_observed_at) then
    raise exception using errcode='55000',message='LinkedIn effect membership is immutable';
  end if;
  return new;
end
$function$;

create table app.linkedin_delivery_dispatches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  operation text not null,
  effect_kind text not null,
  stage_id uuid not null,
  subject_id uuid not null,
  company_id uuid not null,
  role_id uuid not null,
  physical_sender_id uuid not null,
  sender_account_id uuid not null,
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  provider_campaign_id text not null,
  participation_id uuid,
  enrollment_id uuid,
  action_id uuid,
  state text not null default 'claimed',
  claim_token uuid,
  claim_generation bigint not null default 0,
  lease_expires_at timestamptz,
  dispatch_generation bigint,
  queued_at timestamptz not null default pg_catalog.transaction_timestamp(),
  next_attempt_at timestamptz not null default pg_catalog.transaction_timestamp(),
  attempts integer not null default 0,
  definite_rejections integer not null default 0,
  last_result text,
  last_error_code text,
  refusal_code text,
  unknown_reason text,
  operator_reason text,
  possible_dispatch_at timestamptz,
  acknowledged_at timestamptz,
  observed_at timestamptz,
  campaign_status text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  active_subject_id uuid generated always as (case when state<>'refused' and not (operation='start' and state='operator_required' and possible_dispatch_at is null) then subject_id end) stored,
  constraint linkedin_delivery_dispatches_pkey primary key(id),
  constraint linkedin_delivery_dispatches_active_subject_key unique(active_subject_id),
  constraint linkedin_delivery_dispatches_stage_fkey foreign key(stage_id) references app.linkedin_campaign_stages(id) on delete restrict,
  constraint linkedin_delivery_dispatches_subject_fkey foreign key(subject_id) references app.linkedin_delivery_effect_subjects(id) on delete restrict,
  constraint linkedin_delivery_dispatches_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint linkedin_delivery_dispatches_sender_fkey foreign key(physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_delivery_dispatches_account_fkey foreign key(sender_account_id,company_id) references app.linkedin_sender_accounts(id,company_id) on delete restrict,
  constraint linkedin_delivery_dispatches_participation_fkey foreign key(participation_id) references app.linkedin_stage_participations(id) on delete restrict,
  constraint linkedin_delivery_dispatches_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_delivery_dispatches_action_fkey foreign key(action_id) references app.linkedin_enrollment_actions(id) on delete restrict,
  constraint linkedin_delivery_dispatches_operation_check check((operation='import' and effect_kind in ('invite_import','message_import') and participation_id is not null and enrollment_id is not null and action_id is not null)
    or (operation='start' and effect_kind in ('invite_start','message_start') and participation_id is null and enrollment_id is null and action_id is null)),
  constraint linkedin_delivery_dispatches_state_check check(state in ('queued','claimed','dispatching','acknowledged','observed','unknown','refused','operator_required')),
  constraint linkedin_delivery_dispatches_campaign_check check(provider_campaign_id ~ '^[1-9][0-9]{0,15}$' and pg_catalog.length(provider_workspace_id) between 1 and 200),
  constraint linkedin_delivery_dispatches_claim_check check((claim_token is null)=(lease_expires_at is null) and claim_generation>=0
    and (state not in ('claimed','dispatching') or claim_token is not null)
    and (state not in ('queued','observed','unknown','refused','operator_required') or claim_token is null)
    and (dispatch_generation is null or dispatch_generation between 1 and claim_generation)),
  constraint linkedin_delivery_dispatches_counts_check check(attempts>=0 and definite_rejections between 0 and attempts),
  constraint linkedin_delivery_dispatches_dispatch_check check((state not in ('dispatching','acknowledged','observed','unknown') or possible_dispatch_at is not null)
    and (state not in ('acknowledged','observed') or acknowledged_at is not null) and (state<>'observed' or observed_at is not null)),
  constraint linkedin_delivery_dispatches_result_check check(last_result is null or last_result in ('not_dispatched','acknowledged','unknown','rate_limited','retryable','operator_required','membership','campaign_readback')),
  constraint linkedin_delivery_dispatches_codes_check check((state='refused')=(refusal_code is not null) and (state='unknown')=(unknown_reason is not null) and (state='operator_required')=(operator_reason is not null)
    and (refusal_code is null or refusal_code in ('authority_missing','authority_expired','authority_revoked','credential_mismatch','scope_mismatch','capability_unproven','activation_disabled',
      'role_paused','provider_campaign_paused','enrollment_stopped','inbound_received','person_suppressed','contact_policy','sender_unhealthy','sender_incident_open','stage_not_prepared','possible_dispatch_elsewhere','recipient_held','subject_unresolved','activation_superseded'))
    and (unknown_reason is null or unknown_reason in ('mutation_unresolved','lease_lapsed'))
    and (operator_reason is null or operator_reason in ('participation_conflict','spec_unbuildable','provider_rejected','campaign_not_draft','campaign_settings_unverified','retry_exhausted'))
    and (last_error_code is null or last_error_code ~ '^[a-z_]{1,60}$')),
  constraint linkedin_delivery_dispatches_campaign_status_check check(campaign_status is null or campaign_status in ('DRAFT','SCHEDULED','IN_PROGRESS','PAUSED','FINISHED'))
);
comment on table app.linkedin_delivery_dispatches is 'Durable intent for one positive LinkedIn provider effect (one import or one stage Start), written with its budget reservation before any HTTP. Worker doors fence on claim token and generation. Possible dispatch is sticky; a dispatch may be marked again only after a definite not-applied result (not_dispatched, 429 or retryable), never after unknown, acknowledgement or a lapsed mark.';
comment on column app.linkedin_delivery_dispatches.queued_at is 'Original queue entry. A deferred or definitely rejected dispatch keeps its position.';
comment on column app.linkedin_delivery_dispatches.active_subject_id is 'The subject while the dispatch is live: not refused, and not a Start settled operator_required before its mark, which provably sent nothing. Prisma reads a partial unique index as total, so the one-live-dispatch-per-subject rule keys on a generated column.';
create index linkedin_delivery_dispatches_queue_idx on app.linkedin_delivery_dispatches(physical_sender_id,state,next_attempt_at,queued_at,id);
create index linkedin_delivery_dispatches_lease_idx on app.linkedin_delivery_dispatches(state,lease_expires_at) where claim_token is not null;
create index linkedin_delivery_dispatches_participation_idx on app.linkedin_delivery_dispatches(participation_id,state);
create index linkedin_delivery_dispatches_stage_idx on app.linkedin_delivery_dispatches(stage_id,operation,state);
create index linkedin_delivery_dispatches_enrollment_idx on app.linkedin_delivery_dispatches(enrollment_id);
create index linkedin_delivery_dispatches_action_idx on app.linkedin_delivery_dispatches(action_id);
create index linkedin_delivery_dispatches_subject_idx on app.linkedin_delivery_dispatches(subject_id);
create index linkedin_delivery_dispatches_role_idx on app.linkedin_delivery_dispatches(company_id,role_id);
create index linkedin_delivery_dispatches_account_idx on app.linkedin_delivery_dispatches(sender_account_id);

alter table app.linkedin_action_admissions add constraint linkedin_action_admissions_dispatch_fkey foreign key(dispatch_id) references app.linkedin_delivery_dispatches(id) on delete restrict;
alter table app.linkedin_delivery_effect_admissions add constraint linkedin_delivery_effect_admissions_dispatch_fkey foreign key(dispatch_id) references app.linkedin_delivery_dispatches(id) on delete restrict;

-- A Start subject freezes its scope once it may have reached HeyReach. One
-- refused before its mark is superseded by the stage's current scope, so the
-- one-Start rule keys on possible dispatch.
drop index app.linkedin_delivery_effect_subjects_start_key;
create unique index linkedin_delivery_effect_subjects_start_key on app.linkedin_delivery_effect_subjects(stage_id,operation) where operation='start' and possible_dispatch_at is not null;
comment on index app.linkedin_delivery_effect_subjects_start_key is 'At most one Start subject per stage may carry possible dispatch. Earlier Start subjects that never reached the mark are retained, superseded scopes.';

create function private.linkedin_start_scope(p_stage_id uuid) returns uuid[]
language sql stable security definer set search_path='' as $function$
  select pg_catalog.array_agg(distinct member.participation_id order by member.participation_id)
  from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id
  where subject.stage_id=p_stage_id and subject.operation='import' and subject.possible_dispatch_at is not null;
$function$;
comment on function private.linkedin_start_scope(uuid) is 'Every participation whose import may have reached the provider campaign (sticky possible dispatch, including acknowledged and unknown imports). Imports refused or never marked are not in the campaign and are not Start scope. Null when none.';

create function private.outreach_conflict_reasons(p_company_id uuid,p_role_id uuid,p_person_ids uuid[]) returns table(person_id uuid,reason text)
language sql stable security definer set search_path='' as $function$
  -- Set form of outreach_conflict_reason for many people of one Company and
  -- Role, in one pass. Each branch mirrors that function in the same order;
  -- outreach_people_share_identity becomes the shared relation (same person,
  -- or any canonical identifier in common, from person_contact_identifiers'
  -- exact expressions).
  with scope as (
    select distinct scoped.person_id from pg_catalog.unnest(p_person_ids) scoped(person_id) where scoped.person_id is not null
  ), history as (
    select history.id,history.person_id from app.outreach_contact_history history where history.company_id=p_company_id and history.role_id<>p_role_id
  ), reservation as (
    select reservation.person_id,reservation.subject_kind,reservation.subject_key,enrollment.status in ('pending','active','stopping','paused') as live
    from app.outreach_person_reservations reservation join app.sequence_enrollments enrollment on enrollment.id=reservation.enrollment_id
    where reservation.company_id=p_company_id and reservation.role_id<>p_role_id and reservation.released_at is null
      and not private.enrollment_has_no_dispatch_proof(enrollment.id)
  ), enrollment as (
    select enrollment.person_id,private.normalize_linkedin_url(enrollment.linkedin_profile_url) as profile_key,
      enrollment.status in ('pending','active','stopping','paused') as live,not private.enrollment_has_no_dispatch_proof(enrollment.id) as unproven
    from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.campaigns campaign on campaign.id=membership.campaign_id
    where campaign.company_id=p_company_id and campaign.role_id<>p_role_id
  ), message as (
    select distinct message.person_id from app.messages message where message.company_id=p_company_id and message.role_id is null
      and message.direction='outbound' and message.channel in ('email','linkedin') and message.sent_at is not null
  ), people as (
    select scope.person_id from scope union select history.person_id from history union select reservation.person_id from reservation
    union select enrollment.person_id from enrollment union select message.person_id from message
  ), ident as (
    select distinct identifiers.person_id,identifiers.kind,identifiers.normalized_value from (
      select identifier.person_id,'linkedin_url'::text as kind,private.normalize_linkedin_url(identifier.raw_value) as normalized_value
      from app.person_identifiers identifier where identifier.kind='linkedin_url' and identifier.person_id in (select people.person_id from people)
      union all
      select contact.person_id,'email'::text,private.normalize_email(contact.value::text)
      from app.contact_methods contact where contact.kind='email' and contact.person_id in (select people.person_id from people)
    ) identifiers where identifiers.normalized_value is not null
  ), shared as (
    select scope.person_id,scope.person_id as other_id from scope
    union
    select mine.person_id,theirs.person_id from ident mine join scope on scope.person_id=mine.person_id
    join ident theirs on theirs.kind=mine.kind and theirs.normalized_value=mine.normalized_value
  )
  select scope.person_id,case
    when exists(select 1 from history where exists(select 1 from shared where shared.person_id=scope.person_id and shared.other_id=history.person_id)
      or exists(select 1 from app.outreach_contact_identity_keys frozen join ident on ident.person_id=scope.person_id and ident.kind=frozen.kind and ident.normalized_value=frozen.normalized_value
        where frozen.contact_history_id=history.id)) then 'prior_role_contact'
    when exists(select 1 from reservation where reservation.live and (exists(select 1 from shared where shared.person_id=scope.person_id and shared.other_id=reservation.person_id)
      or exists(select 1 from ident where ident.person_id=scope.person_id and ident.kind=reservation.subject_kind and ident.normalized_value=reservation.subject_key))) then 'concurrent_outreach'
    when exists(select 1 from reservation where exists(select 1 from shared where shared.person_id=scope.person_id and shared.other_id=reservation.person_id)
      or exists(select 1 from ident where ident.person_id=scope.person_id and ident.kind=reservation.subject_kind and ident.normalized_value=reservation.subject_key)) then 'outcome_uncertain'
    when exists(select 1 from enrollment where enrollment.live and (exists(select 1 from shared where shared.person_id=scope.person_id and shared.other_id=enrollment.person_id)
      or exists(select 1 from ident where ident.person_id=scope.person_id and ident.kind='linkedin_url' and ident.normalized_value=enrollment.profile_key))) then 'concurrent_outreach'
    when exists(select 1 from enrollment where enrollment.unproven and (exists(select 1 from shared where shared.person_id=scope.person_id and shared.other_id=enrollment.person_id)
      or exists(select 1 from ident where ident.person_id=scope.person_id and ident.kind='linkedin_url' and ident.normalized_value=enrollment.profile_key))) then 'outcome_uncertain'
    when exists(select 1 from message join shared on shared.person_id=scope.person_id and shared.other_id=message.person_id) then 'outcome_uncertain'
  end
  from scope;
$function$;
comment on function private.outreach_conflict_reasons(uuid,uuid,uuid[]) is 'Set form of outreach_conflict_reason for many people of one Company and Role: the same codes in the same branch order, computed in one pass over the Company''s history, reservations, enrollments and messages instead of one pass per person.';

-- The per-person form re-tested identity against every row of the Company,
-- so admitting a Role's candidates one by one was quadratic in its
-- enrollments. It now reads the set form for one person, keeping its
-- signature, grants and codes for email and LinkedIn admission alike.
create or replace function private.outreach_conflict_reason(p_company_id uuid,p_person_id uuid,p_role_id uuid)
returns text language sql stable security definer set search_path='' as $function$
  select conflict.reason from private.outreach_conflict_reasons(p_company_id,p_role_id,array[p_person_id]) conflict;
$function$;
comment on function private.outreach_conflict_reason(uuid,uuid,uuid) is 'Shared email and LinkedIn admission policy for one person, read from outreach_conflict_reasons. Confirmed prior-role contact persists forever in V1; ambiguous historical provider effects remain held.';

create function private.linkedin_delivery_scope_holds(p_participation_ids uuid[],p_cheap_only boolean) returns text
language plpgsql stable security definer set search_path='' as $function$
declare ids uuid[];
begin
  select pg_catalog.array_agg(distinct id) into ids from pg_catalog.unnest(p_participation_ids) id where id is not null;
  if ids is null then return null; end if;
  -- Cheap checks over the whole scope first, then the costlier ones.
  if (select pg_catalog.count(*) from app.linkedin_stage_participations participant where participant.id=any(ids))<>pg_catalog.cardinality(ids)
    or exists(select 1 from app.linkedin_stage_participations participant left join app.sequence_enrollments enrollment on enrollment.id=participant.enrollment_id
      where participant.id=any(ids) and (enrollment.id is null or enrollment.status not in ('pending','active')
        or exists(select 1 from app.linkedin_control_executions execution where execution.operation='stop_lead' and (execution.participation_id=participant.id or execution.sequence_enrollment_id=participant.enrollment_id))
        or exists(select 1 from app.linkedin_control_intents intent where intent.kind in ('stop','local_stop') and (intent.participation_id=participant.id or intent.sequence_enrollment_id=participant.enrollment_id))
        or exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=participant.enrollment_id and action.state='held')))
  then return 'enrollment_stopped'; end if;
  if exists(select 1 from app.linkedin_stage_participations participant join app.sequence_enrollments enrollment on enrollment.id=participant.enrollment_id
    join app.candidacies candidacy on candidacy.id=enrollment.candidacy_id where participant.id=any(ids) and candidacy.current_pipeline_state='replied')
    or exists(select 1 from app.linkedin_stage_participations participant where participant.id=any(ids) and private.linkedin_inbound_is_unsettled(participant.enrollment_id))
  then return 'inbound_received'; end if;
  if p_cheap_only then return null; end if;
  if exists(select 1 from app.linkedin_stage_participations participant join app.sequence_enrollments enrollment on enrollment.id=participant.enrollment_id
    where participant.id=any(ids) and private.find_person_suppression(participant.company_id,enrollment.person_id) is not null)
    or exists(select 1 from app.linkedin_stage_participations participant
      join app.company_suppression_identifiers identifier on identifier.company_id=participant.company_id and identifier.kind='linkedin_url'
        and identifier.normalized_value=private.normalize_linkedin_url(participant.profile_url)
      join app.company_suppressions suppression on suppression.id=identifier.suppression_id and suppression.is_active and suppression.company_id=participant.company_id
      where participant.id=any(ids))
  then return 'person_suppressed'; end if;
  if exists(select 1 from (select participant.company_id,participant.role_id,pg_catalog.array_agg(enrollment.person_id) as person_ids
      from app.linkedin_stage_participations participant join app.sequence_enrollments enrollment on enrollment.id=participant.enrollment_id
      where participant.id=any(ids) group by participant.company_id,participant.role_id) scoped
    cross join lateral private.outreach_conflict_reasons(scoped.company_id,scoped.role_id,scoped.person_ids) conflict where conflict.reason is not null)
  then return 'contact_policy'; end if;
  if exists(select 1 from app.linkedin_stage_participations participant join app.linkedin_stage_participations other
      on other.company_id=participant.company_id and other.role_id<>participant.role_id
        and private.normalize_linkedin_url(other.profile_url)=private.normalize_linkedin_url(participant.profile_url)
    join app.linkedin_delivery_effect_members member on member.participation_id=other.id
    join app.linkedin_delivery_effect_subjects other_subject on other_subject.id=member.subject_id and other_subject.possible_dispatch_at is not null
    where participant.id=any(ids))
  then return 'possible_dispatch_elsewhere'; end if;
  return null;
end
$function$;
comment on function private.linkedin_delivery_scope_holds(uuid[],boolean) is 'The per-recipient fence over a set of leads in one pass per check, returning the first failing code: enrollment_stopped (closed enrollment, Stop or held action), inbound_received, then, unless only the cheap checks are asked for, person_suppressed (person or LinkedIn URL), contact_policy (set form of outreach_conflict_reason) and possible_dispatch_elsewhere. Every lead passes every check before a Start; an import runs it for its one lead.';

create function private.linkedin_delivery_recipient_refusal(p_participation_id uuid) returns text
language sql stable security definer set search_path='' as $function$
  select private.linkedin_delivery_scope_holds(array[p_participation_id],false);
$function$;
comment on function private.linkedin_delivery_recipient_refusal(uuid) is 'The per-recipient fence for one lead; see linkedin_delivery_scope_holds.';

create function private.linkedin_delivery_recipients_held(p_participation_ids uuid[]) returns boolean
language sql stable security definer set search_path='' as $function$
  select private.linkedin_delivery_scope_holds(p_participation_ids,false) is not null;
$function$;
comment on function private.linkedin_delivery_recipients_held(uuid[]) is 'Whether any lead fails the full per-recipient fence an import applies to its own lead. A Start contacts every lead in the provider campaign, so one such lead holds the Start.';

create function private.linkedin_delivery_recipients_stopped(p_participation_ids uuid[]) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.linkedin_stage_participations participant where participant.id=any(p_participation_ids) and (
    exists(select 1 from app.linkedin_control_executions execution where execution.operation='stop_lead' and (execution.participation_id=participant.id or execution.sequence_enrollment_id=participant.enrollment_id))
    or exists(select 1 from app.linkedin_control_intents intent where intent.kind in ('stop','local_stop') and (intent.participation_id=participant.id or intent.sequence_enrollment_id=participant.enrollment_id))
    or exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=participant.enrollment_id and action.state='held')
    or private.linkedin_inbound_is_unsettled(participant.enrollment_id)));
$function$;
comment on function private.linkedin_delivery_recipients_stopped(uuid[]) is 'Cheap subset of the recipient fence (Stop, held action, unsettled inbound) the claim evaluates for every stage each run to decide whether it still takes imports. The Start itself always runs the full fence and records its reason on the stage.';

create function private.linkedin_import_is_reofferable(p_participation_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  -- An import subject that carries possible dispatch is offered again only
  -- when every earlier dispatch was refused and each one that was ever marked
  -- last recorded a definite provider non-application.
  select not exists(select 1 from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id
    where member.participation_id=p_participation_id and subject.operation='import' and (subject.unknown_at is not null or subject.acknowledged_at is not null
      or exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.active_subject_id=subject.id)
      or exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.subject_id=subject.id and dispatch.possible_dispatch_at is not null
        and dispatch.last_result is distinct from 'not_dispatched' and dispatch.last_result is distinct from 'rate_limited' and dispatch.last_result is distinct from 'retryable')
      or (subject.possible_dispatch_at is not null and not exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.subject_id=subject.id))));
$function$;
create function private.linkedin_stage_start_in_flight(p_stage_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.stage_id=p_stage_id and dispatch.operation='start'
    and (dispatch.state in ('queued','claimed','dispatching','unknown') or (dispatch.state='operator_required' and dispatch.possible_dispatch_at is not null)));
$function$;
comment on function private.linkedin_stage_start_in_flight(uuid) is 'A Start dispatch for the stage is unsettled: queued, claimed, possibly sent, unknown, or awaiting an operator after it may have been sent. A Start settled operator_required before its mark sent nothing and is not in flight. No import enters a stage while its Start is in flight.';

create function private.linkedin_stage_import_count(p_stage_id uuid) returns integer
language sql stable security definer set search_path='' as $function$
  select pg_catalog.count(*)::integer from app.linkedin_delivery_effect_subjects subject
  where subject.stage_id=p_stage_id and subject.operation='import' and (subject.possible_dispatch_at is not null
    or exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.subject_id=subject.id and dispatch.state in ('queued','claimed','dispatching')));
$function$;
comment on function private.linkedin_stage_import_count(uuid) is 'Imports that are, or may become, Start scope: possibly dispatched, or with a queued or claimed dispatch. Kept under the 1,000-member subject cap per import.';

create function private.linkedin_stage_takes_imports(p_stage_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select not private.linkedin_stage_start_in_flight(p_stage_id)
    and (exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.stage_id=p_stage_id and dispatch.operation='start' and dispatch.state in ('acknowledged','observed'))
      or (coalesce((select stage.delivery_start_blocked_reason is null from app.linkedin_campaign_stages stage where stage.id=p_stage_id),false)
        and not private.linkedin_delivery_recipients_stopped(private.linkedin_start_scope(p_stage_id))
        and private.linkedin_stage_import_count(p_stage_id)<1000));
$function$;
comment on function private.linkedin_stage_takes_imports(uuid) is 'Whether the stage may receive another import. Once its Start is acknowledged, yes. Before that: never while a Start is in flight, while the Start is held or refused (a recorded reason, or a held lead possibly in the campaign), or once the Start scope reaches the 1,000-member subject cap. Fails closed; an imported lead whose Stop is not certified keeps the stage held.';

comment on function private.linkedin_import_is_reofferable(uuid) is 'Whether a new import dispatch may be written for this participation. Shared by the claim''s candidate scans and the dispatch writer, so a head that can never be dispatched never occupies a scan window.';

do $start_subject_scope$
declare definition_value text; scope_anchor text:=$anchor$    where subject.stage_id=p_stage_id and subject.operation='import';$anchor$;
  lookup_anchor text:=$anchor$  select * into subject_row from app.linkedin_delivery_effect_subjects where stage_id=p_stage_id and operation=p_operation and (scope_fingerprint=scope_fingerprint_value or p_operation='start') for update;$anchor$;
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,scope_anchor,'')))/pg_catalog.length(scope_anchor)<>1
    or (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,lookup_anchor,'')))/pg_catalog.length(lookup_anchor)<>1
  then raise exception 'LinkedIn Start scope anchor changed'; end if;
  definition_value:=pg_catalog.replace(definition_value,scope_anchor,$new$    where subject.stage_id=p_stage_id and subject.operation='import' and subject.possible_dispatch_at is not null;$new$);
  definition_value:=pg_catalog.replace(definition_value,lookup_anchor,$new$  -- A Start scope is frozen once it may have been dispatched; until then the
  -- current scope supersedes it, unless a live Start dispatch still holds it.
  select * into subject_row from app.linkedin_delivery_effect_subjects where stage_id=p_stage_id and operation=p_operation
    and (scope_fingerprint=scope_fingerprint_value or (p_operation='start' and possible_dispatch_at is not null))
    order by (possible_dispatch_at is not null) desc limit 1 for update;
  if not found and p_operation='start' and exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.stage_id=p_stage_id and dispatch.operation='start' and dispatch.state<>'refused'
    and not (dispatch.state='operator_required' and dispatch.possible_dispatch_at is null)) then
    return '{"outcome":"conflict"}'::jsonb;
  end if;$new$);
  execute definition_value;
end
$start_subject_scope$;
comment on function private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid) is 'Freeze one import target, or the Start scope of every recipient whose import may have reached the provider campaign. An import scope never changes; a Start scope is frozen once it may have been dispatched, and before that the current scope supersedes it. Neither registration nor replay authorizes HTTP or continuation.';

create table app.linkedin_delivery_observations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  participation_id uuid not null,
  stage_id uuid not null,
  dispatch_id uuid not null,
  claim_token uuid,
  claim_generation bigint not null default 0,
  lease_expires_at timestamptz,
  next_observe_at timestamptz not null default pg_catalog.transaction_timestamp(),
  attempts integer not null default 0,
  last_result text,
  last_settled_at timestamptz,
  completed_at timestamptz,
  completion_reason text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_delivery_observations_pkey primary key(id),
  constraint linkedin_delivery_observations_participation_key unique(participation_id),
  constraint linkedin_delivery_observations_dispatch_key unique(dispatch_id),
  constraint linkedin_delivery_observations_participation_fkey foreign key(participation_id) references app.linkedin_stage_participations(id) on delete restrict,
  constraint linkedin_delivery_observations_stage_fkey foreign key(stage_id) references app.linkedin_campaign_stages(id) on delete restrict,
  constraint linkedin_delivery_observations_dispatch_fkey foreign key(dispatch_id) references app.linkedin_delivery_dispatches(id) on delete restrict,
  constraint linkedin_delivery_observations_claim_check check((claim_token is null)=(lease_expires_at is null) and claim_generation>=0 and attempts>=0
    and (completed_at is null or claim_token is null)),
  constraint linkedin_delivery_observations_result_check check(last_result is null or last_result in ('observed','not_visible','read_unavailable','scope_mismatch')),
  constraint linkedin_delivery_observations_completion_check check((completed_at is null)=(completion_reason is null)
    and (completion_reason is null or completion_reason in ('accepted','message_sent','enrollment_closed','window_elapsed','scope_mismatch')))
);
comment on table app.linkedin_delivery_observations is 'Bounded readback work for one acknowledged import. Each settlement uses the database clock; provider activity clocks are never sent or acceptance times. Missing from a provider page is never absence.';
create index linkedin_delivery_observations_due_idx on app.linkedin_delivery_observations(next_observe_at,id) where completed_at is null;
create index linkedin_delivery_observations_stage_idx on app.linkedin_delivery_observations(stage_id);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_delivery_dispatches','linkedin_delivery_observations'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',table_name);
  end loop;
end
$tables$;

create function private.guard_linkedin_delivery_dispatch() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='LinkedIn delivery dispatches are retained'; end if;
  if (new.id,new.operation,new.effect_kind,new.stage_id,new.subject_id,new.company_id,new.role_id,new.physical_sender_id,new.sender_account_id,new.provider_connection_id,
      new.provider_workspace_id,new.provider_campaign_id,new.participation_id,new.enrollment_id,new.action_id,new.queued_at,new.created_at)
    is distinct from (old.id,old.operation,old.effect_kind,old.stage_id,old.subject_id,old.company_id,old.role_id,old.physical_sender_id,old.sender_account_id,old.provider_connection_id,
      old.provider_workspace_id,old.provider_campaign_id,old.participation_id,old.enrollment_id,old.action_id,old.queued_at,old.created_at)
    or (old.possible_dispatch_at is not null and new.possible_dispatch_at is distinct from old.possible_dispatch_at)
    or (old.acknowledged_at is not null and new.acknowledged_at is distinct from old.acknowledged_at)
    or new.claim_generation<old.claim_generation or new.attempts<old.attempts or new.definite_rejections<old.definite_rejections
    or (old.state in ('observed','unknown','refused','operator_required') and new.state is distinct from old.state)
  then raise exception using errcode='55000',message='LinkedIn delivery dispatch identity and evidence are immutable'; end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_delivery_dispatch() is 'Target, queue position, possible-dispatch and acknowledgement evidence are write-once; counters never decrease; observed, unknown, refused and operator-required dispatches never reopen.';
create trigger linkedin_delivery_dispatches_guard before update or delete on app.linkedin_delivery_dispatches for each row execute function private.guard_linkedin_delivery_dispatch();

create function private.guard_linkedin_delivery_observation() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' or (new.id,new.participation_id,new.stage_id,new.dispatch_id,new.created_at) is distinct from (old.id,old.participation_id,old.stage_id,old.dispatch_id,old.created_at)
    or new.claim_generation<old.claim_generation or (old.completed_at is not null and (new.completed_at,new.completion_reason) is distinct from (old.completed_at,old.completion_reason))
  then raise exception using errcode='55000',message='LinkedIn delivery observation identity is immutable'; end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_delivery_observation() is 'Observation target is fixed and a completed observation never reopens.';
create trigger linkedin_delivery_observations_guard before update or delete on app.linkedin_delivery_observations for each row execute function private.guard_linkedin_delivery_observation();

create function private.linkedin_delivery_now_iso() returns text
language sql volatile security definer set search_path='' as $function$
  select pg_catalog.to_jsonb(pg_catalog.clock_timestamp())#>>'{}';
$function$;
comment on function private.linkedin_delivery_now_iso() is 'Database clock as the ISO text the delivery ledger evidence door accepts.';

create function private.linkedin_delivery_subject_evidence(p_subject_id uuid,p_evidence jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare result_value jsonb; revision_value bigint; attempt integer:=0;
begin
  -- The evidence door locks the subject itself; a revision that moved while it
  -- waited is read again rather than lost.
  loop
    attempt:=attempt+1;
    select revision into revision_value from app.linkedin_delivery_effect_subjects where id=p_subject_id;
    result_value:=private.record_linkedin_delivery_effect_evidence(p_subject_id,revision_value,p_evidence);
    exit when result_value->>'outcome'<>'stale' or attempt>=3;
  end loop;
  if result_value->>'outcome' not in ('recorded','replayed','conflict') then
    raise exception using errcode='23514',message='LinkedIn delivery ledger evidence was not recorded';
  end if;
  return result_value;
end
$function$;
comment on function private.linkedin_delivery_subject_evidence(uuid,jsonb) is 'Record restrictive ledger evidence at the subject''s current revision inside a door that already holds the dispatch. A refusal aborts the transaction rather than losing evidence.';

create function private.linkedin_provider_gate_retry_at(p_provider_connection_id uuid,p_workspace_id text,p_include_spacing boolean) returns timestamptz
language sql stable security definer set search_path='' as $function$
  select case when gate.cooldown_until>pg_catalog.clock_timestamp() then gate.cooldown_until
    when p_include_spacing and gate.next_allowed_at>pg_catalog.clock_timestamp() then gate.next_allowed_at end
  from app.linkedin_provider_gates gate where gate.provider_connection_id=p_provider_connection_id and gate.provider_workspace_id=p_workspace_id;
$function$;
comment on function private.linkedin_provider_gate_retry_at(uuid,text,boolean) is 'When the workspace gate next opens, or null when it is open now.';

create function private.linkedin_action_budget_available(p_physical_sender_id uuid,p_action_kind text) returns boolean
language plpgsql stable security definer set search_path='' as $function$
declare policy_row app.linkedin_delivery_policy%rowtype:=private.linkedin_delivery_policy_row(); day_value date:=private.linkedin_budget_day(pg_catalog.clock_timestamp());
  today integer; weekly integer; cap_value integer; reserve_value integer;
begin
  select coalesce(pg_catalog.sum(budget.consumed-budget.refunded) filter (where budget.budget_day=day_value),0)::integer,coalesce(pg_catalog.sum(budget.consumed-budget.refunded),0)::integer into today,weekly
  from app.linkedin_sender_action_budgets budget where budget.physical_sender_id=p_physical_sender_id and budget.action_kind=p_action_kind and budget.budget_day between day_value-6 and day_value;
  -- An open day keeps the cap and reserve copied when it opened, exactly as
  -- the reservation reads them; policy applies only to a day not yet opened.
  select budget.cap,budget.manual_reserve into cap_value,reserve_value from app.linkedin_sender_action_budgets budget
  where budget.physical_sender_id=p_physical_sender_id and budget.action_kind=p_action_kind and budget.budget_day=day_value;
  cap_value:=coalesce(cap_value,case when p_action_kind='invite' then policy_row.invite_daily_cap else policy_row.message_daily_cap end);
  reserve_value:=coalesce(reserve_value,case when p_action_kind='invite' then 0 else policy_row.manual_reply_reserve end);
  return case when p_action_kind='invite' then today<cap_value and weekly<policy_row.invite_weekly_cap else today<cap_value-reserve_value end;
end
$function$;
comment on function private.linkedin_action_budget_available(uuid,text) is 'Whether one more automated invite or message fits the sender''s budget now, by the same cap and reserve the reservation uses (the open day''s stored values, else policy). Read under the sender authority lock just before reserving.';

create function private.linkedin_delivery_scope_refusal(p_stage_id uuid,p_participation_id uuid,p_effect_kind text) returns text
language plpgsql stable security definer set search_path='' as $function$
declare
  stage_row app.linkedin_campaign_stages%rowtype;
  enrollment_row app.sequence_enrollments%rowtype;
  participant_row app.linkedin_stage_participations%rowtype;
  refusal text;
begin
  select * into stage_row from app.linkedin_campaign_stages where id=p_stage_id;
  if stage_row.id is null then return 'stage_not_prepared'; end if;
  refusal:=private.linkedin_delivery_authority_refusal(stage_row.physical_sender_id,stage_row.company_id,stage_row.role_id,p_effect_kind,null);
  if refusal is not null then return refusal; end if;
  if not exists(select 1 from app.linkedin_role_activations activation where activation.role_id=stage_row.role_id and activation.enabled) then return 'activation_disabled'; end if;
  if exists(select 1 from app.linkedin_control_executions execution where execution.operation='pause_campaign' and execution.stage_id=stage_row.id and execution.closed_by_resume_id is null)
    or not exists(select 1 from app.roles role join app.campaigns campaign on campaign.id=stage_row.campaign_id where role.id=stage_row.role_id and role.status='active' and campaign.status not in ('paused','archived'))
  then return 'role_paused'; end if;
  -- Resume makes no provider call: a campaign paused at HeyReach stays paused
  -- until a proven restart exists, and imports into it would never run. A
  -- pause that never possibly reached HeyReach (a draft has nothing to pause)
  -- left nothing paused there.
  if exists(select 1 from app.linkedin_control_executions execution where execution.operation='pause_campaign' and execution.stage_id=stage_row.id and execution.closed_by_resume_id is not null
    and execution.possible_dispatch_at is not null)
  then return 'provider_campaign_paused'; end if;
  if exists(select 1 from app.linkedin_sender_incidents incident where incident.sender_account_id=stage_row.sender_account_id and incident.resolved_at is null) then return 'sender_incident_open'; end if;
  if not private.linkedin_campaign_stage_is_usable(stage_row.id) then return 'sender_unhealthy'; end if;
  if stage_row.status<>'prepared' or stage_row.provider_campaign_id is null then return 'stage_not_prepared'; end if;
  if p_participation_id is not null then
    select * into participant_row from app.linkedin_stage_participations where id=p_participation_id and stage_id=stage_row.id;
    if participant_row.id is null or not exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=participant_row.enrollment_id and action.state='ready'
      and action.kind=case when p_effect_kind='invite_import' then 'request' else 'message' end) then return 'enrollment_stopped'; end if;
    return private.linkedin_delivery_recipient_refusal(participant_row.id);
  end if;
  return null;
end
$function$;
comment on function private.linkedin_delivery_scope_refusal(uuid,uuid,text) is 'The first reason one stage (and, for an import, one participation) may not receive a positive effect now, as a closed code: authority, activation, pause, a provider campaign left paused by Resume, incident, sender health, preparation, then Stop, inbound, suppression, contact policy and possible dispatch on another Role. Shared by the claim (which skips refused heads without reserving) and the mark. Never checks the credential, window, budget or gate.';

create function private.linkedin_delivery_dispatch_refusal(p_dispatch app.linkedin_delivery_dispatches) returns text
language plpgsql stable security definer set search_path='' as $function$
declare subject_row app.linkedin_delivery_effect_subjects%rowtype; refusal text;
begin
  refusal:=private.linkedin_delivery_scope_refusal(p_dispatch.stage_id,p_dispatch.participation_id,p_dispatch.effect_kind);
  if refusal is not null then return refusal; end if;
  if p_dispatch.action_id is not null and not exists(select 1 from app.linkedin_enrollment_actions action where action.id=p_dispatch.action_id and action.state='ready') then return 'enrollment_stopped'; end if;
  if (select stage.provider_campaign_id from app.linkedin_campaign_stages stage where stage.id=p_dispatch.stage_id) is distinct from p_dispatch.provider_campaign_id then return 'stage_not_prepared'; end if;
  select * into subject_row from app.linkedin_delivery_effect_subjects where id=p_dispatch.subject_id;
  if not exists(select 1 from app.linkedin_role_activations activation where activation.role_id=p_dispatch.role_id and activation.enabled) then return 'activation_disabled'; end if;
  -- Enabled again under a newer generation (pause then Resume): the subject
  -- belongs to the superseded activation and can never become current.
  if not exists(select 1 from app.linkedin_role_activations activation where activation.role_id=p_dispatch.role_id and activation.generation=subject_row.activation_generation) then return 'activation_superseded'; end if;
  -- A Start contacts every lead in the provider campaign, so its frozen scope
  -- must still be every lead whose import may be there.
  if p_dispatch.operation='start' and (select pg_catalog.array_agg(member.participation_id order by member.participation_id) from app.linkedin_delivery_effect_members member
    where member.subject_id=subject_row.id) is distinct from private.linkedin_start_scope(p_dispatch.stage_id) then return 'subject_unresolved'; end if;
  if p_dispatch.operation='start' and private.linkedin_delivery_recipients_held(private.linkedin_start_scope(p_dispatch.stage_id)) then return 'recipient_held'; end if;
  if p_dispatch.operation='import' and private.linkedin_stage_start_in_flight(p_dispatch.stage_id) then return 'subject_unresolved'; end if;
  if subject_row.unknown_at is not null or subject_row.acknowledged_at is not null or not private.linkedin_positive_effect_is_current(subject_row.id) then return 'subject_unresolved'; end if;
  return null;
end
$function$;
comment on function private.linkedin_delivery_dispatch_refusal(app.linkedin_delivery_dispatches) is 'The scope refusal for a dispatch plus its frozen action, campaign, activation generation and subject, a Start whose frozen scope is no longer every possibly imported lead or holds one, an import into a stage whose Start is in flight, ending with the shared positive-effect fence. Null only when every fence passes. Never checks the credential, window, budget or gate.';

create function private.ensure_linkedin_dispatch_reservation(p_dispatch app.linkedin_delivery_dispatches) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare admission_row app.linkedin_action_admissions%rowtype; kind_value text:=case when p_dispatch.effect_kind='invite_import' then 'invite' else 'message' end;
begin
  if p_dispatch.operation<>'import' then return '{"outcome":"reserved"}'::jsonb; end if;
  select admission.* into admission_row from app.linkedin_action_admissions admission
  where admission.dispatch_id=p_dispatch.id and not exists(select 1 from app.linkedin_action_refunds refund where refund.admission_id=admission.id)
  order by admission.reservation_number desc limit 1;
  if admission_row.id is not null and admission_row.budget_day=private.linkedin_budget_day(pg_catalog.clock_timestamp()) then
    return pg_catalog.jsonb_build_object('outcome','reserved','admissionId',admission_row.id);
  end if;
  -- A reservation from an earlier budget day never spends on top of today's cap.
  if admission_row.id is not null then perform private.refund_linkedin_action_reservation(p_dispatch.id,'carried_over'); end if;
  if not private.linkedin_action_budget_available(p_dispatch.physical_sender_id,kind_value) then
    return pg_catalog.jsonb_build_object('outcome','exhausted','retryAt',private.linkedin_next_budget_day_start(pg_catalog.clock_timestamp()));
  end if;
  return private.reserve_linkedin_action_budget(p_dispatch.physical_sender_id,kind_value,'automated',p_dispatch.id,null);
end
$function$;
comment on function private.ensure_linkedin_dispatch_reservation(app.linkedin_delivery_dispatches) is 'Hold exactly one live reservation on the current Toronto budget day for an import dispatch: keep today''s, refund one carried over from an earlier day and reserve again, or report exhaustion with the next budget day. Caller holds the sender authority lock and the dispatch.';

create function private.linkedin_delivery_claim_json(p_dispatch_id uuid) returns jsonb
language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object('dispatchId',dispatch.id,'claimToken',dispatch.claim_token,'claimGeneration',dispatch.claim_generation,
    'operation',dispatch.operation,'stage',stage.stage,'stageId',stage.id,'subjectId',dispatch.subject_id,'companyId',dispatch.company_id,'roleId',dispatch.role_id,
    'physicalSenderId',dispatch.physical_sender_id,'workspaceId',dispatch.provider_workspace_id,'providerConnectionId',dispatch.provider_connection_id,
    'providerAccountId',coalesce(participant.provider_account_id,account.provider_account_id),'providerCampaignId',dispatch.provider_campaign_id,
    'enrollmentId',dispatch.enrollment_id,'profileUrl',participant.profile_url,
    'firstName',case when dispatch.operation='import' then (enrollment.linkedin_rendering_json->'inputs')->>'{first_name}' end,
    'lastName',case when dispatch.operation='import' then (select nullif(pg_catalog.btrim(person.last_name),'') from app.people person where person.id=enrollment.person_id) end,
    'participationIds',coalesce((select pg_catalog.jsonb_agg(member.participation_id order by member.participation_id) from app.linkedin_delivery_effect_members member
      where member.subject_id=dispatch.subject_id and dispatch.operation='start'),'[]'::jsonb),
    'specification',pg_catalog.jsonb_build_object('stage',stage.stage,'campaignName','pv-li-'||stage.stage||'-'||stage.id::text,'providerListId',stage.provider_list_id,
      'externalReference',stage.id::text,'connectionNote',version.connection_note,'recruitingMessage',version.recruiting_message,
      'senderFirstName',stage.fixed_inputs_json->'{sender_first_name}','senderTitle',stage.fixed_inputs_json->'{sender_title}',
      'roleTitle',stage.fixed_inputs_json->'{role_title}','companyName',stage.fixed_inputs_json->'{company_name}'))
  from app.linkedin_delivery_dispatches dispatch
  join app.linkedin_campaign_stages stage on stage.id=dispatch.stage_id
  join app.linkedin_sequence_versions version on version.id=stage.version_id
  join app.linkedin_sender_accounts account on account.id=dispatch.sender_account_id
  left join app.linkedin_stage_participations participant on participant.id=dispatch.participation_id
  left join app.sequence_enrollments enrollment on enrollment.id=dispatch.enrollment_id
  where dispatch.id=p_dispatch_id;
$function$;
comment on function private.linkedin_delivery_claim_json(uuid) is 'Protected private-step claim from the immutable original stage, version and participation. Profile URL, first name and the person''s current last name appear only for imports; a missing frozen first name or a blank last name (HeyReach skips a lead without one) stays null so the worker refuses an unbuildable specification before the mark.';

create function private.release_lapsed_linkedin_delivery_dispatches(p_dispatch_ids uuid[]) returns integer
language plpgsql volatile security definer set search_path='' as $function$
declare dispatch_row app.linkedin_delivery_dispatches%rowtype; candidate_id uuid; changed integer:=0;
begin
  -- The claim already holds every Role fence these dispatches need, taken in
  -- Role id order with the Roles it serves.
  foreach candidate_id in array coalesce(p_dispatch_ids,'{}'::uuid[]) loop
    select * into dispatch_row from app.linkedin_delivery_dispatches dispatch where dispatch.id=candidate_id and dispatch.claim_token is not null
      and dispatch.lease_expires_at<=pg_catalog.clock_timestamp() for update skip locked;
    continue when dispatch_row.id is null;
    if dispatch_row.state='claimed' then
      update app.linkedin_delivery_dispatches set state='queued',claim_token=null,lease_expires_at=null,updated_at=pg_catalog.clock_timestamp() where id=dispatch_row.id;
    elsif dispatch_row.state='dispatching' then
      -- The request may have reached HeyReach. It is never sent again.
      perform private.linkedin_delivery_subject_evidence(dispatch_row.subject_id,pg_catalog.jsonb_build_object('kind','unknown','observedAt',private.linkedin_delivery_now_iso(),'reasonCode','mutation_unresolved'));
      if dispatch_row.action_id is not null then
        update app.linkedin_enrollment_actions set state='unknown' where id=dispatch_row.action_id and state='ready';
      end if;
      update app.linkedin_delivery_dispatches set state='unknown',unknown_reason='lease_lapsed',last_result='unknown',claim_token=null,lease_expires_at=null,updated_at=pg_catalog.clock_timestamp() where id=dispatch_row.id;
      if dispatch_row.operation='start' then perform private.note_linkedin_start_blocked(dispatch_row.stage_id,'start_unknown'); end if;
    else
      update app.linkedin_delivery_dispatches set claim_token=null,lease_expires_at=null,updated_at=pg_catalog.clock_timestamp() where id=dispatch_row.id;
    end if;
    changed:=changed+1;
    dispatch_row:=null;
  end loop;
  return changed;
end
$function$;
comment on function private.release_lapsed_linkedin_delivery_dispatches(uuid[]) is 'Settle the given dispatches whose lease lapsed; the caller holds their Role fences. A lapsed claim before the mark returns to the queue (its reservation stays spent); a lapsed mark becomes unknown with sticky ledger uncertainty and is never retried; a lapsed acknowledged claim only drops its lease.';

create function private.create_linkedin_import_dispatch(p_participation_id uuid,p_action_id uuid,p_effect_kind text,p_claim_token uuid,p_lease_seconds integer,p_correlation_id uuid) returns uuid
language plpgsql volatile security definer set search_path='' as $function$
declare
  participant_row app.linkedin_stage_participations%rowtype;
  stage_row app.linkedin_campaign_stages%rowtype;
  subject_row app.linkedin_delivery_effect_subjects%rowtype;
  result_value jsonb;
  created_id uuid:=pg_catalog.gen_random_uuid();
  now_value timestamptz;
begin
  select * into participant_row from app.linkedin_stage_participations where id=p_participation_id;
  select * into stage_row from app.linkedin_campaign_stages where id=participant_row.stage_id;
  result_value:=private.ensure_linkedin_delivery_effect_subject('import',stage_row.id,array[participant_row.id],p_correlation_id);
  if result_value->>'outcome' not in ('created','replayed') then return null; end if;
  select * into subject_row from app.linkedin_delivery_effect_subjects where id=(result_value#>>'{subject,subjectId}')::uuid;
  if not private.linkedin_import_is_reofferable(participant_row.id) then return null; end if;
  now_value:=pg_catalog.clock_timestamp();
  insert into app.linkedin_delivery_dispatches(id,operation,effect_kind,stage_id,subject_id,company_id,role_id,physical_sender_id,sender_account_id,provider_connection_id,
    provider_workspace_id,provider_campaign_id,participation_id,enrollment_id,action_id,state,claim_token,claim_generation,lease_expires_at,queued_at,next_attempt_at)
  values(created_id,'import',p_effect_kind,stage_row.id,subject_row.id,stage_row.company_id,stage_row.role_id,stage_row.physical_sender_id,stage_row.sender_account_id,
    stage_row.provider_connection_id,stage_row.provider_workspace_id,stage_row.provider_campaign_id,participant_row.id,participant_row.enrollment_id,p_action_id,
    'claimed',p_claim_token,1,now_value+pg_catalog.make_interval(secs=>p_lease_seconds),now_value,now_value);
  result_value:=private.reserve_linkedin_action_budget(stage_row.physical_sender_id,case when p_effect_kind='invite_import' then 'invite' else 'message' end,'automated',created_id,null);
  if result_value->>'outcome'<>'reserved' then raise exception using errcode='23514',message='LinkedIn budget changed under the sender lock'; end if;
  return created_id;
end
$function$;
comment on function private.create_linkedin_import_dispatch(uuid,uuid,text,uuid,integer,uuid) is 'Register the import subject and write the claimed dispatch with its spent budget reservation. Null when the subject is not ready or already carries possible dispatch. Caller holds the sender authority lock and checked the budget.';

create function private.note_linkedin_start_blocked(p_stage_id uuid,p_reason text) returns void
language plpgsql volatile security definer set search_path='' as $function$
declare company_value uuid;
begin
  update app.linkedin_campaign_stages set delivery_start_blocked_reason=p_reason,
    delivery_start_blocked_at=case when p_reason is not null then pg_catalog.clock_timestamp() end,updated_at=pg_catalog.clock_timestamp()
  where id=p_stage_id and delivery_start_blocked_reason is distinct from p_reason returning company_id into company_value;
  if company_value is not null and p_reason is not null then
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.delivery_start_blocked','linkedin_campaign_stage',p_stage_id,'system',null,
      pg_catalog.jsonb_build_object('companyId',company_value,'reasonCode',p_reason),pg_catalog.transaction_timestamp());
  end if;
end
$function$;
comment on function private.note_linkedin_start_blocked(uuid,text) is 'Record, only when it changes, the content-free reason a stage''s Start is held (one audit event per new reason), or clear it when a Start dispatch is written. Caller holds the stage''s Role fence.';

create function private.linkedin_delivery_head_stopped(p_participation_id uuid,p_enrollment_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.linkedin_control_executions execution where execution.operation='stop_lead' and (execution.participation_id=p_participation_id or execution.sequence_enrollment_id=p_enrollment_id))
    or exists(select 1 from app.linkedin_control_intents intent where intent.kind in ('stop','local_stop') and (intent.participation_id=p_participation_id or intent.sequence_enrollment_id=p_enrollment_id));
$function$;
comment on function private.linkedin_delivery_head_stopped(uuid,uuid) is 'Cheap indexed Stop check the claim applies inside its candidate scans; the full scope refusal still runs before any dispatch is written.';

create function private.skip_linkedin_delivery_head(p_action_id uuid,p_code text) returns void
language plpgsql volatile security definer set search_path='' as $function$
begin
  -- Enrollment before its actions, the order Stop, suppression and capture use.
  perform 1 from app.sequence_enrollments enrollment join app.linkedin_enrollment_actions action on action.sequence_enrollment_id=enrollment.id
  where action.id=p_action_id for update of enrollment;
  update app.linkedin_enrollment_actions set delivery_skipped_until=pg_catalog.clock_timestamp()+interval '15 minutes',delivery_skip_code=p_code where id=p_action_id;
end
$function$;
comment on function private.skip_linkedin_delivery_head(uuid,text) is 'Pass over one refused head for fifteen minutes so it cannot occupy the claim''s bounded FIFO window on every run. Nothing is reserved or dispatched; the fences decide again when it lapses.';

create function private.claim_linkedin_delivery_slots(p_limit integer,p_claim_token uuid,p_lease_seconds integer,p_credential_sha256 text) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  now_value timestamptz;
  in_window boolean;
  correlation_value uuid:=pg_catalog.gen_random_uuid();
  claims_value jsonb:='[]'::jsonb;
  claimed integer:=0;
  sender_value uuid;
  companies_value uuid[];
  lapsed_ids uuid[];
  fenced_roles uuid[];
  dispatch_row app.linkedin_delivery_dispatches%rowtype;
  candidate record;
  skipped uuid[];
  scope_ids uuid[];
  roles_value uuid[];
  exhausted_roles uuid[];
  role_value uuid;
  progress boolean;
  served boolean;
  dispatch_id_value uuid;
  refusal text;
  result_value jsonb;
  stage_row app.linkedin_campaign_stages%rowtype;
  message_stages uuid[];
  invite_stages uuid[];
  halted_stages uuid[];
  started_stages uuid[];
  held_code text;
begin
  if p_limit is null or p_limit not between 1 and 5 or p_claim_token is null or p_lease_seconds is null or p_lease_seconds not between 30 and 300
    or p_credential_sha256 is null or p_credential_sha256 !~ '^[a-f0-9]{64}$' then
    return '{"outcome":"invalid_request"}'::jsonb;
  end if;
  now_value:=pg_catalog.clock_timestamp();
  in_window:=private.linkedin_next_window_slot(now_value)=now_value;
  select pg_catalog.array_agg(lapsed.id order by lapsed.lease_expires_at,lapsed.id) into lapsed_ids
  from (select dispatch.id,dispatch.lease_expires_at from app.linkedin_delivery_dispatches dispatch where dispatch.claim_token is not null and dispatch.lease_expires_at<=now_value
    order by dispatch.lease_expires_at,dispatch.id limit 50) lapsed;
  -- Every Role this run may touch is fenced up front, advisory locks then Role
  -- and campaign rows, all in Role id order: the claim serves several Roles in
  -- cursor order in one transaction, and reply capture, suppression and Stop
  -- lock Role rows before any enrollment. Only Roles with due work are
  -- fenced: a lapsed lease, or a prepared stage on a sender whose current
  -- grant for its Company is bound to this worker's key and that has a due
  -- requeued dispatch, a ready head or a Start to consider.
  select pg_catalog.array_agg(distinct fenced.role_id order by fenced.role_id) into fenced_roles from (
    select dispatch.role_id from app.linkedin_delivery_dispatches dispatch where dispatch.id=any(lapsed_ids)
    union all
    select dispatch.role_id from app.linkedin_delivery_dispatches dispatch
    join app.linkedin_delivery_authorizations grant_row on grant_row.physical_sender_id=dispatch.physical_sender_id and grant_row.company_id=dispatch.company_id
      and grant_row.valid_from<=now_value and grant_row.valid_until>now_value
      and not exists(select 1 from app.linkedin_delivery_authorization_revocations revocation where revocation.authorization_id=grant_row.id)
      and not exists(select 1 from app.linkedin_delivery_authorizations newer where newer.physical_sender_id=grant_row.physical_sender_id and newer.company_id=grant_row.company_id
        and (newer.generation,newer.authorized_at)>(grant_row.generation,grant_row.authorized_at))
    join app.linkedin_delivery_capability_evidence evidence on evidence.id=grant_row.capability_evidence_id and evidence.credential_sha256=p_credential_sha256
    where in_window and dispatch.state='queued' and dispatch.next_attempt_at<=now_value
    union all
    select stage.role_id from app.linkedin_campaign_stages stage
    join app.linkedin_delivery_authorizations grant_row on grant_row.physical_sender_id=stage.physical_sender_id and grant_row.company_id=stage.company_id
      and grant_row.valid_from<=now_value and grant_row.valid_until>now_value
      and not exists(select 1 from app.linkedin_delivery_authorization_revocations revocation where revocation.authorization_id=grant_row.id)
      and not exists(select 1 from app.linkedin_delivery_authorizations newer where newer.physical_sender_id=grant_row.physical_sender_id and newer.company_id=grant_row.company_id
        and (newer.generation,newer.authorized_at)>(grant_row.generation,grant_row.authorized_at))
    join app.linkedin_delivery_capability_evidence evidence on evidence.id=grant_row.capability_evidence_id and evidence.credential_sha256=p_credential_sha256
    where in_window and stage.status='prepared' and stage.provider_campaign_id is not null
      and (exists(select 1 from app.linkedin_stage_participations participant
          join app.linkedin_enrollment_actions action on action.sequence_enrollment_id=participant.enrollment_id and action.state='ready'
            and action.kind=case when stage.stage='invite' then 'request' else 'message' end
            and (stage.stage='invite' or action.eligible_at<=now_value) and (action.delivery_skipped_until is null or action.delivery_skipped_until<=now_value)
          where participant.stage_id=stage.id
            and not exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.participation_id=participant.id and dispatch.state<>'refused'))
        or (exists(select 1 from app.linkedin_delivery_effect_subjects subject join app.linkedin_delivery_effect_members member on member.subject_id=subject.id
            where subject.stage_id=stage.id and subject.operation='import' and subject.acknowledged_at is not null and coalesce(member.membership_observed_at,member.list_observed_at) is not null)
          and not exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.stage_id=stage.id and dispatch.operation='start' and dispatch.state<>'refused'
            and not (dispatch.state='operator_required' and dispatch.possible_dispatch_at is null))))) fenced;
  foreach role_value in array coalesce(fenced_roles,'{}'::uuid[]) loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||role_value::text,0));
  end loop;
  perform 1 from app.roles role where role.id=any(fenced_roles) order by role.id for update;
  perform 1 from app.campaigns campaign where campaign.role_id=any(fenced_roles) order by campaign.id for update;
  perform private.release_lapsed_linkedin_delivery_dispatches(lapsed_ids);
  if not in_window then return '{"outcome":"claimed","claims":[]}'::jsonb; end if;
  for sender_value in select distinct grant_row.physical_sender_id from app.linkedin_delivery_authorizations grant_row
    where grant_row.valid_from<=now_value and grant_row.valid_until>now_value
      and not exists(select 1 from app.linkedin_delivery_authorization_revocations revocation where revocation.authorization_id=grant_row.id)
    order by grant_row.physical_sender_id
  loop
    exit when claimed>=p_limit;
    -- Only Companies whose current (newest, unrevoked, unexpired) grant is
    -- bound to this worker's key: a rotated or wrong key lapses the grant and
    -- nothing is claimed, reserved or written for that Company.
    select pg_catalog.array_agg(distinct grant_row.company_id) into companies_value from app.linkedin_delivery_authorizations grant_row
    join app.linkedin_delivery_capability_evidence evidence on evidence.id=grant_row.capability_evidence_id and evidence.credential_sha256=p_credential_sha256
    where grant_row.physical_sender_id=sender_value and grant_row.valid_from<=now_value and grant_row.valid_until>now_value
      and not exists(select 1 from app.linkedin_delivery_authorization_revocations revocation where revocation.authorization_id=grant_row.id)
      and not exists(select 1 from app.linkedin_delivery_authorizations newer where newer.physical_sender_id=grant_row.physical_sender_id and newer.company_id=grant_row.company_id
        and (newer.generation,newer.authorized_at)>(grant_row.generation,grant_row.authorized_at));
    continue when companies_value is null;
    -- Another claimer or a revocation holds this sender: skip it this run.
    continue when not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authority:'||sender_value::text,0));
    skipped:='{}'::uuid[];
    halted_stages:='{}'::uuid[];
    -- Stage-level fences are decided once per stage, never per head. A stage
    -- takes no import while its Start is in flight or held.
    select pg_catalog.array_agg(stage.id) filter (where stage.stage='message'),pg_catalog.array_agg(stage.id) filter (where stage.stage='invite')
    into message_stages,invite_stages
    from app.linkedin_campaign_stages stage
    where stage.physical_sender_id=sender_value and stage.company_id=any(companies_value) and stage.role_id=any(fenced_roles)
      and stage.status='prepared' and stage.provider_campaign_id is not null
      and private.linkedin_provider_gate_retry_at(stage.provider_connection_id,stage.provider_workspace_id,false) is null
      and private.linkedin_delivery_scope_refusal(stage.id,null,stage.stage||'_import') is null
      and private.linkedin_stage_takes_imports(stage.id);
    select pg_catalog.array_agg(distinct dispatch.stage_id) into started_stages from app.linkedin_delivery_dispatches dispatch
    where dispatch.operation='start' and dispatch.state in ('acknowledged','observed')
      and dispatch.stage_id=any(coalesce(invite_stages,'{}'::uuid[])||coalesce(message_stages,'{}'::uuid[]));

    -- A requeued import into a stage that takes no import now sent nothing:
    -- its reservation goes back so the day's capacity is not held for it.
    for dispatch_row in select * from app.linkedin_delivery_dispatches dispatch
      where dispatch.physical_sender_id=sender_value and dispatch.state='queued' and dispatch.operation='import'
        and dispatch.company_id=any(companies_value) and dispatch.role_id=any(fenced_roles)
        and not (dispatch.stage_id=any(coalesce(invite_stages,'{}'::uuid[])||coalesce(message_stages,'{}'::uuid[])))
        and exists(select 1 from app.linkedin_action_admissions admission where admission.dispatch_id=dispatch.id
          and not exists(select 1 from app.linkedin_action_refunds refund where refund.admission_id=admission.id))
      for update skip locked
    loop
      perform private.refund_linkedin_action_reservation(dispatch_row.id,'deferred');
    end loop;

    -- Requeued dispatches keep their queue position. A fence that now refuses
    -- settles the dispatch refused (refunded) instead of re-offering it each run.
    for dispatch_row in select * from app.linkedin_delivery_dispatches dispatch
      where dispatch.physical_sender_id=sender_value and dispatch.state='queued' and dispatch.next_attempt_at<=pg_catalog.clock_timestamp()
        and dispatch.company_id=any(companies_value) and dispatch.role_id=any(fenced_roles)
        and private.linkedin_provider_gate_retry_at(dispatch.provider_connection_id,dispatch.provider_workspace_id,false) is null
        and (dispatch.operation='start' or dispatch.stage_id=any(coalesce(invite_stages,'{}'::uuid[])||coalesce(message_stages,'{}'::uuid[])))
      order by (dispatch.effect_kind like 'message%') desc,dispatch.queued_at,dispatch.id limit 50 for update skip locked
    loop
      exit when claimed>=p_limit;
      refusal:=private.linkedin_delivery_dispatch_refusal(dispatch_row);
      if refusal is not null and dispatch_row.operation='start' and dispatch_row.possible_dispatch_at is not null
        and refusal not in ('provider_campaign_paused','activation_superseded','recipient_held','subject_unresolved') then
        -- Every earlier attempt was definitely not applied, but the subject is
        -- frozen by its possible dispatch: a stage-level condition that can
        -- clear holds the Start queued. Any recipient-level hold is terminal,
        -- even one that could clear (unsettled inbound), because the frozen
        -- scope cannot be replaced while this subject is the one Start subject
        -- per stage that may have been dispatched; it refuses below with its
        -- reason, fail closed.
        update app.linkedin_delivery_dispatches set next_attempt_at=pg_catalog.clock_timestamp()+interval '5 minutes',updated_at=pg_catalog.clock_timestamp() where id=dispatch_row.id;
        perform private.note_linkedin_start_blocked(dispatch_row.stage_id,refusal);
        continue;
      end if;
      if refusal is not null then
        perform private.refuse_linkedin_delivery_dispatch(dispatch_row.id,refusal);
        continue;
      end if;
      result_value:=private.ensure_linkedin_dispatch_reservation(dispatch_row);
      if result_value->>'outcome'<>'reserved' then
        update app.linkedin_delivery_dispatches set next_attempt_at=(result_value->>'retryAt')::timestamptz,updated_at=pg_catalog.clock_timestamp() where id=dispatch_row.id;
        continue;
      end if;
      update app.linkedin_delivery_dispatches set state='claimed',claim_token=p_claim_token,claim_generation=claim_generation+1,
        lease_expires_at=pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),updated_at=pg_catalog.clock_timestamp()
      where id=dispatch_row.id;
      if dispatch_row.operation='start' then perform private.note_linkedin_start_blocked(dispatch_row.stage_id,null); end if;
      claims_value:=claims_value||pg_catalog.jsonb_build_array(private.linkedin_delivery_claim_json(dispatch_row.id));
      claimed:=claimed+1;
    end loop;

    -- Continuations: post-acceptance messages before any new invitation, in
    -- eligibility order. Stages the stage-level fences refuse (a Role left
    -- paused at HeyReach) and stopped heads are excluded in the scan; the full
    -- recipient fences run per head in order, and a refused head is passed over
    -- for a while so it cannot fill the window. Nothing is reserved for it.
    for candidate in select participant.id as participation_id,participant.stage_id,action.id as action_id
      from app.linkedin_enrollment_actions action
      join app.sequence_enrollments enrollment on enrollment.id=action.sequence_enrollment_id and enrollment.status in ('pending','active')
      join app.linkedin_stage_participations participant on participant.enrollment_id=enrollment.id and participant.physical_sender_id=sender_value
        and participant.stage_id=any(message_stages)
      where action.kind='message' and action.state='ready' and action.eligible_at<=pg_catalog.clock_timestamp()
        and (action.delivery_skipped_until is null or action.delivery_skipped_until<=pg_catalog.clock_timestamp())
        and not private.linkedin_delivery_head_stopped(participant.id,enrollment.id)
        and not exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.participation_id=participant.id and dispatch.state<>'refused')
        and private.linkedin_import_is_reofferable(participant.id)
      order by action.eligible_at,enrollment.id limit 50
    loop
      exit when claimed>=p_limit or not private.linkedin_action_budget_available(sender_value,'message');
      continue when candidate.stage_id=any(halted_stages);
      refusal:=private.linkedin_delivery_scope_refusal(candidate.stage_id,candidate.participation_id,'message_import');
      if refusal is not null and refusal not in ('enrollment_stopped','inbound_received','person_suppressed','contact_policy','possible_dispatch_elsewhere') then
        -- A stage-level fence changed mid-run: stop serving the stage, skip nobody.
        halted_stages:=halted_stages||candidate.stage_id;
        continue;
      end if;
      if refusal is not null then perform private.skip_linkedin_delivery_head(candidate.action_id,refusal); continue; end if;
      -- Before its Start, a stage's possible scope stays under the subject cap.
      if not (candidate.stage_id=any(coalesce(started_stages,'{}'::uuid[]))) and private.linkedin_stage_import_count(candidate.stage_id)>=1000 then
        halted_stages:=halted_stages||candidate.stage_id;
        continue;
      end if;
      dispatch_id_value:=private.create_linkedin_import_dispatch(candidate.participation_id,candidate.action_id,'message_import',p_claim_token,p_lease_seconds,correlation_value);
      if dispatch_id_value is null then perform private.skip_linkedin_delivery_head(candidate.action_id,'subject_unresolved'); continue; end if;
      claims_value:=claims_value||pg_catalog.jsonb_build_array(private.linkedin_delivery_claim_json(dispatch_id_value));
      claimed:=claimed+1;
    end loop;

    -- Start each prepared stage once, after its first acknowledged import with
    -- observed membership, over every lead whose import may be in the provider
    -- campaign. Starting contacts all of them, so a stopped, held or unsettled
    -- one holds the Start: no dispatch is written and the reason is recorded on
    -- the stage instead. Every candidate stage is evaluated; a held stage
    -- never hides another.
    for stage_row in select stage.* from app.linkedin_campaign_stages stage
      where stage.physical_sender_id=sender_value and stage.company_id=any(companies_value) and stage.role_id=any(fenced_roles)
        and stage.status='prepared' and stage.provider_campaign_id is not null
        and private.linkedin_provider_gate_retry_at(stage.provider_connection_id,stage.provider_workspace_id,false) is null
        and exists(select 1 from app.linkedin_delivery_effect_subjects subject join app.linkedin_delivery_effect_members member on member.subject_id=subject.id
          where subject.stage_id=stage.id and subject.operation='import' and subject.acknowledged_at is not null and coalesce(member.membership_observed_at,member.list_observed_at) is not null)
        and not exists(select 1 from app.linkedin_delivery_effect_subjects subject where subject.stage_id=stage.id and subject.operation='start'
          and (subject.possible_dispatch_at is not null or subject.unknown_at is not null))
        and not exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.stage_id=stage.id
          and ((dispatch.operation='start' and dispatch.state<>'refused' and not (dispatch.state='operator_required' and dispatch.possible_dispatch_at is null))
            or (dispatch.operation='import' and dispatch.state in ('claimed','dispatching'))))
      order by stage.created_at,stage.id
    loop
      exit when claimed>=p_limit;
      refusal:=private.linkedin_delivery_scope_refusal(stage_row.id,null,stage_row.stage||'_start');
      scope_ids:=private.linkedin_start_scope(stage_row.id);
      if refusal is null then
        held_code:=private.linkedin_delivery_scope_holds(scope_ids,true);
        -- The costlier recipient checks are re-run at most every fifteen
        -- minutes for a Start they already held; the cheap ones every run.
        if held_code is null and stage_row.delivery_start_held_code is not null and stage_row.delivery_start_checked_at>pg_catalog.clock_timestamp()-interval '15 minutes' then
          held_code:=stage_row.delivery_start_held_code;
        elsif held_code is null then
          held_code:=private.linkedin_delivery_scope_holds(scope_ids,false);
          update app.linkedin_campaign_stages set delivery_start_held_code=case when held_code in ('person_suppressed','contact_policy','possible_dispatch_elsewhere') then held_code end,
            delivery_start_checked_at=case when held_code in ('person_suppressed','contact_policy','possible_dispatch_elsewhere') then pg_catalog.clock_timestamp() end
          where id=stage_row.id and (delivery_start_held_code is distinct from held_code or held_code is not null);
        end if;
        if held_code is not null then refusal:='recipient_held'; end if;
      end if;
      if refusal is null then
        result_value:=private.ensure_linkedin_delivery_effect_subject('start',stage_row.id,scope_ids,correlation_value);
        if result_value->>'outcome' not in ('created','replayed') or not private.linkedin_positive_effect_is_current((result_value#>>'{subject,subjectId}')::uuid) then
          refusal:='subject_unresolved';
        elsif result_value->>'outcome'='replayed' and exists(select 1 from app.linkedin_delivery_dispatches dispatch
          where dispatch.subject_id=(result_value#>>'{subject,subjectId}')::uuid and dispatch.state='operator_required') then
          -- The same scope already needed an operator before its mark; only a
          -- changed scope is offered again, so the provider is not re-read every run.
          refusal:='start_operator_required';
        end if;
      end if;
      perform private.note_linkedin_start_blocked(stage_row.id,refusal);
      if refusal is not null then
        -- A held Start closes the stage to imports from this run on.
        invite_stages:=pg_catalog.array_remove(invite_stages,stage_row.id);
        message_stages:=pg_catalog.array_remove(message_stages,stage_row.id);
        continue;
      end if;
      dispatch_id_value:=pg_catalog.gen_random_uuid();
      insert into app.linkedin_delivery_dispatches(id,operation,effect_kind,stage_id,subject_id,company_id,role_id,physical_sender_id,sender_account_id,provider_connection_id,
        provider_workspace_id,provider_campaign_id,state,claim_token,claim_generation,lease_expires_at)
      values(dispatch_id_value,'start',stage_row.stage||'_start',stage_row.id,(result_value#>>'{subject,subjectId}')::uuid,stage_row.company_id,stage_row.role_id,stage_row.physical_sender_id,
        stage_row.sender_account_id,stage_row.provider_connection_id,stage_row.provider_workspace_id,stage_row.provider_campaign_id,'claimed',p_claim_token,1,
        pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds));
      -- No import joins the stage while this Start is in flight.
      invite_stages:=pg_catalog.array_remove(invite_stages,stage_row.id);
      message_stages:=pg_catalog.array_remove(message_stages,stage_row.id);
      claims_value:=claims_value||pg_catalog.jsonb_build_array(private.linkedin_delivery_claim_json(dispatch_id_value));
      claimed:=claimed+1;
    end loop;

    -- New invitations: Roles take turns, oldest cursor first (ties by Role).
    -- A Role joins the rotation only while its stage passes the stage-level
    -- fences. Each turn scans that Role's heads in strict FIFO order, without
    -- stopped or recently refused heads, runs the full recipient fences per
    -- head in that order (passing a refused head over for a while) and serves
    -- the first one the dispatch writer accepts; a Role with nothing claimable
    -- this run drops out of the rotation.
    select pg_catalog.array_agg(ranked.role_id order by ranked.last_served_at nulls first,ranked.role_id) into roles_value
    from (select head.role_id,cursor_row.last_served_at
      from (select distinct participant.role_id from app.linkedin_stage_participations participant
        join app.sequence_enrollments enrollment on enrollment.id=participant.enrollment_id and enrollment.status in ('pending','active')
        join app.linkedin_enrollment_actions action on action.sequence_enrollment_id=enrollment.id and action.kind='request' and action.state='ready'
        where participant.physical_sender_id=sender_value and participant.stage_id=any(invite_stages)
          and (action.delivery_skipped_until is null or action.delivery_skipped_until<=pg_catalog.clock_timestamp())
          and not private.linkedin_delivery_head_stopped(participant.id,enrollment.id)
          and not exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.participation_id=participant.id and dispatch.state<>'refused')) head
      left join app.linkedin_role_delivery_cursors cursor_row on cursor_row.physical_sender_id=sender_value and cursor_row.role_id=head.role_id
      order by cursor_row.last_served_at nulls first,head.role_id limit 50) ranked;
    exhausted_roles:='{}'::uuid[];
    progress:=roles_value is not null;
    while progress and claimed<p_limit and private.linkedin_action_budget_available(sender_value,'invite') loop
      progress:=false;
      foreach role_value in array roles_value loop
        exit when claimed>=p_limit or not private.linkedin_action_budget_available(sender_value,'invite');
        continue when role_value=any(exhausted_roles);
        served:=false;
        for candidate in select participant.id as participation_id,participant.stage_id,participant.company_id,action.id as action_id
          from app.linkedin_stage_participations participant
          join app.sequence_enrollments enrollment on enrollment.id=participant.enrollment_id and enrollment.status in ('pending','active')
          join app.linkedin_enrollment_actions action on action.sequence_enrollment_id=enrollment.id and action.kind='request' and action.state='ready'
          where participant.physical_sender_id=sender_value and participant.role_id=role_value and participant.stage_id=any(invite_stages) and not (participant.id=any(skipped))
            and (action.delivery_skipped_until is null or action.delivery_skipped_until<=pg_catalog.clock_timestamp())
            and not private.linkedin_delivery_head_stopped(participant.id,enrollment.id)
            and not exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.participation_id=participant.id and dispatch.state<>'refused')
            and private.linkedin_import_is_reofferable(participant.id)
          order by enrollment.linkedin_first_eligible_at,enrollment.linkedin_queue_entered_at,enrollment.id limit 25
        loop
          continue when candidate.stage_id=any(halted_stages);
          refusal:=private.linkedin_delivery_scope_refusal(candidate.stage_id,candidate.participation_id,'invite_import');
          if refusal is not null and refusal not in ('enrollment_stopped','inbound_received','person_suppressed','contact_policy','possible_dispatch_elsewhere') then
            -- A stage-level fence changed mid-run: stop serving the stage, skip nobody.
            halted_stages:=halted_stages||candidate.stage_id;
            continue;
          end if;
          if refusal is null and not (candidate.stage_id=any(coalesce(started_stages,'{}'::uuid[]))) and private.linkedin_stage_import_count(candidate.stage_id)>=1000 then
            halted_stages:=halted_stages||candidate.stage_id;
            continue;
          end if;
          if refusal is null then
            dispatch_id_value:=private.create_linkedin_import_dispatch(candidate.participation_id,candidate.action_id,'invite_import',p_claim_token,p_lease_seconds,correlation_value);
            if dispatch_id_value is null then refusal:='subject_unresolved'; end if;
          end if;
          if refusal is not null then
            perform private.skip_linkedin_delivery_head(candidate.action_id,refusal);
            skipped:=skipped||candidate.participation_id;
            continue;
          end if;
          insert into app.linkedin_role_delivery_cursors(physical_sender_id,role_id,company_id,last_served_at)
          values(sender_value,role_value,candidate.company_id,pg_catalog.clock_timestamp())
          on conflict(physical_sender_id,role_id) do update set last_served_at=excluded.last_served_at;
          claims_value:=claims_value||pg_catalog.jsonb_build_array(private.linkedin_delivery_claim_json(dispatch_id_value));
          claimed:=claimed+1;
          served:=true;
          exit;
        end loop;
        if served then progress:=true; else exhausted_roles:=exhausted_roles||role_value; end if;
      end loop;
    end loop;
  end loop;
  return pg_catalog.jsonb_build_object('outcome','claimed','claims',claims_value);
exception when sqlstate 'P0617' then
  return '{"outcome":"incomplete"}'::jsonb;
end
$function$;
comment on function private.claim_linkedin_delivery_slots(integer,uuid,integer,text) is 'Worker-only. Fences every candidate Role (advisory, then Role and campaign rows) in Role id order before serving any, then releases lapsed leases. Inside the Toronto send window, per physical sender with a current grant bound to the worker''s HeyReach key hash (skipping a sender whose authority lock is held, and any Company whose binding does not match): reclaim due queued dispatches on a current-day reservation (refusing, with a refund, any the fences now refuse), then post-acceptance messages by eligibility, then one Start per prepared stage over every possibly imported lead (held, with a recorded stage reason and no dispatch, while any is stopped, held or unsettled), then new invitations with equal turns per Role and strict FIFO within a Role. Stage fences are decided once per stage and stopped heads are excluded inside the scans; the full recipient fences run per head in FIFO order, and a refused head is passed over for fifteen minutes, so refused heads never exhaust a scan window or burn budget or another Role''s turn. Each import is written with its spent budget reservation before return.';

create function private.linkedin_delivery_locked_dispatch(p_dispatch_id uuid,p_claim_token uuid,p_claim_generation bigint,p_require_lease boolean) returns app.linkedin_delivery_dispatches
language plpgsql volatile security definer set search_path='' as $function$
declare dispatch_row app.linkedin_delivery_dispatches%rowtype;
begin
  select * into dispatch_row from app.linkedin_delivery_dispatches where id=p_dispatch_id for update;
  if dispatch_row.id is null or dispatch_row.claim_token is distinct from p_claim_token or dispatch_row.claim_generation<>p_claim_generation
    or (p_require_lease and dispatch_row.lease_expires_at<=pg_catalog.clock_timestamp()) then
    dispatch_row.claim_token:=null;
  end if;
  return dispatch_row;
end
$function$;
comment on function private.linkedin_delivery_locked_dispatch(uuid,uuid,bigint,boolean) is 'Lock one dispatch; a returned null claim token means the caller''s claim is stale.';

create function private.defer_linkedin_delivery_dispatch(p_dispatch_id uuid,p_code text,p_retry_at timestamptz) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
begin
  update app.linkedin_delivery_dispatches set state='queued',claim_token=null,lease_expires_at=null,next_attempt_at=p_retry_at,updated_at=pg_catalog.clock_timestamp() where id=p_dispatch_id;
  return pg_catalog.jsonb_build_object('outcome','deferred','code',p_code,'retryAt',p_retry_at);
end
$function$;
comment on function private.defer_linkedin_delivery_dispatch(uuid,text,timestamptz) is 'Return a claimed, unsent dispatch to the queue with its position and reservation kept.';

create function private.refuse_linkedin_delivery_dispatch(p_dispatch_id uuid,p_code text) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare dispatch_row app.linkedin_delivery_dispatches%rowtype;
begin
  update app.linkedin_delivery_dispatches set state='refused',refusal_code=p_code,claim_token=null,lease_expires_at=null,updated_at=pg_catalog.clock_timestamp()
  where id=p_dispatch_id returning * into dispatch_row;
  -- Refusal happens only before the mark, so nothing reached the provider.
  perform private.refund_linkedin_action_reservation(p_dispatch_id,'refused');
  if dispatch_row.operation='start' then perform private.note_linkedin_start_blocked(dispatch_row.stage_id,p_code); end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.delivery_refused','linkedin_delivery_dispatch',p_dispatch_id,'system',null,
    pg_catalog.jsonb_build_object('companyId',dispatch_row.company_id,'refusalCode',p_code,'claimGeneration',dispatch_row.claim_generation),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','refused','code',p_code);
end
$function$;
comment on function private.refuse_linkedin_delivery_dispatch(uuid,text) is 'Terminally refuse a claimed or queued dispatch before its mark; its live reservation is refunded because nothing reached the provider, and a refused Start records its reason on the stage.';

create function private.admit_linkedin_delivery_effect(p_dispatch_id uuid,p_claim_token uuid,p_claim_generation bigint,p_subject_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  dispatch_row app.linkedin_delivery_dispatches%rowtype;
  grant_row app.linkedin_delivery_authorizations%rowtype;
  refusal text;
  retry_value timestamptz;
  existing_id uuid;
  created_id uuid:=pg_catalog.gen_random_uuid();
  now_value timestamptz;
begin
  if p_dispatch_id is null or p_claim_token is null or p_claim_generation is null or p_claim_generation<1 or p_subject_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into dispatch_row from app.linkedin_delivery_dispatches where id=p_dispatch_id;
  if dispatch_row.id is null then return '{"outcome":"not_found"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authority:'||dispatch_row.physical_sender_id::text,0));
  dispatch_row:=private.linkedin_delivery_locked_dispatch(p_dispatch_id,p_claim_token,p_claim_generation,true);
  if dispatch_row.claim_token is null or dispatch_row.state<>'claimed' then return '{"outcome":"stale"}'::jsonb; end if;
  if dispatch_row.subject_id<>p_subject_id then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select id into existing_id from app.linkedin_delivery_effect_admissions where dispatch_id=dispatch_row.id and claim_generation=dispatch_row.claim_generation;
  if existing_id is not null then return pg_catalog.jsonb_build_object('outcome','admitted','admissionId',existing_id); end if;
  -- The sender lock may have waited behind a revocation; decide on time read after it.
  now_value:=pg_catalog.clock_timestamp();
  refusal:=private.linkedin_delivery_authority_refusal(dispatch_row.physical_sender_id,dispatch_row.company_id,dispatch_row.role_id,dispatch_row.effect_kind,null);
  if refusal is not null and dispatch_row.operation='start' and dispatch_row.possible_dispatch_at is not null
    and refusal not in ('provider_campaign_paused','activation_superseded','recipient_held','subject_unresolved') then
    perform private.note_linkedin_start_blocked(dispatch_row.stage_id,refusal);
    return private.defer_linkedin_delivery_dispatch(dispatch_row.id,'fence_held',now_value+interval '5 minutes');
  end if;
  if refusal is not null then return private.refuse_linkedin_delivery_dispatch(dispatch_row.id,refusal); end if;
  if private.linkedin_next_window_slot(now_value)<>now_value then return private.defer_linkedin_delivery_dispatch(dispatch_row.id,'outside_window',private.linkedin_next_window_slot(now_value)); end if;
  retry_value:=private.linkedin_provider_gate_retry_at(dispatch_row.provider_connection_id,dispatch_row.provider_workspace_id,false);
  if retry_value is not null then return private.defer_linkedin_delivery_dispatch(dispatch_row.id,'provider_cooldown',retry_value); end if;
  grant_row:=private.linkedin_delivery_current_authorization(dispatch_row.physical_sender_id,dispatch_row.company_id);
  insert into app.linkedin_delivery_effect_admissions(id,authorization_id,authorization_generation,capability_evidence_id,company_id,physical_sender_id,role_id,effect_kind,
    dispatch_id,claim_generation,admitted_at)
  values(created_id,grant_row.id,grant_row.generation,grant_row.capability_evidence_id,dispatch_row.company_id,dispatch_row.physical_sender_id,dispatch_row.role_id,
    dispatch_row.effect_kind,dispatch_row.id,dispatch_row.claim_generation,now_value);
  return pg_catalog.jsonb_build_object('outcome','admitted','admissionId',created_id);
end
$function$;
comment on function private.admit_linkedin_delivery_effect(uuid,uuid,bigint,uuid) is 'Worker-only. Under the per-sender authority lock shared with revocation, record which grant generation and evidence admit this claim generation; refuse without current authority, defer outside the window or during a provider cooldown. Admission is required by, and never replaces, the possible-dispatch mark.';

create function private.mark_linkedin_delivery_dispatching(p_dispatch_id uuid,p_claim_token uuid,p_claim_generation bigint,p_subject_id uuid,p_credential_sha256 text) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  dispatch_row app.linkedin_delivery_dispatches%rowtype;
  policy_row app.linkedin_delivery_policy%rowtype:=private.linkedin_delivery_policy_row();
  refusal text;
  retry_value timestamptz;
  reservation_value jsonb;
  now_value timestamptz;
begin
  if p_dispatch_id is null or p_claim_token is null or p_claim_generation is null or p_claim_generation<1 or p_subject_id is null
    or p_credential_sha256 is null or p_credential_sha256 !~ '^[a-f0-9]{64}$' then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into dispatch_row from app.linkedin_delivery_dispatches where id=p_dispatch_id;
  if dispatch_row.id is null then return '{"outcome":"not_found"}'::jsonb; end if;
  -- Sender authority, then the Role fence shared with pause/Resume/registration,
  -- then Role and campaign rows before any enrollment (the order reply capture,
  -- suppression and Stop use), the stage, the recipients' enrollments, the
  -- import's actions and participations, the sender account and the dispatch.
  -- The ledger evidence written below takes the same prefix.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authority:'||dispatch_row.physical_sender_id::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||dispatch_row.role_id::text,0));
  perform 1 from app.roles where id=dispatch_row.role_id for update;
  perform 1 from app.campaigns where role_id=dispatch_row.role_id order by id for update;
  perform 1 from app.linkedin_campaign_stages where id=dispatch_row.stage_id for update;
  -- A Start locks every lead now possibly in the campaign, not only its frozen
  -- scope, so a Stop or inbound on any of them serializes with the mark.
  -- Import evidence takes the Role fence held above, so that scope is stable.
  perform 1 from app.sequence_enrollments enrollment where enrollment.id in (select participant.enrollment_id from app.linkedin_stage_participations participant
    where participant.id in (select member.participation_id from app.linkedin_delivery_effect_members member where member.subject_id=dispatch_row.subject_id)
      or (dispatch_row.operation='start' and participant.id=any(private.linkedin_start_scope(dispatch_row.stage_id))))
  order by enrollment.id for update;
  if dispatch_row.enrollment_id is not null then
    perform 1 from app.linkedin_enrollment_actions where sequence_enrollment_id=dispatch_row.enrollment_id order by id for update;
  end if;
  perform 1 from app.linkedin_stage_participations participant
  where participant.id in (select member.participation_id from app.linkedin_delivery_effect_members member where member.subject_id=dispatch_row.subject_id)
    or (dispatch_row.operation='start' and participant.id=any(private.linkedin_start_scope(dispatch_row.stage_id)))
  order by participant.id for update of participant;
  perform 1 from app.linkedin_sender_accounts where id=dispatch_row.sender_account_id for share;
  dispatch_row:=private.linkedin_delivery_locked_dispatch(p_dispatch_id,p_claim_token,p_claim_generation,true);
  if dispatch_row.claim_token is null or dispatch_row.state<>'claimed' then return '{"outcome":"stale"}'::jsonb; end if;
  if dispatch_row.subject_id<>p_subject_id
    or not exists(select 1 from app.linkedin_delivery_effect_admissions admission where admission.dispatch_id=dispatch_row.id and admission.claim_generation=dispatch_row.claim_generation)
  then return '{"outcome":"invalid_request"}'::jsonb; end if;
  -- A dispatch is marked again only after a definite not-applied result.
  if dispatch_row.possible_dispatch_at is not null and dispatch_row.last_result is distinct from 'rate_limited' and dispatch_row.last_result is distinct from 'retryable'
    and dispatch_row.last_result is distinct from 'not_dispatched' then return '{"outcome":"stale"}'::jsonb; end if;
  now_value:=pg_catalog.clock_timestamp();
  refusal:=private.linkedin_delivery_dispatch_refusal(dispatch_row);
  if refusal is null and not private.linkedin_delivery_credential_matches(dispatch_row.physical_sender_id,dispatch_row.company_id,p_credential_sha256) then refusal:='credential_mismatch'; end if;
  -- A Start whose earlier attempts were all definitely not applied is frozen
  -- by its possible dispatch, so a refusal would end the stage: hold it queued.
  if refusal is not null and dispatch_row.operation='start' and dispatch_row.possible_dispatch_at is not null
    and refusal not in ('provider_campaign_paused','activation_superseded','recipient_held','subject_unresolved') then
    perform private.note_linkedin_start_blocked(dispatch_row.stage_id,refusal);
    return private.defer_linkedin_delivery_dispatch(dispatch_row.id,'fence_held',now_value+interval '5 minutes');
  end if;
  if refusal is not null then return private.refuse_linkedin_delivery_dispatch(dispatch_row.id,refusal); end if;
  if private.linkedin_next_window_slot(now_value)<>now_value then return private.defer_linkedin_delivery_dispatch(dispatch_row.id,'outside_window',private.linkedin_next_window_slot(now_value)); end if;
  retry_value:=private.linkedin_provider_gate_retry_at(dispatch_row.provider_connection_id,dispatch_row.provider_workspace_id,true);
  if retry_value is not null then return private.defer_linkedin_delivery_dispatch(dispatch_row.id,'provider_cooldown',retry_value); end if;
  reservation_value:=private.ensure_linkedin_dispatch_reservation(dispatch_row);
  if reservation_value->>'outcome'<>'reserved' then
    return private.defer_linkedin_delivery_dispatch(dispatch_row.id,'budget_exhausted',(reservation_value->>'retryAt')::timestamptz);
  end if;
  perform private.linkedin_delivery_subject_evidence(dispatch_row.subject_id,pg_catalog.jsonb_build_object('kind','dispatch_risk','observedAt',private.linkedin_delivery_now_iso()));
  now_value:=pg_catalog.clock_timestamp();
  if dispatch_row.action_id is not null then
    update app.linkedin_enrollment_actions set provider_attempted_at=coalesce(provider_attempted_at,now_value) where id=dispatch_row.action_id;
  end if;
  insert into app.linkedin_provider_gates(provider_connection_id,provider_workspace_id,next_allowed_at,updated_at)
  values(dispatch_row.provider_connection_id,dispatch_row.provider_workspace_id,now_value+pg_catalog.make_interval(secs=>policy_row.provider_spacing_seconds),now_value)
  on conflict(provider_connection_id,provider_workspace_id) do update set next_allowed_at=excluded.next_allowed_at,updated_at=excluded.updated_at;
  update app.linkedin_delivery_dispatches set state='dispatching',possible_dispatch_at=coalesce(possible_dispatch_at,now_value),dispatch_generation=claim_generation,
    attempts=attempts+1,updated_at=now_value where id=dispatch_row.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.delivery_dispatching','linkedin_delivery_dispatch',dispatch_row.id,'system',null,
    pg_catalog.jsonb_build_object('companyId',dispatch_row.company_id,'effectKind',dispatch_row.effect_kind,'claimGeneration',dispatch_row.claim_generation),pg_catalog.transaction_timestamp());
  return '{"outcome":"dispatching"}'::jsonb;
end
$function$;
comment on function private.mark_linkedin_delivery_dispatching(uuid,uuid,bigint,uuid,text) is 'Worker-only. Under the sender authority lock, the Role fence and the live claim: require this generation''s admission, rerun authority, activation, pause, Stop, inbound, suppression, contact policy, incident, sender health and prepared stage fences and the credential binding (refusal is terminal and provably unsent); defer outside the window or during a provider cooldown; then record sticky ledger possible dispatch and the action''s provider attempt. HTTP may start only after this commits.';

create function private.apply_linkedin_lead_readback(p_participation_id uuid,p_lead jsonb,p_correlation_id uuid) returns text
language plpgsql volatile security definer set search_path='' as $function$
declare
  participant_row app.linkedin_stage_participations%rowtype;
  stage_row app.linkedin_campaign_stages%rowtype;
  subject_id_value uuid;
  now_value timestamptz;
  accepted boolean:=false;
begin
  select * into participant_row from app.linkedin_stage_participations where id=p_participation_id;
  select * into stage_row from app.linkedin_campaign_stages where id=participant_row.stage_id;
  if participant_row.member_id is not null and participant_row.member_id<>p_lead->>'memberId' then return 'scope_mismatch'; end if;
  select subject.id into subject_id_value from app.linkedin_delivery_effect_subjects subject join app.linkedin_delivery_effect_members member on member.subject_id=subject.id
  where member.participation_id=participant_row.id and subject.operation='import';
  if participant_row.membership_observed_at is null and subject_id_value is not null then
    if private.linkedin_delivery_subject_evidence(subject_id_value,pg_catalog.jsonb_build_object('kind','membership','observedAt',private.linkedin_delivery_now_iso(),
      'participationId',participant_row.id,'providerCampaignId',stage_row.provider_campaign_id,'providerAccountId',participant_row.provider_account_id,
      'profileUrl',participant_row.profile_url,'campaignLeadId',p_lead->>'campaignLeadId','memberId',p_lead->>'memberId'))->>'outcome'='conflict' then return 'scope_mismatch'; end if;
  end if;
  now_value:=pg_catalog.clock_timestamp();
  if stage_row.stage='invite' then
    if p_lead->>'connectionStatus' in ('ConnectionSent','ConnectionAccepted') then
      update app.linkedin_enrollment_actions set sent_observed_at=coalesce(sent_observed_at,now_value),state=case when state in ('ready','unknown') then 'confirmed' else state end
      where sequence_enrollment_id=participant_row.enrollment_id and kind='request';
    end if;
    if p_lead->>'connectionStatus'='ConnectionAccepted' then
      update app.linkedin_enrollment_actions set state='confirmed',observed_at=now_value where sequence_enrollment_id=participant_row.enrollment_id and kind='acceptance' and state='waiting';
      if found then
        accepted:=true;
        update app.linkedin_enrollment_actions set state='ready',eligible_at=private.linkedin_next_window_slot(now_value+interval '24 hours')
        where sequence_enrollment_id=participant_row.enrollment_id and kind='message' and state='waiting';
        perform private.request_linkedin_stage_for_enrollment(participant_row.enrollment_id,'message',p_correlation_id);
      end if;
    end if;
  elsif p_lead->>'messageStatus' in ('MessageSent','MessageReply') then
    update app.linkedin_enrollment_actions set sent_observed_at=coalesce(sent_observed_at,now_value),state=case when state in ('ready','unknown') then 'confirmed' else state end
    where sequence_enrollment_id=participant_row.enrollment_id and kind='message';
  end if;
  return case when accepted or exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=participant_row.enrollment_id and action.kind='acceptance' and action.state='confirmed')
    then case when stage_row.stage='invite' then 'accepted' else 'observed' end
    when stage_row.stage='message' and exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=participant_row.enrollment_id and action.kind='message' and action.sent_observed_at is not null) then 'message_sent'
    else 'observed' end;
end
$function$;
comment on function private.apply_linkedin_lead_readback(uuid,jsonb,uuid) is 'Apply one fenced campaign-lead readback using only the database clock: exact membership evidence once; invitation sent-observed; first observed acceptance (the acceptance time) makes the message eligible at the next window slot 24 hours later and requests the message stage; message sent-observed. Provider activity clocks are never used. A different member identity is a scope mismatch and changes nothing.';

create function private.linkedin_delivery_lead_valid(p_lead jsonb) returns boolean
language sql immutable security definer set search_path='' as $function$
  select coalesce(private.linkedin_delivery_json_keys(p_lead,array['campaignLeadId','memberId','campaignStatus','connectionStatus','messageStatus'])
    and p_lead->>'campaignLeadId' ~ '^[1-9][0-9]{0,15}$' and pg_catalog.jsonb_typeof(p_lead->'memberId')='string' and private.linkedin_delivery_member_id_valid(p_lead->>'memberId')
    and p_lead->>'campaignStatus' in ('Pending','InSequence','Finished','Paused','Failed')
    and p_lead->>'connectionStatus' in ('None','ConnectionSent','ConnectionAccepted')
    and p_lead->>'messageStatus' in ('None','MessageSent','MessageReply'),false);
$function$;
comment on function private.linkedin_delivery_lead_valid(jsonb) is 'Closed campaign-lead readback shape.';

create function private.record_linkedin_delivery_result(p_dispatch_id uuid,p_claim_token uuid,p_claim_generation bigint,p_result jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  dispatch_row app.linkedin_delivery_dispatches%rowtype;
  policy_row app.linkedin_delivery_policy%rowtype:=private.linkedin_delivery_policy_row();
  kind_value text;
  next_state text;
  rejections integer;
  readback text;
  now_value timestamptz;
begin
  kind_value:=p_result->>'kind';
  if p_dispatch_id is null or p_claim_token is null or p_claim_generation is null or pg_catalog.jsonb_typeof(p_result) is distinct from 'object' or kind_value is null
    or not private.linkedin_delivery_json_keys(p_result,case kind_value
      when 'not_dispatched' then array['kind','errorCode'] when 'acknowledged' then array['kind','importCounts'] when 'unknown' then array['kind','reason']
      when 'rate_limited' then array['kind'] when 'retryable' then array['kind','errorCode'] when 'operator_required' then array['kind','reason']
      when 'membership' then array['kind','lead'] when 'list_membership' then array['kind'] when 'campaign_readback' then array['kind','status'] else array['kind','unsupported'] end)
    or (kind_value in ('not_dispatched','retryable') and coalesce(p_result->>'errorCode','') !~ '^[a-z_]{1,60}$')
    or (kind_value='acknowledged' and pg_catalog.jsonb_typeof(p_result->'importCounts') not in ('null','object'))
    or (kind_value='unknown' and coalesce(p_result->>'reason','') not in ('mutation_unresolved','lease_lapsed'))
    or (kind_value='operator_required' and coalesce(p_result->>'reason','') not in ('participation_conflict','spec_unbuildable','provider_rejected','campaign_not_draft','campaign_settings_unverified'))
    or (kind_value='membership' and not private.linkedin_delivery_lead_valid(p_result->'lead'))
    or (kind_value='campaign_readback' and coalesce(p_result->>'status','') not in ('DRAFT','SCHEDULED','IN_PROGRESS','PAUSED','FINISHED'))
  then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into dispatch_row from app.linkedin_delivery_dispatches where id=p_dispatch_id;
  if dispatch_row.id is null then return '{"outcome":"not_found"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||dispatch_row.role_id::text,0));
  -- Fenced on the claim alone: after the mark the request has gone either way.
  dispatch_row:=private.linkedin_delivery_locked_dispatch(p_dispatch_id,p_claim_token,p_claim_generation,false);
  if dispatch_row.claim_token is null then return '{"outcome":"stale"}'::jsonb; end if;
  now_value:=pg_catalog.clock_timestamp();
  rejections:=dispatch_row.definite_rejections;
  if kind_value='not_dispatched' then
    if dispatch_row.state<>'claimed' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    perform private.refund_linkedin_action_reservation(dispatch_row.id,'not_dispatched');
    update app.linkedin_delivery_dispatches set state='queued',claim_token=null,lease_expires_at=null,last_result='not_dispatched',last_error_code=p_result->>'errorCode',
      next_attempt_at=now_value+interval '5 minutes',updated_at=now_value where id=dispatch_row.id;
    next_state:='queued';
  elsif kind_value='acknowledged' then
    if dispatch_row.state<>'dispatching' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    perform private.linkedin_delivery_subject_evidence(dispatch_row.subject_id,pg_catalog.jsonb_build_object('kind','acknowledgment','observedAt',private.linkedin_delivery_now_iso(),'providerCampaignId',dispatch_row.provider_campaign_id));
    update app.linkedin_delivery_dispatches set state='acknowledged',acknowledged_at=coalesce(acknowledged_at,now_value),last_result='acknowledged',updated_at=now_value where id=dispatch_row.id;
    if dispatch_row.operation='import' then
      insert into app.linkedin_delivery_observations(participation_id,stage_id,dispatch_id,next_observe_at) values(dispatch_row.participation_id,dispatch_row.stage_id,dispatch_row.id,now_value+interval '10 minutes')
      on conflict(participation_id) do nothing;
    end if;
    next_state:='acknowledged';
  elsif kind_value='unknown' then
    if dispatch_row.state<>'dispatching' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    perform private.linkedin_delivery_subject_evidence(dispatch_row.subject_id,pg_catalog.jsonb_build_object('kind','unknown','observedAt',private.linkedin_delivery_now_iso(),'reasonCode','mutation_unresolved'));
    if dispatch_row.action_id is not null then update app.linkedin_enrollment_actions set state='unknown' where id=dispatch_row.action_id and state='ready'; end if;
    update app.linkedin_delivery_dispatches set state='unknown',unknown_reason=p_result->>'reason',last_result='unknown',claim_token=null,lease_expires_at=null,updated_at=now_value where id=dispatch_row.id;
    next_state:='unknown';
    if dispatch_row.operation='start' then perform private.note_linkedin_start_blocked(dispatch_row.stage_id,'start_unknown'); end if;
  elsif kind_value in ('rate_limited','retryable') then
    if dispatch_row.state not in ('claimed','dispatching') then return '{"outcome":"invalid_request"}'::jsonb; end if;
    if dispatch_row.state='dispatching' then rejections:=rejections+1; end if;
    -- The provider definitely did not apply the effect, so no LinkedIn action was spent.
    perform private.refund_linkedin_action_reservation(dispatch_row.id,kind_value);
    if kind_value='rate_limited' then
      insert into app.linkedin_provider_gates(provider_connection_id,provider_workspace_id,cooldown_until,updated_at)
      values(dispatch_row.provider_connection_id,dispatch_row.provider_workspace_id,now_value+pg_catalog.make_interval(secs=>policy_row.provider_cooldown_seconds),now_value)
      on conflict(provider_connection_id,provider_workspace_id) do update set cooldown_until=excluded.cooldown_until,updated_at=excluded.updated_at;
    end if;
    if rejections>=5 then
      update app.linkedin_delivery_dispatches set state='operator_required',operator_reason='retry_exhausted',definite_rejections=rejections,last_result=kind_value,
        last_error_code=p_result->>'errorCode',claim_token=null,lease_expires_at=null,updated_at=now_value where id=dispatch_row.id;
      next_state:='operator_required';
      if dispatch_row.operation='start' then perform private.note_linkedin_start_blocked(dispatch_row.stage_id,'start_operator_required'); end if;
    else
      update app.linkedin_delivery_dispatches set state='queued',definite_rejections=rejections,last_result=kind_value,last_error_code=p_result->>'errorCode',claim_token=null,lease_expires_at=null,
        next_attempt_at=now_value+case when kind_value='rate_limited' then pg_catalog.make_interval(secs=>policy_row.provider_cooldown_seconds)
          else least(interval '1 hour',interval '1 minute'*(1<<least(rejections,6))) end,updated_at=now_value where id=dispatch_row.id;
      next_state:='queued';
    end if;
  elsif kind_value='operator_required' then
    if dispatch_row.state not in ('claimed','dispatching','acknowledged') then return '{"outcome":"invalid_request"}'::jsonb; end if;
    if dispatch_row.state='dispatching' then
      perform private.linkedin_delivery_subject_evidence(dispatch_row.subject_id,pg_catalog.jsonb_build_object('kind','unknown','observedAt',private.linkedin_delivery_now_iso(),'reasonCode','mutation_unresolved'));
      -- The worker sends provider_rejected after the mark only for a definite,
      -- non-retryable refusal this attempt received (for example an import
      -- HeyReach answered 0 added and 0 updated); earlier attempts were definite
      -- too, since an unresolved one settles unknown and never retries. Nothing
      -- reached LinkedIn, so the reservation goes back, as for a retryable one.
      if p_result->>'reason'='provider_rejected' then perform private.refund_linkedin_action_reservation(dispatch_row.id,'operator_required'); end if;
    elsif dispatch_row.state='claimed' then
      -- Ruled out before the mark (for example an unbuildable specification):
      -- nothing reached the provider, so the reservation is returned.
      perform private.refund_linkedin_action_reservation(dispatch_row.id,'operator_required');
    end if;
    update app.linkedin_delivery_dispatches set state='operator_required',operator_reason=p_result->>'reason',last_result='operator_required',claim_token=null,lease_expires_at=null,updated_at=now_value where id=dispatch_row.id;
    next_state:='operator_required';
    if dispatch_row.operation='start' then perform private.note_linkedin_start_blocked(dispatch_row.stage_id,'start_operator_required'); end if;
  elsif kind_value='list_membership' then
    if dispatch_row.state<>'acknowledged' or dispatch_row.operation<>'import' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    update app.linkedin_delivery_effect_members set list_observed_at=now_value
      where subject_id=dispatch_row.subject_id and participation_id=dispatch_row.participation_id and list_observed_at is null;
    update app.linkedin_delivery_dispatches set claim_token=null,lease_expires_at=null,updated_at=now_value where id=dispatch_row.id;
    next_state:='acknowledged';
  elsif kind_value='membership' then
    if dispatch_row.state<>'acknowledged' or dispatch_row.operation<>'import' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    readback:=private.apply_linkedin_lead_readback(dispatch_row.participation_id,p_result->'lead',pg_catalog.gen_random_uuid());
    if readback='scope_mismatch' then
      update app.linkedin_delivery_dispatches set claim_token=null,lease_expires_at=null,updated_at=now_value where id=dispatch_row.id;
      next_state:='acknowledged';
    else
      update app.linkedin_delivery_dispatches set state='observed',observed_at=now_value,last_result='membership',claim_token=null,lease_expires_at=null,updated_at=now_value where id=dispatch_row.id;
      next_state:='observed';
    end if;
  else
    if dispatch_row.state<>'acknowledged' or dispatch_row.operation<>'start' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    update app.linkedin_delivery_dispatches set state='observed',observed_at=now_value,campaign_status=p_result->>'status',last_result='campaign_readback',claim_token=null,lease_expires_at=null,updated_at=now_value where id=dispatch_row.id;
    next_state:='observed';
  end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.delivery_result_recorded','linkedin_delivery_dispatch',dispatch_row.id,'system',null,
    pg_catalog.jsonb_build_object('companyId',dispatch_row.company_id,'kind',kind_value,'state',next_state,'claimGeneration',dispatch_row.claim_generation),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','recorded','state',next_state);
end
$function$;
comment on function private.record_linkedin_delivery_result(uuid,uuid,bigint,jsonb) is 'Worker-only, fenced on the claim token and generation. Acknowledgement keeps the claim for same-cycle membership or campaign readback and opens bounded observation; an ambiguous result or operator review after the mark records sticky ledger uncertainty and is never retried; a 429 cools the workspace gate; not_dispatched, 429 and retryable results, and operator review recorded before the mark, refund the reservation and requeue the same dispatch, which may be reclaimed and marked again (five definite rejections need an operator).';

create function private.claim_linkedin_delivery_observations(p_limit integer,p_claim_token uuid,p_lease_seconds integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare observation_row app.linkedin_delivery_observations%rowtype; claims_value jsonb:='[]'::jsonb; now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_limit is null or p_limit not between 1 and 25 or p_claim_token is null or p_lease_seconds is null or p_lease_seconds not between 30 and 300 then
    return '{"outcome":"invalid_request"}'::jsonb;
  end if;
  for observation_row in select observation.* from app.linkedin_delivery_observations observation
    where observation.completed_at is null and observation.next_observe_at<=now_value and (observation.claim_token is null or observation.lease_expires_at<=now_value)
    order by observation.next_observe_at,observation.id limit p_limit for update skip locked
  loop
    if exists(select 1 from app.linkedin_stage_participations participant join app.sequence_enrollments enrollment on enrollment.id=participant.enrollment_id
        where participant.id=observation_row.participation_id and enrollment.status not in ('pending','active','stopping','paused')) then
      update app.linkedin_delivery_observations set completed_at=now_value,completion_reason='enrollment_closed',claim_token=null,lease_expires_at=null,updated_at=now_value where id=observation_row.id;
      continue;
    end if;
    if observation_row.created_at<=now_value-interval '100 days' then
      update app.linkedin_delivery_observations set completed_at=now_value,completion_reason='window_elapsed',claim_token=null,lease_expires_at=null,updated_at=now_value where id=observation_row.id;
      continue;
    end if;
    update app.linkedin_delivery_observations set claim_token=p_claim_token,claim_generation=claim_generation+1,lease_expires_at=now_value+pg_catalog.make_interval(secs=>p_lease_seconds),
      attempts=attempts+1,updated_at=now_value where id=observation_row.id returning * into observation_row;
    claims_value:=claims_value||pg_catalog.jsonb_build_array((
      select pg_catalog.jsonb_build_object('observationId',observation_row.id,'claimToken',observation_row.claim_token,'claimGeneration',observation_row.claim_generation,
        'participationId',participant.id,'stage',stage.stage,'stageId',stage.id,'workspaceId',stage.provider_workspace_id,'providerAccountId',participant.provider_account_id,
        'providerCampaignId',stage.provider_campaign_id,'profileUrl',participant.profile_url,'memberId',participant.member_id,
        'specification',pg_catalog.jsonb_build_object('stage',stage.stage,'campaignName','pv-li-'||stage.stage||'-'||stage.id::text,'providerListId',stage.provider_list_id,
          'externalReference',stage.id::text,'connectionNote',version.connection_note,'recruitingMessage',version.recruiting_message,
          'senderFirstName',stage.fixed_inputs_json->'{sender_first_name}','senderTitle',stage.fixed_inputs_json->'{sender_title}',
          'roleTitle',stage.fixed_inputs_json->'{role_title}','companyName',stage.fixed_inputs_json->'{company_name}'))
      from app.linkedin_stage_participations participant join app.linkedin_campaign_stages stage on stage.id=participant.stage_id
      join app.linkedin_sequence_versions version on version.id=stage.version_id where participant.id=observation_row.participation_id));
  end loop;
  return pg_catalog.jsonb_build_object('outcome','claimed','claims',claims_value);
end
$function$;
comment on function private.claim_linkedin_delivery_observations(integer,uuid,integer) is 'Worker-only. Lease due readback work for acknowledged imports, oldest first with SKIP LOCKED; closed enrollments and work older than 100 days complete without a provider read.';

create function private.settle_linkedin_delivery_observation(p_observation_id uuid,p_claim_token uuid,p_claim_generation bigint,p_result jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  observation_row app.linkedin_delivery_observations%rowtype;
  kind_value text:=p_result->>'kind';
  readback text;
  completion text;
  next_value timestamptz;
  now_value timestamptz;
begin
  if p_observation_id is null or p_claim_token is null or p_claim_generation is null or pg_catalog.jsonb_typeof(p_result) is distinct from 'object'
    or kind_value is null or not private.linkedin_delivery_json_keys(p_result,case kind_value when 'observed' then array['kind','lead'] when 'read_unavailable' then array['kind','errorCode']
      when 'not_visible' then array['kind'] when 'scope_mismatch' then array['kind'] else array['kind','unsupported'] end)
    or (kind_value='observed' and not private.linkedin_delivery_lead_valid(p_result->'lead'))
    or (kind_value='read_unavailable' and coalesce(p_result->>'errorCode','') !~ '^[a-z_]{1,60}$')
  then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into observation_row from app.linkedin_delivery_observations where id=p_observation_id;
  if observation_row.id is null then return '{"outcome":"not_found"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||(select stage.role_id from app.linkedin_campaign_stages stage where stage.id=observation_row.stage_id)::text,0));
  select * into observation_row from app.linkedin_delivery_observations where id=p_observation_id for update;
  if observation_row.claim_token is distinct from p_claim_token or observation_row.claim_generation<>p_claim_generation or observation_row.completed_at is not null then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  if kind_value='observed' then
    readback:=private.apply_linkedin_lead_readback(observation_row.participation_id,p_result->'lead',pg_catalog.gen_random_uuid());
    completion:=case readback when 'accepted' then 'accepted' when 'message_sent' then 'message_sent' when 'scope_mismatch' then 'scope_mismatch' end;
    kind_value:=case when readback='scope_mismatch' then 'scope_mismatch' else 'observed' end;
  elsif kind_value='scope_mismatch' then
    completion:='scope_mismatch';
  end if;
  now_value:=pg_catalog.clock_timestamp();
  next_value:=now_value+case when kind_value='observed' then interval '4 hours' else interval '1 hour' end;
  update app.linkedin_delivery_observations set claim_token=null,lease_expires_at=null,last_result=kind_value,last_settled_at=now_value,next_observe_at=next_value,
    completed_at=case when completion is not null then now_value end,completion_reason=completion,updated_at=now_value where id=observation_row.id;
  return '{"outcome":"settled"}'::jsonb;
end
$function$;
comment on function private.settle_linkedin_delivery_observation(uuid,uuid,bigint,jsonb) is 'Worker-only, fenced on the observation claim. Applies an observed campaign lead with database-clock facts; missing or unreadable leads reschedule and never prove absence; a member mismatch completes for review without changing any action.';

create function private.record_linkedin_control_draft_inactive(p_execution_id uuid,p_claim_token uuid,p_claim_generation bigint) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  execution_row app.linkedin_control_executions%rowtype;
  stage_row app.linkedin_campaign_stages%rowtype;
  fence_value text;
  now_value timestamptz;
begin
  if p_execution_id is null or p_claim_token is null or p_claim_generation is null or p_claim_generation<1 then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select stage.* into stage_row from app.linkedin_control_executions execution join app.linkedin_campaign_stages stage on stage.id=execution.stage_id where execution.id=p_execution_id;
  if stage_row.id is null then return '{"outcome":"not_found"}'::jsonb; end if;
  -- The Start mark's lock order: no Start can become possibly sent while this decides.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authority:'||stage_row.physical_sender_id::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||stage_row.role_id::text,0));
  execution_row:=private.linkedin_control_locked_execution(p_execution_id);
  fence_value:=private.linkedin_control_fence_outcome(execution_row,p_claim_token,p_claim_generation);
  if fence_value<>'held' then return pg_catalog.jsonb_build_object('outcome',fence_value); end if;
  if execution_row.operation<>'pause_campaign' or execution_row.state<>'claimed' or execution_row.possible_dispatch_at is not null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  -- Provena is the only starter. Once a Start may have been sent the campaign
  -- may be running whatever a read said, so the worker pauses it at HeyReach.
  if exists(select 1 from app.linkedin_delivery_dispatches dispatch where dispatch.stage_id=execution_row.stage_id and dispatch.operation='start' and dispatch.possible_dispatch_at is not null)
  then return '{"outcome":"start_possible"}'::jsonb; end if;
  now_value:=pg_catalog.clock_timestamp();
  insert into app.linkedin_control_observations(execution_id,claim_generation,kind,campaign_status,lead_status,reason_code)
  values(execution_row.id,execution_row.claim_generation,'readback','DRAFT',null,null);
  update app.linkedin_control_executions set state='observed_inactive',unknown_reason=null,operator_reason=null,observed_at=now_value,observed_campaign_status='DRAFT',
    claim_token=null,lease_expires_at=null,revision=revision+1,updated_at=pg_catalog.transaction_timestamp()
  where id=execution_row.id;
  return '{"outcome":"recorded","state":"observed_inactive"}'::jsonb;
end
$function$;
comment on function private.record_linkedin_control_draft_inactive(uuid,uuid,bigint) is 'Worker-only, fenced on the live pause claim before any provider call. After the worker read the campaign as DRAFT, and while no Start for the stage was ever possibly sent, records the pause observed inactive with no Pause request: HeyReach refuses to pause a draft, and a draft sends nothing. The local pause keeps refusing Start until Resume, and a Resume of a pause that never reached HeyReach does not hold the stage. Otherwise answers start_possible and the worker pauses at HeyReach.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.guard_linkedin_action_identity()',
    'private.capture_outreach_contact_history()',
    'private.guard_linkedin_delivery_dispatch()',
    'private.guard_linkedin_delivery_observation()',
    'private.linkedin_delivery_now_iso()',
    'private.linkedin_delivery_subject_evidence(uuid,jsonb)',
    'private.linkedin_provider_gate_retry_at(uuid,text,boolean)',
    'private.linkedin_action_budget_available(uuid,text)',
    'private.linkedin_delivery_dispatch_refusal(app.linkedin_delivery_dispatches)',
    'private.linkedin_delivery_scope_refusal(uuid,uuid,text)',
    'private.ensure_linkedin_dispatch_reservation(app.linkedin_delivery_dispatches)',
    'private.linkedin_delivery_claim_json(uuid)',
    'private.release_lapsed_linkedin_delivery_dispatches(uuid[])',
    'private.linkedin_start_scope(uuid)',
    'private.linkedin_delivery_recipients_held(uuid[])',
    'private.linkedin_import_is_reofferable(uuid)',
    'private.note_linkedin_start_blocked(uuid,text)',
    'private.linkedin_delivery_head_stopped(uuid,uuid)',
    'private.linkedin_stage_start_in_flight(uuid)',
    'private.linkedin_stage_takes_imports(uuid)',
    'private.linkedin_stage_import_count(uuid)',
    'private.linkedin_delivery_recipient_refusal(uuid)',
    'private.outreach_conflict_reasons(uuid,uuid,uuid[])',
    'private.linkedin_delivery_scope_holds(uuid[],boolean)',
    'private.linkedin_delivery_recipients_stopped(uuid[])',
    'private.skip_linkedin_delivery_head(uuid,text)',
    'private.create_linkedin_import_dispatch(uuid,uuid,text,uuid,integer,uuid)',
    'private.claim_linkedin_delivery_slots(integer,uuid,integer,text)',
    'private.linkedin_delivery_locked_dispatch(uuid,uuid,bigint,boolean)',
    'private.defer_linkedin_delivery_dispatch(uuid,text,timestamptz)',
    'private.refuse_linkedin_delivery_dispatch(uuid,text)',
    'private.admit_linkedin_delivery_effect(uuid,uuid,bigint,uuid)',
    'private.mark_linkedin_delivery_dispatching(uuid,uuid,bigint,uuid,text)',
    'private.apply_linkedin_lead_readback(uuid,jsonb,uuid)',
    'private.linkedin_delivery_lead_valid(jsonb)',
    'private.record_linkedin_delivery_result(uuid,uuid,bigint,jsonb)',
    'private.claim_linkedin_delivery_observations(integer,uuid,integer)',
    'private.settle_linkedin_delivery_observation(uuid,uuid,bigint,jsonb)',
    'private.record_linkedin_control_draft_inactive(uuid,uuid,bigint)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.claim_linkedin_delivery_slots(integer,uuid,integer,text),private.admit_linkedin_delivery_effect(uuid,uuid,bigint,uuid),
  private.mark_linkedin_delivery_dispatching(uuid,uuid,bigint,uuid,text),private.record_linkedin_delivery_result(uuid,uuid,bigint,jsonb),
  private.claim_linkedin_delivery_observations(integer,uuid,integer),private.settle_linkedin_delivery_observation(uuid,uuid,bigint,jsonb),
  private.record_linkedin_control_draft_inactive(uuid,uuid,bigint) to provena_worker;

create function private.load_linkedin_delivery_status(p_company_id uuid,p_physical_sender_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare budget_day_value date:=private.linkedin_budget_day(pg_catalog.clock_timestamp());
begin
  if p_company_id is null or p_physical_sender_id is null then return '{"outcome":"invalid_input"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('outcome','loaded','budgetDay',budget_day_value,
    'stages',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('stageId',stage.id,'roleId',stage.role_id,'stage',stage.stage,'status',stage.status,
        'reasonCode',stage.last_reason_code,'startBlockedReason',stage.delivery_start_blocked_reason) order by stage.created_at,stage.id)
      from app.linkedin_campaign_stages stage where stage.company_id=p_company_id and stage.physical_sender_id=p_physical_sender_id),'[]'::jsonb),
    'budgets',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('actionKind',budget.action_kind,'cap',budget.cap,'manualReserve',budget.manual_reserve,
        'consumed',budget.consumed,'refunded',budget.refunded) order by budget.action_kind)
      from app.linkedin_sender_action_budgets budget where budget.physical_sender_id=p_physical_sender_id and budget.budget_day=budget_day_value),'[]'::jsonb),
    'dispatches',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('effectKind',grouped.effect_kind,'state',grouped.state,'count',grouped.total) order by grouped.effect_kind,grouped.state)
      from (select dispatch.effect_kind,dispatch.state,pg_catalog.count(*)::integer as total from app.linkedin_delivery_dispatches dispatch
        where dispatch.company_id=p_company_id and dispatch.physical_sender_id=p_physical_sender_id group by dispatch.effect_kind,dispatch.state) grouped),'[]'::jsonb));
end
$function$;
comment on function private.load_linkedin_delivery_status(uuid,uuid) is 'Operator-only read for one Company and sender: each stage''s status, reason and Start-blocked reason, today''s Toronto budget use, and dispatch counts by kind and state. Identifiers, codes and counts only; no recipient, copy or credential.';
revoke all on function private.load_linkedin_delivery_status(uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.load_linkedin_delivery_status(uuid,uuid) to provena_release_operator;

do $check$
begin
  if pg_catalog.to_regprocedure('private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)') is null
    or pg_catalog.to_regprocedure('private.record_linkedin_delivery_effect_evidence(uuid,bigint,jsonb)') is null
    or pg_catalog.to_regprocedure('private.request_linkedin_stage_for_enrollment(uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.outreach_conflict_reason(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.reserve_linkedin_action_budget(uuid,text,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.refund_linkedin_action_reservation(uuid,text)') is null
    or not exists(select 1 from pg_catalog.pg_trigger trigger_row where trigger_row.tgname='linkedin_actions_contact_history' and trigger_row.tgrelid='app.linkedin_enrollment_actions'::pg_catalog.regclass)
    or not pg_catalog.has_function_privilege('provena_worker','private.mark_linkedin_delivery_dispatching(uuid,uuid,bigint,uuid,text)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.claim_linkedin_delivery_slots(integer,uuid,integer,text)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker','private.claim_linkedin_delivery_slots(integer,uuid,integer,text)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker','private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)','EXECUTE')
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)'::pg_catalog.regprocedure),'subject.operation=''import'' and subject.possible_dispatch_at is not null')=0
    or coalesce(pg_catalog.strpos(pg_catalog.pg_get_indexdef(pg_catalog.to_regclass('app.linkedin_delivery_effect_subjects_start_key')),'possible_dispatch_at IS NOT NULL'),0)=0
    or pg_catalog.has_function_privilege('provena_worker','private.linkedin_delivery_dispatch_refusal(app.linkedin_delivery_dispatches)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_release_operator','private.admit_linkedin_delivery_effect(uuid,uuid,bigint,uuid)','EXECUTE')
    or pg_catalog.has_table_privilege('provena_worker','app.linkedin_delivery_dispatches','SELECT')
  then raise exception 'LinkedIn delivery dispatch objects or grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261127081600','20261127081500',null);
reset search_path;
reset role;
commit;
