begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- M7 owns the durable bounce receipt, the worker-only contact invalidation
-- command, the full enrichment member facet, the composed Members ordering
-- refinement and the Settings vendor figures. Sending owns delivery evidence
-- and calls the invalidation use case; it never repeats this SQL.

create table app.contact_bounce_applications (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  delivery_event_id uuid not null references app.message_delivery_events(id) on delete restrict,
  campaign_membership_id uuid not null,
  publication_batch_id uuid not null references app.campaign_publication_batches(id) on delete restrict,
  contact_method_id uuid not null,
  person_id uuid not null references app.people(id) on delete restrict,
  outcome text not null,
  observed_at timestamptz not null,
  invalidated_at timestamptz not null,
  applied_at timestamptz not null default pg_catalog.transaction_timestamp(),
  blocked_other_eligible_count integer not null default 0,
  untouched_enrolled_count integer not null default 0,
  correlation_id uuid not null,
  constraint contact_bounce_applications_evidence_key
    unique(delivery_event_id, campaign_membership_id, contact_method_id),
  -- The M4 scope key is the only membership key carrying its Person, so the
  -- receipt records the batch it belonged to rather than trusting the caller.
  constraint contact_bounce_applications_membership_fkey
    foreign key(campaign_membership_id, publication_batch_id, person_id)
    references app.campaign_memberships(id, publication_batch_id, person_id) on delete restrict,
  constraint contact_bounce_applications_contact_fkey
    foreign key(contact_method_id, person_id)
    references app.contact_methods(id, person_id) on delete restrict,
  constraint contact_bounce_applications_outcome_check check((
    outcome in ('invalidated', 'already_terminal', 'selection_mismatch', 'status_conflict')) is true),
  constraint contact_bounce_applications_counts_check check((
    blocked_other_eligible_count >= 0 and untouched_enrolled_count >= 0) is true)
);
create index contact_bounce_applications_contact_idx
  on app.contact_bounce_applications(contact_method_id, applied_at, id);
create index contact_bounce_applications_membership_idx
  on app.contact_bounce_applications(campaign_membership_id, applied_at, id);

create function private.protect_contact_bounce_application()
returns trigger language plpgsql set search_path = '' as $function$
begin
  raise exception using errcode = '55000', message = 'Bounce application receipts are immutable.';
end
$function$;
create trigger contact_bounce_applications_immutable
before update or delete on app.contact_bounce_applications
for each row execute function private.protect_contact_bounce_application();

comment on table app.contact_bounce_applications is
  'Replay receipt for one persisted hard-bounce observation applied to one named membership. Immutable evidence: the global contact fact, its first invalidation time and the independently applied member projection. Never a suppression decision, an alternative address or a provider record.';
comment on column app.contact_bounce_applications.invalidated_at is
  'First stored contact invalidation time. A later-arriving older observation records its own observed_at but never rewinds this.';
comment on column app.contact_bounce_applications.untouched_enrolled_count is
  'Other enrolled memberships that kept this contact. Evidence that the projection is per membership, not a cascade.';

alter table app.contact_bounce_applications enable row level security;
revoke all privileges on table app.contact_bounce_applications
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.contact_bounce_applications to provena_backup;
create policy contact_bounce_applications_backup_select on app.contact_bounce_applications
as permissive for select to provena_backup using (true);

-- The receipt document is produced once and replayed verbatim, so a replay can
-- never disagree with the original outcome or counts.
create function private.contact_bounce_receipt(p_receipt app.contact_bounce_applications, p_replayed boolean)
returns jsonb language sql immutable set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'outcome', p_receipt.outcome,
    'replayed', p_replayed,
    'applicationId', p_receipt.id,
    'contactMethodId', p_receipt.contact_method_id,
    'campaignMembershipId', p_receipt.campaign_membership_id,
    'deliveryEventId', p_receipt.delivery_event_id,
    'observedAt', private.enrichment_timestamp(p_receipt.observed_at),
    'invalidatedAt', private.enrichment_timestamp(p_receipt.invalidated_at),
    'appliedAt', private.enrichment_timestamp(p_receipt.applied_at),
    'blockedOtherEligibleCount', p_receipt.blocked_other_eligible_count,
    'untouchedEnrolledCount', p_receipt.untouched_enrolled_count);
$function$;

