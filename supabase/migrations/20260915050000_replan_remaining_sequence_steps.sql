begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915050000','20260908022000',null);

-- Publication and enrollment versions are historical identity. A confirmed copy
-- update appends a separate remaining-work plan; it never rewrites that identity
-- or the execution which supplied an already observed physical send.
create table app.sequence_send_plans (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sequence_enrollment_id uuid not null references app.sequence_enrollments(id),
  provider_campaign_id uuid not null references app.provider_campaigns(id),
  campaign_version_id uuid not null references app.campaign_versions(id),
  serialization_id uuid not null references app.provider_campaign_serializations(id),
  control_request_id uuid not null references app.provider_campaign_control_requests(id),
  policy_snapshot_json jsonb not null check(private.is_sending_policy_snapshot(policy_snapshot_json)),
  anchor_policy_day date not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  superseded_at timestamptz,
  unique(sequence_enrollment_id,control_request_id)
);
create unique index sequence_send_plans_current_key
  on app.sequence_send_plans(sequence_enrollment_id) where superseded_at is null;

create table app.sequence_send_plan_steps (
  plan_id uuid not null references app.sequence_send_plans(id),
  provider_position integer not null check(provider_position between 1 and 3),
  campaign_step_id uuid not null references app.campaign_steps(id),
  sequence_step_execution_id uuid references app.sequence_step_executions(id),
  primary key(plan_id,provider_position)
);

-- This is physical-slot evidence, not an assertion of an exact copy version.
-- The matching reducer must prove actual payload + complete candidate scope;
-- equal copy across historical versions can fulfill one slot without inventing
-- precision about which of those versions the provider used.
create table app.sequence_slot_fulfillments (
  observation_id uuid primary key references app.sending_observations(id),
  sequence_enrollment_id uuid not null references app.sequence_enrollments(id),
  provider_position integer not null check(provider_position between 1 and 3),
  candidate_execution_ids uuid[] not null check(cardinality(candidate_execution_ids) between 1 and 100),
  occurred_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp()
);
create index sequence_slot_fulfillments_enrollment_idx
  on app.sequence_slot_fulfillments(sequence_enrollment_id,provider_position);

alter table app.sequence_send_plans enable row level security;
alter table app.sequence_send_plan_steps enable row level security;
alter table app.sequence_slot_fulfillments enable row level security;
revoke all on app.sequence_send_plans,app.sequence_send_plan_steps,app.sequence_slot_fulfillments
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant select on app.sequence_send_plans,app.sequence_send_plan_steps,app.sequence_slot_fulfillments to provena_backup;
create policy sequence_send_plans_backup_select on app.sequence_send_plans for select to provena_backup using(true);
create policy sequence_send_plan_steps_backup_select on app.sequence_send_plan_steps for select to provena_backup using(true);
create policy sequence_slot_fulfillments_backup_select on app.sequence_slot_fulfillments for select to provena_backup using(true);
comment on table app.sequence_send_plans is 'Append-only confirmed copy plans; publication and original enrollment versions remain unchanged.';
comment on table app.sequence_send_plan_steps is 'Current expected positions and only their transport-eligible future executions; old plans preserve delayed-copy candidates.';
comment on table app.sequence_slot_fulfillments is 'Proven physical ordinal fulfillment independent of nullable exact historical copy attribution.';

create function private.guard_sequence_send_plan_history()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  if tg_op='UPDATE' and tg_table_name='sequence_send_plans' then
    if old.superseded_at is null and new.superseded_at is not null
      and (to_jsonb(new)-'superseded_at')=(to_jsonb(old)-'superseded_at') then return new; end if;
  end if;
  raise exception using errcode='23514',message='Sequence plan history is immutable.';
end $fn$;
create trigger sequence_send_plans_history before update or delete on app.sequence_send_plans
for each row execute function private.guard_sequence_send_plan_history();
create trigger sequence_send_plan_steps_history before update or delete on app.sequence_send_plan_steps
for each row execute function private.guard_sequence_send_plan_history();
create trigger sequence_slot_fulfillments_history before update or delete on app.sequence_slot_fulfillments
for each row execute function private.guard_sequence_send_plan_history();

-- Keep every identity operand except the version equality. The additional
-- trigger below permits a differing version only through confirmed same-scope
-- plan lineage, not simply because the new version exists in the database.
alter table app.sequence_enrollments add constraint sequence_enrollments_execution_identity_key
unique(id,provider_connection_id,channel,candidacy_id);
alter table app.sequence_step_executions drop constraint sequence_step_executions_enrollment_id_fkey;
alter table app.sequence_step_executions add constraint sequence_step_executions_enrollment_id_fkey
foreign key(sequence_enrollment_id,provider_connection_id,channel,candidacy_id)
references app.sequence_enrollments(id,provider_connection_id,channel,candidacy_id) on delete restrict;

