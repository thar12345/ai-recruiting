begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-789. The round job of a Role in the role_personas persona mode. The per-company round has its
-- own function, job type and doors; this migration gives the persona round the same, so a claim door
-- decides which of the two functions may run a cycle by the cycle's job run and its persona mode
-- alone, and a cycle can be claimed by exactly one of them.
--
-- 1. A job run of the new type has its own shape check, the same as the per-company round's.
-- 2. Helpers, granted to no runtime: the counts of a round, computed from rows, and the settlement of
--    the searches a round never reached.
-- 3. The door that opens a round. It pins the policy, the brief, the Role Brain version and the lessons
--    version on a queued role_personas cycle, and writes the cycle's job run, the outbox event and an
--    audit row in one transaction, after the same blockers as a per-company cycle and the brief's own
--    sources check.
-- 4. The doors that claim the round for one step: the first claim refreshes the target list as the
--    per-company claim does, and the stage lookup claim reads the lookups a step still owes. Both
--    answer not_found for a per-company cycle, and the per-company claims answer not_found for a
--    persona cycle, because each filters on its own job type.
-- 5. The door that moves a round to searching after its plan and to judging after its searches, the
--    door that closes it with its counts and its pins, and the door that dead-letters it.
-- 6. The door that reads where the persona writer stands for a round, and the web's read of a Role's
--    newest cycle, in one shape for both persona modes.
--
-- Nothing in the database opens a round: the start command of the worker does, and the sweep and the
-- next-round rules of later tickets call it.
--
-- Locks. Every door that writes takes the Company for share, the Role for no key update, the cycle for
-- update and then the cycle's job run for update, the order of the persona writer and of a persona
-- search. The per-company claim takes the cycle first and the Role after it; a persona round takes the
-- Role first so that no step of the round and no door of the persona writer can wait on each other.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_table text;
  required_function text;
  required_column text;
  claim_definition text;
  needle text;
