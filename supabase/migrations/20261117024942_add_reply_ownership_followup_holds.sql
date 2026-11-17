begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

create table app.reply_ownership_hold_obligations (
  message_id uuid not null,
  sequence_enrollment_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  resolved_at timestamptz,
  resolved_by_member_id uuid,
  constraint reply_ownership_hold_obligations_pkey primary key(message_id,sequence_enrollment_id),
  constraint reply_ownership_hold_obligations_message_fkey foreign key(message_id)
    references app.replies(message_id) on delete restrict,
  constraint reply_ownership_hold_obligations_enrollment_fkey foreign key(sequence_enrollment_id)
    references app.sequence_enrollments(id) on delete restrict,
  constraint reply_ownership_hold_obligations_member_fkey foreign key(resolved_by_member_id)
    references app.members(id) on delete restrict,
  constraint reply_ownership_hold_obligations_resolution_check check(
    (resolved_at is null)=(resolved_by_member_id is null))
);
create index reply_ownership_hold_obligations_pending_idx
  on app.reply_ownership_hold_obligations(sequence_enrollment_id,message_id)
  where resolved_at is null;
comment on table app.reply_ownership_hold_obligations is
  'One ambiguous inbound reply obligation for each plausible live historical enrollment. Triage resolves only its own reply; a separate explicit Resume is required to clear the aggregate enrollment hold.';
alter table app.reply_ownership_hold_obligations enable row level security;
revoke all on app.reply_ownership_hold_obligations from public, anon, authenticated,
  service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
  provena_release_operator, provena_backup;
grant select on app.reply_ownership_hold_obligations to provena_backup;
create policy backup_select on app.reply_ownership_hold_obligations
  for select to provena_backup using(true);

create function private.guard_reply_ownership_hold_obligation()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='23514',message='Reply ownership obligations are append-only.';
  end if;
  if new.message_id is distinct from old.message_id
    or new.sequence_enrollment_id is distinct from old.sequence_enrollment_id
    or new.created_at is distinct from old.created_at
    or (old.resolved_at is not null and (new.resolved_at is distinct from old.resolved_at
      or new.resolved_by_member_id is distinct from old.resolved_by_member_id)) then
    raise exception using errcode='23514',message='Reply ownership obligation evidence is immutable.';
  end if;
  return new;
end
$function$;
create trigger reply_ownership_hold_obligations_immutable
  before update or delete on app.reply_ownership_hold_obligations
  for each row execute function private.guard_reply_ownership_hold_obligation();
comment on function private.guard_reply_ownership_hold_obligation() is
  'Retains immutable per-reply hold evidence and a set-once human resolution.';

alter table app.enrollment_holds drop constraint enrollment_holds_cause_check;
alter table app.enrollment_holds add constraint enrollment_holds_cause_check check(cause in(
  'suppression','manual','archive','mailbox_unusable','mailbox_health','replied_on_other_role',
  'reply_ownership_ambiguous'));
alter table app.enrollment_control_transitions drop constraint enrollment_control_transitions_cause_check;
alter table app.enrollment_control_transitions add constraint enrollment_control_transitions_cause_check check(cause in(
  'suppression','manual','archive','reply','mailbox_unusable','mailbox_health','replied_on_other_role',
  'reply_ownership_ambiguous'));

