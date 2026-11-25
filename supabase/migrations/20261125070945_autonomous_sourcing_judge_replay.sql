begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-662. Replaying one stored judge prompt against the decisions Members already made. An operator asks
-- for a replay of one autonomous_sourcing_judgement prompt row, active or inactive but not retired, over
-- one Role or every Role, with a most-decisions limit and a cost cap; a dry run answers what the request
-- would select and cost and writes nothing. A background worker then judges each selected result again
-- with the inputs pinned on the judgement the Member saw (Role Brain version, learnings version, profile
-- snapshot and projection version), applies the same code verdict rules, and stops before a batch that
-- could take the replay past its cap. A report door returns counts: a cube of population, same prompt,
-- original verdict, replay verdict and Member decision, which the domain package turns into the scores.
--
-- Whose decisions: the current decision of a result (the one no decision made by the request time
-- supersedes, PRO-660's D(r)) of a Company whose training-data policy allowed training use at the time of
-- the decision and at the time of the request, and allows it again at the time each batch begins; a
-- Company with no policy, an unknown one or a denied one is left out and counted, which fails closed. A
-- cleaned-up profile, a judgement under another projection version and a person under a live suppression
-- of the Company are skipped and counted, never sent.
--
-- A replay writes no judgement, batch, result status, decision, candidacy, learning, cycle or Role month
-- spend, and never changes, activates or retires a prompt row: it reads the prompt by id and the pinned
-- inputs, and writes only its own three tables, AI runs under its own capability, one job run, one outbox
-- event and audit rows. Its cost is its own line: a batch belongs to one Role (a batch is keyed by Role,
-- Role Brain version and learnings version), so each batch's cost is attributable to that Role, and
-- private.autonomous_sourcing_replay_spend_between reports it for PRO-661's outcome metrics without it
-- becoming part of a cycle's cost, a judgement batch, a Role's month spend or any other figure.
--
-- Doors:
--   private.request_autonomous_sourcing_judge_replay(...)           operator (provena_release_operator)
--   private.read_autonomous_sourcing_judge_replay_report(replay)   operator
--     Reads only. The door is stable and takes no lock, so it waits for none and is waited for by none, and
--     it reads one snapshot. It returns counts, closed codes and identifiers: no profile, reason,
--     evidence, note, name or person identifier.
--   private.claim_autonomous_sourcing_judge_replay(replay)          worker
--   private.begin_autonomous_sourcing_judge_replay_batch(...)       worker
--   private.settle_autonomous_sourcing_judge_replay_batch(...)      worker
--   private.release_autonomous_sourcing_judge_replay(replay, token) worker
--   private.finalize_autonomous_sourcing_judge_replay(...)          worker
--   private.dead_letter_autonomous_sourcing_judge_replay(replay)    worker
--     Lock order: replay, job run, batch, AI run, replay results.
--
-- Rolling compatibility: only new tables, new functions and a new check on a job type no deployed build
-- writes, plus a replaced helper body with the same signature and result shape. The ledger floor and the web
-- minimum stay; the worker minimum moves with the worker that calls the new doors.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
  function_signature text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_results',
    'autonomous_sourcing_judgements',
    'autonomous_sourcing_review_decisions',
    'autonomous_sourcing_learning_versions',
    'autonomous_sourcing_learning_lines',
    'autonomous_sourcing_learning_examples',
    'autonomous_sourcing_cycles',
    'role_brain_versions',
    'role_brain_items',
    'person_profile_snapshots',
    'company_data_use_policies',
    'ai_prompt_versions',
    'ai_runs',
    'ai_run_sources',
    'job_runs',
    'outbox_events',
    'audit_events',
    'idempotency_records',
    'members',
    'roles',
    'companies'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing judge replay relies on is missing: %',
        table_name;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.company_training_use_allowed_at(uuid,timestamp with time zone)',
    'private.find_person_suppression(uuid,uuid)',
    'private.autonomous_sourcing_judgement_reserve_micro_usd()',
    'private.autonomous_sourcing_judgement_is_bounded(jsonb,jsonb,text,text)',
    'private.autonomous_sourcing_ai_attempt_costs(text,text,integer)',
    'private.ai_run_cost_is_valid(bigint,text)',
    'private.record_ai_run_cost(uuid,boolean,bigint,text)',
    'private.ai_run_is_open(uuid)',
    'private.begin_autonomous_sourcing_judgement_batch(uuid,uuid,uuid)',
    'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)',
    'private.autonomous_sourcing_review_metric_rows(uuid,timestamp with time zone,timestamp with time zone)',
    'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)',
    'private.load_autonomous_sourcing_outcome_metrics(uuid,uuid,uuid,timestamp with time zone,integer)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the autonomous sourcing judge replay relies on is missing: %',
        function_signature;
    end if;
  end loop;
  if not exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_judgement'
        and prompt_row.version_number = 1)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
        'autonomous_sourcing_results_id_role_key',
        'autonomous_sourcing_judgements_id_result_key',
        'autonomous_sourcing_review_decisions_id_role_key',
        'autonomous_sourcing_learning_versions_id_role_key',
        'person_profile_snapshots_id_person_key')) <> 5 then
    raise exception 'A key or the judge prompt the autonomous sourcing judge replay relies on is missing.';
  end if;
  if pg_catalog.to_regclass('app.autonomous_sourcing_judge_replays') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judge_replay_batches') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judge_replay_results') is not null
    or pg_catalog.to_regprocedure(
      'private.request_autonomous_sourcing_judge_replay(uuid,uuid,uuid,uuid,integer,bigint,uuid,uuid,boolean)')
      is not null
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_judge_replay(uuid)')
      is not null then
    raise exception 'The autonomous sourcing judge replay already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers over the rules a stored replay must follow, granted to no runtime
-- ---------------------------------------------------------------------------

-- The profile projection version the judge's begin door sends. Replay selection skips a judgement made
-- under another version, and a catalogue test ties this literal to the application's constant.
create function private.autonomous_sourcing_judge_projection_version()
returns integer
language sql
immutable
set search_path = ''
as $function$
  select 1;
$function$;

-- True only for a stored replay verdict the rules allow, which are the judge's own with no evidence and no
-- reason: readings are exactly {reading, stableKey} with a closed reading and each key once, anti-pattern
-- hits are keys, the final verdict is never above the model's, any not_met reading or hit makes it no, and
-- strong needs at least one reading and every reading met. The table's check calls it, and so does the
-- settle door before it writes.
create function private.autonomous_sourcing_replay_verdict_is_bounded(
  p_readings jsonb,
  p_hit_keys text[],
  p_model text,
  p_final text
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  reading_count integer;
  met_count integer;
  not_met_count integer;
  hit_count integer;
begin
  if p_readings is null or p_hit_keys is null or p_model is null or p_final is null
    or pg_catalog.jsonb_typeof(p_readings) <> 'array'
    or p_model not in ('strong', 'maybe', 'no')
    or p_final not in ('strong', 'maybe', 'no') then
    return false;
  end if;
  if pg_catalog.array_ndims(p_hit_keys) is not null and (
      pg_catalog.array_ndims(p_hit_keys) <> 1
      or pg_catalog.array_lower(p_hit_keys, 1) <> 1
      or pg_catalog.array_position(p_hit_keys, null::text) is not null) then
    return false;
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_readings) as reading(entry)
    where not coalesce(
      pg_catalog.jsonb_typeof(reading.entry) = 'object'
      and (
        select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
        from pg_catalog.jsonb_object_keys(reading.entry) as entry_key(key)
      ) = array['reading', 'stableKey']::text[]
      and pg_catalog.jsonb_typeof(reading.entry -> 'stableKey') = 'string'
      and pg_catalog.char_length(reading.entry ->> 'stableKey') between 1 and 200
      and pg_catalog.jsonb_typeof(reading.entry -> 'reading') = 'string'
      and (reading.entry ->> 'reading') in ('met', 'not_met', 'cant_tell'),
      false)
  ) then
    return false;
  end if;
  if exists (
    select 1 from pg_catalog.unnest(p_hit_keys) as hit(stable_key)
    where pg_catalog.char_length(hit.stable_key) not between 1 and 200
  ) then
    return false;
  end if;

  select
    pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where reading.entry ->> 'reading' = 'met'))::integer,
    (pg_catalog.count(*) filter (where reading.entry ->> 'reading' = 'not_met'))::integer
  into reading_count, met_count, not_met_count
  from pg_catalog.jsonb_array_elements(p_readings) as reading(entry);
  hit_count := pg_catalog.cardinality(p_hit_keys);

  if (select pg_catalog.count(distinct reading.entry ->> 'stableKey')
      from pg_catalog.jsonb_array_elements(p_readings) as reading(entry)) <> reading_count
    or (select pg_catalog.count(distinct hit.stable_key)
      from pg_catalog.unnest(p_hit_keys) as hit(stable_key)) <> hit_count then
    return false;
  end if;

  -- no < maybe < strong: code may lower the model's verdict and never raises it.
  if (case p_final when 'strong' then 2 when 'maybe' then 1 else 0 end)
    > (case p_model when 'strong' then 2 when 'maybe' then 1 else 0 end) then
    return false;
  end if;
  if (not_met_count > 0 or hit_count > 0) and p_final <> 'no' then
    return false;
  end if;
  if p_final = 'strong' and (reading_count = 0 or met_count <> reading_count) then
    return false;
  end if;
  return true;
end
$function$;

