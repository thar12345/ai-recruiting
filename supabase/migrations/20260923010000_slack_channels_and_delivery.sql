-- SLK-03: Slack channels and submission delivery (phase 1 of the Slack
-- integration, PRO-274).
--
-- A Member asks for a Company's Slack Connect channel; a worker creates it and
-- the client is invited by address. A Triage submission that used to wait in
-- `awaiting_delivery` for nothing is now requested for delivery the moment it
-- is submitted: the worker claims it, posts the card, settles the result and
-- posts the transcript into the card's thread. A held submission (no channel,
-- an unhealthy one, or the gate off) is re-requested when the channel becomes
-- usable, and a Member can withdraw a submission before the client decides.
--
-- Every command here writes durable intent and contacts no provider. The
-- outbox rows carry identifiers only; names, addresses and message bodies are
-- reloaded inside the worker's claim.
--
-- `load_role_identity`'s body changes but not its columns, and every other
-- function is new, so the stored runtime floor stays where it is.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923010000','20260920150000',null);

-- ---------------------------------------------------------------------------
-- Submission status gains `withdrawn`. The swap pattern of
-- 20260917050000_triage_decisions_and_submission.sql: assert the labels and
-- everything naming `status`, drop those, swap, rebuild.
-- ---------------------------------------------------------------------------
do $submission_status_preconditions$
begin
  if (select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
      from pg_catalog.pg_enum as label
      where label.enumtypid = 'app.submission_status'::pg_catalog.regtype)
    is distinct from array['draft', 'posting', 'pending', 'approved', 'passed',
      'bypassed', 'post_failed', 'awaiting_delivery']
  then
    raise exception using errcode = '55000',
      message = 'app.submission_status has unexpected labels; reconcile before swapping.';
  end if;
  if (select pg_catalog.array_agg(dependent.name order by dependent.name collate pg_catalog."C")
      from (
        select constraint_row.conname::text as name
        from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conrelid = 'app.submissions'::pg_catalog.regclass
          and constraint_row.contype = 'c'
          and exists (
            select 1 from pg_catalog.pg_attribute as attribute
            where attribute.attrelid = constraint_row.conrelid
              and attribute.attname = 'status'
              and attribute.attnum = any (constraint_row.conkey))
        union all
        select index_class.relname::text
        from pg_catalog.pg_index as index_row
        join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
        where index_row.indrelid = 'app.submissions'::pg_catalog.regclass
          and pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%status%'
      ) as dependent)
    is distinct from array['submissions_decided_check', 'submissions_one_open_post_idx',
      'submissions_pending_posted_idx', 'submissions_posted_check',
      'submissions_triage_origin_check']
  then
    raise exception using errcode = '55000',
      message = 'app.submissions.status dependents are not the known set; reconcile before swapping.';
  end if;
end
$submission_status_preconditions$;

alter table app.submissions
  drop constraint submissions_posted_check,
  drop constraint submissions_decided_check,
  drop constraint submissions_triage_origin_check,
  alter column status drop default;
drop index app.submissions_one_open_post_idx;
drop index app.submissions_pending_posted_idx;

create type app.submission_status__new as enum (
  'draft',
  'posting',
  'pending',
  'approved',
  'passed',
  'bypassed',
  'post_failed',
  'awaiting_delivery',
  'withdrawn'
);

alter table app.submissions
  alter column status type app.submission_status__new
    using status::text::app.submission_status__new;

drop type app.submission_status;
alter type app.submission_status__new rename to submission_status;

revoke all on type app.submission_status
from public, anon, authenticated, service_role, authenticator;
grant usage on type app.submission_status
  to provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- Submissions: delivery state. The hold reason says why a submission is
-- waiting; the attempt count and last error say how posting went; the lease
-- fences one worker's claim; the nonce is the secret half of every Slack
-- action reference the card will carry.
--
-- The request count keys the delivery event. Attempts reset on a Member's
-- retry and never move on a hold, so neither can key it: the first request
-- and the retried one would share a key and the outbox would refuse the
-- retry.
-- ---------------------------------------------------------------------------
alter table app.submissions
  add column delivery_hold_reason text,
  add column delivery_attempts smallint not null default 0,
  add column delivery_request_count integer not null default 0,
  add column delivery_last_error text,
  add column delivery_claim_token uuid,
  add column delivery_lease_expires_at timestamptz,
  add column transcript_posted_at timestamptz,
  add column withdrawn_at timestamptz,
  add column withdrawn_by_member_id uuid,
  add column action_reference_nonce uuid not null default pg_catalog.gen_random_uuid();

alter table app.submissions
  alter column status set default 'draft',
  -- Restored unchanged from the baseline.
  add constraint submissions_posted_check check (
    status not in ('pending', 'approved', 'passed')
    or (posted_at is not null and slack_channel_id is not null
      and slack_conversation_id is not null and slack_message_external_id is not null)),
  -- Widened: a withdrawn submission was never decided.
  add constraint submissions_decided_check check (
    (status in ('approved', 'passed', 'bypassed') and decided_at is not null)
    or status in ('draft', 'posting', 'pending', 'post_failed', 'awaiting_delivery', 'withdrawn')),
  -- Restored verbatim from 20260917050000.
  add constraint submissions_triage_origin_check check (
    status <> 'awaiting_delivery' or submitted_from_reply_message_id is not null),
  add constraint submissions_withdrawn_check check (
    (status = 'withdrawn') = (withdrawn_at is not null)
    and (withdrawn_at is null) = (withdrawn_by_member_id is null)),
  add constraint submissions_withdrawn_by_fkey foreign key (withdrawn_by_member_id)
    references app.members (id) on delete restrict,
  add constraint submissions_delivery_hold_check check (
    delivery_hold_reason is null or (
      delivery_hold_reason in ('no_channel', 'channel_unhealthy', 'gate_off')
      and status = 'awaiting_delivery')),
  add constraint submissions_delivery_attempts_check check (
    delivery_attempts >= 0 and delivery_request_count >= 0),
  add constraint submissions_delivery_last_error_check check (
    delivery_last_error is null or delivery_last_error ~ '^[a-z][a-z0-9_]{0,63}$'),
  -- A live lease exists only while posting, and only with its token. The
  -- token outlives the lease on purpose: the transcript posts after the card
  -- settles and is accepted against the same token.
  add constraint submissions_delivery_lease_check check (
    delivery_lease_expires_at is null
    or (delivery_claim_token is not null and status = 'posting')),
  add constraint submissions_transcript_posted_check check (
    transcript_posted_at is null
    or status in ('pending', 'approved', 'passed', 'bypassed', 'withdrawn'));

create index submissions_pending_posted_idx on app.submissions (role_id, posted_at)
  where status = 'pending';

-- In flight means not settled, named on the side the contract closes.
create unique index submissions_one_open_post_idx on app.submissions (candidacy_id)
  where status not in ('draft', 'approved', 'passed', 'bypassed', 'post_failed', 'withdrawn');

-- The held re-request walks a Company's waiting submissions.
create index submissions_awaiting_delivery_company_idx on app.submissions (company_id)
  where status = 'awaiting_delivery';

create index submissions_delivery_hold_idx on app.submissions (delivery_hold_reason)
  where delivery_hold_reason is not null;

