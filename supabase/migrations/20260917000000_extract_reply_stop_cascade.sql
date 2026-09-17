begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Additive: record_reply keeps its signature, result and behaviour, so an older
-- runtime reads this database unchanged and the stored floor does not move.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260917000000','20260916140000',null);

-- The stop-and-hold half of private.record_reply, moved verbatim so a reply that
-- Triage links by hand stops the same work a matched reply does. It writes no
-- reply, message, handoff or observation: app.replies stays record_reply's
-- insert, which Triage's reopen trigger depends on.
--
-- It takes no locks. The caller must already hold record_reply's canonical
-- order through the Person's memberships, enrollments and step executions at
-- this Company; acquiring any of them here would reach backwards from a
-- descendant to its parents. Not granted to a runtime role: only protected
-- commands that hold that order may call it.
--
-- Replaying it is safe: the source enrollment has left the live set, a
-- descendant's open control is found rather than duplicated, and holds, event
-- and operator task are each keyed. A replay can still report held work again,
-- because a count is recomputed rather than stored.
create function private.apply_reply_stop_cascade(
  p_sequence_enrollment_id uuid,
  p_occurred_at timestamptz,
  p_correlation_id uuid)
returns table (
  queued_control_count integer,
  held_without_control_count integer)
language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments;
  source_scope record;
  descendant_row record;
  scoped_provider_campaign uuid;
  next_generation bigint;
  new_transition_id uuid;
  queued_count integer := 0;
  held_count integer := 0;