-- ---------------------------------------------------------------------------
-- 2. Replays, their batches and their results
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_judge_replays (
  id uuid not null default pg_catalog.gen_random_uuid(),
  kind text not null default 'prompt',
  role_id uuid,
  prompt_version_id uuid not null,
  learnings_version_id uuid,
  max_decisions integer not null,
  cost_cap_micro_usd bigint not null,
  status text not null default 'queued',
  stop_reason text,
  error_code text,
  scope_count integer not null default 0,
  selected_count integer not null default 0,
  excluded_consent_count integer not null default 0,
  skipped_redacted_count integer not null default 0,
  skipped_projection_count integer not null default 0,
  skipped_suppressed_count integer not null default 0,
  cost_micro_usd bigint not null default 0,
  job_run_id uuid not null,
  requested_by_member_id uuid not null,
  correlation_id uuid not null,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  active_key text generated always as (
    case when status in ('queued', 'judging') then 'global' end
  ) stored,
  constraint autonomous_sourcing_judge_replays_pkey primary key (id),
  constraint autonomous_sourcing_judge_replays_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_judge_replays_prompt_fkey
    foreign key (prompt_version_id) references app.ai_prompt_versions (id) on delete restrict,
  constraint autonomous_sourcing_judge_replays_learnings_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judge_replays_job_run_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint autonomous_sourcing_judge_replays_job_run_key unique (job_run_id),
  constraint autonomous_sourcing_judge_replays_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_judge_replays_kind_check check (
    kind = 'prompt' and learnings_version_id is null),
  constraint autonomous_sourcing_judge_replays_limits_check check (
    max_decisions between 1 and 1000
    and cost_cap_micro_usd between 200000 and 50000000),
  constraint autonomous_sourcing_judge_replays_status_check check (
    status in ('queued', 'judging', 'completed', 'failed')),
  constraint autonomous_sourcing_judge_replays_stop_reason_check check (
    stop_reason is null or (status = 'completed' and stop_reason in (
      'cost_cap_reached', 'prompt_unavailable', 'judge_unavailable', 'rounds_exhausted'))),
  constraint autonomous_sourcing_judge_replays_error_check check (
    (error_code is not null) = (status = 'failed')
    and (error_code is null or error_code in ('workflow_retries_exhausted', 'dispatch_lost', 'run_lost'))),
  constraint autonomous_sourcing_judge_replays_ended_check check (
    (status in ('completed', 'failed')) = (completed_at is not null)),
  constraint autonomous_sourcing_judge_replays_started_check check (
    status = 'queued' or started_at is not null
    or error_code in ('dispatch_lost', 'workflow_retries_exhausted')),
  constraint autonomous_sourcing_judge_replays_counts_check check (
    scope_count >= 0 and selected_count >= 0 and excluded_consent_count >= 0
    and skipped_redacted_count >= 0 and skipped_projection_count >= 0
    and skipped_suppressed_count >= 0
    and selected_count <= max_decisions
    and selected_count + excluded_consent_count + skipped_redacted_count
      + skipped_projection_count + skipped_suppressed_count <= scope_count),
  constraint autonomous_sourcing_judge_replays_cost_check check (
    cost_micro_usd between 0 and 1000000000),
  constraint autonomous_sourcing_judge_replays_lock_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_judge_replays is
  'PRO-662. One replay of one judge prompt row against the current decisions of clients that allowed training use, over one Role or every Role. It pins the prompt row, the limits and the counts the request selected; the replay never changes the prompt row or any engine row. At most one replay is queued or judging at a time. Holds counts, cost and closed codes, no decision text, no profile and no personal data. Written through security definer doors only.';
comment on column app.autonomous_sourcing_judge_replays.kind is
  'PRO-662. prompt: the prompt row is replayed with the inputs each decision''s judgement was given.';
comment on column app.autonomous_sourcing_judge_replays.role_id is
  'PRO-662. The Role the replay covers, or null for every Role.';
comment on column app.autonomous_sourcing_judge_replays.prompt_version_id is
  'PRO-662. The autonomous_sourcing_judgement prompt row replayed, active or inactive and never retired when it was requested. A replay only reads it.';
comment on column app.autonomous_sourcing_judge_replays.learnings_version_id is
  'PRO-662. The learnings version a replay of learnings would test. Null for a prompt replay, which sends each judgement''s own learnings.';
comment on column app.autonomous_sourcing_judge_replays.cost_cap_micro_usd is
  'PRO-662. The most the replay may spend in millionths of a US dollar, from one batch reserve to fifty dollars. No batch is admitted when its cost, the reserves of the batches in flight and its own reserve would pass it.';
comment on column app.autonomous_sourcing_judge_replays.scope_count is
  'PRO-662. The current decisions of the Roles in scope at the request time: the replay''s population before any left out.';
comment on column app.autonomous_sourcing_judge_replays.excluded_consent_count is
  'PRO-662. Decisions left out because the Company did not allow training use at the decision''s time or at the request''s: no policy, unknown or denied.';
comment on column app.autonomous_sourcing_judge_replays.skipped_redacted_count is
  'PRO-662. Decisions skipped at the request because the profile snapshot the judgement read had been cleaned up. A snapshot cleaned up before a batch began is a skipped result row instead.';
comment on column app.autonomous_sourcing_judge_replays.cost_micro_usd is
  'PRO-662. What the replay''s attempts cost: each attempt''s calculated cost, or the reserve when the cost is unknown or lost to a crash. Never part of a cycle''s cost or a Role''s month spend.';
comment on column app.autonomous_sourcing_judge_replays.active_key is
  'PRO-662. global while the replay is queued or judging, else null. Its unique index is the one-active-replay rule; a stored generated column rather than a partial index on a column that composite foreign keys name, because Prisma reads a unique index on such a column as total and infers one-to-one relations (PRO-92).';

create unique index autonomous_sourcing_judge_replays_one_active_key
  on app.autonomous_sourcing_judge_replays (active_key);
create index autonomous_sourcing_judge_replays_created_idx
  on app.autonomous_sourcing_judge_replays (created_at desc);
create index autonomous_sourcing_judge_replays_prompt_idx
  on app.autonomous_sourcing_judge_replays (prompt_version_id);
create index autonomous_sourcing_judge_replays_role_idx
  on app.autonomous_sourcing_judge_replays (role_id) where role_id is not null;
create index autonomous_sourcing_judge_replays_member_idx
  on app.autonomous_sourcing_judge_replays (requested_by_member_id);

create table app.autonomous_sourcing_judge_replay_batches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  replay_id uuid not null,
  role_id uuid not null,
  batch_index integer not null,
  role_brain_version_id uuid not null,
  learnings_version_id uuid,
  status text not null default 'pending',
  failure_reason text,
  attempt_count smallint not null default 0,
  current_ai_run_id uuid,
  claim_token uuid,
  lease_expires_at timestamptz,
  cost_micro_usd bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint autonomous_sourcing_judge_replay_batches_pkey primary key (id),
  constraint autonomous_sourcing_judge_replay_batches_id_replay_key unique (id, replay_id),
  constraint autonomous_sourcing_judge_replay_batches_index_key unique (replay_id, batch_index),
  constraint autonomous_sourcing_judge_replay_batches_replay_fkey
    foreign key (replay_id) references app.autonomous_sourcing_judge_replays (id)
    on delete restrict,
  constraint autonomous_sourcing_judge_replay_batches_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_batches_brain_fkey
    foreign key (role_brain_version_id) references app.role_brain_versions (id)
    on delete restrict,
  constraint autonomous_sourcing_judge_replay_batches_learnings_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_batches_ai_run_fkey
    foreign key (current_ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_batches_index_check check (batch_index >= 0),
  constraint autonomous_sourcing_judge_replay_batches_status_check check (
    status in ('pending', 'claimed', 'persisted', 'failed')),
  constraint autonomous_sourcing_judge_replay_batches_reason_check check (
    failure_reason is null or failure_reason = 'not_reached'),
  constraint autonomous_sourcing_judge_replay_batches_failed_check check (
    (status = 'failed') = (failure_reason is not null)),
  constraint autonomous_sourcing_judge_replay_batches_attempts_check check (
    attempt_count between 0 and 2),
  constraint autonomous_sourcing_judge_replay_batches_cost_check check (
    cost_micro_usd between 0 and 1000000000),
  constraint autonomous_sourcing_judge_replay_batches_claim_check check (
    (status = 'claimed') = (claim_token is not null)
    and (claim_token is null) = (lease_expires_at is null)),
  constraint autonomous_sourcing_judge_replay_batches_run_check check (
    (status = 'claimed') = (current_ai_run_id is not null)
    and (status <> 'claimed' or attempt_count between 1 and 2))
);

create unique index autonomous_sourcing_judge_replay_batches_run_key
  on app.autonomous_sourcing_judge_replay_batches (current_ai_run_id)
  where current_ai_run_id is not null;
create index autonomous_sourcing_judge_replay_batches_status_idx
  on app.autonomous_sourcing_judge_replay_batches (replay_id, status, batch_index);
create index autonomous_sourcing_judge_replay_batches_role_idx
  on app.autonomous_sourcing_judge_replay_batches (role_id, replay_id);
create index autonomous_sourcing_judge_replay_batches_brain_idx
  on app.autonomous_sourcing_judge_replay_batches (role_brain_version_id);

comment on table app.autonomous_sourcing_judge_replay_batches is
  'PRO-662. A group of replay results one worker judges together, planned at the replay''s first claim. A batch belongs to one Role and one Role Brain version and one learnings version, because the judge input carries one of each, so its cost is attributable to one Role. A worker claims a batch with a claim_token and a lease and makes at most two attempts; the AI run is written before each call. persisted means no member is waiting; failed with not_reached means the replay ended first. A settled batch is never judged again. Holds no personal data.';
comment on column app.autonomous_sourcing_judge_replay_batches.attempt_count is
  'PRO-662. How many model calls the batch has been admitted for, at most two. Every call counts, including a rate limit or a refusal.';
comment on column app.autonomous_sourcing_judge_replay_batches.cost_micro_usd is
  'PRO-662. What the batch''s attempts cost so far in millionths of a US dollar: each attempt''s calculated cost, or the reserve when the cost is unpriced, unknown or lost to a crash.';

create table app.autonomous_sourcing_judge_replay_results (
  id uuid not null default pg_catalog.gen_random_uuid(),
  replay_id uuid not null,
  role_id uuid not null,
  result_id uuid not null,
  decision_id uuid not null,
  judgement_id uuid not null,
  batch_id uuid,
  human_decision text not null,
  reject_sample boolean not null,
  decided_at timestamptz not null,
  original_verdict text not null,
  original_prompt_version_id uuid not null,
  role_brain_version_id uuid not null,
  learnings_version_id uuid,
  projection_version smallint not null,
  profile_snapshot_id uuid not null,
  status text not null default 'pending',
  skip_reason text,
  invalid_reason text,
  replay_model_verdict text,
  replay_verdict text,
  readings_json jsonb,
  anti_pattern_keys text[],
  attempt smallint,
  ai_run_id uuid,
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_judge_replay_results_pkey primary key (id),
  constraint autonomous_sourcing_judge_replay_results_result_key unique (replay_id, result_id),
  constraint autonomous_sourcing_judge_replay_results_replay_fkey
    foreign key (replay_id) references app.autonomous_sourcing_judge_replays (id)
    on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_result_fkey
    foreign key (result_id, role_id)
    references app.autonomous_sourcing_results (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_decision_fkey
    foreign key (decision_id, role_id)
    references app.autonomous_sourcing_review_decisions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_judgement_fkey
    foreign key (judgement_id, result_id)
    references app.autonomous_sourcing_judgements (id, result_id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_batch_fkey
    foreign key (batch_id, replay_id)
    references app.autonomous_sourcing_judge_replay_batches (id, replay_id)
    on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_original_prompt_fkey
    foreign key (original_prompt_version_id)
    references app.ai_prompt_versions (id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_brain_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_learnings_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_snapshot_fkey
    foreign key (profile_snapshot_id)
    references app.person_profile_snapshots (id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_judge_replay_results_human_check check (
    human_decision in ('approved', 'rejected')),
  constraint autonomous_sourcing_judge_replay_results_original_check check (
    original_verdict in ('strong', 'maybe', 'no')),
  constraint autonomous_sourcing_judge_replay_results_projection_check check (
    projection_version > 0),
  constraint autonomous_sourcing_judge_replay_results_status_check check (
    status in ('pending', 'judged', 'invalid', 'skipped', 'not_reached')),
  constraint autonomous_sourcing_judge_replay_results_skip_reason_check check (
    (status = 'skipped') = (skip_reason is not null)
    and (skip_reason is null or skip_reason in (
      'profile_redacted', 'consent_withdrawn', 'suppressed'))),
  constraint autonomous_sourcing_judge_replay_results_invalid_reason_check check (
    invalid_reason is null or invalid_reason in (
      'output_invalid', 'missing_from_answer', 'must_have_coverage',
      'unknown_anti_pattern', 'protected_attribute')),
  constraint autonomous_sourcing_judge_replay_results_attempt_check check (
    attempt is null or attempt between 1 and 2),
  constraint autonomous_sourcing_judge_replay_results_shape_check check (
    case status
      when 'judged' then
        replay_model_verdict is not null and replay_verdict is not null
        and readings_json is not null and anti_pattern_keys is not null
        and attempt is not null and ai_run_id is not null and settled_at is not null
        and invalid_reason is null
      when 'invalid' then
        replay_model_verdict is null and replay_verdict is null and readings_json is null
        and anti_pattern_keys is null and attempt is not null and ai_run_id is not null
        and settled_at is not null and invalid_reason is not null
      when 'pending' then
        replay_model_verdict is null and replay_verdict is null and readings_json is null
        and anti_pattern_keys is null and settled_at is null
        and ((attempt is null and ai_run_id is null and invalid_reason is null)
          or (attempt = 1 and ai_run_id is not null and invalid_reason is not null))
      else
        replay_model_verdict is null and replay_verdict is null and readings_json is null
        and anti_pattern_keys is null and attempt is null and ai_run_id is null
        and invalid_reason is null and settled_at is not null
    end),
  constraint autonomous_sourcing_judge_replay_results_bounded_check check (
    status <> 'judged' or private.autonomous_sourcing_replay_verdict_is_bounded(
      readings_json, anti_pattern_keys, replay_model_verdict, replay_verdict))
);

create index autonomous_sourcing_judge_replay_results_batch_idx
  on app.autonomous_sourcing_judge_replay_results (batch_id) where batch_id is not null;
create index autonomous_sourcing_judge_replay_results_status_idx
  on app.autonomous_sourcing_judge_replay_results (replay_id, status);
create index autonomous_sourcing_judge_replay_results_decision_idx
  on app.autonomous_sourcing_judge_replay_results (decision_id, role_id);
create index autonomous_sourcing_judge_replay_results_judgement_idx
  on app.autonomous_sourcing_judge_replay_results (judgement_id, result_id);
create index autonomous_sourcing_judge_replay_results_result_idx
  on app.autonomous_sourcing_judge_replay_results (result_id, role_id);
create index autonomous_sourcing_judge_replay_results_prompt_idx
  on app.autonomous_sourcing_judge_replay_results (original_prompt_version_id);
create index autonomous_sourcing_judge_replay_results_brain_idx
  on app.autonomous_sourcing_judge_replay_results (role_brain_version_id);
create index autonomous_sourcing_judge_replay_results_learnings_idx
  on app.autonomous_sourcing_judge_replay_results (learnings_version_id, role_id)
  where learnings_version_id is not null;
create index autonomous_sourcing_judge_replay_results_snapshot_idx
  on app.autonomous_sourcing_judge_replay_results (profile_snapshot_id);
create index autonomous_sourcing_judge_replay_results_ai_run_idx
  on app.autonomous_sourcing_judge_replay_results (ai_run_id) where ai_run_id is not null;

comment on table app.autonomous_sourcing_judge_replay_results is
  'PRO-662. One current Member decision a replay judges again: what was decided, the verdict and prompt of the judgement the Member saw, and the Role Brain version, learnings version, projection version and profile snapshot that judgement was given, all saved at the request. The replay''s answer is the final verdict, the model''s verdict, a reading for each must-have and the anti-pattern keys the code accepted: no evidence and no reason is ever stored, and the keys are Role Brain identifiers, not personal data. A row is skipped, and never sent, when the snapshot was cleaned up, the Company no longer allows training use or the person is suppressed when its batch begins. A result with an invalid answer is asked once more; after the second it stays invalid. Holds ids, codes and Role Brain keys.';
comment on column app.autonomous_sourcing_judge_replay_results.reject_sample is
  'PRO-662. Whether the decision was on a drawn judge rejection, taken from the decision: the sample population, reported apart from the queue.';
comment on column app.autonomous_sourcing_judge_replay_results.learnings_version_id is
  'PRO-662. The learnings version actually sent with the replayed judgement: the original judgement''s own, null when it had none.';
comment on column app.autonomous_sourcing_judge_replay_results.readings_json is
  'PRO-662. One entry for every must-have of the pinned Role Brain version: {stableKey, reading} with reading met, not_met or cant_tell. Null unless the result is judged.';
comment on column app.autonomous_sourcing_judge_replay_results.invalid_reason is
  'PRO-662. Why the answer for this result was not kept: output_invalid, missing_from_answer, must_have_coverage, unknown_anti_pattern or protected_attribute. A pending result carries the reason of its first attempt. A replay under a screen that was widened after the original judgement can answer protected_attribute where the original never did; that is counted as invalid, never as disagreement.';
comment on column app.autonomous_sourcing_judge_replay_results.attempt is
  'PRO-662. The batch attempt that answered this result. Null until an answer is stored.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_judge_replays',
    'autonomous_sourcing_judge_replay_batches',
    'autonomous_sourcing_judge_replay_results'
  ] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 3. The job run of a replay
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same update, so a leased job can
-- never be observed half-claimed.
alter table app.job_runs
  add constraint job_runs_autonomous_sourcing_judge_replay_shape_check check (
    job_type <> 'replay-autonomous-sourcing-judgement-v1' or (
      workload_lane = 'bulk'
      and subject_type = 'autonomous_sourcing_judge_replay'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_autonomous_sourcing_judge_replay_shape_check;

-- ---------------------------------------------------------------------------
-- 4. Helpers over the pinned inputs, the selection and the batches, granted to no runtime
-- ---------------------------------------------------------------------------

-- The Role Brain JSON the judge's begin door builds for a version, as that door builds it: only what the
-- judge reads, the must-haves and anti-patterns with their stable keys and the plain-text sections, each
-- item cut at 1,000 characters and at most twenty to a section, with mustHaveKeys listing every must-have
-- of the version because a judgement answers all of them. begin_autonomous_sourcing_judgement_batch holds
-- the same text inline, and suite 355 proves the two give the same JSON for the same version.
create function private.autonomous_sourcing_judge_brain_json(p_role_brain_version_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'mustHaves', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('stableKey', picked.stable_key, 'text', picked.item_text)
      order by picked.ordinal) filter (
        where picked.section = 'must_have' and picked.item_position <= 20
          and picked.item_text <> ''), '[]'::jsonb),
    'antiPatterns', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('stableKey', picked.stable_key, 'text', picked.item_text)
      order by picked.ordinal) filter (
        where picked.section = 'anti_pattern' and picked.item_position <= 20
          and picked.item_text <> ''), '[]'::jsonb),
    'niceToHaves', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (
        where picked.section = 'nice_to_have' and picked.item_position <= 20
          and picked.item_text <> ''), '[]'::jsonb),
    'targetBackgrounds', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (
        where picked.section = 'target_background' and picked.item_position <= 20
          and picked.item_text <> ''), '[]'::jsonb),
    'seniority', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (
        where picked.section = 'seniority' and picked.item_position <= 20
          and picked.item_text <> ''), '[]'::jsonb),
    'locationRule', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('text', picked.item_text)
      order by picked.ordinal) filter (
        where picked.section = 'location_rule' and picked.item_position <= 20
          and picked.item_text <> ''), '[]'::jsonb),
    'mustHaveKeys', coalesce(pg_catalog.jsonb_agg(picked.stable_key order by picked.ordinal)
      filter (where picked.section = 'must_have'), '[]'::jsonb))
  from (
    select item_row.stable_key, item_row.section, item_row.ordinal,
      pg_catalog.left(pg_catalog.btrim(item_row.display_text), 1000) as item_text,
      pg_catalog.row_number() over (
        partition by item_row.section order by item_row.ordinal) as item_position
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = p_role_brain_version_id
      and item_row.section in (
        'must_have', 'anti_pattern', 'nice_to_have', 'target_background',
        'seniority', 'location_rule')
  ) as picked;