-- ---------------------------------------------------------------------------
-- Slack channels: the invitation, health, retirement and who asked. Status
-- keeps `app.connection_status` with these meanings: `pending` is invited and
-- waiting for the client, `connected` has a client-side person in and a
-- healthy last check, `disconnected` is unhealthy with `health_reason`, and
-- `revoked` is retired. `degraded` is unused.
--
-- A Member invited by Slack user id is remembered on the channel rather than
-- in the event: an outbox payload carries Provena identifiers only, and the
-- worker reloads the ids it must invite from this row.
-- ---------------------------------------------------------------------------
-- The Slack user ids a Member asked to invite: a short list of distinct ids
-- shaped as Slack shapes them. Immutable so the check below can call it.
create function private.slack_member_user_ids_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.jsonb_typeof(p_value) = 'array'
    and pg_catalog.jsonb_array_length(p_value) <= 20
    and not exists (
      select 1 from pg_catalog.jsonb_array_elements(p_value) as element
      where pg_catalog.jsonb_typeof(element) <> 'string'
        or (element #>> '{}') !~ '^[UW][A-Z0-9]{2,31}$')
    and (select pg_catalog.count(distinct element #>> '{}')
         from pg_catalog.jsonb_array_elements(p_value) as element)
      = pg_catalog.jsonb_array_length(p_value);
$function$;

alter table app.slack_channels
  add column invite_id text,
  add column invited_email extensions.citext,
  add column invite_state text,
  add column invite_sent_at timestamptz,
  add column invite_last_sent_at timestamptz,
  add column health_reason text,
  add column last_checked_at timestamptz,
  add column client_permission_granted_at timestamptz,
  add column client_joined_at timestamptz,
  add column retired_at timestamptz,
  add column replaced_by_channel_id uuid,
  add column requested_by_member_id uuid,
  add column pending_member_user_ids_json jsonb not null default '[]'::jsonb;

alter table app.slack_channels
  add constraint slack_channels_replaced_by_fkey foreign key (replaced_by_channel_id)
    references app.slack_channels (id) on delete restrict,
  add constraint slack_channels_requested_by_fkey foreign key (requested_by_member_id)
    references app.members (id) on delete restrict,
  add constraint slack_channels_invite_check check (
    (invite_state is null) = (invite_id is null)
    and (invite_state is null) = (invited_email is null)
    and (invite_state is null) = (invite_sent_at is null)
    and (invite_state is null or invite_state in ('sent', 'accepted', 'declined', 'expired'))
    and (invite_last_sent_at is null or invite_sent_at is not null)
    and (invite_id is null or pg_catalog.btrim(invite_id) <> '')),
  add constraint slack_channels_health_check check (
    (status = 'disconnected') = (health_reason is not null)
    and (health_reason is null
      or health_reason in ('bot_removed', 'archived', 'client_disconnected', 'token_invalid'))),
  add constraint slack_channels_retired_check check (
    (status = 'revoked') = (retired_at is not null)
    and (replaced_by_channel_id is null or retired_at is not null)
    and replaced_by_channel_id is distinct from id),
  add constraint slack_channels_pending_members_check check (
    private.slack_member_user_ids_valid(pending_member_user_ids_json));

create unique index slack_channels_one_live_per_company_key on app.slack_channels (company_id)
  where retired_at is null;

-- ---------------------------------------------------------------------------
-- A channel request: what a Member asked for, settled by the worker that
-- created the channel or could not.
-- ---------------------------------------------------------------------------
create table app.slack_channel_requests (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  requested_name text not null,
  invite_email extensions.citext not null,
  requested_by_member_id uuid not null,
  replaces_channel_id uuid,
  status text not null default 'requested',
  failure_code text,
  slack_channel_id uuid,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint slack_channel_requests_company_id_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint slack_channel_requests_requested_by_fkey foreign key (requested_by_member_id)
    references app.members (id) on delete restrict,
  constraint slack_channel_requests_replaces_channel_fkey foreign key (replaces_channel_id)
    references app.slack_channels (id) on delete restrict,
  constraint slack_channel_requests_slack_channel_fkey foreign key (slack_channel_id)
    references app.slack_channels (id) on delete restrict,
  constraint slack_channel_requests_company_idempotency_key unique (company_id, idempotency_key),
  constraint slack_channel_requests_name_check check (
    requested_name ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  constraint slack_channel_requests_status_check check (
    status in ('requested', 'created', 'failed')),
  constraint slack_channel_requests_settlement_check check (
    (status = 'created') = (slack_channel_id is not null)
    and (status = 'failed') = (failure_code is not null)
    and (status <> 'requested') = (settled_at is not null)
    and (failure_code is null or failure_code ~ '^[a-z][a-z0-9_]{0,63}$'))
);

create unique index slack_channel_requests_one_open_per_company_key
  on app.slack_channel_requests (company_id) where status = 'requested';

create index slack_channel_requests_company_created_idx
  on app.slack_channel_requests (company_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Operator tasks gain the two Slack types and a writer that carries the
-- subject's Company, Role, candidacy and submission. `raise_operator_task`
-- keeps its signature and every existing caller's row.
-- ---------------------------------------------------------------------------
alter table app.operator_tasks
  drop constraint operator_tasks_type_check,
  add constraint operator_tasks_type_check check (
    type in ('role_request_alert', 'post_approval_intro', 'pending_client_chase',
      'manual_triage', 'provider_failure', 'sending_attention',
      'slack_channel_unhealthy', 'submission_delivery_failed'));

create function private.raise_slack_operator_task(
  p_type text,
  p_dedupe_key text,
  p_subject_type text,
  p_subject_id uuid,
  p_reason_code text,
  p_company_id uuid,
  p_role_id uuid,
  p_candidacy_id uuid,
  p_submission_id uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id uuid;
begin
  if p_type is null
    or p_type not in ('slack_channel_unhealthy', 'submission_delivery_failed')
    or p_dedupe_key is null
    or pg_catalog.btrim(p_dedupe_key) = ''
    or pg_catalog.char_length(p_dedupe_key) > 200
    or p_subject_type is null
    or p_subject_type not in ('slack_channel', 'submission')
    or p_subject_id is null
    or p_reason_code is null
    or p_reason_code !~ '^[a-z0-9][a-z0-9_]{0,63}$'
    or p_company_id is null
    or (p_subject_type = 'submission') <> (p_submission_id is not null)
    or (p_submission_id is not null and p_submission_id <> p_subject_id)
  then
    raise exception using errcode = '22023',
      message = 'Slack operator task input is invalid.';
  end if;
  insert into app.operator_tasks (
    type, status, dedupe_key, company_id, role_id, candidacy_id, submission_id)
  values (
    p_type, 'open', p_dedupe_key, p_company_id, p_role_id, p_candidacy_id, p_submission_id)
  on conflict (dedupe_key) where status = 'open' do nothing
  returning app.operator_tasks.id into task_id;
  if task_id is null then
    select task_row.id into task_id
    from app.operator_tasks as task_row
    where task_row.dedupe_key = p_dedupe_key
      and task_row.status = 'open';
  end if;
  return task_id;
end
$function$;

-- Completes the open task under a Slack dedupe key, audited as the generic
-- completion is. `complete_operator_task` admits only Triage and Sending
-- keys, and widening it would touch every caller's contract.
create function private.complete_slack_operator_task(
  p_dedupe_key text, p_resolution_code text, p_correlation_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  completed_task_id uuid;
begin
  if p_dedupe_key is null
    or not (p_dedupe_key like 'slack\_channel\_unhealthy:%'
      or p_dedupe_key like 'submission\_delivery\_failed:%')
    or p_resolution_code is null
    or p_resolution_code !~ '^[a-z0-9][a-z0-9_]{0,63}$'
  then
    raise exception using errcode = '22023',
      message = 'Slack operator task completion input is invalid.';
  end if;

  update app.operator_tasks as task_row set
    status = 'completed',
    completed_at = pg_catalog.transaction_timestamp()
  where task_row.dedupe_key = p_dedupe_key
    and task_row.status = 'open'
  returning task_row.id into completed_task_id;
  if completed_task_id is null then
    return false;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'operator_task.completed', 'operator_task', completed_task_id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'status', 'completed',
      'resolutionCode', p_resolution_code,
      'dedupeKey', p_dedupe_key),
    pg_catalog.transaction_timestamp()
  );
  return true;
end
$function$;

-- ---------------------------------------------------------------------------
-- Delivery requests. Both are internal: the commands below and
-- `submit_from_triage` call them, and no runtime role may.
-- ---------------------------------------------------------------------------

-- Appends one delivery event for a submission and returns its id. The key
-- carries the submission's request count, so every request is a new row.
create function private.request_submission_delivery_internal(
  p_submission_id uuid, p_correlation_id uuid, p_causation_id uuid,
  p_available_at timestamptz)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submission_record app.submissions%rowtype;
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_submission_id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Submission delivery request input is invalid.';
  end if;

  update app.submissions as submission_row set
    delivery_request_count = submission_row.delivery_request_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where submission_row.id = p_submission_id
    and submission_row.status = 'awaiting_delivery'
  returning submission_row.* into submission_record;
  if submission_record.id is null then
    raise exception using errcode = '22023',
      message = 'Only a submission awaiting delivery can be requested for delivery.';
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id,
    available_at
  ) values (
    new_outbox_id, 'submission', submission_record.id,
    'provena/submission.delivery.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', p_causation_id,
      'outboxEventId', new_outbox_id,
      'companyId', submission_record.company_id,
      'roleId', submission_record.role_id,
      'candidacyId', submission_record.candidacy_id,
      'recordId', submission_record.id),
    1,
    'submission.delivery.requested.v1:' || submission_record.id::text
      || ':' || submission_record.delivery_request_count::text,
    p_correlation_id, p_causation_id,
    coalesce(p_available_at, pg_catalog.transaction_timestamp())
  );

  return new_outbox_id;
end
$function$;

-- Every held submission of a Company is cleared and requested again. Returns
-- how many were.
create function private.request_submission_delivery_for_company(
  p_company_id uuid, p_correlation_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  held_submission_id uuid;
  re_requested integer := 0;
begin
  if p_company_id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Held delivery re-request input is invalid.';
  end if;

  for held_submission_id in
    select submission_row.id
    from app.submissions as submission_row
    where submission_row.company_id = p_company_id
      and submission_row.status = 'awaiting_delivery'
      and submission_row.delivery_hold_reason is not null
    order by submission_row.post_requested_at, submission_row.id
    for update
  loop
    update app.submissions as submission_row set
      delivery_hold_reason = null,
      updated_at = pg_catalog.transaction_timestamp()
    where submission_row.id = held_submission_id;
    perform private.request_submission_delivery_internal(
      held_submission_id, p_correlation_id, null, null);
    re_requested := re_requested + 1;
  end loop;

  return re_requested;
end
$function$;

-- ---------------------------------------------------------------------------
-- Member commands: the channel
-- ---------------------------------------------------------------------------

create function private.request_slack_channel(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid,
  p_channel_name text, p_invite_email text, p_replaces_channel_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid)
returns table (outcome text, request_id uuid, outbox_event_id uuid, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  company_record app.companies%rowtype;
  live_channel app.slack_channels%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_name text;
  normalized_email text;
  command_hash text;
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, false;
    return;
  end if;

  normalized_name := pg_catalog.lower(pg_catalog.btrim(p_channel_name));
  normalized_email := private.normalize_email(p_invite_email);
  if p_company_id is null or p_idempotency_key is null or p_correlation_id is null
    or normalized_name is null or normalized_name !~ '^[a-z0-9][a-z0-9-]{0,79}$'
    or normalized_email is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- The Company row serialises every request and retirement for it.
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = p_company_id
  for update;
  if company_record.id is null then
    return query select 'company_not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'request_slack_channel',
      'actorMemberId', p_actor_member_id,
      'companyId', p_company_id,
      'channelName', normalized_name,
      'inviteEmail', normalized_email,
      'replacesChannelId', p_replaces_channel_id)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'company:' || p_company_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'requestId')::uuid,
        (idempotency_record.response_json ->> 'outboxEventId')::uuid,
        true;
      return;
    end if;
  end if;

  if company_record.status = 'archived'::app.company_status then
    return query select 'company_archived'::text, null::uuid, null::uuid, false;
    return;
  end if;

  if exists (
    select 1 from app.slack_channel_requests as request_row
    where request_row.company_id = p_company_id and request_row.status = 'requested'
  ) then
    return query select 'channel_request_open'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- Slack never frees a channel name, so one any channel has held, retired
  -- or not, and one another Company is waiting on, are both taken.
  if exists (
    select 1 from app.slack_channels as channel_row
    where channel_row.channel_name = normalized_name
  ) or exists (
    select 1 from app.slack_channel_requests as request_row
    where request_row.requested_name = normalized_name
      and request_row.status = 'requested'
      and request_row.company_id <> p_company_id
  ) then
    return query select 'name_claimed'::text, null::uuid, null::uuid, false;
    return;
  end if;

  select channel_row.* into live_channel
  from app.slack_channels as channel_row
  where channel_row.company_id = p_company_id and channel_row.retired_at is null
  for update;
  if p_replaces_channel_id is not null
    and (live_channel.id is null or live_channel.id <> p_replaces_channel_id)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if live_channel.id is not null and p_replaces_channel_id is null then
    return query select 'channel_live'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- The replaced channel retires now; its posted cards keep pointing at it,
  -- and an open task about its health has nothing left to fix.
  if live_channel.id is not null then
    update app.slack_channels as channel_row set
      status = 'revoked'::app.connection_status,
      health_reason = null,
      retired_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
    where channel_row.id = live_channel.id;
    perform private.complete_slack_operator_task(
      'slack_channel_unhealthy:' || live_channel.id::text,
      'channel_retired', p_correlation_id);
  end if;

  insert into app.slack_channel_requests (
    id, company_id, requested_name, invite_email, requested_by_member_id,
    replaces_channel_id, idempotency_key, correlation_id
  ) values (
    new_request_id, p_company_id, normalized_name, normalized_email,
    p_actor_member_id, live_channel.id, p_idempotency_key, p_correlation_id
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'slack_channel_request', new_request_id,
    'provena/slack-channel.provision.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', p_company_id,
      'roleId', null,
      'candidacyId', null,
      'recordId', new_request_id),
    1,
    'slack-channel.provision.requested.v1:' || new_request_id::text,
    p_correlation_id
  );

  -- The address is personal data; the audit records that one was given.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'slack.channel_requested', 'slack_channel_request', new_request_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyId', p_company_id,
      'requestedName', normalized_name,
      'replacesChannelId', live_channel.id,
      'hasInviteEmail', true),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'company:' || p_company_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'slack_channel_request', new_request_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'requested',
      'requestId', new_request_id,
      'outboxEventId', new_outbox_id),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'requested'::text, new_request_id, new_outbox_id, false;
end
$function$;

-- Appends one invite event for a channel, by address or by user id.
create function private.request_slack_channel_invite_internal(
  p_channel_id uuid, p_company_id uuid, p_invite_kind text,
  p_idempotency_key uuid, p_correlation_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_invite_kind is null or p_invite_kind not in ('email', 'user') then
    raise exception using errcode = '22023',
      message = 'Slack invite kind is invalid.';
  end if;
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'slack_channel', p_channel_id,
    'provena/slack-channel.invite.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', p_company_id,
      'roleId', null,
      'candidacyId', null,
      'recordId', p_channel_id,
      'inviteKind', p_invite_kind),
    1,
    'slack-channel.invite.requested.v1:' || p_channel_id::text || ':'
      || p_invite_kind || ':' || p_idempotency_key::text,
    p_correlation_id
  );
  return new_outbox_id;
end
$function$;

