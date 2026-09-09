-- A5-09: make Candidate-scoring fan-out, recovery, aggregate retry budget and
-- Run completion durable. This migration records no new business intent and
-- contacts no provider.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(
  revision, minimum_runtime_revision, release_sha
) values ('20260909120000', '20260908022000', null);

-- Operational knobs are migration-owned rather than environment defaults.
-- This singleton is reconstructed by migrations and is intentionally excluded
-- from backups.
create table app.sourcing_batch_runtime_policy (
  singleton boolean primary key default true check(singleton),
  schema_version integer not null default 1 check(schema_version=1),
  parent_page_maximum integer not null default 50
    check(parent_page_maximum=50),
  recovery_run_maximum integer not null default 100
    check(recovery_run_maximum=100),
  recovery_work_maximum integer not null default 100
    check(recovery_work_maximum=100),
  executor_global_maximum integer not null default 4
    check(executor_global_maximum=4),
  executor_role_maximum integer not null default 1
    check(executor_role_maximum=1),
  evaluator_global_maximum integer not null default 4
    check(evaluator_global_maximum=4),
  evaluator_role_maximum integer not null default 2
    check(evaluator_role_maximum=2),
  transport_retry_maximum integer not null default 5
    check(transport_retry_maximum=5),
  claim_lease_seconds integer not null default 90
    check(claim_lease_seconds=90),
  recovery_after_seconds integer not null default 120
    check(recovery_after_seconds between 30 and 3600),
  dispatch_recovery_maximum integer not null default 2
    check(dispatch_recovery_maximum=2),
  created_at timestamptz not null default pg_catalog.transaction_timestamp()
);

insert into app.sourcing_batch_runtime_policy(singleton) values(true);

alter table app.sourcing_run_jobs
  add column authorized_scoring_ceiling_milli_usd bigint,
  add column reserved_scoring_ceiling_milli_usd bigint not null default 0;

update app.sourcing_run_jobs detail_row
set authorized_scoring_ceiling_milli_usd=
  detail_row.scoring_maximum_milli_credits;

alter table app.sourcing_run_jobs
  alter column authorized_scoring_ceiling_milli_usd set not null,
  add constraint sourcing_run_jobs_scoring_budget_check check(
    authorized_scoring_ceiling_milli_usd>=scoring_maximum_milli_credits
      and reserved_scoring_ceiling_milli_usd>=0
      and reserved_scoring_ceiling_milli_usd
        <=authorized_scoring_ceiling_milli_usd
  );

-- A5-05's durable request command predates the aggregate scoring allowance and
-- intentionally does not accept an operator-supplied value for it. Initialize
-- the additive column from the already validated immutable scoring ceiling so
-- old and new callers share the same safe first-generation budget.
create function private.initialize_sourcing_run_scoring_budget()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.authorized_scoring_ceiling_milli_usd is null then
    new.authorized_scoring_ceiling_milli_usd:=
      new.scoring_maximum_milli_credits;
  end if;
  return new;
end
$function$;

create trigger sourcing_run_jobs_initialize_scoring_budget
before insert on app.sourcing_run_jobs
for each row execute function private.initialize_sourcing_run_scoring_budget();

comment on column app.sourcing_run_jobs.scoring_maximum_milli_credits is
  'Initial Candidate-scoring ceiling in integer milli-USD (not provider credits).';
comment on column app.sourcing_run_jobs.authorized_scoring_ceiling_milli_usd is
  'Initial plus exact Member-authorized Candidate-scoring replacement ceiling, integer milli-USD.';
comment on column app.sourcing_run_jobs.reserved_scoring_ceiling_milli_usd is
  'Conservative Candidate-scoring attempt reservations retained over the Run lifetime, integer milli-USD.';

-- Existing successful/failed attempts already consumed their conservative
-- reservation. Backfill from the immutable attempt ledger before admission can
-- start using the aggregate fence.
update app.sourcing_run_jobs detail_row
set reserved_scoring_ceiling_milli_usd=coalesce((
  select pg_catalog.sum(attempt_row.reserved_cost_milli_usd)
  from app.sourcing_evaluation_attempts attempt_row
  join app.sourcing_evaluation_work_items work_row
    on work_row.id=attempt_row.work_item_id
  where work_row.sourcing_run_id=detail_row.sourcing_run_id
),0);

alter table app.sourcing_evaluation_work_items
  add column registered_completion_revision bigint not null default 0,
  add column delivery_ordinal bigint not null default 0,
  add column delivery_correlation_id uuid,
  add column dispatch_acknowledged_at timestamptz,
  add column last_claimed_delivery_ordinal bigint,
  add column last_claimed_at timestamptz,
  add column recovery_count integer not null default 0,
  add column recovery_at timestamptz,
  add column next_eligible_at timestamptz,
  add column cancel_requested_at timestamptz;

update app.sourcing_evaluation_work_items work_row
set registered_completion_revision=run_row.completion_revision,
  recovery_at=case when work_row.status in ('awaiting_prompt','pending')
    then pg_catalog.transaction_timestamp()+interval '2 minutes' end
from app.sourcing_runs run_row
where run_row.id=work_row.sourcing_run_id;

alter table app.sourcing_evaluation_work_items
  add constraint sourcing_evaluation_work_items_delivery_check check(
    registered_completion_revision>0
      and delivery_ordinal between 0 and 9007199254740991
      and (last_claimed_delivery_ordinal is null
        or last_claimed_delivery_ordinal between 0 and delivery_ordinal)
      and recovery_count>=0
      and (dispatch_acknowledged_at is null
        or delivery_correlation_id is not null)
      and (last_claimed_at is null
        or last_claimed_delivery_ordinal is not null)
  );

alter table app.sourcing_evaluation_work_items
  drop constraint sourcing_evaluation_work_items_completion_check,
  add constraint sourcing_evaluation_work_items_completion_check check (
    (status='succeeded' and accepted_evaluation_id is not null
      and failure_code is null and completed_at is not null)
    or (status='failed' and accepted_evaluation_id is null
      and failure_code is not null and completed_at is not null)
    or (status='cancelled' and accepted_evaluation_id is null
      and failure_code='cancelled' and completed_at is not null)
    or (status not in ('succeeded','failed','cancelled')
      and accepted_evaluation_id is null and failure_code is null
      and completed_at is null)
  );

create index sourcing_evaluation_work_items_recovery_idx
  on app.sourcing_evaluation_work_items(recovery_at,id)
  where status in ('awaiting_prompt','pending','processing');

create table app.sourcing_evaluation_call_permits (
  slot_number smallint primary key,
  role_id uuid,
  work_item_id uuid,
  work_generation bigint,
  delivery_ordinal bigint,
  claim_token uuid,
  lease_expires_at timestamptz,
  acquired_at timestamptz,
  constraint sourcing_evaluation_call_permits_slot_check check(
    slot_number between 1 and 4
  ),
  constraint sourcing_evaluation_call_permits_shape_check check(
    (role_id is null and work_item_id is null and work_generation is null
      and delivery_ordinal is null and claim_token is null
      and lease_expires_at is null and acquired_at is null)
    or (role_id is not null and work_item_id is not null
      and work_generation>0
      and delivery_ordinal between 0 and 9007199254740991
      and claim_token is not null and lease_expires_at>acquired_at)
  ),
  constraint sourcing_evaluation_call_permits_role_fkey foreign key(role_id)
    references app.roles(id) on delete restrict,
  constraint sourcing_evaluation_call_permits_work_key unique(work_item_id),
  constraint sourcing_evaluation_call_permits_work_fkey foreign key(work_item_id)
    references app.sourcing_evaluation_work_items(id) on delete restrict
);

insert into app.sourcing_evaluation_call_permits(slot_number)
select slot_number::smallint from pg_catalog.generate_series(1,4) slot_number;

alter table app.sourcing_evaluation_attempts
  add column delivery_ordinal bigint,
  add column delivery_correlation_id uuid,
  add column permit_slot smallint,
  add column claim_recovery_count integer not null default 0,
  add column last_reclaimed_at timestamptz,
  add constraint sourcing_evaluation_attempts_delivery_check check(
    (delivery_ordinal is null and delivery_correlation_id is null
      and permit_slot is null)
    or (delivery_ordinal between 0 and 9007199254740991
      and delivery_correlation_id is not null
      and permit_slot between 1 and 4)
  ),
  add constraint sourcing_evaluation_attempts_recovery_check check(
    claim_recovery_count>=0
      and (last_reclaimed_at is null or claim_recovery_count>0)
  );

-- Rows which predate A5-09 are terminal fixture/history in every supported
-- upgrade. They deliberately remain without a delivery/permit triple.

create table app.sourcing_run_retry_authorizations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  role_id uuid not null,
  expected_completion_revision bigint not null,
  expected_generation bigint not null,
  progress_checksum text not null,
  quote_checksum text not null,
  search_replacement_authorized boolean not null,
  search_budget_increment_milli_credits bigint not null,
  scoring_budget_increment_milli_usd bigint not null,
  evaluation_replacement_count integer not null,
  retained_unknown_search_milli_credits bigint not null,
  retained_unknown_scoring_milli_usd bigint not null,
  authorized_by_member_id uuid not null,
  reason text not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  authorized_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_retry_authorizations_run_key unique(sourcing_run_id, role_id),
  constraint sourcing_run_retry_authorizations_idempotency_key unique(
    authorized_by_member_id,idempotency_key
  ),
  constraint sourcing_run_retry_authorizations_scope_key unique(
    id,sourcing_run_id
  ),
  constraint sourcing_run_retry_authorizations_values_check check(
    expected_completion_revision>0 and expected_generation>0
      and progress_checksum~'^[0-9a-f]{64}$'
      and quote_checksum~'^[0-9a-f]{64}$'
      and search_budget_increment_milli_credits>=0
      and scoring_budget_increment_milli_usd>=0
      and evaluation_replacement_count>=0
      and retained_unknown_search_milli_credits>=0
      and retained_unknown_scoring_milli_usd>=0
      and pg_catalog.btrim(reason)=reason
      and pg_catalog.length(reason) between 1 and 500
  ),
  constraint sourcing_run_retry_authorizations_run_fkey foreign key(
    sourcing_run_id,role_id
  ) references app.sourcing_runs(id,role_id) on delete restrict
    deferrable initially deferred,
  constraint sourcing_run_retry_authorizations_member_fkey foreign key(
    authorized_by_member_id
  ) references app.members(id) on delete restrict deferrable initially deferred
);

create table app.sourcing_run_retry_items (
  authorization_id uuid not null,
  sourcing_run_id uuid not null,
  work_item_id uuid not null,
  predecessor_attempt_id uuid not null,
  authorized_generation bigint not null,
  budget_increment_milli_usd bigint not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_retry_items_pkey primary key(
    authorization_id,work_item_id
  ),
  constraint sourcing_run_retry_items_work_key unique(work_item_id),
  constraint sourcing_run_retry_items_attempt_key unique(predecessor_attempt_id),
  constraint sourcing_run_retry_items_values_check check(
    authorized_generation=2 and budget_increment_milli_usd>0
  ),
  constraint sourcing_run_retry_items_authorization_fkey foreign key(
    authorization_id,sourcing_run_id
  ) references app.sourcing_run_retry_authorizations(id,sourcing_run_id)
    on delete restrict deferrable initially deferred,
  constraint sourcing_run_retry_items_work_fkey foreign key(work_item_id)
    references app.sourcing_evaluation_work_items(id) on delete restrict
      deferrable initially deferred,
  constraint sourcing_run_retry_items_attempt_fkey foreign key(
    predecessor_attempt_id
  ) references app.sourcing_evaluation_attempts(id) on delete restrict
    deferrable initially deferred
);

create table app.sourcing_run_completion_revisions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  role_id uuid not null,
  completion_revision bigint not null,
  run_generation bigint not null,
  terminal_status app.run_status not null,
  failure_code text,
  returned_count integer not null,
  result_count integer not null,
  quarantined_count integer not null,
  net_new_count integer not null,
  eligible_count integer not null,
  newly_surfaced_count integer not null,
  excluded_duplicate_count integer not null,
  excluded_identity_conflict_count integer not null,
  excluded_recent_contact_count integer not null,
  excluded_suppressed_count integer not null,
  historically_qualified_count integer not null,
  scoring_pending_count integer not null,
  scoring_processing_count integer not null,
  scoring_succeeded_count integer not null,
  scoring_failed_count integer not null,
  scoring_dead_lettered_count integer not null,
  scoring_cancelled_count integer not null,
  tier_1_count integer not null,
  tier_2_count integer not null,
  tier_3_count integer not null,
  limited_evidence_count integer not null,
  manual_review_count integer not null,
  median_evidence_coverage numeric(8,4),
  counts_checksum text not null,
  expansion_trigger_status text not null default 'unavailable',
  expansion_unavailable_reason text not null,
  completed_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_completion_revisions_run_revision_key unique(
    sourcing_run_id,completion_revision
  ),
  constraint sourcing_run_completion_revisions_values_check check(
    completion_revision>0 and run_generation>0
      and terminal_status in ('completed','failed','cancelled')
      and returned_count>=0 and result_count>=0 and quarantined_count>=0
      and net_new_count>=0 and eligible_count>=0
      and newly_surfaced_count>=0 and excluded_duplicate_count>=0
      and excluded_identity_conflict_count>=0
      and excluded_recent_contact_count>=0
      and excluded_suppressed_count>=0
      and historically_qualified_count>=0
      and scoring_pending_count>=0 and scoring_processing_count>=0
      and scoring_succeeded_count>=0
      and scoring_failed_count>=0 and scoring_dead_lettered_count>=0
      and scoring_cancelled_count>=0
      and tier_1_count>=0 and tier_2_count>=0 and tier_3_count>=0
      and limited_evidence_count>=0 and manual_review_count>=0
      and scoring_succeeded_count=tier_1_count+tier_2_count+tier_3_count
      and (median_evidence_coverage is null
        or median_evidence_coverage between 0 and 1)
      and counts_checksum~'^[0-9a-f]{64}$'
      and expansion_trigger_status='unavailable'
      and expansion_unavailable_reason in (
        'worker_not_implemented','run_not_successful','no_eligible_signal'
      )
  ),
  constraint sourcing_run_completion_revisions_run_fkey foreign key(
    sourcing_run_id,role_id
  ) references app.sourcing_runs(id,role_id) on delete restrict
    deferrable initially deferred
);