$function$;

-- The learnings a judge batch is given for a Role's learnings version: the lines in order, and the
-- examples as decision, what the judge had said and the Member's quick picks, never a note and never a
-- profile. A null version has neither. begin_autonomous_sourcing_judgement_batch_v2 reads the same rows
-- inline for the version its cycle pinned; PRO-647 extracted no helper, so this one is a copy that suite
-- 355 holds equal to that door's output for the same version.
create function private.autonomous_sourcing_judge_learnings(
  p_role_id uuid,
  p_learnings_version_id uuid
)
returns table (lines_json jsonb, examples_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    (select coalesce(pg_catalog.jsonb_agg(line_row.display_text order by line_row.ordinal),
        '[]'::jsonb)
      from app.autonomous_sourcing_learning_lines as line_row
      where line_row.learnings_version_id = p_learnings_version_id
        and line_row.role_id = p_role_id),
    (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'kind', example_row.kind,
          'outcome', decision_row.decision,
          'judgeVerdict', decision_row.judge_verdict,
          'quickPicks', pg_catalog.to_jsonb(decision_row.quick_picks))
        order by example_row.ordinal), '[]'::jsonb)
      from app.autonomous_sourcing_learning_examples as example_row
      join app.autonomous_sourcing_review_decisions as decision_row
        on decision_row.id = example_row.decision_id
        and decision_row.role_id = example_row.role_id
      where example_row.learnings_version_id = p_learnings_version_id
        and example_row.role_id = p_role_id);
$function$;

-- The current decisions of a scope as of a time, each with why it is left out, if it is. A result's
-- current decision is the one no decision made by the time supersedes (PRO-660's D(r)), and the judgement
-- is the one the Member saw. Exactly one reason applies, the first of: the Company did not allow training
-- use at the decision's time or at the time asked (consent), the judgement's profile snapshot was cleaned
-- up (redacted), the judgement ran under another profile projection version (projection), the person is
-- under a live suppression of the Role's Company (suppressed). A decision with none is eligible. The
-- estimate is the characters the planner counts for the profile. Ordered newest decision first.
create function private.autonomous_sourcing_judge_replay_eligible(
  p_role_id uuid,
  p_as_of timestamptz
)
returns table (
  result_id uuid,
  role_id uuid,
  decision_id uuid,
  judgement_id uuid,
  human_decision text,
  reject_sample boolean,
  decided_at timestamptz,
  original_verdict text,
  original_prompt_version_id uuid,
  role_brain_version_id uuid,
  learnings_version_id uuid,
  projection_version integer,
  profile_snapshot_id uuid,
  estimated_characters integer,
  exclusion text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    result_row.id,
    result_row.role_id,
    decision_row.id,
    judgement_row.id,
    decision_row.decision,
    decision_row.reject_sample,
    decision_row.decided_at,
    judgement_row.verdict,
    judgement_row.prompt_version_id,
    judgement_row.role_brain_version_id,
    judgement_row.learnings_version_id,
    judgement_row.projection_version::integer,
    judgement_row.profile_snapshot_id,
    600 + coalesce(pg_catalog.length(snapshot_row.profile_json ->> 'profileText'), 0),
    case
      when not private.company_training_use_allowed_at(role_row.company_id, decision_row.decided_at)
        or not private.company_training_use_allowed_at(role_row.company_id, p_as_of)
        then 'consent'
      when snapshot_row.profile_redacted_at is not null then 'redacted'
      when judgement_row.projection_version::integer
        <> private.autonomous_sourcing_judge_projection_version() then 'projection'
      when private.find_person_suppression(role_row.company_id, result_row.person_id)
        is not null then 'suppressed'
    end
  from app.autonomous_sourcing_review_decisions as decision_row
  join app.autonomous_sourcing_results as result_row
    on result_row.id = decision_row.result_id and result_row.role_id = decision_row.role_id
  join app.roles as role_row on role_row.id = decision_row.role_id
  join app.autonomous_sourcing_judgements as judgement_row
    on judgement_row.id = decision_row.judgement_id
    and judgement_row.result_id = decision_row.result_id
    and judgement_row.status = 'judged'
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = judgement_row.profile_snapshot_id
  where (p_role_id is null or decision_row.role_id = p_role_id)
    and decision_row.decided_at <= p_as_of
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id
        and later_row.decided_at <= p_as_of)
  order by decision_row.decided_at desc, decision_row.id desc;
$function$;

-- Cuts the selected results into batches the way the judge's planner does, with one more rule: a batch
-- holds one Role, one Role Brain version and one learnings version, because the judge input carries one of
-- each. Within a group a batch closes when the next row would push its estimate past the budget or when it
-- holds the row cap, and a single row over the budget gets its own batch. The items are a JSON array of
-- {resultId, roleId, brainId, learningsId, characters, position}; position keeps the caller's order inside
-- a group. Batch numbers run from 0 in the order of the groups. It reads no table, so the request's
-- estimate and the first claim's plan are the same function over the same rows.
create function private.autonomous_sourcing_judge_replay_plan(
  p_items jsonb,
  p_character_budget integer,
  p_row_cap integer
)
returns table (result_id uuid, batch_index integer)
language plpgsql
stable
set search_path = ''
as $function$
declare
  item record;
  current_group text;
  item_group text;
  current_batch integer := -1;
  current_rows integer := 0;
  current_characters integer := 0;
  item_characters integer;
begin
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array'
    or p_character_budget is null or p_character_budget < 1
    or p_row_cap is null or p_row_cap < 1 or p_row_cap > 8 then
    raise exception using errcode = '22023', message = 'invalid_judge_replay_batch_plan';
  end if;
  for item in
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_items) as entry(value)
    order by entry.value ->> 'roleId', entry.value ->> 'brainId',
      coalesce(entry.value ->> 'learningsId', ''),
      (entry.value ->> 'position')::integer
  loop
    item_group := (item.entry ->> 'roleId') || '|' || (item.entry ->> 'brainId') || '|'
      || coalesce(item.entry ->> 'learningsId', '');
    item_characters := (item.entry ->> 'characters')::integer;
    if current_group is distinct from item_group
      or current_rows >= p_row_cap
      or current_characters + item_characters > p_character_budget then
      current_batch := current_batch + 1;
      current_rows := 0;
      current_characters := 0;
      current_group := item_group;
    end if;
    result_id := (item.entry ->> 'resultId')::uuid;
    batch_index := current_batch;
    current_rows := current_rows + 1;
    current_characters := current_characters + item_characters;
    return next;
  end loop;
end
$function$;

-- Ends what a replay's pending results can still become: one that answered invalid once is invalid for
-- good, and one that was never answered is not reached. The caller holds the replay. Counts what it closed.
create function private.close_autonomous_sourcing_judge_replay_rows(
  p_replay_id uuid,
  p_batch_id uuid
)
returns table (invalid_count integer, not_reached_count integer)
language sql
volatile
security definer
set search_path = ''
as $function$
  with closed as (
    update app.autonomous_sourcing_judge_replay_results as result_row set
      status = case when result_row.invalid_reason is not null then 'invalid' else 'not_reached' end,
      settled_at = pg_catalog.transaction_timestamp()
    where result_row.replay_id = p_replay_id
      and result_row.status = 'pending'
      and (p_batch_id is null or result_row.batch_id = p_batch_id)
    returning result_row.status
  )
  select
    (pg_catalog.count(*) filter (where closed.status = 'invalid'))::integer,
    (pg_catalog.count(*) filter (where closed.status = 'not_reached'))::integer
  from closed;
$function$;

-- A batch a crash left claimed may or may not have reached the provider, so its run fails as interrupted
-- and the attempt is charged the reserve, to the batch and to the replay. The batch is offered again when
-- it has an attempt left. Otherwise its pending results are closed and it is settled. The caller holds the
-- replay.
create function private.interrupt_autonomous_sourcing_judge_replay_batches(p_replay_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  claimed record;
  interrupted_count integer := 0;
  reserve bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
begin
  for claimed in
    select batch_row.id, batch_row.current_ai_run_id, batch_row.attempt_count
    from app.autonomous_sourcing_judge_replay_batches as batch_row
    where batch_row.replay_id = p_replay_id and batch_row.status = 'claimed'
    order by batch_row.id
    for update
  loop
    update app.ai_runs as run_row set
      status = 'failed'::app.work_status,
      error_code = 'workflow_interrupted',
      completed_at = interrupted_time
    where run_row.id = claimed.current_ai_run_id
      and run_row.status in ('pending'::app.work_status, 'processing'::app.work_status);
    update app.autonomous_sourcing_judge_replay_batches as batch_row set
      status = case when claimed.attempt_count < 2 then 'pending' else 'persisted' end,
      claim_token = null,
      lease_expires_at = null,
      current_ai_run_id = null,
      cost_micro_usd = least(batch_row.cost_micro_usd + reserve, 1000000000),
      settled_at = case when claimed.attempt_count < 2 then null else interrupted_time end,
      updated_at = interrupted_time
    where batch_row.id = claimed.id;
    if claimed.attempt_count >= 2 then
      perform private.close_autonomous_sourcing_judge_replay_rows(p_replay_id, claimed.id);
    end if;
    interrupted_count := interrupted_count + 1;
  end loop;

  if interrupted_count > 0 then
    update app.autonomous_sourcing_judge_replays as replay_row set
      cost_micro_usd = least(replay_row.cost_micro_usd + interrupted_count * reserve, 1000000000),
      lock_version = replay_row.lock_version + 1,
      updated_at = interrupted_time
    where replay_row.id = p_replay_id;
  end if;
  return interrupted_count;
end
$function$;

-- Ends a replay: completed with an optional stop reason, or failed with a closed code. What a crash left in
-- flight is settled first and charged, every pending result is closed, every batch that never ran is
-- failed as not reached, the job run ends, and one audit row says how it went. The caller holds the replay
-- and its job run. Returns the counts of the results by how they ended.
create function private.finish_autonomous_sourcing_judge_replay(
  p_replay_id uuid,
  p_status text,
  p_stop_reason text,
  p_error_code text,
  p_job_status text
)
returns table (
  judged_count integer,
  invalid_count integer,
  skipped_count integer,
  not_reached_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  finished_time timestamptz := pg_catalog.transaction_timestamp();
  n_judged integer;
  n_invalid integer;
  n_skipped integer;
  n_not_reached integer;
begin
  perform private.interrupt_autonomous_sourcing_judge_replay_batches(p_replay_id);
  perform private.close_autonomous_sourcing_judge_replay_rows(p_replay_id, null);
  update app.autonomous_sourcing_judge_replay_batches as batch_row set
    status = 'failed',
    failure_reason = 'not_reached',
    settled_at = finished_time,
    updated_at = finished_time
  where batch_row.replay_id = p_replay_id and batch_row.status = 'pending';

  select
    (pg_catalog.count(*) filter (where result_row.status = 'judged'))::integer,
    (pg_catalog.count(*) filter (where result_row.status = 'invalid'))::integer,
    (pg_catalog.count(*) filter (where result_row.status = 'skipped'))::integer,
    (pg_catalog.count(*) filter (where result_row.status = 'not_reached'))::integer
  into n_judged, n_invalid, n_skipped, n_not_reached
  from app.autonomous_sourcing_judge_replay_results as result_row
  where result_row.replay_id = p_replay_id;

  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id;

  update app.autonomous_sourcing_judge_replays as replay_row set
    status = p_status,
    stop_reason = p_stop_reason,
    error_code = p_error_code,
    completed_at = finished_time,
    lock_version = replay_row.lock_version + 1,
    updated_at = finished_time
  where replay_row.id = replay_record.id;

  update app.job_runs as job_row set
    status = p_job_status::app.work_status,
    error_code = case when p_job_status = 'succeeded' then null else p_error_code end,
    output_summary_json = pg_catalog.jsonb_build_object(
      'status', p_status,
      'stopReason', p_stop_reason,
      'errorCode', p_error_code,
      'resultsJudged', n_judged,
      'resultsInvalid', n_invalid,
      'resultsSkipped', n_skipped,
      'resultsNotReached', n_not_reached),
    completed_at = finished_time,
    heartbeat_at = finished_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
  ) values (
    case when p_status = 'completed'
      then 'autonomous_sourcing.judge_replay_completed'
      else 'autonomous_sourcing.judge_replay_failed' end,
    'autonomous_sourcing_judge_replay', replay_record.id,
    'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'replayId', replay_record.id,
      'jobRunId', job_run_record.id,
      'promptVersionId', replay_record.prompt_version_id,
      'roleId', replay_record.role_id,
      'status', p_status,
      'stopReason', p_stop_reason,
      'errorCode', p_error_code,
      'resultsJudged', n_judged,
      'resultsInvalid', n_invalid,
      'resultsSkipped', n_skipped,
      'resultsNotReached', n_not_reached,
      'costMicroUsd', (select replay_row.cost_micro_usd
        from app.autonomous_sourcing_judge_replays as replay_row
        where replay_row.id = replay_record.id)),
    finished_time);

  return query select n_judged, n_invalid, n_skipped, n_not_reached;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Replay spend, for the outcome metrics