-- A declined invitation may go to a different person without replacing the
-- channel: an address given here replaces the stored one, none keeps it.
create function private.resend_slack_invitation(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_channel_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid, p_invite_email text default null)
returns table (outcome text, outbox_event_id uuid, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_email text;
  command_hash text;
  new_outbox_id uuid;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, false;
    return;
  end if;

  if p_channel_id is null or p_idempotency_key is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Slack invitation resend input is invalid.';
  end if;

  if p_invite_email is not null then
    normalized_email := private.normalize_email(p_invite_email);
    if normalized_email is null then
      return query select 'invalid_request'::text, null::uuid, false;
      return;
    end if;
  end if;

  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id and channel_row.retired_at is null
  for update;
  if channel_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'resend_slack_invitation',
      'actorMemberId', p_actor_member_id,
      'channelId', p_channel_id,
      'inviteEmail', normalized_email)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'company:' || channel_record.company_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, null::uuid, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
      return;
    end if;
  end if;

  if channel_record.status <> 'pending'::app.connection_status
    or channel_record.invite_state is null
  then
    return query select 'not_pending'::text, null::uuid, false;
    return;
  end if;

  if channel_record.invite_last_sent_at
    > pg_catalog.transaction_timestamp() - interval '1 hour'
  then
    return query select 'too_soon'::text, null::uuid, false;
    return;
  end if;

  new_outbox_id := private.request_slack_channel_invite_internal(
    channel_record.id, channel_record.company_id, 'email', p_idempotency_key,
    p_correlation_id);

  -- A declined or expired invitation is sent again, so it reads as sent.
  update app.slack_channels as channel_row set
    invited_email = coalesce(normalized_email, channel_row.invited_email),
    invite_state = 'sent',
    invite_last_sent_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where channel_row.id = channel_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'slack.invitation_resent', 'slack_channel', channel_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyId', channel_record.company_id,
      'previousInviteState', channel_record.invite_state,
      'addressChanged', normalized_email is not null
        and normalized_email is distinct from channel_record.invited_email::text),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'company:' || channel_record.company_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'slack_channel', channel_record.id,
    pg_catalog.jsonb_build_object('outcome', 'requested', 'outboxEventId', new_outbox_id),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'requested'::text, new_outbox_id, false;
end
$function$;

create function private.request_slack_channel_member(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_channel_id uuid,
  p_external_user_id text, p_idempotency_key uuid, p_correlation_id uuid)
returns table (outcome text, outbox_event_id uuid, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_user_id text;
  command_hash text;
  new_outbox_id uuid;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, false;
    return;
  end if;

  normalized_user_id := pg_catalog.btrim(p_external_user_id);
  if p_channel_id is null or p_idempotency_key is null or p_correlation_id is null
    or normalized_user_id is null or normalized_user_id !~ '^[UW][A-Z0-9]{2,31}$'
  then
    return query select 'invalid_request'::text, null::uuid, false;
    return;
  end if;

  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id and channel_row.retired_at is null
  for update;
  if channel_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'request_slack_channel_member',
      'actorMemberId', p_actor_member_id,
      'channelId', p_channel_id,
      'externalUserId', normalized_user_id)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'company:' || channel_record.company_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, null::uuid, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
      return;
    end if;
  end if;

  if channel_record.status <> 'connected'::app.connection_status then
    return query select 'not_connected'::text, null::uuid, false;
    return;
  end if;
  if not (channel_record.pending_member_user_ids_json ? normalized_user_id)
    and pg_catalog.jsonb_array_length(channel_record.pending_member_user_ids_json) >= 20
  then
    return query select 'invalid_request'::text, null::uuid, false;
    return;
  end if;

  new_outbox_id := private.request_slack_channel_invite_internal(
    channel_record.id, channel_record.company_id, 'user', p_idempotency_key,
    p_correlation_id);

  -- The worker reloads who to invite from here; the event names the channel.
  update app.slack_channels as channel_row set
    pending_member_user_ids_json = case
      when channel_row.pending_member_user_ids_json ? normalized_user_id
        then channel_row.pending_member_user_ids_json
      else channel_row.pending_member_user_ids_json
        || pg_catalog.to_jsonb(normalized_user_id) end,
    updated_at = pg_catalog.transaction_timestamp()
  where channel_row.id = channel_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'slack.channel_member_requested', 'slack_channel', channel_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyId', channel_record.company_id,
      'pendingMemberCount', (select pg_catalog.jsonb_array_length(channel_row.pending_member_user_ids_json)
        from app.slack_channels as channel_row where channel_row.id = channel_record.id)),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'company:' || channel_record.company_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'slack_channel', channel_record.id,
    pg_catalog.jsonb_build_object('outcome', 'requested', 'outboxEventId', new_outbox_id),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'requested'::text, new_outbox_id, false;
end
$function$;

-- A check carries no Member key: one that is still queued is returned rather
-- than queued twice.
create function private.request_slack_channel_check(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_channel_id uuid,
  p_correlation_id uuid)
returns table (outcome text, outbox_event_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
  queued_outbox_id uuid;
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid;
    return;
  end if;

  if p_channel_id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Slack channel check input is invalid.';
  end if;

  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id and channel_row.retired_at is null
  for update;
  if channel_record.id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  select event_row.id into queued_outbox_id
  from app.outbox_events as event_row
  where event_row.event_type = 'provena/slack-channel.check.requested.v1'
    and event_row.aggregate_id = channel_record.id
    and event_row.status in ('pending'::app.work_status, 'processing'::app.work_status)
  order by event_row.created_at desc
  limit 1;
  if queued_outbox_id is not null then
    return query select 'requested'::text, queued_outbox_id;
    return;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'slack_channel', channel_record.id,
    'provena/slack-channel.check.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', channel_record.company_id,
      'roleId', null,
      'candidacyId', null,
      'recordId', channel_record.id),
    1,
    'slack-channel.check.requested.v1:' || channel_record.id::text || ':' || new_outbox_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'slack.channel_check_requested', 'slack_channel', channel_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', channel_record.company_id),
    pg_catalog.transaction_timestamp()
  );

  return query select 'requested'::text, new_outbox_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Member commands: the submission
-- ---------------------------------------------------------------------------

-- The body of a withdrawal, for the Member command now and the Role archive
-- trigger later. The caller has locked the submission.
create function private.withdraw_submission_internal(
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

  return query select 'withdrawn'::text, next_version, new_outbox_id;
end
$function$;

create function private.withdraw_submission(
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

create function private.retry_submission_delivery(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_submission_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid)
returns table (outcome text, outbox_event_id uuid, was_replayed boolean, refusal_reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submission_record app.submissions%rowtype;
  live_channel app.slack_channels%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  command_hash text;
  channel_refusal text;
  new_outbox_id uuid;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, false, null::text;
    return;
  end if;

  if p_submission_id is null or p_idempotency_key is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Submission delivery retry input is invalid.';
  end if;

  select submission_row.* into submission_record
  from app.submissions as submission_row
  where submission_row.id = p_submission_id
  for update;
  if submission_record.id is null then
    return query select 'not_found'::text, null::uuid, false, null::text;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'retry_submission_delivery',
      'actorMemberId', p_actor_member_id,
      'submissionId', p_submission_id)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'submission:' || p_submission_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, null::uuid, false, null::text;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'outboxEventId')::uuid, true, null::text;
      return;
    end if;
  end if;

  if submission_record.status <> 'post_failed' then
    return query select 'not_failed'::text, null::uuid, false, null::text;
    return;
  end if;

  -- A retry into a channel that cannot take it is refused by name rather
  -- than held, so the Member fixes the channel first.
  select channel_row.* into live_channel
  from app.slack_channels as channel_row
  where channel_row.company_id = submission_record.company_id
    and channel_row.retired_at is null;
  channel_refusal := case
    when live_channel.id is null then 'no_channel'
    when live_channel.status = 'connected'::app.connection_status then null
    else coalesce(live_channel.health_reason, live_channel.status::text) end;
  if channel_refusal is not null then
    return query select 'channel_unhealthy'::text, null::uuid, false, channel_refusal;
    return;
  end if;

  update app.submissions as submission_row set
    status = 'awaiting_delivery'::app.submission_status,
    delivery_attempts = 0,
    delivery_last_error = null,
    delivery_claim_token = null,
    delivery_lease_expires_at = null,
    lock_version = submission_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where submission_row.id = submission_record.id;

  new_outbox_id := private.request_submission_delivery_internal(
    submission_record.id, p_correlation_id, null, null);

  perform private.complete_slack_operator_task(
    'submission_delivery_failed:' || submission_record.id::text,
    'delivery_retried', p_correlation_id);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'submission.delivery_retried', 'submission', submission_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'previousAttempts', submission_record.delivery_attempts,
      'previousError', submission_record.delivery_last_error,
      'outboxEventId', new_outbox_id),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'submission:' || p_submission_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'submission', submission_record.id,
    pg_catalog.jsonb_build_object('outcome', 'requested', 'outboxEventId', new_outbox_id),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'requested'::text, new_outbox_id, false, null::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- Worker commands: the connection and the channel
-- ---------------------------------------------------------------------------

-- The probe's verdict on the global Slack connection, as the Instantly probe
-- records its own. When connected it also keeps the single Provena-workspace
-- installation current; Slack's auth.test names no app id, so the
-- installation keeps the one it has, or the `provena` placeholder until a
-- probe carries one. A token the provider refuses takes every live channel
-- down with it, since none can be reached without one.
create function private.record_slack_connection_probe(
  p_status text, p_error_code text, p_team_id text, p_enterprise_id text,
  p_bot_user_id text, p_team_name text, p_app_id text)