-- A queued publication may first be released after reviewed copy changed.
-- Enrollment freezes that release version, not the earlier publication version.
alter table app.sequence_enrollments drop constraint sequence_enrollments_campaign_membership_id_fkey;
alter table app.sequence_enrollments add constraint sequence_enrollments_campaign_membership_id_fkey
foreign key(campaign_membership_id,candidacy_id,person_id)
references app.campaign_memberships(id,candidacy_id,person_id) on delete restrict;
create function private.guard_sequence_enrollment_version_scope()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  if tg_op='UPDATE' and new.campaign_version_id is distinct from old.campaign_version_id then
    raise exception using errcode='23514',message='The original enrollment version is immutable.';
  end if;
  if not exists(select 1 from app.campaign_memberships m
    join app.campaign_versions v on v.campaign_id=m.campaign_id
    where m.id=new.campaign_membership_id and v.id=new.campaign_version_id) then
    raise exception using errcode='23514',message='Enrollment version must belong to its membership campaign.';
  end if;
  return new;
end $fn$;
create trigger sequence_enrollments_version_scope before insert or update on app.sequence_enrollments
for each row execute function private.guard_sequence_enrollment_version_scope();

create function private.guard_sequence_execution_plan_scope()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  if tg_op='UPDATE' and (new.sequence_enrollment_id,new.campaign_version_id,
    new.provider_connection_id,new.channel,new.candidacy_id,new.campaign_step_id)
    is distinct from (old.sequence_enrollment_id,old.campaign_version_id,
    old.provider_connection_id,old.channel,old.candidacy_id,old.campaign_step_id) then
    raise exception using errcode='23514',message='Sequence execution source is immutable.';
  end if;
  if exists(select 1 from app.sequence_enrollments e where e.id=new.sequence_enrollment_id
    and e.campaign_version_id=new.campaign_version_id) then return new; end if;
  if not exists(select 1 from app.sequence_send_plans plan
    join app.provider_campaign_serializations s on s.id=plan.serialization_id
    join app.provider_campaign_control_requests q on q.id=plan.control_request_id
    join app.sequence_enrollments e on e.id=plan.sequence_enrollment_id
    join app.campaign_memberships m on m.id=e.campaign_membership_id
    join app.provider_campaigns p on p.id=plan.provider_campaign_id
    where plan.sequence_enrollment_id=new.sequence_enrollment_id
      and plan.campaign_version_id=new.campaign_version_id
      and s.source_version_id=plan.campaign_version_id and s.provider_campaign_id=p.id
      and p.campaign_id=m.campaign_id and p.sending_inbox_id=e.sending_inbox_id
      and p.provider_connection_id=e.provider_connection_id
      and q.provider_campaign_id=p.id and q.subject_id=s.transition_id
      and q.operation='update' and q.state='settled' and q.resolution='confirmed'
      and q.projection='current') then
    raise exception using errcode='23514',message='Sequence execution has no authorized plan source.';
  end if;
  return new;
end $fn$;
create trigger sequence_step_executions_plan_scope before insert or update on app.sequence_step_executions
for each row execute function private.guard_sequence_execution_plan_scope();

create function private.sequence_execution_plan_source(p_execution_id uuid)
returns table(serialization_id uuid,provider_position integer,source_version_id uuid)
language sql stable security definer set search_path='' as $fn$
  select distinct sources.serialization_id,sources.provider_position,sources.source_version_id
  from (
    select b.serialization_id,step.position::integer provider_position,x.campaign_version_id source_version_id
    from app.sequence_step_executions x
    join app.sequence_enrollments e on e.id=x.sequence_enrollment_id
    join app.campaign_steps step on step.id=x.campaign_step_id
    left join app.send_release_batches b on b.id=e.release_batch_id
    where x.id=p_execution_id and x.campaign_version_id=e.campaign_version_id
    union all
    select plan.serialization_id,ps.provider_position,plan.campaign_version_id
    from app.sequence_send_plan_steps ps join app.sequence_send_plans plan on plan.id=ps.plan_id
    where ps.sequence_step_execution_id=p_execution_id
  ) sources;
$fn$;