-- ---------------------------------------------------------------------------

-- A Role's replay spend between two times: the exclusive start (null for none) and the inclusive end, by
-- the time each replay was requested. One row, always: the replays that have a batch of the Role, and the
-- AI cost of those batches. A batch belongs to one Role, so a replay over every Role splits its cost by
-- Role without sharing any batch, and the AI cost part follows the rules of the other AI parts: charged is
-- what the batches were charged, known is the calculated costs of the attempts' AI runs (found by their
-- deterministic keys), and every attempt that did not settle as a calculated cost is unknown, a run a
-- crash interrupted and a run still processing included. Replay cost is never part of a cycle's cost, a
-- judgement batch, the Role's month spend or any other figure; the outcome door reports it on its own line.
-- Replaces PRO-661's stub, with the same signature and result shape.
create or replace function private.autonomous_sourcing_replay_spend_between(
  p_role_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  replay_count integer,
  ai_charged bigint,
  ai_known bigint,
  ai_unknown integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    (pg_catalog.count(distinct spend.replay_id))::integer,
    coalesce(pg_catalog.sum(spend.charged), 0)::bigint,
    coalesce(pg_catalog.sum(spend.known), 0)::bigint,
    coalesce(pg_catalog.sum(spend.attempts - spend.calculated), 0)::integer
  from (
    select batch_row.replay_id,
      batch_row.cost_micro_usd as charged,
      attempt.known_micro_usd as known,
      attempt.calculated_count as calculated,
      batch_row.attempt_count::integer as attempts
    from app.autonomous_sourcing_judge_replay_batches as batch_row
    join app.autonomous_sourcing_judge_replays as replay_row on replay_row.id = batch_row.replay_id
    cross join lateral (
      select
        coalesce(pg_catalog.sum(run_row.cost_micro_usd), 0)::bigint as known_micro_usd,
        (pg_catalog.count(*))::integer as calculated_count
      from pg_catalog.generate_series(1, batch_row.attempt_count::integer) as number(attempt_number)
      join app.ai_runs as run_row
        on run_row.capability = 'autonomous_sourcing_judgement_replay'
        and run_row.idempotency_key = 'autonomous-sourcing-judge-replay:'
          || batch_row.replay_id::text || ':' || batch_row.id::text || ':'
          || number.attempt_number::text
        and run_row.cost_calculation_status = 'calculated'
    ) as attempt
    where batch_row.role_id = p_role_id
      and (p_from is null or replay_row.created_at > p_from)
      and replay_row.created_at <= p_to
  ) as spend;
$function$;

-- The replays that have a batch of any of the given Roles, counted once each, by the time each was
-- requested (exclusive start, null for none; inclusive end). A replay over every Role has batches of
-- several Roles, so the sum of the per-Role counts of the spend helper counts it once for each Role; this
-- is the number the all-Roles total shows. The cost parts need no such care, because every batch belongs
-- to one Role and so is in exactly one Role's figures.
create function private.autonomous_sourcing_replay_count_between(
  p_role_ids uuid[],
  p_from timestamptz,
  p_to timestamptz
)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select (pg_catalog.count(distinct batch_row.replay_id))::integer
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  join app.autonomous_sourcing_judge_replays as replay_row on replay_row.id = batch_row.replay_id
  where batch_row.role_id = any (p_role_ids)
    and (p_from is null or replay_row.created_at > p_from)
    and replay_row.created_at <= p_to;
$function$;

-- The outcome metrics door keeps its keys, its per-Role figures and every other total; only the all-Roles
-- replay count changes, from the sum of the per-Role counts to the distinct replays of the Roles in scope.
-- The door is a large body that PRO-661 owns, so it is patched in place from the definition the database
-- holds, matching the one expression exactly once and refusing anything else, rather than copied here.
do $patch_outcome_door$
declare
  door constant regprocedure :=
    'private.load_autonomous_sourcing_outcome_metrics(uuid,uuid,uuid,timestamp with time zone,integer)'::regprocedure;
  old_expression constant text :=
    'coalesce(pg_catalog.sum(figure.replay_count), 0)::integer as replay_count,';
  new_expression constant text :=
    'private.autonomous_sourcing_replay_count_between((select coalesce(pg_catalog.array_agg(scope_role.role_id), array[]::uuid[]) from scope_roles as scope_role), window_start, p_as_of) as replay_count,';
  definition text := pg_catalog.pg_get_functiondef(door);
begin
  if (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, old_expression, '')))
      / pg_catalog.length(old_expression) <> 1 then
    raise exception 'The outcome metrics door does not hold the replay total exactly once.';
  end if;
  execute pg_catalog.replace(definition, old_expression, new_expression);
end
$patch_outcome_door$;

-- ---------------------------------------------------------------------------
-- 6. Operator doors
-- ---------------------------------------------------------------------------