returns table (
  outcome text, connection_id uuid, installation_id uuid,
  re_requested_delivery_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  probe_status app.connection_status;
  probed_id uuid;
  probed_installation_id uuid;
  held_submission_id uuid;
  re_requested integer := 0;
begin
  if p_status is null
    or p_status not in ('pending', 'connected', 'degraded', 'disconnected')
    or (p_error_code is not null and p_error_code !~ '^[a-z][a-z0-9_]{0,63}$')
    or (p_team_id is not null and p_team_id !~ '^T[A-Z0-9]{1,31}$')
    or (p_enterprise_id is not null and p_enterprise_id !~ '^E[A-Z0-9]{1,31}$')
    or (p_bot_user_id is not null and p_bot_user_id !~ '^[UW][A-Z0-9]{1,31}$')
    or (p_app_id is not null and p_app_id !~ '^A[A-Z0-9]{1,31}$')
    or (p_team_name is not null and (pg_catalog.btrim(p_team_name) = ''
      or pg_catalog.char_length(p_team_name) > 200))
    or (p_status = 'connected' and (
      pg_catalog.num_nonnulls(p_team_id, p_enterprise_id) = 0
      or p_bot_user_id is null))
  then
    raise exception using errcode = '22023',
      message = 'Slack connection probe input is invalid.';
  end if;

  probe_status := p_status::app.connection_status;

  insert into app.provider_connections as connection_row (
    provider, scope_type, scope_key, company_id, display_name, status,
    credential_secret_ref, config_json, capabilities_json, connected_at,
    last_health_check_at, last_error_code, created_by_member_id
  )
  values (
    'slack', 'global', 'global', null, 'Slack', probe_status, null,
    '{}'::jsonb, '{}'::jsonb,
    case when probe_status = 'connected'::app.connection_status
      then pg_catalog.transaction_timestamp() else null end,
    pg_catalog.transaction_timestamp(), p_error_code, null
  )
  on conflict (provider, scope_type, scope_key) do update
  set
    status = excluded.status,
    connected_at = case
      when excluded.status = 'connected'::app.connection_status
        then coalesce(connection_row.connected_at, excluded.connected_at)
      else connection_row.connected_at
    end,
    last_health_check_at = excluded.last_health_check_at,
    last_error_code = excluded.last_error_code,
    updated_at = pg_catalog.transaction_timestamp()
  where connection_row.status <> 'revoked'::app.connection_status
  returning connection_row.id into probed_id;

  -- The update arm's WHERE leaves a revoked row untouched and unreturned.
  if probed_id is null then
    raise exception using errcode = '55000',
      message = 'The global Slack connection has been revoked.';
  end if;

  select installation_row.id into probed_installation_id
  from app.slack_installations as installation_row
  where installation_row.provider_connection_id = probed_id
    and installation_row.installation_type = 'provena_workspace'
    and installation_row.revoked_at is null
  for update;

  if probe_status = 'connected'::app.connection_status then
    if probed_installation_id is null then
      insert into app.slack_installations (
        provider_connection_id, provider, installation_type, app_id, enterprise_id,
        team_id, team_name, bot_user_id, granted_scopes_json, status,
        installed_at, last_verified_at
      ) values (
        probed_id, 'slack', 'provena_workspace', coalesce(p_app_id, 'provena'), p_enterprise_id,
        p_team_id, p_team_name, p_bot_user_id, '[]'::jsonb,
        'connected'::app.connection_status,
        pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
      )
      returning app.slack_installations.id into probed_installation_id;
    else
      update app.slack_installations as installation_row set
        app_id = coalesce(p_app_id, installation_row.app_id),
        enterprise_id = p_enterprise_id,
        team_id = p_team_id,
        team_name = p_team_name,
        bot_user_id = p_bot_user_id,
        status = 'connected'::app.connection_status,
        installed_at = coalesce(installation_row.installed_at,
          pg_catalog.transaction_timestamp()),
        last_verified_at = pg_catalog.transaction_timestamp()
      where installation_row.id = probed_installation_id;
    end if;
  elsif probed_installation_id is not null then
    update app.slack_installations as installation_row set
      status = probe_status,
      last_verified_at = pg_catalog.transaction_timestamp()
    where installation_row.id = probed_installation_id;
  end if;

  if probe_status = 'disconnected'::app.connection_status
    and p_error_code = 'token_invalid'
  then
    update app.slack_channels as channel_row set
      status = 'disconnected'::app.connection_status,
      health_reason = 'token_invalid',
      last_checked_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
    where channel_row.retired_at is null;
  end if;

  -- A submission held because the gate was off has no channel event to wake
  -- it; the next connected probe is what asks again, and the claim holds it
  -- once more if the gate is still off. Only that hold: a channel hold waits
  -- for its channel, not for the five-minute probe.
  if probe_status = 'connected'::app.connection_status then
    for held_submission_id in
      select submission_row.id
      from app.submissions as submission_row
      where submission_row.status = 'awaiting_delivery'
        and submission_row.delivery_hold_reason = 'gate_off'
      order by submission_row.post_requested_at, submission_row.id
      for update
    loop
      update app.submissions as submission_row set
        delivery_hold_reason = null,
        updated_at = pg_catalog.transaction_timestamp()
      where submission_row.id = held_submission_id;
      perform private.request_submission_delivery_internal(
        held_submission_id, pg_catalog.gen_random_uuid(), null, null);
      re_requested := re_requested + 1;
    end loop;
  end if;

  return query select 'recorded'::text, probed_id, probed_installation_id, re_requested;
end
$function$;

-- Records a healthy observation. Only one that carries a remote team proves
-- a client is in: it connects the channel, completes the unhealthy task and
-- re-requests the held submissions. Without one the observation says only
-- that the bot could see the channel with a token that works: the check
-- times are recorded, and a channel disconnected because the bot was gone,
-- the channel archived or the token refused goes back to where it was before
-- that edge, pending if no client was ever in and otherwise still
-- disconnected as the client having left.
create function private.mark_slack_channel_healthy_internal(
  p_channel_id uuid, p_remote_team_ids jsonb, p_correlation_id uuid)
returns table (transitioned text, re_requested_delivery_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
  client_present boolean;
  next_status app.connection_status;
  next_reason text;
  re_requested integer := 0;
begin
  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id;

  client_present := p_remote_team_ids is not null
    and pg_catalog.jsonb_array_length(p_remote_team_ids) > 0;

  if client_present then
    next_status := 'connected'::app.connection_status;
    next_reason := null;
  elsif channel_record.status = 'disconnected'::app.connection_status
    and channel_record.health_reason in ('bot_removed', 'archived', 'token_invalid')
  then
    next_status := case when channel_record.client_joined_at is null
      then 'pending'::app.connection_status
      else 'disconnected'::app.connection_status end;
    next_reason := case when channel_record.client_joined_at is null
      then null else 'client_disconnected' end;
  else
    next_status := channel_record.status;
    next_reason := channel_record.health_reason;
  end if;

  update app.slack_channels as channel_row set
    status = next_status,
    health_reason = next_reason,
    bot_membership_verified_at = pg_catalog.transaction_timestamp(),
    last_checked_at = pg_catalog.transaction_timestamp(),
    remote_team_ids_json = case when client_present
      then p_remote_team_ids else channel_row.remote_team_ids_json end,
    client_joined_at = case when client_present
      then coalesce(channel_row.client_joined_at, pg_catalog.transaction_timestamp())
      else channel_row.client_joined_at end,
    updated_at = pg_catalog.transaction_timestamp()
  where channel_row.id = channel_record.id;

  if client_present and channel_record.status <> 'connected'::app.connection_status then
    perform private.complete_slack_operator_task(
      'slack_channel_unhealthy:' || channel_record.id::text,
      'channel_healthy', p_correlation_id);
    re_requested := private.request_submission_delivery_for_company(
      channel_record.company_id, p_correlation_id);
  end if;

  return query select
    case when channel_record.status <> next_status
      then channel_record.status::text || '->' || next_status::text end,
    re_requested;
end
$function$;

-- Moves a channel to `disconnected` with its reason; the edge raises the task.
create function private.mark_slack_channel_unhealthy_internal(
  p_channel_id uuid, p_health_reason text, p_correlation_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
begin
  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id;

  update app.slack_channels as channel_row set
    status = 'disconnected'::app.connection_status,
    health_reason = p_health_reason,
    last_checked_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where channel_row.id = channel_record.id;

  if channel_record.status <> 'disconnected'::app.connection_status then
    perform private.raise_slack_operator_task(
      'slack_channel_unhealthy',
      'slack_channel_unhealthy:' || channel_record.id::text,
      'slack_channel', channel_record.id, p_health_reason,
      channel_record.company_id, null, null, null);
    return channel_record.status::text || '->disconnected';
  end if;
  return null;
end
$function$;

create function private.record_slack_channel_observation(
  p_channel_id uuid, p_observed text, p_health_reason text,
  p_remote_team_ids jsonb, p_correlation_id uuid)
returns table (outcome text, transitioned text, re_requested_delivery_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
  effective_reason text;
  healthy record;
  edge text;
begin
  if p_channel_id is null or p_correlation_id is null
    or p_observed is null or p_observed not in ('healthy', 'unhealthy', 'not_found')
    or (p_observed = 'unhealthy' and (p_health_reason is null
      or p_health_reason not in ('bot_removed', 'archived', 'client_disconnected', 'token_invalid')))
    or (p_observed <> 'unhealthy' and p_health_reason is not null)
    or (p_remote_team_ids is not null and (
      pg_catalog.jsonb_typeof(p_remote_team_ids) <> 'array'
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(p_remote_team_ids) as element
        where pg_catalog.jsonb_typeof(element) <> 'string'
          or (element #>> '{}') !~ '^[TE][A-Z0-9]{1,31}$')))
  then
    raise exception using errcode = '22023',
      message = 'Slack channel observation input is invalid.';
  end if;

  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id
  for update;
  if channel_record.id is null then
    return query select 'not_found'::text, null::text, 0;
    return;
  end if;
  if channel_record.retired_at is not null then
    return query select 'ignored_retired'::text, null::text, 0;
    return;
  end if;

  if p_observed = 'healthy' then
    select * into healthy
    from private.mark_slack_channel_healthy_internal(
      channel_record.id, p_remote_team_ids, p_correlation_id);
    return query select 'recorded'::text, healthy.transitioned,
      healthy.re_requested_delivery_count;
    return;
  end if;

  effective_reason := case when p_observed = 'not_found' then 'bot_removed' else p_health_reason end;
  edge := private.mark_slack_channel_unhealthy_internal(
    channel_record.id, effective_reason, p_correlation_id);
  return query select 'recorded'::text, edge, 0;
end
$function$;

create function private.record_slack_invite_event(
  p_installation_team_id text, p_channel_external_id text, p_kind text,
  p_external_user_id text, p_external_team_id text, p_correlation_id uuid)
returns table (outcome text, slack_channel_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  installation_record app.slack_installations%rowtype;
  channel_record app.slack_channels%rowtype;
  client_side boolean;
  next_status app.connection_status;
begin
  if p_installation_team_id is null or p_installation_team_id !~ '^[TE][A-Z0-9]{1,31}$'
    or p_channel_external_id is null or p_channel_external_id !~ '^[CG][A-Z0-9]{1,31}$'
    or p_kind is null
    or p_kind not in ('invite_accepted', 'invite_declined', 'member_joined', 'member_left',
      'channel_unshared', 'channel_archived', 'channel_unarchived')
    or (p_external_user_id is not null and p_external_user_id !~ '^[UW][A-Z0-9]{1,31}$')
    or (p_external_team_id is not null and p_external_team_id !~ '^[TE][A-Z0-9]{1,31}$')
    or p_correlation_id is null
  then
    raise exception using errcode = '22023',
      message = 'Slack invite event input is invalid.';
  end if;

  select installation_row.* into installation_record
  from app.slack_installations as installation_row
  where installation_row.installation_type = 'provena_workspace'
    and installation_row.revoked_at is null
    and (installation_row.team_id = p_installation_team_id
      or installation_row.enterprise_id = p_installation_team_id);
  if installation_record.id is null then
    return query select 'unmatched'::text, null::uuid;
    return;
  end if;

  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.slack_installation_id = installation_record.id
    and channel_row.channel_id = p_channel_external_id
  for update;
  if channel_record.id is null then
    return query select 'unmatched'::text, null::uuid;
    return;
  end if;
  if channel_record.retired_at is not null then
    return query select 'ignored_retired'::text, channel_record.id;
    return;
  end if;
  if p_external_user_id is not null and p_external_user_id = installation_record.bot_user_id then
    return query select 'ignored_bot'::text, channel_record.id;
    return;
  end if;

  update app.slack_channels as channel_row set
    last_event_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where channel_row.id = channel_record.id;

  if p_kind in ('invite_accepted', 'invite_declined') then
    if channel_record.invite_state is not null then
      update app.slack_channels as channel_row set
        invite_state = case when p_kind = 'invite_accepted' then 'accepted' else 'declined' end
      where channel_row.id = channel_record.id;
    end if;
  elsif p_kind = 'member_joined' then
    -- The first person from another workspace is what makes the channel
    -- connected; a Provena-side join changes nothing.
    client_side := p_external_team_id is not null
      and p_external_team_id is distinct from installation_record.team_id
      and p_external_team_id is distinct from installation_record.enterprise_id;
    -- The bot received the event, so it is in the channel with a working
    -- token: a remote join connects the channel from any live state.
    next_status := case when client_side
      then 'connected'::app.connection_status else channel_record.status end;
    update app.slack_channels as channel_row set
      status = next_status,
      health_reason = case when next_status = 'connected'::app.connection_status
        then null else channel_row.health_reason end,
      client_joined_at = case when client_side
        then coalesce(channel_row.client_joined_at, pg_catalog.transaction_timestamp())
        else channel_row.client_joined_at end,
      remote_team_ids_json = case
        when client_side and not (channel_row.remote_team_ids_json ? p_external_team_id)
          then channel_row.remote_team_ids_json || pg_catalog.to_jsonb(p_external_team_id)
        else channel_row.remote_team_ids_json end,
      pending_member_user_ids_json = case
        when p_external_user_id is not null
          then channel_row.pending_member_user_ids_json - p_external_user_id
        else channel_row.pending_member_user_ids_json end
    where channel_row.id = channel_record.id;
    if next_status = 'connected'::app.connection_status
      and channel_record.status <> 'connected'::app.connection_status
    then
      perform private.complete_slack_operator_task(
        'slack_channel_unhealthy:' || channel_record.id::text,
        'client_rejoined', p_correlation_id);
      perform private.request_submission_delivery_for_company(
        channel_record.company_id, p_correlation_id);
    end if;
  elsif p_kind = 'channel_unshared' then
    perform private.mark_slack_channel_unhealthy_internal(
      channel_record.id, 'client_disconnected', p_correlation_id);
  elsif p_kind = 'channel_archived' then
    perform private.mark_slack_channel_unhealthy_internal(
      channel_record.id, 'archived', p_correlation_id);
  elsif p_kind = 'channel_unarchived' then
    perform private.mark_slack_channel_healthy_internal(
      channel_record.id, null, p_correlation_id);
  end if;

  return query select 'recorded'::text, channel_record.id;
end
$function$;

create function private.settle_slack_channel_request(
  p_request_id uuid, p_outcome text, p_channel_external_id text,
  p_channel_name text, p_invite_id text, p_failure_code text, p_correlation_id uuid)
returns table (outcome text, slack_channel_id uuid, re_requested_delivery_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_record app.slack_channel_requests%rowtype;
  installation_record app.slack_installations%rowtype;
  normalized_name text;
  new_channel_id uuid := pg_catalog.gen_random_uuid();
  re_requested integer;
begin
  normalized_name := pg_catalog.lower(pg_catalog.btrim(p_channel_name));
  if p_request_id is null or p_correlation_id is null
    or p_outcome is null or p_outcome not in ('created', 'failed')
    or (p_outcome = 'created' and (
      p_channel_external_id is null or p_channel_external_id !~ '^[CG][A-Z0-9]{1,31}$'
      or normalized_name is null or normalized_name !~ '^[a-z0-9][a-z0-9_-]{0,79}$'
      or p_invite_id is null or pg_catalog.btrim(p_invite_id) = ''
      or pg_catalog.char_length(p_invite_id) > 200
      or p_failure_code is not null))
    or (p_outcome = 'failed' and (
      p_failure_code is null or p_failure_code !~ '^[a-z][a-z0-9_]{0,63}$'
      or p_channel_external_id is not null or p_invite_id is not null))
  then
    raise exception using errcode = '22023',
      message = 'Slack channel request settlement input is invalid.';
  end if;

  select request_row.* into request_record
  from app.slack_channel_requests as request_row
  where request_row.id = p_request_id
  for update;
  if request_record.id is null then
    return query select 'not_found'::text, null::uuid, 0;
    return;
  end if;
  if request_record.status <> 'requested' then
    return query select 'already_settled'::text, request_record.slack_channel_id, 0;
    return;
  end if;

  if p_outcome = 'failed' then
    update app.slack_channel_requests as request_row set
      status = 'failed',
      failure_code = p_failure_code,
      settled_at = pg_catalog.transaction_timestamp()
    where request_row.id = request_record.id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id,
      after_json, occurred_at
    ) values (
      'slack.channel_request_failed', 'slack_channel_request', request_record.id,
      'system'::app.actor_kind, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'companyId', request_record.company_id,
        'failureCode', p_failure_code),
      pg_catalog.transaction_timestamp()
    );
    return query select 'failed'::text, null::uuid, 0;
    return;
  end if;

  -- A channel belongs to the installation that created it; without a
  -- connected one the request stays open for the next attempt.
  select installation_row.* into installation_record
  from app.slack_installations as installation_row
  where installation_row.installation_type = 'provena_workspace'
    and installation_row.revoked_at is null
  order by installation_row.installed_at desc nulls last
  limit 1;
  if installation_record.id is null then
    return query select 'installation_missing'::text, null::uuid, 0;
    return;
  end if;

  -- Serialised on the Company like the request that started this.
  perform 1 from app.companies as company_row
  where company_row.id = request_record.company_id
  for update;

  insert into app.slack_channels (
    id, company_id, slack_installation_id, channel_id, channel_name,
    is_slack_connect, remote_team_ids_json, status, invite_id, invited_email,
    invite_state, invite_sent_at, invite_last_sent_at,
    client_permission_granted_at, requested_by_member_id
  ) values (
    new_channel_id, request_record.company_id, installation_record.id,
    p_channel_external_id, normalized_name, true, '[]'::jsonb,
    'pending'::app.connection_status, p_invite_id, request_record.invite_email,
    'sent', pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp(), request_record.requested_by_member_id
  );

  if request_record.replaces_channel_id is not null then
    update app.slack_channels as channel_row set
      replaced_by_channel_id = new_channel_id,
      updated_at = pg_catalog.transaction_timestamp()
    where channel_row.id = request_record.replaces_channel_id
      and channel_row.retired_at is not null;
  end if;

  update app.slack_channel_requests as request_row set
    status = 'created',
    slack_channel_id = new_channel_id,
    settled_at = pg_catalog.transaction_timestamp()
  where request_row.id = request_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'slack.channel_created', 'slack_channel', new_channel_id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyId', request_record.company_id,
      'requestId', request_record.id,
      'channelName', normalized_name,
      'replacesChannelId', request_record.replaces_channel_id),
    pg_catalog.transaction_timestamp()
  );

  -- The new channel is pending, so these hold again until the client joins;
  -- one path re-requests either way.
  re_requested := private.request_submission_delivery_for_company(
    request_record.company_id, p_correlation_id);

  return query select 'created'::text, new_channel_id, re_requested;
end
$function$;

-- The worker sent the email invitation again and Slack gave it a new id.
create function private.record_slack_invite_resent(
  p_channel_id uuid, p_invite_id text, p_correlation_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
begin
  if p_channel_id is null or p_correlation_id is null
    or p_invite_id is null or pg_catalog.btrim(p_invite_id) = ''
    or pg_catalog.char_length(p_invite_id) > 200
  then
    raise exception using errcode = '22023',
      message = 'Slack invite resend record input is invalid.';
  end if;

  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id
  for update;
  if channel_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if channel_record.retired_at is not null then
    return query select 'ignored_retired'::text;
    return;
  end if;
  if channel_record.status <> 'pending'::app.connection_status
    or channel_record.invite_state is null
  then
    return query select 'not_pending'::text;
    return;
  end if;

  update app.slack_channels as channel_row set
    invite_id = p_invite_id,
    invite_state = 'sent',
    invite_last_sent_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where channel_row.id = channel_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'slack.invite_resent', 'slack_channel', channel_record.id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyId', channel_record.company_id,
      'previousInviteState', channel_record.invite_state),
    pg_catalog.transaction_timestamp()
  );

  return query select 'recorded'::text;
end
$function$;

-- The worker invited the pending Slack users, or could not. Invited ids leave
-- the list; a failure leaves them for the next attempt to re-read, and one
-- that says the bot is no longer in the channel is what it says.
create function private.settle_slack_channel_member_invite(
  p_channel_id uuid, p_external_user_ids text[], p_outcome text,
  p_failure_code text, p_correlation_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  channel_record app.slack_channels%rowtype;
  remaining jsonb;
begin
  if p_channel_id is null or p_correlation_id is null
    or p_outcome is null or p_outcome not in ('invited', 'failed')
    or p_external_user_ids is null
    or coalesce(pg_catalog.cardinality(p_external_user_ids), 0) not between 1 and 20
    or exists (
      select 1 from pg_catalog.unnest(p_external_user_ids) as user_id(value)
      where user_id.value is null or user_id.value !~ '^[UW][A-Z0-9]{2,31}$')
    or (p_outcome = 'failed') <> (p_failure_code is not null)
    or (p_failure_code is not null and p_failure_code !~ '^[a-z][a-z0-9_]{0,63}$')
  then
    raise exception using errcode = '22023',
      message = 'Slack member invite settlement input is invalid.';
  end if;

  select channel_row.* into channel_record
  from app.slack_channels as channel_row
  where channel_row.id = p_channel_id
  for update;
  if channel_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if channel_record.retired_at is not null then
    return query select 'ignored_retired'::text;
    return;
  end if;

  if p_outcome = 'invited' then
    select coalesce(pg_catalog.jsonb_agg(element), '[]'::jsonb) into remaining
    from pg_catalog.jsonb_array_elements(channel_record.pending_member_user_ids_json) as element
    where not ((element #>> '{}') = any (p_external_user_ids));
    update app.slack_channels as channel_row set
      pending_member_user_ids_json = remaining,
      updated_at = pg_catalog.transaction_timestamp()
    where channel_row.id = channel_record.id;
  else
    remaining := channel_record.pending_member_user_ids_json;
  end if;

  if p_failure_code in ('channel_not_found', 'not_in_channel') then
    perform private.mark_slack_channel_unhealthy_internal(
      channel_record.id, 'bot_removed', p_correlation_id);
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'slack.channel_member_invite_settled', 'slack_channel', channel_record.id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyId', channel_record.company_id,
      'outcome', p_outcome,
      'failureCode', p_failure_code,
      'settledCount', pg_catalog.cardinality(p_external_user_ids),
      'remainingCount', pg_catalog.jsonb_array_length(remaining)),
    pg_catalog.transaction_timestamp()
  );

  return query select 'settled'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- Worker commands: the submission
-- ---------------------------------------------------------------------------

create function private.claim_submission_delivery(
  p_submission_id uuid, p_worker_id text, p_claim_token uuid,
  p_lease_seconds integer, p_now timestamptz, p_gate_enabled boolean)
returns table (
  outcome text, channel_external_id text, installation_team_id text,
  candidate_name text, headline text, note_text text, linkedin_url text,
  role_title text, cpl_first_name text, action_nonce uuid, transcript jsonb,
  attempt integer, hold_reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submission_record app.submissions%rowtype;
  live_channel app.slack_channels%rowtype;
  installation_record app.slack_installations%rowtype;
  reason text;
  claimed record;
begin
  if p_submission_id is null or p_claim_token is null or p_now is null
    or p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'
    or p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 900
    or p_gate_enabled is null
  then
    raise exception using errcode = '22023',
      message = 'Submission delivery claim input is invalid.';
  end if;

  select submission_row.* into submission_record
  from app.submissions as submission_row
  where submission_row.id = p_submission_id
  for update;
  if submission_record.id is null then
    return query select 'not_found'::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::text, null::uuid,
      null::jsonb, null::integer, null::text;
    return;
  end if;

  if submission_record.status = 'posting'
    and submission_record.delivery_lease_expires_at > p_now
    and submission_record.delivery_claim_token <> p_claim_token
  then
    return query select 'already_claimed'::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::text, null::uuid,
      null::jsonb, null::integer, null::text;
    return;
  end if;
  if submission_record.status <> 'awaiting_delivery'
    and submission_record.status <> 'posting'
  then
    return query select 'not_awaiting'::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::text, null::uuid,
      null::jsonb, null::integer, null::text;
    return;
  end if;

  select channel_row.* into live_channel
  from app.slack_channels as channel_row
  where channel_row.company_id = submission_record.company_id
    and channel_row.retired_at is null;
  reason := case
    when not p_gate_enabled then 'gate_off'
    when live_channel.id is null then 'no_channel'
    when live_channel.status <> 'connected'::app.connection_status then 'channel_unhealthy'
    end;
  if reason is not null then
    -- An expired claim that can no longer post goes back to waiting.
    update app.submissions as submission_row set
      status = 'awaiting_delivery'::app.submission_status,
      delivery_hold_reason = reason,
      delivery_claim_token = null,
      delivery_lease_expires_at = null,
      updated_at = pg_catalog.transaction_timestamp()
    where submission_row.id = submission_record.id;
    return query select 'held'::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::text, null::uuid,
      null::jsonb, null::integer, reason;
    return;
  end if;

  select installation_row.* into installation_record
  from app.slack_installations as installation_row
  where installation_row.id = live_channel.slack_installation_id;

  update app.submissions as submission_row set
    status = 'posting'::app.submission_status,
    delivery_hold_reason = null,
    delivery_claim_token = p_claim_token,
    delivery_lease_expires_at = p_now + pg_catalog.make_interval(secs => p_lease_seconds),
    updated_at = pg_catalog.transaction_timestamp()
  where submission_row.id = submission_record.id;

  select
    person_row.full_name as candidate_name,
    (select snapshot.current_headline from app.person_profile_snapshots as snapshot
     where snapshot.person_id = candidacy_row.person_id
     order by snapshot.observed_at desc, snapshot.id desc limit 1) as headline,
    role_row.title as role_title,
    pg_catalog.split_part(pg_catalog.btrim(member_row.display_name), ' ', 1) as cpl_first_name,
    (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'author', coalesce(
          sender_member.display_name, sender_person.full_name,
          case when sender_inbox.id is not null
            then sender_inbox.first_name || ' ' || sender_inbox.last_name end,
          sender_participant.display_name_snapshot, sender_participant.address_snapshot,
          'Unknown'),
        'at', message_row.occurred_at,
        'body', message_row.body_text,
        'direction', message_row.direction::text) order by transcript_row.ordinal), '[]'::jsonb)
     from app.submission_transcript_messages as transcript_row
     join app.messages as message_row on message_row.id = transcript_row.message_id
     left join app.members as sender_member on sender_member.id = message_row.sender_member_id
     left join app.people as sender_person on sender_person.id = message_row.sender_person_id
     left join app.sending_inboxes as sender_inbox
       on sender_inbox.id = message_row.sender_sending_inbox_id
     left join lateral (
       select participant.display_name_snapshot, participant.address_snapshot
       from app.message_participants as participant
       where participant.message_id = message_row.id and participant.role = 'from'
       order by participant.ordinal limit 1) as sender_participant on true
     where transcript_row.submission_id = submission_record.id) as transcript
  into claimed
  from app.candidacies as candidacy_row
  join app.people as person_row on person_row.id = candidacy_row.person_id
  join app.roles as role_row on role_row.id = submission_record.role_id
  join app.members as member_row on member_row.id = submission_record.submitted_by_member_id
  where candidacy_row.id = submission_record.candidacy_id;

  return query select 'claimed'::text, live_channel.channel_id, installation_record.team_id,
    claimed.candidate_name, claimed.headline, submission_record.note_text,
    submission_record.linkedin_url_snapshot, claimed.role_title, claimed.cpl_first_name,
    submission_record.action_reference_nonce, claimed.transcript,
    submission_record.delivery_attempts::integer + 1, null::text;
end
$function$;

create function private.settle_submission_delivery(
  p_submission_id uuid, p_claim_token uuid, p_outcome text, p_message_ts text,
  p_channel_external_id text, p_error_code text, p_now timestamptz,
  p_correlation_id uuid)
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
    order by channel_row.retired_at desc nulls first
    limit 1;
    if live_channel.id is null then
      raise exception using errcode = '22023',
        message = 'The posted channel is not one of the Company''s channels.';
    end if;
    select installation_row.* into installation_record
    from app.slack_installations as installation_row
    where installation_row.id = live_channel.slack_installation_id;

    select person_row.full_name || ' for ' || role_row.title into card_summary
    from app.candidacies as candidacy_row
    join app.people as person_row on person_row.id = candidacy_row.person_id
    join app.roles as role_row on role_row.id = submission_record.role_id
    where candidacy_row.id = submission_record.candidacy_id;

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

  next_attempts := submission_record.delivery_attempts + 1;
  if p_outcome = 'retry' and next_attempts < 5 then
    update app.submissions as submission_row set
      status = 'awaiting_delivery'::app.submission_status,
      delivery_attempts = next_attempts,
      delivery_last_error = p_error_code,
      delivery_claim_token = null,
      delivery_lease_expires_at = null,
      updated_at = pg_catalog.transaction_timestamp()
    where submission_row.id = submission_record.id;
    -- Backs off a minute per attempt made so far.
    perform private.request_submission_delivery_internal(
      submission_record.id, p_correlation_id, null,
      p_now + pg_catalog.make_interval(mins => next_attempts));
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

-- The transcript goes up after the card settles, so it is accepted on a
-- pending submission against the claim token the settle left in place.
create function private.record_submission_transcript_posted(
  p_submission_id uuid, p_claim_token uuid, p_chunks jsonb, p_now timestamptz)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  submission_record app.submissions%rowtype;
  conversation_record app.conversations%rowtype;
  candidate_person_id uuid;
  chunk jsonb;
begin
  if p_submission_id is null or p_claim_token is null or p_now is null
    or p_chunks is null or pg_catalog.jsonb_typeof(p_chunks) <> 'array'
    or pg_catalog.jsonb_array_length(p_chunks) > 200
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_chunks) as element
      where pg_catalog.jsonb_typeof(element) <> 'object'
        or pg_catalog.jsonb_typeof(element -> 'ts') <> 'string'
        or pg_catalog.jsonb_typeof(element -> 'text') <> 'string'
        or (element ->> 'ts') !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
        or pg_catalog.char_length(element ->> 'text') > 40000)
  then
    raise exception using errcode = '22023',
      message = 'Submission transcript record input is invalid.';
  end if;

  select submission_row.* into submission_record
  from app.submissions as submission_row
  where submission_row.id = p_submission_id
  for update;
  if submission_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if submission_record.delivery_claim_token is distinct from p_claim_token
    or submission_record.status <> 'pending'
  then
    return query select 'claim_lost'::text;
    return;
  end if;
  if submission_record.transcript_posted_at is not null then
    return query select 'replayed'::text;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.conversations as conversation_row
  where conversation_row.id = submission_record.slack_conversation_id;
  select candidacy_row.person_id into candidate_person_id
  from app.candidacies as candidacy_row
  where candidacy_row.id = submission_record.candidacy_id;

  for chunk in select element from pg_catalog.jsonb_array_elements(p_chunks) as element loop
    insert into app.messages (
      conversation_id, company_id, role_id, candidacy_id, person_id, channel,
      direction, sender_actor_kind, sender_provider_connection_id, body_text,
      external_message_id, external_parent_message_id, provider_connection_id,
      delivery_status, sent_at, occurred_at
    ) values (
      conversation_record.id, submission_record.company_id, submission_record.role_id,
      submission_record.candidacy_id, candidate_person_id, 'slack'::app.message_channel,
      'outbound'::app.message_direction, 'provider'::app.actor_kind,
      conversation_record.provider_connection_id, chunk ->> 'text',
      chunk ->> 'ts', submission_record.slack_message_external_id,
      conversation_record.provider_connection_id, 'sent', p_now, p_now
    )
    on conflict (provider_connection_id, channel, external_message_id)
      where external_message_id is not null do nothing;
  end loop;

  update app.conversations as conversation_row set
    last_message_at = greatest(conversation_row.last_message_at, p_now),
    updated_at = pg_catalog.transaction_timestamp()
  where conversation_row.id = conversation_record.id;

  update app.submissions as submission_row set
    transcript_posted_at = p_now,
    updated_at = pg_catalog.transaction_timestamp()
  where submission_row.id = submission_record.id;

  return query select 'recorded'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

create function private.load_company_slack_channel(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1 from app.members as member_row
      where member_row.id = p_actor_member_id
        and member_row.auth_user_id = p_actor_auth_user_id
        and member_row.status = 'active'::app.member_status
    ) as allowed
  ),
  company as (
    select company_row.*
    from app.companies as company_row
    cross join actor
    where actor.allowed and company_row.id = p_company_id
  ),
  channel as (
    select pg_catalog.jsonb_build_object(
      'id', channel_row.id,
      'channelName', channel_row.channel_name,
      'status', channel_row.status::text,
      'inviteState', channel_row.invite_state,
      'invitedEmail', channel_row.invited_email::text,
      'inviteSentAt', channel_row.invite_sent_at,
      'inviteLastSentAt', channel_row.invite_last_sent_at,
      'healthReason', channel_row.health_reason,
      'lastCheckedAt', channel_row.last_checked_at,
      'remoteTeamCount', pg_catalog.jsonb_array_length(channel_row.remote_team_ids_json),
      'clientJoinedAt', channel_row.client_joined_at,
      'pendingInviteUserCount',
        pg_catalog.jsonb_array_length(channel_row.pending_member_user_ids_json),
      'permalinkChannelId', channel_row.channel_id,
      'installationTeamId', installation_row.team_id,
      'remoteTeamIds', channel_row.remote_team_ids_json,
      'inviteStateChangedAt', greatest(channel_row.invite_last_sent_at, channel_row.last_event_at)) as document
    from app.slack_channels as channel_row
    join company on company.id = channel_row.company_id
    left join app.slack_installations as installation_row
      on installation_row.id = channel_row.slack_installation_id
      and installation_row.installation_type = 'provena_workspace'
      and installation_row.revoked_at is null
    where channel_row.retired_at is null
  ),
  request as (
    select pg_catalog.jsonb_build_object(
      'id', request_row.id,
      'status', request_row.status,
      'failureCode', request_row.failure_code,
      'requestedName', request_row.requested_name,
      'createdAt', request_row.created_at) as document
    from app.slack_channel_requests as request_row
    join company on company.id = request_row.company_id
    order by request_row.created_at desc, request_row.id desc
    limit 1
  ),
  suggested_email as (
    select role_row.hiring_manager_email::text as value
    from app.roles as role_row
    join company on company.id = role_row.company_id
    where role_row.status <> 'archived'::app.role_status
      and role_row.hiring_manager_email is not null
    order by role_row.created_at desc, role_row.id desc
    limit 1
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', case
      when not actor.allowed then 'actor_forbidden'
      when company.id is null then 'not_found'
      else 'loaded' end,
    'channel', (select channel.document from channel),
    'request', (select request.document from request),
    'suggestedName', case when company.id is not null then pg_catalog.left(
      'provena-' || pg_catalog.regexp_replace(
        pg_catalog.lower(company.slug::text), '[^a-z0-9-]+', '-', 'g'), 80) end,
    'suggestedInviteEmail', (select suggested_email.value from suggested_email))
  from actor
  left join company on true;
