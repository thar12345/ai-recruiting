begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.operator_tasks
  drop constraint operator_tasks_type_check,
  add constraint operator_tasks_type_check check (type in (
    'role_request_alert', 'post_approval_intro', 'pending_client_chase', 'manual_triage',
    'provider_failure', 'sending_attention', 'slack_channel_unhealthy',
    'submission_delivery_failed', 'client_passed',
    'calcom_booking_ambiguous', 'candidate_meeting_cancelled', 'calcom_connection_unhealthy'));

alter table app.calcom_bookings
  add column attendee_emails text[],
  add column dismissed_at timestamptz,
  add column dismissed_by_member_id uuid,
  add column linked_by_member_id uuid,
  add constraint calcom_bookings_dismissed_member_fkey foreign key (dismissed_by_member_id)
    references app.members (id) on delete restrict,
  add constraint calcom_bookings_linked_member_fkey foreign key (linked_by_member_id)
    references app.members (id) on delete restrict,
  add constraint calcom_bookings_dismissal_check check (
    (match_state = 'dismissed') = (dismissed_at is not null and dismissed_by_member_id is not null)),
  add constraint calcom_bookings_link_check check (
    (match_state = 'linked') = (linked_by_member_id is not null));
comment on column app.calcom_bookings.attendee_emails is
  'Every attendee email that matched a candidate, kept only for an ambiguous booking so a Member can choose among them.';
comment on column app.calcom_bookings.dismissed_at is
  'A Member dismissed an ambiguous booking. Its attendee email is cleared 90 days after the meeting.';

create table app.calcom_booking_alerts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  booking_id uuid not null,
  company_id uuid not null,
  kind text not null,
  status text not null default 'pending',
  claim_token uuid,
  claimed_at timestamptz,
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default pg_catalog.transaction_timestamp(),
  posted_at timestamptz,
  slack_message_ts text,
  last_error_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid not null,
  constraint calcom_booking_alerts_pkey primary key (id),
  constraint calcom_booking_alerts_booking_fkey foreign key (booking_id)
    references app.calcom_bookings (id) on delete restrict,
  constraint calcom_booking_alerts_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint calcom_booking_alerts_kind_key unique (booking_id, kind),
  constraint calcom_booking_alerts_kind_check check (kind in ('booked', 'cancelled')),
  constraint calcom_booking_alerts_status_check check (
    status in ('pending', 'claimed', 'posted', 'skipped', 'dead_lettered')),
  constraint calcom_booking_alerts_claim_check check (
    (status = 'claimed') = (claim_token is not null and claimed_at is not null)),
  constraint calcom_booking_alerts_posted_check check ((status = 'posted') = (posted_at is not null)),
  constraint calcom_booking_alerts_attempt_check check (attempt_count >= 0),
  constraint calcom_booking_alerts_ts_check check (
    slack_message_ts is null or slack_message_ts ~ '^[0-9]{1,12}[.][0-9]{1,8}$'),
  constraint calcom_booking_alerts_error_check check (
    last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{0,63}$')
);
create index calcom_booking_alerts_due_idx on app.calcom_booking_alerts (next_attempt_at)
  where status = 'pending';
comment on table app.calcom_booking_alerts is
  'One internal Slack alert per kept booking and kind (booked, cancelled). The candidate''s name and the meeting time are read inside the worker''s claim; the row and its event hold identifiers only.';

alter table app.calcom_booking_alerts enable row level security;
revoke all on app.calcom_booking_alerts from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
grant select on app.calcom_booking_alerts to provena_backup;
create policy backup_select on app.calcom_booking_alerts for select to provena_backup using (true);

