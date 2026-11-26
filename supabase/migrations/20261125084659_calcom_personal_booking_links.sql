begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create table app.candidacy_booking_refs (
  candidacy_id uuid not null,
  ref text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidacy_booking_refs_pkey primary key (candidacy_id),
  constraint candidacy_booking_refs_candidacy_fkey foreign key (candidacy_id)
    references app.candidacies (id) on delete restrict,
  constraint candidacy_booking_refs_ref_key unique (ref),
  constraint candidacy_booking_refs_ref_check check (ref ~ '^[A-Za-z0-9_-]{22}$')
);
comment on table app.candidacy_booking_refs is
  'One opaque 16-byte base64url reference per candidacy, carried in the candidate''s booking link as metadata[provena_ref]. It names nobody; it resolves to a candidacy only on a cal.com connection of the same Company.';

alter table app.candidacy_booking_refs enable row level security;
revoke all on app.candidacy_booking_refs from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
grant select on app.candidacy_booking_refs to provena_backup;
create policy backup_select on app.candidacy_booking_refs for select to provena_backup using (true);

create function private.new_booking_ref()
returns text language sql volatile security definer set search_path = '' as $function$
  select pg_catalog.rtrim(pg_catalog.translate(
    pg_catalog.encode(extensions.gen_random_bytes(16), 'base64'), '+/', '-_'), '=')
$function$;
comment on function private.new_booking_ref() is
  'Sixteen random bytes as unpadded base64url: the 22-character booking reference.';

-- A reference exists from the moment a candidate can be introduced, so the
-- read doors that build the intro and its draft can stay read-only.
create function private.ensure_candidacy_booking_ref()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if new.current_pipeline_state in ('client_approved', 'introduced') then
    insert into app.candidacy_booking_refs (candidacy_id, ref)
    values (new.id, private.new_booking_ref())
    on conflict (candidacy_id) do nothing;
  end if;
  return new;
end
$function$;
comment on function private.ensure_candidacy_booking_ref() is
  'Trigger: gives a candidacy its booking reference when it reaches client_approved or introduced.';
create trigger candidacies_booking_ref after insert or update of current_pipeline_state on app.candidacies
  for each row execute function private.ensure_candidacy_booking_ref();

insert into app.candidacy_booking_refs (candidacy_id, ref)
select c.id, private.new_booking_ref() from app.candidacies c
where c.current_pipeline_state in ('client_approved', 'introduced', 'scheduled', 'interviewing', 'offer')
on conflict (candidacy_id) do nothing;

-- The candidate's own booking link: the Role's cal.com link plus their
-- reference, but only while that Role's hiring manager has a live cal.com
-- connection at the Company. Anything else keeps the plain link.
create function private.candidacy_scheduling_url(p_candidacy_id uuid, p_scheduling_url text)
returns text language sql stable security definer set search_path = '' as $function$
  select case
    when p_scheduling_url is null or p_candidacy_id is null then p_scheduling_url
    when p_scheduling_url !~* '^https://(app\.)?cal\.(com|eu)/[^?#[:space:]]+$' then p_scheduling_url
    else coalesce((
      select p_scheduling_url || '?metadata[provena_ref]=' || ref_row.ref
      from app.candidacies c
      join app.roles r on r.id = c.role_id
      join app.candidacy_booking_refs ref_row on ref_row.candidacy_id = c.id
      join app.calcom_accounts a on a.company_id = r.company_id
        and a.hiring_manager_email = pg_catalog.lower(r.hiring_manager_email::text)
      join app.provider_connections pc on pc.id = a.provider_connection_id
        and pc.status in ('connected', 'degraded')
      where c.id = p_candidacy_id), p_scheduling_url)
  end
$function$;
comment on function private.candidacy_scheduling_url(uuid, text) is
  'The per-candidacy booking link for intros and drafts: the plain cal.com link with metadata[provena_ref] when the Role''s hiring manager is connected, otherwise the stored link unchanged.';

