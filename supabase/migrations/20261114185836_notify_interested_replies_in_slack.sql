begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create table app.interested_reply_notifications (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  reply_message_id uuid not null,
  ai_run_id uuid not null,
  company_id uuid not null,
  role_id uuid,
  status text not null default 'pending',
  attempt_count integer not null default 0,
  claim_token uuid,
  lease_expires_at timestamptz,
  next_attempt_at timestamptz not null default pg_catalog.transaction_timestamp(),
  last_error_code text,
  slack_message_ts text,
  correlation_id uuid not null,
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint interested_reply_notifications_pkey primary key (id),
  constraint interested_reply_notifications_conversation_key unique (conversation_id),
  constraint interested_reply_notifications_conversation_fkey
    foreign key (conversation_id) references app.conversations (id) on delete restrict,
  constraint interested_reply_notifications_reply_fkey
    foreign key (reply_message_id) references app.replies (message_id) on delete restrict,
  constraint interested_reply_notifications_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint interested_reply_notifications_company_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  constraint interested_reply_notifications_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint interested_reply_notifications_status_check check (
    status in ('pending', 'posted', 'skipped', 'refused', 'dead_lettered')),
  constraint interested_reply_notifications_attempt_check check (attempt_count >= 0),
  constraint interested_reply_notifications_claim_pair_check check (
    (claim_token is null) = (lease_expires_at is null)),
  constraint interested_reply_notifications_claim_status_check check (
    claim_token is null or status = 'pending'),
  constraint interested_reply_notifications_settlement_check check (
    (status = 'pending') = (settled_at is null)),
  constraint interested_reply_notifications_posted_check check (
    (status = 'posted') = (slack_message_ts is not null)),
  constraint interested_reply_notifications_ts_check check (
    slack_message_ts is null or slack_message_ts ~ '^[0-9]{1,12}\.[0-9]{1,9}$'),
  -- A code only: Slack's error token or a Provena reason, never a sentence a
  -- provider or candidate could have written.
  constraint interested_reply_notifications_error_code_check check (
    last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{0,63}$')
);

comment on table app.interested_reply_notifications is
  'One internal Slack alert per Triage conversation, written by private.complete_reply_classification when the classifier first labels the conversation interested. Worker-only through the interested_reply_notification doors; carries identifiers and codes, never reply text.';
comment on column app.interested_reply_notifications.conversation_id is
  'Unique, so a conversation is alerted at most once whatever its later labels, retries or replays.';
comment on column app.interested_reply_notifications.next_attempt_at is
  'The recovery sweep resumes a pending row only after this time, which a retryable failure moves forward.';

create index interested_reply_notifications_resume_idx
  on app.interested_reply_notifications (next_attempt_at, id)
  where status = 'pending';
create index interested_reply_notifications_reply_idx
  on app.interested_reply_notifications (reply_message_id);
create index interested_reply_notifications_ai_run_idx
  on app.interested_reply_notifications (ai_run_id);
create index interested_reply_notifications_company_idx
  on app.interested_reply_notifications (company_id);
create index interested_reply_notifications_role_idx
  on app.interested_reply_notifications (role_id) where role_id is not null;

do $tables$
declare table_name text;
begin
  foreach table_name in array array['interested_reply_notifications'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name);
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name);
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name);
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name);
  end loop;
end
$tables$;

-- The durable intent: the row and its outbox event commit with the label, or
-- not at all. A conversation that already has a row keeps it, so a later
-- interested reply, a classify again or a replayed completion adds nothing.
create function private.request_interested_reply_notification(
  p_conversation_id uuid, p_reply_message_id uuid, p_ai_run_id uuid,
  p_correlation_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  conversation_record app.conversations%rowtype;
  created_id uuid;
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  select conversation_row.* into conversation_record
  from app.conversations as conversation_row
  where conversation_row.id = p_conversation_id;
  if conversation_record.id is null or conversation_record.company_id is null then
    return null;
  end if;

  insert into app.interested_reply_notifications (
    conversation_id, reply_message_id, ai_run_id, company_id, role_id, correlation_id
  ) values (
    conversation_record.id, p_reply_message_id, p_ai_run_id,
    conversation_record.company_id, conversation_record.role_id, p_correlation_id
  )
  on conflict on constraint interested_reply_notifications_conversation_key do nothing
  returning id into created_id;
  if created_id is null then
    return null;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'interested_reply_notification', created_id,
    'provena/interested-reply.notify.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_outbox_id,
      'companyId', conversation_record.company_id,
      'roleId', null,
      'candidacyId', null,
      'recordId', created_id),
    1,
    'interested-reply.notify.requested.v1:' || created_id::text,
    p_correlation_id,
    null
  );
  return created_id;