-- Asks for a replay of one judge prompt row, or, as a dry run, for what asking would select and cost.
-- The prompt is read by id and never written: an active or inactive row is accepted and a retired one is
-- refused. The selection is the current decisions of the Roles in scope (see the eligible helper) newest
-- first, at most p_max_decisions after the left-out ones are removed, and the counts of what was left out
-- are returned and stored. A dry run takes no lock and writes no idempotency record, so it is safe in a
-- read only transaction; a request writes, in one transaction, the replay, its pending results with the
-- inputs of the judgements they replay, a job run, an outbox event and an audit row. One replay may be
-- queued or judging at a time: a second answers replay_active, also when two requests race, because the
-- active key is unique. A replay still queued an hour after it was written, whose event was never
-- delivered, is ended as dispatch_lost by the next request, and so is a judging replay that nothing has
-- touched for an hour, whose run was lost, as run_lost. The estimated cost is the batches the plan makes
-- times two attempts times the reserve: it is shown and never enforced, the cap is enforced per batch.
-- Outcomes: estimated, requested, replayed, actor_forbidden, invalid_request, cost_cap_too_low,
-- prompt_not_found, prompt_retired, role_not_found, replay_active, nothing_to_replay,
-- idempotency_conflict.
create function private.request_autonomous_sourcing_judge_replay(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_prompt_version_id uuid,
  p_role_id uuid,
  p_max_decisions integer,
  p_cost_cap_micro_usd bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid,
  p_dry_run boolean
)
returns table (
  outcome text,
  replay_id uuid,
  outbox_event_id uuid,
  scope_count integer,
  selected_count integer,
  excluded_consent_count integer,
  skipped_redacted_count integer,
  skipped_projection_count integer,
  skipped_suppressed_count integer,
  estimated_batch_count integer,
  estimated_max_cost_micro_usd bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  as_of timestamptz := pg_catalog.transaction_timestamp();
  actor_record app.members%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  inserted_idempotency_id uuid;
  request_hash text;
  lost record;
  violated_constraint text;
  refusal text;
  result_outcome text;
  created_replay_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  out_replay_id uuid;
  out_outbox_id uuid;
  n_scope integer;
  n_consent integer;
  n_redacted integer;
  n_projection integer;
  n_suppressed integer;
  n_selected integer;
  n_batches integer;
  n_cost bigint;
  selected_rows jsonb;
  planned_items jsonb;
  replayed boolean := false;
begin
  <<door>>
  begin
    select member_row.* into actor_record
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status;
    if actor_record.id is null then
      result_outcome := 'actor_forbidden';
      exit door;
    end if;
    if p_prompt_version_id is null or p_dry_run is null
      or p_max_decisions is null or p_max_decisions not between 1 and 1000
      or p_cost_cap_micro_usd is null or p_cost_cap_micro_usd < 1
      or p_cost_cap_micro_usd > 50000000
      or (not p_dry_run and (p_idempotency_key is null or p_correlation_id is null)) then
      result_outcome := 'invalid_request';
      exit door;
    end if;
    if p_cost_cap_micro_usd < reserve then
      result_outcome := 'cost_cap_too_low';
      exit door;
    end if;

    if p_dry_run then
      select prompt_row.* into prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = p_prompt_version_id;
    else
      perform 1 from app.members as member_row
      where member_row.id = actor_record.id
        and member_row.auth_user_id = p_actor_auth_user_id
        and member_row.status = 'active'::app.member_status
      for share;
      if not found then
        result_outcome := 'actor_forbidden';
        exit door;
      end if;
      -- The row is held for share while the request is written, and never updated.
      select prompt_row.* into prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = p_prompt_version_id
      for share;
    end if;
    if prompt_record.id is null
      or prompt_record.capability <> 'autonomous_sourcing_judgement' then
      result_outcome := 'prompt_not_found';
      exit door;
    end if;
    if prompt_record.retired_at is not null then
      result_outcome := 'prompt_retired';
      exit door;
    end if;
    if p_role_id is not null and not exists (
      select 1 from app.roles as role_row where role_row.id = p_role_id) then
      result_outcome := 'role_not_found';
      exit door;
    end if;

    if not p_dry_run then
      -- A queued replay whose event was never delivered is not worth waiting for.
      for lost in
        select replay_row.id, replay_row.job_run_id
        from app.autonomous_sourcing_judge_replays as replay_row
        where replay_row.status = 'queued'
          and replay_row.created_at <= as_of - interval '1 hour'
        order by replay_row.id
        for update of replay_row skip locked
      loop
        perform 1 from app.job_runs as job_row where job_row.id = lost.job_run_id for update;
        perform private.finish_autonomous_sourcing_judge_replay(
          lost.id, 'failed', null, 'dispatch_lost', 'failed');
      end loop;
      -- So is a judging replay whose run was lost after its first claim (a cancelled run does not run
      -- onFailure, and a rolled back worker never comes back): nothing has claimed, released or heard of
      -- it for an hour. The last sign of life is the end of a lapsed lease, or the release that cleared
      -- the lease. The job run is locked in the same order as the worker doors, replay first, and
      -- looked at again under its lock, so a claim that landed meanwhile is never overridden.
      for lost in
        select replay_row.id, replay_row.job_run_id
        from app.autonomous_sourcing_judge_replays as replay_row
        where replay_row.status = 'judging'
        order by replay_row.id
        for update of replay_row skip locked
      loop
        perform 1 from app.job_runs as job_row
        where job_row.id = lost.job_run_id
          and coalesce(job_row.lease_expires_at, job_row.heartbeat_at)
            <= as_of - interval '1 hour'
        for update;
        if found then
          perform private.finish_autonomous_sourcing_judge_replay(
            lost.id, 'failed', null, 'run_lost', 'failed');
        end if;
      end loop;

      request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'actorMemberId', p_actor_member_id,
          'actorAuthUserId', p_actor_auth_user_id,
          'promptVersionId', p_prompt_version_id,
          'roleId', p_role_id,
          'maxDecisions', p_max_decisions,
          'costCapMicroUsd', p_cost_cap_micro_usd)::text, 'UTF8'), 'sha256'), 'hex');
      insert into app.idempotency_records (
        scope, idempotency_key, request_hash, status, started_at, expires_at
      ) values (
        'autonomous_sourcing.judge_replay', p_idempotency_key::text, request_hash,
        'processing', as_of, as_of + interval '7 days'
      ) on conflict (scope, idempotency_key) do nothing
      returning id into inserted_idempotency_id;
      select record_row.* into idempotency_record
      from app.idempotency_records as record_row
      where record_row.scope = 'autonomous_sourcing.judge_replay'
        and record_row.idempotency_key = p_idempotency_key::text
      for update;
      if idempotency_record.request_hash is distinct from request_hash then
        result_outcome := 'idempotency_conflict';
        exit door;
      end if;
      if idempotency_record.status = 'completed' then
        select replay_row.* into replay_record
        from app.autonomous_sourcing_judge_replays as replay_row
        where replay_row.id = (idempotency_record.response_json ->> 'replayId')::uuid;
        result_outcome := 'replayed';
        replayed := true;
        out_replay_id := replay_record.id;
        out_outbox_id := (idempotency_record.response_json ->> 'outboxEventId')::uuid;
        n_scope := replay_record.scope_count;
        n_selected := replay_record.selected_count;
        n_consent := replay_record.excluded_consent_count;
        n_redacted := replay_record.skipped_redacted_count;
        n_projection := replay_record.skipped_projection_count;
        n_suppressed := replay_record.skipped_suppressed_count;
        exit door;
      elsif idempotency_record.status = 'failed' then
        result_outcome := idempotency_record.response_json ->> 'outcome';
        exit door;
      end if;
      if inserted_idempotency_id is null then
        result_outcome := 'idempotency_conflict';
        exit door;
      end if;
    end if;

    if exists (
      select 1 from app.autonomous_sourcing_judge_replays as replay_row
      where replay_row.status in ('queued', 'judging')) then
      refusal := 'replay_active';
    end if;

    -- What the request would select, in one statement, and the rows travel in selected_rows to be
    -- stored as they are: the counts, the receipt, the audit row and the stored results are one evaluation,
    -- never two snapshots of the decisions.
    if refusal is null then
      with eligible as (
        select * from private.autonomous_sourcing_judge_replay_eligible(p_role_id, as_of)
      ), picked as (
        select eligible_row.*,
          pg_catalog.row_number() over (
            order by eligible_row.decided_at desc, eligible_row.decision_id desc) as position
        from eligible as eligible_row
        where eligible_row.exclusion is null
        order by eligible_row.decided_at desc, eligible_row.decision_id desc
        limit p_max_decisions
      )
      select
        (select pg_catalog.count(*) from eligible)::integer,
        (select (pg_catalog.count(*) filter (where eligible_row.exclusion = 'consent'))
          from eligible as eligible_row)::integer,
        (select (pg_catalog.count(*) filter (where eligible_row.exclusion = 'redacted'))
          from eligible as eligible_row)::integer,
        (select (pg_catalog.count(*) filter (where eligible_row.exclusion = 'projection'))
          from eligible as eligible_row)::integer,
        (select (pg_catalog.count(*) filter (where eligible_row.exclusion = 'suppressed'))
          from eligible as eligible_row)::integer,
        (select pg_catalog.count(*) from picked)::integer,
        (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'roleId', picked_row.role_id,
            'resultId', picked_row.result_id,
            'decisionId', picked_row.decision_id,
            'judgementId', picked_row.judgement_id,
            'humanDecision', picked_row.human_decision,
            'rejectSample', picked_row.reject_sample,
            'decidedAt', picked_row.decided_at,
            'originalVerdict', picked_row.original_verdict,
            'originalPromptVersionId', picked_row.original_prompt_version_id,
            'roleBrainVersionId', picked_row.role_brain_version_id,
            'learningsVersionId', picked_row.learnings_version_id,
            'projectionVersion', picked_row.projection_version,
            'profileSnapshotId', picked_row.profile_snapshot_id) order by picked_row.position),
          '[]'::jsonb) from picked as picked_row),
        (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'resultId', picked_row.result_id,
            'roleId', picked_row.role_id,
            'brainId', picked_row.role_brain_version_id,
            'learningsId', picked_row.learnings_version_id,
            'characters', picked_row.estimated_characters,
            'position', picked_row.position) order by picked_row.position), '[]'::jsonb)
          from picked as picked_row)
      into n_scope, n_consent, n_redacted, n_projection, n_suppressed, n_selected,
        selected_rows, planned_items;
      if n_selected = 0 then
        refusal := 'nothing_to_replay';
      else
        select (pg_catalog.count(distinct planned.batch_index))::integer into n_batches
        from private.autonomous_sourcing_judge_replay_plan(planned_items, 32000, 8) as planned;
        n_cost := n_batches * 2 * reserve;
      end if;
    end if;

    if refusal is not null then
      if not p_dry_run then
        update app.idempotency_records as record_row set
          status = 'failed',
          response_json = pg_catalog.jsonb_build_object('outcome', refusal),
          completed_at = as_of
        where record_row.id = idempotency_record.id;
      end if;
      result_outcome := refusal;
      exit door;
    end if;

    if p_dry_run then
      result_outcome := 'estimated';
      exit door;
    end if;

    begin
      -- The job run's outbox foreign key is not deferrable, so the event is written first. Everything
      -- the request writes is in this block, so a lost race for the one active replay writes nothing.
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id, causation_id
      ) values (
        created_outbox_id, 'autonomous_sourcing_judge_replay', created_replay_id,
        'provena/autonomous-sourcing-judge-replay.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'correlationId', p_correlation_id,
          'causationId', null,
          'outboxEventId', created_outbox_id,
          'companyId', null,
          'roleId', null,
          'candidacyId', null,
          'recordId', created_replay_id),
        1,
        'autonomous-sourcing-judge-replay.requested.v1:' || created_replay_id::text,
        p_correlation_id,
        null
      );
      insert into app.job_runs (
        id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id,
        workflow_outbox_event_id
      ) values (
        created_job_run_id, 'replay-autonomous-sourcing-judgement-v1', 'bulk',
        'autonomous_sourcing_judge_replay', created_replay_id,
        'pending'::app.work_status, 1, created_replay_id::text,
        pg_catalog.jsonb_build_object(
          'replayId', created_replay_id,
          'promptVersionId', p_prompt_version_id,
          'roleId', p_role_id),
        p_correlation_id,
        created_outbox_id
      );
      insert into app.autonomous_sourcing_judge_replays (
        id, kind, role_id, prompt_version_id, max_decisions, cost_cap_micro_usd,
        scope_count, selected_count, excluded_consent_count, skipped_redacted_count,
        skipped_projection_count, skipped_suppressed_count, job_run_id,
        requested_by_member_id, correlation_id, created_at, updated_at
      ) values (
        created_replay_id, 'prompt', p_role_id, p_prompt_version_id, p_max_decisions,
        p_cost_cap_micro_usd, n_scope, n_selected, n_consent, n_redacted, n_projection,
        n_suppressed, created_job_run_id, actor_record.id, p_correlation_id, as_of, as_of
      );
    exception when unique_violation then
      get stacked diagnostics violated_constraint = constraint_name;
      if violated_constraint
        is distinct from 'autonomous_sourcing_judge_replays_one_active_key' then
        raise;
      end if;
      update app.idempotency_records as record_row set
        status = 'failed',
        response_json = pg_catalog.jsonb_build_object('outcome', 'replay_active'),
        completed_at = as_of
      where record_row.id = idempotency_record.id;
      result_outcome := 'replay_active';
      exit door;
    end;

    insert into app.autonomous_sourcing_judge_replay_results (
      replay_id, role_id, result_id, decision_id, judgement_id, human_decision, reject_sample,
      decided_at, original_verdict, original_prompt_version_id, role_brain_version_id,
      learnings_version_id, projection_version, profile_snapshot_id, created_at
    )
    select created_replay_id, picked_row."roleId", picked_row."resultId", picked_row."decisionId",
      picked_row."judgementId", picked_row."humanDecision", picked_row."rejectSample",
      picked_row."decidedAt", picked_row."originalVerdict", picked_row."originalPromptVersionId",
      picked_row."roleBrainVersionId", picked_row."learningsVersionId",
      picked_row."projectionVersion", picked_row."profileSnapshotId", as_of
    from pg_catalog.jsonb_to_recordset(selected_rows) as picked_row(
      "roleId" uuid, "resultId" uuid, "decisionId" uuid, "judgementId" uuid,
      "humanDecision" text, "rejectSample" boolean, "decidedAt" timestamptz,
      "originalVerdict" text, "originalPromptVersionId" uuid, "roleBrainVersionId" uuid,
      "learningsVersionId" uuid, "projectionVersion" integer, "profileSnapshotId" uuid);

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
      occurred_at
    ) values (
      'autonomous_sourcing.judge_replay_requested',
      'autonomous_sourcing_judge_replay', created_replay_id,
      'member'::app.actor_kind, actor_record.id, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'replayId', created_replay_id,
        'jobRunId', created_job_run_id,
        'outboxEventId', created_outbox_id,
        'promptVersionId', p_prompt_version_id,
        'roleId', p_role_id,
        'maxDecisions', p_max_decisions,
        'costCapMicroUsd', p_cost_cap_micro_usd,
        'scopeCount', n_scope,
        'selectedCount', n_selected,
        'excludedConsentCount', n_consent,
        'skippedRedactedCount', n_redacted,
        'skippedProjectionCount', n_projection,
        'skippedSuppressedCount', n_suppressed),
      as_of);
    update app.idempotency_records as record_row set
      status = 'completed',
      resource_type = 'autonomous_sourcing_judge_replay',
      resource_id = created_replay_id,
      response_json = pg_catalog.jsonb_build_object(
        'outcome', 'requested',
        'replayId', created_replay_id,
        'outboxEventId', created_outbox_id),
      completed_at = as_of
    where record_row.id = idempotency_record.id;
    result_outcome := 'requested';
    out_replay_id := created_replay_id;
    out_outbox_id := created_outbox_id;
  end;

  return query select result_outcome, out_replay_id, out_outbox_id, n_scope, n_selected,
    n_consent, n_redacted, n_projection, n_suppressed, n_batches, n_cost, replayed;
end
$function$;

-- A replay's report as counts and nothing else: the replay's own row (its prompt, limits, status, cost
-- and the counts the request selected), how its results ended, the cube of judged results by population,
-- whether the replayed prompt had judged the result originally, the original verdict, the replay verdict
-- and the Member's decision, and how many readings were compared with the original judgement's and how
-- many were equal. The domain package turns these into the agreement scores. The door is stable and takes
-- no lock. It returns no profile, reason, evidence, note, name or person, result or decision identifier.
-- Outcomes: loaded, not_found.
create function private.read_autonomous_sourcing_judge_replay_report(p_replay_id uuid)
returns table (
  outcome text,
  replay_json jsonb,
  cube_json jsonb,
  readings_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  replay_value jsonb;
  cube_value jsonb;
  readings_value jsonb;
begin
  if p_replay_id is null then
    return query select 'not_found'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id;
  if replay_record.id is null then
    return query select 'not_found'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', replay_record.id,
    'kind', replay_record.kind,
    'status', replay_record.status,
    'stopReason', replay_record.stop_reason,
    'errorCode', replay_record.error_code,
    'promptVersionId', replay_record.prompt_version_id,
    'roleId', replay_record.role_id,
    'maxDecisions', replay_record.max_decisions,
    'costCapMicroUsd', replay_record.cost_cap_micro_usd,
    'costMicroUsd', replay_record.cost_micro_usd,
    'counts', pg_catalog.jsonb_build_object(
      'scope', replay_record.scope_count,
      'selected', replay_record.selected_count,
      'excludedConsent', replay_record.excluded_consent_count,
      'skippedRedacted', replay_record.skipped_redacted_count,
      'skippedProjection', replay_record.skipped_projection_count,
      'skippedSuppressed', replay_record.skipped_suppressed_count),
    'results', pg_catalog.jsonb_build_object(
      'pending', (pg_catalog.count(*) filter (where result_row.status = 'pending')),
      'judged', (pg_catalog.count(*) filter (where result_row.status = 'judged')),
      'invalid', (pg_catalog.count(*) filter (where result_row.status = 'invalid')),
      'notReached', (pg_catalog.count(*) filter (where result_row.status = 'not_reached')),
      'skippedProfileRedacted', (pg_catalog.count(*) filter (
        where result_row.skip_reason = 'profile_redacted')),
      'skippedConsentWithdrawn', (pg_catalog.count(*) filter (
        where result_row.skip_reason = 'consent_withdrawn')),
      'skippedSuppressed', (pg_catalog.count(*) filter (
        where result_row.skip_reason = 'suppressed'))),
    'createdAt', replay_record.created_at,
    'completedAt', replay_record.completed_at)
  into replay_value
  from app.autonomous_sourcing_judge_replay_results as result_row
  where result_row.replay_id = replay_record.id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'population', cell.population,
      'samePrompt', cell.same_prompt,
      'original', cell.original_verdict,
      'replay', cell.replay_verdict,
      'human', cell.human_decision,
      'count', cell.cell_count)
    order by cell.population, cell.same_prompt, cell.original_verdict, cell.replay_verdict,
      cell.human_decision), '[]'::jsonb)
  into cube_value
  from (
    select
      case when result_row.reject_sample then 'sample' else 'queue' end as population,
      result_row.original_prompt_version_id = replay_record.prompt_version_id as same_prompt,
      result_row.original_verdict,
      result_row.replay_verdict,
      result_row.human_decision,
      (pg_catalog.count(*))::integer as cell_count
    from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = replay_record.id and result_row.status = 'judged'
    group by 1, 2, 3, 4, 5
  ) as cell;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'population', pair.population,
      'samePrompt', pair.same_prompt,
      'compared', pair.compared_count,
      'matching', pair.matching_count)
    order by pair.population, pair.same_prompt), '[]'::jsonb)
  into readings_value
  from (
    select
      case when result_row.reject_sample then 'sample' else 'queue' end as population,
      result_row.original_prompt_version_id = replay_record.prompt_version_id as same_prompt,
      (pg_catalog.count(*))::integer as compared_count,
      (pg_catalog.count(*) filter (
        where original_reading.entry ->> 'reading' = replay_reading.entry ->> 'reading'))::integer
        as matching_count
    from app.autonomous_sourcing_judge_replay_results as result_row
    join app.autonomous_sourcing_judgements as judgement_row
      on judgement_row.id = result_row.judgement_id
      and judgement_row.result_id = result_row.result_id
    cross join lateral pg_catalog.jsonb_array_elements(result_row.readings_json)
      as replay_reading(entry)
    join lateral pg_catalog.jsonb_array_elements(judgement_row.must_have_readings_json)
      as original_reading(entry)
      on original_reading.entry ->> 'stableKey' = replay_reading.entry ->> 'stableKey'
    where result_row.replay_id = replay_record.id and result_row.status = 'judged'
    group by 1, 2
  ) as pair;

  return query select 'loaded'::text, replay_value, cube_value, readings_value;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Worker doors. Lock order: replay, job run, batch, AI run, replay results.