$function$;

create function private.load_slack_connection_summary(
  p_actor_member_id uuid, p_actor_auth_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1 from app.members as member_row
      where member_row.id = p_actor_member_id
        and member_row.auth_user_id = p_actor_auth_user_id
        and member_row.status = 'active'::app.member_status
    ) as allowed
  ),
  connection as (
    select pg_catalog.jsonb_build_object(
      'status', connection_row.status::text,
      'lastCheckedAt', connection_row.last_health_check_at,
      'lastErrorCode', connection_row.last_error_code,
      'teamName', (
        select installation_row.team_name
        from app.slack_installations as installation_row
        where installation_row.provider_connection_id = connection_row.id
          and installation_row.installation_type = 'provena_workspace'
          and installation_row.revoked_at is null
        order by installation_row.installed_at desc nulls last
        limit 1)) as document
    from app.provider_connections as connection_row
    cross join actor
    where actor.allowed
      and connection_row.provider = 'slack'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  channels as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', channel_row.id,
      'companyId', company_row.id,
      'companyName', company_row.name,
      'companySlug', company_row.slug::text,
      'channelName', channel_row.channel_name,
      'status', channel_row.status::text,
      'healthReason', channel_row.health_reason,
      'inviteState', channel_row.invite_state)
      order by company_row.name, channel_row.id), '[]'::jsonb) as document
    from app.slack_channels as channel_row
    join app.companies as company_row on company_row.id = channel_row.company_id
    cross join actor
    where actor.allowed and channel_row.retired_at is null
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', case when actor.allowed then 'loaded' else 'actor_forbidden' end,
    'connection', case when actor.allowed then (select connection.document from connection) end,
    'channels', case when actor.allowed then (select channels.document from channels) end)
  from actor;