create function private.sequence_current_plan_steps(p_enrollment_id uuid)
returns table(provider_position integer,campaign_version_id uuid,campaign_step_id uuid,sequence_step_execution_id uuid)
language sql stable security definer set search_path='' as $fn$
  select ps.provider_position,plan.campaign_version_id,ps.campaign_step_id,ps.sequence_step_execution_id
  from app.sequence_send_plans plan join app.sequence_send_plan_steps ps on ps.plan_id=plan.id
  where plan.sequence_enrollment_id=p_enrollment_id and plan.superseded_at is null
  union all
  select step.position::integer,e.campaign_version_id,step.id,
    (select x.id from app.sequence_step_executions x where x.sequence_enrollment_id=e.id
      and x.campaign_step_id=step.id order by x.attempt_number,x.id limit 1)
  from app.sequence_enrollments e join app.campaign_steps step on step.campaign_version_id=e.campaign_version_id
  where e.id=p_enrollment_id and not exists(select 1 from app.sequence_send_plans plan
    where plan.sequence_enrollment_id=e.id and plan.superseded_at is null);
$fn$;

create function private.sequence_has_replanned(p_enrollment_id uuid)
returns boolean language sql stable security definer set search_path='' as $fn$
  select exists(select 1 from app.sequence_send_plans where sequence_enrollment_id=p_enrollment_id);
$fn$;

create function private.sequence_slot_send_time(p_enrollment_id uuid,p_provider_position integer)
returns timestamptz language sql stable security definer set search_path='' as $fn$
  select min(facts.occurred_at) from (
    select f.occurred_at from app.sequence_slot_fulfillments f
    where f.sequence_enrollment_id=p_enrollment_id and f.provider_position=p_provider_position
    union all
    select observation.occurred_at from app.sending_observations observation
    join app.sequence_step_executions x on x.id=observation.sequence_step_execution_id
    cross join lateral private.sequence_execution_plan_source(x.id) source
    where observation.sequence_enrollment_id=p_enrollment_id
      and x.sequence_enrollment_id=p_enrollment_id and source.provider_position=p_provider_position
      and observation.kind='send' and observation.application_state='applied'
      and observation.association_state='attributed'
  ) facts;
$fn$;

create function private.guard_sequence_send_plan_scope()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  if tg_table_name='sequence_send_plans' then
    if new.superseded_at is not null or not exists(
      select 1 from app.sequence_enrollments e
      join app.campaign_memberships m on m.id=e.campaign_membership_id
      join app.send_release_batches batch on batch.id=e.release_batch_id
      join app.send_release_batch_members released on released.release_batch_id=batch.id
        and released.sequence_enrollment_id=e.id and released.outcome='accepted'
      join app.provider_campaigns p on p.id=new.provider_campaign_id
      join app.provider_campaign_serializations s on s.id=new.serialization_id
      join app.provider_campaign_control_requests q on q.id=new.control_request_id
      where e.id=new.sequence_enrollment_id and e.status in ('active','paused')
        and batch.provider_campaign_id=p.id and p.campaign_id=m.campaign_id
        and p.sending_inbox_id=e.sending_inbox_id and p.provider_connection_id=e.provider_connection_id
        and s.provider_campaign_id=p.id and s.campaign_id=p.campaign_id
        and s.source_version_id=new.campaign_version_id
        and p.serialized_version_id=s.source_version_id
        and q.subject_kind='provider_campaign_transition' and q.subject_id=s.transition_id
        and q.provider_campaign_id=p.id and q.desired_generation=s.desired_generation
        and q.desired_generation=p.desired_generation
        and q.operation='update' and q.state='settled' and q.resolution='confirmed'
        and q.projection='current') then
      raise exception using errcode='23514',message='Sequence plan source scope is invalid.';
    end if;
  elsif tg_table_name='sequence_send_plan_steps' then
    if not exists(select 1 from app.sequence_send_plans plan
      join app.campaign_steps step on step.id=new.campaign_step_id
      where plan.id=new.plan_id and step.campaign_version_id=plan.campaign_version_id
        and step.position=new.provider_position and (
          (new.sequence_step_execution_id is null and
            private.sequence_slot_send_time(plan.sequence_enrollment_id,new.provider_position) is not null)
          or exists(select 1 from app.sequence_step_executions x
            where x.id=new.sequence_step_execution_id and x.sequence_enrollment_id=plan.sequence_enrollment_id
              and x.campaign_version_id=plan.campaign_version_id and x.campaign_step_id=step.id))) then
      raise exception using errcode='23514',message='Sequence plan step scope is invalid.';
    end if;
  else
    if not exists(select 1 from app.sending_observations o
      where o.id=new.observation_id and o.kind='send' and o.application_state='applied'
        and o.sequence_enrollment_id=new.sequence_enrollment_id and o.occurred_at=new.occurred_at
        and not exists(select 1 from unnest(new.candidate_execution_ids) candidate
          where candidate is null or not exists(select 1 from app.sequence_step_executions x
            cross join lateral private.sequence_execution_plan_source(x.id) source
            where x.id=candidate and x.sequence_enrollment_id=o.sequence_enrollment_id
              and x.provider_connection_id=o.provider_connection_id
              and source.provider_position=new.provider_position))) then
      raise exception using errcode='23514',message='Sequence slot fulfillment scope is invalid.';
    end if;
  end if;
  return new;