-- ---------------------------------------------------------------------------

-- Claim: take the lease for the replay's job. A replay that already ended, or whose job did, is stale; a
-- live lease is busy. A lapsed lease's attempt is settled as interrupted and charged, never sent again.
-- The first claim plans the batches, once, from the results the request saved: one Role, one Role Brain
-- version and one learnings version to a batch, at most eight results and 32,000 characters.
create function private.claim_autonomous_sourcing_judge_replay(p_replay_id uuid)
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
#variable_conflict use_column
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  claimed_time timestamptz := pg_catalog.transaction_timestamp();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  pending_batches jsonb;
begin
  if p_replay_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
    and job_row.job_type = 'replay-autonomous-sourcing-judgement-v1'
    and job_row.subject_type = 'autonomous_sourcing_judge_replay'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;

  if replay_record.status in ('completed', 'failed')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::jsonb;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > claimed_time
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at, null::jsonb;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is not sent again.
  perform private.interrupt_autonomous_sourcing_judge_replay_batches(replay_record.id);

  if replay_record.status = 'queued' then
    with items as (
      select result_row.result_id, result_row.role_id,
        result_row.role_brain_version_id as brain_id,
        result_row.learnings_version_id as learnings_id,
        600 + coalesce(pg_catalog.length(snapshot_row.profile_json ->> 'profileText'), 0)
          as characters,
        pg_catalog.row_number() over (
          order by result_row.decided_at desc, result_row.decision_id desc) as position
      from app.autonomous_sourcing_judge_replay_results as result_row
      join app.person_profile_snapshots as snapshot_row
        on snapshot_row.id = result_row.profile_snapshot_id
      where result_row.replay_id = replay_record.id and result_row.status = 'pending'
    ), planned as (
      select plan_row.result_id, plan_row.batch_index
      from private.autonomous_sourcing_judge_replay_plan(
        (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'resultId', item_row.result_id,
            'roleId', item_row.role_id,
            'brainId', item_row.brain_id,
            'learningsId', item_row.learnings_id,
            'characters', item_row.characters,
            'position', item_row.position) order by item_row.position), '[]'::jsonb)
          from items as item_row),
        32000, 8) as plan_row
    ), created as (
      insert into app.autonomous_sourcing_judge_replay_batches (
        replay_id, role_id, batch_index, role_brain_version_id, learnings_version_id,
        created_at, updated_at
      )
      select replay_record.id, item_row.role_id, planned_row.batch_index, item_row.brain_id,
        item_row.learnings_id, claimed_time, claimed_time
      from planned as planned_row
      join items as item_row on item_row.result_id = planned_row.result_id
      group by planned_row.batch_index, item_row.role_id, item_row.brain_id,
        item_row.learnings_id
      returning id, batch_index
    )
    update app.autonomous_sourcing_judge_replay_results as result_row set
      batch_id = created_row.id
    from planned as planned_row
    join created as created_row on created_row.batch_index = planned_row.batch_index
    where result_row.replay_id = replay_record.id
      and result_row.result_id = planned_row.result_id;

    update app.autonomous_sourcing_judge_replays as replay_row set
      status = 'judging',
      started_at = claimed_time,
      lock_version = replay_row.lock_version + 1,
      updated_at = claimed_time
    where replay_row.id = replay_record.id;
  end if;

  update app.job_runs as job_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1,
    started_at = coalesce(job_row.started_at, claimed_time),
    heartbeat_at = claimed_time
  where job_row.id = job_run_record.id;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'batchId', batch_row.id,
      'batchIndex', batch_row.batch_index,
      'attemptCount', batch_row.attempt_count)
    order by batch_row.batch_index), '[]'::jsonb)
  into pending_batches
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.replay_id = replay_record.id and batch_row.status = 'pending'
    and batch_row.attempt_count < 2;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at, pending_batches;
end
$function$;

-- Begin: admit one attempt of one batch, after the claim and before the model. It checks the claim, the
-- batch and the prompt row, which it reads by id and refuses once it is retired (an inactive row is the
-- point), and the replay's cost cap, counting every claimed batch at the reserve. A batch that would take
-- the replay past the cap answers cost_cap_reached and writes nothing. Otherwise each member is checked
-- again at this moment, the last before its profile leaves: a profile cleaned up since the request, a
-- Company that does not allow training use now (at the decision's time, at the request's and at this
-- moment, so a correction recorded with an earlier effective date counts too) and a person under a live
-- suppression are skipped and counted and never sent. The members that remain are returned with the inputs
-- the original judgement was given, and the AI run and the claimed batch are written so the attempt is
-- never sent twice. Outcomes: admitted, already_settled, busy, prompt_unavailable, cost_cap_reached,
-- stale, not_found, invalid_request.
create function private.begin_autonomous_sourcing_judge_replay_batch(
  p_replay_id uuid,
  p_claim_token uuid,
  p_batch_id uuid
)
returns table (
  outcome text,
  batch_claim_token uuid,
  ai_run_id uuid,
  attempt_number integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  projection_version integer,
  role_brain_json jsonb,
  learnings_version_id uuid,
  learnings_json jsonb,
  examples_json jsonb,
  rows_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  batch_record app.autonomous_sourcing_judge_replay_batches%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  begun_time timestamptz := pg_catalog.transaction_timestamp();
  consent_time timestamptz := pg_catalog.clock_timestamp();
  claimed_reserved bigint;
  next_attempt integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_batch_token uuid := pg_catalog.gen_random_uuid();
  sent_rows jsonb;
  sent_result_ids jsonb;
  sent_snapshot_ids jsonb;
  brain_value jsonb;
  lines_value jsonb;
  examples_value jsonb;
  result_outcome text;
begin
  <<door>>
  begin
    if p_replay_id is null or p_claim_token is null or p_batch_id is null then
      result_outcome := 'invalid_request';
      exit door;
    end if;
    select replay_row.* into replay_record
    from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.id = p_replay_id
    for update;
    if replay_record.id is null then
      result_outcome := 'not_found';
      exit door;
    end if;
    select job_row.* into job_run_record
    from app.job_runs as job_row
    where job_row.id = replay_record.job_run_id
    for update;
    if replay_record.status <> 'judging'
      or job_run_record.status <> 'processing'
      or job_run_record.claim_token is distinct from p_claim_token
      or job_run_record.lease_expires_at is null
      or job_run_record.lease_expires_at <= begun_time
    then
      result_outcome := 'stale';
      exit door;
    end if;

    select batch_row.* into batch_record
    from app.autonomous_sourcing_judge_replay_batches as batch_row
    where batch_row.id = p_batch_id and batch_row.replay_id = replay_record.id
    for update;
    if batch_record.id is null then
      result_outcome := 'not_found';
      exit door;
    end if;
    if batch_record.status in ('persisted', 'failed') or batch_record.attempt_count >= 2 then
      result_outcome := 'already_settled';
      exit door;
    end if;
    if batch_record.status = 'claimed' then
      result_outcome := 'busy';
      exit door;
    end if;

    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.id = replay_record.prompt_version_id
      and prompt_row.capability = 'autonomous_sourcing_judgement'
      and prompt_row.retired_at is null;
    if prompt_record.id is null then
      result_outcome := 'prompt_unavailable';
      exit door;
    end if;

    -- A claimed batch is paid for before its cost is recorded, so each one holds the reserve against
    -- the cap.
    select pg_catalog.count(*) * reserve into claimed_reserved
    from app.autonomous_sourcing_judge_replay_batches as batch_row
    where batch_row.replay_id = replay_record.id and batch_row.status = 'claimed';
    if replay_record.cost_micro_usd + claimed_reserved + reserve
      > replay_record.cost_cap_micro_usd then
      result_outcome := 'cost_cap_reached';
      exit door;
    end if;

    update app.autonomous_sourcing_judge_replay_results as result_row set
      status = 'skipped',
      skip_reason = checked.reason,
      invalid_reason = null,
      attempt = null,
      ai_run_id = null,
      settled_at = begun_time
    from (
      select member_row.id,
        case
          when not private.company_training_use_allowed_at(role_row.company_id, member_row.decided_at)
            or not private.company_training_use_allowed_at(role_row.company_id, replay_record.created_at)
            or not private.company_training_use_allowed_at(role_row.company_id, consent_time)
            then 'consent_withdrawn'
          when snapshot_row.profile_redacted_at is not null then 'profile_redacted'
          when private.find_person_suppression(role_row.company_id, source_row.person_id)
            is not null then 'suppressed'
        end as reason
      from app.autonomous_sourcing_judge_replay_results as member_row
      join app.autonomous_sourcing_results as source_row
        on source_row.id = member_row.result_id and source_row.role_id = member_row.role_id
      join app.roles as role_row on role_row.id = member_row.role_id
      join app.person_profile_snapshots as snapshot_row
        on snapshot_row.id = member_row.profile_snapshot_id
      where member_row.replay_id = replay_record.id
        and member_row.batch_id = batch_record.id
        and member_row.status = 'pending'
    ) as checked
    where result_row.id = checked.id and checked.reason is not null;

    select
      coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'resultId', member.result_id,
          'profileSnapshotId', member.profile_snapshot_id,
          'profileJson', member.profile_json)
        order by member.decided_at desc, member.decision_id desc), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(member.result_id
        order by member.decided_at desc, member.decision_id desc), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(member.profile_snapshot_id
        order by member.decided_at desc, member.decision_id desc), '[]'::jsonb)
    into sent_rows, sent_result_ids, sent_snapshot_ids
    from (
      select member_row.result_id, member_row.profile_snapshot_id, member_row.decided_at,
        member_row.decision_id, snapshot_row.profile_json
      from app.autonomous_sourcing_judge_replay_results as member_row
      join app.person_profile_snapshots as snapshot_row
        on snapshot_row.id = member_row.profile_snapshot_id
      where member_row.replay_id = replay_record.id
        and member_row.batch_id = batch_record.id
        and member_row.status = 'pending'
    ) as member;
    if pg_catalog.jsonb_array_length(sent_result_ids) = 0 then
      update app.autonomous_sourcing_judge_replay_batches as batch_row set
        status = 'persisted',
        settled_at = begun_time,
        updated_at = begun_time
      where batch_row.id = batch_record.id;
      result_outcome := 'already_settled';
      exit door;
    end if;

    brain_value := private.autonomous_sourcing_judge_brain_json(batch_record.role_brain_version_id);
    select learnings.lines_json, learnings.examples_json into lines_value, examples_value
    from private.autonomous_sourcing_judge_learnings(
      batch_record.role_id, batch_record.learnings_version_id) as learnings;

    next_attempt := batch_record.attempt_count + 1;
    insert into app.ai_runs (
      id, capability, prompt_version_id, provider, model, status, idempotency_key,
      input_manifest_json, started_at
    ) values (
      new_run_id, 'autonomous_sourcing_judgement_replay', prompt_record.id,
      prompt_record.provider, prompt_record.model_default,
      'processing'::app.work_status,
      'autonomous-sourcing-judge-replay:' || replay_record.id::text || ':'
        || batch_record.id::text || ':' || next_attempt::text,
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'replayId', replay_record.id,
        'batchId', batch_record.id,
        'attemptNumber', next_attempt,
        'promptVersionId', prompt_record.id,
        'roleBrainVersionId', batch_record.role_brain_version_id,
        'learningsVersionId', batch_record.learnings_version_id,
        'projectionVersion', private.autonomous_sourcing_judge_projection_version(),
        'resultIds', sent_result_ids,
        'profileSnapshotIds', sent_snapshot_ids),
      begun_time
    );
    insert into app.ai_run_sources (
      ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
    )
    select new_run_id, (sent.ordinality - 1)::integer, 'person_profile_snapshot',
      (sent.entry ->> 'profileSnapshotId')::uuid, snapshot_row.content_checksum,
      sent.entry ->> 'resultId'
    from pg_catalog.jsonb_array_elements(sent_rows) with ordinality as sent(entry, ordinality)
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = (sent.entry ->> 'profileSnapshotId')::uuid;

    update app.autonomous_sourcing_judge_replay_batches as batch_row set
      status = 'claimed',
      attempt_count = next_attempt,
      current_ai_run_id = new_run_id,
      claim_token = new_batch_token,
      lease_expires_at = job_run_record.lease_expires_at,
      updated_at = begun_time
    where batch_row.id = batch_record.id;
    result_outcome := 'admitted';
  end;

  if result_outcome <> 'admitted' then
    return query select result_outcome, null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::integer, null::jsonb, null::uuid,
      null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;
  return query select result_outcome, new_batch_token, new_run_id, next_attempt,
    prompt_record.id, prompt_record.model_default, prompt_record.prompt_template,
    prompt_record.output_schema_json, prompt_record.reasoning_effort,
    private.autonomous_sourcing_judge_projection_version(), brain_value,
    batch_record.learnings_version_id, lines_value, examples_value, sent_rows;
end
$function$;

