begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-663. Replaying a learning prompt change on a time split. PRO-662's replay judges the results Members
-- decided again with one stored judge prompt; this adds a second kind of that replay. An operator names an
-- autonomous_sourcing_learning prompt row, active or inactive but not retired, and one Role. The request door
-- splits that Role's cycles in time, rebuilds the Role's learnings with the named prompt from the decisions
-- made before the test cycle began, and then judges the test cycle's decided results with those learnings
-- under the judge prompt the cycle itself used. The report scores agreement with the Members on decisions
-- made after the cut-off only, with PRO-662's cube and figures, unchanged.
--
-- The split. A cycle is decided when it showed at least one result and its Members decided at least
-- cycle_decided_percent (read from the policy version the cycle pinned) of the results it showed, counted by
-- PRO-647's private.autonomous_sourcing_cycle_decided_share. The test cycle E is the one named, or else the
-- decided cycle with the greatest number; the training cycle K is the decided cycle before E with the
-- greatest number; a Role with no E or no K is too_few_decided_cycles. The cut-off C is E's created_at, the
-- instant E pinned its policy, Role Brain and learnings, so the replay learns from what production could
-- have known when E's own learnings were fixed. The training set is the Role's decisions made before C
-- that were current at C (none superseded before C), of a Company that allowed training use at the
-- decision's time and at the request's time, newest first up to the learning_decisions_max of E's policy
-- version, written as a snapshot table before anything is sent. The scored set is the current decisions of
-- E's results made after C, selected by PRO-662's eligible helper. The base learnings B are E's pinned
-- learnings version, else the Role's newest version created before C: B's human lines and the dismissals up
-- to B go to the agent, B's agent lines do not.
--
-- A learning replay writes nothing to the Role's learnings pointer, versions, lines, citations, examples,
-- dismissals or learning runs, nothing to a prompt row, judgement, decision, candidacy, cycle or Role month
-- spend. Its learnings live on the replay row, screened like real learnings, and are returned by no door.
-- Its learning AI runs carry the capability autonomous_sourcing_learning_replay, count towards the replay's
-- cost cap and the replay line of the outcome metrics, and never towards a Role's month spend.
--
-- Doors:
--   private.request_autonomous_sourcing_learning_replay(...)                   operator
--   private.begin_autonomous_sourcing_judge_replay_learning(replay, token)      worker
--   private.record_autonomous_sourcing_judge_replay_learning_attempt(...)       worker
--   private.complete_autonomous_sourcing_judge_replay_learning(...)             worker
--     Lock order of every worker door: replay, job run, batch, AI run, replay results. The new request door
--     writes inside one transaction and a dry run takes no lock. The report door stays stable and takes no
--     lock.
--
-- Rolling compatibility: a widened kind check and stop reason check, new nullable or defaulted columns, one
-- new table, new doors and helpers nothing deployed calls, and replaced bodies with the same signatures and
-- result shapes. Only a learning replay reaches the new outcomes of a patched door, and only the new
-- operator door creates one. The ledger floor and the web minimum stay; the worker minimum moves with the
-- worker that calls the new doors.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
  function_signature text;
  constraint_name text;
  column_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_judge_replays',
    'autonomous_sourcing_judge_replay_batches',
    'autonomous_sourcing_judge_replay_results',
    'autonomous_sourcing_learnings',
    'autonomous_sourcing_learning_versions',
    'autonomous_sourcing_learning_lines',
    'autonomous_sourcing_learning_line_decisions',
    'autonomous_sourcing_learning_examples',
    'autonomous_sourcing_learning_dismissals',
    'autonomous_sourcing_learning_runs',
    'autonomous_sourcing_learning_run_decisions',
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_results',
    'autonomous_sourcing_review_decisions',
    'autonomous_sourcing_target_companies',
    'autonomous_sourcing_policy_versions',
    'role_brain_items',
    'ai_prompt_versions',
    'ai_runs',
    'job_runs',
    'outbox_events',
    'audit_events',
    'idempotency_records',
    'members',
    'roles'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing learning replay relies on is missing: %',
        table_name;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.request_autonomous_sourcing_judge_replay(uuid,uuid,uuid,uuid,integer,bigint,uuid,uuid,boolean)',
    'private.read_autonomous_sourcing_judge_replay_report(uuid)',
    'private.claim_autonomous_sourcing_judge_replay(uuid)',
    'private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)',
    'private.settle_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)',
    'private.release_autonomous_sourcing_judge_replay(uuid,uuid)',
    'private.finalize_autonomous_sourcing_judge_replay(uuid,uuid,text)',
    'private.dead_letter_autonomous_sourcing_judge_replay(uuid)',
    'private.autonomous_sourcing_judge_replay_eligible(uuid,timestamp with time zone)',
    'private.autonomous_sourcing_judge_replay_plan(jsonb,integer,integer)',
    'private.interrupt_autonomous_sourcing_judge_replay_batches(uuid)',
    'private.finish_autonomous_sourcing_judge_replay(uuid,text,text,text,text)',
    'private.autonomous_sourcing_judge_learnings(uuid,uuid)',
    'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)',
    'private.autonomous_sourcing_replay_count_between(uuid[],timestamp with time zone,timestamp with time zone)',
    'private.autonomous_sourcing_cycle_decided_share(uuid)',
    'private.autonomous_sourcing_learning_reserve_micro_usd()',
    'private.autonomous_sourcing_learning_example_kind(text,text)',
    'private.autonomous_sourcing_learning_answer_is_valid(jsonb)',
    'private.autonomous_sourcing_whole_words(text,integer)',
    'private.autonomous_sourcing_judgement_reserve_micro_usd()',
    'private.company_training_use_allowed_at(uuid,timestamp with time zone)',
    'private.autonomous_sourcing_review_metric_rows(uuid,timestamp with time zone,timestamp with time zone)',
    'private.ai_run_cost_is_valid(bigint,text)',
    'private.record_ai_run_cost(uuid,boolean,bigint,text)',
    'private.ai_run_is_open(uuid)',
    'private.reject_immutable_product_row()'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the autonomous sourcing learning replay relies on is missing: %',
        function_signature;
    end if;
  end loop;
  foreach constraint_name in array array[
    'autonomous_sourcing_judge_replays_kind_check',
    'autonomous_sourcing_judge_replays_stop_reason_check',
    'autonomous_sourcing_judge_replays_cost_check',
    'autonomous_sourcing_cycles_id_role_key',
    'autonomous_sourcing_review_decisions_id_role_key',
    'autonomous_sourcing_review_decisions_id_result_key',
    'autonomous_sourcing_learning_versions_id_role_key'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = constraint_name) then
      raise exception 'A constraint the autonomous sourcing learning replay relies on is missing: %',
        constraint_name;
    end if;
  end loop;
  foreach column_name in array array[
    'learning_decisions_max', 'learning_lines_max', 'learning_examples_max', 'cycle_decided_percent'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname = column_name and not attribute_row.attisdropped) then
      raise exception 'A policy limit the autonomous sourcing learning replay relies on is missing: %',
        column_name;
    end if;
  end loop;
  if not exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = 'a9000000-0000-4000-8000-000000000001'
        and prompt_row.capability = 'autonomous_sourcing_learning'
        and prompt_row.version_number = 1) then
    raise exception 'The learning prompt the autonomous sourcing learning replay relies on is missing.';
  end if;
  if exists (
      select 1 from app.autonomous_sourcing_judge_replays as replay_row
      where replay_row.kind <> 'prompt')
    or pg_catalog.to_regclass('app.autonomous_sourcing_replay_training_decisions') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_judge_replays'::pg_catalog.regclass
        and attribute_row.attname in ('learning_status', 'learning_cutoff_at', 'learnings_json')
        and not attribute_row.attisdropped)
    or pg_catalog.to_regprocedure(
      'private.request_autonomous_sourcing_learning_replay(uuid,uuid,uuid,uuid,integer,integer,bigint,integer,uuid,uuid,boolean)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_judge_replay_learning(uuid,uuid)') is not null then
    raise exception 'The autonomous sourcing learning replay already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers over the rules a stored replay must follow, granted to no runtime
-- ---------------------------------------------------------------------------