$function$;

-- The web app hosts the Slack callback route, and `accept_webhook_event` is
-- worker-only, so this wrapper resolves the global Slack connection for it.
-- An event delivered before the first probe creates the row as disconnected
-- rather than dropping the event.
create function private.accept_slack_event(
  p_event_type text, p_external_event_id text, p_payload jsonb,
  p_payload_sha256 text, p_received_at timestamptz, p_correlation_id uuid)
returns table (outcome text, webhook_inbox_id uuid, outbox_event_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  connection_public_id uuid;
begin
  if p_event_type is null or p_event_type !~ '^[a-z][a-z0-9_]{0,63}(:[a-z][a-z0-9_]{0,63})?$'
    or p_external_event_id is null or p_external_event_id !~ '^[A-Za-z0-9._-]{1,64}$'
    or p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object'
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$'
    or p_received_at is null or p_correlation_id is null
  then
    raise exception using errcode = '22023',
      message = 'Slack event input is invalid.';
  end if;

  insert into app.provider_connections as connection_row (
    provider, scope_type, scope_key, company_id, display_name, status,
    credential_secret_ref, config_json, capabilities_json, connected_at,
    last_health_check_at, last_error_code, created_by_member_id
  )
  values (
    'slack', 'global', 'global', null, 'Slack',
    'disconnected'::app.connection_status, null, '{}'::jsonb, '{}'::jsonb,
    null, null, 'not_probed', null
  )
  on conflict (provider, scope_type, scope_key) do nothing;

  select connection_row.public_id into connection_public_id
  from app.provider_connections as connection_row
  where connection_row.provider = 'slack'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global'
    and connection_row.revoked_at is null;
  if connection_public_id is null then
    return query select 'connection_not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  return query select accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
  from private.accept_webhook_event(
    'slack', connection_public_id, p_event_type, p_payload, p_payload_sha256,
    'slack:event:' || p_external_event_id, p_received_at, p_received_at,
    p_correlation_id) as accepted;
end
$function$;

-- Webhook claims are per provider now: the Instantly processor must not
-- swallow a Slack delivery nor the reverse. The five-argument door keeps its
-- callers and grants and claims Instantly's rows.
create function private.claim_webhook_deliveries(
  p_provider text,
  p_worker_id text,
  p_batch_size integer,
  p_lease_seconds integer,
  p_claim_token uuid,
  p_now timestamptz)
returns table (
  webhook_inbox_id uuid,
  provider_connection_id uuid,
  provider text,
  event_type text,
  payload_json jsonb,
  attempt_count integer,
  correlation_id uuid,
  received_at timestamptz,
  provider_workspace_id text)
language plpgsql security definer set search_path = '' as $function$
begin
  if p_provider is null or p_provider not in ('instantly', 'slack') then
    raise exception using errcode = '22023',
      message = 'Webhook claim provider is invalid.';
  end if;
  return query
  with claimable as (
    select inbox.id
    from app.webhook_inbox as inbox
    inner join app.provider_connections as connection
      on connection.id = inbox.provider_connection_id
      and connection.provider = inbox.provider
      and connection.revoked_at is null
    where inbox.provider = p_provider
      and inbox.status in ('pending', 'processing')
      and inbox.next_attempt_at <= p_now
      -- An expired lease is reclaimable. A crashed worker must not hold work
      -- for ever, and this is the only path that re-drives it.
      and (inbox.lease_expires_at is null or inbox.lease_expires_at <= p_now)
    order by inbox.next_attempt_at, inbox.id
    limit greatest(p_batch_size, 0)
    for update skip locked
  ), claimed as (
    update app.webhook_inbox as inbox
    set status = 'processing',
        claimed_by = p_worker_id,
        claim_token = p_claim_token,
        lease_expires_at = p_now + pg_catalog.make_interval(secs => p_lease_seconds),
        last_attempt_at = p_now,
        attempt_count = inbox.attempt_count + 1
    from claimable
    where inbox.id = claimable.id
    returning inbox.*
  )
  select claimed.id, claimed.provider_connection_id, claimed.provider,
    claimed.event_type, claimed.payload_json, claimed.attempt_count,
    claimed.correlation_id, claimed.received_at,
    nullif(connection.config_json ->> 'workspace_id', '')
  from claimed
  inner join app.provider_connections as connection
    on connection.id = claimed.provider_connection_id
    and connection.provider = claimed.provider
    and connection.revoked_at is null;
end
$function$;

create or replace function private.claim_webhook_deliveries(
  p_worker_id text,
  p_batch_size integer,
  p_lease_seconds integer,
  p_claim_token uuid,
  p_now timestamptz)
returns table (
  webhook_inbox_id uuid,
  provider_connection_id uuid,
  provider text,
  event_type text,
  payload_json jsonb,
  attempt_count integer,
  correlation_id uuid,
  received_at timestamptz,
  provider_workspace_id text)
language sql security definer set search_path = '' as $function$
  select * from private.claim_webhook_deliveries(
    'instantly', p_worker_id, p_batch_size, p_lease_seconds, p_claim_token, p_now);
$function$;

create function private.load_slack_channel_request(p_request_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'id', request_row.id,
    'companyId', request_row.company_id,
    'requestedName', request_row.requested_name,
    'inviteEmail', request_row.invite_email::text,
    'replacesChannelId', request_row.replaces_channel_id,
    'status', request_row.status,
    'failureCode', request_row.failure_code,
    'slackChannelId', request_row.slack_channel_id,
    'correlationId', request_row.correlation_id)
  from app.slack_channel_requests as request_row
  where request_row.id = p_request_id;
$function$;

create function private.load_slack_channel_for_worker(p_channel_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'id', channel_row.id,
    'companyId', channel_row.company_id,
    'channelExternalId', channel_row.channel_id,
    'installationTeamId', installation_row.team_id,
    'invitedEmail', channel_row.invited_email::text,
    'inviteId', channel_row.invite_id,
    'inviteState', channel_row.invite_state,
    'status', channel_row.status::text,
    'healthReason', channel_row.health_reason,
    'retired', channel_row.retired_at is not null,
    'pendingMemberUserIds', channel_row.pending_member_user_ids_json)
  from app.slack_channels as channel_row
  join app.slack_installations as installation_row
    on installation_row.id = channel_row.slack_installation_id
  where channel_row.id = p_channel_id;
$function$;

create function private.list_slack_channels_to_check()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'channels', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', channel_row.id,
      'channelExternalId', channel_row.channel_id,
      'installationTeamId', installation_row.team_id)
      order by channel_row.created_at, channel_row.id), '[]'::jsonb))
  from app.slack_channels as channel_row
  join app.slack_installations as installation_row
    on installation_row.id = channel_row.slack_installation_id
  where channel_row.retired_at is null;