-- The booking door gains reference matching and the move to scheduled.
create or replace function private.apply_calcom_booking(p_connection_id uuid, p_booking jsonb, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  account app.calcom_accounts%rowtype;
  existing app.calcom_bookings%rowtype;
  uid_value text := p_booking->>'uid';
  previous_value text := nullif(p_booking->>'previousUid', '');
  status_value text := p_booking->>'status';
  start_value timestamptz;
  end_value timestamptz;
  updated_value timestamptz;
  event_type_value bigint;
  emails text[];
  match_count integer;
  ref_value text := nullif(p_booking->>'provenaRef', '');
  match_method_value text := 'email';
  transition record;
  transitioned boolean := false;
  matched_candidacy uuid;
  matched_email text;
  booking_id uuid;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_connection_id is null or p_correlation_id is null or pg_catalog.jsonb_typeof(p_booking) <> 'object'
    or uid_value is null or uid_value !~ '^[A-Za-z0-9_-]{1,128}$'
    or (previous_value is not null and previous_value !~ '^[A-Za-z0-9_-]{1,128}$')
    or status_value is null or status_value not in ('accepted', 'pending', 'cancelled', 'rejected')
    or pg_catalog.jsonb_typeof(p_booking->'attendeeEmails') is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_booking->'attendeeEmails') > 50 then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;
  begin
    start_value := (p_booking->>'startAt')::timestamptz;
    end_value := (p_booking->>'endAt')::timestamptz;
    updated_value := (p_booking->>'providerUpdatedAt')::timestamptz;
    event_type_value := (p_booking->>'eventTypeId')::bigint;
  exception when others then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end;
  if start_value is null or end_value is null or end_value < start_value then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;
  select * into account from app.calcom_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or not exists (select 1 from app.provider_connections
    where id = p_connection_id and provider = 'calcom' and status in ('connected', 'degraded')) then
    return pg_catalog.jsonb_build_object('outcome', 'connection_unavailable');
  end if;
  select pg_catalog.array_agg(distinct pg_catalog.lower(pg_catalog.btrim(value)))
  into emails from pg_catalog.jsonb_array_elements_text(p_booking->'attendeeEmails') as value
  where pg_catalog.length(value) between 3 and 254;

  -- The original of a rescheduled booking reports itself cancelled; the row
  -- already follows the new uid, so that report is stale.
  select * into existing from app.calcom_bookings
  where provider_connection_id = p_connection_id and previous_uid = uid_value and booking_uid <> uid_value
  limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
  end if;
  select * into existing from app.calcom_bookings
  where provider_connection_id = p_connection_id
    and (booking_uid = uid_value or (previous_value is not null and booking_uid = previous_value))
  order by (booking_uid = uid_value) desc limit 1 for update;
  if existing.id is not null then
    if existing.provider_updated_at is not null and updated_value is not null
      and updated_value < existing.provider_updated_at then
      return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
    end if;
    update app.calcom_bookings set
      booking_uid = uid_value,
      previous_uid = case when booking_uid <> uid_value then booking_uid else previous_uid end,
      event_type_id = coalesce(event_type_value, event_type_id),
      status = status_value, start_at = start_value, end_at = end_value,
      cancelled_at = case when status_value = 'cancelled' then coalesce(cancelled_at, now_value) else null end,
      provider_updated_at = coalesce(updated_value, provider_updated_at),
      updated_at = now_value
    where id = existing.id;
    return pg_catalog.jsonb_build_object('outcome', 'updated', 'bookingId', existing.id,
      'candidacyId', existing.candidacy_id, 'matchState', existing.match_state);
  end if;

  -- A reference resolves only to a candidacy on a Role of this connection's
  -- own Company; a reference from anywhere else matches nothing and the
  -- attendee email is tried instead.
  if ref_value is not null and ref_value ~ '^[A-Za-z0-9_-]{22}$' then
    select c.id into matched_candidacy
    from app.candidacy_booking_refs ref_row
    join app.candidacies c on c.id = ref_row.candidacy_id
    join app.roles r on r.id = c.role_id and r.company_id = account.company_id
    where ref_row.ref = ref_value
      and c.current_pipeline_state in ('client_approved', 'introduced', 'scheduled', 'interviewing', 'offer');
    if matched_candidacy is not null then
      match_count := 1;
      match_method_value := 'ref';
      select pg_catalog.lower(m.normalized_value::text) into matched_email
      from app.candidacies c join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email'
      where c.id = matched_candidacy and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]))
      limit 1;
    end if;
  end if;

  if match_method_value = 'email' then
  -- Candidates introduced (or later) on this Company's Roles whose email is an
  -- attendee. A Role of another Company never matches.
  select pg_catalog.count(distinct c.id), (pg_catalog.array_agg(distinct c.id))[1],
    (pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text)))[1]
  into match_count, matched_candidacy, matched_email
  from app.candidacies c
  join app.roles r on r.id = c.role_id and r.company_id = account.company_id
  join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
  where c.current_pipeline_state in ('introduced', 'scheduled', 'interviewing', 'offer')
    and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]));
  end if;
  if match_count = 0 then
    return pg_catalog.jsonb_build_object('outcome', 'dropped');
  end if;
  insert into app.calcom_bookings (
    provider_connection_id, company_id, booking_uid, previous_uid, event_type_id, status,
    start_at, end_at, attendee_email, provena_ref, candidacy_id, match_method, match_state,
    provider_updated_at, cancelled_at, correlation_id)
  values (p_connection_id, account.company_id, uid_value, previous_value, event_type_value, status_value,
    start_value, end_value, matched_email,
    case when match_method_value = 'ref' then ref_value else null end,
    case when match_count = 1 then matched_candidacy else null end, match_method_value,
    case when match_count = 1 then 'matched' else 'ambiguous' end,
    updated_value, case when status_value = 'cancelled' then now_value else null end, p_correlation_id)
  returning id into booking_id;
  -- The first provider-driven stage move: an accepted booking moves only an
  -- introduced candidacy, and only to scheduled. Any later stage is recorded
  -- on the booking and left alone.
  if match_count = 1 and status_value = 'accepted' and exists (
    select 1 from app.candidacies where id = matched_candidacy and current_pipeline_state = 'introduced') then
    select * into transition from private.transition_candidate(matched_candidacy, 'scheduled', 'provider',
      null, null, null, p_connection_id, 'calcom_booking', booking_id, null, null, now_value,
      p_correlation_id, null, pg_catalog.jsonb_build_object('matchMethod', match_method_value));
    transitioned := transition.outcome in ('transitioned', 'already_applied');
  end if;
  return pg_catalog.jsonb_build_object('outcome', case when match_count = 1 then 'matched' else 'ambiguous' end,
    'bookingId', booking_id, 'candidacyId', case when match_count = 1 then matched_candidacy else null end,
    'matchState', case when match_count = 1 then 'matched' else 'ambiguous' end,
    'transitioned', transitioned);