begin
  foreach required_table in array array[
    'app.roles', 'app.companies', 'app.members', 'app.job_runs', 'app.outbox_events',
    'app.audit_events', 'app.role_brains', 'app.company_brains', 'app.client_company_stages',
    'app.autonomous_sourcing_cycles', 'app.autonomous_sourcing_settings',
    'app.autonomous_sourcing_policy_versions', 'app.autonomous_sourcing_briefs',
    'app.autonomous_sourcing_target_companies', 'app.autonomous_sourcing_company_lookups',
    'app.autonomous_sourcing_stage_lookups', 'app.autonomous_sourcing_judgement_batches',
    'app.autonomous_sourcing_role_personas', 'app.autonomous_sourcing_persona_runs',
    'app.autonomous_sourcing_cycle_role_personas', 'app.autonomous_sourcing_persona_searches',
    'app.schema_revisions']::text[] loop
    if pg_catalog.to_regclass(required_table) is null then
      raise exception 'The persona round prerequisites are missing: %.', required_table;
    end if;
  end loop;
  foreach required_function in array array[
    'private.claim_autonomous_sourcing_cycle(uuid)',
    'private.claim_autonomous_sourcing_stage_lookups(uuid, text)',
    'private.finalize_autonomous_sourcing_cycle(uuid, uuid, text)',
    'private.dead_letter_autonomous_sourcing_cycle(uuid)',
    'private.open_autonomous_sourcing_cycle(uuid, uuid, text)',
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.current_autonomous_sourcing_policy()',
    'private.autonomous_sourcing_current_learnings_version(uuid)',
    'private.select_market_target_companies(uuid)',
    'private.record_autonomous_sourcing_mentioned_sources(uuid, uuid)',
    'private.autonomous_sourcing_target_list_build_inputs_stale(uuid, uuid)',
    'private.queue_autonomous_sourcing_target_list_build(uuid, text, uuid, uuid, boolean, uuid)',
    'private.interrupt_autonomous_sourcing_lookups(uuid)',
    'private.interrupt_autonomous_sourcing_judgement_batches(uuid)',
    'private.interrupt_autonomous_sourcing_persona_searches(uuid, boolean)',
    'private.not_send_autonomous_sourcing_persona_search(uuid, text)',
    'private.draw_autonomous_sourcing_reject_sample(uuid, timestamptz)',
    'private.autonomous_sourcing_company_text(text)',
    'private.autonomous_sourcing_stage_pending(uuid)',
    'private.autonomous_sourcing_target_is_excluded(uuid, uuid)',
    'private.begin_autonomous_sourcing_target_lookup(uuid, uuid, uuid, text)',
    'private.release_autonomous_sourcing_cycle(uuid, uuid)',
    'private.fail_autonomous_sourcing_cycle(uuid, uuid, text)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The persona round prerequisites are missing: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'app.autonomous_sourcing_cycles.persona_mode',
    'app.autonomous_sourcing_cycles.brief_id',
    'app.autonomous_sourcing_cycles.persona_searches_planned_at',
    'app.autonomous_sourcing_persona_searches.returned_count',
    'app.autonomous_sourcing_persona_searches.drop_counts_json',
    'app.autonomous_sourcing_persona_searches.profiles_found',
    'app.autonomous_sourcing_persona_searches.claim_token',
    'app.autonomous_sourcing_persona_runs.cycle_id',
    'app.autonomous_sourcing_persona_runs.failure_reason',
    'app.autonomous_sourcing_cycle_role_personas.variants_skipped_low_yield',
    'app.autonomous_sourcing_cycle_role_personas.duplicates_skipped']::text[] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = pg_catalog.to_regclass(
          pg_catalog.regexp_replace(required_column, '\.[^.]+$', ''))
        and attribute_row.attname = pg_catalog.regexp_replace(required_column, '^.*\.', '')
        and not attribute_row.attisdropped)
    then
      raise exception 'The persona round prerequisites are missing: %.', required_column;
    end if;
  end loop;

  -- The first claim of a persona round copies the per-company claim's refresh of the target list. A
  -- later change to the live body fails this migration instead of letting the two drift apart.
  claim_definition := pg_catalog.pg_get_functiondef(
    'private.claim_autonomous_sourcing_cycle(uuid)'::pg_catalog.regprocedure);
  foreach needle in array array[
    'private.interrupt_autonomous_sourcing_lookups(',
    'private.autonomous_sourcing_company_text(',
    'on conflict (role_id, source_key) where source_group = ''mentioned''',
    'private.record_autonomous_sourcing_mentioned_sources(',
    'private.autonomous_sourcing_target_list_build_inputs_stale(',
    'private.queue_autonomous_sourcing_target_list_build(',
    'private.select_market_target_companies(']::text[] loop
    if pg_catalog.strpos(claim_definition, needle) = 0 then
      raise exception 'The per-company claim no longer contains %.', needle;
    end if;
  end loop;

  foreach required_function in array array[
    'private.autonomous_sourcing_persona_cycle_counts(uuid)',
    'private.not_reach_autonomous_sourcing_persona_searches(uuid)',
    'private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid)',
    'private.claim_autonomous_sourcing_persona_cycle(uuid, boolean)',
    'private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text)',
    'private.move_autonomous_sourcing_persona_cycle_stage(uuid, uuid, text)',
    'private.finalize_autonomous_sourcing_persona_cycle(uuid, uuid, text)',
    'private.dead_letter_autonomous_sourcing_persona_cycle(uuid)',
    'private.load_autonomous_sourcing_persona_cycle_writer(uuid)',
    'private.load_autonomous_sourcing_cycle_panel(uuid, uuid, uuid)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is not null then
      raise exception 'The persona round already exists: %.', required_function;
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.job_runs'::pg_catalog.regclass
      and constraint_row.conname = 'job_runs_autonomous_sourcing_persona_cycle_shape_check')
  then
    raise exception 'The persona round job run check already exists.';
  end if;
  if exists (
    select 1 from app.job_runs as job_run_row
    where job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1')
  then
    raise exception 'A job run of the persona round already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The job run of a persona round
-- ---------------------------------------------------------------------------

alter table app.job_runs
  add constraint job_runs_autonomous_sourcing_persona_cycle_shape_check
  check (
    job_type <> 'run-autonomous-sourcing-persona-cycle-v1'
    or (workload_lane = 'bulk'
      and subject_type = 'autonomous_sourcing_cycle'
      and trigger_kind is null
      and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing'::app.work_status) = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_autonomous_sourcing_persona_cycle_shape_check;

-- ---------------------------------------------------------------------------
-- 2. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

create function private.autonomous_sourcing_persona_cycle_counts(p_cycle_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'personasUsed', (
      select pg_catalog.count(*)::integer
      from app.autonomous_sourcing_cycle_role_personas as persona_row
      where persona_row.cycle_id = p_cycle_id and persona_row.plan_status = 'planned'),
    'searchesPlanned', (
      select pg_catalog.count(*)::integer
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = p_cycle_id
        and search_row.failure_reason is distinct from 'query_refused'),
    'searchesSent', (
      select pg_catalog.count(*)::integer
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = p_cycle_id
        and search_row.status in ('dispatched', 'persisted', 'failed', 'ambiguous')),
    'searchesNotSent', (
      select pg_catalog.count(*)::integer
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = p_cycle_id and search_row.status = 'not_sent'
        and search_row.failure_reason is distinct from 'query_refused'),
    'searchesSkipped', (
      select coalesce(pg_catalog.sum(
        persona_row.variants_skipped_low_yield + persona_row.duplicates_skipped), 0)::integer
      from app.autonomous_sourcing_cycle_role_personas as persona_row
      where persona_row.cycle_id = p_cycle_id),
    'profilesFound', (
      select coalesce(pg_catalog.sum(search_row.returned_count), 0)::integer
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = p_cycle_id and search_row.status = 'persisted'),
    'dropped', (
      select pg_catalog.jsonb_build_object(
        'quarantined', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'quarantined')::integer), 0)::integer,
        'employer', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'employer')::integer), 0)::integer,
        'excludedEmployer', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'excludedEmployer')::integer), 0)::integer,
        'title', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'title')::integer), 0)::integer,
        'location', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'location')::integer), 0)::integer,
        'experience', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'experience')::integer), 0)::integer,
        'tenure', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'tenure')::integer), 0)::integer,
        'pastEmployer', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'pastEmployer')::integer), 0)::integer,
        'education', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'education')::integer), 0)::integer,
        'suppressed', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'suppressed')::integer), 0)::integer,
        'pipeline', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'pipeline')::integer), 0)::integer,
        'duplicate', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'duplicate')::integer), 0)::integer,
        'identityConflict', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'identityConflict')::integer), 0)::integer,
        'redactedProfile', coalesce(pg_catalog.sum(
          (search_row.drop_counts_json ->> 'redactedProfile')::integer), 0)::integer)
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = p_cycle_id and search_row.status = 'persisted'),
    'stored', (
      select coalesce(pg_catalog.sum(search_row.profiles_found), 0)::integer
      from app.autonomous_sourcing_persona_searches as search_row
      where search_row.cycle_id = p_cycle_id and search_row.status = 'persisted'),
    'personaRun', (
      select pg_catalog.jsonb_build_object(
        'status', run_row.status, 'failureReason', run_row.failure_reason)
      from app.autonomous_sourcing_persona_runs as run_row
      where run_row.cycle_id = p_cycle_id
      order by run_row.created_at desc, run_row.id desc
      limit 1));
$function$;