-- Settle: record one attempt and its cost. The provider was paid whatever the answer was, so the replay's
-- claim is not checked; the batch's own token, its run and the run's open state are. A stopped or
-- taken-over attempt keeps its answer only when this door settled it, and a run recovery interrupted is
-- stale. A row is exactly {antiPatternKeys, invalidReason, modelVerdict, readings, resultId, status,
-- verdict}: there is no evidence and no reason to store, and a row with any other key is refused, as is a
-- reading set that is not exactly the must-haves of the batch's Role Brain version, an anti-pattern key
-- the version does not have, a result the attempt did not send and a verdict the rules forbid. A refusal
-- writes nothing and leaves the batch claimed. An invalid answer is asked once more: the result stays
-- pending after the first attempt and is invalid after the second. Outcomes: settled, replayed, stale,
-- not_found, invalid_request. Raises 22023 for an invalid cost.
create function private.settle_autonomous_sourcing_judge_replay_batch(
  p_batch_id uuid,
  p_batch_claim_token uuid,
  p_ai_run_id uuid,
  p_outcome text,
  p_rows jsonb,
  p_error_code text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (
  outcome text,
  judged_count integer,
  invalid_count integer,
  not_reached_count integer,
  batch_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  batch_record app.autonomous_sourcing_judge_replay_batches%rowtype;
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  run_record app.ai_runs%rowtype;
  row_entry record;
  must_have_keys text[];
  anti_pattern_keys text[];
  reading_keys text[];
  hit_keys text[];
  sent_ids jsonb;
  seen_result_ids uuid[] := array[]::uuid[];
  was_open boolean;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  charged bigint;
  n_judged integer := 0;
  n_invalid integer := 0;
  n_not_reached integer := 0;
  closed_invalid integer;
  closed_not_reached integer;
  n_waiting integer;
  new_batch_status text;
  run_error_code text;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  if p_batch_id is null or p_batch_claim_token is null or p_ai_run_id is null
    or p_outcome is null or p_outcome not in ('answered', 'provider_failed', 'judge_unavailable')
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or (p_outcome = 'answered' and (
      p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array'
      or pg_catalog.jsonb_array_length(p_rows) > 8 or p_error_code is not null))
    or (p_outcome <> 'answered' and p_rows is not null)
    or (p_outcome = 'provider_failed' and (p_error_code is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied',
      'provider_rate_limited', 'provider_refused', 'provider_timeout',
      'provider_unavailable', 'provider_unknown_failure')))
    or (p_outcome = 'judge_unavailable' and (p_error_code is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied')))
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::text;
    return;
  end if;

  select batch_row.* into batch_record
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.id = p_batch_id;
  if batch_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer, null::text;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = batch_record.replay_id
  for update;
  select batch_row.* into batch_record
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.id = p_batch_id
  for update;
  select run_row.* into run_record
  from app.ai_runs as run_row
  where run_row.id = p_ai_run_id
    and run_row.capability = 'autonomous_sourcing_judgement_replay'
    and run_row.input_manifest_json ->> 'batchId' = p_batch_id::text
  for update;
  if run_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer, null::text;
    return;
  end if;

  -- An attempt this door already settled is not charged or written again; one recovery interrupted wrote
  -- nothing and is stale.
  if run_record.status not in ('pending'::app.work_status, 'processing'::app.work_status) then
    if run_record.error_code is distinct from 'workflow_interrupted' then
      select
        (pg_catalog.count(*) filter (where result_row.status = 'judged'))::integer,
        (pg_catalog.count(*) filter (where result_row.status = 'invalid'))::integer
      into n_judged, n_invalid
      from app.autonomous_sourcing_judge_replay_results as result_row
      where result_row.ai_run_id = p_ai_run_id;
      return query select 'replayed'::text, n_judged, n_invalid, 0,
        case when batch_record.status = 'pending' then 'pending' else 'persisted' end;
      return;
    end if;
    return query select 'stale'::text, null::integer, null::integer, null::integer, null::text;
    return;
  end if;
  if batch_record.status <> 'claimed'
    or batch_record.claim_token is distinct from p_batch_claim_token
    or batch_record.current_ai_run_id is distinct from p_ai_run_id then
    return query select 'stale'::text, null::integer, null::integer, null::integer, null::text;
    return;
  end if;

  was_open := private.ai_run_is_open(p_ai_run_id);

  if p_outcome = 'answered' then
    sent_ids := run_record.input_manifest_json -> 'resultIds';
    select coalesce(pg_catalog.array_agg(item_row.stable_key order by item_row.stable_key
        collate pg_catalog."C") filter (where item_row.section = 'must_have'),
        array[]::text[]),
      coalesce(pg_catalog.array_agg(item_row.stable_key order by item_row.stable_key
        collate pg_catalog."C") filter (where item_row.section = 'anti_pattern'),
        array[]::text[])
    into must_have_keys, anti_pattern_keys
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = batch_record.role_brain_version_id
      and item_row.section in ('must_have', 'anti_pattern');

    -- Validate every row before any write, so a refusal writes nothing.
    for row_entry in
      select entry.value as entry
      from pg_catalog.jsonb_array_elements(p_rows) as entry(value)
    loop
      if pg_catalog.jsonb_typeof(row_entry.entry) <> 'object'
        or (select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
          from pg_catalog.jsonb_object_keys(row_entry.entry) as entry_key(key))
          is distinct from array['antiPatternKeys', 'invalidReason', 'modelVerdict',
            'readings', 'resultId', 'status', 'verdict']::text[]
        or pg_catalog.jsonb_typeof(row_entry.entry -> 'resultId') <> 'string'
        or (row_entry.entry ->> 'resultId')
          !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or (row_entry.entry ->> 'status') is null
        or (row_entry.entry ->> 'status') not in ('judged', 'invalid')
      then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::text;
        return;
      end if;
      if (row_entry.entry ->> 'resultId')::uuid = any (seen_result_ids)
        or not (sent_ids ? (row_entry.entry ->> 'resultId'))
        or not exists (
          select 1 from app.autonomous_sourcing_judge_replay_results as result_row
          where result_row.replay_id = batch_record.replay_id
            and result_row.batch_id = batch_record.id
            and result_row.result_id = (row_entry.entry ->> 'resultId')::uuid
            and result_row.status = 'pending')
      then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::text;
        return;
      end if;
      seen_result_ids := seen_result_ids || (row_entry.entry ->> 'resultId')::uuid;

      if row_entry.entry ->> 'status' = 'judged' then
        if pg_catalog.jsonb_typeof(row_entry.entry -> 'readings') <> 'array'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'antiPatternKeys') <> 'array'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'invalidReason') <> 'null'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'modelVerdict') <> 'string'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'verdict') <> 'string'
          or exists (
            select 1
            from pg_catalog.jsonb_array_elements(row_entry.entry -> 'antiPatternKeys') as hit(entry)
            where pg_catalog.jsonb_typeof(hit.entry) <> 'string')
        then
          return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::text;
          return;
        end if;
        select coalesce(pg_catalog.array_agg(hit.stable_key), array[]::text[]) into hit_keys
        from pg_catalog.jsonb_array_elements_text(row_entry.entry -> 'antiPatternKeys')
          as hit(stable_key);
        if not private.autonomous_sourcing_replay_verdict_is_bounded(
            row_entry.entry -> 'readings', hit_keys,
            row_entry.entry ->> 'modelVerdict', row_entry.entry ->> 'verdict')
        then
          return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::text;
          return;
        end if;
        select coalesce(pg_catalog.array_agg(reading.entry ->> 'stableKey'
            order by (reading.entry ->> 'stableKey') collate pg_catalog."C"), array[]::text[])
        into reading_keys
        from pg_catalog.jsonb_array_elements(row_entry.entry -> 'readings') as reading(entry);
        if reading_keys is distinct from must_have_keys
          or not (hit_keys <@ anti_pattern_keys) then
          return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::text;
          return;
        end if;
      else
        if pg_catalog.jsonb_typeof(row_entry.entry -> 'readings') <> 'null'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'antiPatternKeys') <> 'null'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'modelVerdict') <> 'null'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'verdict') <> 'null'
          or pg_catalog.jsonb_typeof(row_entry.entry -> 'invalidReason') <> 'string'
          or (row_entry.entry ->> 'invalidReason') not in (
            'output_invalid', 'missing_from_answer', 'must_have_coverage',
            'unknown_anti_pattern', 'protected_attribute')
        then
          return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::text;
          return;
        end if;
      end if;
    end loop;

    for row_entry in
      select entry.value as entry
      from pg_catalog.jsonb_array_elements(p_rows) as entry(value)
    loop
      if row_entry.entry ->> 'status' = 'judged' then
        update app.autonomous_sourcing_judge_replay_results as result_row set
          status = 'judged',
          replay_model_verdict = row_entry.entry ->> 'modelVerdict',
          replay_verdict = row_entry.entry ->> 'verdict',
          readings_json = row_entry.entry -> 'readings',
          anti_pattern_keys = array(
            select hit.stable_key
            from pg_catalog.jsonb_array_elements_text(row_entry.entry -> 'antiPatternKeys')
              with ordinality as hit(stable_key, position)
            order by hit.position),
          invalid_reason = null,
          attempt = batch_record.attempt_count,
          ai_run_id = p_ai_run_id,
          settled_at = settled_time
        where result_row.replay_id = batch_record.replay_id
          and result_row.result_id = (row_entry.entry ->> 'resultId')::uuid;
        n_judged := n_judged + 1;
      elsif batch_record.attempt_count >= 2 then
        update app.autonomous_sourcing_judge_replay_results as result_row set
          status = 'invalid',
          invalid_reason = row_entry.entry ->> 'invalidReason',
          attempt = batch_record.attempt_count,
          ai_run_id = p_ai_run_id,
          settled_at = settled_time
        where result_row.replay_id = batch_record.replay_id
          and result_row.result_id = (row_entry.entry ->> 'resultId')::uuid;
        n_invalid := n_invalid + 1;
      else
        update app.autonomous_sourcing_judge_replay_results as result_row set
          invalid_reason = row_entry.entry ->> 'invalidReason',
          attempt = batch_record.attempt_count,
          ai_run_id = p_ai_run_id
        where result_row.replay_id = batch_record.replay_id
          and result_row.result_id = (row_entry.entry ->> 'resultId')::uuid;
      end if;
    end loop;
  end if;

  -- The second attempt is the last: whatever still waits is closed. A judge that was never reached (not
  -- configured, refused, no credit) used no attempt on the profiles, so they keep waiting for the end of
  -- the replay.
  if batch_record.attempt_count >= 2 and p_outcome <> 'judge_unavailable' then
    select closed.invalid_count, closed.not_reached_count
    into closed_invalid, closed_not_reached
    from private.close_autonomous_sourcing_judge_replay_rows(
      batch_record.replay_id, batch_record.id) as closed;
    n_invalid := n_invalid + closed_invalid;
    n_not_reached := n_not_reached + closed_not_reached;
  end if;
  select (pg_catalog.count(*))::integer into n_waiting
  from app.autonomous_sourcing_judge_replay_results as result_row
  where result_row.batch_id = batch_record.id and result_row.status = 'pending';

  run_error_code := case p_outcome when 'answered' then null else p_error_code end;
  update app.ai_runs as run_row set
    status = case when p_outcome = 'answered'
      then 'succeeded'::app.work_status else 'failed'::app.work_status end,
    error_code = run_error_code,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    completed_at = settled_time
  where run_row.id = p_ai_run_id;

  charged := case
    when p_ai_cost_calculation_status = 'calculated' then p_ai_cost_micro_usd
    when p_outcome = 'judge_unavailable' then 0
    else reserve end;
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);

  new_batch_status := case when n_waiting = 0 then 'persisted' else 'pending' end;
  update app.autonomous_sourcing_judge_replay_batches as batch_row set
    status = new_batch_status,
    claim_token = null,
    lease_expires_at = null,
    current_ai_run_id = null,
    cost_micro_usd = least(batch_row.cost_micro_usd + charged, 1000000000),
    settled_at = case when new_batch_status = 'persisted' then settled_time else null end,
    updated_at = settled_time
  where batch_row.id = batch_record.id;
  update app.autonomous_sourcing_judge_replays as replay_row set
    cost_micro_usd = least(replay_row.cost_micro_usd + charged, 1000000000),
    lock_version = replay_row.lock_version + 1,
    updated_at = settled_time
  where replay_row.id = replay_record.id;

  return query select 'settled'::text, n_judged, n_invalid, n_not_reached, new_batch_status;
end
$function$;

-- Release: hand the replay's job back so the next step claims cleanly. Refused while a batch is claimed,
-- because the claimant has not finished with the provider.
create function private.release_autonomous_sourcing_judge_replay(
  p_replay_id uuid,
  p_claim_token uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_replay_id is null or p_claim_token is null then
    return query select 'stale'::text;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null then
    return query select 'stale'::text;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
  for update;

  if replay_record.status <> 'judging'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_judge_replay_batches as batch_row
    where batch_row.replay_id = replay_record.id and batch_row.status = 'claimed'
  ) then
    return query select 'invalid_state'::text;
    return;
  end if;

  update app.job_runs as job_row set
    status = 'pending'::app.work_status,
    claim_token = null,
    lease_expires_at = null,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_row.id = job_run_record.id;
  return query select 'released'::text;
end
$function$;