end
$function$;

comment on function private.request_interested_reply_notification(uuid, uuid, uuid, uuid) is
  'Internal helper of complete_reply_classification: one notification row and outbox event per conversation. No runtime grant.';

-- Replaces the definition in 20260918120000_harden_triage_before_staging.sql.
-- Only the interested-reply request is new; every other line is unchanged.
create or replace function private.complete_reply_classification(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_label app.reply_label,
  p_rationale text, p_input_token_count integer, p_output_token_count integer,
  p_cost_minor bigint)
returns table (outcome text, label_applied boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.reply_classification_jobs%rowtype;
  job_run_record app.job_runs%rowtype;
  reply_record app.replies%rowtype;
  message_record app.messages%rowtype;
  conversation_record app.conversations%rowtype;
  applied boolean;
  is_latest boolean;
begin
  if p_job_id is null or p_ai_run_id is null or p_claim_token is null
    or p_label is null or p_rationale is null
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_cost_minor is null or p_cost_minor < 0
    -- The worker normalises whitespace with the domain's rule; this checks the
    -- text as it will be stored, not a second normalisation that could disagree
    -- about which characters are whitespace.
    or p_rationale <> pg_catalog.btrim(p_rationale)
    or pg_catalog.char_length(p_rationale) not between 1 and 200
  then
    raise exception using errcode = '22023',
      message = 'Reply classification completion input is invalid.';
  end if;

  select job_row.* into job_record
  from app.reply_classification_jobs as job_row
  where job_row.id = p_job_id;
  if job_record.id is null or job_record.ai_run_id <> p_ai_run_id then
    return query select 'not_found'::text, null::boolean;
    return;
  end if;

  perform 1 from private.lock_triage_reply(job_record.message_id, 'key_share');

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = job_record.job_run_id
  for update;
  perform 1 from app.ai_runs as ai_run_row
  where ai_run_row.id = p_ai_run_id for update;
  perform 1 from app.reply_classification_jobs as job_row
  where job_row.id = p_job_id for update;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::boolean;
    return;
  end if;
  if job_run_record.claim_token is distinct from p_claim_token then
    return query select 'stale'::text, null::boolean;
    return;
  end if;
  if job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text, null::boolean;
    return;
  end if;

  update app.ai_runs as ai_run_row set
    status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    output_json = pg_catalog.jsonb_build_object('label', p_label, 'rationale', p_rationale),
    output_schema_version = 1,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    cost_minor = p_cost_minor
  where ai_run_row.id = p_ai_run_id;

  select reply_row.* into reply_record
  from app.replies as reply_row
  where reply_row.message_id = job_record.message_id;
  select message_row.* into message_record
  from app.messages as message_row
  where message_row.id = job_record.message_id;
  select conversation_row.* into conversation_record
  from app.conversations as conversation_row
  where conversation_row.id = message_record.conversation_id;
  -- A Member's label is final, and so is the decision that closed the thread:
  -- the Inbox row and the header must keep saying what the CPL decided under.
  applied := reply_record.current_label_source is distinct from 'member'
    and conversation_record.triage_state is distinct from 'handled';

  update app.job_runs as job_run_row set
    status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = null,
    lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'label', p_label, 'labelApplied', applied)
  where job_run_row.id = job_run_record.id;

  update app.reply_classification_jobs as job_row set
    status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp()
  where job_row.id = p_job_id;

  update app.replies as reply_row set
    predicted_label = p_label,
    classifier_ai_run_id = p_ai_run_id,
    classification_state = 'labelled',
    classification_error_code = null,
    classification_rationale = p_rationale,
    current_label = case when applied then p_label else reply_row.current_label end,
    current_label_source = case when applied then 'ai' else reply_row.current_label_source end
  where reply_row.message_id = job_record.message_id;

  -- Always recorded, even when a Member's label or decision is kept.
  insert into app.reply_label_events (
    reply_message_id, from_label, to_label, source, ai_run_id, occurred_at
  ) values (
    job_record.message_id, reply_record.current_label, p_label, 'ai', p_ai_run_id,
    pg_catalog.transaction_timestamp()
  );

  if applied then
    is_latest := not exists (
      select 1
      from app.replies as other_reply
      join app.messages as other_message on other_message.id = other_reply.message_id
      where other_message.conversation_id = conversation_record.id
        and (other_reply.received_at, other_reply.message_id)
          > (reply_record.received_at, reply_record.message_id)
    );
    -- No version bump: a classification never conflicts with a Member.
    if is_latest and conversation_record.status <> 'unmatched'
      and conversation_record.triage_state is not null
    then
      update app.conversations as conversation set
        current_label = p_label,
        updated_at = pg_catalog.transaction_timestamp()
      where conversation.id = conversation_record.id;
      -- The classifier has just given the conversation this label. The
      -- helper keeps at most one alert per conversation.
      if p_label = 'interested' then
        perform private.request_interested_reply_notification(
          conversation_record.id, job_record.message_id, p_ai_run_id,
          job_run_record.correlation_id);
      end if;
    end if;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'triage.reply_classified', 'reply', job_record.message_id,
    'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'jobId', p_job_id,
      'attemptNumber', job_record.attempt_number,
      'label', p_label,
      'labelApplied', applied),
    pg_catalog.transaction_timestamp()
  );

  return query select 'completed'::text, applied;