end
$function$;
comment on function private.apply_calcom_booking(uuid, jsonb, uuid) is
  'Worker door shared by cal.com webhooks and reconciliation. Keeps a booking only when it is already stored, carries a reference to a candidacy at the connection''s Company, or matches the attendee email of a candidate introduced there; anything else is dropped with no write. An accepted booking moves an introduced candidacy to scheduled through private.transition_candidate as the provider; later stages are only recorded. Outcomes: matched, ambiguous, updated, stale, dropped, connection_unavailable, invalid.';

-- The intro thread and the reply drafter now carry the candidate's own
-- booking link; both definitions are otherwise unchanged.
CREATE OR REPLACE FUNCTION private.load_triage_thread(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  thread_record app.conversations%rowtype;
  latest_reply app.replies%rowtype;
  latest_message app.messages%rowtype;
  resolved_company_id uuid;
  resolved_role_id uuid;
  person_record app.people%rowtype;
  handoff_record app.reply_classification_handoffs%rowtype;
  label_event app.reply_label_events%rowtype;
  edge_case app.triage_edge_cases%rowtype;
  receiving_address text;
  candidate_json jsonb;
  facts_json jsonb;
  label_json jsonb;
  classification_json jsonb;
  closing_json jsonb;
  acknowledgement_json jsonb;
  sequence_json jsonb;
  tasks_json jsonb;
  edge_json jsonb;
  messages_json jsonb;
  job_live boolean;
  reply_message_ids uuid[];
  observation_ids text[];
  closing_feedback app.feedback_events%rowtype;
  closing_submission app.submissions%rowtype;
  closing_chips jsonb;
  closing_text text;
  provider_stop_pending boolean := false;
  stop_unconfirmed_open boolean := false;
  anti_patterns_json jsonb;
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
  if thread_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;

  select reply_row.* into latest_reply
  from app.replies as reply_row
  join app.messages as message_row on message_row.id = reply_row.message_id
  where message_row.conversation_id = thread_record.id
  order by reply_row.received_at desc, reply_row.message_id desc
  limit 1;
  select message_row.* into latest_message
  from app.messages as message_row
  where message_row.id = latest_reply.message_id;

  select pg_catalog.array_agg(reply_row.message_id),
    pg_catalog.array_agg(reply_row.sending_observation_id::text)
      filter (where reply_row.sending_observation_id is not null)
  into reply_message_ids, observation_ids
  from app.replies as reply_row
  join app.messages as message_row on message_row.id = reply_row.message_id
  where message_row.conversation_id = thread_record.id;

  if thread_record.status = 'unmatched' then
    select inbox.company_id, role_row.id, participant.address_snapshot
    into resolved_company_id, resolved_role_id, receiving_address
    from app.message_participants as participant
    left join app.sending_inboxes as inbox on inbox.id = participant.sending_inbox_id
    left join app.roles as role_row on role_row.id = private.sending_inbox_current_role(inbox.id)
    where participant.message_id = latest_reply.message_id
      and participant.role = 'to'
    order by participant.ordinal
    limit 1;
  else
    resolved_company_id := thread_record.company_id;
    resolved_role_id := thread_record.role_id;
  end if;

  if thread_record.candidacy_id is not null then
    select person_row.* into person_record
    from app.candidacies as candidacy_row
    join app.people as person_row on person_row.id = candidacy_row.person_id
    where candidacy_row.id = thread_record.candidacy_id;
    candidate_json := pg_catalog.jsonb_build_object(
      'name', person_record.full_name,
      'currentTitle', person_record.current_title,
      'currentCompanyName', person_record.current_company_name,
      'suppressed', private.find_person_suppression(
        thread_record.company_id, person_record.id) is not null);
  end if;

  job_live := exists (
    select 1 from app.reply_classification_jobs as job_row
    where job_row.active_message_id = latest_reply.message_id);

  select edge_row.* into edge_case
  from app.triage_edge_cases as edge_row
  where edge_row.reply_message_id = any (reply_message_ids)
    and edge_row.type in ('alternate_email', 'referral', 'third_party',
      'machine_reply', 'other')
  order by edge_row.created_at desc, edge_row.id desc
  limit 1;

  -- Pending while a stop carrying the Person's suppression at the Company has
  -- not settled, found through the suppression hold that names it because the
  -- cascade reuses an open stop of any cause. Settled states are the closed
  -- side, so a state added later reads as pending. The unconfirmed-stop task is
  -- looked for on such a stop in any state.
  if thread_record.triage_state = 'handled'
    and thread_record.close_outcome = 'not_interested'
    and person_record.id is not null
  then
    provider_stop_pending := exists (
      select 1 from app.enrollment_control_transitions as transition
      join app.enrollment_holds as suppression_hold
        on suppression_hold.sequence_enrollment_id = transition.sequence_enrollment_id
        and suppression_hold.source_transition_id = transition.id
        and suppression_hold.cause = 'suppression'
      where transition.person_id = person_record.id
        and transition.company_id = thread_record.company_id
        and transition.kind = 'stop'
        and transition.state not in ('done', 'failed', 'superseded'));
    stop_unconfirmed_open := exists (
      select 1
      from app.enrollment_control_transitions as transition
      join app.enrollment_holds as suppression_hold
        on suppression_hold.sequence_enrollment_id = transition.sequence_enrollment_id
        and suppression_hold.source_transition_id = transition.id
        and suppression_hold.cause = 'suppression'
      join app.operator_tasks as task_row
        on task_row.dedupe_key = 'enrollment_stop_unconfirmed:' || transition.id::text
      where transition.person_id = person_record.id
        and transition.company_id = thread_record.company_id
        and transition.kind = 'stop'
        and task_row.status = 'open');
  end if;

  facts_json := pg_catalog.jsonb_build_object(
    'status', thread_record.status,
    'triageState', thread_record.triage_state,
    'closeOutcome', thread_record.close_outcome,
    'handledAt', thread_record.handled_at,
    'reopenedAt', thread_record.reopened_at,
    'currentLabel', thread_record.current_label,
    'currentLabelSource', latest_reply.current_label_source,
    'classificationState', latest_reply.classification_state,
    'classificationJobLive', job_live,
    'latestInboundContentAvailable',
      coalesce(latest_message.content_availability = 'available', false),
    'latestReplyFromDifferentAddress', coalesce(latest_reply.address_differs, false),
    'providerStopPending', provider_stop_pending,
    'edgeTag', edge_case.type);

  -- The event that set the label the reply currently carries.
  select event_row.* into label_event
  from app.reply_label_events as event_row
  where event_row.reply_message_id = latest_reply.message_id
    and event_row.source = latest_reply.current_label_source
  order by event_row.occurred_at desc, event_row.id desc
  limit 1;

  label_json := pg_catalog.jsonb_build_object(
    'current', thread_record.current_label,
    'source', latest_reply.current_label_source,
    'setByMemberDisplayName', case when label_event.source = 'member'
      then private.triage_member_display_name(label_event.member_id) end,
    'setAt', label_event.occurred_at,
    'latestMemberLabelEventId', (
      select event_row.id
      from app.reply_label_events as event_row
      where event_row.reply_message_id = latest_reply.message_id
        and event_row.source = 'member'
        and event_row.member_id = p_actor_member_id
      order by event_row.occurred_at desc, event_row.id desc
      limit 1));

  classification_json := pg_catalog.jsonb_build_object(
    'state', latest_reply.classification_state,
    'errorCode', latest_reply.classification_error_code,
    'rationale', latest_reply.classification_rationale,
    'predictedLabel', latest_reply.predicted_label,
    'jobLive', job_live,
    'attemptNumber', (
      select pg_catalog.max(job_row.attempt_number)
      from app.reply_classification_jobs as job_row
      where job_row.message_id = latest_reply.message_id));

  -- The closing record is the one written at the close's transaction
  -- timestamp. A reopen never moves `handled_at`, so it is still found after a
  -- new reply reopens the thread.
  if thread_record.close_outcome in ('declined', 'not_interested') then
    select feedback_row.* into closing_feedback
    from app.feedback_events as feedback_row
    where feedback_row.source_type = 'reply'
      and feedback_row.source_id = any (reply_message_ids)
      and feedback_row.occurred_at = thread_record.handled_at
      and feedback_row.kind = case thread_record.close_outcome
        when 'declined' then 'triage_decline'::app.feedback_kind
        else 'candidate_not_interested'::app.feedback_kind end
    order by feedback_row.recorded_at desc, feedback_row.id desc
    limit 1;
    if closing_feedback.id is not null then
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'code', chip.code,
          -- Each outcome's standard set is closed and is the same allow-list
          -- its closing command enforces; anything else a Decline stored is an
          -- anti-pattern item id, labelled by its immutable item.
          'kind', case when chip.code = any (case thread_record.close_outcome
              when 'declined' then array['too_senior', 'too_junior',
                'wrong_domain_or_industry', 'location_does_not_work',
                'comp_expectations_too_far_apart', 'not_a_fit_for_role']
              else array['comp_too_low', 'happy_where_they_are', 'not_looking',
                'wrong_location', 'wrong_seniority', 'bad_timing'] end)
            then 'standard' else 'anti_pattern' end,
          'label', item_row.display_text)
        order by chip.chip_position), '[]'::jsonb)
      into closing_chips
      from pg_catalog.jsonb_array_elements_text(
          coalesce(closing_feedback.structured_feedback_json -> 'chips', '[]'::jsonb))
        with ordinality as chip(code, chip_position)
      left join app.role_brain_items as item_row
        on thread_record.close_outcome = 'declined'
        and item_row.id::text = chip.code;
      closing_text := closing_feedback.reason_text;
    end if;
  elsif thread_record.close_outcome = 'dismissed' then
    select edge_row.details_json ->> 'detail' into closing_text
    from app.triage_edge_cases as edge_row
    where edge_row.reply_message_id = any (reply_message_ids)
      and edge_row.type = 'not_a_candidate'
      and edge_row.created_at = thread_record.handled_at
    order by edge_row.id desc
    limit 1;
  elsif thread_record.close_outcome = 'submitted' then
    select submission_row.* into closing_submission
    from app.submissions as submission_row
    where submission_row.submitted_from_reply_message_id = any (reply_message_ids)
      and submission_row.created_at = thread_record.handled_at
    order by submission_row.id desc
    limit 1;
  end if;

  closing_json := pg_catalog.jsonb_build_object(
    'closeOutcome', thread_record.close_outcome,
    'handledAt', thread_record.handled_at,
    'handledByDisplayName',
      private.triage_member_display_name(thread_record.handled_by_member_id),
    'reopenedAt', thread_record.reopened_at,
    'reopenedFromOutcome', thread_record.reopened_from_outcome,
    'closeReasonSummary', thread_record.close_reason_summary,
    'closeReasonSource', thread_record.close_reason_source,
    'chips', closing_chips,
    'text', closing_text,
    'submissionId', closing_submission.id,
    'submissionNote', closing_submission.note_text);

  select handoff_row.* into handoff_record
  from app.reply_classification_handoffs as handoff_row
  where handoff_row.message_id = latest_reply.message_id;

  acknowledgement_json := pg_catalog.jsonb_build_object(
    'handoffState', handoff_record.state,
    'outcome', latest_reply.triage_acknowledgement_outcome,
    -- Only a failed handoff is a refusal: a pending one is still Sending's to
    -- recover and redeliver.
    'refused', coalesce(
      latest_reply.triage_accepted_at is not null
      and handoff_record.state = 'failed'
      and latest_reply.triage_acknowledgement_outcome in ('stale_generation', 'not_found'),
      false));

  sequence_json := pg_catalog.jsonb_build_object(
    'stoppedAt', (
      select pg_catalog.min(enrollment.completed_at)
      from app.enrollment_conversations as mapping
      join app.sequence_enrollments as enrollment
        on enrollment.id = mapping.sequence_enrollment_id
      where mapping.conversation_id = thread_record.id
        and enrollment.status = 'replied'::app.sequence_status),
    'heldRoles', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'roleId', held.role_id, 'roleTitle', held.role_title)
        order by held.role_title, held.role_id)
      from (
        select distinct role_row.id as role_id, role_row.title as role_title
        from app.enrollment_holds as hold
        join app.sequence_enrollments as enrollment
          on enrollment.id = hold.sequence_enrollment_id
        join app.candidacies as candidacy_row on candidacy_row.id = enrollment.candidacy_id
        join app.roles as role_row on role_row.id = candidacy_row.role_id
        where hold.cause = 'replied_on_other_role'
          and hold.cleared_at is null
          and hold.company_id = thread_record.company_id
          and enrollment.person_id = person_record.id
      ) as held
    ), '[]'::jsonb));

  tasks_json := pg_catalog.jsonb_build_object(
    'unattributedInboundOpen', exists (
      select 1 from app.operator_tasks as task_row
      where task_row.status = 'open'
        and task_row.dedupe_key in (
          select 'sending_unattributed_inbound:' || observation_id
          from pg_catalog.unnest(observation_ids) as observation_id)),
    'threadIdentityConflictOpen', exists (
      select 1 from app.operator_tasks as task_row
      where task_row.status = 'open'
        and task_row.dedupe_key in (
          select 'reply_thread_identity_conflict:' || observation_id
          from pg_catalog.unnest(observation_ids) as observation_id)),
    'handoffBudgetExhaustedOpen', exists (
      select 1 from app.operator_tasks as task_row
      where task_row.status = 'open'
        and task_row.dedupe_key in (
          select 'reply_handoff:' || reply_id::text
          from pg_catalog.unnest(reply_message_ids) as reply_id)),
    'intakeFailedOpen', exists (
      select 1 from app.operator_tasks as task_row
      where task_row.status = 'open'
        and task_row.dedupe_key in (
          select 'triage_intake_failed:' || reply_id::text
          from pg_catalog.unnest(reply_message_ids) as reply_id)),
    'acknowledgementRefusedOpen', exists (
      select 1 from app.operator_tasks as task_row
      where task_row.status = 'open'
        and task_row.dedupe_key in (
          select 'triage_ack_refused:' || reply_id::text
          from pg_catalog.unnest(reply_message_ids) as reply_id)),
    'stopUnconfirmedOpen', stop_unconfirmed_open);

  if edge_case.id is not null then
    edge_json := pg_catalog.jsonb_build_object(
      'type', edge_case.type,
      'detail', edge_case.details_json ->> 'detail',
      'alternateAddress', edge_case.details_json ->> 'alternateAddress',
      'taggedByDisplayName',
        private.triage_member_display_name(edge_case.assigned_member_id),
      'taggedAt', edge_case.created_at);
  end if;

  if thread_record.status <> 'unmatched' then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'itemId', item_row.id,
        'text', item_row.display_text)
      order by item_row.ordinal, item_row.id), '[]'::jsonb)
    into anti_patterns_json
    from app.role_brains as brain_row
    join app.role_brain_items as item_row
      on item_row.role_brain_version_id = brain_row.current_version_id
    where brain_row.role_id = resolved_role_id
      and item_row.section = 'anti_pattern';
  end if;

  select coalesce(pg_catalog.jsonb_agg(shaped.message_json
      order by shaped.occurred_at, shaped.message_id), '[]'::jsonb)
  into messages_json
  from (
    select message_row.occurred_at, message_row.id as message_id,
      pg_catalog.jsonb_build_object(
        'messageId', message_row.id,
        'direction', message_row.direction::text,
        'senderKind', sender.kind,
        'senderDisplayName', case sender.kind
          when 'candidate' then coalesce(sender_person.full_name, owner_person.full_name)
          when 'mailbox' then sender_inbox.first_name || ' ' || sender_inbox.last_name
          when 'member' then private.triage_member_display_name(message_row.sender_member_id)
          end,
        'senderAddress', case sender.kind
          when 'candidate' then coalesce(observation.observed_lead_email, (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'from'
            order by participant.ordinal limit 1))
          when 'unmatched_sender' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'from'
            order by participant.ordinal limit 1)
          when 'mailbox' then sender_inbox.email::text
          when 'member' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'from'
            order by participant.ordinal limit 1)
          end,
        'recipientAddress', case sender.kind
          when 'candidate' then observation.observed_mailbox_address
          when 'unmatched_sender' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'to'
            order by participant.ordinal limit 1)
          when 'member' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'to'
            order by participant.ordinal limit 1)
          end,
        'occurredAt', message_row.occurred_at,
        'subject', message_row.subject,
        'body', case when message_row.content_availability = 'available'
          then message_row.body_text end,
        'contentAvailable', message_row.content_availability = 'available',
        'stepPosition', step.position,
        'stepCount', case when step.campaign_version_id is not null then (
          select pg_catalog.count(*)::integer from app.campaign_steps as step_row
          where step_row.campaign_version_id = step.campaign_version_id) end,
        'isReply', reply_row.message_id is not null,
        'addressDiffers', coalesce(reply_row.address_differs, false)) as message_json
    from app.messages as message_row
    cross join lateral (
      select case
        -- A linked reply keeps its provider sender and gains its Person.
        when message_row.direction = 'inbound'
          and (message_row.sender_actor_kind = 'person' or message_row.person_id is not null)
          then 'candidate'
        when message_row.direction = 'inbound' then 'unmatched_sender'
        when message_row.sender_actor_kind = 'member' then 'member'
        else 'mailbox' end as kind
    ) as sender
    left join app.replies as reply_row on reply_row.message_id = message_row.id
    left join app.sending_observations as observation
      on observation.id = reply_row.sending_observation_id
    left join app.people as sender_person on sender_person.id = message_row.sender_person_id
    left join app.people as owner_person on owner_person.id = message_row.person_id
    left join app.sending_inboxes as sender_inbox
      on sender_inbox.id = message_row.sender_sending_inbox_id
    left join lateral (
      select step_row.position, step_row.campaign_version_id
      from app.sequence_step_executions as execution
      join app.campaign_steps as step_row on step_row.id = execution.campaign_step_id
      where execution.message_id = message_row.id
      limit 1
    ) as step on true
    where message_row.conversation_id = thread_record.id
      and not exists (select 1 from app.sending_history_corrections correction where correction.duplicate_message_id = message_row.id)
      and not exists(select 1 from app.triage_reply_send_history_corrections correction where correction.duplicate_message_id=message_row.id)
  ) as shaped;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', 'loaded',
    'generatedAt', pg_catalog.transaction_timestamp(),
    'thread', pg_catalog.jsonb_build_object(
      'conversationId', thread_record.id,
      'status', thread_record.status,
      'triageState', thread_record.triage_state,
      'triageLockVersion', thread_record.triage_lock_version,
      'companyId', resolved_company_id,
      'companyName', (select company_row.name from app.companies as company_row
        where company_row.id = resolved_company_id),
      'companySlug', (select company_row.slug::text from app.companies as company_row
        where company_row.id = resolved_company_id),
      'declineAntiPatterns', anti_patterns_json,
      'roleId', resolved_role_id,
      'roleTitle', (select role_row.title from app.roles as role_row
        where role_row.id = resolved_role_id),
      'roleSchedulingUrl', private.candidacy_scheduling_url(thread_record.candidacy_id,
        (select role_row.scheduling_url from app.roles as role_row
          where role_row.id = resolved_role_id)),
      'introSentAt', (select pg_catalog.min(send_row.sent_at)
        from app.triage_reply_sends send_row
        where send_row.candidacy_id=thread_record.candidacy_id
          and send_row.is_intro and send_row.status='sent'),
      'candidacyId', thread_record.candidacy_id,
      'personId', person_record.id,
      'candidate', candidate_json,
      'receivingMailboxAddress', receiving_address,
      'subject', coalesce(thread_record.subject_snapshot, latest_message.subject),
      'latestReplyMessageId', latest_reply.message_id,
      'facts', facts_json,
      'label', label_json,
      'classification', classification_json,
      'closing', closing_json,
      'acknowledgement', acknowledgement_json,
      'sequence', sequence_json,
      'operatorTasks', tasks_json,
      'edgeTag', edge_json,
      'actionRow', private.triage_thread_reply_send_facts(thread_record.id)
        || pg_catalog.jsonb_build_object(
        'submissionInFlight', case when thread_record.candidacy_id is not null then exists (
          select 1 from app.submissions as submission_row
          where submission_row.candidacy_id = thread_record.candidacy_id
            and submission_row.status not in (
              'draft', 'approved', 'passed', 'bypassed', 'post_failed', 'withdrawn')) end),
      'availability', pg_catalog.jsonb_build_object(
        'closingDetails', true,
        'submission', true,
        'replySend', true,
        'unmatchedLinking', true),
      'messages', messages_json));