-- True only for the learnings a replay may store: lines of exactly {decisionRefs, origin, text}, an origin of
-- human or agent, a trimmed text of 1 to 300 characters, at most fifty lines, a human line citing nothing and
-- an agent line citing three to twenty distinct decision numbers from 1 to 500; and examples of exactly
-- {decisionRef, kind} with a kind of reject, approval or overrule, distinct decision numbers and at most
-- fifty. Whether a number names a decision the replay read, whether three citations agree and whether the
-- lines fit the policy limit is the completion door's to decide against the replay's own snapshot. The
-- table's check calls this, and so does nothing else.
create function private.autonomous_sourcing_replay_learnings_valid(
  p_lines jsonb,
  p_examples jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  entry jsonb;
  ref jsonb;
  seen integer[];
  ref_value integer;
begin
  if p_lines is null or p_examples is null
    or pg_catalog.jsonb_typeof(p_lines) <> 'array'
    or pg_catalog.jsonb_typeof(p_examples) <> 'array'
    or pg_catalog.jsonb_array_length(p_lines) > 50
    or pg_catalog.jsonb_array_length(p_examples) > 50 then
    return false;
  end if;
  for entry in select value from pg_catalog.jsonb_array_elements(p_lines) loop
    if pg_catalog.jsonb_typeof(entry) <> 'object' then
      return false;
    end if;
    if (select pg_catalog.array_agg(key_row.key_name
        order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(entry) as key_row(key_name))
      is distinct from array['decisionRefs', 'origin', 'text']::text[] then
      return false;
    end if;
    if pg_catalog.jsonb_typeof(entry -> 'text') <> 'string'
      or pg_catalog.jsonb_typeof(entry -> 'origin') <> 'string'
      or pg_catalog.jsonb_typeof(entry -> 'decisionRefs') <> 'array' then
      return false;
    end if;
    if (entry ->> 'origin') not in ('human', 'agent')
      or pg_catalog.char_length(entry ->> 'text') not between 1 and 300
      or pg_catalog.btrim(entry ->> 'text') <> (entry ->> 'text') then
      return false;
    end if;
    if (entry ->> 'origin') = 'human'
      and pg_catalog.jsonb_array_length(entry -> 'decisionRefs') <> 0 then
      return false;
    end if;
    if (entry ->> 'origin') = 'agent'
      and pg_catalog.jsonb_array_length(entry -> 'decisionRefs') not between 3 and 20 then
      return false;
    end if;
    seen := array[]::integer[];
    for ref in select value from pg_catalog.jsonb_array_elements(entry -> 'decisionRefs') loop
      if pg_catalog.jsonb_typeof(ref) <> 'number' or (ref #>> '{}') !~ '^[1-9][0-9]{0,2}$' then
        return false;
      end if;
      ref_value := (ref #>> '{}')::integer;
      if ref_value > 500 or ref_value = any (seen) then
        return false;
      end if;
      seen := pg_catalog.array_append(seen, ref_value);
    end loop;
  end loop;
  seen := array[]::integer[];
  for entry in select value from pg_catalog.jsonb_array_elements(p_examples) loop
    if pg_catalog.jsonb_typeof(entry) <> 'object' then
      return false;
    end if;
    if (select pg_catalog.array_agg(key_row.key_name
        order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(entry) as key_row(key_name))
      is distinct from array['decisionRef', 'kind']::text[] then
      return false;
    end if;
    if pg_catalog.jsonb_typeof(entry -> 'decisionRef') <> 'number'
      or pg_catalog.jsonb_typeof(entry -> 'kind') <> 'string'
      or (entry #>> '{decisionRef}') !~ '^[1-9][0-9]{0,2}$' then
      return false;
    end if;
    ref_value := (entry #>> '{decisionRef}')::integer;
    if ref_value > 500 or ref_value = any (seen)
      or (entry ->> 'kind') not in ('reject', 'approval', 'overrule') then
      return false;
    end if;
    seen := pg_catalog.array_append(seen, ref_value);
  end loop;
  return true;
end
$function$;

-- True only for the counts the application reports for one learning answer: exactly the eight counts of
-- PRO-647's completion plus how many of the base version's human lines the application's screen kept out of
-- the request, each a whole number from 0 to 100000.
create function private.autonomous_sourcing_replay_learning_counts_valid(p_counts jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  item record;
begin
  if p_counts is null or pg_catalog.jsonb_typeof(p_counts) <> 'object'
    or (select pg_catalog.array_agg(key_row.key_name
        order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(p_counts) as key_row(key_name))
      is distinct from array[
        'droppedDismissed', 'droppedDuplicate', 'droppedMixedOutcome',
        'droppedOverLimit', 'droppedPersonalData', 'droppedProtected',
        'droppedUncited', 'examplesFilled', 'humanLinesScreenedOut']::text[] then
    return false;
  end if;
  for item in select entry.value as entry_value
    from pg_catalog.jsonb_each(p_counts) as entry loop
    if pg_catalog.jsonb_typeof(item.entry_value) <> 'number'
      or (item.entry_value #>> '{}') !~ '^[0-9]{1,6}$'
      or (item.entry_value #>> '{}')::integer > 100000 then
      return false;
    end if;
  end loop;
  return true;
end
$function$;

-- The cycles of a Role, each with whether it is decided: it showed at least one result, its judge prompt is
-- pinned, and its Members decided at least the cycle's own cycle_decided_percent (from the policy version the
-- cycle pinned) of the results it showed. The shown and decided counts are PRO-647's helper, which counts a
-- shown result decided when any decision of it exists.
create function private.autonomous_sourcing_replay_decided_cycles(p_role_id uuid)
returns table (
  cycle_id uuid,
  cycle_number integer,
  shown_count integer,
  decided_count integer,
  decided boolean
)
language sql
stable
security definer
set search_path = ''
as $function$
  select cycle_row.id, cycle_row.cycle_number, share_row.shown_count, share_row.decided_count,
    (share_row.shown_count > 0
      and cycle_row.judgement_prompt_version_id is not null
      and share_row.decided_count * 100
        >= policy_row.cycle_decided_percent * share_row.shown_count)
  from app.autonomous_sourcing_cycles as cycle_row
  join app.autonomous_sourcing_policy_versions as policy_row
    on policy_row.id = cycle_row.policy_version_id
  cross join lateral private.autonomous_sourcing_cycle_decided_share(cycle_row.id) as share_row
  where cycle_row.role_id = p_role_id
  order by cycle_row.cycle_number;
$function$;

-- The two sweeps PRO-662's request door runs before it looks for an active replay, as one helper for this
-- door: a replay still queued an hour after it was written, whose event was never delivered, ends as
-- dispatch_lost, and a judging replay that nothing has claimed, released or finished for an hour (the end of
-- a lapsed lease, or the release that cleared it) ends as run_lost. The replay is locked first and the job
-- run second, like the worker doors, and looked at again under its lock.
create function private.sweep_autonomous_sourcing_judge_replays(p_as_of timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  lost record;
begin
  for lost in
    select replay_row.id, replay_row.job_run_id
    from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.status = 'queued'
      and replay_row.created_at <= p_as_of - interval '1 hour'
    order by replay_row.id
    for update of replay_row skip locked
  loop
    perform 1 from app.job_runs as job_row where job_row.id = lost.job_run_id for update;
    perform private.finish_autonomous_sourcing_judge_replay(
      lost.id, 'failed', null, 'dispatch_lost', 'failed');
  end loop;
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
        <= p_as_of - interval '1 hour'
    for update;
    if found then
      perform private.finish_autonomous_sourcing_judge_replay(
        lost.id, 'failed', null, 'run_lost', 'failed');
    end if;
  end loop;
end
$function$;

-- ---------------------------------------------------------------------------
-- 2. The learning replay's columns and its training snapshot
-- ---------------------------------------------------------------------------

-- Every column is nullable or defaulted, so a deployed build's replay rows read as before. The learning
-- sub-state lives in learning_status while the replay's own status stays queued or judging, which leaves
-- PRO-662's status set and its generated one-active key untouched.
alter table app.autonomous_sourcing_judge_replays
  add column learning_prompt_version_id uuid,
  add column test_cycle_id uuid,
  add column training_cycle_id uuid,
  add column learning_cutoff_at timestamptz,
  add column learning_status text,
  add column learning_stop_reason text,
  add column learning_attempt_count smallint not null default 0,
  add column learning_current_ai_run_id uuid,
  add column learning_cost_micro_usd bigint not null default 0,
  add column learnings_json jsonb,
  add column examples_json jsonb,
  add column training_decision_count integer not null default 0,
  add column training_excluded_consent_count integer not null default 0,
  add column skipped_before_cutoff_count integer not null default 0,
  add column human_lines_kept integer not null default 0,
  add column human_lines_screened_out integer not null default 0,
  add column agent_lines_written integer not null default 0,
  add column examples_written integer not null default 0,
  add column examples_filled integer not null default 0,
  add column dropped_uncited integer not null default 0,
  add column dropped_mixed_outcome integer not null default 0,
  add column dropped_protected integer not null default 0,
  add column dropped_personal_data integer not null default 0,
  add column dropped_duplicate integer not null default 0,
  add column dropped_dismissed integer not null default 0,
  add column dropped_over_limit integer not null default 0;

alter table app.autonomous_sourcing_judge_replays
  drop constraint autonomous_sourcing_judge_replays_kind_check,
  drop constraint autonomous_sourcing_judge_replays_stop_reason_check;

alter table app.autonomous_sourcing_judge_replays
  add constraint autonomous_sourcing_judge_replays_id_role_key unique (id, role_id),
  add constraint autonomous_sourcing_judge_replays_id_cutoff_key unique (id, learning_cutoff_at),
  add constraint autonomous_sourcing_judge_replays_learning_prompt_fkey
    foreign key (learning_prompt_version_id)
    references app.ai_prompt_versions (id) on delete restrict,
  add constraint autonomous_sourcing_judge_replays_test_cycle_fkey
    foreign key (test_cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  add constraint autonomous_sourcing_judge_replays_training_cycle_fkey
    foreign key (training_cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  add constraint autonomous_sourcing_judge_replays_learning_ai_run_fkey
    foreign key (learning_current_ai_run_id)
    references app.ai_runs (id) on delete restrict,
  add constraint autonomous_sourcing_judge_replays_kind_check check (
    kind in ('prompt', 'learning')),
  add constraint autonomous_sourcing_judge_replays_kind_shape_check check (
    (kind = 'prompt'
      and learnings_version_id is null
      and learning_prompt_version_id is null
      and test_cycle_id is null
      and training_cycle_id is null
      and learning_cutoff_at is null
      and learning_status is null
      and learning_stop_reason is null
      and learning_attempt_count = 0
      and learning_current_ai_run_id is null
      and learning_cost_micro_usd = 0
      and learnings_json is null
      and examples_json is null)
    or (kind = 'learning'
      and role_id is not null
      and learning_prompt_version_id is not null
      and test_cycle_id is not null
      and training_cycle_id is not null
      and learning_cutoff_at is not null
      and learning_status is not null)),
  add constraint autonomous_sourcing_judge_replays_learning_status_check check (
    learning_status is null or learning_status in ('pending', 'completed', 'stopped', 'abandoned')),
  add constraint autonomous_sourcing_judge_replays_learning_state_check check (
    learning_status is null
    or (status = 'queued' and learning_status = 'pending')
    or (status = 'judging' and learning_status in ('pending', 'completed', 'stopped'))
    or (status in ('completed', 'failed') and learning_status in ('completed', 'stopped', 'abandoned'))),
  add constraint autonomous_sourcing_judge_replays_learning_stop_check check (
    (learning_status = 'stopped') = (learning_stop_reason is not null)
    and (learning_stop_reason is null or learning_stop_reason in (
      'cost_cap_reached', 'learning_prompt_unavailable', 'learning_output_invalid',
      'learning_agent_unavailable', 'learning_provider_failed',
      'learning_completion_refused', 'consent_withdrawn'))),
  add constraint autonomous_sourcing_judge_replays_learning_json_check check (
    (learnings_json is not null) = coalesce(learning_status = 'completed', false)
    and (examples_json is not null) = coalesce(learning_status = 'completed', false)
    and (learnings_json is null
      or private.autonomous_sourcing_replay_learnings_valid(learnings_json, examples_json))),
  add constraint autonomous_sourcing_judge_replays_stop_reason_check check (
    stop_reason is null or (status = 'completed' and (
      stop_reason in (
        'cost_cap_reached', 'prompt_unavailable', 'judge_unavailable', 'rounds_exhausted')
      or (kind = 'learning' and stop_reason in (
        'learning_prompt_unavailable', 'learning_output_invalid',
        'learning_agent_unavailable', 'learning_provider_failed',
        'learning_completion_refused', 'consent_withdrawn'))))),
  add constraint autonomous_sourcing_judge_replays_learning_attempts_check check (
    learning_attempt_count between 0 and 2
    and learning_cost_micro_usd between 0 and cost_micro_usd),
  add constraint autonomous_sourcing_judge_replays_learning_counts_check check (
    training_decision_count between 0 and 500
    and training_excluded_consent_count >= 0
    and skipped_before_cutoff_count >= 0
    and human_lines_kept >= 0 and human_lines_screened_out >= 0
    and agent_lines_written >= 0 and examples_written >= 0 and examples_filled >= 0
    and dropped_uncited >= 0 and dropped_mixed_outcome >= 0 and dropped_protected >= 0
    and dropped_personal_data >= 0 and dropped_duplicate >= 0 and dropped_dismissed >= 0
    and dropped_over_limit >= 0);

create unique index autonomous_sourcing_judge_replays_learning_run_key
  on app.autonomous_sourcing_judge_replays (learning_current_ai_run_id)
  where learning_current_ai_run_id is not null;
create index autonomous_sourcing_judge_replays_learning_prompt_idx
  on app.autonomous_sourcing_judge_replays (learning_prompt_version_id)
  where learning_prompt_version_id is not null;
create index autonomous_sourcing_judge_replays_test_cycle_idx
  on app.autonomous_sourcing_judge_replays (test_cycle_id, role_id)
  where test_cycle_id is not null;
create index autonomous_sourcing_judge_replays_training_cycle_idx
  on app.autonomous_sourcing_judge_replays (training_cycle_id, role_id)
  where training_cycle_id is not null;
create index autonomous_sourcing_judge_replays_learnings_idx
  on app.autonomous_sourcing_judge_replays (learnings_version_id, role_id)
  where learnings_version_id is not null;

comment on column app.autonomous_sourcing_judge_replays.kind is
  'PRO-662, PRO-663. prompt: the judge prompt row is replayed with the inputs each decision''s judgement was given. learning: a learning prompt row rebuilds the Role''s learnings from the decisions made before the test cycle began, and the decided results of the test cycle are judged again with them under the judge prompt that cycle used.';
comment on column app.autonomous_sourcing_judge_replays.prompt_version_id is
  'PRO-662, PRO-663. The autonomous_sourcing_judgement prompt row that judges: the row replayed for a prompt replay, and for a learning replay the judge prompt the test cycle pinned. A replay only reads it.';
comment on column app.autonomous_sourcing_judge_replays.learnings_version_id is
  'PRO-662, PRO-663. Null for a prompt replay, which sends each judgement''s own learnings. For a learning replay the base version whose human lines and dismissals the learning agent was given: the test cycle''s pinned version, else the Role''s newest version created before the cut-off, else null.';
comment on column app.autonomous_sourcing_judge_replays.learning_prompt_version_id is
  'PRO-663. The autonomous_sourcing_learning prompt row a learning replay tests, active or inactive and never retired when it was requested, with the output schema of version 1. A replay only reads it.';
comment on column app.autonomous_sourcing_judge_replays.test_cycle_id is
  'PRO-663. The decided cycle whose results are judged again. Its created_at is the cut-off.';
comment on column app.autonomous_sourcing_judge_replays.training_cycle_id is
  'PRO-663. The decided cycle before the test cycle with the greatest number. It proves the Role has learned from a decided cycle; the training set is every decision made before the cut-off, not only this cycle''s.';
comment on column app.autonomous_sourcing_judge_replays.learning_cutoff_at is
  'PRO-663. The test cycle''s created_at, the instant it pinned its policy, Role Brain and learnings. Every training decision was made before it and every scored decision after it.';
comment on column app.autonomous_sourcing_judge_replays.learning_status is
  'PRO-663. The learning step''s own state: pending until the learnings are written, completed once they are, stopped when the step could not finish, and abandoned only on a replay that has ended while the step was still pending (lost, retries exhausted). A queued replay''s is pending, a judging replay''s is pending, completed or stopped, and an ended replay''s is never pending. Null for a prompt replay.';
comment on column app.autonomous_sourcing_judge_replays.learning_stop_reason is
  'PRO-663. Why a stopped learning step stopped. Finalize copies it to stop_reason.';
comment on column app.autonomous_sourcing_judge_replays.learning_attempt_count is
  'PRO-663. How many agent calls the learning step was admitted for, at most two. Every call counts, including a rate limit, a refusal and one a crash left open.';
comment on column app.autonomous_sourcing_judge_replays.learning_cost_micro_usd is
  'PRO-663. What the learning attempts cost in millionths of a US dollar, already part of cost_micro_usd: each attempt''s calculated cost, or the learning reserve when it is unpriced or lost to a crash. Never part of a Role''s month spend.';
comment on column app.autonomous_sourcing_judge_replays.learnings_json is
  'PRO-663. The replay''s learnings as a list of {origin, text, decisionRefs}: the base version''s human lines first, byte for byte, then the agent''s lines with the snapshot decision numbers they cite. Free text that can name people. Held only on this row, screened like real learnings, returned by no door and readable only by the backup role. Null until the learning step completes.';
comment on column app.autonomous_sourcing_judge_replays.examples_json is
  'PRO-663. The replay''s examples as a list of {decisionRef, kind} over the training snapshot, the kind derived by the door. Null until the learning step completes.';
comment on column app.autonomous_sourcing_judge_replays.training_decision_count is
  'PRO-663. How many decisions the training snapshot holds.';
comment on column app.autonomous_sourcing_judge_replays.training_excluded_consent_count is
  'PRO-663. Decisions current at the cut-off left out of the training set because the Company did not allow training use at the decision''s time or at the request''s.';
comment on column app.autonomous_sourcing_judge_replays.skipped_before_cutoff_count is
  'PRO-663. Current decisions of the test cycle''s results made at or before the cut-off, which are never scored. Expected to be 0.';
comment on column app.autonomous_sourcing_judge_replays.human_lines_screened_out is
  'PRO-663. Human lines of the base version the application''s protected-attribute screen kept out of the agent''s request. They stay in the replay''s learnings and are screened again before the judge reads them.';
comment on column app.autonomous_sourcing_judge_replay_results.learnings_version_id is
  'PRO-662, PRO-663. The learnings version actually sent with the replayed judgement: the original judgement''s own, null when it had none. Null for every result of a learning replay, whose learnings are on the replay row.';

create table app.autonomous_sourcing_replay_training_decisions (
  replay_id uuid not null,
  role_id uuid not null,
  ref_number smallint not null,
  decision_id uuid not null,
  result_id uuid not null,
  decision text not null,
  judge_verdict text,
  kind text not null,
  decided_at timestamptz not null,
  cutoff_at timestamptz not null,
  constraint autonomous_sourcing_replay_training_decisions_pkey
    primary key (replay_id, ref_number),
  constraint autonomous_sourcing_replay_training_decisions_decision_key
    unique (replay_id, decision_id),
  constraint autonomous_sourcing_replay_training_decisions_replay_fkey
    foreign key (replay_id, role_id)
    references app.autonomous_sourcing_judge_replays (id, role_id) on delete restrict,
  constraint autonomous_sourcing_replay_training_decisions_cutoff_fkey
    foreign key (replay_id, cutoff_at)
    references app.autonomous_sourcing_judge_replays (id, learning_cutoff_at)
    on delete restrict,
  constraint autonomous_sourcing_replay_training_decisions_decision_fkey
    foreign key (decision_id, role_id)
    references app.autonomous_sourcing_review_decisions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_replay_training_decisions_review_fkey
    foreign key (decision_id, result_id)
    references app.autonomous_sourcing_review_decisions (id, result_id) on delete restrict,
  constraint autonomous_sourcing_replay_training_decisions_ref_check check (
    ref_number between 1 and 500),
  constraint autonomous_sourcing_replay_training_decisions_decision_check check (
    decision in ('approved', 'rejected')),
  constraint autonomous_sourcing_replay_training_decisions_verdict_check check (
    judge_verdict is null or judge_verdict in ('strong', 'maybe', 'no')),
  constraint autonomous_sourcing_replay_training_decisions_kind_check check (
    kind in ('reject', 'approval', 'overrule')),
  constraint autonomous_sourcing_replay_training_decisions_cutoff_check check (
    decided_at < cutoff_at)
);

comment on table app.autonomous_sourcing_replay_training_decisions is
  'PRO-663. The decisions one learning replay''s agent was shown, immutable: the ref the agent knew each by (d1 is the newest), the decision as it stood at the cut-off, what the judge had said and the example kind, saved when the replay was requested. Every row was decided before the cut-off, which a check and a foreign key to the replay''s cut-off enforce structurally. Both keys carry the Role, so a replay cannot read or cite another Role''s decision. Holds ids and codes; the note is read from the immutable decision.';
comment on column app.autonomous_sourcing_replay_training_decisions.ref_number is
  'PRO-663. The number behind the agent''s ref d<number>, newest decision first, from 1.';
comment on column app.autonomous_sourcing_replay_training_decisions.cutoff_at is
  'PRO-663. The replay''s cut-off, repeated so a foreign key to the replay proves it matches; decided_at is always before it.';

create index autonomous_sourcing_replay_training_decisions_decision_idx
  on app.autonomous_sourcing_replay_training_decisions (decision_id);
create index autonomous_sourcing_replay_training_decisions_result_idx
  on app.autonomous_sourcing_replay_training_decisions (decision_id, result_id);

create trigger autonomous_sourcing_replay_training_decisions_immutable
  before update or delete on app.autonomous_sourcing_replay_training_decisions
  for each row execute function private.reject_immutable_product_row();

do $tables$
begin
  alter table app.autonomous_sourcing_replay_training_decisions enable row level security;
  revoke all on app.autonomous_sourcing_replay_training_decisions
    from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
      provena_web, provena_worker, provena_release_operator, provena_backup;
  grant select on app.autonomous_sourcing_replay_training_decisions to provena_backup;
  create policy backup_select on app.autonomous_sourcing_replay_training_decisions
    for select to provena_backup using (true);
end
$tables$;

-- ---------------------------------------------------------------------------
-- 3. The agent's context and the interrupt, granted to no runtime
-- ---------------------------------------------------------------------------

-- The context the learning agent is given for a replay: the JSON PRO-647's begin door builds for a run, with
-- the same keys and the same values for the same inputs. PRO-647 extracted no helper, so this is a copy that
-- suite 356 holds equal, key for key and value for value, to that door's output for a Role whose run and
-- replay read the same inputs. Three inputs differ on purpose: the Role Brain is the test cycle's pinned
-- version, the lines are only the base version's human lines (renumbered from 1, because the agent
-- rebuilds the rest and an old agent line would anchor it), and the dismissals are those of versions up to
-- the base, newest 30. The decisions are the replay's training snapshot, the limits are the test cycle's
-- policy version's. A note is returned whole; the application masks it before it cuts it. Reads only.
create function private.autonomous_sourcing_learning_replay_context_json(p_replay_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  base_number integer;
  item_limit constant integer := 1256;
  role_brain_json jsonb;
  lines_json jsonb;
  dismissed_json jsonb;
  decisions_json jsonb;
  human_total integer;
begin
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id and replay_row.kind = 'learning';
  if replay_record.id is null then
    return null;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = replay_record.test_cycle_id;
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  select version_row.version_number into base_number
  from app.autonomous_sourcing_learning_versions as version_row
  where version_row.id = replay_record.learnings_version_id
    and version_row.role_id = replay_record.role_id;

  select pg_catalog.jsonb_build_object(
    'antiPatterns', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'anti_pattern'), '[]'::jsonb),
    'locationRule', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'location_rule'), '[]'::jsonb),
    'mustHaves', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'must_have'), '[]'::jsonb),
    'niceToHaves', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'nice_to_have'), '[]'::jsonb),
    'seniority', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'seniority'), '[]'::jsonb),
    'targetBackgrounds', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'target_background'), '[]'::jsonb))
  into role_brain_json
  from (
    select item_row.section, item_row.ordinal,
      private.autonomous_sourcing_whole_words(
        pg_catalog.btrim(item_row.display_text), item_limit) as item_text,
      pg_catalog.row_number() over (
        partition by item_row.section order by item_row.ordinal) as item_position
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = cycle_record.role_brain_version_id
      and item_row.section in (
        'anti_pattern', 'location_rule', 'must_have', 'nice_to_have', 'seniority',
        'target_background')
      and pg_catalog.btrim(item_row.display_text) <> ''
  ) as picked
  where picked.item_position <= 20;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'number', human.line_position,
      'origin', human.origin_kind,
      'text', human.display_text)
    order by human.line_position), '[]'::jsonb),
    pg_catalog.count(*)
  into lines_json, human_total
  from (
    select line_row.origin_kind, line_row.display_text,
      pg_catalog.row_number() over (order by line_row.ordinal) as line_position
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = replay_record.learnings_version_id
      and line_row.role_id = replay_record.role_id
      and line_row.origin_kind = 'human'
  ) as human;

  select coalesce(pg_catalog.jsonb_agg(picked.display_text
    order by picked.created_at desc, picked.line_id), '[]'::jsonb)
  into dismissed_json
  from (
    select newest.display_text, newest.created_at, newest.line_id
    from (
      select distinct on (pg_catalog.lower(line_row.display_text))
        line_row.display_text, dismissal_row.created_at, dismissal_row.line_id
      from app.autonomous_sourcing_learning_dismissals as dismissal_row
      join app.autonomous_sourcing_learning_lines as line_row
        on line_row.id = dismissal_row.line_id
        and line_row.role_id = dismissal_row.role_id
      join app.autonomous_sourcing_learning_versions as version_row
        on version_row.id = dismissal_row.learnings_version_id
        and version_row.role_id = dismissal_row.role_id
      where dismissal_row.role_id = replay_record.role_id
        and version_row.version_number <= base_number
      order by pg_catalog.lower(line_row.display_text),
        dismissal_row.created_at desc, dismissal_row.line_id
    ) as newest
    order by newest.created_at desc, newest.line_id
    limit 30
  ) as picked;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'number', snapshot_row.ref_number,
      'decision', snapshot_row.decision,
      'judgeVerdict', snapshot_row.judge_verdict,
      'kind', snapshot_row.kind,
      'quickPicks', pg_catalog.to_jsonb(decision_row.quick_picks),
      'note', nullif(pg_catalog.btrim(decision_row.note), ''),
      'targetCompany', case when target_row.id is null then null
        else pg_catalog.jsonb_build_object(
          'name', target_row.name, 'group', target_row.source_group) end)
    order by snapshot_row.ref_number), '[]'::jsonb)
  into decisions_json
  from app.autonomous_sourcing_replay_training_decisions as snapshot_row
  join app.autonomous_sourcing_review_decisions as decision_row
    on decision_row.id = snapshot_row.decision_id
    and decision_row.role_id = snapshot_row.role_id
  left join app.autonomous_sourcing_results as result_row
    on result_row.id = decision_row.result_id
  left join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = result_row.target_company_id
    and target_row.role_id = snapshot_row.role_id
  where snapshot_row.replay_id = replay_record.id;

  return pg_catalog.jsonb_build_object(
    'roleBrain', role_brain_json,
    'lines', lines_json,
    'dismissedLines', dismissed_json,
    'decisions', decisions_json,
    'limits', pg_catalog.jsonb_build_object(
      'lines', policy_record.learning_lines_max,
      'examples', policy_record.learning_examples_max,
      'humanLines', human_total));