end $fn$;
create trigger sequence_send_plans_scope before insert on app.sequence_send_plans
for each row execute function private.guard_sequence_send_plan_scope();
create trigger sequence_send_plan_steps_scope before insert on app.sequence_send_plan_steps
for each row execute function private.guard_sequence_send_plan_scope();
create trigger sequence_slot_fulfillments_scope before insert on app.sequence_slot_fulfillments
for each row execute function private.guard_sequence_send_plan_scope();

create function private.check_sequence_send_plan_complete()
returns trigger language plpgsql security definer set search_path='' as $fn$
declare target uuid;
begin
  if tg_table_name='sequence_send_plans' then target:=new.id; else target:=new.plan_id; end if;
  if exists(select 1 from app.sequence_send_plans plan
    where plan.id=target and (
      (select count(*) from app.campaign_steps step where step.campaign_version_id=plan.campaign_version_id)
      is distinct from (select count(*) from app.sequence_send_plan_steps step where step.plan_id=plan.id))) then
    raise exception using errcode='23514',message='Sequence plan must contain every current expected position.';
  end if;
  return null;
end $fn$;
create constraint trigger sequence_send_plans_complete after insert on app.sequence_send_plans
deferrable initially deferred for each row execute function private.check_sequence_send_plan_complete();
create constraint trigger sequence_send_plan_steps_complete after insert on app.sequence_send_plan_steps
deferrable initially deferred for each row execute function private.check_sequence_send_plan_complete();

create or replace function private.sequence_completion_send_time(p_enrollment_id uuid)
returns timestamptz language sql stable security definer set search_path='' as $fn$
  select case when count(*)>0 and count(fact.sent_at)=count(*) then max(fact.sent_at) end
  from private.sequence_current_plan_steps(p_enrollment_id) step
  cross join lateral (select private.sequence_slot_send_time(p_enrollment_id,step.provider_position) sent_at) fact;
$fn$;

create function private.record_sequence_slot_fulfillment(
  p_observation_id uuid,p_provider_position integer,p_candidate_execution_ids uuid[])
returns text language plpgsql security definer set search_path='' as $fn$
declare o app.sending_observations; prior app.sequence_slot_fulfillments; candidates uuid[];
begin
  select * into o from app.sending_observations where id=p_observation_id;
  if o.id is null or o.kind<>'send' or o.application_state<>'applied' or o.sequence_enrollment_id is null
    or p_provider_position not between 1 and 3 or p_provider_position is null
    or cardinality(p_candidate_execution_ids) not between 1 and 100
    or p_candidate_execution_ids is null then return 'refused'; end if;
  perform 1 from app.candidacies c join app.sequence_enrollments e on e.candidacy_id=c.id
  where e.id=o.sequence_enrollment_id for key share of c;
  perform 1 from app.campaign_memberships m join app.sequence_enrollments e on e.campaign_membership_id=m.id
  where e.id=o.sequence_enrollment_id for update of m;
  perform 1 from app.sequence_enrollments where id=o.sequence_enrollment_id for update;
  select array_agg(distinct id order by id) into candidates from unnest(p_candidate_execution_ids) id;
  if exists(select 1 from unnest(candidates) candidate where candidate is null or not exists(
    select 1 from app.sequence_step_executions x
    cross join lateral private.sequence_execution_plan_source(x.id) source
    where x.id=candidate and x.sequence_enrollment_id=o.sequence_enrollment_id
      and x.provider_connection_id=o.provider_connection_id
      and source.provider_position=p_provider_position)) then return 'refused'; end if;
  select * into prior from app.sequence_slot_fulfillments where observation_id=o.id;
  if prior.observation_id is not null then
    if prior.sequence_enrollment_id=o.sequence_enrollment_id and prior.provider_position=p_provider_position
      then return 'replayed'; end if;
    return 'conflict';
  end if;
  insert into app.sequence_slot_fulfillments(observation_id,sequence_enrollment_id,
    provider_position,candidate_execution_ids,occurred_at)
  values(o.id,o.sequence_enrollment_id,p_provider_position,candidates,o.occurred_at);
  update app.send_execution_reservations reservation set consumed_at=o.occurred_at
  where reservation.sequence_enrollment_id=o.sequence_enrollment_id
    and reservation.superseded_at is null and reservation.consumed_at is null and reservation.released_at is null
    and (reservation.sequence_step_execution_id=o.sequence_step_execution_id
      or exists(select 1 from private.sequence_current_plan_steps(o.sequence_enrollment_id) current_step
        where current_step.provider_position=p_provider_position
          and current_step.sequence_step_execution_id=reservation.sequence_step_execution_id))
    and exists(select 1 from private.sequence_execution_plan_source(reservation.sequence_step_execution_id) source
      where source.provider_position=p_provider_position);
  if p_provider_position=1 then
    perform private.refine_sequence_plan_horizon(o.sequence_enrollment_id);
  end if;
  perform private.complete_sequence_from_send_facts(o.sequence_enrollment_id);
  return 'recorded';