create function private.not_reach_autonomous_sourcing_persona_searches(p_cycle_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  planned record;
  settled_count integer := 0;
begin
  for planned in
    select search_row.id
    from app.autonomous_sourcing_persona_searches as search_row
    where search_row.cycle_id = p_cycle_id and search_row.status = 'planned'
    order by search_row.plan_ordinal
    for update
  loop
    perform private.not_send_autonomous_sourcing_persona_search(planned.id, 'not_reached');
    settled_count := settled_count + 1;
  end loop;
  return settled_count;
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. The door that opens a round
-- ---------------------------------------------------------------------------

-- The same request key with the same Role, brief and trigger replays the round it opened. The Role's
-- Company and Role rows are taken before anything is read, the order of the persona writer, so two
-- opens of one Role serialise on the Role and the second finds the first's cycle. The settings row is
-- taken for share, so a switch-off that got there first is seen and one that comes after waits for
-- this transaction, and the pin trigger of the cycle reads the same row.
create function private.open_autonomous_sourcing_persona_cycle(
  p_role_id uuid,
  p_brief_id uuid,
  p_trigger text,
  p_requested_by_member_id uuid,
  p_request_key uuid,
  p_correlation_id uuid
)
returns table (outcome text, cycle_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_company_id uuid;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  brief_record app.autonomous_sourcing_briefs%rowtype;
  existing_job_run app.job_runs%rowtype;
  stage_lock_version bigint;
  refusal text;
  opened_time timestamptz := pg_catalog.transaction_timestamp();
  next_number integer;
  learnings_version uuid;
  created_cycle_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  violated_constraint text;
begin
  if p_role_id is null or p_brief_id is null or p_trigger is null
    or p_request_key is null or p_correlation_id is null
    or p_trigger not in ('switch_on', 'threshold', 'manual', 'auto_start')
    or (p_trigger = 'manual') is distinct from (p_requested_by_member_id is not null)
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;
  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = p_role_id;
  if role_company_id is null then
    return query select 'role_not_found'::text, null::uuid;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id
  for no key update;

  select job_run_row.* into existing_job_run
  from app.job_runs as job_run_row
  where job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
    and job_run_row.idempotency_key = p_request_key::text
    and job_run_row.attempt_number = 1;
  if existing_job_run.id is not null then
    if existing_job_run.input_json ->> 'roleId' = p_role_id::text
      and existing_job_run.input_json ->> 'briefId' = p_brief_id::text
      and existing_job_run.input_json ->> 'trigger' = p_trigger
    then
      return query select 'replayed'::text, existing_job_run.subject_id;
    else
      return query select 'idempotency_conflict'::text, null::uuid;
    end if;
    return;
  end if;

  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_company_id
  for share;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for share;
  if settings_record.role_id is null or settings_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::uuid;
    return;
  end if;

  refusal := private.autonomous_sourcing_cycle_blocker(p_role_id);
  if refusal is not null then
    return query select refusal, null::uuid;
    return;
  end if;
  if p_requested_by_member_id is not null and not exists (
    select 1 from app.members as member_row
    where member_row.id = p_requested_by_member_id
      and member_row.status = 'active'::app.member_status)
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  -- A brief is a snapshot of the Brains and the client's stage. The round is opened only on a brief
  -- of this Role that still matches the sources it was read from; otherwise the start command
  -- snapshots again.
  select brief_row.* into brief_record from app.autonomous_sourcing_briefs as brief_row
  where brief_row.id = p_brief_id and brief_row.role_id = p_role_id;
  select stage_row.lock_version into stage_lock_version
  from app.client_company_stages as stage_row
  where stage_row.company_id = role_company_id
  for share;
  if brief_record.id is null
    or brief_record.role_brain_version_id is distinct from brain_record.current_version_id
    or brief_record.role_brain_version_id is distinct from brain_record.latest_approved_version_id
    or brief_record.company_brain_version_id is distinct from company_brain_record.current_version_id
    or brief_record.client_stage_lock_version is distinct from stage_lock_version
  then
    return query select 'brief_stale'::text, null::uuid;
    return;
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();
  learnings_version := private.autonomous_sourcing_current_learnings_version(p_role_id);

  begin
    select coalesce(pg_catalog.max(cycle_row.cycle_number), 0) + 1 into next_number
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id;

    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id, causation_id
    ) values (
      created_outbox_id, 'autonomous_sourcing_cycle', created_cycle_id,
      'provena/autonomous-sourcing-persona-cycle.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', p_correlation_id,
        'causationId', null,
        'outboxEventId', created_outbox_id,
        'companyId', role_company_id,
        'roleId', p_role_id,
        'candidacyId', null,
        'recordId', created_cycle_id),
      1,
      'autonomous-sourcing-persona-cycle.requested.v1:' || created_cycle_id::text,
      p_correlation_id,
      null
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id,
      workflow_outbox_event_id
    ) values (
      created_job_run_id, 'run-autonomous-sourcing-persona-cycle-v1', 'bulk',
      'autonomous_sourcing_cycle', created_cycle_id, 'pending'::app.work_status,
      1, p_request_key::text,
      pg_catalog.jsonb_build_object(
        'cycleId', created_cycle_id,
        'roleId', p_role_id,
        'companyId', role_company_id,
        'policyVersionId', policy_record.id,
        'roleBrainVersionId', brain_record.latest_approved_version_id,
        'briefId', p_brief_id,
        'learningsVersionId', learnings_version,
        'trigger', p_trigger),
      p_correlation_id,
      created_outbox_id
    );
    insert into app.autonomous_sourcing_cycles (
      id, role_id, cycle_number, status, trigger, policy_version_id,
      role_brain_version_id, job_run_id, requested_by_member_id,
      learnings_version_id, persona_mode, brief_id
    ) values (
      created_cycle_id, p_role_id, next_number, 'queued', p_trigger,
      policy_record.id, brain_record.latest_approved_version_id,
      created_job_run_id,
      coalesce(p_requested_by_member_id, settings_record.enabled_changed_by_member_id),
      learnings_version, 'role_personas', p_brief_id
    );
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'autonomous_sourcing_cycles_one_open_key' then
      raise;
    end if;
    return query select 'cycle_active'::text, null::uuid;
    return;
  end;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json,
    occurred_at
  ) values (
    'autonomous_sourcing.cycle_requested', 'autonomous_sourcing_cycle',
    created_cycle_id, 'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'cycleNumber', next_number,
      'policyVersionId', policy_record.id,
      'roleBrainVersionId', brain_record.latest_approved_version_id,
      'briefId', p_brief_id,
      'learningsVersionId', learnings_version,
      'trigger', p_trigger,
      'personaMode', 'role_personas'),
    opened_time
  );
  return query select 'opened'::text, created_cycle_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. The doors that claim a round for one step