create function private.raise_calcom_task(p_type text, p_dedupe_key text, p_company_id uuid,
  p_role_id uuid, p_candidacy_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare task_id uuid;
begin
  insert into app.operator_tasks (type, status, dedupe_key, company_id, role_id, candidacy_id)
  values (p_type, 'open', p_dedupe_key, p_company_id, p_role_id, p_candidacy_id)
  on conflict (dedupe_key) where status = 'open' do nothing
  returning id into task_id;
  return task_id;
end
$function$;
comment on function private.raise_calcom_task(text, text, uuid, uuid, uuid) is
  'Internal. Opens one booking-sync task per dedupe key; an open task with the same key is left as it is.';

create function private.complete_calcom_task(p_dedupe_key text)
returns void language sql security definer set search_path = '' as $function$
  update app.operator_tasks set status = 'completed', completed_at = pg_catalog.transaction_timestamp()
  where dedupe_key = p_dedupe_key and status = 'open'
$function$;
comment on function private.complete_calcom_task(text) is
  'Internal. Closes the open booking-sync task with this dedupe key once its cause is gone.';

create function private.request_calcom_booking_alert(p_booking_id uuid, p_kind text, p_correlation_id uuid)
returns void language plpgsql security definer set search_path = '' as $function$
declare alert_id uuid := pg_catalog.gen_random_uuid(); outbox_id uuid := pg_catalog.gen_random_uuid();
  company uuid;
begin
  select company_id into company from app.calcom_bookings where id = p_booking_id;
  insert into app.calcom_booking_alerts (id, booking_id, company_id, kind, correlation_id)
  values (alert_id, p_booking_id, company, p_kind, p_correlation_id)
  on conflict (booking_id, kind) do nothing;
  if not found then return; end if;
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id)
  values (outbox_id, 'calcom_booking_alert', alert_id, 'provena/calcom.booking.alert.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', outbox_id, 'companyId', company, 'roleId', null,
      'candidacyId', null, 'recordId', alert_id),
    1, 'calcom.booking.alert.requested.v1:' || alert_id::text, p_correlation_id, null);
end
$function$;
comment on function private.request_calcom_booking_alert(uuid, text, uuid) is
  'Internal. Records one booked or cancelled alert for a kept booking and its calcom.booking.alert.requested.v1 event; a repeat is a no-op.';

-- Alerts and tasks follow the booking row, so every writer (webhook,
-- reconciliation, a Member's link) raises them the same way.
create function private.calcom_booking_follow_up()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare role_value uuid;
begin
  select role_id into role_value from app.candidacies where id = new.candidacy_id;
  if new.match_state = 'ambiguous' and (tg_op = 'INSERT' or old.match_state is distinct from 'ambiguous') then
    perform private.raise_calcom_task('calcom_booking_ambiguous', 'calcom_booking_ambiguous:' || new.id::text,
      new.company_id, null, null);
  end if;
  if tg_op = 'UPDATE' and old.match_state = 'ambiguous' and new.match_state <> 'ambiguous' then
    perform private.complete_calcom_task('calcom_booking_ambiguous:' || new.id::text);
  end if;
  if new.candidacy_id is not null and new.status = 'accepted'
    and (tg_op = 'INSERT' or old.candidacy_id is null or old.status <> 'accepted') then
    perform private.request_calcom_booking_alert(new.id, 'booked', new.correlation_id);
  end if;
  if new.candidacy_id is not null and new.status = 'cancelled'
    and (tg_op = 'INSERT' or old.status <> 'cancelled' or old.candidacy_id is null) then
    perform private.request_calcom_booking_alert(new.id, 'cancelled', new.correlation_id);
    perform private.raise_calcom_task('candidate_meeting_cancelled',
      'candidate_meeting_cancelled:' || new.id::text, new.company_id, role_value, new.candidacy_id);
  end if;
  if tg_op = 'UPDATE' and old.status = 'cancelled' and new.status <> 'cancelled' then
    perform private.complete_calcom_task('candidate_meeting_cancelled:' || new.id::text);
  end if;
  return new;
end
$function$;
comment on function private.calcom_booking_follow_up() is
  'Trigger: raises the booked or cancelled alert, the cancelled-meeting task and the ambiguous-booking task from the stored booking, and closes them when their cause is gone.';
create trigger calcom_bookings_follow_up after insert or update on app.calcom_bookings
  for each row execute function private.calcom_booking_follow_up();

create function private.calcom_connection_health_follow_up()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if new.provider <> 'calcom' then return new; end if;
  if new.status in ('revoked', 'degraded') and old.status is distinct from new.status then
    perform private.raise_calcom_task('calcom_connection_unhealthy',
      'calcom_connection_unhealthy:' || new.id::text, new.company_id, null, null);
  elsif new.status in ('connected', 'disconnected') then
    perform private.complete_calcom_task('calcom_connection_unhealthy:' || new.id::text);
  end if;
  return new;
end
$function$;
comment on function private.calcom_connection_health_follow_up() is
  'Trigger: a cal.com connection that turns revoked or degraded raises one task; reconnecting or disconnecting closes it.';
create trigger provider_connections_calcom_health after update of status on app.provider_connections
  for each row execute function private.calcom_connection_health_follow_up();

CREATE OR REPLACE FUNCTION private.apply_calcom_booking(p_connection_id uuid, p_booking jsonb, p_correlation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  matched_emails text[];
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
    (pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text)))[1],
    pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text))
  into match_count, matched_candidacy, matched_email, matched_emails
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
    start_at, end_at, attendee_email, attendee_emails, provena_ref, candidacy_id, match_method, match_state,
    provider_updated_at, cancelled_at, correlation_id)
  values (p_connection_id, account.company_id, uid_value, previous_value, event_type_value, status_value,
    start_value, end_value, matched_email, case when match_count > 1 then matched_emails else null end,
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

create function private.load_role_calcom_bookings(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_role_id is null or not exists (select 1 from app.roles where id = p_role_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'roleId', p_role_id,
    'bookings', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('candidacyId', latest.candidacy_id,
        'startAt', latest.start_at, 'endAt', latest.end_at, 'status', latest.status)
        order by latest.candidacy_id)
      from (
        select distinct on (b.candidacy_id) b.candidacy_id, b.start_at, b.end_at, b.status
        from app.calcom_bookings b join app.candidacies c on c.id = b.candidacy_id
        where c.role_id = p_role_id and b.match_state in ('matched', 'linked')
        order by b.candidacy_id, (b.status in ('accepted', 'pending')) desc, b.updated_at desc, b.id desc
      ) latest), '[]'::jsonb));