end $fn$;

create function private.refine_sequence_plan_horizon(p_enrollment_id uuid)
returns integer language plpgsql security definer set search_path='' as $fn$
declare plan app.sequence_send_plans; enrollment app.sequence_enrollments;
  anchor_day date; first_send timestamptz; step record; planned record; changed integer:=0;
begin
  select * into enrollment from app.sequence_enrollments where id=p_enrollment_id for update;
  select * into plan from app.sequence_send_plans
  where sequence_enrollment_id=p_enrollment_id and superseded_at is null;
  first_send:=private.sequence_slot_send_time(p_enrollment_id,1);
  if plan.id is null or first_send is null or enrollment.status not in ('active','paused') then return 0; end if;
  anchor_day:=(first_send at time zone (plan.policy_snapshot_json->'dayPolicy'->>'timeZone'))::date;
  for step in select ps.*,copy.day_offset from app.sequence_send_plan_steps ps
    join app.campaign_steps copy on copy.id=ps.campaign_step_id
    where ps.plan_id=plan.id and ps.provider_position>1 and ps.sequence_step_execution_id is not null
    order by ps.provider_position
  loop
    if private.sequence_slot_send_time(p_enrollment_id,step.provider_position) is not null then continue; end if;
    if not exists(select 1 from app.send_execution_reservations r
      where r.sequence_step_execution_id=step.sequence_step_execution_id
        and r.superseded_at is null and r.consumed_at is null and r.released_at is null) then continue; end if;
    select * into planned from private.plan_remaining_sequence_execution(
      plan.policy_snapshot_json,anchor_day,step.day_offset,greatest(first_send,clock_timestamp()));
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

-- Keep PRO-153's separate original-day non-dispatch debit in
-- sending_day_outstanding unchanged. Physical retry executions remain distinct
-- liabilities even when they target one logical position. Replanning supersedes
-- its old estimate explicitly; grouping by position would erase real retries.
create or replace function private.sending_outstanding_obligations(p_sending_inbox_id uuid)
returns table(obligation_key text,planned_day date)
language sql stable security definer set search_path='' as $fn$
  select 'reservation:'||reservation.sequence_step_execution_id::text,reservation.ledger_day
  from app.send_execution_reservations reservation
  where reservation.sending_inbox_id=p_sending_inbox_id
    and reservation.superseded_at is null and reservation.consumed_at is null and reservation.released_at is null
  union all
  select 'unobserved:'||batch_member.id::text||':'||step.id::text,planned.ledger_day
  from app.send_release_batch_members batch_member join app.send_release_batches batch on batch.id=batch_member.release_batch_id
  join app.campaign_steps step on step.campaign_version_id=batch.campaign_version_id
  cross join lateral private.plan_sending_execution(batch.policy_snapshot_json,batch.ledger_day,step.day_offset,batch.created_at) planned
  where batch.sending_inbox_id=p_sending_inbox_id and batch_member.outcome='not_observed';
$fn$;

-- Keep the original sequence-day anchor. Past offsets are due work, moved to
-- the next open window, not a new enrollment clock or an already closed day.
create function private.plan_remaining_sequence_execution(
  p_policy jsonb,p_start_day date,p_day_offset integer,p_not_before timestamptz)
returns table(ledger_day date,planned_send_at timestamptz)
language plpgsql stable security definer set search_path='' as $fn$
declare planned record; bounds record; candidate date; move integer;
begin
  select * into planned from private.plan_sending_execution(p_policy,p_start_day,p_day_offset,p_not_before);
  candidate:=greatest(planned.ledger_day,(p_not_before at time zone (p_policy->'dayPolicy'->>'timeZone'))::date);
  for move in 0..7 loop
    select * into bounds from private.sending_day_window(candidate+move,
      p_policy->'dayPolicy'->>'timeZone',(p_policy->'dayPolicy'->>'windowStartMinute')::integer,
      (p_policy->'dayPolicy'->>'windowEndMinute')::integer,
      array(select value::text::smallint from jsonb_array_elements(p_policy->'dayPolicy'->'weekdays')));
    if bounds.window_start_at is not null and bounds.window_end_at>p_not_before then
      ledger_day:=candidate+move; planned_send_at:=greatest(bounds.window_start_at,p_not_before);
      return next; return;
    end if;
  end loop;
  raise exception using errcode='23514',message='Remaining sequence has no open planning window.';