-- ---------------------------------------------------------------------------

-- The claim of the first step and of every step after it: the same lease as the per-company claim
-- (660 seconds, held on the cycle's job run), the same answers, and a job type and mode filter of
-- its own. A lapsed holder's dispatched work is settled and never sent again: lookups and stage
-- lookups, every dispatched persona search (a step cannot outlive the lease, so one still
-- dispatched belongs to a dead holder) and claimed judgement batches. The first claim of a queued
-- round refreshes the target list exactly as the per-company claim does, unless the caller asks for
-- a claim that only holds the lease (p_refresh_targets false), which a round whose gate is off uses
-- to close without writing a target, queueing a build or choosing a market company.
create function private.claim_autonomous_sourcing_persona_cycle(
  p_cycle_id uuid,
  p_refresh_targets boolean
)
returns table (
  outcome text,
  cycle_id uuid,
  role_id uuid,
  company_id uuid,
  claim_token uuid,
  lease_expires_at timestamptz,
  pending_lookups_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
-- The conflict target of the target insert names role_id, which is also an output
-- column of this function; every other reference below is qualified.
#variable_conflict use_column
declare
  cycle_role_id uuid;
  role_company_id uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  pending_lookups jsonb;
  -- The Role Brain generator keeps at most 50 target companies, so a cycle
  -- reads no more.
  maximum_targets constant integer := 50;
begin
  if p_cycle_id is null or p_refresh_targets is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select cycle_row.role_id, role_row.company_id into cycle_role_id, role_company_id
  from app.autonomous_sourcing_cycles as cycle_row
  join app.roles as role_row on role_row.id = cycle_row.role_id
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null or cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_cycle'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  if cycle_record.status not in ('queued', 'planning', 'searching', 'judging')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, cycle_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, cycle_record.id, null::uuid, null::uuid,
      null::uuid, job_run_record.lease_expires_at, null::jsonb;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left dispatching is not
  -- sent again.
  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_persona_searches(cycle_record.id, false);
  perform private.interrupt_autonomous_sourcing_judgement_batches(cycle_record.id);

  if cycle_record.status = 'queued' and p_refresh_targets then
    insert into app.autonomous_sourcing_target_companies as target_row (
      role_id, provider, name, source_group, source_text, source_key,
      mentioned_in_role_brain_version_id, rank, status
    )
    select
      cycle_record.role_id, 'exa',
      pg_catalog.left(listed.company_text, 300), 'mentioned',
      pg_catalog.left(listed.company_text, 1000), listed.company_key,
      cycle_record.role_brain_version_id,
      (pg_catalog.row_number() over (order by listed.ordinal))::integer,
      'pending_lookup'
    from (
      select first_item.company_key, first_item.company_text, first_item.ordinal
      from (
        select distinct on (item_text.company_key)
          item_text.company_key, item_text.company_text, item_text.ordinal
        from (
          select
            item_row.ordinal,
            private.autonomous_sourcing_company_text(item_row.display_text) as company_text,
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              pg_catalog.lower(
                private.autonomous_sourcing_company_text(item_row.display_text)),
              'UTF8'), 'sha256'), 'hex') as company_key
          from app.role_brain_items as item_row
          where item_row.role_brain_version_id = cycle_record.role_brain_version_id
            and item_row.section = 'target_company'
        ) as item_text
        where item_text.company_text <> ''
        order by item_text.company_key, item_text.ordinal
      ) as first_item
      order by first_item.ordinal
      limit maximum_targets
    ) as listed
    on conflict (role_id, source_key) where source_group = 'mentioned' do update set
      mentioned_in_role_brain_version_id = excluded.mentioned_in_role_brain_version_id,
      rank = excluded.rank,
      lock_version = target_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp();

    perform private.record_autonomous_sourcing_mentioned_sources(
      cycle_record.role_id, cycle_record.role_brain_version_id);

    if private.autonomous_sourcing_target_list_build_inputs_stale(
      cycle_record.role_id, cycle_record.role_brain_version_id) then
      perform private.queue_autonomous_sourcing_target_list_build(
        cycle_record.role_id, 'inputs_changed', null, job_run_record.correlation_id,
        false, cycle_record.role_brain_version_id);
    end if;

    -- Fitting market companies join the list in the claim that opens the cycle, under the cycle's
    -- lock and the job run's, so a retried claim finds the cycle planning and adds none.
    perform private.select_market_target_companies(cycle_record.id);

    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'planning',
      started_at = pg_catalog.transaction_timestamp(),
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = cycle_record.id;
    cycle_record.status := 'planning';
  end if;

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;

  -- Only a round that is still building its target list has lookups to make.
  if cycle_record.status = 'planning' then
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'targetCompanyId', target_row.id,
        'queryText', pg_catalog.left(
          private.autonomous_sourcing_company_text(target_row.source_text), 200))
      order by target_row.rank, target_row.id), '[]'::jsonb)
    into pending_lookups
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = cycle_record.role_id
      and target_row.source_group = 'mentioned'
      and target_row.mentioned_in_role_brain_version_id = cycle_record.role_brain_version_id
      and target_row.status = 'pending_lookup'
      and not target_row.excluded
      and not private.autonomous_sourcing_target_is_excluded(
        cycle_record.role_id, target_row.id)
      and not exists (
        select 1 from app.autonomous_sourcing_company_lookups as lookup_row
        where lookup_row.target_company_id = target_row.id
          and lookup_row.status <> 'not_sent');
  else
    pending_lookups := '[]'::jsonb;
  end if;

  return query select 'claimed'::text, cycle_record.id, cycle_record.role_id,
    role_company_id, new_claim_token, new_lease_expires_at, pending_lookups;
