begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create or replace function private.refine_sequence_plan_horizon(p_enrollment_id uuid)
returns integer language plpgsql security definer set search_path='' as $fn$
declare policy jsonb; enrollment app.sequence_enrollments;
  anchor_day date; first_send timestamptz; step record; planned record; changed integer:=0;
begin
  select * into enrollment from app.sequence_enrollments where id=p_enrollment_id for update;
  if not found then return 0; end if;
  select policy_snapshot_json into policy from app.sequence_send_plans
  where sequence_enrollment_id=p_enrollment_id and superseded_at is null;
  if not found then
    -- Initial enrollments use their immutable release batch until a confirmed
    -- copy update creates an explicit plan. Refinement must use that same source.
    select batch.policy_snapshot_json into policy from app.send_release_batches batch
    where batch.id=enrollment.release_batch_id
      and batch.company_id=enrollment.company_id
      and batch.sending_inbox_id=enrollment.sending_inbox_id
      and batch.campaign_version_id=enrollment.campaign_version_id;
  end if;
  first_send:=private.sequence_slot_send_time(p_enrollment_id,1);
  if policy is null or first_send is null or enrollment.status not in ('active','paused') then return 0; end if;
  anchor_day:=(first_send at time zone (policy->'dayPolicy'->>'timeZone'))::date;
  for step in select ps.*,copy.day_offset from private.sequence_current_plan_steps(p_enrollment_id) ps
    join app.campaign_steps copy on copy.id=ps.campaign_step_id
    where ps.provider_position>1 and ps.sequence_step_execution_id is not null
    order by ps.provider_position
  loop
    if private.sequence_slot_send_time(p_enrollment_id,step.provider_position) is not null then continue; end if;
    if not exists(select 1 from app.send_execution_reservations r
      where r.sequence_step_execution_id=step.sequence_step_execution_id
        and r.superseded_at is null and r.consumed_at is null and r.released_at is null) then continue; end if;
    select * into planned from private.plan_remaining_sequence_execution(
      policy,anchor_day,step.day_offset,greatest(first_send,clock_timestamp()));
    if exists(select 1 from app.send_execution_reservations r
      where r.sequence_step_execution_id=step.sequence_step_execution_id
        and r.superseded_at is null and r.consumed_at is null and r.released_at is null
        and r.ledger_day=planned.ledger_day and r.planned_send_at=planned.planned_send_at) then continue; end if;
    update app.send_execution_reservations set superseded_at=clock_timestamp()
    where sequence_step_execution_id=step.sequence_step_execution_id
      and superseded_at is null and consumed_at is null and released_at is null;
    insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,
      company_id,sending_inbox_id,ledger_day,planned_send_at,revision)
    select step.sequence_step_execution_id,p_enrollment_id,enrollment.company_id,enrollment.sending_inbox_id,
      planned.ledger_day,planned.planned_send_at,coalesce(max(revision),0)+1
    from app.send_execution_reservations where sequence_step_execution_id=step.sequence_step_execution_id
      and ledger_day=planned.ledger_day;
    changed:=changed+1;
  end loop;
  return changed;
end $fn$;

comment on function private.refine_sequence_plan_horizon(uuid) is
  'Re-anchors only outstanding current-plan reservations to the first proved send, using the explicit plan or immutable original release policy. Preserves executed, released and superseded history.';

do $repair$
declare candidate record;
begin
  for candidate in select enrollment.id from app.sequence_enrollments enrollment
    where enrollment.status in ('active','paused') and enrollment.release_batch_id is not null
      and not exists(select 1 from app.sequence_send_plans plan
        where plan.sequence_enrollment_id=enrollment.id and plan.superseded_at is null)
      and private.sequence_slot_send_time(enrollment.id,1) is not null
      and exists(select 1 from app.send_execution_reservations reservation
        where reservation.sequence_enrollment_id=enrollment.id
          and reservation.superseded_at is null and reservation.consumed_at is null
          and reservation.released_at is null)
    order by enrollment.id
  loop
    perform private.refine_sequence_plan_horizon(candidate.id);
  end loop;
end
$repair$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.sequence_current_plan_steps(uuid)') is null
    or pg_catalog.to_regprocedure('private.record_sequence_slot_fulfillment(uuid,integer,uuid[])') is null then
    raise exception 'Sequence plan and fulfillment helpers are required.';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261028000029','20261021042258',null);
reset search_path;
reset role;
commit;