-- This key states that an email enrollment's address IS its membership's current
-- selection. That is a temporal co-currency rule expressed as a foreign key, and a
-- foreign key cannot say "until the member stops being emailable". Publish M1's
-- `campaign_memberships_bounced_selection_check` requires a bounced membership to
-- clear its selection, so the two cannot both hold the moment a bounce reaches an
-- enrolled member, which is CE-07's core case. The key is dropped rather than
-- worked around; these are the alternatives it was weighed against:
--
--   * Null the enrollment's contact_method_id in the same transaction. It would
--     satisfy the key, but it destroys the only record of which address a sequence
--     actually used, and sequence_enrollments_contact_method_check forbids a null
--     address on the email channel anyway.
--   * A referential action. Every action that keeps the key satisfied nulls that
--     same column, so all of them fail the channel check. There is no delete to
--     act on either: the membership row survives and only its selection changes.
--   * A narrower declarative constraint. PostgreSQL has no conditional foreign
--     key and a CHECK cannot read another table. A trigger could assert equality
--     while the member is emailable, but it would enforce it more weakly than a
--     key and its implicit locks would sit outside the shared lock order.
--   * Keep the selection and relax M1's check. That would let a bounced address
--     stay selected, which is the safety rule itself. Strictly worse.
--
-- Nothing is left unprotected. Address existence and Person ownership stay with
-- sequence_enrollments_contact_method_id_fkey; membership, version, candidacy and
-- Person coherence stay with sequence_enrollments_campaign_membership_id_fkey; the
-- membership's own selection stays with
-- campaign_memberships_selected_contact_method_id_fkey. Only co-currency lapses,
-- exactly when the member stops being emailable, and the address the sequence used
-- stays recorded on the enrollment. M4 already clears a selection this way for
-- suppression, so the clearing itself is established.
-- campaign_memberships_id_selected_contact_key was this key's only consumer; it is
-- left in place for Sending's reassignment work rather than dropped here.
-- What becomes a code responsibility: nothing now stops a future writer from
-- re-pointing a live enrollment's member at another address without stopping the
-- enrollment. Sending 10 owns reassignment and must stop or re-point the
-- enrollment in the same transaction.
alter table app.sequence_enrollments drop constraint sequence_enrollments_membership_contact_fkey;

