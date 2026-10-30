begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.reconcile_missing_mailbox_sequence_completion(p_observation_id uuid)
returns text language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  matched record;
  transport app.webhook_inbox;
  workspace_id text;
begin
  select * into observation_row from app.sending_observations where id=p_observation_id for update;
  if not found or observation_row.kind <> 'sequence_completed'
    or observation_row.source <> 'webhook'
    or observation_row.observed_mailbox_address is not null
    or observation_row.association_state <> 'conflict'
    or observation_row.conflict_reason <> 'sending_identity_conflict'
    or observation_row.application_state <> 'pending' then
    return 'not_applicable';
  end if;
  select * into transport from app.webhook_inbox where id=observation_row.webhook_inbox_id
    and provider_connection_id=observation_row.provider_connection_id
    and event_type='campaign_completed_for_lead_without_reply' and payload_redacted_at is null;
  if not found then return 'evidence_unavailable'; end if;
  select nullif(config_json->>'workspace_id','') into workspace_id
    from app.provider_connections where id=observation_row.provider_connection_id
      and provider='instantly' and revoked_at is null;
  if not found
    or transport.payload_json->>'event_type' is distinct from 'campaign_completed_for_lead_without_reply'
    or transport.payload_json->>'email_account' is not null
    or pg_catalog.lower(pg_catalog.btrim(transport.payload_json->>'campaign_id')) is distinct from observation_row.observed_provider_campaign_external_id
    or private.normalize_email(transport.payload_json->>'lead_email') is distinct from observation_row.observed_lead_email
    or (transport.payload_json->>'workspace' is not null and pg_catalog.btrim(transport.payload_json->>'workspace') is distinct from workspace_id)
    or pg_catalog.lower(pg_catalog.btrim(transport.payload_json->>'provena_enrollment_id')) is distinct from observation_row.observed_provena_enrollment_id::text then
    return 'identity_conflict';
  end if;
  select * into matched from private.find_enrollment_for_webhook(
    observation_row.provider_connection_id,observation_row.observed_provider_campaign_external_id,
    observation_row.observed_lead_email,observation_row.observed_provena_enrollment_id);
  if matched.outcome is distinct from 'matched' or matched.channel is distinct from 'email'
    or (observation_row.sequence_enrollment_id is not null and observation_row.sequence_enrollment_id <> matched.sequence_enrollment_id) then
    return 'identity_conflict';
  end if;
  -- Historical repair only acknowledges facts whose enrollment already has a
  -- terminal outcome. A provider completion is never substitute send evidence,
  -- and a replied enrollment must retain its reply outcome.
  if not exists(select 1 from app.sequence_enrollments enrollment
    where enrollment.id=matched.sequence_enrollment_id
      and enrollment.status in ('completed_no_response','replied')) then
    return 'completion_unconfirmed';
  end if;
  update app.sending_observations set sequence_enrollment_id=matched.sequence_enrollment_id,
    association_state='attributed', conflict_reason=null where id=p_observation_id;
  perform private.mark_sending_observation_applied(p_observation_id,pg_catalog.transaction_timestamp());
  update app.operator_tasks set status='completed',completed_at=pg_catalog.transaction_timestamp()
    where status='open' and type='provider_failure'
      and dedupe_key='sending_identity_conflict:'||observation_row.webhook_inbox_id::text;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,occurred_at,after_json)
    values('sending.completion_identity_reconciled','sending_observation',p_observation_id,'system',
      observation_row.correlation_id,pg_catalog.transaction_timestamp(),pg_catalog.jsonb_build_object('reason','missing_mailbox_on_terminal_completion'));
  return 'reconciled';
end
$function$;
revoke all on function private.reconcile_missing_mailbox_sequence_completion(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
comment on function private.reconcile_missing_mailbox_sequence_completion(uuid) is
  'Repairs retained mailbox-less completion identity only for uniquely matched completed or replied enrollments. Never changes enrollment status, send evidence, accounting or provider controls.';

do $repair$
declare candidate record;
begin
  for candidate in select id from app.sending_observations
    where kind='sequence_completed' and source='webhook' and observed_mailbox_address is null
      and association_state='conflict' and conflict_reason='sending_identity_conflict'
      and application_state='pending'
  loop
    perform private.reconcile_missing_mailbox_sequence_completion(candidate.id);
  end loop;
end
$repair$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.record_sequence_completed(uuid,uuid,timestamptz,uuid)') is null then
    raise exception 'Sequence completion reducer is missing.';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261027235255','20261021042258',null);
reset search_path;
reset role;
commit;
