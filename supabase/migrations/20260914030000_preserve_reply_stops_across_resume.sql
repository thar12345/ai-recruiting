begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260914030000','20260908022000',null);

-- A reply and its cross-Role hold are already durable. They also prove that an
-- older Resume owes a Stop, without adding a second mutable safety flag. A
-- system-restored hold after an ordinary failed Resume is not a new reply.
create function private.enrollment_resume_reply_stop_cause(p_transition_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  select case
    when exists (
      select 1 from app.enrollment_conversations mapping
      join app.messages message on message.conversation_id=mapping.conversation_id
      join app.replies reply on reply.message_id=message.id
      where mapping.sequence_enrollment_id=transition.sequence_enrollment_id
        and message.direction='inbound'
    ) then 'reply'
    when exists (
      select 1 from app.enrollment_holds hold
      where hold.sequence_enrollment_id=transition.sequence_enrollment_id
        and hold.cause='replied_on_other_role' and hold.cleared_at is null
        and hold.applied_by_actor_kind='provider'
    ) then 'replied_on_other_role'
    else null end
  from app.enrollment_control_transitions transition
  where transition.id=p_transition_id and transition.kind='resume';
$function$;

-- Called only inside the provider-campaign owner lane, never from the
-- Person-wide reply cascade, which may hold enrollments on other campaigns.
-- A dispatched Resume keeps its exact claim until its caller finishes or its
-- readback settles. Pre-dispatch recovery can retire an expired/queued Resume.
create function private.queue_reply_stop_after_resume(
  p_transition_id uuid,p_dispatch_finished boolean)
returns uuid language plpgsql volatile security definer set search_path = '' as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  enrollment_row app.sequence_enrollments%rowtype;
  cause_value text; next_generation bigint; stop_id uuid;
begin
  select * into transition_row from app.enrollment_control_transitions
  where id=p_transition_id;
  if transition_row.id is null or transition_row.kind<>'resume' then return null; end if;
  perform 1 from app.provider_campaigns
  where id=transition_row.provider_campaign_id for no key update;
  select * into enrollment_row from app.sequence_enrollments
  where id=transition_row.sequence_enrollment_id for update;
  select * into transition_row from app.enrollment_control_transitions
  where id=p_transition_id for update;
  cause_value:=private.enrollment_resume_reply_stop_cause(p_transition_id);
  if cause_value is null or exists (
    select 1 from app.enrollment_control_transitions successor
    where successor.sequence_enrollment_id=transition_row.sequence_enrollment_id
      and successor.control_generation>transition_row.control_generation
  ) then return null; end if;
  if not p_dispatch_finished and (
    transition_row.dispatched_at is not null
    or (transition_row.claim_token is not null
      and transition_row.lease_expires_at>pg_catalog.clock_timestamp())
  ) then return null; end if;
  -- A stale token/generation refusal can return before settlement. It is not
  -- permission to retire the live owner's effect or append its compensation.
  if p_dispatch_finished and transition_row.claim_token is not null then return null; end if;

  if transition_row.state not in ('done','failed','superseded') then
    update app.enrollment_control_transitions set state='superseded',
      resolution=case when dispatched_at is null then 'not_dispatched' else 'unconfirmed' end,
      settled_at=pg_catalog.transaction_timestamp(),claimed_by=null,claim_token=null,
      lease_expires_at=null,owner_claim_generation=null,effect_claim_token=null,
      effect_claim_generation=null,claim_mode=null
    where id=p_transition_id;
  end if;
  next_generation:=transition_row.control_generation+1;
  insert into app.enrollment_control_transitions(
    sequence_enrollment_id,provider_campaign_id,campaign_id,role_id,company_id,
    campaign_membership_id,person_id,contact_method_id,kind,cause,
    control_generation,desired_target,request_hash,actor_kind)
  values(transition_row.sequence_enrollment_id,transition_row.provider_campaign_id,
    transition_row.campaign_id,transition_row.role_id,transition_row.company_id,
    transition_row.campaign_membership_id,transition_row.person_id,
    transition_row.contact_method_id,'stop',cause_value,next_generation,'stopped',
    pg_catalog.encode(extensions.digest(transition_row.sequence_enrollment_id::text||':'||
      next_generation::text||':stop:'||cause_value,'sha256'),'hex'),'system')
  returning id into stop_id;
  update app.sequence_enrollments set
    status=case when status in ('pending','active','paused','stopping')
      then 'stopping'::app.sequence_status else status end,
    mailbox_health_stop_owed_at=null,updated_at=pg_catalog.transaction_timestamp()
  where id=enrollment_row.id;
  perform private.append_enrollment_control_event(stop_id,pg_catalog.gen_random_uuid());
  return stop_id;
end
$function$;

create function private.patch_reply_resume_function(
  p_function pg_catalog.regprocedure,p_old text,p_new text)
returns void language plpgsql set search_path = '' as $function$
declare definition text;
begin
  definition:=pg_catalog.pg_get_functiondef(p_function);
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,p_old,'')))
    /pg_catalog.length(p_old)<>1 then
    raise exception 'Reply/Resume repair requires one exact match in %',p_function;
  end if;
  execute pg_catalog.replace(definition,p_old,p_new);