-- Finalize: end the replay under the claim. Whatever still waits is closed (an invalid first answer is
-- invalid, everything else is not reached), batches that never ran fail as not reached, the stop reason is
-- recorded, and the job run succeeds. Outcomes: finalized, replayed (already completed), stale, not_found,
-- invalid_request.
create function private.finalize_autonomous_sourcing_judge_replay(
  p_replay_id uuid,
  p_claim_token uuid,
  p_stop_reason text
)
returns table (
  outcome text,
  judged_count integer,
  invalid_count integer,
  skipped_count integer,
  not_reached_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  finished record;
begin
  if p_replay_id is null or p_claim_token is null
    or (p_stop_reason is not null and p_stop_reason not in (
      'cost_cap_reached', 'prompt_unavailable', 'judge_unavailable', 'rounds_exhausted'))
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
      null::integer;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer,
      null::integer;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
  for update;

  if replay_record.status = 'completed' then
    return query select 'replayed'::text,
      (pg_catalog.count(*) filter (where result_row.status = 'judged'))::integer,
      (pg_catalog.count(*) filter (where result_row.status = 'invalid'))::integer,
      (pg_catalog.count(*) filter (where result_row.status = 'skipped'))::integer,
      (pg_catalog.count(*) filter (where result_row.status = 'not_reached'))::integer
    from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = replay_record.id;
    return;
  end if;
  if replay_record.status <> 'judging'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::integer, null::integer, null::integer,
      null::integer;
    return;
  end if;

  select finish_row.* into finished
  from private.finish_autonomous_sourcing_judge_replay(
    replay_record.id, 'completed', p_stop_reason, null, 'succeeded') as finish_row;
  return query select 'finalized'::text, finished.judged_count, finished.invalid_count,
    finished.skipped_count, finished.not_reached_count;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that finishes wins and an
-- abandoned final claim becomes visible as retries exhausted. What a crash left in flight is settled
-- first and charged. Outcomes: dead_lettered, busy with the lease end, replayed, not_found.
create function private.dead_letter_autonomous_sourcing_judge_replay(p_replay_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_replay_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
  for update;

  if replay_record.status in ('completed', 'failed')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_run_record.lease_expires_at;
    return;
  end if;

  perform private.finish_autonomous_sourcing_judge_replay(
    replay_record.id, 'failed', null, 'workflow_retries_exhausted', 'dead_lettered');
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_judge_projection_version() is
  'PRO-662. The profile projection version the judge''s begin door sends, 1. Replay selection skips a judgement made under another version, and never projects a profile again. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_replay_verdict_is_bounded(jsonb, text[], text, text) is
  'PRO-662. True only for a stored replay verdict the judge''s rules allow with no evidence and no reason: readings exactly {reading, stableKey}, hits as keys, a final verdict no higher than the model''s, no for any not_met reading or hit, strong only when every reading is met. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_judge_brain_json(uuid) is
  'PRO-662. The Role Brain JSON the judge''s begin door builds for a Role Brain version: the must-haves and anti-patterns with stable keys, the plain-text sections cut at 1,000 characters and twenty to a section, and every must-have key. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_judge_learnings(uuid, uuid) is
  'PRO-662. The lines and the examples (decision, judge verdict and quick picks, never a note or a profile) of a Role''s learnings version, as the judge''s begin door v2 reads them; empty for a null version. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_judge_replay_eligible(uuid, timestamp with time zone) is
  'PRO-662. The current decisions of one Role or every Role as of a time, each with the one reason it is left out, if it is: consent (the Company did not allow training use at the decision''s time or the time asked), redacted, projection or suppressed. A current decision is the one no decision made by the time supersedes. Newest decision first. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_judge_replay_plan(jsonb, integer, integer) is
  'PRO-662. Cuts replay results into batches of one Role, one Role Brain version and one learnings version, at most a row cap and a character budget each. Reads no table. Helper, granted to no runtime.';
comment on function private.close_autonomous_sourcing_judge_replay_rows(uuid, uuid) is
  'PRO-662. Ends the pending results of a replay, or of one batch: invalid when the first answer was invalid, else not reached. The caller holds the replay. Helper, granted to no runtime.';
comment on function private.interrupt_autonomous_sourcing_judge_replay_batches(uuid) is
  'PRO-662. Settles the attempts a crash left claimed as failed with workflow_interrupted and charges the reserve to the batch and the replay; a batch with an attempt left is pending again. The caller holds the replay. Helper, granted to no runtime.';
comment on function private.finish_autonomous_sourcing_judge_replay(uuid, text, text, text, text) is
  'PRO-662. Ends a replay as completed or failed after settling anything a crash left in flight, closing its pending results and failing the batches that never ran, ends its job run and writes one audit row. The caller holds the replay and its job run. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_replay_count_between(uuid[], timestamp with time zone, timestamp with time zone) is
  'PRO-662. The distinct replays that have a batch of any of the given Roles, by the time each was requested (exclusive start, null for none; inclusive end). The all-Roles total of the outcome metrics reads it, so a replay over several Roles counts once. No grant.';
comment on function private.autonomous_sourcing_replay_spend_between(uuid, timestamp with time zone, timestamp with time zone) is
  'PRO-661, PRO-662. A Role''s replay spend between two times (exclusive start, null for none; inclusive end), by the time each replay was requested: one row with the count of replays that have a batch of the Role and an AI cost part (charged, known, unknown), always. A replay batch belongs to one Role, so a replay over every Role splits its cost by Role. Replay cost is never part of a cycle''s cost, of a judgement batch, of a Role''s month spend or of any other figure; it is reported on its own line. No grant.';
comment on function private.request_autonomous_sourcing_judge_replay(uuid, uuid, uuid, uuid, integer, bigint, uuid, uuid, boolean) is
  'PRO-662. Operator only. Asks for a replay of one autonomous_sourcing_judgement prompt row, active or inactive and never retired, over one Role or every Role, with a most-decisions limit up to 1000 and a cost cap from one reserve to fifty dollars, or as a dry run answers what it would select and cost and writes nothing. Selects the current decisions of Companies that allowed training use at the decision and at the request, skipping and counting profiles cleaned up, another projection version and suppressed people; writes the replay, its results, a job run, an outbox event and an audit row in one transaction; one replay at a time. Never changes a prompt row. Outcomes: estimated, requested, replayed, actor_forbidden, invalid_request, cost_cap_too_low, prompt_not_found, prompt_retired, role_not_found, replay_active, nothing_to_replay, idempotency_conflict.';
comment on function private.read_autonomous_sourcing_judge_replay_report(uuid) is
  'PRO-662. Operator only. Reads a replay as counts: its row, how its results ended, the cube of judged results by population, same prompt, original verdict, replay verdict and decision, and the readings compared and equal. Stable, no lock, no profile, reason, evidence, note or person. Outcomes: loaded, not_found.';
comment on function private.claim_autonomous_sourcing_judge_replay(uuid) is
  'PRO-662. Worker only. Takes the lease for a replay''s job, 660 seconds; the first claim plans the batches. Outcomes: claimed with the pending batches, busy while a lease is live, stale for a replay or job that ended, not_found. A lapsed lease''s open attempt is settled as interrupted and charged.';
comment on function private.begin_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid) is
  'PRO-662. Worker only. The one door between the claim and the paid call. Reads the prompt row by id (refused once retired, an inactive row is allowed), refuses a batch that would pass the cost cap without writing, skips and counts members whose profile was cleaned up, whose Company no longer allows training use or whose person is suppressed, then writes the AI run and claims the batch and returns the inputs the original judgements were given. Outcomes: admitted, already_settled, busy, prompt_unavailable, cost_cap_reached, stale, not_found, invalid_request.';
comment on function private.settle_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text) is
  'PRO-662. Worker only. Settles the attempt''s cost, then stores each answered result as readings, anti-pattern keys and verdicts only, never evidence or a reason; an invalid answer is asked once more. Outcomes: settled, replayed (the run was already settled: nothing is charged twice), stale, not_found, invalid_request (nothing written, the batch stays claimed). Raises 22023 for an invalid cost.';
comment on function private.release_autonomous_sourcing_judge_replay(uuid, uuid) is
  'PRO-662. Worker only. Hands the replay''s job back after a step. Outcomes: released, stale, invalid_state while a batch is claimed.';
comment on function private.finalize_autonomous_sourcing_judge_replay(uuid, uuid, text) is
  'PRO-662. Worker only. Ends the replay under the claim with an optional stop reason: pending results are closed, unrun batches fail as not reached, the job run succeeds. Outcomes: finalized, replayed, stale, not_found, invalid_request.';
comment on function private.dead_letter_autonomous_sourcing_judge_replay(uuid) is
  'PRO-662. Worker only. The retries-exhausted state: ends the replay as failed with workflow_retries_exhausted once its lease lapsed, charging what a crash left in flight. Outcomes: dead_lettered, busy with the lease end, replayed, not_found.';

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.autonomous_sourcing_judge_projection_version()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_replay_verdict_is_bounded(jsonb, text[], text, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_judge_brain_json(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_judge_learnings(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_judge_replay_eligible(uuid, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_judge_replay_plan(jsonb, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.close_autonomous_sourcing_judge_replay_rows(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.interrupt_autonomous_sourcing_judge_replay_batches(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.finish_autonomous_sourcing_judge_replay(uuid, text, text, text, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_replay_spend_between(uuid, timestamp with time zone, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_replay_count_between(uuid[], timestamp with time zone, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

revoke all privileges on function private.request_autonomous_sourcing_judge_replay(uuid, uuid, uuid, uuid, integer, bigint, uuid, uuid, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.read_autonomous_sourcing_judge_replay_report(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.claim_autonomous_sourcing_judge_replay(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.settle_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.release_autonomous_sourcing_judge_replay(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.finalize_autonomous_sourcing_judge_replay(uuid, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.dead_letter_autonomous_sourcing_judge_replay(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.request_autonomous_sourcing_judge_replay(uuid, uuid, uuid, uuid, integer, bigint, uuid, uuid, boolean)
to provena_release_operator;
grant execute on function private.read_autonomous_sourcing_judge_replay_report(uuid)
to provena_release_operator;
grant execute on function private.claim_autonomous_sourcing_judge_replay(uuid)
to provena_worker;
grant execute on function private.begin_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid)
to provena_worker;
grant execute on function private.settle_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)
to provena_worker;
grant execute on function private.release_autonomous_sourcing_judge_replay(uuid, uuid)
to provena_worker;
grant execute on function private.finalize_autonomous_sourcing_judge_replay(uuid, uuid, text)
to provena_worker;
grant execute on function private.dead_letter_autonomous_sourcing_judge_replay(uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 10. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
  door text;
  helper text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_judge_replays',
    'autonomous_sourcing_judge_replay_batches',
    'autonomous_sourcing_judge_replay_results'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policies as policy_row
        where policy_row.schemaname = 'app' and policy_row.tablename = table_name
          and policy_row.policyname = 'backup_select') <> 1
      or exists (
        select 1
        from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
          ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
          ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
        cross join (values ('select'), ('insert'), ('update'), ('delete'),
          ('truncate'), ('references'), ('trigger')) as privilege(privilege_name)
        where pg_catalog.has_table_privilege(runtime_role.role_name,
          'app.' || table_name, privilege.privilege_name)) then
      raise exception 'A judge replay table is not locked down: %', table_name;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'job_runs_autonomous_sourcing_judge_replay_shape_check'
        and constraint_row.convalidated) <> 1 then
    raise exception 'The judge replay job run check is missing or not validated.';
  end if;

  -- The judge's begin doors are untouched: the replay reads their inputs and never replaces them.
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.begin_autonomous_sourcing_judgement_batch(uuid,uuid,uuid)'::pg_catalog.regprocedure),
      'autonomous_sourcing_judge_replay') <> 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure),
      'autonomous_sourcing_judge_replay') <> 0 then
    raise exception 'A judge begin door reads the replay.';
  end if;
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure),
      'autonomous_sourcing_judge_replay_batches') = 0 then
    raise exception 'The replay spend still reads no replay.';
  end if;

  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_autonomous_sourcing_outcome_metrics(uuid,uuid,uuid,timestamp with time zone,integer)'::pg_catalog.regprocedure),
      'autonomous_sourcing_replay_count_between') = 0 then
    raise exception 'The outcome metrics door does not count replays once.';
  end if;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.request_autonomous_sourcing_judge_replay(uuid,uuid,uuid,uuid,integer,bigint,uuid,uuid,boolean)'),
      ('private.read_autonomous_sourcing_judge_replay_report(uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE')
  ) then
    raise exception 'A judge replay operator door is callable by a role other than the release operator.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.claim_autonomous_sourcing_judge_replay(uuid)'),
      ('private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)'),
      ('private.settle_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)'),
      ('private.release_autonomous_sourcing_judge_replay(uuid,uuid)'),
      ('private.finalize_autonomous_sourcing_judge_replay(uuid,uuid,text)'),
      ('private.dead_letter_autonomous_sourcing_judge_replay(uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE')
  ) then
    raise exception 'A judge replay worker door is callable by a role other than the worker runtime.';
  end if;
  foreach door in array array[
    'private.request_autonomous_sourcing_judge_replay(uuid,uuid,uuid,uuid,integer,bigint,uuid,uuid,boolean)',
    'private.read_autonomous_sourcing_judge_replay_report(uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_release_operator', door, 'EXECUTE') then
      raise exception 'The release operator cannot call a judge replay door: %', door;
    end if;
  end loop;
  foreach door in array array[
    'private.claim_autonomous_sourcing_judge_replay(uuid)',
    'private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)',
    'private.settle_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)',
    'private.release_autonomous_sourcing_judge_replay(uuid,uuid)',
    'private.finalize_autonomous_sourcing_judge_replay(uuid,uuid,text)',
    'private.dead_letter_autonomous_sourcing_judge_replay(uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a judge replay door: %', door;
    end if;
  end loop;

  foreach helper in array array[
    'private.autonomous_sourcing_judge_projection_version()',
    'private.autonomous_sourcing_replay_verdict_is_bounded(jsonb,text[],text,text)',
    'private.autonomous_sourcing_judge_brain_json(uuid)',
    'private.autonomous_sourcing_judge_learnings(uuid,uuid)',
    'private.autonomous_sourcing_judge_replay_eligible(uuid,timestamp with time zone)',
    'private.autonomous_sourcing_judge_replay_plan(jsonb,integer,integer)',
    'private.close_autonomous_sourcing_judge_replay_rows(uuid,uuid)',
    'private.interrupt_autonomous_sourcing_judge_replay_batches(uuid)',
    'private.finish_autonomous_sourcing_judge_replay(uuid,text,text,text,text)',
    'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)',
    'private.autonomous_sourcing_replay_count_between(uuid[],timestamp with time zone,timestamp with time zone)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A judge replay helper is callable by a runtime role: %', helper;
    end if;
  end loop;
end
$check$;

-- Additive for a deployed build: three new tables, one check on a job type no deployed build writes, new
-- doors and helpers nothing deployed calls, and one replaced helper with the same signature and result
-- shape that only the outcome metrics door reads. The worker minimum moves to this revision with the worker
-- that calls the new doors; the web build calls nothing new, and the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261125070945', '20261117030958', null);

reset search_path;
reset role;

commit;