end
$function$;

-- Sensitive content is assembled here, inside the worker's claim, so it never
-- rides an event. The client-channel refusal and the unset channel settle the
-- row in the same transaction that finds them, so neither is retried.
create function private.claim_interested_reply_notification(
  p_notification_id uuid, p_channel_id text, p_claim_token uuid, p_lease_seconds integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  notification_record app.interested_reply_notifications%rowtype;
  current_conversation_id uuid;
  candidacy_record app.candidacies%rowtype;
  person_record app.people%rowtype;
  message_record app.messages%rowtype;
  linkedin_url text;
  step_position integer;
  step_count integer;
  maximum_attempts constant integer := 10;
begin
  if p_notification_id is null or p_claim_token is null
    or p_lease_seconds is null or p_lease_seconds not between 30 and 600
    or (p_channel_id is not null and p_channel_id !~ '^[CG][A-Z0-9]{1,31}$')
  then
    raise exception using errcode = '22023',
      message = 'Interested reply notification claim input is invalid.';
  end if;

  select notification_row.* into notification_record
  from app.interested_reply_notifications as notification_row
  where notification_row.id = p_notification_id
  for update;
  if notification_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;
  if notification_record.status <> 'pending' then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'settled',
      'status', notification_record.status);
  end if;
  if notification_record.lease_expires_at > pg_catalog.transaction_timestamp() then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'busy',
      'retryAt', notification_record.lease_expires_at);
  end if;

  if p_channel_id is null
    or exists (
      select 1 from app.slack_channels as channel_row
      where channel_row.channel_id = p_channel_id)
    or notification_record.attempt_count >= maximum_attempts
  then
    update app.interested_reply_notifications as notification_row set
      status = case
        when p_channel_id is null then 'skipped'
        when notification_record.attempt_count >= maximum_attempts then 'dead_lettered'
        else 'refused' end,
      last_error_code = case
        when p_channel_id is null then 'channel_not_configured'
        when notification_record.attempt_count >= maximum_attempts then 'attempts_exhausted'
        else 'client_channel_refused' end,
      claim_token = null,
      lease_expires_at = null,
      settled_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
    where notification_row.id = notification_record.id
    returning notification_row.* into notification_record;
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', notification_record.status,
      'reasonCode', notification_record.last_error_code);
  end if;

  update app.interested_reply_notifications as notification_row set
    attempt_count = notification_row.attempt_count + 1,
    claim_token = p_claim_token,
    lease_expires_at = pg_catalog.transaction_timestamp()
      + pg_catalog.make_interval(secs => p_lease_seconds),
    updated_at = pg_catalog.transaction_timestamp()
  where notification_row.id = notification_record.id
  returning notification_row.* into notification_record;

  -- Sending can move a reply into a canonical conversation after the row was
  -- written; the link follows the reply.
  select message_row.* into message_record
  from app.messages as message_row
  where message_row.id = notification_record.reply_message_id;
  current_conversation_id := coalesce(message_record.conversation_id,
    notification_record.conversation_id);

  select candidacy_row.* into candidacy_record
  from app.conversations as conversation_row
  join app.candidacies as candidacy_row on candidacy_row.id = conversation_row.candidacy_id
  where conversation_row.id = current_conversation_id;
  select person_row.* into person_record
  from app.people as person_row
  where person_row.id = candidacy_record.person_id;

  -- The LinkedIn rule Submit uses: only a value that normalises to a profile.
  select 'https://' || normalized.value into linkedin_url
  from app.person_identifiers as identifier
  cross join lateral (
    select private.normalize_linkedin_url(identifier.raw_value) as value) as normalized
  where identifier.person_id = person_record.id
    and identifier.kind = 'linkedin_url'
    and normalized.value is not null
    and pg_catalog.char_length(normalized.value) <= 2040
  order by identifier.is_primary desc, identifier.last_seen_at desc, identifier.id desc
  limit 1;

  -- The step is the one Sending attributed the reply to, counted the way the
  -- Triage thread counts it. An unattributed reply has no step; none is guessed.
  select step_row.position, (
      select pg_catalog.count(*)::integer from app.campaign_steps as counted
      where counted.campaign_version_id = step_row.campaign_version_id)
  into step_position, step_count
  from app.replies as reply_row
  join app.sending_observations as observation
    on observation.id = reply_row.sending_observation_id
  join app.sequence_step_executions as execution
    on execution.id = observation.sequence_step_execution_id
  join app.campaign_steps as step_row
    on step_row.id = execution.campaign_step_id
    and step_row.campaign_version_id = execution.campaign_version_id
  where reply_row.message_id = notification_record.reply_message_id
    and observation.association_state = 'attributed'
    and observation.campaign_version_id = execution.campaign_version_id;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', 'claimed',
    'attemptNumber', notification_record.attempt_count,
    'leaseExpiresAt', notification_record.lease_expires_at,
    'notification', pg_catalog.jsonb_build_object(
      'conversationId', current_conversation_id,
      'candidateName', person_record.full_name,
      'linkedinUrl', linkedin_url,
      'companyName', (select company_row.name from app.companies as company_row
        where company_row.id = notification_record.company_id),
      'roleTitle', (select role_row.title from app.roles as role_row
        where role_row.id = notification_record.role_id),
      'stepPosition', step_position,
      'stepCount', step_count,
      'replyBody', case when message_record.content_availability = 'available'
        then message_record.body_text end));