begin
  if p_sequence_enrollment_id is null or p_occurred_at is null
    or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Reply stop cascade input is invalid.';
  end if;

  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id;
  select role.company_id into source_scope
  from app.campaign_memberships as membership
  join app.roles as role on role.id = membership.role_id
  where membership.id = enrollment_row.campaign_membership_id;

  if enrollment_row.id is null or source_scope.company_id is null then
    raise exception using errcode = '22023',
      message = 'Reply stop cascade input is invalid.';
  end if;

  -- ---------------------------------------------------------------------
  -- The stop half.
  --
  -- A reply ends this enrollment and puts the Person's other live work at this
  -- Company on hold. It is expressed entirely as control INTENT: rows in
  -- `app.enrollment_control_transitions`, appended and never dispatched here.
  -- M11's §1.5 ordering is why — a cascade must never acquire another
  -- campaign's lock while holding Person, so the descendant work is appended
  -- for the control worker to pick up rather than performed inline. Each
  -- transition receives its registered IDs-only event in this transaction;
  -- recovery also needs that row's correlation identity when it reconstructs
  -- work before the generic dispatcher reaches the event.
  -- ---------------------------------------------------------------------

  update app.sequence_step_executions as execution
  set status = 'cancelled'
  where execution.sequence_enrollment_id = p_sequence_enrollment_id
    and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

  update app.campaign_memberships as member
  set status = 'completed'
  where member.id = enrollment_row.campaign_membership_id;

  -- `campaign_id` and `role_id` are the membership's, because an enrollment
  -- carries neither and a control transition's composite scope key needs both.
  for descendant_row in
    select enrollment.id, enrollment.channel, enrollment.sending_inbox_id,
      enrollment.company_id, enrollment.person_id, enrollment.contact_method_id,
      enrollment.campaign_membership_id, member.campaign_id, member.role_id,
      role.company_id as scope_company_id
    from app.sequence_enrollments as enrollment
    inner join app.campaign_memberships as member
      on member.id = enrollment.campaign_membership_id
    inner join app.roles as role on role.id = member.role_id
    where enrollment.person_id = enrollment_row.person_id
      and role.company_id = source_scope.company_id
      and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    order by enrollment.id
  loop
    -- LinkedIn takes the hold and gets no transition. A control transition must
    -- name the provider campaign it acts in, and there is no LinkedIn provider
    -- campaign to name; writing one anyway would claim a stop was queued against
    -- a provider nothing has ever contacted. It is not counted as queued either,
    -- because a count that includes work nobody will do is the figure an
    -- operator would use to conclude the stop is in hand.
    new_transition_id := null;
    scoped_provider_campaign := null;

    if descendant_row.channel = 'email' then
      -- Resolved per enrollment, and against the enrollment's own mailbox, so a
      -- Role with several provider campaigns cannot have one enrollment's stop
      -- scoped to another's. A retired campaign still resolves: it is the right
      -- scope for a control about work it once held.
      select provider_campaign.id into scoped_provider_campaign
      from app.provider_campaigns as provider_campaign
      where provider_campaign.campaign_id = descendant_row.campaign_id
        and provider_campaign.sending_inbox_id = descendant_row.sending_inbox_id
      order by (provider_campaign.retired_at is null) desc,
        provider_campaign.retired_at desc,
        provider_campaign.id
      limit 1;

      if scoped_provider_campaign is null then
        perform private.raise_operator_task(
          'sending_attention',
          'enrollment_stop_unscopable:' || descendant_row.id::text,
          'sequence_enrollment', descendant_row.id,
          'provider_campaign_missing');
        if descendant_row.id <> p_sequence_enrollment_id then
          held_count := held_count + 1;
        end if;
      else
        select coalesce(pg_catalog.max(transition.control_generation), 0) + 1
        into next_generation
        from app.enrollment_control_transitions as transition
        where transition.sequence_enrollment_id = descendant_row.id;

        insert into app.enrollment_control_transitions (
          sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
          company_id, campaign_membership_id, person_id, contact_method_id,
          kind, cause, control_generation, desired_target, request_hash,
          actor_kind, actor_provider_connection_id)
        values (
          descendant_row.id, scoped_provider_campaign, descendant_row.campaign_id,
          descendant_row.role_id, descendant_row.scope_company_id,
          descendant_row.campaign_membership_id, descendant_row.person_id,
          descendant_row.contact_method_id, 'stop',
          case when descendant_row.id = p_sequence_enrollment_id
            then 'reply' else 'replied_on_other_role' end,
          next_generation, 'stopped',
          pg_catalog.encode(
            extensions.digest(
              descendant_row.id::text || ':' || next_generation::text
                || ':stop:reply',
              'sha256'),
            'hex'),
          'provider'::app.actor_kind, enrollment_row.provider_connection_id)
        on conflict do nothing
        returning app.enrollment_control_transitions.id into new_transition_id;

        if new_transition_id is not null then
          perform private.append_enrollment_control_event(
            new_transition_id, p_correlation_id);
          queued_count := queued_count + 1;
        else
          select transition.id into new_transition_id
          from app.enrollment_control_transitions as transition
          where transition.sequence_enrollment_id = descendant_row.id
            and transition.state in (
              'pending', 'running', 'ambiguous')
          order by transition.control_generation desc
          limit 1;

          if new_transition_id is not null then
            perform private.append_enrollment_control_event(
              new_transition_id, p_correlation_id);
          end if;
        end if;
      end if;
    elsif descendant_row.id <> p_sequence_enrollment_id then
      held_count := held_count + 1;
    end if;

    -- The hold is the durable cross-enrollment fact for every other live row,
    -- including LinkedIn and email rows whose provider stop cannot be scoped.
    -- It is written even when an equivalent control already exists.
    if descendant_row.id <> p_sequence_enrollment_id then
      insert into app.enrollment_holds (
        sequence_enrollment_id, company_id, campaign_membership_id, cause,
        source_transition_id, applied_by_actor_kind,
        applied_by_provider_connection_id)
      values (
        descendant_row.id, descendant_row.scope_company_id,
        descendant_row.campaign_membership_id, 'replied_on_other_role',
        new_transition_id, 'provider'::app.actor_kind,
        enrollment_row.provider_connection_id)
      on conflict do nothing;
    end if;

    if descendant_row.id <> p_sequence_enrollment_id then
      update app.sequence_step_executions as execution
      set status = 'cancelled'
      where execution.sequence_enrollment_id = descendant_row.id
        and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

      update app.sequence_enrollments as enrollment
      set status = 'stopping',
          updated_at = pg_catalog.transaction_timestamp()
      where enrollment.id = descendant_row.id;
    end if;
  end loop;

  -- Moved AFTER the loop, deliberately. The loop reads the live statuses, so
  -- moving this enrollment to `replied` first would remove it from its own
  -- cascade and leave the `reply` cause unreachable in production while every
  -- test that supplied it still passed.
  --
  -- `stop_reason` is left null. Its closed set is `manual`, `role_archived`,
  -- `suppressed` and `reassigned`; a reply is none of those, and widening M10's
  -- vocabulary from here to make the column look filled would change a contract
  -- this migration does not own. The disposition is `replied`, which says it.
  if enrollment_row.status in ('pending', 'active', 'stopping', 'paused') then
    update app.sequence_enrollments as enrollment
    set status = 'replied',
        completed_at = p_occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = p_sequence_enrollment_id;
  end if;

  return query select queued_count, held_count;