end $fn$;

create function private.replan_provider_campaign_remaining_steps(p_control_request_id uuid)
returns integer language plpgsql security definer set search_path='' as $fn$
declare q app.provider_campaign_control_requests; p app.provider_campaigns;
  s app.provider_campaign_serializations; e record; step record; planned record;
  plan_id_value uuid; execution_id_value uuid; policy_value jsonb; plan_policy jsonb;
  anchor_day date; prior_execution_ids uuid[]; count_value integer:=0;
begin
  select * into q from app.provider_campaign_control_requests where id=p_control_request_id;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id;
  select * into s from app.provider_campaign_serializations where transition_id=q.subject_id;
  if q.id is null or q.operation<>'update' or q.state<>'settled' or q.resolution<>'confirmed'
    or q.projection<>'current' or q.desired_generation<>p.desired_generation
    or s.id is null or p.serialized_version_id is distinct from s.source_version_id then
    raise exception using errcode='23514',message='Remaining sequence replan requires a confirmed current copy update.';
  end if;
  -- Use the current measured day policy which the day runner loaded before
  -- updating copy. A legacy control without a current day retains its release
  -- policy; neither case invents future measured ledger rows.
  select ledger.policy_snapshot_json into policy_value
  from app.mailbox_send_ledger ledger join app.sending_policy policy on policy.id
  where ledger.sending_inbox_id=p.sending_inbox_id
    and ledger.policy_day=(clock_timestamp() at time zone policy.send_time_zone)::date;
  for e in
    select enrollment.*,batch.ledger_day,batch.policy_snapshot_json
    from app.sequence_enrollments enrollment
    join app.send_release_batches batch on batch.id=enrollment.release_batch_id
    where batch.provider_campaign_id=p.id and enrollment.status in ('active','paused')
    order by enrollment.id
  loop
    perform 1 from app.candidacies where id=e.candidacy_id for key share;
    perform 1 from app.campaign_memberships where id=e.campaign_membership_id for update;
    perform 1 from app.sequence_enrollments where id=e.id and status in ('active','paused') for update;
    if not found or exists(select 1 from app.sequence_send_plans
      where sequence_enrollment_id=e.id and control_request_id=q.id) then continue; end if;
    plan_policy:=case when private.is_sending_policy_snapshot(policy_value) is true
      then policy_value else e.policy_snapshot_json end;
    anchor_day:=coalesce((private.sequence_slot_send_time(e.id,1)
      at time zone (plan_policy->'dayPolicy'->>'timeZone'))::date,e.ledger_day);
    select array_agg(sequence_step_execution_id) into prior_execution_ids
    from private.sequence_current_plan_steps(e.id);
    update app.sequence_send_plans set superseded_at=clock_timestamp()
    where sequence_enrollment_id=e.id and superseded_at is null;
    insert into app.sequence_send_plans(sequence_enrollment_id,provider_campaign_id,campaign_version_id,
      serialization_id,control_request_id,policy_snapshot_json,anchor_policy_day)
    values(e.id,p.id,s.source_version_id,s.id,q.id,plan_policy,anchor_day) returning id into plan_id_value;
    -- Supersede only this plan's estimates, not independently reserved physical
    -- retries of the same position. Old candidates remain available for history.
    update app.send_execution_reservations set superseded_at=clock_timestamp()
    where sequence_enrollment_id=e.id and sequence_step_execution_id=any(prior_execution_ids)
      and superseded_at is null and consumed_at is null and released_at is null;
    for step in select * from app.campaign_steps where campaign_version_id=s.source_version_id order by position loop
      execution_id_value:=null;
      if private.sequence_slot_send_time(e.id,step.position) is null then
        select id into execution_id_value from app.sequence_step_executions
        where sequence_enrollment_id=e.id and campaign_step_id=step.id order by attempt_number,id limit 1;
        select * into planned from private.plan_remaining_sequence_execution(
          plan_policy,anchor_day,step.day_offset,clock_timestamp());
        if execution_id_value is null then
          insert into app.sequence_step_executions(sequence_enrollment_id,campaign_version_id,
            provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
          values(e.id,s.source_version_id,e.provider_connection_id,e.channel,e.candidacy_id,
            step.id,'scheduled',planned.planned_send_at,1) returning id into execution_id_value;
        end if;
        insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,
          company_id,sending_inbox_id,ledger_day,planned_send_at,revision)
        select execution_id_value,e.id,e.company_id,e.sending_inbox_id,planned.ledger_day,planned.planned_send_at,
          coalesce(max(revision),0)+1 from app.send_execution_reservations
          where sequence_step_execution_id=execution_id_value and ledger_day=planned.ledger_day;
      end if;
      insert into app.sequence_send_plan_steps(plan_id,provider_position,campaign_step_id,sequence_step_execution_id)
      values(plan_id_value,step.position,step.id,execution_id_value);
    end loop;
    perform private.complete_sequence_from_send_facts(e.id);
    count_value:=count_value+1;
  end loop;
  return count_value;