$function$;

-- ---------------------------------------------------------------------------
-- X8: a Role's Slack channel is configured when its Company has a live,
-- connected one. Same signature and columns; the web grant survives.
-- ---------------------------------------------------------------------------
create or replace function private.load_role_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  role_title text,
  role_status text,
  company_id uuid,
  company_name text,
  company_slug text,
  hiring_manager_name text,
  hiring_manager_email text,
  scheduling_url text,
  weekly_approval_target smallint,
  slack_channel_configured boolean,
  job_description_version_id uuid,
  job_description_source_kind text,
  job_description_source_url text
)
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    ) as allowed
  ),
  found as (
    select
      role_row.id as role_id,
      role_row.title as role_title,
      role_row.status::text as role_status,
      company_row.id as company_id,
      company_row.name as company_name,
      company_row.slug::text as company_slug,
      role_row.hiring_manager_name,
      role_row.hiring_manager_email::text,
      role_row.scheduling_url,
      role_row.weekly_approval_target,
      exists (
        select 1 from app.slack_channels as channel_row
        where channel_row.company_id = company_row.id
          and channel_row.retired_at is null
          and channel_row.status = 'connected'::app.connection_status
      ) as slack_channel_configured,
      jd_row.id as job_description_version_id,
      jd_row.source_kind as job_description_source_kind,
      jd_row.source_url
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    left join app.job_description_versions as jd_row
      on jd_row.id = role_row.current_job_description_id
      and jd_row.role_id = role_row.id
      and jd_row.fetch_status = 'succeeded'::app.work_status
    cross join actor
    where actor.allowed and role_row.id = p_role_id
  )
  select
    case
      when not actor.allowed then 'actor_forbidden'
      when found.role_id is null then 'not_found'
      else 'loaded'
    end,
    found.role_id,
    found.role_title,
    found.role_status,
    found.company_id,
    found.company_name,
    found.company_slug,
    found.hiring_manager_name,
    found.hiring_manager_email,
    found.scheduling_url,
    found.weekly_approval_target,
    found.slack_channel_configured,
    found.job_description_version_id,
    found.job_description_source_kind,
    found.source_url
  from actor
  left join found on actor.allowed;
$function$;

-- ---------------------------------------------------------------------------
-- X1: Submit now requests delivery in its own transaction. The body is
-- 20260917050000's with one call after the transcript insert and the
-- in-flight predicate kept literally equal to the rebuilt index's.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- The Triage thread read's in-flight predicate must equal the rebuilt index's,
-- or a withdrawn submission would keep the reopened thread's Submit closed.
-- Patched by fragment, as 20260917070000 patched the same function.
-- ---------------------------------------------------------------------------
do $patch_triage_thread_in_flight$
declare
  definition text;
  fragment record;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_triage_thread(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  for fragment in
    select * from (values
      ($old$          where submission_row.candidacy_id = thread_record.candidacy_id
            and submission_row.status not in (
              'draft', 'approved', 'passed', 'bypassed', 'post_failed')) end),$old$,
       $new$          where submission_row.candidacy_id = thread_record.candidacy_id
            and submission_row.status not in (
              'draft', 'approved', 'passed', 'bypassed', 'post_failed', 'withdrawn')) end),$new$)
    ) as pair(old_fragment, new_fragment)
  loop
    if (pg_catalog.length(definition)
        - pg_catalog.length(pg_catalog.replace(definition, fragment.old_fragment, '')))
      / pg_catalog.length(fragment.old_fragment) <> 1
    then
      raise exception 'The Triage thread in-flight fragment must match exactly once.';
    end if;
    definition := pg_catalog.replace(definition, fragment.old_fragment, fragment.new_fragment);
  end loop;
  execute definition;
end
$patch_triage_thread_in_flight$;

-- ---------------------------------------------------------------------------
-- Privileges. The new table is readable by backup only; the runtime roles
-- reach it through the functions. Replaced functions keep their grants.
-- ---------------------------------------------------------------------------
alter table app.slack_channel_requests enable row level security;

revoke all privileges on table app.slack_channel_requests
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant select on table app.slack_channel_requests to provena_backup;

create policy slack_channel_requests_backup_select on app.slack_channel_requests
  as permissive for select to provena_backup using (true);