create function private.invalidate_contact_method_for_bounce(
  p_contact_method_id uuid, p_campaign_membership_id uuid, p_observed_at timestamptz,
  p_delivery_event_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  person_id_value uuid;
  contact app.contact_methods%rowtype;
  membership app.campaign_memberships%rowtype;
  receipt app.contact_bounce_applications%rowtype;
  now_value timestamptz := pg_catalog.clock_timestamp();
  outcome_value text;
  invalidated_value timestamptz;
  blocked_count integer := 0;
  untouched_count integer := 0;
begin
  if p_contact_method_id is null or p_campaign_membership_id is null or p_observed_at is null
    or p_delivery_event_id is null or p_correlation_id is null
  then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  -- Persisted Sending evidence, not the caller's claim, establishes the bounce.
  -- A soft, unmatched or differently addressed delivery event proves nothing.
  select member.person_id into person_id_value
  from app.message_delivery_events as delivery
  join app.messages as message on message.id = delivery.message_id
  join app.sequence_step_executions as execution on execution.message_id = message.id
  join app.sequence_enrollments as enrollment on enrollment.id = execution.sequence_enrollment_id
  join app.campaign_memberships as member on member.id = enrollment.campaign_membership_id
  join app.contact_methods as contact_row on contact_row.id = enrollment.contact_method_id
  where delivery.id = p_delivery_event_id and delivery.status = 'bounced'
    and delivery.failure_code = 'hard_bounce' and delivery.occurred_at = p_observed_at
    and message.direction = 'outbound' and message.channel = 'email'
    and message.provider_connection_id = delivery.provider_connection_id
    and message.candidacy_id = member.candidacy_id and message.person_id = member.person_id
    and enrollment.channel = 'email'
    and enrollment.contact_method_id = p_contact_method_id
    and member.id = p_campaign_membership_id
    and contact_row.person_id = member.person_id
  limit 1;
  if person_id_value is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  perform 1 from app.people as person where person.id = person_id_value for no key update;
  select * into contact from app.contact_methods as contact_row
    where contact_row.id = p_contact_method_id and contact_row.person_id = person_id_value for update;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  -- Read replay under the contact lock so concurrent identical observations
  -- serialize instead of racing the unique evidence key.
  select * into receipt from app.contact_bounce_applications as application
    where application.delivery_event_id = p_delivery_event_id
      and application.campaign_membership_id = p_campaign_membership_id
      and application.contact_method_id = p_contact_method_id;
  if found then
    return private.contact_bounce_receipt(receipt, true);
  end if;
  perform 1 from app.campaign_memberships as member
    where member.person_id = person_id_value
      and (member.id = p_campaign_membership_id or member.selected_contact_method_id = p_contact_method_id)
    order by member.id for no key update;

  select * into membership from app.campaign_memberships as member where member.id = p_campaign_membership_id;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  if contact.invalidated_at is null then
    invalidated_value := p_observed_at;
    update app.contact_methods as contact_row
      set verification_status = 'invalid'::app.contact_verification,
        invalidated_at = p_observed_at, invalid_reason = 'hard_bounce',
        last_seen_at = greatest(contact_row.last_seen_at, p_observed_at)
      where contact_row.id = p_contact_method_id;
  else
    invalidated_value := contact.invalidated_at;
  end if;

  if membership.status in ('completed'::app.campaign_member_status, 'blocked'::app.campaign_member_status) then
    outcome_value := 'already_terminal';
  elsif membership.selected_contact_method_id is distinct from p_contact_method_id then
    outcome_value := 'selection_mismatch';
  elsif membership.status in ('email_eligible'::app.campaign_member_status, 'enrolled'::app.campaign_member_status) then
    outcome_value := 'invalidated';
  else
    outcome_value := 'status_conflict';
  end if;
  if outcome_value = 'invalidated' then
    update app.campaign_memberships as member
      set status = 'blocked'::app.campaign_member_status, blocked_reason = 'email_bounced',
        selected_contact_method_id = null
      where member.id = p_campaign_membership_id;
  end if;

  -- The global fact always blocks every other still-selectable eligible member,
  -- across Companies; enrolled selections stay for their own observation.
  with blocked as (
    update app.campaign_memberships as member
      set status = 'blocked'::app.campaign_member_status, blocked_reason = 'email_bounced',
        selected_contact_method_id = null
      where member.person_id = person_id_value and member.id <> p_campaign_membership_id
        and member.selected_contact_method_id = p_contact_method_id
        and member.status = 'email_eligible'::app.campaign_member_status
      returning member.id)
  select pg_catalog.count(*)::integer into blocked_count from blocked;
  select pg_catalog.count(*)::integer into untouched_count from app.campaign_memberships as member
    where member.person_id = person_id_value and member.id <> p_campaign_membership_id
      and member.selected_contact_method_id = p_contact_method_id
      and member.status = 'enrolled'::app.campaign_member_status;

  insert into app.contact_bounce_applications(delivery_event_id, campaign_membership_id,
    publication_batch_id, contact_method_id, person_id, outcome, observed_at, invalidated_at,
    applied_at, blocked_other_eligible_count, untouched_enrolled_count, correlation_id)
  values(p_delivery_event_id, p_campaign_membership_id, membership.publication_batch_id,
    p_contact_method_id, person_id_value, outcome_value, p_observed_at, invalidated_value,
    now_value, blocked_count, untouched_count, p_correlation_id)
  returning * into receipt;
  insert into app.audit_events(action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
  values('enrichment.contact_invalidated', 'contact_method', p_contact_method_id, 'system', p_correlation_id,
    pg_catalog.jsonb_build_object('applicationId', receipt.id, 'campaignMembershipId', p_campaign_membership_id,
      'deliveryEventId', p_delivery_event_id, 'outcome', outcome_value,
      'blockedOtherEligibleCount', blocked_count, 'untouchedEnrolledCount', untouched_count), now_value);
  return private.contact_bounce_receipt(receipt, false);
end
$function$;

comment on function private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid) is
  'Worker-only hard-bounce application. Proves persisted delivery/message/enrollment/contact/member association, then under Person, contact and sorted membership locks invalidates the contact once, applies the named observation, blocks other eligible selections and appends one receipt and redacted audit. Exact replay repeats the original outcome without a second audit. No suppression, alternative selection, attempt or provider write.';

-- Read-only enrichment facts for the protected Members page. Publish owns the
-- transaction, savepoints and page identity; this reader repeats every scope
-- check and derives whole-campaign operands from the complete population.
create function private.enrichment_member_facet_document(
  p_campaign_id uuid, p_company_id uuid, p_role_id uuid, p_page_membership_ids uuid[],
  p_observed_at timestamptz, p_policy app.enrichment_policy)
returns jsonb language sql stable security definer set search_path = '' as $function$
  with membership_fact as (
    select member.id as membership_id, member.publication_batch_id as batch_id,
      member.status as base_status,
      work.id as work_item_id, work.state as work_state, work.reason_code as work_reason,
      work.current_attempt_id, work.generation as work_generation,
      work.request_outbox_id as work_request_outbox_id, work.next_eligible_at,
      work.lease_expires_at, work.updated_at as work_updated_at,
      current_attempt.status as current_attempt_status,
      current_attempt.error_code as current_attempt_error,
      case
        when member.status = 'blocked'::app.campaign_member_status then 'excluded'
        when coalesce(member.selected_contact_method_id, work.resolved_contact_method_id,
          history.contact_method_id, enrollment.contact_method_id) is not null then 'verified'
        when member.status in ('enrolled'::app.campaign_member_status,
          'completed'::app.campaign_member_status) then 'missing_history'
        else 'other'
      end as figure_class
    from app.campaign_memberships as member
    join app.campaign_publication_batches as batch on batch.id = member.publication_batch_id
    left join app.enrichment_work_items as work
      on work.campaign_membership_id = member.id and work.generation = batch.enrichment_generation
    left join app.enrichment_attempts as current_attempt on current_attempt.id = work.current_attempt_id
    left join lateral (
      select attempt.contact_method_id from app.enrichment_attempts as attempt
      where attempt.campaign_membership_id = member.id and attempt.contact_method_id is not null
      order by attempt.completed_at desc, attempt.id desc limit 1) as history on true
    left join lateral (
      select enrollment.contact_method_id from app.sequence_enrollments as enrollment
      where enrollment.campaign_membership_id = member.id and enrollment.contact_method_id is not null
      order by enrollment.created_at desc, enrollment.id desc limit 1) as enrollment on true
    where member.campaign_id = p_campaign_id
  ),
  -- One membership-level failure predicate, shared with the Members ordering.
  membership_bucket as (
    select fact.*,
      (fact.base_status = 'pending_enrichment'::app.campaign_member_status
        and (fact.work_state in ('failed', 'held')
          or (fact.work_state = 'waiting' and fact.current_attempt_status = 'failed'::app.work_status)))
        as failed_bucket,
      (fact.work_state in ('failed', 'held')) as retryable
    from membership_fact as fact
  ),
  batch_count as (
    select bucket.batch_id,
      pg_catalog.count(*)::integer as member_count,
      pg_catalog.count(*) filter (where bucket.base_status = 'pending_enrichment'::app.campaign_member_status)::integer as pending_count,
      pg_catalog.count(*) filter (where bucket.failed_bucket)::integer as failed_count,
      pg_catalog.count(*) filter (where bucket.base_status = 'pending_enrichment'::app.campaign_member_status and bucket.retryable)::integer as retryable_count,
      pg_catalog.count(*) filter (where bucket.figure_class = 'excluded')::integer as excluded_count,
      pg_catalog.count(*) filter (where bucket.figure_class = 'verified')::integer as verified_count,
      pg_catalog.count(*) filter (where bucket.figure_class = 'missing_history')::integer as missing_history_count
    from membership_bucket as bucket group by bucket.batch_id
  ),
  batch_fact as (
    select batch.id as batch_id, batch.enrichment_generation as generation,
      batch.enrichment_request_outbox_id as request_outbox_id,
      -- Generation zero begins at confirmation; M4 backfilled exactly this value
      -- and registration only replaces it lazily, so it is a fact, not a guess.
      coalesce(batch.enrichment_generation_started_at, batch.confirmed_at) as generation_started_at,
      batch.enrichment_registered_at as registered_at,
      batch.enrichment_parent_claimed_at as parent_claimed_at,
      batch.enrichment_halt_code as halt_code, batch.enrichment_halted_at as halted_at,
      counted.member_count, counted.pending_count, counted.failed_count, counted.retryable_count,
      counted.excluded_count, counted.verified_count, counted.missing_history_count,
      active.attempt_count as active_attempt_count,
      scope.active as scope_active, due.next_allowed
    from batch_count as counted
    join app.campaign_publication_batches as batch on batch.id = counted.batch_id
    left join lateral (
      select pg_catalog.count(*)::integer as attempt_count
      from app.enrichment_attempts as attempt
      join app.enrichment_work_items as work on work.id = attempt.work_item_id
      where work.publication_batch_id = batch.id and work.generation = batch.enrichment_generation
        and attempt.status in ('pending'::app.work_status, 'processing'::app.work_status)) as active on true
    left join lateral (
      select true as active from app.campaigns as campaign
      join app.roles as role on role.id = campaign.role_id
      join app.companies as company on company.id = role.company_id
      where campaign.id = batch.campaign_id and campaign.status <> 'archived'::app.campaign_status
        and role.status <> 'archived'::app.role_status
        and company.status = 'active'::app.company_status) as scope on true
    left join lateral (
      select pg_catalog.max(budget.at) as next_allowed from (
        select pg_catalog.min(attempt.call_admitted_at)
          + pg_catalog.make_interval(hours => p_policy.retry_budget_hours) as at
        from app.enrichment_attempts as attempt
        join app.campaign_memberships as member on member.id = attempt.campaign_membership_id
        where member.publication_batch_id = batch.id
          and member.status = 'pending_enrichment'::app.campaign_member_status
          and attempt.call_admitted_at
            > p_observed_at - pg_catalog.make_interval(hours => p_policy.retry_budget_hours)
        group by member.id
        having pg_catalog.count(*) >= p_policy.retry_budget_attempts) as budget) as due on true
  ),
  batch_retry as (
    select fact.*,
      case
        when fact.request_outbox_id is null or fact.registered_at is null then 'recovering'
        when fact.scope_active is null then 'not_found'
        when fact.pending_count = 0 then 'nothing_to_retry'
        when fact.pending_count <> fact.retryable_count or fact.active_attempt_count > 0 then 'batch_in_progress'
        when fact.generation >= 9007199254740991 then 'recovering'
        when fact.next_allowed > p_observed_at then 'retry_budget'
        else null
      end as retry_reason
    from batch_fact as fact
  ),
  detail_fact as (
    select requested.membership_id, bucket.batch_id, bucket.work_item_id, bucket.work_state,
      bucket.work_reason, bucket.current_attempt_id, bucket.work_generation,
      bucket.work_request_outbox_id, bucket.next_eligible_at, bucket.lease_expires_at,
      bucket.work_updated_at, bucket.current_attempt_error, bucket.failed_bucket,
      history.attempt_count, history.current_generation_attempt_count, history.latest
    from pg_catalog.unnest(p_page_membership_ids) as requested(membership_id)
    join membership_bucket as bucket on bucket.membership_id = requested.membership_id
    join batch_retry as retry on retry.batch_id = bucket.batch_id
    left join lateral (
      select pg_catalog.count(*)::integer as attempt_count,
        pg_catalog.count(*) filter (where attempt.work_generation = retry.generation)::integer
          as current_generation_attempt_count,
        (pg_catalog.array_agg(pg_catalog.jsonb_build_object(
          'attemptId', attempt.id, 'membershipId', attempt.campaign_membership_id,
          'workItemId', attempt.work_item_id, 'generation', attempt.work_generation,
          'attemptNumber', attempt.attempt_number, 'status', attempt.status,
          'outcome', attempt.outcome, 'errorCode', attempt.error_code,
          'identityMatch', attempt.identity_match,
          'requestedAt', private.enrichment_timestamp(attempt.requested_at),
          'completedAt', private.enrichment_timestamp(attempt.completed_at))
          order by attempt.work_generation desc, attempt.attempt_number desc, attempt.id desc))[1] as latest
      from app.enrichment_attempts as attempt
      where attempt.campaign_membership_id = bucket.membership_id
        and attempt.work_item_id is not null) as history on true
  )
  select pg_catalog.jsonb_build_object('kind', 'available', 'value', pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'companyId', p_company_id, 'roleId', p_role_id, 'campaignId', p_campaign_id,
    'observedAt', private.enrichment_timestamp(p_observed_at),
    'pendingSlowAfterMinutes', p_policy.pending_slow_after_minutes,
    'members', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'membershipId', bucket.membership_id, 'batchId', bucket.batch_id,
      'baseStatus', bucket.base_status,
      'summary', case when bucket.base_status = 'pending_enrichment'::app.campaign_member_status
        then pg_catalog.jsonb_build_object('baseStatus', 'pending_enrichment',
          'bucket', case when bucket.failed_bucket then 'failed' else 'still_finding' end)
        else null::jsonb end)
      order by bucket.membership_id) from membership_bucket as bucket), '[]'::jsonb),
    'batches', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'batchId', retry.batch_id, 'generation', retry.generation,
      'requestOutboxId', retry.request_outbox_id,
      'generationStartedAt', private.enrichment_timestamp(retry.generation_started_at),
      'registeredAt', private.enrichment_timestamp(retry.registered_at),
      'parentClaimedAt', private.enrichment_timestamp(retry.parent_claimed_at),
      'halt', case when retry.halt_code is null then null::jsonb else pg_catalog.jsonb_build_object(
        'reasonCode', retry.halt_code, 'haltedAt', private.enrichment_timestamp(retry.halted_at)) end,
      'memberCount', retry.member_count, 'pendingCount', retry.pending_count,
      'failedCount', retry.failed_count, 'stillFindingCount', retry.pending_count - retry.failed_count,
      'retryableMemberCount', retry.retryable_count, 'activeAttemptCount', retry.active_attempt_count,
      'retryEligibility', pg_catalog.jsonb_build_object(
        'kind', case when retry.retry_reason is null then 'allowed'
          when retry.retry_reason = 'retry_budget' then 'after' else 'unavailable' end,
        'expectedGeneration', retry.generation, 'reasonCode', retry.retry_reason,
        'retryAfter', case when retry.retry_reason = 'retry_budget'
          then private.enrichment_timestamp(retry.next_allowed) else null::text end),
      'productFigure', pg_catalog.jsonb_build_object('schemaVersion', 1,
        'scope', pg_catalog.jsonb_build_object('kind', 'batch', 'campaignId', p_campaign_id,
          'batchId', retry.batch_id),
        'publishedCount', retry.member_count, 'excludedCount', retry.excluded_count,
        'verifiedCount', retry.verified_count, 'missingHistoryCount', retry.missing_history_count))
      order by retry.batch_id) from batch_retry as retry), '[]'::jsonb),
    'details', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'membershipId', detail.membership_id,
      'currentWork', case when detail.work_item_id is null then null::jsonb else pg_catalog.jsonb_build_object(
        'workItemId', detail.work_item_id, 'membershipId', detail.membership_id,
        'generation', detail.work_generation, 'requestOutboxId', detail.work_request_outbox_id,
        'state', detail.work_state, 'reasonCode', detail.work_reason,
        'currentAttemptId', detail.current_attempt_id,
        'nextEligibleAt', private.enrichment_timestamp(detail.next_eligible_at),
        'leaseExpiresAt', private.enrichment_timestamp(detail.lease_expires_at),
        'updatedAt', private.enrichment_timestamp(detail.work_updated_at)) end,
      'attemptCount', coalesce(detail.attempt_count, 0),
      'currentGenerationAttemptCount', coalesce(detail.current_generation_attempt_count, 0),
      'latestAttempt', detail.latest,
      'failure', case
        when not detail.failed_bucket then pg_catalog.jsonb_build_object('kind', 'none')
        when detail.work_state in ('failed', 'held')
          then pg_catalog.jsonb_build_object('kind', 'work', 'reasonCode', detail.work_reason)
        else pg_catalog.jsonb_build_object('kind', 'attempt', 'attemptId', detail.current_attempt_id,
          'reasonCode', detail.current_attempt_error) end)
      order by detail.membership_id) from detail_fact as detail), '[]'::jsonb),
    'summary', pg_catalog.jsonb_build_object(
      'failedCount', (select coalesce(pg_catalog.sum(retry.failed_count), 0)::integer from batch_retry as retry),
      'stillFindingCount', (select coalesce(pg_catalog.sum(retry.pending_count - retry.failed_count), 0)::integer
        from batch_retry as retry),
      'productFigure', pg_catalog.jsonb_build_object('schemaVersion', 1,
        'scope', pg_catalog.jsonb_build_object('kind', 'campaign', 'campaignId', p_campaign_id),
        'publishedCount', (select coalesce(pg_catalog.sum(retry.member_count), 0)::integer from batch_retry as retry),
        'excludedCount', (select coalesce(pg_catalog.sum(retry.excluded_count), 0)::integer from batch_retry as retry),
        'verifiedCount', (select coalesce(pg_catalog.sum(retry.verified_count), 0)::integer from batch_retry as retry),
        'missingHistoryCount', (select coalesce(pg_catalog.sum(retry.missing_history_count), 0)::integer
          from batch_retry as retry)))));