end
$function$;

-- The claim of a step that reads or resolves the stage of companies: the targets of the list before
-- the plan, and the employers of the people the searches found after it.
create function private.claim_autonomous_sourcing_persona_cycle_stage_lookups(
  p_cycle_id uuid,
  p_scope text
)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  pending_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_role_id uuid;
  role_company_id uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  pending_lookups jsonb;
begin
  if p_cycle_id is null or p_scope is null or p_scope not in ('targets', 'employers') then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select cycle_row.role_id, role_row.company_id into cycle_role_id, role_company_id
  from app.autonomous_sourcing_cycles as cycle_row
  join app.roles as role_row on role_row.id = cycle_row.role_id
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null or cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
    and job_run_row.subject_type = 'autonomous_sourcing_cycle'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  if cycle_record.status not in ('planning', 'searching', 'judging')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at,
      null::jsonb;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is settled and never sent again.
  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_persona_searches(cycle_record.id, false);
  perform private.interrupt_autonomous_sourcing_judgement_batches(cycle_record.id);

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'kind', pending.kind,
      'providerCompanyId', pending.provider_company_id,
      'queryText', pending.query_text,
      'domain', pending.domain)
    order by pending.list_position), '[]'::jsonb)
  into pending_lookups
  from private.autonomous_sourcing_stage_pending(cycle_record.id) as pending
  where pending.scope = p_scope;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    pending_lookups;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. The doors that move, close and dead-letter a round
-- ---------------------------------------------------------------------------

-- Moves a claimed round to searching after its plan was saved, or to judging when its searches are
-- over. Going to judging settles every search the round never sent as not sent and not reached, at
-- no cost, and is refused while a search is still in the air.
create function private.move_autonomous_sourcing_persona_cycle_stage(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_to_status text
)
returns table (outcome text, status text, not_reached_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  cycle_role_id uuid;
  role_company_id uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  settled_count integer;
begin
  if p_cycle_id is null or p_claim_token is null or p_to_status is null
    or p_to_status not in ('searching', 'judging')
  then
    return query select 'invalid_request'::text, null::text, null::integer;
    return;
  end if;
  select cycle_row.role_id, role_row.company_id into cycle_role_id, role_company_id
  from app.autonomous_sourcing_cycles as cycle_row
  join app.roles as role_row on role_row.id = cycle_row.role_id
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'not_found'::text, null::text, null::integer;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null or cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_found'::text, null::text, null::integer;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::text, null::integer;
    return;
  end if;

  if job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
    or cycle_record.status in ('completed', 'failed')
  then
    return query select 'stale'::text, null::text, null::integer;
    return;
  end if;
  if cycle_record.status = 'queued' then
    return query select 'invalid_state'::text, cycle_record.status, null::integer;
    return;
  end if;

  if p_to_status = 'searching' then
    if cycle_record.status in ('searching', 'judging') then
      return query select 'unchanged'::text, cycle_record.status, 0;
      return;
    end if;
    if cycle_record.persona_searches_planned_at is null then
      return query select 'not_planned'::text, cycle_record.status, null::integer;
      return;
    end if;
    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'searching',
      lock_version = cycle_row.lock_version + 1
    where cycle_row.id = cycle_record.id;
    return query select 'moved'::text, 'searching'::text, 0;
    return;
  end if;

  if cycle_record.status = 'judging' then
    return query select 'unchanged'::text, cycle_record.status, 0;
    return;
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_persona_searches as search_row
    where search_row.cycle_id = cycle_record.id and search_row.status = 'dispatched'
  ) or exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists (
    select 1 from app.autonomous_sourcing_stage_lookups as stage_row
    where stage_row.cycle_id = cycle_record.id and stage_row.status = 'dispatching'
  ) then
    return query select 'invalid_state'::text, cycle_record.status, null::integer;
    return;
  end if;
  settled_count := private.not_reach_autonomous_sourcing_persona_searches(cycle_record.id);
  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'judging',
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;
  return query select 'moved'::text, 'judging'::text, settled_count;
end
$function$;

