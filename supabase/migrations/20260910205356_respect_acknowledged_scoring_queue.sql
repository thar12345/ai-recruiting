-- Preserve acknowledged scoring deliveries while the bounded cohort queues
-- behind the two-per-Role evaluator limit. No intent, budget or provider call.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20260910205356','20260908022000',null);

create or replace function private.acknowledge_sourcing_evaluation_delivery(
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
  policy_record app.sourcing_batch_runtime_policy%rowtype;
  acknowledged_at_value timestamptz:=pg_catalog.clock_timestamp();
  queue_allowance_seconds integer;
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
  select * into policy_record from app.sourcing_batch_runtime_policy
  where singleton;
  if policy_record.singleton is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','unavailable'); end if;
  -- A successful transport handoff is queued work, not a lost delivery.
  -- Freeze enough time for this bounded registration cohort to use the Role's
  -- evaluator slots for a full lease each, plus the normal recovery interval.
  -- Unacknowledged handoffs retain the short watchdog; admitted calls retain
  -- their exact claim lease and all existing paid-call fences.
  select policy_record.recovery_after_seconds+
    ((pg_catalog.count(*)::integer+policy_record.evaluator_role_maximum-1)
      /policy_record.evaluator_role_maximum)*policy_record.claim_lease_seconds
  into queue_allowance_seconds
  from app.sourcing_evaluation_work_items cohort
  where cohort.sourcing_run_id=work_record.sourcing_run_id
    and cohort.registered_completion_revision=
      work_record.registered_completion_revision;
  update app.sourcing_evaluation_work_items work_row set
    dispatch_acknowledged_at=acknowledged_at_value,
    recovery_at=case when work_row.status in ('awaiting_prompt','pending')
        and work_row.last_claimed_delivery_ordinal is distinct from
          work_row.delivery_ordinal
      then greatest(work_row.recovery_at,acknowledged_at_value+
        pg_catalog.make_interval(secs=>queue_allowance_seconds))
      else work_row.recovery_at end,
    updated_at=pg_catalog.clock_timestamp(),
    lock_version=work_row.lock_version+1
  where work_row.id=work_record.id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','acknowledged');
end
$function$;

reset role;
commit;