$function$;

create function private.load_enrichment_member_facets(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_campaign_id uuid, p_page_membership_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  company_id_value uuid;
  role_id_value uuid;
  policy app.enrichment_policy%rowtype;
  page uuid[];
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status)
  then
    return pg_catalog.jsonb_build_object('kind', 'unavailable');
  end if;
  page := coalesce(p_page_membership_ids, '{}'::uuid[]);
  if p_campaign_id is null or pg_catalog.cardinality(page) > 100
    or pg_catalog.array_ndims(page) > 1
    or exists(select 1 from pg_catalog.unnest(page) as entry(id) where entry.id is null)
    or (select pg_catalog.count(distinct entry.id) from pg_catalog.unnest(page) as entry(id))
      <> pg_catalog.cardinality(page)
  then
    return pg_catalog.jsonb_build_object('kind', 'unavailable');
  end if;
  select campaign.company_id, campaign.role_id into company_id_value, role_id_value
    from app.campaigns as campaign where campaign.id = p_campaign_id;
  if not found then
    return pg_catalog.jsonb_build_object('kind', 'unavailable');
  end if;
  select * into policy from app.enrichment_policy where singleton;
  if not found then
    return pg_catalog.jsonb_build_object('kind', 'unavailable');
  end if;
  return private.enrichment_member_facet_document(p_campaign_id, company_id_value, role_id_value,
    page, pg_catalog.transaction_timestamp(), policy);
