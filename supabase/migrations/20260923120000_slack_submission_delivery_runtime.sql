-- Delivery recovery retains the first channel and content for every Submission.
-- No provider call occurs in these commands.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260923120000', '20260923041845', null);

alter table app.submissions
  add column delivery_channel_id uuid,
  add column delivery_snapshot_json jsonb,
  add column card_updated_at timestamptz,
  add column delivery_resume_after timestamptz,
  add column card_permalink text,
  add constraint submissions_card_permalink_check check (card_permalink is null or (
    slack_message_external_id is not null and pg_catalog.char_length(card_permalink) <= 2048
    and card_permalink ~ '^https://([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)*slack\.com(/[^[:space:]]*)?$')),
  add column withdrawal_notice_external_id text,
  add constraint submissions_delivery_channel_company_fkey
    foreign key (delivery_channel_id, company_id) references app.slack_channels(id, company_id),
  add constraint submissions_delivery_snapshot_check check (
    delivery_snapshot_json is null or pg_catalog.jsonb_typeof(delivery_snapshot_json) = 'object'),
  add constraint submissions_card_update_check check (
    (card_updated_at is null) = (withdrawal_notice_external_id is null)
    and (withdrawal_notice_external_id is null or (
      status = 'withdrawn' and slack_message_external_id is not null
      and withdrawal_notice_external_id ~ '^[0-9]{1,20}\.[0-9]{1,9}$')));

create table app.submission_slack_transcript_chunks (
  submission_id uuid not null references app.submissions(id),
  ordinal integer not null check (ordinal between 0 and 199),
  message_ts text not null check (message_ts ~ '^[0-9]{1,20}\.[0-9]{1,9}$'),
  body_text text not null check (pg_catalog.char_length(body_text) between 1 and 4000),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  primary key (submission_id, ordinal),
  unique (submission_id, message_ts)
);

-- The snapshot is captured once, before the first possible external effect.
create function private.submission_delivery_snapshot(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'candidateName', person.full_name,
    'headline', (select snapshot.current_headline
      from app.person_profile_snapshots snapshot where snapshot.person_id = person.id
      order by snapshot.observed_at desc, snapshot.id desc limit 1),
    'noteText', submission.note_text,
    'linkedinUrl', submission.linkedin_url_snapshot,
    'roleTitle', role_row.title,
    'cplFirstName', pg_catalog.split_part(pg_catalog.btrim(member_row.display_name), ' ', 1),
    'transcript', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'author', coalesce(sender_member.display_name, sender_person.full_name,
        case when sender_inbox.id is not null then sender_inbox.first_name || ' ' || sender_inbox.last_name end,
        sender_participant.display_name_snapshot, sender_participant.address_snapshot, 'Unknown'),
      'at', message.occurred_at, 'body', coalesce(message.body_text, ''),
      'direction', message.direction::text) order by transcript.ordinal), '[]'::jsonb)
      from app.submission_transcript_messages transcript
      join app.messages message on message.id = transcript.message_id
      left join app.members sender_member on sender_member.id = message.sender_member_id
      left join app.people sender_person on sender_person.id = message.sender_person_id
      left join app.sending_inboxes sender_inbox on sender_inbox.id = message.sender_sending_inbox_id
      left join lateral (select participant.display_name_snapshot, participant.address_snapshot
        from app.message_participants participant where participant.message_id = message.id
        and participant.role = 'from' order by participant.ordinal limit 1) sender_participant on true
      where transcript.submission_id = submission.id))
  from app.submissions submission
  join app.candidacies candidacy on candidacy.id = submission.candidacy_id
  join app.people person on person.id = candidacy.person_id
  join app.roles role_row on role_row.id = submission.role_id
  join app.members member_row on member_row.id = submission.submitted_by_member_id
  where submission.id = p_submission_id;
$function$;

-- Existing posted references are authoritative; no new destination is inferred.
update app.submissions set delivery_channel_id = slack_channel_id,
  delivery_snapshot_json = private.submission_delivery_snapshot(id)
where slack_channel_id is not null;