-- The writer must take these parents before its observation, reply and thread.
-- The Company lock also fences a new ownership claim while the candidate set is read.
create function private.lock_reply_ownership_scope(p_observation_id uuid,p_sender_address text)
returns void language plpgsql volatile security definer set search_path='' as $function$
declare observation_row app.sending_observations; ids uuid[];
begin
  select * into observation_row from app.sending_observations where id=p_observation_id;
  if observation_row.id is null then return; end if;
  perform 1 from app.provider_connections where id=observation_row.provider_connection_id for no key update;
  perform 1 from app.companies c where c.id in (
    select i.company_id from app.sending_inboxes i
    where i.provider_connection_id=observation_row.provider_connection_id
      and private.normalize_email(i.email::text)=observation_row.observed_mailbox_address)
    order by c.id for no key update;
  select pg_catalog.array_agg(candidate.sequence_enrollment_id order by candidate.sequence_enrollment_id)
    into ids from private.reply_ownership_candidates(observation_row.provider_connection_id,
      observation_row.observed_mailbox_address,observation_row.observed_lead_email,p_sender_address) candidate;
  if coalesce(pg_catalog.cardinality(ids),0)=0 then return; end if;
  perform 1 from app.roles r where r.id in (
    select m.role_id from app.campaign_memberships m join app.sequence_enrollments e on e.campaign_membership_id=m.id
    where e.id=any(ids)) order by r.id for no key update;
  perform 1 from app.campaigns c where c.id in (
    select m.campaign_id from app.campaign_memberships m join app.sequence_enrollments e on e.campaign_membership_id=m.id
    where e.id=any(ids)) order by c.id for no key update;
  perform 1 from app.provider_campaigns p where p.id in (
    select o.provider_campaign_id from app.sending_address_ownership o where o.sequence_enrollment_id=any(ids))
    order by p.id for update;
  perform 1 from app.people p where p.id in (
    select e.person_id from app.sequence_enrollments e where e.id=any(ids)) order by p.id for no key update;
  perform 1 from app.sending_domains d where d.id in (
    select i.sending_domain_id from app.sending_inboxes i join app.sequence_enrollments e on e.sending_inbox_id=i.id
    where e.id=any(ids)) order by d.id for no key update;
  perform 1 from app.sending_inboxes i where i.id in (
    select e.sending_inbox_id from app.sequence_enrollments e where e.id=any(ids)) order by i.id for no key update;
  perform 1 from app.sending_address_ownership o where o.sequence_enrollment_id=any(ids)
    order by o.id for no key update;
  perform 1 from app.candidacies c where c.id in (
    select e.candidacy_id from app.sequence_enrollments e where e.id=any(ids)) order by c.id for update;
  perform 1 from app.contact_methods c where c.id in (
    select e.contact_method_id from app.sequence_enrollments e where e.id=any(ids)) order by c.id for update;
  perform 1 from app.campaign_memberships m where m.id in (
    select e.campaign_membership_id from app.sequence_enrollments e where e.id=any(ids)) order by m.id for update;
  perform 1 from app.sequence_enrollments e where e.id=any(ids) order by e.id for update;
  perform 1 from app.sequence_step_executions e where e.sequence_enrollment_id=any(ids) order by e.id for update;
end
$function$;
comment on function private.lock_reply_ownership_scope(uuid,text) is
  'Locks all plausible historical reply owners in canonical parent-to-descendant order before the ownerless writer takes its observation lock. Does not assign ownership.';

create function private.apply_reply_ownership_holds(p_message_id uuid,p_correlation_id uuid)
returns void language plpgsql volatile security definer set search_path='' as $function$
declare observation_row app.sending_observations; from_address text; ids uuid[];
  enrollment_row record; open_control app.enrollment_control_transitions;
  transition_id uuid; generation_value bigint;