end
$function$;

-- A learning attempt a crash left open is never sent again. The attempt's AI run fails as interrupted and the
-- replay is charged the learning reserve, to its learning cost and its cost, because the provider may have
-- been paid; the attempt stays consumed. Anything already settled is left alone. The caller holds the replay.
-- Batch interruption calls this too, so every claim, finish and sweep that settles a crash settles this.
create function private.interrupt_autonomous_sourcing_judge_replay_learning(p_replay_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  ai_run_record app.ai_runs%rowtype;
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
  reserve constant bigint := private.autonomous_sourcing_learning_reserve_micro_usd();
begin
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id;
  if replay_record.id is null or replay_record.learning_current_ai_run_id is null then
    return;
  end if;
  select ai_row.* into ai_run_record
  from app.ai_runs as ai_row
  where ai_row.id = replay_record.learning_current_ai_run_id
  for update;
  if ai_run_record.status in ('pending'::app.work_status, 'processing'::app.work_status) then
    update app.ai_runs as ai_row set
      status = 'failed'::app.work_status,
      error_code = 'workflow_interrupted',
      completed_at = interrupted_time
    where ai_row.id = ai_run_record.id;
    update app.autonomous_sourcing_judge_replays as replay_row set
      learning_cost_micro_usd = least(
        replay_row.learning_cost_micro_usd + reserve, 1000000000),
      cost_micro_usd = least(replay_row.cost_micro_usd + reserve, 1000000000),
      lock_version = replay_row.lock_version + 1,
      updated_at = interrupted_time
    where replay_row.id = replay_record.id;
  end if;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. Operator door
-- ---------------------------------------------------------------------------

-- Asks for a learning replay of one learning prompt row on one Role, or, as a dry run, for what asking would
-- select and cost. The learning prompt is read by id and never written: an active or inactive row is accepted
-- if it is of the learning capability and has version 1's output schema, because PRO-647's contract is that
-- schema's; a retired row is refused. The time split, the cut-off, the base learnings, the scored set and the
-- training set are in the file's header. A dry run takes no lock and writes no idempotency record, so it is
-- safe in a read only transaction; a request writes, in one transaction, the replay, its training snapshot,
-- its pending results with the inputs of the judgements they replay, a job run, an outbox event of the same
-- type PRO-662's request writes, and an audit row of identifiers and counts. One replay may be queued or
-- judging at a time, across both kinds, because the active key is unique. The estimate is the batches the
-- judge's planner makes over the selected results (b): the learning step makes one model call, two when the
-- first answer is invalid, and each batch two, so the expected calls are 1 + b, the most 2 + 2b and the most
-- the replay could cost 2 learning reserves and 2b judge reserves. A request must accept at least the most
-- calls, or it answers estimate_exceeded with the fresh figures and writes nothing. Planning happens once
-- over the same rows the claim plans over, and the begin doors can only skip rows, so the real call count
-- never exceeds what was accepted. Outcomes: estimated, requested, replayed, actor_forbidden,
-- invalid_request, learning_prompt_not_found, learning_prompt_retired, learning_prompt_schema_unsupported,
-- role_not_found, test_cycle_not_found, test_cycle_not_decided, too_few_decided_cycles,
-- judge_prompt_retired, no_training_decisions, nothing_to_replay, cost_cap_too_low, estimate_exceeded,
-- replay_active, idempotency_conflict.
create function private.request_autonomous_sourcing_learning_replay(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_learning_prompt_version_id uuid,
  p_role_id uuid,
  p_test_cycle_number integer,
  p_max_decisions integer,
  p_cost_cap_micro_usd bigint,
  p_accepted_max_model_calls integer,
  p_idempotency_key uuid,
  p_correlation_id uuid,
  p_dry_run boolean
)
returns table (
  outcome text,
  replay_id uuid,
  outbox_event_id uuid,
  test_cycle_number integer,
  training_cycle_number integer,
  cutoff_at timestamptz,
  training_decision_count integer,
  training_excluded_consent_count integer,
  scope_count integer,
  selected_count integer,
  excluded_consent_count integer,
  skipped_redacted_count integer,
  skipped_projection_count integer,
  skipped_suppressed_count integer,
  skipped_before_cutoff_count integer,
  estimated_batch_count integer,
  estimated_model_calls integer,
  max_model_calls integer,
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
  learning_reserve constant bigint := private.autonomous_sourcing_learning_reserve_micro_usd();
  judge_reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  as_of timestamptz := pg_catalog.transaction_timestamp();
  actor_record app.members%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  judge_prompt_record app.ai_prompt_versions%rowtype;
  role_record app.roles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  test_cycle_record app.autonomous_sourcing_cycles%rowtype;
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  inserted_idempotency_id uuid;
  request_hash text;
  violated_constraint text;
  refusal text;
  result_outcome text;
  created_replay_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  out_replay_id uuid;
  out_outbox_id uuid;
  test_id uuid;
  test_number integer;
  test_decided boolean;
  training_id uuid;
  training_number integer;
  cut_at timestamptz;
  base_id uuid;
  n_training integer;
  n_training_excluded integer;
  n_scope integer;
  n_consent integer;
  n_redacted integer;
  n_projection integer;
  n_suppressed integer;
  n_before integer;
  n_selected integer;
  n_batches integer;
  n_calls integer;
  n_max_calls integer;
  n_cost bigint;
  selected_rows jsonb;
  planned_items jsonb;
  scored_result_ids uuid[];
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
    if p_learning_prompt_version_id is null or p_role_id is null or p_dry_run is null
      or (p_test_cycle_number is not null and p_test_cycle_number < 1)
      or p_max_decisions is null or p_max_decisions not between 1 and 1000
      or p_cost_cap_micro_usd is null or p_cost_cap_micro_usd < 1
      or p_cost_cap_micro_usd > 50000000
      or (not p_dry_run and (
        p_accepted_max_model_calls is null or p_accepted_max_model_calls < 1
        or p_idempotency_key is null or p_correlation_id is null)) then
      result_outcome := 'invalid_request';
      exit door;
    end if;
    if p_cost_cap_micro_usd < learning_reserve + judge_reserve then
      result_outcome := 'cost_cap_too_low';
      exit door;
    end if;

    if p_dry_run then
      select prompt_row.* into prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = p_learning_prompt_version_id;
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
      where prompt_row.id = p_learning_prompt_version_id
      for share;
    end if;
    if prompt_record.id is null
      or prompt_record.capability <> 'autonomous_sourcing_learning' then
      result_outcome := 'learning_prompt_not_found';
      exit door;
    end if;
    if prompt_record.retired_at is not null then
      result_outcome := 'learning_prompt_retired';
      exit door;
    end if;
    if prompt_record.schema_hash is distinct from (
      select version_one.schema_hash from app.ai_prompt_versions as version_one
      where version_one.id = 'a9000000-0000-4000-8000-000000000001') then
      result_outcome := 'learning_prompt_schema_unsupported';
      exit door;
    end if;
    select role_row.* into role_record
    from app.roles as role_row
    where role_row.id = p_role_id;
    if role_record.id is null then
      result_outcome := 'role_not_found';
      exit door;
    end if;

    if not p_dry_run then
      perform private.sweep_autonomous_sourcing_judge_replays(as_of);

      request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'command', 'learning',
          'actorMemberId', p_actor_member_id,
          'actorAuthUserId', p_actor_auth_user_id,
          'learningPromptVersionId', p_learning_prompt_version_id,
          'roleId', p_role_id,
          'testCycleNumber', p_test_cycle_number,
          'maxDecisions', p_max_decisions,
          'costCapMicroUsd', p_cost_cap_micro_usd,
          'acceptedMaxModelCalls', p_accepted_max_model_calls)::text, 'UTF8'), 'sha256'), 'hex');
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
        select cycle_row.cycle_number into test_number
        from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.id = replay_record.test_cycle_id;
        select cycle_row.cycle_number into training_number
        from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.id = replay_record.training_cycle_id;
        cut_at := replay_record.learning_cutoff_at;
        n_training := replay_record.training_decision_count;
        n_training_excluded := replay_record.training_excluded_consent_count;
        n_scope := replay_record.scope_count;
        n_selected := replay_record.selected_count;
        n_consent := replay_record.excluded_consent_count;
        n_redacted := replay_record.skipped_redacted_count;
        n_projection := replay_record.skipped_projection_count;
        n_suppressed := replay_record.skipped_suppressed_count;
        n_before := replay_record.skipped_before_cutoff_count;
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

    -- The split. A named test cycle must exist and be decided; without one the newest decided cycle is
    -- the test cycle. The training cycle is the newest decided cycle before it.
    if refusal is null then
      if p_test_cycle_number is not null then
        select cycle_row.cycle_id, cycle_row.cycle_number, cycle_row.decided
        into test_id, test_number, test_decided
        from private.autonomous_sourcing_replay_decided_cycles(p_role_id) as cycle_row
        where cycle_row.cycle_number = p_test_cycle_number;
        if test_id is null then
          refusal := 'test_cycle_not_found';
        elsif not test_decided then
          refusal := 'test_cycle_not_decided';
        end if;
      else
        select cycle_row.cycle_id, cycle_row.cycle_number
        into test_id, test_number
        from private.autonomous_sourcing_replay_decided_cycles(p_role_id) as cycle_row
        where cycle_row.decided
        order by cycle_row.cycle_number desc
        limit 1;
        if test_id is null then
          refusal := 'too_few_decided_cycles';
        end if;
      end if;
    end if;
    if refusal is null then
      select cycle_row.cycle_id, cycle_row.cycle_number
      into training_id, training_number
      from private.autonomous_sourcing_replay_decided_cycles(p_role_id) as cycle_row
      where cycle_row.decided and cycle_row.cycle_number < test_number
      order by cycle_row.cycle_number desc
      limit 1;
      if training_id is null then
        refusal := 'too_few_decided_cycles';
      end if;
    end if;
    if refusal is null then
      select cycle_row.* into test_cycle_record
      from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = test_id;
      select prompt_row.* into judge_prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = test_cycle_record.judgement_prompt_version_id;
      select policy_row.* into policy_record
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.id = test_cycle_record.policy_version_id;
      cut_at := test_cycle_record.created_at;
      if judge_prompt_record.retired_at is not null then
        refusal := 'judge_prompt_retired';
      end if;
    end if;

    -- The base learnings: the test cycle's pinned version, else the Role's newest version created before
    -- the cut-off, else none.
    if refusal is null then
      base_id := test_cycle_record.learnings_version_id;
      if base_id is null then
        select version_row.id into base_id
        from app.autonomous_sourcing_learning_versions as version_row
        where version_row.role_id = p_role_id and version_row.created_at < cut_at
        order by version_row.version_number desc
        limit 1;
      end if;
    end if;

    -- The scored set, in one statement: the counts, the receipt, the audit row and the stored results are
    -- one evaluation of the decisions. Only decisions of the test cycle's results made after the cut-off
    -- are scored; one made at or before it is counted and never scored.
    if refusal is null then
      with eligible as (
        select eligible_row.*, decision_row.cycle_id as decision_cycle_id
        from private.autonomous_sourcing_judge_replay_eligible(p_role_id, as_of) as eligible_row
        join app.autonomous_sourcing_review_decisions as decision_row
          on decision_row.id = eligible_row.decision_id
        where decision_row.cycle_id = test_id
      ), scored as (
        select eligible_row.* from eligible as eligible_row
        where eligible_row.decided_at > cut_at
      ), picked as (
        select scored_row.*,
          pg_catalog.row_number() over (
            order by scored_row.decided_at desc, scored_row.decision_id desc) as position
        from scored as scored_row
        where scored_row.exclusion is null
        order by scored_row.decided_at desc, scored_row.decision_id desc
        limit p_max_decisions
      )
      select
        (select pg_catalog.count(*) from scored)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'consent'))
          from scored as scored_row)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'redacted'))
          from scored as scored_row)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'projection'))
          from scored as scored_row)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'suppressed'))
          from scored as scored_row)::integer,
        (select pg_catalog.count(*) from eligible as eligible_row
          where eligible_row.decided_at <= cut_at)::integer,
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
            'projectionVersion', picked_row.projection_version,
            'profileSnapshotId', picked_row.profile_snapshot_id) order by picked_row.position),
          '[]'::jsonb) from picked as picked_row),
        (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'resultId', picked_row.result_id,
            'roleId', picked_row.role_id,
            'brainId', picked_row.role_brain_version_id,
            'learningsId', null,
            'characters', picked_row.estimated_characters,
            'position', picked_row.position) order by picked_row.position), '[]'::jsonb)
          from picked as picked_row),
        (select coalesce(pg_catalog.array_agg(picked_row.result_id), array[]::uuid[])
          from picked as picked_row)
      into n_scope, n_consent, n_redacted, n_projection, n_suppressed, n_before, n_selected,
        selected_rows, planned_items, scored_result_ids;
      if n_selected = 0 then
        refusal := 'nothing_to_replay';
      end if;
    end if;

    -- The training set: the Role's decisions made before the cut-off that were current at it, of a Company
    -- that allowed training use at the decision's time and at the request's, newest first up to the
    -- limit of the test cycle's policy version. A result that is scored is never in it.
    if refusal is null then
      select
        (pg_catalog.count(*) filter (where candidate.allowed))::integer,
        (pg_catalog.count(*) filter (where not candidate.allowed))::integer
      into n_training, n_training_excluded
      from (
        select
          private.company_training_use_allowed_at(role_record.company_id, decision_row.decided_at)
          and private.company_training_use_allowed_at(role_record.company_id, as_of) as allowed
        from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.role_id = p_role_id
          and decision_row.decided_at < cut_at
          and not exists (
            select 1 from app.autonomous_sourcing_review_decisions as later_row
            where later_row.supersedes_decision_id = decision_row.id
              and later_row.decided_at < cut_at)
          and decision_row.result_id <> all (scored_result_ids)
      ) as candidate;
      n_training := least(n_training, policy_record.learning_decisions_max);
      if n_training = 0 then
        refusal := 'no_training_decisions';
      end if;
    end if;

    if refusal is null then
      select (pg_catalog.count(distinct planned.batch_index))::integer into n_batches
      from private.autonomous_sourcing_judge_replay_plan(planned_items, 32000, 8) as planned;
      n_calls := 1 + n_batches;
      n_max_calls := 2 + 2 * n_batches;
      n_cost := 2 * learning_reserve + 2 * n_batches::bigint * judge_reserve;
      if not p_dry_run and p_accepted_max_model_calls < n_max_calls then
        refusal := 'estimate_exceeded';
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
          'kind', 'learning',
          'promptVersionId', judge_prompt_record.id,
          'learningPromptVersionId', prompt_record.id,
          'roleId', p_role_id),
        p_correlation_id,
        created_outbox_id
      );
      insert into app.autonomous_sourcing_judge_replays (
        id, kind, role_id, prompt_version_id, learnings_version_id, max_decisions,
        cost_cap_micro_usd, scope_count, selected_count, excluded_consent_count,
        skipped_redacted_count, skipped_projection_count, skipped_suppressed_count,
        job_run_id, requested_by_member_id, correlation_id, created_at, updated_at,
        learning_prompt_version_id, test_cycle_id, training_cycle_id, learning_cutoff_at,
        learning_status, training_decision_count, training_excluded_consent_count,
        skipped_before_cutoff_count
      ) values (
        created_replay_id, 'learning', p_role_id, judge_prompt_record.id, base_id,
        p_max_decisions, p_cost_cap_micro_usd, n_scope, n_selected, n_consent, n_redacted,
        n_projection, n_suppressed, created_job_run_id, actor_record.id, p_correlation_id,
        as_of, as_of, prompt_record.id, test_id, training_id, cut_at, 'pending', n_training,
        n_training_excluded, n_before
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

    insert into app.autonomous_sourcing_replay_training_decisions (
      replay_id, role_id, ref_number, decision_id, result_id, decision, judge_verdict, kind,
      decided_at, cutoff_at
    )
    select created_replay_id, p_role_id,
      (pg_catalog.row_number() over (
        order by picked.decided_at desc, picked.id desc))::smallint,
      picked.id, picked.result_id, picked.decision, picked.judge_verdict,
      private.autonomous_sourcing_learning_example_kind(picked.decision, picked.judge_verdict),
      picked.decided_at, cut_at
    from (
      select decision_row.id, decision_row.result_id, decision_row.decision,
        decision_row.judge_verdict, decision_row.decided_at
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.role_id = p_role_id
        and decision_row.decided_at < cut_at
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id
            and later_row.decided_at < cut_at)
        and decision_row.result_id <> all (scored_result_ids)
        and private.company_training_use_allowed_at(role_record.company_id, decision_row.decided_at)
        and private.company_training_use_allowed_at(role_record.company_id, as_of)
      order by decision_row.decided_at desc, decision_row.id desc
      limit policy_record.learning_decisions_max
    ) as picked;

    insert into app.autonomous_sourcing_judge_replay_results (
      replay_id, role_id, result_id, decision_id, judgement_id, human_decision, reject_sample,
      decided_at, original_verdict, original_prompt_version_id, role_brain_version_id,
      learnings_version_id, projection_version, profile_snapshot_id, created_at
    )
    select created_replay_id, picked_row."roleId", picked_row."resultId", picked_row."decisionId",
      picked_row."judgementId", picked_row."humanDecision", picked_row."rejectSample",
      picked_row."decidedAt", picked_row."originalVerdict", picked_row."originalPromptVersionId",
      picked_row."roleBrainVersionId", null, picked_row."projectionVersion",
      picked_row."profileSnapshotId", as_of
    from pg_catalog.jsonb_to_recordset(selected_rows) as picked_row(
      "roleId" uuid, "resultId" uuid, "decisionId" uuid, "judgementId" uuid,
      "humanDecision" text, "rejectSample" boolean, "decidedAt" timestamptz,
      "originalVerdict" text, "originalPromptVersionId" uuid, "roleBrainVersionId" uuid,
      "projectionVersion" integer, "profileSnapshotId" uuid);

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
      occurred_at
    ) values (
      'autonomous_sourcing.judge_replay_requested',
      'autonomous_sourcing_judge_replay', created_replay_id,
      'member'::app.actor_kind, actor_record.id, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'replayId', created_replay_id,
        'kind', 'learning',
        'jobRunId', created_job_run_id,
        'outboxEventId', created_outbox_id,
        'promptVersionId', judge_prompt_record.id,
        'learningPromptVersionId', prompt_record.id,
        'roleId', p_role_id,
        'testCycleNumber', test_number,
        'trainingCycleNumber', training_number,
        'cutoffAt', cut_at,
        'maxDecisions', p_max_decisions,
        'costCapMicroUsd', p_cost_cap_micro_usd,
        'acceptedMaxModelCalls', p_accepted_max_model_calls,
        'trainingDecisionCount', n_training,
        'trainingExcludedConsentCount', n_training_excluded,
        'scopeCount', n_scope,
        'selectedCount', n_selected,
        'excludedConsentCount', n_consent,
        'skippedRedactedCount', n_redacted,
        'skippedProjectionCount', n_projection,
        'skippedSuppressedCount', n_suppressed,
        'skippedBeforeCutoffCount', n_before,
        'estimatedBatchCount', n_batches,
        'estimatedModelCalls', n_calls,
        'maxModelCalls', n_max_calls),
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

  return query select result_outcome, out_replay_id, out_outbox_id, test_number, training_number,
    cut_at, n_training, n_training_excluded, n_scope, n_selected, n_consent, n_redacted,
    n_projection, n_suppressed, n_before, n_batches, n_calls, n_max_calls, n_cost, replayed;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Worker doors. Lock order: replay, job run, batch, AI run, replay results.
