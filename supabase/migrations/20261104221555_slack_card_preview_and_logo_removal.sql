begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The bodies below are written against the serving definitions after the
-- readable-transcript activation: the presentation's favicon-service logo,
-- its employer-identity filter and formatter version 3. Refuse to install
-- them over anything else rather than revert a later change.
do $prerequisites$
declare
  serving text := pg_catalog.pg_get_functiondef('private.slack_submission_presentation(uuid)'::pg_catalog.regprocedure);
begin
  if pg_catalog.strpos(serving, 'google.com/s2/favicons') = 0
    or pg_catalog.strpos(serving, 'private.is_employer_identity_domain(') = 0
    or pg_catalog.strpos(serving, '''version'', 3,') = 0 then
    raise exception using errcode = '55000', message = 'slack_presentation_not_the_expected_serving_body';
  end if;
  if pg_catalog.to_regprocedure('private.triage_submission_linkedin_url(uuid)') is null
    or pg_catalog.to_regprocedure('private.triage_thread_owner_is_live(uuid)') is null then
    raise exception 'Slack card preview prerequisites are missing.';
  end if;
end
$prerequisites$;

alter table app.submissions
  add column employer_logo_removed boolean not null default false;
comment on column app.submissions.employer_logo_removed is
  'The submitting Member removed the employer logo from this card. Applies to this submission only; stored company data is unchanged.';

-- The transcript formatter a new snapshot selects. Activating another version
-- replaces only this function.
create function private.slack_transcript_formatter_version()
returns integer language sql immutable set search_path = '' as $function$
  select 3;
$function$;
comment on function private.slack_transcript_formatter_version() is
  'The transcript formatter version a new Slack submission snapshot freezes, and the one Submit''s preview composes with.';
revoke all on function private.slack_transcript_formatter_version() from public, anon, authenticated, provena_web, provena_worker, provena_backup;

-- The card's visuals depend only on the Candidacy, so Submit's preview and the
-- frozen presentation read this one selection.
create function private.slack_card_visuals(p_candidacy_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'photoUrl', case when snapshot.profile_redacted_at is null
      and pg_catalog.char_length(snapshot.photo_url) <= 2048
      and snapshot.photo_url ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(/[^[:space:]]*)?$'
      then snapshot.photo_url end,
    'employerName', case when snapshot.profile_redacted_at is null then snapshot.current_company_name end,
    'employerLogoUrl', case when snapshot.profile_redacted_at is null then employer.logo_url end)
  from app.candidacies candidacy
  join app.people person on person.id = candidacy.person_id
  left join app.person_profile_snapshots snapshot on snapshot.id = coalesce(candidacy.current_profile_snapshot_id, person.current_profile_snapshot_id)
    and snapshot.person_id = candidacy.person_id
  left join lateral (
    select coalesce(facts.logo_url, case
      when pg_catalog.length(job.value ->> 'employerDomain') <= 253
        and job.value ->> 'employerDomain' ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
        and job.value ->> 'employerDomain' !~ '(^www\.|\.localhost$)'
        and private.is_employer_identity_domain(job.value ->> 'employerDomain')
      then 'https://www.google.com/s2/favicons?domain=' || (job.value ->> 'employerDomain') || '&sz=64' end) as logo_url
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(snapshot.profile_json -> 'currentEmployment') = 'array'
      then snapshot.profile_json -> 'currentEmployment' else '[]'::jsonb end) with ordinality job(value, ordinal)
    left join app.company_facts facts on facts.provider = 'crust'
      and facts.provider_company_id = case
        when job.value ->> 'companyId' ~ '^[0-9]{1,15}$'
          then ((job.value ->> 'companyId')::pg_catalog.int8)::pg_catalog.text end
    where job.value ->> 'employerName' = snapshot.current_company_name
    order by job.ordinal limit 1
  ) employer on true
  where candidacy.id = p_candidacy_id;
$function$;
comment on function private.slack_card_visuals(uuid) is
  'Card photo, employer name and employer logo for a Candidacy: the scoped profile or person fallback, exact employer logo or the favicon-service URL for the saved employer domain. A link-shortener or job-board domain has no logo. Redacted scoped profiles never fall back.';
revoke all on function private.slack_card_visuals(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create or replace function private.slack_submission_presentation(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('version', private.slack_transcript_formatter_version())
    || private.slack_card_visuals(submission.candidacy_id)
    || case when submission.employer_logo_removed
      then pg_catalog.jsonb_build_object('employerLogoUrl', null) else '{}'::jsonb end
  from app.submissions submission
  where submission.id = p_submission_id;
$function$;
comment on function private.slack_submission_presentation(uuid) is
  'New cards freeze the Candidacy''s visuals from private.slack_card_visuals, the formatter version from private.slack_transcript_formatter_version, and the submitting Member''s logo removal.';
revoke all on function private.slack_submission_presentation(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create function private.slack_card_headline(p_person_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  select snapshot.current_headline
  from app.person_profile_snapshots snapshot where snapshot.person_id = p_person_id
  order by snapshot.observed_at desc, snapshot.id desc limit 1;
$function$;
comment on function private.slack_card_headline(uuid) is
  'The headline a submission card shows: the latest saved profile headline of the Person.';
revoke all on function private.slack_card_headline(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create function private.slack_card_sender_first_name(p_member_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  select pg_catalog.split_part(pg_catalog.btrim(member_row.display_name), ' ', 1)
  from app.members member_row where member_row.id = p_member_id;
$function$;
comment on function private.slack_card_sender_first_name(uuid) is
  'The first name a submission card credits: the first word of the submitting Member''s display name.';
revoke all on function private.slack_card_sender_first_name(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

-- The messages Submit freezes, in the order the card thread shows them.
create function private.triage_submission_transcript(p_conversation_id uuid)
returns table (ordinal integer, message_id uuid)
language sql stable security definer set search_path = '' as $function$
  select (pg_catalog.row_number() over (
      order by thread_message.occurred_at, thread_message.id) - 1)::integer,
    thread_message.id
  from app.messages as thread_message
  where thread_message.conversation_id = p_conversation_id
    and thread_message.direction in ('inbound', 'outbound');
$function$;
comment on function private.triage_submission_transcript(uuid) is
  'The inbound and outbound messages of a Triage thread that Submit freezes into the transcript, with their ordinals.';
revoke all on function private.triage_submission_transcript(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

-- One transcript line as the delivery snapshot freezes it, with the author
-- fallback the card thread prints.
create function private.slack_transcript_line(p_message_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
      'author', coalesce(sender_member.display_name, sender_person.full_name,
        case when sender_inbox.id is not null then sender_inbox.first_name || ' ' || sender_inbox.last_name end,
        sender_participant.display_name_snapshot, sender_participant.address_snapshot, 'Unknown'),
      'at', message.occurred_at, 'body', coalesce(message.body_text, ''),
      'direction', message.direction::text)
  from app.messages message
  left join app.members sender_member on sender_member.id = message.sender_member_id
  left join app.people sender_person on sender_person.id = message.sender_person_id
  left join app.sending_inboxes sender_inbox on sender_inbox.id = message.sender_sending_inbox_id
  left join lateral (select participant.display_name_snapshot, participant.address_snapshot
    from app.message_participants participant where participant.message_id = message.id
    and participant.role = 'from' order by participant.ordinal limit 1) sender_participant on true
  where message.id = p_message_id;
$function$;
comment on function private.slack_transcript_line(uuid) is
  'One frozen transcript line: author with its fallbacks, timestamp, body and direction.';
revoke all on function private.slack_transcript_line(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create or replace function private.submission_delivery_snapshot(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'candidateName', person.full_name, 'presentation', private.slack_submission_presentation(p_submission_id),
    'headline', private.slack_card_headline(person.id),
    'noteText', submission.note_text,
    'linkedinUrl', submission.linkedin_url_snapshot,
    'roleTitle', role_row.title,
    'cplFirstName', private.slack_card_sender_first_name(member_row.id),
    'transcript', (select coalesce(pg_catalog.jsonb_agg(
        private.slack_transcript_line(transcript.message_id) order by transcript.ordinal), '[]'::jsonb)
      from app.submission_transcript_messages transcript
      where transcript.submission_id = submission.id))
  from app.submissions submission
  join app.candidacies candidacy on candidacy.id = submission.candidacy_id
  join app.people person on person.id = candidacy.person_id
  join app.roles role_row on role_row.id = submission.role_id
  join app.members member_row on member_row.id = submission.submitted_by_member_id
  where submission.id = p_submission_id;
$function$;

-- Submit with the logo choice. The removal is part of the command hash only
-- when chosen, so a keep-logo command hashes exactly as the original door did
-- and an in-flight retry across this release still replays.
create function private.submit_from_triage(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid,
  p_note_text text, p_source_draft_id uuid, p_remove_employer_logo boolean)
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
    or p_correlation_id is null or p_remove_employer_logo is null or normalized_note is null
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
    (pg_catalog.jsonb_build_object(
      'command', 'submit_from_triage',
      'actorMemberId', p_actor_member_id,
      'conversationId', p_conversation_id,
      'noteText', normalized_note,
      'sourceDraftId', p_source_draft_id,
      'expectedLockVersion', p_expected_lock_version)
      || case when p_remove_employer_logo
        then pg_catalog.jsonb_build_object('employerLogoRemoved', true) else '{}'::jsonb end)::text,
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
  select private.triage_submission_linkedin_url(candidacy_row.person_id) into linkedin_url
  from app.candidacies as candidacy_row
  where candidacy_row.id = thread_record.candidacy_id;

  insert into app.submissions (
    id, candidacy_id, attempt_number, role_id, company_id, review_mode,
    role_brain_version_id, status, note_text, source_draft_id,
    submitted_by_member_id, post_requested_at, linkedin_url_snapshot,
    submitted_from_reply_message_id, employer_logo_removed
  ) values (
    created_submission_id, thread_record.candidacy_id, next_attempt,
    thread_record.role_id, thread_record.company_id,
    case when role_record.client_review_enabled then 'required' else 'bypassed' end,
    approved_version_id, 'awaiting_delivery'::app.submission_status, normalized_note,
    source_draft.id, p_actor_member_id, pg_catalog.transaction_timestamp(),
    linkedin_url, latest_reply_id, p_remove_employer_logo
  );

  insert into app.submission_transcript_messages (submission_id, ordinal, message_id)
  select created_submission_id, frozen.ordinal, frozen.message_id
  from private.triage_submission_transcript(p_conversation_id) as frozen;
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
      'employerLogoRemoved', p_remove_employer_logo,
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
comment on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean) is
  'Records a Triage submission, holds it for Slack delivery and records whether the Member removed the employer logo from this card.';
revoke all on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean) from public, anon, authenticated, provena_web, provena_worker, provena_backup;
grant execute on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean) to provena_web;

-- Rolling compatibility: a web build from before the preview keeps the logo.
create or replace function private.submit_from_triage(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid,
  p_note_text text, p_source_draft_id uuid)
returns table (
  outcome text, triage_lock_version bigint, last_actor_display_name text,
  submission_id uuid, was_replayed boolean)
language sql volatile security definer set search_path = '' as $function$
  select * from private.submit_from_triage(p_actor_member_id, p_actor_auth_user_id,
    p_conversation_id, p_expected_lock_version, p_idempotency_key, p_correlation_id,
    p_note_text, p_source_draft_id, false);
$function$;
comment on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid) is
  'Rolling-compatibility Submit for web builds without the card preview; keeps the employer logo.';

-- Submit's card and thread preview. It applies Submit's actor, thread and
-- owner checks without taking Submit's lock, reads nothing Submit would not
-- freeze, and contacts no provider. Message bodies leave only through this
-- result, for the Member's own page.
create function private.load_triage_submission_card_preview(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  thread_record app.conversations%rowtype;
  candidacy_record app.candidacies%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'actor_forbidden');
  end if;

  if p_conversation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'invalid_request');
  end if;

  select conversation_row.* into thread_record
  from app.conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.triage_state is not null;
  if thread_record.id is null
    or not private.triage_thread_owner_is_live(p_conversation_id) then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;
  if thread_record.status = 'unmatched' then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'thread_unmatched');
  end if;

  select candidacy_row.* into candidacy_record
  from app.candidacies as candidacy_row
  where candidacy_row.id = thread_record.candidacy_id;
  if candidacy_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', 'loaded',
    'card', pg_catalog.jsonb_build_object(
      'roleTitle', (select role_row.title from app.roles as role_row
        where role_row.id = thread_record.role_id),
      'cplFirstName', private.slack_card_sender_first_name(p_actor_member_id),
      'candidateName', (select person.full_name from app.people as person
        where person.id = candidacy_record.person_id),
      'headline', private.slack_card_headline(candidacy_record.person_id),
      'linkedinUrl', private.triage_submission_linkedin_url(candidacy_record.person_id),
      'presentation', private.slack_card_visuals(candidacy_record.id)),
    'transcript', pg_catalog.jsonb_build_object(
      'formatterVersion', private.slack_transcript_formatter_version(),
      'lines', (select coalesce(pg_catalog.jsonb_agg(
          private.slack_transcript_line(frozen.message_id) order by frozen.ordinal), '[]'::jsonb)
        from private.triage_submission_transcript(p_conversation_id) as frozen)));
end
$function$;
comment on function private.load_triage_submission_card_preview(uuid,uuid,uuid) is
  'Member door: the card facts, visuals and transcript lines Submit would freeze for this Triage thread, with the formatter version the snapshot would select. No provider call.';
revoke all on function private.load_triage_submission_card_preview(uuid,uuid,uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;
grant execute on function private.load_triage_submission_card_preview(uuid,uuid,uuid) to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)') is null
    or private.slack_transcript_formatter_version() <> 3 then
    raise exception 'Slack card preview objects are incomplete.';
  end if;
end
$check$;

-- Additive for both runtimes: the original Submit signature stays served, the
-- presentation keeps its version and every snapshot keeps its shape. Only the
-- new web build calls the new doors.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261104221555', '20261101021046', null);
reset search_path;
reset role;
commit;