end
$function$;

comment on function private.load_enrichment_member_facets(uuid,uuid,uuid,uuid[]) is
  'Active-Member enrichment facet for one protected Members page. Whole-campaign member, batch and figure operands come from the complete population; rich details are bounded to the exact supplied page IDs, whose campaign association is rechecked here. An out-of-range empty page still carries full totals.';

-- M7 replaces the composed reader only to rank the exact current-generation
-- membership failure ahead of ordinary pending work. Every M2 guard and M6
-- export fact, count and tie-break is preserved.
create or replace function private.load_campaign_members(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_offset integer, p_limit integer
)
returns table(outcome text, row_json jsonb, summary_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  company_id_value uuid;
  archived boolean;
  campaign_id_value uuid;
  campaign_status_value app.campaign_status;
  total integer;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb; return;
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'invalid publication page';
  end if;
  select role.company_id, role.status = 'archived'::app.role_status into company_id_value, archived
    from app.roles as role join app.companies as company on company.id = role.company_id where role.id = p_role_id;
  if not found then return query select 'role_not_found'::text, null::jsonb, null::jsonb; return; end if;
  select campaign.id, campaign.status into campaign_id_value, campaign_status_value
    from app.campaigns as campaign where campaign.role_id = p_role_id;
  select pg_catalog.count(*)::integer into total from app.campaign_memberships as membership
    where membership.campaign_id = campaign_id_value;
  return query select 'loaded'::text, null::jsonb, pg_catalog.jsonb_build_object(
    'companyId', company_id_value, 'roleId', p_role_id, 'campaignId', campaign_id_value,
    'campaignStatus', campaign_status_value, 'roleArchived', archived,
    'statusCounts', private.campaign_member_status_counts(campaign_id_value, null),
    'totalMembers', total, 'offset', p_offset, 'limit', p_limit,
    'pageCount', (total + p_limit - 1) / p_limit,
    -- Internal full-scope operands contain IDs/state only. The adapter joins
    -- sibling refinements here, never derives whole-Role buckets from one page.
    'members', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'membershipId', membership.id, 'status', membership.status, 'blockedReason', membership.blocked_reason)
      order by membership.id) from app.campaign_memberships as membership
      where membership.campaign_id = campaign_id_value), '[]'::jsonb));
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'membershipId', membership.id, 'candidacyId', membership.candidacy_id, 'personId', person.id,
    'fullName', person.full_name, 'currentTitle', person.current_title, 'currentCompanyName', person.current_company_name,
    'status', membership.status, 'blockedReason', membership.blocked_reason,
    'publishedAt', membership.published_at, 'enrichmentCompletedAt', membership.enrichment_completed_at,
    'linkedinOnlyAt', membership.linkedin_only_at, 'batchId', batch.id, 'batchConfirmedAt', batch.confirmed_at,
    'exportedAt', exported.at, 'otherRoleTitle', other_role.title), null::jsonb
    from app.campaign_memberships as membership join app.people as person on person.id = membership.person_id
    join app.campaign_publication_batches as batch on batch.id = membership.publication_batch_id
    left join lateral (
      select role.title from app.campaign_memberships as other_membership
      join app.roles as role on role.id = other_membership.role_id
      where other_membership.person_id = person.id and role.company_id = company_id_value and role.id <> p_role_id
      order by other_membership.published_at desc, other_membership.id desc limit 1
    ) as other_role on true
    left join lateral (
      select pg_catalog.max(export.created_at) as at
      from app.export_rows as row join app.exports as export on export.id=row.export_id and export.campaign_id=row.campaign_id
      join app.file_artifacts as artifact on artifact.id=export.file_artifact_id and artifact.company_id=export.company_id and artifact.role_id=export.role_id
      where row.campaign_membership_id=membership.id and export.role_id=p_role_id and export.company_id=company_id_value
        and export.type='heyreach_candidates' and export.format_version=1 and artifact.bucket='heyreach-exports'
        and artifact.purpose='heyreach_export' and artifact.deleted_at is null
    ) as exported on true
    -- M7 reads the same current-generation predicate the Enrichment facet uses.
    -- A historic failure, pending age or batch halt alone stays ordinary pending.
    left join lateral (
      select (work.state in ('failed', 'held')
        or (work.state = 'waiting' and attempt.status = 'failed'::app.work_status)) as failed
      from app.enrichment_work_items as work
      left join app.enrichment_attempts as attempt on attempt.id = work.current_attempt_id
      where work.campaign_membership_id = membership.id and work.generation = batch.enrichment_generation
    ) as enrichment on true
    where membership.campaign_id = campaign_id_value
    -- M6 composes export facts globally before paging. One aggregate row per
    -- membership preserves counts/cardinality across explicit repeat exports.
    -- M7/M13 retain this reader when adding their own factual refinements.
    order by batch.confirmed_at desc, batch.id desc,
      case membership.status
        when 'blocked' then 0
        when 'pending_enrichment' then 1
        when 'linkedin_only' then 2
        when 'email_eligible' then 3
        when 'enrolled' then 4
        when 'completed' then 5
      end,
      case when membership.status='pending_enrichment' and coalesce(enrichment.failed, false) then 0 else 1 end,
      case when membership.status='linkedin_only' and exported.at is not null then 1 else 0 end,
      pg_catalog.lower(pg_catalog.btrim(person.full_name) collate pg_catalog."unicode") collate pg_catalog."C",
      membership.id
    offset p_offset limit p_limit;