revoke all privileges on function
  private.raise_slack_operator_task(text, text, text, uuid, text, uuid, uuid, uuid, uuid),
  private.complete_slack_operator_task(text, text, uuid),
  private.request_submission_delivery_internal(uuid, uuid, uuid, timestamptz),
  private.request_submission_delivery_for_company(uuid, uuid),
  private.request_slack_channel_invite_internal(uuid, uuid, text, uuid, uuid),
  private.withdraw_submission_internal(uuid, uuid, uuid),
  private.mark_slack_channel_healthy_internal(uuid, jsonb, uuid),
  private.mark_slack_channel_unhealthy_internal(uuid, text, uuid),
  private.request_slack_channel(uuid, uuid, uuid, text, text, uuid, uuid, uuid),
  private.resend_slack_invitation(uuid, uuid, uuid, uuid, uuid, text),
  private.request_slack_channel_member(uuid, uuid, uuid, text, uuid, uuid),
  private.request_slack_channel_check(uuid, uuid, uuid, uuid),
  private.withdraw_submission(uuid, uuid, uuid, bigint, uuid, uuid),
  private.retry_submission_delivery(uuid, uuid, uuid, uuid, uuid),
  private.load_company_slack_channel(uuid, uuid, uuid),
  private.load_slack_connection_summary(uuid, uuid),
  private.accept_slack_event(text, text, jsonb, text, timestamptz, uuid),
  private.slack_member_user_ids_valid(jsonb),
  private.claim_webhook_deliveries(text, text, integer, integer, uuid, timestamptz),
  private.record_slack_connection_probe(text, text, text, text, text, text, text),
  private.settle_slack_channel_request(uuid, text, text, text, text, text, uuid),
  private.record_slack_invite_resent(uuid, text, uuid),
  private.settle_slack_channel_member_invite(uuid, text[], text, text, uuid),
  private.record_slack_channel_observation(uuid, text, text, jsonb, uuid),
  private.record_slack_invite_event(text, text, text, text, text, uuid),
  private.claim_submission_delivery(uuid, text, uuid, integer, timestamptz, boolean),
  private.settle_submission_delivery(uuid, uuid, text, text, text, text, timestamptz, uuid),
  private.record_submission_transcript_posted(uuid, uuid, jsonb, timestamptz),
  private.load_slack_channel_request(uuid),
  private.load_slack_channel_for_worker(uuid),
  private.list_slack_channels_to_check()
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.request_slack_channel(uuid, uuid, uuid, text, text, uuid, uuid, uuid),
  private.resend_slack_invitation(uuid, uuid, uuid, uuid, uuid, text),
  private.request_slack_channel_member(uuid, uuid, uuid, text, uuid, uuid),
  private.request_slack_channel_check(uuid, uuid, uuid, uuid),
  private.withdraw_submission(uuid, uuid, uuid, bigint, uuid, uuid),
  private.retry_submission_delivery(uuid, uuid, uuid, uuid, uuid),
  private.load_company_slack_channel(uuid, uuid, uuid),
  private.load_slack_connection_summary(uuid, uuid),
  private.accept_slack_event(text, text, jsonb, text, timestamptz, uuid)
to provena_web;

grant execute on function
  private.claim_webhook_deliveries(text, text, integer, integer, uuid, timestamptz),
  private.record_slack_connection_probe(text, text, text, text, text, text, text),
  private.settle_slack_channel_request(uuid, text, text, text, text, text, uuid),
  private.record_slack_invite_resent(uuid, text, uuid),
  private.settle_slack_channel_member_invite(uuid, text[], text, text, uuid),
  private.record_slack_channel_observation(uuid, text, text, jsonb, uuid),
  private.record_slack_invite_event(text, text, text, text, text, uuid),
  private.claim_submission_delivery(uuid, text, uuid, integer, timestamptz, boolean),
  private.settle_submission_delivery(uuid, uuid, text, text, text, text, timestamptz, uuid),
  private.record_submission_transcript_posted(uuid, uuid, jsonb, timestamptz),
  private.load_slack_channel_request(uuid),
  private.load_slack_channel_for_worker(uuid),
  private.list_slack_channels_to_check()
to provena_worker;

-- ---------------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------------
comment on table app.slack_channel_requests is
  'A Member''s request for a Company''s Slack Connect channel, settled by the worker that created it or could not. At most one open per Company.';
comment on column app.slack_channel_requests.requested_name is
  'The channel name asked for; the worker may store what Slack actually accepted on the channel.';
comment on column app.slack_channel_requests.invite_email is
  'The client address to invite once the channel exists.';
comment on column app.slack_channel_requests.replaces_channel_id is
  'The channel retired when this request was made, if any.';
comment on column app.slack_channel_requests.status is
  'requested until the worker settles it as created (slack_channel_id set) or failed (failure_code set).';
comment on column app.slack_channel_requests.failure_code is
  'Why the channel could not be created, as a label; set only when failed.';
comment on column app.slack_channel_requests.slack_channel_id is
  'The channel created for this request; set only when created.';
comment on column app.slack_channel_requests.idempotency_key is
  'The Member''s key, unique per Company.';
comment on column app.slack_channel_requests.correlation_id is
  'The correlation the request and its worker share.';
comment on column app.slack_channel_requests.settled_at is
  'When the worker settled the request; null while requested.';

comment on column app.slack_channels.invite_id is
  'Slack''s identifier for the email invitation sent when the channel was created.';
comment on column app.slack_channels.invited_email is
  'The client address the invitation went to.';
comment on column app.slack_channels.invite_state is
  'sent, accepted, declined or expired; null for a channel Provena did not invite anyone to.';
comment on column app.slack_channels.invite_sent_at is
  'When the first invitation was sent.';
comment on column app.slack_channels.invite_last_sent_at is
  'When the invitation was last sent; a resend within an hour is refused.';
comment on column app.slack_channels.health_reason is
  'Why the channel is disconnected: bot_removed, archived, client_disconnected or token_invalid. Null unless disconnected.';
comment on column app.slack_channels.last_checked_at is
  'When the worker last observed the channel.';
comment on column app.slack_channels.client_permission_granted_at is
  'When the client-side posting permission was granted; set at creation.';
comment on column app.slack_channels.client_joined_at is
  'When the first person from another workspace joined.';
comment on column app.slack_channels.retired_at is
  'When the channel was retired; status is revoked exactly then. Posted cards keep pointing at it.';
comment on column app.slack_channels.replaced_by_channel_id is
  'The channel that took over after retirement, once it was created.';
comment on column app.slack_channels.requested_by_member_id is
  'The Member whose request created the channel; null for a channel created outside the OS.';
comment on column app.slack_channels.pending_member_user_ids_json is
  'At most twenty Slack user ids a Member asked to invite and the worker has not settled; the invite event carries only the channel.';

comment on column app.submissions.delivery_hold_reason is
  'Why an awaiting submission is held: no_channel, channel_unhealthy or gate_off. Cleared when it is requested again.';
comment on column app.submissions.delivery_attempts is
  'Posting attempts that failed since the last Member retry; the fifth failure is final.';
comment on column app.submissions.delivery_request_count is
  'Delivery events appended so far; keys each one, because attempts reset and holds do not count.';
comment on column app.submissions.delivery_last_error is
  'The last posting failure, as a label.';
comment on column app.submissions.delivery_claim_token is
  'The worker claim that posted or is posting the card; kept after settle so the transcript post is accepted against it.';
comment on column app.submissions.delivery_lease_expires_at is
  'When the posting claim lapses; null unless posting.';
comment on column app.submissions.transcript_posted_at is
  'When the thread transcript was posted under the card.';
comment on column app.submissions.withdrawn_at is
  'When a Member withdrew the submission; status is withdrawn exactly then.';
comment on column app.submissions.withdrawn_by_member_id is
  'The Member who withdrew it.';
comment on column app.submissions.action_reference_nonce is
  'The secret half of every Slack action reference on the card; a decision must carry it.';

comment on function private.raise_slack_operator_task(text, text, text, uuid, text, uuid, uuid, uuid, uuid) is
  'Opens or returns the open operator task under a Slack dedupe key, carrying the subject''s Company, Role, candidacy and submission.';
comment on function private.complete_slack_operator_task(text, text, uuid) is
  'Completes the open task under a Slack dedupe key; false when none is open.';
comment on function private.request_submission_delivery_internal(uuid, uuid, uuid, timestamptz) is
  'Appends one delivery event for an awaiting submission and returns its id; internal.';
comment on function private.request_submission_delivery_for_company(uuid, uuid) is
  'Clears and re-requests every held submission of a Company; returns how many; internal.';
comment on function private.request_slack_channel_invite_internal(uuid, uuid, text, uuid, uuid) is
  'Appends one invite event for a channel by address or by user id; internal.';
comment on function private.withdraw_submission_internal(uuid, uuid, uuid) is
  'Withdraws a locked submission: status, card-update event when posted, Triage thread reopened, audit; internal.';
comment on function private.mark_slack_channel_healthy_internal(uuid, jsonb, uuid) is
  'Records a healthy observation on a locked channel; only a remote team connects it, completes the task and re-requests held deliveries; internal.';
comment on function private.mark_slack_channel_unhealthy_internal(uuid, text, uuid) is
  'Moves a locked channel to disconnected with a reason; on the edge raises the task; internal.';
comment on function private.request_slack_channel(uuid, uuid, uuid, text, text, uuid, uuid, uuid) is
  'Web: a Member asks for a Company''s Slack channel under a name no channel has held, optionally replacing the live one, which retires now.';
comment on function private.resend_slack_invitation(uuid, uuid, uuid, uuid, uuid, text) is
  'Web: sends the pending channel''s email invitation again, at most once an hour, to the stored address or a new one.';
comment on function private.request_slack_channel_member(uuid, uuid, uuid, text, uuid, uuid) is
  'Web: asks the worker to invite a Slack user to a connected channel; the id is kept on the channel.';
comment on function private.request_slack_channel_check(uuid, uuid, uuid, uuid) is
  'Web: queues one health check for a channel, returning the one already queued if any.';
comment on function private.withdraw_submission(uuid, uuid, uuid, bigint, uuid, uuid) is
  'Web: withdraws an undecided submission under its lock version and Member key.';
comment on function private.retry_submission_delivery(uuid, uuid, uuid, uuid, uuid) is
  'Web: requests a failed submission''s delivery again, refusing by name while the channel cannot take it.';
comment on function private.load_company_slack_channel(uuid, uuid, uuid) is
  'Web: a Company''s live channel, latest request and suggested name and address.';
comment on function private.load_slack_connection_summary(uuid, uuid) is
  'Web: the global Slack connection and every live channel, for Settings.';
comment on function private.accept_slack_event(text, text, jsonb, text, timestamptz, uuid) is
  'Web: accepts one Slack callback into the webhook inbox against the global Slack connection, creating it disconnected before the first probe.';
comment on function private.claim_webhook_deliveries(text, text, integer, integer, uuid, timestamptz) is
  'Worker: claims due webhook deliveries of one provider under a lease; the five-argument door claims Instantly''s.';
comment on function private.slack_member_user_ids_valid(jsonb) is
  'Whether a value is a list of at most twenty Slack user ids.';
comment on function private.record_slack_invite_resent(uuid, text, uuid) is
  'Worker: records the new invitation id after the email invitation was sent again.';
comment on function private.settle_slack_channel_member_invite(uuid, text[], text, text, uuid) is
  'Worker: settles a user invitation; invited ids leave the pending list, a failure leaves them, and one naming the bot''s absence disconnects the channel.';
comment on function private.record_slack_connection_probe(text, text, text, text, text, text, text) is
  'Worker: records the probe''s verdict on the global Slack connection and installation; a refused token disconnects every live channel, and a connected one re-requests submissions held by the gate.';
comment on function private.settle_slack_channel_request(uuid, text, text, text, text, text, uuid) is
  'Worker: settles a channel request as created, inserting the pending channel and re-requesting held deliveries, or failed.';
comment on function private.record_slack_channel_observation(uuid, text, text, jsonb, uuid) is
  'Worker: records a channel as healthy, unhealthy or not found; retired channels are ignored.';
comment on function private.record_slack_invite_event(text, text, text, text, text, uuid) is
  'Worker: applies one Slack membership or invitation event to the channel it names.';
comment on function private.claim_submission_delivery(uuid, text, uuid, integer, timestamptz, boolean) is
  'Worker: claims an awaiting submission for posting and returns what the card needs, or holds it by reason.';
comment on function private.settle_submission_delivery(uuid, uuid, text, text, text, text, timestamptz, uuid) is
  'Worker: settles a claimed posting as posted (pending, candidate submitted), retry (re-requested, five at most) or failed.';
comment on function private.record_submission_transcript_posted(uuid, uuid, jsonb, timestamptz) is
  'Worker: records the transcript replies posted under a pending card against the claim token.';
comment on function private.load_slack_channel_request(uuid) is
  'Worker: one channel request by id, or null.';
comment on function private.load_slack_channel_for_worker(uuid) is
  'Worker: one channel''s external identity, invitation and pending user invites, or null.';
comment on function private.list_slack_channels_to_check() is
  'Worker: every live channel''s id and external identity.';

reset search_path;
reset role;
commit;