end
$function$;

CREATE OR REPLACE FUNCTION private.claim_message_draft(p_job_id uuid)
 RETURNS TABLE(outcome text, job_id uuid, ai_run_id uuid, draft_kind text, conversation_id uuid, prompt_version_id uuid, model text, prompt_template text, output_schema_json jsonb, input_json jsonb, anti_patterns jsonb, claim_token uuid, lease_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  job_record app.message_draft_jobs%rowtype;
  job_run_record app.job_runs%rowtype;
  ai_run_record app.ai_runs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  feedback_record app.feedback_events%rowtype;
  current_conversation_id uuid;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '120 seconds';
  regeneration_json jsonb;
  claim_input jsonb;
  claim_anti_patterns jsonb := '[]'::jsonb;
  pinned_role_brain_version_id uuid;
  pinned_company_brain_version_id uuid;
  pinned_mailbox_id uuid;
begin
  if p_job_id is null then
    raise exception using errcode = '22023',
      message = 'Message draft claim input is invalid.';
  end if;

  select job_row.* into job_record
  from app.message_draft_jobs as job_row
  where job_row.id = p_job_id;
  if job_record.id is null or not exists (
    select 1 from app.job_runs as job_run_row
    where job_run_row.id = job_record.job_run_id
      and job_run_row.job_type = 'generate-message-draft-v1'
      and job_run_row.subject_type = 'message_draft_job'
  ) then
    return query select 'not_found'::text, null::uuid, null::uuid, null::text,
      null::uuid, null::uuid, null::text, null::text, null::jsonb, null::jsonb,
      null::jsonb, null::uuid, null::timestamptz;
    return;
  end if;

  select lock_row.conversation_id into current_conversation_id
  from private.lock_triage_reply(job_record.source_reply_message_id, 'key_share') as lock_row;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = job_record.job_run_id
  for update;
  select ai_run_row.* into ai_run_record
  from app.ai_runs as ai_run_row
  where ai_run_row.id = job_record.ai_run_id
  for update;
  select job_row.* into job_record
  from app.message_draft_jobs as job_row
  where job_row.id = p_job_id
  for update;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'stale'::text, job_record.id, null::uuid, null::text,
      null::uuid, null::uuid, null::text, null::text, null::jsonb, null::jsonb,
      null::jsonb, null::uuid, null::timestamptz;
    return;
  end if;

  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.id, null::uuid, null::text,
      null::uuid, null::uuid, null::text, null::text, null::jsonb, null::jsonb,
      null::jsonb, null::uuid, job_run_record.lease_expires_at;
    return;
  end if;

  -- A draft is for a live, open thread. One whose Role or Company went away,
  -- or whose thread was closed, while the job waited is finished here, before
  -- any provider is asked for a draft nobody can use.
  if current_conversation_id is null
    or not private.triage_thread_owner_is_live(current_conversation_id)
    or exists (
      select 1 from app.conversations as conversation_row
      where conversation_row.id = current_conversation_id
        and conversation_row.triage_state = 'handled')
  then
    update app.job_runs as job_run_row set
      status = 'cancelled'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      claim_token = null,
      lease_expires_at = null
    where job_run_row.id = job_run_record.id;
    update app.ai_runs as ai_run_row set
      status = 'cancelled'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp()
    where ai_run_row.id = ai_run_record.id
      and ai_run_row.status in ('pending'::app.work_status, 'processing'::app.work_status);
    update app.message_draft_jobs as job_row set
      status = 'cancelled'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp()
    where job_row.id = job_record.id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id,
      after_json, occurred_at
    ) values (
      'triage.message_draft_cancelled', 'message_draft_job', job_record.id,
      'system'::app.actor_kind, job_run_record.correlation_id,
      pg_catalog.jsonb_build_object('attemptNumber', job_record.attempt_number),
      pg_catalog.transaction_timestamp()
    );
    return query select 'stale'::text, job_record.id, null::uuid, null::text,
      null::uuid, null::uuid, null::text, null::text, null::jsonb, null::jsonb,
      null::jsonb, null::uuid, null::timestamptz;
    return;
  end if;

  if job_run_record.status = 'processing' then
    update app.job_runs as job_run_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_run_row.id = job_run_record.id;
    update app.ai_runs as ai_run_row set status = 'pending'::app.work_status
    where ai_run_row.id = ai_run_record.id
      and ai_run_row.status = 'processing'::app.work_status;
    update app.message_draft_jobs as job_row
    set status = 'pending'::app.work_status
    where job_row.id = job_record.id;
  end if;

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;
  update app.ai_runs as ai_run_row set
    status = 'processing'::app.work_status,
    started_at = coalesce(ai_run_row.started_at, pg_catalog.transaction_timestamp())
  where ai_run_row.id = ai_run_record.id;
  update app.message_draft_jobs as job_row
  set status = 'processing'::app.work_status
  where job_row.id = job_record.id;

  -- Never manufacture a reply to older content if the pinned inbound is
  -- unavailable or was not part of this job's immutable source manifest.
  if job_record.kind = 'candidate_reply' and not exists (
    select 1 from app.ai_run_sources source
    join app.messages message_row on message_row.id = source.source_id
    where source.ai_run_id = ai_run_record.id and source.source_type = 'message'
      and message_row.id = job_record.source_reply_message_id
      and message_row.conversation_id = current_conversation_id
      and message_row.direction = 'inbound'
      and private.message_draft_source_is_usable(message_row.id)) then
    perform private.fail_message_draft(job_record.id, ai_run_record.id,
      new_claim_token, 'message_draft_input_unavailable', false);
    return query select 'input_unavailable'::text, job_record.id, null::uuid, null::text,
      null::uuid, null::uuid, null::text, null::text, null::jsonb, null::jsonb,
      null::jsonb, null::uuid, null::timestamptz;
    return;
  end if;

  -- The prompt pinned at request time; a later retirement does not matter.
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = ai_run_record.prompt_version_id;

  if job_record.complaint_feedback_event_id is not null then
    select feedback_row.* into feedback_record
    from app.feedback_events as feedback_row
    where feedback_row.id = job_record.complaint_feedback_event_id;
    select pg_catalog.jsonb_build_object(
      'complaint', pg_catalog.jsonb_build_object(
        'structuredFeedback', pg_catalog.jsonb_build_object(
          'draftKind', feedback_record.structured_feedback_json -> 'draftKind',
          'complaints', feedback_record.structured_feedback_json -> 'complaints',
          'wantedInstead', feedback_record.structured_feedback_json -> 'wantedInstead'),
        'text', feedback_record.reason_text),
      'previousDraftText', draft_row.body_text)
    into regeneration_json
    from app.message_drafts as draft_row
    where draft_row.id = job_record.previous_draft_id;
  end if;

  if job_record.kind = 'candidate_reply' then
    select source.source_id into pinned_role_brain_version_id
    from app.ai_run_sources as source
    where source.ai_run_id = ai_run_record.id and source.source_type = 'role_brain_version';
    select source.source_id into pinned_company_brain_version_id
    from app.ai_run_sources as source
    where source.ai_run_id = ai_run_record.id and source.source_type = 'company_brain_version';
    select source.source_id into pinned_mailbox_id
    from app.ai_run_sources as source
    where source.ai_run_id = ai_run_record.id and source.source_type = 'sending_inbox';

    -- The sources pinned at request time: the thread as it then stood, the
    -- approved Role Brain's selling points, what the Company does, and the
    -- person the mailbox is. No address or header.
    select pg_catalog.jsonb_build_object(
      'draftKind', job_record.kind,
      'roleTitle', role_row.title,
      'companyName', company_row.name,
      'companyDomain', company_row.primary_domain::text,
      'schedulingUrl', private.candidacy_scheduling_url(job_record.candidacy_id, role_row.scheduling_url),
      'messages', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'direction', message_row.direction::text,
          'senderKind', case
            when message_row.direction = 'inbound' then 'candidate'
            when message_row.sender_actor_kind = 'member' then 'member'
            else 'mailbox' end,
          'occurredAt', message_row.occurred_at,
          'body', case
            when message_row.content_availability = 'available'
              then message_row.body_text end,
          'isLatestReply', message_row.id = job_record.source_reply_message_id)
          order by source.ordinal)
        from app.ai_run_sources as source
        join app.messages as message_row on message_row.id = source.source_id
        where source.ai_run_id = ai_run_record.id
          and source.source_type = 'message'
          and private.message_draft_source_is_usable(message_row.id)), '[]'::jsonb),
      'roleBrainSellingPoints', coalesce((
        select pg_catalog.jsonb_agg(item_row.display_text order by item_row.ordinal, item_row.id)
        from app.role_brain_items as item_row
        where item_row.role_brain_version_id = pinned_role_brain_version_id
          and item_row.section = 'selling_point'), '[]'::jsonb),
      'companyBrainSummary', (
        select pg_catalog.string_agg(item_row.display_text, pg_catalog.chr(10)
          order by item_row.ordinal, item_row.id)
        from app.company_brain_items as item_row
        where item_row.company_brain_version_id = pinned_company_brain_version_id
          and item_row.section = 'what_they_do'),
      'sender', (
        select pg_catalog.jsonb_build_object(
          'firstName', inbox_row.first_name,
          'lastName', inbox_row.last_name,
          'title', inbox_row.title)
        from app.sending_inboxes as inbox_row
        where inbox_row.id = pinned_mailbox_id),
      'regeneration', regeneration_json)
    into claim_input
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = job_record.role_id;

    select coalesce(pg_catalog.jsonb_agg(item_row.display_text
        order by item_row.ordinal, item_row.id), '[]'::jsonb)
    into claim_anti_patterns
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = pinned_role_brain_version_id
      and item_row.section = 'anti_pattern';
  else
    -- The sources pinned at request time: the profile snapshot and the
    -- candidate's own messages. No address, header or Brain.
    select pg_catalog.jsonb_build_object(
      'draftKind', job_record.kind,
      'roleTitle', role_row.title,
      'companyName', company_row.name,
      'profileSnapshotText', coalesce((
        select case when prompt_record.version_number >= 2 then private.triage_submission_context_pinned(source.source_type, source.source_id, source.content_checksum) else private.triage_profile_snapshot_text_pinned(source.source_id, source.content_checksum) end
        from app.ai_run_sources as source
        where source.ai_run_id = ai_run_record.id
          and source.source_type = 'profile_snapshot'
        order by source.ordinal
        limit 1), ''),
      'candidateMessages', coalesce((
        select pg_catalog.jsonb_agg(message_row.body_text order by source.ordinal)
        from app.ai_run_sources as source
        join app.messages as message_row on message_row.id = source.source_id
        where source.ai_run_id = ai_run_record.id
          and source.source_type = 'message'
          and private.message_draft_source_is_usable(message_row.id)
          and message_row.content_availability = 'available'), '[]'::jsonb),
      'regeneration', regeneration_json)
    into claim_input
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = job_record.role_id;
  end if;

  if job_record.kind = 'submission_note' and prompt_record.version_number >= 2 then
    claim_input := claim_input || pg_catalog.jsonb_build_object('roleBrainText', (
      select private.triage_submission_context_pinned(source.source_type, source.source_id, source.content_checksum)
      from app.ai_run_sources as source
      where source.ai_run_id = ai_run_record.id and source.source_type = 'role_brain_version'));
  end if;
  return query select 'claimed'::text, job_record.id, ai_run_record.id, job_record.kind,
    current_conversation_id, prompt_record.id, ai_run_record.model,
    prompt_record.prompt_template, prompt_record.output_schema_json, claim_input,
    claim_anti_patterns, new_claim_token, new_lease_expires_at;
end
$function$;

do $grants$
declare f text;
begin
  foreach f in array array['private.new_booking_ref()', 'private.ensure_candidacy_booking_ref()',
    'private.candidacy_scheduling_url(uuid,text)'] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.apply_calcom_booking(uuid,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_triage_thread(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.claim_message_draft(uuid)') is null
    or not private.candidate_transition_is_legal('introduced', 'scheduled') then
    raise exception 'cal.com personal link prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261125084659', '20261117030958', null);

reset search_path;
reset role;
commit;