create index sourcing_run_completion_revisions_role_created_idx
  on app.sourcing_run_completion_revisions(role_id,created_at desc,id);

create table app.sourcing_run_terminal_actions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  role_id uuid not null,
  action text not null,
  expected_completion_revision bigint not null,
  expected_generation bigint not null,
  progress_checksum text not null,
  actor_member_id uuid not null,
  reason text not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  resulting_completion_revision bigint not null,
  resulting_status app.run_status not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_terminal_actions_idempotency_key unique(
    actor_member_id,idempotency_key
  ),
  constraint sourcing_run_terminal_actions_one_action_key unique(
    sourcing_run_id,action
  ),
  constraint sourcing_run_terminal_actions_values_check check(
    action in ('close','cancel')
      and expected_completion_revision>0 and expected_generation>0
      and resulting_completion_revision>0
      and progress_checksum~'^[0-9a-f]{64}$'
      and pg_catalog.btrim(reason)=reason
      and pg_catalog.length(reason) between 1 and 500
      and ((action='close' and resulting_status='failed')
        or (action='cancel' and resulting_status='cancelled'))
  ),
  constraint sourcing_run_terminal_actions_run_fkey foreign key(
    sourcing_run_id,role_id
  ) references app.sourcing_runs(id,role_id) on delete restrict
    deferrable initially deferred,
  constraint sourcing_run_terminal_actions_member_fkey foreign key(
    actor_member_id
  ) references app.members(id) on delete restrict deferrable initially deferred
);

create trigger sourcing_run_retry_authorizations_immutable
before update or delete on app.sourcing_run_retry_authorizations
for each row execute function private.reject_immutable_product_row();
create trigger sourcing_run_retry_items_immutable
before update or delete on app.sourcing_run_retry_items
for each row execute function private.reject_immutable_product_row();
create trigger sourcing_run_completion_revisions_immutable
before update or delete on app.sourcing_run_completion_revisions
for each row execute function private.reject_immutable_product_row();
create trigger sourcing_run_terminal_actions_immutable
before update or delete on app.sourcing_run_terminal_actions
for each row execute function private.reject_immutable_product_row();

-- Extend the A5-06 Run-job guard with the only two A5-09 mutable counters.
create or replace function private.protect_sourcing_run_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Sourcing Run request pins cannot be deleted.';
  end if;
  if row(
    new.job_run_id,new.sourcing_run_id,new.role_id,new.company_id,
    new.strategy_id,new.strategy_version_id,new.strategy_approval_id,
    new.strategy_content_checksum,new.strategy_grounding_checksum,
    new.strategy_root_lock_version,new.role_brain_id,
    new.role_brain_version_id,new.role_brain_content_checksum,
    new.role_brain_lock_version,new.company_brain_id,
    new.company_brain_version_id,new.company_brain_content_checksum,
    new.company_brain_lock_version,new.requester_member_id,
    new.initial_outbox_event_id,new.request_schema_version,
    new.sourcing_contract_version,new.run_policy_version,
    new.scoring_policy_version,new.thresholds_version,
    new.search_cost_policy_version,new.as_of_date_utc,new.api_version,
    new.compiler_id,new.filters_schema_version,new.criteria_schema_version,
    new.mapping_contract_id,new.filter_hash,new.request_hash,
    new.projection_hash,new.exclusion_hash,new.exclusion_count,
    new.provider_exclusion_maximum,new.serialized_request_bytes,
    new.capability_context_schema_version,new.capability_context_json,
    new.capability_context_checksum,new.search_admission_proof_json,
    new.search_admission_proof_checksum,new.indexed_value_checks_json,
    new.indexed_value_checks_checksum,new.scoring_cost_policy_id,
    new.scoring_maximum_milli_credits,
    new.initial_search_credit_ceiling_milli,
    new.automatic_replacement_requests,
    new.member_replacement_requests_maximum,new.work_generation,
    new.created_at
  ) is distinct from row(
    old.job_run_id,old.sourcing_run_id,old.role_id,old.company_id,
    old.strategy_id,old.strategy_version_id,old.strategy_approval_id,
    old.strategy_content_checksum,old.strategy_grounding_checksum,
    old.strategy_root_lock_version,old.role_brain_id,
    old.role_brain_version_id,old.role_brain_content_checksum,
    old.role_brain_lock_version,old.company_brain_id,
    old.company_brain_version_id,old.company_brain_content_checksum,
    old.company_brain_lock_version,old.requester_member_id,
    old.initial_outbox_event_id,old.request_schema_version,
    old.sourcing_contract_version,old.run_policy_version,
    old.scoring_policy_version,old.thresholds_version,
    old.search_cost_policy_version,old.as_of_date_utc,old.api_version,
    old.compiler_id,old.filters_schema_version,old.criteria_schema_version,
    old.mapping_contract_id,old.filter_hash,old.request_hash,
    old.projection_hash,old.exclusion_hash,old.exclusion_count,
    old.provider_exclusion_maximum,old.serialized_request_bytes,
    old.capability_context_schema_version,old.capability_context_json,
    old.capability_context_checksum,old.search_admission_proof_json,
    old.search_admission_proof_checksum,old.indexed_value_checks_json,
    old.indexed_value_checks_checksum,old.scoring_cost_policy_id,
    old.scoring_maximum_milli_credits,
    old.initial_search_credit_ceiling_milli,
    old.automatic_replacement_requests,
    old.member_replacement_requests_maximum,old.work_generation,
    old.created_at
  ) then
    raise exception using errcode='23514',
      message='Sourcing Run request pins are immutable.';
  end if;
  if new.authorized_search_credit_ceiling_milli not in (
      old.authorized_search_credit_ceiling_milli,
      old.initial_search_credit_ceiling_milli*2
    )
    or new.authorized_search_credit_ceiling_milli
      <old.authorized_search_credit_ceiling_milli
    or new.authorized_scoring_ceiling_milli_usd
      <old.authorized_scoring_ceiling_milli_usd
    or new.reserved_scoring_ceiling_milli_usd
      <old.reserved_scoring_ceiling_milli_usd
  then
    raise exception using errcode='23514',
      message='Sourcing Run budget transition is invalid.';
  end if;
  return new;
end
$function$;

-- Delivery bookkeeping is mutable, but the exact registered completion
-- generation is provenance and can never move with a continuation.
create or replace function private.protect_sourcing_evaluation_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Candidate-scoring work cannot be deleted.';
  end if;
  if row(
    new.id,new.sourcing_run_result_id,new.sourcing_run_id,new.role_id,
    new.company_id,new.person_id,new.candidacy_id,new.profile_snapshot_id,
    new.strategy_version_id,new.contact_safety_check_id,
    new.scoring_policy_version,new.thresholds_version,
    new.scoring_cost_policy_id,new.reserved_scoring_milli_credits,
    new.registered_at,new.scoring_prompt_version_id,
    new.scoring_prompt_schema_hash,new.scoring_prompt_template_checksum,
    new.registered_completion_revision
  ) is distinct from row(
    old.id,old.sourcing_run_result_id,old.sourcing_run_id,old.role_id,
    old.company_id,old.person_id,old.candidacy_id,old.profile_snapshot_id,
    old.strategy_version_id,old.contact_safety_check_id,
    old.scoring_policy_version,old.thresholds_version,
    old.scoring_cost_policy_id,old.reserved_scoring_milli_credits,
    old.registered_at,old.scoring_prompt_version_id,
    old.scoring_prompt_schema_hash,old.scoring_prompt_template_checksum,
    old.registered_completion_revision
  ) then
    raise exception using errcode='55000',
      message='Candidate-scoring work provenance is immutable.';
  end if;
  if new.lock_version<>old.lock_version+1 or not (
    -- Delivery reservation, acknowledgement, cancellation request or recovery
    -- deadline update; accepted evidence and monetary allowance do not change.
    (new.status=old.status and new.work_generation=old.work_generation
      and new.authorized_scoring_milli_usd=old.authorized_scoring_milli_usd
      and new.accepted_evaluation_id is not distinct from old.accepted_evaluation_id
      and new.failure_code is not distinct from old.failure_code
      and new.completed_at is not distinct from old.completed_at)
    or (old.status in ('awaiting_prompt','pending') and new.status='processing'
      and new.work_generation=old.work_generation
      and new.authorized_scoring_milli_usd=old.authorized_scoring_milli_usd)
    or (old.status='processing' and new.status in ('succeeded','failed')
      and new.work_generation=old.work_generation
      and new.authorized_scoring_milli_usd=old.authorized_scoring_milli_usd)
    -- Only a reserved, never-dispatched expired claim may return to pending.
    or (old.status='processing' and new.status='pending'
      and new.work_generation=old.work_generation
      and new.authorized_scoring_milli_usd=old.authorized_scoring_milli_usd)
    or (old.status='failed' and new.status='pending'
      and old.work_generation=1 and new.work_generation=2
      and new.authorized_scoring_milli_usd=
        old.authorized_scoring_milli_usd+old.reserved_scoring_milli_credits)
    or (old.status in ('awaiting_prompt','pending')
      and new.status in ('failed','cancelled')
      and new.work_generation=old.work_generation)
  ) then
    raise exception using errcode='55000',
      message='Candidate-scoring work transition is invalid.';
  end if;
  return new;
end
$function$;

create or replace function private.protect_sourcing_evaluation_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Candidate-scoring attempts cannot be deleted.';
  end if;
  if row(
    new.id,new.work_item_id,new.work_generation,new.attempt_number,
    new.ai_run_id,new.scoring_cost_policy_id,new.scoring_prompt_version_id,
    new.input_manifest_checksum,new.input_utf8_bytes,
    new.estimated_input_tokens,new.reserved_cost_micro_usd,
    new.reserved_cost_milli_usd,new.provider_effect_key,new.created_at
  ) is distinct from row(
    old.id,old.work_item_id,old.work_generation,old.attempt_number,
    old.ai_run_id,old.scoring_cost_policy_id,old.scoring_prompt_version_id,
    old.input_manifest_checksum,old.input_utf8_bytes,
    old.estimated_input_tokens,old.reserved_cost_micro_usd,
    old.reserved_cost_milli_usd,old.provider_effect_key,old.created_at
  ) or not (
    (old.status='reserved' and new.status in ('calling','failed'))
    or (old.status='calling' and new.status in ('succeeded','failed'))
    or (old.status='reserved' and new.status='reserved' and (
      -- Initial A5-09 delivery/permit attachment.
      (old.delivery_ordinal is null and new.delivery_ordinal is not null
        and new.claim_token=old.claim_token
        and new.claimed_at=old.claimed_at
        and new.claim_expires_at=old.claim_expires_at)
      -- A pre-dispatch expired reservation may be safely re-fenced. A calling
      -- or possibly-dispatched attempt is never reclaimed this way.
      or (old.possible_dispatch_at is null
        and old.claim_expires_at<=pg_catalog.clock_timestamp()
        and new.claim_recovery_count=old.claim_recovery_count+1
        and new.last_reclaimed_at is not null)
    ))
  ) then
    raise exception using errcode='55000',
      message='Candidate-scoring attempt transition is invalid.';
  end if;
  return new;
end
$function$;

create function private.release_sourcing_evaluation_permit(
  p_work_item_id uuid,
  p_work_generation bigint,
  p_claim_token uuid
)
returns void
language sql
volatile
security definer
set search_path = ''
as $function$
  update app.sourcing_evaluation_call_permits permit_row set
    role_id=null,work_item_id=null,work_generation=null,
    delivery_ordinal=null,claim_token=null,lease_expires_at=null,
    acquired_at=null
  where (
      p_work_item_id is null and p_work_generation is null
        and p_claim_token is null
        and permit_row.lease_expires_at<=pg_catalog.clock_timestamp()
    ) or (
      p_work_item_id is not null
        and permit_row.work_item_id=p_work_item_id
        and (p_work_generation is null
          or permit_row.work_generation=p_work_generation)
        and (p_claim_token is null or permit_row.claim_token=p_claim_token)
    )
$function$;

