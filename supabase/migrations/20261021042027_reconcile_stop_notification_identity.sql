begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create or replace function private.record_stop_echo(
  p_observation_id uuid,
  p_correlation_id uuid)
returns table (
  outcome text,
  enrollment_control_transition_id uuid,
  operator_task_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  transition_row app.enrollment_control_transitions;
  task_id uuid;
begin
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if not found
    or observation_row.kind <> 'stop_echo'
    or observation_row.sequence_enrollment_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  if observation_row.association_state <> 'attributed'
    or observation_row.conflict_reason is not null then
    return query select 'observation_mismatch'::text, null::uuid, null::uuid;
    return;
  end if;

  -- The enrollment's newest control, whatever state it is in. Reading only the
  -- open ones would make a settled control indistinguishable from one that never
  -- existed, and those are the two answers this function exists to separate.
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.sequence_enrollment_id = observation_row.sequence_enrollment_id
    and transition.kind = 'stop'
  order by transition.control_generation desc
  limit 1;

  if not found then
    -- Nobody asked for this stop. Somebody used the provider's own interface,
    -- which is a fact about a human action and evidence for an operator; it is
    -- emphatically not a suppression for this reducer to apply, because the
    -- Company-scoped cascade is a much larger act than one lead being marked.
    task_id := private.raise_operator_task(
      'sending_attention',
      'sending_unrequested_stop_echo:' || p_observation_id::text,
      'sequence_enrollment',
      observation_row.sequence_enrollment_id,
      'sending_unrequested_stop_echo');

    perform private.mark_sending_observation_applied(
      p_observation_id, pg_catalog.transaction_timestamp());

    return query select 'unrequested'::text, null::uuid, task_id;
    return;
  end if;

  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  -- Naming the settled states rather than the live ones, so a control state this
  -- reducer has never heard of reads as still open. An unknown state answered as
  -- settled would report an echo as stale history and lose it.
  return query select
    case when transition_row.state in ('done', 'failed', 'superseded')
      then 'stale_control' else 'matched_open_control' end,
    transition_row.id, null::uuid;
end
$function$;

create function private.reconcile_missing_mailbox_stop_echo(p_observation_id uuid)
returns text language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  matched record;
  transport app.webhook_inbox;
  workspace_id text;
  reduced record;
begin
  select * into observation_row from app.sending_observations where id=p_observation_id for update;
  if not found or observation_row.kind <> 'stop_echo'
    or observation_row.source <> 'webhook'
    or observation_row.observed_mailbox_address is not null
    or observation_row.association_state <> 'conflict'
    or observation_row.conflict_reason <> 'sending_identity_conflict'
    or observation_row.application_state <> 'pending' then
    return 'not_applicable';
  end if;
  select * into transport from app.webhook_inbox where id=observation_row.webhook_inbox_id
    and provider_connection_id=observation_row.provider_connection_id
    and event_type='lead_not_interested' and payload_redacted_at is null;
  if not found then return 'evidence_unavailable'; end if;
  select nullif(config_json->>'workspace_id','') into workspace_id
    from app.provider_connections where id=observation_row.provider_connection_id and provider='instantly';
  if not found
    or transport.payload_json->>'event_type' is distinct from 'lead_not_interested'
    or transport.payload_json->>'email_account' is not null
    or transport.payload_json->>'campaign_id' is distinct from observation_row.observed_provider_campaign_external_id
    or private.normalize_email(transport.payload_json->>'lead_email') is distinct from observation_row.observed_lead_email
    or (transport.payload_json->>'workspace' is not null and pg_catalog.btrim(transport.payload_json->>'workspace') is distinct from workspace_id)
    or (transport.payload_json->>'provena_enrollment_id' is not null and transport.payload_json->>'provena_enrollment_id' is distinct from observation_row.observed_provena_enrollment_id::text) then
    return 'identity_conflict';
  end if;
  select * into matched from private.find_enrollment_for_webhook(
    observation_row.provider_connection_id,observation_row.observed_provider_campaign_external_id,
    observation_row.observed_lead_email,observation_row.observed_provena_enrollment_id);
  if matched.outcome is distinct from 'matched' or matched.channel is distinct from 'email'
    or (observation_row.sequence_enrollment_id is not null and observation_row.sequence_enrollment_id <> matched.sequence_enrollment_id) then
    return 'identity_conflict';
  end if;
  if not exists(select 1 from app.enrollment_control_transitions control
    where control.sequence_enrollment_id=matched.sequence_enrollment_id
      and control.provider_campaign_id=matched.provider_campaign_id
      and control.kind='stop' and control.cause='reply'
      and control.state='done' and control.resolution='confirmed'
      and control.readback_at is not null and control.readback_at <= observation_row.occurred_at
      and control.observed_lead_state='stopped') then
    return 'stop_unconfirmed';
  end if;
  update app.sending_observations set sequence_enrollment_id=matched.sequence_enrollment_id,
    association_state='attributed', conflict_reason=null where id=p_observation_id;
  select * into reduced from private.record_stop_echo(p_observation_id,observation_row.correlation_id);
  if reduced.outcome not in ('stale_control','matched_open_control') then
    raise exception 'stop_echo_reconciliation_refused';
  end if;
  update app.operator_tasks set status='completed',completed_at=pg_catalog.transaction_timestamp()
    where status='open' and type='provider_failure'
      and dedupe_key='sending_identity_conflict:'||observation_row.webhook_inbox_id::text;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,occurred_at,after_json)
    values('sending.stop_echo_identity_reconciled','sending_observation',p_observation_id,'system',
      observation_row.correlation_id,pg_catalog.transaction_timestamp(),pg_catalog.jsonb_build_object('reason','missing_mailbox_on_confirmed_reply_stop'));
  return 'reconciled';
end
$function$;
revoke all on function private.reconcile_missing_mailbox_stop_echo(uuid) from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;
comment on function private.reconcile_missing_mailbox_stop_echo(uuid) is
  'Repairs only retained mailbox-less stop notifications with unique identity and a prior confirmed reply-stop readback; never changes enrollments, controls or send accounting.';

do $repair$
declare candidate record;
begin
  for candidate in select id from app.sending_observations
    where kind='stop_echo' and source='webhook' and observed_mailbox_address is null
      and association_state='conflict' and conflict_reason='sending_identity_conflict'
      and application_state='pending'
  loop
    perform private.reconcile_missing_mailbox_stop_echo(candidate.id);
  end loop;
end
$repair$;

do $check$ begin
 if pg_catalog.to_regprocedure('private.record_stop_echo(uuid,uuid)') is null then raise exception 'stop_echo_reducer_missing'; end if;
end $check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values ('20261021042027','20261021003753',null);
reset search_path;
reset role;
commit;