end
$function$;

comment on function private.load_campaign_members(uuid, uuid, uuid, integer, integer) is
  'Active-Member scoped history ordered globally by newest batch, persisted status severity, current-generation enrichment failure, LinkedIn-only export state, case-insensitive name and stable ID before pagination; independent whole-Role summary operands and archived history remain readable.';

-- Settings vendor figures are raw complete ledger operands. Display alone turns
-- them into percentages, and no threshold or vendor action lives here.
create function private.enrichment_vendor_figures()
returns jsonb language sql stable security definer set search_path = '' as $function$
  with attempt_fact as (
    select attempt.id, attempt.status, attempt.outcome, attempt.error_code, attempt.identity_match,
      attempt.completed_at, attempt.provider_credits_used, attempt.contact_method_id,
      (attempt.status = 'succeeded'::app.work_status and attempt.identity_match in ('matched', 'none'))
        as qualifying
    from app.enrichment_attempts as attempt
    where attempt.provider = 'crust' and attempt.work_item_id is not null
  ),
  qualifying_fact as (
    select fact.id, fact.completed_at,
      (fact.outcome = 'verified_personal' and contact.invalidated_at is null) as still_valid
    from attempt_fact as fact
    left join app.contact_methods as contact on contact.id = fact.contact_method_id
    where fact.qualifying
  ),
  counted as (
    select pg_catalog.count(*)::integer as attempt_count,
      pg_catalog.count(*) filter (where fact.qualifying)::integer as qualifying_count,
      pg_catalog.count(*) filter (where fact.qualifying and fact.outcome = 'verified_personal')::integer
        as verified_personal_count,
      pg_catalog.count(*) filter (where fact.status in ('failed'::app.work_status, 'dead_lettered'::app.work_status)
        and fact.error_code is distinct from 'ambiguous')::integer as error_count,
      pg_catalog.count(*) filter (where fact.status in ('failed'::app.work_status, 'dead_lettered'::app.work_status)
        and fact.error_code = 'ambiguous')::integer as ambiguous_count,
      pg_catalog.count(*) filter (where fact.status = 'succeeded'::app.work_status
        and fact.identity_match = 'uncertain')::integer as uncertain_count,
      pg_catalog.count(*) filter (where fact.status in ('pending'::app.work_status, 'processing'::app.work_status))::integer
        as in_progress_count,
      coalesce(pg_catalog.sum(fact.provider_credits_used), 0)::double precision as known_credits,
      pg_catalog.count(*) filter (where fact.provider_credits_used is null)::integer as missing_credit_count
    from attempt_fact as fact
  ),
  no_call as (
    select pg_catalog.count(*) filter (where work.state = 'completed'
      and not exists(select 1 from app.enrichment_attempts as attempt where attempt.work_item_id = work.id))::integer
        as reuse_count,
      pg_catalog.count(*) filter (where work.state in ('failed', 'held')
        and not exists(select 1 from app.enrichment_attempts as attempt where attempt.work_item_id = work.id))::integer
        as no_call_failure_count
    from app.enrichment_work_items as work
  ),
  cohort as (
    select
      (select pg_catalog.count(*) filter (where ordered.still_valid)::integer from (
        select entry.still_valid from qualifying_fact as entry
        order by entry.completed_at, entry.id limit 100) as ordered) as first_verified,
      (select pg_catalog.max(ordered.completed_at) from (
        select entry.completed_at from qualifying_fact as entry
        order by entry.completed_at, entry.id limit 100) as ordered) as first_locked_at,
      (select pg_catalog.count(*) filter (where ordered.still_valid)::integer from (
        select entry.still_valid from qualifying_fact as entry
        order by entry.completed_at desc, entry.id desc limit 100) as ordered) as latest_verified
  )
  select pg_catalog.jsonb_build_object('outcome', 'available', 'operands',
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'counts', pg_catalog.jsonb_build_object(
        'attemptCount', counted.attempt_count, 'qualifyingAttemptCount', counted.qualifying_count,
        'verifiedPersonalAttemptCount', counted.verified_personal_count,
        'errorCount', counted.error_count, 'ambiguousCount', counted.ambiguous_count,
        'uncertainCount', counted.uncertain_count, 'inProgressCount', counted.in_progress_count,
        'reuseCount', no_call.reuse_count, 'noCallFailureCount', no_call.no_call_failure_count),
      'first100', pg_catalog.jsonb_build_object('verifiedCount', cohort.first_verified,
        'lockedAt', case when counted.qualifying_count >= 100
          then private.enrichment_timestamp(cohort.first_locked_at) else null::text end),
      'latest100', pg_catalog.jsonb_build_object('verifiedCount', cohort.latest_verified),
      'credits', pg_catalog.jsonb_build_object('knownCredits', counted.known_credits,
        'missingCreditCount', counted.missing_credit_count)))
  from counted, no_call, cohort;