-- Closes a claimed round as completed with its stop reason. The counts of the round are frozen on the
-- job run with its cost, its stop reason and what it pinned, and on the audit row, which is how the
-- round records them: a persona round has no table of its own for them.
create function private.finalize_autonomous_sourcing_persona_cycle(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_stop_reason text
)
returns table (outcome text, counts_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_role_id uuid;
  role_company_id uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  counted jsonb;
  pins jsonb;
  finished_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null or p_claim_token is null
    or (p_stop_reason is not null and p_stop_reason not in (
      'not_enabled', 'role_inactive', 'cycle_cap_reached', 'monthly_cap_reached',
      'provider_rate_limited', 'provider_unavailable', 'lookup_budget_exhausted',
      'persona_prompt_unavailable', 'persona_agent_unavailable',
      'persona_budget_exhausted', 'sourcing_search_active', 'search_budget_exhausted',
      'judge_prompt_unavailable', 'judge_unavailable', 'judge_budget_exhausted'))
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select cycle_row.role_id, role_row.company_id into cycle_role_id, role_company_id
  from app.autonomous_sourcing_cycles as cycle_row
  join app.roles as role_row on role_row.id = cycle_row.role_id
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'stale'::text, null::jsonb;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null or cycle_record.persona_mode <> 'role_personas' then
    return query select 'stale'::text, null::jsonb;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
  for update;
  if job_run_record.id is null then
    return query select 'stale'::text, null::jsonb;
    return;
  end if;

  if cycle_record.status = 'completed' then
    return query select 'replayed'::text,
      private.autonomous_sourcing_persona_cycle_counts(cycle_record.id);
    return;
  end if;
  if cycle_record.status not in ('queued', 'planning', 'searching', 'judging')
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::jsonb;
    return;
  end if;

  if exists (
    select 1 from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = cycle_record.id and lookup_row.status = 'dispatching'
  ) or exists (
    select 1 from app.autonomous_sourcing_stage_lookups as stage_row
    where stage_row.cycle_id = cycle_record.id and stage_row.status = 'dispatching'
  ) or exists (
    select 1 from app.autonomous_sourcing_persona_searches as search_row
    where search_row.cycle_id = cycle_record.id and search_row.status = 'dispatched'
  ) or exists (
    select 1 from app.autonomous_sourcing_judgement_batches as batch_row
    where batch_row.cycle_id = cycle_record.id and batch_row.status = 'claimed'
  ) then
    return query select 'invalid_state'::text, null::jsonb;
    return;
  end if;

  -- A search the round never got to is on record as not sent and not reached.
  perform private.not_reach_autonomous_sourcing_persona_searches(cycle_record.id);

  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'completed',
    stop_reason = p_stop_reason,
    completed_at = finished_time,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;

  perform private.draw_autonomous_sourcing_reject_sample(cycle_record.id, finished_time);

  counted := private.autonomous_sourcing_persona_cycle_counts(cycle_record.id);
  pins := pg_catalog.jsonb_build_object(
    'policyVersionId', cycle_record.policy_version_id,
    'roleBrainVersionId', cycle_record.role_brain_version_id,
    'learningsVersionId', cycle_record.learnings_version_id,
    'briefId', cycle_record.brief_id);

  update app.job_runs as job_run_row set
    status = 'succeeded'::app.work_status,
    output_summary_json = counted || pg_catalog.jsonb_build_object(
      'costMicroUsd', cycle_record.cost_micro_usd,
      'stopReason', p_stop_reason,
      'pins', pins),
    completed_at = finished_time,
    heartbeat_at = finished_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_completed', 'autonomous_sourcing_cycle',
    cycle_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    counted || pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number,
      'personaMode', 'role_personas',
      'costMicroUsd', cycle_record.cost_micro_usd,
      'stopReason', p_stop_reason,
      'pins', pins),
    finished_time
  );

  return query select 'completed'::text, counted;
end
$function$;

-- The retries-exhausted state of a persona round: a live lease is waited out, then everything a dead
-- holder left in the air is settled, the searches never sent are not reached, and the round fails.
create function private.dead_letter_autonomous_sourcing_persona_cycle(p_cycle_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_role_id uuid;
  role_company_id uuid;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  job_run_record app.job_runs%rowtype;
  dead_lettered_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select cycle_row.role_id, role_row.company_id into cycle_role_id, role_company_id
  from app.autonomous_sourcing_cycles as cycle_row
  join app.roles as role_row on role_row.id = cycle_row.role_id
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = cycle_role_id
  for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id
  for update;
  if cycle_record.id is null or cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = cycle_record.job_run_id
    and job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_run_record.lease_expires_at;
    return;
  end if;

  perform private.interrupt_autonomous_sourcing_lookups(cycle_record.id);
  perform private.interrupt_autonomous_sourcing_persona_searches(cycle_record.id, false);
  perform private.interrupt_autonomous_sourcing_judgement_batches(cycle_record.id);
  perform private.not_reach_autonomous_sourcing_persona_searches(cycle_record.id);

  update app.autonomous_sourcing_cycles as cycle_row set
    status = 'failed',
    failure_reason = 'workflow_retries_exhausted',
    completed_at = dead_lettered_time,
    lock_version = cycle_row.lock_version + 1
  where cycle_row.id = cycle_record.id;
  perform private.draw_autonomous_sourcing_reject_sample(
    cycle_record.id, dead_lettered_time);

  update app.job_runs as job_run_row set
    status = 'dead_lettered'::app.work_status,
    error_code = 'workflow_retries_exhausted',
    completed_at = dead_lettered_time,
    heartbeat_at = dead_lettered_time,
    claim_token = null,
    lease_expires_at = null
  where job_run_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'autonomous_sourcing.cycle_dead_lettered', 'autonomous_sourcing_cycle',
    cycle_record.id, 'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number,
      'personaMode', 'role_personas'),
    dead_lettered_time
  );
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The reads
-- ---------------------------------------------------------------------------

