begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

create table app.sending_history_corrections (
  observation_id uuid not null,
  canonical_observation_id uuid not null,
  duplicate_message_id uuid not null,
  canonical_message_id uuid not null,
  ledger_id uuid not null,
  sent_count_before integer not null,
  sent_count_after integer not null,
  actor_member_id uuid not null,
  actor_auth_user_id uuid not null,
  correlation_id uuid not null,
  recorded_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint sending_history_corrections_pkey primary key (observation_id),
  constraint sending_history_corrections_duplicate_message_key unique (duplicate_message_id),
  constraint sending_history_corrections_observation_fkey foreign key (observation_id)
    references app.sending_observations(id) on delete restrict,
  constraint sending_history_corrections_canonical_observation_fkey foreign key (canonical_observation_id)
    references app.sending_observations(id) on delete restrict,
  constraint sending_history_corrections_duplicate_message_fkey foreign key (duplicate_message_id)
    references app.messages(id) on delete restrict,
  constraint sending_history_corrections_canonical_message_fkey foreign key (canonical_message_id)
    references app.messages(id) on delete restrict,
  constraint sending_history_corrections_ledger_fkey foreign key (ledger_id)
    references app.mailbox_send_ledger(id) on delete restrict,
  constraint sending_history_corrections_actor_fkey foreign key (actor_member_id)
    references app.members(id) on delete restrict,
  constraint sending_history_corrections_count_check check (
    sent_count_before > 0 and sent_count_after = sent_count_before - 1),
  constraint sending_history_corrections_identity_check check (
    observation_id <> canonical_observation_id and duplicate_message_id <> canonical_message_id)
);
comment on table app.sending_history_corrections is
  'Immutable operator receipts excluding a proven duplicate callback from sending projections and reversing its one ledger debit. Original observations, messages and delivery evidence remain intact.';
create index sending_history_corrections_canonical_observation_idx
  on app.sending_history_corrections(canonical_observation_id);
alter table app.sending_history_corrections enable row level security;
revoke all on app.sending_history_corrections from public, anon, authenticated,
  service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
  provena_release_operator, provena_backup, provena_dataset_reader;
grant select on app.sending_history_corrections to provena_backup;
create policy backup_select on app.sending_history_corrections for select to provena_backup using (true);
create trigger sending_history_corrections_immutable before update or delete on app.sending_history_corrections
  for each row execute function private.reject_immutable_product_row();