end $fn$;

-- Local lifecycle is not provider cancellation evidence. Only an exact
-- confirmed terminal Stop releases all future estimates. Recoverable holds
-- retain them until a future Resume has an explicit re-admission contract.
-- A hard bounce identifies an attempted physical slot: retain that debit until
-- its send fact arrives, releasing only strictly later positions. Unknown
-- bounce position retains liability rather than guessing which attempt failed.
create function private.release_sequence_future_obligations(
  p_enrollment_id uuid,p_stop_transition_id uuid,p_bounce_observation_id uuid)
returns integer language plpgsql security definer set search_path='' as $fn$
declare e app.sequence_enrollments; t app.enrollment_control_transitions;
  o app.sending_observations; position_value integer; evidence_at timestamptz; changed integer;
begin
  if (p_stop_transition_id is null)=(p_bounce_observation_id is null) then return 0; end if;
  select * into e from app.sequence_enrollments where id=p_enrollment_id for update;
  if e.id is null then return 0; end if;
  if p_stop_transition_id is not null then
    select * into t from app.enrollment_control_transitions where id=p_stop_transition_id;
    if t.sequence_enrollment_id is distinct from e.id or t.kind<>'stop'
      or t.state<>'done' or t.resolution<>'confirmed'
      or t.cause not in ('manual','archive','suppression','reply')
      or e.status not in ('stopped','suppressed','replied','bounced','completed_no_response') then return 0; end if;
    evidence_at:=t.readback_at;
    if evidence_at is null then return 0; end if;
    position_value:=0;
  else
    select * into o from app.sending_observations where id=p_bounce_observation_id;
    if o.kind is distinct from 'hard_bounce' or o.sequence_enrollment_id is distinct from e.id
      or o.provider_connection_id<>e.provider_connection_id
      or o.association_state<>'attributed' or o.provider_step_ordinal is null
      or o.provider_step_ordinal not between 1 and 3 or not exists(
        select 1 from app.message_delivery_events delivery
        where delivery.sending_observation_id=o.id and delivery.status='bounced'
          and delivery.provider_connection_id=e.provider_connection_id) then return 0; end if;
    evidence_at:=o.occurred_at; position_value:=o.provider_step_ordinal;
  end if;
  update app.send_execution_reservations reservation set released_at=evidence_at
  where reservation.sequence_enrollment_id=e.id and reservation.superseded_at is null
    and reservation.consumed_at is null and reservation.released_at is null
    and exists(select 1 from app.sequence_step_executions x join app.campaign_steps step on step.id=x.campaign_step_id
      where x.id=reservation.sequence_step_execution_id and step.position>position_value
        and not exists(select 1 from app.sending_observations bounce
          join app.message_delivery_events delivery on delivery.sending_observation_id=bounce.id and delivery.status='bounced'
          where bounce.sequence_enrollment_id=e.id and bounce.kind='hard_bounce'
            and bounce.provider_step_ordinal=step.position
            and private.sequence_slot_send_time(e.id,step.position) is null));
  get diagnostics changed=row_count;
  return changed;
end $fn$;

create or replace function private.record_enrollment_stopped(
  p_transition_id uuid,p_claim_token uuid,p_control_generation bigint,p_scoped_readback jsonb)
returns table(outcome text,unconfirmed_attempts integer)
language plpgsql volatile security definer set search_path='' as $fn$
declare settled record; enrollment_id uuid;
begin
  select * into settled from private.record_enrollment_control_readback(
    p_transition_id,p_claim_token,p_control_generation,p_scoped_readback,'stop');
  if settled.outcome in ('stopped','already_settled') then
    select sequence_enrollment_id into enrollment_id from app.enrollment_control_transitions where id=p_transition_id;
    perform private.release_sequence_future_obligations(enrollment_id,p_transition_id,null);
  end if;
  return query select settled.outcome,settled.unconfirmed_attempts;
end $fn$;

do $patch$
declare definition text; needle text; replacement text;
begin
  select pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure)
  into definition;
  needle:=$old$        where id=s.id;
    end if;$old$;
  replacement:=$new$        where id=s.id;
      perform private.replan_provider_campaign_remaining_steps(q.id);
    end if;$new$;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Confirmed copy replan hook is not unique'; end if;
  execute replace(definition,needle,replacement);

  select pg_get_functiondef('private.record_hard_bounce(uuid,uuid)'::regprocedure) into definition;
  needle:=$old$  return query select case when existing_event.id is null then 'recorded' else 'duplicate' end,$old$;
  replacement:=$new$  perform private.release_sequence_future_obligations(enrollment_row.id,null,p_observation_id);
  return query select case when existing_event.id is null then 'recorded' else 'duplicate' end,$new$;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Bounce future-obligation hook is not unique'; end if;
  execute replace(definition,needle,replacement);
