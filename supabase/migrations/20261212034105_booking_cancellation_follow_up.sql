-- A cancellation asks a Member to act only when a booking already known for
-- the candidacy, and not cancelled, becomes cancelled. Google's first sync
-- reads 30 days back and stores events that were cancelled before Provena
-- ever saw them, and a Member can link an ambiguous booking that was already
-- cancelled; neither announces a meeting that was never announced as booked,
-- so neither raises a cancelled alert or task. A candidate who rebooks gets a
-- new booking from Calendly and cal.com, never the cancelled one back, so a
-- newer kept booking for the candidacy now closes the cancelled-meeting task
-- and counts as that task's work being done.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.meeting_bookings') is null
    or pg_catalog.to_regclass('app.operator_tasks') is null
    or pg_catalog.to_regprocedure('private.meeting_booking_follow_up()') is null
    or pg_catalog.to_regprocedure('private.slack_task_work_is_done(uuid)') is null
    or pg_catalog.to_regprocedure('private.request_meeting_booking_alert(uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.raise_calcom_task(text,text,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.complete_calcom_task(text)') is null
    or pg_catalog.to_regprocedure('private.candidacy_has_kept_booking(uuid)') is null
    or not exists (select 1 from pg_catalog.pg_trigger
      where tgrelid = 'app.meeting_bookings'::regclass and tgname = 'meeting_bookings_follow_up'
        and not tgisinternal) then
    raise exception 'booking cancellation follow-up prerequisites are missing';
  end if;
end
$check$;