create function private.acquire_sourcing_evaluation_permit(
  p_work_item_id uuid,
  p_work_generation bigint,
  p_delivery_ordinal bigint,
  p_claim_token uuid,
  p_lease_seconds integer
)
returns smallint
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  slot_value smallint;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id for update;
  if work_record.id is null
    or work_record.work_generation<>p_work_generation
    or work_record.delivery_ordinal<>p_delivery_ordinal
    or work_record.delivery_correlation_id is null
    or p_claim_token is null or p_lease_seconds<>90 then
    return null;
  end if;
  perform 1 from app.sourcing_evaluation_call_permits permit_row
  order by permit_row.slot_number for update;
  perform private.release_sourcing_evaluation_permit(null,null,null);
  select permit_row.slot_number into slot_value
  from app.sourcing_evaluation_call_permits permit_row
  where permit_row.work_item_id=p_work_item_id
    and permit_row.work_generation=p_work_generation
    and permit_row.delivery_ordinal=p_delivery_ordinal
    and permit_row.claim_token=p_claim_token;
  if slot_value is not null then return slot_value; end if;
  if (select pg_catalog.count(*)
      from app.sourcing_evaluation_call_permits permit_row
      where permit_row.role_id=work_record.role_id
        and permit_row.lease_expires_at>now_value)>=2 then
    return null;
  end if;
  select permit_row.slot_number into slot_value
  from app.sourcing_evaluation_call_permits permit_row
  where permit_row.work_item_id is null
  order by permit_row.slot_number limit 1;
  if slot_value is null then return null; end if;
  update app.sourcing_evaluation_call_permits permit_row set
    role_id=work_record.role_id,work_item_id=work_record.id,
    work_generation=p_work_generation,delivery_ordinal=p_delivery_ordinal,
    claim_token=p_claim_token,acquired_at=now_value,
    lease_expires_at=now_value+pg_catalog.make_interval(secs=>p_lease_seconds)
  where permit_row.slot_number=slot_value;
  return slot_value;
end
$function$;

-- Any projection of a persisted evaluation is stopped when its owning Run is
-- terminal. The evaluation, criteria, usage and provider effect remain valid
-- append-only evidence; only the current Candidacy projection is fenced.
create function private.fence_terminal_sourcing_evaluation_projection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.latest_evaluation_id is distinct from old.latest_evaluation_id
    and exists(
      select 1
      from app.candidate_evaluations evaluation_row
      join app.sourcing_run_results result_row
        on result_row.id=evaluation_row.sourcing_run_result_id
      join app.sourcing_runs run_row on run_row.id=result_row.sourcing_run_id
      where evaluation_row.id=new.latest_evaluation_id
        and run_row.status in ('completed','failed','cancelled')
    ) then
    return old;
  end if;
  return new;
end
$function$;

create trigger candidacies_terminal_sourcing_projection_fence
before update on app.candidacies
for each row execute function
  private.fence_terminal_sourcing_evaluation_projection();

create function private.load_sourcing_evaluation_delivery_page(
  p_sourcing_run_id uuid,
  p_expected_completion_revision bigint,
  p_after_work_item_id uuid,
  p_maximum_rows integer,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  page_json jsonb;
  page_count integer;
  last_id uuid;
  has_more boolean;
begin
  if p_sourcing_run_id is null or p_expected_completion_revision is null
    or p_expected_completion_revision<1 or p_maximum_rows<>50
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id;
  if run_record.id is null or run_record.source<>'crust_search' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','unavailable'
    );
  end if;
  if run_record.completion_revision<>p_expected_completion_revision then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if run_record.status in ('completed','failed','cancelled') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','terminal');
  end if;
  if run_record.status not in ('evaluating','partially_completed') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','unavailable'
    );
  end if;
  with page as (
    select work_row.id,work_row.role_id,work_row.work_generation,
      work_row.delivery_ordinal
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_id=p_sourcing_run_id
      and work_row.registered_completion_revision=run_record.completion_revision
      and work_row.status in ('awaiting_prompt','pending')
      and (p_after_work_item_id is null or work_row.id>p_after_work_item_id)
    order by work_row.id limit p_maximum_rows
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sourcingRunId',p_sourcing_run_id,'workItemId',page.id,
      'roleId',page.role_id,'generation',page.work_generation,
      'deliveryOrdinal',page.delivery_ordinal,
      'correlationId',p_correlation_id
    ) order by page.id),'[]'::jsonb),pg_catalog.count(*)::integer,
    (pg_catalog.array_agg(page.id order by page.id desc))[1]
  into page_json,page_count,last_id from page;
  has_more:=page_count=p_maximum_rows and exists(
    select 1 from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_id=p_sourcing_run_id
      and work_row.registered_completion_revision=run_record.completion_revision
      and work_row.status in ('awaiting_prompt','pending')
      and work_row.id>last_id
  );
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready',
    'completionRevision',run_record.completion_revision,
    'deliveries',page_json,
    'nextWorkItemId',case when has_more then last_id else null end
  );
end
$function$;

create function private.reserve_sourcing_evaluation_delivery(
  p_sourcing_run_id uuid,
  p_work_item_id uuid,
  p_role_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  work_record app.sourcing_evaluation_work_items%rowtype;
  policy_record app.sourcing_batch_runtime_policy%rowtype;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_sourcing_run_id is null or p_work_item_id is null or p_role_id is null
    or p_expected_generation is null or p_expected_generation<1
    or p_expected_delivery_ordinal is null
    or p_expected_delivery_ordinal not between 0 and 9007199254740991
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id for update;
  if run_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','unavailable'); end if;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id for update;
  if work_record.id is null or work_record.sourcing_run_id<>run_record.id
    or work_record.role_id<>run_record.role_id
    or work_record.work_generation<>p_expected_generation
    or work_record.delivery_ordinal<>p_expected_delivery_ordinal then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if work_record.accepted_evaluation_id is not null
    or work_record.status='succeeded' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','accepted');
  end if;
  if run_record.status in ('completed','failed','cancelled')
    or work_record.status in ('failed','cancelled') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','terminal');
  end if;
  if work_record.status not in ('awaiting_prompt','pending') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','unavailable'
    );
  end if;
  select * into policy_record from app.sourcing_batch_runtime_policy
  where singleton;
  if policy_record.singleton is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','unavailable'); end if;
  if work_record.delivery_correlation_id is not null
    and work_record.delivery_correlation_id<>p_correlation_id then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  update app.sourcing_evaluation_work_items work_row set
    delivery_correlation_id=p_correlation_id,
    recovery_at=coalesce(work_row.recovery_at,
      now_value+pg_catalog.make_interval(
        secs=>policy_record.recovery_after_seconds
      )),
    updated_at=now_value,lock_version=work_row.lock_version+1
  where work_row.id=work_record.id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','reserved','reservation',
    pg_catalog.jsonb_build_object(
      'sourcingRunId',run_record.id,'workItemId',work_record.id,
      'roleId',work_record.role_id,'generation',work_record.work_generation,
      'deliveryOrdinal',work_record.delivery_ordinal,
      'correlationId',p_correlation_id
    )
  );
end
$function$;