-- ---------------------------------------------------------------------------

-- Begin the learning step: the one door between the claim and the paid agent call. A prompt replay answers
-- not_applicable and a learning step that already ended answers already_completed or stopped again, so a
-- retried step never calls the agent twice. The learning prompt row is read again by id and refused once
-- retired (an inactive row is the point). Consent is checked once more at this moment, the last before the
-- decisions leave: a Company that does not allow training use now, at the request's time or at any training
-- decision's time stops the replay with consent_withdrawn and writes no AI run. The attempt is admitted only
-- when the replay's cost, one learning reserve and one judge batch reserve fit under its cap, so the replay
-- never pays for learnings it could not then judge with. The AI run is written as processing before the call,
-- with the key autonomous-sourcing-learning-replay:<replay>:<attempt>, and carries ids and counts only. A
-- stop is stored on the replay (learning_status stopped and its reason) and answered each time the door is
-- asked again. Outcomes: admitted, not_applicable, already_completed, stopped with the stop reason, stale,
-- not_found, invalid_request.
create function private.begin_autonomous_sourcing_judge_replay_learning(
  p_replay_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  stop_reason text,
  ai_run_id uuid,
  attempt_number integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  context_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  learning_reserve constant bigint := private.autonomous_sourcing_learning_reserve_micro_usd();
  judge_reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  role_record app.roles%rowtype;
  begun_time timestamptz := pg_catalog.transaction_timestamp();
  consent_time timestamptz := pg_catalog.clock_timestamp();
  next_attempt integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  stopping text;
begin
  if p_replay_id is null or p_claim_token is null then
    return query select 'invalid_request'::text, null::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null then
    return query select 'not_found'::text, null::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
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
    or job_run_record.lease_expires_at <= begun_time
  then
    return query select 'stale'::text, null::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  if replay_record.kind <> 'learning' then
    return query select 'not_applicable'::text, null::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  if replay_record.learning_status = 'completed' then
    return query select 'already_completed'::text, null::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  if replay_record.learning_status = 'stopped' then
    return query select 'stopped'::text, replay_record.learning_stop_reason, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  -- An attempt still open under a live claim has not settled, so none begins.
  if replay_record.learning_current_ai_run_id is not null
    and private.ai_run_is_open(replay_record.learning_current_ai_run_id) then
    return query select 'stale'::text, null::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = replay_record.learning_prompt_version_id
    and prompt_row.capability = 'autonomous_sourcing_learning'
    and prompt_row.retired_at is null;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = replay_record.role_id;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = replay_record.test_cycle_id;

  if prompt_record.id is null then
    stopping := 'learning_prompt_unavailable';
  elsif not private.company_training_use_allowed_at(role_record.company_id, replay_record.created_at)
    or not private.company_training_use_allowed_at(role_record.company_id, consent_time)
    or exists (
      select 1 from app.autonomous_sourcing_replay_training_decisions as snapshot_row
      where snapshot_row.replay_id = replay_record.id
        and not private.company_training_use_allowed_at(
          role_record.company_id, snapshot_row.decided_at)) then
    stopping := 'consent_withdrawn';
  elsif replay_record.learning_attempt_count >= 2 then
    -- Two attempts were made and neither answered: the second was lost to a crash.
    stopping := 'learning_output_invalid';
  elsif replay_record.cost_micro_usd + learning_reserve + judge_reserve
    > replay_record.cost_cap_micro_usd then
    stopping := 'cost_cap_reached';
  end if;
  if stopping is not null then
    update app.autonomous_sourcing_judge_replays as replay_row set
      learning_status = 'stopped',
      learning_stop_reason = stopping,
      lock_version = replay_row.lock_version + 1,
      updated_at = begun_time
    where replay_row.id = replay_record.id;
    return query select 'stopped'::text, stopping, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  next_attempt := replay_record.learning_attempt_count + 1;
  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at
  ) values (
    new_run_id, 'autonomous_sourcing_learning_replay', prompt_record.id,
    prompt_record.provider, prompt_record.model_default,
    'processing'::app.work_status,
    'autonomous-sourcing-learning-replay:' || replay_record.id::text || ':' || next_attempt::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'replayId', replay_record.id,
      'roleId', replay_record.role_id,
      'attemptNumber', next_attempt,
      'learningPromptVersionId', prompt_record.id,
      'judgePromptVersionId', replay_record.prompt_version_id,
      'baseLearningsVersionId', replay_record.learnings_version_id,
      'roleBrainVersionId', cycle_record.role_brain_version_id,
      'policyVersionId', cycle_record.policy_version_id,
      'trainingDecisions', replay_record.training_decision_count),
    begun_time
  );
  update app.autonomous_sourcing_judge_replays as replay_row set
    learning_attempt_count = next_attempt,
    learning_current_ai_run_id = new_run_id,
    lock_version = replay_row.lock_version + 1,
    updated_at = begun_time
  where replay_row.id = replay_record.id;

  return query select 'admitted'::text, null::text, new_run_id, next_attempt, prompt_record.id,
    prompt_record.model_default, prompt_record.prompt_template,
    prompt_record.output_schema_json, prompt_record.reasoning_effort,
    private.autonomous_sourcing_learning_replay_context_json(replay_record.id);