$function$;

create or replace function private.load_enrichment_connection_summary(p_actor_member_id uuid,p_actor_auth_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; observation jsonb; credits jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return null; end if;
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global';
  observation := connection.config_json->'contactEnrichmentObservationV1';
  credits := case when private.crust_discovery_observation_valid(observation) then
    pg_catalog.jsonb_build_object('outcome','available','remaining',observation->'creditsRemaining') else pg_catalog.jsonb_build_object('outcome','unavailable') end;
  -- Health, the observed balance and the ledger figures are independent reads;
  -- a failing probe must not erase either of the other two.
  return pg_catalog.jsonb_build_object('health',pg_catalog.jsonb_build_object('provider','crust',
    'status',case when connection.id is null then 'pending' when connection.status='revoked' then 'disconnected' else connection.status::text end,
    'lastHealthCheckAt',private.enrichment_timestamp(connection.last_health_check_at),'lastErrorCode',connection.last_error_code),
    'credits',credits,'figures',private.enrichment_vendor_figures());
end
$function$;

revoke all privileges on function private.protect_contact_bounce_application(),
  private.contact_bounce_receipt(app.contact_bounce_applications,boolean),
  private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid),
  private.enrichment_member_facet_document(uuid,uuid,uuid,uuid[],timestamptz,app.enrichment_policy),
  private.load_enrichment_member_facets(uuid,uuid,uuid,uuid[]),
  private.enrichment_vendor_figures()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid) to provena_worker;
grant execute on function private.load_enrichment_member_facets(uuid,uuid,uuid,uuid[]) to provena_web;

-- M7 changes the worker command contract. The web minimum stays at M6; this
-- floor stops an older worker from applying a bounce without a receipt.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260907221500','20260907221500',null);
reset search_path;
reset role;
commit;