create function private.load_submission_delivery(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(submission.delivery_snapshot_json,
      private.submission_delivery_snapshot(submission.id)) || pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'submissionId', submission.id, 'status', submission.status::text,
    'channelId', channel.id, 'channelExternalId', channel.channel_id,
    'installationTeamId', installation.team_id,
    'channelReady', coalesce(channel.retired_at is null and channel.status = 'connected'
      and installation.status = 'connected' and installation.revoked_at is null
      and connection.status = 'connected' and connection.revoked_at is null, false),
    'claimToken', submission.delivery_claim_token,
    'cardMessageTs', submission.slack_message_external_id,
    'cardUrl', submission.card_permalink,
    'actionNonce', submission.action_reference_nonce,
    'postRequestedAt', submission.post_requested_at,
    'transcriptPostedAt', submission.transcript_posted_at,
    'withdrawnAt', submission.withdrawn_at,
    'withdrawnByName', withdrawn_member.display_name,
    'cardUpdatedAt', submission.card_updated_at,
    'resumeAfter', submission.delivery_resume_after,
    'withdrawalNoticeTs', submission.withdrawal_notice_external_id,
    'postedTranscriptChunks', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'ordinal', chunk.ordinal, 'ts', chunk.message_ts, 'text', chunk.body_text)
      order by chunk.ordinal), '[]'::jsonb)
      from app.submission_slack_transcript_chunks chunk where chunk.submission_id = submission.id))
  from app.submissions submission
  left join app.slack_channels channel on channel.id = submission.delivery_channel_id
  left join app.slack_installations installation on installation.id = channel.slack_installation_id
  left join app.provider_connections connection on connection.id = installation.provider_connection_id
  left join app.members withdrawn_member on withdrawn_member.id = submission.withdrawn_by_member_id
  where submission.id = p_submission_id;
$function$;