end
$function$;

-- Record: settle a learning attempt that returned no usable answer, and its cost. The provider was paid
-- whatever the answer was, so the claim is not checked and an attempt another door already closed is not
-- charged or written again. An invalid answer is charged and, after the first attempt, sends the job back to
-- pending for the second; a second invalid answer and every provider failure stops the learning step with
-- the matching reason, and the step ends the replay. Outcomes: retry, stopped with the stop reason,
-- replayed, not_found, invalid_request. Raises 22023 for an invalid cost.
create function private.record_autonomous_sourcing_judge_replay_learning_attempt(
  p_replay_id uuid,
  p_ai_run_id uuid,
  p_outcome text,
  p_error_code text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (outcome text, stop_reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  ai_run_record app.ai_runs%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  was_open boolean;
  charged bigint;
  failure_code text;
  stopping text;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  if p_replay_id is null or p_ai_run_id is null
    or p_outcome is null
    or p_outcome not in ('output_invalid', 'provider_failed', 'agent_unavailable')
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or (p_outcome = 'output_invalid' and p_error_code is not null)
    or (p_outcome = 'provider_failed' and (p_error_code is null or p_error_code not in (
      'provider_rate_limited', 'provider_refused', 'provider_timeout',
      'provider_unavailable', 'provider_unknown_failure', 'provider_incomplete')))
    or (p_outcome = 'agent_unavailable' and (p_error_code is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied')))
  then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id and replay_row.kind = 'learning'
  for update;
  if replay_record.id is null
    or replay_record.learning_current_ai_run_id is distinct from p_ai_run_id then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
  for update;
  select ai_row.* into ai_run_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
    and ai_row.capability = 'autonomous_sourcing_learning_replay'
  for update;
  if ai_run_record.id is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;

  -- An attempt that already settled, here or by an interrupt, is not charged or written again.
  if ai_run_record.status not in ('pending'::app.work_status, 'processing'::app.work_status) then
    return query select 'replayed'::text, null::text;
    return;
  end if;

  was_open := private.ai_run_is_open(p_ai_run_id);
  failure_code := case p_outcome
    when 'output_invalid' then 'learning_output_invalid'
    else p_error_code end;
  update app.ai_runs as ai_row set
    status = 'failed'::app.work_status,
    error_code = failure_code,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    completed_at = settled_time
  where ai_row.id = p_ai_run_id;
  charged := case
    when p_ai_cost_calculation_status = 'calculated' then p_ai_cost_micro_usd
    when p_outcome = 'agent_unavailable' then 0
    else private.autonomous_sourcing_learning_reserve_micro_usd() end;
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);

  if p_outcome = 'output_invalid' and replay_record.learning_attempt_count < 2 then
    update app.autonomous_sourcing_judge_replays as replay_row set
      learning_cost_micro_usd = least(replay_row.learning_cost_micro_usd + charged, 1000000000),
      cost_micro_usd = least(replay_row.cost_micro_usd + charged, 1000000000),
      lock_version = replay_row.lock_version + 1,
      updated_at = settled_time
    where replay_row.id = replay_record.id;
    update app.job_runs as job_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = settled_time
    where job_row.id = job_run_record.id;
    return query select 'retry'::text, null::text;
    return;
  end if;

  stopping := case p_outcome
    when 'output_invalid' then 'learning_output_invalid'
    when 'agent_unavailable' then 'learning_agent_unavailable'
    else 'learning_provider_failed' end;
  update app.autonomous_sourcing_judge_replays as replay_row set
    learning_status = 'stopped',
    learning_stop_reason = stopping,
    learning_cost_micro_usd = least(replay_row.learning_cost_micro_usd + charged, 1000000000),
    cost_micro_usd = least(replay_row.cost_micro_usd + charged, 1000000000),
    lock_version = replay_row.lock_version + 1,
    updated_at = settled_time
  where replay_row.id = replay_record.id;
  return query select 'stopped'::text, stopping;
end
$function$;

-- Complete: settle the attempt's cost, then keep the answer as the replay's learnings, or say why not. The
-- cost is settled whatever the claim is, because the provider was paid; the learnings need the claim. A
-- closed AI run answers replayed and a lost claim answers stale. The answer is then checked against the
-- replay's own snapshot, from rows that cannot change: every line cites at least three distinct decisions of
-- the snapshot, all with one outcome, and rewrites no earlier line (the agent was shown none); no line repeats
-- another or a human line of the base version, or a line a Member dismissed up to it; the lines, with the
-- human lines, fit the policy limit of the test cycle's policy version; the examples are snapshot decisions,
-- once each, within the limit, and cover every kind the snapshot holds as far as the limit allows. Any
-- violation stops the learning step as learning_completion_refused, writes no learnings and answers
-- completion_refused. Otherwise the learnings are the base version's human lines first, byte for byte, and
-- then the agent's lines in its order, each with the snapshot numbers it cites, and the examples carry the
-- kind the snapshot gives them. The application screens lines for protected attributes and personal data
-- before it calls; the database cannot run that screen and trusts the counts it reports. Nothing is written
-- to the Role's learnings. Outcomes: completed, completion_refused, replayed, stale, not_found,
-- invalid_request. Raises 22023 for an invalid cost.
create function private.complete_autonomous_sourcing_judge_replay_learning(
  p_replay_id uuid,
  p_claim_token uuid,
  p_ai_run_id uuid,
  p_answer_json jsonb,
  p_counts_json jsonb,
  p_input_token_count integer,
  p_output_token_count integer,
  p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (
  outcome text,
  human_lines_kept integer,
  agent_lines_written integer,
  examples_written integer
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
  ai_run_record app.ai_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  claim_held boolean;
  was_open boolean;
  charged bigint;
  refused boolean := false;
  entry jsonb;
  item jsonb;
  entry_text text;
  decision_numbers integer[];
  known_total integer;
  outcome_total integer;
  agent_texts text[] := '{}'::text[];
  blocked_texts text[];
  human_total integer;
  agent_total integer;
  example_numbers integer[] := '{}'::integer[];
  example_total integer;
  kinds_present integer;
  kinds_covered integer;
  base_number integer;
  lines_value jsonb;
  examples_value jsonb;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  if p_replay_id is null or p_claim_token is null or p_ai_run_id is null
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or not private.autonomous_sourcing_learning_answer_is_valid(p_answer_json)
    or not private.autonomous_sourcing_replay_learning_counts_valid(p_counts_json)
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id and replay_row.kind = 'learning'
  for update;
  if replay_record.id is null
    or replay_record.learning_current_ai_run_id is distinct from p_ai_run_id then
    return query select 'not_found'::text, null::integer, null::integer, null::integer;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
  for update;
  select ai_row.* into ai_run_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
    and ai_row.capability = 'autonomous_sourcing_learning_replay'
  for update;
  if ai_run_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  -- An attempt that already settled, here or by an interrupt, is not charged or written again.
  if ai_run_record.status not in ('pending'::app.work_status, 'processing'::app.work_status) then
    return query select 'replayed'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  was_open := private.ai_run_is_open(p_ai_run_id);
  charged := case
    when p_ai_cost_calculation_status = 'calculated' then p_ai_cost_micro_usd
    else private.autonomous_sourcing_learning_reserve_micro_usd() end;
  claim_held := replay_record.status = 'judging'
    and job_run_record.status = 'processing'
    and job_run_record.claim_token is not distinct from p_claim_token
    and job_run_record.lease_expires_at is not null
    and job_run_record.lease_expires_at > settled_time;

  if not claim_held then
    -- The paid call is settled and charged, the answer is not kept, and the replay is left for the claim
    -- that holds it.
    update app.ai_runs as ai_row set
      status = 'cancelled'::app.work_status,
      error_code = 'claim_lost',
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      completed_at = settled_time
    where ai_row.id = p_ai_run_id;
    perform private.record_ai_run_cost(
      p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
    update app.autonomous_sourcing_judge_replays as replay_row set
      learning_cost_micro_usd = least(replay_row.learning_cost_micro_usd + charged, 1000000000),
      cost_micro_usd = least(replay_row.cost_micro_usd + charged, 1000000000),
      lock_version = replay_row.lock_version + 1,
      updated_at = settled_time
    where replay_row.id = replay_record.id;
    return query select 'stale'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.policy_version_id = policy_row.id
  where cycle_row.id = replay_record.test_cycle_id;
  select version_row.version_number into base_number
  from app.autonomous_sourcing_learning_versions as version_row
  where version_row.id = replay_record.learnings_version_id
    and version_row.role_id = replay_record.role_id;

  select pg_catalog.count(*)::integer into human_total
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = replay_record.learnings_version_id
    and line_row.role_id = replay_record.role_id
    and line_row.origin_kind = 'human';
  -- Texts an agent line may not repeat: the base version's human lines and every line a Member dismissed
  -- up to the base version, all of them and not only the newest thirty the agent was shown.
  select coalesce(pg_catalog.array_agg(blocked.text_value), '{}'::text[]) into blocked_texts
  from (
    select pg_catalog.lower(line_row.display_text) as text_value
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = replay_record.learnings_version_id
      and line_row.role_id = replay_record.role_id
      and line_row.origin_kind = 'human'
    union
    select pg_catalog.lower(line_row.display_text)
    from app.autonomous_sourcing_learning_dismissals as dismissal_row
    join app.autonomous_sourcing_learning_lines as line_row
      on line_row.id = dismissal_row.line_id and line_row.role_id = dismissal_row.role_id
    join app.autonomous_sourcing_learning_versions as version_row
      on version_row.id = dismissal_row.learnings_version_id
      and version_row.role_id = dismissal_row.role_id
    where dismissal_row.role_id = replay_record.role_id
      and version_row.version_number <= base_number
  ) as blocked;

  for entry in select value from pg_catalog.jsonb_array_elements(p_answer_json -> 'lines') loop
    entry_text := entry ->> 'text';
    select coalesce(pg_catalog.array_agg(number_row.number_value::integer), '{}'::integer[])
    into decision_numbers
    from pg_catalog.jsonb_array_elements_text(entry -> 'decisions')
      as number_row(number_value);
    select pg_catalog.count(*)::integer,
      pg_catalog.count(distinct snapshot_row.decision)::integer
    into known_total, outcome_total
    from app.autonomous_sourcing_replay_training_decisions as snapshot_row
    where snapshot_row.replay_id = replay_record.id
      and snapshot_row.ref_number = any (decision_numbers);
    if (select pg_catalog.count(distinct cited.number_value)
        from pg_catalog.unnest(decision_numbers) as cited(number_value))
        <> pg_catalog.cardinality(decision_numbers)
      or known_total <> pg_catalog.cardinality(decision_numbers)
      or known_total < 3
      or outcome_total <> 1 then
      refused := true;
    end if;
    if pg_catalog.jsonb_typeof(entry -> 'basedOnLine') = 'number' then
      refused := true;
    end if;
    if pg_catalog.lower(entry_text) = any (agent_texts)
      or pg_catalog.lower(entry_text) = any (blocked_texts) then
      refused := true;
    end if;
    agent_texts := pg_catalog.array_append(agent_texts, pg_catalog.lower(entry_text));
  end loop;
  agent_total := pg_catalog.jsonb_array_length(p_answer_json -> 'lines');
  if human_total + agent_total > policy_record.learning_lines_max then
    refused := true;
  end if;

  for item in select value from pg_catalog.jsonb_array_elements(p_answer_json -> 'examples') loop
    example_numbers := pg_catalog.array_append(example_numbers, (item #>> '{}')::integer);
  end loop;
  example_total := pg_catalog.cardinality(example_numbers);
  if example_total > policy_record.learning_examples_max
    or (select pg_catalog.count(distinct picked.number_value)
      from pg_catalog.unnest(example_numbers) as picked(number_value)) <> example_total
    or (select pg_catalog.count(*)
      from app.autonomous_sourcing_replay_training_decisions as snapshot_row
      where snapshot_row.replay_id = replay_record.id
        and snapshot_row.ref_number = any (example_numbers)) <> example_total then
    refused := true;
  end if;
  select pg_catalog.count(distinct snapshot_row.kind)::integer into kinds_present
  from app.autonomous_sourcing_replay_training_decisions as snapshot_row
  where snapshot_row.replay_id = replay_record.id;
  select pg_catalog.count(distinct snapshot_row.kind)::integer into kinds_covered
  from app.autonomous_sourcing_replay_training_decisions as snapshot_row
  where snapshot_row.replay_id = replay_record.id
    and snapshot_row.ref_number = any (example_numbers);
  if kinds_covered < least(kinds_present, policy_record.learning_examples_max) then
    refused := true;
  end if;

  if refused then
    update app.ai_runs as ai_row set
      status = 'failed'::app.work_status,
      error_code = 'completion_refused',
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      completed_at = settled_time
    where ai_row.id = p_ai_run_id;
    perform private.record_ai_run_cost(
      p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
    update app.autonomous_sourcing_judge_replays as replay_row set
      learning_status = 'stopped',
      learning_stop_reason = 'learning_completion_refused',
      learning_cost_micro_usd = least(replay_row.learning_cost_micro_usd + charged, 1000000000),
      cost_micro_usd = least(replay_row.cost_micro_usd + charged, 1000000000),
      lock_version = replay_row.lock_version + 1,
      updated_at = settled_time
    where replay_row.id = replay_record.id;
    return query select 'completion_refused'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  -- The human lines first, in the order the Member left them and byte for byte, then the agent's lines in
  -- its order with the snapshot numbers they cite.
  select coalesce(pg_catalog.jsonb_agg(line_value.entry order by line_value.line_order),
    '[]'::jsonb)
  into lines_value
  from (
    select pg_catalog.jsonb_build_object(
        'origin', 'human', 'text', line_row.display_text, 'decisionRefs', '[]'::jsonb) as entry,
      line_row.ordinal::integer as line_order
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = replay_record.learnings_version_id
      and line_row.role_id = replay_record.role_id
      and line_row.origin_kind = 'human'
    union all
    select pg_catalog.jsonb_build_object(
        'origin', 'agent', 'text', agent_line.entry ->> 'text',
        'decisionRefs', agent_line.entry -> 'decisions'),
      1000 + (agent_line.line_position - 1)::integer
    from pg_catalog.jsonb_array_elements(p_answer_json -> 'lines')
      with ordinality as agent_line(entry, line_position)
  ) as line_value;
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'decisionRef', snapshot_row.ref_number, 'kind', snapshot_row.kind)
    order by example_row.example_position), '[]'::jsonb)
  into examples_value
  from pg_catalog.unnest(example_numbers) with ordinality
    as example_row(number_value, example_position)
  join app.autonomous_sourcing_replay_training_decisions as snapshot_row
    on snapshot_row.replay_id = replay_record.id
    and snapshot_row.ref_number = example_row.number_value;

  update app.ai_runs as ai_row set
    status = 'succeeded'::app.work_status,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    completed_at = settled_time
  where ai_row.id = p_ai_run_id;
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);

  update app.autonomous_sourcing_judge_replays as replay_row set
    learning_status = 'completed',
    learnings_json = lines_value,
    examples_json = examples_value,
    learning_cost_micro_usd = least(replay_row.learning_cost_micro_usd + charged, 1000000000),
    cost_micro_usd = least(replay_row.cost_micro_usd + charged, 1000000000),
    human_lines_kept = human_total,
    human_lines_screened_out = (p_counts_json ->> 'humanLinesScreenedOut')::integer,
    agent_lines_written = agent_total,
    examples_written = example_total,
    examples_filled = (p_counts_json ->> 'examplesFilled')::integer,
    dropped_uncited = (p_counts_json ->> 'droppedUncited')::integer,
    dropped_mixed_outcome = (p_counts_json ->> 'droppedMixedOutcome')::integer,
    dropped_protected = (p_counts_json ->> 'droppedProtected')::integer,
    dropped_personal_data = (p_counts_json ->> 'droppedPersonalData')::integer,
    dropped_duplicate = (p_counts_json ->> 'droppedDuplicate')::integer,
    dropped_dismissed = (p_counts_json ->> 'droppedDismissed')::integer,
    dropped_over_limit = (p_counts_json ->> 'droppedOverLimit')::integer,
    lock_version = replay_row.lock_version + 1,
    updated_at = settled_time
  where replay_row.id = replay_record.id;

  return query select 'completed'::text, human_total, agent_total, example_total;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. PRO-662's doors, patched in place for the learning kind
-- ---------------------------------------------------------------------------

-- Batch interruption also settles a learning attempt a crash left open, so every claim, finish and sweep
-- that settles a crash settles both. The batch begin door refuses to judge before the learnings are written
-- and judges with the replay's own learnings and examples (never a note) instead of a learnings version's.
-- Finalize accepts the learning stop reasons, only for a learning replay, and a stopped learning step
-- ends the replay with its own stored reason. Every ending, finalize and the failures alike (dispatch_lost,
-- run_lost, retries exhausted), settles a learning step still pending as abandoned, so a failed replay never
-- reports its learning as pending. The report door gains one key, learning, null for a prompt
-- replay and counts and numbers for a learning one, with no text. Each door is patched from the definition
-- the database holds, each edit matching exactly once and anything else refused, rather than copied here.
do $patch_doors$
declare
  patch record;
  edit record;
  definition text;
  matches integer;
begin
  for patch in
    select doors.signature, doors.edits
    from (values
      ('private.interrupt_autonomous_sourcing_judge_replay_batches(uuid)'::text,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'old', $old$  return interrupted_count;$old$,
            'new', $new$  perform private.interrupt_autonomous_sourcing_judge_replay_learning(p_replay_id);
  return interrupted_count;$new$))),
      ('private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)'::text,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'old', $old$    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.id = replay_record.prompt_version_id
$old$,
            'new', $new$    -- A learning replay judges only after its learnings are written.
    if replay_record.kind = 'learning'
      and replay_record.learning_status is distinct from 'completed' then
      result_outcome := 'learning_not_ready';
      exit door;
    end if;

    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.id = replay_record.prompt_version_id
$new$),
          pg_catalog.jsonb_build_object(
            'old', $old$    select learnings.lines_json, learnings.examples_json into lines_value, examples_value
    from private.autonomous_sourcing_judge_learnings(
      batch_record.role_id, batch_record.learnings_version_id) as learnings;
$old$,
            'new', $new$    if replay_record.kind = 'learning' then
      -- The replay's own learnings: the lines in order, and the examples as the kind the replay's door
      -- derived, the decision as it stood at the cut-off, what the judge had said and the Member's quick
      -- picks. Never a note and never a profile.
      select coalesce(pg_catalog.jsonb_agg(line_entry.entry ->> 'text'
          order by line_entry.line_position), '[]'::jsonb)
      into lines_value
      from pg_catalog.jsonb_array_elements(replay_record.learnings_json)
        with ordinality as line_entry(entry, line_position);
      select coalesce(pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'kind', example_entry.entry ->> 'kind',
            'outcome', snapshot_row.decision,
            'judgeVerdict', snapshot_row.judge_verdict,
            'quickPicks', pg_catalog.to_jsonb(decision_row.quick_picks))
          order by example_entry.example_position), '[]'::jsonb)
      into examples_value
      from pg_catalog.jsonb_array_elements(replay_record.examples_json)
        with ordinality as example_entry(entry, example_position)
      join app.autonomous_sourcing_replay_training_decisions as snapshot_row
        on snapshot_row.replay_id = replay_record.id
        and snapshot_row.ref_number = (example_entry.entry ->> 'decisionRef')::integer
      join app.autonomous_sourcing_review_decisions as decision_row
        on decision_row.id = snapshot_row.decision_id
        and decision_row.role_id = snapshot_row.role_id;
    else
      select learnings.lines_json, learnings.examples_json into lines_value, examples_value
      from private.autonomous_sourcing_judge_learnings(
        batch_record.role_id, batch_record.learnings_version_id) as learnings;
    end if;
$new$),
          pg_catalog.jsonb_build_object(
            'old', $old$        'learningsVersionId', batch_record.learnings_version_id,
$old$,
            'new', $new$        'learningsVersionId', batch_record.learnings_version_id,
        'learningsReplayId', case when replay_record.kind = 'learning' then replay_record.id end,
$new$))),
      ('private.finalize_autonomous_sourcing_judge_replay(uuid,uuid,text)'::text,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'old', $old$    or (p_stop_reason is not null and p_stop_reason not in (
      'cost_cap_reached', 'prompt_unavailable', 'judge_unavailable', 'rounds_exhausted'))
$old$,
            'new', $new$    or (p_stop_reason is not null and p_stop_reason not in (
      'cost_cap_reached', 'prompt_unavailable', 'judge_unavailable', 'rounds_exhausted',
      'learning_prompt_unavailable', 'learning_output_invalid', 'learning_agent_unavailable',
      'learning_provider_failed', 'learning_completion_refused', 'consent_withdrawn'))
    or (p_stop_reason in (
      'learning_prompt_unavailable', 'learning_output_invalid', 'learning_agent_unavailable',
      'learning_provider_failed', 'learning_completion_refused', 'consent_withdrawn')
      and not exists (
        select 1 from app.autonomous_sourcing_judge_replays as kind_row
        where kind_row.id = p_replay_id and kind_row.kind = 'learning'))
$new$),
          pg_catalog.jsonb_build_object(
            'old', $old$    replay_record.id, 'completed', p_stop_reason, null, 'succeeded') as finish_row;$old$,
            'new', $new$    replay_record.id, 'completed',
    coalesce(case when replay_record.learning_status = 'stopped'
      then replay_record.learning_stop_reason end, p_stop_reason),
    null, 'succeeded') as finish_row;$new$))),
      ('private.finish_autonomous_sourcing_judge_replay(uuid,text,text,text,text)'::text,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'old', $old$    completed_at = finished_time,
    lock_version = replay_row.lock_version + 1,
$old$,
            'new', $new$    completed_at = finished_time,
    learning_status = case when replay_row.learning_status = 'pending'
      then 'abandoned' else replay_row.learning_status end,
    lock_version = replay_row.lock_version + 1,
$new$))),
      ('private.read_autonomous_sourcing_judge_replay_report(uuid)'::text,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'old', $old$  readings_value jsonb;
begin
$old$,
            'new', $new$  readings_value jsonb;
  learning_value jsonb;
begin
$new$),
          pg_catalog.jsonb_build_object(
            'old', $old$  select pg_catalog.jsonb_build_object(
    'id', replay_record.id,
$old$,
            'new', $new$  -- A learning replay's block is cycle numbers, the cut-off, version numbers, counts and its cost.
  -- It never holds a line, an example, a note or a name: the learnings text is on the replay row only.
  if replay_record.kind = 'learning' then
    select pg_catalog.jsonb_build_object(
      'testCycleNumber', test_cycle.cycle_number,
      'trainingCycleNumber', training_cycle.cycle_number,
      'cutoffAt', replay_record.learning_cutoff_at,
      'learningPromptVersionId', replay_record.learning_prompt_version_id,
      'baseLearningsVersionNumber', base_version.version_number,
      'originalLearningsVersionNumber', original_version.version_number,
      'status', replay_record.learning_status,
      'stopReason', replay_record.learning_stop_reason,
      'attempts', replay_record.learning_attempt_count,
      'costMicroUsd', replay_record.learning_cost_micro_usd,
      'counts', pg_catalog.jsonb_build_object(
        'trainingDecisions', replay_record.training_decision_count,
        'trainingExcludedConsent', replay_record.training_excluded_consent_count,
        'skippedBeforeCutoff', replay_record.skipped_before_cutoff_count,
        'humanLinesKept', replay_record.human_lines_kept,
        'humanLinesScreenedOut', replay_record.human_lines_screened_out,
        'agentLinesWritten', replay_record.agent_lines_written,
        'examplesWritten', replay_record.examples_written,
        'examplesFilled', replay_record.examples_filled),
      'dropped', pg_catalog.jsonb_build_object(
        'uncited', replay_record.dropped_uncited,
        'mixedOutcome', replay_record.dropped_mixed_outcome,
        'protected', replay_record.dropped_protected,
        'personalData', replay_record.dropped_personal_data,
        'duplicate', replay_record.dropped_duplicate,
        'dismissed', replay_record.dropped_dismissed,
        'overLimit', replay_record.dropped_over_limit))
    into learning_value
    from app.autonomous_sourcing_cycles as test_cycle
    join app.autonomous_sourcing_cycles as training_cycle
      on training_cycle.id = replay_record.training_cycle_id
    left join app.autonomous_sourcing_learning_versions as base_version
      on base_version.id = replay_record.learnings_version_id
      and base_version.role_id = replay_record.role_id
    left join app.autonomous_sourcing_learning_versions as original_version
      on original_version.id = test_cycle.learnings_version_id
      and original_version.role_id = test_cycle.role_id
    where test_cycle.id = replay_record.test_cycle_id;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', replay_record.id,
$new$),
          pg_catalog.jsonb_build_object(
            'old', $old$    'completedAt', replay_record.completed_at)
  into replay_value
$old$,
            'new', $new$    'completedAt', replay_record.completed_at,
    'learning', learning_value)
  into replay_value