create function private.correct_duplicate_physical_send_history(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_observation_id uuid,
  p_canonical_observation_id uuid, p_duplicate_message_id uuid, p_canonical_message_id uuid,
  p_ledger_id uuid, p_expected_sent_count integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  duplicate_observation app.sending_observations%rowtype;
  canonical_observation app.sending_observations%rowtype;
  enrollment app.sequence_enrollments%rowtype;
  duplicate_message app.messages%rowtype;
  canonical_message app.messages%rowtype;
  ledger app.mailbox_send_ledger%rowtype;
  receipt app.sending_history_corrections%rowtype;
  evidence app.sending_outbound_evidence_acknowledgements%rowtype;
  actual_count bigint;
  policy_zone text;
begin
  perform 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active' for share;
  if not found then return '{"schemaVersion":1,"outcome":"refused"}'; end if;
  if p_correlation_id is null or p_expected_sent_count is null or p_expected_sent_count < 1 then
    return '{"schemaVersion":1,"outcome":"refused"}';
  end if;
  select * into duplicate_observation from app.sending_observations where id = p_observation_id;
  if duplicate_observation.id is null then return '{"schemaVersion":1,"outcome":"refused"}'; end if;

  -- Use the reducer's lock order so correction and ordinary attribution serialize.
  perform 1 from app.candidacies candidacy join app.sequence_enrollments candidate
    on candidate.candidacy_id = candidacy.id
    where candidate.id = duplicate_observation.sequence_enrollment_id for key share of candidacy;
  perform 1 from app.campaign_memberships membership join app.sequence_enrollments candidate
    on candidate.campaign_membership_id = membership.id
    where candidate.id = duplicate_observation.sequence_enrollment_id for update of membership;
  select * into enrollment from app.sequence_enrollments
    where id = duplicate_observation.sequence_enrollment_id for update;
  perform 1 from app.sending_observations where id in (p_observation_id, p_canonical_observation_id)
    order by id for update;
  select * into duplicate_observation from app.sending_observations where id = p_observation_id;
  select * into canonical_observation from app.sending_observations where id = p_canonical_observation_id;
  select * into receipt from app.sending_history_corrections where observation_id = p_observation_id;
  if receipt.observation_id is not null then
    if receipt.canonical_observation_id is distinct from p_canonical_observation_id
      or receipt.duplicate_message_id is distinct from p_duplicate_message_id
      or receipt.canonical_message_id is distinct from p_canonical_message_id
      or receipt.ledger_id is distinct from p_ledger_id
      or receipt.sent_count_before is distinct from p_expected_sent_count
      or receipt.actor_member_id <> p_actor_member_id or receipt.actor_auth_user_id <> p_actor_auth_user_id
      or receipt.correlation_id <> p_correlation_id then
      return '{"schemaVersion":1,"outcome":"refused"}';
    end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'observationId',receipt.observation_id,'ledgerId',receipt.ledger_id,
      'sentCountBefore',receipt.sent_count_before,'sentCountAfter',receipt.sent_count_after);
  end if;

  if enrollment.id is null or enrollment.channel <> 'email' or canonical_observation.id is null
    or duplicate_observation.id = canonical_observation.id
    or duplicate_observation.source <> 'webhook' or canonical_observation.source <> 'reconcile'
    or duplicate_observation.kind <> 'send' or canonical_observation.kind <> 'send'
    or duplicate_observation.application_state <> 'applied' or canonical_observation.application_state <> 'applied'
    or duplicate_observation.association_state <> 'attributed' or canonical_observation.association_state <> 'attributed'
    or duplicate_observation.provider_resource_type is distinct from 'email'
    or canonical_observation.provider_resource_type is distinct from 'email'
    or duplicate_observation.provider_resource_id is null
    or duplicate_observation.provider_resource_id is distinct from canonical_observation.provider_resource_id
    or duplicate_observation.provider_connection_id is distinct from enrollment.provider_connection_id
    or canonical_observation.provider_connection_id is distinct from enrollment.provider_connection_id
    or canonical_observation.sequence_enrollment_id is distinct from enrollment.id
    or duplicate_observation.observed_provider_campaign_external_id is null
    or duplicate_observation.observed_provider_campaign_external_id is distinct from canonical_observation.observed_provider_campaign_external_id
    or duplicate_observation.observed_mailbox_address is null
    or duplicate_observation.observed_mailbox_address is distinct from canonical_observation.observed_mailbox_address
    or duplicate_observation.observed_lead_email is null
    or duplicate_observation.observed_lead_email is distinct from canonical_observation.observed_lead_email
    or pg_catalog.abs(extract(epoch from (duplicate_observation.occurred_at - canonical_observation.occurred_at))) > 60
    or duplicate_observation.sequence_step_execution_id is not null or duplicate_observation.campaign_version_id is not null
    or exists (select 1 from app.sending_history_corrections correction
      where correction.observation_id = canonical_observation.id
        or correction.canonical_observation_id = duplicate_observation.id)
    or exists (select 1 from app.triage_reply_send_history_corrections correction
      where correction.observation_id in (duplicate_observation.id, canonical_observation.id)) then
    return '{"schemaVersion":1,"outcome":"refused"}';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending-physical-email:' || enrollment.provider_connection_id::text || ':' || duplicate_observation.provider_resource_id, 0));

  select * into evidence from app.sending_outbound_evidence_acknowledgements
    where provider_connection_id = enrollment.provider_connection_id
      and provider_resource_id = canonical_observation.provider_resource_id for share;
  if evidence.id is null or evidence.content_redacted_at is not null or evidence.body_unavailable
    or evidence.external_message_id = canonical_observation.provider_resource_id
    or evidence.provider_campaign_external_id is distinct from canonical_observation.observed_provider_campaign_external_id
    or evidence.mailbox_address is distinct from canonical_observation.observed_mailbox_address
    or evidence.recipient_address is distinct from canonical_observation.observed_lead_email
    or evidence.occurred_at is distinct from canonical_observation.occurred_at
    or evidence.observation_ids not in ('[]'::jsonb, pg_catalog.jsonb_build_array(canonical_observation.id)) then
    return '{"schemaVersion":1,"outcome":"refused"}';
  end if;
  perform 1 from app.messages where id in (p_duplicate_message_id,p_canonical_message_id) order by id for update;
  select * into duplicate_message from app.messages where id = p_duplicate_message_id;
  select * into canonical_message from app.messages where id = p_canonical_message_id;
  if duplicate_message.id is null or canonical_message.id is null or duplicate_message.id = canonical_message.id
    or duplicate_message.external_message_id is distinct from duplicate_observation.provider_resource_id
    or duplicate_message.body_text is distinct from '' or duplicate_message.subject is not null
    or duplicate_message.sender_actor_kind <> 'provider' or canonical_message.sender_actor_kind <> 'provider'
    or duplicate_message.direction <> 'outbound' or canonical_message.direction <> 'outbound'
    or duplicate_message.channel <> 'email' or canonical_message.channel <> 'email'
    or duplicate_message.delivery_status <> 'sent' or canonical_message.delivery_status <> 'sent'
    or duplicate_message.provider_connection_id is distinct from enrollment.provider_connection_id
    or canonical_message.provider_connection_id is distinct from enrollment.provider_connection_id
    or duplicate_message.candidacy_id is distinct from enrollment.candidacy_id
    or canonical_message.candidacy_id is distinct from enrollment.candidacy_id
    or duplicate_message.person_id is distinct from enrollment.person_id
    or canonical_message.person_id is distinct from enrollment.person_id
    or duplicate_message.sender_sending_inbox_id is distinct from enrollment.sending_inbox_id
    or canonical_message.sender_sending_inbox_id is distinct from enrollment.sending_inbox_id
    or duplicate_message.conversation_id is distinct from canonical_message.conversation_id
    or duplicate_message.company_id is distinct from enrollment.company_id
    or canonical_message.company_id is distinct from enrollment.company_id
    or duplicate_message.occurred_at is distinct from duplicate_observation.occurred_at
    or duplicate_message.sent_at is distinct from duplicate_observation.occurred_at
    or canonical_message.occurred_at is distinct from canonical_observation.occurred_at
    or canonical_message.sent_at is distinct from canonical_observation.occurred_at
    or not exists (select 1 from app.sending_inboxes inbox where inbox.id = enrollment.sending_inbox_id
      and private.normalize_email(inbox.email::text) = duplicate_observation.observed_mailbox_address)
    or not exists (select 1 from app.sending_address_ownership ownership join app.provider_campaigns campaign
      on campaign.id = ownership.provider_campaign_id join app.provider_object_mappings mapping
      on mapping.id = campaign.provider_mapping_id
      where ownership.sequence_enrollment_id = enrollment.id
        and ownership.sending_inbox_id = enrollment.sending_inbox_id
        and ownership.normalized_email = duplicate_observation.observed_lead_email
        and mapping.provider_connection_id = enrollment.provider_connection_id
        and mapping.external_id = duplicate_observation.observed_provider_campaign_external_id)
    or exists (select 1 from app.sequence_step_executions where message_id = duplicate_message.id)
    or exists (select 1 from app.replies where message_id = duplicate_message.id)
    or exists (select 1 from app.triage_reply_sends where reply_to_message_id = duplicate_message.id
      or sent_message_id in (duplicate_message.id,canonical_message.id))
    or (select pg_catalog.count(*) from app.message_delivery_events where message_id = duplicate_message.id) <> 1
    or (select pg_catalog.count(*) from app.message_delivery_events where message_id = canonical_message.id) <> 1
    or not exists (select 1 from app.message_delivery_events where message_id = duplicate_message.id
      and sending_observation_id = duplicate_observation.id and status = 'sent'
      and provider_connection_id = enrollment.provider_connection_id and occurred_at = duplicate_observation.occurred_at)
    or not exists (select 1 from app.message_delivery_events where message_id = canonical_message.id
      and sending_observation_id = canonical_observation.id and status = 'sent'
      and provider_connection_id = enrollment.provider_connection_id and occurred_at = canonical_observation.occurred_at)
    or (canonical_message.external_message_id is null and (
      canonical_message.body_text is distinct from '' or canonical_message.subject is not null))
    or (canonical_message.external_message_id is not null and (
      canonical_message.external_message_id is distinct from evidence.external_message_id
      or canonical_message.body_text is distinct from evidence.body_text
      or canonical_message.subject is distinct from evidence.subject)) then
    return '{"schemaVersion":1,"outcome":"refused"}';
  end if;
  if (select pg_catalog.count(*) from app.sending_observations observation
    join app.message_delivery_events delivery on delivery.sending_observation_id = observation.id and delivery.status = 'sent'
    where observation.provider_connection_id = enrollment.provider_connection_id
      and observation.provider_resource_type = 'email' and observation.provider_resource_id = duplicate_observation.provider_resource_id
      and observation.kind = 'send' and observation.application_state = 'applied'
      and not exists (select 1 from app.sending_history_corrections correction where correction.observation_id = observation.id)) <> 2 then
    return '{"schemaVersion":1,"outcome":"refused"}';
  end if;
  select * into ledger from app.mailbox_send_ledger where id = p_ledger_id for update;
  select send_time_zone into policy_zone from private.current_sending_policy();
  if ledger.id is null or ledger.sending_inbox_id is distinct from enrollment.sending_inbox_id
    or ledger.company_id is distinct from enrollment.company_id or ledger.sent_count is distinct from p_expected_sent_count
    or ledger.created_at > duplicate_observation.applied_at or ledger.created_at > canonical_observation.applied_at
    or ledger.send_time_zone is distinct from policy_zone
    or ledger.policy_day <> (duplicate_observation.occurred_at at time zone ledger.send_time_zone)::date
    or ledger.policy_day <> (canonical_observation.occurred_at at time zone ledger.send_time_zone)::date
    or greatest(ledger.carried_over_count,ledger.bounced_count,ledger.complained_count) > ledger.sent_count - 1 then
    return '{"schemaVersion":1,"outcome":"refused"}';
  end if;
  -- Prove the current debit from retained reduction facts; never infer it from a positive counter.
  select pg_catalog.count(*) into actual_count from app.message_delivery_events delivery
    join app.sending_observations observation on observation.id = delivery.sending_observation_id
    join app.messages message on message.id = delivery.message_id
    where delivery.status = 'sent' and observation.kind = 'send' and observation.application_state = 'applied'
      and message.sender_sending_inbox_id = ledger.sending_inbox_id
      and (observation.occurred_at at time zone ledger.send_time_zone)::date = ledger.policy_day
      and observation.applied_at >= ledger.created_at
      and not exists (select 1 from app.triage_reply_send_history_corrections correction where correction.observation_id = observation.id)
      and not exists (select 1 from app.sending_history_corrections correction where correction.observation_id = observation.id);
  if actual_count <> ledger.sent_count then return '{"schemaVersion":1,"outcome":"refused"}'; end if;
  update app.mailbox_send_ledger set sent_count = sent_count - 1, updated_at = pg_catalog.clock_timestamp() where id = ledger.id;
  insert into app.sending_history_corrections(observation_id,canonical_observation_id,duplicate_message_id,
    canonical_message_id,ledger_id,sent_count_before,sent_count_after,actor_member_id,actor_auth_user_id,correlation_id)
  values (duplicate_observation.id,canonical_observation.id,duplicate_message.id,canonical_message.id,
    ledger.id,ledger.sent_count,ledger.sent_count - 1,p_actor_member_id,p_actor_auth_user_id,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,before_json,after_json,occurred_at)
  values ('sending.duplicate_history_corrected','sending_observation',duplicate_observation.id,'member',p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('ledgerId',ledger.id,'sentCount',ledger.sent_count),
    pg_catalog.jsonb_build_object('ledgerId',ledger.id,'sentCount',ledger.sent_count - 1,
      'canonicalObservationId',canonical_observation.id,'duplicateMessageId',duplicate_message.id,
      'canonicalMessageId',canonical_message.id),pg_catalog.clock_timestamp());
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','corrected','observationId',duplicate_observation.id,
    'ledgerId',ledger.id,'sentCountBefore',ledger.sent_count,'sentCountAfter',ledger.sent_count - 1);
