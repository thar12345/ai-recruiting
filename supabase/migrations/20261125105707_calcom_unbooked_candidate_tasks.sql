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
-- read in the Role's time zone. An unknown zone counts in UTC.
create function private.calcom_business_days(p_from timestamptz, p_to timestamptz, p_time_zone text)
returns integer language plpgsql stable set search_path = '' as $function$
declare zone text := 'UTC';
begin
  if p_time_zone is not null and exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    zone := p_time_zone;
  end if;
  return (select pg_catalog.count(*)::integer from pg_catalog.generate_series(
    (pg_catalog.timezone(zone, p_from)::date + 1)::timestamp,
    pg_catalog.timezone(zone, p_to)::date::timestamp, '1 day'::interval) d
    where pg_catalog.date_part('isodow', d) <= 5);
end
$function$;
comment on function private.calcom_business_days(timestamptz, timestamptz, text) is
  'Internal. Weekdays after the start day through the end day in the given time zone; an unknown zone counts in UTC.';

-- The candidacy has a booking that still stands: matched or linked, not
-- cancelled or rejected.
create function private.candidacy_has_kept_booking(p_candidacy_id uuid)
returns boolean language sql stable set search_path = '' as $function$
  select exists (select 1 from app.calcom_bookings b where b.candidacy_id = p_candidacy_id
    and b.match_state in ('matched', 'linked') and b.status in ('accepted', 'pending'))
$function$;
comment on function private.candidacy_has_kept_booking(uuid) is
  'Internal. True while a matched or linked booking for the candidacy is accepted or pending.';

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
        or private.candidacy_has_kept_booking(t.candidacy_id))
    returning 1)
  select pg_catalog.count(*)::integer into closed from stale;
  for c in
    select x.id, x.role_id, r.company_id
    from app.candidacies x
    join app.roles r on r.id = x.role_id
    join app.companies co on co.id = r.company_id
    join app.candidate_state_events e on e.id = x.current_state_event_id and e.candidacy_id = x.id
    where x.current_pipeline_state = 'introduced'
      and r.hiring_manager_email is not null
      and exists (select 1 from app.calcom_accounts a
        join app.provider_connections pc on pc.id = a.provider_connection_id
        where a.company_id = r.company_id and pc.status = 'connected'
          and pg_catalog.lower(a.hiring_manager_email) = pg_catalog.lower(r.hiring_manager_email))
      and not private.candidacy_has_kept_booking(x.id)
      and not exists (select 1 from app.operator_tasks t
        where t.dedupe_key = 'candidate_not_booked:' || x.id::text and t.status = 'open')
      and private.calcom_business_days(e.occurred_at, p_now, coalesce(r.time_zone, co.time_zone)) >= 3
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
  'Worker sweep: opens one task for each candidacy introduced three or more business days ago (Role time zone) with no kept booking while its hiring manager''s cal.com is connected, and closes tasks whose candidacy booked or moved on.';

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

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.calcom_business_days(timestamptz,timestamptz,text)',
    'private.candidacy_has_kept_booking(uuid)',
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
values ('20261125105707', '20261117030958', null);

reset search_path;
reset role;
commit;