$new$)))
    ) as doors(signature, edits)
  loop
    definition := pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure);
    for edit in
      select entry.value ->> 'old' as old_text, entry.value ->> 'new' as new_text
      from pg_catalog.jsonb_array_elements(patch.edits) as entry(value)
    loop
      matches := (pg_catalog.length(definition)
        - pg_catalog.length(pg_catalog.replace(definition, edit.old_text, '')))
        / pg_catalog.length(edit.old_text);
      if matches <> 1 then
        raise exception 'A judge replay door does not hold an expected expression exactly once: %',
          patch.signature;
      end if;
      definition := pg_catalog.replace(definition, edit.old_text, edit.new_text);
    end loop;
    execute definition;
  end loop;
end
$patch_doors$;

-- The replay line of the outcome metrics now includes a learning replay's own attempts. A learning replay's
-- batches belong to its Role like any replay's, and its learning step is the Role's too, so the replay's
-- learning cost is charged to the same Role: charged is what the batches and the learning attempts were
-- charged, known is the calculated costs of the AI runs of both (found by their deterministic keys), and
-- every attempt that did not settle as a calculated cost is unknown. A learning replay counts once, because
-- the count is over distinct replays. Nothing here is part of a cycle's cost, a judgement batch, the Role's
-- month spend or the cap. Same signature and result shape.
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
    union all
    select replay_row.id,
      replay_row.learning_cost_micro_usd,
      attempt.known_micro_usd,
      attempt.calculated_count,
      replay_row.learning_attempt_count::integer
    from app.autonomous_sourcing_judge_replays as replay_row
    cross join lateral (
      select
        coalesce(pg_catalog.sum(run_row.cost_micro_usd), 0)::bigint as known_micro_usd,
        (pg_catalog.count(*))::integer as calculated_count
      from pg_catalog.generate_series(1, replay_row.learning_attempt_count::integer)
        as number(attempt_number)
      join app.ai_runs as run_row
        on run_row.capability = 'autonomous_sourcing_learning_replay'
        and run_row.idempotency_key = 'autonomous-sourcing-learning-replay:'
          || replay_row.id::text || ':' || number.attempt_number::text
        and run_row.cost_calculation_status = 'calculated'
    ) as attempt
    where replay_row.kind = 'learning'
      and replay_row.role_id = p_role_id
      and exists (
        select 1 from app.autonomous_sourcing_judge_replay_batches as batch_row
        where batch_row.replay_id = replay_row.id and batch_row.role_id = p_role_id)
      and (p_from is null or replay_row.created_at > p_from)
      and replay_row.created_at <= p_to
  ) as spend;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments
