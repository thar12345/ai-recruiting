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
    'calcom_booking_ambiguous', 'candidate_meeting_cancelled', 'calcom_connection_unhealthy',
    'candidate_not_booked'));

-- Weekdays after the day of p_from up to and including the day of p_to, both
-- read in p_time_zone, which the caller has checked is a known zone.
create function private.calcom_business_days(p_from timestamptz, p_to timestamptz, p_time_zone text)
returns integer language sql stable set search_path = '' as $function$
  select pg_catalog.count(*)::integer from pg_catalog.generate_series(
    (pg_catalog.timezone(p_time_zone, p_from)::date + 1)::timestamp,
    pg_catalog.timezone(p_time_zone, p_to)::date::timestamp, '1 day'::interval) d
  where pg_catalog.date_part('isodow', d) <= 5
$function$;
comment on function private.calcom_business_days(timestamptz, timestamptz, text) is
  'Internal. Weekdays after the start day through the end day in the given, already checked, time zone.';

-- The candidacy has a booking that still stands: matched or linked, not
-- cancelled or rejected.
create function private.candidacy_has_kept_booking(p_candidacy_id uuid)
returns boolean language sql stable set search_path = '' as $function$
  select exists (select 1 from app.calcom_bookings b where b.candidacy_id = p_candidacy_id
    and b.match_state in ('matched', 'linked') and b.status in ('accepted', 'pending'))
$function$;
comment on function private.candidacy_has_kept_booking(uuid) is
  'Internal. True while a matched or linked booking for the candidacy is accepted or pending.';

-- The Role's hiring manager has a connected cal.com at the Role's Company.
create function private.role_has_connected_calcom(p_role_id uuid)
returns boolean language sql stable set search_path = '' as $function$
  select exists (select 1 from app.roles r
    join app.calcom_accounts a on a.company_id = r.company_id
      and pg_catalog.lower(a.hiring_manager_email) = pg_catalog.lower(r.hiring_manager_email)
    join app.provider_connections pc on pc.id = a.provider_connection_id and pc.status = 'connected'
    where r.id = p_role_id)
$function$;
comment on function private.role_has_connected_calcom(uuid) is
  'Internal. True while the Role''s hiring manager has a connected cal.com connection at the Role''s Company.';

create function private.raise_unbooked_candidate_tasks(p_now timestamptz, p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare c record; raised integer := 0; closed integer := 0;
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'Unbooked candidate sweep input is invalid.';
  end if;
  -- Close what no longer applies first, so a candidate who booked or moved on
  -- never keeps a task past one sweep even if a trigger was skipped.
  with stale as (
    update app.operator_tasks t set status = 'completed', completed_at = pg_catalog.transaction_timestamp()
    where t.type = 'candidate_not_booked' and t.status = 'open'
      and (not exists (select 1 from app.candidacies x where x.id = t.candidacy_id
             and x.current_pipeline_state = 'introduced')
        or private.candidacy_has_kept_booking(t.candidacy_id)
        or not private.role_has_connected_calcom(t.role_id))
    returning 1)
  select pg_catalog.count(*)::integer into closed from stale;
  for c in
    select x.id, x.role_id, r.company_id
    from app.candidacies x
    join app.roles r on r.id = x.role_id
    join app.companies co on co.id = r.company_id
    join app.candidate_state_events e on e.id = x.current_state_event_id and e.candidacy_id = x.id
    -- Joined once per sweep rather than checked per row; an unknown zone counts in UTC.
    left join pg_catalog.pg_timezone_names z on z.name = coalesce(r.time_zone, co.time_zone)
    where x.current_pipeline_state = 'introduced'
      and private.role_has_connected_calcom(r.id)
      and not private.candidacy_has_kept_booking(x.id)
      -- A Member's dismissal stands until the candidacy books or moves on.
      and not exists (select 1 from app.operator_tasks t
        where t.dedupe_key = 'candidate_not_booked:' || x.id::text and t.status in ('open', 'dismissed'))
      and private.calcom_business_days(e.occurred_at, p_now, coalesce(z.name, 'UTC')) >= 3
    order by e.occurred_at, x.id
    limit p_limit
  loop
    perform private.raise_calcom_task('candidate_not_booked', 'candidate_not_booked:' || c.id::text,
      c.company_id, c.role_id, c.id);
    raised := raised + 1;
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion', 1, 'raisedCount', raised, 'closedCount', closed);
end
$function$;
comment on function private.raise_unbooked_candidate_tasks(timestamptz, integer) is
  'Worker sweep: opens one task for each candidacy introduced three or more business days ago (Role time zone) with no kept booking while its hiring manager''s cal.com is connected, unless a Member dismissed it; closes tasks whose candidacy booked, moved on or lost its connected hiring manager.';

create function private.close_unbooked_candidate_task()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_table_name = 'candidacies' then
    if old.current_pipeline_state = 'introduced' and new.current_pipeline_state <> 'introduced' then
      perform private.complete_calcom_task('candidate_not_booked:' || new.id::text);
    end if;
  elsif new.candidacy_id is not null and new.match_state in ('matched', 'linked')
    and new.status in ('accepted', 'pending') then
    perform private.complete_calcom_task('candidate_not_booked:' || new.candidacy_id::text);
  end if;
  return new;
end
$function$;
comment on function private.close_unbooked_candidate_task() is
  'Trigger: a kept booking or a move out of introduced closes the candidacy''s not-booked task at once.';
create trigger calcom_bookings_close_unbooked_task after insert or update on app.calcom_bookings
  for each row execute function private.close_unbooked_candidate_task();
create trigger candidacies_close_unbooked_task after update of current_pipeline_state on app.candidacies
  for each row execute function private.close_unbooked_candidate_task();

CREATE OR REPLACE FUNCTION private.slack_task_is_visible(p_task_id uuid, p_member_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from app.operator_tasks t left join app.roles r on r.id=t.role_id
    where t.id=p_task_id and t.type in ('post_approval_intro','pending_client_chase','client_passed',
      'submission_delivery_failed','slack_channel_unhealthy',
      'calcom_booking_ambiguous','candidate_meeting_cancelled','calcom_connection_unhealthy',
      'candidate_not_booked')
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
    when 'candidate_not_booked' then c.current_pipeline_state<>'introduced'
      or private.candidacy_has_kept_booking(c.id) or not private.role_has_connected_calcom(t.role_id)
    when 'calcom_connection_unhealthy' then not exists(select 1 from app.provider_connections pc
      where pc.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and pc.status in ('revoked','degraded'))
    else false end
  from app.operator_tasks t left join app.submissions s on s.id=t.submission_id
    left join app.candidacies c on c.id=t.candidacy_id where t.id=p_task_id
$function$;

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.calcom_business_days(timestamptz,timestamptz,text)',
    'private.candidacy_has_kept_booking(uuid)',
    'private.role_has_connected_calcom(uuid)',
    'private.raise_unbooked_candidate_tasks(timestamptz,integer)',
    'private.close_unbooked_candidate_task()'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function private.raise_unbooked_candidate_tasks(timestamptz, integer) to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.raise_calcom_task(text,text,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.complete_calcom_task(text)') is null then
    raise exception 'cal.com task prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261126214200', '20261117030958', null);

reset search_path;
reset role;
commit;