create function private.acknowledge_sourcing_evaluation_delivery(
  p_sourcing_run_id uuid,
  p_work_item_id uuid,
  p_role_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare work_record app.sourcing_evaluation_work_items%rowtype;
begin
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id for update;
  if work_record.id is null or work_record.sourcing_run_id<>p_sourcing_run_id
    or work_record.role_id<>p_role_id
    or work_record.work_generation<>p_expected_generation
    or work_record.delivery_ordinal<>p_expected_delivery_ordinal
    or work_record.delivery_correlation_id is distinct from p_correlation_id
  then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','stale'); end if;
  if work_record.dispatch_acknowledged_at is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','replayed');
  end if;
  update app.sourcing_evaluation_work_items work_row set
    dispatch_acknowledged_at=pg_catalog.clock_timestamp(),
    updated_at=pg_catalog.clock_timestamp(),
    lock_version=work_row.lock_version+1
  where work_row.id=work_record.id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','acknowledged');
end
$function$;

create function private.mark_sourcing_evaluation_delivery_failed(
  p_sourcing_run_id uuid,
  p_work_item_id uuid,
  p_role_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  attempt_record app.sourcing_evaluation_attempts%rowtype;
  policy_record app.sourcing_batch_runtime_policy%rowtype;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id for update;
  if work_record.id is null or work_record.sourcing_run_id<>p_sourcing_run_id
    or work_record.role_id<>p_role_id
    or work_record.work_generation<>p_expected_generation
    or work_record.delivery_ordinal<>p_expected_delivery_ordinal
    or work_record.delivery_correlation_id is distinct from p_correlation_id
  then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','stale'); end if;
  if work_record.accepted_evaluation_id is not null
    or work_record.status='succeeded' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','accepted');
  end if;
  select attempt_row.* into attempt_record
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.work_item_id=work_record.id
    and attempt_row.work_generation=work_record.work_generation for update;
  if attempt_record.status='succeeded' then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','accepted'); end if;
  if attempt_record.status in ('reserved','calling') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','reconciliation_required');
  end if;
  select * into policy_record from app.sourcing_batch_runtime_policy
  where singleton;
  if work_record.status not in ('awaiting_prompt','pending') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if work_record.recovery_count>=policy_record.dispatch_recovery_maximum then
    update app.sourcing_evaluation_work_items work_row set
      status='failed',failure_code='dispatch_failed',completed_at=now_value,
      recovery_at=null,updated_at=now_value,
      lock_version=work_row.lock_version+1
    where work_row.id=work_record.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','dead_lettered');
  end if;
  update app.sourcing_evaluation_work_items work_row set
    recovery_at=now_value,updated_at=now_value,
    lock_version=work_row.lock_version+1
  where work_row.id=work_record.id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','reconciliation_required');
end
$function$;

-- Delivery-aware overload. The existing A5-08 three-argument function remains
-- internal implementation only; every worker read must prove the exact
-- persisted delivery ordinal first.
create function private.load_sourcing_evaluation_work_admission(
  p_work_item_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  admission jsonb;
begin
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  if work_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  if work_record.work_generation<>p_expected_generation
    or work_record.delivery_ordinal<>p_expected_delivery_ordinal
    or work_record.delivery_correlation_id is distinct from p_correlation_id
  then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','stale'); end if;
  -- The inherited admission function takes the canonical business lock order:
  -- Company, Role, Run, Person/safety subjects, then work. Do not lock work
  -- before delegating or cancellation (Run then work) can deadlock this path.
  admission:=private.load_sourcing_evaluation_work_admission(
    p_work_item_id,p_expected_generation,work_record.correlation_id
  );
  if admission->>'outcome'='ready' then
    update app.sourcing_evaluation_work_items work_row set
      last_claimed_delivery_ordinal=p_expected_delivery_ordinal,
      last_claimed_at=pg_catalog.clock_timestamp(),
      updated_at=pg_catalog.clock_timestamp(),
      lock_version=work_row.lock_version+1
    where work_row.id=p_work_item_id;
  end if;
  return admission;
end
$function$;

create function private.load_sourcing_candidate_evaluation_input(
  p_work_item_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  admission jsonb;
  business_correlation_id uuid;
begin
  admission:=private.load_sourcing_evaluation_work_admission(
    p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
    p_correlation_id
  );
  if admission->>'outcome'<>'ready' then return admission; end if;
  select work_row.correlation_id into business_correlation_id
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  return private.load_sourcing_candidate_evaluation_input(
    p_work_item_id,p_expected_generation,business_correlation_id
  );
end
$function$;

-- A5-08 settled attempt before work. A5-09 must share one order with Member
-- cancellation, retry, recovery and admission, so retain that reviewed body as
-- an ungranted implementation and pre-acquire ancestors, work, permit, attempt.
alter function private.settle_sourcing_candidate_evaluation(
  uuid,uuid,text,jsonb,text,jsonb,text,text
) rename to settle_sourcing_candidate_evaluation_a508;

create function private.settle_sourcing_candidate_evaluation(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_usage jsonb,
  p_provider_response_id text,
  p_evaluation jsonb,
  p_error_code text,
  p_error_detail text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  work_id_value uuid;
  run_id_value uuid;
  role_id_value uuid;
  company_id_value uuid;
  permit_slot_value smallint;
begin
  select work_row.id,work_row.sourcing_run_id,work_row.role_id,
    work_row.company_id
  into work_id_value,run_id_value,role_id_value,company_id_value
  from app.sourcing_evaluation_attempts attempt_row
  join app.sourcing_evaluation_work_items work_row
    on work_row.id=attempt_row.work_item_id
  where attempt_row.id=p_attempt_id;
  if work_id_value is not null then
    perform 1 from app.companies company_row
    where company_row.id=company_id_value for update;
    perform 1 from app.roles role_row
    where role_row.id=role_id_value for update;
    perform 1 from app.sourcing_runs run_row
    where run_row.id=run_id_value for update;
    perform 1 from app.sourcing_run_jobs detail_row
    where detail_row.sourcing_run_id=run_id_value for update;
    perform 1 from app.sourcing_evaluation_work_items work_row
    where work_row.id=work_id_value for update;
    select attempt_row.permit_slot into permit_slot_value
    from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.id=p_attempt_id;
    if permit_slot_value is not null then
      perform 1 from app.sourcing_evaluation_call_permits permit_row
      where permit_row.slot_number=permit_slot_value for update;
    end if;
    perform 1 from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.id=p_attempt_id for update;
  end if;
  return private.settle_sourcing_candidate_evaluation_a508(
    p_attempt_id,p_claim_token,p_outcome,p_usage,p_provider_response_id,
    p_evaluation,p_error_code,p_error_detail
  );
end
$function$;

-- A5-08 owns the prompt/manifest/effect insertion. This overload serializes
-- Run-wide budget, safely re-fences only expired pre-dispatch reservations,
-- takes one of four durable permits (at most two for a Role), and then delegates
-- to that reviewed insertion path in the same transaction.
create function private.claim_sourcing_candidate_evaluation(
  p_work_item_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_correlation_id uuid,
  p_claim_token uuid,
  p_lease_seconds integer,
  p_input_manifest jsonb,
  p_input_manifest_checksum text,
  p_estimated_input_tokens integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  attempt_record app.sourcing_evaluation_attempts%rowtype;
  policy_record app.sourcing_scoring_cost_policies%rowtype;
  provider_claim record;
  admission jsonb;
  claim_result jsonb;
  permit_slot_value smallint;
  is_new_attempt boolean:=false;
  was_refenced boolean:=false;
begin
  if p_expected_delivery_ordinal is null
    or p_expected_delivery_ordinal not between 0 and 9007199254740991
    or p_lease_seconds<>90 then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_input');
  end if;
  -- Read immutable ownership unlocked, then establish the shared order before
  -- the inherited admission function adds Person/safety and work locks.
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  if work_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  perform 1 from app.companies company_row
  where company_row.id=work_record.company_id for update;
  perform 1 from app.roles role_row
  where role_row.id=work_record.role_id for update;
  perform 1 from app.sourcing_runs run_row
  where run_row.id=work_record.sourcing_run_id for update;
  select detail_row.* into detail_record
  from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=work_record.sourcing_run_id for update;
  admission:=private.load_sourcing_evaluation_work_admission(
    p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
    p_correlation_id
  );
  if admission->>'outcome'<>'ready' then return admission; end if;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id for update;
  permit_slot_value:=private.acquire_sourcing_evaluation_permit(
    p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
    p_claim_token,p_lease_seconds
  );
  if permit_slot_value is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','effect_unavailable');
  end if;
  select attempt_row.* into attempt_record
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.work_item_id=work_record.id
    and attempt_row.work_generation=p_expected_generation for update;
  is_new_attempt:=attempt_record.id is null;
  if is_new_attempt and (
      detail_record.job_run_id is null
      or detail_record.reserved_scoring_ceiling_milli_usd
        +work_record.reserved_scoring_milli_credits
        >detail_record.authorized_scoring_ceiling_milli_usd
    ) then
    perform private.release_sourcing_evaluation_permit(
      p_work_item_id,p_expected_generation,p_claim_token
    );
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','budget_unavailable');
  end if;
  if attempt_record.id is not null and attempt_record.status='reserved'
    and attempt_record.possible_dispatch_at is null
    and attempt_record.claim_expires_at<=pg_catalog.clock_timestamp()
  then
    was_refenced:=true;
    update app.sourcing_evaluation_attempts attempt_row set
      claim_token=p_claim_token,claimed_at=pg_catalog.clock_timestamp(),
      claim_expires_at=pg_catalog.clock_timestamp()+interval '90 seconds',
      delivery_ordinal=p_expected_delivery_ordinal,
      delivery_correlation_id=p_correlation_id,
      permit_slot=permit_slot_value,
      claim_recovery_count=attempt_row.claim_recovery_count+1,
      last_reclaimed_at=pg_catalog.clock_timestamp()
    where attempt_row.id=attempt_record.id;
    select attempt_row.* into attempt_record
    from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.id=attempt_record.id;
    select * into provider_claim from private.claim_provider_effect(
      'provider_effect:openai',attempt_record.provider_effect_key,
      'v1|candidate_score|'||p_input_manifest_checksum,p_lease_seconds
    );
    if provider_claim.outcome not in ('claimed','expired_claim') then
      perform private.release_sourcing_evaluation_permit(
        p_work_item_id,p_expected_generation,p_claim_token
      );
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','effect_unavailable');
    end if;
  end if;
  claim_result:=private.claim_sourcing_candidate_evaluation(
    p_work_item_id,p_expected_generation,work_record.correlation_id,p_claim_token,
    p_lease_seconds,p_input_manifest,p_input_manifest_checksum,
    p_estimated_input_tokens
  );
  if claim_result->>'outcome' not in ('claimed','already_claimed') then
    perform private.release_sourcing_evaluation_permit(
      p_work_item_id,p_expected_generation,p_claim_token
    );
    return claim_result;
  end if;
  select attempt_row.* into attempt_record
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=(claim_result->>'attemptId')::uuid for update;
  if attempt_record.delivery_ordinal is null then
    update app.sourcing_evaluation_attempts attempt_row set
      delivery_ordinal=p_expected_delivery_ordinal,
      delivery_correlation_id=p_correlation_id,
      permit_slot=permit_slot_value
    where attempt_row.id=attempt_record.id;
  elsif attempt_record.delivery_ordinal<>p_expected_delivery_ordinal
    or attempt_record.delivery_correlation_id<>p_correlation_id then
    perform private.release_sourcing_evaluation_permit(
      p_work_item_id,p_expected_generation,p_claim_token
    );
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','claim_lost');
  elsif attempt_record.permit_slot is distinct from permit_slot_value then
    update app.sourcing_evaluation_attempts attempt_row set
      permit_slot=permit_slot_value
    where attempt_row.id=attempt_record.id;
  end if;
  if is_new_attempt then
    update app.sourcing_run_jobs detail_row set
      reserved_scoring_ceiling_milli_usd=
        detail_row.reserved_scoring_ceiling_milli_usd
          +work_record.reserved_scoring_milli_credits
    where detail_row.job_run_id=detail_record.job_run_id;
  end if;
  if was_refenced and claim_result->>'outcome'='already_claimed' then
    select policy_row.* into policy_record
    from app.sourcing_scoring_cost_policies policy_row
    where policy_row.id=attempt_record.scoring_cost_policy_id;
    claim_result:=pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','claimed','attemptId',attempt_record.id,
      'attemptNumber',attempt_record.attempt_number,
      'workGeneration',attempt_record.work_generation,
      'aiRunId',attempt_record.ai_run_id,
      'providerEffectKey',attempt_record.provider_effect_key,
      'claimExpiresAt',attempt_record.claim_expires_at,
      'provider',policy_record.provider,'model',policy_record.model,
      'maximumOutputTokens',policy_record.maximum_output_tokens,
      'requestTimeoutMilliseconds',policy_record.request_timeout_milliseconds,
      'storeResponses',false,'toolsEnabled',false,'sdkMaxRetries',0
    );
  end if;
  return claim_result;
end
$function$;

-- Replace the A5-08 transition with the same contract plus durable permit and
-- delivery ownership checks. No ordinal needs to cross the sensitive step
-- result because it is already pinned on the attempt.
create or replace function private.mark_sourcing_candidate_evaluation_calling(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_provider_effect_key text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  attempt_record app.sourcing_evaluation_attempts%rowtype;
  permit_record app.sourcing_evaluation_call_permits%rowtype;
  work_record app.sourcing_evaluation_work_items%rowtype;
  run_record app.sourcing_runs%rowtype;
begin
  select attempt_row.* into attempt_record
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=p_attempt_id;
  if attempt_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=attempt_record.work_item_id;
  perform 1 from app.companies company_row
  where company_row.id=work_record.company_id for update;
  perform 1 from app.roles role_row
  where role_row.id=work_record.role_id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=work_record.sourcing_run_id for update;
  perform 1 from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=work_record.sourcing_run_id for update;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=attempt_record.work_item_id for update;
  select attempt_row.* into attempt_record
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=p_attempt_id;
  select permit_row.* into permit_record
  from app.sourcing_evaluation_call_permits permit_row
  where permit_row.slot_number=attempt_record.permit_slot for update;
  select attempt_row.* into attempt_record
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=p_attempt_id for update;
  if attempt_record.claim_token is distinct from p_claim_token
    or attempt_record.provider_effect_key is distinct from p_provider_effect_key
    or attempt_record.claim_expires_at<=pg_catalog.clock_timestamp()
    or attempt_record.delivery_ordinal is null
    or permit_record.work_item_id is distinct from attempt_record.work_item_id
    or permit_record.work_generation is distinct from attempt_record.work_generation
    or permit_record.delivery_ordinal is distinct from attempt_record.delivery_ordinal
    or permit_record.claim_token is distinct from p_claim_token
    or permit_record.lease_expires_at<=pg_catalog.clock_timestamp()
  then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','claim_lost'); end if;
  if attempt_record.status='calling' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_calling','attemptId',p_attempt_id);
  elsif attempt_record.status<>'reserved' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','terminal','attemptId',p_attempt_id);
  end if;
  if run_record.status in ('completed','failed','cancelled')
    or work_record.cancel_requested_at is not null then
    perform private.settle_sourcing_candidate_evaluation(
      attempt_record.id,attempt_record.claim_token,'lifecycle_stopped',
      pg_catalog.jsonb_build_object('measurementStatus','unknown'),
      null,null,'lifecycle_stopped',null
    );
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','terminal','attemptId',p_attempt_id);
  end if;
  update app.sourcing_evaluation_attempts attempt_row
  set status='calling',possible_dispatch_at=pg_catalog.clock_timestamp()
  where attempt_row.id=p_attempt_id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','calling','attemptId',p_attempt_id);
end
$function$;

create function private.release_sourcing_evaluation_permit_after_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.status in ('reserved','calling')
    and new.status in ('succeeded','failed') then
    perform private.release_sourcing_evaluation_permit(
      new.work_item_id,new.work_generation,new.claim_token
    );
  end if;
  return new;
end
$function$;

create trigger sourcing_evaluation_attempt_release_permit
after update on app.sourcing_evaluation_attempts
for each row execute function
  private.release_sourcing_evaluation_permit_after_settlement();

create function private.sourcing_run_counts_snapshot(p_sourcing_run_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  distinct_results integer:=0;
  eligible integer:=0;
  newly_surfaced integer:=0;
  excluded_duplicate integer:=0;
  excluded_recent integer:=0;
  excluded_suppressed integer:=0;
  quarantined integer:=0;
  identity_conflict integer:=0;
  pending_count integer:=0;
  processing_count integer:=0;
  succeeded_count integer:=0;
  failed_count integer:=0;
  dead_lettered_count integer:=0;
  cancelled_count integer:=0;
  tier_1 integer:=0;
  tier_2 integer:=0;
  tier_3 integer:=0;
  qualified_count integer:=0;
  limited_count integer:=0;
  manual_count integer:=0;
  coverage numeric(8,4);
begin
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id;
  if run_record.id is null then return null; end if;
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='eligible')::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='eligible'
      and result_row.is_net_new)::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='duplicate')::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='recent_contact')::integer,
    pg_catalog.count(*) filter(where result_row.eligibility='suppressed')::integer
  into distinct_results,eligible,newly_surfaced,excluded_duplicate,
    excluded_recent,excluded_suppressed
  from app.sourcing_run_results result_row
  where result_row.sourcing_run_id=p_sourcing_run_id;
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter(where quarantine_row.reason='identity_conflict')::integer
  into quarantined,identity_conflict
  from app.sourcing_search_quarantines quarantine_row
  where quarantine_row.sourcing_run_id=p_sourcing_run_id;
  select
    pg_catalog.count(*) filter(where work_row.status in (
      'awaiting_prompt','pending'
    ))::integer,
    pg_catalog.count(*) filter(where work_row.status='processing')::integer,
    pg_catalog.count(*) filter(where work_row.status='succeeded')::integer,
    pg_catalog.count(*) filter(where work_row.status='failed'
      and work_row.failure_code<>'dispatch_failed')::integer,
    pg_catalog.count(*) filter(where work_row.status='failed'
      and work_row.failure_code='dispatch_failed')::integer,
    pg_catalog.count(*) filter(where work_row.status='cancelled')::integer
  into pending_count,processing_count,succeeded_count,failed_count,
    dead_lettered_count,cancelled_count
  from app.sourcing_evaluation_work_items work_row
  where work_row.sourcing_run_id=p_sourcing_run_id;
  select
    pg_catalog.count(*) filter(where evaluation_row.tier=1)::integer,
    pg_catalog.count(*) filter(where evaluation_row.tier=2)::integer,
    pg_catalog.count(*) filter(where evaluation_row.tier=3)::integer,
    pg_catalog.count(*) filter(where evaluation_row.tier in (1,2))::integer,
    pg_catalog.count(*) filter(where evaluation_row.has_limited_evidence)::integer,
    pg_catalog.count(*) filter(where evaluation_row.manual_review_required)::integer,
    pg_catalog.round(pg_catalog.percentile_cont(0.5) within group(
      order by evaluation_row.evidence_coverage
    )::numeric,4)
  into tier_1,tier_2,tier_3,qualified_count,limited_count,manual_count,
    coverage
  from app.candidate_evaluations evaluation_row
  join app.sourcing_run_results result_row
    on result_row.id=evaluation_row.sourcing_run_result_id
  where result_row.sourcing_run_id=p_sourcing_run_id;
  return pg_catalog.jsonb_build_object(
    'returned',run_record.returned_count,
    'distinctResults',distinct_results,
    'quarantined',quarantined,
    'eligible',eligible,
    'newlySurfaced',newly_surfaced,
    'exclusions',pg_catalog.jsonb_build_object(
      'duplicate',excluded_duplicate,'identityConflict',identity_conflict,
      'recentContact',excluded_recent,'suppressed',excluded_suppressed,
      'total',excluded_duplicate+identity_conflict+excluded_recent
        +excluded_suppressed
    ),
    'scoring',pg_catalog.jsonb_build_object(
      'pending',pending_count,'processing',processing_count,
      'succeeded',succeeded_count,'failed',failed_count,
      'deadLettered',dead_lettered_count,'cancelled',cancelled_count
    ),
    'tier1',tier_1,'tier2',tier_2,'tier3',tier_3,
    'qualified',qualified_count,'limitedEvidence',limited_count,
    'manualReview',manual_count,
    'medianEvidenceCoverage',coverage
  );
end
$function$;

create function private.sourcing_run_cost_snapshot(p_sourcing_run_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  search_measured bigint:=0;
  search_unknown bigint:=0;
  scoring_measured bigint:=0;
  scoring_unknown bigint:=0;
begin
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id;
  if detail_record.job_run_id is null then return null; end if;
  select
    coalesce(pg_catalog.sum(settlement_row.credits_used_milli)
      filter(where settlement_row.credits_used_milli is not null),0),
    coalesce(pg_catalog.sum(attempt_row.max_credits_milli)
      filter(where attempt_row.possible_dispatch_at is not null
        and (attempt_row.usage_outcome='unknown'
          or attempt_row.state in ('calling','unknown'))),0)
  into search_measured,search_unknown
  from app.sourcing_provider_attempts attempt_row
  left join app.sourcing_search_settlements settlement_row
    on settlement_row.provider_attempt_id=attempt_row.id
  where attempt_row.sourcing_run_id=p_sourcing_run_id
    and attempt_row.endpoint='search';
  select
    coalesce(pg_catalog.sum(attempt_row.actual_cost_milli_usd)
      filter(where attempt_row.actual_cost_milli_usd is not null),0),
    coalesce(pg_catalog.sum(attempt_row.reserved_cost_milli_usd)
      filter(where attempt_row.possible_dispatch_at is not null
        and attempt_row.usage_measurement_status='unknown'),0)
  into scoring_measured,scoring_unknown
  from app.sourcing_evaluation_attempts attempt_row
  join app.sourcing_evaluation_work_items work_row
    on work_row.id=attempt_row.work_item_id
  where work_row.sourcing_run_id=p_sourcing_run_id;
  return pg_catalog.jsonb_build_object(
    'search',pg_catalog.jsonb_build_object(
      'authorizedMilliCredits',
        detail_record.authorized_search_credit_ceiling_milli,
      'measuredMilliCredits',search_measured,
      'unknownMaximumMilliCredits',search_unknown
    ),
    'scoring',pg_catalog.jsonb_build_object(
      'authorizedMilliUsd',detail_record.authorized_scoring_ceiling_milli_usd,
      'reservedMilliUsd',detail_record.reserved_scoring_ceiling_milli_usd,
      'measuredMilliUsd',scoring_measured,
      'unknownMaximumMilliUsd',scoring_unknown
    )
  );
end
$function$;

create function private.sourcing_run_progress_checksum(
  p_sourcing_run_id uuid,
  p_completion_revision bigint,
  p_generation bigint,
  p_status app.run_status,
  p_counts jsonb,
  p_costs jsonb
)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'sourcingRunId',p_sourcing_run_id,
      'completionRevision',p_completion_revision,
      'generation',p_generation,'status',p_status,
      'counts',p_counts,'costs',p_costs
    )
  ))
$function$;

create function private.insert_sourcing_run_completion_revision(
  p_sourcing_run_id uuid,
  p_terminal_status app.run_status,
  p_failure_code text,
  p_expansion_unavailable_reason text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  counts jsonb;
  checksum_value text;
begin
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id for update;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id for update;
  counts:=private.sourcing_run_counts_snapshot(p_sourcing_run_id);
  checksum_value:=private.strategy_sha256(
    private.strategy_canonical_json(counts)
  );
  insert into app.sourcing_run_completion_revisions(
    sourcing_run_id,role_id,completion_revision,run_generation,
    terminal_status,failure_code,returned_count,result_count,
    quarantined_count,net_new_count,eligible_count,newly_surfaced_count,
    excluded_duplicate_count,excluded_identity_conflict_count,
    excluded_recent_contact_count,excluded_suppressed_count,
    historically_qualified_count,scoring_pending_count,
    scoring_processing_count,
    scoring_succeeded_count,scoring_failed_count,
    scoring_dead_lettered_count,scoring_cancelled_count,
    tier_1_count,tier_2_count,tier_3_count,limited_evidence_count,
    manual_review_count,median_evidence_coverage,counts_checksum,
    expansion_unavailable_reason,completed_at
  ) values (
    run_record.id,run_record.role_id,run_record.completion_revision,
    detail_record.work_generation,p_terminal_status,p_failure_code,
    (counts->>'returned')::integer,(counts->>'distinctResults')::integer,
    (counts->>'quarantined')::integer,run_record.net_new_count,
    (counts->>'eligible')::integer,(counts->>'newlySurfaced')::integer,
    (counts#>>'{exclusions,duplicate}')::integer,
    (counts#>>'{exclusions,identityConflict}')::integer,
    (counts#>>'{exclusions,recentContact}')::integer,
    (counts#>>'{exclusions,suppressed}')::integer,
    (counts->>'qualified')::integer,
    (counts#>>'{scoring,pending}')::integer,
    (counts#>>'{scoring,processing}')::integer,
    (counts#>>'{scoring,succeeded}')::integer,
    (counts#>>'{scoring,failed}')::integer,
    (counts#>>'{scoring,deadLettered}')::integer,
    (counts#>>'{scoring,cancelled}')::integer,
    (counts->>'tier1')::integer,(counts->>'tier2')::integer,
    (counts->>'tier3')::integer,(counts->>'limitedEvidence')::integer,
    (counts->>'manualReview')::integer,
    (counts->>'medianEvidenceCoverage')::numeric,checksum_value,
    p_expansion_unavailable_reason,run_record.completed_at
  ) on conflict(sourcing_run_id,completion_revision) do nothing;
  return checksum_value;
end
$function$;

create function private.reconcile_sourcing_run(
  p_sourcing_run_id uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  counts jsonb;
  active_count integer;
  failure_count integer;
  search_failure_count integer:=0;
  unsurfaced_count integer;
  receipt_incomplete boolean;
  checksum_value text;
  now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_sourcing_run_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id;
  if run_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  perform 1 from app.companies company_row
  where company_row.id=(select role_row.company_id from app.roles role_row
    where role_row.id=run_record.role_id) for update;
  perform 1 from app.roles role_row where role_row.id=run_record.role_id
  for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id for update;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id for update;
  if detail_record.job_run_id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','unavailable'); end if;
  perform 1 from app.sourcing_evaluation_work_items work_row
  where work_row.sourcing_run_id=p_sourcing_run_id order by work_row.id
  for update;
  counts:=private.sourcing_run_counts_snapshot(p_sourcing_run_id);
  active_count:=(counts#>>'{scoring,pending}')::integer
    +(counts#>>'{scoring,processing}')::integer;
  failure_count:=(counts#>>'{scoring,failed}')::integer
    +(counts#>>'{scoring,deadLettered}')::integer
    +(counts#>>'{scoring,cancelled}')::integer;
  select exists(
    select 1 from app.sourcing_search_receipts receipt_row
    where receipt_row.sourcing_run_id=p_sourcing_run_id
      and receipt_row.selected_for_ingestion
      and receipt_row.ingestion_state<>'completed'
  ) into receipt_incomplete;
  select case when exists(
    select 1
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=p_sourcing_run_id
      and attempt_row.endpoint='search'
      and attempt_row.generation=detail_record.work_generation
      and attempt_row.state in ('refused','unknown')
      and attempt_row.possible_dispatch_at is not null
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
      and not exists(
        select 1 from app.sourcing_search_replacement_authorizations auth_row
        where auth_row.sourcing_run_id=p_sourcing_run_id
      )
  ) then 1 else 0 end into search_failure_count;
  receipt_incomplete:=receipt_incomplete or exists(
    select 1
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=p_sourcing_run_id
      and attempt_row.endpoint='search'
      and attempt_row.generation=detail_record.work_generation
      and (
        attempt_row.state in ('reserved','calling')
        or (
          attempt_row.state in ('refused','unknown')
          and exists(
            select 1
            from app.sourcing_search_replacement_authorizations auth_row
            where auth_row.sourcing_run_id=p_sourcing_run_id
          )
        )
      )
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
  );
  failure_count:=failure_count+search_failure_count;
  select pg_catalog.count(*)::integer into unsurfaced_count
  from app.sourcing_search_profile_references reference_row
  where reference_row.sourcing_run_id=p_sourcing_run_id
    and not exists(
      select 1 from app.sourcing_run_results result_row
      where result_row.sourcing_run_id=p_sourcing_run_id
        and result_row.person_id=reference_row.person_id
    );
  update app.sourcing_runs run_row set
    returned_count=(counts->>'returned')::integer,
    net_new_count=(counts->>'eligible')::integer,
    qualified_count=(counts->>'qualified')::integer
  where run_row.id=p_sourcing_run_id;
  if run_record.status not in ('completed','failed','cancelled') then
    if not receipt_incomplete and unsurfaced_count=0 and active_count=0
      and failure_count=0 then
      update app.sourcing_runs run_row set status='completed',
        completed_at=now_value,failure_code=null,failure_detail=null
      where run_row.id=p_sourcing_run_id returning * into run_record;
      checksum_value:=private.insert_sourcing_run_completion_revision(
        run_record.id,'completed',null,
        case when (counts->>'qualified')::integer>0
          then 'worker_not_implemented' else 'no_eligible_signal' end
      );
    elsif not receipt_incomplete and unsurfaced_count=0 and active_count=0
      and failure_count>0 then
      update app.sourcing_runs run_row set status='partially_completed',
        completed_at=null,failure_code=case when search_failure_count>0
          then 'provider_timeout' else 'scoring_incomplete' end,
        failure_detail='Accepted results retained; missing work may be retried or closed.'
      where run_row.id=p_sourcing_run_id returning * into run_record;
    end if;
  else
    select completion_row.counts_checksum into checksum_value
    from app.sourcing_run_completion_revisions completion_row
    where completion_row.sourcing_run_id=p_sourcing_run_id
      and completion_row.completion_revision=run_record.completion_revision;
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','reconciled','sourcingRunId',run_record.id,
    'status',run_record.status,
    'completionRevision',run_record.completion_revision,
    'countsChecksum',checksum_value
  );
end
$function$;

create function private.load_sourcing_run_progress(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  completion_record app.sourcing_run_completion_revisions%rowtype;
  counts jsonb;
  exposed_counts jsonb;
  costs jsonb;
  progress_checksum_value text;
  current_reviewable integer:=0;
  current_qualified integer:=0;
  suppressed_since integer:=0;
  historical jsonb;
  historical_counts jsonb;
begin
  if not exists(
    select 1 from app.members member_row
    where member_row.id=p_actor_member_id
      and member_row.auth_user_id=p_actor_auth_user_id
      and member_row.status='active'
  ) then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','forbidden'); end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id;
  if run_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=run_record.id;
  counts:=private.sourcing_run_counts_snapshot(run_record.id);
  costs:=private.sourcing_run_cost_snapshot(run_record.id);
  exposed_counts:=counts-'medianEvidenceCoverage';
  progress_checksum_value:=private.sourcing_run_progress_checksum(
    run_record.id,run_record.completion_revision,
    detail_record.work_generation,run_record.status,counts,costs
  );
  select
    pg_catalog.count(*) filter(where private.find_person_suppression(
      role_row.company_id,result_row.person_id
    ) is null)::integer,
    pg_catalog.count(*) filter(where evaluation_row.tier in (1,2)
      and private.find_person_suppression(
        role_row.company_id,result_row.person_id
      ) is null)::integer,
    pg_catalog.count(*) filter(where private.find_person_suppression(
      role_row.company_id,result_row.person_id
    ) is not null)::integer
  into current_reviewable,current_qualified,suppressed_since
  from app.sourcing_run_results result_row
  join app.roles role_row on role_row.id=result_row.role_id
  left join app.candidate_evaluations evaluation_row
    on evaluation_row.sourcing_run_result_id=result_row.id
  where result_row.sourcing_run_id=run_record.id
    and result_row.eligibility='eligible';
  select completion_row.* into completion_record
  from app.sourcing_run_completion_revisions completion_row
  where completion_row.sourcing_run_id=run_record.id
  order by completion_row.completion_revision desc limit 1;
  if completion_record.id is not null then
    historical_counts:=pg_catalog.jsonb_build_object(
      'returned',completion_record.returned_count,
      'distinctResults',completion_record.result_count,
      'quarantined',completion_record.quarantined_count,
      'eligible',completion_record.eligible_count,
      'newlySurfaced',completion_record.newly_surfaced_count,
      'exclusions',pg_catalog.jsonb_build_object(
        'duplicate',completion_record.excluded_duplicate_count,
        'identityConflict',completion_record.excluded_identity_conflict_count,
        'recentContact',completion_record.excluded_recent_contact_count,
        'suppressed',completion_record.excluded_suppressed_count,
        'total',completion_record.excluded_duplicate_count
          +completion_record.excluded_identity_conflict_count
          +completion_record.excluded_recent_contact_count
          +completion_record.excluded_suppressed_count
      ),
      'scoring',pg_catalog.jsonb_build_object(
        'pending',completion_record.scoring_pending_count,
        'processing',completion_record.scoring_processing_count,
        'succeeded',completion_record.scoring_succeeded_count,
        'failed',completion_record.scoring_failed_count,
        'deadLettered',completion_record.scoring_dead_lettered_count,
        'cancelled',completion_record.scoring_cancelled_count
      ),
      'tier1',completion_record.tier_1_count,
      'tier2',completion_record.tier_2_count,
      'tier3',completion_record.tier_3_count,
      'qualified',completion_record.historically_qualified_count,
      'limitedEvidence',completion_record.limited_evidence_count,
      'manualReview',completion_record.manual_review_count
    );
    historical:=pg_catalog.jsonb_build_object(
      'completionRevision',completion_record.completion_revision,
      'kind',case completion_record.terminal_status
        when 'completed' then 'completed'
        when 'cancelled' then 'cancelled'
        else 'partial_results_retained' end,
      'counts',historical_counts,
      'countsChecksum',completion_record.counts_checksum,
      'completedAt',completion_record.completed_at
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','available','progress',
    pg_catalog.jsonb_build_object(
      'sourcingRunId',run_record.id,'roleId',run_record.role_id,
      'completionRevision',run_record.completion_revision,
      'generation',detail_record.work_generation,'status',run_record.status,
      'counts',exposed_counts,
      'countsProvisional',run_record.status not in (
        'completed','failed','cancelled'
      ),
      'costs',costs,'progressChecksum',progress_checksum_value,
      'historicalCompletion',historical,
      'currentReviewable',pg_catalog.jsonb_build_object(
        'reviewable',current_reviewable,'qualified',current_qualified,
        'suppressedSinceCompletion',case when completion_record.id is null
          then 0 else suppressed_since end
      ),
      'expansionTrigger','unavailable'
    )
  );
end
$function$;

create function private.load_sourcing_run_retry_quote(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid,
  p_expected_completion_revision bigint,
  p_expected_generation bigint,
  p_expected_progress_checksum text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  progress_result jsonb;
  progress jsonb;
  detail_record app.sourcing_run_jobs%rowtype;
  evaluation_count integer:=0;
  search_required boolean:=false;
  additional_search bigint:=0;
  additional_scoring bigint:=0;
  retained_unknown_search bigint:=0;
  retained_unknown_scoring bigint:=0;
  quote_body jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_sourcing_run_id is null
    or p_expected_completion_revision is null
    or p_expected_completion_revision<1 or p_expected_generation is null
    or p_expected_generation<1
    or p_expected_progress_checksum!~'^[0-9a-f]{64}$' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale');
  end if;
  progress_result:=private.load_sourcing_run_progress(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_sourcing_run_id
  );
  if progress_result->>'outcome'<>'available' then return progress_result; end if;
  progress:=progress_result->'progress';
  if (progress->>'completionRevision')::bigint
      <>p_expected_completion_revision
    or (progress->>'generation')::bigint<>p_expected_generation
    or progress->>'progressChecksum'<>p_expected_progress_checksum then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if progress->>'status'<>'partially_completed' or exists(
    select 1 from app.sourcing_run_retry_authorizations auth_row
    where auth_row.sourcing_run_id=p_sourcing_run_id
  ) then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_retryable'); end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id;
  select pg_catalog.count(*)::integer,
    coalesce(
      pg_catalog.sum(work_row.reserved_scoring_milli_credits),0
    )::bigint
  into evaluation_count,additional_scoring
  from app.sourcing_evaluation_work_items work_row
  join app.sourcing_evaluation_attempts attempt_row
    on attempt_row.work_item_id=work_row.id
    and attempt_row.work_generation=work_row.work_generation
  where work_row.sourcing_run_id=p_sourcing_run_id
    and work_row.status='failed' and work_row.work_generation=1
    and attempt_row.status='failed' and attempt_row.outcome<>'succeeded'
    and not exists(
      select 1 from app.sourcing_evaluation_replacement_authorizations auth_row
      where auth_row.work_item_id=work_row.id
    );
  select exists(
    select 1 from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=p_sourcing_run_id
      and attempt_row.endpoint='search'
      and attempt_row.generation=p_expected_generation
      and attempt_row.state in ('refused','unknown')
      and attempt_row.possible_dispatch_at is not null
      and not exists(
        select 1 from app.sourcing_search_replacement_authorizations auth_row
        where auth_row.sourcing_run_id=p_sourcing_run_id
      )
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
  ) into search_required;
  if evaluation_count=0 and not search_required then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_retryable');
  end if;
  additional_search:=case when search_required
    then detail_record.initial_search_credit_ceiling_milli else 0 end;
  retained_unknown_search:=
    (progress#>>'{costs,search,unknownMaximumMilliCredits}')::bigint;
  retained_unknown_scoring:=
    (progress#>>'{costs,scoring,unknownMaximumMilliUsd}')::bigint;
  quote_body:=pg_catalog.jsonb_build_object(
    'sourcingRunId',p_sourcing_run_id,
    'expectedCompletionRevision',p_expected_completion_revision,
    'expectedGeneration',p_expected_generation,
    'progressChecksum',p_expected_progress_checksum,
    'searchReplacementRequired',search_required,
    'evaluationReplacementCount',evaluation_count,
    'additionalSearchMilliCredits',additional_search,
    'additionalScoringMilliUsd',additional_scoring,
    'retainedUnknownSearchMilliCredits',retained_unknown_search,
    'retainedUnknownScoringMilliUsd',retained_unknown_scoring
  );
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','available','quote',
    quote_body||pg_catalog.jsonb_build_object(
      'quoteChecksum',private.strategy_sha256(
        private.strategy_canonical_json(quote_body)
      )
    )
  );
end
$function$;

create function private.retry_sourcing_run_missing(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid,
  p_expected_completion_revision bigint,
  p_expected_generation bigint,
  p_expected_progress_checksum text,
  p_expected_quote_checksum text,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  existing_record app.sourcing_run_retry_authorizations%rowtype;
  quote_result jsonb;
  quote jsonb;
  auth_id uuid:=pg_catalog.gen_random_uuid();
  work_record app.sourcing_evaluation_work_items%rowtype;
  predecessor app.sourcing_evaluation_attempts%rowtype;
  child_result jsonb;
  search_predecessor uuid;
  search_authorized boolean:=false;
  normalized_reason text:=pg_catalog.btrim(p_reason);
  now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_sourcing_run_id is null
    or p_expected_completion_revision is null
    or p_expected_completion_revision<1 or p_expected_generation is null
    or p_expected_generation<1
    or p_expected_progress_checksum!~'^[0-9a-f]{64}$'
    or p_expected_quote_checksum!~'^[0-9a-f]{64}$'
    or p_idempotency_key is null or p_correlation_id is null
    or normalized_reason is null or pg_catalog.length(normalized_reason)
      not between 1 and 500 then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale');
  end if;
  select member_row.* into member_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active' for update;
  if member_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','forbidden'); end if;
  select existing_row.* into existing_record
  from app.sourcing_run_retry_authorizations existing_row
  where existing_row.authorized_by_member_id=p_actor_member_id
    and existing_row.idempotency_key=p_idempotency_key;
  if existing_record.id is not null then
    if existing_record.sourcing_run_id<>p_sourcing_run_id
      or existing_record.quote_checksum<>p_expected_quote_checksum then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict');
    end if;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','replayed',
      'sourcingRunId',existing_record.sourcing_run_id,
      'generation',existing_record.expected_generation,
      'searchReplacementAuthorized',
        existing_record.search_replacement_authorized,
      'evaluationReplacementCount',
        existing_record.evaluation_replacement_count,
      'additionalSearchMilliCredits',
        existing_record.search_budget_increment_milli_credits,
      'additionalScoringMilliUsd',
        existing_record.scoring_budget_increment_milli_usd
    );
  end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  if role_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  perform 1 from app.companies company_row
  where company_row.id=role_record.company_id for update;
  perform 1 from app.roles role_row
  where role_row.id=role_record.id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id for update;
  if run_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=run_record.id for update;
  quote_result:=private.load_sourcing_run_retry_quote(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_sourcing_run_id,
    p_expected_completion_revision,p_expected_generation,
    p_expected_progress_checksum
  );
  if quote_result->>'outcome'<>'available' then return quote_result; end if;
  quote:=quote_result->'quote';
  if quote->>'quoteChecksum'<>p_expected_quote_checksum then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  insert into app.sourcing_run_retry_authorizations(
    id,sourcing_run_id,role_id,expected_completion_revision,
    expected_generation,progress_checksum,quote_checksum,
    search_replacement_authorized,search_budget_increment_milli_credits,
    scoring_budget_increment_milli_usd,evaluation_replacement_count,
    retained_unknown_search_milli_credits,
    retained_unknown_scoring_milli_usd,authorized_by_member_id,reason,
    idempotency_key,correlation_id
  ) values (
    auth_id,run_record.id,run_record.role_id,p_expected_completion_revision,
    p_expected_generation,p_expected_progress_checksum,
    p_expected_quote_checksum,
    (quote->>'searchReplacementRequired')::boolean,
    (quote->>'additionalSearchMilliCredits')::bigint,
    (quote->>'additionalScoringMilliUsd')::bigint,
    (quote->>'evaluationReplacementCount')::integer,
    (quote->>'retainedUnknownSearchMilliCredits')::bigint,
    (quote->>'retainedUnknownScoringMilliUsd')::bigint,
    p_actor_member_id,normalized_reason,p_idempotency_key,p_correlation_id
  );
  if (quote->>'searchReplacementRequired')::boolean then
    select attempt_row.id into search_predecessor
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=run_record.id
      and attempt_row.endpoint='search'
      and attempt_row.generation=p_expected_generation
      and attempt_row.state in ('refused','unknown')
    order by attempt_row.attempt_number desc limit 1 for update;
    child_result:=private.authorize_sourcing_search_replacement(
      p_actor_member_id,p_actor_auth_user_id,run_record.id,
      p_expected_generation,search_predecessor,normalized_reason,
      pg_catalog.gen_random_uuid(),p_correlation_id
    );
    if child_result->>'outcome' not in ('authorized','replayed') then
      raise exception using errcode='40001',
        message='Aggregate Search replacement authorization changed.';
    end if;
    search_authorized:=true;
  end if;
  if (quote->>'additionalScoringMilliUsd')::bigint>0 then
    update app.sourcing_run_jobs detail_row set
      authorized_scoring_ceiling_milli_usd=
        detail_row.authorized_scoring_ceiling_milli_usd
          +(quote->>'additionalScoringMilliUsd')::bigint
    where detail_row.job_run_id=detail_record.job_run_id;
  end if;
  for work_record in
    select work_row.*
    from app.sourcing_evaluation_work_items work_row
    join app.sourcing_evaluation_attempts attempt_row
      on attempt_row.work_item_id=work_row.id
      and attempt_row.work_generation=work_row.work_generation
    where work_row.sourcing_run_id=run_record.id
      and work_row.status='failed' and work_row.work_generation=1
      and attempt_row.status='failed' and attempt_row.outcome<>'succeeded'
      and not exists(
        select 1 from app.sourcing_evaluation_replacement_authorizations old_auth
        where old_auth.work_item_id=work_row.id
      )
    order by work_row.id for update of work_row
  loop
    select attempt_row.* into predecessor
    from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.work_item_id=work_record.id
      and attempt_row.work_generation=1 for update;
    child_result:=private.authorize_sourcing_evaluation_replacement(
      p_actor_member_id,p_actor_auth_user_id,work_record.id,1,
      normalized_reason,pg_catalog.gen_random_uuid(),p_correlation_id
    );
    if child_result->>'outcome'<>'authorized' then
      raise exception using errcode='40001',
        message='Aggregate evaluation replacement authorization changed.';
    end if;
    insert into app.sourcing_run_retry_items(
      authorization_id,sourcing_run_id,work_item_id,
      predecessor_attempt_id,authorized_generation,
      budget_increment_milli_usd
    ) values (
      auth_id,run_record.id,work_record.id,predecessor.id,2,
      work_record.reserved_scoring_milli_credits
    );
    update app.sourcing_evaluation_work_items target set
      delivery_ordinal=target.delivery_ordinal+1,
      delivery_correlation_id=p_correlation_id,
      dispatch_acknowledged_at=null,
      recovery_count=0,
      recovery_at=now_value+interval '2 minutes',
      next_eligible_at=null,updated_at=now_value,
      lock_version=target.lock_version+1
    where target.id=work_record.id;
  end loop;
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,request_id,
    correlation_id,after_json,occurred_at
  ) values (
    'sourcing.run_retry_missing_authorized','sourcing_run',run_record.id,
    'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'authorizationId',auth_id,
      'searchReplacementAuthorized',search_authorized,
      'evaluationReplacementCount',
        (quote->>'evaluationReplacementCount')::integer,
      'additionalSearchMilliCredits',
        (quote->>'additionalSearchMilliCredits')::bigint,
      'additionalScoringMilliUsd',
        (quote->>'additionalScoringMilliUsd')::bigint,
      'reasonChecksum',private.strategy_sha256(normalized_reason)
    ),now_value
  );
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','authorized','sourcingRunId',run_record.id,
    'generation',p_expected_generation,
    'searchReplacementAuthorized',search_authorized,
    'evaluationReplacementCount',
      (quote->>'evaluationReplacementCount')::integer,
    'additionalSearchMilliCredits',
      (quote->>'additionalSearchMilliCredits')::bigint,
    'additionalScoringMilliUsd',
      (quote->>'additionalScoringMilliUsd')::bigint
  );
exception when unique_violation then
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','replacement_limit');
end
$function$;

create function private.close_sourcing_run_with_failures(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid,
  p_expected_completion_revision bigint,
  p_expected_generation bigint,
  p_expected_progress_checksum text,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  existing_record app.sourcing_run_terminal_actions%rowtype;
  counts jsonb;
  costs jsonb;
  checksum_value text;
  normalized_reason text:=pg_catalog.btrim(p_reason);
  now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_sourcing_run_id is null
    or p_expected_completion_revision is null
    or p_expected_completion_revision<1 or p_expected_generation is null
    or p_expected_generation<1
    or p_expected_progress_checksum!~'^[0-9a-f]{64}$'
    or p_idempotency_key is null or p_correlation_id is null
    or normalized_reason is null or pg_catalog.length(normalized_reason)
      not between 1 and 500 then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale');
  end if;
  select member_row.* into member_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active' for update;
  if member_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','forbidden'); end if;
  select existing_row.* into existing_record
  from app.sourcing_run_terminal_actions existing_row
  where existing_row.actor_member_id=p_actor_member_id
    and existing_row.idempotency_key=p_idempotency_key;
  if existing_record.id is not null then
    if existing_record.sourcing_run_id<>p_sourcing_run_id
      or existing_record.action<>'close' then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict');
    end if;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','replayed',
      'sourcingRunId',existing_record.sourcing_run_id,
      'completionRevision',existing_record.resulting_completion_revision,
      'status',existing_record.resulting_status
    );
  end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  if role_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  perform 1 from app.companies company_row
  where company_row.id=role_record.company_id for update;
  perform 1 from app.roles role_row
  where role_row.id=role_record.id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id for update;
  if run_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=run_record.id for update;
  counts:=private.sourcing_run_counts_snapshot(run_record.id);
  costs:=private.sourcing_run_cost_snapshot(run_record.id);
  if run_record.completion_revision<>p_expected_completion_revision
    or detail_record.work_generation<>p_expected_generation
    or private.sourcing_run_progress_checksum(
      run_record.id,run_record.completion_revision,detail_record.work_generation,
      run_record.status,counts,costs
    )<>p_expected_progress_checksum then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if run_record.status<>'partially_completed' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_partial');
  end if;
  update app.sourcing_evaluation_work_items work_row set
    status='failed',failure_code='closed_with_failures',completed_at=now_value,
    recovery_at=null,updated_at=now_value,
    lock_version=work_row.lock_version+1
  where work_row.sourcing_run_id=run_record.id
    and work_row.status in ('awaiting_prompt','pending');
  update app.sourcing_evaluation_work_items work_row set
    cancel_requested_at=now_value,recovery_at=null,updated_at=now_value,
    lock_version=work_row.lock_version+1
  where work_row.sourcing_run_id=run_record.id
    and work_row.status='processing';
  counts:=private.sourcing_run_counts_snapshot(run_record.id);
  update app.sourcing_runs target set status='failed',completed_at=now_value,
    net_new_count=(counts->>'eligible')::integer,
    qualified_count=(counts->>'qualified')::integer,
    failure_code='partial_results_retained',failure_detail=normalized_reason
  where target.id=run_record.id returning * into run_record;
  checksum_value:=private.insert_sourcing_run_completion_revision(
    run_record.id,'failed','partial_results_retained','run_not_successful'
  );
  insert into app.sourcing_run_terminal_actions(
    sourcing_run_id,role_id,action,expected_completion_revision,
    expected_generation,progress_checksum,actor_member_id,reason,
    idempotency_key,correlation_id,resulting_completion_revision,
    resulting_status
  ) values (
    run_record.id,run_record.role_id,'close',p_expected_completion_revision,
    p_expected_generation,p_expected_progress_checksum,p_actor_member_id,
    normalized_reason,p_idempotency_key,p_correlation_id,
    run_record.completion_revision,'failed'
  );
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','closed','sourcingRunId',run_record.id,
    'completionRevision',run_record.completion_revision,'status','failed'
  );
end
$function$;

create function private.cancel_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid,
  p_expected_completion_revision bigint,
  p_expected_generation bigint,
  p_expected_progress_checksum text,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  existing_record app.sourcing_run_terminal_actions%rowtype;
  counts jsonb;
  costs jsonb;
  normalized_reason text:=pg_catalog.btrim(p_reason);
  now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_sourcing_run_id is null
    or p_expected_completion_revision is null
    or p_expected_completion_revision<1 or p_expected_generation is null
    or p_expected_generation<1
    or p_expected_progress_checksum!~'^[0-9a-f]{64}$'
    or p_idempotency_key is null or p_correlation_id is null
    or normalized_reason is null or pg_catalog.length(normalized_reason)
      not between 1 and 500 then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale');
  end if;
  select member_row.* into member_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active' for update;
  if member_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','forbidden'); end if;
  select existing_row.* into existing_record
  from app.sourcing_run_terminal_actions existing_row
  where existing_row.actor_member_id=p_actor_member_id
    and existing_row.idempotency_key=p_idempotency_key;
  if existing_record.id is not null then
    if existing_record.sourcing_run_id<>p_sourcing_run_id
      or existing_record.action<>'cancel' then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict');
    end if;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','replayed',
      'sourcingRunId',existing_record.sourcing_run_id,
      'completionRevision',existing_record.resulting_completion_revision,
      'status',existing_record.resulting_status
    );
  end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  if role_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  perform 1 from app.companies company_row
  where company_row.id=role_record.company_id for update;
  perform 1 from app.roles role_row
  where role_row.id=role_record.id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id for update;
  if run_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  if run_record.status in ('completed','failed','cancelled') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','already_terminal');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=run_record.id for update;
  counts:=private.sourcing_run_counts_snapshot(run_record.id);
  costs:=private.sourcing_run_cost_snapshot(run_record.id);
  if run_record.completion_revision<>p_expected_completion_revision
    or detail_record.work_generation<>p_expected_generation
    or private.sourcing_run_progress_checksum(
      run_record.id,run_record.completion_revision,detail_record.work_generation,
      run_record.status,counts,costs
    )<>p_expected_progress_checksum then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  update app.sourcing_evaluation_work_items work_row set
    status='cancelled',failure_code='cancelled',completed_at=now_value,
    recovery_at=null,updated_at=now_value,
    lock_version=work_row.lock_version+1
  where work_row.sourcing_run_id=run_record.id
    and work_row.status in ('awaiting_prompt','pending');
  update app.sourcing_evaluation_work_items work_row set
    cancel_requested_at=now_value,recovery_at=null,updated_at=now_value,
    lock_version=work_row.lock_version+1
  where work_row.sourcing_run_id=run_record.id
    and work_row.status='processing';
  counts:=private.sourcing_run_counts_snapshot(run_record.id);
  update app.sourcing_runs target set status='cancelled',completed_at=now_value,
    net_new_count=(counts->>'eligible')::integer,
    qualified_count=(counts->>'qualified')::integer,
    failure_code='cancelled_by_member',failure_detail=normalized_reason
  where target.id=run_record.id returning * into run_record;
  perform private.insert_sourcing_run_completion_revision(
    run_record.id,'cancelled','cancelled_by_member','run_not_successful'
  );
  insert into app.sourcing_run_terminal_actions(
    sourcing_run_id,role_id,action,expected_completion_revision,
    expected_generation,progress_checksum,actor_member_id,reason,
    idempotency_key,correlation_id,resulting_completion_revision,
    resulting_status
  ) values (
    run_record.id,run_record.role_id,'cancel',p_expected_completion_revision,
    p_expected_generation,p_expected_progress_checksum,p_actor_member_id,
    normalized_reason,p_idempotency_key,p_correlation_id,
    run_record.completion_revision,'cancelled'
  );
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','cancelled','sourcingRunId',run_record.id,
    'completionRevision',run_record.completion_revision,'status','cancelled'
  );
end
$function$;

create function private.register_sourcing_run_workflow_v2(
  p_sourcing_run_id uuid,
  p_expected_company_id uuid,
  p_expected_role_id uuid,
  p_outbox_event_id uuid,
  p_workflow_run_id text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare result jsonb; revision_value bigint;
begin
  result:=private.register_sourcing_run_workflow(
    p_sourcing_run_id,p_expected_company_id,p_expected_role_id,
    p_outbox_event_id,p_workflow_run_id,p_correlation_id
  );
  if result->>'outcome' in ('registered','replayed') then
    select run_row.completion_revision into revision_value
    from app.sourcing_runs run_row where run_row.id=p_sourcing_run_id;
    result:=result||pg_catalog.jsonb_build_object(
      'completionRevision',revision_value
    );
  end if;
  return result;
end
$function$;

create function private.recover_sourcing_work(
  p_run_limit integer,
  p_work_item_limit integer,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  policy_record app.sourcing_batch_runtime_policy%rowtype;
  run_record app.sourcing_runs%rowtype;
  work_record app.sourcing_evaluation_work_items%rowtype;
  attempt_record app.sourcing_evaluation_attempts%rowtype;
  receipt_runs jsonb:='[]'::jsonb;
  deliveries jsonb:='[]'::jsonb;
  run_ids uuid[];
  work_ids uuid[];
  subject_id uuid;
  permit_slot_value smallint;
  runs_examined integer:=0;
  work_examined integer:=0;
  now_value timestamptz:=pg_catalog.clock_timestamp();
  ignored jsonb;
begin
  if p_run_limit is null or p_run_limit not between 1 and 100
    or p_work_item_limit is null or p_work_item_limit not between 1 and 100
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'runsExamined',0,'workItemsExamined',0,
      'receiptRuns',receipt_runs,'deliveryReservations',deliveries
    );
  end if;
  select * into policy_record from app.sourcing_batch_runtime_policy
  where singleton;
  if policy_record.singleton is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'runsExamined',0,'workItemsExamined',0,
      'receiptRuns',receipt_runs,'deliveryReservations',deliveries
    );
  end if;
  select coalesce(pg_catalog.array_agg(selected.id order by selected.id),
    array[]::uuid[]) into run_ids
  from (
    select run_row.id
    from app.sourcing_runs run_row
    join app.sourcing_run_jobs detail_row
      on detail_row.sourcing_run_id=run_row.id
    where run_row.status in ('running','evaluating','partially_completed')
      and (
        exists(
          select 1 from app.sourcing_search_receipts receipt_row
          where receipt_row.sourcing_run_id=run_row.id
            and receipt_row.selected_for_ingestion
            and receipt_row.ingestion_state in ('pending','processing')
        ) or exists(
          select 1 from app.sourcing_search_profile_references reference_row
          where reference_row.sourcing_run_id=run_row.id
            and not exists(
              select 1 from app.sourcing_run_results result_row
              where result_row.sourcing_run_id=run_row.id
                and result_row.person_id=reference_row.person_id
            )
        ) or exists(
          select 1
          from app.sourcing_provider_attempts attempt_row
          where attempt_row.sourcing_run_id=run_row.id
            and attempt_row.endpoint='search'
            and attempt_row.generation=detail_row.work_generation
            and attempt_row.state in ('refused','unknown')
            and attempt_row.possible_dispatch_at is not null
            and not exists(
              select 1 from app.sourcing_search_receipts receipt_row
              where receipt_row.sourcing_run_id=run_row.id
                and receipt_row.selected_for_ingestion
            )
        )
      )
    order by run_row.created_at,run_row.id limit p_run_limit
  ) selected;
  foreach subject_id in array run_ids loop
    select run_row.* into run_record from app.sourcing_runs run_row
    where run_row.id=subject_id for update skip locked;
    if run_record.id is null then continue; end if;
    runs_examined:=runs_examined+1;
    receipt_runs:=receipt_runs||pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'sourcingRunId',run_record.id,
        'generation',(select detail_row.work_generation
          from app.sourcing_run_jobs detail_row
          where detail_row.sourcing_run_id=run_record.id),
        'correlationId',(select job_row.correlation_id
          from app.sourcing_run_jobs detail_row
          join app.job_runs job_row on job_row.id=detail_row.job_run_id
          where detail_row.sourcing_run_id=run_record.id)
      )
    );
  end loop;
  select coalesce(pg_catalog.array_agg(selected.id order by selected.id),
    array[]::uuid[]) into work_ids
  from (
    select work_row.id
    from app.sourcing_evaluation_work_items work_row
    where (
      work_row.status in ('awaiting_prompt','pending')
        and coalesce(work_row.recovery_at,
          work_row.registered_at+pg_catalog.make_interval(
            secs=>policy_record.recovery_after_seconds
          ))<=now_value
    ) or (
      work_row.status='processing' and exists(
        select 1 from app.sourcing_evaluation_attempts attempt_row
        where attempt_row.work_item_id=work_row.id
          and attempt_row.work_generation=work_row.work_generation
          and attempt_row.status in ('reserved','calling')
          and attempt_row.claim_expires_at<=now_value
      )
    )
    order by coalesce(work_row.recovery_at,work_row.updated_at),work_row.id
    limit p_work_item_limit
  ) selected;
  foreach subject_id in array work_ids loop
    select work_row.* into work_record
    from app.sourcing_evaluation_work_items work_row
    where work_row.id=subject_id;
    if work_record.id is null then continue; end if;
    perform 1 from app.companies company_row
    where company_row.id=work_record.company_id for update;
    perform 1 from app.roles role_row
    where role_row.id=work_record.role_id for update;
    select run_row.* into run_record from app.sourcing_runs run_row
    where run_row.id=work_record.sourcing_run_id for update skip locked;
    if run_record.id is null then continue; end if;
    perform 1 from app.sourcing_run_jobs detail_row
    where detail_row.sourcing_run_id=run_record.id for update;
    select work_row.* into work_record
    from app.sourcing_evaluation_work_items work_row
    where work_row.id=subject_id for update skip locked;
    if work_record.id is null then continue; end if;
    work_examined:=work_examined+1;
    permit_slot_value:=null;
    select attempt_row.permit_slot into permit_slot_value
    from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.work_item_id=work_record.id
      and attempt_row.work_generation=work_record.work_generation;
    if permit_slot_value is not null then
      perform 1 from app.sourcing_evaluation_call_permits permit_row
      where permit_row.slot_number=permit_slot_value for update;
    end if;
    select attempt_row.* into attempt_record
    from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.work_item_id=work_record.id
      and attempt_row.work_generation=work_record.work_generation for update;
    if work_record.accepted_evaluation_id is not null
      or work_record.status='succeeded' then continue; end if;
    if run_record.status in ('completed','failed','cancelled') then
      if attempt_record.id is not null
        and attempt_record.status in ('reserved','calling') then
        ignored:=private.settle_sourcing_candidate_evaluation(
          attempt_record.id,attempt_record.claim_token,'lifecycle_stopped',
          pg_catalog.jsonb_build_object('measurementStatus','unknown'),
          null,null,'lifecycle_stopped',null
        );
      elsif work_record.status in ('awaiting_prompt','pending') then
        update app.sourcing_evaluation_work_items target set
          status='cancelled',failure_code='cancelled',completed_at=now_value,
          recovery_at=null,updated_at=now_value,
          lock_version=target.lock_version+1
        where target.id=work_record.id;
      end if;
      continue;
    end if;
    if work_record.status='processing' and attempt_record.status='calling'
      and attempt_record.claim_expires_at<=now_value then
      ignored:=private.settle_sourcing_candidate_evaluation(
        attempt_record.id,attempt_record.claim_token,'unknown',
        pg_catalog.jsonb_build_object('measurementStatus','unknown'),
        null,null,'lease_expired_after_dispatch',null
      );
      continue;
    end if;
    if work_record.status='processing' and attempt_record.status='reserved'
      and attempt_record.possible_dispatch_at is null
      and attempt_record.claim_expires_at<=now_value then
      perform private.release_sourcing_evaluation_permit(
        work_record.id,work_record.work_generation,attempt_record.claim_token
      );
      update app.sourcing_evaluation_work_items target set
        status='pending',delivery_ordinal=target.delivery_ordinal+1,
        delivery_correlation_id=p_correlation_id,
        dispatch_acknowledged_at=null,recovery_count=0,
        recovery_at=now_value+pg_catalog.make_interval(
          secs=>policy_record.recovery_after_seconds
        ),updated_at=now_value,lock_version=target.lock_version+1
      where target.id=work_record.id returning * into work_record;
      deliveries:=deliveries||pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'sourcingRunId',work_record.sourcing_run_id,
          'workItemId',work_record.id,'roleId',work_record.role_id,
          'generation',work_record.work_generation,
          'deliveryOrdinal',work_record.delivery_ordinal,
          'correlationId',p_correlation_id
        )
      );
      continue;
    end if;
    if work_record.status not in ('awaiting_prompt','pending') then
      continue;
    end if;
    if work_record.last_claimed_delivery_ordinal is distinct from
        work_record.delivery_ordinal
      and work_record.recovery_count>=
        policy_record.dispatch_recovery_maximum then
      update app.sourcing_evaluation_work_items target set
        status='failed',failure_code='dispatch_failed',completed_at=now_value,
        recovery_at=null,updated_at=now_value,
        lock_version=target.lock_version+1
      where target.id=work_record.id;
      continue;
    end if;
    if work_record.delivery_ordinal=9007199254740991 then
      update app.sourcing_evaluation_work_items target set
        status='failed',failure_code='dispatch_failed',completed_at=now_value,
        recovery_at=null,updated_at=now_value,
        lock_version=target.lock_version+1
      where target.id=work_record.id;
      continue;
    end if;
    update app.sourcing_evaluation_work_items target set
      delivery_ordinal=target.delivery_ordinal+1,
      delivery_correlation_id=p_correlation_id,
      dispatch_acknowledged_at=null,
      recovery_count=case
        when target.last_claimed_delivery_ordinal=target.delivery_ordinal
          then 0 else target.recovery_count+1 end,
      recovery_at=now_value+pg_catalog.make_interval(
        secs=>policy_record.recovery_after_seconds
      ),updated_at=now_value,lock_version=target.lock_version+1
    where target.id=work_record.id returning * into work_record;
    deliveries:=deliveries||pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'sourcingRunId',work_record.sourcing_run_id,
        'workItemId',work_record.id,'roleId',work_record.role_id,
        'generation',work_record.work_generation,
        'deliveryOrdinal',work_record.delivery_ordinal,
        'correlationId',p_correlation_id
      )
    );
  end loop;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'runsExamined',runs_examined,
    'workItemsExamined',work_examined,'receiptRuns',receipt_runs,
    'deliveryReservations',deliveries
  );
end
$function$;

create function private.prepare_sourcing_evaluation_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare policy_record app.sourcing_batch_runtime_policy%rowtype;
begin
  -- Data-only recovery supplies the immutable registration revision and every
  -- delivery field explicitly. Preserve that evidence while still preparing
  -- ordinary application inserts, which receive the impossible sentinel 0.
  if new.registered_completion_revision<>0 then
    return new;
  end if;
  select run_row.completion_revision into new.registered_completion_revision
  from app.sourcing_runs run_row where run_row.id=new.sourcing_run_id;
  select * into policy_record from app.sourcing_batch_runtime_policy
  where singleton;
  if new.registered_completion_revision is null
    or policy_record.singleton is null then
    raise exception using errcode='23514',
      message='Evaluation delivery provenance is unavailable.';
  end if;
  new.delivery_ordinal:=0;
  new.delivery_correlation_id:=null;
  new.dispatch_acknowledged_at:=null;
  new.last_claimed_delivery_ordinal:=null;
  new.last_claimed_at:=null;
  new.recovery_count:=0;
  new.recovery_at:=pg_catalog.transaction_timestamp()
    +pg_catalog.make_interval(secs=>policy_record.recovery_after_seconds);
  return new;
end
$function$;

create trigger zz_sourcing_evaluation_work_delivery_prepare
before insert on app.sourcing_evaluation_work_items
for each row execute function private.prepare_sourcing_evaluation_delivery();

alter table app.sourcing_batch_runtime_policy enable row level security;
alter table app.sourcing_evaluation_call_permits enable row level security;
alter table app.sourcing_run_retry_authorizations enable row level security;
alter table app.sourcing_run_retry_items enable row level security;
alter table app.sourcing_run_completion_revisions enable row level security;
alter table app.sourcing_run_terminal_actions enable row level security;

revoke all privileges on table
  app.sourcing_batch_runtime_policy,
  app.sourcing_evaluation_call_permits,
  app.sourcing_run_retry_authorizations,
  app.sourcing_run_retry_items,
  app.sourcing_run_completion_revisions,
  app.sourcing_run_terminal_actions
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

grant select on table
  app.sourcing_run_retry_authorizations,
  app.sourcing_run_retry_items,
  app.sourcing_run_completion_revisions,
  app.sourcing_run_terminal_actions
to provena_backup;
create policy sourcing_run_retry_authorizations_backup_select
on app.sourcing_run_retry_authorizations as permissive for select
to provena_backup using(true);
create policy sourcing_run_retry_items_backup_select
on app.sourcing_run_retry_items as permissive for select
to provena_backup using(true);
create policy sourcing_run_completion_revisions_backup_select
on app.sourcing_run_completion_revisions as permissive for select
to provena_backup using(true);
create policy sourcing_run_terminal_actions_backup_select
on app.sourcing_run_terminal_actions as permissive for select
to provena_backup using(true);

comment on table app.sourcing_batch_runtime_policy is
  'Migration-recreated A5 executor/evaluator concurrency, fan-out, transport retry and bounded recovery settings; excluded from backup.';
comment on table app.sourcing_evaluation_call_permits is
  'Four migration-recreated durable Candidate-scoring call slots; admission permits at most two active slots for one Role.';
comment on table app.sourcing_run_retry_authorizations is
  'One immutable server-priced Retry-missing authorization per Run with Search milli-credit and scoring milli-USD units kept separate.';
comment on table app.sourcing_run_retry_items is
  'Exact failed evaluation attempts selected by one aggregate Run retry; callers cannot choose work IDs.';
comment on table app.sourcing_run_completion_revisions is
  'Append-only historical batch counts and checksum for each completed, closed or cancelled completion revision.';
comment on table app.sourcing_run_terminal_actions is
  'Immutable idempotency evidence for exact Close-with-failures and Cancel commands.';

revoke all privileges on function
  private.release_sourcing_evaluation_permit(uuid,bigint,uuid),
  private.initialize_sourcing_run_scoring_budget(),
  private.acquire_sourcing_evaluation_permit(uuid,bigint,bigint,uuid,integer),
  private.fence_terminal_sourcing_evaluation_projection(),
  private.prepare_sourcing_evaluation_delivery(),
  private.release_sourcing_evaluation_permit_after_settlement(),
  private.settle_sourcing_candidate_evaluation_a508(
    uuid,uuid,text,jsonb,text,jsonb,text,text
  ),
  private.sourcing_run_counts_snapshot(uuid),
  private.sourcing_run_cost_snapshot(uuid),
  private.sourcing_run_progress_checksum(uuid,bigint,bigint,app.run_status,jsonb,jsonb),
  private.insert_sourcing_run_completion_revision(uuid,app.run_status,text,text),
  private.load_sourcing_evaluation_work_admission(uuid,bigint,bigint,uuid),
  private.load_sourcing_candidate_evaluation_input(uuid,bigint,bigint,uuid),
  private.claim_sourcing_candidate_evaluation(
    uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer
  ),
  private.load_sourcing_evaluation_delivery_page(uuid,bigint,uuid,integer,uuid),
  private.reserve_sourcing_evaluation_delivery(uuid,uuid,uuid,bigint,bigint,uuid),
  private.acknowledge_sourcing_evaluation_delivery(uuid,uuid,uuid,bigint,bigint,uuid),
  private.mark_sourcing_evaluation_delivery_failed(uuid,uuid,uuid,bigint,bigint,uuid),
  private.reconcile_sourcing_run(uuid,uuid),
  private.recover_sourcing_work(integer,integer,uuid),
  private.register_sourcing_run_workflow_v2(uuid,uuid,uuid,uuid,text,uuid),
  private.load_sourcing_run_progress(uuid,uuid,uuid,uuid),
  private.load_sourcing_run_retry_quote(uuid,uuid,uuid,uuid,bigint,bigint,text),
  private.retry_sourcing_run_missing(
    uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid
  ),
  private.close_sourcing_run_with_failures(
    uuid,uuid,uuid,uuid,bigint,bigint,text,text,uuid,uuid
  ),
  private.cancel_sourcing_run(
    uuid,uuid,uuid,uuid,bigint,bigint,text,text,uuid,uuid
  ),
  private.load_sourcing_candidate_evaluation_input(uuid,bigint,uuid),
  private.claim_sourcing_candidate_evaluation(
    uuid,bigint,uuid,uuid,integer,jsonb,text,integer
  ),
  private.authorize_sourcing_evaluation_replacement(
    uuid,uuid,uuid,bigint,text,uuid,uuid
  ),
  private.authorize_sourcing_search_replacement(
    uuid,uuid,uuid,bigint,uuid,text,uuid,uuid
  ),
  private.register_sourcing_run_workflow(uuid,uuid,uuid,uuid,text,uuid)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

grant execute on function
  private.load_sourcing_candidate_evaluation_input(uuid,bigint,bigint,uuid),
  private.claim_sourcing_candidate_evaluation(
    uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer
  ),
  private.mark_sourcing_candidate_evaluation_calling(uuid,uuid,text),
  private.settle_sourcing_candidate_evaluation(
    uuid,uuid,text,jsonb,text,jsonb,text,text
  ),
  private.load_sourcing_candidate_evaluation_attempt_state(uuid,uuid),
  private.load_sourcing_evaluation_delivery_page(uuid,bigint,uuid,integer,uuid),
  private.reserve_sourcing_evaluation_delivery(uuid,uuid,uuid,bigint,bigint,uuid),
  private.acknowledge_sourcing_evaluation_delivery(uuid,uuid,uuid,bigint,bigint,uuid),
  private.mark_sourcing_evaluation_delivery_failed(uuid,uuid,uuid,bigint,bigint,uuid),
  private.reconcile_sourcing_run(uuid,uuid),
  private.recover_sourcing_work(integer,integer,uuid),
  private.register_sourcing_run_workflow_v2(uuid,uuid,uuid,uuid,text,uuid)
to provena_worker;

grant execute on function
  private.load_sourcing_run_progress(uuid,uuid,uuid,uuid),
  private.load_sourcing_run_retry_quote(uuid,uuid,uuid,uuid,bigint,bigint,text),
  private.retry_sourcing_run_missing(
    uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid
  ),
  private.close_sourcing_run_with_failures(
    uuid,uuid,uuid,uuid,bigint,bigint,text,text,uuid,uuid
  ),
  private.cancel_sourcing_run(
    uuid,uuid,uuid,uuid,bigint,bigint,text,text,uuid,uuid
  )
to provena_web;

reset search_path;
reset role;
commit;