-- ---------------------------------------------------------------------------

comment on table app.autonomous_sourcing_judge_replays is
  'PRO-662, PRO-663. One replay: of one judge prompt row against the current decisions of clients that allowed training use, over one Role or every Role (kind prompt), or of one learning prompt row on one Role on a time split (kind learning), which rebuilds the Role''s learnings from the decisions made before a cut-off and judges the decided results made after it. It pins the prompt rows, the limits and the counts the request selected; the replay never changes a prompt row or any engine row. At most one replay is queued or judging at a time. Holds counts, cost and closed codes, and for a learning replay its learnings text, which no door returns. Written through security definer doors only.';
comment on function private.autonomous_sourcing_replay_learnings_valid(jsonb, jsonb) is
  'PRO-663. True only for the learnings a replay may store: lines of exactly {decisionRefs, origin, text} with a human line citing nothing and an agent line citing three to twenty distinct numbers, and examples of exactly {decisionRef, kind}, each within the bounds of the learnings tables. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_replay_learning_counts_valid(jsonb) is
  'PRO-663. True only for the counts the application reports for a learning answer: the eight counts PRO-647''s completion takes and humanLinesScreenedOut, each a whole number from 0 to 100000. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_replay_decided_cycles(uuid) is
  'PRO-663. The cycles of a Role with whether each is decided: it showed a result, pinned its judge prompt and its Members decided at least its policy version''s cycle_decided_percent of the results shown, by PRO-647''s decided share. Helper, granted to no runtime.';