end
$function$;

comment on function private.claim_interested_reply_notification(uuid, text, uuid, integer) is
  'Worker-only claim. Settles the row as skipped when no channel is configured, refused when the channel is a client channel in app.slack_channels and dead_lettered after ten attempts; otherwise leases it and returns the alert content.';

create function private.settle_interested_reply_notification(
  p_notification_id uuid, p_claim_token uuid, p_outcome text, p_error_code text,
  p_slack_message_ts text, p_retry_after_seconds integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  notification_record app.interested_reply_notifications%rowtype;
begin
  if p_notification_id is null or p_claim_token is null
    or p_outcome is null or p_outcome not in ('posted', 'skipped', 'retry')
    or (p_outcome = 'posted') <> (p_slack_message_ts is not null)
    or (p_outcome = 'posted') = (p_error_code is not null)
    or (p_error_code is not null and p_error_code !~ '^[a-z][a-z0-9_]{0,63}$')
    or (p_retry_after_seconds is not null
      and (p_outcome <> 'retry' or p_retry_after_seconds not between 0 and 3600))
  then
    raise exception using errcode = '22023',
      message = 'Interested reply notification settlement input is invalid.';
  end if;

  select notification_row.* into notification_record
  from app.interested_reply_notifications as notification_row
  where notification_row.id = p_notification_id
  for update;
  if notification_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;
  if notification_record.claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'stale');
  end if;

  update app.interested_reply_notifications as notification_row set
    status = case p_outcome when 'retry' then 'pending' else p_outcome end,
    last_error_code = p_error_code,
    slack_message_ts = p_slack_message_ts,
    claim_token = null,
    lease_expires_at = null,
    next_attempt_at = case when p_outcome = 'retry'
      then pg_catalog.transaction_timestamp()
        + pg_catalog.make_interval(secs => coalesce(p_retry_after_seconds, 60))
      else notification_row.next_attempt_at end,
    settled_at = case when p_outcome = 'retry' then null
      else pg_catalog.transaction_timestamp() end,
    updated_at = pg_catalog.transaction_timestamp()
  where notification_row.id = notification_record.id;

  return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'settled');