begin
  select o.* into observation_row from app.replies r join app.sending_observations o on o.id=r.sending_observation_id
    where r.message_id=p_message_id and r.match_status='unmatched' and o.sequence_enrollment_id is null;
  if observation_row.id is null then return; end if;
  select address_snapshot into from_address from app.message_participants
    where message_id=p_message_id and role='from' order by ordinal limit 1;
  select pg_catalog.array_agg(candidate.sequence_enrollment_id order by candidate.sequence_enrollment_id)
    into ids from private.reply_ownership_candidates(observation_row.provider_connection_id,
      observation_row.observed_mailbox_address,observation_row.observed_lead_email,from_address) candidate;
  if coalesce(pg_catalog.cardinality(ids),0)=0 then return; end if;
  for enrollment_row in
    select e.*,m.role_id,m.campaign_id,o.provider_campaign_id
    from app.sequence_enrollments e join app.campaign_memberships m on m.id=e.campaign_membership_id
    join app.sending_address_ownership o on o.sequence_enrollment_id=e.id
    where e.id=any(ids) and e.status in('pending','active','stopping','paused') order by e.id
  loop
    insert into app.reply_ownership_hold_obligations(message_id,sequence_enrollment_id)
      values(p_message_id,enrollment_row.id) on conflict do nothing;
    if not found then continue; end if;
    insert into app.enrollment_holds(sequence_enrollment_id,company_id,campaign_membership_id,cause,
      applied_by_actor_kind,applied_by_provider_connection_id)
      values(enrollment_row.id,enrollment_row.company_id,enrollment_row.campaign_membership_id,
        'reply_ownership_ambiguous','provider',observation_row.provider_connection_id) on conflict do nothing;
    select * into open_control from app.enrollment_control_transitions
      where sequence_enrollment_id=enrollment_row.id and state in('pending','running','ambiguous')
      order by control_generation desc limit 1;
    transition_id:=null;
    if open_control.id is null then
      select coalesce(pg_catalog.max(control_generation),0)+1 into generation_value
        from app.enrollment_control_transitions where sequence_enrollment_id=enrollment_row.id;
      insert into app.enrollment_control_transitions(sequence_enrollment_id,provider_campaign_id,campaign_id,
        role_id,company_id,campaign_membership_id,person_id,contact_method_id,kind,cause,control_generation,
        desired_target,request_hash,actor_kind,actor_provider_connection_id)
      values(enrollment_row.id,enrollment_row.provider_campaign_id,enrollment_row.campaign_id,
        enrollment_row.role_id,enrollment_row.company_id,enrollment_row.campaign_membership_id,
        enrollment_row.person_id,enrollment_row.contact_method_id,'stop','reply_ownership_ambiguous',
        generation_value,'stopped',pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
          generation_value::text||':stop:reply_ownership_ambiguous','sha256'),'hex'),
        'provider',observation_row.provider_connection_id) returning id into transition_id;
    else
      -- A Resume retains its exact effect claim. The existing compensating-Stop
      -- hooks observe the hold when it releases or settles; no provider stop is claimed here.
      transition_id:=open_control.id;
    end if;
    if not exists(select 1 from app.provider_campaigns campaign
      join app.provider_object_mappings mapping on mapping.id=campaign.provider_mapping_id
        and mapping.provider_connection_id=campaign.provider_connection_id and mapping.object_type='campaign'
      join app.contact_methods contact on contact.id=enrollment_row.contact_method_id
        and contact.person_id=enrollment_row.person_id
      where campaign.id=enrollment_row.provider_campaign_id
        and nullif(pg_catalog.btrim(mapping.external_id),'') is not null
        and nullif(pg_catalog.btrim(contact.normalized_value),'') is not null) then
      perform private.raise_operator_task('sending_attention',
        'enrollment_stop_unscopable:'||enrollment_row.id::text,
        'sequence_enrollment',enrollment_row.id,'provider_scope_missing');
    end if;
    if transition_id is not null then
      perform private.append_enrollment_control_event(transition_id,p_correlation_id);
    end if;
    update app.sequence_step_executions set status='cancelled'
      where sequence_enrollment_id=enrollment_row.id
        and status not in('sent','delivered','bounced','cancelled','failed');
    update app.sequence_enrollments set status='stopping',updated_at=pg_catalog.transaction_timestamp()
      where id=enrollment_row.id and status in('pending','active','paused');
  end loop;
end
$function$;
comment on function private.apply_reply_ownership_holds(uuid,uuid) is
  'After canonical scope locks and a successful ownerless write, holds only plausible live historical owners and queues provider Stop intent. Terminal and unrelated enrollments are untouched.';

create function private.resolve_reply_ownership_hold_obligations(p_message_id uuid,p_member_id uuid)
returns void language plpgsql volatile security definer set search_path='' as $function$
begin
  update app.reply_ownership_hold_obligations set resolved_at=pg_catalog.transaction_timestamp(),
    resolved_by_member_id=p_member_id where message_id=p_message_id and resolved_at is null;
end
$function$;
comment on function private.resolve_reply_ownership_hold_obligations(uuid,uuid) is
  'Called only by successful authenticated Triage decisions. Resolves one reply without clearing holds or resuming any enrollment.';

-- Existing Resume-in-flight reconciliation and compensation use this shared
-- cause resolver. A resolved reply leaves its aggregate hold until explicit Resume.
create or replace function private.enrollment_resume_reply_stop_cause(p_transition_id uuid)
returns text language sql stable security definer set search_path='' as $function$
  select case
    when exists(select 1 from app.enrollment_conversations mapping
      join app.messages message on message.conversation_id=mapping.conversation_id
      join app.replies reply on reply.message_id=message.id
      where mapping.sequence_enrollment_id=transition.sequence_enrollment_id and message.direction='inbound') then 'reply'
    when exists(select 1 from app.enrollment_holds hold
      where hold.sequence_enrollment_id=transition.sequence_enrollment_id
        and hold.cause='replied_on_other_role' and hold.cleared_at is null
        and hold.applied_by_actor_kind='provider') then 'replied_on_other_role'
    when exists(select 1 from app.enrollment_holds hold
      where hold.sequence_enrollment_id=transition.sequence_enrollment_id
        and hold.cause='reply_ownership_ambiguous' and hold.cleared_at is null) then 'reply_ownership_ambiguous'
    else null end
  from app.enrollment_control_transitions transition
  where transition.id=p_transition_id and transition.kind='resume';