-- Where the persona writer stands for a round, which the round waits on before it plans. The writer is
-- asked for by the upkeep and runs in a function of its own, so the round only reads: `writing` while
-- any run of the Role is open, whichever round asked for it, then the newest run the round's own
-- upkeep asked for. It locks nothing and writes nothing.
create function private.load_autonomous_sourcing_persona_cycle_writer(p_cycle_id uuid)
returns table (
  outcome text,
  state text,
  run_id uuid,
  failure_reason text,
  active_persona_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cycle_role_id uuid;
  cycle_mode text;
  active_count integer;
  run_record app.autonomous_sourcing_persona_runs%rowtype;
begin
  if p_cycle_id is null then
    return query select 'invalid_request'::text, null::text, null::uuid, null::text,
      null::integer;
    return;
  end if;
  select cycle_row.role_id, cycle_row.persona_mode into cycle_role_id, cycle_mode
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  if cycle_role_id is null or cycle_mode <> 'role_personas' then
    return query select 'not_found'::text, null::text, null::uuid, null::text,
      null::integer;
    return;
  end if;
  select pg_catalog.count(*)::integer into active_count
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.role_id = cycle_role_id and persona_row.status = 'active';

  select run_row.* into run_record
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = cycle_role_id and run_row.status = 'writing'
  order by run_row.created_at desc, run_row.id desc
  limit 1;
  if run_record.id is not null then
    return query select 'loaded'::text, 'writing'::text, run_record.id, null::text,
      active_count;
    return;
  end if;
  select run_row.* into run_record
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.cycle_id = p_cycle_id
  order by run_row.created_at desc, run_row.id desc
  limit 1;
  if run_record.id is null then
    return query select 'loaded'::text, 'none'::text, null::uuid, null::text,
      active_count;
    return;
  end if;
  return query select 'loaded'::text, run_record.status, run_record.id,
    run_record.failure_reason, active_count;
end
$function$;

-- The cycle panel of a Role: its newest cycle in one shape for both persona modes, so a screen does
-- not branch on how the round is run. The counts are discriminated by the mode the cycle opened in.
create function private.load_autonomous_sourcing_cycle_panel(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, panel_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  counts_value jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status)
  then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if p_role_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
  order by cycle_row.cycle_number desc
  limit 1;
  if cycle_record.id is null then
    return query select 'loaded'::text, null::jsonb;
    return;
  end if;

  if cycle_record.persona_mode = 'role_personas' then
    counts_value := pg_catalog.jsonb_build_object('mode', 'role_personas')
      || private.autonomous_sourcing_persona_cycle_counts(cycle_record.id);
  else
    counts_value := pg_catalog.jsonb_build_object(
      'mode', 'per_company',
      'companiesPlanned', cycle_record.companies_planned,
      'searchesCount', cycle_record.searches_count,
      'profilesFound', cycle_record.profiles_found,
      'judgedCount', cycle_record.judged_count,
      'queuedCount', cycle_record.queued_count);
  end if;
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'cycleId', cycle_record.id,
    'cycleNumber', cycle_record.cycle_number,
    'personaMode', cycle_record.persona_mode,
    'status', cycle_record.status,
    'trigger', cycle_record.trigger,
    'stopReason', cycle_record.stop_reason,
    'failureReason', cycle_record.failure_reason,
    'costMicroUsd', cycle_record.cost_micro_usd,
    'createdAt', cycle_record.created_at,
    'startedAt', cycle_record.started_at,
    'completedAt', cycle_record.completed_at,
    'pins', pg_catalog.jsonb_build_object(
      'policyVersionId', cycle_record.policy_version_id,
      'roleBrainVersionId', cycle_record.role_brain_version_id,
      'learningsVersionId', cycle_record.learnings_version_id,
      'briefId', cycle_record.brief_id),
    'counts', counts_value);
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments
-- ---------------------------------------------------------------------------

comment on constraint job_runs_autonomous_sourcing_persona_cycle_shape_check on app.job_runs is
  'PRO-789. A persona round''s job run is a bulk job on an autonomous sourcing cycle, written with its outbox event, attempt 1, and it holds a claim token exactly while it is processing.';

comment on function private.autonomous_sourcing_persona_cycle_counts(uuid) is
  'PRO-789. Helper, granted to no runtime. The counts of a persona round computed from rows: personas planned, searches planned (a refused text is not one), sent, not sent and skipped, people returned, the drops of the code check and the store by reason, people stored and the newest writer run of the round or null. Exact keys, whole numbers only.';

comment on function private.not_reach_autonomous_sourcing_persona_searches(uuid) is
  'PRO-789. Helper, granted to no runtime. Settles every planned persona search of a cycle as not sent and not reached at no cost, under the search row locks, and returns how many it settled.';

comment on function private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid) is
  'PRO-789. Worker only. Opens a round of a role_personas Role: invalid_request for a null argument, a trigger outside switch_on, threshold, manual and auto_start, a manual trigger without a member or another trigger with one, or a member that is not active; role_not_found; then the Company and Role rows are taken, and the same request key with the same Role, brief and trigger replays the round it opened while another input under that key is an idempotency_conflict; the Role Brain, Company Brain and settings are taken for share; not_role_personas for a Role in another mode; then the refusal of the per-company start (not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, client_stage_unknown, seniority_band_missing, cycle_active, sourcing_search_active, monthly_cap_reached, no_target_companies); brief_stale unless the brief is this Role''s and names the Role Brain, Company Brain and client stage lock version that are current. An accepted request writes, in one transaction, the outbox event, the job run keyed by the request key, the queued cycle with the brief, the current policy and the current lessons version pinned, and an audit row. Closed outcomes: opened, replayed, idempotency_conflict, invalid_request, role_not_found, not_role_personas, brief_stale, not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, client_stage_unknown, seniority_band_missing, cycle_active, sourcing_search_active, monthly_cap_reached, no_target_companies.';

comment on function private.claim_autonomous_sourcing_persona_cycle(uuid, boolean) is
  'PRO-789. Worker only. Claims a persona round for one step under a 660 second lease on its job run, which must be of the persona round''s job type and the cycle opened in the role_personas mode, else not_found; stale for an ended round; busy under a live lease. A lapsed holder''s dispatched lookups, persona searches and claimed judgement batches are settled and never sent again. The first claim of a queued round refreshes the target list as the per-company claim does and moves it to planning unless the caller passes false for p_refresh_targets, which holds the lease and writes nothing else. Pending lookups are listed while the round is planning. Closed outcomes: claimed, busy, stale, not_found.';

comment on function private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text) is
  'PRO-789. Worker only. Claims a persona round for a step of stage lookups of the targets or the employers, with the same fence, lease and interrupts as the round''s first claim, for a round in planning, searching or judging. Closed outcomes: claimed, busy, stale, not_found.';

comment on function private.move_autonomous_sourcing_persona_cycle_stage(uuid, uuid, text) is
  'PRO-789. Worker only. Moves a claimed persona round to searching or judging: invalid_request for a null argument or another target; not_found for a cycle that is not a persona round; stale unless the claim token is the current one and the lease is live; invalid_state for a round that is still queued; unchanged when the round is already at or past the target; not_planned when the move to searching comes before the search plan was saved; invalid_state when the move to judging finds a search or lookup in the air. Moving to judging settles every planned search as not sent and not reached and returns how many. Closed outcomes: moved, unchanged, not_planned, invalid_state, stale, not_found, invalid_request.';