comment on function private.sweep_autonomous_sourcing_judge_replays(timestamp with time zone) is
  'PRO-663. Ends a replay still queued an hour after it was written as dispatch_lost and a judging replay nothing has touched for an hour as run_lost, as PRO-662''s request door does before it looks for an active replay. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_learning_replay_context_json(uuid) is
  'PRO-663. The context the learning agent is given for a replay: PRO-647''s begin door''s context with the same keys, built from the test cycle''s Role Brain and policy limits, the base version''s human lines, the dismissals up to the base version and the replay''s training snapshot. Reads only; suite 356 holds it equal to the real door''s. Helper, granted to no runtime.';
comment on function private.interrupt_autonomous_sourcing_judge_replay_learning(uuid) is
  'PRO-663. Settles a learning attempt a crash left open as failed with workflow_interrupted and charges the learning reserve to the replay''s learning cost and cost; the attempt stays consumed. The caller holds the replay. Helper, granted to no runtime.';
comment on function private.request_autonomous_sourcing_learning_replay(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean) is
  'PRO-663. Operator only. Asks for a learning replay of one learning prompt row (active or inactive, never retired, with version 1''s output schema) on one Role, or for a dry run of what asking would select and cost. Splits the Role''s decided cycles in time, snapshots the training decisions made before the test cycle began and selects the test cycle''s decisions made after, shows the expected and most model calls and the most cost, and refuses an accepted maximum below it. Writes the replay, snapshot, results, job run, outbox event and audit row in one transaction; a dry run writes nothing and takes no lock. Writes nothing to the Role''s learnings or any prompt row.';
comment on function private.begin_autonomous_sourcing_judge_replay_learning(uuid, uuid) is
  'PRO-663. Worker only. The one door between the claim and the paid learning call. Answers not_applicable for a prompt replay and the stored result again for a step that ended. Reads the learning prompt row by id (refused once retired), checks consent again, admits an attempt only with room for one learning reserve and one judge batch under the cap, and writes the AI run before the call. Returns the prompt and the context. Outcomes: admitted, not_applicable, already_completed, stopped, stale, not_found, invalid_request.';
comment on function private.record_autonomous_sourcing_judge_replay_learning_attempt(uuid, uuid, text, text, integer, integer, bigint, text) is
  'PRO-663. Worker only. Settles a learning attempt that returned no usable answer and its cost; an invalid first answer is asked once more, any other failure stops the learning step. Outcomes: retry, stopped, replayed, not_found, invalid_request.';
comment on function private.complete_autonomous_sourcing_judge_replay_learning(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text) is
  'PRO-663. Worker only. Settles the attempt''s cost, then keeps the answer as the replay''s learnings when every line cites at least three snapshot decisions with one outcome, repeats no human or dismissed line, fits the limit, and the examples cover each kind; else stops the learning step as learning_completion_refused. Writes nothing to the Role''s learnings. Outcomes: completed, completion_refused, replayed, stale, not_found, invalid_request.';

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.autonomous_sourcing_replay_learnings_valid(jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_replay_learning_counts_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_replay_decided_cycles(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.sweep_autonomous_sourcing_judge_replays(timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_learning_replay_context_json(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.interrupt_autonomous_sourcing_judge_replay_learning(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

revoke all privileges on function private.request_autonomous_sourcing_learning_replay(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_judge_replay_learning(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.record_autonomous_sourcing_judge_replay_learning_attempt(uuid, uuid, text, text, integer, integer, bigint, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.complete_autonomous_sourcing_judge_replay_learning(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.request_autonomous_sourcing_learning_replay(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean)
to provena_release_operator;
grant execute on function private.begin_autonomous_sourcing_judge_replay_learning(uuid, uuid)
to provena_worker;
grant execute on function private.record_autonomous_sourcing_judge_replay_learning_attempt(uuid, uuid, text, text, integer, integer, bigint, text)
to provena_worker;
grant execute on function private.complete_autonomous_sourcing_judge_replay_learning(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 9. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door text;
  helper text;
  scanned record;
begin
  if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
      where class_row.oid = pg_catalog.to_regclass('app.autonomous_sourcing_replay_training_decisions'))
    or (select pg_catalog.count(*) from pg_catalog.pg_policies as policy_row
      where policy_row.schemaname = 'app'
        and policy_row.tablename = 'autonomous_sourcing_replay_training_decisions'
        and policy_row.policyname = 'backup_select') <> 1
    or exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      cross join (values ('select'), ('insert'), ('update'), ('delete'),
        ('truncate'), ('references'), ('trigger')) as privilege(privilege_name)
      where pg_catalog.has_table_privilege(runtime_role.role_name,
        'app.autonomous_sourcing_replay_training_decisions', privilege.privilege_name)) then
    raise exception 'The learning replay training table is not locked down.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
      'app.autonomous_sourcing_judge_replays'::pg_catalog.regclass,
      'app.autonomous_sourcing_replay_training_decisions'::pg_catalog.regclass)
      and not constraint_row.convalidated) then
    raise exception 'A learning replay constraint is not validated.';
  end if;

  -- Every patch applied and the old text is gone.
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.interrupt_autonomous_sourcing_judge_replay_batches(uuid)'::pg_catalog.regprocedure),
      'interrupt_autonomous_sourcing_judge_replay_learning') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)'::pg_catalog.regprocedure),
      'learning_not_ready') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.finalize_autonomous_sourcing_judge_replay(uuid,uuid,text)'::pg_catalog.regprocedure),
      'learning_stop_reason') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.read_autonomous_sourcing_judge_replay_report(uuid)'::pg_catalog.regprocedure),
      'learning_value') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure),
      'autonomous_sourcing_learning_replay') = 0 then
    raise exception 'A judge replay door was not patched for the learning kind.';
  end if;

  -- The report door never reads the learnings text.
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.read_autonomous_sourcing_judge_replay_report(uuid)'::pg_catalog.regprocedure),
      'learnings_json') <> 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.read_autonomous_sourcing_judge_replay_report(uuid)'::pg_catalog.regprocedure),
      'examples_json') <> 0 then
    raise exception 'The judge replay report door reads the learnings text.';
  end if;

  -- No replay function writes the Role's learnings.
  for scanned in
    select proc_row.proname, proc_row.prosrc
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname ~ 'replay'
  loop
    if scanned.prosrc ~* '(insert into|update|delete from)\s+app\.autonomous_sourcing_learning(s|_versions|_lines|_line_decisions|_examples|_dismissals|_runs|_run_decisions)\y' then
      raise exception 'A replay function writes the Role''s learnings: %', scanned.proname;
    end if;
  end loop;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.request_autonomous_sourcing_learning_replay(uuid,uuid,uuid,uuid,integer,integer,bigint,integer,uuid,uuid,boolean)',
      'EXECUTE')
  ) or not pg_catalog.has_function_privilege('provena_release_operator',
      'private.request_autonomous_sourcing_learning_replay(uuid,uuid,uuid,uuid,integer,integer,bigint,integer,uuid,uuid,boolean)',
      'EXECUTE') then
    raise exception 'The learning replay request door is not callable by exactly the release operator.';
  end if;
  foreach door in array array[
    'private.begin_autonomous_sourcing_judge_replay_learning(uuid,uuid)',
    'private.record_autonomous_sourcing_judge_replay_learning_attempt(uuid,uuid,text,text,integer,integer,bigint,text)',
    'private.complete_autonomous_sourcing_judge_replay_learning(uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) or not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'A learning replay worker door is not callable by exactly the worker runtime: %',
        door;
    end if;
  end loop;
  foreach helper in array array[
    'private.autonomous_sourcing_replay_learnings_valid(jsonb,jsonb)',
    'private.autonomous_sourcing_replay_learning_counts_valid(jsonb)',
    'private.autonomous_sourcing_replay_decided_cycles(uuid)',
    'private.sweep_autonomous_sourcing_judge_replays(timestamp with time zone)',
    'private.autonomous_sourcing_learning_replay_context_json(uuid)',
    'private.interrupt_autonomous_sourcing_judge_replay_learning(uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A learning replay helper is callable by a runtime role: %', helper;
    end if;
  end loop;
end
$check$;

-- Additive for a deployed build: a widened kind check and stop reason check, new nullable or defaulted
-- columns, one new table, new doors and helpers nothing deployed calls, and replaced bodies with the same
-- signatures and result shapes, whose new outcomes only a learning replay reaches and only the new operator
-- door creates. The worker minimum moves to this revision with the worker that calls the new doors; the web
-- build calls nothing new, and the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261125120319', '20261117030958', null);

reset search_path;
reset role;

commit;