$function$;

-- Every clear path obeys the per-reply obligations, including explicit Resume.
create function private.guard_pending_reply_ownership_hold()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  if old.cause='reply_ownership_ambiguous' and old.cleared_at is null and new.cleared_at is not null
    and exists(select 1 from app.reply_ownership_hold_obligations
      where sequence_enrollment_id=old.sequence_enrollment_id and resolved_at is null) then
    raise exception using errcode='23514',message='Reply ownership review is still pending.';
  end if;
  return new;
end
$function$;
create trigger enrollment_holds_reply_ownership_pending before update on app.enrollment_holds
  for each row execute function private.guard_pending_reply_ownership_hold();
comment on function private.guard_pending_reply_ownership_hold() is
  'Prevents any hold-clear path from discarding another unresolved reply obligation.';

DO $patch$
declare definition text; patch record;
begin
  for patch in select * from (values
    ('private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)',
      E'begin\n  select * into observation_row from app.sending_observations',
      E'begin\n  perform private.lock_reply_ownership_scope(p_observation_id,p_sender_address);\n  select * into observation_row from app.sending_observations'),
    ('private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)',
      '  return query select reduced.outcome, reduced.message_id, reduced.handoff_state,',
      E'  if reduced.outcome=\'recorded\' then\n    perform private.apply_reply_ownership_holds(reduced.message_id,p_correlation_id);\n  end if;\n  return query select reduced.outcome, reduced.message_id, reduced.handoff_state,'),
    ('private.link_unmatched_reply(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)',
      '  -- The terminal side is named: the helper itself acts only on live work.',
      E'  perform private.resolve_reply_ownership_hold_obligations(p_reply_message_id,p_actor_member_id);\n\n  -- The terminal side is named: the helper itself acts only on live work.'),
    ('private.link_unmatched_reply(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)',
      '  -- Any outcome, an illegal transition included, is recorded rather than raised.',
      $new$  update app.enrollment_holds hold set cleared_at=pg_catalog.transaction_timestamp(),
    cleared_by_member_id=p_actor_member_id
  where hold.cause='reply_ownership_ambiguous' and hold.cleared_at is null
    and exists(select 1 from app.reply_ownership_hold_obligations obligation
      where obligation.message_id=p_reply_message_id and obligation.sequence_enrollment_id=hold.sequence_enrollment_id)
    and not exists(select 1 from app.reply_ownership_hold_obligations obligation
      where obligation.sequence_enrollment_id=hold.sequence_enrollment_id and obligation.resolved_at is null)
    and exists(select 1 from app.enrollment_holds replacement
      where replacement.sequence_enrollment_id=hold.sequence_enrollment_id
        and replacement.cause='replied_on_other_role' and replacement.cleared_at is null
        and replacement.applied_by_actor_kind='provider');

  -- Any outcome, an illegal transition included, is recorded rather than raised.$new$),
    ('private.dismiss_unmatched_reply(uuid,uuid,uuid,bigint,uuid,uuid,text)',
      '  next_version := private.close_triage_thread_internal(',
      E'  perform private.resolve_reply_ownership_hold_obligations(latest_reply_id,p_actor_member_id);\n\n  next_version := private.close_triage_thread_internal('),
    ('private.resume_enrollment(uuid,uuid,uuid,uuid,uuid)',
      '  select membership.campaign_id,enrollment.sending_inbox_id',
      $new$  perform 1 from app.provider_connections connection
    join app.sequence_enrollments enrollment on enrollment.provider_connection_id=connection.id
    where enrollment.id=p_enrollment_id for no key update of connection;
  perform 1 from app.companies company join app.sequence_enrollments enrollment
    on enrollment.company_id=company.id where enrollment.id=p_enrollment_id for no key update of company;
  perform 1 from app.roles role join app.campaign_memberships membership on membership.role_id=role.id
    join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id
    where enrollment.id=p_enrollment_id for no key update of role;
  select membership.campaign_id,enrollment.sending_inbox_id$new$),
    ('private.resume_enrollment(uuid,uuid,uuid,uuid,uuid)',
      '  select * into hold_row from app.enrollment_holds where sequence_enrollment_id=enrollment_row.id',
      $new$  update app.enrollment_holds hold set cleared_at=pg_catalog.transaction_timestamp(),
    cleared_by_member_id=p_actor_member_id
  where hold.sequence_enrollment_id=enrollment_row.id
    and hold.cause='reply_ownership_ambiguous' and hold.cleared_at is null
    and not exists(select 1 from app.reply_ownership_hold_obligations obligation
      where obligation.sequence_enrollment_id=enrollment_row.id and obligation.resolved_at is null)
    and exists(select 1 from app.enrollment_holds replacement
      where replacement.sequence_enrollment_id=enrollment_row.id
        and replacement.cause='replied_on_other_role' and replacement.cleared_at is null
        and replacement.applied_by_actor_kind='provider')
    and not exists(select 1 from app.enrollment_holds other_hold
      where other_hold.sequence_enrollment_id=enrollment_row.id and other_hold.cleared_at is null
        and other_hold.cause not in ('reply_ownership_ambiguous','replied_on_other_role'));
  select * into hold_row from app.enrollment_holds where sequence_enrollment_id=enrollment_row.id$new$),
    ('private.resume_enrollment(uuid,uuid,uuid,uuid,uuid)',
      $old$hold_row.cause not in ('mailbox_unusable','replied_on_other_role')$old$,
      $new$hold_row.cause not in ('mailbox_unusable','replied_on_other_role','reply_ownership_ambiguous')
    or exists(select 1 from app.reply_ownership_hold_obligations obligation
      where obligation.sequence_enrollment_id=enrollment_row.id and obligation.resolved_at is null)$new$),
    ('private.record_enrollment_control_readback_pre_m13(uuid,uuid,bigint,jsonb,text)',
      $old$          'mailbox_unusable', 'mailbox_health', 'replied_on_other_role'$old$,
      $new$          'mailbox_unusable', 'mailbox_health', 'replied_on_other_role', 'reply_ownership_ambiguous'$new$),
    ('private.load_member_sending_facets(uuid,uuid,uuid,uuid[])',
      $old$'holdId',hold.id,'cause',hold.cause,'appliedAt',hold.applied_at
      ) order by hold.applied_at$old$,
      $new$'holdId',hold.id,'cause',hold.cause,'appliedAt',hold.applied_at
      ) || case when hold.cause='reply_ownership_ambiguous' then pg_catalog.jsonb_build_object(
        'reviewPending',exists(select 1 from app.reply_ownership_hold_obligations obligation
          where obligation.sequence_enrollment_id=enrollment.id and obligation.resolved_at is null))
        else '{}'::jsonb end order by hold.applied_at$new$),
    ('private.enrollment_paused_reason(uuid)',
      $old$      when 'replied_on_other_role' then 5$old$,
      $new$      when 'reply_ownership_ambiguous' then 5
      when 'replied_on_other_role' then 6$new$)
  ) as changes(signature,old_fragment,new_fragment) loop
    definition:=pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure);
    if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,patch.old_fragment,'')))
      /pg_catalog.length(patch.old_fragment)<>1 then
      raise exception 'Reply ownership hold patch requires one exact boundary in %',patch.signature;
    end if;
    execute pg_catalog.replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
end
$patch$;

do $check$
begin
  if pg_catalog.to_regclass('app.reply_ownership_hold_obligations') is null
    or pg_catalog.to_regprocedure('private.queue_reply_stop_after_resume(uuid,boolean)') is null then
    raise exception 'Reply ownership hold prerequisites are missing';
  end if;
end
$check$;
revoke all on function private.guard_reply_ownership_hold_obligation(),
  private.lock_reply_ownership_scope(uuid,text),private.apply_reply_ownership_holds(uuid,uuid),
  private.resolve_reply_ownership_hold_obligations(uuid,uuid),private.guard_pending_reply_ownership_hold(),
  private.enrollment_resume_reply_stop_cause(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261117024942','20261117024942',null);
reset search_path;
reset role;
commit;