end $patch$;

-- Reply intake uses a connection as immutable identity, not as admission to
-- send: a disconnected connection must not discard an actual reply. KEY SHARE
-- retains the referenced(id,provider) identity. Day-control health reads use
-- NO KEY UPDATE, which still excludes every health/config/desired-state write
-- but is compatible with reply and stop-intent FK identity reads. The reply's
-- source provider FOR UPDATE ownership-predicate fence is deliberately intact.
do $lock_order$
declare definition text; patch record;
begin
  for patch in select * from (values
    ('private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)',
      '  order by connection.id for no key update;',
      '  order by connection.id for key share;'),
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  where connection.id = provider_row.provider_connection_id for update;',
      '  where connection.id = provider_row.provider_connection_id for no key update;'),
    ('private.recheck_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint)',
      '    select * into pc from app.provider_connections where id=p.provider_connection_id for update;',
      '    select * into pc from app.provider_connections where id=p.provider_connection_id for no key update;'),
    ('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)',
      '  select * into pc from app.provider_connections where id=p.provider_connection_id for update;',
      '  select * into pc from app.provider_connections where id=p.provider_connection_id for no key update;'),
    ('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)',
      '  select * into p from app.provider_campaigns where id=q.provider_campaign_id for update;',
      '  select * into p from app.provider_campaigns where id=q.provider_campaign_id for no key update;')
  ) changes(signature,old_fragment,new_fragment)
  loop
    select pg_get_functiondef(patch.signature::regprocedure) into definition;
    if (length(definition)-length(replace(definition,patch.old_fragment,'')))/length(patch.old_fragment)<>1 then
      raise exception 'Remaining-plan lock boundary is not unique: %',patch.signature; end if;
    execute replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
end $lock_order$;

-- Individual Resume follows confirmed current copy, while the enrollment's
-- original release version remains history. A stale plan cannot fall back to
-- that original version merely because the campaign was later restored to it.
do $resume_plan$
declare definition text; needle text; replacement text;
begin
  definition:=pg_get_functiondef('private.enrollment_resume_is_eligible_pre_m13(uuid)'::regprocedure);
  needle:='      and enrollment.campaign_version_id = campaign.launched_version_id';
  replacement:=$new$      and case when private.sequence_has_replanned(enrollment.id) then exists (
        select 1 from app.sequence_send_plans plan
        join app.provider_campaign_serializations serialization on serialization.id=plan.serialization_id
        join app.provider_campaign_control_requests request on request.id=plan.control_request_id
        where plan.sequence_enrollment_id=enrollment.id and plan.superseded_at is null
          and plan.provider_campaign_id=provider_campaign.id
          and plan.campaign_version_id=campaign.launched_version_id
          and plan.campaign_version_id=campaign.current_version_id
          and plan.campaign_version_id=provider_campaign.serialized_version_id
          and serialization.provider_campaign_id=provider_campaign.id
          and serialization.campaign_id=campaign.id
          and serialization.source_version_id=plan.campaign_version_id
          and serialization.acknowledged_at is not null
          and request.provider_campaign_id=provider_campaign.id
          and request.subject_kind='provider_campaign_transition'
          and request.subject_id=serialization.transition_id
          and request.desired_generation=serialization.desired_generation
          and request.operation='update' and request.state='settled'
          and request.resolution='confirmed' and request.projection='current'
      ) else enrollment.campaign_version_id=campaign.launched_version_id end$new$;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Member Resume plan-version boundary is not unique';
  end if;
  execute replace(definition,needle,replacement);
end $resume_plan$;

revoke all on function private.guard_sequence_send_plan_history(),private.guard_sequence_execution_plan_scope(),
  private.guard_sequence_send_plan_scope(),
  private.check_sequence_send_plan_complete(),
  private.guard_sequence_enrollment_version_scope(),private.sequence_has_replanned(uuid),
  private.sequence_execution_plan_source(uuid),private.sequence_current_plan_steps(uuid),
  private.sequence_slot_send_time(uuid,integer),private.record_sequence_slot_fulfillment(uuid,integer,uuid[]),
  private.plan_remaining_sequence_execution(jsonb,date,integer,timestamptz),
  private.refine_sequence_plan_horizon(uuid),
  private.release_sequence_future_obligations(uuid,uuid,uuid),
  private.replan_provider_campaign_remaining_steps(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

reset search_path;
reset role;
commit;