end
$function$;

select private.patch_reply_resume_function(
  'private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)',
  $old$'pending', 'dispatching', 'awaiting_confirmation', 'ambiguous'$old$,
  $new$'pending', 'running', 'ambiguous'$new$);

select private.patch_reply_resume_function(
  'private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer)',
  $old$  return query select * from private.claim_enrollment_control_request_pre_m13($old$,
  $new$  if p_owner_token is not null and p_effect_token is not null
    and nullif(pg_catalog.btrim(p_worker_id),'') is not null
    and p_lease_seconds between 30 and 300 then
    perform private.queue_reply_stop_after_resume(p_transition_id,false);
  end if;
  return query select * from private.claim_enrollment_control_request_pre_m13($new$);

-- The exception exists for readback only: the dispatch door below refuses a
-- reply-obstructed Resume even when a dispatched predecessor must reconcile.
select private.patch_reply_resume_function(
  'private.enrollment_resume_is_eligible(uuid)',
  $old$  select private.enrollment_resume_is_eligible_pre_m13(p_transition_id)$old$,
  $new$  select (private.enrollment_resume_reply_stop_cause(p_transition_id) is not null
      and exists(select 1 from app.enrollment_control_transitions transition
        where transition.id=p_transition_id and transition.dispatched_at is not null
          and transition.state not in ('done','failed','superseded')))
    or private.enrollment_resume_is_eligible_pre_m13(p_transition_id)$new$);

select private.patch_reply_resume_function(
  'private.mark_enrollment_control_request_dispatched_pre_m13(uuid,uuid)',
  $old$    and not private.enrollment_resume_is_eligible(transition_row.id) then$old$,
  $new$    and (private.enrollment_resume_reply_stop_cause(transition_row.id) is not null
      or not private.enrollment_resume_is_eligible(transition_row.id)) then$new$);

select private.patch_reply_resume_function(
  'private.mark_enrollment_control_request_dispatched_pre_m13(uuid,uuid)',
  $old$    return 'ineligible';$old$,
  $new$    perform private.queue_reply_stop_after_resume(p_transition_id,true);
    return 'ineligible';$new$);

select private.patch_reply_resume_function(
  'private.release_enrollment_control_request(uuid,uuid)',
  $old$  return result_value;$old$,
  $new$  if result_value='released' then
    perform private.queue_reply_stop_after_resume(p_transition_id,true);
  end if;
  return result_value;$new$);

select private.patch_reply_resume_function(
  'private.record_enrollment_control_readback(uuid,uuid,bigint,jsonb,text)',
  $old$  return query select settled.outcome,settled.unconfirmed_attempts;$old$,
  $new$  if settled.outcome in ('resumed','stale_generation','unconfirmed')
    and p_control_generation=transition_row.control_generation then
    perform private.queue_reply_stop_after_resume(p_transition_id,true);
  end if;
  return query select settled.outcome,settled.unconfirmed_attempts;$new$);

select private.patch_reply_resume_function(
  'private.record_enrollment_control_failure(uuid,uuid,text,boolean)',
  $old$  return result_value;$old$,
  $new$  if result_value in ('operator_required','retry') then
    perform private.queue_reply_stop_after_resume(p_transition_id,true);
  end if;
  return result_value;$new$);

drop function private.patch_reply_resume_function(pg_catalog.regprocedure,text,text);
revoke all on function private.enrollment_resume_reply_stop_cause(uuid),
  private.queue_reply_stop_after_resume(uuid,boolean)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

reset search_path;
reset role;
commit;