-- Kept has the meaning private.candidacy_has_kept_booking gives it. Only a
-- booking stored after the cancelled one, for a meeting that starts after the
-- cancellation, counts: an earlier meeting that still reads accepted is not a
-- rebooking, and neither is a past meeting a later sync stores again, such as
-- Google's first sync after the hiring manager switches provider.
create function private.meeting_booking_was_rebooked(p_booking_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (select 1 from app.meeting_bookings cancelled
    join app.meeting_bookings b on b.candidacy_id = cancelled.candidacy_id and b.id <> cancelled.id
      and b.created_at > cancelled.created_at
      and b.start_at > coalesce(cancelled.cancelled_at, cancelled.created_at)
      and b.match_state in ('matched', 'linked') and b.status in ('accepted', 'pending', 'rescheduled')
    where cancelled.id = p_booking_id)
$function$;

comment on function private.meeting_booking_was_rebooked(uuid) is
  'Internal. Whether the booking''s candidacy has a matched or linked booking, stored after it and starting after its cancellation, that is accepted, pending or rescheduled: the candidate booked again. No grant.';

create or replace function private.meeting_booking_follow_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_value uuid;
  task_key text;
begin
  select role_id into role_value from app.candidacies where id = new.candidacy_id;
  if new.match_state = 'ambiguous' and (tg_op = 'INSERT' or old.match_state is distinct from 'ambiguous') then
    perform private.raise_calcom_task('booking_ambiguous', 'booking_ambiguous:' || new.id::text,
      new.company_id, null, null);
  end if;
  if tg_op = 'UPDATE' and old.match_state = 'ambiguous' and new.match_state <> 'ambiguous' then
    perform private.complete_calcom_task('booking_ambiguous:' || new.id::text);
  end if;
  if new.candidacy_id is not null and new.status = 'accepted'
    and (tg_op = 'INSERT' or old.candidacy_id is null or old.status <> 'accepted') then
    perform private.request_meeting_booking_alert(new.id, 'booked', new.correlation_id);
  end if;
  -- Only a booking already stored for this candidacy, and not cancelled, can
  -- become cancelled. One first stored as cancelled, or linked to the
  -- candidacy after it was cancelled, is recorded without an alert or task.
  -- A rescheduled booking is waiting for its successor, not cancelled: no
  -- alert and no task.
  if tg_op = 'UPDATE' and new.candidacy_id is not null and old.candidacy_id = new.candidacy_id
    and new.status = 'cancelled' and old.status <> 'cancelled' then
    perform private.request_meeting_booking_alert(new.id, 'cancelled', new.correlation_id);
    if not private.meeting_booking_was_rebooked(new.id) then
      perform private.raise_calcom_task('candidate_meeting_cancelled',
        'candidate_meeting_cancelled:' || new.id::text, new.company_id, role_value, new.candidacy_id);
    end if;
  end if;
  if tg_op = 'UPDATE' and old.status = 'cancelled' and new.status <> 'cancelled' then
    perform private.complete_calcom_task('candidate_meeting_cancelled:' || new.id::text);
  end if;
  -- A newly kept booking is the candidate booking again, which answers every
  -- open cancelled-meeting task of the candidacy stored before it.
  if new.candidacy_id is not null and new.match_state in ('matched', 'linked')
    and new.status in ('accepted', 'pending', 'rescheduled')
    and (tg_op = 'INSERT' or old.candidacy_id is distinct from new.candidacy_id
      or old.match_state not in ('matched', 'linked')
      or old.status not in ('accepted', 'pending', 'rescheduled')) then
    for task_key in
      select t.dedupe_key from app.operator_tasks t
      join app.meeting_bookings cancelled on cancelled.id::text = pg_catalog.split_part(t.dedupe_key, ':', 2)
      where t.type = 'candidate_meeting_cancelled' and t.status = 'open'
        and cancelled.candidacy_id = new.candidacy_id
        and private.meeting_booking_was_rebooked(cancelled.id)
    loop
      perform private.complete_calcom_task(task_key);
    end loop;
  end if;
  return new;
end
$function$;

comment on function private.meeting_booking_follow_up() is
  'Trigger. Raises and closes the ambiguous-booking task, requests the booked alert, and raises the cancelled alert and cancelled-meeting task only when a stored, not-cancelled booking of the candidacy becomes cancelled; the task closes when that booking is kept again or the candidacy gets a newer kept booking. No grant.';

create or replace function private.slack_task_work_is_done(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case t.type
    when 'pending_client_chase' then s.status<>'pending'
    when 'submission_delivery_failed' then s.slack_message_external_id is not null
    when 'post_approval_intro' then c.current_pipeline_state in ('introduced','scheduled','interviewing','offer')
    when 'slack_channel_unhealthy' then exists(select 1 from app.slack_channels ch where ch.company_id=t.company_id
      and ch.retired_at is null and ch.status='connected')
    when 'booking_ambiguous' then not exists(select 1 from app.meeting_bookings b
      where b.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and b.match_state='ambiguous')
    when 'candidate_meeting_cancelled' then not exists(select 1 from app.meeting_bookings b
      where b.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and b.status='cancelled'
        and not private.meeting_booking_was_rebooked(b.id))
    when 'candidate_not_booked' then c.current_pipeline_state<>'introduced'
      or private.candidacy_has_kept_booking(c.id) or not private.role_has_connected_booking_provider(t.role_id)
    when 'booking_connection_unhealthy' then not exists(select 1 from app.provider_connections pc
      join app.booking_accounts a on a.provider_connection_id=pc.id and a.retired_at is null
      where pc.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and pc.status in ('revoked','degraded'))
    else false end
  from app.operator_tasks t left join app.submissions s on s.id=t.submission_id
    left join app.candidacies c on c.id=t.candidacy_id where t.id=p_task_id
$function$;

-- Repair: close the open cancelled-meeting tasks the earlier rule raised for a
-- booking first stored as cancelled (its cancellation was recorded in the
-- transaction that stored it), for one linked to its candidacy after it was
-- cancelled (the task was raised after the cancellation, not with it), and
-- those whose candidate has since booked again. Alerts already posted stay as
-- they are.
do $repair$
declare task_key text;
begin
  for task_key in
    select t.dedupe_key from app.operator_tasks t
    join app.meeting_bookings b on b.id::text = pg_catalog.split_part(t.dedupe_key, ':', 2)
    where t.type = 'candidate_meeting_cancelled' and t.status = 'open'
      and (b.cancelled_at = b.created_at or t.created_at > b.cancelled_at
        or private.meeting_booking_was_rebooked(b.id))
  loop
    perform private.complete_calcom_task(task_key);
  end loop;
end
$repair$;

revoke all on function private.meeting_booking_was_rebooked(uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261212034105', '20261130133859', null);

reset search_path;
reset role;

commit;