end $function$;
comment on function private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid) is
  'Operator-only compare-and-set repair for a proven webhook/history duplicate. Checks active Member identity, physical resource and scope, retained history and ledger accounting; preserves all evidence and never schedules or sends outreach.';
revoke all on function private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
    provena_web, provena_worker, provena_backup, provena_dataset_reader, provena_release_operator;
grant execute on function private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)
  to provena_release_operator;

do $patch$
declare definition text; patch record; signature text; needle text;
begin
  for patch in select * from (values
    ('private.record_send_confirmed_pre_triage(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)',
      'and candidate.id <> p_observation_id',
      E'and candidate.id <> p_observation_id\n        and not exists (select 1 from app.sending_history_corrections correction where correction.observation_id = candidate.id)',2),
    ('private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)',
      '        and observation.application_state = ''applied''',
      E'        and observation.application_state = ''applied''\n        and not exists (select 1 from app.sending_history_corrections correction where correction.observation_id = observation.id)',1),
    ('private.sending_outbound_execution_candidates(uuid)',
      '  where observation.id=p_observation_id and observation.kind=''send''',
      E'  where observation.id=p_observation_id and observation.kind=''send''\n    and not exists (select 1 from app.sending_history_corrections correction where correction.observation_id = observation.id)',1),
    ('private.load_triage_thread(uuid,uuid,uuid)',
      '    where message_row.conversation_id = thread_record.id',
      E'    where message_row.conversation_id = thread_record.id\n      and not exists (select 1 from app.sending_history_corrections correction where correction.duplicate_message_id = message_row.id)',1),
    ('private.message_draft_source_is_usable(uuid)',
      '    where message_row.id = p_message_id',
      E'    where message_row.id = p_message_id\n      and not exists (select 1 from app.sending_history_corrections correction where correction.duplicate_message_id = message_row.id)',1),
    ('private.correct_triage_reply_send_history(uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)',
      '   and observation.applied_at>=l.created_at',
      E'   and observation.applied_at>=l.created_at\n   and not exists (select 1 from app.sending_history_corrections correction where correction.observation_id = observation.id)',1)
  ) as patches(signature,old_fragment,new_fragment,expected_count) loop
    definition := pg_catalog.pg_get_functiondef(patch.signature::regprocedure);
    if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition,patch.old_fragment,'')))
      / pg_catalog.length(patch.old_fragment) <> patch.expected_count then
      raise exception 'Duplicate history projection boundary drifted: %',patch.signature;
    end if;
    execute pg_catalog.replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
  foreach signature in array array[
    'private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz)',
    'private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz,text)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    needle := '  -- Stated by the command rather than left to the execution-link check';
    if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition,needle,'')))
      / pg_catalog.length(needle) <> 1 then
      raise exception 'Duplicate history settlement boundary drifted: %',signature;
    end if;
    execute pg_catalog.replace(definition,needle,
      E'  if exists (select 1 from app.sending_history_corrections correction where correction.observation_id = p_observation_id) then\n    return query select ''conflict''::text; return;\n  end if;\n\n' || needle);
  end loop;
end $patch$;

do $check$
begin
  if pg_catalog.to_regclass('app.sending_history_corrections') is null
    or not pg_catalog.has_function_privilege('provena_release_operator',
      'private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker',
      'private.correct_duplicate_physical_send_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE') then
    raise exception 'Duplicate history correction authority is invalid';
  end if;
end $check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20261020164531','20261019064524',null);
reset search_path;
reset role;
commit;
