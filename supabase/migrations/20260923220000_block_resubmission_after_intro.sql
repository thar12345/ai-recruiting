begin;
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- A later candidate reply may reopen Triage after a confirmed intro, but it
-- cannot start another client approval attempt. Keep completed replay intact.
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

  -- A confirmed intro ends this candidacy's client approval path. Preserve
  -- completed idempotency replay above, but refuse every fresh submission.
  if exists (
    select 1 from app.triage_reply_sends as send_row
    where send_row.candidacy_id = thread_record.candidacy_id
      and send_row.is_intro and send_row.status = 'sent'
  ) then
    return query select 'intro_already_sent'::text, thread_record.triage_lock_version,
      null::text, null::uuid, false;
    return;
  end if;

  if exists(select 1 from app.candidacies where id=thread_record.candidacy_id and current_pipeline_state='client_passed') then
    return query select 'client_passed_for_role'::text,thread_record.triage_lock_version,null::text,null::uuid,false; return;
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

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260923220000', '20260923220000', null);

reset search_path;
reset role;
commit;