end
$function$;
comment on function private.load_role_calcom_bookings(uuid, uuid, uuid) is
  'Active-Member read of each candidacy''s cal.com booking on a Role, preferring the latest accepted or pending one over a cancellation: time and status only. Web only.';

create function private.calcom_booking_candidates(p_booking_id uuid)
returns table (candidacy_id uuid, candidate_name text, role_title text, pipeline_state text)
language sql stable security definer set search_path = '' as $function$
  select distinct c.id, p.full_name, r.title, c.current_pipeline_state::text
  from app.calcom_bookings b
  join app.roles r on r.company_id = b.company_id
  join app.candidacies c on c.role_id = r.id
    and c.current_pipeline_state in ('client_approved', 'introduced', 'scheduled', 'interviewing', 'offer')
  join app.people p on p.id = c.person_id
  join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
  where b.id = p_booking_id
    and pg_catalog.lower(m.normalized_value::text) = any (coalesce(b.attendee_emails, array[b.attendee_email]))
$function$;
comment on function private.calcom_booking_candidates(uuid) is
  'Internal. The candidacies at the booking''s Company whose email is one of its matched attendee emails: the only choices a Member may link an ambiguous booking to.';

create function private.load_calcom_ambiguous_bookings(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or not exists (select 1 from app.companies where id = p_company_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'bookings', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', b.id, 'startAt', b.start_at,
      'status', b.status, 'attendeeEmail', b.attendee_email,
      'options', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('candidacyId', o.candidacy_id,
        'candidateName', o.candidate_name, 'roleTitle', o.role_title, 'pipelineState', o.pipeline_state)
        order by o.role_title, o.candidate_name, o.candidacy_id)
        from private.calcom_booking_candidates(b.id) o), '[]'::jsonb))
      order by b.start_at, b.id)
    from app.calcom_bookings b where b.company_id = p_company_id and b.match_state = 'ambiguous'), '[]'::jsonb));
end
$function$;
comment on function private.load_calcom_ambiguous_bookings(uuid, uuid, uuid) is
  'Active-Member read of a Company''s ambiguous cal.com bookings with the candidacies each may be linked to. Web only.';