create or replace function private.claim_submission_delivery(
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

  if submission_record.delivery_resume_after > p_now
    or (submission_record.status = 'posting'
      and submission_record.delivery_lease_expires_at > p_now
      and submission_record.delivery_claim_token <> p_claim_token)
  then
    return query select 'already_claimed'::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::text, null::uuid,
      null::jsonb, null::integer, null::text;
    return;
  end if;
  if submission_record.status <> 'awaiting_delivery'
    and submission_record.status <> 'posting'
    and not (submission_record.status = 'withdrawn'
      and submission_record.delivery_channel_id is not null
      and submission_record.slack_message_external_id is null)
    and not (submission_record.status = 'post_failed' and submission_record.delivery_channel_id is not null
      and submission_record.slack_message_external_id is null
      and submission_record.delivery_last_error in ('message_not_yet_observed','history_unavailable','history_incomplete',
        'transport_failed','response_malformed','response_not_json',
        'request_timeout','internal_error','fatal_error','service_unavailable',
        'duplicate_message_metadata','effect_in_flight'))
  then
    return query select 'not_awaiting'::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::text, null::uuid,
      null::jsonb, null::integer, null::text;
    return;
  end if;

  select channel_row.* into live_channel
  from app.slack_channels as channel_row
  where channel_row.company_id = submission_record.company_id
    and ((submission_record.delivery_channel_id is not null
      and channel_row.id = submission_record.delivery_channel_id)
      or (submission_record.delivery_channel_id is null and channel_row.retired_at is null));
  reason := case
    when not p_gate_enabled then 'gate_off'
    when live_channel.id is null then 'no_channel'
    when submission_record.delivery_channel_id is null and (
      live_channel.status <> 'connected'::app.connection_status
      or not exists (select 1 from app.slack_installations installation
        join app.provider_connections connection on connection.id = installation.provider_connection_id
        where installation.id = live_channel.slack_installation_id
          and installation.status = 'connected' and installation.revoked_at is null
          and connection.status = 'connected' and connection.revoked_at is null))
      then 'channel_unhealthy'
    end;
  if reason is not null then
    -- An expired claim that can no longer post goes back to waiting.
    if submission_record.status = 'withdrawn' then
      return query select 'held'::text, null::text, null::text, null::text,
        null::text, null::text, null::text, null::text, null::text, null::uuid,
        null::jsonb, null::integer, reason;
      return;
    end if;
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
    status = case when submission_record.status = 'withdrawn' then submission_record.status
      else 'posting'::app.submission_status end,
    delivery_hold_reason = null,
    delivery_channel_id = coalesce(submission_row.delivery_channel_id, live_channel.id),
    delivery_snapshot_json = coalesce(submission_row.delivery_snapshot_json,
      private.submission_delivery_snapshot(submission_row.id)),
    delivery_claim_token = p_claim_token,
    delivery_lease_expires_at = case when submission_record.status = 'withdrawn' then null
      else p_now + pg_catalog.make_interval(secs => p_lease_seconds) end,
    updated_at = pg_catalog.transaction_timestamp()
  where submission_row.id = submission_record.id;

  select snapshot ->> 'candidateName' as candidate_name,
    snapshot ->> 'headline' as headline, snapshot ->> 'roleTitle' as role_title,
    snapshot ->> 'cplFirstName' as cpl_first_name, snapshot -> 'transcript' as transcript
  into claimed
  from (select delivery_snapshot_json as snapshot from app.submissions
    where id = p_submission_id) as frozen;

  return query select 'claimed'::text, live_channel.channel_id, installation_record.team_id,
    claimed.candidate_name, claimed.headline, submission_record.note_text,
    submission_record.linkedin_url_snapshot, claimed.role_title, claimed.cpl_first_name,
    submission_record.action_reference_nonce, claimed.transcript,
    submission_record.delivery_attempts::integer + 1, null::text;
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

-- Preserve the prior runtime signature across the additive deployment boundary.
create or replace function private.settle_submission_delivery(
  p_submission_id uuid, p_claim_token uuid, p_outcome text, p_message_ts text,
  p_channel_external_id text, p_error_code text, p_now timestamptz,
  p_correlation_id uuid)
returns table (outcome text, candidacy_transitioned boolean)
language sql volatile security definer set search_path = '' as $function$
  select * from private.settle_submission_delivery(p_submission_id, p_claim_token,
    p_outcome, p_message_ts, p_channel_external_id, p_error_code, p_now, p_correlation_id, null::integer)
$function$;

create or replace function private.retry_submission_delivery(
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
    and ((submission_record.delivery_channel_id is not null
      and channel_row.id = submission_record.delivery_channel_id)
      or (submission_record.delivery_channel_id is null and channel_row.retired_at is null));
  channel_refusal := case
    when live_channel.id is null then 'no_channel'
    when live_channel.retired_at is not null then 'channel_retired'
    when not exists (select 1 from app.slack_installations installation
      join app.provider_connections connection on connection.id = installation.provider_connection_id
      where installation.id = live_channel.slack_installation_id and installation.status = 'connected'
        and installation.revoked_at is null and connection.status = 'connected' and connection.revoked_at is null)
      then 'connection_unhealthy'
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

create or replace function private.record_submission_transcript_posted(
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
    or submission_record.status not in ('pending', 'approved', 'passed', 'withdrawn')
  then
    return query select 'claim_lost'::text;
    return;
  end if;
  if submission_record.transcript_posted_at is not null then
    return query select 'replayed'::text;
    return;
  end if;

  -- The final call also accepts the original all-at-once writer. Existing
  -- progress must agree; an interrupted worker never replaces a posted chunk.
  if exists (select 1 from app.submission_slack_transcript_chunks chunk_row
    where chunk_row.submission_id = p_submission_id and
      (p_chunks -> chunk_row.ordinal is null
        or p_chunks -> chunk_row.ordinal ->> 'ts' is distinct from chunk_row.message_ts
        or p_chunks -> chunk_row.ordinal ->> 'text' is distinct from chunk_row.body_text))
  then return query select 'chunk_mismatch'::text; return; end if;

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

create function private.record_submission_transcript_chunk(
  p_submission_id uuid, p_claim_token uuid, p_ordinal integer,
  p_message_ts text, p_text text)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $function$
declare
  submission app.submissions%rowtype;
  previous app.submission_slack_transcript_chunks%rowtype;
  conversation app.conversations%rowtype;
  recorded_at timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_submission_id is null or p_claim_token is null or p_ordinal is null
    or p_ordinal not between 0 and 199 or p_message_ts is null
    or p_message_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
    or p_text is null or pg_catalog.char_length(p_text) not between 1 and 4000
  then
    raise exception using errcode = '22023', message = 'Submission transcript chunk input is invalid.';
  end if;
  select * into submission from app.submissions where id = p_submission_id for update;
  if submission.id is null then return query select 'not_found'::text; return; end if;
  if submission.delivery_claim_token is distinct from p_claim_token
    or submission.status not in ('pending', 'approved', 'passed', 'withdrawn')
    or submission.slack_message_external_id is null
  then return query select 'claim_lost'::text; return; end if;
  select * into previous from app.submission_slack_transcript_chunks
  where submission_id = p_submission_id and ordinal = p_ordinal;
  if previous.submission_id is not null then
    return query select case when previous.message_ts = p_message_ts and previous.body_text = p_text
      then 'replayed' else 'conflict' end::text;
    return;
  end if;
  if submission.transcript_posted_at is not null then
    return query select 'already_completed'::text; return;
  end if;
  if p_ordinal <> (select pg_catalog.count(*) from app.submission_slack_transcript_chunks
    where submission_id = p_submission_id)
  then return query select 'out_of_order'::text; return; end if;
  insert into app.submission_slack_transcript_chunks(submission_id, ordinal, message_ts, body_text)
  values(p_submission_id, p_ordinal, p_message_ts, p_text);
  -- Each confirmed reply belongs in unified history even if a later withdrawal
  -- stops the remaining transcript. The final marker is intentionally separate.
  select * into conversation from app.conversations where id = submission.slack_conversation_id;
  insert into app.messages(conversation_id, company_id, role_id, candidacy_id, person_id,
    channel, direction, sender_actor_kind, sender_provider_connection_id,
    body_text, external_message_id, external_parent_message_id, provider_connection_id,
    delivery_status, sent_at, occurred_at)
  select conversation.id, submission.company_id, submission.role_id, submission.candidacy_id,
    candidacy.person_id, 'slack', 'outbound', 'provider', conversation.provider_connection_id,
    p_text, p_message_ts, submission.slack_message_external_id, conversation.provider_connection_id,
    'sent', recorded_at, recorded_at
  from app.candidacies candidacy where candidacy.id = submission.candidacy_id
  on conflict (provider_connection_id, channel, external_message_id)
    where external_message_id is not null do nothing;
  update app.conversations set last_message_at = greatest(last_message_at, recorded_at),
    updated_at = recorded_at where id = conversation.id;
  return query select 'recorded'::text;
end
$function$;

create function private.mark_submission_card_updated(
  p_submission_id uuid, p_card_message_ts text, p_notice_ts text, p_now timestamptz)
returns table(outcome text)
language plpgsql volatile security definer set search_path = '' as $function$
declare
  submission app.submissions%rowtype;
  conversation app.conversations%rowtype;
begin
  if p_submission_id is null or p_card_message_ts is null or p_notice_ts is null
    or p_card_message_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
    or p_notice_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$' or p_now is null
    or p_notice_ts = p_card_message_ts
  then raise exception using errcode = '22023', message = 'Submission card update input is invalid.'; end if;
  select * into submission from app.submissions where id = p_submission_id for update;
  if submission.id is null then return query select 'not_found'::text; return; end if;
  if submission.status <> 'withdrawn'
    or submission.slack_message_external_id is distinct from p_card_message_ts
  then return query select 'stale'::text; return; end if;
  if submission.card_updated_at is not null then
    return query select case when submission.withdrawal_notice_external_id = p_notice_ts
      then 'replayed' else 'conflict' end::text; return;
  end if;
  select * into conversation from app.conversations where id = submission.slack_conversation_id;
  insert into app.messages(conversation_id, company_id, role_id, candidacy_id, person_id,
    channel, direction, sender_actor_kind, sender_provider_connection_id,
    body_text, external_message_id, external_parent_message_id, provider_connection_id,
    delivery_status, sent_at, occurred_at)
  select conversation.id, submission.company_id, submission.role_id, submission.candidacy_id,
    candidacy.person_id, 'slack', 'outbound', 'provider', conversation.provider_connection_id,
    'Withdrawn by Provena. No action needed.', p_notice_ts, p_card_message_ts, conversation.provider_connection_id,
    'sent', p_now, p_now
  from app.candidacies candidacy where candidacy.id = submission.candidacy_id
  on conflict (provider_connection_id, channel, external_message_id)
    where external_message_id is not null do nothing;
  update app.submissions set card_updated_at = p_now, withdrawal_notice_external_id = p_notice_ts,
    updated_at = pg_catalog.transaction_timestamp() where id = p_submission_id;
  update app.conversations set last_message_at = greatest(last_message_at, p_now)
    where id = conversation.id;
  return query select 'recorded'::text;
end
$function$;

create function private.record_submission_card_permalink(p_submission_id uuid, p_card_message_ts text, p_permalink text)
returns table(outcome text) language plpgsql volatile security definer set search_path = '' as $function$
declare submission app.submissions%rowtype;
begin
  if p_submission_id is null or p_card_message_ts is null
    or p_card_message_ts !~ '^[0-9]{1,20}\.[0-9]{1,9}$'
    or p_permalink is null or pg_catalog.char_length(p_permalink) > 2048
    or p_permalink !~ '^https://([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)*slack\.com(/[^[:space:]]*)?$'
  then raise exception using errcode = '22023', message = 'Submission permalink receipt is invalid.'; end if;
  select * into submission from app.submissions where id = p_submission_id for update;
  if submission.id is null then return query select 'not_found'::text; return; end if;
  if submission.slack_message_external_id is distinct from p_card_message_ts then
    return query select 'stale'::text; return; end if;
  if submission.card_permalink is not null then
    return query select case when submission.card_permalink = p_permalink then 'replayed' else 'conflict' end::text; return;
  end if;
  update app.submissions set card_permalink = p_permalink, updated_at = pg_catalog.transaction_timestamp()
    where id = p_submission_id;
  return query select 'recorded'::text;
end
$function$;

create function private.defer_submission_delivery(p_submission_id uuid, p_retry_after_seconds integer, p_now timestamptz)
returns table(outcome text) language plpgsql volatile security definer set search_path = '' as $function$
begin
  if p_submission_id is null or p_now is null or p_retry_after_seconds is null
    or p_retry_after_seconds not between 0 and 86400 then
    raise exception using errcode = '22023', message = 'Submission retry delay is invalid.';
  end if;
  update app.submissions set delivery_resume_after = greatest(delivery_resume_after,
    p_now + pg_catalog.make_interval(secs => p_retry_after_seconds)),
    updated_at = pg_catalog.transaction_timestamp() where id = p_submission_id;
  return query select case when found then 'deferred'::text else 'not_found'::text end;
end
$function$;

create function private.list_submission_deliveries_to_resume(p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Submission recovery limit is invalid.';
  end if;
  return (select coalesce(pg_catalog.jsonb_agg(candidate.id order by candidate.updated_at, candidate.id), '[]'::jsonb)
    from (select submission.id, submission.updated_at from app.submissions submission
      where (submission.delivery_resume_after is null or submission.delivery_resume_after <= pg_catalog.transaction_timestamp())
        and ((submission.status = 'posting' and submission.delivery_lease_expires_at <= pg_catalog.transaction_timestamp())
        or (submission.status = 'post_failed' and submission.delivery_channel_id is not null
          and submission.slack_message_external_id is null
          and submission.delivery_last_error in ('message_not_yet_observed','history_unavailable','history_incomplete',
        'transport_failed','response_malformed','response_not_json',
        'request_timeout','internal_error','fatal_error','service_unavailable',
        'duplicate_message_metadata','effect_in_flight'))
        or (submission.status in ('pending','approved','passed') and submission.transcript_posted_at is null)
        or (submission.slack_message_external_id is not null and submission.card_permalink is null)
        or (submission.status = 'withdrawn' and submission.card_updated_at is null
          and submission.delivery_channel_id is not null))
      order by submission.updated_at, submission.id limit p_limit) candidate);
end
$function$;

-- This projection is private to Member reads; it never exposes claim tokens,
-- action nonces, the frozen transcript or provider effects to the browser.
create function private.submission_delivery_member_document(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'submissionId', submission.id, 'status', submission.status::text,
    'holdReason', submission.delivery_hold_reason, 'errorCode', submission.delivery_last_error,
    'lockVersion', submission.lock_version, 'companyName', company.name, 'companySlug', company.slug::text,
    'channelStatus', channel.status::text, 'channelHealthReason', channel.health_reason,
    'cardUrl', submission.card_permalink,
    'postRequestedAt', submission.post_requested_at, 'postedAt', submission.posted_at,
    'transcriptPostedAt', submission.transcript_posted_at, 'withdrawnAt', submission.withdrawn_at,
    'withdrawnByName', withdrawn_member.display_name)
  from app.submissions submission
  join app.companies company on company.id = submission.company_id
  left join app.slack_channels channel on channel.id = coalesce(submission.slack_channel_id, submission.delivery_channel_id,
    (select live.id from app.slack_channels live where live.company_id = submission.company_id and live.retired_at is null))
  left join app.slack_installations installation on installation.id = channel.slack_installation_id
  left join app.members withdrawn_member on withdrawn_member.id = submission.withdrawn_by_member_id
  where submission.id = p_submission_id;
$function$;

create function private.load_submission_delivery_state(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  submission_id_value uuid;
begin
  if not exists (select 1 from app.members member_row where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id and member_row.status = 'active')
  then return pg_catalog.jsonb_build_object('outcome','actor_forbidden'); end if;
  if not exists (select 1 from app.conversations conversation where conversation.id = p_conversation_id
    and conversation.triage_state is not null)
  then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  select submission.id into submission_id_value
  from app.submissions submission
  join app.messages origin on origin.id = submission.submitted_from_reply_message_id
  where origin.conversation_id = p_conversation_id
  order by submission.attempt_number desc, submission.id desc limit 1;
  return pg_catalog.jsonb_build_object('outcome','loaded', 'delivery',
    private.submission_delivery_member_document(submission_id_value));
end
$function$;

-- The older reader remains available to deployed runtimes whose row parser
-- expects its original exact keys. Both versions use one transaction snapshot.
create function private.load_member_sending_facets_with_client_delivery(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_campaign_id uuid, p_page_membership_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  document jsonb;
  members jsonb;
begin
  document := private.load_member_sending_facets(
    p_actor_member_id, p_actor_auth_user_id, p_campaign_id, p_page_membership_ids);
  if document ->> 'outcome' <> 'loaded' then return document; end if;
  select coalesce(pg_catalog.jsonb_agg(row_item.value || pg_catalog.jsonb_build_object(
    'clientDelivery', (select pg_catalog.jsonb_build_object(
      'submissionId', submission.id, 'conversationId', (select conversation_id from app.messages
        where id = submission.submitted_from_reply_message_id), 'status', submission.status::text,
      'holdReason', submission.delivery_hold_reason, 'errorCode', submission.delivery_last_error,
      'postedAt', submission.posted_at, 'postRequestedAt', submission.post_requested_at,
      'withdrawnAt', submission.withdrawn_at,
      'companyName', (select name from app.companies where id = submission.company_id))
      from app.campaign_memberships membership join app.submissions submission
        on submission.candidacy_id = membership.candidacy_id
      where membership.id = (row_item.value ->> 'membershipId')::uuid
        and membership.campaign_id = p_campaign_id
      order by submission.attempt_number desc, submission.id desc limit 1))
    order by row_item.ordinal), '[]'::jsonb) into members
  from pg_catalog.jsonb_array_elements(document -> 'members') with ordinality as row_item(value, ordinal);
  return pg_catalog.jsonb_set(document, '{members}', members)
    || pg_catalog.jsonb_build_object('schemaVersion', 2);
end
$function$;

create function private.protect_submission_delivery_identity()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if (old.delivery_channel_id is not null and new.delivery_channel_id is distinct from old.delivery_channel_id)
    or (old.delivery_snapshot_json is not null and new.delivery_snapshot_json is distinct from old.delivery_snapshot_json)
  then raise exception using errcode = '23514', message = 'Submission delivery identity is immutable.'; end if;
  return new;
end
$function$;
create trigger submissions_delivery_identity_immutable
before update on app.submissions for each row execute function private.protect_submission_delivery_identity();

create trigger submission_slack_transcript_chunks_immutable
before update or delete on app.submission_slack_transcript_chunks
for each row execute function private.reject_immutable_product_row();

alter table app.submission_slack_transcript_chunks enable row level security;
revoke all on app.submission_slack_transcript_chunks from public, anon, authenticated, service_role,
  authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant select on app.submission_slack_transcript_chunks to provena_backup;
create policy submission_slack_transcript_chunks_backup_select on app.submission_slack_transcript_chunks
  for select to provena_backup using (true);

revoke all on function
  private.submission_delivery_snapshot(uuid), private.load_submission_delivery(uuid),
  private.settle_submission_delivery(uuid,uuid,text,text,text,text,timestamptz,uuid,integer),
  private.record_submission_transcript_chunk(uuid,uuid,integer,text,text),
  private.mark_submission_card_updated(uuid,text,text,timestamptz),
  private.list_submission_deliveries_to_resume(integer),
  private.defer_submission_delivery(uuid,integer,timestamptz),
  private.record_submission_card_permalink(uuid,text,text),
  private.submission_delivery_member_document(uuid),
  private.load_submission_delivery_state(uuid,uuid,uuid),
  private.load_member_sending_facets_with_client_delivery(uuid,uuid,uuid,uuid[]),
  private.protect_submission_delivery_identity()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_submission_delivery(uuid),
  private.settle_submission_delivery(uuid,uuid,text,text,text,text,timestamptz,uuid,integer),
  private.record_submission_transcript_chunk(uuid,uuid,integer,text,text),
  private.mark_submission_card_updated(uuid,text,text,timestamptz),
  private.list_submission_deliveries_to_resume(integer),
  private.defer_submission_delivery(uuid,integer,timestamptz),
  private.record_submission_card_permalink(uuid,text,text) to provena_worker;
grant execute on function private.load_submission_delivery_state(uuid,uuid,uuid),
  private.load_member_sending_facets_with_client_delivery(uuid,uuid,uuid,uuid[]) to provena_web;

comment on column app.submissions.delivery_channel_id is 'The original delivery destination, retained across uncertainty and channel replacement.';
comment on column app.submissions.delivery_snapshot_json is 'Frozen card facts and email transcript captured before the first possible card post.';
comment on column app.submissions.card_permalink is 'Slack-owned HTTPS permalink returned by chat.getPermalink for the confirmed original card.';
comment on column app.submissions.delivery_resume_after is 'Earliest provider retry time, including Slack Retry-After for card, transcript and withdrawal work.';
comment on column app.submissions.card_updated_at is 'When the withdrawn card and its one thread notice were confirmed at Slack.';
comment on column app.submissions.withdrawal_notice_external_id is 'The Slack timestamp of the one withdrawal notice under the card.';
comment on table app.submission_slack_transcript_chunks is 'Durable ordered transcript reply receipts, immutable through the runtime commands.';
comment on column app.submission_slack_transcript_chunks.submission_id is 'The Submission whose frozen transcript is being posted.';
comment on column app.submission_slack_transcript_chunks.ordinal is 'The zero-based chunk position in the composed transcript.';
comment on column app.submission_slack_transcript_chunks.message_ts is 'Slack timestamp confirmed for this chunk.';
comment on column app.submission_slack_transcript_chunks.body_text is 'The exact plain text posted for this chunk.';
comment on column app.submission_slack_transcript_chunks.created_at is 'When this chunk receipt was first stored.';
comment on function private.submission_delivery_snapshot(uuid) is 'Internal card and transcript snapshot composer; no runtime grant.';
comment on function private.settle_submission_delivery(uuid,uuid,text,text,text,text,timestamptz,uuid,integer) is 'Worker-only exact-token settlement respecting provider Retry-After in durable retry scheduling.';
comment on function private.load_submission_delivery(uuid) is 'Worker-only sensitive delivery state for recovery, with the original channel and frozen content.';
comment on function private.record_submission_transcript_chunk(uuid,uuid,integer,text,text) is 'Worker-only exact-token append of the next transcript chunk, replay-safe and conflict refusing.';
comment on function private.mark_submission_card_updated(uuid,text,text,timestamptz) is 'Worker-only receipt for a withdrawn card rewrite and its unique bot thread notice.';
comment on function private.record_submission_card_permalink(uuid,text,text) is 'Worker-only exact-card receipt of the provider permalink, immutable after first record.';
comment on function private.defer_submission_delivery(uuid,integer,timestamptz) is 'Worker-only monotonic durable retry delay shared by event and recovery paths.';
comment on function private.list_submission_deliveries_to_resume(integer) is 'Worker-only bounded IDs of incomplete card or transcript work.';
comment on function private.submission_delivery_member_document(uuid) is 'Internal content-free delivery projection shared by Member readers.';
comment on function private.load_submission_delivery_state(uuid,uuid,uuid) is 'Active-Member-pair delivery state for the latest Submission from a Triage thread.';
comment on function private.load_member_sending_facets_with_client_delivery(uuid,uuid,uuid,uuid[]) is 'Active-Member-pair Sending facets plus the latest candidacy-scoped client delivery state.';
comment on function private.protect_submission_delivery_identity() is 'Refuses changing an already pinned delivery channel or frozen card snapshot.';

reset search_path;
reset role;
commit;