comment on function private.finalize_autonomous_sourcing_persona_cycle(uuid, uuid, text) is
  'PRO-789. Worker only. Closes a claimed persona round as completed with a stop reason from the cycles'' stop reason check, or none: invalid_request for a null argument or another stop reason; stale for a cycle that is not a persona round or one that is not open under the current claim; replayed for a completed round; invalid_state while a lookup, a stage lookup, a persona search or a judgement batch is in the air. It settles the planned searches as not sent and not reached, draws the reject sample, freezes the counts, the cost, the stop reason and the pins on the job run, and writes an audit row. Closed outcomes: completed, replayed, invalid_state, stale, invalid_request.';

comment on function private.dead_letter_autonomous_sourcing_persona_cycle(uuid) is
  'PRO-789. Worker only. The retries-exhausted state of a persona round: not_found for a cycle that is not a persona round, replayed for an ended job run, busy with the lease end while a claim is live. Otherwise it settles what a dead holder left in the air, settles the planned searches as not reached, fails the round with workflow_retries_exhausted, draws the reject sample, dead-letters the job run and writes an audit row. Closed outcomes: dead_lettered, replayed, busy, not_found.';

comment on function private.load_autonomous_sourcing_persona_cycle_writer(uuid) is
  'PRO-789. Worker only, stable, locks nothing. Where the persona writer stands for a persona round: invalid_request for a null argument, not_found for a cycle that is not a persona round, otherwise loaded with state writing while any run of the Role is open, completed or failed for the newest run the round''s upkeep asked for (with the failure reason of a failed run), or none, and the number of the Role''s active personas. Closed outcomes: loaded, not_found, invalid_request.';

comment on function private.load_autonomous_sourcing_cycle_panel(uuid, uuid, uuid) is
  'PRO-789. Web only, stable. The newest cycle of a Role in one shape for both persona modes, with its pins and counts: actor_forbidden unless the pair is an active Member, invalid_request for a null Role, role_not_found, otherwise loaded with the panel or null for a Role with no cycle. Closed outcomes: loaded, actor_forbidden, role_not_found, invalid_request.';

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_persona_cycle_counts(uuid),
  private.not_reach_autonomous_sourcing_persona_searches(uuid),
  private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid),
  private.claim_autonomous_sourcing_persona_cycle(uuid, boolean),
  private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text),
  private.move_autonomous_sourcing_persona_cycle_stage(uuid, uuid, text),
  private.finalize_autonomous_sourcing_persona_cycle(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_persona_cycle(uuid),
  private.load_autonomous_sourcing_persona_cycle_writer(uuid),
  private.load_autonomous_sourcing_cycle_panel(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid),
  private.claim_autonomous_sourcing_persona_cycle(uuid, boolean),
  private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text),
  private.move_autonomous_sourcing_persona_cycle_stage(uuid, uuid, text),
  private.finalize_autonomous_sourcing_persona_cycle(uuid, uuid, text),
  private.dead_letter_autonomous_sourcing_persona_cycle(uuid),
  private.load_autonomous_sourcing_persona_cycle_writer(uuid)
to provena_worker;
grant execute on function
  private.load_autonomous_sourcing_cycle_panel(uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 9. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door_signature text;
  helper_signature text;
  runtime_role text;
  door_signatures text[] := array[
    'private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid)',
    'private.claim_autonomous_sourcing_persona_cycle(uuid, boolean)',
    'private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text)',
    'private.move_autonomous_sourcing_persona_cycle_stage(uuid, uuid, text)',
    'private.finalize_autonomous_sourcing_persona_cycle(uuid, uuid, text)',
    'private.dead_letter_autonomous_sourcing_persona_cycle(uuid)',
    'private.load_autonomous_sourcing_persona_cycle_writer(uuid)',
    'private.load_autonomous_sourcing_cycle_panel(uuid, uuid, uuid)'];
  helper_signatures text[] := array[
    'private.autonomous_sourcing_persona_cycle_counts(uuid)',
    'private.not_reach_autonomous_sourcing_persona_searches(uuid)'];
  claim_text text;
  stage_text text;
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.job_runs'::pg_catalog.regclass
      and constraint_row.conname = 'job_runs_autonomous_sourcing_persona_cycle_shape_check'
      and constraint_row.convalidated)
  then
    raise exception 'The persona round job run check is missing or not validated.';
  end if;
  foreach door_signature in array door_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, door_signature, 'EXECUTE')
        is distinct from (runtime_role = case
          when door_signature like 'private.load_autonomous_sourcing_cycle_panel%'
            then 'provena_web' else 'provena_worker' end)
      then
        raise exception 'The persona round door % has the wrong grant for %.',
          door_signature, runtime_role;
      end if;
    end loop;
  end loop;
  foreach helper_signature in array helper_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, helper_signature, 'EXECUTE') then
        raise exception 'The persona round helper % is granted to %.', helper_signature, runtime_role;
      end if;
    end loop;
  end loop;
  claim_text := pg_catalog.pg_get_functiondef(
    'private.claim_autonomous_sourcing_persona_cycle(uuid, boolean)'::pg_catalog.regprocedure);
  stage_text := pg_catalog.pg_get_functiondef(
    'private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(claim_text, 'run-autonomous-sourcing-persona-cycle-v1') = 0
    or pg_catalog.strpos(claim_text, 'persona_mode <> ''role_personas''') = 0
    or pg_catalog.strpos(stage_text, 'run-autonomous-sourcing-persona-cycle-v1') = 0
    or pg_catalog.strpos(stage_text, 'persona_mode <> ''role_personas''') = 0
    or pg_catalog.strpos(claim_text, 'run-autonomous-sourcing-cycle-v1') <> 0
    or pg_catalog.strpos(stage_text, 'run-autonomous-sourcing-cycle-v1') <> 0
  then
    raise exception 'A persona round claim lacks the job type or mode filter.';
  end if;
end
$check$;

-- Additive: a check on a job type nothing writes yet, helpers, and doors that nothing calls until the
-- worker's new function is deployed. That function calls them, so the worker's own minimum moves to
-- this revision in the build; the ledger floor stays where the previous head left it, because an
-- older build calls nothing that exists only here.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129214437', '20261127081500', null);

reset search_path;
reset role;

commit;