create function private.resolve_calcom_booking(p_actor_member_id uuid, p_actor_auth_user_id uuid,
  p_booking_id uuid, p_action text, p_candidacy_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare booking app.calcom_bookings%rowtype; transition record; now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_booking_id is null or p_correlation_id is null or p_action is null or p_action not in ('link', 'dismiss')
    or (p_action = 'link') <> (p_candidacy_id is not null) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select * into booking from app.calcom_bookings where id = p_booking_id for update;
  if booking.id is null then return pg_catalog.jsonb_build_object('outcome', 'not_found'); end if;
  if booking.match_state <> 'ambiguous' then
    return pg_catalog.jsonb_build_object('outcome', 'state_conflict');
  end if;
  if p_action = 'dismiss' then
    update app.calcom_bookings set match_state = 'dismissed', dismissed_at = now_value,
      dismissed_by_member_id = p_actor_member_id, updated_at = now_value where id = booking.id;
  else
    -- Only a candidacy whose email is the attendee's, at the booking's own
    -- Company, can be chosen.
    if not exists (select 1 from private.calcom_booking_candidates(booking.id) o where o.candidacy_id = p_candidacy_id) then
      return pg_catalog.jsonb_build_object('outcome', 'not_found');
    end if;
    update app.calcom_bookings set match_state = 'linked', candidacy_id = p_candidacy_id,
      linked_by_member_id = p_actor_member_id, updated_at = now_value where id = booking.id;
    if booking.status = 'accepted' and exists (select 1 from app.candidacies
      where id = p_candidacy_id and current_pipeline_state = 'introduced') then
      select * into transition from private.transition_candidate(p_candidacy_id, 'scheduled', 'member',
        p_actor_member_id, null, null, null, 'calcom_booking', booking.id, null, null, now_value,
        p_correlation_id, null, pg_catalog.jsonb_build_object('matchMethod', 'member_link'));
    end if;
  end if;
  insert into app.audit_events (action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at)
  values ('calcom.booking_' || case p_action when 'link' then 'linked' else 'dismissed' end, 'calcom_booking',
    booking.id, 'member', p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('candidacyId', p_candidacy_id), now_value);
  return pg_catalog.jsonb_build_object('outcome', 'accepted');
end
$function$;
comment on function private.resolve_calcom_booking(uuid, uuid, uuid, text, uuid, uuid) is
  'Active-Member door. Links an ambiguous booking to one of the candidacies its attendee email matches (moving an introduced one to scheduled as the Member) or dismisses it. Outcomes: accepted, actor_forbidden, invalid_request, not_found, state_conflict. Web only.';

create function private.claim_calcom_booking_alert(p_alert_id uuid, p_claim_token uuid, p_channel_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare alert app.calcom_booking_alerts%rowtype;
begin
  if p_claim_token is null then return null; end if;
  update app.calcom_booking_alerts set status = 'pending', claim_token = null, claimed_at = null
  where status = 'claimed' and claimed_at < pg_catalog.transaction_timestamp() - interval '2 minutes';
  select * into alert from app.calcom_booking_alerts
  where status = 'pending' and next_attempt_at <= pg_catalog.transaction_timestamp()
    and (p_alert_id is null or id = p_alert_id)
  order by next_attempt_at, id limit 1 for update skip locked;
  if alert.id is null then return null; end if;
  if alert.attempt_count >= 10 then
    update app.calcom_booking_alerts set status = 'dead_lettered', last_error_code = 'retry_budget_exhausted'
    where id = alert.id;
    return null;
  end if;
  -- Refused before any name is read: the alert goes only to an internal
  -- channel, never to one Provena shares with a client.
  if p_channel_id is null or exists (select 1 from app.slack_channels ch where ch.channel_id = p_channel_id) then
    update app.calcom_booking_alerts set status = 'skipped',
      last_error_code = case when p_channel_id is null then 'channel_not_configured' else 'client_channel_refused' end
    where id = alert.id;
    return pg_catalog.jsonb_build_object('outcome', 'refused', 'alertId', alert.id,
      'errorCode', case when p_channel_id is null then 'channel_not_configured' else 'client_channel_refused' end);
  end if;
  update app.calcom_booking_alerts set status = 'claimed', claim_token = p_claim_token,
    claimed_at = pg_catalog.transaction_timestamp(), attempt_count = attempt_count + 1
  where id = alert.id;
  return (select pg_catalog.jsonb_build_object('outcome', 'claimed', 'alertId', alert.id, 'kind', alert.kind,
      'candidateName', p.full_name, 'roleTitle', r.title, 'companyName', co.name,
      'startAt', b.start_at, 'timeZone', coalesce(r.time_zone, co.time_zone), 'roleId', r.id)
    from app.calcom_bookings b join app.candidacies c on c.id = b.candidacy_id
    join app.people p on p.id = c.person_id join app.roles r on r.id = c.role_id
    join app.companies co on co.id = r.company_id
    where b.id = alert.booking_id);
end
$function$;
comment on function private.claim_calcom_booking_alert(uuid, uuid, text) is
  'Worker claim of one due booking alert, optionally a named one. A missing channel or one Provena shares with a client is refused and the alert skipped before anything is read; otherwise returns the candidate''s name, Role, Company and meeting time for use inside the posting step only; ten attempts at most.';

create function private.settle_calcom_booking_alert(p_alert_id uuid, p_claim_token uuid, p_result jsonb)
returns text language plpgsql security definer set search_path = '' as $function$
declare alert app.calcom_booking_alerts%rowtype; outcome_value text := p_result->>'outcome';
begin
  select * into alert from app.calcom_booking_alerts where id = p_alert_id for update;
  if alert.id is null or alert.status <> 'claimed' or alert.claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  if outcome_value = 'posted' then
    update app.calcom_booking_alerts set status = 'posted', claim_token = null, claimed_at = null,
      posted_at = pg_catalog.transaction_timestamp(), slack_message_ts = p_result->>'messageTs', last_error_code = null
    where id = alert.id;
  elsif outcome_value = 'skipped' then
    update app.calcom_booking_alerts set status = 'skipped', claim_token = null, claimed_at = null,
      last_error_code = p_result->>'errorCode' where id = alert.id;
  elsif outcome_value = 'retry' then
    update app.calcom_booking_alerts set status = 'pending', claim_token = null, claimed_at = null,
      next_attempt_at = pg_catalog.transaction_timestamp()
        + pg_catalog.make_interval(secs => greatest(30, least(3600, coalesce((p_result->>'retryAfterSeconds')::integer, 60)))),
      last_error_code = p_result->>'errorCode' where id = alert.id;
  else
    raise exception 'calcom booking alert settlement is invalid';
  end if;
  return 'settled';
end
$function$;
comment on function private.settle_calcom_booking_alert(uuid, uuid, jsonb) is
  'Worker settlement of a booking alert fenced on its claim: posted, skipped (no channel configured) or retry with a bounded delay.';

create function private.redact_dismissed_calcom_bookings()
returns integer language plpgsql security definer set search_path = '' as $function$
declare affected integer;
begin
  update app.calcom_bookings set attendee_email = null, attendee_emails = null,
    updated_at = pg_catalog.transaction_timestamp()
  where match_state = 'dismissed' and (attendee_email is not null or attendee_emails is not null)
    and end_at < pg_catalog.transaction_timestamp() - interval '90 days';
  get diagnostics affected = row_count;
  return affected;
end
$function$;
comment on function private.redact_dismissed_calcom_bookings() is
  'Worker retention: a dismissed booking keeps its attendee email for 90 days after the meeting, then loses it.';

-- The Tasks page shows the three booking-sync tasks; the definition is
-- otherwise unchanged.
CREATE OR REPLACE FUNCTION private.slack_task_is_visible(p_task_id uuid, p_member_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from app.operator_tasks t left join app.roles r on r.id=t.role_id
    where t.id=p_task_id and t.type in ('post_approval_intro','pending_client_chase','client_passed',
      'submission_delivery_failed','slack_channel_unhealthy',
      'calcom_booking_ambiguous','candidate_meeting_cancelled','calcom_connection_unhealthy')
    and (t.role_id is null or r.assigned_member_id is null or r.assigned_member_id=p_member_id))
$function$;

CREATE OR REPLACE FUNCTION private.slack_task_work_is_done(p_task_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case t.type
    when 'pending_client_chase' then s.status<>'pending'
    when 'submission_delivery_failed' then s.slack_message_external_id is not null
    when 'post_approval_intro' then c.current_pipeline_state in ('introduced','scheduled','interviewing','offer')
    when 'slack_channel_unhealthy' then exists(select 1 from app.slack_channels ch where ch.company_id=t.company_id
      and ch.retired_at is null and ch.status='connected')
    when 'calcom_booking_ambiguous' then not exists(select 1 from app.calcom_bookings b
      where b.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and b.match_state='ambiguous')
    when 'candidate_meeting_cancelled' then not exists(select 1 from app.calcom_bookings b
      where b.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and b.status='cancelled')
    when 'calcom_connection_unhealthy' then not exists(select 1 from app.provider_connections pc
      where pc.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and pc.status in ('revoked','degraded'))
    else false end
  from app.operator_tasks t left join app.submissions s on s.id=t.submission_id
    left join app.candidacies c on c.id=t.candidacy_id where t.id=p_task_id
$function$;

-- Web builds from before booking sync reject a task kind they do not know, so
-- the old door keeps returning only the kinds they read. Newer builds read
-- every visible task through load_operator_task_page and skip unknown kinds.
CREATE OR REPLACE FUNCTION private.load_operator_tasks(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rows_json jsonb; more boolean;
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception using errcode='22023',message='Task page input is invalid.'; end if;
  select coalesce(pg_catalog.jsonb_agg(private.slack_task_document(page.id)
    order by (page.status='open') desc,page.created_at desc,page.id desc),'[]') into rows_json
  from (select id,status,created_at from app.operator_tasks t where private.slack_task_is_visible(t.id,p_actor_member_id)
    and t.type in ('post_approval_intro','pending_client_chase','client_passed','submission_delivery_failed','slack_channel_unhealthy')
    and (t.status='open' or (t.status='dismissed' and t.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'))
    order by (t.status='open') desc,t.created_at desc,t.id desc limit p_limit) page;
  select pg_catalog.count(*)>p_limit into more from app.operator_tasks t where private.slack_task_is_visible(t.id,p_actor_member_id)
    and t.type in ('post_approval_intro','pending_client_chase','client_passed','submission_delivery_failed','slack_channel_unhealthy')
    and (t.status='open' or (t.status='dismissed' and t.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'));
  return private.slack_outcome('loaded')||pg_catalog.jsonb_build_object('generatedAt',pg_catalog.transaction_timestamp(),'rows',rows_json,'truncated',more);
end
$function$;

CREATE FUNCTION private.load_operator_task_page(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rows_json jsonb; more boolean;
begin
  if not private.slack_active_member(p_actor_member_id,p_actor_auth_user_id) then return private.slack_outcome('actor_forbidden'); end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception using errcode='22023',message='Task page input is invalid.'; end if;
  select coalesce(pg_catalog.jsonb_agg(private.slack_task_document(page.id)
    order by (page.status='open') desc,page.created_at desc,page.id desc),'[]') into rows_json
  from (select id,status,created_at from app.operator_tasks t where private.slack_task_is_visible(t.id,p_actor_member_id)
    and (t.status='open' or (t.status='dismissed' and t.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'))
    order by (t.status='open') desc,t.created_at desc,t.id desc limit p_limit) page;
  select pg_catalog.count(*)>p_limit into more from app.operator_tasks t where private.slack_task_is_visible(t.id,p_actor_member_id)
    and (t.status='open' or (t.status='dismissed' and t.dismissed_at>pg_catalog.transaction_timestamp()-interval '7 days'));
  return private.slack_outcome('loaded')||pg_catalog.jsonb_build_object('generatedAt',pg_catalog.transaction_timestamp(),'rows',rows_json,'truncated',more);
end
$function$;
comment on function private.load_operator_task_page(uuid, uuid, integer) is
  'Active-Member read of the Tasks page: every visible task kind, open or dismissed this week. Web only; readers skip kinds they do not know.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.raise_calcom_task(text,text,uuid,uuid,uuid)',
    'private.complete_calcom_task(text)',
    'private.request_calcom_booking_alert(uuid,text,uuid)',
    'private.calcom_booking_follow_up()',
    'private.calcom_connection_health_follow_up()',
    'private.calcom_booking_candidates(uuid)',
    'private.load_operator_task_page(uuid,uuid,integer)',
    'private.load_role_calcom_bookings(uuid,uuid,uuid)',
    'private.load_calcom_ambiguous_bookings(uuid,uuid,uuid)',
    'private.resolve_calcom_booking(uuid,uuid,uuid,text,uuid,uuid)',
    'private.claim_calcom_booking_alert(uuid,uuid,text)',
    'private.settle_calcom_booking_alert(uuid,uuid,jsonb)',
    'private.redact_dismissed_calcom_bookings()'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.load_operator_task_page(uuid, uuid, integer),
  private.load_role_calcom_bookings(uuid, uuid, uuid),
  private.load_calcom_ambiguous_bookings(uuid, uuid, uuid),
  private.resolve_calcom_booking(uuid, uuid, uuid, text, uuid, uuid)
to provena_web;
grant execute on function
  private.claim_calcom_booking_alert(uuid, uuid, text),
  private.settle_calcom_booking_alert(uuid, uuid, jsonb),
  private.redact_dismissed_calcom_bookings()
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.calcom_bookings') is null
    or pg_catalog.to_regprocedure('private.slack_task_is_visible(uuid,uuid)') is null then
    raise exception 'cal.com alert prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261126214100', '20261117030958', null);

reset search_path;
reset role;
commit;
