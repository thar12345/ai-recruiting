begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set role provena_migrator;
set search_path='';

-- Before registration or after a generation change, absent work is not a failed attempt.
create or replace function private.enrichment_member_facet_document(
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
        when detail.failed_bucket is not true then pg_catalog.jsonb_build_object('kind', 'none')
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

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923040000','20260923020000',null);
reset search_path;
reset role;
commit;