end
$function$;

comment on function private.settle_interested_reply_notification(uuid, uuid, text, text, text, integer) is
  'Worker-only exact-token settlement: posted with the Slack ts, skipped with a code, or released for retry after a delay.';

create function private.dead_letter_interested_reply_notification(p_notification_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  notification_record app.interested_reply_notifications%rowtype;
begin
  if p_notification_id is null then
    raise exception using errcode = '22023',
      message = 'Interested reply notification id is required.';
  end if;

  select notification_row.* into notification_record
  from app.interested_reply_notifications as notification_row
  where notification_row.id = p_notification_id
  for update;
  if notification_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;
  if notification_record.status <> 'pending' then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'already_settled',
      'status', notification_record.status);
  end if;
  if notification_record.lease_expires_at > pg_catalog.transaction_timestamp() then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'busy',
      'retryAt', notification_record.lease_expires_at);
  end if;

  update app.interested_reply_notifications as notification_row set
    status = 'dead_lettered',
    last_error_code = coalesce(notification_row.last_error_code, 'workflow_retries_exhausted'),
    claim_token = null,
    lease_expires_at = null,
    settled_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where notification_row.id = notification_record.id;

  return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'dead_lettered');
end
$function$;

comment on function private.dead_letter_interested_reply_notification(uuid) is
  'Worker-only terminal state after workflow retries are exhausted; waits out a live lease by answering busy.';

create function private.list_interested_reply_notifications_to_resume(p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023',
      message = 'Interested reply notification recovery limit is invalid.';
  end if;
  -- Five minutes leaves the event path and its own retries to go first; a
  -- lost or dead-lettered outbox event is found here afterwards.
  return (
    select coalesce(pg_catalog.jsonb_agg(due.id order by due.next_attempt_at, due.id), '[]'::jsonb)
    from (
      select notification_row.id, notification_row.next_attempt_at
      from app.interested_reply_notifications as notification_row
      where notification_row.status = 'pending'
        and notification_row.next_attempt_at <= pg_catalog.transaction_timestamp()
        and notification_row.created_at
          <= pg_catalog.transaction_timestamp() - interval '5 minutes'
        and (notification_row.lease_expires_at is null
          or notification_row.lease_expires_at <= pg_catalog.transaction_timestamp())
      order by notification_row.next_attempt_at, notification_row.id
      limit p_limit
    ) as due);
end
$function$;

comment on function private.list_interested_reply_notifications_to_resume(integer) is
  'Worker-only bounded ids of pending alerts whose event path has had its turn.';

revoke all privileges on function
  private.request_interested_reply_notification(uuid, uuid, uuid, uuid),
  private.claim_interested_reply_notification(uuid, text, uuid, integer),
  private.settle_interested_reply_notification(uuid, uuid, text, text, text, integer),
  private.dead_letter_interested_reply_notification(uuid),
  private.list_interested_reply_notifications_to_resume(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.claim_interested_reply_notification(uuid, text, uuid, integer),
  private.settle_interested_reply_notification(uuid, uuid, text, text, text, integer),
  private.dead_letter_interested_reply_notification(uuid),
  private.list_interested_reply_notifications_to_resume(integer)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure(
      'private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint)') is null
    or pg_catalog.to_regprocedure('private.normalize_linkedin_url(text)') is null
    or pg_catalog.to_regclass('app.slack_channels') is null
    or pg_catalog.to_regclass('app.sequence_step_executions') is null
  then
    raise exception 'interested reply notifications require the Triage and Slack schema';
  end if;
  if not pg_catalog.has_function_privilege('provena_worker',
      'private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint)',
      'EXECUTE')
  then
    raise exception 'the replaced classification completion lost its worker grant';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261114185836', '20261101021046', null);

reset search_path;
reset role;

commit;