end
$function$;

revoke all on function private.apply_reply_stop_cascade(uuid,timestamptz,uuid)
from public,anon,authenticated,provena_web,provena_worker;

-- Each fragment must match exactly once, so the rest of record_reply, including
-- its insert into app.replies, is carried over byte for byte.
do $extract$
declare
  definition text;
  change record;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)'::pg_catalog.regprocedure);
  for change in select * from (values
    ($old$  descendant_row record;
  scoped_provider_campaign uuid;
  next_generation bigint;
  new_transition_id uuid;
$old$, ''),
    ($old$  -- ---------------------------------------------------------------------
  -- The stop half.
  --
  -- A reply ends this enrollment and puts the Person's other live work at this
  -- Company on hold. It is expressed entirely as control INTENT: rows in
  -- `app.enrollment_control_transitions`, appended and never dispatched here.
  -- M11's §1.5 ordering is why — a cascade must never acquire another
  -- campaign's lock while holding Person, so the descendant work is appended
  -- for the control worker to pick up rather than performed inline. Each
  -- transition receives its registered IDs-only event in this transaction;
  -- recovery also needs that row's correlation identity when it reconstructs
  -- work before the generic dispatcher reaches the event.
  -- ---------------------------------------------------------------------

  update app.sequence_step_executions as execution
  set status = 'cancelled'
  where execution.sequence_enrollment_id = p_sequence_enrollment_id
    and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

  update app.campaign_memberships as member
  set status = 'completed'
  where member.id = enrollment_row.campaign_membership_id;

  -- `campaign_id` and `role_id` are the membership's, because an enrollment
  -- carries neither and a control transition's composite scope key needs both.
  for descendant_row in
    select enrollment.id, enrollment.channel, enrollment.sending_inbox_id,
      enrollment.company_id, enrollment.person_id, enrollment.contact_method_id,
      enrollment.campaign_membership_id, member.campaign_id, member.role_id,
      role.company_id as scope_company_id
    from app.sequence_enrollments as enrollment
    inner join app.campaign_memberships as member
      on member.id = enrollment.campaign_membership_id
    inner join app.roles as role on role.id = member.role_id
    where enrollment.person_id = enrollment_row.person_id
      and role.company_id = source_scope.company_id
      and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    order by enrollment.id
  loop
    -- LinkedIn takes the hold and gets no transition. A control transition must
    -- name the provider campaign it acts in, and there is no LinkedIn provider
    -- campaign to name; writing one anyway would claim a stop was queued against
    -- a provider nothing has ever contacted. It is not counted as queued either,
    -- because a count that includes work nobody will do is the figure an
    -- operator would use to conclude the stop is in hand.
    new_transition_id := null;
    scoped_provider_campaign := null;

    if descendant_row.channel = 'email' then
      -- Resolved per enrollment, and against the enrollment's own mailbox, so a
      -- Role with several provider campaigns cannot have one enrollment's stop
      -- scoped to another's. A retired campaign still resolves: it is the right
      -- scope for a control about work it once held.
      select provider_campaign.id into scoped_provider_campaign
      from app.provider_campaigns as provider_campaign
      where provider_campaign.campaign_id = descendant_row.campaign_id
        and provider_campaign.sending_inbox_id = descendant_row.sending_inbox_id
      order by (provider_campaign.retired_at is null) desc,
        provider_campaign.retired_at desc,
        provider_campaign.id
      limit 1;

      if scoped_provider_campaign is null then
        perform private.raise_operator_task(
          'sending_attention',
          'enrollment_stop_unscopable:' || descendant_row.id::text,
          'sequence_enrollment', descendant_row.id,
          'provider_campaign_missing');
        if descendant_row.id <> p_sequence_enrollment_id then
          held_count := held_count + 1;
        end if;
      else
        select coalesce(pg_catalog.max(transition.control_generation), 0) + 1
        into next_generation
        from app.enrollment_control_transitions as transition
        where transition.sequence_enrollment_id = descendant_row.id;

        insert into app.enrollment_control_transitions (
          sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
          company_id, campaign_membership_id, person_id, contact_method_id,
          kind, cause, control_generation, desired_target, request_hash,
          actor_kind, actor_provider_connection_id)
        values (
          descendant_row.id, scoped_provider_campaign, descendant_row.campaign_id,
          descendant_row.role_id, descendant_row.scope_company_id,
          descendant_row.campaign_membership_id, descendant_row.person_id,
          descendant_row.contact_method_id, 'stop',
          case when descendant_row.id = p_sequence_enrollment_id
            then 'reply' else 'replied_on_other_role' end,
          next_generation, 'stopped',
          pg_catalog.encode(
            extensions.digest(
              descendant_row.id::text || ':' || next_generation::text
                || ':stop:reply',
              'sha256'),
            'hex'),
          'provider'::app.actor_kind, enrollment_row.provider_connection_id)
        on conflict do nothing
        returning app.enrollment_control_transitions.id into new_transition_id;

        if new_transition_id is not null then
          perform private.append_enrollment_control_event(
            new_transition_id, p_correlation_id);
          queued_count := queued_count + 1;
        else
          select transition.id into new_transition_id
          from app.enrollment_control_transitions as transition
          where transition.sequence_enrollment_id = descendant_row.id
            and transition.state in (
              'pending', 'running', 'ambiguous')
          order by transition.control_generation desc
          limit 1;

          if new_transition_id is not null then
            perform private.append_enrollment_control_event(
              new_transition_id, p_correlation_id);
          end if;
        end if;
      end if;
    elsif descendant_row.id <> p_sequence_enrollment_id then
      held_count := held_count + 1;
    end if;

    -- The hold is the durable cross-enrollment fact for every other live row,
    -- including LinkedIn and email rows whose provider stop cannot be scoped.
    -- It is written even when an equivalent control already exists.
    if descendant_row.id <> p_sequence_enrollment_id then
      insert into app.enrollment_holds (
        sequence_enrollment_id, company_id, campaign_membership_id, cause,
        source_transition_id, applied_by_actor_kind,
        applied_by_provider_connection_id)
      values (
        descendant_row.id, descendant_row.scope_company_id,
        descendant_row.campaign_membership_id, 'replied_on_other_role',
        new_transition_id, 'provider'::app.actor_kind,
        enrollment_row.provider_connection_id)
      on conflict do nothing;
    end if;

    if descendant_row.id <> p_sequence_enrollment_id then
      update app.sequence_step_executions as execution
      set status = 'cancelled'
      where execution.sequence_enrollment_id = descendant_row.id
        and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

      update app.sequence_enrollments as enrollment
      set status = 'stopping',
          updated_at = pg_catalog.transaction_timestamp()
      where enrollment.id = descendant_row.id;
    end if;
  end loop;

  -- Moved AFTER the loop, deliberately. The loop reads the live statuses, so
  -- moving this enrollment to `replied` first would remove it from its own
  -- cascade and leave the `reply` cause unreachable in production while every
  -- test that supplied it still passed.
  --
  -- `stop_reason` is left null. Its closed set is `manual`, `role_archived`,
  -- `suppressed` and `reassigned`; a reply is none of those, and widening M10's
  -- vocabulary from here to make the column look filled would change a contract
  -- this migration does not own. The disposition is `replied`, which says it.
  if enrollment_row.status in ('pending', 'active', 'stopping', 'paused') then
    update app.sequence_enrollments as enrollment
    set status = 'replied',
        completed_at = p_occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = p_sequence_enrollment_id;
  end if;$old$,
     $new$  -- The stop half, under the lock order taken above. The helper also serves a
  -- reply linked by hand, which is why it is not written inline here.
  select stop_cascade.queued_control_count,
    stop_cascade.held_without_control_count
  into queued_count, held_count
  from private.apply_reply_stop_cascade(
    p_sequence_enrollment_id, p_occurred_at, p_correlation_id) as stop_cascade;$new$)
  ) as changes(old_fragment, new_fragment)
  loop
    if (pg_catalog.length(definition)
        - pg_catalog.length(pg_catalog.replace(definition, change.old_fragment, '')))
      / pg_catalog.length(change.old_fragment) <> 1 then
      raise exception 'record_reply stop cascade fragment is not unique';
    end if;
    definition := pg_catalog.replace(definition, change.old_fragment, change.new_fragment);
  end loop;
  execute definition;
end
$extract$;

reset search_path;
reset role;
commit;
